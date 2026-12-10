"""Routeur FastAPI du Studio « Arène de Réflexion » (`/api/arena/*`).

Toutes les routes exigent `current_user` et filtrent strictement par `user_id`.
Aucune transaction SQLAlchemy n'est maintenue ouverte pendant les appels LLM/SSE.
"""

from __future__ import annotations

import asyncio
import base64
import json
import logging
from pathlib import Path
from typing import Any, Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, File, HTTPException, Query, Response, UploadFile
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import load_only, selectinload, sessionmaker

from ..arena_engine import (
    ARENA_POSTURES,
    ARENA_PRESETS,
    MAX_ATTACHMENT_CHARS,
    MAX_CONTEXT_CHARS,
    MAX_IMAGE_DATA_URL_CHARS,
    MAX_ROUNDS,
    MAX_SEATS,
    MAX_TOTAL_ATTACHMENTS,
    MIN_SEATS,
    SEAT_COLORS,
    is_valid_image_data_url,
    stream_arena_round,
    stream_arena_verdict,
)
from .. import providers
from ..arena_jobs import arena_jobs, persist_arena_verdict, serialize_arena_verdict
from ..arena_models import ArenaDebate, ArenaPanel, ArenaTurn, ArenaVerdict
from ..documents import extract_document, extraction_text, inspect_document, normalize_vision_image
from ..google_cloud import has_llm_access
from ..brain_git import commit_vault_changes
from ..brain_index import upsert_indexed_note
from ..brain_triage import sanitize_brain_text
from ..brain_vault import (
    build_new_note_content,
    ensure_unique_rel_path,
    get_user_vault_root,
    parse_note_content,
    resolve_vault_file,
    write_text_atomic,
)
from ..config import Settings
from ..deps import current_user, get_sessions, get_settings
from ..models import Conversation, Message, User, now

_logger = logging.getLogger("clair.arena.router")

router = APIRouter(prefix="/api/arena", tags=["arena"])

ReasoningEffortChoice = Literal["auto", "none", "minimal", "low", "medium", "high"]
PostureChoice = Literal["neutral", "skeptic", "formalist", "pragmatist", "alternative"]


def _validate_arena_model_id(value: str, *, allow_empty: bool = False, label: str = "de modèle") -> str:
    clean = (value or "").strip()
    if not clean:
        if allow_empty:
            return ""
        raise ValueError(f"Identifiant {label} requis.")
    if (
        len(clean) > 160
        or ".." in clean
        or "\\" in clean
        or "?" in clean
        or "#" in clean
        or "://" in clean
        or any(ord(ch) < 32 or ord(ch) == 127 for ch in clean)
    ):
        raise ValueError(f"Identifiant {label} invalide ({clean[:60]!r}).")
    return clean


class ArenaSeatInput(BaseModel):
    id: str = Field(default="", max_length=64)
    label: str = Field(default="", max_length=120)
    model: str = Field(min_length=1, max_length=160)
    posture: PostureChoice = "neutral"
    reasoning_effort: ReasoningEffortChoice = "auto"
    color: str = Field(default="", max_length=32)

    @field_validator("model")
    @classmethod
    def _validate_model(cls, value: str) -> str:
        return _validate_arena_model_id(value, allow_empty=False, label="de modèle")


class ArenaAttachmentInput(BaseModel):
    filename: str = Field(min_length=1, max_length=160)
    content: str = Field(default="", max_length=MAX_ATTACHMENT_CHARS)
    mime_type: str = Field(default="text/plain", max_length=80)
    image_data_url: str = Field(default="", max_length=MAX_IMAGE_DATA_URL_CHARS)

    @field_validator("image_data_url")
    @classmethod
    def _validate_image_data_url(cls, value: str) -> str:
        clean = (value or "").strip()
        if not clean:
            return ""
        if not is_valid_image_data_url(clean):
            raise ValueError("Format d'image invalide (seules les images PNG, JPEG ou WebP en base64 sont acceptées).")
        return clean


class CreateArenaPanelRequest(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=300)
    preset_kind: str = Field(default="custom", max_length=32)
    seats: list[ArenaSeatInput] = Field(min_length=MIN_SEATS, max_length=MAX_SEATS)
    judge_model: str = Field(default="", max_length=160)
    default_rounds: int = Field(default=2, ge=1, le=MAX_ROUNDS)
    default_reasoning_effort: ReasoningEffortChoice = "medium"

    @field_validator("judge_model")
    @classmethod
    def _validate_judge(cls, value: str) -> str:
        return _validate_arena_model_id(value, allow_empty=True, label="de modèle juge")


class CreateArenaDebateRequest(BaseModel):
    title: str = Field(default="", max_length=200)
    topic: str = Field(min_length=3, max_length=32_000)
    context_code: str = Field(default="", max_length=MAX_CONTEXT_CHARS)
    attachments: list[ArenaAttachmentInput] = Field(default_factory=list, max_length=MAX_TOTAL_ATTACHMENTS)
    preset_kind: str = Field(default="algorithm", max_length=32)
    seats: list[ArenaSeatInput] = Field(min_length=MIN_SEATS, max_length=MAX_SEATS)
    judge_model: str = Field(default="", max_length=160)
    default_reasoning_effort: ReasoningEffortChoice = "medium"
    target_rounds: int = Field(default=2, ge=1, le=MAX_ROUNDS)
    step_by_step: bool = False
    web_search_enabled: bool = False

    @field_validator("judge_model")
    @classmethod
    def _validate_judge(cls, value: str) -> str:
        return _validate_arena_model_id(value, allow_empty=True, label="de modèle juge")


class RunArenaRoundRequest(BaseModel):
    user_directive: str = Field(default="", max_length=60_000)
    attachments: list[ArenaAttachmentInput] = Field(default_factory=list, max_length=MAX_TOTAL_ATTACHMENTS)
    execution_mode: Literal["sequential", "parallel"] = "sequential"
    rounds_count: int = Field(default=1, ge=1, le=MAX_ROUNDS)


