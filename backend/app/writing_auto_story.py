"""Moteur Mode 3 — Écriture Automatique (JDR, Enquête, Nouvelle en 4 étapes + Nano Banana 3)."""

from __future__ import annotations

import base64
import uuid
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from .courses_router_ai import extract_json_object
from .models import now
from .offline_mode import assert_online_provider
from .providers_images import generate_image
from .writing_models import WritingAutoStory, WritingChapter, WritingNote, WritingProject
from .writing_store import count_words, get_project_detail
from .writing_style_authors import resolve_style_author_directive
from .writing_vault import save_auto_story_image_bytes, sync_auto_story_to_vault, sync_project_to_vault
from .writing_writers import WRITING_NEON_MODEL, call_writing_llm

AUTO_STORY_TYPES: dict[str, str] = {
    "rpg_scenario": "Scénario de Jeu de Rôle (JDR)",
    "investigation": "Jeu d'Enquête / Murder Party",
    "short_story": "Nouvelle littéraire",
    "tale": "Conte / Récit illustré",
    "custom": "Histoire sur-mesure",
}

AUTO_IMAGE_PRIMARY_MODEL = "google/gemini-nano-banana-3"
AUTO_IMAGE_FALLBACK_MODEL = "google/gemini-3-pro-image"

# PNG 1x1 valide pour le mode démo (aucun appel réseau).
_DEMO_PNG_BYTES = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
)


def serialize_auto_story(story: WritingAutoStory) -> dict[str, Any]:
    return {
        "id": story.id,
        "story_type": story.story_type,
        "story_type_label": AUTO_STORY_TYPES.get(story.story_type, story.story_type),
        "title": story.title,
        "brief_md": story.brief_md or "",
        "universe_md": story.universe_md or "",
        "tone": story.tone or "",
        "art_style": story.art_style or "illustration cinématographique",
        "style_author": story.style_author or "",
        "outline_md": story.outline_md or "",
        "outline_validated": bool(story.outline_validated),
        "pitch_md": story.pitch_md or "",
        "characters": story.characters_json or [],
        "npcs": story.npcs_json or [],
        "locations": story.locations_json or [],
        "items": story.items_json or [],
        "events": story.events_json or [],
        "scenario_sections": story.scenario_sections_json or [],
        "images": story.images_json or [],
        "revisions_history": (story.revisions_history_json or [])[-25:],
        "linked_project_id": story.linked_project_id,
        "created_at": story.created_at.isoformat() if story.created_at else "",
        "updated_at": story.updated_at.isoformat() if story.updated_at else "",
    }


def list_auto_stories(db: Session, user_id: str) -> list[dict[str, Any]]:
    rows = list(
        db.execute(
            select(WritingAutoStory)
            .where(WritingAutoStory.user_id == user_id)
            .order_by(WritingAutoStory.updated_at.desc())
        ).scalars().all()
    )
    return [serialize_auto_story(r) for r in rows]


def get_auto_story(db: Session, user_id: str, story_id: str) -> dict[str, Any] | None:
    row = db.execute(
        select(WritingAutoStory).where(WritingAutoStory.id == story_id, WritingAutoStory.user_id == user_id)
    ).scalar_one_or_none()
    return serialize_auto_story(row) if row else None


def create_auto_story(
    db: Session,
    user_id: str,
    settings: Any,
    *,
    title: str,
    story_type: str = "rpg_scenario",
    brief_md: str = "",
    universe_md: str = "",
    tone: str = "",
    art_style: str = "illustration cinématographique",
    style_author: str = "",
) -> dict[str, Any]:
    stype = story_type if story_type in AUTO_STORY_TYPES else "custom"
    story = WritingAutoStory(
        user_id=user_id,
        story_type=stype,
        title=title.strip()[:200] or "Nouveau scénario",
        brief_md=brief_md.strip(),
        universe_md=universe_md.strip(),
        tone=tone.strip()[:120],
        art_style=art_style.strip()[:120] or "illustration cinématographique",
        style_author=style_author.strip()[:160],
        outline_md="",
        outline_validated=False,
        pitch_md="",
        characters_json=[],
        npcs_json=[],
        locations_json=[],
        items_json=[],
        events_json=[],
        scenario_sections_json=[],
        images_json=[],
        revisions_history_json=[],
    )
    db.add(story)
    db.commit()
    db.refresh(story)
    sync_auto_story_to_vault(story, settings)
    return serialize_auto_story(story)


