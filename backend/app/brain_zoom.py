"""Vues de lecture synthétiques du Deuxième Cerveau (Zoom Niveaux 2, 3 et 4) avec cache SQLite `sha256`.

- Niveau 2 (`key_ideas`) : Idées clés classées par thèmes.
- Niveau 3 (`index_cards`) : Fiches de synthèse type carte mémoire cartonnée à petits carreaux (Fiche Bristol).
- Niveau 4 (`three_lines`) : L'essentiel condensé en 3 lignes.
"""

from __future__ import annotations

import json
from pathlib import Path
import re
from typing import Any

from .brain_index import connect_brain_db
from .brain_triage import (
    _extract_local_tags,
    _extract_source_text_for_summary,
    call_brain_fast_llm,
    sanitize_brain_text,
)
from .brain_vault import utc_now_iso
from .courses_router_ai import extract_json_object

_FENCED_CODE_RE = re.compile(r"```[\s\S]*?```")
_MD_HEADING_RE = re.compile(r"^(#{1,4})\s+(.+)$")

_ZOOM_CACHE_DDL = """
CREATE TABLE IF NOT EXISTS brain_zoom_cache (
    user_id TEXT NOT NULL,
    note_id TEXT NOT NULL,
    zoom_kind TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, note_id, zoom_kind)
);
"""


def _read_zoom_cache(
    brain_data_dir: Path,
    user_id: str,
    note_id: str,
    zoom_kind: str,
    sha256: str,
) -> dict[str, Any] | None:
    with connect_brain_db(brain_data_dir) as conn:
        conn.execute(_ZOOM_CACHE_DDL)
        row = conn.execute(
            """
            SELECT payload_json FROM brain_zoom_cache
            WHERE user_id = ? AND note_id = ? AND zoom_kind = ? AND sha256 = ?
            """,
            (user_id, note_id, zoom_kind, sha256),
        ).fetchone()
    if row is None:
        return None
    try:
        parsed = json.loads(str(row["payload_json"]))
        return parsed if isinstance(parsed, dict) else None
    except ValueError:
        return None


def _write_zoom_cache(
    brain_data_dir: Path,
    user_id: str,
    note_id: str,
    zoom_kind: str,
    sha256: str,
    payload: dict[str, Any],
) -> None:
    with connect_brain_db(brain_data_dir) as conn:
        conn.execute(_ZOOM_CACHE_DDL)
        conn.execute(
            """
            INSERT INTO brain_zoom_cache (user_id, note_id, zoom_kind, sha256, payload_json, updated_at)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(user_id, note_id, zoom_kind) DO UPDATE SET
                sha256 = excluded.sha256,
                payload_json = excluded.payload_json,
                updated_at = excluded.updated_at
            """,
            (user_id, note_id, zoom_kind, sha256, json.dumps(payload, ensure_ascii=False), utc_now_iso()),
        )


def _clean_line_text(raw: str) -> str:
    txt = sanitize_brain_text(raw)
    txt = re.sub(r"^(?:[-*+•]|\d+\.)\s+(\[[ xX]\]\s+)?", "", txt.strip())
    txt = re.sub(r"==([^=\n]+)==", r"\1", txt)
    txt = re.sub(r"\*\*([^*\n]+)\*\*", r"\1", txt)
    txt = re.sub(r"(?<!\*)\*([^*\n]+)\*(?!\*)", r"\1", txt)
    return txt.strip()


