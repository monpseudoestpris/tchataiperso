"""Service sécurisé en lecture seule pour le Lecteur de Documents & la Bibliothèque Locale.

Invariants de sécurité :
- Accès strictement en lecture seule à des racines explicitement autorisées (liste blanche).
- Résolution canonique (`Path.resolve`) + vérification `is_relative_to(root_resolved)` contre tout
  path traversal (`..`), lien symbolique sortant de la racine, fichier/dossier caché (`.*`) ou
  extension hors liste blanche.
- 100 % hors-ligne : aucun appel réseau, zéro persistance disque sur `parse-upload`.
"""

from __future__ import annotations

import csv
import io
import json
import mimetypes
import os
import re
import unicodedata
import zipfile
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from docx import Document
from fastapi import HTTPException
from pypdf import PdfReader

from .config import Settings
from .doc_legacy import LegacyDocError, extract_legacy_doc_text
from .documents import normalize_unlocked_pdf

MAX_DOC_FILE_BYTES = 50 * 1024 * 1024  # 50 MiB (upload / formats non-PDF en mémoire)
MAX_STREAM_FILE_BYTES = 500 * 1024 * 1024  # 500 MiB (streaming PDF/fichiers locaux :ro)
DEFAULT_PDF_PAGE_WINDOW = 25
MAX_PDF_EXTRACT_SPAN = 80
MAX_OUTLINE_ITEMS = 1000
MAX_TEXT_OUTPUT_CHARS = 300_000
MAX_CSV_ROWS = 2000
MAX_TREE_DEPTH = 10
MAX_TREE_ENTRIES = 2000
_MAX_DOCX_UNCOMPRESSED_BYTES = 40 * 1024 * 1024

ALLOWED_DOC_EXTENSIONS: frozenset[str] = frozenset({
    ".pdf",
    ".doc",
    ".docx",
    ".rtf",
    ".txt",
    ".md",
    ".csv",
    ".json",
    ".html",
    ".htm",
    ".itf",
    ".log",
})

_MEDIA_TYPES: dict[str, str] = {
    ".pdf": "application/pdf",
    ".doc": "application/msword",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".rtf": "application/rtf",
    ".txt": "text/plain; charset=utf-8",
    ".md": "text/markdown; charset=utf-8",
    ".csv": "text/csv; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".html": "text/html; charset=utf-8",
    ".htm": "text/html; charset=utf-8",
    ".itf": "text/plain; charset=utf-8",
    ".log": "text/plain; charset=utf-8",
}

_ROOT_ID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,31}$")
_CUSTOM_ROOTS_FILENAME = "doc_reader_roots.json"
_FORBIDDEN_ROOT_PREFIXES: tuple[Path, ...] = (
    Path("/etc"),
    Path("/proc"),
    Path("/sys"),
    Path("/dev"),
    Path("/boot"),
    Path("/root"),
    Path("/var/run"),
    Path("/run/secrets"),
)
_FORBIDDEN_DIR_NAMES: frozenset[str] = frozenset({
    ".ssh",
    ".gnupg",
    ".aws",
    ".secrets",
    ".kube",
    "gcloud",
})


@dataclass(frozen=True)
class DocRootSpec:
    id: str
    label: str
    path: Path
    description: str = ""
    builtin: bool = True


def _custom_roots_store_path(settings: Settings) -> Path:
    return settings.app_data_dir.resolve() / _CUSTOM_ROOTS_FILENAME


def _slugify_root_id(label: str) -> str:
    normalized = unicodedata.normalize("NFKD", label or "").encode("ascii", "ignore").decode("ascii")
    slug = re.sub(r"[^a-z0-9]+", "-", normalized.lower()).strip("-")[:28]
    return slug or "dossier"


