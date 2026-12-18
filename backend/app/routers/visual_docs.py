"""Endpoints API pour la bibliothèque de documents illustrés (Mistral OCR + WebP)."""

from __future__ import annotations

import asyncio
import logging
from pathlib import Path
import tempfile
from uuid import uuid4

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, Response, UploadFile
from fastapi.responses import FileResponse
from pypdf import PdfReader
from sqlalchemy import delete, select
from sqlalchemy.orm import sessionmaker

from .. import providers
from ..config import Settings
from ..deps import current_user, get_conversation, get_sessions, get_settings
from ..models import ConversationVisualDoc, User, VisualDocument, VisualDocumentQA, now
from ..schemas import (
    AddVisualDocLinksRequest,
    SearchVisualDocQARequest,
    ShareVisualDocFamilyRequest,
    TranslateVisualDocumentRequest,
    UpdateVisualDocLinkRequest,
    UpdateVisualDocQARequest,
    UpdateVisualDocumentRequest,
)
from ..serializers import conversation_json, visual_doc_json
from ..visual_doc_family import clone_visual_doc_assets_dir, rewrite_visual_doc_payload_refs
from ..visual_doc_qa import (
    find_similar_visual_doc_qas,
    list_visual_doc_qas,
    normalize_qa_question,
    serialize_visual_doc_qa,
)
from ..visual_doc_translate import translate_visual_doc_pages
from ..visual_doc_links import (
    MAX_LINKS_PER_VISUAL_DOC,
    extract_and_summarize_supplementary_file,
    extract_and_summarize_visual_doc_link,
    parse_raw_urls_input,
    remove_supplementary_file,
    resolve_supplementary_file_path,
)
from ..visual_doc_profiles import (
    DEFAULT_VISUAL_DOC_LANGUAGE,
    VISUAL_DOC_CATEGORIES,
    VISUAL_DOC_LANGUAGES,
    infer_visual_doc_category,
    is_valid_visual_doc_language,
    normalize_visual_doc_category,
    normalize_visual_doc_language,
)
from ..visual_doc_youtube import ingest_youtube_primary_visual_doc
from ..visual_doc_jobs import (
    ACTIVE_INGEST_STATUSES,
    has_staged_ingest_sources,
    stage_ingest_sources,
    visual_doc_jobs,
)
from ..visual_doc_pdf_batches import (
    MAX_VISUAL_DOC_PAGES,
    MAX_VISUAL_DOC_UPLOAD_MB,
    resolve_vision_mode,
    stream_upload_to_file,
)
from ..visual_doc_retrieval import extract_visual_doc_toc
from ..visual_documents import (
    ASSET_NAME_RE,
    MAX_VISUAL_DOC_IMAGES,
    SLUG_RE,
    _validate_image_bytes,
    get_visual_doc_dir,
    ingest_visual_document,
    make_visual_doc_slug,
    remove_visual_doc_cover_image,
    remove_visual_doc_dir,
    remove_visual_doc_prefixed_assets,
    resolve_visual_doc_asset,
    save_visual_doc_cover_image,
)

router = APIRouter(tags=["visual-docs"])
_logger = logging.getLogger("uvicorn.error")


@router.get("/api/visual-docs/categories")
def list_visual_doc_categories(
    user: User = Depends(current_user),
):
    return [
        {
            "id": item["id"],
            "label": item["label"],
            "short_label": item["short_label"],
            "description": item["description"],
            "forum_label": item["forum_label"],
            "forum_domains": item["forum_domains"],
            "auto_forum_search": item["auto_forum_search"],
        }
        for item in VISUAL_DOC_CATEGORIES
    ]


@router.get("/api/visual-docs/languages")
def list_visual_doc_languages(
    user: User = Depends(current_user),
):
    return [
        {
            "id": item["id"],
            "label": item["label"],
            "native_label": item["native_label"],
            "flag": item["flag"],
        }
        for item in VISUAL_DOC_LANGUAGES
    ]


@router.get("/api/visual-docs")
def list_visual_docs(
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
    sessions: sessionmaker = Depends(get_sessions),
):
    with sessions() as db:
        docs = db.scalars(
            select(VisualDocument)
            .where(VisualDocument.user_id == user.id)
            .order_by(VisualDocument.updated_at.desc(), VisualDocument.created_at.desc())
        )
        return [visual_doc_json(doc, detail=False, app_data_dir=settings.app_data_dir) for doc in docs]


def _validate_async_ingest_sources(
    file_paths: list[tuple[str, Path]],
) -> tuple[bool, int]:
    """Valide rapidement un PDF ou une liste d'images avant mise en file asynchrone (422 immédiat)."""
    suffixes = [Path(name).suffix.lower() for name, _ in file_paths]
    is_pdf = len(file_paths) == 1 and suffixes[0] == ".pdf"
    if not is_pdf and any(suf not in {".png", ".jpg", ".jpeg", ".webp"} for suf in suffixes):
        raise HTTPException(
            415,
            "Envoyez soit un unique fichier PDF, soit une liste d'images PNG, JPEG ou WebP.",
        )
    if not is_pdf:
        for fname, fpath in file_paths:
            _validate_image_bytes(fpath.read_bytes(), fname)
        return False, len(file_paths)

    pdf_path = file_paths[0][1]
    with pdf_path.open("rb") as fh:
        head = fh.read(1024)
    if b"%PDF-" not in head:
        raise HTTPException(422, "Le fichier fourni n'est pas un PDF valide.")
    try:
        reader = PdfReader(str(pdf_path), strict=False)
        if reader.is_encrypted:
            if not reader.decrypt(""):
                raise HTTPException(
                    422,
                    "Ce PDF exige un mot de passe d'ouverture. Déverrouillez-le avant de l'importer.",
                )
        page_count = len(reader.pages)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(422, "Impossible de lire ce fichier PDF.") from exc

    if page_count < 1:
        raise HTTPException(422, "Le PDF ne contient aucune page.")
    if page_count > MAX_VISUAL_DOC_PAGES:
        raise HTTPException(
            422,
            f"Le PDF dépasse la limite de {MAX_VISUAL_DOC_PAGES} pages ({page_count} pages détectées).",
        )
    return True, page_count


