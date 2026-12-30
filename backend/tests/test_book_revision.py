"""Tests d'intégration et unitaires pour Flashcards/Quiz 10/20/30 thématiques, anti-doublon & Auteur/Style/Faits historiques."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from app.auth import hash_password
from app.book_revision import is_near_duplicate
from app.config import Settings
from app.main import create_app
from app.models import Base, User


def _build_app(tmp_path: Path):
    settings = Settings(
        _env_file=None,
        demo_mode=True,
        database_url=f"sqlite:///{tmp_path / 'books_rev.db'}",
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


def test_near_duplicate_detection_catches_exact_and_rephrased() -> None:
    seen_norms = ["dans pierre et jean qui est pierre roland"]
    seen_sets = [{"pierre", "jean", "roland", "medecin", "jaloux"}]
    assert is_near_duplicate("Dans « Pierre et Jean », qui est Pierre Roland ?", seen_norms, seen_sets)
    assert is_near_duplicate("Pierre Roland médecin jaloux dans Pierre et Jean", seen_norms, seen_sets)
    assert not is_near_duplicate("Quel rôle joue le port du Havre dans Pierre et Jean ?", seen_norms, seen_sets)


def test_book_sheet_includes_author_historical_facts_and_style_overview(tmp_path: Path) -> None:
    app = _build_app(tmp_path)
    with _login_client(app, "alice", "AlicePassword123!") as client:
        gen = client.post(
            "/api/books/generate",
            json={"title": "Pierre et Jean", "author": "Guy de Maupassant", "study_level": "lycee"},
        )
        assert gen.status_code == 201, gen.text
        detail = gen.json()
        fr = detail["french_studies"]
        assert isinstance(fr.get("author_profile"), dict)
        assert "Maupassant" in fr["author_profile"]["bio_summary"]
        assert fr["author_profile"]["link_to_book"]
        assert isinstance(fr.get("historical_facts"), list) and len(fr["historical_facts"]) >= 3
        assert all(f["event"] and f["link_to_book"] for f in fr["historical_facts"])
        assert isinstance(fr.get("style_overview"), str) and len(fr["style_overview"]) >= 20


def test_flashcards_10_20_30_unique_by_theme_and_inter_call_dedup(tmp_path: Path) -> None:
    app = _build_app(tmp_path)
    with _login_client(app, "alice", "AlicePassword123!") as client:
        gen = client.post(
            "/api/books/generate",
            json={"title": "Pierre et Jean", "author": "Guy de Maupassant"},
        )
        assert gen.status_code == 201
        sheet_id = gen.json()["id"]
        initial_count = len(gen.json()["flashcards"])

        # 10 cartes ciblées sur "personnages"
        r10 = client.post(
            f"/api/books/{sheet_id}/regenerate-revision",
            json={"regenerate_quiz": False, "add_flashcards": True, "count": 10, "theme": "personnages"},
        )
        assert r10.status_code == 200, r10.text
        cards_after_10 = r10.json()["flashcards"]
        assert len(cards_after_10) == initial_count + 10
        new_10 = cards_after_10[initial_count:]
        assert all(c["category"] == "personnages" for c in new_10)
        assert len({c["front"].strip().casefold() for c in cards_after_10}) == len(cards_after_10)

        # 20 cartes ciblées sur "contexte_historique"
        r20 = client.post(
            f"/api/books/{sheet_id}/regenerate-revision",
            json={"regenerate_quiz": False, "add_flashcards": True, "count": 20, "theme": "contexte_historique"},
        )
        assert r20.status_code == 200, r20.text
        cards_after_20 = r20.json()["flashcards"]
        assert len(cards_after_20) == initial_count + 30
        new_20 = cards_after_20[initial_count + 10 :]
        assert all(c["category"] == "contexte_historique" for c in new_20)

        # 30 cartes ciblées sur "style"
        r30 = client.post(
            f"/api/books/{sheet_id}/regenerate-revision",
            json={"regenerate_quiz": False, "add_flashcards": True, "count": 30, "theme": "style"},
        )
        assert r30.status_code == 200, r30.text
        cards_after_30 = r30.json()["flashcards"]
        assert len(cards_after_30) == initial_count + 60
        assert len({c["front"].strip().casefold() for c in cards_after_30}) == len(cards_after_30)

        # Nouvel appel sur "personnages" -> encore 10 nouvelles cartes, zéro doublon !
        r10_bis = client.post(
            f"/api/books/{sheet_id}/regenerate-revision",
            json={"regenerate_quiz": False, "add_flashcards": True, "count": 10, "theme": "personnages"},
        )
        assert r10_bis.status_code == 200
        cards_bis = r10_bis.json()["flashcards"]
        assert len(cards_bis) == initial_count + 70
        assert len({c["front"].strip().casefold() for c in cards_bis}) == len(cards_bis)


def test_quiz_10_20_30_modes_themes_offline_and_bola(tmp_path: Path) -> None:
    app = _build_app(tmp_path)
    with _login_client(app, "alice", "AlicePassword123!") as client_a:
        gen = client_a.post(
            "/api/books/generate",
            json={"title": "Pierre et Jean", "author": "Guy de Maupassant"},
        )
        sheet_id = gen.json()["id"]

        # Quiz 20 questions en mode controle_lecture sur lecture_comprehension
        q20 = client_a.post(
            f"/api/books/{sheet_id}/regenerate-revision",
            json={
                "regenerate_quiz": True,
                "add_flashcards": False,
                "count": 20,
                "theme": "lecture_comprehension",
                "quiz_mode": "controle_lecture",
            },
        )
        assert q20.status_code == 200, q20.text
        quiz20 = q20.json()["quiz"]
        assert len(quiz20) == 20
        assert len({q["question"] for q in quiz20}) == 20
        assert all(q["category"] == "lecture_comprehension" for q in quiz20)
        assert all(q.get("focus_mode") == "controle_lecture" for q in quiz20)

        # Quiz 30 questions en mode comprehension sur interet
        q30 = client_a.post(
            f"/api/books/{sheet_id}/regenerate-revision",
            json={
                "regenerate_quiz": True,
                "add_flashcards": False,
                "count": 30,
                "theme": "interet",
                "quiz_mode": "comprehension",
            },
        )
        assert q30.status_code == 200, q30.text
        quiz30 = q30.json()["quiz"]
        assert len(quiz30) == 30
        assert all(q["category"] == "interet" for q in quiz30)
        assert all(q.get("focus_mode") == "comprehension" for q in quiz30)

        # Hors-ligne -> 503
        off = client_a.post(
            f"/api/books/{sheet_id}/regenerate-revision",
            json={"regenerate_quiz": False, "add_flashcards": True, "count": 10, "theme": "auteur"},
            headers={"X-Clair-Offline": "1"},
        )
        assert off.status_code == 503

        # BOLA -> 404 pour Bob
        with _login_client(app, "bob", "BobPassword123!") as client_b:
            bola = client_b.post(
                f"/api/books/{sheet_id}/regenerate-revision",
                json={"regenerate_quiz": False, "add_flashcards": True, "count": 10, "theme": "lieux"},
            )
            assert bola.status_code == 404
