"""Moteur pédagogique du Mode Réciter (Prof qui fait réciter, répéter et juge sur 10 niveaux)."""

from __future__ import annotations

import logging
import re
from typing import Any

from .courses_router_ai import call_course_llm, extract_json_object

_logger = logging.getLogger("uvicorn.error")

RECITE_PERSONA_ID = "reciter"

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
        "prompt": "Sévérité 9/10 (Sévère) : presque aucune concession. Vérifie chaque notation, signe, date, terme technique et condition d'application. Si un détail cloche, refuse (verdict='repeat') et exige une nouvelle récitation complète.",
    },
    {
        "level": 10,
        "label": "Impitoyable (Pro)",
        "short": "Impitoyable",
        "prompt": "Sévérité 10/10 (Impitoyable — Mode Pro) : ZÉRO tolérance ! Tu es un examinateur redoutable. Sanctionne la moindre imprécision, faute de notation, oubli de condition, flou logique ou mot approximatif. Ne réexplique pas le cours : pointe sèchement et précisément ce qui ne va pas, et oblige l'élève à répéter encore et encore jusqu'à une récitation 100 % irréprochable.",
    },
]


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


def _extract_course_topics(course_title: str, course_markdown: str) -> list[str]:
    headings = [
        re.sub(r"^[#*\-\s]+", "", h).strip()[:90]
        for h in re.findall(r"(?m)^#{1,3}\s+(.+)$", course_markdown or "")
    ]
    cleaned = [h for h in headings if len(h) >= 3]
    if cleaned:
        return cleaned[:12]
    return [course_title.strip()[:90] or "Notions essentielles du cours"]


def _recommended_question_style(history: list[dict[str, Any]], validated_topics: list[str]) -> str:
    """Alterne naturellement : majorité de questions précises + 1 question large/ouverte toutes les 3 questions."""
    asked_count = sum(
        1
        for m in history
        if m.get("role") == "assistant" and m.get("verdict") in {"prompt", "ok"}
    )
    cycle_pos = (asked_count + len(validated_topics)) % 3
    return "open" if cycle_pos == 2 else "precise"


