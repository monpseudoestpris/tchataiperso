"""Tests T2b — Architecte IA multimodal, parsing propositions, rendus V1→V2 en arbre, BOLA & OFFLINE_MODE."""

from __future__ import annotations

import io
from datetime import timedelta
from pathlib import Path

from fastapi.testclient import TestClient
from PIL import Image

from app.auth import hash_password, new_token, token_digest
from app.config import Settings
from app.interior_architect import parse_architect_proposals
from app.interior_models import InteriorRoom
from app.interior_renderer import compile_interior_render_prompt
from app.main import create_app
from app.models import AuthSession, Base, User, now
from app.offline_mode import set_offline_mode


def _make_png(color: tuple[int, int, int] = (140, 130, 120)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (64, 48), color).save(buf, format="PNG")
    return buf.getvalue()


def _make_env(tmp_path: Path):
    settings = Settings(
        _env_file=None,
        demo_mode=True,
        db_url=f"sqlite:///{tmp_path / 'interior_ai.db'}",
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


def test_parse_architect_proposals_filters_unknown_materials():
    raw = (
        "Voici deux idées pour ton salon.\n\n"
        "```interior_proposals\n"
        '[{"title":"Vert Sauge","summary":"Murs sauge","prompt":"Paint walls sage green",'
        '"edit_mode":"targeted","palette_hex":["#7d8c75","invalid"],"material_ids":["m1","unknown"],'
        '"recommended_resolution":"2K"}]\n'
        "```"
    )
    md, props = parse_architect_proposals(raw, allowed_material_ids={"m1"})
    assert "interior_proposals" not in md
    assert len(props) == 1
    assert props[0]["title"] == "Vert Sauge"
    assert props[0]["palette_hex"] == ["#7D8C75"]
    assert props[0]["material_ids"] == ["m1"]
    assert props[0]["recommended_resolution"] == "2K"

    # Also strips ```json blocks, bare JSON arrays, and truncated unclosed blocks (zero raw braces in chat)
    raw_json_fence = (
        "Voici une piste moderne.\n\n"
        "```json\n"
        '[{"title":"Moderne","summary":"Bois clair","prompt":"Warm wood","edit_mode":"full"}]\n'
        "```"
    )
    md2, props2 = parse_architect_proposals(raw_json_fence, allowed_material_ids=set())
    assert "{" not in md2 and "```" not in md2
    assert len(props2) == 1

    raw_truncated = 'Analyse de la pièce.\n\n```interior_proposals\n[{"title":"Tronqué","prompt":"Test'
    md3, props3 = parse_architect_proposals(raw_truncated, allowed_material_ids=set())
    assert "{" not in md3 and "```" not in md3
    assert md3 == "Analyse de la pièce."
    assert props3 == []


def test_camera_angle_prompt_enforces_anti_mirroring_spatial_lock():
    room = InteriorRoom(id="r1", user_id="u1", project_id="p1", name="Salle de bain", room_type="bathroom", notes="")
    prompt = compile_interior_render_prompt(
        room=room,
        user_prompt="Vue depuis la baignoire vers la porte",
        edit_mode="targeted",
        materials=[],
        palette=[],
        palette_hex=[],
        include_floorplan=True,
        is_iteration=False,
        camera_angle="opposite",
        spatial_brief="- LEFT SIDE OF NEW FRAME: shower, vanity, toilet\n- RIGHT SIDE OF NEW FRAME: black towel rail, door",
        goals=["add_decor"],
    )
    assert "ANTI-MIRRORING" in prompt
    assert "TRUE 180° COUNTER-SHOT" in prompt
    assert "VERIFIED 3D OBJECT PLACEMENT FOR THIS NEW VIEWPOINT" in prompt
    assert "RIGHT SIDE OF NEW FRAME: black towel rail, door" in prompt
    assert "ADD DECOR & STYLING ONLY" in prompt


def test_architect_chat_renders_tree_and_offline_guard(tmp_path: Path):
    _, settings, alice, bob = _make_env(tmp_path)

    proj_id = alice.post("/api/interior/projects", json={"title": "Maison"}).json()["project"]["id"]
    room_id = alice.post(
        f"/api/interior/projects/{proj_id}/rooms",
        json={
            "name": "Salon",
            "color_palette": [
                {"role": "dominant", "hex": "#F5F2EB", "label": "Craie"},
                {"role": "accent", "hex": "#16181D", "label": "Noir mat"},
            ],
        },
    ).json()["room"]["id"]
    other_room_id = alice.post(
        f"/api/interior/projects/{proj_id}/rooms",
        json={"name": "Cuisine"},
    ).json()["room"]["id"]

    # Render without any room photo -> 422
    r_no_photo = alice.post(f"/api/interior/rooms/{room_id}/renders", json={"prompt": "Repeindre en vert"})
    assert r_no_photo.status_code == 422

    # Upload base photo + material
    asset_id = alice.post(
        f"/api/interior/rooms/{room_id}/assets",
        data={"kind": "photo", "label": "Vue 1"},
        files={"file": ("room.png", _make_png(), "image/png")},
    ).json()["asset"]["id"]
    mat_id = alice.post(
        "/api/interior/materials",
        data={"name": "Carrelage Noir Mat", "category": "tile", "color_hex": "#16181D"},
        files={"file": ("tile.png", _make_png((22, 24, 29)), "image/png")},
    ).json()["material"]["id"]
    alice.post(f"/api/interior/rooms/{room_id}/materials/{mat_id}")

    # Architect chat returns proposals without creating any render
    r_chat = alice.post(
        f"/api/interior/rooms/{room_id}/chat",
        json={"message": "Propose-moi un style noir et blanc chaleureux"},
    )
    assert r_chat.status_code == 200
    proposals = r_chat.json()["assistant_message"]["proposals"]
    assert len(proposals) == 2
    assert len(alice.get(f"/api/interior/rooms/{room_id}").json()["room"]["renders"]) == 0

    # Render V1 from original photo
    r_v1 = alice.post(
        f"/api/interior/rooms/{room_id}/renders",
        json={
            "title": "V1 Noir & Craie",
            "prompt": proposals[0]["prompt"],
            "edit_mode": "targeted",
            "resolution": "1K",
            "material_ids": [mat_id],
        },
    )
    assert r_v1.status_code == 201
    v1 = r_v1.json()["render"]
    assert v1["base_asset_id"] == asset_id
    assert v1["parent_render_id"] is None
    assert v1["resolution"] == "1K"

    # Render V2 iterating from V1 with a new camera angle
    r_v2 = alice.post(
        f"/api/interior/rooms/{room_id}/renders",
        json={
            "title": "V2 Plus lumineux",
            "prompt": "Garde le sol et éclaircis les rideaux",
            "parent_render_id": v1["id"],
            "edit_mode": "targeted",
            "resolution": "2K",
            "camera_angle": "three_quarter",
        },
    )
    assert r_v2.status_code == 201
    v2 = r_v2.json()["render"]
    assert v2["parent_render_id"] == v1["id"]
    assert v2["base_asset_id"] == asset_id
    assert v2["resolution"] == "2K"

    # Cross-room parent_render_id rejected 422
    r_cross = alice.post(
        f"/api/interior/rooms/{other_room_id}/renders",
        json={"prompt": "Test", "parent_render_id": v1["id"]},
    )
    assert r_cross.status_code == 422

    # BOLA on render file and patch
    assert bob.get(f"/api/interior/renders/{v1['id']}/file").status_code == 404
    assert bob.patch(f"/api/interior/renders/{v1['id']}", json={"is_favorite": True}).status_code == 404

    # Offline mode: chat & render creation return 503 OFFLINE_MODE, but favorite & read still work
    set_offline_mode(settings, True)
    try:
        r_off_chat = alice.post(f"/api/interior/rooms/{room_id}/chat", json={"message": "Coucou"})
        assert r_off_chat.status_code == 503
        r_off_render = alice.post(f"/api/interior/rooms/{room_id}/renders", json={"prompt": "Test"})
        assert r_off_render.status_code == 503

        r_fav = alice.patch(f"/api/interior/renders/{v2['id']}", json={"is_favorite": True})
        assert r_fav.status_code == 200
        assert r_fav.json()["render"]["is_favorite"] is True

        r_img = alice.get(f"/api/interior/renders/{v2['id']}/file")
        assert r_img.status_code == 200
        assert r_img.headers["x-content-type-options"] == "nosniff"
    finally:
        set_offline_mode(settings, False)
