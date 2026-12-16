from __future__ import annotations

from pathlib import Path
import re
import shutil
from typing import Any
import uuid

from fastapi import APIRouter, Body, Depends, HTTPException, Response, status
from fastapi.responses import FileResponse
from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.flashback.ai import AiProviderError, VertexGenAiAdapter
from app.flashback.deps import (
    CurrentUser,
    FlashbackSettingsAdapter,
    get_fb_db_session,
    get_fb_settings,
    get_fb_vertex,
    require_current_user,
)
from app.flashback.models import FbTheme
from app.flashback.models_learning import FbAudioBriefing, FbOralRehearsal, FbSlideDeck
from app.flashback.studio_engine import (
    SlideFormatKind,
    SlideStyleMode,
    evaluate_oral_presentation_rehearsal,
    generate_theme_audio_briefing,
    generate_theme_slide_deck,
    regenerate_slide_deck_image,
)
from app.flashback.studio_exporters import (
    export_slide_deck_to_pdf_bytes,
    export_slide_deck_to_pptx_bytes,
)
from app.models import GeneratedImage, Presentation, PresentationSlide

router = APIRouter(prefix="/api/flashback/studio", tags=["flashback-studio"])

_BULLET_BOLD_RE = re.compile(r"^\s*\*\*(.+?)\*\*\s*[:—-]\s*(.+)$")
_BULLET_COLON_RE = re.compile(r"^\s*([^:]{2,56})\s*:\s*(.+)$")


class CreateSlideDeckRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    slide_style_mode: SlideStyleMode = "notebooklm_visual"
    format_kind: SlideFormatKind = "pitch_5m"
    visual_style: str = Field(default="auto", max_length=40)
    custom_style_prompt: str = Field(default="", max_length=400)
    focus_prompt: str = Field(default="", max_length=600)
    min_slides: int | None = Field(default=None, ge=3, le=30)
    max_slides: int | None = Field(default=None, ge=3, le=30)
    defer_images: bool = False

    @model_validator(mode="after")
    def _check_slide_range(self) -> "CreateSlideDeckRequest":
        if (
            self.min_slides is not None
            and self.max_slides is not None
            and self.min_slides > self.max_slides
        ):
            raise ValueError("Le nombre minimum de slides doit être inférieur ou égal au maximum.")
        return self


class RehearsalSubmitRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    spoken_transcript: str = Field(..., min_length=5, max_length=100_000)
    duration_seconds: int = Field(..., ge=5, le=7_200)


class RegenerateSlideImageRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    visual_style: str = Field(default="auto", max_length=40)
    custom_style_prompt: str = Field(default="", max_length=400)


def _user_scoped_derived_path(
    settings: FlashbackSettingsAdapter,
    user_id: str,
    rel_path: str,
) -> Path | None:
    """Résout un chemin dérivé en refusant toute sortie du dossier de l'utilisateur."""
    if not rel_path or ".." in rel_path or rel_path.startswith(("/", "\\")):
        return None
    derived_root = settings.derived_storage_dir.resolve()
    user_root = (derived_root / user_id).resolve()
    candidate = (derived_root / rel_path).resolve()
    return candidate if candidate.is_relative_to(user_root) and candidate != user_root else None


def _ensure_theme_owned(db: Session, *, theme_id: str, user_id: str) -> None:
    exists = db.execute(
        select(FbTheme.id).where(
            FbTheme.id == theme_id,
            FbTheme.user_id == user_id,
            FbTheme.deleted_at.is_(None),
        )
    ).scalar_one_or_none()
    if exists is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Thème introuvable.")


