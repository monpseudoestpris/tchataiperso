from __future__ import annotations

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app import presentation_studio, providers
from app.config import Settings
from app.google_cloud import ProviderError
from app.models import Attachment, Base, Presentation, PresentationSlide, User
from app.presentation_export import build_presentation_pdf_bytes, build_standalone_presentation_html
from app.presentation_studio import (
    PREFERRED_NANO_BANANA_PRO_ID,
    compile_presentation_sources,
    generate_presentation_plan,
    resolve_preferred_image_model,
    stream_render_presentation_images,
    validate_image_model_access,
)


def test_preferred_image_model_prioritizes_nano_banana_pro_and_blocks_non_gcp_google():
    settings_no_gcp = Settings(
        _env_file=None,
        demo_mode=False,
        google_cloud_mode="disabled",
        llm_api_key="test-openrouter-placeholder",
    )
    # Sans Google Cloud actif, google/gemini-3-pro-image doit être refusé (aucune fuite OpenRouter)
    with pytest.raises(HTTPException) as exc_info:
        validate_image_model_access(settings_no_gcp, PREFERRED_NANO_BANANA_PRO_ID)
    assert exc_info.value.status_code == 503

    settings_gcp = Settings(
        _env_file=None,
        demo_mode=False,
        google_cloud_mode="gemini_api",
        google_api_key="test-google-placeholder",
    )
    assert resolve_preferred_image_model(settings_gcp, None) == PREFERRED_NANO_BANANA_PRO_ID
    validate_image_model_access(settings_gcp, PREFERRED_NANO_BANANA_PRO_ID)


@pytest.mark.anyio
async def test_multi_source_isolation_and_end_to_end_demo_render_pdf_html(tmp_path):
    upload_dir = tmp_path / "uploads"
    upload_dir.mkdir(parents=True, exist_ok=True)
    engine = create_engine(f"sqlite:///{tmp_path / 'engine.db'}")
    sessions = sessionmaker(engine, expire_on_commit=False)
    Base.metadata.create_all(engine)

    with sessions() as db:
        alice = User(username="alice", password_hash="x", is_admin=True, active=True)
        bob = User(username="bob", password_hash="x", is_admin=False, active=True)
        db.add_all([alice, bob])
        db.flush()
        bob_att = Attachment(
            user_id=bob.id,
            filename="secret_bob.pdf",
            mime_type="application/pdf",
            size=100,
            storage_name="bob-1",
            extracted_text="Confidentiel Bob",
        )
        alice_att = Attachment(
            user_id=alice.id,
            filename="rapport_alice.pdf",
            mime_type="application/pdf",
            size=120,
            storage_name="alice-1",
            extracted_text="Croissance annuelle +38% sur le segment cloud souverain.",
        )
        db.add_all([bob_att, alice_att])
        db.commit()
        alice_id, bob_att_id, alice_att_id = alice.id, bob_att.id, alice_att.id

    with sessions() as db:
        # Isolation inter-utilisateurs stricte
        with pytest.raises(HTTPException) as forbidden:
            compile_presentation_sources(db, user_id=alice_id, attachment_ids=[bob_att_id])
        assert forbidden.value.status_code == 404

        corpus, metas = compile_presentation_sources(
            db,
            user_id=alice_id,
            prompt="Synthèse Comité",
            text_blocks=[{"title": "Mémo", "content": "Priorité à la marge opérationnelle."}],
            attachment_ids=[alice_att_id],
        )
        assert "Croissance annuelle +38%" in corpus
        assert "Priorité à la marge opérationnelle" in corpus
        assert len(metas) == 2

    settings = Settings(_env_file=None, demo_mode=True, app_data_dir=tmp_path)
    plan = await generate_presentation_plan(
        settings,
        prompt="Synthèse Comité Exécutif",
        corpus=corpus,
        render_mode="visual_deck",
        deck_format="detailed",
        length_preset="short",
        style_preset="executive_keynote",
    )
    assert len(plan["slides"]) >= 4

    with sessions() as db:
        pres = Presentation(
            user_id=alice_id,
            title=plan["title"],
            subtitle=plan["subtitle"],
            render_mode="visual_deck",
            deck_format="detailed",
            length_preset="short",
            style_preset="executive_keynote",
            visual_bible=plan["visual_bible"],
            sources_meta=metas,
        )
        db.add(pres)
        db.flush()
        for idx, s in enumerate(plan["slides"]):
            db.add(
                PresentationSlide(
                    presentation_id=pres.id,
                    position=idx,
                    slide_type=s["slide_type"],
                    title=s["title"],
                    subtitle=s["subtitle"],
                    category=s["category"],
                    content_json=s["content_json"],
                    speaker_notes=s["speaker_notes"],
                    image_prompt=s["image_prompt"],
                )
            )
        db.commit()
        pres_id = pres.id

    events = [
        ev
        async for ev in stream_render_presentation_images(
            settings, sessions, upload_dir, user_id=alice_id, presentation_id=pres_id
        )
    ]
    assert any(e["type"] == "slide_ready" for e in events)
    assert events[-1]["type"] == "done"
    assert events[-1]["presentation"]["status"] == "ready"
    assert events[-1]["presentation"]["ready_images_count"] == len(plan["slides"])

    with sessions() as db:
        loaded = db.get(Presentation, pres_id)
        assert loaded is not None
        _ = loaded.slides
        for sl in loaded.slides:
            _ = sl.generated_image
        pdf_bytes = build_presentation_pdf_bytes(loaded, upload_dir)
        assert pdf_bytes.startswith(b"%PDF-")
        html_offline = build_standalone_presentation_html(loaded, upload_dir, inline_images=True)
        assert "data:image/png;base64," in html_offline
        assert "localStorage" in html_offline


