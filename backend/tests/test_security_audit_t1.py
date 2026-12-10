import asyncio
import sqlite3
from pathlib import Path

from fastapi.testclient import TestClient

from app.auth import hash_password
from app.config import Settings
from app.finance_warehouse import init_warehouse, list_ai_analyses, save_ai_analysis_entry, warehouse_db_path
from app.jarvis import _load_conversation_snapshot
from app.main import create_app
from app.models import Base, Conversation, FamilyGroup, TopicMemory, TopicSpace, User
from app.topic_agent import process_topic_turn


def _make_app(tmp_path: Path):
    settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path,
        finance_data_dir=tmp_path / "finance",
        database_url=f"sqlite:///{tmp_path / 'sec_t1.db'}",
        demo_mode=True,
    )
    app = create_app(settings)
    Base.metadata.create_all(app.state.engine)
    with app.state.sessions() as db:
        db.add(User(username="root_boot_admin", password_hash=hash_password("BootAdminPass123!"), is_admin=True, active=True))
        db.commit()
    return app, settings


def test_family_member_cannot_escalate_or_manage_group_or_bruteforce_link(tmp_path: Path):
    app, settings = _make_app(tmp_path)
    origin = settings.origins[0]

    with app.state.sessions() as db:
        admin = User(username="foyer_admin", password_hash=hash_password("AdminPass123!"), is_admin=True, active=True)
        db.add(admin)
        db.flush()
        family = FamilyGroup(name="Foyer Test", created_by_user_id=admin.id)
        db.add(family)
        db.flush()
        admin.family_group_id = family.id
        member = User(
            username="foyer_membre",
            password_hash=hash_password("MemberPass123!"),
            is_admin=False,
            active=True,
            family_group_id=family.id,
        )
        other_admin = User(
            username="autre_admin",
            password_hash=hash_password("OtherAdminPass123!"),
            is_admin=True,
            active=True,
        )
        db.add_all([member, other_admin])
        db.commit()
        admin_id = admin.id

    with TestClient(app, base_url=origin, headers={"Origin": origin}) as client:
        assert client.post("/api/auth/login", json={"username": "foyer_membre", "password": "MemberPass123!"}).status_code == 200
        # 1. Switch sans mot de passe vers admin refusé (403)
        assert client.post(f"/api/family/switch/{admin_id}").status_code == 403
        # 2. Exclusion de l'admin et renommage par non-fondateur refusés (403)
        assert client.delete(f"/api/family/members/{admin_id}").status_code == 403
        assert client.patch("/api/family", json={"name": "Pirate"}).status_code == 403
        # 3. Création directe de compte sans invitation refusée au non-admin (403)
        assert client.post("/api/family/members", json={"username": "intrus_membre", "password": "Password12345!"}).status_code == 403

    # 4. Anti-brute-force sur /api/family/link
    with TestClient(app, base_url=origin, headers={"Origin": origin}) as admin_client:
        assert admin_client.post("/api/auth/login", json={"username": "foyer_admin", "password": "AdminPass123!"}).status_code == 200
        statuses = [
            admin_client.post("/api/family/link", json={"username": "autre_admin", "password": f"WrongPass12345!{i}"}).status_code
            for i in range(9)
        ]
        assert 429 in statuses


def test_topic_space_cross_tenant_bola_and_jarvis_context(tmp_path: Path):
    app, settings = _make_app(tmp_path)
    origin = settings.origins[0]

    with app.state.sessions() as db:
        ua = User(username="alice_t1", password_hash=hash_password("AlicePass12345!"), is_admin=False, active=True)
        ub = User(username="bob_t1", password_hash=hash_password("BobPass12345!"), is_admin=False, active=True)
        db.add_all([ua, ub])
        db.flush()
        ts_a = TopicSpace(user_id=ua.id, title="Projet Secret Alice", topic_type="project", current_resume_context="Confidentiel A")
        db.add(ts_a)
        db.flush()
        db.add(TopicMemory(topic_space_id=ts_a.id, fact="Secret industriel Alice", category="decision", status="validated"))
        conv_a = Conversation(user_id=ua.id, title="Conv A", model=settings.default_model, topic_space_id=ts_a.id)
        db.add(conv_a)
        db.commit()
        ts_a_id = ts_a.id
        ua_id = ua.id
        ub_id = ub.id
        conv_a_id = conv_a.id

    with TestClient(app, base_url=origin, headers={"Origin": origin}) as client_b:
        assert client_b.post("/api/auth/login", json={"username": "bob_t1", "password": "BobPass12345!"}).status_code == 200
        # Création et modification de conversation avec topic_space_id d'Alice -> 404
        assert client_b.post("/api/conversations", json={"title": "Test", "topic_space_id": ts_a_id}).status_code == 404
        own_conv = client_b.post("/api/conversations", json={"title": "Test Bob"}).json()
        assert client_b.patch(f"/api/conversations/{own_conv['id']}", json={"topic_space_id": ts_a_id}).status_code == 404

    # process_topic_turn filtré par user_id ne lit ni ne modifie l'espace d'Alice
    res_cross = asyncio.run(
        process_topic_turn(app.state.sessions, ts_a_id, "msg bob", "rep bob", settings, user_id=ub_id)
    )
    assert res_cross == {}

    # Jarvis charge proprement le contexte d'Alice sans TypeError
    ctx_a = _load_conversation_snapshot(app.state.sessions, conv_a_id, ua_id, tmp_path)
    assert ctx_a is not None


