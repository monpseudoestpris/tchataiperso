"""Tests de bout en bout et unitaires du Studio « Arène de Réflexion »."""

from __future__ import annotations

import io
import json
from pathlib import Path

from fastapi.testclient import TestClient
from PIL import Image

from app.arena_engine import (
    build_cross_exam_messages,
    build_round1_messages,
    build_verdict_messages,
    extract_stance_badge,
    strip_stance_marker,
)
from app.auth import hash_password
from app.config import Settings
from app.main import create_app
from app.models import Base, User


def _make_client(tmp_path: Path) -> TestClient:
    settings = Settings(
        _env_file=None,
        database_url=f"sqlite:///{tmp_path / 'arena_test.db'}",
        app_data_dir=tmp_path / "data",
        brain_data_dir=tmp_path / "brain_data",
        brain_git_enabled=False,
        demo_mode=True,
    )
    app = create_app(settings)
    Base.metadata.create_all(app.state.engine)
    with app.state.sessions() as db:
        db.add(User(username="root_boot_admin", password_hash=hash_password("BootAdminPass123!"), is_admin=True, active=True))
        db.commit()
    return TestClient(app, base_url=settings.origins[0], headers={"Origin": settings.origins[0]})


def _register_user(client: TestClient, username: str, password: str = "ArenaPass123!") -> None:
    with client.app.state.sessions() as db:
        db.add(User(username=username, password_hash=hash_password(password), is_admin=False, active=True))
        db.commit()
    res = client.post("/api/auth/login", json={"username": username, "password": password})
    assert res.status_code == 200, res.text


def _parse_sse(raw_text: str) -> list[dict]:
    events: list[dict] = []
    for line in raw_text.splitlines():
        if line.startswith("data: "):
            payload = line[6:].strip()
            if payload:
                events.append(json.loads(payload))
    return events


def test_stance_badge_extraction_and_thinking_privacy():
    assert extract_stance_badge("Peu importe", 1) == "initial"
    assert extract_stance_badge("[POSITION: MAINTIENT]\n### Critiques", 2) == "maintains"
    assert extract_stance_badge("**[POSITION: AJUSTE]**\n### Critiques", 2) == "adjusts"
    assert extract_stance_badge("[POSITION: SE RALLIE]\n### Critiques", 3) == "concedes"
    assert strip_stance_marker("[POSITION: AJUSTE]\n\n### Critiques").startswith("### Critiques")

    msgs = build_cross_exam_messages(
        {"id": "s1", "label": "Formaliste", "model": "google/gemini-4-neon", "posture": "formalist"},
        round_number=2,
        prior_turns=[
            {
                "round_number": 1,
                "seat_id": "s2",
                "seat_label": "Sceptique",
                "model": "deepseek/deepseek-r1",
                "thinking": "PRIVATE_SECRET_CHAIN_OF_THOUGHT_DO_NOT_LEAK",
                "content": "Argument public visible sur la complexité O(n^2).",
            }
        ],
        topic="Tri rapide vs Timsort",
        user_directive="Contrainte mémoire 16 Mo max.",
    )
    full_prompt = "\n".join(m["content"] for m in msgs)
    assert "PRIVATE_SECRET_CHAIN_OF_THOUGHT_DO_NOT_LEAK" not in full_prompt
    assert "Argument public visible sur la complexité O(n^2)." in full_prompt
    assert "Contrainte mémoire 16 Mo max." in full_prompt


