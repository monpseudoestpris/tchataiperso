"""Tests unitaires T2 : routage Vertex auto, OCR hybride, génération de blocs et backup ZIP."""

from __future__ import annotations

import asyncio
import io
import json
import zipfile
from types import SimpleNamespace

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.courses_ingestion import build_courses_backup_zip, extract_uploaded_document, generate_structured_course
from app.courses_router_ai import (
    VERTEX_HUMANITIES_MODEL,
    VERTEX_REASONING_MODEL,
    infer_theme_heuristic,
    route_vertex_model,
)
from app.courses_store import attach_document_to_course, make_block
from app.models import Base, Course, User


def _offline_settings():
    return SimpleNamespace(
        demo_mode=True,
        mistral_api_key=None,
        llm_api_key=None,
        google_api_key=None,
        vertex_api_key=None,
        google_cloud_mode="disabled",
    )


def test_vertex_auto_routing_maths_vs_histoire_and_manual_override():
    settings = _offline_settings()

    route_maths = asyncio.run(
        route_vertex_model(
            settings,
            title="Espaces vectoriels et matrices",
            excerpt="Soit un théorème d'algèbre linéaire sur les matrices inversibles et équations.",
            activity="course",
        )
    )
    assert route_maths["theme"] == "Mathématiques"
    assert route_maths["model"] == VERTEX_REASONING_MODEL

    route_hist = asyncio.run(
        route_vertex_model(
            settings,
            title="La crise de 1929 et le New Deal",
            excerpt="Le krach boursier d'octobre 1929 provoque une grande dépression pendant l'entre-deux-guerres.",
            activity="course",
        )
    )
    assert route_hist["theme"] == "Histoire"
    assert route_hist["model"] == VERTEX_HUMANITIES_MODEL

    route_override = asyncio.run(
        route_vertex_model(
            settings,
            title="La crise de 1929",
            override_model="google/gemini-4-argon",
        )
    )
    assert route_override["model"] == "google/gemini-4-argon"
    assert route_override["router_used"] == "manual"


def test_extract_uploaded_document_text_and_image_fallback():
    settings = _offline_settings()

    res_txt = asyncio.run(
        extract_uploaded_document(
            settings,
            filename="notes.md",
            mime_type="text/markdown",
            content_bytes=b"# Crise de 29\nJeudi noir 24 octobre 1929.",
        )
    )
    assert res_txt["ocr_engine"] == "local_text"
    assert "Jeudi noir" in res_txt["ocr_text"]

    res_img = asyncio.run(
        extract_uploaded_document(
            settings,
            filename="tableau.png",
            mime_type="image/png",
            content_bytes=b"\x89PNG\r\n\x1a\nfake",
        )
    )
    assert res_img["ocr_engine"] == "stored_only"


def test_generate_structured_course_offline_splits_blocks():
    settings = _offline_settings()
    res = asyncio.run(
        generate_structured_course(
            settings,
            title="La crise de 1929",
            source_text="## Origines\nSpéculation boursière.\n\n## Conséquences\nChômage massif et New Deal.",
            source_kind="paste",
            fidelity="faithful",
        )
    )
    assert res["theme"] == "Histoire"
    assert res["model_used"] == VERTEX_HUMANITIES_MODEL
    assert len(res["blocks"]) == 2
    assert res["blocks"][0]["title"] == "Origines"
    assert res["blocks"][1]["title"] == "Conséquences"


def test_backup_zip_contains_all_courses_and_original_binary():
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    db = sessionmaker(bind=engine)()
    user = User(username="bob", password_hash="x", is_admin=False)
    db.add(user)
    db.commit()

    course = Course(
        user_id=user.id,
        title="Physique Quantique",
        theme="Physique-Chimie",
        class_level="L3",
        blocks_json=[make_block("section", title="Postulats", content_markdown="Équation de Schrödinger.")],
    )
    db.add(course)
    db.flush()

    raw_pdf = b"%PDF-1.7 original binary payload 12345"
    attach_document_to_course(
        db,
        course=course,
        user_id=user.id,
        filename="td_quantique.pdf",
        mime_type="application/pdf",
        content_bytes=raw_pdf,
        ocr_text="Texte OCR du TD",
    )
    db.commit()

    zip_bytes = build_courses_backup_zip(db, user.id)
    with zipfile.ZipFile(io.BytesIO(zip_bytes), "r") as zf:
        names = zf.namelist()
        assert "manifest.json" in names
        manifest = json.loads(zf.read("manifest.json"))
        assert manifest["courses_count"] == 1
        pdf_entries = [n for n in names if n.endswith("td_quantique.pdf")]
        assert len(pdf_entries) == 1
        assert zf.read(pdf_entries[0]) == raw_pdf


