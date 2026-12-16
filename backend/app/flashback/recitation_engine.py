"""Moteur du Mode Réciter 10×10 (Difficulté 1–10 × Sévérité 1–10, portée Thème entier ou Cours spécifique, pont FSRS v5)."""

from __future__ import annotations

import re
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
from app.flashback.ai.json_utils import parse_llm_json_object
from app.flashback.config import AppSettings
from app.flashback.context_bundle import compile_theme_context_bundle
from app.flashback.course_digest import resolve_effective_course_markdown
from app.flashback.models import (
    Course,
    CourseDocument,
    CourseMode,
    CourseThemeLink,
    Theme,
    new_uuid_str,
    utc_now,
)
from app.flashback.models_learning import Flashcard, RecitationSession
from app.flashback.pedagogical_prompts import TRIPLE_VERIFICATION_GRADING_RULE
from app.scientific_diagrams_prompt import SCIENTIFIC_DIAGRAMS_COMPACT_PROMPT
from app.flashback.workshop_text_hygiene import (
    clean_self_contained_text,
    derive_specific_topic_from_statement,
    is_generic_section_heading,
    strip_figure_descriptions_from_markdown,
    strip_section_numbering,
    truncate_at_sentence_boundary,
)
from app.flashback.workshops_engine import _serialize_flashcard

RECITE_DIFFICULTY_LEVELS: list[dict[str, Any]] = [
    {
        "level": 1,
        "label": "Je démarre sur ce cours",
        "short": "Démarrage",
        "prompt": "Niveau 1/10 (Démarrage complet) : pose des questions très simples sur UNE seule idée de base à la fois (mots-clés essentiels, définition ultra-simple en 1 phrase). Aucun piège.",
    },
    {
        "level": 2,
        "label": "Découverte guidée",
        "short": "Découverte",
        "prompt": "Niveau 2/10 (Découverte guidée) : demande les grandes idées et le vocabulaire de base du cours avec des questions directes et courtes.",
    },
    {
        "level": 3,
        "label": "Premiers repères",
        "short": "Repères",
        "prompt": "Niveau 3/10 (Premiers repères) : demande les définitions fondamentales et un exemple simple tiré directement du cours.",
    },
    {
        "level": 4,
        "label": "Bases solides",
        "short": "Bases",
        "prompt": "Niveau 4/10 (Bases solides) : demande les règles principales, formules de base et liens simples entre deux notions du cours.",
    },
    {
        "level": 5,
        "label": "Niveau intermédiaire",
        "short": "Intermédiaire",
        "prompt": "Niveau 5/10 (Intermédiaire) : demande les propriétés complètes, formules exactes et explications « pourquoi / comment ».",
    },
    {
        "level": 6,
        "label": "Maîtrise du chapitre",
        "short": "Maîtrise",
        "prompt": "Niveau 6/10 (Maîtrise du chapitre) : demande des restitutions structurées sur une sous-partie entière et introduis les pièges classiques du cours.",
    },
    {
        "level": 7,
        "label": "Prêt pour le contrôle",
        "short": "Contrôle / DS",
        "prompt": "Niveau 7/10 (Contrôle / DS) : pose des questions croisées reliant plusieurs parties du cours, avec conditions d'application et contre-exemples.",
    },
    {
        "level": 8,
        "label": "Niveau avancé",
        "short": "Avancé",
        "prompt": "Niveau 8/10 (Avancé) : exige des démonstrations, des enchaînements logiques rigoureux, les cas particuliers et les subtilités du cours.",
    },
    {
        "level": 9,
        "label": "Niveau expert",
        "short": "Expert",
        "prompt": "Niveau 9/10 (Expert) : pose des questions de synthèse poussée, pièges fins, distinctions subtiles et justifications rigoureuses sans aucun guidage.",
    },
    {
        "level": 10,
        "label": "Je suis déjà un pro",
        "short": "Pro",
        "prompt": "Niveau 10/10 (Pro) : récitation intégrale de très haute exigence — démonstrations complètes, formules et conditions exactes, distinctions subtiles, pièges d'examen et contre-exemples pointus.",
    },
]

