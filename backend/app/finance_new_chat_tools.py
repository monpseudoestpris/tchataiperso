"""Nouveaux outils Finance (Portefeuilles, Journal de la Bourse, Fiches Slides Nano Banana 3).

Partagés entre le Tchat, le Mode Jarvis (toutes personnalités) et Hermes Agent (local + MCP)
via `finance_chat_tools.py` et `hermes_studio_bridge.py`.
Toutes les lectures sont strictement isolées par `ctx.user_id` et 100 % compatibles Mode Hors-Ligne.
"""

from __future__ import annotations

import asyncio
from typing import TYPE_CHECKING, Any

from sqlalchemy import select

from .finance_journal import build_finance_journal
from .finance_portfolio import compute_portfolio_snapshot, list_user_portfolios
from .finance_warehouse import resolve_canonical_symbol, warehouse_db_path
from .models import FinanceStockSlideDeck
from .offline_mode import is_offline_mode

if TYPE_CHECKING:
    from .finance_chat_tools import FinanceToolContext

FINANCE_NEW_CHAT_TOOLS: list[dict[str, Any]] = [
    {
        "type": "function",
        "function": {
            "name": "finance_get_portfolios",
            "description": (
                "Consulte les portefeuilles personnels de l'utilisateur (PEA, CTO, Assurance-Vie…), "
                "leurs positions détaillées, valorisations en EUR, plus/moins-values latentes, "
                "dividendes estimés et répartitions (poches, secteurs, devises). 100 % local et hors-ligne."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "portfolio_id": {
                        "type": "string",
                        "description": "ID précis d'une poche, nom de portefeuille, ou 'all' pour la vue consolidée (défaut: 'all').",
                    },
                    "include_holdings": {
                        "type": "boolean",
                        "description": "Inclure le détail des lignes/positions (défaut: true).",
                    },
                    "range_key": {
                        "type": "string",
                        "enum": ["1m", "3m", "6m", "ytd", "1y", "3y", "5y"],
                        "description": "Horizon de performance (défaut: '1y').",
                    },
                },
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "finance_get_journal",
            "description": (
                "Consulte Le Journal de la Bourse de l'utilisateur : dépêches EODHD des entreprises "
                "et indices suivis, résumés par entreprise, presse financière traduite en français, "
                "et rubrique Conseils, Paroles de Gérants & Macro. Consultable hors-ligne depuis le cache SQLite."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "category": {
                        "type": "string",
                        "enum": ["all", "companies", "indices", "press", "advisory"],
                        "description": "Rubrique souhaitée (défaut: 'all').",
                    },
                    "limit": {
                        "type": "integer",
                        "description": "Nombre max d'articles retournés par rubrique (1 à 15, défaut: 6).",
                    },
                    "refresh": {
                        "type": "boolean",
                        "description": "Forcer une actualisation réseau EODHD/SearXNG (défaut: false ; bloqué en Mode Hors-Ligne).",
                    },
                },
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "finance_get_stock_slides",
            "description": (
                "Liste les Fiches Slides condensées « Fait à la main fun » (Nano Banana 3) générées "
                "par l'utilisateur pour une action donnée ou sur l'ensemble de son historique."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "symbol": {
                        "type": "string",
                        "description": "Ticker ou nom d'entreprise optionnel pour filtrer (ex. 'MC.PA', 'NVDA.US').",
                    },
                    "limit": {
                        "type": "integer",
                        "description": "Nombre max de fiches retournées (1 à 20, défaut: 10).",
                    },
                },
            },
        },
    },
]

FINANCE_NEW_TOOL_NAMES: frozenset[str] = frozenset(
    t["function"]["name"] for t in FINANCE_NEW_CHAT_TOOLS
)


def format_finance_new_tool_status(name: str, args: dict[str, Any]) -> str | None:
    if name == "finance_get_portfolios":
        pid = str(args.get("portfolio_id") or "").strip()
        return f"💼 Consultation des portefeuilles{f' ({pid})' if pid and pid != 'all' else ''}…"
    if name == "finance_get_journal":
        cat = str(args.get("category") or "all").strip()
        return f"🗞️ Lecture du Journal de la Bourse ({cat})…"
    if name == "finance_get_stock_slides":
        sym = str(args.get("symbol") or "").strip()
        return f"🎨 Fiches Slides Finance{f' · {sym}' if sym else ''}…"
    return None


