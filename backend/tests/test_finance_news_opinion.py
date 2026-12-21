"""Tests de l'avis de tendance sur les news d'une action et du cache persistant."""

from __future__ import annotations

import asyncio
from pathlib import Path
from typing import Any

from pydantic import SecretStr

from app.config import Settings
from app.finance_news import (
    classify_news_article_sentiment,
    compute_stock_news_opinion,
    get_cached_or_fetch_eodhd_news_feed,
    merge_stored_news_items,
)
from app.finance_warehouse import init_warehouse, save_snapshot, warehouse_db_path


def _make_settings(tmp_path: Path, *, demo_mode: bool = False, eod_key: str = "test-key") -> Settings:
    return Settings(
        _env_file=None,
        demo_mode=demo_mode,
        app_data_dir=tmp_path / "app_data",
        finance_data_dir=tmp_path / "finance_data",
        eod_historical_data_key=SecretStr(eod_key) if eod_key else SecretStr(""),
    )


def test_classify_article_eodhd_and_lexical_fallback() -> None:
    assert classify_news_article_sentiment({"title": "X", "sentiment": {"polarity": 0.42}})[0] == "positive"
    assert classify_news_article_sentiment({"title": "X", "sentiment": {"polarity": -0.31}})[0] == "negative"
    assert classify_news_article_sentiment({"title": "X", "sentiment": {"polarity": 0.05}})[0] == "neutral"

    # Repli lexical EN/FR quand la polarité EODHD est absente (ex. Yahoo Finance)
    lbl_pos, score_pos, src_pos = classify_news_article_sentiment(
        {"title": "Air Liquide beats earnings and raises guidance with record profit", "snippet": ""}
    )
    assert lbl_pos == "positive"
    assert src_pos == "lexical"
    assert score_pos is not None and score_pos > 0

    lbl_neg, score_neg, src_neg = classify_news_article_sentiment(
        {"title": "Avertissement sur résultats : chute du titre après une enquête antitrust", "snippet": ""}
    )
    assert lbl_neg == "negative"
    assert src_neg == "lexical"
    assert score_neg is not None and score_neg < 0

    lbl_neu, score_neu, src_neu = classify_news_article_sentiment(
        {"title": "Calendrier de l'assemblée générale annuelle", "snippet": ""}
    )
    assert lbl_neu == "neutral"
    assert src_neu == "lexical"
    assert score_neu == 0.0


def test_compute_stock_news_opinion_trends_and_average_score() -> None:
    pos_items = [
        {"title": "A", "sentiment": {"polarity": 0.40}},
        {"title": "B", "sentiment": {"polarity": 0.25}},
        {"title": "C", "sentiment": {"polarity": 0.02}},
    ]
    op_pos = compute_stock_news_opinion(pos_items)
    assert op_pos["trend"] == "positive"
    assert op_pos["label"] == "Tendance positive"
    assert op_pos["positive_count"] == 2
    assert op_pos["neutral_count"] == 1
    assert op_pos["negative_count"] == 0
    assert op_pos["total_count"] == 3
    assert op_pos["avg_score"] == round((0.40 + 0.25 + 0.02) / 3, 3)
    assert op_pos["signal_source"] == "eodhd"

    neg_items = [
        {"title": "A", "sentiment": {"polarity": -0.50}},
        {"title": "B", "sentiment": {"polarity": -0.30}},
    ]
    op_neg = compute_stock_news_opinion(neg_items)
    assert op_neg["trend"] == "negative"
    assert op_neg["label"] == "Tendance négative"
    assert op_neg["avg_score"] == -0.4

    # Sans polarité EODHD -> score moyen estimé via lexical
    yahoo_items = [
        {"title": "Company surges on strong growth and dividend hike"},
        {"title": "Analysts upgrade stock to outperform"},
        {"title": "Annual meeting scheduled for May"},
    ]
    op_lex = compute_stock_news_opinion(yahoo_items)
    assert op_lex["trend"] == "positive"
    assert op_lex["avg_polarity"] is None
    assert op_lex["avg_score"] is not None and op_lex["avg_score"] > 0
    assert op_lex["signal_source"] == "lexical"

    # Sans articles mais avec sentiment_summary 90j
    op_sum = compute_stock_news_opinion([], {"avg_normalized": -0.22})
    assert op_sum["trend"] == "negative"
    assert op_sum["avg_score"] == -0.22
    assert op_sum["signal_source"] == "sentiment_summary"

    # Aucune donnée
    op_empty = compute_stock_news_opinion([], None)
    assert op_empty["available"] is False
    assert op_empty["label"] == "Non disponible"
    assert op_empty["trend"] == "neutral"
    assert op_empty["avg_score"] is None
    assert op_empty["signal_source"] == "none"


