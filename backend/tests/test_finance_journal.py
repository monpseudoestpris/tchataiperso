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
