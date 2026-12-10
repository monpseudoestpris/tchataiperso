from __future__ import annotations

import asyncio
import re
import unicodedata
from pathlib import Path
from uuid import uuid4

from fastapi import APIRouter, Depends, File, HTTPException, Request, Response, UploadFile
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.orm import selectinload, sessionmaker

from .. import providers
from ..config import Settings
from ..deps import claim, current_user, get_sessions, get_settings, get_upload_dir
from ..documents import extract_document, inspect_document
from ..google_cloud import ProviderError
from ..models import Attachment, Presentation, PresentationSlide, User, now
from ..presentation_export import build_presentation_pdf_bytes, build_standalone_presentation_html
from ..presentation_studio import (
    MAX_SLIDES_COUNT,
    PREFERRED_NANO_BANANA_PRO_ID,
    PRESENTATION_FORMATS,
    PRESENTATION_LENGTHS,
    PRESENTATION_STYLE_PRESETS,
    STYLE_PRESETS_BY_ID,
    compile_presentation_sources,
    generate_and_store_slide_image,
    generate_presentation_plan,
    resolve_preferred_image_model,
    resolve_preferred_text_model,
    stream_render_presentation_images,
    validate_image_model_access,
)
from ..schemas import (
    PresentationCreateOrPlanRequest,
    PresentationRegenerateSlideRequest,
    PresentationRenderRequest,
    PresentationSlideCreateRequest,
    PresentationSlidesReorderRequest,
    PresentationSlideUpdateRequest,
    PresentationUpdateRequest,
)
from ..serializers import (
    attachment_json,
    presentation_detail_json,
    presentation_slide_json,
    presentation_summary_json,
    sse,
)

router = APIRouter(tags=["presentations"])

_ALLOWED_SOURCE_EXTS = {".pdf", ".docx", ".doc", ".txt", ".md", ".csv", ".json"}
_INLINE_HTML_CSP = (
    "sandbox allow-scripts allow-modals allow-popups allow-downloads; "
    "default-src 'none'; img-src 'self' data: blob:; style-src 'unsafe-inline'; "
    "script-src 'unsafe-inline'; font-src 'self' data:; form-action 'none'; frame-ancestors 'self';"
)


def _ascii_filename(title: str, fallback: str = "presentation") -> str:
    norm = unicodedata.normalize("NFKD", title or "").encode("ascii", "ignore").decode("ascii")
    cleaned = re.sub(r"[^a-zA-Z0-9_-]+", "-", norm).strip("-")[:48]
    return cleaned or fallback


def _load_owned_presentation(db, presentation_id: str, user_id: str) -> Presentation:
    pres = db.scalar(
        select(Presentation)
        .options(selectinload(Presentation.slides).selectinload(PresentationSlide.generated_image))
        .where(Presentation.id == presentation_id, Presentation.user_id == user_id)
        .execution_options(populate_existing=True)
    )
    if not pres:
        raise HTTPException(404, "Présentation introuvable.")
    return pres


def _create_presentation_from_plan_data(
    db,
    *,
    user_id: str,
    body: PresentationCreateOrPlanRequest,
    plan_data: dict,
    sources_meta: list[dict],
    resolved_text_model: str,
    resolved_image_model: str,
    initial_status: str,
) -> Presentation:
    style_id = body.style_preset if body.style_preset in STYLE_PRESETS_BY_ID else "notebook_editorial"
    pres = Presentation(
        user_id=user_id,
        title=(body.title.strip() or plan_data["title"])[:240],
        subtitle=plan_data.get("subtitle", "")[:300],
        prompt=body.prompt.strip(),
        render_mode=body.render_mode,
        deck_format=body.deck_format,
        length_preset=body.length_preset,
        style_preset=style_id,
        custom_style=body.custom_style.strip(),
        language=body.language.strip(),
        text_model=resolved_text_model,
        image_model=resolved_image_model,
        status=initial_status,
        visual_bible=plan_data.get("visual_bible") or {},
        sources_meta=sources_meta,
    )
    db.add(pres)
    db.flush()
    for idx, s in enumerate(plan_data["slides"][:MAX_SLIDES_COUNT]):
        db.add(
            PresentationSlide(
                presentation_id=pres.id,
                position=idx,
                slide_type=s["slide_type"],
                title=s["title"],
                subtitle=s.get("subtitle", ""),
                category=s.get("category", ""),
                content_json=s.get("content_json") or {},
                speaker_notes=s.get("speaker_notes", ""),
                image_prompt=s.get("image_prompt", ""),
                image_status="pending",
            )
        )
    db.commit()
    return _load_owned_presentation(db, pres.id, user_id)


