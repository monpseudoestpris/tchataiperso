"""Tests du parseur glTF/GLB Quaternius et des routes /api/miniature-paint/models*."""

from __future__ import annotations

import json
import struct
from pathlib import Path

from starlette.testclient import TestClient

from app.auth import hash_password
from app.config import Settings
from app.main import create_app
from app.miniature_paint_models import ASSETS_3D_DIR, list_3d_models
from app.models import Base, User


def _make_client(tmp_path: Path) -> TestClient:
    settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path,
        database_url=f"sqlite:///{tmp_path / 'miniature_paint.db'}",
        demo_mode=True,
    )
    app = create_app(settings)
    Base.metadata.create_all(app.state.engine)
    with app.state.sessions() as db:
        db.add(
            User(
                username="painter",
                password_hash=hash_password("Password123!"),
                is_admin=True,
            )
        )
        db.commit()
    client = TestClient(app)
    res = client.post(
        "/api/auth/login",
        json={"username": "painter", "password": "Password123!"},
        headers={"Origin": "http://localhost:3001"},
    )
    assert res.status_code == 200, res.text
    return client


def test_list_and_stream_quaternius_models_offline(tmp_path: Path) -> None:
    client = _make_client(tmp_path)

    # Activer le mode hors-ligne : les modèles 3D locaux doivent rester 100 % accessibles
    off = client.post(
        "/api/system/offline-mode",
        json={"offline": True},
        headers={"Origin": "http://localhost:3001"},
    )
    assert off.status_code == 200

    res = client.get("/api/miniature-paint/models")
    assert res.status_code == 200
    models = res.json()["models"]

    if ASSETS_3D_DIR.is_dir() and list_3d_models():
        ids = {m["id"] for m in models}
        assert "imp" in ids
        assert "puglin" in ids
        assert "male_ranger" in ids

        # Vérifier le chargement binaire d'un GLB (Imp) et d'un glTF (Male_Ranger)
        for target_id in ("imp", "male_ranger"):
            mesh_res = client.get(f"/api/miniature-paint/models/{target_id}/mesh")
            assert mesh_res.status_code == 200
            assert mesh_res.headers.get("x-content-type-options") == "nosniff"
            raw = mesh_res.content
            header_len = struct.unpack_from("<I", raw, 0)[0]
            meta = json.loads(raw[4 : 4 + header_len].decode("utf-8"))
            assert len(meta["parts"]) >= 3
            assert all(p["vertexCount"] > 0 and p["indexCount"] > 0 for p in meta["parts"])


def test_rejects_invalid_or_traversal_model_id(tmp_path: Path) -> None:
    client = _make_client(tmp_path)
    for bad in ("../secret", "unknown_model_xyz", "a/b"):
        res = client.get(f"/api/miniature-paint/models/{bad}/mesh")
        assert res.status_code == 404
