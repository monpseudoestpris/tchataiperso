"""Moteur d'orchestration du Studio « Arène de Réflexion ».

Confrontation multi-modèles de réflexion (2 à 6 sièges) :
- Round 1 : propositions indépendantes en parallèle « à l'aveugle » (zéro biais d'ancrage).
- Rounds 2..N : critiques croisées en parallèle (seules les réponses publiques circulent,
  jamais les chaînes de pensée internes) avec règle anti-complaisance stricte et badge
  d'évolution (`maintains` | `adjusts` | `concedes`).
- Verdict final : arbitrage structuré par un modèle Juge configurable.
"""

from __future__ import annotations

import asyncio
import logging
import re
import time
import unicodedata
from typing import Any, AsyncIterator

from . import providers
from .config import Settings
from .google_cloud import has_llm_access

_logger = logging.getLogger("clair.arena")

MIN_SEATS = 2
MAX_SEATS = 6
MAX_ROUNDS = 8
MAX_CONTEXT_CHARS = 60_000
MAX_ATTACHMENT_CHARS = 40_000
MAX_TOTAL_ATTACHMENTS = 5
MAX_IMAGE_DATA_URL_CHARS = 3_000_000

_IMAGE_DATA_URL_RE = re.compile(
    r"^data:image/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$",
    re.ASCII,
)

SEAT_COLORS: tuple[str, ...] = (
    "#4f46e5",
    "#0891b2",
    "#d97706",
    "#dc2626",
    "#059669",
    "#7c3aed",
)

ARENA_POSTURES: list[dict[str, str]] = [
    {
        "id": "neutral",
        "label": "Neutre (Modèle pur)",
        "short_label": "Neutre",
        "description": "Le modèle raisonne librement sans angle artificiel, avec son propre style analytique.",
        "instruction": (
            "Raisonne librement avec ta propre rigueur analytique, sans jouer de rôle artificiel. "
            "Privilégie la clarté, la précision technique et l'honnêteté intellectuelle."
        ),
    },
    {
        "id": "skeptic",
        "label": "Chasseur de failles & Contre-exemples",
        "short_label": "Sceptique",
        "description": "Traque les hypothèses non prouvées, cas limites, bugs subtils et contre-exemples destructeurs.",
        "instruction": (
            "Ta priorité absolue est la falsification : cherche activement les cas limites (edge cases), "
            "contre-exemples minimaux, hypothèses implicites fragiles, conditions de course et failles de sécurité. "
            "Ne valide jamais un argument tant qu'il résiste mal au pire cas."
        ),
    },
    {
        "id": "formalist",
        "label": "Formaliste · Preuve & Complexité",
        "short_label": "Formaliste",
        "description": "Exige des invariants, preuves de correction et bornes exactes de complexité temps/espace.",
        "instruction": (
            "Aborde le problème par les premiers principes mathématiques et algorithmiques : "
            "invariants, terminaison, preuve de correction, bornes asymptotiques (temps/espace, pire cas vs amorti). "
            "Dénonce toute approximation heuristique présentée comme une garantie."
        ),
    },
    {
        "id": "pragmatist",
        "label": "Pragmatique · Production & Perf",
        "short_label": "Pragmatique",
        "description": "Arbitre selon la simplicité, la latence réelle, la localité mémoire et la maintenabilité.",
        "instruction": (
            "Évalue chaque proposition à l'aune de l'ingénierie réelle : constantes cachées, localité cache, "
            "empreinte mémoire, simplicité d'implémentation, observabilité et coût de maintenance à long terme. "
            "Combats la sur-ingénierie inutile."
        ),
    },
    {
        "id": "alternative",
        "label": "Approche alternative",
        "short_label": "Alternatif",
        "description": "Explore un paradigme différent (autre structure de données, autre architecture, angle inattendu).",
        "instruction": (
            "Refuse la solution la plus évidente si un autre paradigme (structure de données différente, "
            "reformulation du problème, compromis inversé) offre un avantage décisif. "
            "Apporte systématiquement une voie distincte et argumentée."
        ),
    },
]

_POSTURE_MAP: dict[str, dict[str, str]] = {p["id"]: p for p in ARENA_POSTURES}

ARENA_PRESETS: list[dict[str, Any]] = [
    {
        "id": "algorithm",
        "label": "Revue d'Algorithme",
        "description": "Confronte preuve de correction, complexité, contre-exemples et performance réelle.",
        "default_rounds": 2,
        "default_reasoning_effort": "high",
        "seat_postures": ["formalist", "skeptic", "pragmatist"],
        "seat_labels": ["Formaliste", "Contre-exemples", "Pragmatique"],
    },
    {
        "id": "architecture",
        "label": "Architecture Système",
        "description": "Oppose simplicité opérationnelle, risques de panne/sécurité et architectures alternatives.",
        "default_rounds": 2,
        "default_reasoning_effort": "medium",
        "seat_postures": ["pragmatist", "skeptic", "alternative"],
        "seat_labels": ["Pragmatique", "Red-Team", "Alternative"],
    },
    {
        "id": "open",
        "label": "Sujet ouvert & Stratégie",
        "description": "Débat contradictoire sur une décision complexe, une thèse scientifique ou stratégique.",
        "default_rounds": 2,
        "default_reasoning_effort": "medium",
        "seat_postures": ["neutral", "skeptic", "alternative"],
        "seat_labels": ["Analyste", "Sceptique", "Contre-pied"],
    },
]

