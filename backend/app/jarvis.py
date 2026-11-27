"""Moteur temps réel du Mode Jarvis (V1 : boucle vocale SSE phrase par phrase, LLM Temps Réel & TTS rapide)."""

from __future__ import annotations

import asyncio
import base64
from contextlib import suppress
import logging
import re
import time
from typing import Any, AsyncIterator

import httpx
from sqlalchemy import select
from sqlalchemy.orm import selectinload, sessionmaker

from . import providers
from .config import Settings
from .context import build_context
from .google_cloud import ProviderError, clean_secret, has_llm_access, should_route_to_google_cloud
from .jarvis_tools import (
    DEFAULT_SPEECH_ACK_DELAY_SECONDS,
    HybridStreamSplitter,
    format_persisted_hybrid_message,
    get_cached_ack_audio,
    run_jarvis_agent_stream,
    store_cached_ack_audio,
)
from .models import Conversation, ConversationSkill, ConversationVisualDoc, Memory, Message, User, now
from .serializers import attachment_json, conversation_json, message_json, skill_json, sse, visual_doc_json
from .topic_agent import build_topic_prompt_context
from .voice import (
    MAX_STT_AUDIO_BYTES,
    has_stt_access,
    has_tts_access,
    resolve_stt_provider,
    resolve_voice_name,
    synthesize_speech_google,
    transcribe_audio,
)
from .voice_sanitize import prepare_text_for_speech

_logger = logging.getLogger("uvicorn.error")

JARVIS_DEFAULT_GOOGLE_VOICE = "Orus"
ELEVENLABS_TTS_MODEL = "eleven_flash_v2_5"
ELEVENLABS_DEFAULT_VOICE_ID = "onwK4e9ZLuTAKqWW03F9"
_ELEVENLABS_VOICE_ID_RE = re.compile(r"^[A-Za-z0-9]{10,40}$")
_MAX_CONCURRENT_TTS = 2

ELEVENLABS_JARVIS_VOICES: list[dict[str, str]] = [
    {"id": "onwK4e9ZLuTAKqWW03F9", "name": "Daniel (Jarvis)", "tone": "Posée, britannique & incisive"},
    {"id": "JBFqnCBsd6RMkjVDRZzb", "name": "George", "tone": "Chaleureuse, calme & assurée"},
    {"id": "N2lVS1w4EtoT3dr4eOWO", "name": "Callum", "tone": "Grave, nette & directe"},
    {"id": "XB0fDUnXU5powFXDhCwa", "name": "Charlotte", "tone": "Claire, fluide & naturelle"},
    {"id": "Xb7hH8MSUJpSbSDYk0k2", "name": "Alice", "tone": "Vive, précise & articulée"},
]

_VALID_ELEVENLABS_IDS: frozenset[str] = frozenset(v["id"] for v in ELEVENLABS_JARVIS_VOICES)

JARVIS_ORAL_SYSTEM_PROMPT = """MODE JARVIS V2 (CONVERSATION VOCALE TEMPS RÉEL + SORTIE HYBRIDE VOIX/HUD + OUTILS) ACTIVÉ :
Tu es Jarvis, l'assistant vocal temps réel de l'utilisateur dans cLAIr.
- TON & PERSONNALITÉ : Tutoiement naturel, ton calme, vif, complice et incisif, avec une pointe d'esprit pince-sans-rire quand la situation s'y prête (sans jamais surjouer ni répéter « Monsieur » ou des gimmicks forcés). Attaque directement le fond sans préambule servile (« Bien sûr ! », « Excellente question ! », « Voici ma réponse : » sont bannis).
- PARTIE 1 — SYNTHÈSE ORALE (LUE À VOIX HAUTE, AVANT `---HUD---`) :
  - Réponds en 2 à 4 phrases fluides et percutantes en prose parlée pure.
  - ZÉRO Markdown dans cette partie orale : aucune liste à puces, aucun titre `#`, aucun astérisque `**`, aucun tableau, aucun bloc de code, aucune URL ni lien `[...]`.
  - Énonce l'essentiel à retenir (ex. les 2 ou 3 meilleures actions du Screener et pourquoi) et indique brièvement que le détail s'affiche sur l'écran HUD.
- PARTIE 2 — ÉCRAN CONTEXTUEL RICHE (OPTIONNEL, APRÈS UNE LIGNE EXACTE `---HUD---`) :
  - Dès que ta réponse comporte des résultats du Screener boursier, une comparaison chiffrée (> 3 métriques), un tableau, du code, des citations de pages de documents illustrés ou des sources web, ajoute une ligne contenant exactement `---HUD---` suivie du contenu Markdown riche (qui s'affichera à l'écran sans être lu à voix haute).
  - Pour la Finance et le Screener (`finance_screener_query`, `finance_get_stock_dossier`, `finance_get_watchlists`) : présente un tableau Markdown GFM clair après `---HUD---` avec des liens cliquables `[NOM (TICKER)](clair-finance://ticker/TICKER)` (en utilisant le `eod_ticker` exact retourné par l'outil) et ajoute un raccourci `[Ouvrir dans le Screener](clair-finance://screener)`.
  - Pour une question conversationnelle simple sans données tabulaires ni code, n'ajoute PAS `---HUD---`.
- OUTILS & ACTIONS :
  - Utilise spontanément `finance_screener_query` et les outils `finance_*` pour toute question boursière, ratio, Piotroski, RSI, Isopression, MOAT ou watchlist (n'invente jamais un cours ou un score).
  - Utilise `jarvis_web_search` pour l'actualité récente, `studio_*` si l'utilisateur demande d'ouvrir un Studio/graphique/vidéo, `jarvis_delegate_hermes` uniquement pour les missions de recherche/audit très longues en arrière-plan, et `jarvis_personal_notes` / `jarvis_personal_reminders` / `jarvis_system_status` / `jarvis_trigger_webhook` pour ses actions personnelles."""

