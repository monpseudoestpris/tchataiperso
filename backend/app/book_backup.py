"""Sauvegarde locale atomique, export JSON portable et restauration des Fiches de Lecture.

Garantit qu'aucune fiche de lecture, note personnelle, flashcard SM-2, profil de goûts
ou liste « À lire » ne puisse être perdue :
- Miroir JSON atomique (`tmp -> fsync -> os.replace`, droits `0600`) dans
  `BOOKS_BACKUP_DIR/<safe_user_id>/latest.json` (monté sur l'hôte `./data/books_backups/`)
  avec rotation `latest.prev.json` et historique `history/` (max 20 versions).
- Garde anti-écrasement vide : un backup non vide n'est jamais écrasé par 0 fiche
  sauf demande explicite (`allow_empty=True` après suppression volontaire).
- Export/Import JSON portable (`merge` ou `replace`, borne 10 MiB), 100 % actif hors-ligne.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from .book_models import BookFlashcard, BookSheet, BookTasteProfile
from .book_store import (
    get_or_create_taste_profile,
    list_book_sheets,
    list_highly_rated_books,
    sheet_to_detail_dict,
    taste_profile_to_dict,
)
from .models import now

_logger = logging.getLogger("uvicorn.error")

BOOKS_BACKUP_SCHEMA_VERSION = 1
MAX_BOOKS_HISTORY_FILES = 20
MAX_BOOKS_IMPORT_BYTES = 10 * 1024 * 1024  # 10 MiB
_SAFE_USER_RE = re.compile(r"[^A-Za-z0-9_.-]+")


def _safe_user_dir_name(user_id: str) -> str:
    cleaned = _SAFE_USER_RE.sub("_", (user_id or "default").strip())[:64]
    return cleaned or "default"


def resolve_books_backup_dir(settings: Any) -> Path:
    """Résout le dossier racine de sauvegarde locale (BOOKS_BACKUP_DIR > APP_DATA_DIR/books_backups)."""
    custom = getattr(settings, "books_backup_dir", None)
    if custom:
        return Path(custom).resolve()
    app_data = getattr(settings, "app_data_dir", None)
    if app_data:
        return (Path(app_data).resolve() / "books_backups")
    return Path("data/books_backups").resolve()


def build_user_books_export_payload(db: Session, user_id: str) -> dict[str, Any]:
    """Construit le payload JSON complet et portable d'un utilisateur (fiches + SM-2 + goûts + wishlist)."""
    sheets = list_book_sheets(db, user_id)
    profile = get_or_create_taste_profile(db, user_id)
    rated = list_highly_rated_books(db, user_id)
    ts = now()
    return {
        "schema_version": BOOKS_BACKUP_SCHEMA_VERSION,
        "exported_at": ts.isoformat(),
        "sheets_count": len(sheets),
        "sheets": [sheet_to_detail_dict(s, ref=ts) for s in sheets],
        "taste_profile": taste_profile_to_dict(profile, rated_favorites=rated),
    }


def _atomic_write_json(target: Path, content: bytes) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_suffix(target.suffix + ".tmp")
    with open(tmp, "wb") as fh:
        fh.write(content)
        fh.flush()
        os.fsync(fh.fileno())
    try:
        os.chmod(tmp, 0o600)
    except OSError:
        pass
    os.replace(tmp, target)


def _existing_backup_has_data(latest_path: Path) -> bool:
    if not latest_path.is_file():
        return False
    try:
        raw = json.loads(latest_path.read_text(encoding="utf-8"))
        if not isinstance(raw, dict):
            return False
        if raw.get("sheets"):
            return True
        tp = raw.get("taste_profile")
        if isinstance(tp, dict) and (tp.get("wishlist") or tp.get("genres") or tp.get("favorite_books")):
            return True
        return False
    except (OSError, ValueError):
        return False


def _payload_has_data(payload: dict[str, Any]) -> bool:
    if payload.get("sheets"):
        return True
    tp = payload.get("taste_profile")
    if isinstance(tp, dict) and (tp.get("wishlist") or tp.get("genres") or tp.get("favorite_books")):
        return True
    return False


