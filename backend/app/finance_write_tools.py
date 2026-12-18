"""Outils Finance d'écriture et d'aide à la décision (Screeners, Indicateurs, Watchlists, Niveaux d'achat).

Partagés entre le Tchat Finance (`finance_chat_tools.py`) et Hermes (`hermes_studio_bridge.py`).
Appliquent une isolation stricte par `user_id` et ne réalisent aucune suppression silencieuse.
"""

from __future__ import annotations

import logging
import re
import sqlite3
from typing import Any

from fastapi import HTTPException
from sqlalchemy import func, select

from .config import Settings
from .finance_buy_levels import compute_batch_buy_levels
from .finance_geography import canonicalize_country
from .finance_saved_screeners import (
    DEFAULT_PERSONAL_CATEGORY,
    create_user_saved_screener,
    list_user_saved_screeners_payload,
    saved_screener_user_lock,
    update_user_saved_screener,
)
from .finance_screener import query_screener
from .finance_warehouse import sync_user_watchlists_to_warehouse, warehouse_db_path
from .finance_watchlist import resolve_watchlist_instrument
from .models import FinanceCustomIndicator, FinanceWatchlist, FinanceWatchlistItem
from .serializers import custom_indicator_json

_logger = logging.getLogger("uvicorn.error")
_HEX_COLOR_RE = re.compile(r"^#[0-9a-fA-F]{3,8}$")

_RULE_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "kind": {
            "type": "string",
            "enum": ["metric", "compare", "signal", "score"],
            "description": "metric (nombre), compare (champ vs champ), signal (1/-1/2/-2), score (score Uncle Stock).",
        },
        "field": {
            "type": "string",
            "description": "Nom du champ (ex. 'rsi_14', 'dist_sma50_pct', 'macd_hist', 'supertrend_dir', 'piotroski_f', 'roic_pct', 'mos_intrinsic_pct', 'uncle_stock_score').",
        },
        "left": {"type": "string", "description": "Champ gauche si kind='compare' (ex. 'price', 'ema20', 'sma50', 'isopressure_p20')."},
        "right": {"type": "string", "description": "Champ droit si kind='compare' (ex. 'sma50', 'sma200', 'isopressure_p50')."},
        "multiplier": {"type": "number", "description": "Multiplicateur optionnel appliqué à `right` (défaut 1.0)."},
        "op": {
            "type": "string",
            "enum": ["gt", "gte", "lt", "lte", "eq", "neq", "between", "in", "is_not_null"],
            "description": "Opérateur de comparaison.",
        },
        "value": {"type": "number", "description": "Seuil numérique (ou code signal entier : 1 haussier, -1 baissier, 2 croisement haussier)."},
        "value_max": {"type": "number", "description": "Borne haute si op='between'."},
        "timeframe": {
            "type": "string",
            "enum": ["day", "week", "month", "quarter"],
            "description": "Unité temporelle spécifique à la règle (optionnel).",
        },
    },
}

