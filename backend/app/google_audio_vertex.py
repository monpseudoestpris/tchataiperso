"""Adaptateur audio, voix et musique Google Cloud Vertex AI (Lyria 4, Lyria 3, Lyria 2, Gemini TTS, Chirp 3 HD)."""

from __future__ import annotations

import base64
import binascii
import logging
import re
from typing import Any

import httpx

from .google_cloud import (
    ProviderError,
    _GEMINI_NATIVE_BASE_URL,
    _extract_safe_error_detail,
    check_response,
    clean_secret,
    get_google_cloud_access_token,
    json_body,
    normalize_google_model_id,
    resolve_google_cloud_mode,
    vertex_api_host,
)
from .voice import (
    GOOGLE_TTS_TONES,
    GOOGLE_TTS_VOICES,
    _DEFAULT_SAMPLE_RATE,
    _TTS_LOCALE_RE,
    _build_tone_prefix,
    _extract_audio_part,
    _parse_sample_rate,
    _usable_api_key,
    pcm_to_wav,
    resolve_voice_name,
)
from .voice_sanitize import prepare_text_for_speech, split_speech_chunks

_logger = logging.getLogger("uvicorn.error")

MAX_VERTEX_AUDIO_BYTES = 60 * 1024 * 1024  # 60 MiB (couvre WAV 48 kHz stéréo jusqu'à ~5 min)

VOICE_LANGUAGES: list[dict[str, str]] = [
    {"code": "fr-FR", "label": "Français (France)"},
    {"code": "en-US", "label": "English (US)"},
    {"code": "en-GB", "label": "English (UK)"},
    {"code": "es-ES", "label": "Español"},
    {"code": "de-DE", "label": "Deutsch"},
    {"code": "it-IT", "label": "Italiano"},
    {"code": "pt-BR", "label": "Português (BR)"},
    {"code": "ja-JP", "label": "日本語"},
]

GOOGLE_MUSIC_MODELS: list[dict[str, Any]] = [
    {
        "id": "google/lyria-4",
        "name": "Google Lyria 4 (Vertex AI — Recommandé)",
        "badge": "Lyria 4",
        "provider": "google_vertex",
        "desc": "Dernière génération Google (45 s–5 min, 48 kHz stéréo, chant multilingue ou instrumental, paroles & structure).",
        "min_duration": 45,
        "max_duration": 300,
        "default_duration": 60,
        "supports_vocals": True,
        "supports_lyrics": True,
        "supports_negative_prompt": True,
        "supports_seed": False,
        "default_format": "mp3_48000_192",
        "multilingual": True,
    },
    {
        "id": "google/lyria-3-pro-preview",
        "name": "Google Lyria 3 Pro / 3.5 (Vertex AI)",
        "badge": "Lyria 3 Pro",
        "provider": "google_vertex",
        "desc": "Compositions structurées jusqu'à 3 min avec intro/couplet/refrain et chant multilingue.",
        "min_duration": 15,
        "max_duration": 180,
        "default_duration": 60,
        "supports_vocals": True,
        "supports_lyrics": True,
        "supports_negative_prompt": True,
        "supports_seed": False,
        "default_format": "mp3_48000_192",
        "multilingual": True,
    },
    {
        "id": "google/lyria-3-clip-preview",
        "name": "Google Lyria 3 Clip (Vertex AI — Rapide ~30 s)",
        "badge": "Lyria 3 Clip",
        "provider": "google_vertex",
        "desc": "Clips musicaux rapides ~30 s pour jingles, extraits et prototypes avec ou sans voix.",
        "min_duration": 10,
        "max_duration": 30,
        "default_duration": 30,
        "supports_vocals": True,
        "supports_lyrics": True,
        "supports_negative_prompt": True,
        "supports_seed": False,
        "default_format": "mp3_48000_192",
        "multilingual": True,
    },
    {
        "id": "google/lyria-002",
        "name": "Google Lyria 2 (Vertex AI — Instrumental 48 kHz WAV)",
        "badge": "Lyria 2",
        "provider": "google_vertex",
        "desc": "Modèle instrumental Vertex AI stable (WAV 48 kHz ~30 s) avec negative_prompt et graine seed.",
        "min_duration": 30,
        "max_duration": 30,
        "default_duration": 30,
        "supports_vocals": False,
        "supports_lyrics": False,
        "supports_negative_prompt": True,
        "supports_seed": True,
        "default_format": "wav_48000",
        "multilingual": False,
    },
]

ELEVEN_MUSIC_MODELS: list[dict[str, Any]] = [
    {
        "id": "music_v1",
        "name": "Eleven Music v1 (ElevenLabs — Standard)",
        "badge": "v1",
        "provider": "elevenlabs",
        "desc": "Polyvalent, rapide et équilibré (3 s–5 min).",
        "min_duration": 3,
        "max_duration": 300,
        "default_duration": 45,
        "supports_vocals": True,
        "supports_lyrics": True,
        "supports_negative_prompt": False,
        "supports_seed": False,
        "default_format": "mp3_44100_128",
        "multilingual": False,
    },
    {
        "id": "music_v2_5",
        "name": "Eleven Music v2.5 (ElevenLabs — Studio)",
        "badge": "v2.5",
        "provider": "elevenlabs",
        "desc": "Arrangement dynamique et acoustique studio avancée ElevenLabs.",
        "min_duration": 3,
        "max_duration": 300,
        "default_duration": 45,
        "supports_vocals": True,
        "supports_lyrics": True,
        "supports_negative_prompt": False,
        "supports_seed": False,
        "default_format": "mp3_44100_128",
        "multilingual": False,
    },
]

