"""Tests unitaires hors-ligne pour `dynamic_component_engine.py` et `dynamic_component_wizard.py` (T2)."""

from __future__ import annotations

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.config import Settings
from app.dynamic_component_engine import (
    execute_dynamic_component,
    generate_component_custom_html,
)
from app.dynamic_component_manifest import normalize_manifest
from app.dynamic_component_wizard import interview_component_wizard
from app.models import Base, DynamicComponent, Memory, User, VisualDocument


def _make_db(tmp_path):
    db_file = tmp_path / "engine_test.db"
    settings = Settings(
        _env_file=None,
        database_url=f"sqlite:///{db_file}",
        app_data_dir=tmp_path,
        demo_mode=True,
    )
    engine = create_engine(settings.db_url)
    Base.metadata.create_all(engine)
    sessions = sessionmaker(engine, expire_on_commit=False)
    return settings, engine, sessions


@pytest.mark.anyio
async def test_engine_enforces_user_id_isolation_and_executes_subcomponents(tmp_path) -> None:
    settings, engine, sessions = _make_db(tmp_path)
    try:
        with sessions() as db:
            alice = User(username="alice", password_hash="x", is_admin=True, active=True)
            bob = User(username="bob", password_hash="x", is_admin=False, active=True)
            db.add_all([alice, bob])
            db.flush()

            # Bob has a secret visual doc and secret sub-component
            bob_doc = VisualDocument(
                user_id=bob.id,
                slug="secret-bob-doc",
                title="Document Secret Bob",
                filename="secret.pdf",
                compiled_markdown="CONTENU_SECRET_BOB_999",
            )
            alice_mem = Memory(user_id=alice.id, content="Préférence Alice : analyses concises")
            bob_sub = DynamicComponent(
                user_id=bob.id,
                name="Carte Secrète Bob",
                slug="carte-secrete-bob",
                is_reusable_card=True,
                manifest_json=normalize_manifest({
                    "input_bricks": [{"key": "cible", "label": "Cible", "type": "text"}],
                    "ui_bricks": [{"id": "g1", "kind": "gauge", "title": "Score Bob"}],
                }),
            )
            alice_sub = DynamicComponent(
                user_id=alice.id,
                name="Carte Scorecard Alice",
                slug="carte-alice",
                icon="layers",
                accent_tone="emerald",
                is_reusable_card=True,
                manifest_json=normalize_manifest({
                    "input_bricks": [{"key": "cible", "label": "Cible", "type": "text"}],
                    "ui_bricks": [{"id": "g1", "kind": "gauge", "title": "Score Alice"}],
                }),
            )
            db.add_all([bob_doc, alice_mem, bob_sub, alice_sub])
            db.flush()

            parent_comp = DynamicComponent(
                user_id=alice.id,
                name="Dashboard Composite Alice",
                slug="dashboard-alice",
                mission="Analyser un sujet avec sous-composant et état persistant",
                manifest_json=normalize_manifest({
                    "input_bricks": [{"key": "sujet", "label": "Sujet", "type": "text"}],
                    "capability_bricks": [
                        {"id": "visual_docs", "enabled": True, "config": {"doc_ids": [bob_doc.id]}},
                        {"id": "memories", "enabled": True},
                        {"id": "svg_gen", "enabled": True},
                    ],
                    "ui_bricks": [
                        {"id": "k1", "kind": "kpi_cards", "title": "KPI"},
                        # Attempt to reference Bob's sub-component (must be ignored!) + Alice's valid sub-component
                        {"id": "sub_bob", "kind": "sub_component", "title": "Fuite Bob", "sub_component_id": bob_sub.id},
                        {"id": "sub_alice", "kind": "sub_component", "title": "Carte Alice", "sub_component_id": alice_sub.id},
                        {"id": "c1", "kind": "chat", "title": "Discussion"},
                    ],
                    "chat_config": {"enabled": True},
                    "state_config": {"enabled": True, "initial_state": {"runs_count": 0}},
                }),
                user_state_json={},
            )
            db.add(parent_comp)
            db.commit()
            db.refresh(parent_comp)

        res = await execute_dynamic_component(
            settings=settings,
            sessions=sessions,
            user_id=parent_comp.user_id,
            component=parent_comp,
            inputs={"sujet": "Énergie solaire"},
            chat_message="Peux-tu détailler les coûts ?",
        )

        # Bob's document and Bob's sub-component must NEVER appear in sources or sub_cards
        serialized = str(res)
        assert "CONTENU_SECRET_BOB_999" not in serialized
        assert "Document Secret Bob" not in serialized
        assert len(res["outputs"]["sub_cards"]) == 1
        assert res["outputs"]["sub_cards"][0]["name"] == "Carte Alice"
        assert res["outputs"]["sub_cards"][0]["outputs"]["gauge"]["score"] == 82

        # State updated & multi-turn chat recorded & SVG generated safely
        assert res["state_json"]["runs_count"] == 1
        assert len(res["messages"]) == 2
        assert res["messages"][0]["role"] == "user"
        assert len(res["outputs"]["media"]) == 1
        assert res["outputs"]["media"][0]["url"].startswith("data:image/svg+xml;base64,")

        # Custom HTML generation injects ADR-0006 postMessage bridge
        html = await generate_component_custom_html(settings=settings, component=parent_comp)
        assert "CLAIR_COMPONENT_CALL" in html
        assert "window.clair" in html
    finally:
        engine.dispose()


