"""Sauvegarde et restauration ZIP complète « Zéro Perte » d'un espace Flashback (`fb_*` + `courses_vault`)."""

from __future__ import annotations

from datetime import datetime
import io
import json
from pathlib import Path
from typing import Any
import uuid
import zipfile

from sqlalchemy import inspect, select
from sqlalchemy.orm import Session

from .config_adapter import FlashbackSettingsAdapter
from .models import (
    FbCitationAnchor,
    FbCourse,
    FbCourseDocument,
    FbCourseRevision,
    FbCourseThemeLink,
    FbSourceDocument,
    FbStudentProfile,
    FbSubject,
    FbTheme,
    utc_now,
)
from .models_learning import (
    FbAudioBriefing,
    FbChatMessage,
    FbChatSession,
    FbCommentarySession,
    FbFailedQuestionEntry,
    FbFlashcard,
    FbFlashcardSet,
    FbMemoSheet,
    FbOralRehearsal,
    FbPracticeSession,
    FbRecitationSession,
    FbSlideDeck,
    FbThemeTransversalLink,
)
from .vault import RawVault, validate_safe_user_id

MAX_BACKUP_ZIP_ENTRIES = 4_000
MAX_BACKUP_UNCOMPRESSED_BYTES = 500 * 1024 * 1024
_READ_CHUNK_BYTES = 64 * 1024


class BackupArchiveError(ValueError):
    """Archive ZIP invalide, hors bornes ou corrompue."""


def _serialize_row(obj: Any) -> dict[str, Any]:
    mapper = inspect(type(obj))
    out: dict[str, Any] = {}
    for col in mapper.columns:
        col_name = col.name
        val = getattr(obj, col_name)
        if isinstance(val, datetime):
            out[col_name] = val.isoformat()
        else:
            out[col_name] = val
    return out


def build_flashback_backup_zip(
    db: Session,
    *,
    user_id: str,
    settings: FlashbackSettingsAdapter,
) -> bytes:
    """Construit une archive ZIP autonome contenant 100 % des tables `fb_*` et des fichiers `courses_vault` de `user_id`."""
    safe_uid = validate_safe_user_id(user_id)
    raw_vault = RawVault(settings.raw_vault_dir, max_upload_bytes=settings.max_upload_bytes)

    profile = db.get(FbStudentProfile, safe_uid)
    table_specs: list[tuple[str, Any]] = [
        ("subjects", FbSubject),
        ("themes", FbTheme),
        ("source_documents", FbSourceDocument),
        ("courses", FbCourse),
        ("course_theme_links", FbCourseThemeLink),
        ("course_revisions", FbCourseRevision),
        ("citation_anchors", FbCitationAnchor),
        ("course_documents", FbCourseDocument),
        ("memo_sheets", FbMemoSheet),
        ("theme_links", FbThemeTransversalLink),
        ("chat_sessions", FbChatSession),
        ("chat_messages", FbChatMessage),
        ("flashcard_sets", FbFlashcardSet),
        ("flashcards", FbFlashcard),
        ("practice_sessions", FbPracticeSession),
        ("failed_questions", FbFailedQuestionEntry),
        ("audio_briefings", FbAudioBriefing),
        ("slide_decks", FbSlideDeck),
        ("oral_rehearsals", FbOralRehearsal),
        ("commentary_sessions", FbCommentarySession),
        ("recitation_sessions", FbRecitationSession),
    ]

    tables_payload: dict[str, list[dict[str, Any]]] = {}
    for label, model_cls in table_specs:
        rows = list(db.scalars(select(model_cls).where(model_cls.user_id == safe_uid)))
        tables_payload[label] = [_serialize_row(r) for r in rows]

    buf = io.BytesIO()
    raw_files_included = 0
    derived_files_included = 0

    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        seen_members: set[str] = set()
        for src_row in tables_payload["source_documents"]:
            rel_path = str(src_row.get("raw_storage_path") or "")
            if not rel_path:
                continue
            try:
                disk_path = raw_vault.resolve_verified_path(user_id=safe_uid, relative_path=rel_path)
            except Exception:
                continue
            member = f"vault/raw/{disk_path.name}"
            if member not in seen_members and disk_path.is_file() and not disk_path.is_symlink():
                zf.write(disk_path, arcname=member)
                seen_members.add(member)
                raw_files_included += 1

        user_derived_dir = (settings.derived_storage_dir / safe_uid).resolve()
        if user_derived_dir.is_dir() and user_derived_dir.is_relative_to(settings.derived_storage_dir.resolve()):
            for entry in sorted(user_derived_dir.rglob("*")):
                if not entry.is_file() or entry.is_symlink():
                    continue
                rel = entry.resolve().relative_to(user_derived_dir).as_posix()
                member = f"vault/derived/{rel}"
                if member not in seen_members:
                    zf.write(entry, arcname=member)
                    seen_members.add(member)
                    derived_files_included += 1

        manifest = {
            "format": "clair_flashback_backup_v2",
            "exported_at": utc_now().isoformat(),
            "user_id": safe_uid,
            "counts": {
                "courses": len(tables_payload["courses"]),
                "themes": len(tables_payload["themes"]),
                "subjects": len(tables_payload["subjects"]),
                "flashcards": len(tables_payload["flashcards"]),
                "raw_files": raw_files_included,
                "derived_files": derived_files_included,
            },
            "profile": _serialize_row(profile) if profile is not None else None,
            "tables": tables_payload,
        }
        zf.writestr(
            "manifest.json",
            json.dumps(manifest, ensure_ascii=False, indent=2),
        )

    return buf.getvalue()


