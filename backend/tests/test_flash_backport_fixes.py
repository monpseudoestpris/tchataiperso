"""Tests de régression pour les correctifs rétro-portés depuis Projets_Oscar/flash.

Couvre :
1. Studio Images : transmission de `style_keywords` sur `POST /api/images`, renforcement
   monochrome strict (`noir et blanc`, `noir & blanc`, `monochrome`, `n&b`), préservation du
   prompt utilisateur en base, et directive monochrome dans `improve_image_prompt`.
2. Studio Cours (`dual_theme_linker`) : zéro rattachement inter-matières dans
   `_get_or_create_theme` et `ensure_course_dual_themes_local`, seuil `>= 2` mots métier.
3. Studio Cours (`course_builder`) : génération des prompts d'illustrations strictement en français.
"""

from __future__ import annotations

import asyncio
import base64
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
import httpx
import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

from app import providers, providers_images
from app.auth import hash_password
from app.config import Settings
from app.flashback.course_builder import build_section_prompt
from app.flashback.dual_theme_linker import ensure_course_dual_themes_local, resolve_or_create_theme
from app.flashback.models import (
    Course,
    CourseGenerationSession,
    CourseMode,
    CourseThemeLink,
    Subject,
    Theme,
)
from app.main import create_app
from app.models import Base, User
from app.routers.images import _apply_image_style_keywords

_MINIMAL_PNG = (
    b"\x89PNG\r\n\x1a\n"
    b"\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x02\x00\x00\x00\x90wS\xde"
    b"\x00\x00\x00\x0cIDATx\x9cc\xf8\xcf\xc0\x00\x00\x03\x01\x01\x00\xc9\xfe\x92\xef"
    b"\x00\x00\x00\x00IEND\xaeB`\x82"
)


@pytest.mark.parametrize(
    "kw",
    [
        "noir et blanc",
        "Noir & Blanc",
        "black and white",
        "black & white",
        "monochrome",
        "N&B",
    ],
)
def test_apply_image_style_keywords_enforces_strict_monochrome(kw: str) -> None:
    result = _apply_image_style_keywords("Un chat sur un toit à Paris", kw)
    assert f"Style et ambiance obligatoires : {kw}." in result
    assert "Strict black and white monochrome image, grayscale only, zero color." in result


def test_apply_image_style_keywords_non_monochrome_and_empty_prompt() -> None:
    styled = _apply_image_style_keywords("Un phare breton", "aquarelle, cinématographique")
    assert styled == "Un phare breton. Style et ambiance obligatoires : aquarelle, cinématographique."
    assert "grayscale only" not in styled

    # Actions sans prompt (ex. remove_background) ne doivent pas être polluées par style_keywords
    assert _apply_image_style_keywords("", "noir et blanc") == ""
    assert _apply_image_style_keywords("Un phare", None) == "Un phare"
    assert _apply_image_style_keywords("Un phare", "   ") == "Un phare"


