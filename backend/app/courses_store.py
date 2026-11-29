"""Couche de persistance du Studio Unifié « Cours & Révision » (ADR-0013).

Gère :
- Stockage binaire anti-perte en BDD (`CourseDocumentBlob`) avec déduplication SHA-256
- CRUD Cours, blocs modulaires ordonnables, documents intégrés et commentaires
- Corbeille réversible (soft-delete / restauration)
- Migration automatique sans perte des anciens `LearnReport`
- Algorithme de répétition espacée SM-2 (`CourseSrsCard`)
"""

from __future__ import annotations

import hashlib
from datetime import datetime, timedelta, timezone
from typing import Any
from uuid import uuid4

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .models import (
    Course,
    CourseArtifact,
    CourseDocument,
    CourseDocumentBlob,
    CourseSrsCard,
    CourseTutorThread,
    LearnReport,
    now,
)


def compute_sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def strip_nul_text(val: str | None) -> str:
    """Supprime les octets NUL (0x00) interdits par PostgreSQL dans les colonnes TEXT/VARCHAR."""
    if not val:
        return ""
    return str(val).replace("\x00", "")


def strip_nul_json(obj: Any) -> Any:
    """Purge récursivement les octets NUL (0x00) de toute structure JSON (dict, list, str)."""
    if isinstance(obj, str):
        return obj.replace("\x00", "")
    if isinstance(obj, list):
        return [strip_nul_json(item) for item in obj]
    if isinstance(obj, tuple):
        return [strip_nul_json(item) for item in obj]
    if isinstance(obj, dict):
        return {strip_nul_text(str(k)): strip_nul_json(v) for k, v in obj.items()}
    return obj


def upsert_document_blob(db: Session, content_bytes: bytes, mime_type: str = "application/octet-stream") -> CourseDocumentBlob:
    """Stocke un binaire en BDD avec déduplication SHA-256 (zéro perte sur dump SQL)."""
    digest = compute_sha256(content_bytes)
    existing = db.get(CourseDocumentBlob, digest)
    if existing is not None:
        return existing
    blob = CourseDocumentBlob(
        sha256=digest,
        content_bytes=content_bytes,
        size_bytes=len(content_bytes),
        mime_type=(strip_nul_text(mime_type) or "application/octet-stream")[:120],
    )
    db.add(blob)
    db.flush()
    return blob


def make_block(
    block_type: str,
    *,
    title: str = "",
    content_markdown: str = "",
    document_id: str | None = None,
    comments: list[dict[str, Any]] | None = None,
    block_id: str | None = None,
) -> dict[str, Any]:
    return {
        "id": block_id or str(uuid4()),
        "type": block_type if block_type in {"section", "document", "note"} else "section",
        "title": strip_nul_text(title),
        "content_markdown": strip_nul_text(content_markdown),
        "document_id": document_id,
        "comments": strip_nul_json(list(comments or [])),
        "collapsed": False,
        "updated_at": now().isoformat(),
    }


def make_comment(text: str, *, author: str = "Moi", page: int | None = None) -> dict[str, Any]:
    return {
        "id": str(uuid4()),
        "author": strip_nul_text(author)[:60] or "Moi",
        "text": strip_nul_text(text).strip(),
        "page": page,
        "created_at": now().isoformat(),
    }


def attach_document_to_course(
    db: Session,
    *,
    course: Course,
    user_id: str,
    filename: str,
    mime_type: str,
    content_bytes: bytes,
    ocr_engine: str = "auto",
    ocr_text: str = "",
    ocr_pages: list[dict[str, Any]] | None = None,
    description_markdown: str = "",
    insert_block: bool = True,
) -> CourseDocument:
    """Enregistre le binaire en BDD, crée le `CourseDocument` et ajoute optionnellement un bloc lisible dans le cahier."""
    blob = upsert_document_blob(db, content_bytes, mime_type=mime_type)
    current_max = (
        db.scalar(
            select(func.coalesce(func.max(CourseDocument.position), -1)).where(
                CourseDocument.course_id == course.id,
                CourseDocument.user_id == user_id,
            )
        )
        or -1
    )
    clean_filename = (strip_nul_text(filename) or "document")[:255]
    clean_mime = (strip_nul_text(mime_type) or "application/octet-stream")[:120]
    clean_engine = (strip_nul_text(ocr_engine) or "auto")[:60]
    clean_ocr_text = strip_nul_text(ocr_text)
    clean_ocr_pages = strip_nul_json(list(ocr_pages or []))
    clean_desc = strip_nul_text(description_markdown)

    doc = CourseDocument(
        course_id=course.id,
        user_id=user_id,
        blob_sha256=blob.sha256,
        filename=clean_filename,
        mime_type=clean_mime,
        size_bytes=len(content_bytes),
        ocr_engine=clean_engine,
        ocr_text=clean_ocr_text,
        ocr_pages_json=clean_ocr_pages,
        description_markdown=clean_desc,
        comments_json=[],
        position=int(current_max) + 1,
    )
    db.add(doc)
    db.flush()

    if insert_block:
        blocks = strip_nul_json(list(course.blocks_json or []))
        blocks.append(
            make_block(
                "document",
                title=doc.filename,
                content_markdown=clean_desc,
                document_id=doc.id,
            )
        )
        course.blocks_json = blocks
        course.updated_at = now()
        db.flush()
    return doc