@router.get("/api/presentations/presets")
def get_presentation_presets(
    settings: Settings = Depends(get_settings),
    _user: User = Depends(current_user),
):
    return {
        "styles": PRESENTATION_STYLE_PRESETS,
        "formats": PRESENTATION_FORMATS,
        "lengths": PRESENTATION_LENGTHS,
        "preferred_image_model": resolve_preferred_image_model(settings, None),
        "nano_banana_pro_id": PREFERRED_NANO_BANANA_PRO_ID,
        "preferred_text_model": resolve_preferred_text_model(settings, None),
    }


@router.post("/api/presentations/upload-source", status_code=201)
async def upload_presentation_source(
    request: Request,
    file: UploadFile = File(...),
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
    sessions: sessionmaker = Depends(get_sessions),
):
    upload_dir = get_upload_dir(request)
    max_bytes = settings.max_upload_mb * 1024 * 1024
    try:
        content = await file.read(max_bytes + 1)
    finally:
        await file.close()
    if len(content) > max_bytes:
        raise HTTPException(413, f"Fichier limité à {settings.max_upload_mb} Mo.")
    if not content:
        raise HTTPException(422, "Fichier vide.")

    filename = Path((file.filename or "source.txt").replace("\\", "/")).name[:255]
    suffix = Path(filename).suffix.lower()
    if suffix not in _ALLOWED_SOURCE_EXTS:
        raise HTTPException(415, "Formats de source acceptés : PDF, DOCX, DOC, TXT, MD, CSV, JSON.")

    try:
        mime, extracted, extraction = await extract_document(settings, content, filename, mode="auto")
    except HTTPException as exc:
        # Repli local transparent sur PDF nativement textuel lorsque MISTRAL_API_KEY n'est pas configurée
        if suffix == ".pdf" and exc.status_code == 422 and "MISTRAL_API_KEY" in str(exc.detail):
            mime, extracted = await asyncio.to_thread(inspect_document, content, filename)
            if not extracted.strip():
                raise
            extraction = None
        else:
            raise
    except providers.ProviderError as exc:
        raise HTTPException(502, str(exc)) from exc

    storage_name = str(uuid4())
    path = upload_dir / storage_name
    path.write_bytes(content)
    try:
        with sessions() as db:
            att = Attachment(
                user_id=user.id,
                filename=filename,
                mime_type=mime,
                size=len(content),
                storage_name=storage_name,
                extracted_text=extracted,
                extraction=extraction,
            )
            db.add(att)
            db.commit()
            db.refresh(att)
            return attachment_json(att)
    except Exception:
        path.unlink(missing_ok=True)
        raise


@router.get("/api/presentations")
def list_presentations(
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
):
    with sessions() as db:
        rows = list(
            db.scalars(
                select(Presentation)
                .options(selectinload(Presentation.slides).selectinload(PresentationSlide.generated_image))
                .where(Presentation.user_id == user.id)
                .order_by(Presentation.updated_at.desc(), Presentation.created_at.desc())
            )
        )
        return [presentation_summary_json(item) for item in rows]


@router.get("/api/presentations/{presentation_id}")
def get_presentation(
    presentation_id: str,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
):
    with sessions() as db:
        pres = _load_owned_presentation(db, presentation_id, user.id)
        return presentation_detail_json(pres)


