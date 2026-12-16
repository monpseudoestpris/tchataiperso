"""Tests d'intégration hors-ligne des tranches T2a, T2b et T2c (Ingestion, Catalogue/Workspace, Notes, Audio & Course Builder)."""

from __future__ import annotations

from collections.abc import Iterator
from dataclasses import dataclass
import hashlib
import io
from pathlib import Path
import time
import zipfile

from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest

from app.auth import hash_password
from app.config import Settings
from app.flashback.ai.contracts import (
    ExtractedFigure,
    OcrDocumentResult,
    OcrPageResult,
    TranscriptionResult,
    TranscriptSegment,
)
from app.flashback.config_adapter import FlashbackSettingsAdapter
from app.flashback.db_compat import FlashbackDbAdapter
from app.flashback.ingestion.doc_extractor import extract_word_document_sections
from app.flashback.ingestion.extractors import DocumentExtractionError, extract_docx_sections
from app.flashback.ingestion.pipeline import SourceIngestionPipeline
from app.flashback.ingestion.ssrf_guard import SsrfBlockedError, is_public_ip_address
from app.flashback.ingestion.youtube_transcript import parse_youtube_captions
from app.flashback.job_handlers import register_default_flashback_job_handlers
from app.flashback.legacy_clair_migrator import reset_migrator_cache_for_tests
from app.flashback.models import CourseMode
from app.flashback.routers.audio_router import router as fb_audio_router
from app.flashback.routers.course_builder_router import router as fb_course_builder_router
from app.flashback.routers.ingestion_router import router as fb_ingestion_router
from app.flashback.routers.notes_router import router as fb_notes_router
from app.flashback.routers.profile_router import router as fb_profile_router
from app.flashback.routers.workspace_router import router as fb_workspace_router
from app.flashback.vault import BINARY_SANDBOX_CSP
from app.flashback.worker_loop import FlashbackWorkerRuntime
from app.main import create_app
from app.models import Base, User

_MINIMAL_PNG = (
    b"\x89PNG\r\n\x1a\n"
    b"\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x02\x00\x00\x00\x90wS\xde"
    b"\x00\x00\x00\x0cIDATx\x9cc\xf8\xcf\xc0\x00\x00\x03\x01\x01\x00\xc9\xfe\x92\xef"
    b"\x00\x00\x00\x00IEND\xaeB`\x82"
)


@dataclass(frozen=True)
class _FlashbackTestHarness:
    app: FastAPI
    settings: Settings
    fb_settings: FlashbackSettingsAdapter
    db_adapter: FlashbackDbAdapter
    runtime: FlashbackWorkerRuntime
    origin: str
    user_a_id: str
    user_b_id: str

    def authenticated_client(self, username: str, password: str) -> TestClient:
        client = TestClient(
            self.app,
            base_url=self.origin,
            headers={"Origin": self.origin},
        )
        res = client.post(
            "/api/auth/login",
            json={"username": username, "password": password},
        )
        assert res.status_code == 200, res.text
        return client


def _mount_t2_flashback_routers(app: FastAPI) -> None:
    if getattr(app.state, "flashback_routers_mounted", False):
        return
    app.include_router(fb_profile_router)
    app.include_router(fb_workspace_router)
    app.include_router(fb_notes_router)
    app.include_router(fb_ingestion_router)
    app.include_router(fb_audio_router)
    app.include_router(fb_course_builder_router)


