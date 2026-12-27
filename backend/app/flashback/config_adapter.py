"""Adaptateur de configuration reliant Settings (monClair) aux paramètres du domaine Flashback."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from fastapi import Request

from ..ai_models_config import get_task_model
from ..config import Settings


class FlashbackSettingsAdapter:
    """Vue typée sur `app.config.Settings` exposant les chemins et modèles du Studio Cours."""

    def __init__(self, clair_settings: Settings) -> None:
        self._clair = clair_settings

    @property
    def clair_settings(self) -> Settings:
        return self._clair

    @property
    def demo_mode(self) -> bool:
        return bool(self._clair.demo_mode)

    @property
    def searxng_url(self) -> str:
        return str(getattr(self._clair, "searxng_url", "") or "").strip()

    @property
    def app_data_dir(self) -> Path:
        return self._clair.app_data_dir.resolve()

    @property
    def vault_root_dir(self) -> Path:
        root = self.app_data_dir / "courses_vault"
        root.mkdir(parents=True, exist_ok=True)
        return root

    @property
    def raw_vault_dir(self) -> Path:
        raw_dir = self.vault_root_dir / "raw"
        raw_dir.mkdir(parents=True, exist_ok=True)
        return raw_dir

    @property
    def derived_storage_dir(self) -> Path:
        derived_dir = self.vault_root_dir / "derived"
        derived_dir.mkdir(parents=True, exist_ok=True)
        return derived_dir

    @property
    def max_upload_mb(self) -> int:
        return 60

    @property
    def max_upload_bytes(self) -> int:
        return self.max_upload_mb * 1024 * 1024

    @property
    def worker_max_concurrency(self) -> int:
        return 2

    @property
    def direct_context_max_tokens(self) -> int:
        return 800_000

    @property
    def explicit_cache_min_tokens(self) -> int:
        return 32_768

    @property
    def vertex_cache_ttl_seconds(self) -> int:
        return 3_600

    @property
    def progressive_batch_size(self) -> int:
        return 5

    @property
    def llm_timeout_seconds(self) -> int:
        return int(getattr(self._clair, "llm_timeout_seconds", 480) or 480)

    @property
    def google_cloud_mode(self) -> str:
        return str(getattr(self._clair, "active_google_cloud_mode", "") or getattr(self._clair, "google_cloud_mode", "auto") or "auto")

    @property
    def google_cloud_project(self) -> str:
        return str(getattr(self._clair, "google_cloud_project", "") or "clair-vertex")

    @property
    def google_cloud_location(self) -> str:
        return str(getattr(self._clair, "google_cloud_location", "global") or "global")

    @property
    def ocr_provider(self) -> str:
        return "google"

    @property
    def ocr_model(self) -> str:
        return "mistral-ocr-latest"

    @property
    def stt_provider(self) -> str:
        return "auto"

    @property
    def stt_mistral_model(self) -> str:
        return "voxtral-mini-latest"

    @property
    def stt_google_model(self) -> str:
        return str(getattr(self._clair, "stt_google_model", "") or get_task_model("courses_stt", "gemini-2.5-flash"))

    # Modèles canoniques Vertex AI pilotés à chaud par `ai_models.yaml` (Mode Premium IA+ sur demande)
    @property
    def fast_lite_model(self) -> str:
        return get_task_model("courses_fast", "google/gemini-helium")

    @property
    def standard_flash_model(self) -> str:
        return get_task_model("courses_reasoning", "google/gemini-helium")

    @property
    def reasoning_pro_model(self) -> str:
        return get_task_model("courses_reasoning", "google/gemini-helium")

    @property
    def chat_fast_model(self) -> str:
        return get_task_model("courses_chat", "google/gemini-helium")

    @property
    def chat_triage_model(self) -> str:
        return str(getattr(self._clair, "summary_model", "") or "google/gemini-3.5-flash-lite")

    @property
    def embedding_model(self) -> str:
        return "text-embedding-004"

    @property
    def tts_model(self) -> str:
        return str(
            getattr(self._clair, "tts_model", "")
            or getattr(self._clair, "google_tts_model", "")
            or "gemini-2.5-flash-tts"
        )

    @property
    def tts_default_voice(self) -> str:
        return str(
            getattr(self._clair, "tts_default_voice", "")
            or getattr(self._clair, "google_tts_default_voice", "")
            or "Aoede"
        )

    @property
    def slide_image_model(self) -> str:
        return "google/gemini-nano-banana-3"

    @property
    def ocr_google_model(self) -> str:
        return str(getattr(self._clair, "vision_model", "") or get_task_model("courses_ocr", "google/gemini-3.8-flash"))

    def resolved_model_map(self) -> dict[str, str]:
        raw = str(getattr(self._clair, "google_cloud_model_map", "") or "").strip()
        if not raw:
            return {}
        try:
            parsed: Any = json.loads(raw)
        except json.JSONDecodeError:
            return {}
        if isinstance(parsed, dict):
            return {str(k): str(v) for k, v in parsed.items() if isinstance(k, str) and isinstance(v, str)}
        return {}


def get_fb_settings(request: Request) -> FlashbackSettingsAdapter:
    settings: Settings = request.app.state.settings
    settings.refresh_from_env_file()
    return FlashbackSettingsAdapter(settings)