FINANCE_WRITE_CHAT_TOOLS: list[dict[str, Any]] = [
    {
        "type": "function",
        "function": {
            "name": "finance_save_screener",
            "description": (
                "Crée et enregistre durablement un Screener personnel dans « Filtres persos » de l'utilisateur "
                "(avec filtres techniques multi-unités, fondamentaux, scores, pondérations et univers) et exécute "
                "immédiatement le filtrage pour retourner la liste des actions correspondantes."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "name": {"type": "string", "description": "Nom clair du screener (ex. 'Rebond RSI + Tendance Haussière Europe')."},
                    "category": {"type": "string", "description": "Catégorie (défaut: 'Mes stratégies')."},
                    "description": {"type": "string", "description": "Description synthétique (auto-générée si omise)."},
                    "rationale": {"type": "string", "description": "Thèse / logique financière et technique de ce screener."},
                    "is_pinned": {"type": "boolean", "description": "Épingler en tête des filtres persos (défaut: true)."},
                    "timeframe": {"type": "string", "enum": ["day", "week", "month", "quarter"], "description": "Unité technique principale (défaut: 'day')."},
                    "asset_type": {"type": "string", "enum": ["", "stock", "etf"], "description": "Type d'actif (défaut: 'stock')."},
                    "countries": {"type": "array", "items": {"type": "string"}, "description": "Pays ciblés (ex. ['France', 'Allemagne'])."},
                    "market_zones": {"type": "array", "items": {"type": "string"}, "description": "Zones (eurozone, europe, north_america, asia_pacific...)."},
                    "index_codes": {"type": "array", "items": {"type": "string"}, "description": "Indices (CAC40, SP500, NASDAQ100, DAX, STOXX600...)."},
                    "exchanges": {"type": "array", "items": {"type": "string"}, "description": "Places boursières (PA, US, XETRA, LSE...)."},
                    "sector": {"type": "string", "description": "Secteur GICS optionnel."},
                    "cap_category": {"type": "string", "description": "Catégorie de capitalisation optionnelle."},
                    "only_with_fundamentals": {"type": "boolean", "description": "Exiger des fondamentaux calculés."},
                    "min_turnover_3m_eur": {"type": "number", "description": "Liquidité quotidienne moyenne 3 mois minimale en EUR."},
                    "exclude_financials_reits": {"type": "boolean"},
                    "exclude_utilities": {"type": "boolean"},
                    "beneish_guardrail": {"type": "boolean"},
                    "rules": {
                        "type": "array",
                        "items": _RULE_SCHEMA,
                        "description": "Règles techniques et fondamentales cumulatives (ET logique).",
                    },
                    "ranking_weights": {
                        "type": "array",
                        "description": "Pondérations optionnelles de classement multi-critères.",
                        "items": {
                            "type": "object",
                            "properties": {
                                "field": {"type": "string"},
                                "weight": {"type": "number"},
                                "asc": {"type": "boolean"},
                            },
                        },
                    },
                    "sort_by": {"type": "string", "description": "Champ de tri (défaut: 'market_cap' ou 'mos_intrinsic_pct' / 'rsi_14')."},
                    "sort_dir": {"type": "string", "enum": ["asc", "desc"]},
                    "run_immediately": {"type": "boolean", "description": "Exécuter le screener immédiatement et retourner les actions (défaut: true)."},
                    "limit": {"type": "integer", "description": "Nombre max d'actions retournées si run_immediately=true (défaut 15, max 30)."},
                },
                "required": ["name", "rules"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "finance_list_saved_screeners",
            "description": "Liste les screeners personnels enregistrés dans « Filtres persos » de l'utilisateur.",
            "parameters": {
                "type": "object",
                "properties": {
                    "category": {"type": "string", "description": "Filtrer par catégorie (optionnel)."},
                },
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "finance_update_screener",
            "description": "Met à jour un screener personnel existant (nom, règles, univers, tri, épinglage) et peut le ré-exécuter immédiatement.",
            "parameters": {
                "type": "object",
                "properties": {
                    "filter_id": {"type": "string", "description": "Identifiant du filtre personnel (id ou 'saved:<id>')."},
                    "name": {"type": "string"},
                    "category": {"type": "string"},
                    "description": {"type": "string"},
                    "rationale": {"type": "string"},
                    "is_pinned": {"type": "boolean"},
                    "timeframe": {"type": "string", "enum": ["day", "week", "month", "quarter"]},
                    "countries": {"type": "array", "items": {"type": "string"}},
                    "market_zones": {"type": "array", "items": {"type": "string"}},
                    "index_codes": {"type": "array", "items": {"type": "string"}},
                    "exchanges": {"type": "array", "items": {"type": "string"}},
                    "rules": {"type": "array", "items": _RULE_SCHEMA},
                    "sort_by": {"type": "string"},
                    "sort_dir": {"type": "string", "enum": ["asc", "desc"]},
                    "run_immediately": {"type": "boolean", "description": "Ré-exécuter immédiatement après mise à jour (défaut: true)."},
                    "limit": {"type": "integer", "description": "Nombre max d'actions retournées (défaut 15, max 30)."},
                },
                "required": ["filter_id"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "finance_create_custom_indicator",
            "description": (
                "Crée un indicateur technique graphique personnalisé dans le tableau de bord Finance "
                "(formule type TradingView : SMA(20), EMA(50), RSI(14), ATR(14), CLOSE - SMA(50), etc.)."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "name": {"type": "string", "description": "Nom court affiché sur le graphique."},
                    "formula": {"type": "string", "description": "Formule technique (ex. 'EMA(20) - EMA(50)' ou 'RSI(14)')."},
                    "pane": {"type": "string", "enum": ["overlay", "oscillator"], "description": "Superposé au prix ('overlay') ou sous-graphique ('oscillator')."},
                    "series_type": {"type": "string", "enum": ["line", "histogram", "dots"]},
                    "color": {"type": "string", "description": "Couleur hexadécimale (ex. '#2563eb')."},
                    "guide_lines": {
                        "type": "array",
                        "description": "Lignes guides horizontales optionnelles (ex. [{'value': 30, 'color': '#10b981'}]).",
                        "items": {
                            "type": "object",
                            "properties": {
                                "value": {"type": "number"},
                                "color": {"type": "string"},
                            },
                            "required": ["value"],
                        },
                    },
                    "enabled_by_default": {"type": "boolean"},
                },
                "required": ["name", "formula"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "finance_manage_watchlist",
            "description": (
                "Crée une liste de suivi (watchlist) ou y ajoute des actions avec des notes (ex. zones d'achat, "
                "stop-loss, objectifs) dans le tableau de bord Finance de l'utilisateur."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "action": {
                        "type": "string",
                        "enum": ["create_list", "add_symbols"],
                        "description": "'create_list' crée une liste ; 'add_symbols' ajoute des titres dans une liste (créée si absente).",
                    },
                    "list_name": {"type": "string", "description": "Nom de la liste cible (défaut: 'Suivi principal')."},
                    "list_id": {"type": "string", "description": "Identifiant UUID optionnel de la liste existante."},
                    "items": {
                        "type": "array",
                        "description": "Actions à ajouter (pour action='add_symbols', max 15).",
                        "items": {
                            "type": "object",
                            "properties": {
                                "symbol": {"type": "string", "description": "Ticker ou nom d'action (ex. 'AI.PA', 'NVDA.US')."},
                                "note": {"type": "string", "description": "Note personnelle (max 240 car., ex. 'Achat 155-160, Stop 146')."},
                            },
                            "required": ["symbol"],
                        },
                    },
                },
                "required": ["action"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "finance_compute_buy_levels",
            "description": (
                "Calcule de façon déterministe les niveaux d'achat techniques et fondamentaux pour 1 à 10 actions "
                "à partir de l'entrepôt local : supports/résistances (pivots), retracements Fibonacci, moyennes mobiles, "
                "Bollinger, Supertrend, 3 zones d'achat hiérarchisées, Stop-Loss ATR(14), objectifs et ratio R/R."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "symbols": {
                        "type": "array",
                        "items": {"type": "string"},
                        "description": "Liste de 1 à 10 tickers (ex. ['AI.PA', 'MC.PA', 'SU.PA']).",
                    },
                    "timeframe": {
                        "type": "string",
                        "enum": ["day", "week", "month", "quarter"],
                        "description": "Unité temporelle d'analyse (défaut: 'day').",
                    },
                },
                "required": ["symbols"],
            },
        },
    },
]

FINANCE_WRITE_TOOL_NAMES: frozenset[str] = frozenset(
    t["function"]["name"] for t in FINANCE_WRITE_CHAT_TOOLS
)


def format_finance_write_tool_status(name: str, args: dict[str, Any]) -> str | None:
    if name == "finance_save_screener":
        return f"💾 Création du screener « {args.get('name', 'Stratégie')} »…"
    if name == "finance_list_saved_screeners":
        return "📋 Lecture des screeners personnels enregistrés…"
    if name == "finance_update_screener":
        return f"✏️ Mise à jour du screener {args.get('filter_id', '')}…"
    if name == "finance_create_custom_indicator":
        return f"📐 Création de l'indicateur technique « {args.get('name', '')} »…"
    if name == "finance_manage_watchlist":
        return f"⭐ Mise à jour de la liste de suivi « {args.get('list_name', 'Suivi')} »…"
    if name == "finance_compute_buy_levels":
        syms = args.get("symbols") or []
        return f"🎯 Calcul des niveaux d'achat ({len(syms)} titre(s))…"
    return None


def _as_list(val: Any) -> list[str]:
    if isinstance(val, list):
        return [str(x).strip() for x in val if str(x).strip()]
    if isinstance(val, str) and val.strip():
        return [val.strip()]
    return []


def _extract_screener_config_from_args(args: dict[str, Any], base: dict[str, Any] | None = None) -> dict[str, Any]:
    cfg: dict[str, Any] = dict(base or {})
    countries_raw = _as_list(args.get("countries")) or _as_list(args.get("country"))
    if countries_raw or "countries" in args or "country" in args:
        cfg["countries"] = [canonicalize_country(c) for c in countries_raw]

    zones_raw = _as_list(args.get("market_zones")) or _as_list(args.get("market_zone"))
    if zones_raw or "market_zones" in args or "market_zone" in args:
        cfg["market_zones"] = [z.lower() for z in zones_raw]

    indices_raw = _as_list(args.get("index_codes")) or _as_list(args.get("index_code"))
    if indices_raw or "index_codes" in args or "index_code" in args:
        cfg["index_codes"] = [ic.upper() for ic in indices_raw]

    exchanges_raw = _as_list(args.get("exchanges")) or _as_list(args.get("exchange"))
    if exchanges_raw or "exchanges" in args or "exchange" in args:
        cfg["exchanges"] = [ex.upper() for ex in exchanges_raw]

    for key in (
        "timeframe",
        "asset_type",
        "sector",
        "currency",
        "cap_category",
        "search",
        "only_with_fundamentals",
        "min_turnover_3m_eur",
        "exclude_financials_reits",
        "exclude_utilities",
        "beneish_guardrail",
        "sort_by",
        "sort_dir",
        "ranking_weights",
        "rules",
    ):
        if key in args and args[key] is not None:
            cfg[key] = args[key]

    if "asset_type" not in cfg:
        cfg["asset_type"] = "stock"
    if "column_group" not in cfg:
        cfg["column_group"] = "technical" if any(
            isinstance(r, dict) and str(r.get("field") or r.get("left") or "").startswith(
                ("rsi", "sma", "ema", "macd", "boll", "adx", "stoch", "atr", "supertrend", "isopressure", "dist_sma")
            )
            for r in (cfg.get("rules") or [])
        ) else "overview"
    return cfg


def _compact_screener_row(it: dict[str, Any]) -> dict[str, Any]:
    keys = (
        "symbol",
        "eod_ticker",
        "name",
        "country",
        "sector",
        "currency",
        "price",
        "market_cap",
        "pe_ttm",
        "roic_pct",
        "piotroski_f",
        "ih_score",
        "mos_intrinsic_pct",
        "rsi_14",
        "sma20",
        "sma50",
        "sma200",
        "supertrend_dir",
        "macd_hist",
        "boll_pct_b",
        "adx_14",
        "atr_pct",
        "isopressure_p20",
        "isopressure_p50",
        "rank_score",
    )
    return {k: it.get(k) for k in keys if it.get(k) is not None}


def _run_saved_screener_query(settings: Settings, saved_preset: dict[str, Any], limit: int) -> dict[str, Any]:
    cfg = saved_preset.get("filter_config") or {}
    hyg = cfg.get("hygiene") or {}
    res = query_screener(
        settings,
        timeframe=cfg.get("timeframe") or "day",
        asset_type=cfg.get("asset_type") or "",
        index_codes=cfg.get("index_codes") or None,
        market_zones=cfg.get("market_zones") or None,
        countries=cfg.get("countries") or None,
        exchanges=cfg.get("exchanges") or None,
        sector=cfg.get("sector") or "",
        currency=cfg.get("currency") or "",
        cap_category=cfg.get("cap_category") or "",
        search=cfg.get("search") or "",
        only_with_fundamentals=bool(cfg.get("only_with_fundamentals", False)),
        preset_id=saved_preset["id"],
        apply_preset_rules=False,
        custom_preset=saved_preset,
        ranking_weights=cfg.get("ranking_weights") or None,
        min_turnover_3m_eur=hyg.get("min_turnover_3m_eur"),
        exclude_financials_reits=bool(hyg.get("exclude_financials_reits", False)),
        exclude_utilities=bool(hyg.get("exclude_utilities", False)),
        beneish_guardrail=bool(hyg.get("beneish_guardrail", False)),
        rules=cfg.get("rules") or [],
        sort_by=cfg.get("sort_by") or "market_cap",
        sort_dir=cfg.get("sort_dir") or "desc",
        limit=max(1, min(30, limit)),
        offset=0,
    )
    return {
        "total": int(res.get("total", 0)),
        "returned": len(res.get("items") or []),
        "universe_total": int(res.get("universe_total", 0)),
        "items": [_compact_screener_row(it) for it in (res.get("items") or [])],
    }


def _require_user_db(ctx: Any) -> tuple[Any, str]:
    sessions = getattr(ctx, "sessions", None)
    user_id = str(getattr(ctx, "user_id", None) or "").strip()
    if sessions is None or not user_id:
        raise ValueError("Contexte utilisateur authentifié requis pour cette opération Finance.")
    return sessions, user_id


def _tool_save_screener(args: dict[str, Any], ctx: Any) -> dict[str, Any]:
    sessions, user_id = _require_user_db(ctx)
    name = str(args.get("name") or "").strip()
    if not name:
        return {"error": "Le paramètre `name` est requis."}
    config = _extract_screener_config_from_args(args)

    with saved_screener_user_lock(user_id), sessions() as db:
        saved = create_user_saved_screener(
            db,
            user_id,
            name=name,
            category=str(args.get("category") or DEFAULT_PERSONAL_CATEGORY),
            description=str(args.get("description") or ""),
            rationale=str(args.get("rationale") or ""),
            is_pinned=bool(args.get("is_pinned", True)),
            config=config,
            settings=ctx.settings,
        )

    run_now = bool(args.get("run_immediately", True))
    limit = int(args.get("limit") or 15)
    query_res = _run_saved_screener_query(ctx.settings, saved, limit) if run_now else None
    if query_res and hasattr(ctx, "track_symbol"):
        for it in query_res["items"][:8]:
            ctx.track_symbol(it.get("eod_ticker") or it.get("symbol"))

    matched_count = query_res["total"] if query_res is not None else None
    action_title = f"Screener · {saved['name']}" + (f" ({matched_count} titres)" if matched_count is not None else "")
    return {
        "saved_screener": {
            "id": saved["id"],
            "name": saved["name"],
            "category": saved["category"],
            "description": saved["description"],
            "is_pinned": saved["is_pinned"],
            "rules_count": len((saved.get("filter_config") or {}).get("rules") or []),
            "timeframe": (saved.get("filter_config") or {}).get("timeframe", "day"),
        },
        "screener_results": query_res,
        "ui_action": "open_finance",
        "studio_action": {
            "studio": "finance",
            "action": "created_screener",
            "title": action_title,
            "resource_id": str(saved["id"]),
            "tab": "screener",
            "auto_open": True,
        },
    }


def _tool_list_saved_screeners(args: dict[str, Any], ctx: Any) -> dict[str, Any]:
    sessions, user_id = _require_user_db(ctx)
    cat_filter = str(args.get("category") or "").strip().lower()
    with saved_screener_user_lock(user_id), sessions() as db:
        payload = list_user_saved_screeners_payload(db, user_id, settings=ctx.settings)

    items = []
    for it in payload.get("items") or []:
        if cat_filter and str(it.get("category") or "").strip().lower() != cat_filter:
            continue
        cfg = it.get("filter_config") or {}
        items.append(
            {
                "id": it["id"],
                "name": it["name"],
                "category": it.get("category"),
                "description": it.get("description"),
                "is_pinned": bool(it.get("is_pinned")),
                "timeframe": cfg.get("timeframe", "day"),
                "rules_count": len(cfg.get("rules") or []),
            }
        )
    return {
        "total": len(items),
        "categories": payload.get("categories") or [],
        "items": items[:50],
    }


def _tool_update_screener(args: dict[str, Any], ctx: Any) -> dict[str, Any]:
    sessions, user_id = _require_user_db(ctx)
    filter_id = str(args.get("filter_id") or "").strip()
    if not filter_id:
        return {"error": "Le paramètre `filter_id` est requis."}

    patch: dict[str, Any] = {}
    for k in ("name", "category", "description", "rationale", "is_pinned"):
        if k in args and args[k] is not None:
            patch[k] = args[k]

    config_keys = (
        "timeframe", "asset_type", "countries", "country", "market_zones", "market_zone",
        "index_codes", "index_code", "exchanges", "exchange", "sector", "currency",
        "cap_category", "search", "only_with_fundamentals", "min_turnover_3m_eur",
        "exclude_financials_reits", "exclude_utilities", "beneish_guardrail",
        "rules", "ranking_weights", "sort_by", "sort_dir",
    )
    has_config_patch = any(k in args for k in config_keys)

    with saved_screener_user_lock(user_id), sessions() as db:
        if has_config_patch:
            payload = list_user_saved_screeners_payload(db, user_id, settings=ctx.settings)
            clean_ref = filter_id if filter_id.startswith("saved:") else f"saved:{filter_id}"
            existing = next((it for it in (payload.get("items") or []) if it["id"] in (filter_id, clean_ref)), None)
            if existing is None:
                return {"error": f"Screener personnel introuvable : {filter_id}"}
            patch["config"] = _extract_screener_config_from_args(args, existing.get("filter_config") or {})

        updated = update_user_saved_screener(db, user_id, filter_id, patch, settings=ctx.settings)

    if updated is None:
        return {"error": f"Screener personnel introuvable : {filter_id}"}

    run_now = bool(args.get("run_immediately", True))
    limit = int(args.get("limit") or 15)
    query_res = _run_saved_screener_query(ctx.settings, updated, limit) if run_now else None
    return {
        "saved_screener": {
            "id": updated["id"],
            "name": updated["name"],
            "category": updated["category"],
            "description": updated["description"],
            "is_pinned": updated["is_pinned"],
            "rules_count": len((updated.get("filter_config") or {}).get("rules") or []),
        },
        "screener_results": query_res,
        "studio_action": {
            "studio": "finance",
            "action": "updated_screener",
            "title": f"Screener mis à jour · {updated['name']}",
            "resource_id": str(updated["id"]),
            "tab": "screener",
            "auto_open": True,
        },
    }


def _tool_create_custom_indicator(args: dict[str, Any], ctx: Any) -> dict[str, Any]:
    sessions, user_id = _require_user_db(ctx)
    name = str(args.get("name") or "").strip()[:100]
    formula = str(args.get("formula") or "").strip()[:600]
    if not name or not formula:
        return {"error": "Les paramètres `name` et `formula` sont requis."}

    pane = str(args.get("pane") or "overlay").strip().lower()
    if pane not in ("overlay", "oscillator"):
        pane = "overlay"
    series_type = str(args.get("series_type") or "line").strip().lower()
    if series_type not in ("line", "histogram", "dots"):
        series_type = "line"
    raw_color = str(args.get("color") or "#3b82f6").strip()
    color = raw_color if _HEX_COLOR_RE.fullmatch(raw_color) else "#3b82f6"

    guide_lines: list[dict[str, Any]] = []
    for gl in (args.get("guide_lines") or [])[:6]:
        if isinstance(gl, dict) and isinstance(gl.get("value"), (int, float)):
            gl_col = str(gl.get("color") or "#94a3b8").strip()
            guide_lines.append(
                {
                    "value": float(gl["value"]),
                    "color": gl_col if _HEX_COLOR_RE.fullmatch(gl_col) else "#94a3b8",
                }
            )

    with sessions() as db:
        item = FinanceCustomIndicator(
            user_id=user_id,
            name=name,
            formula=formula,
            pane=pane,
            series_type=series_type,
            color=color,
            guide_lines=guide_lines,
            enabled_by_default=bool(args.get("enabled_by_default", True)),
        )
        db.add(item)
        db.commit()
        db.refresh(item)
        out = custom_indicator_json(item)

    return {
        "indicator": out,
        "studio_action": {
            "studio": "finance",
            "action": "created_indicator",
            "title": f"Indicateur · {out['name']}",
            "resource_id": str(out["id"]),
            "tab": "chart",
            "auto_open": True,
        },
    }


def _lookup_instrument_in_warehouse(settings: Settings, query: str) -> dict[str, str] | None:
    db_path = warehouse_db_path(settings)
    if not db_path.exists():
        return None
    clean = query.strip().upper()
    conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=30.0)
    conn.row_factory = sqlite3.Row
    try:
        conn.execute("PRAGMA mmap_size=0;")
        row = conn.execute(
            """
            SELECT symbol, eod_ticker, yahoo_symbol, name, exchange, currency
            FROM finance_screener_snapshots
            WHERE UPPER(symbol) = ? OR UPPER(eod_ticker) = ? OR UPPER(yahoo_symbol) = ?
            LIMIT 1
            """,
            (clean, clean, clean),
        ).fetchone()
        if row is not None:
            sym = str(row["symbol"] or clean)
            return {
                "symbol": sym,
                "yahoo_symbol": str(row["yahoo_symbol"] or sym),
                "eod_ticker": str(row["eod_ticker"] or sym),
                "name": str(row["name"] or sym),
                "exchange": str(row["exchange"] or ""),
                "currency": str(row["currency"] or "EUR"),
            }
    except sqlite3.Error:
        return None
    finally:
        conn.close()
    return None


def _backup_watchlists(settings: Settings, db: Any, user_id: str) -> None:
    try:
        wls = list(
            db.scalars(
                select(FinanceWatchlist)
                .where(FinanceWatchlist.user_id == user_id)
                .order_by(FinanceWatchlist.position.asc(), FinanceWatchlist.created_at.asc())
            )
        )
        its = list(
            db.scalars(
                select(FinanceWatchlistItem)
                .where(FinanceWatchlistItem.user_id == user_id)
                .order_by(FinanceWatchlistItem.position.asc(), FinanceWatchlistItem.created_at.asc())
            )
        )
        sync_user_watchlists_to_warehouse(
            warehouse_db_path(settings),
            user_id,
            [
                {"id": w.id, "name": w.name, "position": w.position, "created_at": w.created_at.isoformat() if w.created_at else None}
                for w in wls
            ],
            [
                {
                    "id": it.id,
                    "list_id": it.list_id,
                    "symbol": it.symbol,
                    "yahoo_symbol": it.yahoo_symbol,
                    "eod_ticker": it.eod_ticker,
                    "name": it.name,
                    "exchange": it.exchange,
                    "currency": it.currency,
                    "note": it.note or "",
                    "position": it.position,
                    "created_at": it.created_at.isoformat() if it.created_at else None,
                }
                for it in its
                if it.list_id
            ],
        )
        from .finance_user_backup import trigger_finance_user_backup_safe

        trigger_finance_user_backup_safe(
            warehouse_db_path(settings),
            settings.resolved_finance_backup_dir,
            reason="chat_watchlist",
        )
    except Exception as exc:
        _logger.debug("Backup watchlist ignoré: %s", exc)


async def _tool_manage_watchlist(args: dict[str, Any], ctx: Any) -> dict[str, Any]:
    sessions, user_id = _require_user_db(ctx)
    action = str(args.get("action") or "add_symbols").strip().lower()
    list_name = str(args.get("list_name") or "Suivi principal").strip()[:80] or "Suivi principal"
    list_id_arg = str(args.get("list_id") or "").strip()

    raw_items = args.get("items") or []
    resolved_entries: list[tuple[dict[str, str], str]] = []
    if action == "add_symbols":
        if not isinstance(raw_items, list) or not raw_items:
            return {"error": "Fournissez au moins un titre dans `items` pour `add_symbols`."}
        for entry in raw_items[:15]:
            if not isinstance(entry, dict):
                continue
            sym_q = str(entry.get("symbol") or "").strip()
            note = str(entry.get("note") or "").strip()[:240]
            if not sym_q:
                continue
            resolved = _lookup_instrument_in_warehouse(ctx.settings, sym_q)
            if resolved is None:
                try:
                    resolved = await resolve_watchlist_instrument(ctx.settings, sym_q)
                except HTTPException:
                    resolved = {
                        "symbol": sym_q.upper(),
                        "yahoo_symbol": sym_q.upper(),
                        "eod_ticker": sym_q.upper(),
                        "name": sym_q.upper(),
                        "exchange": "",
                        "currency": "EUR" if "." in sym_q else "USD",
                    }
            resolved_entries.append((resolved, note))

    with sessions() as db:
        lists = list(
            db.scalars(
                select(FinanceWatchlist)
                .where(FinanceWatchlist.user_id == user_id)
                .order_by(FinanceWatchlist.position.asc(), FinanceWatchlist.created_at.asc())
            )
        )
        target: FinanceWatchlist | None = None
        if list_id_arg:
            target = next((wl for wl in lists if wl.id == list_id_arg), None)
        if target is None:
            target = next((wl for wl in lists if wl.name.strip().lower() == list_name.lower()), None)
        created_list = False
        if target is None:
            max_pos = max((int(w.position or 0) for w in lists), default=-1) + 1
            target = FinanceWatchlist(user_id=user_id, name=list_name, position=max_pos)
            db.add(target)
            db.commit()
            db.refresh(target)
            created_list = True

        added: list[dict[str, str]] = []
        updated: list[dict[str, str]] = []
        for resolved, note in resolved_entries:
            existing = db.scalar(
                select(FinanceWatchlistItem).where(
                    FinanceWatchlistItem.user_id == user_id,
                    FinanceWatchlistItem.list_id == target.id,
                    FinanceWatchlistItem.symbol == resolved["symbol"],
                )
            )
            if existing is not None:
                if note and note != (existing.note or ""):
                    existing.note = note
                    db.commit()
                updated.append({"symbol": existing.symbol, "name": existing.name, "note": existing.note or ""})
            else:
                max_item_pos = db.scalar(
                    select(func.max(FinanceWatchlistItem.position)).where(
                        FinanceWatchlistItem.user_id == user_id,
                        FinanceWatchlistItem.list_id == target.id,
                    )
                )
                item = FinanceWatchlistItem(
                    user_id=user_id,
                    list_id=target.id,
                    symbol=resolved["symbol"],
                    yahoo_symbol=resolved["yahoo_symbol"],
                    eod_ticker=resolved["eod_ticker"],
                    name=resolved["name"],
                    exchange=resolved["exchange"],
                    currency=resolved["currency"],
                    note=note,
                    position=(max_item_pos if max_item_pos is not None else -1) + 1,
                )
                db.add(item)
                db.commit()
                added.append({"symbol": item.symbol, "name": item.name, "note": item.note or ""})
            if hasattr(ctx, "track_symbol"):
                ctx.track_symbol(resolved["symbol"])

        _backup_watchlists(ctx.settings, db, user_id)

    return {
        "list": {"id": target.id, "name": target.name, "created": created_list},
        "added": added,
        "updated": updated,
        "studio_action": {
            "studio": "finance",
            "action": "updated_watchlist",
            "title": f"Watchlist · {target.name} ({len(added) + len(updated)} titre(s))",
            "resource_id": str(target.id),
            "tab": "watchlist",
            "auto_open": True,
        },
    }


async def execute_finance_write_tool(
    name: str,
    args: dict[str, Any],
    ctx: Any,
) -> dict[str, Any]:
    """Exécute l'un des 6 outils Finance d'écriture ou de calcul de niveaux d'achat."""
    if name == "finance_save_screener":
        return _tool_save_screener(args, ctx)
    if name == "finance_list_saved_screeners":
        return _tool_list_saved_screeners(args, ctx)
    if name == "finance_update_screener":
        return _tool_update_screener(args, ctx)
    if name == "finance_create_custom_indicator":
        return _tool_create_custom_indicator(args, ctx)
    if name == "finance_manage_watchlist":
        return await _tool_manage_watchlist(args, ctx)
    if name == "finance_compute_buy_levels":
        symbols = args.get("symbols") if isinstance(args.get("symbols"), list) else []
        tf = str(args.get("timeframe") or "day").strip().lower()
        res = compute_batch_buy_levels(ctx.settings, [str(s) for s in symbols], timeframe=tf)
        if hasattr(ctx, "track_symbol"):
            for it in res.get("items") or []:
                if isinstance(it, dict) and it.get("symbol"):
                    ctx.track_symbol(it["symbol"])
        return res
    return {"error": f"Outil Finance d'écriture inconnu : {name}"}