@pytest.mark.anyio
async def test_wizard_creates_and_evolves_component_manifest(tmp_path) -> None:
    settings, engine, _sessions = _make_db(tmp_path)
    try:
        # Turn 1: asks clickable questions AND prepares a valid initial draft
        turn1 = await interview_component_wizard(
            settings=settings,
            prompt="Un radar boursier avec indicateurs KPI, recherche web et un tchat intégré",
            force_finalize=False,
        )
        assert turn1["status"] == "questions"
        assert len(turn1["questions"]) >= 2
        draft1 = turn1["draft_component"]
        assert draft1["category"] == "finance"
        cap_ids = {c["id"] for c in draft1["manifest"]["capability_bricks"]}
        assert "finance_eod" in cap_ids
        assert "web_search" in cap_ids
        assert draft1["manifest"]["chat_config"]["enabled"] is True

        # Turn 2: evolve existing component to add quiz + persistent state
        turn2 = await interview_component_wizard(
            settings=settings,
            messages=[
                {"role": "user", "content": "Radar boursier"},
                {"role": "assistant", "content": turn1["assistant_message"]},
                {"role": "user", "content": "Ajoute un quiz QCM et une mémoire de progression"},
            ],
            current_component=draft1,
            force_finalize=True,
        )
        assert turn2["status"] == "ready"
        assert turn2["questions"] == []
        draft2 = turn2["draft_component"]
        ui_kinds = {b["kind"] for b in draft2["manifest"]["ui_bricks"]}
        assert "quiz" in ui_kinds
        assert "kpi_cards" in ui_kinds  # preserved from draft1!
        assert draft2["manifest"]["state_config"]["enabled"] is True
    finally:
        engine.dispose()


