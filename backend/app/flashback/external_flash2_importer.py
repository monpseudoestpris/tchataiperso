"""Importeur à la demande des données et fichiers existants de `/home/chabert/Projets_Oscar/flash2/data`."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
import re
import shutil
from typing import Any

from sqlalchemy import create_engine, select, text
from sqlalchemy.orm import Session

from .config_adapter import FlashbackSettingsAdapter
from .context_bundle import ensure_course_block_anchors
from .ingestion.editorial_html import compile_lossless_editorial_html
from .models import (
    CourseDocumentKind,
    CourseMode,
    FbCitationAnchor,
    FbCourse,
    FbCourseDocument,
    FbCourseRevision,
    FbCourseThemeLink,
    FbSourceDocument,
    FbSubject,
    FbTheme,
    IngestionStatus,
    JobStatus,
    FbBackgroundJob,
    SourceKind,
    utc_now,
)
from .models_learning import (
    FbAudioBriefing,
    FbCommentarySession,
    FbFlashcard,
    FbFlashcardSet,
    FbMemoSheet,
    FbSlideDeck,
)
from .vault import RawVault, validate_safe_user_id, write_derived_user_file
from .worker_loop import wake_flashback_worker

DEFAULT_FLASH2_DATA_DIR = Path("/home/chabert/Projets_Oscar/flash2/data")

_API_REWRITES: tuple[tuple[str, str], ...] = (
    ("/api/vault/sources/", "/api/flashback/vault/sources/"),
    ("/api/ingestion/figures/", "/api/flashback/ingestion/figures/"),
    ("/api/course-builder/illustrations/", "/api/flashback/course-builder/illustrations/"),
    ("/api/commentary/sessions/", "/api/flashback/commentary/sessions/"),
    ("/api/studio/slides/", "/api/flashback/studio/slides/"),
    ("/api/studio/podcasts/", "/api/flashback/studio/podcasts/"),
)


def _rewrite_flash2_urls(text_val: str) -> str:
    out = text_val or ""
    for old_p, new_p in _API_REWRITES:
        if old_p in out and new_p not in out:
            out = out.replace(old_p, new_p)
    return out


def _guess_source_kind_and_mime(file_path: Path) -> tuple[str, str]:
    ext = file_path.suffix.lower()
    if ext == ".pdf":
        return (SourceKind.PDF.value, "application/pdf")
    if ext in (".png", ".jpg", ".jpeg", ".webp", ".gif"):
        mime = "image/png" if ext == ".png" else ("image/webp" if ext == ".webp" else "image/jpeg")
        return (SourceKind.IMAGE.value, mime)
    if ext in (".mp3", ".wav", ".webm", ".ogg", ".m4a", ".flac"):
        return (SourceKind.AUDIO.value, f"audio/{ext.lstrip('.')}")
    if ext == ".pptx":
        return (SourceKind.PPTX.value, "application/vnd.openxmlformats-officedocument.presentationml.presentation")
    if ext in (".docx", ".doc", ".rtf"):
        return (SourceKind.DOCX.value, "application/vnd.openxmlformats-officedocument.wordprocessingml.document")
    return (SourceKind.PDF.value, "application/octet-stream")


def _copy_storage_tree_for_user(
    *,
    storage_dir: Path,
    source_uid: str,
    target_uid: str,
    settings: FlashbackSettingsAdapter,
) -> tuple[int, int]:
    """Copie sans suivre aucun symlink les fichiers `raw/<source_uid>` et `derived/<source_uid>`."""
    raw_copied = 0
    derived_copied = 0
    raw_src = (storage_dir / "raw" / source_uid).resolve()
    if raw_src.is_dir() and raw_src.is_relative_to(storage_dir.resolve()):
        dst_raw_dir = (settings.raw_vault_dir / target_uid).resolve()
        dst_raw_dir.mkdir(parents=True, exist_ok=True)
        for entry in sorted(raw_src.iterdir()):
            if not entry.is_file() or entry.is_symlink() or entry.name.startswith("."):
                continue
            dst_file = dst_raw_dir / entry.name
            if not dst_file.exists():
                shutil.copy2(entry, dst_file)
                raw_copied += 1

    derived_src = (storage_dir / "derived" / source_uid).resolve()
    if derived_src.is_dir() and derived_src.is_relative_to(storage_dir.resolve()):
        dst_der_dir = (settings.derived_storage_dir / target_uid).resolve()
        dst_der_dir.mkdir(parents=True, exist_ok=True)
        for entry in sorted(derived_src.rglob("*")):
            if not entry.is_file() or entry.is_symlink() or entry.name.startswith("."):
                continue
            rel = entry.resolve().relative_to(derived_src)
            if ".." in rel.parts:
                continue
            dst_file = (dst_der_dir / rel).resolve()
            if dst_file.is_relative_to(dst_der_dir) and not dst_file.exists():
                dst_file.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(entry, dst_file)
                derived_copied += 1
    return raw_copied, derived_copied


def _import_from_external_db(
    db: Session,
    *,
    ext_db_url: str,
    target_uid: str,
    storage_dir: Path,
    settings: FlashbackSettingsAdapter,
    source_flash2_uid: str | None,
) -> dict[str, int]:
    ext_engine = create_engine(ext_db_url)
    counts = {
        "subjects": 0,
        "themes": 0,
        "courses": 0,
        "flashcards": 0,
        "raw_files": 0,
        "derived_files": 0,
    }
    try:
        with ext_engine.connect() as conn:
            user_rows = conn.execute(text("SELECT id FROM users ORDER BY created_at ASC")).fetchall()
            src_uids = (
                [source_flash2_uid]
                if source_flash2_uid
                else [str(r[0]) for r in user_rows if r[0]]
            )
            for suid in src_uids:
                if not re.match(r"^[A-Za-z0-9_-]{1,64}$", suid):
                    continue
                rc, dc = _copy_storage_tree_for_user(
                    storage_dir=storage_dir,
                    source_uid=suid,
                    target_uid=target_uid,
                    settings=settings,
                )
                counts["raw_files"] += rc
                counts["derived_files"] += dc

                for row in conn.execute(
                    text("SELECT id, name, color_token, icon_name, is_locked_by_user, deleted_at FROM subjects WHERE user_id = :u"),
                    {"u": suid},
                ).mappings():
                    if db.get(FbSubject, str(row["id"])) is None:
                        db.add(
                            FbSubject(
                                id=str(row["id"]),
                                user_id=target_uid,
                                name=str(row["name"])[:160],
                                color_token=str(row["color_token"] or "cobalt"),
                                icon_name=str(row["icon_name"] or "book-open"),
                                is_locked_by_user=bool(row["is_locked_by_user"]),
                                deleted_at=row["deleted_at"],
                            )
                        )
                        counts["subjects"] += 1
                db.flush()

                for row in conn.execute(
                    text(
                        "SELECT id, subject_id, parent_theme_id, title, course_mode, native_language, "
                        "target_language, is_locked_by_user, deleted_at FROM themes WHERE user_id = :u"
                    ),
                    {"u": suid},
                ).mappings():
                    if db.get(FbTheme, str(row["id"])) is None:
                        db.add(
                            FbTheme(
                                id=str(row["id"]),
                                user_id=target_uid,
                                subject_id=str(row["subject_id"]),
                                parent_theme_id=str(row["parent_theme_id"]) if row["parent_theme_id"] else None,
                                title=str(row["title"])[:200],
                                course_mode=str(row["course_mode"] or "standard"),
                                native_language=str(row["native_language"] or "fr"),
                                target_language=str(row["target_language"]) if row["target_language"] else None,
                                is_locked_by_user=bool(row["is_locked_by_user"]),
                                deleted_at=row["deleted_at"],
                            )
                        )
                        counts["themes"] += 1
                db.flush()

                for row in conn.execute(
                    text(
                        "SELECT id, theme_id, target_course_id, source_kind, original_filename, mime_type, "
                        "raw_storage_path, sha256, byte_size, course_mode, native_language, target_language, "
                        "ingestion_status, page_or_duration_count, deleted_at FROM source_documents WHERE user_id = :u"
                    ),
                    {"u": suid},
                ).mappings():
                    if db.get(FbSourceDocument, str(row["id"])) is None:
                        raw_p = str(row["raw_storage_path"] or "")
                        if raw_p.startswith(f"{suid}/"):
                            raw_p = f"{target_uid}/{raw_p[len(suid) + 1 :]}"
                        db.add(
                            FbSourceDocument(
                                id=str(row["id"]),
                                user_id=target_uid,
                                theme_id=str(row["theme_id"]) if row["theme_id"] else None,
                                target_course_id=str(row["target_course_id"]) if row["target_course_id"] else None,
                                source_kind=str(row["source_kind"]),
                                original_filename=str(row["original_filename"] or ""),
                                mime_type=str(row["mime_type"] or ""),
                                raw_storage_path=raw_p,
                                sha256=str(row["sha256"]),
                                byte_size=int(row["byte_size"] or 0),
                                course_mode=str(row["course_mode"] or "standard"),
                                native_language=str(row["native_language"] or "fr"),
                                target_language=str(row["target_language"]) if row["target_language"] else None,
                                ingestion_status=str(row["ingestion_status"] or "completed"),
                                page_or_duration_count=row["page_or_duration_count"],
                                deleted_at=row["deleted_at"],
                            )
                        )
                db.flush()

                for row in conn.execute(
                    text(
                        "SELECT id, theme_id, source_id, title, course_mode, native_language, target_language, "
                        "ocr_markdown, styled_html, token_estimate, version, deleted_at FROM courses WHERE user_id = :u"
                    ),
                    {"u": suid},
                ).mappings():
                    if db.get(FbCourse, str(row["id"])) is None:
                        db.add(
                            FbCourse(
                                id=str(row["id"]),
                                user_id=target_uid,
                                theme_id=str(row["theme_id"]),
                                source_id=str(row["source_id"]) if row["source_id"] else None,
                                title=str(row["title"])[:240],
                                course_mode=str(row["course_mode"] or "standard"),
                                native_language=str(row["native_language"] or "fr"),
                                target_language=str(row["target_language"]) if row["target_language"] else None,
                                ocr_markdown=_rewrite_flash2_urls(str(row["ocr_markdown"] or "")),
                                styled_html=_rewrite_flash2_urls(str(row["styled_html"] or "")),
                                token_estimate=int(row["token_estimate"] or 0),
                                version=max(1, int(row["version"] or 1)),
                                deleted_at=row["deleted_at"],
                            )
                        )
                        counts["courses"] += 1
                db.flush()

                for row in conn.execute(
                    text("SELECT id, course_id, theme_id, is_primary FROM course_theme_links WHERE user_id = :u"),
                    {"u": suid},
                ).mappings():
                    if db.get(FbCourseThemeLink, str(row["id"])) is None:
                        db.add(
                            FbCourseThemeLink(
                                id=str(row["id"]),
                                user_id=target_uid,
                                course_id=str(row["course_id"]),
                                theme_id=str(row["theme_id"]),
                                is_primary=bool(row["is_primary"]),
                            )
                        )

                for row in conn.execute(
                    text(
                        "SELECT id, course_id, position, doc_kind, source_id, title, markdown_content "
                        "FROM course_documents WHERE user_id = :u"
                    ),
                    {"u": suid},
                ).mappings():
                    if db.get(FbCourseDocument, str(row["id"])) is None:
                        db.add(
                            FbCourseDocument(
                                id=str(row["id"]),
                                user_id=target_uid,
                                course_id=str(row["course_id"]),
                                position=max(0, int(row["position"] or 0)),
                                doc_kind=str(row["doc_kind"] or "manual_note"),
                                source_id=str(row["source_id"]) if row["source_id"] else None,
                                title=str(row["title"])[:240],
                                markdown_content=_rewrite_flash2_urls(str(row["markdown_content"] or "")),
                            )
                        )

                for row in conn.execute(
                    text(
                        "SELECT id, theme_id, course_id, source_id, anchor_code, locator_kind, "
                        "page_number, timestamp_seconds, verbatim_excerpt, figure_storage_path "
                        "FROM citation_anchors WHERE user_id = :u"
                    ),
                    {"u": suid},
                ).mappings():
                    if db.get(FbCitationAnchor, str(row["id"])) is None:
                        fig_p = str(row["figure_storage_path"]) if row["figure_storage_path"] else None
                        if fig_p and fig_p.startswith(f"{suid}/"):
                            fig_p = f"{target_uid}/{fig_p[len(suid) + 1 :]}"
                        db.add(
                            FbCitationAnchor(
                                id=str(row["id"]),
                                user_id=target_uid,
                                theme_id=str(row["theme_id"]),
                                course_id=str(row["course_id"]) if row["course_id"] else None,
                                source_id=str(row["source_id"]) if row["source_id"] else None,
                                anchor_code=str(row["anchor_code"]),
                                locator_kind=str(row["locator_kind"]),
                                page_number=row["page_number"],
                                timestamp_seconds=row["timestamp_seconds"],
                                verbatim_excerpt=str(row["verbatim_excerpt"] or ""),
                                figure_storage_path=fig_p,
                            )
                        )
                db.flush()

                for row in conn.execute(
                    text("SELECT id, theme_id, label, focus_prompt, difficulty_tier FROM flashcard_sets WHERE user_id = :u"),
                    {"u": suid},
                ).mappings():
                    if db.get(FbFlashcardSet, str(row["id"])) is None:
                        db.add(
                            FbFlashcardSet(
                                id=str(row["id"]),
                                user_id=target_uid,
                                theme_id=str(row["theme_id"]),
                                label=str(row["label"])[:160],
                                focus_prompt=row["focus_prompt"],
                                difficulty_tier=row["difficulty_tier"],
                            )
                        )
                db.flush()

                for row in conn.execute(
                    text(
                        "SELECT id, theme_id, set_id, course_id, card_kind, difficulty_tier, front_markdown, "
                        "back_markdown, source_anchor_code, occlusion_figure_anchor_id, occlusion_masks_json, "
                        "stability, difficulty, due_at, last_reviewed_at, reps, lapses, fsrs_state, deleted_at "
                        "FROM flashcards WHERE user_id = :u"
                    ),
                    {"u": suid},
                ).mappings():
                    if db.get(FbFlashcard, str(row["id"])) is None:
                        masks = row["occlusion_masks_json"]
                        if isinstance(masks, str):
                            masks = json.loads(masks)
                        db.add(
                            FbFlashcard(
                                id=str(row["id"]),
                                user_id=target_uid,
                                theme_id=str(row["theme_id"]),
                                set_id=str(row["set_id"]) if row["set_id"] else None,
                                course_id=str(row["course_id"]) if row["course_id"] else None,
                                card_kind=str(row["card_kind"] or "standard"),
                                difficulty_tier=str(row["difficulty_tier"] or "medium"),
                                front_markdown=_rewrite_flash2_urls(str(row["front_markdown"] or "")),
                                back_markdown=_rewrite_flash2_urls(str(row["back_markdown"] or "")),
                                source_anchor_code=row["source_anchor_code"],
                                occlusion_figure_anchor_id=row["occlusion_figure_anchor_id"],
                                occlusion_masks_json=masks,
                                stability=float(row["stability"] or 0.0),
                                difficulty=float(row["difficulty"] or 5.0),
                                due_at=row["due_at"] or utc_now(),
                                last_reviewed_at=row["last_reviewed_at"],
                                reps=int(row["reps"] or 0),
                                lapses=int(row["lapses"] or 0),
                                fsrs_state=str(row["fsrs_state"] or "new"),
                                deleted_at=row["deleted_at"],
                            )
                        )
                        counts["flashcards"] += 1
                db.flush()
    finally:
        ext_engine.dispose()
    return counts


def import_external_flash2_directory(
    db: Session,
    *,
    target_user_id: str,
    settings: FlashbackSettingsAdapter,
    flash2_data_dir: Path = DEFAULT_FLASH2_DATA_DIR,
    source_db_url: str | None = None,
    source_flash2_user_id: str | None = None,
    enqueue_ocr_for_raw_files: bool = False,
) -> dict[str, Any]:
    """Importe idempotemment les données de `flash2/data` (BDD externe si fournie, sinon scan du coffre `storage/`)."""
    safe_target = validate_safe_user_id(target_user_id)
    resolved_data = flash2_data_dir.resolve()
    if not resolved_data.is_dir():
        raise FileNotFoundError(f"Dossier flash2/data introuvable : {resolved_data}")

    storage_dir = (resolved_data / "storage").resolve()
    if not storage_dir.is_dir():
        raise FileNotFoundError(f"Sous-dossier storage introuvable dans : {resolved_data}")

    if source_db_url and source_db_url.strip():
        counts = _import_from_external_db(
            db,
            ext_db_url=source_db_url.strip(),
            target_uid=safe_target,
            storage_dir=storage_dir,
            settings=settings,
            source_flash2_uid=source_flash2_user_id,
        )
        return {"mode": "database_and_storage", **counts}

    # Mode scan direct du coffre `storage/{raw,derived}` (100 % hors-ligne même sans conteneur flash2-postgres)
    raw_vault = RawVault(settings.raw_vault_dir, max_upload_bytes=settings.max_upload_bytes)
    existing_shas = set(
        db.scalars(select(FbSourceDocument.sha256).where(FbSourceDocument.user_id == safe_target))
    )

    subject = db.scalar(
        select(FbSubject).where(
            FbSubject.user_id == safe_target,
            FbSubject.name == "Import Flashback (flash2)",
            FbSubject.deleted_at.is_(None),
        )
    )
    created_subjects = 0
    if subject is None:
        subject = FbSubject(
            user_id=safe_target,
            name="Import Flashback (flash2)",
            color_token="iris",
            icon_name="sparkles",
        )
        db.add(subject)
        db.flush()
        created_subjects = 1

    theme = db.scalar(
        select(FbTheme).where(
            FbTheme.user_id == safe_target,
            FbTheme.subject_id == subject.id,
            FbTheme.title == "Archives importées",
            FbTheme.deleted_at.is_(None),
        )
    )
    created_themes = 0
    if theme is None:
        theme = FbTheme(
            user_id=safe_target,
            subject_id=subject.id,
            title="Archives importées",
            course_mode=CourseMode.STANDARD.value,
            native_language="fr",
        )
        db.add(theme)
        db.flush()
        created_themes = 1

    raw_root = storage_dir / "raw"
    imported_raw = 0
    created_courses = 0
    enqueued_jobs = 0

    if raw_root.is_dir():
        for user_subdir in sorted(raw_root.iterdir()):
            if not user_subdir.is_dir() or user_subdir.is_symlink():
                continue
            if source_flash2_user_id and user_subdir.name != source_flash2_user_id:
                continue
            for fpath in sorted(user_subdir.iterdir()):
                if not fpath.is_file() or fpath.is_symlink() or fpath.name.startswith("."):
                    continue
                if fpath.stat().st_size > settings.max_upload_bytes:
                    continue
                content = fpath.read_bytes()
                sha = hashlib.sha256(content).hexdigest()
                if sha in existing_shas:
                    continue
                existing_shas.add(sha)

                stored = raw_vault.store_bytes(
                    user_id=safe_target,
                    content=content,
                    original_filename=fpath.name,
                )
                skind, mime = _guess_source_kind_and_mime(fpath)
                imported_raw += 1

                if fpath.suffix.lower() in (".md", ".txt", ".json"):
                    decoded = content.decode("utf-8", errors="replace").strip()
                    src = FbSourceDocument(
                        user_id=safe_target,
                        theme_id=theme.id,
                        source_kind=skind,
                        original_filename=fpath.name[:255],
                        mime_type=mime,
                        raw_storage_path=stored.relative_path,
                        sha256=stored.sha256,
                        byte_size=stored.byte_size,
                        ingestion_status=IngestionStatus.COMPLETED.value,
                    )
                    db.add(src)
                    db.flush()
                    title = f"Document importé — {fpath.stem[:160]}"
                    styled = compile_lossless_editorial_html(title=title, ocr_markdown=decoded)
                    course = FbCourse(
                        user_id=safe_target,
                        theme_id=theme.id,
                        source_id=src.id,
                        title=title,
                        ocr_markdown=decoded,
                        styled_html=styled,
                        token_estimate=max(1, len(decoded) // 4),
                    )
                    db.add(course)
                    db.flush()
                    db.add(FbCourseThemeLink(user_id=safe_target, course_id=course.id, theme_id=theme.id, is_primary=True))
                    db.add(FbCourseRevision(user_id=safe_target, course_id=course.id, revision_number=1, ocr_markdown=decoded, styled_html=styled, change_reason="flash2_import"))
                    db.add(FbCourseDocument(user_id=safe_target, course_id=course.id, position=0, doc_kind=CourseDocumentKind.IMPORTED_SOURCE.value, source_id=src.id, title=title, markdown_content=decoded))
                    ensure_course_block_anchors(db, course=course)
                    created_courses += 1
                else:
                    status_val = IngestionStatus.QUEUED.value if enqueue_ocr_for_raw_files else IngestionStatus.COMPLETED.value
                    src = FbSourceDocument(
                        user_id=safe_target,
                        theme_id=theme.id,
                        source_kind=skind,
                        original_filename=fpath.name[:255],
                        mime_type=mime,
                        raw_storage_path=stored.relative_path,
                        sha256=stored.sha256,
                        byte_size=stored.byte_size,
                        ingestion_status=status_val,
                    )
                    db.add(src)
                    db.flush()
                    if enqueue_ocr_for_raw_files:
                        db.add(
                            FbBackgroundJob(
                                user_id=safe_target,
                                job_kind="ingest_source",
                                status=JobStatus.QUEUED.value,
                                payload={"source_id": src.id},
                            )
                        )
                        enqueued_jobs += 1
                    else:
                        title = f"Fichier brut flash2 — {fpath.name[:160]}"
                        md = f"# {title}\n\nFichier original importé depuis `flash2/data` (`{fpath.name}`, {stored.byte_size} octets). Consultable dans l'onglet **Original** ou régénérable par OCR."
                        styled = compile_lossless_editorial_html(title=title, ocr_markdown=md)
                        course = FbCourse(
                            user_id=safe_target,
                            theme_id=theme.id,
                            source_id=src.id,
                            title=title,
                            ocr_markdown=md,
                            styled_html=styled,
                            token_estimate=max(1, len(md) // 4),
                        )
                        db.add(course)
                        db.flush()
                        db.add(FbCourseThemeLink(user_id=safe_target, course_id=course.id, theme_id=theme.id, is_primary=True))
                        db.add(FbCourseRevision(user_id=safe_target, course_id=course.id, revision_number=1, ocr_markdown=md, styled_html=styled, change_reason="flash2_import"))
                        db.add(FbCourseDocument(user_id=safe_target, course_id=course.id, position=0, doc_kind=CourseDocumentKind.IMPORTED_SOURCE.value, source_id=src.id, title=title, markdown_content=md))
                        created_courses += 1

    # Copie préventive des fichiers dérivés (`figures`, `podcasts`, etc.) du dossier `storage/derived`
    derived_copied = 0
    derived_root = storage_dir / "derived"
    if derived_root.is_dir():
        for user_subdir in sorted(derived_root.iterdir()):
            if not user_subdir.is_dir() or user_subdir.is_symlink():
                continue
            if source_flash2_user_id and user_subdir.name != source_flash2_user_id:
                continue
            for entry in sorted(user_subdir.rglob("*")):
                if not entry.is_file() or entry.is_symlink() or entry.name.startswith("."):
                    continue
                if entry.stat().st_size > settings.max_upload_bytes:
                    continue
                sub = entry.parent.name if entry.parent != user_subdir else "imported_flash2"
                write_derived_user_file(
                    settings.derived_storage_dir,
                    user_id=safe_target,
                    sub_dir=f"flash2_{sub}",
                    filename=f"{user_subdir.name[:8]}_{entry.name}",
                    content=entry.read_bytes(),
                )
                derived_copied += 1

    db.flush()
    if enqueued_jobs:
        wake_flashback_worker()

    return {
        "mode": "storage_scan",
        "subjects": created_subjects,
        "themes": created_themes,
        "courses": created_courses,
        "raw_files": imported_raw,
        "derived_files": derived_copied,
        "enqueued_ocr_jobs": enqueued_jobs,
    }
