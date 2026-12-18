"""Pont d'enregistrement des outils monClair (Finance complet + tous Studios) dans `CLAIR_TOOL_REGISTRY`.

Expose de manière idempotente et unifiée (OpenAI/OpenRouter + MCP JSON-RPC) :
- Pack `finance` : les 9 outils lecture/backtest + les 6 outils d'écriture & niveaux d'achat + `studio_finance`.
- Packs Studios : `notes`, `presentations`, `videos`, `media` (`studio_images` & `studio_sound`),
  `visual_docs`, `components`, `workspace` (inclut `studio_pages` & `studio_workspace`).
"""

from __future__ import annotations

import threading
from typing import Any

from .chat_studio_tools import (
    STUDIO_TOOLS_BY_NAME,
    StudioToolContext,
    execute_chat_studio_tool,
)
from .finance_chat_tools import (
    FINANCE_CHAT_TOOLS,
    FinanceToolContext,
    execute_finance_tool,
)
from .finance_write_tools import FINANCE_WRITE_CHAT_TOOLS
from .tool_registry import (
    CLAIR_TOOL_REGISTRY,
    PERMISSION_ARENA,
    PERMISSION_CODE,
    PERMISSION_COMPONENTS,
    PERMISSION_COURSES,
    PERMISSION_FINANCE,
    PERMISSION_LANGUAGE,
    PERMISSION_MEDIA,
    PERMISSION_NOTES,
    PERMISSION_PRESENTATIONS,
    PERMISSION_VIDEOS,
    PERMISSION_VISUAL_DOCS,
    PERMISSION_WORKSPACE,
    RegisteredTool,
    ToolExecutionContext,
    ToolRegistry,
    ToolResult,
)

_REGISTER_LOCK = threading.Lock()

_STUDIO_PERMISSION_BY_TOOL: dict[str, str] = {
    "studio_finance": PERMISSION_FINANCE,
    "studio_notes": PERMISSION_NOTES,
    "studio_courses": PERMISSION_COURSES,
    "studio_language": PERMISSION_LANGUAGE,
    "studio_code": PERMISSION_CODE,
    "studio_arena": PERMISSION_ARENA,
    "studio_presentations": PERMISSION_PRESENTATIONS,
    "studio_videos": PERMISSION_VIDEOS,
    "studio_images": PERMISSION_MEDIA,
    "studio_sound": PERMISSION_MEDIA,
    "studio_visual_docs": PERMISSION_VISUAL_DOCS,
    "studio_components": PERMISSION_COMPONENTS,
    "studio_pages": PERMISSION_WORKSPACE,
    "studio_workspace": PERMISSION_WORKSPACE,
}

_STUDIO_TIMEOUT_BY_TOOL: dict[str, float] = {
    "studio_presentations": 180.0,
    "studio_pages": 180.0,
    "studio_images": 180.0,
    "studio_sound": 180.0,
    "studio_components": 180.0,
    "studio_workspace": 180.0,
    "studio_notes": 60.0,
    "studio_courses": 45.0,
    "studio_language": 45.0,
    "studio_code": 45.0,
    "studio_arena": 45.0,
    "studio_videos": 60.0,
    "studio_visual_docs": 60.0,
    "studio_finance": 45.0,
}


def _append_studio_action(ctx: ToolExecutionContext, action: dict[str, Any] | None) -> None:
    if not isinstance(action, dict) or not action:
        return
    key = (
        str(action.get("studio") or ""),
        str(action.get("action") or ""),
        str(action.get("resource_id") or ""),
        str(action.get("tab") or ""),
    )
    for existing in ctx.studio_actions:
        ex_key = (
            str(existing.get("studio") or ""),
            str(existing.get("action") or ""),
            str(existing.get("resource_id") or ""),
            str(existing.get("tab") or ""),
        )
        if ex_key == key:
            return
    ctx.studio_actions.append(action)


def _make_finance_handler(tool_name: str):
    async def _handler(args: dict[str, Any], ctx: ToolExecutionContext) -> ToolResult:
        fctx = FinanceToolContext(
            settings=ctx.settings,
            sessions=ctx.sessions,
            user_id=ctx.user_id,
        )
        res = await execute_finance_tool(tool_name, args, fctx)
        if not isinstance(res, dict):
            return ToolResult(success=False, tool_name=tool_name, error="Réponse invalide de l'outil Finance.")

        err = res.get("error")
        if err:
            return ToolResult(success=False, tool_name=tool_name, error=str(err), data=res)

        action = res.get("studio_action")
        if isinstance(action, dict):
            _append_studio_action(ctx, action)

        title: str | None = None
        if isinstance(res.get("saved_screener"), dict):
            title = str(res["saved_screener"].get("name") or "")
        elif isinstance(res.get("indicator"), dict):
            title = str(res["indicator"].get("name") or "")
        elif isinstance(res.get("list"), dict):
            title = str(res["list"].get("name") or "")
        elif tool_name == "finance_compute_buy_levels":
            title = f"Niveaux d'achat ({res.get('count', 0)} titre(s))"

        return ToolResult(
            success=True,
            tool_name=tool_name,
            title=title or None,
            data=res,
        )

    return _handler


