"""Router Sprout `/api/finance/slides/*` — Fiches Slides Finance (Gemini 4 Neon + Nano Banana 3)."""

from __future__ import annotations

import asyncio
import logging
import re
from pathlib import Path
from typing import Any, AsyncIterator

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import sessionmaker

from ..config import Settings
from ..deps import current_user, get_sessions, get_settings, get_upload_dir
from ..offline_mode import require_online_mode
from ..finance_slides import (
    FINANCE_SLIDE_STYLE_PRESETS,
    MAX_BRIEF_CHARS,
    MAX_INSTRUCTION_CHARS,
    PREFERRED_IMAGE_MODEL,
    PREFERRED_TEXT_MODEL,
    SLIDE_ASPECT_RATIO,
    SLIDE_IMAGE_SIZE,
    VALID_SLIDE_COUNTS,
    _INTER_SLIDE_DELAY_S,
    build_demo_slide_png,
    build_slides_pdf_bytes,
    collect_stock_slide_context,
    compile_nb3_slide_prompt,
    render_slide_image_nb3,
    save_generated_slide_image,
    synthesize_slides_with_neon,
    validate_slide_request,
)
from ..google_cloud import ProviderError
from ..models import FinanceStockSlideDeck, GeneratedImage, User, now
from ..serializers import sse

_logger = logging.getLogger("uvicorn.error")

router = APIRouter(tags=["finance-slides"])


class GenerateFinanceSlidesRequest(BaseModel):
    symbol: str = Field(..., min_length=1, max_length=32)
    slide_count: int = Field(default=2)
    style_preset: str = Field(default="sketchnote_fun", max_length=40)
    include_web_search: bool = Field(default=False)


class RegenerateFinanceSlideRequest(BaseModel):
    brief_markdown: str | None = Field(default=None, max_length=MAX_BRIEF_CHARS)
    title: str | None = Field(default=None, max_length=140)
    subtitle: str | None = Field(default=None, max_length=180)
    instruction: str | None = Field(default=None, max_length=MAX_INSTRUCTION_CHARS)
    style_preset: str | None = Field(default=None, max_length=40)


def _serialize_slide_item(slide: dict[str, Any]) -> dict[str, Any]:
    image_id = slide.get("image_id")
    return {
        "slide_number": int(slide.get("slide_number") or 1),
        "role": str(slide.get("role") or ""),
        "title": str(slide.get("title") or ""),
        "subtitle": str(slide.get("subtitle") or ""),
        "brief_markdown": str(slide.get("brief_markdown") or ""),
        "visual_elements": list(slide.get("visual_elements") or []),
        "visual_prompt": str(slide.get("visual_prompt") or ""),
        "image_id": image_id,
        "image_url": f"/api/images/{image_id}/file" if image_id else None,
        "model_used": str(slide.get("model_used") or ""),
        "status": str(slide.get("status") or "pending"),
        "error": slide.get("error"),
    }


def _serialize_deck(deck: FinanceStockSlideDeck) -> dict[str, Any]:
    slides = [_serialize_slide_item(s) for s in (deck.slides_json or []) if isinstance(s, dict)]
    slides.sort(key=lambda s: s["slide_number"])
    snapshot = deck.data_snapshot_json if isinstance(deck.data_snapshot_json, dict) else {}
    return {
        "id": deck.id,
        "symbol": deck.symbol,
        "company_name": deck.company_name,
        "slide_count": deck.slide_count,
        "style_preset": deck.style_preset,
        "include_web_search": bool(deck.include_web_search),
        "status": deck.status,
        "text_model": deck.text_model,
        "image_model": deck.image_model,
        "sources_used": list(snapshot.get("sources_used") or []),
        "slides": slides,
        "created_at": deck.created_at.isoformat() if deck.created_at else None,
        "updated_at": deck.updated_at.isoformat() if deck.updated_at else None,
    }


def _safe_pdf_filename(symbol: str, deck: FinanceStockSlideDeck) -> str:
    clean_sym = re.sub(r"[^A-Za-z0-9_-]+", "-", (symbol or "action")).strip("-")[:24] or "action"
    date_part = deck.created_at.strftime("%Y%m%d") if deck.created_at else "fiche"
    return f"fiche-{clean_sym.lower()}-{date_part}.pdf"


