"""Tests de sécurité et de fonctionnement du Lecteur de Documents (`/api/doc-reader/*`)."""

from __future__ import annotations

import io
from contextlib import contextmanager
from pathlib import Path

from docx import Document
from fastapi.testclient import TestClient
from pypdf import PdfWriter
from sqlalchemy import select

from app.auth import hash_password
from app.config import Settings
from app.main import create_app
from app.models import Base, User


def _make_minimal_pdf() -> bytes:
    writer = PdfWriter()
    writer.add_blank_page(width=200, height=200)
    buf = io.BytesIO()
    writer.write(buf)
    return buf.getvalue()


def _make_minimal_docx(text: str = "Préceptes de Warren Buffett") -> bytes:
    doc = Document()
    doc.add_paragraph(text)
    tbl = doc.add_table(rows=2, cols=2)
    tbl.cell(0, 0).text = "Ratio"
    tbl.cell(0, 1).text = "Seuil"
    tbl.cell(1, 0).text = "ROIC"
    tbl.cell(1, 1).text = "> 15 %"
    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()


@contextmanager
def _build_client(tmp_path: Path, docs_dir: Path):
    db_path = tmp_path / "doc_reader_test.db"
    settings = Settings(
        _env_file=None,
        database_url=f"sqlite:///{db_path}",
        app_data_dir=tmp_path / "data",
        finance_data_dir=tmp_path / "finance_data",
        brain_data_dir=tmp_path / "brain_data",
        local_bourse_docs_dir=docs_dir,
        demo_mode=True,
        cors_origins="http://testserver",
    )
    app = create_app(settings)
    Base.metadata.create_all(app.state.engine)
    with app.state.sessions() as db:
        if not db.scalar(select(User).where(User.username == "admin")):
            db.add(User(username="admin", password_hash=hash_password("StrongPassword!123"), is_admin=True))
            db.commit()
    with TestClient(app, base_url="http://testserver", headers={"Origin": "http://testserver"}) as client:
        res = client.post(
            "/api/auth/login",
            json={"username": "admin", "password": "StrongPassword!123"},
        )
        assert res.status_code == 200, res.text
        yield client


def test_doc_reader_requires_auth_and_blocks_traversal_and_symlinks(tmp_path: Path) -> None:
    docs_dir = tmp_path / "bourse"
    sub = docs_dir / "Abadie" / "Bouclier"
    sub.mkdir(parents=True)
    (sub / "guide.pdf").write_bytes(_make_minimal_pdf())
    (sub / "notes.md").write_text("# Notes Bourse\n\nMarge de sécurité", encoding="utf-8")
    (sub / "screener.itf").write_text("SCREENER[close > 10]", encoding="utf-8")
    (sub / "video.mp4").write_bytes(b"fake-mp4")
    (sub / ".secret.txt").write_text("ne pas exposer", encoding="utf-8")

    outside = tmp_path / "outside.txt"
    outside.write_text("hors racine", encoding="utf-8")
    link = sub / "escape.txt"
    link.symlink_to(outside)

    with _build_client(tmp_path, docs_dir) as client:
        # Sans cookie -> 401
        anon = TestClient(client.app)
        assert anon.get("/api/doc-reader/roots").status_code == 401
        assert anon.get("/api/doc-reader/tree?root=bourse").status_code == 401

        # Liste des racines & arborescence (ignore .mp4, dotfiles et symlink hors racine)
        roots = client.get("/api/doc-reader/roots")
        assert roots.status_code == 200
        assert roots.json()["roots"][0]["id"] == "bourse"
        assert roots.json()["roots"][0]["available"] is True
        assert roots.json()["roots"][0]["file_count"] == 3

        tree = client.get("/api/doc-reader/tree?root=bourse")
        assert tree.status_code == 200
        assert tree.json()["total_files"] == 3

        # Rejet path traversal, dotfile, symlink hors racine et extension interdite
        for bad_path in (
            "../outside.txt",
            "Abadie/../../outside.txt",
            "Abadie/Bouclier/.secret.txt",
            "Abadie/Bouclier/escape.txt",
            "Abadie/Bouclier/video.mp4",
            "/etc/passwd",
        ):
            r = client.get("/api/doc-reader/file", params={"root": "bourse", "path": bad_path})
            assert r.status_code in (400, 403, 404), f"Expected block for {bad_path}, got {r.status_code}"


