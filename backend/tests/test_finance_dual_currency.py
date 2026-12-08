"""Non-régression : séparation devise de cotation (trading) vs devise des états financiers (reporting).

Cas réels découverts lors de la validation TotalEnergies (TTE.PA) :
- TTE.PA : cotée en EUR, comptes publiés en USD (10,09 $ de BPA TTM -> ~9,28 €, pas 10,09 €).
- ABB.ST : cotée en SEK (~10,6 SEK/$), comptes en USD (évite les multiples ×11 type P/TBV = 265 ou MoS = -3300 %).
- ADM.LSE : cotée en GBX (pence, ÷100), capitalisation et comptes en GBP (évite Altman Z ×100 et MoS = -8891 %).
"""

from __future__ import annotations

import json
import tempfile
from pathlib import Path

from app.config import Settings
from app.finance_provider import persist_eodhd_fundamentals_to_warehouse
from app.finance_screener import build_screener_snapshot_from_warehouse
from app.finance_warehouse import (
    _connect,
    load_fundamental_series,
    upsert_eod_bars,
    warehouse_db_path,
)


def _make_dual_currency_payload(
    *,
    trading_currency: str,
    reporting_currency: str,
    market_cap_trading_major: float,
    shares: float = 2_214_000_000.0,
) -> dict:
    return {
        "General": {
            "Code": "TEST",
            "Name": "Dual Currency Corp",
            "Exchange": "PA",
            "CurrencyCode": trading_currency,
            "CountryName": "France",
            "Sector": "Energy",
            "Industry": "Oil & Gas Integrated",
        },
        "Highlights": {
            "MarketCapitalization": market_cap_trading_major,
            "PERatio": 9.07,
        },
        "Valuation": {
            "TrailingPE": 9.07,
            "EnterpriseValue": market_cap_trading_major * 1.12,
        },
        "SharesStats": {"SharesOutstanding": shares},
        "Technicals": {"Beta": 0.85},
        "Financials": {
            "Income_Statement": {
                "currency_symbol": reporting_currency,
                "yearly": {
                    f"{yr}-12-31": {
                        "date": f"{yr}-12-31",
                        "totalRevenue": "182340000000",
                        "grossProfit": "51847000000",
                        "operatingIncome": "19925000000",
                        "ebit": "25007000000",
                        "ebitda": "38854000000",
                        "incomeBeforeTax": "22449000000",
                        "incomeTaxExpense": "9092000000",
                        "netIncome": "13127000000",
                    }
                    for yr in range(2021, 2026)
                },
                "quarterly": {
                    "2025-12-31": {"date": "2025-12-31", "totalRevenue": "45925000000", "netIncome": "2956800000"},
                    "2026-03-31": {"date": "2026-03-31", "totalRevenue": "49516000000", "netIncome": "5944200000"},
                    "2026-06-30": {"date": "2026-06-30", "totalRevenue": "57097000000", "netIncome": "5335700000"},
                    "2026-09-30": {"date": "2026-09-30", "totalRevenue": "61859000000", "netIncome": "8103200000"},
                },
            },
            "Balance_Sheet": {
                "currency_symbol": reporting_currency,
                "yearly": {
                    f"{yr}-12-31": {
                        "date": f"{yr}-12-31",
                        "totalAssets": "291090000000",
                        "totalCurrentAssets": "89480000000",
                        "totalCurrentLiabilities": "92574000000",
                        "totalLiab": "173550000000",
                        "totalStockholderEquity": "114900000000",
                        "retainedEarnings": "125880000000",
                        "goodWill": "12502000000",
                        "intangibleAssets": "24847000000",
                        "cash": "26205000000",
                        "shortTermInvestments": "3333000000",
                        "shortTermDebt": "12039000000",
                        "longTermDebt": "49001000000",
                        "shortLongTermDebtTotal": "61040000000",
                        "commonStockSharesOutstanding": str(shares),
                    }
                    for yr in range(2021, 2026)
                },
                "quarterly": {
                    q: {
                        "date": q,
                        "totalAssets": "300000000000",
                        "totalStockholderEquity": "120000000000",
                        "commonStockSharesOutstanding": str(shares),
                    }
                    for q in ("2025-12-31", "2026-03-31", "2026-06-30", "2026-09-30")
                },
            },
            "Cash_Flow": {
                "currency_symbol": reporting_currency,
                "yearly": {
                    f"{yr}-12-31": {
                        "date": f"{yr}-12-31",
                        "totalCashFromOperatingActivities": "28458000000",
                        "capitalExpenditures": "-17644000000",
                        "dividendsPaid": "-8452000000",
                    }
                    for yr in range(2021, 2026)
                },
                "quarterly": {},
            },
        },
    }