def _exec_get_portfolios(args: dict[str, Any], ctx: FinanceToolContext) -> dict[str, Any]:
    if not ctx.user_id:
        return {"error": "Utilisateur requis pour consulter les portefeuilles."}

    db_path = warehouse_db_path(ctx.settings)
    portfolios = list_user_portfolios(db_path, ctx.user_id)
    if not portfolios:
        return {
            "count": 0,
            "portfolios": [],
            "note": "Aucun portefeuille enregistré pour le moment.",
            "studio_action": {
                "studio": "finance",
                "action": "open",
                "title": "Marchés Financiers · Portefeuilles",
                "subtitle": "Créez ou importez votre premier portefeuille (PEA, CTO…)",
                "cta_label": "Ouvrir Portefeuilles",
                "tab": "portfolio",
                "auto_open": False,
            },
        }

    raw_target = str(args.get("portfolio_id") or "all").strip()
    target_id = "all"
    if raw_target and raw_target.lower() != "all":
        matched = next(
            (
                p["id"]
                for p in portfolios
                if p["id"] == raw_target or str(p.get("name") or "").strip().lower() == raw_target.lower()
            ),
            None,
        )
        if matched is None:
            matched = next(
                (p["id"] for p in portfolios if raw_target.lower() in str(p.get("name") or "").lower()),
                None,
            )
        target_id = matched or "all"

    range_key = str(args.get("range_key") or "1y").strip().lower()
    if range_key not in {"1m", "3m", "6m", "ytd", "1y", "3y", "5y"}:
        range_key = "1y"
    include_holdings = bool(args.get("include_holdings", True))

    snap = compute_portfolio_snapshot(
        db_path,
        ctx.user_id,
        portfolio_id=target_id,
        range_key=range_key,
    )
    summary = snap.get("summary") if isinstance(snap.get("summary"), dict) else {}
    holdings_raw = snap.get("holdings") if isinstance(snap.get("holdings"), list) else []

    compact_holdings: list[dict[str, Any]] = []
    if include_holdings:
        for h in holdings_raw[:40]:
            if not isinstance(h, dict):
                continue
            compact_holdings.append(
                {
                    "symbol": h.get("symbol"),
                    "name": h.get("name"),
                    "portfolio_name": h.get("portfolio_name"),
                    "quantity": h.get("quantity"),
                    "avg_cost": h.get("avg_cost"),
                    "current_price": h.get("current_price"),
                    "currency": h.get("currency"),
                    "value_eur": h.get("value_eur"),
                    "weight_pct": h.get("weight_pct"),
                    "pnl_eur": h.get("pnl_eur"),
                    "pnl_pct": h.get("pnl_pct"),
                    "sector": h.get("sector"),
                    "dividend_yield_pct": h.get("dividend_yield_pct"),
                }
            )

    return {
        "count": len(portfolios),
        "selected_portfolio_id": target_id,
        "portfolios": [
            {
                "id": p.get("id"),
                "name": p.get("name"),
                "account_type": p.get("account_type"),
                "currency": p.get("currency"),
                "cash_balance": p.get("cash_balance"),
                "holdings_count": p.get("holdings_count"),
            }
            for p in portfolios
        ],
        "summary": summary,
        "allocations": snap.get("allocations") if isinstance(snap.get("allocations"), dict) else {},
        "holdings_count": len(holdings_raw),
        "holdings": compact_holdings,
        "studio_action": {
            "studio": "finance",
            "action": "open",
            "title": "Marchés Financiers · Portefeuilles",
            "subtitle": f"{len(portfolios)} poche(s) · {len(holdings_raw)} position(s)",
            "cta_label": "Ouvrir Portefeuilles",
            "tab": "portfolio",
            "auto_open": False,
        },
    }


def _compact_journal_articles(items: Any, limit: int) -> list[dict[str, Any]]:
    if not isinstance(items, list):
        return []
    out: list[dict[str, Any]] = []
    for art in items[:limit]:
        if not isinstance(art, dict):
            continue
        out.append(
            {
                "title": art.get("title_fr") or art.get("title") or "",
                "summary": (art.get("summary_fr") or art.get("summary") or "")[:360],
                "source": art.get("source") or art.get("domain") or "",
                "published_at": art.get("published_at") or art.get("date") or "",
                "symbol": art.get("symbol") or "",
                "sentiment": art.get("sentiment_label") or art.get("sentiment") or "",
                "url": art.get("url") or "",
            }
        )
    return out


