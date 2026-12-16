"""Tests d'intégration hors-ligne de la tranche T3c : Tuteurs SSE, Mindmap, Studio, Vidéo & Maîtrise."""

from __future__ import annotations

import io
import json
from pathlib import Path
import zipfile

from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import select

from app.auth import hash_password
from app.config import Settings
from app.flashback.config_adapter import FlashbackSettingsAdapter
from app.flashback.legacy_clair_migrator import reset_migrator_cache_for_tests
from app.flashback.models import (
    AnchorLocatorKind,
    CourseDocumentKind,
    FbCitationAnchor,
    FbCourse,
    FbCourseDocument,
    FbSubject,
    FbTheme,
)
from app.flashback.models_learning import (
    FbChatMessage,
    FbCommentarySession,
    FbFlashcard,
    FbRecitationSession,
    FbSlideDeck,
)
from app.flashback.routers import (
    chat_router,
    knowledge_router,
    mastery_router,
    studio_router,
    video_router,
)
from app.main import create_app
from app.models import Base, GeneratedImage, Presentation, PresentationSlide, User


def _parse_sse_events(raw_body: str) -> list[tuple[str, dict[str, object]]]:
    events: list[tuple[str, dict[str, object]]] = []
    for block in raw_body.strip().split("\n\n"):
        if not block.strip():
            continue
        ev_name = "message"
        data_str = ""
        for line in block.splitlines():
            if line.startswith("event:"):
                ev_name = line.split(":", 1)[1].strip()
            elif line.startswith("data:"):
                data_str = line.split(":", 1)[1].strip()
        if data_str:
            events.append((ev_name, json.loads(data_str)))
    return events


