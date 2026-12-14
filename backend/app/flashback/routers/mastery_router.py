from __future__ import annotations

from datetime import timezone
import hashlib
import io
import json
import math
import re
from typing import Any
import zipfile

from fastapi import APIRouter, Depends, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.flashback.deps import (
    CurrentUser,
    get_fb_db_session,
    require_current_user,
)
from app.flashback.models import FbCourse, FbStudentProfile, FbSubject, FbTheme, utc_now
from app.flashback.models_learning import (
    FbCommentarySession,
    FbFailedQuestionEntry,
    FbFlashcard,
    FbMemoSheet,
    FbPracticeSession,
    FbRecitationSession,
    FbSlideDeck,
)

router = APIRouter(prefix="/api/flashback/mastery", tags=["flashback-mastery"])
_SAFE_SLUG_RE = re.compile(r"[^a-zA-Z0-9_-]+")

_FSRS_DECAY = -0.5
_FSRS_FACTOR = 19.0 / 81.0


def _compute_retrievability(*, stability_days: float, elapsed_days: float) -> float:
    """Probabilité actuelle de rétention FSRS v5 R(t, S) dans [0.0, 1.0]."""
    try:
        from app.flashback.fsrs_engine import compute_retrievability as fsrs_compute

        return float(
            fsrs_compute(stability_days=stability_days, elapsed_days=elapsed_days)
        )
    except ImportError:
        if stability_days <= 0.0:
            return 0.0
        if elapsed_days <= 0.0:
            return 1.0
        return float(
            math.pow(1.0 + _FSRS_FACTOR * (elapsed_days / stability_days), _FSRS_DECAY)
        )


def _slugify(title: str) -> str:
    return _SAFE_SLUG_RE.sub("_", title.strip())[:60].strip("_") or "cours"


