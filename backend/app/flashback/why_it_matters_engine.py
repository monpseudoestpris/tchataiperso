"""Moteur Sprout « À quoi ça sert ? » + « Grosse analogie » pour les thèmes du Studio Cours."""

from __future__ import annotations

from typing import Any, Literal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.flashback.ai import (
    AiTaskKind,
    DifficultyTier,
    GenerationRequest,
    ModelRouteDecision,
    ModelRouter,
    SubjectDomainHint,
    VertexGenAiAdapter,
)
from app.flashback.ai.clair_adapter import strip_thinking_tags
from app.flashback.ai.json_utils import parse_llm_json_object
from app.flashback.config import AppSettings
from app.flashback.context_bundle import compile_theme_context_bundle
from app.flashback.models import CourseMode, FbSubject, FbTheme, utc_now
from app.flashback.personas_chat import _load_profile_xml
from app.flashback.workshop_text_hygiene import strip_llm_reasoning_leaks
from app.offline_mode import assert_online_provider


def _clean(raw: Any, max_len: int = 1200) -> str:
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


def _normalize_payload(raw: Any, *, theme_title: str, personalized_interest: str = "") -> dict[str, Any]:
    data = raw if isinstance(raw, dict) else {}

    uses_out: list[dict[str, Any]] = []
    raw_uses = data.get("real_world_uses")
    if isinstance(raw_uses, list):
        for item in raw_uses[:4]:
            if not isinstance(item, dict):
                continue
            title = _clean(item.get("title"), 120)
            detail = _clean(item.get("detail"), 420)
            if title and detail:
                uses_out.append(
                    {
                        "domain": _clean(item.get("domain"), 60) or "En vrai",
                        "title": title,
                        "detail": detail,
                        "personalized": bool(item.get("personalized", False)),
                    }
                )

    next_raw = data.get("for_whats_next") if isinstance(data.get("for_whats_next"), dict) else {}
    for_whats_next = {
        "unlocks_chapters": _clean(next_raw.get("unlocks_chapters"), 360),
        "typical_exam_question": _clean(next_raw.get("typical_exam_question"), 360),
        "honest_note": _clean(next_raw.get("honest_note"), 300),
    }

    analogies_out: list[dict[str, Any]] = []
    raw_analogies = data.get("big_analogies")
    if isinstance(raw_analogies, list):
        for item in raw_analogies[:3]:
            if not isinstance(item, dict):
                continue
            title = _clean(item.get("title"), 120)
            story = _clean(item.get("story"), 700)
            if not (title and story):
                continue
            mapping_out: list[dict[str, str]] = []
            raw_map = item.get("mapping")
            if isinstance(raw_map, list):
                for pair in raw_map[:5]:
                    if isinstance(pair, dict):
                        img_part = _clean(pair.get("image_part") or pair.get("image"), 120)
                        concept = _clean(pair.get("course_concept") or pair.get("concept"), 160)
                        if img_part and concept:
                            mapping_out.append({"image_part": img_part, "course_concept": concept})
            analogies_out.append(
                {
                    "title": title,
                    "story": story,
                    "mapping": mapping_out,
                }
            )

    return {
        "theme_title": theme_title,
        "problem_without_course": _clean(data.get("problem_without_course"), 500),
        "real_world_uses": uses_out,
        "fun_fact_anecdote": _clean(data.get("fun_fact_anecdote"), 420),
        "for_whats_next": for_whats_next,
        "big_analogies": analogies_out,
        "personalized_interest": _clean(data.get("personalized_interest"), 80) or personalized_interest,
        "updated_at": str(data.get("updated_at") or utc_now().isoformat()),
    }


