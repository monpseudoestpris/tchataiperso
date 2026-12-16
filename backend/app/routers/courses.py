"""Routeur FastAPI `/api/courses/*` du Studio Unifié « Cours & Révision » (ADR-0013, T4)."""

from __future__ import annotations

from datetime import datetime, timezone
import re
from typing import Any, Awaitable, TypeVar

import httpx
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.responses import HTMLResponse, Response
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from ..courses_activities import (
    evaluate_blank_page,
    evaluate_erroneous_text_submission,
    evaluate_qa_answer,
    generate_course_activity,
)
from ..courses_ingestion import (
    build_courses_backup_zip,
    extract_uploaded_document,
    generate_structured_course,
)
from ..courses_recite import (
    RECITE_DIFFICULTY_LEVELS,
    RECITE_PERSONA_ID,
    RECITE_STRICTNESS_LEVELS,
    run_recitation_turn,
)
from ..courses_router_ai import COURSE_THEMES, VERTEX_SELECTABLE_MODELS, route_vertex_model
from ..courses_search import build_cross_course_context, search_courses_hybrid
from ..courses_store import (
    apply_sm2_review,
    attach_document_to_course,
    compile_course_full_markdown,
    enqueue_srs_cards,
    make_block,
    make_comment,
    restore_course,
    restore_document,
    serialize_artifact,
    serialize_course_summary,
    serialize_document,
    serialize_srs_card,
    serialize_tutor_thread,
    soft_delete_course,
    soft_delete_document,
    strip_nul_json,
    strip_nul_text,
    sync_legacy_learn_reports_for_user,
)
from ..courses_super_html import build_course_super_html
from ..courses_tutors import TUTOR_PERSONAS, reply_as_tutor
from ..deps import current_user, get_db, get_settings
from ..google_cloud import ProviderError
from ..presentation_studio import (
    DEFAULT_STORYBOARD_REASONING_EFFORT,
    MAX_SLIDES_COUNT,
    PREFERRED_STORYBOARD_TEXT_MODEL,
    STYLE_PRESETS_BY_ID,
    generate_presentation_plan,
    resolve_preferred_image_model,
    resolve_preferred_text_model,
)
from ..serializers import presentation_detail_json
from ..models import (
    Conversation,
    Course,
    CourseArtifact,
    CourseDocument,
    CourseDocumentBlob,
    CourseSrsCard,
    CourseTutorThread,
    Message,
    Presentation,
    PresentationSlide,
    SavedVideo,
    User,
    VisualDocument,
    now,
)

router = APIRouter(prefix="/api/courses", tags=["courses"])

_MAX_UPLOAD_BYTES = 45 * 1024 * 1024  # 45 Mo par fichier


# ── Schémas Pydantic ──────────────────────────────────────────────────────────


class CourseCreateRequest(BaseModel):
    title: str = Field(default="", max_length=255)
    source_kind: str = Field(default="topic")  # topic | paste | video | visual_doc | conversation
    source_text: str = Field(default="")
    theme: str = Field(default="")
    class_level: str = Field(default="", max_length=100)
    fidelity: str = Field(default="faithful")  # faithful | enriched
    vertex_model_override: str = Field(default="", max_length=140)
    saved_video_id: str | None = None
    visual_doc_id: str | None = None
    conversation_id: str | None = None


class CoursePatchRequest(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=255)
    theme: str | None = Field(default=None, max_length=80)
    subthemes: list[str] | None = None
    class_level: str | None = Field(default=None, max_length=100)
    description: str | None = None
    blocks: list[dict[str, Any]] | None = None
    vertex_model_override: str | None = Field(default=None, max_length=140)


class DocumentPatchRequest(BaseModel):
    filename: str | None = Field(default=None, max_length=255)
    description_markdown: str | None = None
    ocr_text: str | None = None
    position: int | None = None
    comments: list[dict[str, Any]] | None = None
    add_comment: str | None = None
    add_comment_page: int | None = None


class ActivityGenerateRequest(BaseModel):
    kind: str = Field(..., max_length=40)
    count: int = Field(default=5, ge=1, le=30)
    difficulty: str = Field(default="medium")
    custom_prompt: str = Field(default="", max_length=1000)
    override_model: str = Field(default="", max_length=140)
    add_to_srs: bool = Field(default=True)
    append_to_artifact_id: str | None = None


class BlankPageEvalRequest(BaseModel):
    student_text: str = Field(..., min_length=1)
    override_model: str = Field(default="", max_length=140)
    add_missed_to_srs: bool = Field(default=True)


class ErroneousEvalRequest(BaseModel):
    student_correction: str = Field(..., min_length=1)
    override_model: str = Field(default="", max_length=140)


class QaEvalRequest(BaseModel):
    question: str = Field(..., min_length=1)
    expected_answer: str = Field(..., min_length=1)
    student_answer: str = Field(..., min_length=1)
    override_model: str = Field(default="", max_length=140)


class TutorMessageRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=8000)
    override_model: str = Field(default="", max_length=140)


class ReciteTurnRequest(BaseModel):
    message: str = Field(default="", max_length=8000)
    action: str = Field(default="answer", max_length=20)  # start | answer | hint | skip
    difficulty_level: int = Field(default=3, ge=1, le=10)
    strictness_level: int = Field(default=3, ge=1, le=10)
    override_model: str = Field(default="", max_length=140)


class SrsReviewRequest(BaseModel):
    quality: int = Field(..., ge=0, le=5)


class SearchCoursesRequest(BaseModel):
    query: str = Field(default="", max_length=300)
    theme: str = Field(default="")
    class_level: str = Field(default="")
    limit: int = Field(default=20, ge=1, le=50)


class CrossRevisionRequest(BaseModel):
    course_ids: list[str] = Field(..., min_length=1)
    query: str = Field(default="", max_length=200)
    kind: str = Field(default="quiz")  # quiz | flashcards | cloze | qa | mindmap | erroneous_text | cheatsheet | tutor
    count: int = Field(default=10, ge=1, le=30)
    difficulty: str = Field(default="medium")
    persona: str = Field(default="explainer")
    user_message: str = Field(default="")
    override_model: str = Field(default="", max_length=140)


class SlidesGenerateRequest(BaseModel):
    mode: str = Field(default="visual_images")  # text_only | visual_images
    deck_format: str = Field(default="detailed")  # presenter | detailed
    prompt: str = Field(default="", max_length=2000)
    length_preset: str = Field(default="standard")  # short | standard | long
    style_preset: str = Field(default="notebook_editorial")
    custom_style: str = Field(default="", max_length=1200)
    image_model: str = Field(default="", max_length=140)


