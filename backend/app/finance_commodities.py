"""Référentiel, résolution d'alias, cotations et synchronisation EOD des Matières Premières (EODHD-first).

Combine :
1. Les cours Spot quotidiens et temps réel EODHD sur `.FOREX` (`XAUUSD.FOREX`, `XAUEUR.FOREX`,
   `XAGUSD.FOREX`, `XAGEUR.FOREX`, `XPTUSD.FOREX`, `XPDUSD.FOREX`, `XBRUSD.FOREX`).
2. Les trackers liquides OHLCV EODHD (`GLD.US`, `USO.US`, `UNG.US`, `CPER.US`, `WEAT.US`) pour les matières
   absentes de `.FOREX` (WTI, Gaz naturel, Cuivre, Blé), compatibles avec les indicateurs techniques 4 unités.
3. Un repli Yahoo Finance (`GC=F`, `SI=F`, `PL=F`, `PA=F`, `BZ=F`, `CL=F`, `NG=F`, `HG=F`, `ZW=F`) pour
   l'intraday `1J`/`1Sem` ou lorsque la clé EODHD est absente.
"""

from __future__ import annotations

import asyncio
import datetime
import logging
import unicodedata
from pathlib import Path
from typing import Any, Callable

import httpx

from .config import Settings
from .finance import (
    DEFAULT_USER_AGENT,
    _safe_float,
    _to_adjusted_ohlc_bar,
    fetch_eodhd_historical_eod,
    fetch_eodhd_realtime,
    fetch_yahoo_chart,
)
from .finance_warehouse import (
    _connect,
    get_instrument_eod_sync_info,
    get_snapshot,
    get_stored_eod_bars,
    is_eod_fresh_today,
    save_snapshot,
    upsert_eod_bars,
    upsert_instrument,
    warehouse_db_path,
)
from .finance_watchlist import compute_period_returns

_logger = logging.getLogger("uvicorn.error")
_COMMODITY_QUOTE_TTL_SEC = 15 * 60.0
_COMMODITY_EOD_LIMIT = 2600

