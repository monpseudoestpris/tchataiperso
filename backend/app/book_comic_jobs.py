"""Orchestrateur asynchrone en arrière-plan pour la génération des présentations BD Nano Banana 3.

Permet de changer d'onglet interne, d'onglet navigateur ou de recharger la page sans jamais
interrompre le dessin des planches : chaque planche est persistée en base et sur disque au fur
et à mesure (`job_status = 'running' | 'ready' | 'error'`, `pages_done / pages_total`).
"""

from __future__ import annotations

import asyncio
import logging
from typing import Any

from .book_backup import backup_user_books_to_disk
from .book_comic import (
    COMIC_IMAGE_PRIMARY_MODEL,
    COMIC_INTER_PAGE_DELAY_SECONDS,
    compile_comic_page_prompt,
    generate_book_comic_storyboard,
    review_book_comic_storyboard,
    _render_single_banana3_image,
    _save_page_image,
)
from .book_store import get_book_sheet, update_book_comic_presentation
from .models import now
from .offline_mode import OfflineModeError

_logger = logging.getLogger("uvicorn.error")

# Registre mono-processus des tâches BD actives, indexées par `sheet_id`.
_ACTIVE_COMIC_TASKS: dict[str, asyncio.Task[None]] = {}


def is_comic_job_running(sheet_id: str) -> bool:
    task = _ACTIVE_COMIC_TASKS.get(sheet_id)
    return task is not None and not task.done()


def cancel_comic_job(sheet_id: str) -> None:
    task = _ACTIVE_COMIC_TASKS.pop(sheet_id, None)
    if task is not None and not task.done():
        task.cancel()


def cancel_all_comic_jobs() -> int:
    count = 0
    for sheet_id in list(_ACTIVE_COMIC_TASKS):
        task = _ACTIVE_COMIC_TASKS.pop(sheet_id, None)
        if task is not None and not task.done():
            task.cancel()
            count += 1
    return count


def _extract_summary_text(sheet: Any) -> str:
    summary_obj = sheet.summary_json or {}
    parts: list[str] = []
    if summary_obj.get("overview"):
        parts.append(str(summary_obj["overview"]))
    for ch in summary_obj.get("chapters") or []:
        if isinstance(ch, dict):
            parts.append(f"{ch.get('number', '')} {ch.get('title', '')}: {ch.get('summary', '')}")
    for pg in summary_obj.get("pages") or []:
        if isinstance(pg, dict):
            parts.append(f"Page {pg.get('page_number', '')}: {pg.get('content', '')}")
    return "\n".join(parts) or sheet.personal_notes or sheet.title


def _persist_comic_state(
    sessions_factory: Any,
    settings: Any,
    user_id: str,
    sheet_id: str,
    comic_data: dict[str, Any],
    *,
    backup_reason: str | None = None,
) -> bool:
    with sessions_factory() as db:
        sheet = get_book_sheet(db, user_id, sheet_id)
        if sheet is None:
            return False
        update_book_comic_presentation(db, sheet, comic_data)
        if backup_reason:
            try:
                backup_user_books_to_disk(db, user_id, settings, reason=backup_reason)
            except OSError:
                pass
        return True


