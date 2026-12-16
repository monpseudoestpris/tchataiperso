"""Tests d'intégration des tranches T1a, T1b et T1c (schéma 0050, coffre, adaptateur IA, worker & migration monClair)."""

from __future__ import annotations

import hashlib
from pathlib import Path

from alembic.migration import MigrationContext
from alembic.operations import Operations
from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine, inspect, select

from app.auth import hash_password
from app.config import Settings
from app.flashback.ai import (
    AiTaskKind,
    ClairAiAdapter,
    DialogueTurn,
    DifficultyTier,
    GenerationRequest,
    ModelRouter,
    SubjectDomainHint,
)
from app.flashback.ai.json_utils import extract_section_json_fields, parse_llm_json_object
from app.flashback.config_adapter import FlashbackSettingsAdapter
from app.flashback.db_compat import FlashbackDbAdapter
from app.flashback.legacy_clair_migrator import (
    migrate_legacy_clair_courses_for_user,
    reset_migrator_cache_for_tests,
)
from app.flashback.models import FbBackgroundJob, FbCourse, FbSubject, FbTheme, JobStatus
from app.flashback.models_learning import FbFlashcard, FbMemoSheet, FbRecitationSession
from app.flashback.vault import (
    BINARY_SANDBOX_CSP,
    PayloadTooLargeVaultError,
    RawVault,
    VaultAccessDeniedError,
    build_safe_binary_headers,
)
from app.flashback.worker_loop import (
    FlashbackWorkerRuntime,
    register_fb_job_handler,
)
from app.main import create_app
from app.models import (
    Base,
    Course,
    CourseArtifact,
    CourseDocument,
    CourseDocumentBlob,
    CourseSrsCard,
    CourseTutorThread,
    User,
)


def test_migration_0050_upgrade_downgrade_upgrade_cycle(tmp_path: Path) -> None:
    import importlib

    mig_0050 = importlib.import_module("migrations.versions.0050_add_flashback_learning_studio")
    db_file = tmp_path / "mig_cycle.db"
    engine = create_engine(f"sqlite:///{db_file}")

    # Crée uniquement la table parente `users` requise par les FK `fb_*`
    User.__table__.create(bind=engine)

    with engine.begin() as conn:
        ctx = MigrationContext.configure(conn)
        with Operations.context(ctx):
            mig_0050.upgrade()

    tables_after_up = set(inspect(engine).get_table_names())
    assert "fb_subjects" in tables_after_up
    assert "fb_courses" in tables_after_up
    assert "fb_flashcards" in tables_after_up
    assert "fb_commentary_sessions" in tables_after_up
    assert "fb_recitation_sessions" in tables_after_up
    assert "users" in tables_after_up

    with engine.begin() as conn:
        ctx = MigrationContext.configure(conn)
        with Operations.context(ctx):
            mig_0050.downgrade()

    tables_after_down = set(inspect(engine).get_table_names())
    assert "users" in tables_after_down
    assert not any(t.startswith("fb_") for t in tables_after_down)

    with engine.begin() as conn:
        ctx = MigrationContext.configure(conn)
        with Operations.context(ctx):
            mig_0050.upgrade()

    assert "fb_courses" in set(inspect(engine).get_table_names())
    engine.dispose()


