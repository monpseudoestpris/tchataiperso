"""Routeur FastAPI `/api/language/*` du Studio Langues (ADR-0014).

Toutes les routes exigent `current_user` et filtrent par `user_id` (profil, leçon, carte, conversation).
"""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..config import Settings
from ..deps import current_user, get_db, get_settings
from ..google_cloud import ProviderError
from ..language_catalog import (
    CUSTOM_SCENARIO_ID,
    DEFAULT_TEACHER_VOICE,
    catalog_payload,
    get_language,
    get_scenario,
    get_theme,
    is_valid_level,
    resolve_variant,
)
from ..language_content import (
    LanguageLLMUnavailable,
    build_quiz,
    check_typed_answer,
    compare_pronunciation,
    generate_vocab_lesson,
)
from ..language_conversation import (
    append_assistant_turn,
    append_user_message,
    build_objectives,
    generate_report,
    generate_turn,
    mark_objectives,
)
from ..language_courses import generate_graded_story, generate_grammar_sheet, generate_mini_course
from ..language_exercises import build_advanced_quiz, collect_mistake_notebook, generate_mistake_drills
from ..language_gamification import claim_quest, ensure_gamification_state, open_chest, spend_heart
from ..language_images import illustrate_lesson_content
from ..language_models import LanguageConversation, LanguageLesson, LanguageProfile
from ..language_placement import evaluate_placement, generate_placement_test
from ..language_pronunciation import (
    analyze_pronunciation_audio,
    generate_pronunciation_drills,
    generate_shadowing_session,
)
from ..offline_mode import OfflineModeError
from ..language_store import (
    award_xp,
    due_cards,
    enqueue_cards,
    get_owned_card,
    get_owned_conversation,
    get_owned_lesson,
    get_owned_profile,
    record_profile_activity,
    review_card,
    serialize_card,
    serialize_conversation,
    serialize_lesson,
    serialize_profile,
    upsert_profile,
)
from ..models import User
from ..tts_cache import TtsDiskCache, tts_cache_key
from ..voice import MAX_STT_AUDIO_BYTES, has_tts_access, is_valid_voice_id, synthesize_speech_google

router = APIRouter(prefix="/api/language", tags=["language"])
_logger = logging.getLogger("uvicorn.error")

XP_LESSON_COMPLETE = 15
XP_CARD_REVIEW = 2
XP_CONVERSATION_FINISH = 25


# ------------------------------------------------------------------ helpers


def _profile_or_404(db: Session, user: User, profile_id: str) -> LanguageProfile:
    profile = get_owned_profile(db, user.id, profile_id)
    if profile is None:
        raise HTTPException(404, "Profil de langue introuvable.")
    return profile


def _lang_variant(profile: LanguageProfile):
    language = get_language(profile.language)
    if language is None:
        raise HTTPException(409, "Langue du profil non prise en charge.")
    return language, resolve_variant(language, profile.variant)


def _provider_http_error(exc: Exception) -> HTTPException:
    if isinstance(exc, OfflineModeError):
        raise exc
    if isinstance(exc, LanguageLLMUnavailable):
        return HTTPException(503, str(exc))
    _logger.warning("Studio Langues : erreur fournisseur %s", exc)
    return HTTPException(502, str(exc))


def _tts_cache(request: Request, settings: Settings) -> TtsDiskCache:
    cache = getattr(request.app.state, "language_tts_cache", None)
    if cache is None:
        cache = TtsDiskCache(Path(settings.app_data_dir) / "tts_cache")
        request.app.state.language_tts_cache = cache
    return cache


# ------------------------------------------------------------------ catalogue & profils


@router.get("/catalog")
def get_catalog(_user: User = Depends(current_user)) -> dict[str, Any]:
    return catalog_payload()


class ProfileUpsert(BaseModel):
    language: str = Field(..., min_length=2, max_length=8)
    variant: str | None = Field(default=None, max_length=16)
    level: str = Field(default="A1", min_length=2, max_length=4)
    daily_goal_xp: int | None = Field(default=None, ge=10, le=200)