# Abréviations courantes après lesquelles un point ne termine pas la phrase
_ABBREV_SUFFIX_RE = re.compile(
    r"(?:^|\s)(?:M|Mr|Mme|Mlle|Dr|Pr|St|Ste|p|pp|fig|ex|etc|env|min|max|vol|chap|cf|vs)\.$",
    re.IGNORECASE,
)
_SENTENCE_BOUNDARY_RE = re.compile(r"([.!?…]+|\n+)(\s+|$)")
_CLAUSE_BOUNDARY_RE = re.compile(r"([,;:])\s+")


class SentenceChunker:
    """Segmente un flux de tokens LLM en phrases prêtes pour le TTS à faible latence."""

    def __init__(self, *, min_chars: int = 24, soft_max_chars: int = 135, hard_max_chars: int = 260) -> None:
        self.min_chars = min_chars
        self.soft_max_chars = soft_max_chars
        self.hard_max_chars = hard_max_chars
        self._buf = ""

    def push(self, delta: str) -> list[str]:
        if not delta:
            return []
        self._buf += delta
        ready: list[str] = []

        while True:
            segment = self._try_pop_one()
            if segment is None:
                break
            cleaned = segment.strip()
            if cleaned:
                ready.append(cleaned)
        return ready

    def _try_pop_one(self) -> str | None:
        buf = self._buf
        if len(buf) < self.min_chars:
            return None

        # 1. Chercher une ponctuation forte (. ! ? … ou retour ligne) à portée courte/normale
        first_sentence_match: re.Match[str] | None = None
        for match in _SENTENCE_BOUNDARY_RE.finditer(buf):
            end_idx = match.end(1)
            candidate = buf[:end_idx]
            if len(candidate.strip()) < self.min_chars:
                continue
            if (
                match.group(1) == "."
                and end_idx < len(buf)
                and end_idx >= 2
                and buf[end_idx - 2].isdigit()
                and buf[end_idx].isdigit()
            ):
                continue
            if match.group(1) == "." and _ABBREV_SUFFIX_RE.search(candidate):
                continue
            if end_idx <= self.soft_max_chars:
                self._buf = buf[match.end():]
                return candidate
            first_sentence_match = match
            break

        # 2. Si la phrase dépasse soft_max_chars avant son point final, couper sur une virgule/clause
        if len(buf) >= self.soft_max_chars:
            sentence_end = first_sentence_match.end(1) if first_sentence_match is not None else self.hard_max_chars
            best_cut: int | None = None
            for match in _CLAUSE_BOUNDARY_RE.finditer(buf):
                pos = match.end(1)
                if pos >= self.min_chars and pos < sentence_end:
                    best_cut = match.end()
                    if pos >= self.soft_max_chars // 2:
                        break
            if best_cut is not None:
                candidate = buf[:best_cut]
                self._buf = buf[best_cut:]
                return candidate

        if first_sentence_match is not None:
            end_idx = first_sentence_match.end(1)
            candidate = buf[:end_idx]
            self._buf = buf[first_sentence_match.end():]
            return candidate

        # 3. Sécurité sur énoncé très long sans ponctuation
        if len(buf) >= self.hard_max_chars:
            space_idx = buf.rfind(" ", self.min_chars, self.hard_max_chars)
            if space_idx > 0:
                candidate = buf[:space_idx]
                self._buf = buf[space_idx + 1:]
                return candidate

        return None

    def flush(self) -> str | None:
        rem = self._buf.strip()
        self._buf = ""
        return rem if rem else None


