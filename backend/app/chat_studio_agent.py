"""Orchestrateur d'intention et boucle streaming des outils Studio & Finance du tchat.

Active uniquement les domaines d'outils pertinents selon le message utilisateur (ou une
commande explicite `/outil`), exécute les outils avec préservation `thoughtSignature`
(Google Cloud Vertex / OpenRouter), gère le repli JSON si le modèle ne supporte pas le
function calling natif, et fournit un mode déterministe pour les commandes `/` et `DEMO_MODE`.
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
import unicodedata
from collections.abc import AsyncIterator, Iterable
from typing import Any

import httpx

from . import finance_chat_agent, providers
from .user_modules import (
    disabled_chat_studio_domains,
    disabled_workspace_targets,
    is_module_disabled,
    module_for_slash_command,
)
from .chat_studio_tools import (
    STUDIO_TOOLS_BY_NAME,
    StudioToolContext,
    action_to_source_entry,
    execute_chat_studio_tool,
    format_studio_tool_status,
    get_studio_tools_for_domains,
)
from .config import Settings
from .finance_chat_tools import (
    FINANCE_CHAT_TOOLS,
    FinanceToolContext,
    execute_finance_tool,
    format_tool_status_label,
)
from .finance_write_tools import FINANCE_WRITE_CHAT_TOOLS
from .google_cloud import post_chat_completion

_logger = logging.getLogger("uvicorn.error")

_MAX_LLM_TURNS = 5
_MAX_TOOL_CALLS = 8
_STUDIO_TOOL_TIMEOUT = 180.0
_FINANCE_TOOL_TIMEOUT = 30.0
_MAX_TOOL_OUTPUT_CHARS = 24000
_ROUTER_TIMEOUT = httpx.Timeout(25.0, connect=8.0, pool=8.0)

_FINANCE_TOOL_NAMES: frozenset[str] = frozenset(
    t["function"]["name"] for t in [*FINANCE_CHAT_TOOLS, *FINANCE_WRITE_CHAT_TOOLS]
)
_STUDIO_TOOL_NAMES: frozenset[str] = frozenset(STUDIO_TOOLS_BY_NAME.keys())


def _fold(text: str) -> str:
    norm = unicodedata.normalize("NFKD", str(text or ""))
    folded = "".join(ch for ch in norm if not unicodedata.combining(ch)).lower()
    return folded.replace("’", "'")


# ---------------------------------------------------------------------------
# Commandes rapides `/outil` & Détection d'intention en langage naturel
# ---------------------------------------------------------------------------

_SLASH_COMMAND_MAP: dict[str, tuple[str, str, dict[str, Any]]] = {
    "presentation": ("presentations", "studio_presentations", {"operation": "create_plan"}),
    "presentations": ("presentations", "studio_presentations", {"operation": "list"}),
    "slides": ("presentations", "studio_presentations", {"operation": "create_plan"}),
    "diapo": ("presentations", "studio_presentations", {"operation": "create_plan"}),
    "pages": ("pages", "studio_pages", {"operation": "create_draft", "kind": "page"}),
    "page": ("pages", "studio_pages", {"operation": "create_draft", "kind": "page"}),
    "app": ("components", "studio_components", {"operation": "open_studio"}),
    "composants": ("components", "studio_components", {"operation": "open_studio"}),
    "composant": ("components", "studio_components", {"operation": "open_wizard"}),
    "atelier": ("components", "studio_components", {"operation": "open_wizard"}),
    "finance": ("finance", "studio_finance", {"tab": "search_indices"}),
    "bourse": ("finance", "studio_finance", {"tab": "search_indices"}),
    "cockpit": ("finance", "studio_finance", {"tab": "cockpit"}),
    "journal": ("finance", "studio_finance", {"tab": "journal"}),
    "portefeuille": ("finance", "studio_finance", {"tab": "portfolio"}),
    "portefeuilles": ("finance", "studio_finance", {"tab": "portfolio"}),
    "backtest": ("finance", "studio_finance", {"tab": "backtest"}),
    "screener": ("finance", "studio_finance", {"tab": "screener"}),
    "watchlist": ("finance", "studio_finance", {"tab": "search_indices"}),
    "synchro": ("finance", "studio_finance", {"tab": "data_sync"}),
    "youtube": ("videos", "studio_videos", {"operation": "open_library"}),
    "videos": ("videos", "studio_videos", {"operation": "open_library"}),
    "video": ("videos", "studio_videos", {"operation": "open_library"}),
    "musique": ("sound", "studio_sound", {"operation": "open_studio", "tab": "music"}),
    "music": ("sound", "studio_sound", {"operation": "open_studio", "tab": "music"}),
    "voix": ("sound", "studio_sound", {"operation": "open_studio", "tab": "voice"}),
    "narration": ("sound", "studio_sound", {"operation": "open_studio", "tab": "voice"}),
    "son": ("sound", "studio_sound", {"operation": "open_studio", "tab": "effects"}),
    "sons": ("sound", "studio_sound", {"operation": "list", "tab": "library"}),
    "audio": ("sound", "studio_sound", {"operation": "open_studio", "tab": "music"}),
    "image": ("images", "studio_images", {"operation": "open_studio", "mode": "generate"}),
    "bd": ("images", "studio_images", {"operation": "open_studio", "mode": "comic"}),
    "comic": ("images", "studio_images", {"operation": "open_studio", "mode": "comic"}),
    "illustration": ("images", "studio_images", {"operation": "generate", "mode": "illustration_nb3", "auto_open": False}),
    "nb3": ("images", "studio_images", {"operation": "generate", "mode": "illustration_nb3", "auto_open": False}),
    "planche": ("images", "studio_images", {"operation": "generate", "mode": "illustration_nb3", "auto_open": False}),
    "svg": ("images", "studio_images", {"operation": "open_studio", "mode": "svg"}),
    "upscale": ("images", "studio_images", {"operation": "open_studio", "mode": "upscale"}),
    "livret": ("visual_docs", "studio_visual_docs", {"operation": "open_reader"}),
    "docs": ("visual_docs", "studio_visual_docs", {"operation": "open_reader"}),
    "liseuse": ("visual_docs", "studio_visual_docs", {"operation": "open_reader"}),
    "deepsearch": ("workspace", "studio_workspace", {"target": "deep_search", "operation": "open"}),
    "cours": ("courses", "studio_courses", {"operation": "open_studio", "tab": "course"}),
    "apprendre": ("courses", "studio_courses", {"operation": "open_studio", "tab": "course"}),
    "oscours": ("courses", "studio_courses", {"operation": "open_oscours"}),
    "exos": ("courses", "studio_courses", {"operation": "open_studio", "tab": "exercises"}),
    "exercices": ("courses", "studio_courses", {"operation": "open_studio", "tab": "exercises"}),
    "methodo": ("courses", "studio_courses", {"operation": "open_studio", "tab": "methodo"}),
    "automatismes": ("courses", "studio_courses", {"operation": "open_studio", "tab": "methodo"}),
    "langue": ("language", "studio_language", {"operation": "open_studio", "tab": "conversation"}),
    "langues": ("language", "studio_language", {"operation": "open_studio", "tab": "conversation"}),
    "prononciation": ("language", "studio_language", {"operation": "open_studio", "tab": "pronunciation"}),
    "code": ("code", "studio_code", {"operation": "open_studio"}),
    "arene": ("arena", "studio_arena", {"operation": "open_studio"}),
    "arena": ("arena", "studio_arena", {"operation": "open_studio"}),
    "reviser": ("workspace", "studio_workspace", {"target": "study", "operation": "open"}),
    "flashcards": ("workspace", "studio_workspace", {"target": "study", "operation": "open", "sub_mode": "flashcards"}),
    "quiz": ("workspace", "studio_workspace", {"target": "study", "operation": "open", "sub_mode": "quiz"}),
    "canvas": ("workspace", "studio_workspace", {"target": "canvas", "operation": "open"}),
    "blog": ("workspace", "studio_workspace", {"target": "blogs", "operation": "open"}),
    "blogs": ("workspace", "studio_workspace", {"target": "blogs", "operation": "list"}),
    "conseil": ("workspace", "studio_workspace", {"target": "multi_agent", "operation": "open"}),
    "hermes": ("workspace", "studio_workspace", {"target": "hermes", "operation": "open"}),
    "espace": ("workspace", "studio_workspace", {"target": "topics", "operation": "open"}),
    "espaces": ("workspace", "studio_workspace", {"target": "topics", "operation": "open"}),
    "memoire": ("workspace", "studio_workspace", {"target": "memories", "operation": "open"}),
    "souvenirs": ("workspace", "studio_workspace", {"target": "memories", "operation": "open"}),
    "competences": ("workspace", "studio_workspace", {"target": "skills", "operation": "open"}),
    "skills": ("workspace", "studio_workspace", {"target": "skills", "operation": "open"}),
    "vocal": ("workspace", "studio_workspace", {"target": "voice_fullscreen", "operation": "open"}),
    "jarvis": ("workspace", "studio_workspace", {"target": "voice_fullscreen", "operation": "open"}),
    "notes": ("notes", "studio_notes", {"operation": "open_studio"}),
    "note": ("notes", "studio_notes", {"operation": "search"}),
    "cerveau": ("notes", "studio_notes", {"operation": "open_studio"}),
    "outils": ("workspace", "studio_workspace", {"target": "toolbox", "operation": "open"}),
}

_SLASH_RE = re.compile(r"^\s*/([a-zA-Z0-9_\u00C0-\u017F-]+)(?:\s+(.*))?$", re.DOTALL)

_ACTION_VERB = (
    r"(?:fais(?:-moi)?|faire|cree(?:-moi)?|creer|genere(?:-moi)?|generer|prepare(?:-moi)?|preparer|"
    r"lance(?:-moi)?|lancer|ouvre(?:-moi)?|ouvrir|affiche(?:-moi)?|afficher|montre(?:-moi)?|montrer|"
    r"compose(?:-moi)?|composer|dessine(?:-moi)?|dessiner|transforme|convertis|construis|redige|concois)"
)

_PRESENTATIONS_RE = re.compile(
    rf"(?:studio\s+presentations?|mes\s+presentations?|"
    rf"{_ACTION_VERB}\b[^\n.!?]{{0,65}}\b(?:une?\s+presentation|des\s+slides|un\s+diaporama|un\s+deck|mes\s+presentations?|le\s+studio\s+presentations?)|"
    rf"^(?:une?\s+)?presentation\s+(?:sur|de|du|des)\b)",
    re.IGNORECASE,
)

_PAGES_RE = re.compile(
    rf"(?:(?:mon)?clair\s+pages?|mes\s+pages\s+(?:mon)?clair|mes\s+mini[- ]?apps?|"
    rf"{_ACTION_VERB}\b[^\n.!?]{{0,65}}\b(?:une?\s+page\s+(?:(?:mon)?clair|web|html|interactive)|une?\s+fiche\s+a4|un\s+cheat\s*sheet|une?\s+antiseche|une?\s+mini[- ]?app(?:lication)?|mes\s+pages))",
    re.IGNORECASE,
)

_COMPONENTS_RE = re.compile(
    rf"(?:mes\s+composants?(?:\s+dynamiques?)?|fabrique\s+de\s+composants?|bibliotheque\s+de\s+composants?|"
    rf"{_ACTION_VERB}\b[^\n.!?]{{0,65}}\b(?:un\s+composant(?:\s+dynamique)?|mes\s+composants?|un\s+outil\s+dynamique|la\s+fabrique\s+de\s+composants?))",
    re.IGNORECASE,
)

_FINANCE_UI_RE = re.compile(
    r"(?:(?:ouvre(?:-moi)?|ouvrir|lance(?:-moi)?|lancer|affiche(?:-moi)?|afficher|montre(?:-moi)?|montrer|voir|consulte|lis)\b"
    r"[^\n.!?]{0,55}\b(?:l['']outil\s+finances?|marches?\s+financiers?|tableau\s+de\s+bord\s+financier|"
    r"le\s+screener|mes\s+watchlists?|ma\s+watchlist|mes\s+listes?\s+de\s+suivi|"
    r"le\s+cockpit(?:\s+pro)?|uncle\s+stock|le\s+journal\s+de\s+la\s+bourse|journal\s+bourse|"
    r"mes\s+portefeuilles?|mon\s+portefeuille|grand\s+stratege|generateur\s+de\s+portefeuilles?|mes\s+fiches?\s+slides?|"
    r"donnees?\s+(?:et|&)\s+synchro|synchro(?:nisation)?\s+eodhd|trading\s+replay|defi\s+replay|"
    r"(?:la\s+)?courbe\s+(?:de|du|d[''])|(?:le\s+)?graphique\s+(?:de|du|d[''])|(?:la\s+)?fiche\s+(?:boursiere|valeur|de\s+l['']action))|"
    r"\b(?:journal\s+de\s+la\s+bourse|cockpit\s+pro|mon\s+portefeuille\s+(?:pea|cto|bourse)|mes\s+portefeuilles)\b)",
    re.IGNORECASE,
)

_VIDEOS_RE = re.compile(
    r"(?:mes\s+videos|ma\s+videotheque|bibliotheque\s+youtube|videotheque\s+youtube|videos?\s+sauvegardees?|"
    r"(?:ouvre(?:-moi)?|ouvrir|lance|cherche|trouve|liste|montre|ajoute|importe|enregistre|sauvegarde)\b"
    r"[^\n.!?]{0,65}\b(?:bibliotheque\s+youtube|videotheque|mes\s+videos|videos?\s+youtube)|"
    r"(?:suis|suivre|abonne(?:-moi)?|abonner)\b[^\n.!?]{0,45}\bchaine(?:\s+youtube)?\b|"
    r"(?:recupere|recupere-moi|importe|resume|analyse)\b[^\n.!?]{0,40}\b\d{1,2}\s+dernieres?\s+videos?\b|"
    r"(?:check|verifie|actualise|rafraichis|nouvelles?\s+videos?)\b[^\n.!?]{0,65}\b(?:chaines?(?:\s+youtube)?|youtube)\b)",
    re.IGNORECASE,
)

_SOUND_RE = re.compile(
    rf"(?:studio\s+(?:son|audio)|sons?\s+(?:et|&)\s+musiques?|bibliotheque\s+(?:audio|de\s+sons)|mes\s+sons|mes\s+musiques|lyria\s*[234]?|chirp\s*3|"
    rf"{_ACTION_VERB}\b[^\n.!?]{{0,65}}\b(?:une?\s+musique|un\s+morceau|une?\s+piste\s+(?:audio|musicale)|"
    rf"une?\s+instru(?:mentale?)?|un\s+effet\s+sonore|un\s+bruitage|un\s+son\s+d[''e]|du\s+son|une?\s+narration|une?\s+voix\s+off|un\s+dialogue\s+audio))",
    re.IGNORECASE,
)

_IMAGES_RE = re.compile(
    rf"(?:studio\s+image|galerie\s+d['']images|mes\s+images\s+generees|nano\s+banana(?:\s*3)?|"
    rf"{_ACTION_VERB}\b[^\n.!?]{{0,65}}\b(?:une?\s+image|une?\s+illustration|une?\s+planche\s+illustree|une?\s+affiche|un\s+poster|"
    rf"une?\s+(?:bd|bande\s+dessinee)|un\s+storyboard|un\s+(?:logo|icone|vecteur|fichier)\s+svg|en\s+svg|un\s+upscale)|"
    rf"\b(?:vectorise|vectoriser|upscale|agrandir\s+l['']image)\b)",
    re.IGNORECASE,
)

_VISUAL_DOCS_RE = re.compile(
    r"(?:documents?\s+illustres?|liseuse\s+3d|mes\s+livrets|"
    r"(?:ouvre(?:-moi)?|ouvrir|attache|attacher|charge|importe|ingere|ingerer|cherche|liste|montre)\b"
    r"[^\n.!?]{0,65}\b(?:documents?\s+illustres?|livret(?:\s+de\s+regles)?|regles?\s+du\s+jeu|manuel\s+illustre|liseuse))",
    re.IGNORECASE,
)

_NOTES_RE = re.compile(
    r"(?:deuxieme\s+cerveau|second\s+brain|coffre\s+markdown|mes\s+notes\b|"
    r"(?:cherche|recherche|retrouve|lis|ouvre|cree|ajoute|note|enregistre)\b[^\n.!?]{0,55}\b(?:dans\s+(?:mes\s+notes|mon\s+deuxieme\s+cerveau)|une?\s+note\b))",
    re.IGNORECASE,
)

_COURSES_RE = re.compile(
    r"(?:studio\s+cours|flashback|mode\s+oscours|\boscours\b|fiches?\s+methodo|flash\s+reflexe|"
    r"(?:mes\s+flashcards?\s+(?:dues?|a\s+reviser)|quelles?\s+flashcards?)|"
    r"(?:ouvre(?:-moi)?|ouvrir|lance(?:-moi)?|lancer|liste|montre|voir)\b[^\n.!?]{0,55}\b(?:mes\s+cours|mes\s+chapitres|studio\s+cours|mes\s+exercices|methodo))",
    re.IGNORECASE,
)

_LANGUAGE_RE = re.compile(
    r"(?:studio\s+langues?|mode\s+prononciation|travailler\s+ma\s+prononciation|"
    r"(?:ouvre(?:-moi)?|ouvrir|lance(?:-moi)?|lancer|pratique|pratiquer|liste|montre)\b[^\n.!?]{0,55}\b(?:studio\s+langues?|ma\s+prononciation|mes\s+langues|mon\s+profil\s+de\s+langue))",
    re.IGNORECASE,
)

_CODE_STUDIO_RE = re.compile(
    r"(?:studio\s+code|(?:ouvre(?:-moi)?|ouvrir|lance(?:-moi)?|lancer|liste|montre)\b[^\n.!?]{0,55}\b(?:studio\s+code|mes\s+parcours\s+code|mes\s+exercices?\s+de\s+code))",
    re.IGNORECASE,
)

_ARENA_RE = re.compile(
    r"(?:arene\s+de\s+reflexion|l['']arene\b|(?:ouvre(?:-moi)?|ouvrir|lance(?:-moi)?|lancer|liste|montre|lis)\b[^\n.!?]{0,55}\b(?:l['']arene|mes\s+debats?|le\s+verdict\s+du\s+debat))",
    re.IGNORECASE,
)

_WORKSPACE_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    (
        "deep_search",
        re.compile(
            r"(?:(?:lance|lancer|fais|faire|ouvre|ouvrir|demarre)\b[^\n.!?]{0,50}\b(?:un\s+deep\s*search|une?\s+recherche\s+approfondie|mes\s+rapports?\s+deep\s*search))",
            re.IGNORECASE,
        ),
    ),
    (
        "learn",
        re.compile(
            r"(?:mode\s+apprendre|cours\s+(?:et|&)\s+formations|mes\s+cours\s+sauvegardes|"
            r"(?:fais(?:-moi)?|faire|cree(?:-moi)?|creer|prepare(?:-moi)?|preparer|lance|ouvre|ouvrir)\b[^\n.!?]{0,55}\b(?:un\s+cours(?:\s+complet|\s+magistral)?|une\s+formation|mes\s+cours))",
            re.IGNORECASE,
        ),
    ),
    (
        "study",
        re.compile(
            r"(?:mode\s+reviser|(?:ouvre(?:-moi)?|ouvrir|lance(?:-moi)?|lancer)\b[^\n.!?]{0,50}\b(?:le\s+mode\s+reviser|l['']outil\s+reviser|les\s+flashcards?\s+3d))",
            re.IGNORECASE,
        ),
    ),
    (
        "canvas",
        re.compile(
            r"(?:canvas\s+code|code\s+canvas|(?:ouvre(?:-moi)?|ouvrir|lance(?:-moi)?|lancer|code(?:-moi)?|developpe|cree)\b[^\n.!?]{0,60}\b(?:dans\s+le\s+canvas|le\s+canvas))",
            re.IGNORECASE,
        ),
    ),
    (
        "blogs",
        re.compile(
            r"(?:blogs?\s+d['']actualites?|mes\s+blogs|(?:cree(?:-moi)?|creer|fais(?:-moi)?|faire|genere|ouvre(?:-moi)?|ouvrir|lance)\b[^\n.!?]{0,55}\b(?:un\s+blog|mes\s+blogs|blog\s+de\s+veille))",
            re.IGNORECASE,
        ),
    ),
    (
        "multi_agent",
        re.compile(
            r"(?:conseil\s+ia|conseil\s+multi[- ]?agents?|(?:ouvre|ouvrir|lance|lancer|configure|organise)\b[^\n.!?]{0,55}\b(?:le\s+conseil\s+ia|multi[- ]?agents?|un\s+debat\s+contradictoire|une\s+table\s+ronde\s+d['']experts))",
            re.IGNORECASE,
        ),
    ),
    (
        "hermes",
        re.compile(
            r"(?:hermes\s+agent|agent\s+hermes|(?:lance|lancer|ouvre|ouvrir|confie\s+a|demande\s+a)\s+hermes\b)",
            re.IGNORECASE,
        ),
    ),
    (
        "topics",
        re.compile(
            r"(?:espaces?\s+thematiques?|(?:ouvre(?:-moi)?|ouvrir|affiche|montre|voir)\s+(?:mes\s+espaces|mon\s+espace|l['']espace\s+thematique))",
            re.IGNORECASE,
        ),
    ),
    (
        "memories",
        re.compile(
            r"(?:(?:ouvre(?:-moi)?|ouvrir|affiche|montre)\s+(?:mes\s+souvenirs|le\s+panneau\s+memoire|ma\s+memoire))",
            re.IGNORECASE,
        ),
    ),
    (
        "skills",
        re.compile(
            r"(?:(?:ouvre(?:-moi)?|ouvrir|affiche|montre|gerer)\s+(?:mes\s+competences|le\s+panneau\s+competences))",
            re.IGNORECASE,
        ),
    ),
    (
        "voice_fullscreen",
        re.compile(
            r"(?:vocal\s+plein\s+ecran|(?:passe|passer|ouvre|ouvrir|lance|lancer)\s+(?:en\s+)?mode\s+vocal(?:\s+plein\s+ecran)?)",
            re.IGNORECASE,
        ),
    ),
    (
        "toolbox",
        re.compile(
            r"(?:(?:ouvre(?:-moi)?|ouvrir|affiche|montre)\s+(?:la\s+boite\s+a\s+outils|tous\s+les\s+outils|les\s+studios(?:\s+ia)?))",
            re.IGNORECASE,
        ),
    ),
)


def parse_explicit_slash_command(
    content: str,
    disabled_modules: Iterable[str] | None = None,
) -> tuple[str, str, dict[str, Any]] | None:
    """Si le message commence par `/outil [reste]`, retourne `(domain, tool_name, prepared_args)`."""
    m = _SLASH_RE.match(content or "")
    if not m:
        return None
    cmd = _fold(m.group(1)).strip("-")
    rest = (m.group(2) or "").strip()
    spec = _SLASH_COMMAND_MAP.get(cmd)
    if not spec:
        return None
    domain, tool_name, base_args = spec
    if disabled_modules:
        mod = module_for_slash_command(domain, base_args)
        if mod and is_module_disabled(disabled_modules, mod):
            return None
    args = dict(base_args)
    if rest:
        if tool_name == "studio_presentations":
            args["operation"] = "create_plan"
            args["prompt"] = rest
        elif tool_name == "studio_pages":
            if args.get("kind") != "app":
                args["operation"] = "create_draft"
            args["prompt"] = rest
        elif tool_name == "studio_components":
            if cmd == "composants":
                args["operation"] = "open_component"
                args["search_query"] = rest
            else:
                args["operation"] = "open_wizard"
                args["prompt"] = rest
        elif tool_name == "studio_finance":
            args["symbol_or_query"] = rest
        elif tool_name == "studio_videos":
            if "youtu" in rest.lower() and "http" in rest.lower():
                args["operation"] = "import_youtube"
                args["youtube_url"] = rest
            else:
                args["operation"] = "list_or_search"
                args["search_query"] = rest
        elif tool_name in ("studio_sound", "studio_images"):
            args["prompt"] = rest
        elif tool_name == "studio_visual_docs":
            args["operation"] = "list_or_search"
            args["search_query"] = rest
        elif tool_name == "studio_courses":
            args["query"] = rest
        elif tool_name == "studio_language":
            args["language"] = rest
        elif tool_name == "studio_code":
            args["tech"] = rest
        elif tool_name == "studio_arena":
            args["query"] = rest
        elif tool_name == "studio_workspace":
            if args.get("target") in ("topics",):
                args["query"] = rest
            else:
                args["operation"] = "open"
                args["prompt"] = rest
    elif tool_name == "studio_presentations" and cmd == "presentation":
        args["operation"] = "open_studio"
    elif tool_name == "studio_pages" and cmd in ("page", "pages") and not rest:
        args["operation"] = "open_studio"
    elif tool_name == "studio_images" and cmd in ("illustration", "nb3", "planche") and not rest:
        args["operation"] = "open_studio"
        args["mode"] = "generate"
        args["auto_open"] = True
    return domain, tool_name, args


def detect_studio_tool_domains(
    content: str,
    disabled_modules: Iterable[str] | None = None,
) -> set[str]:
    """Détecte sans appel réseau les familles d'outils Studio sollicitées par le message."""
    raw = str(content or "").strip()
    if not raw:
        return set()

    slash = parse_explicit_slash_command(raw, disabled_modules=disabled_modules)
    if slash is not None:
        return {slash[0]}

    excluded_domains = disabled_chat_studio_domains(disabled_modules)
    excluded_ws_targets = disabled_workspace_targets(disabled_modules)

    folded = _fold(raw)
    domains: set[str] = set()
    if "presentations" not in excluded_domains and _PRESENTATIONS_RE.search(folded):
        domains.add("presentations")
    if "pages" not in excluded_domains and _PAGES_RE.search(folded):
        domains.add("pages")
    if "components" not in excluded_domains and _COMPONENTS_RE.search(folded):
        domains.add("components")
    if "finance" not in excluded_domains and _FINANCE_UI_RE.search(folded):
        domains.add("finance")
    if "videos" not in excluded_domains and _VIDEOS_RE.search(folded):
        domains.add("videos")
    if "sound" not in excluded_domains and _SOUND_RE.search(folded):
        domains.add("sound")
    if "images" not in excluded_domains and _IMAGES_RE.search(folded):
        domains.add("images")
    if "visual_docs" not in excluded_domains and _VISUAL_DOCS_RE.search(folded):
        domains.add("visual_docs")
    if "notes" not in excluded_domains and _NOTES_RE.search(folded):
        domains.add("notes")
    if "courses" not in excluded_domains and _COURSES_RE.search(folded):
        domains.add("courses")
    if "language" not in excluded_domains and _LANGUAGE_RE.search(folded):
        domains.add("language")
    if "code" not in excluded_domains and _CODE_STUDIO_RE.search(folded):
        domains.add("code")
    if "arena" not in excluded_domains and _ARENA_RE.search(folded):
        domains.add("arena")
    for sub, pat in _WORKSPACE_PATTERNS:
        if sub in excluded_ws_targets:
            continue
        if pat.search(folded):
            domains.add("workspace")
            break
    return domains