def _get_owned_deck(db, user_id: str, deck_id: str) -> FinanceStockSlideDeck:
    deck = db.scalar(
        select(FinanceStockSlideDeck).where(
            FinanceStockSlideDeck.id == deck_id,
            FinanceStockSlideDeck.user_id == user_id,
        )
    )
    if deck is None:
        raise HTTPException(404, "Fiche slides introuvable.")
    return deck


def _compute_deck_status(slides: list[dict[str, Any]]) -> str:
    ready = sum(1 for s in slides if s.get("status") == "ready" and s.get("image_id"))
    if ready == len(slides) and ready > 0:
        return "ready"
    if ready > 0:
        return "partial"
    return "error"


@router.get("/presets")
def get_finance_slide_presets(_user: User = Depends(current_user)) -> dict[str, Any]:
    return {
        "styles": [
            {
                "id": p["id"],
                "name": p["name"],
                "tagline": p["tagline"],
                "colors": p["colors"],
            }
            for p in FINANCE_SLIDE_STYLE_PRESETS
        ],
        "slide_counts": list(VALID_SLIDE_COUNTS),
        "default_slide_count": 2,
        "default_style": "sketchnote_fun",
        "aspect_ratio": SLIDE_ASPECT_RATIO,
        "image_size": SLIDE_IMAGE_SIZE,
        "text_model": PREFERRED_TEXT_MODEL,
        "image_model": PREFERRED_IMAGE_MODEL,
    }


@router.get("")
def list_finance_slide_decks(
    symbol: str | None = Query(default=None, max_length=32),
    limit: int = Query(default=20, ge=1, le=50),
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
) -> list[dict[str, Any]]:
    with sessions() as db:
        stmt = select(FinanceStockSlideDeck).where(FinanceStockSlideDeck.user_id == user.id)
        if symbol and symbol.strip():
            stmt = stmt.where(FinanceStockSlideDeck.symbol == symbol.strip().upper())
        stmt = stmt.order_by(FinanceStockSlideDeck.created_at.desc()).limit(limit)
        decks = list(db.scalars(stmt).all())
        return [_serialize_deck(d) for d in decks]


@router.get("/{deck_id}")
def get_finance_slide_deck(
    deck_id: str,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
) -> dict[str, Any]:
    with sessions() as db:
        deck = _get_owned_deck(db, user.id, deck_id)
        return _serialize_deck(deck)


