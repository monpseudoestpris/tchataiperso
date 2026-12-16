import pytest
from alembic import command
from alembic.config import Config as AlembicConfig
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, inspect, select

from app.auth import hash_password
from app.config import Settings
from app.main import create_app
from app.models import Base, User


@pytest.fixture
def client(tmp_path):
    settings = Settings(_env_file=None, app_data_dir=tmp_path, demo_mode=True)
    app = create_app(settings)
    origin = settings.origins[0]
    Base.metadata.create_all(app.state.engine)
    with app.state.sessions() as db:
        if not db.scalar(select(User).where(User.username == "tester")):
            db.add(User(username="tester", password_hash=hash_password("correct horse battery"), is_admin=True))
            db.commit()
    with TestClient(app, base_url=origin, headers={"Origin": origin}) as c:
        resp = c.post("/api/auth/login", json={"username": "tester", "password": "correct horse battery"})
        assert resp.status_code == 200
        yield c


def test_pin_and_unpin_conversation_orders_first_and_preserves_updated_at(client):
    c1 = client.post("/api/conversations", json={"title": "Premier tchat"}).json()
    c2 = client.post("/api/conversations", json={"title": "Deuxième tchat"}).json()
    assert c1["is_pinned"] is False
    assert c2["is_pinned"] is False

    original_updated = c1["updated_at"]

    # Épingler le premier tchat : doit passer en tête sans modifier updated_at
    pinned = client.patch(f"/api/conversations/{c1['id']}", json={"is_pinned": True})
    assert pinned.status_code == 200
    assert pinned.json()["is_pinned"] is True
    assert pinned.json()["updated_at"] == original_updated

    listed = client.get("/api/conversations").json()
    assert [item["id"] for item in listed[:2]] == [c1["id"], c2["id"]]
    assert listed[0]["is_pinned"] is True

    # Désépingler : revient derrière c2 (plus récent) sans toucher updated_at
    unpinned = client.patch(f"/api/conversations/{c1['id']}", json={"is_pinned": False})
    assert unpinned.status_code == 200
    assert unpinned.json()["is_pinned"] is False
    assert unpinned.json()["updated_at"] == original_updated

    listed_after = client.get("/api/conversations").json()
    assert [item["id"] for item in listed_after[:2]] == [c2["id"], c1["id"]]


def test_migration_0046_upgrade_downgrade_upgrade(tmp_path, monkeypatch):
    db_file = tmp_path / "pin_mig.db"
    db_url = f"sqlite:///{db_file}"
    monkeypatch.setenv("DATABASE_URL", db_url)
    _ = Settings(_env_file=None, app_data_dir=tmp_path, database_url=db_url)

    cfg = AlembicConfig("alembic.ini")
    cfg.set_main_option("sqlalchemy.url", db_url)

    command.upgrade(cfg, "0046_add_conversation_pinned")
    engine = create_engine(db_url)
    cols = {c["name"] for c in inspect(engine).get_columns("conversations")}
    assert "is_pinned" in cols

    command.downgrade(cfg, "0045_add_arena_verdicts")
    cols_down = {c["name"] for c in inspect(engine).get_columns("conversations")}
    assert "is_pinned" not in cols_down

    command.upgrade(cfg, "head")
    cols_re = {c["name"] for c in inspect(engine).get_columns("conversations")}
    assert "is_pinned" in cols_re
    engine.dispose()
