"""Tests d'intégration hors-ligne de la Phase 3 V3 : Resurfacing en marge, Jardinier Patch-Only & Synthèse multi-sources."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from app.auth import hash_password
from app.brain_index import connect_brain_db
from app.brain_vault import get_user_vault_root, parse_note_content, serialize_markdown, write_text_atomic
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


def test_resurface_margin_and_multisource_synthesis_with_anchored_links(tmp_path: Path) -> None:
    settings, client, alice_id = _make_app_and_client(tmp_path)
    bdir = settings.resolved_brain_data_dir
    _login(client, "alice")

    pdf_res = client.post(
        "/api/brain/notes",
        json={
            "title": "Cours Gestion du Risque",
            "folder": "Cours",
            "body": (
                "[Page 1]\n\nIntroduction au dimensionnement des positions.\n\n"
                + ("Rappels statistiques généraux sur la variance de portefeuille. " * 25)
                + "\n\n[Page 14]\n\nLe critère de Kelly fractionnaire dimensionne la taille optimale selon la volatilité ATR."
            ),
        },
        headers=ORIGIN,
    )
    assert pdf_res.status_code == 201
    pdf_id = pdf_res.json()["note_id"]

    vid_res = client.post(
        "/api/brain/notes",
        json={
            "title": "Conférence Turtle Breakout",
            "folder": "Trading",
            "body": (
                "[00:20] Ouverture de la conférence.\n\n"
                + ("Présentation historique des marchés de matières premières. " * 25)
                + "\n\n[06:45] En pratique on limite le risque par unité à 1 % du capital avec un stop 2 ATR."
            ),
        },
        headers=ORIGIN,
    )
    assert vid_res.status_code == 201
    vid_id = vid_res.json()["note_id"]

    draft_res = client.post(
        "/api/brain/notes",
        json={
            "title": "Brouillon Stratégie",
            "folder": "Projets",
            "body": "Je rédige mon plan de dimensionnement optimal avec volatilité ATR et critère de Kelly.",
        },
        headers=ORIGIN,
    )
    assert draft_res.status_code == 201
    draft_id = draft_res.json()["note_id"]

    # 1. Resurfacing temps réel en marge : remonte les passages anciens liés sans s'auto-citer
    resurf = client.post(
        "/api/brain/resurface",
        json={
            "note_id": draft_id,
            "passage": "Comment calibrer la taille optimale d'une position avec la volatilité ATR et le critère de Kelly ?",
            "limit": 3,
        },
        headers=ORIGIN,
    )
    assert resurf.status_code == 200
    hits = resurf.json()["hits"]
    assert len(hits) >= 1
    assert all(h["note_id"] != draft_id for h in hits)
    assert any(h["note_id"] == pdf_id and h["anchor"] == "page=14" for h in hits)

    # 2. Dossier de synthèse multi-sources à la volée avec citations ancrées résolues dans `brain_links`
    synth_res = client.post(
        "/api/brain/synthesize",
        json={
            "note_ids": [pdf_id, vid_id],
            "title": "Dossier Risque & ATR",
            "folder": "Synthèses",
            "topic_focus": "Calibrage ATR et Kelly",
        },
        headers=ORIGIN,
    )
    assert synth_res.status_code == 201
    synth_id = synth_res.json()["note_id"]

    synth_detail = client.get(f"/api/brain/notes/{synth_id}").json()
    assert "[[Cours Gestion du Risque#page=14|Cours Gestion du Risque (p. 14)]]" in synth_detail["body"]
    assert "[[Conférence Turtle Breakout#t=405|Conférence Turtle Breakout (06:45)]]" in synth_detail["body"]

    # Vérifier que `_resolve_user_links` a bien résolu `target_note_id` malgré le suffixe `#page=14` / `#t=405`
    with connect_brain_db(bdir) as conn:
        resolved_targets = {
            str(r["target_note_id"])
            for r in conn.execute(
                "SELECT target_note_id FROM brain_links WHERE user_id = ? AND source_note_id = ? AND target_note_id IS NOT NULL",
                (alice_id, synth_id),
            ).fetchall()
        }
    assert pdf_id in resolved_targets
    assert vid_id in resolved_targets

    # 3. Isolation Bob
    _login(client, "bob")
    bob_resurf = client.post(
        "/api/brain/resurface",
        json={"note_id": "bob-draft-1", "passage": "dimensionnement optimal volatilité ATR critère de Kelly", "limit": 3},
        headers=ORIGIN,
    )
    assert bob_resurf.status_code == 200
    assert bob_resurf.json()["hits"] == []

    bob_synth = client.post(
        "/api/brain/synthesize",
        json={"note_ids": [pdf_id, vid_id], "title": "Tentative IDOR"},
        headers=ORIGIN,
    )
    assert bob_synth.status_code == 422


def test_gardener_contradictions_compost_sha256_guard_and_orphan_merge(tmp_path: Path) -> None:
    settings, client, alice_id = _make_app_and_client(tmp_path)
    bdir = settings.resolved_brain_data_dir
    vault_root = get_user_vault_root(bdir, alice_id)
    _login(client, "alice")

    # Deux notes proches sur le même sujet dont l'une exprime une opposition explicite -> patch `contradiction`
    n1 = client.post(
        "/api/brain/notes",
        json={
            "title": "Règle Moyennage Trading",
            "folder": "Trading",
            "tags": ["trading", "risque"],
            "body": (
                "En gestion de portefeuille actions et contrats à terme, le moyennage à la baisse sur une position "
                "perdante augmente la taille d'exposition sur support technique."
            ),
        },
        headers=ORIGIN,
    ).json()
    n2 = client.post(
        "/api/brain/notes",
        json={
            "title": "Discipline Anti-Moyennage",
            "folder": "Trading",
            "tags": ["trading", "risque"],
            "body": (
                "En gestion de portefeuille actions et contrats à terme, il ne faut jamais pratiquer le moyennage "
                "à la baisse sur une position perdante : c'est interdit et faux selon la règle de survie."
            ),
        },
        headers=ORIGIN,
    ).json()

    # Une note froide ancienne (> 180 jours) non épinglée -> patch `compost`
    stale = client.post(
        "/api/brain/notes",
        json={
            "title": "Vieille Note Brouillon 2024",
            "folder": "Notes",
            "status": "seed",
            "body": "Idée temporaire non touchée depuis plus d'un an.",
        },
        headers=ORIGIN,
    ).json()
    stale_path = vault_root / stale["rel_path"]
    stale_parsed = parse_note_content(stale["rel_path"], stale_path.read_text(encoding="utf-8"))
    stale_fm = dict(stale_parsed.frontmatter)
    stale_fm["updated_at"] = "2024-01-10T10:00:00+00:00"
    stale_fm["created_at"] = "2024-01-10T10:00:00+00:00"
    stale_fm["date"] = "2024-01-10"
    write_text_atomic(stale_path, serialize_markdown(stale_fm, stale_parsed.body))

    # Scan du Jardinier
    scan_res = client.post("/api/brain/gardener/scan?compost_days=180", headers=ORIGIN)
    assert scan_res.status_code == 200
    scan_data = scan_res.json()
    patches = scan_data["patches"]
    kinds = {p["source_kind"] for p in patches}
    assert "contradiction" in kinds
    assert "compost" in kinds
    assert len(scan_data["orphan_trio"]) >= 2

    contradiction_patch = next(p for p in patches if p["source_kind"] == "contradiction")
    compost_patch = next(p for p in patches if p["source_kind"] == "compost" and p["note_id"] == stale["note_id"])

    # Simuler une édition utilisateur concurrente AVANT clic sur "Valider" pour tester la garde `sha256`
    target_note_id = contradiction_patch["note_id"]
    cur_detail = client.get(f"/api/brain/notes/{target_note_id}").json()
    upd_res = client.patch(
        f"/api/brain/notes/{target_note_id}",
        json={"body": cur_detail["body"] + "\n\nAjout manuel récent de l'utilisateur à préserver absolument."},
        headers=ORIGIN,
    )
    assert upd_res.status_code == 200

    # Isolation Bob sur les patches d'Alice
    _login(client, "bob")
    assert client.post(f"/api/brain/patches/{contradiction_patch['id']}/apply", headers=ORIGIN).status_code == 404

    # Alice valide le patch de contradiction -> l'ajout manuel ET la tension épistémique sont tous deux préservés !
    _login(client, "alice")
    app_res = client.post(f"/api/brain/patches/{contradiction_patch['id']}/apply", headers=ORIGIN)
    assert app_res.status_code == 200
    after_detail = client.get(f"/api/brain/notes/{target_note_id}").json()
    assert "Ajout manuel récent de l'utilisateur à préserver absolument." in after_detail["body"]
    assert "Tension épistémique détectée" in after_detail["body"]
    assert "::contradicts]]" in after_detail["body"]

    # Alice ignore la proposition de compost -> la note reste `seed`
    dis_res = client.post(f"/api/brain/patches/{compost_patch['id']}/dismiss", headers=ORIGIN)
    assert dis_res.status_code == 200
    assert client.get(f"/api/brain/notes/{stale['note_id']}").json()["status"] == "seed"

    # Fusion douce d'une note orpheline dans une note cible (zéro perte de texte)
    merge_res = client.post(
        "/api/brain/gardener/merge",
        json={"source_note_id": stale["note_id"], "target_note_id": n1["note_id"]},
        headers=ORIGIN,
    )
    assert merge_res.status_code == 200
    merged_target = client.get(f"/api/brain/notes/{n1['note_id']}").json()
    archived_source = client.get(f"/api/brain/notes/{stale['note_id']}").json()
    assert "Idée temporaire non touchée depuis plus d'un an." in merged_target["body"]
    assert archived_source["status"] == "archive"
    assert archived_source["frontmatter"]["merged_into"] == n1["note_id"]