COMMODITY_DEFINITIONS: tuple[dict[str, Any], ...] = (
    {
        "code": "GOLD_USD",
        "name": "Or Spot (USD)",
        "short_name": "Or ($)",
        "eod_ticker": "XAUUSD.FOREX",
        "yahoo_symbol": "GC=F",
        "exchange": "FOREX",
        "currency": "USD",
        "unit": "$/oz",
        "category": "precious_metals",
        "kind": "spot",
        "description": "Once d'or au comptant face au dollar américain (EODHD FOREX)",
        "aliases": ("or", "gold", "or spot", "or usd", "once d'or", "once or", "xau", "xauusd", "xauusd.forex", "gc=f"),
    },
    {
        "code": "GOLD_EUR",
        "name": "Or Spot (EUR)",
        "short_name": "Or (€)",
        "eod_ticker": "XAUEUR.FOREX",
        "yahoo_symbol": "XAUEUR=X",
        "exchange": "FOREX",
        "currency": "EUR",
        "unit": "€/oz",
        "category": "precious_metals",
        "kind": "spot",
        "description": "Once d'or au comptant exprimée en euros (EODHD FOREX)",
        "aliases": ("or eur", "or euro", "or euros", "or en euro", "or en euros", "gold eur", "xaueur", "xaueur.forex"),
    },
    {
        "code": "SILVER_USD",
        "name": "Argent Spot (USD)",
        "short_name": "Argent ($)",
        "eod_ticker": "XAGUSD.FOREX",
        "yahoo_symbol": "SI=F",
        "exchange": "FOREX",
        "currency": "USD",
        "unit": "$/oz",
        "category": "precious_metals",
        "kind": "spot",
        "description": "Once d'argent au comptant face au dollar américain (EODHD FOREX)",
        "aliases": ("argent", "silver", "argent spot", "argent usd", "once d'argent", "xag", "xagusd", "xagusd.forex", "si=f"),
    },
    {
        "code": "SILVER_EUR",
        "name": "Argent Spot (EUR)",
        "short_name": "Argent (€)",
        "eod_ticker": "XAGEUR.FOREX",
        "yahoo_symbol": "XAGEUR=X",
        "exchange": "FOREX",
        "currency": "EUR",
        "unit": "€/oz",
        "category": "precious_metals",
        "kind": "spot",
        "description": "Once d'argent au comptant exprimée en euros (EODHD FOREX)",
        "aliases": ("argent eur", "argent euro", "argent euros", "argent en euro", "silver eur", "xageur", "xageur.forex"),
    },
    {
        "code": "PLATINUM",
        "name": "Platine Spot",
        "short_name": "Platine",
        "eod_ticker": "XPTUSD.FOREX",
        "yahoo_symbol": "PL=F",
        "exchange": "FOREX",
        "currency": "USD",
        "unit": "$/oz",
        "category": "precious_metals",
        "kind": "spot",
        "description": "Once de platine au comptant en dollars (EODHD FOREX)",
        "aliases": ("platine", "platinum", "platine spot", "xpt", "xptusd", "xptusd.forex", "pl=f"),
    },
    {
        "code": "PALLADIUM",
        "name": "Palladium Spot",
        "short_name": "Palladium",
        "eod_ticker": "XPDUSD.FOREX",
        "yahoo_symbol": "PA=F",
        "exchange": "FOREX",
        "currency": "USD",
        "unit": "$/oz",
        "category": "precious_metals",
        "kind": "spot",
        "description": "Once de palladium au comptant en dollars (EODHD FOREX)",
        "aliases": ("palladium", "palladium spot", "xpd", "xpdusd", "xpdusd.forex", "pa=f"),
    },
    {
        "code": "GOLD_GLD",
        "name": "SPDR Gold Shares (ETF Or)",
        "short_name": "ETF Or (GLD)",
        "eod_ticker": "GLD.US",
        "yahoo_symbol": "GLD",
        "exchange": "US",
        "currency": "USD",
        "unit": "ETF USD",
        "category": "precious_metals",
        "kind": "etf_proxy",
        "description": "Plus grand ETF mondial adossé à l'or physique avec volumes OHLCV complets",
        "aliases": ("etf or", "spdr gold", "gld.us"),
    },
    {
        "code": "BRENT",
        "name": "Pétrole Brent Spot",
        "short_name": "Brent ($)",
        "eod_ticker": "XBRUSD.FOREX",
        "yahoo_symbol": "BZ=F",
        "exchange": "FOREX",
        "currency": "USD",
        "unit": "$/bbl",
        "category": "energy",
        "kind": "spot",
        "description": "Baril de pétrole brut Brent de la mer du Nord au comptant (EODHD FOREX)",
        "aliases": ("brent", "petrole brent", "baril brent", "crude brent", "xbr", "xbrusd", "xbrusd.forex", "bz=f"),
    },
    {
        "code": "WTI_USO",
        "name": "Pétrole WTI (Tracker USO)",
        "short_name": "WTI (USO)",
        "eod_ticker": "USO.US",
        "yahoo_symbol": "CL=F",
        "exchange": "US",
        "currency": "USD",
        "unit": "ETF USD",
        "category": "energy",
        "kind": "etf_proxy",
        "description": "Référence liquide du pétrole brut américain WTI (United States Oil Fund)",
        "aliases": ("wti", "petrole", "petrole wti", "brut wti", "crude oil", "oil wti", "cl=f", "uso.us"),
    },
    {
        "code": "NATGAS_UNG",
        "name": "Gaz Naturel (Tracker UNG)",
        "short_name": "Gaz Nat. (UNG)",
        "eod_ticker": "UNG.US",
        "yahoo_symbol": "NG=F",
        "exchange": "US",
        "currency": "USD",
        "unit": "ETF USD",
        "category": "energy",
        "kind": "etf_proxy",
        "description": "Tracker liquide du gaz naturel Henry Hub (United States Natural Gas Fund)",
        "aliases": ("gaz naturel", "natural gas", "henry hub", "ng=f", "ung.us"),
    },
    {
        "code": "COPPER_CPER",
        "name": "Cuivre (Tracker CPER)",
        "short_name": "Cuivre (CPER)",
        "eod_ticker": "CPER.US",
        "yahoo_symbol": "HG=F",
        "exchange": "US",
        "currency": "USD",
        "unit": "ETF USD",
        "category": "industrial_agri",
        "kind": "etf_proxy",
        "description": "Indice des contrats cuivre COMEX via United States Copper Index Fund",
        "aliases": ("cuivre", "copper", "hg=f", "cper.us"),
    },
    {
        "code": "WHEAT_WEAT",
        "name": "Blé (Tracker WEAT)",
        "short_name": "Blé (WEAT)",
        "eod_ticker": "WEAT.US",
        "yahoo_symbol": "ZW=F",
        "exchange": "US",
        "currency": "USD",
        "unit": "ETF USD",
        "category": "industrial_agri",
        "kind": "etf_proxy",
        "description": "Contrats à terme sur le blé CBOT via Teucrium Wheat Fund",
        "aliases": ("ble", "wheat", "zw=f", "weat.us"),
    },
)