@pytest.fixture
def fb_harness(tmp_path: Path) -> Iterator[_FlashbackTestHarness]:
    reset_migrator_cache_for_tests()
    register_default_flashback_job_handlers()

    settings = Settings(
        _env_file=None,
        database_url=f"sqlite:///{tmp_path}/t2_flashback.db",
        app_data_dir=str(tmp_path / "appdata"),
        demo_mode=True,
    )
    app = create_app(settings)
    _mount_t2_flashback_routers(app)
    Base.metadata.create_all(app.state.engine)

    with app.state.sessions() as db:
        user_a = User(
            username="alice_fb",
            password_hash=hash_password("alice-strong-pass-1"),
            is_admin=False,
        )
        user_b = User(
            username="bob_fb",
            password_hash=hash_password("bob-strong-pass-2"),
            is_admin=False,
        )
        db.add_all([user_a, user_b])
        db.commit()
        user_a_id, user_b_id = user_a.id, user_b.id

    fb_settings = FlashbackSettingsAdapter(settings)
    db_adapter = FlashbackDbAdapter(app.state.engine, app.state.sessions)
    runtime = FlashbackWorkerRuntime(db_adapter, fb_settings)

    try:
        yield _FlashbackTestHarness(
            app=app,
            settings=settings,
            fb_settings=fb_settings,
            db_adapter=db_adapter,
            runtime=runtime,
            origin=settings.origins[0],
            user_a_id=user_a_id,
            user_b_id=user_b_id,
        )
    finally:
        app.state.engine.dispose()


def test_1_auth_me_and_student_profile_crud(fb_harness: _FlashbackTestHarness) -> None:
    client_a = fb_harness.authenticated_client("alice_fb", "alice-strong-pass-1")

    me_res = client_a.get("/api/flashback/auth/me")
    assert me_res.status_code == 200, me_res.text
    me_body = me_res.json()
    assert me_body["id"] == fb_harness.user_a_id
    assert me_body["username"] == "alice_fb"
    assert me_body["email"] == "alice_fb@clair.local"
    assert me_body["is_admin"] is False
    assert me_body["profile"]["user_id"] == fb_harness.user_a_id
    assert me_body["profile"]["native_language"] == "fr"

    # Vérifie qu'aucune route login/register séparée n'existe sous /api/flashback/auth/*
    assert client_a.post("/api/flashback/auth/login", json={}).status_code in {404, 405}
    assert client_a.post("/api/flashback/auth/register", json={}).status_code in {404, 405}

    put_res = client_a.put(
        "/api/flashback/profile",
        json={
            "display_name": "Alice <script>Prépas</script>",
            "native_language": "fr",
            "hobbies": ["Échecs", "escalade", "échecs"],
            "interests": ["Physique quantique", "Algèbre"],
            "tastes": "Analogies visuelles concrètes",
        },
    )
    assert put_res.status_code == 200, put_res.text
    updated = put_res.json()
    assert "<" not in updated["display_name"] and ">" not in updated["display_name"]
    assert updated["hobbies"] == ["Échecs", "escalade"]
    assert updated["interests"] == ["Physique quantique", "Algèbre"]
    assert updated["tastes"] == "Analogies visuelles concrètes"

    get_prof = client_a.get("/api/flashback/profile")
    assert get_prof.status_code == 200
    assert get_prof.json()["hobbies"] == ["Échecs", "escalade"]


