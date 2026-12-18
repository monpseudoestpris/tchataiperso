"""Service des 4 ponts inter-studios monClair <-> Flashback (Tchat, Famille, Deuxième Cerveau, Documents Illustrés)."""

from __future__ import annotations

import logging
from pathlib import Path
import re
from typing import Any, Literal

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..brain_git import commit_vault_changes
from ..brain_index import upsert_indexed_note
from ..brain_vault import (
    VaultPathError,
    build_new_note_content,
    ensure_unique_rel_path,
    get_user_vault_root,
    iter_vault_markdown_files,
    parse_note_content,
    resolve_vault_file,
    write_text_atomic,
)
from ..models import Conversation, Message, User, VisualDocument
from ..visual_documents import get_visual_doc_dir
from .config_adapter import FlashbackSettingsAdapter
from .context_bundle import ensure_course_block_anchors
from .course_documents_service import recompile_course_from_documents
from .ingestion.editorial_html import compile_lossless_editorial_html
from .models import (
    AnchorLocatorKind,
    CourseDocumentKind,
    CourseMode,
    FbBackgroundJob,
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
    SourceKind,
    utc_now,
)
from .models_learning import FbFlashcard, FbFlashcardSet, FbMemoSheet
from .vault import (
    RawVault,
    resolve_derived_user_file,
    validate_safe_user_id,
    write_derived_user_file,
)

logger = logging.getLogger("uvicorn.error")


def _resolve_or_create_theme(
    db: Session,
    *,
    user_id: str,
    theme_id: str | None,
    subject_name: str,
    theme_title: str,
) -> FbTheme:
    if theme_id:
        existing = db.scalar(
            select(FbTheme).where(
                FbTheme.id == theme_id,
                FbTheme.user_id == user_id,
                FbTheme.deleted_at.is_(None),
            )
        )
        if existing is None:
            raise HTTPException(404, "Thème cible introuvable.")
        return existing

    clean_subj = (subject_name or "Général").strip()[:160] or "Général"
    clean_theme = (theme_title or clean_subj).strip()[:200] or clean_subj

    subj = db.scalar(
        select(FbSubject).where(
            FbSubject.user_id == user_id,
            func.lower(FbSubject.name) == clean_subj.lower(),
            FbSubject.deleted_at.is_(None),
        )
    )
    if subj is None:
        subj = FbSubject(user_id=user_id, name=clean_subj, color_token="cobalt", icon_name="book-open")
        db.add(subj)
        db.flush()

    thm = db.scalar(
        select(FbTheme).where(
            FbTheme.user_id == user_id,
            FbTheme.subject_id == subj.id,
            func.lower(FbTheme.title) == clean_theme.lower(),
            FbTheme.deleted_at.is_(None),
        )
    )
    if thm is None:
        thm = FbTheme(
            user_id=user_id,
            subject_id=subj.id,
            title=clean_theme,
            course_mode=CourseMode.STANDARD.value,
            native_language="fr",
        )
        db.add(thm)
        db.flush()
    return thm


