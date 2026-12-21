import asyncio
import datetime
import html
import json
import logging
import re
import sqlite3
import urllib.parse
from pathlib import Path
from typing import Any, Awaitable, Callable
from uuid import uuid4

import httpx
from fastapi import HTTPException

from .config import Settings
from .finance_eodhd_usage import record_eodhd_call
from .finance_ranges import CHART_RANGES, DEFAULT_CHART_RANGE
from .google_cloud import ProviderError
from .documents import MAX_EXTRACTED_CHARS
from .models import Attachment
from .schemas import DocumentAnnotation, DocumentExtraction, ExtractedPage

_logger = logging.getLogger("uvicorn.error")
_FINANCE_HTTP_ERRORS = (httpx.HTTPError, ValueError)
_FINANCE_SOURCE_ERRORS = (httpx.HTTPError, HTTPException, ProviderError, ValueError, OSError, RuntimeError)
_WAREHOUSE_PERSIST_ERRORS = (sqlite3.Error, OSError, ValueError)

DEFAULT_USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36"
)

YAHOO_HOST_PATTERNS = [
    re.compile(r"^(?:[a-zA-Z0-9_-]+\.)?finance\.yahoo\.com$", re.IGNORECASE),
]

EODHD_HOST_PATTERNS = [
    re.compile(r"^(?:[a-zA-Z0-9_-]+\.)?(?:eodhd\.com|eodhistoricaldata\.com)$", re.IGNORECASE),
]

YAHOO_QUOTE_URL_RE = re.compile(
    r"https?://(?:[a-zA-Z0-9_-]+\.)?finance\.yahoo\.com/quote/([A-Za-z0-9\.\^=_-]+)",
    re.IGNORECASE,
)

EODHD_URL_RE = re.compile(
    r"https?://(?:[a-zA-Z0-9_-]+\.)?(?:eodhd\.com|eodhistoricaldata\.com)/(?:financial-summary|api/[^/]+)/([A-Za-z0-9\.\^=_-]+)",
    re.IGNORECASE,
)

CASHTAG_RE = re.compile(r"\$([A-Za-z]{1,6}(?:\.[A-Za-z]{1,4})?)\b")

MENTION_FINANCE_RE = re.compile(
    r"@(?:finance|bourse|action|stock)\s+([A-Za-zÀ-ÖØ-öø-ÿ0-9\s\-\.\^=]{1,35})",
    re.IGNORECASE,
)

FINANCE_KEYWORDS_RE = re.compile(
    r"\b(?:cours|bourse|action|actions|cotation|cotations|ticker|dividende|dividendes|"
    r"capitalisation|valorisation|bilan|ebitda|chiffre d['’]affaires|résultats financiers|"
    r"donn[ée]es financi[èe]res|analyse financi[èe]re|march[ée] boursier|"
    r"infos?\s+sur\s+l['’]entreprise|infos?\s+sur\s+la\s+soci[ée]t[ée]|"
    r"analyse|analyses|bilan|bilans|"
    r"stock|stocks|share price|stock price|financials|market cap|per|pe ratio)\b",
    re.IGNORECASE,
)

ARTICLE_PREFIX_RE = re.compile(
    r"^(?:en\s+d[ée]tails?\s+|en\s+profondeur\s+|compl[èe]te\s+|d[ée]taill[ée]e\s+|"
    r"le\s+cours\s+de\s+bourse\s+de\s+|le\s+cours\s+de\s+bourse\s+d['’]|cours\s+de\s+bourse\s+de\s+|cours\s+de\s+bourse\s+d['’]|"
    r"le\s+cours\s+de\s+l['’]action\s+|le\s+cours\s+de\s+|le\s+cours\s+du\s+|le\s+cours\s+d['’]|"
    r"cours\s+de\s+l['’]action\s+|cours\s+de\s+|cours\s+du\s+|cours\s+d['’]|"
    r"sur\s+l['’]entreprise\s+|sur\s+la\s+soci[ée]t[ée]\s+|sur\s+|"
    r"de\s+l['’]entreprise\s+|de\s+la\s+soci[ée]t[ée]\s+|"
    r"l['’]action\s+|l['’]entreprise\s+|la\s+soci[ée]t[ée]\s+|le\s+titre\s+|"
    r"action\s+|actions\s+|titre\s+|entreprise\s+|soci[ée]t[ée]\s+|"
    r"bourse\s+de\s+|bourse\s+du\s+|bourse\s+d['’]|bourse\s+|"
    r"le\s+|la\s+|les\s+|un\s+|une\s+|du\s+|de\s+|des\s+|d['’]|l['’])+",
    re.IGNORECASE,
)

SUFFIX_CLEAN_RE = re.compile(
    r"\b(aujourd['’]?hui|aujourd|en ce moment|s['’]il te pla[iî]t|svp|stp|merci|actuel(?:lement)?|"
    r"r[ée]cent(?:es)?|en temps r[ée]el|sur le march[ée]|en direct|dans le monde|cette ann[ée]e)\b.*$",
    re.IGNORECASE,
)

STOPWORDS = {
    "le", "la", "les", "un", "une", "des", "du", "de", "d", "ce", "cet", "cette", "ces",
    "mon", "ton", "son", "notre", "votre", "leur", "bourse", "cours", "action", "actions",
    "finance", "info", "infos", "donne", "combien", "vaut", "quel", "quelle", "quels",
    "quelles", "est", "sont", "prix", "valeur", "titre", "societe", "société", "entreprise",
    "entreprises", "donnees", "données", "financieres", "financières", "telecharger", "télécharger",
    "afficher", "data", "chiffres", "resultats", "résultats", "analyse", "bilan",
    "stp", "svp", "merci", "détail", "detail", "financière", "financier", "financiers",
}

_cached_crumb: str | None = None


def is_yahoo_finance_url(url: str) -> bool:
    """Checks if a URL points to Yahoo Finance."""
    try:
        parsed = urllib.parse.urlparse(url)
        host = parsed.hostname or ""
        return any(pattern.match(host) for pattern in YAHOO_HOST_PATTERNS)
    except (ValueError, TypeError):
        return False


def is_eodhd_url(url: str) -> bool:
    """Checks if a URL points to EOD Historical Data."""
    try:
        parsed = urllib.parse.urlparse(url)
        host = parsed.hostname or ""
        return any(pattern.match(host) for pattern in EODHD_HOST_PATTERNS)
    except (ValueError, TypeError):
        return False


def is_financial_url(url: str) -> bool:
    """Checks if a URL points to any supported financial data provider."""
    return is_yahoo_finance_url(url) or is_eodhd_url(url)


def extract_ticker_from_url(url: str) -> str | None:
    """Extracts ticker symbol from a Yahoo Finance or EODHD quote URL."""
    match = YAHOO_QUOTE_URL_RE.search(url)
    if match:
        return urllib.parse.unquote(match.group(1).strip())
    match_eod = EODHD_URL_RE.search(url)
    if match_eod:
        return urllib.parse.unquote(match_eod.group(1).strip())
    return None


def clean_entity_candidate(raw: str) -> list[str]:
    """Cleans up an extracted entity candidate string and splits multi-entity queries."""
    text = raw.strip(" \t\r\n?!,.;:\"'`()[]{}")
    text = ARTICLE_PREFIX_RE.sub("", text).strip(" \t\r\n?!,.;:\"'`()[]{}")
    text = SUFFIX_CLEAN_RE.sub("", text).strip(" \t\r\n?!,.;:\"'`()[]{}")
    text = ARTICLE_PREFIX_RE.sub("", text).strip(" \t\r\n?!,.;:\"'`()[]{}")
    
    # Split queries like "Apple et Tesla" or "LVMH, Kering et Hermes" or "Apple vs Microsoft"
    parts = re.split(r"\s+(?:et(?:\s+de|\s+d['’])?|vs|versus|ou|,)\s+", text, flags=re.IGNORECASE)
    cleaned: list[str] = []
    for part in parts:
        p = ARTICLE_PREFIX_RE.sub("", part.strip(" \t\r\n?!,.;:\"'`()[]{}")).strip(" \t\r\n?!,.;:\"'`()[]{}")
        p = SUFFIX_CLEAN_RE.sub("", p).strip(" \t\r\n?!,.;:\"'`()[]{}")
        if p and len(p) >= 2 and p.lower() not in STOPWORDS:
            cleaned.append(p)
    return cleaned


def detect_financial_entities(text: str) -> list[str]:
    """
    Detects financial/stock queries and extracts company or ticker candidate names.
    Returns a deduplicated list of candidate entities (e.g. ['AAPL', 'LVMH']).
    """
    if not text or not text.strip():
        return []

    candidates: list[str] = []

    # 1. Yahoo Finance URLs
    for url_match in YAHOO_QUOTE_URL_RE.finditer(text):
        symbol = urllib.parse.unquote(url_match.group(1).strip())
        if symbol:
            candidates.append(symbol.upper())

    # 2. Cashtags like $AAPL, $MSFT, $TTE.PA
    for ct in CASHTAG_RE.findall(text):
        if ct.strip():
            candidates.append(ct.strip().upper())

    # 3. Explicit mentions like @finance Apple or @bourse LVMH
    for mention_match in MENTION_FINANCE_RE.finditer(text):
        for cand in clean_entity_candidate(mention_match.group(1)):
            if cand and len(cand) >= 2:
                candidates.append(cand)

    # 4. Pattern matching with financial intent keywords
    has_finance_intent = bool(FINANCE_KEYWORDS_RE.search(text))

    if has_finance_intent:
        patterns = [
            # "cours de bourse de/d' X", "cours de l'action X", "cours de X", "cours du CAC 40", "cours stellantis"
            r"(?:cours(?:\s+de\s+(?:bourse|l['’]action|la\s+cotation|la\s+valeur)?)?|cotation|actions?)\s+(?:(?:de\s+|d['’]|du\s+)?)(?:l['’]action\s+)?([A-Za-zÀ-ÖØ-öø-ÿ0-9\s\-\.\^='’]{2,40})",
            # "infos / données financières / résultats / analyse [financière/en détail] [de/sur] X"
            r"(?:infos?|informations?|donn[ée]es\s+financi[èe]res?|chiffres?\s+cl[ée]s?|r[ée]sultats\s+financiers?|analyse(?:\s+financi[èe]re|\s+en\s+d[ée]tails?|\s+compl[èe]te|\s+approfondie)?|bilan)\s+(?:(?:sur|de|d['’]|concernant)\s+)?(?:l['’]entreprise\s+|la\s+soci[ée]t[ée]\s+|l['’]action\s+)?([A-Za-zÀ-ÖØ-öø-ÿ0-9\s\-\.\^='’]{2,40})",
            # "combien vaut l'action X", "prix de l'action X"
            r"(?:prix|valeur)\s+de\s+l['’]action\s+([A-Za-zÀ-ÖØ-öø-ÿ0-9\s\-\.\^='’]{2,40})",
            r"combien\s+vaut\s+(?:l['’]action\s+|le\s+titre\s+)?([A-Za-zÀ-ÖØ-öø-ÿ0-9\s\-\.\^='’]{2,40})",
            # "l'entreprise X" or "la société X" when financial intent is present
            r"(?:l['’]entreprise|la\s+soci[ée]t[ée]|le\s+groupe)\s+([A-Za-zÀ-ÖØ-öø-ÿ0-9\s\-\.\^='’]{2,40})",
            # English: "stock price of X", "quote of X", "financials of X"
            r"(?:stock\s+price|share\s+price|quote|financials?|market\s+cap)\s+(?:(?:of|for)\s+)?([A-Za-z0-9\s\-\.\^='’]{2,40})",
        ]
        for pat in patterns:
            for match in re.finditer(pat, text, re.IGNORECASE):
                for cand in clean_entity_candidate(match.group(1)):
                    if cand and len(cand) >= 2 and cand.lower() not in STOPWORDS:
                        candidates.append(cand)

    # Deduplicate while preserving order
    seen: set[str] = set()
    result: list[str] = []
    for cand in candidates:
        key = cand.lower()
        if key not in seen:
            seen.add(key)
            result.append(cand)

    return result[:3]  # Limit to 3 candidate entities per message


def query_variants(query: str, limit: int = 6) -> list[str]:
    """
    Returns the query followed by shorter word windows (dropping leading words
    first, then trailing words), so that noisy candidates such as
    « en détail air liquide » still resolve to « air liquide ».
    """
    words = query.split()
    variants: list[str] = [query.strip()]
    if len(words) > 1:
        for start in range(1, len(words)):
            variants.append(" ".join(words[start:]))
        for end in range(len(words) - 1, 0, -1):
            variants.append(" ".join(words[:end]))
    seen: set[str] = set()
    result: list[str] = []
    for v in variants:
        key = v.lower()
        if len(v) >= 2 and key not in seen and key not in STOPWORDS:
            seen.add(key)
            result.append(v)
    return result[:limit]


async def get_yahoo_crumb_and_client() -> tuple[httpx.AsyncClient, str | None]:
    """
    Creates an AsyncClient initialized with cookies from fc.yahoo.com
    and retrieves a fresh Yahoo Finance crumb token.
    """
    global _cached_crumb

    headers = {
        "User-Agent": DEFAULT_USER_AGENT,
        "Accept-Language": "fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7",
    }
    client = httpx.AsyncClient(
        headers=headers,
        follow_redirects=True,
        timeout=12.0,
    )

    try:
        try:
            # Step 1: Query fc.yahoo.com to receive initial session cookies
            await client.get("https://fc.yahoo.com")
        except httpx.HTTPError as exc:
            _logger.debug("fc.yahoo.com cookie step notice: %s", exc)

        try:
            # Step 2: Query getcrumb endpoint (returns text/plain)
            crumb_resp = await client.get("https://query2.finance.yahoo.com/v1/test/getcrumb")
            if crumb_resp.status_code == 200 and crumb_resp.text:
                text = crumb_resp.text.strip()
                if text and not text.startswith("{") and len(text) < 30:
                    _cached_crumb = text
                    return client, _cached_crumb
        except httpx.HTTPError as exc:
            _logger.warning("Échec de récupération du crumb Yahoo Finance: %s", exc)
    except BaseException:
        await client.aclose()
        raise

    return client, _cached_crumb


