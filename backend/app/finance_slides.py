"""Moteur Sprout « Fiche Slides » Finance (Gemini 4 Neon + Google Nano Banana 3).

Pipeline en 2 étapes :
1. Collecte des données exactes monClair (Dossier, 31 scores Uncle Stock, IH, Piotroski,
   valorisations intrinsèques, consensus, Moat/News/Rapports utilisateur + recherche web
   optionnelle) puis synthèse structurée JSON via `google/gemini-4-neon`.
2. Rendu visuel séquentiel 16:9 `2K` au style « fait à la main fun » via
   `google/gemini-nano-banana-3` (`thinking_level="HIGH"`, retry anti-429, repli
   `google/gemini-3-pro-image`) + export PDF 16:9 multi-pages via Pillow.
"""

from __future__ import annotations

import asyncio
import io
import json
import logging
import re
import textwrap
from pathlib import Path
from typing import Any, Callable
from uuid import uuid4

import httpx
from PIL import Image, ImageDraw, ImageFont
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from . import providers
from .config import Settings
from .finance_dossier import get_financial_dossier
from .google_cloud import ProviderError, post_chat_completion
from .models import (
    FinanceQuarterlyReport,
    FinanceStockMoat,
    FinanceStockNews,
    GeneratedImage,
)
from .nano_banana_3 import NANO_BANANA_3_MODEL_ID
from .serializers import MAX_GENERATED_IMAGES

_logger = logging.getLogger("uvicorn.error")

PREFERRED_TEXT_MODEL = "google/gemini-helium"
TEXT_FALLBACK_MODELS: tuple[str, ...] = (
    "google/gemini-helium",
    "google/gemini-3.5-flash-lite",
)
PREFERRED_IMAGE_MODEL = NANO_BANANA_3_MODEL_ID
FALLBACK_IMAGE_MODEL = "google/gemini-3-pro-image"

VALID_SLIDE_COUNTS = (1, 2, 3, 4, 5)
SLIDE_ASPECT_RATIO = "16:9"
SLIDE_IMAGE_SIZE = "2K"
SLIDE_THINKING_LEVEL = "HIGH"
MAX_INSTRUCTION_CHARS = 600
MAX_BRIEF_CHARS = 5000

_SYNTHESIS_TIMEOUT_S = 90.0
_IMAGE_TIMEOUT_S = 120.0
_WEB_SEARCH_TIMEOUT_S = 12.0
_INTER_SLIDE_DELAY_S = 2.0
_RETRY_BACKOFF_SCALE = 1.0
_RATE_LIMIT_DELAYS: tuple[float, ...] = (5.0, 12.0, 25.0)
_TRANSIENT_DELAYS: tuple[float, ...] = (2.0, 5.0, 10.0)

_SYMBOL_RE = re.compile(r"^[A-Z0-9._^=-]{1,32}$")
_JSON_FENCE_RE = re.compile(r"```(?:json)?\s*(\{[\s\S]*\})\s*```", re.IGNORECASE)

FINANCE_SLIDE_STYLE_PRESETS: tuple[dict[str, Any], ...] = (
    {
        "id": "sketchnote_fun",
        "name": "Sketchnote / Carnet fun",
        "tagline": "Papier crème, feutres fins, surligneurs pastel, post-its scotchés et mini-doodles.",
        "colors": {
            "bg": "#FAF6EE",
            "surface": "#FFFFFF",
            "ink": "#1E293B",
            "accent": "#2563EB",
            "highlight": "#FEF08A",
            "positive": "#16A34A",
            "negative": "#DC2626",
        },
        "art_direction": (
            "Hand-drawn sketchnote graphic recording on warm cream dot-grid notebook paper (#FAF6EE), "
            "fine-liner dark slate ink outlines (#1E293B), playful pastel highlighter strokes (soft yellow, mint, coral), "
            "taped sticky notes, hand-sketched mini bar/line sparklines, curved doodle arrows, expressive tiny icons, "
            "charming fun editorial hand-lettered titles and ultra-legible neat handwritten-style body labels."
        ),
    },
    {
        "id": "comics_pop",
        "name": "Comics / BD Pop",
        "tagline": "Cases dynamiques encrées, encarts colorés, icônes expressives et esprit BD moderne.",
        "colors": {
            "bg": "#FFFDF7",
            "surface": "#FFF7ED",
            "ink": "#111827",
            "accent": "#EA580C",
            "highlight": "#FDE047",
            "positive": "#15803D",
            "negative": "#B91C1C",
        },
        "art_direction": (
            "Modern Franco-Belgian clean-line comic infographic board on light ivory paper (#FFFDF7), "
            "crisp inked comic panels with slight hand-drawn personality, vibrant pop accents (amber, cobalt, emerald, coral), "
            "expressive visual badges, speech-bubble callouts for key takeaways, playful hand-drawn mini charts, "
            "clean comic lettering with high contrast and zero visual clutter."
        ),
    },
    {
        "id": "whiteboard_markers",
        "name": "Tableau blanc feutres",
        "tagline": "Fond blanc mat, marqueurs bleu/vert/rouge/orange et schémas tracés à main levée.",
        "colors": {
            "bg": "#FFFFFF",
            "surface": "#F8FAFC",
            "ink": "#0F172A",
            "accent": "#0284C7",
            "highlight": "#BAE6FD",
            "positive": "#059669",
            "negative": "#E11D48",
        },
        "art_direction": (
            "Clean studio whiteboard explainer illustration drawn with fresh dry-erase markers "
            "(deep navy, cobalt blue, emerald green, coral red, warm orange) on crisp matte white background (#FFFFFF), "
            "hand-drawn boxes, circled numbers, underlined key figures, simple hand-sketched trend arrows and gauges, "
            "energetic fun visual clarity like a great finance teacher explaining a stock in 2 minutes."
        ),
    },
)

STYLE_PRESET_MAP: dict[str, dict[str, Any]] = {p["id"]: p for p in FINANCE_SLIDE_STYLE_PRESETS}


def get_style_preset(style_id: str | None) -> dict[str, Any]:
    """Return the validated style preset dict or raise ValueError."""
    key = (style_id or "sketchnote_fun").strip()
    if key not in STYLE_PRESET_MAP:
        allowed = ", ".join(STYLE_PRESET_MAP.keys())
        raise ValueError(f"Style de slide inconnu '{key}' (attendus : {allowed}).")
    return STYLE_PRESET_MAP[key]


