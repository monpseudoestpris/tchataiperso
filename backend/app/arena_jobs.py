"""Exécuteur de tâches asynchrones en arrière-plan pour le Studio « Arène de Réflexion ».

Permet aux débats (rounds successifs & verdict) de continuer sur le serveur même si
l'utilisateur ferme la modale, change d'onglet ou passe à autre chose.
Les clients SSE peuvent se détacher et se ré-attacher à volonté via `subscribe()`.
"""

from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass, field
from typing import Any, AsyncIterator
from uuid import uuid4

from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload, sessionmaker

from .arena_engine import MAX_ROUNDS, MIN_SEATS, stream_arena_round, stream_arena_verdict
from .arena_models import ArenaDebate, ArenaTurn, ArenaVerdict
from .config import Settings
from .models import now


def serialize_arena_verdict(verdict: ArenaVerdict) -> dict[str, Any]:
    return {
        "id": verdict.id,
        "debate_id": verdict.debate_id,
        "verdict_index": verdict.verdict_index,
        "round_number": verdict.round_number,
        "model": verdict.model,
        "reasoning_effort": verdict.reasoning_effort,
        "thinking": verdict.thinking,
        "content": verdict.content,
        "duration_ms": verdict.duration_ms,
        "created_at": verdict.created_at.isoformat() if verdict.created_at else "",
    }


def persist_arena_verdict(
    db: Session,
    target: ArenaDebate,
    *,
    user_id: str,
    model: str,
    reasoning_effort: str,
    thinking: str,
    content: str,
    duration_ms: int = 0,
) -> dict[str, Any]:
    """Persiste un nouveau verdict dans `arena_verdicts` (avec rétro-migration legacy et dual-write)."""
    existing_count = db.scalar(
        select(func.count(ArenaVerdict.id)).where(
            ArenaVerdict.debate_id == target.id,
            ArenaVerdict.user_id == user_id,
        )
    ) or 0

    # Si un ancien débat possédait un verdict uniquement dans les colonnes scalaires, le préserver en #1
    if existing_count == 0 and (target.verdict_content or "").strip():
        legacy_row = ArenaVerdict(
            id=str(uuid4()),
            user_id=user_id,
            debate_id=target.id,
            verdict_index=1,
            round_number=int(target.current_round or 1),
            model=str(target.verdict_model or target.judge_model or ""),
            reasoning_effort="high",
            thinking=str(target.verdict_thinking or ""),
            content=str(target.verdict_content or ""),
            duration_ms=0,
            created_at=target.updated_at or target.created_at or now(),
        )
        db.add(legacy_row)
        db.flush()

    max_index = db.scalar(
        select(func.coalesce(func.max(ArenaVerdict.verdict_index), 0)).where(
            ArenaVerdict.debate_id == target.id,
            ArenaVerdict.user_id == user_id,
        )
    ) or 0

    row = ArenaVerdict(
        id=str(uuid4()),
        user_id=user_id,
        debate_id=target.id,
        verdict_index=int(max_index) + 1,
        round_number=int(target.current_round or 1),
        model=model,
        reasoning_effort=reasoning_effort or "high",
        thinking=thinking,
        content=content,
        duration_ms=max(0, int(duration_ms or 0)),
        created_at=now(),
    )
    db.add(row)
    target.verdict_content = content
    target.verdict_thinking = thinking
    target.verdict_model = model
    target.status = "completed"
    target.updated_at = now()
    db.commit()
    db.refresh(row)
    return serialize_arena_verdict(row)

_logger = logging.getLogger("clair.arena.jobs")

_MAX_SUBSCRIBER_QUEUE = 512