def compile_course_full_markdown(course: Course, documents: list[CourseDocument] | None = None) -> str:
    """Assemble le contenu textuel complet d'un cours (blocs + OCR + commentaires) pour les LLM et exports."""
    parts: list[str] = [f"# {course.title}"]
    meta: list[str] = []
    if course.theme:
        meta.append(f"Thème : {course.theme}")
    if course.class_level:
        meta.append(f"Classe/Niveau : {course.class_level}")
    if meta:
        parts.append(" · ".join(meta))
    if course.description:
        parts.append(course.description)

    docs_by_id = {d.id: d for d in (documents if documents is not None else course.documents) if not d.is_deleted}

    for blk in course.blocks_json or []:
        btype = blk.get("type", "section")
        btitle = (blk.get("title") or "").strip()
        bmd = (blk.get("content_markdown") or "").strip()
        if btype == "document":
            doc_id = blk.get("document_id")
            doc = docs_by_id.get(doc_id) if doc_id else None
            if doc:
                parts.append(f"\n## Document intégré : {doc.filename}")
                if doc.description_markdown:
                    parts.append(doc.description_markdown.strip())
                if doc.ocr_text:
                    parts.append(doc.ocr_text.strip())
                for c in doc.comments_json or []:
                    if c.get("text"):
                        parts.append(f"> Note sur document : {c['text']}")
        else:
            if btitle:
                prefix = "### Note personnelle : " if btype == "note" else "## "
                parts.append(f"\n{prefix}{btitle}")
            if bmd:
                parts.append(bmd)
        for c in blk.get("comments") or []:
            if c.get("text"):
                parts.append(f"> Commentaire : {c['text']}")

    return "\n\n".join(p for p in parts if p).strip()


def sync_legacy_learn_reports_for_user(db: Session, user_id: str) -> int:
    """Migre automatiquement et de manière idempotente tous les anciens `LearnReport` vers `Course`."""
    legacy_reports = db.scalars(
        select(LearnReport)
        .where(LearnReport.user_id == user_id)
        .order_by(LearnReport.created_at.asc())
    ).all()
    if not legacy_reports:
        return 0

    existing_legacy_ids = set(
        db.scalars(
            select(Course.legacy_learn_report_id).where(
                Course.user_id == user_id,
                Course.legacy_learn_report_id.is_not(None),
            )
        ).all()
    )

    migrated = 0
    for report in legacy_reports:
        if report.id in existing_legacy_ids:
            continue
        blocks = [
            make_block(
                "section",
                title=report.title or "Cours migré",
                content_markdown=report.markdown_content or "",
            )
        ]
        course = Course(
            user_id=user_id,
            title=(report.title or report.topic or "Cours importé")[:255],
            theme="Autre",
            subthemes_json=[],
            class_level="",
            description=(report.topic or "")[:400],
            blocks_json=blocks,
            source_kind="legacy_learn",
            legacy_learn_report_id=report.id,
            created_at=report.created_at or now(),
            updated_at=report.created_at or now(),
        )
        db.add(course)
        migrated += 1

    if migrated:
        db.commit()
    return migrated


def soft_delete_course(db: Session, course: Course) -> None:
    course.is_deleted = True
    course.deleted_at = now()
    course.updated_at = now()
    db.flush()


def restore_course(db: Session, course: Course) -> None:
    course.is_deleted = False
    course.deleted_at = None
    course.updated_at = now()
    db.flush()


def soft_delete_document(db: Session, course: Course, doc: CourseDocument) -> None:
    doc.is_deleted = True
    doc.deleted_at = now()
    course.blocks_json = [
        b for b in (course.blocks_json or []) if b.get("document_id") != doc.id
    ]
    course.updated_at = now()
    db.flush()


def restore_document(db: Session, course: Course, doc: CourseDocument) -> None:
    doc.is_deleted = False
    doc.deleted_at = None
    blocks = list(course.blocks_json or [])
    if not any(b.get("document_id") == doc.id for b in blocks):
        blocks.append(
            make_block(
                "document",
                title=doc.filename,
                content_markdown=doc.description_markdown or "",
                document_id=doc.id,
            )
        )
        course.blocks_json = blocks
    course.updated_at = now()
    db.flush()


def apply_sm2_review(card: CourseSrsCard, quality: int, reviewed_at: datetime | None = None) -> CourseSrsCard:
    """Applique l'algorithme SuperMemo SM-2 (`quality` de 0 à 5) à une carte de révision."""
    q = max(0, min(5, int(quality)))
    ts = reviewed_at or datetime.now(timezone.utc)

    if q < 3:
        card.repetitions = 0
        card.interval_days = 1
    else:
        if card.repetitions == 0:
            card.interval_days = 1
        elif card.repetitions == 1:
            card.interval_days = 6
        else:
            card.interval_days = max(1, round(card.interval_days * card.ease_factor))
        card.repetitions += 1

    ef = card.ease_factor + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02))
    card.ease_factor = round(max(1.3, ef), 4)
    card.last_reviewed_at = ts
    card.next_review_at = ts + timedelta(days=card.interval_days)
    return card


