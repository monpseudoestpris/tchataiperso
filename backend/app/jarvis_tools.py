"""Orchestrateur d'outils temps réel et séparateur de flux hybride du Mode Jarvis (V2 : T5, T6, T7, T8).

Combine en une seule boucle compatible Vertex AI & OpenRouter :
- Le séparateur temps réel `HybridStreamSplitter` (`---HUD---`) isolant la synthèse orale (lue en TTS)
  du panneau riche Markdown (tableaux Screener, liens `clair-finance://`, code, schémas, sources).
- Les 8 outils de l'entrepôt Finance (`finance_screener_query`, `finance_get_stock_dossier`, watchlists, indices…).
- La recherche web SearXNG (`jarvis_web_search`), les Studios monClair (`studio_*`), la délégation non-bloquante
  Hermes (`jarvis_delegate_hermes`) et les actions perso sécurisées (`jarvis_personal_*`, `jarvis_system_status`, `jarvis_trigger_webhook`).
- L'émission automatique d'un accusé vocal court (`speech_ack`) mis en cache mémoire dès qu'un outil dépasse ~600 ms.
"""

from __future__ import annotations

import asyncio
from collections import OrderedDict
import json
import logging
from pathlib import Path
from typing import Any, AsyncIterator, Awaitable, Callable

from sqlalchemy.orm import sessionmaker

from . import finance_chat_agent, providers
from .chat_studio_tools import (
    STUDIO_TOOLS_BY_NAME,
    StudioToolContext,
    action_to_source_entry,
    execute_chat_studio_tool,
    format_studio_tool_status,
)
from .config import Settings
from .finance_chat_tools import (
    FINANCE_CHAT_TOOLS,
    FinanceToolContext,
    execute_finance_tool,
    format_tool_status_label,
)
from .finance_write_tools import FINANCE_WRITE_CHAT_TOOLS
from .jarvis_actions import (
    JARVIS_TASK_MANAGER,
    execute_personal_notes_tool,
    execute_personal_reminders_tool,
    execute_system_status_tool,
    execute_trigger_webhook_tool,
)
from .user_modules import disabled_chat_studio_domains, is_module_disabled

_logger = logging.getLogger("uvicorn.error")

HUD_SEPARATOR = "---HUD---"
_MAX_AGENT_TURNS = 4
_MAX_AGENT_TOOL_CALLS = 6
_TOOL_EXEC_TIMEOUT = 28.0
_MAX_SERIALIZED_TOOL_CHARS = 22000
DEFAULT_SPEECH_ACK_DELAY_SECONDS = 0.60
_MAX_ACK_CACHE_ENTRIES = 32

_ACK_AUDIO_CACHE: OrderedDict[tuple[str, str, str], tuple[bytes, str]] = OrderedDict()


def get_cached_ack_audio(provider_id: str, voice: str, text: str) -> tuple[bytes, str] | None:
    key = (provider_id, voice, text)
    hit = _ACK_AUDIO_CACHE.get(key)
    if hit is not None:
        _ACK_AUDIO_CACHE.move_to_end(key)
    return hit


def store_cached_ack_audio(provider_id: str, voice: str, text: str, audio: tuple[bytes, str]) -> None:
    key = (provider_id, voice, text)
    _ACK_AUDIO_CACHE[key] = audio
    _ACK_AUDIO_CACHE.move_to_end(key)
    while len(_ACK_AUDIO_CACHE) > _MAX_ACK_CACHE_ENTRIES:
        _ACK_AUDIO_CACHE.popitem(last=False)


