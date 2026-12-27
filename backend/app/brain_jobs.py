"""File de tâches SQLite `brain_jobs` & worker asyncio pour la capture non bloquante (< 1 s) (ADR-0017).

Respecte strictement :
- Zéro appel réseau/LLM pendant qu'une connexion SQLite est ouverte.
- Timeouts explicites sur toute extraction externe.
- Garde `sha256` avant écriture pour ne jamais écraser une édition manuelle de l'utilisateur.
- Reconstructibilité depuis les fichiers `.md` portant `processing: pending` au démarrage.
"""

from __future__ import annotations

import asyncio
from datetime import datetime, timezone
import json
import logging
from pathlib import Path
import re
from typing import Any
from uuid import uuid4

from .brain_git import commit_vault_changes
from .brain_index import (
    connect_brain_db,
    get_indexed_note_row,
    get_tree_summary,
    list_indexed_notes,
    sync_user_vault,
    upsert_indexed_note,
)
from .brain_semantic import get_note_connections
from .brain_triage import (
    _ANY_URL_RE,
    _URL_ONLY_RE,
    MAX_AUTO_TAGS,
    _extract_local_tags,
    _heuristic_triage,
    build_url_rich_markdown,
    call_brain_fast_llm,
    sanitize_suggested_tags,
)
from .brain_vault import (
    build_new_note_content,
    ensure_unique_rel_path,
    get_user_vault_root,
    parse_note_content,
    resolve_vault_file,
    serialize_markdown,
    split_frontmatter,
    sync_frontmatter_tags,
    utc_now_iso,
    write_text_atomic,
)
from .courses_router_ai import extract_json_object
from .web import fetch_and_parse_web_url

_logger = logging.getLogger("clair.brain_jobs")

PARA_ROOT_FOLDERS: tuple[str, ...] = ("Projets", "Domaines", "Ressources", "Archives")
_JOB_TIMEOUT_SECONDS = 95.0
_ACTION_SENTENCE_RE = re.compile(
    r"\b(?:il\s+faut|penser\s+à|à\s+faire|appeler|envoyer|préparer|acheter|planifier|vérifier|finir|relancer|écrire)\b",
    re.IGNORECASE,
)

_WAKE_EVENT: asyncio.Event | None = None
_WAKE_LOOP: asyncio.AbstractEventLoop | None = None


def _get_wake_event() -> asyncio.Event:
    global _WAKE_EVENT, _WAKE_LOOP
    running_loop = asyncio.get_running_loop()
    if _WAKE_EVENT is None or _WAKE_LOOP is not running_loop:
        _WAKE_EVENT = asyncio.Event()
        _WAKE_LOOP = running_loop
    return _WAKE_EVENT


def notify_brain_worker() -> None:
    try:
        loop = asyncio.get_running_loop()
        if _WAKE_EVENT is not None and _WAKE_LOOP is loop:
            loop.call_soon(_WAKE_EVENT.set)
    except RuntimeError:
        pass


def map_folder_to_para(folder: str, category: str = "note") -> str:
    """Projette un dossier libre ou une catégorie vers la taxonomie PARA."""
    clean = (folder or "").strip().strip("/")
    low = clean.lower()
    if any(low.startswith(p.lower()) for p in PARA_ROOT_FOLDERS):
        return clean
    if category in {"projet", "reunion"} or "projet" in low:
        return f"Projets/{clean}" if clean and clean.lower() != "projets" else "Projets"
    if category in {"facture"} or low in {"finances", "sante", "santé", "famille", "travail", "perso"}:
        return f"Domaines/{clean}" if clean else "Domaines"
    if low in {"archives", "archive", "compost"}:
        return "Archives"
    sub = clean if clean and low != "inbox" else ""
    return f"Ressources/{sub}" if sub else "Ressources"


