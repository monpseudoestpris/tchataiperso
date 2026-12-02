"""Tests d'intégration hors-ligne de la Phase 4 V3 : Zoom progressif, SRS SM-2 (`srs/state.json`), Quiz & Prérequis."""

from __future__ import annotations

import io
import json
from pathlib import Path
import zipfile

from fastapi.testclient import TestClient

from app.auth import hash_password
from app.brain_vault import get_user_vault_root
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
    assert res.status_code == 200


def test_srs_markdown_extraction_sm2_state_json_zip_and_quiz(tmp_path: Path) -> None:
    settings, client, alice_id = _make_app_and_client(tmp_path)
    vault_root = get_user_vault_root(settings.resolved_brain_data_dir, alice_id)
    _login(client, "alice")

    body = (
        "## Concepts fondamentaux\n\n"
        "Prérequis : [[Bases Algèbre::depends_on]]\n\n"
        "En thermodynamique statistique, l'entropie est proportionnelle à ==la multiplicité microscopique== du système.\n\n"
        "- Quelle constante relie l'entropie au logarithme de Omega ? :: La constante de Boltzmann k_B\n\n"
        "```python\n"
        "# Ce bloc code :: ne doit pas créer de flashcard\n"
        "x = '==ignoré=='\n"
        "```\n"
    )
    r_note = client.post(
        "/api/brain/notes",
        json={"title": "Entropie Statistique", "folder": "Physique", "body": body},
        headers=ORIGIN,
    )
    assert r_note.status_code == 201
    note_id = r_note.json()["note_id"]

    # 1. Lecture SRS : exactement 2 cartes (1 Q/R + 1 Cloze), sans faux positif sur `::depends_on` ni sur le bloc code
    srs_res = client.get("/api/brain/srs")
    assert srs_res.status_code == 200
    cards = srs_res.json()["cards"]
    assert len(cards) == 2
    kinds = {c["kind"] for c in cards}
    assert kinds == {"qa", "cloze"}
    assert srs_res.json()["stats"]["due_cards"] == 2

    qa_card = next(c for c in cards if c["kind"] == "qa")
    assert "Boltzmann" in qa_card["back"]

    # 2. Révision SM-2 (qualité 4 -> intervalle 1j, puis qualité 5 -> intervalle 6j) persistée dans `<vault>/srs/state.json`
    rev1 = client.post(
        "/api/brain/srs/review",
        json={"card_id": qa_card["card_id"], "quality": 4},
        headers=ORIGIN,
    )
    assert rev1.status_code == 200
    assert rev1.json()["card"]["interval_days"] == 1
    assert rev1.json()["card"]["repetitions"] == 1
    assert rev1.json()["card"]["is_due"] is False

    state_file = vault_root / "srs" / "state.json"
    assert state_file.is_file()
    persisted = json.loads(state_file.read_text(encoding="utf-8"))
    assert qa_card["card_id"] in persisted["cards"]

    rev2 = client.post(
        "/api/brain/srs/review",
        json={"card_id": qa_card["card_id"], "quality": 5},
        headers=ORIGIN,
    )
    assert rev2.status_code == 200
    assert rev2.json()["card"]["interval_days"] == 6
    assert rev2.json()["card"]["repetitions"] == 2

    # L'export ZIP embarque bien `srs/state.json` (souveraineté ADR-0017)
    zip_res = client.get("/api/brain/export-zip")
    assert zip_res.status_code == 200
    with zipfile.ZipFile(io.BytesIO(zip_res.content), "r") as zf:
        assert "srs/state.json" in zf.namelist()

    # 3. Génération automatique de cartes supplémentaires sur un cours
    course_res = client.post(
        "/api/brain/notes",
        json={
            "title": "Cours Régression Linéaire",
            "folder": "Stats",
            "body": (
                "## Estimateur MCO\n\n"
                "**Moindres Carrés Ordinaires** : minimise la somme des carrés des résidus entre observations et prédictions.\n"
                "**Théorème de Gauss-Markov** : sous homoscédasticité et absence d'autocorrélation, l'estimateur MCO est BLUE.\n"
                "**Multicolinéarité** : gonfle la variance des coefficients estimés lorsque les régresseurs sont corrélés.\n"
            ),
        },
        headers=ORIGIN,
    ).json()
    gen_res = client.post(
        f"/api/brain/notes/{course_res['note_id']}/flashcards",
        json={"count": 3},
        headers=ORIGIN,
    )
    assert gen_res.status_code == 201
    assert gen_res.json()["added_count"] >= 2
    assert "## Cartes mémoire (SRS)" in gen_res.json()["note"]["body"]

    # 4. Mini-quiz QCM d'application + Zoom niveau 4 (3 lignes sans écriture disque)
    quiz_res = client.post(
        "/api/brain/srs/quiz",
        json={"note_id": course_res["note_id"], "count": 3},
        headers=ORIGIN,
    )
    assert quiz_res.status_code == 200
    questions = quiz_res.json()["questions"]
    assert len(questions) >= 2
    for q in questions:
        assert len(q["options"]) == 4
        assert 0 <= q["correct_index"] < 4

    zoom_res = client.post(f"/api/brain/notes/{course_res['note_id']}/zoom-summary", headers=ORIGIN)
    assert zoom_res.status_code == 200
    assert 1 <= len(zoom_res.json()["lines"]) <= 3

    # Zoom Niveau 2 (`key_ideas`) & Niveau 3 (`index_cards` Fiches Bristol) + cache `sha256`
    z_ideas = client.post(
        f"/api/brain/notes/{course_res['note_id']}/zoom",
        json={"kind": "key_ideas"},
        headers=ORIGIN,
    )
    assert z_ideas.status_code == 200
    ideas_payload = z_ideas.json()
    assert ideas_payload["kind"] == "key_ideas"
    assert len(ideas_payload["themes"]) >= 1
    assert len(ideas_payload["themes"][0]["ideas"]) >= 1

    z_bristol = client.post(
        f"/api/brain/notes/{course_res['note_id']}/zoom",
        json={"kind": "index_cards"},
        headers=ORIGIN,
    )
    assert z_bristol.status_code == 200
    bristol_payload = z_bristol.json()
    assert bristol_payload["kind"] == "index_cards"
    assert len(bristol_payload["cards"]) >= 1
    assert bristol_payload["cards"][0]["number"] == 1
    assert bristol_payload["cards"][0]["takeaway"]

    # Deuxième appel (lecture cache SQLite) + `refresh=True`
    z_cached = client.post(
        f"/api/brain/notes/{course_res['note_id']}/zoom",
        json={"kind": "index_cards", "refresh": False},
        headers=ORIGIN,
    )
    assert z_cached.status_code == 200
    assert z_cached.json() == bristol_payload

    # 5. Isolation Bob
    _login(client, "bob")
    assert client.get("/api/brain/srs").json()["cards"] == []
    assert (
        client.post(
            "/api/brain/srs/review",
            json={"card_id": qa_card["card_id"], "quality": 4},
            headers=ORIGIN,
        ).status_code
        == 404
    )


