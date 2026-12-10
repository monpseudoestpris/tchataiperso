"""Non-régression : garde-fous d'ingestion EODHD sur le BPA (DilutedEPS) et le BFR (WorkingCapital).

Cas réel Air Liquide (AI.PA) : EODHD laisse `dilutedEps` vide dans le compte de résultat et fournit un
`Earnings.Annual.epsActual` gonflé (somme de semestres + entrées trimestrielles parasites, ex. 9,4153 en 2025)
alors que `NetIncome / Actions` = 3 517,9 M€ / 576,79 M = 6,10 € (valeur publiée et affichée par Uncle Stock).
"""

from app.finance_statements import parse_eodhd_fundamentals_to_series


def _payload(
    *,
    eps_actual: float | None,
    net_income: str | None = "3517900000",
    shares_in_balance: str | None = "576790000",
    outstanding_shares: float | None = None,
    balance_extra: dict[str, str] | None = None,
) -> dict:
    income_row: dict[str, str] = {"date": "2025-12-31", "totalRevenue": "26940000000"}
    if net_income is not None:
        income_row["netIncome"] = net_income
    balance_row: dict[str, str] = {"date": "2025-12-31", "totalAssets": "51910000000"}
    if shares_in_balance is not None:
        balance_row["commonStockSharesOutstanding"] = shares_in_balance
    balance_row.update(balance_extra or {})
    payload: dict = {
        "Financials": {
            "Income_Statement": {"yearly": {"2025-12-31": income_row}},
            "Balance_Sheet": {"yearly": {"2025-12-31": balance_row}},
            "Cash_Flow": {"yearly": {}},
        },
        "Earnings": {"Annual": {}},
    }
    if eps_actual is not None:
        payload["Earnings"]["Annual"]["2025-12-31"] = {"date": "2025-12-31", "epsActual": eps_actual}
    if outstanding_shares is not None:
        payload["outstandingShares"] = {
            "annual": {"0": {"date": "2025", "dateFormatted": "2025-12-31", "shares": outstanding_shares}}
        }
    return payload


def test_inflated_earnings_annual_eps_is_replaced_by_net_income_per_share():
    series = parse_eodhd_fundamentals_to_series(_payload(eps_actual=9.4153), "annual")
    assert round(series["DilutedEPS"]["2025-12-31"], 2) == 6.10


def test_reported_eps_close_to_accounting_eps_is_still_replaced_by_accounting_eps():
    # NVDA FY2025 : 2,992 USD publié (non-GAAP) vs 72,88 Md / 24,804 Md = 2,938 USD (écart 1,8 %).
    # Le BPA comptable est retenu sans tolérance pour ne jamais mélanger GAAP et non-GAAP.
    series = parse_eodhd_fundamentals_to_series(_payload(eps_actual=6.08), "annual")
    assert series["DilutedEPS"]["2025-12-31"] == 6.0991


def test_sign_flip_between_reported_and_accounting_eps_uses_accounting_eps():
    series = parse_eodhd_fundamentals_to_series(
        _payload(eps_actual=1.20, net_income="-288395000"), "annual"
    )
    assert round(series["DilutedEPS"]["2025-12-31"], 2) == -0.50


def test_reported_eps_is_kept_when_shares_are_unknown():
    series = parse_eodhd_fundamentals_to_series(
        _payload(eps_actual=9.4153, shares_in_balance=None), "annual"
    )
    assert series["DilutedEPS"]["2025-12-31"] == 9.4153


def test_shares_from_outstanding_shares_block_are_used_for_the_guard():
    series = parse_eodhd_fundamentals_to_series(
        _payload(eps_actual=9.4153, shares_in_balance=None, outstanding_shares=576790000.0), "annual"
    )
    assert series["CommonStockSharesOutstanding"]["2025-12-31"] == 576790000.0
    assert round(series["DilutedEPS"]["2025-12-31"], 2) == 6.10


def test_working_capital_uses_current_assets_minus_current_liabilities():
    # EODHD AI.PA 2025 : netWorkingCapital = 1 532,8 M€ alors que 9 989,4 - 8 757,7 = 1 231,7 M€
    payload = _payload(
        eps_actual=None,
        balance_extra={
            "totalCurrentAssets": "9989400000",
            "totalCurrentLiabilities": "8757700000",
            "netWorkingCapital": "1532800000",
        },
    )
    series = parse_eodhd_fundamentals_to_series(payload, "annual")
    assert round(series["WorkingCapital"]["2025-12-31"]) == 1231700000


