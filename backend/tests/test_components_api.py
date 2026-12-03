"""Tests d'intégration REST, isolation `user_id`, versionnement, recettes et ponts de sortie pour `/api/components` (T3)."""

from __future__ import annotations

from pathlib import Path

from app.chat_studio_agent import detect_studio_tool_domains, parse_explicit_slash_command
from app.chat_studio_tools import StudioToolContext, execute_chat_studio_tool
from app.config import Settings
from app.models import User
from tests.test_api import authenticated_client


def test_components_crud_isolation_versioning_runs_and_bridges(tmp_path: Path) -> None:
    import asyncio

    settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path / "app_data",
        finance_data_dir=tmp_path / "finance_data",
        database_url=f"sqlite:///{tmp_path}/components_api.db",
        demo_mode=True,
    )

    with authenticated_client(settings) as client:
        # 1. Listing returns starter templates cleanly
        listing = client.get("/api/components")
        assert listing.status_code == 200
        data = listing.json()
        assert data["components"] == []
        assert len(data["starter_templates"]) >= 5

        # 2. Clone starter template
        cloned_resp = client.post("/api/components/tpl_coach_progression_etat/clone")
        assert cloned_resp.status_code == 201
        coach = cloned_resp.json()
        coach_id = coach["id"]
        assert coach["state_enabled"] is True
        assert coach["user_state_json"]["seances_terminees"] == 0

        # 3. Update creates version snapshot & supports rollback
        patch_resp = client.patch(
            f"/api/components/{coach_id}",
            json={"mission": "Nouvelle mission v2", "is_pinned": True},
        )
        assert patch_resp.status_code == 200
        updated = patch_resp.json()
        assert updated["version_number"] == 2
        assert updated["is_pinned"] is True
        assert len(updated["versions_history"]) == 1

        rollback_resp = client.patch(
            f"/api/components/{coach_id}",
            json={"restore_version": 1},
        )
        assert rollback_resp.status_code == 200
        assert rollback_resp.json()["mission"] != "Nouvelle mission v2"

        # 4. Self-referencing DAG cycle rejected with 422
        cycle_resp = client.patch(
            f"/api/components/{coach_id}",
            json={
                "manifest": {
                    "ui_bricks": [
                        {"id": "sub_self", "kind": "sub_component", "sub_component_id": coach_id}
                    ]
                }
            },
        )
        assert cycle_resp.status_code == 422

        # 5. Execute component (creates run + updates persistent state) + follow-up chat
        exec1 = client.post(
            f"/api/components/{coach_id}/execute",
            json={"inputs": {"theme": "SQL Indexation", "niveau": "4"}},
        )
        assert exec1.status_code == 200
        run1 = exec1.json()["run"]
        assert exec1.json()["user_state_json"]["seances_terminees"] == 1

        exec2 = client.post(
            f"/api/components/{coach_id}/execute",
            json={"run_id": run1["id"], "chat_message": "Donne-moi un cas pratique B-Tree"},
        )
        assert exec2.status_code == 200
        assert len(exec2.json()["run"]["messages"]) == 2
        assert exec2.json()["user_state_json"]["seances_terminees"] == 2

        # 6. Export & Import portable JSON recipe (sanitized)
        exp_resp = client.get(f"/api/components/{coach_id}/export")
        assert exp_resp.status_code == 200
        recipe = exp_resp.json()
        assert "user_state_json" not in recipe
        recipe["name"] = "Coach Importé"
        imp_resp = client.post("/api/components/import", json=recipe)
        assert imp_resp.status_code == 201
        assert imp_resp.json()["name"] == "Coach Importé"

        # 7. Output bridges: Chat, Page, Presentation
        b_chat = client.post(
            f"/api/components/{coach_id}/runs/{run1['id']}/bridge",
            json={"target": "chat"},
        )
        assert b_chat.status_code == 200
        assert b_chat.json()["conversation_id"]

        b_page = client.post(
            f"/api/components/{coach_id}/runs/{run1['id']}/bridge",
            json={"target": "page"},
        )
        assert b_page.status_code == 200
        assert b_page.json()["page_id"]

        b_pres = client.post(
            f"/api/components/{coach_id}/runs/{run1['id']}/bridge",
            json={"target": "presentation"},
        )
        assert b_pres.status_code == 200
        assert b_pres.json()["presentation_id"]

        # 8. Custom HTML UI generation (`ADR-0006` sandboxed)
        ui_resp = client.post(
            f"/api/components/{coach_id}/generate-ui",
            json={"design_notes": "Thème sombre compact"},
        )
        assert ui_resp.status_code == 200
        assert ui_resp.json()["render_mode"] == "custom_html"
        assert "CLAIR_COMPONENT_CALL" in ui_resp.json()["custom_html"]

        # 9. Cross-user isolation: another user's private component is 404, shared template is clonable without state leak
        sessions = client.app.state.sessions
        with sessions() as db:
            user_a = db.query(User).first()
            assert user_a is not None
            bob = User(username="bob_other", password_hash="x", is_admin=False, active=True)
            db.add(bob)
            db.flush()
            from app.models import DynamicComponent

            priv_bob = DynamicComponent(
                user_id=bob.id,
                name="Outil Privé Bob",
                slug="outil-prive-bob",
                is_shared_template=False,
                user_state_json={"secret_token": "xyz"},
            )
            shared_bob = DynamicComponent(
                user_id=bob.id,
                name="Modèle Partagé Bob",
                slug="modele-partage-bob",
                is_shared_template=True,
                user_state_json={"secret_bob_score": 999},
            )
            db.add_all([priv_bob, shared_bob])
            db.commit()
            priv_bob_id = priv_bob.id
            shared_bob_id = shared_bob.id
            user_a_id = user_a.id

        assert client.get(f"/api/components/{priv_bob_id}").status_code == 404
        assert client.post(f"/api/components/{priv_bob_id}/clone").status_code == 404

        clone_shared = client.post(f"/api/components/{shared_bob_id}/clone")
        assert clone_shared.status_code == 201
        assert "secret_bob_score" not in str(clone_shared.json()["user_state_json"])

        # 10. Chat Studio Tool & Slash Commands integration
        assert "components" in detect_studio_tool_domains("Crée un composant dynamique de suivi énergétique")
        slash_c = parse_explicit_slash_command("/composant Analyseur de contrats")
        assert slash_c is not None
        assert slash_c[0] == "components"
        assert slash_c[1] == "studio_components"
        assert slash_c[2]["prompt"] == "Analyseur de contrats"

        ctx_a = StudioToolContext(
            settings=settings,
            sessions=sessions,
            user_id=user_a_id,
            upload_dir=tmp_path / "uploads",
            model=settings.default_model,
        )
        res_create = asyncio.run(
            execute_chat_studio_tool(
                "studio_components",
                {"operation": "create_draft", "prompt": "Veille boursière et KPI"},
                ctx_a,
            )
        )
        assert res_create["created"] is True
        assert ctx_a.emitted_actions[-1].studio == "components"

        # 11. Rich visual bricks (Map GPS, Mind Map, Timeline, Checklist) execute cleanly
        geo_clone = client.post("/api/components/tpl_explorateur_geo_mindmap/clone")
        assert geo_clone.status_code == 201
        geo_comp_id = geo_clone.json()["id"]
        geo_exec = client.post(
            f"/api/components/{geo_comp_id}/execute",
            json={"inputs": {"sujet": "Semi-conducteurs mondiaux"}},
        )
        assert geo_exec.status_code == 200
        geo_out = geo_exec.json()["run"]["outputs"]
        assert len(geo_out["map"]["points"]) >= 3
        assert len(geo_out["mind_map"]["branches"]) >= 2
        assert len(geo_out["timeline"]) >= 2
        assert len(geo_out["checklist"]) >= 2

        # 12. Artifact UI SSE streaming, versioning & tenant isolation
        stream_bob_forbidden = client.post(
            f"/api/components/{priv_bob_id}/artifact-ui/stream",
            json={"design_notes": "Layout 3 colonnes"},
        )
        assert "Composant introuvable" in stream_bob_forbidden.text

        stream_resp = client.post(
            f"/api/components/{geo_comp_id}/artifact-ui/stream",
            json={
                "design_notes": "Grille moderne aérée",
                "picked_selector": "div.shell",
                "picked_html": "<div class='shell'>Test</div>",
            },
        )
        assert stream_resp.status_code == 200
        body_text = stream_resp.text
        assert '"type": "chunk"' in body_text
        assert '"type": "done"' in body_text
        assert "window.clair" in body_text
        refreshed = client.get(f"/api/components/{geo_comp_id}").json()
        assert refreshed["render_mode"] == "custom_html"
        assert refreshed["version_number"] >= 2
        assert len(refreshed["versions_history"]) >= 1
