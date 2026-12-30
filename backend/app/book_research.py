"""Recherche SearXNG ultra-précise + lecture réelle des pages web (anti-SSRF) pour les Fiches de Lecture.

- 5 requêtes SearXNG parallèles ciblées (Wikipédia, résumés chapitre par chapitre, personnages/lieux,
  analyse littéraire/français, critiques lecteurs/presse).
- Scoring des domaines littéraires & encyclopédiques riches.
- Lecture HTML réelle (fetch sécurisé via `web.safe_stream_get` + `WebPageContentExtractor`,
  max 1,5 MiB/page, timeout 8 s) des 4 meilleures pages pour nourrir Gemini Helium avec de la
  vraie matière vérifiée (jusqu'à 36 000 caractères), encadrée `<untrusted_web_sources>`.
"""

from __future__ import annotations

import asyncio
import logging
from typing import Any
from urllib.parse import urlsplit

import httpx

from .book_document_extract import (
    MAX_DOC_EXTRACTED_CHARS,
    MAX_DOC_FETCH_BYTES,
    classify_book_document_kind,
    detect_document_format,
    extract_book_document_text,
    is_source_relevant_to_book,
)
from .offline_mode import OfflineModeError, assert_online_provider
from .providers_web_search import search_web
from .web import DEFAULT_USER_AGENT, WebPageContentExtractor, safe_stream_get

_logger = logging.getLogger("uvicorn.error")

MAX_RESEARCH_CHARS = 48_000
MAX_SOURCES_PER_SHEET = 16
MAX_SOURCES_DISCOVER = 12
MAX_SNIPPET_CHARS = 700
MAX_FETCH_PAGES = 6
MAX_FETCH_BYTES_PER_PAGE = 1_500_000  # 1,5 MiB (HTML)
MAX_EXTRACTED_CHARS_PER_PAGE = 7_500

_JUNK_DOMAINS = (
    "pinterest.",
    "scribd.",
    "studocu.",
    "coursehero.",
    "slideshare.",
    "ebay.",
    "leboncoin.",
    "tiktok.",
    "instagram.",
    "facebook.",
    "learn.microsoft.com",
    "support.microsoft.com",
    "answers.microsoft.com",
    "stackoverflow.com",
    "stackexchange.com",
    "superuser.com",
    "serverfault.com",
    "support.google.com",
    "support.apple.com",
    "developer.mozilla.org",
    "docs.aws.amazon.com",
    "cloud.google.com",
)

# Domaines littéraires, bibliothèques numériques et académies à privilégier
_HIGH_VALUE_LITERARY_DOMAINS = (
    "fr.wikipedia.org",
    "en.wikipedia.org",
    "babelio.com",
    "senscritique.com",
    "commentairecompose.fr",
    "superprof.fr",
    "bacdefrancais.net",
    "ralentirtravaux.com",
    "etudes-litteraires.com",
    "fichesdelecture.com",
    "alalettre.com",
    "franceculture.fr",
    "radiofrance.fr",
    "gallica.bnf.fr",
    "wikisource.org",
    "ebooksgratuits.com",
    "beq.ebooksgratuits.com",
    "gutenberg.org",
    "eduscol.education.fr",
    "reseau-canope.fr",
    "lisez.com",
    "decitre.fr",
    "placedeslibraires.fr",
    "mollat.com",
    "cultura.com",
    "fnac.com",
    "eyrolles.com",
    "actes-sud.fr",
    "gallimard.fr",
    "flammarion.com",
    "seuil.com",
    "albin-michel.fr",
)

_STUDY_LEVEL_QUERY_HINTS: dict[str, str] = {
    "college": "analyse collège brevet fiche de lecture",
    "lycee": "analyse littéraire bac de français fiche de lecture",
    "prepa": "analyse littéraire dissertation prépa thèmes enjeux",
    "general": "analyse littéraire thèmes résumé détaillé",
}


def _extract_domain(url: str) -> str:
    host = (urlsplit(url).hostname or "").lower()
    if host.startswith("www."):
        host = host[4:]
    return host


def _is_usable_source(url: str) -> bool:
    low = (url or "").strip().lower()
    if not (low.startswith("http://") or low.startswith("https://")):
        return False
    return not any(junk in low for junk in _JUNK_DOMAINS)