def _parse_iso_dt(value: Any) -> datetime | None:
    if value is None or value == "":
        return None
    if isinstance(value, datetime):
        return value
    try:
        return datetime.fromisoformat(str(value))
    except ValueError:
        return utc_now()


def _read_bounded_zip_member(zf: zipfile.ZipFile, member: str, max_bytes: int) -> bytes:
    chunks: list[bytes] = []
    total = 0
    with zf.open(member, "r") as stream:
        while True:
            piece = stream.read(_READ_CHUNK_BYTES)
            if not piece:
                break
            total += len(piece)
            if total > max_bytes:
                raise BackupArchiveError("Archive ZIP rejetée : taille décompressée excessive.")
            chunks.append(piece)
    return b"".join(chunks)


def restore_flashback_backup_zip(
    db: Session,
    *,
    user_id: str,
    zip_bytes: bytes,
    settings: FlashbackSettingsAdapter,
) -> dict[str, int]:
    """Restaure de façon idempotente une archive `clair_flashback_backup_v2` dans le compte de `user_id`."""
    safe_uid = validate_safe_user_id(user_id)
    try:
        zf = zipfile.ZipFile(io.BytesIO(zip_bytes))
    except zipfile.BadZipFile as exc:
        raise BackupArchiveError("Fichier ZIP invalide ou corrompu.") from exc

    with zf:
        infos = zf.infolist()
        if len(infos) > MAX_BACKUP_ZIP_ENTRIES:
            raise BackupArchiveError("Archive ZIP rejetée : trop d'entrées.")
        declared_total = sum(max(0, info.file_size) for info in infos)
        if declared_total > MAX_BACKUP_UNCOMPRESSED_BYTES:
            raise BackupArchiveError("Archive ZIP rejetée : volume décompressé excessif.")
        names = {i.filename for i in infos}
        if "manifest.json" not in names:
            raise BackupArchiveError("Archive ZIP invalide : manifest.json manquant.")

        raw_manifest = _read_bounded_zip_member(zf, "manifest.json", 50 * 1024 * 1024)
        try:
            manifest = json.loads(raw_manifest.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            raise BackupArchiveError("manifest.json illisible.") from exc

        if not isinstance(manifest, dict) or manifest.get("format") != "clair_flashback_backup_v2":
            raise BackupArchiveError("Format de sauvegarde Flashback non reconnu.")

        raw_user_dir = (settings.raw_vault_dir / safe_uid).resolve()
        raw_user_dir.mkdir(parents=True, exist_ok=True)
        derived_user_dir = (settings.derived_storage_dir / safe_uid).resolve()
        derived_user_dir.mkdir(parents=True, exist_ok=True)

        restored_files = 0
        for info in infos:
            fname = info.filename
            if info.is_dir() or ".." in fname or fname.startswith(("/", "\\")):
                continue
            if fname.startswith("vault/raw/"):
                leaf = Path(fname[len("vault/raw/") :]).name
                if not leaf or leaf.startswith("."):
                    continue
                dst = (raw_user_dir / leaf).resolve()
                if dst.is_relative_to(raw_user_dir) and not dst.exists():
                    dst.write_bytes(_read_bounded_zip_member(zf, fname, settings.max_upload_bytes))
                    restored_files += 1
            elif fname.startswith("vault/derived/"):
                rel_part = fname[len("vault/derived/") :]
                parts = [p for p in rel_part.split("/") if p and p not in (".", "..")]
                if not parts:
                    continue
                dst = (derived_user_dir / Path(*parts)).resolve()
                if dst.is_relative_to(derived_user_dir) and not dst.exists():
                    dst.parent.mkdir(parents=True, exist_ok=True)
                    dst.write_bytes(_read_bounded_zip_member(zf, fname, settings.max_upload_bytes))
                    restored_files += 1

    tables = manifest.get("tables")
    if not isinstance(tables, dict):
        return {"restored_rows": 0, "restored_files": restored_files}

    ordered_specs: list[tuple[str, Any]] = [
        ("subjects", FbSubject),
        ("themes", FbTheme),
        ("source_documents", FbSourceDocument),
        ("courses", FbCourse),
        ("course_theme_links", FbCourseThemeLink),
        ("course_revisions", FbCourseRevision),
        ("citation_anchors", FbCitationAnchor),
        ("course_documents", FbCourseDocument),
        ("memo_sheets", FbMemoSheet),
        ("theme_links", FbThemeTransversalLink),
        ("chat_sessions", FbChatSession),
        ("chat_messages", FbChatMessage),
        ("flashcard_sets", FbFlashcardSet),
        ("flashcards", FbFlashcard),
        ("practice_sessions", FbPracticeSession),
        ("failed_questions", FbFailedQuestionEntry),
        ("audio_briefings", FbAudioBriefing),
        ("slide_decks", FbSlideDeck),
        ("oral_rehearsals", FbOralRehearsal),
        ("commentary_sessions", FbCommentarySession),
        ("recitation_sessions", FbRecitationSession),
    ]

    old_uid = str(manifest.get("user_id") or "")
    remap_for_other_user = bool(old_uid and old_uid != safe_uid)
    fk_id_cols = {
        "id",
        "subject_id",
        "theme_id",
        "parent_theme_id",
        "source_id",
        "target_course_id",
        "course_id",
        "source_theme_id",
        "target_theme_id",
        "session_id",
        "set_id",
        "occlusion_figure_anchor_id",
        "linked_flashcard_id",
        "slide_deck_id",
    }

    def _map_id(raw_val: Any) -> Any:
        if not remap_for_other_user or not isinstance(raw_val, str) or not raw_val:
            return raw_val
        return str(uuid.uuid5(uuid.NAMESPACE_OID, f"{safe_uid}:{raw_val}"))

    restored_rows = 0
    for label, model_cls in ordered_specs:
        raw_rows = tables.get(label)
        if not isinstance(raw_rows, list):
            continue
        mapper = inspect(model_cls)
        dt_cols = {
            c.name
            for c in mapper.columns
            if "DATETIME" in str(c.type).upper() or "TIMESTAMP" in str(c.type).upper()
        }
        valid_cols = {c.name for c in mapper.columns}
        for row_dict in raw_rows:
            if not isinstance(row_dict, dict):
                continue
            orig_id = str(row_dict.get("id") or "")
            if not orig_id:
                continue
            mapped_pk = str(_map_id(orig_id))
            if db.get(model_cls, mapped_pk) is not None:
                continue
            kwargs: dict[str, Any] = {}
            for col_name, val in row_dict.items():
                if col_name not in valid_cols:
                    continue
                if col_name == "user_id":
                    kwargs[col_name] = safe_uid
                elif col_name == "legacy_clair_course_id":
                    kwargs[col_name] = None
                elif col_name in fk_id_cols:
                    kwargs[col_name] = _map_id(val)
                elif col_name in dt_cols:
                    kwargs[col_name] = _parse_iso_dt(val)
                elif (
                    col_name in ("raw_storage_path", "figure_storage_path", "audio_storage_path")
                    and isinstance(val, str)
                    and old_uid
                    and val.startswith(f"{old_uid}/")
                ):
                    kwargs[col_name] = f"{safe_uid}/{val[len(old_uid) + 1 :]}"
                else:
                    kwargs[col_name] = val
            db.add(model_cls(**kwargs))
            restored_rows += 1
        db.flush()

    return {"restored_rows": restored_rows, "restored_files": restored_files}