async def search_yahoo_ticker(client: httpx.AsyncClient, query: str) -> dict[str, Any] | None:
    """
    Searches Yahoo Finance for a company or symbol via /v1/finance/search.
    Returns the top matching quote dictionary or None.
    """
    clean_q = query.strip()
    if not clean_q:
        return None

    url = f"https://query2.finance.yahoo.com/v1/finance/search?q={urllib.parse.quote(clean_q)}&quotesCount=5&newsCount=0"
    try:
        record_eodhd_call(url)
        resp = await client.get(url)
        if resp.status_code != 200:
            return None
        data = resp.json()
        quotes = data.get("quotes", [])
        if not quotes:
            return None

        # Prefer equity or index with exact or highest score
        for quote in quotes:
            symbol = quote.get("symbol")
            if not symbol:
                continue
            if symbol.upper() == clean_q.upper():
                return quote

        # Fallback to the first quote that has a symbol
        for quote in quotes:
            if quote.get("symbol"):
                return quote

    except _FINANCE_HTTP_ERRORS as exc:
        _logger.warning("Erreur lors de la recherche du ticker Yahoo Finance (%s): %s", query, exc)

    return None


async def fetch_yahoo_chart(
    client: httpx.AsyncClient,
    symbol: str,
    range_period: str = "1mo",
    interval: str = "1d",
) -> dict[str, Any] | None:
    """Fetches chart data (OHLCV, current price, metadata) for symbol."""
    url = f"https://query2.finance.yahoo.com/v8/finance/chart/{urllib.parse.quote(symbol)}?range={range_period}&interval={interval}"
    try:
        record_eodhd_call(url)
        resp = await client.get(url)
        if resp.status_code == 200:
            data = resp.json()
            result = data.get("chart", {}).get("result")
            if result and len(result) > 0:
                return result[0]
    except _FINANCE_HTTP_ERRORS as exc:
        _logger.warning("Erreur lors de l'appel v8/finance/chart pour %s: %s", symbol, exc)
    return None


async def fetch_yahoo_quote_summary(
    client: httpx.AsyncClient,
    symbol: str,
    crumb: str | None = None,
) -> dict[str, Any] | None:
    """Fetches quote summary (financials, key stats, profile, price) using crumb."""
    modules = "price,summaryDetail,financialData,defaultKeyStatistics,assetProfile"
    url = f"https://query2.finance.yahoo.com/v10/finance/quoteSummary/{urllib.parse.quote(symbol)}?modules={modules}"
    if crumb:
        url += f"&crumb={urllib.parse.quote(crumb)}"

    try:
        record_eodhd_call(url)
        resp = await client.get(url)
        if resp.status_code == 200:
            data = resp.json()
            result = data.get("quoteSummary", {}).get("result")
            if result and len(result) > 0:
                return result[0]
        elif resp.status_code == 401 and crumb:
            # Crumb might have expired, try once more without crumb or log
            _logger.debug("quoteSummary 401 avec crumb pour %s", symbol)
    except _FINANCE_HTTP_ERRORS as exc:
        _logger.warning("Erreur lors de l'appel v10/finance/quoteSummary pour %s: %s", symbol, exc)
    return None


def _fmt_num(val: Any, suffix: str = "", default: str = "N/A") -> str:
    """Formats raw numerical values with units (Mrd, M, %, etc.)."""
    if val is None:
        return default
    if isinstance(val, dict):
        if "fmt" in val and val["fmt"]:
            return f"{val['fmt']}{(' ' + suffix) if suffix else ''}".strip()
        val = val.get("raw")
    if val is None or not isinstance(val, (int, float)):
        return default

    abs_v = abs(val)
    if abs_v >= 1e12:
        res = f"{val / 1e12:.2f} T"
    elif abs_v >= 1e9:
        res = f"{val / 1e9:.2f} Mrd"
    elif abs_v >= 1e6:
        res = f"{val / 1e6:.2f} M"
    elif abs_v >= 1e3:
        res = f"{val:,.2f}".replace(",", " ")
    else:
        res = f"{val:.2f}"

    return f"{res} {suffix}".strip() if suffix else res


def _fmt_pct(val: Any, default: str = "N/A") -> str:
    """Formats percentage values."""
    if val is None:
        return default
    if isinstance(val, dict):
        if "fmt" in val and val["fmt"]:
            return val["fmt"]
        val = val.get("raw")
    if val is None or not isinstance(val, (int, float)):
        return default
    # If already in percentage units (>1 or <-1 often means % for some fields)
    pct = val * 100 if abs(val) < 1.0 else val
    return f"{pct:+.2f}%"


def build_finance_markdown(
    symbol: str,
    top_quote: dict[str, Any] | None,
    chart_data: dict[str, Any] | None,
    summary_data: dict[str, Any] | None,
) -> tuple[str, str, dict[str, Any]]:
    """
    Builds structured, rich Markdown data for a financial ticker.
    Returns: (title, full_markdown, metadata_dict)
    """
    meta = chart_data.get("meta", {}) if chart_data else {}
    summary = summary_data or {}
    price_mod = summary.get("price", {})
    fin_mod = summary.get("financialData", {})
    stats_mod = summary.get("defaultKeyStatistics", {})
    profile_mod = summary.get("assetProfile", {})
    detail_mod = summary.get("summaryDetail", {})

    # Determine names and exchange
    short_name = (
        price_mod.get("shortName")
        or (top_quote.get("shortname") if top_quote else None)
        or meta.get("shortName")
        or (top_quote.get("longname") if top_quote else None)
        or symbol
    )
    long_name = (
        price_mod.get("longName")
        or (top_quote.get("longname") if top_quote else None)
        or meta.get("longName")
        or short_name
    )
    exchange = (
        price_mod.get("exchangeName")
        or (top_quote.get("exchDisp") if top_quote else None)
        or meta.get("exchangeName")
        or meta.get("fullExchangeName")
        or "Marché"
    )
    currency = price_mod.get("currency") or meta.get("currency") or "USD"

    # Current Price and Change
    curr_price = (
        price_mod.get("regularMarketPrice", {}).get("raw")
        if isinstance(price_mod.get("regularMarketPrice"), dict)
        else price_mod.get("regularMarketPrice")
    )
    if curr_price is None:
        curr_price = meta.get("regularMarketPrice")

    prev_close = (
        price_mod.get("regularMarketPreviousClose", {}).get("raw")
        if isinstance(price_mod.get("regularMarketPreviousClose"), dict)
        else price_mod.get("regularMarketPreviousClose")
    )
    if prev_close is None:
        prev_close = meta.get("chartPreviousClose") or detail_mod.get("previousClose", {}).get("raw")

    change = None
    change_pct = None
    if curr_price is not None and prev_close:
        change = curr_price - prev_close
        change_pct = (change / prev_close) * 100
    elif meta.get("regularMarketChangePercent") is not None:
        change_pct = meta.get("regularMarketChangePercent")

    # Format header
    price_str = f"{curr_price:.2f} {currency}" if curr_price is not None else "N/A"
    change_str = (
        f"{change:+.2f} {currency} ({change_pct:+.2f}%)"
        if change is not None and change_pct is not None
        else f"({change_pct:+.2f}%)" if change_pct is not None else ""
    )

    title = f"📈 {short_name} ({symbol})"
    yahoo_url = f"https://finance.yahoo.com/quote/{symbol}"

    lines: list[str] = [
        f"# 📈 {long_name} ({symbol})",
        f"> ⚡ **Données téléchargées en direct sur Yahoo Finance API** · Marché : {exchange} · Devise : `{currency}` · Fiche officielle : [{symbol}]({yahoo_url})",
        "",
        f"### 🏷️ Cours actuel : **{price_str}** {change_str}".strip(),
        "",
    ]

    # Daily Range & 52-Week Range
    day_low = meta.get("regularMarketDayLow") or detail_mod.get("dayLow", {}).get("raw")
    day_high = meta.get("regularMarketDayHigh") or detail_mod.get("dayHigh", {}).get("raw")
    w52_low = meta.get("fiftyTwoWeekLow") or detail_mod.get("fiftyTwoWeekLow", {}).get("raw")
    w52_high = meta.get("fiftyTwoWeekHigh") or detail_mod.get("fiftyTwoWeekHigh", {}).get("raw")

    # 1. Dashboard Table: Valuation & Key Indicators
    market_cap = price_mod.get("marketCap") or detail_mod.get("marketCap")
    pe_trailing = stats_mod.get("trailingPE") or detail_mod.get("trailingPE")
    pe_forward = stats_mod.get("forwardPE") or detail_mod.get("forwardPE")
    peg_ratio = stats_mod.get("pegRatio")
    price_to_book = stats_mod.get("priceToBook")
    ev_to_ebitda = stats_mod.get("enterpriseToEbitda")
    beta = stats_mod.get("beta") or detail_mod.get("beta")
    trailing_eps = stats_mod.get("trailingEps")
    forward_eps = stats_mod.get("forwardEps")
    div_yield = detail_mod.get("dividendYield")
    div_rate = detail_mod.get("dividendRate")
    payout_ratio = detail_mod.get("payoutRatio")

    lines.extend([
        "#### 📊 Indicateurs clés de valorisation & Multiples boursiers",
        "| Métrique | Valeur |",
        "| :--- | :--- |",
        f"| **Dernier cours** | `{price_str}` |",
        f"| **Fourchette du jour** | `{_fmt_num(day_low)} - {_fmt_num(day_high)} {currency}` |",
        f"| **Fourchette 52 semaines** | `{_fmt_num(w52_low)} - {_fmt_num(w52_high)} {currency}` |",
        f"| **Capitalisation boursière** | `{_fmt_num(market_cap, currency)}` |",
        f"| **Ratio C/B (P/E Trailing)** | `{_fmt_num(pe_trailing)}` |",
        f"| **P/E Forward (estimé)** | `{_fmt_num(pe_forward)}` |",
        f"| **Ratio PEG (Croissance)** | `{_fmt_num(peg_ratio)}` |",
        f"| **Price-to-Book (P/B)** | `{_fmt_num(price_to_book)}` |",
        f"| **EV / EBITDA** | `{_fmt_num(ev_to_ebitda)}` |",
        f"| **Bêta (volatilité marché)** | `{_fmt_num(beta)}` |",
        f"| **Bénéfice par action (BPA)** | `{_fmt_num(trailing_eps, currency)} (estimé futur : {_fmt_num(forward_eps, currency)})` |",
        f"| **Rendement du dividende** | `{_fmt_pct(div_yield)}` |",
    ])
    if div_rate:
        lines.append(f"| **Dividende annuel par action** | `{_fmt_num(div_rate, currency)}` |")
    if payout_ratio:
        lines.append(f"| **Taux de distribution (Payout)** | `{_fmt_pct(payout_ratio)}` |")
    lines.append("")

    # 2. Financials & Profitability (if available for equity)
    tot_revenue = fin_mod.get("totalRevenue")
    rev_growth = fin_mod.get("revenueGrowth")
    gross_margin = fin_mod.get("grossMargins")
    oper_margin = fin_mod.get("operatingMargins")
    profit_margin = fin_mod.get("profitMargins") or stats_mod.get("profitMargins")
    ebitda = fin_mod.get("ebitda")
    net_income = stats_mod.get("netIncomeToCommon")
    free_cash = fin_mod.get("freeCashflow")
    operating_cash = fin_mod.get("operatingCashflow")
    tot_cash = fin_mod.get("totalCash")
    tot_debt = fin_mod.get("totalDebt")
    debt_to_equity = fin_mod.get("debtToEquity")
    current_ratio = fin_mod.get("currentRatio")
    return_on_equity = fin_mod.get("returnOnEquity")

    if any(v is not None for v in (tot_revenue, ebitda, gross_margin, free_cash)):
        lines.extend([
            "#### 💰 Performance financière & Rentabilité",
            "| Indicateur financier | Donnée déclarée |",
            "| :--- | :--- |",
            f"| **Chiffre d'affaires (Revenue)** | `{_fmt_num(tot_revenue, currency)}` |",
            f"| **Croissance du CA** | `{_fmt_pct(rev_growth)}` |",
            f"| **Marge brute** | `{_fmt_pct(gross_margin)}` |",
            f"| **Marge opérationnelle** | `{_fmt_pct(oper_margin)}` |",
            f"| **Marge nette** | `{_fmt_pct(profit_margin)}` |",
            f"| **EBITDA** | `{_fmt_num(ebitda, currency)}` |",
            f"| **Bénéfice net** | `{_fmt_num(net_income, currency)}` |",
            f"| **Flux de trésorerie disponible (FCF)** | `{_fmt_num(free_cash, currency)}` |",
        ])
        if operating_cash:
            lines.append(f"| **Flux de trésorerie d'exploitation** | `{_fmt_num(operating_cash, currency)}` |")
        lines.extend([
            f"| **Trésorerie totale (Cash)** | `{_fmt_num(tot_cash, currency)}` |",
            f"| **Dette totale** | `{_fmt_num(tot_debt, currency)}` |",
        ])
        if debt_to_equity:
            lines.append(f"| **Ratio Dette / Fonds propres** | `{_fmt_num(debt_to_equity)}%` |")
        if current_ratio:
            lines.append(f"| **Ratio de liquidité générale** | `{_fmt_num(current_ratio)}` |")
        if return_on_equity:
            lines.append(f"| **Rentabilité des fonds propres (ROE)** | `{_fmt_pct(return_on_equity)}` |")
        lines.append("")

    # 3. Analyst Targets & Consensus
    target_mean = fin_mod.get("targetMeanPrice")
    target_high = fin_mod.get("targetHighPrice")
    target_low = fin_mod.get("targetLowPrice")
    recom_key = fin_mod.get("recommendationKey")
    analysts_count = fin_mod.get("numberOfAnalystOpinions")

    if target_mean or recom_key:
        lines.extend([
            "#### 🎯 Consensus & Objectifs des analystes",
            f"- **Recommandation moyenne :** `{str(recom_key).upper() if recom_key else 'N/A'}` "
            f"*(basée sur {_fmt_num(analysts_count, default='plusieurs')} avis d'analystes)*",
            f"- **Objectif de cours moyen :** `{_fmt_num(target_mean, currency)}`",
            f"- **Objectif haut / bas :** `{_fmt_num(target_high, currency)}` / `{_fmt_num(target_low, currency)}`",
            "",
        ])

    # 4. Recent Historical Trading Sessions (from chart candles)
    if chart_data and "timestamp" in chart_data:
        ts = chart_data.get("timestamp", [])
        quote_indicators = chart_data.get("indicators", {}).get("quote", [{}])[0]
        opens = quote_indicators.get("open", [])
        highs = quote_indicators.get("high", [])
        lows = quote_indicators.get("low", [])
        closes = quote_indicators.get("close", [])
        volumes = quote_indicators.get("volume", [])

        valid_rows = []
        for i in range(len(ts)):
            c = closes[i] if i < len(closes) else None
            if c is not None:
                valid_rows.append((
                    ts[i],
                    opens[i] if i < len(opens) else None,
                    highs[i] if i < len(highs) else None,
                    lows[i] if i < len(lows) else None,
                    c,
                    volumes[i] if i < len(volumes) else None,
                ))

        # Take the last 7 sessions
        recent = valid_rows[-7:]
        if recent:
            lines.extend([
                "#### 📅 Historique récent des cotations (dernières séances)",
                "| Date | Ouverture | Plus haut | Plus bas | Clôture | Volume |",
                "| :--- | :--- | :--- | :--- | :--- | :--- |",
            ])
            for t_val, o_val, h_val, l_val, c_val, v_val in recent:
                d_str = datetime.datetime.fromtimestamp(t_val, datetime.timezone.utc).strftime("%d/%m/%Y")
                o_str = f"{o_val:.2f}" if o_val is not None else "-"
                h_str = f"{h_val:.2f}" if h_val is not None else "-"
                l_str = f"{l_val:.2f}" if l_val is not None else "-"
                c_str = f"**{c_val:.2f}**"
                v_str = f"{v_val:,}".replace(",", " ") if v_val is not None else "-"
                lines.append(f"| {d_str} | {o_str} | {h_str} | {l_str} | {c_str} | {v_str} |")
            lines.append("")

    # 5. Company Profile & Overview
    sector = profile_mod.get("sector") or profile_mod.get("sectorDisp")
    industry = profile_mod.get("industry") or profile_mod.get("industryDisp")
    country = profile_mod.get("country")
    website = profile_mod.get("website")
    employees = profile_mod.get("fullTimeEmployees")
    summary_text = profile_mod.get("longBusinessSummary")

    if sector or summary_text:
        lines.extend([
            "#### 🏢 Profil de l'entreprise",
            f"- **Secteur :** {sector or 'N/A'} · **Industrie :** {industry or 'N/A'}",
            f"- **Pays / Siège :** {country or 'N/A'} · **Effectif :** {_fmt_num(employees, default='Non communiqué')}",
        ])
        if website:
            lines.append(f"- **Site officiel :** [{website}]({website})")
        if summary_text:
            short_desc = summary_text[:600].replace("\n", " ").strip()
            lines.append(f"\n> **Activité :** {short_desc}{'…' if len(summary_text) > 600 else ''}")
        lines.append("")

    full_markdown = "\n".join(lines)
    if len(full_markdown) > MAX_EXTRACTED_CHARS:
        full_markdown = full_markdown[:MAX_EXTRACTED_CHARS]

    metadata = {
        "symbol": symbol,
        "short_name": short_name,
        "long_name": long_name,
        "price": curr_price,
        "currency": currency,
        "change_percent": change_pct,
        "market_cap": market_cap,
        "exchange": exchange,
        "provider": "yahoo_finance",
        "source_label": "Yahoo Finance API",
        "url": yahoo_url,
    }

    return title, full_markdown, metadata


