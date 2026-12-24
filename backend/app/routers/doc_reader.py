"""Routeur REST `/api/doc-reader/*` — Bibliothèque locale en lecture seule & Lecteur multi-formats.

Toutes les routes exigent une session authentifiée (`current_user`) et restent 100 % actives
en Mode Hors-Ligne.
"""

from __future__ import annotations

import urllib.parse
from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from ..config import Settings
from ..deps import current_user, get_settings
from ..doc_reader import (
    MAX_DOC_FILE_BYTES,
    MAX_STREAM_FILE_BYTES,
    add_custom_root,
    extract_document_content,
    extract_pdf_page_range,
    get_pdf_metadata,
    list_library_tree,
    list_roots_summary,
    media_type_for_extension,
    remove_custom_root,
    resolve_safe_document_path,
)
from ..doc_reader_brain import send_document_to_brain_html
from ..doc_reader_summary import (
    MAX_FOCUS_CHARS,
    MAX_SUMMARY_INPUT_CHARS,
    summarize_extracted_text,
    summarize_library_document,
    summarize_uploaded_document,
)
from ..models import User
from ..offline_mode import require_online_mode

router = APIRouter(prefix="/api/doc-reader", tags=["doc-reader"])


class AddRootRequest(BaseModel):
    label: str = Field("", max_length=64)
    path: str = Field(..., min_length=1, max_length=512)


class SendToBrainRequest(BaseModel):
    root: str = Field("bourse", min_length=1, max_length=32)
    path: str = Field(..., min_length=1, max_length=512)
    folder: str = Field("Documents", min_length=1, max_length=120)
    theme: str = Field("editorial", min_length=1, max_length=32)
    page_start: int | None = Field(None, ge=1)
    page_end: int | None = Field(None, ge=1)
    chapter_title: str | None = Field(None, max_length=180)
    use_ocr: bool = False
    ocr_mode: str = Field("none", pattern="^(none|vertex|mistral)$")


class SummarizeLibraryRequest(BaseModel):
    root: str = Field("bourse", min_length=1, max_length=32)
    path: str = Field(..., min_length=1, max_length=512)
    mode: str = Field("summary", pattern="^(summary|analysis)$")
    page_start: int | None = Field(None, ge=1)
    page_end: int | None = Field(None, ge=1)
    focus: str = Field("", max_length=MAX_FOCUS_CHARS)


class SummarizeTextRequest(BaseModel):
    title: str = Field("Document", min_length=1, max_length=160)
    text: str = Field(..., min_length=1, max_length=MAX_SUMMARY_INPUT_CHARS)
    mode: str = Field("summary", pattern="^(summary|analysis)$")
    focus: str = Field("", max_length=MAX_FOCUS_CHARS)


