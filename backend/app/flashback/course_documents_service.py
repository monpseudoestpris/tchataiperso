from __future__ import annotations

from typing import Any

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.flashback.context_bundle import ensure_course_block_anchors
from app.flashback.coverage_text import split_text_chunks
from app.flashback.editorial_prestige import (
    PrestigeCourseMeta,
    PrestigeDocumentBlock,
    compile_prestige_course_html,
)
from app.flashback.models import (
    AnchorLocatorKind,
    CitationAnchor,
    Course,
    CourseDocument,
    CourseDocumentKind,
    CourseGenerationSession,
    CourseRevision,
    CourseThemeLink,
    SourceDocument,
    Subject,
    Theme,
    utc_now,
)
from app.flashback.zero_loss import estimate_token_count


COURSE_PREPARING_MARKER = "Préparation du cours en cours..."
DOCUMENT_IMPORTANCE_LEVELS = ("primary", "standard", "secondary")


def normalize_document_importance(raw: Any) -> str:
    """Normalise le niveau d'importance d'un document de cours (`primary | standard | secondary`)."""
    val = str(raw or "").strip().lower()
    if val in DOCUMENT_IMPORTANCE_LEVELS:
        return val
    return "standard"


def is_course_preparing_placeholder(markdown: str | None) -> bool:
    """Détecte le texte transitoire créé avant rédaction de la première partie d'un cours de zéro."""
    cleaned = (markdown or "").strip()
    return bool(cleaned) and cleaned.endswith(COURSE_PREPARING_MARKER) and len(cleaned) < 400


def _next_revision_number(db: Session, course_id: str) -> int:
    current_max = db.execute(
        select(func.max(CourseRevision.revision_number)).where(
            CourseRevision.course_id == course_id
        )
    ).scalar_one()
    return (int(current_max) if current_max is not None else 0) + 1


def ensure_course_has_initial_document(
    db: Session,
    *,
    course: Course,
    initial_section_meta: dict[str, Any] | None = None,
) -> list[CourseDocument]:
    """Garantit que tout Course existant possède au moins une entrée ordonnée dans course_documents."""
    existing = (
        db.execute(
            select(CourseDocument)
            .where(
                CourseDocument.course_id == course.id,
                CourseDocument.user_id == course.user_id,
            )
            .order_by(CourseDocument.position.asc(), CourseDocument.created_at.asc())
        )
        .scalars()
        .all()
    )
    if existing:
        return list(existing)

    if course.source_id is None and is_course_preparing_placeholder(course.ocr_markdown):
        return []

    initial_kind = (
        CourseDocumentKind.IMPORTED_SOURCE.value
        if course.source_id
        else CourseDocumentKind.MANUAL_NOTE.value
    )
    doc = CourseDocument(
        user_id=course.user_id,
        course_id=course.id,
        position=0,
        doc_kind=initial_kind,
        source_id=course.source_id,
        title=course.title,
        markdown_content=course.ocr_markdown or "",
        section_meta_json=dict(initial_section_meta or {}),
    )
    db.add(doc)
    db.flush()
    return [doc]


def list_course_documents_with_source_meta(
    db: Session,
    *,
    user_id: str,
    course_id: str,
) -> list[dict[str, Any]]:
    """Retourne les documents ordonnés d'un cours avec métadonnées de source brute (zéro N+1)."""
    docs = (
        db.execute(
            select(CourseDocument)
            .where(
                CourseDocument.course_id == course_id,
                CourseDocument.user_id == user_id,
            )
            .order_by(CourseDocument.position.asc(), CourseDocument.created_at.asc())
        )
        .scalars()
        .all()
    )
    source_ids = [d.source_id for d in docs if d.source_id]
    sources_by_id: dict[str, SourceDocument] = {}
    if source_ids:
        rows = (
            db.execute(
                select(SourceDocument).where(
                    SourceDocument.id.in_(source_ids),
                    SourceDocument.user_id == user_id,
                )
            )
            .scalars()
            .all()
        )
        sources_by_id = {row.id: row for row in rows}

    payload: list[dict[str, Any]] = []
    for doc in docs:
        src = sources_by_id.get(doc.source_id) if doc.source_id else None
        meta = dict(doc.section_meta_json or {})
        payload.append(
            {
                "id": doc.id,
                "position": doc.position,
                "doc_kind": doc.doc_kind,
                "title": doc.title,
                "source_id": doc.source_id,
                "source_kind": src.source_kind if src is not None else None,
                "raw_url": f"/api/flashback/vault/sources/{doc.source_id}/raw" if doc.source_id else None,
                "mime_type": src.mime_type if src is not None else None,
                "filename": src.original_filename if src is not None else None,
                "markdown_content": doc.markdown_content,
                "importance": normalize_document_importance(meta.get("importance")),
                "section_meta": meta,
                "created_at": doc.created_at.isoformat(),
            }
        )
    return payload