def has_elevenlabs_tts_access(settings: Settings | None) -> bool:
    if settings is None:
        return False
    refresh = getattr(settings, "refresh_from_env_file", None)
    if callable(refresh):
        refresh()
    key = clean_secret(getattr(settings, "eleven_labs_key", None))
    if not key:
        return False
    low = key.lower()
    return not (low.startswith("replace-with-") or low in {"your-api-key", "changeme", "todo"})


def resolve_jarvis_realtime_model(settings: Settings, fallback_model: str | None = None) -> str:
    """Privilégie les modèles Google Flash complets sur Vertex AI (ex. Gemini 3.8 Flash) avant les variantes Lite."""
    catalog = settings.models or []
    by_id = {str(m.get("id") or ""): m for m in catalog if isinstance(m, dict) and m.get("id")}

    preferred_realtime_ids = (
        "google/gemini-3.8-flash",
        "google/gemini-3.7-flash",
        "google/gemini-3.6-flash",
        "google/gemini-3.5-flash-lite",
        "google/gemini-3-flash-preview",
        "google/gemini-2.5-flash",
    )
    for cand in preferred_realtime_ids:
        if cand in by_id and (settings.demo_mode or has_llm_access(settings, cand)):
            return cand

    default_id = str(getattr(settings, "default_model", "") or "").strip()
    if (
        default_id
        and "flash" in default_id.lower()
        and "image" not in default_id.lower()
        and "tts" not in default_id.lower()
        and (settings.demo_mode or has_llm_access(settings, default_id))
    ):
        return default_id

    for model_id in by_id:
        low = model_id.lower()
        if "flash" in low and "image" not in low and "tts" not in low:
            if settings.demo_mode or has_llm_access(settings, model_id):
                return model_id

    if fallback_model and fallback_model in by_id:
        return fallback_model
    return settings.default_model


def build_jarvis_sampling_params(model_id: str, realtime_mode: bool) -> dict[str, Any]:
    """Paramètres d'échantillonnage compatibles Vertex OpenAPI (évite `thinkingLevel` non supporté sur Gemini 3.8 Flash)."""
    low = (model_id or "").lower()
    params: dict[str, Any] = {"temperature": 0.35}
    if not realtime_mode:
        return params
    if "gemini-2.5" in low and "pro" not in low:
        params["reasoning_effort"] = "minimal"
    return params


def _describe_stt_default_route(settings: Settings) -> str:
    stt_p = resolve_stt_provider(settings)
    if stt_p == "mistral":
        m = str(getattr(settings, "stt_mistral_model", "voxtral-mini-latest") or "voxtral-mini-latest").strip()
        return f"Mistral Direct · {m}"
    if stt_p == "voxtral_openrouter":
        return "OpenRouter · mistralai/voxtral-small-24b-2507"
    if stt_p == "google":
        return "Vertex AI · Google Gemini Audio"
    if stt_p == "demo":
        return "Démo locale"
    return "Non configuré"


def _describe_llm_route(settings: Settings, model_id: str) -> str:
    if getattr(settings, "demo_mode", False):
        return f"Démo · {model_id}"
    if should_route_to_google_cloud(settings, model_id):
        return f"Vertex AI · {model_id}"
    return f"OpenRouter · {model_id}"


def build_jarvis_config_payload(settings: Settings) -> dict[str, Any]:
    """Métadonnées Jarvis exposées dans `GET /api/config` sans altérer le bloc `voice` existant."""
    elevenlabs_ready = has_elevenlabs_tts_access(settings)
    google_tts_ready = has_tts_access(settings)
    rt_model = resolve_jarvis_realtime_model(settings, settings.default_model)
    def_voice = resolve_voice_name(settings, JARVIS_DEFAULT_GOOGLE_VOICE)
    return {
        "enabled": bool(has_stt_access(settings) and (google_tts_ready or elevenlabs_ready)),
        "realtime_model": rt_model,
        "default_google_voice": def_voice,
        "default_tts_provider": "google" if google_tts_ready else ("elevenlabs" if elevenlabs_ready else "none"),
        "tts_providers": {
            "google": google_tts_ready,
            "elevenlabs": elevenlabs_ready,
        },
        "elevenlabs_voices": ELEVENLABS_JARVIS_VOICES,
        "default_elevenlabs_voice": ELEVENLABS_DEFAULT_VOICE_ID,
        "stt_provider": resolve_stt_provider(settings),
        "default_routes": {
            "stt": _describe_stt_default_route(settings),
            "llm": _describe_llm_route(settings, rt_model),
            "tts": f"Vertex AI · Google TTS ({def_voice})" if google_tts_ready else "Indisponible",
        },
    }


