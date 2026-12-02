"""Tests T1a/T1b Studio Code : catalogue, migration 0042, API `/api/code/*` et isolation `user_id` (ADR-0015)."""

from __future__ import annotations

import importlib.util
from pathlib import Path

from alembic.operations import Operations
from alembic.runtime.migration import MigrationContext
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, inspect

from app.code_catalog import catalog_payload, resolve_editor_lang
from app.config import Settings
from app.main import create_app

ORIGIN = {"origin": "http://localhost:3001"}


def _client(tmp_path: Path) -> TestClient:
    settings = Settings(_env_file=None, app_data_dir=tmp_path, demo_mode=True, cors_origins="http://localhost:3001")
    app = create_app(settings)
    from app.auth import hash_password
    from app.models import Base, User

    Base.metadata.create_all(app.state.engine)
    with app.state.sessions() as db:
        for name in ("alice", "bob"):
            db.add(
                User(
                    username=name,
                    password_hash=hash_password("SuperSecret123!"),
                    is_admin=name == "alice",
                    active=True,
                )
            )
        db.commit()
    return TestClient(app)


def _login(client: TestClient, username: str) -> None:
    client.cookies.clear()
    resp = client.post(
        "/api/auth/login",
        json={"username": username, "password": "SuperSecret123!"},
        headers=ORIGIN,
    )
    assert resp.status_code == 200


def test_catalog_and_editor_lang_resolution():
    payload = catalog_payload()
    assert len(payload["levels"]) == 5
    assert len(payload["exercise_kinds"]) == 4
    assert len(payload["categories"]) == 5
    assert len(payload["techs"]) >= 30
    assert resolve_editor_lang("python") == "python"
    assert resolve_editor_lang("gdscript") == "python"
    assert resolve_editor_lang("unity") == "java"
    assert resolve_editor_lang("glsl") == "cpp"
    assert resolve_editor_lang("custom_polars", "Polars Python") == "python"
    assert resolve_editor_lang("svelte5", "Svelte TypeScript") == "tsx"
    assert resolve_editor_lang("k8s", "Kubernetes YAML") == "yaml"