def test_finance_ai_history_isolation_admin_sync_and_put_origin_check(tmp_path: Path):
    app, settings = _make_app(tmp_path)
    origin = settings.origins[0]
    db_path = warehouse_db_path(settings)

    with app.state.sessions() as db:
        ua = User(username="invest_a", password_hash=hash_password("PassA1234567!"), is_admin=False, active=True)
        ub = User(username="invest_b", password_hash=hash_password("PassB1234567!"), is_admin=False, active=True)
        db.add_all([ua, ub])
        db.commit()
        ua_id = ua.id

    saved_a = save_ai_analysis_entry(
        db_path,
        symbol="AAPL.US",
        company_name="Apple",
        kind="expert",
        expert_id="warren_buffett",
        expert_name="Warren Buffett",
        question="Dois-je vendre mon PEA de 150k€ ?",
        markdown="Avis privé A",
        user_id=ua_id,
    )

    with TestClient(app, base_url=origin, headers={"Origin": origin}) as client_b:
        assert client_b.post("/api/auth/login", json={"username": "invest_b", "password": "PassB1234567!"}).status_code == 200
        # 1. BOLA /api/finance/ai-history bloqué
        hist_b = client_b.get("/api/finance/ai-history").json()["items"]
        assert all(it["id"] != saved_a["id"] for it in hist_b)
        assert client_b.get(f"/api/finance/ai-history/{saved_a['id']}").status_code == 404
        assert client_b.delete(f"/api/finance/ai-history/{saved_a['id']}").status_code == 404

        # 2. Routes de synchro EODHD globales réservées aux admins -> 403
        assert client_b.put("/api/finance/sync-preferences", json={"enabled": False}).status_code == 403
        assert client_b.post("/api/finance/sync-preferences/run").status_code == 403
        assert client_b.post("/api/finance/sync-preferences/upgrade-eodhd", json={}).status_code == 403
        assert client_b.post("/api/finance/catalog/exchanges/sync").status_code == 403
        assert client_b.post("/api/finance/earnings-calendar/sync", json={}).status_code == 403

        # 3. Vérification CSRF Origin sur méthode PUT -> 403
        bad_origin_res = client_b.put(
            "/api/finance/sync-preferences",
            json={"enabled": False},
            headers={"Origin": "https://evil.example"},
        )
        assert bad_origin_res.status_code == 403


def test_init_warehouse_migrates_legacy_finance_ai_analyses_without_user_id(tmp_path: Path):
    """Régression : init_warehouse doit migrer une base existante sans colonne user_id sans échouer sur l'index."""
    legacy_db = tmp_path / "legacy_finance_warehouse.db"
    conn = sqlite3.connect(legacy_db)
    try:
        conn.executescript(
            """
            CREATE TABLE finance_ai_analyses (
                id TEXT PRIMARY KEY,
                symbol TEXT NOT NULL,
                company_name TEXT NOT NULL DEFAULT '',
                kind TEXT NOT NULL,
                expert_id TEXT NOT NULL DEFAULT '',
                expert_name TEXT NOT NULL DEFAULT '',
                model TEXT NOT NULL DEFAULT '',
                question TEXT,
                verdict TEXT NOT NULL DEFAULT '',
                conviction TEXT NOT NULL DEFAULT '',
                horizon TEXT NOT NULL DEFAULT '',
                markdown TEXT NOT NULL,
                content_html TEXT NOT NULL DEFAULT '',
                news_sources_json TEXT NOT NULL DEFAULT '[]',
                news_articles_json TEXT NOT NULL DEFAULT '[]',
                created_at TEXT NOT NULL
            );
            INSERT INTO finance_ai_analyses (
                id, symbol, company_name, kind, markdown, created_at
            ) VALUES (
                'legacy-1', 'AAPL.US', 'Apple', 'dossier', 'Synthèse historique', '2026-12-01T10:00:00Z'
            );
            """
        )
        conn.commit()
    finally:
        conn.close()

    init_warehouse(legacy_db)

    conn = sqlite3.connect(legacy_db)
    try:
        cols = {str(r[1]) for r in conn.execute("PRAGMA table_info(finance_ai_analyses)").fetchall()}
        indexes = {str(r[1]) for r in conn.execute("PRAGMA index_list(finance_ai_analyses)").fetchall()}
    finally:
        conn.close()

    assert "user_id" in cols
    assert "idx_fin_ai_user_date" in indexes
    rows = list_ai_analyses(legacy_db, user_id="user-123")
    assert [r["id"] for r in rows] == ["legacy-1"]
