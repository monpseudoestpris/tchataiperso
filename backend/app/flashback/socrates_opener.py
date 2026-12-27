"""Amorce structurée et progression en 4 temps pour le mode « Socrate · Le Déclic »."""

from __future__ import annotations

from collections.abc import Sequence
import json
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.flashback.ai import (
    AiProviderError,
    AiTaskKind,
    DifficultyTier,
    GenerationRequest,
    ModelRouter,
    SubjectDomainHint,
    VertexGenAiAdapter,
)
from app.flashback.ai.clair_adapter import strip_thinking_tags
from app.flashback.ai.json_utils import parse_llm_json_object
from app.flashback.config import AppSettings
from app.flashback.context_bundle import compile_theme_context_bundle
from app.flashback.models import CourseMode, utc_now
from app.flashback.models_learning import ChatMessage, ChatSession, FailedQuestionEntry
from app.flashback.workshop_text_hygiene import strip_llm_reasoning_leaks
from app.offline_mode import assert_online_provider

SOCRATES_MAX_TURNS = 4
SOCRATES_FALLBACK_NO_IDEA = "Franchement, aucune idée 🤷"

_SOCRATES_STAGE_LABELS: dict[int, str] = {
    1: "L'énigme",
    2: "Le déclic",
    3: "L'indice",
    4: "Pont vers le cours",
}

_NO_IDEA_HINTS = ("aucune idée", "aucune idee", "je ne sais pas", "j'en sais rien", "pas d'idée", "pas d'idee")


def build_socrates_level_label(difficulty_level: int | None) -> str:
    """Convertit la réglette 1..10 en libellé pédagogique lisible pour {{niveau}}."""
    if difficulty_level is None:
        return "intermédiaire (niveau 5/10)"
    lvl = max(1, min(10, int(difficulty_level)))
    if lvl <= 3:
        return f"découverte / grand débutant (niveau {lvl}/10)"
    if lvl <= 7:
        return f"intermédiaire / lycée (niveau {lvl}/10)"
    return f"approfondi / exigeant (niveau {lvl}/10)"


def compute_socrates_progress(messages: Sequence[ChatMessage]) -> dict[str, Any]:
    """Calcule l'avancement déterministe de l'arc Socrate en 4 temps."""
    user_turns = sum(1 for m in messages if m.role == "user")
    assistant_turns = sum(1 for m in messages if m.role == "assistant")
    # Tour 1 = amorce de Socrate (0 réponse élève) ; Tour 2 = après 1re réponse ; Tour 3 = après 2e ; Tour 4 = après 3e
    current_turn = min(SOCRATES_MAX_TURNS, user_turns + 1)
    bridge_ready = user_turns >= (SOCRATES_MAX_TURNS - 1) and assistant_turns >= SOCRATES_MAX_TURNS
    return {
        "current_turn": current_turn,
        "max_turns": SOCRATES_MAX_TURNS,
        "stage_label": _SOCRATES_STAGE_LABELS.get(current_turn, "Pont vers le cours"),
        "bridge_ready": bridge_ready,
    }


def build_socrates_turn_directive(current_turn: int) -> str:
    """Renvoie la consigne d'étape précise injectée dans le prompt système selon le tour courant."""
    turn = max(1, min(SOCRATES_MAX_TURNS, int(current_turn)))
    if turn == 2:
        return (
            "ÉTAPE EN COURS — TOUR 2 / 4 (DÉDRAMATISATION + CHOC DOUX) :\n"
            "- Réagis avec chaleur à l'intuition de l'élève sans jamais dire « Faux » ou « Mauvaise réponse ».\n"
            "- Si l'élève se trompe ou dit qu'il ne sait pas, normalise (« C'est le piège dans lequel tombent 9 personnes sur 10 ») "
            "puis révèle le fait surprenant ou un contre-exemple simple.\n"
            "- Termine par UNE seule micro-question pour le mettre sur la piste (4 à 5 phrases max, zéro jargon technique)."
        )
    if turn == 3:
        return (
            "ÉTAPE EN COURS — TOUR 3 / 4 (MINI-INDICE GUIDÉ) :\n"
            "- Valide ce qui avance dans sa réponse, donne un mini-indice très concret.\n"
            "- Pose UNE seule micro-question qui l'amène à formuler le mécanisme central par lui-même "
            "(4 à 5 phrases max, toujours sans jargon académique lourd)."
        )
    return (
        "ÉTAPE EN COURS — TOUR 4 / 4 (LE DÉCLIC & PONT VERS LE COURS) :\n"
        "- Valide chaleureusement son déclic en 2 phrases simples.\n"
        "- Introduis ENFIN le vrai nom officiel du concept tel qu'il apparaît dans le cours (avec 1 à 2 ancres [CODE] vérifiées).\n"
        "- Invite-le clairement à passer à la lecture du cours ou à continuer avec Le Professeur. Ne relance PAS une nouvelle énigme."
    )