def test_doc_reader_serves_pdf_inline_html_sandbox_and_parses_formats_offline(tmp_path: Path) -> None:
    docs_dir = tmp_path / "bourse"
    docs_dir.mkdir(parents=True)
    (docs_dir / "cours.pdf").write_bytes(_make_minimal_pdf())
    (docs_dir / "rapport.docx").write_bytes(_make_minimal_docx())
    (docs_dir / "memo.html").write_text("<h1>Rapport</h1><script>alert(1)</script>", encoding="utf-8")
    (docs_dir / "ratios.csv").write_text("Ticker;PER;ROIC\nAAPL;28;45%\n", encoding="utf-8")

    with _build_client(tmp_path, docs_dir) as client:
        # Activer le Mode Hors-Ligne : la lecture locale doit rester 100 % active
        off = client.post(
            "/api/system/offline-mode",
            json={"offline": True},
        )
        assert off.status_code == 200

        # PDF inline avec en-têtes de sécurité stricts
        pdf_resp = client.get("/api/doc-reader/file", params={"root": "bourse", "path": "cours.pdf"})
        assert pdf_resp.status_code == 200
        assert pdf_resp.headers["content-type"].startswith("application/pdf")
        assert pdf_resp.headers["x-content-type-options"] == "nosniff"
        assert pdf_resp.headers["x-frame-options"] == "SAMEORIGIN"
        assert "inline" in pdf_resp.headers["content-disposition"]

        # HTML servi sous CSP sandbox
        html_resp = client.get("/api/doc-reader/file", params={"root": "bourse", "path": "memo.html"})
        assert html_resp.status_code == 200
        assert "sandbox" in html_resp.headers.get("content-security-policy", "")

        # Extraction DOCX structurée (texte + tableaux)
        docx_resp = client.get("/api/doc-reader/content", params={"root": "bourse", "path": "rapport.docx"})
        assert docx_resp.status_code == 200
        body = docx_resp.json()
        assert body["kind"] == "document"
        assert "Warren Buffett" in body["text"]
        assert len(body["tables"]) == 1
        assert body["tables"][0][1] == ["ROIC", "> 15 %"]

        # Extraction CSV structurée
        csv_resp = client.get("/api/doc-reader/content", params={"root": "bourse", "path": "ratios.csv"})
        assert csv_resp.status_code == 200
        assert csv_resp.json()["kind"] == "csv"
        assert csv_resp.json()["rows"][1][0] == "AAPL"

        # Upload local stateless (.docx)
        up_resp = client.post(
            "/api/doc-reader/parse-upload",
            files={"file": ("note-locale.docx", _make_minimal_docx("Analyse Peter Lynch"), "application/octet-stream")},
        )
        assert up_resp.status_code == 200
        assert "Peter Lynch" in up_resp.json()["text"]


