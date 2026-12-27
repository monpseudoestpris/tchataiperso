"""Tests d'intégration de la carte « À quoi ça sert ? » + « Grosse analogie » sur fb_themes."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from app.auth import hash_password
from app.config import Settings
from app.flashback.legacy_clair_migrator import reset_migrator_cache_for_tests
from app.flashback.models import FbCourse, FbSubject, FbTheme, UserProfile
from app.flashback.routers import knowledge_router
from app.main import create_app
from app.models import Base, User
from app.offline_mode import set_offline_mode


def _seed(tmp_path: Path, *, demo_mode: bool = True):
    reset_migrator_cache_for_tests()
    settings = Settings(
        _env_file=None,
        database_url=f"sqlite:///{tmp_path}/why.db",
        app_data_dir=str(tmp_path / "appdata"),
        demo_mode=demo_mode,
    )
    app = create_app(settings)
    if not getattr(app.state, "flashback_routers_mounted", False):
        app.include_router(knowledge_router.router)
    Base.metadata.create_all(app.state.engine)

    with app.state.sessions() as db:
        admin = User(username="admin_why", password_hash=hash_password("pass-admin-1234"), is_admin=True)
        alice = User(username="alice_why", password_hash=hash_password("pass-alice-1234"), is_admin=False)
        bob = User(username="bob_why", password_hash=hash_password("pass-bob-1234"), is_admin=False)
        db.add_all([admin, alice, bob])
        db.flush()

        db.add(UserProfile(user_id=alice.id, native_language="fr", hobbies=["Jeux vidéo"], interests=["Tech"], tastes=""))
        subj = FbSubject(user_id=alice.id, name="Maths", color_token="cobalt")
        db.add(subj)
        db.flush()

        theme = FbTheme(user_id=alice.id, subject_id=subj.id, title="Dérivées et tangentes")
        db.add(theme)
        db.flush()

        db.add(
            FbCourse(
                user_id=alice.id,
                theme_id=theme.id,
                title="Nombre dérivé",
                ocr_markdown="Le nombre dérivé f'(a) représente le taux de variation instantané.",
            )
        )
        db.commit()
        return app, theme.id


def _login(client: TestClient, username: str, password: str) -> None:
    r = client.post(
        "/api/auth/login",
        json={"username": username, "password": password},
        headers={"Origin": "http://localhost:3001"},
    )
    assert r.status_code == 200, r.text


def test_why_it_matters_cache_personalization_big_analogies_and_bola(tmp_path: Path):
    app, theme_id = _seed(tmp_path, demo_mode=True)
    headers = {"Origin": "http://localhost:3001"}

    with TestClient(app) as alice, TestClient(app) as bob:
        _login(alice, "alice_why", "pass-alice-1234")
        _login(bob, "bob_why", "pass-bob-1234")

        # Cache vide initialement
        r_get0 = alice.get(f"/api/flashback/themes/{theme_id}/why-it-matters")
        assert r_get0.status_code == 200
        assert r_get0.json()["cached"] is False
        assert r_get0.json()["data"] is None

        # BOLA -> 404
        assert bob.get(f"/api/flashback/themes/{theme_id}/why-it-matters").status_code == 404
        assert bob.post(f"/api/flashback/themes/{theme_id}/why-it-matters", json={}, headers=headers).status_code == 404

        # Génération + persistance + personnalisation profil ("Jeux vidéo") + big_analogies
        r_post = alice.post(f"/api/flashback/themes/{theme_id}/why-it-matters", json={}, headers=headers)
        assert r_post.status_code == 200, r_post.text
        payload = r_post.json()
        assert payload["cached"] is False
        data = payload["data"]
        assert "Dérivées" in data["problem_without_course"]
        assert len(data["real_world_uses"]) >= 2
        assert data["personalized_interest"] == "Jeux vidéo"
        assert data["fun_fact_anecdote"]
        assert data["for_whats_next"]["unlocks_chapters"]
        assert data["for_whats_next"]["typical_exam_question"]
        assert len(data["big_analogies"]) >= 2
        assert len(data["big_analogies"][0]["mapping"]) >= 2

        # Lecture depuis cache (y compris hors-ligne)
        set_offline_mode(app.state.settings, True)
        try:
            r_get1 = alice.get(f"/api/flashback/themes/{theme_id}/why-it-matters")
            assert r_get1.status_code == 200
            assert r_get1.json()["cached"] is True
            assert r_get1.json()["data"]["problem_without_course"] == data["problem_without_course"]
        finally:
            set_offline_mode(app.state.settings, False)


def test_why_it_matters_offline_guard_in_prod(tmp_path: Path):
    app, theme_id = _seed(tmp_path, demo_mode=False)
    headers = {"Origin": "http://localhost:3001"}

    with TestClient(app) as alice:
        _login(alice, "alice_why", "pass-alice-1234")
        set_offline_mode(app.state.settings, True)
        try:
            r = alice.post(f"/api/flashback/themes/{theme_id}/why-it-matters", json={"force": True}, headers=headers)
            assert r.status_code == 503
            assert r.json()["detail"]["code"] == "OFFLINE_MODE"
        finally:
            set_offline_mode(app.state.settings, False)


def test_why_it_matters_prod_routing_path(tmp_path: Path, monkeypatch):
    import json
    from types import SimpleNamespace

    app, theme_id = _seed(tmp_path, demo_mode=False)
    headers = {"Origin": "http://localhost:3001"}

    def fake_generate_text(self, req, route):
        return SimpleNamespace(
            text=json.dumps(
                {
                    "problem_without_course": "Impossible de connaître ta vitesse exacte devant un radar.",
                    "real_world_uses": [
                        {"domain": "Jeux vidéo", "title": "Moteur physique", "detail": "Calcule les trajectoires.", "personalized": True}
                    ],
                    "fun_fact_anecdote": "Les radars routiers mesurent une dérivée instantanée.",
                    "for_whats_next": {
                        "unlocks_chapters": "Primitives et intégrales",
                        "typical_exam_question": "Étudier les variations de f.",
                        "honest_note": "Indispensable pour tout le programme de Terminale.",
                    },
                    "big_analogies": [
                        {
                            "title": "Le compteur de vitesse",
                            "story": "La dérivée c'est l'aiguille instantanée du compteur.",
                            "mapping": [{"image_part": "Aiguille", "course_concept": "f'(a)"}],
                        }
                    ],
                    "personalized_interest": "Jeux vidéo",
                },
                ensure_ascii=False,
            ),
            model_id=route.model_id,
        )

    monkeypatch.setattr("app.flashback.ai.clair_adapter.ClairAiAdapter.generate_text", fake_generate_text)

    with TestClient(app) as alice:
        _login(alice, "alice_why", "pass-alice-1234")
        r = alice.post(f"/api/flashback/themes/{theme_id}/why-it-matters", json={"force": True}, headers=headers)
        assert r.status_code == 200, r.text
        assert "radar" in r.json()["data"]["problem_without_course"]
        assert len(r.json()["data"]["big_analogies"]) == 1
