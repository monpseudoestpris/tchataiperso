"""Module Sprout : alignement entre devise de cotation (trading) et devise des états financiers (reporting).

Résout deux classes de distorsions :
1. Valeurs multi-devises (ex. TTE.PA cotée en EUR mais comptes publiés en USD ; ABB.ST cotée en SEK, comptes en USD).
2. Sous-unités de cotation (ex. LSE `GBX`/`GBp` en pence ÷100, `ZAC`, `ILA`) face à une capitalisation et des comptes en devise majeure (`GBP`, `ZAR`, `ILS`).
"""

from __future__ import annotations

import logging
import math
from typing import Any

_logger = logging.getLogger("uvicorn.error")

# Paires `.FOREX` EODHD principales à lire / synchroniser pour le change dynamique vers l'EUR
MAJOR_EUR_FOREX_TICKERS: tuple[str, ...] = (
    "EURUSD.FOREX",
    "EURGBP.FOREX",
    "EURCHF.FOREX",
    "EURJPY.FOREX",
    "EURSEK.FOREX",
    "EURNOK.FOREX",
    "EURDKK.FOREX",
    "EURCAD.FOREX",
    "EURAUD.FOREX",
    "EURNZD.FOREX",
    "EURHKD.FOREX",
    "EURSGD.FOREX",
    "EURCNY.FOREX",
    "EURPLN.FOREX",
    "EURCZK.FOREX",
    "EURHUF.FOREX",
)

# Facteurs de sous-unité sur un cours unitaire (MarketCapitalization EODHD et comptes financiers sont en devise majeure)
SUBUNIT_TO_MAJOR: dict[str, tuple[str, float]] = {
    "GBX": ("GBP", 0.01),
    "GBPENCE": ("GBP", 0.01),
    "ZAC": ("ZAR", 0.01),
    "ILA": ("ILS", 0.01),
}

# Table de référence `1 unité majeure -> EUR` (plausibilité & repli hors-ligne uniquement pour devises connues)
DEFAULT_FX_TO_EUR: dict[str, float] = {
    "EUR": 1.0,
    "USD": 0.92,
    "GBP": 1.18,
    "CHF": 1.06,
    "CAD": 0.66,
    "AUD": 0.60,
    "NZD": 0.55,
    "JPY": 0.0061,
    "SEK": 0.087,
    "NOK": 0.085,
    "DKK": 0.134,
    "ISK": 0.0067,
    "PLN": 0.232,
    "CZK": 0.040,
    "HUF": 0.0025,
    "RON": 0.201,
    "BGN": 0.511,
    "RSD": 0.0085,
    "HKD": 0.118,
    "SGD": 0.69,
    "CNY": 0.127,
    "CNH": 0.127,
    "KRW": 0.00067,
    "INR": 0.011,
    "TWD": 0.0285,
    "IDR": 0.000058,
    "THB": 0.027,
    "MYR": 0.207,
    "VND": 0.000036,
    "PHP": 0.016,
    "PKR": 0.0033,
    "BDT": 0.0077,
    "LKR": 0.0031,
    "BRL": 0.16,
    "MXN": 0.046,
    "CLP": 0.00095,
    "COP": 0.00021,
    "PEN": 0.245,
    "ARS": 0.00092,
    "ZAR": 0.051,
    "ILS": 0.25,
    "SAR": 0.245,
    "AED": 0.25,
    "QAR": 0.252,
    "KWD": 3.00,
    "BHD": 2.44,
    "OMR": 2.39,
    "JOD": 1.30,
    "TRY": 0.027,
    "EGP": 0.019,
    "MAD": 0.093,
    "TND": 0.295,
    "NGN": 0.00058,
    "KES": 0.0071,
    "ZMW": 0.034,
    "MUR": 0.020,
    "KZT": 0.0018,
    "UAH": 0.022,
    "GEL": 0.34,
}


