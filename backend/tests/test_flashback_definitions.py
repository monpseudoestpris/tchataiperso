"""Tests ciblés : Zone « Définitions à connaître » (GET/POST/custom/DELETE, BOLA 404, 503 OFFLINE_MODE)."""

from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
import pytest

from app.auth import hash_password
from app.config import Settings
from app.flashback.legacy_clair_migrator import reset_migrator_cache_for_tests
from app.flashback.models import FbCourse, FbSubject, FbTheme
from app.main import create_app
from app.models import Base, User


@pytest.fixture()
def env(tmp_path: Path) -> Iterator[dict[str, Any]]:
    reset_migrator_cache_for_tests()
    db_path = tmp_path / "fb_definitions.db"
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

    with app.state.sessions() as db:
        user_a = User(username="alice_def", password_hash=hash_password("pw-alice-strong-1"), is_admin=True)
        user_b = User(username="bob_def", password_hash=hash_password("pw-bob-strong-12"), is_admin=False)
        db.add_all([user_a, user_b])
        db.flush()

        subj = FbSubject(user_id=user_a.id, name="Physique")
        db.add(subj)
        db.flush()
        theme = FbTheme(user_id=user_a.id, subject_id=subj.id, title="Électricité")
        db.add(theme)
        db.flush()
        course = FbCourse(
            user_id=user_a.id,
            theme_id=theme.id,
            title="Lois fondamentales",
            ocr_markdown=(
                "## Notions\n\n"
                "- **Tension électrique** : différence de potentiel entre deux points d'un circuit, notée $U$ en volts.\n"
                "- **Intensité** : débit de charges électriques traversant une section du conducteur, notée $I$ en ampères.\n"
            ),
            styled_html="<article></article>",
        )
        db.add(course)
        db.commit()
        theme_id = theme.id

    def _client(username: str, password: str) -> TestClient:
        c = TestClient(app, base_url=origin, headers={"Origin": origin})
        r = c.post("/api/auth/login", json={"username": username, "password": password})
        assert r.status_code == 200, r.text
        return c

    try:
        yield {
            "settings": settings,
            "theme_id": theme_id,
            "client_a": _client("alice_def", "pw-alice-strong-1"),
            "client_b": _client("bob_def", "pw-bob-strong-12"),
        }
    finally:
        app.state.engine.dispose()


def test_definitions_lifecycle_custom_preservation_bola_and_offline(env: dict[str, Any]) -> None:
    client_a: TestClient = env["client_a"]
    client_b: TestClient = env["client_b"]
    theme_id: str = env["theme_id"]
    data_dir = env["settings"].app_data_dir

    # 1) GET initial -> data is None
    r0 = client_a.get(f"/api/flashback/themes/{theme_id}/definitions")
    assert r0.status_code == 200, r0.text
    assert r0.json()["data"] is None

    # 2) BOLA -> 404 pour user B
    assert client_b.get(f"/api/flashback/themes/{theme_id}/definitions").status_code == 404
    assert client_b.post(f"/api/flashback/themes/{theme_id}/definitions", json={}).status_code == 404

    # 3) POST génération (extraction locale en mode démo depuis le Markdown du cours)
    r1 = client_a.post(f"/api/flashback/themes/{theme_id}/definitions", json={"force": False})
    assert r1.status_code == 200, r1.text
    items = r1.json()["data"]["items"]
    assert len(items) >= 2
    terms = [it["term"] for it in items]
    assert "Tension électrique" in terms
    assert "Intensité" in terms

    # 4) Ajout manuel local (custom) + vérification persistance après force=True
    r_add = client_a.post(
        f"/api/flashback/themes/{theme_id}/definitions/custom",
        json={"term": "Dipôle ohmique", "definition": "Composant vérifiant la loi d'Ohm $U = R \\cdot I$."},
    )
    assert r_add.status_code == 201, r_add.text
    custom_id = r_add.json()["item"]["id"]
    assert r_add.json()["item"]["is_custom"] is True

    r_regen = client_a.post(f"/api/flashback/themes/{theme_id}/definitions", json={"force": True})
    assert r_regen.status_code == 200, r_regen.text
    regen_terms = [it["term"] for it in r_regen.json()["data"]["items"]]
    assert "Dipôle ohmique" in regen_terms

    # 5) Mode Hors-Ligne : GET + custom + DELETE actifs, POST IA bloqué en 503 OFFLINE_MODE
    off_on = client_a.post("/api/system/offline-mode", json={"offline": True})
    assert off_on.status_code == 200, off_on.text
    try:
        r_off_get = client_a.get(f"/api/flashback/themes/{theme_id}/definitions")
        assert r_off_get.status_code == 200
        assert len(r_off_get.json()["data"]["items"]) >= 3

        r_off_post = client_a.post(f"/api/flashback/themes/{theme_id}/definitions", json={"force": True})
        assert r_off_post.status_code == 503
        assert r_off_post.json()["detail"]["code"] == "OFFLINE_MODE"

        r_del = client_a.delete(f"/api/flashback/themes/{theme_id}/definitions/{custom_id}")
        assert r_del.status_code == 200
        assert all(it["id"] != custom_id for it in r_del.json()["data"]["items"])
    finally:
        client_a.post("/api/system/offline-mode", json={"offline": False})


def test_definitions_ai_branch_uses_valid_task_kind_and_parses_json(tmp_path: Path) -> None:
    """Régression : exécute la branche IA réelle (demo_mode=False) pour vérifier AiTaskKind & JSON."""
    from app.flashback.ai.contracts import GenerationRequest, GenerationResult, ModelRouteDecision
    from app.flashback.config_adapter import FlashbackSettingsAdapter
    from app.flashback.definitions_engine import generate_theme_definitions

    reset_migrator_cache_for_tests()
    settings = Settings(
        _env_file=None,
        database_url=f"sqlite:///{tmp_path / 'fb_def_ai.db'}",
        app_data_dir=tmp_path / "app_data",
        demo_mode=False,
    )
    app = create_app(settings=settings)
    Base.metadata.create_all(app.state.engine)
    fb_settings = FlashbackSettingsAdapter(settings)

    class _FakeVertex:
        def generate_text(self, req: GenerationRequest, route: ModelRouteDecision) -> GenerationResult:
            return GenerationResult(
                text='{"items": [{"term": "ATP", "definition": "Molécule énergétique universelle de la cellule."}, {"term": "Mitochondrie", "definition": "Organite siège de la respiration cellulaire."}]}',
                model_id=route.model_id,
            )

    try:
        with app.state.sessions() as db:
            u = User(username="alice_ai_def", password_hash=hash_password("pw-alice-strong-1"), is_admin=True)
            db.add(u)
            db.flush()
            subj = FbSubject(user_id=u.id, name="SVT")
            db.add(subj)
            db.flush()
            theme = FbTheme(user_id=u.id, subject_id=subj.id, title="Métabolisme")
            db.add(theme)
            db.flush()
            db.add(
                FbCourse(
                    user_id=u.id,
                    theme_id=theme.id,
                    title="Cellule",
                    ocr_markdown="## Respiration\n\nLa mitochondrie produit de l'ATP.",
                    styled_html="<article></article>",
                )
            )
            db.commit()

            res = generate_theme_definitions(
                db,
                user_id=u.id,
                theme_id=theme.id,
                settings=fb_settings,
                vertex=_FakeVertex(),  # type: ignore[arg-type]
                force=True,
            )
            terms = [it["term"] for it in res["data"]["items"]]
            assert terms == ["ATP", "Mitochondrie"]
    finally:
        app.state.engine.dispose()