def _source_priority_score(src: dict[str, Any]) -> int:
    domain = str(src.get("domain") or "").lower()
    title = str(src.get("title") or "").lower()
    url = str(src.get("url") or "").lower()
    doc_kind = str(src.get("document_kind") or "")
    score = 0
    if domain == "fr.wikipedia.org":
        score += 55
    elif domain in {"babelio.com", "senscritique.com"}:
        score += 48
    elif any(domain == d or domain.endswith("." + d) for d in _HIGH_VALUE_LITERARY_DOMAINS):
        score += 36
    elif ".ac-" in domain or domain.startswith("ac-") and domain.endswith(".fr"):
        score += 34
    if doc_kind == "full_book_pdf":
        score += 38
    elif doc_kind == "study_sheet_pdf":
        score += 34
    elif doc_kind == "doc":
        score += 28
    if any(k in title or k in url for k in ("chapitre", "resume", "résumé", "analyse", "fiche", "personnage", "livre", "roman")):
        score += 15
    if len(str(src.get("snippet") or "")) > 120:
        score += 5
    return score


def deduplicate_book_sources(
    raw_batches: list[list[dict[str, str]]],
    *,
    limit: int = MAX_SOURCES_PER_SHEET,
    title: str = "",
    author: str = "",
) -> list[dict[str, Any]]:
    """Déduplique, filtre (anti-junk + pertinence livre) et trie par pertinence littéraire."""
    seen_urls: set[str] = set()
    cleaned: list[dict[str, Any]] = []
    for batch in raw_batches:
        for item in batch:
            url = str(item.get("url") or "").strip()
            if not _is_usable_source(url):
                continue
            key = url.split("#", 1)[0].rstrip("/").lower()
            if key in seen_urls:
                continue
            if title and not is_source_relevant_to_book(item, title=title, author=author):
                continue
            seen_urls.add(key)
            item_title = " ".join(str(item.get("title") or "").split()).strip()[:200]
            snippet = " ".join(str(item.get("snippet") or item.get("content") or "").split()).strip()[:MAX_SNIPPET_CHARS]
            domain = _extract_domain(url)
            if not item_title:
                item_title = domain or "Source littéraire"
            doc_kind = classify_book_document_kind(url=url, title=item_title, snippet=snippet)
            entry: dict[str, Any] = {
                "title": item_title,
                "url": url,
                "domain": domain,
                "snippet": snippet,
                "fetched": False,
                "extracted_chars": 0,
            }
            if doc_kind:
                entry["document_kind"] = doc_kind
            cleaned.append(entry)
    cleaned.sort(key=_source_priority_score, reverse=True)
    return cleaned[:limit]


async def _fetch_single_page_text(url: str) -> str:
    """Télécharge et extrait le texte propre d'une page HTML ou d'un document PDF/DOCX/DOC public (anti-SSRF strict)."""
    headers = {
        "User-Agent": DEFAULT_USER_AGENT,
        "Accept": "text/html,application/xhtml+xml,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/msword,text/plain;q=0.8,*/*;q=0.5",
        "Accept-Language": "fr-FR,fr;q=0.9,en;q=0.6",
    }
    is_likely_doc = detect_document_format(url) is not None
    max_bytes = MAX_DOC_FETCH_BYTES if is_likely_doc else MAX_FETCH_BYTES_PER_PAGE
    timeout_s = 12.0 if is_likely_doc else 8.0
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(timeout_s, connect=4.0), follow_redirects=False, headers=headers) as client:
            final_url, status_code, resp_headers, content, resp_encoding = await safe_stream_get(
                client,
                url,
                max_bytes=max_bytes,
                max_redirects=4,
                allow_private=False,
            )
        if status_code >= 400 or not content:
            return ""
        ctype = (resp_headers.get("content-type") or "").lower()
        doc_fmt = detect_document_format(final_url or url, ctype, content[:16])
        if doc_fmt is not None:
            return extract_book_document_text(content, doc_fmt, max_chars=MAX_DOC_EXTRACTED_CHARS)
        if "html" not in ctype and "text/plain" not in ctype:
            return ""
        decoded = content.decode(resp_encoding or "utf-8", errors="replace")
        if "text/plain" in ctype:
            text = " ".join(decoded.split())
        else:
            extractor = WebPageContentExtractor()
            extractor.feed(decoded)
            extractor.close()
            text = extractor.get_text()
        return text.strip()[:MAX_EXTRACTED_CHARS_PER_PAGE]
    except OfflineModeError:
        raise
    except Exception as exc:
        _logger.debug("Fiches de Lecture — fetch ignoré (%s) : %s", url[:120], exc)
        return ""


async def enrich_sources_with_full_text(
    sources: list[dict[str, Any]],
    *,
    max_pages: int = MAX_FETCH_PAGES,
) -> tuple[list[dict[str, Any]], dict[str, str]]:
    """Lit en parallèle le contenu complet des `max_pages` meilleures sources littéraires."""
    targets = sources[:max_pages]
    if not targets:
        return sources, {}

    texts = await asyncio.gather(*[_fetch_single_page_text(str(s["url"])) for s in targets], return_exceptions=False)
    full_texts: dict[str, str] = {}
    for src, text in zip(targets, texts):
        if len(text) >= 280:
            src["fetched"] = True
            src["extracted_chars"] = len(text)
            full_texts[str(src["url"])] = text
    return sources, full_texts


