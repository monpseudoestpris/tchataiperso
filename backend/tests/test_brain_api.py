"""Tests d'intégration API `/api/brain/*` (T1c) : CRUD, Inbox, tâches, FTS5, Git et isolation user_id."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from app.auth import hash_password
from app.brain_git import git_available
from app.config import Settings
from app.main import create_app
from app.models import Base, User

ORIGIN = {"origin": "http://localhost:3001"}


def _client(tmp_path: Path) -> TestClient:
    settings = Settings(_env_file=None, app_data_dir=tmp_path, demo_mode=True, cors_origins="http://localhost:3001")
    app = create_app(settings)
    Base.metadata.create_all(app.state.engine)
    with app.state.sessions() as db:
        for name in ("alice", "bob"):
            db.add(
                User(
                    username=name,
                    password_hash=hash_password("SuperSecret123!"),
                    is_admin=name == "alice",
                    active=True,
                )
            )
        db.commit()
    return TestClient(app)


def _login(client: TestClient, username: str) -> None:
    client.cookies.clear()
    resp = client.post(
        "/api/auth/login",
        json={"username": username, "password": "SuperSecret123!"},
        headers=ORIGIN,
    )
    assert resp.status_code == 200


def test_brain_crud_inbox_tasks_links_and_git(tmp_path: Path) -> None:
    client = _client(tmp_path)
    _login(client, "alice")

    # 1. Capture rapide Inbox
    r_inbox = client.post(
        "/api/brain/inbox",
        json={"text": "Idée d'architecture\n\n- [ ] Valider le schéma SQLite\n"},
        headers=ORIGIN,
    )
    assert r_inbox.status_code == 201
    note_a = r_inbox.json()
    assert note_a["folder"] == "Inbox"
    assert note_a["status"] == "seed"
    assert len(note_a["tasks"]) == 1
    assert note_a["tasks"][0]["checked"] is False

    # 2. Toggle tâche
    r_toggle = client.post(
        f"/api/brain/notes/{note_a['note_id']}/tasks/toggle",
        json={"line_no": note_a["tasks"][0]["line_no"]},
        headers=ORIGIN,
    )
    assert r_toggle.status_code == 200
    assert r_toggle.json()["tasks"][0]["checked"] is True

    # 3. Seconde note avec lien typé vers la première
    r_b = client.post(
        "/api/brain/notes",
        json={
            "title": "Plan Backend",
            "folder": "Projets/monClair",
            "status": "sprout",
            "tags": ["backend"],
            "body": f"Ce plan repose sur [[{note_a['title']}::depends_on]].",
        },
        headers=ORIGIN,
    )
    assert r_b.status_code == 201
    note_b = r_b.json()

    # 4. Vérifier rétro-lien typé sur note_a
    r_links = client.get(f"/api/brain/notes/{note_a['note_id']}/links")
    assert r_links.status_code == 200
    backlinks = r_links.json()["backlinks"]
    assert len(backlinks) == 1
    assert backlinks[0]["source_note_id"] == note_b["note_id"]
    assert backlinks[0]["relation_type"] == "depends_on"

    # 5. Impact graphe
    r_imp = client.get(f"/api/brain/graph/impact/{note_a['note_id']}")
    assert r_imp.status_code == 200
    assert [i["note_id"] for i in r_imp.json()["impacted"]] == [note_b["note_id"]]

    # 6. Recherche FTS5
    r_search = client.get("/api/brain/notes", params={"q": "schema SQLite"})
    assert r_search.status_code == 200
    assert [n["note_id"] for n in r_search.json()["notes"]] == [note_a["note_id"]]

    # 7. Édition + Historique Git + Restore
    r_patch = client.patch(
        f"/api/brain/notes/{note_a['note_id']}",
        json={"status": "evergreen", "body": "Version finale validée."},
        headers=ORIGIN,
    )
    assert r_patch.status_code == 200
    assert r_patch.json()["status"] == "evergreen"

    if git_available():
        r_hist = client.get(f"/api/brain/notes/{note_a['note_id']}/history")
        assert r_hist.status_code == 200
        commits = r_hist.json()["commits"]
        assert len(commits) >= 2
        oldest_sha = commits[-1]["sha"]
        r_restore = client.post(
            f"/api/brain/notes/{note_a['note_id']}/restore",
            json={"sha": oldest_sha},
            headers=ORIGIN,
        )
        assert r_restore.status_code == 200
        assert "Valider le schéma SQLite" in r_restore.json()["body"]

    # 8. Isolation multi-utilisateurs : Bob ne voit rien du coffre d'Alice
    _login(client, "bob")
    assert client.get("/api/brain/notes").json()["count"] == 0
    assert client.get(f"/api/brain/notes/{note_a['note_id']}").status_code == 404
    assert client.delete(f"/api/brain/notes/{note_a['note_id']}", headers=ORIGIN).status_code == 404

    # 9. Alice peut supprimer sa note
    _login(client, "alice")
    assert client.delete(f"/api/brain/notes/{note_b['note_id']}", headers=ORIGIN).status_code == 204
    assert client.get(f"/api/brain/notes/{note_b['note_id']}").status_code == 404