def enqueue_capture_job(
    brain_data_dir: Path,
    user_id: str,
    *,
    raw_text: str,
    is_voice_memo: bool = False,
    use_para: bool = False,
    git_enabled: bool = True,
) -> dict[str, Any]:
    """Crée en < 50 ms une note dans Inbox (`processing: pending`) et empile un job asynchrone."""
    text = (raw_text or "").strip()
    if not text:
        raise ValueError("La capture est vide.")

    url_match = _URL_ONLY_RE.match(text) or (_ANY_URL_RE.search(text) if len(text) <= 320 else None)
    source_url = url_match.group(0).rstrip(".,);]") if url_match else ""

    if is_voice_memo:
        job_kind = "voice_memo"
        first_words = " ".join(text.split()[:8]).strip(".,;:!?")
        temp_title = f"Mémo vocal — {first_words[:48]}" if first_words else "Mémo vocal"
        placeholder_body = (
            "> _Structuration du mémo vocal en cours (résumé, tâches et liens)…_\n\n"
            f"## Transcription vocale brute\n\n{text}\n"
        )
    elif source_url:
        job_kind = "url_capture"
        temp_title = f"Capture lien — {source_url[:56]}"
        user_note = text.replace(url_match.group(0), "").strip() if url_match else ""
        note_line = f"\n\n> {user_note}" if user_note else ""
        placeholder_body = (
            f"Source : {source_url}{note_line}\n\n"
            "> _Extraction du contenu intégral et rédaction de la synthèse détaillée (75 %) en cours…_\n"
        )
    else:
        job_kind = "text_triage"
        first_line = text.splitlines()[0].lstrip("#-* ").strip()
        temp_title = first_line[:68] or "Capture rapide"
        placeholder_body = text

    now_iso = utc_now_iso()
    job_id = uuid4().hex
    extra_fm: dict[str, Any] = {
        "processing": "pending",
        "processing_job_id": job_id,
        "processing_kind": job_kind,
        "source_type": "voice" if is_voice_memo else ("url" if source_url else "note"),
    }
    if source_url:
        extra_fm["source_url"] = source_url

    vault_root = get_user_vault_root(brain_data_dir, user_id)
    rel_path = ensure_unique_rel_path(vault_root, "Inbox", temp_title)
    norm_rel, target = resolve_vault_file(vault_root, rel_path, require_ext=".md")
    nid, md_raw = build_new_note_content(
        title=temp_title,
        body=placeholder_body,
        status="seed",
        note_type="note",
        tags=["vocal"] if is_voice_memo else (["web"] if source_url else []),
        date_str=datetime.now(timezone.utc).strftime("%Y-%m-%d"),
        extra_frontmatter=extra_fm,
    )
    write_text_atomic(target, md_raw)
    parsed = parse_note_content(norm_rel, md_raw, fallback_id=nid)
    upsert_indexed_note(brain_data_dir, user_id, parsed, target.stat().st_mtime)
    commit_vault_changes(
        vault_root,
        f"Inbox (en attente) : {parsed.title}",
        rel_paths=[norm_rel],
        enabled=git_enabled,
    )

    payload = {
        "raw_text": text,
        "source_url": source_url,
        "is_voice_memo": is_voice_memo,
        "use_para": use_para,
        "initial_sha256": parsed.sha256,
        "git_enabled": git_enabled,
    }
    with connect_brain_db(brain_data_dir) as conn:
        conn.execute(
            """
            INSERT INTO brain_jobs (
                job_id, user_id, note_id, job_kind, status, payload_json,
                attempts, max_attempts, error_msg, created_at, updated_at
            ) VALUES (?, ?, ?, ?, 'pending', ?, 0, 3, '', ?, ?)
            """,
            (job_id, user_id, parsed.note_id, job_kind, json.dumps(payload, ensure_ascii=False), now_iso, now_iso),
        )

    notify_brain_worker()
    return {
        "job_id": job_id,
        "note_id": parsed.note_id,
        "rel_path": parsed.rel_path,
        "folder": parsed.folder,
        "title": parsed.title,
        "job_kind": job_kind,
        "status": "pending",
    }


