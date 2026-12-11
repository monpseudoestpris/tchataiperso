"""Helpers de partage et transfert de Documents Illustrés au sein d'un groupe familial.

Responsabilité unique : cloner de manière sûre l'arborescence disque d'un document illustré
(pages WebP, figures, couverture, pièces complémentaires) et réécrire les références d'URL
(`/api/docs/<slug>/...` et `/api/visual-docs/<doc_id>/supplementary-files/...`) pour garantir
une isolation complète entre membres du foyer.
"""

from __future__ import annotations

import copy
from pathlib import Path
import shutil
from typing import Any

from .visual_documents import get_visual_doc_dir, get_visual_docs_root, remove_visual_doc_dir


def _rewrite_str_refs(
    text: str,
    *,
    old_slug: str,
    new_slug: str,
    old_doc_id: str,
    new_doc_id: str,
) -> str:
    if not text:
        return text
    updated = text
    if old_slug and new_slug and old_slug != new_slug:
        updated = updated.replace(f"/api/docs/{old_slug}/", f"/api/docs/{new_slug}/")
    if old_doc_id and new_doc_id and old_doc_id != new_doc_id:
        updated = updated.replace(
            f"/api/visual-docs/{old_doc_id}/supplementary-files/",
            f"/api/visual-docs/{new_doc_id}/supplementary-files/",
        )
    return updated


def _rewrite_recursive(
    value: Any,
    *,
    old_slug: str,
    new_slug: str,
    old_doc_id: str,
    new_doc_id: str,
) -> Any:
    if isinstance(value, str):
        return _rewrite_str_refs(
            value,
            old_slug=old_slug,
            new_slug=new_slug,
            old_doc_id=old_doc_id,
            new_doc_id=new_doc_id,
        )
    if isinstance(value, list):
        return [
            _rewrite_recursive(
                item,
                old_slug=old_slug,
                new_slug=new_slug,
                old_doc_id=old_doc_id,
                new_doc_id=new_doc_id,
            )
            for item in value
        ]
    if isinstance(value, dict):
        return {
            k: _rewrite_recursive(
                v,
                old_slug=old_slug,
                new_slug=new_slug,
                old_doc_id=old_doc_id,
                new_doc_id=new_doc_id,
            )
            for k, v in value.items()
        }
    return value


def rewrite_visual_doc_payload_refs(
    compiled_markdown: str,
    pages_meta: list[dict[str, Any]] | None,
    external_links: list[dict[str, Any]] | None,
    *,
    old_slug: str,
    new_slug: str,
    old_doc_id: str,
    new_doc_id: str,
) -> tuple[str, list[dict[str, Any]], list[dict[str, Any]]]:
    """Clone profondément et réécrit toutes les URLs internes d'un document pour sa copie cible."""
    new_md = _rewrite_str_refs(
        compiled_markdown or "",
        old_slug=old_slug,
        new_slug=new_slug,
        old_doc_id=old_doc_id,
        new_doc_id=new_doc_id,
    )
    new_pages = _rewrite_recursive(
        copy.deepcopy(pages_meta if isinstance(pages_meta, list) else []),
        old_slug=old_slug,
        new_slug=new_slug,
        old_doc_id=old_doc_id,
        new_doc_id=new_doc_id,
    )
    new_links = _rewrite_recursive(
        copy.deepcopy(external_links if isinstance(external_links, list) else []),
        old_slug=old_slug,
        new_slug=new_slug,
        old_doc_id=old_doc_id,
        new_doc_id=new_doc_id,
    )
    return new_md, new_pages, new_links


def clone_visual_doc_assets_dir(
    app_data_dir: Path,
    source_doc_id: str,
    target_doc_id: str,
) -> bool:
    """Copie de manière sûre (sans suivre les liens symboliques) le dossier d'assets d'un document."""
    root = get_visual_docs_root(app_data_dir)
    src_dir = (root / source_doc_id).resolve()
    if src_dir.parent != root or not src_dir.is_dir():
        return False

    dst_dir = get_visual_doc_dir(app_data_dir, target_doc_id)
    try:
        for entry in src_dir.rglob("*"):
            if entry.is_symlink():
                continue
            rel = entry.relative_to(src_dir)
            dest = (dst_dir / rel).resolve()
            if not str(dest).startswith(str(dst_dir) + "/") and dest != dst_dir:
                continue
            if entry.is_dir():
                dest.mkdir(parents=True, exist_ok=True)
            elif entry.is_file():
                dest.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(entry, dest)
        return True
    except Exception:
        remove_visual_doc_dir(app_data_dir, target_doc_id)
        raise