def test_doc_reader_custom_roots_persist_and_reject_sensitive_paths(tmp_path: Path) -> None:
    bourse_dir = tmp_path / "bourse"
    bourse_dir.mkdir(parents=True)
    extra_dir = tmp_path / "MesRapports"
    extra_dir.mkdir(parents=True)
    (extra_dir / "annuel.pdf").write_bytes(_make_minimal_pdf())
    (extra_dir / "synthese.md").write_text("# Rapport annuel\nROIC 22%", encoding="utf-8")

    with _build_client(tmp_path, bourse_dir) as client:
        # Rejet des chemins sensibles / inexistants
        for bad in ("/etc", "/", str(tmp_path / ".hidden_dir"), str(tmp_path / "inexistant")):
            r = client.post("/api/doc-reader/roots", json={"label": "Bad", "path": bad})
            assert r.status_code in (403, 422), f"Expected block for {bad}, got {r.status_code}"

        # Ajout d'un dossier valide + persistance
        add = client.post("/api/doc-reader/roots", json={"label": "Mes Rapports", "path": str(extra_dir)})
        assert add.status_code == 201, add.text
        created = add.json()["root"]
        assert created["id"] == "mes-rapports"
        assert created["builtin"] is False
        assert created["file_count"] == 2

        # Doublon -> 409
        dup = client.post("/api/doc-reader/roots", json={"label": "Autre nom", "path": str(extra_dir)})
        assert dup.status_code == 409

        # Liste des documents dans le nouveau dossier
        tree = client.get("/api/doc-reader/tree", params={"root": "mes-rapports"})
        assert tree.status_code == 200
        assert tree.json()["total_files"] == 2

        # Interdiction de supprimer la racine intégrée 'bourse'
        del_builtin = client.delete("/api/doc-reader/roots/bourse")
        assert del_builtin.status_code == 403

        # Suppression de la racine personnalisée
        del_ok = client.delete("/api/doc-reader/roots/mes-rapports")
        assert del_ok.status_code == 200
        assert all(r["id"] != "mes-rapports" for r in del_ok.json()["roots"])


def test_doc_reader_send_to_brain_creates_note_and_html_page(tmp_path: Path) -> None:
    docs_dir = tmp_path / "bourse"
    docs_dir.mkdir(parents=True)
    (docs_dir / "buffett.docx").write_bytes(_make_minimal_docx("Marge de sécurité et Owner Earnings"))

    with _build_client(tmp_path, docs_dir) as client:
        # 1) Depuis la bibliothèque locale -> 2e Cerveau + Page HTML5
        res = client.post(
            "/api/doc-reader/send-to-brain",
            json={"root": "bourse", "path": "buffett.docx", "folder": "Bourse", "theme": "editorial"},
        )
        assert res.status_code == 201, res.text
        data = res.json()
        assert data["note_id"]
        assert data["html_rel_path"].endswith(".html")
        assert data["brain_url"] == f"/studio/notes?id={data['note_id']}&tab=web"

        # La page HTML est bien enregistrée et lisible dans le 2e Cerveau
        html_check = client.get(f"/api/brain/notes/{data['note_id']}/html")
        assert html_check.status_code == 200, html_check.text
        assert html_check.json()["exists"] is True
        assert "Owner Earnings" in html_check.json()["html"]

        # 2) Depuis un fichier local uploadé PC -> 2e Cerveau + Page HTML5
        up = client.post(
            "/api/doc-reader/send-upload-to-brain",
            files={"file": ("peter-lynch.md", b"# Peter Lynch\n\nRatio PEG < 1", "text/markdown")},
            data={"folder": "Bourse", "theme": "sepia"},
        )
        assert up.status_code == 201, up.text
        up_data = up.json()
        assert up_data["note_id"]
        assert up_data["html_rel_path"].endswith(".html")