def _build_prestige_meta_for_course(
    db: Session,
    *,
    course: Course,
    override_meta: PrestigeCourseMeta | None = None,
) -> PrestigeCourseMeta:
    if override_meta is not None:
        return override_meta

    theme = db.get(Theme, course.theme_id)
    subject = db.get(Subject, theme.subject_id) if theme is not None else None
    gen_sess = (
        db.execute(
            select(CourseGenerationSession)
            .where(
                CourseGenerationSession.course_id == course.id,
                CourseGenerationSession.user_id == course.user_id,
            )
            .order_by(CourseGenerationSession.updated_at.desc())
        )
        .scalars()
        .first()
    )
    outline = dict(gen_sess.outline_json or {}) if gen_sess is not None else {}
    raw_objectives = outline.get("learning_objectives")
    objectives = (
        tuple(str(item).strip() for item in raw_objectives if str(item).strip())
        if isinstance(raw_objectives, list)
        else ()
    )
    return PrestigeCourseMeta(
        title=course.title,
        subtitle=str(outline.get("subtitle") or ""),
        subject_name=subject.name if subject is not None else (gen_sess.subject_name if gen_sess else ""),
        theme_title=theme.title if theme is not None else (gen_sess.theme_title if gen_sess else ""),
        expertise_level=gen_sess.expertise_level if gen_sess is not None else "superieur",
        expertise_detail=gen_sess.expertise_detail if gen_sess is not None else "",
        course_mode=course.course_mode,
        native_language=course.native_language,
        target_language=course.target_language,
        learning_objectives=objectives,
    )


def _invalidate_linked_theme_bundles(db: Session, *, course: Course) -> None:
    linked_ids = {course.theme_id}
    rows = (
        db.execute(
            select(CourseThemeLink.theme_id).where(
                CourseThemeLink.course_id == course.id,
                CourseThemeLink.user_id == course.user_id,
            )
        )
        .scalars()
        .all()
    )
    linked_ids.update(rows)
    themes = db.execute(select(Theme).where(Theme.id.in_(linked_ids))).scalars().all()
    now = utc_now()
    for th in themes:
        th.bundle_sha256 = None
        th.updated_at = now


def _refresh_generated_course_block_anchors(db: Session, *, course: Course) -> None:
    """Met à jour les ancres textuelles COURSE_BLOCK sans supprimer les ancres PDF/Audio/Figure."""
    db.execute(
        delete(CitationAnchor).where(
            CitationAnchor.course_id == course.id,
            CitationAnchor.user_id == course.user_id,
            CitationAnchor.locator_kind == AnchorLocatorKind.COURSE_BLOCK.value,
        )
    )
    db.flush()

    has_imported_text_anchors = (
        db.execute(
            select(CitationAnchor.id).where(
                CitationAnchor.course_id == course.id,
                CitationAnchor.user_id == course.user_id,
                CitationAnchor.locator_kind.in_(
                    [
                        AnchorLocatorKind.PDF_PAGE.value,
                        AnchorLocatorKind.AUDIO_TIMESTAMP.value,
                    ]
                ),
            )
        )
        .scalars()
        .first()
        is not None
    )

    if not has_imported_text_anchors:
        ensure_course_block_anchors(db, course=course)
        return

    # Cours mixte (sources importées + parties générées) : indexer uniquement les parties générées
    gen_docs = (
        db.execute(
            select(CourseDocument)
            .where(
                CourseDocument.course_id == course.id,
                CourseDocument.user_id == course.user_id,
                CourseDocument.doc_kind.in_(
                    [
                        CourseDocumentKind.GENERATED_SECTION.value,
                        CourseDocumentKind.MANUAL_NOTE.value,
                    ]
                ),
            )
            .order_by(CourseDocument.position.asc())
        )
        .scalars()
        .all()
    )
    short_c = course.id.split("-", 1)[0].upper()[:8]
    for idx, doc in enumerate(gen_docs, start=1):
        # Toute la partie est indexée (plus seulement ses 3 500 premiers caractères) :
        # le 1er morceau garde le code historique, les suivants prennent un suffixe _2, _3…
        chunks = split_text_chunks(doc.markdown_content or doc.title, 3500)
        base_code = f"C{short_c}-G{idx:02d}"
        for chunk_idx, chunk in enumerate(chunks, start=1):
            db.add(
                CitationAnchor(
                    user_id=course.user_id,
                    theme_id=course.theme_id,
                    course_id=course.id,
                    source_id=None,
                    anchor_code=base_code if chunk_idx == 1 else f"{base_code}_{chunk_idx}",
                    locator_kind=AnchorLocatorKind.COURSE_BLOCK.value,
                    verbatim_excerpt=chunk,
                )
            )
    db.flush()