def update_auto_story(
    db: Session,
    user_id: str,
    story_id: str,
    settings: Any,
    patch: dict[str, Any],
) -> dict[str, Any] | None:
    story = db.execute(
        select(WritingAutoStory).where(WritingAutoStory.id == story_id, WritingAutoStory.user_id == user_id)
    ).scalar_one_or_none()
    if story is None:
        return None
    for field in ("title", "brief_md", "universe_md", "tone", "art_style", "style_author", "outline_md", "pitch_md"):
        if field in patch and patch[field] is not None:
            setattr(story, field, str(patch[field]).strip())
    if "outline_validated" in patch and patch["outline_validated"] is not None:
        story.outline_validated = bool(patch["outline_validated"])
    if "story_type" in patch and patch["story_type"] in AUTO_STORY_TYPES:
        story.story_type = str(patch["story_type"])
    for j_field, col_name in (
        ("characters", "characters_json"),
        ("npcs", "npcs_json"),
        ("locations", "locations_json"),
        ("items", "items_json"),
        ("events", "events_json"),
        ("scenario_sections", "scenario_sections_json"),
    ):
        if j_field in patch and isinstance(patch[j_field], list):
            setattr(story, col_name, patch[j_field])
    story.updated_at = now()
    db.commit()
    db.refresh(story)
    sync_auto_story_to_vault(story, settings)
    return serialize_auto_story(story)


def delete_auto_story(db: Session, user_id: str, story_id: str) -> bool:
    story = db.execute(
        select(WritingAutoStory).where(WritingAutoStory.id == story_id, WritingAutoStory.user_id == user_id)
    ).scalar_one_or_none()
    if story is None:
        return False
    db.delete(story)
    db.commit()
    return True