def _fold_key(raw: str) -> str:
    norm = unicodedata.normalize("NFKD", (raw or "").strip().strip("$"))
    folded = "".join(ch for ch in norm if not unicodedata.combining(ch)).lower()
    return " ".join(folded.replace("’", "'").split())


_ALIAS_MAP: dict[str, dict[str, Any]] = {}
for _defn in COMMODITY_DEFINITIONS:
    _ALIAS_MAP[_fold_key(_defn["code"])] = _defn
    _ALIAS_MAP[_fold_key(_defn["eod_ticker"])] = _defn
    for _al in _defn["aliases"]:
        _ALIAS_MAP[_fold_key(_al)] = _defn


def infer_forex_quote_currency(code_part: str, fallback: str = "USD") -> str:
    """Extrait la devise de cotation d'une paire `.FOREX` (ex. `XAUUSD` -> `USD`, `XAUEUR` -> `EUR`)."""
    clean = (code_part or "").strip().upper()
    if len(clean) == 6 and clean.isalpha():
        return clean[3:6]
    return fallback


def resolve_commodity_alias(query: str | None) -> dict[str, Any] | None:
    """Résout une saisie exacte (`or`, `gold`, `argent`, `brent`, `wti`, `XAUUSD.FOREX`, `GC=F`…) vers sa définition."""
    key = _fold_key(query or "")
    if not key:
        return None
    for prefix in ("cours de l'", "cours du ", "cours de ", "prix de l'", "prix du ", "prix de "):
        if key.startswith(prefix):
            key = key[len(prefix) :].strip()
    return _ALIAS_MAP.get(key)


def build_commodity_eod_item(defn: dict[str, Any]) -> dict[str, Any]:
    """Construit un descripteur `eod_item` compatible avec `finance.py` pour une matière première."""
    eod_ticker = str(defn["eod_ticker"]).upper()
    code_p, _, exch_p = eod_ticker.partition(".")
    return {
        "Code": code_p,
        "Exchange": exch_p or str(defn["exchange"]),
        "Name": str(defn["name"]),
        "ticker": eod_ticker,
        "Type": "Currency" if exch_p == "FOREX" else "ETF",
        "Country": "International" if exch_p == "FOREX" else "USA",
        "Currency": str(defn["currency"]),
    }


