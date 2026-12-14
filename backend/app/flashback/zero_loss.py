from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.flashback.dual_theme_linker import attach_course_to_themes, ensure_course_dual_themes_local
from app.flashback.editorial_prestige import (
    PrestigeCourseMeta,
    PrestigeDocumentBlock,
    compile_prestige_course_html,
)
from app.flashback.html_sanitizer import sanitize_styled_course_html
from app.flashback.models import (
    Course,
    CourseDocument,
    CourseDocumentKind,
    CourseMode,
    CourseRevision,
    SourceDocument,
    Subject,
    SyncOperation,
    Theme,
    utc_now,
)

SyncEntityType = Literal["subject", "theme", "course"]
SyncOperationKind = Literal["upsert", "soft_delete", "restore"]


class SyncMutationItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    client_op_id: str = Field(..., min_length=4, max_length=64)
    entity_type: SyncEntityType
    operation_kind: SyncOperationKind
    entity_id: str = Field(..., min_length=4, max_length=36)
    payload: dict[str, Any] = Field(default_factory=dict)


class SyncBatchRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    operations: list[SyncMutationItem] = Field(..., min_length=1, max_length=100)


class SubjectUpsertPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(..., min_length=1, max_length=160)
    color_token: str = Field(default="cobalt", min_length=2, max_length=32)
    icon_name: str = Field(default="book-open", min_length=2, max_length=48)
    is_locked_by_user: bool = False


class ThemeUpsertPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    subject_id: str = Field(..., min_length=4, max_length=36)
    parent_theme_id: str | None = Field(default=None, max_length=36)
    title: str = Field(..., min_length=1, max_length=200)
    course_mode: CourseMode = CourseMode.STANDARD
    native_language: str = Field(default="fr", min_length=2, max_length=16)
    target_language: str | None = Field(default=None, max_length=16)
    is_locked_by_user: bool = False

    @model_validator(mode="after")
    def _check_language_pair(self) -> ThemeUpsertPayload:
        if self.course_mode == CourseMode.LANGUAGE and (
            not self.target_language or len(self.target_language.strip()) < 2
        ):
            raise ValueError("Un thème de langue requiert obligatoirement 'target_language'.")
        return self


class CourseUpsertPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    theme_id: str = Field(..., min_length=4, max_length=36)
    theme_ids: list[str] | None = Field(default=None, max_length=6)
    source_id: str | None = Field(default=None, max_length=36)
    title: str = Field(..., min_length=1, max_length=240)
    course_mode: CourseMode = CourseMode.STANDARD
    native_language: str = Field(default="fr", min_length=2, max_length=16)
    target_language: str | None = Field(default=None, max_length=16)
    ocr_markdown: str = Field(default="", max_length=4_000_000)
    styled_html: str = Field(default="", max_length=6_000_000)
    change_reason: str = Field(default="user_edit", max_length=64)

    @model_validator(mode="after")
    def _check_language_pair(self) -> CourseUpsertPayload:
        if self.course_mode == CourseMode.LANGUAGE and (
            not self.target_language or len(self.target_language.strip()) < 2
        ):
            raise ValueError("Un cours de langue requiert obligatoirement 'target_language'.")
        return self


class DomainOwnershipError(Exception):
    """Tentative d'accès ou de rattachement à une ressource absente ou appartenant à autrui."""


