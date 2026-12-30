"""Tests T1/T2 — Migration 0065, Scan photos → Description éditable → Plan 2D JSON & injection prompt."""

from __future__ import annotations

import importlib.util
import io
from datetime import timedelta
from pathlib import Path

from alembic.migration import MigrationContext
from alembic.operations import Operations
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import create_engine, inspect

from app.auth import hash_password, new_token, token_digest
from app.config import Settings
from app.interior_floorplan_ai import sanitize_floorplan_shapes, summarize_floorplan_shapes
from app.interior_models import InteriorRoom
from app.interior_renderer import compile_interior_render_prompt
from app.main import create_app
from app.models import AuthSession, Base, User, now
from app.offline_mode import set_offline_mode


def _make_png(color: tuple[int, int, int] = (150, 145, 140)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (64, 48), color).save(buf, format="PNG")
    return buf.getvalue()


def _make_env(tmp_path: Path):
    settings = Settings(
        _env_file=None,
        demo_mode=True,
        db_url=f"sqlite:///{tmp_path / 'interior_scan.db'}",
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

    alice = TestClient(app)
    alice.cookies.set(settings.session_cookie_name, tok1)
    alice.headers.update({"Origin": settings.origins[0]})

    bob = TestClient(app)
    bob.cookies.set(settings.session_cookie_name, tok2)
    bob.headers.update({"Origin": settings.origins[0]})
    return app, settings, alice, bob


def test_migration_0065_upgrade_downgrade_upgrade(tmp_path: Path):
    engine = create_engine(f"sqlite:///{tmp_path / 'mig65.db'}", connect_args={"check_same_thread": False})
    User.__table__.create(engine, checkfirst=True)

    mig64_path = Path(__file__).resolve().parents[1] / "migrations" / "versions" / "0064_add_interior_studio.py"
    spec64 = importlib.util.spec_from_file_location("mig_0064_b", mig64_path)
    assert spec64 and spec64.loader
    mod64 = importlib.util.module_from_spec(spec64)
    spec64.loader.exec_module(mod64)

    mig65_path = Path(__file__).resolve().parents[1] / "migrations" / "versions" / "0065_add_interior_room_scan_and_floorplan.py"
    spec65 = importlib.util.spec_from_file_location("mig_0065", mig65_path)
    assert spec65 and spec65.loader
    mod65 = importlib.util.module_from_spec(spec65)
    spec65.loader.exec_module(mod65)

    with engine.begin() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            mod64.upgrade()
            mod65.upgrade()
    cols = {c["name"] for c in inspect(engine).get_columns("interior_rooms")}
    assert "room_description" in cols and "floorplan_json" in cols

    with engine.begin() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            mod65.downgrade()
    cols_after = {c["name"] for c in inspect(engine).get_columns("interior_rooms")}
    assert "room_description" not in cols_after and "floorplan_json" not in cols_after

    with engine.begin() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            mod65.upgrade()
    cols_re = {c["name"] for c in inspect(engine).get_columns("interior_rooms")}
    assert "room_description" in cols_re and "floorplan_json" in cols_re


def test_sanitize_and_summarize_floorplan_shapes():
    raw = [
        {"kind": "wall", "a": {"x": -50, "y": 150}, "b": {"x": 1500, "y": 150}},
        {"kind": "wall", "a": {"x": 100, "y": 100}, "b": {"x": 102, "y": 102}},  # trop court -> filtré
        {"kind": "furniture", "x": 600, "y": 250, "w": 150, "h": 100, "label": "Vasque"},
        {"kind": "unknown", "x": 10, "y": 10},  # invalide -> filtré
    ]
    cleaned = sanitize_floorplan_shapes(raw)
    assert len(cleaned) == 2
    assert cleaned[0]["a"]["x"] == 25 and cleaned[0]["b"]["x"] == 975
    summary = summarize_floorplan_shapes(cleaned)
    assert "Vasque" in summary and "droite" in summary


def test_scan_description_generate_floorplan_and_prompt_injection(tmp_path: Path):
    _, settings, alice, bob = _make_env(tmp_path)

    proj_id = alice.post("/api/interior/projects", json={"title": "Appart"}).json()["project"]["id"]
    room_id = alice.post(f"/api/interior/projects/{proj_id}/rooms", json={"name": "Salle de bain", "room_type": "bathroom"}).json()["room"]["id"]

    # Scan sans photo -> 422
    assert alice.post(f"/api/interior/rooms/{room_id}/scan-description").status_code == 422

    # Upload 2 photos
    alice.post(
        f"/api/interior/rooms/{room_id}/assets",
        data={"kind": "photo", "label": "Vue entrée"},
        files={"file": ("v1.png", _make_png(), "image/png")},
    )
    alice.post(
        f"/api/interior/rooms/{room_id}/assets",
        data={"kind": "photo", "label": "Vue fenêtre"},
        files={"file": ("v2.png", _make_png((90, 90, 95)), "image/png")},
    )

    # Scan photos -> description persistée
    r_scan = alice.post(f"/api/interior/rooms/{room_id}/scan-description")
    assert r_scan.status_code == 200
    assert "Mur de gauche" in r_scan.json()["room_description"]

    # Édition manuelle de la description
    custom_desc = "Mur de gauche : sèche-serviettes noir et porte. Mur de droite : vasque, muret et WC."
    r_patch = alice.patch(f"/api/interior/rooms/{room_id}", json={"room_description": custom_desc})
    assert r_patch.status_code == 200
    assert r_patch.json()["room"]["room_description"] == custom_desc

    # Génération du plan 2D depuis la description
    r_fp = alice.post(f"/api/interior/rooms/{room_id}/generate-floorplan")
    assert r_fp.status_code == 200
    shapes = r_fp.json()["shapes"]
    assert len(shapes) >= 5

    # BOLA 404 pour Bob
    assert bob.post(f"/api/interior/rooms/{room_id}/scan-description").status_code == 404
    assert bob.post(f"/api/interior/rooms/{room_id}/generate-floorplan").status_code == 404
    assert bob.post(f"/api/interior/rooms/{room_id}/artisan-audit", json={}).status_code == 404

    # Avis Artisan sur la pièce (mode démo)
    r_artisan = alice.post(f"/api/interior/rooms/{room_id}/artisan-audit", json={})
    assert r_artisan.status_code == 200
    audit = r_artisan.json()["audit"]
    assert 1 <= audit["feasibility_score"] <= 10
    assert len(audit["issues"]) >= 3
    assert len(audit["work_order"]) >= 3

    # Vérification injection dans le prompt de rendu
    detail = alice.get(f"/api/interior/rooms/{room_id}").json()["room"]
    assert detail["room_description"] == custom_desc
    assert len(detail["floorplan_shapes"]) == len(shapes)
    fake_room = InteriorRoom(
        id=room_id,
        user_id="u-alice",
        project_id=proj_id,
        name="Salle de bain",
        room_type="bathroom",
        notes="",
        room_description=custom_desc,
        floorplan_json='[{"id":"f1","kind":"furniture","x":620,"y":250,"w":120,"h":75,"label":"Meuble vasque"}]',
    )
    compiled = compile_interior_render_prompt(
        room=fake_room,
        user_prompt="Passe le carrelage en travertin",
        edit_mode="targeted",
        materials=[],
        palette=[],
        palette_hex=[],
        include_floorplan=True,
        is_iteration=False,
    )
    assert "sèche-serviettes noir" in compiled
    assert "Meuble vasque" in compiled

    # Mode Hors-ligne : 503 sur scan/generate, mais PATCH manuel reste 200
    set_offline_mode(settings, True)
    try:
        assert alice.post(f"/api/interior/rooms/{room_id}/scan-description").status_code == 503
        assert alice.post(f"/api/interior/rooms/{room_id}/generate-floorplan").status_code == 503
        assert alice.patch(f"/api/interior/rooms/{room_id}", json={"room_description": custom_desc + " (édité)"}).status_code == 200
    finally:
        set_offline_mode(settings, False)