def search_commodities_catalog(query: str, cached_syms: set[str] | None = None) -> list[dict[str, Any]]:
    """Retourne les matières premières correspondant à la requête d'autocomplétion."""
    needle = _fold_key(query)
    if not needle:
        return []
    cached = cached_syms or set()
    exact_hit = resolve_commodity_alias(query)
    matches: list[tuple[int, dict[str, Any]]] = []
    for defn in COMMODITY_DEFINITIONS:
        eod_ticker = str(defn["eod_ticker"]).upper()
        aliases_blob = " ".join(defn["aliases"])
        haystack = _fold_key(f"{defn['name']} {defn['short_name']} {eod_ticker} {defn['yahoo_symbol']} {aliases_blob}")
        if exact_hit and exact_hit["code"] == defn["code"]:
            rank = 0
        elif any(_fold_key(a).startswith(needle) for a in defn["aliases"]) or _fold_key(defn["name"]).startswith(needle):
            rank = 1
        elif len(needle) >= 2 and needle in haystack:
            rank = 2
        else:
            continue
        matches.append(
            (
                rank,
                {
                    "symbol": eod_ticker.split(".", 1)[0],
                    "eod_ticker": eod_ticker,
                    "yahoo_symbol": str(defn["yahoo_symbol"]),
                    "name": f"{defn['name']} · {defn['unit']}",
                    "exchange": str(defn["exchange"]),
                    "sector": "Matières premières",
                    "index_code": "MATIERES",
                    "cached": eod_ticker in cached,
                },
            )
        )
    matches.sort(key=lambda pair: pair[0])
    return [m for _, m in matches]


def get_commodities_sync_summary(db_path: Path) -> dict[str, int]:
    """Compte combien des 12 matières premières disposent déjà d'un historique EOD local."""
    total = len(COMMODITY_DEFINITIONS)
    if not db_path.exists():
        return {"total": total, "loaded_count": 0}
    tickers = [str(d["eod_ticker"]).strip().upper() for d in COMMODITY_DEFINITIONS]
    loaded = 0
    with _connect(db_path) as conn:
        for tkr in tickers:
            hit = conn.execute(
                "SELECT 1 FROM finance_eod_bars WHERE symbol = ? LIMIT 1",
                (tkr,),
            ).fetchone()
            if hit is not None:
                loaded += 1
    return {"total": total, "loaded_count": loaded}


async def _fetch_single_commodity_quote(
    settings: Settings,
    defn: dict[str, Any],
    eod_key: str,
    client: httpx.AsyncClient,
    sem: asyncio.Semaphore,
    *,
    refresh: bool = False,
) -> dict[str, Any]:
    db_path = warehouse_db_path(settings)
    eod_ticker = str(defn["eod_ticker"]).upper()

    if not refresh:
        snap = get_snapshot(db_path, eod_ticker, "commodity_quote", max_age_seconds=_COMMODITY_QUOTE_TTL_SEC)
        if snap and isinstance(snap.get("normalized"), dict):
            return snap["normalized"]
        bars = get_stored_eod_bars(db_path, eod_ticker, limit=2)
        sync_info = get_instrument_eod_sync_info(db_path, eod_ticker)
        if bars and is_eod_fresh_today(sync_info, min_bars_needed=1, prefer_source="eodhd" if eod_key else None):
            latest = bars[0]
            prev = bars[1] if len(bars) >= 2 else None
            last_p = _safe_float(latest.get("close"))
            prev_p = _safe_float(prev.get("close")) if prev else None
            chg_pct = round(((last_p - prev_p) / prev_p) * 100.0, 2) if (last_p and prev_p and prev_p > 0) else None
            return {
                "last_price": last_p,
                "change_pct": chg_pct,
                "as_of": str(latest.get("date") or ""),
                "source": "warehouse",
            }

    last_price: float | None = None
    change_pct: float | None = None
    as_of: str | None = None
    source = "none"

    async with sem:
        if eod_key and not settings.demo_mode:
            rt = await fetch_eodhd_realtime(client, eod_ticker, eod_key)
            if rt:
                last_price = _safe_float(rt.get("close")) or _safe_float(rt.get("previousClose"))
                change_pct = _safe_float(rt.get("change_p"))
                prev_c = _safe_float(rt.get("previousClose"))
                if change_pct is None and last_price is not None and prev_c and prev_c > 0:
                    change_pct = round(((last_price - prev_c) / prev_c) * 100.0, 2)
                ts_val = rt.get("timestamp")
                if isinstance(ts_val, (int, float)) and ts_val > 0:
                    as_of = datetime.datetime.fromtimestamp(ts_val, datetime.timezone.utc).date().isoformat()
                source = "eodhd"
            if last_price is None:
                eod_rows = await fetch_eodhd_historical_eod(client, eod_ticker, eod_key, limit=2)
                if eod_rows:
                    last_price = _safe_float(eod_rows[0].get("close"))
                    prev_c = _safe_float(eod_rows[1].get("close")) if len(eod_rows) >= 2 else None
                    if last_price is not None and prev_c and prev_c > 0:
                        change_pct = round(((last_price - prev_c) / prev_c) * 100.0, 2)
                    as_of = str(eod_rows[0].get("date") or "")[:10] or None
                    source = "eodhd"

        if last_price is None and not settings.demo_mode:
            try:
                chart = await fetch_yahoo_chart(client, str(defn["yahoo_symbol"]), range_period="5d", interval="1d")
                closes = [c for c in (((chart or {}).get("indicators", {}).get("quote") or [{}])[0].get("close") or []) if c is not None]
                if closes:
                    last_price = round(float(closes[-1]), 4)
                    if len(closes) >= 2 and closes[-2] and float(closes[-2]) > 0:
                        change_pct = round(((last_price - float(closes[-2])) / float(closes[-2])) * 100.0, 2)
                    source = "yahoo_finance"
            except Exception as exc:
                _logger.debug("Repli Yahoo matière première ignoré (%s): %s", defn["code"], exc)

    normalized = {
        "last_price": round(last_price, 4) if last_price is not None else None,
        "change_pct": round(change_pct, 2) if change_pct is not None else None,
        "as_of": as_of,
        "source": source,
    }
    if last_price is not None:
        save_snapshot(db_path, eod_ticker, source, "commodity_quote", None, normalized, currency=str(defn["currency"]))
    return normalized