def test_arena_full_lifecycle_3_models_and_bridges(tmp_path: Path):
    client = _make_client(tmp_path)
    _register_user(client, "alice_arena")

    # 1. Presets
    presets_res = client.get("/api/arena/presets")
    assert presets_res.status_code == 200
    presets_data = presets_res.json()
    assert presets_data["min_seats"] == 2
    assert presets_data["max_seats"] == 6
    assert len(presets_data["presets"]) >= 3

    # 2. Panels favoris (3 modèles)
    seats = [
        {"id": "s1", "label": "Neon Formaliste", "model": "google/gemini-4-neon", "posture": "formalist", "reasoning_effort": "high"},
        {"id": "s2", "label": "R1 Sceptique", "model": "deepseek/deepseek-r1", "posture": "skeptic", "reasoning_effort": "high"},
        {"id": "s3", "label": "Hydrogen Pragmatique", "model": "google/gemini-4-hydrogen", "posture": "pragmatist", "reasoning_effort": "medium"},
    ]
    panel_res = client.post(
        "/api/arena/panels",
        json={"name": "Trio Algo", "description": "Mon panel algo", "seats": seats, "judge_model": "google/gemini-4-neon"},
    )
    assert panel_res.status_code == 201, panel_res.text
    panel_id = panel_res.json()["id"]
    assert len(client.get("/api/arena/panels").json()["panels"]) == 1

    # Validation bornes (<2 sièges rejeté, modèle dangereux rejeté, Vertex publishers/... accepté)
    bad_seats = client.post("/api/arena/panels", json={"name": "Solo", "seats": [seats[0]]})
    assert bad_seats.status_code == 422
    bad_model = client.post(
        "/api/arena/panels",
        json={"name": "Bad", "seats": [seats[0], {**seats[1], "model": "../etc/passwd"}]},
    )
    assert bad_model.status_code == 422
    vertex_panel = client.post(
        "/api/arena/panels",
        json={
            "name": "Vertex Multi-Slash",
            "seats": [
                {**seats[0], "model": "publishers/google/models/gemini-neon-latest"},
                {**seats[1], "model": "google/gemini-hydrogen@latest"},
            ],
            "judge_model": "publishers/google/models/gemini-hydrogen-latest",
        },
    )
    assert vertex_panel.status_code == 201, vertex_panel.text

    # 3. Créer un débat avec 3 modèles + code + pièce jointe
    debate_res = client.post(
        "/api/arena/debates",
        json={
            "topic": "Faut-il utiliser un B-Tree ou un LSM-Tree pour un moteur de séries temporelles local ?",
            "context_code": "def append_point(ts: int, val: float) -> None:\n    pass",
            "attachments": [{"filename": "notes.txt", "content": "100k insertions/sec", "mime_type": "text/plain"}],
            "preset_kind": "algorithm",
            "seats": seats,
            "judge_model": "google/gemini-4-neon",
            "target_rounds": 2,
            "step_by_step": True,
            "web_search_enabled": True,
        },
    )
    assert debate_res.status_code == 201, debate_res.text
    debate_id = debate_res.json()["id"]

    # 4. Round 1 (SSE séquentiel par défaut : #1 ouvre en "initial", #2 répond à #1, #3 répond à #1+#2)
    r1_res = client.post(f"/api/arena/debates/{debate_id}/round", json={"user_directive": ""})
    assert r1_res.status_code == 200
    r1_events = _parse_sse(r1_res.text)
    r1_types = [e["type"] for e in r1_events]
    assert "seat_thought" in r1_types
    assert "seat_delta" in r1_types
    assert "round_done" in r1_types
    r1_done = next(e for e in r1_events if e["type"] == "round_done")
    assert r1_done["round_number"] == 1
    assert len(r1_done["turns"]) == 3
    assert r1_done["turns"][0]["stance_badge"] == "initial"
    assert r1_done["turns"][1]["stance_badge"] in {"maintains", "adjusts", "concedes"}
    assert r1_done["turns"][2]["stance_badge"] in {"maintains", "adjusts", "concedes"}

    # 5. Round 2 (+1 Round avec intervention humaine)
    r2_res = client.post(
        f"/api/arena/debates/{debate_id}/round",
        json={"user_directive": "Priorité absolue à la récupération après crash sans corruption."},
    )
    assert r2_res.status_code == 200
    r2_events = _parse_sse(r2_res.text)
    r2_done = next(e for e in r2_events if e["type"] == "round_done")
    assert r2_done["round_number"] == 2
    assert len(r2_done["turns"]) == 3
    assert all(t["stance_badge"] in {"maintains", "adjusts", "concedes"} for t in r2_done["turns"])
    assert all("crash" in t["user_directive"] for t in r2_done["turns"])

    # 6. Verdict final (SSE)
    verdict_res = client.post(
        f"/api/arena/debates/{debate_id}/verdict",
        json={"judge_model": "google/gemini-4-neon", "reasoning_effort": "high"},
    )
    assert verdict_res.status_code == 200
    v_events = _parse_sse(verdict_res.text)
    v_done = next(e for e in v_events if e["type"] == "verdict_done")
    assert "Consensus acquis" in v_done["content"]
    assert v_done["thinking"]

    # 7. Persistance relue
    detail = client.get(f"/api/arena/debates/{debate_id}").json()
    assert detail["current_round"] == 2
    assert detail["status"] == "completed"
    assert len(detail["turns"]) == 6
    assert "Consensus acquis" in detail["verdict_content"]

    # 8. Passerelles : Deuxième Cerveau & Continuer dans le Tchat
    brain_res = client.post(f"/api/arena/debates/{debate_id}/export-brain")
    assert brain_res.status_code == 200, brain_res.text
    assert brain_res.json()["note_id"]
    assert brain_res.json()["open_url"].startswith("/studio/notes?id=")

    chat_res = client.post(f"/api/arena/debates/{debate_id}/continue-chat")
    assert chat_res.status_code == 201, chat_res.text
    assert chat_res.json()["conversation_id"]

    # 9. Nettoyage panel
    assert client.delete(f"/api/arena/panels/{panel_id}").status_code == 204


