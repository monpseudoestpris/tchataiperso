"""Moteur pédagogique unifié : Quiz, Flashcards, Cloze, Q/R, Mind Map, Page Blanche, Texte Erroné, Fiche A4, Examen Blanc & Podcast (T3)."""

from __future__ import annotations

import logging
import re
from typing import Any

from .courses_router_ai import call_course_llm, extract_json_object
from .providers_study import fallback_study_material

_logger = logging.getLogger("uvicorn.error")

DIFFICULTY_DESCRIPTIONS: dict[str, str] = {
    "easy": "Facile (notions de base, définitions directes, aucun piège vicieux).",
    "medium": "Moyen (compréhension, liens entre notions, applications concrètes et pièges classiques).",
    "hard": "Difficile / Examen (cas limites, subtilités, pièges fins, synthèse et esprit critique).",
}


def _clean_count(count: int, lo: int = 3, hi: int = 30) -> int:
    return max(lo, min(hi, int(count or 10)))


def _fallback_mindmap(course_title: str, course_markdown: str) -> dict[str, Any]:
    headings = re.findall(r"(?m)^#{2,3}\s+(.+)$", course_markdown or "")
    children = []
    for h in headings[:10]:
        clean = h.strip()[:90]
        if clean:
            children.append({"label": clean, "summary": f"Section clé de {course_title}", "children": []})
    if not children:
        children = [
            {"label": "Notions fondamentales", "summary": "Définitions et idées centrales", "children": []},
            {"label": "Exemples & Applications", "summary": "Illustrations tirées du cours", "children": []},
            {"label": "Points de vigilance", "summary": "Pièges classiques à éviter", "children": []},
        ]
    return {"root": {"label": course_title[:90], "summary": "Carte mentale du cours", "children": children}}


def _fallback_qa(course_title: str, course_markdown: str, count: int) -> dict[str, Any]:
    fb = fallback_study_material("", kind="flashcards", count=count, course_text=course_markdown, topic=course_title)
    items = [
        {
            "id": f"qa-{idx + 1}",
            "question": card.get("front", ""),
            "expected_answer": card.get("back", ""),
            "key_points": [card.get("category", "Notion clé")],
        }
        for idx, card in enumerate(fb.get("flashcards") or [])
    ]
    return {"items": items}


def _fallback_erroneous_text(course_title: str, course_markdown: str, count: int) -> dict[str, Any]:
    snippet = " ".join((course_markdown or course_title).split()[:120])
    return {
        "instructions": f"Repère et corrige les {min(count, 5)} erreurs glissées dans ce texte de révision sur {course_title}.",
        "erroneous_text": snippet or f"Texte de révision sur {course_title} contenant des affirmations volontairement erronées.",
        "errors": [
            {
                "id": "err-1",
                "wrong_excerpt": "Affirmation erronée de démonstration",
                "correction": "Version exacte issue du cours",
                "explanation": "Vérifiez les faits et définitions exactes dans le cours original.",
            }
        ],
    }


