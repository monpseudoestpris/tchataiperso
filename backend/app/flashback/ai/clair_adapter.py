"""Adaptateurs IA Flashback branchés sur les transports canoniques de monClair (`google_cloud`, `voice`, `ApiKeyVault`)."""

from __future__ import annotations

import asyncio
import base64
from collections.abc import AsyncIterator, Coroutine, Iterator
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
import hashlib
import io
import json
import logging
import queue
import re
import threading
import wave
from typing import Any, TypeVar

import httpx
from pypdf import PdfReader, PdfWriter
from pypdf.errors import PdfReadError

from ...brain_chunks import _fetch_google_embeddings
from ...google_cloud import (
     check_response,
    clean_secret,
    gemini_native_to_openai_dict,
    generate_google_cloud_image,
    json_body,
    normalize_google_model_id,
    open_chat_stream,
    post_chat_completion,
)
from ...providers import ProviderError
from ...voice import (
    _demo_wav_bytes,
    _extract_audio_part,
    _parse_sample_rate,
    _resolve_google_native_endpoints,
    normalize_audio_mime,
    pcm_to_wav,
    synthesize_speech_google,
)
from ..config_adapter import FlashbackSettingsAdapter
from ..models import CourseMode, utc_now
from .contracts import (
    AiConfigurationError,
    AiProviderError,
    AiQuotaExceededError,
    AiTimeoutError,
    CachedBundleHandle,
    DialogueTurn,
    ExtractedFigure,
    GenerationRequest,
    GenerationResult,
    MediaPart,
    ModelRouteDecision,
    OcrDocumentResult,
    OcrPageResult,
    StreamChunk,
    TranscriptionResult,
    TranscriptSegment,
)

_T = TypeVar("_T")
logger = logging.getLogger("uvicorn.error")
MISTRAL_API_BASE = "https://api.mistral.ai/v1"
_MAX_MEM_CONTEXT_CACHES = 64
_PDF_OCR_BATCH_PAGES = 8


def _run_coro_sync(coro: Coroutine[Any, Any, _T]) -> _T:
    """Exécute proprement une coroutine monClair depuis un worker synchrone ou un thread FastAPI."""
    try:
        asyncio.get_running_loop()
    except RuntimeError:
        return asyncio.run(coro)
    with ThreadPoolExecutor(max_workers=1) as pool:
        future = pool.submit(asyncio.run, coro)
        return future.result()


def _translate_clair_error(exc: Exception, *, provider: str, operation: str) -> AiProviderError:
    from app.offline_mode import OfflineModeError

    if isinstance(exc, OfflineModeError):
        raise exc
    if isinstance(exc, AiProviderError):
        return exc
    if isinstance(exc, httpx.TimeoutException):
        return AiTimeoutError(
            f"Délai dépassé sur '{operation}'.",
            provider=provider,
            operation=operation,
        )
    msg = str(exc)
    low = msg.lower()
    if "429" in low or "quota" in low or "rate limit" in low:
        return AiQuotaExceededError(
            msg,
            provider=provider,
            operation=operation,
            status_code=429,
        )
    if "aucune clé" in low or "configurez google_cloud" in low or "manquante" in low:
        return AiConfigurationError(msg, provider=provider, operation=operation)
    return AiProviderError(msg, provider=provider, operation=operation)


def build_figure_description_prompt(*, page_context: str = "", native_language: str = "fr") -> str:
    context_excerpt = page_context.strip()[:1200]
    prompt = (
        f"Analyse cette image extraite d'un cours en {native_language} avec une extrême précision "
        "afin qu'un élève comprenne 100 % du schéma.\n"
        "Réponds EXCLUSIVEMENT selon ce format Markdown en 2 blocs courts et denses :\n"
        "**Observation visuelle :** Décris méthodiquement chaque élément visible : points nommés, "
        "vecteurs et sens des flèches, segments, codages, axes et graduations, courbes, légendes, "
        "couleurs significatives, valeurs numériques et formules (en LaTeX `$...$`).\n"
        "**Intérêt pédagogique :** Explique précisément quelle notion, définition, propriété ou méthode "
        "du cours cette figure illustre, ce qu'elle permet de visualiser pour mieux retenir, "
        "et quel piège classique elle aide à éviter.\n"
        "Règles strictes : zéro phrase d'introduction, zéro invention hors de l'image, LaTeX obligatoire "
        "pour toute notation mathématique ou scientifique."
    )
    if context_excerpt:
        prompt += f"\n\nContexte textuel de la page autour du schéma :\n{context_excerpt}"
    return prompt


def clean_figure_description_text(raw: str) -> str:
    lines = [" ".join(line.split()) for line in (raw or "").splitlines()]
    non_empty = [line for line in lines if line]
    return "\n".join(non_empty)[:1800]


def _ensure_google_prefix(model_id: str) -> str:
    cleaned = (model_id or "").strip()
    if not cleaned:
        return "google/gemini-3.8-flash"
    if "/" in cleaned:
        return cleaned
    return f"google/{cleaned}"