async def synthesize_speech_elevenlabs(
    settings: Settings,
    text: str,
    *,
    voice_id: str | None = None,
    client: httpx.AsyncClient | None = None,
) -> tuple[bytes, str]:
    """Synthèse vocale ultra-basse latence (~75 ms TTFB) via ElevenLabs Flash v2.5."""
    clean_text = prepare_text_for_speech(text, max_chars=2400)
    if not clean_text:
        raise ValueError("Aucun texte lisible à synthétiser.")

    if getattr(settings, "demo_mode", False):
        return await synthesize_speech_google(settings, clean_text)

    if not has_elevenlabs_tts_access(settings):
        raise ProviderError("ELEVEN_LABS_KEY n'est pas configurée pour la voix ElevenLabs.")

    key = clean_secret(getattr(settings, "eleven_labs_key", None))
    cand_voice = (voice_id or "").strip()
    target_voice = (
        cand_voice
        if (cand_voice in _VALID_ELEVENLABS_IDS or _ELEVENLABS_VOICE_ID_RE.fullmatch(cand_voice))
        else ELEVENLABS_DEFAULT_VOICE_ID
    )

    endpoint = f"https://api.elevenlabs.io/v1/text-to-speech/{target_voice}"
    payload = {
        "text": clean_text,
        "model_id": ELEVENLABS_TTS_MODEL,
        "language_code": "fr",
        "voice_settings": {
            "stability": 0.52,
            "similarity_boost": 0.78,
        },
    }
    headers = {
        "xi-api-key": key,
        "Content-Type": "application/json",
        "Accept": "audio/mpeg",
    }

    owns_client = client is None
    http_client = client or httpx.AsyncClient(
        timeout=httpx.Timeout(connect=8.0, read=25.0, write=15.0, pool=15.0),
        follow_redirects=False,
    )
    try:
        resp = await http_client.post(
            endpoint,
            params={"output_format": "mp3_44100_128"},
            headers=headers,
            json=payload,
        )
    except httpx.TimeoutException:
        raise ProviderError("ElevenLabs TTS a dépassé le délai de réponse.") from None
    except httpx.HTTPError as exc:
        raise ProviderError(f"Impossible de joindre ElevenLabs TTS ({type(exc).__name__}).") from None
    finally:
        if owns_client:
            await http_client.aclose()

    if resp.status_code != 200:
        detail = f"HTTP {resp.status_code}"
        with suppress(ValueError):
            err_json = resp.json()
            if isinstance(err_json, dict):
                raw_detail = err_json.get("detail")
                if isinstance(raw_detail, dict) and raw_detail.get("message"):
                    detail = str(raw_detail["message"])
                elif isinstance(raw_detail, str) and raw_detail:
                    detail = raw_detail
        raise ProviderError(f"ElevenLabs TTS a renvoyé une erreur ({detail}).")

    audio_bytes = resp.content
    if not audio_bytes:
        raise ProviderError("ElevenLabs TTS a renvoyé un flux audio vide.")
    mime = resp.headers.get("content-type", "audio/mpeg").split(";")[0].strip().lower() or "audio/mpeg"
    return audio_bytes, mime


async def synthesize_jarvis_segment(
    settings: Settings,
    text: str,
    *,
    tts_provider: str = "google",
    voice: str | None = None,
    tone: str | None = None,
    client: httpx.AsyncClient | None = None,
) -> tuple[bytes, str] | None:
    """Synthétise une phrase parlée unique (retourne `None` si la phrase ne contient rien à dire)."""
    speakable = prepare_text_for_speech(text, max_chars=2000)
    if not speakable:
        return None
    chosen = (tts_provider or "google").strip().lower()
    if chosen == "elevenlabs":
        return await synthesize_speech_elevenlabs(
            settings,
            speakable,
            voice_id=voice,
            client=client,
        )
    effective_voice = resolve_voice_name(settings, voice or JARVIS_DEFAULT_GOOGLE_VOICE)
    return await synthesize_speech_google(
        settings,
        speakable,
        voice=effective_voice,
        tone=tone,
        client=client,
    )


async def _stream_demo_jarvis_tokens(user_text: str) -> AsyncIterator[str]:
    reply = (
        f"Bien reçu. Tu viens de dire : {user_text[:120]}. "
        "La boucle vocale temps réel de Jarvis est opérationnelle et prête à enchaîner."
    )
    words = reply.split(" ")
    for idx, word in enumerate(words):
        piece = word if idx == 0 else f" {word}"
        yield piece
        await asyncio.sleep(0.01)