def _demo_step_data(story: WritingAutoStory, step: str, instruction: str) -> Any:
    note = f" (retouché : {instruction[:60]})" if instruction else ""
    if step == "pitch":
        return (
            f"**{story.title}**{note} — *Une nuit de tempête, un phare éteint, et une lettre scellée qui réveille un secret vieux de dix ans.*\n\n"
            "Alors que la marée coupe la chaussée du manoir, le commissaire Vasseur doit démêler les mensonges "
            "d'une héritière glaciale, d'un passeur taiseux et d'une gouvernante rongée par le doute. "
            "Entre fausses pistes et indices brisés, qui dit encore la vérité quand le brouillard tombe ?"
        )
    if step == "outline":
        return (
            f"### Pitch & Colonne vertébrale — {story.title}{note}\n\n"
            "**Mystère central** : Lors d'une nuit de tempête, la lanterne du phare s'éteint et le gardien disparaît en laissant une lettre scellée.\n\n"
            "**Vérité cachée (MJ / Auteur)** : L'héritière Éléonore de Valmont a falsifié le testament maritime et acheté le silence du passeur.\n\n"
            "**Arc en 3 actes** :\n"
            "- **Acte I** : Arrivée sur le quai battu par la pluie et découverte de la lettre.\n"
            "- **Acte II** : Interrogatoires au manoir, découverte du compas brisé et du passage derrière l'atlas.\n"
            "- **Acte III** : Confrontation sous la lanterne avant que la marée ne coupe la chaussée."
        )
    if step == "characters":
        return [
            {
                "id": "char_1",
                "name": "Commissaire Vasseur",
                "role": "Enquêteur principal",
                "appearance": "Manteau trempé, regard gris, carnet élimé.",
                "personality": "Obstiné, observateur, sceptique.",
                "secret": f"Connaissait la victime dix ans plus tôt{note}.",
                "image_prompt": f"Portrait de détective dans un port brumeux, {story.art_style}",
            },
            {
                "id": "char_2",
                "name": "Éléonore de Valmont",
                "role": "Héritière et suspecte clé",
                "appearance": "Robe sombre, broche d'ambre, posture droite.",
                "personality": "Glaciale en surface, calculatrice.",
                "secret": "A falsifié le testament la veille.",
                "image_prompt": f"Portrait aristocratique mystérieux à la lueur d'une bougie, {story.art_style}",
            },
        ]
    if step == "npcs":
        return [
            {
                "id": "npc_1",
                "name": "Yann le Passeur",
                "role": "Marin taiseux / témoin réticent",
                "appearance": "Ciré jaune usé, mains calleuses, odeur de goudron.",
                "personality": "Méfiant envers les étrangers, loyal au plus offrant.",
                "info_or_hook": f"A vu une barque accoster au phare à 23h10{note}.",
                "image_prompt": f"Portrait de vieux marin breton sous la pluie sur un quai, {story.art_style}",
            },
            {
                "id": "npc_2",
                "name": "Berthe la Gouvernante",
                "role": "Domestique du manoir",
                "appearance": "Chignon strict, trousseau de clés à la ceinture.",
                "personality": "Dévouée mais rongée par le doute.",
                "info_or_hook": "A trouvé de la cire rouge fondue dans la cheminée de la bibliothèque.",
                "image_prompt": f"Portrait de gouvernante de manoir ancien tenant un chandelier, {story.art_style}",
            },
        ]
    if step == "locations":
        return [
            {
                "id": "loc_1",
                "name": "Le Phare d'Ar-Men",
                "atmosphere": f"Houle furieuse, embruns glacés, escalier en colimaçon{note}.",
                "sensory_details": "Odeur de pétrole, grondement sourd de la mer, halo jaune tournant.",
                "secrets_clues": "Une page arrachée coincée sous la trappe de la lanterne.",
                "image_prompt": f"Phare isolé battu par la tempête de nuit, {story.art_style}",
            },
            {
                "id": "loc_2",
                "name": "La Bibliothèque du Manoir",
                "atmosphere": "Boiseries craquantes, feu mourant, horloge arrêtée à 23h14.",
                "sensory_details": "Papier ancien, cire chaude, pluie contre les vitraux.",
                "secrets_clues": "Passage derrière l'atlas maritime de 1892.",
                "image_prompt": f"Bibliothèque ancienne sombre avec cheminée et cartes maritimes, {story.art_style}",
            },
        ]
    if step == "items":
        return [
            {
                "id": "item_1",
                "name": "Le Compas de Cuivre Brisé",
                "appearance": f"Boîtier gravé aux initiales E.V., aiguille figée sur le nord-ouest{note}.",
                "location_or_holder": "Ramassé au pied de l'escalier du Phare d'Ar-Men.",
                "role_or_clue": "Prouve qu'Éléonore est montée au phare malgré son alibi.",
                "image_prompt": f"Gros plan sur un compas maritime ancien en cuivre fissuré sur de la pierre mouillée, {story.art_style}",
            },
            {
                "id": "item_2",
                "name": "La Lettre au Sceau Brisé",
                "appearance": "Papier vergé humide, cire carmin fendue en deux.",
                "location_or_holder": "Remise au Commissaire Vasseur par Yann le Passeur.",
                "role_or_clue": "Contient l'heure exacte du rendez-vous secret et mentionne l'atlas de 1892.",
                "image_prompt": f"Lettre ancienne pliée avec sceau de cire rouge brisé sur un bureau en bois, {story.art_style}",
            },
        ]
    if step == "events":
        return [
            {
                "id": "evt_1",
                "act": "Acte I — L'Accroche",
                "title": f"La disparition du gardien{note}",
                "summary": "La lanterne s'éteint en pleine tempête ; Yann remet la lettre scellée à Vasseur.",
                "clues_or_stakes": "La Lettre au Sceau Brisé oriente vers la Bibliothèque du Manoir.",
            },
            {
                "id": "evt_2",
                "act": "Acte II — Le Rebondissement",
                "title": "Le compas du phare & l'aveu de Berthe",
                "summary": "Vasseur retrouve le Compas Brisé au Phare d'Ar-Men pendant que Berthe révèle la cire rouge.",
                "clues_or_stakes": "L'alibi d'Éléonore vole en éclats.",
            },
            {
                "id": "evt_3",
                "act": "Acte III — Le Climax",
                "title": "Confrontation sous la lanterne",
                "summary": "La vérité éclate au sommet du phare alors que la marée coupe la chaussée.",
                "clues_or_stakes": "Choix moral décisif sur le sort d'Éléonore.",
            },
        ]
    style_mention = f" (à la façon de {story.style_author})" if story.style_author else ""
    return [
        {
            "id": "sec_1",
            "title": f"Scène 1 : Nuit de grain au quai{style_mention}",
            "content_md": (
                f"La pluie fouettait les ardoises quand la lanterne du Phare d'Ar-Men s'éteignit d'un coup{note}. "
                "Sur le quai, Yann le Passeur tendit au Commissaire Vasseur la Lettre au Sceau Brisé encore tiède."
            ),
            "image_prompt": f"Scène nocturne sur un quai breton sous la pluie, phare éteint au loin, {story.art_style}",
        },
        {
            "id": "sec_2",
            "title": "Scène 2 : La Bibliothèque du Manoir",
            "content_md": (
                "Sous le regard inquiet de Berthe la Gouvernante, Vasseur posa le Compas de Cuivre Brisé devant Éléonore de Valmont. "
                "L'horloge s'était figée à vingt-trois heures quatorze."
            ),
            "image_prompt": f"Confrontation tendue dans une bibliothèque éclairée au feu de bois, {story.art_style}",
        },
    ]