class HybridStreamSplitter:
    """Sépare un flux de tokens LLM en `(spoken_delta, hud_delta)` autour du marqueur `---HUD---`."""

    def __init__(self, marker: str = HUD_SEPARATOR) -> None:
        self.marker = marker
        self._in_hud = False
        self._pending = ""
        self._strip_leading_hud_newlines = False

    @property
    def in_hud(self) -> bool:
        return self._in_hud

    def push(self, delta: str) -> tuple[str, str]:
        if not delta:
            return "", ""

        if self._in_hud:
            if self._strip_leading_hud_newlines:
                stripped = delta.lstrip("\r\n ")
                if not stripped:
                    return "", ""
                self._strip_leading_hud_newlines = False
                return "", stripped
            return "", delta

        buf = self._pending + delta
        idx = buf.find(self.marker)
        if idx != -1:
            spoken_part = buf[:idx].rstrip(" \t\r\n")
            after = buf[idx + len(self.marker) :]
            self._pending = ""
            self._in_hud = True
            hud_part = after.lstrip("\r\n ")
            if not hud_part:
                self._strip_leading_hud_newlines = True
            return spoken_part, hud_part

        # Retenir tout suffixe pouvant être le début de `---HUD---` (ou `\n---HUD---`)
        hold_len = self._compute_suffix_hold(buf)
        if hold_len > 0:
            emit_spoken = buf[:-hold_len]
            self._pending = buf[-hold_len:]
            return emit_spoken, ""

        self._pending = ""
        return buf, ""

    def _compute_suffix_hold(self, text: str) -> int:
        candidates = (self.marker, f"\n{self.marker}", f"\r\n{self.marker}")
        max_check = min(len(text), max(len(c) for c in candidates) - 1)
        for length in range(max_check, 0, -1):
            suffix = text[-length:]
            if any(c.startswith(suffix) for c in candidates):
                return length
        return 0

    def flush(self) -> tuple[str, str]:
        if self._in_hud:
            rem = self._pending
            self._pending = ""
            return "", rem
        rem = self._pending
        self._pending = ""
        return rem, ""


def format_persisted_hybrid_message(spoken_text: str, hud_markdown: str) -> str:
    """Assemble proprement le résumé oral et le bloc visuel HUD pour archivage dans `Message.content`."""
    clean_spoken = (spoken_text or "").strip()
    clean_hud = (hud_markdown or "").strip()
    if clean_spoken and clean_hud:
        return f"{clean_spoken}\n\n{clean_hud}"
    return clean_spoken or clean_hud


# ---------------------------------------------------------------------------
# Schémas d'outils spécifiques au Mode Jarvis V2
# ---------------------------------------------------------------------------

_JARVIS_STUDIO_TOOL_NAMES: tuple[str, ...] = (
    "studio_finance",
    "studio_videos",
    "studio_visual_docs",
    "studio_pages",
    "studio_presentations",
    "studio_images",
    "studio_components",
)

JARVIS_WEB_SEARCH_TOOL: dict[str, Any] = {
    "type": "function",
    "function": {
        "name": "jarvis_web_search",
        "description": (
            "Effectue une recherche web temps réel via SearXNG pour vérifier une actualité récente, "
            "un fait externe, une documentation technique ou une information hors entrepôt local."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "query": {
                    "type": "string",
                    "description": "Requête de recherche concise et ciblée.",
                },
                "limit": {
                    "type": "integer",
                    "description": "Nombre de résultats souhaités (1 à 8, défaut 5).",
                },
            },
            "required": ["query"],
        },
    },
}

