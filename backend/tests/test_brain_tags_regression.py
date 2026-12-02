"""Tests de régression pour les tags du Deuxième Cerveau :
1. Suppression persistante dans Propriétés (les #hashtags du corps ne réapparaissent plus).
2. Qualité & sobriété des tags proposés (<= 3 tags, zéro mot vide FR/EN comme 'très' ou 'niveau', pas de 'web' technique).
"""

from __future__ import annotations

import asyncio
from pathlib import Path

from fastapi.testclient import TestClient

from app.auth import hash_password
from app.brain_triage import _extract_local_tags, _heuristic_triage, analyze_note_suggestions
from app.config import Settings
from app.main import create_app
from app.models import Base, User

ORIGIN = {"origin": "http://localhost:3001"}


def _client(tmp_path: Path) -> TestClient:
    settings = Settings(_env_file=None, app_data_dir=tmp_path, demo_mode=True, cors_origins="http://localhost:3001")
    app = create_app(settings)
    Base.metadata.create_all(app.state.engine)
    with app.state.sessions() as db:
        db.add(
            User(
                username="alice",
                password_hash=hash_password("SuperSecret123!"),
                is_admin=True,
                active=True,
            )
        )
        db.commit()
    return TestClient(app)


def _login(client: TestClient) -> None:
    resp = client.post(
        "/api/auth/login",
        json={"username": "alice", "password": "SuperSecret123!"},
        headers=ORIGIN,
    )
    assert resp.status_code == 200


def test_deleted_tags_do_not_reappear_when_body_contains_inline_hashtags(tmp_path: Path) -> None:
    """Reproduit le bug : effacer un tag présent en #hashtag dans le corps (ex: description YouTube) le faisait réapparaître."""
    client = _client(tmp_path)
    _login(client)

    body = (
        "## Synthèse détaillée\n\n"
        "Analyse des sorts du mod Convergence.\n\n"
        "Description vidéo :\n"
        "#convergencemod #eldenring #soulslike #gamingwalkthrough\n"
    )
    r_create = client.post(
        "/api/brain/notes",
        json={
            "title": "Ranking ALL Elden Ring Convergence Mod Spells",
            "folder": "Inbox",
            "tags": ["niveau", "très", "eldenring"],
            "body": body,
        },
        headers=ORIGIN,
    )
    assert r_create.status_code == 201
    note = r_create.json()
    note_id = note["note_id"]

    # L'utilisateur supprime tous les tags sauf "eldenring" via Propriétés
    r_patch = client.patch(
        f"/api/brain/notes/{note_id}",
        json={"tags": ["eldenring"]},
        headers=ORIGIN,
    )
    assert r_patch.status_code == 200
    updated = r_patch.json()
    assert updated["tags"] == ["eldenring"]

    # Rechargement depuis le disque : les tags supprimés ne doivent pas réapparaître
    r_get = client.get(f"/api/brain/notes/{note_id}", headers=ORIGIN)
    assert r_get.status_code == 200
    assert r_get.json()["tags"] == ["eldenring"]

    # L'utilisateur supprime le dernier tag -> liste vide persistante
    r_empty = client.patch(
        f"/api/brain/notes/{note_id}",
        json={"tags": []},
        headers=ORIGIN,
    )
    assert r_empty.status_code == 200
    assert r_empty.json()["tags"] == []

    # Ré-ajouter volontairement un tag précédemment supprimé doit fonctionner
    r_readd = client.patch(
        f"/api/brain/notes/{note_id}",
        json={"tags": ["soulslike"]},
        headers=ORIGIN,
    )
    assert r_readd.status_code == 200
    assert r_readd.json()["tags"] == ["soulslike"]


def test_local_tags_are_concise_and_reject_stopwords_and_prefix_collisions() -> None:
    """Les tags locaux doivent rester <= 3, sans mots vides ('très', 'niveau') ni faux positifs de préfixe."""
    title = "Ranking ALL Elden Ring Convergence Mod Spells"
    body = (
        "C'est vraiment très fort au niveau des dégâts, donc très intéressant au niveau du gameplay. "
        "Très bon mod, vraiment très bien fait, au niveau des boss c'est super. "
        "Il faut faire attention à la maison et au mode de jeu."
    )
    vault_themes = ["ai", "mod", "finances", "trading"]

    tags = _extract_local_tags(title, body, vault_themes)

    assert len(tags) <= 3
    forbidden = {"très", "tres", "niveau", "vraiment", "donc", "bien", "super", "faire", "ranking", "web", "ai"}
    assert forbidden.isdisjoint(set(tags)), f"Tags inadaptés détectés : {tags}"


def test_heuristic_triage_does_not_inject_web_tag() -> None:
    """Une URL capturée stocke source_url en propriété mais ne pollue pas les tags avec 'web'."""
    res = _heuristic_triage(
        "Guide complet Elden Ring Convergence Mod",
        existing_folders=["Inbox"],
        source_url="https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    )
    assert "web" not in res["tags"]


def test_analyze_note_suggestions_proposes_at_most_3_clean_tags(tmp_path: Path) -> None:
    """L'analyse de note en mode local/repli propose au plus 3 tags propres sans mots vides."""
    settings = Settings(_env_file=None, app_data_dir=tmp_path, demo_mode=True)
    brain_dir = tmp_path / "brain_data"
    body = (
        "C'est très utile au niveau de la stratégie Elden Ring Convergence. "
        "Très bonne vidéo au niveau des explications sur Elden Ring."
    )
    res = asyncio.run(
        analyze_note_suggestions(
            settings,
            brain_dir,
            "alice",
            note_id="note-test-1",
            title="Elden Ring Convergence Mod",
            folder="Inbox",
            body=body,
            existing_tags=["très", "niveau", "web", "eldenring"],
        )
    )
    assert 1 <= len(res["suggested_tags"]) <= 3
    assert {"très", "niveau", "web"}.isdisjoint(set(res["suggested_tags"]))
