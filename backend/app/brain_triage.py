"""Capture Express & rangement invisible IA (texte, URL web, dictée, PDF/doc) pour le Deuxième Cerveau."""

from __future__ import annotations

from datetime import datetime, timezone
import html as html_lib
import logging
from pathlib import Path
import re
from typing import Any

import httpx

from .brain_git import commit_vault_changes
from .brain_index import get_tree_summary, upsert_indexed_note
from .brain_vault import (
    build_new_note_content,
    ensure_unique_rel_path,
    get_user_vault_root,
    parse_note_content,
    resolve_vault_file,
    write_text_atomic,
)
from .courses_router_ai import extract_json_object
from .google_cloud import ProviderError, check_response, has_llm_access, json_body, post_chat_completion
from .web import fetch_and_parse_web_url

_logger = logging.getLogger("clair.brain_triage")
BRAIN_PRIMARY_MODEL = "google/gemini-3.8-flash"
_URL_ONLY_RE = re.compile(r"^https?://\S+$", re.IGNORECASE)
_ANY_URL_RE = re.compile(r"https?://[^\s<>\"']+", re.IGNORECASE)
_AMOUNT_RE = re.compile(r"(\d+(?:[.,]\d{1,2})?)\s*(?:€|eur|euros|\$|usd)", re.IGNORECASE)
_DATE_RE = re.compile(r"\b(20\d{2}-\d{2}-\d{2})\b")


async def call_brain_fast_llm(
    settings: Any,
    system_prompt: str,
    user_prompt: str,
    *,
    max_tokens: int = 1800,
    temperature: float = 0.2,
    timeout_seconds: float = 30.0,
) -> str | None:
    """Appel rapide vers google/gemini-helium (repli default_model) ; retourne None hors-ligne/demo."""
    from .offline_mode import is_offline_mode

    if getattr(settings, "demo_mode", False) or is_offline_mode(settings) or not has_llm_access(settings):
        return None
    candidates: list[str] = [BRAIN_PRIMARY_MODEL]
    for attr in ("skill_prompt_model", "default_model"):
        val = str(getattr(settings, attr, "") or "").strip()
        if val and val not in candidates:
            candidates.append(val)
    if "google/gemini-3.5-flash-lite" not in candidates:
        candidates.append("google/gemini-3.5-flash-lite")

    messages = [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": user_prompt},
    ]
    for model_id in candidates:
        payload: dict[str, Any] = {
            "model": model_id,
            "stream": False,
            "temperature": temperature,
            "max_tokens": max_tokens,
            "messages": messages,
        }
        if "helium" in model_id.lower() or "hydrogen" in model_id.lower():
            payload["reasoning_effort"] = "low"
        try:
            async with httpx.AsyncClient(
                timeout=httpx.Timeout(timeout_seconds, connect=8.0),
                follow_redirects=False,
            ) as client:
                resp = await post_chat_completion(settings, payload, client=client, provider_label="Deuxième Cerveau")
            check_response(resp, "Deuxième Cerveau")
            body = json_body(resp, "Deuxième Cerveau")
            text = (((body.get("choices") or [{}])[0].get("message") or {}).get("content") or "").strip()
            if text:
                return text
        except (httpx.HTTPError, ProviderError) as exc:
            _logger.warning("Brain fast LLM (%s) indisponible : %s", model_id, type(exc).__name__)
    return None


def _heuristic_triage(raw_text: str, existing_folders: list[str], source_url: str = "") -> dict[str, Any]:
    """Triage déterministe 100 % local (hors-ligne / repli sans LLM)."""
    clean = re.sub(r"[ \t]+", " ", raw_text.replace("\r\n", "\n")).strip()
    first_line = clean.splitlines()[0].lstrip("#-* ").strip() if clean else ""
    title = first_line[:76] if first_line else f"Note {datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M')}"
    lower = clean.lower()

    category = "note"
    folder = "Inbox"
    tags: list[str] = []
    properties: dict[str, Any] = {}

    if any(w in lower for w in ("facture", "tva", "montant", "paiement", "budget", "reçu", "coût")):
        category = "facture"
        folder = "Finances"
        tags.append("finances")
        m_amt = _AMOUNT_RE.search(clean)
        if m_amt:
            properties["montant"] = m_amt.group(0)
    elif any(w in lower for w in ("ingrédient", "recette", "cuisson", "four", "minutes", "grammes")):
        category = "recette"
        folder = "Recettes"
        tags.append("recette")
    elif any(w in lower for w in ("livre", "auteur", "chapitre", "lecture", "roman", "essai")):
        category = "lecture"
        folder = "Livres"
        tags.append("lecture")
        properties["statut"] = "à lire"
    elif any(w in lower for w in ("cours", "définition", "théorème", "formule", "exercice", "révision")):
        category = "cours"
        folder = "Cours"
        tags.append("cours")
    elif any(w in lower for w in ("projet", "roadmap", "architecture", "sprint", "déployer", "api")):
        category = "projet"
        folder = "Projets"
        tags.append("projet")
    elif any(w in lower for w in ("réunion", "compte-rendu", "ordre du jour", "participants", "meeting")):
        category = "reunion"
        folder = "Réunions"
        tags.append("reunion")

    # Réutiliser un dossier existant si un nom proche existe déjà
    for ef in existing_folders:
        if ef and ef.lower() == folder.lower():
            folder = ef
            break

    m_date = _DATE_RE.search(clean)
    date_str = m_date.group(1) if m_date else datetime.now(timezone.utc).strftime("%Y-%m-%d")
    if source_url:
        properties["source_url"] = source_url

    return {
        "title": title,
        "folder": folder,
        "category": category,
        "tags": sorted(set(tags)),
        "date": date_str,
        "properties": properties,
        "cleaned_body": clean,
        "ai_used": False,
    }