@router.post("/api/visual-docs", status_code=201)
async def create_visual_doc(
    response: Response,
    files: list[UploadFile] | None = File(default=None),
    supplementary_files: list[UploadFile] | None = File(default=None),
    cover_image: UploadFile | None = File(default=None),
    youtube_url: str = Form(""),
    title: str = Form(""),
    doc_category: str = Form(""),
    work_language: str = Form(DEFAULT_VISUAL_DOC_LANGUAGE),
    links: str = Form(""),
    enrich_vision: bool = Form(True),
    vision_mode: str = Form(""),
    async_ingest: bool = Form(False),
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
    sessions: sessionmaker = Depends(get_sessions),
):
    """Crée un Document Illustré (PDF/images via Mistral OCR + Vision ou vidéo YouTube horodatée) isolé par `user_id`."""
    clean_youtube_url = (youtube_url or "").strip()
    valid_files = [f for f in (files or []) if f is not None and (f.filename or "").strip()]
    if not valid_files and not clean_youtube_url:
        raise HTTPException(422, "Sélectionnez un fichier PDF/images ou fournissez une URL YouTube principale.")
    if len(valid_files) > MAX_VISUAL_DOC_IMAGES:
        raise HTTPException(422, f"Maximum {MAX_VISUAL_DOC_IMAGES} images par document.")
    resolved_vision_mode = resolve_vision_mode(vision_mode, bool(enrich_vision))

    max_upload_mb = max(settings.max_upload_mb, MAX_VISUAL_DOC_UPLOAD_MB)
    max_total_bytes = max_upload_mb * 1024 * 1024
    prepared_paths: list[tuple[str, Path]] = []
    prepared_supp_paths: list[tuple[str, Path]] = []
    cover_raw_data: tuple[str, bytes] | None = None
    total_bytes = 0

    with tempfile.TemporaryDirectory(prefix="clair_vdoc_upload_") as tmp_dir:
        tmp_root = Path(tmp_dir)
        for idx, upload in enumerate(valid_files):
            clean_name = Path((upload.filename or "document").replace("\\", "/")).name[:255] or "document"
            tmp_path = tmp_root / f"main_{idx}_{clean_name}"
            written = await stream_upload_to_file(
                upload,
                tmp_path,
                max_bytes=max_total_bytes,
                remaining_total_bytes=max_total_bytes - total_bytes,
                limit_label_mb=max_upload_mb,
            )
            total_bytes += written
            if written == 0:
                raise HTTPException(422, f"Le fichier « {upload.filename or 'sans nom'} » est vide.")
            prepared_paths.append((clean_name, tmp_path))

        if supplementary_files:
            for idx, supp_up in enumerate(supplementary_files[:MAX_LINKS_PER_VISUAL_DOC]):
                s_name = Path((supp_up.filename or "complement.pdf").replace("\\", "/")).name[:200] or "complement.pdf"
                tmp_path = tmp_root / f"supp_{idx}_{s_name}"
                written = await stream_upload_to_file(
                    supp_up,
                    tmp_path,
                    max_bytes=max_total_bytes,
                    remaining_total_bytes=max_total_bytes - total_bytes,
                    limit_label_mb=max_upload_mb,
                )
                if written == 0:
                    continue
                total_bytes += written
                prepared_supp_paths.append((s_name, tmp_path))

        if cover_image is not None:
            try:
                c_raw = await cover_image.read(15 * 1024 * 1024 + 1)
            finally:
                await cover_image.close()
            if c_raw:
                if len(c_raw) > 15 * 1024 * 1024:
                    raise HTTPException(413, "L'image de couverture ne doit pas dépasser 15 Mo.")
                c_name = Path((cover_image.filename or "cover.png").replace("\\", "/")).name[:200] or "cover.png"
                cover_raw_data = (c_name, c_raw)

        is_youtube_primary = bool(clean_youtube_url and not prepared_paths)
        first_name = prepared_paths[0][0] if prepared_paths else "youtube-video"
        default_title = (
            Path(first_name).stem.replace("_", " ").replace("-", " ").strip()[:180] or "Document illustré"
            if prepared_paths
            else "Vidéo YouTube"
        )
        resolved_title = (title or "").strip()[:200] or default_title
        raw_cat = (doc_category or "").strip().lower()
        if raw_cat and raw_cat != "auto":
            valid_ids = {c["id"] for c in VISUAL_DOC_CATEGORIES}
            if raw_cat not in valid_ids:
                raise HTTPException(422, f"Type de document inconnu : {raw_cat}")
            resolved_category = normalize_visual_doc_category(raw_cat)
        else:
            resolved_category = infer_visual_doc_category(title=resolved_title, filename=first_name)
        raw_lang = (work_language or "").strip().lower()
        if raw_lang:
            if not is_valid_visual_doc_language(raw_lang):
                raise HTTPException(422, f"Langue de travail inconnue : {raw_lang}")
            resolved_language = normalize_visual_doc_language(raw_lang)
        else:
            resolved_language = DEFAULT_VISUAL_DOC_LANGUAGE
        doc_id = str(uuid4())
        slug = make_visual_doc_slug(resolved_title or first_name)
        initial_urls = parse_raw_urls_input(links)
        if clean_youtube_url and not is_youtube_primary and clean_youtube_url not in initial_urls:
            initial_urls = [clean_youtube_url, *initial_urls][:MAX_LINKS_PER_VISUAL_DOC]

        if async_ingest and not is_youtube_primary:
            is_pdf, initial_page_count = await asyncio.to_thread(_validate_async_ingest_sources, prepared_paths)
            doc_dir = get_visual_doc_dir(settings.app_data_dir, doc_id)
            warnings_async: list[str] = []
            if cover_raw_data is not None:
                try:
                    await asyncio.to_thread(
                        save_visual_doc_cover_image,
                        settings.app_data_dir,
                        doc_id,
                        cover_raw_data[1],
                        cover_raw_data[0],
                    )
                except Exception as cover_exc:
                    warnings_async.append(
                        f"Image de couverture ignorée : {getattr(cover_exc, 'detail', str(cover_exc))}"
                    )
            await asyncio.to_thread(
                stage_ingest_sources,
                doc_dir,
                source_files=prepared_paths,
                supplementary_files=prepared_supp_paths,
                initial_urls=initial_urls,
                slug=slug,
                title=resolved_title,
                doc_category=resolved_category,
                work_language=resolved_language,
                vision_mode=resolved_vision_mode,
                is_pdf=is_pdf,
                page_count=initial_page_count,
            )
            try:
                with sessions() as db:
                    item = VisualDocument(
                        id=doc_id,
                        user_id=user.id,
                        slug=slug,
                        title=resolved_title,
                        filename=first_name if len(prepared_paths) == 1 else f"{len(prepared_paths)} images ({first_name}…)"[:255],
                        source_type="pdf" if is_pdf else "images",
                        doc_category=resolved_category,
                        work_language=resolved_language,
                        ocr_model="",
                        vision_enriched=False,
                        vision_mode=resolved_vision_mode,
                        ingest_status="queued",
                        ingest_stage="En file d'attente",
                        ingest_done=0,
                        ingest_total=initial_page_count,
                        ingest_error="",
                        page_count=initial_page_count,
                        figure_count=0,
                        compiled_markdown="",
                        pages_meta=[],
                        toc_index=[],
                        external_links=[],
                        warnings=warnings_async,
                    )
                    db.add(item)
                    db.commit()
                    db.refresh(item)
                    payload = visual_doc_json(item, detail=True, app_data_dir=settings.app_data_dir)
                visual_doc_jobs.start_job(doc_id, settings=settings, sessions=sessions)
                response.status_code = 202
                return payload
            except Exception:
                remove_visual_doc_dir(settings.app_data_dir, doc_id)
                raise

        prepared_files = [(name, path.read_bytes()) for name, path in prepared_paths]
        prepared_supp_files = [(name, path.read_bytes()) for name, path in prepared_supp_paths]

    try:
        if is_youtube_primary:
            result = await ingest_youtube_primary_visual_doc(
                settings=settings,
                app_data_dir=settings.app_data_dir,
                doc_id=doc_id,
                slug=slug,
                raw_url=clean_youtube_url,
                title=(title or "").strip(),
                doc_category=resolved_category,
                work_language=resolved_language,
                skip_thumbnail_cover=cover_raw_data is not None,
            )
            resolved_title = str(result.get("title") or resolved_title)[:200]
            if not (title or "").strip():
                slug = make_visual_doc_slug(resolved_title)
        else:
            result = await ingest_visual_document(
                settings=settings,
                app_data_dir=settings.app_data_dir,
                doc_id=doc_id,
                slug=slug,
                title=resolved_title,
                files=prepared_files,
                enrich_vision=bool(enrich_vision),
                vision_mode=resolved_vision_mode,
                work_language=resolved_language,
            )
    except providers.ProviderError as exc:
        raise HTTPException(502, str(exc)) from exc

    extracted_links: list[dict] = []
    warnings_combined = list(result.get("warnings") or [])
    sem = asyncio.Semaphore(3)

    if prepared_supp_files:
        async def _ingest_one_supp(fname: str, raw_b: bytes):
            async with sem:
                return await extract_and_summarize_supplementary_file(
                    settings,
                    settings.app_data_dir,
                    doc_id,
                    filename=fname,
                    raw_bytes=raw_b,
                    doc_title=resolved_title,
                    doc_slug=slug,
                    doc_category=resolved_category,
                    work_language=resolved_language,
                )

        supp_outcomes = await asyncio.gather(
            *(_ingest_one_supp(fn, rb) for fn, rb in prepared_supp_files),
            return_exceptions=True,
        )
        for (fn, _), outcome in zip(prepared_supp_files, supp_outcomes):
            if isinstance(outcome, dict):
                extracted_links.append(outcome)
            else:
                detail_msg = getattr(outcome, "detail", str(outcome))
                warnings_combined.append(f"Document complémentaire ignoré ({fn}) : {detail_msg}")

    if initial_urls:
        async def _ingest_one_url(u: str):
            async with sem:
                return await extract_and_summarize_visual_doc_link(
                    settings,
                    u,
                    doc_title=resolved_title,
                    doc_category=resolved_category,
                    work_language=resolved_language,
                )

        link_outcomes = await asyncio.gather(*(_ingest_one_url(u) for u in initial_urls), return_exceptions=True)
        for u, outcome in zip(initial_urls, link_outcomes):
            if isinstance(outcome, dict):
                extracted_links.append(outcome)
            else:
                detail_msg = getattr(outcome, "detail", str(outcome))
                warnings_combined.append(f"Lien ignoré ({u}) : {detail_msg}")

    if cover_raw_data is not None:
        try:
            await asyncio.to_thread(
                save_visual_doc_cover_image,
                settings.app_data_dir,
                doc_id,
                cover_raw_data[1],
                cover_raw_data[0],
            )
        except Exception as cover_exc:
            warnings_combined.append(f"Image de couverture ignorée : {getattr(cover_exc, 'detail', str(cover_exc))}")

    try:
        with sessions() as db:
            item = VisualDocument(
                id=doc_id,
                user_id=user.id,
                slug=slug,
                title=resolved_title,
                filename=(
                    str(result.get("filename") or first_name)[:255]
                    if is_youtube_primary
                    else (first_name if len(prepared_files) == 1 else f"{len(prepared_files)} images ({first_name}…)"[:255])
                ),
                source_type=result["source_type"],
                doc_category=resolved_category,
                work_language=resolved_language,
                ocr_model=result["ocr_model"],
                vision_enriched=result["vision_enriched"],
                vision_mode=resolved_vision_mode,
                ingest_status="ready",
                ingest_stage="",
                ingest_done=result["page_count"],
                ingest_total=result["page_count"],
                ingest_error="",
                page_count=result["page_count"],
                figure_count=result["figure_count"],
                compiled_markdown=result["compiled_markdown"],
                pages_meta=result["pages_meta"],
                toc_index=result.get("toc_index") or extract_visual_doc_toc(result.get("pages_meta") or []),
                external_links=extracted_links,
                warnings=warnings_combined,
            )
            db.add(item)
            db.commit()
            db.refresh(item)
            return visual_doc_json(item, detail=True, app_data_dir=settings.app_data_dir)
    except Exception:
        remove_visual_doc_dir(settings.app_data_dir, doc_id)
        raise