@pytest.mark.anyio
async def test_live_mode_executes_search_web_and_finance_with_exact_signatures(
    tmp_path, monkeypatch
) -> None:
    """Test de non-régression `demo_mode=False` : vérifie les signatures exactes `search_web(limit=...)` et `get_financial_dashboard_data(chart_range=...)`."""
    import json
    from app import dynamic_component_engine as engine_mod
    from app import finance as finance_mod
    from app import providers

    db_file = tmp_path / "live_sig.db"
    settings = Settings(
        _env_file=None,
        database_url=f"sqlite:///{db_file}",
        app_data_dir=tmp_path,
        demo_mode=False,
        llm_api_key="sk-fake-offline-test-key",
    )
    engine = create_engine(settings.db_url)
    Base.metadata.create_all(engine)
    sessions = sessionmaker(engine, expire_on_commit=False)

    captured: dict[str, object] = {}

    async def strict_search_web(
        _settings: Settings,
        query: str,
        limit: int = 5,
        engines: list[str] | None = None,
    ) -> list[dict[str, str]]:
        captured["search_limit"] = limit
        captured["search_query"] = query
        _ = engines
        return [{"title": "Source SearXNG", "url": "https://example.org/a", "snippet": "Extrait vérifié"}]

    async def strict_fin_dashboard(
        _settings: Settings,
        query: str,
        limit_bars: int = 30,
        chart_range: str = "6m",
        refresh: bool = False,
    ) -> dict[str, object]:
        captured["fin_query"] = query
        captured["fin_chart_range"] = chart_range
        _ = (limit_bars, refresh)
        return {
            "symbol": query,
            "long_name": "Air Liquide",
            "price": 176.4,
            "currency": "EUR",
            "change_percent": 1.25,
            "high": 177.2,
            "low": 174.9,
            "financial_stats": {"valuation": {"trailing_pe": 24.1}},
        }

    import httpx

    async def fake_post_chat(_settings, payload, client=None):
        _ = client
        captured["llm_prompt"] = payload["messages"][-1]["content"]
        return httpx.Response(
            200,
            json={
                "choices": [
                    {
                        "message": {
                            "content": json.dumps({
                                "summary_title": "Radar Air Liquide",
                                "markdown": "Synthèse Air Liquide sourcée.",
                                "kpis": [{"label": "Cours", "value": "176.4 EUR", "delta": "+1.25%", "tone": "positive"}],
                            })
                        }
                    }
                ]
            },
        )

    monkeypatch.setattr(providers, "search_web", strict_search_web)
    monkeypatch.setattr(finance_mod, "get_financial_dashboard_data", strict_fin_dashboard)
    monkeypatch.setattr(engine_mod, "post_chat_completion", fake_post_chat)

    try:
        with sessions() as db:
            user = User(username="live_tester", password_hash="x", is_admin=True, active=True)
            db.add(user)
            db.flush()
            comp = DynamicComponent(
                user_id=user.id,
                name="Radar Live",
                slug="radar-live",
                mission="Tester connecteurs live",
                model="openai/gpt-4o-mini",
                manifest_json=normalize_manifest({
                    "input_bricks": [{"key": "ticker", "label": "Ticker", "type": "ticker"}],
                    "capability_bricks": [
                        {"id": "web_search", "enabled": True, "config": {"max_results": 4}},
                        {"id": "finance_eod", "enabled": True, "config": {}},
                    ],
                    "ui_bricks": [{"id": "k1", "kind": "kpi_cards", "title": "KPI"}],
                }),
            )
            db.add(comp)
            db.commit()
            db.refresh(comp)

        res = await execute_dynamic_component(
            settings=settings,
            sessions=sessions,
            user_id=comp.user_id,
            component=comp,
            inputs={"ticker": "AI.PA"},
        )
        assert captured["search_limit"] == 4
        assert captured["fin_chart_range"] == "6m"
        assert "176.4" in str(captured["llm_prompt"])
        assert res["outputs"]["sources"][0]["url"] == "https://example.org/a"
        assert res["outputs"]["kpis"][0]["value"] == "176.4 EUR"
    finally:
        engine.dispose()