def test_news_feed_persists_stored_articles_without_refetch_and_merges_on_refresh(
    tmp_path: Path,
    monkeypatch: Any,
) -> None:
    settings = _make_settings(tmp_path, demo_mode=False, eod_key="fake-eod-key")
    db_path = warehouse_db_path(settings)
    init_warehouse(db_path)

    # Stockage initial issu de Yahoo (même si une clé EODHD est configurée)
    stored_item = {
        "title": "Old stored headline with strong growth",
        "url": "https://example.com/news/old-1",
        "source": "Yahoo Finance",
        "published_at": "2026-12-01 10:00",
        "snippet": "Profit beats consensus.",
    }
    save_snapshot(
        db_path,
        "AI.PA",
        "yahoo_finance",
        "news",
        [stored_item],
        {"source": "Yahoo Finance", "provider": "yahoo_finance", "items": [stored_item]},
    )

    calls = {"eodhd": 0, "yahoo": 0}

    async def fake_eodhd(ticker: str, api_key: str, limit: int = 15) -> list[dict[str, Any]]:
        calls["eodhd"] += 1
        return [
            {
                "title": "Fresh EODHD headline",
                "url": "https://example.com/news/fresh-2",
                "source": "Reuters",
                "published_at": "2026-12-20 09:00",
                "snippet": "Strong earnings.",
                "sentiment": {"polarity": 0.55, "pos": 0.7, "neu": 0.25, "neg": 0.05},
            }
        ]

    async def fake_yahoo(client: Any, symbol: str, limit: int = 8) -> list[dict[str, Any]]:
        calls["yahoo"] += 1
        return []

    monkeypatch.setattr("app.finance_news.fetch_eodhd_news", fake_eodhd)
    monkeypatch.setattr("app.finance_news.fetch_yahoo_symbol_news", fake_yahoo)

    # 1. Visite normale (refresh=False) : sert le cache stocké sans aucun appel réseau
    res_cached = asyncio.run(get_cached_or_fetch_eodhd_news_feed(settings, "AI.PA", refresh=False))
    assert calls["eodhd"] == 0
    assert calls["yahoo"] == 0
    assert len(res_cached["items"]) == 1
    assert res_cached["items"][0]["url"] == "https://example.com/news/old-1"
    assert res_cached["items"][0]["sentiment_label"] == "positive"
    assert res_cached["opinion"]["trend"] == "positive"
    assert res_cached["opinion"]["avg_score"] is not None

    # 2. Refresh explicite (refresh=True) : récupère les nouvelles dépêches et les FUSIONNE avec l'existant
    res_refreshed = asyncio.run(get_cached_or_fetch_eodhd_news_feed(settings, "AI.PA", refresh=True))
    assert calls["eodhd"] == 1
    urls = [it["url"] for it in res_refreshed["items"]]
    assert urls == ["https://example.com/news/fresh-2", "https://example.com/news/old-1"]
    assert res_refreshed["opinion"]["total_count"] == 2
    assert res_refreshed["opinion"]["trend"] == "positive"

    # 3. Retour sur l'action (refresh=False) : 0 appel réseau, garde bien les 2 dépêches fusionnées
    res_again = asyncio.run(get_cached_or_fetch_eodhd_news_feed(settings, "AI.PA", refresh=False))
    assert calls["eodhd"] == 1
    assert len(res_again["items"]) == 2