@router.get("/roots")
def get_doc_reader_roots(
    _user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    return {"roots": list_roots_summary(settings)}


@router.post("/roots", status_code=201)
def create_doc_reader_root(
    payload: AddRootRequest,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    if not user.is_admin:
        raise HTTPException(403, "Seul un administrateur peut ajouter un dossier local.")
    created = add_custom_root(settings, payload.label, payload.path)
    return {"root": created, "roots": list_roots_summary(settings)}


@router.delete("/roots/{root_id}")
def delete_doc_reader_root(
    root_id: str,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    if not user.is_admin:
        raise HTTPException(403, "Seul un administrateur peut supprimer un dossier local.")
    remove_custom_root(settings, root_id)
    return {"ok": True, "roots": list_roots_summary(settings)}


@router.get("/tree")
def get_doc_reader_tree(
    root: str = Query("bourse", min_length=1, max_length=32),
    q: str = Query("", max_length=200),
    _user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    return list_library_tree(settings, root, query=q)


@router.get("/file")
def get_doc_reader_file(
    root: str = Query("bourse", min_length=1, max_length=32),
    path: str = Query(..., min_length=1, max_length=512),
    download: bool = Query(False),
    _user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> FileResponse:
    _, resolved, _ = resolve_safe_document_path(settings, root, path, max_bytes=MAX_STREAM_FILE_BYTES)
    ext = resolved.suffix.lower()
    media_type = media_type_for_extension(ext)
    disposition = "attachment" if download else "inline"
    encoded_name = urllib.parse.quote(resolved.name)
    ascii_fallback = resolved.name.encode("ascii", "ignore").decode("ascii").replace('"', "") or f"document{ext}"
    headers: dict[str, str] = {
        "Content-Disposition": f"{disposition}; filename=\"{ascii_fallback}\"; filename*=UTF-8''{encoded_name}",
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "SAMEORIGIN",
        "Cache-Control": "private, max-age=60",
    }
    if ext in (".html", ".htm"):
        headers["Content-Security-Policy"] = "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:;"
    return FileResponse(path=resolved, media_type=media_type, headers=headers)


@router.get("/pdf-meta")
def get_doc_reader_pdf_meta(
    root: str = Query("bourse", min_length=1, max_length=32),
    path: str = Query(..., min_length=1, max_length=512),
    _user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    root_spec, resolved, rel_path = resolve_safe_document_path(
        settings, root, path, max_bytes=MAX_STREAM_FILE_BYTES
    )
    meta = get_pdf_metadata(resolved)
    meta["root"] = root_spec.id
    meta["path"] = rel_path
    return meta


@router.get("/content")
def get_doc_reader_content(
    root: str = Query("bourse", min_length=1, max_length=32),
    path: str = Query(..., min_length=1, max_length=512),
    page_start: int = Query(1, ge=1),
    page_end: int | None = Query(None, ge=1),
    _user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    root_spec, resolved, rel_path = resolve_safe_document_path(
        settings, root, path, max_bytes=MAX_STREAM_FILE_BYTES
    )
    if resolved.suffix.lower() == ".pdf":
        payload = extract_pdf_page_range(resolved, page_start=page_start, page_end=page_end)
    else:
        if resolved.stat().st_size > MAX_DOC_FILE_BYTES:
            raise HTTPException(413, f"Document trop volumineux (max {MAX_DOC_FILE_BYTES // (1024 * 1024)} Mo).")
        raw = resolved.read_bytes()
        payload = extract_document_content(raw, resolved.name)
    payload["root"] = root_spec.id
    payload["path"] = rel_path
    return payload


@router.post("/parse-upload")
async def parse_uploaded_local_document(
    file: UploadFile = File(...),
    _user: User = Depends(current_user),
) -> dict[str, Any]:
    """Parse un fichier local soumis par le navigateur (.doc, .docx, .rtf, .pdf, .txt, etc.) sans rien stocker sur disque."""
    filename = file.filename or "document.txt"
    chunks: list[bytes] = []
    total = 0
    while True:
        chunk = await file.read(1024 * 1024)
        if not chunk:
            break
        total += len(chunk)
        if total > MAX_DOC_FILE_BYTES:
            raise HTTPException(413, f"Fichier trop volumineux (max {MAX_DOC_FILE_BYTES // (1024 * 1024)} Mo).")
        chunks.append(chunk)
    raw = b"".join(chunks)
    if not raw:
        raise HTTPException(422, "Le fichier soumis est vide.")
    return extract_document_content(raw, filename)


@router.post("/send-to-brain", status_code=201)
async def send_library_doc_to_brain(
    payload: SendToBrainRequest,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Envoie un document (ou une plage de pages / chapitre PDF) vers le Deuxième Cerveau et génère sa page HTML5."""
    root_spec, resolved, rel_path = resolve_safe_document_path(
        settings, payload.root, payload.path, max_bytes=MAX_STREAM_FILE_BYTES
    )
    is_pdf = resolved.suffix.lower() == ".pdf"
    raw: bytes | None = None
    if not is_pdf:
        if resolved.stat().st_size > MAX_DOC_FILE_BYTES:
            raise HTTPException(413, f"Document trop volumineux (max {MAX_DOC_FILE_BYTES // (1024 * 1024)} Mo).")
        raw = resolved.read_bytes()
    try:
        return await send_document_to_brain_html(
            settings,
            user.id,
            raw,
            resolved.name,
            folder=payload.folder,
            theme=payload.theme,
            source_label=f"{root_spec.label} / {rel_path}",
            resolved_pdf_path=resolved if is_pdf else None,
            page_start=payload.page_start,
            page_end=payload.page_end,
            chapter_title=payload.chapter_title,
            use_ocr=payload.use_ocr,
            ocr_mode=payload.ocr_mode,
        )
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


@router.post("/send-upload-to-brain", status_code=201)
async def send_uploaded_doc_to_brain(
    file: UploadFile = File(...),
    folder: str = Form("Documents"),
    theme: str = Form("editorial"),
    use_ocr: bool = Form(False),
    ocr_mode: str = Form("none"),
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Envoie un fichier local ouvert depuis le PC vers le Deuxième Cerveau et génère sa page HTML5."""
    filename = file.filename or "document.txt"
    chunks: list[bytes] = []
    total = 0
    while True:
        chunk = await file.read(1024 * 1024)
        if not chunk:
            break
        total += len(chunk)
        if total > MAX_DOC_FILE_BYTES:
            raise HTTPException(413, f"Fichier trop volumineux (max {MAX_DOC_FILE_BYTES // (1024 * 1024)} Mo).")
        chunks.append(chunk)
    raw = b"".join(chunks)
    if not raw:
        raise HTTPException(422, "Le fichier soumis est vide.")
    try:
        return await send_document_to_brain_html(
            settings,
            user.id,
            raw,
            filename,
            folder=folder,
            theme=theme,
            source_label=f"Fichier local / {filename}",
            use_ocr=use_ocr,
            ocr_mode=ocr_mode,
        )
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


@router.post("/summarize")
async def summarize_library_doc(
    payload: SummarizeLibraryRequest,
    _user: User = Depends(current_user),
    _online: None = Depends(require_online_mode),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Extrait rapidement le texte d'un document de la bibliothèque locale et produit un résumé ou une analyse IA."""
    _, resolved, _ = resolve_safe_document_path(
        settings, payload.root, payload.path, max_bytes=MAX_STREAM_FILE_BYTES
    )
    return await summarize_library_document(
        settings,
        resolved,
        mode=payload.mode,
        page_start=payload.page_start,
        page_end=payload.page_end,
        focus=payload.focus,
    )


@router.post("/summarize-upload")
async def summarize_uploaded_doc(
    file: UploadFile = File(...),
    mode: str = Form("summary"),
    page_start: int | None = Form(None),
    page_end: int | None = Form(None),
    focus: str = Form(""),
    _user: User = Depends(current_user),
    _online: None = Depends(require_online_mode),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Extrait rapidement un fichier local soumis par le navigateur (stateless) et produit un résumé ou une analyse IA."""
    filename = file.filename or "document.txt"
    chunks: list[bytes] = []
    total = 0
    while True:
        chunk = await file.read(1024 * 1024)
        if not chunk:
            break
        total += len(chunk)
        if total > MAX_DOC_FILE_BYTES:
            raise HTTPException(413, f"Fichier trop volumineux (max {MAX_DOC_FILE_BYTES // (1024 * 1024)} Mo).")
        chunks.append(chunk)
    raw = b"".join(chunks)
    if not raw:
        raise HTTPException(422, "Le fichier soumis est vide.")
    return await summarize_uploaded_document(
        settings,
        raw,
        filename,
        mode=mode,
        page_start=page_start,
        page_end=page_end,
        focus=focus,
    )


@router.post("/summarize-text")
async def summarize_raw_text_doc(
    payload: SummarizeTextRequest,
    _user: User = Depends(current_user),
    _online: None = Depends(require_online_mode),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Résume ou analyse un texte déjà chargé dans le Lecteur de Documents (ex. document externe)."""
    return await summarize_extracted_text(
        settings,
        title=payload.title,
        text=payload.text,
        mode=payload.mode,
        focus=payload.focus,
    )