@router.get("/profiles")
def list_profiles(user: User = Depends(current_user), db: Session = Depends(get_db)) -> list[dict[str, Any]]:
    profiles = db.scalars(
        select(LanguageProfile).where(LanguageProfile.user_id == user.id).order_by(LanguageProfile.updated_at.desc())
    )
    return [serialize_profile(db, p) for p in profiles]


@router.post("/profiles")
def save_profile(body: ProfileUpsert, user: User = Depends(current_user), db: Session = Depends(get_db)) -> dict[str, Any]:
    level = body.level.strip().upper()
    if not is_valid_level(level):
        raise HTTPException(400, "Niveau CECRL invalide (A1 à C2).")
    try:
        profile = upsert_profile(
            db,
            user.id,
            language=body.language,
            variant=body.variant,
            level=level,
            daily_goal_xp=body.daily_goal_xp,
        )
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    db.commit()
    return serialize_profile(db, profile)


# ------------------------------------------------------------------ leçons


_VALID_LESSON_KINDS = {"vocab", "shadowing", "course", "grammar", "story"}


class LessonCreate(BaseModel):
    kind: str = Field(default="vocab", max_length=20)
    theme_id: str | None = Field(default=None, max_length=40)
    theme_label: str | None = Field(default=None, max_length=160)
    count: int = Field(default=10, ge=4, le=15)
    force_regenerate: bool = Field(default=False)


@router.get("/profiles/{profile_id}/lessons")
def list_lessons(
    profile_id: str,
    kind: str | None = Query(default=None, max_length=20),
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    profile = _profile_or_404(db, user, profile_id)
    stmt = select(LanguageLesson).where(LanguageLesson.profile_id == profile.id, LanguageLesson.user_id == user.id)
    if kind and kind.strip().lower() in _VALID_LESSON_KINDS:
        stmt = stmt.where(LanguageLesson.kind == kind.strip().lower())
    lessons = db.scalars(stmt.order_by(LanguageLesson.created_at.desc()).limit(200))
    return [serialize_lesson(lesson, with_content=False) for lesson in lessons]


@router.post("/profiles/{profile_id}/lessons")
async def create_lesson(
    profile_id: str,
    body: LessonCreate,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    profile = _profile_or_404(db, user, profile_id)
    language, variant = _lang_variant(profile)
    kind = (body.kind or "vocab").strip().lower()
    if kind not in _VALID_LESSON_KINDS:
        raise HTTPException(400, "Type de contenu invalide (vocab, shadowing, course, grammar, story).")
    theme = get_theme(body.theme_id)
    theme_id = theme["id"] if theme else ""
    theme_label = (theme["label"] if theme else (body.theme_label or "").strip())[:160]
    if not theme_label:
        raise HTTPException(400, "Choisissez un thème ou saisissez un thème libre.")

    # Réutiliser la leçon déjà sauvegardée pour ce (profil, type, niveau, thème) afin d'éviter toute régénération inutile
    existing_stmt = select(LanguageLesson).where(
        LanguageLesson.user_id == user.id,
        LanguageLesson.profile_id == profile.id,
        LanguageLesson.kind == kind,
        LanguageLesson.level == profile.level,
    )
    if theme_id:
        existing_stmt = existing_stmt.where(LanguageLesson.theme_id == theme_id)
    else:
        existing_stmt = existing_stmt.where(func.lower(LanguageLesson.theme_label) == theme_label.lower())
    existing = db.scalar(existing_stmt.order_by(LanguageLesson.created_at.desc()).limit(1))
    if existing is not None and not body.force_regenerate:
        return serialize_lesson(existing)

    try:
        if kind == "shadowing":
            generated = await generate_shadowing_session(
                settings, language=language, variant=variant, level=profile.level, theme_label=theme_label, count=min(body.count, 10)
            )
            content_json = {k: v for k, v in generated.items() if k != "title"}
        elif kind == "course":
            generated = await generate_mini_course(
                settings, language=language, variant=variant, level=profile.level, topic=theme_label
            )
            content_json = {k: v for k, v in generated.items() if k != "title"}
        elif kind == "grammar":
            generated = await generate_grammar_sheet(
                settings, language=language, variant=variant, level=profile.level, topic=theme_label
            )
            content_json = {k: v for k, v in generated.items() if k != "title"}
        elif kind == "story":
            generated = await generate_graded_story(
                settings, language=language, variant=variant, level=profile.level, theme_label=theme_label
            )
            content_json = {k: v for k, v in generated.items() if k != "title"}
        else:
            generated = await generate_vocab_lesson(
                settings, language=language, variant=variant, level=profile.level, theme_label=theme_label, count=body.count
            )
            content_json = {"intro_fr": generated["intro_fr"], "words": generated["words"], "model_used": generated["model_used"]}
    except (LanguageLLMUnavailable, ProviderError) as exc:
        raise _provider_http_error(exc) from exc

    if existing is not None:
        existing.title = generated["title"]
        existing.content_json = content_json
        db.commit()
        return serialize_lesson(existing)

    lesson = LanguageLesson(
        user_id=user.id,
        profile_id=profile.id,
        kind=kind,
        theme_id=theme_id,
        theme_label=theme_label,
        level=profile.level,
        title=generated["title"],
        content_json=content_json,
    )
    db.add(lesson)
    db.commit()
    return serialize_lesson(lesson)


@router.get("/lessons/{lesson_id}")
def get_lesson(lesson_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)) -> dict[str, Any]:
    lesson = get_owned_lesson(db, user.id, lesson_id)
    if lesson is None:
        raise HTTPException(404, "Leçon introuvable.")
    return serialize_lesson(lesson)


@router.delete("/lessons/{lesson_id}")
def delete_lesson(lesson_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)) -> dict[str, bool]:
    lesson = get_owned_lesson(db, user.id, lesson_id)
    if lesson is None:
        raise HTTPException(404, "Leçon introuvable.")
    db.delete(lesson)
    db.commit()
    return {"deleted": True}