_SUMMARY_END_BOUNDARY_RE = re.compile(
    r"(?:^|\n)##\s+Synth[èe]se\s+d[ée]taill[ée]e[^\n]*\n[\s\S]*?"
    r"(?=(?:\n---\s*\n+|\n)##\s+(?:Transcript\s*/\s*Contenu\s+int[ée]gral|Connexions|Cartes\s+m[ée]moire|Sch[ée]mas\s*&)|\Z)",
    re.IGNORECASE,
)
_EXISTING_SUMMARY_PCT_RE = re.compile(
    r"(?:^|\n)##\s+Synth[èe]se\s+d[ée]taill[ée]e\s*\(\s*(\d{1,3})\s*%\s*\)",
    re.IGNORECASE,
)
# Nettoie les artefacts LaTeX / monétaires / pourcentages / caractères invisibles produits par LLM/OCR
_INVISIBLE_CHARS_RE = re.compile(r"[\u200B-\u200D\uFEFF\u00AD]")
_LATEX_CURRENCY_TRAIL_RE = re.compile(
    r"(?<!\\)(?<!\$)\$(?!\$)\s*([0-9][0-9.,\s\\,'’]*?)\s*(?:\\[,;!]?\s*)*(?:\\\$|\$)\s*\$(?!\$)"
)
_LATEX_CURRENCY_LEAD_RE = re.compile(
    r"(?<!\\)(?<!\$)\$(?!\$)\s*\\\$\s*(?:\\[,;!]?\s*)*([0-9][0-9.,\s\\,'’]*?)\s*\$(?!\$)"
)
_LATEX_CURRENCY_BARE_RE = re.compile(
    r"(?:\$\s*)?([0-9][0-9.,\s\\,'’]*?)\s*(?:\\[,;!]\s*)+\\\$"
)
_LATEX_EUR_WRAPPED_RE = re.compile(
    r"(?<!\\)(?<!\$)\$(?!\$)\s*([0-9][0-9.,\s\\,'’]*?)\s*(?:\\[,;!]?\s*)*(?:€|\\text\{\s*€\s*\}|\\euro\b)\s*\$(?!\$)"
)
_LATEX_EUR_BARE_RE = re.compile(r"([0-9][0-9.,\s\\,'’]*?)\s*(?:\\[,;!]\s*)+€")
_LATEX_PCT_WRAPPED_RE = re.compile(
    r"(?<!\\)(?<!\$)\$(?!\$)\s*([+-]?[0-9][0-9.,\s\\,'’]*?)\s*(?:\\[,;!]?\s*)*\\%\s*\$(?!\$)"
)
_LATEX_PCT_BARE_RE = re.compile(r"([+-]?[0-9][0-9.,\s\\,'’]*?)\s*(?:\\[,;!]\s*)+\\%")
_LATEX_LEADING_DOLLAR_NUM_RE = re.compile(
    r"(?<![\\A-Za-z0-9])\$([0-9]{1,3}(?:[,.\s][0-9]{3})*(?:\.[0-9]+)?)\b(?![^$\n]*[=<>+\-*/^_\\])"
)
_CODE_SPAN_RE = re.compile(r"```[\s\S]*?```|`[^`\n]+`")
_MATH_SPAN_RE = re.compile(
    r"(?<!\\)\$\$(?!\$)[\s\S]+?(?<!\\)\$\$(?!\$)|(?<!\\)\$(?!\$|\s)(?:\\.|[^$\\\n])+?(?<!\\|\s)\$(?!\$)"
)
_PAREN_MATH_RE = re.compile(r"\\\(([^()\n]*(?:\([^()\n]*\)[^()\n]*)*?)\\\)")
_BRACKET_MATH_RE = re.compile(r"\\\[([\s\S]+?)\\\]")


def _format_human_num(raw_num: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"\\[,;!]", " ", raw_num.replace("\u00A0", " "))).strip()


def clean_latex_currency_artifacts(text: str) -> str:
    """Nettoie uniquement les artefacts monétaires et pourcentages LaTeX (sûr sur du HTML ou du Markdown)."""
    if not text:
        return ""
    cleaned = _LATEX_CURRENCY_TRAIL_RE.sub(lambda m: f"{_format_human_num(m.group(1))} $", text)
    cleaned = _LATEX_CURRENCY_LEAD_RE.sub(lambda m: f"${_format_human_num(m.group(1))}", cleaned)
    cleaned = _LATEX_CURRENCY_BARE_RE.sub(lambda m: f"{_format_human_num(m.group(1))} $", cleaned)
    cleaned = _LATEX_EUR_WRAPPED_RE.sub(lambda m: f"{_format_human_num(m.group(1))} €", cleaned)
    cleaned = _LATEX_EUR_BARE_RE.sub(lambda m: f"{_format_human_num(m.group(1))} €", cleaned)
    cleaned = _LATEX_PCT_WRAPPED_RE.sub(lambda m: f"{_format_human_num(m.group(1))} %", cleaned)
    cleaned = _LATEX_PCT_BARE_RE.sub(lambda m: f"{_format_human_num(m.group(1))} %", cleaned)
    return cleaned


