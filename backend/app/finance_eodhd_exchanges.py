"""Référentiel complet des places boursières et catalogues virtuels EODHD.

Combine l'annuaire officiel EODHD (`https://eodhd.com/list-of-stock-markets` — 75+ places mondiales
et catalogues virtuels) avec la réponse dynamique de `/api/exchanges-list/` mise en cache dans SQLite,
afin que toutes les bourses soient sélectionnables immédiatement dans « Données & Synchro » (même hors-ligne,
en mode démo ou avant le premier appel API) tout en intégrant automatiquement toute nouvelle place EODHD.
"""

from __future__ import annotations

from typing import Any

from .finance_geography import canonicalize_country, country_flag, exchange_display_label, resolve_market_zone

# Catalogues virtuels EODHD ne contenant ni actions ordinaires ni ETFs cotés sur place boursière
NON_EQUITY_EXCHANGE_CODES: frozenset[str] = frozenset(
    {"ALL", "INDX", "EUFUND", "CC", "FOREX", "MONEY", "GBOND", "EUBOND"}
)

# Annuaire complet des places boursières et catalogues EODHD (code, nom officiel EN, libellé FR, pays, devise, MIC)
STATIC_EODHD_EXCHANGES: tuple[dict[str, str], ...] = (
    # --- Europe (Principales & Euronext) ---
    {"code": "PA", "name": "Euronext Paris", "label_fr": "Euronext Paris", "country": "France", "currency": "EUR", "mic": "XPAR"},
    {"code": "XETRA", "name": "XETRA Stock Exchange", "label_fr": "Francfort (Xetra)", "country": "Allemagne", "currency": "EUR", "mic": "XETR"},
    {"code": "LSE", "name": "London Exchange", "label_fr": "Londres (LSE)", "country": "Royaume-Uni", "currency": "GBP", "mic": "XLON"},
    {"code": "IL", "name": "London IL", "label_fr": "Londres International (IL)", "country": "Royaume-Uni", "currency": "USD", "mic": "XLON"},
    {"code": "SW", "name": "SIX Swiss Exchange", "label_fr": "SIX Suisse (Zurich)", "country": "Suisse", "currency": "CHF", "mic": "XSWX"},
    {"code": "AS", "name": "Euronext Amsterdam", "label_fr": "Euronext Amsterdam", "country": "Pays-Bas", "currency": "EUR", "mic": "XAMS"},
    {"code": "MI", "name": "Borsa Italiana", "label_fr": "Borsa Italiana (Milan)", "country": "Italie", "currency": "EUR", "mic": "XMIL"},
    {"code": "BR", "name": "Euronext Brussels", "label_fr": "Euronext Bruxelles", "country": "Belgique", "currency": "EUR", "mic": "XBRU"},
    {"code": "MC", "name": "Madrid Exchange", "label_fr": "Bolsa de Madrid", "country": "Espagne", "currency": "EUR", "mic": "BMEX"},
    {"code": "LS", "name": "Euronext Lisbon", "label_fr": "Euronext Lisbonne", "country": "Portugal", "currency": "EUR", "mic": "XLIS"},
    {"code": "IR", "name": "Irish Exchange", "label_fr": "Euronext Dublin", "country": "Irlande", "currency": "EUR", "mic": "XDUB"},
    {"code": "VI", "name": "Vienna Exchange", "label_fr": "Bourse de Vienne", "country": "Autriche", "currency": "EUR", "mic": "XWBO"},
    {"code": "LU", "name": "Luxembourg Stock Exchange", "label_fr": "Bourse de Luxembourg", "country": "Luxembourg", "currency": "EUR", "mic": "XLUX"},
    # --- Europe (Places régionales allemandes) ---
    {"code": "F", "name": "Frankfurt Exchange", "label_fr": "Bourse de Francfort (Parquet)", "country": "Allemagne", "currency": "EUR", "mic": "XFRA"},
    {"code": "STU", "name": "Stuttgart Exchange", "label_fr": "Bourse de Stuttgart", "country": "Allemagne", "currency": "EUR", "mic": "XSTU"},
    {"code": "MU", "name": "Munich Exchange", "label_fr": "Bourse de Munich", "country": "Allemagne", "currency": "EUR", "mic": "XMUN"},
    {"code": "HA", "name": "Hanover Exchange", "label_fr": "Bourse de Hanovre", "country": "Allemagne", "currency": "EUR", "mic": "XHAN"},
    {"code": "DU", "name": "Dusseldorf Exchange", "label_fr": "Bourse de Düsseldorf", "country": "Allemagne", "currency": "EUR", "mic": "XDUS"},
    {"code": "HM", "name": "Hamburg Exchange", "label_fr": "Bourse de Hambourg", "country": "Allemagne", "currency": "EUR", "mic": "XHAM"},
    {"code": "BE", "name": "Berlin Exchange", "label_fr": "Bourse de Berlin", "country": "Allemagne", "currency": "EUR", "mic": "XBER"},
    # --- Europe (Nordiques, Europe centrale & de l'Est) ---
    {"code": "ST", "name": "Stockholm Exchange", "label_fr": "Nasdaq Stockholm", "country": "Suède", "currency": "SEK", "mic": "XSTO"},
    {"code": "CO", "name": "Copenhagen Exchange", "label_fr": "Nasdaq Copenhague", "country": "Danemark", "currency": "DKK", "mic": "XCSE"},
    {"code": "OL", "name": "Oslo Stock Exchange", "label_fr": "Euronext Oslo Børs", "country": "Norvège", "currency": "NOK", "mic": "XOSL"},
    {"code": "HE", "name": "Helsinki Exchange", "label_fr": "Nasdaq Helsinki", "country": "Finlande", "currency": "EUR", "mic": "XHEL"},
    {"code": "IC", "name": "Iceland Exchange", "label_fr": "Nasdaq Islande", "country": "Islande", "currency": "ISK", "mic": "XICE"},
    {"code": "WAR", "name": "Warsaw Stock Exchange", "label_fr": "Bourse de Varsovie (GPW)", "country": "Pologne", "currency": "PLN", "mic": "XWAR"},
    {"code": "PR", "name": "Prague Stock Exchange", "label_fr": "Bourse de Prague", "country": "République tchèque", "currency": "CZK", "mic": "XPRA"},
    {"code": "BUD", "name": "Budapest Stock Exchange", "label_fr": "Bourse de Budapest", "country": "Hongrie", "currency": "HUF", "mic": "XBUD"},
    {"code": "AT", "name": "Athens Exchange", "label_fr": "Bourse d'Athènes (ATHEX)", "country": "Grèce", "currency": "EUR", "mic": "ASEX"},
    {"code": "RO", "name": "Bucharest Stock Exchange", "label_fr": "Bourse de Bucarest (BVB)", "country": "Roumanie", "currency": "RON", "mic": "XBSE"},
    {"code": "ZSE", "name": "Zagreb Stock Exchange", "label_fr": "Bourse de Zagreb", "country": "Croatie", "currency": "EUR", "mic": "XZAG"},
    {"code": "LJ", "name": "Ljubljana Stock Exchange", "label_fr": "Bourse de Ljubljana", "country": "Slovénie", "currency": "EUR", "mic": "XLJU"},
    {"code": "TL", "name": "Nasdaq Baltic Tallinn", "label_fr": "Nasdaq Tallinn", "country": "Estonie", "currency": "EUR", "mic": "XTAL"},
    {"code": "RG", "name": "Nasdaq Baltic Riga", "label_fr": "Nasdaq Riga", "country": "Lettonie", "currency": "EUR", "mic": "XRIS"},
    {"code": "VS", "name": "Nasdaq Baltic Vilnius", "label_fr": "Nasdaq Vilnius", "country": "Lituanie", "currency": "EUR", "mic": "XLIT"},
    # --- Amérique du Nord ---
    {"code": "US", "name": "USA Stocks", "label_fr": "NYSE / Nasdaq / ARCA / OTC", "country": "États-Unis", "currency": "USD", "mic": "XNAS, XNYS, OTCM, XCBO"},
    {"code": "TO", "name": "Toronto Exchange", "label_fr": "Bourse de Toronto (TSX)", "country": "Canada", "currency": "CAD", "mic": "XTSE"},
    {"code": "V", "name": "TSX Venture Exchange", "label_fr": "TSX Venture (Croissance)", "country": "Canada", "currency": "CAD", "mic": "XTSX"},
    {"code": "NEO", "name": "NEO Exchange", "label_fr": "Cboe Canada (NEO)", "country": "Canada", "currency": "CAD", "mic": "NEOE"},
    {"code": "CN", "name": "Canadian Securities Exchange", "label_fr": "Bourse CSE Canada", "country": "Canada", "currency": "CAD", "mic": "XCNQ"},
    # --- Asie-Pacifique ---
    {"code": "TSE", "name": "Tokyo Stock Exchange", "label_fr": "Bourse de Tokyo (JPX)", "country": "Japon", "currency": "JPY", "mic": "XTKS"},
    {"code": "HK", "name": "Hong Kong Exchange", "label_fr": "Hong Kong (HKEX)", "country": "Hong Kong", "currency": "HKD", "mic": "XHKG"},
    {"code": "AU", "name": "Australian Securities Exchange", "label_fr": "Australie (ASX)", "country": "Australie", "currency": "AUD", "mic": "XASX"},
    {"code": "SHG", "name": "Shanghai Stock Exchange", "label_fr": "Bourse de Shanghai (SSE)", "country": "Chine", "currency": "CNY", "mic": "XSHG"},
    {"code": "SHE", "name": "Shenzhen Stock Exchange", "label_fr": "Bourse de Shenzhen (SZSE)", "country": "Chine", "currency": "CNY", "mic": "XSHE"},
    {"code": "KO", "name": "Korea Stock Exchange", "label_fr": "Séoul (KRX / KOSPI)", "country": "Corée du Sud", "currency": "KRW", "mic": "XKRX"},
    {"code": "KQ", "name": "KOSDAQ", "label_fr": "Corée KOSDAQ", "country": "Corée du Sud", "currency": "KRW", "mic": "XKOS"},
    {"code": "TW", "name": "Taiwan Stock Exchange", "label_fr": "Bourse de Taïwan (TWSE)", "country": "Taïwan", "currency": "TWD", "mic": "XTAI"},
    {"code": "TWO", "name": "Taiwan OTC Exchange", "label_fr": "Taïwan Taipei Exchange (OTC)", "country": "Taïwan", "currency": "TWD", "mic": "ROCO"},
    {"code": "SG", "name": "Singapore Exchange", "label_fr": "Singapour (SGX)", "country": "Singapour", "currency": "SGD", "mic": "XSES"},
    {"code": "NSE", "name": "National Stock Exchange of India", "label_fr": "Inde NSE (Mumbai)", "country": "Inde", "currency": "INR", "mic": "XNSE"},
    {"code": "BSE", "name": "Bombay Stock Exchange", "label_fr": "Inde BSE (Bombay)", "country": "Inde", "currency": "INR", "mic": "XBOM"},
    {"code": "NZ", "name": "New Zealand Exchange", "label_fr": "Nouvelle-Zélande (NZX)", "country": "Nouvelle-Zélande", "currency": "NZD", "mic": "XNZE"},
    {"code": "JK", "name": "Jakarta Exchange", "label_fr": "Bourse d'Indonésie (IDX)", "country": "Indonésie", "currency": "IDR", "mic": "XIDX"},
    {"code": "BK", "name": "Thailand Exchange", "label_fr": "Bourse de Thaïlande (SET)", "country": "Thaïlande", "currency": "THB", "mic": "XBKK"},
    {"code": "KLSE", "name": "Kuala Lumpur Exchange", "label_fr": "Bursa Malaysia (Kuala Lumpur)", "country": "Malaisie", "currency": "MYR", "mic": "XKLS"},
    {"code": "VN", "name": "Vietnam Stocks", "label_fr": "Bourse du Vietnam (HOSE/HNX)", "country": "Vietnam", "currency": "VND", "mic": "XSTC"},
    {"code": "PSE", "name": "Philippine Stock Exchange", "label_fr": "Bourse des Philippines (PSE)", "country": "Philippines", "currency": "PHP", "mic": "XPHS"},
    {"code": "KAR", "name": "Karachi Stock Exchange", "label_fr": "Bourse du Pakistan (PSX Karachi)", "country": "Pakistan", "currency": "PKR", "mic": "XKAR"},
    {"code": "CM", "name": "Colombo Stock Exchange", "label_fr": "Bourse de Colombo (Sri Lanka)", "country": "Sri Lanka", "currency": "LKR", "mic": "XCOL"},
    # --- Amérique latine ---
    {"code": "SA", "name": "Sao Paulo Exchange", "label_fr": "São Paulo (B3 Brésil)", "country": "Brésil", "currency": "BRL", "mic": "BVMF"},
    {"code": "MX", "name": "Mexican Exchange", "label_fr": "Bourse du Mexique (BMV)", "country": "Mexique", "currency": "MXN", "mic": "XMEX"},
    {"code": "BA", "name": "Buenos Aires Exchange", "label_fr": "Bourse de Buenos Aires (BYMA)", "country": "Argentine", "currency": "ARS", "mic": "XBUE"},
    {"code": "SN", "name": "Chilean Stock Exchange", "label_fr": "Bourse de Santiago (Chili)", "country": "Chili", "currency": "CLP", "mic": "XSGO"},
    {"code": "LIM", "name": "Bolsa de Valores de Lima", "label_fr": "Bourse de Lima (Pérou)", "country": "Pérou", "currency": "PEN", "mic": "XLIM"},
    {"code": "BVC", "name": "Colombia Stock Exchange", "label_fr": "Bourse de Colombie (BVC)", "country": "Colombie", "currency": "COP", "mic": "XBOG"},
    # --- Moyen-Orient & Afrique ---
    {"code": "TA", "name": "Tel Aviv Exchange", "label_fr": "Bourse de Tel Aviv (TASE)", "country": "Israël", "currency": "ILS", "mic": "XTAE"},
    {"code": "JSE", "name": "Johannesburg Exchange", "label_fr": "Johannesburg (JSE)", "country": "Afrique du Sud", "currency": "ZAR", "mic": "XJSE"},
    {"code": "SR", "name": "Saudi Exchange (Tadawul)", "label_fr": "Arabie saoudite (Tadawul)", "country": "Arabie saoudite", "currency": "SAR", "mic": "XSAU"},
    {"code": "IS", "name": "Borsa Istanbul", "label_fr": "Borsa Istanbul", "country": "Turquie", "currency": "TRY", "mic": "XIST"},
    {"code": "QA", "name": "Qatar Stock Exchange", "label_fr": "Bourse du Qatar (QSE)", "country": "Qatar", "currency": "QAR", "mic": "DSMD"},
    {"code": "DFM", "name": "Dubai Financial Market", "label_fr": "Bourse de Dubaï (DFM)", "country": "Émirats arabes unis", "currency": "AED", "mic": "XDFM"},
    {"code": "ADX", "name": "Abu Dhabi Securities Exchange", "label_fr": "Bourse d'Abou Dabi (ADX)", "country": "Émirats arabes unis", "currency": "AED", "mic": "XADS"},
    {"code": "EGX", "name": "Egyptian Exchange", "label_fr": "Bourse du Caire (EGX)", "country": "Égypte", "currency": "EGP", "mic": "NILX"},
    {"code": "CAS", "name": "Casablanca Stock Exchange", "label_fr": "Bourse de Casablanca", "country": "Maroc", "currency": "MAD", "mic": "XCAS"},
    {"code": "XNSA", "name": "Nigerian Stock Exchange", "label_fr": "Bourse du Nigeria (NGX)", "country": "Nigeria", "currency": "NGN", "mic": "XNSA"},
    {"code": "XBOT", "name": "Botswana Stock Exchange", "label_fr": "Bourse du Botswana", "country": "Botswana", "currency": "BWP", "mic": "XBOT"},
    {"code": "LUSE", "name": "Lusaka Stock Exchange", "label_fr": "Bourse de Lusaka (Zambie)", "country": "Zambie", "currency": "ZMW", "mic": "XLUS"},
    {"code": "GSE", "name": "Ghana Stock Exchange", "label_fr": "Bourse du Ghana", "country": "Ghana", "currency": "GHS", "mic": "XGHA"},
    {"code": "USE", "name": "Uganda Securities Exchange", "label_fr": "Bourse d'Ouganda", "country": "Ouganda", "currency": "UGX", "mic": "XUGA"},
    {"code": "RSE", "name": "Rwanda Stock Exchange", "label_fr": "Bourse du Rwanda", "country": "Rwanda", "currency": "RWF", "mic": "RSEX"},
    {"code": "DSE", "name": "Dar es Salaam Stock Exchange", "label_fr": "Bourse de Dar es Salaam (Tanzanie)", "country": "Tanzanie", "currency": "TZS", "mic": "XDAR"},
    {"code": "SEM", "name": "Stock Exchange of Mauritius", "label_fr": "Bourse de Maurice (SEM)", "country": "Maurice", "currency": "MUR", "mic": "XMAU"},
    {"code": "MSE", "name": "Malawi Stock Exchange", "label_fr": "Bourse du Malawi", "country": "Malawi", "currency": "MWK", "mic": "XMSW"},
    # --- Catalogues virtuels EODHD (Fonds, Crypto, Devises, Obligations, Taux) ---
    {"code": "EUFUND", "name": "Europe Fund Virtual Exchange", "label_fr": "Fonds Européens OPCVM / SICAV", "country": "", "currency": "EUR", "mic": ""},
    {"code": "CC", "name": "Cryptocurrencies", "label_fr": "Cryptomonnaies EODHD", "country": "", "currency": "USD", "mic": "CRYP"},
    {"code": "FOREX", "name": "FOREX", "label_fr": "Devises & Changes (FOREX)", "country": "", "currency": "", "mic": "CDSL"},
    {"code": "GBOND", "name": "Government Bonds", "label_fr": "Obligations d'État (GBOND)", "country": "", "currency": "", "mic": ""},
    {"code": "MONEY", "name": "Money Market Virtual Exchange", "label_fr": "Marché monétaire & Taux (MONEY)", "country": "", "currency": "", "mic": ""},
)

