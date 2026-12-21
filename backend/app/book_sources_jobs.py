"""Orchestrateur asynchrone en arrière-plan pour la collecte du Dossier Sources (Blog) d'un livre.

Permet de changer d'onglet pendant la collecte multi-sources (SearXNG web + presse + radio +
YouTube + transcripts + cartes éditoriales + verdict `google/gemini-decision-2`).
"""

from __future__ import annotations

import asyncio
import logging
from typing import Any

from .book_backup import backup_user_books_to_disk
from .book_probe import (
    apply_prudence_guardrails,
    build_book_decision_2_questions,
    interpret_decision_2_answers,
    resolve_decision_model,
)
from .book_sources_dossier import (
    collect_broad_book_sources,
    compile_selected_sources_context,
    synthesize_source_blog_cards,
)
from .book_store import get_book_sheet, update_book_sources_dossier
from .google_cloud import resolve_google_cloud_mode
from .google_decision import call_gemini_decision_2
from .models import now
from .offline_mode import OfflineModeError, is_offline_mode

_logger = logging.getLogger("uvicorn.error")

_ACTIVE_SOURCES_TASKS: dict[str, asyncio.Task[None]] = {}


def cancel_sources_job(sheet_id: str) -> None:
    task = _ACTIVE_SOURCES_TASKS.pop(sheet_id, None)
    if task is not None and not task.done():
        task.cancel()


def cancel_all_sources_jobs() -> int:
    count = 0
    for sid in list(_ACTIVE_SOURCES_TASKS):
        task = _ACTIVE_SOURCES_TASKS.pop(sid, None)
        if task is not None and not task.done():
            task.cancel()
            count += 1
    return count


async def evaluate_dossier_with_decision_2(
    settings: Any,
    *,
    title: str,
    author: str,
    sources: list[dict[str, Any]],
) -> dict[str, Any]:
    selected, ctx = compile_selected_sources_context(sources)
    fetched_pages_count = sum(1 for s in selected if s.get("fetched"))
    total_extracted_chars = sum(int(s.get("extracted_chars") or 0) for s in selected)
    decision_model = resolve_decision_model(settings)

    if getattr(settings, "demo_mode", False):
        is_recent_demo = any(tok in title.lower() for tok in ("2025", "2026", "récent", "recent", "inconnu"))
        raw = {
            "canonical_title": title.strip(),
            "canonical_author": author.strip(),
            "publication_year": "2026" if is_recent_demo else "",
            "is_classic": not is_recent_demo,
            "is_recent": is_recent_demo,
            "coverage_level": "limited" if is_recent_demo else "rich",
            "chapters_available": not is_recent_demo,
            "recommended_summary_mode": "pages" if is_recent_demo else "chapters",
            "recommended_max_pages": 2 if is_recent_demo else 12,
            "recommended_pages": 2 if is_recent_demo else 4,
            "verdict_summary": (
                "Couverture prudente sur livre récent : privilégiez un résumé court ancré sur les sources cochées."
                if is_recent_demo
                else f"Dossier complet ({len(selected)} sources retenues, {total_extracted_chars} car. extraits) : matière suffisante pour une fiche détaillée ou chapitre par chapitre."
            ),
            "warnings": ["Livre récent : prudence anti-hallucination activée."] if is_recent_demo else [],
            "decision_model": decision_model,
        }
        return apply_prudence_guardrails(
            raw,
            fetched_pages_count=0 if is_recent_demo else fetched_pages_count,
            total_extracted_chars=900 if is_recent_demo else total_extracted_chars,
            sources_count=len(selected),
        )

    parsed: dict[str, Any] | None = None
    if not is_offline_mode(settings) and resolve_google_cloud_mode(settings) is not None and selected:
        decision_input = (
            f"Livre : {title.strip()} ({author.strip() or 'auteur non précisé'})\n"
            f"Sources retenues : {len(selected)} | Pages/Vidéos extraites : {fetched_pages_count} | "
            f"Volume extrait : {total_extracted_chars} caractères\n\n"
            f"{ctx[:18000]}"
        )
        try:
            answers = await call_gemini_decision_2(
                settings,
                input_text=decision_input,
                questions=build_book_decision_2_questions(title, author),
            )
            parsed = interpret_decision_2_answers(
                answers,
                title=title,
                author=author,
                fetched_pages_count=fetched_pages_count,
                total_extracted_chars=total_extracted_chars,
            )
        except OfflineModeError:
            parsed = None
        except Exception as exc:
            _logger.warning("Gemini Decision 2 sur dossier sources indisponible : %s", exc)

    if parsed is None:
        used_model = "local-offline-heuristic" if is_offline_mode(settings) else decision_model
        parsed = {
            "canonical_title": title.strip(),
            "canonical_author": author.strip(),
            "publication_year": "",
            "is_classic": False,
            "is_recent": total_extracted_chars < 5000,
            "coverage_level": "rich" if total_extracted_chars >= 12000 else "moderate" if total_extracted_chars >= 4000 else "limited",
            "chapters_available": total_extracted_chars >= 8000,
            "recommended_summary_mode": "chapters" if total_extracted_chars >= 10000 else "pages",
            "recommended_max_pages": 10 if total_extracted_chars >= 12000 else 4 if total_extracted_chars >= 4000 else 2,
            "recommended_pages": 3 if total_extracted_chars >= 4000 else 2,
            "verdict_summary": f"{len(selected)} source(s) retenue(s), {fetched_pages_count} contenu(s) extrait(s) ({total_extracted_chars} caractères).",
            "warnings": [],
            "decision_model": used_model,
        }

    return apply_prudence_guardrails(
        parsed,
        fetched_pages_count=fetched_pages_count,
        total_extracted_chars=total_extracted_chars,
        sources_count=len(selected),
    )


