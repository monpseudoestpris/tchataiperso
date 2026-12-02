"""Tests d'intégration hors-ligne de la Phase 2 V3 : passages ancrés (`brain_chunks`), RRF & embeddings en cache."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient
import numpy as np

from app.auth import hash_password
from app.brain_chunks import search_anchored_chunks, split_markdown_into_anchored_chunks
from app.brain_index import connect_brain_db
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


def test_split_markdown_preserves_anchors_and_atomic_blocks() -> None:
    md = (
        "[Page 1]\n\nIntroduction générale du cours d'algèbre linéaire.\n\n"
        "[Page 14]\n\nLa décomposition en valeurs singulières s'écrit :\n\n"
        "$$\nA = U \\Sigma V^T\n$$\n\n"
        + ("Explication détaillée du spectre singulier. " * 35)
        + "\n\n## Transcription vidéo\n\n[04:12] Ici l'orateur démontre la règle de sortie sur stop ATR."
    )
    chunks = split_markdown_into_anchored_chunks("Cours Algèbre & Trading", md)
    assert len(chunks) >= 3
    assert any(c.anchor == "page=14" and c.anchor_label == "p. 14" and "$$" in c.content for c in chunks)
    assert any(c.anchor == "t=252" and c.anchor_label == "04:12" for c in chunks)


def test_anchored_search_pdf_video_embeddings_and_cleanup(tmp_path: Path) -> None:
    settings, client, alice_id = _make_app_and_client(tmp_path)
    bdir = settings.resolved_brain_data_dir
    _login(client, "alice")

    # 1. Créer une note de cours PDF multi-pages et une note de transcription vidéo horodatée
    pdf_body = (
        "[Page 1]\n\nPrésentation du cours de thermodynamique classique.\n\n"
        + ("Rappels généraux sur la température et la pression. " * 30)
        + "\n\n[Page 14]\n\nL'entropie de Boltzmann relie la multiplicité microscopique Omega par S = k_B ln(Omega).\n\n"
        "[Page 22]\n\nConclusion sur les cycles de Carnot."
    )
    r_pdf = client.post(
        "/api/brain/notes",
        json={"title": "Cours Thermodynamique", "folder": "Cours", "body": pdf_body},
        headers=ORIGIN,
    )
    assert r_pdf.status_code == 201
    pdf_note_id = r_pdf.json()["note_id"]

    vid_body = (
        "# Stratégie Breakout\n\n"
        "[00:30] Introduction de la séance sur les marchés à terme.\n\n"
        + ("Contexte macroéconomique général et volatilité implicite. " * 30)
        + "\n\n[06:45] Le signal d'entrée pyramide exactement un demi-ATR après la cassure du canal Donchian 20 jours."
    )
    r_vid = client.post(
        "/api/brain/notes",
        json={"title": "Vidéo Donchian", "folder": "Trading", "body": vid_body},
        headers=ORIGIN,
    )
    assert r_vid.status_code == 201
    vid_note_id = r_vid.json()["note_id"]

    # 2. Recherche cross-médias -> retrouve la page exacte `page=14` et le timestamp exact `t=405` (`06:45`)
    r_s1 = client.get("/api/brain/search", params={"q": "Boltzmann multiplicité Omega"})
    assert r_s1.status_code == 200
    hits_1 = r_s1.json()["results"]
    assert any(h["note_id"] == pdf_note_id and h["anchor"] == "page=14" and h["anchor_label"] == "p. 14" for h in hits_1)

    r_s2 = client.get("/api/brain/search", params={"q": "pyramide demi-ATR cassure Donchian"})
    assert r_s2.status_code == 200
    hits_2 = r_s2.json()["results"]
    assert any(h["note_id"] == vid_note_id and h["anchor"] == "t=405" and h["anchor_label"] == "06:45" for h in hits_2)

    # 3. Fusion RRF avec vecteur mis en cache dans `brain_embeddings` (même sans mot-clé commun)
    vec_target = np.array([1.0, 0.0, 0.0, 0.0], dtype=np.float32)
    with connect_brain_db(bdir) as conn:
        ch_row = conn.execute(
            "SELECT chunk_idx, text_hash FROM brain_chunks WHERE user_id = ? AND note_id = ? AND anchor = 'page=14'",
            (alice_id, pdf_note_id),
        ).fetchone()
        assert ch_row is not None
        conn.execute(
            """
            INSERT INTO brain_embeddings (user_id, note_id, chunk_idx, model, dim, vector_blob, text_hash, updated_at)
            VALUES (?, ?, ?, 'test-emb', 4, ?, ?, '2026-12-01T00:00:00Z')
            """,
            (alice_id, pdf_note_id, int(ch_row["chunk_idx"]), vec_target.tobytes(), str(ch_row["text_hash"])),
        )

    vec_hits = search_anchored_chunks(
        bdir,
        alice_id,
        "requête purement conceptuelle",
        limit=5,
        query_embedding=vec_target,
    )
    assert len(vec_hits) >= 1
    assert vec_hits[0]["note_id"] == pdf_note_id
    assert vec_hits[0]["anchor"] == "page=14"

    # 4. Isolation Bob
    _login(client, "bob")
    assert client.get("/api/brain/search", params={"q": "Boltzmann"}).json()["results"] == []

    # 5. Suppression -> purge complète de brain_chunks
    _login(client, "alice")
    assert client.delete(f"/api/brain/notes/{pdf_note_id}", headers=ORIGIN).status_code == 204
    with connect_brain_db(bdir) as conn:
        rem = conn.execute("SELECT COUNT(*) AS c FROM brain_chunks WHERE note_id = ?", (pdf_note_id,)).fetchone()
        assert int(rem["c"]) == 0
