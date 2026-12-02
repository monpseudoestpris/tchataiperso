"""Pont « Mes Vidéos » (`SavedVideo`) -> Deuxième Cerveau (`/studio/notes`).

Convertit ou attache instantanément une ou plusieurs vidéos déjà enregistrées dans
`saved_videos` vers le coffre Markdown de l'utilisateur sans re-télécharger YouTube :
réutilise le titre, la chaîne, la durée, le résumé, l'historique d'analyses IA et le
transcript intégral horodaté `[MM:SS]`, avec copie locale anti-link-rot `.txt`.
"""

from __future__ import annotations

from pathlib import Path
import re
from typing import Any

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from .brain_git import commit_vault_changes
from .brain_index import upsert_indexed_note
from .brain_io import save_anti_link_rot_copy
from .brain_triage import sanitize_brain_text, sanitize_suggested_tags
from .brain_vault import (
    build_new_note_content,
    ensure_unique_rel_path,
    get_user_vault_root,
    parse_note_content,
    resolve_vault_file,
    serialize_markdown,
    slugify_filename,
    split_frontmatter,
    utc_now_iso,
    write_text_atomic,
)
from .config import Settings
from .models import SavedVideo
from .saved_videos import youtube_thumbnail_url


def _first_meaningful_line(text: str) -> str:
    for line in (text or "").splitlines():
        clean = re.sub(r"^[#>*+\-\s]+", "", line).strip()
        if len(clean) >= 18 and not clean.startswith(("http://", "https://", "[!")):
            return clean[:160]
    return ""


def _build_saved_video_markdown_section(
    item: SavedVideo,
    *,
    heading_level: int = 2,
    include_transcript: bool = True,
) -> str:
    h_main = "#" * max(1, min(3, heading_level))
    h_sub = "#" * max(2, min(4, heading_level + 1))

    meta_parts = [f"[Ouvrir sur YouTube]({item.url})"]
    if item.author:
        meta_parts.insert(0, f"**Chaîne** : {item.author}")
    if item.duration:
        meta_parts.append(f"**Durée** : {item.duration}")
    meta_line = " · ".join(meta_parts)

    blocks: list[str] = [f"{h_main} 🎬 {item.title}", f"> [!NOTE] {meta_line}"]

    summary_md = sanitize_brain_text((item.summary_markdown or "").strip())
    analyses = item.analyses if isinstance(item.analyses, list) else []

    if summary_md:
        blocks.append(f"{h_sub} Synthèse & points clés\n\n{summary_md}")

    extra_analyses: list[str] = []
    for entry in analyses:
        if not isinstance(entry, dict):
            continue
        md = sanitize_brain_text(str(entry.get("markdown") or "")).strip()
        label = str(entry.get("label") or "Analyse").strip()
        if not md or md == summary_md:
            continue
        extra_analyses.append(f"#### {label}\n\n{md}")
    if extra_analyses:
        blocks.append(f"{h_sub} Analyses complémentaires\n\n" + "\n\n".join(extra_analyses))

    transcript_md = sanitize_brain_text((item.transcript_markdown or "").strip())
    if include_transcript and transcript_md:
        blocks.append(f"{h_sub} Transcript intégral\n\n{transcript_md[:160_000]}")
    elif not summary_md and not extra_analyses:
        blocks.append(
            "*Vidéo importée depuis « Mes Vidéos ». Cliquez sur l'onglet Document ou Côte à côte pour lancer le lecteur.*"
        )

    return "\n\n".join(blocks).strip()


def _build_attachment_and_archive(vault_root: Path, item: SavedVideo) -> dict[str, Any]:
    raw_archive = "\n\n".join(
        part
        for part in (
            (item.summary_markdown or "").strip(),
            (item.transcript_markdown or "").strip(),
        )
        if part
    )
    archived_at, archive_rel = save_anti_link_rot_copy(
        vault_root,
        title=item.title or item.video_id,
        source_url=item.url,
        raw_text=raw_archive or item.title,
    )
    label = f"🎬 {item.title}".strip()
    if item.author and item.author.lower() not in label.lower():
        label = f"{label} ({item.author})"
    summary_1l = (
        _first_meaningful_line(item.summary_markdown or "")
        or _first_meaningful_line(item.transcript_markdown or "")
        or (f"Chaîne {item.author}" if item.author else "Vidéo issue de Mes Vidéos")
    )
    return {
        "filename": label[:160],
        "asset_path": archive_rel,
        "asset_url": item.url,
        "mime": "video/youtube",
        "video_id": item.video_id,
        "extraction_method": "saved_video_library",
        "status": "à voir",
        "archived_at": archived_at,
        "summary_1l": summary_1l,
    }


def load_owned_saved_videos(db: Session, user_id: str, saved_video_ids: list[str]) -> list[SavedVideo]:
    clean_ids: list[str] = []
    seen: set[str] = set()
    for raw_id in saved_video_ids:
        cid = (raw_id or "").strip()
        if cid and cid not in seen:
            seen.add(cid)
            clean_ids.append(cid)
    if not clean_ids:
        raise HTTPException(422, "Aucune vidéo sélectionnée.")

    rows = list(
        db.scalars(
            select(SavedVideo).where(
                SavedVideo.user_id == user_id,
                SavedVideo.id.in_(clean_ids),
            )
        )
    )
    by_id = {row.id: row for row in rows}
    ordered = [by_id[cid] for cid in clean_ids if cid in by_id]
    if not ordered:
        raise HTTPException(404, "Vidéo introuvable dans « Mes Vidéos ».")
    return ordered


