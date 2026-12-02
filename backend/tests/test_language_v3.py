"""Tests V3 Studio Langues : gamification (cœurs, quêtes, coffres, badges, gel), images SearXNG et placement CECRL (T7-T8)."""

from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient

from app.config import Settings
from app.language_gamification import (
    apply_streak_with_freeze,
    claim_quest,
    ensure_gamification_state,
    open_chest,
    spend_heart,
)
from app.language_placement import evaluate_placement
from app.main import create_app

ORIGIN = {"origin": "http://localhost:3001"}


def _client(tmp_path: Path, *, demo_mode: bool = True) -> TestClient:
    settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path,
        demo_mode=demo_mode,
        searxng_url="http://searxng.local",
        cors_origins="http://localhost:3001",
    )
    app = create_app(settings)
    from app.auth import hash_password
    from app.models import Base, User

    Base.metadata.create_all(app.state.engine)
    with app.state.sessions() as db:
        for name in ("alice", "bob"):
            db.add(User(username=name, password_hash=hash_password("SuperSecret123!"), is_admin=name == "alice", active=True))
        db.commit()
    return TestClient(app)


def _login(client: TestClient, username: str) -> None:
    client.cookies.clear()
    resp = client.post("/api/auth/login", json={"username": username, "password": "SuperSecret123!"}, headers=ORIGIN)
    assert resp.status_code == 200


def test_gamification_freeze_hearts_quests_and_chests():
    t0 = datetime(2026, 11, 29, 10, 0, tzinfo=timezone.utc)
    state = ensure_gamification_state({}, daily_goal_xp=30, now=t0)
    assert state["hearts"] == 5 and state["streak_freezes"] == 1 and len(state["quests"]) == 3

    # 1 jour manqué (gap=2) -> consomme 1 gel et sauve la série
    kept, used = apply_streak_with_freeze(last_active_on="2026-11-27", streak_days=5, state=state, today="2026-11-29")
    assert kept == 5 and used is True and state["streak_freezes"] == 0

    # 2e jour manqué sans gel -> série remise à 0
    lost, used2 = apply_streak_with_freeze(last_active_on="2026-11-27", streak_days=5, state=state, today="2026-11-29")
    assert lost == 0 and used2 is False

    # Cœurs : dépense puis recharge après 30 min
    spend_heart(state, now=t0)
    assert state["hearts"] == 4
    t_later = datetime(2026, 11, 29, 10, 31, tzinfo=timezone.utc)
    recharged = ensure_gamification_state(state, daily_goal_xp=30, now=t_later)
    assert recharged["hearts"] == 5

    # Quête + coffre
    recharged["quests"][2]["progress"] = 1
    updated, xp = claim_quest(recharged, "activity_1")
    assert xp == 20 and updated["unopened_chests"] == 1
    opened_state, reward = open_chest(updated)
    assert opened_state["unopened_chests"] == 0 and reward["kind"] == "xp" and "quest_claimer" in opened_state["badges"]


def test_evaluate_placement_progression():
    res = evaluate_placement(
        [
            {"level": "A1", "correct": True},
            {"level": "A2", "correct": True},
            {"level": "B1", "correct": True},
            {"level": "B2", "correct": False},
            {"level": "C1", "correct": False},
            {"level": "C2", "correct": True},
        ]
    )
    assert res["recommended_level"] == "B1" and res["correct_count"] == 4