def test_working_capital_falls_back_to_eodhd_field_without_current_items():
    payload = _payload(eps_actual=None, balance_extra={"netWorkingCapital": "1532800000"})
    series = parse_eodhd_fundamentals_to_series(payload, "annual")
    assert series["WorkingCapital"]["2025-12-31"] == 1532800000.0


def _two_year_payload(balance_2025: dict[str, str], cashflow_2025: dict[str, str] | None = None) -> dict:
    """Exercices 2024 (complet) et 2025 (bilan partiel EODHD) pour les dérivés de bilan."""
    return {
        "Financials": {
            "Income_Statement": {
                "yearly": {
                    "2024-12-31": {"date": "2024-12-31", "netIncome": "3306100000"},
                    "2025-12-31": {"date": "2025-12-31", "netIncome": "3517900000"},
                }
            },
            "Balance_Sheet": {
                "yearly": {
                    "2024-12-31": {
                        "date": "2024-12-31",
                        "totalStockholderEquity": "26860000000",
                        "retainedEarnings": "22270000000",
                        "longTermDebt": "8403000000",
                        "shortTermDebt": "2911000000",
                        "shortLongTermDebtTotal": "12450000000",
                        "cash": "1915000000",
                    },
                    "2025-12-31": {"date": "2025-12-31", **balance_2025},
                }
            },
            "Cash_Flow": {
                "yearly": {
                    "2025-12-31": {"date": "2025-12-31", **(cashflow_2025 or {})},
                }
            },
        },
    }


def test_net_debt_subtracts_cash_and_short_term_investments_over_eodhd_field():
    # NVDA 2026-01 : dette 11,412 Md$, cash 10,605 Md$, placements CT 51,951 Md$ ; EODHD netDebt = 0,807 Md$
    payload = _payload(
        eps_actual=None,
        balance_extra={
            "shortLongTermDebtTotal": "11412000000",
            "cash": "10605000000",
            "shortTermInvestments": "51951000000",
            "netDebt": "807000000",
        },
    )
    series = parse_eodhd_fundamentals_to_series(payload, "annual")
    assert series["NetDebt"]["2025-12-31"] == 11412000000.0 - 10605000000.0 - 51951000000.0


def test_net_debt_without_short_term_investments_subtracts_cash_only():
    payload = _payload(
        eps_actual=None,
        balance_extra={"shortLongTermDebtTotal": "13600000000", "cash": "3962000000"},
    )
    series = parse_eodhd_fundamentals_to_series(payload, "annual")
    assert series["NetDebt"]["2025-12-31"] == 13600000000.0 - 3962000000.0


def test_net_tangible_assets_derived_from_equity_minus_goodwill_and_intangibles():
    payload = _payload(
        eps_actual=None,
        balance_extra={
            "totalStockholderEquity": "26612000000",
            "goodWill": "4349000000",
            "intangibleAssets": "2339000000",
        },
    )
    series = parse_eodhd_fundamentals_to_series(payload, "annual")
    assert series["eod_balance_netTangibleAssets"]["2025-12-31"] == 19924000000.0


def test_net_tangible_assets_from_eodhd_is_kept_when_present():
    payload = _payload(
        eps_actual=None,
        balance_extra={"totalStockholderEquity": "26612000000", "goodWill": "4349000000", "netTangibleAssets": "1"},
    )
    series = parse_eodhd_fundamentals_to_series(payload, "annual")
    assert series["eod_balance_netTangibleAssets"]["2025-12-31"] == 1.0


def test_missing_retained_earnings_is_rolled_forward_with_net_income_minus_dividends():
    payload = _two_year_payload(
        {"totalStockholderEquity": "26213900000", "shortLongTermDebtTotal": "13600000000"},
        {"dividendsPaid": "-1955000000"},
    )
    series = parse_eodhd_fundamentals_to_series(payload, "annual")
    assert series["RetainedEarnings"]["2024-12-31"] == 22270000000.0
    assert series["RetainedEarnings"]["2025-12-31"] == 22270000000.0 + 3517900000.0 - 1955000000.0


def test_retained_earnings_not_estimated_without_balance_sheet_equity():
    payload = _two_year_payload({"totalAssets": "51910000000"})
    series = parse_eodhd_fundamentals_to_series(payload, "annual")
    assert "2025-12-31" not in series.get("RetainedEarnings", {})


