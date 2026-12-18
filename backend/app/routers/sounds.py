import json
import re
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import FileResponse
from sqlalchemy import func, select
from sqlalchemy.orm import sessionmaker

from .. import providers
from ..config import Settings
from ..deps import claim, current_user, get_sessions, get_settings, get_upload_dir
from ..google_audio_vertex import (
    generate_vertex_music,
    generate_vertex_sound_effect,
    generate_vertex_voice,
    get_sound_models_catalog,
    has_elevenlabs_audio_access,
    has_google_audio_access,
    is_google_audio_model,
    is_lyria_multilingual_model,
    is_lyria_predict_model,
    resolve_default_sound_model,
)
from ..google_cloud import has_llm_access
from ..models import GeneratedSound, User
from ..schemas import CreateSound, GenerateMusicLyrics, ImproveSoundPrompt
from ..serializers import (
    MAX_GENERATED_SOUNDS,
    SOUND_OUTPUT_FORMATS,
    generated_sound_json,
)


router = APIRouter(tags=["sounds"])


@router.get("/api/sounds")
def list_generated_sounds(
    type: str | None = None,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
):
    with sessions() as db:
        stmt = select(GeneratedSound).where(GeneratedSound.user_id == user.id)
        if type in ("sound_effect", "music", "voice"):
            stmt = stmt.where(GeneratedSound.sound_type == type)
        stmt = stmt.order_by(GeneratedSound.created_at.desc(), GeneratedSound.id.desc())
        return [
            generated_sound_json(item)
            for item in db.scalars(stmt)
        ]


@router.get("/api/sounds/formats")
def list_sound_formats():
    return SOUND_OUTPUT_FORMATS


@router.get("/api/sounds/models")
def list_sound_models(
    _user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
):
    return get_sound_models_catalog(settings)


@router.get("/api/sounds/music-models")
def list_music_models(settings: Settings = Depends(get_settings)):
    return get_sound_models_catalog(settings)["music"]


@router.post("/api/sounds/improve")
async def improve_sound(
    body: ImproveSoundPrompt,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
):
    model = (
        (body.model.strip() if body.model and body.model.strip() else None)
        or settings.image_prompt_model
        or settings.default_model
    )
    if settings.demo_mode or not has_llm_access(settings, model):
        raise HTTPException(503, "L'amélioration du prompt nécessite une clé LLM_API_KEY ou Google Cloud et le mode IA réel")
    try:
        if body.sound_type == "voice":
            prompt = await providers.improve_voice_script(
                settings,
                model,
                body.prompt,
                speaker_mode=body.speaker_mode or "single",
                tone=body.tone,
                language_code=body.language_code or "fr-FR",
            )
        elif body.sound_type == "music":
            if body.model_id and is_google_audio_model(body.model_id) and is_lyria_multilingual_model(body.model_id):
                prompt = await providers.improve_lyria_music_prompt(
                    settings,
                    model,
                    body.prompt,
                    style_keywords=body.style_keywords,
                    duration_hint=body.duration_hint,
                    instrumental=body.instrumental,
                )
            else:
                prompt = await providers.improve_music_prompt(
                    settings,
                    model,
                    body.prompt,
                    style_keywords=body.style_keywords,
                    duration_hint=body.duration_hint,
                    instrumental=body.instrumental,
                )
        else:
            prompt = await providers.improve_sound_prompt(
                settings,
                model,
                body.prompt,
                style_keywords=body.style_keywords,
                duration_hint=body.duration_hint,
                loop=body.loop,
            )
    except providers.ProviderError as exc:
        raise HTTPException(502, str(exc)) from exc
    return {"prompt": prompt}


@router.post("/api/sounds/translate")
async def translate_sound(
    body: ImproveSoundPrompt,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
):
    if settings.demo_mode or not has_llm_access(settings):
        raise HTTPException(503, "La traduction nécessite une clé LLM_API_KEY ou Google Cloud et le mode IA réel")
    try:
        if body.sound_type == "music":
            prompt = await providers.translate_music_prompt_to_english(settings, body.prompt)
        elif body.sound_type == "voice":
            prompt = body.prompt
        else:
            prompt = await providers.translate_sound_prompt_to_english(settings, body.prompt)
    except providers.ProviderError as exc:
        raise HTTPException(502, str(exc)) from exc
    return {"prompt": prompt}


