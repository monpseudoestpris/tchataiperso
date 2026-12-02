"""Coffre souverain Markdown + YAML Frontmatter + liens typés pour le Deuxième Cerveau."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
import hashlib
import os
from pathlib import Path
import re
import tempfile
from typing import Any
import uuid

import yaml

EPISTEMIC_STATUSES: tuple[str, ...] = ("seed", "sprout", "evergreen", "archive")
NOTE_TYPES: tuple[str, ...] = ("note", "moc", "project", "task", "decision", "scene", "log")
RELATION_TYPES: tuple[str, ...] = (
    "references",
    "depends_on",
    "contradicts",
    "precedes",
    "causes",
    "improves",
)

_RELATION_ALIASES: dict[str, str] = {
    "references": "references",
    "ref": "references",
    "depends_on": "depends_on",
    "depend_de": "depends_on",
    "dépend_de": "depends_on",
    "depends": "depends_on",
    "contradicts": "contradicts",
    "contredit": "contradicts",
    "precedes": "precedes",
    "précède": "precedes",
    "precede": "precedes",
    "causes": "causes",
    "cause": "causes",
    "improves": "improves",
    "améliore": "improves",
    "ameliore": "improves",
}

_SAFE_USER_RE = re.compile(r"[^a-zA-Z0-9._-]+")
_SAFE_SEGMENT_RE = re.compile(r"[<>:\"|?*\x00-\x1f]")
_WIKILINK_RE = re.compile(r"\[\[([^\[\]\n]+)\]\]")
_INLINE_TAG_RE = re.compile(r"(?<![A-Za-z0-9_/`])#([A-Za-zÀ-ÿ][A-Za-z0-9À-ÿ/_-]{0,48})")
_TASK_LINE_RE = re.compile(r"^(\s*[-*+]\s+\[)([ xX])(\]\s+)(.*)$")
_DUE_DATE_RE = re.compile(r"(?:@|📅\s*)(\d{4}-\d{2}-\d{2})")
_PRIORITY_RE = re.compile(r"(?:!(high|medium|low)|#(p1|p2|p3))\b", re.IGNORECASE)
_CODE_FENCE_RE = re.compile(r"```.*?```", re.DOTALL)
_INLINE_CODE_RE = re.compile(r"`[^`\n]+`")


class VaultPathError(ValueError):
    """Chemin invalide ou tentative de sortie du coffre utilisateur."""


@dataclass(slots=True)
class ParsedLink:
    target_raw: str
    relation_type: str = "references"
    alias: str = ""
    context: str = ""


@dataclass(slots=True)
class ParsedTask:
    line_no: int
    text: str
    checked: bool
    due_date: str = ""
    priority: str = ""


@dataclass(slots=True)
class ParsedNote:
    note_id: str
    rel_path: str
    folder: str
    title: str
    status: str
    note_type: str
    tags: list[str]
    date_str: str
    order_num: float | None
    kanban_column: str
    project: str
    source_conversation_id: str
    source_message_id: str
    frontmatter: dict[str, Any]
    body: str
    raw_content: str
    sha256: str
    word_count: int
    links: list[ParsedLink] = field(default_factory=list)
    tasks: list[ParsedTask] = field(default_factory=list)
    created_at: str = ""
    updated_at: str = ""


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def sanitize_user_id(user_id: str) -> str:
    cleaned = _SAFE_USER_RE.sub("_", (user_id or "").strip())
    if not cleaned or cleaned in {".", ".."}:
        raise VaultPathError("Identifiant utilisateur invalide pour le coffre.")
    return cleaned


def get_user_vault_root(brain_data_dir: Path, user_id: str) -> Path:
    safe_uid = sanitize_user_id(user_id)
    root = (brain_data_dir.resolve() / safe_uid).resolve()
    if not root.is_relative_to(brain_data_dir.resolve()):
        raise VaultPathError("Racine du coffre hors répertoire autorisé.")
    root.mkdir(parents=True, exist_ok=True)
    return root


def sanitize_rel_path(rel_path: str, *, require_ext: str | None = ".md") -> str:
    raw = (rel_path or "").replace("\\", "/").strip().lstrip("/")
    if not raw:
        raise VaultPathError("Chemin relatif vide.")
    parts: list[str] = []
    for seg in raw.split("/"):
        seg = seg.strip()
        if not seg or seg == ".":
            continue
        if seg == ".." or seg.startswith(".git"):
            raise VaultPathError(f"Segment de chemin interdit : {seg!r}")
        if _SAFE_SEGMENT_RE.search(seg):
            raise VaultPathError(f"Caractères interdits dans le nom : {seg!r}")
        parts.append(seg)
    if not parts:
        raise VaultPathError("Chemin relatif invalide.")
    normalized = "/".join(parts)
    if require_ext and not normalized.lower().endswith(require_ext.lower()):
        normalized = f"{normalized}{require_ext}"
    return normalized


def resolve_vault_file(vault_root: Path, rel_path: str, *, require_ext: str | None = ".md") -> tuple[str, Path]:
    normalized = sanitize_rel_path(rel_path, require_ext=require_ext)
    root_resolved = vault_root.resolve()
    candidate = (root_resolved / normalized).resolve()
    if not candidate.is_relative_to(root_resolved):
        raise VaultPathError("Accès hors du coffre utilisateur interdit.")
    # Refuser tout lien symbolique sur le chemin existant
    check = root_resolved
    for part in Path(normalized).parts:
        check = check / part
        if check.is_symlink():
            raise VaultPathError("Liens symboliques interdits dans le coffre.")
    return normalized, candidate


def slugify_filename(title: str, fallback: str = "note") -> str:
    base = re.sub(r"[<>:\"/\\|?*\x00-\x1f]+", " ", (title or "").strip())
    base = re.sub(r"\s+", " ", base).strip(" .")
    if not base:
        return fallback
    return base[:96]


def normalize_status(raw: Any) -> str:
    val = str(raw or "").strip().lower()
    if val in EPISTEMIC_STATUSES:
        return val
    aliases = {
        "graine": "seed",
        "pousse": "sprout",
        "ancre": "evergreen",
        "ancré": "evergreen",
        "archives": "archive",
    }
    return aliases.get(val, "seed")


def normalize_note_type(raw: Any) -> str:
    val = str(raw or "").strip().lower()
    return val if val in NOTE_TYPES else "note"


def normalize_relation_type(raw: Any) -> str:
    val = str(raw or "").strip().lower().replace(" ", "_")
    return _RELATION_ALIASES.get(val, "references")


def split_frontmatter(raw_content: str) -> tuple[dict[str, Any], str]:
    """Sépare l'en-tête YAML frontmatter du corps Markdown."""
    text = raw_content.replace("\r\n", "\n")
    if not text.startswith("---\n"):
        return {}, text
    end_idx = text.find("\n---\n", 4)
    if end_idx == -1:
        if text.endswith("\n---"):
            end_idx = len(text) - 4
            body = ""
        else:
            return {}, text
    else:
        body = text[end_idx + 5 :]
    yaml_block = text[4:end_idx]
    try:
        loaded = yaml.safe_load(yaml_block)
    except yaml.YAMLError:
        return {}, text
    if not isinstance(loaded, dict):
        return {}, body
    return dict(loaded), body


