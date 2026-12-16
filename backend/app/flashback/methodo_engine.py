"""Moteur « Méthodo & Automatismes » (fiches Q/R réflexes extraites du cours).

Objectif pédagogique : ancrer la mémoire procédurale (« Si la question demande X ->
réflexe immédiat Y ») dans toutes les matières, avec sauvegarde auto dans
`fb_themes.methodo_cards_json`, ajout manuel, mode Flash Réflexe et pont FSRS 1-clic.
"""

from __future__ import annotations

import re
import uuid
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.flashback.ai import GenerationRequest, ModelRouteDecision, VertexGenAiAdapter
from app.flashback.ai.json_utils import parse_llm_json_object
from app.flashback.config_adapter import FlashbackSettingsAdapter
from app.flashback.context_bundle import compile_theme_context_bundle
from app.flashback.models import Subject, Theme, utc_now
from app.flashback.models_learning import Flashcard, FlashcardSet
from app.flashback.pedagogical_prompts import (
    TRIPLE_VERIFICATION_GENERATION_RULE,
    build_difficulty_10_directive,
)
from app.scientific_diagrams_prompt import SCIENTIFIC_DIAGRAMS_COMPACT_PROMPT

NEON_METHODO_MODEL = "google/gemini-4-neon"


def _get_owned_theme(db: Session, *, user_id: str, theme_id: str) -> Theme:
    theme = db.scalar(
        select(Theme).where(
            Theme.id == theme_id,
            Theme.user_id == user_id,
            Theme.deleted_at.is_(None),
        )
    )
    if not theme:
        raise ValueError("Thème introuvable.")
    return theme


def _read_saved_blob(theme: Theme) -> tuple[list[dict[str, Any]], str]:
    blob = theme.methodo_cards_json
    if not isinstance(blob, dict):
        return [], NEON_METHODO_MODEL
    raw_cards = blob.get("cards")
    cards = [dict(c) for c in raw_cards if isinstance(c, dict)] if isinstance(raw_cards, list) else []
    model_id = str(blob.get("model_id") or NEON_METHODO_MODEL)
    return cards, model_id


def _persist_blob(
    db: Session,
    theme: Theme,
    *,
    cards: list[dict[str, Any]],
    model_id: str,
) -> None:
    theme.methodo_cards_json = {
        "model_id": model_id,
        "updated_at": utc_now().isoformat(),
        "cards": cards,
    }
    db.add(theme)
    db.commit()