async def _run_full_comic_job(
    sessions_factory: Any,
    settings: Any,
    *,
    user_id: str,
    sheet_id: str,
    pages_count: int,
    style_id: str,
    aspect_ratio: str,
) -> None:
    try:
        with sessions_factory() as db:
            sheet = get_book_sheet(db, user_id, sheet_id)
            if sheet is None:
                return
            book_title = sheet.title
            book_author = sheet.author or ""
            summary_text = _extract_summary_text(sheet)
            characters = list(sheet.characters_json or [])
            places = list(sheet.places_json or [])

        storyboard = await generate_book_comic_storyboard(
            settings,
            book_title=book_title,
            book_author=book_author,
            summary_text=summary_text,
            characters=characters,
            places=places,
            pages_count=pages_count,
            style_id=style_id,
            aspect_ratio=aspect_ratio,
        )
        # Étape 2 : Agent Relecteur & Directeur Artistique avant dessin
        storyboard["job_status"] = "running"
        storyboard["job_stage"] = "reviewing"
        storyboard["pages_done"] = 0
        storyboard["pages_total"] = len(storyboard.get("pages") or [])
        storyboard["job_error"] = None
        if not _persist_comic_state(sessions_factory, settings, user_id, sheet_id, storyboard):
            return

        storyboard = await review_book_comic_storyboard(
            settings,
            book_title=book_title,
            book_author=book_author,
            style_id=style_id,
            aspect_ratio=aspect_ratio,
            storyboard=storyboard,
        )
        pages = storyboard.get("pages") if isinstance(storyboard.get("pages"), list) else []
        storyboard["job_status"] = "running"
        storyboard["job_stage"] = "rendering"
        storyboard["pages_done"] = 0
        storyboard["pages_total"] = len(pages)
        storyboard["job_error"] = None
        if not _persist_comic_state(sessions_factory, settings, user_id, sheet_id, storyboard):
            return

        visual_bible = str(storyboard.get("visual_bible") or "")
        is_demo = bool(getattr(settings, "demo_mode", False))
        done_count = 0
        for idx, page in enumerate(pages):
            if not isinstance(page, dict):
                continue
            if idx > 0 and not is_demo:
                await asyncio.sleep(COMIC_INTER_PAGE_DELAY_SECONDS)
            pnum = int(page.get("page_number") or 0)
            prompt = compile_comic_page_prompt(
                book_title=book_title,
                book_author=book_author,
                style_id=style_id,
                aspect_ratio=aspect_ratio,
                visual_bible=visual_bible,
                page=page,
            )
            try:
                img_bytes, mime = await _render_single_banana3_image(
                    settings,
                    prompt,
                    aspect_ratio=aspect_ratio,
                )
                url = _save_page_image(settings, user_id, sheet_id, pnum, img_bytes, mime)
                page["image_url"] = f"{url}?v={int(now().timestamp())}"
                page["status"] = "ready"
                page["error"] = None
            except OfflineModeError as exc:
                page["status"] = "error"
                page["error"] = str(exc)[:300]
                storyboard["job_status"] = "error"
                storyboard["job_stage"] = "error"
                storyboard["job_error"] = str(exc)[:300]
                _persist_comic_state(sessions_factory, settings, user_id, sheet_id, storyboard, backup_reason="comic_offline")
                return
            except Exception as exc:
                page["status"] = "error"
                page["error"] = str(exc)[:300]

            done_count = sum(1 for p in pages if isinstance(p, dict) and p.get("status") == "ready")
            storyboard["pages_done"] = done_count
            storyboard["updated_at"] = now().isoformat()
            if not _persist_comic_state(sessions_factory, settings, user_id, sheet_id, storyboard):
                return

        # Passe de rattrapage automatique des planches éventuellement en erreur
        failed_pages = [p for p in pages if isinstance(p, dict) and p.get("status") == "error"]
        if failed_pages:
            if not is_demo:
                await asyncio.sleep(6.0)
            for idx, page in enumerate(failed_pages):
                if idx > 0 and not is_demo:
                    await asyncio.sleep(COMIC_INTER_PAGE_DELAY_SECONDS)
                pnum = int(page.get("page_number") or 0)
                prompt = compile_comic_page_prompt(
                    book_title=book_title,
                    book_author=book_author,
                    style_id=style_id,
                    aspect_ratio=aspect_ratio,
                    visual_bible=visual_bible,
                    page=page,
                )
                try:
                    img_bytes, mime = await _render_single_banana3_image(
                        settings,
                        prompt,
                        aspect_ratio=aspect_ratio,
                    )
                    url = _save_page_image(settings, user_id, sheet_id, pnum, img_bytes, mime)
                    page["image_url"] = f"{url}?v={int(now().timestamp())}"
                    page["status"] = "ready"
                    page["error"] = None
                except OfflineModeError as exc:
                    page["status"] = "error"
                    page["error"] = str(exc)[:300]
                    break
                except Exception as exc:
                    page["status"] = "error"
                    page["error"] = str(exc)[:300]
                storyboard["pages_done"] = sum(
                    1 for p in pages if isinstance(p, dict) and p.get("status") == "ready"
                )
                storyboard["updated_at"] = now().isoformat()
                if not _persist_comic_state(sessions_factory, settings, user_id, sheet_id, storyboard):
                    return

        remaining_errors = sum(1 for p in pages if isinstance(p, dict) and p.get("status") == "error")
        storyboard["pages_done"] = sum(1 for p in pages if isinstance(p, dict) and p.get("status") == "ready")
        storyboard["job_status"] = "ready"
        storyboard["job_stage"] = "done"
        storyboard["job_error"] = (
            f"{remaining_errors} planche(s) n'ont pas pu être dessinées (vous pouvez les relancer en 1 clic)."
            if remaining_errors > 0
            else None
        )
        storyboard["updated_at"] = now().isoformat()
        _persist_comic_state(sessions_factory, settings, user_id, sheet_id, storyboard, backup_reason="comic_generate")
    except asyncio.CancelledError:
        raise
    except Exception as exc:
        _logger.warning("Tâche BD async échouée pour sheet=%s : %s", sheet_id, exc)
        with sessions_factory() as db:
            sheet = get_book_sheet(db, user_id, sheet_id)
            if sheet is not None:
                cur = dict((sheet.summary_json or {}).get("comic_presentation") or {})
                cur["job_status"] = "error"
                cur["job_stage"] = "error"
                cur["job_error"] = str(exc)[:300]
                cur["updated_at"] = now().isoformat()
                update_book_comic_presentation(db, sheet, cur)
    finally:
        _ACTIVE_COMIC_TASKS.pop(sheet_id, None)