def serialize_markdown(frontmatter: dict[str, Any], body: str) -> str:
    """Sérialise proprement frontmatter YAML + corps Markdown."""
    cleaned: dict[str, Any] = {}
    ordered_keys = (
        "id",
        "title",
        "status",
        "type",
        "tags",
        "excluded_tags",
        "project",
        "date",
        "order",
        "kanban_column",
        "source_conversation_id",
        "source_message_id",
        "relations",
        "created_at",
        "updated_at",
    )
    for key in ordered_keys:
        if key in frontmatter and frontmatter[key] not in (None, "", []):
            cleaned[key] = frontmatter[key]
    for key, val in frontmatter.items():
        if key not in cleaned and val not in (None, ""):
            cleaned[key] = val
    yaml_text = yaml.safe_dump(
        cleaned,
        allow_unicode=True,
        sort_keys=False,
        default_flow_style=False,
    ).strip()
    body_clean = body.replace("\r\n", "\n")
    if body_clean and not body_clean.startswith("\n"):
        return f"---\n{yaml_text}\n---\n\n{body_clean.lstrip('\n')}"
    return f"---\n{yaml_text}\n---\n{body_clean}"


def extract_links(body: str, frontmatter: dict[str, Any]) -> list[ParsedLink]:
    """Extrait les wikilinks [[Note]], [[Note|Alias]], [[Note::rel]] et frontmatter.relations."""
    links: list[ParsedLink] = []
    seen: set[tuple[str, str]] = set()

    # 1. Relations déclarées dans le YAML frontmatter
    fm_rels = frontmatter.get("relations")
    if isinstance(fm_rels, list):
        for item in fm_rels:
            if isinstance(item, dict) and item.get("target"):
                target = str(item["target"]).strip()
                rel = normalize_relation_type(item.get("type"))
                key = (target.lower(), rel)
                if target and key not in seen:
                    seen.add(key)
                    links.append(
                        ParsedLink(
                            target_raw=target,
                            relation_type=rel,
                            alias=str(item.get("label") or "").strip(),
                            context="frontmatter",
                        )
                    )

    # 2. Wikilinks inline hors blocs de code
    stripped = _CODE_FENCE_RE.sub(lambda m: "\n" * m.group(0).count("\n"), body)
    lines = stripped.split("\n")
    for line in lines:
        line_clean = _INLINE_CODE_RE.sub("", line)
        for match in _WIKILINK_RE.finditer(line_clean):
            inner = match.group(1).strip()
            if not inner:
                continue
            alias = ""
            if "|" in inner:
                left, alias = inner.split("|", 1)
                inner = left.strip()
                alias = alias.strip()
            rel = "references"
            if "::" in inner:
                target, raw_rel = inner.split("::", 1)
                target = target.strip()
                rel = normalize_relation_type(raw_rel)
            else:
                target = inner.strip()
            if not target:
                continue
            key = (target.lower(), rel)
            if key not in seen:
                seen.add(key)
                links.append(
                    ParsedLink(
                        target_raw=target,
                        relation_type=rel,
                        alias=alias,
                        context=line.strip()[:220],
                    )
                )
    return links