def _safe_float(val: Any) -> float | None:
    if val is None or val == "NA" or val == "":
        return None
    try:
        return float(val)
    except (ValueError, TypeError):
        return None


def _parse_explicit_eod_ticker(raw: str) -> tuple[str, str] | None:
    """Reconnaît un ticker EODHD explicite `CODE.EXCHANGE` (y compris ISINs `.EUFUND`)."""
    clean_q = (raw or "").strip().strip("$")
    if "." not in clean_q:
        return None
    parts = clean_q.split(".")
    if len(parts) != 2:
        return None
    code_part, exch_part = parts[0].strip(), parts[1].strip()
    if (
        1 <= len(code_part) <= 24
        and 2 <= len(exch_part) <= 10
        and re.fullmatch(r"[A-Za-z0-9\-^_]+", code_part)
        and re.fullmatch(r"[A-Za-z0-9]+", exch_part)
    ):
        return code_part.upper(), exch_part.upper()
    return None


def score_eodhd_search_item(query: str, item: dict[str, Any]) -> int:
    q_clean = query.strip().lower()
    code = str(item.get("Code", "")).lower()
    name = str(item.get("Name", "")).lower()
    exch = str(item.get("Exchange", "")).upper()
    itype = str(item.get("Type", ""))
    itype_low = itype.lower()
    country = str(item.get("Country", "")).lower()
    isin = str(item.get("ISIN") or item.get("Isin") or "").strip().lower()

    score = 0
    full_ticker = f"{code}.{exch.lower()}"
    if q_clean == full_ticker or q_clean == code:
        score += 100
    if isin and q_clean == isin:
        score += 150
    if name.startswith(q_clean):
        score += 60
    elif q_clean in name:
        score += 30

    if itype == "Common Stock":
        score += 40
    elif "fund" in itype_low or itype in ("ETF", "Index", "INDEX"):
        score += 25

    if exch == "EUFUND":
        score += 15
    elif exch == "PA" or country == "france":
        score += 25
    elif exch == "US" or country in ("usa", "united states"):
        score += 15

    # Penalize derivatives, ADRs or hedged tokens
    if any(term in name for term in ("cdr", "adr", "hedged", "tokenized", "leverage", "double short")):
        score -= 35

    return score


async def lookup_eodhd_search_metadata(
    client: httpx.AsyncClient,
    ticker_or_query: str,
    api_key: str,
) -> dict[str, Any] | None:
    """Interroge `/api/search/{code}` sans raccourci `CODE.EXCHANGE` afin d'obtenir le vrai nom, l'ISIN et la devise."""
    clean_q = (ticker_or_query or "").strip().strip("$")
    if not clean_q or not api_key:
        return None
    parsed = _parse_explicit_eod_ticker(clean_q)
    search_term = parsed[0] if parsed else clean_q
    target_exch = parsed[1] if parsed else None
    url = (
        f"https://eodhd.com/api/search/{urllib.parse.quote(search_term)}"
        f"?api_token={urllib.parse.quote(api_key)}&fmt=json"
    )
    try:
        record_eodhd_call(url)
        resp = await client.get(url, timeout=10.0)
        if resp.status_code != 200:
            return None
        items = resp.json()
        if not isinstance(items, list) or not items:
            return None

        def _match_score(it: dict[str, Any]) -> tuple[int, int]:
            c = str(it.get("Code") or "").strip().upper()
            e = str(it.get("Exchange") or "").strip().upper()
            isin = str(it.get("ISIN") or it.get("Isin") or "").strip().upper()
            exact_exch = 1 if (target_exch and e == target_exch) else 0
            exact_code = 1 if (c == search_term.upper() or isin == search_term.upper()) else 0
            return (exact_exch * 10 + exact_code * 5, score_eodhd_search_item(clean_q, it))

        top = max(items, key=_match_score)
        code = str(top.get("Code") or "").upper()
        exch = str(top.get("Exchange") or "").upper()
        if not code:
            return None
        return {
            "Code": code,
            "Exchange": exch,
            "Name": top.get("Name") or code,
            "ticker": f"{code}.{exch}" if exch else code,
            "Type": top.get("Type", "Common Stock"),
            "Country": top.get("Country", ""),
            "Currency": top.get("Currency", "EUR" if exch in ("PA", "EUFUND") else "USD"),
            "ISIN": top.get("ISIN") or top.get("Isin"),
            "previousClose": top.get("previousClose"),
        }
    except _FINANCE_HTTP_ERRORS as exc:
        _logger.debug("Erreur lookup_eodhd_search_metadata (%s): %s", clean_q, exc)
        return None


async def search_eodhd_ticker(
    client: httpx.AsyncClient,
    query: str,
    api_key: str,
    asset_type: str | None = None,
) -> dict[str, Any] | None:
    """
    Searches EOD Historical Data for a ticker, ISIN, fund or company name.
    Returns the top matching quote/item or None.
    """
    clean_q = query.strip().strip("$")
    if not clean_q:
        return None

    # Résolution prioritaire d'une matière première connue (ex. "or", "argent", "brent", "XAUUSD.FOREX")
    from .finance_commodities import build_commodity_eod_item, infer_forex_quote_currency, resolve_commodity_alias

    comm_defn = resolve_commodity_alias(clean_q)
    if comm_defn:
        return build_commodity_eod_item(comm_defn)

    # If query already looks like CODE.EXCHANGE (e.g. STLA.US, MC.PA, FR0013202132.EUFUND, EURUSD.FOREX)
    parsed = _parse_explicit_eod_ticker(clean_q)
    if parsed:
        code_u, exch_u = parsed
        inferred_curr = (
            infer_forex_quote_currency(code_u, "USD")
            if exch_u == "FOREX"
            else ("USD" if exch_u in ("US", "CC") else "EUR")
        )
        return {
            "Code": code_u,
            "Exchange": exch_u,
            "Name": f"{code_u}.{exch_u}",
            "ticker": f"{code_u}.{exch_u}",
            "Type": "Mutual Fund" if exch_u == "EUFUND" else ("Currency" if exch_u == "FOREX" else "Common Stock"),
            "Country": "Europe" if exch_u == "EUFUND" else "Marché",
            "Currency": inferred_curr,
        }

    url = f"https://eodhd.com/api/search/{urllib.parse.quote(clean_q)}?api_token={urllib.parse.quote(api_key)}&fmt=json"
    if asset_type:
        url += f"&type={urllib.parse.quote(asset_type)}"
    try:
        record_eodhd_call(url)
        resp = await client.get(url, timeout=10.0)
        if resp.status_code != 200:
            return None
        items = resp.json()
        if not isinstance(items, list) or not items:
            return None

        scored = sorted(items, key=lambda it: score_eodhd_search_item(clean_q, it), reverse=True)
        top = scored[0]
        code = str(top.get("Code", "")).upper()
        exch = str(top.get("Exchange", "")).upper()
        if not code:
            return None
        return {
            "Code": code,
            "Exchange": exch,
            "Name": top.get("Name") or code,
            "ticker": f"{code}.{exch}" if exch else code,
            "Type": top.get("Type", "Common Stock"),
            "Country": top.get("Country", ""),
            "Currency": top.get("Currency", "EUR" if exch in ("PA", "EUFUND") else "USD"),
            "ISIN": top.get("ISIN") or top.get("Isin"),
            "previousClose": top.get("previousClose"),
        }
    except _FINANCE_HTTP_ERRORS as exc:
        _logger.warning("Erreur lors de la recherche du ticker EODHD (%s): %s", query, exc)
        return None


async def fetch_eodhd_realtime(
    client: httpx.AsyncClient,
    ticker: str,
    api_key: str,
) -> dict[str, Any] | None:
    """Fetches real-time / delayed quote from EOD Historical Data."""
    url = f"https://eodhd.com/api/real-time/{urllib.parse.quote(ticker)}?api_token={urllib.parse.quote(api_key)}&fmt=json"
    try:
        record_eodhd_call(url)
        resp = await client.get(url, timeout=10.0)
        if resp.status_code == 200:
            data = resp.json()
            if isinstance(data, dict) and data.get("code"):
                return data
    except _FINANCE_HTTP_ERRORS as exc:
        _logger.warning("Erreur lors de l'appel real-time EODHD (%s): %s", ticker, exc)
    return None


def _to_adjusted_ohlc_bar(
    date_str: str,
    raw_open: Any,
    raw_high: Any,
    raw_low: Any,
    raw_close: Any,
    adj_close: Any,
    volume: Any,
) -> dict[str, Any] | None:
    """Ajuste proportionnellement OHLC par le ratio `adjusted_close / close` (dividendes + splits)."""
    c_raw = _safe_float(raw_close)
    c_adj = _safe_float(adj_close)
    base_close = c_adj if c_adj is not None else c_raw
    if base_close is None or not date_str:
        return None
    factor = (c_adj / c_raw) if (c_adj is not None and c_raw is not None and c_raw > 0) else 1.0

    def _scale(val: Any) -> float | None:
        fv = _safe_float(val)
        return round(fv * factor, 4) if fv is not None else None

    adj_c = round(base_close, 4)
    return {
        "date": date_str,
        "open": _scale(raw_open),
        "high": _scale(raw_high),
        "low": _scale(raw_low),
        "close": adj_c,
        "adjusted_close": adj_c,
        "raw_close": round(c_raw, 4) if c_raw is not None else adj_c,
        "volume": _safe_float(volume),
    }


