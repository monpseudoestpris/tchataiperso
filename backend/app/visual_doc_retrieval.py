"""Moteur RAG dédié aux grands livres de règles illustrés (250–400 pages) :
Sommaire structurel permanent, pré-routage rapide, BM25 pondéré, suivi de renvois `[p. X]` et priorité Errata/FAQ.
"""

from __future__ import annotations

import asyncio
import json
import logging
import math
import re
import unicodedata
from typing import Any, Callable

import httpx

from . import providers
from .config import Settings
from .google_cloud import has_llm_access, post_chat_completion, should_route_to_google_cloud

_logger = logging.getLogger("uvicorn.error")

MAX_RAG_FULL_PAGES = 22
MAX_RAG_TOTAL_PAGES = 55
MAX_XREF_HOP_PAGES = 6
LARGE_BOOK_PAGE_THRESHOLD = 45
LARGE_BOOK_CHAR_THRESHOLD = 320_000
TOC_ROUTER_TIMEOUT_SECONDS = 4.5

ERRATA_DIRECTIVE_BANNER = (
    "> RÈGLE D'ARBITRAGE : Les Errata et FAQ officiels listés en premier ci-dessous prévalent sur "
    "le texte du livre de base en cas de contradiction. Signale explicitement tout correctif d'Errata applicable."
)

_HEADING_RE = re.compile(r"^(#{1,4})\s+(.+?)\s*$", flags=re.MULTILINE)
_PAGE_MARKER_HEADING_RE = re.compile(r"^\[p\.\s*\d+\]\s*$", flags=re.IGNORECASE)
_TABLE_SEP_RE = re.compile(r"^\s*\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?\s*$")
_XREF_RE = re.compile(
    r"\b(?:pp?\.?|pages?|see\s+page)\s*(\d{1,4})(?:\s*[-–àa]\s*(\d{1,4}))?\b",
    flags=re.IGNORECASE,
)


def tokenize_rulebook_text(text: str) -> list[str]:
    """Découpe un texte en jetons ASCII normalisés (FR/EN, singulier léger)."""
    norm = unicodedata.normalize("NFKD", (text or "").lower()).encode("ascii", "ignore").decode("ascii")
    tokens: list[str] = []
    for tok in re.findall(r"[a-z0-9]{2,}", norm):
        tokens.append(tok)
        if len(tok) >= 4 and tok.endswith(("s", "x")):
            tokens.append(tok[:-1])
        elif len(tok) >= 5 and tok.endswith("es"):
            tokens.append(tok[:-2])
    return tokens


def _extract_markdown_tables(raw_md: str) -> list[str]:
    lines = (raw_md or "").splitlines()
    tables: list[str] = []
    for idx in range(len(lines) - 1):
        header_line = lines[idx].strip()
        sep_line = lines[idx + 1].strip()
        if "|" not in header_line or not _TABLE_SEP_RE.match(sep_line):
            continue
        cells = [re.sub(r"\s+", " ", c).strip(" *`_") for c in header_line.strip("|").split("|")]
        cells = [c for c in cells if c]
        if len(cells) >= 2:
            tables.append(("Tableau : " + " · ".join(cells))[:110])
            if len(tables) >= 3:
                break
    return tables


def _extract_page_xrefs(raw_md: str, current_page: int, total_pages: int) -> list[int]:
    targets: list[int] = []
    seen: set[int] = set()
    for match in _XREF_RE.finditer(raw_md or ""):
        try:
            start_p = int(match.group(1))
        except (TypeError, ValueError):
            continue
        end_raw = match.group(2)
        end_p = start_p
        if end_raw:
            try:
                parsed_end = int(end_raw)
                if start_p <= parsed_end <= start_p + 4:
                    end_p = parsed_end
            except ValueError:
                pass
        for p in range(start_p, end_p + 1):
            if 1 <= p <= total_pages and p != current_page and p not in seen:
                seen.add(p)
                targets.append(p)
                if len(targets) >= 8:
                    return sorted(targets)
    return sorted(targets)