@router.patch("/api/presentations/{presentation_id}")
def update_presentation(
    presentation_id: str,
    body: PresentationUpdateRequest,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
    sessions: sessionmaker = Depends(get_sessions),
):
    with sessions() as db:
        pres = _load_owned_presentation(db, presentation_id, user.id)
        if body.title is not None:
            pres.title = body.title.strip()[:240]
        if body.subtitle is not None:
            pres.subtitle = body.subtitle.strip()[:300]
        if body.render_mode is not None:
            pres.render_mode = body.render_mode
        if body.style_preset is not None and body.style_preset in STYLE_PRESETS_BY_ID:
            pres.style_preset = body.style_preset
        if body.custom_style is not None:
            pres.custom_style = body.custom_style.strip()[:1200]
        if body.image_model is not None and body.image_model.strip():
            validate_image_model_access(settings, body.image_model.strip())
            pres.image_model = body.image_model.strip()
        pres.updated_at = now()
        db.commit()
        return presentation_detail_json(_load_owned_presentation(db, presentation_id, user.id))


@router.delete("/api/presentations/{presentation_id}", status_code=204)
def delete_presentation(
    presentation_id: str,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
):
    with sessions() as db:
        pres = db.scalar(
            select(Presentation).where(Presentation.id == presentation_id, Presentation.user_id == user.id)
        )
        if not pres:
            raise HTTPException(404, "Présentation introuvable.")
        db.delete(pres)
        db.commit()
    return Response(status_code=204)


@router.post("/api/presentations/plan", status_code=201)
async def create_presentation_plan_endpoint(
    body: PresentationCreateOrPlanRequest,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
    sessions: sessionmaker = Depends(get_sessions),
):
    resolved_text = resolve_preferred_text_model(settings, body.text_model)
    resolved_img = resolve_preferred_image_model(settings, body.image_model)
    with sessions() as db:
        corpus, sources_meta = compile_presentation_sources(
            db,
            user_id=user.id,
            prompt=body.prompt,
            text_blocks=[b.model_dump() for b in body.text_blocks],
            attachment_ids=body.attachment_ids,
            visual_doc_ids=body.visual_doc_ids,
            saved_video_ids=body.saved_video_ids,
        )
    try:
        plan_data = await generate_presentation_plan(
            settings,
            prompt=body.prompt,
            corpus=corpus,
            render_mode=body.render_mode,
            deck_format=body.deck_format,
            length_preset=body.length_preset,
            style_preset=body.style_preset,
            custom_style=body.custom_style,
            language=body.language,
            text_model=resolved_text,
        )
    except ProviderError as exc:
        raise HTTPException(502, str(exc)) from exc

    with sessions() as db:
        pres = _create_presentation_from_plan_data(
            db,
            user_id=user.id,
            body=body,
            plan_data=plan_data,
            sources_meta=sources_meta,
            resolved_text_model=resolved_text,
            resolved_image_model=resolved_img,
            initial_status="draft_plan",
        )
        return presentation_detail_json(pres)