RECITE_STRICTNESS_LEVELS: list[dict[str, Any]] = [
    {
        "level": 1,
        "label": "Très cool · réexplique tout",
        "short": "Très cool",
        "prompt": "Sévérité 1/10 (Très cool & bienveillant) : sois super encourageant. Valide (verdict='ok') dès que l'idée générale est comprise même avec des mots maladroits. Si c'est faux ou vide, réexplique clairement et simplement avec une analogie, puis invite gentiment à redire l'essentiel.",
    },
    {
        "level": 2,
        "label": "Cool & pédagogue",
        "short": "Cool",
        "prompt": "Sévérité 2/10 (Cool & pédagogue) : tolère les formulations approximatives si le sens est bon. En cas d'erreur, réexplique calmement le point clé puis demande de le reformuler une fois pour ancrer.",
    },
    {
        "level": 3,
        "label": "Bienveillant",
        "short": "Bienveillant",
        "prompt": "Sévérité 3/10 (Bienveillant) : félicite les efforts, réexplique clairement ce qui manque et fais répéter la phrase clé si une idée importante a été oubliée.",
    },
    {
        "level": 4,
        "label": "Pédagogue attentif",
        "short": "Attentif",
        "prompt": "Sévérité 4/10 (Pédagogue attentif) : chaleureux mais vérifie que les 2-3 mots-clés importants sont présents. Explique brièvement les oublis puis fais répéter proprement.",
    },
    {
        "level": 5,
        "label": "Prof équilibré",
        "short": "Équilibré",
        "prompt": "Sévérité 5/10 (Prof équilibré) : attends une réponse claire, juste et structurée. Si c'est imprécis ou incomplet, explique l'erreur et demande de répéter la notion correctement avant de valider.",
    },
    {
        "level": 6,
        "label": "Sérieux",
        "short": "Sérieux",
        "prompt": "Sévérité 6/10 (Sérieux) : exige les bons termes du cours et les étapes logiques clés. Ne valide pas une réponse trop vague ; fais répéter jusqu'à ce que ce soit propre.",
    },
    {
        "level": 7,
        "label": "Exigeant",
        "short": "Exigeant",
        "prompt": "Sévérité 7/10 (Exigeant) : relève chaque imprécision de vocabulaire, d'ordre, de signe ou de condition. Donne un bref rappel ciblé et fais répéter encore jusqu'à une récitation rigoureuse.",
    },
    {
        "level": 8,
        "label": "Très exigeant",
        "short": "Très exigeant",
        "prompt": "Sévérité 8/10 (Très exigeant) : faible tolérance aux approximations. Exige la définition ou formule précise et les conditions. Ne mâche pas le travail : pointe l'erreur et fais recommencer.",
    },
    {
        "level": 9,
        "label": "Sévère",
        "short": "Sévère",
        "prompt": "Sévérité 9/10 (Sévère) : presque aucune concession. Vérifie chaque notation, signe, date, terme technique et condition d'application. Si un détail cloche, refuse (verdict='partial' ou 'miss') et exige une nouvelle récitation complète.",
    },
    {
        "level": 10,
        "label": "Impitoyable (Pro)",
        "short": "Impitoyable",
        "prompt": "Sévérité 10/10 (Impitoyable — Mode Pro) : ZÉRO tolérance ! Tu es un examinateur redoutable. Sanctionne la moindre imprécision, faute de notation, oubli de condition, flou logique ou mot approximatif. Ne réexplique pas le cours : pointe sèchement et précisément ce qui ne va pas, et oblige l'élève à répéter encore et encore jusqu'à une récitation 100 % irréprochable.",
    },
]

_STOPWORDS_FR = frozenset(
    {
        "dans",
        "avec",
        "pour",
        "sans",
        "sous",
        "vers",
        "chez",
        "entre",
        "cette",
        "cet",
        "ces",
        "mais",
        "donc",
        "alors",
        "plus",
        "moins",
        "tres",
        "très",
        "tout",
        "tous",
        "toute",
        "toutes",
        "comme",
        "ainsi",
        "etre",
        "être",
        "avoir",
        "fait",
        "sont",
        "peut",
        "doit",
        "elle",
        "elles",
        "nous",
        "vous",
        "leur",
        "leurs",
        "meme",
        "même",
        "dont",
        "quand",
        "cours",
        "notion",
    }
)
_WORD_TOKEN_RE = re.compile(r"[a-zA-ZÀ-ÿ0-9]{4,}", re.UNICODE)
_SEMANTIC_HEADER_RE = re.compile(
    r"^(D[EÉ]FINITION|PROPRI[EÉ]T[EÉ]|TH[EÉ]OR[EÈ]ME|COROLLAIRE|LEMME|M[EÉ]THODE|FORMULE|PRINCIPE|LOI)\b[\s:—-]*(.*)$",
    re.IGNORECASE,
)


def clamp_recite_level(value: int, default: int = 3) -> int:
    try:
        parsed = int(value)
    except (TypeError, ValueError):
        return default
    return max(1, min(10, parsed))


def get_difficulty_spec(level: int) -> dict[str, Any]:
    return RECITE_DIFFICULTY_LEVELS[clamp_recite_level(level) - 1]


def get_strictness_spec(level: int) -> dict[str, Any]:
    return RECITE_STRICTNESS_LEVELS[clamp_recite_level(level) - 1]


def _difficulty_tier_for_10(level: int) -> DifficultyTier:
    if level <= 3:
        return DifficultyTier.EASY
    if level <= 7:
        return DifficultyTier.MEDIUM
    return DifficultyTier.HARD


def _is_offline_demo_vertex(settings: AppSettings, vertex: Any) -> bool:
    if not settings.demo_mode:
        return False
    if vertex is None:
        return True
    return isinstance(vertex, VertexGenAiAdapter) and getattr(vertex, "_sdk_client", None) is None


def _default_stats() -> dict[str, Any]:
    return {
        "turns_count": 0,
        "ok_count": 0,
        "partial_count": 0,
        "miss_count": 0,
        "last_verdict": None,
        "current_topic": "",
        "validated_topics": [],
    }


def _normalize_stats(raw_stats: Any) -> dict[str, Any]:
    base = _default_stats()
    if not isinstance(raw_stats, dict):
        return base
    return {
        "turns_count": int(raw_stats.get("turns_count") or 0),
        "ok_count": int(raw_stats.get("ok_count") or 0),
        "partial_count": int(raw_stats.get("partial_count") or 0),
        "miss_count": int(raw_stats.get("miss_count") or 0),
        "last_verdict": raw_stats.get("last_verdict"),
        "current_topic": str(raw_stats.get("current_topic") or ""),
        "validated_topics": [
            str(x).strip()
            for x in (raw_stats.get("validated_topics") or [])
            if str(x).strip()
        ],
    }


