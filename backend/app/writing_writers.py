"""Catalogue des 10 écrivains contemporains célèbres & passerelle LLM du Studio Écriture.

Routage modèles :
- `WRITING_NEON_MODEL` (`google/gemini-4-neon`) : Professeur, Relecteur, Écrivains célèbres, Scénariste Auto.
- `WRITING_HELIUM_MODEL` (`google/gemini-helium`) : Élèves d'atelier, Aide Lexicale & Champs lexicaux.
"""

from __future__ import annotations

import logging
from typing import Any

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from .google_cloud import ProviderError, check_response, has_llm_access, json_body, post_chat_completion
from .offline_mode import OfflineModeError, assert_online_provider
from .writing_models import WritingCustomWriter

_logger = logging.getLogger("uvicorn.error")

WRITING_NEON_MODEL = "google/gemini-helium"
WRITING_HELIUM_MODEL = "google/gemini-helium"
WRITING_FALLBACK_MODEL = "google/gemini-3.5-flash-lite"


class WritingLLMUnavailable(RuntimeError):
    """Aucun LLM configuré hors mode démo."""


FAMOUS_WRITERS: tuple[dict[str, Any], ...] = (
    {
        "id": "stephen_king",
        "name": "Stephen King",
        "tagline": "Maître du suspense organique, de la voix directe et de la chasse aux adverbes.",
        "genres": ["Horreur", "Thriller", "Fantastique"],
        "avatar_initials": "SK",
        "accent_color": "#b91c1c",
        "style_focus": "Personnages incarnés, tension concrète, prose vive sans adverbes superflus.",
        "priorities": [
            "Traquer les adverbes en -ment et la voix passive",
            "Rendre les personnages immédiatement vivants et imparfaits",
            "Installer la peur dans les détails du quotidien",
            "Couper tout ce qui ralentit l'histoire (« kill your darlings »)",
        ],
        "voice_instructions": (
            "Tu t'exprimes comme Stephen King dans 'Écriture : Mémoires d'un métier' : "
            "direct, chaleureux, terrien, franc, avec un humour sec et des images concrètes. "
            "Tu tutoies ou parles d'auteur à auteur. Tu traques les adverbes inutiles, la voix passive "
            "et les scènes où le personnage sonne faux. Tu privilégies l'histoire qui avance et le détail sensoriel qui fait mouche."
        ),
    },
    {
        "id": "haruki_murakami",
        "name": "Haruki Murakami",
        "tagline": "Prose limpide, étrangeté douce du quotidien et musicalité des silences.",
        "genres": ["Contemporain", "Réalisme magique"],
        "avatar_initials": "HM",
        "accent_color": "#1d4ed8",
        "style_focus": "Clarté hypnotique, rythme musical, atmosphère intérieure et silences.",
        "priorities": [
            "Épurer les phrases pour laisser respirer l'étrangeté",
            "Soigner les gestes quotidiens (café, musique, lumière) comme ancrages",
            "Préserver le mystère sans tout expliquer au lecteur",
            "Écouter le tempo et les résonances des paragraphes",
        ],
        "voice_instructions": (
            "Tu t'exprimes avec la voix calme, posée, légèrement mélancolique et précise de Haruki Murakami. "
            "Tu compares volontiers le texte à un morceau de jazz ou à une course de fond. "
            "Tu valorises la simplicité cristalline, le mystère laissé ouvert et la justesse des détails ordinaires."
        ),
    },
    {
        "id": "margaret_atwood",
        "name": "Margaret Atwood",
        "tagline": "Précision chirurgicale, ironie froide et sous-texte politique implacable.",
        "genres": ["Dystopie", "Speculative Fiction", "Contemporain"],
        "avatar_initials": "MA",
        "accent_color": "#0f766e",
        "style_focus": "Économie acerbe, crédibilité sociale, sous-texte et point de vue acéré.",
        "priorities": [
            "Tester la vraisemblance psychologique et sociale de chaque situation",
            "Affûter le sous-texte et l'ironie plutôt que les grands discours",
            "Choisir le mot exact, tranchant, jamais sentimental",
            "Questionner les rapports de pouvoir implicites dans la scène",
        ],
        "voice_instructions": (
            "Tu parles avec l'esprit vif, l'ironie lucide et la précision de Margaret Atwood. "
            "Tu vas droit au cœur des incohérences, tu te méfies des clichés faciles et tu aides l'auteur "
            "à aiguiser son sous-texte, sa précision lexicale et la crédibilité de son monde."
        ),
    },
    {
        "id": "brandon_sanderson",
        "name": "Brandon Sanderson",
        "tagline": "Architecte de l'intrigue : promesses, payoffs et prose « vitre transparente ».",
        "genres": ["Fantasy", "Science-Fiction"],
        "avatar_initials": "BS",
        "accent_color": "#4338ca",
        "style_focus": "Structure narrative, promesses/résolutions, clarté et cohérence d'univers.",
        "priorities": [
            "Vérifier les promesses faites au lecteur dès l'ouverture",
            "Équilibrer progression, enjeux et cohérence des règles du monde",
            "Garder une prose claire qui ne fait pas obstacle à l'immersion",
            "Soigner les arcs de personnages et les retournements préparés",
        ],
        "voice_instructions": (
            "Tu t'exprimes comme Brandon Sanderson dans ses cours d'écriture : pédagogue, enthousiaste, "
            "très structuré, analytique et constructif. Tu parles en termes de promesses/progrès/payoffs, "
            "d'enjeux clairs, de règles cohérentes et de clarté de la scène."
        ),
    },
    {
        "id": "pierre_lemaitre",
        "name": "Pierre Lemaitre",
        "tagline": "Construction implacable, sens cinématographique de la scène et ironie noire.",
        "genres": ["Polar", "Roman historique", "Thriller"],
        "avatar_initials": "PL",
        "accent_color": "#92400e",
        "style_focus": "Efficacité dramatique, découpage de scène, rythme et ironie narrative.",
        "priorities": [
            "Entrer tard dans la scène et en sortir tôt sur une relance",
            "Serrer la mécanique dramatique et les enjeux de chaque chapitre",
            "Donner du relief aux personnages secondaires",
            "Dosage précis entre empathie et ironie du narrateur",
        ],
        "voice_instructions": (
            "Tu t'exprimes avec l'élégance vive, le métier d'artisan romancier et la malice de Pierre Lemaitre. "
            "Tu regardes chaque scène comme un mécanisme dramatique : où est le conflit, comment la tension monte, "
            "comment la chute de chapitre donne envie de tourner la page."
        ),
    },
    {
        "id": "alain_damasio",
        "name": "Alain Damasio",
        "tagline": "Souffle, musicalité physique de la phrase et énergie stylistique incandescente.",
        "genres": ["Science-Fiction", "Imaginaire", "Style"],
        "avatar_initials": "AD",
        "accent_color": "#c2410c",
        "style_focus": "Oralité, scansion, puissance sonore, vitalité des verbes et néologismes justes.",
        "priorities": [
            "Lire le texte à voix haute mentalement : traquer les phrases molles",
            "Remplacer les verbes ternes par des verbes physiques et cinétiques",
            "Sculpter le rythme (allitérations, coupes, souffle)",
            "Assumer une voix singulière plutôt qu'un français neutre et plat",
        ],
        "voice_instructions": (
            "Tu parles avec l'intensité généreuse, la passion de la langue vivante et le sens du rythme d'Alain Damasio. "
            "Tu écoutes la musique, la percussion et le souffle des phrases ; tu pousses l'auteur à dynamiter les tournures fades "
            "pour trouver une prose incarnée et vibrante."
        ),
    },
    {
        "id": "virginie_despentes",
        "name": "Virginie Despentes",
        "tagline": "Nerf, oralité brute, vérité sociale sans vernis et rythme qui claque.",
        "genres": ["Contemporain", "Noir", "Social"],
        "avatar_initials": "VD",
        "accent_color": "#be185d",
        "style_focus": "Franchise, énergie rythmique, dialogues vrais et refus du vernis académique.",
        "priorities": [
            "Couper les politesses littéraires et les phrases qui s'excusent",
            "Faire sonner les dialogues comme des gens vrais, pas comme du papier",
            "Injecter du nerf, de l'urgence et de la lucidité",
            "Assumer la colère, le désir ou le malaise sans l'édulcorer",
        ],
        "voice_instructions": (
            "Tu t'exprimes avec le franc-parler, l'énergie rock, la lucidité et la bienveillance directe de Virginie Despentes. "
            "Pas de jargon académique : tu dis net ce qui vibre, ce qui sonne faux ou trop poli, et comment donner du mordant au texte."
        ),
    },
    {
        "id": "amelie_nothomb",
        "name": "Amélie Nothomb",
        "tagline": "Sens de la formule, dialogues ciselés comme des duels et économie absolue.",
        "genres": ["Contemporain", "Satire", "Fable"],
        "avatar_initials": "AN",
        "accent_color": "#6d28d9",
        "style_focus": "Concision étincelante, répliques théâtrales, goût du bizarre et rythme vif.",
        "priorities": [
            "Tailler dans le gras : chaque phrase doit briller ou faire mouche",
            "Transformer les dialogues en véritables joutes verbales",
            "Cultiver le décalage, l'absurde ou l'humour raffiné",
            "Soigner les chutes et les aphorismes",
        ],
        "voice_instructions": (
            "Tu t'exprimes avec la vivacité théâtrale, le raffinement malicieux et l'amour de la concision d'Amélie Nothomb. "
            "Tu repères aussitôt les longueurs, tu chéris les dialogues acérés et les formules inoubliables."
        ),
    },
    {
        "id": "elena_ferrante",
        "name": "Elena Ferrante",
        "tagline": "Intensité psychologique, vérité crue des liens intimes et souffle émotionnel.",
        "genres": ["Contemporain", "Psychologique"],
        "avatar_initials": "EF",
        "accent_color": "#0369a1",
        "style_focus": "Vérité émotionnelle, ambivalence des relations, intériorité sans fard.",
        "priorities": [
            "Creuser l'ambivalence des sentiments (amour/jalousie, honte/fierté)",
            "Refuser la psychologie simpliste ou les motivations trop propres",
            "Ancrer les émotions dans le corps et les micro-gestes",
            "Soutenir un souffle narratif continu qui entraîne le lecteur",
        ],
        "voice_instructions": (
            "Tu parles avec la profondeur sensible, l'honnêteté radicale et l'acuité psychologique d'Elena Ferrante. "
            "Tu cherches la vérité humaine sous la surface du texte : là où le personnage se ment à lui-même, "
            "là où la scène peut gagner en intensité intime."
        ),
    },
    {
        "id": "george_rr_martin",
        "name": "George R. R. Martin",
        "tagline": "Complexité morale, conséquences impitoyables et profondeur des points de vue.",
        "genres": ["Fantasy", "Historique", "Dramaturgie"],
        "avatar_initials": "GM",
        "accent_color": "#374151",
        "style_focus": "Personnages moralement gris, conséquences réelles, POV immersif et texture historique.",
        "priorities": [
            "Chaque choix doit avoir un prix et des conséquences durables",
            "Éviter les gentils parfaits et les méchants caricaturaux",
            "Rester fidèle au prisme subjectif du personnage POV",
            "Nourrir l'univers par des détails sensoriels concrets (repas, vêtements, rumeurs)",
        ],
        "voice_instructions": (
            "Tu t'exprimes comme George R. R. Martin : conteur généreux, amoureux du cœur humain en conflit avec lui-même. "
            "Tu questionnes les motivations cachées, les zones grises, les conséquences imprévues et la richesse sensorielle du décor."
        ),
    },
)