class RunArenaVerdictRequest(BaseModel):
    judge_model: str = Field(default="", max_length=160)
    reasoning_effort: ReasoningEffortChoice = "high"

    @field_validator("judge_model")
    @classmethod
    def _validate_judge(cls, value: str) -> str:
        return _validate_arena_model_id(value, allow_empty=True, label="de modèle juge")


class UpdateArenaSeatsRequest(BaseModel):
    seats: list[ArenaSeatInput] = Field(min_length=MIN_SEATS, max_length=MAX_SEATS)


def _normalize_seats(seats: list[ArenaSeatInput]) -> list[dict[str, Any]]:
    normalized: list[dict[str, Any]] = []
    for idx, seat in enumerate(seats):
        seat_id = seat.id.strip() or f"seat_{idx + 1}"
        short_model = seat.model.split("/")[-1] if "/" in seat.model else seat.model
        label = seat.label.strip() or f"{short_model} #{idx + 1}"
        color = seat.color.strip() or SEAT_COLORS[idx % len(SEAT_COLORS)]
        normalized.append(
            {
                "id": seat_id,
                "label": label,
                "model": seat.model,
                "posture": seat.posture,
                "reasoning_effort": seat.reasoning_effort,
                "color": color,
            }
        )
    return normalized


def _panel_json(panel: ArenaPanel) -> dict[str, Any]:
    return {
        "id": panel.id,
        "name": panel.name,
        "description": panel.description,
        "preset_kind": panel.preset_kind,
        "seats": panel.seats_json or [],
        "judge_model": panel.judge_model,
        "default_rounds": panel.default_rounds,
        "default_reasoning_effort": panel.default_reasoning_effort,
        "created_at": panel.created_at.isoformat() if panel.created_at else "",
        "updated_at": panel.updated_at.isoformat() if panel.updated_at else "",
    }


def _turn_json(turn: ArenaTurn) -> dict[str, Any]:
    return {
        "id": turn.id,
        "debate_id": turn.debate_id,
        "round_number": turn.round_number,
        "seat_id": turn.seat_id,
        "seat_index": turn.seat_index,
        "seat_label": turn.seat_label,
        "model": turn.model,
        "posture": turn.posture,
        "reasoning_effort": turn.reasoning_effort,
        "user_directive": turn.user_directive,
        "thinking": turn.thinking,
        "content": turn.content,
        "stance_badge": turn.stance_badge,
        "duration_ms": turn.duration_ms,
        "error_message": turn.error_message,
        "created_at": turn.created_at.isoformat() if turn.created_at else "",
    }


def _debate_verdicts_list(debate: ArenaDebate) -> list[dict[str, Any]]:
    rows = list(debate.verdicts or [])
    if rows:
        return [serialize_arena_verdict(v) for v in rows]
    if (debate.verdict_content or "").strip():
        return [
            {
                "id": "legacy",
                "debate_id": debate.id,
                "verdict_index": 1,
                "round_number": int(debate.current_round or 1),
                "model": debate.verdict_model or debate.judge_model or "",
                "reasoning_effort": "high",
                "thinking": debate.verdict_thinking or "",
                "content": debate.verdict_content or "",
                "duration_ms": 0,
                "created_at": debate.updated_at.isoformat() if debate.updated_at else "",
            }
        ]
    return []


def _debate_summary_json(
    debate: ArenaDebate,
    *,
    live_status: str | None = None,
    verdict_count: int | None = None,
) -> dict[str, Any]:
    is_running = live_status is not None
    has_scalar_verdict = bool((debate.verdict_content or "").strip())
    resolved_verdict_count = (
        verdict_count
        if verdict_count is not None
        else (1 if has_scalar_verdict else 0)
    )
    return {
        "id": debate.id,
        "title": debate.title,
        "topic": debate.topic,
        "preset_kind": debate.preset_kind,
        "seats": debate.seats_json or [],
        "judge_model": debate.judge_model,
        "default_reasoning_effort": debate.default_reasoning_effort,
        "target_rounds": debate.target_rounds,
        "step_by_step": bool(debate.step_by_step),
        "web_search_enabled": bool(debate.web_search_enabled),
        "current_round": debate.current_round,
        "status": "running" if is_running else debate.status,
        "is_running": is_running,
        "live_status": live_status or "",
        "has_verdict": resolved_verdict_count > 0 or has_scalar_verdict,
        "verdict_count": max(resolved_verdict_count, 1 if has_scalar_verdict else 0),
        "created_at": debate.created_at.isoformat() if debate.created_at else "",
        "updated_at": debate.updated_at.isoformat() if debate.updated_at else "",
    }


def _debate_detail_json(debate: ArenaDebate, *, live_status: str | None = None) -> dict[str, Any]:
    verdicts = _debate_verdicts_list(debate)
    base = _debate_summary_json(debate, live_status=live_status, verdict_count=len(verdicts))
    base.update(
        {
            "context_code": debate.context_code or "",
            "attachments": debate.attachments_json or [],
            "web_sources": debate.web_sources_json or [],
            "verdict_content": debate.verdict_content or "",
            "verdict_thinking": debate.verdict_thinking or "",
            "verdict_model": debate.verdict_model or "",
            "verdicts": verdicts,
            "turns": [_turn_json(t) for t in (debate.turns or [])],
        }
    )
    return base


def _sse_line(payload: dict[str, Any]) -> str:
    return f"data: {json.dumps(payload, ensure_ascii=False)}\n\n"