@router.get("/overview")
@router.get("/dashboard")
def get_mastery_dashboard(
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    """Tableau de bord de maîtrise : rétention FSRS + ateliers + commentaires + récitation + alertes."""
    uid = current_user.id
    now = utc_now()

    subjects = (
        db.execute(
            select(FbSubject).where(FbSubject.user_id == uid, FbSubject.deleted_at.is_(None))
        )
        .scalars()
        .all()
    )
    themes = (
        db.execute(select(FbTheme).where(FbTheme.user_id == uid, FbTheme.deleted_at.is_(None)))
        .scalars()
        .all()
    )
    cards = (
        db.execute(
            select(FbFlashcard).where(
                FbFlashcard.user_id == uid, FbFlashcard.deleted_at.is_(None)
            )
        )
        .scalars()
        .all()
    )
    sessions = (
        db.execute(
            select(FbPracticeSession).where(
                FbPracticeSession.user_id == uid,
                FbPracticeSession.status == "completed",
            )
        )
        .scalars()
        .all()
    )
    failed_entries = (
        db.execute(
            select(FbFailedQuestionEntry).where(
                FbFailedQuestionEntry.user_id == uid,
                FbFailedQuestionEntry.mastered.is_(False),
            )
        )
        .scalars()
        .all()
    )
    commentary_sessions = (
        db.execute(select(FbCommentarySession).where(FbCommentarySession.user_id == uid))
        .scalars()
        .all()
    )
    recitation_sessions = (
        db.execute(select(FbRecitationSession).where(FbRecitationSession.user_id == uid))
        .scalars()
        .all()
    )

    subj_by_id = {s.id: s for s in subjects}
    theme_metrics: list[dict[str, Any]] = []
    forgetting_alerts: list[dict[str, Any]] = []
    daily_plan: list[dict[str, Any]] = []

    for th in themes:
        th_cards = [c for c in cards if c.theme_id == th.id]
        th_sessions = [ps for ps in sessions if ps.theme_id == th.id and ps.score_pct is not None]
        th_failed = [fe for fe in failed_entries if fe.theme_id == th.id]
        th_commentaries = [cs for cs in commentary_sessions if cs.theme_id == th.id]
        th_completed_commentaries = [
            cs for cs in th_commentaries if cs.status == "completed" and cs.score_pct is not None
        ]
        th_recitations = [rs for rs in recitation_sessions if rs.theme_id == th.id]

        due_cards_count = 0
        card_retentions: list[float] = []
        for c in th_cards:
            due_utc = c.due_at.replace(tzinfo=timezone.utc) if c.due_at.tzinfo is None else c.due_at
            if due_utc <= now:
                due_cards_count += 1
            if c.stability > 0 and c.last_reviewed_at is not None:
                last_utc = (
                    c.last_reviewed_at.replace(tzinfo=timezone.utc)
                    if c.last_reviewed_at.tzinfo is None
                    else c.last_reviewed_at
                )
                elapsed_days = max(0.0, (now - last_utc).total_seconds() / 86_400.0)
                card_retentions.append(
                    _compute_retrievability(
                        stability_days=c.stability, elapsed_days=elapsed_days
                    )
                    * 100.0
                )

        avg_fsrs = sum(card_retentions) / len(card_retentions) if card_retentions else None
        practice_scores = [float(ps.score_pct or 0.0) for ps in th_sessions] + [
            float(cs.score_pct or 0.0) for cs in th_completed_commentaries
        ]
        avg_practice = (
            sum(practice_scores) / len(practice_scores) if practice_scores else None
        )

        if avg_fsrs is not None and avg_practice is not None:
            retention_pct = round(0.6 * avg_fsrs + 0.4 * avg_practice, 1)
        elif avg_fsrs is not None:
            retention_pct = round(avg_fsrs, 1)
        elif avg_practice is not None:
            retention_pct = round(avg_practice, 1)
        else:
            retention_pct = 0.0

        subj = subj_by_id.get(th.subject_id)
        theme_metrics.append(
            {
                "theme_id": th.id,
                "theme_title": th.title,
                "subject_name": subj.name if subj else "Général",
                "color_token": subj.color_token if subj else "cobalt",
                "course_mode": th.course_mode,
                "retention_pct": retention_pct,
                "due_flashcards_count": due_cards_count,
                "total_flashcards_count": len(th_cards),
                "open_mistakes_count": len(th_failed),
                "commentary_sessions_count": len(th_commentaries),
                "completed_commentary_sessions_count": len(th_completed_commentaries),
                "recitation_sessions_count": len(th_recitations),
            }
        )

        if (card_retentions and retention_pct < 82.0) or len(th_failed) >= 2:
            forgetting_alerts.append(
                {
                    "theme_id": th.id,
                    "theme_title": th.title,
                    "retention_pct": retention_pct,
                    "reason": (
                        f"{len(th_failed)} questions ratées à consolider"
                        if len(th_failed) >= 2
                        else f"Rétention estimée en baisse ({retention_pct} %)"
                    ),
                }
            )

        if len(th_failed) > 0:
            daily_plan.append(
                {
                    "priority": 1,
                    "theme_id": th.id,
                    "action_kind": "failed_quiz_retry",
                    "label": f"Corriger {len(th_failed)} question(s) ratée(s) sur « {th.title} »",
                }
            )
        if due_cards_count > 0:
            daily_plan.append(
                {
                    "priority": 2,
                    "theme_id": th.id,
                    "action_kind": "fsrs_review",
                    "label": f"Réviser {due_cards_count} flashcard(s) FSRS échue(s) sur « {th.title} »",
                }
            )

    daily_plan.sort(key=lambda item: int(item["priority"]))
    overall_retention = (
        round(sum(m["retention_pct"] for m in theme_metrics) / len(theme_metrics), 1)
        if theme_metrics
        else 0.0
    )

    return {
        "overall_retention_pct": overall_retention,
        "total_active_themes": len(themes),
        "total_flashcards": len(cards),
        "total_open_mistakes": len(failed_entries),
        "total_commentary_sessions": len(commentary_sessions),
        "total_recitation_sessions": len(recitation_sessions),
        "themes": theme_metrics,
        "forgetting_alerts": forgetting_alerts,
        "daily_plan": daily_plan[:12],
    }


@router.get("/export-archive.zip")
def export_user_complete_zero_loss_archive(
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> Response:
    """Exporte 100 % des cours, fiches, flashcards FSRS, erreurs, commentaires, récitations et slides en .zip."""
    uid = current_user.id
    profile = db.get(FbStudentProfile, uid)
    subjects = db.execute(select(FbSubject).where(FbSubject.user_id == uid)).scalars().all()
    themes = db.execute(select(FbTheme).where(FbTheme.user_id == uid)).scalars().all()
    courses = db.execute(select(FbCourse).where(FbCourse.user_id == uid)).scalars().all()
    cards = db.execute(select(FbFlashcard).where(FbFlashcard.user_id == uid)).scalars().all()
    mistakes = (
        db.execute(select(FbFailedQuestionEntry).where(FbFailedQuestionEntry.user_id == uid))
        .scalars()
        .all()
    )
    memos = db.execute(select(FbMemoSheet).where(FbMemoSheet.user_id == uid)).scalars().all()
    decks = db.execute(select(FbSlideDeck).where(FbSlideDeck.user_id == uid)).scalars().all()
    commentaries = (
        db.execute(select(FbCommentarySession).where(FbCommentarySession.user_id == uid))
        .scalars()
        .all()
    )
    recitations = (
        db.execute(select(FbRecitationSession).where(FbRecitationSession.user_id == uid))
        .scalars()
        .all()
    )

    manifest_hashes: dict[str, str] = {}
    zip_buf = io.BytesIO()

    def _write_entry(zf: zipfile.ZipFile, arcname: str, data_bytes: bytes) -> None:
        manifest_hashes[arcname] = hashlib.sha256(data_bytes).hexdigest()
        zf.writestr(arcname, data_bytes)

    with zipfile.ZipFile(zip_buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        snapshot = {
            "exported_at_utc": utc_now().isoformat(),
            "user_email": current_user.email,
            "profile": (
                {
                    "display_name": profile.display_name,
                    "native_language": profile.native_language,
                    "hobbies": profile.hobbies,
                    "interests": profile.interests,
                    "tastes": profile.tastes,
                }
                if profile
                else None
            ),
            "subjects": [
                {"id": s.id, "name": s.name, "color_token": s.color_token} for s in subjects
            ],
            "themes": [
                {
                    "id": t.id,
                    "subject_id": t.subject_id,
                    "title": t.title,
                    "course_mode": t.course_mode,
                    "native_language": t.native_language,
                    "target_language": t.target_language,
                }
                for t in themes
            ],
            "flashcards": [
                {
                    "id": c.id,
                    "theme_id": c.theme_id,
                    "front": c.front_markdown,
                    "back": c.back_markdown,
                    "stability": c.stability,
                    "difficulty": c.difficulty,
                    "due_at": c.due_at.isoformat(),
                }
                for c in cards
            ],
            "failed_questions": [
                {
                    "id": m.id,
                    "theme_id": m.theme_id,
                    "question_stem": m.question_stem,
                    "correct_answer": m.correct_answer,
                    "mastered": m.mastered,
                }
                for m in mistakes
            ],
            "memo_sheets": [
                {"id": ms.id, "theme_id": ms.theme_id, "content_markdown": ms.content_markdown}
                for ms in memos
            ],
            "slide_decks": [
                {
                    "id": d.id,
                    "theme_id": d.theme_id,
                    "title": d.title,
                    "slide_style_mode": d.slide_style_mode,
                    "slides": d.slides_json,
                }
                for d in decks
            ],
            "commentary_sessions": [
                {
                    "id": cs.id,
                    "theme_id": cs.theme_id,
                    "subject_title": cs.subject_title,
                    "status": cs.status,
                    "score_on_20": cs.score_on_20,
                    "score_pct": cs.score_pct,
                }
                for cs in commentaries
            ],
            "recitation_sessions": [
                {
                    "id": rs.id,
                    "theme_id": rs.theme_id,
                    "course_id": rs.course_id,
                    "difficulty_level": rs.difficulty_level,
                    "strictness_level": rs.strictness_level,
                    "stats": rs.stats_json,
                }
                for rs in recitations
            ],
        }
        _write_entry(
            zf,
            "workspace_snapshot.json",
            json.dumps(snapshot, ensure_ascii=False, indent=2).encode("utf-8"),
        )

        for idx, c in enumerate(courses, start=1):
            slug = _slugify(c.title)
            _write_entry(zf, f"courses/{idx:03d}_{slug}.md", c.ocr_markdown.encode("utf-8"))
            _write_entry(zf, f"courses/{idx:03d}_{slug}.html", c.styled_html.encode("utf-8"))

        zf.writestr(
            "SHA256SUMS.json",
            json.dumps(manifest_hashes, indent=2).encode("utf-8"),
        )

    return Response(
        content=zip_buf.getvalue(),
        media_type="application/zip",
        headers={
            "Content-Disposition": 'attachment; filename="clair_cours_sauvegarde_complete.zip"',
            "X-Content-Type-Options": "nosniff",
        },
    )
