"""Tests du Dossier Sources (Blog Automatique multi-sources + vidéos + curation + génération depuis sources)."""

from __future__ import annotations

import time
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
        database_url=f"sqlite:///{tmp_path / 'books_sources.db'}",
        app_data_dir=tmp_path / "data",
        books_backup_dir=tmp_path / "host_books_backups",
    )
    app = create_app(settings)
    Base.metadata.create_all(app.state.engine)
    with app.state.sessions() as db:
        db.add(User(username="alice", password_hash=hash_password("AlicePassword123!"), is_admin=True, active=True))
        db.commit()
    return app


def test_sources_dossier_async_curation_and_generate_from_sources(tmp_path: Path) -> None:
    app = _build_app(tmp_path)
    offline_headers = {"X-Clair-Offline": "1"}

    with TestClient(app, headers={"Origin": "http://localhost:3001"}) as client:
        assert client.post("/api/auth/login", json={"username": "alice", "password": "AlicePassword123!"}).status_code == 200

        # 1. Créer le livre en mode « Sources d'abord » (202 Accepted)
        col = client.post(
            "/api/books/collect-sources",
            json={"title": "Mille hivers", "author": "Marion Fritsch", "study_level": "general"},
        )
        assert col.status_code == 202, col.text
        sheet_id = col.json()["id"]
        assert col.json()["has_sheet_content"] is False

        # Polling jusqu'à fin de la collecte async
        detail = None
        for _ in range(40):
            polled = client.get(f"/api/books/{sheet_id}")
            assert polled.status_code == 200
            detail = polled.json()
            dossier = detail.get("sources_dossier") or {}
            if dossier.get("job_status") == "ready":
                break
            time.sleep(0.05)

        assert detail is not None
        assert detail["sources_dossier"]["job_status"] == "ready"
        assert detail["sources_dossier"]["verdict"]["decision_model"] == "google/gemini-decision-2"
        assert len(detail["sources"]) >= 3
        assert any(s.get("source_type") == "video" for s in detail["sources"])

        # 2. Curation hors-ligne : ajouter une 4e de couverture collée + décocher une source
        manual = client.post(
            f"/api/books/{sheet_id}/sources/manual",
            json={
                "title": "Quatrième de couverture officielle",
                "text": "Dorothée rend visite à son père sur sa petite île au large de la Vendée. Tortu découvre un iceberg.",
            },
            headers=offline_headers,
        )
        assert manual.status_code == 201, manual.text
        assert len(manual.json()["sources"]) == len(detail["sources"]) + 1

        first_id = detail["sources"][0]["id"]
        toggled = client.patch(
            f"/api/books/{sheet_id}/sources/{first_id}",
            json={"selected": False},
            headers=offline_headers,
        )
        assert toggled.status_code == 200
        toggled_src = next(s for s in toggled.json()["sources"] if s["id"] == first_id)
        assert toggled_src["selected"] is False

        # 3. Ré-évaluation du format de résumé conseillé selon les sources retenues (fonctionne aussi hors-ligne !)
        eval_res = client.post(f"/api/books/{sheet_id}/sources/evaluate", headers=offline_headers)
        assert eval_res.status_code == 200, eval_res.text
        assert eval_res.json()["sources_dossier"]["verdict"]["recommended_summary_mode"] in {"pages", "chapters"}

        # Lecture 100 % hors-ligne des résumés éditoriaux de chaque source
        offline_detail = client.get(f"/api/books/{sheet_id}", headers=offline_headers)
        assert offline_detail.status_code == 200
        offline_sources = offline_detail.json()["sources"]
        assert all(bool(s.get("summary") or s.get("snippet")) for s in offline_sources)

        # 4. Générer la fiche complète depuis les sources retenues (en ligne)
        gen = client.post(
            f"/api/books/{sheet_id}/generate-from-sources",
            json={"summary_mode": "pages", "summary_pages": 2, "study_level": "general"},
        )
        assert gen.status_code == 200, gen.text
        gen_data = gen.json()
        assert gen_data["has_sheet_content"] is True
        assert len(gen_data["summary"]["pages"]) == 2
        assert len(gen_data["sources"]) == len(manual.json()["sources"])

        # 5. Suppression d'une source hors-ligne
        del_src = client.delete(f"/api/books/{sheet_id}/sources/{first_id}", headers=offline_headers)
        assert del_src.status_code == 200
        assert len(del_src.json()["sources"]) == len(manual.json()["sources"]) - 1