def test_create_studio_image_forwards_style_keywords_and_keeps_clean_db_prompt(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    db_url = f"sqlite:///{tmp_path / 'images.db'}"
    seed_engine = create_engine(db_url)
    Base.metadata.create_all(seed_engine)
    with sessionmaker(bind=seed_engine)() as seed_db:
        seed_db.add(
            User(
                id="user-img-1",
                username="tester",
                password_hash=hash_password("SecretPassword123!"),
                is_admin=True,
                active=True,
            )
        )
        seed_db.commit()
    seed_engine.dispose()

    settings = Settings(
        _env_file=None,
        database_url=db_url,
        app_data_dir=tmp_path / "data",
        finance_data_dir=tmp_path / "finance",
        brain_data_dir=tmp_path / "brain",
        demo_mode=False,
        ideogram_api_key="test-ideogram-key",
        cors_origins="http://testserver",
    )
    app = create_app(settings)
    captured: dict[str, Any] = {}

    async def _fake_generate_image(
        _settings: Any,
        prompt: str,
        aspect_ratio: str,
        negative_prompt: str | None = None,
        *,
        model: str = "ideogram",
        **kwargs: Any,
    ) -> tuple[bytes, str]:
        captured["prompt"] = prompt
        captured["aspect_ratio"] = aspect_ratio
        captured["negative_prompt"] = negative_prompt
        captured["model"] = model
        return _MINIMAL_PNG, "image/png"

    monkeypatch.setattr(providers, "generate_image", _fake_generate_image)

    with TestClient(app, base_url="http://testserver", headers={"Origin": "http://testserver"}) as client:
        login = client.post("/api/auth/login", json={"username": "tester", "password": "SecretPassword123!"})
        assert login.status_code == 200, login.text

        resp = client.post(
            "/api/images",
            json={
                "prompt": "Un portrait de jazzman",
                "aspect_ratio": "1:1",
                "style_keywords": "noir et blanc, argentique",
                "model": "ideogram-4-5",
            },
        )
        assert resp.status_code == 201, resp.text
        data = resp.json()
        # Le prompt stocké en base reste le prompt utilisateur propre
        assert data["prompt"] == "Un portrait de jazzman"
        # Le prompt envoyé au modèle inclut style_keywords + renforcement N&B strict
        assert "Style et ambiance obligatoires : noir et blanc, argentique." in captured["prompt"]
        assert "Strict black and white monochrome image, grayscale only, zero color." in captured["prompt"]

        # Vérifier qu'une action sans prompt (remove_background) n'injecte pas style_keywords
        captured.clear()
        b64_png = base64.b64encode(_MINIMAL_PNG).decode("ascii")
        resp_rm = client.post(
            "/api/images",
            json={
                "prompt": "",
                "aspect_ratio": "1:1",
                "style_keywords": "noir et blanc",
                "model": "ideogram-4-5",
                "edit_action": "remove_background",
                "reference_image_data": f"data:image/png;base64,{b64_png}",
            },
        )
        assert resp_rm.status_code == 201, resp_rm.text
        assert captured["prompt"] == ""


def test_improve_image_prompt_adds_monochrome_guard(monkeypatch: pytest.MonkeyPatch) -> None:
    settings = Settings(
        _env_file=None,
        demo_mode=False,
        llm_api_key="test-llm-key",
    )
    captured_messages: list[dict[str, Any]] = []

    async def _fake_post_chat_completion(_settings: Any, payload: dict[str, Any], **_kwargs: Any) -> httpx.Response:
        captured_messages.extend(payload.get("messages") or [])
        return httpx.Response(
            200,
            json={"choices": [{"message": {"content": "Portrait argentique en noir et blanc très contrasté."}}]},
        )

    monkeypatch.setattr(providers_images, "post_chat_completion", _fake_post_chat_completion)
    monkeypatch.setattr(providers_images, "should_route_to_google_cloud", lambda *_a, **_kw: False)

    improved = asyncio.run(
        providers_images.improve_image_prompt(
            settings,
            "openai/gpt-4o-mini",
            "Un violoniste sous la pluie",
            style_keywords="noir & blanc",
        )
    )
    assert "noir et blanc" in improved.lower()
    system_prompt = captured_messages[0]["content"]
    assert "CONTRAINTE CHROMATIQUE ABSOLUE" in system_prompt
    assert "zéro couleur" in system_prompt


def test_dual_theme_linker_blocks_cross_subject_reuse_and_weak_secondary(tmp_path: Path) -> None:
    engine = create_engine(f"sqlite:///{tmp_path / 'linker.db'}")
    Base.metadata.create_all(engine)
    SessionLocal = sessionmaker(bind=engine)

    with SessionLocal() as db:
        user = User(
            id="u-linker",
            username="eleve",
            password_hash=hash_password("SecretPassword123!"),
            is_admin=False,
            active=True,
        )
        db.add(user)
        subj_math = Subject(id="s-math", user_id=user.id, name="Mathématiques")
        subj_hist = Subject(id="s-hist", user_id=user.id, name="Histoire")
        db.add_all([subj_math, subj_hist])
        db.flush()

        # Thème "Fonctions" existant en Mathématiques
        th_math = resolve_or_create_theme(
            db,
            user_id=user.id,
            subject_id=subj_math.id,
            title="Fonctions",
            course_mode=CourseMode.STANDARD.value,
            native_language="fr",
            target_language=None,
        )
        # Même titre dans une autre matière -> DOIT créer un nouveau thème dans Histoire (pas réutiliser Maths)
        th_hist = resolve_or_create_theme(
            db,
            user_id=user.id,
            subject_id=subj_hist.id,
            title="Fonctions",
            course_mode=CourseMode.STANDARD.value,
            native_language="fr",
            target_language=None,
        )
        assert th_hist.id != th_math.id
        assert th_hist.subject_id == subj_hist.id

        # Thème secondaire dans une autre matière partageant pourtant des mots-clés
        th_hist_overlap = Theme(
            id="t-hist-overlap",
            user_id=user.id,
            subject_id=subj_hist.id,
            title="Analyse dérivée quadratique",
            course_mode=CourseMode.STANDARD.value,
            native_language="fr",
        )
        # Thème dans la même matière mais avec seulement des stop-words / < 2 mots métier
        th_math_weak = Theme(
            id="t-math-weak",
            user_id=user.id,
            subject_id=subj_math.id,
            title="Introduction générale du chapitre",
            course_mode=CourseMode.STANDARD.value,
            native_language="fr",
        )
        db.add_all([th_hist_overlap, th_math_weak])
        db.flush()

        course = Course(
            id="c-1",
            user_id=user.id,
            theme_id=th_math.id,
            title="Introduction dérivée quadratique",
            ocr_markdown="Étude de la dérivée quadratique et paraboles dans ce chapitre.",
            course_mode=CourseMode.STANDARD.value,
            native_language="fr",
        )
        db.add(course)
        db.flush()

        linked_ids = ensure_course_dual_themes_local(db, user_id=user.id, course=course)
        # Aucun thème secondaire ne doit être attaché (ni cross-subject, ni overlap < 2)
        assert linked_ids == [th_math.id]

        # Ajout d'un thème dans la MÊME matière partageant >= 2 mots métier ("dérivée", "quadratique")
        th_math_strong = Theme(
            id="t-math-strong",
            user_id=user.id,
            subject_id=subj_math.id,
            title="Dérivée et fonction quadratique",
            course_mode=CourseMode.STANDARD.value,
            native_language="fr",
        )
        db.add(th_math_strong)
        db.flush()

        linked_ids_2 = ensure_course_dual_themes_local(db, user_id=user.id, course=course)
        assert linked_ids_2 == [th_math.id, th_math_strong.id]

        links = db.scalars(select(CourseThemeLink).where(CourseThemeLink.course_id == course.id)).all()
        assert {lnk.theme_id for lnk in links} == {th_math.id, th_math_strong.id}


def test_course_builder_section_prompt_requests_french_illustration() -> None:
    session = CourseGenerationSession(
        id="sess-1",
        user_id="u-1",
        topic="La photosynthèse",
        native_language="fr",
        expertise_level="lycee",
        course_mode=CourseMode.STANDARD.value,
    )
    part = {"title": "Phase claire", "objective": "Comprendre l'ATP", "key_points": ["Photons", "Chlorophylle"]}
    prompt = build_section_prompt(
        session=session,
        part_index=0,
        part=part,
        outline={"title": "La photosynthèse", "parts": [part]},
        prior_summaries=[],
        hobbies=(),
        tastes="",
    )
    assert "EN FRANÇAIS" in prompt
    assert "strictement en français" in prompt
    assert "en anglais" not in prompt
