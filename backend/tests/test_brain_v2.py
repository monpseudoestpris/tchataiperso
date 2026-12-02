"""Tests V2 Deuxième Cerveau : Note du jour, Briefing, Capture Express, Base dossier auto, Sémantique & Inline IA."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from app.auth import hash_password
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


def test_v2_express_capture_folder_table_semantic_and_daily(tmp_path: Path) -> None:
    client = _client(tmp_path)
    _login(client, "alice")

    # 1. Capture Express avec triage automatique (détection Finances + montant)
    r_cap = client.post(
        "/api/brain/capture-express",
        json={"text": "Facture électricité hiver montant 145€ à payer avant 2020-01-15.\n- [ ] Payer EDF @2020-01-15", "auto_file": True},
        headers=ORIGIN,
    )
    assert r_cap.status_code == 200
    body_cap = r_cap.json()
    assert body_cap["proposal"]["folder"] == "Finances"
    assert body_cap["saved"]["folder"] == "Finances"
    note_id_1 = body_cap["saved"]["note_id"]

    # 2. Deux notes de livres pour tester la base de données auto par dossier
    for title, author, score in [("Dune", "Frank Herbert", 5), ("Fondation", "Isaac Asimov", 4)]:
        r_book = client.post(
            "/api/brain/capture-express/confirm",
            json={
                "title": title,
                "folder": "Livres",
                "body": f"Roman de science-fiction par {author}.",
                "tags": ["sf"],
                "properties": {"auteur": author, "note": score, "statut": "lu"},
            },
            headers=ORIGIN,
        )
        assert r_book.status_code == 201

    # 3. Tableau auto-découvert sur le dossier Livres + commande naturelle
    r_tbl = client.get("/api/brain/folder-table", params={"folder": "Livres"})
    assert r_tbl.status_code == 200
    assert "auteur" in r_tbl.json()["columns"]
    assert "note" in r_tbl.json()["columns"]

    r_cmd = client.post(
        "/api/brain/folder-table/command",
        json={"folder": "Livres", "command": "Ajoute une colonne Date de fin et trie par note desc"},
        headers=ORIGIN,
    )
    assert r_cmd.status_code == 200
    assert "date_de_fin" in r_cmd.json()["columns"]
    assert r_cmd.json()["rows"][0]["title"] == "Dune"

    # 4. Favori (pinned)
    r_pin = client.patch(
        f"/api/brain/notes/{note_id_1}/property",
        json={"field": "pinned", "value": True},
        headers=ORIGIN,
    )
    assert r_pin.status_code == 200

    # 5. Recherche sémantique + 3 connexions auto
    r_sem = client.get("/api/brain/search", params={"q": "roman science fiction"})
    assert r_sem.status_code == 200
    assert r_sem.json()["count"] >= 2

    dune_id = r_cmd.json()["rows"][0]["note_id"]
    r_conn = client.get(f"/api/brain/notes/{dune_id}/connections")
    assert r_conn.status_code == 200
    assert any(c["title"] == "Fondation" for c in r_conn.json()["similar"])

    # 6. Action inline IA (repli local hors-ligne)
    r_inline = client.post(
        "/api/brain/inline-ai",
        json={"action": "tasks", "text": "Appeler le plombier. Acheter du pain."},
        headers=ORIGIN,
    )
    assert r_inline.status_code == 200
    assert "- [ ]" in r_inline.json()["result"]

    # 7. Note du jour + Briefing du matin (contient la tâche en retard @2020-01-15)
    r_daily = client.post("/api/brain/daily", headers=ORIGIN)
    assert r_daily.status_code == 200
    daily = r_daily.json()
    assert daily["folder"] == "Journal"
    assert len(daily["briefing"]["overdue_tasks"]) >= 1

    # 8. Reformatage éditorial HTML (note + dossier) + Analyse titre/tags/liens (>= 10 %)
    r_analyze = client.post(f"/api/brain/notes/{dune_id}/analyze", headers=ORIGIN)
    assert r_analyze.status_code == 200
    analyzed = r_analyze.json()
    assert analyzed["suggested_title"]
    assert len(analyzed["suggested_tags"]) >= 1
    assert any(lnk["title"] == "Fondation" for lnk in analyzed["suggested_links"])
    assert all(int(lnk.get("similarity_pct") or 0) >= 10 for lnk in analyzed["suggested_links"])

    # 8 bis. Cristallisation depuis le tchat avec provenance (T3b)
    r_crys_prev = client.post(
        "/api/brain/crystallize",
        json={
            "content": "La loi de Pareto stipule que 80 % des effets proviennent de 20 % des causes.",
            "question": "Explique la loi de Pareto",
            "conversation_id": "conv-42",
            "conversation_title": "Principes économiques",
            "message_id": "msg-99",
            "model_name": "google/gemini-4-hydrogen",
            "save": False,
        },
        headers=ORIGIN,
    )
    assert r_crys_prev.status_code == 200
    assert r_crys_prev.json()["saved"] is False
    assert r_crys_prev.json()["provenance"]["source_conversation_id"] == "conv-42"

    r_crys_save = client.post(
        "/api/brain/crystallize",
        json={
            "content": r_crys_prev.json()["body"],
            "title": "Loi de Pareto",
            "folder": "Economie",
            "tags": ["economie", "pareto"],
            "conversation_id": "conv-42",
            "conversation_title": "Principes économiques",
            "message_id": "msg-99",
            "model_name": "google/gemini-4-hydrogen",
            "save": True,
        },
        headers=ORIGIN,
    )
    assert r_crys_save.status_code == 200
    saved_crys = r_crys_save.json()
    assert saved_crys["saved"] is True
    r_crys_get = client.get(f"/api/brain/notes/{saved_crys['note_id']}")
    assert r_crys_get.status_code == 200
    assert r_crys_get.json()["frontmatter"]["source_conversation_id"] == "conv-42"
    assert r_crys_get.json()["frontmatter"]["source_model"] == "google/gemini-4-hydrogen"

    # 8 ter. Détection domaine & outil tchat studio_notes (T4a)
    from app.chat_studio_agent import detect_studio_tool_domains, parse_explicit_slash_command
    assert "notes" in detect_studio_tool_domains("Cherche dans mon deuxième cerveau la loi de Pareto")
    slash_notes = parse_explicit_slash_command("/notes")
    assert slash_notes is not None and slash_notes[1] == "studio_notes"

    r_html = client.post(
        "/api/brain/format-html",
        json={"scope": "folder", "folder": "Livres"},
        headers=ORIGIN,
    )
    assert r_html.status_code == 200
    assert "<!DOCTYPE html>" in r_html.json()["html"]
    assert r_html.json()["notes_count"] == 2

    # 9. Isolation Bob
    _login(client, "bob")
    assert client.get("/api/brain/folder-table", params={"folder": "Livres"}).json()["rows"] == []
    assert client.get(f"/api/brain/notes/{dune_id}/connections").status_code == 404