def sanitize_brain_text(raw_text: str) -> str:
    """Nettoyeur canonique de texte / Markdown pour l'ensemble du Deuxième Cerveau :
    - Supprime les caractères invisibles (ZWSP, BOM, soft hyphen) et normalise les sauts de ligne.
    - Décode les entités HTML parasites (`&#x27;`, `&nbsp;`, `&rsquo;`, etc.).
    - Convertit les prix/pourcentages LaTeX (`$58\\,000\\,\\$$`, `$120\\,€$`, `$75\\%$`, `$58,000`) en texte lisible.
    - Normalise `\\(...\\)` / `\\[...\\]` en `$...$` / `$$...$$` hors blocs de code.
    - Supprime les espaces fines LaTeX orphelines (`\\,`, `\\;`, `\\!`) hors blocs math/code.
    """
    if not raw_text:
        return ""
    cleaned = raw_text.replace("\r\n", "\n").replace("\r", "\n")
    cleaned = _INVISIBLE_CHARS_RE.sub("", cleaned).replace("\u00A0", " ")
    if "&" in cleaned:
        cleaned = html_lib.unescape(cleaned).replace("\u00A0", " ")

    # Protéger les blocs de code (`...` et ```...```)
    code_spans: list[str] = []

    def _stash_code(m: re.Match[str]) -> str:
        idx = len(code_spans)
        code_spans.append(m.group(0))
        return f"\uE000CODE_{idx}\uE001"

    cleaned = _CODE_SPAN_RE.sub(_stash_code, cleaned)
    cleaned = clean_latex_currency_artifacts(cleaned)
    cleaned = _LATEX_LEADING_DOLLAR_NUM_RE.sub(lambda m: f"{m.group(1)} $", cleaned)
    cleaned = _PAREN_MATH_RE.sub(lambda m: f"${m.group(1).strip()}$", cleaned)
    cleaned = _BRACKET_MATH_RE.sub(lambda m: f"$${m.group(1).strip()}$$", cleaned)

    # Protéger les formules math légitimes avant d'enlever les `\,`, `\;`, `\$`, `\%` orphelins hors math
    math_spans: list[str] = []

    def _stash_math(m: re.Match[str]) -> str:
        idx = len(math_spans)
        math_spans.append(m.group(0))
        return f"\uE000MATH_{idx}\uE001"

    cleaned = _MATH_SPAN_RE.sub(_stash_math, cleaned)
    cleaned = re.sub(r"(\d)\s*\\[,;!]\s*(\d)", r"\1 \2", cleaned)
    cleaned = re.sub(r"\\[,;!]", " ", cleaned)
    cleaned = cleaned.replace("\\$", "$").replace("\\%", "%")

    cleaned = re.sub(r"\uE000MATH_(\d+)\uE001", lambda m: math_spans[int(m.group(1))], cleaned)
    cleaned = re.sub(r"\uE000CODE_(\d+)\uE001", lambda m: code_spans[int(m.group(1))], cleaned)
    return cleaned.strip()


def sanitize_summary_markdown(md_text: str) -> str:
    """Normalise le Markdown d'une synthèse IA :
    - Applique `sanitize_brain_text` (monnaies, pourcentages, entités HTML, caractères invisibles, LaTeX).
    - Rabaisse les titres `# ` / `## ` internes en `### ` pour que `## Synthèse détaillée` reste l'unique section parente.
    """
    if not md_text:
        return ""
    cleaned = sanitize_brain_text(md_text)

    out_lines: list[str] = []
    in_fence = False
    for line in cleaned.splitlines():
        if line.lstrip().startswith("```"):
            in_fence = not in_fence
            out_lines.append(line)
            continue
        if not in_fence:
            if line.startswith("# "):
                line = "### " + line[2:].strip()
            elif line.startswith("## ") and not re.match(r"^##\s+Synth[èe]se\s+d[ée]taill[ée]e", line, re.IGNORECASE):
                line = "### " + line[3:].strip()
        out_lines.append(line)
    return "\n".join(out_lines).strip()


def _extract_source_text_for_summary(body: str) -> str:
    """Extrait la source de vérité d'une note (priorité au Transcript intégral, sans re-résumer l'ancienne synthèse)."""
    raw = (body or "").strip()
    if not raw:
        return ""
    m_tr = re.search(r"(?:^|\n)##\s+Transcript\s*/\s*Contenu\s+int[ée]gral\s*\n+([\s\S]+)$", raw, re.IGNORECASE)
    if m_tr:
        tr = m_tr.group(1).strip()
        tr = re.sub(r"\n+##\s+Connexions\b[\s\S]*$", "", tr, flags=re.IGNORECASE).strip()
        if tr:
            return tr
    # Retirer une éventuelle ancienne section Synthèse détaillée (y compris ses sous-parties) ou Connexions
    cleaned = _SUMMARY_END_BOUNDARY_RE.sub("\n", raw)
    cleaned = re.sub(r"\n+##\s+Connexions\b[\s\S]*$", "", cleaned, flags=re.IGNORECASE).strip()
    return cleaned or raw


async def generate_detailed_summary(
    settings: Any,
    *,
    title: str,
    raw_text: str,
    target_pct: int = 75,
) -> str:
    """Génère une synthèse structurée en Markdown ciblant `target_pct` % (10..100) du texte source."""
    clean_text = (raw_text or "").strip()[:36_000]
    pct = max(10, min(100, int(target_pct)))
    if len(clean_text) < 180:
        return ""
    target_chars = max(300, int(len(clean_text) * (pct / 100.0)))
    sys_prompt = (
        "Tu rédiges une synthèse structurée en français d'une note, vidéo ou page web pour un Deuxième Cerveau. "
        f"Règle impérative : ton texte doit représenter environ {pct} % de la longueur du texte source. "
        "Structure proprement en Markdown :\n"
        "- Utilise uniquement des sous-titres `###` et `####` (jamais `#` ni `##`, réservés à la structure de la note).\n"
        "- Règle stricte sur les devises : n'entoure JAMAIS des prix ou montants en dollars de `$` ou LaTeX "
        "(écris toujours `58 000 $` ou `58 000 USD`, jamais `$58,000` ni `$58\\,000\\,\\$$`). "
        "Réserve `$...$` exclusivement aux vraies formules mathématiques (ex: `$RSI > 70$`).\n"
        "- Conserve les arguments, étapes, chiffres, dates, exemples, tableaux utiles et nuances à proportion du pourcentage demandé.\n"
        "Réponds uniquement en Markdown, sans préambule ni conclusion méta."
    )
    usr_prompt = (
        f"Titre : {title or 'Note'}\n"
        f"Longueur cible : environ {target_chars} caractères (~{pct} % du texte ci-dessous).\n\n"
        f"Texte source :\n{clean_text}"
    )
    llm_sum = await call_brain_fast_llm(
        settings,
        sys_prompt,
        usr_prompt,
        max_tokens=8000,
        temperature=0.2,
        timeout_seconds=75.0,
    )
    if llm_sum and len(llm_sum.strip()) >= 80:
        return sanitize_summary_markdown(llm_sum)
    # Repli local déterministe proportionnel à target_pct si hors-ligne
    if pct >= 95:
        return sanitize_summary_markdown(clean_text)
    cut = max(240, min(len(clean_text), target_chars))
    return sanitize_summary_markdown(clean_text[:cut].rsplit(" ", 1)[0].strip() + ("…" if cut < len(clean_text) else ""))