VALID_AUTO_STEPS = ("outline", "characters", "npcs", "locations", "items", "events", "scenario", "pitch")


async def generate_auto_story_step(
    db: Session,
    user_id: str,
    story_id: str,
    settings: Any,
    *,
    step: str,
    instruction: str = "",
) -> dict[str, Any] | None:
    """Génère ou révise en aller-retour une des 7 étapes liées via `google/gemini-4-neon`."""
    if step not in VALID_AUTO_STEPS:
        raise ValueError(f"Étape invalide ({' | '.join(VALID_AUTO_STEPS)}).")
    story = db.execute(
        select(WritingAutoStory).where(WritingAutoStory.id == story_id, WritingAutoStory.user_id == user_id)
    ).scalar_one_or_none()
    if story is None:
        return None
    assert_online_provider(settings, "la génération d'écriture automatique")

    clean_instr = str(instruction or "").strip()[:1500]
    style_directive = resolve_style_author_directive(story.style_author)

    if getattr(settings, "demo_mode", False):
        result_data = _demo_step_data(story, step, clean_instr)
        model_used = f"{WRITING_NEON_MODEL} (demo)"
    else:
        schemas = {
            "pitch": '{"pitch_md": "Pitch / 4e de couverture accrocheur en Markdown (1 phrase d\'accroche + 1-2 paragraphes de résumé haletant SANS spoiler le dénouement)"}',
            "outline": '{"outline_md": "Ébauche structurée en Markdown : Pitch, Mystère/Conflit central, Vérité cachée / Coupable ou Antagoniste, Enjeux, Arc en 3 actes et Dénouement envisagé"}',
            "characters": (
                '{"items": [{"id": "char_1", "name": "...", "role": "...", "appearance": "...", '
                '"personality": "...", "secret": "...", "image_prompt": "description visuelle détaillée en français pour illustration"}]}'
            ),
            "npcs": (
                '{"items": [{"id": "npc_1", "name": "...", "role": "témoin/allié/informateur/figurant clé", "appearance": "...", '
                '"personality": "...", "info_or_hook": "ce qu\'il sait, cache ou apporte aux joueurs/héros", "image_prompt": "description visuelle détaillée en français"}]}'
            ),
            "locations": (
                '{"items": [{"id": "loc_1", "name": "...", "atmosphere": "...", "sensory_details": "...", '
                '"secrets_clues": "...", "image_prompt": "description visuelle détaillée en français pour illustration"}]}'
            ),
            "items": (
                '{"items": [{"id": "item_1", "name": "...", "appearance": "...", "location_or_holder": "où l\'objet se trouve ou qui le possède", '
                '"role_or_clue": "utilité, indice qu\'il révèle ou effet dans l\'histoire", "image_prompt": "description visuelle détaillée en français"}]}'
            ),
            "events": (
                '{"items": [{"id": "evt_1", "act": "Acte I / ...", "title": "...", "summary": "...", "clues_or_stakes": "..."}]}'
            ),
            "scenario": (
                '{"items": [{"id": "sec_1", "title": "Scène / Chapitre 1 : ...", '
                '"content_md": "texte complet richement rédigé en Markdown (dialogues, ambiance, indications MJ/indices si JDR ou enquête)", '
                '"image_prompt": "description visuelle détaillée en français pour illustrer la scène"}]}'
            ),
        }
        existing_map: dict[str, Any] = {
            "pitch": story.pitch_md or "",
            "outline": story.outline_md or "",
            "characters": story.characters_json or [],
            "npcs": story.npcs_json or [],
            "locations": story.locations_json or [],
            "items": story.items_json or [],
            "events": story.events_json or [],
            "scenario": story.scenario_sections_json or [],
        }
        step_coherence_rules = {
            "pitch": (
                "Rédige le PITCH / QUATRIÈME DE COUVERTURE de l'histoire (150–250 mots) : "
                "une phrase d'accroche percutante, la mise en place de l'univers et des personnages clés, la montée de l'enjeu, "
                "SANS JAMAIS dévoiler la fin ni l'identité du coupable (prêt à lire aux joueurs ou en présentation d'ouvrage)."
            ),
            "outline": (
                "Propose une ÉBAUCHE solide et accrocheuse (colonne vertébrale complète) : pitch, conflit/mystère central, "
                "vérité cachée (coupable, mobile ou menace secrète), enjeux dramatiques, arc en 3 actes et pistes de dénouement."
            ),
            "characters": (
                "Crée 4 à 6 personnages principaux qui servent directement l'ébauche validée, avec liens croisés, alibis et secrets alignés sur le twist."
            ),
            "npcs": (
                "Crée 4 à 6 PNJ (personnages secondaires : témoins, alliés, marchands, domestiques, informateurs, rivaux mineurs) "
                "qui enrichissent l'univers et possèdent chacun une information, une rumeur ou un levier concret lié à l'ébauche et aux personnages."
            ),
            "locations": (
                "Crée 4 à 6 lieux évocateurs ancrés dans l'ébauche et reliés aux personnages et PNJ déjà validés."
            ),
            "items": (
                "Crée 4 à 6 objets clés, artefacts ou indices matériels (lettre, arme, clé, relique, carnet…) en précisant exactement "
                "dans quel lieu validé ou chez quel personnage/PNJ chaque objet se trouve, et ce qu'il permet de découvrir ou débloquer."
            ),
            "events": (
                "Construis la chronologie précise (4 à 6 événements clés / actes) reliant nommément les personnages, PNJ, lieux et objets clés validés."
            ),
            "scenario": (
                "Rédige le scénario ou récit COMPLET en 4 à 6 scènes/chapitres détaillés et immersifs. "
                "IMPÉRATIF DE COHÉRENCE : respecte l'ébauche validée et incorpore nommément TOUS les personnages principaux, "
                "les PNJ utiles, les lieux validés (avec leurs sensations), les objets clés/indices et tous les événements de la chronologie."
            ),
        }
        sys_prompt = (
            f"Tu es un scénariste et écrivain d'exception spécialisé en {AUTO_STORY_TYPES.get(story.story_type, story.story_type)}.\n"
            f"Mission de cette étape : {step_coherence_rules[step]}\n"
            "CONTRÔLE QUALITÉ OBLIGATOIRE : avant de produire ta réponse finale, effectue une relecture systématique "
            "pour vérifier la cohérence globale (noms exacts des personnages/PNJ/lieux/objets, chronologie logique, "
            "mobiles, alibis, indices concordants, absence totale de contradiction avec le brief, l'univers et les étapes déjà validées).\n"
            f"Style visuel pour les prompts d'illustrations : {story.art_style}.\n"
            + (f"{style_directive}\n" if style_directive else "")
            + f"Réponds EXCLUSIVEMENT en JSON valide suivant exactement :\n{schemas[step]}"
        )
        context_parts = [
            f"Titre : {story.title}",
            f"Type : {AUTO_STORY_TYPES.get(story.story_type, story.story_type)}",
            f"Ton : {story.tone or 'libre'}",
            f"Brief : {story.brief_md}",
            f"Univers : {story.universe_md}",
        ]
        if story.outline_md and step != "outline":
            context_parts.append(f"### Ébauche validée (colonne vertébrale impérative)\n{story.outline_md}")
        if story.characters_json and step not in {"outline", "characters"}:
            chars_md = "\n".join(
                f"- **{c.get('name', '?')}** ({c.get('role', '')}) — Apparence : {c.get('appearance', '')} | Personnalité : {c.get('personality', '')} | Secret : {c.get('secret', '')}"
                for c in story.characters_json
            )
            context_parts.append(f"### Personnages principaux validés\n{chars_md}")
        if story.npcs_json and step not in {"outline", "characters", "npcs"}:
            npcs_md = "\n".join(
                f"- **{n.get('name', '?')}** ({n.get('role', '')}) — Personnalité : {n.get('personality', '')} | Info/Accroche : {n.get('info_or_hook', '')}"
                for n in story.npcs_json
            )
            context_parts.append(f"### PNJ validés\n{npcs_md}")
        if story.locations_json and step not in {"outline", "characters", "npcs", "locations"}:
            locs_md = "\n".join(
                f"- **{l.get('name', '?')}** — Atmosphère : {l.get('atmosphere', '')} | Sensations : {l.get('sensory_details', '')} | Secrets/Indices : {l.get('secrets_clues', '')}"
                for l in story.locations_json
            )
            context_parts.append(f"### Lieux validés\n{locs_md}")
        if story.items_json and step in {"events", "scenario"}:
            items_md = "\n".join(
                f"- **{it.get('name', '?')}** — Où/Qui : {it.get('location_or_holder', '')} | Rôle/Indice : {it.get('role_or_clue', '')}"
                for it in story.items_json
            )
            context_parts.append(f"### Objets clés & Indices validés\n{items_md}")
        if story.events_json and step == "scenario":
            evts_md = "\n".join(
                f"- **{e.get('act', '')} — {e.get('title', '?')}** : {e.get('summary', '')} (Indices/Enjeux : {e.get('clues_or_stakes', '')})"
                for e in story.events_json
            )
            context_parts.append(f"### Événements clés validés (à dérouler fidèlement)\n{evts_md}")
        if clean_instr and existing_map[step]:
            context_parts.append(f"État actuel de l'étape ({step}) à réviser : {existing_map[step]}")
            context_parts.append(f"Consigne de retouche / aller-retour : {clean_instr}")
        elif clean_instr:
            context_parts.append(f"Consigne spécifique : {clean_instr}")

        raw, model_used = await call_writing_llm(
            settings,
            [{"role": "system", "content": sys_prompt}, {"role": "user", "content": "\n\n".join(context_parts)[:28000]}],
            model=WRITING_NEON_MODEL,
            max_tokens=7500 if step == "scenario" else 4096,
            temperature=0.75,
            timeout_seconds=120.0,
            feature_label=f"Écriture Auto ({step})",
        )
        parsed = extract_json_object(raw) or {}
        if step == "outline":
            result_data = str(parsed.get("outline_md") or raw).strip()
        elif step == "pitch":
            result_data = str(parsed.get("pitch_md") or raw).strip()
        else:
            result_data = parsed.get("items") if isinstance(parsed.get("items"), list) else []

    if step == "outline":
        story.outline_md = str(result_data)
        story.outline_validated = False
    elif step == "pitch":
        story.pitch_md = str(result_data)
    else:
        col_map = {
            "characters": "characters_json",
            "npcs": "npcs_json",
            "locations": "locations_json",
            "items": "items_json",
            "events": "events_json",
            "scenario": "scenario_sections_json",
        }
        setattr(story, col_map[step], result_data)
    hist = list(story.revisions_history_json or [])
    hist.append({
        "step": step,
        "instruction": clean_instr or "Génération initiale",
        "model_used": model_used,
        "created_at": now().isoformat(),
    })
    story.revisions_history_json = hist[-30:]
    story.updated_at = now()
    db.commit()
    db.refresh(story)
    sync_auto_story_to_vault(story, settings)
    return serialize_auto_story(story)