@router.post("/generate-stream", dependencies=[Depends(require_online_mode)])
async def generate_finance_slides_stream(
    body: GenerateFinanceSlidesRequest,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
    settings: Settings = Depends(get_settings),
    upload_dir: Path = Depends(get_upload_dir),
):
    try:
        clean_symbol, slide_count, style_preset = validate_slide_request(
            body.symbol,
            body.slide_count,
            body.style_preset,
        )
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None

    user_id = user.id
    include_web = bool(body.include_web_search)

    async def event_stream() -> AsyncIterator[str]:
        try:
            yield sse(
                "progress",
                {
                    "stage": "collecting",
                    "message": f"Collecte du dossier monClair, des scores et valorisations pour {clean_symbol}…",
                    "step": 1,
                    "total_steps": slide_count + 2,
                },
            )
            with sessions() as db:
                context = await collect_stock_slide_context(
                    db,
                    settings,
                    user_id,
                    clean_symbol,
                    include_web_search=include_web,
                )

            canonical_symbol = str(context.get("symbol") or clean_symbol).upper()
            company_name = str(context.get("company_name") or canonical_symbol)

            yield sse(
                "progress",
                {
                    "stage": "synthesizing",
                    "message": f"Synthèse structurée des {slide_count} slide(s) par Gemini 4 Neon…",
                    "step": 2,
                    "total_steps": slide_count + 2,
                    "sources_used": context.get("sources_used") or [],
                },
            )

            slide_specs, text_model_used = await synthesize_slides_with_neon(
                settings,
                context,
                slide_count=slide_count,
                style_preset=style_preset,
            )

            rendered_slides: list[dict[str, Any]] = []
            last_image_model = PREFERRED_IMAGE_MODEL

            for idx, spec in enumerate(slide_specs):
                slide_num = idx + 1
                yield sse(
                    "progress",
                    {
                        "stage": "rendering",
                        "slide_number": slide_num,
                        "slide_count": slide_count,
                        "message": f"Dessin de la slide {slide_num}/{slide_count} avec Nano Banana 3 (2K)…",
                        "step": 2 + slide_num,
                        "total_steps": slide_count + 2,
                    },
                )

                prompt = compile_nb3_slide_prompt(
                    spec,
                    style_preset=style_preset,
                    company_name=company_name,
                    symbol=canonical_symbol,
                    slide_number=slide_num,
                    total_slides=slide_count,
                )

                slide_entry: dict[str, Any] = {
                    **spec,
                    "slide_number": slide_num,
                    "visual_prompt": prompt,
                    "image_id": None,
                    "model_used": "",
                    "status": "error",
                    "error": None,
                }

                try:
                    content, mime, model_used = await render_slide_image_nb3(
                        settings,
                        prompt,
                        style_preset=style_preset,
                        demo_fallback_fn=lambda s=spec, n=slide_num: build_demo_slide_png(
                            s,
                            style_preset=style_preset,
                            symbol=canonical_symbol,
                            company_name=company_name,
                            slide_number=n,
                            total_slides=slide_count,
                        ),
                    )
                    with sessions() as db:
                        img_rec = save_generated_slide_image(
                            db,
                            user_id=user_id,
                            upload_dir=upload_dir,
                            content=content,
                            mime=mime,
                            prompt=prompt,
                            model_used=model_used,
                        )
                    slide_entry["image_id"] = img_rec.id
                    slide_entry["model_used"] = model_used
                    slide_entry["status"] = "ready"
                    last_image_model = model_used
                except ProviderError as exc:
                    _logger.warning("Échec rendu slide %s (%s) : %s", slide_num, canonical_symbol, exc)
                    slide_entry["error"] = str(exc)

                rendered_slides.append(slide_entry)
                yield sse("slide", _serialize_slide_item(slide_entry))

                if idx < len(slide_specs) - 1 and not settings.demo_mode:
                    await asyncio.sleep(_INTER_SLIDE_DELAY_S)

            deck_status = _compute_deck_status(rendered_slides)
            with sessions() as db:
                deck = FinanceStockSlideDeck(
                    user_id=user_id,
                    symbol=canonical_symbol,
                    company_name=company_name,
                    slide_count=slide_count,
                    style_preset=style_preset,
                    include_web_search=include_web,
                    status=deck_status,
                    text_model=text_model_used,
                    image_model=last_image_model,
                    data_snapshot_json={
                        "sources_used": context.get("sources_used") or [],
                        "price": context.get("price"),
                        "currency": context.get("currency"),
                    },
                    slides_json=rendered_slides,
                )
                db.add(deck)
                db.commit()
                db.refresh(deck)
                serialized = _serialize_deck(deck)

            yield sse("done", {"deck": serialized})
        except ProviderError as exc:
            yield sse("error", {"detail": str(exc)})
        except Exception as exc:
            _logger.exception("Erreur inattendue lors de la génération Fiche Slides (%s)", clean_symbol)
            yield sse("error", {"detail": f"Erreur lors de la génération : {exc}"})

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.post("/{deck_id}/slides/{slide_number}/regenerate", dependencies=[Depends(require_online_mode)])
async def regenerate_single_finance_slide(
    deck_id: str,
    slide_number: int,
    body: RegenerateFinanceSlideRequest,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
    settings: Settings = Depends(get_settings),
    upload_dir: Path = Depends(get_upload_dir),
) -> dict[str, Any]:
    with sessions() as db:
        deck = _get_owned_deck(db, user.id, deck_id)
        slides = [dict(s) for s in (deck.slides_json or []) if isinstance(s, dict)]
        target_idx = next((i for i, s in enumerate(slides) if int(s.get("slide_number") or 0) == slide_number), None)
        if target_idx is None:
            raise HTTPException(404, f"Slide {slide_number} introuvable dans cette fiche.")

        target = dict(slides[target_idx])
        style_preset = body.style_preset or deck.style_preset
        try:
            _, _, style_preset = validate_slide_request(deck.symbol, deck.slide_count, style_preset)
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from None

        if body.title is not None and body.title.strip():
            target["title"] = body.title.strip()[:140]
        if body.subtitle is not None:
            target["subtitle"] = body.subtitle.strip()[:180]
        if body.brief_markdown is not None and body.brief_markdown.strip():
            target["brief_markdown"] = body.brief_markdown.strip()[:MAX_BRIEF_CHARS]

        company_name = deck.company_name or deck.symbol
        symbol = deck.symbol
        total_slides = deck.slide_count
        old_image_id = target.get("image_id")

    prompt = compile_nb3_slide_prompt(
        target,
        style_preset=style_preset,
        company_name=company_name,
        symbol=symbol,
        slide_number=slide_number,
        total_slides=total_slides,
        instruction=body.instruction,
    )

    try:
        content, mime, model_used = await render_slide_image_nb3(
            settings,
            prompt,
            style_preset=style_preset,
            demo_fallback_fn=lambda: build_demo_slide_png(
                target,
                style_preset=style_preset,
                symbol=symbol,
                company_name=company_name,
                slide_number=slide_number,
                total_slides=total_slides,
            ),
        )
    except ProviderError as exc:
        raise HTTPException(502, str(exc)) from None

    old_storage_name: str | None = None
    with sessions() as db:
        img_rec = save_generated_slide_image(
            db,
            user_id=user.id,
            upload_dir=upload_dir,
            content=content,
            mime=mime,
            prompt=prompt,
            model_used=model_used,
        )
        deck = _get_owned_deck(db, user.id, deck_id)
        updated_slides = [dict(s) for s in (deck.slides_json or []) if isinstance(s, dict)]
        for i, s in enumerate(updated_slides):
            if int(s.get("slide_number") or 0) == slide_number:
                updated_slides[i] = {
                    **target,
                    "slide_number": slide_number,
                    "visual_prompt": prompt,
                    "image_id": img_rec.id,
                    "model_used": model_used,
                    "status": "ready",
                    "error": None,
                }
                break
        deck.slides_json = updated_slides
        deck.style_preset = style_preset
        deck.image_model = model_used
        deck.status = _compute_deck_status(updated_slides)
        deck.updated_at = now()

        if old_image_id and old_image_id != img_rec.id:
            old_rec = db.scalar(
                select(GeneratedImage).where(
                    GeneratedImage.id == old_image_id,
                    GeneratedImage.user_id == user.id,
                )
            )
            if old_rec is not None:
                old_storage_name = old_rec.storage_name
                db.delete(old_rec)

        db.commit()
        db.refresh(deck)
        serialized = _serialize_deck(deck)

    if old_storage_name:
        (upload_dir / old_storage_name).unlink(missing_ok=True)

    return serialized