def _create_or_append_markdown_course(
    db: Session,
    *,
    user_id: str,
    theme: FbTheme,
    target_course_id: str | None,
    title: str,
    markdown_body: str,
    source_kind: str,
    original_filename: str,
    raw_vault: RawVault,
    change_reason: str,
) -> FbCourse:
    clean_title = (title or "Nouveau cours").strip()[:240] or "Nouveau cours"
    clean_md = (markdown_body or "").strip() or f"# {clean_title}"

    stored = raw_vault.store_bytes(
        user_id=user_id,
        content=clean_md.encode("utf-8"),
        original_filename=original_filename,
    )
    src = FbSourceDocument(
        user_id=user_id,
        theme_id=theme.id,
        target_course_id=target_course_id,
        source_kind=source_kind,
        original_filename=original_filename[:255],
        mime_type="text/markdown",
        raw_storage_path=stored.relative_path,
        sha256=stored.sha256,
        byte_size=stored.byte_size,
        course_mode=theme.course_mode,
        native_language=theme.native_language,
        target_language=theme.target_language,
        ingestion_status=IngestionStatus.COMPLETED.value,
    )
    db.add(src)
    db.flush()

    if target_course_id:
        course = db.scalar(
            select(FbCourse).where(
                FbCourse.id == target_course_id,
                FbCourse.user_id == user_id,
                FbCourse.deleted_at.is_(None),
            )
        )
        if course is None:
            raise HTTPException(404, "Cours cible introuvable.")
        next_pos = int(
            db.scalar(
                select(func.coalesce(func.max(FbCourseDocument.position), -1)).where(
                    FbCourseDocument.course_id == course.id,
                    FbCourseDocument.user_id == user_id,
                )
            )
            or -1
        ) + 1
        db.add(
            FbCourseDocument(
                user_id=user_id,
                course_id=course.id,
                position=next_pos,
                doc_kind=CourseDocumentKind.IMPORTED_SOURCE.value,
                source_id=src.id,
                title=clean_title,
                markdown_content=clean_md,
            )
        )
        db.flush()
        recompile_course_from_documents(db, course=course, change_reason=change_reason)
        theme.bundle_sha256 = None
        return course

    styled = compile_lossless_editorial_html(title=clean_title, ocr_markdown=clean_md)
    course = FbCourse(
        user_id=user_id,
        theme_id=theme.id,
        source_id=src.id,
        title=clean_title,
        course_mode=theme.course_mode,
        native_language=theme.native_language,
        target_language=theme.target_language,
        ocr_markdown=clean_md,
        styled_html=styled,
        token_estimate=max(1, len(clean_md) // 4),
        version=1,
    )
    db.add(course)
    db.flush()

    db.add(
        FbCourseThemeLink(
            user_id=user_id,
            course_id=course.id,
            theme_id=theme.id,
            is_primary=True,
        )
    )
    db.add(
        FbCourseRevision(
            user_id=user_id,
            course_id=course.id,
            revision_number=1,
            ocr_markdown=clean_md,
            styled_html=styled,
            change_reason=change_reason,
        )
    )
    db.add(
        FbCourseDocument(
            user_id=user_id,
            course_id=course.id,
            position=0,
            doc_kind=CourseDocumentKind.IMPORTED_SOURCE.value,
            source_id=src.id,
            title=clean_title,
            markdown_content=clean_md,
        )
    )
    ensure_course_block_anchors(db, course=course)
    theme.bundle_sha256 = None
    db.flush()
    return course


# ---------------------------------------------------------------------------
# PONT 1 — Conversation Tchat monClair -> Cours Flashback
# ---------------------------------------------------------------------------

def create_course_from_clair_conversation(
    db: Session,
    *,
    user_id: str,
    conversation_id: str,
    theme_id: str | None = None,
    target_course_id: str | None = None,
    subject_name: str = "",
    theme_title: str = "",
    custom_title: str = "",
    only_assistant_messages: bool = False,
    settings: FlashbackSettingsAdapter,
) -> FbCourse:
    conv = db.scalar(
        select(Conversation).where(
            Conversation.id == conversation_id,
            Conversation.user_id == user_id,
        )
    )
    if conv is None:
        raise HTTPException(404, "Conversation monClair introuvable.")

    msgs = list(
        db.scalars(
            select(Message)
            .where(Message.conversation_id == conv.id)
            .order_by(Message.created_at.asc())
        )
    )
    if not msgs:
        raise HTTPException(422, "Cette conversation ne contient aucun message à transformer en cours.")

    parts: list[str] = []
    turn_idx = 0
    for m in msgs:
        body = (m.content or "").strip()
        if not body:
            continue
        if m.role == "user":
            if only_assistant_messages:
                continue
            turn_idx += 1
            parts.append(f"## Question {turn_idx}\n\n> {body.replace(chr(10), chr(10) + '> ')}")
        elif m.role == "assistant":
            heading = f"### Explication {turn_idx}" if turn_idx > 0 and not only_assistant_messages else ""
            parts.append(f"{heading}\n\n{body}".strip())

    if not parts:
        raise HTTPException(422, "Aucun contenu exploitable trouvé dans la conversation sélectionnée.")

    title = (custom_title or conv.title or "Synthèse de conversation").strip()[:240]
    inferred_subj = subject_name.strip() or (conv.theme or "").strip() or "Synthèses Tchat"
    inferred_theme = theme_title.strip() or inferred_subj
    theme = _resolve_or_create_theme(
        db,
        user_id=user_id,
        theme_id=theme_id,
        subject_name=inferred_subj,
        theme_title=inferred_theme,
    )
    raw_vault = RawVault(settings.raw_vault_dir, max_upload_bytes=settings.max_upload_bytes)
    return _create_or_append_markdown_course(
        db,
        user_id=user_id,
        theme=theme,
        target_course_id=target_course_id,
        title=title,
        markdown_body="\n\n".join(parts),
        source_kind=SourceKind.CHAT_CONV.value,
        original_filename=f"conversation-{conv.id[:8]}.md",
        raw_vault=raw_vault,
        change_reason="bridge_from_conversation",
    )


# ---------------------------------------------------------------------------
# PONT 2 — Partage & Transfert Famille (`copy` avec reset FSRS / `move`)
# ---------------------------------------------------------------------------

def _resolve_verified_family_recipients(
    db: Session,
    *,
    sender_user_id: str,
    mode: Literal["copy", "move"],
    recipient_user_ids: list[str],
    entire_family: bool,
) -> list[User]:
    sender = db.get(User, sender_user_id)
    if sender is None or not sender.family_group_id:
        raise HTTPException(400, "Vous n'appartenez à aucun groupe familial monClair.")

    family_peers = list(
        db.scalars(
            select(User).where(
                User.family_group_id == sender.family_group_id,
                User.id != sender.id,
                User.active.is_(True),
            )
        )
    )
    peers_by_id = {u.id: u for u in family_peers}

    if entire_family:
        if mode == "move":
            raise HTTPException(400, "Le transfert ('move') ne peut cibler qu'un seul membre de la famille.")
        if not family_peers:
            raise HTTPException(400, "Aucun autre membre actif dans votre groupe familial.")
        return family_peers

    cleaned_ids = list(dict.fromkeys(rid.strip() for rid in recipient_user_ids if rid and rid.strip()))
    if not cleaned_ids:
        raise HTTPException(400, "Sélectionnez au moins un destinataire familial.")
    if mode == "move" and len(cleaned_ids) != 1:
        raise HTTPException(400, "Le transfert ('move') exige exactement un destinataire.")

    recipients: list[User] = []
    for rid in cleaned_ids:
        peer = peers_by_id.get(rid)
        if peer is None:
            raise HTTPException(404, "Destinataire introuvable dans votre groupe familial.")
        recipients.append(peer)
    return recipients


def _ensure_no_running_jobs_for_user_courses(db: Session, user_id: str, course_ids: set[str], source_ids: set[str]) -> None:
    active_jobs = list(
        db.scalars(
            select(FbBackgroundJob).where(
                FbBackgroundJob.user_id == user_id,
                FbBackgroundJob.status.in_((JobStatus.QUEUED.value, JobStatus.RUNNING.value)),
            )
        )
    )
    for job in active_jobs:
        pl = job.payload if isinstance(job.payload, dict) else {}
        if str(pl.get("course_id") or "") in course_ids or str(pl.get("target_course_id") or "") in course_ids:
            raise HTTPException(409, "Une ingestion ou régénération est en cours sur ce cours.")
        if str(pl.get("source_id") or "") in source_ids:
            raise HTTPException(409, "Une ingestion est en cours sur un fichier source de ce cours.")
        raw_list = pl.get("source_ids")
        if isinstance(raw_list, list) and any(str(x) in source_ids for x in raw_list):
            raise HTTPException(409, "Une ingestion par lot est en cours sur ce cours.")


def _clone_course_into_recipient_theme(
    db: Session,
    *,
    sender_id: str,
    dest_id: str,
    src_course: FbCourse,
    dest_theme: FbTheme,
    settings: FlashbackSettingsAdapter,
    raw_vault: RawVault,
) -> FbCourse:
    src_docs = list(
        db.scalars(
            select(FbCourseDocument)
            .where(FbCourseDocument.course_id == src_course.id, FbCourseDocument.user_id == sender_id)
            .order_by(FbCourseDocument.position.asc())
        )
    )
    source_id_map: dict[str, str] = {}
    needed_src_ids = {src_course.source_id} | {d.source_id for d in src_docs}
    for sid in needed_src_ids:
        if not sid:
            continue
        orig_src = db.get(FbSourceDocument, sid)
        if orig_src is None or orig_src.user_id != sender_id:
            continue
        try:
            cloned_rel = raw_vault.clone_to_user(
                source_user_id=sender_id,
                dest_user_id=dest_id,
                relative_path=orig_src.raw_storage_path,
            )
        except (FileNotFoundError, ValueError, OSError) as exc:
            # Invariant isolation : ne jamais recopier le chemin source de l'expéditeur en cas d'échec de clonage.
            logger.warning(
                "flashback.bridges_service.clone_source_failed sender=%s dest=%s source_id=%s err=%s",
                sender_id,
                dest_id,
                orig_src.id,
                exc,
            )
            cloned_rel = ""
        new_src = FbSourceDocument(
            user_id=dest_id,
            theme_id=dest_theme.id,
            source_kind=orig_src.source_kind,
            original_filename=orig_src.original_filename,
            mime_type=orig_src.mime_type,
            raw_storage_path=cloned_rel,
            sha256=orig_src.sha256,
            byte_size=orig_src.byte_size,
            course_mode=orig_src.course_mode,
            native_language=orig_src.native_language,
            target_language=orig_src.target_language,
            ingestion_status=orig_src.ingestion_status,
            page_or_duration_count=orig_src.page_or_duration_count,
        )
        db.add(new_src)
        db.flush()
        source_id_map[orig_src.id] = new_src.id

    # Clonage des figures dérivées référencées par les CitationAnchors de ce cours
    src_anchors = list(
        db.scalars(
            select(FbCitationAnchor).where(
                FbCitationAnchor.course_id == src_course.id,
                FbCitationAnchor.user_id == sender_id,
            )
        )
    )
    md_rewritten = src_course.ocr_markdown
    html_rewritten = src_course.styled_html
    pending_new_anchors: list[tuple[FbCitationAnchor, str | None]] = []

    for anc in src_anchors:
        new_fig_rel: str | None = None
        if anc.figure_storage_path:
            try:
                fig_disk = resolve_derived_user_file(
                    settings.derived_storage_dir,
                    user_id=sender_id,
                    relative_path=anc.figure_storage_path,
                )
                new_fig_rel = write_derived_user_file(
                    settings.derived_storage_dir,
                    user_id=dest_id,
                    sub_dir="figures",
                    filename=fig_disk.name,
                    content=fig_disk.read_bytes(),
                )
            except (FileNotFoundError, ValueError, OSError) as exc:
                logger.warning(
                    "flashback.bridges_service.clone_figure_failed sender=%s dest=%s anchor_id=%s err=%s",
                    sender_id,
                    dest_id,
                    anc.id,
                    exc,
                )
                new_fig_rel = None
        pending_new_anchors.append((anc, new_fig_rel))

    new_course = FbCourse(
        user_id=dest_id,
        theme_id=dest_theme.id,
        source_id=source_id_map.get(src_course.source_id or ""),
        title=src_course.title,
        course_mode=src_course.course_mode,
        native_language=src_course.native_language,
        target_language=src_course.target_language,
        ocr_markdown=md_rewritten,
        styled_html=html_rewritten,
        ai_digest_markdown=src_course.ai_digest_markdown,
        ai_digest_tokens=src_course.ai_digest_tokens,
        token_estimate=src_course.token_estimate,
        version=1,
    )
    db.add(new_course)
    db.flush()

    anchor_id_map: dict[str, str] = {}
    used_codes = set(
        db.scalars(select(FbCitationAnchor.anchor_code).where(FbCitationAnchor.theme_id == dest_theme.id))
    )
    for orig_anc, new_fig_rel in pending_new_anchors:
        code = orig_anc.anchor_code
        if code in used_codes:
            code = f"{code[:38]}-{new_course.id[:6]}"
        used_codes.add(code)
        cloned_anc = FbCitationAnchor(
            user_id=dest_id,
            theme_id=dest_theme.id,
            course_id=new_course.id,
            source_id=source_id_map.get(orig_anc.source_id or ""),
            anchor_code=code,
            locator_kind=orig_anc.locator_kind,
            page_number=orig_anc.page_number,
            timestamp_seconds=orig_anc.timestamp_seconds,
            verbatim_excerpt=orig_anc.verbatim_excerpt,
            figure_storage_path=new_fig_rel,
            embedding=orig_anc.embedding,
        )
        db.add(cloned_anc)
        db.flush()
        anchor_id_map[orig_anc.id] = cloned_anc.id
        old_fig_url = f"/api/flashback/ingestion/figures/{orig_anc.id}"
        new_fig_url = f"/api/flashback/ingestion/figures/{cloned_anc.id}"
        md_rewritten = md_rewritten.replace(old_fig_url, new_fig_url)
        html_rewritten = html_rewritten.replace(old_fig_url, new_fig_url)

    new_course.ocr_markdown = md_rewritten
    new_course.styled_html = html_rewritten

    db.add(
        FbCourseThemeLink(
            user_id=dest_id,
            course_id=new_course.id,
            theme_id=dest_theme.id,
            is_primary=True,
        )
    )
    db.add(
        FbCourseRevision(
            user_id=dest_id,
            course_id=new_course.id,
            revision_number=1,
            ocr_markdown=md_rewritten,
            styled_html=html_rewritten,
            change_reason="family_share_copy",
        )
    )

    for sdoc in src_docs:
        doc_md = sdoc.markdown_content
        for old_aid, new_aid in anchor_id_map.items():
            doc_md = doc_md.replace(
                f"/api/flashback/ingestion/figures/{old_aid}",
                f"/api/flashback/ingestion/figures/{new_aid}",
            )
        db.add(
            FbCourseDocument(
                user_id=dest_id,
                course_id=new_course.id,
                position=sdoc.position,
                doc_kind=sdoc.doc_kind,
                source_id=source_id_map.get(sdoc.source_id or ""),
                title=sdoc.title,
                markdown_content=doc_md,
                section_meta_json=dict(sdoc.section_meta_json or {}),
            )
        )

    # Clonage des flashcards associées au cours avec REMISE À ZÉRO de la progression FSRS !
    course_cards = list(
        db.scalars(
            select(FbFlashcard).where(
                FbFlashcard.course_id == src_course.id,
                FbFlashcard.user_id == sender_id,
                FbFlashcard.deleted_at.is_(None),
            )
        )
    )
    if course_cards:
        new_set = FbFlashcardSet(
            user_id=dest_id,
            theme_id=dest_theme.id,
            label=f"Partagé — {new_course.title[:120]}",
            difficulty_tier="medium",
        )
        db.add(new_set)
        db.flush()
        for card in course_cards:
            db.add(
                FbFlashcard(
                    user_id=dest_id,
                    theme_id=dest_theme.id,
                    set_id=new_set.id,
                    course_id=new_course.id,
                    card_kind=card.card_kind,
                    difficulty_tier=card.difficulty_tier,
                    front_markdown=card.front_markdown,
                    back_markdown=card.back_markdown,
                    source_anchor_code=card.source_anchor_code,
                    occlusion_figure_anchor_id=anchor_id_map.get(card.occlusion_figure_anchor_id or ""),
                    occlusion_masks_json=card.occlusion_masks_json,
                    stability=0.0,
                    difficulty=5.0,
                    due_at=utc_now(),
                    last_reviewed_at=None,
                    reps=0,
                    lapses=0,
                    fsrs_state="new",
                )
            )

    db.flush()
    return new_course


def share_or_move_course_to_family(
    db: Session,
    *,
    sender_user_id: str,
    course_id: str,
    mode: Literal["copy", "move"],
    recipient_user_ids: list[str],
    entire_family: bool,
    settings: FlashbackSettingsAdapter,
) -> dict[str, Any]:
    course = db.scalar(
        select(FbCourse).where(
            FbCourse.id == course_id,
            FbCourse.user_id == sender_user_id,
            FbCourse.deleted_at.is_(None),
        )
    )
    if course is None:
        raise HTTPException(404, "Cours introuvable.")

    src_theme = db.get(FbTheme, course.theme_id)
    src_subject = db.get(FbSubject, src_theme.subject_id) if src_theme is not None else None
    src_docs = list(
        db.scalars(select(FbCourseDocument).where(FbCourseDocument.course_id == course.id))
    )
    sids = {s for s in ({course.source_id} | {d.source_id for d in src_docs}) if s}
    _ensure_no_running_jobs_for_user_courses(db, sender_user_id, {course.id}, sids)

    recipients = _resolve_verified_family_recipients(
        db,
        sender_user_id=sender_user_id,
        mode=mode,
        recipient_user_ids=recipient_user_ids,
        entire_family=entire_family,
    )
    raw_vault = RawVault(settings.raw_vault_dir, max_upload_bytes=settings.max_upload_bytes)
    subj_name = src_subject.name if src_subject else "Cours partagés"
    thm_title = src_theme.title if src_theme else course.title

    created_ids: list[str] = []
    for rec in recipients:
        dest_theme = _resolve_or_create_theme(
            db,
            user_id=rec.id,
            theme_id=None,
            subject_name=subj_name,
            theme_title=thm_title,
        )
        cloned = _clone_course_into_recipient_theme(
            db,
            sender_id=sender_user_id,
            dest_id=rec.id,
            src_course=course,
            dest_theme=dest_theme,
            settings=settings,
            raw_vault=raw_vault,
        )
        created_ids.append(cloned.id)

    if mode == "move":
        db.delete(course)
        if src_theme is not None:
            src_theme.bundle_sha256 = None
        db.flush()

    return {
        "mode": mode,
        "recipient_count": len(recipients),
        "target_course_ids": created_ids,
    }


def share_or_move_theme_to_family(
    db: Session,
    *,
    sender_user_id: str,
    theme_id: str,
    mode: Literal["copy", "move"],
    recipient_user_ids: list[str],
    entire_family: bool,
    settings: FlashbackSettingsAdapter,
) -> dict[str, Any]:
    theme = db.scalar(
        select(FbTheme).where(
            FbTheme.id == theme_id,
            FbTheme.user_id == sender_user_id,
            FbTheme.deleted_at.is_(None),
        )
    )
    if theme is None:
        raise HTTPException(404, "Thème introuvable.")

    src_subject = db.get(FbSubject, theme.subject_id)
    theme_courses = list(
        db.scalars(
            select(FbCourse).where(
                FbCourse.theme_id == theme.id,
                FbCourse.user_id == sender_user_id,
                FbCourse.deleted_at.is_(None),
            )
        )
    )
    cids = {c.id for c in theme_courses}
    sids = {
        s.id
        for s in db.scalars(
            select(FbSourceDocument).where(
                FbSourceDocument.theme_id == theme.id,
                FbSourceDocument.user_id == sender_user_id,
            )
        )
    }
    _ensure_no_running_jobs_for_user_courses(db, sender_user_id, cids, sids)

    recipients = _resolve_verified_family_recipients(
        db,
        sender_user_id=sender_user_id,
        mode=mode,
        recipient_user_ids=recipient_user_ids,
        entire_family=entire_family,
    )
    raw_vault = RawVault(settings.raw_vault_dir, max_upload_bytes=settings.max_upload_bytes)
    subj_name = src_subject.name if src_subject else "Matière partagée"

    theme_only_cards = list(
        db.scalars(
            select(FbFlashcard).where(
                FbFlashcard.theme_id == theme.id,
                FbFlashcard.course_id.is_(None),
                FbFlashcard.user_id == sender_user_id,
                FbFlashcard.deleted_at.is_(None),
            )
        )
    )
    memos = list(
        db.scalars(
            select(FbMemoSheet).where(
                FbMemoSheet.theme_id == theme.id,
                FbMemoSheet.user_id == sender_user_id,
            )
        )
    )

    target_theme_ids: list[str] = []
    for rec in recipients:
        dest_theme = _resolve_or_create_theme(
            db,
            user_id=rec.id,
            theme_id=None,
            subject_name=subj_name,
            theme_title=theme.title,
        )
        dest_theme.course_mode = theme.course_mode
        dest_theme.native_language = theme.native_language
        dest_theme.target_language = theme.target_language
        target_theme_ids.append(dest_theme.id)

        for c in theme_courses:
            _clone_course_into_recipient_theme(
                db,
                sender_id=sender_user_id,
                dest_id=rec.id,
                src_course=c,
                dest_theme=dest_theme,
                settings=settings,
                raw_vault=raw_vault,
            )

        for memo in memos:
            db.add(
                FbMemoSheet(
                    user_id=rec.id,
                    theme_id=dest_theme.id,
                    title=memo.title,
                    course_mode=memo.course_mode,
                    content_markdown=memo.content_markdown,
                    highlights_json=list(memo.highlights_json or []),
                )
            )

        if theme_only_cards:
            tset = FbFlashcardSet(
                user_id=rec.id,
                theme_id=dest_theme.id,
                label=f"Partagé — {theme.title[:120]}",
                difficulty_tier="medium",
            )
            db.add(tset)
            db.flush()
            for card in theme_only_cards:
                db.add(
                    FbFlashcard(
                        user_id=rec.id,
                        theme_id=dest_theme.id,
                        set_id=tset.id,
                        course_id=None,
                        card_kind=card.card_kind,
                        difficulty_tier=card.difficulty_tier,
                        front_markdown=card.front_markdown,
                        back_markdown=card.back_markdown,
                        stability=0.0,
                        difficulty=5.0,
                        due_at=utc_now(),
                        last_reviewed_at=None,
                        reps=0,
                        lapses=0,
                        fsrs_state="new",
                    )
                )

    if mode == "move":
        db.delete(theme)
        db.flush()

    return {
        "mode": mode,
        "recipient_count": len(recipients),
        "target_theme_ids": target_theme_ids,
    }


# ---------------------------------------------------------------------------
# PONT 3 — Deuxième Cerveau (Brain) <-> Cours / Fiche Mémo
# ---------------------------------------------------------------------------

_BRAIN_YT_ID_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")


def _normalize_course_markdown_for_brain(raw_md: str) -> str:
    """Convertit les directives Flashback (`:::exercise`/`:::solution`) et répare les tableaux pour BrainEditor."""
    text = (raw_md or "").replace("\r\n", "\n").strip()
    if not text:
        return ""

    # 1. Convertir les blocs `:::exercise` ... `:::solution` ... `:::` en Markdown natif lisible
    lines = text.splitlines()
    out_lines: list[str] = []
    in_exercise = False
    in_solution = False
    for raw_line in lines:
        stripped = raw_line.strip()
        if stripped == ":::exercise":
            in_exercise = True
            in_solution = False
            out_lines.extend(["", "#### Exercice d'application", ""])
            continue
        if stripped == ":::solution" and in_exercise:
            in_solution = True
            out_lines.extend(["", "> **Corrigé :**"])
            continue
        if stripped == ":::" and in_exercise:
            in_exercise = False
            in_solution = False
            out_lines.append("")
            continue
        if in_solution:
            out_lines.append(f"> {raw_line}" if stripped else ">")
        else:
            out_lines.append(raw_line)

    # 2. Supprimer les lignes vides accidentelles au milieu d'un tableau Markdown (ex. entre en-tête et `|:---|`)
    compact_lines: list[str] = []
    total = len(out_lines)
    for idx, ln in enumerate(out_lines):
        if not ln.strip():
            prev_is_table = bool(compact_lines) and compact_lines[-1].strip().startswith("|") and compact_lines[-1].count("|") >= 2
            if prev_is_table:
                look = idx + 1
                while look < total and not out_lines[look].strip():
                    look += 1
                if look < total and out_lines[look].strip().startswith("|") and out_lines[look].count("|") >= 2:
                    continue
        compact_lines.append(ln)

    return "\n".join(compact_lines).strip()


def _format_course_videos_markdown_for_brain(videos: list[dict[str, Any]]) -> tuple[str, list[dict[str, Any]]]:
    """Formate les vidéos YouTube vérifiées en Markdown riche + pièces jointes natives Deuxième Cerveau."""
    md_parts: list[str] = []
    attachments: list[dict[str, Any]] = []
    for raw in videos:
        if not isinstance(raw, dict):
            continue
        vid = str(raw.get("video_id") or "").strip()
        if not _BRAIN_YT_ID_RE.fullmatch(vid):
            continue
        vtitle = str(raw.get("title") or "Vidéo explicative YouTube").strip()[:200]
        author = str(raw.get("author") or "").strip()[:120]
        duration = str(raw.get("duration") or "").strip()[:24]
        point_covered = str(raw.get("point_covered") or "").strip()[:160]
        summary = str(raw.get("summary") or "").strip()[:600]
        watch_url = f"https://www.youtube.com/watch?v={vid}"

        meta_bits = [b for b in (author, duration) if b]
        block_lines = [f"### ▶ Vidéo explicative : [{vtitle}]({watch_url})"]
        if meta_bits or point_covered:
            header_meta = " · ".join(meta_bits)
            if point_covered:
                header_meta = f"{header_meta} · **Point illustré :** {point_covered}" if header_meta else f"**Point illustré :** {point_covered}"
            block_lines.append(f"> {header_meta}")
        if summary:
            block_lines.append(summary)

        raw_moments = raw.get("key_moments")
        if isinstance(raw_moments, list) and raw_moments:
            moment_lines: list[str] = []
            for m in raw_moments[:4]:
                if not isinstance(m, dict):
                    continue
                try:
                    m_sec = max(0, int(m.get("seconds") or 0))
                except (TypeError, ValueError):
                    continue
                m_ts = str(m.get("timestamp") or f"{m_sec // 60:02d}:{m_sec % 60:02d}")[:12]
                m_lbl = str(m.get("label") or "").strip()[:100]
                if not m_lbl:
                    continue
                m_url = f"https://www.youtube.com/watch?v={vid}&t={m_sec}s"
                moment_lines.append(f"- [{m_ts}]({m_url}) — {m_lbl}")
            if moment_lines:
                block_lines.append("\n".join(moment_lines))

        md_parts.append("\n\n".join(block_lines))
        attachments.append(
            {
                "filename": vtitle,
                "asset_path": "",
                "asset_url": watch_url,
                "mime": "video/youtube",
                "video_id": vid,
                "extraction_method": "youtube_transcript",
                "status": "ready",
                "summary_1l": (summary or point_covered)[:180],
            }
        )

    return "\n\n".join(md_parts), attachments


def _build_brain_export_from_course(
    db: Session,
    *,
    course: FbCourse,
    user_id: str,
) -> tuple[str, dict[str, Any]]:
    """Construit le Markdown structuré + frontmatter enrichi (vidéos YouTube attachées) pour le Deuxième Cerveau."""
    docs = (
        db.execute(
            select(FbCourseDocument)
            .where(FbCourseDocument.course_id == course.id, FbCourseDocument.user_id == user_id)
            .order_by(FbCourseDocument.position.asc())
        )
        .scalars()
        .all()
    )

    if not docs:
        return _normalize_course_markdown_for_brain(course.ocr_markdown or ""), {
            "source_type": "flashback_course",
            "flashback_course_id": course.id,
        }

    sections: list[str] = []
    all_attachments: list[dict[str, Any]] = []
    seen_vids: set[str] = set()

    for idx, doc in enumerate(docs, start=1):
        meta = dict(doc.section_meta_json or {})
        objective = str(meta.get("objective") or "").strip()
        clean_md = _normalize_course_markdown_for_brain(doc.markdown_content or "")
        raw_videos = meta.get("videos") if isinstance(meta.get("videos"), list) else []
        videos_md, doc_attachments = _format_course_videos_markdown_for_brain(raw_videos)
        for att in doc_attachments:
            vid = str(att.get("video_id") or "")
            if vid and vid not in seen_vids:
                seen_vids.add(vid)
                all_attachments.append(att)

        part_blocks: list[str] = []
        if len(docs) > 1:
            heading = f"## {idx}. {doc.title}"
            if not (clean_md.startswith(f"## {doc.title}") or clean_md.startswith(f"# {doc.title}")):
                part_blocks.append(heading)
        if objective:
            part_blocks.append(f"> **Cap de la partie :** {objective}")
        if clean_md:
            part_blocks.append(clean_md)
        if videos_md:
            part_blocks.append(videos_md)
        if part_blocks:
            sections.append("\n\n".join(part_blocks))

    extra_fm: dict[str, Any] = {
        "source_type": "flashback_course",
        "flashback_course_id": course.id,
    }
    if all_attachments:
        extra_fm["attachments"] = all_attachments
        first_vid = str(all_attachments[0].get("video_id") or "")
        if _BRAIN_YT_ID_RE.fullmatch(first_vid):
            extra_fm["cover_url"] = f"https://i.ytimg.com/vi/{first_vid}/hqdefault.jpg"

    return "\n\n---\n\n".join(sections).strip() or _normalize_course_markdown_for_brain(course.ocr_markdown or ""), extra_fm


def export_flashback_to_brain(
    db: Session,
    *,
    user_id: str,
    entity_kind: Literal["course", "memo_sheet"],
    entity_id: str,
    folder: str,
    settings: FlashbackSettingsAdapter,
) -> dict[str, str]:
    tags = ["flashback", "cours"]
    extra_frontmatter: dict[str, Any] = {}
    if entity_kind == "course":
        course = db.scalar(
            select(FbCourse).where(
                FbCourse.id == entity_id,
                FbCourse.user_id == user_id,
                FbCourse.deleted_at.is_(None),
            )
        )
        if course is None:
            raise HTTPException(404, "Cours introuvable.")
        thm = db.get(FbTheme, course.theme_id)
        if thm is not None:
            tags.append(re.sub(r"[^a-zA-Z0-9À-ÿ_-]", "-", thm.title.lower()).strip("-")[:36])
        title = course.title
        body, extra_frontmatter = _build_brain_export_from_course(db, course=course, user_id=user_id)
        if extra_frontmatter.get("attachments"):
            tags.append("youtube")
    else:
        memo = db.scalar(
            select(FbMemoSheet).where(
                FbMemoSheet.id == entity_id,
                FbMemoSheet.user_id == user_id,
            )
        )
        if memo is None:
            raise HTTPException(404, "Fiche Mémo introuvable.")
        tags.append("fiche-memo")
        title = memo.title
        body = memo.content_markdown

    brain_dir = settings.clair_settings.resolved_brain_data_dir
    vault_root = get_user_vault_root(brain_dir, user_id)
    vault_root.mkdir(parents=True, exist_ok=True)
    clean_folder = (folder or "cours-flashback").strip().strip("/") or "cours-flashback"

    try:
        rel_path = ensure_unique_rel_path(vault_root, clean_folder, title)
        note_id, raw_content = build_new_note_content(
            title=title,
            body=body,
            status="sprout",
            note_type="note",
            tags=[t for t in tags if t],
            extra_frontmatter=extra_frontmatter or None,
        )
        _, abs_target = resolve_vault_file(vault_root, rel_path, require_ext=".md")
        abs_target.parent.mkdir(parents=True, exist_ok=True)
        write_text_atomic(abs_target, raw_content)
        parsed = parse_note_content(rel_path, raw_content)
        upsert_indexed_note(brain_dir, user_id, parsed, abs_target.stat().st_mtime)
        commit_vault_changes(vault_root, f"Export Flashback : {title[:80]}")
    except VaultPathError as exc:
        raise HTTPException(400, str(exc)) from exc

    return {"note_id": note_id, "rel_path": rel_path, "title": title}


def import_brain_note_to_flashback(
    db: Session,
    *,
    user_id: str,
    note_rel_path: str,
    theme_id: str | None = None,
    target_course_id: str | None = None,
    subject_name: str = "",
    theme_title: str = "",
    settings: FlashbackSettingsAdapter,
) -> FbCourse:
    brain_dir = settings.clair_settings.resolved_brain_data_dir
    vault_root = get_user_vault_root(brain_dir, user_id)
    try:
        normalized_rel, abs_note = resolve_vault_file(vault_root, note_rel_path, require_ext=".md")
    except VaultPathError as exc:
        raise HTTPException(400, str(exc)) from exc
    if not abs_note.is_file() or abs_note.is_symlink():
        raise HTTPException(404, "Note du Deuxième Cerveau introuvable.")

    raw_text = abs_note.read_text(encoding="utf-8", errors="replace")
    parsed = parse_note_content(normalized_rel, raw_text)
    inferred_subj = subject_name.strip() or (parsed.folder.split("/")[0] if parsed.folder else "") or "Deuxième Cerveau"
    inferred_theme = theme_title.strip() or inferred_subj
    theme = _resolve_or_create_theme(
        db,
        user_id=user_id,
        theme_id=theme_id,
        subject_name=inferred_subj,
        theme_title=inferred_theme,
    )
    raw_vault = RawVault(settings.raw_vault_dir, max_upload_bytes=settings.max_upload_bytes)
    return _create_or_append_markdown_course(
        db,
        user_id=user_id,
        theme=theme,
        target_course_id=target_course_id,
        title=parsed.title or abs_note.stem,
        markdown_body=parsed.body or raw_text,
        source_kind=SourceKind.BRAIN_NOTE.value,
        original_filename=abs_note.name,
        raw_vault=raw_vault,
        change_reason="bridge_from_brain",
    )


def list_user_brain_notes_preview(settings: FlashbackSettingsAdapter, user_id: str, limit: int = 100) -> list[dict[str, str]]:
    brain_dir = settings.clair_settings.resolved_brain_data_dir
    try:
        vault_root = get_user_vault_root(brain_dir, user_id)
    except VaultPathError:
        return []
    files = iter_vault_markdown_files(vault_root)
    items: list[dict[str, str]] = []
    for rel, path in files[:limit]:
        try:
            head = path.read_text(encoding="utf-8", errors="replace")[:2000]
            parsed = parse_note_content(rel, head)
            title = parsed.title or path.stem
        except Exception:
            title = path.stem
        items.append({"rel_path": rel, "title": title})
    return items


# ---------------------------------------------------------------------------
# PONT 4 — Documents Illustrés (`VisualDocument`) -> Cours (0 crédit OCR)
# ---------------------------------------------------------------------------

_VDOC_ASSET_RE = re.compile(r"/api/docs/([A-Za-z0-9_-]+)/([A-Za-z0-9._-]+\.(?:webp|png|jpg|jpeg))")


def import_visual_document_to_flashback(
    db: Session,
    *,
    user_id: str,
    visual_doc_id: str,
    theme_id: str | None = None,
    target_course_id: str | None = None,
    subject_name: str = "",
    theme_title: str = "",
    settings: FlashbackSettingsAdapter,
) -> FbCourse:
    safe_uid = validate_safe_user_id(user_id)
    vdoc = db.scalar(
        select(VisualDocument).where(
            VisualDocument.id == visual_doc_id,
            VisualDocument.user_id == safe_uid,
        )
    )
    if vdoc is None:
        raise HTTPException(404, "Document Illustré introuvable.")
    if vdoc.ingest_status != "ready":
        raise HTTPException(409, "Ce Document Illustré est encore en cours d'ingestion.")
    if not (vdoc.compiled_markdown or "").strip():
        raise HTTPException(422, "Ce Document Illustré ne contient aucun texte Markdown compilé.")

    inferred_subj = subject_name.strip() or (vdoc.doc_category or "Documents Illustrés").replace("_", " ").title()
    inferred_theme = theme_title.strip() or vdoc.title
    theme = _resolve_or_create_theme(
        db,
        user_id=safe_uid,
        theme_id=theme_id,
        subject_name=inferred_subj,
        theme_title=inferred_theme,
    )

    vdoc_dir = get_visual_doc_dir(settings.app_data_dir, vdoc.id)
    rewritten_md = vdoc.compiled_markdown
    pending_fig_anchors: list[tuple[str, str, str]] = []  # (old_url, asset_name, rel_derived)

    seen_assets: set[str] = set()
    for match in _VDOC_ASSET_RE.finditer(vdoc.compiled_markdown):
        slug_in_url, asset_name = match.group(1), match.group(2)
        if slug_in_url != vdoc.slug or asset_name in seen_assets:
            continue
        seen_assets.add(asset_name)
        src_asset = (vdoc_dir / asset_name).resolve()
        if not src_asset.is_relative_to(vdoc_dir.resolve()) or not src_asset.is_file() or src_asset.is_symlink():
            continue
        derived_rel = write_derived_user_file(
            settings.derived_storage_dir,
            user_id=safe_uid,
            sub_dir="figures",
            filename=f"vdoc-{vdoc.id[:8]}-{asset_name}",
            content=src_asset.read_bytes(),
        )
        pending_fig_anchors.append((match.group(0), asset_name, derived_rel))

    raw_vault = RawVault(settings.raw_vault_dir, max_upload_bytes=settings.max_upload_bytes)
    course = _create_or_append_markdown_course(
        db,
        user_id=safe_uid,
        theme=theme,
        target_course_id=target_course_id,
        title=vdoc.title,
        markdown_body=rewritten_md,
        source_kind=SourceKind.VISUAL_DOC.value,
        original_filename=f"{vdoc.slug}.md",
        raw_vault=raw_vault,
        change_reason="bridge_from_visual_doc",
    )

    if pending_fig_anchors:
        used_codes = set(
            db.scalars(select(FbCitationAnchor.anchor_code).where(FbCitationAnchor.theme_id == theme.id))
        )
        url_replacements: list[tuple[str, str]] = []
        for idx, (old_url, asset_name, derived_rel) in enumerate(pending_fig_anchors, start=1):
            base_code = f"VD{course.id[:4].upper()}-F{idx:02d}"
            code = base_code if base_code not in used_codes else f"{base_code}-{idx}"
            used_codes.add(code)
            fig_anc = FbCitationAnchor(
                user_id=safe_uid,
                theme_id=theme.id,
                course_id=course.id,
                source_id=course.source_id,
                anchor_code=code,
                locator_kind=AnchorLocatorKind.FIGURE.value,
                verbatim_excerpt=f"Figure importée depuis {vdoc.title} ({asset_name})",
                figure_storage_path=derived_rel,
            )
            db.add(fig_anc)
            db.flush()
            url_replacements.append((old_url, f"/api/flashback/ingestion/figures/{fig_anc.id}"))

        updated_md = course.ocr_markdown
        for old_u, new_u in url_replacements:
            updated_md = updated_md.replace(old_u, new_u)
        course.ocr_markdown = updated_md
        course.styled_html = compile_lossless_editorial_html(title=course.title, ocr_markdown=updated_md)
        for cdoc in db.scalars(select(FbCourseDocument).where(FbCourseDocument.course_id == course.id)):
            dmd = cdoc.markdown_content
            for old_u, new_u in url_replacements:
                dmd = dmd.replace(old_u, new_u)
            cdoc.markdown_content = dmd
        db.flush()

    return course