def _build_test_app_and_seed(tmp_path: Path):
    reset_migrator_cache_for_tests()
    settings = Settings(
        _env_file=None,
        database_url=f"sqlite:///{tmp_path}/t3c.db",
        app_data_dir=str(tmp_path / "appdata"),
        demo_mode=True,
    )
    app = create_app(settings)
    if not getattr(app.state, "flashback_routers_mounted", False):
        app.include_router(chat_router.router)
        app.include_router(knowledge_router.router)
        app.include_router(studio_router.router)
        app.include_router(video_router.router)
        app.include_router(mastery_router.router)

    Base.metadata.create_all(app.state.engine)

    with app.state.sessions() as db:
        admin_boot = User(
            username="admin_boot_t3c",
            password_hash=hash_password("pass-admin-1234"),
            is_admin=True,
        )
        alice = User(
            username="alice_t3c",
            password_hash=hash_password("pass-alice-1234"),
            is_admin=False,
        )
        bob = User(
            username="bob_t3c",
            password_hash=hash_password("pass-bob-1234"),
            is_admin=False,
        )
        db.add_all([admin_boot, alice, bob])
        db.flush()

        subj = FbSubject(user_id=alice.id, name="Physique", color_token="cobalt")
        db.add(subj)
        db.flush()

        theme = FbTheme(
            user_id=alice.id,
            subject_id=subj.id,
            title="Thermodynamique Classique",
            course_mode="standard",
            native_language="fr",
        )
        db.add(theme)
        db.flush()

        course_md = (
            "# Premier Principe de la Thermodynamique\n\n"
            "L'énergie interne $U$ d'un système fermé varie selon $\\Delta U = W + Q$, "
            "où $W$ est le travail échangé et $Q$ le transfert thermique.\n\n"
            "# Second Principe et Entropie\n\n"
            "Pour toute transformation d'un système isolé, l'entropie $S$ vérifie $\\Delta S \\geq 0$ : "
            "c'est l'irréversibilité macroscopique de Clausius."
        )
        course = FbCourse(
            user_id=alice.id,
            theme_id=theme.id,
            title="Principes de la Thermodynamique",
            ocr_markdown=course_md,
            styled_html="<article>Thermodynamique</article>",
            token_estimate=180,
        )
        db.add(course)
        db.flush()

        anc1 = FbCitationAnchor(
            user_id=alice.id,
            theme_id=theme.id,
            course_id=course.id,
            anchor_code="S01-P01",
            locator_kind=AnchorLocatorKind.PDF_PAGE.value,
            page_number=1,
            verbatim_excerpt=(
                "L'énergie interne U d'un système fermé varie selon Delta U = W + Q, "
                "conservation fondamentale de l'énergie."
            ),
        )
        anc2 = FbCitationAnchor(
            user_id=alice.id,
            theme_id=theme.id,
            course_id=course.id,
            anchor_code="S01-P02",
            locator_kind=AnchorLocatorKind.PDF_PAGE.value,
            page_number=2,
            verbatim_excerpt=(
                "L'entropie S d'un système isolé ne peut qu'augmenter (Delta S >= 0) "
                "lors d'une transformation irréversible selon Clausius."
            ),
        )
        video_doc = FbCourseDocument(
            user_id=alice.id,
            course_id=course.id,
            position=0,
            doc_kind=CourseDocumentKind.IMPORTED_SOURCE.value,
            title="Cours vidéo Thermodynamique",
            markdown_content=(
                "[00:00] Introduction aux systèmes thermodynamiques fermés et ouverts.\n"
                "[04:10] Démonstration du premier principe Delta U = W + Q.\n"
                "[08:30] Second principe, entropie de Clausius et machines thermiques.\n"
                "[12:45] Exercice corrigé sur le cycle de Carnot et son rendement."
            ),
        )
        card = FbFlashcard(
            user_id=alice.id,
            theme_id=theme.id,
            course_id=course.id,
            front_markdown="Énoncer le premier principe pour un système fermé.",
            back_markdown=r"$\Delta U = W + Q$",
            stability=5.0,
            difficulty=4.5,
            reps=2,
            fsrs_state="review",
        )
        commentary = FbCommentarySession(
            user_id=alice.id,
            theme_id=theme.id,
            subject_title="Analyse du mémoire de Carnot",
            status="completed",
            score_on_20=16.0,
            score_pct=80.0,
        )
        recitation = FbRecitationSession(
            user_id=alice.id,
            theme_id=theme.id,
            course_id=course.id,
            difficulty_level=5,
            strictness_level=6,
            messages_json=[{"role": "assistant", "content": "Récite le premier principe."}],
            stats_json={"turns": 1},
        )
        db.add_all([anc1, anc2, video_doc, card, commentary, recitation])
        db.commit()
        seed = {
            "alice_id": alice.id,
            "bob_id": bob.id,
            "theme_id": theme.id,
            "course_id": course.id,
            "video_doc_id": video_doc.id,
        }

    return app, settings, seed