@router.post("/api/sounds/lyrics")
async def generate_lyrics_endpoint(
    body: GenerateMusicLyrics,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
):
    model = (
        (body.model.strip() if body.model and body.model.strip() else None)
        or settings.image_prompt_model
        or settings.default_model
    )
    if settings.demo_mode or not has_llm_access(settings, model):
        raise HTTPException(
            503,
            "La génération des paroles nécessite une clé LLM_API_KEY ou Google Cloud et le mode IA réel",
        )
    try:
        lyrics = await providers.generate_music_lyrics(
            settings,
            model,
            body.prompt,
            duration_seconds=body.duration_seconds,
            existing_lyrics=body.existing_lyrics,
            revision_note=body.revision_note,
            language=body.language,
        )
    except providers.ProviderError as exc:
        raise HTTPException(502, str(exc)) from exc
    return {"lyrics": lyrics}


@router.post("/api/sounds", status_code=201)
async def create_sound_effect(
    body: CreateSound,
    request: Request,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
    sessions: sessionmaker = Depends(get_sessions),
):
    """Génère un média du Studio Audio (bruitage SFX, musique ou voix/narration) via Google Vertex AI ou ElevenLabs.

    Le nom historique `create_sound_effect` est conservé pour compatibilité ; `body.sound_type` dispatche
    vers SFX (`sfx`), Musique (`music`, Lyria 4/3/2 ou ElevenLabs) ou Voix (`voice`, Gemini TTS / Chirp 3 HD).
    """
    effective_model = (body.model_id or "").strip() or resolve_default_sound_model(settings, body.sound_type)
    use_google = body.sound_type == "voice" or is_google_audio_model(effective_model)

    if settings.demo_mode:
        raise HTTPException(
            503,
            "La génération audio nécessite Google Cloud Vertex AI ou une clé ELEVEN_LABS_KEY valide hors mode démo.",
        )
    if use_google and not has_google_audio_access(settings):
        raise HTTPException(
            503,
            "Ce modèle Google nécessite une configuration Google Cloud Vertex AI (ou GOOGLE_API_KEY) active.",
        )
    if not use_google and not has_elevenlabs_audio_access(settings):
        raise HTTPException(
            503,
            "La génération audio nécessite une clé ELEVEN_LABS_KEY valide dans le fichier .env",
        )
    upload_dir = get_upload_dir(request)
    with sessions() as db:
        count = db.scalar(
            select(func.count()).select_from(GeneratedSound).where(GeneratedSound.user_id == user.id)
        )
        if count >= MAX_GENERATED_SOUNDS:
            raise HTTPException(
                422,
                f"Limite de {MAX_GENERATED_SOUNDS} sons sauvegardés atteinte ; supprimez d'anciens effets sonores",
            )
    lock = claim(request, user.id, "sound-studio")
    await lock.acquire()
    path = None
    try:
        is_music = body.sound_type == "music"
        is_voice = body.sound_type == "voice"
        english_prompt: str | None = None
        metadata: dict = {}

        if is_voice:
            content, mime, metadata = await generate_vertex_voice(
                settings,
                body.prompt,
                model_id=effective_model,
                voice_name=body.voice_name,
                voice_name_b=body.voice_name_b,
                speaker_mode=body.speaker_mode or "single",
                tone=body.tone,
                language_code=body.language_code or "fr-FR",
            )
        elif is_music and use_google:
            force_inst = True if is_lyria_predict_model(effective_model) else (
                True if body.instrumental is None else bool(body.instrumental)
            )
            prompt_for_model = body.prompt
            if not is_lyria_multilingual_model(effective_model):
                english_prompt = await providers.translate_music_prompt_to_english(settings, body.prompt)
                prompt_for_model = english_prompt
            content, mime, metadata = await generate_vertex_music(
                settings,
                prompt_for_model,
                model_id=effective_model,
                duration_seconds=body.duration_seconds,
                force_instrumental=force_inst,
                negative_prompt=body.negative_prompt,
                lyrics=body.lyrics,
                seed=body.seed,
                output_format=body.output_format,
            )
        elif is_music:
            english_prompt = await providers.translate_music_prompt_to_english(settings, body.prompt)
            force_inst = True if body.instrumental is None else bool(body.instrumental)
            eleven_prompt = english_prompt
            clean_lyrics = (body.lyrics or "").strip()[:3000]
            if not force_inst and clean_lyrics:
                eleven_prompt = f"{english_prompt}\n\nSing these exact lyrics:\n{clean_lyrics}"[:4000]
            content, mime = await providers.generate_music(
                settings,
                eleven_prompt,
                duration_seconds=body.duration_seconds,
                force_instrumental=force_inst,
                model_id=body.model_id or "music_v1",
                output_format=body.output_format,
            )
            metadata = {"provider": "elevenlabs"}
            if not force_inst and clean_lyrics:
                metadata["lyrics"] = clean_lyrics
        elif use_google:
            prompt_for_model = body.prompt
            if not is_lyria_multilingual_model(effective_model):
                english_prompt = await providers.translate_sound_prompt_to_english(settings, body.prompt)
                prompt_for_model = english_prompt
            content, mime, metadata = await generate_vertex_sound_effect(
                settings,
                prompt_for_model,
                model_id=effective_model,
                duration_seconds=body.duration_seconds,
                negative_prompt=body.negative_prompt,
                seed=body.seed,
                output_format=body.output_format,
                loop=body.loop,
            )
        else:
            english_prompt = await providers.translate_sound_prompt_to_english(settings, body.prompt)
            content, mime = await providers.generate_sound_effect(
                settings,
                english_prompt,
                duration_seconds=body.duration_seconds,
                prompt_influence=body.prompt_influence,
                output_format=body.output_format,
                loop=body.loop,
            )
            metadata = {"provider": "elevenlabs"}

        storage_name = str(uuid4())
        path = upload_dir / storage_name
        path.write_bytes(content)

        mime_low = (mime or "").lower()
        if "wav" in mime_low:
            extension = "wav"
        elif "ogg" in mime_low:
            extension = "ogg"
        elif "flac" in mime_low:
            extension = "flac"
        elif "pcm" in body.output_format or "wav" in body.output_format:
            extension = "wav"
        else:
            extension = "mp3"

        fallback_prefix = "voice" if is_voice else ("music" if is_music else "sound")
        safe_prefix = re.sub(r"[^a-zA-Z0-9_-]", "-", body.prompt[:16]).strip("-") or fallback_prefix
        stored_model_id = (
            effective_model
            if (is_voice or is_music or use_google or body.model_id)
            else body.model_id
        )
        stored_instrumental = (
            (True if is_lyria_predict_model(effective_model) else body.instrumental)
            if is_music
            else None
        )
        with sessions() as db:
            sound_id = str(uuid4())
            item = GeneratedSound(
                id=sound_id,
                user_id=user.id,
                sound_type=body.sound_type,
                prompt=body.prompt,
                duration_seconds=body.duration_seconds,
                prompt_influence=body.prompt_influence if body.sound_type == "sound_effect" else None,
                output_format=body.output_format,
                loop=body.loop if body.sound_type == "sound_effect" else False,
                instrumental=stored_instrumental,
                model_id=stored_model_id,
                metadata_json=json.dumps(metadata, ensure_ascii=False) if metadata else None,
                filename=f"{safe_prefix}-{sound_id[:8]}.{extension}",
                mime_type=mime,
                size=len(content),
                storage_name=storage_name,
            )
            db.add(item)
            db.commit()
            db.refresh(item)
            res = generated_sound_json(item)
            if english_prompt:
                res["english_prompt"] = english_prompt
            return res
    except providers.ProviderError as exc:
        if path:
            path.unlink(missing_ok=True)
        raise HTTPException(502, str(exc)) from exc
    except ValueError as exc:
        if path:
            path.unlink(missing_ok=True)
        raise HTTPException(400, str(exc)) from exc
    except Exception:
        if path:
            path.unlink(missing_ok=True)
        raise
    finally:
        lock.release()


