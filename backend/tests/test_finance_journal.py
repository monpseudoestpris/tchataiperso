"""Tests unitaires et API pour Le Journal de la Bourse (`finance_journal.py`)."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.auth import hash_password
from app.config import Settings
from app.finance_journal import (
    _looks_french,
    _translate_articles_to_french,
    build_finance_journal,
    is_valid_journal_article,
    resolve_user_followed_universe,
)
from app.finance_portfolio import add_portfolio_holding, create_user_portfolio
from app.finance_warehouse import init_warehouse, save_snapshot, warehouse_db_path
from app.main import create_app
from app.models import Base, User
from app.offline_mode import set_offline_mode


def test_is_valid_journal_article_rejects_homepages_and_quote_pages() -> None:
    bad_cases = [
        ("https://www.boursorama.com/", "Boursorama : Bourse en direct, cours et actualités", "Suivez la bourse"),
        ("https://www.zonebourse.com/bourse/actions/", "Cours de la bourse et palmarès des actions", "Toutes les actions"),
        ("https://www.boursorama.com/cours/1rPAI/", "Cours Air Liquide AI - Bourse de Paris", "Cotations en direct"),
        ("https://finance.yahoo.com/quote/AAPL", "Apple Inc. (AAPL) Stock Price, News, Quote", "Live quote"),
        ("https://www.lesechos.fr/finance-marches", "Finance - Marchés : Toute l'actualité boursière", "Rubrique"),
        ("https://www.zonebourse.com/actualite-bourse/?q=cac40", "Recherche CAC 40 sur Zonebourse", "Résultats"),
        ("https://www.reuters.com/markets/europe/article-2026-12-18/", "Court", "Snippet"),
        ("javascript:alert(1)", "Air Liquide annonce une hausse historique de son dividende annuel", "Snippet long"),
    ]
    for url, title, snippet in bad_cases:
        assert is_valid_journal_article(url, title, snippet, strict_web_filter=True) is False, f"Aurait dû rejeter: {url}"

    good_cases = [
        (
            "https://www.lesechos.fr/finance-marches/marches-financiers/le-cac-40-profite-du-rebond-des-valeurs-industrielles-2145678",
            "Le CAC 40 profite du rebond des valeurs industrielles et du luxe en séance",
            "L'indice parisien progresse nettement porté par Air Liquide et LVMH après les chiffres d'inflation.",
        ),
        (
            "https://www.zonebourse.com/actualite-bourse/TotalEnergies-devoile-une-hausse-de-son-cash-flow-libre-au-trimestre-48912345/",
            "TotalEnergies dévoile une hausse de son cash-flow libre au troisième trimestre",
            "Le groupe énergétique confirme ses objectifs de distribution aux actionnaires et son programme de rachats.",
        ),
        (
            "https://www.reuters.com/markets/europe/european-shares-rise-ecb-signals-steady-rates-2026-12-18/",
            "European shares rise as ECB signals steady rates into early 2027",
            "Benchmark STOXX 600 advanced 0.8% led by industrials and healthcare stocks.",
        ),
    ]
    for url, title, snippet in good_cases:
        assert is_valid_journal_article(url, title, snippet, strict_web_filter=True) is True, f"Aurait dû accepter: {url}"


def test_resolve_user_followed_universe_isolates_users(tmp_path) -> None:
    settings = Settings(_env_file=None, demo_mode=True, data_dir=tmp_path)
    db_path = warehouse_db_path(settings)
    init_warehouse(db_path)

    p_a = create_user_portfolio(db_path, "user-a", name="PEA A", account_type="pea")
    add_portfolio_holding(db_path, "user-a", p_a["id"], symbol="AI.PA", name="Air Liquide", quantity=10, avg_cost=165.0)

    p_b = create_user_portfolio(db_path, "user-b", name="CTO B", account_type="cto")
    add_portfolio_holding(db_path, "user-b", p_b["id"], symbol="NVDA.US", name="NVIDIA", quantity=5, avg_cost=120.0)

    comps_a, idxs_a = resolve_user_followed_universe(settings, "user-a")
    comps_b, _ = resolve_user_followed_universe(settings, "user-b")

    assert [c["symbol"] for c in comps_a] == ["AI.PA"]
    assert [c["symbol"] for c in comps_b] == ["NVDA.US"]
    # Fallback sur les grands indices major quand aucune préférence n'est définie
    assert len(idxs_a) >= 4
    assert any(i["code"] == "CAC40" for i in idxs_a)


@pytest.mark.anyio
async def test_build_finance_journal_aggregates_and_respects_offline(tmp_path, monkeypatch) -> None:
    settings = Settings(_env_file=None, demo_mode=False, data_dir=tmp_path, searxng_url="http://searxng.local")
    db_path = warehouse_db_path(settings)
    init_warehouse(db_path)

    p_a = create_user_portfolio(db_path, "user-a", name="Mon PEA", account_type="pea")
    add_portfolio_holding(db_path, "user-a", p_a["id"], symbol="AI.PA", name="Air Liquide", quantity=10, avg_cost=165.0)

    async def _fake_eod_feed(_settings, symbol, *, refresh=False, limit=20):
        if symbol == "AI.PA":
            return {
                "provider": "eodhd",
                "source": "EOD Historical Data",
                "items": [
                    {
                        "title": "Air Liquide signe un contrat majeur dans l'hydrogène bas carbone",
                        "url": "https://www.zonebourse.com/actualite-bourse/Air-Liquide-contrat-hydrogene-48999111/",
                        "source": "zonebourse.com",
                        "published_at": "2026-12-18 09:30",
                        "snippet": "Le spécialiste des gaz industriels investit 200 millions d'euros en Europe.",
                        "tags": ["HYDROGEN", "EARNINGS"],
                        "sentiment": {"polarity": 0.62, "pos": 0.7, "neu": 0.25, "neg": 0.05},
                    }
                ],
            }
        if symbol == "FCHI.INDX":
            return {
                "provider": "eodhd",
                "source": "EOD Historical Data",
                "items": [
                    {
                        "title": "Le CAC 40 ouvre en hausse de 0,6 % porté par le luxe et l'industrie",
                        "url": "https://www.boursorama.com/bourse/actualites/le-cac-40-ouvre-en-hausse-portee-par-le-luxe-99112233/",
                        "source": "boursorama.com",
                        "published_at": "2026-12-18 09:05",
                        "snippet": "La Bourse de Paris démarre la séance dans le vert.",
                        "tags": ["CAC40"],
                        "sentiment": {"polarity": 0.35},
                    }
                ],
            }
        return {"provider": "eodhd", "source": "EOD Historical Data", "items": []}

    async def _fake_searx(_url, query, *, time_range="week", categories="news", limit=18):
        if "conseil bourse" in query or "gérant" in query or "dette souveraine" in query or "comment investir" in query:
            return [
                {
                    "id": "https://lerevenu.com/placements/bourse/comment-investir-en-actions-a-dividendes-en-2026-445566",
                    "title": "Comment investir en actions à dividendes sûrs dans un contexte de taux et dettes souveraines",
                    "url": "https://www.lerevenu.com/placements/bourse/comment-investir-en-actions-a-dividendes-en-2026-445566",
                    "source": "lerevenu.com",
                    "published_at": "2026-12-18 07:30",
                    "snippet": "Les gérants privilégient les bilans solides face aux déficits publics.",
                    "origin": "searxng",
                    "category": "press",
                    "preferred_domain": True,
                    "sentiment": None,
                    "sentiment_label": "neutral",
                    "tags": [],
                    "symbols": [],
                    "indices": [],
                }
            ]
        return [
            {
                "id": "https://lesechos.fr/finance-marches/marches-financiers/les-marches-europeens-saluent-la-bce-2149000",
                "title": "Les marchés européens saluent la trajectoire des taux de la BCE",
                "url": "https://www.lesechos.fr/finance-marches/marches-financiers/les-marches-europeens-saluent-la-bce-2149000",
                "source": "lesechos.fr",
                "published_at": "2026-12-18 08:15",
                "snippet": "Les principales places européennes progressent après le discours de Francfort.",
                "origin": "searxng",
                "category": "press",
                "preferred_domain": True,
                "sentiment": None,
                "sentiment_label": "neutral",
                "tags": [],
                "symbols": [],
                "indices": [],
            }
        ]

    monkeypatch.setattr("app.finance_journal.get_cached_or_fetch_eodhd_news_feed", _fake_eod_feed)
    monkeypatch.setattr("app.finance_journal._query_searxng_news", _fake_searx)

    edition = await build_finance_journal(settings, "user-a", refresh=True)
    assert edition["from_cache"] is False
    assert edition["stats"]["companies_count"] == 1
    assert edition["sections"]["companies_news"][0]["sentiment_label"] == "positive"
    assert edition["sections"]["companies_news"][0]["symbols"] == ["AI.PA"]
    assert edition["stats"]["indices_count"] >= 1
    assert edition["stats"]["press_count"] >= 1
    assert edition["stats"]["advisory_count"] >= 1
    assert edition["sections"]["advisory_news"][0]["category"] == "advisory"
    assert len(edition["company_digests"]) == 1
    assert edition["company_digests"][0]["symbol"] == "AI.PA"
    assert edition["company_digests"][0]["trend_label"] == "bullish"
    assert edition["company_digests"][0]["article_count"] == 1

    # Passage en Mode Hors-Ligne : doit lire le cache local sans aucun appel réseau
    def _boom(*_args, **_kwargs):
        raise AssertionError("Aucun appel réseau ne doit avoir lieu hors-ligne")

    monkeypatch.setattr("app.finance_journal.get_cached_or_fetch_eodhd_news_feed", _boom)
    monkeypatch.setattr("app.finance_journal._query_searxng_news", _boom)
    set_offline_mode(settings, True)
    try:
        offline_edition = await build_finance_journal(settings, "user-a", refresh=True)
        assert offline_edition["offline"] is True
        assert offline_edition["from_cache"] is True
        assert offline_edition["stats"]["companies_count"] == 1
    finally:
        set_offline_mode(settings, False)


def test_finance_journal_api_offline_guard(tmp_path) -> None:
    settings = Settings(
        _env_file=None,
        demo_mode=True,
        data_dir=tmp_path,
        database_url=f"sqlite:///{tmp_path / 'app.db'}",
    )
    app = create_app(settings)
    origin = settings.origins[0]
    Base.metadata.create_all(app.state.engine)
    with app.state.sessions() as db:
        if not db.scalar(select(User).where(User.username == "journal_tester")):
            db.add(
                User(
                    username="journal_tester",
                    password_hash=hash_password("correct horse battery"),
                    is_admin=True,
                )
            )
            db.commit()

    db_path = warehouse_db_path(settings)
    init_warehouse(db_path)

    # Pré-remplir un snapshot local news pour vérifier la reconstruction hors-ligne
    save_snapshot(
        db_path,
        "AI.PA",
        "eodhd",
        "news",
        None,
        {
            "provider": "eodhd",
            "source": "EOD Historical Data",
            "items": [
                {
                    "title": "Air Liquide maintient sa croissance rentable au quatrième trimestre",
                    "url": "https://www.lesechos.fr/industrie-services/energie-environnement/air-liquide-croissance-2199999",
                    "source": "lesechos.fr",
                    "published_at": "2026-12-17 18:00",
                    "snippet": "Résultats solides et marges opérationnelles en progression.",
                    "sentiment": {"polarity": 0.4},
                }
            ],
        },
    )

    with TestClient(app, base_url=origin, headers={"Origin": origin}) as client:
        login = client.post(
            "/api/auth/login",
            json={"username": "journal_tester", "password": "correct horse battery"},
        )
        assert login.status_code == 200
        set_offline_mode(settings, True)
        try:
            r_get = client.get("/api/finance/journal")
            assert r_get.status_code == 200
            body = r_get.json()
            assert body["offline"] is True
            assert "sections" in body

            r_ref = client.post("/api/finance/journal/refresh")
            assert r_ref.status_code == 503
        finally:
            set_offline_mode(settings, False)


@pytest.mark.anyio
async def test_journal_french_detection_and_translation(tmp_path, monkeypatch) -> None:
    assert _looks_french("Le CAC 40 progresse grâce aux valeurs industrielles") is True
    assert _looks_french("Apple shares rise after strong quarterly earnings beat Wall Street expectations") is False

    settings = Settings(_env_file=None, demo_mode=False, data_dir=tmp_path)
    monkeypatch.setattr("app.finance_journal.has_llm_access", lambda *_a, **_kw: True)

    async def _fake_batch(_settings, _model, batch):
        return {
            idx: (
                "Les actions Apple progressent après des résultats trimestriels solides",
                "Le groupe dépasse les attentes de Wall Street sur le chiffre d'affaires.",
            )
            for idx, _ in batch
        }

    monkeypatch.setattr("app.finance_journal._translate_batch_to_french", _fake_batch)

    articles = [
        {
            "title": "Le CAC 40 progresse grâce aux valeurs industrielles",
            "snippet": "La Bourse de Paris termine la séance en hausse.",
        },
        {
            "title": "Apple shares rise after strong quarterly earnings beat Wall Street expectations",
            "snippet": "The company reported higher revenue and strong services growth.",
        },
    ]
    count = await _translate_articles_to_french(settings, articles)
    assert count == 1
    assert articles[0].get("translated") is None
    assert articles[1]["translated"] is True
    assert articles[1]["original_title"].startswith("Apple shares rise")
    assert "Apple progressent" in articles[1]["title"]


@pytest.mark.anyio
async def test_build_finance_journal_merges_eodhd_market_and_macro_news(tmp_path, monkeypatch) -> None:
    """Vérifie l'intégration des flux EODHD général (`press_news`) et macro (`advisory_news`),
    la conservation des tickers/sentiments, le fonctionnement sans SearXNG, le zéro-écrasement
    et la reconstruction hors-ligne depuis les snapshots locaux."""
    settings = Settings(
        _env_file=None,
        demo_mode=False,
        data_dir=tmp_path,
        searxng_url="",
        eod_historical_data_key="test-eod-key",
    )
    db_path = warehouse_db_path(settings)
    init_warehouse(db_path)

    p_a = create_user_portfolio(db_path, "user-eod", name="Mon PEA", account_type="pea")
    add_portfolio_holding(db_path, "user-eod", p_a["id"], symbol="AI.PA", name="Air Liquide", quantity=10, avg_cost=165.0)

    async def _empty_ticker_feed(_settings, _symbol, *, refresh=False, limit=20):
        return {"provider": "eodhd", "source": "EOD Historical Data", "items": []}

    calls: list[tuple[str | None, int]] = []

    async def _fake_market_news(_api_key, *, topic=None, limit=30):
        calls.append((topic, limit))
        if topic == "economy":
            return [
                {
                    "title": "La BCE observe un ralentissement graduel de l'inflation en zone euro",
                    "url": "https://www.reuters.com/markets/europe/ecb-inflation-slows-2026-12-30/",
                    "source": "reuters.com",
                    "published_at": "2026-12-30 08:45",
                    "snippet": "Les membres du conseil des gouverneurs restent attentifs aux salaires et aux taux.",
                    "tags": ["ECONOMY", "ECB"],
                    "symbols": ["AI.PA"],
                    "sentiment": {"polarity": 0.28, "pos": 0.45, "neu": 0.45, "neg": 0.1},
                }
            ]
        return [
            {
                "title": "Wall Street termine proche de ses records grâce aux valeurs technologiques",
                "url": "https://www.marketwatch.com/story/wall-street-records-tech-2026-12-30",
                "source": "marketwatch.com",
                "published_at": "2026-12-30 09:15",
                "snippet": "Les indices américains progressent sur fond de résultats trimestriels solides.",
                "tags": ["FINANCIAL RESULTS", "MARKETS"],
                "symbols": ["AI.PA", "NVDA.US"],
                "sentiment": {"polarity": 0.51, "pos": 0.65, "neu": 0.3, "neg": 0.05},
            }
        ]

    monkeypatch.setattr("app.finance_journal.get_cached_or_fetch_eodhd_news_feed", _empty_ticker_feed)
    monkeypatch.setattr("app.finance_journal_eodhd.fetch_eodhd_market_news", _fake_market_news)

    edition = await build_finance_journal(settings, "user-eod", refresh=True)
    assert len(calls) == 2
    assert (None, 30) in calls
    assert ("economy", 15) in calls

    # Même sans SearXNG, press_news et advisory_news sont alimentés par EODHD
    assert edition["stats"]["press_count"] == 1
    assert edition["stats"]["advisory_count"] == 1

    press_art = edition["sections"]["press_news"][0]
    assert press_art["origin"] == "eodhd"
    assert press_art["category"] == "press"
    assert press_art["sentiment_label"] == "positive"
    assert press_art["symbols"] == ["AI.PA", "NVDA.US"]
    assert press_art["company_names"] == {"AI.PA": "Air Liquide"}

    adv_art = edition["sections"]["advisory_news"][0]
    assert adv_art["origin"] == "eodhd"
    assert adv_art["category"] == "advisory"
    assert "Macro EODHD" in adv_art["tags"]
    assert adv_art["sentiment_label"] == "positive"

    # Zéro-écrasement : si EODHD échoue sur un refresh suivant, le cache local est conservé
    async def _failing_market_news(_api_key, *, topic=None, limit=30):
        return None

    monkeypatch.setattr("app.finance_journal_eodhd.fetch_eodhd_market_news", _failing_market_news)
    edition_retry = await build_finance_journal(settings, "user-eod", refresh=True)
    assert edition_retry["stats"]["press_count"] == 1
    assert edition_retry["stats"]["advisory_count"] == 1

    # Reconstruction hors-ligne pour un AUTRE utilisateur sans cache __JOURNAL__ dédié
    def _boom(*_args, **_kwargs):
        raise AssertionError("Aucun appel réseau ne doit avoir lieu hors-ligne")

    monkeypatch.setattr("app.finance_journal_eodhd.fetch_eodhd_market_news", _boom)
    set_offline_mode(settings, True)
    try:
        offline_other = await build_finance_journal(settings, "user-fresh-offline", refresh=True)
        assert offline_other["offline"] is True
        assert offline_other["stats"]["press_count"] == 1
        assert offline_other["stats"]["advisory_count"] == 1
        assert offline_other["sections"]["press_news"][0]["origin"] == "eodhd"
        assert offline_other["sections"]["advisory_news"][0]["origin"] == "eodhd"
    finally:
        set_offline_mode(settings, False)


@pytest.mark.anyio
async def test_journal_filters_unrelated_company_news_and_resolves_manual_apple(tmp_path, monkeypatch) -> None:
    """Reproduit les 2 bugs signalés :
    1) Des dépêches hors-sujet (Bitcoin, FTSE 100, Fed) rattachées à TTE.PA/EC.PA doivent être filtrées.
    2) Les livrets/fonds euros/comptes bancaires/EUFUND sont exclus du Journal des entreprises et un
       libellé manuel comme `ACTION APPLE INC` est résolu localement vers `AAPL.US`.
    """
    from app.finance_journal_eodhd import is_article_relevant_to_company, is_non_equity_journal_holding
    from app.finance_warehouse import _connect

    assert is_non_equity_journal_holding("LIVRET A", "Livret A") is True
    assert is_non_equity_journal_holding("FONDS EURO GÉNÉRAL", "Fonds Euro Général") is True
    assert is_non_equity_journal_holding("COMTE BANQUE", "Comte banque") is True
    assert is_non_equity_journal_holding("COMPTE INDIVIDUEL", "compte individuel") is True
    assert is_non_equity_journal_holding("SUR000001719.EUFUND", "Fonds EU", "fund") is True
    assert is_non_equity_journal_holding("TTE.PA", "TotalEnergies SE", "stock") is False

    # Pertinence par société
    bitcoin_art = {
        "title": "Le Bitcoin se dirige vers quelque chose qu'il n'a jamais fait auparavant",
        "snippet": "Les cryptomonnaies évoluent dans un marché volatil.",
    }
    ftse_art = {
        "title": "FTSE 100 aujourd'hui : Les actions baissent alors que les investisseurs pèsent les restrictions",
        "snippet": "La Bourse de Londres recule en séance, tandis que TotalEnergies et Shell évoluent en ordre dispersé.",
    }
    total_art = {
        "title": "TotalEnergies augmente sa production de GNL au quatrième trimestre",
        "snippet": "Le groupe énergétique français confirme ses perspectives de cash-flow.",
    }
    assert is_article_relevant_to_company(bitcoin_art, "TTE.PA", "TotalEnergies SE") is False
    assert is_article_relevant_to_company(ftse_art, "TTE.PA", "TotalEnergies SE") is False
    assert is_article_relevant_to_company(total_art, "TTE.PA", "TotalEnergies SE") is True

    settings = Settings(_env_file=None, demo_mode=False, data_dir=tmp_path, searxng_url="")
    db_path = warehouse_db_path(settings)
    init_warehouse(db_path)

    # Peupler l'entrepôt avec APC.XETRA ('Apple Inc' sans point) ET AAPL.US ('Apple Inc.' avec point)
    # pour vérifier que la cotation principale US gagne toujours sur XETRA.
    with _connect(db_path) as conn:
        conn.execute(
            """
            INSERT OR REPLACE INTO finance_instruments (symbol, eod_ticker, yahoo_symbol, short_name, long_name, exchange, currency)
            VALUES
                ('APC.XETRA', 'APC.XETRA', 'APC.DE', 'Apple Inc', 'Apple Inc', 'XETRA', 'EUR'),
                ('AAPL.US', 'AAPL.US', 'AAPL', 'Apple Inc.', 'Apple Inc.', 'US', 'USD')
            """
        )
        conn.commit()

    port = create_user_portfolio(db_path, "user-real", name="Mon Portefeuille", account_type="cto")
    add_portfolio_holding(db_path, "user-real", port["id"], symbol="LIVRET A", name="Livret A", quantity=1, avg_cost=22950.0)
    add_portfolio_holding(db_path, "user-real", port["id"], symbol="FONDS EURO GÉNÉRAL", name="Fonds Euro Général", quantity=1, avg_cost=50000.0)
    add_portfolio_holding(db_path, "user-real", port["id"], symbol="COMTE BANQUE", name="Comte banque", quantity=1, avg_cost=15000.0)
    add_portfolio_holding(db_path, "user-real", port["id"], symbol="SUR000001719.EUFUND", name="Fonds EU", asset_type="fund", quantity=100, avg_cost=120.0)
    add_portfolio_holding(db_path, "user-real", port["id"], symbol="TTE.PA", name="TotalEnergies SE", quantity=20, avg_cost=60.0)
    add_portfolio_holding(db_path, "user-real", port["id"], symbol="ACTION APPLE INC", name="Action Apple INC", quantity=10, avg_cost=200.0)

    comps, _ = resolve_user_followed_universe(settings, "user-real")
    syms = [c["symbol"] for c in comps]
    assert "AAPL.US" in syms
    assert "TTE.PA" in syms
    assert all(s not in syms for s in ("LIVRET A", "FONDS EURO GÉNÉRAL", "COMTE BANQUE", "SUR000001719.EUFUND", "ACTION APPLE INC"))

    async def _fake_eod_feed(_settings, symbol, *, refresh=False, limit=20):
        if symbol == "TTE.PA":
            return {
                "provider": "eodhd",
                "source": "EOD Historical Data",
                "items": [
                    {
                        "title": bitcoin_art["title"],
                        "url": "https://finance.yahoo.com/news/bitcoin-something-never-done-123456.html",
                        "source": "finance.yahoo.com",
                        "published_at": "2026-12-21 12:30",
                        "snippet": bitcoin_art["snippet"],
                        "sentiment": {"polarity": 0.0},
                    },
                    {
                        "title": total_art["title"],
                        "url": "https://www.zonebourse.com/actualite-bourse/TotalEnergies-gnl-48900001/",
                        "source": "zonebourse.com",
                        "published_at": "2026-12-21 10:00",
                        "snippet": total_art["snippet"],
                        "sentiment": {"polarity": 0.48},
                    },
                ],
            }
        if symbol == "AAPL.US":
            return {
                "provider": "eodhd",
                "source": "EOD Historical Data",
                "items": [
                    {
                        "title": "Apple dévoile une croissance record de ses services au trimestre",
                        "url": "https://www.reuters.com/technology/apple-services-record-2026-12-21/",
                        "source": "reuters.com",
                        "published_at": "2026-12-21 11:00",
                        "snippet": "Apple dépasse les attentes du marché grâce à l'App Store et iCloud.",
                        "sentiment": {"polarity": 0.55},
                    }
                ],
            }
        return {"provider": "eodhd", "source": "EOD Historical Data", "items": []}

    monkeypatch.setattr("app.finance_journal.get_cached_or_fetch_eodhd_news_feed", _fake_eod_feed)

    edition = await build_finance_journal(settings, "user-real", refresh=True)
    by_sym = {d["symbol"]: d for d in edition["company_digests"]}
    assert "TTE.PA" in by_sym
    assert "AAPL.US" in by_sym
    assert "LIVRET A" not in by_sym
    # Seul le vrai article TotalEnergies est conservé (Bitcoin rejeté)
    assert by_sym["TTE.PA"]["article_count"] == 1
    assert "TotalEnergies" in by_sym["TTE.PA"]["articles"][0]["title"]
    # Apple reçoit bien ses dépêches via AAPL.US
    assert by_sym["AAPL.US"]["article_count"] == 1
    assert "Apple" in by_sym["AAPL.US"]["articles"][0]["title"]