def test_arena_background_job_runs_async_and_reattaches(tmp_path: Path):
    with _make_client(tmp_path) as client:
        _register_user(client, "async_user")
        seats = [
            {"id": "s1", "label": "M1", "model": "google/gemini-4-neon", "posture": "formalist"},
            {"id": "s2", "label": "M2", "model": "deepseek/deepseek-r1", "posture": "skeptic"},
        ]
        debate_id = client.post(
            "/api/arena/debates",
            json={"topic": "Débat asynchrone persistant", "seats": seats, "target_rounds": 2},
        ).json()["id"]

        # Démarrer 2 rounds en tâche de fond (retourne immédiatement 202)
        start_res = client.post(
            f"/api/arena/debates/{debate_id}/jobs/rounds",
            json={"rounds_count": 2, "execution_mode": "sequential"},
        )
        assert start_res.status_code == 202, start_res.text
        assert start_res.json()["status"] == "running"

        # S'abonner au flux SSE ré-attachable jusqu'à la fin du job
        ev_res = client.get(f"/api/arena/debates/{debate_id}/events")
        assert ev_res.status_code == 200
        events = _parse_sse(ev_res.text)
        ev_types = [e["type"] for e in events]
        assert "job_done" in ev_types or "idle" in ev_types

        # Vérifier que les 2 rounds (4 tours) ont bien été persistés en base
        detail = client.get(f"/api/arena/debates/{debate_id}").json()
        assert detail["current_round"] == 2
        assert len(detail["turns"]) == 4

        # Démarrer le verdict en tâche de fond
        v_start = client.post(
            f"/api/arena/debates/{debate_id}/jobs/verdict",
            json={"judge_model": "google/gemini-4-neon", "reasoning_effort": "high"},
        )
        assert v_start.status_code == 202
        v_ev = client.get(f"/api/arena/debates/{debate_id}/events")
        assert v_ev.status_code == 200
        final_detail = client.get(f"/api/arena/debates/{debate_id}").json()
        assert final_detail["has_verdict"] is True
        assert "Consensus acquis" in final_detail["verdict_content"]