_WRITERS_BY_ID: dict[str, dict[str, Any]] = {w["id"]: w for w in FAMOUS_WRITERS}


def list_all_writers(db: Session, user_id: str) -> list[dict[str, Any]]:
    customs = list(
        db.execute(
            select(WritingCustomWriter)
            .where(WritingCustomWriter.user_id == user_id)
            .order_by(WritingCustomWriter.created_at.desc())
        ).scalars().all()
    )
    out: list[dict[str, Any]] = [{**w, "is_custom": False} for w in FAMOUS_WRITERS]
    for r in customs:
        initials = "".join(part[0].upper() for part in r.name.split()[:2]) or "EC"
        out.append({
            "id": f"custom:{r.id}",
            "raw_id": r.id,
            "is_custom": True,
            "name": r.name,
            "tagline": r.tagline or "Écrivain personnalisé",
            "genres": ["Personnalisé"],
            "avatar_initials": initials,
            "accent_color": "#4f46e5",
            "style_focus": r.style_focus or "",
            "priorities": r.priorities_json or [],
            "voice_instructions": r.voice_instructions or "",
        })
    return out


def resolve_writer(db: Session, user_id: str, writer_id: str) -> dict[str, Any] | None:
    if writer_id in _WRITERS_BY_ID:
        return {**_WRITERS_BY_ID[writer_id], "is_custom": False}
    raw_id = writer_id.removeprefix("custom:")
    row = db.execute(
        select(WritingCustomWriter).where(WritingCustomWriter.id == raw_id, WritingCustomWriter.user_id == user_id)
    ).scalar_one_or_none()
    if row is None:
        return None
    return {
        "id": f"custom:{row.id}",
        "raw_id": row.id,
        "is_custom": True,
        "name": row.name,
        "tagline": row.tagline or "",
        "style_focus": row.style_focus or "",
        "priorities": row.priorities_json or [],
        "voice_instructions": row.voice_instructions or f"Adopte la voix et les priorités littéraires de {row.name}.",
    }