@router.get("/api/visual-docs/{doc_id}")
def read_visual_doc(
    doc_id: str,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
    sessions: sessionmaker = Depends(get_sessions),
):
    with sessions() as db:
        item = db.scalar(
            select(VisualDocument).where(VisualDocument.id == doc_id, VisualDocument.user_id == user.id)
        )
        if not item:
            raise HTTPException(404, "Document illustré introuvable")
        return visual_doc_json(item, detail=True, app_data_dir=settings.app_data_dir)


@router.patch("/api/visual-docs/{doc_id}")
def update_visual_doc(
    doc_id: str,
    body: UpdateVisualDocumentRequest,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
    sessions: sessionmaker = Depends(get_sessions),
):
    with sessions() as db:
        item = db.scalar(
            select(VisualDocument).where(VisualDocument.id == doc_id, VisualDocument.user_id == user.id)
        )
        if not item:
            raise HTTPException(404, "Document illustré introuvable")
        if body.title is not None:
            item.title = body.title
            if body.filename is None and item.filename:
                orig_ext = Path(item.filename).suffix
                if orig_ext and len(orig_ext) <= 8 and not body.title.lower().endswith(orig_ext.lower()):
                    item.filename = f"{body.title}{orig_ext}"[:255]
                else:
                    item.filename = body.title[:255]
        if body.filename is not None:
            item.filename = body.filename
        if body.doc_category is not None:
            item.doc_category = body.doc_category
        if body.work_language is not None:
            item.work_language = body.work_language
        if body.compiled_markdown is not None:
            if getattr(item, "ingest_status", "ready") in ACTIVE_INGEST_STATUSES:
                raise HTTPException(409, "Attendez la fin de l'ingestion avant de modifier le Markdown.")
            item.compiled_markdown = body.compiled_markdown
        item.updated_at = now()
        db.commit()
        db.refresh(item)
        return visual_doc_json(item, detail=True, app_data_dir=settings.app_data_dir)


