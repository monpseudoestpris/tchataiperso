"""Outils Studio dédiés aux domaines Apprentissage & Réflexion (Cours Flashback, Langues, Code, Arène).

Partagés entre le Tchat principal (`chat_studio_tools.py`), le Mode Jarvis (toutes personnalités)
et Hermes Agent (boucle locale + serveur MCP).
Toutes les lectures sont strictement isolées par `ctx.user_id` et 100 % compatibles Mode Hors-Ligne.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import TYPE_CHECKING, Any, Literal

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, select

from .arena_models import ArenaDebate, ArenaVerdict
from .code_models import CodeCard, CodeExercise, CodeProfile
from .flashback.models import FbSubject, FbTheme
from .flashback.models_learning import (
    FbFlashcard,
    FbMemoSheet,
    FbOscoursSession,
    FbStemExerciseSession,
)
from .language_models import LanguageCard, LanguageLesson, LanguageProfile
from .voice import GOOGLE_TTS_VOICES

if TYPE_CHECKING:
    from .chat_studio_tools import StudioToolContext


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


# ---------------------------------------------------------------------------
# 1. Studio Cours (Flashback) — `studio_courses`
# ---------------------------------------------------------------------------


class StudioCoursesInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    operation: Literal[
        "list_courses",
        "read_course",
        "list_due_flashcards",
        "open_studio",
        "open_oscours",
    ] = Field(
        default="list_courses",
        description=(
            "`list_courses` liste les matières et chapitres/thèmes du Studio Cours Flashback ; "
            "`read_course` lit le contenu/méthodo d'un thème ; "
            "`list_due_flashcards` liste les flashcards FSRS dues à réviser ; "
            "`open_studio` ouvre /studio/learn sur le thème et l'onglet choisis ; "
            "`open_oscours` ouvre directement le mode remédiation visuelle Oscours !."
        ),
    )
    query: str = Field(default="", max_length=200, description="Mot-clé pour rechercher une matière ou un chapitre.")
    theme_id: str | None = Field(default=None, max_length=64, description="Identifiant exact d'un thème (`FbTheme.id`).")
    tab: Literal[
        "course",
        "flashcards",
        "quiz",
        "exercises",
        "methodo",
        "oscours",
        "commentary",
        "recitation",
    ] = Field(
        default="course",
        description="Onglet cible dans le Studio Cours Flashback.",
    )
    limit: int = Field(default=15, ge=1, le=40)
    auto_open: bool = True


async def exec_studio_courses(args: StudioCoursesInput, ctx: StudioToolContext) -> dict[str, Any]:
    from .chat_studio_tools import ChatToolAction

    q = args.query.strip().lower()
    now_dt = _utc_now()

    with ctx.sessions() as db:
        subjects = list(
            db.scalars(
                select(FbSubject)
                .where(FbSubject.user_id == ctx.user_id, FbSubject.deleted_at.is_(None))
                .order_by(FbSubject.updated_at.desc())
            )
        )
        subj_by_id = {s.id: s for s in subjects}

        themes = list(
            db.scalars(
                select(FbTheme)
                .where(FbTheme.user_id == ctx.user_id, FbTheme.deleted_at.is_(None))
                .order_by(FbTheme.updated_at.desc())
            )
        )

        def _find_theme() -> FbTheme | None:
            if args.theme_id:
                for t in themes:
                    if t.id == args.theme_id:
                        return t
            if q:
                for t in themes:
                    subj_name = (subj_by_id.get(t.subject_id).name if t.subject_id in subj_by_id else "").lower()
                    if q in t.title.lower() or q in subj_name:
                        return t
            return themes[0] if themes else None

        if args.operation == "list_due_flashcards":
            stmt = (
                select(FbFlashcard)
                .where(
                    FbFlashcard.user_id == ctx.user_id,
                    FbFlashcard.deleted_at.is_(None),
                    FbFlashcard.due_at <= now_dt,
                )
                .order_by(FbFlashcard.due_at.asc())
                .limit(args.limit)
            )
            if args.theme_id:
                stmt = stmt.where(FbFlashcard.theme_id == args.theme_id)
            cards = list(db.scalars(stmt))
            theme_map = {t.id: t.title for t in themes}
            items = [
                {
                    "id": c.id,
                    "theme_id": c.theme_id,
                    "theme_title": theme_map.get(c.theme_id, ""),
                    "front": c.front_markdown[:240],
                    "back": c.back_markdown[:240],
                    "fsrs_state": c.fsrs_state,
                    "reps": c.reps,
                }
                for c in cards
            ]
            target_tid = args.theme_id or (items[0]["theme_id"] if items else None)
            act = ctx.record_action(
                ChatToolAction(
                    studio="learn",
                    action="open",
                    title="Studio Cours · Flashcards FSRS dues",
                    subtitle=f"{len(items)} carte(s) à réviser maintenant",
                    cta_label="Réviser mes Flashcards",
                    resource_id=target_tid,
                    tab="flashcards",
                    auto_open=False,
                )
            )
            return {"due_count": len(items), "flashcards": items, "ui_action": act}

        if args.operation == "read_course":
            target = _find_theme()
            if target is None:
                return {"error": "Aucun chapitre trouvé dans votre Studio Cours."}
            subj_name = subj_by_id[target.subject_id].name if target.subject_id in subj_by_id else ""
            course_doc = db.scalar(
                select(FbMemoSheet)
                .where(FbMemoSheet.user_id == ctx.user_id, FbMemoSheet.theme_id == target.id)
                .order_by(FbMemoSheet.updated_at.desc())
            )
            methodo_cards = []
            if isinstance(target.methodo_cards_json, dict):
                raw_cards = target.methodo_cards_json.get("cards")
                if isinstance(raw_cards, list):
                    methodo_cards = raw_cards[:12]
            due_cards = int(
                db.scalar(
                    select(func.count(FbFlashcard.id)).where(
                        FbFlashcard.user_id == ctx.user_id,
                        FbFlashcard.theme_id == target.id,
                        FbFlashcard.deleted_at.is_(None),
                        FbFlashcard.due_at <= now_dt,
                    )
                )
                or 0
            )
            act = ctx.record_action(
                ChatToolAction(
                    studio="learn",
                    action="open",
                    title=f"Studio Cours · {target.title}",
                    subtitle=f"{subj_name} · {due_cards} flashcard(s) due(s)",
                    cta_label="Ouvrir le chapitre",
                    resource_id=target.id,
                    tab=args.tab,
                    auto_open=False,
                )
            )
            return {
                "theme_id": target.id,
                "subject": subj_name,
                "title": target.title,
                "course_mode": target.course_mode,
                "due_flashcards_count": due_cards,
                "course_excerpt": (course_doc.content_markdown[:4000] if course_doc else ""),
                "methodo_cards_count": len(methodo_cards),
                "methodo_cards": methodo_cards,
                "ui_action": act,
            }

        if args.operation in {"open_studio", "open_oscours"}:
            target = _find_theme()
            target_tab = "oscours" if args.operation == "open_oscours" else args.tab
            title = (
                f"Oscours ! · {target.title}"
                if target_tab == "oscours" and target
                else (f"Studio Cours · {target.title}" if target else "Studio Cours (Flashback)")
            )
            subtitle = (
                "Remédiation ultra-visuelle Nano Banana 3, quiz diagnostic & voix auto"
                if target_tab == "oscours"
                else "Triple Vue, Flashcards FSRS, Quiz, Exercices 6 disciplines & Méthodo"
            )
            act = ctx.record_action(
                ChatToolAction(
                    studio="learn",
                    action="open",
                    title=title[:240],
                    subtitle=subtitle,
                    cta_label="Ouvrir Studio Cours",
                    resource_id=target.id if target else None,
                    tab=target_tab,
                    query=args.query.strip() or None,
                    auto_open=args.auto_open,
                )
            )
            return {
                "opened": True,
                "theme_id": target.id if target else None,
                "tab": target_tab,
                "ui_action": act,
            }

        # Défaut : list_courses
        filtered_themes = [
            t
            for t in themes
            if not q
            or q in t.title.lower()
            or (t.subject_id in subj_by_id and q in subj_by_id[t.subject_id].name.lower())
        ][: args.limit]

        total_due = int(
            db.scalar(
                select(func.count(FbFlashcard.id)).where(
                    FbFlashcard.user_id == ctx.user_id,
                    FbFlashcard.deleted_at.is_(None),
                    FbFlashcard.due_at <= now_dt,
                )
            )
            or 0
        )
        stem_count = int(
            db.scalar(
                select(func.count(FbStemExerciseSession.id)).where(
                    FbStemExerciseSession.user_id == ctx.user_id,
                )
            )
            or 0
        )
        oscours_count = int(
            db.scalar(
                select(func.count(FbOscoursSession.id)).where(
                    FbOscoursSession.user_id == ctx.user_id,
                )
            )
            or 0
        )

        items = []
        for t in filtered_themes:
            subj = subj_by_id.get(t.subject_id)
            m_cards = (
                len(t.methodo_cards_json.get("cards") or [])
                if isinstance(t.methodo_cards_json, dict)
                else 0
            )
            items.append(
                {
                    "theme_id": t.id,
                    "title": t.title,
                    "subject": subj.name if subj else "",
                    "course_mode": t.course_mode,
                    "methodo_cards_count": m_cards,
                }
            )

        act = ctx.record_action(
            ChatToolAction(
                studio="learn",
                action="open",
                title="Studio Cours (Flashback)",
                subtitle=f"{len(subjects)} matière(s) · {len(themes)} chapitre(s) · {total_due} flashcard(s) due(s)",
                cta_label="Ouvrir Studio Cours",
                resource_id=items[0]["theme_id"] if items else None,
                tab=args.tab,
                auto_open=False,
            )
        )
        return {
            "subjects_count": len(subjects),
            "themes_count": len(themes),
            "total_due_flashcards": total_due,
            "stem_exercises_count": stem_count,
            "oscours_sessions_count": oscours_count,
            "courses": items,
            "ui_action": act,
        }


# ---------------------------------------------------------------------------
# 2. Studio Langues — `studio_language`
# ---------------------------------------------------------------------------


class StudioLanguageInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    operation: Literal["list_profiles", "list_voices", "open_studio"] = Field(
        default="list_profiles",
        description=(
            "`list_profiles` consulte vos langues apprises, niveau CECR, XP, série et cartes SM-2 dues ; "
            "`list_voices` liste les 30 voix IA Gemini TTS disponibles ; "
            "`open_studio` ouvre /studio/language sur le bon onglet (dont le Mode Prononciation)."
        ),
    )
    language: str = Field(default="", max_length=40, description="Code ou nom de langue (ex. 'en', 'es', 'anglais', 'japonais').")
    tab: Literal[
        "conversation",
        "pronunciation",
        "vocabulary",
        "lessons",
        "courses",
        "review",
        "quiz",
    ] = Field(
        default="pronunciation",
        description="Onglet à ouvrir dans Studio Langues.",
    )
    auto_open: bool = True


async def exec_studio_language(args: StudioLanguageInput, ctx: StudioToolContext) -> dict[str, Any]:
    from .chat_studio_tools import ChatToolAction

    if args.operation == "list_voices":
        return {
            "count": len(GOOGLE_TTS_VOICES),
            "voices": GOOGLE_TTS_VOICES[:30],
        }

    now_dt = _utc_now()
    with ctx.sessions() as db:
        profiles = list(
            db.scalars(
                select(LanguageProfile)
                .where(LanguageProfile.user_id == ctx.user_id)
                .order_by(LanguageProfile.updated_at.desc())
            )
        )
        items = []
        for p in profiles:
            due_cards = int(
                db.scalar(
                    select(func.count(LanguageCard.id)).where(
                        LanguageCard.user_id == ctx.user_id,
                        LanguageCard.profile_id == p.id,
                        LanguageCard.next_review_at <= now_dt,
                    )
                )
                or 0
            )
            lessons_count = int(
                db.scalar(
                    select(func.count(LanguageLesson.id)).where(
                        LanguageLesson.user_id == ctx.user_id,
                        LanguageLesson.profile_id == p.id,
                    )
                )
                or 0
            )
            items.append(
                {
                    "id": p.id,
                    "language": p.language,
                    "variant": p.variant,
                    "level": p.level,
                    "xp_total": p.xp_total,
                    "xp_today": p.xp_today,
                    "daily_goal_xp": p.daily_goal_xp,
                    "streak_days": p.streak_days,
                    "due_cards_count": due_cards,
                    "lessons_count": lessons_count,
                }
            )

    tab_labels = {
        "pronunciation": "Mode Prononciation (Mots libres & Phrases IA + Voix TTS)",
        "conversation": "Conversation vocale temps réel",
        "vocabulary": "Vocabulaire illustré",
        "lessons": "Leçons interactives",
        "courses": "Cours structurés",
        "review": "Révisions espacées SM-2",
        "quiz": "Quiz rapide",
    }
    act = ctx.record_action(
        ChatToolAction(
            studio="language",
            action="open",
            title=f"Studio Langues · {tab_labels.get(args.tab, args.tab)}",
            subtitle=f"{len(items)} profil(s) actif(s)",
            cta_label="Ouvrir Studio Langues",
            tab=args.tab,
            query=args.language.strip() or None,
            auto_open=args.auto_open if args.operation == "open_studio" else False,
        )
    )
    if args.operation == "open_studio":
        return {"opened": True, "tab": args.tab, "profiles_count": len(items), "ui_action": act}
    return {"count": len(items), "profiles": items, "ui_action": act}


# ---------------------------------------------------------------------------
# 3. Studio Code — `studio_code`
# ---------------------------------------------------------------------------


class StudioCodeInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    operation: Literal["list_profiles", "open_studio"] = Field(
        default="list_profiles",
        description="`list_profiles` liste vos parcours de code (langage, niveau, XP, exercices, cartes SM-2) ; `open_studio` ouvre /studio/code.",
    )
    tech: str = Field(default="", max_length=60, description="Langage ou techno ciblée (ex. 'python', 'typescript', 'rust').")
    auto_open: bool = True


async def exec_studio_code(args: StudioCodeInput, ctx: StudioToolContext) -> dict[str, Any]:
    from .chat_studio_tools import ChatToolAction

    with ctx.sessions() as db:
        profiles = list(
            db.scalars(
                select(CodeProfile)
                .where(CodeProfile.user_id == ctx.user_id)
                .order_by(CodeProfile.updated_at.desc())
            )
        )
        items = []
        for p in profiles:
            ex_count = int(
                db.scalar(
                    select(func.count(CodeExercise.id)).where(
                        CodeExercise.user_id == ctx.user_id,
                        CodeExercise.profile_id == p.id,
                    )
                )
                or 0
            )
            cards_count = int(
                db.scalar(
                    select(func.count(CodeCard.id)).where(
                        CodeCard.user_id == ctx.user_id,
                        CodeCard.profile_id == p.id,
                    )
                )
                or 0
            )
            items.append(
                {
                    "id": p.id,
                    "tech_id": p.tech_id,
                    "tech_label": p.tech_label,
                    "level": p.level,
                    "xp_total": p.xp_total,
                    "streak_days": p.streak_days,
                    "exercises_count": ex_count,
                    "cards_count": cards_count,
                }
            )

    act = ctx.record_action(
        ChatToolAction(
            studio="code",
            action="open",
            title=f"Studio Code{f' · {args.tech.strip()}' if args.tech.strip() else ''}",
            subtitle=f"{len(items)} parcours actif(s) · Exercices, coach IA & cartes SM-2",
            cta_label="Ouvrir Studio Code",
            query=args.tech.strip() or None,
            auto_open=args.auto_open if args.operation == "open_studio" else False,
        )
    )
    if args.operation == "open_studio":
        return {"opened": True, "profiles_count": len(items), "ui_action": act}
    return {"count": len(items), "profiles": items, "ui_action": act}


# ---------------------------------------------------------------------------
# 4. Arène de Réflexion — `studio_arena`
# ---------------------------------------------------------------------------


class StudioArenaInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    operation: Literal["list_debates", "read_verdict", "open_studio"] = Field(
        default="list_debates",
        description=(
            "`list_debates` liste vos débats récents de l'Arène de Réflexion ; "
            "`read_verdict` lit la synthèse/verdict d'un débat existant ; "
            "`open_studio` ouvre /studio/arena (optionnellement sur un débat précis ou avec un sujet)."
        ),
    )
    debate_id: str | None = Field(default=None, max_length=64, description="Identifiant d'un débat existant (`ArenaDebate.id`).")
    query: str = Field(default="", max_length=240, description="Mot-clé de recherche ou sujet du débat.")
    limit: int = Field(default=10, ge=1, le=25)
    auto_open: bool = True


async def exec_studio_arena(args: StudioArenaInput, ctx: StudioToolContext) -> dict[str, Any]:
    from .chat_studio_tools import ChatToolAction

    q = args.query.strip().lower()
    with ctx.sessions() as db:
        debates = list(
            db.scalars(
                select(ArenaDebate)
                .where(ArenaDebate.user_id == ctx.user_id)
                .order_by(ArenaDebate.updated_at.desc())
                .limit(args.limit)
            )
        )

        if args.operation == "read_verdict":
            target: ArenaDebate | None = None
            if args.debate_id:
                target = db.scalar(
                    select(ArenaDebate).where(
                        ArenaDebate.id == args.debate_id,
                        ArenaDebate.user_id == ctx.user_id,
                    )
                )
            elif q:
                target = next(
                    (d for d in debates if q in (d.title or "").lower() or q in (d.topic or "").lower()),
                    None,
                )
            elif debates:
                target = debates[0]

            if target is None:
                return {"error": "Débat introuvable dans votre Arène de Réflexion."}

            verdicts = list(
                db.scalars(
                    select(ArenaVerdict)
                    .where(ArenaVerdict.debate_id == target.id, ArenaVerdict.user_id == ctx.user_id)
                    .order_by(ArenaVerdict.verdict_index.desc())
                    .limit(3)
                )
            )
            latest_verdict = verdicts[0].content if verdicts else target.verdict_content
            act = ctx.record_action(
                ChatToolAction(
                    studio="arena",
                    action="open",
                    title=f"Arène · {target.title or 'Débat'}",
                    subtitle=f"Statut : {target.status} · {len(verdicts)} verdict(s)",
                    cta_label="Ouvrir dans l'Arène",
                    resource_id=target.id,
                    auto_open=False,
                )
            )
            return {
                "debate_id": target.id,
                "title": target.title,
                "topic": target.topic,
                "status": target.status,
                "current_round": target.current_round,
                "verdict": (latest_verdict or "")[:5000],
                "ui_action": act,
            }

        if args.operation == "open_studio":
            act = ctx.record_action(
                ChatToolAction(
                    studio="arena",
                    action="open",
                    title="Arène de Réflexion",
                    subtitle=args.query.strip()[:140] or "Débats multi-modèles, multi-verdicts & mode focus",
                    cta_label="Ouvrir l'Arène",
                    resource_id=args.debate_id,
                    prompt=args.query.strip() or None,
                    auto_open=args.auto_open,
                )
            )
            return {"opened": True, "debate_id": args.debate_id, "ui_action": act}

        filtered = [
            d
            for d in debates
            if not q or q in (d.title or "").lower() or q in (d.topic or "").lower()
        ]
        items = [
            {
                "id": d.id,
                "title": d.title,
                "topic": (d.topic or "")[:200],
                "status": d.status,
                "current_round": d.current_round,
                "has_verdict": bool((d.verdict_content or "").strip()),
            }
            for d in filtered
        ]
        act = ctx.record_action(
            ChatToolAction(
                studio="arena",
                action="open",
                title="Arène de Réflexion",
                subtitle=f"{len(items)} débat(s) enregistré(s)",
                cta_label="Ouvrir l'Arène",
                resource_id=items[0]["id"] if items else None,
                auto_open=False,
            )
        )
        return {"count": len(items), "debates": items, "ui_action": act}
