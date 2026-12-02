"""Gestion des surfaces spatiales au format ouvert JSON Canvas 1.0 (*.canvas)."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any
import uuid

from .brain_git import commit_vault_changes
from .brain_vault import (
    VaultPathError,
    ensure_unique_rel_path,
    get_user_vault_root,
    resolve_vault_file,
    write_text_atomic,
)

_ALLOWED_NODE_TYPES = {"text", "file", "link", "group"}
_ALLOWED_SIDES = {"top", "right", "bottom", "left"}


def _sanitize_canvas_payload(raw: dict[str, Any]) -> dict[str, Any]:
    raw_nodes = raw.get("nodes") if isinstance(raw.get("nodes"), list) else []
    raw_edges = raw.get("edges") if isinstance(raw.get("edges"), list) else []

    nodes: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    for item in raw_nodes[:300]:
        if not isinstance(item, dict):
            continue
        nid = str(item.get("id") or uuid.uuid4().hex[:12]).strip()
        if not nid or nid in seen_ids:
            continue
        seen_ids.add(nid)
        ntype = str(item.get("type") or "text").strip().lower()
        if ntype not in _ALLOWED_NODE_TYPES:
            ntype = "text"
        node: dict[str, Any] = {
            "id": nid,
            "type": ntype,
            "x": int(round(float(item.get("x", 0)))),
            "y": int(round(float(item.get("y", 0)))),
            "width": max(120, min(int(round(float(item.get("width", 260)))), 1400)),
            "height": max(60, min(int(round(float(item.get("height", 140)))), 1200)),
        }
        if item.get("color"):
            node["color"] = str(item["color"])[:32]
        if ntype == "text":
            node["text"] = str(item.get("text") or "")[:20_000]
        elif ntype == "file":
            node["file"] = str(item.get("file") or "")[:300]
            if item.get("note_id"):
                node["note_id"] = str(item["note_id"])[:120]
            if item.get("title"):
                node["title"] = str(item["title"])[:200]
        elif ntype == "link":
            node["url"] = str(item.get("url") or "")[:1000]
        elif ntype == "group":
            node["label"] = str(item.get("label") or "Groupe")[:120]
        nodes.append(node)

    edges: list[dict[str, Any]] = []
    for item in raw_edges[:600]:
        if not isinstance(item, dict):
            continue
        src = str(item.get("fromNode") or "").strip()
        tgt = str(item.get("toNode") or "").strip()
        if not src or not tgt or src not in seen_ids or tgt not in seen_ids:
            continue
        edge: dict[str, Any] = {
            "id": str(item.get("id") or uuid.uuid4().hex[:12]).strip(),
            "fromNode": src,
            "toNode": tgt,
        }
        if str(item.get("fromSide") or "") in _ALLOWED_SIDES:
            edge["fromSide"] = str(item["fromSide"])
        if str(item.get("toSide") or "") in _ALLOWED_SIDES:
            edge["toSide"] = str(item["toSide"])
        if item.get("label"):
            edge["label"] = str(item["label"])[:80]
        if item.get("color"):
            edge["color"] = str(item["color"])[:32]
        edges.append(edge)

    return {"nodes": nodes, "edges": edges}


def list_user_canvases(brain_data_dir: Path, user_id: str) -> list[dict[str, Any]]:
    vault_root = get_user_vault_root(brain_data_dir, user_id)
    results: list[dict[str, Any]] = []
    for path in sorted(vault_root.rglob("*.canvas")):
        if ".git" in path.parts or path.is_symlink():
            continue
        try:
            rel = path.resolve().relative_to(vault_root.resolve()).as_posix()
            data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError, json.JSONDecodeError):
            continue
        nodes = data.get("nodes") if isinstance(data.get("nodes"), list) else []
        edges = data.get("edges") if isinstance(data.get("edges"), list) else []
        results.append(
            {
                "rel_path": rel,
                "title": path.stem,
                "nodes_count": len(nodes),
                "edges_count": len(edges),
                "updated_at": path.stat().st_mtime,
            }
        )
    return results


def create_user_canvas(
    brain_data_dir: Path,
    user_id: str,
    title: str,
    *,
    initial_data: dict[str, Any] | None = None,
    git_enabled: bool = True,
) -> dict[str, Any]:
    vault_root = get_user_vault_root(brain_data_dir, user_id)
    rel_path = ensure_unique_rel_path(vault_root, "Canvases", title or "Nouveau Canvas", ext=".canvas")
    norm_rel, target = resolve_vault_file(vault_root, rel_path, require_ext=".canvas")
    clean = _sanitize_canvas_payload(initial_data or {"nodes": [], "edges": []})
    write_text_atomic(target, json.dumps(clean, ensure_ascii=False, indent=2))
    commit_vault_changes(vault_root, f"Canvas créé : {target.stem}", rel_paths=[norm_rel], enabled=git_enabled)
    return {"rel_path": norm_rel, "title": target.stem, **clean}


def read_user_canvas(brain_data_dir: Path, user_id: str, rel_path: str) -> dict[str, Any]:
    vault_root = get_user_vault_root(brain_data_dir, user_id)
    norm_rel, target = resolve_vault_file(vault_root, rel_path, require_ext=".canvas")
    if not target.is_file():
        raise FileNotFoundError("Canvas introuvable.")
    data = json.loads(target.read_text(encoding="utf-8"))
    clean = _sanitize_canvas_payload(data if isinstance(data, dict) else {})
    return {"rel_path": norm_rel, "title": target.stem, **clean}


def save_user_canvas(
    brain_data_dir: Path,
    user_id: str,
    rel_path: str,
    payload: dict[str, Any],
    *,
    git_enabled: bool = True,
) -> dict[str, Any]:
    vault_root = get_user_vault_root(brain_data_dir, user_id)
    norm_rel, target = resolve_vault_file(vault_root, rel_path, require_ext=".canvas")
    clean = _sanitize_canvas_payload(payload)
    write_text_atomic(target, json.dumps(clean, ensure_ascii=False, indent=2))
    commit_vault_changes(vault_root, f"Canvas mis à jour : {target.stem}", rel_paths=[norm_rel], enabled=git_enabled)
    return {"rel_path": norm_rel, "title": target.stem, **clean}


def delete_user_canvas(
    brain_data_dir: Path,
    user_id: str,
    rel_path: str,
    *,
    git_enabled: bool = True,
) -> None:
    vault_root = get_user_vault_root(brain_data_dir, user_id)
    norm_rel, target = resolve_vault_file(vault_root, rel_path, require_ext=".canvas")
    if not target.is_file():
        raise FileNotFoundError("Canvas introuvable.")
    target.unlink()
    commit_vault_changes(vault_root, f"Canvas supprimé : {norm_rel}", rel_paths=[norm_rel], enabled=git_enabled)