def list_user_jobs(brain_data_dir: Path, user_id: str, *, limit: int = 25) -> list[dict[str, Any]]:
    with connect_brain_db(brain_data_dir) as conn:
        rows = conn.execute(
            """
            SELECT j.job_id, j.note_id, j.job_kind, j.status, j.attempts, j.max_attempts,
                   j.error_msg, j.created_at, j.updated_at, COALESCE(n.title, '') AS note_title,
                   COALESCE(n.folder, 'Inbox') AS note_folder
            FROM brain_jobs j
            LEFT JOIN brain_notes n ON n.user_id = j.user_id AND n.note_id = j.note_id
            WHERE j.user_id = ?
            ORDER BY j.updated_at DESC
            LIMIT ?
            """,
            (user_id, max(1, min(limit, 100))),
        ).fetchall()
    return [dict(r) for r in rows]


def retry_user_job(brain_data_dir: Path, user_id: str, job_id: str) -> dict[str, Any] | None:
    now_iso = utc_now_iso()
    with connect_brain_db(brain_data_dir) as conn:
        row = conn.execute(
            "SELECT * FROM brain_jobs WHERE job_id = ? AND user_id = ?",
            (job_id, user_id),
        ).fetchone()
        if row is None:
            return None
        conn.execute(
            """
            UPDATE brain_jobs
            SET status = 'pending', attempts = 0, error_msg = '', updated_at = ?
            WHERE job_id = ? AND user_id = ?
            """,
            (now_iso, job_id, user_id),
        )
    notify_brain_worker()
    return {"job_id": job_id, "status": "pending"}


def recover_pending_jobs(brain_data_dir: Path) -> int:
    """Au boot : réactive les jobs `running` interrompus et reconstruit ceux des `.md` `processing: pending`."""
    if not brain_data_dir.exists():
        return 0
    now_iso = utc_now_iso()
    recovered = 0
    with connect_brain_db(brain_data_dir) as conn:
        cur = conn.execute(
            """
            UPDATE brain_jobs
            SET status = CASE WHEN attempts < max_attempts THEN 'pending' ELSE 'failed' END,
                error_msg = CASE WHEN attempts < max_attempts THEN '' ELSE 'Interrompu au redémarrage' END,
                updated_at = ?
            WHERE status = 'running'
            """,
            (now_iso,),
        )
        recovered += int(cur.rowcount or 0)

    # Scan des coffres utilisateurs sur disque pour garantir la source de vérité Markdown
    for child in brain_data_dir.iterdir():
        if not child.is_dir() or child.name.startswith("."):
            continue
        user_id = child.name
        sync_user_vault(brain_data_dir, user_id)
        notes = list_indexed_notes(brain_data_dir, user_id, limit=300)
        for n in notes:
            row = get_indexed_note_row(brain_data_dir, user_id, n["note_id"])
            if row is None:
                continue
            try:
                fm = json.loads(str(row["frontmatter_json"] or "{}"))
            except ValueError:
                fm = {}
            if fm.get("processing") != "pending":
                continue
            with connect_brain_db(brain_data_dir) as conn:
                existing = conn.execute(
                    "SELECT job_id FROM brain_jobs WHERE user_id = ? AND note_id = ? AND status IN ('pending', 'running')",
                    (user_id, n["note_id"]),
                ).fetchone()
                if existing is not None:
                    continue
                vault_root = get_user_vault_root(brain_data_dir, user_id)
                _, p = resolve_vault_file(vault_root, str(row["rel_path"]), require_ext=".md")
                raw = p.read_text(encoding="utf-8") if p.is_file() else ""
                _, body = split_frontmatter(raw)
                job_kind = str(fm.get("processing_kind") or ("url_capture" if fm.get("source_url") else "text_triage"))
                payload = {
                    "raw_text": str(fm.get("source_url") or body),
                    "source_url": str(fm.get("source_url") or ""),
                    "is_voice_memo": job_kind == "voice_memo",
                    "use_para": False,
                    "initial_sha256": str(row["sha256"]),
                    "git_enabled": True,
                }
                conn.execute(
                    """
                    INSERT INTO brain_jobs (
                        job_id, user_id, note_id, job_kind, status, payload_json,
                        attempts, max_attempts, error_msg, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, 'pending', ?, 0, 3, '', ?, ?)
                    """,
                    (uuid4().hex, user_id, n["note_id"], job_kind, json.dumps(payload, ensure_ascii=False), now_iso, now_iso),
                )
                recovered += 1
    if recovered > 0:
        notify_brain_worker()
    return recovered