@router.post("/api/visual-docs/{doc_id}/resume", status_code=202)
async def resume_visual_doc_ingest(
    doc_id: str,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
    sessions: sessionmaker = Depends(get_sessions),
):
    with sessions() as db:
        item = db.scalar(
            select(VisualDocument).where(VisualDocument.id == doc_id, VisualDocument.user_id == user.id)
        )
        if not item:
            raise HTTPException(404, "Document illustré introuvable")
        status_now = getattr(item, "ingest_status", "ready") or "ready"
        if status_now in ACTIVE_INGEST_STATUSES or visual_doc_jobs.is_running(doc_id):
            raise HTTPException(409, "L'ingestion de ce document est déjà en cours.")
        if status_now == "ready":
            raise HTTPException(409, "Ce document est déjà prêt.")
        doc_dir = get_visual_doc_dir(settings.app_data_dir, doc_id)
        if not has_staged_ingest_sources(doc_dir):
            raise HTTPException(422, "Les fichiers sources stagés ne sont plus disponibles pour reprendre l'ingestion.")
        item.ingest_status = "queued"
        item.ingest_stage = "Reprise en file d'attente"
        item.ingest_error = ""
        item.updated_at = now()
        db.commit()
        db.refresh(item)
        payload = visual_doc_json(item, detail=True, app_data_dir=settings.app_data_dir)
    visual_doc_jobs.start_job(doc_id, settings=settings, sessions=sessions)
    return payload


@router.post("/api/visual-docs/{doc_id}/translate")
async def translate_visual_doc(
    doc_id: str,
    body: TranslateVisualDocumentRequest,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
    sessions: sessionmaker = Depends(get_sessions),
):
    with sessions() as db:
        item = db.scalar(
            select(VisualDocument).where(VisualDocument.id == doc_id, VisualDocument.user_id == user.id)
        )
        if not item:
            raise HTTPException(404, "Document illustré introuvable")
        if getattr(item, "ingest_status", "ready") in ACTIVE_INGEST_STATUSES:
            raise HTTPException(409, "Attendez la fin de l'ingestion avant de traduire ce document.")
        target_lang = body.work_language or normalize_visual_doc_language(getattr(item, "work_language", None))
        if target_lang == "auto":
            raise HTTPException(422, "Sélectionnez une langue cible explicite avant de traduire le document.")
        slug = item.slug
        title = item.title
        pages_meta = list(item.pages_meta if isinstance(item.pages_meta, list) else [])

    if not pages_meta:
        raise HTTPException(422, "Ce document ne contient aucune page à traduire.")

    new_compiled_md, new_pages_meta, _did_translate = await translate_visual_doc_pages(
        settings,
        slug=slug,
        title=title,
        pages_meta=pages_meta,
        work_language=target_lang,
        force=True,
        translate_figures=True,
    )

    with sessions() as db:
        item = db.scalar(
            select(VisualDocument)
            .where(VisualDocument.id == doc_id, VisualDocument.user_id == user.id)
            .with_for_update()
        )
        if not item:
            raise HTTPException(404, "Document illustré introuvable")
        item.work_language = target_lang
        item.compiled_markdown = new_compiled_md
        item.pages_meta = new_pages_meta
        item.toc_index = extract_visual_doc_toc(new_pages_meta)
        item.updated_at = now()
        db.commit()
        db.refresh(item)
        return visual_doc_json(item, detail=True, app_data_dir=settings.app_data_dir)


@router.post("/api/visual-docs/{doc_id}/share-family")
async def share_visual_doc_with_family(
    doc_id: str,
    body: ShareVisualDocFamilyRequest,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
    sessions: sessionmaker = Depends(get_sessions),
):
    with sessions() as db:
        sender = db.get(User, user.id)
        if not sender or not sender.family_group_id:
            raise HTTPException(400, "Vous n'appartenez à aucun groupe familial.")

        source = db.scalar(
            select(VisualDocument).where(VisualDocument.id == doc_id, VisualDocument.user_id == user.id)
        )
        if not source:
            raise HTTPException(404, "Document illustré introuvable")
        if getattr(source, "ingest_status", "ready") in ACTIVE_INGEST_STATUSES:
            raise HTTPException(409, "Attendez la fin de l'ingestion avant de partager ce document.")

        if any(tid == user.id for tid in body.target_user_ids):
            raise HTTPException(422, "Vous ne pouvez pas vous transférer un document à vous-même.")

        targets = list(
            db.scalars(
                select(User).where(
                    User.id.in_(body.target_user_ids),
                    User.family_group_id == sender.family_group_id,
                    User.active.is_(True),
                )
            )
        )
        targets_by_id = {t.id: t for t in targets}
        if len(targets_by_id) != len(body.target_user_ids):
            raise HTTPException(404, "Membre de la famille introuvable.")

        ordered_targets = [targets_by_id[tid] for tid in body.target_user_ids]

        if body.mode == "move":
            target = ordered_targets[0]
            locked_source = db.scalar(
                select(VisualDocument)
                .where(VisualDocument.id == doc_id, VisualDocument.user_id == user.id)
                .with_for_update()
            )
            if not locked_source:
                raise HTTPException(404, "Document illustré introuvable")
            db.execute(
                delete(ConversationVisualDoc).where(ConversationVisualDoc.visual_doc_id == locked_source.id)
            )
            locked_source.user_id = target.id
            locked_source.updated_at = now()
            db.commit()
            return {
                "mode": "move",
                "source_doc_id": locked_source.id,
                "recipients": [
                    {
                        "user_id": target.id,
                        "username": target.username,
                        "doc_id": locked_source.id,
                        "slug": locked_source.slug,
                    }
                ],
            }

        source_snapshot = {
            "id": source.id,
            "slug": source.slug,
            "title": source.title,
            "filename": source.filename,
            "source_type": source.source_type or "pdf",
            "doc_category": source.doc_category or "general",
            "work_language": getattr(source, "work_language", DEFAULT_VISUAL_DOC_LANGUAGE) or DEFAULT_VISUAL_DOC_LANGUAGE,
            "ocr_model": source.ocr_model or "",
            "vision_enriched": bool(source.vision_enriched),
            "vision_mode": getattr(source, "vision_mode", "smart") or "smart",
            "page_count": int(source.page_count or 0),
            "figure_count": int(source.figure_count or 0),
            "compiled_markdown": source.compiled_markdown or "",
            "pages_meta": list(source.pages_meta) if isinstance(source.pages_meta, list) else [],
            "toc_index": list(source.toc_index) if isinstance(getattr(source, "toc_index", None), list) else [],
            "external_links": list(source.external_links) if isinstance(source.external_links, list) else [],
            "warnings": list(source.warnings) if isinstance(source.warnings, list) else [],
        }
        target_specs = [(t.id, t.username) for t in ordered_targets]

    created_doc_ids: list[str] = []
    clones_to_insert: list[tuple[str, str, dict]] = []
    try:
        for target_id, target_username in target_specs:
            new_doc_id = str(uuid4())
            new_slug = make_visual_doc_slug(source_snapshot["title"] or source_snapshot["filename"])
            await asyncio.to_thread(
                clone_visual_doc_assets_dir,
                settings.app_data_dir,
                source_snapshot["id"],
                new_doc_id,
            )
            created_doc_ids.append(new_doc_id)
            new_md, new_pages, new_links = rewrite_visual_doc_payload_refs(
                source_snapshot["compiled_markdown"],
                source_snapshot["pages_meta"],
                source_snapshot["external_links"],
                old_slug=source_snapshot["slug"],
                new_slug=new_slug,
                old_doc_id=source_snapshot["id"],
                new_doc_id=new_doc_id,
            )
            clones_to_insert.append(
                (
                    target_id,
                    target_username,
                    {
                        "id": new_doc_id,
                        "slug": new_slug,
                        "compiled_markdown": new_md,
                        "pages_meta": new_pages,
                        "external_links": new_links,
                    },
                )
            )

        recipients_out: list[dict] = []
        with sessions() as db:
            for target_id, target_username, clone_data in clones_to_insert:
                clone_item = VisualDocument(
                    id=clone_data["id"],
                    user_id=target_id,
                    slug=clone_data["slug"],
                    title=source_snapshot["title"],
                    filename=source_snapshot["filename"],
                    source_type=source_snapshot["source_type"],
                    doc_category=source_snapshot["doc_category"],
                    work_language=source_snapshot["work_language"],
                    ocr_model=source_snapshot["ocr_model"],
                    vision_enriched=source_snapshot["vision_enriched"],
                    vision_mode=source_snapshot["vision_mode"],
                    ingest_status="ready",
                    page_count=source_snapshot["page_count"],
                    figure_count=source_snapshot["figure_count"],
                    compiled_markdown=clone_data["compiled_markdown"],
                    pages_meta=clone_data["pages_meta"],
                    toc_index=source_snapshot["toc_index"],
                    external_links=clone_data["external_links"],
                    warnings=source_snapshot["warnings"],
                )
                db.add(clone_item)
                recipients_out.append(
                    {
                        "user_id": target_id,
                        "username": target_username,
                        "doc_id": clone_data["id"],
                        "slug": clone_data["slug"],
                    }
                )
            db.commit()

        return {
            "mode": "copy",
            "source_doc_id": source_snapshot["id"],
            "recipients": recipients_out,
        }
    except Exception:
        for orphan_id in created_doc_ids:
            remove_visual_doc_dir(settings.app_data_dir, orphan_id)
        raise


