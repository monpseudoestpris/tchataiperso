"""Couche persistance du Studio Fiches de Lecture & Découverte (cloisonnement strict par `user_id`)."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.orm import Session

from .book_models import BookFlashcard, BookSheet, BookTasteProfile
from .book_purpose_grounding import normalize_purpose_and_takeaways
from .models import now
from .srs import apply_sm2

VALID_STUDY_LEVELS = frozenset({"college", "lycee", "prepa", "general"})
VALID_SUMMARY_MODES = frozenset({"pages", "chapters"})
VALID_PREFERRED_LENGTHS = frozenset({"short", "medium", "long", "any"})
MAX_WISHLIST_ITEMS = 120


def _iso(dt: datetime | None) -> str | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.isoformat()


def _is_due(card: BookFlashcard, ref: datetime) -> bool:
    due = card.next_review_at
    if due is None:
        return True
    if due.tzinfo is None:
        due = due.replace(tzinfo=timezone.utc)
    return due <= ref


def flashcard_to_dict(card: BookFlashcard, ref: datetime | None = None) -> dict[str, Any]:
    ref_ts = ref or now()
    return {
        "id": card.id,
        "book_sheet_id": card.book_sheet_id,
        "category": card.category or "general",
        "front": card.front,
        "back": card.back,
        "hint": card.hint or "",
        "ease_factor": round(float(card.ease_factor or 2.5), 4),
        "interval_days": int(card.interval_days or 0),
        "repetitions": int(card.repetitions or 0),
        "last_reviewed_at": _iso(card.last_reviewed_at),
        "next_review_at": _iso(card.next_review_at),
        "is_due": _is_due(card, ref_ts),
        "created_at": _iso(card.created_at),
    }


def sheet_to_summary_dict(sheet: BookSheet, ref: datetime | None = None) -> dict[str, Any]:
    ref_ts = ref or now()
    cards = list(sheet.flashcards or [])
    due_count = sum(1 for c in cards if _is_due(c, ref_ts))
    summary_obj = sheet.summary_json or {}
    has_sheet_content = bool(
        summary_obj.get("overview")
        or summary_obj.get("pages")
        or summary_obj.get("chapters")
        or (sheet.characters_json or [])
    )
    sources_dossier = summary_obj.get("sources_dossier") if isinstance(summary_obj.get("sources_dossier"), dict) else {}
    return {
        "id": sheet.id,
        "title": sheet.title,
        "author": sheet.author or "",
        "publication_year": sheet.publication_year or "",
        "genre": sheet.genre or "",
        "literary_movement": sheet.literary_movement or "",
        "study_level": sheet.study_level or "lycee",
        "summary_mode": sheet.summary_mode or "pages",
        "summary_pages": int(sheet.summary_pages or 3),
        "rating": sheet.rating,
        "has_sheet_content": has_sheet_content,
        "sources_count": len(sheet.sources_json or []),
        "sources_job_status": sources_dossier.get("job_status"),
        "flashcards_count": len(cards),
        "due_flashcards_count": due_count,
        "quiz_count": len(sheet.quiz_json or []),
        "quiz_best_score_pct": int(sheet.quiz_best_score_pct or 0),
        "quiz_attempts_count": int(sheet.quiz_attempts_count or 0),
        "has_notes": bool((sheet.personal_notes or "").strip()),
        "created_at": _iso(sheet.created_at),
        "updated_at": _iso(sheet.updated_at),
    }


def sheet_to_detail_dict(sheet: BookSheet, ref: datetime | None = None) -> dict[str, Any]:
    ref_ts = ref or now()
    base = sheet_to_summary_dict(sheet, ref=ref_ts)
    critiques_raw = sheet.critiques_json if isinstance(sheet.critiques_json, dict) else {}
    raw_purpose = critiques_raw.get("purpose_and_takeaways")
    base.update(
        {
            "summary": sheet.summary_json or {},
            "comic_presentation": (sheet.summary_json or {}).get("comic_presentation"),
            "sources_dossier": (sheet.summary_json or {}).get("sources_dossier"),
            "tutor_chats": (sheet.summary_json or {}).get("tutor_chats") or {},
            "characters": sheet.characters_json or [],
            "places": sheet.places_json or [],
            "plots": sheet.plots_json or {},
            "critiques": critiques_raw,
            "purpose_and_takeaways": (
                normalize_purpose_and_takeaways(raw_purpose)
                if isinstance(raw_purpose, dict)
                else None
            ),
            "french_studies": sheet.french_studies_json or {},
            "quiz": sheet.quiz_json or [],
            "sources": sheet.sources_json or [],
            "personal_notes": sheet.personal_notes or "",
            "flashcards": [flashcard_to_dict(c, ref=ref_ts) for c in (sheet.flashcards or [])],
        }
    )
    return base


def update_book_sheet_purpose(
    db: Session,
    sheet: BookSheet,
    purpose: dict[str, Any],
    *,
    merged_sources: list[dict[str, Any]] | None = None,
) -> BookSheet:
    critiques = dict(sheet.critiques_json) if isinstance(sheet.critiques_json, dict) else {}
    critiques["purpose_and_takeaways"] = normalize_purpose_and_takeaways(purpose)
    sheet.critiques_json = critiques
    if merged_sources is not None:
        sheet.sources_json = merged_sources
    sheet.updated_at = now()
    db.commit()
    db.refresh(sheet)
    return sheet


def refresh_book_sheet_web_data(
    db: Session,
    sheet: BookSheet,
    *,
    merged_sources: list[dict[str, Any]],
    critiques: dict[str, Any],
    french_studies: dict[str, Any],
) -> BookSheet:
    """Met à jour sources, critiques (dont purpose_and_takeaways) et études sans toucher aux notes/résumé/SM-2."""
    sheet.sources_json = merged_sources
    sheet.critiques_json = critiques
    if french_studies:
        sheet.french_studies_json = french_studies
    sheet.updated_at = now()
    db.commit()
    db.refresh(sheet)
    return sheet


def list_book_sheets(db: Session, user_id: str) -> list[BookSheet]:
    stmt = (
        select(BookSheet)
        .where(BookSheet.user_id == user_id)
        .order_by(BookSheet.updated_at.desc(), BookSheet.created_at.desc())
    )
    return list(db.scalars(stmt).all())


def get_book_sheet(db: Session, user_id: str, sheet_id: str) -> BookSheet | None:
    stmt = select(BookSheet).where(BookSheet.id == sheet_id, BookSheet.user_id == user_id)
    return db.scalar(stmt)


def create_book_sheet(
    db: Session,
    user_id: str,
    payload: dict[str, Any],
    flashcards_data: list[dict[str, Any]],
) -> BookSheet:
    ts = now()
    sheet = BookSheet(
        user_id=user_id,
        title=str(payload.get("title") or "Livre sans titre").strip()[:200],
        author=str(payload.get("author") or "").strip()[:160],
        publication_year=str(payload.get("publication_year") or "").strip()[:32],
        genre=str(payload.get("genre") or "").strip()[:120],
        literary_movement=str(payload.get("literary_movement") or "").strip()[:120],
        study_level=str(payload.get("study_level") or "lycee"),
        summary_mode=str(payload.get("summary_mode") or "pages"),
        summary_pages=max(1, min(15, int(payload.get("summary_pages") or 3))),
        summary_json=payload.get("summary") or {},
        characters_json=payload.get("characters") or [],
        places_json=payload.get("places") or [],
        plots_json=payload.get("plots") or {},
        critiques_json=payload.get("critiques") or {},
        french_studies_json=payload.get("french_studies") or {},
        quiz_json=payload.get("quiz") or [],
        sources_json=payload.get("sources") or [],
        personal_notes="",
        created_at=ts,
        updated_at=ts,
    )
    db.add(sheet)
    db.flush()

    for raw in flashcards_data:
        front = str(raw.get("front") or "").strip()
        back = str(raw.get("back") or "").strip()
        if not front or not back:
            continue
        db.add(
            BookFlashcard(
                user_id=user_id,
                book_sheet_id=sheet.id,
                category=str(raw.get("category") or "general").strip()[:48] or "general",
                front=front[:2000],
                back=back[:3000],
                hint=str(raw.get("hint") or "").strip()[:500],
                next_review_at=ts,
                created_at=ts,
            )
        )
    db.commit()
    db.refresh(sheet)
    return sheet


def update_book_sheet_meta(
    db: Session,
    sheet: BookSheet,
    *,
    personal_notes: str | None = None,
    rating: int | None = None,
    clear_rating: bool = False,
    title: str | None = None,
    author: str | None = None,
    study_level: str | None = None,
) -> BookSheet:
    if personal_notes is not None:
        sheet.personal_notes = personal_notes[:120_000]
    if clear_rating:
        sheet.rating = None
    elif rating is not None:
        sheet.rating = max(1, min(5, int(rating)))
    if title is not None and title.strip():
        sheet.title = title.strip()[:200]
    if author is not None:
        sheet.author = author.strip()[:160]
    if study_level is not None and study_level in VALID_STUDY_LEVELS:
        sheet.study_level = study_level
    sheet.updated_at = now()
    db.commit()
    db.refresh(sheet)
    return sheet


def update_book_summary(
    db: Session,
    sheet: BookSheet,
    *,
    summary_mode: str,
    summary_pages: int,
    summary_json: dict[str, Any],
    sources_json: list[dict[str, Any]] | None = None,
) -> BookSheet:
    existing_comic = (sheet.summary_json or {}).get("comic_presentation")
    existing_dossier = (sheet.summary_json or {}).get("sources_dossier")
    existing_tutors = (sheet.summary_json or {}).get("tutor_chats")
    merged_summary = dict(summary_json or {})
    if existing_comic is not None:
        merged_summary["comic_presentation"] = existing_comic
    if existing_dossier is not None:
        merged_summary["sources_dossier"] = existing_dossier
    if existing_tutors is not None:
        merged_summary["tutor_chats"] = existing_tutors
    sheet.summary_mode = summary_mode
    sheet.summary_pages = max(1, min(15, int(summary_pages)))
    sheet.summary_json = merged_summary
    if sources_json:
        sheet.sources_json = sources_json
    sheet.updated_at = now()
    db.commit()
    db.refresh(sheet)
    return sheet


def update_book_sources_dossier(
    db: Session,
    sheet: BookSheet,
    *,
    sources_json: list[dict[str, Any]] | None = None,
    dossier_meta: dict[str, Any] | None = None,
) -> BookSheet:
    if sources_json is not None:
        sheet.sources_json = sources_json
    if dossier_meta is not None:
        merged_summary = dict(sheet.summary_json or {})
        existing = dict(merged_summary.get("sources_dossier") or {})
        existing.update(dossier_meta)
        merged_summary["sources_dossier"] = existing
        sheet.summary_json = merged_summary
    sheet.updated_at = now()
    db.commit()
    db.refresh(sheet)
    return sheet


def apply_generated_content_to_existing_sheet(
    db: Session,
    sheet: BookSheet,
    payload: dict[str, Any],
    flashcards_data: list[dict[str, Any]],
) -> BookSheet:
    """Remplit ou met à jour une fiche existante (créée en mode Sources) sans perdre notes, BD ni dossier sources."""
    ts = now()
    existing_comic = (sheet.summary_json or {}).get("comic_presentation")
    existing_dossier = (sheet.summary_json or {}).get("sources_dossier")
    existing_tutors = (sheet.summary_json or {}).get("tutor_chats")
    merged_summary = dict(payload.get("summary") or {})
    if existing_comic is not None:
        merged_summary["comic_presentation"] = existing_comic
    if existing_dossier is not None:
        merged_summary["sources_dossier"] = existing_dossier
    if existing_tutors is not None:
        merged_summary["tutor_chats"] = existing_tutors

    if payload.get("title"):
        sheet.title = str(payload["title"]).strip()[:200]
    if payload.get("author"):
        sheet.author = str(payload["author"]).strip()[:160]
    if payload.get("publication_year"):
        sheet.publication_year = str(payload["publication_year"]).strip()[:32]
    if payload.get("genre"):
        sheet.genre = str(payload["genre"]).strip()[:120]
    if payload.get("literary_movement"):
        sheet.literary_movement = str(payload["literary_movement"]).strip()[:120]
    sheet.study_level = str(payload.get("study_level") or sheet.study_level or "lycee")
    sheet.summary_mode = str(payload.get("summary_mode") or "pages")
    sheet.summary_pages = max(1, min(15, int(payload.get("summary_pages") or 3)))
    sheet.summary_json = merged_summary
    sheet.characters_json = payload.get("characters") or []
    sheet.places_json = payload.get("places") or []
    sheet.plots_json = payload.get("plots") or {}
    sheet.critiques_json = payload.get("critiques") or {}
    sheet.french_studies_json = payload.get("french_studies") or {}
    sheet.quiz_json = payload.get("quiz") or []

    existing_fronts = {c.front.strip().casefold() for c in (sheet.flashcards or [])}
    for raw in flashcards_data:
        front = str(raw.get("front") or "").strip()
        back = str(raw.get("back") or "").strip()
        if not front or not back or front.casefold() in existing_fronts:
            continue
        existing_fronts.add(front.casefold())
        db.add(
            BookFlashcard(
                user_id=sheet.user_id,
                book_sheet_id=sheet.id,
                category=str(raw.get("category") or "general").strip()[:48] or "general",
                front=front[:2000],
                back=back[:3000],
                hint=str(raw.get("hint") or "").strip()[:500],
                next_review_at=ts,
                created_at=ts,
            )
        )
    sheet.updated_at = ts
    db.commit()
    db.refresh(sheet)
    return sheet


def update_book_comic_presentation(
    db: Session,
    sheet: BookSheet,
    comic_data: dict[str, Any],
) -> BookSheet:
    merged_summary = dict(sheet.summary_json or {})
    merged_summary["comic_presentation"] = comic_data
    sheet.summary_json = merged_summary
    sheet.updated_at = now()
    db.commit()
    db.refresh(sheet)
    return sheet


def update_book_revision(
    db: Session,
    sheet: BookSheet,
    *,
    quiz_json: list[dict[str, Any]] | None = None,
    new_flashcards: list[dict[str, Any]] | None = None,
) -> BookSheet:
    ts = now()
    if quiz_json is not None:
        sheet.quiz_json = quiz_json
    if new_flashcards:
        existing_fronts = {c.front.strip().casefold() for c in (sheet.flashcards or [])}
        for raw in new_flashcards:
            front = str(raw.get("front") or "").strip()
            back = str(raw.get("back") or "").strip()
            if not front or not back or front.casefold() in existing_fronts:
                continue
            existing_fronts.add(front.casefold())
            db.add(
                BookFlashcard(
                    user_id=sheet.user_id,
                    book_sheet_id=sheet.id,
                    category=str(raw.get("category") or "general").strip()[:48] or "general",
                    front=front[:2000],
                    back=back[:3000],
                    hint=str(raw.get("hint") or "").strip()[:500],
                    next_review_at=ts,
                    created_at=ts,
                )
            )
    sheet.updated_at = ts
    db.commit()
    db.refresh(sheet)
    return sheet


def record_quiz_result(db: Session, sheet: BookSheet, score_pct: int) -> BookSheet:
    clamped = max(0, min(100, int(score_pct)))
    sheet.quiz_attempts_count = int(sheet.quiz_attempts_count or 0) + 1
    sheet.quiz_best_score_pct = max(int(sheet.quiz_best_score_pct or 0), clamped)
    sheet.updated_at = now()
    db.commit()
    db.refresh(sheet)
    return sheet


def delete_book_sheet(db: Session, sheet: BookSheet) -> None:
    db.delete(sheet)
    db.commit()


# ------------------------------------------------------------------ Flashcards


def get_book_flashcard(db: Session, user_id: str, sheet_id: str, card_id: str) -> BookFlashcard | None:
    stmt = select(BookFlashcard).where(
        BookFlashcard.id == card_id,
        BookFlashcard.book_sheet_id == sheet_id,
        BookFlashcard.user_id == user_id,
    )
    return db.scalar(stmt)


def create_book_flashcard(
    db: Session,
    sheet: BookSheet,
    *,
    front: str,
    back: str,
    hint: str = "",
    category: str = "general",
) -> BookFlashcard:
    ts = now()
    card = BookFlashcard(
        user_id=sheet.user_id,
        book_sheet_id=sheet.id,
        category=(category or "general").strip()[:48] or "general",
        front=front.strip()[:2000],
        back=back.strip()[:3000],
        hint=(hint or "").strip()[:500],
        next_review_at=ts,
        created_at=ts,
    )
    db.add(card)
    sheet.updated_at = ts
    db.commit()
    db.refresh(card)
    return card


def update_book_flashcard(
    db: Session,
    card: BookFlashcard,
    *,
    front: str | None = None,
    back: str | None = None,
    hint: str | None = None,
    category: str | None = None,
) -> BookFlashcard:
    if front is not None and front.strip():
        card.front = front.strip()[:2000]
    if back is not None and back.strip():
        card.back = back.strip()[:3000]
    if hint is not None:
        card.hint = hint.strip()[:500]
    if category is not None and category.strip():
        card.category = category.strip()[:48]
    db.commit()
    db.refresh(card)
    return card


def delete_book_flashcard(db: Session, card: BookFlashcard) -> None:
    db.delete(card)
    db.commit()


def review_book_flashcard(db: Session, card: BookFlashcard, quality: int) -> BookFlashcard:
    apply_sm2(card, quality, reviewed_at=now())
    db.commit()
    db.refresh(card)
    return card


# ------------------------------------------------- Profil de goûts & Wishlist


def get_or_create_taste_profile(db: Session, user_id: str) -> BookTasteProfile:
    stmt = select(BookTasteProfile).where(BookTasteProfile.user_id == user_id)
    profile = db.scalar(stmt)
    if profile is not None:
        return profile
    profile = BookTasteProfile(
        user_id=user_id,
        genres_json=[],
        moods_json=[],
        favorite_books_json=[],
        favorite_authors_json=[],
        dislikes="",
        preferred_length="any",
        wishlist_json=[],
        last_recommendations_json={},
        updated_at=now(),
    )
    db.add(profile)
    db.commit()
    db.refresh(profile)
    return profile


def _clean_str_list(items: list[str] | None, *, max_items: int = 30, max_len: int = 100) -> list[str]:
    if not items:
        return []
    out: list[str] = []
    seen: set[str] = set()
    for raw in items:
        val = str(raw or "").strip()[:max_len]
        key = val.casefold()
        if not val or key in seen:
            continue
        seen.add(key)
        out.append(val)
        if len(out) >= max_items:
            break
    return out


def update_taste_profile(
    db: Session,
    profile: BookTasteProfile,
    *,
    genres: list[str] | None = None,
    moods: list[str] | None = None,
    favorite_books: list[str] | None = None,
    favorite_authors: list[str] | None = None,
    dislikes: str | None = None,
    preferred_length: str | None = None,
) -> BookTasteProfile:
    if genres is not None:
        profile.genres_json = _clean_str_list(genres, max_items=20, max_len=60)
    if moods is not None:
        profile.moods_json = _clean_str_list(moods, max_items=20, max_len=60)
    if favorite_books is not None:
        profile.favorite_books_json = _clean_str_list(favorite_books, max_items=40, max_len=140)
    if favorite_authors is not None:
        profile.favorite_authors_json = _clean_str_list(favorite_authors, max_items=40, max_len=120)
    if dislikes is not None:
        profile.dislikes = dislikes.strip()[:2000]
    if preferred_length is not None and preferred_length in VALID_PREFERRED_LENGTHS:
        profile.preferred_length = preferred_length
    profile.updated_at = now()
    db.commit()
    db.refresh(profile)
    return profile


def save_last_recommendations(
    db: Session,
    profile: BookTasteProfile,
    payload: dict[str, Any],
) -> BookTasteProfile:
    profile.last_recommendations_json = payload
    profile.updated_at = now()
    db.commit()
    db.refresh(profile)
    return profile


def add_wishlist_item(
    db: Session,
    profile: BookTasteProfile,
    *,
    title: str,
    author: str = "",
    genre: str = "",
    reason: str = "",
) -> dict[str, Any]:
    clean_title = title.strip()[:200]
    clean_author = author.strip()[:160]
    current = list(profile.wishlist_json or [])
    for existing in current:
        if (
            str(existing.get("title") or "").strip().casefold() == clean_title.casefold()
            and str(existing.get("author") or "").strip().casefold() == clean_author.casefold()
        ):
            return existing
    item = {
        "id": str(uuid4()),
        "title": clean_title,
        "author": clean_author,
        "genre": genre.strip()[:100],
        "reason": reason.strip()[:500],
        "added_at": _iso(now()),
    }
    current.insert(0, item)
    profile.wishlist_json = current[:MAX_WISHLIST_ITEMS]
    profile.updated_at = now()
    db.commit()
    db.refresh(profile)
    return item


def remove_wishlist_item(db: Session, profile: BookTasteProfile, item_id: str) -> bool:
    current = list(profile.wishlist_json or [])
    filtered = [item for item in current if str(item.get("id")) != item_id]
    if len(filtered) == len(current):
        return False
    profile.wishlist_json = filtered
    profile.updated_at = now()
    db.commit()
    db.refresh(profile)
    return True


def taste_profile_to_dict(
    profile: BookTasteProfile,
    *,
    rated_favorites: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    return {
        "genres": list(profile.genres_json or []),
        "moods": list(profile.moods_json or []),
        "favorite_books": list(profile.favorite_books_json or []),
        "favorite_authors": list(profile.favorite_authors_json or []),
        "dislikes": profile.dislikes or "",
        "preferred_length": profile.preferred_length or "any",
        "wishlist": list(profile.wishlist_json or []),
        "last_recommendations": profile.last_recommendations_json or {},
        "rated_favorites": rated_favorites or [],
        "updated_at": _iso(profile.updated_at),
    }


def list_highly_rated_books(db: Session, user_id: str) -> list[dict[str, Any]]:
    stmt = (
        select(BookSheet)
        .where(BookSheet.user_id == user_id, BookSheet.rating.is_not(None), BookSheet.rating >= 4)
        .order_by(BookSheet.rating.desc(), BookSheet.updated_at.desc())
        .limit(15)
    )
    return [
        {"title": s.title, "author": s.author or "", "rating": int(s.rating or 4)}
        for s in db.scalars(stmt).all()
    ]


# ------------------------------------------------------------ Book Tutor Chats


def get_book_tutor_thread(sheet: BookSheet, persona: str) -> dict[str, Any]:
    """Retourne le fil normalisé d'un tuteur (`socrates|professor|feynman|coach`) depuis `summary_json`."""
    summary = sheet.summary_json if isinstance(sheet.summary_json, dict) else {}
    tutors_map = summary.get("tutor_chats") if isinstance(summary.get("tutor_chats"), dict) else {}
    raw = tutors_map.get(persona) if isinstance(tutors_map.get(persona), dict) else {}
    raw_messages = raw.get("messages") if isinstance(raw.get("messages"), list) else []
    diff = raw.get("difficulty_level")
    try:
        difficulty_level = max(1, min(10, int(diff))) if diff is not None else 5
    except (TypeError, ValueError):
        difficulty_level = 5
    return {
        "persona": persona,
        "allow_off_book": bool(raw.get("allow_off_book", False)),
        "difficulty_level": difficulty_level,
        "messages": [m for m in raw_messages if isinstance(m, dict)],
        "updated_at": raw.get("updated_at"),
    }