_ANTI_SYCOPHANCY_RULE = (
    "RÈGLE ANTI-COMPLAISANCE STRICTE :\n"
    "- Interdiction formelle des accords de politesse creux (« excellente analyse », « je suis globalement d'accord », « belle synthèse »).\n"
    "- Tu DOIS identifier des failles concrètes, hypothèses non prouvées, cas limites ou angles morts dans les propositions adverses.\n"
    "- Si un autre modèle a démontré une erreur réelle dans ta propre position, reconnais-la franchement et corrige-la sans esquiver.\n"
    "- Nomme explicitement les autres participants entre crochets (ex. `[Nom du siège]`) lorsque tu les attaques ou leur réponds."
)

_STANCE_MARKER_RE = re.compile(
    r"^\s*(?:\*{0,2})?\[?\s*POSITION\s*:\s*([^\n\]]+?)\s*\]?(?:\*{0,2})?\s*$",
    re.IGNORECASE | re.MULTILINE,
)


def _strip_accents(value: str) -> str:
    return "".join(
        ch for ch in unicodedata.normalize("NFD", value) if unicodedata.category(ch) != "Mn"
    )


def extract_stance_badge(content: str, round_number: int, *, has_prior_turns: bool = False) -> str:
    """Extrait le badge d'évolution de position (`initial` | `maintains` | `adjusts` | `concedes`)."""
    if round_number <= 1 and not has_prior_turns:
        return "initial"
    if not content:
        return "maintains"
    match = _STANCE_MARKER_RE.search(content[:400])
    if match:
        raw = _strip_accents(match.group(1)).strip().upper()
        if "RALLIE" in raw or "CONCEDE" in raw or "ABANDON" in raw:
            return "concedes"
        if "AJUSTE" in raw or "NUANCE" in raw or "REVISE" in raw or "MODIFIE" in raw:
            return "adjusts"
        if "MAINTIEN" in raw or "CONFIRME" in raw:
            return "maintains"
    head = _strip_accents(content[:350]).lower()
    if "je me rallie" in head or "j'adopte la proposition" in head:
        return "concedes"
    if "j'ajuste" in head or "je revise" in head or "je nuance" in head:
        return "adjusts"
    return "maintains"


def strip_stance_marker(content: str) -> str:
    """Retire la ligne technique `[POSITION: ...]` du début de la réponse affichée."""
    if not content:
        return ""
    cleaned = _STANCE_MARKER_RE.sub("", content, count=1)
    return cleaned.lstrip("\r\n ")


def get_posture_instruction(posture_id: str) -> str:
    posture = _POSTURE_MAP.get(posture_id) or _POSTURE_MAP["neutral"]
    return posture["instruction"]


def is_valid_image_data_url(value: Any) -> bool:
    """Valide strictement une data URI image raster (JPEG/PNG/WebP en base64, zéro SVG/URL externe)."""
    if not isinstance(value, str):
        return False
    if not value or len(value) > MAX_IMAGE_DATA_URL_CHARS:
        return False
    return bool(_IMAGE_DATA_URL_RE.match(value))


def extract_image_attachments(attachments: list[dict[str, Any]] | None) -> list[dict[str, Any]]:
    """Extrait les pièces jointes images valides (bornées par MAX_TOTAL_ATTACHMENTS)."""
    if not attachments:
        return []
    images: list[dict[str, Any]] = []
    for item in attachments[:MAX_TOTAL_ATTACHMENTS]:
        if not isinstance(item, dict):
            continue
        data_url = item.get("image_data_url")
        if is_valid_image_data_url(data_url):
            images.append(
                {
                    "filename": str(item.get("filename") or "image.jpg").strip()[:120],
                    "image_data_url": str(data_url),
                    "has_description": bool(str(item.get("content") or "").strip()),
                }
            )
    return images


def build_multimodal_user_content(
    text: str,
    attachments: list[dict[str, Any]] | None = None,
    *,
    include_images: bool = True,
) -> str | list[dict[str, Any]]:
    """Construit un contenu `user` texte simple ou multimodal OpenAI/Gemini.

    Lorsque toutes les images ont déjà été décrites en amont par le modèle vision
    (`content` non vide, injecté dans `text`), on envoie directement le texte enrichi
    à tous les modèles (compatibilité universelle, zéro surcoût multimodal répété).
    Les images sans description (débats antérieurs) conservent l'envoi multimodal natif.
    """
    images = extract_image_attachments(attachments)
    undescribed_images = [img for img in images if not img["has_description"]]
    if not undescribed_images:
        return text
    if not include_images:
        return (
            f"{text}\n\n"
            "[Note : des images sont jointes au débat mais ton modèle ne supporte pas la vision directe ; "
            "appuie-toi sur le texte fourni et les descriptions des autres participants.]"
        )
    return [
        {"type": "text", "text": text},
        *[{"type": "image_url", "image_url": {"url": img["image_data_url"]}} for img in undescribed_images],
    ]