async def generate_course_activity(
    settings: Any,
    *,
    course_title: str,
    course_markdown: str,
    theme: str = "Autre",
    kind: str = "quiz",
    count: int = 10,
    difficulty: str = "medium",
    custom_prompt: str = "",
    override_model: str = "",
    existing_items: list[str] | None = None,
) -> dict[str, Any]:
    """Génère une activité pédagogique structurée avec routage Vertex automatique."""
    k = (kind or "quiz").lower().strip()
    n = _clean_count(count)
    diff = difficulty if difficulty in DIFFICULTY_DESCRIPTIONS else "medium"
    diff_desc = DIFFICULTY_DESCRIPTIONS[diff]
    extra = f"\nConsigne spécifique de l'utilisateur : {custom_prompt.strip()}" if custom_prompt and custom_prompt.strip() else ""
    dedup_block = ""
    if existing_items:
        listed = "\n".join(f"- {str(it).strip()[:180]}" for it in existing_items[-40:] if str(it).strip())
        if listed:
            dedup_block = (
                "\n\n=== ÉLÉMENTS DÉJÀ GÉNÉRÉS (INTERDICTION DE LES RÉPÉTER OU REFORMULER) ===\n"
                f"{listed}\n"
                "=== GÉNÈRE UNIQUEMENT DES QUESTIONS/NOTIONS DIFFÉRENTES QUI NE SONT PAS CI-DESSUS ==="
            )
    course_excerpt = (course_markdown or course_title)[:38000]

    if k == "flashcards":
        sys_p = (
            "Tu es un professeur expert. Génère uniquement un JSON strict : "
            '{"flashcards": [{"front": "Question précise", "back": "Réponse claire et complète", "category": "Sous-thème"}]}. '
            "Chaque carte doit être ancrée dans le cours fourni, sans question méta et sans doublon avec l'existant."
        )
        usr_p = f"Cours : {course_title}\nNombre : {n} nouvelles flashcards\nDifficulté : {diff_desc}{extra}{dedup_block}\n\nContenu :\n{course_excerpt}"
        res = await call_course_llm(settings, system_prompt=sys_p, user_prompt=usr_p, title=course_title, theme_hint=theme, activity="flashcards", override_model=override_model)
        data = extract_json_object(res["content"])
        raw_cards = data.get("flashcards") if isinstance(data.get("flashcards"), list) and data.get("flashcards") else fallback_study_material("", kind="flashcards", count=n, difficulty=diff, topic=course_title, course_text=course_markdown).get("flashcards", [])
        cards = [
            {
                "front": str(c.get("front") or c.get("recto") or "").strip(),
                "back": str(c.get("back") or c.get("verso") or "").strip(),
                "category": str(c.get("category") or theme or "Cours").strip(),
            }
            for c in raw_cards
            if isinstance(c, dict) and (c.get("front") or c.get("recto"))
        ]
        return {"payload": {"flashcards": cards}, "model_used": res["model_used"], "routing_reason": res["routing_reason"]}

    if k == "quiz":
        sys_p = (
            "Tu es un professeur expert. Génère uniquement un JSON strict : "
            '{"quiz": [{"question": "...", "options": ["A", "B", "C", "D"], "correct_index": 0, "explanation": "Pourquoi c\'est la bonne réponse"}]}. '
            "4 options plausibles par question, exactement 1 bonne réponse, aucun doublon avec l'existant."
        )
        usr_p = f"Cours : {course_title}\nNombre : {n} nouvelles questions QCM\nDifficulté : {diff_desc}{extra}{dedup_block}\n\nContenu :\n{course_excerpt}"
        res = await call_course_llm(settings, system_prompt=sys_p, user_prompt=usr_p, title=course_title, theme_hint=theme, activity="quiz", override_model=override_model)
        data = extract_json_object(res["content"])
        quiz = data.get("quiz") if isinstance(data.get("quiz"), list) and data.get("quiz") else fallback_study_material("", kind="quiz", count=n, difficulty=diff, topic=course_title, course_text=course_markdown).get("quiz", [])
        return {"payload": {"quiz": quiz}, "model_used": res["model_used"], "routing_reason": res["routing_reason"]}

    if k == "cloze":
        sys_p = (
            "Tu es un professeur expert. Génère uniquement un JSON strict : "
            '{"cloze": [{"text": "Phrase avec {{mot_manquant}} à compléter.", "answers": ["mot_manquant"], "hint": "Indice court"}]}. '
            "Aucun doublon avec l'existant."
        )
        usr_p = f"Cours : {course_title}\nNombre : {n} nouveaux textes à trous\nDifficulté : {diff_desc}{extra}{dedup_block}\n\nContenu :\n{course_excerpt}"
        res = await call_course_llm(settings, system_prompt=sys_p, user_prompt=usr_p, title=course_title, theme_hint=theme, activity="cloze", override_model=override_model)
        data = extract_json_object(res["content"])
        cloze = data.get("cloze") if isinstance(data.get("cloze"), list) and data.get("cloze") else fallback_study_material("", kind="cloze", count=n, difficulty=diff, topic=course_title, course_text=course_markdown).get("cloze", [])
        return {"payload": {"cloze": cloze}, "model_used": res["model_used"], "routing_reason": res["routing_reason"]}

    if k == "qa":
        sys_p = (
            "Tu es un examinateur exigeant. Génère uniquement un JSON strict de Questions/Réponses ouvertes : "
            '{"items": [{"id": "qa-1", "question": "Question ouverte précise", "expected_answer": "Réponse modèle complète", "key_points": ["Point clé 1", "Point clé 2"]}]}. '
            "Aucun doublon avec l'existant."
        )
        usr_p = f"Cours : {course_title}\nNombre : {n} nouvelles questions ouvertes\nDifficulté : {diff_desc}{extra}{dedup_block}\n\nContenu :\n{course_excerpt}"
        res = await call_course_llm(settings, system_prompt=sys_p, user_prompt=usr_p, title=course_title, theme_hint=theme, activity="qa", override_model=override_model)
        data = extract_json_object(res["content"])
        payload = data if isinstance(data.get("items"), list) and data.get("items") else _fallback_qa(course_title, course_markdown, n)
        return {"payload": payload, "model_used": res["model_used"], "routing_reason": res["routing_reason"]}

    if k == "mindmap":
        depth = max(2, min(5, int(count or 3)))
        sys_p = (
            f"Construis une Mind Map (carte mentale) hiérarchique claire, visuelle et complète du cours sur EXACTEMENT {depth} niveaux de profondeur maximum "
            "(niveau 1 = racine, niveau 2 = grandes branches, puis sous-branches détaillées jusqu'au niveau demandé). "
            "Réponds UNIQUEMENT en JSON strict : "
            '{"root": {"label": "Sujet central", "summary": "Phrase clé courte", "children": [{"label": "Branche", "summary": "Explication courte", "children": [...]}]}}. '
            "Libellés concis, percutants et mémorables (max 6-8 mots par nœud)."
        )
        usr_p = f"Cours : {course_title}\nProfondeur demandée : {depth} niveaux{extra}\n\nContenu :\n{course_excerpt}"
        res = await call_course_llm(settings, system_prompt=sys_p, user_prompt=usr_p, title=course_title, theme_hint=theme, activity="mindmap", override_model=override_model)
        data = extract_json_object(res["content"])
        payload = data if isinstance(data.get("root"), dict) else _fallback_mindmap(course_title, course_markdown)
        payload["depth"] = depth
        return {"payload": payload, "model_used": res["model_used"], "routing_reason": res["routing_reason"]}

    if k == "erroneous_text":
        err_count = max(3, min(12, n))
        sys_p = (
            "Tu es un professeur qui crée un exercice de 'Texte erroné à corriger'. "
            "Rédige un texte fluide et réaliste résumant le cours dans lequel tu caches EXACTEMENT le nombre demandé d'erreurs factuelles, chronologiques, mathématiques ou conceptuelles (plus subtiles si la difficulté est élevée). "
            "Réponds UNIQUEMENT en JSON strict : "
            '{"instructions": "...", "erroneous_text": "Texte complet avec erreurs cachées sans les marquer", '
            '"errors": [{"id": "err-1", "wrong_excerpt": "Extrait faux exact du texte", "correction": "Version juste", "explanation": "Explication courte"}]}.'
        )
        usr_p = f"Cours : {course_title}\nNombre d'erreurs à cacher : {err_count}\nDifficulté : {diff_desc}{extra}\n\nContenu :\n{course_excerpt}"
        res = await call_course_llm(settings, system_prompt=sys_p, user_prompt=usr_p, title=course_title, theme_hint=theme, activity="erroneous_text", override_model=override_model)
        data = extract_json_object(res["content"])
        payload = data if data.get("erroneous_text") and isinstance(data.get("errors"), list) else _fallback_erroneous_text(course_title, course_markdown, err_count)
        return {"payload": payload, "model_used": res["model_used"], "routing_reason": res["routing_reason"]}

    if k == "cheatsheet":
        sys_p = (
            "Condense ce cours en un jeu de FICHES CARTONNÉES EXPRESS (style fiches Bristol de révision pour un ado/lycéen, en le tutoyant) : "
            "UNE fiche par idée clé / notion essentielle (5 à 8 fiches punchy et ultra-claires). "
            "Réponds UNIQUEMENT en JSON strict : "
            '{"cards": [{"title": "Titre court et percutant de l\'idée", '
            '"category": "Définition|Formule|Méthode|Date clé|Piège|Exemple|Théorème", '
            '"content_markdown": "Explication directe, listes à puces courtes et formules LaTeX ($...$ / $$...$$) si utile", '
            '"tip": "Astuce mémo ou piège du prof en 1 phrase punchy"}]}.'
        )
        usr_p = f"Cours : {course_title}{extra}\n\nContenu :\n{course_excerpt}"
        res = await call_course_llm(settings, system_prompt=sys_p, user_prompt=usr_p, title=course_title, theme_hint=theme, activity="cheatsheet", override_model=override_model)
        data = extract_json_object(res["content"])
        raw_cards = data.get("cards") if isinstance(data.get("cards"), list) and data.get("cards") else []
        if not raw_cards:
            # Repli hors-ligne : découpe par sections ##
            chunks = [c.strip() for c in re.split(r"(?m)^#{2,3}\s+", course_markdown or "") if c.strip()]
            raw_cards = [
                {
                    "title": ch.splitlines()[0].lstrip("# ").strip()[:90] or course_title,
                    "category": "Notion clé",
                    "content_markdown": "\n".join(ch.splitlines()[1:]).strip() or ch,
                    "tip": "À relire juste avant le contrôle.",
                }
                for ch in chunks[:10]
            ] or [{"title": course_title, "category": "Synthèse", "content_markdown": (course_markdown or course_title)[:1200], "tip": ""}]
        md_fallback = "\n\n".join(
            f"## {c.get('title', 'Idée')}\n\n{c.get('content_markdown', '')}" for c in raw_cards if isinstance(c, dict)
        )
        return {
            "payload": {"cards": raw_cards, "markdown": md_fallback},
            "model_used": res["model_used"],
            "routing_reason": res["routing_reason"],
        }

    if k == "mock_exam":
        sys_p = (
            "Crée un EXAMEN BLANC chronométré noté sur 20 points à partir du cours. Réponds UNIQUEMENT en JSON strict : "
            '{"duration_minutes": 45, "total_points": 20, "sections": [{"title": "Partie 1 — QCM (6 pts)", "points": 6, '
            '"questions": [{"id": "ex-1", "prompt": "...", "points": 2, "expected_answer": "...", "grading_criteria": "..."}]}]}.'
        )
        usr_p = f"Cours : {course_title}\nDifficulté : {diff_desc}{extra}\n\nContenu :\n{course_excerpt}"
        res = await call_course_llm(settings, system_prompt=sys_p, user_prompt=usr_p, title=course_title, theme_hint=theme, activity="mock_exam", override_model=override_model)
        data = extract_json_object(res["content"])
        if not isinstance(data.get("sections"), list) or not data.get("sections"):
            data = {
                "duration_minutes": 30,
                "total_points": 20,
                "sections": [
                    {
                        "title": "Questions de synthèse (20 pts)",
                        "points": 20,
                        "questions": [
                            {
                                "id": "ex-1",
                                "prompt": f"Expliquez les concepts majeurs de « {course_title} » avec des exemples précis.",
                                "points": 20,
                                "expected_answer": "Synthèse structurée reprenant les points essentiels du cours.",
                                "grading_criteria": "Exactitude, clarté, exemples.",
                            }
                        ],
                    }
                ],
            }
        return {"payload": data, "model_used": res["model_used"], "routing_reason": res["routing_reason"]}

    if k == "podcast":
        sys_p = (
            "Rédige un script de PODCAST DE RÉVISION façon NotebookLM (3 à 6 minutes à l'oral, en français naturel et dynamique, "
            "sans Markdown ni symboles imprononçables) entre deux animateurs (Alex et Camille) qui décomposent les idées clés, "
            "les exemples marquants et les pièges d'examen du cours. Réponds UNIQUEMENT en JSON strict : "
            '{"title": "...", "duration_estimate_min": 4, "script_text": "Texte fluide prêt pour la synthèse vocale", '
            '"segments": [{"speaker": "Alex", "text": "..."}, {"speaker": "Camille", "text": "..."}]}.'
        )
        usr_p = f"Cours : {course_title}{extra}\n\nContenu :\n{course_excerpt}"
        res = await call_course_llm(settings, system_prompt=sys_p, user_prompt=usr_p, title=course_title, theme_hint=theme, activity="podcast", override_model=override_model)
        data = extract_json_object(res["content"])
        if not data.get("script_text"):
            data = {
                "title": f"Podcast — {course_title}",
                "duration_estimate_min": 3,
                "script_text": f"Bienvenue dans ce podcast de révision consacré à {course_title}. Revoyons ensemble les notions essentielles de votre cours.",
                "segments": [
                    {"speaker": "Alex", "text": f"Bienvenue ! Aujourd'hui on révise {course_title}."},
                    {"speaker": "Camille", "text": "Allons directement à l'essentiel et aux points clés à retenir pour l'examen."},
                ],
            }
        return {"payload": data, "model_used": res["model_used"], "routing_reason": res["routing_reason"]}

    raise ValueError(f"Type d'activité inconnu : {kind}")


