"""Tests unitaires T3 : activités pédagogiques, Page Blanche, 5 Profs IA et recherche transversale."""

from __future__ import annotations

import asyncio
from types import SimpleNamespace

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.courses_activities import (
    evaluate_blank_page,
    evaluate_erroneous_text_submission,
    generate_course_activity,
)
from app.courses_search import build_cross_course_context, search_courses_hybrid
from app.courses_store import attach_document_to_course, make_block
from app.courses_tutors import TUTOR_PERSONAS, reply_as_tutor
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


def test_all_activity_kinds_generate_valid_payloads_offline():
    settings = _offline_settings()
    md = "## Jeudi Noir\nLe 24 octobre 1929 marque le krach de Wall Street.\n\n## New Deal\nRoosevelt lance le New Deal en 1933."

    for kind in ("flashcards", "quiz", "cloze", "qa", "mindmap", "erroneous_text", "cheatsheet", "mock_exam", "podcast"):
        res = asyncio.run(
            generate_course_activity(
                settings,
                course_title="La crise de 1929",
                course_markdown=md,
                theme="Histoire",
                kind=kind,
                count=5,
                difficulty="medium",
            )
        )
        assert isinstance(res["payload"], dict)
        assert res["model_used"]

    bp = asyncio.run(
        evaluate_blank_page(
            settings,
            course_title="La crise de 1929",
            course_markdown=md,
            theme="Histoire",
            student_text="En octobre 1929 a lieu le krach de Wall Street, puis Roosevelt lance le New Deal.",
        )
    )
    assert 0 <= bp["evaluation"]["score_pct"] <= 100

    err_eval = asyncio.run(
        evaluate_erroneous_text_submission(
            settings,
            course_title="La crise de 1929",
            theme="Histoire",
            erroneous_payload={
                "erroneous_text": "Le krach a eu lieu en 1939.",
                "errors": [{"wrong_excerpt": "1939", "correction": "1929", "explanation": "Octobre 1929"}],
            },
            student_correction="C'est en 1929 et pas 1939.",
        )
    )
    assert err_eval["evaluation"]["score_pct"] == 100.0


def test_all_five_tutor_personas_reply():
    settings = _offline_settings()
    assert set(TUTOR_PERSONAS.keys()) == {"feynman", "socrates", "naive_student", "explainer", "coach"}
    for persona in TUTOR_PERSONAS:
        res = asyncio.run(
            reply_as_tutor(
                settings,
                persona=persona,
                course_title="Algèbre linéaire",
                course_markdown="Une matrice inversible a un déterminant non nul.",
                theme="Mathématiques",
                history=[],
                user_message="Explique-moi le déterminant",
            )
        )
        assert res["persona"] == persona
        assert res["reply"]


def test_hybrid_search_and_cross_course_revision_context():
    settings = _offline_settings()
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    db = sessionmaker(bind=engine)()
    user = User(username="claire", password_hash="x", is_admin=False)
    db.add(user)
    db.commit()

    c1 = Course(
        user_id=user.id,
        title="Entre-deux-guerres",
        theme="Histoire",
        class_level="Terminale",
        blocks_json=[make_block("section", title="Crise de 29", content_markdown="La crise de 29 débute à Wall Street.")],
    )
    c2 = Course(
        user_id=user.id,
        title="Macroéconomie keynésienne",
        theme="Économie & Finance",
        class_level="L1 Éco",
        blocks_json=[make_block("section", title="Relance", content_markdown="Politique budgétaire après le krach.")],
    )
    c3 = Course(
        user_id=user.id,
        title="Botanique",
        theme="SVT & Biologie",
        blocks_json=[make_block("section", title="Chlorophylle", content_markdown="Photosynthèse.")],
    )
    db.add_all([c1, c2, c3])
    db.flush()

    attach_document_to_course(
        db,
        course=c2,
        user_id=user.id,
        filename="keynes_1929.pdf",
        mime_type="application/pdf",
        content_bytes=b"%PDF-fake",
        ocr_text="Suite à la crise de 29, Keynes propose la relance par la demande.",
    )
    db.commit()

    search_res = asyncio.run(search_courses_hybrid(db, settings, user_id=user.id, query="crise de 29"))
    found_ids = [r["course_id"] for r in search_res["results"]]
    assert c1.id in found_ids
    assert c2.id in found_ids
    assert c3.id not in found_ids

    ctx = build_cross_course_context(db, user_id=user.id, course_ids=found_ids, query="crise de 29")
    assert ctx["course_count"] == 2
    assert "Wall Street" in ctx["markdown"]
    assert "Keynes" in ctx["markdown"]