def test_missing_long_term_debt_falls_back_to_total_debt_minus_short_term_debt():
    payload = _two_year_payload(
        {"totalStockholderEquity": "26213900000", "shortLongTermDebtTotal": "13600000000", "shortTermDebt": "2573000000"}
    )
    series = parse_eodhd_fundamentals_to_series(payload, "annual")
    assert series["LongTermDebt"]["2024-12-31"] == 8403000000.0
    assert series["LongTermDebt"]["2025-12-31"] == 13600000000.0 - 2573000000.0


def test_missing_long_term_debt_falls_back_to_total_debt_when_short_term_unknown():
    payload = _two_year_payload({"totalStockholderEquity": "26213900000", "shortLongTermDebtTotal": "13600000000"})
    series = parse_eodhd_fundamentals_to_series(payload, "annual")
    assert series["LongTermDebt"]["2025-12-31"] == 13600000000.0


# --- BPA TTM (somme des périodes couvrant exactement 12 mois) ---------------------------------

from app.finance_statements import compute_ttm_eps  # noqa: E402


def test_ttm_eps_sums_last_four_quarters():
    qtr = {"DilutedEPS": {"2025-10-31": 1.0, "2026-01-31": 1.9, "2026-04-30": 1.5, "2026-07-31": 2.1, "2026-10-31": 2.7}}
    assert compute_ttm_eps(qtr) == round(1.9 + 1.5 + 2.1 + 2.7, 4)


def test_ttm_eps_sums_last_two_semesters_for_half_year_reporters():
    # AI.PA : publications semestrielles (H2 2025 + H1 2026), et non 4 lignes = 2 ans
    qtr = {"DilutedEPS": {"2025-06-30": 3.2, "2025-12-31": 2.9757, "2026-06-30": 2.8637}}
    assert compute_ttm_eps(qtr) == round(2.9757 + 2.8637, 4)


def test_ttm_eps_is_none_when_coverage_has_a_gap():
    qtr = {"DilutedEPS": {"2025-07-31": 1.0, "2026-01-31": 1.0, "2026-04-30": 1.0, "2026-10-31": 1.0}}
    # 2026-04-30 -> 2026-10-31 = 6 mois puis 3 mois puis 6 mois : couverture 15 mois ≠ 12
    assert compute_ttm_eps(qtr) is None


def test_ttm_eps_is_none_when_latest_quarter_is_older_than_latest_fiscal_year():
    qtr = {"DilutedEPS": {"2024-12-31": 1.0, "2025-03-31": 1.0, "2025-06-30": 1.0, "2025-09-30": 1.0, "2025-12-31": 1.0}}
    assert compute_ttm_eps(qtr, not_before="2026-01-31") is None


# --- Gardes Dassault Aviation (AM.PA) & Fountaine Pajot (ALFPC.PA) ---------------------------

from app.finance_screener_metrics import compute_extended_screener_metrics  # noqa: E402
from app.finance_statements import compute_accounting_pe_ttm, compute_interim_yoy_pct  # noqa: E402


def test_net_debt_does_not_double_count_sti_when_cash_already_equals_cash_and_sti():
    # Cas réel ALFPC.PA FY25 (2025-08-31) : cash=128,60 M€ inclut déjà les 94,265 M€ de VMP
    payload = _payload(
        eps_actual=None,
        balance_extra={
            "shortLongTermDebtTotal": "42000000",
            "cash": "128600000",
            "shortTermInvestments": "94265000",
            "cashAndShortTermInvestments": "128600000",
            "totalCurrentAssets": "229300000",
            "inventory": "70400000",
            "netReceivables": "30300000",
        },
    )
    series = parse_eodhd_fundamentals_to_series(payload, "annual")
    assert series["NetDebt"]["2025-12-31"] == 42000000.0 - 128600000.0
    assert series["CashCashEquivalentsAndShortTermInvestments"]["2025-12-31"] == 128600000.0


def test_net_debt_caps_cash_plus_sti_by_current_assets_room_when_csti_missing():
    payload = _payload(
        eps_actual=None,
        balance_extra={
            "shortLongTermDebtTotal": "42000000",
            "cash": "128600000",
            "shortTermInvestments": "94265000",
            "totalCurrentAssets": "229300000",
            "inventory": "70400000",
            "netReceivables": "30300000",
        },
    )
    series = parse_eodhd_fundamentals_to_series(payload, "annual")
    assert series["NetDebt"]["2025-12-31"] == 42000000.0 - 128600000.0


