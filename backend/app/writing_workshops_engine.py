"""Moteur d'Ateliers d'Écriture (Mode 2) : Prof `google/gemini-4-neon` & Élèves `google/gemini-helium`."""

from __future__ import annotations

import random
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from .courses_router_ai import extract_json_object
from .models import now
from .offline_mode import assert_online_provider
from .writing_export import sanitize_writing_html
from .writing_models import WritingWorkshop
from .writing_store import AUTHOR_LEVEL_LABELS, get_or_create_progress
from .writing_vault import sync_workshop_to_vault
from .writing_workshops_catalog import (
    DEMO_STUDENT_POOL,
    PROFESSOR_TONES,
    WORKSHOP_BY_ID,
    WORKSHOP_LEVEL_META,
    pick_inspiration_exercises,
)
from .writing_writers import (
    WRITING_FALLBACK_MODEL,
    WRITING_HELIUM_MODEL,
    WRITING_NEON_MODEL,
    call_writing_llm,
    resolve_writer,
)

WRITING_FAST_MODEL = WRITING_HELIUM_MODEL  # google/gemini-helium (rapide en mode minimal + fallback 3.5-flash-lite)


def serialize_workshop(ws: WritingWorkshop) -> dict[str, Any]:
    return {
        "id": ws.id,
        "title": ws.title,
        "category": ws.category,
        "technique": ws.technique,
        "professor_tone": ws.professor_tone,
        "prompt_md": ws.prompt_md,
        "target_words": ws.target_words,
        "status": ws.status,
        "students": ws.students_json or [],
        "v1_html": ws.v1_html or "",
        "v1_text": ws.v1_text or "",
        "v2_html": ws.v2_html or "",
        "v2_text": ws.v2_text or "",
        "student_comments": ws.student_comments_json or [],
        "student_drafts": ws.student_drafts_json or [],
        "professor_v1": ws.professor_v1_json or {},
        "professor_v2": ws.professor_v2_json or {},
        "writer_guest": ws.writer_guest_json or {},
        "discussion": ws.discussion_json or [],
        "created_at": ws.created_at.isoformat() if ws.created_at else "",
        "updated_at": ws.updated_at.isoformat() if ws.updated_at else "",
    }


def list_workshops(db: Session, user_id: str) -> list[dict[str, Any]]:
    rows = list(
        db.execute(
            select(WritingWorkshop)
            .where(WritingWorkshop.user_id == user_id)
            .order_by(WritingWorkshop.updated_at.desc())
        ).scalars().all()
    )
    return [serialize_workshop(r) for r in rows]


def get_workshop(db: Session, user_id: str, workshop_id: str) -> dict[str, Any] | None:
    row = db.execute(
        select(WritingWorkshop).where(WritingWorkshop.id == workshop_id, WritingWorkshop.user_id == user_id)
    ).scalar_one_or_none()
    return serialize_workshop(row) if row else None


def delete_workshop(db: Session, user_id: str, workshop_id: str) -> bool:
    row = db.execute(
        select(WritingWorkshop).where(WritingWorkshop.id == workshop_id, WritingWorkshop.user_id == user_id)
    ).scalar_one_or_none()
    if row is None:
        return False
    db.delete(row)
    db.commit()
    return True


async def _generate_random_students(settings: Any, *, count: int, author_level: str) -> list[dict[str, Any]]:
    safe_count = max(3, min(5, int(count or 4)))
    if getattr(settings, "demo_mode", False):
        pool = list(DEMO_STUDENT_POOL)
        random.shuffle(pool)
        return pool[:safe_count]

    level_label = AUTHOR_LEVEL_LABELS.get(author_level, AUTHOR_LEVEL_LABELS["intermediate"])["label"]
    system_prompt = (
        f"Tu crées une classe fictive de {safe_count} élèves d'atelier d'écriture, très variés en âge, parcours, "
        "caractère, goûts littéraires et tics de langage distinctifs (réalistes, jamais caricaturaux). "
        f"L'atelier accueille un participant de niveau « {level_label} ».\n"
        "Réponds EXCLUSIVEMENT en JSON valide :\n"
        '{"students": [{"id": "stu_1", "name": "Prénom", "age": 34, "background": "...", '
        '"personality": "...", "literary_taste": "...", "speech_tics": "...", "avatar_color": "#0284c7"}]}'
    )
    raw, _ = await call_writing_llm(
        settings,
        [{"role": "system", "content": system_prompt}, {"role": "user", "content": f"Génère {safe_count} élèves originaux."}],
        model=WRITING_HELIUM_MODEL,
        max_tokens=1600,
        temperature=0.9,
        feature_label="Génération classe d'élèves (Helium)",
    )
    parsed = extract_json_object(raw) or {}
    items = parsed.get("students") if isinstance(parsed.get("students"), list) else []
    palette = ["#0284c7", "#b45309", "#7c3aed", "#059669", "#db2777"]
    cleaned: list[dict[str, Any]] = []
    for idx, s in enumerate(items[:safe_count]):
        if not isinstance(s, dict) or not str(s.get("name") or "").strip():
            continue
        cleaned.append({
            "id": str(s.get("id") or f"stu_{idx + 1}")[:32],
            "name": str(s.get("name")).strip()[:60],
            "age": int(s.get("age") or (22 + idx * 8)),
            "background": str(s.get("background") or "")[:180],
            "personality": str(s.get("personality") or "")[:180],
            "literary_taste": str(s.get("literary_taste") or "")[:160],
            "speech_tics": str(s.get("speech_tics") or "")[:180],
            "avatar_color": str(s.get("avatar_color") or palette[idx % len(palette)])[:16],
        })
    return cleaned or list(DEMO_STUDENT_POOL[:safe_count])


