"""Tests T1a/T1b — Schéma DB, migration 0064, CRUD Projets/Pièces/Assets/Matériauthèque & BOLA."""

from __future__ import annotations

import importlib.util
import io
from pathlib import Path

from alembic.migration import MigrationContext
from alembic.operations import Operations
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import create_engine, inspect

from datetime import timedelta

from app.auth import hash_password, new_token, token_digest
from app.config import Settings
from app.main import create_app
from app.models import AuthSession, Base, User, now


def _make_png_bytes(color: tuple[int, int, int] = (120, 150, 130), size: tuple[int, int] = (32, 24)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", size, color).save(buf, format="PNG")
    return buf.getvalue()


def _make_test_env(tmp_path: Path):
    settings = Settings(
        _env_file=None,
        demo_mode=True,
        db_url=f"sqlite:///{tmp_path / 'interior.db'}",
        app_data_dir=tmp_path / "data",
    )
    app = create_app(settings)
    Base.metadata.create_all(app.state.engine)
    with app.state.sessions() as db:
        u1 = User(id="u-alice", username="alice", password_hash=hash_password("pass12345678"), is_admin=True)
        u2 = User(id="u-bob", username="bob", password_hash=hash_password("pass12345678"), is_admin=False)
        db.add_all([u1, u2])
        db.flush()
        tok1, tok2 = new_token(), new_token()
        db.add_all([
            AuthSession(user_id=u1.id, token_hash=token_digest(tok1), expires_at=now() + timedelta(days=1)),
            AuthSession(user_id=u2.id, token_hash=token_digest(tok2), expires_at=now() + timedelta(days=1)),
        ])
        db.commit()

    c_alice = TestClient(app)
    c_alice.cookies.set(settings.session_cookie_name, tok1)
    c_alice.headers.update({"Origin": settings.origins[0]})

    c_bob = TestClient(app)
    c_bob.cookies.set(settings.session_cookie_name, tok2)
    c_bob.headers.update({"Origin": settings.origins[0]})
    return app, settings, c_alice, c_bob


def test_migration_0064_upgrade_downgrade_upgrade(tmp_path: Path):
    engine = create_engine(f"sqlite:///{tmp_path / 'mig.db'}", connect_args={"check_same_thread": False})
    # Create prerequisite users table
    User.__table__.create(engine, checkfirst=True)

    mig_path = Path(__file__).resolve().parents[1] / "migrations" / "versions" / "0064_add_interior_studio.py"
    spec = importlib.util.spec_from_file_location("mig_0064", mig_path)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)

    expected_tables = {
        "interior_projects",
        "interior_rooms",
        "interior_room_assets",
        "interior_materials",
        "interior_room_materials",
        "interior_chat_messages",
        "interior_renders",
    }

    with engine.begin() as conn:
        ctx = MigrationContext.configure(conn)
        with Operations.context(ctx):
            mod.upgrade()
    assert expected_tables.issubset(set(inspect(engine).get_table_names()))

    with engine.begin() as conn:
        ctx = MigrationContext.configure(conn)
        with Operations.context(ctx):
            mod.downgrade()
    assert expected_tables.isdisjoint(set(inspect(engine).get_table_names()))

    with engine.begin() as conn:
        ctx = MigrationContext.configure(conn)
        with Operations.context(ctx):
            mod.upgrade()
    assert expected_tables.issubset(set(inspect(engine).get_table_names()))