@router.get("/lessons/{lesson_id}/quiz")
def lesson_quiz(
    lesson_id: str,
    size: int = Query(default=10, ge=3, le=30),
    seed: int | None = Query(default=None),
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    lesson = get_owned_lesson(db, user.id, lesson_id)
    if lesson is None:
        raise HTTPException(404, "Leçon introuvable.")
    words = (lesson.content_json or {}).get("words") or []
    return {"lesson_id": lesson.id, "items": build_quiz(words, size=size, seed=seed)}


@router.get("/lessons/{lesson_id}/advanced-quiz")
def lesson_advanced_quiz(
    lesson_id: str,
    size: int = Query(default=8, ge=2, le=20),
    seed: int | None = Query(default=None),
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    lesson = get_owned_lesson(db, user.id, lesson_id)
    if lesson is None:
        raise HTTPException(404, "Leçon introuvable.")
    words = (lesson.content_json or {}).get("words") or []
    return {"lesson_id": lesson.id, "items": build_advanced_quiz(words, size=size, seed=seed)}


class LessonComplete(BaseModel):
    score_pct: int = Field(default=0, ge=0, le=100)


@router.post("/lessons/{lesson_id}/complete")
def complete_lesson(
    lesson_id: str, body: LessonComplete, user: User = Depends(current_user), db: Session = Depends(get_db)
) -> dict[str, Any]:
    lesson = get_owned_lesson(db, user.id, lesson_id)
    if lesson is None:
        raise HTTPException(404, "Leçon introuvable.")
    profile = _profile_or_404(db, user, lesson.profile_id)
    created = enqueue_cards(
        db, profile, (lesson.content_json or {}).get("words") or [], lesson_id=lesson.id, theme_id=lesson.theme_id
    )
    lesson.best_score_pct = max(lesson.best_score_pct, body.score_pct)
    progress = award_xp(profile, XP_LESSON_COMPLETE + body.score_pct // 10)
    record_profile_activity(db, profile, event="lesson", score_pct=body.score_pct, lesson_kind=lesson.kind)
    db.commit()
    return {"cards_created": created, "progress": progress, "profile": serialize_profile(db, profile)}


@router.post("/lessons/{lesson_id}/illustrate")
async def illustrate_lesson(
    lesson_id: str,
    force: bool = Query(default=False),
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    lesson = get_owned_lesson(db, user.id, lesson_id)
    if lesson is None:
        raise HTTPException(404, "Leçon introuvable.")
    cache_path = Path(settings.app_data_dir) / "language_image_cache.json"
    updated_content, added = await illustrate_lesson_content(
        settings,
        dict(lesson.content_json or {}),
        fallback_query=lesson.theme_label or lesson.title,
        cache_path=cache_path,
        force=force,
    )
    lesson.content_json = updated_content
    db.commit()
    return {"lesson": serialize_lesson(lesson), "images_added": added}


# ------------------------------------------------------------------ cartes SM-2


@router.get("/profiles/{profile_id}/cards/due")
def list_due_cards(
    profile_id: str,
    limit: int = Query(default=20, ge=1, le=100),
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    profile = _profile_or_404(db, user, profile_id)
    return [serialize_card(card) for card in due_cards(db, profile, limit=limit)]


@router.get("/profiles/{profile_id}/review-quiz")
def review_quiz(
    profile_id: str,
    size: int = Query(default=10, ge=3, le=30),
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    profile = _profile_or_404(db, user, profile_id)
    cards = due_cards(db, profile, limit=40)
    words = [
        {"term": c.term, "translation": c.translation, "transliteration": c.transliteration, "emoji": c.emoji, "card_id": c.id}
        for c in cards
    ]
    return {"items": build_quiz(words, size=size)}


class CardReview(BaseModel):
    quality: int = Field(..., ge=0, le=5)


@router.post("/cards/{card_id}/review")
def post_card_review(card_id: str, body: CardReview, user: User = Depends(current_user), db: Session = Depends(get_db)) -> dict[str, Any]:
    card = get_owned_card(db, user.id, card_id)
    if card is None:
        raise HTTPException(404, "Carte introuvable.")
    profile = _profile_or_404(db, user, card.profile_id)
    review_card(card, body.quality)
    progress = award_xp(profile, XP_CARD_REVIEW)
    record_profile_activity(db, profile, event="card")
    db.commit()
    return {"card": serialize_card(card), "progress": progress}


# ------------------------------------------------------------------ prononciation & réponses


class PronunciationCheck(BaseModel):
    expected: str = Field(..., min_length=1, max_length=500)
    transcript: str = Field(default="", max_length=1000)
    language: str = Field(..., min_length=2, max_length=8)


@router.post("/pronunciation/check")
def check_pronunciation(body: PronunciationCheck, _user: User = Depends(current_user)) -> dict[str, Any]:
    language = get_language(body.language)
    if language is None:
        raise HTTPException(400, "Langue non prise en charge.")
    return compare_pronunciation(body.expected, body.transcript, script=language.script)


@router.post("/pronunciation/analyze")
async def analyze_pronunciation(
    file: UploadFile = File(...),
    expected: str = Form(..., min_length=1, max_length=500),
    language: str = Form(..., min_length=2, max_length=8),
    variant: str | None = Form(default=None, max_length=16),
    _user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    lang = get_language(language)
    if lang is None:
        raise HTTPException(400, "Langue non prise en charge.")
    resolved = resolve_variant(lang, variant)
    audio_bytes = await file.read(MAX_STT_AUDIO_BYTES + 1)
    if len(audio_bytes) > MAX_STT_AUDIO_BYTES:
        raise HTTPException(413, "L'enregistrement audio dépasse la limite autorisée de 15 Mo.")
    try:
        return await analyze_pronunciation_audio(
            settings,
            audio_bytes,
            expected=expected,
            language=lang,
            variant=resolved,
            filename=file.filename or "repeat.webm",
            content_type=file.content_type,
        )
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    except ProviderError as exc:
        raise _provider_http_error(exc) from exc


class PronunciationGenerateRequest(BaseModel):
    mode: str = Field(default="sentences", max_length=20)
    style: str = Field(default="natural", max_length=20)
    theme_id: str | None = Field(default=None, max_length=40)
    theme_label: str | None = Field(default=None, max_length=160)
    seed_words: list[str] = Field(default_factory=list, max_length=12)
    count: int = Field(default=6, ge=3, le=10)


class PronunciationCompleteRequest(BaseModel):
    items_practiced: int = Field(..., ge=1, le=50)
    average_score_pct: int = Field(default=0, ge=0, le=100)


@router.post("/profiles/{profile_id}/pronunciation/generate")
async def generate_pronunciation_session(
    profile_id: str,
    body: PronunciationGenerateRequest,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    profile = _profile_or_404(db, user, profile_id)
    language, variant = _lang_variant(profile)
    theme = get_theme(body.theme_id)
    theme_label = (theme["label"] if theme else (body.theme_label or "").strip())[:160]
    try:
        return await generate_pronunciation_drills(
            settings,
            language=language,
            variant=variant,
            level=profile.level,
            mode=body.mode,
            style=body.style,
            theme_label=theme_label,
            seed_words=body.seed_words,
            count=body.count,
        )
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    except (LanguageLLMUnavailable, ProviderError) as exc:
        raise _provider_http_error(exc) from exc


@router.post("/profiles/{profile_id}/pronunciation/complete")
def complete_pronunciation_session(
    profile_id: str,
    body: PronunciationCompleteRequest,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    profile = _profile_or_404(db, user, profile_id)
    xp_gain = min(20, max(5, body.items_practiced * 3))
    progress = award_xp(profile, xp_gain)
    record_profile_activity(db, profile, event="lesson")
    db.commit()
    return {"progress": progress, "profile": serialize_profile(db, profile)}


# ------------------------------------------------------------------ carnet d'erreurs


@router.get("/profiles/{profile_id}/mistakes")
def list_mistakes(
    profile_id: str,
    limit: int = Query(default=50, ge=1, le=100),
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    profile = _profile_or_404(db, user, profile_id)
    entries = collect_mistake_notebook(db, profile, limit=limit)
    return {"items": entries}


@router.post("/profiles/{profile_id}/mistakes/drills")
async def create_mistake_drills(
    profile_id: str,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    profile = _profile_or_404(db, user, profile_id)
    language, variant = _lang_variant(profile)
    mistakes = collect_mistake_notebook(db, profile, limit=12)
    if not mistakes:
        raise HTTPException(400, "Aucune erreur enregistrée : faites d'abord une conversation.")
    try:
        drills = await generate_mistake_drills(
            settings, language=language, variant=variant, level=profile.level, mistakes=mistakes
        )
    except (LanguageLLMUnavailable, ProviderError) as exc:
        raise _provider_http_error(exc) from exc
    return {"drills": drills}


class TypedAnswerCheck(BaseModel):
    expected: str = Field(..., min_length=1, max_length=500)
    given: str = Field(default="", max_length=500)


@router.post("/answers/check")
def check_answer(body: TypedAnswerCheck, _user: User = Depends(current_user)) -> dict[str, bool]:
    return {"correct": check_typed_answer(body.expected, body.given)}


# ------------------------------------------------------------------ TTS multilingue en cache


class LanguageTTSRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=800)
    language: str = Field(..., min_length=2, max_length=8)
    variant: str | None = Field(default=None, max_length=16)
    voice: str | None = Field(default=None, max_length=40)


@router.post("/tts")
async def language_tts(
    body: LanguageTTSRequest,
    request: Request,
    _user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> Response:
    language = get_language(body.language)
    if language is None:
        raise HTTPException(400, "Langue non prise en charge.")
    variant = resolve_variant(language, body.variant)
    voice = body.voice if is_valid_voice_id(body.voice) else DEFAULT_TEACHER_VOICE
    text = " ".join(body.text.split())
    cache = _tts_cache(request, settings)
    key = tts_cache_key(text, locale=variant.tts_locale, voice=voice)
    audio = cache.get(key)
    if audio is None:
        from ..offline_mode import assert_online_provider

        assert_online_provider(settings, "la synthèse vocale d'un segment non mis en cache")
        if not has_tts_access(settings):
            raise HTTPException(503, "La synthèse vocale nécessite une clé Google (Gemini TTS) côté serveur.")
        try:
            audio, _mime = await synthesize_speech_google(settings, text, voice=voice, language_code=variant.tts_locale)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        except OfflineModeError:
            raise
        except ProviderError as exc:
            _logger.warning("Studio Langues TTS : %s", exc)
            raise HTTPException(502, str(exc)) from exc
        if not getattr(settings, "demo_mode", False):
            cache.put(key, audio)
    return Response(
        content=audio,
        media_type="audio/wav",
        headers={"X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=86400"},
    )


# ------------------------------------------------------------------ conversations


class ConversationCreate(BaseModel):
    scenario_id: str = Field(default=CUSTOM_SCENARIO_ID, max_length=40)
    custom_brief: str = Field(default="", max_length=600)


class ConversationTurn(BaseModel):
    text: str = Field(..., min_length=1, max_length=1200)


@router.get("/profiles/{profile_id}/conversations")
def list_conversations(profile_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)) -> list[dict[str, Any]]:
    profile = _profile_or_404(db, user, profile_id)
    convs = db.scalars(
        select(LanguageConversation)
        .where(LanguageConversation.profile_id == profile.id, LanguageConversation.user_id == user.id)
        .order_by(LanguageConversation.created_at.desc())
        .limit(100)
    )
    return [serialize_conversation(c, with_messages=False) for c in convs]


@router.post("/profiles/{profile_id}/conversations")
async def start_conversation(
    profile_id: str,
    body: ConversationCreate,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    profile = _profile_or_404(db, user, profile_id)
    language, variant = _lang_variant(profile)
    scenario = get_scenario(body.scenario_id)
    brief = body.custom_brief.strip()
    if scenario is None and not brief:
        raise HTTPException(400, "Choisissez une situation ou décrivez une situation personnalisée.")
    objectives = build_objectives(scenario, brief)
    try:
        turn = await generate_turn(
            settings,
            language=language,
            variant=variant,
            level=profile.level,
            scenario=scenario,
            custom_brief=brief,
            messages=[],
            objective_count=len(objectives),
        )
    except (LanguageLLMUnavailable, ProviderError) as exc:
        raise _provider_http_error(exc) from exc
    conv = LanguageConversation(
        user_id=user.id,
        profile_id=profile.id,
        scenario_id=scenario.id if scenario else CUSTOM_SCENARIO_ID,
        title=scenario.title if scenario else brief[:120],
        custom_brief=brief,
        level=profile.level,
        voice=scenario.voice if scenario else DEFAULT_TEACHER_VOICE,
        status="active",
        messages_json=append_assistant_turn([], turn),
        objectives_json=objectives,
    )
    db.add(conv)
    db.commit()
    return serialize_conversation(conv)


@router.get("/conversations/{conversation_id}")
def get_conversation_detail(conversation_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)) -> dict[str, Any]:
    conv = get_owned_conversation(db, user.id, conversation_id)
    if conv is None:
        raise HTTPException(404, "Conversation introuvable.")
    return serialize_conversation(conv)


@router.delete("/conversations/{conversation_id}")
def delete_conversation(conversation_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)) -> dict[str, bool]:
    conv = get_owned_conversation(db, user.id, conversation_id)
    if conv is None:
        raise HTTPException(404, "Conversation introuvable.")
    db.delete(conv)
    db.commit()
    return {"deleted": True}


@router.post("/conversations/{conversation_id}/turn")
async def conversation_turn(
    conversation_id: str,
    body: ConversationTurn,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    conv = get_owned_conversation(db, user.id, conversation_id)
    if conv is None:
        raise HTTPException(404, "Conversation introuvable.")
    if conv.status != "active":
        raise HTTPException(409, "Cette conversation est terminée.")
    profile = _profile_or_404(db, user, conv.profile_id)
    language, variant = _lang_variant(profile)
    try:
        messages = append_user_message(list(conv.messages_json or []), body.text)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    objectives = list(conv.objectives_json or [])
    try:
        turn = await generate_turn(
            settings,
            language=language,
            variant=variant,
            level=conv.level,
            scenario=get_scenario(conv.scenario_id),
            custom_brief=conv.custom_brief,
            messages=messages,
            objective_count=len(objectives),
        )
    except (LanguageLLMUnavailable, ProviderError) as exc:
        raise _provider_http_error(exc) from exc
    conv.messages_json = append_assistant_turn(messages, turn)
    conv.objectives_json = mark_objectives(objectives, turn["objectives_done"])
    db.commit()
    return {
        "reply": turn["reply"],
        "corrections": turn["corrections"],
        "hint_fr": turn["hint_fr"],
        "ended": turn["ended"],
        "conversation": serialize_conversation(conv),
    }


@router.post("/conversations/{conversation_id}/finish")
async def finish_conversation(
    conversation_id: str,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    conv = get_owned_conversation(db, user.id, conversation_id)
    if conv is None:
        raise HTTPException(404, "Conversation introuvable.")
    profile = _profile_or_404(db, user, conv.profile_id)
    if conv.status == "finished" and conv.report_json:
        return {"conversation": serialize_conversation(conv), "cards_created": 0, "progress": None}
    language, variant = _lang_variant(profile)
    try:
        report = await generate_report(
            settings,
            language=language,
            variant=variant,
            level=conv.level,
            messages=list(conv.messages_json or []),
            objectives=list(conv.objectives_json or []),
        )
    except (LanguageLLMUnavailable, ProviderError) as exc:
        raise _provider_http_error(exc) from exc
    created = enqueue_cards(db, profile, report["new_words"], source_kind="conversation")
    conv.report_json = report
    conv.status = "finished"
    user_turns = sum(1 for m in (conv.messages_json or []) if m.get("role") == "user")
    progress = award_xp(profile, XP_CONVERSATION_FINISH if user_turns >= 3 else user_turns * 5)
    record_profile_activity(db, profile, event="conversation")
    db.commit()
    return {"conversation": serialize_conversation(conv), "cards_created": created, "progress": progress}


# ------------------------------------------------------------------ gamification & placement (V3)


@router.post("/profiles/{profile_id}/quests/{quest_id}/claim")
def claim_profile_quest(
    profile_id: str, quest_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)
) -> dict[str, Any]:
    profile = _profile_or_404(db, user, profile_id)
    state = ensure_gamification_state(profile.gamification_json, daily_goal_xp=profile.daily_goal_xp)
    try:
        updated, reward_xp = claim_quest(state, quest_id)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    profile.gamification_json = dict(updated)
    progress = award_xp(profile, reward_xp)
    db.commit()
    return {"reward_xp": reward_xp, "progress": progress, "profile": serialize_profile(db, profile)}


@router.post("/profiles/{profile_id}/chests/open")
def open_profile_chest(profile_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)) -> dict[str, Any]:
    profile = _profile_or_404(db, user, profile_id)
    state = ensure_gamification_state(profile.gamification_json, daily_goal_xp=profile.daily_goal_xp)
    try:
        updated, reward = open_chest(state)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    profile.gamification_json = dict(updated)
    if reward["kind"] == "xp":
        award_xp(profile, int(reward["amount"]))
    db.commit()
    return {"reward": reward, "profile": serialize_profile(db, profile)}


@router.post("/profiles/{profile_id}/hearts/spend")
def spend_profile_heart(profile_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)) -> dict[str, Any]:
    profile = _profile_or_404(db, user, profile_id)
    state = ensure_gamification_state(profile.gamification_json, daily_goal_xp=profile.daily_goal_xp)
    profile.gamification_json = dict(spend_heart(state))
    db.commit()
    return {"profile": serialize_profile(db, profile)}


class PlacementAnswer(BaseModel):
    level: str = Field(..., min_length=2, max_length=4)
    correct: bool


class PlacementSubmit(BaseModel):
    answers: list[PlacementAnswer] = Field(..., min_length=1, max_length=12)
    apply_level: bool = Field(default=True)


@router.post("/profiles/{profile_id}/placement/start")
async def start_placement(
    profile_id: str,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    profile = _profile_or_404(db, user, profile_id)
    language, variant = _lang_variant(profile)
    try:
        questions = await generate_placement_test(settings, language=language, variant=variant)
    except (LanguageLLMUnavailable, ProviderError) as exc:
        raise _provider_http_error(exc) from exc
    return {"profile_id": profile.id, "questions": questions}


@router.post("/profiles/{profile_id}/placement/submit")
def submit_placement(
    profile_id: str,
    body: PlacementSubmit,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    profile = _profile_or_404(db, user, profile_id)
    result = evaluate_placement([a.model_dump() for a in body.answers])
    if body.apply_level:
        profile.level = result["recommended_level"]
        db.commit()
    return {"result": result, "profile": serialize_profile(db, profile)}
