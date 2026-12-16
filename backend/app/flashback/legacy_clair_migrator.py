"""Migration automatique idempotente des cours/documents/activités/cartes SM-2 historiques de monClair vers `fb_*`."""

from __future__ import annotations

import html
import logging
import threading
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import (
    Course as LegacyCourse,
    CourseArtifact as LegacyCourseArtifact,
    CourseDocument as LegacyCourseDocument,
    CourseDocumentBlob as LegacyCourseDocumentBlob,
    CourseSrsCard as LegacyCourseSrsCard,
    CourseTutorThread as LegacyCourseTutorThread,
)
from .course_documents_service import recompile_course_from_documents
from .models import (
    CourseDocumentKind,
    CourseMode,
    FbCourse,
    FbCourseDocument,
    FbCourseThemeLink,
    FbSourceDocument,
    FbSubject,
    FbTheme,
    IngestionStatus,
    SourceKind,
    utc_now,
)
from .models_learning import (
    FbChatMessage,
    FbChatSession,
    FbFlashcard,
    FbFlashcardSet,
    FbMemoSheet,
    FbPracticeSession,
    FbRecitationSession,
)
from .vault import RawVault

_logger = logging.getLogger("uvicorn.error")
_MIGRATED_USERS_CACHE: set[str] = set()
_MIGRATE_LOCK = threading.Lock()

_SUBJECT_COLOR_ROTATION = ("cobalt", "coral", "emerald", "amber", "iris", "rose")

_TUTOR_PERSONA_MAP: dict[str, str] = {
    "professor": "professor",
    "prof": "professor",
    "socrates": "socrates",
    "socrate": "socrates",
    "feynman": "feynman",
    "naive_student": "feynman",
    "coach": "coach",
    "exo_coach": "coach",
}


def reset_migrator_cache_for_tests() -> None:
    with _MIGRATE_LOCK:
        _MIGRATED_USERS_CACHE.clear()


def _infer_source_kind(mime_type: str, filename: str) -> str:
    low_mime = (mime_type or "").lower()
    low_name = (filename or "").lower()
    if "pdf" in low_mime or low_name.endswith(".pdf"):
        return SourceKind.PDF.value
    if low_mime.startswith("image/") or low_name.endswith((".png", ".jpg", ".jpeg", ".webp", ".gif")):
        return SourceKind.IMAGE.value
    if low_mime.startswith("audio/") or low_name.endswith((".mp3", ".wav", ".webm", ".ogg", ".m4a", ".flac")):
        return SourceKind.AUDIO.value
    if low_name.endswith(".pptx"):
        return SourceKind.PPTX.value
    if low_name.endswith((".docx", ".doc", ".rtf")):
        return SourceKind.DOCX.value
    return SourceKind.PDF.value


def _compile_legacy_blocks_only_markdown(legacy: LegacyCourse) -> str:
    sections: list[str] = []
    if legacy.description and legacy.description.strip():
        sections.append(f"> {legacy.description.strip()}")

    raw_blocks = legacy.blocks_json if isinstance(legacy.blocks_json, list) else []
    course_title_cf = (legacy.title or "").strip().casefold()
    for block in raw_blocks:
        if not isinstance(block, dict):
            continue
        heading = str(block.get("title") or block.get("heading") or "").strip()
        body = str(
            block.get("content_markdown")
            or block.get("content")
            or block.get("markdown")
            or block.get("text")
            or ""
        ).strip()
        if heading and body:
            if body.casefold() == heading.casefold():
                sections.append(f"## {heading}")
            elif body.lstrip().startswith("# ") and (
                len(raw_blocks) == 1 or heading.casefold() == course_title_cf
            ):
                sections.append(body)
            elif body.lstrip().startswith("## "):
                first_line = body.lstrip().splitlines()[0][3:].strip().casefold()
                if first_line == heading.casefold() or heading.casefold() == course_title_cf:
                    sections.append(body)
                else:
                    sections.append(f"## {heading}\n\n{body}")
            else:
                sections.append(f"## {heading}\n\n{body}")
        elif body:
            sections.append(body)
        elif heading:
            sections.append(f"## {heading}")

    return "\n\n".join(s for s in sections if s.strip()).strip()


def _compile_legacy_blocks_markdown(legacy: LegacyCourse, docs: list[LegacyCourseDocument]) -> str:
    sections: list[str] = []
    blocks_md = _compile_legacy_blocks_only_markdown(legacy)
    if blocks_md:
        sections.append(blocks_md)

    for doc in docs:
        if doc.is_deleted:
            continue
        ocr = (doc.ocr_text or doc.description_markdown or "").strip()
        if ocr and ocr not in "\n\n".join(sections):
            sections.append(f"## Document : {doc.filename}\n\n{ocr}")

    joined = "\n\n".join(s for s in sections if s.strip()).strip()
    if not joined:
        joined = f"# {legacy.title}\n\nCours migré depuis l'historique monClair."
    return joined