def recompile_course_from_documents(
    db: Session,
    *,
    course: Course,
    change_reason: str,
    prestige_meta: PrestigeCourseMeta | None = None,
    settings: Any = None,
    ai_adapter: Any = None,
    digest_markdown: str | None = None,
) -> Course:
    """Recompile ocr_markdown, styled_html prestige, révision, ancres et cache thème d'un cours."""
    docs = ensure_course_has_initial_document(db, course=course)
    source_ids = [d.source_id for d in docs if d.source_id]
    sources_by_id: dict[str, SourceDocument] = {}
    if source_ids:
        rows = (
            db.execute(
                select(SourceDocument).where(
                    SourceDocument.id.in_(source_ids),
                    SourceDocument.user_id == course.user_id,
                )
            )
            .scalars()
            .all()
        )
        sources_by_id = {row.id: row for row in rows}

    blocks: list[PrestigeDocumentBlock] = []
    md_sections: list[str] = []
    for idx, doc in enumerate(docs):
        if doc.position != idx:
            doc.position = idx
        src = sources_by_id.get(doc.source_id) if doc.source_id else None
        meta_json = dict(doc.section_meta_json or {})
        blocks.append(
            PrestigeDocumentBlock(
                doc_id=doc.id,
                position=idx,
                doc_kind=doc.doc_kind,
                title=doc.title,
                markdown_content=doc.markdown_content,
                source_filename=src.original_filename if src is not None else None,
                mime_type=src.mime_type if src is not None else None,
                objective=str(meta_json.get("objective") or ""),
                image_url=(
                    str(meta_json["image_url"])
                    if isinstance(meta_json.get("image_url"), str)
                    else None
                ),
                model_used=(
                    str(meta_json["model_used"])
                    if isinstance(meta_json.get("model_used"), str)
                    else None
                ),
                videos=tuple(
                    v for v in (meta_json.get("videos") or []) if isinstance(v, dict)
                )
                if isinstance(meta_json.get("videos"), list)
                else (),
            )
        )
        body = (doc.markdown_content or "").strip()
        if len(docs) == 1:
            md_sections.append(body or f"# {doc.title}")
        else:
            prefix = f"## {idx + 1}. {doc.title}"
            if body.startswith(f"## {doc.title}") or body.startswith(f"# {doc.title}"):
                md_sections.append(body)
            elif body:
                md_sections.append(f"{prefix}\n\n{body}")
            else:
                md_sections.append(prefix)

    compiled_md = "\n\n---\n\n".join(s for s in md_sections if s).strip()
    meta = _build_prestige_meta_for_course(db, course=course, override_meta=prestige_meta)
    compiled_html = compile_prestige_course_html(meta=meta, documents=blocks)

    course.ocr_markdown = compiled_md
    course.styled_html = compiled_html
    course.token_estimate = estimate_token_count(compiled_md)
    if digest_markdown is not None:
        clean_digest = digest_markdown.strip()
        course.ai_digest_markdown = clean_digest or None
        course.ai_digest_tokens = estimate_token_count(clean_digest) if clean_digest else 0
        course.ai_digest_updated_at = utc_now() if clean_digest else None
    elif settings is not None:
        from app.flashback.course_digest import generate_course_ai_digest

        generated_digest = generate_course_ai_digest(
            course_title=course.title,
            content_markdown=compiled_md,
            native_language=course.native_language,
            target_language=course.target_language,
            course_mode=course.course_mode,
            settings=settings,
            ai_adapter=ai_adapter,
        )
        course.ai_digest_markdown = generated_digest or None
        course.ai_digest_tokens = estimate_token_count(generated_digest) if generated_digest else 0
        course.ai_digest_updated_at = utc_now() if generated_digest else None
    else:
        # Invalide l'ancien condensé si le contenu a changé sans régénération IA explicite.
        course.ai_digest_markdown = None
        course.ai_digest_tokens = 0
        course.ai_digest_updated_at = None
    course.version += 1
    course.updated_at = utc_now()
    db.flush()

    rev_num = _next_revision_number(db, course.id)
    db.add(
        CourseRevision(
            user_id=course.user_id,
            course_id=course.id,
            revision_number=rev_num,
            ocr_markdown=compiled_md,
            styled_html=compiled_html,
            change_reason=change_reason[:64],
        )
    )
    _refresh_generated_course_block_anchors(db, course=course)
    _invalidate_linked_theme_bundles(db, course=course)
    db.flush()
    return course