class SuperHtmlRequest(BaseModel):
    include_course: bool = True
    include_documents: bool = True
    include_comments: bool = True
    include_mindmap: bool = True
    include_flashcards: bool = True
    include_quiz: bool = True
    include_qa: bool = True
    include_erroneous_text: bool = True


# ── Helpers internes ──────────────────────────────────────────────────────────


def _get_user_course(db: Session, user_id: str, course_id: str, *, allow_deleted: bool = False) -> Course:
    course = db.scalar(select(Course).where(Course.id == course_id, Course.user_id == user_id))
    if course is None or (course.is_deleted and not allow_deleted):
        raise HTTPException(status_code=404, detail="Cours introuvable.")
    return course


_T = TypeVar("_T")


async def _run_ai_step(coro: Awaitable[_T]) -> _T:
    """Encadre tout appel IA/OCR du Studio Cours pour convertir proprement les timeouts/erreurs réseau en 504/502."""
    try:
        return await coro
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from None
    except httpx.TimeoutException:
        raise HTTPException(
            status_code=504,
            detail="Le modèle IA a dépassé le délai d'attente. Réessayez ou sélectionnez Gemini 3.8 Flash.",
        ) from None
    except ProviderError as exc:
        raise HTTPException(status_code=504, detail=str(exc)) from None
    except httpx.HTTPError:
        raise HTTPException(
            status_code=502,
            detail="Impossible de joindre le fournisseur IA pour le moment. Réessayez dans quelques instants.",
        ) from None


def _get_course_docs(db: Session, user_id: str, course_id: str, *, include_deleted: bool = False) -> list[CourseDocument]:
    stmt = (
        select(CourseDocument)
        .where(CourseDocument.course_id == course_id, CourseDocument.user_id == user_id)
        .order_by(CourseDocument.position.asc(), CourseDocument.created_at.asc())
    )
    if not include_deleted:
        stmt = stmt.where(CourseDocument.is_deleted.is_(False))
    return list(db.scalars(stmt).all())


# ── Routes Métadonnées, Bibliothèque, Corbeille, Backup ZIP ───────────────────


@router.get("/meta")
def get_courses_meta(user: User = Depends(current_user)) -> dict[str, Any]:
    return {
        "themes": COURSE_THEMES,
        "vertex_models": VERTEX_SELECTABLE_MODELS,
        "tutor_personas": [
            {"id": p["id"], "name": p["name"], "tagline": p["tagline"]}
            for p in TUTOR_PERSONAS.values()
        ],
        "recite_difficulty_levels": [
            {"level": item["level"], "label": item["label"], "short": item["short"]}
            for item in RECITE_DIFFICULTY_LEVELS
        ],
        "recite_strictness_levels": [
            {"level": item["level"], "label": item["label"], "short": item["short"]}
            for item in RECITE_STRICTNESS_LEVELS
        ],
    }


