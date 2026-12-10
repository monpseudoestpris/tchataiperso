"""Routeur FastAPI `/api/brain/*` du Deuxième Cerveau (ADR-0016).

Toutes les routes exigent `current_user` et isolent strictement chaque coffre par `user.id`.
Source de vérité sur disque (`*.md` + YAML frontmatter + Git), indexée dans `brain_index.db`.
"""

from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, Query, Response, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import sessionmaker

from ..brain_calc import BrainCalcError, evaluate_brain_calc
from ..brain_canvas import (
    create_user_canvas,
    delete_user_canvas,
    list_user_canvases,
    read_user_canvas,
    save_user_canvas,
)
from ..brain_chunks import embed_single_query_gemini, maybe_cache_gemini_embeddings, resurface_for_passage
from ..brain_crystallize import crystallize_chat_message
from ..brain_folder_db import apply_folder_table_command, build_folder_table, update_note_property
from ..brain_gardener import (
    apply_user_patch,
    dismiss_user_patch,
    get_orphan_trio,
    list_user_patches,
    merge_orphan_into_target,
    run_gardener_scan,
)
from ..brain_git import (
    commit_vault_changes,
    get_file_at_commit,
    get_file_commit_diff,
    get_file_history,
    git_available,
)
from ..brain_html_export import generate_formatted_html, read_saved_note_html
from ..brain_index import (
    analyze_graph_impact,
    delete_indexed_note,
    get_indexed_note_row,
    get_note_links,
    get_subgraph,
    get_tree_summary,
    list_indexed_notes,
    list_orphan_notes,
    record_note_view,
    sync_user_vault,
    upsert_indexed_note,
)
from ..brain_io import (
    MAX_IMPORT_FILE_BYTES,
    attach_file_to_note,
    attach_url_to_note,
    export_vault_zip,
    import_zip_vault,
    ingest_uploaded_file,
    resolve_user_asset,
    update_note_attachment_status,
)
from ..brain_knowledge import (
    delete_knowledge_item,
    extract_knowledge_from_notes,
    list_knowledge_base,
    update_knowledge_item,
)
from ..brain_jobs import (
    drain_pending_jobs,
    enqueue_capture_job,
    list_user_jobs,
    retry_user_job,
)
from ..brain_query import BrainQueryError, execute_brain_query
from ..brain_semantic import (
    ask_brain_quick,
    get_morning_briefing,
    get_note_connections,
    run_inline_text_action,
    semantic_search_notes,
)
from ..brain_synthesis import generate_multisource_synthesis
from ..brain_srs import (
    build_prerequisite_roadmap,
    generate_note_flashcards,
    generate_review_quiz,
    review_srs_card,
    summarize_note_three_lines,
    sync_and_list_srs_cards,
)
from ..brain_zoom import build_note_zoom_view
from ..brain_triage import analyze_express_capture, analyze_note_suggestions, save_triaged_capture
from ..brain_vault import (
    EPISTEMIC_STATUSES,
    NOTE_TYPES,
    RELATION_TYPES,
    VaultPathError,
    build_new_note_content,
    ensure_unique_rel_path,
    get_user_vault_root,
    normalize_note_type,
    normalize_status,
    parse_note_content,
    resolve_vault_file,
    serialize_markdown,
    split_frontmatter,
    sync_frontmatter_tags,
    toggle_task_in_markdown,
    utc_now_iso,
    write_text_atomic,
)
from ..brain_saved_videos import import_saved_videos_into_vault, load_owned_saved_videos
from ..config import Settings
from ..deps import current_user, get_sessions, get_settings
from ..models import User

router = APIRouter(prefix="/api/brain", tags=["brain"])


class CreateNoteRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=200)
    folder: str = Field(default="", max_length=240)
    body: str = Field(default="", max_length=500_000)
    status: str = Field(default="seed", max_length=32)
    note_type: str = Field(default="note", max_length=32)
    tags: list[str] = Field(default_factory=list)
    project: str = Field(default="", max_length=120)
    date: str = Field(default="", max_length=32)
    order: float | None = None
    kanban_column: str = Field(default="", max_length=64)
    source_conversation_id: str = Field(default="", max_length=120)
    source_message_id: str = Field(default="", max_length=120)


class InboxCaptureRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=100_000)
    title: str = Field(default="", max_length=200)
    tags: list[str] = Field(default_factory=list)
    folder: str = Field(default="Inbox", max_length=240)


class UpdateNoteRequest(BaseModel):
    raw_content: str | None = Field(default=None, max_length=500_000)
    title: str | None = Field(default=None, max_length=200)
    body: str | None = Field(default=None, max_length=500_000)
    status: str | None = Field(default=None, max_length=32)
    note_type: str | None = Field(default=None, max_length=32)
    tags: list[str] | None = None
    project: str | None = Field(default=None, max_length=120)
    date: str | None = Field(default=None, max_length=32)
    order: float | None = None
    kanban_column: str | None = Field(default=None, max_length=64)
    folder: str | None = Field(default=None, max_length=240)
    commit_message: str | None = Field(default=None, max_length=200)


class ToggleTaskRequest(BaseModel):
    line_no: int = Field(..., ge=1, le=50_000)


class RestoreCommitRequest(BaseModel):
    sha: str = Field(..., min_length=7, max_length=40)


class BrainQueryRequest(BaseModel):
    dsl: str = Field(..., min_length=1, max_length=4000)


class BrainCalcRequest(BaseModel):
    script: str = Field(..., min_length=1, max_length=8000)


class CreateCanvasRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=160)
    nodes: list[dict[str, Any]] = Field(default_factory=list)
    edges: list[dict[str, Any]] = Field(default_factory=list)


class SaveCanvasRequest(BaseModel):
    rel_path: str = Field(..., min_length=1, max_length=300)
    nodes: list[dict[str, Any]] = Field(default_factory=list)
    edges: list[dict[str, Any]] = Field(default_factory=list)


class ExpressCaptureRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=100_000)
    auto_file: bool = False


class ExpressCaptureConfirmRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=200)
    folder: str = Field(default="Inbox", max_length=200)
    body: str = Field(default="", max_length=200_000)
    tags: list[str] = Field(default_factory=list)
    date: str = Field(default="", max_length=32)
    category: str = Field(default="note", max_length=40)
    properties: dict[str, Any] = Field(default_factory=dict)


class FolderTableCommandRequest(BaseModel):
    folder: str = Field(default="", max_length=240)
    command: str = Field(..., min_length=1, max_length=400)


class NotePropertyPatchRequest(BaseModel):
    field: str = Field(..., min_length=1, max_length=64)
    value: Any = None


class InlineAiRequest(BaseModel):
    action: str = Field(default="fix", max_length=32)
    text: str = Field(..., min_length=1, max_length=20_000)
    target_lang: str = Field(default="anglais", max_length=40)


class AskBrainRequest(BaseModel):
    question: str = Field(..., min_length=1, max_length=2000)


class FormatHtmlRequest(BaseModel):
    scope: str = Field(default="note", max_length=16)
    note_id: str | None = Field(default=None, max_length=120)
    folder: str = Field(default="", max_length=240)
    theme: str = Field(default="editorial", max_length=32)
    length_pct: int = Field(default=75, ge=25, le=100)
    include_toc: bool = True
    include_callouts: bool = True
    include_theme_toggle: bool = True


class AnalyzeNoteRequest(BaseModel):
    summary_pct: int = Field(default=0, ge=0, le=100)
    use_para: bool = False


class AsyncCaptureRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=200_000)
    is_voice_memo: bool = False
    use_para: bool = False
    run_worker: bool = True


class ResurfaceRequest(BaseModel):
    note_id: str = Field(..., min_length=1, max_length=120)
    passage: str = Field(..., min_length=1, max_length=4000)
    limit: int = Field(default=3, ge=1, le=5)


class GardenerMergeRequest(BaseModel):
    source_note_id: str = Field(..., min_length=1, max_length=120)
    target_note_id: str = Field(..., min_length=1, max_length=120)


class MultiSourceSynthesisRequest(BaseModel):
    note_ids: list[str] = Field(..., min_length=2, max_length=12)
    title: str = Field(default="", max_length=200)
    folder: str = Field(default="Synthèses", max_length=200)
    topic_focus: str = Field(default="", max_length=400)


class SrsReviewRequest(BaseModel):
    card_id: str = Field(..., min_length=4, max_length=64)
    quality: int = Field(..., ge=0, le=5)


class GenerateFlashcardsRequest(BaseModel):
    count: int = Field(default=5, ge=1, le=12)


class GenerateQuizRequest(BaseModel):
    note_id: str = Field(default="", max_length=120)
    count: int = Field(default=4, ge=1, le=8)


class AttachmentStatusPatchRequest(BaseModel):
    asset_url: str = Field(..., min_length=1, max_length=2000)
    status: str = Field(..., min_length=3, max_length=32)


class NoteZoomRequest(BaseModel):
    kind: str = Field(default="key_ideas", max_length=32)
    refresh: bool = False


class AttachUrlRequest(BaseModel):
    url: str = Field(..., min_length=4, max_length=2000)


class ImportFromSavedVideosRequest(BaseModel):
    saved_video_ids: list[str] = Field(..., min_length=1, max_length=20)
    target_note_id: str | None = Field(default=None, max_length=120)
    folder: str = Field(default="Vidéos", max_length=240)
    include_transcript: bool = True


class CrystallizeChatRequest(BaseModel):
    content: str = Field(..., min_length=1, max_length=120_000)
    question: str = Field(default="", max_length=8_000)
    conversation_id: str = Field(default="", max_length=80)
    conversation_title: str = Field(default="", max_length=200)
    message_id: str = Field(default="", max_length=80)
    model_name: str = Field(default="", max_length=120)
    title: str = Field(default="", max_length=200)
    folder: str = Field(default="", max_length=200)
    tags: list[str] = Field(default_factory=list)
    save: bool = False


class KnowledgeExtractRequest(BaseModel):
    note_id: str = Field(default="", max_length=120)
    folder: str = Field(default="", max_length=120)
    max_items_per_note: int = Field(default=8, ge=1, le=15)
    replace_note_items: bool = False


class KnowledgePatchRequest(BaseModel):
    pinned: bool | None = None
    theme: str | None = Field(default=None, max_length=60)
    title: str | None = Field(default=None, max_length=120)
    summary: str | None = Field(default=None, max_length=600)
    application: str | None = Field(default=None, max_length=320)


def _brain_dir(settings: Settings) -> Path:
    return settings.resolved_brain_data_dir


def _serialize_note_detail(brain_dir: Path, user_id: str, rel_path: str, raw_content: str, *, fallback_id: str) -> dict[str, Any]:
    parsed = parse_note_content(rel_path, raw_content, fallback_id=fallback_id)
    links = get_note_links(brain_dir, user_id, parsed.note_id)
    return {
        "note_id": parsed.note_id,
        "rel_path": parsed.rel_path,
        "folder": parsed.folder,
        "title": parsed.title,
        "status": parsed.status,
        "note_type": parsed.note_type,
        "tags": parsed.tags,
        "date": parsed.date_str,
        "order": parsed.order_num,
        "kanban_column": parsed.kanban_column,
        "project": parsed.project,
        "source_conversation_id": parsed.source_conversation_id,
        "source_message_id": parsed.source_message_id,
        "frontmatter": parsed.frontmatter,
        "body": parsed.body,
        "raw_content": parsed.raw_content,
        "sha256": parsed.sha256,
        "word_count": parsed.word_count,
        "tasks": [
            {
                "line_no": t.line_no,
                "text": t.text,
                "checked": t.checked,
                "due_date": t.due_date,
                "priority": t.priority,
            }
            for t in parsed.tasks
        ],
        "links": links,
        "created_at": parsed.created_at,
        "updated_at": parsed.updated_at,
    }


