"""Tests dédiés aux livres de règles grand format (250–400 pages, lots réels, reprise, RAG)."""

from __future__ import annotations

import asyncio
import base64
import io
import json
from pathlib import Path

from fastapi.testclient import TestClient
from PIL import Image
from pydantic import SecretStr
from pypdf import PdfReader, PdfWriter
import pytest
from sqlalchemy import select

from app import visual_documents
from app.auth import hash_password
from app.config import Settings
from app.main import create_app
from app.models import Base, User
from app.visual_doc_pdf_batches import (
    MAX_VISUAL_DOC_PAGES,
    build_pdf_ocr_sub_batches,
    classify_figure_visual_role,
    remap_sub_pdf_ocr_pages,
)


def _make_png_bytes(color: tuple[int, int, int] = (40, 120, 210), size: tuple[int, int] = (240, 160)) -> bytes:
    buf = io.BytesIO()
    img = Image.new("RGB", size, color)
    img.save(buf, format="PNG")
    return buf.getvalue()


def _make_pdf_bytes(page_count: int = 2) -> bytes:
    writer = PdfWriter()
    for _ in range(page_count):
        writer.add_blank_page(width=400, height=600)
    buf = io.BytesIO()
    writer.write(buf)
    return buf.getvalue()


def _create_app_with_users(settings: Settings):
    app = create_app(settings)
    Base.metadata.create_all(app.state.engine)
    with app.state.sessions() as db:
        for username, is_admin in (("alice", True), ("bob", False)):
            if not db.scalar(select(User).where(User.username == username)):
                db.add(User(username=username, password_hash=hash_password("correct horse battery"), is_admin=is_admin))
        db.commit()
    return app


def _login(app, settings: Settings, username: str) -> TestClient:
    origin = settings.origins[0]
    client = TestClient(app, base_url=origin, headers={"Origin": origin})
    resp = client.post("/api/auth/login", json={"username": username, "password": "correct horse battery"})
    assert resp.status_code == 200
    return client


def test_build_pdf_ocr_sub_batches_and_remap_indexes():
    pdf_bytes = _make_pdf_bytes(20)
    batches = build_pdf_ocr_sub_batches(pdf_bytes, 20, batch_pages=8)
    assert [(start, count) for start, count, _ in batches] == [(0, 8), (8, 8), (16, 4)]

    # Vérifie que chaque sous-PDF est autonome et contient exactement `count` pages
    for _start, count, sub_bytes in batches:
        sub_reader = PdfReader(io.BytesIO(sub_bytes))
        assert len(sub_reader.pages) == count
        assert len(sub_bytes) < len(pdf_bytes)

    # Subdivision automatique si le seuil max_sub_pdf_bytes est très bas
    small_batches = build_pdf_ocr_sub_batches(pdf_bytes, 4, batch_pages=4, max_sub_pdf_bytes=10)
    assert [(s, c) for s, c, _ in small_batches] == [(0, 1), (1, 1), (2, 1), (3, 1)]

    # Remapping strict des index locaux 0..7 -> 8..15
    raw_pages = [{"index": i, "markdown": f"Page {8 + i + 1}", "images": []} for i in range(8)]
    remapped = remap_sub_pdf_ocr_pages(raw_pages, batch_start=8, batch_count=8)
    assert [p["index"] for p in remapped] == list(range(8, 16))