def test_doc_reader_large_pdf_outline_pagination_and_chapter_brain_export(tmp_path: Path) -> None:
    docs_dir = tmp_path / "bourse"
    docs_dir.mkdir(parents=True)
    writer = PdfWriter()
    for _ in range(40):
        writer.add_blank_page(width=200, height=200)
    writer.add_outline_item("1957 Letter — Warren Buffett", 0)
    writer.add_outline_item("1965 Letter — Partnership", 15)
    pdf_path = docs_dir / "wisdom.pdf"
    with pdf_path.open("wb") as fp:
        writer.write(fp)

    with _build_client(tmp_path, docs_dir) as client:
        meta = client.get("/api/doc-reader/pdf-meta", params={"root": "bourse", "path": "wisdom.pdf"})
        assert meta.status_code == 200, meta.text
        m = meta.json()
        assert m["page_count"] == 40
        assert len(m["outline"]) == 2
        assert m["outline"][0]["title"] == "1957 Letter — Warren Buffett"
        assert m["outline"][0]["page"] == 1
        assert m["outline"][0]["end_page"] == 15
        assert m["outline"][1]["page"] == 16
        assert m["outline"][1]["end_page"] == 40

        page_slice = client.get(
            "/api/doc-reader/content",
            params={"root": "bourse", "path": "wisdom.pdf", "page_start": 16, "page_end": 20},
        )
        assert page_slice.status_code == 200, page_slice.text
        body = page_slice.json()
        assert body["page_count"] == 40
        assert body["page_start"] == 16
        assert body["page_end"] == 20
        assert len(body["pages"]) == 5

        brain_res = client.post(
            "/api/doc-reader/send-to-brain",
            json={
                "root": "bourse",
                "path": "wisdom.pdf",
                "folder": "Bourse",
                "theme": "editorial",
                "page_start": 16,
                "page_end": 25,
                "chapter_title": "1965 Letter — Partnership",
            },
        )
        assert brain_res.status_code == 201, brain_res.text
        assert "1965 Letter" in brain_res.json()["title"]
        assert brain_res.json()["html_rel_path"].endswith(".html")


def test_doc_reader_send_to_brain_extracts_and_inlines_images(tmp_path: Path) -> None:
    from PIL import Image

    docs_dir = tmp_path / "bourse"
    docs_dir.mkdir(parents=True)

    # 1) DOCX avec une vraie image PNG (160x120)
    img_buf = io.BytesIO()
    Image.new("RGB", (160, 120), color=(30, 90, 180)).save(img_buf, format="PNG")
    img_buf.seek(0)
    doc = Document()
    doc.add_paragraph("Graphique de valorisation DCF")
    doc.add_picture(img_buf)
    docx_path = docs_dir / "rapport_illustre.docx"
    doc.save(docx_path)

    # 2) PDF sans texte (simulant un scan / schéma vectoriel) -> rendu pypdfium2
    pdf_path = docs_dir / "schema_scan.pdf"
    pdf_path.write_bytes(_make_minimal_pdf())

    with _build_client(tmp_path, docs_dir) as client:
        r_docx = client.post(
            "/api/doc-reader/send-to-brain",
            json={"root": "bourse", "path": "rapport_illustre.docx", "folder": "Bourse", "theme": "editorial"},
        )
        assert r_docx.status_code == 201, r_docx.text
        d_docx = r_docx.json()
        assert d_docx["images_count"] == 1
        html_docx = client.get(f"/api/brain/notes/{d_docx['note_id']}/html")
        assert html_docx.status_code == 200
        assert "data:image/webp;base64," in html_docx.json()["html"]

        r_pdf = client.post(
            "/api/doc-reader/send-to-brain",
            json={"root": "bourse", "path": "schema_scan.pdf", "folder": "Bourse", "theme": "editorial", "page_start": 1, "page_end": 1},
        )
        assert r_pdf.status_code == 201, r_pdf.text
        d_pdf = r_pdf.json()
        assert d_pdf["images_count"] == 1
        html_pdf = client.get(f"/api/brain/notes/{d_pdf['note_id']}/html")
        assert html_pdf.status_code == 200
        assert "data:image/webp;base64," in html_pdf.json()["html"]