async def _structure_voice_memo(
    settings: Any,
    brain_data_dir: Path,
    user_id: str,
    *,
    note_id: str,
    raw_transcript: str,
    existing_folders: list[str],
    existing_tags: list[str],
) -> dict[str, Any]:
    """Transforme un mémo vocal en note structurée : résumé, tâches `- [ ]`, corps propre + liens vers notes existantes."""
    clean = raw_transcript.strip()
    heur = _heuristic_triage(clean, existing_folders)
    local_tags = _extract_local_tags(heur["title"], clean, existing_tags, limit=4)

    # Extraction locale déterministe des phrases d'action pour le repli hors-ligne
    sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+|\n+", clean) if len(s.strip()) > 5]
    fallback_tasks = [s.rstrip(".!?") for s in sentences if _ACTION_SENTENCE_RE.search(s)][:6]
    summary_text = " ".join(sentences[:2])[:320] if sentences else clean[:240]
    structured_body = clean
    title = heur["title"]
    folder = heur["folder"]
    tags = sanitize_suggested_tags([*heur["tags"], *local_tags], limit=MAX_AUTO_TAGS)

    sys_prompt = (
        "Tu transformes la transcription d'un mémo vocal en une note claire et exploitable pour un Deuxième Cerveau.\n"
        "Produis en français :\n"
        "1. `title` : un titre précis et naturel (4 à 10 mots),\n"
        "2. `folder` : le meilleur dossier parmi les dossiers existants (ou un dossier simple),\n"
        "3. `tags` : 1 à 3 thèmes courts et pertinents (sans #, jamais de mots vides ni de tags techniques),\n"
        "4. `summary` : un résumé synthétique de 2 à 4 phrases en haut,\n"
        "5. `tasks` : la liste des actions concrètes mentionnées dans le mémo (tableau de chaînes courtes, vide si aucune),\n"
        "6. `cleaned_notes` : le propos nettoyé des hésitations orales et structuré en paragraphes/sous-titres sans rien perdre du fond.\n"
        'Réponds UNIQUEMENT en JSON strict : {"title":"...","folder":"...","tags":["..."],"summary":"...","tasks":["..."],"cleaned_notes":"..."}.'
    )
    usr_prompt = (
        f"Dossiers existants : {', '.join(existing_folders) if existing_folders else 'Inbox, Projets, Réunions, Idées'}\n"
        f"Thèmes existants : {', '.join(existing_tags[:25]) if existing_tags else 'Aucun'}\n\n"
        f"Transcription du mémo vocal :\n{clean[:12_000]}"
    )

    llm_raw = await call_brain_fast_llm(settings, sys_prompt, usr_prompt, max_tokens=2400, temperature=0.15)
    if llm_raw:
        parsed = extract_json_object(llm_raw)
        if isinstance(parsed, dict):
            if isinstance(parsed.get("title"), str) and parsed["title"].strip():
                title = parsed["title"].strip()[:120]
            if isinstance(parsed.get("folder"), str) and parsed["folder"].strip():
                folder = parsed["folder"].strip().strip("/")[:80]
            if isinstance(parsed.get("tags"), list):
                cleaned_t = sanitize_suggested_tags([str(t) for t in parsed["tags"]], limit=MAX_AUTO_TAGS)
                if cleaned_t:
                    tags = cleaned_t
            if isinstance(parsed.get("summary"), str) and parsed["summary"].strip():
                summary_text = parsed["summary"].strip()
            if isinstance(parsed.get("tasks"), list):
                fallback_tasks = [str(t).strip().lstrip("-[] ") for t in parsed["tasks"] if str(t).strip()][:10]
            if isinstance(parsed.get("cleaned_notes"), str) and parsed["cleaned_notes"].strip():
                structured_body = parsed["cleaned_notes"].strip()

    # Connexions automatiques (>= 10 %) vers les notes existantes
    sem = get_note_connections(brain_data_dir, user_id, note_id, limit=4)
    auto_links = [
        f"- [[{s['title']}]] ({int(round(float(s.get('similarity') or 0) * 100))} %)"
        for s in sem.get("similar", [])
        if float(s.get("similarity") or 0) >= 0.10
    ]

    parts: list[str] = [f"## Résumé\n\n{summary_text}"]
    if fallback_tasks:
        tasks_md = "\n".join(f"- [ ] {t}" for t in fallback_tasks)
        parts.append(f"## Actions & Tâches\n\n{tasks_md}")
    parts.append(f"## Notes structurées\n\n{structured_body}")
    if auto_links:
        parts.append("## Connexions détectées\n\n" + "\n".join(auto_links))
    parts.append(f"## Transcription vocale brute\n\n{clean}")

    return {
        "title": title,
        "folder": folder,
        "tags": tags,
        "body": "\n\n---\n\n".join(parts) + "\n",
        "properties": {"source_type": "voice"},
    }