@router.post("/api/visual-docs/{doc_id}/cover")
async def upload_visual_doc_cover(
    doc_id: str,
    file: UploadFile = File(...),
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
    sessions: sessionmaker = Depends(get_sessions),
):
    try:
        raw = await file.read(15 * 1024 * 1024 + 1)
    finally:
        await file.close()
    if not raw:
        raise HTTPException(422, "L'image de couverture est vide.")
    if len(raw) > 15 * 1024 * 1024:
        raise HTTPException(413, "L'image de couverture ne doit pas dépasser 15 Mo.")
    clean_name = Path((file.filename or "cover.png").replace("\\", "/")).name[:200] or "cover.png"

    with sessions() as db:
        item = db.scalar(
            select(VisualDocument).where(VisualDocument.id == doc_id, VisualDocument.user_id == user.id)
        )
        if not item:
            raise HTTPException(404, "Document illustré introuvable")

    await asyncio.to_thread(save_visual_doc_cover_image, settings.app_data_dir, doc_id, raw, clean_name)

    with sessions() as db:
        item = db.scalar(
            select(VisualDocument)
            .where(VisualDocument.id == doc_id, VisualDocument.user_id == user.id)
            .with_for_update()
        )
        if not item:
            raise HTTPException(404, "Document illustré introuvable")
        item.updated_at = now()
        db.commit()
        db.refresh(item)
        return visual_doc_json(item, detail=True, app_data_dir=settings.app_data_dir)


@router.delete("/api/visual-docs/{doc_id}/cover")
def reset_visual_doc_cover(
    doc_id: str,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
    sessions: sessionmaker = Depends(get_sessions),
):
    with sessions() as db:
        item = db.scalar(
            select(VisualDocument)
            .where(VisualDocument.id == doc_id, VisualDocument.user_id == user.id)
            .with_for_update()
        )
        if not item:
            raise HTTPException(404, "Document illustré introuvable")
        remove_visual_doc_cover_image(settings.app_data_dir, doc_id)
        item.updated_at = now()
        db.commit()
        db.refresh(item)
        return visual_doc_json(item, detail=True, app_data_dir=settings.app_data_dir)


@router.delete("/api/visual-docs/{doc_id}", status_code=204)
async def delete_visual_doc(
    doc_id: str,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
    sessions: sessionmaker = Depends(get_sessions),
):
    with sessions() as db:
        exists = db.scalar(
            select(VisualDocument.id).where(VisualDocument.id == doc_id, VisualDocument.user_id == user.id)
        )
        if not exists:
            raise HTTPException(404, "Document illustré introuvable")

    await visual_doc_jobs.cancel_for_delete(doc_id, timeout_seconds=5.0)

    with sessions() as db:
        item = db.scalar(
            select(VisualDocument)
            .where(VisualDocument.id == doc_id, VisualDocument.user_id == user.id)
            .with_for_update()
        )
        if not item:
            raise HTTPException(404, "Document illustré introuvable")
        db.delete(item)
        db.commit()
    remove_visual_doc_dir(settings.app_data_dir, doc_id)
    return Response(status_code=204)