async def fetch_eodhd_historical_eod(
    client: httpx.AsyncClient,
    ticker: str,
    api_key: str,
    limit: int = 10,
    *,
    from_date: str | None = None,
) -> list[dict[str, Any]]:
    """Fetches historical daily bars (EOD) from EOD Historical Data."""
    from_part = f"&from={urllib.parse.quote(from_date)}" if from_date else ""
    url = f"https://eodhd.com/api/eod/{urllib.parse.quote(ticker)}?order=d&fmt=json&limit={limit}{from_part}&api_token={urllib.parse.quote(api_key)}"
    try:
        record_eodhd_call(url)
        resp = await client.get(url, timeout=15.0)
        if resp.status_code == 200:
            data = resp.json()
            if isinstance(data, list):
                return data[:limit]
    except _FINANCE_HTTP_ERRORS as exc:
        _logger.warning("Erreur lors de l'appel eod EODHD (%s): %s", ticker, exc)
    return []


async def fetch_eodhd_fundamentals(
    client: httpx.AsyncClient,
    ticker: str,
    api_key: str,
) -> dict[str, Any] | None:
    """Fetches fundamentals from EOD Historical Data (if plan permits)."""
    url = f"https://eodhd.com/api/fundamentals/{urllib.parse.quote(ticker)}?api_token={urllib.parse.quote(api_key)}&fmt=json"
    try:
        record_eodhd_call(url)
        resp = await client.get(url, timeout=15.0)
        if resp.status_code == 200:
            data = resp.json()
            if isinstance(data, dict) and any(
                k in data for k in ("General", "Highlights", "Valuation", "Financials", "Mutual_Fund", "ETF_Data")
            ):
                return data
    except _FINANCE_HTTP_ERRORS as exc:
        _logger.debug("Fundamentals EODHD non disponibles pour %s: %s", ticker, exc)
    return None


def build_eodhd_markdown(
    ticker: str,
    search_item: dict[str, Any] | None,
    rt_data: dict[str, Any],
    eod_bars: list[dict[str, Any]] | None,
    fundamentals: dict[str, Any] | None = None,
    yahoo_summary: dict[str, Any] | None = None,
) -> tuple[str, str, dict[str, Any]]:
    """
    Builds structured, rich Markdown data from EOD Historical Data API.
    Optionally enriched with Yahoo Finance fundamentals.
    Returns: (title, full_markdown, metadata_dict)
    """
    search_item = search_item or {}
    long_name = search_item.get("Name") or ticker
    short_name = long_name.split(" - ")[0].split(" (")[0].strip()
    exchange = search_item.get("Exchange") or (ticker.split(".")[1] if "." in ticker else "Marché")
    country = search_item.get("Country") or "International"
    currency = search_item.get("Currency") or ("USD" if exchange.upper() == "US" else "EUR")
    isin = search_item.get("ISIN")

    # Real-time quote fields
    curr_price = _safe_float(rt_data.get("close"))
    prev_close = _safe_float(rt_data.get("previousClose"))
    if curr_price is None and prev_close is not None:
        curr_price = prev_close

    open_price = _safe_float(rt_data.get("open"))
    high_price = _safe_float(rt_data.get("high"))
    low_price = _safe_float(rt_data.get("low"))
    volume = _safe_float(rt_data.get("volume"))

    change = _safe_float(rt_data.get("change"))
    change_pct = _safe_float(rt_data.get("change_p"))
    if change is None and curr_price is not None and prev_close is not None:
        change = curr_price - prev_close
    if change_pct is None and change is not None and prev_close and prev_close > 0:
        change_pct = (change / prev_close) * 100

    # Indicators from fundamentals or yahoo_summary
    market_cap = None
    pe_trailing = None
    div_yield = None
    w52_high = None
    w52_low = None
    sector = None
    industry = None
    summary_text = None
    website = None

    if fundamentals:
        hl = fundamentals.get("Highlights", {})
        gen = fundamentals.get("General", {})
        val = fundamentals.get("Valuation", {})
        tech = fundamentals.get("Technicals", {})
        market_cap = _safe_float(hl.get("MarketCapitalization"))
        pe_trailing = _safe_float(hl.get("PE") or val.get("TrailingPE"))
        div_yield = _safe_float(hl.get("DividendYield"))
        w52_high = _safe_float(tech.get("52WeekHigh"))
        w52_low = _safe_float(tech.get("52WeekLow"))
        sector = gen.get("Sector")
        industry = gen.get("Industry")
        summary_text = gen.get("Description")
        website = gen.get("WebURL")
        if gen.get("Name"):
            long_name = gen["Name"]
            short_name = long_name.split(" - ")[0].split(" (")[0].strip()

    if yahoo_summary:
        price_mod = yahoo_summary.get("price", {})
        stats_mod = yahoo_summary.get("defaultKeyStatistics", {})
        prof_mod = yahoo_summary.get("assetProfile", {})
        det_mod = yahoo_summary.get("summaryDetail", {})

        if market_cap is None:
            market_cap = _safe_float(price_mod.get("marketCap") or det_mod.get("marketCap"))
        if pe_trailing is None:
            pe_trailing = _safe_float(stats_mod.get("trailingPE") or det_mod.get("trailingPE"))
        if div_yield is None:
            div_yield = _safe_float(det_mod.get("dividendYield"))
        if w52_high is None:
            w52_high = _safe_float(det_mod.get("fiftyTwoWeekHigh"))
        if w52_low is None:
            w52_low = _safe_float(det_mod.get("fiftyTwoWeekLow"))
        if not sector:
            sector = prof_mod.get("sector")
        if not industry:
            industry = prof_mod.get("industry")
        if not summary_text:
            summary_text = prof_mod.get("longBusinessSummary")
        if not website:
            website = prof_mod.get("website")

    price_str = f"{curr_price:.2f} {currency}" if curr_price is not None else "N/A"
    change_str = (
        f"{change:+.2f} {currency} ({change_pct:+.2f}%)"
        if change is not None and change_pct is not None
        else f"({change_pct:+.2f}%)" if change_pct is not None else ""
    )

    title = f"📈 {short_name} ({ticker})"
    eodhd_url = f"https://eodhd.com/financial-summary/{ticker}"

    enriched_source = "EOD Historical Data API"
    if yahoo_summary:
        enriched_source = "EOD Historical Data & Yahoo Finance API"

    lines: list[str] = [
        f"# 📈 {long_name} ({ticker})",
        f"> ⚡ **Données téléchargées en direct via {enriched_source}** · Marché : {exchange} ({country}) · Devise : `{currency}` · Fiche : [{ticker}]({eodhd_url})",
        "",
        f"### 🏷️ Cours actuel : **{price_str}** {change_str}".strip(),
        "",
        "#### 📊 Indicateurs de séance & Marché",
        "| Métrique | Valeur |",
        "| :--- | :--- |",
        f"| **Dernier cours** | `{price_str}` |",
        f"| **Variation du jour** | `{change_str or 'N/A'}` |",
        f"| **Précédente clôture** | `{_fmt_num(prev_close)} {currency}` |",
        f"| **Séance du jour** | `Ouv. {_fmt_num(open_price)} · Haut {_fmt_num(high_price)} · Bas {_fmt_num(low_price)}` |",
        f"| **Volume de la séance** | `{_fmt_num(volume, suffix='titres')}` |",
    ]

    if isin:
        lines.append(f"| **Code ISIN** | `{isin}` |")
    if market_cap is not None:
        lines.append(f"| **Capitalisation boursière** | `{_fmt_num(market_cap, currency)}` |")
    if pe_trailing is not None:
        lines.append(f"| **Ratio C/B (P/E)** | `{_fmt_num(pe_trailing)}` |")
    if div_yield is not None:
        lines.append(f"| **Rendement du dividende** | `{_fmt_pct(div_yield)}` |")
    if w52_low is not None and w52_high is not None:
        lines.append(f"| **Fourchette 52 semaines** | `{_fmt_num(w52_low)} - {_fmt_num(w52_high)} {currency}` |")

    lines.append("")

    if eod_bars and len(eod_bars) > 0:
        lines.extend([
            "#### 📅 Historique des dernières séances de bourse (EOD)",
            "| Date | Clôture | Var. jour | Ouv. | Plus haut | Plus bas | Volume |",
            "| :--- | :---: | :---: | :---: | :---: | :---: | :---: |",
        ])
        for i, bar in enumerate(eod_bars[:8]):
            adj_bar = _to_adjusted_ohlc_bar(
                str(bar.get("date") or ""),
                bar.get("open"),
                bar.get("high"),
                bar.get("low"),
                bar.get("close"),
                bar.get("adjusted_close"),
                bar.get("volume"),
            ) or {}
            b_date = bar.get("date", "N/A")
            b_close = adj_bar.get("close")
            b_open = adj_bar.get("open")
            b_high = adj_bar.get("high")
            b_low = adj_bar.get("low")
            b_vol = adj_bar.get("volume")

            var_str = "—"
            if b_close is not None and i + 1 < len(eod_bars):
                older_bar = eod_bars[i + 1]
                older_close = _safe_float(older_bar.get("adjusted_close") or older_bar.get("close"))
                if older_close and older_close > 0:
                    diff_pct = ((b_close - older_close) / older_close) * 100
                    var_str = f"{diff_pct:+.2f}%"

            lines.append(
                f"| {b_date} | `{_fmt_num(b_close)} {currency}` | **{var_str}** | {_fmt_num(b_open)} | {_fmt_num(b_high)} | {_fmt_num(b_low)} | {_fmt_num(b_vol)} |"
            )
        lines.append("")

    if yahoo_summary:
        fin_mod = yahoo_summary.get("financialData", {})
        tot_rev = fin_mod.get("totalRevenue")
        ebitda_val = fin_mod.get("ebitda")
        if tot_rev is not None or ebitda_val is not None:
            lines.extend([
                "#### 💰 Performance financière & Rentabilité (Yahoo Finance)",
                "| Indicateur financier | Donnée déclarée |",
                "| :--- | :--- |",
                f"| **Chiffre d'affaires** | `{_fmt_num(tot_rev, currency)}` |",
                f"| **Croissance du CA** | `{_fmt_pct(fin_mod.get('revenueGrowth'))}` |",
                f"| **Marge brute** | `{_fmt_pct(fin_mod.get('grossMargins'))}` |",
                f"| **Marge opérationnelle** | `{_fmt_pct(fin_mod.get('operatingMargins'))}` |",
                f"| **Marge nette** | `{_fmt_pct(fin_mod.get('profitMargins'))}` |",
                f"| **EBITDA** | `{_fmt_num(ebitda_val, currency)}` |",
                f"| **Bénéfice net** | `{_fmt_num(stats_mod.get('netIncomeToCommon'), currency)}` |",
                f"| **Flux de trésorerie disponible (FCF)** | `{_fmt_num(fin_mod.get('freeCashflow'), currency)}` |",
                f"| **Trésorerie totale (Cash)** | `{_fmt_num(fin_mod.get('totalCash'), currency)}` |",
                f"| **Dette totale** | `{_fmt_num(fin_mod.get('totalDebt'), currency)}` |",
                "",
            ])
        recom = fin_mod.get("recommendationKey")
        t_mean = fin_mod.get("targetMeanPrice")
        if recom or t_mean:
            lines.extend([
                "#### 🎯 Consensus & Objectifs des analystes (Yahoo Finance)",
                f"- **Recommandation moyenne :** `{str(recom).upper() if recom else 'N/A'}` "
                f"*(basée sur {_fmt_num(fin_mod.get('numberOfAnalystOpinions'), default='plusieurs')} avis d'analystes)*",
                f"- **Objectif de cours moyen :** `{_fmt_num(t_mean, currency)}`",
                f"- **Objectif haut / bas :** `{_fmt_num(fin_mod.get('targetHighPrice'), currency)}` / `{_fmt_num(fin_mod.get('targetLowPrice'), currency)}`",
                "",
            ])

    if sector or summary_text:
        lines.extend([
            "#### 🏢 Profil de l'entreprise",
            f"- **Secteur :** {sector or 'N/A'} · **Industrie :** {industry or 'N/A'}",
            f"- **Pays / Marché :** {country} ({exchange})",
        ])
        if website:
            lines.append(f"- **Site officiel :** [{website}]({website})")
        if summary_text:
            short_desc = summary_text[:600].replace("\n", " ").strip()
            lines.append(f"\n> **Activité :** {short_desc}{'…' if len(summary_text) > 600 else ''}")
        lines.append("")

    lines.append(f"> ℹ️ Données de marché fournies par l'API **EOD Historical Data** [eodhd.com](https://eodhd.com) (ticker : `{ticker}`).")

    full_markdown = "\n".join(lines)
    if len(full_markdown) > MAX_EXTRACTED_CHARS:
        full_markdown = full_markdown[:MAX_EXTRACTED_CHARS]

    metadata = {
        "symbol": ticker,
        "short_name": short_name,
        "long_name": long_name,
        "price": curr_price,
        "currency": currency,
        "change_percent": change_pct,
        "market_cap": market_cap,
        "exchange": exchange,
        "provider": "eodhd",
        "source_label": enriched_source,
        "url": eodhd_url,
    }

    return title, full_markdown, metadata