def format_sources_context(
    sources: list[dict[str, Any]],
    *,
    full_texts: dict[str, str] | None = None,
    max_chars: int = MAX_RESEARCH_CHARS,
) -> str:
    """Compile les textes complets extraits + snippets SearXNG en un dossier borné pour le LLM."""
    if not sources:
        return "Aucune source web disponible."
    full_map = full_texts or {}
    chunks: list[str] = []
    total = 0
    for src in sources:
        url = str(src.get("url") or "")
        body = full_map.get(url) or str(src.get("snippet") or "")
        kind = "Contenu intégral extrait" if url in full_map else "Extrait SearXNG"
        entry = f"Source : {src.get('title', '')} ({src.get('domain', '')}) [{kind}]\n{body}\n"
        if total + len(entry) > max_chars:
            remaining = max_chars - total
            if remaining > 400:
                chunks.append(entry[:remaining])
            break
        chunks.append(entry)
        total += len(entry)
    return "\n".join(chunks).strip()


async def _safe_search_batch(settings: Any, queries: list[str], *, per_query_limit: int = 5) -> list[list[dict[str, str]]]:
    assert_online_provider(settings, "la recherche littéraire SearXNG")

    async def _run_one(q: str) -> list[dict[str, str]]:
        try:
            return await search_web(settings, q, limit=per_query_limit)
        except OfflineModeError:
            raise
        except Exception as exc:
            _logger.warning("Fiches de Lecture — requête SearXNG échouée (%r) : %s", q[:120], exc)
            return []

    results = await asyncio.gather(*[_run_one(q) for q in queries], return_exceptions=False)
    return list(results)


def build_book_search_queries(
    *,
    title: str,
    author: str = "",
    study_level: str = "lycee",
) -> list[str]:
    """Construit 8 requêtes SearXNG précises (web littéraire + fiches PDF/DOC + texte intégral PDF)."""
    clean_title = title.strip()
    clean_author = author.strip()
    quoted_ref = f'"{clean_title}" "{clean_author}"' if clean_author else f'"{clean_title}"'
    plain_ref = f'"{clean_title}" {clean_author}'.strip()
    level_hint = _STUDY_LEVEL_QUERY_HINTS.get(study_level, _STUDY_LEVEL_QUERY_HINTS["lycee"])
    return [
        f"{quoted_ref} livre roman résumé",
        f"{quoted_ref} babelio avis critique",
        f"{plain_ref} site:fr.wikipedia.org",
        f"{plain_ref} résumé détaillé chapitres",
        f"{plain_ref} personnages intrigue analyse",
        f"{plain_ref} {level_hint}",
        f'{plain_ref} ("fiche de lecture" OR "dossier pédagogique" OR "résumé détaillé") (filetype:pdf OR filetype:docx OR filetype:doc OR pdf)',
        f'{plain_ref} ("texte intégral" OR "livre entier" OR "ebook" OR "ebooksgratuits" OR "wikisource") (filetype:pdf OR pdf)',
    ]


async def research_book_on_searxng(
    settings: Any,
    *,
    title: str,
    author: str = "",
    study_level: str = "lycee",
    summary_mode: str = "pages",
    fetch_full_pages: bool = True,
) -> tuple[list[dict[str, Any]], str]:
    """Effectue 6 requêtes SearXNG ultra-précises (titre + auteur) + lecture réelle des 4 meilleures pages."""
    assert_online_provider(settings, "la recherche littéraire SearXNG")
    if getattr(settings, "demo_mode", False):
        demo_sources: list[dict[str, Any]] = [
            {
                "title": f"{title.strip()} — Wikipédia",
                "url": "https://fr.wikipedia.org/wiki/Litt%C3%A9rature",
                "domain": "fr.wikipedia.org",
                "snippet": f"Article détaillé sur {title.strip()} ({author or 'auteur classique'}), découpage par chapitres, personnages principaux et contexte historique.",
                "fetched": True,
                "extracted_chars": 6400,
            },
            {
                "title": f"Résumé chapitre par chapitre de {title.strip()}",
                "url": "https://www.commentairecompose.fr/",
                "domain": "commentairecompose.fr",
                "snippet": f"Analyse détaillée des chapitres, thèmes et procédés stylistiques de {title.strip()}.",
                "fetched": True,
                "extracted_chars": 4800,
            },
            {
                "title": f"Critiques et réception de {title.strip()}",
                "url": "https://www.babelio.com/",
                "domain": "babelio.com",
                "snippet": f"Synthèse des avis de lecteurs et analyses critiques autour des thèmes et du style de {title.strip()}.",
                "fetched": False,
                "extracted_chars": 0,
            },
        ]
        return demo_sources, format_sources_context(demo_sources)

    queries = build_book_search_queries(title=title, author=author, study_level=study_level)
    batches = await _safe_search_batch(settings, queries, per_query_limit=5)
    sources = deduplicate_book_sources(batches, limit=MAX_SOURCES_PER_SHEET, title=title, author=author)

    # Passe de secours sans guillemets stricts si trop peu de résultats (ex. faute d'orthographe sur l'auteur ou titre)
    if len(sources) < 3:
        fallback_queries = [
            f"{title.strip()} {author.strip()} livre résumé babelio".strip(),
            f"{title.strip()} {author.strip()} roman éditeur critique".strip(),
        ]
        extra_batches = await _safe_search_batch(settings, fallback_queries, per_query_limit=6)
        sources = deduplicate_book_sources(
            batches + extra_batches,
            limit=MAX_SOURCES_PER_SHEET,
            title=title,
            author=author,
        )

    full_texts: dict[str, str] = {}
    if fetch_full_pages and sources:
        sources, full_texts = await enrich_sources_with_full_text(sources, max_pages=MAX_FETCH_PAGES)
    return sources, format_sources_context(sources, full_texts=full_texts)