def test_2_sync_batch_bootstrap_anti_cycle_and_bola_isolation(
    fb_harness: _FlashbackTestHarness,
) -> None:
    client_a = fb_harness.authenticated_client("alice_fb", "alice-strong-pass-1")
    client_b = fb_harness.authenticated_client("bob_fb", "bob-strong-pass-2")

    subj_id = "11111111-1111-4111-8111-111111111111"
    theme_1_id = "22222222-2222-4222-8222-222222222222"
    theme_2_id = "33333333-3333-4333-8333-333333333333"
    course_id = "44444444-4444-4444-8444-444444444444"

    sync_payload = {
        "operations": [
            {
                "client_op_id": "op-subj-001",
                "entity_type": "subject",
                "operation_kind": "upsert",
                "entity_id": subj_id,
                "payload": {
                    "name": "Mathématiques",
                    "color_token": "cobalt",
                    "icon_name": "sigma",
                    "is_locked_by_user": True,
                },
            },
            {
                "client_op_id": "op-theme-001",
                "entity_type": "theme",
                "operation_kind": "upsert",
                "entity_id": theme_1_id,
                "payload": {
                    "subject_id": subj_id,
                    "parent_theme_id": None,
                    "title": "Algèbre linéaire",
                    "course_mode": "standard",
                    "native_language": "fr",
                    "is_locked_by_user": True,
                },
            },
            {
                "client_op_id": "op-theme-002",
                "entity_type": "theme",
                "operation_kind": "upsert",
                "entity_id": theme_2_id,
                "payload": {
                    "subject_id": subj_id,
                    "parent_theme_id": theme_1_id,
                    "title": "Espaces vectoriels",
                    "course_mode": "standard",
                    "native_language": "fr",
                    "is_locked_by_user": False,
                },
            },
            {
                "client_op_id": "op-course-001",
                "entity_type": "course",
                "operation_kind": "upsert",
                "entity_id": course_id,
                "payload": {
                    "theme_id": theme_1_id,
                    "title": "Applications linéaires et noyau",
                    "course_mode": "standard",
                    "native_language": "fr",
                    "ocr_markdown": "# Applications linéaires\n\nSoit $f: E \\to F$ linéaire.",
                    "styled_html": "<article><h1>Applications</h1><script>alert(1)</script></article>",
                },
            },
        ]
    }
    sync_res = client_a.post("/api/flashback/sync/batch", json=sync_payload)
    assert sync_res.status_code == 200, sync_res.text
    assert sync_res.json()["applied_count"] == 4

    # Rejeu idempotent de la même opération client_op_id
    replay_res = client_a.post(
        "/api/flashback/sync/batch",
        json={"operations": [sync_payload["operations"][0]]},
    )
    assert replay_res.status_code == 200
    assert replay_res.json()["results"][0]["already_applied"] is True

    # Bootstrap pour user_a
    boot_a = client_a.get("/api/flashback/workspace/bootstrap")
    assert boot_a.status_code == 200
    boot_body = boot_a.json()
    assert len(boot_body["subjects"]) == 1
    assert len(boot_body["themes"]) == 2
    assert len(boot_body["courses"]) == 1
    assert boot_body["courses"][0]["id"] == course_id

    # Garde anti-cycle sur parent_theme_id : theme_1 -> parent = theme_2 (alors que theme_2 -> parent = theme_1) -> 422
    cycle_res = client_a.post(
        "/api/flashback/sync/batch",
        json={
            "operations": [
                {
                    "client_op_id": "op-theme-cycle",
                    "entity_type": "theme",
                    "operation_kind": "upsert",
                    "entity_id": theme_1_id,
                    "payload": {
                        "subject_id": subj_id,
                        "parent_theme_id": theme_2_id,
                        "title": "Algèbre linéaire",
                        "course_mode": "standard",
                        "native_language": "fr",
                    },
                }
            ]
        },
    )
    assert cycle_res.status_code == 422, cycle_res.text

    # Auto-parent direct -> 422
    self_parent_res = client_a.post(
        "/api/flashback/sync/batch",
        json={
            "operations": [
                {
                    "client_op_id": "op-theme-self-cycle",
                    "entity_type": "theme",
                    "operation_kind": "upsert",
                    "entity_id": theme_1_id,
                    "payload": {
                        "subject_id": subj_id,
                        "parent_theme_id": theme_1_id,
                        "title": "Algèbre linéaire",
                        "course_mode": "standard",
                        "native_language": "fr",
                    },
                }
            ]
        },
    )
    assert self_parent_res.status_code == 422

    # Isolation BOLA stricte user_a vs user_b : 404 sur lecture, édition, notes, export et sync
    boot_b = client_b.get("/api/flashback/workspace/bootstrap")
    assert boot_b.status_code == 200
    assert boot_b.json()["courses"] == []
    assert boot_b.json()["subjects"] == []

    assert client_b.get(f"/api/flashback/courses/{course_id}").status_code == 404
    assert (
        client_b.patch(
            f"/api/flashback/courses/{course_id}/title", json={"title": "Piratage"}
        ).status_code
        == 404
    )
    assert (
        client_b.post(
            f"/api/flashback/courses/{course_id}/ai-suggestions",
            json={"draft_markdown": "test"},
        ).status_code
        == 404
    )
    assert client_b.get(f"/api/flashback/courses/{course_id}/export-html").status_code == 404

    bola_sync = client_b.post(
        "/api/flashback/sync/batch",
        json={
            "operations": [
                {
                    "client_op_id": "op-bola-steal",
                    "entity_type": "course",
                    "operation_kind": "soft_delete",
                    "entity_id": course_id,
                    "payload": {},
                }
            ]
        },
    )
    assert bola_sync.status_code == 404

    # Assistance prise de notes et preview HTML pour le propriétaire légitime user_a
    sug_res = client_a.post(
        f"/api/flashback/courses/{course_id}/ai-suggestions",
        json={"draft_markdown": "Mes premières notes sur le noyau."},
    )
    assert sug_res.status_code == 200
    assert len(sug_res.json()["suggestions"]) >= 1

    prev_res = client_a.post(
        f"/api/flashback/courses/{course_id}/preview-styled-html",
        json={"draft_markdown": "## Théorème du rang\n\n<script>evil()</script>$\\dim E = \\dim \\ker f + \\text{rg}(f)$"},
    )
    assert prev_res.status_code == 200
    assert "<script" not in prev_res.json()["styled_html"].lower()
    assert "Théorème du rang" in prev_res.json()["styled_html"]


