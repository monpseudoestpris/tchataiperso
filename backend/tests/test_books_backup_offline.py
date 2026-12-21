"""Tests de persistance locale, auto-backup atomique, garde anti-vide, import/export et mode hors-ligne."""

from __future__ import annotations

import json
from pathlib import Path

from fastapi.testclient import TestClient

from app.auth import hash_password
from app.book_backup import backup_user_books_to_disk, resolve_books_backup_dir
from app.config import Settings
from app.main import create_app
from app.models import Base, User


def _build_app(tmp_path: Path):
    settings = Settings(
        _env_file=None,
        demo_mode=True,
        database_url=f"sqlite:///{tmp_path / 'books_backup.db'}",
        app_data_dir=tmp_path / "data",
        books_backup_dir=tmp_path / "host_books_backups",
    )
    app = create_app(settings)
    Base.metadata.create_all(app.state.engine)
    with app.state.sessions() as db:
        db.add(User(username="alice", password_hash=hash_password("AlicePassword123!"), is_admin=True, active=True))
        db.commit()
    return app, settings


def _login(app) -> TestClient:
    client = TestClient(app, headers={"Origin": "http://localhost:3001"})
    res = client.post("/api/auth/login", json={"username": "alice", "password": "AlicePassword123!"})
    assert res.status_code == 200, res.text
    return client


def test_books_local_auto_backup_manual_offline_and_restore(tmp_path: Path) -> None:
    app, settings = _build_app(tmp_path)
    offline_headers = {"X-Clair-Offline": "1"}

    with _login(app) as client:
        # 1. Création manuelle 100 % hors-ligne
        manual = client.post(
            "/api/books/manual",
            json={
                "title": "Le Père Goriot",
                "author": "Honoré de Balzac",
                "study_level": "lycee",
                "summary_overview": "Pension Vauquer et ascension de Rastignac.",
                "personal_notes": "Citer « À nous deux maintenant ! »",
            },
            headers=offline_headers,
        )
        assert manual.status_code == 201, manual.text
        sheet_id = manual.json()["id"]
        assert manual.json()["personal_notes"] == "Citer « À nous deux maintenant ! »"

        # Ajout d'une flashcard manuelle hors-ligne + révision SM-2 hors-ligne
        card = client.post(
            f"/api/books/{sheet_id}/flashcards",
            json={"front": "Où loge Rastignac dans Le Père Goriot ?", "back": "À la pension Vauquer."},
            headers=offline_headers,
        )
        assert card.status_code == 201
        card_id = card.json()["id"]
        assert client.post(
            f"/api/books/{sheet_id}/flashcards/{card_id}/review",
            json={"quality": 5},
            headers=offline_headers,
        ).status_code == 200

        # 2. Vérifier que le backup disque hôte `latest.json` existe automatiquement
        status_res = client.get("/api/books/backup-status", headers=offline_headers)
        assert status_res.status_code == 200
        assert status_res.json()["has_local_backup"] is True
        assert status_res.json()["sheets_count"] == 1

        backup_root = resolve_books_backup_dir(settings)
        latest_files = list(backup_root.glob("*/latest.json"))
        assert len(latest_files) == 1
        saved_json = json.loads(latest_files[0].read_text(encoding="utf-8"))
        assert saved_json["sheets_count"] == 1
        assert saved_json["sheets"][0]["title"] == "Le Père Goriot"
        assert saved_json["sheets"][0]["flashcards"][0]["repetitions"] == 1

        # 3. Export JSON portable hors-ligne
        exp = client.get("/api/books/export", headers=offline_headers)
        assert exp.status_code == 200
        assert "attachment" in exp.headers.get("content-disposition", "")
        assert exp.headers.get("x-content-type-options") == "nosniff"
        exported_payload = exp.json()
        assert exported_payload["sheets_count"] == 1

        # 4. Simuler perte DB (vidage table SQL direct) + garde anti-écrasement vide
        with app.state.sessions() as db:
            user = db.query(User).filter_by(username="alice").one()
            from app.book_models import BookSheet

            db.query(BookSheet).delete()
            db.commit()
            guard = backup_user_books_to_disk(db, user.id, settings, reason="empty_check", allow_empty=False)
            assert guard["skipped_empty_guard"] is True

        # Vérifier que la base est vide
        assert client.get("/api/books", headers=offline_headers).json()["items"] == []

        # 5. Restaurer depuis le backup local disque 100 % hors-ligne
        restored = client.post("/api/books/restore-local-backup?mode=merge", headers=offline_headers)
        assert restored.status_code == 200
        assert restored.json()["imported_sheets"] == 1
        assert restored.json()["imported_flashcards"] == 1

        items = client.get("/api/books", headers=offline_headers).json()["items"]
        assert len(items) == 1
        assert items[0]["title"] == "Le Père Goriot"

        # 6. Import JSON portable en mode merge (idempotent, 0 doublon)
        imp = client.post(
            "/api/books/import",
            json={"mode": "merge", "backup": exported_payload},
            headers=offline_headers,
        )
        assert imp.status_code == 200
        assert imp.json()["imported_sheets"] == 0
        assert imp.json()["skipped_sheets"] == 1