def _populate_legacy_course_documents(
    db: Session,
    *,
    user_id: str,
    fb_course: FbCourse,
    blocks_only_md: str,
    compiled_md: str,
    doc_records_to_add: list[tuple[str, str, str | None]],
    primary_source_id: str | None,
) -> None:
    pos = 0
    if blocks_only_md and doc_records_to_add:
        # Si le cours structuré monClair existe en plus de documents PDF/OCR, on place d'abord le cours
        # structuré puis uniquement les documents dont l'OCR n'est pas déjà inclus dedans.
        extra_docs = [
            (dtitle, dmd, dsrc_id)
            for (dtitle, dmd, dsrc_id) in doc_records_to_add
            if dmd and dmd not in blocks_only_md
        ]
        lead_src_id = primary_source_id if not extra_docs else None
        db.add(
            FbCourseDocument(
                user_id=user_id,
                course_id=fb_course.id,
                position=pos,
                doc_kind=(
                    CourseDocumentKind.IMPORTED_SOURCE.value
                    if lead_src_id
                    else CourseDocumentKind.MANUAL_NOTE.value
                ),
                source_id=lead_src_id,
                title=fb_course.title,
                markdown_content=blocks_only_md,
            )
        )
        pos += 1
        for dtitle, dmd, dsrc_id in extra_docs:
            db.add(
                FbCourseDocument(
                    user_id=user_id,
                    course_id=fb_course.id,
                    position=pos,
                    doc_kind=(
                        CourseDocumentKind.IMPORTED_SOURCE.value
                        if dsrc_id
                        else CourseDocumentKind.MANUAL_NOTE.value
                    ),
                    source_id=dsrc_id,
                    title=dtitle,
                    markdown_content=dmd,
                )
            )
            pos += 1
    elif doc_records_to_add:
        for idx_pos, (dtitle, dmd, dsrc_id) in enumerate(doc_records_to_add):
            db.add(
                FbCourseDocument(
                    user_id=user_id,
                    course_id=fb_course.id,
                    position=idx_pos,
                    doc_kind=(
                        CourseDocumentKind.IMPORTED_SOURCE.value
                        if dsrc_id
                        else CourseDocumentKind.MANUAL_NOTE.value
                    ),
                    source_id=dsrc_id,
                    title=dtitle,
                    markdown_content=dmd or compiled_md,
                )
            )
    else:
        db.add(
            FbCourseDocument(
                user_id=user_id,
                course_id=fb_course.id,
                position=0,
                doc_kind=(
                    CourseDocumentKind.IMPORTED_SOURCE.value
                    if primary_source_id
                    else CourseDocumentKind.MANUAL_NOTE.value
                ),
                source_id=primary_source_id,
                title=fb_course.title,
                markdown_content=compiled_md,
            )
        )
    db.flush()


def _repair_already_migrated_courses(
    db: Session,
    *,
    user_id: str,
    legacy_by_id: dict[str, LegacyCourse],
) -> int:
    """Répare de façon idempotente les cours migrés avant v2 (corps `content_markdown` omis ou HTML minimal)."""
    existing_migrated = list(
        db.scalars(
            select(FbCourse).where(
                FbCourse.user_id == user_id,
                FbCourse.legacy_clair_course_id.is_not(None),
            )
        )
    )
    repaired = 0
    for fb_course in existing_migrated:
        legacy = legacy_by_id.get(fb_course.legacy_clair_course_id or "")
        needs_v2_html = 'data-prestige-v="2"' not in (fb_course.styled_html or "")
        needs_body_recovery = False
        fresh_md = ""
        if legacy is not None and fb_course.version <= 2:
            legacy_docs = list(
                db.scalars(
                    select(LegacyCourseDocument)
                    .where(
                        LegacyCourseDocument.course_id == legacy.id,
                        LegacyCourseDocument.user_id == user_id,
                    )
                    .order_by(LegacyCourseDocument.position.asc())
                )
            )
            fresh_md = _compile_legacy_blocks_markdown(legacy, legacy_docs)
            if len(fresh_md) > len(fb_course.ocr_markdown or "") + 60:
                needs_body_recovery = True

        if not needs_body_recovery and not needs_v2_html:
            continue

        if needs_body_recovery and fresh_md:
            fb_docs = list(
                db.scalars(
                    select(FbCourseDocument)
                    .where(
                        FbCourseDocument.course_id == fb_course.id,
                        FbCourseDocument.user_id == user_id,
                    )
                    .order_by(FbCourseDocument.position.asc())
                )
            )
            if fb_docs:
                fb_docs[0].markdown_content = fresh_md
                for extra_d in fb_docs[1:]:
                    if (extra_d.markdown_content or "").strip() in fresh_md:
                        db.delete(extra_d)
            else:
                db.add(
                    FbCourseDocument(
                        user_id=user_id,
                        course_id=fb_course.id,
                        position=0,
                        doc_kind=CourseDocumentKind.MANUAL_NOTE.value,
                        source_id=fb_course.source_id,
                        title=fb_course.title,
                        markdown_content=fresh_md,
                    )
                )
            fb_course.ocr_markdown = fresh_md
            db.flush()

        saved_updated_at = fb_course.updated_at
        recompile_course_from_documents(
            db,
            course=fb_course,
            change_reason="legacy_clair_repair",
        )
        if saved_updated_at is not None:
            fb_course.updated_at = saved_updated_at
        db.flush()
        repaired += 1

    if repaired:
        _logger.info(
            "Flashback : %d cours migré(s) mis à niveau vers Cahier fun v2 pour user_id=%s",
            repaired,
            user_id,
        )
    return repaired