def is_plausible_fx_to_eur(currency_code: str, rate_to_eur: float | None) -> bool:
    """Vérifie qu'un taux `1 devise -> EUR` est strictement positif et exempt d'aberration d'ordre de grandeur."""
    if rate_to_eur is None or isinstance(rate_to_eur, bool) or not math.isfinite(rate_to_eur) or rate_to_eur <= 0:
        return False
    code = str(currency_code or "").strip().upper()
    if code == "EUR":
        return abs(rate_to_eur - 1.0) < 1e-6
    ref = DEFAULT_FX_TO_EUR.get(code)
    if ref is not None and ref > 0:
        return (0.15 * ref) <= rate_to_eur <= (6.5 * ref)
    return 1e-7 <= rate_to_eur <= 100.0


def major_currency_and_unit_factor(currency: str | None) -> tuple[str, float]:
    """Retourne `(devise_majeure, facteur_cours_unitaire)` (ex. `'GBX' -> ('GBP', 0.01)`)."""
    raw = str(currency or "").strip()
    if not raw:
        return "", 1.0
    if raw == "GBp":
        return "GBP", 0.01
    up = raw.upper()
    if up in SUBUNIT_TO_MAJOR:
        return SUBUNIT_TO_MAJOR[up]
    return up, 1.0


def extract_eodhd_reporting_currency(
    fundamentals: dict[str, Any] | None,
    *,
    fallback: str = "",
) -> str:
    """Extrait la devise réelle des états financiers EODHD (`Financials.*.currency_symbol` avant `General.CurrencyCode`)."""
    if isinstance(fundamentals, dict):
        fin = fundamentals.get("Financials") or {}
        if isinstance(fin, dict):
            for sec_name in ("Income_Statement", "Balance_Sheet", "Cash_Flow"):
                sec = fin.get(sec_name)
                if isinstance(sec, dict):
                    cur = str(sec.get("currency_symbol") or "").strip()
                    if cur:
                        return major_currency_and_unit_factor(cur)[0]
        gen = fundamentals.get("General")
        if isinstance(gen, dict):
            g_cur = str(gen.get("CurrencyCode") or "").strip()
            if g_cur:
                return major_currency_and_unit_factor(g_cur)[0]
    return major_currency_and_unit_factor(fallback)[0]


def conversion_factor(
    from_currency: str | None,
    to_currency: str | None,
    *,
    from_is_per_share_price: bool = False,
    fx_map: dict[str, float] | None = None,
) -> float | None:
    """Facteur multiplicatif convertissant un montant de `from_currency` vers la devise majeure `to_currency`.

    Politique *fail-closed* : si `from_currency` et `to_currency` diffèrent et qu'un des deux taux est absent
    ou invalide, renvoie `None` (et journalise un avertissement) au lieu d'un repli silencieux `1.0`.
    """
    maj_from, unit_f = major_currency_and_unit_factor(from_currency)
    maj_to, _ = major_currency_and_unit_factor(to_currency)
    scale = unit_f if from_is_per_share_price else 1.0
    if not maj_from or not maj_to or maj_from == maj_to:
        return scale
    rates = fx_map if fx_map is not None else DEFAULT_FX_TO_EUR
    r_from = rates.get(maj_from)
    r_to = rates.get(maj_to)
    if (
        r_from is None
        or r_to is None
        or not math.isfinite(r_from)
        or not math.isfinite(r_to)
        or r_from <= 0
        or r_to <= 0
    ):
        _logger.warning(
            "Conversion FX refusée (fail-closed) : taux manquant ou invalide pour %s -> %s",
            maj_from,
            maj_to,
        )
        return None
    return scale * (r_from / r_to)


def scale_bars_prices(
    bars: list[dict[str, Any]] | None,
    factor: float | None,
) -> list[dict[str, Any]] | None:
    """Retourne une copie superficielle des barres EOD dont les prix sont multipliés par `factor` (`None` si conversion refusée)."""
    if not bars:
        return bars
    if factor is None or not math.isfinite(factor) or factor <= 0:
        return None
    if abs(factor - 1.0) < 1e-9:
        return bars
    scaled: list[dict[str, Any]] = []
    for bar in bars:
        if not isinstance(bar, dict):
            continue
        nb = dict(bar)
        for field in ("open", "high", "low", "close", "adjusted_close"):
            val = nb.get(field)
            if isinstance(val, (int, float)) and not isinstance(val, bool) and math.isfinite(val):
                nb[field] = float(val) * factor
        scaled.append(nb)
    return scaled