GOOGLE_VOICE_MODELS: list[dict[str, Any]] = [
    {
        "id": "google/gemini-3.8-flash-tts",
        "name": "Gemini 3.8 Flash TTS (Vertex AI — Studio, Recommandé)",
        "badge": "3.8 TTS",
        "provider": "google_vertex",
        "desc": "Synthèse vocale expressive de pointe, dialogue 2 voix natif et balises ([rire], [soupir], [chuchoté]).",
        "supports_multi_speaker": True,
        "supports_tone": True,
        "supports_expressive_tags": True,
        "default_format": "wav_24000",
    },
    {
        "id": "google/gemini-3.8-flash-lite-tts",
        "name": "Gemini 3.8 Flash-Lite TTS (Vertex AI — Rapide)",
        "badge": "3.8 Lite",
        "provider": "google_vertex",
        "desc": "Variante rapide et économique pour lectures fluides et dialogues multi-voix.",
        "supports_multi_speaker": True,
        "supports_tone": True,
        "supports_expressive_tags": True,
        "default_format": "wav_24000",
    },
    {
        "id": "google/gemini-2.5-pro-tts",
        "name": "Gemini 2.5 Pro TTS (Vertex AI — Narration & Podcasts)",
        "badge": "2.5 Pro",
        "provider": "google_vertex",
        "desc": "Voix posée et cohérente sur les longs récits, cours audio et podcasts.",
        "supports_multi_speaker": True,
        "supports_tone": True,
        "supports_expressive_tags": False,
        "default_format": "wav_24000",
    },
    {
        "id": "google/gemini-2.5-flash-tts",
        "name": "Gemini 2.5 Flash TTS (Vertex AI — GA Stable)",
        "badge": "2.5 Flash",
        "provider": "google_vertex",
        "desc": "Modèle Vertex AI GA éprouvé, faible latence, Solo et 2 voix.",
        "supports_multi_speaker": True,
        "supports_tone": True,
        "supports_expressive_tags": False,
        "default_format": "wav_24000",
    },
    {
        "id": "google/chirp3-hd",
        "name": "Google Cloud Chirp 3 HD (Voix HD fluides)",
        "badge": "Chirp 3 HD",
        "provider": "google_vertex",
        "desc": "Voix Cloud Text-to-Speech Chirp 3 haute définition à articulation très naturelle.",
        "supports_multi_speaker": True,
        "supports_tone": False,
        "supports_expressive_tags": False,
        "default_format": "wav_24000",
    },
]

ELEVEN_SFX_MODELS: list[dict[str, Any]] = [
    {
        "id": "eleven_text_to_sound_v2",
        "name": "ElevenLabs Sound Effects v2 (Bruitages précis 0,5–30 s)",
        "badge": "Eleven SFX",
        "provider": "elevenlabs",
        "desc": "Bruitages ponctuels réalistes, impacts, foley précis et boucles fluides.",
        "min_duration": 0.5,
        "max_duration": 30.0,
        "default_duration": 4.0,
        "supports_loop": True,
        "supports_prompt_influence": True,
        "supports_negative_prompt": False,
        "supports_seed": False,
        "default_format": "mp3_44100_128",
        "multilingual": False,
    },
]

GOOGLE_SFX_MODELS: list[dict[str, Any]] = [
    {
        "id": "google/lyria-3-clip-preview",
        "name": "Google Lyria 3 Clip — Ambiances & Design Sonore (Vertex AI)",
        "badge": "Lyria 3 Clip",
        "provider": "google_vertex",
        "desc": "Ambiances immersives, nappes et textures sonores non musicales (~30 s).",
        "min_duration": 10,
        "max_duration": 30,
        "default_duration": 20,
        "supports_loop": True,
        "supports_prompt_influence": False,
        "supports_negative_prompt": True,
        "supports_seed": False,
        "default_format": "mp3_48000_192",
        "multilingual": True,
    },
    {
        "id": "google/lyria-4",
        "name": "Google Lyria 4 — Design Sonore Cinématique (Vertex AI)",
        "badge": "Lyria 4",
        "provider": "google_vertex",
        "desc": "Paysages sonores détaillés, atmosphères cinéma et textures longues non musicales.",
        "min_duration": 15,
        "max_duration": 120,
        "default_duration": 45,
        "supports_loop": True,
        "supports_prompt_influence": False,
        "supports_negative_prompt": True,
        "supports_seed": False,
        "default_format": "mp3_48000_192",
        "multilingual": True,
    },
    {
        "id": "google/lyria-002",
        "name": "Google Lyria 2 — Soundscape WAV 48 kHz (Vertex AI)",
        "badge": "Lyria 2",
        "provider": "google_vertex",
        "desc": "Paysages acoustiques WAV 48 kHz (~30 s) avec negative_prompt et graine seed.",
        "min_duration": 30,
        "max_duration": 30,
        "default_duration": 30,
        "supports_loop": True,
        "supports_prompt_influence": False,
        "supports_negative_prompt": True,
        "supports_seed": True,
        "default_format": "wav_48000",
        "multilingual": False,
    },
]

_EXPRESSIVE_TAG_RE = re.compile(
    r"\[(laughs?|chuckles?|sighs?|whispers?|gasp|pause|rire|rires|soupir|chuchot[eé]|murmure|sourire)\]",
    flags=re.IGNORECASE,
)
_SPEAKER_LINE_RE = re.compile(r"^\s*([A-Za-zÀ-ÿ0-9_ -]{1,30})\s*:\s*(.+)$")


def has_google_audio_access(settings: Any) -> bool:
    """Indique si Google Cloud Vertex AI ou Gemini API est utilisable pour l'audio/musique/voix."""
    if settings is None or getattr(settings, "demo_mode", False):
        return False
    refresh = getattr(settings, "refresh_from_env_file", None)
    if callable(refresh):
        refresh()
    if resolve_google_cloud_mode(settings) is not None:
        return True
    return bool(
        _usable_api_key(getattr(settings, "google_api_key", None))
        or _usable_api_key(getattr(settings, "gemini_api_key", None))
    )