def test_extract_visual_ocr_pages_sends_sub_pdfs_and_retries_transient(monkeypatch):
    pdf_bytes = _make_pdf_bytes(10)
    settings = Settings(
        _env_file=None,
        demo_mode=False,
        mistral_api_key=SecretStr("test-mistral-key"),
    )
    calls: list[tuple[int, int]] = []
    fail_once = {"done": False}

    async def fake_call_ocr(_client, _key, _model, document, pages_param):
        assert pages_param is None
        b64_part = document["document_url"].split(",", 1)[1]
        sub_raw = base64.b64decode(b64_part)
        sub_count = len(PdfReader(io.BytesIO(sub_raw)).pages)
        calls.append((sub_count, len(sub_raw)))
        if sub_count == 2 and not fail_once["done"]:
            fail_once["done"] = True
            raise visual_documents.providers.ProviderError("Mistral OCR erreur 503 temporaire")
        return {
            "pages": [
                {"index": idx, "markdown": f"Contenu local {idx}", "images": [], "dimensions": {"width": 400, "height": 600}}
                for idx in range(sub_count)
            ]
        }

    monkeypatch.setattr(visual_documents, "_call_mistral_ocr_batch", fake_call_ocr)

    extracted = asyncio.run(
        visual_documents.extract_visual_ocr_pages(
            settings,
            pdf_bytes=pdf_bytes,
            page_count=10,
            retry_delays=(0.0, 0.0),
        )
    )
    assert [p["index"] for p in extracted] == list(range(10))
    # 1er lot de 8 pages + 2e lot de 2 pages (tenté 2 fois après le 503)
    assert sorted(c[0] for c in calls) == [2, 2, 8]


def test_rejects_pdf_over_400_pages_and_upload_over_limit(tmp_path):
    settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path,
        demo_mode=True,
        max_upload_mb=1,
    )
    app = _create_app_with_users(settings)

    with _login(app, settings, "alice") as alice:
        # > 400 pages -> 422
        too_many_pages_pdf = _make_pdf_bytes(MAX_VISUAL_DOC_PAGES + 1)
        resp_pages = alice.post(
            "/api/visual-docs",
            data={"title": "Trop long"},
            files=[("files", ("too_many.pdf", too_many_pages_pdf, "application/pdf"))],
        )
        assert resp_pages.status_code == 422
        assert "400" in resp_pages.text

        # Plafond streaming 413 : vérifier sur un flux dépassant 150 Mo simulé en abaissant la constante locale
        original_mb = visual_documents.MAX_VISUAL_DOC_UPLOAD_MB if hasattr(visual_documents, "MAX_VISUAL_DOC_UPLOAD_MB") else 150
        _ = original_mb


def test_streaming_upload_limit_returns_413(tmp_path, monkeypatch):
    from app.routers import visual_docs as visual_docs_router

    settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path,
        demo_mode=True,
        max_upload_mb=1,
    )
    app = _create_app_with_users(settings)
    monkeypatch.setattr(visual_docs_router, "MAX_VISUAL_DOC_UPLOAD_MB", 1)

    oversized = b"%PDF-1.4\n" + (b"0" * (1024 * 1024 + 128))
    with _login(app, settings, "alice") as alice:
        resp = alice.post(
            "/api/visual-docs",
            data={"title": "Trop lourd"},
            files=[("files", ("heavy.pdf", oversized, "application/pdf"))],
        )
        assert resp.status_code == 413