def _validate_custom_root_path(raw_path: str) -> Path:
    text = (raw_path or "").strip()
    if not text or "\x00" in text:
        raise HTTPException(422, "Le chemin du dossier est requis.")
    expanded = Path(text).expanduser()
    if not expanded.is_absolute():
        raise HTTPException(422, "Veuillez indiquer un chemin absolu (ex. /home/chabert/Documents/MesCours).")
    try:
        resolved = expanded.resolve(strict=True)
    except OSError as exc:
        raise HTTPException(
            422,
            f"Dossier introuvable : {text}. (En mode Docker, le dossier doit aussi être monté dans compose.yaml.)",
        ) from exc
    if not resolved.is_dir():
        raise HTTPException(422, "Le chemin indiqué n'est pas un dossier.")
    if resolved == Path("/"):
        raise HTTPException(403, "La racine système '/' ne peut pas être ajoutée.")
    for forbidden in _FORBIDDEN_ROOT_PREFIXES:
        if resolved == forbidden or resolved.is_relative_to(forbidden):
            raise HTTPException(403, f"Dossier système sensible interdit : {resolved}")
    for part in resolved.parts:
        if part in _FORBIDDEN_DIR_NAMES or (part.startswith(".") and part not in (".", "..")):
            raise HTTPException(403, "Les dossiers cachés ou sensibles ne peuvent pas être ajoutés.")
    return resolved