@router.post("/api/visual-docs/{doc_id}/links")
async def add_links_to_visual_doc(
    doc_id: str,
    body: AddVisualDocLinksRequest,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
    sessions: sessionmaker = Depends(get_sessions),
):
    raw_inputs = list(body.urls or [])
    if body.url and body.url.strip():
        raw_inputs.append(body.url.strip())
    urls = parse_raw_urls_input(raw_inputs)
    if not urls:
        raise HTTPException(422, "Fournissez au moins une adresse URL valide (forum, site ou vidéo YouTube).")

    with sessions() as db:
        item = db.scalar(
            select(VisualDocument).where(VisualDocument.id == doc_id, VisualDocument.user_id == user.id)
        )
        if not item:
            raise HTTPException(404, "Document illustré introuvable")
        doc_title = item.title
        doc_slug = item.slug
        doc_category = item.doc_category or "general"
        doc_work_language = getattr(item, "work_language", DEFAULT_VISUAL_DOC_LANGUAGE) or DEFAULT_VISUAL_DOC_LANGUAGE
        existing_links = list(item.external_links if isinstance(item.external_links, list) else [])

    existing_by_url = {str(l.get("url") or "").strip(): l for l in existing_links}
    new_count = sum(1 for u in urls if u not in existing_by_url)
    if len(existing_links) + new_count > MAX_LINKS_PER_VISUAL_DOC:
        raise HTTPException(422, f"Maximum {MAX_LINKS_PER_VISUAL_DOC} liens externes par document illustré.")

    sem = asyncio.Semaphore(3)
    custom_title = (body.title or "").strip() if len(urls) == 1 else ""

    async def _process_one(u: str):
        async with sem:
            prev = existing_by_url.get(u)
            return await extract_and_summarize_visual_doc_link(
                settings,
                u,
                doc_title=doc_title,
                doc_category=doc_category,
                work_language=doc_work_language,
                custom_title=custom_title,
                existing_id=str(prev["id"]) if prev and prev.get("id") else None,
            )

    results = await asyncio.gather(*(_process_one(u) for u in urls), return_exceptions=True)
    added_entries: list[dict] = []
    first_error: Exception | None = None
    for res in results:
        if isinstance(res, dict):
            added_entries.append(res)
        elif isinstance(res, Exception) and first_error is None:
            first_error = res

    if not added_entries and first_error is not None:
        if isinstance(first_error, HTTPException):
            raise first_error
        raise HTTPException(422, str(first_error))

    with sessions() as db:
        item = db.scalar(
            select(VisualDocument)
            .where(VisualDocument.id == doc_id, VisualDocument.user_id == user.id)
            .with_for_update()
        )
        if not item:
            raise HTTPException(404, "Document illustré introuvable")
        merged = list(item.external_links if isinstance(item.external_links, list) else [])
        idx_by_url = {str(entry.get("url") or ""): i for i, entry in enumerate(merged)}
        for new_entry in added_entries:
            u_key = str(new_entry.get("url") or "")
            if u_key in idx_by_url:
                merged[idx_by_url[u_key]] = new_entry
            else:
                idx_by_url[u_key] = len(merged)
                merged.append(new_entry)
        item.external_links = merged[:MAX_LINKS_PER_VISUAL_DOC]
        item.updated_at = now()
        db.commit()
        db.refresh(item)
        return visual_doc_json(item, detail=True, app_data_dir=settings.app_data_dir)


@router.post("/api/visual-docs/{doc_id}/supplementary-files")
async def add_supplementary_files_to_visual_doc(
    doc_id: str,
    files: list[UploadFile] = File(...),
    doc_role: str = Form(""),
    title: str = Form(""),
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
    sessions: sessionmaker = Depends(get_sessions),
):
    if not files:
        raise HTTPException(422, "Sélectionnez au moins un document complémentaire (PDF, Word, MD, TXT, Image).")

    with sessions() as db:
        item = db.scalar(
            select(VisualDocument).where(VisualDocument.id == doc_id, VisualDocument.user_id == user.id)
        )
        if not item:
            raise HTTPException(404, "Document illustré introuvable")
        doc_title = item.title
        doc_slug = item.slug
        doc_category = item.doc_category or "general"
        doc_work_language = getattr(item, "work_language", DEFAULT_VISUAL_DOC_LANGUAGE) or DEFAULT_VISUAL_DOC_LANGUAGE
        existing_links = list(item.external_links if isinstance(item.external_links, list) else [])

    if len(existing_links) + len(files) > MAX_LINKS_PER_VISUAL_DOC:
        raise HTTPException(422, f"Maximum {MAX_LINKS_PER_VISUAL_DOC} ressources complémentaires par document.")

    max_total_bytes = max(settings.max_upload_mb, 40) * 1024 * 1024
    prepared: list[tuple[str, bytes]] = []
    total_bytes = 0
    for upload in files:
        try:
            raw = await upload.read(max_total_bytes - total_bytes + 1)
        finally:
            await upload.close()
        total_bytes += len(raw)
        if total_bytes > max_total_bytes:
            raise HTTPException(413, f"La taille totale des fichiers dépasse {max(settings.max_upload_mb, 40)} Mo.")
        if not raw:
            raise HTTPException(422, f"Le fichier « {upload.filename or 'sans nom'} » est vide.")
        clean_name = Path((upload.filename or "complement.pdf").replace("\\", "/")).name[:200] or "complement.pdf"
        prepared.append((clean_name, raw))

    sem = asyncio.Semaphore(3)
    custom_title = (title or "").strip() if len(prepared) == 1 else ""

    async def _process_file(fname: str, raw_b: bytes):
        async with sem:
            return await extract_and_summarize_supplementary_file(
                settings,
                settings.app_data_dir,
                doc_id,
                filename=fname,
                raw_bytes=raw_b,
                doc_title=doc_title,
                doc_slug=doc_slug,
                doc_category=doc_category,
                work_language=doc_work_language,
                doc_role=doc_role,
                custom_title=custom_title,
            )

    outcomes = await asyncio.gather(*(_process_file(fn, rb) for fn, rb in prepared), return_exceptions=True)
    added_entries: list[dict] = []
    first_err: Exception | None = None
    for res in outcomes:
        if isinstance(res, dict):
            added_entries.append(res)
        elif isinstance(res, Exception) and first_err is None:
            first_err = res

    if not added_entries and first_err is not None:
        _logger.warning(
            "Échec d'ajout de document complémentaire sur %s : %s (%s)",
            doc_id,
            type(first_err).__name__,
            getattr(first_err, "detail", str(first_err)),
        )
        if isinstance(first_err, HTTPException):
            raise first_err
        raise HTTPException(422, str(first_err))

    with sessions() as db:
        item = db.scalar(
            select(VisualDocument)
            .where(VisualDocument.id == doc_id, VisualDocument.user_id == user.id)
            .with_for_update()
        )
        if not item:
            for e in added_entries:
                remove_supplementary_file(settings.app_data_dir, doc_id, e.get("storage_name"))
            raise HTTPException(404, "Document illustré introuvable")
        merged = list(item.external_links if isinstance(item.external_links, list) else [])
        merged.extend(added_entries)
        item.external_links = merged[:MAX_LINKS_PER_VISUAL_DOC]
        item.updated_at = now()
        db.commit()
        db.refresh(item)
        return visual_doc_json(item, detail=True, app_data_dir=settings.app_data_dir)