def _model_supports_vision(settings: Settings, model_id: str) -> bool:
    """Détermine si un modèle supporte la vision (False uniquement si explicitement marqué vision=False)."""
    for pool_attr in ("models", "configured_models"):
        try:
            pool = getattr(settings, pool_attr, None) or []
        except Exception:
            pool = []
        for item in pool:
            if isinstance(item, dict) and item.get("id") == model_id:
                if "vision" in item:
                    return bool(item["vision"])
                return True
    return True


def build_context_block(
    topic: str,
    context_code: str = "",
    attachments: list[dict[str, Any]] | None = None,
    web_sources: list[dict[str, Any]] | None = None,
) -> str:
    """Construit le dossier d'entrée borné transmis aux modèles."""
    parts: list[str] = [f"SUJET / PROBLÈME :\n{topic.strip()}"]
    code_clean = (context_code or "").strip()
    if code_clean:
        if len(code_clean) > MAX_CONTEXT_CHARS:
            code_clean = code_clean[:MAX_CONTEXT_CHARS] + "\n... [tronqué pour respecter la fenêtre de contexte]"
        parts.append(f"CONTEXTE / CODE FOURNI :\n```\n{code_clean}\n```")

    if attachments:
        att_blocks: list[str] = []
        for item in attachments[:MAX_TOTAL_ATTACHMENTS]:
            fname = str(item.get("filename") or "fichier").strip()[:120]
            body = str(item.get("content") or "").strip()
            has_image = is_valid_image_data_url(item.get("image_data_url"))
            if has_image and body:
                if len(body) > MAX_ATTACHMENT_CHARS:
                    body = body[:MAX_ATTACHMENT_CHARS] + "\n... [tronqué]"
                att_blocks.append(f"--- Image jointe : {fname} (analyse OCR / Vision complète) ---\n{body}")
            elif has_image:
                att_blocks.append(f"--- Image jointe : {fname} (fournie visuellement ci-dessous) ---")
            elif body:
                if len(body) > MAX_ATTACHMENT_CHARS:
                    body = body[:MAX_ATTACHMENT_CHARS] + "\n... [tronqué]"
                att_blocks.append(f"--- Pièce jointe : {fname} ---\n{body}")
        if att_blocks:
            parts.append("PIÈCES JOINTES :\n" + "\n\n".join(att_blocks))

    if web_sources:
        src_lines: list[str] = []
        for idx, src in enumerate(web_sources[:6], start=1):
            title = str(src.get("title") or "Source").strip()[:160]
            url = str(src.get("url") or "").strip()[:240]
            snippet = str(src.get("snippet") or src.get("content") or "").strip()[:320]
            src_lines.append(f"[{idx}] {title} ({url})\n{snippet}")
        if src_lines:
            parts.append("SOURCES WEB (SearXNG) :\n" + "\n\n".join(src_lines))

    return "\n\n".join(parts)


def build_round1_messages(
    seat: dict[str, Any],
    *,
    topic: str,
    context_code: str = "",
    attachments: list[dict[str, Any]] | None = None,
    web_sources: list[dict[str, Any]] | None = None,
    preset_kind: str = "algorithm",
    user_directive: str = "",
    include_images: bool = True,
) -> list[dict[str, Any]]:
    """Construit les messages du Round 1 (« à l'aveugle » en parallèle)."""
    label = str(seat.get("label") or seat.get("model") or "Modèle")
    posture_id = str(seat.get("posture") or "neutral")
    posture_instr = get_posture_instruction(posture_id)
    directive_block = (
        f"\nCONSIGNE PARTICULIÈRE DE L'UTILISATEUR :\n{user_directive.strip()}\n"
        if user_directive.strip()
        else ""
    )

    system_prompt = (
        f"Tu participes à une Arène de Réflexion technique/analytique en tant que « {label} » "
        f"(domaine : {preset_kind}).\n"
        "Tu OUVRES le débat (Round 1) : les autres modèles vont ensuite lire ta proposition et te répondre ou t'attaquer.\n\n"
        f"POSTURE ÉPISTÉMIQUE :\n{posture_instr}\n\n"
        "DIRECTIVES D'OUVERTURE :\n"
        "- Expose ta meilleure analyse, architecture ou solution algorithmique de façon directe et rigoureuse.\n"
        "- Explicite tes hypothèses, compromis, complexité (si pertinent) et risques principaux.\n"
        "- Rédige en français clair, structuré en Markdown (blocs de code et formules LaTeX autorisés).\n"
        "- Pas d'introduction creuse : va droit au cœur du problème."
        f"{directive_block}"
    )

    user_text = build_context_block(topic, context_code, attachments, web_sources)
    user_content = build_multimodal_user_content(user_text, attachments, include_images=include_images)
    return [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": user_content},
    ]


