"""Tests T2c/T2d : Canvas JSON 1.0, ingestion PDF/DOCX/HTML/TXT et import/export ZIP Joplin/Obsidian."""

from __future__ import annotations

import io
from pathlib import Path
import zipfile

from docx import Document
from fastapi.testclient import TestClient
from pypdf import PdfWriter

from app.auth import hash_password
from app.brain_io import html_to_markdown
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


def _make_sample_docx() -> bytes:
    doc = Document()
    doc.add_heading("Spécification Architecture", level=1)
    doc.add_paragraph("Le module Brain utilise SQLite WAL et FTS5.")
    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()


def _make_sample_pdf() -> bytes:
    writer = PdfWriter()
    writer.add_blank_page(width=300, height=300)
    buf = io.BytesIO()
    writer.write(buf)
    return buf.getvalue()


def test_html_to_markdown_strips_scripts() -> None:
    md = html_to_markdown(
        "<html><head><title>Doc</title><script>alert(1)</script></head>"
        "<body><h1>Titre</h1><p>Texte <strong>important</strong> et <a href='https://example.com'>lien</a>.</p></body></html>"
    )
    assert "alert(1)" not in md
    assert "# Titre" in md
    assert "**important**" in md
    assert "[lien](https://example.com)" in md


def test_canvas_and_multiformat_ingestion_and_zip(tmp_path: Path) -> None:
    client = _client(tmp_path)
    _login(client, "alice")

    # 1. JSON Canvas 1.0 CRUD
    r_c = client.post("/api/brain/canvases", json={"title": "Brainstorm Architecture"}, headers=ORIGIN)
    assert r_c.status_code == 201
    canvas_path = r_c.json()["rel_path"]
    r_save = client.patch(
        "/api/brain/canvases",
        json={
            "rel_path": canvas_path,
            "nodes": [
                {"id": "n1", "type": "text", "x": 10, "y": 20, "width": 240, "height": 120, "text": "Idée A"},
                {"id": "n2", "type": "text", "x": 320, "y": 20, "width": 240, "height": 120, "text": "Idée B"},
            ],
            "edges": [{"id": "e1", "fromNode": "n1", "toNode": "n2", "label": "causes"}],
        },
        headers=ORIGIN,
    )
    assert r_save.status_code == 200
    assert len(r_save.json()["nodes"]) == 2
    assert len(r_save.json()["edges"]) == 1

    # 2. Import HTML
    r_html = client.post(
        "/api/brain/import-file",
        files={"file": ("article.html", b"<html><title>Veille IA</title><body><h1>Veille</h1><p>Note HTML.</p></body></html>", "text/html")},
        data={"folder": "Sources"},
        headers=ORIGIN,
    )
    assert r_html.status_code == 201
    assert r_html.json()["title"] == "Veille IA"
    asset_url = r_html.json()["asset_url"]
    assert client.get(asset_url).status_code == 200

    # 3. Import DOCX
    r_docx = client.post(
        "/api/brain/import-file",
        files={"file": ("spec.docx", _make_sample_docx(), "application/vnd.openxmlformats-officedocument.wordprocessingml.document")},
        data={"folder": "Sources"},
        headers=ORIGIN,
    )
    assert r_docx.status_code == 201
    note_docx = client.get(f"/api/brain/notes/{r_docx.json()['note_id']}").json()
    assert "SQLite WAL et FTS5" in note_docx["body"]

    # 4. Import PDF + Joindre un PDF à une note existante
    r_pdf = client.post(
        "/api/brain/import-file",
        files={"file": ("rapport.pdf", _make_sample_pdf(), "application/pdf")},
        data={"folder": "Sources"},
        headers=ORIGIN,
    )
    assert r_pdf.status_code == 201
    assert r_pdf.json()["asset_path"].startswith("assets/")

    r_att = client.post(
        f"/api/brain/notes/{r_docx.json()['note_id']}/attach",
        files={"file": ("annexe.pdf", _make_sample_pdf(), "application/pdf")},
        data={"append_ocr": "true"},
        headers=ORIGIN,
    )
    assert r_att.status_code == 201
    assert len(r_att.json()["note"]["frontmatter"]["attachments"]) >= 1

    # 4b. Attacher une URL YouTube (mock fetch_and_parse_web_url pour rester hors-ligne)
    from app import web as web_mod

    orig_fetch = web_mod.fetch_and_parse_web_url

    async def _fake_fetch(_settings, _url, allow_private=False):
        return ("Video_Test.md", b"txt", "text/markdown", "Transcription complète de la vidéo.", {})

    web_mod.fetch_and_parse_web_url = _fake_fetch
    try:
        r_yt = client.post(
            f"/api/brain/notes/{r_docx.json()['note_id']}/attach-url",
            json={"url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ"},
            headers=ORIGIN,
        )
        assert r_yt.status_code == 201
        assert r_yt.json()["attachment"]["video_id"] == "dQw4w9WgXcQ"
        assert "Transcription complète de la vidéo" in r_yt.json()["note"]["body"]
    finally:
        web_mod.fetch_and_parse_web_url = orig_fetch

    # 5. Export ZIP puis ré-import dans un autre compte (isolation vérifiée)
    r_exp = client.get("/api/brain/export-zip")
    assert r_exp.status_code == 200
    with zipfile.ZipFile(io.BytesIO(r_exp.content), "r") as zf:
        names = zf.namelist()
        assert any(n.endswith(".canvas") for n in names)
        assert any(n.endswith(".md") for n in names)
        assert any(n.startswith("assets/") for n in names)

    _login(client, "bob")
    assert client.get(asset_url).status_code == 404
    r_imp = client.post(
        "/api/brain/import-zip",
        files={"file": ("joplin_export.zip", r_exp.content, "application/zip")},
        data={"folder": "Joplin"},
        headers=ORIGIN,
    )
    assert r_imp.status_code == 200
    assert r_imp.json()["imported_notes"] >= 3
    assert r_imp.json()["imported_canvases"] >= 1