def validate_slide_request(
    symbol: str,
    slide_count: int = 2,
    style_preset: str = "sketchnote_fun",
) -> tuple[str, int, str]:
    """Parse and validate user parameters at the API boundary."""
    clean_symbol = (symbol or "").strip().upper()
    if not clean_symbol or not _SYMBOL_RE.match(clean_symbol):
        raise ValueError("Symbole boursier invalide ou manquant.")
    if slide_count not in VALID_SLIDE_COUNTS:
        raise ValueError("Le nombre de slides doit être compris entre 1 et 5.")
    preset = get_style_preset(style_preset)
    return clean_symbol, int(slide_count), str(preset["id"])


def _fmt_num(val: Any, suffix: str = "", digits: int = 1) -> str | None:
    if val is None or isinstance(val, bool):
        return None
    try:
        f = float(val)
    except (TypeError, ValueError):
        return None
    if f != f:  # NaN
        return None
    if abs(f) >= 1e9:
        return f"{f / 1e9:.{digits}f} Md{suffix}"
    if abs(f) >= 1e6:
        return f"{f / 1e6:.{digits}f} M{suffix}"
    return f"{f:.{digits}f}{suffix}"


def _extract_annual_5y(dossier: dict[str, Any]) -> dict[str, Any]:
    tables = dossier.get("annual_tables") or {}
    years = list(tables.get("years") or [])[-5:]
    if not years:
        return {}

    wanted_keys = {
        "revenue": "Chiffre d'affaires",
        "sales": "Chiffre d'affaires",
        "net_income": "Résultat net",
        "fcf": "Free Cash Flow",
        "free_cash_flow": "Free Cash Flow",
        "operating_margin": "Marge opérationnelle %",
        "op_margin": "Marge opérationnelle %",
        "net_margin": "Marge nette %",
        "roce": "ROCE %",
        "roe": "ROE %",
        "eps": "BPA",
    }
    series: dict[str, list[Any]] = {}
    for bucket_name in (
        "summary",
        "profitability",
        "solvency",
        "distribution",
        "efficiency",
        "activity",
        "cashflow",
        "balance_sheet",
        "valuation",
    ):
        rows = tables.get(bucket_name) or []
        if not isinstance(rows, list):
            continue
        for row in rows:
            if not isinstance(row, dict):
                continue
            key = str(row.get("key") or "")
            label = wanted_keys.get(key)
            if not label:
                # Fallback sur le label FR/EN pour les tables summary réelles
                raw_lbl = str(row.get("label") or "").lower()
                if "chiffre" in raw_lbl or "revenue" in raw_lbl:
                    label = "Chiffre d'affaires"
                elif "résultat net" in raw_lbl or "net income" in raw_lbl:
                    label = "Résultat net"
                elif "free cash" in raw_lbl or raw_lbl == "fcf":
                    label = "Free Cash Flow"
                elif "marge op" in raw_lbl or "operating margin" in raw_lbl:
                    label = "Marge opérationnelle %"
                elif "marge nette" in raw_lbl or "net margin" in raw_lbl:
                    label = "Marge nette %"
                elif "roce" in raw_lbl:
                    label = "ROCE %"
                elif raw_lbl.startswith("roe"):
                    label = "ROE %"
                elif "bpa" in raw_lbl or raw_lbl == "eps":
                    label = "BPA"
            if label and label not in series:
                vals = list(row.get("values") or [])[-len(years):]
                series[label] = [round(v, 2) if isinstance(v, (int, float)) else None for v in vals]
    return {"years": years, "series": series}


def _extract_scores_summary(dossier: dict[str, Any]) -> dict[str, Any]:
    out: dict[str, Any] = {}
    hdr = dossier.get("header") or {}
    ann_tbl = dossier.get("annual_tables") or {}
    us = dossier.get("uncle_stock_scores") or {}
    summary = us.get("summary") or {}
    if isinstance(summary, dict):
        for k, v in summary.items():
            if v is not None and not isinstance(v, (list, dict)):
                out[k] = v

    # Extraire les scores clés depuis `uncle_stock_scores.items` (format réel du dossier)
    for item in us.get("items") or []:
        if not isinstance(item, dict) or not item.get("available"):
            continue
        item_id = str(item.get("id") or "")
        if item_id in (
            "uncle_stock_score",
            "quality",
            "quality_score",
            "financial_health",
            "financial_health_score",
            "value",
            "value_score",
            "growth",
            "piotroski",
            "altman_z",
        ):
            verified = item.get("verified") or {}
            val = verified.get("display_value") or verified.get("value")
            if val is not None and item_id not in out:
                out[item_id] = val

    # IH Score, Piotroski, Altman (dans `annual_tables` en prod, ou racine en tests)
    ih_block = ann_tbl.get("ih_score") if isinstance(ann_tbl.get("ih_score"), dict) else dossier.get("ih_score")
    if isinstance(ih_block, dict):
        ih_val = ih_block.get("latest_score") if ih_block.get("latest_score") is not None else ih_block.get("score")
        if ih_val is None:
            ih_val = hdr.get("ih_score")
        if ih_val is not None:
            out["ih_score"] = f"{ih_val}/9"
        if ih_block.get("quality_label") or ih_block.get("label") or hdr.get("ih_quality"):
            out["ih_score_label"] = ih_block.get("quality_label") or ih_block.get("label") or hdr.get("ih_quality")

    for key, max_val in (("piotroski", 9), ("altman", None)):
        block = ann_tbl.get(key) if isinstance(ann_tbl.get(key), dict) else dossier.get(key)
        if isinstance(block, dict):
            score_val = block.get("latest_score") if block.get("latest_score") is not None else block.get("score")
            if score_val is not None:
                out[key] = f"{score_val}/{max_val}" if max_val else score_val
            if block.get("label") or block.get("zone"):
                out[f"{key}_label"] = block.get("label") or block.get("zone")
    return out


def _resolve_dossier_price(dossier: dict[str, Any]) -> tuple[float | None, str | None]:
    """Extrait le dernier cours exact (et sa date) depuis le payload réel de `get_financial_dossier`."""
    perf_chart = dossier.get("performance_chart") or []
    if isinstance(perf_chart, list) and perf_chart:
        last_pt = perf_chart[-1]
        if isinstance(last_pt, dict):
            p = _num_or_none(last_pt.get("price")) or _num_or_none(last_pt.get("close"))
            if p is not None:
                return p, str(last_pt.get("date") or "")[:10] or None

    iv = dossier.get("intrinsic_valuation") or {}
    if isinstance(iv, dict):
        p = _num_or_none(iv.get("current_price"))
        if p is not None:
            return p, None

    hdr = dossier.get("header") or {}
    cap = dossier.get("capital_valuation") or {}
    for candidate in (hdr.get("price"), cap.get("price"), cap.get("current_price"), dossier.get("price")):
        p = _num_or_none(candidate)
        if p is not None:
            return p, None
    return None, None