def test_raw_vault_quota_isolation_and_magic_bytes(tmp_path: Path) -> None:
    vault = RawVault(tmp_path / "raw", max_upload_bytes=1024)
    pdf_bytes = b"%PDF-1.7\n1 0 obj\n<<>>\nendobj\n"
    stored = vault.store_bytes(user_id="user_a", content=pdf_bytes, original_filename="cours.pdf")
    assert stored.byte_size == len(pdf_bytes)

    resolved = vault.resolve_verified_path(
        user_id="user_a",
        relative_path=stored.relative_path,
        expected_sha256=stored.sha256,
    )
    media_type, headers = build_safe_binary_headers(resolved, download_filename="cours.pdf")
    assert media_type == "application/pdf"
    assert headers["X-Content-Type-Options"] == "nosniff"
    assert headers["Content-Disposition"].startswith("inline;")

    # Accès croisé BOLA user_b -> refusé
    with pytest.raises(VaultAccessDeniedError):
        vault.resolve_verified_path(user_id="user_b", relative_path=stored.relative_path)

    # Dépassement du quota -> PayloadTooLargeVaultError
    with pytest.raises(PayloadTooLargeVaultError):
        vault.store_bytes(user_id="user_a", content=b"x" * 2048, original_filename="big.pdf")

    # Fichier HTML/SVG déguisé en .pdf -> forcé en attachment + CSP sandbox
    fake_pdf = vault.store_bytes(
        user_id="user_a",
        content=b"<html><script>alert(1)</script></html>",
        original_filename="evil.pdf",
    )
    evil_path = vault.resolve_verified_path(user_id="user_a", relative_path=fake_pdf.relative_path)
    evil_mime, evil_headers = build_safe_binary_headers(evil_path, download_filename="evil.pdf")
    assert evil_mime == "application/octet-stream"
    assert evil_headers["Content-Disposition"].startswith("attachment;")
    assert evil_headers["Content-Security-Policy"] == BINARY_SANDBOX_CSP


def test_clair_ai_adapter_demo_and_json_utils(tmp_path: Path) -> None:
    settings = Settings(_env_file=None, app_data_dir=str(tmp_path), demo_mode=True)
    fb_cfg = FlashbackSettingsAdapter(settings)
    router = ModelRouter(fb_cfg)
    adapter = ClairAiAdapter(fb_cfg)

    route = router.route(
        task=AiTaskKind.PROGRESSIVE_BATCH,
        domain=SubjectDomainHint.STEM,
        difficulty=DifficultyTier.HARD,
        batch_index=1,
    )
    assert "gemini-4" in route.model_id

    # Sciences / logique : Neon dès le 1er lot (batch_index=0) et même en niveau EASY
    route_stem_b0 = router.route(
        task=AiTaskKind.PROGRESSIVE_BATCH,
        domain=SubjectDomainHint.STEM,
        difficulty=DifficultyTier.MEDIUM,
        batch_index=0,
    )
    assert route_stem_b0.model_id == "google/gemini-4-neon"
    route_stem_easy = router.route(
        task=AiTaskKind.PROGRESSIVE_BATCH,
        domain=SubjectDomainHint.STEM,
        difficulty=DifficultyTier.EASY,
        batch_index=0,
    )
    assert route_stem_easy.model_id == "google/gemini-4-neon"

    res = adapter.generate_text(GenerationRequest(prompt="Théorème de Pythagore"), route)
    assert "[DEMO:" in res.text

    chunks = list(adapter.stream_text(GenerationRequest(prompt=" Flux SSE "), route))
    assert any(c.is_final for c in chunks)

    vecs = adapter.embed_texts(["vecteur 1", "vecteur 2"], dimensions=768)
    assert len(vecs) == 2 and len(vecs[0]) == 768

    wav_audio = adapter.synthesize_dual_voice_podcast(
        [DialogueTurn(speaker="Prof", text="Bonjour"), DialogueTurn(speaker="Élève", text="Salut")]
    )
    assert wav_audio.startswith(b"RIFF")

    # Réparation JSON LaTeX et extraction de markdown avec blocs de code imbriqués
    raw_latex_json = r'{"title": "Limite \\alpha", "formula": "\underline{x}"}'
    parsed = parse_llm_json_object(raw_latex_json)
    assert parsed["title"] == r"Limite \alpha"

    section_raw = '```json\n{"markdown": "## Titre\\n\\n```python\\nprint(1)\\n```", "summary": "ok"}\n```'
    md, summary, _ = extract_section_json_fields(section_raw)
    assert md is not None and "```python" in md
    assert summary == "ok"