class _BundleMemoryCache:
    """Cache mémoire borné associant `cache_name` au bundle de cours complet pour `ClairAiAdapter`."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._items: dict[str, tuple[str, str, datetime]] = {}

    def put(
        self,
        cache_name: str,
        *,
        system_instruction: str,
        bundle_markdown: str,
        expires_at: datetime,
    ) -> None:
        with self._lock:
            now_ts = utc_now()
            expired = [k for k, (_, _, exp) in self._items.items() if exp <= now_ts]
            for k in expired:
                self._items.pop(k, None)
            while len(self._items) >= _MAX_MEM_CONTEXT_CACHES:
                oldest_key = next(iter(self._items))
                self._items.pop(oldest_key, None)
            self._items[cache_name] = (system_instruction, bundle_markdown, expires_at)

    def get(self, cache_name: str | None) -> tuple[str, str] | None:
        if not cache_name:
            return None
        with self._lock:
            entry = self._items.get(cache_name)
            if entry is None:
                return None
            sys_inst, bundle_md, exp = entry
            if exp <= utc_now():
                self._items.pop(cache_name, None)
                return None
            return (sys_inst, bundle_md)


_GLOBAL_BUNDLE_CACHE = _BundleMemoryCache()

_DEFAULT_CACHE_SYSTEM_INSTRUCTION = (
    "Tu es un professeur rigoureux ancré exclusivement sur le dossier de cours ci-joint. "
    "Cite systématiquement les ancres exactes [CODE] du registre."
)


def seed_bundle_memory_cache(
    cache_name: str,
    *,
    bundle_markdown: str,
    expires_at: datetime,
    system_instruction: str = _DEFAULT_CACHE_SYSTEM_INSTRUCTION,
) -> None:
    """Réhydrate le cache mémoire depuis PostgreSQL après un redémarrage de conteneur."""
    if not cache_name or not bundle_markdown:
        return
    if _GLOBAL_BUNDLE_CACHE.get(cache_name) is None:
        _GLOBAL_BUNDLE_CACHE.put(
            cache_name,
            system_instruction=system_instruction,
            bundle_markdown=bundle_markdown,
            expires_at=expires_at,
        )


_SLIDE_IMAGE_RETRY_DELAYS: tuple[float, ...] = (5.0, 12.0, 25.0, 45.0)
_THINK_BLOCK_RE = re.compile(
    r"<(?:think|internal_validation)\b[^>]*>[\s\S]*?(?:</(?:think|internal_validation)>|$)",
    re.IGNORECASE,
)
_STRAY_THINK_CLOSE_RE = re.compile(r"</(?:think|internal_validation)>", re.IGNORECASE)


def strip_thinking_tags(text: str) -> str:
    """Purge tout bloc `<think>...</think>` ou `<internal_validation>...</internal_validation>`."""
    if not text or ("<" not in text):
        return text
    cleaned = _THINK_BLOCK_RE.sub("", text)
    cleaned = _STRAY_THINK_CLOSE_RE.sub("", cleaned)
    return cleaned.strip()


def _is_retryable_image_error(exc: Exception) -> bool:
    if isinstance(exc, httpx.TimeoutException):
        return True
    msg = str(exc).lower()
    return any(
        tok in msg
        for tok in ("429", "502", "503", "504", "quota", "limite", "temporairement", "délai")
    )


def _vertex_fallback_models(primary_model: str) -> list[str]:
    norm = _ensure_google_prefix(primary_model)
    low = norm.lower()
    if "3.8-flash" in low:
        # gemini-3.8-flash subit des blocages de lecture sur Vertex AI OpenAPI ; bascule immédiate sur Neon
        norm = "google/gemini-4-neon"
        low = norm.lower()
    chain = [norm]
    if "helium" in low or "hydrogen" in low:
        candidates = ["google/gemini-4-neon", "google/gemini-3.5-flash-lite"]
    elif "argon" in low:
        candidates = [
            "google/gemini-4-neon",
            "google/gemini-4-carbon",
            "google/gemini-3.5-flash-lite",
        ]
    elif "neon" in low:
        candidates = ["google/gemini-4-carbon", "google/gemini-3.5-flash-lite"]
    elif "carbon" in low:
        candidates = ["google/gemini-4-neon", "google/gemini-3.5-flash-lite"]
    else:
        candidates = ["google/gemini-4-neon", "google/gemini-3.5-flash-lite"]
    for cand in candidates:
        if cand not in chain:
            chain.append(cand)
    return chain


def _compute_attempt_http_timeout(
    *,
    requested_timeout_s: float,
    max_output_tokens: int,
    has_media: bool,
    has_next_candidate: bool,
    is_stream: bool = False,
) -> httpx.Timeout:
    """Borne le délai par tentative afin qu'un backend Vertex AI figé bascule vite sur le modèle de repli."""
    if has_media:
        read_s = requested_timeout_s
    elif is_stream:
        # En streaming SSE, `read` borne uniquement l'attente avant le 1er chunk ou entre deux chunks
        read_s = min(requested_timeout_s, 18.0 if has_next_candidate else 60.0)
    elif has_next_candidate:
        if max_output_tokens <= 4_096:
            ceiling = 18.0
        elif max_output_tokens <= 12_288:
            ceiling = 30.0
        elif max_output_tokens >= 20_000:
            ceiling = 75.0
        else:
            ceiling = 45.0
        read_s = min(requested_timeout_s, ceiling)
    else:
        read_s = min(requested_timeout_s, 75.0)
    return httpx.Timeout(read_s, connect=10.0, write=30.0, pool=10.0)