@dataclass
class ActiveArenaJob:
    job_id: str
    debate_id: str
    user_id: str
    kind: str  # "rounds" | "verdict"
    task: asyncio.Task[None] | None = None
    status_message: str = "Initialisation…"
    current_round: int | None = None
    live_seats: dict[str, dict[str, Any]] = field(default_factory=dict)
    live_verdict: dict[str, Any] | None = None
    subscribers: set[asyncio.Queue[dict[str, Any]]] = field(default_factory=set)
    finished: bool = False

    def snapshot(self) -> dict[str, Any]:
        return {
            "type": "snapshot",
            "job_id": self.job_id,
            "debate_id": self.debate_id,
            "kind": self.kind,
            "status_message": self.status_message,
            "round_number": self.current_round,
            "live_seats": {k: dict(v) for k, v in self.live_seats.items()},
            "live_verdict": dict(self.live_verdict) if self.live_verdict else None,
        }

    def broadcast(self, event: dict[str, Any]) -> None:
        dead: list[asyncio.Queue[dict[str, Any]]] = []
        for q in list(self.subscribers):
            try:
                q.put_nowait(event)
            except asyncio.QueueFull:
                dead.append(q)
        for q in dead:
            self.subscribers.discard(q)


class ArenaJobManager:
    """Registre par débat des tâches Arène actives en arrière-plan."""

    def __init__(self) -> None:
        self._jobs: dict[str, ActiveArenaJob] = {}

    def get_active(self, debate_id: str, user_id: str) -> ActiveArenaJob | None:
        job = self._jobs.get(debate_id)
        if not job or job.user_id != user_id:
            return None
        if job.finished or (job.task is not None and job.task.done()):
            return None
        return job

    def get_running_summary_map(self, user_id: str) -> dict[str, str]:
        result: dict[str, str] = {}
        for debate_id, job in list(self._jobs.items()):
            if job.user_id == user_id and not job.finished and job.task is not None and not job.task.done():
                result[debate_id] = job.status_message
        return result

    def count_active(self) -> int:
        return sum(
            1
            for job in list(self._jobs.values())
            if not job.finished and job.task is not None and not job.task.done()
        )

    async def cancel_all(self, *, timeout_seconds: float = 5.0) -> int:
        """Annule coopérativement tous les jobs Arène actifs (les basculant en `paused`) avant arrêt."""
        current_loop = asyncio.get_running_loop()
        tasks_to_wait: list[asyncio.Task[None]] = []
        cancelled = 0
        for job in list(self._jobs.values()):
            task = job.task
            if job.finished or task is None or task.done():
                continue
            cancelled += 1
            if task.get_loop() is current_loop:
                task.cancel()
                tasks_to_wait.append(task)
        if tasks_to_wait:
            await asyncio.wait(tasks_to_wait, timeout=max(0.5, timeout_seconds))
        return cancelled

    def start_rounds_job(
        self,
        *,
        debate_id: str,
        user_id: str,
        settings: Settings,
        sessions: sessionmaker,
        rounds_count: int,
        user_directive: str,
        execution_mode: str,
    ) -> ActiveArenaJob:
        existing = self.get_active(debate_id, user_id)
        if existing is not None:
            return existing

        job = ActiveArenaJob(
            job_id=str(uuid4()),
            debate_id=debate_id,
            user_id=user_id,
            kind="rounds",
            status_message="Lancement du débat en arrière-plan…",
        )
        self._jobs[debate_id] = job
        job.task = asyncio.create_task(
            self._run_rounds_worker(
                job=job,
                settings=settings,
                sessions=sessions,
                rounds_count=max(1, min(rounds_count, MAX_ROUNDS)),
                user_directive=user_directive.strip(),
                execution_mode=execution_mode,
            )
        )
        return job

    def start_verdict_job(
        self,
        *,
        debate_id: str,
        user_id: str,
        settings: Settings,
        sessions: sessionmaker,
        judge_model: str,
        reasoning_effort: str,
    ) -> ActiveArenaJob:
        existing = self.get_active(debate_id, user_id)
        if existing is not None:
            return existing

        job = ActiveArenaJob(
            job_id=str(uuid4()),
            debate_id=debate_id,
            user_id=user_id,
            kind="verdict",
            status_message="Délibération du Juge en cours…",
        )
        self._jobs[debate_id] = job
        job.task = asyncio.create_task(
            self._run_verdict_worker(
                job=job,
                settings=settings,
                sessions=sessions,
                judge_model=judge_model,
                reasoning_effort=reasoning_effort,
            )
        )
        return job

    async def stop_job(self, debate_id: str, user_id: str) -> bool:
        job = self.get_active(debate_id, user_id)
        if job is None or job.task is None:
            return False
        job.task.cancel()
        try:
            await job.task
        except asyncio.CancelledError:
            pass
        return True

    async def subscribe(self, debate_id: str, user_id: str) -> AsyncIterator[dict[str, Any]]:
        job = self.get_active(debate_id, user_id)
        if job is None:
            yield {"type": "idle", "debate_id": debate_id}
            return

        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=_MAX_SUBSCRIBER_QUEUE)
        job.subscribers.add(queue)
        try:
            yield job.snapshot()
            while True:
                try:
                    event = await asyncio.wait_for(queue.get(), timeout=2.0)
                except asyncio.TimeoutError:
                    if job.finished or (job.task is not None and job.task.done()):
                        yield {"type": "job_done", "debate_id": debate_id}
                        return
                    yield {"type": "ping"}
                    continue
                yield event
                if event.get("type") in {"job_done", "job_cancelled", "job_error"}:
                    return
        finally:
            job.subscribers.discard(queue)

    async def _run_rounds_worker(
        self,
        *,
        job: ActiveArenaJob,
        settings: Settings,
        sessions: sessionmaker,
        rounds_count: int,
        user_directive: str,
        execution_mode: str,
    ) -> None:
        debate_id = job.debate_id
        user_id = job.user_id
        try:
            for step in range(rounds_count):
                with sessions() as db:
                    debate = db.scalar(
                        select(ArenaDebate)
                        .options(selectinload(ArenaDebate.turns))
                        .where(ArenaDebate.id == debate_id, ArenaDebate.user_id == user_id)
                    )
                    if not debate:
                        break
                    next_round = int(debate.current_round or 0) + 1
                    if next_round > MAX_ROUNDS:
                        break
                    seats = list(debate.seats_json or [])
                    if len(seats) < MIN_SEATS:
                        break
                    topic = debate.topic
                    context_code = debate.context_code or ""
                    attachments = list(debate.attachments_json or [])
                    preset_kind = debate.preset_kind or "algorithm"
                    default_effort = debate.default_reasoning_effort or "medium"
                    web_search_enabled = bool(debate.web_search_enabled)
                    existing_web_sources = list(debate.web_sources_json or [])
                    prior_turns = [
                        {
                            "id": t.id,
                            "debate_id": t.debate_id,
                            "round_number": t.round_number,
                            "seat_id": t.seat_id,
                            "seat_index": t.seat_index,
                            "seat_label": t.seat_label,
                            "model": t.model,
                            "posture": t.posture,
                            "reasoning_effort": t.reasoning_effort,
                            "user_directive": t.user_directive,
                            "thinking": t.thinking,
                            "content": t.content,
                            "stance_badge": t.stance_badge,
                            "duration_ms": t.duration_ms,
                            "error_message": t.error_message,
                        }
                        for t in (debate.turns or [])
                    ]
                    debate.status = "running"
                    debate.updated_at = now()
                    db.commit()

                job.current_round = next_round
                job.live_seats = {}
                step_directive = user_directive if step == 0 else ""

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
                    user_directive=step_directive,
                    execution_mode=execution_mode,
                ):
                    ev_type = event.get("type")
                    if ev_type == "status":
                        job.status_message = str(event.get("message") or "")
                        job.broadcast(event)
                    elif ev_type == "web_sources":
                        job.broadcast(event)
                    elif ev_type == "seat_start":
                        sid = str(event["seat_id"])
                        job.live_seats[sid] = {
                            "seat_id": sid,
                            "seat_index": int(event["seat_index"]),
                            "seat_label": str(event["seat_label"]),
                            "model": str(event["model"]),
                            "posture": str(event["posture"]),
                            "reasoning_effort": str(event["reasoning_effort"]),
                            "thinking": "",
                            "content": "",
                            "done": False,
                            "stance_badge": "initial" if next_round == 1 and int(event["seat_index"]) == 0 else "maintains",
                            "duration_ms": 0,
                            "error_message": "",
                        }
                        job.broadcast(event)
                    elif ev_type == "seat_thought":
                        sid = str(event["seat_id"])
                        if sid in job.live_seats:
                            job.live_seats[sid]["thinking"] += str(event.get("text") or "")
                        job.broadcast(event)
                    elif ev_type == "seat_delta":
                        sid = str(event["seat_id"])
                        if sid in job.live_seats:
                            job.live_seats[sid]["content"] += str(event.get("text") or "")
                        job.broadcast(event)
                    elif ev_type == "seat_done":
                        sid = str(event["seat_id"])
                        if sid in job.live_seats:
                            job.live_seats[sid].update(
                                {
                                    "done": True,
                                    "content": str(event.get("content") or ""),
                                    "thinking": str(event.get("thinking") or ""),
                                    "stance_badge": str(event.get("stance_badge") or "initial"),
                                    "duration_ms": int(event.get("duration_ms") or 0),
                                    "error_message": str(event.get("error_message") or ""),
                                }
                            )
                        job.broadcast(event)
                    elif ev_type == "seat_error":
                        sid = str(event["seat_id"])
                        if sid in job.live_seats:
                            job.live_seats[sid].update(
                                {
                                    "done": True,
                                    "error_message": str(event.get("error") or ""),
                                    "duration_ms": int(event.get("duration_ms") or 0),
                                }
                            )
                        job.broadcast(event)
                    elif ev_type == "round_done":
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
                                    saved_turns.append(
                                        {
                                            "id": row.id,
                                            "debate_id": row.debate_id,
                                            "round_number": row.round_number,
                                            "seat_id": row.seat_id,
                                            "seat_index": row.seat_index,
                                            "seat_label": row.seat_label,
                                            "model": row.model,
                                            "posture": row.posture,
                                            "reasoning_effort": row.reasoning_effort,
                                            "user_directive": row.user_directive,
                                            "thinking": row.thinking,
                                            "content": row.content,
                                            "stance_badge": row.stance_badge,
                                            "duration_ms": row.duration_ms,
                                            "error_message": row.error_message,
                                            "created_at": row.created_at.isoformat() if row.created_at else "",
                                        }
                                    )
                                target.current_round = next_round
                                target.web_sources_json = final_sources
                                target.status = "running" if step + 1 < rounds_count else "paused"
                                target.updated_at = now()
                                db.commit()
                        job.live_seats = {}
                        job.broadcast(
                            {
                                "type": "round_done",
                                "round_number": next_round,
                                "turns": saved_turns,
                                "web_sources": final_sources,
                            }
                        )

            job.broadcast({"type": "job_done", "debate_id": debate_id})
        except asyncio.CancelledError:
            with sessions() as db:
                target = db.scalar(
                    select(ArenaDebate).where(ArenaDebate.id == debate_id, ArenaDebate.user_id == user_id)
                )
                if target and target.status == "running":
                    target.status = "paused"
                    target.updated_at = now()
                    db.commit()
            job.broadcast({"type": "job_cancelled", "debate_id": debate_id})
            raise
        except Exception as exc:
            _logger.exception("Erreur job Arène %s: %s", debate_id, exc)
            with sessions() as db:
                target = db.scalar(
                    select(ArenaDebate).where(ArenaDebate.id == debate_id, ArenaDebate.user_id == user_id)
                )
                if target and target.status == "running":
                    target.status = "paused"
                    target.updated_at = now()
                    db.commit()
            job.broadcast({"type": "job_error", "message": "Erreur lors de l'exécution du débat."})
        finally:
            job.finished = True
            if self._jobs.get(debate_id) is job:
                self._jobs.pop(debate_id, None)

    async def _run_verdict_worker(
        self,
        *,
        job: ActiveArenaJob,
        settings: Settings,
        sessions: sessionmaker,
        judge_model: str,
        reasoning_effort: str,
    ) -> None:
        debate_id = job.debate_id
        user_id = job.user_id
        try:
            with sessions() as db:
                debate = db.scalar(
                    select(ArenaDebate)
                    .options(selectinload(ArenaDebate.turns))
                    .where(ArenaDebate.id == debate_id, ArenaDebate.user_id == user_id)
                )
                if not debate or not debate.turns:
                    job.broadcast({"type": "job_done", "debate_id": debate_id})
                    return
                topic = debate.topic
                context_code = debate.context_code or ""
                attachments = list(debate.attachments_json or [])
                web_sources = list(debate.web_sources_json or [])
                all_turns = [
                    {
                        "round_number": t.round_number,
                        "seat_label": t.seat_label,
                        "model": t.model,
                        "stance_badge": t.stance_badge,
                        "content": t.content,
                    }
                    for t in debate.turns
                ]
                resolved_judge = judge_model.strip() or debate.judge_model.strip() or settings.default_model
                debate.status = "running"
                debate.updated_at = now()
                db.commit()

            job.live_verdict = {"running": True, "model": resolved_judge, "thinking": "", "content": ""}

            async for event in stream_arena_verdict(
                settings,
                topic=topic,
                context_code=context_code,
                attachments=attachments,
                web_sources=web_sources,
                all_turns=all_turns,
                judge_model=resolved_judge,
                reasoning_effort=reasoning_effort,
            ):
                ev_type = event.get("type")
                if ev_type == "verdict_start":
                    job.live_verdict = {
                        "running": True,
                        "model": str(event.get("model") or resolved_judge),
                        "thinking": "",
                        "content": "",
                    }
                    job.broadcast(event)
                elif ev_type == "verdict_thought":
                    if job.live_verdict is not None:
                        job.live_verdict["thinking"] += str(event.get("text") or "")
                    job.broadcast(event)
                elif ev_type == "verdict_delta":
                    if job.live_verdict is not None:
                        job.live_verdict["content"] += str(event.get("text") or "")
                    job.broadcast(event)
                elif ev_type == "verdict_done":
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
                                model=str(event.get("model") or resolved_judge),
                                reasoning_effort=str(event.get("reasoning_effort") or reasoning_effort or "high"),
                                thinking=str(event.get("thinking") or ""),
                                content=str(event.get("content") or ""),
                                duration_ms=int(event.get("duration_ms") or 0),
                            )
                    job.live_verdict = None
                    broadcast_ev = dict(event)
                    if saved_verdict is not None:
                        broadcast_ev["verdict"] = saved_verdict
                    job.broadcast(broadcast_ev)

            job.broadcast({"type": "job_done", "debate_id": debate_id})
        except asyncio.CancelledError:
            with sessions() as db:
                target = db.scalar(
                    select(ArenaDebate).where(ArenaDebate.id == debate_id, ArenaDebate.user_id == user_id)
                )
                if target and target.status == "running":
                    target.status = "paused"
                    target.updated_at = now()
                    db.commit()
            job.broadcast({"type": "job_cancelled", "debate_id": debate_id})
            raise
        except Exception as exc:
            _logger.exception("Erreur job verdict Arène %s: %s", debate_id, exc)
            with sessions() as db:
                target = db.scalar(
                    select(ArenaDebate).where(ArenaDebate.id == debate_id, ArenaDebate.user_id == user_id)
                )
                if target and target.status == "running":
                    target.status = "paused"
                    target.updated_at = now()
                    db.commit()
            job.broadcast({"type": "job_error", "message": "Erreur lors de la génération du verdict."})
        finally:
            job.finished = True
            if self._jobs.get(debate_id) is job:
                self._jobs.pop(debate_id, None)


arena_jobs = ArenaJobManager()