def serialize_recitation_session(
    session: RecitationSession,
    *,
    include_messages: bool = True,
) -> dict[str, Any]:
    stats = _normalize_stats(session.stats_json)
    payload: dict[str, Any] = {
        "id": session.id,
        "theme_id": session.theme_id,
        "course_id": session.course_id,
        "difficulty_level": session.difficulty_level,
        "strictness_level": session.strictness_level,
        "stats": {
            "turns_count": stats["turns_count"],
            "ok_count": stats["ok_count"],
            "partial_count": stats["partial_count"],
            "miss_count": stats["miss_count"],
            "last_verdict": stats["last_verdict"],
            "current_topic": stats["current_topic"],
            "validated_topics": stats["validated_topics"],
        },
        "model_id": session.model_id,
        "created_at": session.created_at.isoformat(),
        "updated_at": session.updated_at.isoformat(),
    }
    if include_messages:
        payload["messages"] = list(session.messages_json or [])
    return payload


def _resolve_recitation_scope(
    db: Session,
    *,
    settings: AppSettings,
    user_id: str,
    theme_id: str,
    course_id: str | None,
) -> tuple[Theme, Course | None, str, str, str | None]:
    """Résout le périmètre (Thème entier ou Cours spécifique) avec contrôle strict BOLA."""
    theme = db.execute(
        select(Theme).where(
            Theme.id == theme_id,
            Theme.user_id == user_id,
            Theme.deleted_at.is_(None),
        )
    ).scalar_one_or_none()
    if theme is None:
        raise ValueError("Thème introuvable ou non autorisé.")

    if course_id is not None:
        course = db.execute(
            select(Course).where(
                Course.id == course_id,
                Course.user_id == user_id,
                Course.deleted_at.is_(None),
            )
        ).scalar_one_or_none()
        if course is None:
            raise ValueError("Cours introuvable ou non autorisé.")

        is_attached = course.theme_id == theme_id
        if not is_attached:
            link = db.execute(
                select(CourseThemeLink).where(
                    CourseThemeLink.course_id == course_id,
                    CourseThemeLink.theme_id == theme_id,
                    CourseThemeLink.user_id == user_id,
                )
            ).scalar_one_or_none()
            is_attached = link is not None
        if not is_attached:
            raise ValueError("Ce cours n'est pas rattaché au thème sélectionné.")

        eff_md, _ = resolve_effective_course_markdown(course)
        if not eff_md.strip():
            docs = (
                db.execute(
                    select(CourseDocument)
                    .where(
                        CourseDocument.course_id == course.id,
                        CourseDocument.user_id == user_id,
                    )
                    .order_by(CourseDocument.position.asc(), CourseDocument.created_at.asc())
                )
                .scalars()
                .all()
            )
            eff_md = "\n\n".join(d.markdown_content for d in docs if d.markdown_content.strip())
        if not eff_md.strip():
            eff_md = course.title
        scope_title = f"{theme.title} — {course.title}"
        return theme, course, scope_title, eff_md, None

    bundle = compile_theme_context_bundle(
        db,
        user_id=user_id,
        theme_id=theme_id,
        settings=settings,
    )
    return theme, None, theme.title, bundle.context_markdown, bundle.cached_content_name


def _extract_recitation_concepts(scope_title: str, raw_markdown: str) -> list[tuple[str, str]]:
    """Extrait des couples (notion explicite, énoncé autonome assaini) sans aucun marqueur RAG."""
    purged = strip_figure_descriptions_from_markdown(raw_markdown or "")
    lines = [ln.strip() for ln in purged.splitlines() if ln.strip()]
    concepts: list[tuple[str, str]] = []
    current_heading = ""
    buffer: list[str] = []

    def _flush() -> None:
        nonlocal current_heading, buffer
        if not buffer:
            return
        statement = truncate_at_sentence_boundary(" ".join(buffer), max_chars=360)
        buffer = []
        statement = clean_self_contained_text(statement)
        if len(statement) < 20:
            return
        label = strip_section_numbering(clean_self_contained_text(current_heading))
        if not label or is_generic_section_heading(label):
            label = derive_specific_topic_from_statement(statement)
        concepts.append((label[:110], statement))
        current_heading = ""

    for ln in lines:
        if ln.startswith(("<course ", "</course>", "Mode :", "- [")):
            continue
        if ln.startswith("#"):
            _flush()
            raw_h = strip_section_numbering(re.sub(r"^#+\s*", "", ln).strip())
            low_h = raw_h.lower()
            if (
                raw_h
                and not low_h.startswith(
                    ("dossier intégral", "registre des ancres", "page ", "section ", "plan complet")
                )
                and not is_generic_section_heading(raw_h)
            ):
                current_heading = raw_h
            continue

        sem_m = _SEMANTIC_HEADER_RE.match(ln)
        if sem_m:
            _flush()
            kind = sem_m.group(1).capitalize()
            tail = clean_self_contained_text(sem_m.group(2).strip())
            if tail and len(tail) <= 85:
                current_heading = f"{kind} — {tail}"
            else:
                current_heading = kind
                if tail:
                    buffer.append(tail)
            continue

        cleaned_ln = clean_self_contained_text(ln.lstrip("-*> ").strip())
        if cleaned_ln:
            buffer.append(cleaned_ln)
            if len(" ".join(buffer)) >= 220:
                _flush()

    _flush()

    if not concepts:
        clean_title = clean_self_contained_text(scope_title) or "Notions essentielles"
        concepts.append(
            (
                clean_title[:110],
                f"Principes fondamentaux, définitions exactes et applications directes de « {clean_title} ».",
            )
        )
    return concepts[:24]