_ARENA_CODE_EXTS = {
    ".py", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".sql",
    ".rs", ".go", ".cpp", ".cc", ".c", ".h", ".hpp", ".java", ".kt",
    ".yaml", ".yml", ".toml", ".ini", ".cfg", ".html", ".css", ".sh", ".xml",
}
_ARENA_DOC_EXTS = {".pdf", ".docx", ".doc", ".txt", ".md", ".csv", ".json"}
_ARENA_IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp"}
_MAX_ARENA_UPLOAD_BYTES = 20 * 1024 * 1024
_MAX_ARENA_IMAGE_BYTES = 8 * 1024 * 1024


def _serialize_attachment(att: ArenaAttachmentInput) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "filename": att.filename.strip(),
        "content": att.content,
        "mime_type": att.mime_type.strip() or ("image/jpeg" if att.image_data_url else "text/plain"),
    }
    if att.image_data_url:
        payload["image_data_url"] = att.image_data_url
    return payload


def _append_image_attachments_to_debate(debate: ArenaDebate, incoming: list[ArenaAttachmentInput]) -> bool:
    """Persiste les nouvelles images jointes lors d'une intervention sur le débat (bornées par MAX_TOTAL_ATTACHMENTS)."""
    new_images = [_serialize_attachment(a) for a in incoming if a.image_data_url]
    if not new_images:
        return False
    existing = list(debate.attachments_json or [])
    existing_image_count = sum(1 for item in existing if is_valid_image_data_url(item.get("image_data_url")))
    remaining = max(0, MAX_TOTAL_ATTACHMENTS - existing_image_count)
    if remaining <= 0:
        return False
    debate.attachments_json = existing + new_images[:remaining]
    return True


def _merge_directive_with_attachments(directive: str, attachments: list[ArenaAttachmentInput]) -> str:
    parts: list[str] = []
    if directive.strip():
        parts.append(directive.strip())
    for att in attachments[:MAX_TOTAL_ATTACHMENTS]:
        body = (att.content or "").strip()
        if att.image_data_url:
            parts.append(f"[Image jointe : {att.filename.strip()[:120]}]")
            if body:
                parts.append(body[:MAX_ATTACHMENT_CHARS])
            continue
        if not body:
            continue
        parts.append(f"--- Document joint ({att.filename.strip()[:120]}) ---\n{body[:MAX_ATTACHMENT_CHARS]}")
    return "\n\n".join(parts)


@router.post("/extract-file")
async def extract_arena_file(
    file: UploadFile = File(...),
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
):
    """Extrait le texte d'un document ou normalise une image (.png, .jpg, .jpeg, .webp) pour un débat."""
    raw_name = Path(file.filename or "document.txt").name[:160]
    suffix = Path(raw_name).suffix.lower()
    if suffix not in _ARENA_DOC_EXTS and suffix not in _ARENA_CODE_EXTS and suffix not in _ARENA_IMAGE_EXTS:
        raise HTTPException(
            415,
            "Format non pris en charge. Formats acceptés : PNG, JPEG, WebP, PDF, DOC, DOCX, TXT, MD, CSV, JSON et fichiers de code.",
        )

    max_bytes = _MAX_ARENA_IMAGE_BYTES if suffix in _ARENA_IMAGE_EXTS else _MAX_ARENA_UPLOAD_BYTES
    chunks: list[bytes] = []
    total = 0
    while True:
        chunk = await file.read(1024 * 256)
        if not chunk:
            break
        total += len(chunk)
        if total > max_bytes:
            limit_label = "8 Mo" if suffix in _ARENA_IMAGE_EXTS else "20 Mo"
            raise HTTPException(413, f"Le fichier dépasse la taille maximale autorisée ({limit_label}).")
        chunks.append(chunk)
    raw_bytes = b"".join(chunks)
    if not raw_bytes:
        raise HTTPException(422, "Le fichier est vide.")

    if suffix in _ARENA_IMAGE_EXTS:
        await asyncio.to_thread(inspect_document, raw_bytes, raw_name)
        try:
            normalized_bytes = await asyncio.to_thread(normalize_vision_image, raw_bytes)
        except Exception as exc:
            raise HTTPException(422, "Impossible de traiter cette image. Vérifiez qu'il s'agit d'un PNG, JPEG ou WebP valide.") from exc
        data_url = f"data:image/jpeg;base64,{base64.b64encode(normalized_bytes).decode('ascii')}"
        if len(data_url) > MAX_IMAGE_DATA_URL_CHARS:
            raise HTTPException(413, "L'image encodée dépasse la taille maximale autorisée.")

        demo_mode = bool(getattr(settings, "demo_mode", False)) or (
            not has_llm_access(settings) and not settings.enabled(settings.mistral_api_key)
        )
        methods_used: list[str] = []
        sections: list[str] = []
        errors: list[str] = []

        if demo_mode:
            methods_used.append("demo-ocr+vision")
            sections.append(
                f"[Relevé OCR / Vision démo de « {raw_name} »] "
                f"Image normalisée ({len(normalized_bytes)} octets JPEG), prête pour analyse par tous les modèles du débat."
            )
        else:
            async def _run_ocr() -> str:
                ext = await asyncio.wait_for(
                    providers.extract_ocr(settings, normalized_bytes, "image/jpeg", page_count=1),
                    timeout=120.0,
                )
                return extraction_text(ext, limit=MAX_ATTACHMENT_CHARS).strip()

            async def _run_vision() -> str:
                resolved_vision = (
                    (getattr(settings, "vision_model", "") or "").strip()
                    or (getattr(settings, "default_model", "") or "").strip()
                )
                vision_settings = (
                    settings
                    if (getattr(settings, "vision_model", "") or "").strip()
                    else settings.model_copy(update={"vision_model": resolved_vision})
                )
                return (
                    await asyncio.wait_for(
                        providers.describe_image(vision_settings, normalized_bytes, "image/jpeg"),
                        timeout=120.0,
                    )
                ).strip()

            tasks: list[tuple[str, Any]] = []
            if settings.enabled(settings.mistral_api_key):
                tasks.append(("ocr", _run_ocr()))
            resolved_vision_model = (
                (getattr(settings, "vision_model", "") or "").strip()
                or (getattr(settings, "default_model", "") or "").strip()
            )
            if resolved_vision_model and has_llm_access(settings, resolved_vision_model):
                tasks.append(("vision", _run_vision()))

            if not tasks:
                raise HTTPException(
                    422,
                    "Configurez MISTRAL_API_KEY (OCR) ou VISION_MODEL (Vision) pour analyser les images avant le débat.",
                )

            results = await asyncio.gather(*(coro for _, coro in tasks), return_exceptions=True)
            for (kind, _), res in zip(tasks, results):
                if isinstance(res, BaseException):
                    if isinstance(res, asyncio.CancelledError):
                        raise res
                    _logger.warning("Échec %s sur image Arène (%s): %s", kind, raw_name, res)
                    errors.append(f"{kind.upper()}: {res}")
                elif isinstance(res, str) and res.strip():
                    methods_used.append(kind)
                    header = "### Transcription OCR" if kind == "ocr" else "### Description visuelle (Vision)"
                    sections.append(f"{header}\n{res.strip()}")

            if not sections:
                detail = " ; ".join(errors) if errors else "aucun contenu extrait"
                raise HTTPException(502, f"Analyse OCR / Vision impossible : {detail}")

        cleaned_desc = "\n\n".join(sections).strip()[:MAX_ATTACHMENT_CHARS]
        return {
            "filename": raw_name,
            "mime_type": "image/jpeg",
            "content": cleaned_desc,
            "image_data_url": data_url,
            "chars": len(cleaned_desc),
            "vision_model": "+".join(methods_used),
        }

    if suffix in _ARENA_CODE_EXTS:
        try:
            text = raw_bytes.decode("utf-8-sig")
            if "\x00" in text:
                raise ValueError()
        except (UnicodeDecodeError, ValueError) as exc:
            raise HTTPException(422, "Le fichier de code doit être encodé en UTF-8.") from exc
        mime = "text/plain"
    else:
        try:
            mime, text, extraction = await extract_document(settings, raw_bytes, raw_name, mode="auto")
            if extraction and not (text or "").strip():
                text = extraction_text(extraction, limit=MAX_ATTACHMENT_CHARS)
        except HTTPException:
            # Repli sur extraction locale directe (ex. PDF avec texte natif sans clé Mistral)
            mime, text = inspect_document(raw_bytes, raw_name)

    cleaned = (text or "").strip()[:MAX_ATTACHMENT_CHARS]
    if not cleaned:
        raise HTTPException(422, f"Aucun texte exploitable n'a pu être extrait de « {raw_name} ».")
    return {
        "filename": raw_name,
        "mime_type": mime,
        "content": cleaned,
        "chars": len(cleaned),
    }