def _build_demo_payload(*, theme_title: str, interest: str) -> dict[str, Any]:
    pers_title = f"Dans l'univers « {interest} »" if interest else "Dans la tech du quotidien"
    pers_detail = (
        f"En {interest}, la mécanique de « {theme_title} » tourne en coulisses pour prévoir un résultat "
        "avant d'agir au lieu de tâtonner au hasard."
        if interest
        else f"Les moteurs de jeu vidéo, la météo et la compression de fichiers s'appuient sur des règles issues de « {theme_title} »."
    )
    return _normalize_payload(
        {
            "problem_without_course": (
                f"Sans « {theme_title} », tu peux observer ce qui se passe après coup, mais tu es incapable "
                "de prévoir ce qui va se passer à l'étape précise suivante sans tout recommencer à la main."
            ),
            "real_world_uses": [
                {
                    "domain": interest or "Tech & Quotidien",
                    "title": pers_title,
                    "detail": pers_detail,
                    "personalized": bool(interest),
                },
                {
                    "domain": "Vie réelle",
                    "title": "Éviter les fausses intuitions",
                    "detail": (
                        f"Ce chapitre donne un modèle fiable pour trancher vite sur « {theme_title} » "
                        "là où le simple bon sens se trompe 9 fois sur 10."
                    ),
                    "personalized": False,
                },
            ],
            "fun_fact_anecdote": (
                f"Ah tiens ! Plusieurs avancées modernes inattendues (capteurs, imagerie ou algorithmes) "
                f"réutilisent exactement la même logique de base que « {theme_title} »."
            ),
            "for_whats_next": {
                "unlocks_chapters": f"Prérequis direct pour les chapitres d'application et de synthèse qui suivent « {theme_title} ».",
                "typical_exam_question": (
                    f"« À partir d'une situation concrète liée à {theme_title}, identifie le mécanisme en jeu et justifie le résultat. »"
                ),
                "honest_note": "Même si la notation semble académique au début, c'est le socle réutilisé dans les exercices suivants.",
            },
            "big_analogies": [
                {
                    "title": "Le tableau de bord d'une voiture",
                    "story": (
                        f"Imagine que « {theme_title} » soit le tableau de bord complet d'une voiture : "
                        "au lieu de deviner à l'oreille si tu vas trop vite ou si le réservoir est vide, "
                        "chaque aiguille traduit instantanément ce qui se passe sous le capot en une info simple."
                    ),
                    "mapping": [
                        {"image_part": "Les aiguilles du tableau de bord", "course_concept": f"Les grandeurs clés de {theme_title}"},
                        {"image_part": "La mécanique sous le capot", "course_concept": "La règle ou loi du cours"},
                        {"image_part": "Anticiper un freinage", "course_concept": "Prévoir le résultat d'un exercice"},
                    ],
                },
                {
                    "title": "Une recette de cuisine réglée au gramme près",
                    "story": (
                        "Si tu doubles un ingrédient sans ajuster le reste, le gâteau rate. "
                        f"Le cours sur « {theme_title} » te donne exactement la règle de proportion pour que tout reste équilibré."
                    ),
                    "mapping": [
                        {"image_part": "Les ingrédients de départ", "course_concept": "Les données de l'énoncé"},
                        {"image_part": "L'équilibre de la recette", "course_concept": "La relation centrale du chapitre"},
                    ],
                },
            ],
            "personalized_interest": interest,
        },
        theme_title=theme_title,
        personalized_interest=interest,
    )