def _should_include_examples(author_level: str, exo_level: int | None = None) -> bool:
    """Inclut des exemples concrets pour les niveaux débutant à moyen (ou exos niveau 1–2)."""
    if author_level in ("beginner", "novice", "intermediate"):
        return True
    return exo_level in (1, 2)


def _format_rich_prompt_md(
    instructions_md: str,
    *,
    starter_sentence: str = "",
    example_md: str = "",
    checklist: list[str] | None = None,
) -> str:
    parts: list[str] = [instructions_md.strip()]
    if checklist:
        bullets = "\n".join(f"- {c.strip()}" for c in checklist if str(c).strip())
        if bullets:
            parts.append(f"**Points clés à réussir :**\n{bullets}")
    if starter_sentence.strip():
        clean_starter = starter_sentence.strip().strip("«»\"'")
        parts.append(f"**Phrase de départ (amorce suggérée) :** « {clean_starter} »")
    if example_md.strip():
        parts.append(f"**Exemple pour bien comprendre :**\n{example_md.strip()}")
    return "\n\n".join(parts)


async def suggest_inspired_exercise(
    db: Session,
    user_id: str,
    settings: Any,
    *,
    level_filter: int | None = None,
    theme_hint: str = "",
) -> dict[str, Any]:
    """Propose rapidement un exercice complet (consigne, amorce, exemples si débutant→moyen) inspiré des 100 exos."""
    assert_online_provider(settings, "la proposition rapide d'exercice d'atelier")
    progress = get_or_create_progress(db, user_id)
    level_info = AUTHOR_LEVEL_LABELS.get(progress.author_level, AUTHOR_LEVEL_LABELS["intermediate"])
    recent_titles = [str(h.get("title") or "") for h in (progress.history_json or [])[-15:]]
    picks = pick_inspiration_exercises(
        author_level=progress.author_level,
        level_filter=level_filter,
        recent_titles=recent_titles,
        count=3,
    )
    anchor = picks[0]
    clean_theme = str(theme_hint or "").strip()[:240]
    want_examples = _should_include_examples(progress.author_level, anchor["level"])

    if getattr(settings, "demo_mode", False):
        suffix = f" (thème : {clean_theme})" if clean_theme else ""
        starter = "La pluie tapait contre la vitre quand la clé tourna enfin dans la serrure."
        example_md = (
            "- *Plutôt que (trop plat)* : « Il avait très peur en entrant dans la pièce sombre. »\n"
            "- *Essaie plutôt (incarné)* : « Ses doigts cherchèrent l'interrupteur à tâtons ; sa gorge se serra au premier craquement du parquet. »"
            if want_examples
            else ""
        )
        rich_prompt = _format_rich_prompt_md(
            anchor["prompt_md"]
            + (f"\n\n**Ambiance / thème** : {clean_theme}" if clean_theme else ""),
            starter_sentence=starter,
            example_md=example_md,
            checklist=[
                "Respecte la contrainte principale dès le premier paragraphe",
                "Ancre la scène avec au moins 2 détails sensoriels concrets",
            ],
        )
        return {
            "title": f"Variante : {anchor['title']}{suffix}",
            "category": anchor["category"],
            "technique": f"Inspiré de #{anchor['num']} — {anchor['title']}",
            "level": anchor["level"],
            "target_words": anchor["target_words"],
            "starter_sentence": starter,
            "example_md": example_md,
            "prompt_md": rich_prompt,
            "inspired_by": {"num": anchor["num"], "title": anchor["title"], "level": anchor["level"]},
            "model_used": f"{WRITING_FAST_MODEL} (demo)",
        }

    refs_block = "\n".join(
        f"- Exo #{p['num']} (Niveau {p['level']} — {p['title']}) : {p['prompt_md']}"
        for p in picks
    )
    lvl_meta = WORKSHOP_LEVEL_META.get(anchor["level"], WORKSHOP_LEVEL_META[2])
    examples_rule = (
        '  "example_md": "Un exemple concret et éclairant (ex. comparaison Avant/Après de 2 lignes OU mini-extrait modèle de 3-4 lignes montrant la technique réussie)",\n'
        if want_examples
        else '  "example_md": "",\n'
    )
    sys_prompt = (
        "Tu es un professeur et concepteur d'exercices d'atelier d'écriture très pédagogue et concret.\n"
        f"Profil de l'élève : {level_info['label']} ({level_info['description']}).\n"
        f"Genres favoris : {', '.join(progress.preferred_genres_json or []) or 'variés'}.\n"
        f"Axes à travailler : {', '.join(progress.recurring_tics_json or []) or 'libre'}.\n"
        f"Niveau pédagogique visé : {lvl_meta['label']} ({lvl_meta['objective']}).\n"
        "Inspire-toi d'un des 3 exercices types ci-dessous pour inventer UNE variante fraîche, complète et guidée "
        "(situation concrète, contraintes claires, UNE phrase de départ inspirante pour démarrer tout de suite"
        + (", et un exemple concret Avant/Après ou court extrait modèle pour que l'élève comprenne parfaitement la technique" if want_examples else "")
        + ").\n"
        "Réponds EXCLUSIVEMENT en JSON valide :\n"
        "{\n"
        '  "title": "...",\n'
        '  "technique": "...",\n'
        '  "target_words": 350,\n'
        '  "instructions_md": "Consigne complète, claire et motivante (contexte, objectif, contraintes précises)",\n'
        '  "checklist": ["point clé 1", "point clé 2", "point clé 3"],\n'
        '  "starter_sentence": "Une phrase d\'ouverture évocatrice que l\'élève peut reprendre pour démarrer",\n'
        f"{examples_rule}"
        '  "inspired_num": 12\n'
        "}"
    )
    user_msg = (
        f"Exercices de référence :\n{refs_block}\n"
        + (f"\nEnvie / thème de l'utilisateur : {clean_theme}" if clean_theme else "\nChoisis un décor ou une situation originale et inspirante.")
    )
    raw, model_used = await call_writing_llm(
        settings,
        [{"role": "system", "content": sys_prompt}, {"role": "user", "content": user_msg}],
        model=WRITING_FAST_MODEL,
        max_tokens=1400,
        temperature=0.82,
        timeout_seconds=40.0,
        feature_label="Suggestion rapide d'exercice",
        reasoning_effort="minimal",
    )
    parsed = extract_json_object(raw) or {}
    chosen_num = int(parsed.get("inspired_num") or anchor["num"])
    ref_match = next((p for p in picks if p["num"] == chosen_num), anchor)
    starter = str(parsed.get("starter_sentence") or "").strip()
    example_md = str(parsed.get("example_md") or "").strip() if want_examples else ""
    checklist = [str(c) for c in (parsed.get("checklist") or []) if str(c).strip()][:4]
    base_instr = str(parsed.get("instructions_md") or parsed.get("prompt_md") or ref_match["prompt_md"]).strip()
    rich_prompt = _format_rich_prompt_md(
        base_instr,
        starter_sentence=starter,
        example_md=example_md,
        checklist=checklist,
    )
    return {
        "title": str(parsed.get("title") or f"Variante : {ref_match['title']}")[:200],
        "category": ref_match["category"],
        "technique": str(parsed.get("technique") or f"Inspiré de #{ref_match['num']} — {ref_match['title']}")[:120],
        "level": ref_match["level"],
        "target_words": max(100, min(1500, int(parsed.get("target_words") or ref_match["target_words"]))),
        "starter_sentence": starter,
        "example_md": example_md,
        "prompt_md": rich_prompt,
        "inspired_by": {"num": ref_match["num"], "title": ref_match["title"], "level": ref_match["level"]},
        "model_used": model_used,
    }