def _num_or_none(val: Any) -> float | None:
    if val is None or isinstance(val, bool):
        return None
    try:
        f = float(val)
        return f if f == f else None
    except (TypeError, ValueError):
        return None


def _extract_performance_and_risk(dossier: dict[str, Any]) -> dict[str, Any]:
    """Supporte la structure réelle (`performance.horizons` + `risk`) et le format compact `performance_risk`."""
    out: dict[str, Any] = {}
    perf_block = dossier.get("performance") or {}
    horizons = perf_block.get("horizons") if isinstance(perf_block, dict) else None
    if isinstance(horizons, list):
        for h in horizons:
            if not isinstance(h, dict):
                continue
            lbl = str(h.get("label") or h.get("horizon") or "").strip().lower()
            ret = h.get("return_pct") if h.get("return_pct") is not None else h.get("total_return_pct")
            if ret is None:
                continue
            if lbl in ("1a", "1y", "1 an"):
                out["perf_1y_pct"] = ret
            elif lbl in ("3a", "3y", "3 ans"):
                out["perf_3y_pct"] = ret
            elif lbl in ("5a", "5y", "5 ans"):
                out["perf_5y_pct"] = ret
            elif lbl in ("10a", "10y", "10 ans"):
                out["perf_10y_pct"] = ret
    elif isinstance(horizons, dict):
        for k, v in horizons.items():
            if isinstance(v, dict) and v.get("return_pct") is not None:
                out[f"perf_{k}_pct"] = v.get("return_pct")
            elif isinstance(v, (int, float)):
                out[f"perf_{k}_pct"] = v

    risk = dossier.get("risk") or {}
    if isinstance(risk, dict):
        for bucket in (risk.get("5y"), risk.get("3y"), risk.get("1y"), risk):
            if isinstance(bucket, dict):
                if "max_drawdown_pct" not in out and bucket.get("max_drawdown_pct") is not None:
                    out["max_drawdown_pct"] = bucket.get("max_drawdown_pct")
                if "volatility_pct" not in out and (
                    bucket.get("volatility_pct") is not None or bucket.get("annualized_volatility_pct") is not None
                ):
                    out["volatility_pct"] = bucket.get("volatility_pct") or bucket.get("annualized_volatility_pct")

    legacy = dossier.get("performance_risk") or {}
    if isinstance(legacy, dict):
        out.setdefault("perf_1y_pct", legacy.get("return_1y_pct") or legacy.get("perf_1y_pct"))
        out.setdefault("perf_3y_pct", legacy.get("return_3y_pct") or legacy.get("perf_3y_pct"))
        out.setdefault("perf_5y_pct", legacy.get("return_5y_pct") or legacy.get("perf_5y_pct"))
        out.setdefault("max_drawdown_pct", legacy.get("max_drawdown_pct"))
        out.setdefault("volatility_pct", legacy.get("volatility_pct") or legacy.get("annualized_volatility_pct"))
    return {k: v for k, v in out.items() if v is not None}


def extract_compact_dossier_context(
    dossier: dict[str, Any],
    *,
    moat: FinanceStockMoat | None = None,
    news_items: list[FinanceStockNews] | None = None,
    reports: list[FinanceQuarterlyReport] | None = None,
    web_results: list[dict[str, str]] | None = None,
) -> dict[str, Any]:
    """Compile un contexte financier compact et factuel pour Gemini 4 Neon."""
    hdr = dossier.get("header") or {}
    cap = dossier.get("capital_valuation") or {}
    stk = dossier.get("stakeholders") or {}
    analysts = stk.get("analysts") if isinstance(stk, dict) else {}
    iv = (dossier.get("intrinsic_valuation") or {}).get("summary") or {}
    iv_corr = iv.get("corrected") or iv.get("unclestock") or {}
    div_info = dossier.get("dividends") or {}
    price_val, price_date = _resolve_dossier_price(dossier)

    sources_used = ["Dossier monClair (Fondamentaux, Scores & Valorisations)"]

    compact_moat: dict[str, Any] | None = None
    if moat is not None:
        sources_used.append("Analyse Moat utilisateur")
        compact_moat = {
            "rating": moat.moat_rating,
            "score": moat.moat_score,
            "strengths": list(moat.strengths or [])[:4],
            "weaknesses": list(moat.weaknesses or [])[:4],
            "summary": (moat.summary_markdown or "")[:600],
        }

    compact_news: list[dict[str, str]] = []
    if news_items:
        sources_used.append(f"Actualités sauvegardées ({len(news_items)})")
        for item in news_items[:3]:
            summary_md = str(getattr(item, "summary_markdown", "") or "")
            query_lbl = str(getattr(item, "search_query", "") or getattr(item, "company_name", "") or "")
            if summary_md:
                compact_news.append(
                    {
                        "title": query_lbl[:140] or "Synthèse actualités",
                        "summary": summary_md[:350],
                    }
                )
            for art in list(getattr(item, "articles", None) or [])[:3]:
                if isinstance(art, dict) and art.get("title"):
                    compact_news.append(
                        {
                            "title": str(art.get("title") or "")[:140],
                            "summary": str(art.get("snippet") or art.get("summary") or "")[:200],
                        }
                    )
        compact_news = compact_news[:6]
    else:
        dossier_news = (dossier.get("news") or {}).get("items") or []
        for item in dossier_news[:4]:
            if isinstance(item, dict) and item.get("title"):
                compact_news.append(
                    {
                        "title": str(item.get("title") or "")[:140],
                        "date": str(item.get("published_at") or item.get("date") or "")[:20],
                    }
                )

    compact_reports: list[dict[str, str]] = []
    if reports:
        sources_used.append(f"Rapports trimestriels ({len(reports)})")
        for rep in reports[:2]:
            compact_reports.append(
                {
                    "title": (getattr(rep, "title", "") or getattr(rep, "period_label", "") or "")[:120],
                    "period": str(getattr(rep, "period_label", "") or "")[:60],
                    "summary": str(getattr(rep, "summary_markdown", "") or "")[:450],
                }
            )

    compact_web: list[dict[str, str]] = []
    if web_results:
        sources_used.append(f"Recherche web perspectives ({len(web_results)})")
        for res in web_results[:5]:
            compact_web.append(
                {
                    "title": str(res.get("title") or "")[:140],
                    "snippet": str(res.get("snippet") or res.get("content") or "")[:240],
                }
            )

    return {
        "symbol": str(dossier.get("symbol") or hdr.get("symbol") or "").upper(),
        "company_name": str(hdr.get("name") or dossier.get("name") or dossier.get("symbol") or ""),
        "sector": hdr.get("sector") or "",
        "industry": hdr.get("industry") or "",
        "country": hdr.get("country") or "",
        "currency": dossier.get("currency") or hdr.get("currency") or "USD",
        "reporting_currency": dossier.get("reporting_currency") or dossier.get("currency") or "USD",
        "price": price_val,
        "price_date": price_date,
        "market_cap": hdr.get("market_cap") or cap.get("market_cap"),
        "description": str(hdr.get("description") or "")[:500],
        "valuation": {
            "pe_ttm": cap.get("pe_ttm") or cap.get("per"),
            "forward_pe": cap.get("pe_forward") or cap.get("forward_pe"),
            "peg": cap.get("peg"),
            "ev_ebitda": cap.get("ev_ebitda"),
            "ev_revenue": cap.get("ev_revenue"),
            "p_fcf": cap.get("p_fcf") or cap.get("price_to_fcf"),
            "pb": cap.get("pb"),
            "op_margin_ttm": cap.get("op_margin_ttm"),
            "net_margin_ttm": cap.get("net_margin_ttm"),
            "gross_margin_ttm": cap.get("gross_margin_ttm"),
            "dividend_yield_pct": hdr.get("dividend_yield_pct") or cap.get("dividend_yield_pct") or div_info.get("yield_pct"),
            "net_debt_ebitda": cap.get("net_debt_ebitda"),
            "target_price": (
                (analysts.get("target_price") if isinstance(analysts, dict) else None)
                or cap.get("target_price")
                or hdr.get("target_price")
            ),
            "analyst_consensus": analysts if isinstance(analysts, dict) and analysts else None,
        },
        "intrinsic": {
            "weighted_iv": iv_corr.get("intrinsic_value") or iv_corr.get("weighted_iv"),
            "price_to_iv": iv_corr.get("price_to_iv"),
            "margin_of_safety_pct": iv_corr.get("margin_of_safety_pct"),
            "models_count": iv_corr.get("valid_models_count") or iv_corr.get("weight_used"),
        },
        "performance_risk": _extract_performance_and_risk(dossier),
        "scores": _extract_scores_summary(dossier),
        "annual_5y": _extract_annual_5y(dossier),
        "moat": compact_moat,
        "news": compact_news,
        "reports": compact_reports,
        "web_perspectives": compact_web,
        "sources_used": sources_used,
    }


