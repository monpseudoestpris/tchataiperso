"""Tests d'intégration hors-ligne de la Phase 5 V3 : figures PDF, anti-link-rot, statuts médias, `brain_views` & entropie."""

from __future__ import annotations

import io
from pathlib import Path

from fastapi.testclient import TestClient
from PIL import Image

from app.auth import hash_password
from app.brain_io import save_anti_link_rot_copy
from app.brain_triage import _extract_source_text_for_summary, sanitize_summary_markdown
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


def test_pdf_course_figure_extraction_rich_status_and_anti_link_rot(tmp_path: Path) -> None:
    settings, client, alice_id = _make_app_and_client(tmp_path)
    vault_root = get_user_vault_root(settings.resolved_brain_data_dir, alice_id)
    _login(client, "alice")

    # 1. Créer un vrai PDF contenant un schéma 120x120 embarqué (via Pillow)
    diagram = Image.new("RGB", (120, 120), color=(36, 99, 235))
    pdf_buf = io.BytesIO()
    diagram.save(pdf_buf, format="PDF")
    pdf_bytes = pdf_buf.getvalue()

    imp_res = client.post(
        "/api/brain/import-file",
        files={"file": ("cours_optique.pdf", pdf_bytes, "application/pdf")},
        data={"folder": "Cours"},
        headers=ORIGIN,
    )
    assert imp_res.status_code == 201
    note_id = imp_res.json()["note_id"]

    detail = client.get(f"/api/brain/notes/{note_id}").json()
    assert "## Schémas & Figures extraits" in detail["body"]
    figures = detail["frontmatter"].get("extracted_figures") or []
    assert len(figures) == 1
    fig_url = figures[0]["asset_url"]
    assert client.get(fig_url).status_code == 200

    # La vue Galerie reçoit bien `cover_url` et `media_status == 'à voir'`
    list_items = client.get("/api/brain/notes").json()["notes"]
    summary = next(n for n in list_items if n["note_id"] == note_id)
    assert summary["cover_url"] == fig_url
    assert summary["media_status"] == "à voir"

    # 2. Mise à jour du statut de la ressource (`à voir` -> `en cours` -> `terminé`) + isolation Bob
    pdf_asset_url = imp_res.json()["asset_url"]
    _login(client, "bob")
    assert (
        client.patch(
            f"/api/brain/notes/{note_id}/attachment-status",
            json={"asset_url": pdf_asset_url, "status": "terminé"},
            headers=ORIGIN,
        ).status_code
        == 404
    )

    _login(client, "alice")
    st_res = client.patch(
        f"/api/brain/notes/{note_id}/attachment-status",
        json={"asset_url": pdf_asset_url, "status": "terminé"},
        headers=ORIGIN,
    )
    assert st_res.status_code == 200
    assert st_res.json()["status"] == "terminé"
    refreshed_summary = next(n for n in client.get("/api/brain/notes").json()["notes"] if n["note_id"] == note_id)
    assert refreshed_summary["media_status"] == "terminé"

    # 3. Copie locale anti-link-rot horodatée dans `assets/` : ne doit JAMAIS créer une seconde note ni un dossier `assets`
    archived_at, archive_rel = save_anti_link_rot_copy(
        vault_root,
        title="Article Souverain",
        source_url="https://example.org/article",
        raw_text="Contenu intégral préservé localement contre la disparition du lien.",
    )
    assert archived_at
    assert archive_rel.endswith(".txt")
    archive_file = vault_root / archive_rel
    assert archive_file.is_file()
    assert "Contenu intégral préservé localement" in archive_file.read_text(encoding="utf-8")

    # Même si un ancien fichier `.md` trainait dans `assets/`, `sync_user_vault` l'ignore et ne crée pas de note doublon
    legacy_asset_md = vault_root / "assets" / "archive_legacy.md"
    legacy_asset_md.write_text("# Archive locale — Ancienne vidéo\n\nTexte", encoding="utf-8")
    all_notes_after_archive = client.get("/api/brain/notes").json()["notes"]
    assert all(n["folder"].lower() != "assets" for n in all_notes_after_archive)
    assert not any("Archive locale" in n["title"] for n in all_notes_after_archive)