def has_elevenlabs_audio_access(settings: Any) -> bool:
    """Indique si ElevenLabs est configuré hors mode démo."""
    if settings is None or getattr(settings, "demo_mode", False):
        return False
    refresh = getattr(settings, "refresh_from_env_file", None)
    if callable(refresh):
        refresh()
    enabled_fn = getattr(settings, "enabled", None)
    key_val = getattr(settings, "eleven_labs_key", None)
    if callable(enabled_fn):
        return bool(enabled_fn(key_val))
    return bool(_usable_api_key(key_val))


def is_google_audio_model(model_id: str | None) -> bool:
    """Retourne True si l'identifiant cible un modèle audio/musique/voix Google."""
    if not isinstance(model_id, str):
        return False
    low = model_id.strip().lower()
    if not low:
        return False
    return (
        low.startswith("google/")
        or low.startswith("lyria-")
        or low.startswith("gemini-")
        or low.startswith("chirp")
        or low.startswith("publishers/google/models/")
        or low.startswith("models/lyria-")
    )


def is_lyria_predict_model(model_id: str | None) -> bool:
    """Retourne True pour Lyria 2 (`lyria-002`) utilisant l'endpoint `:predict`."""
    if not isinstance(model_id, str):
        return False
    low = model_id.strip().lower()
    if low.startswith("google/"):
        low = low[len("google/"):]
    return low == "lyria-002" or low.startswith("lyria-002-")


def is_lyria_multilingual_model(model_id: str | None) -> bool:
    """Retourne True pour Lyria 4 et Lyria 3 qui comprennent directement plusieurs langues."""
    if not isinstance(model_id, str):
        return False
    low = model_id.strip().lower()
    if low.startswith("google/"):
        low = low[len("google/"):]
    return low.startswith("lyria-4") or low.startswith("lyria-3")


def is_chirp3_model(model_id: str | None) -> bool:
    """Retourne True pour Google Cloud Chirp 3 HD."""
    if not isinstance(model_id, str):
        return False
    low = model_id.strip().lower()
    if low.startswith("google/"):
        low = low[len("google/"):]
    return low.startswith("chirp3")


def resolve_default_sound_model(settings: Any, sound_type: str) -> str:
    """Choisit le modèle par défaut selon la catégorie et les fournisseurs actifs."""
    st = (sound_type or "sound_effect").strip().lower()
    has_gc = has_google_audio_access(settings)
    has_el = has_elevenlabs_audio_access(settings)
    if st == "voice":
        return "google/gemini-3.8-flash-tts"
    if st == "music":
        return "google/lyria-4" if has_gc else "music_v1"
    if has_el:
        return "eleven_text_to_sound_v2"
    if has_gc:
        return "google/lyria-3-clip-preview"
    return "eleven_text_to_sound_v2"