def _split_sections_for_fallback(title: str, body: str, tags: list[str]) -> list[dict[str, Any]]:
    """Découpe déterministe hors-ligne d'une note en sections thématiques propres."""
    cleaned = _FENCED_CODE_RE.sub("", body or "")
    # Si la note possède déjà une Synthèse détaillée riche, on l'exploite en priorité hors-ligne pour ses sections ;
    # sinon on prend le corps hors Transcript brut redondant.
    sections: list[dict[str, Any]] = []
    cur_heading = title or "Idées principales"
    cur_points: list[str] = []

    for raw_line in cleaned.splitlines():
        s = raw_line.strip()
        if not s or s.startswith(("|", "---", "![", "Source :")):
            continue
        hm = _MD_HEADING_RE.match(s)
        if hm:
            h_title = re.sub(r"^[^\wÀ-ÿ]+", "", hm.group(2)).strip()
            if re.match(r"^Transcript\s*/\s*Contenu\s+int[ée]gral", h_title, re.IGNORECASE) and sections:
                break
            if re.match(r"^Synth[èe]se\s+d[ée]taill[ée]e", h_title, re.IGNORECASE):
                continue
            if cur_points:
                sections.append({"heading": cur_heading, "points": cur_points[:5]})
                cur_points = []
            cur_heading = h_title or cur_heading
            continue
        plain = _clean_line_text(s)
        if len(plain) >= 22:
            if len(plain) > 220:
                # Découper un long paragraphe en phrases digestes
                for sent in re.split(r"(?<=[.!?])\s+", plain):
                    sent_c = sent.strip()
                    if 22 <= len(sent_c) <= 240:
                        cur_points.append(sent_c)
            else:
                cur_points.append(plain)

    if cur_points:
        sections.append({"heading": cur_heading, "points": cur_points[:5]})

    if not sections and cleaned.strip():
        fallback_pts = [
            s.strip()[:220]
            for s in re.split(r"(?<=[.!?])\s+|\n+", _clean_line_text(cleaned))
            if len(s.strip()) >= 20
        ][:5]
        if fallback_pts:
            default_theme = tags[0].capitalize() if tags else (title or "Essentiel")
            sections.append({"heading": default_theme, "points": fallback_pts})

    return sections[:6]