@router.get("/api/visual-docs/{doc_id}/supplementary-files/{link_id}")
def serve_visual_doc_supplementary_file(
    doc_id: str,
    link_id: str,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
    sessions: sessionmaker = Depends(get_sessions),
):
    with sessions() as db:
        item = db.scalar(
            select(VisualDocument).where(VisualDocument.id == doc_id, VisualDocument.user_id == user.id)
        )
        if not item:
            raise HTTPException(404, "Document illustré introuvable")
        links_list = item.external_links if isinstance(item.external_links, list) else []
        target = next((l for l in links_list if str(l.get("id")) == link_id and l.get("link_type") == "document"), None)
        if not target or not target.get("storage_name"):
            raise HTTPException(404, "Fichier complémentaire introuvable")
        storage_name = str(target["storage_name"])
        orig_filename = str(target.get("filename") or storage_name)
        mime_type = str(target.get("mime_type") or "application/octet-stream")

    file_path = resolve_supplementary_file_path(settings.app_data_dir, doc_id, storage_name)
    if file_path is None:
        raise HTTPException(404, "Fichier introuvable sur le disque")

    try:
        with file_path.open("rb") as fh:
            magic_head = fh.read(64)
    except OSError as exc:
        raise HTTPException(404, "Fichier introuvable sur le disque") from exc

    declared_mime = (mime_type or "application/octet-stream").split(";", 1)[0].strip().lower()
    is_safe_inline = (
        (declared_mime == "application/pdf" and magic_head.startswith(b"%PDF-"))
        or (declared_mime == "image/png" and magic_head.startswith(b"\x89PNG\r\n\x1a\n"))
        or (declared_mime == "image/jpeg" and magic_head.startswith(b"\xff\xd8\xff"))
        or (declared_mime == "image/gif" and magic_head[:6] in (b"GIF87a", b"GIF89a"))
        or (
            declared_mime == "image/webp"
            and len(magic_head) >= 12
            and magic_head[:4] == b"RIFF"
            and magic_head[8:12] == b"WEBP"
        )
        or (declared_mime == "text/plain" and b"\x00" not in magic_head)
    )
    disposition = "inline" if is_safe_inline else "attachment"
    serve_mime = "text/plain; charset=utf-8" if (is_safe_inline and declared_mime == "text/plain") else (
        declared_mime if is_safe_inline else "application/octet-stream"
    )
    return FileResponse(
        file_path,
        media_type=serve_mime,
        filename=orig_filename,
        content_disposition_type=disposition,
        headers={
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": (
                "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; frame-ancestors 'self';"
            ),
        },
    )


@router.post("/api/visual-docs/{doc_id}/links/{link_id}/refresh")
async def refresh_visual_doc_link(
    doc_id: str,
    link_id: str,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
    sessions: sessionmaker = Depends(get_sessions),
):
    with sessions() as db:
        item = db.scalar(
            select(VisualDocument).where(VisualDocument.id == doc_id, VisualDocument.user_id == user.id)
        )
        if not item:
            raise HTTPException(404, "Document illustré introuvable")
        links_list = list(item.external_links if isinstance(item.external_links, list) else [])
        target = next((l for l in links_list if str(l.get("id")) == link_id), None)
        if not target or not target.get("url"):
            raise HTTPException(404, "Ressource introuvable sur ce document")
        doc_title = item.title
        doc_slug = item.slug
        doc_category = item.doc_category or "general"
        doc_work_language = getattr(item, "work_language", DEFAULT_VISUAL_DOC_LANGUAGE) or DEFAULT_VISUAL_DOC_LANGUAGE
        target_snapshot = dict(target)

    if target_snapshot.get("link_type") == "document":
        file_path = resolve_supplementary_file_path(
            settings.app_data_dir, doc_id, str(target_snapshot.get("storage_name") or "")
        )
        if file_path is None:
            raise HTTPException(404, "Le fichier source n'est plus disponible pour ré-analyse.")
        raw_bytes = await asyncio.to_thread(file_path.read_bytes)
        refreshed = await extract_and_summarize_supplementary_file(
            settings,
            settings.app_data_dir,
            doc_id,
            filename=str(target_snapshot.get("filename") or file_path.name),
            raw_bytes=raw_bytes,
            doc_title=doc_title,
            doc_slug=doc_slug,
            doc_category=doc_category,
            work_language=doc_work_language,
            doc_role=str(target_snapshot.get("doc_role") or ""),
            custom_title=str(target_snapshot.get("title") or ""),
            existing_id=link_id,
            existing_storage_name=str(target_snapshot.get("storage_name") or ""),
            existing_asset_prefix=str(target_snapshot.get("asset_prefix") or "") or None,
        )
    else:
        refreshed = await extract_and_summarize_visual_doc_link(
            settings,
            str(target_snapshot["url"]),
            doc_title=doc_title,
            doc_category=doc_category,
            work_language=doc_work_language,
            existing_id=link_id,
        )

    with sessions() as db:
        item = db.scalar(
            select(VisualDocument)
            .where(VisualDocument.id == doc_id, VisualDocument.user_id == user.id)
            .with_for_update()
        )
        if not item:
            raise HTTPException(404, "Document illustré introuvable")
        updated_links = [
            refreshed if str(entry.get("id")) == link_id else entry
            for entry in (item.external_links if isinstance(item.external_links, list) else [])
        ]
        item.external_links = updated_links
        item.updated_at = now()
        db.commit()
        db.refresh(item)
        return visual_doc_json(item, detail=True, app_data_dir=settings.app_data_dir)


@router.patch("/api/visual-docs/{doc_id}/links/{link_id}")
def update_visual_doc_link(
    doc_id: str,
    link_id: str,
    body: UpdateVisualDocLinkRequest,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
    sessions: sessionmaker = Depends(get_sessions),
):
    with sessions() as db:
        item = db.scalar(
            select(VisualDocument)
            .where(VisualDocument.id == doc_id, VisualDocument.user_id == user.id)
            .with_for_update()
        )
        if not item:
            raise HTTPException(404, "Document illustré introuvable")
        current = list(item.external_links if isinstance(item.external_links, list) else [])
        found = False
        updated_links: list[dict] = []
        for entry in current:
            if str(entry.get("id")) == link_id:
                found = True
                cloned = dict(entry)
                if body.title is not None:
                    cloned["title"] = body.title
                    if body.filename is None and cloned.get("link_type") == "document" and cloned.get("filename"):
                        orig_ext = Path(str(cloned["filename"])).suffix
                        if orig_ext and len(orig_ext) <= 8 and not body.title.lower().endswith(orig_ext.lower()):
                            cloned["filename"] = f"{body.title}{orig_ext}"[:255]
                        else:
                            cloned["filename"] = body.title[:255]
                if body.filename is not None:
                    cloned["filename"] = body.filename
                updated_links.append(cloned)
            else:
                updated_links.append(entry)
        if not found:
            raise HTTPException(404, "Ressource introuvable sur ce document")
        item.external_links = updated_links
        item.updated_at = now()
        db.commit()
        db.refresh(item)
        return visual_doc_json(item, detail=True, app_data_dir=settings.app_data_dir)