def append_course_document(
    db: Session,
    *,
    course: Course,
    doc_kind: str,
    title: str,
    markdown_content: str,
    source_id: str | None = None,
    section_meta: dict[str, Any] | None = None,
    change_reason: str = "document_appended",
    prestige_meta: PrestigeCourseMeta | None = None,
) -> CourseDocument:
    """Ajoute un document à la fin d'un cours et recompile la page HTML unifiée."""
    existing = ensure_course_has_initial_document(db, course=course)
    next_pos = len(existing)
    doc = CourseDocument(
        user_id=course.user_id,
        course_id=course.id,
        position=next_pos,
        doc_kind=doc_kind,
        source_id=source_id,
        title=title[:240],
        markdown_content=markdown_content,
        section_meta_json=dict(section_meta or {}),
    )
    db.add(doc)
    db.flush()

    if source_id and course.source_id is None:
        course.source_id = source_id

    recompile_course_from_documents(
        db,
        course=course,
        change_reason=change_reason,
        prestige_meta=prestige_meta,
    )
    return doc


def delete_course_document(
    db: Session,
    *,
    user_id: str,
    course_id: str,
    doc_id: str,
) -> Course:
    """Supprime un document d'un cours multi-documents (conserve au moins 1 document)."""
    course = db.execute(
        select(Course).where(
            Course.id == course_id,
            Course.user_id == user_id,
            Course.deleted_at.is_(None),
        )
    ).scalar_one_or_none()
    if course is None:
        raise ValueError("Cours introuvable.")

    docs = ensure_course_has_initial_document(db, course=course)
    if len(docs) <= 1:
        raise ValueError("Impossible de supprimer le dernier document d'un cours.")

    target = next((d for d in docs if d.id == doc_id), None)
    if target is None:
        raise ValueError("Document introuvable dans ce cours.")

    removed_source_id = target.source_id
    db.delete(target)
    db.flush()

    remaining = [d for d in docs if d.id != doc_id]
    for idx, d in enumerate(remaining):
        d.position = idx

    if removed_source_id and course.source_id == removed_source_id:
        next_src = next((d.source_id for d in remaining if d.source_id), None)
        course.source_id = next_src

    return recompile_course_from_documents(
        db,
        course=course,
        change_reason="document_removed",
    )


def reorder_and_prioritize_course_documents(
    db: Session,
    *,
    user_id: str,
    course_id: str,
    items: list[dict[str, Any]],
) -> Course:
    """Met à jour l'ordre (`position`) et l'importance (`section_meta_json['importance']`) des documents d'un cours."""
    course = db.execute(
        select(Course).where(
            Course.id == course_id,
            Course.user_id == user_id,
            Course.deleted_at.is_(None),
        )
    ).scalar_one_or_none()
    if course is None:
        raise ValueError("Cours introuvable.")

    docs = ensure_course_has_initial_document(db, course=course)
    docs_by_id = {d.id: d for d in docs}
    if not items:
        raise ValueError("Liste de documents vide.")

    ordered_docs: list[CourseDocument] = []
    seen_ids: set[str] = set()
    for entry in items:
        doc_id = str(entry.get("doc_id") or "").strip()
        if not doc_id or doc_id in seen_ids:
            continue
        doc = docs_by_id.get(doc_id)
        if doc is None:
            raise ValueError(f"Document '{doc_id}' introuvable dans ce cours.")
        seen_ids.add(doc_id)
        if "importance" in entry and entry["importance"] is not None:
            meta = dict(doc.section_meta_json or {})
            meta["importance"] = normalize_document_importance(entry["importance"])
            doc.section_meta_json = meta
        ordered_docs.append(doc)

    # Conserve en fin de liste tout document éventuellement omis pour éviter toute perte
    for doc in docs:
        if doc.id not in seen_ids:
            ordered_docs.append(doc)

    for idx, doc in enumerate(ordered_docs):
        doc.position = idx

    first_source_id = next((d.source_id for d in ordered_docs if d.source_id), None)
    if first_source_id is not None:
        course.source_id = first_source_id

    db.flush()
    return recompile_course_from_documents(
        db,
        course=course,
        change_reason="documents_reordered",
    )