async def create_workshop(
    db: Session,
    user_id: str,
    settings: Any,
    *,
    catalog_id: str | None = None,
    custom_topic: str = "",
    professor_tone: str = "benevolent",
    student_count: int = 4,
    reuse_students_from_id: str | None = None,
    custom_title: str = "",
    custom_category: str = "",
    custom_technique: str = "",
    custom_prompt_md: str = "",
    target_words_override: int | None = None,
) -> dict[str, Any]:
    """Crée un atelier (catalogue, proposition inspirée des 100 exos, ou consigne sur-mesure Prof Neon + élèves Helium)."""
    progress = get_or_create_progress(db, user_id)
    tone = professor_tone if professor_tone in PROFESSOR_TONES else "benevolent"

    students: list[dict[str, Any]] = []
    if reuse_students_from_id:
        prev = db.execute(
            select(WritingWorkshop).where(WritingWorkshop.id == reuse_students_from_id, WritingWorkshop.user_id == user_id)
        ).scalar_one_or_none()
        if prev and isinstance(prev.students_json, list) and prev.students_json:
            students = list(prev.students_json)

    if custom_prompt_md.strip():
        title = custom_title.strip()[:200] or "Atelier d'écriture"
        category = custom_category.strip()[:48] or "Atelier inspiré"
        technique = custom_technique.strip()[:120] or "Exercice inspiré"
        prompt_md = custom_prompt_md.strip()
        target_words = max(100, min(2000, int(target_words_override or 350)))
        if not students:
            if not getattr(settings, "demo_mode", False):
                assert_online_provider(settings, "la génération de la classe d'élèves")
            students = await _generate_random_students(settings, count=student_count, author_level=progress.author_level)
    elif catalog_id and catalog_id in WORKSHOP_BY_ID:
        item = WORKSHOP_BY_ID[catalog_id]
        title = item["title"]
        category = item["category"]
        technique = item["technique"]
        target_words = int(item["target_words"])
        want_examples = _should_include_examples(progress.author_level, item.get("level"))
        if getattr(settings, "demo_mode", False):
            prompt_md = _format_rich_prompt_md(
                item["prompt_md"],
                starter_sentence="Personne n'avait remarqué la porte entrouverte au fond du couloir.",
                example_md=(
                    "- *Conseil concret* : commence directement par un geste ou une sensation plutôt que d'expliquer le contexte."
                    if want_examples
                    else ""
                ),
                checklist=["Applique la contrainte de l'exercice", "Relis à voix haute avant de soumettre"],
            )
        else:
            assert_online_provider(settings, "la préparation de la consigne complète d'atelier")
            level_info = AUTHOR_LEVEL_LABELS.get(progress.author_level, AUTHOR_LEVEL_LABELS["intermediate"])
            enrich_sys = (
                "Tu transformes une fiche d'exercice d'atelier en une consigne complète, guidée et motivante.\n"
                f"Niveau de l'élève : {level_info['label']}.\n"
                "Réponds EXCLUSIVEMENT en JSON valide :\n"
                "{\n"
                '  "instructions_md": "Consigne développée et claire (objectif + contraintes précises)",\n'
                '  "checklist": ["point clé 1", "point clé 2", "point clé 3"],\n'
                '  "starter_sentence": "Une phrase de départ inspirante pour se lancer tout de suite",\n'
                + (
                    '  "example_md": "Un exemple concret (Avant/Après ou mini-extrait de 3 lignes) pour bien comprendre"\n'
                    if want_examples
                    else '  "example_md": ""\n'
                )
                + "}"
            )
            try:
                raw_enr, _ = await call_writing_llm(
                    settings,
                    [
                        {"role": "system", "content": enrich_sys},
                        {"role": "user", "content": f"Exercice : {title}\nConsigne de base : {item['prompt_md']}"},
                    ],
                    model=WRITING_FAST_MODEL,
                    max_tokens=1100,
                    temperature=0.75,
                    timeout_seconds=35.0,
                    feature_label="Enrichissement consigne (rapide)",
                    reasoning_effort="minimal",
                )
                p_enr = extract_json_object(raw_enr) or {}
                prompt_md = _format_rich_prompt_md(
                    str(p_enr.get("instructions_md") or item["prompt_md"]),
                    starter_sentence=str(p_enr.get("starter_sentence") or ""),
                    example_md=str(p_enr.get("example_md") or "") if want_examples else "",
                    checklist=[str(c) for c in (p_enr.get("checklist") or []) if str(c).strip()][:4],
                )
            except Exception:
                prompt_md = item["prompt_md"]
        if not students:
            if not getattr(settings, "demo_mode", False):
                assert_online_provider(settings, "la génération de la classe d'élèves")
            students = await _generate_random_students(settings, count=student_count, author_level=progress.author_level)
    else:
        topic = str(custom_topic or "").strip() or "Une scène de rencontre inattendue"
        assert_online_provider(settings, "la création d'un exercice sur-mesure")
        level_info = AUTHOR_LEVEL_LABELS.get(progress.author_level, AUTHOR_LEVEL_LABELS["intermediate"])
        if getattr(settings, "demo_mode", False):
            title = f"Atelier sur-mesure : {topic[:70]}"
            category = "Sur-mesure"
            technique = "Consigne ciblée"
            prompt_md = (
                f"**Thème choisi** : {topic}\n\n"
                f"Écris une scène de 300 à 400 mots adaptée à ton niveau (*{level_info['label']}*). "
                "Ancre le décor par 2 détails sensoriels concrets et termine sur une relance."
            )
            target_words = 350
        else:
            sys_prompt = (
                f"Tu es un professeur d'atelier d'écriture ({PROFESSOR_TONES[tone]['label']}). "
                f"Niveau de l'élève : {level_info['label']} ({level_info['description']}). "
                f"Tics récurrents repérés précédemment : {', '.join(progress.recurring_tics_json or []) or 'aucun encore'}.\n"
                "Propose un exercice d'écriture stimulant et précis en JSON valide :\n"
                '{"title": "...", "category": "...", "technique": "...", "target_words": 350, "prompt_md": "..."}'
            )
            raw, _ = await call_writing_llm(
                settings,
                [{"role": "system", "content": sys_prompt}, {"role": "user", "content": f"Demande d'exercice : {topic[:500]}"}],
                model=WRITING_NEON_MODEL,
                max_tokens=1600,
                temperature=0.7,
                feature_label="Création consigne Prof (Neon)",
            )
            parsed = extract_json_object(raw) or {}
            title = str(parsed.get("title") or f"Atelier : {topic[:60]}")[:200]
            category = str(parsed.get("category") or "Sur-mesure")[:48]
            technique = str(parsed.get("technique") or "Technique libre")[:120]
            prompt_md = str(parsed.get("prompt_md") or raw).strip()
            target_words = max(100, min(2000, int(parsed.get("target_words") or 350)))
        if not students:
            students = await _generate_random_students(settings, count=student_count, author_level=progress.author_level)

    ws = WritingWorkshop(
        user_id=user_id,
        title=title,
        category=category,
        technique=technique,
        professor_tone=tone,
        prompt_md=prompt_md,
        target_words=target_words,
        status="drafting",
        students_json=students,
    )
    db.add(ws)
    db.commit()
    db.refresh(ws)
    sync_workshop_to_vault(ws, settings)
    return serialize_workshop(ws)


