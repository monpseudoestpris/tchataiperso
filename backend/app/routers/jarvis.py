"""Routes API du Mode Jarvis (boucle vocale SSE V1/V2 + état des missions de fond, notes, rappels et webhooks)."""

from __future__ import annotations

import logging

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import sessionmaker

from ..config import Settings
from ..deps import claim, current_user, get_conversation, get_sessions, get_settings
from ..google_cloud import has_llm_access
from ..jarvis import MAX_STT_AUDIO_BYTES, stream_jarvis_turn
from ..jarvis_actions import (
    JARVIS_TASK_MANAGER,
    ack_jarvis_reminder,
    create_or_update_jarvis_webhook,
    delete_jarvis_note_by_id,
    delete_jarvis_webhook_by_id,
    dismiss_jarvis_reminder,
    get_jarvis_user_state,
)
from ..models import User
from ..voice import has_stt_access

router = APIRouter(tags=["jarvis"])
_logger = logging.getLogger("uvicorn.error")


class JarvisWebhookUpsertRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    slug: str = Field(min_length=2, max_length=49)
    label: str = Field(default="", max_length=160)
    target_url: str = Field(min_length=8, max_length=600)
    http_method: str = Field(default="POST", max_length=10)
    secret_header_name: str = Field(default="", max_length=80)
    secret_header_value: str = Field(default="", max_length=400)


@router.get("/api/jarvis/state")
def jarvis_state_endpoint(
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
):
    """Retourne l'état personnel Jarvis : missions Hermes en fond, rappels échus/actifs, notes et webhooks."""
    return get_jarvis_user_state(sessions, user.id)


@router.post("/api/jarvis/tasks/{task_id}/ack")
def jarvis_ack_task_endpoint(
    task_id: str,
    user: User = Depends(current_user),
):
    if not JARVIS_TASK_MANAGER.ack_task(user.id, task_id):
        raise HTTPException(404, "Mission Jarvis introuvable.")
    return {"ok": True}


@router.post("/api/jarvis/reminders/{reminder_id}/ack")
def jarvis_ack_reminder_endpoint(
    reminder_id: str,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
):
    if not ack_jarvis_reminder(sessions, user.id, reminder_id):
        raise HTTPException(404, "Rappel introuvable.")
    return {"ok": True}


@router.post("/api/jarvis/reminders/{reminder_id}/dismiss")
def jarvis_dismiss_reminder_endpoint(
    reminder_id: str,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
):
    if not dismiss_jarvis_reminder(sessions, user.id, reminder_id):
        raise HTTPException(404, "Rappel introuvable.")
    return {"ok": True}


@router.delete("/api/jarvis/notes/{note_id}")
def jarvis_delete_note_endpoint(
    note_id: str,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
):
    if not delete_jarvis_note_by_id(sessions, user.id, note_id):
        raise HTTPException(404, "Note introuvable.")
    return {"ok": True}


@router.post("/api/jarvis/webhooks")
def jarvis_upsert_webhook_endpoint(
    body: JarvisWebhookUpsertRequest,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
):
    return create_or_update_jarvis_webhook(
        sessions,
        user,
        slug=body.slug,
        label=body.label,
        target_url=body.target_url,
        http_method=body.http_method,
        secret_header_name=body.secret_header_name,
        secret_header_value=body.secret_header_value,
    )


@router.delete("/api/jarvis/webhooks/{webhook_id}")
def jarvis_delete_webhook_endpoint(
    webhook_id: str,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
):
    if not delete_jarvis_webhook_by_id(sessions, user.id, webhook_id):
        raise HTTPException(404, "Webhook introuvable.")
    return {"ok": True}


@router.post("/api/conversations/{conversation_id}/jarvis")
async def jarvis_turn_endpoint(
    conversation_id: str,
    request: Request,
    audio: UploadFile | None = File(default=None),
    text: str | None = Form(default=None),
    language: str = Form(default="fr"),
    model_mode: str = Form(default="realtime"),
    model_override: str | None = Form(default=None),
    tts_provider: str = Form(default="google"),
    voice: str | None = Form(default=None),
    tone: str | None = Form(default=None),
    persona: str | None = Form(default=None),
    tts_enabled: bool = Form(default=True),
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
    sessions: sessionmaker = Depends(get_sessions),
):
    if not settings.demo_mode and not has_llm_access(settings):
        raise HTTPException(
            503,
            "Configurez Google Cloud ou LLM_API_KEY pour utiliser le Mode Jarvis.",
        )

    clean_text = (text or "").strip()
    audio_bytes: bytes | None = None
    audio_filename = "jarvis.webm"
    audio_content_type: str | None = None

    if not clean_text:
        if audio is None:
            raise HTTPException(422, "Fournissez un segment audio ou un message texte.")
        if not has_stt_access(settings):
            raise HTTPException(
                503,
                "La reconnaissance vocale nécessite MISTRAL_API_KEY (Voxtral) ou GOOGLE_API_KEY / Vertex AI.",
            )
        audio_bytes = await audio.read(MAX_STT_AUDIO_BYTES + 1)
        if len(audio_bytes) > MAX_STT_AUDIO_BYTES:
            raise HTTPException(413, "L'enregistrement audio dépasse la limite autorisée de 15 Mo.")
        if not audio_bytes:
            raise HTTPException(400, "L'enregistrement audio est vide.")
        audio_filename = audio.filename or "jarvis.webm"
        audio_content_type = audio.content_type

    with sessions() as db:
        get_conversation(db, conversation_id, user.id)

    lock = claim(request, user.id, conversation_id)
    await lock.acquire()

    async def _guarded_stream():
        try:
            async for chunk in stream_jarvis_turn(
                settings=settings,
                sessions=sessions,
                user_id=user.id,
                conversation_id=conversation_id,
                audio_bytes=audio_bytes,
                audio_filename=audio_filename,
                audio_content_type=audio_content_type,
                text_input=clean_text or None,
                language=(language or "fr").strip()[:10],
                model_mode=(model_mode or "realtime").strip()[:24],
                model_override=(model_override or "").strip()[:120] or None,
                tts_provider=(tts_provider or "google").strip()[:24],
                voice=(voice or "").strip()[:60] or None,
                tone=(tone or "").strip()[:160] or None,
                persona=(persona or "").strip()[:48] or None,
                tts_enabled=bool(tts_enabled),
            ):
                if await request.is_disconnected():
                    break
                yield chunk
        finally:
            if lock.locked():
                lock.release()

    return StreamingResponse(
        _guarded_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