async def collect_stock_slide_context(
    db: Session,
    settings: Settings,
    user_id: str,
    symbol: str,
    *,
    include_web_search: bool = False,
) -> dict[str, Any]:
    """Charge le dossier financier monClair + données utilisateur (isolées `user_id`) + web optionnel."""
    dossier = await get_financial_dossier(settings, symbol, refresh=False, background_sync=False)
    canonical = str(dossier.get("symbol") or symbol).upper()

    moat = db.scalar(
        select(FinanceStockMoat)
        .where(FinanceStockMoat.user_id == user_id, FinanceStockMoat.symbol == canonical)
        .order_by(FinanceStockMoat.created_at.desc())
    )
    news_items = list(
        db.scalars(
            select(FinanceStockNews)
            .where(FinanceStockNews.user_id == user_id, FinanceStockNews.symbol == canonical)
            .order_by(FinanceStockNews.created_at.desc())
            .limit(5)
        ).all()
    )
    reports = list(
        db.scalars(
            select(FinanceQuarterlyReport)
            .where(FinanceQuarterlyReport.user_id == user_id, FinanceQuarterlyReport.symbol == canonical)
            .order_by(FinanceQuarterlyReport.created_at.desc())
            .limit(2)
        ).all()
    )

    web_results: list[dict[str, str]] = []
    if include_web_search and not settings.demo_mode:
        company_name = str((dossier.get("header") or {}).get("name") or canonical)
        query = f"{company_name} {canonical} stock outlook 2026 2027 catalysts risks"
        try:
            web_results = await asyncio.wait_for(
                providers.search_web(settings, query, limit=5),
                timeout=_WEB_SEARCH_TIMEOUT_S,
            )
        except (ProviderError, asyncio.TimeoutError, httpx.HTTPError) as exc:
            _logger.warning("Recherche web perspectives ignorée pour %s : %s", canonical, exc)

    return extract_compact_dossier_context(
        dossier,
        moat=moat,
        news_items=news_items,
        reports=reports,
        web_results=web_results,
    )


def _extract_json_object(raw_text: str) -> dict[str, Any]:
    text = (raw_text or "").strip()
    if not text:
        raise ValueError("Réponse vide du modèle de synthèse.")
    m = _JSON_FENCE_RE.search(text)
    if m:
        text = m.group(1).strip()
    start = text.find("{")
    end = text.rfind("}")
    if start == -1 or end == -1 or end <= start:
        raise ValueError("Aucun objet JSON trouvé dans la synthèse.")
    parsed = json.loads(text[start : end + 1])
    if not isinstance(parsed, dict):
        raise ValueError("La synthèse JSON doit être un objet.")
    return parsed


