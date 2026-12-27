"""Moteur Sprout « Synthèse Vrai / Faux (20 questions) » généré par Gemini 4 Neon High."""

from __future__ import annotations

from typing import Any, Literal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.flashback.ai import (
    GenerationRequest,
    ModelRouteDecision,
    ModelRouter,
    VertexGenAiAdapter,
)
from app.flashback.ai.clair_adapter import strip_thinking_tags
from app.flashback.ai.json_utils import parse_llm_json_object
from app.flashback.config import AppSettings
from app.flashback.context_bundle import compile_theme_context_bundle
from app.flashback.models import FbSubject, FbTheme, utc_now
from app.flashback.personas_chat import _load_profile_xml
from app.flashback.workshop_text_hygiene import strip_llm_reasoning_leaks
from app.offline_mode import assert_online_provider

SynthesisDifficulty = Literal["decouverte", "approfondi", "exigeant", "boss"]

VALID_DIFFICULTIES: tuple[SynthesisDifficulty, ...] = (
    "decouverte",
    "approfondi",
    "exigeant",
    "boss",
)

TOTAL_QUESTIONS = 20
BATCH_SIZE = 5
TOTAL_BATCHES = 4
NEON_HIGH_THINKING_BUDGET = 12_288  # > 8192 => reasoning_effort="high" dans clair_adapter.py

_DIFFICULTY_RUBRICS: dict[SynthesisDifficulty, dict[str, str]] = {
    "decouverte": {
        "label": "Socle & Vigilance",
        "instruction": (
            "Niveau 1 — SOCLE & VIGILANCE : vérifie la compréhension active des définitions, "
            "des mécanismes centraux et des relations cause/conséquence du cours. "
            "Zéro question triviale de pur recopiage : reformule les notions pour vérifier si "
            "l'élève a vraiment compris le sens et ne confond pas deux termes voisins."
        ),
    },
    "approfondi": {
        "label": "Pièges & Nuances",
        "instruction": (
            "Niveau 2 — PIÈGES & NUANCES : traque les fausses intuitions, les généralisations abusives "
            "(« toujours », « jamais », « uniquement »), les inversions cause/effet et les conditions "
            "d'application oubliées. Chaque affirmation doit faire hésiter un élève qui n'a lu le cours "
            "qu'en diagonale et l'obliger à revérifier un passage précis."
        ),
    },
    "exigeant": {
        "label": "Retranchements",
        "instruction": (
            "Niveau 3 — RETRANCHEMENTS : pousse l'élève dans ses retranchements avec des cas limites, "
            "des contre-exemples subtils, des liens transversaux entre plusieurs parties du cours "
            "et des raisonnements en 2 étapes où l'intuition immédiate induit en erreur. "
            "Une lecture superficielle doit échouer : il faut relire et raisonner."
        ),
    },
    "boss": {
        "label": "Épreuve critique",
        "instruction": (
            "Niveau 4 — ÉPREUVE CRITIQUE (ORAL / CONCOURS) : niveau maximal d'exigence conceptuelle. "
            "Teste les limites de validité des modèles, les exceptions fines, les nuances terminologiques "
            "décisives et les conséquences indirectes du cours. Chaque affirmation doit être d'une rigueur "
            "irréprochable (strictement vraie ou strictement fausse selon le cours, jamais ambiguë) tout "
            "en poussant l'élève à douter et à relire le cours mot pour mot."
        ),
    },
}

_BATCH_ANGLES: dict[int, str] = {
    1: "Lot 1/4 (Q1–Q5) : définitions fines, confusions de vocabulaire et hypothèses/conditions nécessaires.",
    2: "Lot 2/4 (Q6–Q10) : mécanismes, chaînes cause→conséquence, inversions piégeuses et rôle de chaque élément.",
    3: "Lot 3/4 (Q11–Q15) : cas limites, contre-exemples, exceptions et affirmations avec quantificateurs (« toujours », « uniquement »).",
    4: "Lot 4/4 (Q16–Q20) : synthèse transversale reliant plusieurs parties du cours, transferts à une situation nouvelle et bilans critiques.",
}


def _clean(raw: Any, max_len: int = 800) -> str:
    txt = strip_llm_reasoning_leaks(strip_thinking_tags(str(raw or "").strip()))
    return txt[:max_len]


def _ensure_user_theme(db: Session, *, user_id: str, theme_id: str) -> FbTheme:
    theme = db.execute(
        select(FbTheme).where(
            FbTheme.id == theme_id,
            FbTheme.user_id == user_id,
            FbTheme.deleted_at.is_(None),
        )
    ).scalar_one_or_none()
    if theme is None:
        raise LookupError("Thème introuvable.")
    return theme