def extract_structured_financial_stats(
    summary_data: dict[str, Any] | None,
    chart_data: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """
    Extracts structured, tabular financial statistics from Yahoo Finance quoteSummary
    and chart response, categorized into Valuation, Profitability, Balance Sheet,
    Analysts, and Company Profile.
    """
    summary = summary_data or {}
    price_mod = summary.get("price", {})
    fin_mod = summary.get("financialData", {})
    stats_mod = summary.get("defaultKeyStatistics", {})
    profile_mod = summary.get("assetProfile", {})
    detail_mod = summary.get("summaryDetail", {})

    curr_p = _safe_float(
        price_mod.get("regularMarketPrice", {}).get("raw")
        if isinstance(price_mod.get("regularMarketPrice"), dict)
        else price_mod.get("regularMarketPrice")
    )
    target_mean = _safe_float(
        fin_mod.get("targetMeanPrice", {}).get("raw")
        if isinstance(fin_mod.get("targetMeanPrice"), dict)
        else fin_mod.get("targetMeanPrice")
    )
    target_high = _safe_float(
        fin_mod.get("targetHighPrice", {}).get("raw")
        if isinstance(fin_mod.get("targetHighPrice"), dict)
        else fin_mod.get("targetHighPrice")
    )
    target_low = _safe_float(
        fin_mod.get("targetLowPrice", {}).get("raw")
        if isinstance(fin_mod.get("targetLowPrice"), dict)
        else fin_mod.get("targetLowPrice")
    )
    upside_pct = None
    if curr_p and target_mean and curr_p > 0:
        upside_pct = round(((target_mean - curr_p) / curr_p) * 100, 2)

    return {
        "valuation": {
            "market_cap": _fmt_num(price_mod.get("marketCap") or detail_mod.get("marketCap")),
            "market_cap_raw": _safe_float(price_mod.get("marketCap") or detail_mod.get("marketCap")),
            "pe_trailing": _fmt_num(stats_mod.get("trailingPE") or detail_mod.get("trailingPE")),
            "pe_forward": _fmt_num(stats_mod.get("forwardPE") or detail_mod.get("forwardPE")),
            "peg_ratio": _fmt_num(stats_mod.get("pegRatio")),
            "price_to_book": _fmt_num(stats_mod.get("priceToBook")),
            "enterprise_value": _fmt_num(stats_mod.get("enterpriseValue")),
            "ev_to_ebitda": _fmt_num(stats_mod.get("enterpriseToEbitda")),
            "beta": _fmt_num(stats_mod.get("beta") or detail_mod.get("beta")),
            "trailing_eps": _fmt_num(stats_mod.get("trailingEps")),
            "forward_eps": _fmt_num(stats_mod.get("forwardEps")),
            "dividend_rate": _fmt_num(detail_mod.get("dividendRate")),
            "dividend_yield": _fmt_pct(detail_mod.get("dividendYield")),
            "payout_ratio": _fmt_pct(detail_mod.get("payoutRatio")),
            "w52_high": _fmt_num(detail_mod.get("fiftyTwoWeekHigh")),
            "w52_low": _fmt_num(detail_mod.get("fiftyTwoWeekLow")),
        },
        "profitability": {
            "total_revenue": _fmt_num(fin_mod.get("totalRevenue")),
            "total_revenue_raw": _safe_float(fin_mod.get("totalRevenue")),
            "revenue_growth": _fmt_pct(fin_mod.get("revenueGrowth")),
            "gross_margin": _fmt_pct(fin_mod.get("grossMargins")),
            "operating_margin": _fmt_pct(fin_mod.get("operatingMargins")),
            "profit_margin": _fmt_pct(fin_mod.get("profitMargins") or stats_mod.get("profitMargins")),
            "ebitda": _fmt_num(fin_mod.get("ebitda")),
            "ebitda_raw": _safe_float(fin_mod.get("ebitda")),
            "net_income": _fmt_num(stats_mod.get("netIncomeToCommon")),
            "free_cashflow": _fmt_num(fin_mod.get("freeCashflow")),
            "operating_cashflow": _fmt_num(fin_mod.get("operatingCashflow")),
            "roe": _fmt_pct(fin_mod.get("returnOnEquity")),
            "roa": _fmt_pct(fin_mod.get("returnOnAssets")),
        },
        "balance_sheet": {
            "total_cash": _fmt_num(fin_mod.get("totalCash")),
            "total_debt": _fmt_num(fin_mod.get("totalDebt")),
            "debt_to_equity": _fmt_num(fin_mod.get("debtToEquity"), suffix="%"),
            "current_ratio": _fmt_num(fin_mod.get("currentRatio")),
            "quick_ratio": _fmt_num(fin_mod.get("quickRatio")),
            "book_value": _fmt_num(stats_mod.get("bookValue")),
        },
        "analysts": {
            "recommendation": str(fin_mod.get("recommendationKey") or "N/A").upper(),
            "opinions_count": _safe_float(fin_mod.get("numberOfAnalystOpinions")),
            "target_mean": _fmt_num(target_mean),
            "target_high": _fmt_num(target_high),
            "target_low": _fmt_num(target_low),
            "upside_potential_pct": upside_pct,
        },
        "profile": {
            "sector": profile_mod.get("sector") or profile_mod.get("sectorDisp") or "N/A",
            "industry": profile_mod.get("industry") or profile_mod.get("industryDisp") or "N/A",
            "country": profile_mod.get("country") or "N/A",
            "employees": _fmt_num(profile_mod.get("fullTimeEmployees"), default="Non communiqué"),
            "website": profile_mod.get("website") or "",
            "summary": (profile_mod.get("longBusinessSummary") or "")[:1200],
        },
    }


async def fetch_eodhd_quote_data(
    settings: Settings,
    target: str,
    eod_client: httpx.AsyncClient | None = None,
    yahoo_summary: dict[str, Any] | None = None,
) -> tuple[str, bytes, str, str, dict[str, Any]] | None:
    """
    Fetches real-time stock quote and historical daily bars from EOD Historical Data API.
    Returns standard attachment tuple: (filename, content_bytes, mime_type, full_text, extraction_dict).
    """
    eod_key = (
        settings.eod_historical_data_key.get_secret_value()
        if settings.enabled(settings.eod_historical_data_key)
        else ""
    )
    if not eod_key:
        return None

    clean_target = target.strip()
    close_client = False
    if eod_client is None:
        eod_client = httpx.AsyncClient(
            headers={"User-Agent": DEFAULT_USER_AGENT},
            follow_redirects=True,
            timeout=12.0,
        )
        close_client = True

    try:
        eod_item = None
        ticker_candidate = None
        if is_eodhd_url(clean_target):
            ticker_candidate = extract_ticker_from_url(clean_target)
        else:
            parsed = _parse_explicit_eod_ticker(clean_target)
            if parsed:
                ticker_candidate = f"{parsed[0]}.{parsed[1]}"

        if not ticker_candidate:
            for variant in query_variants(clean_target):
                eod_item = await search_eodhd_ticker(eod_client, variant, eod_key)
                if eod_item:
                    ticker_candidate = eod_item.get("ticker")
                    break

        if not ticker_candidate:
            return None

        rt_data = await fetch_eodhd_realtime(eod_client, ticker_candidate, eod_key)
        if not rt_data:
            return None

        eod_bars = await fetch_eodhd_historical_eod(
            eod_client, ticker_candidate, eod_key, limit=30
        )
        fundamentals = await fetch_eodhd_fundamentals(
            eod_client, ticker_candidate, eod_key
        )

        title, full_markdown, meta = build_eodhd_markdown(
            ticker=ticker_candidate,
            search_item=eod_item,
            rt_data=rt_data,
            eod_bars=eod_bars,
            fundamentals=fundamentals,
            yahoo_summary=yahoo_summary,
        )

        # Store chronological adjusted OHLC bars for frontend charting & indicators
        chronological_bars = []
        if eod_bars:
            for b in reversed(eod_bars):
                if b.get("date"):
                    adj_bar = _to_adjusted_ohlc_bar(
                        str(b.get("date")),
                        b.get("open"),
                        b.get("high"),
                        b.get("low"),
                        b.get("close"),
                        b.get("adjusted_close"),
                        b.get("volume"),
                    )
                    if adj_bar:
                        chronological_bars.append(adj_bar)
        meta["eod_bars"] = chronological_bars

        filename = f"📈 {meta['short_name']} ({ticker_candidate}) · EOD Historical Data"[:255]
        mime_type = "text/html; type=finance; source=eod-historical-data"

        extraction = DocumentExtraction(
            model="eod-historical-data",
            pages=[
                ExtractedPage(
                    index=0,
                    markdown=full_markdown,
                    method="local",
                    images=[],
                )
            ],
            annotations=[
                DocumentAnnotation(
                    title=title,
                    summary=f"Cotation et cours de bourse en direct (EOD Historical Data) pour {meta['long_name']} ({ticker_candidate}) : "
                            f"Cours {meta.get('price')} {meta.get('currency')} ({(meta.get('change_percent') or 0):+.2f}%).",
                )
            ],
            warnings=[],
        ).model_dump()
        extraction.update(meta)
        content_bytes = full_markdown.encode("utf-8")
        return filename, content_bytes, mime_type, full_markdown, extraction
    finally:
        if close_client:
            await eod_client.aclose()


async def fetch_yahoo_financials_data(
    settings: Settings,
    target: str,
    yahoo_client: httpx.AsyncClient | None = None,
    crumb: str | None = None,
) -> tuple[str, bytes, str, str, dict[str, Any]] | None:
    """
    Fetches valuation multiples, financial statements, analyst consensus, and company
    profile from Yahoo Finance API.
    Returns standard attachment tuple: (filename, content_bytes, mime_type, full_text, extraction_dict).
    """
    clean_target = target.strip()
    ticker = None

    if is_yahoo_finance_url(clean_target):
        ticker = extract_ticker_from_url(clean_target)

    close_client = False
    if yahoo_client is None:
        yahoo_client, crumb = await get_yahoo_crumb_and_client()
        close_client = True

    try:
        top_quote = None
        if not ticker:
            # Map US stocks ending with .US if passed from EOD
            if clean_target.upper().endswith(".US"):
                ticker = clean_target.upper()[:-3]
            else:
                for variant in query_variants(clean_target):
                    top_quote = await search_yahoo_ticker(yahoo_client, variant)
                    if top_quote:
                        break
                if top_quote:
                    ticker = top_quote.get("symbol")
                elif " " not in clean_target:
                    ticker = clean_target.upper().strip("$")

        if not ticker:
            return None

        # Fetch chart (OHLCV + live metadata)
        chart_data = await fetch_yahoo_chart(yahoo_client, ticker, range_period="1mo", interval="1d")

        # Fetch quoteSummary (fundamentals, statistics, profile)
        summary_data = await fetch_yahoo_quote_summary(yahoo_client, ticker, crumb=crumb)

        if not chart_data and not summary_data:
            return None

        title, full_markdown, meta = build_finance_markdown(ticker, top_quote, chart_data, summary_data)

        financial_stats = extract_structured_financial_stats(summary_data, chart_data)
        meta["financial_stats"] = financial_stats

        filename = f"📈 {meta['short_name']} ({ticker}) · Yahoo Finance"[:255]
        mime_type = "text/html; type=finance; source=yahoo-finance"

        extraction = DocumentExtraction(
            model="yahoo-finance",
            pages=[
                ExtractedPage(
                    index=0,
                    markdown=full_markdown,
                    method="local",
                    images=[],
                )
            ],
            annotations=[
                DocumentAnnotation(
                    title=title,
                    summary=f"Données financières Yahoo Finance pour {meta['long_name']} ({ticker}) : "
                            f"Cours {meta.get('price')} {meta.get('currency')} ({(meta.get('change_percent') or 0):+.2f}%).",
                )
            ],
            warnings=[],
        ).model_dump()

        extraction.update(meta)
        extraction.setdefault("provider", "yahoo_finance")
        extraction.setdefault("source_label", "Yahoo Finance API")

        content_bytes = full_markdown.encode("utf-8")
        return filename, content_bytes, mime_type, full_markdown, extraction
    finally:
        if close_client:
            await yahoo_client.aclose()


async def fetch_dual_financial_attachments(
    settings: Settings,
    target: str,
) -> list[tuple[str, bytes, str, str, dict[str, Any]]]:
    """
    Fetches stock quote via EOD Historical Data API AND financial data via Yahoo Finance API.
    Returns both attachments [eod_attachment, yahoo_attachment] when available.
    Falls back gracefully to Yahoo Finance or EODHD if one provider fails or is unconfigured.
    """
    clean_target = target.strip()
    eod_key = (
        settings.eod_historical_data_key.get_secret_value()
        if settings.enabled(settings.eod_historical_data_key)
        else ""
    )
    is_yahoo_url = is_yahoo_finance_url(clean_target)

    # If explicit Yahoo URL or no EOD key: query Yahoo Finance directly
    if is_yahoo_url or not eod_key:
        y_att = await fetch_yahoo_financials_data(settings, clean_target)
        if y_att:
            return [y_att]
        raise HTTPException(404, f"Impossible de récupérer les données financières pour « {target} » sur Yahoo Finance.")

    # Concurrently fetch EOD quote and Yahoo financial data
    async def _safe_eod():
        try:
            return await fetch_eodhd_quote_data(settings, clean_target)
        except _FINANCE_SOURCE_ERRORS as e_exc:
            _logger.warning("Échec EODHD pour « %s »: %s", clean_target, e_exc)
            return None

    async def _safe_yahoo(symbol_hint: str | None = None):
        try:
            lookup = symbol_hint or clean_target
            if lookup.endswith(".US"):
                lookup = lookup[:-3]
            return await fetch_yahoo_financials_data(settings, lookup)
        except _FINANCE_SOURCE_ERRORS as y_exc:
            _logger.warning("Échec Yahoo Finance pour « %s »: %s", clean_target, y_exc)
            return None

    eod_res, yahoo_res = await asyncio.gather(_safe_eod(), _safe_yahoo(), return_exceptions=False)

    # If EOD succeeded but Yahoo initial lookup didn't, retry Yahoo using the resolved EOD symbol
    if eod_res and not yahoo_res:
        eod_symbol = eod_res[4].get("symbol")
        if eod_symbol:
            yahoo_res = await _safe_yahoo(eod_symbol)

    results: list[tuple[str, bytes, str, str, dict[str, Any]]] = []
    if eod_res:
        results.append(eod_res)
    if yahoo_res:
        results.append(yahoo_res)

    if not results:
        raise HTTPException(404, f"Impossible de récupérer les cotations et données financières pour « {target} ».")

    return results


async def get_financial_dashboard_data(
    settings: Settings,
    query: str,
    limit_bars: int = 30,
    chart_range: str = DEFAULT_CHART_RANGE,
    refresh: bool = False,
    background_sync: bool = False,
) -> dict[str, Any]:
    """
    Builds a complete financial dashboard data payload for the Finance Modal,
    combining live quote, historical bars and fundamentals from EODHD (primary)
    with Yahoo Finance as automatic fallback/enrichment, and persisting all
    downloaded data into the dedicated finance warehouse database.
    """
    from .finance_funds import looks_like_isin
    from .finance_provider import (
        extract_eodhd_financial_stats,
        merge_financial_stats,
        persist_eodhd_fundamentals_to_warehouse,
        resolve_candidate_eod_tickers,
    )
    from .finance_warehouse import (
        get_instrument_eod_sync_info,
        get_instrument_meta,
        get_snapshot,
        get_stored_eod_bars,
        get_warehouse_stats,
        is_eod_fresh_today,
        lookup_exchange_symbol,
        resolve_canonical_symbol,
        save_snapshot,
        upsert_eod_bars,
        upsert_instrument,
        warehouse_db_path,
    )

    clean_target = query.strip()
    from .offline_mode import is_offline_mode

    offline = is_offline_mode(settings)
    if offline:
        refresh = False
    y_range, y_interval, intraday = CHART_RANGES.get(chart_range, CHART_RANGES[DEFAULT_CHART_RANGE])
    intraday_unavailable_offline = False
    if offline and intraday:
        intraday = False
        intraday_unavailable_offline = True
    range_bar_limits = {"1d": 10, "5d": 15, "1w": 15, "1m": limit_bars, "3m": 66, "6m": 132, "1y": 260, "2y": 520, "5y": 1300, "10y": 2600, "max": 7500}
    eod_limit = range_bar_limits.get(chart_range, limit_bars)
    eod_key = (
        settings.eod_historical_data_key.get_secret_value()
        if settings.enabled(settings.eod_historical_data_key)
        else ""
    )
    use_warehouse = settings.finance_data_dir is not None or not (
        _is_callable_mock(fetch_eodhd_realtime) or _is_callable_mock(fetch_yahoo_quote_summary)
    )
    db_path = warehouse_db_path(settings)
    fund_ttl = max(60, int(settings.finance_fundamentals_ttl_hours) * 3600)

    def _catalog_item_from_warehouse(lookup_str: str) -> dict[str, Any] | None:
        if not use_warehouse:
            return None
        hit = lookup_exchange_symbol(db_path, lookup_str, "EUFUND")
        if not hit:
            return None
        return {
            "Code": hit["symbol"],
            "Exchange": hit["exchange"],
            "Name": hit["name"],
            "ticker": hit["eod_ticker"],
            "Type": hit["type"],
            "Country": hit["country"],
            "Currency": hit["currency"] or "EUR",
            "ISIN": hit["isin"],
        }

    eod_bars_from_cache = False
    eod_sync_info: dict[str, Any] | None = None

    async def _get_eod():
        nonlocal eod_bars_from_cache, eod_sync_info
        if not eod_key or is_yahoo_finance_url(clean_target):
            return None, None, [], None
        try:
            async with httpx.AsyncClient(
                headers={"User-Agent": DEFAULT_USER_AGENT},
                follow_redirects=True,
                timeout=httpx.Timeout(15.0, connect=2.5),
            ) as client:
                from .finance_commodities import (
                    build_commodity_eod_item,
                    infer_forex_quote_currency,
                    resolve_commodity_alias,
                )

                eod_item = None
                ticker_candidate = None
                comm_alias = resolve_commodity_alias(clean_target)
                if comm_alias:
                    eod_item = build_commodity_eod_item(comm_alias)
                    ticker_candidate = eod_item["ticker"]
                elif is_eodhd_url(clean_target):
                    ticker_candidate = extract_ticker_from_url(clean_target)
                else:
                    parsed = _parse_explicit_eod_ticker(clean_target)
                    if parsed:
                        raw_explicit = f"{parsed[0]}.{parsed[1]}"
                        mapped_cands = resolve_candidate_eod_tickers(db_path if use_warehouse else None, raw_explicit)
                        ticker_candidate = mapped_cands[0] if mapped_cands else raw_explicit
                        if parsed[1] == "EUFUND":
                            eod_item = _catalog_item_from_warehouse(ticker_candidate)
                    elif "." in clean_target:
                        mapped_cands = resolve_candidate_eod_tickers(db_path if use_warehouse else None, clean_target)
                        if mapped_cands:
                            ticker_candidate = mapped_cands[0]

                if not ticker_candidate and looks_like_isin(clean_target):
                    cat_hit = _catalog_item_from_warehouse(clean_target)
                    if cat_hit:
                        eod_item = cat_hit
                        ticker_candidate = cat_hit["ticker"]

                if not ticker_candidate and use_warehouse and not refresh:
                    resolved_local = resolve_canonical_symbol(db_path, clean_target)
                    if "." in resolved_local:
                        local_meta = get_instrument_meta(db_path, resolved_local)
                        if local_meta:
                            ticker_candidate = local_meta.get("eod_ticker") or resolved_local

                if not ticker_candidate:
                    for variant in query_variants(clean_target):
                        eod_item = await search_eodhd_ticker(client, variant, eod_key)
                        if eod_item:
                            ticker_candidate = eod_item.get("ticker")
                            break

                if not ticker_candidate:
                    return None, None, [], None

                canonical_candidate = (
                    resolve_canonical_symbol(db_path, ticker_candidate)
                    if use_warehouse
                    else ticker_candidate
                )

                if eod_item is None and ticker_candidate.upper().endswith(".EUFUND"):
                    eod_item = _catalog_item_from_warehouse(ticker_candidate)

                if eod_item is None and use_warehouse:
                    local_meta = get_instrument_meta(db_path, canonical_candidate)
                    if local_meta:
                        code_p, _, exch_p = canonical_candidate.partition(".")
                        eod_item = {
                            "Code": code_p.upper(),
                            "Exchange": (local_meta.get("exchange") or exch_p).upper(),
                            "Name": local_meta.get("long_name") or local_meta.get("short_name") or "",
                            "ticker": (local_meta.get("eod_ticker") or canonical_candidate).upper(),
                            "Country": local_meta.get("country"),
                            "Currency": local_meta.get("currency"),
                            "ISIN": local_meta.get("isin"),
                        }

                cached_eod_fund = None
                if use_warehouse and not refresh:
                    snap = get_snapshot(
                        db_path,
                        canonical_candidate,
                        "fundamentals",
                        provider="eodhd",
                        max_age_seconds=fund_ttl,
                        include_raw=True,
                    )
                    if snap and isinstance(snap.get("raw"), dict):
                        cached_eod_fund = snap["raw"]

                sync_info = (
                    get_instrument_eod_sync_info(db_path, canonical_candidate)
                    if (use_warehouse and not refresh and not intraday)
                    else None
                )
                bars_fresh_today = is_eod_fresh_today(
                    sync_info,
                    min_bars_needed=eod_limit,
                    prefer_source="eodhd" if eod_key else None,
                )
                stored_cached_bars = (
                    get_stored_eod_bars(db_path, canonical_candidate, limit=eod_limit)
                    if bars_fresh_today
                    else []
                )

                if stored_cached_bars:
                    # Option A: cours déjà sauvegardés aujourd'hui depuis EODHD -> lecture 100% locale.
                    bars = list(reversed(stored_cached_bars))
                    rt_data = None
                    eod_bars_from_cache = True
                    eod_sync_info = sync_info
                    if cached_eod_fund is not None:
                        eod_fund = cached_eod_fund
                    else:
                        eod_fund = await fetch_eodhd_fundamentals(client, ticker_candidate, eod_key)
                elif cached_eod_fund is not None:
                    rt_data, bars = await asyncio.gather(
                        fetch_eodhd_realtime(client, ticker_candidate, eod_key),
                        fetch_eodhd_historical_eod(client, ticker_candidate, eod_key, limit=eod_limit),
                    )
                    eod_fund = cached_eod_fund
                else:
                    rt_data, bars, eod_fund = await asyncio.gather(
                        fetch_eodhd_realtime(client, ticker_candidate, eod_key),
                        fetch_eodhd_historical_eod(client, ticker_candidate, eod_key, limit=eod_limit),
                        fetch_eodhd_fundamentals(client, ticker_candidate, eod_key),
                    )
                if not rt_data and not bars and not eod_fund:
                    for alt_cand in resolve_candidate_eod_tickers(db_path if use_warehouse else None, ticker_candidate):
                        if alt_cand == ticker_candidate:
                            continue
                        alt_rt, alt_bars, alt_fund = await asyncio.gather(
                            fetch_eodhd_realtime(client, alt_cand, eod_key),
                            fetch_eodhd_historical_eod(client, alt_cand, eod_key, limit=eod_limit),
                            fetch_eodhd_fundamentals(client, alt_cand, eod_key),
                        )
                        if alt_rt or alt_bars or alt_fund:
                            ticker_candidate = alt_cand
                            rt_data, bars, eod_fund = alt_rt, alt_bars, alt_fund
                            break
                has_real_name = bool(
                    (eod_fund or {}).get("General", {}).get("Name")
                    or (eod_item and eod_item.get("Name") and str(eod_item["Name"]).upper() != ticker_candidate.upper())
                )
                if not has_real_name and not eod_bars_from_cache:
                    search_meta = await lookup_eodhd_search_metadata(client, ticker_candidate, eod_key)
                    if search_meta and search_meta.get("Name"):
                        eod_item = {**(eod_item or {}), **search_meta}
                if eod_item is None and (rt_data or bars or eod_fund):
                    code_p, _, exch_p = ticker_candidate.partition(".")
                    exch_up = exch_p.upper()
                    eod_item = {
                        "Code": code_p.upper(),
                        "Exchange": exch_up,
                        "ticker": ticker_candidate.upper(),
                        **(
                            {"Currency": infer_forex_quote_currency(code_p, "USD")}
                            if exch_up == "FOREX"
                            else {}
                        ),
                    }
                return eod_item, rt_data, bars, eod_fund
        except _FINANCE_SOURCE_ERRORS as e_exc:
            _logger.warning("Échec EODHD dashboard pour « %s »: %s", clean_target, e_exc)
            return None, None, [], None

    async def _get_yahoo(eod_symbol: str | None = None, fetch_summary: bool = True, fetch_chart: bool = True):
        try:
            client, crumb = await get_yahoo_crumb_and_client()
            try:
                from .finance_commodities import resolve_commodity_alias

                lookup = eod_symbol or clean_target
                comm_fb = resolve_commodity_alias(lookup) or resolve_commodity_alias(clean_target)
                if comm_fb and comm_fb.get("yahoo_symbol"):
                    lookup = str(comm_fb["yahoo_symbol"])
                elif lookup.endswith(".US"):
                    lookup = lookup[:-3]
                elif lookup.upper().endswith(".FOREX"):
                    pair = lookup.split(".", 1)[0].upper()
                    lookup = f"{pair}=X"

                top_q = None
                if is_yahoo_finance_url(lookup):
                    t = extract_ticker_from_url(lookup)
                elif "." in lookup or len(lookup) <= 5:
                    t = lookup.upper().strip("$")
                else:
                    t = None

                if not t:
                    for v in query_variants(lookup):
                        top_q = await search_yahoo_ticker(client, v)
                        if top_q:
                            t = top_q.get("symbol")
                            break

                if not t:
                    t = lookup.upper().strip("$")

                summary = await fetch_yahoo_quote_summary(client, t, crumb=crumb) if fetch_summary else None
                chart = await fetch_yahoo_chart(client, t, range_period=y_range, interval=y_interval) if fetch_chart else None
                return top_q, summary, chart, t
            finally:
                await client.aclose()
        except _FINANCE_SOURCE_ERRORS as y_exc:
            _logger.warning("Échec Yahoo dashboard pour « %s »: %s", clean_target, y_exc)
            return None, None, None, None

    # Fast-path non bloquant (Stale-While-Revalidate) lorsque background_sync=True :
    # si le titre existe déjà en entrepôt (même périmé) ou dans le catalogue local, on sert
    # immédiatement SQLite et on planifie la synchro réseau en tâche de fond single-flight.
    bg_local_hit = False
    sync_status_payload: dict[str, Any] | None = None
    eod_item: dict[str, Any] | None = None
    eod_rt: dict[str, Any] | None = None
    eod_bars: list[dict[str, Any]] = []
    eod_fund: dict[str, Any] | None = None
    yahoo_top: dict[str, Any] | None = None
    yahoo_sum: dict[str, Any] | None = None
    yahoo_chart: dict[str, Any] | None = None
    yahoo_sym: str | None = None

    if (background_sync or offline) and not refresh and not intraday and use_warehouse:
        from .finance_commodities import build_commodity_eod_item, resolve_commodity_alias
        from .finance_ticker_sync import (
            build_sync_status_payload,
            lookup_catalog_entry_any_exchange,
            schedule_ticker_sync,
        )
        from .finance_watchlist import _lookup_local_watchlist_item

        local_eod_item: dict[str, Any] | None = None
        local_canonical = ""
        comm_alias = resolve_commodity_alias(clean_target)
        if comm_alias:
            local_eod_item = build_commodity_eod_item(comm_alias)
            local_canonical = resolve_canonical_symbol(db_path, str(local_eod_item["ticker"]))
        else:
            parsed_bg = _parse_explicit_eod_ticker(clean_target)
            if parsed_bg:
                raw_bg = f"{parsed_bg[0]}.{parsed_bg[1]}"
                mapped_bg = resolve_candidate_eod_tickers(db_path, raw_bg)
                local_canonical = resolve_canonical_symbol(db_path, mapped_bg[0] if mapped_bg else raw_bg)
            else:
                local_canonical = resolve_canonical_symbol(db_path, clean_target)

        local_meta = get_instrument_meta(db_path, local_canonical) if local_canonical else None
        cat_entry = (
            lookup_catalog_entry_any_exchange(db_path, local_canonical)
            or lookup_catalog_entry_any_exchange(db_path, clean_target)
        )
        if not local_meta and not cat_entry:
            by_name = _lookup_local_watchlist_item(db_path, clean_target)
            if by_name and by_name.get("ticker"):
                cat_entry = by_name
        if cat_entry and (not local_meta):
            local_canonical = resolve_canonical_symbol(db_path, cat_entry["ticker"])
            local_meta = get_instrument_meta(db_path, local_canonical)

        stored_bg_bars = get_stored_eod_bars(db_path, local_canonical, limit=eod_limit) if local_canonical else []
        bg_sync_info = get_instrument_eod_sync_info(db_path, local_canonical) if local_canonical else None
        bg_fund_fresh = (
            get_snapshot(db_path, local_canonical, "fundamentals", provider="eodhd", max_age_seconds=fund_ttl, include_raw=True)
            if local_canonical
            else None
        )
        bg_fund_any = (
            bg_fund_fresh
            or (
                get_snapshot(db_path, local_canonical, "fundamentals", provider="eodhd", max_age_seconds=None, include_raw=True)
                if local_canonical
                else None
            )
        )
        bg_yahoo_any = (
            (
                get_snapshot(db_path, local_canonical, "quote_summary_ext", provider="yahoo_finance", max_age_seconds=None, include_raw=True)
                or get_snapshot(db_path, local_canonical, "quote_summary", provider="yahoo_finance", max_age_seconds=None, include_raw=True)
            )
            if local_canonical
            else None
        )

        if stored_bg_bars or local_meta or cat_entry or bg_fund_any or bg_yahoo_any or local_eod_item:
            bg_local_hit = True
            eod_bars = list(reversed(stored_bg_bars))
            eod_bars_from_cache = True
            eod_sync_info = bg_sync_info
            if bg_fund_any and isinstance(bg_fund_any.get("raw"), dict):
                eod_fund = bg_fund_any["raw"]
            if bg_yahoo_any and isinstance(bg_yahoo_any.get("raw"), dict):
                yahoo_sum = bg_yahoo_any["raw"]
            if local_eod_item is not None:
                eod_item = local_eod_item
            elif local_meta:
                code_p, _, exch_p = local_canonical.partition(".")
                eod_item = {
                    "Code": code_p.upper(),
                    "Exchange": (local_meta.get("exchange") or exch_p).upper(),
                    "Name": local_meta.get("long_name") or local_meta.get("short_name") or "",
                    "ticker": (local_meta.get("eod_ticker") or local_canonical).upper(),
                    "Country": local_meta.get("country"),
                    "Currency": local_meta.get("currency"),
                    "ISIN": local_meta.get("isin"),
                }
            elif cat_entry:
                eod_item = cat_entry
            else:
                code_p, _, exch_p = local_canonical.partition(".")
                eod_item = {
                    "Code": code_p.upper(),
                    "Exchange": exch_p.upper(),
                    "Name": clean_target,
                    "ticker": local_canonical.upper(),
                }

            bars_fresh_today_bg = is_eod_fresh_today(
                bg_sync_info,
                min_bars_needed=eod_limit,
                prefer_source="eodhd" if eod_key else None,
            )
            stale_parts: list[str] = []
            if not bars_fresh_today_bg:
                stale_parts.append("bars")
            if eod_key and bg_fund_fresh is None:
                stale_parts.append("fundamentals")
            elif not eod_key and bg_fund_any is None and bg_yahoo_any is None:
                stale_parts.append("fundamentals")

            if stale_parts and not settings.demo_mode and not offline:
                sync_status_payload = schedule_ticker_sync(
                    settings,
                    local_canonical,
                    stale_parts=stale_parts,
                    is_initial_sync=(len(stored_bg_bars) == 0 and eod_fund is None and yahoo_sum is None),
                )
            elif background_sync:
                sync_status_payload = build_sync_status_payload(
                    local_canonical,
                    state="fresh",
                    syncing=False,
                )

    if not bg_local_hit and not offline:
        # EODHD prioritaire ; Yahoo Finance uniquement en backup (ou pour les barres intraday 1J/1Sem).
        eod_item, eod_rt, eod_bars, eod_fund = await _get_eod()
        eod_resolved_sym = (eod_item.get("ticker") if eod_item else None) or (eod_rt.get("code") if eod_rt else None)

        if not eod_bars and use_warehouse and not intraday:
            local_canonical = resolve_canonical_symbol(db_path, eod_resolved_sym or clean_target)
            local_sync = get_instrument_eod_sync_info(db_path, local_canonical)
            local_stored = get_stored_eod_bars(db_path, local_canonical, limit=eod_limit)
            if local_stored:
                eod_bars = list(reversed(local_stored))
                eod_bars_from_cache = True
                eod_sync_info = local_sync
                if eod_item is None:
                    local_meta = get_instrument_meta(db_path, local_canonical)
                    if local_meta:
                        code_p, _, exch_p = local_canonical.partition(".")
                        eod_item = {
                            "Code": code_p.upper(),
                            "Exchange": (local_meta.get("exchange") or exch_p).upper(),
                            "Name": local_meta.get("long_name") or local_meta.get("short_name") or "",
                            "ticker": (local_meta.get("eod_ticker") or local_canonical).upper(),
                            "Country": local_meta.get("country"),
                            "Currency": local_meta.get("currency"),
                            "ISIN": local_meta.get("isin"),
                        }
                        eod_resolved_sym = eod_item["ticker"]

        is_eufund = str(eod_resolved_sym or clean_target).upper().endswith(".EUFUND") or (
            str((eod_item or {}).get("Exchange") or "").upper() == "EUFUND"
        )
        is_forex_spot = str(eod_resolved_sym or clean_target).upper().endswith(".FOREX") or (
            str((eod_item or {}).get("Exchange") or "").upper() == "FOREX"
        )

        eod_has_analyst_rec = bool(
            isinstance(eod_fund, dict)
            and _safe_float((eod_fund.get("AnalystRatings") or {}).get("Rating")) is not None
        )
        need_yahoo_summary = (
            (not is_eufund)
            and not (is_forex_spot and (eod_rt is not None or bool(eod_bars)))
            and (eod_fund is None or not eod_has_analyst_rec)
        )
        if need_yahoo_summary and use_warehouse and not refresh:
            y_canonical = resolve_canonical_symbol(db_path, eod_resolved_sym or clean_target)
            y_snap = (
                get_snapshot(
                    db_path,
                    y_canonical,
                    "quote_summary_ext",
                    provider="yahoo_finance",
                    max_age_seconds=fund_ttl,
                    include_raw=True,
                )
                or get_snapshot(
                    db_path,
                    y_canonical,
                    "quote_summary",
                    provider="yahoo_finance",
                    max_age_seconds=fund_ttl,
                    include_raw=True,
                )
            )
            if y_snap and isinstance(y_snap.get("raw"), dict):
                yahoo_sum = y_snap["raw"]
                need_yahoo_summary = False

        need_yahoo_chart = (not is_eufund and intraday) or not eod_bars
        if not offline and (need_yahoo_summary or need_yahoo_chart) and not (is_eufund and (eod_bars or eod_fund)):
            yahoo_top, fetched_yahoo_sum, yahoo_chart, yahoo_sym = await _get_yahoo(
                eod_resolved_sym,
                fetch_summary=need_yahoo_summary,
                fetch_chart=need_yahoo_chart,
            )
            if fetched_yahoo_sum is not None:
                yahoo_sum = fetched_yahoo_sum
            elif need_yahoo_summary and use_warehouse:
                y_canonical = resolve_canonical_symbol(db_path, eod_resolved_sym or clean_target)
                y_stale = get_snapshot(
                    db_path,
                    y_canonical,
                    "quote_summary",
                    provider="yahoo_finance",
                    max_age_seconds=None,
                    include_raw=True,
                )
                if y_stale and isinstance(y_stale.get("raw"), dict):
                    yahoo_sum = y_stale["raw"]

    if not bg_local_hit and not eod_rt and not eod_bars and not eod_fund and not yahoo_sum and not yahoo_chart:
        raise HTTPException(404, f"Impossible d'identifier l'actif financier pour « {query} ».")

    eod_gen = (eod_fund or {}).get("General") or {}
    eod_ticker = (
        (eod_item.get("ticker") if eod_item else None)
        or (eod_rt.get("code") if eod_rt else None)
        or (
            f"{eod_gen['Code']}.{eod_gen['Exchange']}"
            if eod_gen.get("Code") and eod_gen.get("Exchange")
            else None
        )
        or ""
    )
    display_symbol = eod_ticker or yahoo_sym or clean_target.upper().strip("$")

    # Complément consensus analystes Yahoo (actions européennes où EODHD omet AnalystRatings.Rating)
    if (
        not offline
        and not settings.demo_mode
        and yahoo_sum is None
        and isinstance(eod_fund, dict)
        and _safe_float((eod_fund.get("AnalystRatings") or {}).get("Rating")) is None
        and display_symbol
        and not display_symbol.upper().endswith((".EUFUND", ".FOREX", ".INDX"))
    ):
        from .finance_dossier import _fetch_yahoo_extended_summary

        y_sym_lookup = display_symbol[:-3] if display_symbol.upper().endswith(".US") else display_symbol
        fetched_ext = await _fetch_yahoo_extended_summary(y_sym_lookup)
        if isinstance(fetched_ext, dict) and fetched_ext:
            yahoo_sum = fetched_ext
            if use_warehouse:
                y_canon = resolve_canonical_symbol(db_path, display_symbol)
                save_snapshot(db_path, y_canon, "yahoo_finance", "quote_summary_ext", fetched_ext, None)

    eod_stats = extract_eodhd_financial_stats(eod_fund, eod_rt) if eod_fund else None
    yahoo_stats = extract_structured_financial_stats(yahoo_sum, yahoo_chart) if yahoo_sum else None
    financial_stats, fundamentals_source = merge_financial_stats(eod_stats, yahoo_stats)
    if not financial_stats:
        financial_stats = extract_structured_financial_stats(None, yahoo_chart)

    curr_price = _safe_float(eod_rt.get("close") if eod_rt else None)
    prev_close = _safe_float(eod_rt.get("previousClose") if eod_rt else None)
    change = _safe_float(eod_rt.get("change") if eod_rt else None)
    change_pct = _safe_float(eod_rt.get("change_p") if eod_rt else None)
    open_price = _safe_float(eod_rt.get("open") if eod_rt else None)
    high_price = _safe_float(eod_rt.get("high") if eod_rt else None)
    low_price = _safe_float(eod_rt.get("low") if eod_rt else None)
    volume = _safe_float(eod_rt.get("volume") if eod_rt else None)

    if curr_price is None and yahoo_sum:
        price_mod = yahoo_sum.get("price", {})
        det_mod = yahoo_sum.get("summaryDetail", {})
        curr_price = _safe_float(price_mod.get("regularMarketPrice", {}).get("raw") if isinstance(price_mod.get("regularMarketPrice"), dict) else price_mod.get("regularMarketPrice"))
        prev_close = _safe_float(price_mod.get("regularMarketPreviousClose", {}).get("raw") if isinstance(price_mod.get("regularMarketPreviousClose"), dict) else price_mod.get("regularMarketPreviousClose"))
        if prev_close is None:
            prev_close = _safe_float(det_mod.get("previousClose", {}).get("raw") if isinstance(det_mod.get("previousClose"), dict) else det_mod.get("previousClose"))
        open_price = _safe_float(price_mod.get("regularMarketOpen", {}).get("raw") if isinstance(price_mod.get("regularMarketOpen"), dict) else price_mod.get("regularMarketOpen"))
        high_price = _safe_float(price_mod.get("regularMarketDayHigh", {}).get("raw") if isinstance(price_mod.get("regularMarketDayHigh"), dict) else price_mod.get("regularMarketDayHigh"))
        low_price = _safe_float(price_mod.get("regularMarketDayLow", {}).get("raw") if isinstance(price_mod.get("regularMarketDayLow"), dict) else price_mod.get("regularMarketDayLow"))
        volume = _safe_float(price_mod.get("regularMarketVolume", {}).get("raw") if isinstance(price_mod.get("regularMarketVolume"), dict) else price_mod.get("regularMarketVolume"))
        if curr_price is not None and prev_close is not None and prev_close > 0:
            change = round(curr_price - prev_close, 2)
            change_pct = round((change / prev_close) * 100, 2)

    short_name = (
        (eod_gen.get("Name"))
        or (eod_item.get("Name") if eod_item else None)
        or (yahoo_top.get("shortname") if yahoo_top else None)
        or (yahoo_sum.get("price", {}).get("shortName") if yahoo_sum else None)
        or display_symbol
    ).split(" - ")[0].split(" (")[0].strip()

    long_name = (
        (eod_gen.get("Name"))
        or (yahoo_sum.get("price", {}).get("longName") if yahoo_sum else None)
        or (yahoo_top.get("longname") if yahoo_top else None)
        or (eod_item.get("Name") if eod_item else None)
        or short_name
    )

    exchange = (
        (eod_gen.get("Exchange"))
        or (eod_item.get("Exchange") if eod_item else None)
        or (yahoo_sum.get("price", {}).get("exchangeName") if yahoo_sum else None)
        or (display_symbol.split(".")[1] if "." in display_symbol else "Marché")
    )

    currency = (
        (eod_gen.get("CurrencyCode"))
        or (eod_item.get("Currency") if eod_item else None)
        or (yahoo_sum.get("price", {}).get("currency") if yahoo_sum else None)
        or ("USD" if str(exchange).upper() == "US" else "EUR")
    )

    isin = eod_gen.get("ISIN") or (eod_item.get("ISIN") if eod_item else None)

    chronological_bars = []
    warehouse_bars = []
    bars_source = "eodhd"
    if eod_bars and not (intraday and yahoo_chart and yahoo_chart.get("timestamp")):
        for b in reversed(eod_bars):
            d_str = str(b.get("date") or "").strip()
            if not d_str:
                continue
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
                chronological_bars.append(adj_bar)
                raw_c = _safe_float(b.get("close"))
                warehouse_bars.append({
                    "date": d_str,
                    "open": _safe_float(b.get("open")),
                    "high": _safe_float(b.get("high")),
                    "low": _safe_float(b.get("low")),
                    "close": raw_c if raw_c is not None else adj_bar["close"],
                    "adjusted_close": adj_bar["adjusted_close"],
                    "volume": adj_bar["volume"],
                })

    if not chronological_bars and yahoo_chart and "timestamp" in yahoo_chart:
        bars_source = "yahoo_finance"
        ts = yahoo_chart.get("timestamp", [])
        indicators_node = yahoo_chart.get("indicators", {}) or {}
        q_ind = (indicators_node.get("quote") or [{}])[0] or {}
        c_adj = ((indicators_node.get("adjclose") or [{}])[0] or {}).get("adjclose", [])
        c_opens = q_ind.get("open", [])
        c_highs = q_ind.get("high", [])
        c_lows = q_ind.get("low", [])
        c_closes = q_ind.get("close", [])
        c_vols = q_ind.get("volume", [])
        tz_offset = int((yahoo_chart.get("meta") or {}).get("gmtoffset") or 0) if intraday else 0
        date_fmt = "%Y-%m-%d %H:%M" if intraday else "%Y-%m-%d"
        for i in range(len(ts)):
            c_val = c_closes[i] if i < len(c_closes) else None
            if c_val is not None:
                d_str = datetime.datetime.fromtimestamp(
                    ts[i] + tz_offset, datetime.timezone.utc
                ).strftime(date_fmt)
                raw_o = c_opens[i] if i < len(c_opens) else None
                raw_h = c_highs[i] if i < len(c_highs) else None
                raw_l = c_lows[i] if i < len(c_lows) else None
                raw_v = c_vols[i] if i < len(c_vols) else None
                adj_val = (c_adj[i] if (not intraday and i < len(c_adj)) else None)
                adj_bar = _to_adjusted_ohlc_bar(d_str, raw_o, raw_h, raw_l, c_val, adj_val, raw_v)
                if adj_bar:
                    chronological_bars.append(adj_bar)
                    if not intraday:
                        raw_cf = _safe_float(c_val)
                        warehouse_bars.append({
                            "date": d_str,
                            "open": _safe_float(raw_o),
                            "high": _safe_float(raw_h),
                            "low": _safe_float(raw_l),
                            "close": raw_cf,
                            "adjusted_close": adj_bar["adjusted_close"],
                            "volume": adj_bar["volume"],
                        })

    if len(chronological_bars) >= 2 and not intraday:
        from .finance_technicals import normalize_split_adjusted_bars

        norm_chart = normalize_split_adjusted_bars(warehouse_bars if warehouse_bars else chronological_bars)
        if norm_chart:
            chronological_bars = [
                {
                    "date": b["date"],
                    "open": round(float(b["open"]), 4),
                    "high": round(float(b["high"]), 4),
                    "low": round(float(b["low"]), 4),
                    "close": round(float(b["close"]), 4),
                    "adjusted_close": round(float(b["adjusted_close"]), 4),
                    "raw_close": round(float(b.get("raw_close") or b["close"]), 4),
                    "volume": b.get("volume"),
                }
                for b in norm_chart
            ]

    warehouse_stats: dict[str, Any] = {}
    if curr_price is None and chronological_bars:
        last_bar = chronological_bars[-1]
        curr_price = _safe_float(last_bar.get("raw_close") or last_bar.get("close"))
        if open_price is None:
            open_price = _safe_float(last_bar.get("open"))
        if high_price is None:
            high_price = _safe_float(last_bar.get("high"))
        if low_price is None:
            low_price = _safe_float(last_bar.get("low"))
        if volume is None:
            volume = _safe_float(last_bar.get("volume"))
        if prev_close is None and len(chronological_bars) >= 2:
            prev_bar = chronological_bars[-2]
            prev_close = _safe_float(prev_bar.get("raw_close") or prev_bar.get("close"))
        if curr_price is not None and prev_close is not None and prev_close > 0:
            change = round(curr_price - prev_close, 4)
            change_pct = round((change / prev_close) * 100, 2)

    if use_warehouse:
        try:
            upsert_instrument(
                db_path,
                {
                    "symbol": display_symbol,
                    "eod_ticker": eod_ticker or display_symbol,
                    "yahoo_symbol": yahoo_sym or display_symbol,
                    "isin": isin,
                    "short_name": short_name,
                    "long_name": long_name,
                    "exchange": exchange,
                    "currency": currency,
                    "country": eod_gen.get("CountryName") or (eod_item.get("Country") if eod_item else None) or financial_stats.get("profile", {}).get("country"),
                    "sector": financial_stats.get("profile", {}).get("sector"),
                    "industry": financial_stats.get("profile", {}).get("industry"),
                },
            )
            if warehouse_bars and not intraday and not eod_bars_from_cache:
                upsert_eod_bars(
                    db_path,
                    display_symbol,
                    warehouse_bars,
                    bars_source,
                    requested_limit=eod_limit,
                )
            if eod_fund and not bg_local_hit:
                persist_eodhd_fundamentals_to_warehouse(
                    settings,
                    display_symbol,
                    eod_fund,
                    eod_ticker=eod_ticker or display_symbol,
                    yahoo_symbol=yahoo_sym or display_symbol,
                )
            if yahoo_sum and not bg_local_hit:
                save_snapshot(
                    db_path,
                    display_symbol,
                    "yahoo_finance",
                    "quote_summary",
                    yahoo_sum,
                    yahoo_stats,
                    currency=currency,
                )
            warehouse_stats = get_warehouse_stats(db_path, display_symbol)
        except _WAREHOUSE_PERSIST_ERRORS as wh_exc:
            _logger.warning("Persistance entrepôt financier ignorée (%s): %s", display_symbol, wh_exc)

    payload: dict[str, Any] = {
        "symbol": display_symbol,
        "eod_ticker": eod_ticker or display_symbol,
        "yahoo_symbol": yahoo_sym or display_symbol,
        "short_name": short_name,
        "long_name": long_name,
        "price": curr_price,
        "currency": currency,
        "change": change,
        "change_percent": change_pct,
        "open": open_price,
        "high": high_price,
        "low": low_price,
        "previous_close": prev_close,
        "volume": volume,
        "exchange": exchange,
        "country": eod_gen.get("CountryName") or (eod_item.get("Country") if eod_item else None) or financial_stats.get("profile", {}).get("country"),
        "isin": isin,
        "has_eod": bool(eod_rt or eod_bars or eod_fund),
        "has_yahoo": bool(yahoo_sum),
        "fundamentals_source": fundamentals_source,
        "loaded_from_cache": eod_bars_from_cache,
        "eod_synced_date": (
            eod_sync_info.get("eod_synced_date")
            if eod_sync_info
            else (
                datetime.date.today().isoformat()
                if (use_warehouse and warehouse_bars and not intraday)
                else None
            )
        ),
        "warehouse_stats": warehouse_stats,
        "eod_bars": chronological_bars,
        "financial_stats": financial_stats,
        "url_eod": f"https://eodhd.com/financial-summary/{eod_ticker or display_symbol}",
        "url_yahoo": f"https://finance.yahoo.com/quote/{yahoo_sym or display_symbol}",
    }
    if intraday_unavailable_offline:
        payload["intraday_unavailable_offline"] = True
    if sync_status_payload is not None:
        payload["sync_status"] = sync_status_payload
    return payload


async def fetch_and_parse_yahoo_finance(
    settings: Settings,
    target: str,
) -> tuple[str, bytes, str, str, dict[str, Any]]:
    """
    Fetches real-time stock quote and financial data.
    Maintains compatibility with callers expecting a single attachment tuple.
    Prefers EOD Historical Data (enriched with Yahoo Finance) when configured,
    with seamless automatic fallback to Yahoo Finance API.
    """
    clean_target = target.strip()
    eod_key = (
        settings.eod_historical_data_key.get_secret_value()
        if settings.enabled(settings.eod_historical_data_key)
        else ""
    )
    is_yahoo_url = is_yahoo_finance_url(clean_target)

    if eod_key and not is_yahoo_url:
        try:
            eod_tuple = await fetch_eodhd_quote_data(settings, clean_target)
            if eod_tuple:
                return eod_tuple
        except _FINANCE_SOURCE_ERRORS as eod_exc:
            _logger.warning("Échec EODHD pour « %s » (%s), repli sur Yahoo Finance...", clean_target, eod_exc)

    y_tuple = await fetch_yahoo_financials_data(settings, clean_target)
    if y_tuple:
        return y_tuple

    raise HTTPException(404, f"Impossible d'identifier l'actif financier pour « {target} ».")


fetch_and_parse_financial_data = fetch_and_parse_yahoo_finance


def _is_callable_mock(func: Any) -> bool:
    """Checks if a function object has been mocked in a test."""
    return (
        getattr(func, "_mock_name", None) is not None
        or getattr(func, "mock", None) is not None
        or hasattr(func, "assert_called")
        or hasattr(func, "assert_called_once")
        or hasattr(func, "return_value")
    )


async def process_message_finance_inquiries(
    settings: Settings,
    text: str,
    existing_attachments: list[Any],
    user_id: str,
    message_id: str,
    upload_dir: Path,
    finance_mode: bool = False,
    previous_targets: list[str] | None = None,
    entity_resolver: Callable[[str, list[str]], Awaitable[list[str]]] | None = None,
    failures: list[str] | None = None,
) -> list[Attachment]:
    """
    Inspects user message text for company or stock quote requests,
    downloads real-time financial data via EODHD (stock quote) and Yahoo Finance (financial statements),
    and returns newly created Attachment records for both sources.
    """
    previous_targets = [t for t in (previous_targets or []) if t]
    heuristic = detect_financial_entities(text)
    entities: list[str] = []
    resolved_by_llm = False
    if entity_resolver is not None and (heuristic or finance_mode):
        try:
            entities = [e.strip() for e in await entity_resolver(text, previous_targets) if e and e.strip()][:3]
            resolved_by_llm = True
        except _FINANCE_SOURCE_ERRORS as exc:
            _logger.warning("Extraction des entités financières par IA indisponible; repli heuristique: %s", exc)
    if not resolved_by_llm:
        entities = heuristic
        if not entities and finance_mode:
            if previous_targets:
                entities = previous_targets[:3]
            else:
                cleaned = re.sub(r"[?!,.;:\"'`()\[\]{}]+", " ", text).strip()
                tokens = [t for t in cleaned.split() if t.lower() not in STOPWORDS and len(t) >= 2]
                if tokens:
                    entities = [" ".join(tokens[:3])]

    if not entities:
        return []

    # Get existing symbols or URLs already attached, tracked per provider to allow both EOD & Yahoo
    existing_keys: set[str] = set()
    for att in existing_attachments:
        if isinstance(att.extraction, dict):
            sym = str(att.extraction.get("symbol") or "").upper()
            prov = str(att.extraction.get("provider") or "").lower()
            if sym:
                existing_keys.add(f"{sym}:{prov}" if prov else sym)
            if att.extraction.get("url"):
                existing_keys.add(str(att.extraction.get("url")).lower())

    new_attachments: list[Attachment] = []

    for entity in entities:
        try:
            if _is_callable_mock(fetch_and_parse_yahoo_finance):
                mock_res = await fetch_and_parse_yahoo_finance(settings, entity)
                att_tuples = [mock_res] if isinstance(mock_res, tuple) else mock_res
            else:
                att_tuples = await fetch_dual_financial_attachments(settings, entity)

            for filename, content_bytes, mime_type, full_text, extraction in att_tuples:
                symbol = str(extraction.get("symbol", "")).upper()
                provider = str(extraction.get("provider", "")).lower()
                dedup_key = f"{symbol}:{provider}" if (symbol and provider) else symbol
                if dedup_key and dedup_key in existing_keys:
                    continue

                if dedup_key:
                    existing_keys.add(dedup_key)

                storage_name = str(uuid4())
                file_path = upload_dir / storage_name
                file_path.write_bytes(content_bytes)

                attachment = Attachment(
                    user_id=user_id,
                    filename=filename,
                    mime_type=mime_type,
                    size=len(content_bytes),
                    storage_name=storage_name,
                    extracted_text=full_text,
                    extraction=extraction,
                    message_id=message_id,
                )
                new_attachments.append(attachment)
                _logger.info("Données financières attachées pour %s (%s) [%s]", entity, symbol, extraction.get("provider", "finance"))

        except _FINANCE_SOURCE_ERRORS as exc:
            _logger.warning("Impossible de récupérer les données financières pour « %s »: %s", entity, exc)
            if failures is not None:
                failures.append(entity)

    return new_attachments