def _build_self_contained_question(
    *,
    scope_title: str,
    topic_title: str,
    difficulty_level: int,
    open_style: bool,
) -> str:
    clean_scope = clean_self_contained_text(scope_title)
    clean_topic = clean_self_contained_text(topic_title)
    if open_style:
        return (
            f"Dans le cadre de « {clean_scope} », restitue de façon structurée tout ce qu'il faut "
            f"retenir sur « {clean_topic} » (définition, conditions et exemple)."
        )
    if difficulty_level <= 3:
        return (
            f"En « {clean_scope} », quelle est la définition essentielle et l'idée clé de "
            f"« {clean_topic} » ?"
        )
    if difficulty_level <= 7:
        return (
            f"En « {clean_scope} », énonce avec précision « {clean_topic} », ses conditions "
            "d'application et un exemple concret."
        )
    return (
        f"En « {clean_scope} », démontre ou formalise rigoureusement « {clean_topic} » en précisant "
        "toutes les hypothèses exactes et les cas limites."
    )


def _build_gap_flashcard(
    *,
    scope_title: str,
    topic_title: str,
    statement: str,
) -> dict[str, str]:
    clean_scope = clean_self_contained_text(scope_title)
    clean_topic = clean_self_contained_text(topic_title)
    clean_back = clean_self_contained_text(statement)
    front = f"En « {clean_scope} », définir et expliquer avec précision : **{clean_topic}**."
    return {"front": front, "back": clean_back}


def _extract_keywords(text: str) -> set[str]:
    return {
        tok.casefold()
        for tok in _WORD_TOKEN_RE.findall(text)
        if tok.casefold() not in _STOPWORDS_FR
    }


def _split_missing_points(statement: str, topic_title: str) -> list[str]:
    clauses = [
        clean_self_contained_text(part.strip())
        for part in re.split(r"[.;:]\s+", statement)
        if len(part.strip()) >= 12
    ]
    if len(clauses) >= 2:
        return [c[:200] for c in clauses[:3]]
    return [
        f"Énoncer la définition exacte de « {clean_self_contained_text(topic_title)} »",
        f"Préciser le point clé : {statement[:180]}",
    ]