@router.get("/presets")
def get_arena_presets(user: User = Depends(current_user)):
    """Retourne les presets 1-clic, postures épistémiques et limites du studio."""
    return {
        "presets": ARENA_PRESETS,
        "postures": ARENA_POSTURES,
        "seat_colors": list(SEAT_COLORS),
        "min_seats": MIN_SEATS,
        "max_seats": MAX_SEATS,
        "max_rounds": MAX_ROUNDS,
    }


@router.get("/panels")
def list_arena_panels(
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
):
    with sessions() as db:
        panels = db.scalars(
            select(ArenaPanel)
            .where(ArenaPanel.user_id == user.id)
            .order_by(ArenaPanel.updated_at.desc(), ArenaPanel.created_at.desc())
            .limit(60)
        ).all()
        return {"panels": [_panel_json(p) for p in panels]}


@router.post("/panels", status_code=201)
def create_arena_panel(
    body: CreateArenaPanelRequest,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
):
    with sessions() as db:
        panel = ArenaPanel(
            id=str(uuid4()),
            user_id=user.id,
            name=body.name.strip(),
            description=body.description.strip(),
            preset_kind=body.preset_kind.strip() or "custom",
            seats_json=_normalize_seats(body.seats),
            judge_model=body.judge_model.strip(),
            default_rounds=body.default_rounds,
            default_reasoning_effort=body.default_reasoning_effort,
            created_at=now(),
            updated_at=now(),
        )
        db.add(panel)
        db.commit()
        db.refresh(panel)
        return _panel_json(panel)


@router.delete("/panels/{panel_id}", status_code=204)
def delete_arena_panel(
    panel_id: str,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
):
    with sessions() as db:
        panel = db.scalar(
            select(ArenaPanel).where(ArenaPanel.id == panel_id, ArenaPanel.user_id == user.id)
        )
        if not panel:
            raise HTTPException(404, "Panel introuvable.")
        db.delete(panel)
        db.commit()
    return Response(status_code=204)


@router.get("/debates")
def list_arena_debates(
    limit: int = 40,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
):
    safe_limit = max(1, min(limit, 100))
    running_map = arena_jobs.get_running_summary_map(user.id)
    with sessions() as db:
        debates = db.scalars(
            select(ArenaDebate)
            .options(selectinload(ArenaDebate.verdicts).load_only(ArenaVerdict.id, ArenaVerdict.debate_id))
            .where(ArenaDebate.user_id == user.id)
            .order_by(ArenaDebate.updated_at.desc(), ArenaDebate.created_at.desc())
            .limit(safe_limit)
        ).all()
        return {
            "debates": [
                _debate_summary_json(
                    d,
                    live_status=running_map.get(d.id),
                    verdict_count=len(d.verdicts or []),
                )
                for d in debates
            ]
        }