def build_cross_exam_messages(
    seat: dict[str, Any],
    *,
    round_number: int,
    prior_turns: list[dict[str, Any]],
    topic: str,
    context_code: str = "",
    attachments: list[dict[str, Any]] | None = None,
    web_sources: list[dict[str, Any]] | None = None,
    user_directive: str = "",
    include_images: bool = True,
) -> list[dict[str, Any]]:
    """Construit les messages d'un Round 2+ (critiques croisées sur les réponses publiques uniquement)."""
    seat_id = str(seat.get("id") or "")
    label = str(seat.get("label") or seat.get("model") or "Modèle")
    posture_id = str(seat.get("posture") or "neutral")
    posture_instr = get_posture_instruction(posture_id)

    rounds_map: dict[int, list[dict[str, Any]]] = {}
    for turn in prior_turns:
        rnum = int(turn.get("round_number") or 1)
        rounds_map.setdefault(rnum, []).append(turn)

    transcript_parts: list[str] = []
    for rnum in sorted(rounds_map):
        transcript_parts.append(f"=== ROUND {rnum} ===")
        for turn in rounds_map[rnum]:
            is_self = str(turn.get("seat_id") or "") == seat_id
            t_label = str(turn.get("seat_label") or turn.get("model") or "Modèle")
            t_model = str(turn.get("model") or "")
            tag = "TOI" if is_self else "PAIR"
            body = str(turn.get("content") or "").strip()
            if not body:
                continue
            if len(body) > 6_000:
                body = body[:6_000] + "\n... [tronqué]"
            transcript_parts.append(f"[{t_label}] ({tag} · {t_model})\n{body}")

    transcript = "\n\n".join(transcript_parts) or "(Aucun échange précédent.)"
    directive_block = (
        f"\nINTERVENTION / NOUVELLE CONTRAINTE DE L'UTILISATEUR POUR CE ROUND {round_number} :\n"
        f"{user_directive.strip()}\n"
        "Tu dois impérativement intégrer cette contrainte ou répondre à cette question.\n"
        if user_directive.strip()
        else ""
    )

    system_prompt = (
        f"Tu participes au ROUND {round_number} d'une Arène de Réflexion en tant que « {label} ».\n\n"
        f"POSTURE ÉPISTÉMIQUE :\n{posture_instr}\n\n"
        f"{_ANTI_SYCOPHANCY_RULE}\n\n"
        "FORMAT OBLIGATOIRE DE TA RÉPONSE :\n"
        "Ligne 1 : écris exactement l'une de ces 3 balises selon l'évolution de ta position :\n"
        "  [POSITION: MAINTIENT]   (tu défends ton approche face aux critiques)\n"
        "  [POSITION: AJUSTE]      (tu corriges ou hybrides ton approche suite à des arguments valides)\n"
        "  [POSITION: SE RALLIE]   (un autre modèle a objectivement démontré une approche supérieure)\n\n"
        "Puis structure exactement en 3 sections Markdown :\n"
        "### 🎯 Critiques ciblées & Failles\n"
        "(Attaque précisément les arguments des autres en les nommant `[Nom]`, avec contre-exemples ou preuves.)\n\n"
        "### 🛡️ Défense & Révision\n"
        "(Réponds aux critiques reçues contre ta position et indique ce que tu corriges ou maintiens.)\n\n"
        "### 📌 Position actualisée\n"
        "(Synthèse concise et actionnable de ta proposition à l'issue de ce round.)"
        f"{directive_block}"
    )

    user_text = (
        f"{build_context_block(topic, context_code, attachments, web_sources)}\n\n"
        f"HISTORIQUE PUBLIC DES ROUNDS PRÉCÉDENTS :\n{transcript}\n\n"
        f"Produis maintenant ton intervention du Round {round_number}."
    )
    user_content = build_multimodal_user_content(user_text, attachments, include_images=include_images)
    return [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": user_content},
    ]