def test_3_vault_upload_worker_triple_view_and_magic_bytes_csp(
    fb_harness: _FlashbackTestHarness,
) -> None:
    client_a = fb_harness.authenticated_client("alice_fb", "alice-strong-pass-1")
    client_b = fb_harness.authenticated_client("bob_fb", "bob-strong-pass-2")

    valid_pdf = b"%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n"
    expected_sha = hashlib.sha256(valid_pdf).hexdigest()

    up_res = client_a.post(
        "/api/flashback/vault/upload",
        files={"file": ("thermodynamique_chap1.pdf", valid_pdf, "application/pdf")},
        data={
            "source_kind": "pdf",
            "course_mode": "standard",
            "native_language": "fr",
            "expected_sha256": expected_sha,
        },
    )
    assert up_res.status_code == 201, up_res.text
    up_body = up_res.json()
    source_id = str(up_body["source_id"])
    assert up_body["sha256"] == expected_sha
    assert up_body["ingestion_status"] == "queued"

    # Exécution déterministe du job via FlashbackWorkerRuntime.process_next_available_job()
    assert fb_harness.runtime.process_next_available_job() is True

    status_res = client_a.get(f"/api/flashback/ingestion/sources/{source_id}/status")
    assert status_res.status_code == 200, status_res.text
    st_body = status_res.json()
    assert st_body["ingestion_status"] == "completed"
    course_id = st_body["course_id"]
    assert isinstance(course_id, str) and len(course_id) > 8
    assert st_body["job"]["status"] == "completed"

    # Inbox jobs
    jobs_res = client_a.get("/api/flashback/ingestion/jobs")
    assert jobs_res.status_code == 200
    assert any(j["source_id"] == source_id and j["course_id"] == course_id for j in jobs_res.json()["jobs"])

    # Triple Vue du cours généré
    course_res = client_a.get(f"/api/flashback/courses/{course_id}")
    assert course_res.status_code == 200, course_res.text
    c_body = course_res.json()
    tv = c_body["triple_view"]
    assert tv["original_source_id"] == source_id
    assert tv["original_raw_url"] == f"/api/flashback/vault/sources/{source_id}/raw"
    assert len(tv["ocr_markdown"]) > 10
    assert "prestige-course" in tv["styled_html"]
    assert len(c_body["theme_ids"]) >= 2
    assert c_body["documents"][0]["raw_url"] == f"/api/flashback/vault/sources/{source_id}/raw"

    # Lecture raw du vrai PDF : magic-bytes %PDF- -> inline + nosniff + CSP sandbox
    raw_pdf_res = client_a.get(f"/api/flashback/vault/sources/{source_id}/raw")
    assert raw_pdf_res.status_code == 200
    assert raw_pdf_res.content == valid_pdf
    assert raw_pdf_res.headers["x-content-type-options"] == "nosniff"
    assert raw_pdf_res.headers["content-disposition"].startswith("inline;")
    assert raw_pdf_res.headers["content-security-policy"] == BINARY_SANDBOX_CSP
    assert raw_pdf_res.headers["content-type"].startswith("application/pdf")

    # BOLA user_b sur le fichier brut de user_a -> 404
    assert client_b.get(f"/api/flashback/vault/sources/{source_id}/raw").status_code == 404

    # Upload d'un payload HTML/XSS déguisé en .pdf (magic-bytes non sûrs) -> forcé en attachment + octet-stream + CSP sandbox
    disguised_html = b"<!DOCTYPE html><html><body><script>alert(document.cookie)</script></body></html>"
    evil_up = client_a.post(
        "/api/flashback/vault/upload",
        files={"file": ("piege_xss.pdf", disguised_html, "application/pdf")},
        data={"source_kind": "pdf", "course_mode": "standard", "native_language": "fr"},
    )
    assert evil_up.status_code == 201
    evil_sid = evil_up.json()["source_id"]

    evil_raw = client_a.get(f"/api/flashback/vault/sources/{evil_sid}/raw")
    assert evil_raw.status_code == 200
    assert evil_raw.headers["x-content-type-options"] == "nosniff"
    assert evil_raw.headers["content-disposition"].startswith("attachment;")
    assert evil_raw.headers["content-security-policy"] == BINARY_SANDBOX_CSP
    assert evil_raw.headers["content-type"].startswith("application/octet-stream")