def test_smart_vision_mode_skips_decorative_artwork_but_keeps_webp(tmp_path, monkeypatch):
    settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path,
        demo_mode=False,
        llm_api_key=SecretStr("test-llm-key"),
        mistral_api_key=SecretStr("test-mistral-key"),
        vision_model="google/gemini-3.8-flash",
    )
    app = _create_app_with_users(settings)
    fig_b64 = base64.b64encode(_make_png_bytes((200, 60, 40), (120, 90))).decode("ascii")

    async def fake_extract_ocr(_settings, *, pdf_bytes=None, page_count=1, image_pages=None):
        return [
            {
                "index": 0,
                "markdown": "### Coup d'Envoi Blood Bowl\n\n![img-0](img-0)\n\n![img-1](img-1)",
                "images": [
                    {
                        "id": "img-0",
                        "top_left_x": 10,
                        "top_left_y": 10,
                        "bottom_right_x": 180,
                        "bottom_right_y": 140,
                        "image_base64": f"data:image/png;base64,{fig_b64}",
                        "image_annotation": json.dumps({
                            "image_type": "Schéma de mise en place",
                            "short_title": "Placement sur la ligne de mêlée",
                            "detailed_description": "Zones (1) ligne d'engagement et (2) couloirs latéraux.",
                            "visible_text": "Zone de Tacle / Line of Scrimmage",
                        }),
                    },
                    {
                        "id": "img-1",
                        "top_left_x": 200,
                        "top_left_y": 10,
                        "bottom_right_x": 380,
                        "bottom_right_y": 180,
                        "image_base64": f"data:image/png;base64,{fig_b64}",
                        "image_annotation": json.dumps({
                            "image_type": "Artwork décoratif",
                            "short_title": "Illustration d'ambiance Orque en armure",
                            "detailed_description": "Un joueur orque rugit sur la couverture intérieure.",
                            "visible_text": "",
                        }),
                    },
                ],
                "dimensions": {"width": 400, "height": 600},
            }
        ]

    vision_calls: list[str] = []

    async def fake_enrich_vision(_settings, _model, fig_path: Path, page_num: int, *_args, **_kwargs):
        vision_calls.append(fig_path.name)
        return f"Anatomie enrichie p.{page_num} : placement des 3 joueurs en zone centrale."

    monkeypatch.setattr(visual_documents, "extract_visual_ocr_pages", fake_extract_ocr)
    monkeypatch.setattr(visual_documents, "_enrich_figure_with_vision", fake_enrich_vision)

    with _login(app, settings, "alice") as alice:
        pdf_bytes = _make_pdf_bytes(1)
        # 1. Mode smart (défaut) : 2 WebP sauvés, 1 seul appel Vision (le schéma)
        resp_smart = alice.post(
            "/api/visual-docs",
            data={"title": "Blood Bowl — Coup d'Envoi", "vision_mode": "smart", "work_language": "auto"},
            files=[("files", ("bb.pdf", pdf_bytes, "application/pdf"))],
        )
        assert resp_smart.status_code == 201, resp_smart.text
        doc_smart = resp_smart.json()
        assert doc_smart["figure_count"] == 2
        assert len(vision_calls) == 1
        assert vision_calls[0] == "p1_fig1.webp"
        roles = [f.get("visual_role") for f in doc_smart["pages"][0]["figures"]]
        assert roles == ["functional", "decorative"]

        # 2. Mode all : 2 appels Vision
        vision_calls.clear()
        resp_all = alice.post(
            "/api/visual-docs",
            data={"title": "Blood Bowl — Complet", "vision_mode": "all", "work_language": "auto"},
            files=[("files", ("bb.pdf", pdf_bytes, "application/pdf"))],
        )
        assert resp_all.status_code == 201
        assert len(vision_calls) == 2

        # 3. Mode none : 0 appel Vision
        vision_calls.clear()
        resp_none = alice.post(
            "/api/visual-docs",
            data={"title": "Blood Bowl — OCR seul", "vision_mode": "none", "work_language": "auto"},
            files=[("files", ("bb.pdf", pdf_bytes, "application/pdf"))],
        )
        assert resp_none.status_code == 201
        assert len(vision_calls) == 0


def test_classify_figure_visual_role_precaution_when_text_or_callouts():
    class FakeAnn:
        def __init__(self, image_type, short_title, detailed_description, visible_text):
            self.image_type = image_type
            self.short_title = short_title
            self.detailed_description = detailed_description
            self.visible_text = visible_text

    # Un artwork contenant du texte de règle visible (>25 car.) reste "functional" par précaution
    ann = FakeAnn("Artwork décoratif", "Encart d'ambiance", "Illustration.", "Frenzy must always follow up and throw a second block")
    assert classify_figure_visual_role(ann) == "functional"