JARVIS_PERSONAL_TOOLS: list[dict[str, Any]] = [
    {
        "type": "function",
        "function": {
            "name": "jarvis_delegate_hermes",
            "description": (
                "Délègue en arrière-plan (sans bloquer la conversation vocale) une mission longue ou complexe "
                "à Hermes Agent : audit approfondi multi-sources, recherche comparative longue, génération de script vérifié."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "title": {
                        "type": "string",
                        "description": "Titre court de la mission affichée dans le HUD (ex. 'Comparatif semi-conducteurs Europe').",
                    },
                    "prompt": {
                        "type": "string",
                        "description": "Consigne complète et détaillée confiée à Hermes Agent.",
                    },
                },
                "required": ["prompt"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "jarvis_personal_notes",
            "description": (
                "Gère les notes rapides personnelles de l'utilisateur dans Jarvis : prendre une note (`add`), "
                "lister les notes (`list`), chercher dans les notes (`search`) ou supprimer une note (`delete`)."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "operation": {
                        "type": "string",
                        "enum": ["add", "list", "search", "delete"],
                        "description": "Action à effectuer sur le carnet de notes Jarvis.",
                    },
                    "title": {"type": "string", "description": "Titre court de la note."},
                    "content": {"type": "string", "description": "Contenu de la note à sauvegarder."},
                    "query": {"type": "string", "description": "Mot-clé pour rechercher ou cibler une note."},
                    "note_id": {"type": "string", "description": "Identifiant exact de la note (optionnel)."},
                    "pinned": {"type": "boolean", "description": "Épingler la note en tête."},
                },
                "required": ["operation"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "jarvis_personal_reminders",
            "description": (
                "Crée, consulte ou acquitte un rappel horodaté (`create`, `list`, `dismiss`) qui déclenchera "
                "une alerte dans le HUD Jarvis à échéance."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "operation": {
                        "type": "string",
                        "enum": ["create", "list", "dismiss"],
                        "description": "Action sur les rappels.",
                    },
                    "title": {"type": "string", "description": "Objet du rappel (ex. 'Vérifier la clôture US')."},
                    "delay_minutes": {
                        "type": "number",
                        "description": "Délai en minutes à partir de maintenant (ex. 10, 30, 120).",
                    },
                    "delay_seconds": {
                        "type": "number",
                        "description": "Délai en secondes si inférieur à une minute.",
                    },
                    "due_at_iso": {
                        "type": "string",
                        "description": "Date/heure ISO-8601 exacte si l'utilisateur donne une heure précise.",
                    },
                    "reminder_id": {"type": "string", "description": "Identifiant du rappel à acquitter."},
                    "query": {"type": "string", "description": "Recherche par titre pour acquitter un rappel."},
                },
                "required": ["operation"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "jarvis_system_status",
            "description": (
                "Vérifie l'état interne de monClair en lecture seule : santé de la base SQL, inventaire et "
                "synchronisation de l'entrepôt Finance (`finance_warehouse.db`), état du connecteur Hermes, "
                "notes et rappels actifs."
            ),
            "parameters": {
                "type": "object",
                "properties": {},
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "jarvis_trigger_webhook",
            "description": (
                "Déclenche un webhook domotique/automatisation pré-enregistré par l'utilisateur uniquement via son `slug` "
                "(ex. 'lumiere-bureau', 'n8n-digest'). N'accepte aucune URL libre."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "slug": {
                        "type": "string",
                        "description": "Identifiant exact (`slug`) du webhook configuré dans Jarvis.",
                    },
                    "payload": {
                        "type": "object",
                        "description": "Données JSON optionnelles transmises à l'automatisation.",
                    },
                },
                "required": ["slug"],
            },
        },
    },
]


_ALL_FINANCE_JARVIS_TOOLS: list[dict[str, Any]] = [*FINANCE_CHAT_TOOLS, *FINANCE_WRITE_CHAT_TOOLS]
_ALL_FINANCE_JARVIS_TOOL_NAMES: frozenset[str] = frozenset(
    t["function"]["name"] for t in _ALL_FINANCE_JARVIS_TOOLS
)


def build_jarvis_tools(
    settings: Settings,
    disabled_modules: list[str] | None = None,
) -> list[dict[str, Any]]:
    """Construit le catalogue complet d'outils temps réel accessibles par Jarvis (filtré par `disabled_modules`)."""
    excluded_domains = disabled_chat_studio_domains(disabled_modules)
    tools: list[dict[str, Any]] = []
    if "finance" not in excluded_domains:
        tools.extend(_ALL_FINANCE_JARVIS_TOOLS)
    if not getattr(settings, "demo_mode", False) and bool(getattr(settings, "web_search_enabled", True)):
        tools.append(JARVIS_WEB_SEARCH_TOOL)
    for _tname, (domain, _cls, _fn, spec) in STUDIO_TOOLS_BY_NAME.items():
        if domain in excluded_domains:
            continue
        tools.append(spec)
    for ptool in JARVIS_PERSONAL_TOOLS:
        pname = str((ptool.get("function") or {}).get("name") or "")
        if pname == "jarvis_delegate_hermes" and is_module_disabled(disabled_modules, "hermes"):
            continue
        tools.append(ptool)
    return tools


def pick_tool_speech_ack(fn_name: str) -> str:
    """Sélectionne un accusé vocal naturel et ultra-court adapté à l'outil en cours."""
    if fn_name == "finance_screener_query":
        return "Un instant, je filtre le screener."
    if fn_name == "finance_get_stock_dossier":
        return "Je consulte le dossier boursier."
    if fn_name == "finance_get_portfolios":
        return "Je consulte vos portefeuilles."
    if fn_name == "finance_get_journal":
        return "Je parcours le Journal de la Bourse."
    if fn_name == "finance_compute_buy_levels":
        return "Je calcule les niveaux d'achat."
    if fn_name.startswith("finance_"):
        return "Je regarde les données financières."
    if fn_name == "studio_courses":
        return "Je consulte vos cours et révisions."
    if fn_name == "studio_language":
        return "Je vérifie votre Studio Langues."
    if fn_name == "studio_code":
        return "Je consulte votre Studio Code."
    if fn_name == "studio_arena":
        return "Je consulte l'Arène de Réflexion."
    if fn_name == "studio_notes":
        return "Je cherche dans votre Deuxième Cerveau."
    if fn_name == "jarvis_web_search":
        return "Je vérifie ça sur le web."
    if fn_name == "jarvis_delegate_hermes":
        return "Je confie la mission à Hermes."
    if fn_name.startswith("studio_"):
        return "Je prépare l'outil."
    if fn_name == "jarvis_trigger_webhook":
        return "J'active le webhook."
    return "Je vérifie ça."


def format_jarvis_tool_status(fn_name: str, args: dict[str, Any]) -> str:
    if fn_name in _ALL_FINANCE_JARVIS_TOOL_NAMES:
        return format_tool_status_label(fn_name, args)
    if fn_name in STUDIO_TOOLS_BY_NAME:
        return format_studio_tool_status(fn_name, args)
    if fn_name == "jarvis_web_search":
        q = str(args.get("query") or "").strip()[:70]
        return f"🌐 Recherche web SearXNG : « {q} »…" if q else "🌐 Recherche web SearXNG…"
    if fn_name == "jarvis_delegate_hermes":
        return f"🚀 Délégation à Hermes Agent : {str(args.get('title') or args.get('prompt') or '')[:60]}…"
    if fn_name == "jarvis_personal_notes":
        return "📝 Mise à jour des notes personnelles…"
    if fn_name == "jarvis_personal_reminders":
        return "⏰ Gestion des rappels Jarvis…"
    if fn_name == "jarvis_system_status":
        return "🩺 Diagnostic interne de monClair…"
    if fn_name == "jarvis_trigger_webhook":
        return f"⚡ Déclenchement du webhook « {args.get('slug', '')} »…"
    return f"Exécution de `{fn_name}`…"


def _parse_args_dict(raw_args: str | dict[str, Any] | None) -> dict[str, Any]:
    if isinstance(raw_args, dict):
        return dict(raw_args)
    if isinstance(raw_args, str) and raw_args.strip():
        try:
            parsed = json.loads(raw_args)
            return parsed if isinstance(parsed, dict) else {}
        except ValueError:
            return {}
    return {}


async def execute_single_jarvis_tool(
    fn_name: str,
    raw_args: str | dict[str, Any] | None,
    *,
    settings: Settings,
    sessions: sessionmaker,
    user_id: str,
    conversation_id: str,
    target_model: str,
    finance_ctx: FinanceToolContext,
    studio_ctx: StudioToolContext,
    web_sources_acc: list[dict[str, Any]],
    disabled_modules: list[str] | None = None,
) -> dict[str, Any]:
    """Route et exécute un appel d'outil unique dans le périmètre de sécurité de `user_id`."""
    args = _parse_args_dict(raw_args)

    if fn_name in _ALL_FINANCE_JARVIS_TOOL_NAMES:
        return await execute_finance_tool(fn_name, args, finance_ctx)

    if fn_name in STUDIO_TOOLS_BY_NAME:
        return await execute_chat_studio_tool(fn_name, args, studio_ctx)

    if fn_name == "jarvis_web_search":
        query = str(args.get("query") or "").strip()
        if not query:
            return {"error": "Paramètre `query` requis."}
        limit = max(1, min(8, int(args.get("limit") or 5)))
        try:
            hits = await providers.search_web(settings, query, limit=limit)
        except providers.ProviderError as exc:
            return {"error": str(exc)}
        for h in hits:
            if isinstance(h, dict) and h.get("url"):
                web_sources_acc.append(
                    {
                        "title": h.get("title") or h["url"],
                        "url": h["url"],
                        "snippet": h.get("snippet") or "",
                        "provider": h.get("provider") or "searxng",
                    }
                )
        return {"query": query, "count": len(hits), "results": hits}

    if fn_name == "jarvis_delegate_hermes":
        if not getattr(settings, "hermes_enabled", True):
            return {"error": "Hermes Agent est désactivé sur cette instance."}
        try:
            task = JARVIS_TASK_MANAGER.launch_hermes_task(
                settings=settings,
                sessions=sessions,
                user_id=user_id,
                conversation_id=conversation_id,
                prompt=str(args.get("prompt") or ""),
                title=str(args.get("title") or "") or None,
                disabled_modules=disabled_modules,
            )
            return {
                "status": "launched_in_background",
                "task_id": task.id,
                "title": task.title,
                "instruction_for_jarvis": (
                    "Confirme brièvement à l'oral que la mission Hermes tourne en arrière-plan "
                    "et que tu préviendras dès que le rapport sera prêt, sans bloquer la discussion."
                ),
            }
        except ValueError as exc:
            return {"error": str(exc)}

    if fn_name == "jarvis_personal_notes":
        return await asyncio.to_thread(execute_personal_notes_tool, sessions, user_id, args)

    if fn_name == "jarvis_personal_reminders":
        return await asyncio.to_thread(execute_personal_reminders_tool, sessions, user_id, args)

    if fn_name == "jarvis_system_status":
        return await execute_system_status_tool(settings, sessions, user_id)

    if fn_name == "jarvis_trigger_webhook":
        return await execute_trigger_webhook_tool(sessions, user_id, args)

    return {"error": f"Outil inconnu : {fn_name}"}


async def run_jarvis_agent_stream(
    *,
    settings: Settings,
    sessions: sessionmaker,
    user_id: str,
    conversation_id: str,
    llm_messages: list[dict[str, Any]],
    target_model: str,
    enable_cache: bool,
    sampling_params: dict[str, Any],
    on_speech_ack: Callable[[str], Awaitable[None]] | None = None,
    ack_delay_seconds: float = DEFAULT_SPEECH_ACK_DELAY_SECONDS,
    disabled_modules: list[str] | None = None,
) -> AsyncIterator[dict[str, Any]]:
    """Exécute le tour LLM + outils de Jarvis et émet `delta`, `status`, `tool_action` et `result_meta`."""
    tools = build_jarvis_tools(settings, disabled_modules=disabled_modules)
    finance_ctx = FinanceToolContext(settings=settings, sessions=sessions, user_id=user_id)
    upload_dir = Path(settings.app_data_dir).resolve() / "uploads"
    studio_ctx = StudioToolContext(
        settings=settings,
        sessions=sessions,
        user_id=user_id,
        conversation_id=conversation_id,
        upload_dir=upload_dir,
        model=target_model,
    )
    web_sources: list[dict[str, Any]] = []
    working_messages: list[dict[str, Any]] = [dict(m) for m in llm_messages]
    seen_signatures: set[str] = set()
    total_tool_calls = 0
    speech_ack_sent = False
    emitted_any_text = False
    tools_unsupported = False

    for _turn_idx in range(_MAX_AGENT_TURNS):
        turn_content = ""
        turn_calls: list[dict[str, Any]] = []

        async for ev in finance_chat_agent._run_single_llm_turn(
            settings,
            target_model,
            working_messages,
            tools,
            tool_choice="auto",
            enable_cache=enable_cache,
            sampling_params=sampling_params,
            stream_text_live=True,
        ):
            ev_type = ev.get("type")
            if ev_type == "_tools_unsupported":
                tools_unsupported = True
                break
            if ev_type == "delta":
                txt = str(ev.get("text") or "")
                if txt:
                    emitted_any_text = True
                    yield {"type": "delta", "text": txt}
            elif ev_type == "_turn_end":
                turn_content = str(ev.get("content") or "")
                turn_calls = list(ev.get("tool_calls") or [])

        if tools_unsupported:
            break

        if not turn_calls:
            if turn_content.strip() or emitted_any_text:
                break
            working_messages.append(
                {
                    "role": "user",
                    "content": "Réponds maintenant directement à l'utilisateur selon le format oral Jarvis.",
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

            if total_tool_calls >= _MAX_AGENT_TOOL_CALLS:
                working_messages.append(
                    {
                        "role": "tool",
                        "tool_call_id": tc["id"],
                        "name": fn_name,
                        "content": json.dumps(
                            {"note": "Plafond d'appels d'outils atteint pour ce tour ; synthétise maintenant."},
                            ensure_ascii=False,
                        ),
                    }
                )
                continue

            sig = finance_chat_agent._canonical_signature(fn_name, raw_args)
            if sig in seen_signatures:
                tool_res: dict[str, Any] = {
                    "note": "Cet appel identique a déjà été exécuté dans ce tour ; utilise son résultat."
                }
            else:
                seen_signatures.add(sig)
                total_tool_calls += 1
                parsed_args = _parse_args_dict(raw_args)
                yield {
                    "type": "status",
                    "phase": "tool_running",
                    "tool": fn_name,
                    "message": format_jarvis_tool_status(fn_name, parsed_args),
                }
                prev_actions_len = len(studio_ctx.emitted_actions)

                exec_task = asyncio.create_task(
                    asyncio.wait_for(
                        execute_single_jarvis_tool(
                            fn_name,
                            parsed_args,
                            settings=settings,
                            sessions=sessions,
                            user_id=user_id,
                            conversation_id=conversation_id,
                            target_model=target_model,
                            finance_ctx=finance_ctx,
                            studio_ctx=studio_ctx,
                            web_sources_acc=web_sources,
                            disabled_modules=disabled_modules,
                        ),
                        timeout=_TOOL_EXEC_TIMEOUT,
                    )
                )

                # Si l'outil dépasse `ack_delay_seconds` et qu'aucun son n'a encore été émis, lancer un accusé vocal court
                if on_speech_ack is not None and not speech_ack_sent and not emitted_any_text:
                    done_set, _ = await asyncio.wait({exec_task}, timeout=max(0.01, ack_delay_seconds))
                    if not done_set:
                        speech_ack_sent = True
                        await on_speech_ack(pick_tool_speech_ack(fn_name))

                try:
                    tool_res = await exec_task
                except asyncio.TimeoutError:
                    tool_res = {"error": f"Délai dépassé ({int(_TOOL_EXEC_TIMEOUT)} s) sur `{fn_name}`."}

                for new_act in studio_ctx.emitted_actions[prev_actions_len:]:
                    yield {"type": "tool_action", "action": new_act.model_dump(exclude_none=True)}

            serialized = json.dumps(tool_res, ensure_ascii=False)
            if len(serialized) > _MAX_SERIALIZED_TOOL_CHARS:
                serialized = serialized[: _MAX_SERIALIZED_TOOL_CHARS - 80] + '..." [tronqué]"}'

            working_messages.append(
                {
                    "role": "tool",
                    "tool_call_id": tc["id"],
                    "name": fn_name,
                    "content": serialized,
                }
            )

        yield {
            "type": "status",
            "phase": "thinking",
            "message": "Synthèse des résultats…",
        }

    if tools_unsupported and not emitted_any_text:
        async for delta in providers.stream_chat(
            settings,
            llm_messages,
            target_model,
            enable_cache=enable_cache,
            sampling_params=sampling_params,
        ):
            if delta:
                yield {"type": "delta", "text": delta}

    combined_sources: list[dict[str, Any]] = []
    combined_sources.extend(finance_chat_agent._build_finance_sources(finance_ctx))
    for act in studio_ctx.emitted_actions:
        combined_sources.append(action_to_source_entry(act))
    seen_urls: set[str] = {str(s.get("url") or "") for s in combined_sources}
    for ws in web_sources:
        u = str(ws.get("url") or "")
        if u and u not in seen_urls:
            seen_urls.add(u)
            combined_sources.append(ws)

    yield {
        "type": "result_meta",
        "sources": combined_sources,
        "consulted_tools": list(
            dict.fromkeys(
                [
                    *finance_ctx.consulted_tools,
                    *studio_ctx.consulted_tools,
                    *(["jarvis_web_search"] if web_sources else []),
                ]
            )
        ),
    }