def _seed_bars(db_path: Path, symbol: str, close_price: float) -> None:
    bars = [
        {
            "date": f"{yr}-06-15",
            "open": close_price,
            "high": close_price * 1.01,
            "low": close_price * 0.99,
            "close": close_price,
            "adjusted_close": close_price,
            "volume": 2_000_000,
        }
        for yr in range(2021, 2027)
    ]
    upsert_eod_bars(db_path, symbol, bars, "eodhd")


def test_tte_pa_eur_trading_usd_reporting_stores_true_currencies_and_converts_metrics():
    with tempfile.TemporaryDirectory() as tmp:
        settings = Settings(_env_file=None, finance_data_dir=tmp, demo_mode=True)
        db_path = warehouse_db_path(settings)
        payload = _make_dual_currency_payload(
            trading_currency="EUR",
            reporting_currency="USD",
            market_cap_trading_major=171_281_000_000.0,
        )
        persist_eodhd_fundamentals_to_warehouse(settings, "TTE.PA", payload)
        _seed_bars(db_path, "TTE.PA", 80.55)

        with _connect(db_path) as conn:
            inst_cur = conn.execute("SELECT currency FROM finance_instruments WHERE symbol = 'TTE.PA'").fetchone()[0]
        _, ann_cur, _, _ = load_fundamental_series(db_path, "TTE.PA", "annual")
        assert inst_cur == "EUR"
        assert ann_cur == "USD"

        built = build_screener_snapshot_from_warehouse(db_path, "TTE.PA", fx_map={"EUR": 1.0, "USD": 0.92})
        assert built is not None
        snap, _ = built
        assert snap["currency"] == "EUR"
        metrics = snap["metrics_json"]
        # BPA TTM en USD ≈ 22,34 Md / 2,214 Md = 10,09 $ -> converti en EUR à 0,92 = 9,28 € (et NON 10,09 €)
        assert 9.15 <= metrics["eps_ttm_eur"] <= 9.40
        # EBITDA 38 854 M$ * 0,92 = 35 745,68 M€ (et NON 38 854 M€)
        assert 35_500.0 <= metrics["ebitda_ttm_m"] <= 36_000.0
        # P/TBV en devise homogène : MCap USD (171,281 / 0,92 = 186,175 Md$) / NTA (77,551 Md$) = 2,40 (et NON 2,21)
        assert 2.35 <= metrics["p_tbv"] <= 2.45
        # FCF Yield en devise homogène : 10,814 Md$ / 186,175 Md$ = 5,81 % (et NON 6,31 %)
        assert 5.70 <= snap["fcf_yield_pct"] <= 5.90


def test_sek_trading_usd_reporting_prevents_10x_valuation_distortion():
    with tempfile.TemporaryDirectory() as tmp:
        settings = Settings(_env_file=None, finance_data_dir=tmp, demo_mode=True)
        db_path = warehouse_db_path(settings)
        # 186,175 Md$ * (0,92 / 0,087) ≈ 1 968,75 Md SEK ; cours ≈ 889 SEK
        payload = _make_dual_currency_payload(
            trading_currency="SEK",
            reporting_currency="USD",
            market_cap_trading_major=1_968_750_000_000.0,
        )
        persist_eodhd_fundamentals_to_warehouse(settings, "ABB.ST", payload)
        _seed_bars(db_path, "ABB.ST", 889.2)

        built = build_screener_snapshot_from_warehouse(
            db_path, "ABB.ST", fx_map={"EUR": 1.0, "USD": 0.92, "SEK": 0.087}
        )
        assert built is not None
        snap, _ = built
        metrics = snap["metrics_json"]
        assert 2.30 <= metrics["p_tbv"] <= 2.50  # avant correctif : ~25 !
        assert 15.0 <= metrics["ev_fcf"] <= 25.0  # avant correctif : ~185 !
        assert snap["mos_intrinsic_pct"] is not None and snap["mos_intrinsic_pct"] > -150.0


def test_gbx_pence_trading_gbp_reporting_prevents_100x_altman_and_mos_distortion():
    with tempfile.TemporaryDirectory() as tmp:
        settings = Settings(_env_file=None, finance_data_dir=tmp, demo_mode=True)
        db_path = warehouse_db_path(settings)
        # Cours en pence : 7 736 GBX (= 77,36 GBP) × 2,214 Md actions ≈ 171,28 Md GBP
        payload = _make_dual_currency_payload(
            trading_currency="GBX",
            reporting_currency="GBP",
            market_cap_trading_major=171_281_000_000.0,
        )
        persist_eodhd_fundamentals_to_warehouse(settings, "ADM.LSE", payload)
        _seed_bars(db_path, "ADM.LSE", 7736.0)

        built = build_screener_snapshot_from_warehouse(
            db_path, "ADM.LSE", fx_map={"EUR": 1.0, "GBP": 1.18}
        )
        assert built is not None
        snap, _ = built
        assert snap["altman_z"] is not None and snap["altman_z"] < 10.0  # avant correctif : > 55 !
        assert snap["mos_intrinsic_pct"] is not None and snap["mos_intrinsic_pct"] > -150.0  # avant : < -5000 % !