def build_verdict_messages(
    *,
    topic: str,
    context_code: str = "",
    attachments: list[dict[str, Any]] | None = None,
    web_sources: list[dict[str, Any]] | None = None,
    all_turns: list[dict[str, Any]],
    include_images: bool = True,
) -> list[dict[str, Any]]:
    """Construit les messages du Verdict final pour le modèle Juge."""
    rounds_map: dict[int, list[dict[str, Any]]] = {}
    for turn in all_turns:
        rnum = int(turn.get("round_number") or 1)
        rounds_map.setdefault(rnum, []).append(turn)

    transcript_parts: list[str] = []
    for rnum in sorted(rounds_map):
        transcript_parts.append(f"=== ROUND {rnum} ===")
        for turn in rounds_map[rnum]:
            t_label = str(turn.get("seat_label") or turn.get("model") or "Modèle")
            t_model = str(turn.get("model") or "")
            badge = str(turn.get("stance_badge") or "initial")
            body = str(turn.get("content") or "").strip()
            if not body:
                continue
            if len(body) > 6_000:
                body = body[:6_000] + "\n... [tronqué]"
            transcript_parts.append(f"[{t_label}] ({t_model} · statut={badge})\n{body}")

    transcript = "\n\n".join(transcript_parts) or "(Aucun tour enregistré.)"

    system_prompt = (
        "Tu es le Juge et Rapporteur impartial d'une Arène de Réflexion entre plusieurs modèles IA.\n"
        "Ta mission est de trancher objectivement sur la base des arguments, preuves et contre-exemples échangés.\n"
        "Ne fais pas un simple résumé modèle par modèle : produis une décision technique rigoureuse en français, "
        "structurée exactement avec ces 4 sections :\n\n"
        "## 🤝 Consensus acquis\n"
        "(Ce qui est solidement établi ou accepté par les participants après confrontation.)\n\n"
        "## ⚡ Points de rupture irréconciliables\n"
        "(Les désaccords profonds qui subsistent, les hypothèses divergentes et pourquoi ils comptent.)\n\n"
        "## 📊 Tableau comparatif des approches\n"
        "(Tableau Markdown comparant les approches majeures : complexité / performance / risques / cas d'usage optimal.)\n\n"
        "## 🏆 Solution & Recommandation retenue\n"
        "(Le verdict tranché, l'algorithme ou le plan d'action concret retenu — avec code final propre si pertinent.)"
    )

    user_text = (
        f"{build_context_block(topic, context_code, attachments, web_sources)}\n\n"
        f"INTÉGRALITÉ DES ÉCHANGES PUBLICS :\n{transcript}\n\n"
        "Rédige maintenant le Verdict final."
    )
    user_content = build_multimodal_user_content(user_text, attachments, include_images=include_images)
    return [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": user_content},
    ]


def _sampling_params_for_effort(effort: str | None) -> dict[str, Any] | None:
    clean = (effort or "").strip().lower()
    if clean in {"none", "minimal", "low", "medium", "high"}:
        return {"reasoning_effort": clean}
    return None


def _demo_seat_response(seat: dict[str, Any], round_number: int, topic: str, user_directive: str) -> tuple[str, str]:
    """Génère une réponse et une chaîne de pensée déterministes en mode démo/offline."""
    label = str(seat.get("label") or seat.get("model") or "Modèle")
    posture_id = str(seat.get("posture") or "neutral")
    snippet = (topic.strip() or "le sujet")[:80]
    thinking = (
        f"[Réflexion interne de {label} · Round {round_number} · posture={posture_id}]\n"
        f"1. Décomposition du problème « {snippet} » et vérification des cas limites.\n"
        f"2. Comparaison des compromis complexité temps/espace et robustesse."
    )
    if round_number == 1:
        content = (
            f"### Proposition initiale ({label})\n\n"
            f"Sur « {snippet} », l'approche recommandée sous l'angle **{posture_id}** repose sur "
            "une séparation claire des invariants et un coût asymptotique maîtrisé `O(n log n)`.\n\n"
            "- **Point fort** : comportement prévisible sur entrées dégénérées.\n"
            "- **Point de vigilance** : surveiller l'empreinte mémoire lorsque `n` dépasse 10^6."
        )
        return thinking, content

    badge_line = "[POSITION: AJUSTE]" if posture_id in {"pragmatist", "alternative"} else "[POSITION: MAINTIENT]"
    dir_note = (
        f"\n- **Prise en compte de la contrainte utilisateur** : « {user_directive.strip()[:120]} ».\n"
        if user_directive.strip()
        else ""
    )
    content = (
        f"{badge_line}\n\n"
        "### 🎯 Critiques ciblées & Failles\n"
        f"Les autres participants sous-estiment un cas limite critique sur « {snippet} » : "
        "lorsque les données sont fortement asymétriques, les garanties moyennes ne tiennent plus.\n\n"
        "### 🛡️ Défense & Révision\n"
        f"Je réponds aux objections reçues en resserrant la borne pire cas.{dir_note}\n"
        "### 📌 Position actualisée\n"
        f"L'architecture défendue par **{label}** reste la plus robuste si l'on ajoute un garde-fou explicite sur le pire cas."
    )
    return thinking, content