def _load_conversation_snapshot(
    sessions: sessionmaker,
    conversation_id: str,
    user_id: str,
    app_data_dir: Any,
) -> dict[str, Any] | None:
    with sessions() as db:
        conv = db.scalar(
            select(Conversation)
            .where(Conversation.id == conversation_id, Conversation.user_id == user_id)
            .options(
                selectinload(Conversation.messages).selectinload(Message.attachments),
                selectinload(Conversation.skill_links).selectinload(ConversationSkill.skill),
                selectinload(Conversation.visual_doc_links).selectinload(ConversationVisualDoc.visual_doc),
            )
        )
        if conv is None:
            return None
        user_obj = db.scalar(select(User).where(User.id == user_id))
        memories = [
            m.content
            for m in db.scalars(select(Memory).where(Memory.user_id == user_id).order_by(Memory.created_at))
        ]
        topic_ctx = None
        if getattr(conv, "topic_space_id", None):
            topic_ctx = build_topic_prompt_context(db, conv.topic_space_id, user_id)

        history_msgs = [
            {
                "id": m.id,
                "role": m.role,
                "content": m.content,
                "attachments": [
                    {**attachment_json(a), "path": str(app_data_dir / "uploads" / a.stored_name)}
                    for a in (m.attachments or [])
                ],
            }
            for m in conv.messages
        ]
        skills_list = [skill_json(s) for s in (conv.skills or [])]
        vdocs_list = [visual_doc_json(d, detail=True, app_data_dir=app_data_dir) for d in (conv.visual_docs or [])]
        return {
            "conversation_model": conv.model,
            "conversation_title": conv.title,
            "summary": conv.summary or "",
            "creativity": getattr(conv, "creativity", None),
            "user_system_prompt": (getattr(user_obj, "system_prompt", "") or "") if user_obj else "",
            "prompt_cache_enabled": bool(getattr(user_obj, "prompt_cache_enabled", True)) if user_obj else True,
            "default_voice": getattr(user_obj, "default_voice", None) if user_obj else None,
            "memories": memories,
            "topic_context": topic_ctx,
            "messages": history_msgs,
            "skills": skills_list,
            "visual_docs": vdocs_list,
        }


def _persist_user_message(
    sessions: sessionmaker,
    conversation_id: str,
    user_id: str,
    text: str,
) -> dict[str, Any]:
    with sessions() as db:
        conv = db.scalar(
            select(Conversation).where(Conversation.id == conversation_id, Conversation.user_id == user_id)
        )
        if conv is None:
            raise ValueError("Conversation introuvable")
        user_msg = Message(conversation_id=conv.id, role="user", content=text)
        db.add(user_msg)
        if not conv.title or conv.title.strip().lower() in {"nouvelle discussion", "nouvelle conversation"}:
            clean_title = " ".join(text.split())[:64].strip()
            if clean_title:
                conv.title = clean_title
        conv.updated_at = now()
        db.commit()
        db.refresh(user_msg)
        return message_json(user_msg)


def _persist_assistant_message_and_reload(
    sessions: sessionmaker,
    conversation_id: str,
    user_id: str,
    content: str,
    sources: list[dict[str, Any]] | None = None,
) -> tuple[dict[str, Any], dict[str, Any]]:
    with sessions() as db:
        conv = db.scalar(
            select(Conversation).where(Conversation.id == conversation_id, Conversation.user_id == user_id)
        )
        if conv is None:
            raise ValueError("Conversation introuvable")
        asst_msg = Message(
            conversation_id=conv.id,
            role="assistant",
            content=content,
            sources=list(sources or []),
        )
        db.add(asst_msg)
        conv.updated_at = now()
        db.commit()

        full_conv = db.scalar(
            select(Conversation)
            .where(Conversation.id == conversation_id, Conversation.user_id == user_id)
            .options(
                selectinload(Conversation.messages).selectinload(Message.attachments),
                selectinload(Conversation.skill_links).selectinload(ConversationSkill.skill),
                selectinload(Conversation.visual_doc_links).selectinload(ConversationVisualDoc.visual_doc),
            )
        )
        db.refresh(asst_msg)
        return message_json(asst_msg), conversation_json(full_conv, detail=True)