def test_projects_rooms_palette_assets_and_bola(tmp_path: Path):
    _, settings, alice, bob = _make_test_env(tmp_path)

    # Create project & room with color palette
    r_proj = alice.post("/api/interior/projects", json={"title": "Appartement Lyon", "description": "Rénovation"})
    assert r_proj.status_code == 201
    proj_id = r_proj.json()["project"]["id"]

    r_room = alice.post(
        f"/api/interior/projects/{proj_id}/rooms",
        json={
            "name": "Salon",
            "room_type": "living_room",
            "notes": "Garder le parquet chêne",
            "color_palette": [
                {"role": "dominant", "hex": "#F5F2EB", "label": "Blanc craie"},
                {"role": "secondary", "hex": "#7D8C75", "label": "Vert sauge"},
                {"role": "accent", "hex": "#16181D", "label": "Noir mat"},
            ],
        },
    )
    assert r_room.status_code == 201
    room_id = r_room.json()["room"]["id"]
    assert len(r_room.json()["room"]["color_palette"]) == 3

    # Upload room photo & floorplan
    png = _make_png_bytes()
    r_up1 = alice.post(
        f"/api/interior/rooms/{room_id}/assets",
        data={"kind": "photo", "label": "Angle fenêtre"},
        files={"file": ("salon.png", png, "image/png")},
    )
    assert r_up1.status_code == 201
    asset_id = r_up1.json()["asset"]["id"]
    assert r_up1.json()["primary_asset_id"] == asset_id

    # Serving image returns nosniff
    r_file = alice.get(f"/api/interior/assets/{asset_id}/file")
    assert r_file.status_code == 200
    assert r_file.headers["x-content-type-options"] == "nosniff"
    assert r_file.content == png

    # Invalid magic bytes rejected 422
    r_bad = alice.post(
        f"/api/interior/rooms/{room_id}/assets",
        data={"kind": "photo", "label": "Fake"},
        files={"file": ("evil.png", b"<html><script>alert(1)</script></html>", "image/png")},
    )
    assert r_bad.status_code == 422

    # BOLA: Bob gets 404 on Alice's project, room, and asset file
    assert bob.patch(f"/api/interior/projects/{proj_id}", json={"title": "Hack"}).status_code == 404
    assert bob.get(f"/api/interior/rooms/{room_id}").status_code == 404
    assert bob.get(f"/api/interior/assets/{asset_id}/file").status_code == 404
    assert bob.delete(f"/api/interior/projects/{proj_id}").status_code == 404

    # Deleting project cleans up disk files
    interior_dir = settings.app_data_dir / "interior" / "u-alice" / "rooms"
    assert len(list(interior_dir.glob("*.png"))) == 1
    assert alice.delete(f"/api/interior/projects/{proj_id}").status_code == 200
    assert len(list(interior_dir.glob("*.png"))) == 0


def test_shared_materials_across_projects(tmp_path: Path):
    _, _, alice, bob = _make_test_env(tmp_path)

    p1 = alice.post("/api/interior/projects", json={"title": "P1"}).json()["project"]["id"]
    p2 = alice.post("/api/interior/projects", json={"title": "P2"}).json()["project"]["id"]
    r1 = alice.post(f"/api/interior/projects/{p1}/rooms", json={"name": "Cuisine"}).json()["room"]["id"]
    r2 = alice.post(f"/api/interior/projects/{p2}/rooms", json={"name": "Entrée"}).json()["room"]["id"]

    # Create pure paint material without image
    r_paint = alice.post(
        "/api/interior/materials",
        data={"name": "Noir Charbon Mat", "category": "paint", "color_hex": "#1B1D21"},
    )
    assert r_paint.status_code == 201
    paint_id = r_paint.json()["material"]["id"]

    # Create tile material with photo
    r_tile = alice.post(
        "/api/interior/materials",
        data={"name": "Terrazzo Vénitien", "category": "tile", "dimensions": "60x60 cm"},
        files={"file": ("tile.png", _make_png_bytes((200, 190, 180)), "image/png")},
    )
    assert r_tile.status_code == 201
    tile_id = r_tile.json()["material"]["id"]

    # Attach same tile to both rooms across 2 projects
    assert alice.post(f"/api/interior/rooms/{r1}/materials/{tile_id}").status_code == 201
    assert alice.post(f"/api/interior/rooms/{r2}/materials/{tile_id}").status_code == 201
    assert alice.post(f"/api/interior/rooms/{r1}/materials/{paint_id}").status_code == 201

    # Bob cannot attach Alice's material
    assert bob.get(f"/api/interior/materials/{tile_id}/file").status_code == 404

    # Detach from r1 keeps material in library and in r2
    assert alice.delete(f"/api/interior/rooms/{r1}/materials/{tile_id}").status_code == 200
    r1_mats = [m["id"] for m in alice.get(f"/api/interior/rooms/{r1}").json()["room"]["materials"]]
    r2_mats = [m["id"] for m in alice.get(f"/api/interior/rooms/{r2}").json()["room"]["materials"]]
    assert tile_id not in r1_mats
    assert tile_id in r2_mats
    all_mats = [m["id"] for m in alice.get("/api/interior/materials").json()["materials"]]
    assert tile_id in all_mats