def test_legacy_clair_migrator_idempotent_and_worker_shutdown(tmp_path: Path) -> None:
    reset_migrator_cache_for_tests()
    settings = Settings(
        _env_file=None,
        database_url=f"sqlite:///{tmp_path}/clair_fb.db",
        app_data_dir=str(tmp_path / "appdata"),
        demo_mode=True,
    )
    app = create_app(settings)
    Base.metadata.create_all(app.state.engine)
    origin = settings.origins[0]

    pdf_content = b"%PDF-1.4\n%Legacy blob\n"
    blob_sha = hashlib.sha256(pdf_content).hexdigest()

    with app.state.sessions() as db:
        admin = User(username="oscar_adm", password_hash=hash_password("pass-oscar-123"), is_admin=True)
        db.add(admin)
        db.flush()
        user_id = admin.id

        db.add(
            CourseDocumentBlob(
                sha256=blob_sha,
                content_bytes=pdf_content,
                size_bytes=len(pdf_content),
                mime_type="application/pdf",
            )
        )
        legacy_course = Course(
            user_id=user_id,
            title="Thermodynamique L1",
            theme="Physique",
            subthemes_json=["Premier Principe"],
            class_level="L1",
            description="Conservation de l'énergie",
            blocks_json=[{"title": "Énoncé", "content": r"$\Delta U = W + Q$"}],
        )
        db.add(legacy_course)
        db.flush()

        db.add(
            CourseDocument(
                course_id=legacy_course.id,
                user_id=user_id,
                blob_sha256=blob_sha,
                filename="poly_thermo.pdf",
                mime_type="application/pdf",
                size_bytes=len(pdf_content),
                ocr_text="Texte OCR du polycopié.",
                position=0,
            )
        )
        db.add(
            CourseSrsCard(
                course_id=legacy_course.id,
                user_id=user_id,
                front="Quelle est la formule du 1er principe ?",
                back=r"$\Delta U = W + Q$",
                ease_factor=2.6,
                interval_days=7,
                repetitions=3,
            )
        )
        db.add(
            CourseArtifact(
                course_id=legacy_course.id,
                user_id=user_id,
                kind="cheatsheet",
                title="Mémo Thermo",
                payload_json={"markdown": "- Premier principe : conservation."},
            )
        )
        db.add(
            CourseTutorThread(
                course_id=legacy_course.id,
                user_id=user_id,
                persona="reciter",
                messages_json=[
                    {"role": "assistant", "content": "Récite le 1er principe.", "difficulty_level": 6, "strictness_level": 7}
                ],
            )
        )
        db.commit()

    fb_cfg = FlashbackSettingsAdapter(settings)
    vault = RawVault(fb_cfg.raw_vault_dir, max_upload_bytes=fb_cfg.max_upload_bytes)

    with app.state.sessions() as db:
        first_run = migrate_legacy_clair_courses_for_user(db, user_id=user_id, raw_vault=vault)
        db.commit()
        second_run = migrate_legacy_clair_courses_for_user(db, user_id=user_id, raw_vault=vault)
        db.commit()

        assert first_run == 1
        assert second_run == 0
        assert len(list(db.scalars(select(FbSubject).where(FbSubject.user_id == user_id)))) == 1
        assert len(list(db.scalars(select(FbTheme).where(FbTheme.user_id == user_id)))) == 1
        migrated_course = db.scalar(select(FbCourse).where(FbCourse.user_id == user_id))
        assert migrated_course is not None
        assert "Delta U" in migrated_course.ocr_markdown
        assert "prestige-course" in migrated_course.styled_html

        migrated_card = db.scalar(select(FbFlashcard).where(FbFlashcard.user_id == user_id))
        assert migrated_card is not None
        assert migrated_card.reps == 3
        assert migrated_card.stability == 7.0
        assert migrated_card.fsrs_state == "review"

        assert db.scalar(select(FbMemoSheet).where(FbMemoSheet.user_id == user_id)) is not None
        recite = db.scalar(select(FbRecitationSession).where(FbRecitationSession.user_id == user_id))
        assert recite is not None
        assert recite.difficulty_level == 6 and recite.strictness_level == 7

    # Test du worker coopératif + prepare-shutdown / resume
    register_fb_job_handler(
        "test_echo_job",
        lambda _db, _cfg, _uid, payload, progress: (progress(55, "Mi-parcours"), {"done_echo": payload.get("val")})[1],
    )
    db_adapter = FlashbackDbAdapter(app.state.engine, app.state.sessions)
    runtime = FlashbackWorkerRuntime(db_adapter, fb_cfg)

    with app.state.sessions() as db:
        j1 = FbBackgroundJob(user_id=user_id, job_kind="test_echo_job", payload={"val": 42})
        j2 = FbBackgroundJob(user_id=user_id, job_kind="test_echo_job", payload={"val": 99})
        db.add_all([j1, j2])
        db.commit()
        j1_id, j2_id = j1.id, j2.id

    assert runtime.process_next_available_job() is True
    with app.state.sessions() as db:
        done_j1 = db.get(FbBackgroundJob, j1_id)
        assert done_j1 is not None and done_j1.status == JobStatus.COMPLETED.value
        assert done_j1.payload["done_echo"] == 42

    with TestClient(app, base_url=origin, headers={"Origin": origin}) as client:
        assert client.post("/api/auth/login", json={"username": "oscar_adm", "password": "pass-oscar-123"}).status_code == 200
        prep = client.post("/api/system/prepare-shutdown", json={"stop_process": False})
        assert prep.status_code == 200
        assert prep.json()["flashback_jobs_paused"] >= 0

        res = client.post("/api/system/resume")
        assert res.status_code == 200