def test_arena_extract_file_supports_text_code_and_rejects_binary(tmp_path: Path):
    client = _make_client(tmp_path)
    _register_user(client, "file_user")

    ok_txt = client.post(
        "/api/arena/extract-file",
        files={"file": ("spec.txt", b"Cahier des charges complet sur les algorithmes de trading.", "text/plain")},
    )
    assert ok_txt.status_code == 200, ok_txt.text
    assert "algorithmes de trading" in ok_txt.json()["content"]

    ok_py = client.post(
        "/api/arena/extract-file",
        files={"file": ("algo.py", b"def signal(prices):\n    return prices[-1] > prices[0]\n", "text/x-python")},
    )
    assert ok_py.status_code == 200, ok_py.text
    assert "def signal" in ok_py.json()["content"]

    bad_ext = client.post(
        "/api/arena/extract-file",
        files={"file": ("malware.exe", b"MZ\x90\x00", "application/octet-stream")},
    )
    assert bad_ext.status_code == 415


def test_arena_strict_user_isolation_bola(tmp_path: Path):
    client_a = _make_client(tmp_path)
    _register_user(client_a, "user_a")
    seats = [
        {"id": "s1", "label": "M1", "model": "google/gemini-4-neon", "posture": "neutral"},
        {"id": "s2", "label": "M2", "model": "deepseek/deepseek-r1", "posture": "skeptic"},
    ]
    debate_id = client_a.post(
        "/api/arena/debates",
        json={"topic": "Débat privé de User A", "seats": seats},
    ).json()["id"]
    panel_id = client_a.post(
        "/api/arena/panels",
        json={"name": "Panel privé A", "seats": seats},
    ).json()["id"]

    # Second utilisateur sur la même app/DB
    client_b = TestClient(
        client_a.app,
        base_url="http://localhost:3001",
        headers={"Origin": "http://localhost:3001"},
    )
    _register_user(client_b, "user_b")

    assert client_b.get("/api/arena/debates").json()["debates"] == []
    assert client_b.get("/api/arena/panels").json()["panels"] == []
    assert client_b.get(f"/api/arena/debates/{debate_id}").status_code == 404
    assert client_b.post(f"/api/arena/debates/{debate_id}/round", json={}).status_code == 404
    assert client_b.post(f"/api/arena/debates/{debate_id}/verdict", json={}).status_code == 404
    assert client_b.post(f"/api/arena/debates/{debate_id}/export-brain").status_code == 404
    assert client_b.post(f"/api/arena/debates/{debate_id}/continue-chat").status_code == 404
    assert client_b.delete(f"/api/arena/debates/{debate_id}").status_code == 404
    assert client_b.delete(f"/api/arena/panels/{panel_id}").status_code == 404


def _make_test_png_bytes(width: int = 32, height: int = 24) -> bytes:
    buf = io.BytesIO()
    img = Image.new("RGBA", (width, height), (30, 120, 220, 255))
    img.save(buf, format="PNG")
    return buf.getvalue()