async def _run_single_page_regen_job(
    sessions_factory: Any,
    settings: Any,
    *,
    user_id: str,
    sheet_id: str,
    page_number: int,
    revision_note: str,
) -> None:
    try:
        with sessions_factory() as db:
            sheet = get_book_sheet(db, user_id, sheet_id)
            if sheet is None:
                return
            book_title = sheet.title
            book_author = sheet.author or ""
            comic_data = dict((sheet.summary_json or {}).get("comic_presentation") or {})

        pages = comic_data.get("pages") if isinstance(comic_data.get("pages"), list) else []
        target_page = next((p for p in pages if isinstance(p, dict) and int(p.get("page_number") or 0) == page_number), None)
        if target_page is None:
            return

        prompt = compile_comic_page_prompt(
            book_title=book_title,
            book_author=book_author,
            style_id=str(comic_data.get("style") or "franco_belge"),
            aspect_ratio=str(comic_data.get("aspect_ratio") or "16:9"),
            visual_bible=str(comic_data.get("visual_bible") or ""),
            page=target_page,
            revision_note=revision_note,
        )
        try:
            img_bytes, mime = await _render_single_banana3_image(
                settings,
                prompt,
                aspect_ratio=str(comic_data.get("aspect_ratio") or "16:9"),
            )
            url = _save_page_image(settings, user_id, sheet_id, page_number, img_bytes, mime)
            target_page["image_url"] = f"{url}?v={int(now().timestamp())}"
            target_page["status"] = "ready"
            target_page["error"] = None
            comic_data["job_status"] = "ready"
            comic_data["job_stage"] = "done"
            comic_data["job_error"] = None
        except Exception as exc:
            target_page["status"] = "error"
            target_page["error"] = str(exc)[:300]
            comic_data["job_status"] = "error"
            comic_data["job_stage"] = "error"
            comic_data["job_error"] = str(exc)[:300]

        comic_data["updated_at"] = now().isoformat()
        _persist_comic_state(sessions_factory, settings, user_id, sheet_id, comic_data, backup_reason="comic_regen_page")
    except asyncio.CancelledError:
        raise
    finally:
        _ACTIVE_COMIC_TASKS.pop(sheet_id, None)


def start_book_comic_job(
    sessions_factory: Any,
    settings: Any,
    *,
    user_id: str,
    sheet_id: str,
    pages_count: int,
    style_id: str,
    aspect_ratio: str,
) -> dict[str, Any]:
    """Démarre la génération BD en tâche de fond asyncio et retourne l'état initial `running`."""
    cancel_comic_job(sheet_id)
    initial_state: dict[str, Any] = {
        "style": style_id,
        "aspect_ratio": aspect_ratio,
        "model": COMIC_IMAGE_PRIMARY_MODEL,
        "visual_bible": "",
        "pages": [],
        "job_status": "running",
        "job_stage": "storyboard",
        "pages_done": 0,
        "pages_total": pages_count,
        "job_error": None,
        "generated_at": now().isoformat(),
        "updated_at": now().isoformat(),
    }
    _persist_comic_state(sessions_factory, settings, user_id, sheet_id, initial_state)
    task = asyncio.create_task(
        _run_full_comic_job(
            sessions_factory,
            settings,
            user_id=user_id,
            sheet_id=sheet_id,
            pages_count=pages_count,
            style_id=style_id,
            aspect_ratio=aspect_ratio,
        )
    )
    _ACTIVE_COMIC_TASKS[sheet_id] = task
    return initial_state