STATIC_EODHD_BY_CODE: dict[str, dict[str, str]] = {item["code"]: item for item in STATIC_EODHD_EXCHANGES}

_ZONE_SORT_RANK: dict[str, int] = {
    "eurozone": 0,
    "europe": 1,
    "north_america": 2,
    "asia_pacific": 3,
    "latin_america": 4,
    "mea": 5,
    "": 9,
}


def zone_sort_rank(market_zone: str) -> int:
    """Ordre d'affichage logique des zones géographiques dans les sélecteurs."""
    return _ZONE_SORT_RANK.get(market_zone, 8)


def build_exchange_catalog_entry(
    code: str,
    *,
    live_entry: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Construit l'entrée normalisée d'une bourse ou d'un catalogue EODHD (statique + live)."""
    clean = str(code or "").strip().upper()
    static = STATIC_EODHD_BY_CODE.get(clean) or {}
    live = live_entry or {}

    raw_name_en = str(live.get("name") or live.get("Name") or static.get("name") or "").strip()
    label_fr = str(static.get("label_fr") or "").strip()
    raw_country = str(live.get("country") or live.get("Country") or static.get("country") or "").strip()
    if raw_country.lower() in ("unknown", "none", "n/a"):
        raw_country = static.get("country") or ""
    canon_country = canonicalize_country(raw_country, exchange=clean)
    currency = str(live.get("currency") or live.get("Currency") or static.get("currency") or "").strip().upper()
    if currency in ("UNKNOWN", "NONE", "N/A"):
        currency = str(static.get("currency") or "").upper()
    mic = str(
        live.get("operating_mic")
        or live.get("OperatingMIC")
        or static.get("mic")
        or ""
    ).strip()

    geo_label = exchange_display_label(clean)
    if label_fr:
        display_label = f"{clean} · {label_fr}"
    elif geo_label and geo_label != clean:
        display_label = geo_label
    elif raw_name_en and raw_name_en.upper() != clean:
        display_label = f"{clean} · {raw_name_en}"
    else:
        display_label = clean

    is_equity = clean not in NON_EQUITY_EXCHANGE_CODES
    market_zone = resolve_market_zone(canon_country, exchange=clean) if is_equity else ""
    flag = country_flag(canon_country) if canon_country else ("🏦" if clean == "EUFUND" else "🌐")

    desc_parts = [p for p in (label_fr or raw_name_en, canon_country, currency, mic) if p]
    description = " · ".join(dict.fromkeys(desc_parts)) or f"Marché {clean}"

    search_tokens = [
        clean,
        label_fr,
        raw_name_en,
        canon_country,
        raw_country,
        currency,
        mic,
    ]
    search_terms = " ".join(dict.fromkeys(t for t in search_tokens if t))

    return {
        "code": clean,
        "name": raw_name_en or label_fr or clean,
        "label": display_label,
        "short_label": label_fr or raw_name_en or clean,
        "description": description,
        "country": canon_country,
        "flag": flag,
        "currency": currency,
        "operating_mic": mic,
        "market_zone": market_zone,
        "search_terms": search_terms,
        "is_equity_exchange": is_equity,
    }


def merge_eodhd_exchanges_catalog(
    live_rows: list[dict[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    """Fusionne l'annuaire statique EODHD (75+ places) avec les entrées dynamiques de `/api/exchanges-list/`."""
    live_by_code: dict[str, dict[str, Any]] = {}
    for row in live_rows or []:
        if not isinstance(row, dict):
            continue
        code = str(row.get("code") or row.get("Code") or "").strip().upper()
        if code and code not in ("ALL", "INDX"):
            live_by_code[code] = row

    ordered_codes: list[str] = []
    seen: set[str] = set()
    for item in STATIC_EODHD_EXCHANGES:
        c = item["code"]
        seen.add(c)
        ordered_codes.append(c)
    for c in sorted(live_by_code.keys()):
        if c not in seen:
            seen.add(c)
            ordered_codes.append(c)

    return [build_exchange_catalog_entry(c, live_entry=live_by_code.get(c)) for c in ordered_codes]
