"""Tests d'intégration — Audio enregistré & Base de Connaissances classée par thèmes (`/api/brain/*`)."""

from __future__ import annotations

import io
from pathlib import Path
import wave

from fastapi.testclient import TestClient

from app.auth import hash_password
from app.brain_vault import get_user_vault_root, iter_vault_markdown_files
from app.config import Settings
from app.main import create_app
from app.models import Base, User

ORIGIN = {"origin": "http://localhost:3001"}


def _make_app_and_client(tmp_path: Path) -> tuple[Settings, TestClient, str]:
    settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path,
        demo_mode=True,
        brain_git_enabled=False,
        cors_origins="http://localhost:3001",
    )
    app = create_app(settings)
    Base.metadata.create_all(app.state.engine)
    alice_id = ""
    with app.state.sessions() as db:
        for name in ("alice", "bob"):
            u = User(
                username=name,
                password_hash=hash_password("StrongPassword123!"),
                is_admin=name == "alice",
                active=True,
            )
            db.add(u)
            db.flush()
            if name == "alice":
                alice_id = u.id
        db.commit()
    return settings, TestClient(app), alice_id


def _login(client: TestClient, username: str) -> None:
    client.cookies.clear()
    res = client.post(
        "/api/auth/login",
        json={"username": username, "password": "StrongPassword123!"},
        headers=ORIGIN,
    )
    assert res.status_code in (200, 201), res.text


def _make_tiny_wav_bytes() -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(8000)
        wf.writeframes(b"\x00\x00" * 400)
    return buf.getvalue()


def test_import_recorded_audio_creates_playable_note_and_transcript(tmp_path: Path) -> None:
    _, client, _ = _make_app_and_client(tmp_path)
    _login(client, "alice")

    wav_bytes = _make_tiny_wav_bytes()
    res = client.post(
        "/api/brain/import-file",
        files={"file": ("cours-rsi.wav", wav_bytes, "audio/wav")},
        data={"folder": "Audio"},
        headers=ORIGIN,
    )
    assert res.status_code in (200, 201), res.text
    data = res.json()
    assert data["note_id"]
    assert data["asset_url"].startswith("/api/brain/assets/")

    detail = client.get(f"/api/brain/notes/{data['note_id']}").json()
    assert detail["frontmatter"]["source_type"] == "audio"
    assert detail["frontmatter"]["source_mime"] == "audio/wav"
    assert "Transcription de démonstration vocale" in detail["body"]

    # L'asset audio est bien servi pour le lecteur `<audio controls>`
    asset_res = client.get(data["asset_url"])
    assert asset_res.status_code == 200
    assert asset_res.content[:4] == b"RIFF"


def test_knowledge_base_extract_filter_pin_delete_and_user_isolation(tmp_path: Path) -> None:
    settings, client, alice_id = _make_app_and_client(tmp_path)
    _login(client, "alice")

    note_body = (
        "## Momentum & RSI\n\n"
        "- **RSI 50 comme filtre de tendance** : Tant que le RSI reste au-dessus de 50, le momentum haussier domine le marché.\n"
        "- **Gestion du risque en range** : Une réintégration sous les $67\\,100\\,\\$$ invalide immédiatement la cassure haussière.\n\n"
        "## Psychologie\n\n"
        "- Ne jamais laisser un indicateur dicter mécaniquement une entrée sans le croiser avec le contexte global du marché.\n"
    )
    created = client.post(
        "/api/brain/notes",
        json={"title": "Guide RSI & Momentum", "folder": "Trading", "tags": ["trading", "rsi"], "body": note_body},
        headers=ORIGIN,
    ).json()
    note_id = created["note_id"]

    # Extraction à la demande sur la note
    ext = client.post(
        "/api/brain/knowledge/extract",
        json={"note_id": note_id, "max_items_per_note": 6},
        headers=ORIGIN,
    )
    assert ext.status_code == 200, ext.text
    ext_data = ext.json()
    assert ext_data["notes_processed"] == 1
    assert ext_data["extracted_count"] >= 2
    # Vérifie que le nettoyage monétaire a bien fonctionné
    all_summaries = " ".join(it["summary"] for it in ext_data["items"])
    assert "67 100 $" in all_summaries
    assert "\\," not in all_summaries

    # Miroir souverain `<vault>/knowledge/base.json` créé et non indexé comme note Markdown
    vault_root = get_user_vault_root(settings.resolved_brain_data_dir, alice_id)
    assert (vault_root / "knowledge" / "base.json").is_file()
    md_paths = [rel for rel, _ in iter_vault_markdown_files(vault_root)]
    assert not any(p.startswith("knowledge/") for p in md_paths)

    # Consultation globale & filtrage par thème et recherche
    listed = client.get("/api/brain/knowledge").json()
    assert listed["total_count"] == ext_data["extracted_count"]
    assert len(listed["themes"]) >= 1
    first_item = listed["items"][0]

    by_theme = client.get("/api/brain/knowledge", params={"theme": first_item["theme"]}).json()
    assert len(by_theme["items"]) >= 1

    by_query = client.get("/api/brain/knowledge", params={"q": "momentum"}).json()
    assert len(by_query["items"]) >= 1

    # Épinglage
    patched = client.patch(
        f"/api/brain/knowledge/{first_item['id']}",
        json={"pinned": True, "theme": "Trading Pro"},
        headers=ORIGIN,
    )
    assert patched.status_code == 200, patched.text
    assert patched.json()["item"]["pinned"] is True
    assert patched.json()["item"]["theme"] == "Trading Pro"

    pinned_list = client.get("/api/brain/knowledge", params={"pinned_only": "true"}).json()
    assert pinned_list["pinned_count"] == 1
    assert len(pinned_list["items"]) == 1

    # Isolation stricte multi-utilisateurs : Bob ne voit rien d'Alice et ne peut ni éditer ni supprimer
    client_bob = TestClient(client.app)
    _login(client_bob, "bob")
    bob_list = client_bob.get("/api/brain/knowledge").json()
    assert bob_list["total_count"] == 0
    assert client_bob.patch(
        f"/api/brain/knowledge/{first_item['id']}",
        json={"pinned": False},
        headers=ORIGIN,
    ).status_code == 404
    assert client_bob.delete(f"/api/brain/knowledge/{first_item['id']}", headers=ORIGIN).status_code == 404

    # Suppression par Alice
    deleted = client.delete(f"/api/brain/knowledge/{first_item['id']}", headers=ORIGIN)
    assert deleted.status_code == 200
    assert deleted.json()["deleted"] is True