@pytest.mark.anyio
async def test_per_brick_prompts_and_multiple_same_kind_ui_bricks(
    tmp_path, monkeypatch
) -> None:
    """Chaque brique (entrée, connecteur, UI, tchat) transmet sa consigne précise au LLM et dédoublonne `data_key`."""
    import json
    import httpx
    from app import dynamic_component_engine as engine_mod

    db_file = tmp_path / "brick_prompts.db"
    settings = Settings(
        _env_file=None,
        database_url=f"sqlite:///{db_file}",
        app_data_dir=tmp_path,
        demo_mode=False,
        llm_api_key="sk-fake-offline-test-key",
    )
    engine = create_engine(settings.db_url)
    Base.metadata.create_all(engine)
    sessions = sessionmaker(engine, expire_on_commit=False)

    manifest = normalize_manifest({
        "input_bricks": [
            {
                "key": "destination",
                "label": "Destination",
                "type": "text",
                "prompt": "Toujours vérifier l'accessibilité hors saison.",
            }
        ],
        "capability_bricks": [
            {
                "id": "web_search",
                "enabled": True,
                "prompt": "Cibler horaires officiels ferries et parcs naturels.",
            }
        ],
        "ui_bricks": [
            {
                "id": "chk_bagages",
                "kind": "checklist",
                "title": "Bagages techniques",
                "prompt": "Lister équipement randonnée GR20 et snorkeling.",
            },
            {
                "id": "chk_resa",
                "kind": "checklist",
                "title": "Réservations",
                "prompt": "Lister traversées maritimes et refuges à réserver.",
            },
        ],
        "chat_config": {
            "enabled": True,
            "prompt": "Répondre comme un guide local corse pragmatique.",
        },
    })

    # Les deux checklists ont automatiquement des clés distinctes `checklist` et `checklist_2`
    assert manifest["ui_bricks"][0]["data_key"] == "checklist"
    assert manifest["ui_bricks"][1]["data_key"] == "checklist_2"

    captured_sys: dict[str, str] = {}

    async def fake_post_chat(_settings, payload, client=None):
        _ = client
        captured_sys["system"] = payload["messages"][0]["content"]
        return httpx.Response(
            200,
            json={
                "choices": [
                    {
                        "message": {
                            "content": json.dumps({
                                "summary_title": "Corse sur-mesure",
                                "markdown": "Synthèse prête.",
                                "checklist": [{"label": "Chaussures trail", "checked": False}],
                                "checklist_2": [{"label": "Ferry Ajaccio", "checked": True}],
                                "assistant_reply": "Pace e salute !",
                            })
                        }
                    }
                ]
            },
        )

    from app import providers

    async def noop_search_web(_s, _q, limit=5, engines=None):
        _ = (limit, engines)
        return []

    monkeypatch.setattr(providers, "search_web", noop_search_web)
    monkeypatch.setattr(engine_mod, "post_chat_completion", fake_post_chat)

    try:
        with sessions() as db:
            user = User(username="brick_author", password_hash="x", is_admin=True, active=True)
            db.add(user)
            db.flush()
            comp = DynamicComponent(
                user_id=user.id,
                name="Corse Expert",
                slug="corse-expert",
                mission="Préparer un voyage sur-mesure",
                model="openai/gpt-4o-mini",
                manifest_json=manifest,
            )
            db.add(comp)
            db.commit()
            db.refresh(comp)

        res = await execute_dynamic_component(
            settings=settings,
            sessions=sessions,
            user_id=comp.user_id,
            component=comp,
            inputs={"destination": "Corse"},
        )
        sys_txt = captured_sys["system"]
        assert "Toujours vérifier l'accessibilité hors saison." in sys_txt
        assert "Cibler horaires officiels ferries et parcs naturels." in sys_txt
        assert "Lister équipement randonnée GR20 et snorkeling." in sys_txt
        assert "Lister traversées maritimes et refuges à réserver." in sys_txt
        assert "Répondre comme un guide local corse pragmatique." in sys_txt
        assert '"checklist_2"' in sys_txt
        assert res["outputs"]["checklist"][0]["label"] == "Chaussures trail"
        assert res["outputs"]["checklist_2"][0]["label"] == "Ferry Ajaccio"
    finally:
        engine.dispose()


