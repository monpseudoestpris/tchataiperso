"""Tests unitaires et API pour l'onglet Méthodo & Automatismes (`/api/flashback/workshops/themes/{id}/methodo*`)."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from app.auth import hash_password
from app.config import Settings
from app.flashback.models import FbSubject, FbTheme
from app.main import create_app
from app.models import Base, User


def test_methodo_lifecycle_persistence_fsrs_and_isolation(tmp_path: Path) -> None:
    """Vérifie génération auto + cache DB, ajout perso préservé au refresh, export FSRS dédupliqué, 422 et isolation 404."""
    settings = Settings(
        _env_file=None,
        database_url=f"sqlite:///{tmp_path}/methodo.db",
        app_data_dir=str(tmp_path / "appdata"),
        brain_data_dir=str(tmp_path / "braindata"),
        demo_mode=True,
    )
    app = create_app(settings)
    Base.metadata.create_all(app.state.engine)
    origin = settings.origins[0]

    with app.state.sessions() as db:
        u1 = User(username="alice", password_hash=hash_password("SecretPass123!"), is_admin=True)
        u2 = User(username="bob", password_hash=hash_password("SecretPass123!"), is_admin=False)
        db.add_all([u1, u2])
        db.flush()
        subj = FbSubject(user_id=u1.id, name="Mathématiques", color_token="violet", icon_name="sigma")
        db.add(subj)
        db.flush()
        theme = FbTheme(user_id=u1.id, subject_id=subj.id, title="Les Vecteurs")
        db.add(theme)
        db.commit()
        theme_id = theme.id

    with TestClient(app) as c1, TestClient(app) as c2:
        assert c1.post(
            "/api/auth/login",
            json={"username": "alice", "password": "SecretPass123!"},
            headers={"Origin": origin},
        ).status_code == 200
        assert c2.post(
            "/api/auth/login",
            json={"username": "bob", "password": "SecretPass123!"},
            headers={"Origin": origin},
        ).status_code == 200

        # 1. GET initial vide
        r0 = c1.get(f"/api/flashback/workshops/themes/{theme_id}/methodo")
        assert r0.status_code == 200
        assert r0.json()["cards"] == []
        assert r0.json()["cached"] is False

        # 2. Validation 422 hors bornes 1..10
        r_bad = c1.post(
            f"/api/flashback/workshops/themes/{theme_id}/methodo/generate",
            json={"difficulty_level": 12},
            headers={"Origin": origin},
        )
        assert r_bad.status_code == 422

        # 3. Génération auto sauvegardée
        r_gen = c1.post(
            f"/api/flashback/workshops/themes/{theme_id}/methodo/generate",
            json={"difficulty_level": 6, "force_refresh": False},
            headers={"Origin": origin},
        )
        assert r_gen.status_code == 200
        gen_cards = r_gen.json()["cards"]
        assert len(gen_cards) >= 4
        assert any("colinéaires" in c["reflex"].lower() for c in gen_cards)

        # 4. Ajout perso -> préservé même après force_refresh
        r_custom = c1.post(
            f"/api/flashback/workshops/themes/{theme_id}/methodo/custom",
            json={
                "question": "Comment prouver que I est le milieu de [AB] ?",
                "reflex": "Montrer que AI = IB ou vérifier les coordonnées (xA+xB)/2.",
                "category": "Milieu",
            },
            headers={"Origin": origin},
        )
        assert r_custom.status_code == 201
        custom_id = r_custom.json()["cards"][0]["id"]
        assert r_custom.json()["cards"][0]["is_custom"] is True

        r_refresh = c1.post(
            f"/api/flashback/workshops/themes/{theme_id}/methodo/generate",
            json={"difficulty_level": 8, "force_refresh": True},
            headers={"Origin": origin},
        )
        assert r_refresh.status_code == 200
        assert any(c["id"] == custom_id for c in r_refresh.json()["cards"])

        # 5. Export vers Flashcards FSRS (1er appel crée, 2e appel déduplique)
        r_fsrs1 = c1.post(
            f"/api/flashback/workshops/themes/{theme_id}/methodo/to-flashcards",
            json={},
            headers={"Origin": origin},
        )
        assert r_fsrs1.status_code == 200
        assert r_fsrs1.json()["created_count"] >= 5

        r_fsrs2 = c1.post(
            f"/api/flashback/workshops/themes/{theme_id}/methodo/to-flashcards",
            json={},
            headers={"Origin": origin},
        )
        assert r_fsrs2.status_code == 200
        assert r_fsrs2.json()["created_count"] == 0
        assert r_fsrs2.json()["skipped_count"] >= 5

        # 6. Suppression d'une fiche
        r_del = c1.delete(
            f"/api/flashback/workshops/themes/{theme_id}/methodo/{custom_id}",
            headers={"Origin": origin},
        )
        assert r_del.status_code == 200
        assert all(c["id"] != custom_id for c in r_del.json()["cards"])

        # 7. Isolation cross-user -> 404
        assert c2.get(f"/api/flashback/workshops/themes/{theme_id}/methodo").status_code == 404
        assert c2.post(
            f"/api/flashback/workshops/themes/{theme_id}/methodo/generate",
            json={"difficulty_level": 5},
            headers={"Origin": origin},
        ).status_code == 404