def estimate_token_count(markdown_text: str) -> int:
    if not markdown_text:
        return 0
    return max(1, (len(markdown_text) + 3) // 4)


def _next_revision_number(db: Session, course_id: str) -> int:
    current_max = db.execute(
        select(func.max(CourseRevision.revision_number)).where(
            CourseRevision.course_id == course_id
        )
    ).scalar_one()
    return (int(current_max) if current_max is not None else 0) + 1


def _invalidate_theme_bundle(db: Session, *, user_id: str, theme_id: str) -> Theme:
    theme = db.execute(
        select(Theme).where(Theme.id == theme_id, Theme.user_id == user_id)
    ).scalar_one_or_none()
    if theme is None:
        raise DomainOwnershipError("Thème parent introuvable ou non autorisé.")
    theme.bundle_sha256 = None
    theme.updated_at = utc_now()
    return theme


def _apply_subject_mutation(
    db: Session,
    *,
    user_id: str,
    item: SyncMutationItem,
) -> dict[str, Any]:
    existing = db.execute(
        select(Subject).where(Subject.id == item.entity_id, Subject.user_id == user_id)
    ).scalar_one_or_none()

    if item.operation_kind in {"soft_delete", "restore"}:
        if existing is None:
            raise DomainOwnershipError("Matière introuvable ou non autorisée.")
        now = utc_now()
        is_delete = item.operation_kind == "soft_delete"
        existing.deleted_at = now if is_delete else None
        existing.updated_at = now

        child_themes = (
            db.execute(
                select(Theme).where(
                    Theme.subject_id == existing.id,
                    Theme.user_id == user_id,
                )
            )
            .scalars()
            .all()
        )
        theme_ids = [t.id for t in child_themes]
        for th in child_themes:
            if is_delete and th.deleted_at is None:
                th.deleted_at = now
                th.bundle_sha256 = None
                th.updated_at = now
            elif not is_delete:
                th.deleted_at = None
                th.updated_at = now

        if theme_ids:
            child_courses = (
                db.execute(
                    select(Course).where(
                        Course.theme_id.in_(theme_ids),
                        Course.user_id == user_id,
                    )
                )
                .scalars()
                .all()
            )
            for c in child_courses:
                if is_delete and c.deleted_at is None:
                    c.deleted_at = now
                    c.updated_at = now
                elif not is_delete:
                    c.deleted_at = None
                    c.updated_at = now

        db.flush()
        return {
            "entity_id": existing.id,
            "deleted_at": _iso_or_none(existing.deleted_at),
            "affected_themes": len(theme_ids),
        }

    data = SubjectUpsertPayload.model_validate(item.payload)
    if existing is None:
        if db.get(Subject, item.entity_id) is not None:
            raise DomainOwnershipError("Identifiant de matière déjà attribué.")
        existing = Subject(
            id=item.entity_id,
            user_id=user_id,
            name=data.name,
            color_token=data.color_token,
            icon_name=data.icon_name,
            is_locked_by_user=data.is_locked_by_user,
        )
        db.add(existing)
    else:
        existing.name = data.name
        existing.color_token = data.color_token
        existing.icon_name = data.icon_name
        existing.is_locked_by_user = data.is_locked_by_user
        existing.deleted_at = None
        existing.updated_at = utc_now()
    db.flush()
    return {"entity_id": existing.id, "name": existing.name, "color_token": existing.color_token}


def _apply_theme_mutation(
    db: Session,
    *,
    user_id: str,
    item: SyncMutationItem,
) -> dict[str, Any]:
    existing = db.execute(
        select(Theme).where(Theme.id == item.entity_id, Theme.user_id == user_id)
    ).scalar_one_or_none()

    if item.operation_kind in {"soft_delete", "restore"}:
        if existing is None:
            raise DomainOwnershipError("Thème introuvable ou non autorisé.")
        existing.deleted_at = utc_now() if item.operation_kind == "soft_delete" else None
        existing.updated_at = utc_now()
        db.flush()
        return {"entity_id": existing.id, "deleted_at": _iso_or_none(existing.deleted_at)}

    data = ThemeUpsertPayload.model_validate(item.payload)
    subj = db.execute(
        select(Subject.id).where(Subject.id == data.subject_id, Subject.user_id == user_id)
    ).scalar_one_or_none()
    if subj is None:
        raise DomainOwnershipError("Matière parente introuvable ou appartenant à un autre compte.")

    if data.parent_theme_id is not None:
        if data.parent_theme_id == item.entity_id:
            raise ValueError("Un thème ne peut pas être son propre parent.")
        parent_owned = db.execute(
            select(Theme.id).where(Theme.id == data.parent_theme_id, Theme.user_id == user_id)
        ).scalar_one_or_none()
        if parent_owned is None:
            raise DomainOwnershipError("Thème parent introuvable ou appartenant à un autre compte.")
        visited: set[str] = {item.entity_id}
        cursor: str | None = data.parent_theme_id
        for _ in range(32):
            if cursor is None:
                break
            if cursor in visited:
                raise ValueError("Cycle détecté dans la hiérarchie des thèmes.")
            visited.add(cursor)
            cursor = db.execute(
                select(Theme.parent_theme_id).where(Theme.id == cursor, Theme.user_id == user_id)
            ).scalar_one_or_none()
        else:
            if cursor is not None:
                raise ValueError("Cycle détecté dans la hiérarchie des thèmes.")

    if existing is None:
        if db.get(Theme, item.entity_id) is not None:
            raise DomainOwnershipError("Identifiant de thème déjà attribué.")
        existing = Theme(
            id=item.entity_id,
            user_id=user_id,
            subject_id=data.subject_id,
            parent_theme_id=data.parent_theme_id,
            title=data.title,
            course_mode=data.course_mode.value,
            native_language=data.native_language,
            target_language=data.target_language,
            is_locked_by_user=data.is_locked_by_user,
        )
        db.add(existing)
    else:
        semantic_changed = (
            existing.subject_id != data.subject_id
            or existing.title != data.title
            or existing.course_mode != data.course_mode.value
            or existing.native_language != data.native_language
            or existing.target_language != data.target_language
        )
        existing.subject_id = data.subject_id
        existing.parent_theme_id = data.parent_theme_id
        existing.title = data.title
        existing.course_mode = data.course_mode.value
        existing.native_language = data.native_language
        existing.target_language = data.target_language
        existing.is_locked_by_user = data.is_locked_by_user
        existing.deleted_at = None
        if semantic_changed:
            existing.bundle_sha256 = None
        existing.updated_at = utc_now()
    db.flush()
    return {"entity_id": existing.id, "course_mode": existing.course_mode}


def _apply_course_mutation(
    db: Session,
    *,
    user_id: str,
    item: SyncMutationItem,
) -> dict[str, Any]:
    existing = db.execute(
        select(Course).where(Course.id == item.entity_id, Course.user_id == user_id)
    ).scalar_one_or_none()

    if item.operation_kind in {"soft_delete", "restore"}:
        if existing is None:
            raise DomainOwnershipError("Cours introuvable ou non autorisé.")
        existing.deleted_at = utc_now() if item.operation_kind == "soft_delete" else None
        existing.updated_at = utc_now()
        _invalidate_theme_bundle(db, user_id=user_id, theme_id=existing.theme_id)
        db.flush()
        return {"entity_id": existing.id, "deleted_at": _iso_or_none(existing.deleted_at)}

    data = CourseUpsertPayload.model_validate(item.payload)
    owned_theme = db.execute(
        select(Theme).where(Theme.id == data.theme_id, Theme.user_id == user_id)
    ).scalar_one_or_none()
    if owned_theme is None:
        raise DomainOwnershipError("Thème cible introuvable ou appartenant à un autre compte.")

    if data.source_id is not None:
        owned_source = db.execute(
            select(SourceDocument.id).where(
                SourceDocument.id == data.source_id, SourceDocument.user_id == user_id
            )
        ).scalar_one_or_none()
        if owned_source is None:
            raise DomainOwnershipError("Document source introuvable ou appartenant à un autre compte.")

    _invalidate_theme_bundle(db, user_id=user_id, theme_id=data.theme_id)
    clean_html = sanitize_styled_course_html(data.styled_html)
    tokens = estimate_token_count(data.ocr_markdown)

    content_changed = True
    if existing is None:
        # Vérifie que l'identifiant n'appartient pas déjà à un autre utilisateur
        collision = db.get(Course, item.entity_id)
        if collision is not None:
            raise DomainOwnershipError("Identifiant de cours déjà attribué.")
        existing = Course(
            id=item.entity_id,
            user_id=user_id,
            theme_id=data.theme_id,
            source_id=data.source_id,
            title=data.title,
            course_mode=data.course_mode.value,
            native_language=data.native_language,
            target_language=data.target_language,
            ocr_markdown=data.ocr_markdown,
            styled_html=clean_html,
            token_estimate=tokens,
            version=1,
        )
        db.add(existing)
        db.flush()
    else:
        content_changed = (
            existing.ocr_markdown != data.ocr_markdown or existing.styled_html != clean_html
        )
        existing.theme_id = data.theme_id
        existing.source_id = data.source_id
        existing.title = data.title
        existing.course_mode = data.course_mode.value
        existing.native_language = data.native_language
        existing.target_language = data.target_language
        existing.ocr_markdown = data.ocr_markdown
        existing.styled_html = clean_html
        existing.token_estimate = tokens
        existing.deleted_at = None
        if content_changed:
            existing.version += 1
        existing.updated_at = utc_now()
        db.flush()

    trimmed_md = (data.ocr_markdown or "").strip()
    is_placeholder = trimmed_md.endswith("Préparation du cours en cours...") and len(trimmed_md) < 400
    if 'data-prestige-v="2"' not in clean_html and not is_placeholder:
        existing_docs = list(
            db.scalars(
                select(CourseDocument)
                .where(
                    CourseDocument.course_id == existing.id,
                    CourseDocument.user_id == user_id,
                )
                .order_by(CourseDocument.position.asc(), CourseDocument.created_at.asc())
            )
        )
        if not existing_docs:
            doc_row = CourseDocument(
                user_id=user_id,
                course_id=existing.id,
                position=0,
                doc_kind=(
                    CourseDocumentKind.IMPORTED_SOURCE.value
                    if existing.source_id
                    else CourseDocumentKind.MANUAL_NOTE.value
                ),
                source_id=existing.source_id,
                title=existing.title,
                markdown_content=existing.ocr_markdown,
            )
            db.add(doc_row)
            db.flush()
            existing_docs = [doc_row]
        elif len(existing_docs) == 1 and content_changed:
            existing_docs[0].title = existing.title
            existing_docs[0].markdown_content = existing.ocr_markdown
            db.flush()

        subj = db.get(Subject, owned_theme.subject_id)
        p_meta = PrestigeCourseMeta(
            title=existing.title,
            subject_name=subj.name if subj is not None else "",
            theme_title=owned_theme.title,
            course_mode=existing.course_mode,
            native_language=existing.native_language,
            target_language=existing.target_language,
        )
        p_blocks = [
            PrestigeDocumentBlock(
                doc_id=d.id,
                position=idx_d,
                doc_kind=d.doc_kind,
                title=d.title,
                markdown_content=d.markdown_content,
            )
            for idx_d, d in enumerate(existing_docs)
        ]
        existing.styled_html = compile_prestige_course_html(meta=p_meta, documents=p_blocks)
        db.flush()

    if data.theme_ids:
        extra_ids = [tid for tid in data.theme_ids if tid != data.theme_id]
        if extra_ids:
            owned_extras = set(
                db.execute(
                    select(Theme.id).where(
                        Theme.id.in_(extra_ids),
                        Theme.user_id == user_id,
                    )
                ).scalars()
            )
            if len(owned_extras) != len(set(extra_ids)):
                raise DomainOwnershipError("Un thème lié est introuvable ou non autorisé.")
        attach_course_to_themes(
            db,
            user_id=user_id,
            course=existing,
            primary_theme_id=data.theme_id,
            secondary_theme_ids=extra_ids,
        )
    else:
        ensure_course_dual_themes_local(db, user_id=user_id, course=existing)

    rev_num: int | None = None
    if content_changed:
        rev_num = _next_revision_number(db, existing.id)
        db.add(
            CourseRevision(
                user_id=user_id,
                course_id=existing.id,
                revision_number=rev_num,
                ocr_markdown=existing.ocr_markdown,
                styled_html=existing.styled_html,
                change_reason=data.change_reason,
                client_op_id=item.client_op_id,
            )
        )
        db.flush()

    return {
        "entity_id": existing.id,
        "version": existing.version,
        "revision_number": rev_num,
        "token_estimate": existing.token_estimate,
    }


def apply_sync_batch(
    db: Session,
    *,
    user_id: str,
    batch: SyncBatchRequest,
) -> list[dict[str, Any]]:
    """Exécute de manière idempotente une rafale d'opérations issues de l'Outbox IndexedDB."""
    results: list[dict[str, Any]] = []
    for item in batch.operations:
        prior = db.execute(
            select(SyncOperation).where(
                SyncOperation.user_id == user_id,
                SyncOperation.client_op_id == item.client_op_id,
            )
        ).scalar_one_or_none()
        if prior is not None:
            replay = dict(prior.response_snapshot)
            replay["already_applied"] = True
            results.append(replay)
            continue

        if item.entity_type == "subject":
            outcome = _apply_subject_mutation(db, user_id=user_id, item=item)
        elif item.entity_type == "theme":
            outcome = _apply_theme_mutation(db, user_id=user_id, item=item)
        else:
            outcome = _apply_course_mutation(db, user_id=user_id, item=item)

        snapshot: dict[str, Any] = {
            "client_op_id": item.client_op_id,
            "entity_type": item.entity_type,
            "operation_kind": item.operation_kind,
            "already_applied": False,
            **outcome,
        }
        db.add(
            SyncOperation(
                user_id=user_id,
                client_op_id=item.client_op_id,
                entity_type=item.entity_type,
                entity_id=item.entity_id,
                operation_kind=item.operation_kind,
                response_snapshot=snapshot,
            )
        )
        db.flush()
        results.append(snapshot)
    return results


def restore_course_revision(
    db: Session,
    *,
    user_id: str,
    course_id: str,
    revision_number: int,
) -> Course:
    """Restaure une révision passée en sauvegardant d'abord l'état courant ('pre_restore')."""
    course = db.execute(
        select(Course).where(Course.id == course_id, Course.user_id == user_id)
    ).scalar_one_or_none()
    if course is None:
        raise DomainOwnershipError("Cours introuvable ou non autorisé.")

    target_rev = db.execute(
        select(CourseRevision).where(
            CourseRevision.course_id == course_id,
            CourseRevision.user_id == user_id,
            CourseRevision.revision_number == revision_number,
        )
    ).scalar_one_or_none()
    if target_rev is None:
        raise ValueError(f"Révision #{revision_number} introuvable.")

    pre_rev_num = _next_revision_number(db, course.id)
    db.add(
        CourseRevision(
            user_id=user_id,
            course_id=course.id,
            revision_number=pre_rev_num,
            ocr_markdown=course.ocr_markdown,
            styled_html=course.styled_html,
            change_reason="pre_restore",
        )
    )
    db.flush()

    course.ocr_markdown = target_rev.ocr_markdown
    course.styled_html = target_rev.styled_html
    course.token_estimate = estimate_token_count(course.ocr_markdown)
    course.version += 1
    course.deleted_at = None
    course.updated_at = utc_now()

    restored_rev_num = _next_revision_number(db, course.id)
    db.add(
        CourseRevision(
            user_id=user_id,
            course_id=course.id,
            revision_number=restored_rev_num,
            ocr_markdown=course.ocr_markdown,
            styled_html=course.styled_html,
            change_reason=f"restored_from_r{revision_number}",
        )
    )
    _invalidate_theme_bundle(db, user_id=user_id, theme_id=course.theme_id)
    db.flush()
    return course


def _iso_or_none(dt: datetime | None) -> str | None:
    return dt.isoformat() if dt is not None else None