async def build_note_zoom_view(
    settings: Any,
    brain_data_dir: Path,
    user_id: str,
    *,
    note_id: str,
    title: str,
    body: str,
    tags: list[str],
    sha256: str,
    kind: str,
    refresh: bool = False,
) -> dict[str, Any]:
    """Génère ou lit depuis le cache la vue Zoom demandée (`key_ideas` | `index_cards` | `three_lines`)."""
    zoom_kind = kind.strip().lower()
    if zoom_kind not in {"key_ideas", "index_cards", "three_lines"}:
        raise ValueError(f"Mode de zoom inconnu : {kind!r}")

    if not refresh and sha256:
        cached = _read_zoom_cache(brain_data_dir, user_id, note_id, zoom_kind, sha256)
        if cached is not None:
            return cached

    source_text = _extract_source_text_for_summary(body or title)[:20_000]
    fallback_sections = _split_sections_for_fallback(title, body, tags)
    inferred_tags = list(dict.fromkeys([*tags, *_extract_local_tags(title, source_text, tags, limit=5)]))[:6]

    if zoom_kind == "key_ideas":
        sys_prompt = (
            "Tu es un architecte de la connaissance pour un Deuxième Cerveau. "
            "Extrait toutes les idées clés de cette note/vidéo/cours et classe-les en 3 à 6 grands thèmes cohérents en français.\n"
            "Règles strictes :\n"
            "- Chaque thème a un nom court et parlant (`theme`, 2 à 5 mots), une phrase directrice (`summary`), et 2 à 5 idées clés concrètes (`ideas` : chiffres, règles, nuances, mécanismes précis).\n"
            "- N'entoure JAMAIS des prix ou devises de `$` LaTeX (écris `58 000 $`, jamais `$58,000` ni `$58\\,000\\,\\$$`).\n"
            'Réponds UNIQUEMENT en JSON strict : {"themes": [{"theme": "...", "summary": "...", "ideas": ["...", "..."]}]}.'
        )
        usr_prompt = (
            f"Titre : {title}\n"
            f"Tags connus : {', '.join(inferred_tags) if inferred_tags else 'aucun'}\n\n"
            f"Contenu :\n{source_text}"
        )
        llm_raw = await call_brain_fast_llm(settings, sys_prompt, usr_prompt, max_tokens=2600, temperature=0.2, timeout_seconds=45.0)
        themes_out: list[dict[str, Any]] = []
        ai_used = False
        if llm_raw:
            obj = extract_json_object(llm_raw)
            if isinstance(obj, dict) and isinstance(obj.get("themes"), list):
                for item in obj["themes"][:7]:
                    if not isinstance(item, dict):
                        continue
                    th_name = _clean_line_text(str(item.get("theme") or ""))[:90]
                    th_sum = _clean_line_text(str(item.get("summary") or ""))[:240]
                    ideas_raw = item.get("ideas") or []
                    ideas = [
                        _clean_line_text(str(pt))[:280]
                        for pt in ideas_raw
                        if isinstance(pt, str) and len(pt.strip()) >= 8
                    ][:6]
                    if th_name and ideas:
                        themes_out.append({"theme": th_name, "summary": th_sum, "ideas": ideas})
                if themes_out:
                    ai_used = True

        if not themes_out:
            for sec in fallback_sections:
                pts = sec["points"]
                themes_out.append(
                    {
                        "theme": sec["heading"][:90],
                        "summary": pts[0] if len(pts) > 1 else "",
                        "ideas": pts[1:] if len(pts) > 1 else pts,
                    }
                )

        result = {"kind": "key_ideas", "themes": themes_out, "ai_used": ai_used}
        if sha256 and themes_out:
            _write_zoom_cache(brain_data_dir, user_id, note_id, zoom_kind, sha256, result)
        return result

    if zoom_kind == "index_cards":
        sys_prompt = (
            "Tu conçois un jeu de 3 à 6 fiches de synthèse de révision (type Fiches Bristol cartonnées à petits carreaux) "
            "couvrant les notions essentielles de cette note/vidéo/cours en français.\n"
            "Règles strictes :\n"
            "- Chaque fiche doit être autonome, ultra-structurée et mémorisable d'un coup d'œil :\n"
            "  * `theme` : étiquette courte de matière/catégorie (1 à 3 mots),\n"
            "  * `title` : titre précis de la fiche,\n"
            "  * `points` : 3 à 4 repères synthétiques denses (définition, étapes, seuils chiffrés, conditions),\n"
            "  * `takeaway` : la règle d'or, formule clé ou conclusion pratique en 1 phrase forte.\n"
            "- N'entoure JAMAIS des prix ou devises de `$` LaTeX (écris `58 000 $`, jamais `$58,000` ni `$58\\,000\\,\\$$`).\n"
            'Réponds UNIQUEMENT en JSON strict : {"cards": [{"theme": "...", "title": "...", "points": ["...", "..."], "takeaway": "..."}]}.'
        )
        usr_prompt = f"Titre : {title}\n\nContenu :\n{source_text}"
        llm_raw = await call_brain_fast_llm(settings, sys_prompt, usr_prompt, max_tokens=2800, temperature=0.2, timeout_seconds=45.0)
        cards_out: list[dict[str, Any]] = []
        ai_used = False
        if llm_raw:
            obj = extract_json_object(llm_raw)
            if isinstance(obj, dict) and isinstance(obj.get("cards"), list):
                for idx, item in enumerate(obj["cards"][:6]):
                    if not isinstance(item, dict):
                        continue
                    c_title = _clean_line_text(str(item.get("title") or ""))[:110]
                    c_theme = _clean_line_text(str(item.get("theme") or ""))[:48] or (inferred_tags[0].capitalize() if inferred_tags else "Synthèse")
                    pts = [
                        _clean_line_text(str(p))[:260]
                        for p in (item.get("points") or [])
                        if isinstance(p, str) and len(p.strip()) >= 8
                    ][:5]
                    takeaway = _clean_line_text(str(item.get("takeaway") or ""))[:240]
                    if c_title and pts:
                        cards_out.append(
                            {
                                "number": len(cards_out) + 1,
                                "theme": c_theme,
                                "title": c_title,
                                "points": pts,
                                "takeaway": takeaway or pts[-1],
                            }
                        )
                if cards_out:
                    ai_used = True

        if not cards_out:
            for idx, sec in enumerate(fallback_sections[:6]):
                pts = sec["points"]
                tag_lbl = inferred_tags[idx % len(inferred_tags)].capitalize() if inferred_tags else "Fiche"
                cards_out.append(
                    {
                        "number": idx + 1,
                        "theme": tag_lbl,
                        "title": sec["heading"][:110],
                        "points": pts[:4],
                        "takeaway": pts[-1] if len(pts) >= 2 else f"Concept clé de « {title} ».",
                    }
                )

        result = {"kind": "index_cards", "cards": cards_out, "ai_used": ai_used}
        if sha256 and cards_out:
            _write_zoom_cache(brain_data_dir, user_id, note_id, zoom_kind, sha256, result)
        return result

    # three_lines (Niveau 4)
    from .brain_srs import summarize_note_three_lines

    three_res = await summarize_note_three_lines(settings, title, source_text or body)
    lines = [_clean_line_text(x) for x in (three_res.get("lines") or []) if str(x).strip()][:3]
    result = {"kind": "three_lines", "lines": lines, "ai_used": bool(three_res.get("ai_used"))}
    if sha256 and lines:
        _write_zoom_cache(brain_data_dir, user_id, note_id, zoom_kind, sha256, result)
    return result
