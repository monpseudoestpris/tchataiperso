"""Coffre disque `courses_vault` isolé par `user_id` avec streaming 64 KiB et vérification magic-bytes."""

from __future__ import annotations

import hashlib
import io
import os
import re
import shutil
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import BinaryIO

_SAFE_EXT_RE = re.compile(r"^[a-z0-9]{1,8}$")
_SAFE_USER_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
_READ_CHUNK_BYTES = 64 * 1024

BINARY_SANDBOX_CSP = "sandbox; default-src 'none'"


class VaultError(Exception):
    """Erreur opérationnelle de base du coffre de stockage."""


class PayloadTooLargeVaultError(VaultError):
    """Dépassement de la taille maximale autorisée lors de l'écriture (60 MiB)."""


class ChecksumMismatchVaultError(VaultError):
    """L'empreinte SHA-256 calculée diffère de celle annoncée par le client."""


class VaultAccessDeniedError(VaultError):
    """Tentative de traversée de chemin ou d'accès inter-utilisateurs."""


@dataclass(frozen=True)
class StoredRawBlob:
    relative_path: str
    sha256: str
    byte_size: int


def validate_safe_user_id(user_id: str) -> str:
    cleaned = (user_id or "").strip()
    if not cleaned or not _SAFE_USER_ID_RE.match(cleaned):
        raise VaultAccessDeniedError("Identifiant utilisateur invalide pour le coffre.")
    return cleaned


def _extract_safe_extension(filename: str) -> str:
    suffix = Path(filename or "").suffix.lower().lstrip(".")
    if suffix and _SAFE_EXT_RE.match(suffix):
        return f".{suffix}"
    return ".bin"


def sniff_safe_inline_mime(header_bytes: bytes) -> str | None:
    """Détecte par magic-bytes les seuls formats autorisés en lecture inline (PDF, image sûre, audio)."""
    if not header_bytes:
        return None
    if header_bytes.startswith(b"%PDF-"):
        return "application/pdf"
    if header_bytes.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if header_bytes.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if header_bytes.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif"
    if len(header_bytes) >= 12 and header_bytes[:4] == b"RIFF" and header_bytes[8:12] == b"WEBP":
        return "image/webp"
    if len(header_bytes) >= 12 and header_bytes[:4] == b"RIFF" and header_bytes[8:12] == b"WAVE":
        return "audio/wav"
    if header_bytes.startswith(b"OggS"):
        return "audio/ogg"
    if header_bytes.startswith(b"fLaC"):
        return "audio/flac"
    if header_bytes.startswith(b"ID3") or (
        len(header_bytes) >= 2 and header_bytes[0] == 0xFF and (header_bytes[1] & 0xE0) == 0xE0
    ):
        return "audio/mpeg"
    if header_bytes.startswith(b"\x1a\x45\xdf\xa3"):
        return "audio/webm"
    if len(header_bytes) >= 12 and header_bytes[4:8] == b"ftyp":
        return "audio/mp4"
    return None


def build_safe_binary_headers(
    file_path: Path,
    *,
    download_filename: str = "",
    force_attachment: bool = False,
) -> tuple[str, dict[str, str]]:
    """Retourne `(media_type, headers)` après vérification magic-bytes anti-XSS."""
    with file_path.open("rb") as f:
        head = f.read(32)
    sniffed = sniff_safe_inline_mime(head)
    safe_name = re.sub(r'[^A-Za-z0-9._-]+', "_", download_filename or file_path.name).strip("_") or "document.bin"
    headers: dict[str, str] = {
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
        "Content-Security-Policy": BINARY_SANDBOX_CSP,
    }
    if sniffed is not None and not force_attachment:
        headers["Content-Disposition"] = f'inline; filename="{safe_name}"'
        return sniffed, headers
    headers["Content-Disposition"] = f'attachment; filename="{safe_name}"'
    return sniffed or "application/octet-stream", headers