def enqueue_srs_cards(
    db: Session,
    *,
    course_id: str,
    user_id: str,
    cards: list[tuple[str, str]],
    source_kind: str = "flashcard",
) -> list[CourseSrsCard]:
    """Ajoute des cartes SRS en évitant les doublons exacts sur `front` dans le même cours."""
    existing_fronts = {
        (f or "").strip().lower()
        for f in db.scalars(
            select(CourseSrsCard.front).where(
                CourseSrsCard.course_id == course_id,
                CourseSrsCard.user_id == user_id,
            )
        ).all()
    }
    created: list[CourseSrsCard] = []
    for front, back in cards:
        f_clean = strip_nul_text(front).strip()
        b_clean = strip_nul_text(back).strip()
        if not f_clean or not b_clean:
            continue
        key = f_clean.lower()
        if key in existing_fronts:
            continue
        existing_fronts.add(key)
        c = CourseSrsCard(
            course_id=course_id,
            user_id=user_id,
            front=f_clean,
            back=b_clean,
            source_kind=strip_nul_text(source_kind)[:40],
        )
        db.add(c)
        created.append(c)
    if created:
        db.flush()
    return created


def serialize_course_summary(course: Course, *, docs_count: int = 0, due_srs_count: int = 0) -> dict[str, Any]:
    return {
        "id": course.id,
        "title": course.title,
        "theme": course.theme,
        "subthemes": list(course.subthemes_json or []),
        "class_level": course.class_level or "",
        "description": course.description or "",
        "source_kind": course.source_kind,
        "vertex_model_override": course.vertex_model_override or "",
        "auto_model_last": course.auto_model_last or "",
        "blocks_count": len(course.blocks_json or []),
        "docs_count": docs_count,
        "due_srs_count": due_srs_count,
        "is_deleted": bool(course.is_deleted),
        "deleted_at": course.deleted_at.isoformat() if course.deleted_at else None,
        "created_at": course.created_at.isoformat() if course.created_at else now().isoformat(),
        "updated_at": course.updated_at.isoformat() if course.updated_at else now().isoformat(),
    }


def serialize_document(doc: CourseDocument) -> dict[str, Any]:
    return {
        "id": doc.id,
        "course_id": doc.course_id,
        "blob_sha256": doc.blob_sha256,
        "filename": doc.filename,
        "mime_type": doc.mime_type,
        "size_bytes": doc.size_bytes,
        "ocr_engine": doc.ocr_engine,
        "ocr_text": doc.ocr_text,
        "ocr_pages": list(doc.ocr_pages_json or []),
        "description_markdown": doc.description_markdown,
        "comments": list(doc.comments_json or []),
        "position": doc.position,
        "is_deleted": bool(doc.is_deleted),
        "deleted_at": doc.deleted_at.isoformat() if doc.deleted_at else None,
        "created_at": doc.created_at.isoformat() if doc.created_at else now().isoformat(),
        "raw_url": f"/api/courses/{doc.course_id}/documents/{doc.id}/raw",
    }


def serialize_artifact(art: CourseArtifact) -> dict[str, Any]:
    return {
        "id": art.id,
        "course_id": art.course_id,
        "kind": art.kind,
        "title": art.title,
        "config": dict(art.config_json or {}),
        "payload": dict(art.payload_json or {}),
        "score_pct": art.score_pct,
        "model_used": art.model_used or "",
        "created_at": art.created_at.isoformat() if art.created_at else now().isoformat(),
        "updated_at": art.updated_at.isoformat() if art.updated_at else now().isoformat(),
    }


def serialize_tutor_thread(thread: CourseTutorThread) -> dict[str, Any]:
    return {
        "id": thread.id,
        "course_id": thread.course_id,
        "persona": thread.persona,
        "messages": list(thread.messages_json or []),
        "model_used": thread.model_used or "",
        "created_at": thread.created_at.isoformat() if thread.created_at else now().isoformat(),
        "updated_at": thread.updated_at.isoformat() if thread.updated_at else now().isoformat(),
    }


def serialize_srs_card(card: CourseSrsCard, course_title: str = "") -> dict[str, Any]:
    return {
        "id": card.id,
        "course_id": card.course_id,
        "course_title": course_title,
        "front": card.front,
        "back": card.back,
        "source_kind": card.source_kind,
        "ease_factor": card.ease_factor,
        "interval_days": card.interval_days,
        "repetitions": card.repetitions,
        "next_review_at": card.next_review_at.isoformat() if card.next_review_at else now().isoformat(),
        "last_reviewed_at": card.last_reviewed_at.isoformat() if card.last_reviewed_at else None,
    }
