"""Historique Git local automatique par coffre utilisateur (snapshots & restauration)."""

from __future__ import annotations

import logging
from pathlib import Path
import re
import shutil
import subprocess
from typing import Any

logger = logging.getLogger("clair.brain_git")

_SHA_RE = re.compile(r"^[0-9a-f]{7,40}$")
_GIT_TIMEOUT_SECONDS = 5.0


def git_available() -> bool:
    return shutil.which("git") is not None


def _run_git(vault_root: Path, args: list[str]) -> subprocess.CompletedProcess[str] | None:
    if not git_available():
        return None
    try:
        return subprocess.run(
            ["git", *args],
            cwd=str(vault_root),
            stdin=subprocess.DEVNULL,
            capture_output=True,
            text=True,
            timeout=_GIT_TIMEOUT_SECONDS,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        logger.warning("Commande git échouée (%s) : %s", args[:2], exc)
        return None


def ensure_git_repo(vault_root: Path, *, enabled: bool = True) -> bool:
    if not enabled or not git_available():
        return False
    git_dir = vault_root / ".git"
    if git_dir.is_dir():
        return True
    vault_root.mkdir(parents=True, exist_ok=True)
    res = _run_git(vault_root, ["init", "-q"])
    if not res or res.returncode != 0:
        return False
    _run_git(vault_root, ["config", "user.name", "monClair Brain"])
    _run_git(vault_root, ["config", "user.email", "brain@clair.local"])
    _run_git(vault_root, ["config", "core.quotepath", "false"])
    gitignore = vault_root / ".gitignore"
    if not gitignore.exists():
        gitignore.write_text(".brain_tmp_*\n*.db\n*.db-wal\n*.db-shm\n", encoding="utf-8")
    return True


def commit_vault_changes(
    vault_root: Path,
    message: str,
    *,
    rel_paths: list[str] | None = None,
    enabled: bool = True,
) -> str | None:
    """Crée un snapshot Git des fichiers modifiés. Retourne le SHA du commit ou None."""
    if not ensure_git_repo(vault_root, enabled=enabled):
        return None
    if rel_paths:
        add_res = _run_git(vault_root, ["add", "--", *rel_paths])
    else:
        add_res = _run_git(vault_root, ["add", "-A"])
    if not add_res or add_res.returncode != 0:
        return None
    diff_res = _run_git(vault_root, ["diff", "--cached", "--quiet"])
    if diff_res is not None and diff_res.returncode == 0:
        return None
    safe_msg = (message or "Snapshot note").replace("\n", " ").strip()[:200]
    commit_res = _run_git(vault_root, ["commit", "-q", "-m", safe_msg])
    if not commit_res or commit_res.returncode != 0:
        return None
    head_res = _run_git(vault_root, ["rev-parse", "HEAD"])
    if head_res and head_res.returncode == 0:
        return head_res.stdout.strip()
    return None


def get_file_history(
    vault_root: Path,
    rel_path: str,
    *,
    limit: int = 30,
    enabled: bool = True,
) -> list[dict[str, Any]]:
    if not enabled or not (vault_root / ".git").is_dir():
        return []
    safe_limit = max(1, min(limit, 100))
    fmt = "%H%x1f%h%x1f%aI%x1f%an%x1f%s"
    res = _run_git(
        vault_root,
        ["log", f"-n{safe_limit}", f"--pretty=format:{fmt}", "--follow", "--", rel_path],
    )
    if not res or res.returncode != 0 or not res.stdout.strip():
        return []
    entries: list[dict[str, Any]] = []
    for line in res.stdout.splitlines():
        parts = line.split("\x1f")
        if len(parts) != 5:
            continue
        entries.append(
            {
                "sha": parts[0],
                "short_sha": parts[1],
                "timestamp": parts[2],
                "author": parts[3],
                "message": parts[4],
            }
        )
    return entries


def get_file_at_commit(
    vault_root: Path,
    rel_path: str,
    sha: str,
    *,
    enabled: bool = True,
) -> str | None:
    if not enabled or not (vault_root / ".git").is_dir():
        return None
    clean_sha = (sha or "").strip().lower()
    if not _SHA_RE.match(clean_sha):
        raise ValueError("Identifiant de commit Git invalide.")
    res = _run_git(vault_root, ["show", f"{clean_sha}:{rel_path}"])
    if not res or res.returncode != 0:
        return None
    return res.stdout


def get_file_commit_diff(
    vault_root: Path,
    rel_path: str,
    sha: str,
    *,
    enabled: bool = True,
) -> str:
    if not enabled or not (vault_root / ".git").is_dir():
        return ""
    clean_sha = (sha or "").strip().lower()
    if not _SHA_RE.match(clean_sha):
        raise ValueError("Identifiant de commit Git invalide.")
    res = _run_git(vault_root, ["show", "--format=", "--unified=3", clean_sha, "--", rel_path])
    if not res or res.returncode != 0:
        return ""
    return res.stdout