def _merge_custom_and_generated(
    existing: list[dict[str, Any]],
    generated: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    customs = [c for c in existing if c.get("is_custom")]
    seen = {
        re.sub(r"\s+", " ", str(c.get("question") or "").strip().casefold())
        for c in customs
    }
    merged = list(customs)
    for item in generated:
        key = re.sub(r"\s+", " ", str(item.get("question") or "").strip().casefold())
        if not key or key in seen:
            continue
        seen.add(key)
        merged.append(item)
    return merged[:36]


_BARE_LATEX_RE = re.compile(
    r"\\(?:text|mathcal|mathbb|mathrm|vec|overrightarrow|frac|sqrt|in|notin|iff|implies|"
    r"Rightarrow|Leftrightarrow|xrightarrow|rightarrow|to|le|ge|neq|approx|times|cdot|det|"
    r"sum|int|lim|infty|alpha|beta|gamma|delta|theta|pi|tau|omega|Delta|Sigma|forall|exists|"
    r"subset|cup|cap|pm|mp|perp|parallel)\b"
)


def _ensure_formula_latex_delimiters(raw: str) -> str:
    trimmed = raw.strip()
    if not trimmed:
        return ""
    if "$" in trimmed or "\\(" in trimmed or "\\[" in trimmed:
        return trimmed
    if _BARE_LATEX_RE.search(trimmed) or re.search(r"[A-Za-z0-9)\]}][\^_]\{?[A-Za-z0-9+-]+\}?", trimmed):
        return f"${trimmed}$"
    return trimmed


def _normalize_cards(raw_items: Any) -> list[dict[str, Any]]:
    if not isinstance(raw_items, list):
        return []
    out: list[dict[str, Any]] = []
    seen: set[str] = set()
    for idx, item in enumerate(raw_items[:24], start=1):
        if not isinstance(item, dict):
            continue
        question = str(item.get("question") or "").strip()[:260]
        reflex = str(item.get("reflex") or "").strip()[:500]
        if not question or not reflex:
            continue
        key = re.sub(r"\s+", " ", question.casefold())
        if key in seen:
            continue
        seen.add(key)

        raw_steps = item.get("steps")
        steps = (
            [str(s).strip()[:240] for s in raw_steps if str(s).strip()][:5]
            if isinstance(raw_steps, list)
            else []
        )
        out.append(
            {
                "id": str(item.get("id") or f"meth-{idx}")[:40],
                "category": str(item.get("category") or "Méthode clé").strip()[:60] or "Méthode clé",
                "question": question,
                "reflex": reflex,
                "steps": steps,
                "formula_or_rule": _ensure_formula_latex_delimiters(
                    str(item.get("formula_or_rule") or "")
                )[:320],
                "pitfall": str(item.get("pitfall") or "").strip()[:300],
                "mini_example": str(item.get("mini_example") or "").strip()[:480],
                "is_custom": bool(item.get("is_custom", False)),
            }
        )
    return out


def _fallback_methodo_cards(theme_title: str, subject_name: str) -> list[dict[str, Any]]:
    """Catalogue de repli riche (mode démo ou cours vide) illustrant le format réflexe Q/R."""
    topic = theme_title.strip() or subject_name.strip() or "ce chapitre"
    return [
        {
            "id": "meth-1",
            "category": "Alignement & Droites",
            "question": f"Comment démontrer qu'un point $D$ appartient à la droite $(AC)$ ? ({topic})",
            "reflex": "Montrer que les vecteurs $\\overrightarrow{AC}$ et $\\overrightarrow{AD}$ sont colinéaires.",
            "steps": [
                "Calculer les coordonnées de $\\overrightarrow{AC}(x_C - x_A ; y_C - y_A)$ et $\\overrightarrow{AD}(x_D - x_A ; y_D - y_A)$.",
                "Calculer le déterminant $\\det(\\overrightarrow{AC}, \\overrightarrow{AD}) = x_{\\overrightarrow{AC}} y_{\\overrightarrow{AD}} - y_{\\overrightarrow{AC}} x_{\\overrightarrow{AD}}$.",
                "Conclure : si le déterminant vaut $0$ (ou $\\overrightarrow{AD} = k\\overrightarrow{AC}$), les points $A, C, D$ sont alignés donc $D \\in (AC)$.",
            ],
            "formula_or_rule": "$\\det(\\vec{u}, \\vec{v}) = x y' - y x' = 0 \\iff \\vec{u}$ et $\\vec{v}$ colinéaires",
            "pitfall": "Ne pas oublier que les deux vecteurs doivent partager un point commun ($A$) pour prouver l'alignement et non un simple parallélisme.",
            "mini_example": "Si $\\overrightarrow{AC}(2;4)$ et $\\overrightarrow{AD}(-1;-2)$, alors $\\det = 2\\times(-2) - 4\\times(-1) = 0$ donc $D \\in (AC)$.",
            "is_custom": False,
        },
        {
            "id": "meth-2",
            "category": "Parallélisme",
            "question": "Comment démontrer que deux droites $(AB)$ et $(CD)$ sont parallèles ?",
            "reflex": "Montrer que les vecteurs directeurs $\\overrightarrow{AB}$ et $\\overrightarrow{CD}$ sont colinéaires.",
            "steps": [
                "Déterminer les coordonnées de $\\overrightarrow{AB}$ et $\\overrightarrow{CD}$.",
                "Vérifier que $\\det(\\overrightarrow{AB}, \\overrightarrow{CD}) = 0$.",
                "Conclure que $(AB) \\parallel (CD)$.",
            ],
            "formula_or_rule": "$(AB) \\parallel (CD) \\iff \\overrightarrow{AB}$ et $\\overrightarrow{CD}$ colinéaires",
            "pitfall": "Ne pas confondre parallélisme (vecteurs colinéaires) et égalité de vecteurs (qui impose en plus même sens et même norme).",
            "mini_example": "$\\overrightarrow{AB}(3;-6)$ et $\\overrightarrow{CD}(-1;2)$ vérifient $3\\times 2 - (-6)\\times(-1) = 0$, donc $(AB) \\parallel (CD)$.",
            "is_custom": False,
        },
        {
            "id": "meth-3",
            "category": "Quadrilatères",
            "question": "Comment démontrer que $ABCD$ est un parallélogramme ?",
            "reflex": "Montrer l'égalité vectorielle $\\overrightarrow{AB} = \\overrightarrow{DC}$ (ou que les diagonales $[AC]$ et $[BD]$ ont le même milieu).",
            "steps": [
                "Calculer les coordonnées de $\\overrightarrow{AB}$ puis celles de $\\overrightarrow{DC}$.",
                "Vérifier l'égalité composante par composante : $x_{\\overrightarrow{AB}} = x_{\\overrightarrow{DC}}$ et $y_{\\overrightarrow{AB}} = y_{\\overrightarrow{DC}}$.",
            ],
            "formula_or_rule": "$ABCD$ parallélogramme $\\iff \\overrightarrow{AB} = \\overrightarrow{DC}$",
            "pitfall": "Attention à l'ordre des lettres ! Écrire $\\overrightarrow{AB} = \\overrightarrow{CD}$ définit le quadrilatère croisé $ABDC$, pas $ABCD$.",
            "mini_example": "Si $\\overrightarrow{AB}(4;1)$ et $\\overrightarrow{DC}(4;1)$, alors $ABCD$ est un parallélogramme.",
            "is_custom": False,
        },
        {
            "id": "meth-4",
            "category": "Orthogonalité",
            "question": "Comment démontrer qu'un triangle $ABC$ est rectangle en $A$ ?",
            "reflex": "Montrer que $\\overrightarrow{AB} \\cdot \\overrightarrow{AC} = 0$ (ou utiliser la réciproque de Pythagore $AB^2 + AC^2 = BC^2$).",
            "steps": [
                "Calculer les coordonnées de $\\overrightarrow{AB}$ et $\\overrightarrow{AC}$ (en partant du sommet suspecté de l'angle droit).",
                "Calculer le produit scalaire $xx' + yy'$.",
                "Conclure : s'il vaut $0$, alors $(AB) \\perp (AC)$ donc $ABC$ est rectangle en $A$.",
            ],
            "formula_or_rule": "$\\vec{u} \\perp \\vec{v} \\iff \\vec{u} \\cdot \\vec{v} = xx' + yy' = 0$",
            "pitfall": "Ne pas confondre la formule du produit scalaire ($xx' + yy'$) avec celle du déterminant ($xy' - yx'$).",
            "mini_example": "$\\overrightarrow{AB}(2;3)$ et $\\overrightarrow{AC}(-3;2)$ donnent $2(-3)+3(2)=0$, donc angle droit en $A$.",
            "is_custom": False,
        },
        {
            "id": "meth-5",
            "category": "Démarche & Rédaction",
            "question": f"Comment structurer une démonstration rigoureuse sur « {topic} » ?",
            "reflex": "Appliquer le triptyque : Hypothèses vérifiées → Propriété / Théorème cité → Conclusion explicite.",
            "steps": [
                "Écrire clairement les données utiles de l'énoncé (« On sait que… »).",
                "Citer nommément la propriété ou formule utilisée (« Or, d'après… »).",
                "Conclure en répondant mot pour mot à la question posée (« Donc… »).",
            ],
            "formula_or_rule": "Données $\\Rightarrow$ Propriété / Formule $\\Rightarrow$ Conclusion",
            "pitfall": "Ne jamais supposer la conclusion dans les hypothèses (raisonnement circulaire) ni omettre les unités.",
            "mini_example": "Vérifier d'abord les hypothèses avant d'appliquer un théorème ou une réciproque.",
            "is_custom": False,
        },
    ]


def get_theme_methodo_cards(
    db: Session,
    *,
    user_id: str,
    theme_id: str,
) -> dict[str, Any]:
    theme = _get_owned_theme(db, user_id=user_id, theme_id=theme_id)
    cards, model_id = _read_saved_blob(theme)
    return {
        "theme_id": theme.id,
        "model_id": model_id,
        "cards": cards,
        "cached": len(cards) > 0,
    }


def generate_theme_methodo_cards(
    db: Session,
    *,
    user_id: str,
    theme_id: str,
    settings: FlashbackSettingsAdapter,
    vertex: VertexGenAiAdapter | None,
    difficulty_level: int = 5,
    force_refresh: bool = False,
) -> dict[str, Any]:
    theme = _get_owned_theme(db, user_id=user_id, theme_id=theme_id)
    existing_cards, existing_model = _read_saved_blob(theme)
    has_non_custom = any(not c.get("is_custom") for c in existing_cards)
    if not force_refresh and has_non_custom:
        return {
            "theme_id": theme.id,
            "model_id": existing_model,
            "cards": existing_cards,
            "cached": True,
        }

    subject = db.scalar(select(Subject).where(Subject.id == theme.subject_id, Subject.user_id == user_id))
    subject_name = subject.name if subject else "Matière générale"

    bundle = compile_theme_context_bundle(
        db,
        user_id=user_id,
        theme_id=theme_id,
        settings=settings,
        focus_query="méthodes démontrer calculer analyser automatismes",
    )
    course_context = (getattr(bundle, "context_markdown", "") or "").strip()
    is_demo_only = vertex is None or (
        settings.demo_mode and getattr(vertex, "_sdk_client", None) is None
    )
    if is_demo_only or not course_context:
        generated = _fallback_methodo_cards(theme.title, subject_name)
        merged = _merge_custom_and_generated(existing_cards, generated)
        model_id = "demo-methodo-neon" if is_demo_only else "fallback-empty-course"
        _persist_blob(db, theme, cards=merged, model_id=model_id)
        return {
            "theme_id": theme.id,
            "model_id": model_id,
            "cards": merged,
            "cached": False,
        }

    sys_prompt = (
        "Tu es un professeur agrégé expert en méthodologie et en création d'AUTOMATISMES cognitifs.\n"
        f"{build_difficulty_10_directive(difficulty_level)}\n"
        "À partir du cours fourni, extrais une banque de 10 à 14 fiches Q/R « Réflexes Méthode » "
        "qui mettent en tête de l'élève les automatismes essentiels du chapitre "
        "(« Si la question demande X → Réflexe immédiat Y »).\n"
        "Exemples d'esprit attendu :\n"
        "- Maths (vecteurs) : « Comment démontrer qu'un point D appartient à la droite (AC) ? » → « Montrer que AC et AD sont colinéaires (det = 0). »\n"
        "- Physique : « Comment déterminer la constante de temps τ graphiquement ? » → « Tracer la tangente à l'origine ou lire l'abscisse à 63 % de la valeur finale. »\n"
        "- Histoire-Géo / Français : « Comment présenter un document ? » → « Réflexe NADS : Nature, Auteur, Date/Contexte, Source/Sujet. »\n"
        "- Langues : « Quand utiliser le Prétérit vs Present Perfect ? » → « Action datée/terminée → Prétérit ; bilan lié au présent → Present Perfect. »\n\n"
        "RÈGLES STRICTES :\n"
        "- Réponds UNIQUEMENT en JSON valide : {\"cards\": [...]}.\n"
        "- Chaque fiche DOIT contenir :\n"
        "  * `id`: \"meth-1\" .. \"meth-14\"\n"
        "  * `category`: étiquette courte de famille de méthodes (ex. \"Alignement\", \"Calcul\", \"Analyse de doc\", \"Rédaction\")\n"
        "  * `question`: question type d'examen/contrôle (« Comment démontrer / calculer / trouver / analyser… ? »), 100 % autonome\n"
        "  * `reflex`: 1 phrase courte, percutante et mémorisable donnant l'automatisme immédiat\n"
        "  * `steps`: liste de 2 à 4 étapes concrètes numérotables pour exécuter la méthode\n"
        "  * `formula_or_rule`: formule clé, théorème ou règle mnémotechnique — ENCADRE TOUJOURS toute formule ou symbole mathématique par `$...$` (ex. `$A(x_A; y_A) \\in \\mathcal{C}_f \\iff f(x_A) = y_A$`), JAMAIS de LaTeX nu sans `$`, jamais d'entités HTML\n"
        "  * `pitfall`: piège classique d'élève à éviter absolument (encadre les formules par `$...$`)\n"
        "  * `mini_example`: micro-exemple chiffré ou concret résolu en 1–2 lignes (encadre les expressions mathématiques par `$...$` ; tu peux inclure un mini-schéma vectoriel `clair-*` si cela éclaire visuellement la méthode)\n"
        "- Couvre TOUTES les méthodes importantes du cours, sans doublon.\n"
        f"{SCIENTIFIC_DIAGRAMS_COMPACT_PROMPT.replace(' ; Exercices interactifs : ```clair-exercise', '')}\n"
        f"{TRIPLE_VERIFICATION_GENERATION_RULE}\n"
    )
    user_msg = (
        f"Matière : {subject_name}\n"
        f"Thème : {theme.title}\n"
        f"Niveau de difficulté visé : {max(1, min(10, int(difficulty_level)))}/10\n\n"
        f"CONTENU DU COURS :\n{course_context[:26_000]}"
    )

    neon_route = ModelRouteDecision(
        model_id=NEON_METHODO_MODEL,
        thinking_budget=1_024,
        temperature=0.35,
        max_output_tokens=6_144,
        use_explicit_context_cache=False,
        rationale="Extraction structurée des réflexes méthodo et automatismes via Gemini 4 Neon.",
    )
    req = GenerationRequest(
        prompt=user_msg,
        system_instruction=sys_prompt,
        response_mime_type="application/json",
    )
    resp = vertex.generate_text(req, neon_route)
    parsed = parse_llm_json_object(resp.text) or {}
    generated = _normalize_cards(parsed.get("cards"))
    if not generated:
        generated = _fallback_methodo_cards(theme.title, subject_name)
    merged = _merge_custom_and_generated(existing_cards, generated)
    model_id = resp.model_id or NEON_METHODO_MODEL
    _persist_blob(db, theme, cards=merged, model_id=model_id)
    return {
        "theme_id": theme.id,
        "model_id": model_id,
        "cards": merged,
        "cached": False,
    }


def add_custom_methodo_card(
    db: Session,
    *,
    user_id: str,
    theme_id: str,
    question: str,
    reflex: str,
    category: str = "Perso",
    steps: list[str] | None = None,
    formula_or_rule: str = "",
    pitfall: str = "",
    mini_example: str = "",
) -> dict[str, Any]:
    theme = _get_owned_theme(db, user_id=user_id, theme_id=theme_id)
    existing, model_id = _read_saved_blob(theme)
    clean_q = question.strip()[:260]
    clean_r = reflex.strip()[:500]
    if len(clean_q) < 3 or len(clean_r) < 2:
        raise ValueError("La question et le réflexe méthode sont obligatoires.")

    new_card: dict[str, Any] = {
        "id": f"custom-{uuid.uuid4().hex[:8]}",
        "category": (category or "Perso").strip()[:60] or "Perso",
        "question": clean_q,
        "reflex": clean_r,
        "steps": [s.strip()[:240] for s in (steps or []) if s and s.strip()][:5],
        "formula_or_rule": formula_or_rule.strip()[:320],
        "pitfall": pitfall.strip()[:300],
        "mini_example": mini_example.strip()[:480],
        "is_custom": True,
    }
    updated = [new_card, *existing][:40]
    _persist_blob(db, theme, cards=updated, model_id=model_id)
    return {
        "theme_id": theme.id,
        "model_id": model_id,
        "cards": updated,
        "cached": True,
    }


def delete_methodo_card(
    db: Session,
    *,
    user_id: str,
    theme_id: str,
    card_id: str,
) -> dict[str, Any]:
    theme = _get_owned_theme(db, user_id=user_id, theme_id=theme_id)
    existing, model_id = _read_saved_blob(theme)
    updated = [c for c in existing if str(c.get("id")) != card_id]
    _persist_blob(db, theme, cards=updated, model_id=model_id)
    return {
        "theme_id": theme.id,
        "model_id": model_id,
        "cards": updated,
        "cached": True,
    }


def export_methodo_cards_to_flashcards(
    db: Session,
    *,
    user_id: str,
    theme_id: str,
    card_ids: list[str] | None = None,
) -> dict[str, Any]:
    theme = _get_owned_theme(db, user_id=user_id, theme_id=theme_id)
    saved_cards, _ = _read_saved_blob(theme)
    if card_ids:
        wanted = set(card_ids)
        targets = [c for c in saved_cards if str(c.get("id")) in wanted]
    else:
        targets = saved_cards
    if not targets:
        return {"created_count": 0, "skipped_count": 0}

    existing_fronts = {
        re.sub(r"\s+", " ", (row or "").strip().casefold())
        for row in db.scalars(
            select(Flashcard.front_markdown).where(
                Flashcard.user_id == user_id,
                Flashcard.theme_id == theme_id,
            )
        ).all()
    }

    fc_set = FlashcardSet(
        user_id=user_id,
        theme_id=theme_id,
        label=f"Automatismes Méthodo — {theme.title[:80]}",
        difficulty_tier="medium",
    )
    db.add(fc_set)
    db.flush()

    created = 0
    skipped = 0
    for item in targets:
        front = f"[Méthodo · {item.get('category', 'Réflexe')}] {item['question']}".strip()
        norm_front = re.sub(r"\s+", " ", front.casefold())
        if norm_front in existing_fronts:
            skipped += 1
            continue
        existing_fronts.add(norm_front)

        back_parts = [f"**Réflexe immédiat :** {item['reflex']}"]
        if item.get("formula_or_rule"):
            back_parts.append(f"**Règle / Formule :** {item['formula_or_rule']}")
        steps = item.get("steps") or []
        if steps:
            back_parts.append("**Étapes :**\n" + "\n".join(f"{i}. {s}" for i, s in enumerate(steps, 1)))
        if item.get("pitfall"):
            back_parts.append(f"**Piège à éviter :** {item['pitfall']}")
        if item.get("mini_example"):
            back_parts.append(f"**Exemple :** {item['mini_example']}")

        card = Flashcard(
            user_id=user_id,
            theme_id=theme_id,
            set_id=fc_set.id,
            card_kind="standard",
            front_markdown=front,
            back_markdown="\n\n".join(back_parts),
            difficulty_tier="medium",
        )
        db.add(card)
        created += 1

    if created == 0:
        db.delete(fc_set)
    db.commit()
    return {"created_count": created, "skipped_count": skipped}