async def stream_arena_round(
    settings: Settings,
    *,
    topic: str,
    context_code: str,
    attachments: list[dict[str, Any]],
    seats: list[dict[str, Any]],
    round_number: int,
    prior_turns: list[dict[str, Any]],
    preset_kind: str = "algorithm",
    default_reasoning_effort: str = "medium",
    web_search_enabled: bool = False,
    existing_web_sources: list[dict[str, Any]] | None = None,
    user_directive: str = "",
    execution_mode: str = "sequential",
) -> AsyncIterator[dict[str, Any]]:
    """Exécute un round de l'Arène (séquentiel tour par tour par défaut, ou parallèle) en streaming SSE."""
    web_sources: list[dict[str, Any]] = list(existing_web_sources or [])
    demo_mode = bool(getattr(settings, "demo_mode", False)) or not has_llm_access(settings)
    is_sequential = (execution_mode or "sequential").strip().lower() != "parallel"

    if round_number == 1 and web_search_enabled and not web_sources:
        yield {"type": "status", "message": "Recherche web (SearXNG) pour ancrer le Round 1…"}
        if not demo_mode:
            try:
                raw_sources = await asyncio.wait_for(
                    providers.search_web(settings, topic[:240], limit=5),
                    timeout=14.0,
                )
                web_sources = [
                    {
                        "title": str(s.get("title") or "Source")[:180],
                        "url": str(s.get("url") or "")[:300],
                        "snippet": str(s.get("snippet") or s.get("content") or "")[:360],
                    }
                    for s in (raw_sources or [])[:5]
                    if s.get("url")
                ]
            except (providers.ProviderError, asyncio.TimeoutError) as exc:
                _logger.warning("Recherche web Arène indisponible: %s", exc)
        yield {"type": "web_sources", "sources": web_sources}

    if is_sequential:
        running_turns: list[dict[str, Any]] = list(prior_turns)
        round_turns: list[dict[str, Any]] = []
        for seat_index, seat in enumerate(seats):
            started_at = time.monotonic()
            seat_id = str(seat.get("id") or f"seat_{seat_index + 1}")
            seat_label = str(seat.get("label") or seat.get("model") or f"Modèle {seat_index + 1}")
            model_id = str(seat.get("model") or settings.default_model)
            posture_id = str(seat.get("posture") or "neutral")
            effort = str(seat.get("reasoning_effort") or default_reasoning_effort or "medium")
            has_prior = len(running_turns) > 0

            yield {
                "type": "status",
                "message": (
                    f"Round {round_number} · Tour {seat_index + 1}/{len(seats)} : {seat_label} "
                    + ("répond aux interventions précédentes…" if has_prior else "ouvre le débat…")
                ),
            }
            yield {
                "type": "seat_start",
                "round_number": round_number,
                "seat_index": seat_index,
                "seat_id": seat_id,
                "seat_label": seat_label,
                "model": model_id,
                "posture": posture_id,
                "reasoning_effort": effort,
            }

            thinking_parts: list[str] = []
            content_parts: list[str] = []
            error_message = ""

            try:
                if demo_mode:
                    demo_round_arg = 2 if has_prior else 1
                    demo_thinking, demo_content = _demo_seat_response(seat, demo_round_arg, topic, user_directive)
                    for offset in range(0, len(demo_thinking), 48):
                        chunk = demo_thinking[offset : offset + 48]
                        thinking_parts.append(chunk)
                        yield {"type": "seat_thought", "seat_id": seat_id, "round_number": round_number, "text": chunk}
                        await asyncio.sleep(0.004)
                    for offset in range(0, len(demo_content), 48):
                        chunk = demo_content[offset : offset + 48]
                        content_parts.append(chunk)
                        yield {"type": "seat_delta", "seat_id": seat_id, "round_number": round_number, "text": chunk}
                        await asyncio.sleep(0.004)
                else:
                    include_images = _model_supports_vision(settings, model_id)
                    if not has_prior:
                        messages = build_round1_messages(
                            seat,
                            topic=topic,
                            context_code=context_code,
                            attachments=attachments,
                            web_sources=web_sources,
                            preset_kind=preset_kind,
                            user_directive=user_directive,
                            include_images=include_images,
                        )
                    else:
                        messages = build_cross_exam_messages(
                            seat,
                            round_number=round_number,
                            prior_turns=running_turns,
                            topic=topic,
                            context_code=context_code,
                            attachments=attachments,
                            web_sources=web_sources,
                            user_directive=user_directive,
                            include_images=include_images,
                        )
                    sampling = _sampling_params_for_effort(effort)
                    async for event in providers.stream_chat_events(
                        settings,
                        messages,
                        model_id,
                        enable_cache=True,
                        sampling_params=sampling,
                    ):
                        ev_type = event.get("type")
                        text = str(event.get("text") or "")
                        if not text:
                            continue
                        if ev_type == "thought":
                            thinking_parts.append(text)
                            yield {"type": "seat_thought", "seat_id": seat_id, "round_number": round_number, "text": text}
                        elif ev_type == "delta":
                            content_parts.append(text)
                            yield {"type": "seat_delta", "seat_id": seat_id, "round_number": round_number, "text": text}
            except providers.ProviderError as exc:
                error_message = str(exc) or f"Erreur fournisseur pour {model_id}."
                _logger.warning("Erreur fournisseur Arène (%s): %s", model_id, error_message)

            duration_ms = int((time.monotonic() - started_at) * 1000)
            raw_content = "".join(content_parts).strip()
            full_thinking = "".join(thinking_parts).strip()
            stance_badge = extract_stance_badge(raw_content, round_number, has_prior_turns=has_prior)
            cleaned_content = strip_stance_marker(raw_content) if has_prior else raw_content

            turn_payload = {
                "round_number": round_number,
                "seat_index": seat_index,
                "seat_id": seat_id,
                "seat_label": seat_label,
                "model": model_id,
                "posture": posture_id,
                "reasoning_effort": effort,
                "user_directive": user_directive.strip(),
                "thinking": full_thinking,
                "content": cleaned_content,
                "stance_badge": stance_badge,
                "duration_ms": duration_ms,
                "error_message": error_message,
            }
            round_turns.append(turn_payload)
            if cleaned_content:
                running_turns.append(turn_payload)

            if error_message and not cleaned_content:
                yield {
                    "type": "seat_error",
                    "round_number": round_number,
                    "seat_id": seat_id,
                    "error": error_message,
                    "duration_ms": duration_ms,
                }
            else:
                yield {
                    "type": "seat_done",
                    "round_number": round_number,
                    "seat_id": seat_id,
                    "stance_badge": stance_badge,
                    "duration_ms": duration_ms,
                    "content": cleaned_content,
                    "thinking": full_thinking,
                    "error_message": error_message,
                }

        yield {
            "type": "round_done",
            "round_number": round_number,
            "turns": round_turns,
            "web_sources": web_sources,
        }
        return

    yield {
        "type": "status",
        "message": (
            f"Round {round_number} · Propositions indépendantes ({len(seats)} modèles en parallèle)…"
            if round_number == 1
            else f"Round {round_number} · Critiques croisées ({len(seats)} modèles en parallèle)…"
        ),
    }

    queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue()
    results_by_index: dict[int, dict[str, Any]] = {}

    async def _run_seat(seat_index: int, seat: dict[str, Any]) -> None:
        started_at = time.monotonic()
        seat_id = str(seat.get("id") or f"seat_{seat_index + 1}")
        seat_label = str(seat.get("label") or seat.get("model") or f"Modèle {seat_index + 1}")
        model_id = str(seat.get("model") or settings.default_model)
        posture_id = str(seat.get("posture") or "neutral")
        effort = str(seat.get("reasoning_effort") or default_reasoning_effort or "medium")

        await queue.put(
            {
                "type": "seat_start",
                "round_number": round_number,
                "seat_index": seat_index,
                "seat_id": seat_id,
                "seat_label": seat_label,
                "model": model_id,
                "posture": posture_id,
                "reasoning_effort": effort,
            }
        )

        thinking_parts: list[str] = []
        content_parts: list[str] = []
        error_message = ""

        try:
            if demo_mode:
                demo_thinking, demo_content = _demo_seat_response(seat, round_number, topic, user_directive)
                for offset in range(0, len(demo_thinking), 48):
                    chunk = demo_thinking[offset : offset + 48]
                    thinking_parts.append(chunk)
                    await queue.put({"type": "seat_thought", "seat_id": seat_id, "round_number": round_number, "text": chunk})
                    await asyncio.sleep(0.004)
                for offset in range(0, len(demo_content), 48):
                    chunk = demo_content[offset : offset + 48]
                    content_parts.append(chunk)
                    await queue.put({"type": "seat_delta", "seat_id": seat_id, "round_number": round_number, "text": chunk})
                    await asyncio.sleep(0.004)
            else:
                include_images = _model_supports_vision(settings, model_id)
                if round_number == 1:
                    messages = build_round1_messages(
                        seat,
                        topic=topic,
                        context_code=context_code,
                        attachments=attachments,
                        web_sources=web_sources,
                        preset_kind=preset_kind,
                        user_directive=user_directive,
                        include_images=include_images,
                    )
                else:
                    messages = build_cross_exam_messages(
                        seat,
                        round_number=round_number,
                        prior_turns=prior_turns,
                        topic=topic,
                        context_code=context_code,
                        attachments=attachments,
                        web_sources=web_sources,
                        user_directive=user_directive,
                        include_images=include_images,
                    )

                sampling = _sampling_params_for_effort(effort)
                async for event in providers.stream_chat_events(
                    settings,
                    messages,
                    model_id,
                    enable_cache=True,
                    sampling_params=sampling,
                ):
                    ev_type = event.get("type")
                    text = str(event.get("text") or "")
                    if not text:
                        continue
                    if ev_type == "thought":
                        thinking_parts.append(text)
                        await queue.put(
                            {"type": "seat_thought", "seat_id": seat_id, "round_number": round_number, "text": text}
                        )
                    elif ev_type == "delta":
                        content_parts.append(text)
                        await queue.put(
                            {"type": "seat_delta", "seat_id": seat_id, "round_number": round_number, "text": text}
                        )
        except providers.ProviderError as exc:
            error_message = str(exc) or f"Erreur fournisseur pour {model_id}."
            _logger.warning("Erreur fournisseur Arène (%s): %s", model_id, error_message)
        except asyncio.CancelledError:
            raise

        duration_ms = int((time.monotonic() - started_at) * 1000)
        raw_content = "".join(content_parts).strip()
        full_thinking = "".join(thinking_parts).strip()
        stance_badge = extract_stance_badge(raw_content, round_number)
        cleaned_content = strip_stance_marker(raw_content) if round_number > 1 else raw_content

        turn_payload = {
            "round_number": round_number,
            "seat_index": seat_index,
            "seat_id": seat_id,
            "seat_label": seat_label,
            "model": model_id,
            "posture": posture_id,
            "reasoning_effort": effort,
            "user_directive": user_directive.strip(),
            "thinking": full_thinking,
            "content": cleaned_content,
            "stance_badge": stance_badge,
            "duration_ms": duration_ms,
            "error_message": error_message,
        }
        results_by_index[seat_index] = turn_payload

        if error_message and not cleaned_content:
            await queue.put(
                {
                    "type": "seat_error",
                    "round_number": round_number,
                    "seat_id": seat_id,
                    "error": error_message,
                    "duration_ms": duration_ms,
                }
            )
        else:
            await queue.put(
                {
                    "type": "seat_done",
                    "round_number": round_number,
                    "seat_id": seat_id,
                    "stance_badge": stance_badge,
                    "duration_ms": duration_ms,
                    "content": cleaned_content,
                    "thinking": full_thinking,
                    "error_message": error_message,
                }
            )
        await queue.put({"type": "_task_finished", "seat_index": seat_index})

    tasks = [asyncio.create_task(_run_seat(idx, seat)) for idx, seat in enumerate(seats)]
    finished_count = 0
    total_tasks = len(tasks)

    try:
        while finished_count < total_tasks:
            try:
                event = await asyncio.wait_for(queue.get(), timeout=2.0)
            except asyncio.TimeoutError:
                yield {"type": "ping"}
                continue
            if event.get("type") == "_task_finished":
                finished_count += 1
                continue
            yield event

        for task in tasks:
            if not task.cancelled():
                exc = task.exception()
                if exc is not None:
                    raise exc
    finally:
        for task in tasks:
            if not task.done():
                task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)

    ordered_turns = [results_by_index[i] for i in sorted(results_by_index)]
    yield {
        "type": "round_done",
        "round_number": round_number,
        "turns": ordered_turns,
        "web_sources": web_sources,
    }