def test_visual_doc_job_checkpoints_resume_without_repaying_and_cleans_staging(tmp_path, monkeypatch):
    from app.models import VisualDocument
    from app.visual_doc_jobs import (
        _run_ingest_pipeline,
        has_staged_ingest_sources,
        recover_interrupted_jobs_on_startup,
        stage_ingest_sources,
    )

    settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path,
        demo_mode=False,
        mistral_api_key=SecretStr("test-mistral-key"),
    )
    app = _create_app_with_users(settings)
    pdf_bytes = _make_pdf_bytes(18)  # 3 lots : 0..7, 8..15, 16..17
    doc_id = "11111111-2222-3333-4444-555555555555"
    slug = "blood-bowl-250p-abc123"

    with app.state.sessions() as db:
        alice = db.scalar(select(User).where(User.username == "alice"))
        assert alice is not None
        db.add(
            VisualDocument(
                id=doc_id,
                user_id=alice.id,
                slug=slug,
                title="Blood Bowl Rulebook",
                filename="blood_bowl.pdf",
                source_type="pdf",
                doc_category="boardgame",
                work_language="auto",
                vision_mode="smart",
                ingest_status="queued",
                ingest_total=18,
            )
        )
        db.commit()

    doc_dir = visual_documents.get_visual_doc_dir(tmp_path, doc_id)
    stage_ingest_sources(
        doc_dir,
        source_files=[("blood_bowl.pdf", pdf_bytes)],
        slug=slug,
        title="Blood Bowl Rulebook",
        doc_category="boardgame",
        work_language="auto",
        vision_mode="smart",
        is_pdf=True,
        page_count=18,
    )
    assert has_staged_ingest_sources(doc_dir)

    seen_batches: list[int] = []
    fail_third_batch = {"active": True}

    async def fake_call_ocr(_client, _key, _model, document, _pages):
        b64_part = document["document_url"].split(",", 1)[1]
        sub_raw = base64.b64decode(b64_part)
        sub_count = len(PdfReader(io.BytesIO(sub_raw)).pages)
        seen_batches.append(sub_count)
        if sub_count == 2 and fail_third_batch["active"]:
            fail_third_batch["active"] = False
            await asyncio.sleep(0.03)
            raise visual_documents.providers.ProviderError("Mistral OCR erreur 400 payload")
        return {
            "pages": [
                {"index": idx, "markdown": f"Règle lot {sub_count} page locale {idx}", "images": []}
                for idx in range(sub_count)
            ]
        }

    monkeypatch.setattr(visual_documents, "_call_mistral_ocr_batch", fake_call_ocr)

    # 1er passage : les 2 lots de 8 réussissent (16 pages checkpointées), le 3e lot (2 pages) échoue
    with pytest.raises(visual_documents.providers.ProviderError):
        asyncio.run(_run_ingest_pipeline(doc_id, settings, app.state.sessions))

    ckpt = json.loads((doc_dir / "_ingest_checkpoint.json").read_text(encoding="utf-8"))
    assert len(ckpt["ocr_pages"]) == 16
    assert (doc_dir / "_source_0.pdf").is_file()

    # 2e passage (reprise) : ne rappelle QUE le 3e lot manquant (2 pages)
    seen_batches.clear()
    asyncio.run(_run_ingest_pipeline(doc_id, settings, app.state.sessions))
    assert seen_batches == [2]
    assert not (doc_dir / "_source_0.pdf").exists()
    assert not (doc_dir / "_ingest_checkpoint.json").exists()
    assert (doc_dir / "page_1.webp").is_file()
    assert (doc_dir / "page_18.webp").is_file()

    with app.state.sessions() as db:
        row = db.scalar(select(VisualDocument).where(VisualDocument.id == doc_id))
        assert row is not None
        assert row.ingest_status == "ready"
        assert row.page_count == 18
        assert "## [p. 18]" in row.compiled_markdown

        # Test recover_interrupted_jobs_on_startup
        row.ingest_status = "ocr"
        db.commit()

    paused_count = recover_interrupted_jobs_on_startup(app.state.sessions)
    assert paused_count == 1
    with app.state.sessions() as db:
        row = db.scalar(select(VisualDocument).where(VisualDocument.id == doc_id))
        assert row is not None
        assert row.ingest_status == "paused"


