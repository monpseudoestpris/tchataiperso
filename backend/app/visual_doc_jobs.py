"""Gestionnaire asynchrone d'ingestion à checkpoints disque et reprise pour Documents Illustrés."""

from __future__ import annotations

import asyncio
from contextlib import suppress
import inspect
import json
import logging
import os
from pathlib import Path
import shutil
from typing import Any

from fastapi import HTTPException
import httpx
from sqlalchemy import select, update
from sqlalchemy.orm import sessionmaker

from . import providers, visual_documents
from .config import Settings
from .models import VisualDocument, now
from .visual_doc_links import extract_and_summarize_supplementary_file, extract_and_summarize_visual_doc_link
from .visual_doc_pdf_batches import classify_figure_visual_role, should_enrich_figure_with_vision
from .visual_doc_translate import translate_visual_doc_pages

_logger = logging.getLogger("uvicorn.error")

ACTIVE_INGEST_STATUSES: frozenset[str] = frozenset({"queued", "rendering", "ocr", "vision", "translating"})
RESUMABLE_INGEST_STATUSES: frozenset[str] = frozenset({"paused", "failed"})
_CHECKPOINT_FILENAME = "_ingest_checkpoint.json"


def _write_json_atomic(path: Path, payload: dict[str, Any]) -> None:
    tmp_path = path.with_suffix(".json.tmp")
    tmp_path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp_path, path)


def _load_checkpoint(doc_dir: Path) -> dict[str, Any]:
    ckpt_path = doc_dir / _CHECKPOINT_FILENAME
    if not ckpt_path.is_file():
        raise FileNotFoundError("Checkpoint d'ingestion introuvable.")
    return json.loads(ckpt_path.read_text(encoding="utf-8"))


def has_staged_ingest_sources(doc_dir: Path) -> bool:
    ckpt_path = doc_dir / _CHECKPOINT_FILENAME
    if not ckpt_path.is_file():
        return False
    try:
        ckpt = json.loads(ckpt_path.read_text(encoding="utf-8"))
        sources = ckpt.get("source_files") or []
        return bool(sources) and all((doc_dir / s["stored_name"]).is_file() for s in sources)
    except Exception:
        return False


def _store_staged_item(target_path: Path, payload: bytes | Path) -> None:
    if isinstance(payload, Path):
        shutil.copyfile(payload, target_path)
    else:
        target_path.write_bytes(payload)


def stage_ingest_sources(
    doc_dir: Path,
    *,
    source_files: list[tuple[str, bytes | Path]],
    supplementary_files: list[tuple[str, bytes | Path]] | None = None,
    initial_urls: list[str] | None = None,
    slug: str,
    title: str,
    doc_category: str,
    work_language: str,
    vision_mode: str,
    is_pdf: bool,
    page_count: int,
) -> None:
    """Écrit les fichiers sources stagés et le checkpoint initial sur disque."""
    doc_dir.mkdir(parents=True, exist_ok=True)
    stored_sources: list[dict[str, str]] = []
    for idx, (orig_name, payload) in enumerate(source_files):
        ext = Path(orig_name).suffix.lower()[:10] or (".pdf" if is_pdf else ".bin")
        stored_name = f"_source_{idx}{ext}"
        _store_staged_item(doc_dir / stored_name, payload)
        stored_sources.append({"filename": orig_name, "stored_name": stored_name})

    stored_supp: list[dict[str, str]] = []
    for idx, (s_name, payload) in enumerate(supplementary_files or []):
        ext = Path(s_name).suffix.lower()[:10] or ".bin"
        stored_name = f"_supp_{idx}{ext}"
        _store_staged_item(doc_dir / stored_name, payload)
        stored_supp.append({"filename": s_name, "stored_name": stored_name})

    ckpt = {
        "version": 1,
        "slug": slug,
        "title": title,
        "doc_category": doc_category,
        "work_language": work_language,
        "vision_mode": vision_mode,
        "is_pdf": is_pdf,
        "page_count": page_count,
        "source_files": stored_sources,
        "supplementary_files": stored_supp,
        "initial_urls": list(initial_urls or []),
        "rendered_done": False,
        "saved_page_files": [],
        "local_texts": [],
        "image_pages_meta": [],
        "ocr_pages": {},
        "ocr_model": "",
        "enriched_figures": {},
        "translation_done": False,
        "supplementary_done": False,
        "links_done": False,
        "external_links": [],
        "warnings": [],
    }
    _write_json_atomic(doc_dir / _CHECKPOINT_FILENAME, ckpt)


