"""Tests ciblés : régénération HTML + condensé à l'import, OCR par document et classement/importance."""

from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import select

from app.auth import hash_password
from app.config import Settings
from app.flashback.ai.contracts import (
    GenerationRequest,
    GenerationResult,
    ModelRouteDecision,
    OcrDocumentResult,
    OcrPageResult,
)
from app.flashback.config_adapter import FlashbackSettingsAdapter
from app.flashback.course_rewriter import rewrite_course_resources
from app.flashback.course_synthesizer import REGENERATE_JOB_KIND, run_full_course_regeneration_job
from app.flashback.db_compat import FlashbackDbAdapter
from app.flashback.ingestion.pipeline import SourceIngestionPipeline
from app.flashback.legacy_clair_migrator import reset_migrator_cache_for_tests
from app.flashback.models import (
    BackgroundJob,
    Course,
    CourseDocument,
    CourseMode,
    SourceDocument,
)
from app.main import create_app
from app.models import Base, User

_MINIMAL_PNG = (
    b"\x89PNG\r\n\x1a\n"
    b"\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x02\x00\x00\x00\x90wS\xde"
    b"\x00\x00\x00\x0cIDATx\x9cc\xf8\xcf\xc0\x00\x00\x03\x01\x01\x00\xc9\xfe\x92\xef"
    b"\x00\x00\x00\x00IEND\xaeB`\x82"
)


class _FakeOcrProvider:
    def __init__(self, texts_by_filename: dict[str, str]) -> None:
        self._texts = texts_by_filename

    def extract_document_ocr(
        self,
        *,
        file_bytes: bytes,
        mime_type: str,
        filename: str = "document.pdf",
    ) -> OcrDocumentResult:
        text = self._texts.get(filename, f"# {filename}\n\nContenu OCR extrait pour {filename}.")
        return OcrDocumentResult(
            provider_model="fake-ocr",
            pages=[OcrPageResult(page_number=1, markdown=text)],
        )

    def transcribe_audio(self, **kwargs: Any) -> Any:  # pragma: no cover
        raise NotImplementedError


class _RecordingAiAdapter:
    """Adaptateur IA déterministe enregistrant les prompts reçus."""

    def __init__(self) -> None:
        self.prompts: list[str] = []
        self.system_instructions: list[str] = []

    def generate_text(
        self,
        request: GenerationRequest,
        route: ModelRouteDecision,
    ) -> GenerationResult:
        self.prompts.append(request.prompt)
        self.system_instructions.append(request.system_instruction or "")
        if "CONDENSÉ IA HAUTE DENSITÉ" in (request.system_instruction or ""):
            return GenerationResult(
                text=(
                    "## Condensé IA Unifié\n"
                    "- Synthèse complète incluant toutes les ressources importées.\n"
                    "- Formules, définitions et exemples canoniques conservés."
                ),
                model_id="test-digest-model",
                input_tokens=120,
                output_tokens=45,
            )
        if request.response_mime_type == "application/json":
            return GenerationResult(
                text=(
                    '{"title": "Thermodynamique Appliquée", '
                    '"subtitle": "Synthèse multi-documents", '
                    '"objectives": ["Maîtriser les lois fondamentales", "Appliquer aux bilans"], '
                    '"synthesis": ["Premier principe : conservation de l énergie"], '
                    '"self_check": [{"question": "Énoncer le 1er principe", "answer": "ΔU = W + Q"}]}'
                ),
                model_id="test-frame-model",
                input_tokens=100,
                output_tokens=60,
            )
        return GenerationResult(
            text=(
                "## Chapitre réécrit\n\n"
                + request.prompt.split("--- EXTRAIT ---")[-1].split("--- FIN ---")[0].strip()
                + "\n\n> **À retenir :** Synthèse claire et structurée du document."
            ),
            model_id="test-rewrite-model",
            input_tokens=150,
            output_tokens=120,
        )