def test_4_ssrf_url_blocking_and_figure_isolation(fb_harness: _FlashbackTestHarness) -> None:
    client_a = fb_harness.authenticated_client("alice_fb", "alice-strong-pass-1")
    client_b = fb_harness.authenticated_client("bob_fb", "bob-strong-pass-2")

    blocked_urls = [
        "http://127.0.0.1/admin",
        "http://169.254.169.254/latest/meta-data/",
        "http://localhost/internal",
        "http://10.0.0.5/secret",
        "http://192.168.1.10/router",
        "http://[::1]/loopback",
        "http://[::ffff:127.0.0.1]/mapped",
        "https://example.com:8443/non-standard-port",
        "file:///etc/passwd",
    ]
    for bad_url in blocked_urls:
        resp = client_a.post(
            "/api/flashback/ingestion/url",
            json={"url": bad_url, "source_kind": "web_url"},
        )
        assert resp.status_code in {400, 422}, f"URL non bloquée ({resp.status_code}): {bad_url}"

    # Vérifie aussi le blocage DNS rebinding (nom de domaine résolvant vers IP privée/metadata)
    fb_harness.app.state.fb_dns_resolver = lambda _host: ["169.254.169.254"]
    try:
        rebind_res = client_a.post(
            "/api/flashback/ingestion/url",
            json={"url": "https://rebind.attacker.example/cours", "source_kind": "web_url"},
        )
        assert rebind_res.status_code == 400
    finally:
        fb_harness.app.state.fb_dns_resolver = None

    assert is_public_ip_address("127.0.0.1") is False
    assert is_public_ip_address("169.254.169.254") is False
    assert is_public_ip_address("100.64.0.1") is False
    assert is_public_ip_address("93.184.216.34") is True

    # Test extraction d'une figure OCR -> URL /api/flashback/ingestion/figures/{anchor_id} + isolation BOLA
    class _FigureMockOcr:
        def extract_document_ocr(
            self,
            *,
            file_bytes: bytes,
            mime_type: str,
            filename: str = "document.pdf",
        ) -> OcrDocumentResult:
            assert file_bytes and mime_type and filename
            return OcrDocumentResult(
                pages=(
                    OcrPageResult(
                        page_number=1,
                        markdown="# Vecteurs du plan\n\n![fig-1](fig-1)\n\nRelation de Chasles : $\\vec{AB} + \\vec{BC} = \\vec{AC}$.",
                        figures=(
                            ExtractedFigure(
                                figure_id="fig-1",
                                mime_type="image/png",
                                image_bytes=_MINIMAL_PNG,
                                page_number=1,
                            ),
                        ),
                    ),
                ),
                provider_model="mock-ocr",
            )

        def transcribe_audio(
            self,
            *,
            audio_bytes: bytes,
            mime_type: str = "audio/webm",
            filename: str = "chunk.webm",
            course_mode: CourseMode = CourseMode.STANDARD,
            native_language: str = "fr",
            target_language: str | None = None,
        ) -> TranscriptionResult:
            assert audio_bytes and mime_type and filename and course_mode and native_language
            _ = target_language
            return TranscriptionResult(
                full_text="ok",
                segments=(TranscriptSegment(0.0, 5.0, "ok"),),
                provider_model="mock-stt",
            )

    fig_up = client_a.post(
        "/api/flashback/vault/upload",
        files={"file": ("vecteurs_schema.pdf", b"%PDF-1.7\n%fig\n", "application/pdf")},
        data={"source_kind": "pdf", "course_mode": "standard", "native_language": "fr"},
    )
    assert fig_up.status_code == 201
    fig_sid = fig_up.json()["source_id"]

    custom_pipeline = SourceIngestionPipeline(
        settings=fb_harness.fb_settings,
        db_manager=fb_harness.db_adapter,
        mistral=_FigureMockOcr(),
    )
    fig_course_id = custom_pipeline.run_for_source(
        source_id=fig_sid,
        user_id=fb_harness.user_a_id,
    )

    fig_course = client_a.get(f"/api/flashback/courses/{fig_course_id}").json()
    ocr_md = fig_course["triple_view"]["ocr_markdown"]
    assert "/api/flashback/ingestion/figures/" in ocr_md

    fig_url = next(
        line.split("(", 1)[1].split(")", 1)[0]
        for line in ocr_md.splitlines()
        if "/api/flashback/ingestion/figures/" in line
    )
    fig_resp = client_a.get(fig_url)
    assert fig_resp.status_code == 200
    assert fig_resp.headers["x-content-type-options"] == "nosniff"
    assert fig_resp.headers["content-type"].startswith("image/png")
    assert client_b.get(fig_url).status_code == 404