def _build_fallback_slides(context: dict[str, Any], slide_count: int) -> list[dict[str, Any]]:
    name = context.get("company_name") or context.get("symbol") or "Action"
    sym = context.get("symbol") or ""
    cur = context.get("currency") or ""
    price = _fmt_num(context.get("price"), f" {cur}", 2) or "N/D"
    mcap = _fmt_num(context.get("market_cap"), f" {cur}", 1) or "N/D"
    val = context.get("valuation") or {}
    iv = context.get("intrinsic") or {}
    scores = context.get("scores") or {}

    pe = _fmt_num(val.get("pe_ttm"), "x", 1) or "N/D"
    mos = _fmt_num(iv.get("margin_of_safety_pct"), " %", 1) or "N/D"
    us_score = scores.get("uncle_stock_score", "N/D")
    ih_score = scores.get("ih_score", "N/D")

    if slide_count == 1:
        return [
            {
                "slide_number": 1,
                "role": "one_pager",
                "title": f"{name} ({sym}) — Fiche Express",
                "subtitle": f"Cours {price} · Cap. {mcap} · Secteur : {context.get('sector') or 'N/D'}",
                "brief_markdown": (
                    f"## Identité & Valorisation\n"
                    f"- Cours : {price} | Cap. : {mcap} | PER : {pe}\n"
                    f"- Marge de sécurité intrinsèque : {mos}\n\n"
                    f"## Scores monClair\n"
                    f"- Uncle Stock : {us_score} | IH Score : {ih_score}\n\n"
                    f"## Les + / Les − & Perspectives\n"
                    f"- À compléter selon l'analyse fondamentale et le consensus."
                ),
                "visual_elements": [
                    "Bandeau titre fait main avec ticker et cours",
                    "Encadré 4 chiffres clés (Cap., PER, Marge de sécurité, Dividende)",
                    "Jauges dessinées des scores Uncle Stock & IH",
                    "Post-its Les + (vert) vs Les − (corail) et bulle Verdict",
                ],
            }
        ]

    templates: list[dict[str, Any]] = [
        {
            "role": "fundamentals_evolution",
            "title": f"{name} ({sym}) — Identité, Évolution & Fondamentaux",
            "subtitle": f"Cours {price} · Cap. {mcap} · {context.get('sector') or 'Bourse'}",
            "brief_markdown": (
                f"## Carte d'identité\n- {name} ({sym}) — {context.get('sector') or 'N/D'}\n"
                f"## Fondamentaux & Valorisation\n- Cours : {price} | Cap. : {mcap} | PER : {pe}\n"
                f"- Valeur intrinsèque / Marge de sécurité : {mos}"
            ),
            "visual_elements": [
                "En-tête carnet avec nom, ticker, secteur et cours",
                "Mini-graphes 5 ans dessinés à la main (CA, FCF, Marges)",
                "Tableau Valorisation & Ratios clés surlignés",
            ],
        },
        {
            "role": "scores_pros_cons_outlook",
            "title": f"{name} ({sym}) — Scores, Les + / Les − & Perspectives",
            "subtitle": "Synthèse qualitative, catalyseurs et verdict",
            "brief_markdown": (
                f"## Scores monClair\n- Uncle Stock : {us_score} | IH Score : {ih_score}\n"
                f"## Les + / Les −\n- Forces et points de vigilance issus du dossier\n"
                f"## Perspectives & Verdict\n- Catalyseurs et synthèse à retenir"
            ),
            "visual_elements": [
                "Tableau de jauges dessinées (Uncle Stock, IH, Piotroski, Quality, Health)",
                "Deux colonnes post-it Les + (vert) et Les − (rouge)",
                "Encadré Perspectives & bulle Verdict final",
            ],
        },
        {
            "role": "valuation_balance_dividends",
            "title": f"{name} ({sym}) — Valorisation, Bilan & Dividendes",
            "subtitle": f"PER {pe} · Marge de sécurité {mos}",
            "brief_markdown": (
                f"## Valorisation & Bilan\n- PER : {pe} | Marge de sécurité : {mos}\n"
                f"- Cap. : {mcap} | Cours : {price}"
            ),
            "visual_elements": [
                "Tableau comparatif Cours vs Valeur intrinsèque",
                "Courbe de marge de sécurité & rendement dividende",
            ],
        },
        {
            "role": "scores_quality_health",
            "title": f"{name} ({sym}) — Scores monClair & Santé Financière",
            "subtitle": f"Uncle Stock {us_score} · IH {ih_score}",
            "brief_markdown": (
                f"## Tableau des Scores\n- Uncle Stock : {us_score} | IH Score : {ih_score}\n"
                f"- Piotroski, Quality, Financial Health & Altman Z"
            ),
            "visual_elements": [
                "Jauges de scores dessinées au feutre",
                "Pastilles vert/ambre/corail par pilier",
            ],
        },
        {
            "role": "moat_outlook_verdict",
            "title": f"{name} ({sym}) — Moat, Catalyseurs & Verdict Final",
            "subtitle": "Forces durables, risques et perspectives",
            "brief_markdown": (
                "## Moat & Les + / Les −\n- Avantages concurrentiels et risques clés\n"
                "## Perspectives & Verdict\n- Catalyseurs à surveiller et conclusion"
            ),
            "visual_elements": [
                "Post-its Les + (vert) vs Les − (corail)",
                "Encart Verdict final surligné",
            ],
        },
    ]

    return [
        {**templates[i], "slide_number": i + 1}
        for i in range(slide_count)
    ]


def parse_neon_slide_plan(
    raw_text: str,
    slide_count: int,
    context: dict[str, Any],
) -> list[dict[str, Any]]:
    """Valide et normalise le JSON produit par Gemini 4 Neon (1 ou 2 slides strictes)."""
    try:
        parsed = _extract_json_object(raw_text)
        raw_slides = parsed.get("slides")
        if not isinstance(raw_slides, list) or not raw_slides:
            return _build_fallback_slides(context, slide_count)
    except (ValueError, json.JSONDecodeError):
        return _build_fallback_slides(context, slide_count)

    fallback = _build_fallback_slides(context, slide_count)
    normalized: list[dict[str, Any]] = []
    for idx in range(slide_count):
        src = raw_slides[idx] if idx < len(raw_slides) and isinstance(raw_slides[idx], dict) else fallback[idx]
        fb = fallback[idx]
        visual_els = src.get("visual_elements")
        if not isinstance(visual_els, list):
            visual_els = fb["visual_elements"]
        clean_els = [str(item).strip()[:180] for item in visual_els if str(item).strip()][:6]
        normalized.append(
            {
                "slide_number": idx + 1,
                "role": str(src.get("role") or fb["role"])[:40],
                "title": str(src.get("title") or fb["title"]).strip()[:140],
                "subtitle": str(src.get("subtitle") or fb["subtitle"]).strip()[:180],
                "brief_markdown": str(src.get("brief_markdown") or fb["brief_markdown"]).strip()[:MAX_BRIEF_CHARS],
                "visual_elements": clean_els or fb["visual_elements"],
            }
        )
    return normalized