@pytest.fixture()
def env(tmp_path: Path) -> Iterator[dict[str, Any]]:
    reset_migrator_cache_for_tests()
    db_path = tmp_path / "fb_import_regen.db"
    data_dir = tmp_path / "app_data"
    origin = "http://localhost:3001"
    settings = Settings(
        _env_file=None,
        database_url=f"sqlite:///{db_path}",
        app_data_dir=data_dir,
        demo_mode=True,
        allowed_origins=origin,
    )
    app = create_app(settings=settings)
    Base.metadata.create_all(app.state.engine)
    db_adapter = FlashbackDbAdapter(app.state.engine, app.state.sessions)
    fb_settings = FlashbackSettingsAdapter(settings)

    with app.state.sessions() as db:
        user_a = User(username="alice", password_hash=hash_password("pw-alice-123"), is_admin=True)
        user_b = User(username="bob", password_hash=hash_password("pw-bob-strong-123"), is_admin=False)
        db.add_all([user_a, user_b])
        db.commit()
        user_a_id = user_a.id
        user_b_id = user_b.id

    def _client(username: str, password: str) -> TestClient:
        c = TestClient(app, base_url=origin, headers={"Origin": origin})
        r = c.post("/api/auth/login", json={"username": username, "password": password})
        assert r.status_code == 200, r.text
        return c

    try:
        yield {
            "app": app,
            "fb_settings": fb_settings,
            "db_adapter": db_adapter,
            "user_a_id": user_a_id,
            "user_b_id": user_b_id,
            "client_a": _client("alice", "pw-alice-123"),
            "client_b": _client("bob", "pw-bob-strong-123"),
        }
    finally:
        app.state.engine.dispose()


def test_append_single_and_batch_regens_html_and_digest_with_target_language(env: dict[str, Any]) -> None:
    client_a: TestClient = env["client_a"]
    db_adapter: FlashbackDbAdapter = env["db_adapter"]
    fb_settings: FlashbackSettingsAdapter = env["fb_settings"]
    user_a_id: str = env["user_a_id"]

    # 1) Upload initial en mode langue (fr -> es)
    up1 = client_a.post(
        "/api/flashback/vault/upload",
        data={
            "source_kind": "image",
            "course_mode": "language",
            "native_language": "fr",
            "target_language": "es",
        },
        files={"file": ("doc1.png", _MINIMAL_PNG, "image/png")},
    )
    assert up1.status_code == 201, up1.text
    src1_id = up1.json()["source_id"]

    ocr = _FakeOcrProvider(
        {
            "doc1.png": "## Vocabulaire de base\n\nHola = Bonjour. Gracias = Merci beaucoup pour votre aide.",
            "doc2.png": "## Conjugaison présent\n\nHablar : hablo, hablas, habla. Exemple concret en espagnol.",
            "doc3.png": "## Expressions idiomatiques\n\nEstar en las nubes = Être dans la lune au quotidien.",
        }
    )
    ai = _RecordingAiAdapter()
    pipeline = SourceIngestionPipeline(settings=fb_settings, db_manager=db_adapter, vertex=ai, mistral=ocr)
    course_id = pipeline.run_for_source(source_id=src1_id, user_id=user_a_id)

    # 2) Ajout en lot de 2 nouveaux documents dans le cours existant
    up_batch = client_a.post(
        "/api/flashback/vault/upload-batch",
        data={
            "target_course_id": course_id,
            "course_mode": "language",
            "native_language": "fr",
            "target_language": "es",
        },
        files=[
            ("files", ("doc2.png", _MINIMAL_PNG, "image/png")),
            ("files", ("doc3.png", _MINIMAL_PNG, "image/png")),
        ],
    )
    assert up_batch.status_code == 201, up_batch.text
    batch_source_ids = up_batch.json()["source_ids"]
    assert len(batch_source_ids) == 2

    # Effacer le compteur de prompts avant le batch pour vérifier qu'aucun digest intermédiaire n'est gaspillé
    ai.prompts.clear()
    ai.system_instructions.clear()

    resolved_cid = pipeline.run_for_source_batch(
        source_ids=batch_source_ids,
        user_id=user_a_id,
        target_course_id=course_id,
    )
    assert resolved_cid == course_id

    # Zéro digest gaspillé pendant l'ajout dans un cours existant
    assert not any("CONDENSÉ IA HAUTE DENSITÉ" in s for s in ai.system_instructions)

    # Un seul job regenerate_course_full mis en file à la fin du lot
    with db_adapter.session_scope() as s:
        regen_jobs = (
            s.execute(
                select(BackgroundJob).where(
                    BackgroundJob.user_id == user_a_id,
                    BackgroundJob.job_kind == REGENERATE_JOB_KIND,
                )
            )
            .scalars()
            .all()
        )
        assert len(regen_jobs) == 1
        assert regen_jobs[0].payload.get("course_id") == course_id
        assert regen_jobs[0].payload.get("trigger_reason") == "auto_append_batch"

    # 3) Exécution du job de régénération complète : HTML + condensé régénérés avec target_language='es'
    run_full_course_regeneration_job(
        db_adapter,
        settings=fb_settings,
        user_id=user_a_id,
        course_id=course_id,
        ai_adapter=ai,
    )

    digest_sys = [s for s in ai.system_instructions if "CONDENSÉ IA HAUTE DENSITÉ" in s]
    assert len(digest_sys) == 1
    assert "es" in digest_sys[0]

    # 4) GET /courses/{id} expose bien l'OCR individuel de chaque doc + HTML + condensé à jour
    detail = client_a.get(f"/api/flashback/courses/{course_id}")
    assert detail.status_code == 200, detail.text
    body = detail.json()
    assert len(body["documents"]) == 3
    assert "Hola = Bonjour" in body["documents"][0]["markdown_content"]
    assert "Hablar" in body["documents"][1]["markdown_content"]
    assert "Estar en las nubes" in body["documents"][2]["markdown_content"]
    assert body["documents"][0]["importance"] == "standard"
    assert body["ai_digest"]["has_digest"] is True
    assert "Condensé IA Unifié" in body["ai_digest"]["markdown"]
    assert "Hola = Bonjour" in body["triple_view"]["styled_html"]
    assert "Estar en las nubes" in body["triple_view"]["styled_html"]


