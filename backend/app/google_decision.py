"""Adaptateur dédié à Google Gemini Decision 2 (`gemini-decision-2`, Decisions API).

Évalue des questions typées (`noul` oui/non calibré `[0..1]`, `choice` choix discret,
`score` grille ordonnée) en un seul passage à **0 token de sortie** via :
- Vertex AI OAuth (`v1beta1/projects/{project}/locations/global/decisions:create`)
- Gemini API (`https://generativelanguage.googleapis.com/v1beta/decisions`)

Respecte strictement `assert_online_provider` (Mode Hors-Ligne) et ne fuite aucun secret.
"""

from __future__ import annotations

import asyncio
import logging
from typing import Any

import httpx

from .google_cloud import (
    ProviderError,
    _GEMINI_NATIVE_BASE_URL,
    check_response,
    clean_secret,
    get_google_cloud_access_token,
    json_body,
    read_adc_project_hint,
    resolve_effective_adc_file,
    resolve_google_cloud_mode,
)
from .offline_mode import OfflineModeError, assert_online_provider

_logger = logging.getLogger("uvicorn.error")

GEMINI_DECISION_2_MODEL_ID = "google/gemini-decision-2"
GEMINI_DECISION_2_BARE_ID = "gemini-decision-2"


def _resolve_vertex_project(settings: Any) -> str:
    explicit = str(getattr(settings, "google_cloud_project", "") or "").strip()
    if explicit:
        return explicit
    cred_path = str(getattr(settings, "google_application_credentials", "") or "").strip()
    allow_container = bool(getattr(settings, "_watch_env", True))
    adc_file = resolve_effective_adc_file(cred_path, allow_container_default=allow_container)
    return read_adc_project_hint(adc_file) or ""


def build_decision_request(
    settings: Any,
    *,
    input_text: str,
    questions: dict[str, dict[str, Any]],
) -> tuple[str, dict[str, str], dict[str, Any]]:
    """Construit `(url, headers, payload)` pour la Decisions API selon le mode Google Cloud actif."""
    mode = resolve_google_cloud_mode(settings)
    if mode == "vertex_oauth":
        project = _resolve_vertex_project(settings)
        if not project:
            raise ProviderError("Projet Google Cloud introuvable pour Gemini Decision 2 (vertex_oauth).")
        url = f"https://aiplatform.googleapis.com/v1beta1/projects/{project}/locations/global/decisions:create"
        payload = {
            "model": f"projects/{project}/locations/global/models/{GEMINI_DECISION_2_BARE_ID}",
            "input": input_text,
            "questions": questions,
        }
        headers = {"Content-Type": "application/json"}
        return url, headers, payload

    if mode == "gemini_api":
        api_key = clean_secret(getattr(settings, "gemini_api_key", None)) or clean_secret(
            getattr(settings, "google_api_key", None)
        )
        if not api_key:
            raise ProviderError("Clé Gemini API introuvable pour Gemini Decision 2.")
        url = f"{_GEMINI_NATIVE_BASE_URL}/v1beta/decisions"
        payload = {
            "model": GEMINI_DECISION_2_BARE_ID,
            "input": input_text,
            "questions": questions,
        }
        headers = {"Content-Type": "application/json", "x-goog-api-key": api_key}
        return url, headers, payload

    if mode == "vertex_api_key":
        api_key = clean_secret(getattr(settings, "vertex_api_key", None))
        project = _resolve_vertex_project(settings)
        if not api_key:
            raise ProviderError("Clé Vertex API introuvable pour Gemini Decision 2.")
        if project:
            url = f"https://aiplatform.googleapis.com/v1beta1/projects/{project}/locations/global/decisions:create"
            model_ref = f"projects/{project}/locations/global/models/{GEMINI_DECISION_2_BARE_ID}"
        else:
            url = f"{_GEMINI_NATIVE_BASE_URL}/v1beta/decisions"
            model_ref = GEMINI_DECISION_2_BARE_ID
        payload = {
            "model": model_ref,
            "input": input_text,
            "questions": questions,
        }
        headers = {"Content-Type": "application/json", "x-goog-api-key": api_key}
        return url, headers, payload

    raise ProviderError("Google Cloud n'est pas actif pour appeler Gemini Decision 2.")


async def call_gemini_decision_2(
    settings: Any,
    *,
    input_text: str,
    questions: dict[str, dict[str, Any]],
    timeout_seconds: float = 25.0,
) -> dict[str, Any]:
    """Appelle `gemini-decision-2` (Decisions API) et retourne la map `answers` calibrée."""
    assert_online_provider(settings, "l'évaluation Gemini Decision 2")
    mode = resolve_google_cloud_mode(settings)
    url, headers, payload = build_decision_request(settings, input_text=input_text, questions=questions)

    if mode == "vertex_oauth":
        token = await asyncio.to_thread(get_google_cloud_access_token, settings)
        headers["Authorization"] = f"Bearer {token}"

    try:
        async with httpx.AsyncClient(
            timeout=httpx.Timeout(timeout_seconds, connect=8.0),
            follow_redirects=False,
        ) as client:
            resp = await client.post(url, headers=headers, json=payload)
        check_response(resp, "Gemini Decision 2")
        body = json_body(resp, "Gemini Decision 2")
    except OfflineModeError:
        raise
    except httpx.HTTPError as exc:
        raise ProviderError(f"Gemini Decision 2 inaccessible ({type(exc).__name__}).") from None

    answers = body.get("answers")
    if not isinstance(answers, dict) or not answers:
        raise ProviderError("Réponse Gemini Decision 2 invalide : champ `answers` absent.")
    from .ai_usage import record_ai_usage_async

    await record_ai_usage_async(
        settings=settings,
        model=f"google/{GEMINI_DECISION_2_BARE_ID}",
        provider=mode or "vertex_oauth",
        call_kind="decision",
        unit_count=1.0,
        status="ok",
        http_status=resp.status_code,
    )
    return answers