@router.get("/api/sounds/{sound_id}/file")
def generated_sound_file(
    sound_id: str,
    download: bool = False,
    request: Request = None,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
):
    upload_dir = get_upload_dir(request)
    with sessions() as db:
        item = db.scalar(
            select(GeneratedSound).where(GeneratedSound.id == sound_id, GeneratedSound.user_id == user.id)
        )
        if not item or not (upload_dir / item.storage_name).is_file():
            raise HTTPException(404, "Effet sonore introuvable")
        return FileResponse(
            upload_dir / item.storage_name,
            media_type=item.mime_type,
            filename=item.filename,
            content_disposition_type="attachment" if download else "inline",
            headers={
                "X-Content-Type-Options": "nosniff",
                "Cache-Control": "no-store",
                "Accept-Ranges": "bytes",
            },
        )


@router.delete("/api/sounds/{sound_id}", status_code=204)
def delete_generated_sound(
    sound_id: str,
    request: Request,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
):
    upload_dir = get_upload_dir(request)
    with sessions() as db:
        item = db.scalar(
            select(GeneratedSound)
            .where(GeneratedSound.id == sound_id, GeneratedSound.user_id == user.id)
            .with_for_update()
        )
        if not item:
            raise HTTPException(404, "Effet sonore introuvable")
        storage_name = item.storage_name
        db.delete(item)
        db.commit()
    (upload_dir / storage_name).unlink(missing_ok=True)
    return None