_evaluate_dossier_with_decision_2 = evaluate_dossier_with_decision_2


async def _run_sources_collection_job(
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
            title = sheet.title
            author = sheet.author or ""
            study_level = sheet.study_level or "lycee"
            existing_manual = [
                s for s in (sheet.sources_json or []) if isinstance(s, dict) and s.get("category") == "manual"
            ]

        # Étape 1 : Collecte multi-sources (SearXNG web, presse, radio, YouTube + transcripts)
        collected = await collect_broad_book_sources(
            settings,
            title=title,
            author=author,
            study_level=study_level,
        )
        merged = existing_manual + collected

        with sessions_factory() as db:
            sheet = get_book_sheet(db, user_id, sheet_id)
            if sheet is None:
                return
            update_book_sources_dossier(
                db,
                sheet,
                sources_json=merged,
                dossier_meta={
                    "job_status": "running",
                    "job_stage": "synthesizing",
                    "sources_count": len(merged),
                    "job_error": None,
                    "updated_at": now().isoformat(),
                },
            )

        # Étape 2 : Rédaction des cartes éditoriales détaillées type Blog Automatique
        enriched_collected = await synthesize_source_blog_cards(
            settings,
            title=title,
            author=author,
            cards=collected,
        )
        final_sources = existing_manual + enriched_collected

        with sessions_factory() as db:
            sheet = get_book_sheet(db, user_id, sheet_id)
            if sheet is None:
                return
            update_book_sources_dossier(
                db,
                sheet,
                sources_json=final_sources,
                dossier_meta={
                    "job_status": "running",
                    "job_stage": "deciding",
                    "sources_count": len(final_sources),
                    "job_error": None,
                    "updated_at": now().isoformat(),
                },
            )

        # Étape 3 : Verdict calibré Gemini Decision 2
        verdict = await _evaluate_dossier_with_decision_2(
            settings,
            title=title,
            author=author,
            sources=final_sources,
        )

        with sessions_factory() as db:
            sheet = get_book_sheet(db, user_id, sheet_id)
            if sheet is None:
                return
            update_book_sources_dossier(
                db,
                sheet,
                sources_json=final_sources,
                dossier_meta={
                    "job_status": "ready",
                    "job_stage": "done",
                    "sources_count": len(final_sources),
                    "verdict": verdict,
                    "job_error": None,
                    "updated_at": now().isoformat(),
                },
            )
            try:
                backup_user_books_to_disk(db, user_id, settings, reason="sources_collect")
            except OSError:
                pass
    except asyncio.CancelledError:
        raise
    except Exception as exc:
        _logger.warning("Collecte sources async échouée pour sheet=%s : %s", sheet_id, exc)
        with sessions_factory() as db:
            sheet = get_book_sheet(db, user_id, sheet_id)
            if sheet is not None:
                update_book_sources_dossier(
                    db,
                    sheet,
                    dossier_meta={
                        "job_status": "error",
                        "job_stage": "error",
                        "job_error": str(exc)[:300],
                        "updated_at": now().isoformat(),
                    },
                )
    finally:
        _ACTIVE_SOURCES_TASKS.pop(sheet_id, None)


def start_book_sources_job(
    sessions_factory: Any,
    settings: Any,
    *,
    user_id: str,
    sheet_id: str,
) -> None:
    """Lance la collecte multi-sources en arrière-plan pour un livre."""
    cancel_sources_job(sheet_id)
    with sessions_factory() as db:
        sheet = get_book_sheet(db, user_id, sheet_id)
        if sheet is None:
            return
        update_book_sources_dossier(
            db,
            sheet,
            dossier_meta={
                "job_status": "running",
                "job_stage": "collecting",
                "job_error": None,
                "updated_at": now().isoformat(),
            },
        )
    task = asyncio.create_task(
        _run_sources_collection_job(
            sessions_factory,
            settings,
            user_id=user_id,
            sheet_id=sheet_id,
        )
    )
    _ACTIVE_SOURCES_TASKS[sheet_id] = task
