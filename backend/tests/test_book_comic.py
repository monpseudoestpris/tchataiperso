"""Tests de la présentation BD Nano Banana 3 sur les Fiches de Lecture (génération, image locale, BOLA, hors-ligne)."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from app.auth import hash_password
from app.book_comic import COMIC_IMAGE_PRIMARY_MODEL, compile_comic_page_prompt
from app.config import Settings
from app.main import create_app
from app.models import Base, User


def _build_app(tmp_path: Path):
    settings = Settings(
        _env_file=None,
        demo_mode=True,
        database_url=f"sqlite:///{tmp_path / 'books_comic.db'}",
        app_data_dir=tmp_path / "data",
        books_backup_dir=tmp_path / "host_books_backups",
    )
    app = create_app(settings)
    Base.metadata.create_all(app.state.engine)
    with app.state.sessions() as db:
        db.add(User(username="alice", password_hash=hash_password("AlicePassword123!"), is_admin=True, active=True))
        db.add(User(username="bob", password_hash=hash_password("BobPassword123!"), is_admin=False, active=True))
        db.commit()
    return app


def _login(app, username: str, password: str) -> TestClient:
    client = TestClient(app, headers={"Origin": "http://localhost:3001"})
    res = client.post("/api/auth/login", json={"username": username, "password": password})
    assert res.status_code == 200, res.text
    return client


def test_compile_comic_page_prompt_includes_french_bubbles() -> None:
    prompt = compile_comic_page_prompt(
        book_title="Le Petit Prince",
        book_author="Antoine de Saint-Exupéry",
        style_id="aquarelle",
        aspect_ratio="16:9",
        visual_bible="Petit garçon blond à l'écharpe jaune sur un astéroïde.",
        page={
            "page_number": 1,
            "title": "La rencontre dans le désert",
            "narration_caption": "Au milieu du Sahara, un aviateur en panne entend une drôle de voix.",
            "panels": [
                {
                    "shot": "Plan large",
                    "scene": "Le désert doré et l'avion posé sur le sable.",
                    "speaker": "Le Petit Prince",
                    "bubble": "S'il vous plaît… dessine-moi un mouton !",
                }
            ],
        },
    )
    assert "S'il vous plaît… dessine-moi un mouton !" in prompt
    assert "EXCLUSIVEMENT en FRANÇAIS" in prompt
    assert "MANDATORY VISUAL ART STYLE" in prompt
    assert "STRICT STYLE EXCLUSIONS" in prompt
    assert COMIC_IMAGE_PRIMARY_MODEL == "google/gemini-nano-banana-3"


def test_book_comic_generation_offline_viewing_and_bola(tmp_path: Path) -> None:
    app = _build_app(tmp_path)
    offline_headers = {"X-Clair-Offline": "1"}

    with _login(app, "alice", "AlicePassword123!") as client_a:
        gen = client_a.post("/api/books/generate", json={"title": "Antigone", "author": "Jean Anouilh"})
        assert gen.status_code == 201
        sheet_id = gen.json()["id"]

        # Génération bloquée hors-ligne (503)
        assert (
            client_a.post(
                f"/api/books/{sheet_id}/comic/generate",
                json={"pages_count": 4, "style": "franco_belge", "aspect_ratio": "16:9"},
                headers=offline_headers,
            ).status_code
            == 503
        )

        # Génération en ligne asynchrone (202 Accepted + tâche de fond)
        comic_res = client_a.post(
            f"/api/books/{sheet_id}/comic/generate",
            json={"pages_count": 4, "style": "franco_belge", "aspect_ratio": "16:9"},
        )
        assert comic_res.status_code == 202, comic_res.text

        # Polling jusqu'à fin de la tâche asynchrone
        import time

        comic = None
        for _ in range(40):
            polled = client_a.get(f"/api/books/{sheet_id}")
            assert polled.status_code == 200
            comic = polled.json().get("comic_presentation")
            if comic and comic.get("job_status") == "ready":
                break
            time.sleep(0.05)

        assert comic is not None and comic["job_status"] == "ready"
        assert comic["model"] == "google/gemini-nano-banana-3"
        assert len(comic["pages"]) == 4
        assert comic["pages_done"] == 4
        assert comic["pages"][0]["status"] == "ready"
        assert comic["pages"][0]["image_url"]

        # Lecture de l'image locale 100 % active hors-ligne + nosniff
        img_res = client_a.get(f"/api/books/{sheet_id}/comic/pages/1/image", headers=offline_headers)
        assert img_res.status_code == 200
        assert img_res.headers.get("content-type") == "image/png"
        assert img_res.headers.get("x-content-type-options") == "nosniff"
        assert img_res.content.startswith(b"\x89PNG")

        # Export PDF multi-pages 100 % actif hors-ligne
        pdf_res = client_a.get(f"/api/books/{sheet_id}/comic/pdf", headers=offline_headers)
        assert pdf_res.status_code == 200
        assert pdf_res.headers.get("content-type") == "application/pdf"
        assert "attachment" in pdf_res.headers.get("content-disposition", "")
        assert pdf_res.headers.get("x-content-type-options") == "nosniff"
        assert pdf_res.content.startswith(b"%PDF-")

        # Régénération asynchrone d'une seule planche (202)
        regen_res = client_a.post(
            f"/api/books/{sheet_id}/comic/pages/2/regenerate",
            json={"revision_note": "Rendre les bulles plus grandes"},
        )
        assert regen_res.status_code == 202
        for _ in range(40):
            polled = client_a.get(f"/api/books/{sheet_id}")
            comic_after = polled.json().get("comic_presentation")
            if comic_after and comic_after.get("job_status") == "ready":
                assert comic_after["pages"][1]["status"] == "ready"
                break
            time.sleep(0.05)

        # Relance ciblée des planches en échec (202)
        retry_res = client_a.post(f"/api/books/{sheet_id}/comic/retry-failed")
        assert retry_res.status_code == 202

        # Isolation BOLA : Bob ne peut pas accéder à l'image ni au PDF BD d'Alice
        with _login(app, "bob", "BobPassword123!") as client_b:
            assert client_b.get(f"/api/books/{sheet_id}/comic/pages/1/image").status_code == 404
            assert client_b.get(f"/api/books/{sheet_id}/comic/pdf").status_code == 404
            assert (
                client_b.post(
                    f"/api/books/{sheet_id}/comic/generate",
                    json={"pages_count": 4},
                ).status_code
                == 404
            )