async def generate_auto_story_image(
    db: Session,
    user_id: str,
    story_id: str,
    settings: Any,
    *,
    slot_id: str,
    target_kind: str = "scene",
    title: str = "",
    prompt: str = "",
    aspect_ratio: str = "16:9",
) -> dict[str, Any] | None:
    """Génère une illustration via Nano Banana 3 (`google/gemini-nano-banana-3`) et la stocke sur disque."""
    story = db.execute(
        select(WritingAutoStory).where(WritingAutoStory.id == story_id, WritingAutoStory.user_id == user_id)
    ).scalar_one_or_none()
    if story is None:
        return None
    assert_online_provider(settings, "la génération d'illustration Nano Banana 3")

    full_prompt = (
        f"{prompt.strip() or story.title}. Style artistique : {story.art_style or 'illustration cinématographique'}. "
        f"Univers : {(story.universe_md or story.brief_md)[:300]}. Haute qualité, sans texte ni filigrane."
    )

    if getattr(settings, "demo_mode", False):
        img_bytes = _DEMO_PNG_BYTES
        ext = "png"
        model_used = f"{AUTO_IMAGE_PRIMARY_MODEL} (demo)"
    else:
        try:
            gen = await generate_image(
                settings,
                full_prompt,
                model=AUTO_IMAGE_PRIMARY_MODEL,
                aspect_ratio=aspect_ratio or "16:9",
            )
            model_used = AUTO_IMAGE_PRIMARY_MODEL
        except Exception:
            gen = await generate_image(
                settings,
                full_prompt,
                model=AUTO_IMAGE_FALLBACK_MODEL,
                aspect_ratio=aspect_ratio or "16:9",
            )
            model_used = AUTO_IMAGE_FALLBACK_MODEL
        img_bytes = gen.content if hasattr(gen, "content") else bytes(gen)
        mime = getattr(gen, "mime_type", "image/png") or "image/png"
        ext = "webp" if "webp" in mime else ("jpg" if "jpeg" in mime or "jpg" in mime else "png")

    safe_slot = "".join(ch for ch in str(slot_id or "img") if ch.isalnum() or ch in ("_", "-"))[:40] or "img"
    filename = f"{safe_slot}_{uuid.uuid4().hex[:8]}.{ext}"
    save_auto_story_image_bytes(user_id, story.id, filename, img_bytes, settings)

    entry = {
        "slot_id": safe_slot,
        "target_kind": target_kind,
        "title": title.strip()[:160] or safe_slot,
        "prompt": full_prompt[:1000],
        "filename": filename,
        "url": f"/api/writing/auto-stories/{story.id}/images/{filename}",
        "model_used": model_used,
        "created_at": now().isoformat(),
    }
    imgs = [img for img in (story.images_json or []) if img.get("slot_id") != safe_slot]
    imgs.append(entry)
    story.images_json = imgs
    story.updated_at = now()
    db.commit()
    db.refresh(story)
    sync_auto_story_to_vault(story, settings)
    return serialize_auto_story(story)