def cleanup_ingest_staging(doc_dir: Path) -> None:
    """Supprime uniquement les fichiers temporaires de staging une fois le document `ready`."""
    if not doc_dir.is_dir():
        return
    for pattern in ("_source_*", "_supp_*", f"{_CHECKPOINT_FILENAME}*"):
        for candidate in doc_dir.glob(pattern):
            if candidate.parent == doc_dir and candidate.is_file():
                candidate.unlink(missing_ok=True)


def _update_doc_fields(sessions: sessionmaker, doc_id: str, **fields: Any) -> bool:
    with sessions() as db:
        item = db.scalar(select(VisualDocument).where(VisualDocument.id == doc_id))
        if not item:
            return False
        for key, value in fields.items():
            setattr(item, key, value)
        item.updated_at = now()
        db.commit()
        return True


def _build_pages_meta_from_ckpt(
    slug: str,
    title: str,
    ckpt: dict[str, Any],
) -> tuple[str, list[dict[str, Any]], int, bool]:
    page_count = int(ckpt.get("page_count") or 0)
    saved_page_files: list[str] = list(ckpt.get("saved_page_files") or [])
    local_texts: list[str] = list(ckpt.get("local_texts") or [])
    ocr_pages: dict[str, dict[str, Any]] = ckpt.get("ocr_pages") or {}
    enriched: dict[str, str] = ckpt.get("enriched_figures") or {}

    pages_meta: list[dict[str, Any]] = []
    vision_enriched_any = False
    for idx in range(page_count):
        page_num = idx + 1
        page_file = saved_page_files[idx] if idx < len(saved_page_files) else f"page_{page_num}.webp"
        page_url = f"/api/docs/{slug}/{page_file}"
        ocr_entry = ocr_pages.get(str(idx)) or {}
        raw_md = str(ocr_entry.get("markdown") or (local_texts[idx] if idx < len(local_texts) else ""))
        figures: list[dict[str, Any]] = []
        for fig in ocr_entry.get("figures") or []:
            fig_copy = dict(fig)
            fig_id = str(fig_copy.get("id") or "")
            if fig_id and fig_id in enriched:
                fig_copy["alt"] = enriched[fig_id]
                vision_enriched_any = True
            figures.append(fig_copy)
        pages_meta.append({
            "page": page_num,
            "page_image": page_file,
            "page_image_url": page_url,
            "raw_markdown": raw_md,
            "figures": figures,
        })

    compiled_md = visual_documents.compile_visual_markdown(slug, title, pages_meta)
    clean_pages = [
        {
            "page": p["page"],
            "page_image": p["page_image"],
            "page_image_url": p["page_image_url"],
            "compiled_markdown": p.get("compiled_markdown", ""),
            "figures": p.get("figures", []),
        }
        for p in pages_meta
    ]
    fig_count = sum(len(p["figures"]) for p in clean_pages)
    return compiled_md, clean_pages, fig_count, vision_enriched_any


async def _crop_and_store_ocr_page(
    doc_dir: Path,
    slug: str,
    saved_page_files: list[str],
    ocr_page: dict[str, Any],
) -> dict[str, Any]:
    idx = int(ocr_page["index"])
    page_num = idx + 1
    page_file = saved_page_files[idx]
    page_path = doc_dir / page_file
    page_dims = ocr_page.get("dimensions")
    page_figures: list[dict[str, Any]] = []
    fig_counter = 0

    for raw_fig in ocr_page.get("images") or []:
        if not isinstance(raw_fig, dict):
            continue
        next_num = fig_counter + 1
        fig_filename = f"p{page_num}_fig{next_num}.webp"
        fig_path = doc_dir / fig_filename
        saved_size = await asyncio.to_thread(
            visual_documents._save_figure_from_ocr,
            raw_fig,
            page_path,
            page_dims,
            fig_path,
        )
        if not saved_size:
            continue
        fig_counter = next_num
        annotation = visual_documents._parse_figure_annotation(raw_fig.get("image_annotation"))
        visual_role = classify_figure_visual_role(annotation, raw_fig)
        short_title, rich_alt, visible_text = visual_documents._build_base_figure_alt(annotation, page_num, fig_counter)
        page_figures.append({
            "id": f"p{page_num}_fig{fig_counter}",
            "ocr_id": str(raw_fig.get("id") or ""),
            "filename": fig_filename,
            "url": f"/api/docs/{slug}/{fig_filename}",
            "short_title": short_title,
            "alt": rich_alt,
            "image_type": annotation.image_type if annotation else "Illustration",
            "visual_role": visual_role,
            "visible_text": visible_text,
            "width": saved_size[0],
            "height": saved_size[1],
        })

    return {
        "index": idx,
        "markdown": str(ocr_page.get("markdown") or ""),
        "figures": page_figures,
    }


