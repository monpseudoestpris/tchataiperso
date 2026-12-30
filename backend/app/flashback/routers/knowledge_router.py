from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Body, Depends, HTTPException, Query, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.flashback.ai import AiProviderError, VertexGenAiAdapter
from app.flashback.context_bundle import (
    compile_theme_context_bundle,
    hybrid_rrf_rank_anchors,
    warm_theme_context_cache,
)
from app.flashback.deps import (
    CurrentUser,
    FlashbackSettingsAdapter,
    get_fb_db_session,
    get_fb_settings,
    get_fb_vertex,
    require_current_user,
)
from app.flashback.librarian import (
    auto_organize_course_taxonomy,
    generate_tailored_course,
    generate_theme_memo_sheet,
)
from app.flashback.mindmap_engine import (
    MINDMAP_STORAGE_TITLE,
    generate_theme_mindmap,
    get_saved_theme_mindmap,
    restore_theme_mindmap_version,
)
from app.flashback.models import FbCitationAnchor, FbTheme
from app.flashback.models_learning import FbMemoSheet, FbThemeTransversalLink
from app.flashback.definitions_engine import (
    add_custom_theme_definition,
    delete_theme_definition,
    generate_theme_definitions,
    get_theme_definitions,
)
from app.flashback.synthesis_tf_engine import (
    SynthesisDifficulty,
    generate_theme_synthesis_tf,
    get_theme_synthesis_tf,
)
from app.flashback.why_it_matters_engine import (
    generate_theme_why_it_matters,
    get_theme_why_it_matters,
)
from app.offline_mode import OfflineModeError

router = APIRouter(prefix="/api/flashback", tags=["flashback-knowledge"])


class CustomCourseGenerateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(..., min_length=2, max_length=240)
    instruction: str = Field(..., min_length=4, max_length=4_000)


class MindmapGenerateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    density_level: int = Field(default=3, ge=1, le=5)


class WhyItMattersGenerateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    force: bool = False
    section: Literal["all", "problem", "real", "next", "analogy"] = "all"


class SynthesisTfGenerateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    difficulty: SynthesisDifficulty = "approfondi"
    batch_index: int = Field(default=1, ge=1, le=4)
    force: bool = False