@router.get("/themes/{theme_id}/podcasts")
def list_theme_podcasts(
    theme_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    _ensure_theme_owned(db, theme_id=theme_id, user_id=current_user.id)
    items = (
        db.execute(
            select(FbAudioBriefing)
            .where(
                FbAudioBriefing.user_id == current_user.id,
                FbAudioBriefing.theme_id == theme_id,
            )
            .order_by(FbAudioBriefing.created_at.desc())
        )
        .scalars()
        .all()
    )
    return {"podcasts": [_serialize_podcast(p) for p in items]}


@router.post("/themes/{theme_id}/podcast", status_code=status.HTTP_201_CREATED)
@router.post("/themes/{theme_id}/podcasts", status_code=status.HTTP_201_CREATED)
def create_theme_podcast_endpoint(
    theme_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    db: Session = Depends(get_fb_db_session),
    vertex: VertexGenAiAdapter = Depends(get_fb_vertex),
) -> dict[str, Any]:
    try:
        briefing = generate_theme_audio_briefing(
            db,
            user_id=current_user.id,
            theme_id=theme_id,
            settings=settings,
            vertex=vertex,
        )
    except AiProviderError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return _serialize_podcast(briefing)


@router.get("/podcasts/{podcast_id}/audio")
def stream_podcast_audio_file(
    podcast_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    db: Session = Depends(get_fb_db_session),
) -> FileResponse:
    briefing = db.execute(
        select(FbAudioBriefing).where(
            FbAudioBriefing.id == podcast_id,
            FbAudioBriefing.user_id == current_user.id,
        )
    ).scalar_one_or_none()
    if briefing is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Podcast introuvable.")

    candidate = _user_scoped_derived_path(settings, current_user.id, briefing.audio_storage_path)
    if candidate is None or not candidate.is_file():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Fichier audio absent."
        )

    return FileResponse(
        path=candidate,
        media_type="audio/wav",
        headers={"X-Content-Type-Options": "nosniff"},
    )


@router.get("/themes/{theme_id}/slides")
def list_theme_slide_decks(
    theme_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    _ensure_theme_owned(db, theme_id=theme_id, user_id=current_user.id)
    decks = (
        db.execute(
            select(FbSlideDeck)
            .where(
                FbSlideDeck.user_id == current_user.id,
                FbSlideDeck.theme_id == theme_id,
            )
            .order_by(FbSlideDeck.created_at.desc())
        )
        .scalars()
        .all()
    )
    return {"slide_decks": [_serialize_deck(d) for d in decks]}


@router.post("/themes/{theme_id}/slides", status_code=status.HTTP_201_CREATED)
def create_theme_slide_deck_endpoint(
    theme_id: str,
    payload: CreateSlideDeckRequest = Body(default_factory=CreateSlideDeckRequest),
    current_user: CurrentUser = Depends(require_current_user),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    db: Session = Depends(get_fb_db_session),
    vertex: VertexGenAiAdapter = Depends(get_fb_vertex),
) -> dict[str, Any]:
    try:
        deck = generate_theme_slide_deck(
            db,
            user_id=current_user.id,
            theme_id=theme_id,
            slide_style_mode=payload.slide_style_mode,
            format_kind=payload.format_kind,
            settings=settings,
            vertex=vertex,
            visual_style=payload.visual_style,
            custom_style_prompt=payload.custom_style_prompt,
            min_slides=payload.min_slides,
            max_slides=payload.max_slides,
            focus_prompt=payload.focus_prompt,
            defer_images=payload.defer_images,
        )
    except AiProviderError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return _serialize_deck(deck)


@router.delete("/slides/{deck_id}")
def delete_slide_deck(
    deck_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    """Supprime un jeu de slides (et ses répétitions orales + images) de l'utilisateur courant."""
    deck = db.execute(
        select(FbSlideDeck).where(
            FbSlideDeck.id == deck_id,
            FbSlideDeck.user_id == current_user.id,
        )
    ).scalar_one_or_none()
    if deck is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Jeu de slides introuvable."
        )
    db.execute(
        delete(FbOralRehearsal).where(
            FbOralRehearsal.slide_deck_id == deck.id,
            FbOralRehearsal.user_id == current_user.id,
        )
    )
    db.delete(deck)
    db.flush()
    images_dir = _user_scoped_derived_path(
        settings, current_user.id, f"{current_user.id}/slides/{deck_id}"
    )
    if images_dir is not None and images_dir.is_dir():
        shutil.rmtree(images_dir, ignore_errors=True)
    return {"deleted": True, "deck_id": deck_id}


@router.delete("/podcasts/{podcast_id}")
def delete_podcast(
    podcast_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    """Supprime un podcast (ligne + fichier audio) de l'utilisateur courant."""
    briefing = db.execute(
        select(FbAudioBriefing).where(
            FbAudioBriefing.id == podcast_id,
            FbAudioBriefing.user_id == current_user.id,
        )
    ).scalar_one_or_none()
    if briefing is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Podcast introuvable.")
    audio_path = (
        _user_scoped_derived_path(settings, current_user.id, briefing.audio_storage_path)
        if briefing.audio_storage_path
        else None
    )
    db.delete(briefing)
    db.flush()
    if audio_path is not None and audio_path.is_file():
        audio_path.unlink(missing_ok=True)
    return {"deleted": True, "podcast_id": podcast_id}


@router.post("/slides/{deck_id}/slides/{slide_number}/regenerate-image")
def regenerate_slide_image_endpoint(
    deck_id: str,
    slide_number: int,
    payload: RegenerateSlideImageRequest = Body(default_factory=RegenerateSlideImageRequest),
    current_user: CurrentUser = Depends(require_current_user),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    db: Session = Depends(get_fb_db_session),
    vertex: VertexGenAiAdapter = Depends(get_fb_vertex),
) -> dict[str, Any]:
    """Régénère ou complète en Nano Banana 3 HD le visuel d'une diapositive précise."""
    try:
        deck = regenerate_slide_deck_image(
            db,
            user_id=current_user.id,
            deck_id=deck_id,
            slide_number=slide_number,
            settings=settings,
            vertex=vertex,
            visual_style=payload.visual_style,
            custom_style_prompt=payload.custom_style_prompt,
        )
    except AiProviderError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return _serialize_deck(deck)


@router.get("/slides/{deck_id}/images/{slide_number}")
def get_slide_image_file(
    deck_id: str,
    slide_number: int,
    current_user: CurrentUser = Depends(require_current_user),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    db: Session = Depends(get_fb_db_session),
) -> FileResponse:
    deck = db.execute(
        select(FbSlideDeck).where(
            FbSlideDeck.id == deck_id,
            FbSlideDeck.user_id == current_user.id,
        )
    ).scalar_one_or_none()
    if deck is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Présentation introuvable."
        )

    rel_path: str | None = None
    for s in list(deck.slides_json or []):
        if isinstance(s, dict) and int(s.get("slide_number") or 0) == slide_number:
            raw_p = s.get("image_storage_path")
            if isinstance(raw_p, str) and raw_p:
                rel_path = raw_p
            break
    if not rel_path:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Image de slide introuvable."
        )

    candidate = _user_scoped_derived_path(settings, current_user.id, rel_path)
    if candidate is None or not candidate.is_file():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Fichier image slide absent."
        )

    media_type = "image/jpeg" if candidate.suffix.lower() in {".jpg", ".jpeg"} else "image/png"
    return FileResponse(
        path=candidate,
        media_type=media_type,
        headers={"X-Content-Type-Options": "nosniff"},
    )


