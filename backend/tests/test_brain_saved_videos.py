"""Tests d'intégration & sécurité — Pont « Mes Vidéos » (`SavedVideo`) -> Deuxième Cerveau."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from app.auth import hash_password
from app.config import Settings
from app.main import create_app
from app.models import Base, SavedVideo, User

ORIGIN = {"origin": "http://localhost:3001"}


def _setup(tmp_path: Path) -> tuple[TestClient, str, str, str]:
    settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path,
        demo_mode=True,
        brain_git_enabled=False,
        cors_origins="http://localhost:3001",
    )
    app = create_app(settings)
    Base.metadata.create_all(app.state.engine)

    vid1_id = ""
    vid2_id = ""
    bob_vid_id = ""

    with app.state.sessions() as db:
        alice = User(username="alice", password_hash=hash_password("StrongPassword123!"), is_admin=True, active=True)
        bob = User(username="bob", password_hash=hash_password("StrongPassword123!"), is_admin=False, active=True)
        db.add_all([alice, bob])
        db.flush()

        v1 = SavedVideo(
            user_id=alice.id,
            video_id="mongolVid01",
            url="https://www.youtube.com/watch?v=mongolVid01",
            title="Toute l'Histoire de l'Empire Mongol",
            author="Archeologiæ",
            duration="48:12",
            has_transcript=True,
            transcript_segments=120,
            transcript_markdown="[00:15] Introduction sur les steppes.\n[12:40] L'unification par Temüdjin.",
            summary_markdown="- **[00:15] Unification** : Naissance de l'Empire sous Gengis Khan.",
            analyses=[
                {
                    "id": "a1",
                    "action": "analyze",
                    "label": "Analyse approfondie",
                    "markdown": "Logistique équestre décisive.",
                    "created_at": "2026-12-02T10:00:00Z",
                }
            ],
        )
        v2 = SavedVideo(
            user_id=alice.id,
            video_id="mongolVid02",
            url="https://www.youtube.com/watch?v=mongolVid02",
            title="Who was Genghis Khan?",
            author="Fall of Civilizations",
            duration="1:14:05",
            has_transcript=True,
            transcript_segments=210,
            transcript_markdown="[01:02] Sources historiques mongoles.",
            summary_markdown="- Chronique détaillée des campagnes.",
            analyses=[],
        )
        v_bob = SavedVideo(
            user_id=bob.id,
            video_id="secretBob99",
            url="https://www.youtube.com/watch?v=secretBob99",
            title="Vidéo privée de Bob",
            author="BobChannel",
            has_transcript=True,
            transcript_markdown="Contenu privé de Bob",
            summary_markdown="Résumé privé de Bob",
            analyses=[],
        )
        db.add_all([v1, v2, v_bob])
        db.commit()
        vid1_id = v1.id
        vid2_id = v2.id
        bob_vid_id = v_bob.id

    return TestClient(app), vid1_id, vid2_id, bob_vid_id


def _login(client: TestClient, username: str) -> None:
    client.cookies.clear()
    res = client.post(
        "/api/auth/login",
        json={"username": username, "password": "StrongPassword123!"},
        headers=ORIGIN,
    )
    assert res.status_code in (200, 201), res.text


def test_create_note_and_attach_multiple_saved_videos_with_dedup_and_isolation(tmp_path: Path) -> None:
    client, vid1_id, vid2_id, bob_vid_id = _setup(tmp_path)
    _login(client, "alice")

    # 1. Créer une nouvelle note depuis 1 vidéo de « Mes Vidéos »
    res_create = client.post(
        "/api/brain/from-saved-videos",
        json={"saved_video_ids": [vid1_id], "folder": "Histoire"},
        headers=ORIGIN,
    )
    assert res_create.status_code == 201, res_create.text
    payload = res_create.json()
    assert payload["added_count"] == 1
    note = payload["note"]
    note_id = note["note_id"]
    assert note["folder"] == "Histoire"
    assert note["title"] == "Toute l'Histoire de l'Empire Mongol"
    assert "Unification" in note["body"]
    assert "Logistique équestre décisive" in note["body"]
    assert "[12:40] L'unification par Temüdjin." in note["body"]
    assert len(note["frontmatter"]["attachments"]) == 1
    assert note["frontmatter"]["attachments"][0]["video_id"] == "mongolVid01"

    # 2. Ajouter vid1 (déjà présente -> dédoublonnée) + vid2 dans cette même note existante
    res_attach = client.post(
        "/api/brain/from-saved-videos",
        json={"saved_video_ids": [vid1_id, vid2_id], "target_note_id": note_id},
        headers=ORIGIN,
    )
    assert res_attach.status_code == 201, res_attach.text
    updated = res_attach.json()
    assert updated["added_count"] == 1
    atts = updated["note"]["frontmatter"]["attachments"]
    assert [a["video_id"] for a in atts] == ["mongolVid01", "mongolVid02"]
    assert "Who was Genghis Khan?" in updated["note"]["body"]

    # 3. Isolation stricte BOLA/IDOR : Alice ne peut pas importer la vidéo privée de Bob
    res_bola = client.post(
        "/api/brain/from-saved-videos",
        json={"saved_video_ids": [bob_vid_id]},
        headers=ORIGIN,
    )
    assert res_bola.status_code == 404

    # 4. Et Bob ne peut pas pousser sa vidéo dans la note privée d'Alice
    client_bob = TestClient(client.app)
    _login(client_bob, "bob")
    res_bob_to_alice_note = client_bob.post(
        "/api/brain/from-saved-videos",
        json={"saved_video_ids": [bob_vid_id], "target_note_id": note_id},
        headers=ORIGIN,
    )
    assert res_bob_to_alice_note.status_code == 404