async def reroll_workshop_students(
    db: Session,
    user_id: str,
    workshop_id: str,
    settings: Any,
    *,
    count: int = 4,
) -> dict[str, Any] | None:
    ws = db.execute(
        select(WritingWorkshop).where(WritingWorkshop.id == workshop_id, WritingWorkshop.user_id == user_id)
    ).scalar_one_or_none()
    if ws is None:
        return None
    assert_online_provider(settings, "le renouvellement de la classe d'élèves")
    progress = get_or_create_progress(db, user_id)
    ws.students_json = await _generate_random_students(settings, count=count, author_level=progress.author_level)
    ws.updated_at = now()
    db.commit()
    db.refresh(ws)
    sync_workshop_to_vault(ws, settings)
    return serialize_workshop(ws)


def save_workshop_draft(
    db: Session,
    user_id: str,
    workshop_id: str,
    settings: Any,
    *,
    version: str,
    content_html: str,
    content_text: str,
) -> dict[str, Any] | None:
    """Sauvegarde V1 ou V2 (100 % hors-ligne + miroir coffre disque)."""
    ws = db.execute(
        select(WritingWorkshop).where(WritingWorkshop.id == workshop_id, WritingWorkshop.user_id == user_id)
    ).scalar_one_or_none()
    if ws is None:
        return None
    safe_html = sanitize_writing_html(content_html)
    if version == "v2":
        ws.v2_html = safe_html
        ws.v2_text = str(content_text or "")
    else:
        ws.v1_html = safe_html
        ws.v1_text = str(content_text or "")
    ws.updated_at = now()
    db.commit()
    db.refresh(ws)
    sync_workshop_to_vault(ws, settings)
    return serialize_workshop(ws)


