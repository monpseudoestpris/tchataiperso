"""Stockage disque isolé et validation d'images pour le Studio Aménagement d'Intérieur.

Invariants :
- Répertoire cloisonné par utilisateur : `APP_DATA_DIR/interior/<safe_user_id>/{rooms,materials,renders}/`.
- Validation stricte par magic bytes (`image/png`, `image/jpeg`, `image/webp`).
- Protection anti-path-traversal (`resolve().is_relative_to(...)`).
- Suppression disque best-effort post-commit DB.
"""

from __future__ import annotations

import io
import os
import re
import uuid
from pathlib import Path
from typing import Literal

from PIL import Image, UnidentifiedImageError

from .config import Settings
from .google_cloud import detect_image_mime

MAX_INTERIOR_UPLOAD_BYTES = 15 * 1024 * 1024  # 15 MiB
MAX_INTERIOR_MATERIALS = 200
MAX_INTERIOR_ROOM_ASSETS = 30
MAX_INTERIOR_RENDERS_PER_ROOM = 100

ALLOWED_INTERIOR_MIMES: dict[str, str] = {
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/webp": ".webp",
}

HEX_COLOR_RE = re.compile(r"^#[0-9A-Fa-f]{6}$")
_SAFE_SEGMENT_RE = re.compile(r"[^A-Za-z0-9_-]")


class InteriorStorageError(ValueError):
    """Erreur métier de validation ou de stockage de fichier image."""

    def __init__(self, message: str, *, status_code: int = 422) -> None:
        super().__init__(message)
        self.status_code = status_code


def sanitize_user_dir_id(user_id: str) -> str:
    cleaned = _SAFE_SEGMENT_RE.sub("_", (user_id or "").strip())
    if not cleaned:
        raise InteriorStorageError("Identifiant utilisateur invalide.", status_code=400)
    return cleaned[:80]


def user_interior_root(settings: Settings, user_id: str) -> Path:
    root = Path(settings.app_data_dir).resolve() / "interior" / sanitize_user_dir_id(user_id)
    root.mkdir(parents=True, exist_ok=True)
    return root


def validate_and_inspect_image(data: bytes, *, max_bytes: int = MAX_INTERIOR_UPLOAD_BYTES) -> tuple[str, int, int]:
    """Vérifie la taille, les magic bytes réels et extrait `(mime_type, width, height)`."""
    if not data:
        raise InteriorStorageError("Fichier image vide.", status_code=422)
    if len(data) > max_bytes:
        raise InteriorStorageError(
            f"Image trop volumineuse ({len(data) // (1024 * 1024)} Mo > {max_bytes // (1024 * 1024)} Mo).",
            status_code=413,
        )
    detected = detect_image_mime(data)
    if detected not in ALLOWED_INTERIOR_MIMES:
        raise InteriorStorageError(
            "Format d'image non supporté. Formats acceptés : PNG, JPEG, WebP.",
            status_code=422,
        )
    try:
        with Image.open(io.BytesIO(data)) as img:
            width, height = img.size
            if width <= 0 or height <= 0:
                raise InteriorStorageError("Dimensions d'image invalides.", status_code=422)
    except (UnidentifiedImageError, OSError, ValueError) as exc:
        raise InteriorStorageError("Fichier image corrompu ou illisible.", status_code=422) from exc
    return detected, int(width), int(height)


def save_interior_image(
    settings: Settings,
    user_id: str,
    bucket: Literal["rooms", "materials", "renders"],
    data: bytes,
    *,
    max_bytes: int = MAX_INTERIOR_UPLOAD_BYTES,
) -> tuple[str, str, int, int, int]:
    """Valide et écrit atomiquement une image sur disque.

    Retourne `(relative_file_path, mime_type, width, height, size_bytes)`.
    """
    mime_type, width, height = validate_and_inspect_image(data, max_bytes=max_bytes)
    ext = ALLOWED_INTERIOR_MIMES[mime_type]
    root = user_interior_root(settings, user_id)
    target_dir = (root / bucket).resolve()
    if not target_dir.is_relative_to(root):
        raise InteriorStorageError("Répertoire cible invalide.", status_code=400)
    target_dir.mkdir(parents=True, exist_ok=True)

    filename = f"{uuid.uuid4().hex}{ext}"
    target_path = (target_dir / filename).resolve()
    if not target_path.is_relative_to(root):
        raise InteriorStorageError("Chemin cible invalide.", status_code=400)

    tmp_path = target_path.with_suffix(f"{ext}.tmp")
    tmp_path.write_bytes(data)
    os.replace(tmp_path, target_path)

    rel_path = f"{bucket}/{filename}"
    return rel_path, mime_type, width, height, len(data)


def resolve_interior_file(settings: Settings, user_id: str, rel_path: str | None) -> Path | None:
    """Résout un chemin relatif stocké en DB de manière strictement confinée à l'utilisateur."""
    if not rel_path or "\\" in rel_path or ".." in rel_path:
        return None
    root = Path(settings.app_data_dir).resolve() / "interior" / sanitize_user_dir_id(user_id)
    candidate = (root / rel_path).resolve()
    if not candidate.is_relative_to(root):
        return None
    if not candidate.is_file():
        return None
    return candidate


def read_interior_file(settings: Settings, user_id: str, rel_path: str | None) -> bytes | None:
    path = resolve_interior_file(settings, user_id, rel_path)
    if path is None:
        return None
    return path.read_bytes()


def delete_interior_files(settings: Settings, user_id: str, rel_paths: list[str | None]) -> None:
    """Supprime les fichiers disque après commit DB (silencieux si déjà absents)."""
    for rel in rel_paths:
        if not rel:
            continue
        path = resolve_interior_file(settings, user_id, rel)
        if path is not None:
            try:
                path.unlink(missing_ok=True)
            except OSError:
                pass


def normalize_hex_color(value: str | None) -> str | None:
    if value is None:
        return None
    cleaned = value.strip()
    if not cleaned:
        return None
    if not cleaned.startswith("#") and len(cleaned) == 6:
        cleaned = f"#{cleaned}"
    if not HEX_COLOR_RE.match(cleaned):
        raise InteriorStorageError("Code couleur invalide (format attendu : #RRGGBB).", status_code=422)
    return cleaned.upper()


def compute_best_aspect_ratio(width: int, height: int) -> str:
    """Choisit le ratio Nano Banana 3 le plus proche des dimensions de l'image source."""
    if width <= 0 or height <= 0:
        return "4:3"
    ratio = width / height
    candidates: list[tuple[str, float]] = [
        ("1:1", 1.0),
        ("4:3", 4 / 3),
        ("3:4", 3 / 4),
        ("16:9", 16 / 9),
        ("9:16", 9 / 16),
        ("3:2", 3 / 2),
        ("2:3", 2 / 3),
    ]
    best_label = min(candidates, key=lambda item: abs(item[1] - ratio))[0]
    return best_label