def test_arena_image_upload_validation_and_multimodal_prompts(tmp_path: Path):
    client = _make_client(tmp_path)
    _register_user(client, "vision_user")

    # 1. Upload PNG valide -> normalisé en data:image/jpeg;base64,... ET décrit par le modèle vision
    png_bytes = _make_test_png_bytes(64, 48)
    ok_img = client.post(
        "/api/arena/extract-file",
        files={"file": ("schema_archi.png", png_bytes, "image/png")},
    )
    assert ok_img.status_code == 200, ok_img.text
    img_payload = ok_img.json()
    assert img_payload["filename"] == "schema_archi.png"
    assert img_payload["mime_type"] == "image/jpeg"
    assert "schema_archi.png" in img_payload["content"]
    assert img_payload["chars"] == len(img_payload["content"])
    assert img_payload["chars"] > 0
    assert img_payload["vision_model"] == "demo-ocr+vision"
    assert img_payload["image_data_url"].startswith("data:image/jpeg;base64,")

    # 2. Image corrompue / usurpée -> 422, SVG -> 415
    corrupt_img = client.post(
        "/api/arena/extract-file",
        files={"file": ("fake.png", b"not-a-real-png-at-all", "image/png")},
    )
    assert corrupt_img.status_code == 422

    svg_img = client.post(
        "/api/arena/extract-file",
        files={"file": ("xss.svg", b"<svg onload='alert(1)'/>", "image/svg+xml")},
    )
    assert svg_img.status_code == 415

    # 3. Rejet d'image_data_url malveillante (SVG / SSRF http://) à la création du débat
    seats = [
        {"id": "s1", "label": "Vision 1", "model": "google/gemini-4-neon", "posture": "formalist"},
        {"id": "s2", "label": "Vision 2", "model": "deepseek/deepseek-r1", "posture": "skeptic"},
    ]
    bad_svg_att = client.post(
        "/api/arena/debates",
        json={
            "topic": "Analyser ce schéma d'architecture",
            "attachments": [
                {
                    "filename": "xss.svg",
                    "content": "",
                    "mime_type": "image/svg+xml",
                    "image_data_url": "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
                }
            ],
            "seats": seats,
        },
    )
    assert bad_svg_att.status_code == 422

    bad_url_att = client.post(
        "/api/arena/debates",
        json={
            "topic": "Analyser ce schéma d'architecture",
            "attachments": [
                {
                    "filename": "ssrf.png",
                    "content": "",
                    "mime_type": "image/png",
                    "image_data_url": "http://127.0.0.1:8001/secret.png",
                }
            ],
            "seats": seats,
        },
    )
    assert bad_url_att.status_code == 422

    # 4. Création d'un débat avec image valide + persistance + ajout image au Round 2
    debate_res = client.post(
        "/api/arena/debates",
        json={
            "topic": "Comparez les compromis de ce schéma réseau.",
            "attachments": [
                {
                    "filename": img_payload["filename"],
                    "content": "",
                    "mime_type": img_payload["mime_type"],
                    "image_data_url": img_payload["image_data_url"],
                }
            ],
            "seats": seats,
        },
    )
    assert debate_res.status_code == 201, debate_res.text
    debate_data = debate_res.json()
    debate_id = debate_data["id"]
    assert len(debate_data["attachments"]) == 1
    assert debate_data["attachments"][0]["image_data_url"].startswith("data:image/jpeg;base64,")

    # Round 1 OK en mode démo avec image attachée
    r1 = client.post(f"/api/arena/debates/{debate_id}/round", json={"user_directive": ""})
    assert r1.status_code == 200

    # Round 2 avec une seconde image jointe en intervention
    r2 = client.post(
        f"/api/arena/debates/{debate_id}/round",
        json={
            "user_directive": "Voici la version corrigée du schéma.",
            "attachments": [
                {
                    "filename": "schema_v2.png",
                    "content": "",
                    "mime_type": "image/jpeg",
                    "image_data_url": img_payload["image_data_url"],
                }
            ],
        },
    )
    assert r2.status_code == 200
    reloaded = client.get(f"/api/arena/debates/{debate_id}").json()
    assert len(reloaded["attachments"]) == 2
    assert reloaded["attachments"][1]["filename"] == "schema_v2.png"

    # 5. Vérification unitaire des messages multimodaux (Round 1, Round 2, Verdict) + repli non-vision
    image_atts = [
        {
            "filename": "schema_archi.png",
            "content": "",
            "mime_type": "image/jpeg",
            "image_data_url": img_payload["image_data_url"],
        }
    ]
    r1_msgs = build_round1_messages(seats[0], topic="Analyser le schéma", attachments=image_atts, include_images=True)
    assert isinstance(r1_msgs[1]["content"], list)
    assert r1_msgs[1]["content"][0]["type"] == "text"
    assert "schema_archi.png" in r1_msgs[1]["content"][0]["text"]
    assert r1_msgs[1]["content"][1]["type"] == "image_url"
    assert r1_msgs[1]["content"][1]["image_url"]["url"] == img_payload["image_data_url"]

    r1_text_only = build_round1_messages(seats[1], topic="Analyser le schéma", attachments=image_atts, include_images=False)
    assert isinstance(r1_text_only[1]["content"], str)
    assert "ne supporte pas la vision directe" in r1_text_only[1]["content"]

    r2_msgs = build_cross_exam_messages(
        seats[0],
        round_number=2,
        prior_turns=[{"round_number": 1, "seat_id": "s2", "seat_label": "Vision 2", "model": "m", "content": "Avis"}],
        topic="Analyser le schéma",
        attachments=image_atts,
        include_images=True,
    )
    assert isinstance(r2_msgs[1]["content"], list)
    assert r2_msgs[1]["content"][1]["type"] == "image_url"

    verdict_msgs = build_verdict_messages(
        topic="Analyser le schéma",
        attachments=image_atts,
        all_turns=[{"round_number": 1, "seat_label": "Vision 1", "model": "m", "stance_badge": "initial", "content": "OK"}],
        include_images=True,
    )
    assert isinstance(verdict_msgs[1]["content"], list)
    assert verdict_msgs[1]["content"][1]["type"] == "image_url"

    # 6. Image déjà décrite en amont par le modèle vision -> texte enrichi envoyé à TOUS les modèles (vision ou non)
    described_atts = [
        {
            "filename": "schema_archi.png",
            "content": "TRANSCRIPTION: Client -> API -> PostgreSQL. Latence 12ms.",
            "mime_type": "image/jpeg",
            "image_data_url": img_payload["image_data_url"],
        }
    ]
    for flag in (True, False):
        r1_desc = build_round1_messages(seats[0], topic="Analyser", attachments=described_atts, include_images=flag)
        assert isinstance(r1_desc[1]["content"], str)
        assert "TRANSCRIPTION: Client -> API -> PostgreSQL." in r1_desc[1]["content"]
        assert "ne supporte pas la vision directe" not in r1_desc[1]["content"]

        v_desc = build_verdict_messages(
            topic="Analyser",
            attachments=described_atts,
            all_turns=[{"round_number": 1, "seat_label": "M1", "model": "m", "stance_badge": "initial", "content": "OK"}],
            include_images=flag,
        )
        assert isinstance(v_desc[1]["content"], str)
        assert "TRANSCRIPTION: Client -> API -> PostgreSQL." in v_desc[1]["content"]