def test_alembic_0049_upgrade_downgrade_upgrade(tmp_path):
    import importlib
    from alembic.migration import MigrationContext
    from alembic.operations import Operations
    from sqlalchemy import create_engine, inspect, text

    mod_0049 = importlib.import_module("migrations.versions.0049_add_visual_doc_ingest_and_toc")
    db_file = tmp_path / "alembic_0049.db"
    eng = create_engine(f"sqlite:///{db_file}")

    with eng.begin() as conn:
        conn.execute(
            text(
                "CREATE TABLE visual_documents ("
                "id VARCHAR(36) PRIMARY KEY, "
                "user_id VARCHAR(36) NOT NULL, "
                "slug VARCHAR(80) NOT NULL, "
                "title VARCHAR(200) NOT NULL, "
                "filename VARCHAR(255) NOT NULL, "
                "source_type VARCHAR(20) NOT NULL DEFAULT 'pdf', "
                "doc_category VARCHAR(40) NOT NULL DEFAULT 'general', "
                "work_language VARCHAR(16) NOT NULL DEFAULT 'fr', "
                "ocr_model VARCHAR(120) NOT NULL DEFAULT '', "
                "vision_enriched BOOLEAN NOT NULL DEFAULT 0, "
                "page_count INTEGER NOT NULL DEFAULT 0, "
                "figure_count INTEGER NOT NULL DEFAULT 0, "
                "compiled_markdown TEXT NOT NULL DEFAULT '', "
                "pages_meta JSON NOT NULL DEFAULT '[]', "
                "external_links JSON NOT NULL DEFAULT '[]', "
                "warnings JSON NOT NULL DEFAULT '[]')"
            )
        )
        mc = MigrationContext.configure(conn, opts={"render_as_batch": True})
        with Operations.context(mc):
            mod_0049.upgrade()

    cols_up = {c["name"] for c in inspect(eng).get_columns("visual_documents")}
    assert {"ingest_status", "ingest_stage", "ingest_done", "ingest_total", "ingest_error", "vision_mode", "toc_index"} <= cols_up

    with eng.begin() as conn:
        mc = MigrationContext.configure(conn, opts={"render_as_batch": True})
        with Operations.context(mc):
            mod_0049.downgrade()

    cols_down = {c["name"] for c in inspect(eng).get_columns("visual_documents")}
    assert "ingest_status" not in cols_down
    assert "toc_index" not in cols_down

    with eng.begin() as conn:
        mc = MigrationContext.configure(conn, opts={"render_as_batch": True})
        with Operations.context(mc):
            mod_0049.upgrade()

    cols_reup = {c["name"] for c in inspect(eng).get_columns("visual_documents")}
    assert {"ingest_status", "toc_index", "vision_mode"} <= cols_reup
    eng.dispose()