@router.post("/themes/{theme_id}/warm-cache")
def warm_theme_bundle_endpoint(
    theme_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    db: Session = Depends(get_fb_db_session),
    vertex: VertexGenAiAdapter = Depends(get_fb_vertex),
) -> dict[str, Any]:
    """Appelé dès l'ouverture d'un thème pour pré-chauffer les 100 % du cours."""
    from app.offline_mode import is_offline_mode

    if is_offline_mode(settings.clair_settings):
        return {
            "theme_id": theme_id,
            "offline_skipped": True,
            "cached": False,
        }
    try:
        return warm_theme_context_cache(
            db,
            user_id=current_user.id,
            theme_id=theme_id,
            settings=settings,
            vertex=vertex,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.get("/themes/{theme_id}/bundle-summary")
def get_theme_bundle_summary(
    theme_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    try:
        bundle = compile_theme_context_bundle(
            db,
            user_id=current_user.id,
            theme_id=theme_id,
            settings=settings,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc

    links = (
        db.execute(
            select(FbThemeTransversalLink).where(
                FbThemeTransversalLink.user_id == current_user.id,
                FbThemeTransversalLink.source_theme_id == theme_id,
            )
        )
        .scalars()
        .all()
    )
    memo = (
        db.execute(
            select(FbMemoSheet).where(
                FbMemoSheet.user_id == current_user.id,
                FbMemoSheet.theme_id == theme_id,
                FbMemoSheet.title != MINDMAP_STORAGE_TITLE,
            )
        )
        .scalars()
        .first()
    )

    return {
        "theme_id": bundle.theme_id,
        "level_used": bundle.level_used,
        "total_tokens": bundle.total_tokens,
        "anchor_count": len(bundle.anchors_by_code),
        "cached_content_name": bundle.cached_content_name,
        "memo_sheet": (
            {
                "id": memo.id,
                "title": memo.title,
                "content_markdown": memo.content_markdown,
                "updated_at": memo.updated_at.isoformat(),
            }
            if memo is not None
            else None
        ),
        "transversal_links": [
            {
                "id": lnk.id,
                "target_theme_id": lnk.target_theme_id,
                "relation_summary": lnk.relation_summary,
            }
            for lnk in links
        ],
    }


@router.post("/courses/{course_id}/auto-classify")
def run_librarian_auto_taxonomy(
    course_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    db: Session = Depends(get_fb_db_session),
    vertex: VertexGenAiAdapter = Depends(get_fb_vertex),
) -> dict[str, Any]:
    try:
        return auto_organize_course_taxonomy(
            db,
            user_id=current_user.id,
            course_id=course_id,
            settings=settings,
            vertex=vertex,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.get("/themes/{theme_id}/mindmap")
def get_theme_mindmap_endpoint(
    theme_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    theme = db.execute(
        select(FbTheme.id).where(
            FbTheme.id == theme_id,
            FbTheme.user_id == current_user.id,
            FbTheme.deleted_at.is_(None),
        )
    ).scalar_one_or_none()
    if theme is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Thème introuvable.")

    saved = get_saved_theme_mindmap(db, user_id=current_user.id, theme_id=theme_id)
    return {"mindmap": saved}


@router.post("/themes/{theme_id}/mindmap", status_code=status.HTTP_201_CREATED)
def generate_theme_mindmap_endpoint(
    theme_id: str,
    payload: MindmapGenerateRequest = Body(default_factory=MindmapGenerateRequest),
    current_user: CurrentUser = Depends(require_current_user),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    db: Session = Depends(get_fb_db_session),
    vertex: VertexGenAiAdapter = Depends(get_fb_vertex),
) -> dict[str, Any]:
    try:
        mindmap = generate_theme_mindmap(
            db,
            user_id=current_user.id,
            theme_id=theme_id,
            density_level=payload.density_level,
            settings=settings,
            vertex=vertex,
        )
        return {"mindmap": mindmap}
    except AiProviderError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.post("/themes/{theme_id}/mindmap/versions/{version_id}/restore")
def restore_theme_mindmap_version_endpoint(
    theme_id: str,
    version_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    restored = restore_theme_mindmap_version(
        db, user_id=current_user.id, theme_id=theme_id, version_id=version_id
    )
    if restored is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Version de carte mentale introuvable.",
        )
    return {"mindmap": restored}


@router.post("/themes/{theme_id}/memo-sheet")
def create_or_refresh_memo_sheet(
    theme_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    db: Session = Depends(get_fb_db_session),
    vertex: VertexGenAiAdapter = Depends(get_fb_vertex),
) -> dict[str, Any]:
    try:
        sheet = generate_theme_memo_sheet(
            db,
            user_id=current_user.id,
            theme_id=theme_id,
            settings=settings,
            vertex=vertex,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc

    return {
        "id": sheet.id,
        "theme_id": sheet.theme_id,
        "title": sheet.title,
        "course_mode": sheet.course_mode,
        "content_markdown": sheet.content_markdown,
        "highlights": sheet.highlights_json,
    }


@router.post("/themes/{theme_id}/generate-course", status_code=status.HTTP_201_CREATED)
def create_custom_tailored_course(
    theme_id: str,
    payload: CustomCourseGenerateRequest,
    current_user: CurrentUser = Depends(require_current_user),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    db: Session = Depends(get_fb_db_session),
    vertex: VertexGenAiAdapter = Depends(get_fb_vertex),
) -> dict[str, Any]:
    try:
        course = generate_tailored_course(
            db,
            user_id=current_user.id,
            theme_id=theme_id,
            title=payload.title,
            instruction=payload.instruction,
            settings=settings,
            vertex=vertex,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc

    return {
        "course_id": course.id,
        "theme_id": course.theme_id,
        "title": course.title,
        "token_estimate": course.token_estimate,
        "ocr_markdown": course.ocr_markdown,
        "styled_html": course.styled_html,
    }


@router.get("/knowledge/search")
def search_across_all_themes_hybrid(
    q: str = Query(..., min_length=2, max_length=200),
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    """Recherche hybride globale inter-thèmes renvoyant les ancres exactes vérifiées."""
    anchors = (
        db.execute(
            select(FbCitationAnchor)
            .where(FbCitationAnchor.user_id == current_user.id)
            .limit(400)
        )
        .scalars()
        .all()
    )
    ranked = hybrid_rrf_rank_anchors(query=q, anchors=list(anchors), top_k=15)
    return {
        "query": q,
        "results": [
            {
                "anchor_code": a.anchor_code,
                "theme_id": a.theme_id,
                "course_id": a.course_id,
                "source_id": a.source_id,
                "locator_kind": a.locator_kind,
                "page_number": a.page_number,
                "timestamp_seconds": a.timestamp_seconds,
                "excerpt": a.verbatim_excerpt[:280],
            }
            for a in ranked
        ],
    }


@router.get("/themes/{theme_id}/why-it-matters")
def get_theme_why_it_matters_endpoint(
    theme_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    """Retourne la carte « À quoi ça sert ? » + « Grosse analogie » en cache (actif hors-ligne)."""
    try:
        return get_theme_why_it_matters(db, user_id=current_user.id, theme_id=theme_id)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.post("/themes/{theme_id}/why-it-matters")
def generate_theme_why_it_matters_endpoint(
    theme_id: str,
    payload: WhyItMattersGenerateRequest | None = None,
    current_user: CurrentUser = Depends(require_current_user),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    db: Session = Depends(get_fb_db_session),
    vertex: VertexGenAiAdapter = Depends(get_fb_vertex),
) -> dict[str, Any]:
    """Génère et persiste la carte « À quoi ça sert ? » + « Grosse analogie » pour ce thème."""
    try:
        return generate_theme_why_it_matters(
            db,
            user_id=current_user.id,
            theme_id=theme_id,
            settings=settings,
            vertex=vertex,
            force=bool(payload.force) if payload else False,
            section=payload.section if payload else "all",
        )
    except OfflineModeError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "OFFLINE_MODE", "message": str(exc)},
        ) from exc
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except AiProviderError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"Carte « À quoi ça sert ? » indisponible : {exc}",
        ) from exc


@router.get("/themes/{theme_id}/synthesis-tf")
def get_theme_synthesis_tf_endpoint(
    theme_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    """Retourne les séries de 20 questions Vrai/Faux persistées pour ce thème (hors-ligne inclus)."""
    try:
        return get_theme_synthesis_tf(db, user_id=current_user.id, theme_id=theme_id)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.post("/themes/{theme_id}/synthesis-tf")
def generate_theme_synthesis_tf_endpoint(
    theme_id: str,
    payload: SynthesisTfGenerateRequest | None = None,
    current_user: CurrentUser = Depends(require_current_user),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    db: Session = Depends(get_fb_db_session),
    vertex: VertexGenAiAdapter = Depends(get_fb_vertex),
) -> dict[str, Any]:
    """Génère progressivement un lot de 5 questions Vrai/Faux (sur 20) via Gemini 4 Neon High."""
    try:
        return generate_theme_synthesis_tf(
            db,
            user_id=current_user.id,
            theme_id=theme_id,
            settings=settings,
            vertex=vertex,
            difficulty=payload.difficulty if payload else "approfondi",
            batch_index=payload.batch_index if payload else 1,
            force=bool(payload.force) if payload else False,
        )
    except OfflineModeError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "OFFLINE_MODE", "message": str(exc)},
        ) from exc
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except AiProviderError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"Synthèse Vrai/Faux indisponible : {exc}",
        ) from exc


class DefinitionsGenerateRequest(BaseModel):
    force: bool = False


class CustomDefinitionCreateRequest(BaseModel):
    term: str = Field(..., min_length=1, max_length=140)
    definition: str = Field(..., min_length=1, max_length=700)


@router.get("/themes/{theme_id}/definitions")
def get_theme_definitions_endpoint(
    theme_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    """Retourne les définitions à connaître persistées pour ce thème (hors-ligne inclus)."""
    try:
        return get_theme_definitions(db, user_id=current_user.id, theme_id=theme_id)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.post("/themes/{theme_id}/definitions")
def generate_theme_definitions_endpoint(
    theme_id: str,
    payload: DefinitionsGenerateRequest | None = None,
    current_user: CurrentUser = Depends(require_current_user),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    db: Session = Depends(get_fb_db_session),
    vertex: VertexGenAiAdapter = Depends(get_fb_vertex),
) -> dict[str, Any]:
    """Extrait par IA les définitions à connaître du cours et les persiste."""
    try:
        return generate_theme_definitions(
            db,
            user_id=current_user.id,
            theme_id=theme_id,
            settings=settings,
            vertex=vertex,
            force=bool(payload.force) if payload else False,
        )
    except OfflineModeError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "OFFLINE_MODE", "message": str(exc)},
        ) from exc
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except AiProviderError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"Extraction des définitions indisponible : {exc}",
        ) from exc


@router.post("/themes/{theme_id}/definitions/custom", status_code=status.HTTP_201_CREATED)
def add_custom_theme_definition_endpoint(
    theme_id: str,
    payload: CustomDefinitionCreateRequest,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    """Ajoute une définition manuelle locale dans le thème (hors-ligne inclus)."""
    try:
        return add_custom_theme_definition(
            db,
            user_id=current_user.id,
            theme_id=theme_id,
            term=payload.term,
            definition=payload.definition,
        )
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc


@router.delete("/themes/{theme_id}/definitions/{item_id}")
def delete_theme_definition_endpoint(
    theme_id: str,
    item_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    """Supprime une définition du thème (hors-ligne inclus)."""
    try:
        return delete_theme_definition(
            db,
            user_id=current_user.id,
            theme_id=theme_id,
            item_id=item_id,
        )
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