async def submit_workshop_version(
    db: Session,
    user_id: str,
    workshop_id: str,
    settings: Any,
    *,
    version: str = "v1",
) -> dict[str, Any] | None:
    """Soumet V1 (commentaires élèves Helium + critique Prof Neon + Carnet) ou V2 (ré-évaluation Prof Neon)."""
    ws = db.execute(
        select(WritingWorkshop).where(WritingWorkshop.id == workshop_id, WritingWorkshop.user_id == user_id)
    ).scalar_one_or_none()
    if ws is None:
        return None

    ver = "v2" if version == "v2" else "v1"
    text = (ws.v2_text if ver == "v2" else ws.v1_text or "").strip()
    if not text:
        raise ValueError("Ton texte d'atelier est vide.")

    assert_online_provider(settings, "la correction de l'atelier d'écriture")
    progress = get_or_create_progress(db, user_id)
    level_info = AUTHOR_LEVEL_LABELS.get(progress.author_level, AUTHOR_LEVEL_LABELS["intermediate"])
    tone_info = PROFESSOR_TONES.get(ws.professor_tone, PROFESSOR_TONES["benevolent"])
    students = list(ws.students_json or [])

    if ver == "v1":
        # 1. Commentaires des élèves via google/gemini-helium
        if getattr(settings, "demo_mode", False):
            comments = [
                {
                    "student_id": s.get("id", f"stu_{i}"),
                    "student_name": s.get("name", f"Élève {i + 1}"),
                    "avatar_color": s.get("avatar_color", "#0284c7"),
                    "comment": (
                        f"({s.get('speech_tics', '')}) Moi j'ai bien accroché au début ! "
                        "Il y a une vraie image, même si j'aurais aimé un détail de plus sur le décor."
                    ),
                    "favorite_line": (text.split(".")[0] or text[:90]).strip(),
                    "model_used": f"{WRITING_HELIUM_MODEL} (demo)",
                }
                for i, s in enumerate(students)
            ]
        else:
            roster = "\n".join(
                f"- {s['name']} ({s.get('age')} ans, {s.get('background')}) | Caractère : {s.get('personality')} | Goûts : {s.get('literary_taste')} | Tics : {s.get('speech_tics')}"
                for s in students
            )
            stu_sys = (
                "Tu joues le tour de table complet des élèves d'un atelier d'écriture qui réagissent chacun à tour de rôle au texte d'un camarade.\n"
                f"Niveau du camarade : {level_info['label']}.\n"
                f"RÈGLE IMPÉRATIVE : tu DOIS produire EXACTEMENT {len(students)} avis, un pour CHAQUE élève de la liste, sans en oublier aucun.\n"
                "CHAQUE élève parle avec sa voix propre, sa sensibilité, son caractère et ses tics de langage.\n"
                "Réponds EXCLUSIVEMENT en JSON valide :\n"
                '{"comments": [{"student_id": "...", "student_name": "...", "comment": "3-5 phrases vivantes, personnelles et constructives", "favorite_line": "citation courte aimée"}]}'
            )
            raw_stu, stu_model = await call_writing_llm(
                settings,
                [
                    {"role": "system", "content": stu_sys},
                    {
                        "role": "user",
                        "content": f"Consigne : {ws.prompt_md}\n\nÉlèves :\n{roster}\n\n<texte_eleve>\n{text[:12000]}\n</texte_eleve>",
                    },
                ],
                model=WRITING_HELIUM_MODEL,
                max_tokens=3000,
                temperature=0.85,
                feature_label="Commentaires élèves (Helium)",
            )
            parsed_stu = extract_json_object(raw_stu) or {}
            raw_comments = parsed_stu.get("comments") if isinstance(parsed_stu.get("comments"), list) else []
            by_name = {s["name"].lower(): s for s in students}
            comments = []
            for idx, c in enumerate(raw_comments):
                if not isinstance(c, dict):
                    continue
                sname = str(c.get("student_name") or (students[idx]["name"] if idx < len(students) else f"Élève {idx + 1}"))
                ref = by_name.get(sname.lower()) or (students[idx] if idx < len(students) else {})
                comments.append({
                    "student_id": str(c.get("student_id") or ref.get("id") or f"stu_{idx}"),
                    "student_name": sname,
                    "avatar_color": str(ref.get("avatar_color") or "#0284c7"),
                    "comment": str(c.get("comment") or "").strip(),
                    "favorite_line": str(c.get("favorite_line") or "")[:180],
                    "model_used": stu_model,
                })
        ws.student_comments_json = comments

        # 2. Synthèse & correction du Professeur via google/gemini-4-neon
        if getattr(settings, "demo_mode", False):
            prof_v1 = {
                "summary_md": (
                    f"### Bilan du Professeur ({tone_info['label']} · niveau {level_info['label']})\n\n"
                    "Tu respectes bien l'esprit de la consigne. Pour ta V2, resserre la deuxième moitié "
                    "et remplace les abstractions par des actions visibles."
                ),
                "strengths": ["Intention narrative claire", "Bonne entrée en matière"],
                "improvements": ["Préciser les détails sensoriels", "Couper 2 adverbes superflus"],
                "rewrite_mission": "Pour ta V2, coupe 15 % des mots inutiles et ajoute un geste concret qui trahit l'émotion.",
                "annotations": [
                    {
                        "quote": (text.split(".")[0] or text[:90]).strip(),
                        "comment": "Bonne amorce, tu peux rendre le verbe encore plus physique.",
                        "suggestion": "",
                    }
                ],
                "model_used": f"{WRITING_NEON_MODEL} (demo)",
            }
        else:
            prof_sys = (
                f"Tu es le Professeur d'écriture de l'atelier et tu CONCLUES le tour de table après les avis des élèves.\n"
                f"Posture : {tone_info['instructions']}\n"
                f"Profil de l'élève : {level_info['label']} ({level_info['description']}).\n"
                f"Forces connues : {', '.join(progress.strengths_json or []) or 'à découvrir'}.\n"
                f"Tics récurrents connus : {', '.join(progress.recurring_tics_json or []) or 'aucun'}.\n"
                "Rebondis nommément sur les remarques les plus justes (ou à nuancer) des élèves de la classe, "
                "puis livre ta conclusion pédagogique claire, tes corrections concrètes et une mission précise pour la V2.\n"
                "Réponds EXCLUSIVEMENT en JSON valide :\n"
                "{\n"
                '  "summary_md": "Conclusion du Professeur en Markdown (rebond sur les avis des élèves + synthèse structurée + conseils concrets)",\n'
                '  "strengths": ["1 à 3 forces précises"],\n'
                '  "improvements": ["1 à 3 tics ou axes précis à travailler"],\n'
                '  "rewrite_mission": "Consigne concrète et motivante pour écrire une V2",\n'
                '  "annotations": [{"quote": "citation exacte courte", "comment": "remarque prof", "suggestion": "piste optionnelle"}]\n'
                "}"
            )
            class_feedback_block = "\n".join(
                f"- {c['student_name']} : {c['comment']}" for c in comments
            )
            raw_prof, prof_model = await call_writing_llm(
                settings,
                [
                    {"role": "system", "content": prof_sys},
                    {
                        "role": "user",
                        "content": (
                            f"Consigne : {ws.prompt_md}\n\n"
                            f"<texte_v1>\n{text[:14000]}\n</texte_v1>\n\n"
                            f"Avis des élèves de la classe (tour de table) :\n{class_feedback_block}"
                        ),
                    },
                ],
                model=WRITING_NEON_MODEL,
                max_tokens=3600,
                temperature=0.6,
                feature_label="Conclusion Prof V1 (Neon)",
            )
            parsed_prof = extract_json_object(raw_prof) or {"summary_md": raw_prof}
            prof_v1 = {
                "summary_md": str(parsed_prof.get("summary_md") or "").strip(),
                "strengths": [str(x)[:160] for x in (parsed_prof.get("strengths") or []) if str(x).strip()][:5],
                "improvements": [str(x)[:160] for x in (parsed_prof.get("improvements") or []) if str(x).strip()][:5],
                "rewrite_mission": str(parsed_prof.get("rewrite_mission") or "").strip(),
                "annotations": parsed_prof.get("annotations") if isinstance(parsed_prof.get("annotations"), list) else [],
                "model_used": prof_model,
            }
        ws.professor_v1_json = prof_v1
        ws.status = "v1_reviewed"

        # 3. Mise à jour du Carnet de progression
        merged_strengths = list(dict.fromkeys([*(progress.strengths_json or []), *(prof_v1.get("strengths") or [])]))[-8:]
        merged_tics = list(dict.fromkeys([*(progress.recurring_tics_json or []), *(prof_v1.get("improvements") or [])]))[-8:]
        progress.strengths_json = merged_strengths
        progress.recurring_tics_json = merged_tics
        progress.completed_count = int(progress.completed_count or 0) + 1
        hist = list(progress.history_json or [])
        hist.append({"workshop_id": ws.id, "title": ws.title, "category": ws.category, "date": now().isoformat()})
        progress.history_json = hist[-25:]
        progress.updated_at = now()
    else:
        # Ré-évaluation V2 comparative par le Prof (Neon)
        if getattr(settings, "demo_mode", False):
            prof_v2 = {
                "summary_md": (
                    "### Bilan V2 — Net progrès !\n\n"
                    "La réécriture est plus nerveuse et plus précise que la V1. "
                    "Les images portent davantage et le rythme tient jusqu'à la dernière ligne."
                ),
                "progress_highlights": ["Rythme plus tendu", "Détails plus concrets"],
                "next_exercise_suggestion": "Essaie maintenant un atelier sur le sous-texte dans les dialogues.",
                "model_used": f"{WRITING_NEON_MODEL} (demo)",
            }
        else:
            prof_sys = (
                f"Tu es le Professeur d'écriture ({tone_info['label']}, niveau élève : {level_info['label']}). "
                "Compare la V1 et la V2 en valorisant les progrès concrets et ce qui peut encore être affiné.\n"
                "Réponds EXCLUSIVEMENT en JSON valide :\n"
                '{"summary_md": "...", "progress_highlights": ["..."], "next_exercise_suggestion": "..."}'
            )
            raw_v2, v2_model = await call_writing_llm(
                settings,
                [
                    {"role": "system", "content": prof_sys},
                    {
                        "role": "user",
                        "content": f"Consigne : {ws.prompt_md}\n\n<v1>\n{(ws.v1_text or '')[:8000]}\n</v1>\n\n<v2>\n{text[:8000]}\n</v2>",
                    },
                ],
                model=WRITING_NEON_MODEL,
                max_tokens=2600,
                temperature=0.6,
                feature_label="Critique Prof V2 (Neon)",
            )
            parsed_v2 = extract_json_object(raw_v2) or {"summary_md": raw_v2}
            prof_v2 = {
                "summary_md": str(parsed_v2.get("summary_md") or "").strip(),
                "progress_highlights": [str(x)[:160] for x in (parsed_v2.get("progress_highlights") or [])][:5],
                "next_exercise_suggestion": str(parsed_v2.get("next_exercise_suggestion") or "").strip(),
                "model_used": v2_model,
            }
        ws.professor_v2_json = prof_v2
        ws.status = "v2_reviewed"

    ws.updated_at = now()
    db.commit()
    db.refresh(ws)
    sync_workshop_to_vault(ws, settings)
    return serialize_workshop(ws)