@pytest.mark.anyio
async def test_ten_bricks_gemini_max_tokens_clean_searxng_seed_and_truncated_json_salvage(
    tmp_path, monkeypatch
) -> None:
    """10 briques sur Gemini : `max_tokens` >= 30000, graine SearXNG nettoyée des `%`/`&`, et récupération si JSON tronqué."""
    import httpx
    from app import dynamic_component_engine as engine_mod
    from app import providers

    # 1. Vérifie directement la récupération d'un JSON tronqué au milieu d'une ligne de tableau
    truncated_raw = (
        '{\n'
        '  "summary_title": "Grand Tour de Corse",\n'
        '  "kpis": [{"label": "Durée", "value": "15j", "tone": "positive"}],\n'
        '  "map": {"title": "Corse", "points": [{"name": "Ajaccio", "lat": 41.919, "lon": 8.739}]},\n'
        '  "table": {"columns": ["Jour", "Étape"], "rows": [["J1", "Ajaccio"],\n      ["'
    )
    salvaged = engine_mod._extract_json_object(truncated_raw)
    assert isinstance(salvaged, dict)
    assert salvaged["summary_title"] == "Grand Tour de Corse"
    assert salvaged["kpis"][0]["value"] == "15j"
    assert salvaged["map"]["points"][0]["name"] == "Ajaccio"
    assert salvaged["table"]["rows"] == [["J1", "Ajaccio"]]

    # 2. Vérifie `max_tokens` élevé, `reasoning_effort="low"` et nettoyage de la graine SearXNG
    db_file = tmp_path / "ten_bricks.db"
    settings = Settings(
        _env_file=None,
        database_url=f"sqlite:///{db_file}",
        app_data_dir=tmp_path,
        demo_mode=False,
        google_cloud_mode="gemini_api",
        google_api_key="AIza-fake-offline-test",
    )
    engine = create_engine(settings.db_url)
    Base.metadata.create_all(engine)
    sessions = sessionmaker(engine, expire_on_commit=False)

    captured: dict[str, object] = {}

    async def fake_search_web(_s, query: str, limit: int = 5, engines=None):
        _ = (limit, engines)
        captured["query"] = query
        return []

    async def fake_post_chat(_s, payload, client=None, timeout=None):
        _ = (client, timeout)
        captured["max_tokens"] = payload.get("max_tokens")
        captured["reasoning_effort"] = payload.get("reasoning_effort")
        return httpx.Response(
            200,
            json={"choices": [{"message": {"content": truncated_raw}}]},
        )

    monkeypatch.setattr(providers, "search_web", fake_search_web)
    monkeypatch.setattr(engine_mod, "post_chat_completion", fake_post_chat)

    try:
        manifest = normalize_manifest({
            "input_bricks": [
                {"key": "dest", "label": "Destination", "type": "text"},
                {"key": "styles", "label": "Styles de voyage", "type": "weighted_mix"},
            ],
            "capability_bricks": [{"id": "web_search", "enabled": True}],
            "ui_bricks": [
                {"id": "b1", "kind": "kpi_cards", "title": "KPI"},
                {"id": "b2", "kind": "bento_cards", "title": "Bento"},
                {"id": "b3", "kind": "table", "title": "Tab 1"},
                {"id": "b4", "kind": "table", "title": "Tab 2"},
                {"id": "b5", "kind": "map", "title": "Carte"},
                {"id": "b6", "kind": "mind_map", "title": "MindMap"},
                {"id": "b7", "kind": "timeline", "title": "Frise"},
                {"id": "b8", "kind": "checklist", "title": "Checklist"},
                {"id": "b9", "kind": "comparison", "title": "Comparatif"},
                {"id": "b10", "kind": "flashcards", "title": "Cartes"},
            ],
        })
        with sessions() as db:
            user = User(username="corse_user", password_hash="x", is_admin=True, active=True)
            db.add(user)
            db.flush()
            comp = DynamicComponent(
                user_id=user.id,
                name="Guide Touristique Interactif",
                slug="guide-touristique",
                mission="10 briques",
                model="google/gemini-4-hydrogen",
                manifest_json=manifest,
            )
            db.add(comp)
            db.commit()
            db.refresh(comp)

        res = await execute_dynamic_component(
            settings=settings,
            sessions=sessions,
            user_id=comp.user_id,
            component=comp,
            inputs={
                "dest": "15j en corse",
                "styles": "56% Détente & Plage, 10% Sport & Randonnée, 12% Gastronomie & Terroir",
            },
        )
        assert int(captured["max_tokens"]) >= 30000  # type: ignore[arg-type]
        assert captured["reasoning_effort"] == "low"
        assert "%" not in str(captured["query"])
        assert "&" not in str(captured["query"])
        assert "15j en corse" in str(captured["query"])
        assert res["outputs"]["kpis"][0]["value"] == "15j"
        assert res["outputs"]["map"]["points"][0]["name"] == "Ajaccio"
    finally:
        engine.dispose()