def backup_user_books_to_disk(
    db: Session,
    user_id: str,
    settings: Any,
    *,
    reason: str = "mutation",
    allow_empty: bool = False,
) -> dict[str, Any]:
    """Sauvegarde atomiquement les fiches de lecture d'un utilisateur sur disque local."""
    root = resolve_books_backup_dir(settings)
    user_dir = root / _safe_user_dir_name(user_id)
    latest_path = user_dir / "latest.json"
    prev_path = user_dir / "latest.prev.json"
    history_dir = user_dir / "history"

    payload = build_user_books_export_payload(db, user_id)
    has_data = _payload_has_data(payload)

    if not has_data and not allow_empty and _existing_backup_has_data(latest_path):
        _logger.warning(
            "Fiches de Lecture — garde anti-écrasement vide activée pour user=%s (latest.json préservé).",
            user_id,
        )
        return {"skipped_empty_guard": True, "path": str(latest_path), "sheets_count": 0}

    payload["backup_reason"] = reason
    encoded = json.dumps(payload, ensure_ascii=False, indent=2).encode("utf-8")
    digest = hashlib.sha256(encoded).hexdigest()

    user_dir.mkdir(parents=True, exist_ok=True)
    if latest_path.is_file():
        try:
            prev_bytes = latest_path.read_bytes()
            if hashlib.sha256(prev_bytes).hexdigest() != digest:
                _atomic_write_json(prev_path, prev_bytes)
        except OSError as exc:
            _logger.debug("Rotation latest.prev.json ignorée : %s", exc)

    _atomic_write_json(latest_path, encoded)

    # Historique rotatif (max 20 versions)
    try:
        history_dir.mkdir(parents=True, exist_ok=True)
        stamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
        hist_file = history_dir / f"books_{stamp}_{reason[:16]}.json"
        _atomic_write_json(hist_file, encoded)
        existing_hist = sorted(history_dir.glob("books_*.json"), key=lambda p: p.stat().st_mtime, reverse=True)
        for stale in existing_hist[MAX_BOOKS_HISTORY_FILES:]:
            stale.unlink(missing_ok=True)
    except OSError as exc:
        _logger.debug("Historique backup fiches ignoré : %s", exc)

    return {
        "skipped_empty_guard": False,
        "path": str(latest_path),
        "sha256": digest,
        "sheets_count": len(payload.get("sheets") or []),
        "updated_at": payload.get("exported_at"),
    }


def backup_all_users_books_to_disk(sessions_factory: Any, settings: Any, *, reason: str = "shutdown") -> int:
    """Sauvegarde sur disque les fiches de tous les utilisateurs ayant au moins 1 fiche ou 1 profil."""
    count = 0
    with sessions_factory() as db:
        user_ids: set[str] = set()
        for uid_val in db.scalars(select(BookSheet.user_id).distinct()).all():
            user_ids.add(str(uid_val))
        for uid_val in db.scalars(select(BookTasteProfile.user_id).distinct()).all():
            user_ids.add(str(uid_val))
        for uid_val in sorted(user_ids):
            try:
                backup_user_books_to_disk(db, uid_val, settings, reason=reason, allow_empty=False)
                count += 1
            except OSError as exc:
                _logger.warning("Backup fiches échoué pour user=%s : %s", uid_val, exc)
    return count


def get_user_books_backup_status(user_id: str, settings: Any) -> dict[str, Any]:
    """Retourne l'état du dernier backup local disque pour l'utilisateur courant."""
    root = resolve_books_backup_dir(settings)
    user_dir = root / _safe_user_dir_name(user_id)
    latest_path = user_dir / "latest.json"
    if not latest_path.is_file():
        return {"has_local_backup": False, "sheets_count": 0, "updated_at": None}
    try:
        raw = json.loads(latest_path.read_text(encoding="utf-8"))
        sheets = raw.get("sheets") if isinstance(raw, dict) else []
        return {
            "has_local_backup": True,
            "sheets_count": len(sheets) if isinstance(sheets, list) else 0,
            "updated_at": raw.get("exported_at") if isinstance(raw, dict) else None,
        }
    except (OSError, ValueError):
        return {"has_local_backup": False, "sheets_count": 0, "updated_at": None}