def test_t3c_chat_sse_verified_citations_and_persistence(tmp_path: Path) -> None:
    app, settings, seed = _build_test_app_and_seed(tmp_path)
    origin = settings.origins[0]

    with TestClient(app, base_url=origin, headers={"Origin": origin}) as client:
        login = client.post(
            "/api/auth/login",
            json={"username": "alice_t3c", "password": "pass-alice-1234"},
        )
        assert login.status_code == 200

        created = client.post(
            "/api/flashback/chats",
            json={
                "theme_id": seed["theme_id"],
                "persona": "socrates",
                "title": "Révision Entropie",
                "allow_off_course": False,
            },
        )
        assert created.status_code == 201
        session_id = created.json()["id"]

        sse_res = client.post(
            f"/api/flashback/chats/{session_id}/messages",
            json={"question": "Explique l'entropie de Clausius dans un système isolé."},
        )
        assert sse_res.status_code == 200
        assert sse_res.headers["x-accel-buffering"] == "no"
        assert sse_res.headers["x-content-type-options"] == "nosniff"
        assert "no-cache" in sse_res.headers["cache-control"]

        events = _parse_sse_events(sse_res.text)
        event_names = [name for name, _ in events]
        assert "routing" in event_names
        assert "delta" in event_names
        assert event_names[-1] == "verified"

        verified_payload = dict(events[-1][1])
        verified_anchors = verified_payload["verified_anchors"]
        assert isinstance(verified_anchors, list) and len(verified_anchors) >= 1
        assert verified_anchors[0]["anchor_code"] == "S01-P02"
        assert verified_payload["is_absent_from_course"] is False

        # Question hors-sujet -> ABSENT_DU_COURS déterministe
        off_res = client.post(
            f"/api/flashback/chats/{session_id}/messages",
            json={"question": "Quelle est la capitale médiévale des samouraïs japonais ?"},
        )
        assert off_res.status_code == 200
        off_events = _parse_sse_events(off_res.text)
        assert off_events[-1][1]["is_absent_from_course"] is True

        # Vérifie la persistance effective des 4 FbChatMessage (2 user + 2 assistant)
        history = client.get(f"/api/flashback/chats/{session_id}/messages")
        assert history.status_code == 200
        msgs = history.json()["messages"]
        assert len(msgs) == 4
        assert [m["role"] for m in msgs] == ["user", "assistant", "user", "assistant"]
        assert msgs[1]["verified_anchors"][0]["anchor_code"] == "S01-P02"

    with app.state.sessions() as db:
        persisted = list(
            db.scalars(select(FbChatMessage).where(FbChatMessage.session_id == session_id))
        )
        assert len(persisted) == 4


def test_t3c_mindmap_memo_knowledge_search_and_video_chapters(tmp_path: Path) -> None:
    app, settings, seed = _build_test_app_and_seed(tmp_path)
    origin = settings.origins[0]

    with TestClient(app, base_url=origin, headers={"Origin": origin}) as client:
        assert (
            client.post(
                "/api/auth/login",
                json={"username": "alice_t3c", "password": "pass-alice-1234"},
            ).status_code
            == 200
        )

        mm_res = client.post(
            f"/api/flashback/themes/{seed['theme_id']}/mindmap",
            json={"density_level": 3},
        )
        assert mm_res.status_code == 201
        mindmap = mm_res.json()["mindmap"]
        assert mindmap["root_id"] == "root"
        assert len(mindmap["nodes"]) >= 3
        first_version = mindmap["version_id"]

        mm_get = client.get(f"/api/flashback/themes/{seed['theme_id']}/mindmap")
        assert mm_get.status_code == 200
        assert mm_get.json()["mindmap"]["version_id"] == first_version

        memo_res = client.post(f"/api/flashback/themes/{seed['theme_id']}/memo-sheet")
        assert memo_res.status_code == 200
        memo_body = memo_res.json()
        assert memo_body["theme_id"] == seed["theme_id"]
        assert len(memo_body["content_markdown"]) > 30

        search_res = client.get("/api/flashback/knowledge/search", params={"q": "Clausius entropie"})
        assert search_res.status_code == 200
        results = search_res.json()["results"]
        assert len(results) >= 2
        assert results[0]["anchor_code"] == "S01-P02"

        vid_res = client.post(
            f"/api/flashback/video/documents/{seed['video_doc_id']}/chapters"
        )
        assert vid_res.status_code == 200
        vid_payload = vid_res.json()
        assert vid_payload["doc_id"] == seed["video_doc_id"]
        assert len(vid_payload["chapters"]) >= 3
        assert vid_payload["chapters"][0]["start_seconds"] == 0