async def evaluate_blank_page(
    settings: Any,
    *,
    course_title: str,
    course_markdown: str,
    theme: str,
    student_text: str,
    override_model: str = "",
) -> dict[str, Any]:
    """Évalue une restitution 'Page Blanche' par rapport au cours : acquis ✅, oublis ❌, erreurs ⚠️ + cartes SRS."""
    sys_p = (
        "Tu es un professeur bienveillant mais précis qui corrige un exercice de 'Page Blanche' (rappel libre). "
        "Compare la restitution de l'élève avec le cours de référence et réponds UNIQUEMENT en JSON strict :\n"
        '{"score_pct": 0-100, "summary": "Appréciation globale", '
        '"mastered": ["Notion bien restituée"], '
        '"missed": [{"concept": "Notion oubliée", "detail": "Ce qu\'il fallait dire"}], '
        '"errors": [{"claim": "Erreur de l\'élève", "correction": "Correction exacte"}], '
        '"advice": "Conseil concret pour la prochaine révision", '
        '"srs_suggestions": [{"front": "Question courte sur un oubli", "back": "Réponse concise"}]}'
    )
    usr_p = (
        f"Cours de référence ({course_title}) :\n{(course_markdown or '')[:32000]}\n\n"
        f"--- RESTITUTION PAGE BLANCHE DE L'ÉLÈVE ---\n{student_text[:12000]}"
    )
    res = await call_course_llm(
        settings,
        system_prompt=sys_p,
        user_prompt=usr_p,
        title=course_title,
        theme_hint=theme,
        activity="blank_page",
        override_model=override_model,
        temperature=0.2,
    )
    data = extract_json_object(res["content"])
    if not data or "score_pct" not in data:
        # Calcul heuristique hors-ligne sur chevauchement de mots significatifs
        ref_words = {w for w in re.findall(r"[a-zA-ZÀ-ÿ]{5,}", (course_markdown or "").lower())}
        stu_words = {w for w in re.findall(r"[a-zA-ZÀ-ÿ]{5,}", (student_text or "").lower())}
        overlap = len(ref_words & stu_words)
        ratio = round(min(100.0, (overlap / max(1, min(len(ref_words), 40))) * 100.0), 1)
        data = {
            "score_pct": ratio,
            "summary": f"Restitution analysée ({len(student_text.split())} mots).",
            "mastered": sorted(list(ref_words & stu_words))[:6],
            "missed": [{"concept": "Notions clés à revoir", "detail": "Relis les sections principales du cours pour compléter ta restitution."}],
            "errors": [],
            "advice": "Refais une page blanche dans 24h en ciblant les points oubliés.",
            "srs_suggestions": [{"front": f"Points clés de {course_title}", "back": (course_markdown or course_title)[:220]}],
        }
    return {
        "evaluation": data,
        "model_used": res["model_used"],
        "routing_reason": res["routing_reason"],
    }