async def generate_student_drafts(
    db: Session,
    user_id: str,
    workshop_id: str,
    settings: Any,
) -> dict[str, Any] | None:
    """Chaque élève écrit un court extrait sur la même consigne (`google/gemini-helium`)."""
    ws = db.execute(
        select(WritingWorkshop).where(WritingWorkshop.id == workshop_id, WritingWorkshop.user_id == user_id)
    ).scalar_one_or_none()
    if ws is None:
        return None
    assert_online_provider(settings, "les copies des élèves")
    students = list(ws.students_json or [])
    if getattr(settings, "demo_mode", False):
        drafts = [
            {
                "student_id": s.get("id", f"stu_{i}"),
                "student_name": s.get("name", f"Élève {i + 1}"),
                "avatar_color": s.get("avatar_color", "#0284c7"),
                "approach_note": f"Approche fidèle à son goût ({s.get('literary_taste', 'libre')}).",
                "excerpt": (
                    f"La porte grinça. {s.get('name', 'L\'élève')} choisit un angle très différent : "
                    "trois phrases sèches, un verre oublié sur la table et un silence qui s'étire."
                ),
                "model_used": f"{WRITING_HELIUM_MODEL} (demo)",
            }
            for i, s in enumerate(students)
        ]
    else:
        roster = "\n".join(
            f"- {s['name']} ({s.get('personality')}, goûts : {s.get('literary_taste')})" for s in students
        )
        sys_prompt = (
            "Chaque élève de l'atelier a écrit un court extrait (100–160 mots) sur la même consigne, "
            "avec sa propre sensibilité et son style distinct.\n"
            "Réponds EXCLUSIVEMENT en JSON valide :\n"
            '{"drafts": [{"student_id": "...", "student_name": "...", "approach_note": "1 phrase sur son parti pris", "excerpt": "texte court"}]}'
        )
        raw, model_used = await call_writing_llm(
            settings,
            [
                {"role": "system", "content": sys_prompt},
                {"role": "user", "content": f"Consigne : {ws.prompt_md}\n\nÉlèves :\n{roster}"},
            ],
            model=WRITING_HELIUM_MODEL,
            max_tokens=3200,
            temperature=0.85,
            feature_label="Copies des élèves (Helium)",
        )
        parsed = extract_json_object(raw) or {}
        by_name = {s["name"].lower(): s for s in students}
        drafts = []
        for idx, d in enumerate(parsed.get("drafts") or []):
            if not isinstance(d, dict):
                continue
            sname = str(d.get("student_name") or (students[idx]["name"] if idx < len(students) else f"Élève {idx + 1}"))
            ref = by_name.get(sname.lower()) or (students[idx] if idx < len(students) else {})
            drafts.append({
                "student_id": str(d.get("student_id") or ref.get("id") or f"stu_{idx}"),
                "student_name": sname,
                "avatar_color": str(ref.get("avatar_color") or "#0284c7"),
                "approach_note": str(d.get("approach_note") or "")[:240],
                "excerpt": str(d.get("excerpt") or "").strip(),
                "model_used": model_used,
            })

    ws.student_drafts_json = drafts
    ws.updated_at = now()
    db.commit()
    db.refresh(ws)
    sync_workshop_to_vault(ws, settings)
    return serialize_workshop(ws)