def convert_auto_story_to_project(
    db: Session,
    user_id: str,
    story_id: str,
    settings: Any,
) -> dict[str, Any] | None:
    """Convertit un dossier Mode 3 en Ouvrage multi-chapitres + Fiches Univers (100 % hors-ligne)."""
    story = db.execute(
        select(WritingAutoStory).where(WritingAutoStory.id == story_id, WritingAutoStory.user_id == user_id)
    ).scalar_one_or_none()
    if story is None:
        return None

    sections = list(story.scenario_sections_json or [])
    project = WritingProject(
        user_id=user_id,
        kind="short" if story.story_type == "short_story" and len(sections) <= 1 else "book",
        title=story.title,
        subtitle=f"Style : {story.style_author}" if story.style_author else AUTO_STORY_TYPES.get(story.story_type, ""),
        genre=AUTO_STORY_TYPES.get(story.story_type, ""),
        synopsis=(story.pitch_md or story.brief_md or story.universe_md)[:2000],
        target_word_count=0,
        status="drafting",
        settings_json={"source_auto_story_id": story.id},
    )
    db.add(project)
    db.flush()

    if not sections:
        sections = [{"title": "Chapitre 1", "content_md": story.brief_md or ""}]

    for idx, sec in enumerate(sections):
        body = str(sec.get("content_md") or "")
        paras = [p.strip() for p in body.split("\n\n") if p.strip()]
        html_body = "".join(f"<p>{p.replace(chr(10), '<br/>')}</p>" for p in paras)
        db.add(
            WritingChapter(
                project_id=project.id,
                user_id=user_id,
                position=idx,
                title=str(sec.get("title") or f"Scène {idx + 1}")[:200],
                summary="",
                status="drafting",
                target_word_count=0,
                content_json={},
                content_html=html_body,
                content_text=body,
                word_count=count_words(body),
            )
        )

    if story.outline_md:
        db.add(WritingNote(project_id=project.id, user_id=user_id, category="plot", title="Ébauche & Colonne vertébrale", content_md=story.outline_md))
    for char in (story.characters_json or []):
        md = f"**Rôle** : {char.get('role', '')}\n\n**Apparence** : {char.get('appearance', '')}\n\n**Personnalité** : {char.get('personality', '')}\n\n**Secret** : {char.get('secret', '')}"
        db.add(WritingNote(project_id=project.id, user_id=user_id, category="character", title=str(char.get("name") or "Personnage")[:200], content_md=md))
    for npc in (story.npcs_json or []):
        md = f"**PNJ — Rôle** : {npc.get('role', '')}\n\n**Apparence** : {npc.get('appearance', '')}\n\n**Personnalité** : {npc.get('personality', '')}\n\n**Info / Accroche** : {npc.get('info_or_hook', '')}"
        db.add(WritingNote(project_id=project.id, user_id=user_id, category="character", title=f"[PNJ] {npc.get('name') or 'PNJ'}"[:200], content_md=md))
    for loc in (story.locations_json or []):
        md = f"**Atmosphère** : {loc.get('atmosphere', '')}\n\n**Sensations** : {loc.get('sensory_details', '')}\n\n**Indices / Secrets** : {loc.get('secrets_clues', '')}"
        db.add(WritingNote(project_id=project.id, user_id=user_id, category="place", title=str(loc.get("name") or "Lieu")[:200], content_md=md))
    if story.items_json:
        items_md = "\n\n".join(
            f"### {it.get('name', 'Objet')}\n- **Apparence** : {it.get('appearance', '')}\n- **Lieu / Détenteur** : {it.get('location_or_holder', '')}\n- **Rôle / Indice** : {it.get('role_or_clue', '')}"
            for it in story.items_json
        )
        db.add(WritingNote(project_id=project.id, user_id=user_id, category="research", title="Objets clés & Indices", content_md=items_md))
    if story.events_json:
        ev_md = "\n\n".join(
            f"### {e.get('act', '')} — {e.get('title', '')}\n{e.get('summary', '')}\n*Enjeux / Indices* : {e.get('clues_or_stakes', '')}"
            for e in story.events_json
        )
        db.add(WritingNote(project_id=project.id, user_id=user_id, category="plot", title="Chronologie & Événements clés", content_md=ev_md))

    story.linked_project_id = project.id
    db.commit()
    sync_project_to_vault(db, user_id, project.id, settings)
    sync_auto_story_to_vault(story, settings)
    return get_project_detail(db, user_id, project.id)