@router.get("")
def list_courses(
    theme: str = Query(default=""),
    class_level: str = Query(default=""),
    include_deleted: bool = Query(default=False),
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    migrated = sync_legacy_learn_reports_for_user(db, user.id)
    stmt = select(Course).where(Course.user_id == user.id)
    if include_deleted:
        stmt = stmt.where(Course.is_deleted.is_(True))
    else:
        stmt = stmt.where(Course.is_deleted.is_(False))
    if theme and theme != "Tous":
        stmt = stmt.where(Course.theme == theme)
    if class_level:
        stmt = stmt.where(Course.class_level.ilike(f"%{class_level}%"))
    courses = db.scalars(stmt.order_by(Course.updated_at.desc(), Course.created_at.desc())).all()

    docs_counts = dict(
        db.execute(
            select(CourseDocument.course_id, func.count(CourseDocument.id))
            .where(CourseDocument.user_id == user.id, CourseDocument.is_deleted.is_(False))
            .group_by(CourseDocument.course_id)
        ).all()
    )
    now_ts = datetime.now(timezone.utc)
    due_counts = dict(
        db.execute(
            select(CourseSrsCard.course_id, func.count(CourseSrsCard.id))
            .where(CourseSrsCard.user_id == user.id, CourseSrsCard.next_review_at <= now_ts)
            .group_by(CourseSrsCard.course_id)
        ).all()
    )
    trash_count = (
        db.scalar(select(func.count(Course.id)).where(Course.user_id == user.id, Course.is_deleted.is_(True))) or 0
    )

    return {
        "courses": [
            serialize_course_summary(
                c,
                docs_count=int(docs_counts.get(c.id, 0)),
                due_srs_count=int(due_counts.get(c.id, 0)),
            )
            for c in courses
        ],
        "trash_count": int(trash_count),
        "migrated_legacy_count": migrated,
    }


@router.get("/backup-zip")
def download_courses_backup_zip(
    include_deleted: bool = Query(default=True),
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
) -> Response:
    zip_bytes = build_courses_backup_zip(db, user.id, include_deleted=include_deleted)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M")
    return Response(
        content=zip_bytes,
        media_type="application/zip",
        headers={"Content-Disposition": f'attachment; filename="clair-cours-backup-{stamp}.zip"'},
    )


# ── Répétition espacée SM-2 ───────────────────────────────────────────────────


@router.get("/srs/due")
def list_due_srs_cards(
    course_id: str | None = Query(default=None),
    limit: int = Query(default=40, ge=1, le=200),
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    now_ts = datetime.now(timezone.utc)
    stmt = (
        select(CourseSrsCard, Course.title)
        .join(Course, Course.id == CourseSrsCard.course_id)
        .where(
            CourseSrsCard.user_id == user.id,
            Course.is_deleted.is_(False),
            CourseSrsCard.next_review_at <= now_ts,
        )
        .order_by(CourseSrsCard.next_review_at.asc())
        .limit(limit)
    )
    if course_id:
        stmt = stmt.where(CourseSrsCard.course_id == course_id)
    rows = db.execute(stmt).all()
    return {"cards": [serialize_srs_card(card, course_title=title) for card, title in rows]}


@router.post("/srs/{card_id}/review")
def review_srs_card(
    card_id: str,
    payload: SrsReviewRequest,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    card = db.scalar(select(CourseSrsCard).where(CourseSrsCard.id == card_id, CourseSrsCard.user_id == user.id))
    if card is None:
        raise HTTPException(status_code=404, detail="Carte SRS introuvable.")
    apply_sm2_review(card, quality=payload.quality)
    db.commit()
    return {"card": serialize_srs_card(card)}


# ── Recherche hybride & Session transversale multi-cours ──────────────────────


@router.post("/search")
async def search_courses_endpoint(
    payload: SearchCoursesRequest,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    settings = get_settings(request)
    return await _run_ai_step(
        search_courses_hybrid(
            db,
            settings,
            user_id=user.id,
            query=payload.query,
            theme=payload.theme,
            class_level=payload.class_level,
            limit=payload.limit,
        )
    )


@router.post("/cross-revision")
async def run_cross_course_revision(
    payload: CrossRevisionRequest,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    settings = get_settings(request)
    ctx = build_cross_course_context(db, user_id=user.id, course_ids=payload.course_ids, query=payload.query)
    if ctx["course_count"] == 0:
        raise HTTPException(status_code=404, detail="Aucun cours valide sélectionné.")

    if payload.kind == "tutor":
        res = await _run_ai_step(
            reply_as_tutor(
                settings,
                persona=payload.persona,
                course_title=ctx["title"],
                course_markdown=ctx["markdown"],
                theme=ctx["theme"],
                history=[],
                user_message=payload.user_message or f"Aide-moi à réviser tout ce qui concerne : {payload.query or ctx['title']}",
                override_model=payload.override_model,
            )
        )
        return {"context": ctx, "kind": "tutor", "result": res}

    res = await _run_ai_step(
        generate_course_activity(
            settings,
            course_title=ctx["title"],
            course_markdown=ctx["markdown"],
            theme=ctx["theme"],
            kind=payload.kind,
            count=payload.count,
            difficulty=payload.difficulty,
            override_model=payload.override_model,
        )
    )
    return {"context": ctx, "kind": payload.kind, "result": res}


# ── Création de cours (sujet / texte / passerelles / upload fichiers) ─────────


@router.post("")
async def create_course(
    payload: CourseCreateRequest,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    settings = get_settings(request)
    source_text = (payload.source_text or "").strip()
    title = payload.title.strip()

    # Passerelles natives monClair : Mes Vidéos YouTube / Document Illustré / Conversation
    if payload.saved_video_id:
        vid = db.scalar(select(SavedVideo).where(SavedVideo.id == payload.saved_video_id, SavedVideo.user_id == user.id))
        if vid is None:
            raise HTTPException(status_code=404, detail="Vidéo sauvegardée introuvable.")
        source_text = f"{vid.summary_markdown or ''}\n\n{vid.transcript_markdown or ''}".strip()
        if not title:
            title = vid.title
    elif payload.visual_doc_id:
        vdoc = db.scalar(select(VisualDocument).where(VisualDocument.id == payload.visual_doc_id, VisualDocument.user_id == user.id))
        if vdoc is None:
            raise HTTPException(status_code=404, detail="Document illustré introuvable.")
        source_text = (vdoc.compiled_markdown or vdoc.summary or "").strip()
        if not title:
            title = vdoc.title
    elif payload.conversation_id:
        conv = db.scalar(select(Conversation).where(Conversation.id == payload.conversation_id, Conversation.user_id == user.id))
        if conv is None:
            raise HTTPException(status_code=404, detail="Conversation introuvable.")
        msgs = db.scalars(select(Message).where(Message.conversation_id == conv.id).order_by(Message.created_at.asc())).all()
        source_text = "\n\n".join(f"**{m.role}** : {m.content}" for m in msgs if m.content)

    gen = await _run_ai_step(
        generate_structured_course(
            settings,
            title=title,
            source_text=source_text,
            source_kind=payload.source_kind,
            fidelity=payload.fidelity,
            theme_hint=payload.theme,
            class_level=payload.class_level,
            override_model=payload.vertex_model_override,
        )
    )

    course = Course(
        user_id=user.id,
        title=(gen.get("title") or title or "Cours de révision")[:255],
        theme=gen["theme"],
        subthemes_json=gen["subthemes"],
        class_level=payload.class_level.strip()[:100],
        description=gen["routing_reason"],
        blocks_json=gen["blocks"],
        source_kind=payload.source_kind[:40],
        vertex_model_override=payload.vertex_model_override.strip()[:140],
        auto_model_last=gen["model_used"],
    )
    db.add(course)
    db.commit()
    db.refresh(course)
    return {
        "course": serialize_course_summary(course),
        "routing_reason": gen["routing_reason"],
        "model_used": gen["model_used"],
    }


@router.post("/upload")
async def create_course_from_upload(
    request: Request,
    files: list[UploadFile] = File(...),
    title: str = Form(default=""),
    theme: str = Form(default=""),
    class_level: str = Form(default=""),
    ocr_mode: str = Form(default="auto"),
    fidelity: str = Form(default="faithful"),
    vertex_model_override: str = Form(default=""),
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    if not files:
        raise HTTPException(status_code=400, detail="Veuillez sélectionner au moins un fichier.")
    if len(files) > 20:
        raise HTTPException(status_code=400, detail="Maximum 20 fichiers par import.")
    settings = get_settings(request)

    extracted_items: list[dict[str, Any]] = []
    combined_ocr: list[str] = []

    for up in files:
        raw = await up.read(_MAX_UPLOAD_BYTES + 1)
        if len(raw) > _MAX_UPLOAD_BYTES:
            raise HTTPException(status_code=413, detail=f"Le fichier {up.filename} dépasse 45 Mo.")
        fname = up.filename or "document"
        mime = up.content_type or "application/octet-stream"
        ext = await _run_ai_step(
            extract_uploaded_document(
                settings,
                filename=fname,
                mime_type=mime,
                content_bytes=raw,
                ocr_mode=ocr_mode,
            )
        )
        extracted_items.append({"filename": fname, "mime_type": mime, "bytes": raw, "ext": ext})
        if ext["ocr_text"]:
            combined_ocr.append(f"## Source : {fname}\n\n{ext['ocr_text']}")

    final_title = (title or "").strip()[:255]
    source_text = "\n\n".join(combined_ocr)

    gen = await _run_ai_step(
        generate_structured_course(
            settings,
            title=final_title,
            source_text=source_text,
            source_kind="upload",
            fidelity=fidelity,
            theme_hint=theme,
            class_level=class_level,
            override_model=vertex_model_override,
        )
    )

    course = Course(
        user_id=user.id,
        title=(gen.get("title") or final_title or extracted_items[0]["filename"].rsplit(".", 1)[0] or "Cours de révision")[:255],
        theme=gen["theme"],
        subthemes_json=gen["subthemes"],
        class_level=class_level.strip()[:100],
        description=gen["routing_reason"],
        blocks_json=gen["blocks"],
        source_kind="upload",
        vertex_model_override=vertex_model_override.strip()[:140],
        auto_model_last=gen["model_used"],
    )
    db.add(course)
    db.flush()

    created_docs = []
    for item in extracted_items:
        doc = attach_document_to_course(
            db,
            course=course,
            user_id=user.id,
            filename=item["filename"],
            mime_type=item["mime_type"],
            content_bytes=item["bytes"],
            ocr_engine=item["ext"]["ocr_engine"],
            ocr_text=item["ext"]["ocr_text"],
            ocr_pages=item["ext"]["ocr_pages"],
            description_markdown=item["ext"]["description_markdown"],
            insert_block=True,
        )
        created_docs.append(doc)

    db.commit()
    db.refresh(course)
    return {
        "course": serialize_course_summary(course, docs_count=len(created_docs)),
        "documents": [serialize_document(d) for d in created_docs],
        "routing_reason": gen["routing_reason"],
        "model_used": gen["model_used"],
    }


# ── Détail, Édition, Corbeille & Restauration ─────────────────────────────────


@router.get("/{course_id}")
def get_course_detail(
    course_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    course = _get_user_course(db, user.id, course_id, allow_deleted=True)
    docs = _get_course_docs(db, user.id, course.id, include_deleted=True)
    artifacts = db.scalars(
        select(CourseArtifact)
        .where(CourseArtifact.course_id == course.id, CourseArtifact.user_id == user.id)
        .order_by(CourseArtifact.updated_at.desc())
    ).all()
    threads = db.scalars(
        select(CourseTutorThread).where(CourseTutorThread.course_id == course.id, CourseTutorThread.user_id == user.id)
    ).all()
    now_ts = datetime.now(timezone.utc)
    due_srs = (
        db.scalar(
            select(func.count(CourseSrsCard.id)).where(
                CourseSrsCard.course_id == course.id,
                CourseSrsCard.user_id == user.id,
                CourseSrsCard.next_review_at <= now_ts,
            )
        )
        or 0
    )

    active_docs = [d for d in docs if not d.is_deleted]
    return {
        "course": {
            **serialize_course_summary(course, docs_count=len(active_docs), due_srs_count=int(due_srs)),
            "blocks": list(course.blocks_json or []),
        },
        "documents": [serialize_document(d) for d in docs],
        "artifacts": [serialize_artifact(a) for a in artifacts],
        "tutor_threads": [serialize_tutor_thread(t) for t in threads],
    }


@router.patch("/{course_id}")
def update_course(
    course_id: str,
    payload: CoursePatchRequest,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    course = _get_user_course(db, user.id, course_id)
    if payload.title is not None:
        course.title = strip_nul_text(payload.title).strip()[:255]
    if payload.theme is not None and payload.theme in COURSE_THEMES:
        course.theme = payload.theme
    if payload.subthemes is not None:
        course.subthemes_json = [strip_nul_text(str(s)).strip()[:40] for s in payload.subthemes if strip_nul_text(str(s)).strip()][:10]
    if payload.class_level is not None:
        course.class_level = strip_nul_text(payload.class_level).strip()[:100]
    if payload.description is not None:
        course.description = strip_nul_text(payload.description)
    if payload.blocks is not None:
        course.blocks_json = strip_nul_json(payload.blocks)
    if payload.vertex_model_override is not None:
        course.vertex_model_override = strip_nul_text(payload.vertex_model_override).strip()[:140]
    course.updated_at = now()
    db.commit()
    db.refresh(course)
    return {"course": {**serialize_course_summary(course), "blocks": list(course.blocks_json or [])}}


@router.delete("/{course_id}")
def delete_course_endpoint(
    course_id: str,
    permanent: bool = Query(default=False),
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    course = _get_user_course(db, user.id, course_id, allow_deleted=True)
    if permanent and course.is_deleted:
        db.delete(course)
        db.commit()
        return {"deleted": True, "permanent": True}
    soft_delete_course(db, course)
    db.commit()
    return {"deleted": True, "permanent": False, "in_trash": True}


@router.post("/{course_id}/restore")
def restore_course_endpoint(
    course_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    course = _get_user_course(db, user.id, course_id, allow_deleted=True)
    restore_course(db, course)
    db.commit()
    return {"course": serialize_course_summary(course)}


# ── Documents intégrés (upload, liseuse raw, édition, commentaires, corbeille) ─


@router.post("/{course_id}/documents")
async def add_document_to_course(
    course_id: str,
    request: Request,
    file: UploadFile = File(...),
    ocr_mode: str = Form(default="auto"),
    insert_block: bool = Form(default=True),
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    course = _get_user_course(db, user.id, course_id)
    settings = get_settings(request)
    raw = await file.read(_MAX_UPLOAD_BYTES + 1)
    if len(raw) > _MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Fichier supérieur à 45 Mo.")
    fname = file.filename or "document"
    mime = file.content_type or "application/octet-stream"
    ext = await _run_ai_step(
        extract_uploaded_document(settings, filename=fname, mime_type=mime, content_bytes=raw, ocr_mode=ocr_mode)
    )
    doc = attach_document_to_course(
        db,
        course=course,
        user_id=user.id,
        filename=fname,
        mime_type=mime,
        content_bytes=raw,
        ocr_engine=ext["ocr_engine"],
        ocr_text=ext["ocr_text"],
        ocr_pages=ext["ocr_pages"],
        description_markdown=ext["description_markdown"],
        insert_block=insert_block,
    )
    db.commit()
    return {"document": serialize_document(doc), "blocks": list(course.blocks_json or [])}


@router.patch("/{course_id}/documents/{doc_id}")
def update_course_document(
    course_id: str,
    doc_id: str,
    payload: DocumentPatchRequest,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    _get_user_course(db, user.id, course_id)
    doc = db.scalar(
        select(CourseDocument).where(
            CourseDocument.id == doc_id,
            CourseDocument.course_id == course_id,
            CourseDocument.user_id == user.id,
        )
    )
    if doc is None:
        raise HTTPException(status_code=404, detail="Document introuvable.")
    if payload.filename is not None:
        doc.filename = strip_nul_text(payload.filename).strip()[:255]
    if payload.description_markdown is not None:
        doc.description_markdown = strip_nul_text(payload.description_markdown)
    if payload.ocr_text is not None:
        doc.ocr_text = strip_nul_text(payload.ocr_text)
    if payload.position is not None:
        doc.position = payload.position
    if payload.comments is not None:
        doc.comments_json = strip_nul_json(payload.comments)
    if payload.add_comment and strip_nul_text(payload.add_comment).strip():
        comments = list(doc.comments_json or [])
        comments.append(make_comment(payload.add_comment, page=payload.add_comment_page))
        doc.comments_json = comments
    db.commit()
    return {"document": serialize_document(doc)}


@router.delete("/{course_id}/documents/{doc_id}")
def delete_course_document_endpoint(
    course_id: str,
    doc_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    course = _get_user_course(db, user.id, course_id)
    doc = db.scalar(
        select(CourseDocument).where(
            CourseDocument.id == doc_id,
            CourseDocument.course_id == course_id,
            CourseDocument.user_id == user.id,
        )
    )
    if doc is None:
        raise HTTPException(status_code=404, detail="Document introuvable.")
    soft_delete_document(db, course, doc)
    db.commit()
    return {"deleted": True, "blocks": list(course.blocks_json or [])}


@router.post("/{course_id}/documents/{doc_id}/restore")
def restore_course_document_endpoint(
    course_id: str,
    doc_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    course = _get_user_course(db, user.id, course_id)
    doc = db.scalar(
        select(CourseDocument).where(
            CourseDocument.id == doc_id,
            CourseDocument.course_id == course_id,
            CourseDocument.user_id == user.id,
        )
    )
    if doc is None:
        raise HTTPException(status_code=404, detail="Document introuvable.")
    restore_document(db, course, doc)
    db.commit()
    return {"document": serialize_document(doc), "blocks": list(course.blocks_json or [])}


@router.post("/{course_id}/documents/{doc_id}/reocr")
async def reocr_course_document_endpoint(
    course_id: str,
    doc_id: str,
    request: Request,
    ocr_mode: str = Query(default="auto"),
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    """Relance l'extraction OCR (Mistral OCR 4.1 + Vision Manuscrit) sur un document déjà stocké en base."""
    course = _get_user_course(db, user.id, course_id)
    doc = db.scalar(
        select(CourseDocument).where(
            CourseDocument.id == doc_id,
            CourseDocument.course_id == course.id,
            CourseDocument.user_id == user.id,
        )
    )
    if doc is None or not doc.blob_sha256:
        raise HTTPException(status_code=404, detail="Document introuvable.")
    blob = db.get(CourseDocumentBlob, doc.blob_sha256)
    if blob is None:
        raise HTTPException(status_code=404, detail="Binaire du document absent.")

    settings = get_settings(request)
    ext = await _run_ai_step(
        extract_uploaded_document(
            settings,
            filename=doc.filename,
            mime_type=doc.mime_type,
            content_bytes=blob.content_bytes,
            ocr_mode=ocr_mode,
        )
    )
    doc.ocr_engine = strip_nul_text(ext["ocr_engine"])[:60]
    doc.ocr_text = strip_nul_text(ext["ocr_text"])
    doc.ocr_pages_json = strip_nul_json(ext["ocr_pages"])
    if ext["description_markdown"]:
        doc.description_markdown = strip_nul_text(ext["description_markdown"])
    course.updated_at = now()
    db.commit()
    return {"document": serialize_document(doc)}


@router.get("/{course_id}/documents/{doc_id}/raw")
def download_course_document_raw(
    course_id: str,
    doc_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
) -> Response:
    _get_user_course(db, user.id, course_id, allow_deleted=True)
    doc = db.scalar(
        select(CourseDocument).where(
            CourseDocument.id == doc_id,
            CourseDocument.course_id == course_id,
            CourseDocument.user_id == user.id,
        )
    )
    if doc is None or not doc.blob_sha256:
        raise HTTPException(status_code=404, detail="Binaire du document introuvable.")
    blob = db.get(CourseDocumentBlob, doc.blob_sha256)
    if blob is None:
        raise HTTPException(status_code=404, detail="Binaire absent.")
    raw_bytes = blob.content_bytes or b""
    safe_fname = re.sub(r'["\\\r\n\x00]', "_", (doc.filename or "document").strip())[:180] or "document"
    declared_mime = (doc.mime_type or "application/octet-stream").split(";", 1)[0].strip().lower()
    is_safe_inline = (
        (declared_mime == "application/pdf" and raw_bytes.startswith(b"%PDF-"))
        or (declared_mime == "image/png" and raw_bytes.startswith(b"\x89PNG\r\n\x1a\n"))
        or (declared_mime == "image/jpeg" and raw_bytes.startswith(b"\xff\xd8\xff"))
        or (declared_mime == "image/gif" and raw_bytes[:6] in (b"GIF87a", b"GIF89a"))
        or (declared_mime == "image/webp" and len(raw_bytes) >= 12 and raw_bytes[:4] == b"RIFF" and raw_bytes[8:12] == b"WEBP")
    )
    disposition = "inline" if is_safe_inline else "attachment"
    serve_mime = declared_mime if is_safe_inline else "application/octet-stream"
    return Response(
        content=raw_bytes,
        media_type=serve_mime,
        headers={
            "Content-Disposition": f'{disposition}; filename="{safe_fname}"',
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; frame-ancestors 'self';",
        },
    )


# ── Activités pédagogiques, Page Blanche, Texte Erroné, Q/R ───────────────────


@router.post("/{course_id}/activities")
async def generate_activity_endpoint(
    course_id: str,
    payload: ActivityGenerateRequest,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    course = _get_user_course(db, user.id, course_id)
    settings = get_settings(request)
    docs = _get_course_docs(db, user.id, course.id)
    full_md = compile_course_full_markdown(course, docs)
    override = payload.override_model.strip() or course.vertex_model_override

    _APPENDABLE_LIST_KEYS: dict[str, tuple[str, str]] = {
        "flashcards": ("flashcards", "front"),
        "quiz": ("quiz", "question"),
        "cloze": ("cloze", "text"),
        "qa": ("items", "question"),
    }

    target_art: CourseArtifact | None = None
    existing_items: list[str] = []
    if payload.append_to_artifact_id and payload.kind in _APPENDABLE_LIST_KEYS:
        target_art = db.scalar(
            select(CourseArtifact).where(
                CourseArtifact.id == payload.append_to_artifact_id,
                CourseArtifact.course_id == course.id,
                CourseArtifact.user_id == user.id,
                CourseArtifact.kind == payload.kind,
            )
        )
        if target_art is not None:
            list_key, item_key = _APPENDABLE_LIST_KEYS[payload.kind]
            prev_list = (target_art.payload_json or {}).get(list_key) or []
            existing_items = [str(x.get(item_key, "")).strip() for x in prev_list if isinstance(x, dict) and x.get(item_key)]

    gen = await _run_ai_step(
        generate_course_activity(
            settings,
            course_title=course.title,
            course_markdown=full_md,
            theme=course.theme,
            kind=payload.kind,
            count=payload.count,
            difficulty=payload.difficulty,
            custom_prompt=payload.custom_prompt,
            override_model=override,
            existing_items=existing_items,
        )
    )

    if target_art is not None and payload.kind in _APPENDABLE_LIST_KEYS:
        list_key, item_key = _APPENDABLE_LIST_KEYS[payload.kind]
        prev_payload = dict(target_art.payload_json or {})
        prev_list = list(prev_payload.get(list_key) or [])
        seen = {" ".join(str(x.get(item_key, "")).lower().split()) for x in prev_list if isinstance(x, dict)}
        new_items = list((gen["payload"] or {}).get(list_key) or [])
        added_items: list[dict[str, Any]] = []
        for item in new_items:
            if not isinstance(item, dict):
                continue
            norm = " ".join(str(item.get(item_key, "")).lower().split())
            if not norm or norm in seen:
                continue
            seen.add(norm)
            if payload.kind == "qa":
                item = {**item, "id": f"qa-{len(prev_list) + len(added_items) + 1}"}
            added_items.append(item)
        prev_payload[list_key] = prev_list + added_items
        target_art.payload_json = prev_payload
        target_art.model_used = gen["model_used"]
        target_art.updated_at = now()
        art = target_art
    else:
        art = CourseArtifact(
            course_id=course.id,
            user_id=user.id,
            kind=payload.kind,
            title=f"{payload.kind.replace('_', ' ').title()} · {course.title}"[:240],
            config_json={"count": payload.count, "difficulty": payload.difficulty, "custom_prompt": payload.custom_prompt},
            payload_json=gen["payload"],
            model_used=gen["model_used"],
        )
        db.add(art)

    course.auto_model_last = gen["model_used"]

    srs_added = 0
    if payload.kind == "flashcards" and payload.add_to_srs:
        pairs = [(str(c.get("front", "")), str(c.get("back", ""))) for c in (gen["payload"].get("flashcards") or [])]
        srs_added = len(enqueue_srs_cards(db, course_id=course.id, user_id=user.id, cards=pairs, source_kind="flashcard"))

    db.commit()
    db.refresh(art)
    return {
        "artifact": serialize_artifact(art),
        "routing_reason": gen["routing_reason"],
        "srs_added": srs_added,
    }


@router.delete("/{course_id}/artifacts/{artifact_id}")
def delete_artifact_endpoint(
    course_id: str,
    artifact_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    _get_user_course(db, user.id, course_id)
    art = db.scalar(
        select(CourseArtifact).where(
            CourseArtifact.id == artifact_id,
            CourseArtifact.course_id == course_id,
            CourseArtifact.user_id == user.id,
        )
    )
    if art is None:
        raise HTTPException(status_code=404, detail="Activité introuvable.")
    db.delete(art)
    db.commit()
    return {"deleted": True}


@router.post("/{course_id}/blank-page/evaluate")
async def evaluate_blank_page_endpoint(
    course_id: str,
    payload: BlankPageEvalRequest,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    course = _get_user_course(db, user.id, course_id)
    settings = get_settings(request)
    docs = _get_course_docs(db, user.id, course.id)
    full_md = compile_course_full_markdown(course, docs)
    override = payload.override_model.strip() or course.vertex_model_override

    res = await _run_ai_step(
        evaluate_blank_page(
            settings,
            course_title=course.title,
            course_markdown=full_md,
            theme=course.theme,
            student_text=payload.student_text,
            override_model=override,
        )
    )
    ev = res["evaluation"]
    art = CourseArtifact(
        course_id=course.id,
        user_id=user.id,
        kind="blank_page",
        title=f"Page Blanche · {ev.get('score_pct', 0)}%",
        config_json={},
        payload_json={"student_text": payload.student_text, "evaluation": ev},
        score_pct=float(ev.get("score_pct") or 0),
        model_used=res["model_used"],
    )
    db.add(art)

    srs_added = 0
    if payload.add_missed_to_srs:
        pairs = [(str(s.get("front", "")), str(s.get("back", ""))) for s in (ev.get("srs_suggestions") or [])]
        srs_added = len(enqueue_srs_cards(db, course_id=course.id, user_id=user.id, cards=pairs, source_kind="blank_page"))

    db.commit()
    db.refresh(art)
    return {
        "artifact": serialize_artifact(art),
        "evaluation": ev,
        "srs_added": srs_added,
        "routing_reason": res["routing_reason"],
    }


@router.post("/{course_id}/erroneous-text/{artifact_id}/evaluate")
async def evaluate_erroneous_text_endpoint(
    course_id: str,
    artifact_id: str,
    payload: ErroneousEvalRequest,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    course = _get_user_course(db, user.id, course_id)
    art = db.scalar(
        select(CourseArtifact).where(
            CourseArtifact.id == artifact_id,
            CourseArtifact.course_id == course_id,
            CourseArtifact.user_id == user.id,
        )
    )
    if art is None:
        raise HTTPException(status_code=404, detail="Exercice texte erroné introuvable.")
    settings = get_settings(request)
    override = payload.override_model.strip() or course.vertex_model_override
    res = await _run_ai_step(
        evaluate_erroneous_text_submission(
            settings,
            course_title=course.title,
            theme=course.theme,
            erroneous_payload=art.payload_json or {},
            student_correction=payload.student_correction,
            override_model=override,
        )
    )
    ev = res["evaluation"]
    updated_payload = dict(art.payload_json or {})
    updated_payload["last_submission"] = payload.student_correction
    updated_payload["last_evaluation"] = ev
    art.payload_json = updated_payload
    art.score_pct = float(ev.get("score_pct") or 0)
    art.updated_at = now()
    db.commit()
    return {"evaluation": ev, "artifact": serialize_artifact(art), "routing_reason": res["routing_reason"]}


@router.post("/{course_id}/qa/evaluate")
async def evaluate_qa_endpoint(
    course_id: str,
    payload: QaEvalRequest,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    course = _get_user_course(db, user.id, course_id)
    settings = get_settings(request)
    override = payload.override_model.strip() or course.vertex_model_override
    return await _run_ai_step(
        evaluate_qa_answer(
            settings,
            course_title=course.title,
            theme=course.theme,
            question=payload.question,
            expected_answer=payload.expected_answer,
            student_answer=payload.student_answer,
            override_model=override,
        )
    )


# ── Les 5 Profs IA persistants ────────────────────────────────────────────────


@router.post("/{course_id}/tutors/{persona}/message")
async def send_tutor_message(
    course_id: str,
    persona: str,
    payload: TutorMessageRequest,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    if persona not in TUTOR_PERSONAS:
        raise HTTPException(status_code=400, detail=f"Prof IA inconnu : {persona}")
    course = _get_user_course(db, user.id, course_id)
    settings = get_settings(request)
    docs = _get_course_docs(db, user.id, course.id)
    full_md = compile_course_full_markdown(course, docs)

    thread = db.scalar(
        select(CourseTutorThread).where(
            CourseTutorThread.course_id == course.id,
            CourseTutorThread.user_id == user.id,
            CourseTutorThread.persona == persona,
        )
    )
    if thread is None:
        thread = CourseTutorThread(course_id=course.id, user_id=user.id, persona=persona, messages_json=[])
        db.add(thread)
        db.flush()

    history = list(thread.messages_json or [])
    override = payload.override_model.strip() or course.vertex_model_override
    res = await _run_ai_step(
        reply_as_tutor(
            settings,
            persona=persona,
            course_title=course.title,
            course_markdown=full_md,
            theme=course.theme,
            history=history,
            user_message=payload.message,
            override_model=override,
        )
    )

    ts = now().isoformat()
    history.append({"role": "user", "content": payload.message, "created_at": ts})
    history.append({"role": "assistant", "content": res["reply"], "model_used": res["model_used"], "created_at": now().isoformat()})
    thread.messages_json = history
    thread.model_used = res["model_used"]
    thread.updated_at = now()
    course.auto_model_last = res["model_used"]
    db.commit()
    db.refresh(thread)
    return {"thread": serialize_tutor_thread(thread), "routing_reason": res["routing_reason"]}


@router.delete("/{course_id}/tutors/{persona}")
def reset_tutor_thread(
    course_id: str,
    persona: str,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    _get_user_course(db, user.id, course_id)
    thread = db.scalar(
        select(CourseTutorThread).where(
            CourseTutorThread.course_id == course_id,
            CourseTutorThread.user_id == user.id,
            CourseTutorThread.persona == persona,
        )
    )
    if thread is not None:
        thread.messages_json = []
        thread.updated_at = now()
        db.commit()
    return {"reset": True}


# ── Mode Réciter (Prof qui fait réciter, répéter & juge sur 10 niveaux) ───────


def _extract_recite_state(history: list[dict[str, Any]]) -> tuple[list[str], str]:
    validated: list[str] = []
    seen: set[str] = set()
    current_topic = ""
    for msg in history:
        if msg.get("role") != "assistant":
            continue
        vt = str(msg.get("validated_topic") or "").strip()
        if vt and vt.lower() not in seen:
            seen.add(vt.lower())
            validated.append(vt)
        ct = str(msg.get("current_topic") or "").strip()
        if ct:
            current_topic = ct
    return validated, current_topic


@router.post("/{course_id}/recite")
async def recite_course_turn(
    course_id: str,
    payload: ReciteTurnRequest,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    action = (payload.action or "answer").strip().lower()
    if action not in {"start", "answer", "hint", "skip"}:
        raise HTTPException(status_code=400, detail=f"Action de récitation inconnue : {action}")
    if action == "answer" and not payload.message.strip():
        raise HTTPException(status_code=400, detail="Écris ou dicte ta récitation avant d'envoyer.")

    course = _get_user_course(db, user.id, course_id)
    settings = get_settings(request)
    docs = _get_course_docs(db, user.id, course.id)
    full_md = compile_course_full_markdown(course, docs)

    thread = db.scalar(
        select(CourseTutorThread).where(
            CourseTutorThread.course_id == course.id,
            CourseTutorThread.user_id == user.id,
            CourseTutorThread.persona == RECITE_PERSONA_ID,
        )
    )
    if thread is None:
        thread = CourseTutorThread(
            course_id=course.id,
            user_id=user.id,
            persona=RECITE_PERSONA_ID,
            messages_json=[],
        )
        db.add(thread)
        db.flush()

    history = list(thread.messages_json or [])
    validated_topics, current_topic = _extract_recite_state(history)
    override = payload.override_model.strip() or course.vertex_model_override

    res = await _run_ai_step(
        run_recitation_turn(
            settings,
            course_title=course.title,
            course_markdown=full_md,
            theme=course.theme,
            history=history,
            user_message=payload.message.strip(),
            difficulty_level=payload.difficulty_level,
            strictness_level=payload.strictness_level,
            action=action,
            validated_topics=validated_topics,
            current_topic=current_topic,
            override_model=override,
        )
    )

    ts = now().isoformat()
    if action == "answer":
        history.append(
            {
                "role": "user",
                "content": strip_nul_text(payload.message.strip()),
                "action": "answer",
                "difficulty_level": payload.difficulty_level,
                "strictness_level": payload.strictness_level,
                "created_at": ts,
            }
        )
    elif action == "hint":
        history.append(
            {
                "role": "user",
                "content": "Peux-tu me donner un indice ?",
                "action": "hint",
                "difficulty_level": payload.difficulty_level,
                "strictness_level": payload.strictness_level,
                "created_at": ts,
            }
        )
    elif action == "skip":
        history.append(
            {
                "role": "user",
                "content": "Je passe cette notion, montre-moi la réponse et passe à la suivante.",
                "action": "skip",
                "difficulty_level": payload.difficulty_level,
                "strictness_level": payload.strictness_level,
                "created_at": ts,
            }
        )

    history.append(
        strip_nul_json(
            {
                "role": "assistant",
                "content": res["reply"],
                "verdict": res["verdict"],
                "score_pct": res["score_pct"],
                "current_topic": res["current_topic"],
                "validated_topic": res["validated_topic"],
                "missing_points": res["missing_points"],
                "question_style": res.get("question_style", "precise"),
                "difficulty_level": payload.difficulty_level,
                "strictness_level": payload.strictness_level,
                "model_used": res["model_used"],
                "created_at": now().isoformat(),
            }
        )
    )

    thread.messages_json = history
    thread.model_used = res["model_used"]
    thread.updated_at = now()
    course.auto_model_last = res["model_used"]
    db.commit()
    db.refresh(thread)

    updated_validated, updated_current = _extract_recite_state(history)
    return {
        "thread": serialize_tutor_thread(thread),
        "verdict": res["verdict"],
        "score_pct": res["score_pct"],
        "current_topic": updated_current,
        "validated_topics": updated_validated,
        "missing_points": res["missing_points"],
        "question_style": res.get("question_style", "precise"),
        "routing_reason": res["routing_reason"],
    }


@router.delete("/{course_id}/recite")
def reset_recite_session(
    course_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    _get_user_course(db, user.id, course_id)
    thread = db.scalar(
        select(CourseTutorThread).where(
            CourseTutorThread.course_id == course_id,
            CourseTutorThread.user_id == user.id,
            CourseTutorThread.persona == RECITE_PERSONA_ID,
        )
    )
    if thread is not None:
        thread.messages_json = []
        thread.updated_at = now()
        db.commit()
    return {"reset": True}


# ── Passerelle Slides (PresentationStudio) & Export Super HTML ────────────────


@router.post("/{course_id}/slides")
async def create_slides_from_course(
    course_id: str,
    payload: SlidesGenerateRequest,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    """Génère un storyboard structuré complet + Bible Visuelle (et prépare le rendu 16:9) directement depuis le cours."""
    course = _get_user_course(db, user.id, course_id)
    settings = get_settings(request)
    docs = _get_course_docs(db, user.id, course.id)
    full_md = compile_course_full_markdown(course, docs)

    route = await _run_ai_step(
        route_vertex_model(
            settings,
            title=course.title,
            excerpt=full_md[:1200],
            theme_hint=course.theme,
            activity="course",
            override_model=course.vertex_model_override,
        )
    )
    render_mode = "hybrid" if payload.mode == "text_only" else "visual_deck"
    deck_format = payload.deck_format if payload.deck_format in {"presenter", "detailed"} else "detailed"
    length_preset = payload.length_preset if payload.length_preset in {"short", "standard", "long"} else "standard"
    style_id = payload.style_preset if payload.style_preset in STYLE_PRESETS_BY_ID else "notebook_editorial"
    custom_style = strip_nul_text(payload.custom_style).strip()[:1200]
    user_prompt = strip_nul_text(
        payload.prompt
        or f"Présentation pédagogique claire, rigoureuse et fidèle au cours « {course.title} » ({course.theme}{f', niveau {course.class_level}' if course.class_level else ''})."
    ).strip()

    chosen_text_model = resolve_preferred_text_model(settings, PREFERRED_STORYBOARD_TEXT_MODEL)
    chosen_image_model = "" if payload.mode == "text_only" else resolve_preferred_image_model(settings, payload.image_model or None)

    corpus = (
        f"=== COURS DE RÉVISION : {course.title} ({course.theme}"
        f"{f' · {course.class_level}' if course.class_level else ''}) ===\n\n"
        f"{full_md[:42000]}"
    )

    plan_data = await _run_ai_step(
        generate_presentation_plan(
            settings,
            prompt=user_prompt,
            corpus=corpus,
            render_mode=render_mode,
            deck_format=deck_format,
            length_preset=length_preset,
            style_preset=style_id,
            custom_style=custom_style,
            language="fr",
            text_model=chosen_text_model,
            reasoning_effort=DEFAULT_STORYBOARD_REASONING_EFFORT,
        )
    )

    pres = Presentation(
        user_id=user.id,
        title=strip_nul_text(plan_data.get("title") or f"Slides · {course.title}")[:240],
        subtitle=strip_nul_text(
            plan_data.get("subtitle") or f"{course.theme}{f' · {course.class_level}' if course.class_level else ''}"
        )[:300],
        prompt=user_prompt[:4000],
        render_mode=render_mode,
        deck_format=deck_format,
        length_preset=length_preset,
        style_preset=style_id,
        custom_style=custom_style,
        language="fr",
        text_model=chosen_text_model,
        image_model=chosen_image_model,
        status="ready" if payload.mode == "text_only" else "draft_plan",
        visual_bible=strip_nul_json(plan_data.get("visual_bible") or {}),
        sources_meta=[{"kind": "course", "course_id": course.id, "title": course.title, "mode": payload.mode}],
    )
    db.add(pres)
    db.flush()

    planned_slides = list(plan_data.get("slides") or [])[:MAX_SLIDES_COUNT]
    for idx, s in enumerate(planned_slides):
        slide = PresentationSlide(
            presentation_id=pres.id,
            position=idx,
            slide_type=str(s.get("slide_type") or ("cover" if idx == 0 else "bullets"))[:40],
            title=strip_nul_text(s.get("title") or f"Slide {idx + 1}")[:240],
            subtitle=strip_nul_text(s.get("subtitle") or "")[:300],
            category=strip_nul_text(s.get("category") or course.theme)[:80],
            content_json=strip_nul_json(s.get("content_json") or {}),
            speaker_notes=strip_nul_text(s.get("speaker_notes") or "")[:4000],
            image_prompt="" if payload.mode == "text_only" else strip_nul_text(s.get("image_prompt") or "")[:3000],
            image_status="skipped" if payload.mode == "text_only" else "pending",
        )
        db.add(slide)

    art = CourseArtifact(
        course_id=course.id,
        user_id=user.id,
        kind="presentation_link",
        title=strip_nul_text(
            f"Slides ({'Textuel' if payload.mode == 'text_only' else 'Planches 16:9'}) · {course.title}"
        )[:240],
        config_json={
            "mode": payload.mode,
            "deck_format": deck_format,
            "length_preset": length_preset,
            "style_preset": style_id,
            "prompt": user_prompt,
            "render_mode": render_mode,
        },
        payload_json={
            "presentation_id": pres.id,
            "mode": payload.mode,
            "slides_count": len(planned_slides),
            "style_preset": style_id,
            "deck_format": deck_format,
        },
        model_used=chosen_text_model,
    )
    db.add(art)
    db.commit()
    db.refresh(art)

    loaded_pres = db.scalar(
        select(Presentation)
        .options(selectinload(Presentation.slides).selectinload(PresentationSlide.generated_image))
        .where(Presentation.id == pres.id, Presentation.user_id == user.id)
    )
    return {
        "presentation_id": pres.id,
        "presentation": presentation_detail_json(loaded_pres) if loaded_pres else None,
        "render_mode": render_mode,
        "mode": payload.mode,
        "artifact": serialize_artifact(art),
        "routing_reason": route["reason"],
    }


@router.post("/{course_id}/super-html")
def export_course_super_html(
    course_id: str,
    payload: SuperHtmlRequest,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
) -> HTMLResponse:
    course = _get_user_course(db, user.id, course_id)
    docs = _get_course_docs(db, user.id, course.id)
    artifacts = db.scalars(
        select(CourseArtifact)
        .where(CourseArtifact.course_id == course.id, CourseArtifact.user_id == user.id)
        .order_by(CourseArtifact.updated_at.desc())
    ).all()
    from ..page_runtime import INLINE_HTML_SANDBOX_CSP, inject_sandbox_storage_shim

    html_str = inject_sandbox_storage_shim(
        build_course_super_html(
            db,
            course=course,
            documents=docs,
            artifacts=artifacts,
            options=payload.model_dump(),
        )
    )
    return HTMLResponse(
        content=html_str,
        headers={
            "Content-Disposition": f'inline; filename="{course.id[:8]}-super-cours.html"',
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": INLINE_HTML_SANDBOX_CSP,
        },
    )