async def build_url_rich_markdown(
    settings: Any,
    *,
    title: str,
    source_url: str,
    raw_text: str,
    user_note: str = "",
    summary_pct: int = 75,
) -> str:
    """Construit une note complète pour un lien web ou une vidéo :
    1) Synthèse très détaillée (~75 % par défaut) générée par google/gemini-helium
    2) Transcript / Contenu intégral conservé à 100 %.
    """
    clean_text = (raw_text or "").strip()[:120_000]
    header_parts: list[str] = []
    if title.strip():
        header_parts.append(f"# {title.strip()}")
    header_parts.append(f"Source : {source_url}")
    if user_note.strip():
        header_parts.append(f"> {user_note.strip()}")
    header_block = "\n\n".join(header_parts)

    if not clean_text:
        return f"{header_block}\n\nLien : [{title or source_url}]({source_url})\n"

    detailed_summary = ""
    if summary_pct > 0 and len(clean_text) >= 400:
        detailed_summary = await generate_detailed_summary(
            settings,
            title=title or source_url,
            raw_text=clean_text,
            target_pct=summary_pct,
        )

    sections: list[str] = [header_block]
    if detailed_summary:
        sections.append(f"## Synthèse détaillée ({summary_pct} %)\n\n{detailed_summary}")
    sections.append(f"## Transcript / Contenu intégral\n\n{clean_text}")
    return "\n\n---\n\n".join(sections) + "\n"


async def analyze_express_capture(
    settings: Any,
    brain_data_dir: Path,
    user_id: str,
    *,
    raw_text: str,
) -> dict[str, Any]:
    """Analyse une capture en vrac (texte ou URL web), nettoie et propose un classement."""
    text = (raw_text or "").strip()
    if not text:
        raise ValueError("La capture est vide.")

    source_url = ""
    working_text = text
    url_attachment: dict[str, Any] | None = None

    url_match = _URL_ONLY_RE.match(text) or (_ANY_URL_RE.search(text) if len(text) <= 320 else None)
    if url_match:
        source_url = url_match.group(0).rstrip(".,);]")
        try:
            from .youtube import extract_youtube_video_id

            video_id = extract_youtube_video_id(source_url)
            fetched_name, _, mime, fetched_text, _ = await fetch_and_parse_web_url(settings, source_url)
            fetched_title = Path(fetched_name).stem.replace("_", " ").strip() if fetched_name else ""
            if fetched_text and fetched_text.strip():
                user_note = text.replace(url_match.group(0), "").strip()
                working_text = await build_url_rich_markdown(
                    settings,
                    title=fetched_title or source_url,
                    source_url=source_url,
                    raw_text=fetched_text,
                    user_note=user_note,
                )
            url_attachment = {
                "filename": (fetched_title or source_url)[:160],
                "asset_path": "",
                "asset_url": source_url,
                "mime": "video/youtube" if video_id else (mime or "text/html"),
                "extraction_method": "youtube_transcript" if video_id else "web_fetch",
            }
            if video_id:
                url_attachment["video_id"] = video_id
        except Exception as exc:
            _logger.info("Capture URL fallback (%s) : %s", source_url, type(exc).__name__)
            working_text = f"Lien capturé : {source_url}"

    tree = get_tree_summary(brain_data_dir, user_id)
    existing_folders = [f["path"] for f in tree.get("folders", []) if f.get("path")]
    proposal = _heuristic_triage(working_text, existing_folders, source_url=source_url)
    if url_attachment:
        proposal["properties"]["attachments"] = [url_attachment]

    if source_url:
        # Pour un lien web ou une vidéo : on conserve le transcript / contenu intégral sans jamais le résumer
        sys_prompt = (
            "Tu es un assistant de classement discret pour un bloc-notes personnel. "
            "À partir de cet extrait d'une page web ou d'une transcription vidéo, déduis uniquement : "
            "un titre clair et précis, le meilleur dossier parmi les dossiers existants (ou un nouveau dossier simple en 1-2 mots), "
            "une catégorie (note, projet, facture, recette, lecture, cours, reunion), 1 à 3 tags/thèmes pertinents et généraux en français (jamais de mots vides, d'adverbes, de hashtags SEO ni de tags techniques comme 'web' ou 'video'), "
            "et d'éventuelles propriétés structurées utiles (ex: auteur, chaîne, sujet). "
            "Ne résume PAS le corps du texte (il est conservé intégralement). "
            'Réponds UNIQUEMENT en JSON strict : {"title":"...","folder":"...","category":"...","tags":["..."],"properties":{}}.'
        )
    else:
        sys_prompt = (
            "Tu es un assistant de classement discret pour un bloc-notes personnel. "
            "Nettoie légèrement le texte (corrige ponctuation/fautes évidentes sans résumer : "
            "conserve au moins 80 % du texte initial et tous les détails, chiffres, citations et formules), "
            "déduis un titre court, le meilleur dossier parmi les dossiers existants (ou un nouveau dossier simple en 1-2 mots), "
            "une catégorie (note, projet, facture, recette, lecture, cours, reunion), 1 à 3 tags/thèmes pertinents et généraux (jamais de mots vides ni d'adverbes), "
            "et d'éventuelles propriétés structurées utiles (ex: auteur, montant, statut). "
            'Réponds UNIQUEMENT en JSON strict : {"title":"...","folder":"...","category":"...","tags":["..."],"properties":{},"cleaned_body":"..."}.'
        )
    usr_prompt = (
        f"Dossiers existants : {', '.join(existing_folders) if existing_folders else 'Aucun (Inbox, Projets, Finances, Livres...)'}\n"
        f"Contenu capturé :\n{working_text[:8000]}"
    )

    llm_raw = await call_brain_fast_llm(settings, sys_prompt, usr_prompt, max_tokens=2200, temperature=0.15)
    if llm_raw:
        parsed = extract_json_object(llm_raw)
        if isinstance(parsed, dict) and parsed.get("title"):
            proposal["title"] = str(parsed["title"]).strip()[:120] or proposal["title"]
            if parsed.get("folder"):
                proposal["folder"] = str(parsed["folder"]).strip().strip("/")[:80] or proposal["folder"]
            if parsed.get("category"):
                proposal["category"] = str(parsed["category"]).strip().lower()[:32]
            if isinstance(parsed.get("tags"), list):
                cleaned_capture_tags = sanitize_suggested_tags(
                    [str(t) for t in parsed["tags"]],
                    limit=MAX_AUTO_TAGS,
                )
                if cleaned_capture_tags:
                    proposal["tags"] = cleaned_capture_tags
            if isinstance(parsed.get("properties"), dict):
                merged_props = dict(proposal["properties"])
                for k, v in parsed["properties"].items():
                    clean_k = re.sub(r"[^a-zA-Z0-9_]", "_", str(k).strip().lower()).strip("_")
                    if clean_k and clean_k not in {"id", "title", "status", "type", "tags", "attachments"} and v not in (None, ""):
                        merged_props[clean_k] = v
                proposal["properties"] = merged_props
            # Garde-fou anti-résumé : pour toute URL/vidéo on garde 100 % du transcript intégral ;
            # pour du texte brut, on n'accepte cleaned_body que s'il préserve au moins 50 % du texte initial.
            if not source_url and isinstance(parsed.get("cleaned_body"), str):
                candidate_body = parsed["cleaned_body"].strip()
                if candidate_body and len(candidate_body) >= int(len(working_text) * 0.5):
                    proposal["cleaned_body"] = candidate_body
            proposal["ai_used"] = True

    return proposal