async def _execute_job_payload(
    settings: Any,
    brain_data_dir: Path,
    user_id: str,
    note_id: str,
    job_kind: str,
    payload: dict[str, Any],
) -> dict[str, Any]:
    """Exécute le travail réseau/IA d'un job HORS de toute transaction SQLite."""
    from .ai_usage import usage_context

    with usage_context(component="brain", operation=f"job/{job_kind}", user_id=user_id):
        return await _execute_job_payload_inner(settings, brain_data_dir, user_id, note_id, job_kind, payload)


async def _execute_job_payload_inner(
    settings: Any,
    brain_data_dir: Path,
    user_id: str,
    note_id: str,
    job_kind: str,
    payload: dict[str, Any],
) -> dict[str, Any]:
    tree = get_tree_summary(brain_data_dir, user_id)
    existing_folders = [f["path"] for f in tree.get("folders", []) if f.get("path")]
    existing_tags = [
        str(t["tag"]).strip().lstrip("#").lower()
        for t in tree.get("tags", [])
        if t.get("tag") and str(t["tag"]).strip().lower() not in {"import", "inbox", "journal"}
    ]
    raw_text = str(payload.get("raw_text") or "")
    source_url = str(payload.get("source_url") or "")
    use_para = bool(payload.get("use_para"))

    if job_kind == "voice_memo":
        res = await _structure_voice_memo(
            settings,
            brain_data_dir,
            user_id,
            note_id=note_id,
            raw_transcript=raw_text,
            existing_folders=existing_folders,
            existing_tags=existing_tags,
        )
        if use_para:
            res["folder"] = map_folder_to_para(res["folder"], "note")
        return res

    if job_kind == "url_capture" and source_url:
        from .brain_io import save_anti_link_rot_copy
        from .youtube import extract_youtube_video_id

        video_id = extract_youtube_video_id(source_url)
        fetched_name, _, mime, fetched_text, meta = await fetch_and_parse_web_url(settings, source_url)
        fetched_title = Path(fetched_name).stem.replace("_", " ").strip() if fetched_name else source_url
        user_note = raw_text.replace(source_url, "").strip()
        rich_body = await build_url_rich_markdown(
            settings,
            title=fetched_title,
            source_url=source_url,
            raw_text=fetched_text or "",
            user_note=user_note,
            summary_pct=75,
        )
        vault_root = get_user_vault_root(brain_data_dir, user_id)
        archived_at, archive_rel = save_anti_link_rot_copy(
            vault_root,
            title=fetched_title,
            source_url=source_url,
            raw_text=fetched_text or rich_body,
        )
        heur = _heuristic_triage(fetched_text or fetched_title, existing_folders, source_url=source_url)
        local_tags = _extract_local_tags(fetched_title, fetched_text or "", existing_tags, limit=MAX_AUTO_TAGS)
        tags = sanitize_suggested_tags([*heur["tags"], *local_tags], limit=MAX_AUTO_TAGS)
        tag_llm_raw = await call_brain_fast_llm(
            settings,
            (
                "Propose 1 à 3 tags/thèmes courts et généraux en minuscules (sans #) pour classer cette ressource "
                "dans un Deuxième Cerveau. Réutilise en priorité les thèmes existants du coffre s'ils conviennent. "
                "Jamais de mots vides, d'adverbes, de hashtags SEO ni de tags techniques (web, video, youtube). "
                'Réponds UNIQUEMENT en JSON strict : {"tags":["..."]}.'
            ),
            (
                f"Titre : {fetched_title[:160]}\n"
                f"Thèmes existants du coffre : {', '.join(existing_tags[:25]) if existing_tags else 'Aucun'}\n"
                f"Extrait :\n{(fetched_text or '')[:2500]}"
            ),
            max_tokens=160,
            temperature=0.1,
            timeout_seconds=12.0,
        )
        if tag_llm_raw:
            parsed_tag_llm = extract_json_object(tag_llm_raw)
            if isinstance(parsed_tag_llm, dict) and isinstance(parsed_tag_llm.get("tags"), list):
                llm_tags = sanitize_suggested_tags(
                    [str(t) for t in parsed_tag_llm["tags"]],
                    limit=MAX_AUTO_TAGS,
                )
                if llm_tags:
                    tags = llm_tags
        att_entry: dict[str, Any] = {
            "filename": fetched_title[:160],
            "asset_path": archive_rel,
            "asset_url": source_url,
            "mime": "video/youtube" if video_id else (mime or "text/html"),
            "extraction_method": "youtube_transcript" if video_id else "web_fetch",
            "status": "à voir",
            "archived_at": archived_at,
        }
        if video_id:
            att_entry["video_id"] = video_id
        props: dict[str, Any] = {
            "source_url": source_url,
            "source_type": "youtube" if video_id else "web",
            "archived_at": archived_at,
            "archived_copy_path": archive_rel,
            "attachments": [att_entry],
        }
        if isinstance(meta, dict):
            if meta.get("author"):
                props["author"] = str(meta["author"])[:120]
            if meta.get("duration"):
                props["duration"] = str(meta["duration"])[:40]
        suggested_folder = map_folder_to_para(heur["folder"], heur["category"]) if use_para else "Inbox"
        return {
            "title": fetched_title[:130] or heur["title"],
            "folder": suggested_folder,
            "tags": tags,
            "body": rich_body,
            "properties": props,
        }

    # text_triage
    from .brain_triage import analyze_express_capture

    triage = await analyze_express_capture(settings, brain_data_dir, user_id, raw_text=raw_text)
    target_folder = map_folder_to_para(triage["folder"], triage["category"]) if use_para else triage["folder"]
    return {
        "title": triage["title"],
        "folder": target_folder,
        "tags": triage["tags"],
        "body": triage["cleaned_body"],
        "properties": triage.get("properties") or {},
    }