def extract_visual_doc_toc(pages_meta: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Construit l'index structurel compact d'un livre (chapitres, tableaux, schémas et renvois `[p. X]`)."""
    total_pages = len(pages_meta)
    if total_pages == 0:
        return []
    toc_entries: list[dict[str, Any]] = []
    for idx, page in enumerate(pages_meta):
        if not isinstance(page, dict):
            continue
        page_num = int(page.get("page") or (idx + 1))
        raw_md = str(page.get("compiled_markdown") or page.get("raw_markdown") or "")

        headings: list[str] = []
        for match in _HEADING_RE.finditer(raw_md):
            title = re.sub(r"\s+", " ", match.group(2)).strip(" *`_")
            if not title or _PAGE_MARKER_HEADING_RE.match(title):
                continue
            clean_h = title[:120]
            if clean_h not in headings:
                headings.append(clean_h)
            if len(headings) >= 6:
                break

        tables = _extract_markdown_tables(raw_md)
        figures: list[str] = []
        for fig in page.get("figures") or []:
            if not isinstance(fig, dict):
                continue
            if str(fig.get("visual_role") or "functional") == "decorative":
                continue
            short = re.sub(r"\s+", " ", str(fig.get("short_title") or "")).strip()[:90]
            if short and short not in figures:
                figures.append(short)
            if len(figures) >= 4:
                break

        xrefs = _extract_page_xrefs(raw_md, page_num, total_pages)
        if headings or tables or figures or xrefs:
            toc_entries.append({
                "page": page_num,
                "headings": headings,
                "tables": tables,
                "figures": figures,
                "xrefs": xrefs,
            })
    return toc_entries


def format_visual_doc_toc_block(
    toc_index: list[dict[str, Any]],
    total_pages: int,
    max_chars: int = 16_000,
) -> str:
    """Formate le sommaire structurel permanent pour guider le LLM et le pré-routeur."""
    if not toc_index or max_chars < 500:
        return ""
    lines_out: list[str] = []
    for entry in toc_index:
        if not isinstance(entry, dict):
            continue
        pnum = int(entry.get("page") or 0)
        headings = [str(h) for h in (entry.get("headings") or []) if h]
        tables = [str(t) for t in (entry.get("tables") or []) if t]
        figures = [str(f) for f in (entry.get("figures") or []) if f]
        xrefs = [int(x) for x in (entry.get("xrefs") or []) if isinstance(x, int)]
        if not (headings or tables or figures):
            continue
        segments: list[str] = []
        if headings:
            segments.append(" / ".join(headings[:3]))
        if tables:
            segments.append(" ; ".join(tables[:2]))
        if figures:
            segments.append("Schémas : " + ", ".join(figures[:2]))
        xref_note = f" (renvois : {', '.join(f'p.{x}' for x in xrefs[:4])})" if xrefs else ""
        lines_out.append(f"- [p. {pnum}] {' | '.join(segments)}{xref_note}")

    if not lines_out:
        return ""
    header = f"=== SOMMAIRE & INDEX STRUCTUREL DU LIVRE ({total_pages} PAGES) ===\n"
    buf = [header]
    used = len(header)
    for line in lines_out:
        if used + len(line) + 1 > max_chars:
            buf.append("… [index condensé à la limite de budget]")
            break
        buf.append(line)
        used += len(line) + 1
    return "\n".join(buf)


def is_errata_or_faq_link(link: dict[str, Any]) -> bool:
    role = str(link.get("doc_role") or "").strip().lower()
    if role in {"errata", "faq"}:
        return True
    haystack = " ".join(
        str(link.get(k) or "") for k in ("title", "filename", "doc_role_label")
    ).lower()
    return "errata" in haystack or re.search(r"\bfaq\b", haystack) is not None


def sort_external_links_with_priority(external_links: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], bool]:
    """Place les Errata/FAQ en tête des ressources attachées et indique s'il faut injecter la bannière d'arbitrage."""
    valid = [l for l in external_links if isinstance(l, dict) and l.get("url")]
    errata_first = [l for l in valid if is_errata_or_faq_link(l)]
    others = [l for l in valid if not is_errata_or_faq_link(l)]
    return errata_first + others, bool(errata_first)


def _resolve_toc_router_model(settings: Settings) -> str | None:
    if settings.demo_mode:
        return None
    candidates = [
        (getattr(settings, "web_search_decision_model", "") or "").strip(),
        (getattr(settings, "summary_model", "") or "").strip(),
        (getattr(settings, "default_model", "") or "").strip(),
    ]
    for model_id in candidates:
        if model_id and (should_route_to_google_cloud(settings, model_id) or has_llm_access(settings, model_id)):
            return model_id
    return None


def _parse_router_json(raw_text: str, total_pages: int) -> tuple[list[int], list[str]]:
    cleaned = (raw_text or "").strip()
    start = cleaned.find("{")
    end = cleaned.rfind("}")
    if start < 0 or end <= start:
        return [], []
    try:
        data = json.loads(cleaned[start : end + 1])
    except ValueError:
        return [], []
    if not isinstance(data, dict):
        return [], []

    pages: list[int] = []
    for val in (data.get("pages") or []):
        try:
            p = int(val)
        except (TypeError, ValueError):
            continue
        if 1 <= p <= total_pages and p not in pages:
            pages.append(p)
        if len(pages) >= 16:
            break

    keywords: list[str] = []
    for kw in (data.get("keywords") or []):
        if isinstance(kw, str):
            s = re.sub(r"\s+", " ", kw).strip()[:60]
            if s and s not in keywords:
                keywords.append(s)
            if len(keywords) >= 12:
                break
    return pages, keywords


async def route_visual_doc_pages_via_toc(
    settings: Settings,
    docs: list[dict[str, Any]],
    query_text: str,
) -> None:
    """Pré-route en asynchrone (< 4.5 s) les chapitres/pages via le Sommaire pour les grands livres."""
    if settings.demo_mode or not (query_text or "").strip() or not docs:
        return

    large_docs = [
        d for d in docs
        if isinstance(d, dict)
        and (
            int(d.get("page_count") or 0) > LARGE_BOOK_PAGE_THRESHOLD
            or len(str(d.get("compiled_markdown") or "")) > LARGE_BOOK_CHAR_THRESHOLD
        )
    ]
    if not large_docs:
        return

    model_id = _resolve_toc_router_model(settings)
    if not model_id:
        return

    async def _route_one(doc: dict[str, Any]) -> None:
        pages_meta = (
            doc.get("pages_meta")
            if isinstance(doc.get("pages_meta"), list)
            else (doc.get("pages") if isinstance(doc.get("pages"), list) else [])
        )
        total_pages = int(doc.get("page_count") or len(pages_meta) or 0)
        if total_pages <= 0:
            return
        toc_entries = (
            doc.get("toc_index")
            if isinstance(doc.get("toc_index"), list) and doc.get("toc_index")
            else extract_visual_doc_toc(pages_meta)
        )
        toc_block = format_visual_doc_toc_block(toc_entries, total_pages, max_chars=14_000)
        if not toc_block:
            return

        prompt = (
            f"Question utilisateur : {query_text.strip()[:500]}\n\n"
            f"{toc_block}\n\n"
            "Identifie jusqu'à 12 numéros de pages pertinents dans ce sommaire et 4 à 10 mots-clés de règles "
            "(inclus les synonymes FR et EN du terme si le livre est bilingue/VO).\n"
            'Réponds UNIQUEMENT par un JSON strict : {"pages": [12, 45], "keywords": ["blocage", "block", "frénésie", "frenzy"]}.'
        )
        try:
            async with httpx.AsyncClient(
                timeout=httpx.Timeout(TOC_ROUTER_TIMEOUT_SECONDS, connect=2.0),
                follow_redirects=False,
            ) as client:
                response = await asyncio.wait_for(
                    post_chat_completion(
                        settings,
                        {
                            "model": model_id,
                            "stream": False,
                            "temperature": 0.0,
                            "max_tokens": 180,
                            "messages": [
                                {
                                    "role": "system",
                                    "content": (
                                        "Tu es un routeur d'index de livre de règles. "
                                        "Réponds uniquement en JSON valide sans texte autour."
                                    ),
                                },
                                {"role": "user", "content": prompt},
                            ],
                        },
                        client=client,
                        provider_label="Routeur Sommaire Document",
                    ),
                    timeout=TOC_ROUTER_TIMEOUT_SECONDS,
                )
            providers._check_response(response, "Routeur Sommaire Document")
            payload = providers._json(response, "Routeur Sommaire Document")
            raw_content = str(payload["choices"][0]["message"]["content"] or "")
            routed_pages, routed_keywords = _parse_router_json(raw_content, total_pages)
            if routed_pages:
                doc["_routed_pages"] = routed_pages
            if routed_keywords:
                doc["_routed_keywords"] = routed_keywords
        except Exception as exc:
            _logger.debug("Pré-routage Sommaire ignoré (%s) : %s", doc.get("slug", ""), exc)

    await asyncio.gather(*(_route_one(d) for d in large_docs), return_exceptions=True)


def select_large_rulebook_context(
    doc: dict[str, Any],
    *,
    header: str,
    suffix: str,
    pages_meta: list[dict[str, Any]],
    compact_chunks: list[str],
    full_chunks: list[str],
    query_text: str,
    explicit_pages: set[int],
    doc_pages_budget: int,
    sanitize_toc_fn: Callable[[str], str] | None = None,
) -> str:
    """Sélection BM25 + Sommaire permanent + suivi 1-saut des renvois `[p. X]` pour grands livres."""
    total_pages = len(pages_meta)
    toc_entries = (
        doc.get("toc_index")
        if isinstance(doc.get("toc_index"), list) and doc.get("toc_index")
        else extract_visual_doc_toc(pages_meta)
    )
    toc_by_page = {int(e["page"]): e for e in toc_entries if isinstance(e, dict) and e.get("page")}

    toc_budget = min(16_000, max(0, doc_pages_budget // 5))
    toc_block = format_visual_doc_toc_block(toc_entries, total_pages, max_chars=toc_budget)
    if toc_block and sanitize_toc_fn is not None:
        toc_block = sanitize_toc_fn(toc_block)

    routed_pages = {int(p) for p in (doc.get("_routed_pages") or []) if isinstance(p, int)}
    routed_keywords = [str(k) for k in (doc.get("_routed_keywords") or []) if isinstance(k, str)]

    expanded_query = " ".join([query_text] + routed_keywords).strip()
    q_tokens = list(dict.fromkeys(tokenize_rulebook_text(expanded_query)))

    doc_token_maps: list[dict[str, float]] = []
    doc_lengths: list[float] = []
    df_counts: dict[str, int] = {}

    for idx, page in enumerate(pages_meta):
        pnum = int(page.get("page") or (idx + 1))
        toc_e = toc_by_page.get(pnum) or {}
        heading_txt = " ".join(list(toc_e.get("headings") or []) + list(toc_e.get("tables") or []))
        fig_txt = " ".join(
            f"{f.get('short_title', '')} {f.get('visible_text', '')} {f.get('alt', '')}"
            for f in (page.get("figures") or [])
            if isinstance(f, dict)
        )
        body_txt = str(page.get("compiled_markdown") or "")

        tf_map: dict[str, float] = {}
        for tok in tokenize_rulebook_text(body_txt):
            tf_map[tok] = tf_map.get(tok, 0.0) + 1.0
        for tok in tokenize_rulebook_text(fig_txt):
            tf_map[tok] = tf_map.get(tok, 0.0) + 1.6
        for tok in tokenize_rulebook_text(heading_txt):
            tf_map[tok] = tf_map.get(tok, 0.0) + 2.5

        doc_token_maps.append(tf_map)
        doc_len = sum(tf_map.values())
        doc_lengths.append(doc_len)
        for tok in tf_map:
            df_counts[tok] = df_counts.get(tok, 0) + 1

    avgdl = (sum(doc_lengths) / max(1, len(doc_lengths))) or 1.0
    k1 = 1.5
    b = 0.75

    scored: list[tuple[float, int]] = []
    for idx, page in enumerate(pages_meta):
        pnum = int(page.get("page") or (idx + 1))
        tf_map = doc_token_maps[idx]
        dl = doc_lengths[idx]
        bm25 = 0.0
        for q_tok in q_tokens:
            tf = tf_map.get(q_tok, 0.0)
            if tf <= 0.0:
                continue
            df = df_counts.get(q_tok, 0)
            idf = math.log(1.0 + (total_pages - df + 0.5) / (df + 0.5))
            bm25 += idf * ((tf * (k1 + 1.0)) / (tf + k1 * (1.0 - b + b * (dl / avgdl))))

        bonus = 0.0
        if pnum in explicit_pages:
            bonus += 120.0
        if pnum in routed_pages:
            bonus += 28.0
        if page.get("figures"):
            bonus += 0.5
        if idx == 0:
            bonus += 0.8
        scored.append((bm25 + bonus, idx))

    scored.sort(key=lambda item: (-item[0], item[1]))
    ranked_indices = [idx for _, idx in scored]
    page_to_idx = {int(page.get("page") or (i + 1)): i for i, page in enumerate(pages_meta)}

    xref_indices: list[int] = []
    for anchor_idx in ranked_indices[:10]:
        anchor_pnum = int(pages_meta[anchor_idx].get("page") or (anchor_idx + 1))
        for target_p in (toc_by_page.get(anchor_pnum) or {}).get("xrefs") or []:
            target_idx = page_to_idx.get(int(target_p))
            if target_idx is not None and target_idx not in xref_indices:
                xref_indices.append(target_idx)
            if len(xref_indices) >= MAX_XREF_HOP_PAGES:
                break
        if len(xref_indices) >= MAX_XREF_HOP_PAGES:
            break

    core_anchors = ranked_indices[:MAX_RAG_FULL_PAGES]
    priority_queue: list[tuple[int, bool]] = []
    seen_q: set[int] = set()

    def _enqueue(idx: int, prefer_full: bool) -> None:
        if 0 <= idx < total_pages and idx not in seen_q:
            seen_q.add(idx)
            priority_queue.append((idx, prefer_full))

    for idx in core_anchors[:10]:
        _enqueue(idx, True)
    for x_idx in xref_indices:
        _enqueue(x_idx, True)
    for idx in core_anchors:
        _enqueue(idx, True)
        _enqueue(idx - 1, False)
        _enqueue(idx + 1, False)
    for idx in ranked_indices[MAX_RAG_FULL_PAGES:]:
        _enqueue(idx, False)

    toc_section = f"{toc_block}\n\n" if toc_block else ""
    note_reserve = 240
    used_chars = len(header) + len(toc_section) + note_reserve
    chosen_chunks: dict[int, str] = {}
    full_count = 0

    for idx, prefer_full in priority_queue:
        if len(chosen_chunks) >= MAX_RAG_TOTAL_PAGES:
            break
        use_full = prefer_full and full_count < MAX_RAG_FULL_PAGES
        chunk = full_chunks[idx] if use_full else compact_chunks[idx]
        if not chunk:
            continue
        if used_chars + len(chunk) + 4 > doc_pages_budget:
            if use_full and len(compact_chunks[idx]) < len(chunk):
                chunk = compact_chunks[idx]
                use_full = False
            if used_chars + len(chunk) + 4 > doc_pages_budget:
                continue
        chosen_chunks[idx] = chunk
        used_chars += len(chunk) + 4
        if use_full:
            full_count += 1

    ordered_indices = sorted(chosen_chunks)
    selected_chunks = [chosen_chunks[i] for i in ordered_indices]
    xref_pages_str = ", ".join(
        f"p. {int(pages_meta[i].get('page') or (i + 1))}" for i in xref_indices if i in chosen_chunks
    )
    xref_hint = f" (dont renvois croisés suivis : {xref_pages_str})" if xref_pages_str else ""
    note = (
        f"[Sélection RAG Livre de Règles : {len(selected_chunks)}/{total_pages} pages retenues{xref_hint} "
        "par Sommaire + BM25 sans couper aucune balise image.]\n"
    )
    return header + toc_section + note + "\n\n".join(selected_chunks) + suffix