def extract_inline_tags(body: str) -> list[str]:
    """Extrait les #tags inline du corps Markdown (hors blocs de code)."""
    tags: list[str] = []
    seen: set[str] = set()
    no_code = _INLINE_CODE_RE.sub("", _CODE_FENCE_RE.sub("", body or ""))
    for match in _INLINE_TAG_RE.finditer(no_code):
        t = match.group(1).strip().lstrip("#").lower()
        if t and t not in seen:
            seen.add(t)
            tags.append(t)
    return tags


def sync_frontmatter_tags(frontmatter: dict[str, Any], body: str, desired_tags: list[str]) -> list[str]:
    """Enregistre les tags voulus dans le frontmatter et exclut les #hashtags du corps retirés par l'utilisateur."""
    cleaned = sorted({str(t).strip().lstrip("#").lower() for t in desired_tags if str(t).strip().lstrip("#")})
    frontmatter["tags"] = cleaned
    inline_set = set(extract_inline_tags(body))
    excluded = sorted(inline_set - set(cleaned))
    if excluded:
        frontmatter["excluded_tags"] = excluded
    else:
        frontmatter.pop("excluded_tags", None)
    return cleaned


def extract_tags(body: str, frontmatter: dict[str, Any]) -> list[str]:
    tags: list[str] = []
    seen: set[str] = set()

    def _add(raw_tag: str) -> None:
        t = raw_tag.strip().lstrip("#").lower()
        if t and t not in seen:
            seen.add(t)
            tags.append(t)

    excluded: set[str] = set()
    raw_excluded = frontmatter.get("excluded_tags")
    if isinstance(raw_excluded, list):
        for item in raw_excluded:
            if item is not None:
                norm = str(item).strip().lstrip("#").lower()
                if norm:
                    excluded.add(norm)
    elif isinstance(raw_excluded, str):
        for item in re.split(r"[,\s]+", raw_excluded):
            norm = item.strip().lstrip("#").lower()
            if norm:
                excluded.add(norm)

    fm_tags = frontmatter.get("tags")
    if isinstance(fm_tags, list):
        for item in fm_tags:
            if item is not None:
                _add(str(item))
    elif isinstance(fm_tags, str):
        for item in re.split(r"[,\s]+", fm_tags):
            _add(item)

    for inline_tag in extract_inline_tags(body):
        if inline_tag not in excluded:
            _add(inline_tag)
    return tags