def _fallback_recite_turn(
    *,
    course_title: str,
    course_markdown: str,
    difficulty_level: int,
    strictness_level: int,
    action: str,
    user_message: str,
    validated_topics: list[str],
    current_topic: str,
    next_style: str = "precise",
) -> dict[str, Any]:
    topics = _extract_course_topics(course_title, course_markdown)
    remaining = [t for t in topics if t not in validated_topics]
    topic = current_topic or (remaining[0] if remaining else topics[0])

    if action == "start":
        prompt_q = (
            f"**Première notion — {topic}** : que sais-tu sur ce point ? Raconte-moi tout ce que tu as retenu."
            if next_style == "open"
            else f"**Première notion — {topic}** : donne-moi la définition précise et le point clé essentiel à retenir."
        )
        return {
            "reply": (
                f"C'est parti pour la récitation sur **{course_title}** "
                f"(Difficulté {difficulty_level}/10 · Exigence {strictness_level}/10).\n\n"
                f"{prompt_q}"
            ),
            "verdict": "prompt",
            "score_pct": None,
            "current_topic": topic,
            "validated_topic": "",
            "missing_points": [],
            "question_style": next_style,
            "model_used": "local-fallback",
            "routing_reason": "Mode démo/hors-ligne récitation",
        }

    if action == "hint":
        return {
            "reply": (
                f"**Indice sur « {topic} »** : pense à la définition principale, aux conditions d'application "
                "et à un exemple concret vu dans le cours. Essaie de réciter maintenant !"
            ),
            "verdict": "repeat",
            "score_pct": None,
            "current_topic": topic,
            "validated_topic": "",
            "missing_points": ["Définition principale", "Exemple concret"],
            "question_style": "precise",
            "model_used": "local-fallback",
            "routing_reason": "Mode démo/hors-ligne récitation",
        }

    if action == "skip":
        next_remaining = [t for t in topics if t not in validated_topics and t != topic]
        next_topic = next_remaining[0] if next_remaining else topics[0]
        next_q = (
            f"**Notion suivante — {next_topic}** : que sais-tu sur cette partie du cours ?"
            if next_style == "open"
            else f"**Notion suivante — {next_topic}** : explique-moi précisément ce point."
        )
        return {
            "reply": (
                f"D'accord, on passe **« {topic} »** pour le moment (pense à la relire dans le cahier).\n\n"
                f"{next_q}"
            ),
            "verdict": "prompt",
            "score_pct": None,
            "current_topic": next_topic,
            "validated_topic": "",
            "missing_points": [],
            "question_style": next_style,
            "model_used": "local-fallback",
            "routing_reason": "Mode démo/hors-ligne récitation",
        }

    # action == "answer"
    words = len((user_message or "").split())
    min_words = 4 + strictness_level * 2
    if words >= min_words:
        next_remaining = [t for t in topics if t not in validated_topics and t != topic]
        next_topic = next_remaining[0] if next_remaining else topic
        if next_remaining:
            next_line = (
                f"\n\n**Question ouverte — {next_topic}** : que sais-tu sur ce sujet ? Dis-moi tout ce qui te revient."
                if next_style == "open"
                else f"\n\n**Notion suivante — {next_topic}** : donne-moi la règle précise et un exemple."
            )
        else:
            next_line = "\n\nBravo, tu as fait le tour des notions principales ! Veux-tu approfondir un point précis ?"
        return {
            "reply": f"**Validé !** Ta récitation sur **« {topic} »** est claire et suffisante pour le niveau {strictness_level}/10.{next_line}",
            "verdict": "ok",
            "score_pct": max(75, min(98, 70 + words)),
            "current_topic": next_topic,
            "validated_topic": topic,
            "missing_points": [],
            "question_style": next_style,
            "model_used": "local-fallback",
            "routing_reason": "Mode démo/hors-ligne récitation",
        }

    tone = (
        "C'est un bon début ! Reprends tranquillement en détaillant la définition exacte et un exemple."
        if strictness_level <= 4
        else "Trop court et imprécis pour ce niveau d'exigence. Recommence en donnant la définition rigoureuse et toutes les conditions."
    )
    return {
        "reply": f"**À répéter** sur **« {topic} »** — {tone}\n\nRécite-moi cette notion encore une fois plus complètement.",
        "verdict": "repeat",
        "score_pct": max(20, min(65, words * 4)),
        "current_topic": topic,
        "validated_topic": "",
        "missing_points": ["Développer la définition exacte", "Préciser les conditions ou un exemple"],
        "question_style": "precise",
        "model_used": "local-fallback",
        "routing_reason": "Mode démo/hors-ligne récitation",
    }