def test_t3c_studio_podcast_slides_exports_rehearsal_and_clair_bridge(tmp_path: Path) -> None:
    app, settings, seed = _build_test_app_and_seed(tmp_path)
    origin = settings.origins[0]
    fb_settings = FlashbackSettingsAdapter(settings)

    with TestClient(app, base_url=origin, headers={"Origin": origin}) as client:
        assert (
            client.post(
                "/api/auth/login",
                json={"username": "alice_t3c", "password": "pass-alice-1234"},
            ).status_code
            == 200
        )

        # 1. Podcast 2 voix + téléchargement WAV
        pod_res = client.post(f"/api/flashback/studio/themes/{seed['theme_id']}/podcast")
        assert pod_res.status_code == 201
        pod = pod_res.json()
        assert pod["audio_url"] == f"/api/flashback/studio/podcasts/{pod['id']}/audio"
        assert len(pod["dialogue_script"]) >= 2

        wav_res = client.get(pod["audio_url"])
        assert wav_res.status_code == 200
        assert wav_res.headers["x-content-type-options"] == "nosniff"
        assert wav_res.content[:4] == b"RIFF" and wav_res.content[8:12] == b"WAVE"

        # 2. Slides + exports .pptx (ZIP OpenXML valide) & .pdf (%PDF- valide via reportlab)
        deck_res = client.post(
            f"/api/flashback/studio/themes/{seed['theme_id']}/slides",
            json={"slide_style_mode": "notebooklm_visual", "format_kind": "pitch_5m"},
        )
        assert deck_res.status_code == 201
        deck = deck_res.json()
        deck_id = deck["id"]
        assert deck["pptx_url"] == f"/api/flashback/studio/slides/{deck_id}/export.pptx"
        assert deck["pdf_url"] == f"/api/flashback/studio/slides/{deck_id}/export.pdf"
        assert len(deck["slides"]) == 5

        # Simule aussi une image 16:9 générée sur la slide 1 dans derived_storage_dir pour tester l'export et le pont monClair
        img_buf = io.BytesIO()
        Image.new("RGB", (640, 360), "#182232").save(img_buf, format="PNG")
        png_bytes = img_buf.getvalue()
        rel_slide_img = f"{seed['alice_id']}/slides/{deck_id}/slide_1.png"
        full_slide_img = fb_settings.derived_storage_dir / rel_slide_img
        full_slide_img.parent.mkdir(parents=True, exist_ok=True)
        full_slide_img.write_bytes(png_bytes)

        with app.state.sessions() as db:
            deck_row = db.get(FbSlideDeck, deck_id)
            assert deck_row is not None
            updated_slides = list(deck_row.slides_json)
            updated_slides[0] = {
                **updated_slides[0],
                "image_storage_path": rel_slide_img,
                "image_url": f"/api/flashback/studio/slides/{deck_id}/images/1",
            }
            deck_row.slides_json = updated_slides
            db.commit()

        img_res = client.get(f"/api/flashback/studio/slides/{deck_id}/images/1")
        assert img_res.status_code == 200
        assert img_res.headers["x-content-type-options"] == "nosniff"
        assert img_res.content.startswith(b"\x89PNG")

        pptx_res = client.get(deck["pptx_url"])
        assert pptx_res.status_code == 200
        assert pptx_res.headers["x-content-type-options"] == "nosniff"
        with zipfile.ZipFile(io.BytesIO(pptx_res.content), "r") as zf:
            names = set(zf.namelist())
            assert "[Content_Types].xml" in names
            assert "ppt/presentation.xml" in names
            assert "ppt/slides/slide1.xml" in names
            assert "ppt/media/image1.png" in names

        pdf_res = client.get(deck["pdf_url"])
        assert pdf_res.status_code == 200
        assert pdf_res.headers["x-content-type-options"] == "nosniff"
        assert pdf_res.content.startswith(b"%PDF-")

        # 3. Coach Présentation Orale
        reh_res = client.post(
            f"/api/flashback/studio/slides/{deck_id}/rehearsals",
            json={
                "spoken_transcript": (
                    "Bonjour à tous, nous présentons aujourd'hui le premier principe de la "
                    "thermodynamique Delta U égale W plus Q ainsi que l'entropie de Clausius "
                    "pour un système isolé."
                ),
                "duration_seconds": 295,
            },
        )
        assert reh_res.status_code == 201
        reh_body = reh_res.json()
        assert reh_body["evaluation"]["timing_score"] == 95
        assert len(reh_body["jury_questions"]) == 3

        # 4. Pont vers Studio Présentations de monClair
        bridge_res = client.post(
            f"/api/flashback/studio/slides/{deck_id}/export-to-clair-presentations"
        )
        assert bridge_res.status_code == 201
        bridge = bridge_res.json()
        assert bridge["slide_count"] == 5
        pres_id = bridge["presentation_id"]

    with app.state.sessions() as db:
        pres = db.get(Presentation, pres_id)
        assert pres is not None
        assert pres.user_id == seed["alice_id"]
        slides = list(
            db.scalars(
                select(PresentationSlide)
                .where(PresentationSlide.presentation_id == pres.id)
                .order_by(PresentationSlide.position.asc())
            )
        )
        assert len(slides) == 5
        assert slides[0].generated_image_id is not None
        assert slides[0].image_status == "ready"
        gen_img = db.get(GeneratedImage, slides[0].generated_image_id)
        assert gen_img is not None
        copied_upload = settings.app_data_dir.resolve() / "uploads" / gen_img.storage_name
        assert copied_upload.is_file()
        assert copied_upload.read_bytes() == png_bytes


