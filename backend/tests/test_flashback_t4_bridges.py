"""Tests d'intégration de la tranche T4 : Backup ZIP, Import `flash2/data` et les 4 Ponts Écosystème monClair."""

from __future__ import annotations

import io
import json
from pathlib import Path
import zipfile

from fastapi.testclient import TestClient
from sqlalchemy import select

from app.auth import hash_password
from app.config import Settings
from app.flashback.models import FbCitationAnchor, FbCourse, FbTheme
from app.flashback.models_learning import FbFlashcard
from app.flashback.routers.bridges_router import router as bridges_router
from app.main import create_app
from app.models import Base, Conversation, FamilyGroup, Message, User, VisualDocument
from app.visual_documents import get_visual_doc_dir


def test_t4_all_four_clair_bridges_backup_zip_and_flash2_import(tmp_path: Path) -> None:
    settings = Settings(
        _env_file=None,
        database_url=f"sqlite:///{tmp_path}/t4_bridges.db",
        app_data_dir=str(tmp_path / "appdata"),
        brain_data_dir=str(tmp_path / "braindata"),
        demo_mode=True,
    )
    app = create_app(settings)
    if not getattr(app.state, "flashback_routers_mounted", False):
        app.include_router(bridges_router)
    Base.metadata.create_all(app.state.engine)
    origin = settings.origins[0]

    with app.state.sessions() as db:
        fam = FamilyGroup(name="Famille Chabert")
        db.add(fam)
        db.flush()

        parent = User(
            username="parent_adm",
            password_hash=hash_password("pass-parent-123"),
            is_admin=True,
            family_group_id=fam.id,
        )
        child = User(
            username="oscar_eleve",
            password_hash=hash_password("pass-oscar-123"),
            is_admin=False,
            family_group_id=fam.id,
        )
        outsider = User(
            username="stranger_user",
            password_hash=hash_password("pass-stranger-123"),
            is_admin=False,
            family_group_id=None,
        )
        db.add_all([parent, child, outsider])
        db.flush()
        parent_id, child_id, outsider_id = parent.id, child.id, outsider.id

        # 1. Conversation monClair pour le pont Tchat -> Cours
        conv = Conversation(
            user_id=parent_id,
            title="Cours sur les suites géométriques",
            model="google/gemini-4-neon",
            theme="Mathématiques",
        )
        db.add(conv)
        db.flush()
        conv_id = conv.id
        db.add_all(
            [
                Message(conversation_id=conv.id, role="user", content="Explique la somme d'une suite géométrique."),
                Message(
                    conversation_id=conv.id,
                    role="assistant",
                    content=r"Pour $q \neq 1$, $S_n = u_0 \frac{1 - q^{n+1}}{1 - q}$.",
                ),
            ]
        )

        # 2. Document Illustré déjà OCRisé avec une figure WebP pour le pont 0-crédit OCR
        vdoc = VisualDocument(
            user_id=parent_id,
            slug="anatomie-coeur",
            title="Anatomie du Cœur",
            filename="coeur.pdf",
            doc_category="biologie",
            ingest_status="ready",
            page_count=2,
            figure_count=1,
            compiled_markdown="# Anatomie du Cœur\n\n![Schéma ventricules](/api/docs/anatomie-coeur/fig_p1.webp)\n\nLe myocarde assure la pompe.",
        )
        db.add(vdoc)
        db.flush()
        vdoc_id = vdoc.id
        vdoc_dir = get_visual_doc_dir(settings.app_data_dir.resolve(), vdoc.id)
        vdoc_dir.mkdir(parents=True, exist_ok=True)
        fake_webp = b"RIFF\x24\x00\x00\x00WEBPVP8 " + b"\x00" * 16
        (vdoc_dir / "fig_p1.webp").write_bytes(fake_webp)

        db.commit()

    p_client = TestClient(app, base_url=origin, headers={"Origin": origin})
    c_client = TestClient(app, base_url=origin, headers={"Origin": origin})
    assert p_client.post("/api/auth/login", json={"username": "parent_adm", "password": "pass-parent-123"}).status_code == 200
    assert c_client.post("/api/auth/login", json={"username": "oscar_eleve", "password": "pass-oscar-123"}).status_code == 200

    # --- PONT 1 : Conversation -> Cours ---
    r_conv = p_client.post(
        "/api/flashback/bridges/from-conversation",
        json={"conversation_id": conv_id, "subject_name": "Mathématiques", "theme_title": "Suites"},
    )
    assert r_conv.status_code == 201, r_conv.text
    conv_course_id = r_conv.json()["course_id"]
    conv_theme_id = r_conv.json()["theme_id"]

    # Ajout d'une flashcard déjà révisée (reps=5, stability=12.0) pour vérifier le reset FSRS lors du partage familial
    with app.state.sessions() as db:
        db.add(
            FbFlashcard(
                user_id=parent_id,
                theme_id=conv_theme_id,
                course_id=conv_course_id,
                front_markdown="Somme géométrique ?",
                back_markdown=r"$u_0 \frac{1-q^{n+1}}{1-q}$",
                stability=12.0,
                difficulty=3.2,
                reps=5,
                lapses=1,
                fsrs_state="review",
            )
        )
        db.commit()

    # --- PONT 2 : Partage Famille (copy -> reset FSRS + rejet hors famille) ---
    r_bad_share = p_client.post(
        f"/api/flashback/courses/{conv_course_id}/share-family",
        json={"mode": "copy", "recipient_user_ids": [outsider_id]},
    )
    assert r_bad_share.status_code == 404

    r_share = p_client.post(
        f"/api/flashback/courses/{conv_course_id}/share-family",
        json={"mode": "copy", "recipient_user_ids": [child_id]},
    )
    assert r_share.status_code == 200, r_share.text
    assert r_share.json()["recipient_count"] == 1

    with app.state.sessions() as db:
        child_card = db.scalar(select(FbFlashcard).where(FbFlashcard.user_id == child_id))
        assert child_card is not None
        assert child_card.reps == 0
        assert child_card.stability == 0.0
        assert child_card.fsrs_state == "new"

    # --- PONT 3 : Export vers Deuxième Cerveau (Brain) puis ré-import depuis Brain ---
    r_to_brain = p_client.post(
        "/api/flashback/bridges/to-brain",
        json={"entity_kind": "course", "entity_id": conv_course_id, "folder": "maths-lycee"},
    )
    assert r_to_brain.status_code == 201, r_to_brain.text
    note_rel = r_to_brain.json()["rel_path"]
    assert note_rel.startswith("maths-lycee/")

    r_from_brain = p_client.post(
        "/api/flashback/bridges/from-brain",
        json={"note_rel_path": note_rel, "subject_name": "Mathématiques", "theme_title": "Imports Brain"},
    )
    assert r_from_brain.status_code == 201, r_from_brain.text

    # --- PONT 4 : Document Illustré -> Cours (0 crédit OCR + réécriture figure WebP) ---
    r_vdoc = p_client.post(
        "/api/flashback/bridges/from-visual-doc",
        json={"visual_doc_id": vdoc_id},
    )
    assert r_vdoc.status_code == 201, r_vdoc.text
    vdoc_course_id = r_vdoc.json()["course_id"]
    with app.state.sessions() as db:
        vc = db.get(FbCourse, vdoc_course_id)
        assert vc is not None
        assert "/api/flashback/ingestion/figures/" in vc.ocr_markdown
        fig_anc = db.scalar(
            select(FbCitationAnchor).where(
                FbCitationAnchor.course_id == vdoc_course_id,
                FbCitationAnchor.locator_kind == "figure",
            )
        )
        assert fig_anc is not None and fig_anc.figure_storage_path is not None

    # --- BACKUP ZIP + RESTAURATION SUR UN AUTRE COMPTE ---
    r_zip = p_client.get("/api/flashback/backup-zip")
    assert r_zip.status_code == 200
    assert r_zip.headers["X-Content-Type-Options"] == "nosniff"
    with zipfile.ZipFile(io.BytesIO(r_zip.content)) as zf:
        manifest = json.loads(zf.read("manifest.json").decode("utf-8"))
        assert manifest["counts"]["courses"] >= 3

    r_restore = c_client.post(
        "/api/flashback/backup-zip/restore",
        files={"file": ("backup.zip", r_zip.content, "application/zip")},
    )
    assert r_restore.status_code == 200, r_restore.text
    assert r_restore.json()["restored_rows"] > 0

    # --- IMPORT DOSSIER FLASH2/DATA ---
    fake_flash2 = tmp_path / "fake_flash2_data"
    (fake_flash2 / "storage" / "raw" / "ext_u1").mkdir(parents=True)
    (fake_flash2 / "storage" / "derived" / "ext_u1" / "figures").mkdir(parents=True)
    (fake_flash2 / "storage" / "raw" / "ext_u1" / "chapitre1.md").write_text(
        "# Chapitre 1 — Optique\n\nLoi de Snell-Descartes : $n_1 \\sin i_1 = n_2 \\sin i_2$.",
        encoding="utf-8",
    )
    (fake_flash2 / "storage" / "derived" / "ext_u1" / "figures" / "schema.png").write_bytes(b"\x89PNG\r\n\x1a\nfake")

    # Refusé pour un non-admin
    assert (
        c_client.post("/api/flashback/bridges/import-flash2", json={"flash2_data_dir": str(fake_flash2)}).status_code
        == 403
    )
    # Autorisé et idempotent pour l'admin
    r_imp = p_client.post(
        "/api/flashback/bridges/import-flash2",
        json={"flash2_data_dir": str(fake_flash2)},
    )
    assert r_imp.status_code == 200, r_imp.text
    assert r_imp.json()["courses"] == 1
    assert r_imp.json()["derived_files"] == 1

    # Catalogue unifié des ponts
    cat = p_client.get("/api/flashback/bridges/clair-catalog")
    assert cat.status_code == 200
    cat_data = cat.json()
    assert len(cat_data["family_members"]) == 1
    assert len(cat_data["conversations"]) >= 1
    assert len(cat_data["visual_docs"]) == 1
    assert len(cat_data["brain_notes"]) >= 1