async def discuss_in_workshop(
    db: Session,
    user_id: str,
    workshop_id: str,
    settings: Any,
    *,
    target: str,
    message: str,
) -> dict[str, Any] | None:
    """Débat dans l'atelier : `target` = `'professor'` (Neon), `'class'` ou `<student_id>` (Helium)."""
    ws = db.execute(
        select(WritingWorkshop).where(WritingWorkshop.id == workshop_id, WritingWorkshop.user_id == user_id)
    ).scalar_one_or_none()
    if ws is None:
        return None
    clean_msg = str(message or "").strip()[:2500]
    if not clean_msg:
        raise ValueError("Le message est vide.")
    assert_online_provider(settings, "la discussion d'atelier")

    students = list(ws.students_json or [])
    is_prof = target == "professor"
    model = WRITING_NEON_MODEL if is_prof else WRITING_HELIUM_MODEL
    speaker_name = "Professeur"
    if not is_prof:
        found = next((s for s in students if s.get("id") == target), None)
        speaker_name = found["name"] if found else "La classe"

    if getattr(settings, "demo_mode", False):
        reply = f"[{speaker_name}] Très bonne remarque ! Si tu testes cette piste dès le deuxième paragraphe, la scène va tout de suite gagner en relief."
        model_used = f"{model} (demo)"
    else:
        if is_prof:
            sys_prompt = f"Tu es le Professeur d'écriture ({PROFESSOR_TONES.get(ws.professor_tone, PROFESSOR_TONES['benevolent'])['label']}). Réponds de façon concise et concrète."
        else:
            found = next((s for s in students if s.get("id") == target), None)
            if found:
                sys_prompt = (
                    f"Tu es {found['name']} ({found.get('personality')}, tics : {found.get('speech_tics')}). "
                    "Réponds en 2-4 phrases naturelles dans ta voix d'élève d'atelier."
                )
            else:
                names = ", ".join(s["name"] for s in students)
                sys_prompt = f"Tu fais réagir 2 élèves de la classe ({names}) en gardant leurs tics et personnalités."
        reply, model_used = await call_writing_llm(
            settings,
            [
                {"role": "system", "content": f"{sys_prompt}\nConsigne : {ws.prompt_md}\nTexte : {(ws.v2_text or ws.v1_text or '')[:5000]}"},
                {"role": "user", "content": clean_msg},
            ],
            model=model,
            max_tokens=1400,
            temperature=0.75,
            feature_label=f"Débat atelier ({speaker_name})",
        )

    disc = list(ws.discussion_json or [])
    disc.append({"role": "user", "speaker": "Moi", "target": target, "content": clean_msg, "created_at": now().isoformat()})
    disc.append({"role": "assistant", "speaker": speaker_name, "target": target, "content": reply, "model_used": model_used, "created_at": now().isoformat()})
    ws.discussion_json = disc[-40:]
    ws.updated_at = now()
    db.commit()
    db.refresh(ws)
    sync_workshop_to_vault(ws, settings)
    return serialize_workshop(ws)