def _build_neon_prompts(context: dict[str, Any], slide_count: int, style_preset: str) -> tuple[str, str]:
    preset = get_style_preset(style_preset)
    if slide_count == 1:
        layout_instruction = (
            "Produis EXACTEMENT 1 slide ultra-condensée (« poster 1 page ») regroupant :\n"
            "1) Identité (nom, ticker, secteur, cours, capitalisation, activité en 1 phrase)\n"
            "2) 1 MINI-TABLEAU synthétique (4–6 lignes : PER, EV/EBITDA, ROCE/ROE, Dette/EBITDA, Dividende, Valeur intrinsèque & Marge de sécurité)\n"
            "3) 1 COURBE / HISTOGRAMME 5 ANS prêt à tracer (CA et FCF ou Résultat net avec les 5 valeurs exactes année par année + tendance)\n"
            "4) Jauges visuelles des scores majeurs monClair (Uncle Stock /100, IH /9, Piotroski /9, Quality, Health)\n"
            "5) 3 points forts (Les +) vs 3 points de vigilance (Les −) + Perspectives & Verdict en 1–2 phrases."
        )
    elif slide_count == 2:
        layout_instruction = (
            "Produis EXACTEMENT 2 slides complémentaires, visuelles et compréhensibles d'un coup d'œil :\n"
            "- Slide 1 (role='fundamentals_evolution') : Identité (nom, ticker, secteur, cours, cap., activité en 1 phrase), "
            "COURBES & HISTOGRAMMES 5 ANS chiffrés prêts à tracer (1 courbe/barres CA & FCF ou Résultat net 5 ans avec valeurs exactes par année + flèche de tendance, "
            "et 1 courbe Marges ou ROCE 5 ans + perf boursière 1A/5A), "
            "et 1 MINI-TABLEAU synthétique « Fondamentaux & Valorisation » (5–6 lignes : PER, EV/EBITDA, ROCE/ROE, Dette nette/EBITDA, Dividende, Valeur Intrinsèque vs Cours & Marge de sécurité).\n"
            "- Slide 2 (role='scores_pros_cons_outlook') : 1 MINI-TABLEAU / GRILLE DE JAUGES « Scores monClair » "
            "(Uncle Stock /100, IH /9, Piotroski /9, Quality, Financial Health, Altman Z avec statut visuel), "
            "un tableau comparatif visuel Les + (3–4 forces/Moat) vs Les − (3–4 risques/vigilances), "
            "et un bloc Perspectives / Catalyseurs (avec jauge Cours vs Objectif analystes si dispo) + encart Verdict / À retenir."
        )
    elif slide_count == 3:
        layout_instruction = (
            "Produis EXACTEMENT 3 slides aérées, visuelles et compréhensibles d'un coup d'œil :\n"
            "- Slide 1 (role='identity_evolution') : Carte d'identité (nom, ticker, secteur, activité, cours, cap.) + COURBES & HISTOGRAMMES 5 ANS (CA, Résultat net/FCF, Marges/ROCE année par année + perf 1A/5A).\n"
            "- Slide 2 (role='valuation_scores') : MINI-TABLEAU Valorisation & Bilan (PER, EV/EBITDA, P/FCF, Dette/EBITDA, Dividende, Valeur intrinsèque vs Cours & MoS) + JAUGES Scores monClair (Uncle Stock /100, IH /9, Piotroski /9, Quality, Health, Altman Z).\n"
            "- Slide 3 (role='moat_outlook_verdict') : Moat & Avantages concurrentiels, tableau comparatif Les + vs Les −, Perspectives / Catalyseurs (objectif analystes) & Verdict final."
        )
    elif slide_count == 4:
        layout_instruction = (
            "Produis EXACTEMENT 4 slides aérées, visuelles et compréhensibles d'un coup d'œil :\n"
            "- Slide 1 (role='identity_performance') : Carte d'identité, modèle économique, géographie/secteur, parcours boursier & risque (perf 1A/3A/5A, volatilité, drawdown max).\n"
            "- Slide 2 (role='evolution_5y') : COURBES & HISTOGRAMMES 5 ANS chiffrés (CA, Résultat net, FCF, Marges op./nette, ROCE/ROE) avec tendances annotées.\n"
            "- Slide 3 (role='valuation_scores') : MINI-TABLEAU Valorisation Intrinsèque & Ratios (PER, EV/EBITDA, Dividende, Dette/EBITDA, Cours vs Valeur intrinsèque & MoS) + JAUGES Scores monClair (Uncle Stock, IH, Piotroski, Quality, Health, Altman Z).\n"
            "- Slide 4 (role='moat_outlook_verdict') : Moat, comparatif visuel Les + vs Les −, Perspectives / Catalyseurs récents & Verdict final."
        )
    else:
        layout_instruction = (
            "Produis EXACTEMENT 5 slides aérées, visuelles et compréhensibles d'un coup d'œil :\n"
            "- Slide 1 (role='identity_business') : Carte d'identité, activité, positionnement secteur, cours, capitalisation & profil boursier (perf 1A/3A/5A, volatilité, drawdown).\n"
            "- Slide 2 (role='growth_profitability_5y') : COURBES & HISTOGRAMMES 5 ANS (CA, Résultat net, FCF, Marge op., Marge nette, ROCE/ROE) prêts à tracer année par année.\n"
            "- Slide 3 (role='valuation_balance_dividends') : MINI-TABLEAU Valorisation & Bilan (PER, Forward PER, EV/EBITDA, P/FCF, Dette nette/EBITDA, Dividende) + jauge visuelle Cours vs Valeur Intrinsèque (Marge de sécurité).\n"
            "- Slide 4 (role='scores_quality_health') : TABLEAU & JAUGES des Scores monClair (Uncle Stock /100, IH /9, Piotroski /9, Quality, Financial Health, Value, Altman Z) avec lecture immédiate.\n"
            "- Slide 5 (role='moat_outlook_verdict') : Moat, tableau comparatif Les + vs Les −, Perspectives & Catalyseurs (consensus, actualités) + encart Verdict / À retenir."
        )

    system_prompt = (
        "Tu es un analyste financier senior et directeur éditorial d'infographies sketchnote en français.\n"
        "Ta mission : transformer un dossier boursier exact en un storyboard JSON ultra-clair, condensé et fun, "
        "prêt à être illustré en 16:9 par Google Nano Banana 3 avec des TABLEAUX et COURBES synthétiques lisibles d'un coup d'œil.\n"
        "RÈGLES STRICTES :\n"
        "- Réponds UNIQUEMENT en JSON valide de la forme : {\"slides\": [{\"slide_number\": 1, \"role\": \"...\", "
        "\"title\": \"...\", \"subtitle\": \"...\", \"brief_markdown\": \"...\", \"visual_elements\": [\"...\"]}]}.\n"
        "- ZÉRO HALLUCINATION : utilise EXCLUSIVEMENT les chiffres fournis dans le JSON source. Si une métrique est absente/null, omets-la ou indique « N/D ».\n"
        "- FORMAT VISUEL : dans `brief_markdown`, fournis des mini-tableaux Markdown compacts (max 3 colonnes, 4–6 lignes) et des séries chiffrées 5 ans explicites "
        "(ex. `Courbe CA (Md€) : 2020: 44,6 -> 2021: 64,2 -> 2022: 79,2 -> 2023: 86,2 -> 2024: 84,7`) afin que l'illustrateur trace des courbes fidèles aux vrais chiffres.\n"
        "- Langue : français naturel, concis, pédagogique, sans jargon inutile, chiffres formatés proprement (ex: 12,4 %, 18,5x, 42 Md€).\n"
        "- Chaque `brief_markdown` doit rester condensé (900 à 1 400 caractères max par slide) pour tenir lisiblement sur une slide 16:9.\n"
        f"- Direction visuelle cible : {preset['name']} — {preset['tagline']}\n"
        f"{layout_instruction}"
    )
    user_prompt = (
        "Voici les données exactes de l'action (JSON) :\n"
        f"{json.dumps(context, ensure_ascii=False, default=str)[:18000]}\n\n"
        f"Génère le JSON pour exactement {slide_count} slide(s)."
    )
    return system_prompt, user_prompt