def _convert_sm2_to_fsrs(card: LegacyCourseSrsCard) -> tuple[float, float, int, str]:
    reps = max(0, int(card.repetitions or 0))
    ef = float(card.ease_factor or 2.5)
    interval = max(0, int(card.interval_days or 0))
    difficulty = max(1.0, min(10.0, round(10.0 - (ef - 1.3) * 4.0, 2)))
    if reps == 0:
        return (0.0, difficulty, 0, "new")
    stability = max(0.5, float(interval or 1))
    return (stability, difficulty, reps, "review")


def migrate_legacy_clair_courses_for_user(
    db: Session,
    *,
    user_id: str,
    raw_vault: RawVault,
) -> int:
    """Migre de manière idempotente tous les cours historiques monClair d'un utilisateur vers `fb_*`."""
    legacy_courses = list(
        db.scalars(
            select(LegacyCourse)
            .where(LegacyCourse.user_id == user_id)
            .order_by(LegacyCourse.created_at.asc())
        )
    )
    if not legacy_courses:
        return 0

    legacy_by_id = {c.id: c for c in legacy_courses}
    already_migrated_ids = set(
        db.scalars(
            select(FbCourse.legacy_clair_course_id).where(
                FbCourse.user_id == user_id,
                FbCourse.legacy_clair_course_id.is_not(None),
            )
        )
    )
    _repair_already_migrated_courses(db, user_id=user_id, legacy_by_id=legacy_by_id)
    pending = [c for c in legacy_courses if c.id not in already_migrated_ids]
    if not pending:
        return 0

    existing_subjects = {
        s.name.strip().lower(): s
        for s in db.scalars(
            select(FbSubject).where(FbSubject.user_id == user_id, FbSubject.deleted_at.is_(None))
        )
    }
    existing_themes = {
        (t.subject_id, t.title.strip().lower()): t
        for t in db.scalars(
            select(FbTheme).where(FbTheme.user_id == user_id, FbTheme.deleted_at.is_(None))
        )
    }

    migrated_count = 0
    for idx, legacy in enumerate(pending):
        subj_name = (legacy.theme or "Général").strip() or "Général"
        subj_key = subj_name.lower()
        subject = existing_subjects.get(subj_key)
        if subject is None:
            color = _SUBJECT_COLOR_ROTATION[len(existing_subjects) % len(_SUBJECT_COLOR_ROTATION)]
            subject = FbSubject(
                user_id=user_id,
                name=subj_name[:160],
                color_token=color,
                icon_name="book-open",
            )
            db.add(subject)
            db.flush()
            existing_subjects[subj_key] = subject

        subthemes = legacy.subthemes_json if isinstance(legacy.subthemes_json, list) else []
        first_sub = str(subthemes[0]).strip() if subthemes and str(subthemes[0]).strip() else ""
        theme_title = (
            first_sub
            or (f"{subj_name} — {legacy.class_level.strip()}" if legacy.class_level.strip() else subj_name)
        )[:200]
        theme_key = (subject.id, theme_title.lower())
        theme = existing_themes.get(theme_key)
        if theme is None:
            theme = FbTheme(
                user_id=user_id,
                subject_id=subject.id,
                title=theme_title,
                course_mode=CourseMode.STANDARD.value,
                native_language="fr",
            )
            db.add(theme)
            db.flush()
            existing_themes[theme_key] = theme

        legacy_docs = list(
            db.scalars(
                select(LegacyCourseDocument)
                .where(
                    LegacyCourseDocument.course_id == legacy.id,
                    LegacyCourseDocument.user_id == user_id,
                )
                .order_by(LegacyCourseDocument.position.asc())
            )
        )

        primary_source_id: str | None = None
        doc_records_to_add: list[tuple[str, str, str | None]] = []

        for ldoc in legacy_docs:
            if ldoc.is_deleted:
                continue
            fb_source_id: str | None = None
            if ldoc.blob_sha256:
                blob = db.get(LegacyCourseDocumentBlob, ldoc.blob_sha256)
                if blob is not None and blob.content_bytes:
                    stored = raw_vault.store_bytes(
                        user_id=user_id,
                        content=blob.content_bytes,
                        original_filename=ldoc.filename,
                    )
                    src = FbSourceDocument(
                        user_id=user_id,
                        theme_id=theme.id,
                        source_kind=_infer_source_kind(ldoc.mime_type, ldoc.filename),
                        original_filename=ldoc.filename[:255],
                        mime_type=(ldoc.mime_type or "application/octet-stream")[:127],
                        raw_storage_path=stored.relative_path,
                        sha256=stored.sha256,
                        byte_size=stored.byte_size,
                        course_mode=CourseMode.STANDARD.value,
                        native_language="fr",
                        ingestion_status=IngestionStatus.COMPLETED.value,
                        created_at=ldoc.created_at,
                    )
                    db.add(src)
                    db.flush()
                    fb_source_id = src.id
                    if primary_source_id is None:
                        primary_source_id = src.id

            doc_md = (ldoc.ocr_text or ldoc.description_markdown or "").strip()
            if doc_md or fb_source_id:
                doc_records_to_add.append((ldoc.filename[:240], doc_md, fb_source_id))

        blocks_only_md = _compile_legacy_blocks_only_markdown(legacy)
        compiled_md = _compile_legacy_blocks_markdown(legacy, legacy_docs)
        deleted_ts = legacy.deleted_at if legacy.is_deleted else (utc_now() if legacy.is_deleted else None)

        fb_course = FbCourse(
            user_id=user_id,
            theme_id=theme.id,
            source_id=primary_source_id,
            legacy_clair_course_id=legacy.id,
            title=(legacy.title or "Cours migré")[:240],
            course_mode=CourseMode.STANDARD.value,
            native_language="fr",
            ocr_markdown=compiled_md,
            styled_html="",
            token_estimate=max(1, len(compiled_md) // 4),
            version=1,
            deleted_at=deleted_ts,
            created_at=legacy.created_at,
            updated_at=legacy.updated_at,
        )
        db.add(fb_course)
        db.flush()

        db.add(
            FbCourseThemeLink(
                user_id=user_id,
                course_id=fb_course.id,
                theme_id=theme.id,
                is_primary=True,
            )
        )

        _populate_legacy_course_documents(
            db,
            user_id=user_id,
            fb_course=fb_course,
            blocks_only_md=blocks_only_md,
            compiled_md=compiled_md,
            doc_records_to_add=doc_records_to_add,
            primary_source_id=primary_source_id,
        )
        recompile_course_from_documents(
            db,
            course=fb_course,
            change_reason="legacy_clair_migration",
        )
        fb_course.version = 1
        if legacy.updated_at is not None:
            fb_course.updated_at = legacy.updated_at
        db.flush()

        # Cartes SM-2 -> FSRS v5
        srs_cards = list(
            db.scalars(
                select(LegacyCourseSrsCard).where(
                    LegacyCourseSrsCard.course_id == legacy.id,
                    LegacyCourseSrsCard.user_id == user_id,
                )
            )
        )
        if srs_cards:
            fc_set = FbFlashcardSet(
                user_id=user_id,
                theme_id=theme.id,
                label=f"Import monClair — {fb_course.title[:110]}",
                difficulty_tier="medium",
            )
            db.add(fc_set)
            db.flush()
            for sc in srs_cards:
                if not (sc.front or "").strip() or not (sc.back or "").strip():
                    continue
                stab, diff, reps, fsrs_state = _convert_sm2_to_fsrs(sc)
                db.add(
                    FbFlashcard(
                        user_id=user_id,
                        theme_id=theme.id,
                        set_id=fc_set.id,
                        course_id=fb_course.id,
                        card_kind="standard",
                        difficulty_tier="medium",
                        front_markdown=sc.front.strip(),
                        back_markdown=sc.back.strip(),
                        stability=stab,
                        difficulty=diff,
                        due_at=sc.next_review_at or utc_now(),
                        last_reviewed_at=sc.last_reviewed_at,
                        reps=reps,
                        lapses=0,
                        fsrs_state=fsrs_state,
                        created_at=sc.created_at,
                    )
                )

        # Activités historiques pertinentes (fiches mémo & quiz)
        artifacts = list(
            db.scalars(
                select(LegacyCourseArtifact).where(
                    LegacyCourseArtifact.course_id == legacy.id,
                    LegacyCourseArtifact.user_id == user_id,
                )
            )
        )
        for art in artifacts:
            payload: dict[str, Any] = art.payload_json if isinstance(art.payload_json, dict) else {}
            if art.kind == "cheatsheet":
                md_body = str(payload.get("markdown") or payload.get("content") or "").strip()
                if md_body:
                    db.add(
                        FbMemoSheet(
                            user_id=user_id,
                            theme_id=theme.id,
                            title=(art.title or f"Fiche Mémo — {fb_course.title}")[:200],
                            course_mode=CourseMode.STANDARD.value,
                            content_markdown=md_body,
                            created_at=art.created_at,
                        )
                    )
            elif art.kind == "quiz":
                raw_qs = payload.get("questions")
                if isinstance(raw_qs, list) and raw_qs:
                    db.add(
                        FbPracticeSession(
                            user_id=user_id,
                            theme_id=theme.id,
                            workshop_kind="quiz",
                            difficulty_tier="medium",
                            status="completed" if art.score_pct is not None else "active",
                            items_json=[q for q in raw_qs if isinstance(q, dict)],
                            score_pct=art.score_pct,
                            created_at=art.created_at,
                        )
                    )

        # Fils de tuteurs et de récitation 10 niveaux
        threads = list(
            db.scalars(
                select(LegacyCourseTutorThread).where(
                    LegacyCourseTutorThread.course_id == legacy.id,
                    LegacyCourseTutorThread.user_id == user_id,
                )
            )
        )
        for thr in threads:
            raw_msgs = thr.messages_json if isinstance(thr.messages_json, list) else []
            if not raw_msgs:
                continue
            if thr.persona == "reciter":
                diff_lvl, strict_lvl = 3, 3
                for m in reversed(raw_msgs):
                    if isinstance(m, dict):
                        if isinstance(m.get("difficulty_level"), int):
                            diff_lvl = max(1, min(10, m["difficulty_level"]))
                        if isinstance(m.get("strictness_level"), int):
                            strict_lvl = max(1, min(10, m["strictness_level"]))
                            break
                db.add(
                    FbRecitationSession(
                        user_id=user_id,
                        theme_id=theme.id,
                        course_id=fb_course.id,
                        difficulty_level=diff_lvl,
                        strictness_level=strict_lvl,
                        messages_json=[m for m in raw_msgs if isinstance(m, dict)],
                        model_id=(thr.model_used or "")[:120],
                        created_at=thr.created_at,
                        updated_at=thr.updated_at,
                    )
                )
            else:
                mapped_persona = _TUTOR_PERSONA_MAP.get(thr.persona, "professor")
                chat_sess = FbChatSession(
                    user_id=user_id,
                    theme_id=theme.id,
                    persona=mapped_persona,
                    title=f"{fb_course.title[:150]} ({mapped_persona})",
                    created_at=thr.created_at,
                    updated_at=thr.updated_at,
                )
                db.add(chat_sess)
                db.flush()
                for m in raw_msgs:
                    if not isinstance(m, dict):
                        continue
                    role = str(m.get("role") or "user")
                    if role not in ("user", "assistant"):
                        continue
                    content = str(m.get("content") or "").strip()
                    if content:
                        db.add(
                            FbChatMessage(
                                session_id=chat_sess.id,
                                user_id=user_id,
                                role=role,
                                content_markdown=content,
                                model_id=(thr.model_used or "")[:120],
                            )
                        )

        migrated_count += 1

    db.flush()
    if migrated_count:
        _logger.info(
            "Flashback : %d cours historique(s) monClair migré(s) pour user_id=%s",
            migrated_count,
            user_id,
        )
    return migrated_count


def ensure_legacy_courses_migrated_once(
    db: Session,
    *,
    user_id: str,
    raw_vault: RawVault,
) -> int:
    with _MIGRATE_LOCK:
        if user_id in _MIGRATED_USERS_CACHE:
            return 0
    count = migrate_legacy_clair_courses_for_user(db, user_id=user_id, raw_vault=raw_vault)
    with _MIGRATE_LOCK:
        _MIGRATED_USERS_CACHE.add(user_id)
    return count