def test_t3c_mastery_overview_and_cross_user_bola_isolation(tmp_path: Path) -> None:
    app, settings, seed = _build_test_app_and_seed(tmp_path)
    origin = settings.origins[0]

    with TestClient(app, base_url=origin, headers={"Origin": origin}) as client:
        # Connexion d'Alice : création de ressources privées + vérification Maîtrise
        assert (
            client.post(
                "/api/auth/login",
                json={"username": "alice_t3c", "password": "pass-alice-1234"},
            ).status_code
            == 200
        )

        overview_res = client.get("/api/flashback/mastery/overview")
        assert overview_res.status_code == 200
        overview = overview_res.json()
        assert overview["total_active_themes"] == 1
        assert overview["total_flashcards"] == 1
        assert overview["total_commentary_sessions"] == 1
        assert overview["total_recitation_sessions"] == 1
        th_metric = overview["themes"][0]
        assert th_metric["commentary_sessions_count"] == 1
        assert th_metric["recitation_sessions_count"] == 1

        chat_id = client.post(
            "/api/flashback/chats",
            json={"theme_id": seed["theme_id"], "persona": "professor"},
        ).json()["id"]
        pod_id = client.post(
            f"/api/flashback/studio/themes/{seed['theme_id']}/podcast"
        ).json()["id"]
        deck_id = client.post(
            f"/api/flashback/studio/themes/{seed['theme_id']}/slides",
            json={"slide_style_mode": "text_dense", "format_kind": "pitch_5m"},
        ).json()["id"]

        # Bascule vers Bob : toutes les ressources d'Alice doivent répondre 404 (zéro fuite BOLA)
        assert (
            client.post(
                "/api/auth/login",
                json={"username": "bob_t3c", "password": "pass-bob-1234"},
            ).status_code
            == 200
        )

        bob_overview = client.get("/api/flashback/mastery/overview").json()
        assert bob_overview["total_active_themes"] == 0
        assert bob_overview["total_commentary_sessions"] == 0
        assert bob_overview["total_recitation_sessions"] == 0

        assert (
            client.get(f"/api/flashback/chats/{chat_id}/messages").status_code == 404
        )
        assert (
            client.post(
                f"/api/flashback/chats/{chat_id}/messages",
                json={"question": "Tentative BOLA"},
            ).status_code
            == 404
        )
        assert (
            client.post(
                f"/api/flashback/themes/{seed['theme_id']}/mindmap",
                json={"density_level": 2},
            ).status_code
            == 404
        )
        assert (
            client.get(f"/api/flashback/themes/{seed['theme_id']}/mindmap").status_code
            == 404
        )
        assert (
            client.get(f"/api/flashback/studio/podcasts/{pod_id}/audio").status_code
            == 404
        )
        assert (
            client.get(f"/api/flashback/studio/slides/{deck_id}/export.pptx").status_code
            == 404
        )
        assert (
            client.get(f"/api/flashback/studio/slides/{deck_id}/export.pdf").status_code
            == 404
        )
        assert (
            client.post(
                f"/api/flashback/studio/slides/{deck_id}/rehearsals",
                json={"spoken_transcript": "Tentative BOLA orale", "duration_seconds": 120},
            ).status_code
            == 404
        )
        assert (
            client.post(
                f"/api/flashback/studio/slides/{deck_id}/export-to-clair-presentations"
            ).status_code
            == 404
        )
        assert (
            client.post(
                f"/api/flashback/video/documents/{seed['video_doc_id']}/chapters"
            ).status_code
            == 404
        )