def _build_prompt(
    *,
    subject_name: str,
    theme_title: str,
    native_language: str,
    course_excerpt: str,
    profile_xml: str,
    primary_interest: str,
) -> str:
    interest_hint = (
        f"- PERSONNALISATION : l'élève s'intéresse à « {primary_interest} ». "
        "Si c'est naturel (sans forcer ni inventer), consacre UNE des cartes `real_world_uses` "
        f"à un vrai lien concret avec « {primary_interest} » (`personalized: true`, `personalized_interest: \"{primary_interest}\"`)."
        if primary_interest
        else "- Aucun centre d'intérêt particulier renseigné : choisis les exemples réels les plus frappants et actuels."
    )
    return (
        "Tu es un pédagogue brillant, direct et anti-bullshit. Tu crées la carte compacte « À quoi ça sert ? » "
        "en haut d'un cours, lisible en **20 à 30 secondes maximum**.\n"
        f"Matière : {subject_name or 'Générale'} · Thème : {theme_title} · Langue : {native_language}.\n\n"
        "RÈGLES STRICTES (ZÉRO CLICHÉ DE MANUEL SCOLAIRE) :\n"
        "- INTERDIT les clichés creux du type « sert à construire des ponts » ou « est utile dans la vie de tous les jours ».\n"
        "- 1. `problem_without_course` (2 à 3 phrases max) : commence par la FRUSTRATION ou la LIMITE concrète que ce cours vient résoudre, "
        "pour créer un manque cognitif immédiat.\n"
        "- 2. `real_world_uses` (2 à 3 cartes courtes, 1–2 phrases max chacune) : où cette notion tourne réellement en coulisses "
        "(tech, jeu vidéo, médecine, météo, compression JPEG, finance, droit, quotidien concret).\n"
        f"{interest_hint}\n"
        "- 3. `fun_fact_anecdote` (1–2 phrases max) : UNE anecdote « Ah tiens ! » contre-intuitive qui marque l'esprit.\n"
        "- 4. `for_whats_next` : sois pragmatique et honnête — `unlocks_chapters` (prérequis direct pour la suite), "
        "`typical_exam_question` (exemple d'énoncé de contrôle résolu grâce à ce cours), "
        "`honest_note` (si c'est surtout un tremplin académique, dis-le franchement !).\n"
        "- 5. `big_analogies` (1 à 2 GROSSES ANALOGIES très imagées, zéro jargon) : explique simplement tout le cœur du cours "
        "avec 1 ou 2 grandes images concrètes et mémorables (`title`, `story` en 3–4 phrases max, `mapping` de 2–4 paires `image_part → course_concept`).\n\n"
        f"Profil élève :\n{profile_xml}\n\n"
        "Réponds UNIQUEMENT en JSON strict respectant exactement cette structure :\n"
        '{"problem_without_course": "...", '
        '"real_world_uses": [{"domain": "...", "title": "...", "detail": "...", "personalized": false}], '
        '"fun_fact_anecdote": "...", '
        '"for_whats_next": {"unlocks_chapters": "...", "typical_exam_question": "...", "honest_note": "..."}, '
        '"big_analogies": [{"title": "...", "story": "...", "mapping": [{"image_part": "...", "course_concept": "..."}]}], '
        '"personalized_interest": ""}\n\n'
        f"Contenu du cours de référence :\n{course_excerpt}"
    )


def get_theme_why_it_matters(
    db: Session,
    *,
    user_id: str,
    theme_id: str,
) -> dict[str, Any]:
    """Lecture instantanée (0 ms, actif hors-ligne) de la carte « À quoi ça sert ? » persistée sur le thème."""
    theme = _ensure_user_theme(db, user_id=user_id, theme_id=theme_id)
    cached = theme.why_it_matters_json if isinstance(theme.why_it_matters_json, dict) else None
    return {
        "theme_id": theme.id,
        "cached": cached is not None,
        "data": _normalize_payload(cached, theme_title=theme.title) if cached else None,
    }


WhySectionKind = Literal["all", "problem", "real", "next", "analogy"]