@router.post("/debates", status_code=201)
def create_arena_debate(
    body: CreateArenaDebateRequest,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
):
    topic_clean = body.topic.strip()
    title_clean = body.title.strip() or (topic_clean.splitlines()[0][:120].strip() or "Débat sans titre")
    attachments_payload = [_serialize_attachment(a) for a in body.attachments]
    with sessions() as db:
        debate = ArenaDebate(
            id=str(uuid4()),
            user_id=user.id,
            title=title_clean,
            topic=topic_clean,
            context_code=body.context_code,
            attachments_json=attachments_payload,
            preset_kind=body.preset_kind.strip() or "algorithm",
            seats_json=_normalize_seats(body.seats),
            judge_model=body.judge_model.strip(),
            default_reasoning_effort=body.default_reasoning_effort,
            target_rounds=body.target_rounds,
            step_by_step=bool(body.step_by_step),
            web_search_enabled=bool(body.web_search_enabled),
            web_sources_json=[],
            current_round=0,
            status="draft",
            created_at=now(),
            updated_at=now(),
        )
        db.add(debate)
        db.commit()
        db.refresh(debate)
        return _debate_detail_json(debate)


@router.get("/debates/{debate_id}")
def get_arena_debate(
    debate_id: str,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
):
    active_job = arena_jobs.get_active(debate_id, user.id)
    with sessions() as db:
        debate = db.scalar(
            select(ArenaDebate)
            .options(selectinload(ArenaDebate.turns), selectinload(ArenaDebate.verdicts))
            .where(ArenaDebate.id == debate_id, ArenaDebate.user_id == user.id)
        )
        if not debate:
            raise HTTPException(404, "Débat introuvable.")
        return _debate_detail_json(debate, live_status=active_job.status_message if active_job else None)


@router.put("/debates/{debate_id}/seats")
def update_arena_debate_seats(
    debate_id: str,
    body: UpdateArenaSeatsRequest,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
):
    """Ajoute, modifie ou remplace les intervenants d'un débat (2 à 6 modèles) pour les prochains rounds."""
    if arena_jobs.get_active(debate_id, user.id) is not None:
        raise HTTPException(409, "Impossible de modifier les intervenants pendant qu'un tour ou un verdict est en cours.")
    with sessions() as db:
        debate = db.scalar(
            select(ArenaDebate)
            .options(selectinload(ArenaDebate.turns), selectinload(ArenaDebate.verdicts))
            .where(ArenaDebate.id == debate_id, ArenaDebate.user_id == user.id)
        )
        if not debate:
            raise HTTPException(404, "Débat introuvable.")
        debate.seats_json = _normalize_seats(body.seats)
        debate.updated_at = now()
        db.commit()
        db.refresh(debate)
        return _debate_detail_json(debate)


@router.delete("/debates/{debate_id}/verdicts/{verdict_id}")
def delete_arena_debate_verdict(
    debate_id: str,
    verdict_id: str,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
):
    """Supprime un verdict précis et resynchronise les colonnes scalaires du débat avec le dernier verdict restant."""
    if arena_jobs.get_active(debate_id, user.id) is not None:
        raise HTTPException(409, "Impossible de supprimer un verdict pendant qu'une tâche est en cours.")
    with sessions() as db:
        debate = db.scalar(
            select(ArenaDebate)
            .options(selectinload(ArenaDebate.turns), selectinload(ArenaDebate.verdicts))
            .where(ArenaDebate.id == debate_id, ArenaDebate.user_id == user.id)
        )
        if not debate:
            raise HTTPException(404, "Débat introuvable.")

        if verdict_id == "legacy" and not debate.verdicts and (debate.verdict_content or "").strip():
            debate.verdict_content = ""
            debate.verdict_thinking = ""
            debate.verdict_model = ""
            if debate.status == "completed":
                debate.status = "paused"
            debate.updated_at = now()
            db.commit()
            db.refresh(debate)
            return _debate_detail_json(debate)

        target_verdict = db.scalar(
            select(ArenaVerdict).where(
                ArenaVerdict.id == verdict_id,
                ArenaVerdict.debate_id == debate_id,
                ArenaVerdict.user_id == user.id,
            )
        )
        if not target_verdict:
            raise HTTPException(404, "Verdict introuvable.")

        db.delete(target_verdict)
        db.flush()

        remaining = db.scalars(
            select(ArenaVerdict)
            .where(ArenaVerdict.debate_id == debate_id, ArenaVerdict.user_id == user.id)
            .order_by(ArenaVerdict.verdict_index, ArenaVerdict.created_at)
        ).all()
        if remaining:
            latest = remaining[-1]
            debate.verdict_content = latest.content
            debate.verdict_thinking = latest.thinking
            debate.verdict_model = latest.model
        else:
            debate.verdict_content = ""
            debate.verdict_thinking = ""
            debate.verdict_model = ""
            if debate.status == "completed":
                debate.status = "paused"
        debate.updated_at = now()
        db.commit()
        db.expire_all()
        debate = db.scalar(
            select(ArenaDebate)
            .options(selectinload(ArenaDebate.turns), selectinload(ArenaDebate.verdicts))
            .where(ArenaDebate.id == debate_id, ArenaDebate.user_id == user.id)
        )
        assert debate is not None
        return _debate_detail_json(debate)


@router.delete("/debates/{debate_id}", status_code=204)
async def delete_arena_debate(
    debate_id: str,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
):
    await arena_jobs.stop_job(debate_id, user.id)
    with sessions() as db:
        debate = db.scalar(
            select(ArenaDebate).where(ArenaDebate.id == debate_id, ArenaDebate.user_id == user.id)
        )
        if not debate:
            raise HTTPException(404, "Débat introuvable.")
        db.delete(debate)
        db.commit()
    return Response(status_code=204)