def test_arena_multiple_verdicts_and_dynamic_seats(tmp_path: Path):
    with _make_client(tmp_path) as client:
        _register_user(client, "multi_verdict_user")
        seats = [
            {"id": "s1", "label": "Formaliste", "model": "google/gemini-4-neon", "posture": "formalist"},
            {"id": "s2", "label": "Sceptique", "model": "deepseek/deepseek-r1", "posture": "skeptic"},
            {"id": "s3", "label": "Pragmatique", "model": "anthropic/claude-sonnet-4.5", "posture": "pragmatist"},
        ]
        debate_id = client.post(
            "/api/arena/debates",
            json={"topic": "Consensus distribué Raft vs Paxos", "seats": seats, "target_rounds": 1},
        ).json()["id"]

        # Round 1 avec 3 modèles
        r1 = client.post(f"/api/arena/debates/{debate_id}/round", json={"user_directive": ""})
        assert r1.status_code == 200

        # Ajouter un 4e et 5e modèle en cours de débat (jusqu'à 6 max)
        seats_5 = [
            *seats,
            {"id": "s4", "label": "Alternatif", "model": "openai/gpt-4.6-sol", "posture": "alternative"},
            {"id": "s5", "label": "Neutre", "model": "google/gemini-4-hydrogen", "posture": "neutral"},
        ]
        upd_res = client.put(f"/api/arena/debates/{debate_id}/seats", json={"seats": seats_5})
        assert upd_res.status_code == 200, upd_res.text
        assert len(upd_res.json()["seats"]) == 5

        # Hors bornes (>6 ou <2) rejeté en 422
        too_many = [*seats_5, {"id": "s6", "label": "M6", "model": "m/6"}, {"id": "s7", "label": "M7", "model": "m/7"}]
        assert client.put(f"/api/arena/debates/{debate_id}/seats", json={"seats": too_many}).status_code == 422
        assert client.put(f"/api/arena/debates/{debate_id}/seats", json={"seats": [seats[0]]}).status_code == 422

        # Round 2 avec les 5 modèles
        r2 = client.post(f"/api/arena/debates/{debate_id}/round", json={"user_directive": "Comparez la latence WAN."})
        assert r2.status_code == 200
        r2_done = next(e for e in _parse_sse(r2.text) if e["type"] == "round_done")
        assert len(r2_done["turns"]) == 5

        # Verdict #1 par Gemini 4 Neon (via SSE direct)
        v1_res = client.post(
            f"/api/arena/debates/{debate_id}/verdict",
            json={"judge_model": "google/gemini-4-neon", "reasoning_effort": "high"},
        )
        assert v1_res.status_code == 200
        v1_done = next(e for e in _parse_sse(v1_res.text) if e["type"] == "verdict_done")
        assert v1_done["verdict"]["verdict_index"] == 1
        assert v1_done["verdict"]["model"] == "google/gemini-4-neon"

        # Verdict #2 par Claude Sonnet (via job asynchrone)
        v2_start = client.post(
            f"/api/arena/debates/{debate_id}/jobs/verdict",
            json={"judge_model": "anthropic/claude-sonnet-4.5", "reasoning_effort": "medium"},
        )
        assert v2_start.status_code == 202
        v2_ev = client.get(f"/api/arena/debates/{debate_id}/events")
        assert v2_ev.status_code == 200

        # Verdict #3 par GPT Sol
        v3_res = client.post(
            f"/api/arena/debates/{debate_id}/verdict",
            json={"judge_model": "openai/gpt-4.6-sol", "reasoning_effort": "low"},
        )
        assert v3_res.status_code == 200

        detail = client.get(f"/api/arena/debates/{debate_id}").json()
        assert detail["verdict_count"] == 3
        assert len(detail["verdicts"]) == 3
        assert [v["model"] for v in detail["verdicts"]] == [
            "google/gemini-4-neon",
            "anthropic/claude-sonnet-4.5",
            "openai/gpt-4.6-sol",
        ]
        assert [v["verdict_index"] for v in detail["verdicts"]] == [1, 2, 3]
        assert detail["verdict_model"] == "openai/gpt-4.6-sol"

        # Liste des débats expose verdict_count == 3
        summary = client.get("/api/arena/debates").json()["debates"][0]
        assert summary["verdict_count"] == 3
        assert summary["has_verdict"] is True

        # Suppression du verdict #3 -> resynchronise verdict_model sur #2
        v3_id = detail["verdicts"][2]["id"]
        del_res = client.delete(f"/api/arena/debates/{debate_id}/verdicts/{v3_id}")
        assert del_res.status_code == 200, del_res.text
        after_del = del_res.json()
        assert after_del["verdict_count"] == 2
        assert after_del["verdict_model"] == "anthropic/claude-sonnet-4.5"

        # Après verdicts, remplacer les intervenants et continuer le débat au Round 3
        new_panel = [
            {"id": "s_new_1", "label": "Architecte", "model": "openai/gpt-4.6-sol", "posture": "pragmatist"},
            {"id": "s_new_2", "label": "Auditeur", "model": "deepseek/deepseek-r1", "posture": "skeptic"},
        ]
        swap_res = client.put(f"/api/arena/debates/{debate_id}/seats", json={"seats": new_panel})
        assert swap_res.status_code == 200
        assert len(swap_res.json()["seats"]) == 2

        r3 = client.post(f"/api/arena/debates/{debate_id}/round", json={"user_directive": "Nouveaux intervenants."})
        assert r3.status_code == 200
        r3_done = next(e for e in _parse_sse(r3.text) if e["type"] == "round_done")
        assert r3_done["round_number"] == 3
        assert len(r3_done["turns"]) == 2
        assert {t["seat_label"] for t in r3_done["turns"]} == {"Architecte", "Auditeur"}

        # Continue-chat sur un verdict spécifique
        v1_id = after_del["verdicts"][0]["id"]
        chat_res = client.post(f"/api/arena/debates/{debate_id}/continue-chat?verdict_id={v1_id}")
        assert chat_res.status_code == 201

        # BOLA : un second utilisateur ne peut ni modifier les sièges ni supprimer un verdict
        client_b = TestClient(
            client.app,
            base_url="http://localhost:3001",
            headers={"Origin": "http://localhost:3001"},
        )
        _register_user(client_b, "intruder_arena")
        assert client_b.put(f"/api/arena/debates/{debate_id}/seats", json={"seats": new_panel}).status_code == 404
        assert client_b.delete(f"/api/arena/debates/{debate_id}/verdicts/{v1_id}").status_code == 404