def _compute_toc_index(pages_meta: list[dict[str, Any]]) -> list[dict[str, Any]]:
    try:
        from .visual_doc_retrieval import extract_visual_doc_toc

        return extract_visual_doc_toc(pages_meta)
    except ImportError:
        return []


async def _run_ingest_pipeline(doc_id: str, settings: Settings, sessions: sessionmaker) -> None:
    doc_dir = visual_documents.get_visual_doc_dir(settings.app_data_dir, doc_id)
    ckpt = await asyncio.to_thread(_load_checkpoint, doc_dir)
    slug = str(ckpt["slug"])
    title = str(ckpt["title"])
    doc_category = str(ckpt.get("doc_category") or "general")
    work_language = str(ckpt.get("work_language") or "fr")
    vision_mode = str(ckpt.get("vision_mode") or "smart")
    is_pdf = bool(ckpt.get("is_pdf", True))
    ckpt_path = doc_dir / _CHECKPOINT_FILENAME

    # 1. Rendu des pages en WebP (avec reprise skip_existing=True)
    pdf_bytes: bytes | None = None
    if is_pdf:
        source_path = doc_dir / ckpt["source_files"][0]["stored_name"]
        pdf_bytes = await asyncio.to_thread(source_path.read_bytes)
        if not ckpt.get("rendered_done"):
            _update_doc_fields(
                sessions,
                doc_id,
                ingest_status="rendering",
                ingest_stage="Rendu des planches WebP",
                ingest_done=0,
                ingest_total=int(ckpt.get("page_count") or 0),
                ingest_error="",
            )
            page_count, saved_pages, local_texts, pdf_bytes = await asyncio.to_thread(
                visual_documents.render_pdf_pages_to_webp,
                pdf_bytes,
                doc_dir,
                skip_existing=True,
            )
            ckpt["page_count"] = page_count
            ckpt["saved_page_files"] = saved_pages
            ckpt["local_texts"] = local_texts
            ckpt["rendered_done"] = True
            await asyncio.to_thread(_write_json_atomic, ckpt_path, ckpt)
            _update_doc_fields(sessions, doc_id, page_count=page_count, ingest_done=page_count, ingest_total=page_count)
    elif not ckpt.get("rendered_done"):
        _update_doc_fields(
            sessions,
            doc_id,
            ingest_status="rendering",
            ingest_stage="Préparation des images WebP",
            ingest_done=0,
            ingest_total=len(ckpt["source_files"]),
            ingest_error="",
        )
        pairs = [
            (s["filename"], (doc_dir / s["stored_name"]).read_bytes())
            for s in ckpt["source_files"]
        ]
        image_meta = await asyncio.to_thread(visual_documents.normalize_uploaded_images_to_webp, pairs, doc_dir)
        ckpt["page_count"] = len(image_meta)
        ckpt["saved_page_files"] = [m["page_filename"] for m in image_meta]
        ckpt["local_texts"] = ["" for _ in image_meta]
        ckpt["image_pages_meta"] = [
            {k: v for k, v in m.items() if k != "raw_bytes"} for m in image_meta
        ]
        ckpt["rendered_done"] = True
        await asyncio.to_thread(_write_json_atomic, ckpt_path, ckpt)

    page_count = int(ckpt["page_count"])
    saved_page_files: list[str] = list(ckpt["saved_page_files"])
    local_texts: list[str] = list(ckpt["local_texts"])

    # 2. OCR Mistral par lots réels + découpe immédiate des schémas WebP + checkpoint par lot
    if len(ckpt.get("ocr_pages") or {}) < page_count:
        _update_doc_fields(
            sessions,
            doc_id,
            ingest_status="ocr",
            ingest_stage="Lecture Mistral OCR & découpe des schémas",
            ingest_done=len(ckpt.get("ocr_pages") or {}),
            ingest_total=page_count,
            ingest_error="",
        )
        if settings.demo_mode:
            ckpt["ocr_model"] = "demo-ocr"
            msg = "Mode démonstration : pages WebP rendues localement sans appel Mistral OCR."
            if msg not in ckpt["warnings"]:
                ckpt["warnings"].append(msg)
            for idx in range(page_count):
                if str(idx) not in ckpt["ocr_pages"]:
                    ckpt["ocr_pages"][str(idx)] = {
                        "index": idx,
                        "markdown": local_texts[idx] or f"Contenu simulé de la page {idx + 1} ({title}).",
                        "figures": [],
                    }
            await asyncio.to_thread(_write_json_atomic, ckpt_path, ckpt)
        else:
            if not settings.enabled(settings.mistral_api_key):
                raise HTTPException(
                    422,
                    "Configurez MISTRAL_API_KEY pour ingérer un document illustré avec Mistral OCR.",
                )
            ckpt["ocr_model"] = settings.ocr_model or "mistral-ocr-4-1"
            image_pages_data: list[dict[str, Any]] | None = None
            if not is_pdf:
                image_pages_data = [
                    {
                        **meta,
                        "raw_bytes": (doc_dir / ckpt["source_files"][meta["index"]]["stored_name"]).read_bytes(),
                    }
                    for meta in ckpt.get("image_pages_meta") or []
                ]

            cached_pages = {
                int(k): {"index": int(k), "markdown": v.get("markdown", ""), "images": []}
                for k, v in (ckpt.get("ocr_pages") or {}).items()
            }
            ckpt_lock = asyncio.Lock()

            async def _on_batch_done(batch_pages: list[dict[str, Any]]) -> None:
                processed: list[dict[str, Any]] = []
                for p in batch_pages:
                    if str(p["index"]) in ckpt["ocr_pages"]:
                        continue
                    processed.append(await _crop_and_store_ocr_page(doc_dir, slug, saved_page_files, p))
                if not processed:
                    return
                async with ckpt_lock:
                    for item in processed:
                        ckpt["ocr_pages"][str(item["index"])] = item
                    await asyncio.to_thread(_write_json_atomic, ckpt_path, ckpt)
                    _update_doc_fields(sessions, doc_id, ingest_done=len(ckpt["ocr_pages"]), ingest_total=page_count)

            ocr_fn = visual_documents.extract_visual_ocr_pages
            sig_params = inspect.signature(ocr_fn).parameters
            ocr_kwargs: dict[str, Any] = {
                "pdf_bytes": pdf_bytes,
                "page_count": page_count,
                "image_pages": image_pages_data,
            }
            if "cached_pages" in sig_params:
                ocr_kwargs["cached_pages"] = cached_pages
            if "on_batch_done" in sig_params:
                ocr_kwargs["on_batch_done"] = _on_batch_done

            ocr_pages = await asyncio.wait_for(
                ocr_fn(settings, **ocr_kwargs),
                timeout=max(600, page_count * 6),
            )
            missing = [p for p in ocr_pages if str(p["index"]) not in ckpt["ocr_pages"]]
            if missing:
                await _on_batch_done(missing)

    compiled_md, clean_pages, fig_count, vision_enriched_any = _build_pages_meta_from_ckpt(slug, title, ckpt)
    _update_doc_fields(
        sessions,
        doc_id,
        ocr_model=str(ckpt.get("ocr_model") or ""),
        page_count=page_count,
        figure_count=fig_count,
        compiled_markdown=compiled_md,
        pages_meta=clean_pages,
        vision_enriched=vision_enriched_any,
    )

    # 3. Enrichissement Vision sélectif avec checkpoints
    vision_model = (
        visual_documents._resolve_vision_enrichment_model(settings)
        if not settings.demo_mode and vision_mode != "none"
        else None
    )
    if vision_model:
        targets: list[tuple[int, str, dict[str, Any]]] = []
        for idx in range(page_count):
            ocr_entry = ckpt["ocr_pages"].get(str(idx)) or {}
            page_md = str(ocr_entry.get("markdown") or "")
            for fig in ocr_entry.get("figures") or []:
                fig_id = str(fig.get("id") or "")
                if not fig_id or fig_id in ckpt["enriched_figures"]:
                    continue
                if should_enrich_figure_with_vision(vision_mode, str(fig.get("visual_role") or "functional")):
                    targets.append((idx + 1, page_md, fig))
        if targets:
            total_targets = len(targets) + len(ckpt["enriched_figures"])
            _update_doc_fields(
                sessions,
                doc_id,
                ingest_status="vision",
                ingest_stage="Analyse anatomique des schémas",
                ingest_done=len(ckpt["enriched_figures"]),
                ingest_total=total_targets,
            )
            sem = asyncio.Semaphore(4)
            for start in range(0, len(targets), 4):
                chunk = targets[start : start + 4]
                results = await asyncio.gather(
                    *(
                        visual_documents._enrich_figure_with_vision(
                            settings,
                            vision_model,
                            doc_dir / fig["filename"],
                            pnum,
                            pmd,
                            str(fig.get("alt") or ""),
                            sem,
                            work_language=work_language,
                        )
                        for pnum, pmd, fig in chunk
                    ),
                    return_exceptions=True,
                )
                for (_, _, fig), res in zip(chunk, results):
                    if isinstance(res, str) and res.strip():
                        ckpt["enriched_figures"][fig["id"]] = res.strip()
                await asyncio.to_thread(_write_json_atomic, ckpt_path, ckpt)
                _update_doc_fields(
                    sessions,
                    doc_id,
                    ingest_done=len(ckpt["enriched_figures"]),
                    ingest_total=total_targets,
                )
            compiled_md, clean_pages, fig_count, vision_enriched_any = _build_pages_meta_from_ckpt(slug, title, ckpt)

    # 4. Traduction + Ressources complémentaires
    if not settings.demo_mode and work_language != "auto" and not ckpt.get("translation_done"):
        _update_doc_fields(
            sessions,
            doc_id,
            ingest_status="translating",
            ingest_stage="Traduction dans la langue de travail",
            ingest_done=0,
            ingest_total=page_count,
        )
        compiled_md, clean_pages, _did_tr = await translate_visual_doc_pages(
            settings,
            slug=slug,
            title=title,
            pages_meta=clean_pages,
            work_language=work_language,
            force=False,
            translate_figures=True,
        )
        ckpt["compiled_markdown_final"] = compiled_md
        ckpt["pages_meta_final"] = clean_pages
        ckpt["translation_done"] = True
        await asyncio.to_thread(_write_json_atomic, ckpt_path, ckpt)
    elif ckpt.get("translation_done") and isinstance(ckpt.get("pages_meta_final"), list):
        compiled_md = str(ckpt.get("compiled_markdown_final") or compiled_md)
        clean_pages = list(ckpt["pages_meta_final"])

    if not ckpt.get("supplementary_done"):
        for s_item in ckpt.get("supplementary_files") or []:
            s_path = doc_dir / s_item["stored_name"]
            if not s_path.is_file():
                continue
            try:
                outcome = await extract_and_summarize_supplementary_file(
                    settings,
                    settings.app_data_dir,
                    doc_id,
                    filename=s_item["filename"],
                    raw_bytes=s_path.read_bytes(),
                    doc_title=title,
                    doc_slug=slug,
                    doc_category=doc_category,
                    work_language=work_language,
                )
                ckpt["external_links"].append(outcome)
            except Exception as exc:
                ckpt["warnings"].append(
                    f"Document complémentaire ignoré ({s_item['filename']}) : {getattr(exc, 'detail', str(exc))}"
                )
        ckpt["supplementary_done"] = True
        await asyncio.to_thread(_write_json_atomic, ckpt_path, ckpt)

    if not ckpt.get("links_done"):
        for url in ckpt.get("initial_urls") or []:
            try:
                outcome = await extract_and_summarize_visual_doc_link(
                    settings,
                    url,
                    doc_title=title,
                    doc_category=doc_category,
                    work_language=work_language,
                )
                ckpt["external_links"].append(outcome)
            except Exception as exc:
                ckpt["warnings"].append(f"Lien ignoré ({url}) : {getattr(exc, 'detail', str(exc))}")
        ckpt["links_done"] = True
        await asyncio.to_thread(_write_json_atomic, ckpt_path, ckpt)

    # 5. Finalisation & purge staging
    toc_index = _compute_toc_index(clean_pages)
    _update_doc_fields(
        sessions,
        doc_id,
        ingest_status="ready",
        ingest_stage="",
        ingest_error="",
        ingest_done=page_count,
        ingest_total=page_count,
        vision_enriched=vision_enriched_any,
        page_count=page_count,
        figure_count=fig_count,
        compiled_markdown=compiled_md,
        pages_meta=clean_pages,
        toc_index=toc_index,
        external_links=list(ckpt.get("external_links") or []),
        warnings=list(ckpt.get("warnings") or []),
    )
    await asyncio.to_thread(cleanup_ingest_staging, doc_dir)