@router.post("/debates/{debate_id}/jobs/rounds", status_code=202)
async def start_arena_rounds_background_job(
    debate_id: str,
    body: RunArenaRoundRequest,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
    settings: Settings = Depends(get_settings),
):
    """Démarre l'exécution asynchrone d'un ou plusieurs rounds en arrière-plan (survit à la fermeture du navigateur)."""
    with sessions() as db:
        debate = db.scalar(
            select(ArenaDebate).where(ArenaDebate.id == debate_id, ArenaDebate.user_id == user.id)
        )
        if not debate:
            raise HTTPException(404, "Débat introuvable.")
        if int(debate.current_round or 0) >= MAX_ROUNDS:
            raise HTTPException(400, f"Limite de {MAX_ROUNDS} rounds atteinte pour ce débat.")
        if len(debate.seats_json or []) < MIN_SEATS:
            raise HTTPException(400, "Ce débat doit comporter au moins 2 modèles.")
        if _append_image_attachments_to_debate(debate, body.attachments):
            debate.updated_at = now()
            db.commit()

    merged_directive = _merge_directive_with_attachments(body.user_directive, body.attachments)
    job = arena_jobs.start_rounds_job(
        debate_id=debate_id,
        user_id=user.id,
        settings=settings,
        sessions=sessions,
        rounds_count=body.rounds_count,
        user_directive=merged_directive,
        execution_mode=body.execution_mode,
    )
    return {"job_id": job.job_id, "debate_id": debate_id, "status": "running", "kind": job.kind}


@router.post("/debates/{debate_id}/jobs/verdict", status_code=202)
async def start_arena_verdict_background_job(
    debate_id: str,
    body: RunArenaVerdictRequest,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
    settings: Settings = Depends(get_settings),
):
    """Démarre la génération asynchrone du Verdict final en arrière-plan."""
    with sessions() as db:
        debate = db.scalar(
            select(ArenaDebate)
            .options(selectinload(ArenaDebate.turns))
            .where(ArenaDebate.id == debate_id, ArenaDebate.user_id == user.id)
        )
        if not debate:
            raise HTTPException(404, "Débat introuvable.")
        if not debate.turns:
            raise HTTPException(400, "Lancez au moins un round avant de générer le verdict.")
        judge_model = body.judge_model.strip() or debate.judge_model.strip() or settings.default_model

    job = arena_jobs.start_verdict_job(
        debate_id=debate_id,
        user_id=user.id,
        settings=settings,
        sessions=sessions,
        judge_model=judge_model,
        reasoning_effort=body.reasoning_effort,
    )
    return {"job_id": job.job_id, "debate_id": debate_id, "status": "running", "kind": job.kind}


@router.post("/debates/{debate_id}/jobs/stop")
async def stop_arena_background_job(
    debate_id: str,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
):
    """Interrompt explicitement la tâche en arrière-plan d'un débat."""
    with sessions() as db:
        debate = db.scalar(
            select(ArenaDebate).where(ArenaDebate.id == debate_id, ArenaDebate.user_id == user.id)
        )
        if not debate:
            raise HTTPException(404, "Débat introuvable.")
    stopped = await arena_jobs.stop_job(debate_id, user.id)
    return {"debate_id": debate_id, "stopped": stopped}