def test_regeneration_fallback_without_ai_still_updates_html_and_digest(env: dict[str, Any]) -> None:
    client_a: TestClient = env["client_a"]
    db_adapter: FlashbackDbAdapter = env["db_adapter"]
    fb_settings: FlashbackSettingsAdapter = env["fb_settings"]
    user_a_id: str = env["user_a_id"]

    up1 = client_a.post(
        "/api/flashback/vault/upload",
        data={"source_kind": "image"},
        files={"file": ("a.png", _MINIMAL_PNG, "image/png")},
    )
    ocr = _FakeOcrProvider(
        {
            "a.png": "## Loi d'Ohm\n\n**Définition :** $U = R \\times I$ dans un dipôle ohmique linéaire.",
            "b.png": "## Puissance électrique\n\n**Formule :** $P = U \\times I = R I^2$ exprimée en watts.",
        }
    )
    pipeline = SourceIngestionPipeline(settings=fb_settings, db_manager=db_adapter, mistral=ocr)
    cid = pipeline.run_for_source(source_id=up1.json()["source_id"], user_id=user_a_id)

    up2 = client_a.post(
        "/api/flashback/vault/upload",
        data={"source_kind": "image", "target_course_id": cid},
        files={"file": ("b.png", _MINIMAL_PNG, "image/png")},
    )
    pipeline.run_for_source(source_id=up2.json()["source_id"], user_id=user_a_id)

    # Repli sans adaptateur IA (mode démo / hors-ligne) -> HTML ET condensé heuristique régénérés
    run_full_course_regeneration_job(
        db_adapter,
        settings=fb_settings,
        user_id=user_a_id,
        course_id=cid,
        ai_adapter=None,
    )
    with db_adapter.session_scope() as s:
        course = s.get(Course, cid)
        assert course is not None
        assert "Puissance électrique" in (course.styled_html or "")
        assert course.ai_digest_markdown and len(course.ai_digest_markdown.strip()) > 30
        assert "Puissance électrique" in course.ai_digest_markdown