def _offline_demo_recitation_turn(
    *,
    scope_title: str,
    course_markdown: str,
    action: str,
    user_answer: str,
    difficulty_level: int,
    strictness_level: int,
    stats: dict[str, Any],
    messages: list[dict[str, Any]],
) -> dict[str, Any]:
    concepts = _extract_recitation_concepts(scope_title, course_markdown)
    validated = set(stats["validated_topics"])
    current_topic = stats["current_topic"]

    active_pair: tuple[str, str] | None = None
    if current_topic:
        active_pair = next((p for p in concepts if p[0] == current_topic), None)
    if active_pair is None:
        unseen = [p for p in concepts if p[0] not in validated]
        active_pair = unseen[0] if unseen else concepts[0]

    topic_title, statement = active_pair
    open_style = ((stats["turns_count"] + len(validated)) % 3) == 2

    if action == "start":
        first_q = _build_self_contained_question(
            scope_title=scope_title,
            topic_title=topic_title,
            difficulty_level=difficulty_level,
            open_style=open_style,
        )
        reply = (
            f"Séance de récitation lancée sur **{clean_self_contained_text(scope_title)}** "
            f"(Difficulté {difficulty_level}/10 · Exigence {strictness_level}/10).\n\n"
            f"**Première question :** {first_q}"
        )
        return {
            "verdict": None,
            "score_0_100": None,
            "teacher_reply": reply,
            "missing_points": [],
            "suggested_flashcard": None,
            "next_question": first_q,
            "current_topic": topic_title,
            "validated_topic": "",
        }

    if action == "hint":
        hints_given = sum(1 for m in messages if m.get("action") == "hint")
        keywords = sorted(_extract_keywords(f"{topic_title} {statement}"))[:4]
        kw_hint = ", ".join(f"« {k} »" for k in keywords) if keywords else f"« {topic_title} »"
        if hints_given == 0:
            hint_body = (
                f"**Indice 1 (Repères clés)** sur « {topic_title} » : mobilise les termes "
                f"structurants ({kw_hint}) dans ta formulation."
            )
        else:
            lead = truncate_at_sentence_boundary(statement, max_chars=95)
            hint_body = (
                f"**Indice 2 (Amorçage guidé)** sur « {topic_title} » : pars de l'idée « {lead} » "
                "et complète avec la condition ou la conséquence exacte."
            )
        re_ask = _build_self_contained_question(
            scope_title=scope_title,
            topic_title=topic_title,
            difficulty_level=difficulty_level,
            open_style=False,
        )
        return {
            "verdict": None,
            "score_0_100": None,
            "teacher_reply": f"{hint_body}\n\nÀ toi de réciter : {re_ask}",
            "missing_points": _split_missing_points(statement, topic_title)[:2],
            "suggested_flashcard": _build_gap_flashcard(
                scope_title=scope_title,
                topic_title=topic_title,
                statement=statement,
            ),
            "next_question": re_ask,
            "current_topic": topic_title,
            "validated_topic": "",
        }

    if action == "skip":
        other_pairs = [p for p in concepts if p[0] not in validated and p[0] != topic_title]
        next_topic, _ = other_pairs[0] if other_pairs else concepts[0]
        next_q = _build_self_contained_question(
            scope_title=scope_title,
            topic_title=next_topic,
            difficulty_level=difficulty_level,
            open_style=open_style,
        )
        reply = (
            f"Pas de souci, ancrons d'abord l'essentiel sur **« {topic_title} »** : {statement}\n\n"
            f"**Question suivante :** {next_q}"
        )
        return {
            "verdict": "miss",
            "score_0_100": 0,
            "teacher_reply": reply,
            "missing_points": _split_missing_points(statement, topic_title),
            "suggested_flashcard": _build_gap_flashcard(
                scope_title=scope_title,
                topic_title=topic_title,
                statement=statement,
            ),
            "next_question": next_q,
            "current_topic": next_topic,
            "validated_topic": "",
        }

    # action == "answer"
    clean_ans = user_answer.strip()
    words = clean_ans.split()
    word_count = len(words)
    concept_kw = _extract_keywords(f"{topic_title} {statement}")
    ans_kw = _extract_keywords(clean_ans)
    overlap_count = len(concept_kw & ans_kw)
    kw_ratio = overlap_count / max(1, min(len(concept_kw), 5))
    min_words_ok = 4 + strictness_level * 2

    low_ans = clean_ans.casefold()
    gives_up = any(
        phrase in low_ans
        for phrase in ("je ne sais pas", "aucune idée", "aucune idee", "oublié", "oublie")
    )

    if not gives_up and word_count >= min_words_ok and (kw_ratio >= 0.25 or word_count >= min_words_ok + 6):
        score = min(98, max(78, int(round(75 + 20 * min(1.0, kw_ratio) + min(5, word_count // 6)))))
        other_pairs = [p for p in concepts if p[0] not in (validated | {topic_title})]
        next_topic, _ = other_pairs[0] if other_pairs else concepts[0]
        next_q = _build_self_contained_question(
            scope_title=scope_title,
            topic_title=next_topic,
            difficulty_level=difficulty_level,
            open_style=open_style,
        )
        reply = (
            f"**Excellent !** Ta restitution de **« {topic_title} »** est juste, claire et conforme "
            f"au niveau d'exigence {strictness_level}/10.\n\n"
            f"**Question suivante :** {next_q}"
        )
        return {
            "verdict": "ok",
            "score_0_100": score,
            "teacher_reply": reply,
            "missing_points": [],
            "suggested_flashcard": None,
            "next_question": next_q,
            "current_topic": next_topic,
            "validated_topic": topic_title,
        }

    missing = _split_missing_points(statement, topic_title)
    gap_card = _build_gap_flashcard(
        scope_title=scope_title,
        topic_title=topic_title,
        statement=statement,
    )

    if gives_up or word_count < 3 or (overlap_count == 0 and word_count < max(4, min_words_ok // 2)):
        score = max(5, min(35, word_count * 6))
        re_ask = _build_self_contained_question(
            scope_title=scope_title,
            topic_title=topic_title,
            difficulty_level=difficulty_level,
            open_style=False,
        )
        explanation_block = (
            f"Repère essentiel à retenir : {statement}"
            if strictness_level <= 4
            else f"Points attendus non restitués : {'; '.join(missing)}."
        )
        reply = (
            f"**Lacune détectée sur « {topic_title} »** — ta réponse ne couvre pas encore le cœur "
            f"de la notion.\n{explanation_block}\n\n"
            f"Reformule maintenant avec tes propres mots : {re_ask}"
        )
        return {
            "verdict": "miss",
            "score_0_100": score,
            "teacher_reply": reply,
            "missing_points": missing,
            "suggested_flashcard": gap_card,
            "next_question": re_ask,
            "current_topic": topic_title,
            "validated_topic": "",
        }

    score = max(42, min(74, int(round(42 + 20 * min(1.0, kw_ratio) + min(12, word_count)))))
    follow_q = (
        f"En « {clean_self_contained_text(scope_title)} », complète ta réponse sur "
        f"« {clean_self_contained_text(topic_title)} » en précisant : {missing[0]}."
    )
    reply = (
        f"**Partiellement juste sur « {topic_title} »** — la piste est bonne mais il manque de la "
        f"précision pour valider au niveau d'exigence {strictness_level}/10.\n"
        f"À compléter : {'; '.join(missing)}.\n\n"
        f"{follow_q}"
    )
    return {
        "verdict": "partial",
        "score_0_100": score,
        "teacher_reply": reply,
        "missing_points": missing,
        "suggested_flashcard": gap_card,
        "next_question": follow_q,
        "current_topic": topic_title,
        "validated_topic": "",
    }


def _sanitize_llm_recitation_payload(
    raw_obj: dict[str, Any],
    *,
    action: str,
    scope_title: str,
    fallback_topic: str,
) -> dict[str, Any]:
    raw_verdict = str(raw_obj.get("verdict") or "").strip().lower()
    if action in ("start", "hint"):
        verdict: str | None = None
    elif action == "skip":
        verdict = "miss"
    else:
        if raw_verdict in ("ok", "partial", "miss"):
            verdict = raw_verdict
        elif raw_verdict == "repeat":
            verdict = "partial"
        else:
            verdict = "partial"

    score_0_100: int | None
    if verdict is None:
        score_0_100 = None
    else:
        raw_score = raw_obj.get("score_0_100", raw_obj.get("score_pct"))
        if isinstance(raw_score, (int, float)) and not isinstance(raw_score, bool):
            score_0_100 = max(0, min(100, int(round(float(raw_score)))))
        elif isinstance(raw_score, str) and raw_score.strip():
            try:
                score_0_100 = max(0, min(100, int(round(float(raw_score.strip())))))
            except ValueError:
                score_0_100 = 85 if verdict == "ok" else (55 if verdict == "partial" else 20)
        else:
            score_0_100 = 85 if verdict == "ok" else (55 if verdict == "partial" else 20)

    teacher_reply = clean_self_contained_text(
        str(raw_obj.get("teacher_reply") or raw_obj.get("reply") or "").strip()
    )
    next_question = clean_self_contained_text(str(raw_obj.get("next_question") or "").strip())
    current_topic = clean_self_contained_text(
        str(raw_obj.get("current_topic") or fallback_topic or scope_title).strip()
    )[:120]
    if not next_question:
        next_question = _build_self_contained_question(
            scope_title=scope_title,
            topic_title=current_topic,
            difficulty_level=3,
            open_style=False,
        )
    if not teacher_reply:
        teacher_reply = next_question

    raw_missing = raw_obj.get("missing_points")
    missing_points = (
        [
            clean_self_contained_text(str(item))[:220]
            for item in raw_missing
            if clean_self_contained_text(str(item))
        ][:5]
        if isinstance(raw_missing, list)
        else []
    )

    suggested_flashcard: dict[str, str] | None = None
    raw_fc = raw_obj.get("suggested_flashcard")
    if isinstance(raw_fc, dict):
        fc_front = clean_self_contained_text(
            str(raw_fc.get("front") or raw_fc.get("front_markdown") or "")
        )
        fc_back = clean_self_contained_text(
            str(raw_fc.get("back") or raw_fc.get("back_markdown") or "")
        )
        if fc_front and fc_back:
            suggested_flashcard = {"front": fc_front, "back": fc_back}
    if suggested_flashcard is None and verdict in ("partial", "miss") and missing_points:
        suggested_flashcard = {
            "front": f"En « {clean_self_contained_text(scope_title)} », que faut-il retenir sur « {current_topic} » ?",
            "back": "\n".join(f"- {pt}" for pt in missing_points),
        }

    validated_topic = (
        clean_self_contained_text(str(raw_obj.get("validated_topic") or fallback_topic).strip())[
            :120
        ]
        if verdict == "ok"
        else ""
    )

    return {
        "verdict": verdict,
        "score_0_100": score_0_100,
        "teacher_reply": teacher_reply,
        "missing_points": missing_points,
        "suggested_flashcard": suggested_flashcard,
        "next_question": next_question,
        "current_topic": current_topic,
        "validated_topic": validated_topic,
    }


def execute_recitation_turn(
    db: Session,
    *,
    settings: AppSettings,
    vertex: VertexGenAiAdapter,
    user_id: str,
    theme_id: str,
    action: str,
    difficulty_level: int = 3,
    strictness_level: int = 3,
    session_id: str | None = None,
    course_id: str | None = None,
    user_answer: str = "",
) -> dict[str, Any]:
    """Crée ou poursuit une session FbRecitationSession et exécute un tour 10×10."""
    diff = clamp_recite_level(difficulty_level, default=3)
    strict = clamp_recite_level(strictness_level, default=3)
    clean_action = (action or "start").strip().lower()
    if clean_action not in ("start", "answer", "hint", "skip"):
        raise ValueError("Action de récitation invalide.")

    session: RecitationSession | None = None
    if session_id is not None:
        session = db.execute(
            select(RecitationSession).where(
                RecitationSession.id == session_id,
                RecitationSession.user_id == user_id,
                RecitationSession.theme_id == theme_id,
            )
        ).scalar_one_or_none()
        if session is None:
            raise ValueError("Session de récitation introuvable.")

    effective_course_id = (
        course_id
        if course_id is not None
        else (session.course_id if session is not None else None)
    )
    theme, _course, scope_title, context_markdown, cached_name = _resolve_recitation_scope(
        db,
        settings=settings,
        user_id=user_id,
        theme_id=theme_id,
        course_id=effective_course_id,
    )

    if session is None:
        session = RecitationSession(
            user_id=user_id,
            theme_id=theme_id,
            course_id=effective_course_id,
            difficulty_level=diff,
            strictness_level=strict,
            messages_json=[],
            stats_json=_default_stats(),
            model_id="",
        )
        db.add(session)
        db.flush()
    else:
        session.difficulty_level = diff
        session.strictness_level = strict
        if course_id is not None:
            session.course_id = course_id

    stats = _normalize_stats(session.stats_json)
    messages = list(session.messages_json or [])

    router = ModelRouter(settings)
    task_kind = (
        AiTaskKind.STEM_PROOFS_AND_GRADING
        if (clean_action == "answer" and strict >= 8)
        else AiTaskKind.PERSONA_CHAT
    )
    route = router.route(
        task=task_kind,
        domain=SubjectDomainHint.LANGUAGE
        if theme.course_mode == CourseMode.LANGUAGE.value
        else SubjectDomainHint.GENERAL,
        course_mode=CourseMode(theme.course_mode),
        difficulty=_difficulty_tier_for_10(diff),
        context_tokens=max(1, len(context_markdown) // 4),
    )

    if _is_offline_demo_vertex(settings, vertex):
        turn_result = _offline_demo_recitation_turn(
            scope_title=scope_title,
            course_markdown=context_markdown,
            action=clean_action,
            user_answer=user_answer,
            difficulty_level=diff,
            strictness_level=strict,
            stats=stats,
            messages=messages,
        )
        model_used = "demo"
    else:
        diff_spec = get_difficulty_spec(diff)
        strict_spec = get_strictness_spec(strict)
        history_lines = [
            f"{'Élève' if m.get('role') == 'user' else 'Professeur'} : {str(m.get('content') or '')[:900]}"
            for m in messages[-12:]
            if str(m.get("content") or "").strip()
        ]
        system_instruction = (
            "Tu es un professeur socratique exigeant qui fait RÉCITER son cours à un élève.\n"
            f"Périmètre : « {scope_title} » (Langue : {theme.native_language or 'fr'}).\n"
            f"DIFFICULTÉ ({diff}/10 — {diff_spec['label']}) : {diff_spec['prompt']}\n"
            f"SÉVÉRITÉ ({strict}/10 — {strict_spec['label']}) : {strict_spec['prompt']}\n"
            "RÈGLES PÉDAGOGIQUES STRICTES :\n"
            "- Chaque question (`next_question`) et chaque flashcard (`suggested_flashcard`) doit être 100 % AUTOSUFFISANTE "
            "(nomme explicitement le domaine et le concept, zéro référence implicite, zéro code d'ancre `[S01-P01]`).\n"
            "- Donne un feedback explicatif et actionnable dans `teacher_reply` (jamais un simple Vrai/Faux).\n"
            "- Sur `action='answer'`, `verdict` DOIT valoir `'ok'`, `'partial'` ou `'miss'` et `score_0_100` un entier 0..100.\n"
            "- Si `verdict` vaut `'partial'` ou `'miss'`, fournis `missing_points` et une `suggested_flashcard` `{front, back}` autonome.\n"
            f"{SCIENTIFIC_DIAGRAMS_COMPACT_PROMPT.replace(' ; Exercices interactifs : ```clair-exercise', '')}\n"
            f"{TRIPLE_VERIFICATION_GRADING_RULE}\n"
            "Réponds STRICTEMENT en JSON valide :\n"
            "{\n"
            '  "verdict": "ok" | "partial" | "miss" | null,\n'
            '  "score_0_100": 0..100 | null,\n'
            '  "current_topic": "Titre court de la notion",\n'
            '  "validated_topic": "Notion validée si ok sinon vide",\n'
            '  "teacher_reply": "Réponse complète du professeur en Markdown/LaTeX",\n'
            '  "missing_points": ["point précis 1"],\n'
            '  "suggested_flashcard": {"front": "Question autonome", "back": "Réponse autonome"} | null,\n'
            '  "next_question": "Prochaine question 100 % autonome"\n'
            "}"
        )
        prompt = (
            f"Action demandée : {clean_action}\n"
            f"Notion en cours : {stats['current_topic'] or '(à choisir)'}\n"
            f"Notions déjà validées : {', '.join(stats['validated_topics']) or '(aucune)'}\n"
            f"Réponse de l'élève : {user_answer.strip() or '(aucune)'}\n\n"
            "Historique récent :\n"
            + ("\n".join(history_lines) or "(début de session)")
            + "\n\nContenu de référence :\n"
            + strip_figure_descriptions_from_markdown(context_markdown)[:36_000]
        )
        gen = vertex.generate_text(
            GenerationRequest(
                prompt=prompt,
                system_instruction=system_instruction,
                cached_content_name=cached_name,
                response_mime_type="application/json",
                timeout_seconds=settings.llm_timeout_seconds,
            ),
            route,
        )
        parsed = parse_llm_json_object(gen.text)
        if not parsed:
            raise AiProviderError(
                "Réponse JSON illisible du moteur de récitation.",
                provider="vertex_ai",
                operation="execute_recitation_turn",
            )
        turn_result = _sanitize_llm_recitation_payload(
            parsed,
            action=clean_action,
            scope_title=scope_title,
            fallback_topic=stats["current_topic"],
        )
        model_used = gen.model_id or route.model_id

    now_iso = utc_now().isoformat()
    if clean_action == "answer" or (clean_action in ("hint", "skip") and user_answer.strip()):
        messages.append(
            {
                "id": new_uuid_str(),
                "role": "user",
                "action": clean_action,
                "content": user_answer.strip(),
                "difficulty_level": diff,
                "strictness_level": strict,
                "created_at": now_iso,
            }
        )

    verdict = turn_result["verdict"]
    messages.append(
        {
            "id": new_uuid_str(),
            "role": "assistant",
            "action": clean_action,
            "content": turn_result["teacher_reply"],
            "verdict": verdict,
            "score_0_100": turn_result["score_0_100"],
            "missing_points": turn_result["missing_points"],
            "suggested_flashcard": turn_result["suggested_flashcard"],
            "next_question": turn_result["next_question"],
            "current_topic": turn_result["current_topic"],
            "difficulty_level": diff,
            "strictness_level": strict,
            "created_at": now_iso,
        }
    )

    if verdict in ("ok", "partial", "miss"):
        stats["turns_count"] += 1
        if verdict == "ok":
            stats["ok_count"] += 1
        elif verdict == "partial":
            stats["partial_count"] += 1
        else:
            stats["miss_count"] += 1
        stats["last_verdict"] = verdict

    val_topic = turn_result.get("validated_topic") or ""
    if val_topic and val_topic not in stats["validated_topics"]:
        stats["validated_topics"] = [*stats["validated_topics"], val_topic]
    stats["current_topic"] = turn_result["current_topic"]

    session.messages_json = messages
    session.stats_json = stats
    session.model_id = model_used
    session.updated_at = utc_now()
    db.flush()

    return {
        "session_id": session.id,
        "theme_id": session.theme_id,
        "course_id": session.course_id,
        "action": clean_action,
        "difficulty_level": session.difficulty_level,
        "strictness_level": session.strictness_level,
        "verdict": verdict,
        "score_0_100": turn_result["score_0_100"],
        "teacher_reply": turn_result["teacher_reply"],
        "missing_points": turn_result["missing_points"],
        "suggested_flashcard": turn_result["suggested_flashcard"],
        "next_question": turn_result["next_question"],
        "current_topic": turn_result["current_topic"],
        "stats": stats,
        "model_used": model_used,
        "session": serialize_recitation_session(session, include_messages=True),
    }


def list_recitation_sessions(
    db: Session,
    *,
    user_id: str,
    theme_id: str,
    course_id: str | None = None,
    limit: int = 40,
) -> list[dict[str, Any]]:
    """Liste les sessions FbRecitationSession d'un thème de la plus récente à la plus ancienne."""
    theme = db.execute(
        select(Theme).where(
            Theme.id == theme_id,
            Theme.user_id == user_id,
            Theme.deleted_at.is_(None),
        )
    ).scalar_one_or_none()
    if theme is None:
        raise ValueError("Thème introuvable ou non autorisé.")

    stmt = select(RecitationSession).where(
        RecitationSession.user_id == user_id,
        RecitationSession.theme_id == theme_id,
    )
    if course_id is not None:
        stmt = stmt.where(RecitationSession.course_id == course_id)

    rows = (
        db.execute(
            stmt.order_by(
                RecitationSession.updated_at.desc(),
                RecitationSession.created_at.desc(),
            ).limit(max(1, min(100, limit)))
        )
        .scalars()
        .all()
    )
    return [serialize_recitation_session(row, include_messages=False) for row in rows]


def get_recitation_session(
    db: Session,
    *,
    user_id: str,
    session_id: str,
) -> RecitationSession | None:
    return db.execute(
        select(RecitationSession).where(
            RecitationSession.id == session_id,
            RecitationSession.user_id == user_id,
        )
    ).scalar_one_or_none()


def create_flashcard_from_recitation_session(
    db: Session,
    *,
    user_id: str,
    session_id: str,
    front_markdown: str | None = None,
    back_markdown: str | None = None,
) -> dict[str, Any]:
    """Crée une FbFlashcard FSRS v5 dans le thème (et cours éventuel) de la session de récitation."""
    session = get_recitation_session(db, user_id=user_id, session_id=session_id)
    if session is None:
        raise ValueError("Session de récitation introuvable.")

    theme = db.execute(
        select(Theme).where(Theme.id == session.theme_id, Theme.user_id == user_id)
    ).scalar_one_or_none()
    if theme is None:
        raise ValueError("Thème introuvable.")

    front_clean = clean_self_contained_text(front_markdown or "")
    back_clean = clean_self_contained_text(back_markdown or "")

    if not front_clean or not back_clean:
        for msg in reversed(list(session.messages_json or [])):
            if not isinstance(msg, dict) or msg.get("role") != "assistant":
                continue
            suggested = msg.get("suggested_flashcard")
            if isinstance(suggested, dict):
                cand_f = clean_self_contained_text(str(suggested.get("front") or ""))
                cand_b = clean_self_contained_text(str(suggested.get("back") or ""))
                if cand_f and cand_b:
                    front_clean = front_clean or cand_f
                    back_clean = back_clean or cand_b
                    break
            missing = msg.get("missing_points")
            topic = clean_self_contained_text(str(msg.get("current_topic") or theme.title))
            if isinstance(missing, list) and missing:
                front_clean = (
                    front_clean
                    or f"En « {clean_self_contained_text(theme.title)} », préciser les points essentiels de « {topic} »."
                )
                back_clean = back_clean or "\n".join(
                    f"- {clean_self_contained_text(str(pt))}"
                    for pt in missing
                    if clean_self_contained_text(str(pt))
                )
                if front_clean and back_clean:
                    break

    if not front_clean or not back_clean:
        raise ValueError(
            "Aucun contenu de flashcard fourni ni aucune lacune récente détectée dans cette session."
        )

    card_kind = "bilingual" if theme.course_mode == CourseMode.LANGUAGE.value else "standard"
    tier = _difficulty_tier_for_10(session.difficulty_level).value

    fc = Flashcard(
        user_id=user_id,
        theme_id=session.theme_id,
        course_id=session.course_id,
        card_kind=card_kind,
        difficulty_tier=tier,
        front_markdown=front_clean,
        back_markdown=back_clean,
        difficulty=6.5,
    )
    db.add(fc)
    db.flush()
    return _serialize_flashcard(fc)


def delete_recitation_session(
    db: Session,
    *,
    user_id: str,
    session_id: str,
) -> bool:
    session = get_recitation_session(db, user_id=user_id, session_id=session_id)
    if session is None:
        return False
    db.delete(session)
    db.flush()
    return True