def test_accounting_pe_ttm_fixes_broken_eodhd_semiannual_pe_ratio():
    # Cas réel ALFPC.PA : cours 78,80 €, S2 2025 = 8,764 €, S1 2026 = 3,1021 € (TTM = 11,8661 €)
    # EODHD Highlights.PERatio = 26,46 (calculé sur le seul S1 = 3,11 €) -> corrigé en 6,64×
    ann = {"DilutedEPS": {"2025-08-31": 17.96}}
    qtr = {"DilutedEPS": {"2025-02-28": 9.1948, "2025-08-31": 8.764, "2026-02-28": 3.1021}}
    pe = compute_accounting_pe_ttm(78.80, ann, qtr, ann_dates=["2025-08-31"], fallback_pe=26.46)
    assert pe == 6.64
    # En perte TTM, ne renvoie pas un vieux PER positif périmé
    qtr_loss = {"DilutedEPS": {"2025-02-28": 1.0, "2025-08-31": -2.0, "2026-02-28": -1.5}}
    assert compute_accounting_pe_ttm(78.80, ann, qtr_loss, ann_dates=["2025-08-31"], fallback_pe=15.0) is None


def test_semiannual_yoy_and_ttm_screener_metrics_match_dassault_aviation():
    # Cas réel AM.PA : semestres 2024-06-30, 2024-12-31, 2025-06-30, 2025-12-31, 2026-06-30
    ann = {
        "TotalRevenue": {"2024-12-31": 6239708000.0, "2025-12-31": 7425969000.0},
        "EBIT": {"2024-12-31": 527155000.0, "2025-12-31": 593500000.0},
        "EBITDA": {"2024-12-31": 761249000.0, "2025-12-31": 799563000.0},
        "OperatingCashFlow": {"2024-12-31": 1881069000.0, "2025-12-31": 1848529000.0},
        "CapitalExpenditure": {"2024-12-31": 345885000.0, "2025-12-31": 194738000.0},
        "FreeCashFlow": {"2024-12-31": 1535184000.0, "2025-12-31": 1653791000.0},
        "NetIncome": {"2024-12-31": 923824000.0, "2025-12-31": 977247000.0},
        "DilutedEPS": {"2024-12-31": 11.78, "2025-12-31": 12.52},
        "TotalAssets": {"2024-12-31": 29114819000.0, "2025-12-31": 32894565000.0},
        "StockholdersEquity": {"2024-12-31": 6331991000.0, "2025-12-31": 6663651000.0},
        "eod_balance_netTangibleAssets": {"2024-12-31": 6165711000.0, "2025-12-31": 6440030000.0},
        "NetDebt": {"2024-12-31": -8247659000.0, "2025-12-31": -9236044000.0},
    }
    qtr = {
        "TotalRevenue": {"2024-06-30": 2606378000.0, "2024-12-31": 3633330000.0, "2025-06-30": 2933027000.0, "2025-12-31": 4572366000.0, "2026-06-30": 4256029000.0},
        "EBIT": {"2024-06-30": 168980000.0, "2024-12-31": 358175000.0, "2025-06-30": 185692000.0, "2025-12-31": 436240000.0, "2026-06-30": 330818000.0},
        "EBITDA": {"2024-06-30": 257112000.0, "2024-12-31": 456124000.0, "2025-06-30": 284954000.0, "2025-12-31": 543041000.0, "2026-06-30": 432727000.0},
        "OperatingCashFlow": {"2024-06-30": 2033057000.0, "2024-12-31": -151988000.0, "2025-06-30": 1641800000.0, "2025-12-31": 206729000.0, "2026-06-30": 1254767000.0},
        "CapitalExpenditure": {"2024-06-30": 165157000.0, "2024-12-31": 148342000.0, "2025-06-30": 101602000.0, "2025-12-31": 63478000.0, "2026-06-30": 61439000.0},
        "FreeCashFlow": {"2024-06-30": 1867900000.0, "2024-12-31": -300330000.0, "2025-06-30": 1540198000.0, "2025-12-31": 143251000.0, "2026-06-30": 1193328000.0},
        "NetIncome": {"2024-06-30": 476197000.0, "2024-12-31": 447627000.0, "2025-06-30": 334438000.0, "2025-12-31": 642809000.0, "2026-06-30": 360358000.0},
        "DilutedEPS": {"2024-06-30": 6.0543, "2024-12-31": 5.7203, "2025-06-30": 4.2753, "2025-12-31": 8.244, "2026-06-30": 4.67},
        "TotalAssets": {"2025-12-31": 32894565000.0, "2026-06-30": 34182606000.0},
        "StockholdersEquity": {"2025-12-31": 6663651000.0, "2026-06-30": 6555083000.0},
        "eod_balance_netTangibleAssets": {"2025-12-31": 6440030000.0, "2026-06-30": 6337559000.0},
        "NetDebt": {"2025-12-31": -9236044000.0, "2026-06-30": -9914067000.0},
    }
    # S1 2026 (4,67) vs S1 2025 (4,2753) = +9,23 % (et non vs S1 2024 = -22,86 %)
    assert compute_interim_yoy_pct(qtr, "DilutedEPS") == round(((4.67 - 4.2753) / 4.2753) * 100.0, 2)

    m = compute_extended_screener_metrics(
        symbol="AM.PA",
        currency="EUR",
        reporting_currency="EUR",
        sector="Industrials",
        industry="Aerospace & Defense",
        price=327.2,
        market_cap=22512117760.0,
        dividend_yield_pct=1.59,
        op_margin_pct=8.69,
        roic_pct=7.2,
        piotroski_f=5.0,
        altman_z=1.16,
        bars=[],
        ann_series=ann,
        ann_dates=["2024-12-31", "2025-12-31"],
        qtr_series=qtr,
        qtr_dates=sorted(qtr["DilutedEPS"]),
    )
    assert m["eps_ttm_eur"] == 12.91
    assert m["cfo_ttm_m"] == 1461.50
    assert m["fcf_ttm_m"] == 1336.58
    assert m["ebit_ttm_m"] == 767.06
    assert m["ebitda_ttm_m"] == 975.77
    assert m["net_debt_m"] == -9914.07
    assert m["eps_q_yoy_pct"] == 9.23