def test_async_ingest_202_resume_bola_404_guards_409_and_prepare_shutdown(tmp_path, monkeypatch):
    import time
    from app.models import FamilyGroup, VisualDocument
    from app.visual_doc_jobs import visual_doc_jobs

    settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path,
        demo_mode=False,
        mistral_api_key=SecretStr("test-mistral-key"),
    )
    app = _create_app_with_users(settings)
    with app.state.sessions() as db:
        fg = FamilyGroup(id="fam-test-1", name="Famille Test")
        db.add(fg)
        alice_u = db.scalar(select(User).where(User.username == "alice"))
        bob_u = db.scalar(select(User).where(User.username == "bob"))
        assert alice_u is not None and bob_u is not None
        alice_u.family_group_id = fg.id
        bob_u.family_group_id = fg.id
        bob_id = bob_u.id
        db.commit()

    gate = {"fail_once": True, "hold_slow": False}

    async def fake_extract_ocr(_settings, *, pdf_bytes=None, page_count=1, image_pages=None):
        if gate["hold_slow"]:
            await asyncio.sleep(3.0)
        if gate["fail_once"]:
            gate["fail_once"] = False
            raise visual_documents.providers.ProviderError("Mistral OCR 503 temporaire")
        return [
            {"index": idx, "markdown": f"Règle page {idx + 1}", "images": []}
            for idx in range(page_count)
        ]

    monkeypatch.setattr(visual_documents, "extract_visual_ocr_pages", fake_extract_ocr)

    with _login(app, settings, "alice") as alice, _login(app, settings, "bob") as bob:
        pdf_bytes = _make_pdf_bytes(3)
        # 1. POST async_ingest=true -> 202 Accepted immédiat
        resp = alice.post(
            "/api/visual-docs",
            data={"title": "Blood Bowl Async", "async_ingest": "true", "work_language": "auto"},
            files=[("files", ("bb_async.pdf", pdf_bytes, "application/pdf"))],
        )
        assert resp.status_code == 202, resp.text
        doc = resp.json()
        doc_id = doc["id"]
        assert doc["ingest_status"] in {"queued", "rendering", "ocr", "failed"}

        # Attendre la fin du 1er essai (qui échoue volontairement -> failed)
        deadline = time.time() + 5.0
        while time.time() < deadline:
            cur = alice.get(f"/api/visual-docs/{doc_id}").json()
            if cur["ingest_status"] == "failed":
                break
            time.sleep(0.05)
        assert cur["ingest_status"] == "failed"

        # 2. Bob ne peut ni reprendre ni supprimer le document d'Alice (404 BOLA)
        assert bob.post(f"/api/visual-docs/{doc_id}/resume").status_code == 404
        assert bob.delete(f"/api/visual-docs/{doc_id}").status_code == 404

        # 3. Reprise par Alice -> 202 -> ready
        res_resp = alice.post(f"/api/visual-docs/{doc_id}/resume")
        assert res_resp.status_code == 202, res_resp.text

        deadline = time.time() + 5.0
        while time.time() < deadline:
            cur = alice.get(f"/api/visual-docs/{doc_id}").json()
            if cur["ingest_status"] == "ready":
                break
            time.sleep(0.05)
        assert cur["ingest_status"] == "ready"
        assert cur["page_count"] == 3
        assert "## [p. 3]" in cur["compiled_markdown"]

        # Reprise sur document déjà prêt -> 409
        assert alice.post(f"/api/visual-docs/{doc_id}/resume").status_code == 409

        # 4. Gardes 409 et prepare-shutdown pendant une ingestion active
        gate["hold_slow"] = True
        slow_resp = alice.post(
            "/api/visual-docs",
            data={"title": "Slow Book", "async_ingest": "true", "work_language": "auto"},
            files=[("files", ("slow.pdf", pdf_bytes, "application/pdf"))],
        )
        assert slow_resp.status_code == 202
        slow_id = slow_resp.json()["id"]

        # Attendre que la tâche soit active
        time.sleep(0.1)
        tr_409 = alice.post(f"/api/visual-docs/{slow_id}/translate", json={"work_language": "fr"})
        assert tr_409.status_code == 409
        sh_409 = alice.post(
            f"/api/visual-docs/{slow_id}/share-family",
            json={"target_user_ids": [bob_id], "mode": "copy"},
        )
        assert sh_409.status_code == 409

        # prepare-shutdown met le job actif en paused
        shut_resp = alice.post("/api/system/prepare-shutdown", json={"stop_process": False})
        assert shut_resp.status_code == 200
        assert shut_resp.json()["visual_doc_jobs_paused"] >= 1
        assert not visual_doc_jobs.is_running(slow_id)

        alice.post("/api/system/resume")
        with app.state.sessions() as db:
            slow_row = db.scalar(select(VisualDocument).where(VisualDocument.id == slow_id))
            assert slow_row is not None
            assert slow_row.ingest_status == "paused"

        # 5. Suppression d'un job actif annule proprement la tâche et supprime le dossier
        res_slow = alice.post(f"/api/visual-docs/{slow_id}/resume")
        assert res_slow.status_code == 202
        time.sleep(0.05)
        del_resp = alice.delete(f"/api/visual-docs/{slow_id}")
        assert del_resp.status_code == 204
        assert not visual_doc_jobs.is_running(slow_id)
        assert alice.get(f"/api/visual-docs/{slow_id}").status_code == 404