def test_build_slide_image_prompt_anchors_deck_topic_and_string_bullets_against_offtopic_drift():
    from app.models import Presentation, PresentationSlide
    from app.presentation_studio import build_slide_image_prompt

    pres = Presentation(
        user_id="u1",
        title="Vecteurs en Seconde",
        subtitle="Mathématiques · Géométrie vectorielle",
        render_mode="visual_deck",
        style_preset="notebook_editorial",
        language="fr",
    )
    slide = PresentationSlide(
        presentation_id="p1",
        position=4,
        slide_type="bullets",
        title="Les pièges à éviter",
        subtitle="",
        category="Mathématiques",
        content_json={
            "bullets": [
                "Confondre direction (la droite) et sens (nord ou sud)",
                "Inverser les lettres dans le parallélogramme ABCD",
                "Formule des coordonnées : x_B - x_A (second point moins premier)",
            ]
        },
        speaker_notes="Attention à ne pas confondre AI = IB et l'égalité vectorielle.",
        image_prompt="Schéma vectoriel comparant direction et sens sur deux droites parallèles.",
    )
    prompt = build_slide_image_prompt(pres, slide)
    assert "Vecteurs en Seconde" in prompt
    assert "Confondre direction" in prompt
    assert "x_B - x_A" in prompt
    assert "STRICT FIDELITY RULE" in prompt




def test_run_recitation_turn_calls_course_llm_with_topic_routing_and_returns_real_llm_payload(monkeypatch):
    from app import courses_recite

    captured: dict = {}

    async def fake_call_course_llm(settings, **kwargs):
        captured.update(kwargs)
        return {
            "content": (
                '{"verdict": "ok", "score_pct": 94, "current_topic": "Coordonnées de AB", '
                '"validated_topic": "Direction et sens", "question_style": "open", "missing_points": [], '
                '"reply": "Très bien ! Maintenant, que sais-tu sur le calcul des coordonnées d\'un vecteur $\\\\overrightarrow{AB}$ ?"}'
            ),
            "model_used": "google/gemini-4-neon",
            "title": "Vecteurs",
            "theme": "Mathématiques",
            "subthemes": ["Vecteurs", "Coordonnées"],
            "routing_reason": "Routage auto Maths -> Gemini 4 Neon",
            "offline_fallback": False,
        }

    monkeypatch.setattr(courses_recite, "call_course_llm", fake_call_course_llm)
    res = asyncio.run(
        courses_recite.run_recitation_turn(
            _offline_settings(),
            course_title="Vecteurs",
            course_markdown="# Vecteurs\nDirection, sens, norme et coordonnées.",
            theme="Mathématiques",
            history=[],
            user_message="La direction c'est la droite et le sens c'est l'orientation sur cette droite.",
            difficulty_level=8,
            strictness_level=7,
            action="answer",
            validated_topics=[],
            current_topic="Direction et sens",
        )
    )
    assert captured["activity"] == "reciter"
    assert captured["theme_hint"] == "Mathématiques"
    assert captured["title"] == "Vecteurs"
    assert res["model_used"] == "google/gemini-4-neon"
    assert res["verdict"] == "ok"
    assert res["validated_topic"] == "Direction et sens"
    assert res["question_style"] == "open"
    assert "coordonnées" in res["reply"].lower()



def test_extract_json_object_preserves_latex_commands_like_neq_frac_times_vec():
    from app.courses_router_ai import extract_json_object

    # Simule un LLM qui oublie de doubler les backslashes LaTeX dans un JSON
    raw = (
        '{"reply": "Bonjour !\\n\\nLorsque $A \\neq B$ ($x \\ne 0$, $x \\notin \\mathbb{R}$, $\\neg P$), '
        'calcule $\\frac{1}{2} \\times \\overrightarrow{AB} + \\vec{u} + \\bm{v}$ '
        'avec $\\beta \\rightarrow 0$, $\\tilde{x} \\rightleftharpoons \\underline{y}$, '
        '$\\bigcup_{i=1}^{n} A_i$, $\\begin{pmatrix} 1 \\\\ 2 \\end{pmatrix}$ et \\u00e9."}'
    )
    parsed = extract_json_object(raw)
    reply = parsed["reply"]
    assert "Bonjour !\n\nLorsque" in reply
    assert r"$A \neq B$" in reply
    assert r"$x \ne 0$" in reply
    assert r"\notin \mathbb{R}" in reply
    assert r"\neg P" in reply
    assert r"\frac{1}{2}" in reply
    assert r"\times" in reply
    assert r"\overrightarrow{AB}" in reply
    assert r"\vec{u}" in reply
    assert r"\bm{v}" in reply
    assert r"\beta \rightarrow 0" in reply
    assert r"\tilde{x} \rightleftharpoons \underline{y}" in reply
    assert r"\bigcup_{i=1}^{n}" in reply
    assert r"\begin{pmatrix}" in reply
    assert "é." in reply
