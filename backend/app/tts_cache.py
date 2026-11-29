"""Cache disque borné des audios TTS (ADR-0014).

Clé = SHA-256(locale | voix | ton | texte). Contenu pédagogique non personnel : partageable entre utilisateurs.
Écriture atomique (fichier temporaire + `os.replace`), éviction LRU par date d'accès (mtime rafraîchie à chaque hit).
Répertoire régénérable : sa perte n'a aucune conséquence fonctionnelle.
"""

from __future__ import annotations

import hashlib
import os
import tempfile
from pathlib import Path

DEFAULT_MAX_CACHE_BYTES = 512 * 1024 * 1024  # 512 Mo
_KEY_RE_LEN = 64


def tts_cache_key(text: str, *, locale: str, voice: str, tone: str = "") -> str:
    material = "\x1f".join((locale.strip(), voice.strip(), tone.strip(), text.strip()))
    return hashlib.sha256(material.encode("utf-8")).hexdigest()


class TtsDiskCache:
    """Cache WAV sur disque ; toutes les opérations sont synchrones et rapides (fichiers < quelques Mo)."""

    def __init__(self, root: Path, *, max_bytes: int = DEFAULT_MAX_CACHE_BYTES) -> None:
        self.root = Path(root)
        self.max_bytes = max(1, int(max_bytes))

    def _path(self, key: str) -> Path:
        if len(key) != _KEY_RE_LEN or any(c not in "0123456789abcdef" for c in key):
            raise ValueError("Clé de cache TTS invalide.")
        return self.root / key[:2] / f"{key}.wav"

    def get(self, key: str) -> bytes | None:
        path = self._path(key)
        try:
            data = path.read_bytes()
        except FileNotFoundError:
            return None
        try:
            os.utime(path, None)
        except OSError:
            pass
        return data

    def put(self, key: str, audio: bytes) -> None:
        if not audio:
            return
        path = self._path(key)
        path.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp_name = tempfile.mkstemp(dir=path.parent, suffix=".tmp")
        try:
            with os.fdopen(fd, "wb") as handle:
                handle.write(audio)
            os.replace(tmp_name, path)
        except BaseException:
            try:
                os.unlink(tmp_name)
            except FileNotFoundError:
                pass
            raise
        self._evict_if_needed()

    def _evict_if_needed(self) -> None:
        entries: list[tuple[float, int, Path]] = []
        total = 0
        for path in self.root.glob("*/*.wav"):
            try:
                stat = path.stat()
            except FileNotFoundError:
                continue
            entries.append((stat.st_mtime, stat.st_size, path))
            total += stat.st_size
        if total <= self.max_bytes:
            return
        entries.sort(key=lambda item: item[0])
        for _mtime, size, path in entries:
            if total <= self.max_bytes:
                break
            try:
                path.unlink()
                total -= size
            except FileNotFoundError:
                continue