def test_5_course_builder_flow_and_html_export(fb_harness: _FlashbackTestHarness) -> None:
    client_a = fb_harness.authenticated_client("alice_fb", "alice-strong-pass-1")
    client_b = fb_harness.authenticated_client("bob_fb", "bob-strong-pass-2")

    create_res = client_a.post(
        "/api/flashback/course-builder/sessions",
        json={
            "mode": "new_course",
            "subject_name": "Physique & Ingénierie",
            "theme_title": "Électromagnétisme",
            "topic": "Équations de Maxwell dans le vide",
            "expertise_level": "superieur",
            "expertise_detail": "Prépa MP / L2 Physique",
            "format_depth": "essentiel",
            "course_mode": "standard",
            "native_language": "fr",
            "custom_instruction": "Inclure l'équation d'onde électromagnétique.",
            "generate_illustrations": False,
        },
    )
    assert create_res.status_code == 201, create_res.text
    session_obj = create_res.json()["session"]
    session_id = str(session_obj["id"])
    assert session_obj["status"] == "outline_draft"
    assert len(session_obj["outline"]["parts"]) >= 3

    # Validation du plan -> création du FbCourse associé
    val_res = client_a.post(f"/api/flashback/course-builder/sessions/{session_id}/validate")
    assert val_res.status_code == 200, val_res.text
    validated_sess = val_res.json()["session"]
    assert validated_sess["status"] == "generating"
    course_id = str(validated_sess["course_id"])
    assert len(course_id) > 8

    # Génération de la première partie en mode démo hors-ligne
    gen_res = client_a.post(
        f"/api/flashback/course-builder/sessions/{session_id}/parts/0/generate",
        json={"regeneration_instruction": "Détailler le théorème de Gauss."},
    )
    assert gen_res.status_code == 200, gen_res.text
    gen_body = gen_res.json()
    assert gen_body["course_id"] == course_id
    assert gen_body["part_index"] == 0
    assert gen_body["session"]["outline"]["parts"][0]["status"] == "done"

    # Export HTML autonome sécurisé
    exp_res = client_a.get(f"/api/flashback/courses/{course_id}/export-html")
    assert exp_res.status_code == 200, exp_res.text
    assert exp_res.headers["x-content-type-options"] == "nosniff"
    assert "content-security-policy" in exp_res.headers
    assert exp_res.headers["content-disposition"].startswith("attachment;")
    html_text = exp_res.text
    assert "<!DOCTYPE html>" in html_text
    assert "prestige-course" in html_text
    assert "Théorème" in html_text or "Définition" in html_text

    # BOLA user_b sur session builder et export HTML -> 404
    assert client_b.get(f"/api/flashback/course-builder/sessions/{session_id}").status_code == 404
    assert client_b.get(f"/api/flashback/courses/{course_id}/export-html").status_code == 404