def test_doc_reader_ocr_skipped_on_long_pdf_range_and_used_on_short_range(tmp_path: Path, monkeypatch) -> None:
    from app import doc_reader_brain, documents

    docs_dir = tmp_path / "bourse"
    docs_dir.mkdir(parents=True)
    writer = PdfWriter()
    for _ in range(55):
        writer.add_blank_page(width=200, height=200)
    pdf_path = docs_dir / "long_doc.pdf"
    with pdf_path.open("wb") as fp:
        writer.write(fp)

    calls: list[int] = []

    async def _fake_extract(settings, content, filename, mode="auto"):
        calls.append(len(content))
        return None, "# Tableau OCR\n| Ratio | Valeur |\n| --- | --- |\n| ROIC | 24% |", None

    monkeypatch.setattr(documents, "extract_document", _fake_extract)
    monkeypatch.setattr(doc_reader_brain, "has_vertex_ocr_access", lambda _s: True)

    with _build_client(tmp_path, docs_dir) as client:
        # Désactiver demo_mode uniquement pour valider la garde <= 40 pages
        client.app.state.settings.demo_mode = False

        # Tranche longue (50 pages > 40) : OCR jamais appelé, extraction texte locale pure
        long_res = client.post(
            "/api/doc-reader/send-to-brain",
            json={
                "root": "bourse",
                "path": "long_doc.pdf",
                "folder": "Bourse",
                "page_start": 1,
                "page_end": 50,
                "use_ocr": True,
            },
        )
        assert long_res.status_code == 201, long_res.text
        assert long_res.json()["ocr_used"] is False
        assert calls == []

        # Tranche courte (5 pages <= 40) : OCR appelé sur le mini-PDF découpé
        short_res = client.post(
            "/api/doc-reader/send-to-brain",
            json={
                "root": "bourse",
                "path": "long_doc.pdf",
                "folder": "Bourse",
                "page_start": 1,
                "page_end": 5,
                "use_ocr": True,
            },
        )
        assert short_res.status_code == 201, short_res.text
        assert short_res.json()["ocr_used"] is True
        assert len(calls) == 1


def test_brain_html_agent_auto_continues_truncated_html(tmp_path: Path, monkeypatch) -> None:
    import asyncio
    from types import SimpleNamespace
    from app import brain_html_export

    responses = [
        {
            "choices": [
                {
                    "finish_reason": "length",
                    "message": {"content": "<!DOCTYPE html><html><body><main><h1>Début</h1><p>Partie 1"},
                }
            ]
        },
        {
            "choices": [
                {
                    "finish_reason": "stop",
                    "message": {"content": " suite et fin.</p></main></body></html>"},
                }
            ]
        },
    ]
    seen_payloads: list[dict] = []

    async def _fake_post(_settings, payload, **_kwargs):
        seen_payloads.append(payload)
        return SimpleNamespace(status_code=200, _data=responses.pop(0))

    monkeypatch.setattr(brain_html_export, "has_llm_access", lambda _s: True)
    monkeypatch.setattr(brain_html_export, "post_chat_completion", _fake_post)
    monkeypatch.setattr(brain_html_export, "check_response", lambda _r, _l: None)
    monkeypatch.setattr(brain_html_export, "json_body", lambda r, _l: r._data)

    settings = Settings(_env_file=None, demo_mode=False, app_data_dir=tmp_path)
    out = asyncio.run(brain_html_export._call_html_agent(settings, "Test", "Contenu de test"))
    assert out is not None
    assert out.startswith("<!DOCTYPE html>")
    assert out.endswith("</html>")
    assert "Partie 1" in out and "suite et fin." in out
    assert seen_payloads[0]["max_tokens"] == 65536
    assert seen_payloads[0]["reasoning_effort"] == "low"
    assert len(seen_payloads) == 2