def test_arena_0045_migration_roundtrip_and_legacy_verdict_compat(tmp_path: Path, monkeypatch):
    from alembic import command
    from alembic.config import Config
    from sqlalchemy import create_engine, inspect, select
    from app.arena_models import ArenaDebate

    # 1. Roundtrip Alembic 0045 upgrade -> downgrade -> upgrade
    mig_db = tmp_path / "mig_0045.db"
    db_url = f"sqlite:///{mig_db}"
    monkeypatch.setenv("DATABASE_URL", db_url)
    cfg = Config("alembic.ini")
    cfg.set_main_option("sqlalchemy.url", db_url)
    command.upgrade(cfg, "0045_add_arena_verdicts")
    eng = create_engine(db_url)
    assert "arena_verdicts" in inspect(eng).get_table_names()
    command.downgrade(cfg, "0044_add_reasoning_arena")
    assert "arena_verdicts" not in inspect(eng).get_table_names()
    command.upgrade(cfg, "head")
    assert "arena_verdicts" in inspect(eng).get_table_names()
    eng.dispose()

    # 2. Compatibilité ascendante : un débat legacy (verdict_content seul) est préservé en #1 lors d'un 2e verdict
    with _make_client(tmp_path) as client:
        _register_user(client, "legacy_v_user")
        seats = [
            {"id": "s1", "label": "M1", "model": "google/gemini-4-neon", "posture": "neutral"},
            {"id": "s2", "label": "M2", "model": "deepseek/deepseek-r1", "posture": "skeptic"},
        ]
        debate_id = client.post(
            "/api/arena/debates",
            json={"topic": "Débat hérité avec ancien verdict", "seats": seats},
        ).json()["id"]
        assert client.post(f"/api/arena/debates/{debate_id}/round", json={}).status_code == 200

        # Simuler un ancien verdict scalaire sans ligne arena_verdicts
        with client.app.state.sessions() as db:
            d = db.scalar(select(ArenaDebate).where(ArenaDebate.id == debate_id))
            assert d is not None
            d.verdict_content = "## Ancien verdict legacy"
            d.verdict_model = "google/gemini-4-neon"
            d.status = "completed"
            db.commit()

        before = client.get(f"/api/arena/debates/{debate_id}").json()
        assert before["verdict_count"] == 1
        assert before["verdicts"][0]["id"] == "legacy"

        # Générer un nouveau verdict avec un autre modèle -> l'ancien est migré en #1 et le nouveau devient #2
        v2 = client.post(
            f"/api/arena/debates/{debate_id}/verdict",
            json={"judge_model": "anthropic/claude-sonnet-4.5", "reasoning_effort": "high"},
        )
        assert v2.status_code == 200
        after = client.get(f"/api/arena/debates/{debate_id}").json()
        assert after["verdict_count"] == 2
        assert after["verdicts"][0]["verdict_index"] == 1
        assert "Ancien verdict legacy" in after["verdicts"][0]["content"]
        assert after["verdicts"][1]["verdict_index"] == 2
        assert after["verdicts"][1]["model"] == "anthropic/claude-sonnet-4.5"