@router.delete("/api/visual-docs/{doc_id}/links/{link_id}")
def delete_visual_doc_link(
    doc_id: str,
    link_id: str,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
    sessions: sessionmaker = Depends(get_sessions),
):
    removed_storage: str | None = None
    removed_prefix: str | None = None
    with sessions() as db:
        item = db.scalar(
            select(VisualDocument)
            .where(VisualDocument.id == doc_id, VisualDocument.user_id == user.id)
            .with_for_update()
        )
        if not item:
            raise HTTPException(404, "Document illustré introuvable")
        current = list(item.external_links if isinstance(item.external_links, list) else [])
        target = next((entry for entry in current if str(entry.get("id")) == link_id), None)
        if target is None:
            raise HTTPException(404, "Ressource introuvable sur ce document")
        removed_storage = target.get("storage_name")
        removed_prefix = target.get("asset_prefix")
        item.external_links = [entry for entry in current if str(entry.get("id")) != link_id]
        item.updated_at = now()
        db.commit()
        db.refresh(item)
        payload = visual_doc_json(item, detail=True, app_data_dir=settings.app_data_dir)
    if removed_storage:
        remove_supplementary_file(settings.app_data_dir, doc_id, str(removed_storage))
    if removed_prefix:
        remove_visual_doc_prefixed_assets(settings.app_data_dir, doc_id, str(removed_prefix))
    return payload


@router.post("/api/conversations/{conversation_id}/visual-docs/{doc_id}")
def attach_visual_doc_to_conversation(
    conversation_id: str,
    doc_id: str,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
):
    with sessions() as db:
        conv = get_conversation(db, conversation_id, user.id)
        doc = db.scalar(
            select(VisualDocument).where(VisualDocument.id == doc_id, VisualDocument.user_id == user.id)
        )
        if not doc:
            raise HTTPException(404, "Document illustré introuvable")
        existing = [link for link in conv.visual_doc_links if link.visual_doc_id == doc.id]
        if not existing:
            if len(conv.visual_doc_links) >= 5:
                raise HTTPException(422, "Vous pouvez associer au maximum 5 documents illustrés par conversation.")
            next_pos = max((link.position for link in conv.visual_doc_links), default=-1) + 1
            db.add(ConversationVisualDoc(conversation_id=conv.id, visual_doc_id=doc.id, position=next_pos))
            conv.updated_at = now()
            db.commit()
            db.refresh(conv)
        return conversation_json(conv, detail=True)


@router.delete("/api/conversations/{conversation_id}/visual-docs/{doc_id}")
def detach_visual_doc_from_conversation(
    conversation_id: str,
    doc_id: str,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
):
    with sessions() as db:
        conv = get_conversation(db, conversation_id, user.id)
        link = db.scalar(
            select(ConversationVisualDoc).where(
                ConversationVisualDoc.conversation_id == conv.id,
                ConversationVisualDoc.visual_doc_id == doc_id,
            )
        )
        if link:
            db.delete(link)
            conv.updated_at = now()
            db.commit()
            db.refresh(conv)
        return conversation_json(conv, detail=True)


@router.get("/api/visual-docs/{doc_id}/qa")
def get_visual_doc_qas(
    doc_id: str,
    q: str | None = None,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
):
    with sessions() as db:
        doc = db.scalar(
            select(VisualDocument).where(VisualDocument.id == doc_id, VisualDocument.user_id == user.id)
        )
        if not doc:
            raise HTTPException(404, "Document illustré introuvable")
        return {"items": list_visual_doc_qas(db, user.id, doc.id, query=q)}


@router.post("/api/visual-docs/{doc_id}/qa/search")
async def search_visual_doc_qas_endpoint(
    doc_id: str,
    body: SearchVisualDocQARequest,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
    sessions: sessionmaker = Depends(get_sessions),
):
    from ..visual_doc_qa import find_best_qa_cache_hit

    with sessions() as db:
        doc = db.scalar(
            select(VisualDocument).where(VisualDocument.id == doc_id, VisualDocument.user_id == user.id)
        )
        if not doc:
            raise HTTPException(404, "Document illustré introuvable")
        work_lang = getattr(doc, "work_language", None)
        items = find_similar_visual_doc_qas(
            db,
            user.id,
            [doc.id],
            body.query,
            work_language=work_lang,
            min_score=body.min_score,
            limit=body.limit,
        )
        if body.use_semantic:
            sem_hit = await find_best_qa_cache_hit(
                db,
                settings,
                user.id,
                [doc.id],
                body.query,
                work_language=work_lang,
                increment_hit=False,
            )
            if sem_hit is not None:
                sem_item = serialize_visual_doc_qa(sem_hit["qa"], score=sem_hit["score"])
                sem_item["match_source"] = sem_hit["match_source"]
                items = [sem_item, *[it for it in items if it["id"] != sem_item["id"]]][: body.limit]
        return {"items": items}


@router.patch("/api/visual-docs/{doc_id}/qa/{qa_id}")
def update_visual_doc_qa(
    doc_id: str,
    qa_id: str,
    body: UpdateVisualDocQARequest,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
):
    with sessions() as db:
        row = db.scalar(
            select(VisualDocumentQA).where(
                VisualDocumentQA.id == qa_id,
                VisualDocumentQA.visual_doc_id == doc_id,
                VisualDocumentQA.user_id == user.id,
            )
        )
        if not row:
            raise HTTPException(404, "Question/réponse introuvable")
        if body.question is not None:
            row.question = body.question.strip()
            row.question_normalized = normalize_qa_question(row.question)
        if body.answer is not None:
            row.answer = body.answer.strip()
        if body.is_pinned is not None:
            row.is_pinned = bool(body.is_pinned)
        row.updated_at = now()
        db.commit()
        db.refresh(row)
        return serialize_visual_doc_qa(row)


@router.delete("/api/visual-docs/{doc_id}/qa/{qa_id}", status_code=204)
def delete_visual_doc_qa(
    doc_id: str,
    qa_id: str,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
):
    with sessions() as db:
        row = db.scalar(
            select(VisualDocumentQA).where(
                VisualDocumentQA.id == qa_id,
                VisualDocumentQA.visual_doc_id == doc_id,
                VisualDocumentQA.user_id == user.id,
            )
        )
        if not row:
            raise HTTPException(404, "Question/réponse introuvable")
        db.delete(row)
        db.commit()
    return Response(status_code=204)


@router.get("/api/docs/{slug}/{asset_name}")
def serve_visual_doc_asset(
    slug: str,
    asset_name: str,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
    sessions: sessionmaker = Depends(get_sessions),
):
    if not SLUG_RE.fullmatch(slug or "") or not ASSET_NAME_RE.fullmatch(asset_name or ""):
        raise HTTPException(404, "Ressource introuvable")
    with sessions() as db:
        item = db.scalar(
            select(VisualDocument).where(VisualDocument.slug == slug, VisualDocument.user_id == user.id)
        )
        if not item:
            raise HTTPException(404, "Document introuvable")
        doc_id = item.id
    asset_path = resolve_visual_doc_asset(settings.app_data_dir, doc_id, asset_name)
    if asset_path is None:
        raise HTTPException(404, "Image introuvable")
    return FileResponse(
        asset_path,
        media_type="image/webp",
        content_disposition_type="inline",
        headers={
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "private, max-age=86400",
        },
    )