async def list_commodities(
    settings: Settings,
    *,
    include_quotes: bool = True,
    refresh: bool = False,
) -> dict[str, Any]:
    """Retourne les 12 matières premières pré-configurées avec leurs cotations et leur état en entrepôt."""
    db_path = warehouse_db_path(settings)
    from .offline_mode import is_offline_mode

    offline = is_offline_mode(settings)
    if offline:
        refresh = False
    eod_key = (
        settings.eod_historical_data_key.get_secret_value()
        if (settings.enabled(settings.eod_historical_data_key) and not offline)
        else ""
    )

    quotes_by_code: dict[str, dict[str, Any]] = {}
    if include_quotes and not offline:
        sem = asyncio.Semaphore(6)
        async with httpx.AsyncClient(
            headers={"User-Agent": DEFAULT_USER_AGENT},
            follow_redirects=True,
            timeout=httpx.Timeout(10.0, connect=2.5),
        ) as client:
            results = await asyncio.gather(
                *[
                    _fetch_single_commodity_quote(settings, d, eod_key, client, sem, refresh=refresh)
                    for d in COMMODITY_DEFINITIONS
                ]
            )
            for defn, q in zip(COMMODITY_DEFINITIONS, results):
                quotes_by_code[defn["code"]] = q

    if include_quotes and not settings.demo_mode and not offline:
        # Hydrate sur 1 an les matières premières qui n'ont pas encore d'historique local
        from .finance_indices import _yahoo_chart_to_eod_bars

        missing_defs = [
            d
            for d in COMMODITY_DEFINITIONS
            if refresh or len(get_stored_eod_bars(db_path, str(d["eod_ticker"]).upper(), limit=200)) < 180
        ]
        if missing_defs:
            from_date = (datetime.date.today() - datetime.timedelta(days=400)).isoformat()
            sem_h = asyncio.Semaphore(6)

            async def _hydrate_com(defn: dict[str, Any], client: httpx.AsyncClient) -> None:
                eod_t = str(defn["eod_ticker"]).upper()
                y_sym = str(defn["yahoo_symbol"])
                fetched: list[dict[str, Any]] = []
                src = "EODHD"
                async with sem_h:
                    try:
                        if eod_key:
                            rows = await fetch_eodhd_historical_eod(
                                client, eod_t, eod_key, limit=300, from_date=from_date
                            )
                            if rows:
                                fetched = list(reversed(rows))
                                src = "EODHD"
                        if len(fetched) < 30 and y_sym:
                            chart = await fetch_yahoo_chart(client, y_sym, range_period="1y", interval="1d")
                            y_bars = _yahoo_chart_to_eod_bars(chart)
                            if len(y_bars) > len(fetched):
                                fetched = y_bars
                                src = "Yahoo Finance"
                    except Exception as exc:
                        _logger.warning("Commodity 1Y hydration failed (%s): %s", eod_t, exc)
                if fetched:
                    try:
                        upsert_eod_bars(db_path, eod_t, fetched, src, requested_limit=300)
                    except Exception as exc:
                        _logger.warning("Commodity EOD upsert failed (%s): %s", eod_t, exc)

            async with httpx.AsyncClient(
                headers={"User-Agent": DEFAULT_USER_AGENT},
                follow_redirects=True,
                timeout=httpx.Timeout(12.0, connect=2.5),
            ) as h_client:
                await asyncio.gather(*[_hydrate_com(d, h_client) for d in missing_defs])

    stored_set: set[str] = set()
    if db_path.exists():
        with _connect(db_path) as conn:
            rows = conn.execute(
                "SELECT DISTINCT UPPER(symbol) AS sym FROM finance_eod_bars WHERE symbol LIKE '%.FOREX' OR symbol LIKE '%.US'"
            ).fetchall()
            stored_set = {str(r["sym"]) for r in rows if r["sym"]}

    items: list[dict[str, Any]] = []
    for defn in COMMODITY_DEFINITIONS:
        code = defn["code"]
        eod_ticker = str(defn["eod_ticker"]).upper()
        q = quotes_by_code.get(code) or {}
        if q.get("last_price") is None:
            snap = get_snapshot(
                db_path,
                eod_ticker,
                "commodity_quote",
                max_age_seconds=None if (offline or include_quotes) else _COMMODITY_QUOTE_TTL_SEC,
            ) or get_snapshot(db_path, eod_ticker, "commodity_quote", max_age_seconds=None)
            if snap and isinstance(snap.get("normalized"), dict):
                q = snap["normalized"]

        bars = get_stored_eod_bars(db_path, eod_ticker, limit=275) if db_path.exists() else []
        period_returns = compute_period_returns(
            bars,
            current_price=_safe_float(q.get("last_price")),
            rt_change_pct=_safe_float(q.get("change_pct")),
        )
        sparkline: list[float] = []
        for bar in bars[-63:]:
            c_val = _safe_float(bar.get("adjusted_close") or bar.get("close"))
            if c_val is not None and c_val > 0:
                sparkline.append(round(c_val, 4))

        resolved_price = q.get("last_price") if q.get("last_price") is not None else period_returns.get("price")
        resolved_1d = q.get("change_pct") if q.get("change_pct") is not None else period_returns.get("change_1d_pct")

        items.append(
            {
                "code": code,
                "name": defn["name"],
                "short_name": defn["short_name"],
                "eod_ticker": eod_ticker,
                "yahoo_symbol": defn["yahoo_symbol"],
                "exchange": defn["exchange"],
                "currency": defn["currency"],
                "unit": defn["unit"],
                "category": defn["category"],
                "kind": defn["kind"],
                "description": defn["description"],
                "cached": eod_ticker in stored_set or bool(bars),
                "last_price": resolved_price,
                "change_pct": resolved_1d,
                "perf_1d": resolved_1d,
                "perf_1w": period_returns.get("change_1w_pct"),
                "perf_1m": period_returns.get("change_1m_pct"),
                "perf_6m": period_returns.get("change_6m_pct"),
                "perf_1y": period_returns.get("change_1y_pct"),
                "sparkline": sparkline,
                "as_of": q.get("as_of") or (str(bars[-1].get("date") or "") if bars else None),
                "source": q.get("source") or "none",
            }
        )
    return {
        "items": items,
        "summary": get_commodities_sync_summary(db_path),
    }