def extract_tasks(body: str) -> list[ParsedTask]:
    tasks: list[ParsedTask] = []
    in_fence = False
    for idx, line in enumerate(body.replace("\r\n", "\n").split("\n"), start=1):
        stripped = line.strip()
        if stripped.startswith("```"):
            in_fence = not in_fence
            continue
        if in_fence:
            continue
        m = _TASK_LINE_RE.match(line)
        if not m:
            continue
        checked = m.group(2).lower() == "x"
        text = m.group(4).strip()
        due_match = _DUE_DATE_RE.search(text)
        prio_match = _PRIORITY_RE.search(text)
        priority = ""
        if prio_match:
            priority = (prio_match.group(1) or prio_match.group(2) or "").lower()
        tasks.append(
            ParsedTask(
                line_no=idx,
                text=text,
                checked=checked,
                due_date=due_match.group(1) if due_match else "",
                priority=priority,
            )
        )
    return tasks


def toggle_task_in_markdown(raw_content: str, line_no: int) -> tuple[str, bool]:
    """Bascule l'état [ ] <-> [x] de la ligne `line_no` (1-indexée dans le corps Markdown)."""
    fm, body = split_frontmatter(raw_content)
    lines = body.replace("\r\n", "\n").split("\n")
    if line_no < 1 or line_no > len(lines):
        raise ValueError(f"Ligne de tâche introuvable : {line_no}")
    m = _TASK_LINE_RE.match(lines[line_no - 1])
    if not m:
        raise ValueError(f"La ligne {line_no} n'est pas une case à cocher Markdown.")
    new_checked = m.group(2).lower() != "x"
    mark = "x" if new_checked else " "
    lines[line_no - 1] = f"{m.group(1)}{mark}{m.group(3)}{m.group(4)}"
    new_body = "\n".join(lines)
    if fm:
        fm["updated_at"] = utc_now_iso()
        return serialize_markdown(fm, new_body), new_checked
    return new_body, new_checked


def parse_note_content(rel_path: str, raw_content: str, *, fallback_id: str | None = None) -> ParsedNote:
    normalized_rel = sanitize_rel_path(rel_path, require_ext=".md")
    fm, body = split_frontmatter(raw_content)
    stem = Path(normalized_rel).stem
    folder_part = str(Path(normalized_rel).parent).replace("\\", "/")
    folder = "" if folder_part == "." else folder_part

    note_id = str(fm.get("id") or fallback_id or uuid.uuid5(uuid.NAMESPACE_URL, f"clair-brain:{normalized_rel}")).strip()
    title = str(fm.get("title") or "").strip()
    if not title:
        heading_match = re.search(r"^#\s+(.+)$", body, re.MULTILINE)
        title = heading_match.group(1).strip() if heading_match else stem

    status = normalize_status(fm.get("status"))
    note_type = normalize_note_type(fm.get("type"))
    tags = extract_tags(body, fm)
    links = extract_links(body, fm)
    tasks = extract_tasks(body)

    raw_date = fm.get("date")
    date_str = raw_date.isoformat() if hasattr(raw_date, "isoformat") else str(raw_date or "").strip()

    order_num: float | None = None
    if fm.get("order") is not None and str(fm.get("order")).strip() != "":
        try:
            order_num = float(fm["order"])
        except (TypeError, ValueError):
            order_num = None

    kanban_column = str(fm.get("kanban_column") or "").strip()
    project = str(fm.get("project") or "").strip()
    source_conversation_id = str(fm.get("source_conversation_id") or "").strip()
    source_message_id = str(fm.get("source_message_id") or "").strip()
    created_at = str(fm.get("created_at") or "").strip()
    updated_at = str(fm.get("updated_at") or "").strip()

    sha256 = hashlib.sha256(raw_content.encode("utf-8")).hexdigest()
    word_count = len(re.findall(r"\b\w+\b", body))

    return ParsedNote(
        note_id=note_id,
        rel_path=normalized_rel,
        folder=folder,
        title=title,
        status=status,
        note_type=note_type,
        tags=tags,
        date_str=date_str,
        order_num=order_num,
        kanban_column=kanban_column,
        project=project,
        source_conversation_id=source_conversation_id,
        source_message_id=source_message_id,
        frontmatter=fm,
        body=body,
        raw_content=raw_content,
        sha256=sha256,
        word_count=word_count,
        links=links,
        tasks=tasks,
        created_at=created_at,
        updated_at=updated_at,
    )