async def stream_arena_verdict(
    settings: Settings,
    *,
    topic: str,
    context_code: str,
    attachments: list[dict[str, Any]],
    web_sources: list[dict[str, Any]],
    all_turns: list[dict[str, Any]],
    judge_model: str,
    reasoning_effort: str = "high",
) -> AsyncIterator[dict[str, Any]]:
    """Streame le Verdict final du modèle Juge."""
    started_at = time.monotonic()
    resolved_judge = (judge_model or "").strip() or settings.default_model
    demo_mode = bool(getattr(settings, "demo_mode", False)) or not has_llm_access(settings)

    yield {"type": "verdict_start", "model": resolved_judge, "reasoning_effort": reasoning_effort}
    thinking_parts: list[str] = []
    content_parts: list[str] = []

    if demo_mode:
        demo_thinking = f"[Arbitrage du Juge {resolved_judge}] Croisement des {len(all_turns)} interventions."
        demo_content = (
            "## 🤝 Consensus acquis\n"
            "- Tous les modèles convergent sur la nécessité de borner le pire cas et de valider les entrées.\n\n"
            "## ⚡ Points de rupture irréconciliables\n"
            "- Compromis latence mémoire vs simplicité d'implémentation.\n\n"
            "## 📊 Tableau comparatif des approches\n"
            "| Approche | Complexité | Risque principal | Cas optimal |\n"
            "| --- | --- | --- | --- |\n"
            "| Formaliste | O(n log n) garanti | Surcoût constant | Données adverses |\n"
            "| Pragmatique | O(n) amorti | Pire cas dégénéré | Trafic standard |\n\n"
            "## 🏆 Solution & Recommandation retenue\n"
            f"Verdict rendu par **{resolved_judge}** : adopter l'approche hybride avec garde-fou pire cas explicite et jeu de tests sur entrées dégénérées."
        )
        for offset in range(0, len(demo_thinking), 48):
            chunk = demo_thinking[offset : offset + 48]
            thinking_parts.append(chunk)
            yield {"type": "verdict_thought", "text": chunk}
            await asyncio.sleep(0.004)
        for offset in range(0, len(demo_content), 48):
            chunk = demo_content[offset : offset + 48]
            content_parts.append(chunk)
            yield {"type": "verdict_delta", "text": chunk}
            await asyncio.sleep(0.004)
    else:
        messages = build_verdict_messages(
            topic=topic,
            context_code=context_code,
            attachments=attachments,
            web_sources=web_sources,
            all_turns=all_turns,
            include_images=_model_supports_vision(settings, resolved_judge),
        )
        sampling = _sampling_params_for_effort(reasoning_effort)
        async for event in providers.stream_chat_events(
            settings,
            messages,
            resolved_judge,
            enable_cache=True,
            sampling_params=sampling,
        ):
            ev_type = event.get("type")
            text = str(event.get("text") or "")
            if not text:
                continue
            if ev_type == "thought":
                thinking_parts.append(text)
                yield {"type": "verdict_thought", "text": text}
            elif ev_type == "delta":
                content_parts.append(text)
                yield {"type": "verdict_delta", "text": text}

    duration_ms = int((time.monotonic() - started_at) * 1000)
    yield {
        "type": "verdict_done",
        "model": resolved_judge,
        "reasoning_effort": reasoning_effort,
        "thinking": "".join(thinking_parts).strip(),
        "content": "".join(content_parts).strip(),
        "duration_ms": duration_ms,
    }