async def evaluate_erroneous_text_submission(
    settings: Any,
    *,
    course_title: str,
    theme: str,
    erroneous_payload: dict[str, Any],
    student_correction: str,
    override_model: str = "",
) -> dict[str, Any]:
    """Compare les corrections proposées par l'élève avec les erreurs cachées du texte erroné."""
    errors_ref = erroneous_payload.get("errors") or []
    sys_p = (
        "Tu corriges un exercice 'Texte erroné à corriger'. Compare la réponse de l'élève avec la liste officielle des erreurs cachées. "
        "Réponds UNIQUEMENT en JSON strict : "
        '{"score_pct": 0-100, "found": ["Erreur bien repérée et corrigée"], "missed": ["Erreur non repérée"], "feedback": "Commentaire pédagogique"}'
    )
    usr_p = (
        f"Texte erroné :\n{erroneous_payload.get('erroneous_text', '')}\n\n"
        f"Liste officielle des erreurs :\n{errors_ref}\n\n"
        f"Correction soumise par l'élève :\n{student_correction[:10000]}"
    )
    res = await call_course_llm(
        settings,
        system_prompt=sys_p,
        user_prompt=usr_p,
        title=course_title,
        theme_hint=theme,
        activity="erroneous_text",
        override_model=override_model,
        temperature=0.2,
    )
    data = extract_json_object(res["content"])
    if not data or "score_pct" not in data:
        low = (student_correction or "").lower()
        found = [e.get("correction", "") for e in errors_ref if str(e.get("correction", "")).lower()[:12] in low]
        missed = [e.get("wrong_excerpt", "") for e in errors_ref if e.get("correction", "") not in found]
        score = round((len(found) / max(1, len(errors_ref))) * 100.0, 1)
        data = {
            "score_pct": score,
            "found": found,
            "missed": missed,
            "feedback": f"{len(found)}/{len(errors_ref)} erreur(s) identifiée(s).",
        }
    return {"evaluation": data, "model_used": res["model_used"], "routing_reason": res["routing_reason"]}