@router.post("/api/presentations/generate-stream")
async def generate_presentation_full_stream(
    body: PresentationCreateOrPlanRequest,
    request: Request,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
    sessions: sessionmaker = Depends(get_sessions),
):
    upload_dir = get_upload_dir(request)
    resolved_text = resolve_preferred_text_model(settings, body.text_model)
    resolved_img = resolve_preferred_image_model(settings, body.image_model)
    validate_image_model_access(settings, resolved_img)

    with sessions() as db:
        corpus, sources_meta = compile_presentation_sources(
            db,
            user_id=user.id,
            prompt=body.prompt,
            text_blocks=[b.model_dump() for b in body.text_blocks],
            attachment_ids=body.attachment_ids,
            visual_doc_ids=body.visual_doc_ids,
            saved_video_ids=body.saved_video_ids,
        )

    async def _event_stream():
        lock = claim(request, user.id, "presentation-studio")
        await lock.acquire()
        try:
            yield sse("status", {"stage": "planning", "message": "Analyse des sources et conception du plan..."})
            plan_data = await generate_presentation_plan(
                settings,
                prompt=body.prompt,
                corpus=corpus,
                render_mode=body.render_mode,
                deck_format=body.deck_format,
                length_preset=body.length_preset,
                style_preset=body.style_preset,
                custom_style=body.custom_style,
                language=body.language,
                text_model=resolved_text,
            )
            with sessions() as db:
                pres = _create_presentation_from_plan_data(
                    db,
                    user_id=user.id,
                    body=body,
                    plan_data=plan_data,
                    sources_meta=sources_meta,
                    resolved_text_model=resolved_text,
                    resolved_image_model=resolved_img,
                    initial_status="generating",
                )
                pres_id = pres.id
                plan_json = presentation_detail_json(pres)
            yield sse("plan_ready", {"presentation": plan_json})

            async for ev in stream_render_presentation_images(
                settings,
                sessions,
                upload_dir,
                user_id=user.id,
                presentation_id=pres_id,
                only_missing=False,
                override_image_model=resolved_img,
            ):
                ev_type = ev.get("type", "status")
                yield sse(ev_type, ev)
        except (ProviderError, HTTPException) as exc:
            msg = exc.detail if isinstance(exc, HTTPException) else str(exc)
            yield sse("error", {"message": str(msg)})
        finally:
            lock.release()

    return StreamingResponse(
        _event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.post("/api/presentations/{presentation_id}/render-stream")
async def render_existing_presentation_stream(
    presentation_id: str,
    body: PresentationRenderRequest,
    request: Request,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
    sessions: sessionmaker = Depends(get_sessions),
):
    upload_dir = get_upload_dir(request)
    with sessions() as db:
        pres = _load_owned_presentation(db, presentation_id, user.id)
        active_img = resolve_preferred_image_model(settings, body.image_model or pres.image_model)
        validate_image_model_access(settings, active_img)

    async def _event_stream():
        lock = claim(request, user.id, "presentation-studio")
        await lock.acquire()
        try:
            async for ev in stream_render_presentation_images(
                settings,
                sessions,
                upload_dir,
                user_id=user.id,
                presentation_id=presentation_id,
                only_missing=body.only_missing,
                override_image_model=active_img,
            ):
                yield sse(ev.get("type", "status"), ev)
        except (ProviderError, HTTPException) as exc:
            msg = exc.detail if isinstance(exc, HTTPException) else str(exc)
            yield sse("error", {"message": str(msg)})
        finally:
            lock.release()

    return StreamingResponse(
        _event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.post("/api/presentations/{presentation_id}/slides", status_code=201)
def add_presentation_slide(
    presentation_id: str,
    body: PresentationSlideCreateRequest,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
):
    with sessions() as db:
        pres = _load_owned_presentation(db, presentation_id, user.id)
        if len(pres.slides) >= MAX_SLIDES_COUNT:
            raise HTTPException(422, f"Limite de {MAX_SLIDES_COUNT} diapositives atteinte.")
        next_pos = len(pres.slides)
        slide = PresentationSlide(
            presentation_id=pres.id,
            position=next_pos,
            slide_type=body.slide_type,
            title=body.title.strip()[:240],
            subtitle=body.subtitle.strip()[:280],
            category=body.category.strip()[:80],
            content_json=body.content_json or {},
            speaker_notes=body.speaker_notes.strip()[:4000],
            image_prompt=(body.image_prompt.strip() or f"Composition 16:9 illustrant « {body.title.strip()} ».")[:3000],
            image_status="pending",
        )
        db.add(slide)
        pres.updated_at = now()
        db.commit()
        return presentation_detail_json(_load_owned_presentation(db, presentation_id, user.id))


@router.patch("/api/presentations/{presentation_id}/slides/{slide_id}")
def update_presentation_slide_endpoint(
    presentation_id: str,
    slide_id: str,
    body: PresentationSlideUpdateRequest,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
):
    with sessions() as db:
        pres = _load_owned_presentation(db, presentation_id, user.id)
        target = next((s for s in pres.slides if s.id == slide_id), None)
        if not target:
            raise HTTPException(404, "Diapositive introuvable.")
        if body.slide_type is not None:
            target.slide_type = body.slide_type
        if body.title is not None:
            target.title = body.title.strip()[:240]
        if body.subtitle is not None:
            target.subtitle = body.subtitle.strip()[:280]
        if body.category is not None:
            target.category = body.category.strip()[:80]
        if body.content_json is not None:
            target.content_json = body.content_json
        if body.speaker_notes is not None:
            target.speaker_notes = body.speaker_notes.strip()[:4000]
        if body.image_prompt is not None:
            target.image_prompt = body.image_prompt.strip()[:3000]
        target.updated_at = now()
        pres.updated_at = now()
        db.commit()
        refreshed = _load_owned_presentation(db, presentation_id, user.id)
        updated_slide = next((s for s in refreshed.slides if s.id == slide_id), target)
        return presentation_slide_json(updated_slide)


@router.delete("/api/presentations/{presentation_id}/slides/{slide_id}")
def delete_presentation_slide_endpoint(
    presentation_id: str,
    slide_id: str,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
):
    with sessions() as db:
        pres = _load_owned_presentation(db, presentation_id, user.id)
        if len(pres.slides) <= 1:
            raise HTTPException(422, "Une présentation doit conserver au moins une diapositive.")
        target = next((s for s in pres.slides if s.id == slide_id), None)
        if not target:
            raise HTTPException(404, "Diapositive introuvable.")
        remaining = [s for s in pres.slides if s.id != slide_id]
        db.delete(target)
        db.flush()
        for idx, s in enumerate(remaining):
            s.position = 1000 + idx
        db.flush()
        for idx, s in enumerate(remaining):
            s.position = idx
        pres.updated_at = now()
        db.commit()
        return presentation_detail_json(_load_owned_presentation(db, presentation_id, user.id))


@router.post("/api/presentations/{presentation_id}/slides/reorder")
def reorder_presentation_slides(
    presentation_id: str,
    body: PresentationSlidesReorderRequest,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
):
    with sessions() as db:
        pres = _load_owned_presentation(db, presentation_id, user.id)
        by_id = {s.id: s for s in pres.slides}
        if set(body.slide_ids) != set(by_id.keys()):
            raise HTTPException(422, "La liste fournie doit contenir exactement toutes les diapositives de la présentation.")
        for idx, sid in enumerate(body.slide_ids):
            by_id[sid].position = 1000 + idx
        db.flush()
        for idx, sid in enumerate(body.slide_ids):
            by_id[sid].position = idx
        pres.updated_at = now()
        db.commit()
        return presentation_detail_json(_load_owned_presentation(db, presentation_id, user.id))


@router.post("/api/presentations/{presentation_id}/slides/{slide_id}/regenerate")
async def regenerate_single_slide_endpoint(
    presentation_id: str,
    slide_id: str,
    body: PresentationRegenerateSlideRequest,
    request: Request,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
    sessions: sessionmaker = Depends(get_sessions),
):
    upload_dir = get_upload_dir(request)
    lock = claim(request, user.id, "presentation-studio")
    await lock.acquire()
    try:
        return await generate_and_store_slide_image(
            settings,
            sessions,
            upload_dir,
            user_id=user.id,
            presentation_id=presentation_id,
            slide_id=slide_id,
            override_prompt=body.image_prompt,
            override_model=body.image_model,
        )
    except ProviderError as exc:
        raise HTTPException(502, str(exc)) from exc
    finally:
        lock.release()


@router.get("/api/presentations/{presentation_id}/pdf")
def export_presentation_pdf(
    presentation_id: str,
    request: Request,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
):
    upload_dir = get_upload_dir(request)
    with sessions() as db:
        pres = _load_owned_presentation(db, presentation_id, user.id)
        pdf_bytes = build_presentation_pdf_bytes(pres, upload_dir)
        fname = f"{_ascii_filename(pres.title, 'presentation')}.pdf"
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{fname}"',
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.get("/api/presentations/{presentation_id}/html")
def export_presentation_html(
    presentation_id: str,
    request: Request,
    download: bool = False,
    pdf: bool = False,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
):
    upload_dir = get_upload_dir(request)
    with sessions() as db:
        pres = _load_owned_presentation(db, presentation_id, user.id)
        html_doc = build_standalone_presentation_html(
            pres,
            upload_dir,
            inline_images=bool(download or pdf),
            auto_print=bool(pdf),
        )
        fname = f"{_ascii_filename(pres.title, 'presentation')}-slides.html"

    headers = {
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
    }
    if download:
        headers["Content-Disposition"] = f'attachment; filename="{fname}"'
    else:
        headers["Content-Security-Policy"] = _INLINE_HTML_CSP

    return Response(content=html_doc, media_type="text/html; charset=utf-8", headers=headers)