async def process_single_job(settings: Any, brain_data_dir: Path, job_id: str) -> bool:
    """Traite un job unique : verrouillage court -> I/O hors DB -> garde sha256 -> écriture atomique."""
    from .offline_mode import is_offline_mode

    offline = is_offline_mode(settings)
    now_iso = utc_now_iso()
    with connect_brain_db(brain_data_dir) as conn:
        row = conn.execute("SELECT * FROM brain_jobs WHERE job_id = ?", (job_id,)).fetchone()
        if row is None or str(row["status"]) != "pending":
            return False
        if offline and str(row["job_kind"]) == "url_capture":
            # En Mode Hors-Ligne, garder les captures d'URL intactes en attente sans consommer d'essais.
            return False
        attempts = int(row["attempts"]) + 1
        conn.execute(
            "UPDATE brain_jobs SET status = 'running', attempts = ?, updated_at = ? WHERE job_id = ?",
            (attempts, now_iso, job_id),
        )
        user_id = str(row["user_id"])
        note_id = str(row["note_id"])
        job_kind = str(row["job_kind"])
        max_attempts = int(row["max_attempts"])
        try:
            payload = json.loads(str(row["payload_json"] or "{}"))
        except ValueError:
            payload = {}

    try:
        result = await asyncio.wait_for(
            _execute_job_payload(settings, brain_data_dir, user_id, note_id, job_kind, payload),
            timeout=_JOB_TIMEOUT_SECONDS,
        )

        # Ré-ouverture courte pour appliquer le résultat sur disque avec garde sha256
        note_row = get_indexed_note_row(brain_data_dir, user_id, note_id)
        if note_row is not None:
            vault_root = get_user_vault_root(brain_data_dir, user_id)
            norm_rel, note_path = resolve_vault_file(vault_root, str(note_row["rel_path"]), require_ext=".md")
            if note_path.is_file():
                current_raw = note_path.read_text(encoding="utf-8")
                current_parsed = parse_note_content(norm_rel, current_raw, fallback_id=note_id)
                initial_sha = str(payload.get("initial_sha256") or "")
                fm = dict(current_parsed.frontmatter)
                fm.pop("processing", None)
                fm.pop("processing_job_id", None)
                fm.pop("processing_kind", None)
                fm["processed_at"] = utc_now_iso()
                fm["title"] = result["title"]
                fm["updated_at"] = utc_now_iso()
                for k, v in (result.get("properties") or {}).items():
                    fm[k] = v

                # Garde sha256 : si l'utilisateur a édité la note entre-temps, on préserve son texte en haut !
                if initial_sha and current_parsed.sha256 != initial_sha:
                    final_body = f"{current_parsed.body.rstrip()}\n\n---\n\n{result['body']}"
                else:
                    final_body = result["body"]
                sync_frontmatter_tags(fm, final_body, result["tags"])

                # Déplacement optionnel de dossier uniquement si la note était restée dans Inbox non éditée
                dest_rel = norm_rel
                dest_path = note_path
                desired_folder = str(result.get("folder") or "Inbox").strip().strip("/")
                if (
                    desired_folder
                    and desired_folder.lower() != current_parsed.folder.lower()
                    and (not initial_sha or current_parsed.sha256 == initial_sha)
                ):
                    candidate_rel = ensure_unique_rel_path(vault_root, desired_folder, result["title"])
                    dest_rel, dest_path = resolve_vault_file(vault_root, candidate_rel, require_ext=".md")

                new_raw = serialize_markdown(fm, final_body)
                write_text_atomic(dest_path, new_raw)
                changed_rels = [dest_rel]
                if dest_path != note_path and note_path.exists():
                    note_path.unlink()
                    changed_rels.append(norm_rel)
                updated_parsed = parse_note_content(dest_rel, new_raw, fallback_id=note_id)
                upsert_indexed_note(brain_data_dir, user_id, updated_parsed, dest_path.stat().st_mtime)
                commit_vault_changes(
                    vault_root,
                    f"Traitement asynchrone ({job_kind}) : {updated_parsed.title}",
                    rel_paths=changed_rels,
                    enabled=bool(payload.get("git_enabled", True)),
                )

        with connect_brain_db(brain_data_dir) as conn:
            conn.execute(
                "UPDATE brain_jobs SET status = 'done', error_msg = '', updated_at = ? WHERE job_id = ?",
                (utc_now_iso(), job_id),
            )
        from .brain_chunks import maybe_cache_gemini_embeddings

        await maybe_cache_gemini_embeddings(settings, brain_data_dir, user_id, max_new_chunks=32)
        return True

    except Exception as exc:
        err_text = f"{type(exc).__name__}: {str(exc)[:220]}"
        _logger.warning("Échec brain_job %s (essai %d/%d) : %s", job_id, attempts, max_attempts, err_text)
        next_status = "pending" if attempts < max_attempts else "failed"
        with connect_brain_db(brain_data_dir) as conn:
            conn.execute(
                "UPDATE brain_jobs SET status = ?, error_msg = ?, updated_at = ? WHERE job_id = ?",
                (next_status, err_text, utc_now_iso(), job_id),
            )
        if next_status == "failed":
            note_row = get_indexed_note_row(brain_data_dir, user_id, note_id)
            if note_row is not None:
                try:
                    vault_root = get_user_vault_root(brain_data_dir, user_id)
                    norm_rel, note_path = resolve_vault_file(vault_root, str(note_row["rel_path"]), require_ext=".md")
                    if note_path.is_file():
                        fm, body = split_frontmatter(note_path.read_text(encoding="utf-8"))
                        fm["processing"] = "failed"
                        fm["processing_error"] = err_text
                        new_raw = serialize_markdown(fm, body)
                        write_text_atomic(note_path, new_raw)
                        upsert_indexed_note(
                            brain_data_dir,
                            user_id,
                            parse_note_content(norm_rel, new_raw, fallback_id=note_id),
                            note_path.stat().st_mtime,
                        )
                except OSError:
                    pass
        return False