def get_sound_models_catalog(settings: Any) -> dict[str, Any]:
    """Construit le catalogue complet des modèles audio, voix et musique annoté par disponibilité."""
    has_gc = has_google_audio_access(settings)
    has_el = has_elevenlabs_audio_access(settings)

    def _annotate(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
        out: list[dict[str, Any]] = []
        for item in items:
            prov = item.get("provider", "google_vertex")
            avail = has_gc if prov == "google_vertex" else has_el
            out.append({**item, "available": avail})
        return out

    return {
        "music": _annotate([*GOOGLE_MUSIC_MODELS, *ELEVEN_MUSIC_MODELS]),
        "voice": _annotate(GOOGLE_VOICE_MODELS),
        "sound_effect": _annotate([*ELEVEN_SFX_MODELS, *GOOGLE_SFX_MODELS]),
        "voices": GOOGLE_TTS_VOICES,
        "tones": [{"id": t["id"], "label": t["label"]} for t in GOOGLE_TTS_TONES],
        "languages": VOICE_LANGUAGES,
        "providers": {
            "google_vertex": has_gc,
            "elevenlabs": has_el,
        },
        "defaults": {
            "music": resolve_default_sound_model(settings, "music"),
            "voice": resolve_default_sound_model(settings, "voice"),
            "sound_effect": resolve_default_sound_model(settings, "sound_effect"),
        },
    }


def detect_audio_mime(data: bytes) -> str | None:
    """Vérifie la signature magique binaire d'un flux audio courant."""
    if not data or len(data) < 4:
        return None
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WAVE":
        return "audio/wav"
    if data[:4] == b"OggS":
        return "audio/ogg"
    if data[:4] == b"fLaC":
        return "audio/flac"
    if data[:3] == b"ID3":
        return "audio/mpeg"
    if data[0] == 0xFF and (data[1] & 0xE0) == 0xE0:
        return "audio/mpeg"
    return None


def _decode_base64_audio(raw_b64: str, declared_mime: str = "audio/mpeg") -> tuple[bytes, str]:
    cleaned = re.sub(r"\s+", "", str(raw_b64 or ""))
    if not cleaned:
        raise ProviderError("Google Cloud a renvoyé un flux audio vide.")
    try:
        raw_bytes = base64.b64decode(cleaned, validate=True)
    except (binascii.Error, ValueError):
        try:
            raw_bytes = base64.b64decode(cleaned)
        except (binascii.Error, ValueError) as exc:
            raise ProviderError("Google Cloud a renvoyé des données audio base64 invalides.") from exc
    if not raw_bytes:
        raise ProviderError("Google Cloud a renvoyé un fichier audio vide.")
    if len(raw_bytes) > MAX_VERTEX_AUDIO_BYTES:
        raise ProviderError("Le fichier audio renvoyé par Google Cloud dépasse la limite de 60 Mio.")

    mime_low = (declared_mime or "").split(";", 1)[0].strip().lower()
    if mime_low in ("audio/l16", "audio/pcm", "audio/raw") or "codec=pcm" in (declared_mime or "").lower():
        rate = _parse_sample_rate(declared_mime or "")
        wav_bytes = pcm_to_wav(raw_bytes, sample_rate=rate)
        if len(wav_bytes) > MAX_VERTEX_AUDIO_BYTES:
            raise ProviderError("Le fichier WAV généré dépasse la limite de 60 Mio.")
        return wav_bytes, "audio/wav"

    detected = detect_audio_mime(raw_bytes)
    if detected:
        return raw_bytes, detected
    if mime_low.startswith("audio/wav") and not raw_bytes.startswith(b"RIFF"):
        # Certaines APIs Google renvoient du PCM brut avec mime audio/wav ou sans entête RIFF
        wav_bytes = pcm_to_wav(raw_bytes, sample_rate=_parse_sample_rate(declared_mime or ""))
        return wav_bytes, "audio/wav"
    raise ProviderError("Le fichier renvoyé par Google Cloud n'est pas un flux audio reconnu.")


def _extract_lyria_generate_content_result(payload: dict[str, Any]) -> tuple[bytes, str, str]:
    """Extrait l'audio principal et les paroles/plan textuels d'une réponse `:generateContent`."""
    candidates = payload.get("candidates")
    if not isinstance(candidates, list):
        raise ProviderError("Google Lyria n'a renvoyé aucun résultat audio.")

    audio_result: tuple[bytes, str] | None = None
    text_chunks: list[str] = []

    for cand in candidates:
        if not isinstance(cand, dict):
            continue
        parts = (cand.get("content") or {}).get("parts") or []
        if not isinstance(parts, list):
            continue
        for part in parts:
            if not isinstance(part, dict):
                continue
            inline = part.get("inlineData") or part.get("inline_data")
            if audio_result is None and isinstance(inline, dict) and inline.get("data"):
                mime = str(inline.get("mimeType") or inline.get("mime_type") or "audio/mpeg")
                audio_result = _decode_base64_audio(str(inline["data"]), mime)
                continue
            text_val = part.get("text")
            if isinstance(text_val, str) and text_val.strip() and not part.get("thought"):
                text_chunks.append(text_val.strip())

    if audio_result is None:
        raise ProviderError("Google Lyria n'a renvoyé aucune piste audio exploitable.")

    joined_text = "\n\n".join(text_chunks).strip()[:12000]
    return audio_result[0], audio_result[1], joined_text


def _build_lyria_generate_prompt(
    prompt: str,
    *,
    duration_seconds: float | None = None,
    force_instrumental: bool = True,
    lyrics: str | None = None,
    negative_prompt: str | None = None,
    output_format: str = "mp3_48000_192",
    is_sfx: bool = False,
    loop: bool = False,
) -> str:
    sections: list[str] = []
    if is_sfx:
        sections.append(
            "Create a realistic, non-musical ambient soundscape and foley sound effect. "
            "Strictly no music, no melody, no chords, no singing, no vocals, no beat."
        )
        sections.append(f"Sound description: {prompt.strip()}")
        if loop:
            sections.append("Make the texture continuous and suitable for seamless looping.")
    else:
        sections.append(prompt.strip())
        if force_instrumental:
            sections.append("Strictly instrumental music only, with no vocals, no singing, and no spoken words.")
        elif lyrics and lyrics.strip():
            sections.append(f"Include expressive vocals singing these exact lyrics:\n{lyrics.strip()[:3500]}")
        else:
            sections.append("Include expressive, natural vocals and lyrics matching the prompt language and mood.")

    if duration_seconds is not None and duration_seconds > 0:
        sections.append(f"Target duration: approximately {int(round(duration_seconds))} seconds.")
    if negative_prompt and negative_prompt.strip():
        sections.append(f"Avoid / exclude: {negative_prompt.strip()[:800]}.")
    if "wav" in (output_format or "").lower() or "pcm" in (output_format or "").lower():
        sections.append("Prefer uncompressed 48 kHz stereo WAV output.")
    return "\n\n".join(sections)


async def _build_lyria_targets(
    settings: Any,
    bare_model: str,
    *,
    predict_mode: bool = False,
) -> list[tuple[str, dict[str, str], str]]:
    """Construit la liste ordonnée `(url, headers, route_label)` sur Vertex AI / Gemini API."""
    mode = resolve_google_cloud_mode(settings)
    google_key = _usable_api_key(getattr(settings, "google_api_key", None)) or _usable_api_key(
        getattr(settings, "gemini_api_key", None)
    )
    configured_loc = str(getattr(settings, "google_cloud_location", "global") or "global").strip().lower() or "global"
    targets: list[tuple[str, dict[str, str], str]] = []

    if predict_mode:
        if mode == "vertex_oauth":
            token, project = await get_google_cloud_access_token(settings)
            locs = ["us-central1"]
            if configured_loc not in ("us-central1", "global"):
                locs.append(configured_loc)
            headers = {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}
            for loc in locs:
                host = vertex_api_host(loc)
                targets.append(
                    (
                        f"{host}/v1/projects/{project}/locations/{loc}/publishers/google/models/{bare_model}:predict",
                        headers,
                        "Google Cloud (Vertex AI Lyria 2)",
                    )
                )
        elif mode == "vertex_api_key":
            vkey = _usable_api_key(getattr(settings, "vertex_api_key", None))
            if vkey:
                targets.append(
                    (
                        f"https://aiplatform.googleapis.com/v1/publishers/google/models/{bare_model}:predict",
                        {"x-goog-api-key": vkey, "Content-Type": "application/json"},
                        "Google Cloud (Vertex AI Lyria 2)",
                    )
                )
        if not targets:
            raise ProviderError(
                "Google Lyria 2 (lyria-002) nécessite Vertex AI OAuth2 (GOOGLE_CLOUD_PROJECT + ADC) ou VERTEX_API_KEY."
            )
        return targets

    low = bare_model.lower()
    model_candidates: list[str] = [bare_model]
    if low == "lyria-4":
        model_candidates.extend(["lyria-4-preview"])
    elif low == "lyria-3-pro-preview":
        model_candidates.extend(["lyria-3.5", "lyria-3-pro"])
    elif low == "lyria-3-clip-preview":
        model_candidates.extend(["lyria-3-clip"])
    elif not low.endswith("-preview"):
        model_candidates.append(f"{bare_model}-preview")
    model_candidates = list(dict.fromkeys(model_candidates))

    if mode == "vertex_oauth":
        token, project = await get_google_cloud_access_token(settings)
        headers = {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}
        loc_order = list(dict.fromkeys(["global", "us-central1", configured_loc]))
        for cand_m in model_candidates:
            for loc in loc_order:
                host = vertex_api_host(loc)
                targets.append(
                    (
                        f"{host}/v1beta1/projects/{project}/locations/{loc}/publishers/google/models/{cand_m}:generateContent",
                        headers,
                        f"Google Cloud (Vertex AI {cand_m})",
                    )
                )
    elif mode == "vertex_api_key":
        vkey = _usable_api_key(getattr(settings, "vertex_api_key", None))
        if vkey:
            headers = {"x-goog-api-key": vkey, "Content-Type": "application/json"}
            for cand_m in model_candidates:
                targets.append(
                    (
                        f"https://aiplatform.googleapis.com/v1beta1/publishers/google/models/{cand_m}:generateContent",
                        headers,
                        f"Google Cloud (Vertex AI {cand_m})",
                    )
                )

    if google_key:
        headers = {"x-goog-api-key": google_key, "Content-Type": "application/json"}
        for cand_m in model_candidates:
            targets.append(
                (
                    f"{_GEMINI_NATIVE_BASE_URL}/models/{cand_m}:generateContent",
                    headers,
                    f"Google Gemini API ({cand_m})",
                )
            )

    if not targets:
        raise ProviderError(
            "Les modèles Google Lyria nécessitent Google Cloud Vertex AI (OAuth2/ADC ou VERTEX_API_KEY) ou GOOGLE_API_KEY."
        )
    return targets


async def generate_vertex_music(
    settings: Any,
    prompt: str,
    *,
    model_id: str = "google/lyria-4",
    duration_seconds: float | None = None,
    force_instrumental: bool = True,
    negative_prompt: str | None = None,
    lyrics: str | None = None,
    seed: int | None = None,
    output_format: str = "mp3_48000_192",
    is_sfx: bool = False,
    loop: bool = False,
    client: httpx.AsyncClient | None = None,
) -> tuple[bytes, str, dict[str, Any]]:
    """Génère une musique (ou ambiance sonore) via Google Lyria 4, 3 Pro, 3 Clip ou 2 sur Vertex AI."""
    from .offline_mode import assert_online_provider

    assert_online_provider(settings, "la génération musicale Google Lyria")
    if not has_google_audio_access(settings):
        raise ProviderError(
            "La génération Google Lyria nécessite Google Cloud Vertex AI ou GOOGLE_API_KEY hors mode démo."
        )

    bare = normalize_google_model_id(model_id, settings=settings, for_vertex_openapi=False)
    predict_mode = is_lyria_predict_model(bare)
    targets = await _build_lyria_targets(settings, bare, predict_mode=predict_mode)

    clean_neg = (negative_prompt or "").strip()[:800]
    if is_sfx and predict_mode:
        sfx_neg = "music, melody, singing, vocals, song, lyrics, rhythmic beat"
        clean_neg = f"{clean_neg}, {sfx_neg}".strip(", ") if clean_neg else sfx_neg

    if predict_mode:
        eff_prompt = prompt.strip()[:4000]
        if is_sfx:
            eff_prompt = (
                f"Pure realistic non-musical ambient soundscape and foley sound effect: {eff_prompt}. "
                "Strictly no music, no melody, no vocals."
            )[:4000]
        instance: dict[str, Any] = {"prompt": eff_prompt}
        if clean_neg:
            instance["negative_prompt"] = clean_neg
        if seed is not None:
            # Vertex AI Lyria 2 interdit seed et sample_count simultanément
            instance["seed"] = int(seed)
            req_body: dict[str, Any] = {"instances": [instance], "parameters": {}}
        else:
            req_body = {"instances": [instance], "parameters": {"sample_count": 1}}
        timeout_s = 120.0
    else:
        full_prompt = _build_lyria_generate_prompt(
            prompt,
            duration_seconds=duration_seconds,
            force_instrumental=force_instrumental,
            lyrics=lyrics,
            negative_prompt=clean_neg or None,
            output_format=output_format,
            is_sfx=is_sfx,
            loop=loop,
        )
        req_body = {
            "contents": [{"role": "user", "parts": [{"text": full_prompt}]}],
            "generationConfig": {"responseModalities": ["AUDIO", "TEXT"]},
        }
        timeout_s = 300.0 if ("lyria-4" in bare.lower() or "pro" in bare.lower() or "3.5" in bare.lower()) else 120.0

    owns_client = client is None
    http_client = client or httpx.AsyncClient(
        timeout=httpx.Timeout(timeout_s, connect=15.0, pool=15.0),
        follow_redirects=False,
    )
    last_resp: httpx.Response | None = None
    chosen_label = targets[0][2]
    try:
        for idx, (url, headers, label) in enumerate(targets):
            chosen_label = label
            try:
                resp = await http_client.post(url, headers=headers, json=req_body)
            except httpx.TimeoutException:
                if idx + 1 < len(targets):
                    continue
                raise ProviderError("La génération musicale Google Vertex AI a dépassé le délai autorisé.") from None
            except httpx.HTTPError:
                if idx + 1 < len(targets):
                    continue
                raise ProviderError("Impossible de joindre Google Cloud Vertex AI pour l'audio.") from None

            last_resp = resp
            if resp.status_code == 404 and idx + 1 < len(targets):
                _logger.info("%s HTTP 404 sur %s ; repli vers cible suivante", label, url.rsplit("/", 1)[-1])
                continue
            break
    finally:
        if owns_client:
            await http_client.aclose()

    assert last_resp is not None
    check_response(last_resp, chosen_label)
    payload = json_body(last_resp, chosen_label)

    metadata: dict[str, Any] = {
        "provider": "google_vertex",
        "model_bare": bare,
    }
    if clean_neg:
        metadata["negative_prompt"] = clean_neg
    if seed is not None and predict_mode:
        metadata["seed"] = int(seed)
    if is_sfx:
        metadata["sfx_mode"] = "ambient_soundscape"
    if lyrics and lyrics.strip() and not force_instrumental and not predict_mode:
        metadata["lyrics"] = lyrics.strip()[:3500]

    if predict_mode:
        preds = payload.get("predictions")
        if not isinstance(preds, list) or not preds or not isinstance(preds[0], dict):
            raise ProviderError("Google Lyria 2 n'a renvoyé aucune prédiction audio.")
        raw_b64 = preds[0].get("audioContent") or preds[0].get("bytesBase64Encoded") or ""
        declared_mime = str(preds[0].get("mimeType") or "audio/wav")
        audio_bytes, final_mime = _decode_base64_audio(str(raw_b64), declared_mime)
        return audio_bytes, final_mime, metadata

    audio_bytes, final_mime, generated_lyrics = _extract_lyria_generate_content_result(payload)
    if generated_lyrics:
        metadata["generated_lyrics"] = generated_lyrics
    return audio_bytes, final_mime, metadata


async def generate_vertex_sound_effect(
    settings: Any,
    prompt: str,
    *,
    model_id: str = "google/lyria-3-clip-preview",
    duration_seconds: float | None = None,
    negative_prompt: str | None = None,
    seed: int | None = None,
    output_format: str = "mp3_48000_192",
    loop: bool = False,
    client: httpx.AsyncClient | None = None,
) -> tuple[bytes, str, dict[str, Any]]:
    """Génère une ambiance ou texture sonore non musicale via Google Lyria sur Vertex AI."""
    return await generate_vertex_music(
        settings,
        prompt,
        model_id=model_id,
        duration_seconds=duration_seconds,
        force_instrumental=True,
        negative_prompt=negative_prompt,
        seed=seed,
        output_format=output_format,
        is_sfx=True,
        loop=loop,
        client=client,
    )


def _prepare_voice_script_preserving_tags(text: str) -> str:
    """Nettoie Markdown/URLs tout en préservant les balises expressives `[rire]` et préfixes `Speaker:`."""
    placeholders: dict[str, str] = {}

    def _hold(match: re.Match[str]) -> str:
        token = f"TAGHOLDERVOICE{len(placeholders)}X"
        placeholders[token] = match.group(0)
        return token

    protected = _EXPRESSIVE_TAG_RE.sub(_hold, text or "")
    cleaned = prepare_text_for_speech(protected, max_chars=8000)
    for token, original in placeholders.items():
        cleaned = cleaned.replace(token, original)
    return cleaned.strip()


def _parse_dialogue_turns(script: str) -> tuple[str, str, list[tuple[str, str]]]:
    """Extrait deux intervenants et leurs répliques depuis un script dialogue."""
    turns: list[tuple[str, str]] = []
    speakers: list[str] = []

    for raw_line in (script or "").splitlines():
        line = raw_line.strip()
        if not line:
            continue
        m = _SPEAKER_LINE_RE.match(line)
        if m:
            sp = m.group(1).strip()
            utterance = m.group(2).strip()
            if sp and utterance:
                if sp not in speakers:
                    if len(speakers) < 2:
                        speakers.append(sp)
                    else:
                        sp = speakers[len(turns) % 2]
                turns.append((sp, utterance))
                continue
        if turns:
            prev_sp, prev_utt = turns[-1]
            turns[-1] = (prev_sp, f"{prev_utt} {line}".strip())
        else:
            sp = "Voix1"
            if sp not in speakers:
                speakers.append(sp)
            turns.append((sp, line))

    if len(speakers) < 2:
        # Si l'utilisateur n'a pas mis de préfixes "A:" / "B:", alterner les phrases/lignes
        raw_lines = [ln.strip() for ln in (script or "").splitlines() if ln.strip()]
        if len(raw_lines) >= 2 and not any(_SPEAKER_LINE_RE.match(ln) for ln in raw_lines):
            speaker_a, speaker_b = "Voix1", "Voix2"
            turns = [((speaker_a if i % 2 == 0 else speaker_b), ln) for i, ln in enumerate(raw_lines)]
            return speaker_a, speaker_b, turns
        speaker_a = speakers[0] if speakers else "Voix1"
        speaker_b = "Voix2" if speaker_a != "Voix2" else "Voix1"
        return speaker_a, speaker_b, turns

    return speakers[0], speakers[1], turns


async def _build_voice_targets(settings: Any, bare_model: str) -> list[tuple[str, dict[str, str], str]]:
    mode = resolve_google_cloud_mode(settings)
    google_key = _usable_api_key(getattr(settings, "google_api_key", None)) or _usable_api_key(
        getattr(settings, "gemini_api_key", None)
    )
    configured_loc = str(getattr(settings, "google_cloud_location", "global") or "global").strip().lower() or "global"
    is_38 = "3.8" in bare_model or "3.1" in bare_model

    ordered: list[tuple[str, str]] = []
    if is_38:
        ordered.append((bare_model, "v1beta1"))
        if not bare_model.endswith("-preview"):
            ordered.append((f"{bare_model}-preview", "v1beta1"))
        ordered.append((bare_model, "v1"))
    else:
        ga_model = bare_model.replace("-preview-tts", "-tts") if bare_model.endswith("-preview-tts") else bare_model
        preview_model = (
            bare_model
            if bare_model.endswith("-preview-tts")
            else (bare_model.replace("-tts", "-preview-tts") if bare_model.endswith("-tts") else "")
        )
        ordered.append((ga_model, "v1"))
        if preview_model and preview_model != ga_model:
            ordered.append((preview_model, "v1beta1"))

    targets: list[tuple[str, dict[str, str], str]] = []
    if mode == "vertex_oauth":
        token, project = await get_google_cloud_access_token(settings)
        headers = {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}
        locs = list(dict.fromkeys(["us-central1", configured_loc, "global"]))
        for cand_m, api_ver in ordered:
            for loc in locs:
                host = vertex_api_host(loc)
                targets.append(
                    (
                        f"{host}/{api_ver}/projects/{project}/locations/{loc}/publishers/google/models/{cand_m}:generateContent",
                        headers,
                        f"Google Cloud (Vertex AI {cand_m})",
                    )
                )
    elif mode == "vertex_api_key":
        vkey = _usable_api_key(getattr(settings, "vertex_api_key", None))
        if vkey:
            headers = {"x-goog-api-key": vkey, "Content-Type": "application/json"}
            for cand_m, api_ver in ordered:
                targets.append(
                    (
                        f"https://aiplatform.googleapis.com/{api_ver}/publishers/google/models/{cand_m}:generateContent",
                        headers,
                        f"Google Cloud (Vertex AI {cand_m})",
                    )
                )

    if google_key:
        headers = {"x-goog-api-key": google_key, "Content-Type": "application/json"}
        seen: set[str] = set()
        for cand_m, _ver in ordered:
            if cand_m in seen:
                continue
            seen.add(cand_m)
            targets.append(
                (
                    f"{_GEMINI_NATIVE_BASE_URL}/models/{cand_m}:generateContent",
                    headers,
                    f"Google Gemini API ({cand_m})",
                )
            )

    if not targets:
        raise ProviderError(
            "La synthèse vocale Google nécessite Google Cloud Vertex AI ou GOOGLE_API_KEY."
        )
    return targets


async def generate_vertex_voice(
    settings: Any,
    text: str,
    *,
    model_id: str = "google/gemini-3.8-flash-tts",
    voice_name: str | None = None,
    voice_name_b: str | None = None,
    speaker_mode: str = "single",
    tone: str | None = None,
    language_code: str = "fr-FR",
    client: httpx.AsyncClient | None = None,
) -> tuple[bytes, str, dict[str, Any]]:
    """Génère une piste vocale Solo ou Dialogue 2 voix via Gemini 3.8/2.5 TTS ou Chirp 3 HD."""
    from .offline_mode import assert_online_provider

    assert_online_provider(settings, "la synthèse vocale Google")
    if not has_google_audio_access(settings):
        raise ProviderError("La synthèse vocale Google nécessite Google Cloud Vertex AI ou GOOGLE_API_KEY hors mode démo.")
    lang = (language_code or "fr-FR").strip()
    if not _TTS_LOCALE_RE.fullmatch(lang):
        raise ValueError("Code de langue TTS invalide (format attendu : ll-RR, ex. fr-FR).")

    clean_text = _prepare_voice_script_preserving_tags(text)
    if not clean_text:
        raise ValueError("Aucun texte lisible à synthétiser.")

    primary_voice = resolve_voice_name(settings, voice_name)
    secondary_fallback = "Puck" if primary_voice != "Puck" else "Kore"
    secondary_voice = resolve_voice_name(settings, voice_name_b or secondary_fallback)
    eff_mode = "dialogue" if (speaker_mode or "").strip().lower() == "dialogue" else "single"
    bare = normalize_google_model_id(model_id, settings=settings, for_vertex_openapi=False)
    tone_prefix = _build_tone_prefix(tone)

    metadata: dict[str, Any] = {
        "provider": "google_vertex",
        "model_bare": bare,
        "voice_name": primary_voice,
        "speaker_mode": eff_mode,
        "language_code": lang,
    }
    if eff_mode == "dialogue":
        metadata["voice_name_b"] = secondary_voice
    if tone and tone.strip() and tone.strip().lower() != "natural":
        metadata["tone"] = tone.strip()[:160]

    owns_client = client is None
    http_client = client or httpx.AsyncClient(
        timeout=httpx.Timeout(120.0, connect=20.0, pool=20.0),
        follow_redirects=False,
    )
    try:
        if is_chirp3_model(bare):
            mode = resolve_google_cloud_mode(settings)
            if mode != "vertex_oauth":
                raise ProviderError("Google Cloud Chirp 3 HD nécessite Vertex AI OAuth2 (GOOGLE_CLOUD_PROJECT + ADC).")
            token, project = await get_google_cloud_access_token(settings)
            url = "https://texttospeech.googleapis.com/v1/text:synthesize"
            headers = {
                "Authorization": f"Bearer {token}",
                "x-goog-user-project": project,
                "Content-Type": "application/json",
            }
            pcm_parts: list[bytes] = []
            pause_pcm = b"\x00\x00" * int(_DEFAULT_SAMPLE_RATE * 0.22)

            if eff_mode == "dialogue":
                sp_a, _sp_b, turns = _parse_dialogue_turns(clean_text)
                segments = [(primary_voice if sp == sp_a else secondary_voice, utt) for sp, utt in turns]
            else:
                segments = [(primary_voice, chunk) for chunk in split_speech_chunks(clean_text, max_chunk_chars=1600)]

            for idx, (seg_voice, seg_text) in enumerate(segments):
                body = {
                    "input": {"text": seg_text},
                    "voice": {
                        "languageCode": lang,
                        "name": f"{lang}-Chirp3-HD-{seg_voice}",
                    },
                    "audioConfig": {
                        "audioEncoding": "LINEAR16",
                        "sampleRateHertz": _DEFAULT_SAMPLE_RATE,
                    },
                }
                resp = await http_client.post(url, headers=headers, json=body)
                check_response(resp, "Google Cloud Chirp 3 HD")
                data = json_body(resp, "Google Cloud Chirp 3 HD")
                b64 = data.get("audioContent")
                if not isinstance(b64, str) or not b64:
                    raise ProviderError("Google Cloud Chirp 3 HD n'a renvoyé aucun flux audio.")
                raw_audio = base64.b64decode(b64)
                if raw_audio.startswith(b"RIFF"):
                    pcm_parts.append(raw_audio[44:])
                else:
                    pcm_parts.append(raw_audio)
                if eff_mode == "dialogue" and idx + 1 < len(segments):
                    pcm_parts.append(pause_pcm)

            wav_bytes = pcm_to_wav(b"".join(pcm_parts), sample_rate=_DEFAULT_SAMPLE_RATE)
            if len(wav_bytes) > MAX_VERTEX_AUDIO_BYTES:
                raise ProviderError("Le fichier vocal généré dépasse la limite de 60 Mio.")
            return wav_bytes, "audio/wav", metadata

        targets = await _build_voice_targets(settings, bare)
        pcm_segments: list[bytes] = []
        detected_rate = _DEFAULT_SAMPLE_RATE
        active_target: tuple[str, dict[str, str], str] | None = None

        if eff_mode == "dialogue":
            sp_a, sp_b, turns = _parse_dialogue_turns(clean_text)
            formatted_lines = [f"{sp}: {utt}" for sp, utt in turns]
            raw_dialogue = "\n".join(formatted_lines)
            chunks = split_speech_chunks(raw_dialogue, max_chunk_chars=1800)
            speech_cfg_base: dict[str, Any] = {
                "multiSpeakerVoiceConfig": {
                    "speakerVoiceConfigs": [
                        {"speaker": sp_a, "voiceConfig": {"prebuiltVoiceConfig": {"voiceName": primary_voice}}},
                        {"speaker": sp_b, "voiceConfig": {"prebuiltVoiceConfig": {"voiceName": secondary_voice}}},
                    ]
                }
            }
        else:
            chunks = split_speech_chunks(clean_text, max_chunk_chars=1600)
            speech_cfg_base = {
                "languageCode": lang,
                "voiceConfig": {"prebuiltVoiceConfig": {"voiceName": primary_voice}},
            }

        for chunk in chunks:
            prompt_chunk = f"{tone_prefix}{chunk}" if tone_prefix else chunk
            candidates_to_try = [active_target] if active_target is not None else targets
            response: httpx.Response | None = None
            attempt_errors: list[str] = []

            for url, headers, label in candidates_to_try:
                is_v1beta = "/v1beta" in url or "-preview" in url
                speech_cfg = dict(speech_cfg_base)
                if is_v1beta and "languageCode" in speech_cfg:
                    speech_cfg = {k: v for k, v in speech_cfg.items() if k != "languageCode"}
                req_body = {
                    "contents": [{"role": "user", "parts": [{"text": prompt_chunk}]}],
                    "generationConfig": {
                        "responseModalities": ["AUDIO"],
                        "speechConfig": speech_cfg,
                    },
                }
                try:
                    resp = await http_client.post(url, headers=headers, json=req_body)
                except httpx.HTTPError as exc:
                    attempt_errors.append(f"{label} -> {type(exc).__name__}")
                    continue

                if resp.is_success:
                    response = resp
                    active_target = (url, headers, label)
                    break

                detail = _extract_safe_error_detail(resp)
                attempt_errors.append(f"{label} -> HTTP {resp.status_code}" + (f" ({detail})" if detail else ""))

            if response is None:
                raise ProviderError(f"Synthèse vocale Google indisponible ({' | '.join(attempt_errors[:4])}).")

            data = json_body(response, "Google TTS")
            raw_audio, mime = _extract_audio_part(data)
            if mime.lower().startswith("audio/wav") and raw_audio.startswith(b"RIFF"):
                if len(chunks) == 1:
                    if len(raw_audio) > MAX_VERTEX_AUDIO_BYTES:
                        raise ProviderError("Le fichier vocal généré dépasse la limite de 60 Mio.")
                    return raw_audio, "audio/wav", metadata
                pcm_segments.append(raw_audio[44:])
            else:
                detected_rate = _parse_sample_rate(mime)
                pcm_segments.append(raw_audio)

        wav_bytes = pcm_to_wav(b"".join(pcm_segments), sample_rate=detected_rate)
        if len(wav_bytes) > MAX_VERTEX_AUDIO_BYTES:
            raise ProviderError("Le fichier vocal généré dépasse la limite de 60 Mio.")
        return wav_bytes, "audio/wav", metadata
    except httpx.TimeoutException:
        raise ProviderError("La synthèse vocale Google Vertex AI a dépassé le délai autorisé.") from None
    except httpx.HTTPError as exc:
        raise ProviderError(f"Impossible de joindre Google Cloud TTS : {exc}") from None
    finally:
        if owns_client:
            await http_client.aclose()