def test_fx_fail_closed_refuses_silent_1_0_fallback_when_currency_missing():
    """Régression bug Uncle Stock 11/06/2026 (JPY manquant -> ×160 silencieux) : doit renvoyer None."""
    from app.finance_currency import conversion_factor, scale_bars_prices
    from app.finance_screener_metrics import convert_amount_to_eur

    incomplete_fx = {"EUR": 1.0, "USD": 0.92}  # JPY absent !
    assert conversion_factor("JPY", "EUR", fx_map=incomplete_fx) is None
    assert conversion_factor("USD", "JPY", fx_map=incomplete_fx) is None
    assert convert_amount_to_eur(1_000_000.0, "JPY", fx_map=incomplete_fx) is None
    assert convert_amount_to_eur(1_000_000.0, "UNKNOWN_CCY", fx_map=incomplete_fx) is None
    assert scale_bars_prices([{"date": "2026-12-01", "close": 1500.0}], None) is None
    # Même devise (JPY -> JPY) reste bien autorisée à 1.0 (ratios organiques internes)
    assert conversion_factor("JPY", "JPY", fx_map=incomplete_fx) == 1.0
    assert conversion_factor("GBX", "GBP", from_is_per_share_price=True, fx_map=incomplete_fx) == 0.01


def test_load_fx_to_eur_map_reads_all_forex_pairs_and_rejects_corrupt_spikes():
    from app.finance_screener_metrics import load_fx_to_eur_map

    with tempfile.TemporaryDirectory() as tmp:
        settings = Settings(_env_file=None, finance_data_dir=tmp, demo_mode=True)
        db_path = warehouse_db_path(settings)
        # EURGBP = 0.80 -> 1 GBP = 1.25 EUR ; USDJPY = 150 avec EURUSD = 1.10 -> 1 JPY = (1/1.10)/150 ≈ 0.0060606 EUR
        # EURCHF = 0.0001 -> spike corrompu (1 CHF = 10 000 EUR !) qui DOIT être rejeté par is_plausible_fx_to_eur
        upsert_eod_bars(db_path, "EURUSD.FOREX", [{"date": "2026-12-06", "open": 1.10, "high": 1.10, "low": 1.10, "close": 1.10, "adjusted_close": 1.10, "volume": 0}], "eodhd")
        upsert_eod_bars(db_path, "EURGBP.FOREX", [{"date": "2026-12-06", "open": 0.80, "high": 0.80, "low": 0.80, "close": 0.80, "adjusted_close": 0.80, "volume": 0}], "eodhd")
        upsert_eod_bars(db_path, "USDJPY.FOREX", [{"date": "2026-12-06", "open": 150.0, "high": 150.0, "low": 150.0, "close": 150.0, "adjusted_close": 150.0, "volume": 0}], "eodhd")
        upsert_eod_bars(db_path, "EURCHF.FOREX", [{"date": "2026-12-06", "open": 0.0001, "high": 0.0001, "low": 0.0001, "close": 0.0001, "adjusted_close": 0.0001, "volume": 0}], "eodhd")

        fx = load_fx_to_eur_map(db_path)
        assert abs(fx["USD"] - (1.0 / 1.10)) < 1e-4
        assert abs(fx["GBP"] - 1.25) < 1e-4
        assert abs(fx["JPY"] - ((1.0 / 1.10) / 150.0)) < 1e-5
        # Le tick CHF corrompu est rejeté, on conserve la référence saine (~1.06)
        assert 0.8 < fx["CHF"] < 1.5


def test_unknown_reporting_currency_fail_closed_does_not_crash_snapshot_build():
    """Régression MLZAM/BTC : si conversion_factor renvoie None, le snapshot ne crashe pas sur bars_rep=None."""
    with tempfile.TemporaryDirectory() as tmp:
        settings = Settings(_env_file=None, finance_data_dir=tmp, demo_mode=True)
        db_path = warehouse_db_path(settings)
        payload = _make_dual_currency_payload(
            trading_currency="EUR",
            reporting_currency="UNKNOWN_EXOTIC",
            market_cap_trading_major=500_000_000.0,
        )
        persist_eodhd_fundamentals_to_warehouse(settings, "EXO.PA", payload)
        _seed_bars(db_path, "EXO.PA", 12.5)

        built = build_screener_snapshot_from_warehouse(db_path, "EXO.PA", fx_map={"EUR": 1.0})
        assert built is not None
        snap, _ = built
        assert snap["mos_intrinsic_pct"] is None
        assert snap["metrics_json"]["eps_ttm_eur"] is None