class ClairAiAdapter:
    """Adaptateur unifié implémentant le contrat `VertexGenAiAdapter` via l'infrastructure de monClair."""

    def __init__(
        self,
        settings: FlashbackSettingsAdapter,
        *,
        sdk_client: Any | None = None,
    ) -> None:
        self._settings = settings
        self._sdk_client = sdk_client

    def _build_openai_payload(
        self,
        req: GenerationRequest,
        route: ModelRouteDecision,
        *,
        stream: bool = False,
        model_override: str | None = None,
    ) -> dict[str, Any]:
        model_id = _ensure_google_prefix(model_override or route.model_id)
        messages: list[dict[str, Any]] = []
        cached_pair = _GLOBAL_BUNDLE_CACHE.get(req.cached_content_name)

        sys_parts: list[str] = []
        if cached_pair is not None and cached_pair[0].strip():
            sys_parts.append(cached_pair[0].strip())
        if req.system_instruction.strip() and req.system_instruction.strip() not in sys_parts:
            sys_parts.append(req.system_instruction.strip())
        if sys_parts:
            messages.append({"role": "system", "content": "\n\n".join(sys_parts)})

        if cached_pair is not None and cached_pair[1].strip():
            messages.append(
                {
                    "role": "user",
                    "content": f"CONTEXTE DE COURS DU THÈME :\n\n{cached_pair[1]}",
                }
            )

        user_content: list[dict[str, Any]] = []
        for media in req.media_parts:
            b64_data = base64.b64encode(media.data).decode("ascii")
            mime = media.mime_type or "application/octet-stream"
            user_content.append(
                {
                    "type": "image_url",
                    "image_url": {"url": f"data:{mime};base64,{b64_data}"},
                }
            )
            if media.caption.strip():
                user_content.append({"type": "text", "text": media.caption.strip()})
        user_content.append({"type": "text", "text": req.prompt})

        messages.append(
            {
                "role": "user",
                "content": req.prompt if len(user_content) == 1 else user_content,
            }
        )

        payload: dict[str, Any] = {
            "model": model_id,
            "messages": messages,
            "temperature": route.temperature,
            "max_tokens": route.max_output_tokens,
            "stream": stream,
        }
        model_low = model_id.lower()
        if route.thinking_budget > 0:
            if route.thinking_budget <= 4096:
                payload["reasoning_effort"] = "low"
            elif route.thinking_budget <= 8192:
                payload["reasoning_effort"] = "medium"
            else:
                payload["reasoning_effort"] = "high"
        elif "gemini-3" in model_low or "gemini-4" in model_low or "gemini-helium" in model_low:
            # Sur Vertex AI, omettre thinkingConfig laisse Gemini 3/4 en réflexion HIGH par défaut,
            # ce qui peut consommer tout maxOutputTokens dans les thoughts et renvoyer un contenu vide.
            payload["reasoning_effort"] = "low"
        elif "gemini-2.5" in model_low and "pro" not in model_low:
            payload["reasoning_effort"] = "none"
        if req.response_mime_type == "application/json":
            payload["response_format"] = {"type": "json_object"}
        return payload

    def generate_text(
        self,
        req: GenerationRequest,
        route: ModelRouteDecision,
    ) -> GenerationResult:
        if self._settings.demo_mode and self._sdk_client is None:
            return GenerationResult(
                text=f"[DEMO:{route.model_id}] {req.prompt[:160]}",
                model_id=route.model_id,
                input_tokens=max(1, len(req.prompt) // 4),
                output_tokens=32,
            )

        timeout_s = float(req.timeout_seconds or self._settings.llm_timeout_seconds)
        model_candidates = _vertex_fallback_models(route.model_id)

        async def _call() -> GenerationResult:
            last_result: GenerationResult | None = None
            for idx, cand_model in enumerate(model_candidates):
                has_next = idx + 1 < len(model_candidates)
                cand_payload = self._build_openai_payload(
                    req, route, stream=False, model_override=cand_model
                )
                if idx > 0 and int(cand_payload.get("max_tokens") or 0) < 4096:
                    cand_payload["max_tokens"] = 4096
                attempt_timeout = _compute_attempt_http_timeout(
                    requested_timeout_s=timeout_s,
                    max_output_tokens=int(cand_payload.get("max_tokens") or route.max_output_tokens),
                    has_media=bool(req.media_parts),
                    has_next_candidate=has_next,
                    is_stream=False,
                )
                try:
                    resp = await post_chat_completion(
                        self._settings.clair_settings,
                        cand_payload,
                        timeout=attempt_timeout,
                        provider_label="Vertex AI (Studio Cours)",
                    )
                    if resp.status_code in {429, 502, 503, 504} and has_next:
                        continue
                    check_response(resp, "Vertex AI (Studio Cours)")
                except (ProviderError, httpx.HTTPError) as exc:
                    msg_low = str(exc).lower()
                    retryable = isinstance(exc, httpx.TimeoutException) or any(
                        tok in msg_low for tok in ("429", "502", "503", "504", "quota", "limite")
                    )
                    if retryable and has_next:
                        continue
                    raise

                raw_json = json_body(resp, "Vertex AI (Studio Cours)")
                if "candidates" in raw_json and "choices" not in raw_json:
                    bare = normalize_google_model_id(
                        cand_payload["model"], settings=self._settings.clair_settings
                    )
                    data = gemini_native_to_openai_dict(raw_json, bare)
                else:
                    data = raw_json
                choices = data.get("choices") or []
                text = ""
                if choices and isinstance(choices[0], dict):
                    msg_obj = choices[0].get("message") or {}
                    raw_content = msg_obj.get("content")
                    if isinstance(raw_content, str):
                        text = raw_content
                    elif isinstance(raw_content, list):
                        text = "".join(
                            str(p.get("text") or "")
                            for p in raw_content
                            if isinstance(p, dict)
                        )
                usage = data.get("usage") or {}
                cleaned_text = strip_thinking_tags(text)
                last_result = GenerationResult(
                    text=cleaned_text,
                    model_id=cand_model,
                    input_tokens=int(usage.get("prompt_tokens") or 0),
                    output_tokens=int(usage.get("completion_tokens") or 0),
                )
                if cleaned_text.strip() or not has_next:
                    return last_result

            assert last_result is not None
            return last_result

        try:
            return _run_coro_sync(_call())
        except (ProviderError, httpx.HTTPError, ValueError) as exc:
            raise _translate_clair_error(
                exc, provider="vertex_ai", operation="generate_text"
            ) from exc

    def stream_text(
        self,
        req: GenerationRequest,
        route: ModelRouteDecision,
    ) -> Iterator[StreamChunk]:
        if self._settings.demo_mode and self._sdk_client is None:
            yield StreamChunk(delta_text=f"[DEMO:{route.model_id}] ", is_final=False)
            yield StreamChunk(delta_text=req.prompt[:120], is_final=True)
            return

        timeout_s = float(req.timeout_seconds or self._settings.llm_timeout_seconds)
        out_q: queue.Queue[StreamChunk | BaseException | None] = queue.Queue()

        async def _produce() -> None:
            model_candidates = _vertex_fallback_models(route.model_id)
            last_exc: BaseException | None = None
            for idx, cand_model in enumerate(model_candidates):
                has_next = idx + 1 < len(model_candidates)
                cand_payload = self._build_openai_payload(
                    req, route, stream=True, model_override=cand_model
                )
                attempt_timeout = _compute_attempt_http_timeout(
                    requested_timeout_s=timeout_s,
                    max_output_tokens=int(cand_payload.get("max_tokens") or route.max_output_tokens),
                    has_media=bool(req.media_parts),
                    has_next_candidate=has_next,
                    is_stream=True,
                )
                emitted = False
                try:
                    async with open_chat_stream(
                        self._settings.clair_settings,
                        cand_payload,
                        timeout=attempt_timeout,
                        provider_label="Vertex AI (Studio Cours)",
                        raise_on_error=True,
                    ) as (_resp, sse_iter, _label):
                        emitted = await _drain_sse_iter(sse_iter, out_q)
                    if emitted or not has_next:
                        return
                except (ProviderError, httpx.HTTPError) as exc:
                    last_exc = exc
                    msg_low = str(exc).lower()
                    retryable = isinstance(exc, httpx.TimeoutException) or any(
                        tok in msg_low for tok in ("429", "502", "503", "504", "quota", "limite")
                    )
                    if not emitted and retryable and has_next:
                        continue
                    raise
            if last_exc is not None:
                raise last_exc

        async def _drain_sse_iter(
            sse_iter: AsyncIterator[str],
            target_q: queue.Queue[StreamChunk | BaseException | None],
        ) -> bool:
            emitted_any = False
            in_hidden_tag: str | None = None
            pending_buf = ""
            open_tags = ("<think>", "<internal_validation>")
            close_map = {"<think>": "</think>", "<internal_validation>": "</internal_validation>"}
            max_open_len = max(len(t) for t in open_tags)

            async for raw_data in sse_iter:
                trimmed = (raw_data or "").strip()
                if not trimmed or trimmed == "[DONE]":
                    continue
                try:
                    chunk_obj = json.loads(trimmed)
                except json.JSONDecodeError:
                    continue
                choices = chunk_obj.get("choices") or []
                if not choices or not isinstance(choices[0], dict):
                    continue
                delta = choices[0].get("delta") or {}
                piece = delta.get("content")
                if not isinstance(piece, str) or not piece:
                    continue
                pending_buf += piece
                while pending_buf:
                    if in_hidden_tag is not None:
                        close_tok = close_map[in_hidden_tag]
                        low_buf = pending_buf.lower()
                        end_idx = low_buf.find(close_tok)
                        if end_idx != -1:
                            pending_buf = pending_buf[end_idx + len(close_tok) :]
                            in_hidden_tag = None
                            continue
                        if len(pending_buf) > len(close_tok):
                            pending_buf = pending_buf[-len(close_tok) :]
                        break
                    low_buf = pending_buf.lower()
                    found_pos = -1
                    found_tag = ""
                    for tag in open_tags:
                        pos = low_buf.find(tag)
                        if pos != -1 and (found_pos == -1 or pos < found_pos):
                            found_pos = pos
                            found_tag = tag
                    if found_pos != -1:
                        before = pending_buf[:found_pos]
                        if before:
                            emitted_any = True
                            target_q.put(StreamChunk(delta_text=before, is_final=False))
                        pending_buf = pending_buf[found_pos + len(found_tag) :]
                        in_hidden_tag = found_tag
                        continue
                    # Garde un petit suffixe si un `<` pourrait amorcer `<think>`
                    last_lt = pending_buf.rfind("<")
                    if last_lt != -1 and len(pending_buf) - last_lt < max_open_len:
                        safe_part = pending_buf[:last_lt]
                        pending_buf = pending_buf[last_lt:]
                    else:
                        safe_part = pending_buf
                        pending_buf = ""
                    if safe_part:
                        emitted_any = True
                        target_q.put(StreamChunk(delta_text=safe_part, is_final=False))
                    break
            if pending_buf and in_hidden_tag is None:
                cleaned_tail = strip_thinking_tags(pending_buf)
                if cleaned_tail:
                    emitted_any = True
                    target_q.put(StreamChunk(delta_text=cleaned_tail, is_final=False))
            return emitted_any

        def _worker() -> None:
            try:
                asyncio.run(_produce())
                out_q.put(StreamChunk(delta_text="", is_final=True))
            except BaseException as exc:
                out_q.put(exc)
            finally:
                out_q.put(None)

        thread = threading.Thread(target=_worker, daemon=True)
        thread.start()

        while True:
            item = out_q.get()
            if item is None:
                break
            if isinstance(item, BaseException):
                if isinstance(item, Exception):
                    raise _translate_clair_error(
                        item, provider="vertex_ai", operation="stream_text"
                    ) from item
                raise item
            yield item

    def _split_pdf_into_batches(self, file_bytes: bytes) -> list[tuple[int, bytes]]:
        """Découpe un PDF en sous-PDFs de 8 pages pour éviter toute troncature OCR."""
        try:
            reader = PdfReader(io.BytesIO(file_bytes))
            total = len(reader.pages)
        except (PdfReadError, OSError, ValueError) as exc:
            logger.warning("flashback.clair_adapter.split_pdf_fallback err=%s", exc)
            return [(1, file_bytes)]
        if total <= _PDF_OCR_BATCH_PAGES:
            return [(1, file_bytes)]
        batches: list[tuple[int, bytes]] = []
        for start in range(0, total, _PDF_OCR_BATCH_PAGES):
            writer = PdfWriter()
            for page_idx in range(start, min(total, start + _PDF_OCR_BATCH_PAGES)):
                writer.add_page(reader.pages[page_idx])
            buf = io.BytesIO()
            writer.write(buf)
            batches.append((start + 1, buf.getvalue()))
        return batches

    def extract_document_ocr(
        self,
        *,
        file_bytes: bytes,
        mime_type: str,
        filename: str = "document.pdf",
    ) -> OcrDocumentResult:
        raw_model = self._settings.ocr_google_model
        resolved_model = _ensure_google_prefix(
            self._settings.resolved_model_map().get(raw_model, raw_model)
        )
        if self._settings.demo_mode and self._sdk_client is None:
            return OcrDocumentResult(
                pages=(
                    OcrPageResult(
                        page_number=1,
                        markdown=f"# Aperçu OCR Google Démo ({filename})\n\nContenu extrait sans perte.",
                    ),
                ),
                provider_model=resolved_model,
            )

        ocr_prompt = (
            "Transcris 100 % du contenu de ce document en Markdown propre et structuré, SANS rien résumer "
            "ni omettre. Règles strictes :\n"
            "- Conserve intégralement les titres, listes, définitions, dates, tableaux (en Markdown) et "
            "expressions bilingues.\n"
            "- Transcris toutes les formules mathématiques/scientifiques en LaTeX ($...$ ou $$...$$).\n"
            "- Pour CHAQUE schéma, figure géométrique, graphe, courbe ou tableau illustré, insère :\n"
            "  > **[Description du schéma]**\n"
            "  > **Observation visuelle :** description exhaustive des éléments et formules en LaTeX.\n"
            "  > **Intérêt pédagogique :** notion illustrée et piège évité.\n"
            "- Pour un document multi-pages, sépare chaque page par une ligne exacte : === PAGE N ===\n"
            "- Réponds uniquement avec le Markdown extrait."
        )
        route = ModelRouteDecision(
            model_id=resolved_model,
            thinking_budget=0,
            temperature=0.0,
            max_output_tokens=16_384,
            use_explicit_context_cache=False,
            rationale="google_multimodal_ocr",
        )

        is_pdf = (mime_type or "").lower() == "application/pdf" or filename.lower().endswith(".pdf")
        sub_batches = self._split_pdf_into_batches(file_bytes) if is_pdf else [(1, file_bytes)]
        all_pages: list[OcrPageResult] = []

        for start_page, batch_bytes in sub_batches:
            res = self.generate_text(
                GenerationRequest(
                    prompt=ocr_prompt,
                    media_parts=(MediaPart(mime_type=mime_type or "application/pdf", data=batch_bytes),),
                ),
                route,
            )
            raw_md = (res.text or "").strip()
            if not raw_md:
                raw_md = f"# {filename}\n\n(Aucun texte lisible détecté sur cette tranche.)"
            page_chunks = re.split(r"(?m)^\s*===\s*PAGE\s+\d+\s*===\s*$", raw_md)
            cleaned_chunks = [c.strip() for c in page_chunks if c.strip()] or [raw_md]
            for local_offset, chunk in enumerate(cleaned_chunks):
                all_pages.append(
                    OcrPageResult(page_number=start_page + local_offset, markdown=chunk)
                )

        return OcrDocumentResult(pages=tuple(all_pages), provider_model=resolved_model)

    def transcribe_audio(
        self,
        *,
        audio_bytes: bytes,
        mime_type: str = "audio/mpeg",
        filename: str = "audio.mp3",
        course_mode: CourseMode = CourseMode.STANDARD,
        native_language: str = "fr",
        target_language: str | None = None,
    ) -> TranscriptionResult:
        normalized_mime = normalize_audio_mime(mime_type, filename) or "audio/mpeg"
        resolved_model = _ensure_google_prefix(self._settings.standard_flash_model)

        if self._settings.demo_mode and self._sdk_client is None:
            demo_text = (
                f"Transcription démo de {filename}. Introduction du cours et définitions principales. "
                "Développement des concepts clés avec exemple d'application."
            )
            return TranscriptionResult(
                full_text=demo_text,
                segments=(
                    TranscriptSegment(
                        start_seconds=0.0,
                        end_seconds=15.0,
                        text=f"Introduction du cours audio ({filename}) : définitions et contexte.",
                    ),
                    TranscriptSegment(
                        start_seconds=15.0,
                        end_seconds=35.0,
                        text="Développement détaillé des notions fondamentales et cas pratique.",
                    ),
                ),
                provider_model=resolved_model,
            )

        bilingual_rule = (
            f"IMPORTANT : cours de langue ({native_language} -> {target_language}). "
            "Préserve strictement le code-switching bilingue tel que prononcé sans jamais "
            "traduire les phrases cibles vers la langue maternelle.\n"
            if course_mode == CourseMode.LANGUAGE and target_language
            else f"Langue principale attendue : {native_language}.\n"
        )
        prompt = (
            "Transcris intégralement et fidèlement cet enregistrement audio, sans résumer ni omettre "
            "aucun exemple, chiffre, date ou définition. Nettoie uniquement les hésitations parasites.\n"
            f"{bilingual_rule}"
            "Découpe la transcription en segments chronologiques réguliers (~20 à 40 secondes) et réponds "
            "EXCLUSIVEMENT en JSON valide de la forme :\n"
            '{"full_text": "...", "segments": [{"start_seconds": 0, "end_seconds": 25, "text": "..."}]}'
        )
        route = ModelRouteDecision(
            model_id=resolved_model,
            thinking_budget=0,
            temperature=0.0,
            max_output_tokens=16_384,
            use_explicit_context_cache=False,
            rationale="google_multimodal_stt",
        )
        res = self.generate_text(
            GenerationRequest(
                prompt=prompt,
                media_parts=(MediaPart(mime_type=normalized_mime, data=audio_bytes),),
                response_mime_type="application/json",
            ),
            route,
        )
        raw_txt = (res.text or "").strip()
        parsed_segments: list[TranscriptSegment] = []
        full_text = raw_txt
        try:
            payload = json.loads(raw_txt)
            if isinstance(payload, dict):
                raw_full = str(payload.get("full_text") or "").strip()
                raw_segs = payload.get("segments")
                if isinstance(raw_segs, list):
                    for item in raw_segs:
                        if not isinstance(item, dict):
                            continue
                        seg_text = str(item.get("text") or "").strip()
                        if not seg_text:
                            continue
                        try:
                            s_sec = max(0.0, float(item.get("start_seconds") or 0.0))
                            e_sec = max(s_sec, float(item.get("end_seconds") or s_sec))
                        except (TypeError, ValueError):
                            s_sec, e_sec = 0.0, 0.0
                        parsed_segments.append(
                            TranscriptSegment(start_seconds=s_sec, end_seconds=e_sec, text=seg_text)
                        )
                if raw_full:
                    full_text = raw_full
                elif parsed_segments:
                    full_text = "\n\n".join(seg.text for seg in parsed_segments)
        except (ValueError, json.JSONDecodeError):
            full_text = raw_txt

        if not full_text.strip():
            full_text = f"(Audio {filename} transcrit sans parole intelligible détectée.)"
        if not parsed_segments:
            parsed_segments = [TranscriptSegment(start_seconds=0.0, end_seconds=0.0, text=full_text)]

        return TranscriptionResult(
            full_text=full_text,
            segments=tuple(parsed_segments),
            provider_model=resolved_model,
        )

    def describe_figure(
        self,
        *,
        image_bytes: bytes,
        mime_type: str,
        page_context: str = "",
        native_language: str = "fr",
    ) -> str:
        if self._settings.demo_mode and self._sdk_client is None:
            return (
                "**Observation visuelle :** Schéma pédagogique détaillant les éléments clés de la page.\n"
                "**Intérêt pédagogique :** Permet de visualiser concrètement la notion définie dans le cours."
            )
        prompt = build_figure_description_prompt(
            page_context=page_context,
            native_language=native_language,
        )
        route = ModelRouteDecision(
            model_id=_ensure_google_prefix(self._settings.ocr_google_model),
            thinking_budget=0,
            temperature=0.1,
            max_output_tokens=2_048,
            use_explicit_context_cache=False,
            rationale="vision_figure_description",
        )
        res = self.generate_text(
            GenerationRequest(
                prompt=prompt,
                media_parts=(MediaPart(mime_type=mime_type or "image/png", data=image_bytes),),
            ),
            route,
        )
        return clean_figure_description_text(res.text or "")

    def ensure_context_cache(
        self,
        *,
        display_name: str,
        system_instruction: str,
        bundle_markdown: str,
        model_id: str,
        ttl_seconds: int | None = None,
    ) -> CachedBundleHandle:
        effective_ttl = ttl_seconds or self._settings.vertex_cache_ttl_seconds
        expires_at = utc_now() + timedelta(seconds=effective_ttl)
        digest = hashlib.sha256(
            f"{display_name}:{model_id}:{bundle_markdown}".encode("utf-8")
        ).hexdigest()[:20]
        cache_name = f"cachedContents/clair-fb-{digest}"
        _GLOBAL_BUNDLE_CACHE.put(
            cache_name,
            system_instruction=system_instruction,
            bundle_markdown=bundle_markdown,
            expires_at=expires_at,
        )
        return CachedBundleHandle(
            cache_name=cache_name,
            model_id=model_id,
            expires_at=expires_at,
            token_count=max(1, len(bundle_markdown) // 4),
        )

    def embed_texts(
        self,
        texts: list[str],
        *,
        dimensions: int = 768,
    ) -> list[list[float]]:
        if not texts:
            return []
        if self._settings.demo_mode and self._sdk_client is None:
            return [_deterministic_hash_embedding(txt, dimensions) for txt in texts]

        async def _call_embed() -> list[list[float]]:
            vecs = await _fetch_google_embeddings(self._settings.clair_settings, texts)
            if not vecs or len(vecs) != len(texts):
                return [_deterministic_hash_embedding(txt, dimensions) for txt in texts]
            out: list[list[float]] = []
            for arr in vecs:
                if arr is None or len(arr) != dimensions:
                    out.append([0.0] * dimensions)
                else:
                    out.append([float(x) for x in arr.tolist()])
            return out

        try:
            return _run_coro_sync(_call_embed())
        except (ProviderError, httpx.HTTPError, ValueError, RuntimeError, OSError) as exc:
            logger.warning("flashback.clair_adapter.embed_fallback_hash count=%d err=%s", len(texts), exc)
            return [_deterministic_hash_embedding(txt, dimensions) for txt in texts]

    def synthesize_dual_voice_podcast(
        self,
        turns: list[DialogueTurn],
        *,
        voice_host_a: str = "Aoede",
        voice_host_b: str = "Charon",
    ) -> bytes:
        if not turns:
            raise ValueError("Le script du podcast ne peut pas être vide.")
        if self._settings.demo_mode and self._sdk_client is None:
            return _demo_wav_bytes()

        async def _call_tts() -> bytes:
            clair_cfg = self._settings.clair_settings
            transcript_prompt = "\n".join(f"{t.speaker}: {t.text}" for t in turns)
            unique_speakers = list(dict.fromkeys(t.speaker for t in turns))
            speaker_a = unique_speakers[0]
            speaker_b = unique_speakers[1] if len(unique_speakers) > 1 else "Intervenant2"

            from ...offline_mode import OfflineModeError, assert_online_provider

            assert_online_provider(clair_cfg, "la synthèse vocale podcast Studio Cours")

            # 1. Essai natif multiSpeakerVoiceConfig sur Gemini TTS
            try:
                targets = await _resolve_google_native_endpoints(
                    clair_cfg, self._settings.tts_model, is_tts=True
                )
                body = {
                    "contents": [{"role": "user", "parts": [{"text": transcript_prompt}]}],
                    "generationConfig": {
                        "responseModalities": ["AUDIO"],
                        "speechConfig": {
                            "multiSpeakerVoiceConfig": {
                                "speakerVoiceConfigs": [
                                    {
                                        "speaker": speaker_a,
                                        "voiceConfig": {
                                            "prebuiltVoiceConfig": {"voiceName": voice_host_a}
                                        },
                                    },
                                    {
                                        "speaker": speaker_b,
                                        "voiceConfig": {
                                            "prebuiltVoiceConfig": {"voiceName": voice_host_b}
                                        },
                                    },
                                ]
                            }
                        },
                    },
                }
                async with httpx.AsyncClient(
                    timeout=httpx.Timeout(connect=15.0, read=60.0, write=30.0, pool=15.0)
                ) as client:
                    for url, headers, kind in targets:
                        if kind != "gemini":
                            continue
                        resp = await client.post(url, headers=headers, json=body)
                        if resp.status_code == 404:
                            continue
                        if resp.is_success:
                            pcm_bytes, mime = _extract_audio_part(resp.json())
                            if mime == "audio/wav" or pcm_bytes.startswith(b"RIFF"):
                                return pcm_bytes
                            rate = _parse_sample_rate(mime)
                            return pcm_to_wav(pcm_bytes, sample_rate=rate)
            except OfflineModeError:
                raise
            except (ProviderError, httpx.HTTPError, ValueError, OSError) as exc:
                logger.warning("flashback.clair_adapter.dual_voice_native_fallback err=%s", exc)

            # 2. Repli robuste tour par tour via synthesize_speech_google + concaténation WAV
            wav_blobs: list[bytes] = []
            for turn in turns:
                chosen_voice = voice_host_a if turn.speaker == speaker_a else voice_host_b
                lang = turn.language_code or "fr"
                locale = lang if "-" in lang else f"{lang.lower()}-{lang.upper()}"
                if locale.lower() == "en-en":
                    locale = "en-US"
                try:
                    wav_data, _ = await synthesize_speech_google(
                        clair_cfg,
                        turn.text,
                        voice=chosen_voice,
                        language_code=locale,
                    )
                    wav_blobs.append(wav_data)
                except ValueError:
                    continue
            if not wav_blobs:
                raise AiProviderError(
                    "Vertex AI TTS n'a retourné aucun flux audio exploitable.",
                    provider="vertex_ai",
                    operation="synthesize_dual_voice_podcast",
                )
            return _concat_wav_files(wav_blobs)

        try:
            return _run_coro_sync(_call_tts())
        except (ProviderError, httpx.HTTPError, ValueError) as exc:
            raise _translate_clair_error(
                exc, provider="vertex_ai", operation="synthesize_dual_voice_podcast"
            ) from exc

    def generate_slide_image(
        self,
        *,
        prompt: str,
        aspect_ratio: str = "16:9",
    ) -> tuple[bytes, str]:
        if self._settings.demo_mode and self._sdk_client is None:
            return (b"", "image/png")

        from ...nano_banana_3 import is_nano_banana_3_model

        # Nano Banana 3 (2K + thinking HIGH) en priorité, repli exclusif sur Nano Banana Pro (texte long) :
        # on n'utilise jamais gemini-2.5-flash-image qui déforme le texte français.
        candidates = [
            self._settings.slide_image_model,
            "google/gemini-3-pro-image",
        ]

        async def _call_img() -> tuple[bytes, str]:
            last_err: Exception | None = None
            for model_name in dict.fromkeys(candidates):
                prefixed = _ensure_google_prefix(model_name)
                nb3_kwargs: dict[str, Any] = (
                    {"image_size": "2K", "thinking_level": "HIGH"}
                    if is_nano_banana_3_model(prefixed)
                    else {}
                )
                max_attempts = len(_SLIDE_IMAGE_RETRY_DELAYS) + 1
                for attempt in range(max_attempts):
                    try:
                        return await generate_google_cloud_image(
                            self._settings.clair_settings,
                            prefixed,
                            prompt,
                            aspect_ratio=aspect_ratio,
                            **nb3_kwargs,
                        )
                    except Exception as exc:
                        if isinstance(exc, (TypeError, KeyError, AttributeError)):
                            raise
                        last_err = exc
                        if _is_retryable_image_error(exc) and attempt < len(_SLIDE_IMAGE_RETRY_DELAYS):
                            delay = _SLIDE_IMAGE_RETRY_DELAYS[attempt]
                            logger.warning(
                                "flashback.clair_adapter.slide_image_retry model=%s attempt=%d delay=%ss err=%s",
                                prefixed,
                                attempt + 1,
                                delay,
                                exc,
                            )
                            if delay > 0:
                                await asyncio.sleep(delay)
                            continue
                        logger.warning(
                            "flashback.clair_adapter.slide_image_failed model=%s attempt=%d err=%s",
                            prefixed,
                            attempt + 1,
                            exc,
                        )
                        break
            if last_err is not None:
                raise last_err
            raise ProviderError("Aucun modèle image Google Cloud disponible.")

        try:
            return _run_coro_sync(_call_img())
        except (ProviderError, httpx.HTTPError, ValueError) as exc:
            raise _translate_clair_error(
                exc, provider="vertex_ai", operation="generate_slide_image"
            ) from exc


class ClairMistralOcrSttAdapter:
    """Adaptateur Mistral OCR & STT branché sur la clé Mistral gérée par `ApiKeyVault` de monClair."""

    def __init__(
        self,
        settings: FlashbackSettingsAdapter,
        *,
        http_client: httpx.Client | None = None,
    ) -> None:
        self._settings = settings
        self._external_client = http_client

    def _mistral_token(self, *, operation: str) -> str:
        from ...offline_mode import assert_online_provider

        assert_online_provider(self._settings.clair_settings, f"Mistral ({operation})")
        token = clean_secret(getattr(self._settings.clair_settings, "mistral_api_key", None))
        if not token:
            raise AiConfigurationError(
                "Clé MISTRAL_API_KEY absente dans monClair.",
                provider="mistral",
                operation=operation,
            )
        return token

    def _request(
        self,
        method: str,
        path: str,
        *,
        operation: str,
        json_body_payload: dict[str, Any] | None = None,
        data: dict[str, Any] | None = None,
        files: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        headers = {"Authorization": f"Bearer {self._mistral_token(operation=operation)}"}
        timeout = httpx.Timeout(self._settings.llm_timeout_seconds, connect=15.0)

        def _send(client: httpx.Client) -> httpx.Response:
            return client.request(
                method,
                f"{MISTRAL_API_BASE}{path}",
                headers=headers,
                json=json_body_payload,
                data=data,
                files=files,
            )

        try:
            if self._external_client is not None:
                resp = _send(self._external_client)
            else:
                with httpx.Client(timeout=timeout) as client:
                    resp = _send(client)
        except httpx.TimeoutException as exc:
            raise AiTimeoutError(
                f"Délai Mistral dépassé sur '{operation}'.",
                provider="mistral",
                operation=operation,
            ) from exc
        except httpx.HTTPError as exc:
            raise AiProviderError(
                f"Erreur réseau Mistral sur '{operation}': {type(exc).__name__}.",
                provider="mistral",
                operation=operation,
            ) from exc

        if resp.status_code == 429:
            raise AiQuotaExceededError(
                f"Quota Mistral atteint sur '{operation}'.",
                provider="mistral",
                operation=operation,
                status_code=429,
            )
        if resp.status_code >= 400:
            raise AiProviderError(
                f"Échec Mistral sur '{operation}' (HTTP {resp.status_code}).",
                provider="mistral",
                operation=operation,
                status_code=resp.status_code,
            )
        parsed: dict[str, Any] = resp.json()
        return parsed

    def extract_document_ocr(
        self,
        *,
        file_bytes: bytes,
        mime_type: str,
        filename: str = "document.pdf",
    ) -> OcrDocumentResult:
        if self._settings.demo_mode and self._external_client is None:
            return OcrDocumentResult(
                pages=(
                    OcrPageResult(
                        page_number=1,
                        markdown=f"# Aperçu OCR Démo ({filename})\n\nContenu extrait sans perte.",
                    ),
                ),
                provider_model="mistral-ocr-latest",
            )

        b64_payload = base64.b64encode(file_bytes).decode("ascii")
        is_image = (mime_type or "").startswith("image/")
        doc_type = "image_url" if is_image else "document_url"
        url_field = "image_url" if is_image else "document_url"
        payload: dict[str, Any] = {
            "model": "mistral-ocr-latest",
            "document": {
                "type": doc_type,
                url_field: f"data:{mime_type};base64,{b64_payload}",
            },
            "include_image_base64": True,
        }
        body = self._request(
            "POST", "/ocr", operation="extract_document_ocr", json_body_payload=payload
        )
        pages: list[OcrPageResult] = []
        for idx, raw_page in enumerate(body.get("pages") or [], start=1):
            page_num = int(raw_page.get("index", idx - 1)) + 1
            markdown = str(raw_page.get("markdown") or "")
            figs: list[ExtractedFigure] = []
            for fig_idx, img_obj in enumerate(raw_page.get("images") or [], start=1):
                raw_img_b64 = img_obj.get("image_base64")
                if isinstance(raw_img_b64, str) and raw_img_b64.strip():
                    fig_mime, fig_bytes = _decode_data_uri_or_b64(raw_img_b64)
                    fig_id = str(img_obj.get("id") or f"p{page_num}-fig{fig_idx}")
                    figs.append(
                        ExtractedFigure(
                            figure_id=fig_id,
                            mime_type=fig_mime,
                            image_bytes=fig_bytes,
                            page_number=page_num,
                        )
                    )
            pages.append(OcrPageResult(page_number=page_num, markdown=markdown, figures=tuple(figs)))
        return OcrDocumentResult(
            pages=tuple(pages),
            provider_model=str(body.get("model") or "mistral-ocr-latest"),
        )

    def describe_figure(
        self,
        *,
        image_bytes: bytes,
        mime_type: str,
        page_context: str = "",
        native_language: str = "fr",
    ) -> str:
        return ClairAiAdapter(self._settings).describe_figure(
            image_bytes=image_bytes,
            mime_type=mime_type,
            page_context=page_context,
            native_language=native_language,
        )

    def transcribe_audio(
        self,
        *,
        audio_bytes: bytes,
        mime_type: str = "audio/webm",
        filename: str = "chunk.webm",
        course_mode: CourseMode = CourseMode.STANDARD,
        native_language: str = "fr",
        target_language: str | None = None,
    ) -> TranscriptionResult:
        if self._settings.demo_mode and self._external_client is None:
            return TranscriptionResult(
                full_text=f"[Transcription démo {native_language}] Segment audio traité.",
                segments=(
                    TranscriptSegment(
                        start_seconds=0.0,
                        end_seconds=30.0,
                        text=f"[Transcription démo {native_language}] Segment audio traité.",
                    ),
                ),
                provider_model="voxtral-mini-latest",
            )
        has_mistral = bool(clean_secret(getattr(self._settings.clair_settings, "mistral_api_key", None)))
        if not has_mistral:
            return ClairAiAdapter(self._settings).transcribe_audio(
                audio_bytes=audio_bytes,
                mime_type=mime_type,
                filename=filename,
                course_mode=course_mode,
                native_language=native_language,
                target_language=target_language,
            )

        form_data: dict[str, Any] = {
            "model": "voxtral-mini-latest",
            "timestamp_granularities[]": "segment",
        }
        if course_mode == CourseMode.LANGUAGE and target_language:
            form_data["prompt"] = (
                f"Cours de langue bilingue alternant {native_language} et {target_language}. "
                "Transcrire chaque phrase exactement dans la langue prononcée sans jamais traduire."
            )
        else:
            form_data["language"] = native_language.split("-", 1)[0].lower()

        body = self._request(
            "POST",
            "/audio/transcriptions",
            operation="transcribe_audio",
            data=form_data,
            files={"file": (filename, audio_bytes, mime_type)},
        )
        segments = tuple(
            TranscriptSegment(
                start_seconds=float(seg.get("start", 0.0)),
                end_seconds=float(seg.get("end", 0.0)),
                text=str(seg.get("text") or "").strip(),
            )
            for seg in (body.get("segments") or [])
        )
        return TranscriptionResult(
            full_text=str(body.get("text") or "").strip(),
            segments=segments,
            provider_model="voxtral-mini-latest",
        )


def _decode_data_uri_or_b64(raw_b64: str) -> tuple[str, bytes]:
    mime_type = "image/png"
    payload = raw_b64.strip()
    if payload.startswith("data:") and "," in payload:
        header, payload = payload.split(",", 1)
        if ";" in header:
            mime_type = header[5:].split(";", 1)[0] or "image/png"
    return mime_type, base64.b64decode(payload)


def _deterministic_hash_embedding(txt: str, dimensions: int) -> list[float]:
    seed = hashlib.sha256(txt.encode("utf-8")).digest()
    return [((seed[i % len(seed)] / 255.0) * 2.0 - 1.0) for i in range(dimensions)]


def _concat_wav_files(wav_blobs: list[bytes]) -> bytes:
    if len(wav_blobs) == 1:
        return wav_blobs[0]
    pcm_parts: list[bytes] = []
    params: wave._wave_params | None = None
    for blob in wav_blobs:
        try:
            with wave.open(io.BytesIO(blob), "rb") as reader:
                if params is None:
                    params = reader.getparams()
                pcm_parts.append(reader.readframes(reader.getnframes()))
        except wave.Error:
            continue
    if not pcm_parts or params is None:
        return wav_blobs[0]
    out = io.BytesIO()
    with wave.open(out, "wb") as writer:
        writer.setnchannels(params.nchannels)
        writer.setsampwidth(params.sampwidth)
        writer.setframerate(params.framerate)
        writer.writeframes(b"".join(pcm_parts))
    return out.getvalue()


VertexGenAiAdapter = ClairAiAdapter
MistralOcrSttAdapter = ClairMistralOcrSttAdapter