def infer_fallback_studio_call(content: str, domains: set[str]) -> tuple[str, dict[str, Any]] | None:
    """Construit un appel d'outil déterministe pour `DEMO_MODE` ou repli sans function calling."""
    slash = parse_explicit_slash_command(content)
    if slash is not None:
        return slash[1], slash[2]

    clean = (content or "").strip()
    folded = _fold(clean)

    if "courses" in domains:
        if "oscours" in folded:
            return "studio_courses", {"operation": "open_oscours", "query": clean}
        if "flashcard" in folded:
            return "studio_courses", {"operation": "list_due_flashcards"}
        return "studio_courses", {"operation": "list_courses", "query": clean}

    if "language" in domains:
        if "prononciation" in folded:
            return "studio_language", {"operation": "open_studio", "tab": "pronunciation"}
        return "studio_language", {"operation": "list_profiles"}

    if "code" in domains:
        return "studio_code", {"operation": "list_profiles"}

    if "arena" in domains:
        if "verdict" in folded:
            return "studio_arena", {"operation": "read_verdict", "query": clean}
        return "studio_arena", {"operation": "list_debates"}

    if "presentations" in domains:
        is_list_only = bool(re.search(r"\b(?:mes\s+presentations|liste|quelles?\s+presentations)\b", folded)) and not re.search(
            r"\b(?:fais|faire|cree|creer|genere|generer|prepare|preparer|sur)\b", folded
        )
        if is_list_only:
            return "studio_presentations", {"operation": "list"}
        return "studio_presentations", {"operation": "create_plan", "prompt": clean}

    if "components" in domains:
        if re.search(r"\b(?:cree|creer|fais|faire|concois|genere|generer)\b", folded):
            return "studio_components", {"operation": "create_draft", "prompt": clean}
        return "studio_components", {"operation": "open_studio"}

    if "pages" in domains:
        is_app = bool(re.search(r"\bmini[- ]?app", folded))
        if is_app:
            return "studio_pages", {"operation": "open_studio", "kind": "app", "prompt": clean}
        return "studio_pages", {"operation": "create_draft", "kind": "page", "prompt": clean}

    if "finance" in domains:
        tab = "search_indices"
        if "cockpit" in folded or "uncle stock" in folded:
            tab = "cockpit"
        elif "journal" in folded:
            tab = "journal"
        elif "generateur" in folded and "portefeuille" in folded:
            tab = "portfolio_generator"
        elif "portefeuille" in folded or "stratege" in folded:
            tab = "portfolio"
        elif "backtest" in folded:
            tab = "backtest"
        elif "screener" in folded:
            tab = "screener"
        elif "synchro" in folded or "donnees" in folded:
            tab = "data_sync"
        elif "replay" in folded:
            tab = "trading_game"
        sym = ""
        for cand in ("or eur", "argent eur", "gaz naturel", "or", "argent", "platine", "palladium", "brent", "wti", "cuivre", "ble"):
            if re.search(rf"\b{re.escape(cand)}\b", folded):
                sym = cand
                break
        if not sym:
            m_tick = re.search(r"\b([A-Z0-9]{1,8}\.[A-Z]{2,6})\b", clean)
            if m_tick:
                sym = m_tick.group(1)
        return "studio_finance", {"tab": tab, "symbol_or_query": sym}

    if "videos" in domains:
        m_backfill = re.search(r"\b(\d{1,2})\s+dernieres?\s+videos?\b", folded)
        if m_backfill:
            cnt = max(1, min(20, int(m_backfill.group(1))))
            m_ch = re.search(
                r"\b(?:de(?:\s+la)?|sur(?:\s+la)?)\s+(?:chaine(?:\s+youtube)?(?:\s+de)?\s+)?([^\n.!?]{2,80})$",
                clean,
                re.IGNORECASE,
            )
            ch_q = m_ch.group(1).strip(" \"'«»") if m_ch else ""
            return "studio_videos", {"operation": "backfill_channel", "count": cnt, "channel_query": ch_q}
        if re.search(r"\b(?:suis|suivre|abonne|abonner)\b[^\n.!?]{0,40}\bchaine", folded):
            m_ch = re.search(r"\bchaine(?:\s+youtube)?(?:\s+de)?\s+([^\n.!?]{2,80})$", clean, re.IGNORECASE)
            ch_q = m_ch.group(1).strip(" \"'«»") if m_ch else clean
            return "studio_videos", {"operation": "subscribe_channel", "channel_query": ch_q}
        if re.search(r"\b(?:check|verifie|actualise|rafraichis|nouvelles?\s+videos?)\b", folded):
            m_ch = re.search(r"\b(?:de|sur|chaine(?:\s+youtube)?(?:\s+de)?)\s+([^\n.!?]{2,80})$", clean, re.IGNORECASE)
            ch_q = m_ch.group(1).strip(" \"'«»") if m_ch else ""
            if ch_q.lower() in {"mes chaines", "chaines", "chaines youtube", "youtube"}:
                ch_q = ""
            return "studio_videos", {"operation": "refresh_channels", "channel_query": ch_q}
        url_m = re.search(r"https?://[^\s<>\"']+", clean)
        if url_m and ("youtu" in url_m.group(0).lower()):
            return "studio_videos", {"operation": "import_youtube", "youtube_url": url_m.group(0)}
        return "studio_videos", {"operation": "open_library"}

    if "sound" in domains:
        is_sfx = bool(re.search(r"\b(?:effet\s+sonore|bruitage|sfx|pluie|orage|explosion|pas)\b", folded)) and "musique" not in folded
        is_lib = bool(re.search(r"\b(?:mes\s+sons|mes\s+musiques|bibliotheque\s+audio)\b", folded))
        if is_lib:
            return "studio_sound", {"operation": "list", "tab": "library"}
        return "studio_sound", {"operation": "open_studio", "tab": "effects" if is_sfx else "music", "prompt": clean}

    if "images" in domains:
        mode = "svg" if "svg" in folded or "vector" in folded else ("upscale" if "upscale" in folded or "agrandi" in folded else "generate")
        ratio = "16:9" if "16:9" in clean or "paysage" in folded else ("9:16" if "9:16" in clean or "portrait" in folded else "1:1")
        return "studio_images", {"operation": "open_studio", "mode": mode, "prompt": clean, "aspect_ratio": ratio}

    if "visual_docs" in domains:
        if re.search(r"\b(?:importe|ingere|ingerer|nouveau\s+document)\b", folded):
            return "studio_visual_docs", {"operation": "open_ingest"}
        return "studio_visual_docs", {"operation": "open_reader"}

    if "workspace" in domains:
        for sub_target, pat in _WORKSPACE_PATTERNS:
            if pat.search(folded):
                return "studio_workspace", {"target": sub_target, "operation": "open", "prompt": clean}

    return None