def test_prerequisite_topological_roadmap_depends_on_and_precedes(tmp_path: Path) -> None:
    _, client, _ = _make_app_and_client(tmp_path)
    _login(client, "alice")

    # Chaîne pédagogique : `Algèbre Linéaire` -> `Décomposition SVD` -> `ACP Dimensionnelle`
    n_base = client.post(
        "/api/brain/notes",
        json={
            "title": "Algèbre Linéaire",
            "folder": "Maths",
            "body": "Espaces vectoriels, valeurs propres et matrices orthogonales.",
        },
        headers=ORIGIN,
    ).json()
    n_mid = client.post(
        "/api/brain/notes",
        json={
            "title": "Décomposition SVD",
            "folder": "Maths",
            "body": "Nécessite [[Algèbre Linéaire::depends_on]] pour factoriser toute matrice réelle.",
        },
        headers=ORIGIN,
    ).json()
    n_adv = client.post(
        "/api/brain/notes",
        json={
            "title": "ACP Dimensionnelle",
            "folder": "ML",
            "body": "Réduction de dimension fondée sur [[Décomposition SVD::depends_on]].",
        },
        headers=ORIGIN,
    ).json()
    # Note hors graphe
    client.post(
        "/api/brain/notes",
        json={"title": "Liste de courses", "folder": "Perso", "body": "Acheter du café."},
        headers=ORIGIN,
    )

    pr_res = client.get("/api/brain/prerequisites", params={"target_note_id": n_adv["note_id"]})
    assert pr_res.status_code == 200
    data = pr_res.json()
    assert data["has_cycle"] is False
    titles_in_order = [s["title"] for s in data["steps"]]
    assert titles_in_order == ["Algèbre Linéaire", "Décomposition SVD", "ACP Dimensionnelle"]
    assert data["steps"][0]["level"] == 0
    assert data["steps"][1]["level"] == 1
    assert data["steps"][2]["level"] == 2
