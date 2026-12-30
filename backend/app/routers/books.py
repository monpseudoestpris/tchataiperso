"""Routeur FastAPI `/api/books/*` du Studio Fiches de Lecture & Découverte.

Toutes les routes exigent `current_user` et filtrent strictement par `user_id` (`404` BOLA).
En mode hors-ligne, les routes IA/SearXNG lèvent `503 OFFLINE_MODE` tandis que lecture,
notes personnelles, notation, flashcards SM-2, quiz, profil de goûts et wishlist restent actifs.
"""

from __future__ import annotations

import json
import re
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..book_backup import (
    MAX_BOOKS_IMPORT_BYTES,
    backup_user_books_to_disk,
    build_user_books_export_payload,
    get_user_books_backup_status,
    load_local_books_backup_payload,
    restore_books_from_payload,
)
from ..book_comic import (
    build_book_comic_pdf,
    delete_comic_sheet_assets,
    get_comic_page_image_path,
)
from ..book_comic_jobs import (
    cancel_comic_job,
    start_book_comic_job,
    start_book_comic_page_regen_job,
    start_book_comic_retry_failed_job,
)

from ..book_generator import (
    BookLLMUnavailable,
    generate_book_recommendations,
    generate_book_reviews_digest,
    generate_book_sheet_content,
    refresh_book_web_analysis,
    regenerate_book_purpose,
    regenerate_book_summary,
)
from ..book_revision import generate_targeted_book_revision
from ..book_purpose_grounding import merge_unique_book_sources
from ..book_probe import get_cached_probe, probe_book_coverage
from ..book_research import (
    format_sources_context,
    research_book_on_searxng,
    research_book_recommendations_on_searxng,
    research_book_reviews_on_searxng,
)
from ..book_sources_dossier import build_manual_source_card, compile_selected_sources_context
from ..book_sources_jobs import cancel_sources_job, evaluate_dossier_with_decision_2, start_book_sources_job
from ..book_store import (
    add_wishlist_item,
    apply_generated_content_to_existing_sheet,
    create_book_flashcard,
    create_book_sheet,
    delete_book_flashcard,
    delete_book_sheet,
    flashcard_to_dict,
    get_book_flashcard,
    get_book_sheet,
    get_book_tutor_thread,
    get_or_create_taste_profile,
    list_book_sheets,
    list_highly_rated_books,
    record_quiz_result,
    refresh_book_sheet_web_data,
    remove_wishlist_item,
    reset_book_tutor_thread,
    review_book_flashcard,
    save_book_tutor_thread,
    save_last_recommendations,
    sheet_to_detail_dict,
    sheet_to_summary_dict,
    taste_profile_to_dict,
    update_book_comic_presentation,
    update_book_flashcard,
    update_book_revision,
    update_book_sheet_meta,
    update_book_sheet_purpose,
    update_book_sources_dossier,
    update_book_summary,
    update_book_tutor_settings,
    update_taste_profile,
)
from ..book_tutors import (
    BOOK_TUTOR_PERSONAS,
    compute_book_socrates_progress,
    generate_book_tutor_opener,
    stream_book_tutor_turn,
    validate_book_tutor_persona,
)
from ..config import Settings
from ..deps import current_user, get_db, get_settings
from ..google_cloud import ProviderError
from ..models import User
from ..offline_mode import assert_online_provider

router = APIRouter(prefix="/api/books", tags=["books"])


# -------------------------------------------------------------------- Schemas