def start_book_comic_page_regen_job(
    sessions_factory: Any,
    settings: Any,
    *,
    user_id: str,
    sheet_id: str,
    page_number: int,
    revision_note: str,
    existing_comic: dict[str, Any],
) -> dict[str, Any]:
    """Démarre la régénération d'une seule planche BD en arrière-plan."""
    cancel_comic_job(sheet_id)
    comic_copy = dict(existing_comic)
    pages = [dict(p) if isinstance(p, dict) else p for p in (comic_copy.get("pages") or [])]
    for p in pages:
        if isinstance(p, dict) and int(p.get("page_number") or 0) == page_number:
            p["status"] = "pending"
            p["error"] = None
    comic_copy["pages"] = pages
    comic_copy["job_status"] = "running"
    comic_copy["job_stage"] = f"regen_page_{page_number}"
    comic_copy["job_error"] = None
    comic_copy["updated_at"] = now().isoformat()
    _persist_comic_state(sessions_factory, settings, user_id, sheet_id, comic_copy)

    task = asyncio.create_task(
        _run_single_page_regen_job(
            sessions_factory,
            settings,
            user_id=user_id,
            sheet_id=sheet_id,
            page_number=page_number,
            revision_note=revision_note,
        )
    )
    _ACTIVE_COMIC_TASKS[sheet_id] = task
    return comic_copy


async def _run_retry_failed_pages_job(
    sessions_factory: Any,
    settings: Any,
    *,
    user_id: str,
    sheet_id: str,
) -> None:
    try:
        with sessions_factory() as db:
            sheet = get_book_sheet(db, user_id, sheet_id)
            if sheet is None:
                return
            book_title = sheet.title
            book_author = sheet.author or ""
            comic_data = dict((sheet.summary_json or {}).get("comic_presentation") or {})

        pages = comic_data.get("pages") if isinstance(comic_data.get("pages"), list) else []
        style_id = str(comic_data.get("style") or "franco_belge")
        aspect_ratio = str(comic_data.get("aspect_ratio") or "16:9")
        visual_bible = str(comic_data.get("visual_bible") or "")
        is_demo = bool(getattr(settings, "demo_mode", False))

        targets = [p for p in pages if isinstance(p, dict) and p.get("status") != "ready"]
        for idx, page in enumerate(targets):
            if idx > 0 and not is_demo:
                await asyncio.sleep(COMIC_INTER_PAGE_DELAY_SECONDS)
            pnum = int(page.get("page_number") or 0)
            prompt = compile_comic_page_prompt(
                book_title=book_title,
                book_author=book_author,
                style_id=style_id,
                aspect_ratio=aspect_ratio,
                visual_bible=visual_bible,
                page=page,
            )
            try:
                img_bytes, mime = await _render_single_banana3_image(
                    settings,
                    prompt,
                    aspect_ratio=aspect_ratio,
                )
                url = _save_page_image(settings, user_id, sheet_id, pnum, img_bytes, mime)
                page["image_url"] = f"{url}?v={int(now().timestamp())}"
                page["status"] = "ready"
                page["error"] = None
            except OfflineModeError as exc:
                page["status"] = "error"
                page["error"] = str(exc)[:300]
                break
            except Exception as exc:
                page["status"] = "error"
                page["error"] = str(exc)[:300]
            comic_data["pages_done"] = sum(
                1 for p in pages if isinstance(p, dict) and p.get("status") == "ready"
            )
            comic_data["updated_at"] = now().isoformat()
            if not _persist_comic_state(sessions_factory, settings, user_id, sheet_id, comic_data):
                return

        remaining_errors = sum(1 for p in pages if isinstance(p, dict) and p.get("status") == "error")
        comic_data["pages_done"] = sum(1 for p in pages if isinstance(p, dict) and p.get("status") == "ready")
        comic_data["job_status"] = "ready"
        comic_data["job_stage"] = "done"
        comic_data["job_error"] = (
            f"{remaining_errors} planche(s) encore en erreur." if remaining_errors > 0 else None
        )
        comic_data["updated_at"] = now().isoformat()
        _persist_comic_state(sessions_factory, settings, user_id, sheet_id, comic_data, backup_reason="comic_retry_failed")
    except asyncio.CancelledError:
        raise
    finally:
        _ACTIVE_COMIC_TASKS.pop(sheet_id, None)


def start_book_comic_retry_failed_job(
    sessions_factory: Any,
    settings: Any,
    *,
    user_id: str,
    sheet_id: str,
    existing_comic: dict[str, Any],
) -> dict[str, Any]:
    """Relance en tâche de fond uniquement les planches en échec ou en attente."""
    cancel_comic_job(sheet_id)
    comic_copy = dict(existing_comic)
    comic_copy["job_status"] = "running"
    comic_copy["job_stage"] = "rendering"
    comic_copy["job_error"] = None
    comic_copy["updated_at"] = now().isoformat()
    _persist_comic_state(sessions_factory, settings, user_id, sheet_id, comic_copy)
    task = asyncio.create_task(
        _run_retry_failed_pages_job(
            sessions_factory,
            settings,
            user_id=user_id,
            sheet_id=sheet_id,
        )
    )
    _ACTIVE_COMIC_TASKS[sheet_id] = task
    return comic_copy