def test_cahier_fun_v2_ocr_callouts_chapters_and_legacy_content_markdown_repair(
    tmp_path: Path,
) -> None:
    from app.flashback.editorial_prestige import (
        PrestigeCourseMeta,
        PrestigeDocumentBlock,
        compile_prestige_course_html,
    )

    ocr_md = """### Page 1 [P01]
# COURS — Les constituants de la matière
*Kartable*

### Objectifs pédagogiques
- Identifier les constituants d'un atome
- Utiliser la notation symbolique du noyau

### Prérequis indispensables
Connaître les états de la matière et la notion d'espèce chimique au collège.

## 1. La structure de l'atome

#### DÉFINITION — Atome

Un **atome** est une entité chimique électriquement neutre composée d'un noyau et d'électrons.

**EXEMPLE**

L'atome de carbone possède 6 protons et 6 électrons.

### Page 2 [P02]
# COURS — Les constituants de la matière
*Kartable*

## 2. Masse et charge

**PROPRIÉTÉ**

La masse de l'atome est concentrée dans son noyau :

$$m_{atome} \\approx m_{noyau}$$

### Question 1
Quelle est la charge électrique globale d'un atome ?
**Corrigé :** Un atome est globalement électriquement neutre ($q = 0$).

## 3. Pièges classiques à éviter
- Ne pas confondre nombre de masse $A$ et numéro atomique $Z$.

## 4. Synthèse à retenir
- L'atome est essentiellement constitué de vide.
"""
    html_out = compile_prestige_course_html(
        meta=PrestigeCourseMeta(
            title="Les constituants de la matière",
            subject_name="Physique-Chimie",
            theme_title="Constitution de la matière",
            expertise_level="lycee",
        ),
        documents=[
            PrestigeDocumentBlock(
                doc_id="doc-atomes",
                position=0,
                doc_kind="imported_source",
                title="Les constituants de la matière",
                markdown_content=ocr_md,
                source_filename="constituants_matiere.pdf",
            )
        ],
    )

    assert 'data-prestige-v="2"' in html_out
    assert 'class="prestige-hero"' in html_out
    assert 'class="prestige-objectives"' in html_out
    # Découpage multi-chapitres (prérequis + 4 chapitres -> sommaire + plusieurs sections)
    assert html_out.count('class="prestige-section"') >= 4
    assert 'class="prestige-toc"' in html_out
    # Objets de bureau : bristol, post-it jaune, tableau à la craie, post-it rose, post-it menthe, exercice
    assert 'data-callout="definition"' in html_out
    assert 'data-callout-label="Définition — Atome"' in html_out
    assert 'data-callout="example"' in html_out
    assert 'data-callout="theorem"' in html_out
    assert 'data-callout="warning"' in html_out
    assert 'data-callout="summary"' in html_out
    assert 'class="prestige-exercise-card"' in html_out
    # Les bandeaux éditoriaux répétés par page (*Kartable*) ont été purgés
    assert "Kartable" not in html_out

    # Vérifie aussi la récupération de `content_markdown` et la réparation d'un cours legacy déjà migré en v1
    reset_migrator_cache_for_tests()
    settings = Settings(
        _env_file=None,
        database_url=f"sqlite:///{tmp_path}/repair_fb.db",
        app_data_dir=str(tmp_path / "appdata_repair"),
        demo_mode=True,
    )
    app = create_app(settings)
    Base.metadata.create_all(app.state.engine)
    fb_cfg = FlashbackSettingsAdapter(settings)
    vault = RawVault(fb_cfg.raw_vault_dir, max_upload_bytes=fb_cfg.max_upload_bytes)

    with app.state.sessions() as db:
        user = User(username="oscar_rep", password_hash=hash_password("pass-oscar-123"), is_admin=True)
        db.add(user)
        db.flush()
        uid = user.id

        legacy = Course(
            user_id=uid,
            title="Vecteurs en Seconde",
            theme="Mathématiques",
            class_level="2nde",
            blocks_json=[
                {
                    "title": "Vecteurs en Seconde",
                    "content_markdown": (
                        "## I. Translation et vecteur\n\n"
                        "##### DÉFINITION Translation\n\n"
                        "Transformer une figure par translation revient à la faire glisser sans tourner.\n\n"
                        "## II. Relation de Chasles\n\n"
                        "**PROPRIÉTÉ**\n\n"
                        "Pour tous points $A, B, C$ : $\\vec{AB} + \\vec{BC} = \\vec{AC}$."
                    ),
                }
            ],
        )
        db.add(legacy)
        db.commit()
        legacy_id = legacy.id

    with app.state.sessions() as db:
        migrated = migrate_legacy_clair_courses_for_user(db, user_id=uid, raw_vault=vault)
        db.commit()
        assert migrated == 1

        fb_c = db.scalar(select(FbCourse).where(FbCourse.legacy_clair_course_id == legacy_id))
        assert fb_c is not None
        assert "Relation de Chasles" in fb_c.ocr_markdown
        assert 'data-prestige-v="2"' in fb_c.styled_html
        assert 'data-callout="definition"' in fb_c.styled_html
        assert 'data-callout="theorem"' in fb_c.styled_html

        # Simule un ancien état v1 tronqué en base pour vérifier l'auto-réparation idempotente
        fb_c.ocr_markdown = "## Vecteurs en Seconde"
        fb_c.styled_html = '<article class="prestige-course"><h1>Vecteurs</h1></article>'
        fb_c.version = 1
        db.commit()

    with app.state.sessions() as db:
        again = migrate_legacy_clair_courses_for_user(db, user_id=uid, raw_vault=vault)
        db.commit()
        assert again == 0
        repaired_c = db.scalar(select(FbCourse).where(FbCourse.legacy_clair_course_id == legacy_id))
        assert repaired_c is not None
        assert "Relation de Chasles" in repaired_c.ocr_markdown
        assert 'data-prestige-v="2"' in repaired_c.styled_html
        assert repaired_c.styled_html.count('class="prestige-section"') == 2


