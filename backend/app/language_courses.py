"""Petits cours thématiques, fiches grammaire/conjugaison et histoires graduées (ADR-0014, T6).

Persistés dans `language_lessons` avec `kind` ∈ {"course", "grammar", "story"} (aucune migration BDD requise).
"""

from __future__ import annotations

from typing import Any

from .courses_router_ai import extract_json_object
from .google_cloud import ProviderError
from .language_catalog import Language, LanguageVariant, level_guidance
from .language_content import LANGUAGE_FAST_MODEL, call_language_llm, sanitize_vocab_words


def _clip(value: Any, limit: int) -> str:
    return " ".join(str(value or "").split())[:limit]


def _sanitize_questions(raw: Any, *, limit: int = 5) -> list[dict[str, Any]]:
    if not isinstance(raw, list):
        return []
    questions: list[dict[str, Any]] = []
    for idx, item in enumerate(raw):
        if not isinstance(item, dict):
            continue
        q = _clip(item.get("question_fr") or item.get("question"), 260)
        answer = _clip(item.get("answer"), 200)
        options = [_clip(o, 200) for o in (item.get("options") or []) if _clip(o, 200)]
        if not q or not answer or len(options) < 2:
            continue
        if answer not in options:
            options[0] = answer
        questions.append(
            {
                "id": f"cq-{idx}",
                "question_fr": q,
                "options": list(dict.fromkeys(options))[:4],
                "answer": answer,
                "explanation_fr": _clip(item.get("explanation_fr"), 260),
            }
        )
        if len(questions) >= limit:
            break
    return questions


# ------------------------------------------------------- petit cours thématique


async def generate_mini_course(
    settings: Any,
    *,
    language: Language,
    variant: LanguageVariant,
    level: str,
    topic: str,
) -> dict[str, Any]:
    """Génère un petit cours structuré sur un thème (explications en français + exemples audio + mots clés + mini-quiz)."""
    clean_topic = _clip(topic, 160)
    if getattr(settings, "demo_mode", False):
        return {
            "title": f"Cours · {clean_topic}",
            "summary_fr": f"Petit cours de démonstration sur « {clean_topic} » (niveau {level}).",
            "sections": [
                {
                    "heading": "L'essentiel à retenir",
                    "body_fr": "Commencez toujours par une formule de politesse courte avant votre demande.",
                    "examples": [
                        {"text": "Excuse me, could you help me?", "translation": "Excusez-moi, pourriez-vous m'aider ?", "transliteration": ""}
                    ],
                }
            ],
            "pitfalls_fr": ["Évitez les faux-amis directs avec le français."],
            "words": sanitize_vocab_words(
                [{"term": "excuse me", "translation": "excusez-moi", "emoji": "🙋", "example": "Excuse me, please.", "example_translation": "Excusez-moi, s'il vous plaît."}]
            ),
            "questions": _sanitize_questions(
                [{"question_fr": "Quelle formule sert à interpeller poliment ?", "options": ["Excuse me", "Goodbye", "Yesterday"], "answer": "Excuse me", "explanation_fr": "Formule polie standard."}]
            ),
            "model_used": "demo",
        }

    translit = "Renseigne `transliteration`." if language.needs_transliteration else "Laisse `transliteration` vide."
    system = (
        f"Tu es professeur de {language.name_fr} ({variant.label}, {variant.id}) pour un francophone de niveau CECRL {level}. "
        f"Consigne de niveau : {level_guidance(level)}\n"
        f"Rédige un petit cours clair, pratique et structuré en français sur le thème demandé. {translit}\n"
        'Réponds UNIQUEMENT avec un objet JSON : {"title": "titre du cours en français", "summary_fr": "2 phrases de synthèse", '
        '"sections": [{"heading": "titre", "body_fr": "explication claire (3-5 phrases)", '
        '"examples": [{"text": "phrase cible", "translation": "traduction FR", "transliteration": ""}]}], '
        '"pitfalls_fr": ["piège fréquent pour un francophone (max 3)"], '
        '"words": [{"term": "...", "translation": "...", "transliteration": "", "emoji": "", "example": "...", "example_translation": "..."}], '
        '"questions": [{"question_fr": "question QCM", "options": ["...", "...", "..."], "answer": "...", "explanation_fr": "..."}]}'
    )
    raw = await call_language_llm(
        settings,
        [{"role": "system", "content": system}, {"role": "user", "content": f"Thème du cours : {clean_topic}"}],
        max_tokens=3600,
        temperature=0.5,
    )
    data = extract_json_object(raw)
    sections = []
    for sec in data.get("sections") or []:
        if not isinstance(sec, dict) or not _clip(sec.get("heading"), 160):
            continue
        examples = [
            {
                "text": _clip(ex.get("text"), 260),
                "translation": _clip(ex.get("translation"), 260),
                "transliteration": _clip(ex.get("transliteration"), 260),
            }
            for ex in (sec.get("examples") or [])
            if isinstance(ex, dict) and _clip(ex.get("text"), 260)
        ][:4]
        sections.append(
            {
                "heading": _clip(sec.get("heading"), 160),
                "body_fr": _clip(sec.get("body_fr"), 1200),
                "examples": examples,
            }
        )
        if len(sections) >= 4:
            break
    if not sections:
        raise ProviderError("Studio Langues : le cours généré est vide ou illisible ; réessayez.")
    return {
        "title": _clip(data.get("title"), 200) or f"Cours · {clean_topic}",
        "summary_fr": _clip(data.get("summary_fr"), 500),
        "sections": sections,
        "pitfalls_fr": [_clip(p, 260) for p in (data.get("pitfalls_fr") or []) if _clip(p, 260)][:4],
        "words": sanitize_vocab_words(data.get("words"), limit=8),
        "questions": _sanitize_questions(data.get("questions"), limit=4),
        "model_used": LANGUAGE_FAST_MODEL,
    }