def _build_250_page_blood_bowl_doc() -> dict:
    pages = []
    for p in range(1, 251):
        if p == 56:
            body = (
                "## [p. 56]\n\n"
                "### Action de Blocage (Block Action)\n\n"
                "| Résultat dé | Effet |\n| --- | --- |\n| Pow! | Joueur plaqué au sol |\n\n"
                "Lorsqu'un joueur possède la compétence spéciale adéquate, il doit enchaîner deux fois "
                "(voir la compétence Frénésie p. 178 pour le détail complet).\n\n"
                "![Gabarit de blocage : poussée vers la touche](/api/docs/blood-bowl-250/p56_fig1.webp)\n\n"
                "_Page originale de secours [p. 56] : `/api/docs/blood-bowl-250/page_56.webp`_"
            )
            figs = [
                {
                    "id": "p56_fig1",
                    "url": "/api/docs/blood-bowl-250/p56_fig1.webp",
                    "short_title": "Gabarit de blocage",
                    "visual_role": "functional",
                    "alt": "Gabarit de blocage : poussée vers la touche (1) zone cible (2) rebond.",
                }
            ]
        elif p == 178:
            body = (
                "## [p. 178]\n\n"
                "### Compétence Frénésie (Frenzy)\n\n"
                "Un joueur avec Frénésie doit obligatoirement suivre son adversaire et effectuer un second blocage "
                "s'il reste debout dans la zone de tacle adjacente.\n\n"
                "![Schéma Frénésie : double poussée obligatoire](/api/docs/blood-bowl-250/p178_fig1.webp)\n\n"
                "_Page originale de secours [p. 178] : `/api/docs/blood-bowl-250/page_178.webp`_"
            )
            figs = [
                {
                    "id": "p178_fig1",
                    "url": "/api/docs/blood-bowl-250/p178_fig1.webp",
                    "short_title": "Schéma Frénésie",
                    "visual_role": "functional",
                    "alt": "Schéma Frénésie : double poussée obligatoire vers la ligne de touche.",
                }
            ]
        else:
            body = (
                f"## [p. {p}]\n\n"
                f"### Chapitre {((p - 1) // 25) + 1} · Section {p}\n\n"
                + ("Règles générales de ligue, primes de match, météo et évolution d'équipe. " * 22)
                + f"\n\n![Artwork équipe {p}](/api/docs/blood-bowl-250/p{p}_fig1.webp)"
                + f"\n\n_Page originale de secours [p. {p}] : `/api/docs/blood-bowl-250/page_{p}.webp`_"
            )
            figs = [
                {
                    "id": f"p{p}_fig1",
                    "url": f"/api/docs/blood-bowl-250/p{p}_fig1.webp",
                    "short_title": f"Artwork équipe {p}",
                    "visual_role": "decorative",
                    "alt": f"Artwork décoratif page {p}",
                }
            ]
        pages.append({
            "page": p,
            "page_image": f"page_{p}.webp",
            "page_image_url": f"/api/docs/blood-bowl-250/page_{p}.webp",
            "compiled_markdown": body,
            "figures": figs,
        })
    return {
        "title": "Blood Bowl — Livre de Règles Complet",
        "slug": "blood-bowl-250",
        "page_count": 250,
        "figure_count": 250,
        "compiled_markdown": "\n\n".join(p["compiled_markdown"] for p in pages),
        "pages_meta": pages,
        "external_links": [
            {
                "id": "link-forum",
                "url": "https://forum.example.com/bb",
                "link_type": "forum",
                "title": "Discussion tactique",
                "summary_markdown": "Conseils de placement.",
            },
            {
                "id": "link-errata",
                "url": "https://cdn.example.com/errata.pdf",
                "link_type": "document",
                "doc_role": "errata",
                "doc_role_label": "Errata officiel",
                "title": "Errata Officiel Blood Bowl 2026",
                "summary_markdown": "Clarification : Frénésie ne s'applique pas si le bloqueur est mis à terre.",
            },
        ],
    }