async def synthesize_slides_with_neon(
    settings: Settings,
    context: dict[str, Any],
    *,
    slide_count: int,
    style_preset: str,
) -> tuple[list[dict[str, Any]], str]:
    """Appelle Gemini 4 Neon (avec replis propres) pour produire le plan condensé des 1–2 slides."""
    if settings.demo_mode:
        return _build_fallback_slides(context, slide_count), f"{PREFERRED_TEXT_MODEL} (demo)"

    system_prompt, user_prompt = _build_neon_prompts(context, slide_count, style_preset)
    last_error: str = "Aucun modèle texte disponible."

    from .ai_models_config import get_task_model

    configured_text_model = get_task_model("finance_slides", PREFERRED_TEXT_MODEL)
    model_candidates: list[str] = [configured_text_model]
    for m in TEXT_FALLBACK_MODELS:
        if m not in model_candidates:
            model_candidates.append(m)

    async with httpx.AsyncClient(timeout=httpx.Timeout(_SYNTHESIS_TIMEOUT_S, connect=10.0)) as client:
        for model_id in model_candidates:
            req_payload: dict[str, Any] = {
                "model": model_id,
                "messages": [
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": user_prompt},
                ],
                "temperature": 0.35,
                "max_tokens": 6144 if slide_count >= 3 else 4096,
            }
            try:
                response = await post_chat_completion(settings, req_payload, client=client)
                if response.status_code in (400, 404, 422, 429, 500, 502, 503, 504):
                    last_error = f"{model_id} HTTP {response.status_code}"
                    _logger.warning("Synthèse Finance Slides %s échouée (%s), essai suivant…", model_id, last_error)
                    continue
                providers._check_response(response, "Synthèse Fiche Slides Finance")
                payload = providers._json(response, "Synthèse Fiche Slides Finance")
                raw_content = str(((payload.get("choices") or [{}])[0].get("message") or {}).get("content") or "")
                slides = parse_neon_slide_plan(raw_content, slide_count, context)
                return slides, model_id
            except (ProviderError, httpx.HTTPError, KeyError, IndexError) as exc:
                last_error = str(exc)
                _logger.warning("Synthèse Finance Slides %s erreur : %s", model_id, exc)
                continue

    raise ProviderError(f"Impossible de synthétiser la fiche financière avec Gemini 4 Neon ({last_error}).")


def compile_nb3_slide_prompt(
    slide_spec: dict[str, Any],
    *,
    style_preset: str,
    company_name: str,
    symbol: str,
    slide_number: int,
    total_slides: int,
    instruction: str | None = None,
) -> str:
    """Compile un prompt précis, condensé et anti-coupure pour Google Nano Banana 3."""
    preset = get_style_preset(style_preset)
    title = str(slide_spec.get("title") or f"{company_name} ({symbol})").strip()
    subtitle = str(slide_spec.get("subtitle") or "").strip()
    brief = str(slide_spec.get("brief_markdown") or "").strip()
    visuals = slide_spec.get("visual_elements") or []
    visuals_lines = "\n".join(f"- {v}" for v in visuals[:6]) if visuals else "- Blocs structurés dessinés à la main"

    extra = ""
    clean_instr = (instruction or "").strip()[:MAX_INSTRUCTION_CHARS]
    if clean_instr:
        extra = f"\n\nCONSIGNE DE RETOUCHE UTILISATEUR (prioritaire) :\n{clean_instr}"

    return (
        f"Create a single 16:9 widescreen French financial infographic slide (page {slide_number}/{total_slides}) "
        f"for the stock {company_name} ({symbol}).\n\n"
        f"ART DIRECTION:\n{preset['art_direction']}\n\n"
        "COMPOSITION & LEGIBILITY RULES:\n"
        "- Keep a clean 8% safe breathing margin around all four edges; never clip text or badges.\n"
        "- Render ALL text in crisp, perfectly spelled French with proper accents (é, è, ê, à, ç, €, %, −, +).\n"
        "- Preserve EVERY number, percentage, ratio, and score EXACTLY as given below—never invent or alter figures.\n"
        "- Organize into 3 to 4 balanced hand-drawn visual zones with clear hierarchy, playful doodles, "
        "color-coded green (+) vs coral (−) highlights, and plenty of whitespace so it feels fun and effortless to read.\n\n"
        "SYNTHETIC CHARTS & TABLES (AT-A-GLANCE CLARITY):\n"
        "- Draw clean, hand-sketched SYNTHETIC CHARTS (line curves and mini bar charts) whenever multi-year figures are provided: "
        "proportionally accurate heights/slopes, clear year labels on the horizontal axis, bold data labels on start/peak/end points, "
        "and an instant color-coded trend arrow (green up / coral down).\n"
        "- Draw neat, compact SYNTHETIC TABLES (hand-ruled grids with pastel-highlighted header rows, aligned columns, short labels, "
        "bold figures, and colored status dots/checks) for key ratios, valuation comparison (Cours vs Valeur intrinsèque), and scores.\n"
        "- Use visual hand-drawn progress bars or mini-gauges for scores (e.g., /100, /9) so every metric is understood in 2 seconds.\n\n"
        f"SLIDE HEADER:\nTitle: {title}\nSubtitle: {subtitle}\nPage badge: {slide_number}/{total_slides}\n\n"
        f"VISUAL LAYOUT IDEAS:\n{visuals_lines}\n\n"
        f"EXACT CONTENT TO ILLUSTRATE:\n{brief}"
        f"{extra}"
    )


def _classify_retryable_error(message: str) -> str | None:
    low = (message or "").lower()
    if any(code in low for code in ("http 400", "http 401", "http 402", "http 403", "http 404", "http 422")):
        return None
    if any(tok in low for tok in ("http 429", "resource_exhausted", "quota", "limite de requêtes")):
        return "rate_limit"
    if any(tok in low for tok in ("http 500", "http 502", "http 503", "http 504", "timeout", "délai", "indisponible")):
        return "transient"
    return None