# ------------------------------------------------------- grammaire & conjugaison


async def generate_grammar_sheet(
    settings: Any,
    *,
    language: Language,
    variant: LanguageVariant,
    level: str,
    topic: str,
) -> dict[str, Any]:
    """Génère une fiche de grammaire ou table de conjugaison structurée + exemples + mini-quiz."""
    clean_topic = _clip(topic, 160)
    if getattr(settings, "demo_mode", False):
        return {
            "title": f"Grammaire · {clean_topic}",
            "rule_fr": f"Fiche de démonstration sur « {clean_topic} » (niveau {level}).",
            "tables": [
                {
                    "title": "Présent — to be",
                    "headers": ["Pronom", "Forme", "Contraction"],
                    "rows": [["I", "am", "I'm"], ["you", "are", "you're"], ["he / she", "is", "he's / she's"]],
                }
            ],
            "examples": [{"text": "I am ready.", "translation": "Je suis prêt.", "transliteration": ""}],
            "exceptions_fr": ["Forme interrogative : inversion sujet-verbe (Are you… ?)."],
            "questions": _sanitize_questions(
                [{"question_fr": "Complétez : She ___ happy.", "options": ["is", "are", "am"], "answer": "is", "explanation_fr": "3e personne du singulier."}]
            ),
            "model_used": "demo",
        }

    translit = "Renseigne `transliteration`." if language.needs_transliteration else "Laisse `transliteration` vide."
    system = (
        f"Tu es professeur de grammaire {language.name_fr} ({variant.id}) pour un francophone de niveau CECRL {level}. "
        f"Consigne de niveau : {level_guidance(level)}\n"
        f"Crée une fiche de grammaire / table de conjugaison claire et synthétique sur le point demandé. {translit}\n"
        'Réponds UNIQUEMENT avec un objet JSON : {"title": "titre de la fiche", "rule_fr": "règle claire en français (3-6 phrases)", '
        '"tables": [{"title": "titre du tableau", "headers": ["Col 1", "Col 2"], "rows": [["...", "..."]]}], '
        '"examples": [{"text": "exemple dans la langue cible", "translation": "traduction FR", "transliteration": ""}], '
        '"exceptions_fr": ["exception ou astuce importante (max 4)"], '
        '"questions": [{"question_fr": "exercice QCM", "options": ["...", "...", "..."], "answer": "...", "explanation_fr": "..."}]}'
    )
    raw = await call_language_llm(
        settings,
        [{"role": "system", "content": system}, {"role": "user", "content": f"Point de grammaire / conjugaison : {clean_topic}"}],
        max_tokens=3200,
        temperature=0.35,
    )
    data = extract_json_object(raw)
    tables = []
    for tbl in data.get("tables") or []:
        if not isinstance(tbl, dict):
            continue
        headers = [_clip(h, 80) for h in (tbl.get("headers") or []) if _clip(h, 80)][:6]
        rows = [
            [_clip(cell, 120) for cell in row][: max(1, len(headers) or 6)]
            for row in (tbl.get("rows") or [])
            if isinstance(row, list) and any(_clip(cell, 120) for cell in row)
        ][:12]
        if headers and rows:
            tables.append({"title": _clip(tbl.get("title"), 120), "headers": headers, "rows": rows})
        if len(tables) >= 3:
            break
    examples = [
        {
            "text": _clip(ex.get("text"), 260),
            "translation": _clip(ex.get("translation"), 260),
            "transliteration": _clip(ex.get("transliteration"), 260),
        }
        for ex in (data.get("examples") or [])
        if isinstance(ex, dict) and _clip(ex.get("text"), 260)
    ][:6]
    if not _clip(data.get("rule_fr"), 1400) and not tables:
        raise ProviderError("Studio Langues : fiche de grammaire vide ou illisible ; réessayez.")
    return {
        "title": _clip(data.get("title"), 200) or f"Grammaire · {clean_topic}",
        "rule_fr": _clip(data.get("rule_fr"), 1400),
        "tables": tables,
        "examples": examples,
        "exceptions_fr": [_clip(e, 260) for e in (data.get("exceptions_fr") or []) if _clip(e, 260)][:5],
        "questions": _sanitize_questions(data.get("questions"), limit=4),
        "model_used": LANGUAGE_FAST_MODEL,
    }