def _load_persisted_custom_roots(settings: Settings) -> list[DocRootSpec]:
    store = _custom_roots_store_path(settings)
    if not store.exists():
        return []
    try:
        data = json.loads(store.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return []
    if not isinstance(data, list):
        return []
    out: list[DocRootSpec] = []
    for item in data:
        if not isinstance(item, dict):
            continue
        rid = str(item.get("id") or "").strip().lower()
        label = str(item.get("label") or "").strip()
        raw_path = str(item.get("path") or "").strip()
        if not _ROOT_ID_RE.match(rid) or not label or not raw_path:
            continue
        out.append(
            DocRootSpec(
                id=rid,
                label=label[:64],
                path=Path(raw_path).expanduser().resolve(),
                description=str(item.get("description") or raw_path)[:200],
                builtin=False,
            )
        )
    return out


def _save_persisted_custom_roots(settings: Settings, roots: list[DocRootSpec]) -> None:
    store = _custom_roots_store_path(settings)
    store.parent.mkdir(parents=True, exist_ok=True)
    payload = [
        {"id": r.id, "label": r.label, "path": str(r.path), "description": r.description}
        for r in roots
        if not r.builtin
    ]
    tmp = store.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    try:
        os.chmod(tmp, 0o600)
    except OSError:
        pass
    os.replace(tmp, store)


def add_custom_root(settings: Settings, label: str, raw_path: str) -> dict[str, Any]:
    """Valide, ajoute et persiste un nouveau dossier local en lecture seule."""
    clean_label = (label or "").strip()[:64]
    resolved = _validate_custom_root_path(raw_path)
    if not clean_label:
        clean_label = resolved.name or "Dossier"

    existing_all = get_allowed_roots(settings)
    for item in existing_all:
        if item.path.resolve() == resolved:
            raise HTTPException(409, f"Ce dossier est déjà enregistré sous « {item.label} ».")

    existing_ids = {r.id for r in existing_all}
    base_id = _slugify_root_id(clean_label)
    new_id = base_id
    suffix = 2
    while new_id in existing_ids:
        new_id = f"{base_id[:24]}-{suffix}"
        suffix += 1

    custom_roots = _load_persisted_custom_roots(settings)
    new_spec = DocRootSpec(
        id=new_id,
        label=clean_label,
        path=resolved,
        description=str(resolved),
        builtin=False,
    )
    custom_roots.append(new_spec)
    _save_persisted_custom_roots(settings, custom_roots)

    return {
        "id": new_spec.id,
        "label": new_spec.label,
        "description": new_spec.description,
        "path": str(new_spec.path),
        "builtin": False,
        "available": True,
        "file_count": _count_readable_files(resolved),
    }


def remove_custom_root(settings: Settings, root_id: str) -> None:
    """Supprime un dossier personnalisé persisté (refuse de supprimer les racines intégrées)."""
    clean_id = (root_id or "").strip().lower()
    custom_roots = _load_persisted_custom_roots(settings)
    remaining = [r for r in custom_roots if r.id != clean_id]
    if len(remaining) == len(custom_roots):
        if any(r.id == clean_id and r.builtin for r in get_allowed_roots(settings)):
            raise HTTPException(403, "Les bibliothèques intégrées ne peuvent pas être supprimées.")
        raise HTTPException(404, f"Dossier personnalisé introuvable : {root_id!r}")
    _save_persisted_custom_roots(settings, remaining)


def get_allowed_roots(settings: Settings) -> list[DocRootSpec]:
    """Retourne les racines locales autorisées en lecture seule (intégrées + persistées)."""
    roots: list[DocRootSpec] = [
        DocRootSpec(
            id="bourse",
            label="Bibliothèque Bourse",
            path=settings.resolved_local_bourse_docs_dir,
            description="Cours, résumés PDF et screeners locaux du dossier Bourse.",
            builtin=True,
        )
    ]
    seen = {"bourse"}
    raw_extra = (getattr(settings, "local_docs_extra_roots", "") or "").strip()
    if raw_extra:
        for chunk in raw_extra.split(";"):
            entry = chunk.strip()
            if "=" not in entry:
                continue
            raw_id, raw_path = entry.split("=", 1)
            root_id = raw_id.strip().lower()
            if not _ROOT_ID_RE.match(root_id) or root_id in seen:
                continue
            resolved = Path(raw_path.strip()).expanduser().resolve()
            roots.append(
                DocRootSpec(
                    id=root_id,
                    label=root_id.replace("-", " ").replace("_", " ").title(),
                    path=resolved,
                    description="Dossier local configuré en lecture seule.",
                    builtin=True,
                )
            )
            seen.add(root_id)
    for custom in _load_persisted_custom_roots(settings):
        if custom.id not in seen:
            roots.append(custom)
            seen.add(custom.id)
    return roots


def _find_root(settings: Settings, root_id: str) -> DocRootSpec:
    clean_id = (root_id or "").strip().lower()
    for root in get_allowed_roots(settings):
        if root.id == clean_id:
            return root
    raise HTTPException(404, f"Racine documentaire inconnue : {root_id!r}")


def _is_hidden_part(part: str) -> bool:
    return part.startswith(".")


def is_allowed_doc_filename(filename: str) -> bool:
    name = Path(filename or "").name
    if not name or _is_hidden_part(name):
        return False
    ext = Path(name).suffix.lower()
    return ext in ALLOWED_DOC_EXTENSIONS


def resolve_safe_document_path(
    settings: Settings,
    root_id: str,
    rel_path: str,
    *,
    max_bytes: int = MAX_DOC_FILE_BYTES,
) -> tuple[DocRootSpec, Path, str]:
    """Valide et résout un chemin relatif à l'intérieur d'une racine autorisée."""
    root = _find_root(settings, root_id)
    root_dir = root.path.resolve()
    if not root_dir.exists() or not root_dir.is_dir():
        raise HTTPException(404, f"Le dossier '{root.label}' est introuvable sur le serveur.")

    raw = (rel_path or "").strip()
    if not raw or "\x00" in raw or "\\" in raw or raw.startswith("/"):
        raise HTTPException(400, "Chemin de document invalide.")

    parts = [p for p in raw.split("/") if p != ""]
    if not parts:
        raise HTTPException(400, "Chemin de document vide.")
    for part in parts:
        if part in (".", "..") or _is_hidden_part(part):
            raise HTTPException(403, "Accès refusé à ce chemin.")

    candidate = root_dir.joinpath(*parts)
    try:
        resolved = candidate.resolve(strict=True)
    except OSError as exc:
        raise HTTPException(404, "Document introuvable.") from exc

    if not resolved.is_relative_to(root_dir):
        raise HTTPException(403, "Accès refusé hors de la racine autorisée.")
    if not resolved.is_file():
        raise HTTPException(404, "Le chemin demandé n'est pas un fichier lisible.")
    if not is_allowed_doc_filename(resolved.name):
        raise HTTPException(403, f"Format de fichier non autorisé : {resolved.suffix or 'sans extension'}.")

    size = resolved.stat().st_size
    if size > max_bytes:
        raise HTTPException(413, f"Document trop volumineux (max {max_bytes // (1024 * 1024)} Mo).")

    normalized_rel = resolved.relative_to(root_dir).as_posix()
    return root, resolved, normalized_rel


def _count_readable_files(root_dir: Path) -> int:
    if not root_dir.exists() or not root_dir.is_dir():
        return 0
    count = 0
    stack: list[tuple[Path, int]] = [(root_dir, 0)]
    while stack and count < MAX_TREE_ENTRIES:
        current, depth = stack.pop()
        if depth > MAX_TREE_DEPTH:
            continue
        try:
            entries = list(current.iterdir())
        except OSError:
            continue
        for entry in entries:
            if _is_hidden_part(entry.name):
                continue
            try:
                resolved = entry.resolve(strict=True)
            except OSError:
                continue
            if not resolved.is_relative_to(root_dir):
                continue
            if resolved.is_dir():
                stack.append((resolved, depth + 1))
            elif resolved.is_file() and is_allowed_doc_filename(resolved.name):
                count += 1
    return count


def list_roots_summary(settings: Settings) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for root in get_allowed_roots(settings):
        available = root.path.exists() and root.path.is_dir()
        out.append({
            "id": root.id,
            "label": root.label,
            "description": root.description,
            "path": str(root.path),
            "builtin": root.builtin,
            "available": available,
            "file_count": _count_readable_files(root.path.resolve()) if available else 0,
        })
    return out


def list_library_tree(settings: Settings, root_id: str, query: str = "") -> dict[str, Any]:
    """Construit l'arborescence filtrable d'une racine documentaire."""
    root = _find_root(settings, root_id)
    root_dir = root.path.resolve()
    if not root_dir.exists() or not root_dir.is_dir():
        return {
            "root": {
                "id": root.id,
                "label": root.label,
                "description": root.description,
                "available": False,
                "file_count": 0,
            },
            "query": query,
            "total_files": 0,
            "entries": [],
        }

    needle = (query or "").strip().lower()
    seen_files = 0

    def walk(directory: Path, depth: int) -> list[dict[str, Any]]:
        nonlocal seen_files
        if depth > MAX_TREE_DEPTH or seen_files >= MAX_TREE_ENTRIES:
            return []
        try:
            children = sorted(directory.iterdir(), key=lambda p: (not p.is_dir(), p.name.lower()))
        except OSError:
            return []

        nodes: list[dict[str, Any]] = []
        for entry in children:
            if seen_files >= MAX_TREE_ENTRIES:
                break
            if _is_hidden_part(entry.name):
                continue
            try:
                resolved = entry.resolve(strict=True)
            except OSError:
                continue
            if not resolved.is_relative_to(root_dir):
                continue
            rel = resolved.relative_to(root_dir).as_posix()

            if resolved.is_dir():
                sub = walk(resolved, depth + 1)
                if sub:
                    nodes.append({
                        "type": "dir",
                        "name": entry.name,
                        "path": rel,
                        "children": sub,
                        "file_count": sum(c.get("file_count", 1) if c["type"] == "dir" else 1 for c in sub),
                    })
            elif resolved.is_file() and is_allowed_doc_filename(resolved.name):
                if needle and needle not in rel.lower():
                    continue
                stat = resolved.stat()
                seen_files += 1
                nodes.append({
                    "type": "file",
                    "name": entry.name,
                    "path": rel,
                    "ext": resolved.suffix.lower().lstrip("."),
                    "size_bytes": stat.st_size,
                    "modified_at": datetime.fromtimestamp(stat.st_mtime, tz=timezone.utc).isoformat(),
                })
        return nodes

    entries = walk(root_dir, 0)
    return {
        "root": {
            "id": root.id,
            "label": root.label,
            "description": root.description,
            "available": True,
            "file_count": seen_files,
        },
        "query": query,
        "total_files": seen_files,
        "entries": entries,
    }


def media_type_for_extension(ext: str) -> str:
    clean = ext.lower() if ext.startswith(".") else f".{ext.lower()}"
    if clean in _MEDIA_TYPES:
        return _MEDIA_TYPES[clean]
    guessed, _ = mimetypes.guess_type(f"file{clean}")
    return guessed or "application/octet-stream"


def _decode_text_bytes(raw: bytes) -> str:
    for enc in ("utf-8-sig", "utf-8", "cp1252", "latin-1"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw.decode("latin-1", errors="replace")


def _extract_docx_structured(raw_bytes: bytes) -> tuple[str, list[list[list[str]]]]:
    try:
        with zipfile.ZipFile(io.BytesIO(raw_bytes)) as archive:
            total_uncompressed = 0
            for item in archive.infolist():
                if item.is_dir():
                    continue
                if int(item.file_size) < 0 or total_uncompressed + int(item.file_size) > _MAX_DOCX_UNCOMPRESSED_BYTES:
                    raise HTTPException(422, "Archive Word trop volumineuse après décompression.")
                remaining = _MAX_DOCX_UNCOMPRESSED_BYTES - total_uncompressed
                with archive.open(item, "r") as fp:
                    chunk = fp.read(remaining + 1)
                if len(chunk) > remaining:
                    raise HTTPException(422, "Archive Word trop volumineuse après décompression.")
                total_uncompressed += len(chunk)
    except HTTPException:
        raise
    except zipfile.BadZipFile as exc:
        raise HTTPException(422, "Le fichier .docx est corrompu ou n'est pas une archive Word valide.") from exc

    doc = Document(io.BytesIO(raw_bytes))
    paragraphs = [p.text.strip() for p in doc.paragraphs if p.text and p.text.strip()]
    tables: list[list[list[str]]] = []
    for tbl in doc.tables[:50]:
        rows: list[list[str]] = []
        for row in tbl.rows[:500]:
            rows.append([cell.text.strip() for cell in row.cells])
        if rows:
            tables.append(rows)
    return "\n\n".join(paragraphs), tables


def extract_document_content(raw_bytes: bytes, filename: str) -> dict[str, Any]:
    """Extrait le contenu lisible structuré d'un document (.pdf, .doc, .docx, .rtf, .txt, .md, .csv, .json, .html, .itf)."""
    safe_name = Path(filename or "document").name
    ext = Path(safe_name).suffix.lower()
    if ext not in ALLOWED_DOC_EXTENSIONS:
        raise HTTPException(422, f"Format non pris en charge : {ext or 'inconnu'}.")
    if len(raw_bytes) > MAX_DOC_FILE_BYTES:
        raise HTTPException(413, f"Fichier trop volumineux (max {MAX_DOC_FILE_BYTES // (1024 * 1024)} Mo).")

    title = Path(safe_name).stem
    base: dict[str, Any] = {
        "filename": safe_name,
        "title": title,
        "ext": ext.lstrip("."),
        "size_bytes": len(raw_bytes),
        "truncated": False,
    }

    if ext == ".pdf":
        _, page_count, page_texts = normalize_unlocked_pdf(raw_bytes, max_pages=1000)
        joined = "\n\n".join(
            f"--- Page {idx + 1} ---\n{txt}" for idx, txt in enumerate(page_texts) if txt
        )
        truncated = len(joined) > MAX_TEXT_OUTPUT_CHARS
        return {
            **base,
            "kind": "pdf",
            "page_count": page_count,
            "pages": page_texts[:300],
            "text": joined[:MAX_TEXT_OUTPUT_CHARS],
            "truncated": truncated,
        }

    if ext == ".docx":
        text, tables = _extract_docx_structured(raw_bytes)
        truncated = len(text) > MAX_TEXT_OUTPUT_CHARS
        return {
            **base,
            "kind": "document",
            "text": text[:MAX_TEXT_OUTPUT_CHARS],
            "tables": tables,
            "truncated": truncated,
        }

    if ext in (".doc", ".rtf"):
        try:
            text = extract_legacy_doc_text(raw_bytes, max_chars=MAX_TEXT_OUTPUT_CHARS)
        except LegacyDocError as exc:
            raise HTTPException(422, str(exc)) from exc
        return {
            **base,
            "kind": "document",
            "text": text,
            "tables": [],
            "truncated": len(text) >= MAX_TEXT_OUTPUT_CHARS,
        }

    decoded = _decode_text_bytes(raw_bytes)
    truncated = len(decoded) > MAX_TEXT_OUTPUT_CHARS
    text_slice = decoded[:MAX_TEXT_OUTPUT_CHARS]

    if ext == ".md":
        return {**base, "kind": "markdown", "text": text_slice, "truncated": truncated}

    if ext in (".html", ".htm"):
        return {**base, "kind": "html", "text": text_slice, "truncated": truncated}

    if ext == ".csv":
        sample = text_slice[:4096]
        try:
            dialect = csv.Sniffer().sniff(sample, delimiters=",;\t|")
            delim = dialect.delimiter
        except csv.Error:
            delim = ";" if sample.count(";") > sample.count(",") else ","
        rows: list[list[str]] = []
        reader = csv.reader(io.StringIO(text_slice), delimiter=delim)
        for idx, row in enumerate(reader):
            if idx >= MAX_CSV_ROWS:
                truncated = True
                break
            rows.append(row)
        return {**base, "kind": "csv", "rows": rows, "text": text_slice, "truncated": truncated}

    if ext == ".json":
        try:
            parsed = json.loads(text_slice)
            pretty = json.dumps(parsed, ensure_ascii=False, indent=2)
            truncated = truncated or len(pretty) > MAX_TEXT_OUTPUT_CHARS
            return {**base, "kind": "json", "text": pretty[:MAX_TEXT_OUTPUT_CHARS], "truncated": truncated}
        except json.JSONDecodeError:
            return {**base, "kind": "text", "text": text_slice, "truncated": truncated}


def _open_pdf_reader(resolved: Path) -> PdfReader:
    try:
        reader = PdfReader(str(resolved), strict=False)
        if reader.is_encrypted:
            if not reader.decrypt(""):
                raise HTTPException(422, "Ce PDF exige un mot de passe d'ouverture.")
        return reader
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(422, f"Impossible d'ouvrir ce PDF : {exc}") from exc


def get_pdf_metadata(resolved: Path) -> dict[str, Any]:
    """Lit le nombre de pages et la table des matières (signets) d'un PDF sur disque sans charger tout le texte."""
    if resolved.suffix.lower() != ".pdf":
        raise HTTPException(422, "Les métadonnées PDF ne s'appliquent qu'aux fichiers .pdf.")
    reader = _open_pdf_reader(resolved)
    page_count = len(reader.pages)
    outline_items: list[dict[str, Any]] = []

    def _walk_outline(items: Any, level: int) -> None:
        if not isinstance(items, list) or len(outline_items) >= MAX_OUTLINE_ITEMS:
            return
        for item in items:
            if len(outline_items) >= MAX_OUTLINE_ITEMS:
                break
            if isinstance(item, list):
                _walk_outline(item, level + 1)
                continue
            title = str(getattr(item, "title", "") or "").strip()
            if not title:
                continue
            try:
                page_idx = reader.get_destination_page_number(item)
            except Exception:
                continue
            if page_idx is None or page_idx < 0 or page_idx >= page_count:
                continue
            outline_items.append({
                "title": title[:180],
                "page": int(page_idx) + 1,
                "level": level,
            })

    try:
        raw_outline = reader.outline
        if raw_outline:
            _walk_outline(raw_outline, 0)
    except Exception:
        outline_items = []

    # Trier par page croissante (certains PDF compilés ont des signets dans le désordre) puis estimer end_page
    outline_items.sort(key=lambda item: item["page"])
    for idx, entry in enumerate(outline_items):
        next_page: int | None = None
        for nxt in outline_items[idx + 1:]:
            if nxt["page"] > entry["page"]:
                next_page = nxt["page"] - 1
                break
        entry["end_page"] = min(page_count, next_page if next_page is not None else page_count)

    return {
        "filename": resolved.name,
        "title": resolved.stem,
        "size_bytes": resolved.stat().st_size,
        "page_count": page_count,
        "outline": outline_items,
    }


def extract_pdf_page_range(
    resolved: Path,
    *,
    page_start: int = 1,
    page_end: int | None = None,
    max_span: int = MAX_PDF_EXTRACT_SPAN,
) -> dict[str, Any]:
    """Extrait uniquement la plage de pages demandée d'un PDF sur disque (supporte 10 000+ pages en < 200 ms)."""
    reader = _open_pdf_reader(resolved)
    page_count = len(reader.pages)
    if page_count < 1:
        raise HTTPException(422, "Le PDF ne contient aucune page.")

    start = max(1, min(int(page_start or 1), page_count))
    if page_end is None:
        end = min(page_count, start + DEFAULT_PDF_PAGE_WINDOW - 1)
    else:
        end = max(start, min(int(page_end), page_count))

    capped = False
    if (end - start + 1) > max_span:
        end = start + max_span - 1
        capped = True

    pages_out: list[str] = []
    chunks: list[str] = []
    total_chars = 0
    for pno in range(start, end + 1):
        try:
            txt = (reader.pages[pno - 1].extract_text() or "").strip()
        except Exception:
            txt = ""
        pages_out.append(txt)
        if txt:
            block = f"--- Page {pno} ---\n{txt}"
            chunks.append(block)
            total_chars += len(block)
            if total_chars >= MAX_TEXT_OUTPUT_CHARS:
                capped = True
                break

    joined = "\n\n".join(chunks)
    truncated = capped or len(joined) > MAX_TEXT_OUTPUT_CHARS or end < page_count
    return {
        "filename": resolved.name,
        "title": resolved.stem,
        "ext": "pdf",
        "size_bytes": resolved.stat().st_size,
        "kind": "pdf",
        "page_count": page_count,
        "page_start": start,
        "page_end": end,
        "pages": pages_out,
        "text": joined[:MAX_TEXT_OUTPUT_CHARS],
        "truncated": truncated,
    }

    return {**base, "kind": "text", "text": text_slice, "truncated": truncated}


def _open_pdf_reader(resolved: Path) -> PdfReader:
    try:
        reader = PdfReader(str(resolved), strict=False)
        if reader.is_encrypted:
            if not reader.decrypt(""):
                raise HTTPException(422, "Ce PDF exige un mot de passe d'ouverture.")
        return reader
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(422, f"Impossible d'ouvrir ce PDF : {exc}") from exc


def get_pdf_metadata(resolved: Path) -> dict[str, Any]:
    """Lit le nombre de pages et la table des matières (signets) d'un PDF sur disque sans charger tout le texte."""
    if resolved.suffix.lower() != ".pdf":
        raise HTTPException(422, "Les métadonnées PDF ne s'appliquent qu'aux fichiers .pdf.")
    reader = _open_pdf_reader(resolved)
    page_count = len(reader.pages)
    outline_items: list[dict[str, Any]] = []

    def _walk_outline(items: Any, level: int) -> None:
        if not isinstance(items, list) or len(outline_items) >= MAX_OUTLINE_ITEMS:
            return
        for item in items:
            if len(outline_items) >= MAX_OUTLINE_ITEMS:
                break
            if isinstance(item, list):
                _walk_outline(item, level + 1)
                continue
            title = str(getattr(item, "title", "") or "").strip()
            if not title:
                continue
            try:
                page_idx = reader.get_destination_page_number(item)
            except Exception:
                continue
            if page_idx is None or page_idx < 0 or page_idx >= page_count:
                continue
            outline_items.append({
                "title": title[:180],
                "page": int(page_idx) + 1,
                "level": level,
            })

    try:
        raw_outline = reader.outline
        if raw_outline:
            _walk_outline(raw_outline, 0)
    except Exception:
        outline_items = []

    # Trier par page croissante (certains PDF compilés ont des signets dans le désordre) puis estimer end_page
    outline_items.sort(key=lambda item: item["page"])
    for idx, entry in enumerate(outline_items):
        next_page: int | None = None
        for nxt in outline_items[idx + 1:]:
            if nxt["page"] > entry["page"]:
                next_page = nxt["page"] - 1
                break
        entry["end_page"] = min(page_count, next_page if next_page is not None else page_count)

    return {
        "filename": resolved.name,
        "title": resolved.stem,
        "size_bytes": resolved.stat().st_size,
        "page_count": page_count,
        "outline": outline_items,
    }


def extract_pdf_page_range(
    resolved: Path,
    *,
    page_start: int = 1,
    page_end: int | None = None,
    max_span: int = MAX_PDF_EXTRACT_SPAN,
) -> dict[str, Any]:
    """Extrait uniquement la plage de pages demandée d'un PDF sur disque (supporte 10 000+ pages en < 200 ms)."""
    reader = _open_pdf_reader(resolved)
    page_count = len(reader.pages)
    if page_count < 1:
        raise HTTPException(422, "Le PDF ne contient aucune page.")

    start = max(1, min(int(page_start or 1), page_count))
    if page_end is None:
        end = min(page_count, start + DEFAULT_PDF_PAGE_WINDOW - 1)
    else:
        end = max(start, min(int(page_end), page_count))

    capped = False
    if (end - start + 1) > max_span:
        end = start + max_span - 1
        capped = True

    pages_out: list[str] = []
    chunks: list[str] = []
    total_chars = 0
    for pno in range(start, end + 1):
        try:
            txt = (reader.pages[pno - 1].extract_text() or "").strip()
        except Exception:
            txt = ""
        pages_out.append(txt)
        if txt:
            block = f"--- Page {pno} ---\n{txt}"
            chunks.append(block)
            total_chars += len(block)
            if total_chars >= MAX_TEXT_OUTPUT_CHARS:
                capped = True
                break

    joined = "\n\n".join(chunks)
    truncated = capped or len(joined) > MAX_TEXT_OUTPUT_CHARS or end < page_count
    return {
        "filename": resolved.name,
        "title": resolved.stem,
        "ext": "pdf",
        "size_bytes": resolved.stat().st_size,
        "kind": "pdf",
        "page_count": page_count,
        "page_start": start,
        "page_end": end,
        "pages": pages_out,
        "text": joined[:MAX_TEXT_OUTPUT_CHARS],
        "truncated": truncated,
    }