def _make_studio_handler(tool_name: str):
    async def _handler(args: Any, ctx: ToolExecutionContext) -> ToolResult:
        if ctx.sessions is None or not ctx.user_id:
            return ToolResult(
                success=False,
                tool_name=tool_name,
                error=f"Contexte utilisateur requis pour exécuter `{tool_name}`.",
            )
        payload = args.model_dump() if hasattr(args, "model_dump") else (dict(args) if isinstance(args, dict) else {})
        sctx = StudioToolContext(
            settings=ctx.settings,
            sessions=ctx.sessions,
            user_id=ctx.user_id,
            model=ctx.model or ctx.settings.default_model,
        )
        res = await execute_chat_studio_tool(tool_name, payload, sctx)
        if not isinstance(res, dict):
            return ToolResult(success=False, tool_name=tool_name, error=f"Réponse invalide de `{tool_name}`.")

        for emitted in sctx.emitted_actions:
            dumped = emitted.model_dump(exclude_none=True)
            _append_studio_action(ctx, dumped)
            if dumped.get("studio") == "pages" and dumped.get("resource_id") and "created" in str(dumped.get("action") or ""):
                pid = str(dumped["resource_id"])
                if not any(str(p.get("id") or "") == pid for p in ctx.created_pages):
                    ctx.created_pages.append(
                        {
                            "id": pid,
                            "title": str(dumped.get("title") or "Brouillon monClair Page"),
                            "slug": "",
                            "is_published": False,
                        }
                    )

        ui_act = res.get("ui_action")
        if isinstance(ui_act, dict):
            _append_studio_action(ctx, ui_act)

        if res.get("error"):
            return ToolResult(success=False, tool_name=tool_name, error=str(res["error"]), data=res)

        title = str(res.get("title") or res.get("name") or "") or None
        if not title and sctx.emitted_actions:
            title = sctx.emitted_actions[-1].title

        return ToolResult(
            success=True,
            tool_name=tool_name,
            title=title,
            data=res,
        )

    return _handler


def register_all_clair_tools(registry: ToolRegistry = CLAIR_TOOL_REGISTRY) -> None:
    """Enregistre de façon idempotente les outils Finance et Studios dans `registry`."""
    with _REGISTER_LOCK:
        for spec in [*FINANCE_CHAT_TOOLS, *FINANCE_WRITE_CHAT_TOOLS]:
            fn = spec.get("function") or {}
            tname = str(fn.get("name") or "").strip()
            if not tname or registry.get(tname) is not None:
                continue
            timeout = 120.0 if tname == "finance_run_backtest" else 45.0
            registry.register(
                RegisteredTool(
                    name=tname,
                    description=str(fn.get("description") or ""),
                    input_schema=None,
                    raw_parameters_schema=fn.get("parameters") or {"type": "object", "properties": {}},
                    required_permission=PERMISSION_FINANCE,
                    timeout_seconds=timeout,
                    handler=_make_finance_handler(tname),
                )
            )

        for tname, (_domain, schema_cls, _fn, spec) in STUDIO_TOOLS_BY_NAME.items():
            if registry.get(tname) is not None:
                continue
            perm = _STUDIO_PERMISSION_BY_TOOL.get(tname, PERMISSION_WORKSPACE)
            fn_meta = spec.get("function") or {}
            registry.register(
                RegisteredTool(
                    name=tname,
                    description=str(fn_meta.get("description") or ""),
                    input_schema=schema_cls,
                    required_permission=perm,
                    timeout_seconds=_STUDIO_TIMEOUT_BY_TOOL.get(tname, 90.0),
                    handler=_make_studio_handler(tname),
                )
            )


def ensure_hermes_studio_tools_registered() -> None:
    """Point d'entrée léger appelé par `hermes_tools`, `hermes_agent` et `hermes_mcp`."""
    register_all_clair_tools(CLAIR_TOOL_REGISTRY)