def import_saved_videos_into_vault(
    settings: Settings,
    brain_data_dir: Path,
    user_id: str,
    items: list[SavedVideo],
    *,
    target_note_id: str | None = None,
    target_rel_path: str | None = None,
    folder: str = "Vidéos",
    include_transcript: bool = True,
) -> dict[str, Any]:
    """Crée une nouvelle note ou enrichit une note existante avec 1..N `SavedVideo`."""
    vault_root = get_user_vault_root(brain_data_dir, user_id)

    # Cas A : Ajout dans une note existante
    if target_note_id and target_rel_path:
        norm_rel, note_path = resolve_vault_file(vault_root, target_rel_path, require_ext=".md")
        if not note_path.is_file():
            raise HTTPException(404, "Note cible introuvable.")

        raw = note_path.read_text(encoding="utf-8")
        fm, body = split_frontmatter(raw)
        fm["id"] = target_note_id
        attachments = list(fm.get("attachments")) if isinstance(fm.get("attachments"), list) else []
        existing_vids = {
            str(att.get("video_id") or "")
            for att in attachments
            if isinstance(att, dict) and att.get("video_id")
        }
        existing_urls = {
            str(att.get("asset_url") or "")
            for att in attachments
            if isinstance(att, dict) and att.get("asset_url")
        }

        added_count = 0
        new_sections: list[str] = []
        archive_paths: list[str] = []

        for item in items:
            if (item.video_id and item.video_id in existing_vids) or item.url in existing_urls:
                continue
            att = _build_attachment_and_archive(vault_root, item)
            attachments.append(att)
            archive_paths.append(att["asset_path"])
            if item.video_id:
                existing_vids.add(item.video_id)
            existing_urls.add(item.url)
            new_sections.append(
                _build_saved_video_markdown_section(
                    item,
                    heading_level=2,
                    include_transcript=include_transcript,
                )
            )
            added_count += 1

        if added_count > 0:
            fm["attachments"] = attachments
            if not fm.get("cover_url") and items[0].video_id:
                fm["cover_url"] = items[0].thumbnail_url or youtube_thumbnail_url(items[0].video_id)
            fm["updated_at"] = utc_now_iso()
            sep = "\n\n---\n\n" if body.strip() else ""
            body = f"{body.rstrip()}{sep}" + "\n\n---\n\n".join(new_sections) + "\n"
            new_raw = serialize_markdown(fm, body)
            write_text_atomic(note_path, new_raw)
            parsed = parse_note_content(norm_rel, new_raw, fallback_id=target_note_id)
            upsert_indexed_note(brain_data_dir, user_id, parsed, note_path.stat().st_mtime)
            commit_vault_changes(
                vault_root,
                f"Ajout depuis Mes Vidéos ({added_count}) : {parsed.title[:60]}",
                rel_paths=[*archive_paths, norm_rel],
                enabled=settings.brain_git_enabled,
            )

        return {
            "note_id": target_note_id,
            "rel_path": norm_rel,
            "added_count": added_count,
        }

    # Cas B : Création d'une nouvelle note (1 vidéo ou dossier multi-vidéos)
    primary = items[0]
    note_title = (
        primary.title.strip()
        if len(items) == 1
        else f"{primary.title.strip()[:90]} (+{len(items) - 1} vidéo{'s' if len(items) > 2 else ''})"
    )
    clean_folder = (folder or "").strip().strip("/") or "Vidéos"

    attachments = []
    archive_paths = []
    sections = []
    candidate_tags: list[str] = []

    for idx, item in enumerate(items):
        att = _build_attachment_and_archive(vault_root, item)
        attachments.append(att)
        archive_paths.append(att["asset_path"])
        if item.author:
            candidate_tags.append(slugify_filename(item.author, fallback="").lower())
        sections.append(
            _build_saved_video_markdown_section(
                item,
                heading_level=1 if len(items) == 1 and idx == 0 else 2,
                include_transcript=include_transcript,
            )
        )

    if len(items) > 1:
        body = f"# {note_title}\n\n" + "\n\n---\n\n".join(sections) + "\n"
    else:
        body = sections[0] + "\n"

    tags = sanitize_suggested_tags(candidate_tags)
    cover = primary.thumbnail_url or youtube_thumbnail_url(primary.video_id)
    extra_fm: dict[str, Any] = {
        "source_type": "youtube",
        "source_url": primary.url,
        "attachments": attachments,
    }
    if cover:
        extra_fm["cover_url"] = cover
    if attachments[0].get("archived_at"):
        extra_fm["archived_at"] = attachments[0]["archived_at"]
        extra_fm["archived_copy_path"] = attachments[0]["asset_path"]

    rel_path = ensure_unique_rel_path(vault_root, clean_folder, note_title)
    norm_rel, dest = resolve_vault_file(vault_root, rel_path, require_ext=".md")
    nid, raw_md = build_new_note_content(
        title=note_title,
        body=body,
        status="sprout" if any((it.summary_markdown or "").strip() for it in items) else "seed",
        note_type="reference",
        tags=tags,
        extra_frontmatter=extra_fm,
    )
    write_text_atomic(dest, raw_md)
    parsed = parse_note_content(norm_rel, raw_md, fallback_id=nid)
    upsert_indexed_note(brain_data_dir, user_id, parsed, dest.stat().st_mtime)
    commit_vault_changes(
        vault_root,
        f"Import depuis Mes Vidéos ({len(items)}) : {parsed.title[:60]}",
        rel_paths=[*archive_paths, norm_rel],
        enabled=settings.brain_git_enabled,
    )
    return {
        "note_id": parsed.note_id,
        "rel_path": norm_rel,
        "added_count": len(items),
    }