def save_triaged_capture(
    brain_data_dir: Path,
    user_id: str,
    *,
    title: str,
    folder: str,
    body: str,
    tags: list[str] | None = None,
    date_str: str = "",
    category: str = "note",
    properties: dict[str, Any] | None = None,
    git_enabled: bool = True,
) -> dict[str, Any]:
    vault_root = get_user_vault_root(brain_data_dir, user_id)
    rel_path = ensure_unique_rel_path(vault_root, folder or "Inbox", title or "Note")
    norm_rel, target = resolve_vault_file(vault_root, rel_path, require_ext=".md")
    extra_fm = dict(properties or {})
    if category and category != "note":
        extra_fm["category"] = category
    nid, raw_content = build_new_note_content(
        title=title or "Note",
        body=body,
        status="seed",
        note_type="note",
        tags=tags or [],
        date_str=date_str or datetime.now(timezone.utc).strftime("%Y-%m-%d"),
        extra_frontmatter=extra_fm,
    )
    write_text_atomic(target, raw_content)
    parsed = parse_note_content(norm_rel, raw_content, fallback_id=nid)
    upsert_indexed_note(brain_data_dir, user_id, parsed, target.stat().st_mtime)
    commit_vault_changes(
        vault_root,
        f"Capture Express : {parsed.title}",
        rel_paths=[norm_rel],
        enabled=git_enabled,
    )
    return {
        "note_id": parsed.note_id,
        "rel_path": parsed.rel_path,
        "folder": parsed.folder,
        "title": parsed.title,
        "tags": parsed.tags,
    }