def test_doc_reader_mistral_visual_ocr_extracts_figures_inline_in_note_and_html(tmp_path: Path, monkeypatch) -> None:
    import base64
    from PIL import Image
    from pydantic import SecretStr
    from app import visual_documents

    docs_dir = tmp_path / "bourse"
    docs_dir.mkdir(parents=True)
    pdf_path = docs_dir / "tradosaure_chart.pdf"
    pdf_path.write_bytes(_make_minimal_pdf())

    png_buf = io.BytesIO()
    Image.new("RGB", (240, 140), color=(20, 140, 90)).save(png_buf, format="PNG")
    b64_img = base64.b64encode(png_buf.getvalue()).decode("ascii")

    async def _fake_mistral_pages(_settings, **_kwargs):
        return [
            {
                "index": 0,
                "markdown": "Analyse de la divergence haussière :\n\n![img-0.jpeg](img-0.jpeg)\n\nConclusion claire.",
                "images": [
                    {
                        "id": "img-0.jpeg",
                        "image_base64": f"data:image/png;base64,{b64_img}",
                        "image_annotation": '{"title": "Graphique Divergence RSI"}',
                    }
                ],
            }
        ]

    monkeypatch.setattr(visual_documents, "extract_visual_ocr_pages", _fake_mistral_pages)

    with _build_client(tmp_path, docs_dir) as client:
        client.app.state.settings.demo_mode = False
        client.app.state.settings.mistral_api_key = SecretStr("test-mistral-key")

        res = client.post(
            "/api/doc-reader/send-to-brain",
            json={
                "root": "bourse",
                "path": "tradosaure_chart.pdf",
                "folder": "Bourse",
                "page_start": 1,
                "page_end": 1,
                "use_ocr": True,
            },
        )
        assert res.status_code == 201, res.text
        data = res.json()
        assert data["ocr_used"] is True
        assert data["images_count"] == 1

        # 1) La note Markdown contient directement la vraie image WebP à sa place dans le texte !
        note_res = client.get(f"/api/brain/notes/{data['note_id']}")
        assert note_res.status_code == 200
        note_body = note_res.json()["body"]
        assert "![Graphique Divergence RSI](/api/brain/assets/" in note_body
        assert ".webp)" in note_body
        assert "img-0.jpeg" not in note_body

        # 2) La page HTML5 contient l'image inlinée en base64 !
        html_res = client.get(f"/api/brain/notes/{data['note_id']}/html")
        assert html_res.status_code == 200
        assert "data:image/webp;base64," in html_res.json()["html"]


def test_doc_reader_mistral_error_falls_back_to_vertex_with_warning(tmp_path: Path, monkeypatch) -> None:
    from pydantic import SecretStr
    from app import doc_reader_brain, documents, visual_documents

    docs_dir = tmp_path / "bourse"
    docs_dir.mkdir(parents=True)
    pdf_path = docs_dir / "fallback_test.pdf"
    pdf_path.write_bytes(_make_minimal_pdf())

    async def _boom_mistral(_settings, **_kwargs):
        raise RuntimeError("HTTP 429 quota Mistral atteint")

    async def _fake_vertex(_settings, _content, _filename, mode="auto"):
        return None, "# Extrait Vertex AI\nContenu transcrit en secours.", None

    monkeypatch.setattr(visual_documents, "extract_visual_ocr_pages", _boom_mistral)
    monkeypatch.setattr(documents, "extract_document", _fake_vertex)
    monkeypatch.setattr(doc_reader_brain, "has_vertex_ocr_access", lambda _s: True)

    with _build_client(tmp_path, docs_dir) as client:
        client.app.state.settings.demo_mode = False
        client.app.state.settings.mistral_api_key = SecretStr("test-mistral-key")

        res = client.post(
            "/api/doc-reader/send-to-brain",
            json={
                "root": "bourse",
                "path": "fallback_test.pdf",
                "folder": "Bourse",
                "page_start": 1,
                "page_end": 1,
                "use_ocr": True,
            },
        )
        assert res.status_code == 201, res.text
        data = res.json()
        assert data["ocr_used"] is True
        assert data["ocr_provider"] == "vertex"
        assert data["ocr_fallback_warning"]
        assert "Vertex AI" in data["ocr_fallback_warning"]
        assert "429" in data["ocr_fallback_warning"]