def build_demo_slide_png(
    slide_spec: dict[str, Any],
    *,
    style_preset: str,
    symbol: str,
    company_name: str,
    slide_number: int,
    total_slides: int,
) -> bytes:
    """Génère une slide 16:9 de démonstration (Pillow) utilisée uniquement en `DEMO_MODE`."""
    preset = get_style_preset(style_preset)
    colors = preset["colors"]
    w, h = 1600, 900
    img = Image.new("RGB", (w, h), colors["bg"])
    draw = ImageDraw.Draw(img)
    title_font = ImageFont.load_default()
    body_font = ImageFont.load_default()

    draw.rounded_rectangle([48, 48, w - 48, h - 48], radius=24, fill=colors["surface"], outline=colors["accent"], width=4)
    draw.text((88, 86), f"{slide_spec.get('title') or company_name} ({symbol})", fill=colors["ink"], font=title_font)
    draw.text((88, 120), str(slide_spec.get("subtitle") or preset["name"]), fill=colors["accent"], font=body_font)

    y = 175
    for raw_line in str(slide_spec.get("brief_markdown") or "").splitlines():
        for wrapped in textwrap.wrap(raw_line, width=105) or [""]:
            if y > h - 100:
                break
            draw.text((88, y), wrapped, fill=colors["ink"], font=body_font)
            y += 22
    draw.text((w - 180, h - 82), f"DEMO {slide_number}/{total_slides}", fill=colors["accent"], font=body_font)

    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


async def render_slide_image_nb3(
    settings: Settings,
    prompt: str,
    *,
    style_preset: str,
    demo_fallback_fn: Callable[[], bytes] | None = None,
) -> tuple[bytes, str, str]:
    """Rend une slide 16:9 `2K` via Nano Banana 3 (retry anti-429 + repli `gemini-3-pro-image`)."""
    if settings.demo_mode and demo_fallback_fn is not None:
        return demo_fallback_fn(), "image/png", f"{PREFERRED_IMAGE_MODEL} (demo)"

    preset = get_style_preset(style_preset)
    negative_prompt = (
        "blurry text, garbled letters, clipped edges, dark muddy background, "
        "generic corporate stock photos, 3D glossy clipart, watermark, illegible tiny text"
    )
    hex_colors = [preset["colors"]["bg"], preset["colors"]["ink"], preset["colors"]["accent"]]

    current_model = PREFERRED_IMAGE_MODEL
    used_fallback = False
    attempt = 0
    max_retries = len(_RATE_LIMIT_DELAYS)

    while True:
        try:
            content, mime = await asyncio.wait_for(
                providers.generate_image(
                    settings,
                    prompt,
                    aspect_ratio=SLIDE_ASPECT_RATIO,
                    negative_prompt=negative_prompt,
                    model=current_model,
                    image_size=SLIDE_IMAGE_SIZE,
                    thinking_level=SLIDE_THINKING_LEVEL,
                    hex_colors=hex_colors,
                ),
                timeout=_IMAGE_TIMEOUT_S,
            )
            return content, mime, current_model
        except asyncio.TimeoutError:
            exc_msg = f"Le rendu {current_model} a dépassé le délai de {int(_IMAGE_TIMEOUT_S)} s."
            retry_kind = "transient"
        except ProviderError as exc:
            exc_msg = str(exc)
            retry_kind = _classify_retryable_error(exc_msg)
            if retry_kind is None:
                if not used_fallback and current_model == PREFERRED_IMAGE_MODEL:
                    used_fallback = True
                    current_model = FALLBACK_IMAGE_MODEL
                    _logger.warning("Erreur %s sur Nano Banana 3 — repli vers %s", exc_msg, current_model)
                    continue
                raise

        if retry_kind == "rate_limit" and not used_fallback and current_model == PREFERRED_IMAGE_MODEL:
            used_fallback = True
            current_model = FALLBACK_IMAGE_MODEL
            _logger.info("Quota 429 sur %s — bascule vers %s", PREFERRED_IMAGE_MODEL, current_model)
            await asyncio.sleep(1.5 * max(0.0, float(_RETRY_BACKOFF_SCALE)))
            continue

        if attempt >= max_retries:
            raise ProviderError(exc_msg)

        schedule = _RATE_LIMIT_DELAYS if retry_kind == "rate_limit" else _TRANSIENT_DELAYS
        wait_s = schedule[min(attempt, len(schedule) - 1)] * max(0.0, float(_RETRY_BACKOFF_SCALE))
        attempt += 1
        _logger.info("Retry %s/%s (%s, %.1fs) rendu slide (%s)", attempt, max_retries, retry_kind, wait_s, current_model)
        await asyncio.sleep(wait_s)


def save_generated_slide_image(
    db: Session,
    *,
    user_id: str,
    upload_dir: Path,
    content: bytes,
    mime: str,
    prompt: str,
    model_used: str,
) -> GeneratedImage:
    """Enregistre l'image générée sur disque et en base `GeneratedImage` (quota `MAX_GENERATED_IMAGES`)."""
    count = int(db.scalar(select(func.count(GeneratedImage.id)).where(GeneratedImage.user_id == user_id)) or 0)
    if count >= MAX_GENERATED_IMAGES:
        raise ProviderError(
            f"Limite de {MAX_GENERATED_IMAGES} images sauvegardées atteinte ; supprimez d'anciennes images ou fiches."
        )

    ext = "jpg" if "jpeg" in mime else ("webp" if "webp" in mime else "png")
    storage_name = f"finance_slide_{uuid4().hex}.{ext}"
    upload_dir.mkdir(parents=True, exist_ok=True)
    file_path = upload_dir / storage_name
    file_path.write_bytes(content)

    try:
        record = GeneratedImage(
            user_id=user_id,
            prompt=prompt[:4000],
            aspect_ratio=SLIDE_ASPECT_RATIO,
            filename=storage_name,
            mime_type=mime,
            size=len(content),
            storage_name=storage_name,
        )
        db.add(record)
        db.commit()
        db.refresh(record)
        return record
    except Exception:
        file_path.unlink(missing_ok=True)
        db.rollback()
        raise


def build_slides_pdf_bytes(image_paths: list[Path], title: str) -> bytes:
    """Assemble 1 à 2 images de slides en un PDF 16:9 binaire via Pillow."""
    pages: list[Image.Image] = []
    for path in image_paths:
        if not path.is_file():
            continue
        with Image.open(path) as opened:
            rgb = opened.convert("RGB")
            pages.append(rgb.copy())

    if not pages:
        raise ValueError("Aucune image de slide prête pour l'export PDF.")

    buf = io.BytesIO()
    pages[0].save(
        buf,
        format="PDF",
        save_all=True,
        append_images=pages[1:],
        resolution=150.0,
        title=title[:140] or "Fiche Action monClair",
    )
    return buf.getvalue()