def test_code_studio_full_flow_and_user_isolation(tmp_path: Path):
    client = _client(tmp_path)

    # 1. Alice crée un profil Python L2 avec passerelle TypeScript
    _login(client, "alice")
    cat = client.get("/api/code/catalog")
    assert cat.status_code == 200
    assert any(t["id"] == "python" for t in cat.json()["techs"])

    prof_resp = client.post(
        "/api/code/profiles",
        json={"tech_id": "python", "level": "L2", "bridge_tech": "TypeScript", "daily_goal_xp": 50},
        headers=ORIGIN,
    )
    assert prof_resp.status_code == 200
    profile = prof_resp.json()["profile"]
    profile_id = profile["id"]
    assert profile["tech_id"] == "python"
    assert profile["level"] == "L2"
    assert profile["bridge_tech"] == "TypeScript"

    # 2. Génération d'un exercice (repli démo hors-LLM)
    ex_resp = client.post(
        f"/api/code/profiles/{profile_id}/exercises/generate",
        json={"kind": "write", "theme": "Collections & dicts"},
        headers=ORIGIN,
    )
    assert ex_resp.status_code == 200
    ex = ex_resp.json()["exercise"]
    ex_id = ex["id"]
    assert ex["status"] == "todo"
    assert len(ex["hints"]) >= 1
    assert ex["starter_code"]

    # 3. Sauvegarde brouillon
    draft_resp = client.patch(
        f"/api/code/exercises/{ex_id}/draft",
        json={"code": "def group_by_initial(words):\n    # TODO\n    return {}"},
        headers=ORIGIN,
    )
    assert draft_resp.status_code == 200
    assert draft_resp.json()["saved"] is True

    # 4. Soumission incomplète -> needs_work
    sub1 = client.post(
        f"/api/code/exercises/{ex_id}/submit",
        json={"code": "def group_by_initial(words):\n    # TODO\n    return {}"},
        headers=ORIGIN,
    )
    assert sub1.status_code == 200
    assert sub1.json()["submission"]["verdict"] == "needs_work"

    # 5. Question au Coach Socratique
    coach = client.post(
        f"/api/code/exercises/{ex_id}/coach",
        json={"question": "Comment gérer les chaînes vides ?", "code": "def f(): pass"},
        headers=ORIGIN,
    )
    assert coach.status_code == 200
    assert len(coach.json()["coach_messages"]) == 2

    # 6. Soumission complète -> passed + XP attribués
    good_code = (
        "def group_by_initial(words):\n"
        "    out = {}\n"
        "    for raw in words:\n"
        "        w = raw.strip()\n"
        "        if w:\n"
        "            out.setdefault(w[0].lower(), []).append(w)\n"
        "    return out\n"
    )
    sub2 = client.post(f"/api/code/exercises/{ex_id}/submit", json={"code": good_code}, headers=ORIGIN)
    assert sub2.status_code == 200
    assert sub2.json()["submission"]["verdict"] == "passed"
    assert sub2.json()["exercise"]["status"] == "passed"
    assert sub2.json()["profile"]["xp_total"] >= 25
    assert sub2.json()["profile"]["streak_days"] >= 1

    # 7. Flashcards SM-2 : ajout + révision
    cards_add = client.post(
        f"/api/code/profiles/{profile_id}/cards",
        json={
            "exercise_id": ex_id,
            "theme_label": "Collections & dicts",
            "cards": [
                {
                    "front": "À quoi sert dict.setdefault ?",
                    "back": "Insère une valeur par défaut si l'entrée n'existe pas et la retourne.",
                    "code_snippet": "d.setdefault('a', []).append(1)",
                }
            ],
        },
        headers=ORIGIN,
    )
    assert cards_add.status_code == 200
    assert cards_add.json()["added"] == 1

    due = client.get(f"/api/code/profiles/{profile_id}/cards/due")
    assert due.status_code == 200
    assert len(due.json()["cards"]) == 1
    card_id = due.json()["cards"][0]["id"]

    rev = client.post(f"/api/code/cards/{card_id}/review", json={"quality": 5}, headers=ORIGIN)
    assert rev.status_code == 200
    assert rev.json()["card"]["repetitions"] == 1

    # 8. Mini-cours généré et listé
    les = client.post(
        f"/api/code/profiles/{profile_id}/lessons/generate",
        json={"kind": "cheatsheet", "theme": "Collections & dicts"},
        headers=ORIGIN,
    )
    assert les.status_code == 200
    assert les.json()["lesson"]["kind"] == "cheatsheet"

    # 9. Isolation stricte : Bob ne doit accéder à AUCUNE ressource d'Alice
    _login(client, "bob")
    assert client.get("/api/code/profiles").json()["profiles"] == []
    assert client.patch(f"/api/code/profiles/{profile_id}", json={"level": "L5"}, headers=ORIGIN).status_code == 404
    assert client.delete(f"/api/code/profiles/{profile_id}", headers=ORIGIN).status_code == 404
    assert client.get(f"/api/code/profiles/{profile_id}/exercises").status_code == 404
    assert client.patch(f"/api/code/exercises/{ex_id}/draft", json={"code": "x"}, headers=ORIGIN).status_code == 404
    assert client.post(f"/api/code/exercises/{ex_id}/submit", json={"code": "x"}, headers=ORIGIN).status_code == 404
    assert client.post(f"/api/code/exercises/{ex_id}/coach", json={"question": "hi"}, headers=ORIGIN).status_code == 404
    assert client.get(f"/api/code/profiles/{profile_id}/cards/due").status_code == 404
    assert client.post(f"/api/code/cards/{card_id}/review", json={"quality": 4}, headers=ORIGIN).status_code == 404
    assert client.get(f"/api/code/profiles/{profile_id}/lessons").status_code == 404


def test_migration_0042_upgrade_downgrade_upgrade(tmp_path: Path):
    db_file = tmp_path / "mig_test.db"
    engine = create_engine(f"sqlite:///{db_file}")
    with engine.begin() as conn:
        conn.exec_driver_sql("CREATE TABLE users (id VARCHAR(36) PRIMARY KEY)")

    mig_path = Path(__file__).resolve().parents[1] / "migrations" / "versions" / "0042_add_code_studio.py"
    spec = importlib.util.spec_from_file_location("mig_0042", mig_path)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)

    expected = {"code_profiles", "code_exercises", "code_submissions", "code_cards", "code_lessons"}
    with engine.begin() as conn:
        ctx = MigrationContext.configure(conn)
        with Operations.context(ctx):
            mod.upgrade()
    assert expected.issubset(set(inspect(engine).get_table_names()))

    with engine.begin() as conn:
        ctx = MigrationContext.configure(conn)
        with Operations.context(ctx):
            mod.downgrade()
    assert expected.isdisjoint(set(inspect(engine).get_table_names()))

    with engine.begin() as conn:
        ctx = MigrationContext.configure(conn)
        with Operations.context(ctx):
            mod.upgrade()
    assert expected.issubset(set(inspect(engine).get_table_names()))
    engine.dispose()
