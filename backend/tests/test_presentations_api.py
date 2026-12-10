from __future__ import annotations

import io

from docx import Document
from starlette.testclient import TestClient

from app.auth import hash_password
from app.config import Settings
from app.main import create_app
from app.models import Base, User


def _setup_test_app(tmp_path):
    settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path,
        database_url=f"sqlite:///{tmp_path / 'presentations_api.db'}",
        demo_mode=True,
    )
    app = create_app(settings)
    Base.metadata.create_all(app.state.engine)
    with app.state.sessions() as db:
        admin = User(
            username="admin_pres",
            password_hash=hash_password("AdminPresPass!99"),
            is_admin=True,
            active=True,
        )
        other = User(
            username="other_user",
            password_hash=hash_password("OtherPresPass!99"),
            is_admin=False,
            active=True,
        )
        db.add_all([admin, other])
        db.commit()
    return app, settings


def test_presentations_api_full_lifecycle_plan_edit_stream_regenerate_and_exports(tmp_path):
    app, settings = _setup_test_app(tmp_path)
    origin = settings.origins[0]

    with TestClient(app, base_url=origin, headers={"Origin": origin}) as client:
        login = client.post(
            "/api/auth/login",
            json={"username": "admin_pres", "password": "AdminPresPass!99"},
        )
        assert login.status_code == 200

        # 1. Catalogue presets
        presets = client.get("/api/presentations/presets")
        assert presets.status_code == 200
        presets_json = presets.json()
        assert len(presets_json["styles"]) == 8
        assert presets_json["nano_banana_pro_id"] == "google/gemini-3-pro-image"

        # 2. Import d'un .doc RTF et d'un .docx dans upload-source
        rtf_content = b"{\\rtf1\\ansi Note strat\\'e9gique : objectif +25% sur l'Europe du Nord.}"
        up_doc = client.post(
            "/api/presentations/upload-source",
            files={"file": ("note_comex.doc", rtf_content, "application/msword")},
        )
        assert up_doc.status_code == 201, up_doc.text
        att_doc_id = up_doc.json()["id"]

        docx_buf = io.BytesIO()
        d = Document()
        d.add_paragraph("Feuille de route produit Q4 : déploiement Nano Banana Pro.")
        d.save(docx_buf)
        up_docx = client.post(
            "/api/presentations/upload-source",
            files={
                "file": (
                    "roadmap.docx",
                    docx_buf.getvalue(),
                    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                )
            },
        )
        assert up_docx.status_code == 201
        att_docx_id = up_docx.json()["id"]

        # 3. Création du plan préalable (draft_plan)
        plan_resp = client.post(
            "/api/presentations/plan",
            json={
                "title": "Revue Stratégique Q4",
                "prompt": "Construis une présentation percutante pour le comité de direction.",
                "render_mode": "visual_deck",
                "deck_format": "presenter",
                "length_preset": "short",
                "style_preset": "notebook_editorial",
                "text_blocks": [{"title": "Contexte", "content": "Budget R&D consolidé à 12 M€."}],
                "attachment_ids": [att_doc_id, att_docx_id],
            },
        )
        assert plan_resp.status_code == 201, plan_resp.text
        pres = plan_resp.json()
        pres_id = pres["id"]
        assert pres["status"] == "draft_plan"
        assert pres["sources_count"] == 3
        assert len(pres["slides"]) >= 4

        # 4. Édition d'une slide + ajout + réordonnancement
        first_slide_id = pres["slides"][0]["id"]
        patch_slide = client.patch(
            f"/api/presentations/{pres_id}/slides/{first_slide_id}",
            json={"title": "Ouverture Comité Q4 — Édition validée", "speaker_notes": "Saluer le conseil."},
        )
        assert patch_slide.status_code == 200
        assert patch_slide.json()["title"] == "Ouverture Comité Q4 — Édition validée"

        added = client.post(
            f"/api/presentations/{pres_id}/slides",
            json={"slide_type": "kpi", "title": "KPI Clé 2026", "content_json": {"kpis": [{"value": "12 M€", "label": "R&D"}]}},
        )
        assert added.status_code == 201
        reversed_ids = [s["id"] for s in reversed(added.json()["slides"])]
        reord = client.post(
            f"/api/presentations/{pres_id}/slides/reorder",
            json={"slide_ids": reversed_ids},
        )
        assert reord.status_code == 200
        assert [s["id"] for s in reord.json()["slides"]] == reversed_ids

        # 5. Rendu SSE des images sur le plan validé
        with client.stream(
            "POST",
            f"/api/presentations/{pres_id}/render-stream",
            json={"only_missing": True},
        ) as stream_resp:
            assert stream_resp.status_code == 200
            raw_sse = "".join(stream_resp.iter_text())
        assert "event: slide_ready" in raw_sse
        assert "event: done" in raw_sse

        # 6. Régénération unitaire d'une slide
        regen = client.post(
            f"/api/presentations/{pres_id}/slides/{first_slide_id}/regenerate",
            json={"image_prompt": "Nouvelle couverture minimaliste avec graphique de croissance."},
        )
        assert regen.status_code == 200
        assert regen.json()["image_status"] == "ready"
        assert regen.json()["image_url"] is not None

        # 7. Exports PDF 16:9 et HTML autonome (inline + download)
        pdf_resp = client.get(f"/api/presentations/{pres_id}/pdf")
        assert pdf_resp.status_code == 200
        assert pdf_resp.headers["content-type"] == "application/pdf"
        assert pdf_resp.content.startswith(b"%PDF-")

        html_inline = client.get(f"/api/presentations/{pres_id}/html")
        assert html_inline.status_code == 200
        assert "sandbox allow-scripts" in html_inline.headers.get("content-security-policy", "")
        assert "frame-ancestors 'self'" in html_inline.headers.get("content-security-policy", "")

        html_dl = client.get(f"/api/presentations/{pres_id}/html?download=1")
        assert html_dl.status_code == 200
        assert "attachment;" in html_dl.headers.get("content-disposition", "")
        assert "data:image/png;base64," in html_dl.text

        # 8. Génération directe 1 clic en SSE
        with client.stream(
            "POST",
            "/api/presentations/generate-stream",
            json={
                "prompt": "Présentation express sur l'architecture souveraine.",
                "render_mode": "hybrid",
                "deck_format": "detailed",
                "length_preset": "short",
                "style_preset": "swiss_minimal",
            },
        ) as direct_resp:
            assert direct_resp.status_code == 200
            direct_sse = "".join(direct_resp.iter_text())
        assert "event: plan_ready" in direct_sse
        assert "event: done" in direct_sse

        # 9. Vérification isolation multi-tenant : un autre utilisateur reçoit 404
        login_other = client.post(
            "/api/auth/login",
            json={"username": "other_user", "password": "OtherPresPass!99"},
        )
        assert login_other.status_code == 200
        assert client.get("/api/presentations").json() == []
        assert client.get(f"/api/presentations/{pres_id}").status_code == 404
        assert client.get(f"/api/presentations/{pres_id}/pdf").status_code == 404

        # Retour admin et suppression
        client.post(
            "/api/auth/login",
            json={"username": "admin_pres", "password": "AdminPresPass!99"},
        )
        del_resp = client.delete(f"/api/presentations/{pres_id}")
        assert del_resp.status_code == 204