def test_v3_api_gamification_images_placement_and_isolation(tmp_path: Path):
    with _client(tmp_path) as client:
        _login(client, "alice")
        profile = client.post("/api/language/profiles", json={"language": "en", "level": "A1"}, headers=ORIGIN).json()
        pid = profile["id"]
        assert profile["gamification"]["hearts"] == 5 and profile["gamification"]["xp_level"] == 1

        # Compléter une leçon débloque le badge first_lesson et avance la quête activity_1
        lesson = client.post(f"/api/language/profiles/{pid}/lessons", json={"theme_id": "food"}, headers=ORIGIN).json()
        done = client.post(f"/api/language/lessons/{lesson['id']}/complete", json={"score_pct": 100}, headers=ORIGIN).json()
        g = done["profile"]["gamification"]
        unlocked = {b["id"] for b in g["badges"] if b["unlocked"]}
        assert {"first_lesson", "first_perfect"} <= unlocked

        # Réclamer la quête activity_1 -> ouvre 1 coffre
        claimed = client.post(f"/api/language/profiles/{pid}/quests/activity_1/claim", headers=ORIGIN).json()
        assert claimed["reward_xp"] == 20 and claimed["profile"]["gamification"]["unopened_chests"] == 1
        chest = client.post(f"/api/language/profiles/{pid}/chests/open", headers=ORIGIN).json()
        assert chest["reward"]["kind"] == "xp" and chest["profile"]["gamification"]["unopened_chests"] == 0

        # Cœur dépensé puis rechargé via révision d'une carte
        spent = client.post(f"/api/language/profiles/{pid}/hearts/spend", headers=ORIGIN).json()
        assert spent["profile"]["gamification"]["hearts"] == 4
        due = client.get(f"/api/language/profiles/{pid}/cards/due").json()
        client.post(f"/api/language/cards/{due[0]['id']}/review", json={"quality": 5}, headers=ORIGIN)
        refilled = client.get("/api/language/profiles").json()[0]
        assert refilled["gamification"]["hearts"] == 5

        # Test de positionnement CECRL
        placement = client.post(f"/api/language/profiles/{pid}/placement/start", headers=ORIGIN).json()
        assert len(placement["questions"]) == 6
        submitted = client.post(
            f"/api/language/profiles/{pid}/placement/submit",
            json={
                "answers": [
                    {"level": "A1", "correct": True},
                    {"level": "A2", "correct": True},
                    {"level": "B1", "correct": False},
                    {"level": "B2", "correct": False},
                ],
                "apply_level": True,
            },
            headers=ORIGIN,
        ).json()
        assert submitted["result"]["recommended_level"] == "A2" and submitted["profile"]["level"] == "A2"

        # Illustration SearXNG contextualisée + filtrage anti-texte
        fake_imgs = [
            {"title": "Enchanté quote typography", "img_src": "https://img.example/quote.jpg", "thumbnail_src": "https://img.example/quote_t.jpg"},
            {"title": "Two people greeting", "img_src": "https://img.example/greeting.jpg", "thumbnail_src": "https://img.example/greeting_t.jpg"},
        ]
        with patch("app.language_images.search_web_images", new=AsyncMock(return_value=fake_imgs)) as mock_img:
            from app.language_images import build_contextual_image_query, illustrate_lesson_content
            import asyncio

            q = build_contextual_image_query("enchanté", theme_label="Salutations & présentations")
            assert "Salutations" in q and "photo" in q and "-citation" in q

            settings_live = Settings(_env_file=None, app_data_dir=tmp_path, demo_mode=False, searxng_url="http://searxng.local")
            updated, count = asyncio.run(
                illustrate_lesson_content(
                    settings_live,
                    {"words": [{"term": "encantado", "translation": "enchanté", "image_query": "two people shaking hands greeting"}]},
                    fallback_query="Salutations & présentations",
                    cache_path=tmp_path / "img_cache.json",
                )
            )
            assert count == 2
            assert updated["words"][0]["image_url"] == "https://img.example/greeting.jpg"
            assert updated["banner_image_url"] == "https://img.example/greeting.jpg"
            assert "shaking hands" in mock_img.await_args_list[0].args[1]

        # Endpoint /illustrate (demo_mode -> 0 image ajoutée, statut 200)
        ill = client.post(f"/api/language/lessons/{lesson['id']}/illustrate", headers=ORIGIN)
        assert ill.status_code == 200 and "lesson" in ill.json()

        # Isolation : bob ne peut pas réclamer les quêtes, coffres, placement ou illustrations d'alice
        _login(client, "bob")
        assert client.post(f"/api/language/profiles/{pid}/quests/activity_1/claim", headers=ORIGIN).status_code == 404
        assert client.post(f"/api/language/profiles/{pid}/chests/open", headers=ORIGIN).status_code == 404
        assert client.post(f"/api/language/profiles/{pid}/placement/start", headers=ORIGIN).status_code == 404
        assert client.post(f"/api/language/lessons/{lesson['id']}/illustrate", headers=ORIGIN).status_code == 404