async def drain_pending_jobs(settings: Any, brain_data_dir: Path, *, max_jobs: int = 10) -> int:
    """Dépile jusqu'à `max_jobs` tâches `pending` (utilisable par le worker et de manière déterministe en test)."""
    processed = 0
    for _ in range(max_jobs):
        with connect_brain_db(brain_data_dir) as conn:
            row = conn.execute(
                "SELECT job_id FROM brain_jobs WHERE status = 'pending' ORDER BY updated_at ASC LIMIT 1"
            ).fetchone()
        if row is None:
            break
        ok = await process_single_job(settings, brain_data_dir, str(row["job_id"]))
        if ok:
            processed += 1
    return processed


def checkpoint_brain_index(brain_data_dir: Path) -> dict[str, Any]:
    """Exécute un checkpoint SQLite WAL complet sur `brain_index.db` s'il existe sur disque."""
    import sqlite3

    db_file = brain_data_dir.resolve() / "brain_index.db"
    if not db_file.exists():
        return {"checkpointed": False, "exists": False, "busy": 0, "log_frames": 0, "checkpointed_frames": 0}
    conn = sqlite3.connect(str(db_file), timeout=10.0)
    try:
        row = conn.execute("PRAGMA wal_checkpoint(TRUNCATE)").fetchone()
        conn.commit()
    finally:
        conn.close()
    busy, log_frames, ckpt_frames = (int(row[0]), int(row[1]), int(row[2])) if row else (0, 0, 0)
    return {
        "checkpointed": busy == 0,
        "exists": True,
        "busy": busy,
        "log_frames": log_frames,
        "checkpointed_frames": ckpt_frames,
    }


async def run_brain_jobs_worker_loop(settings: Any) -> None:
    """Boucle de fond lancée dans le lifespan FastAPI."""
    bdir = settings.resolved_brain_data_dir
    try:
        recover_pending_jobs(bdir)
    except Exception as exc:
        _logger.warning("Reprise initiale brain_jobs ignorée : %s", type(exc).__name__)

    wake = _get_wake_event()
    while True:
        try:
            await drain_pending_jobs(settings, bdir, max_jobs=5)
            wake.clear()
            try:
                await asyncio.wait_for(wake.wait(), timeout=5.0)
            except TimeoutError:
                pass
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            _logger.warning("Boucle worker brain_jobs erreur : %s", type(exc).__name__)
            await asyncio.sleep(2.0)