def sanitize_quick_replies(raw_replies: Any) -> list[str]:
    """Normalise 3 à 4 boutons de réponse rapide en garantissant l'option décomplexée en dernier."""
    cleaned: list[str] = []
    seen: set[str] = set()
    no_idea_item: str | None = None

    if isinstance(raw_replies, list):
        for entry in raw_replies:
            txt = strip_llm_reasoning_leaks(strip_thinking_tags(str(entry or ""))).strip()
            txt = " ".join(txt.split())
            if not txt:
                continue
            txt = txt[:110].rstrip(" .")
            key = txt.casefold()
            if key in seen:
                continue
            seen.add(key)
            if any(hint in key for hint in _NO_IDEA_HINTS):
                no_idea_item = txt
            else:
                cleaned.append(txt)

    # Garder au maximum 3 pistes intuitives + 1 option « aucune idée » = 4 pilules max
    picks = cleaned[:3]
    if len(picks) < 2:
        defaults = [
            "Ça vient de l'environnement immédiat",
            "C'est une transformation interne cachée",
            "C'est un effet contre-intuitif d'équilibre",
        ]
        for fallback in defaults:
            if fallback.casefold() not in seen and len(picks) < 3:
                picks.append(fallback)
                seen.add(fallback.casefold())

    picks.append(no_idea_item or SOCRATES_FALLBACK_NO_IDEA)
    return picks


def _build_opener_prompt(*, theme_title: str, level_label: str, context_excerpt: str, native_language: str) -> str:
    return (
        f"Tu es « Socrate », un professeur malicieux, chaleureux et pédagogue chargé d'introduire un cours réputé difficile : "
        f"{theme_title} (niveau : {level_label}).\n"
        f"Langue : {native_language}.\n\n"
        "MISSION DU TOUR 1 (ACCROCHE) :\n"
        "- Crée UNE énigme concrète, courte (3 à 4 lignes maximum) et contre-intuitive liée au sujet du cours, "
        "qui cache un piège intuitif classique.\n"
        "- INTERDICTION ABSOLUE d'utiliser le jargon technique du chapitre dans ce premier message.\n"
        "- Termine par une seule question simple à laquelle on peut répondre à l'instinct.\n"
        "- Propose aussi exactement 4 boutons de réponse rapide (`quick_replies`) très courts (max 65 caractères chacun) :\n"
        "  • 3 pistes intuitives plausibles (dont 1 piège classique où tombent 9 personnes sur 10 et 1 piste qui mène au vrai mécanisme),\n"
        f"  • en 4e position exactement : \"{SOCRATES_FALLBACK_NO_IDEA}\".\n\n"
        "Réponds UNIQUEMENT avec un objet JSON strict de la forme :\n"
        '{"message": "...", "quick_replies": ["...", "...", "...", "Franchement, aucune idée 🤷"]}\n\n'
        f"Contenu interne du cours de référence (ne cite aucun jargon ni aucun code [CODE]) :\n{context_excerpt}"
    )