async def sync_commodities_eod(
    settings: Settings,
    *,
    refresh: bool = False,
    on_progress: Callable[[int, int, str], None] | None = None,
) -> dict[str, Any]:
    """Synchronise les historiques EOD des 12 matières premières dans `finance_warehouse.db` (max 12 calls EODHD)."""
    from .finance_screener import rebuild_screener_snapshots_from_warehouse

    db_path = warehouse_db_path(settings)
    eod_key = (
        settings.eod_historical_data_key.get_secret_value()
        if settings.enabled(settings.eod_historical_data_key)
        else ""
    )
    if settings.demo_mode or not eod_key:
        return {
            "targeted": len(COMMODITY_DEFINITIONS),
            "loaded": 0,
            "cached": 0,
            "errors": 0,
            "calls": 0,
            "message": "Mode démo ou clé EODHD absente.",
        }

    loaded = 0
    cached = 0
    errors = 0
    calls = 0
    etf_updated: list[str] = []
    total = len(COMMODITY_DEFINITIONS)

    async with httpx.AsyncClient(
        headers={"User-Agent": DEFAULT_USER_AGENT},
        follow_redirects=True,
        timeout=httpx.Timeout(15.0, connect=2.5),
    ) as client:
        from .offline_mode import is_offline_mode

        for idx, defn in enumerate(COMMODITY_DEFINITIONS, start=1):
            if is_offline_mode(settings):
                break
            eod_ticker = str(defn["eod_ticker"]).upper()
            if on_progress is not None:
                on_progress(idx - 1, total, defn["short_name"])

            sync_info = get_instrument_eod_sync_info(db_path, eod_ticker)
            if not refresh and is_eod_fresh_today(sync_info, min_bars_needed=20, prefer_source="eodhd"):
                cached += 1
                continue

            calls += 1
            raw_bars = await fetch_eodhd_historical_eod(client, eod_ticker, eod_key, limit=_COMMODITY_EOD_LIMIT)
            parsed_bars: list[dict[str, Any]] = []
            for b in reversed(raw_bars or []):
                d_str = str(b.get("date") or "")[:10]
                adj_bar = _to_adjusted_ohlc_bar(
                    d_str,
                    b.get("open"),
                    b.get("high"),
                    b.get("low"),
                    b.get("close"),
                    b.get("adjusted_close"),
                    b.get("volume"),
                )
                if adj_bar:
                    parsed_bars.append(adj_bar)

            if parsed_bars:
                upsert_instrument(
                    db_path,
                    {
                        "symbol": eod_ticker,
                        "eod_ticker": eod_ticker,
                        "yahoo_symbol": str(defn["yahoo_symbol"]),
                        "short_name": str(defn["short_name"]),
                        "long_name": str(defn["name"]),
                        "exchange": str(defn["exchange"]),
                        "currency": str(defn["currency"]),
                        "sector": "Matières premières",
                    },
                )
                upsert_eod_bars(db_path, eod_ticker, parsed_bars, "eodhd", requested_limit=len(parsed_bars))
                last_b = parsed_bars[-1]
                prev_b = parsed_bars[-2] if len(parsed_bars) >= 2 else None
                lp = _safe_float(last_b.get("close"))
                pp = _safe_float(prev_b.get("close")) if prev_b else None
                chg = round(((lp - pp) / pp) * 100.0, 2) if (lp and pp and pp > 0) else None
                save_snapshot(
                    db_path,
                    eod_ticker,
                    "eodhd",
                    "commodity_quote",
                    None,
                    {"last_price": lp, "change_pct": chg, "as_of": last_b.get("date"), "source": "eodhd"},
                    currency=str(defn["currency"]),
                )
                if defn["kind"] == "etf_proxy":
                    etf_updated.append(eod_ticker)
                loaded += 1
            else:
                errors += 1

    if etf_updated:
        from .finance_worker import run_in_finance_worker

        await run_in_finance_worker(rebuild_screener_snapshots_from_warehouse, db_path, etf_updated)
    if on_progress is not None:
        on_progress(total, total, "Terminé")

    msg = f"Matières premières : {loaded} historique(s) EOD chargé(s), {cached} déjà à jour ({calls} call(s) EODHD)."
    return {
        "targeted": total,
        "loaded": loaded,
        "cached": cached,
        "errors": errors,
        "calls": calls,
        "message": msg,
    }