MAX_AUTO_TAGS = 3
_TECHNICAL_TAGS = frozenset(
    {
        "web", "import", "inbox", "journal", "note", "notes", "lien", "liens", "url",
        "video", "vidéo", "videos", "vidéos", "youtube", "vocal", "audio", "pdf", "html", "docx",
    }
)
_STOPWORDS = frozenset(
    {
        # Français : déterminants, pronoms, prépositions, conjonctions, adverbes & mots génériques
        "les", "des", "une", "pour", "dans", "avec", "sur", "par", "plus", "tout", "tous", "toute", "toutes",
        "cette", "cet", "ces", "sont", "être", "etre", "avoir", "mais", "comme", "aussi", "sans", "entre",
        "vers", "chez", "dont", "leurs", "notre", "votre", "nous", "vous", "elles", "ils", "elle", "lui",
        "leur", "fait", "faire", "fais", "faut", "peut", "peuvent", "pouvoir", "doit", "doivent", "devoir",
        "veux", "veut", "vouloir", "sais", "sait", "savoir", "vois", "voit", "voir", "dire", "dit", "aller",
        "vais", "passe", "passer", "prendre", "prend", "donne", "donner", "mettre", "venir", "vient", "reste",
        "rester", "partir", "très", "tres", "donc", "bien", "vraiment", "juste", "beaucoup", "encore",
        "toujours", "jamais", "déjà", "deja", "moins", "trop", "assez", "puis", "après", "apres", "avant",
        "quand", "alors", "comment", "parce", "quelque", "quelques", "chaque", "plusieurs", "certain",
        "certaine", "certains", "autres", "autre", "même", "meme", "mêmes", "memes", "seul", "seule",
        "premier", "première", "premiere", "dernier", "dernière", "derniere", "petit", "petite", "petits",
        "grand", "grande", "grands", "gros", "grosse", "bon", "bonne", "bons", "bonnes", "meilleur",
        "meilleure", "meilleurs", "pire", "vrai", "vraie", "faux", "nouveau", "nouvelle", "nouveaux",
        "ancien", "rien", "personne", "celui", "celle", "ceux", "celles", "voici", "voilà", "voila",
        "ainsi", "cependant", "pourtant", "ensuite", "enfin", "sinon", "soit", "pendant", "depuis",
        "contre", "sous", "selon", "malgré", "malgre", "grâce", "grace", "hors", "près", "pres", "loin",
        "haut", "vide", "plein", "long", "court", "vite", "lent", "fort", "forte", "faible", "simplement",
        "seulement", "évidemment", "evidemment", "exactement", "franchement", "clairement", "généralement",
        "generalement", "notamment", "surtout", "plutôt", "plutot", "souvent", "parfois", "bref", "super",
        "niveau", "niveaux", "chose", "choses", "truc", "trucs", "partie", "parties", "temps", "fois",
        "moment", "point", "points", "côté", "cote", "genre", "type", "sorte", "façon", "facon", "manière",
        "maniere", "exemple", "exemples", "effet", "cause", "raison", "base", "coup", "mode", "sujet",
        "page", "note", "notes", "texte", "lien", "liens", "source", "sources", "titre", "sans", "connexions",
        "references", "références", "synthèse", "synthese", "résumé", "resume", "contenu", "intégral",
        "integral", "transcript", "description", "section", "sections", "chapitre", "chapitres",
        "introduction", "conclusion", "étape", "etape", "étapes", "etapes", "liste", "tableau", "vidéo",
        "video", "vidéos", "videos", "chaîne", "chaine", "épisode", "episode", "bonjour", "salut", "merci",
        "commentaire", "commentaires", "abonnez", "attention", "maison", "explications", "utile",
        # Anglais : stopwords & bruit YouTube/web
        "the", "and", "for", "with", "that", "this", "from", "are", "was", "were", "have", "has", "had",
        "not", "but", "you", "your", "can", "all", "one", "two", "three", "more", "most", "about", "into",
        "than", "then", "also", "very", "just", "really", "like", "some", "what", "when", "where", "which",
        "while", "there", "their", "they", "them", "these", "those", "would", "could", "should", "will",
        "been", "being", "does", "did", "doing", "done", "make", "made", "take", "took", "give", "gave",
        "get", "got", "going", "goes", "went", "come", "came", "know", "knew", "think", "thought", "look",
        "want", "need", "feel", "seem", "good", "great", "best", "better", "worst", "well", "much", "many",
        "only", "even", "still", "back", "here", "over", "such", "each", "other", "another", "same", "every",
        "both", "few", "through", "after", "before", "under", "again", "once", "because", "until", "during",
        "without", "between", "against", "around", "down", "away", "right", "left", "high", "little",
        "small", "large", "next", "last", "first", "second", "third", "part", "thing", "things", "time",
        "times", "year", "years", "people", "person", "way", "ways", "work", "level", "levels", "stuff",
        "actually", "basically", "literally", "pretty", "quite", "kind", "sort", "guys", "everyone",
        "welcome", "today", "channel", "subscribe", "watch", "watching", "click", "link", "below",
        "ranking", "tier", "top", "http", "https", "www", "com", "org", "pdf", "html", "docx", "png",
        "jpg", "jpeg",
    }
)
_TAG_TOKEN_RE = re.compile(r"[a-zA-ZÀ-ÿ][a-zA-Z0-9À-ÿ_-]{2,24}")
_BOILERPLATE_HEADING_RE = re.compile(
    r"(?:^|\n)#{1,4}\s+(?:Synth[èe]se\s+d[ée]taill[ée]e|Transcript\s*/\s*Contenu\s+int[ée]gral|Connexions|Actions\s*&\s*T[âa]ches|Notes\s+structur[ée]es|Transcription\s+vocale\s+brute)[^\n]*",
    re.IGNORECASE,
)


def _normalize_title_key(value: str) -> str:
    return re.sub(r"[^a-z0-9à-ÿ]+", " ", (value or "").strip().lower()).strip()


def sanitize_suggested_tags(raw_tags: list[str], *, limit: int = MAX_AUTO_TAGS) -> list[str]:
    """Nettoie, déduplique et borne une liste de tags proposés (sans mots vides ni tags techniques)."""
    cleaned: list[str] = []
    seen: set[str] = set()
    for raw in raw_tags:
        tag = re.sub(r"\s+", "-", str(raw or "").strip().lstrip("#").lower()).strip("_-")
        if (
            not tag
            or len(tag) < 2
            or len(tag) > 32
            or tag.isdigit()
            or tag in _STOPWORDS
            or tag in _TECHNICAL_TAGS
            or tag in seen
        ):
            continue
        seen.add(tag)
        cleaned.append(tag)
        if len(cleaned) >= limit:
            break
    return cleaned


def _extract_local_tags(
    title: str,
    body: str,
    existing_vault_tags: list[str],
    limit: int = MAX_AUTO_TAGS,
) -> list[str]:
    """Extrait jusqu'à `limit` (défaut 3) thèmes/tags pertinents localement, sans mots vides ni faux positifs."""
    clean_title = (title or "").strip()
    clean_body = _ANY_URL_RE.sub(" ", (body or "")[:8000])
    clean_body = _CODE_SPAN_RE.sub(" ", clean_body)
    clean_body = _BOILERPLATE_HEADING_RE.sub(" ", clean_body)
    combined_lower = f"{clean_title}\n{clean_body}".lower()
    title_lower = clean_title.lower()

    chosen: list[str] = []
    seen: set[str] = set()

    # 1. Réutiliser en priorité les thèmes existants du coffre mentionnés en mot entier
    for vt in existing_vault_tags:
        clean_vt = vt.strip().lstrip("#").lower()
        if (
            not clean_vt
            or clean_vt in _TECHNICAL_TAGS
            or clean_vt in _STOPWORDS
            or clean_vt in seen
        ):
            continue
        pattern = rf"(?<![a-zA-Z0-9À-ÿ]){re.escape(clean_vt)}(?![a-zA-Z0-9À-ÿ])"
        # Pour les tags très courts (2 caractères ex: "ia", "ai"), exiger une occurrence dans le titre ou >= 2 dans le corps
        if len(clean_vt) < 3:
            matched = bool(re.search(pattern, title_lower)) or len(re.findall(pattern, combined_lower)) >= 2
        else:
            matched = bool(re.search(pattern, combined_lower))
        if matched:
            chosen.append(clean_vt)
            seen.add(clean_vt)
            if len(chosen) >= limit:
                return chosen

    # 2. Compléter avec les mots significatifs (titre pondéré 4x, corps 1x, score >= 2)
    scores: dict[str, int] = {}
    for tok in _TAG_TOKEN_RE.findall(clean_title):
        w = tok.lower().strip("_-")
        if len(w) < 4 or w in _STOPWORDS or w in _TECHNICAL_TAGS or w.isdigit():
            continue
        scores[w] = scores.get(w, 0) + 4
    for tok in _TAG_TOKEN_RE.findall(clean_body):
        w = tok.lower().strip("_-")
        if len(w) < 4 or w in _STOPWORDS or w in _TECHNICAL_TAGS or w.isdigit():
            continue
        scores[w] = scores.get(w, 0) + 1

    for word, score in sorted(scores.items(), key=lambda kv: (-kv[1], kv[0])):
        if score < 2:
            continue
        if word not in seen:
            chosen.append(word)
            seen.add(word)
            if len(chosen) >= limit:
                break
    return chosen[:limit]


