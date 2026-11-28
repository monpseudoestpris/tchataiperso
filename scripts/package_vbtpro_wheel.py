#!/usr/bin/env python3
"""Construit un wheel local hors-ligne propre (`py3-none-any.whl`) pour VectorBT PRO.

Purge systématiquement `direct_url.json`, `REQUESTED` et `INSTALLER` afin qu'aucune
URL privée ni aucun jeton d'authentification ne puisse jamais figurer dans l'archive,
et régénère un fichier `RECORD` PEP 427 conforme (SHA-256 urlsafe base64).
"""

from __future__ import annotations

import base64
import csv
import hashlib
import io
import sys
import zipfile
from pathlib import Path

FORBIDDEN_DIST_INFO_FILES = {"direct_url.json", "REQUESTED", "INSTALLER"}


def _sha256_b64_nopad(data: bytes) -> str:
    digest = hashlib.sha256(data).digest()
    return "sha256=" + base64.urlsafe_b64encode(digest).decode("ascii").rstrip("=")


def build_clean_vbtpro_wheel(source_venv: Path, output_dir: Path) -> Path:
    site_candidates = sorted((source_venv / "lib").glob("python*/site-packages"))
    if not site_candidates:
        raise FileNotFoundError(f"Aucun dossier site-packages trouvé dans {source_venv}")
    site_dir = site_candidates[-1]
    pkg_dir = site_dir / "vectorbtpro"
    dist_infos = sorted(site_dir.glob("vectorbtpro-*.dist-info"))
    if not pkg_dir.is_dir() or not dist_infos:
        raise FileNotFoundError(f"vectorbtpro introuvable dans {site_dir}")

    dist_info = dist_infos[-1]
    # Extraire la version exacte depuis le dossier .dist-info
    dist_prefix = dist_info.name[: -len(".dist-info")]  # vectorbtpro-2026.10.5
    _, _, version = dist_prefix.partition("-")
    if not version:
        raise ValueError(f"Version illisible depuis {dist_info.name}")

    output_dir.mkdir(parents=True, exist_ok=True)
    wheel_name = f"vectorbtpro-{version}-py3-none-any.whl"
    wheel_path = output_dir / wheel_name

    entries: list[tuple[str, bytes]] = []

    for fpath in sorted(pkg_dir.rglob("*")):
        if not fpath.is_file() or "__pycache__" in fpath.parts or fpath.suffix in {".pyc", ".pyo"}:
            continue
        arcname = fpath.relative_to(site_dir).as_posix()
        entries.append((arcname, fpath.read_bytes()))

    dist_arc_prefix = dist_info.name
    has_wheel_meta = False
    for fpath in sorted(dist_info.rglob("*")):
        if not fpath.is_file():
            continue
        if fpath.name in FORBIDDEN_DIST_INFO_FILES or fpath.name == "RECORD":
            continue
        if fpath.name == "WHEEL":
            has_wheel_meta = True
        arcname = fpath.relative_to(site_dir).as_posix()
        entries.append((arcname, fpath.read_bytes()))

    if not has_wheel_meta:
        wheel_meta = (
            "Wheel-Version: 1.0\n"
            "Generator: clair-package-vbtpro\n"
            "Root-Is-Purelib: true\n"
            "Tag: py3-none-any\n"
        ).encode("utf-8")
        entries.append((f"{dist_arc_prefix}/WHEEL", wheel_meta))

    record_buf = io.StringIO()
    writer = csv.writer(record_buf, lineterminator="\n")
    for arcname, raw in entries:
        writer.writerow([arcname, _sha256_b64_nopad(raw), str(len(raw))])
    record_arcname = f"{dist_arc_prefix}/RECORD"
    writer.writerow([record_arcname, "", ""])
    entries.append((record_arcname, record_buf.getvalue().encode("utf-8")))

    with zipfile.ZipFile(wheel_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for arcname, raw in entries:
            zi = zipfile.ZipInfo(arcname, date_time=(2026, 1, 1, 0, 0, 0))
            zi.compress_type = zipfile.ZIP_DEFLATED
            zi.external_attr = 0o644 << 16
            zf.writestr(zi, raw)

    return wheel_path


def main() -> int:
    repo_root = Path(__file__).resolve().parents[1]
    src = Path(sys.argv[1]).expanduser() if len(sys.argv) > 1 else (Path.home() / "vbt_pro" / ".venv")
    out = repo_root / "backend" / "vendor" / "wheels"
    whl = build_clean_vbtpro_wheel(src, out)
    print(f"OK: {whl.name} ({whl.stat().st_size // 1024} KiB)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