async def invite_writer_to_workshop(
    db: Session,
    user_id: str,
    workshop_id: str,
    settings: Any,
    *,
    writer_id: str,
) -> dict[str, Any] | None:
    """Invite un écrivain célèbre (`google/gemini-4-neon`) en invité d'honneur sur l'atelier."""
    ws = db.execute(
        select(WritingWorkshop).where(WritingWorkshop.id == workshop_id, WritingWorkshop.user_id == user_id)
    ).scalar_one_or_none()
    if ws is None:
        return None
    text = (ws.v2_text or ws.v1_text or "").strip()
    if not text:
        raise ValueError("Écris d'abord un texte avant d'inviter un écrivain.")
    writer = resolve_writer(db, user_id, writer_id)
    if writer is None:
        raise ValueError("Écrivain introuvable.")
    assert_online_provider(settings, f"l'avis de {writer['name']}")

    if getattr(settings, "demo_mode", False):
        comment_md = (
            f"### Mot de {writer['name']} (Invité d'honneur)\n\n"
            "Tu tiens une vraie graine d'histoire ici. Garde ce qui grince, coupe ce qui explique trop, "
            "et fais confiance au lecteur."
        )
        model_used = f"{WRITING_NEON_MODEL} (demo)"
    else:
        priorities = "\n".join(f"- {p}" for p in (writer.get("priorities") or []))
        sys_prompt = (
            f"Tu es **{writer['name']}**, invité d'honneur dans un atelier d'écriture.\n"
            f"Voix : {writer.get('voice_instructions', '')}\nPriorités :\n{priorities}\n"
            "Donne un retour mémorable, incarné dans ta voix (250–400 mots en Markdown)."
        )
        comment_md, model_used = await call_writing_llm(
            settings,
            [{"role": "system", "content": sys_prompt}, {"role": "user", "content": f"Consigne : {ws.prompt_md}\n\n<texte>\n{text[:12000]}\n</texte>"}],
            model=WRITING_NEON_MODEL,
            max_tokens=2048,
            temperature=0.75,
            feature_label=f"Invité d'honneur ({writer['name']})",
        )

    ws.writer_guest_json = {
        "writer_id": writer["id"],
        "writer_name": writer["name"],
        "comment_md": comment_md,
        "model_used": model_used,
        "created_at": now().isoformat(),
    }
    ws.updated_at = now()
    db.commit()
    db.refresh(ws)
    sync_workshop_to_vault(ws, settings)
    return serialize_workshop(ws)