def _load_owned_note_file(brain_dir: Path, user_id: str, note_id: str) -> tuple[Path, str, Path, str]:
    row = get_indexed_note_row(brain_dir, user_id, note_id)
    if row is None:
        sync_user_vault(brain_dir, user_id)
        row = get_indexed_note_row(brain_dir, user_id, note_id)
    if row is None:
        raise HTTPException(404, "Note introuvable dans votre Deuxième Cerveau.")
    vault_root = get_user_vault_root(brain_dir, user_id)
    rel_path = str(row["rel_path"])
    try:
        norm_rel, target = resolve_vault_file(vault_root, rel_path, require_ext=".md")
    except VaultPathError as exc:
        raise HTTPException(400, str(exc)) from exc
    if not target.is_file():
        delete_indexed_note(brain_dir, user_id, note_id)
        raise HTTPException(404, "Fichier de note absent sur le disque.")
    return vault_root, norm_rel, target, target.read_text(encoding="utf-8")


@router.get("/tree")
def brain_tree(
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    sync_user_vault(bdir, user.id)
    summary = get_tree_summary(bdir, user.id)
    summary["git_available"] = settings.brain_git_enabled and git_available()
    summary["epistemic_statuses"] = list(EPISTEMIC_STATUSES)
    summary["note_types"] = list(NOTE_TYPES)
    summary["relation_types"] = list(RELATION_TYPES)
    return summary


@router.get("/notes")
def brain_list_notes(
    folder: str | None = Query(default=None),
    tag: str | None = Query(default=None),
    status: str | None = Query(default=None),
    note_type: str | None = Query(default=None),
    project: str | None = Query(default=None),
    q: str | None = Query(default=None),
    limit: int = Query(default=200, ge=1, le=500),
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    sync_user_vault(bdir, user.id)
    items = list_indexed_notes(
        bdir,
        user.id,
        folder=folder,
        tag=tag,
        status=status,
        note_type=note_type,
        project=project,
        query=q,
        limit=limit,
    )
    return {"notes": items, "count": len(items)}


@router.post("/notes", status_code=201)
def brain_create_note(
    payload: CreateNoteRequest,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    try:
        vault_root = get_user_vault_root(bdir, user.id)
        rel_path = ensure_unique_rel_path(vault_root, payload.folder, payload.title)
        norm_rel, target = resolve_vault_file(vault_root, rel_path, require_ext=".md")
    except VaultPathError as exc:
        raise HTTPException(400, str(exc)) from exc

    nid, raw_content = build_new_note_content(
        title=payload.title,
        body=payload.body,
        status=payload.status,
        note_type=payload.note_type,
        tags=payload.tags,
        project=payload.project,
        date_str=payload.date,
        order_num=payload.order,
        kanban_column=payload.kanban_column,
        source_conversation_id=payload.source_conversation_id,
        source_message_id=payload.source_message_id,
    )
    write_text_atomic(target, raw_content)
    parsed = parse_note_content(norm_rel, raw_content, fallback_id=nid)
    upsert_indexed_note(bdir, user.id, parsed, target.stat().st_mtime)
    commit_vault_changes(
        vault_root,
        f"Création : {parsed.title}",
        rel_paths=[norm_rel],
        enabled=settings.brain_git_enabled,
    )
    return _serialize_note_detail(bdir, user.id, norm_rel, raw_content, fallback_id=nid)


@router.post("/inbox", status_code=201)
def brain_inbox_capture(
    payload: InboxCaptureRequest,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Capture ultra-rapide (3s) dans Inbox/ avec statut épistémique 🌱 Graine."""
    raw_text = payload.text.strip()
    if not raw_text:
        raise HTTPException(422, "Le contenu de capture ne peut pas être vide.")
    first_line = raw_text.splitlines()[0].lstrip("#-* ").strip()
    title = payload.title.strip() or (first_line[:72] if first_line else f"Capture {datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M')}")
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    create_req = CreateNoteRequest(
        title=title,
        folder=payload.folder.strip() or "Inbox",
        body=raw_text,
        status="seed",
        note_type="note",
        tags=list({*payload.tags, "inbox"}),
        date=today,
    )
    return brain_create_note(create_req, user=user, settings=settings)


@router.get("/notes/{note_id}")
def brain_get_note(
    note_id: str,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    _, norm_rel, _, raw = _load_owned_note_file(bdir, user.id, note_id)
    vinfo = record_note_view(bdir, user.id, note_id)
    detail = _serialize_note_detail(bdir, user.id, norm_rel, raw, fallback_id=note_id)
    detail["view_count"] = vinfo["view_count"]
    detail["last_viewed_at"] = vinfo["last_viewed_at"]
    return detail


@router.patch("/notes/{note_id}")
def brain_update_note(
    note_id: str,
    payload: UpdateNoteRequest,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    vault_root, old_rel, old_target, old_raw = _load_owned_note_file(bdir, user.id, note_id)
    old_parsed = parse_note_content(old_rel, old_raw, fallback_id=note_id)

    if payload.raw_content is not None:
        fm, body = split_frontmatter(payload.raw_content)
        fm["id"] = note_id
        fm.setdefault("title", old_parsed.title)
        fm.setdefault("status", old_parsed.status)
        fm.setdefault("type", old_parsed.note_type)
        fm.setdefault("created_at", old_parsed.created_at or utc_now_iso())
        fm["updated_at"] = utc_now_iso()
        new_raw = serialize_markdown(fm, body)
    else:
        fm = dict(old_parsed.frontmatter)
        fm["id"] = note_id
        fm["title"] = (payload.title.strip() if payload.title is not None and payload.title.strip() else old_parsed.title)
        fm["status"] = normalize_status(payload.status) if payload.status is not None else old_parsed.status
        fm["type"] = normalize_note_type(payload.note_type) if payload.note_type is not None else old_parsed.note_type
        new_body = payload.body if payload.body is not None else old_parsed.body
        if payload.tags is not None:
            sync_frontmatter_tags(fm, new_body, payload.tags)
        if payload.project is not None:
            fm["project"] = payload.project.strip()
        if payload.date is not None:
            fm["date"] = payload.date.strip()
        if payload.order is not None:
            fm["order"] = payload.order
        if payload.kanban_column is not None:
            fm["kanban_column"] = payload.kanban_column.strip()
        fm.setdefault("created_at", old_parsed.created_at or utc_now_iso())
        fm["updated_at"] = utc_now_iso()
        new_raw = serialize_markdown(fm, new_body)

    new_rel = old_rel
    new_target = old_target
    changed_paths = [old_rel]

    if payload.folder is not None and payload.folder.strip().strip("/") != old_parsed.folder:
        try:
            dest_rel = ensure_unique_rel_path(vault_root, payload.folder, str(fm.get("title") or old_parsed.title))
            new_rel, new_target = resolve_vault_file(vault_root, dest_rel, require_ext=".md")
        except VaultPathError as exc:
            raise HTTPException(400, str(exc)) from exc
        write_text_atomic(new_target, new_raw)
        if old_target != new_target and old_target.exists():
            old_target.unlink()
        changed_paths = [old_rel, new_rel]
    else:
        write_text_atomic(new_target, new_raw)

    parsed = parse_note_content(new_rel, new_raw, fallback_id=note_id)
    upsert_indexed_note(bdir, user.id, parsed, new_target.stat().st_mtime)
    commit_vault_changes(
        vault_root,
        payload.commit_message or f"Édition : {parsed.title}",
        rel_paths=changed_paths,
        enabled=settings.brain_git_enabled,
    )
    return _serialize_note_detail(bdir, user.id, new_rel, new_raw, fallback_id=note_id)


@router.delete("/notes/{note_id}", status_code=204)
def brain_delete_note(
    note_id: str,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> Response:
    bdir = _brain_dir(settings)
    vault_root, rel_path, target, _ = _load_owned_note_file(bdir, user.id, note_id)
    if target.exists():
        target.unlink()
    delete_indexed_note(bdir, user.id, note_id)
    commit_vault_changes(
        vault_root,
        f"Suppression : {rel_path}",
        rel_paths=[rel_path],
        enabled=settings.brain_git_enabled,
    )
    return Response(status_code=204)


@router.post("/notes/{note_id}/tasks/toggle")
def brain_toggle_task(
    note_id: str,
    payload: ToggleTaskRequest,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    vault_root, rel_path, target, raw = _load_owned_note_file(bdir, user.id, note_id)
    try:
        updated_raw, checked = toggle_task_in_markdown(raw, payload.line_no)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    write_text_atomic(target, updated_raw)
    parsed = parse_note_content(rel_path, updated_raw, fallback_id=note_id)
    upsert_indexed_note(bdir, user.id, parsed, target.stat().st_mtime)
    commit_vault_changes(
        vault_root,
        f"Tâche {'cochée' if checked else 'décochée'} : {parsed.title}",
        rel_paths=[rel_path],
        enabled=settings.brain_git_enabled,
    )
    detail = _serialize_note_detail(bdir, user.id, rel_path, updated_raw, fallback_id=note_id)
    detail["toggled_checked"] = checked
    return detail


@router.get("/notes/{note_id}/links")
def brain_note_links(
    note_id: str,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    _load_owned_note_file(bdir, user.id, note_id)
    return get_note_links(bdir, user.id, note_id)


@router.get("/notes/{note_id}/history")
def brain_note_history(
    note_id: str,
    limit: int = Query(default=30, ge=1, le=100),
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    vault_root, rel_path, _, _ = _load_owned_note_file(bdir, user.id, note_id)
    commits = get_file_history(vault_root, rel_path, limit=limit, enabled=settings.brain_git_enabled)
    return {"note_id": note_id, "rel_path": rel_path, "commits": commits}


@router.get("/notes/{note_id}/history/{sha}")
def brain_note_history_commit(
    note_id: str,
    sha: str,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    vault_root, rel_path, _, _ = _load_owned_note_file(bdir, user.id, note_id)
    try:
        content = get_file_at_commit(vault_root, rel_path, sha, enabled=settings.brain_git_enabled)
        diff = get_file_commit_diff(vault_root, rel_path, sha, enabled=settings.brain_git_enabled)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    if content is None:
        raise HTTPException(404, "Version introuvable dans l'historique Git.")
    return {"note_id": note_id, "sha": sha, "content": content, "diff": diff}


@router.post("/notes/{note_id}/restore")
def brain_restore_note(
    note_id: str,
    payload: RestoreCommitRequest,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    vault_root, rel_path, target, _ = _load_owned_note_file(bdir, user.id, note_id)
    try:
        old_content = get_file_at_commit(vault_root, rel_path, payload.sha, enabled=settings.brain_git_enabled)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    if old_content is None:
        raise HTTPException(404, "Version Git introuvable pour cette note.")
    write_text_atomic(target, old_content)
    parsed = parse_note_content(rel_path, old_content, fallback_id=note_id)
    upsert_indexed_note(bdir, user.id, parsed, target.stat().st_mtime)
    commit_vault_changes(
        vault_root,
        f"Restauration ({payload.sha[:7]}) : {parsed.title}",
        rel_paths=[rel_path],
        enabled=settings.brain_git_enabled,
    )
    return _serialize_note_detail(bdir, user.id, rel_path, old_content, fallback_id=note_id)


@router.get("/graph")
def brain_graph(
    center_note_id: str | None = Query(default=None),
    depth: int = Query(default=1, ge=0, le=3),
    folder: str | None = Query(default=None),
    tag: str | None = Query(default=None),
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    sync_user_vault(bdir, user.id)
    return get_subgraph(
        bdir,
        user.id,
        center_note_id=center_note_id,
        depth=depth,
        folder=folder,
        tag=tag,
    )


@router.get("/graph/impact/{note_id}")
def brain_graph_impact(
    note_id: str,
    max_depth: int = Query(default=3, ge=1, le=5),
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    _load_owned_note_file(bdir, user.id, note_id)
    return analyze_graph_impact(bdir, user.id, note_id, max_depth=max_depth)


@router.get("/orphans")
def brain_orphans(
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    sync_user_vault(bdir, user.id)
    orphans = list_orphan_notes(bdir, user.id)
    return {"orphans": orphans, "count": len(orphans)}


@router.post("/reindex")
def brain_reindex(
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    return sync_user_vault(bdir, user.id, force=True)


@router.post("/query")
def brain_run_query(
    payload: BrainQueryRequest,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    sync_user_vault(bdir, user.id)
    try:
        return execute_brain_query(bdir, user.id, payload.dsl)
    except BrainQueryError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.post("/calc")
def brain_run_calc(
    payload: BrainCalcRequest,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    sync_user_vault(bdir, user.id)
    try:
        return evaluate_brain_calc(payload.script, brain_data_dir=bdir, user_id=user.id)
    except BrainCalcError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.get("/canvases")
def brain_list_canvases(
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    items = list_user_canvases(bdir, user.id)
    return {"canvases": items, "count": len(items)}


@router.post("/canvases", status_code=201)
def brain_create_canvas(
    payload: CreateCanvasRequest,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    try:
        return create_user_canvas(
            bdir,
            user.id,
            payload.title,
            initial_data={"nodes": payload.nodes, "edges": payload.edges},
            git_enabled=settings.brain_git_enabled,
        )
    except VaultPathError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.get("/canvases/detail")
def brain_get_canvas(
    rel_path: str = Query(..., min_length=1),
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    try:
        return read_user_canvas(bdir, user.id, rel_path)
    except VaultPathError as exc:
        raise HTTPException(400, str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(404, str(exc)) from exc


@router.patch("/canvases")
def brain_save_canvas(
    payload: SaveCanvasRequest,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    try:
        return save_user_canvas(
            bdir,
            user.id,
            payload.rel_path,
            {"nodes": payload.nodes, "edges": payload.edges},
            git_enabled=settings.brain_git_enabled,
        )
    except VaultPathError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.delete("/canvases", status_code=204)
def brain_delete_canvas(
    rel_path: str = Query(..., min_length=1),
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> Response:
    bdir = _brain_dir(settings)
    try:
        delete_user_canvas(bdir, user.id, rel_path, git_enabled=settings.brain_git_enabled)
    except VaultPathError as exc:
        raise HTTPException(400, str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(404, str(exc)) from exc
    return Response(status_code=204)


_MAX_BRAIN_UPLOAD_BYTES = MAX_IMPORT_FILE_BYTES
_MAX_BRAIN_ZIP_BYTES = 62 * 1024 * 1024


async def _read_bounded_upload(upload: UploadFile, max_bytes: int) -> bytes:
    raw = await upload.read(max_bytes + 1)
    if len(raw) > max_bytes:
        raise HTTPException(status_code=413, detail=f"Fichier trop volumineux (limite {max_bytes // (1024 * 1024)} Mo).")
    return raw


@router.post("/notes/{note_id}/attach", status_code=201)
@router.post("/notes/{note_id}/attach-file", status_code=201)
async def brain_attach_file(
    note_id: str,
    file: UploadFile = File(...),
    append_ocr: bool = Form(default=True),
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    _, norm_rel, _, _ = _load_owned_note_file(bdir, user.id, note_id)
    content = await _read_bounded_upload(file, _MAX_BRAIN_UPLOAD_BYTES)
    res = await attach_file_to_note(
        settings,
        bdir,
        user.id,
        note_id,
        rel_path=norm_rel,
        filename=file.filename or "document.pdf",
        content=content,
        append_ocr=append_ocr,
        content_type=file.content_type,
    )
    _, _, _, updated_raw = _load_owned_note_file(bdir, user.id, note_id)
    detail = _serialize_note_detail(bdir, user.id, norm_rel, updated_raw, fallback_id=note_id)
    return {"note": detail, "attachment": res["attachment"], "extracted_chars": res["extracted_chars"]}


@router.post("/notes/{note_id}/attach-url", status_code=201)
async def brain_attach_url(
    note_id: str,
    payload: AttachUrlRequest,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    _, norm_rel, _, _ = _load_owned_note_file(bdir, user.id, note_id)
    res = await attach_url_to_note(
        settings,
        bdir,
        user.id,
        note_id,
        rel_path=norm_rel,
        url=payload.url,
    )
    _, _, _, updated_raw = _load_owned_note_file(bdir, user.id, note_id)
    detail = _serialize_note_detail(bdir, user.id, norm_rel, updated_raw, fallback_id=note_id)
    return {"note": detail, "attachment": res["attachment"], "extracted_chars": res["extracted_chars"]}


@router.post("/from-saved-videos", status_code=201)
def brain_import_from_saved_videos(
    payload: ImportFromSavedVideosRequest,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
    sessions: sessionmaker = Depends(get_sessions),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    target_id = (payload.target_note_id or "").strip() or None
    target_rel: str | None = None
    if target_id:
        _, target_rel, _, _ = _load_owned_note_file(bdir, user.id, target_id)

    with sessions() as db:
        items = load_owned_saved_videos(db, user.id, payload.saved_video_ids)
        result = import_saved_videos_into_vault(
            settings,
            bdir,
            user.id,
            items,
            target_note_id=target_id,
            target_rel_path=target_rel,
            folder=payload.folder,
            include_transcript=payload.include_transcript,
        )

    _, final_rel, _, final_raw = _load_owned_note_file(bdir, user.id, result["note_id"])
    detail = _serialize_note_detail(bdir, user.id, final_rel, final_raw, fallback_id=result["note_id"])
    return {"note": detail, "added_count": result["added_count"]}


@router.post("/import-file", status_code=201)
async def brain_import_file(
    file: UploadFile = File(...),
    folder: str = Form(default="Sources"),
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    content = await _read_bounded_upload(file, _MAX_BRAIN_UPLOAD_BYTES)
    bdir = _brain_dir(settings)
    return await ingest_uploaded_file(
        settings,
        bdir,
        user.id,
        filename=file.filename or "document.txt",
        content=content,
        folder=folder,
        content_type=file.content_type,
    )


@router.post("/import-zip")
async def brain_import_zip(
    file: UploadFile = File(...),
    folder: str = Form(default="Import"),
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, int]:
    content = await _read_bounded_upload(file, _MAX_BRAIN_ZIP_BYTES)
    bdir = _brain_dir(settings)
    return import_zip_vault(
        bdir,
        user.id,
        content,
        target_folder=folder,
        git_enabled=settings.brain_git_enabled,
    )


@router.get("/export-zip")
def brain_export_zip(
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> Response:
    bdir = _brain_dir(settings)
    data = export_vault_zip(bdir, user.id)
    return Response(
        content=data,
        media_type="application/zip",
        headers={"Content-Disposition": 'attachment; filename="deuxieme-cerveau.zip"'},
    )


@router.get("/assets/{asset_name}")
def brain_get_asset(
    asset_name: str,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> FileResponse:
    bdir = _brain_dir(settings)
    try:
        path, mime = resolve_user_asset(bdir, user.id, asset_name)
    except VaultPathError as exc:
        raise HTTPException(400, str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(404, str(exc)) from exc
    headers = {"X-Content-Type-Options": "nosniff"}
    # Forcer le téléchargement sur HTML/SVG pour empêcher tout XSS stocké same-origin
    if mime in {"text/html", "image/svg+xml"} or path.suffix.lower() in {".html", ".htm", ".svg"}:
        headers["Content-Disposition"] = f'attachment; filename="{path.name}"'
    return FileResponse(path, media_type=mime, headers=headers)


@router.post("/daily")
def brain_open_or_create_daily(
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Ouvre ou crée automatiquement la Note du jour (Journal/YYYY-MM-DD.md) + briefing."""
    bdir = _brain_dir(settings)
    sync_user_vault(bdir, user.id)
    today_str = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    vault_root = get_user_vault_root(bdir, user.id)
    rel_path, target = resolve_vault_file(vault_root, f"Journal/{today_str}.md", require_ext=".md")
    if target.is_file():
        raw = target.read_text(encoding="utf-8")
        parsed = parse_note_content(rel_path, raw)
        upsert_indexed_note(bdir, user.id, parsed, target.stat().st_mtime)
        detail = _serialize_note_detail(bdir, user.id, rel_path, raw, fallback_id=parsed.note_id)
    else:
        nid, raw = build_new_note_content(
            title=f"Journal — {today_str}",
            body=f"# {today_str}\n\n",
            status="seed",
            note_type="log",
            tags=["journal"],
            date_str=today_str,
        )
        write_text_atomic(target, raw)
        parsed = parse_note_content(rel_path, raw, fallback_id=nid)
        upsert_indexed_note(bdir, user.id, parsed, target.stat().st_mtime)
        commit_vault_changes(vault_root, f"Note du jour : {today_str}", rel_paths=[rel_path], enabled=settings.brain_git_enabled)
        detail = _serialize_note_detail(bdir, user.id, rel_path, raw, fallback_id=nid)
    detail["briefing"] = get_morning_briefing(bdir, user.id)
    return detail


@router.get("/briefing")
def brain_briefing(
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    sync_user_vault(bdir, user.id)
    return get_morning_briefing(bdir, user.id)


@router.post("/capture-express")
async def brain_capture_express(
    payload: ExpressCaptureRequest,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    sync_user_vault(bdir, user.id)
    try:
        proposal = await analyze_express_capture(settings, bdir, user.id, raw_text=payload.text)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    if payload.auto_file:
        saved = save_triaged_capture(
            bdir,
            user.id,
            title=proposal["title"],
            folder=proposal["folder"],
            body=proposal["cleaned_body"],
            tags=proposal["tags"],
            date_str=proposal["date"],
            category=proposal["category"],
            properties=proposal["properties"],
            git_enabled=settings.brain_git_enabled,
        )
        return {"proposal": proposal, "saved": saved}
    return {"proposal": proposal, "saved": None}


@router.post("/capture-express/confirm", status_code=201)
def brain_capture_express_confirm(
    payload: ExpressCaptureConfirmRequest,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    return save_triaged_capture(
        bdir,
        user.id,
        title=payload.title,
        folder=payload.folder,
        body=payload.body,
        tags=payload.tags,
        date_str=payload.date,
        category=payload.category,
        properties=payload.properties,
        git_enabled=settings.brain_git_enabled,
    )


@router.post("/capture-express/async", status_code=202)
def brain_capture_express_async(
    payload: AsyncCaptureRequest,
    background_tasks: BackgroundTasks,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Capture non bloquante (< 1 s) dans l'Inbox avec traitement asynchrone via brain_jobs."""
    bdir = _brain_dir(settings)
    try:
        queued = enqueue_capture_job(
            bdir,
            user.id,
            raw_text=payload.text,
            is_voice_memo=payload.is_voice_memo,
            use_para=payload.use_para,
            git_enabled=settings.brain_git_enabled,
        )
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    if payload.run_worker:
        background_tasks.add_task(drain_pending_jobs, settings, bdir, max_jobs=3)
    return queued


@router.get("/jobs")
def brain_list_jobs(
    limit: int = Query(default=25, ge=1, le=100),
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    items = list_user_jobs(bdir, user.id, limit=limit)
    active_count = sum(1 for j in items if j["status"] in {"pending", "running"})
    return {"jobs": items, "active_count": active_count}


@router.post("/jobs/{job_id}/retry")
def brain_retry_job(
    job_id: str,
    background_tasks: BackgroundTasks,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    retried = retry_user_job(bdir, user.id, job_id)
    if retried is None:
        raise HTTPException(404, "Tâche introuvable.")
    background_tasks.add_task(drain_pending_jobs, settings, bdir, max_jobs=3)
    return retried


@router.get("/folder-table")
def brain_folder_table(
    folder: str = Query(default=""),
    sort_by: str = Query(default=""),
    sort_dir: str = Query(default="desc"),
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    sync_user_vault(bdir, user.id)
    return build_folder_table(bdir, user.id, folder=folder, sort_by=sort_by, sort_dir=sort_dir)


@router.post("/folder-table/command")
def brain_folder_table_command(
    payload: FolderTableCommandRequest,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    sync_user_vault(bdir, user.id)
    try:
        return apply_folder_table_command(
            bdir,
            user.id,
            folder=payload.folder,
            command=payload.command,
            git_enabled=settings.brain_git_enabled,
        )
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.patch("/notes/{note_id}/property")
def brain_patch_note_property(
    note_id: str,
    payload: NotePropertyPatchRequest,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    try:
        return update_note_property(
            bdir,
            user.id,
            note_id,
            payload.field,
            payload.value,
            git_enabled=settings.brain_git_enabled,
        )
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(404, str(exc)) from exc


@router.get("/search")
async def brain_semantic_search(
    q: str = Query(default=""),
    limit: int = Query(default=12, ge=1, le=50),
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    sync_user_vault(bdir, user.id)
    query_vec = None
    if q.strip():
        await maybe_cache_gemini_embeddings(settings, bdir, user.id, max_new_chunks=16)
        query_vec = await embed_single_query_gemini(settings, q)
    results = semantic_search_notes(bdir, user.id, q, limit=limit, query_embedding=query_vec)
    return {"query": q, "results": results, "count": len(results)}


@router.get("/notes/{note_id}/connections")
def brain_note_connections(
    note_id: str,
    limit: int = Query(default=3, ge=1, le=8),
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    _load_owned_note_file(bdir, user.id, note_id)
    return get_note_connections(bdir, user.id, note_id, limit=limit)


@router.post("/notes/{note_id}/analyze")
async def brain_analyze_note(
    note_id: str,
    payload: AnalyzeNoteRequest | None = None,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Analyse une note via google/gemini-4-hydrogen et propose titre, dossier, tags, liens et synthèse réglable."""
    bdir = _brain_dir(settings)
    sync_user_vault(bdir, user.id)
    _, norm_rel, _, raw = _load_owned_note_file(bdir, user.id, note_id)
    parsed = parse_note_content(norm_rel, raw, fallback_id=note_id)
    return await analyze_note_suggestions(
        settings,
        bdir,
        user.id,
        note_id=note_id,
        title=parsed.title,
        folder=parsed.folder,
        body=parsed.body,
        existing_tags=parsed.tags,
        summary_pct=payload.summary_pct if payload else 0,
        use_para=payload.use_para if payload else False,
    )


@router.post("/inline-ai")
async def brain_inline_ai(
    payload: InlineAiRequest,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    _ = user
    try:
        return await run_inline_text_action(
            settings,
            action=payload.action,
            selected_text=payload.text,
            target_lang=payload.target_lang,
        )
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


@router.post("/ask")
async def brain_ask(
    payload: AskBrainRequest,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    sync_user_vault(bdir, user.id)
    return await ask_brain_quick(settings, bdir, user.id, payload.question)


@router.get("/notes/{note_id}/html")
def brain_get_note_html(
    note_id: str,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    _, norm_rel, _, raw = _load_owned_note_file(bdir, user.id, note_id)
    fm, _ = split_frontmatter(raw)
    saved_path = str(fm.get("html_export_path") or "").strip()
    saved = read_saved_note_html(bdir, user.id, saved_path) if saved_path else None
    if not saved:
        return {"exists": False, "html": None, "filename": None, "title": None}
    return {"exists": True, **saved}


@router.post("/format-html")
async def brain_format_html(
    payload: FormatHtmlRequest,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    sync_user_vault(bdir, user.id)
    try:
        return await generate_formatted_html(
            settings,
            bdir,
            user.id,
            scope=payload.scope,
            note_id=payload.note_id,
            folder=payload.folder,
            theme=payload.theme,
            length_pct=payload.length_pct,
            include_toc=payload.include_toc,
            include_callouts=payload.include_callouts,
            include_theme_toggle=payload.include_theme_toggle,
        )
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


@router.post("/crystallize")
async def brain_crystallize_chat(
    payload: CrystallizeChatRequest,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    sync_user_vault(bdir, user.id)
    try:
        return await crystallize_chat_message(
            settings,
            bdir,
            user.id,
            content=payload.content,
            question=payload.question,
            conversation_id=payload.conversation_id,
            conversation_title=payload.conversation_title,
            message_id=payload.message_id,
            model_name=payload.model_name,
            title=payload.title,
            folder=payload.folder,
            tags=payload.tags,
            save=payload.save,
            git_enabled=settings.brain_git_enabled,
        )
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


@router.post("/resurface")
def brain_resurface_passage(
    payload: ResurfaceRequest,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    hits = resurface_for_passage(
        bdir,
        user.id,
        current_note_id=payload.note_id,
        passage_text=payload.passage,
        limit=payload.limit,
    )
    return {"hits": hits, "count": len(hits)}


@router.get("/gardener")
def brain_get_gardener(
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    sync_user_vault(bdir, user.id)
    patches = list_user_patches(bdir, user.id, status="pending")
    orphan_trio = get_orphan_trio(bdir, user.id)
    return {
        "patches": patches,
        "orphan_trio": orphan_trio,
        "pending_count": len(patches) + len(orphan_trio),
    }


@router.post("/gardener/scan")
async def brain_scan_gardener(
    compost_days: int = Query(default=180, ge=30, le=1800),
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    sync_user_vault(bdir, user.id)
    return await run_gardener_scan(settings, bdir, user.id, compost_days=compost_days)


@router.post("/patches/{patch_id}/apply")
def brain_apply_patch(
    patch_id: str,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    try:
        return apply_user_patch(bdir, user.id, patch_id, git_enabled=settings.brain_git_enabled)
    except FileNotFoundError as exc:
        raise HTTPException(404, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.post("/patches/{patch_id}/dismiss")
def brain_dismiss_patch(
    patch_id: str,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    ok = dismiss_user_patch(bdir, user.id, patch_id)
    if not ok:
        raise HTTPException(404, "Proposition introuvable ou déjà traitée.")
    return {"patch_id": patch_id, "status": "rejected"}


@router.post("/gardener/merge")
def brain_gardener_merge(
    payload: GardenerMergeRequest,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    try:
        return merge_orphan_into_target(
            bdir,
            user.id,
            source_note_id=payload.source_note_id,
            target_note_id=payload.target_note_id,
            git_enabled=settings.brain_git_enabled,
        )
    except FileNotFoundError as exc:
        raise HTTPException(404, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.post("/synthesize", status_code=201)
async def brain_synthesize_multisource(
    payload: MultiSourceSynthesisRequest,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    sync_user_vault(bdir, user.id)
    try:
        return await generate_multisource_synthesis(
            settings,
            bdir,
            user.id,
            note_ids=payload.note_ids,
            title=payload.title,
            folder=payload.folder,
            topic_focus=payload.topic_focus,
            git_enabled=settings.brain_git_enabled,
        )
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


@router.get("/srs")
def brain_list_srs(
    note_id: str = Query(default="", max_length=120),
    due_only: bool = Query(default=False),
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    sync_user_vault(bdir, user.id)
    return sync_and_list_srs_cards(
        bdir,
        user.id,
        note_id=note_id.strip(),
        due_only=due_only,
        persist_if_new=False,
        git_enabled=settings.brain_git_enabled,
    )


@router.post("/srs/review")
def brain_review_srs_card(
    payload: SrsReviewRequest,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    try:
        return review_srs_card(
            bdir,
            user.id,
            card_id=payload.card_id,
            quality=payload.quality,
            git_enabled=settings.brain_git_enabled,
        )
    except FileNotFoundError as exc:
        raise HTTPException(404, str(exc)) from exc


@router.post("/notes/{note_id}/flashcards", status_code=201)
async def brain_generate_note_flashcards(
    note_id: str,
    payload: GenerateFlashcardsRequest | None = None,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    sync_user_vault(bdir, user.id)
    _, norm_rel, _, _ = _load_owned_note_file(bdir, user.id, note_id)
    try:
        res = await generate_note_flashcards(
            settings,
            bdir,
            user.id,
            note_id=note_id,
            count=payload.count if payload else 5,
            git_enabled=settings.brain_git_enabled,
        )
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    _, _, _, updated_raw = _load_owned_note_file(bdir, user.id, note_id)
    detail = _serialize_note_detail(bdir, user.id, norm_rel, updated_raw, fallback_id=note_id)
    return {**res, "note": detail}


@router.post("/srs/quiz")
async def brain_generate_quiz(
    payload: GenerateQuizRequest | None = None,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    sync_user_vault(bdir, user.id)
    target_nid = (payload.note_id if payload else "").strip()
    if target_nid:
        _load_owned_note_file(bdir, user.id, target_nid)
    return await generate_review_quiz(
        settings,
        bdir,
        user.id,
        note_id=target_nid,
        count=payload.count if payload else 4,
    )


@router.get("/prerequisites")
def brain_get_prerequisites(
    target_note_id: str = Query(default="", max_length=120),
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    sync_user_vault(bdir, user.id)
    return build_prerequisite_roadmap(bdir, user.id, target_note_id=target_note_id.strip())


@router.post("/notes/{note_id}/zoom-summary")
async def brain_note_zoom_summary(
    note_id: str,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    _, norm_rel, _, raw = _load_owned_note_file(bdir, user.id, note_id)
    parsed = parse_note_content(norm_rel, raw, fallback_id=note_id)
    return await summarize_note_three_lines(settings, parsed.title, parsed.body)


@router.post("/notes/{note_id}/zoom")
async def brain_note_zoom_view(
    note_id: str,
    payload: NoteZoomRequest,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    _, norm_rel, _, raw = _load_owned_note_file(bdir, user.id, note_id)
    parsed = parse_note_content(norm_rel, raw, fallback_id=note_id)
    try:
        return await build_note_zoom_view(
            settings,
            bdir,
            user.id,
            note_id=note_id,
            title=parsed.title,
            body=parsed.body,
            tags=parsed.tags,
            sha256=parsed.sha256,
            kind=payload.kind,
            refresh=payload.refresh,
        )
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


@router.patch("/notes/{note_id}/attachment-status")
def brain_patch_attachment_status(
    note_id: str,
    payload: AttachmentStatusPatchRequest,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    _, norm_rel, _, _ = _load_owned_note_file(bdir, user.id, note_id)
    res = update_note_attachment_status(
        bdir,
        user.id,
        note_id,
        rel_path=norm_rel,
        asset_url=payload.asset_url,
        media_status=payload.status,
        git_enabled=settings.brain_git_enabled,
    )
    _, _, _, updated_raw = _load_owned_note_file(bdir, user.id, note_id)
    detail = _serialize_note_detail(bdir, user.id, norm_rel, updated_raw, fallback_id=note_id)
    return {**res, "note": detail}


# ============================================================================
# Base de Connaissances & Enseignements classée par thèmes (à la demande)
# ============================================================================


@router.get("/knowledge")
def brain_list_knowledge(
    theme: str = Query(default="", max_length=80),
    kind: str = Query(default="", max_length=40),
    q: str = Query(default="", max_length=160),
    note_id: str = Query(default="", max_length=120),
    pinned_only: bool = Query(default=False),
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    return list_knowledge_base(
        bdir,
        user.id,
        theme=theme,
        kind=kind,
        query=q,
        note_id=note_id,
        pinned_only=pinned_only,
    )


@router.post("/knowledge/extract")
async def brain_extract_knowledge(
    payload: KnowledgeExtractRequest,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    sync_user_vault(bdir, user.id)
    try:
        return await extract_knowledge_from_notes(
            settings,
            bdir,
            user.id,
            note_id=payload.note_id,
            folder=payload.folder,
            max_items_per_note=payload.max_items_per_note,
            replace_note_items=payload.replace_note_items,
            git_enabled=settings.brain_git_enabled,
        )
    except FileNotFoundError as exc:
        raise HTTPException(404, str(exc)) from exc


@router.patch("/knowledge/{item_id}")
def brain_patch_knowledge(
    item_id: str,
    payload: KnowledgePatchRequest,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    try:
        item = update_knowledge_item(
            bdir,
            user.id,
            item_id,
            pinned=payload.pinned,
            theme=payload.theme,
            title=payload.title,
            summary=payload.summary,
            application=payload.application,
            git_enabled=settings.brain_git_enabled,
        )
    except FileNotFoundError as exc:
        raise HTTPException(404, str(exc)) from exc
    return {"item": item}


@router.delete("/knowledge/{item_id}")
def brain_delete_knowledge(
    item_id: str,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    bdir = _brain_dir(settings)
    deleted = delete_knowledge_item(bdir, user.id, item_id, git_enabled=settings.brain_git_enabled)
    if not deleted:
        raise HTTPException(404, "Connaissance introuvable.")
    return {"deleted": True, "id": item_id}