async def research_book_recommendations_on_searxng(
    settings: Any,
    *,
    genres: list[str],
    moods: list[str],
    favorite_books: list[str],
    favorite_authors: list[str],
    mood_prompt: str = "",
) -> tuple[list[dict[str, Any]], str]:
    """Interroge SearXNG pour trouver des idées de lectures et critiques alignées sur les goûts."""
    assert_online_provider(settings, "la recherche d'idées de lectures SearXNG")
    if getattr(settings, "demo_mode", False):
        demo_sources: list[dict[str, Any]] = [
            {
                "title": "Sélection littéraire et critiques lecteurs",
                "url": "https://www.babelio.com/",
                "domain": "babelio.com",
                "snippet": "Sélection de romans incontournables et critiques argumentées selon les genres et ambiances demandés.",
                "fetched": False,
                "extracted_chars": 0,
            },
            {
                "title": "Critiques presse culturelle et livres recommandés",
                "url": "https://www.senscritique.com/livres",
                "domain": "senscritique.com",
                "snippet": "Avis détaillés de lecteurs, comparaisons d'auteurs et recommandations thématiques.",
                "fetched": False,
                "extracted_chars": 0,
            },
        ]
        return demo_sources, format_sources_context(demo_sources)

    genre_part = " ".join(genres[:3]) or "roman littérature"
    mood_part = " ".join(moods[:2])
    fav_part = " ".join((favorite_books[:2] + favorite_authors[:2])[:3])
    queries: list[str] = [
        f"meilleurs livres {genre_part} {mood_part} critiques avis babelio senscritique".strip(),
    ]
    if fav_part:
        queries.append(f"livres similaires à {fav_part} recommandations critiques".strip())
    if mood_prompt.strip():
        queries.append(f"recommandation livre {mood_prompt.strip()[:120]} critique avis lecteurs".strip())
    else:
        queries.append(f"idées de lecture {genre_part} coup de coeur critique presse littéraire".strip())

    batches = await _safe_search_batch(settings, queries, per_query_limit=5)
    sources = deduplicate_book_sources(batches, limit=MAX_SOURCES_DISCOVER)
    return sources, format_sources_context(sources)


async def research_book_reviews_on_searxng(
    settings: Any,
    *,
    title: str,
    author: str = "",
) -> tuple[list[dict[str, Any]], str]:
    """Recherche sur SearXNG les critiques presse et lecteurs d'un livre précis."""
    assert_online_provider(settings, "la recherche de critiques SearXNG")
    if getattr(settings, "demo_mode", False):
        demo_sources: list[dict[str, Any]] = [
            {
                "title": f"Critiques et avis sur {title.strip()}",
                "url": "https://www.babelio.com/",
                "domain": "babelio.com",
                "snippet": f"Avis lecteurs variés sur {title.strip()} : style marquant, thèmes profonds et quelques réserves sur le rythme.",
                "fetched": False,
                "extracted_chars": 0,
            },
        ]
        return demo_sources, format_sources_context(demo_sources)

    book_ref = f'"{title.strip()}" {author.strip()}'.strip()
    queries = [
        f"{book_ref} critique avis lecteurs babelio senscritique",
        f"{book_ref} critique littéraire presse le monde télérama",
    ]
    batches = await _safe_search_batch(settings, queries, per_query_limit=6)
    sources = deduplicate_book_sources(batches, limit=MAX_SOURCES_DISCOVER, title=title, author=author)
    return sources, format_sources_context(sources)