async def analyze_note_suggestions(
    settings: Any,
    brain_data_dir: Path,
    user_id: str,
    *,
    note_id: str,
    title: str,
    folder: str,
    body: str,
    existing_tags: list[str],
    summary_pct: int = 0,
    use_para: bool = False,
) -> dict[str, Any]:
    """Analyse une note via google/gemini-helium et propose titre, dossier, tags/thèmes et liens."""
    from .brain_index import list_indexed_notes
    from .brain_semantic import get_note_connections
    from .brain_vault import normalize_relation_type, split_frontmatter

    tree = get_tree_summary(brain_data_dir, user_id)
    existing_folders = [f["path"] for f in tree.get("folders", []) if f.get("path")]
    existing_vault_tags = [
        str(t["tag"]).strip().lstrip("#").lower()
        for t in tree.get("tags", [])
        if t.get("tag") and str(t["tag"]).strip().lower() not in {"import", "inbox", "journal"}
    ]
    all_notes = [n for n in list_indexed_notes(brain_data_dir, user_id, limit=120) if n["note_id"] != note_id]
    sem_conn = get_note_connections(brain_data_dir, user_id, note_id, limit=6)
    already_linked_ids = {
        str(lnk.get("target_note_id") or "")
        for lnk in sem_conn.get("outgoing", [])
        if lnk.get("target_note_id")
    }

    # Repli local déterministe (toujours riche en tags et liens locaux)
    heur = _heuristic_triage(body or title, existing_folders)
    suggested_title = (
        title.strip()
        if title.strip() and title.strip().lower() not in {"sans titre", "nouvelle note"}
        else heur["title"]
    )
    suggested_folder = folder.strip() or heur["folder"]
    local_tags = _extract_local_tags(title, body, existing_vault_tags, limit=MAX_AUTO_TAGS)
    suggested_tags = sanitize_suggested_tags([*existing_tags, *heur["tags"], *local_tags], limit=MAX_AUTO_TAGS)

    local_sim_pct_by_id: dict[str, int] = {
        str(s["note_id"]): int(round(float(s.get("similarity") or 0) * 100))
        for s in sem_conn.get("similar", [])
    }
    local_links: list[dict[str, Any]] = []
    for s in sem_conn.get("similar", [])[:5]:
        pct = local_sim_pct_by_id.get(str(s["note_id"]), 0)
        if pct < 10 or s["note_id"] in already_linked_ids:
            continue
        local_links.append(
            {
                "note_id": s["note_id"],
                "title": s["title"],
                "folder": s["folder"],
                "relation_type": "references",
                "similarity_pct": pct,
                "reason": "Proximité sémantique détectée localement",
            }
        )
    suggested_links: list[dict[str, Any]] = list(local_links)

    notes_by_title = {_normalize_title_key(n["title"]): n for n in all_notes}
    notes_by_id = {n["note_id"]: n for n in all_notes}

    # Charger un court extrait pour chaque note du catalogue afin d'aider le LLM à détecter les vrais liens
    vault_root = get_user_vault_root(brain_data_dir, user_id)
    catalog_lines: list[str] = []
    for n in all_notes[:40]:
        excerpt = ""
        try:
            _, p = resolve_vault_file(vault_root, str(n["rel_path"]), require_ext=".md")
            _, b = split_frontmatter(p.read_text(encoding="utf-8"))
            excerpt = re.sub(r"\s+", " ", b).strip()[:140]
        except Exception:
            excerpt = ""
        tags_str = ",".join(n.get("tags") or []) or "aucun"
        catalog_lines.append(
            f"- id={n['note_id']} | titre={n['title']} | dossier={n['folder'] or 'Racine'} "
            f"| tags={tags_str} | extrait={excerpt}"
        )

    folder_instruction = (
        "2. le meilleur dossier selon la méthode PARA (`Projets/<sujet>`, `Domaines/<sujet>`, `Ressources/<sujet>` ou `Archives`),\n"
        if use_para
        else "2. le meilleur dossier (parmi les dossiers existants ou un nouveau dossier court),\n"
    )
    sys_prompt = (
        "Tu es l'assistant d'organisation d'un Deuxième Cerveau. "
        "Analyse la note fournie et propose systématiquement :\n"
        "1. un titre clair et précis,\n"
        + folder_instruction
        + "3. 2 à 3 tags/thèmes pertinents et généraux en français (en minuscules, sans #, jamais de mots vides/adverbes ni de tags techniques comme 'web' ou 'import') — réutilise en priorité les thèmes existants du coffre s'ils conviennent pour regrouper les notes liées,\n"
        "4. des métadonnées de fiche `metadata` (`author`, `source_date` YYYY-MM-DD si identifiable, `source_type` parmi note/cours/video/article/projet),\n"
        "5. uniquement les liens réellement pertinents (pertinence >= 10 %) vers les autres notes du catalogue, avec leur id exact, leur titre, le type de relation parmi "
        "references, depends_on, contradicts, precedes, causes, improves, un pourcentage de pertinence entier `similarity_pct` entre 10 et 100, et une raison concise en 1 phrase. "
        "Ne propose aucun lien hors-sujet ou inférieur à 10 %.\n"
        'Réponds UNIQUEMENT en JSON strict : '
        '{"title":"...","folder":"...","tags":["..."],"metadata":{"author":"","source_date":"","source_type":"note"},"links":[{"note_id":"...","title":"...","relation_type":"references","similarity_pct":85,"reason":"..."}]}.'
    )
    usr_prompt = (
        f"Titre actuel : {title}\n"
        f"Dossier actuel : {folder or 'Racine'}\n"
        f"Tags actuels de la note : {', '.join(existing_tags) if existing_tags else 'Aucun'}\n"
        f"Dossiers existants : {', '.join(existing_folders) if existing_folders else 'Aucun'}\n"
        f"Thèmes/tags existants dans le coffre : {', '.join(existing_vault_tags[:30]) if existing_vault_tags else 'Aucun'}\n\n"
        f"Catalogue des autres notes existantes :\n"
        + ("\n".join(catalog_lines) if catalog_lines else "(Aucune autre note pour le moment)")
        + f"\n\nContenu de la note à analyser :\n{(body or title)[:7000]}"
    )

    suggested_metadata: dict[str, str] = {
        "author": "",
        "source_date": str(heur.get("date") or ""),
        "source_type": str(heur.get("category") or "note"),
    }
    ai_used = False
    llm_raw = await call_brain_fast_llm(settings, sys_prompt, usr_prompt, max_tokens=1600, temperature=0.15)
    if llm_raw:
        parsed = extract_json_object(llm_raw)
        if isinstance(parsed, dict):
            ai_used = True
            if isinstance(parsed.get("title"), str) and parsed["title"].strip():
                suggested_title = parsed["title"].strip()[:140]
            if isinstance(parsed.get("folder"), str) and parsed["folder"].strip():
                suggested_folder = parsed["folder"].strip().strip("/")[:80]
            if isinstance(parsed.get("metadata"), dict):
                meta_in = parsed["metadata"]
                for mk in ("author", "source_date", "source_type"):
                    if isinstance(meta_in.get(mk), str) and meta_in[mk].strip():
                        suggested_metadata[mk] = meta_in[mk].strip()[:120]
            if isinstance(parsed.get("tags"), list):
                cleaned_tags = sanitize_suggested_tags(
                    [str(t) for t in parsed["tags"]],
                    limit=MAX_AUTO_TAGS,
                )
                if cleaned_tags:
                    suggested_tags = cleaned_tags
            if isinstance(parsed.get("links"), list):
                resolved_links: list[dict[str, Any]] = []
                seen_ids: set[str] = set()
                for item in parsed["links"]:
                    if not isinstance(item, dict):
                        continue
                    target = notes_by_id.get(str(item.get("note_id") or "").strip())
                    if not target and item.get("title"):
                        norm_t = _normalize_title_key(str(item["title"]))
                        target = notes_by_title.get(norm_t)
                        if not target and norm_t:
                            target = next(
                                (n for tk, n in notes_by_title.items() if norm_t in tk or tk in norm_t),
                                None,
                            )
                    if not target or target["note_id"] in seen_ids:
                        continue
                    raw_pct = item.get("similarity_pct", item.get("relevance_pct", item.get("score")))
                    pct_val: int | None = None
                    if isinstance(raw_pct, (int, float)):
                        pct_val = int(round(raw_pct * 100)) if 0 < float(raw_pct) <= 1.0 else int(round(float(raw_pct)))
                    elif isinstance(raw_pct, str) and raw_pct.strip().rstrip("%").isdigit():
                        pct_val = int(raw_pct.strip().rstrip("%"))
                    if pct_val is None:
                        pct_val = max(local_sim_pct_by_id.get(target["note_id"], 0), 80)
                    pct_val = max(0, min(100, pct_val))
                    if pct_val < 10:
                        continue
                    seen_ids.add(target["note_id"])
                    resolved_links.append(
                        {
                            "note_id": target["note_id"],
                            "title": target["title"],
                            "folder": target["folder"],
                            "relation_type": normalize_relation_type(item.get("relation_type")),
                            "similarity_pct": pct_val,
                            "reason": str(item.get("reason") or "Lien thématique pertinent")[:180],
                        }
                    )
                # Compléter avec les proximités sémantiques locales (>= 10 %) sans doublon
                for loc in local_links:
                    if loc["note_id"] not in seen_ids and loc["similarity_pct"] >= 10 and len(resolved_links) < 6:
                        seen_ids.add(loc["note_id"])
                        resolved_links.append(loc)
                resolved_links.sort(key=lambda x: int(x.get("similarity_pct") or 0), reverse=True)
                suggested_links = resolved_links[:6]

    m_existing_pct = _EXISTING_SUMMARY_PCT_RE.search(body or "")
    existing_summary_pct = int(m_existing_pct.group(1)) if m_existing_pct else 0

    suggested_summary = ""
    clamped_summary_pct = max(0, min(100, int(summary_pct or 0)))
    if clamped_summary_pct > 0:
        src_for_summary = _extract_source_text_for_summary(body or title)
        suggested_summary = await generate_detailed_summary(
            settings,
            title=suggested_title or title,
            raw_text=src_for_summary,
            target_pct=clamped_summary_pct,
        )

    if use_para:
        from .brain_jobs import map_folder_to_para

        suggested_folder = map_folder_to_para(suggested_folder, str(heur.get("category") or "note"))

    return {
        "note_id": note_id,
        "suggested_title": suggested_title,
        "suggested_folder": suggested_folder,
        "suggested_tags": suggested_tags,
        "suggested_metadata": suggested_metadata,
        "suggested_links": suggested_links,
        "suggested_summary": suggested_summary,
        "summary_pct": clamped_summary_pct,
        "existing_summary_pct": existing_summary_pct,
        "use_para": use_para,
        "model": BRAIN_PRIMARY_MODEL if ai_used else "local-fallback",
        "ai_used": ai_used,
    }