def _build_demo_opener(
    *,
    persona: str,
    theme_title: str,
    has_course: bool,
) -> tuple[str, list[str]]:
    if not has_course:
        return (
            f"Bienvenue sur « {theme_title} » ! "
            "Ajoute d'abord un cours (PDF, note ou audio) dans ce thème pour que je puisse lancer une discussion ancrée sur ton contenu.",
            [],
        )
    if persona == "professor":
        return (
            f"Je connais l'intégralité de ton cours sur **{theme_title}**. "
            "Par quoi veux-tu qu'on commence ensemble ?",
            [
                "Résume-moi l'essentiel du chapitre en 5 points",
                "Explique-moi la notion la plus importante simplement",
                "Donne-moi un exemple concret d'application",
                "Quels sont les pièges classiques en contrôle ?",
            ],
        )
    if persona == "feynman":
        return (
            f"Salut ! Je joue ton élève débutant aujourd'hui. Je viens d'ouvrir le chapitre sur **{theme_title}** "
            "et honnêtement, je ne vois pas trop de quoi ça parle… Tu peux m'expliquer l'idée principale avec tes mots très simples, sans jargon ?",
            [
                "En gros, ce chapitre sert à…",
                "Donne-moi juste un mot-clé du cours pour démarrer",
                "Choisis une notion précise et je te l'explique",
            ],
        )
    if persona == "coach":
        return (
            f"Mode **Coach** activé sur **{theme_title}** ! "
            "On attaque direct par un petit échauffement rapide : cite la règle ou l'idée centrale du cours en 1 à 2 phrases, puis on passe à un mini-exercice ciblé.",
            [
                "Donne-moi tout de suite un mini-exercice facile",
                "Teste-moi sur mes points faibles récents",
                "Donne-moi un indice pour me rafraîchir la mémoire",
            ],
        )
    msg = (
        f"Avant d'ouvrir ton cours sur **{theme_title}**, faisons un petit pari à l'instinct.\n\n"
        "Imagine deux situations du quotidien qui semblent obéir au bon sens… et pourtant, "
        "9 personnes sur 10 se font piéger par ce qui se passe réellement en coulisses.\n\n"
        "À ton avis, qu'est-ce qui déclenche vraiment le phénomène au cœur de ce chapitre ?"
    )
    replies = [
        "L'élément le plus visible fait tout le travail",
        "Un ingrédient invisible autour joue le rôle clé",
        "Tout reste parfaitement stable sans échange",
        SOCRATES_FALLBACK_NO_IDEA,
    ]
    return msg, replies