def test_5b_course_builder_accepts_long_topic_and_short_topic(
    fb_harness: _FlashbackTestHarness,
) -> None:
    """Régression 422 : un sujet > 240 car. (avec theme_title hérité) ou 1 car. doit être accepté sans 422."""
    client_a = fb_harness.authenticated_client("alice_fb", "alice-strong-pass-1")
    long_topic = (
        "Les intervalles dans R, valeur absolue, encadrements, inéquations du premier et "
        "du second degré, tableaux de signes, intersections et réunions d'intervalles, "
        "distance entre deux réels et résolution graphique et algébrique complète avec "
        "exercices progressifs corrigés niveau Seconde générale et technologique."
    )
    assert len(long_topic) > 240

    res_long = client_a.post(
        "/api/flashback/course-builder/sessions",
        json={
            "mode": "new_course",
            "subject_name": "Mathématiques",
            "theme_title": long_topic,
            "topic": long_topic,
            "expertise_level": "lycee",
            "expertise_detail": "Seconde",
            "format_depth": "essentiel",
            "course_mode": "standard",
            "native_language": "fr",
            "custom_instruction": "Mettre des exercices progressifs.",
            "generate_illustrations": False,
            "include_youtube_videos": False,
        },
    )
    assert res_long.status_code == 201, res_long.text
    sess_long = res_long.json()["session"]
    assert len(sess_long["topic"]) <= 240
    assert len(sess_long["theme_title"]) <= 200
    assert long_topic in sess_long["custom_instruction"]
    assert "Mettre des exercices progressifs." in sess_long["custom_instruction"]

    # Sujet d'un seul caractère (ex. langage "C" ou "R")
    res_short = client_a.post(
        "/api/flashback/course-builder/sessions",
        json={
            "mode": "new_course",
            "subject_name": "Informatique",
            "theme_title": "Langages",
            "topic": "C",
            "expertise_level": "superieur",
            "format_depth": "essentiel",
            "course_mode": "standard",
            "native_language": "fr",
            "generate_illustrations": False,
            "include_youtube_videos": False,
        },
    )
    assert res_short.status_code == 201, res_short.text
    assert res_short.json()["session"]["topic"] == "C"