def test_reorder_and_importance_documents_endpoint_bola_and_rewriter_prompts(env: dict[str, Any]) -> None:
    client_a: TestClient = env["client_a"]
    client_b: TestClient = env["client_b"]
    db_adapter: FlashbackDbAdapter = env["db_adapter"]
    fb_settings: FlashbackSettingsAdapter = env["fb_settings"]
    user_a_id: str = env["user_a_id"]

    up1 = client_a.post(
        "/api/flashback/vault/upload",
        data={"source_kind": "image"},
        files={"file": ("annexe.png", _MINIMAL_PNG, "image/png")},
    )
    ocr = _FakeOcrProvider(
        {
            "annexe.png": "## Annexe historique\n\nQuelques anecdotes secondaires sur Lavoisier.",
            "cours_pilier.png": "## Conservation de la masse\n\nRien ne se perd, rien ne se crée, tout se transforme.",
        }
    )
    pipeline = SourceIngestionPipeline(settings=fb_settings, db_manager=db_adapter, mistral=ocr)
    cid = pipeline.run_for_source(source_id=up1.json()["source_id"], user_id=user_a_id)

    up2 = client_a.post(
        "/api/flashback/vault/upload",
        data={"source_kind": "image", "target_course_id": cid},
        files={"file": ("cours_pilier.png", _MINIMAL_PNG, "image/png")},
    )
    pipeline.run_for_source(source_id=up2.json()["source_id"], user_id=user_a_id)

    docs_before = client_a.get(f"/api/flashback/courses/{cid}").json()["documents"]
    assert len(docs_before) == 2
    doc_annexe, doc_pilier = docs_before[0], docs_before[1]

    # BOLA : user B ne peut pas réordonner le cours de user A
    bola = client_b.patch(
        f"/api/flashback/courses/{cid}/documents/order",
        json={
            "items": [
                {"doc_id": doc_pilier["id"], "importance": "primary"},
                {"doc_id": doc_annexe["id"], "importance": "secondary"},
            ],
            "regenerate": False,
        },
    )
    assert bola.status_code == 404

    # doc_id inconnu -> 404
    bad_doc = client_a.patch(
        f"/api/flashback/courses/{cid}/documents/order",
        json={"items": [{"doc_id": "non-existent-doc-id", "importance": "primary"}], "regenerate": False},
    )
    assert bad_doc.status_code == 404

    # Réordonnancement légitime : pilier en 1er (primary), annexe en 2e (secondary) + regenerate=True
    resp = client_a.patch(
        f"/api/flashback/courses/{cid}/documents/order",
        json={
            "items": [
                {"doc_id": doc_pilier["id"], "importance": "primary"},
                {"doc_id": doc_annexe["id"], "importance": "secondary"},
            ],
            "regenerate": True,
        },
    )
    assert resp.status_code == 200, resp.text
    data = resp.json()
    assert data["regeneration_job_id"]
    docs_after = data["documents"]
    assert [d["id"] for d in docs_after] == [doc_pilier["id"], doc_annexe["id"]]
    assert [d["position"] for d in docs_after] == [0, 1]
    assert [d["importance"] for d in docs_after] == ["primary", "secondary"]

    # L'ordre dans le HTML recompilé place bien le pilier avant l'annexe
    html_out = data["styled_html"]
    assert html_out.index("Rien ne se perd") < html_out.index("Quelques anecdotes secondaires")

    # Vérifier que course_rewriter propage les consignes de priorité dans les prompts IA
    ai = _RecordingAiAdapter()
    rewrite_course_resources(
        course_title="Chimie",
        resources=[
            ("Cours Pilier", "Rien ne se perd, rien ne se crée, tout se transforme.", "primary"),
            ("Annexe", "Quelques anecdotes secondaires.", "secondary"),
        ],
        language_note="Langue : fr.",
        course_mode=CourseMode.STANDARD,
        settings=fb_settings,
        adapter=ai,
    )
    assert any("PRIORITÉ PRINCIPALE" in p and "Cours Pilier" in p for p in ai.prompts)
    assert any("Priorité complémentaire" in p and "Annexe" in p for p in ai.prompts)


def test_source_preview_image_renders_pdf_first_page_and_enforces_bola(env: dict[str, Any]) -> None:
    client_a: TestClient = env["client_a"]
    client_b: TestClient = env["client_b"]

    # PDF minimal valide (1 page blanche)
    minimal_pdf = (
        b"%PDF-1.4\n"
        b"1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n"
        b"2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n"
        b"3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >> endobj\n"
        b"xref\n0 4\n0000000000 65535 f \n0000000009 00000 n \n0000000058 00000 n \n0000000115 00000 n \n"
        b"trailer << /Size 4 /Root 1 0 R >>\nstartxref\n190\n%%EOF\n"
    )
    up = client_a.post(
        "/api/flashback/vault/upload",
        data={"source_kind": "pdf"},
        files={"file": ("apercu.pdf", minimal_pdf, "application/pdf")},
    )
    assert up.status_code == 201, up.text
    src_id = up.json()["source_id"]

    # BOLA : user B -> 404
    assert client_b.get(f"/api/flashback/vault/sources/{src_id}/preview-image").status_code == 404

    # user A -> PNG valide (magic bytes \x89PNG) + nosniff
    prev = client_a.get(f"/api/flashback/vault/sources/{src_id}/preview-image")
    assert prev.status_code == 200, prev.text
    assert prev.headers.get("content-type", "").startswith("image/png")
    assert prev.headers.get("x-content-type-options") == "nosniff"
    assert prev.content.startswith(b"\x89PNG\r\n\x1a\n")