def _normalize_question(raw: Any, *, idx: int) -> dict[str, Any] | None:
    if not isinstance(raw, dict):
        return None
    statement = _clean(raw.get("statement"), 420)
    if len(statement) < 12:
        return None
    raw_is_true = raw.get("is_true")
    if isinstance(raw_is_true, bool):
        is_true = raw_is_true
    elif isinstance(raw_is_true, str):
        low = raw_is_true.strip().lower()
        if low in {"true", "vrai", "oui", "1"}:
            is_true = True
        elif low in {"false", "faux", "non", "0"}:
            is_true = False
        else:
            return None
    else:
        return None

    return {
        "id": _clean(raw.get("id"), 24) or f"q{idx}",
        "index": idx,
        "statement": statement,
        "is_true": is_true,
        "angle": _clean(raw.get("angle"), 64) or "Réflexion critique",
        "reread_cue": _clean(raw.get("reread_cue"), 260)
        or "Relis attentivement le passage du cours correspondant avant de trancher.",
        "explanation": _clean(raw.get("explanation"), 640)
        or "Vérifie la définition et les conditions exactes énoncées dans le cours.",
        "trap_or_nuance": _clean(raw.get("trap_or_nuance"), 340),
        "course_reference": _clean(raw.get("course_reference"), 180)
        or "Section principale du cours",
        "reflection_prompt": _clean(raw.get("reflection_prompt"), 260),
    }


def _normalize_store(raw: Any, *, theme_title: str) -> dict[str, Any]:
    by_diff: dict[str, Any] = {}
    if isinstance(raw, dict):
        src = raw.get("by_difficulty") if isinstance(raw.get("by_difficulty"), dict) else {}
        for diff in VALID_DIFFICULTIES:
            entry = src.get(diff)
            if not isinstance(entry, dict):
                continue
            raw_qs = entry.get("questions") if isinstance(entry.get("questions"), list) else []
            qs: list[dict[str, Any]] = []
            for item in raw_qs[:TOTAL_QUESTIONS]:
                norm = _normalize_question(item, idx=len(qs) + 1)
                if norm is not None:
                    norm["id"] = f"{diff}-q{len(qs) + 1}"
                    norm["index"] = len(qs) + 1
                    qs.append(norm)
            by_diff[diff] = {
                "difficulty": diff,
                "label": _DIFFICULTY_RUBRICS[diff]["label"],
                "theme_title": _clean(entry.get("theme_title"), 200) or theme_title,
                "model_id": _clean(entry.get("model_id"), 80) or "google/gemini-helium",
                "reasoning_effort": _clean(entry.get("reasoning_effort"), 24) or "high",
                "target_count": TOTAL_QUESTIONS,
                "questions": qs,
                "updated_at": str(entry.get("updated_at") or utc_now().isoformat()),
            }
    return {"by_difficulty": by_diff}


def _build_demo_batch(
    *,
    theme_title: str,
    difficulty: SynthesisDifficulty,
    batch_index: int,
) -> list[dict[str, Any]]:
    start = (batch_index - 1) * BATCH_SIZE + 1
    diff_label = _DIFFICULTY_RUBRICS[difficulty]["label"]
    angles = [
        "Piège classique",
        "Condition limite",
        "Nuance de définition",
        "Lien inter-notions",
        "Contre-intuition",
    ]
    # Alternance non prévisible équilibrée Vrai/Faux sur 20 questions
    truth_pattern = [
        False, True, False, True, True,
        True, False, True, False, False,
        False, True, True, False, True,
        True, False, False, True, False,
    ]
    items: list[dict[str, Any]] = []
    for offset in range(BATCH_SIZE):
        q_num = start + offset
        is_true = truth_pattern[(q_num - 1) % len(truth_pattern)]
        angle = angles[(q_num - 1) % len(angles)]
        if is_true:
            stmt = (
                f"[{diff_label} · #{q_num}] Dans « {theme_title} », la validité du mécanisme principal "
                f"dépend de conditions précises décrites dans le cours et ne peut pas être réduite à une simple corrélation."
            )
            expl = (
                f"C'est VRAI : dans « {theme_title} », le cours insiste sur les conditions exactes "
                "qui distinguent un véritable lien causal d'une simple coïncidence observée."
            )
            trap = "L'hésitation vient souvent du fait qu'on cherche un piège là où l'énoncé formule une nuance rigoureuse."
        else:
            stmt = (
                f"[{diff_label} · #{q_num}] Dans « {theme_title} », la règle générale s'applique toujours "
                f"à l'identique sans aucune exception ni condition préalable."
            )
            expl = (
                f"C'est FAUX : le mot « toujours » rend l'affirmation abusive. Le cours précise des limites "
                f"d'application et des conditions indispensables pour « {theme_title} »."
            )
            trap = "Les quantificateurs absolus (« toujours », « uniquement », « jamais ») masquent souvent une condition oubliée."
        items.append(
            {
                "id": f"{difficulty}-q{q_num}",
                "index": q_num,
                "statement": stmt,
                "is_true": is_true,
                "angle": angle,
                "reread_cue": f"Relis la partie du cours sur « {theme_title} » consacrée aux conditions et exceptions (repère #{q_num}).",
                "explanation": expl,
                "trap_or_nuance": trap,
                "course_reference": f"Cours « {theme_title} » — Conditions et mécanismes clés",
                "reflection_prompt": "Peux-tu citer un contre-exemple concret tiré du cours qui illustre cette limite ?",
            }
        )
    return items