def _build_section_prompt(
    *,
    section: WhySectionKind,
    subject_name: str,
    theme_title: str,
    native_language: str,
    course_excerpt: str,
    profile_xml: str,
    primary_interest: str,
) -> str:
    if section == "all":
        return _build_prompt(
            subject_name=subject_name,
            theme_title=theme_title,
            native_language=native_language,
            course_excerpt=course_excerpt,
            profile_xml=profile_xml,
            primary_interest=primary_interest,
        )
    header = (
        "Tu es un pédagogue brillant, direct et anti-bullshit (zéro cliché de manuel scolaire).\n"
        f"Matière : {subject_name or 'Générale'} · Thème : {theme_title} · Langue : {native_language}.\n\n"
    )
    if section == "problem":
        return (
            header
            + "MISSION : rédige uniquement `problem_without_course` (2 à 3 phrases courtes max, lisible en 8 secondes) "
            "décrivant la FRUSTRATION ou la LIMITE concrète que ce cours vient résoudre, pour créer un manque cognitif immédiat.\n"
            'Réponds UNIQUEMENT en JSON strict : {"problem_without_course": "..."}\n\n'
            f"Cours :\n{course_excerpt}"
        )
    if section == "real":
        interest_hint = (
            f"Personnalise UNE des cartes autour de « {primary_interest} » si c'est naturel (`personalized: true`, `personalized_interest: \"{primary_interest}\"`)."
            if primary_interest
            else ""
        )
        return (
            header
            + "MISSION : donne 2 à 3 usages réels terre-à-terre (`real_world_uses`, 1–2 phrases max chacun, où cette notion tourne réellement en coulisses) "
            "+ 1 anecdote contre-intuitive `fun_fact_anecdote` (« Ah tiens ! »). "
            f"{interest_hint}\n"
            f"Profil élève :\n{profile_xml}\n\n"
            'Réponds UNIQUEMENT en JSON strict : {"real_world_uses": [{"domain": "...", "title": "...", "detail": "...", "personalized": false}], '
            '"fun_fact_anecdote": "...", "personalized_interest": ""}\n\n'
            f"Cours :\n{course_excerpt}"
        )
    if section == "next":
        return (
            header
            + "MISSION : sois pragmatique et honnête pour le contrôle / la suite (`for_whats_next`) :\n"
            "- `unlocks_chapters` : ce que ça débloque directement (prérequis pour quel chapitre).\n"
            "- `typical_exam_question` : un exemple concret de question de contrôle résolue grâce à ce cours.\n"
            "- `honest_note` : note franche si c'est surtout un outil tremplin académique.\n"
            'Réponds UNIQUEMENT en JSON strict : {"for_whats_next": {"unlocks_chapters": "...", "typical_exam_question": "...", "honest_note": "..."}}\n\n'
            f"Cours :\n{course_excerpt}"
        )
    return (
        header
        + "MISSION : explique simplement tout le cœur du cours avec **1 à 2 GROSSES ANALOGIES** très imagées et mémorables (`big_analogies`), "
        "zéro jargon, en 3–4 phrases chacune + 2 à 4 correspondances `image_part → course_concept`.\n"
        f"Profil élève :\n{profile_xml}\n\n"
        'Réponds UNIQUEMENT en JSON strict : {"big_analogies": [{"title": "...", "story": "...", '
        '"mapping": [{"image_part": "...", "course_concept": "..."}]}]}\n\n'
        f"Cours :\n{course_excerpt}"
    )


def _has_section(data: dict[str, Any], section: WhySectionKind) -> bool:
    if section == "problem":
        return bool(data.get("problem_without_course"))
    if section == "real":
        return bool(data.get("real_world_uses"))
    if section == "next":
        nxt = data.get("for_whats_next") or {}
        return bool(nxt.get("unlocks_chapters") or nxt.get("typical_exam_question"))
    if section == "analogy":
        return bool(data.get("big_analogies"))
    return bool(
        data.get("problem_without_course")
        and data.get("real_world_uses")
        and data.get("big_analogies")
    )