async def _exec_get_journal(args: dict[str, Any], ctx: FinanceToolContext) -> dict[str, Any]:
    if not ctx.user_id:
        return {"error": "Utilisateur requis pour consulter le Journal de la Bourse."}

    refresh = bool(args.get("refresh", False))
    if refresh and is_offline_mode(ctx.settings):
        return {
            "error": "Actualisation réseau indisponible : le Mode Hors-Ligne est actif. Relancez avec refresh=false pour lire l'édition en cache.",
            "code": "OFFLINE_MODE",
        }

    category = str(args.get("category") or "all").strip().lower()
    if category not in {"all", "companies", "indices", "press", "advisory"}:
        category = "all"
    limit = max(1, min(15, int(args.get("limit") or 6)))

    journal = await build_finance_journal(
        ctx.settings,
        ctx.user_id,
        sessions=ctx.sessions,
        refresh=refresh,
    )
    sections = journal.get("sections") if isinstance(journal.get("sections"), dict) else {}

    filtered: dict[str, Any] = {}
    if category in {"all", "companies"}:
        filtered["companies_news"] = _compact_journal_articles(sections.get("companies_news"), limit)
    if category in {"all", "indices"}:
        filtered["indices_news"] = _compact_journal_articles(sections.get("indices_news"), limit)
    if category in {"all", "press"}:
        filtered["press_news"] = _compact_journal_articles(sections.get("press_news"), limit)
    if category in {"all", "advisory"}:
        filtered["advisory_news"] = _compact_journal_articles(sections.get("advisory_news"), limit)

    digests = journal.get("company_digests") if isinstance(journal.get("company_digests"), list) else []
    compact_digests = [
        {
            "symbol": d.get("symbol"),
            "name": d.get("name"),
            "articles_count": d.get("articles_count"),
            "digest": (d.get("digest_fr") or d.get("digest") or "")[:320],
        }
        for d in digests[:10]
        if isinstance(d, dict)
    ]

    return {
        "generated_at": journal.get("generated_at"),
        "from_cache": bool(journal.get("from_cache", False)),
        "offline": bool(journal.get("offline", False)),
        "category": category,
        "stats": journal.get("stats") or {},
        "company_digests": compact_digests if category in {"all", "companies"} else [],
        "sections": filtered,
        "warnings": journal.get("warnings") or [],
        "studio_action": {
            "studio": "finance",
            "action": "open",
            "title": "Le Journal de la Bourse",
            "subtitle": "Dépêches suivies, presse financière & conseils macro (FR)",
            "cta_label": "Ouvrir le Journal Bourse",
            "tab": "journal",
            "auto_open": False,
        },
    }


def _exec_get_stock_slides(args: dict[str, Any], ctx: FinanceToolContext) -> dict[str, Any]:
    if not ctx.user_id or ctx.sessions is None:
        return {"error": "Contexte utilisateur indisponible pour lire les Fiches Slides."}

    raw_sym = str(args.get("symbol") or "").strip()
    resolved_sym = ""
    if raw_sym:
        try:
            db_path = warehouse_db_path(ctx.settings)
            resolved_sym = resolve_canonical_symbol(db_path, raw_sym) or raw_sym.upper()
        except Exception:
            resolved_sym = raw_sym.upper()

    limit = max(1, min(20, int(args.get("limit") or 10)))

    with ctx.sessions() as db:
        stmt = select(FinanceStockSlideDeck).where(FinanceStockSlideDeck.user_id == ctx.user_id)
        if resolved_sym:
            stmt = stmt.where(FinanceStockSlideDeck.symbol == resolved_sym)
        rows = list(db.scalars(stmt.order_by(FinanceStockSlideDeck.created_at.desc()).limit(limit)))

    items: list[dict[str, Any]] = []
    for row in rows:
        slides_meta = []
        for s in (row.slides_json or []):
            if isinstance(s, dict):
                slides_meta.append(
                    {
                        "index": s.get("index"),
                        "title": s.get("title") or "",
                        "subtitle": s.get("subtitle") or "",
                    }
                )
        items.append(
            {
                "id": row.id,
                "symbol": row.symbol,
                "company_name": row.company_name,
                "slide_count": row.slide_count,
                "style_preset": row.style_preset,
                "status": row.status,
                "slides": slides_meta,
                "created_at": row.created_at.isoformat() if row.created_at else "",
            }
        )

    target_sym = resolved_sym or (items[0]["symbol"] if items else "")
    return {
        "count": len(items),
        "symbol_filter": resolved_sym or None,
        "decks": items,
        "studio_action": {
            "studio": "finance",
            "action": "open",
            "title": f"Fiches Slides Finance{f' · {target_sym}' if target_sym else ''}",
            "subtitle": f"{len(items)} fiche(s) Nano Banana 3 enregistrée(s)",
            "cta_label": "Ouvrir Fiches Slides",
            "tab": "fundamentals",
            "query": target_sym or None,
            "auto_open": False,
        },
    }


async def execute_finance_new_tool(
    name: str,
    args: dict[str, Any],
    ctx: FinanceToolContext,
) -> dict[str, Any]:
    if name == "finance_get_portfolios":
        return await asyncio.to_thread(_exec_get_portfolios, args, ctx)
    if name == "finance_get_journal":
        return await _exec_get_journal(args, ctx)
    if name == "finance_get_stock_slides":
        return await asyncio.to_thread(_exec_get_stock_slides, args, ctx)
    return {"error": f"Outil Finance inconnu : {name}"}