def write_text_atomic(target: Path, content: str) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=".brain_tmp_", dir=str(target.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            handle.write(content)
        os.replace(tmp_name, target)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


def build_new_note_content(
    *,
    title: str,
    body: str = "",
    status: str = "seed",
    note_type: str = "note",
    tags: list[str] | None = None,
    project: str = "",
    date_str: str = "",
    order_num: float | None = None,
    kanban_column: str = "",
    source_conversation_id: str = "",
    source_message_id: str = "",
    extra_frontmatter: dict[str, Any] | None = None,
    note_id: str | None = None,
) -> tuple[str, str]:
    """Construit le contenu Markdown complet avec frontmatter normalisé. Retourne (note_id, raw_content)."""
    now = utc_now_iso()
    nid = (note_id or str(uuid.uuid4())).strip()
    fm: dict[str, Any] = dict(extra_frontmatter or {})
    fm["id"] = nid
    fm["title"] = title.strip() or "Sans titre"
    fm["status"] = normalize_status(status)
    fm["type"] = normalize_note_type(note_type)
    if tags:
        fm["tags"] = sorted({t.strip().lstrip("#").lower() for t in tags if t.strip()})
    if project.strip():
        fm["project"] = project.strip()
    if date_str.strip():
        fm["date"] = date_str.strip()
    if order_num is not None:
        fm["order"] = order_num
    if kanban_column.strip():
        fm["kanban_column"] = kanban_column.strip()
    if source_conversation_id.strip():
        fm["source_conversation_id"] = source_conversation_id.strip()
    if source_message_id.strip():
        fm["source_message_id"] = source_message_id.strip()
    fm.setdefault("created_at", now)
    fm["updated_at"] = now
    return nid, serialize_markdown(fm, body)


def ensure_unique_rel_path(vault_root: Path, folder: str, title: str, *, ext: str = ".md") -> str:
    slug = slugify_filename(title)
    clean_folder = folder.strip().strip("/")
    base_rel = f"{clean_folder}/{slug}{ext}" if clean_folder else f"{slug}{ext}"
    normalized, target = resolve_vault_file(vault_root, base_rel, require_ext=ext)
    if not target.exists():
        return normalized
    for idx in range(2, 500):
        candidate_rel = f"{clean_folder}/{slug} ({idx}){ext}" if clean_folder else f"{slug} ({idx}){ext}"
        norm, cand = resolve_vault_file(vault_root, candidate_rel, require_ext=ext)
        if not cand.exists():
            return norm
    suffix = uuid.uuid4().hex[:6]
    candidate_rel = f"{clean_folder}/{slug}-{suffix}{ext}" if clean_folder else f"{slug}-{suffix}{ext}"
    norm, _ = resolve_vault_file(vault_root, candidate_rel, require_ext=ext)
    return norm


_RESERVED_ROOT_DIRS: frozenset[str] = frozenset({"assets", "srs", "knowledge"})


def iter_vault_markdown_files(vault_root: Path) -> list[tuple[str, Path]]:
    """Liste tous les fichiers .md valides du coffre (ignore .git, fichiers cachés et dossiers techniques assets/srs)."""
    root_resolved = vault_root.resolve()
    results: list[tuple[str, Path]] = []
    if not root_resolved.exists():
        return results
    for dirpath, dirnames, filenames in os.walk(root_resolved):
        is_root = Path(dirpath).resolve() == root_resolved
        dirnames[:] = [
            d
            for d in sorted(dirnames)
            if not d.startswith(".") and not (is_root and d.lower() in _RESERVED_ROOT_DIRS)
        ]
        for fname in sorted(filenames):
            if fname.startswith(".") or not fname.lower().endswith(".md"):
                continue
            full = Path(dirpath) / fname
            if full.is_symlink():
                continue
            try:
                rel = full.resolve().relative_to(root_resolved).as_posix()
            except ValueError:
                continue
            results.append((rel, full))
    return results
