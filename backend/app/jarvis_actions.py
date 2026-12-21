"""Actions personnelles sécurisées et délégation asynchrone Hermes du Mode Jarvis (V2 : T7 & T8).

Garanties de sécurité :
- Isolation stricte `user_id` sur toutes les lectures/écritures (`JarvisNote`, `JarvisReminder`, `JarvisWebhook`, tâches Hermes).
- Zéro exécution shell : `jarvis_system_status` inspecte uniquement l'état interne de monClair en lecture seule.
- Protection SSRF : `jarvis_trigger_webhook` n'accepte jamais d'URL fournie par le LLM ; seul un `slug`
  pré-enregistré par l'utilisateur est résolu, sans suivi de redirections (`follow_redirects=False`) et avec délai borné.
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
import json
import logging
import re
from typing import Any
from uuid import uuid4

from fastapi import HTTPException
import httpx
from sqlalchemy import func, or_, select
from sqlalchemy.orm import sessionmaker

from .arena_models import ArenaDebate
from .code_models import CodeProfile
from .config import Settings
from .finance_funds import is_sync_task_running
from .finance_portfolio import list_user_portfolios
from .finance_warehouse import get_warehouse_overview, warehouse_db_path
from .flashback.models import FbTheme
from .hermes_agent import probe_hermes_gateway, stream_hermes_mission
from .language_models import LanguageProfile
from .offline_mode import assert_online_provider, is_offline_mode
from .user_modules import is_module_disabled
from .models import (
    Conversation,
    JarvisNote,
    JarvisReminder,
    JarvisWebhook,
    Memory,
    Skill,
    User,
    VisualDocument,
    now,
)
from .voice_sanitize import prepare_text_for_speech
from .web import _verify_connected_peer_ip, validate_web_url

_logger = logging.getLogger("uvicorn.error")

_SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{1,48}$")
_HEADER_NAME_RE = re.compile(r"^[A-Za-z0-9-]{1,64}$")
_WEBHOOK_TIMEOUT = httpx.Timeout(8.0, connect=4.0, read=8.0, write=5.0, pool=5.0)
_MAX_WEBHOOK_PAYLOAD_CHARS = 8192
_MAX_USER_TASKS_HISTORY = 16
_MAX_CONCURRENT_USER_TASKS = 2


def _ensure_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def serialize_jarvis_note(note: JarvisNote) -> dict[str, Any]:
    created = _ensure_utc(note.created_at)
    updated = _ensure_utc(note.updated_at)
    return {
        "id": note.id,
        "title": note.title or "",
        "content": note.content or "",
        "tags": list(note.tags or []),
        "pinned": bool(note.pinned),
        "created_at": created.isoformat() if created else "",
        "updated_at": updated.isoformat() if updated else "",
    }


def serialize_jarvis_reminder(rem: JarvisReminder, *, ref_now: datetime | None = None) -> dict[str, Any]:
    current = ref_now or now()
    due_utc = _ensure_utc(rem.due_at)
    fired_utc = _ensure_utc(rem.fired_at)
    created_utc = _ensure_utc(rem.created_at)
    is_due = bool(rem.status == "pending" and due_utc is not None and due_utc <= current)
    return {
        "id": rem.id,
        "title": rem.title,
        "due_at": due_utc.isoformat() if due_utc else "",
        "status": rem.status,
        "is_due": is_due,
        "announced": fired_utc is not None,
        "fired_at": fired_utc.isoformat() if fired_utc else None,
        "created_at": created_utc.isoformat() if created_utc else "",
    }


def serialize_jarvis_webhook(wh: JarvisWebhook) -> dict[str, Any]:
    last_trig = _ensure_utc(wh.last_triggered_at)
    created = _ensure_utc(wh.created_at)
    return {
        "id": wh.id,
        "slug": wh.slug,
        "label": wh.label,
        "target_url": wh.target_url,
        "http_method": wh.http_method,
        "has_secret_header": bool(wh.secret_header_name and wh.secret_header_value),
        "secret_header_name": wh.secret_header_name or "",
        "enabled": bool(wh.enabled),
        "last_triggered_at": last_trig.isoformat() if last_trig else None,
        "last_status_code": wh.last_status_code,
        "created_at": created.isoformat() if created else "",
    }


# ---------------------------------------------------------------------------
# Gestionnaire de missions longues en arrière-plan (Hermes Agent) — T7
# ---------------------------------------------------------------------------


@dataclass
class JarvisBackgroundTask:
    id: str
    user_id: str
    conversation_id: str | None
    kind: str
    title: str
    prompt: str
    status: str = "running"  # running | completed | failed
    step_title: str = "Initialisation de la mission…"
    result_markdown: str = ""
    spoken_summary: str = ""
    error_message: str = ""
    notified: bool = False
    created_at: datetime = field(default_factory=now)
    completed_at: datetime | None = None
    runner: asyncio.Task[None] | None = field(default=None, repr=False)

    def to_json(self) -> dict[str, Any]:
        created = _ensure_utc(self.created_at)
        done_at = _ensure_utc(self.completed_at)
        return {
            "id": self.id,
            "kind": self.kind,
            "title": self.title,
            "prompt": self.prompt[:300],
            "status": self.status,
            "step_title": self.step_title,
            "result_markdown": self.result_markdown,
            "spoken_summary": self.spoken_summary,
            "error_message": self.error_message,
            "notified": self.notified,
            "created_at": created.isoformat() if created else "",
            "completed_at": done_at.isoformat() if done_at else None,
        }


class JarvisBackgroundTaskManager:
    """Registre borné par `user_id` des délégations longues lancées depuis Jarvis."""

    def __init__(self) -> None:
        self._tasks_by_user: dict[str, list[JarvisBackgroundTask]] = {}

    def list_for_user(self, user_id: str) -> list[dict[str, Any]]:
        items = self._tasks_by_user.get(user_id, [])
        return [t.to_json() for t in reversed(items)]

    def ack_task(self, user_id: str, task_id: str) -> bool:
        for item in self._tasks_by_user.get(user_id, []):
            if item.id == task_id:
                item.notified = True
                return True
        return False

    def clear_for_tests(self) -> None:
        for items in self._tasks_by_user.values():
            for item in items:
                if item.runner and not item.runner.done():
                    item.runner.cancel()
        self._tasks_by_user.clear()

    def launch_hermes_task(
        self,
        *,
        settings: Settings,
        sessions: sessionmaker,
        user_id: str,
        conversation_id: str | None,
        prompt: str,
        title: str | None = None,
        enabled_tools: list[str] | None = None,
        disabled_modules: list[str] | None = None,
    ) -> JarvisBackgroundTask:
        clean_prompt = (prompt or "").strip()
        if not clean_prompt:
            raise ValueError("La consigne de mission Hermes est vide.")

        user_tasks = self._tasks_by_user.setdefault(user_id, [])
        running_count = sum(1 for t in user_tasks if t.status == "running")
        if running_count >= _MAX_CONCURRENT_USER_TASKS:
            raise ValueError(
                "Deux missions de fond tournent déjà en parallèle. Attends qu'une se termine avant d'en lancer une nouvelle."
            )

        short_title = (title or "").strip()[:140] or (" ".join(clean_prompt.split())[:72])
        task_entry = JarvisBackgroundTask(
            id=f"jtask_{uuid4().hex[:10]}",
            user_id=user_id,
            conversation_id=conversation_id,
            kind="hermes",
            title=short_title,
            prompt=clean_prompt,
        )
        user_tasks.append(task_entry)
        if len(user_tasks) > _MAX_USER_TASKS_HISTORY:
            # Conserver les tâches actives + les plus récentes
            finished = [t for t in user_tasks if t.status != "running"]
            if finished:
                user_tasks.remove(finished[0])

        if enabled_tools:
            tools_list = list(enabled_tools)
        else:
            pack_to_module: list[tuple[str, str | None]] = [
                ("web_search", None),
                ("code_execution", None),
                ("memory", None),
                ("skills", None),
                ("create_page", "pages"),
                ("finance", "finance"),
                ("notes", "notes"),
                ("courses", "learn"),
                ("language", "language"),
                ("code", "code"),
                ("arena", "arena"),
                ("presentations", "presentations"),
                ("videos", "videos"),
                ("media", "images"),
                ("visual_docs", "visual-docs"),
                ("components", "components"),
                ("workspace", None),
            ]
            tools_list = [
                pack
                for pack, mod in pack_to_module
                if mod is None or not is_module_disabled(disabled_modules, mod)
            ]

        async def _run() -> None:
            try:
                user_memories: list[str] = []
                user_skills: list[dict[str, str]] = []
                with sessions() as db:
                    user_memories = [
                        m.content
                        for m in db.scalars(
                            select(Memory).where(Memory.user_id == user_id).order_by(Memory.created_at)
                        )
                    ]
                    user_skills = [
                        {"name": s.name, "prompt": s.prompt}
                        for s in db.scalars(
                            select(Skill).where(Skill.user_id == user_id).order_by(Skill.created_at)
                        )
                    ]

                acc_parts: list[str] = []
                async for ev in stream_hermes_mission(
                    settings=settings,
                    prompt=clean_prompt,
                    model=None,
                    session_id=f"jarvis_{task_entry.id}",
                    soul_prompt="",
                    enabled_tools=tools_list,
                    user_memories=user_memories,
                    user_skills=user_skills,
                    auto_learn_skill=False,
                    execution_mode="auto",
                    sessions=sessions,
                    user_id=user_id,
                ):
                    ev_type = ev.get("type")
                    if ev_type == "step" and ev.get("title"):
                        task_entry.step_title = str(ev["title"])[:160]
                    elif ev_type == "delta" and isinstance(ev.get("text"), str):
                        acc_parts.append(ev["text"])
                    elif ev_type == "done" and isinstance(ev.get("content"), str) and ev["content"].strip():
                        if not acc_parts:
                            acc_parts.append(ev["content"])

                final_md = "".join(acc_parts).strip()
                if not final_md:
                    final_md = "La mission Hermes s'est terminée sans texte de restitution."
                task_entry.result_markdown = f"### Mission Hermes · {task_entry.title}\n\n{final_md}"
                plain = prepare_text_for_speech(final_md, max_chars=260)
                first_sentence = plain.split(". ")[0].strip() if plain else ""
                if first_sentence and not first_sentence.endswith((".", "!", "?")):
                    first_sentence += "."
                task_entry.spoken_summary = (
                    f"Mission Hermes terminée sur {task_entry.title}. {first_sentence} "
                    "Je t'ai ouvert le rapport complet sur l'écran HUD."
                ).strip()
                task_entry.step_title = "Mission terminée"
                task_entry.status = "completed"
                task_entry.completed_at = now()
            except asyncio.CancelledError:
                task_entry.status = "failed"
                task_entry.error_message = "Mission annulée."
                task_entry.completed_at = now()
                raise
            except Exception as exc:
                _logger.warning("Jarvis background Hermes task %s failed: %s", task_entry.id, exc)
                task_entry.status = "failed"
                task_entry.step_title = "Échec de la mission"
                task_entry.error_message = str(exc)[:240]
                task_entry.spoken_summary = (
                    f"La mission Hermes sur {task_entry.title} a rencontré un problème : {str(exc)[:120]}."
                )
                task_entry.completed_at = now()

        task_entry.runner = asyncio.create_task(_run())
        return task_entry


JARVIS_TASK_MANAGER = JarvisBackgroundTaskManager()


# ---------------------------------------------------------------------------
# État consolidé Jarvis & CRUD REST (Notes, Rappels, Webhooks) — T7 & T8
# ---------------------------------------------------------------------------


def get_jarvis_user_state(sessions: sessionmaker, user_id: str) -> dict[str, Any]:
    ref_now = now()
    with sessions() as db:
        notes = list(
            db.scalars(
                select(JarvisNote)
                .where(JarvisNote.user_id == user_id)
                .order_by(JarvisNote.pinned.desc(), JarvisNote.updated_at.desc())
                .limit(30)
            )
        )
        reminders = list(
            db.scalars(
                select(JarvisReminder)
                .where(JarvisReminder.user_id == user_id, JarvisReminder.status == "pending")
                .order_by(JarvisReminder.due_at.asc())
                .limit(30)
            )
        )
        webhooks = list(
            db.scalars(
                select(JarvisWebhook)
                .where(JarvisWebhook.user_id == user_id)
                .order_by(JarvisWebhook.slug.asc())
                .limit(30)
            )
        )

    serialized_reminders = [serialize_jarvis_reminder(r, ref_now=ref_now) for r in reminders]
    due_reminders = [r for r in serialized_reminders if r["is_due"]]
    return {
        "notes": [serialize_jarvis_note(n) for n in notes],
        "active_reminders": serialized_reminders,
        "due_reminders": due_reminders,
        "webhooks": [serialize_jarvis_webhook(w) for w in webhooks],
        "tasks": JARVIS_TASK_MANAGER.list_for_user(user_id),
    }


def ack_jarvis_reminder(sessions: sessionmaker, user_id: str, reminder_id: str) -> bool:
    with sessions() as db:
        rem = db.scalar(
            select(JarvisReminder).where(
                JarvisReminder.id == reminder_id,
                JarvisReminder.user_id == user_id,
            )
        )
        if rem is None:
            return False
        if rem.fired_at is None:
            rem.fired_at = now()
            db.commit()
        return True


def dismiss_jarvis_reminder(sessions: sessionmaker, user_id: str, reminder_id: str) -> bool:
    with sessions() as db:
        rem = db.scalar(
            select(JarvisReminder).where(
                JarvisReminder.id == reminder_id,
                JarvisReminder.user_id == user_id,
            )
        )
        if rem is None:
            return False
        rem.status = "dismissed"
        if rem.fired_at is None:
            rem.fired_at = now()
        db.commit()
        return True


def delete_jarvis_note_by_id(sessions: sessionmaker, user_id: str, note_id: str) -> bool:
    with sessions() as db:
        note = db.scalar(
            select(JarvisNote).where(JarvisNote.id == note_id, JarvisNote.user_id == user_id)
        )
        if note is None:
            return False
        db.delete(note)
        db.commit()
        return True


def create_or_update_jarvis_webhook(
    sessions: sessionmaker,
    user: User,
    *,
    slug: str,
    label: str,
    target_url: str,
    http_method: str = "POST",
    secret_header_name: str = "",
    secret_header_value: str = "",
) -> dict[str, Any]:
    clean_slug = (slug or "").strip().lower()
    if not _SLUG_RE.fullmatch(clean_slug):
        raise HTTPException(
            422,
            "L'identifiant du webhook (`slug`) doit comporter 2 à 49 caractères minuscules (`a-z`, `0-9`, `-`, `_`).",
        )
    clean_label = (label or "").strip()[:160] or clean_slug
    clean_method = (http_method or "POST").strip().upper()
    if clean_method not in {"POST", "GET"}:
        raise HTTPException(422, "Méthode HTTP autorisée : `POST` ou `GET`.")

    clean_header_name = (secret_header_name or "").strip()
    clean_header_val = (secret_header_value or "").strip()[:400]
    if clean_header_name and not _HEADER_NAME_RE.fullmatch(clean_header_name):
        raise HTTPException(422, "Nom d'en-tête HTTP invalide.")

    # Validation anti-SSRF à l'enregistrement (seul un admin peut cibler un automate LAN local type Home Assistant)
    validate_web_url(
        target_url,
        allow_private=bool(getattr(user, "is_admin", False)),
        resolve_dns=False,
    )

    with sessions() as db:
        existing = db.scalar(
            select(JarvisWebhook).where(
                JarvisWebhook.user_id == user.id,
                JarvisWebhook.slug == clean_slug,
            )
        )
        if existing is not None:
            existing.label = clean_label
            existing.target_url = target_url.strip()[:600]
            existing.http_method = clean_method
            if clean_header_name:
                existing.secret_header_name = clean_header_name
                if clean_header_val:
                    existing.secret_header_value = clean_header_val
            existing.enabled = True
            db.commit()
            db.refresh(existing)
            return serialize_jarvis_webhook(existing)

        wh = JarvisWebhook(
            user_id=user.id,
            slug=clean_slug,
            label=clean_label,
            target_url=target_url.strip()[:600],
            http_method=clean_method,
            secret_header_name=clean_header_name,
            secret_header_value=clean_header_val,
            enabled=True,
        )
        db.add(wh)
        db.commit()
        db.refresh(wh)
        return serialize_jarvis_webhook(wh)


def delete_jarvis_webhook_by_id(sessions: sessionmaker, user_id: str, webhook_id: str) -> bool:
    with sessions() as db:
        wh = db.scalar(
            select(JarvisWebhook).where(
                JarvisWebhook.id == webhook_id,
                JarvisWebhook.user_id == user_id,
            )
        )
        if wh is None:
            return False
        db.delete(wh)
        db.commit()
        return True


# ---------------------------------------------------------------------------
# Exécuteurs d'outils IA Jarvis (T7 & T8)
# ---------------------------------------------------------------------------


def execute_personal_notes_tool(
    sessions: sessionmaker,
    user_id: str,
    args: dict[str, Any],
) -> dict[str, Any]:
    op = str(args.get("operation") or "list").strip().lower()
    with sessions() as db:
        if op == "add":
            content = str(args.get("content") or "").strip()[:8000]
            title = str(args.get("title") or "").strip()[:200]
            if not content and not title:
                return {"error": "Fournis `content` ou `title` pour enregistrer une note."}
            if not title:
                title = " ".join(content.split())[:64]
            raw_tags = args.get("tags")
            tags = (
                [str(t).strip()[:32] for t in raw_tags if str(t).strip()][:8]
                if isinstance(raw_tags, list)
                else []
            )
            note = JarvisNote(
                user_id=user_id,
                title=title,
                content=content,
                tags=tags,
                pinned=bool(args.get("pinned", False)),
            )
            db.add(note)
            db.commit()
            db.refresh(note)
            return {"status": "saved", "note": serialize_jarvis_note(note)}

        if op == "delete":
            note_id = str(args.get("note_id") or "").strip()
            query = str(args.get("query") or args.get("title") or "").strip()
            target: JarvisNote | None = None
            if note_id:
                target = db.scalar(
                    select(JarvisNote).where(JarvisNote.id == note_id, JarvisNote.user_id == user_id)
                )
            elif query:
                pat = f"%{query}%"
                target = db.scalar(
                    select(JarvisNote)
                    .where(
                        JarvisNote.user_id == user_id,
                        or_(JarvisNote.title.ilike(pat), JarvisNote.content.ilike(pat)),
                    )
                    .order_by(JarvisNote.updated_at.desc())
                )
            if target is None:
                return {"error": "Aucune note correspondante trouvée."}
            deleted_title = target.title
            db.delete(target)
            db.commit()
            return {"status": "deleted", "deleted_title": deleted_title}

        # list / search
        search_q = str(args.get("query") or "").strip()
        stmt = select(JarvisNote).where(JarvisNote.user_id == user_id)
        if op == "search" and search_q:
            pat = f"%{search_q}%"
            stmt = stmt.where(or_(JarvisNote.title.ilike(pat), JarvisNote.content.ilike(pat)))
        rows = list(
            db.scalars(stmt.order_by(JarvisNote.pinned.desc(), JarvisNote.updated_at.desc()).limit(20))
        )
        return {"count": len(rows), "notes": [serialize_jarvis_note(r) for r in rows]}


def _parse_due_datetime(args: dict[str, Any]) -> datetime:
    ref = now()
    delay_sec = args.get("delay_seconds")
    delay_min = args.get("delay_minutes")
    if isinstance(delay_sec, (int, float)) and delay_sec > 0:
        return ref + timedelta(seconds=min(float(delay_sec), 86400 * 365))
    if isinstance(delay_min, (int, float)) and delay_min > 0:
        return ref + timedelta(minutes=min(float(delay_min), 60 * 24 * 365))
    raw_iso = str(args.get("due_at_iso") or "").strip()
    if raw_iso:
        normalized = raw_iso.replace("Z", "+00:00")
        parsed = datetime.fromisoformat(normalized)
        return _ensure_utc(parsed) or (ref + timedelta(minutes=15))
    return ref + timedelta(minutes=15)


def execute_personal_reminders_tool(
    sessions: sessionmaker,
    user_id: str,
    args: dict[str, Any],
) -> dict[str, Any]:
    op = str(args.get("operation") or "list").strip().lower()
    with sessions() as db:
        if op in {"create", "add"}:
            title = str(args.get("title") or "").strip()[:240]
            if not title:
                return {"error": "Le paramètre `title` est requis pour créer un rappel."}
            try:
                due_dt = _parse_due_datetime(args)
            except ValueError as exc:
                return {"error": f"Format de date `due_at_iso` invalide : {exc}"}
            rem = JarvisReminder(
                user_id=user_id,
                title=title,
                due_at=due_dt,
                status="pending",
            )
            db.add(rem)
            db.commit()
            db.refresh(rem)
            return {"status": "scheduled", "reminder": serialize_jarvis_reminder(rem)}

        if op in {"dismiss", "delete", "complete"}:
            rem_id = str(args.get("reminder_id") or "").strip()
            query = str(args.get("query") or args.get("title") or "").strip()
            target: JarvisReminder | None = None
            if rem_id:
                target = db.scalar(
                    select(JarvisReminder).where(
                        JarvisReminder.id == rem_id,
                        JarvisReminder.user_id == user_id,
                    )
                )
            elif query:
                target = db.scalar(
                    select(JarvisReminder)
                    .where(
                        JarvisReminder.user_id == user_id,
                        JarvisReminder.status == "pending",
                        JarvisReminder.title.ilike(f"%{query}%"),
                    )
                    .order_by(JarvisReminder.due_at.asc())
                )
            if target is None:
                return {"error": "Aucun rappel actif correspondant."}
            target.status = "dismissed"
            db.commit()
            return {"status": "dismissed", "title": target.title}

        rows = list(
            db.scalars(
                select(JarvisReminder)
                .where(JarvisReminder.user_id == user_id, JarvisReminder.status == "pending")
                .order_by(JarvisReminder.due_at.asc())
                .limit(20)
            )
        )
        return {
            "count": len(rows),
            "reminders": [serialize_jarvis_reminder(r) for r in rows],
        }


async def execute_system_status_tool(
    settings: Settings,
    sessions: sessionmaker,
    user_id: str,
) -> dict[str, Any]:
    """Diagnostic interne en lecture seule de monClair (aucun accès shell ni variable secrète)."""
    with sessions() as db:
        conv_count = db.scalar(select(func.count(Conversation.id)).where(Conversation.user_id == user_id)) or 0
        docs_count = db.scalar(select(func.count(VisualDocument.id)).where(VisualDocument.user_id == user_id)) or 0
        notes_count = db.scalar(select(func.count(JarvisNote.id)).where(JarvisNote.user_id == user_id)) or 0
        rem_count = (
            db.scalar(
                select(func.count(JarvisReminder.id)).where(
                    JarvisReminder.user_id == user_id,
                    JarvisReminder.status == "pending",
                )
            )
            or 0
        )
        courses_count = (
            db.scalar(
                select(func.count(FbTheme.id)).where(
                    FbTheme.user_id == user_id,
                    FbTheme.deleted_at.is_(None),
                )
            )
            or 0
        )
        lang_count = db.scalar(select(func.count(LanguageProfile.id)).where(LanguageProfile.user_id == user_id)) or 0
        code_count = db.scalar(select(func.count(CodeProfile.id)).where(CodeProfile.user_id == user_id)) or 0
        arena_count = db.scalar(select(func.count(ArenaDebate.id)).where(ArenaDebate.user_id == user_id)) or 0

    portfolios_count = 0
    wh_summary: dict[str, Any] = {"available": False}
    try:
        db_path = warehouse_db_path(settings)
        if db_path.exists():
            ov = await asyncio.to_thread(get_warehouse_overview, db_path)
            portfolios_count = len(await asyncio.to_thread(list_user_portfolios, db_path, user_id))
            wh_summary = {
                "available": True,
                "instruments_count": ov.get("total_instruments", ov.get("instruments_count", 0)),
                "with_fundamentals": ov.get("with_fundamentals", 0),
                "with_eod_bars": ov.get("with_eod_bars", 0),
                "last_sync_at": ov.get("last_sync_at"),
                "sync_running_now": is_sync_task_running(),
            }
    except Exception as exc:
        wh_summary = {"available": False, "detail": str(exc)[:140]}

    hermes_probe = await probe_hermes_gateway(settings)
    user_bg_tasks = JARVIS_TASK_MANAGER.list_for_user(user_id)
    running_bg = [t for t in user_bg_tasks if t["status"] == "running"]

    return {
        "database": "healthy",
        "offline_mode": is_offline_mode(settings),
        "user_workspace": {
            "conversations": int(conv_count),
            "visual_documents": int(docs_count),
            "jarvis_notes": int(notes_count),
            "pending_reminders": int(rem_count),
            "running_background_tasks": len(running_bg),
            "portfolios": int(portfolios_count),
            "courses_themes": int(courses_count),
            "language_profiles": int(lang_count),
            "code_profiles": int(code_count),
            "arena_debates": int(arena_count),
        },
        "finance_warehouse": wh_summary,
        "hermes_agent": {
            "enabled": bool(hermes_probe.get("enabled")),
            "mode": hermes_probe.get("mode"),
            "gateway_reachable": bool(hermes_probe.get("reachable")),
        },
        "web_search_enabled": bool(getattr(settings, "web_search_enabled", False)),
    }


async def execute_trigger_webhook_tool(
    sessions: sessionmaker,
    user_id: str,
    args: dict[str, Any],
    *,
    settings: Settings | None = None,
) -> dict[str, Any]:
    """Déclenche uniquement un webhook pré-enregistré via son `slug` (aucune URL libre)."""
    slug = str(args.get("slug") or "").strip().lower()
    if not slug:
        return {"error": "Le paramètre `slug` du webhook pré-enregistré est requis."}

    with sessions() as db:
        wh = db.scalar(
            select(JarvisWebhook).where(
                JarvisWebhook.user_id == user_id,
                JarvisWebhook.slug == slug,
            )
        )
        user_obj = db.scalar(select(User).where(User.id == user_id))
        if wh is None:
            return {
                "error": f"Aucun webhook nommé « {slug} » n'est enregistré.",
            }
        if not wh.enabled:
            return {"error": f"Le webhook « {slug} » est actuellement désactivé."}
        target_url = wh.target_url
        method = (wh.http_method or "POST").upper()
        header_name = wh.secret_header_name
        header_val = wh.secret_header_value
        wh_id = wh.id
        wh_label = wh.label
        is_admin = bool(getattr(user_obj, "is_admin", False))

    assert_online_provider(settings, "le déclenchement de webhook Jarvis")

    # Re-validation SSRF systématique juste avant l'appel sortant
    try:
        validate_web_url(target_url, allow_private=is_admin, resolve_dns=True)
    except HTTPException as exc:
        return {"error": f"Webhook bloqué par la politique de sécurité réseau : {exc.detail}"}

    raw_payload = args.get("payload")
    body_obj: dict[str, Any] = {
        "source": "clair_jarvis",
        "slug": slug,
        "triggered_at": now().isoformat(),
        "data": raw_payload if isinstance(raw_payload, dict) else {"message": str(raw_payload or "")[:1000]},
    }
    encoded = json.dumps(body_obj, ensure_ascii=False)
    if len(encoded) > _MAX_WEBHOOK_PAYLOAD_CHARS:
        return {"error": "La charge utile JSON du webhook dépasse la taille maximale autorisée (8 Ko)."}

    headers = {"User-Agent": "monClair-Jarvis-Webhook/1.0"}
    if header_name and header_val:
        clean_hn = header_name.strip()
        clean_hv = header_val.strip()
        forbidden_hdrs = {"host", "content-length", "transfer-encoding", "connection", "upgrade", "te", "trailer"}
        if (
            "\r" in clean_hn
            or "\n" in clean_hn
            or "\r" in clean_hv
            or "\n" in clean_hv
            or clean_hn.lower() in forbidden_hdrs
        ):
            return {"error": "Nom ou valeur d'en-tête HTTP réservé ou invalide sur ce webhook."}
        headers[clean_hn] = clean_hv

    try:
        async with httpx.AsyncClient(timeout=_WEBHOOK_TIMEOUT, follow_redirects=False) as client:
            req_kwargs: dict[str, Any] = {"headers": headers}
            if method != "GET":
                headers["Content-Type"] = "application/json"
                req_kwargs["content"] = encoded.encode("utf-8")
            async with client.stream(method if method == "GET" else "POST", target_url, **req_kwargs) as resp:
                _verify_connected_peer_ip(resp, allow_private=is_admin)
                status_code = int(resp.status_code)
                chunks: list[bytes] = []
                total_read = 0
                async for chunk in resp.aiter_bytes():
                    if not chunk:
                        continue
                    remaining = 4096 - total_read
                    if remaining <= 0:
                        break
                    chunks.append(chunk[:remaining])
                    total_read += len(chunks[-1])
                raw_text = b"".join(chunks).decode("utf-8", errors="replace")
    except HTTPException as exc:
        return {"error": f"Webhook bloqué par la politique de sécurité réseau : {exc.detail}"}
    except httpx.TimeoutException:
        return {"error": f"Le webhook « {wh_label} » n'a pas répondu dans le délai imparti (8 s)."}
    except httpx.HTTPError as exc:
        return {"error": f"Impossible de joindre le webhook « {wh_label} » ({type(exc).__name__})."}

    with sessions() as db:
        wh_row = db.scalar(select(JarvisWebhook).where(JarvisWebhook.id == wh_id))
        if wh_row is not None:
            wh_row.last_triggered_at = now()
            wh_row.last_status_code = status_code
            db.commit()

    snippet = raw_text[:400]
    return {
        "status": "triggered" if 200 <= status_code < 300 else "http_error",
        "webhook": wh_label,
        "slug": slug,
        "http_status": status_code,
        "response_preview": snippet,
    }