def test_slide_planner_focus_range_and_batch_continuity() -> None:
    from app.flashback.slide_deck_planner import (
        extract_slide_range_from_focus,
        resolve_slide_count,
    )
    from app.flashback.slide_prompts import build_notebooklm_slides_plan_prompt

    assert extract_slide_range_from_focus("Fais entre 15 et 20 slides sur tout le cours") == (
        15,
        20,
    )
    assert extract_slide_range_from_focus("12 à 18 diapositives") == (12, 18)
    assert extract_slide_range_from_focus("environ 16 slides") == (16, 16)
    assert extract_slide_range_from_focus("seulement la liaison covalente") is None

    low, high = extract_slide_range_from_focus("entre 15 et 20 slides") or (3, 30)
    assert (
        resolve_slide_count(
            format_kind="detailed_lecture",
            min_slides=low,
            max_slides=high,
            course_chars=25_000,
            segment_count=2,
        )
        == 15
    )

    p_first = build_notebooklm_slides_plan_prompt(
        theme_title="Chimie",
        target_count=10,
        language="fr",
        clean_course_markdown="Contenu",
        include_plan_slide=True,
    )
    p_cont = build_notebooklm_slides_plan_prompt(
        theme_title="Chimie",
        target_count=5,
        language="fr",
        clean_course_markdown="Contenu",
        include_plan_slide=False,
    )
    assert "PREMIÈRE SLIDE OBLIGATOIRE" in p_first
    assert "CONTINUITÉ DIRECTE (PAS DE SLIDE DE PLAN)" in p_cont
    assert "PREMIÈRE SLIDE OBLIGATOIRE" not in p_cont


def test_persona_system_instruction_includes_scientific_diagrams_directives() -> None:
    from app.context import SYSTEM_PROMPT
    from app.flashback.context_bundle import CompiledThemeBundle
    from app.flashback.personas_chat import PersonaKind, build_persona_system_instruction
    from app.jarvis_personas import build_jarvis_system_prompt

    bundle = CompiledThemeBundle(
        theme_id="th-1",
        theme_title="Chimie Organique",
        course_mode="standard",
        native_language="fr",
        target_language=None,
        level_used=1,
        total_tokens=120,
        bundle_sha256="abc123",
        context_markdown="Contenu",
        anchors_by_code={},
    )
    tutor_prompt = build_persona_system_instruction(
        persona=PersonaKind.PROFESSOR,
        bundle=bundle,
        profile_xml="<student_profile_data />",
        allow_off_course=True,
    )
    jarvis_prompt = build_jarvis_system_prompt()

    for target in (SYSTEM_PROMPT, tutor_prompt, jarvis_prompt):
        for marker in (
            "clair-lewis",
            "clair-molecule",
            "clair-plot",
            "clair-circuit",
            "clair-geometry",
            "mermaid",
            "clair-svg",
            "\\ce{",
        ):
            assert marker in target