def test_6_audio_lecture_recording_and_safe_extractors(
    fb_harness: _FlashbackTestHarness,
) -> None:
    client_a = fb_harness.authenticated_client("alice_fb", "alice-strong-pass-1")
    client_b = fb_harness.authenticated_client("bob_fb", "bob-strong-pass-2")

    rec_id = "rec-audio-2026-0001"
    fake_webm = b"\x1a\x45\xdf\xa3" + b"\x00" * 128
    chunk_sha = hashlib.sha256(fake_webm).hexdigest()

    c1 = client_a.post(
        f"/api/flashback/audio/recordings/{rec_id}/chunks",
        files={"file": ("chunk_0.webm", fake_webm, "audio/webm")},
        data={
            "chunk_index": "0",
            "start_offset_seconds": "0.0",
            "duration_seconds": "30.0",
            "expected_sha256": chunk_sha,
        },
    )
    assert c1.status_code == 201, c1.text
    assert c1.json()["already_received"] is False

    # Idempotence sur ré-envoi du même chunk
    c1_dup = client_a.post(
        f"/api/flashback/audio/recordings/{rec_id}/chunks",
        files={"file": ("chunk_0.webm", fake_webm, "audio/webm")},
        data={
            "chunk_index": "0",
            "start_offset_seconds": "0.0",
            "duration_seconds": "30.0",
            "expected_sha256": chunk_sha,
        },
    )
    assert c1_dup.status_code == 201
    assert c1_dup.json()["already_received"] is True

    fin = client_a.post(
        f"/api/flashback/audio/recordings/{rec_id}/finalize",
        json={
            "title": "Cours magistral d'Histoire contemporaine",
            "course_mode": "standard",
            "native_language": "fr",
            "mime_type": "audio/webm",
        },
    )
    assert fin.status_code == 200, fin.text
    audio_course_id = str(fin.json()["course_id"])
    assert fin.json()["anchor_count"] >= 1

    ts_res = client_a.get(f"/api/flashback/audio/courses/{audio_course_id}/timestamps")
    assert ts_res.status_code == 200
    assert len(ts_res.json()["anchors"]) >= 1
    assert client_b.get(f"/api/flashback/audio/courses/{audio_course_id}/timestamps").status_code == 404

    # Test extracteurs Word (.docx + RTF + rejet anti-XXE) et sous-titres YouTube anti-XXE
    docx_buf = io.BytesIO()
    with zipfile.ZipFile(docx_buf, "w") as zf:
        zf.writestr(
            "word/document.xml",
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
            "<w:body><w:p><w:r><w:t>Chapitre 1 : Cinématique du point</w:t></w:r></w:p></w:body>"
            "</w:document>",
        )
    docx_slices = extract_word_document_sections(docx_buf.getvalue())
    assert len(docx_slices) == 1 and "Cinématique" in docx_slices[0].markdown

    rtf_slices = extract_word_document_sections(b"{\\rtf1\\ansi Th\\'e9or\\'e8me de Thal\\'e8s\\par Suite du cours.}")
    assert "Théorème" in rtf_slices[0].markdown

    xxe_buf = io.BytesIO()
    with zipfile.ZipFile(xxe_buf, "w") as zf:
        zf.writestr(
            "word/document.xml",
            '<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><foo>&xxe;</foo>',
        )
    with pytest.raises(DocumentExtractionError):
        extract_docx_sections(xxe_buf.getvalue())

    with pytest.raises(SsrfBlockedError):
        parse_youtube_captions('<!DOCTYPE transcript [<!ENTITY x SYSTEM "file:///etc/hosts">]><transcript/>')


def test_7_lifespan_worker_wakeup_processes_uploaded_job(tmp_path: Path) -> None:
    """Vérifie que `wake_flashback_worker()` réveille bien la boucle async `lifespan` de monClair."""
    reset_migrator_cache_for_tests()
    register_default_flashback_job_handlers()

    settings = Settings(
        _env_file=None,
        database_url=f"sqlite:///{tmp_path}/live_worker.db",
        app_data_dir=str(tmp_path / "live_appdata"),
        demo_mode=True,
    )
    app = create_app(settings)
    _mount_t2_flashback_routers(app)
    Base.metadata.create_all(app.state.engine)
    origin = settings.origins[0]

    with app.state.sessions() as db:
        u = User(
            username="live_user",
            password_hash=hash_password("live-pass-12345"),
            is_admin=True,
        )
        db.add(u)
        db.commit()

    with TestClient(app, base_url=origin, headers={"Origin": origin}) as client:

        assert (
            client.post(
                "/api/auth/login",
                json={"username": "live_user", "password": "live-pass-12345"},
            ).status_code
            == 200
        )

        up = client.post(
            "/api/flashback/vault/upload",
            files={"file": ("auto_wakeup.pdf", b"%PDF-1.5\n%Wakeup\n", "application/pdf")},
            data={"source_kind": "pdf", "course_mode": "standard", "native_language": "fr"},
        )
        assert up.status_code == 201
        sid = up.json()["source_id"]

        completed_cid: str | None = None
        for _ in range(40):
            st = client.get(f"/api/flashback/ingestion/sources/{sid}/status")
            assert st.status_code == 200
            if st.json()["ingestion_status"] == "completed":
                completed_cid = st.json()["course_id"]
                break
            time.sleep(0.05)

        assert completed_cid is not None