def test_merge_stored_news_items_deduplicates_and_sorts_desc() -> None:
    fresh = [
        {"title": "New", "url": "https://a.com/2", "published_at": "2026-12-20 12:00"},
        {"title": "Updated 1", "url": "https://a.com/1/", "published_at": "2026-12-19 08:00"},
    ]
    existing = [
        {"title": "Old 1", "url": "https://a.com/1", "published_at": "2026-12-19 08:00"},
        {"title": "Older", "url": "https://a.com/0", "published_at": "2026-12-10 08:00"},
    ]
    merged = merge_stored_news_items(fresh, existing, limit=10)
    assert [m["title"] for m in merged] == ["New", "Updated 1", "Older"]


def test_schedule_ticker_sync_skips_if_already_done_today(tmp_path: Path) -> None:
    from app.finance_ticker_sync import (
        _SYNC_STATES,
        TickerSyncState,
        _utc_now_iso,
        schedule_ticker_sync,
    )

    settings = _make_settings(tmp_path, demo_mode=False, eod_key="fake-eod-key")
    _SYNC_STATES["AI.PA"] = TickerSyncState(
        canonical_symbol="AI.PA",
        status="done",
        stage="done",
        stage_label="À jour",
        progress_pct=100,
        generation=2,
        finished_at=_utc_now_iso(),
    )
    try:
        res = schedule_ticker_sync(settings, "AI.PA", stale_parts=["bars"])
        assert res["state"] == "fresh"
        assert res["syncing"] is False
        assert res["generation"] == 2
    finally:
        _SYNC_STATES.pop("AI.PA", None)


def test_sync_eodhd_extras_caches_negative_responses_same_day(
    tmp_path: Path,
    monkeypatch: Any,
) -> None:
    from app.finance_dossier import _sync_eodhd_extras

    settings = _make_settings(tmp_path, demo_mode=False, eod_key="fake-eod-key")
    db_path = warehouse_db_path(settings)
    init_warehouse(db_path)

    calls = {"sent": 0, "mcap": 0, "cal": 0, "ins": 0, "macro": 0}

    async def fake_sent(*_a: Any, **_kw: Any) -> None:
        calls["sent"] += 1
        return None

    async def fake_mcap(*_a: Any, **_kw: Any) -> None:
        calls["mcap"] += 1
        return None

    async def fake_cal(*_a: Any, **_kw: Any) -> list[Any]:
        calls["cal"] += 1
        return []

    async def fake_ins(*_a: Any, **_kw: Any) -> list[Any]:
        calls["ins"] += 1
        return []

    async def fake_macro(*_a: Any, **_kw: Any) -> None:
        calls["macro"] += 1
        return None

    monkeypatch.setattr("app.finance_dossier.fetch_eodhd_sentiments", fake_sent)
    monkeypatch.setattr("app.finance_dossier.fetch_eodhd_historical_mcap", fake_mcap)
    monkeypatch.setattr("app.finance_dossier.fetch_eodhd_earnings_calendar", fake_cal)
    monkeypatch.setattr("app.finance_dossier.fetch_eodhd_insider_transactions", fake_ins)
    monkeypatch.setattr("app.finance_dossier.fetch_eodhd_macro_context", fake_macro)

    # 1er passage : appelle EODHD et met en cache les réponses vides
    first = asyncio.run(
        _sync_eodhd_extras(settings, db_path, "MC.PA", None, "fake-eod-key", 3600, refresh=False)
    )
    assert first["sentiments"] is None
    assert first["historical_mcap"] is None
    assert first["macro_context"] is None
    assert calls == {"sent": 1, "mcap": 1, "cal": 1, "ins": 1, "macro": 1}

    # 2e passage le même jour : 0 appel réseau supplémentaire !
    second = asyncio.run(
        _sync_eodhd_extras(settings, db_path, "MC.PA", None, "fake-eod-key", 3600, refresh=False)
    )
    assert second["sentiments"] is None
    assert second["historical_mcap"] is None
    assert second["macro_context"] is None
    assert calls == {"sent": 1, "mcap": 1, "cal": 1, "ins": 1, "macro": 1}