# ------------------------------------------------------- histoire graduée


async def generate_graded_story(
    settings: Any,
    *,
    language: Language,
    variant: LanguageVariant,
    level: str,
    theme_label: str,
) -> dict[str, Any]:
    """Génère une histoire graduée (paragraphes audio + traduction masquable + mots clés + compréhension)."""
    clean_theme = _clip(theme_label, 160)
    if getattr(settings, "demo_mode", False):
        return {
            "title": f"Histoire · {clean_theme}",
            "paragraphs": [
                {"text": "Anna arrives at the small cafe near the station.", "translation": "Anna arrive au petit café près de la gare.", "transliteration": ""},
                {"text": "She orders a hot tea and opens her notebook.", "translation": "Elle commande un thé chaud et ouvre son carnet.", "transliteration": ""},
            ],
            "words": sanitize_vocab_words(
                [{"term": "notebook", "translation": "carnet", "emoji": "📓", "example": "She opens her notebook.", "example_translation": "Elle ouvre son carnet."}]
            ),
            "questions": _sanitize_questions(
                [{"question_fr": "Que commande Anna ?", "options": ["Un thé chaud", "Un jus d'orange", "Un café glacé"], "answer": "Un thé chaud", "explanation_fr": "Indiqué dans le 2e paragraphe."}]
            ),
            "model_used": "demo",
        }

    translit = "Renseigne `transliteration` pour chaque paragraphe." if language.needs_transliteration else "Laisse `transliteration` vide."
    system = (
        f"Tu écris une courte histoire graduée en {language.name_fr} ({variant.label}, {variant.id}) pour un francophone de niveau CECRL {level}. "
        f"Consigne de niveau : {level_guidance(level)}\n"
        f"Écris une histoire vivante de 4 à 5 courts paragraphes sur le thème demandé, agréable à écouter à voix haute. {translit}\n"
        'Réponds UNIQUEMENT avec un objet JSON : {"title": "titre de l\'histoire dans la langue cible (avec traduction FR)", '
        '"paragraphs": [{"text": "paragraphe dans la langue cible", "translation": "traduction française", "transliteration": ""}], '
        '"words": [{"term": "...", "translation": "...", "transliteration": "", "emoji": "", "example": "...", "example_translation": "..."}], '
        '"questions": [{"question_fr": "question de compréhension en français", "options": ["...", "...", "..."], "answer": "...", "explanation_fr": "..."}]}'
    )
    raw = await call_language_llm(
        settings,
        [{"role": "system", "content": system}, {"role": "user", "content": f"Thème de l'histoire : {clean_theme}"}],
        max_tokens=3500,
        temperature=0.75,
    )
    data = extract_json_object(raw)
    paragraphs = [
        {
            "text": _clip(p.get("text"), 600),
            "translation": _clip(p.get("translation"), 600),
            "transliteration": _clip(p.get("transliteration"), 600),
        }
        for p in (data.get("paragraphs") or [])
        if isinstance(p, dict) and _clip(p.get("text"), 600)
    ][:6]
    if len(paragraphs) < 2:
        raise ProviderError("Studio Langues : histoire générée vide ou illisible ; réessayez.")
    return {
        "title": _clip(data.get("title"), 200) or f"Histoire · {clean_theme}",
        "paragraphs": paragraphs,
        "words": sanitize_vocab_words(data.get("words"), limit=8),
        "questions": _sanitize_questions(data.get("questions"), limit=4),
        "model_used": LANGUAGE_FAST_MODEL,
    }