class VisualDocJobManager:
    """Orchestre les tâches d'ingestion en arrière-plan et l'arrêt coopératif."""

    def __init__(self) -> None:
        self._tasks: dict[str, asyncio.Task[None]] = {}
        self._deleting: set[str] = set()

    def is_running(self, doc_id: str) -> bool:
        task = self._tasks.get(doc_id)
        return task is not None and not task.done()

    def start_job(self, doc_id: str, settings: Settings, sessions: sessionmaker) -> None:
        existing = self._tasks.get(doc_id)
        if existing is not None and not existing.done():
            return

        async def _runner() -> None:
            try:
                await _run_ingest_pipeline(doc_id, settings, sessions)
            except asyncio.CancelledError:
                if doc_id not in self._deleting:
                    _update_doc_fields(
                        sessions,
                        doc_id,
                        ingest_status="paused",
                        ingest_stage="",
                        ingest_error="Ingestion mise en pause — cliquez sur Reprendre.",
                    )
                raise
            except (HTTPException, providers.ProviderError, httpx.HTTPError, TimeoutError, OSError, ValueError) as exc:
                msg = str(getattr(exc, "detail", None) or str(exc) or "Erreur d'ingestion.")
                _update_doc_fields(
                    sessions,
                    doc_id,
                    ingest_status="failed",
                    ingest_stage="",
                    ingest_error=msg[:500],
                )
            except Exception as exc:
                _logger.exception("Erreur interne ingestion document illustré %s : %s", doc_id, exc)
                _update_doc_fields(
                    sessions,
                    doc_id,
                    ingest_status="failed",
                    ingest_stage="",
                    ingest_error="Erreur interne pendant l'ingestion du document.",
                )
            finally:
                if self._tasks.get(doc_id) is asyncio.current_task():
                    self._tasks.pop(doc_id, None)
                self._deleting.discard(doc_id)

        self._tasks[doc_id] = asyncio.create_task(_runner(), name=f"visual-doc-ingest-{doc_id}")

    async def cancel_for_delete(self, doc_id: str, timeout_seconds: float = 5.0) -> None:
        task = self._tasks.get(doc_id)
        if task is None or task.done():
            return
        self._deleting.add(doc_id)
        task.cancel()
        with suppress(asyncio.CancelledError, asyncio.TimeoutError, Exception):
            await asyncio.wait_for(asyncio.shield(task), timeout=timeout_seconds)

    async def pause_all(self, sessions: sessionmaker, timeout_seconds: float = 5.0) -> int:
        active = [(doc_id, task) for doc_id, task in list(self._tasks.items()) if not task.done()]
        for _doc_id, task in active:
            task.cancel()
        for _doc_id, task in active:
            with suppress(asyncio.CancelledError, asyncio.TimeoutError, Exception):
                await asyncio.wait_for(asyncio.shield(task), timeout=timeout_seconds)
        paused_db = recover_interrupted_jobs_on_startup(sessions)
        return max(len(active), paused_db)


def recover_interrupted_jobs_on_startup(sessions: sessionmaker) -> int:
    """Bascule tout job resté en statut actif au démarrage/arrêt en `paused` (anti-boucle financière)."""
    with sessions() as db:
        result = db.execute(
            update(VisualDocument)
            .where(VisualDocument.ingest_status.in_(tuple(ACTIVE_INGEST_STATUSES)))
            .values(
                ingest_status="paused",
                ingest_stage="",
                ingest_error="Ingestion interrompue par l'arrêt du serveur — cliquez sur Reprendre.",
                updated_at=now(),
            )
        )
        db.commit()
        return int(result.rowcount or 0)


visual_doc_jobs = VisualDocJobManager()