def test_call_course_llm_retries_on_fast_vertex_after_read_timeout(monkeypatch):
    import httpx
    import app.courses_router_ai as router_ai

    calls: list[dict] = []

    async def fake_post(settings, payload, client=None, provider_label=""):
        calls.append(dict(payload))
        if payload["model"] == router_ai.VERTEX_ROUTER_MODEL:
            return httpx.Response(
                200,
                json={"choices": [{"message": {"content": '{"theme":"Mathématiques","profile":"reasoning","reason":"STEM"}'}}]},
            )
        if len(calls) == 2:
            raise httpx.ReadTimeout("simulated timeout on neon")
        return httpx.Response(200, json={"choices": [{"message": {"content": '{"flashcards": []}'}}]})

    monkeypatch.setattr(router_ai, "has_llm_access", lambda s: True)
    monkeypatch.setattr(router_ai, "post_chat_completion", fake_post)

    settings = SimpleNamespace(demo_mode=False)
    res = asyncio.run(
        router_ai.call_course_llm(
            settings,
            system_prompt="Génère des flashcards",
            user_prompt="Vecteurs",
            title="Vecteurs",
            theme_hint="Mathématiques",
            activity="flashcards",
        )
    )
    assert calls[1]["model"] == router_ai.VERTEX_REASONING_MODEL
    assert calls[1]["reasoning_effort"] == "low"
    assert res["model_used"] == router_ai.VERTEX_FAST_MODEL
    assert "Repli automatique rapide" in res["routing_reason"]


def test_auto_title_and_minimum_two_keywords_always_generated():
    settings = _offline_settings()
    gen = asyncio.run(
        generate_structured_course(
            settings,
            title="Nouveau cours",
            source_text="# Les vecteurs et parallélogrammes\nDeux vecteurs égaux définissent une translation.",
            source_kind="paste",
        )
    )
    assert gen["title"] == "Les vecteurs et parallélogrammes"
    assert len(gen["subthemes"]) >= 2

    gen_empty = asyncio.run(
        generate_structured_course(
            settings,
            title="IMG_20261129",
            source_text="",
            source_kind="topic",
        )
    )
    assert gen_empty["title"] != "IMG_20261129"
    assert len(gen_empty["subthemes"]) >= 2


def test_extract_uploaded_document_strips_nul_bytes_and_detects_magic_pdf():
    settings = _offline_settings()

    res_txt = asyncio.run(
        extract_uploaded_document(
            settings,
            filename="notes.txt",
            mime_type="text/plain",
            content_bytes=b"Chapitre 1\x00 : Les vecteurs\x00 en Seconde",
        )
    )
    assert "\x00" not in res_txt["ocr_text"]
    assert "\x00" not in res_txt["ocr_pages"][0]["markdown"]
    assert "Les vecteurs" in res_txt["ocr_text"]

    # Un PDF envoyé avec un mauvais mime text/plain ne doit pas être décodé comme du texte brut plein de NUL
    res_magic_pdf = asyncio.run(
        extract_uploaded_document(
            settings,
            filename="scan_sans_extension",
            mime_type="text/plain",
            content_bytes=b"%PDF-1.4\x00\x00fake binary pdf stream",
        )
    )
    assert res_magic_pdf["ocr_engine"] != "local_text"
    assert "\x00" not in res_magic_pdf["ocr_text"]


def test_extract_uploaded_image_prioritizes_mistral_ocr_4_1_and_fuses_handwriting_vision(monkeypatch):
    import app.courses_ingestion as ing
    from app.schemas import DocumentAnnotation, DocumentExtraction, ExtractedFigure, ExtractedPage, FigureAnnotation

    called_engines: list[str] = []

    async def fake_mistral_ocr(settings, content, mime_type, page_count=1):
        called_engines.append("mistral")
        return DocumentExtraction(
            model="mistral-ocr-4-1",
            pages=[
                ExtractedPage(
                    index=0,
                    markdown="![img-0.jpeg](img-0.jpeg)\nCourte note manuscrite.",
                    images=[
                        ExtractedFigure(
                            id="img-0.jpeg",
                            annotation=FigureAnnotation(
                                image_type="handwriting",
                                description="Cahier quadrillé avec flèches vectorielles.",
                                visible_text="Relation de Chasles : $\\overrightarrow{AB} + \\overrightarrow{BC} = \\overrightarrow{AC}$",
                            ),
                        )
                    ],
                )
            ],
            annotations=[DocumentAnnotation(title="Cahier Vecteurs", summary="Page manuscrite sur la relation de Chasles.")],
        )

    async def fake_vertex_ocr(settings, content_bytes, mime_type):
        called_engines.append("vertex")
        return "Déchiffrage cursif complet : Soient A, B, C trois points du plan.", "google_vertex:google/gemini-3.8-flash"

    monkeypatch.setattr(ing.providers, "extract_ocr", fake_mistral_ocr)
    monkeypatch.setattr(ing, "_ocr_via_google_vertex", fake_vertex_ocr)
    monkeypatch.setattr(ing, "has_llm_access", lambda s: True)

    class _FakeSecret:
        def get_secret_value(self):
            return "fake-mistral-key"

    settings = SimpleNamespace(demo_mode=False, mistral_api_key=_FakeSecret())
    res = asyncio.run(
        extract_uploaded_document(
            settings,
            filename="cahier_manuscrit.jpg",
            mime_type="image/jpeg",
            content_bytes=b"\xff\xd8\xff\xe0fake_jpeg",
            ocr_mode="auto",
        )
    )
    assert called_engines[0] == "mistral"
    assert "mistral:mistral-ocr-4-1" in res["ocr_engine"]
    assert "Relation de Chasles" in res["ocr_text"]
    assert "Déchiffrage cursif complet" in res["ocr_text"]


