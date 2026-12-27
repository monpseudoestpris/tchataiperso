"""Tests du composant « Synthèse Vrai / Faux (20 questions) » sur Gemini 4 Neon High."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from app.auth import hash_password
from app.config import Settings
from app.flashback.ai.clair_adapter import ClairAiAdapter
from app.flashback.ai.contracts import GenerationRequest, GenerationResult, ModelRouteDecision
from app.flashback.config_adapter import FlashbackSettingsAdapter
from app.flashback.legacy_clair_migrator import reset_migrator_cache_for_tests
from app.flashback.models import FbCourse, FbSubject, FbTheme, UserProfile
from app.flashback.routers import knowledge_router
from app.flashback.synthesis_tf_engine import (
    NEON_HIGH_THINKING_BUDGET,
    build_neon_high_route,
    generate_theme_synthesis_tf,
)
from app.main import create_app
from app.models import Base, User
from app.offline_mode import set_offline_mode


def _seed(tmp_path: Path, *, demo_mode: bool = True):
    reset_migrator_cache_for_tests()
    settings = Settings(
        _env_file=None,
        database_url=f"sqlite:///{tmp_path}/synth_tf.db",
        app_data_dir=str(tmp_path / "appdata"),
        demo_mode=demo_mode,
    )
    app = create_app(settings)
    if not getattr(app.state, "flashback_routers_mounted", False):
        app.include_router(knowledge_router.router)
    Base.metadata.create_all(app.state.engine)

    with app.state.sessions() as db:
        admin = User(username="admin_stf", password_hash=hash_password("pass-admin-1234"), is_admin=True)
        alice = User(username="alice_stf", password_hash=hash_password("pass-alice-1234"), is_admin=False)
        bob = User(username="bob_stf", password_hash=hash_password("pass-bob-1234"), is_admin=False)
        db.add_all([admin, alice, bob])
        db.flush()

        db.add(UserProfile(user_id=alice.id, native_language="fr", hobbies=["Sport"], interests=["SVT"], tastes=""))
        subj = FbSubject(user_id=alice.id, name="SVT", color_token="emerald")
        db.add(subj)
        db.flush()

        theme = FbTheme(user_id=alice.id, subject_id=subj.id, title="Métabolisme cellulaire")
        db.add(theme)
        db.flush()

        db.add(
            FbCourse(
                user_id=alice.id,
                theme_id=theme.id,
                title="Photosynthèse et respiration",
                ocr_markdown=(
                    "# Photosynthèse\n\n"
                    "Les cellules chlorophylliennes réalisent la photosynthèse à la lumière, "
                    "et la respiration cellulaire jour et nuit dans les mitochondries.\n"
                ),
            )
        )
        db.commit()
        return app, theme.id, alice.id


def _login(client: TestClient, username: str, password: str) -> None:
    resp = client.post(
        "/api/auth/login",
        json={"username": username, "password": password},
        headers={"Origin": "http://localhost:3001"},
    )
    assert resp.status_code == 200, resp.text


def _client(app) -> TestClient:
    return TestClient(app, base_url="http://localhost:3001", headers={"Origin": "http://localhost:3001"})


def test_synthesis_tf_progressive_20_questions_and_bola(tmp_path: Path) -> None:
    app, theme_id, _alice_id = _seed(tmp_path, demo_mode=True)
    with _client(app) as client:
        _login(client, "alice_stf", "pass-alice-1234")

        empty = client.get(f"/api/flashback/themes/{theme_id}/synthesis-tf")
        assert empty.status_code == 200
        assert empty.json()["by_difficulty"] == {}

        # Génère les 4 lots (5 -> 10 -> 15 -> 20) pour "exigeant"
        for batch in range(1, 5):
            gen = client.post(
                f"/api/flashback/themes/{theme_id}/synthesis-tf",
                json={"difficulty": "exigeant", "batch_index": batch},
            )
            assert gen.status_code == 200, gen.text
            body = gen.json()
            qs = body["by_difficulty"]["exigeant"]["questions"]
            assert len(qs) == batch * 5
            assert body["by_difficulty"]["exigeant"]["reasoning_effort"] == "high"
            assert body["by_difficulty"]["exigeant"]["model_id"] == "google/gemini-helium"

        full = client.get(f"/api/flashback/themes/{theme_id}/synthesis-tf")
        assert full.status_code == 200
        ex_qs = full.json()["by_difficulty"]["exigeant"]["questions"]
        assert len(ex_qs) == 20
        assert len({q["statement"] for q in ex_qs}) == 20
        true_count = sum(1 for q in ex_qs if q["is_true"])
        assert 8 <= true_count <= 12
        for q in ex_qs:
            assert q["reread_cue"]
            assert q["explanation"]
            assert q["course_reference"]

        # Un autre niveau ("boss") est stocké indépendamment sans écraser "exigeant"
        boss = client.post(
            f"/api/flashback/themes/{theme_id}/synthesis-tf",
            json={"difficulty": "boss", "batch_index": 1},
        )
        assert boss.status_code == 200
        assert len(boss.json()["by_difficulty"]["boss"]["questions"]) == 5
        assert len(boss.json()["by_difficulty"]["exigeant"]["questions"]) == 20

    # Isolation BOLA : Bob ne peut pas lire ni générer sur le thème d'Alice -> 404
    with _client(app) as bob_client:
        _login(bob_client, "bob_stf", "pass-bob-1234")
        assert bob_client.get(f"/api/flashback/themes/{theme_id}/synthesis-tf").status_code == 404
        assert (
            bob_client.post(
                f"/api/flashback/themes/{theme_id}/synthesis-tf",
                json={"difficulty": "approfondi", "batch_index": 1},
            ).status_code
            == 404
        )


def test_synthesis_tf_neon_high_routing_and_offline_guard(tmp_path: Path) -> None:
    app, theme_id, alice_id = _seed(tmp_path, demo_mode=True)
    fb_settings = FlashbackSettingsAdapter(app.state.settings)
    route = build_neon_high_route(fb_settings)
    assert "gemini-helium" in route.model_id
    assert route.thinking_budget == NEON_HIGH_THINKING_BUDGET
    assert route.thinking_budget > 8192

    # Vérifie que ClairAiAdapter traduit bien ce thinking_budget en reasoning_effort="high"
    adapter = ClairAiAdapter(fb_settings)
    payload = adapter._build_openai_payload(
        req=GenerationRequest(prompt="test", response_mime_type="application/json"),
        route=route,
        stream=False,
    )
    assert payload["reasoning_effort"] == "high"
    assert payload["model"] == route.model_id

    # Vérifie le chemin non-démo avec un faux vertex
    captured_routes: list[ModelRouteDecision] = []

    class _StubVertex:
        def generate_text(self, req: Any, route_arg: ModelRouteDecision) -> GenerationResult:
            captured_routes.append(route_arg)
            return GenerationResult(
                text=json.dumps(
                    {
                        "questions": [
                            {
                                "statement": f"Affirmation critique #{i} sur le métabolisme cellulaire.",
                                "is_true": i % 2 == 0,
                                "angle": "Condition limite",
                                "reread_cue": "Relis la section mitochondries.",
                                "explanation": "Explication ancrée dans le cours.",
                                "trap_or_nuance": "Piège sur la nuit vs le jour.",
                                "course_reference": "Partie I — Respiration cellulaire",
                                "reflection_prompt": "Que se passe-t-il à l'obscurité ?",
                            }
                            for i in range(1, 6)
                        ]
                    }
                ),
                model_id=route_arg.model_id,
                input_tokens=100,
                output_tokens=200,
            )

    prod_settings = FlashbackSettingsAdapter(
        Settings(_env_file=None, app_data_dir=str(tmp_path / "appdata"), demo_mode=False)
    )
    with app.state.sessions() as db:
        res = generate_theme_synthesis_tf(
            db,
            user_id=alice_id,
            theme_id=theme_id,
            settings=prod_settings,
            vertex=_StubVertex(),  # type: ignore[arg-type]
            difficulty="approfondi",
            batch_index=1,
        )
        assert len(res["by_difficulty"]["approfondi"]["questions"]) == 5
        assert len(captured_routes) == 1
        assert captured_routes[0].thinking_budget > 8192
        assert "gemini-helium" in captured_routes[0].model_id

    # Hors-ligne en mode non-démo -> 503 OFFLINE_MODE
    with _client(app) as client:
        _login(client, "alice_stf", "pass-alice-1234")
        app.state.settings.demo_mode = False
        set_offline_mode(app.state.settings, True)
        try:
            off = client.post(
                f"/api/flashback/themes/{theme_id}/synthesis-tf",
                json={"difficulty": "decouverte", "batch_index": 1},
            )
            assert off.status_code == 503
            assert off.json()["detail"]["code"] == "OFFLINE_MODE"
        finally:
            set_offline_mode(app.state.settings, False)
            app.state.settings.demo_mode = True