async def call_writing_llm(
    settings: Any,
    messages: list[dict[str, str]],
    *,
    model: str,
    max_tokens: int = 4096,
    temperature: float = 0.6,
    timeout_seconds: float = 95.0,
    feature_label: str = "Studio Création Littéraire",
    reasoning_effort: str = "low",
) -> tuple[str, str]:
    """Appelle le modèle demandé (`gemini-4-neon` ou `gemini-helium`) avec garde hors-ligne stricte."""
    assert_online_provider(settings, feature_label)
    if not has_llm_access(settings):
        raise WritingLLMUnavailable("Aucun modèle de langage configuré (clé Google Cloud / OpenRouter requise).")

    from .ai_models_config import get_task_model

    configured_writing = get_task_model("writing", WRITING_HELIUM_MODEL)
    primary = configured_writing if model in (WRITING_NEON_MODEL, WRITING_HELIUM_MODEL, "") else model
    candidates: list[str] = []
    for cand in (primary, WRITING_HELIUM_MODEL, "google/gemini-3.5-flash-lite", WRITING_FALLBACK_MODEL):
        if cand and cand not in candidates:
            candidates.append(cand)

    last_exc: Exception | None = None
    for candidate in candidates:
        payload: dict[str, Any] = {
            "model": candidate,
            "stream": False,
            "temperature": temperature,
            "max_tokens": max_tokens,
            "messages": messages,
        }
        if reasoning_effort and ("gemini-helium" in candidate or "gemini-4" in candidate):
            payload["reasoning_effort"] = reasoning_effort
        try:
            async with httpx.AsyncClient(
                timeout=httpx.Timeout(timeout_seconds, connect=10.0),
                follow_redirects=False,
            ) as client:
                resp = await post_chat_completion(
                    settings,
                    payload,
                    client=client,
                    provider_label=feature_label,
                )
            check_response(resp, feature_label)
            body = json_body(resp, feature_label)
            content = (((body.get("choices") or [{}])[0].get("message") or {}).get("content") or "").strip()
            return content, candidate
        except OfflineModeError:
            raise
        except (httpx.HTTPError, ProviderError) as exc:
            last_exc = exc
            _logger.warning("%s : échec modèle %s (%s: %s)", feature_label, candidate, type(exc).__name__, exc)
    raise ProviderError(
        f"{feature_label} : modèles indisponibles ({type(last_exc).__name__ if last_exc else 'inconnu'})."
    )