async def _plan_combined_tools_via_json_router(
    settings: Settings,
    user_query: str,
    tools: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Repli JSON rapide lorsque le modèle actif ne supporte pas le paramètre `tools`."""
    router_model = (getattr(settings, "search_query_model", "") or settings.default_model).strip()
    allowed_names = {t["function"]["name"] for t in tools}
    catalog = [
        {"name": t["function"]["name"], "description": t["function"]["description"]}
        for t in tools
    ]
    sys_msg = (
        "Tu es un routeur JSON vers les outils natifs de monClair.\n"
        f"Outils autorisés : {json.dumps(catalog, ensure_ascii=False)}\n"
        "Retourne UNIQUEMENT un JSON valide : {\"calls\": [{\"name\": \"...\", \"arguments\": {...}}]} (max 2 appels)."
    )
    try:
        async with httpx.AsyncClient(timeout=_ROUTER_TIMEOUT, follow_redirects=False) as client:
            resp = await post_chat_completion(
                settings,
                {
                    "model": router_model,
                    "messages": [
                        {"role": "system", "content": sys_msg},
                        {"role": "user", "content": user_query[:1500]},
                    ],
                    "stream": False,
                    "temperature": 0,
                    "max_tokens": 600,
                },
                client=client,
                timeout=_ROUTER_TIMEOUT,
            )
        if not resp.is_success:
            return []
        raw = resp.json()["choices"][0]["message"]["content"]
        match = re.search(r"\{.*\}", str(raw or ""), re.DOTALL)
        parsed = json.loads(match.group(0) if match else str(raw))
        calls = parsed.get("calls") if isinstance(parsed, dict) else None
        if not isinstance(calls, list):
            return []
        return [
            {"name": str(c["name"]), "arguments": c["arguments"] if isinstance(c.get("arguments"), dict) else {}}
            for c in calls[:2]
            if isinstance(c, dict) and c.get("name") in allowed_names
        ]
    except Exception as exc:
        _logger.warning("Repli routeur JSON Studio indisponible: %s", exc)
        return []


def _build_combined_sources(
    studio_ctx: StudioToolContext,
    finance_ctx: FinanceToolContext | None,
) -> list[dict[str, Any]]:
    sources: list[dict[str, Any]] = []
    if finance_ctx is not None:
        sources.extend(finance_chat_agent._build_finance_sources(finance_ctx))
    for act in studio_ctx.emitted_actions:
        sources.append(action_to_source_entry(act))
    return sources


async def run_deterministic_studio_turn(
    *,
    user_content: str,
    domains: set[str],
    studio_ctx: StudioToolContext,
) -> AsyncIterator[dict[str, Any]]:
    """Exécute directement l'outil Studio détecté (utilisé en `DEMO_MODE` ou commande `/` directe sans LLM)."""
    inferred = infer_fallback_studio_call(user_content, domains)
    if inferred is None:
        yield {"type": "delta", "text": "Outil prêt. Utilisez la Boîte à outils pour choisir votre Studio."}
        yield {"type": "done", "sources": [], "tool_actions": []}
        return

    fn_name, fn_args = inferred
    yield {"type": "status", "message": format_studio_tool_status(fn_name, fn_args)}
    prev_len = len(studio_ctx.emitted_actions)
    result = await asyncio.wait_for(
        execute_chat_studio_tool(fn_name, fn_args, studio_ctx),
        timeout=_STUDIO_TOOL_TIMEOUT,
    )
    new_actions = studio_ctx.emitted_actions[prev_len:]
    for act in new_actions:
        yield {"type": "tool_action", "action": act.model_dump(exclude_none=True)}

    if new_actions:
        lead = new_actions[0]
        summary_line = (
            f"**{lead.title}** est prêt"
            + (f" — *{lead.subtitle}*." if lead.subtitle else ".")
            + f"\n\nLe Studio s'ouvre automatiquement ; vous pouvez aussi le rouvrir à tout moment depuis la carte ci-dessous."
        )
    elif result.get("error"):
        summary_line = f"Impossible d'exécuter l'outil demandé : {result['error']}"
    else:
        summary_line = "L'outil demandé a été préparé."

    yield {"type": "delta", "text": summary_line}
    yield {
        "type": "done",
        "sources": _build_combined_sources(studio_ctx, None),
        "tool_actions": [a.model_dump(exclude_none=True) for a in studio_ctx.emitted_actions],
    }


async def stream_studio_chat_turn(
    *,
    settings: Settings,
    model: str,
    messages: list[dict[str, Any]],
    user_content: str,
    domains: set[str],
    studio_ctx: StudioToolContext,
    finance_ctx: FinanceToolContext | None = None,
    include_finance_tools: bool = False,
    enable_cache: bool = True,
    sampling_params: dict[str, Any] | None = None,
) -> AsyncIterator[dict[str, Any]]:
    """Boucle streaming unifiée combinant les outils Studio et, si actif, les outils Finance."""
    studio_tools = get_studio_tools_for_domains(domains)
    combined_tools: list[dict[str, Any]] = list(studio_tools)
    if include_finance_tools or "finance" in domains:
        combined_tools.extend(FINANCE_CHAT_TOOLS)
        combined_tools.extend(FINANCE_WRITE_CHAT_TOOLS)

    slash_cmd = parse_explicit_slash_command(user_content)
    working_messages: list[dict[str, Any]] = [dict(m) for m in messages]
    if slash_cmd is not None:
        working_messages.append(
            {
                "role": "system",
                "content": (
                    f"L'utilisateur a invoqué explicitement la commande `{user_content.split()[0]}`. "
                    f"Appelle immédiatement l'outil `{slash_cmd[1]}` avec les paramètres appropriés."
                ),
            }
        )

    seen_signatures: set[str] = set()
    total_tool_calls = 0
    emitted_any_text = False
    tools_unsupported = False

    yield {"type": "status", "message": "Orchestrateur d'outils monClair : analyse de la demande…"}

    for turn in range(_MAX_LLM_TURNS):
        allow_tools = total_tool_calls < _MAX_TOOL_CALLS and turn < (_MAX_LLM_TURNS - 1)
        turn_tools = combined_tools if allow_tools else []
        turn_tool_choice = "auto" if allow_tools else "none"

        turn_content = ""
        turn_calls: list[dict[str, Any]] = []

        async for ev in finance_chat_agent._run_single_llm_turn(
            settings,
            model,
            working_messages,
            turn_tools,
            tool_choice=turn_tool_choice,
            enable_cache=enable_cache,
            sampling_params=sampling_params,
            stream_text_live=True,
        ):
            ev_type = ev.get("type")
            if ev_type == "_tools_unsupported":
                tools_unsupported = True
                break
            if ev_type == "thought":
                yield ev
            elif ev_type == "delta":
                emitted_any_text = True
                yield ev
            elif ev_type == "_turn_end":
                turn_content = str(ev.get("content") or "")
                turn_calls = list(ev.get("tool_calls") or [])

        if tools_unsupported:
            break

        if not turn_calls:
            # Si l'utilisateur a tapé une commande `/outil` explicite mais que le LLM n'a appelé aucun outil,
            # on exécute l'action déterministe pour garantir l'ouverture du Studio à 100 %.
            if slash_cmd is not None and not studio_ctx.emitted_actions:
                prev_len = len(studio_ctx.emitted_actions)
                await asyncio.wait_for(
                    execute_chat_studio_tool(slash_cmd[1], slash_cmd[2], studio_ctx),
                    timeout=_STUDIO_TOOL_TIMEOUT,
                )
                for act in studio_ctx.emitted_actions[prev_len:]:
                    yield {"type": "tool_action", "action": act.model_dump(exclude_none=True)}
            if turn_content.strip():
                yield {
                    "type": "done",
                    "sources": _build_combined_sources(studio_ctx, finance_ctx),
                    "tool_actions": [a.model_dump(exclude_none=True) for a in studio_ctx.emitted_actions],
                }
                return
            working_messages.append(
                {
                    "role": "user",
                    "content": "Confirme brièvement à l'utilisateur ce qui a été préparé ou ouvert.",
                }
            )
            continue

        working_messages.append(
            {
                "role": "assistant",
                "content": turn_content or "",
                "tool_calls": turn_calls,
            }
        )

        for tc in turn_calls:
            fn_name = str((tc.get("function") or {}).get("name") or "").strip()
            raw_args = str((tc.get("function") or {}).get("arguments") or "{}")
            sig = finance_chat_agent._canonical_signature(fn_name, raw_args)

            if total_tool_calls >= _MAX_TOOL_CALLS:
                tool_output: Any = {"error": "Plafond d'appels d'outils atteint pour ce tour."}
            elif sig in seen_signatures:
                tool_output = {"note": "Appel déjà exécuté durant ce tour."}
            else:
                seen_signatures.add(sig)
                total_tool_calls += 1
                try:
                    parsed_preview = json.loads(raw_args) if raw_args.strip() else {}
                except ValueError:
                    parsed_preview = {}
                preview_dict = parsed_preview if isinstance(parsed_preview, dict) else {}

                if fn_name in _STUDIO_TOOL_NAMES:
                    yield {"type": "status", "message": format_studio_tool_status(fn_name, preview_dict)}
                    prev_len = len(studio_ctx.emitted_actions)
                    try:
                        tool_output = await asyncio.wait_for(
                            execute_chat_studio_tool(fn_name, raw_args, studio_ctx),
                            timeout=_STUDIO_TOOL_TIMEOUT,
                        )
                    except asyncio.TimeoutError:
                        tool_output = {"error": f"Délai dépassé ({int(_STUDIO_TOOL_TIMEOUT)} s) pour `{fn_name}`."}
                    for act in studio_ctx.emitted_actions[prev_len:]:
                        yield {"type": "tool_action", "action": act.model_dump(exclude_none=True)}
                elif fn_name in _FINANCE_TOOL_NAMES and finance_ctx is not None:
                    yield {"type": "status", "message": format_tool_status_label(fn_name, preview_dict)}
                    try:
                        tool_output = await asyncio.wait_for(
                            execute_finance_tool(fn_name, raw_args, finance_ctx),
                            timeout=_FINANCE_TOOL_TIMEOUT,
                        )
                    except asyncio.TimeoutError:
                        tool_output = {"error": f"Délai dépassé ({int(_FINANCE_TOOL_TIMEOUT)} s) pour `{fn_name}`."}
                else:
                    tool_output = {"error": f"Outil non disponible dans ce contexte : `{fn_name}`."}

            serialized = json.dumps(tool_output, ensure_ascii=False)
            if len(serialized) > _MAX_TOOL_OUTPUT_CHARS:
                serialized = serialized[: _MAX_TOOL_OUTPUT_CHARS - 80] + '..." [tronqué]"}'

            working_messages.append(
                {
                    "role": "tool",
                    "tool_call_id": tc["id"],
                    "name": fn_name,
                    "content": serialized,
                }
            )

        if emitted_any_text and turn_content.strip():
            yield {"type": "delta", "text": "\n\n"}

    if tools_unsupported:
        yield {"type": "status", "message": "Ouverture de l'outil en mode compatibilité…"}
        planned = await _plan_combined_tools_via_json_router(settings, user_content, combined_tools)
        if not planned:
            fb = infer_fallback_studio_call(user_content, domains)
            if fb is not None:
                planned = [{"name": fb[0], "arguments": fb[1]}]
        collected: list[dict[str, Any]] = []
        for call in planned[:2]:
            fn_name = call["name"]
            fn_args = call["arguments"]
            if fn_name in _STUDIO_TOOL_NAMES:
                yield {"type": "status", "message": format_studio_tool_status(fn_name, fn_args)}
                prev_len = len(studio_ctx.emitted_actions)
                res = await asyncio.wait_for(
                    execute_chat_studio_tool(fn_name, fn_args, studio_ctx),
                    timeout=_STUDIO_TOOL_TIMEOUT,
                )
                for act in studio_ctx.emitted_actions[prev_len:]:
                    yield {"type": "tool_action", "action": act.model_dump(exclude_none=True)}
                collected.append({"tool": fn_name, "result": res})
            elif fn_name in _FINANCE_TOOL_NAMES and finance_ctx is not None:
                yield {"type": "status", "message": format_tool_status_label(fn_name, fn_args)}
                res = await asyncio.wait_for(
                    execute_finance_tool(fn_name, fn_args, finance_ctx),
                    timeout=_FINANCE_TOOL_TIMEOUT,
                )
                collected.append({"tool": fn_name, "result": res})

        enriched = list(messages) + [
            {
                "role": "system",
                "content": "Résultats des outils monClair exécutés :\n" + json.dumps(collected, ensure_ascii=False)[:24000],
            }
        ]
        async for ev in providers.stream_chat_events(
            settings,
            enriched,
            model,
            enable_cache=enable_cache,
            sampling_params=sampling_params,
        ):
            if ev.get("type") in ("thought", "delta"):
                yield ev

    yield {
        "type": "done",
        "sources": _build_combined_sources(studio_ctx, finance_ctx),
        "tool_actions": [a.model_dump(exclude_none=True) for a in studio_ctx.emitted_actions],
    }
