"""Tests d'intégration FastAPI pour `/api/books/*` (fiches, SM-2, goûts, découverte, critiques, BOLA, hors-ligne)."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from app.auth import hash_password
from app.config import Settings
from app.main import create_app
from app.models import Base, User


def _build_app(tmp_path: Path):
    settings = Settings(
        _env_file=None,
        demo_mode=True,
        database_url=f"sqlite:///{tmp_path / 'books_api.db'}",
        app_data_dir=tmp_path / "data",
    )
    app = create_app(settings)
    Base.metadata.create_all(app.state.engine)
    with app.state.sessions() as db:
        db.add(User(username="alice", password_hash=hash_password("AlicePassword123!"), is_admin=True, active=True))
        db.add(User(username="bob", password_hash=hash_password("BobPassword123!"), is_admin=False, active=True))
        db.commit()
    return app


def _login_client(app, username: str, password: str) -> TestClient:
    client = TestClient(app, headers={"Origin": "http://localhost:3001"})
    res = client.post("/api/auth/login", json={"username": username, "password": password})
    assert res.status_code == 200, res.text
    return client


def test_books_full_lifecycle_and_offline_behavior(tmp_path: Path) -> None:
    app = _build_app(tmp_path)
    with _login_client(app, "alice", "AlicePassword123!") as client:

        # Liste vide initiale
        res = client.get("/api/books")
        assert res.status_code == 200
        assert res.json()["items"] == []

        # Génération fiche en mode 4 pages
        gen = client.post(
            "/api/books/generate",
            json={
                "title": "Madame Bovary",
                "author": "Gustave Flaubert",
                "study_level": "lycee",
                "summary_mode": "pages",
                "summary_pages": 4,
            },
        )
        assert gen.status_code == 201, gen.text
        detail = gen.json()
        sheet_id = detail["id"]
        assert detail["title"] == "Madame Bovary"
        assert detail["summary_mode"] == "pages"
        assert len(detail["summary"]["pages"]) == 4
        assert len(detail["characters"]) >= 2
        assert len(detail["places"]) >= 2
        assert len(detail["flashcards"]) >= 3
        assert len(detail["quiz"]) >= 2

        # Bascule en chapitre par chapitre sans perdre les notes
        patch_notes = client.patch(
            f"/api/books/{sheet_id}",
            json={"personal_notes": "Penser à citer le bal de la Vaubyessard.", "rating": 5},
        )
        assert patch_notes.status_code == 200
        assert patch_notes.json()["rating"] == 5

        regen = client.post(
            f"/api/books/{sheet_id}/regenerate-summary",
            json={"summary_mode": "chapters", "summary_pages": 3},
        )
        assert regen.status_code == 200
        regen_data = regen.json()
        assert regen_data["summary_mode"] == "chapters"
        assert len(regen_data["summary"]["chapters"]) >= 4
        assert regen_data["personal_notes"] == "Penser à citer le bal de la Vaubyessard."

        # Révision SM-2 + création manuelle de flashcard + score quiz
        card_id = regen_data["flashcards"][0]["id"]
        rev = client.post(f"/api/books/{sheet_id}/flashcards/{card_id}/review", json={"quality": 4})
        assert rev.status_code == 200
        assert rev.json()["repetitions"] == 1
        assert rev.json()["interval_days"] == 1

        custom_card = client.post(
            f"/api/books/{sheet_id}/flashcards",
            json={"front": "Qui est Charles Bovary ?", "back": "Le mari d'Emma, officier de santé.", "category": "personnages"},
        )
        assert custom_card.status_code == 201
        custom_id = custom_card.json()["id"]

        quiz_res = client.post(f"/api/books/{sheet_id}/quiz-result", json={"score_pct": 85})
        assert quiz_res.status_code == 200
        assert quiz_res.json()["quiz_best_score_pct"] == 85
        assert quiz_res.json()["quiz_attempts_count"] == 1

        # Profil de goûts, Découverte, Critiques & Wishlist
        tp = client.put(
            "/api/books/taste-profile",
            json={
                "genres": ["Roman classique", "Science-Fiction"],
                "moods": ["Psychologique", "Rythmé"],
                "favorite_authors": ["Gustave Flaubert"],
                "preferred_length": "medium",
            },
        )
        assert tp.status_code == 200
        assert tp.json()["genres"] == ["Roman classique", "Science-Fiction"]
        assert any(b["title"] == "Madame Bovary" for b in tp.json()["rated_favorites"])

        disc = client.post("/api/books/discover", json={"mood_prompt": "Un classique court pour le Bac"})
        assert disc.status_code == 200
        assert len(disc.json()["recommendations"]) >= 3

        reviews = client.post("/api/books/reviews-lookup", json={"title": "L'Étranger", "author": "Albert Camus"})
        assert reviews.status_code == 200
        assert reviews.json()["title"] == "L'Étranger"

        wl = client.post("/api/books/wishlist", json={"title": "L'Étranger", "author": "Albert Camus", "genre": "Roman"})
        assert wl.status_code == 201
        wl_id = wl.json()["item"]["id"]

        # Mode Hors-Ligne : génération/discover/reviews bloqués en 503, lecture/notes/SM-2/wishlist actifs en 200
        offline_headers = {"X-Clair-Offline": "1"}
        assert client.post("/api/books/generate", json={"title": "1984"}, headers=offline_headers).status_code == 503
        assert client.post("/api/books/discover", json={}, headers=offline_headers).status_code == 503
        assert client.post("/api/books/reviews-lookup", json={"title": "1984"}, headers=offline_headers).status_code == 503
        assert client.get(f"/api/books/{sheet_id}", headers=offline_headers).status_code == 200
        assert client.get("/api/books/taste-profile", headers=offline_headers).status_code == 200
        assert (
            client.patch(
                f"/api/books/{sheet_id}",
                json={"personal_notes": "Note ajoutée hors-ligne"},
                headers=offline_headers,
            ).status_code
            == 200
        )
        assert (
            client.post(
                f"/api/books/{sheet_id}/flashcards/{custom_id}/review",
                json={"quality": 5},
                headers=offline_headers,
            ).status_code
            == 200
        )
        assert client.delete(f"/api/books/wishlist/{wl_id}", headers=offline_headers).status_code == 200

        # Suppression de la fiche
        del_res = client.delete(f"/api/books/{sheet_id}")
        assert del_res.status_code == 204
        assert client.get(f"/api/books/{sheet_id}").status_code == 404


def test_books_bola_isolation_between_users(tmp_path: Path) -> None:
    app = _build_app(tmp_path)
    with _login_client(app, "alice", "AlicePassword123!") as client_a:
        gen = client_a.post("/api/books/generate", json={"title": "Les Misérables", "author": "Victor Hugo"})
        assert gen.status_code == 201
        sheet_id = gen.json()["id"]

        with _login_client(app, "bob", "BobPassword123!") as client_b:
            # Bob ne doit pas voir ni modifier la fiche d'alice
            assert client_b.get("/api/books").json()["items"] == []
            assert client_b.get(f"/api/books/{sheet_id}").status_code == 404
            assert client_b.patch(f"/api/books/{sheet_id}", json={"personal_notes": "hack"}).status_code == 404
            assert client_b.delete(f"/api/books/{sheet_id}").status_code == 404