def test_doc_reader_explicit_ocr_mode_vertex_without_images(tmp_path: Path, monkeypatch) -> None:
    from pydantic import SecretStr
    from app import doc_reader_brain, documents, visual_documents

    docs_dir = tmp_path / "bourse"
    docs_dir.mkdir(parents=True)
    pdf_path = docs_dir / "vertex_only.pdf"
    pdf_path.write_bytes(_make_minimal_pdf())

    mistral_called = False

    async def _should_not_call_mistral(_settings, **_kwargs):
        nonlocal mistral_called
        mistral_called = True
        return []

    async def _fake_vertex(_settings, _content, _filename, mode="auto"):
        return None, "# Synthèse Vertex AI\nTableaux financiers propres.", None

    monkeypatch.setattr(visual_documents, "extract_visual_ocr_pages", _should_not_call_mistral)
    monkeypatch.setattr(documents, "extract_document", _fake_vertex)
    monkeypatch.setattr(doc_reader_brain, "has_vertex_ocr_access", lambda _s: True)

    with _build_client(tmp_path, docs_dir) as client:
        client.app.state.settings.demo_mode = False
        client.app.state.settings.mistral_api_key = SecretStr("test-mistral-key")

        res = client.post(
            "/api/doc-reader/send-to-brain",
            json={
                "root": "bourse",
                "path": "vertex_only.pdf",
                "folder": "Bourse",
                "page_start": 1,
                "page_end": 1,
                "ocr_mode": "vertex",
            },
        )
        assert res.status_code == 201, res.text
        data = res.json()
        assert mistral_called is False
        assert data["ocr_used"] is True
        assert data["ocr_provider"] == "vertex"
        assert data["ocr_fallback_warning"] is None
        assert data["images_count"] == 0


def test_doc_reader_summarize_offline_empty_pdf_demo_and_text_formats(tmp_path: Path) -> None:
    docs_dir = tmp_path / "bourse"
    docs_dir.mkdir(parents=True)
    (docs_dir / "vide.pdf").write_bytes(_make_minimal_pdf())
    (docs_dir / "notes.txt").write_text(
        "Warren Buffett insiste sur la marge de sécurité et le ROIC élevé supérieur à 15 % sur dix ans. "
        "L'avantage concurrentiel durable protège les flux de trésorerie disponibles.",
        encoding="utf-8",
    )
    (docs_dir / "analyse.docx").write_bytes(
        _make_minimal_docx(
            "L'analyse fondamentale compare le rendement des capitaux investis au coût du capital sur un cycle complet."
        )
    )

    with _build_client(tmp_path, docs_dir) as client:
        # 0) Vérifie aussi la correction de extract_document_content pour les fichiers .txt
        txt_content = client.get("/api/doc-reader/content", params={"root": "bourse", "path": "notes.txt"})
        assert txt_content.status_code == 200, txt_content.text
        assert txt_content.json()["kind"] == "text"
        assert "marge de sécurité" in txt_content.json()["text"]

        # 1) Sans auth -> 401
        anon = TestClient(client.app, base_url="http://testserver", headers={"Origin": "http://testserver"})
        assert anon.post("/api/doc-reader/summarize", json={"root": "bourse", "path": "notes.txt"}).status_code == 401

        # 2) Path traversal bloqué -> 403
        bad = client.post("/api/doc-reader/summarize", json={"root": "bourse", "path": "../secret.txt"})
        assert bad.status_code in (400, 403, 404)

        # 3) PDF vide / scanné sans texte -> 422 explicite
        empty_res = client.post("/api/doc-reader/summarize", json={"root": "bourse", "path": "vide.pdf"})
        assert empty_res.status_code == 422
        assert "scanné" in empty_res.json()["detail"].lower() or "texte" in empty_res.json()["detail"].lower()

        # 4) Résumé et analyse en mode démo (bibliothèque, upload stateless et texte brut)
        sum_res = client.post(
            "/api/doc-reader/summarize",
            json={"root": "bourse", "path": "notes.txt", "mode": "summary"},
        )
        assert sum_res.status_code == 200, sum_res.text
        sdata = sum_res.json()
        assert sdata["mode"] == "summary"
        assert sdata["demo_used"] is True
        assert "### En bref" in sdata["content_markdown"]
        assert sdata["char_count"] >= 40
        assert sdata["extract_ms"] >= 1

        ana_res = client.post(
            "/api/doc-reader/summarize-upload",
            files={"file": ("rapport.docx", _make_minimal_docx("Étude complète des flux de trésorerie libres et de la valorisation DCF sur dix ans."), "application/octet-stream")},
            data={"mode": "analysis", "focus": "Points clés DCF"},
        )
        assert ana_res.status_code == 200, ana_res.text
        adata = ana_res.json()
        assert adata["mode"] == "analysis"
        assert "### Thèse centrale" in adata["content_markdown"]
        assert "Points clés DCF" in adata["content_markdown"]

        txt_res = client.post(
            "/api/doc-reader/summarize-text",
            json={
                "title": "Note externe",
                "text": "Le ratio PEG de Peter Lynch compare le PER à la croissance attendue des bénéfices par action sur 3 à 5 ans.",
                "mode": "summary",
            },
        )
        assert txt_res.status_code == 200, txt_res.text
        assert txt_res.json()["title"] == "Note externe"

        # 5) Mode Hors-Ligne -> 503 OFFLINE_MODE sur les 3 routes
        off = client.post("/api/system/offline-mode", json={"offline": True})
        assert off.status_code == 200
        off_lib = client.post("/api/doc-reader/summarize", json={"root": "bourse", "path": "notes.txt"})
        assert off_lib.status_code == 503
        assert "OFFLINE_MODE" in str(off_lib.json())
        off_txt = client.post(
            "/api/doc-reader/summarize-text",
            json={"title": "Note", "text": "Texte suffisamment long pour dépasser le seuil minimal de quarante caractères."},
        )
        assert off_txt.status_code == 503