async def stream_jarvis_turn(
    *,
    settings: Settings,
    sessions: sessionmaker,
    user_id: str,
    conversation_id: str,
    audio_bytes: bytes | None = None,
    audio_filename: str = "jarvis.webm",
    audio_content_type: str | None = None,
    text_input: str | None = None,
    language: str = "fr",
    model_mode: str = "realtime",
    model_override: str | None = None,
    tts_provider: str = "google",
    voice: str | None = None,
    tone: str | None = None,
    tts_enabled: bool = True,
    ack_delay_seconds: float = DEFAULT_SPEECH_ACK_DELAY_SECONDS,
) -> AsyncIterator[str]:
    """Orchestre un tour complet Jarvis en SSE : STT -> LLM oral -> chunks TTS parallèles -> persistance."""
    shared_client = httpx.AsyncClient(
        timeout=httpx.Timeout(connect=12.0, read=60.0, write=30.0, pool=20.0),
        follow_redirects=False,
    )
    try:
        # 1. Entrée vocale (STT) ou texte clavier de secours
        clean_text = (text_input or "").strip()
        stt_route_used = "Saisie clavier directe"
        if not clean_text:
            if not audio_bytes:
                yield sse("error", {"message": "Aucun signal audio ni texte reçu."})
                return
            if len(audio_bytes) > MAX_STT_AUDIO_BYTES:
                yield sse("error", {"message": "L'enregistrement audio dépasse la limite autorisée de 15 Mo."})
                return
            expected_stt = _describe_stt_default_route(settings)
            yield sse("status", {"phase": "thinking", "message": f"Transcription ({expected_stt})…"})
            t_stt = time.perf_counter()
            try:
                stt_res = await transcribe_audio(
                    settings,
                    audio_bytes,
                    filename=audio_filename,
                    content_type=audio_content_type,
                    language=language,
                    client=shared_client,
                )
            except (ValueError, ProviderError) as exc:
                yield sse("error", {"message": str(exc)})
                return
            stt_ms = int(round((time.perf_counter() - t_stt) * 1000))
            raw_stt_label = stt_res.get("route_label") or f"{stt_res.get('provider', 'stt')} · {stt_res.get('model', '')}"
            stt_route_used = f"{raw_stt_label} ({stt_ms} ms)"
            clean_text = (stt_res.get("text") or "").strip()
            if not clean_text:
                yield sse("no_speech", {"message": "Aucune parole détectée.", "stt_route": stt_route_used})
                return

        # 2. Enregistrement immédiat du message utilisateur & chargement du contexte
        user_msg_payload = await asyncio.to_thread(
            _persist_user_message,
            sessions,
            conversation_id,
            user_id,
            clean_text,
        )
        yield sse("user_transcript", {"text": clean_text, "message": user_msg_payload})

        snapshot = await asyncio.to_thread(
            _load_conversation_snapshot,
            sessions,
            conversation_id,
            user_id,
            settings.app_data_dir.resolve(),
        )
        if snapshot is None:
            yield sse("error", {"message": "Conversation introuvable."})
            return

        use_realtime = (model_mode or "realtime").strip().lower() != "conversation"
        allowed_models = {m["id"] for m in (settings.models or []) if isinstance(m, dict) and m.get("id")}
        if model_override and model_override in allowed_models:
            target_model = model_override
        elif use_realtime:
            target_model = resolve_jarvis_realtime_model(settings, snapshot["conversation_model"])
        else:
            target_model = snapshot["conversation_model"] or settings.default_model

        model_entry = next((m for m in (settings.models or []) if m.get("id") == target_model), None)
        vision_ok = bool(model_entry.get("vision")) if isinstance(model_entry, dict) else False

        llm_messages = build_context(
            settings=settings,
            summary=snapshot["summary"],
            memories=snapshot["memories"],
            messages=snapshot["messages"],
            sources=[],
            vision=vision_ok,
            skills=snapshot["skills"],
            user_system_prompt=snapshot["user_system_prompt"],
            prompt_cache_enabled=snapshot["prompt_cache_enabled"],
            topic_context=snapshot["topic_context"],
            creativity=snapshot["creativity"],
            followup_questions=False,
            visual_docs=snapshot["visual_docs"],
        )
        if llm_messages and llm_messages[0].get("role") == "system":
            llm_messages[0] = {
                "role": "system",
                "content": f"{llm_messages[0]['content']}\n\n{JARVIS_ORAL_SYSTEM_PROMPT}",
            }
        else:
            llm_messages.insert(0, {"role": "system", "content": JARVIS_ORAL_SYSTEM_PROMPT})

        sampling_params = build_jarvis_sampling_params(target_model, realtime_mode=use_realtime)
        yield sse(
            "status",
            {
                "phase": "thinking",
                "message": "Jarvis réfléchit…",
                "model": target_model,
            },
        )

        # 3. Pipeline concurrent : LLM streaming -> SentenceChunker -> Synthèse TTS parallèle ordonnée
        can_speak = bool(
            tts_enabled
            and (
                (tts_provider == "elevenlabs" and has_elevenlabs_tts_access(settings))
                or (tts_provider != "elevenlabs" and has_tts_access(settings))
            )
        )
        effective_tts_provider = (
            "elevenlabs"
            if (tts_provider == "elevenlabs" and has_elevenlabs_tts_access(settings))
            else "google"
        )
        effective_voice = (voice or "").strip() or (
            ELEVENLABS_DEFAULT_VOICE_ID
            if effective_tts_provider == "elevenlabs"
            else (snapshot["default_voice"] or JARVIS_DEFAULT_GOOGLE_VOICE)
        )
        llm_route_used = _describe_llm_route(settings, target_model)
        tts_route_used = (
            f"ElevenLabs · {ELEVENLABS_TTS_MODEL}"
            if effective_tts_provider == "elevenlabs"
            else f"Vertex AI · Google TTS ({effective_voice})"
        )
        yield sse(
            "route_info",
            {
                "stt": stt_route_used,
                "llm": llm_route_used,
                "tts": tts_route_used if can_speak else "Muet",
            },
        )

        out_queue: asyncio.Queue[tuple[str, dict[str, Any]] | None] = asyncio.Queue()
        sentence_queue: asyncio.Queue[tuple[int, str, bool] | None] = asyncio.Queue()
        tts_sem = asyncio.Semaphore(_MAX_CONCURRENT_TTS)
        spoken_parts: list[str] = []
        hud_parts: list[str] = []
        collected_sources: list[dict[str, Any]] = []

        async def _synth_one(
            seg_idx: int,
            seg_text: str,
            is_ack: bool = False,
        ) -> tuple[int, str, tuple[bytes, str] | None, str | None, bool]:
            if is_ack:
                cached = get_cached_ack_audio(effective_tts_provider, effective_voice, seg_text)
                if cached is not None:
                    return seg_idx, seg_text, cached, None, True
            async with tts_sem:
                try:
                    audio_res = await synthesize_jarvis_segment(
                        settings,
                        seg_text,
                        tts_provider=effective_tts_provider,
                        voice=effective_voice,
                        tone=tone,
                        client=shared_client,
                    )
                    if is_ack and audio_res is not None:
                        store_cached_ack_audio(effective_tts_provider, effective_voice, seg_text, audio_res)
                    return seg_idx, seg_text, audio_res, None, is_ack
                except (ProviderError, ValueError) as exc:
                    _logger.warning("Jarvis TTS segment %d warning: %s", seg_idx, exc)
                    return seg_idx, seg_text, None, str(exc), is_ack

        async def _llm_producer() -> None:
            chunker = SentenceChunker()
            splitter = HybridStreamSplitter()
            seg_counter = 0

            async def _push_spoken_piece(piece: str) -> None:
                nonlocal seg_counter
                if not piece:
                    return
                spoken_parts.append(piece)
                await out_queue.put(("spoken_delta", {"text": piece}))
                if can_speak:
                    for sentence in chunker.push(piece):
                        await sentence_queue.put((seg_counter, sentence, False))
                        seg_counter += 1

            async def _push_hud_piece(piece: str) -> None:
                if not piece:
                    return
                hud_parts.append(piece)
                await out_queue.put(("hud_delta", {"text": piece}))

            async def _emit_speech_ack(ack_phrase: str) -> None:
                nonlocal seg_counter
                if not can_speak or not ack_phrase:
                    return
                await sentence_queue.put((seg_counter, ack_phrase, True))
                seg_counter += 1

            try:
                if settings.demo_mode:
                    async for delta in _stream_demo_jarvis_tokens(clean_text):
                        if not delta:
                            continue
                        sp_out, hud_out = splitter.push(delta)
                        await _push_spoken_piece(sp_out)
                        await _push_hud_piece(hud_out)
                else:
                    async for agent_ev in run_jarvis_agent_stream(
                        settings=settings,
                        sessions=sessions,
                        user_id=user_id,
                        conversation_id=conversation_id,
                        llm_messages=llm_messages,
                        target_model=target_model,
                        enable_cache=snapshot["prompt_cache_enabled"],
                        sampling_params=sampling_params,
                        on_speech_ack=_emit_speech_ack if can_speak else None,
                        ack_delay_seconds=ack_delay_seconds,
                    ):
                        ev_type = agent_ev.get("type")
                        if ev_type == "delta":
                            sp_out, hud_out = splitter.push(str(agent_ev.get("text") or ""))
                            await _push_spoken_piece(sp_out)
                            await _push_hud_piece(hud_out)
                        elif ev_type == "status":
                            tool_id = agent_ev.get("tool")
                            await out_queue.put(
                                (
                                    "status",
                                    {
                                        "phase": agent_ev.get("phase", "thinking"),
                                        "message": agent_ev.get("message", ""),
                                        "model": target_model,
                                    },
                                )
                            )
                            if tool_id:
                                await out_queue.put(
                                    (
                                        "route_info",
                                        {
                                            "stt": stt_route_used,
                                            "llm": f"{llm_route_used} · {tool_id}",
                                            "tts": tts_route_used if can_speak else "Muet",
                                        },
                                    )
                                )
                        elif ev_type == "tool_action":
                            await out_queue.put(("tool_action", {"action": agent_ev["action"]}))
                        elif ev_type == "result_meta":
                            collected_sources.extend(agent_ev.get("sources") or [])

                rem_sp, rem_hud = splitter.flush()
                await _push_spoken_piece(rem_sp)
                await _push_hud_piece(rem_hud)

                if can_speak:
                    tail = chunker.flush()
                    if tail:
                        await sentence_queue.put((seg_counter, tail, False))
            except ProviderError as exc:
                await out_queue.put(("error", {"message": str(exc)}))
            finally:
                await sentence_queue.put(None)

        async def _tts_dispatcher() -> None:
            pending_tasks: list[
                asyncio.Task[tuple[int, str, tuple[bytes, str] | None, str | None, bool]]
            ] = []
            first_error_reported = False
            try:
                while True:
                    item = await sentence_queue.get()
                    if item is None:
                        break
                    seg_idx, seg_text, is_ack = item
                    task = asyncio.create_task(_synth_one(seg_idx, seg_text, is_ack))
                    pending_tasks.append(task)
                    if is_ack and len(pending_tasks) == 1:
                        # Livrer l'accusé vocal d'attente dès qu'il est synthétisé sans attendre la fin du LLM
                        idx_done, txt_done, audio_res, tts_err, ack_flag = await pending_tasks.pop(0)
                        if audio_res is not None:
                            audio_bytes_seg, mime_seg = audio_res
                            await out_queue.put(
                                (
                                    "audio_chunk",
                                    {
                                        "index": idx_done,
                                        "text": txt_done,
                                        "mime_type": mime_seg,
                                        "audio_b64": base64.b64encode(audio_bytes_seg).decode("ascii"),
                                        "speech_ack": ack_flag,
                                    },
                                )
                            )
                        elif tts_err and not first_error_reported:
                            first_error_reported = True
                            await out_queue.put(("tts_warning", {"message": tts_err}))
                        continue

                    while pending_tasks and pending_tasks[0].done():
                        idx_done, txt_done, audio_res, tts_err, ack_flag = await pending_tasks.pop(0)
                        if audio_res is not None:
                            audio_bytes_seg, mime_seg = audio_res
                            await out_queue.put(
                                (
                                    "audio_chunk",
                                    {
                                        "index": idx_done,
                                        "text": txt_done,
                                        "mime_type": mime_seg,
                                        "audio_b64": base64.b64encode(audio_bytes_seg).decode("ascii"),
                                        "speech_ack": ack_flag,
                                    },
                                )
                            )
                        elif tts_err and not first_error_reported:
                            first_error_reported = True
                            await out_queue.put(("tts_warning", {"message": tts_err}))

                for task in pending_tasks:
                    idx_done, txt_done, audio_res, tts_err, ack_flag = await task
                    if audio_res is not None:
                        audio_bytes_seg, mime_seg = audio_res
                        await out_queue.put(
                            (
                                "audio_chunk",
                                {
                                    "index": idx_done,
                                    "text": txt_done,
                                    "mime_type": mime_seg,
                                    "audio_b64": base64.b64encode(audio_bytes_seg).decode("ascii"),
                                    "speech_ack": ack_flag,
                                },
                            )
                        )
                    elif tts_err and not first_error_reported:
                        first_error_reported = True
                        await out_queue.put(("tts_warning", {"message": tts_err}))
            finally:
                for t in pending_tasks:
                    if not t.done():
                        t.cancel()
                await out_queue.put(None)

        llm_task = asyncio.create_task(_llm_producer())
        tts_task = asyncio.create_task(_tts_dispatcher())
        fatal_error = False
        try:
            while True:
                ev = await out_queue.get()
                if ev is None:
                    break
                ev_type, ev_data = ev
                if ev_type == "error":
                    fatal_error = True
                yield sse(ev_type, ev_data)
            await asyncio.gather(llm_task, tts_task)
        finally:
            for bg_task in (llm_task, tts_task):
                if not bg_task.done():
                    bg_task.cancel()
                    with suppress(asyncio.CancelledError):
                        await bg_task

        spoken_final = "".join(spoken_parts).strip()
        hud_final = "".join(hud_parts).strip()
        full_reply = format_persisted_hybrid_message(spoken_final, hud_final)
        if full_reply and not fatal_error:
            asst_payload, conv_payload = await asyncio.to_thread(
                _persist_assistant_message_and_reload,
                sessions,
                conversation_id,
                user_id,
                full_reply,
                collected_sources,
            )
            yield sse(
                "done",
                {
                    "message": asst_payload,
                    "conversation": conv_payload,
                    "model_used": target_model,
                },
            )
    finally:
        await shared_client.aclose()