def test_brain_views_git_free_telemetry_and_visual_entropy_fading(tmp_path: Path) -> None:
    settings, client, alice_id = _make_app_and_client(tmp_path)
    vault_root = get_user_vault_root(settings.resolved_brain_data_dir, alice_id)
    _login(client, "alice")

    cold = client.post(
        "/api/brain/notes",
        json={
            "title": "Note Oubliée 2024",
            "folder": "Notes",
            "status": "seed",
            "body": "Idée ancienne non relue depuis plus d'un an.",
        },
        headers=ORIGIN,
    ).json()
    cold_id = cold["note_id"]
    cold_path = vault_root / cold["rel_path"]
    parsed = parse_note_content(cold["rel_path"], cold_path.read_text(encoding="utf-8"))
    fm = dict(parsed.frontmatter)
    fm["updated_at"] = "2024-02-01T00:00:00+00:00"
    fm["created_at"] = "2024-02-01T00:00:00+00:00"
    write_text_atomic(cold_path, serialize_markdown(fm, parsed.body))
    sha_before_views = parse_note_content(cold["rel_path"], cold_path.read_text(encoding="utf-8")).sha256

    # Avant lecture : la note froide (> 365 j, 0 vue, non épinglée) a une opacité d'entropie réduite (`0.52`)
    notes_before = client.get("/api/brain/notes").json()["notes"]
    cold_summary = next(n for n in notes_before if n["note_id"] == cold_id)
    assert cold_summary["view_count"] == 0
    assert cold_summary["entropy_opacity"] == 0.52

    # Deux lectures via `GET /api/brain/notes/{id}` : incrémente `view_count` sans toucher le fichier `.md` (`sha256` intact)
    g1 = client.get(f"/api/brain/notes/{cold_id}").json()
    g2 = client.get(f"/api/brain/notes/{cold_id}").json()
    assert g1["view_count"] == 1
    assert g2["view_count"] == 2
    sha_after_views = parse_note_content(cold["rel_path"], cold_path.read_text(encoding="utf-8")).sha256
    assert sha_after_views == sha_before_views

    # Après lecture récente : `last_viewed_at` ramène l'opacité d'entropie à `1.0` !
    notes_after = client.get("/api/brain/notes").json()["notes"]
    warmed_summary = next(n for n in notes_after if n["note_id"] == cold_id)
    assert warmed_summary["view_count"] == 2
    assert warmed_summary["entropy_opacity"] == 1.0


def test_summary_currency_sanitization_and_existing_pct_reanalysis(tmp_path: Path) -> None:
    _, client, _ = _make_app_and_client(tmp_path)
    _login(client, "alice")

    raw_llm_md = (
        "## 📊 Étape 2 : Surachat\n\n"
        "L&#x27;objectif\u200b : consolidation entre **$58\\,000\\,\\$$** et **$67\\,100\\,\\$$** "
        "(ou $120\\,€$ et $75\\%$) avec \\(RSI > 70\\) et `code\\,brut`.\n"
        "Un rallye de $23\\,\\$$ à $62\\,\\$$ avec condition ($RSI > 70$).\n"
    )
    cleaned = sanitize_summary_markdown(raw_llm_md)
    assert cleaned.startswith("### 📊 Étape 2")
    assert "L'objectif" in cleaned
    assert "\u200b" not in cleaned
    assert "58 000 $" in cleaned
    assert "67 100 $" in cleaned
    assert "120 €" in cleaned
    assert "75 %" in cleaned
    assert "23 $" in cleaned and "62 $" in cleaned
    assert "$RSI > 70$" in cleaned
    assert "`code\\,brut`" in cleaned

    note_body = (
        "# Améliorer le RSI\n\nSource : https://www.youtube.com/watch?v=demo123\n\n---\n\n"
        "## Synthèse détaillée (75 %)\n\n"
        "### Introduction\n\nTexte intro.\n\n---\n\n## 💡 Conclusion\n\nAncienne conclusion.\n\n---\n\n"
        "## Transcript / Contenu intégral\n\n"
        + ("Voici le texte complet du transcript original sur le RSI et le momentum haussier. " * 12)
    )
    created = client.post(
        "/api/brain/notes",
        json={"title": "Améliorer le RSI", "folder": "Trading", "body": note_body},
        headers=ORIGIN,
    ).json()

    # `_extract_source_text_for_summary` extrait uniquement le Transcript intégral sans re-résumer l'ancienne synthèse
    extracted_src = _extract_source_text_for_summary(note_body)
    assert "Ancienne conclusion" not in extracted_src
    assert "transcript original sur le RSI" in extracted_src

    # L'endpoint `/analyze` détecte `existing_summary_pct == 75` et génère un nouveau résumé à `35 %` sur demande
    an_res = client.post(
        f"/api/brain/notes/{created['note_id']}/analyze",
        json={"summary_pct": 35},
        headers=ORIGIN,
    )
    assert an_res.status_code == 200
    an_data = an_res.json()
    assert an_data["existing_summary_pct"] == 75
    assert an_data["summary_pct"] == 35
    assert len(an_data["suggested_summary"]) >= 100