def test_clair_ai_adapter_real_async_context_manager_stream_and_drill_thinking_guard(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from contextlib import asynccontextmanager
    from collections.abc import AsyncIterator
    import httpx
    from app.flashback.ai import clair_adapter as ca_mod

    settings = Settings(_env_file=None, app_data_dir=str(tmp_path), demo_mode=False)
    fb_cfg = FlashbackSettingsAdapter(settings)
    router = ModelRouter(fb_cfg)
    adapter = ClairAiAdapter(fb_cfg)

    drill_route = router.route(task=AiTaskKind.TAXONOMY_AND_DRILL)
    assert drill_route.model_id == "google/gemini-4-hydrogen"
    assert drill_route.max_output_tokens >= 4_096

    built_payload = adapter._build_openai_payload(
        GenerationRequest(prompt="5 questions Drill", response_mime_type="application/json"),
        drill_route,
        stream=False,
    )
    # Garantit que Gemini 4 Hydrogen ne part pas en réflexion HIGH illimitée quand thinking_budget == 0
    assert built_payload["reasoning_effort"] == "low"
    assert built_payload["response_format"] == {"type": "json_object"}

    # 1. Vérifie que stream_text consomme open_chat_stream via `async with` (@asynccontextmanager)
    @asynccontextmanager
    async def _fake_open_chat_stream(
        _settings: object,
        payload: dict[str, object],
        **_kwargs: object,
    ) -> AsyncIterator[tuple[httpx.Response, AsyncIterator[str], str]]:
        assert payload.get("reasoning_effort") == "low"

        async def _sse() -> AsyncIterator[str]:
            yield '{"choices": [{"delta": {"content": "Bonjour "}}]}'
            yield '{"choices": [{"delta": {"content": "élève !"}}]}'
            yield "[DONE]"

        yield httpx.Response(200), _sse(), "Vertex AI Fake"

    monkeypatch.setattr(ca_mod, "open_chat_stream", _fake_open_chat_stream)
    streamed = list(adapter.stream_text(GenerationRequest(prompt="Explique l'atome"), drill_route))
    joined = "".join(c.delta_text for c in streamed)
    assert joined == "Bonjour élève !"
    assert streamed[-1].is_final is True

    # 2. Vérifie le repli intra-Vertex si le 1er modèle renvoie un contenu vide ou un HTTP 429
    seen_models: list[str] = []

    async def _fake_post_chat_completion(
        _settings: object,
        payload: dict[str, object],
        **_kwargs: object,
    ) -> httpx.Response:
        m = str(payload.get("model"))
        seen_models.append(m)
        req_obj = httpx.Request("POST", "https://vertex.local/test")
        if len(seen_models) == 1:
            return httpx.Response(429, json={"error": {"message": "Quota spike"}}, request=req_obj)
        return httpx.Response(
            200,
            json={
                "choices": [
                    {
                        "message": {
                            "content": '{"items": [{"prompt": "Q1 ?", "expected_summary": "R1."}]}'
                        }
                    }
                ],
                "usage": {"prompt_tokens": 20, "completion_tokens": 18},
            },
            request=req_obj,
        )

    monkeypatch.setattr(ca_mod, "post_chat_completion", _fake_post_chat_completion)
    gen_res = adapter.generate_text(
        GenerationRequest(prompt="Drill", response_mime_type="application/json"),
        drill_route,
    )
    assert seen_models == ["google/gemini-4-hydrogen", "google/gemini-4-neon"]
    assert "Q1 ?" in gen_res.text

    # 3. Vérifie le repli rapide sur httpx.ReadTimeout (plafond 18s au lieu de 480s) avant d'échouer
    timeout_models: list[str] = []
    attempt_read_timeouts: list[float] = []

    async def _timeout_then_ok(
        _settings: object,
        payload: dict[str, object],
        **kwargs: object,
    ) -> httpx.Response:
        m = str(payload.get("model"))
        timeout_models.append(m)
        tout = kwargs.get("timeout")
        if isinstance(tout, httpx.Timeout) and tout.read is not None:
            attempt_read_timeouts.append(float(tout.read))
        req_obj = httpx.Request("POST", "https://vertex.local/test")
        if len(timeout_models) == 1:
            raise httpx.ReadTimeout("timed out", request=req_obj)
        return httpx.Response(
            200,
            json={
                "choices": [
                    {
                        "message": {
                            "content": '{"items": [{"prompt": "Q2 ?", "expected_summary": "R2."}]}'
                        }
                    }
                ],
                "usage": {"prompt_tokens": 20, "completion_tokens": 18},
            },
            request=req_obj,
        )

    monkeypatch.setattr(ca_mod, "post_chat_completion", _timeout_then_ok)
    gen_after_timeout = adapter.generate_text(
        GenerationRequest(prompt="Flashcards", response_mime_type="application/json"),
        drill_route,
    )
    assert timeout_models == ["google/gemini-4-hydrogen", "google/gemini-4-neon"]
    assert attempt_read_timeouts[0] <= 18.0
    assert "Q2 ?" in gen_after_timeout.text

    # 4. Vérifie le plafond 32 768 tokens Mindmap + récupération de nœuds LaTeX sur JSON tronqué
    from app.flashback.mindmap_engine import (
        _parse_mindmap_json_object,
        validate_and_repair_mindmap_payload,
    )

    memo_route = router.route(task=AiTaskKind.MEMO_AND_STYLED_HTML)
    assert memo_route.max_output_tokens == 32_768

    truncated_mindmap = (
        '{"root_id": "root", "nodes": ['
        '{"id": "root", "label": "Atome", "parentId": null, "relation": "", "summary": "Entité $\\frac{A}{Z}$"},'
        '{"id": "c1", "label": "Noyau", "parentId": "root", "relation": "inclut", "summary": "Flèche $\\rightarrow$ $\\vec{F}$"},'
        '{"id": "c2", "label": "Électron tronqué'
    )
    salvaged_mm = _parse_mindmap_json_object(truncated_mindmap)
    assert salvaged_mm is not None
    repaired_mm = validate_and_repair_mindmap_payload(salvaged_mm, fallback_title="Matière")
    assert len(repaired_mm["nodes"]) == 2
    assert r"\frac{A}{Z}" in repaired_mm["nodes"][0]["summary"]
    assert r"\rightarrow" in repaired_mm["nodes"][1]["summary"]

    # 5. Vérifie Nano Banana 3 HD (2K + thinking HIGH) + retry anti-429 sans jamais dégrader sur 2.5-flash-image
    img_calls: list[tuple[str, str | None, str | None]] = []
    monkeypatch.setattr(ca_mod, "_SLIDE_IMAGE_RETRY_DELAYS", (0.0, 0.0))

    async def _fake_generate_google_cloud_image(
        _settings: object,
        model: str,
        _prompt: str,
        **kwargs: object,
    ) -> tuple[bytes, str]:
        img_calls.append(
            (
                model,
                str(kwargs.get("image_size")) if kwargs.get("image_size") is not None else None,
                str(kwargs.get("thinking_level")) if kwargs.get("thinking_level") is not None else None,
            )
        )
        if len(img_calls) <= 2:
            raise ca_mod.ProviderError("Vertex AI : limite de requêtes atteinte (HTTP 429).")
        return (b"\xff\xd8\xff\xe0fake-jpeg", "image/jpeg")

    monkeypatch.setattr(ca_mod, "generate_google_cloud_image", _fake_generate_google_cloud_image)
    img_bytes, img_mime = adapter.generate_slide_image(prompt="Slide chimie", aspect_ratio="16:9")
    assert img_bytes.startswith(b"\xff\xd8\xff")
    assert img_mime == "image/jpeg"
    assert len(img_calls) == 3
    assert all(m == "google/gemini-nano-banana-3" and sz == "2K" and tl == "HIGH" for m, sz, tl in img_calls)
    assert all("2.5-flash-image" not in m for m, _, _ in img_calls)


def test_editorial_prestige_normalizes_html_entities_inside_latex_only() -> None:
    from app.flashback.editorial_prestige import (
        PrestigeCourseMeta,
        PrestigeDocumentBlock,
        compile_prestige_course_html,
    )

    md = (
        "## Intervalles\n\n"
        "Texte R&D et borne $+&infin;$ puis $| x \\in [a; +&infin;[ |$ et `&#8734;`.\n\n"
        "| Intervalle | Inégalité |\n"
        "| --- | --- |\n"
        "| $x \\in [a; +&infin;[$ | $x &ge; a$ |\n\n"
        "$$\n"
        "\\begin{aligned}\n"
        "x &= +&infin; \\\\\n"
        "y &= -&#8734;\n"
        "\\end{aligned}\n"
        "$$\n"
    )
    rendered = compile_prestige_course_html(
        meta=PrestigeCourseMeta(title="Intervalles"),
        documents=[
            PrestigeDocumentBlock(
                doc_id="doc-1",
                position=0,
                doc_kind="generated_section",
                title="Intervalles",
                markdown_content=md,
            )
        ],
    )
    assert r"$x \in [a; +\infty[$" in rendered
    assert r"$x \ge a$" in rendered
    assert r"$+\infty$" in rendered
    assert "&amp;infin;" not in rendered
    assert r"x &amp;= +\infty" in rendered
    assert r"y &amp;= -\infty" in rendered
    assert "R&amp;D" in rendered