async def evaluate_qa_answer(
    settings: Any,
    *,
    course_title: str,
    theme: str,
    question: str,
    expected_answer: str,
    student_answer: str,
    override_model: str = "",
) -> dict[str, Any]:
    """Évalue une réponse ouverte de l'élève en mode Question/Réponses."""
    sys_p = (
        "Tu corriges une réponse ouverte d'examen. Réponds UNIQUEMENT en JSON strict : "
        '{"score_pct": 0-100, "feedback": "Correction détaillée et bienveillante", "missing_points": ["Point manquant"]}.'
    )
    usr_p = f"Question : {question}\nRéponse attendue : {expected_answer}\nRéponse de l'élève : {student_answer}"
    res = await call_course_llm(
        settings,
        system_prompt=sys_p,
        user_prompt=usr_p,
        title=course_title,
        theme_hint=theme,
        activity="qa",
        override_model=override_model,
        temperature=0.2,
    )
    data = extract_json_object(res["content"])
    if not data or "score_pct" not in data:
        data = {
            "score_pct": 70.0 if len(student_answer.strip()) > 15 else 20.0,
            "feedback": f"Compare ta réponse avec la réponse modèle : {expected_answer}",
            "missing_points": [],
        }
    return {"evaluation": data, "model_used": res["model_used"], "routing_reason": res["routing_reason"]}