def load_local_books_backup_payload(user_id: str, settings: Any) -> dict[str, Any] | None:
    """Lit `latest.json` (ou repli `latest.prev.json`) sur disque local pour l'utilisateur courant."""
    root = resolve_books_backup_dir(settings)
    user_dir = root / _safe_user_dir_name(user_id)
    for candidate in (user_dir / "latest.json", user_dir / "latest.prev.json"):
        if not candidate.is_file():
            continue
        try:
            data = json.loads(candidate.read_text(encoding="utf-8"))
            if isinstance(data, dict) and isinstance(data.get("sheets"), list):
                return data
        except (OSError, ValueError):
            continue
    return None


def _parse_dt(value: Any, fallback: datetime) -> datetime:
    if isinstance(value, str) and value.strip():
        try:
            dt = datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
            return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
        except ValueError:
            pass
    return fallback


def restore_books_from_payload(
    db: Session,
    user_id: str,
    payload: dict[str, Any],
    *,
    mode: str = "merge",
) -> dict[str, int]:
    """Restaure des fiches + flashcards SM-2 + profil de goûts dans la base locale pour `user_id`.

    - `mode="merge"` (défaut) : ajoute les fiches absentes (dédoublonnées par titre+auteur) sans rien écraser.
    - `mode="replace"` : remplace les fiches existantes de cet utilisateur par le contenu du backup.
    """
    sheets_raw = payload.get("sheets")
    if not isinstance(sheets_raw, list):
        raise ValueError("Format de sauvegarde invalide : liste `sheets` manquante.")

    ts = now()
    if mode == "replace":
        existing = list_book_sheets(db, user_id)
        for s in existing:
            db.delete(s)
        db.flush()

    existing_keys: set[tuple[str, str]] = {
        (s.title.strip().casefold(), (s.author or "").strip().casefold())
        for s in list_book_sheets(db, user_id)
    }

    imported_sheets = 0
    skipped_sheets = 0
    imported_cards = 0

    for item in sheets_raw[:500]:
        if not isinstance(item, dict):
            continue
        title = str(item.get("title") or "").strip()[:200]
        author = str(item.get("author") or "").strip()[:160]
        if not title:
            continue
        dedup_key = (title.casefold(), author.casefold())
        if mode == "merge" and dedup_key in existing_keys:
            skipped_sheets += 1
            continue
        existing_keys.add(dedup_key)

        rating_val = item.get("rating")
        rating: int | None = None
        if isinstance(rating_val, int) and 1 <= rating_val <= 5:
            rating = rating_val

        sheet = BookSheet(
            user_id=user_id,
            title=title,
            author=author,
            publication_year=str(item.get("publication_year") or "").strip()[:32],
            genre=str(item.get("genre") or "").strip()[:120],
            literary_movement=str(item.get("literary_movement") or "").strip()[:120],
            study_level=str(item.get("study_level") or "lycee")[:24],
            summary_mode="chapters" if item.get("summary_mode") == "chapters" else "pages",
            summary_pages=max(1, min(15, int(item.get("summary_pages") or 3))),
            rating=rating,
            summary_json=item.get("summary") if isinstance(item.get("summary"), dict) else {},
            characters_json=item.get("characters") if isinstance(item.get("characters"), list) else [],
            places_json=item.get("places") if isinstance(item.get("places"), list) else [],
            plots_json=item.get("plots") if isinstance(item.get("plots"), dict) else {},
            critiques_json=item.get("critiques") if isinstance(item.get("critiques"), dict) else {},
            french_studies_json=item.get("french_studies") if isinstance(item.get("french_studies"), dict) else {},
            quiz_json=item.get("quiz") if isinstance(item.get("quiz"), list) else [],
            sources_json=item.get("sources") if isinstance(item.get("sources"), list) else [],
            personal_notes=str(item.get("personal_notes") or "")[:120_000],
            quiz_best_score_pct=max(0, min(100, int(item.get("quiz_best_score_pct") or 0))),
            quiz_attempts_count=max(0, int(item.get("quiz_attempts_count") or 0)),
            created_at=_parse_dt(item.get("created_at"), ts),
            updated_at=_parse_dt(item.get("updated_at"), ts),
        )
        db.add(sheet)
        db.flush()
        imported_sheets += 1

        cards_raw = item.get("flashcards") if isinstance(item.get("flashcards"), list) else []
        for raw_c in cards_raw[:200]:
            if not isinstance(raw_c, dict):
                continue
            front = str(raw_c.get("front") or "").strip()
            back = str(raw_c.get("back") or "").strip()
            if not front or not back:
                continue
            db.add(
                BookFlashcard(
                    user_id=user_id,
                    book_sheet_id=sheet.id,
                    category=str(raw_c.get("category") or "general").strip()[:48] or "general",
                    front=front[:2000],
                    back=back[:3000],
                    hint=str(raw_c.get("hint") or "").strip()[:500],
                    ease_factor=max(1.3, float(raw_c.get("ease_factor") or 2.5)),
                    interval_days=max(0, int(raw_c.get("interval_days") or 0)),
                    repetitions=max(0, int(raw_c.get("repetitions") or 0)),
                    last_reviewed_at=_parse_dt(raw_c.get("last_reviewed_at"), ts) if raw_c.get("last_reviewed_at") else None,
                    next_review_at=_parse_dt(raw_c.get("next_review_at"), ts),
                    created_at=_parse_dt(raw_c.get("created_at"), ts),
                )
            )
            imported_cards += 1

    # Restauration du profil de goûts & wishlist
    tp_raw = payload.get("taste_profile")
    if isinstance(tp_raw, dict):
        profile = get_or_create_taste_profile(db, user_id)
        if mode == "replace" or not profile.genres_json:
            if isinstance(tp_raw.get("genres"), list):
                profile.genres_json = [str(x).strip()[:60] for x in tp_raw["genres"][:20] if str(x).strip()]
        if mode == "replace" or not profile.moods_json:
            if isinstance(tp_raw.get("moods"), list):
                profile.moods_json = [str(x).strip()[:60] for x in tp_raw["moods"][:20] if str(x).strip()]
        if mode == "replace" or not profile.favorite_books_json:
            if isinstance(tp_raw.get("favorite_books"), list):
                profile.favorite_books_json = [str(x).strip()[:140] for x in tp_raw["favorite_books"][:40] if str(x).strip()]
        if mode == "replace" or not profile.favorite_authors_json:
            if isinstance(tp_raw.get("favorite_authors"), list):
                profile.favorite_authors_json = [str(x).strip()[:120] for x in tp_raw["favorite_authors"][:40] if str(x).strip()]
        if mode == "replace" or not profile.dislikes:
            if isinstance(tp_raw.get("dislikes"), str):
                profile.dislikes = tp_raw["dislikes"][:2000]
        if isinstance(tp_raw.get("wishlist"), list):
            if mode == "replace":
                profile.wishlist_json = list(tp_raw["wishlist"][:120])
            else:
                cur_wl = list(profile.wishlist_json or [])
                seen_wl = {(str(w.get("title") or "").casefold(), str(w.get("author") or "").casefold()) for w in cur_wl}
                for w in tp_raw["wishlist"][:120]:
                    if not isinstance(w, dict):
                        continue
                    wk = (str(w.get("title") or "").casefold(), str(w.get("author") or "").casefold())
                    if wk[0] and wk not in seen_wl:
                        seen_wl.add(wk)
                        cur_wl.append(w)
                profile.wishlist_json = cur_wl[:120]
        if isinstance(tp_raw.get("last_recommendations"), dict) and tp_raw["last_recommendations"].get("recommendations"):
            if mode == "replace" or not (profile.last_recommendations_json or {}).get("recommendations"):
                profile.last_recommendations_json = tp_raw["last_recommendations"]
        profile.updated_at = ts

    db.commit()
    return {
        "imported_sheets": imported_sheets,
        "skipped_sheets": skipped_sheets,
        "imported_flashcards": imported_cards,
    }