def test_doc_reader_summarize_calls_fast_model_and_falls_back(tmp_path: Path, monkeypatch) -> None:
    from types import SimpleNamespace
    from app import doc_reader_summary

    docs_dir = tmp_path / "bourse"
    docs_dir.mkdir(parents=True)
    (docs_dir / "memo.md").write_text(
        "# Mémo Bourse\n\nLe free cash flow a progressé de 18 % en 2025 avec une marge opérationnelle de 27 %.",
        encoding="utf-8",
    )

    seen_models: list[str] = []

    async def _fake_post(_settings, payload, **_kwargs):
        seen_models.append(payload["model"])
        if len(seen_models) == 1:
            return SimpleNamespace(status_code=503, text="upstream busy")
        return SimpleNamespace(
            status_code=200,
            _data={
                "choices": [
                    {
                        "message": {
                            "content": "### En bref\nCroissance solide du FCF (+18 %) et marge à 27 %.",
                        }
                    }
                ]
            },
        )

    monkeypatch.setattr(doc_reader_summary, "has_llm_access", lambda _s, _m=None: True)
    monkeypatch.setattr(doc_reader_summary, "can_fallback_to_model", lambda _s, p, f: p != f)
    monkeypatch.setattr(doc_reader_summary, "post_chat_completion", _fake_post)
    monkeypatch.setattr(doc_reader_summary, "check_response", lambda r, _p: None)
    monkeypatch.setattr(doc_reader_summary, "json_body", lambda r, _p: r._data)

    with _build_client(tmp_path, docs_dir) as client:
        client.app.state.settings.demo_mode = False
        res = client.post(
            "/api/doc-reader/summarize",
            json={"root": "bourse", "path": "memo.md", "mode": "summary"},
        )
        assert res.status_code == 200, res.text
        data = res.json()
        assert seen_models == ["google/gemini-3.5-flash-lite", "google/gemini-3.8-flash"]
        assert data["model"] == "google/gemini-3.8-flash"
        assert data["demo_used"] is False
        assert "+18 %" in data["content_markdown"]