@router.get("/slides/{deck_id}/export.pptx")
def download_slide_deck_pptx(
    deck_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    db: Session = Depends(get_fb_db_session),
) -> Response:
    deck = db.execute(
        select(FbSlideDeck).where(
            FbSlideDeck.id == deck_id,
            FbSlideDeck.user_id == current_user.id,
        )
    ).scalar_one_or_none()
    if deck is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Présentation introuvable."
        )

    pptx_bytes = export_slide_deck_to_pptx_bytes(
        deck_title=deck.title,
        slides=list(deck.slides_json or []),
        resolve_image_path=lambda rel: _user_scoped_derived_path(
            settings, current_user.id, rel
        ),
    )
    return Response(
        content=pptx_bytes,
        media_type="application/vnd.openxmlformats-officedocument.presentationml.presentation",
        headers={
            "Content-Disposition": f'attachment; filename="clair_cours_{deck.id[:8]}.pptx"',
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.get("/slides/{deck_id}/export.pdf")
def download_slide_deck_pdf(
    deck_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    db: Session = Depends(get_fb_db_session),
) -> Response:
    deck = db.execute(
        select(FbSlideDeck).where(
            FbSlideDeck.id == deck_id,
            FbSlideDeck.user_id == current_user.id,
        )
    ).scalar_one_or_none()
    if deck is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Présentation introuvable."
        )

    pdf_bytes = export_slide_deck_to_pdf_bytes(
        deck_title=deck.title,
        slide_style_mode=deck.slide_style_mode,
        slides=list(deck.slides_json or []),
        resolve_image_path=lambda rel: _user_scoped_derived_path(
            settings, current_user.id, rel
        ),
    )
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="clair_cours_{deck.id[:8]}.pdf"',
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.post("/slides/{deck_id}/rehearsals", status_code=status.HTTP_201_CREATED)
@router.post("/slides/{deck_id}/rehearse", status_code=status.HTTP_201_CREATED)
def submit_oral_rehearsal_endpoint(
    deck_id: str,
    payload: RehearsalSubmitRequest,
    current_user: CurrentUser = Depends(require_current_user),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    try:
        rehearsal = evaluate_oral_presentation_rehearsal(
            db,
            user_id=current_user.id,
            slide_deck_id=deck_id,
            spoken_transcript=payload.spoken_transcript,
            duration_seconds=payload.duration_seconds,
            settings=settings,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc

    return {
        "rehearsal_id": rehearsal.id,
        "evaluation": rehearsal.evaluation_json,
        "jury_questions": rehearsal.jury_questions_json,
    }


def _convert_flashback_bullet_item(raw_bullet: str) -> dict[str, str]:
    cleaned = str(raw_bullet or "").strip()
    m_bold = _BULLET_BOLD_RE.match(cleaned)
    if m_bold:
        return {"bold": m_bold.group(1).strip()[:120], "text": m_bold.group(2).strip()[:320]}
    m_colon = _BULLET_COLON_RE.match(cleaned)
    if m_colon:
        return {
            "bold": m_colon.group(1).replace("**", "").strip()[:120],
            "text": m_colon.group(2).replace("**", "").strip()[:320],
        }
    return {"bold": "", "text": cleaned.replace("**", "")[:360]}


@router.post("/slides/{deck_id}/export-to-clair-presentations", status_code=status.HTTP_201_CREATED)
def export_slide_deck_to_clair_presentations(
    deck_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    """Pont Studio Cours -> Studio Présentations de monClair (copie deck, notes et visuels éventuels)."""
    deck = db.execute(
        select(FbSlideDeck).where(
            FbSlideDeck.id == deck_id,
            FbSlideDeck.user_id == current_user.id,
        )
    ).scalar_one_or_none()
    if deck is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Présentation introuvable."
        )

    theme = db.execute(
        select(FbTheme).where(
            FbTheme.id == deck.theme_id,
            FbTheme.user_id == current_user.id,
        )
    ).scalar_one_or_none()

    raw_slides = [s for s in list(deck.slides_json or []) if isinstance(s, dict)]
    if not raw_slides:
        raw_slides = [{"title": deck.title, "bullets": ["Synthèse du cours"], "speaker_notes": ""}]

    uploads_dir = settings.clair_settings.app_data_dir.resolve() / "uploads"
    uploads_dir.mkdir(parents=True, exist_ok=True)

    length_preset = (
        "short" if len(raw_slides) <= 7 else ("standard" if len(raw_slides) <= 11 else "long")
    )
    render_mode = "visual_deck" if deck.slide_style_mode == "notebooklm_visual" else "hybrid"
    deck_format = (
        "detailed"
        if (deck.slide_style_mode == "text_dense" or deck.format_kind == "detailed_lecture")
        else "presenter"
    )
    lang = (theme.native_language if theme is not None else "fr")[:32]

    pres = Presentation(
        user_id=current_user.id,
        title=(deck.title or "Présentation Mes Cours")[:240],
        subtitle=(
            f"Exportée depuis Mes Cours — {theme.title}"
            if theme is not None
            else "Exportée depuis Mes Cours"
        )[:300],
        prompt="",
        render_mode=render_mode,
        deck_format=deck_format,
        length_preset=length_preset,
        style_preset="notebook_editorial",
        custom_style="",
        language=lang,
        text_model=settings.standard_flash_model[:160],
        image_model=settings.slide_image_model[:160],
        status="draft_plan",
        visual_bible={
            "palette": ["#FAF7F2", "#182232", "#3B5BDB"],
            "typography": "Éditoriale nette à fort contraste",
            "visual_motif": "Synthèse pédagogique structurée",
        },
        sources_meta=[
            {
                "kind": "flashback_slide_deck",
                "id": deck.id,
                "theme_id": deck.theme_id,
                "title": deck.title,
            }
        ],
    )
    db.add(pres)
    db.flush()

    copied_images_count = 0
    created_slides: list[PresentationSlide] = []

    for idx, sl in enumerate(raw_slides):
        sl_title = str(sl.get("title") or f"Diapositive {idx + 1}").strip()[:240]
        raw_kind = str(sl.get("kind") or "").strip().lower()
        raw_bullets = [str(b).strip() for b in (sl.get("bullets") or []) if str(b).strip()]
        structured_bullets = [_convert_flashback_bullet_item(b) for b in raw_bullets[:8]]
        callout = str(sl.get("visual_callout") or "").strip()[:280]
        takeaway = str(sl.get("takeaway") or "").strip()[:240]
        example = str(sl.get("example") or sl.get("concrete_example") or "").strip()[:360]
        pitfall = str(sl.get("pitfall") or "").strip()[:280]
        speaker_notes = str(sl.get("speaker_notes") or "").strip()

        if idx == 0 and len(raw_slides) > 1:
            slide_type = "agenda"
        elif raw_kind == "synthesis":
            slide_type = "conclusion"
        elif deck.slide_style_mode == "notebooklm_visual":
            slide_type = "infographic"
        else:
            slide_type = "bullets"

        content_json: dict[str, Any] = {"bullets": structured_bullets}
        if slide_type == "agenda":
            content_json["agenda_items"] = [
                (b["bold"] + (f" — {b['text']}" if b["text"] else "")).strip(" —")
                if b["bold"]
                else b["text"]
                for b in structured_bullets
            ]
        if takeaway:
            content_json["takeaway"] = takeaway
            content_json["takeaways"] = [takeaway]
        cards: list[dict[str, str]] = []
        if example:
            cards.append({"title": "Exemple", "badge": "Cas concret", "text": example})
        if pitfall:
            cards.append({"title": "Piège à éviter", "badge": "Vigilance", "text": pitfall})
        if cards:
            content_json["cards"] = cards

        generated_image_id: str | None = None
        image_status = "pending"
        rel_img = sl.get("image_storage_path")
        if isinstance(rel_img, str) and rel_img.strip():
            src_img = _user_scoped_derived_path(settings, current_user.id, rel_img.strip())
            if src_img is not None and src_img.is_file():
                img_bytes = src_img.read_bytes()
                suffix = src_img.suffix.lower()
                if suffix in {".jpg", ".jpeg"}:
                    mime_type, ext = "image/jpeg", "jpg"
                elif suffix == ".webp":
                    mime_type, ext = "image/webp", "webp"
                else:
                    mime_type, ext = "image/png", "png"
                storage_name = str(uuid.uuid4())
                (uploads_dir / storage_name).write_bytes(img_bytes)
                gen_img = GeneratedImage(
                    user_id=current_user.id,
                    prompt=f"[Mes Cours] {sl_title}"[:2000],
                    aspect_ratio="16:9",
                    filename=f"cours-slide-{idx + 1:02d}.{ext}",
                    mime_type=mime_type,
                    size=len(img_bytes),
                    storage_name=storage_name,
                )
                db.add(gen_img)
                db.flush()
                generated_image_id = gen_img.id
                image_status = "ready"
                copied_images_count += 1

        img_prompt_summary = "; ".join(raw_bullets[:4])[:360]
        pres_slide = PresentationSlide(
            presentation_id=pres.id,
            position=idx,
            slide_type=slide_type,
            title=sl_title,
            subtitle=callout,
            category=(raw_kind.capitalize() if raw_kind else f"Slide {idx + 1}")[:80],
            content_json=content_json,
            speaker_notes=speaker_notes,
            image_prompt=(
                f"Educational 16:9 slide illustrating '{sl_title}'. Key concepts: {img_prompt_summary}"
            )[:1200],
            generated_image_id=generated_image_id,
            image_status=image_status,
        )
        db.add(pres_slide)
        created_slides.append(pres_slide)

    if copied_images_count == len(created_slides) and copied_images_count > 0:
        pres.status = "ready"
    db.flush()

    return {
        "presentation_id": pres.id,
        "title": pres.title,
        "slide_count": len(created_slides),
    }


def _serialize_podcast(p: FbAudioBriefing) -> dict[str, Any]:
    return {
        "id": p.id,
        "theme_id": p.theme_id,
        "title": p.title,
        "course_mode": p.course_mode,
        "duration_seconds": p.duration_seconds,
        "audio_url": f"/api/flashback/studio/podcasts/{p.id}/audio",
        "dialogue_script": p.dialogue_script_json,
        "created_at": p.created_at.isoformat(),
    }


def _serialize_deck(d: FbSlideDeck) -> dict[str, Any]:
    return {
        "id": d.id,
        "theme_id": d.theme_id,
        "title": d.title,
        "slide_style_mode": d.slide_style_mode,
        "format_kind": d.format_kind,
        "slides": d.slides_json,
        "pptx_url": f"/api/flashback/studio/slides/{d.id}/export.pptx",
        "pdf_url": f"/api/flashback/studio/slides/{d.id}/export.pdf",
        "created_at": d.created_at.isoformat(),
    }