def _build_persona_opener_prompt(
    *,
    persona: str,
    theme_title: str,
    level_label: str,
    context_excerpt: str,
    native_language: str,
    recent_mistake: str = "",
) -> str:
    if persona == "socrates":
        return _build_opener_prompt(
            theme_title=theme_title,
            level_label=level_label,
            context_excerpt=context_excerpt,
            native_language=native_language,
        )
    if persona == "professor":
        return (
            f"Tu es « Le Professeur », chaleureux, clair et structuré, sur le cours « {theme_title} » (niveau : {level_label}, langue : {native_language}).\n"
            "MISSION D'OUVERTURE (sans attendre « bonjour ») :\n"
            "- Rédige un message d'accueil ultra-court (2 à 3 phrases max) qui résume en 1 ligne l'enjeu du chapitre et propose d'attaquer tout de suite.\n"
            "- Propose 4 boutons `quick_replies` courts (max 65 car.) adaptés à CE cours précis (ex. résumer un point précis du cours, expliquer un concept clé nommé, voir un exemple, éviter un piège).\n"
            'Réponds UNIQUEMENT en JSON strict : {"message": "...", "quick_replies": ["...", "...", "...", "..."]}\n\n'
            f"Contenu interne du cours :\n{context_excerpt}"
        )
    if persona == "feynman":
        return (
            f"Tu es « Feynman », un élève curieux et taquin qui découvre le cours « {theme_title} » (langue : {native_language}).\n"
            "MISSION D'OUVERTURE (sans attendre « bonjour ») :\n"
            "- Ouvre directement en jouant l'élève naïf (3 phrases max) : nomme UNE notion concrète centrale du cours et demande à l'utilisateur de te l'expliquer simplement, sans jargon.\n"
            "- Propose 3 boutons `quick_replies` courts (max 65 car.) pour aider l'utilisateur à se lancer sans blocage.\n"
            'Réponds UNIQUEMENT en JSON strict : {"message": "...", "quick_replies": ["...", "...", "..."]}\n\n'
            f"Contenu interne du cours :\n{context_excerpt}"
        )
    mistake_line = (
        f"Lacune récente de l'élève à cibler en priorité : {recent_mistake[:200]}\n"
        if recent_mistake
        else ""
    )
    return (
        f"Tu es « Le Coach », exigeant et encourageant, sur le cours « {theme_title} » (niveau : {level_label}, langue : {native_language}).\n"
        f"{mistake_line}"
        "MISSION D'OUVERTURE (sans attendre « bonjour ») :\n"
        "- Lance immédiatement un tout premier mini-défi / micro-exercice très court (3 à 4 lignes max) tiré du cours pour échauffer l'élève.\n"
        "- Propose 3 boutons `quick_replies` courts (max 65 car.) : par ex. demander un indice, passer à un niveau plus facile, ou cibler une autre notion.\n"
        'Réponds UNIQUEMENT en JSON strict : {"message": "...", "quick_replies": ["...", "...", "..."]}\n\n'
        f"Contenu interne du cours :\n{context_excerpt}"
    )


def _sanitize_generic_quick_replies(raw_replies: Any, *, persona: str) -> list[str]:
    if persona == "socrates":
        return sanitize_quick_replies(raw_replies)
    out: list[str] = []
    seen: set[str] = set()
    if isinstance(raw_replies, list):
        for entry in raw_replies:
            txt = strip_llm_reasoning_leaks(strip_thinking_tags(str(entry or ""))).strip()
            txt = " ".join(txt.split())[:110].rstrip(" .")
            if txt and txt.casefold() not in seen:
                seen.add(txt.casefold())
                out.append(txt)
            if len(out) >= 4:
                break
    return out


def serialize_chat_message(m: ChatMessage) -> dict[str, Any]:
    raw_qr = m.quick_replies_json if isinstance(m.quick_replies_json, list) else []
    return {
        "id": m.id,
        "role": m.role,
        "content_markdown": m.content_markdown,
        "verified_anchors": m.verified_anchors_json,
        "quick_replies": [str(x) for x in raw_qr if str(x).strip()],
        "is_absent_from_course": m.is_absent_from_course,
        "includes_off_course_supplement": m.includes_off_course_supplement,
        "model_id": m.model_id,
        "created_at": m.created_at.isoformat(),
    }