def generate_theme_why_it_matters(
    db: Session,
    *,
    user_id: str,
    theme_id: str,
    settings: AppSettings,
    vertex: VertexGenAiAdapter,
    force: bool = False,
    section: WhySectionKind = "all",
) -> dict[str, Any]:
    """Génère (en entier ou onglet par onglet avec Gemini 4 Neon) et persiste `fb_themes.why_it_matters_json`."""
    theme = _ensure_user_theme(db, user_id=user_id, theme_id=theme_id)
    existing_raw = dict(theme.why_it_matters_json) if isinstance(theme.why_it_matters_json, dict) else {}
    existing_norm = _normalize_payload(existing_raw, theme_title=theme.title) if existing_raw else None

    if not force and existing_norm is not None and _has_section(existing_norm, section):
        return {
            "theme_id": theme.id,
            "cached": True,
            "section": section,
            "data": existing_norm,
        }

    subj = db.get(FbSubject, theme.subject_id)
    subject_name = subj.name if subj is not None else ""
    profile_xml, hobbies = _load_profile_xml(db, user_id)
    primary_interest = hobbies[0] if hobbies else ""

    if settings.demo_mode:
        demo = _build_demo_payload(theme_title=theme.title, interest=primary_interest)
        if section == "all" or existing_norm is None:
            normalized = demo
        else:
            merged = dict(existing_norm)
            if section == "problem":
                merged["problem_without_course"] = demo["problem_without_course"]
            elif section == "real":
                merged["real_world_uses"] = demo["real_world_uses"]
                merged["fun_fact_anecdote"] = demo["fun_fact_anecdote"]
                merged["personalized_interest"] = demo["personalized_interest"]
            elif section == "next":
                merged["for_whats_next"] = demo["for_whats_next"]
            elif section == "analogy":
                merged["big_analogies"] = demo["big_analogies"]
            merged["updated_at"] = utc_now().isoformat()
            normalized = _normalize_payload(merged, theme_title=theme.title, personalized_interest=primary_interest)
    else:
        assert_online_provider(settings, feature="La carte « À quoi ça sert ? »")
        bundle = compile_theme_context_bundle(
            db,
            user_id=user_id,
            theme_id=theme_id,
            settings=settings,
            focus_query="",
        )
        prompt = _build_section_prompt(
            section=section,
            subject_name=subject_name,
            theme_title=theme.title,
            native_language=bundle.native_language or "fr",
            course_excerpt=(bundle.context_markdown or "")[:6_000],
            profile_xml=profile_xml,
            primary_interest=primary_interest,
        )
        domain = (
            SubjectDomainHint.LANGUAGE
            if bundle.course_mode == CourseMode.LANGUAGE.value
            else (SubjectDomainHint.STEM if "$$" in (bundle.context_markdown or "") else SubjectDomainHint.GENERAL)
        )
        router = ModelRouter(settings)
        base_route = router.route(
            task=AiTaskKind.COURSE_SECTION_WRITING,
            domain=domain,
            course_mode=CourseMode(bundle.course_mode),
            difficulty=DifficultyTier.EASY,
            context_tokens=bundle.total_tokens,
        )
        # Gemini 4 Neon sans thinking lourd : qualité créative élevée + réponse rapide (~2-4s par section)
        neon_fast_route = ModelRouteDecision(
            model_id=base_route.model_id,
            thinking_budget=0,
            temperature=0.4,
            max_output_tokens=1_200 if section != "all" else 2_400,
            use_explicit_context_cache=False,
            rationale=f"Carte À quoi ça sert ({section}) progressive via Gemini 4 Neon.",
        )
        gen = vertex.generate_text(
            GenerationRequest(
                prompt=prompt,
                response_mime_type="application/json",
                timeout_seconds=min(45, int(settings.llm_timeout_seconds)),
            ),
            neon_fast_route,
        )
        parsed = parse_llm_json_object(gen.text or "") or {}
        if section == "all":
            normalized = _normalize_payload(
                parsed,
                theme_title=theme.title,
                personalized_interest=primary_interest,
            )
            if not normalized["problem_without_course"]:
                normalized = _build_demo_payload(theme_title=theme.title, interest=primary_interest)
        else:
            merged = dict(existing_norm) if existing_norm is not None else {}
            if section == "problem" and parsed.get("problem_without_course"):
                merged["problem_without_course"] = parsed["problem_without_course"]
            elif section == "real":
                if parsed.get("real_world_uses"):
                    merged["real_world_uses"] = parsed["real_world_uses"]
                if parsed.get("fun_fact_anecdote"):
                    merged["fun_fact_anecdote"] = parsed["fun_fact_anecdote"]
                if parsed.get("personalized_interest"):
                    merged["personalized_interest"] = parsed["personalized_interest"]
            elif section == "next" and parsed.get("for_whats_next"):
                merged["for_whats_next"] = parsed["for_whats_next"]
            elif section == "analogy" and parsed.get("big_analogies"):
                merged["big_analogies"] = parsed["big_analogies"]
            merged["updated_at"] = utc_now().isoformat()
            normalized = _normalize_payload(
                merged,
                theme_title=theme.title,
                personalized_interest=primary_interest,
            )

    theme.why_it_matters_json = normalized
    theme.updated_at = utc_now()
    db.commit()
    db.refresh(theme)
    return {
        "theme_id": theme.id,
        "cached": False,
        "section": section,
        "data": normalized,
    }