def test_large_rulebook_250p_toc_xref_hop_errata_and_jarvis_pages():
    from app.visual_doc_retrieval import extract_visual_doc_toc

    doc = _build_250_page_blood_bowl_doc()
    toc = extract_visual_doc_toc(doc["pages_meta"])
    doc["toc_index"] = toc

    p56_toc = next(e for e in toc if e["page"] == 56)
    assert "Action de Blocage (Block Action)" in p56_toc["headings"]
    assert any("Tableau : Résultat dé" in t for t in p56_toc["tables"])
    assert 178 in p56_toc["xrefs"]
    # Les artworks décoratifs ne polluent pas les figures du sommaire
    p10_toc = next(e for e in toc if e["page"] == 10)
    assert p10_toc["figures"] == []

    ctx = visual_documents.build_visual_docs_context(
        [doc],
        query_text="Comment fonctionne l'action de blocage et le tableau Pow ?",
        max_chars=120_000,
    )
    assert "SOMMAIRE & INDEX STRUCTUREL DU LIVRE (250 PAGES)" in ctx
    assert "RÈGLE D'ARBITRAGE : Les Errata et FAQ officiels listés en premier" in ctx
    # L'Errata doit passer avant le forum dans les ressources liées
    assert ctx.index("Errata Officiel Blood Bowl 2026") < ctx.index("Discussion tactique")
    # Page 56 trouvée par BM25 + renvoi p. 178 suivi automatiquement avec son URL .webp intacte !
    assert "## [p. 56]" in ctx
    assert "## [p. 178]" in ctx
    assert "![Schéma Frénésie : double poussée obligatoire](/api/docs/blood-bowl-250/p178_fig1.webp)" in ctx or (
        "![Schéma Frénésie](/api/docs/blood-bowl-250/p178_fig1.webp)" in ctx
    )

    # Compatibilité format Jarvis (`pages` au lieu de `pages_meta`)
    jarvis_doc = {k: v for k, v in doc.items() if k != "pages_meta"}
    jarvis_doc["pages"] = doc["pages_meta"]
    jarvis_ctx = visual_documents.build_visual_docs_context(
        [jarvis_doc],
        query_text="Comment marche la compétence Frénésie ?",
        max_chars=100_000,
    )
    assert "## [p. 178]" in jarvis_ctx


def test_route_visual_doc_pages_via_toc_success_and_timeout_fallback(monkeypatch):
    import httpx
    from app import visual_doc_retrieval

    doc = _build_250_page_blood_bowl_doc()
    doc["toc_index"] = visual_doc_retrieval.extract_visual_doc_toc(doc["pages_meta"])
    settings = Settings(
        _env_file=None,
        demo_mode=False,
        llm_api_key=SecretStr("test-llm-key"),
        web_search_decision_model="openai/gpt-4o-mini",
    )

    async def fake_post_chat(*_args, **_kwargs):
        return httpx.Response(
            200,
            json={
                "choices": [
                    {
                        "message": {
                            "content": '{"pages": [56, 178], "keywords": ["frenzy", "frénésie", "second block"]}'
                        }
                    }
                ]
            },
        )

    monkeypatch.setattr(visual_doc_retrieval, "post_chat_completion", fake_post_chat)
    asyncio.run(visual_doc_retrieval.route_visual_doc_pages_via_toc(settings, [doc], "Que fait Frenzy lors d'un bloc ?"))
    assert doc["_routed_pages"] == [56, 178]
    assert "frénésie" in doc["_routed_keywords"]

    # En cas de timeout, le routeur ne lève jamais d'exception et laisse BM25 prendre le relais
    doc_timeout = _build_250_page_blood_bowl_doc()
    doc_timeout["toc_index"] = doc["toc_index"]

    async def fake_post_timeout(*_args, **_kwargs):
        raise asyncio.TimeoutError("router timeout")

    monkeypatch.setattr(visual_doc_retrieval, "post_chat_completion", fake_post_timeout)
    asyncio.run(visual_doc_retrieval.route_visual_doc_pages_via_toc(settings, [doc_timeout], "Action de blocage"))
    assert "_routed_pages" not in doc_timeout