async def run_recitation_turn(
    settings: Any,
    *,
    course_title: str,
    course_markdown: str,
    theme: str,
    history: list[dict[str, Any]],
    user_message: str,
    difficulty_level: int = 3,
    strictness_level: int = 3,
    action: str = "answer",
    validated_topics: list[str] | None = None,
    current_topic: str = "",
    override_model: str = "",
) -> dict[str, Any]:
    """Exécute un tour de récitation structuré (question, jugement, répétition ou validation)."""
    diff = clamp_recite_level(difficulty_level, default=3)
    strict = clamp_recite_level(strictness_level, default=3)
    diff_spec = get_difficulty_spec(diff)
    strict_spec = get_strictness_spec(strict)
    clean_action = (action or "answer").strip().lower()
    if clean_action not in {"start", "answer", "hint", "skip"}:
        clean_action = "answer"
    validated = [str(t).strip() for t in (validated_topics or []) if str(t).strip()]
    recommended_style = _recommended_question_style(history, validated)

    system_prompt = (
        "Tu es un professeur qui fait RÉCITER son cours à un élève (oral ou écrit). "
        "Ton rôle : interroger l'élève UNIQUEMENT sur le cours fourni en alternant des questions PRÉCISES "
        "(définition exacte, formule, piège, distinction, exemple ciblé) et, de temps en temps, des questions LARGES / OUVERTES "
        "(ex. « Que sais-tu sur ... ? », « Raconte-moi tout ce qu'il faut retenir sur ... »), "
        "écouter la réponse, juger si la notion est vraiment maîtrisée, faire RÉPÉTER encore et encore "
        "tant que ce n'est pas OK, et ne passer à la notion suivante QUE lorsque c'est validé.\n\n"
        f"RÉGLAGE 1 — DIFFICULTÉ DES QUESTIONS ({diff}/10 — {diff_spec['label']}) :\n"
        f"{diff_spec['prompt']}\n\n"
        f"RÉGLAGE 2 — FAÇON DE JUGER ({strict}/10 — {strict_spec['label']}) :\n"
        f"{strict_spec['prompt']}\n\n"
        "RÈGLES STRICTES :\n"
        "- Reste 100 % fidèle au cours fourni ci-dessous (ne jamais inventer hors-sujet).\n"
        "- Utilise LaTeX ($...$ ou $$...$$) dès qu'il y a des formules mathématiques/scientifiques, en doublant TOUJOURS les antislashs dans le JSON (ex. `\\\\neq`, `\\\\overrightarrow{AB}`, `\\\\frac{a}{b}`, `\\\\times`).\n"
        "- Alterne le style des nouvelles questions : environ 2/3 de questions précises (`question_style='precise'`) et 1/3 de questions vagues/ouvertes (`question_style='open'`, type « Que sais-tu sur [notion/thème] ? ») pour tester la restitution libre sans guidage.\n"
        "- Si verdict = 'repeat' : garde le MÊME `current_topic` et demande explicitement à l'élève de répéter / reformuler sa réponse pour corriger ce qui manque.\n"
        "- Si verdict = 'ok' : mets la notion réussie dans `validated_topic`, félicite selon ton niveau de sévérité, puis enchaîne dans `reply` avec la PROCHAINE notion du cours (non présente dans les notions déjà validées) en suivant le style de prochaine question recommandé, et mets cette nouvelle notion dans `current_topic`.\n"
        "- Si action = 'start' : mets `verdict = 'prompt'`, choisis la première notion pertinente (non encore validée) et pose une question claire et motivante.\n"
        "- Si action = 'hint' : mets `verdict = 'repeat'`, donne un indice adapté à la sévérité (généreux si 1-3, très court si 8-10) sans tout dévoiler, et demande de réciter.\n"
        "- Si action = 'skip' : mets `verdict = 'prompt'`, donne brièvement la bonne réponse sur la notion passée, puis pose une question sur une NOUVELLE notion du cours.\n"
        "- Réponds STRICTEMENT en JSON valide (aucun texte hors JSON) avec ce schéma exact :\n"
        "{\n"
        '  "verdict": "ok" | "repeat" | "prompt",\n'
        '  "score_pct": 0..100 ou null (null uniquement si verdict == "prompt"),\n'
        '  "current_topic": "Titre court (3-7 mots) de la notion actuellement demandée",\n'
        '  "validated_topic": "Titre court de la notion validée si verdict == ok, sinon chaîne vide",\n'
        '  "question_style": "precise" | "open",\n'
        '  "missing_points": ["point manquant ou imprécis 1", ...],\n'
        '  "reply": "Ta réponse complète de professeur en Markdown/LaTeX"\n'
        "}\n\n"
        f"=== COURS DE RÉFÉRENCE : {course_title} (Thème : {theme}) ===\n"
        f"{(course_markdown or course_title)[:32000]}\n"
        "=== FIN DU COURS ==="
    )

    recent_lines: list[str] = []
    for m in history[-14:]:
        role = "Élève" if m.get("role") == "user" else "Prof"
        content = str(m.get("content") or "").strip()
        if content:
            recent_lines.append(f"{role} : {content[:1200]}")
    convo_block = "\n".join(recent_lines) if recent_lines else "(Début de la séance de récitation)"

    style_hint = (
        "QUESTION LARGE / OUVERTE (question_style='open') — pose une question volontairement ouverte du type « Que sais-tu sur [notion/sous-partie] ? » ou « Dis-moi tout ce qu'il faut retenir sur ... » sans guider l'élève."
        if recommended_style == "open"
        else "QUESTION PRÉCISE (question_style='precise') — cible une définition, formule, propriété, distinction ou un piège précis du cours."
    )

    if clean_action == "start":
        turn_instruction = f"ACTION = start. Lance la séance de récitation et pose la première question ({style_hint})."
    elif clean_action == "hint":
        turn_instruction = f"ACTION = hint. L'élève demande un indice sur la notion en cours (« {current_topic or 'actuelle'} »)."
    elif clean_action == "skip":
        turn_instruction = f"ACTION = skip. L'élève passe la notion « {current_topic or 'actuelle'} ». Donne la réponse attendue puis passe à une autre notion ({style_hint})."
    else:
        turn_instruction = (
            f"ACTION = answer. Voici la récitation de l'élève à juger :\n{user_message}\n\n"
            f"(Si tu valides avec verdict='ok', utilise pour la prochaine question : {style_hint})"
        )

    user_prompt = (
        f"Notions déjà validées : {', '.join(validated) if validated else 'Aucune encore'}\n"
        f"Notion en cours : {current_topic or 'À choisir dans le cours'}\n\n"
        f"=== HISTORIQUE RÉCENT ===\n{convo_block}\n=== FIN HISTORIQUE ===\n\n"
        f"{turn_instruction}"
    )

    res = await call_course_llm(
        settings,
        system_prompt=system_prompt,
        user_prompt=user_prompt,
        title=course_title,
        excerpt=(course_markdown or course_title)[:1200],
        theme_hint=theme,
        activity=RECITE_PERSONA_ID,
        override_model=override_model,
        temperature=0.35 if strict >= 7 else 0.55,
        max_tokens=2048,
    )

    if res.get("offline_fallback") or not str(res.get("content") or "").strip():
        return _fallback_recite_turn(
            course_title=course_title,
            course_markdown=course_markdown,
            difficulty_level=diff,
            strictness_level=strict,
            action=clean_action,
            user_message=user_message,
            validated_topics=validated,
            current_topic=current_topic,
            next_style=recommended_style,
        )

    raw = str(res["content"]).strip()
    model_used = str(res.get("model_used") or "")
    routing_reason = str(res.get("routing_reason") or "")

    try:
        data = extract_json_object(raw)
    except ValueError as exc:
        _logger.warning("Mode Réciter JSON non strict (%s), conservation du texte LLM", exc)
        return {
            "reply": raw,
            "verdict": "prompt" if clean_action in {"start", "skip"} else "repeat",
            "score_pct": None,
            "current_topic": current_topic or course_title,
            "validated_topic": "",
            "missing_points": [],
            "question_style": recommended_style,
            "model_used": model_used,
            "routing_reason": routing_reason,
        }

    reply_text = str(data.get("reply") or "").strip() if isinstance(data, dict) else ""
    if not reply_text:
        reply_text = raw

    verdict = str(data.get("verdict") or ("prompt" if clean_action in {"start", "skip"} else "repeat")).strip().lower()
    if verdict not in {"ok", "repeat", "prompt"}:
        verdict = "repeat" if clean_action == "answer" else "prompt"

    raw_score = data.get("score_pct")
    score_pct: int | None
    if verdict == "prompt" or raw_score is None:
        score_pct = None
    else:
        try:
            score_pct = max(0, min(100, int(round(float(raw_score)))))
        except (TypeError, ValueError):
            score_pct = 85 if verdict == "ok" else 45

    next_topic = str(data.get("current_topic") or current_topic or course_title).strip()[:120]
    val_topic = str(data.get("validated_topic") or "").strip()[:120] if verdict == "ok" else ""
    if verdict == "ok" and not val_topic and current_topic:
        val_topic = current_topic

    missing_raw = data.get("missing_points")
    missing_points = (
        [str(x).strip()[:200] for x in missing_raw if str(x).strip()][:5]
        if isinstance(missing_raw, list)
        else []
    )

    q_style = str(data.get("question_style") or recommended_style).strip().lower()
    if q_style not in {"precise", "open"}:
        q_style = recommended_style

    return {
        "reply": reply_text,
        "verdict": verdict,
        "score_pct": score_pct,
        "current_topic": next_topic,
        "validated_topic": val_topic,
        "missing_points": missing_points,
        "question_style": q_style,
        "model_used": model_used,
        "routing_reason": routing_reason,
    }