class RawVault:
    """Coffre brut immuable cloisonné par `user_id` avec écriture atomique par blocs de 64 KiB."""

    def __init__(self, root_dir: Path, *, max_upload_bytes: int) -> None:
        self._root_dir = root_dir.resolve()
        self._max_upload_bytes = max_upload_bytes
        self._root_dir.mkdir(parents=True, exist_ok=True)

    @property
    def root_dir(self) -> Path:
        return self._root_dir

    def store_bytes(
        self,
        *,
        user_id: str,
        content: bytes,
        original_filename: str = "",
        expected_sha256: str | None = None,
    ) -> StoredRawBlob:
        return self.store_stream(
            user_id=user_id,
            stream=io.BytesIO(content),
            original_filename=original_filename,
            expected_sha256=expected_sha256,
        )

    def store_stream(
        self,
        *,
        user_id: str,
        stream: BinaryIO,
        original_filename: str = "",
        expected_sha256: str | None = None,
    ) -> StoredRawBlob:
        safe_uid = validate_safe_user_id(user_id)
        user_dir = (self._root_dir / safe_uid).resolve()
        if not user_dir.is_relative_to(self._root_dir):
            raise VaultAccessDeniedError("Chemin utilisateur hors du coffre racine.")
        user_dir.mkdir(parents=True, exist_ok=True)

        ext = _extract_safe_extension(original_filename)
        staging_path = user_dir / f".part-{uuid.uuid4().hex}"

        hasher = hashlib.sha256()
        total_bytes = 0

        try:
            fd = os.open(staging_path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            with os.fdopen(fd, "wb") as out_file:
                while True:
                    chunk = stream.read(_READ_CHUNK_BYTES)
                    if not chunk:
                        break
                    total_bytes += len(chunk)
                    if total_bytes > self._max_upload_bytes:
                        raise PayloadTooLargeVaultError(
                            f"Fichier trop volumineux (limite {self._max_upload_bytes} octets)."
                        )
                    hasher.update(chunk)
                    out_file.write(chunk)
                out_file.flush()
                os.fsync(out_file.fileno())

            computed_sha256 = hasher.hexdigest()
            if expected_sha256 and expected_sha256.strip().lower() != computed_sha256:
                raise ChecksumMismatchVaultError(
                    "Empreinte SHA-256 corrompue pendant le transfert."
                )

            # Déduplication par empreinte SHA-256 au sein du dossier privé de l'utilisateur
            blob_name = f"{computed_sha256}{ext}"
            final_path = (user_dir / blob_name).resolve()
            if final_path.exists():
                staging_path.unlink(missing_ok=True)
            else:
                os.replace(staging_path, final_path)
        finally:
            if staging_path.exists():
                staging_path.unlink(missing_ok=True)

        rel_path = f"{safe_uid}/{blob_name}"
        return StoredRawBlob(
            relative_path=rel_path,
            sha256=computed_sha256,
            byte_size=total_bytes,
        )

    def resolve_verified_path(
        self,
        *,
        user_id: str,
        relative_path: str,
        expected_sha256: str | None = None,
    ) -> Path:
        safe_uid = validate_safe_user_id(user_id)
        if not relative_path or relative_path.startswith(("/", "\\")) or ".." in relative_path:
            raise VaultAccessDeniedError("Chemin relatif interdit.")
        if not relative_path.startswith(f"{safe_uid}/"):
            raise VaultAccessDeniedError("Accès refusé à une ressource d'un autre compte.")

        candidate = (self._root_dir / relative_path).resolve()
        user_dir = (self._root_dir / safe_uid).resolve()
        if not candidate.is_relative_to(user_dir) or not candidate.is_file():
            raise VaultAccessDeniedError("Fichier brut introuvable dans le coffre utilisateur.")

        if expected_sha256:
            hasher = hashlib.sha256()
            with candidate.open("rb") as f:
                while chunk := f.read(_READ_CHUNK_BYTES):
                    hasher.update(chunk)
            if hasher.hexdigest() != expected_sha256.lower():
                raise ChecksumMismatchVaultError("Altération détectée sur le fichier du coffre.")

        return candidate

    def clone_to_user(
        self,
        *,
        source_user_id: str,
        dest_user_id: str,
        relative_path: str,
    ) -> str:
        """Clone un fichier brut d'un membre de la famille vers le coffre privé d'un autre membre."""
        src_file = self.resolve_verified_path(user_id=source_user_id, relative_path=relative_path)
        safe_dest = validate_safe_user_id(dest_user_id)
        dest_dir = (self._root_dir / safe_dest).resolve()
        if not dest_dir.is_relative_to(self._root_dir):
            raise VaultAccessDeniedError("Chemin destinataire hors du coffre racine.")
        dest_dir.mkdir(parents=True, exist_ok=True)
        dest_file = (dest_dir / src_file.name).resolve()
        if not dest_file.exists():
            shutil.copy2(src_file, dest_file)
        return f"{safe_dest}/{src_file.name}"


def write_derived_user_file(
    derived_root: Path,
    *,
    user_id: str,
    sub_dir: str,
    filename: str,
    content: bytes,
) -> str:
    """Écrit de façon atomique un média dérivé (`figures`, `podcasts`, `commentary`, `visual_docs`) sous `<user_id>/`."""
    safe_uid = validate_safe_user_id(user_id)
    clean_sub = re.sub(r"[^A-Za-z0-9_-]", "", sub_dir) or "assets"
    clean_name = re.sub(r"[^A-Za-z0-9._-]", "_", filename).lstrip(".") or f"{uuid.uuid4().hex}.bin"
    root_resolved = derived_root.resolve()
    target_dir = (root_resolved / safe_uid / clean_sub).resolve()
    if not target_dir.is_relative_to(root_resolved):
        raise VaultAccessDeniedError("Chemin dérivé hors du coffre.")
    target_dir.mkdir(parents=True, exist_ok=True)

    final_path = (target_dir / clean_name).resolve()
    if not final_path.is_relative_to(target_dir):
        raise VaultAccessDeniedError("Nom de fichier dérivé interdit.")
    tmp_path = target_dir / f".tmp-{uuid.uuid4().hex}"
    try:
        tmp_path.write_bytes(content)
        os.replace(tmp_path, final_path)
    finally:
        tmp_path.unlink(missing_ok=True)
    return f"{safe_uid}/{clean_sub}/{clean_name}"


def resolve_derived_user_file(
    derived_root: Path,
    *,
    user_id: str,
    relative_path: str,
) -> Path:
    """Résout et vérifie l'appartenance `user_id` d'un fichier dérivé."""
    safe_uid = validate_safe_user_id(user_id)
    if not relative_path or relative_path.startswith(("/", "\\")) or ".." in relative_path:
        raise VaultAccessDeniedError("Chemin dérivé interdit.")
    if not relative_path.startswith(f"{safe_uid}/"):
        raise VaultAccessDeniedError("Accès refusé à un média dérivé d'un autre compte.")
    root_resolved = derived_root.resolve()
    user_dir = (root_resolved / safe_uid).resolve()
    candidate = (root_resolved / relative_path).resolve()
    if not candidate.is_relative_to(user_dir) or not candidate.is_file():
        raise VaultAccessDeniedError("Média dérivé introuvable.")
    return candidate