@router.get("/{deck_id}/pdf")
def export_finance_slides_pdf(
    deck_id: str,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
    upload_dir: Path = Depends(get_upload_dir),
) -> Response:
    with sessions() as db:
        deck = _get_owned_deck(db, user.id, deck_id)
        slides = sorted(
            [s for s in (deck.slides_json or []) if isinstance(s, dict)],
            key=lambda s: int(s.get("slide_number") or 0),
        )
        image_ids = [s.get("image_id") for s in slides if s.get("image_id")]
        if not image_ids:
            raise HTTPException(400, "Aucune image de slide disponible pour l'export PDF.")

        records = {
            r.id: r
            for r in db.scalars(
                select(GeneratedImage).where(
                    GeneratedImage.id.in_(image_ids),
                    GeneratedImage.user_id == user.id,
                )
            ).all()
        }
        paths = [upload_dir / records[iid].storage_name for iid in image_ids if iid in records]
        title = f"{deck.company_name or deck.symbol} ({deck.symbol})"
        filename = _safe_pdf_filename(deck.symbol, deck)

    try:
        pdf_bytes = build_slides_pdf_bytes(paths, title)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from None

    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "no-store",
        },
    )


@router.delete("/{deck_id}", status_code=204)
def delete_finance_slide_deck(
    deck_id: str,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
    upload_dir: Path = Depends(get_upload_dir),
) -> Response:
    storage_names_to_unlink: list[str] = []
    with sessions() as db:
        deck = _get_owned_deck(db, user.id, deck_id)
        image_ids = [
            s.get("image_id")
            for s in (deck.slides_json or [])
            if isinstance(s, dict) and s.get("image_id")
        ]
        if image_ids:
            images = list(
                db.scalars(
                    select(GeneratedImage).where(
                        GeneratedImage.id.in_(image_ids),
                        GeneratedImage.user_id == user.id,
                    )
                ).all()
            )
            for img in images:
                storage_names_to_unlink.append(img.storage_name)
                db.delete(img)
        db.delete(deck)
        db.commit()

    for name in storage_names_to_unlink:
        (upload_dir / name).unlink(missing_ok=True)

    return Response(status_code=204)