@pytest.mark.anyio
async def test_google_image_slides_sequence_and_auto_retry_on_429_and_empty_candidate(tmp_path, monkeypatch):
    """Vérifie que les dernières slides victimes d'un HTTP 429 Vertex AI ou d'une réponse vide sont automatiquement retentées."""
    monkeypatch.setattr(presentation_studio, "_RETRY_BACKOFF_SCALE", 0.0)
    upload_dir = tmp_path / "uploads_retry"
    upload_dir.mkdir(parents=True, exist_ok=True)
    engine = create_engine(f"sqlite:///{tmp_path / 'retry.db'}")
    sessions = sessionmaker(engine, expire_on_commit=False)
    Base.metadata.create_all(engine)

    with sessions() as db:
        user = User(username="alice_gcp", password_hash="x", is_admin=True, active=True)
        db.add(user)
        db.flush()
        pres = Presentation(
            user_id=user.id,
            title="Test Quota 6 Slides",
            image_model=PREFERRED_NANO_BANANA_PRO_ID,
            render_mode="visual_deck",
        )
        db.add(pres)
        db.flush()
        for idx in range(6):
            db.add(
                PresentationSlide(
                    presentation_id=pres.id,
                    position=idx,
                    slide_type="bullets",
                    title=f"Slide {idx + 1}",
                    image_prompt=f"Visual for slide {idx + 1}",
                )
            )
        db.commit()
        user_id, pres_id = user.id, pres.id

    settings = Settings(
        _env_file=None,
        demo_mode=False,
        google_cloud_mode="gemini_api",
        google_api_key="test-google-placeholder",
        app_data_dir=tmp_path,
    )

    attempts_by_prompt: dict[str, int] = {}
    in_flight = 0
    max_in_flight = 0
    valid_png = (
        b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
        b"\x08\x02\x00\x00\x00\x90wS\xde\x00\x00\x00\x0cIDATx\x9cc\xf8\xcf\xc0"
        b"\x00\x00\x03\x01\x01\x00\xc9\xfe\x92\xef\x00\x00\x00\x00IEND\xaeB`\x82"
    )

    async def fake_generate_image(_settings, prompt, aspect_ratio, _neg, *, model, **_kw):
        nonlocal in_flight, max_in_flight
        assert aspect_ratio == "16:9"
        # Bascule voulue (ADR-0013) : Nano Banana Pro, puis Nano Banana 2 après un HTTP 429
        assert model in {PREFERRED_NANO_BANANA_PRO_ID, presentation_studio.FALLBACK_NANO_BANANA_2_ID}
        in_flight += 1
        max_in_flight = max(max_in_flight, in_flight)
        await presentation_studio.asyncio.sleep(0.002)
        in_flight -= 1

        count = attempts_by_prompt.get(prompt, 0) + 1
        attempts_by_prompt[prompt] = count
        # Simuler exactement le scénario signalé : les slides 5 et 6 échouent au 1er essai (429 + image vide)
        if "#5," in prompt and count <= 2:
            raise ProviderError("Google Cloud (Vertex AI Images) : limite de requêtes atteinte ; réessayez plus tard (HTTP 429).")
        if "#6," in prompt and count == 1:
            raise ProviderError("Google Cloud (Vertex AI Images) n'a pas renvoyé d'image.")
        return valid_png, "image/png"

    monkeypatch.setattr(providers, "generate_image", fake_generate_image)

    events = [
        ev
        async for ev in stream_render_presentation_images(
            settings, sessions, upload_dir, user_id=user_id, presentation_id=pres_id
        )
    ]

    # Séquencement strict (max_in_flight == 1) pour protéger le quota burst Google Cloud
    assert max_in_flight == 1
    assert any(ev.get("type") == "status" and ev.get("stage") == "retrying" for ev in events)
    done_ev = events[-1]
    assert done_ev["type"] == "done"
    assert done_ev["presentation"]["ready_images_count"] == 6
    assert all(s["image_status"] == "ready" and s["image_url"] for s in done_ev["presentation"]["slides"])