def test_hybrid_semiannual_to_quarterly_transition_ttm_stellantis():
    """Régression STLAP.PA : S2 2025 (6 mois) suivi de T1/T2/T3 2026 (3 mois chacun) ne doit pas sommer 15 mois."""
    from app.finance_statements import compute_ttm_eps, compute_ttm_flow

    ann = {
        "TotalRevenue": {"2025-12-31": 153_508.0},
        "DilutedEPS": {"2025-12-31": -7.7487},
        "OperatingCashFlow": {"2025-12-31": -4_650.0},
    }
    qtr = {
        "TotalRevenue": {
            "2025-03-31": 35_813.0,
            "2025-06-30": 74_261.0,  # S1 (6 mois)
            "2025-09-30": 37_206.0,  # T3 seul (3 mois)
            "2025-12-31": 79_247.0,  # S2 complet (6 mois : 74_261 + 79_247 = 153_508)
            "2026-03-31": 38_132.0,
            "2026-06-30": 43_482.0,
            "2026-09-30": 37_611.0,
        },
        "DilutedEPS": {
            "2025-03-31": 0.6895,
            "2025-06-30": -0.7771,
            "2025-09-30": 0.0,
            "2025-12-31": -6.9630,  # S2 complet (-0.7771 - 6.9630 = -7.7401 ≈ -7.7487)
            "2026-03-31": 0.1346,
            "2026-06-30": 0.0912,
            "2026-09-30": -0.1620,
        },
        "OperatingCashFlow": {
            "2025-03-31": -2_846.0,
            "2025-06-30": -2_287.0,
            "2025-09-30": -4_551.0,
            "2025-12-31": -2_363.0,  # S2 complet (-2_287 - 2_363 = -4_650)
            "2026-03-31": -2_718.0,
            "2026-06-30": -169.0,
            "2026-09-30": -3_930.0,
        },
    }
    rev_ttm = compute_ttm_flow(qtr, "TotalRevenue", ann_series=ann, not_before="2025-12-31", strictly_after=True, round_digits=2)
    eps_ttm = compute_ttm_eps(qtr, ann_series=ann, not_before="2025-12-31")
    cfo_ttm = compute_ttm_flow(qtr, "OperatingCashFlow", ann_series=ann, not_before="2025-12-31", strictly_after=True, round_digits=2)

    assert rev_ttm == 158_848.5  # ~157.6 Md€ Uncle Stock (et non 198_472 sur 15 mois !)
    assert eps_ttm == -3.4177    # ~-3.46 € Uncle Stock (et non -6.90 € sur 15 mois !)
    assert cfo_ttm == -7_998.5   # ~-7_979.5 M€ Uncle Stock (et non -9_180 M€ !)