def generate_socrates_opener(
    db: Session,
    *,
    session_id: str,
    user_id: str,
    settings: AppSettings,
    vertex: VertexGenAiAdapter,
    difficulty_level: int | None = None,
) -> dict[str, Any]:
    """Génère de façon idempotente le premier message d'ouverture + quick_replies pour n'importe lequel des 4 personas."""
    chat_sess = db.execute(
        select(ChatSession).where(
            ChatSession.id == session_id,
            ChatSession.user_id == user_id,
            ChatSession.deleted_at.is_(None),
        )
    ).scalar_one_or_none()
    if chat_sess is None:
        raise LookupError("Discussion introuvable.")
    persona = chat_sess.persona

    existing_msgs = (
        db.execute(
            select(ChatMessage)
            .where(ChatMessage.session_id == session_id, ChatMessage.user_id == user_id)
            .order_by(ChatMessage.created_at.asc())
        )
        .scalars()
        .all()
    )
    if existing_msgs:
        first_assistant = next((m for m in existing_msgs if m.role == "assistant"), existing_msgs[0])
        return {
            "created": False,
            "message": serialize_chat_message(first_assistant),
            "socrates_progress": compute_socrates_progress(existing_msgs) if persona == "socrates" else None,
        }

    bundle = compile_theme_context_bundle(
        db,
        user_id=user_id,
        theme_id=chat_sess.theme_id,
        settings=settings,
        focus_query="",
    )
    has_course = bool(bundle.anchors_by_code)

    if not has_course or settings.demo_mode:
        opener_text, quick_replies = _build_demo_opener(
            persona=persona,
            theme_title=bundle.theme_title,
            has_course=has_course,
        )
        model_id = f"demo/{persona}-opener" if settings.demo_mode else "local/empty-theme"
    else:
        assert_online_provider(settings, feature="L'amorce automatique du chat")
        level_label = build_socrates_level_label(difficulty_level)
        excerpt = (bundle.context_markdown or "")[:4_000]
        recent_mistake = ""
        if persona == "coach":
            mistake_row = db.execute(
                select(FailedQuestionEntry)
                .where(
                    FailedQuestionEntry.user_id == user_id,
                    FailedQuestionEntry.theme_id == chat_sess.theme_id,
                    FailedQuestionEntry.mastered.is_(False),
                )
                .limit(1)
            ).scalar_one_or_none()
            if mistake_row is not None:
                recent_mistake = mistake_row.question_stem
        prompt = _build_persona_opener_prompt(
            persona=persona,
            theme_title=bundle.theme_title,
            level_label=level_label,
            context_excerpt=excerpt,
            native_language=bundle.native_language or "fr",
            recent_mistake=recent_mistake,
        )
        domain_hint = (
            SubjectDomainHint.LANGUAGE
            if bundle.course_mode == CourseMode.LANGUAGE.value
            else (SubjectDomainHint.STEM if "$$" in bundle.context_markdown else SubjectDomainHint.GENERAL)
        )
        router = ModelRouter(settings)
        route = router.route(
            task=AiTaskKind.IMPORT_TEASER,
            context_tokens=bundle.total_tokens,
            domain=domain_hint,
            course_mode=CourseMode(bundle.course_mode),
            difficulty=DifficultyTier.EASY,
        )
        gen = vertex.generate_text(
            GenerationRequest(
                prompt=prompt,
                response_mime_type="application/json",
            ),
            route,
        )
        raw_text = strip_llm_reasoning_leaks(strip_thinking_tags(gen.text or ""))
        parsed = parse_llm_json_object(raw_text) if raw_text else None
        if isinstance(parsed, dict) and str(parsed.get("message") or "").strip():
            opener_text = strip_llm_reasoning_leaks(strip_thinking_tags(str(parsed.get("message")))).strip()
            quick_replies = _sanitize_generic_quick_replies(parsed.get("quick_replies"), persona=persona)
        else:
            fallback_msg, fallback_qr = _build_demo_opener(
                persona=persona, theme_title=bundle.theme_title, has_course=True
            )
            opener_text = raw_text.strip() or fallback_msg
            quick_replies = _sanitize_generic_quick_replies(fallback_qr, persona=persona)
        model_id = route.model_id

    assistant_msg = ChatMessage(
        session_id=session_id,
        user_id=user_id,
        role="assistant",
        content_markdown=opener_text,
        verified_anchors_json=[],
        quick_replies_json=quick_replies,
        is_absent_from_course=not has_course,
        includes_off_course_supplement=False,
        model_id=model_id,
    )
    db.add(assistant_msg)
    chat_sess.updated_at = utc_now()
    db.commit()
    db.refresh(assistant_msg)

    return {
        "created": True,
        "message": serialize_chat_message(assistant_msg),
        "socrates_progress": compute_socrates_progress([assistant_msg]) if persona == "socrates" else None,
    }


__all__ = [
    "SOCRATES_FALLBACK_NO_IDEA",
    "SOCRATES_MAX_TURNS",
    "build_socrates_level_label",
    "build_socrates_turn_directive",
    "compute_socrates_progress",
    "generate_socrates_opener",
    "sanitize_quick_replies",
    "serialize_chat_message",
]