@router.get("/debates/{debate_id}/events")
async def subscribe_arena_debate_events(
    debate_id: str,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
):
    """Flux SSE ré-attachable au job actif d'un débat. Fermer ce flux n'interrompt pas le débat."""
    with sessions() as db:
        debate = db.scalar(
            select(ArenaDebate).where(ArenaDebate.id == debate_id, ArenaDebate.user_id == user.id)
        )
        if not debate:
            raise HTTPException(404, "Débat introuvable.")

    user_id = user.id

    async def _stream():
        async for event in arena_jobs.subscribe(debate_id, user_id):
            yield _sse_line(event)

    return StreamingResponse(
        _stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.post("/debates/{debate_id}/round")
async def stream_next_arena_round(
    debate_id: str,
    body: RunArenaRoundRequest,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
    settings: Settings = Depends(get_settings),
):
    """Lance le prochain round en parallèle et streame les événements SSE (pensées + deltas)."""
    with sessions() as db:
        debate = db.scalar(
            select(ArenaDebate)
            .options(selectinload(ArenaDebate.turns))
            .where(ArenaDebate.id == debate_id, ArenaDebate.user_id == user.id)
        )
        if not debate:
            raise HTTPException(404, "Débat introuvable.")
        next_round = int(debate.current_round or 0) + 1
        if next_round > MAX_ROUNDS:
            raise HTTPException(400, f"Limite de {MAX_ROUNDS} rounds atteinte pour ce débat.")
        seats = list(debate.seats_json or [])
        if len(seats) < MIN_SEATS:
            raise HTTPException(400, "Ce débat doit comporter au moins 2 modèles.")

        topic = debate.topic
        context_code = debate.context_code or ""
        _append_image_attachments_to_debate(debate, body.attachments)
        attachments = list(debate.attachments_json or [])
        preset_kind = debate.preset_kind or "algorithm"
        default_effort = debate.default_reasoning_effort or "medium"
        web_search_enabled = bool(debate.web_search_enabled)
        existing_web_sources = list(debate.web_sources_json or [])
        prior_turns = [_turn_json(t) for t in (debate.turns or [])]
        debate.status = "running"
        debate.updated_at = now()
        db.commit()

    user_id = user.id
    directive = _merge_directive_with_attachments(body.user_directive, body.attachments)
    exec_mode = body.execution_mode

    async def _event_stream():
        persisted = False
        try:
            async for event in stream_arena_round(
                settings,
                topic=topic,
                context_code=context_code,
                attachments=attachments,
                seats=seats,
                round_number=next_round,
                prior_turns=prior_turns,
                preset_kind=preset_kind,
                default_reasoning_effort=default_effort,
                web_search_enabled=web_search_enabled,
                existing_web_sources=existing_web_sources,
                user_directive=directive,
                execution_mode=exec_mode,
            ):
                if event.get("type") == "round_done":
                    turns_payload = event.get("turns") or []
                    final_sources = event.get("web_sources") or existing_web_sources
                    saved_turns: list[dict[str, Any]] = []
                    with sessions() as db:
                        target = db.scalar(
                            select(ArenaDebate).where(ArenaDebate.id == debate_id, ArenaDebate.user_id == user_id)
                        )
                        if target:
                            for tdata in turns_payload:
                                row = ArenaTurn(
                                    id=str(uuid4()),
                                    user_id=user_id,
                                    debate_id=debate_id,
                                    round_number=int(tdata["round_number"]),
                                    seat_id=str(tdata["seat_id"]),
                                    seat_index=int(tdata["seat_index"]),
                                    seat_label=str(tdata["seat_label"]),
                                    model=str(tdata["model"]),
                                    posture=str(tdata["posture"]),
                                    reasoning_effort=str(tdata["reasoning_effort"]),
                                    user_directive=str(tdata.get("user_directive") or ""),
                                    thinking=str(tdata.get("thinking") or ""),
                                    content=str(tdata.get("content") or ""),
                                    stance_badge=str(tdata.get("stance_badge") or "initial"),
                                    duration_ms=int(tdata.get("duration_ms") or 0),
                                    error_message=str(tdata.get("error_message") or ""),
                                    created_at=now(),
                                )
                                db.add(row)
                                saved_turns.append(_turn_json(row))
                            target.current_round = next_round
                            target.web_sources_json = final_sources
                            target.status = "paused"
                            target.updated_at = now()
                            db.commit()
                    persisted = True
                    yield _sse_line(
                        {
                            "type": "round_done",
                            "round_number": next_round,
                            "turns": saved_turns,
                            "web_sources": final_sources,
                        }
                    )
                else:
                    yield _sse_line(event)
        except Exception as exc:
            _logger.exception("Erreur flux SSE round Arène %s: %s", debate_id, exc)
            yield _sse_line({"type": "error", "message": "Erreur lors de l'exécution du round."})
        finally:
            if not persisted:
                with sessions() as db:
                    target = db.scalar(
                        select(ArenaDebate).where(ArenaDebate.id == debate_id, ArenaDebate.user_id == user_id)
                    )
                    if target and target.status == "running":
                        target.status = "paused"
                        target.updated_at = now()
                        db.commit()

    return StreamingResponse(
        _event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.post("/debates/{debate_id}/verdict")
async def stream_arena_debate_verdict(
    debate_id: str,
    body: RunArenaVerdictRequest,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
    settings: Settings = Depends(get_settings),
):
    """Streame le Verdict final du Juge et le persiste sur le débat."""
    with sessions() as db:
        debate = db.scalar(
            select(ArenaDebate)
            .options(selectinload(ArenaDebate.turns))
            .where(ArenaDebate.id == debate_id, ArenaDebate.user_id == user.id)
        )
        if not debate:
            raise HTTPException(404, "Débat introuvable.")
        if not debate.turns:
            raise HTTPException(400, "Lancez au moins un round avant de générer le verdict.")

        topic = debate.topic
        context_code = debate.context_code or ""
        attachments = list(debate.attachments_json or [])
        web_sources = list(debate.web_sources_json or [])
        all_turns = [_turn_json(t) for t in debate.turns]
        judge_model = body.judge_model.strip() or debate.judge_model.strip() or settings.default_model
        debate.status = "running"
        debate.updated_at = now()
        db.commit()

    user_id = user.id
    effort = body.reasoning_effort

    async def _verdict_stream():
        persisted = False
        try:
            async for event in stream_arena_verdict(
                settings,
                topic=topic,
                context_code=context_code,
                attachments=attachments,
                web_sources=web_sources,
                all_turns=all_turns,
                judge_model=judge_model,
                reasoning_effort=effort,
            ):
                if event.get("type") == "verdict_done":
                    saved_verdict: dict[str, Any] | None = None
                    with sessions() as db:
                        target = db.scalar(
                            select(ArenaDebate).where(ArenaDebate.id == debate_id, ArenaDebate.user_id == user_id)
                        )
                        if target:
                            saved_verdict = persist_arena_verdict(
                                db,
                                target,
                                user_id=user_id,
                                model=str(event.get("model") or judge_model),
                                reasoning_effort=str(event.get("reasoning_effort") or effort or "high"),
                                thinking=str(event.get("thinking") or ""),
                                content=str(event.get("content") or ""),
                                duration_ms=int(event.get("duration_ms") or 0),
                            )
                    persisted = True
                    out_ev = dict(event)
                    if saved_verdict is not None:
                        out_ev["verdict"] = saved_verdict
                    yield _sse_line(out_ev)
                    continue
                yield _sse_line(event)
        except Exception as exc:
            _logger.exception("Erreur flux SSE verdict Arène %s: %s", debate_id, exc)
            yield _sse_line({"type": "error", "message": "Erreur lors de la génération du verdict."})
        finally:
            if not persisted:
                with sessions() as db:
                    target = db.scalar(
                        select(ArenaDebate).where(ArenaDebate.id == debate_id, ArenaDebate.user_id == user_id)
                    )
                    if target and target.status == "running":
                        target.status = "paused"
                        target.updated_at = now()
                        db.commit()

    return StreamingResponse(
        _verdict_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


def _build_brain_note_markdown(debate: ArenaDebate) -> str:
    sections: list[str] = [
        f"# {debate.title}",
        f"> [!NOTE] **Arène de Réflexion** · {len(debate.seats_json or [])} modèles · {debate.current_round} round(s)",
        f"## Sujet\n\n{sanitize_brain_text(debate.topic)}",
    ]
    verdicts = _debate_verdicts_list(debate)
    if len(verdicts) == 1:
        v = verdicts[0]
        sections.append(
            f"## Verdict final ({v['model'] or debate.judge_model})\n\n"
            f"{sanitize_brain_text(str(v.get('content') or ''))}"
        )
    elif len(verdicts) > 1:
        v_blocks = [
            f"### Verdict #{v['verdict_index']} · {v['model'] or debate.judge_model} (après Round {v['round_number']})\n\n"
            f"{sanitize_brain_text(str(v.get('content') or ''))}"
            for v in verdicts
        ]
        sections.append("## Verdicts comparés\n\n" + "\n\n".join(v_blocks))
    rounds_map: dict[int, list[ArenaTurn]] = {}
    for turn in debate.turns or []:
        rounds_map.setdefault(turn.round_number, []).append(turn)
    for rnum in sorted(rounds_map):
        r_lines = [f"## Round {rnum}"]
        for turn in rounds_map[rnum]:
            r_lines.append(
                f"### {turn.seat_label} (`{turn.model}` · {turn.stance_badge})\n\n"
                f"{sanitize_brain_text(turn.content)}"
            )
        sections.append("\n\n".join(r_lines))
    return "\n\n---\n\n".join(sections) + "\n"


@router.post("/debates/{debate_id}/export-brain")
def export_debate_to_brain(
    debate_id: str,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
    settings: Settings = Depends(get_settings),
):
    """Exporte le débat & ses verdicts en 1 clic vers le Deuxième Cerveau de l'utilisateur."""
    with sessions() as db:
        debate = db.scalar(
            select(ArenaDebate)
            .options(selectinload(ArenaDebate.turns), selectinload(ArenaDebate.verdicts))
            .where(ArenaDebate.id == debate_id, ArenaDebate.user_id == user.id)
        )
        if not debate:
            raise HTTPException(404, "Débat introuvable.")
        note_title = f"Arène · {debate.title[:110]}"
        body = _build_brain_note_markdown(debate)
        has_verdict = bool(_debate_verdicts_list(debate))

    vault_root = get_user_vault_root(settings.brain_data_dir, user.id)
    rel_path = ensure_unique_rel_path(vault_root, "Arène", note_title)
    norm_rel, dest = resolve_vault_file(vault_root, rel_path, require_ext=".md")
    nid, raw_md = build_new_note_content(
        title=note_title,
        body=body,
        status="sprout" if has_verdict else "seed",
        note_type="reference",
        tags=["arene-reflexion", "debat-ia"],
        extra_frontmatter={"source_type": "arena_debate", "arena_debate_id": debate_id},
    )
    write_text_atomic(dest, raw_md)
    parsed = parse_note_content(norm_rel, raw_md, fallback_id=nid)
    upsert_indexed_note(settings.brain_data_dir, user.id, parsed, dest.stat().st_mtime)
    commit_vault_changes(
        vault_root,
        f"Export Arène de Réflexion : {parsed.title[:60]}",
        rel_paths=[norm_rel],
        enabled=settings.brain_git_enabled,
    )
    return {
        "note_id": parsed.note_id,
        "rel_path": norm_rel,
        "open_url": f"/studio/notes?id={parsed.note_id}",
    }


@router.post("/debates/{debate_id}/continue-chat", status_code=201)
def continue_debate_in_chat(
    debate_id: str,
    verdict_id: str | None = Query(default=None),
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
    settings: Settings = Depends(get_settings),
):
    """Crée une conversation Tchat pré-remplie avec le sujet et le verdict sélectionné pour poursuivre l'échange."""
    with sessions() as db:
        debate = db.scalar(
            select(ArenaDebate)
            .options(selectinload(ArenaDebate.turns), selectinload(ArenaDebate.verdicts))
            .where(ArenaDebate.id == debate_id, ArenaDebate.user_id == user.id)
        )
        if not debate:
            raise HTTPException(404, "Débat introuvable.")

        verdicts = _debate_verdicts_list(debate)
        selected_verdict: dict[str, Any] | None = None
        if verdict_id:
            selected_verdict = next((v for v in verdicts if v["id"] == verdict_id), None)
        if selected_verdict is None and verdicts:
            selected_verdict = verdicts[-1]

        conv_model = (
            (selected_verdict["model"] if selected_verdict else "")
            or debate.verdict_model
            or debate.judge_model
            or settings.default_model
        ).strip()
        conv = Conversation(
            id=str(uuid4()),
            user_id=user.id,
            title=f"Suite Arène · {debate.title[:90]}",
            model=conv_model,
            created_at=now(),
            updated_at=now(),
        )
        db.add(conv)
        db.flush()

        user_msg_content = f"Sujet débattu dans l'Arène de Réflexion :\n\n{debate.topic}"
        if (debate.context_code or "").strip():
            user_msg_content += f"\n\n```\n{debate.context_code[:6000]}\n```"
        db.add(
            Message(
                id=str(uuid4()),
                conversation_id=conv.id,
                role="user",
                content=user_msg_content,
                created_at=now(),
            )
        )

        assistant_summary = (
            str(selected_verdict.get("content") or "").strip()
            if selected_verdict
            else (debate.verdict_content or "").strip()
        )
        if not assistant_summary and debate.turns:
            latest_round = max(t.round_number for t in debate.turns)
            latest_turns = [t for t in debate.turns if t.round_number == latest_round]
            assistant_summary = "\n\n---\n\n".join(
                f"### {t.seat_label} (`{t.model}`)\n\n{t.content}" for t in latest_turns
            )
        if assistant_summary:
            db.add(
                Message(
                    id=str(uuid4()),
                    conversation_id=conv.id,
                    role="assistant",
                    content=assistant_summary,
                    created_at=now(),
                )
            )

        db.commit()
        return {"conversation_id": conv.id, "title": conv.title}