def build_neon_high_route(settings: AppSettings) -> ModelRouteDecision:
    """Construit la route explicite Gemini 4 Neon High (`thinking_budget > 8192` => `reasoning_effort='high'`)."""
    router = ModelRouter(settings)
    return ModelRouteDecision(
        model_id=router._resolve_model_alias(settings.standard_flash_model),
        thinking_budget=NEON_HIGH_THINKING_BUDGET,
        temperature=0.35,
        max_output_tokens=12_288,
        use_explicit_context_cache=False,
        rationale="Synthèse Vrai/Faux exigeante (20 questions) via Gemini Helium (High ; IA+ sur demande).",
    )


def get_theme_synthesis_tf(
    db: Session,
    *,
    user_id: str,
    theme_id: str,
) -> dict[str, Any]:
    theme = _ensure_user_theme(db, user_id=user_id, theme_id=theme_id)
    store = _normalize_store(theme.synthesis_tf_json, theme_title=theme.title)
    return {
        "theme_id": theme.id,
        "theme_title": theme.title,
        **store,
    }


def generate_theme_synthesis_tf(
    db: Session,
    *,
    user_id: str,
    theme_id: str,
    settings: AppSettings,
    vertex: VertexGenAiAdapter,
    difficulty: SynthesisDifficulty = "approfondi",
    batch_index: int = 1,
    force: bool = False,
) -> dict[str, Any]:
    if difficulty not in VALID_DIFFICULTIES:
        difficulty = "approfondi"
    batch_idx = max(1, min(TOTAL_BATCHES, int(batch_index or 1)))

    theme = _ensure_user_theme(db, user_id=user_id, theme_id=theme_id)
    store = _normalize_store(theme.synthesis_tf_json, theme_title=theme.title)
    existing_entry = store["by_difficulty"].get(difficulty)
    existing_qs: list[dict[str, Any]] = (
        []
        if (force and batch_idx == 1)
        else list(existing_entry.get("questions") or [])
        if isinstance(existing_entry, dict)
        else []
    )

    target_after_batch = batch_idx * BATCH_SIZE
    if not force and len(existing_qs) >= target_after_batch:
        return {
            "theme_id": theme.id,
            "theme_title": theme.title,
            "difficulty": difficulty,
            "batch_index": batch_idx,
            "total_batches": TOTAL_BATCHES,
            "generated_now": 0,
            "cached": True,
            **store,
        }

    if settings.demo_mode:
        new_qs = _build_demo_batch(
            theme_title=theme.title,
            difficulty=difficulty,
            batch_index=batch_idx,
        )
        route_model = "google/gemini-helium"
    else:
        assert_online_provider(settings.clair_settings, feature="la synthèse Vrai/Faux")
        subject = db.execute(
            select(FbSubject).where(FbSubject.id == theme.subject_id, FbSubject.user_id == user_id)
        ).scalar_one_or_none()
        subject_name = subject.name if subject is not None else "Cours"
        bundle = compile_theme_context_bundle(
            db,
            user_id=user_id,
            theme_id=theme_id,
            settings=settings,
            focus_query="",
        )
        course_excerpt = (bundle.context_markdown or "")[:28_000]
        profile_xml = _load_profile_xml(db, user_id=user_id)
        rubric = _DIFFICULTY_RUBRICS[difficulty]
        batch_angle = _BATCH_ANGLES[batch_idx]

        already_block = ""
        if existing_qs:
            lines = [f"- ({'VRAI' if q['is_true'] else 'FAUX'}) {q['statement']}" for q in existing_qs]
            true_count = sum(1 for q in existing_qs if q["is_true"])
            false_count = len(existing_qs) - true_count
            already_block = (
                f"\nAFFIRMATIONS DÉJÀ GÉNÉRÉES DANS CE NIVEAU ({len(existing_qs)} au total : "
                f"{true_count} VRAI, {false_count} FAUX) — NE JAMAIS RÉPÉTER NI REFORMULER :\n"
                + "\n".join(lines)
                + "\n"
            )

        route = build_neon_high_route(settings)
        route_model = route.model_id

        system_instruction = (
            "Tu es un professeur exigeant et brillant, spécialiste de l'évaluation diagnostique "
            "et de la réflexion critique (apprentissage actif par difficultés désirables). "
            "Tu conçois des affirmations Vrai/Faux de très haute qualité qui poussent l'élève "
            "dans ses retranchements, le forcent à relire le cours et à s'interroger en profondeur. "
            "Réponds UNIQUEMENT en JSON valide (objet contenant la clé `questions`). "
            "Zéro préambule, zéro markdown hors JSON, zéro marqueur interne du type [chunk_1] ou [source_2]."
        )

        prompt = (
            f"Matière : {subject_name}\n"
            f"Thème / Cours : {theme.title}\n"
            f"{profile_xml}\n\n"
            f"CONSIGNE DE DIFFICULTÉ :\n{rubric['instruction']}\n\n"
            f"ANGLE DE CE LOT ({BATCH_SIZE} questions exactement) :\n{batch_angle}\n"
            f"{already_block}\n"
            f"CONTENU COMPLET DU COURS :\n{course_excerpt}\n\n"
            f"Produis EXACTEMENT {BATCH_SIZE} nouvelles affirmations Vrai/Faux inédites en JSON :\n"
            "{\n"
            '  "questions": [\n'
            "    {\n"
            '      "statement": "Affirmation autonome, précise et exigeante (1 à 2 phrases, LaTeX $...$ autorisé).",\n'
            '      "is_true": true,\n'
            '      "angle": "Piège classique | Condition limite | Nuance de définition | Lien inter-notions | Contre-intuition",\n'
            '      "reread_cue": "Indice court qui indique QUEL passage/notion du cours relire pour vérifier, SANS dévoiler si c\'est vrai ou faux.",\n'
            '      "explanation": "Explication rigoureuse et complète (2 à 4 phrases) ancrée dans le cours.",\n'
            '      "trap_or_nuance": "Quelle fausse intuition ou quel piège mental cette question teste.",\n'
            '      "course_reference": "Nom explicite de la partie/notion du cours à relire (langage naturel uniquement).",\n'
            '      "reflection_prompt": "Une courte question ouverte pour prolonger la réflexion après correction."\n'
            "    }\n"
            "  ]\n"
            "}\n"
            "RÈGLES STRICTES :\n"
            "1. Équilibre Vrai / Faux : sur ce lot de 5, mets 2 VRAI + 3 FAUX ou 3 VRAI + 2 FAUX, dans un ordre non prévisible.\n"
            "2. Rigueur absolue : chaque affirmation doit être indubitablement VRAIE ou indubitablement FAUSSE d'après le cours (aucune ambiguïté de formulation, pas de double négation artificielle).\n"
            "3. Autosuffisance : jamais de « dans l'exemple ci-dessus » ou « cette formule » sans nommer la notion.\n"
            "4. `reread_cue` ne doit JAMAIS spoiler la réponse (ne dis pas « car c'est faux » ni ne donne la conclusion).\n"
        )

        result = vertex.generate_text(
            GenerationRequest(
                prompt=prompt,
                system_instruction=system_instruction,
                response_mime_type="application/json",
            ),
            route,
        )
        parsed = parse_llm_json_object(result.text)
        raw_list = parsed.get("questions") if isinstance(parsed, dict) else None
        new_qs = []
        if isinstance(raw_list, list):
            seen_norm = {q["statement"].strip().lower() for q in existing_qs}
            for item in raw_list:
                norm = _normalize_question(item, idx=len(existing_qs) + len(new_qs) + 1)
                if norm is None:
                    continue
                key = norm["statement"].strip().lower()
                if key in seen_norm:
                    continue
                seen_norm.add(key)
                new_qs.append(norm)
                if len(new_qs) >= BATCH_SIZE:
                    break

    merged_qs = (existing_qs + new_qs)[:TOTAL_QUESTIONS]
    for idx, q in enumerate(merged_qs, start=1):
        q["index"] = idx
        q["id"] = f"{difficulty}-q{idx}"

    store["by_difficulty"][difficulty] = {
        "difficulty": difficulty,
        "label": _DIFFICULTY_RUBRICS[difficulty]["label"],
        "theme_title": theme.title,
        "model_id": route_model,
        "reasoning_effort": "high",
        "target_count": TOTAL_QUESTIONS,
        "questions": merged_qs,
        "updated_at": utc_now().isoformat(),
    }

    theme.synthesis_tf_json = store
    db.add(theme)
    db.commit()

    return {
        "theme_id": theme.id,
        "theme_title": theme.title,
        "difficulty": difficulty,
        "batch_index": batch_idx,
        "total_batches": TOTAL_BATCHES,
        "generated_now": len(new_qs),
        "cached": False,
        **store,
    }