@pytest.mark.anyio
async def test_blank_sheet_multi_round_corrector_preserves_other_bricks_and_tracks_rounds(
    tmp_path,
) -> None:
    """La Page Blanche : Tour 1 + Tour 2 empilent `rounds_history`, calculent la progression et préservent les autres briques."""
    db_file = tmp_path / "blank_sheet.db"
    settings = Settings(
        _env_file=None,
        database_url=f"sqlite:///{db_file}",
        app_data_dir=tmp_path,
        demo_mode=True,
    )
    engine = create_engine(settings.db_url)
    Base.metadata.create_all(engine)
    sessions = sessionmaker(engine, expire_on_commit=False)

    try:
        manifest = normalize_manifest({
            "input_bricks": [{"key": "sujet", "label": "Sujet", "type": "text"}],
            "ui_bricks": [
                {"id": "fc1", "kind": "flashcards", "title": "Cartes"},
                {"id": "bs1", "kind": "blank_sheet", "title": "Page Blanche"},
            ],
        })
        with sessions() as db:
            user = User(username="feynman_user", password_hash="x", is_admin=True, active=True)
            db.add(user)
            db.flush()
            comp = DynamicComponent(
                user_id=user.id,
                name="Page Blanche Feynman",
                slug="page-blanche-feynman",
                mission="Tester récitation active",
                manifest_json=manifest,
            )
            db.add(comp)
            db.commit()
            db.refresh(comp)

        # Exécution initiale sans copie : statut awaiting_submission + flashcards générées
        r0 = await execute_dynamic_component(
            settings=settings,
            sessions=sessions,
            user_id=comp.user_id,
            component=comp,
            inputs={"sujet": "Protocole TLS"},
        )
        assert r0["outputs"]["blank_sheet"]["status"] == "awaiting_submission"
        assert len(r0["outputs"]["flashcards"]) >= 1

        # Tour 1 : soumission initiale de l'élève
        r1 = await execute_dynamic_component(
            settings=settings,
            sessions=sessions,
            user_id=comp.user_id,
            component=comp,
            inputs={
                "sujet": "Protocole TLS",
                "_blank_sheet_text": "TLS chiffre les échanges HTTP avec un certificat X.509.",
                "_blank_sheet_key": "blank_sheet",
                "_blank_sheet_round": 1,
            },
            prior_outputs=r0["outputs"],
        )
        bs1 = r1["outputs"]["blank_sheet"]
        assert bs1["status"] == "graded"
        assert bs1["round"] == 1
        assert len(bs1["rounds_history"]) == 1
        assert len(r1["outputs"]["flashcards"]) >= 1  # préservé !

        # Tour 2 : aller-retour enrichi
        r2 = await execute_dynamic_component(
            settings=settings,
            sessions=sessions,
            user_id=comp.user_id,
            component=comp,
            inputs={
                "sujet": "Protocole TLS",
                "_blank_sheet_text": (
                    "TLS 1.3 effectue un handshake ECDHE à confidentialité persistante (PFS), "
                    "authentifie le serveur par certificat X.509 puis chiffre en AEAD AES-GCM."
                ),
                "_blank_sheet_key": "blank_sheet",
                "_blank_sheet_round": 2,
            },
            prior_outputs=r1["outputs"],
        )
        bs2 = r2["outputs"]["blank_sheet"]
        assert bs2["round"] == 2
        assert bs2["score"] > bs1["score"]
        assert len(bs2["rounds_history"]) == 2
        assert bs2["rounds_history"][0]["round"] == 1
        assert bs2["rounds_history"][1]["round"] == 2
    finally:
        engine.dispose()