class ProbeBookRequest(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    author: str = Field(default="", max_length=160)
    study_level: Literal["college", "lycee", "prepa", "general"] = "lycee"


class GenerateBookSheetRequest(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    author: str = Field(default="", max_length=160)
    study_level: Literal["college", "lycee", "prepa", "general"] = "lycee"
    summary_mode: Literal["pages", "chapters"] = "pages"
    summary_pages: int = Field(default=3, ge=1, le=15)
    probe_id: str | None = Field(default=None, max_length=64)


class UpdateBookSheetRequest(BaseModel):
    personal_notes: str | None = Field(default=None, max_length=120_000)
    rating: int | None = Field(default=None, ge=1, le=5)
    clear_rating: bool = False
    title: str | None = Field(default=None, min_length=1, max_length=200)
    author: str | None = Field(default=None, max_length=160)
    study_level: Literal["college", "lycee", "prepa", "general"] | None = None


class RegenerateSummaryRequest(BaseModel):
    summary_mode: Literal["pages", "chapters"] = "pages"
    summary_pages: int = Field(default=3, ge=1, le=15)
    refresh_web: bool = False


class RegeneratePurposeRequest(BaseModel):
    refresh_web: bool = False


class RegenerateRevisionRequest(BaseModel):
    regenerate_quiz: bool = True
    add_flashcards: bool = True
    count: Literal[10, 20, 30] = 10
    theme: Literal[
        "all",
        "lecture_comprehension",
        "personnages",
        "lieux",
        "intrigue",
        "interet",
        "style",
        "auteur",
        "contexte_historique",
        "citations",
        "etudes_francais",
        "critiques",
    ] = "all"
    quiz_mode: Literal["mixte", "controle_lecture", "comprehension"] = "mixte"


class QuizResultRequest(BaseModel):
    score_pct: int = Field(ge=0, le=100)


class CreateFlashcardRequest(BaseModel):
    front: str = Field(min_length=1, max_length=2000)
    back: str = Field(min_length=1, max_length=3000)
    hint: str = Field(default="", max_length=500)
    category: str = Field(default="general", max_length=48)


class UpdateFlashcardRequest(BaseModel):
    front: str | None = Field(default=None, min_length=1, max_length=2000)
    back: str | None = Field(default=None, min_length=1, max_length=3000)
    hint: str | None = Field(default=None, max_length=500)
    category: str | None = Field(default=None, max_length=48)


class ReviewFlashcardRequest(BaseModel):
    quality: int = Field(ge=0, le=5)


class UpdateTasteProfileRequest(BaseModel):
    genres: list[str] | None = None
    moods: list[str] | None = None
    favorite_books: list[str] | None = None
    favorite_authors: list[str] | None = None
    dislikes: str | None = Field(default=None, max_length=2000)
    preferred_length: Literal["short", "medium", "long", "any"] | None = None


class DiscoverBooksRequest(BaseModel):
    mood_prompt: str = Field(default="", max_length=400)


class ReviewsLookupRequest(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    author: str = Field(default="", max_length=160)


class AddWishlistRequest(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    author: str = Field(default="", max_length=160)
    genre: str = Field(default="", max_length=100)
    reason: str = Field(default="", max_length=500)


class CreateManualBookSheetRequest(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    author: str = Field(default="", max_length=160)
    publication_year: str = Field(default="", max_length=32)
    genre: str = Field(default="", max_length=120)
    literary_movement: str = Field(default="", max_length=120)
    study_level: Literal["college", "lycee", "prepa", "general"] = "lycee"
    summary_overview: str = Field(default="", max_length=10_000)
    personal_notes: str = Field(default="", max_length=120_000)


class ImportBooksBackupRequest(BaseModel):
    mode: Literal["merge", "replace"] = "merge"
    backup: dict[str, Any]


class GenerateBookComicRequest(BaseModel):
    pages_count: int = Field(default=6, ge=3, le=12)
    style: Literal[
        "franco_belge",
        "moderne",
        "manga",
        "manga_nb",
        "aquarelle",
        "polar_noir",
        "comics_us",
        "ghibli",
        "gravure_classique",
        "peinture_huile",
        "minimaliste",
        "enfant_conte",
    ] = "franco_belge"
    aspect_ratio: Literal["16:9", "3:4"] = "16:9"


class RegenerateComicPageRequest(BaseModel):
    revision_note: str = Field(default="", max_length=400)


class CollectSourcesRequest(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    author: str = Field(default="", max_length=160)
    study_level: Literal["college", "lycee", "prepa", "general"] = "lycee"


class ToggleSourceRequest(BaseModel):
    selected: bool


class AddManualSourceRequest(BaseModel):
    title: str = Field(default="", max_length=200)
    url: str = Field(default="", max_length=1000)
    text: str = Field(default="", max_length=40_000)


class GenerateFromSourcesRequest(BaseModel):
    study_level: Literal["college", "lycee", "prepa", "general"] | None = None
    summary_mode: Literal["pages", "chapters"] = "pages"
    summary_pages: int = Field(default=3, ge=1, le=15)


def _safe_auto_backup(db: Session, user_id: str, settings: Settings, *, reason: str, allow_empty: bool = False) -> None:
    try:
        backup_user_books_to_disk(db, user_id, settings, reason=reason, allow_empty=allow_empty)
    except OSError:
        pass


# ----------------------------------------- Profil de goûts, Découverte & Avis


@router.get("/taste-profile")
def get_taste_profile_route(
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    profile = get_or_create_taste_profile(db, user.id)
    rated = list_highly_rated_books(db, user.id)
    return taste_profile_to_dict(profile, rated_favorites=rated)


@router.put("/taste-profile")
def update_taste_profile_route(
    body: UpdateTasteProfileRequest,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    profile = get_or_create_taste_profile(db, user.id)
    update_taste_profile(
        db,
        profile,
        genres=body.genres,
        moods=body.moods,
        favorite_books=body.favorite_books,
        favorite_authors=body.favorite_authors,
        dislikes=body.dislikes,
        preferred_length=body.preferred_length,
    )
    _safe_auto_backup(db, user.id, settings, reason="taste_profile")
    rated = list_highly_rated_books(db, user.id)
    return taste_profile_to_dict(profile, rated_favorites=rated)


@router.post("/discover")
async def discover_books_route(
    body: DiscoverBooksRequest,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    assert_online_provider(settings, "la recherche d'idées de lectures")
    profile = get_or_create_taste_profile(db, user.id)
    rated = list_highly_rated_books(db, user.id)
    fav_books = list(profile.favorite_books_json or []) + [b["title"] for b in rated]
    fav_authors = list(profile.favorite_authors_json or []) + [b["author"] for b in rated if b.get("author")]
    try:
        sources, ctx = await research_book_recommendations_on_searxng(
            settings,
            genres=list(profile.genres_json or []),
            moods=list(profile.moods_json or []),
            favorite_books=fav_books,
            favorite_authors=fav_authors,
            mood_prompt=body.mood_prompt,
        )
        result = await generate_book_recommendations(
            settings,
            genres=list(profile.genres_json or []),
            moods=list(profile.moods_json or []),
            favorite_books=list(profile.favorite_books_json or []),
            favorite_authors=list(profile.favorite_authors_json or []),
            rated_favorites=rated,
            dislikes=profile.dislikes or "",
            preferred_length=profile.preferred_length or "any",
            mood_prompt=body.mood_prompt,
            sources=sources,
            research_context=ctx,
        )
    except BookLLMUnavailable as exc:
        raise HTTPException(503, str(exc)) from None
    except ProviderError as exc:
        raise HTTPException(502, str(exc)) from None

    save_last_recommendations(db, profile, result)
    _safe_auto_backup(db, user.id, settings, reason="discover")
    return result


@router.post("/reviews-lookup")
async def lookup_book_reviews_route(
    body: ReviewsLookupRequest,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    assert_online_provider(settings, "la recherche de critiques de livres")
    profile = get_or_create_taste_profile(db, user.id)
    try:
        sources, ctx = await research_book_reviews_on_searxng(
            settings,
            title=body.title,
            author=body.author,
        )
        return await generate_book_reviews_digest(
            settings,
            title=body.title,
            author=body.author,
            genres=list(profile.genres_json or []),
            moods=list(profile.moods_json or []),
            dislikes=profile.dislikes or "",
            sources=sources,
            research_context=ctx,
        )
    except BookLLMUnavailable as exc:
        raise HTTPException(503, str(exc)) from None
    except ProviderError as exc:
        raise HTTPException(502, str(exc)) from None


@router.post("/wishlist", status_code=201)
def add_wishlist_route(
    body: AddWishlistRequest,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    profile = get_or_create_taste_profile(db, user.id)
    item = add_wishlist_item(
        db,
        profile,
        title=body.title,
        author=body.author,
        genre=body.genre,
        reason=body.reason,
    )
    _safe_auto_backup(db, user.id, settings, reason="wishlist_add")
    return {"item": item, "wishlist": list(profile.wishlist_json or [])}


@router.delete("/wishlist/{item_id}")
def delete_wishlist_route(
    item_id: str,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    profile = get_or_create_taste_profile(db, user.id)
    removed = remove_wishlist_item(db, profile, item_id)
    if not removed:
        raise HTTPException(404, "Élément introuvable dans votre liste À lire.")
    _safe_auto_backup(db, user.id, settings, reason="wishlist_del")
    return {"wishlist": list(profile.wishlist_json or [])}


# ----------------------------------------- Sauvegarde locale, Export & Import


@router.get("/backup-status")
def get_books_backup_status_route(
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    return get_user_books_backup_status(user.id, settings)


@router.get("/export")
def export_books_json_route(
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> Response:
    payload = build_user_books_export_payload(db, user.id)
    _safe_auto_backup(db, user.id, settings, reason="manual_export")
    encoded = json.dumps(payload, ensure_ascii=False, indent=2).encode("utf-8")
    return Response(
        content=encoded,
        media_type="application/json; charset=utf-8",
        headers={
            "Content-Disposition": 'attachment; filename="clair-fiches-de-lecture-backup.json"',
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "no-store",
        },
    )


@router.post("/import")
def import_books_json_route(
    body: ImportBooksBackupRequest,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    raw_size = len(json.dumps(body.backup, ensure_ascii=False).encode("utf-8"))
    if raw_size > MAX_BOOKS_IMPORT_BYTES:
        raise HTTPException(413, "Fichier de sauvegarde trop volumineux (max 10 Mo).")
    _safe_auto_backup(db, user.id, settings, reason="pre_import")
    try:
        stats = restore_books_from_payload(db, user.id, body.backup, mode=body.mode)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None
    _safe_auto_backup(db, user.id, settings, reason="post_import")
    return {"status": "ok", **stats}


@router.post("/restore-local-backup")
def restore_local_books_backup_route(
    mode: Literal["merge", "replace"] = "merge",
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    payload = load_local_books_backup_payload(user.id, settings)
    if payload is None:
        raise HTTPException(404, "Aucune sauvegarde locale trouvée sur le disque pour votre compte.")
    try:
        stats = restore_books_from_payload(db, user.id, payload, mode=mode)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None
    return {"status": "ok", **stats}


@router.post("/manual", status_code=201)
def create_manual_book_sheet_route(
    body: CreateManualBookSheetRequest,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Crée une fiche de lecture locale manuellement (100 % hors-ligne, sans SearXNG ni IA)."""
    payload: dict[str, Any] = {
        "title": body.title.strip(),
        "author": body.author.strip(),
        "publication_year": body.publication_year.strip(),
        "genre": body.genre.strip(),
        "literary_movement": body.literary_movement.strip(),
        "study_level": body.study_level,
        "summary_mode": "pages",
        "summary_pages": 1,
        "summary": {
            "mode": "pages",
            "target_pages": 1,
            "overview": body.summary_overview.strip(),
            "pages": [],
            "chapters": [],
        },
        "characters": [],
        "places": [],
        "plots": {"main_plot": "", "narrative_arc": [], "subplots": [], "central_conflicts": []},
        "critiques": {
            "historical_reception": "",
            "modern_analysis": "",
            "strengths": [],
            "debates_and_limits": [],
            "legacy": "",
        },
        "french_studies": {
            "historical_context": "",
            "themes": [],
            "essay_topics": [],
            "stylistic_devices": [],
            "key_quotes": [],
            "comparable_works": [],
            "exam_tips": [],
        },
        "quiz": [],
        "sources": [],
    }
    sheet = create_book_sheet(db, user.id, payload, [])
    if body.personal_notes.strip():
        update_book_sheet_meta(db, sheet, personal_notes=body.personal_notes)
    _safe_auto_backup(db, user.id, settings, reason="manual_create")
    return sheet_to_detail_dict(sheet)


# ----------------------------------------------------------- Fiches de Lecture


@router.get("")
def list_book_sheets_route(
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    sheets = list_book_sheets(db, user.id)
    return {"items": [sheet_to_summary_dict(s) for s in sheets]}


@router.post("/collect-sources", status_code=202)
async def collect_book_sources_route(
    body: CollectSourcesRequest,
    request: Request,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Crée immédiatement le livre en base locale et lance la collecte multi-sources (Web/Presse/Radio/Vidéos) en arrière-plan."""
    assert_online_provider(settings, "la collecte multi-sources SearXNG")
    payload: dict[str, Any] = {
        "title": body.title.strip(),
        "author": body.author.strip(),
        "publication_year": "",
        "genre": "",
        "literary_movement": "",
        "study_level": body.study_level,
        "summary_mode": "pages",
        "summary_pages": 3,
        "summary": {
            "mode": "pages",
            "target_pages": 3,
            "overview": "",
            "pages": [],
            "chapters": [],
        },
        "characters": [],
        "places": [],
        "plots": {"main_plot": "", "narrative_arc": [], "subplots": [], "central_conflicts": []},
        "critiques": {"historical_reception": "", "modern_analysis": "", "strengths": [], "debates_and_limits": [], "legacy": ""},
        "french_studies": {
            "historical_context": "",
            "themes": [],
            "essay_topics": [],
            "stylistic_devices": [],
            "key_quotes": [],
            "comparable_works": [],
            "exam_tips": [],
        },
        "quiz": [],
        "sources": [],
    }
    sheet = create_book_sheet(db, user.id, payload, [])
    start_book_sources_job(
        request.app.state.sessions,
        settings,
        user_id=user.id,
        sheet_id=sheet.id,
    )
    db.refresh(sheet)
    _safe_auto_backup(db, user.id, settings, reason="collect_sources_init")
    return sheet_to_detail_dict(sheet)


@router.post("/{sheet_id}/sources/refresh", status_code=202)
async def refresh_book_sources_route(
    sheet_id: str,
    request: Request,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Relance la collecte multi-sources en arrière-plan pour un livre existant (préserve les ajouts manuels)."""
    assert_online_provider(settings, "la collecte multi-sources SearXNG")
    sheet = get_book_sheet(db, user.id, sheet_id)
    if sheet is None:
        raise HTTPException(404, "Fiche de lecture introuvable.")
    start_book_sources_job(
        request.app.state.sessions,
        settings,
        user_id=user.id,
        sheet_id=sheet.id,
    )
    db.refresh(sheet)
    return sheet_to_detail_dict(sheet)


@router.patch("/{sheet_id}/sources/{source_id}")
def toggle_book_source_route(
    sheet_id: str,
    source_id: str,
    body: ToggleSourceRequest,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Coche ou décoche une source du dossier (100 % actif hors-ligne)."""
    sheet = get_book_sheet(db, user.id, sheet_id)
    if sheet is None:
        raise HTTPException(404, "Fiche de lecture introuvable.")
    sources = [dict(s) if isinstance(s, dict) else s for s in (sheet.sources_json or [])]
    found = False
    for s in sources:
        if isinstance(s, dict) and str(s.get("id") or "") == source_id:
            s["selected"] = bool(body.selected)
            found = True
            break
    if not found:
        raise HTTPException(404, "Source introuvable dans ce dossier.")
    update_book_sources_dossier(db, sheet, sources_json=sources)
    _safe_auto_backup(db, user.id, settings, reason="source_toggle")
    return sheet_to_detail_dict(sheet)


@router.post("/{sheet_id}/sources/manual", status_code=201)
async def add_manual_book_source_route(
    sheet_id: str,
    body: AddManualSourceRequest,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Ajoute une source manuelle (texte collé 100 % hors-ligne, ou URL web/YouTube en ligne)."""
    if not body.url.strip() and not body.text.strip():
        raise HTTPException(422, "Fournissez au moins une URL ou un texte à ajouter.")
    sheet = get_book_sheet(db, user.id, sheet_id)
    if sheet is None:
        raise HTTPException(404, "Fiche de lecture introuvable.")
    card = await build_manual_source_card(
        settings,
        title=body.title,
        url=body.url,
        text=body.text,
    )
    sources = [card, *list(sheet.sources_json or [])]
    update_book_sources_dossier(db, sheet, sources_json=sources)
    _safe_auto_backup(db, user.id, settings, reason="source_manual_add")
    return sheet_to_detail_dict(sheet)


@router.delete("/{sheet_id}/sources/{source_id}")
def delete_book_source_route(
    sheet_id: str,
    source_id: str,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Supprime une source du dossier (100 % actif hors-ligne)."""
    sheet = get_book_sheet(db, user.id, sheet_id)
    if sheet is None:
        raise HTTPException(404, "Fiche de lecture introuvable.")
    sources = list(sheet.sources_json or [])
    filtered = [s for s in sources if not (isinstance(s, dict) and str(s.get("id") or "") == source_id)]
    if len(filtered) == len(sources):
        raise HTTPException(404, "Source introuvable dans ce dossier.")
    update_book_sources_dossier(db, sheet, sources_json=filtered)
    _safe_auto_backup(db, user.id, settings, reason="source_delete")
    return sheet_to_detail_dict(sheet)


@router.post("/{sheet_id}/sources/evaluate")
async def evaluate_book_sources_format_route(
    sheet_id: str,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Ré-évalue le type de résumé conseillé (X pages vs Chapitre par chapitre) selon les sources cochées (Decision 2 en ligne / heuristique hors-ligne)."""
    sheet = get_book_sheet(db, user.id, sheet_id)
    if sheet is None:
        raise HTTPException(404, "Fiche de lecture introuvable.")
    verdict = await evaluate_dossier_with_decision_2(
        settings,
        title=sheet.title,
        author=sheet.author or "",
        sources=list(sheet.sources_json or []),
    )
    update_book_sources_dossier(
        db,
        sheet,
        dossier_meta={
            "verdict": verdict,
            "sources_count": len(sheet.sources_json or []),
            "updated_at": sheet.updated_at.isoformat() if sheet.updated_at else None,
        },
    )
    _safe_auto_backup(db, user.id, settings, reason="sources_evaluate")
    return sheet_to_detail_dict(sheet)


@router.post("/{sheet_id}/generate-from-sources")
async def generate_book_sheet_from_sources_route(
    sheet_id: str,
    body: GenerateFromSourcesRequest,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Génère ou met à jour la fiche complète exclusivement à partir des sources cochées du dossier."""
    assert_online_provider(settings, "la génération de fiche depuis les sources retenues")
    sheet = get_book_sheet(db, user.id, sheet_id)
    if sheet is None:
        raise HTTPException(404, "Fiche de lecture introuvable.")

    selected_sources, ctx = compile_selected_sources_context(list(sheet.sources_json or []))
    if not selected_sources:
        raise HTTPException(422, "Sélectionnez au moins une source dans l'onglet Sources avant de générer la fiche.")

    level = body.study_level or sheet.study_level or "lycee"
    try:
        payload, flashcards = await generate_book_sheet_content(
            settings,
            title=sheet.title,
            author=sheet.author,
            study_level=level,
            summary_mode=body.summary_mode,
            summary_pages=body.summary_pages,
            sources=selected_sources,
            research_context=ctx,
        )
    except BookLLMUnavailable as exc:
        raise HTTPException(503, str(exc)) from None
    except ProviderError as exc:
        raise HTTPException(502, str(exc)) from None

    apply_generated_content_to_existing_sheet(db, sheet, payload, flashcards)
    _safe_auto_backup(db, user.id, settings, reason="generate_from_sources")
    return sheet_to_detail_dict(sheet)


@router.post("/probe")
async def probe_book_route(
    body: ProbeBookRequest,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Recherche préalable SearXNG + lecture pages + audit de suffisance (livre classique vs récent)."""
    assert_online_provider(settings, "l'analyse préalable SearXNG du livre")
    try:
        return await probe_book_coverage(
            settings,
            user_id=user.id,
            title=body.title,
            author=body.author,
            study_level=body.study_level,
        )
    except ProviderError as exc:
        raise HTTPException(502, str(exc)) from None


@router.post("/generate", status_code=201)
async def generate_book_sheet_route(
    body: GenerateBookSheetRequest,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    assert_online_provider(settings, "la génération d'une fiche de lecture")
    try:
        cached = get_cached_probe(user.id, body.probe_id)
        if cached is not None:
            sources = list(cached["sources"])
            ctx = str(cached["research_context"])
        else:
            sources, ctx = await research_book_on_searxng(
                settings,
                title=body.title,
                author=body.author,
                study_level=body.study_level,
                summary_mode=body.summary_mode,
            )
        payload, flashcards = await generate_book_sheet_content(
            settings,
            title=body.title,
            author=body.author,
            study_level=body.study_level,
            summary_mode=body.summary_mode,
            summary_pages=body.summary_pages,
            sources=sources,
            research_context=ctx,
        )
    except BookLLMUnavailable as exc:
        raise HTTPException(503, str(exc)) from None
    except ProviderError as exc:
        raise HTTPException(502, str(exc)) from None

    sheet = create_book_sheet(db, user.id, payload, flashcards)
    _safe_auto_backup(db, user.id, settings, reason="generate")
    return sheet_to_detail_dict(sheet)


@router.get("/{sheet_id}")
def get_book_sheet_route(
    sheet_id: str,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    sheet = get_book_sheet(db, user.id, sheet_id)
    if sheet is None:
        raise HTTPException(404, "Fiche de lecture introuvable.")
    return sheet_to_detail_dict(sheet)


@router.patch("/{sheet_id}")
def update_book_sheet_route(
    sheet_id: str,
    body: UpdateBookSheetRequest,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    sheet = get_book_sheet(db, user.id, sheet_id)
    if sheet is None:
        raise HTTPException(404, "Fiche de lecture introuvable.")
    update_book_sheet_meta(
        db,
        sheet,
        personal_notes=body.personal_notes,
        rating=body.rating,
        clear_rating=body.clear_rating,
        title=body.title,
        author=body.author,
        study_level=body.study_level,
    )
    _safe_auto_backup(db, user.id, settings, reason="update_meta")
    return sheet_to_detail_dict(sheet)


@router.delete("/{sheet_id}", status_code=204)
def delete_book_sheet_route(
    sheet_id: str,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> Response:
    sheet = get_book_sheet(db, user.id, sheet_id)
    if sheet is None:
        raise HTTPException(404, "Fiche de lecture introuvable.")
    cancel_comic_job(sheet_id)
    cancel_sources_job(sheet_id)
    delete_book_sheet(db, sheet)
    delete_comic_sheet_assets(settings, user.id, sheet_id)
    _safe_auto_backup(db, user.id, settings, reason="delete", allow_empty=True)
    return Response(status_code=204)


# ---------------------------------------------- Présentation BD Nano Banana 3


@router.post("/{sheet_id}/comic/generate", status_code=202)
async def generate_book_comic_route(
    sheet_id: str,
    body: GenerateBookComicRequest,
    request: Request,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Lance la génération BD en tâche asynchrone de fond (continue même si l'utilisateur change d'onglet)."""
    assert_online_provider(settings, "la génération de la présentation BD Nano Banana 3")
    sheet = get_book_sheet(db, user.id, sheet_id)
    if sheet is None:
        raise HTTPException(404, "Fiche de lecture introuvable.")

    start_book_comic_job(
        request.app.state.sessions,
        settings,
        user_id=user.id,
        sheet_id=sheet.id,
        pages_count=body.pages_count,
        style_id=body.style,
        aspect_ratio=body.aspect_ratio,
    )
    db.refresh(sheet)
    return sheet_to_detail_dict(sheet)


@router.post("/{sheet_id}/comic/pages/{page_number}/regenerate", status_code=202)
async def regenerate_book_comic_page_route(
    sheet_id: str,
    page_number: int,
    body: RegenerateComicPageRequest,
    request: Request,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Lance la retouche d'une planche BD en tâche asynchrone de fond."""
    assert_online_provider(settings, "la régénération d'une planche BD Nano Banana 3")
    sheet = get_book_sheet(db, user.id, sheet_id)
    if sheet is None:
        raise HTTPException(404, "Fiche de lecture introuvable.")
    comic_data = (sheet.summary_json or {}).get("comic_presentation")
    if not isinstance(comic_data, dict):
        raise HTTPException(404, "Aucune présentation BD générée pour cette fiche.")

    start_book_comic_page_regen_job(
        request.app.state.sessions,
        settings,
        user_id=user.id,
        sheet_id=sheet.id,
        page_number=page_number,
        revision_note=body.revision_note,
        existing_comic=dict(comic_data),
    )
    db.refresh(sheet)
    return sheet_to_detail_dict(sheet)


@router.post("/{sheet_id}/comic/retry-failed", status_code=202)
async def retry_failed_book_comic_pages_route(
    sheet_id: str,
    request: Request,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Relance en tâche de fond uniquement les planches BD en échec ou en attente."""
    assert_online_provider(settings, "la relance des planches BD en échec")
    sheet = get_book_sheet(db, user.id, sheet_id)
    if sheet is None:
        raise HTTPException(404, "Fiche de lecture introuvable.")
    comic_data = (sheet.summary_json or {}).get("comic_presentation")
    if not isinstance(comic_data, dict):
        raise HTTPException(404, "Aucune présentation BD générée pour cette fiche.")

    start_book_comic_retry_failed_job(
        request.app.state.sessions,
        settings,
        user_id=user.id,
        sheet_id=sheet.id,
        existing_comic=dict(comic_data),
    )
    db.refresh(sheet)
    return sheet_to_detail_dict(sheet)


@router.get("/{sheet_id}/comic/pages/{page_number}/image")
def get_book_comic_page_image_route(
    sheet_id: str,
    page_number: int,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> Response:
    """Sert une planche BD locale (100 % actif hors-ligne, isolé par `user_id`)."""
    sheet = get_book_sheet(db, user.id, sheet_id)
    if sheet is None:
        raise HTTPException(404, "Fiche de lecture introuvable.")
    found = get_comic_page_image_path(settings, user.id, sheet.id, page_number)
    if found is None:
        raise HTTPException(404, "Image de planche BD introuvable.")
    path, mime = found
    return Response(
        content=path.read_bytes(),
        media_type=mime,
        headers={
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "private, max-age=86400",
        },
    )


@router.get("/{sheet_id}/comic/pdf")
def export_book_comic_pdf_route(
    sheet_id: str,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> Response:
    """Compile toutes les planches BD locales en un fichier PDF multi-pages (100 % actif hors-ligne)."""
    sheet = get_book_sheet(db, user.id, sheet_id)
    if sheet is None:
        raise HTTPException(404, "Fiche de lecture introuvable.")
    comic_data = (sheet.summary_json or {}).get("comic_presentation")
    if not isinstance(comic_data, dict):
        raise HTTPException(404, "Aucune présentation BD générée pour cette fiche.")
    pdf_bytes = build_book_comic_pdf(settings, user_id=user.id, sheet_id=sheet.id, comic_data=comic_data)
    if not pdf_bytes:
        raise HTTPException(404, "Aucune planche BD illustrée disponible pour l'export PDF.")
    slug = re.sub(r"[^a-z0-9]+", "-", sheet.title.lower()).strip("-")[:60] or "livre"
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{slug}-bd.pdf"',
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "no-store",
        },
    )


@router.post("/{sheet_id}/regenerate-purpose")
async def regenerate_purpose_route(
    sheet_id: str,
    body: RegeneratePurposeRequest | None = None,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Génère ou met à jour la section « Intention, morale, apports & essentiel » arbitrée par Decision 2."""
    assert_online_provider(settings, "la génération de l'intention et de la morale du livre")
    sheet = get_book_sheet(db, user.id, sheet_id)
    if sheet is None:
        raise HTTPException(404, "Fiche de lecture introuvable.")

    merged_sources: list[dict[str, Any]] | None = None
    refresh_web = bool(body.refresh_web) if body else False
    try:
        if refresh_web or not (sheet.sources_json or []):
            new_sources, ctx = await research_book_on_searxng(
                settings,
                title=sheet.title,
                author=sheet.author,
                study_level=sheet.study_level,
                summary_mode=sheet.summary_mode,
            )
            merged_sources, _ = merge_unique_book_sources(list(sheet.sources_json or []), new_sources)
        else:
            ctx = "\n\n".join(
                f"{s.get('title', '')} ({s.get('domain', '')}) : {s.get('summary') or s.get('snippet') or ''}"
                for s in (sheet.sources_json or [])[:15]
                if isinstance(s, dict)
            )
        purpose = await regenerate_book_purpose(
            settings,
            title=sheet.title,
            author=sheet.author,
            study_level=sheet.study_level,
            research_context=ctx,
        )
    except BookLLMUnavailable as exc:
        raise HTTPException(503, str(exc)) from None
    except ProviderError as exc:
        raise HTTPException(502, str(exc)) from None

    update_book_sheet_purpose(db, sheet, purpose, merged_sources=merged_sources)
    _safe_auto_backup(db, user.id, settings, reason="regenerate_purpose")
    return sheet_to_detail_dict(sheet)


@router.post("/{sheet_id}/refresh-web")
async def refresh_book_sheet_web_route(
    sheet_id: str,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Relance SearXNG pour un livre récent et actualise sources/critiques/intention sans perdre les notes ni SM-2."""
    assert_online_provider(settings, "la mise à jour SearXNG de la fiche de lecture")
    sheet = get_book_sheet(db, user.id, sheet_id)
    if sheet is None:
        raise HTTPException(404, "Fiche de lecture introuvable.")

    try:
        new_sources, ctx = await research_book_on_searxng(
            settings,
            title=sheet.title,
            author=sheet.author,
            study_level=sheet.study_level,
            summary_mode=sheet.summary_mode,
        )
        merged_sources, added_count = merge_unique_book_sources(list(sheet.sources_json or []), new_sources)
        critiques, french_studies = await refresh_book_web_analysis(
            settings,
            title=sheet.title,
            author=sheet.author,
            study_level=sheet.study_level,
            research_context=ctx,
        )
    except BookLLMUnavailable as exc:
        raise HTTPException(503, str(exc)) from None
    except ProviderError as exc:
        raise HTTPException(502, str(exc)) from None

    refresh_book_sheet_web_data(
        db,
        sheet,
        merged_sources=merged_sources,
        critiques=critiques,
        french_studies=french_studies,
    )
    _safe_auto_backup(db, user.id, settings, reason="refresh_web")
    return {
        "sheet": sheet_to_detail_dict(sheet),
        "added_sources_count": added_count,
    }


@router.post("/{sheet_id}/regenerate-summary")
async def regenerate_summary_route(
    sheet_id: str,
    body: RegenerateSummaryRequest,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    assert_online_provider(settings, "la régénération du résumé")
    sheet = get_book_sheet(db, user.id, sheet_id)
    if sheet is None:
        raise HTTPException(404, "Fiche de lecture introuvable.")
    try:
        sources = list(sheet.sources_json or [])
        if body.refresh_web or not sources:
            sources, ctx = await research_book_on_searxng(
                settings,
                title=sheet.title,
                author=sheet.author,
                study_level=sheet.study_level,
                summary_mode=body.summary_mode,
            )
        else:
            ctx = format_sources_context(sources)
        new_summary = await regenerate_book_summary(
            settings,
            title=sheet.title,
            author=sheet.author,
            study_level=sheet.study_level,
            summary_mode=body.summary_mode,
            summary_pages=body.summary_pages,
            research_context=ctx,
        )
    except BookLLMUnavailable as exc:
        raise HTTPException(503, str(exc)) from None
    except ProviderError as exc:
        raise HTTPException(502, str(exc)) from None

    update_book_summary(
        db,
        sheet,
        summary_mode=body.summary_mode,
        summary_pages=body.summary_pages,
        summary_json=new_summary,
        sources_json=sources if body.refresh_web else None,
    )
    _safe_auto_backup(db, user.id, settings, reason="regen_summary")
    return sheet_to_detail_dict(sheet)


@router.post("/{sheet_id}/regenerate-revision")
async def regenerate_revision_route(
    sheet_id: str,
    body: RegenerateRevisionRequest,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    assert_online_provider(settings, "la régénération des outils de révision")
    sheet = get_book_sheet(db, user.id, sheet_id)
    if sheet is None:
        raise HTTPException(404, "Fiche de lecture introuvable.")
    try:
        new_quiz, new_cards = await generate_targeted_book_revision(
            settings,
            sheet=sheet,
            count=body.count,
            theme=body.theme,
            quiz_mode=body.quiz_mode,
            regenerate_quiz=body.regenerate_quiz,
            add_flashcards=body.add_flashcards,
        )
    except BookLLMUnavailable as exc:
        raise HTTPException(503, str(exc)) from None
    except ProviderError as exc:
        raise HTTPException(502, str(exc)) from None

    update_book_revision(
        db,
        sheet,
        quiz_json=new_quiz if body.regenerate_quiz else None,
        new_flashcards=new_cards if body.add_flashcards else None,
    )
    _safe_auto_backup(db, user.id, settings, reason="regen_revision")
    return sheet_to_detail_dict(sheet)


@router.post("/{sheet_id}/quiz-result")
def record_quiz_result_route(
    sheet_id: str,
    body: QuizResultRequest,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    sheet = get_book_sheet(db, user.id, sheet_id)
    if sheet is None:
        raise HTTPException(404, "Fiche de lecture introuvable.")
    record_quiz_result(db, sheet, body.score_pct)
    _safe_auto_backup(db, user.id, settings, reason="quiz_result")
    return sheet_to_summary_dict(sheet)


# ------------------------------------------------------------------ Flashcards


@router.post("/{sheet_id}/flashcards", status_code=201)
def create_flashcard_route(
    sheet_id: str,
    body: CreateFlashcardRequest,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    sheet = get_book_sheet(db, user.id, sheet_id)
    if sheet is None:
        raise HTTPException(404, "Fiche de lecture introuvable.")
    card = create_book_flashcard(
        db,
        sheet,
        front=body.front,
        back=body.back,
        hint=body.hint,
        category=body.category,
    )
    _safe_auto_backup(db, user.id, settings, reason="card_create")
    return flashcard_to_dict(card)


@router.patch("/{sheet_id}/flashcards/{card_id}")
def update_flashcard_route(
    sheet_id: str,
    card_id: str,
    body: UpdateFlashcardRequest,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    card = get_book_flashcard(db, user.id, sheet_id, card_id)
    if card is None:
        raise HTTPException(404, "Flashcard introuvable.")
    update_book_flashcard(
        db,
        card,
        front=body.front,
        back=body.back,
        hint=body.hint,
        category=body.category,
    )
    _safe_auto_backup(db, user.id, settings, reason="card_update")
    return flashcard_to_dict(card)


@router.delete("/{sheet_id}/flashcards/{card_id}", status_code=204)
def delete_flashcard_route(
    sheet_id: str,
    card_id: str,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> Response:
    card = get_book_flashcard(db, user.id, sheet_id, card_id)
    if card is None:
        raise HTTPException(404, "Flashcard introuvable.")
    delete_book_flashcard(db, card)
    _safe_auto_backup(db, user.id, settings, reason="card_delete")
    return Response(status_code=204)


@router.post("/{sheet_id}/flashcards/{card_id}/review")
def review_flashcard_route(
    sheet_id: str,
    card_id: str,
    body: ReviewFlashcardRequest,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    card = get_book_flashcard(db, user.id, sheet_id, card_id)
    if card is None:
        raise HTTPException(404, "Flashcard introuvable.")
    review_book_flashcard(db, card, body.quality)
    _safe_auto_backup(db, user.id, settings, reason="card_review")
    return flashcard_to_dict(card)


# ------------------------------------------------------------ Tuteurs IA Livre


class BookTutorSettingsRequest(BaseModel):
    allow_off_book: bool | None = None
    difficulty_level: int | None = Field(default=None, ge=1, le=10)


class BookTutorOpenerRequest(BaseModel):
    difficulty_level: int | None = Field(default=None, ge=1, le=10)


class BookTutorMessageRequest(BaseModel):
    question: str = Field(..., min_length=1, max_length=16_000)
    difficulty_level: int | None = Field(default=None, ge=1, le=10)


def _require_valid_tutor_persona(persona: str) -> str:
    try:
        return validate_book_tutor_persona(persona)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


def _serialize_tutor_thread_response(thread: dict[str, Any], persona: str) -> dict[str, Any]:
    messages = list(thread.get("messages") or [])
    return {
        "persona": persona,
        "allow_off_book": bool(thread.get("allow_off_book", False)),
        "difficulty_level": int(thread.get("difficulty_level") or 5),
        "messages": messages,
        "socrates_progress": compute_book_socrates_progress(messages) if persona == "socrates" else None,
        "updated_at": thread.get("updated_at"),
    }


@router.get("/{sheet_id}/tutors/{persona}")
def get_book_tutor_route(
    sheet_id: str,
    persona: str,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    clean_persona = _require_valid_tutor_persona(persona)
    sheet = get_book_sheet(db, user.id, sheet_id)
    if sheet is None:
        raise HTTPException(404, "Fiche de lecture introuvable.")
    thread = get_book_tutor_thread(sheet, clean_persona)
    return _serialize_tutor_thread_response(thread, clean_persona)


@router.patch("/{sheet_id}/tutors/{persona}/settings")
def update_book_tutor_settings_route(
    sheet_id: str,
    persona: str,
    body: BookTutorSettingsRequest,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    clean_persona = _require_valid_tutor_persona(persona)
    sheet = get_book_sheet(db, user.id, sheet_id)
    if sheet is None:
        raise HTTPException(404, "Fiche de lecture introuvable.")
    thread = update_book_tutor_settings(
        db,
        sheet,
        clean_persona,
        allow_off_book=body.allow_off_book,
        difficulty_level=body.difficulty_level,
    )
    _safe_auto_backup(db, user.id, settings, reason="tutor_settings")
    return _serialize_tutor_thread_response(thread, clean_persona)


@router.post("/{sheet_id}/tutors/{persona}/opener")
async def create_book_tutor_opener_route(
    sheet_id: str,
    persona: str,
    body: BookTutorOpenerRequest | None = None,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    clean_persona = _require_valid_tutor_persona(persona)
    sheet = get_book_sheet(db, user.id, sheet_id)
    if sheet is None:
        raise HTTPException(404, "Fiche de lecture introuvable.")

    thread = get_book_tutor_thread(sheet, clean_persona)
    existing_messages = list(thread["messages"])
    if existing_messages:
        first_assistant = next((m for m in existing_messages if m.get("role") == "assistant"), existing_messages[0])
        return {
            "created": False,
            "message": first_assistant,
            "socrates_progress": (
                compute_book_socrates_progress(existing_messages) if clean_persona == "socrates" else None
            ),
        }

    assert_online_provider(settings, "l'amorce du tuteur de fiche de lecture")
    try:
        created, opener_msg = await generate_book_tutor_opener(
            sheet=sheet,
            persona=clean_persona,
            existing_messages=existing_messages,
            settings=settings,
            difficulty_level=body.difficulty_level if body else thread["difficulty_level"],
        )
    except BookLLMUnavailable as exc:
        raise HTTPException(503, str(exc)) from exc
    except ProviderError as exc:
        raise HTTPException(503, f"Tuteur indisponible : {exc}") from exc

    if created:
        updated_messages = [opener_msg]
        save_book_tutor_thread(
            db,
            sheet,
            clean_persona,
            messages=updated_messages,
            difficulty_level=body.difficulty_level if body and body.difficulty_level is not None else None,
        )
        _safe_auto_backup(db, user.id, settings, reason="tutor_opener")
    else:
        updated_messages = existing_messages

    return {
        "created": created,
        "message": opener_msg,
        "socrates_progress": (
            compute_book_socrates_progress(updated_messages) if clean_persona == "socrates" else None
        ),
    }


@router.post("/{sheet_id}/tutors/{persona}/messages")
async def stream_book_tutor_message_route(
    sheet_id: str,
    persona: str,
    body: BookTutorMessageRequest,
    request: Request,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> StreamingResponse:
    clean_persona = _require_valid_tutor_persona(persona)
    sheet = get_book_sheet(db, user.id, sheet_id)
    if sheet is None:
        raise HTTPException(404, "Fiche de lecture introuvable.")
    assert_online_provider(settings, "la discussion avec le tuteur de fiche de lecture")

    existing_thread = get_book_tutor_thread(sheet, clean_persona)
    sessions_factory = request.app.state.sessions
    user_id = user.id

    def _persist_turn(
        *,
        updated_messages: list[dict[str, Any]],
        allow_off_book: bool,
        difficulty_level: int,
    ) -> None:
        with sessions_factory() as persist_db:
            fresh_sheet = get_book_sheet(persist_db, user_id, sheet_id)
            if fresh_sheet is None:
                return
            save_book_tutor_thread(
                persist_db,
                fresh_sheet,
                clean_persona,
                messages=updated_messages,
                allow_off_book=allow_off_book,
                difficulty_level=difficulty_level,
            )
            _safe_auto_backup(persist_db, user_id, settings, reason="tutor_chat")

    generator = stream_book_tutor_turn(
        db=db,
        sheet=sheet,
        user_id=user_id,
        persona=clean_persona,
        question=body.question,
        existing_thread=existing_thread,
        settings=settings,
        difficulty_level=body.difficulty_level,
        on_persist=_persist_turn,
    )
    return StreamingResponse(
        generator,
        media_type="text/event-stream; charset=utf-8",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "X-Accel-Buffering": "no",
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.delete("/{sheet_id}/tutors/{persona}")
def reset_book_tutor_route(
    sheet_id: str,
    persona: str,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    clean_persona = _require_valid_tutor_persona(persona)
    sheet = get_book_sheet(db, user.id, sheet_id)
    if sheet is None:
        raise HTTPException(404, "Fiche de lecture introuvable.")
    thread = reset_book_tutor_thread(db, sheet, clean_persona)
    _safe_auto_backup(db, user.id, settings, reason="tutor_reset")
    return _serialize_tutor_thread_response(thread, clean_persona)
