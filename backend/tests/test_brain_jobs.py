"""Tests d'intégration hors-ligne de la Phase 1 V3 : brain_jobs, garde sha256, mémo vocal structuré & PARA."""

from __future__ import annotations

import asyncio
from pathlib import Path

from fastapi.testclient import TestClient

from app.auth import hash_password
from app.brain_index import connect_brain_db
from app.brain_jobs import drain_pending_jobs, recover_pending_jobs
from app.config import Settings
from app.main import create_app
from app.models import Base, User

ORIGIN = {"origin": "http://localhost:3001"}


def _make_app_and_client(tmp_path: Path) -> tuple[Settings, TestClient]:
    settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path,
        demo_mode=True,
        brain_git_enabled=False,
        cors_origins="http://localhost:3001",
    )
    app = create_app(settings)
    Base.metadata.create_all(app.state.engine)
    with app.state.sessions() as db:
        for name in ("alice", "bob"):
            db.add(
                User(
                    username=name,
                    password_hash=hash_password("StrongPassword123!"),
                    is_admin=name == "alice",
                    active=True,
                )
            )
        db.commit()
    return settings, TestClient(app)


def _login(client: TestClient, username: str) -> None:
    client.cookies.clear()
    res = client.post(
        "/api/auth/login",
        json={"username": username, "password": "StrongPassword123!"},
        headers=ORIGIN,
    )
    assert res.status_code == 200


def test_async_capture_sha256_guard_voice_memo_para_and_recovery(tmp_path: Path) -> None:
    settings, client = _make_app_and_client(tmp_path)
    bdir = settings.resolved_brain_data_dir
    _login(client, "alice")

    # 1. Capture asynchrone sans exécution immédiate du worker -> réponse 202 < 50 ms + note Inbox `processing: pending`
    r_q = client.post(
        "/api/brain/capture-express/async",
        json={
            "text": "Facture serveur cloud montant 49 € pour l'infrastructure.",
            "run_worker": False,
        },
        headers=ORIGIN,
    )
    assert r_q.status_code == 202
    queued = r_q.json()
    assert queued["status"] == "pending"
    note_id = queued["note_id"]
    job_id = queued["job_id"]

    note_before = client.get(f"/api/brain/notes/{note_id}").json()
    assert note_before["frontmatter"]["processing"] == "pending"

    r_jobs = client.get("/api/brain/jobs").json()
    assert r_jobs["active_count"] == 1
    assert r_jobs["jobs"][0]["job_id"] == job_id

    # 2. Garde sha256 (ADR-0017) : l'utilisateur édite la note manuellement AVANT que le worker ne finisse
    r_edit = client.patch(
        f"/api/brain/notes/{note_id}",
        json={"body": "MA NOTE MANUELLE PRIORITAIRE À NE JAMAIS ÉCRASER."},
        headers=ORIGIN,
    )
    assert r_edit.status_code == 200

    processed = asyncio.run(drain_pending_jobs(settings, bdir, max_jobs=5))
    assert processed == 1

    note_after = client.get(f"/api/brain/notes/{note_id}").json()
    assert "MA NOTE MANUELLE PRIORITAIRE À NE JAMAIS ÉCRASER." in note_after["body"]
    assert "processing" not in note_after["frontmatter"]
    assert note_after["frontmatter"].get("processed_at")

    # 3. Mémo vocal structuré + classement PARA (T1c) exécuté via BackgroundTasks
    r_voice = client.post(
        "/api/brain/capture-express/async",
        json={
            "text": "Réunion roadmap architecture API. Il faut envoyer le compte-rendu demain. Penser à vérifier les quotas.",
            "is_voice_memo": True,
            "use_para": True,
            "run_worker": True,
        },
        headers=ORIGIN,
    )
    assert r_voice.status_code == 202
    voice_note = client.get(f"/api/brain/notes/{r_voice.json()['note_id']}").json()
    assert "## Résumé" in voice_note["body"]
    assert "## Actions & Tâches" in voice_note["body"]
    assert "## Transcription vocale brute" in voice_note["body"]
    assert len(voice_note["tasks"]) >= 1
    assert voice_note["folder"].startswith(("Projets", "Domaines", "Ressources", "Archives"))

    # 4. Option PARA sur l'endpoint d'analyse
    r_an_para = client.post(
        f"/api/brain/notes/{note_id}/analyze",
        json={"summary_pct": 0, "use_para": True},
        headers=ORIGIN,
    )
    assert r_an_para.status_code == 200
    assert r_an_para.json()["suggested_folder"].startswith(("Projets", "Domaines", "Ressources", "Archives"))

    # 5. Reconstructibilité : suppression de la table brain_jobs alors qu'une note a `processing: pending`
    r_rec = client.post(
        "/api/brain/capture-express/async",
        json={"text": "Note à reconstruire au redémarrage.", "run_worker": False},
        headers=ORIGIN,
    )
    rec_job_id = r_rec.json()["job_id"]
    with connect_brain_db(bdir) as conn:
        conn.execute("DELETE FROM brain_jobs WHERE job_id = ?", (rec_job_id,))
    assert client.get("/api/brain/jobs").json()["active_count"] == 0

    rebuilt = recover_pending_jobs(bdir)
    assert rebuilt >= 1
    assert client.get("/api/brain/jobs").json()["active_count"] == 1

    # 6. Isolation multi-locataires (Bob ne voit ni ne relance les jobs d'Alice)
    _login(client, "bob")
    assert client.get("/api/brain/jobs").json()["jobs"] == []
    assert client.post(f"/api/brain/jobs/{job_id}/retry", headers=ORIGIN).status_code == 404