def save_book_tutor_thread(
    db: Session,
    sheet: BookSheet,
    persona: str,
    *,
    messages: list[dict[str, Any]],
    allow_off_book: bool | None = None,
    difficulty_level: int | None = None,
) -> dict[str, Any]:
    """Persiste de façon atomique le fil d'un tuteur dans `summary_json['tutor_chats']`."""
    current = get_book_tutor_thread(sheet, persona)
    ts_iso = _iso(now())
    thread = {
        "persona": persona,
        "allow_off_book": current["allow_off_book"] if allow_off_book is None else bool(allow_off_book),
        "difficulty_level": (
            current["difficulty_level"]
            if difficulty_level is None
            else max(1, min(10, int(difficulty_level)))
        ),
        "messages": messages[-80:],
        "updated_at": ts_iso,
    }
    merged_summary = dict(sheet.summary_json or {})
    tutors_map = dict(merged_summary.get("tutor_chats") or {})
    tutors_map[persona] = thread
    merged_summary["tutor_chats"] = tutors_map
    sheet.summary_json = merged_summary
    sheet.updated_at = now()
    db.commit()
    db.refresh(sheet)
    return thread


def update_book_tutor_settings(
    db: Session,
    sheet: BookSheet,
    persona: str,
    *,
    allow_off_book: bool | None = None,
    difficulty_level: int | None = None,
) -> dict[str, Any]:
    current = get_book_tutor_thread(sheet, persona)
    return save_book_tutor_thread(
        db,
        sheet,
        persona,
        messages=list(current["messages"]),
        allow_off_book=allow_off_book,
        difficulty_level=difficulty_level,
    )


def reset_book_tutor_thread(db: Session, sheet: BookSheet, persona: str) -> dict[str, Any]:
    """Efface les messages d'un tuteur en conservant ses préférences (`allow_off_book`, `difficulty_level`)."""
    current = get_book_tutor_thread(sheet, persona)
    return save_book_tutor_thread(
        db,
        sheet,
        persona,
        messages=[],
        allow_off_book=current["allow_off_book"],
        difficulty_level=current["difficulty_level"],
    )
