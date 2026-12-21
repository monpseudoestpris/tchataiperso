"""Tests de l'Agent Vérificateur de Suffisance (`POST /api/books/probe`) et des garde-fous livres récents."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from app.auth import hash_password
from app.book_probe import apply_prudence_guardrails, interpret_decision_2_answers
from app.config import Settings
from app.google_decision import GEMINI_DECISION_2_MODEL_ID, build_decision_request
from app.main import create_app
from app.models import Base, User


def _build_app(tmp_path: Path):
    settings = Settings(
        _env_file=None,
        demo_mode=True,
        database_url=f"sqlite:///{tmp_path / 'books_probe.db'}",
        app_data_dir=tmp_path / "data",
        books_backup_dir=tmp_path / "host_books_backups",
    )
    app = create_app(settings)
    Base.metadata.create_all(app.state.engine)
    with app.state.sessions() as db:
        db.add(User(username="alice", password_hash=hash_password("AlicePassword123!"), is_admin=True, active=True))
        db.commit()
    return app


def test_gemini_decision_2_request_builder_and_interpreter() -> None:
    settings = Settings(
        _env_file=None,
        demo_mode=False,
        google_cloud_mode="vertex_oauth",
        google_cloud_project="my-gcp-project",
    )
    url, _headers, payload = build_decision_request(
        settings,
        input_text="Contenu de test",
        questions={"is_classic": {"type": "noul", "instructions": "Classique ?"}},
    )
    assert url == "https://aiplatform.googleapis.com/v1beta1/projects/my-gcp-project/locations/global/decisions:create"
    assert payload["model"] == "projects/my-gcp-project/locations/global/models/gemini-decision-2"

    verdict = interpret_decision_2_answers(
        {
            "is_classic": {"type": "noul", "noul": 0.94, "confidence": 0.94},
            "is_recent": {"type": "noul", "noul": 0.04, "confidence": 0.96},
            "chapters_available": {"type": "noul", "noul": 0.89, "confidence": 0.89},
            "coverage_level": {"type": "choice", "selected": "rich", "confidence": 0.91},
            "recommended_format": {"type": "choice", "selected": "chapters_detailed", "confidence": 0.88},
        },
        title="Germinal",
        author="Émile Zola",
        fetched_pages_count=4,
        total_extracted_chars=24000,
    )
    assert verdict["decision_model"] == GEMINI_DECISION_2_MODEL_ID
    assert verdict["is_classic"] is True
    assert verdict["chapters_available"] is True
    assert verdict["recommended_summary_mode"] == "chapters"
    assert verdict["decision_scores"]["classic_prob"] == 0.94


def test_prudence_guardrails_restrict_recent_low_coverage_book() -> None:
    optimistic = {
        "is_classic": False,
        "is_recent": True,
        "coverage_level": "rich",
        "chapters_available": True,
        "recommended_summary_mode": "chapters",
        "recommended_max_pages": 12,
        "recommended_pages": 6,
        "warnings": [],
    }
    guarded = apply_prudence_guardrails(
        optimistic,
        fetched_pages_count=0,
        total_extracted_chars=800,
        sources_count=2,
    )
    assert guarded["coverage_level"] == "insufficient"
    assert guarded["chapters_available"] is False
    assert guarded["recommended_summary_mode"] == "pages"
    assert guarded["recommended_max_pages"] <= 2
    assert len(guarded["warnings"]) >= 1


def test_probe_endpoint_classic_vs_recent_and_probe_id_reuse(tmp_path: Path) -> None:
    app = _build_app(tmp_path)
    with TestClient(app, headers={"Origin": "http://localhost:3001"}) as client:
        assert client.post("/api/auth/login", json={"username": "alice", "password": "AlicePassword123!"}).status_code == 200

        # Classique bien documenté -> chapters disponibles
        p_classic = client.post(
            "/api/books/probe",
            json={"title": "Germinal", "author": "Émile Zola", "study_level": "lycee"},
        )
        assert p_classic.status_code == 200, p_classic.text
        d_classic = p_classic.json()
        assert d_classic["probe_id"]
        assert d_classic["is_classic"] is True
        assert d_classic["chapters_available"] is True
        assert d_classic["recommended_summary_mode"] == "chapters"
        assert d_classic["decision_model"] == "google/gemini-decision-2"

        # Livre récent peu documenté -> prudence maximale
        p_recent = client.post(
            "/api/books/probe",
            json={"title": "Roman récent 2026 inconnu", "study_level": "general"},
        )
        assert p_recent.status_code == 200, p_recent.text
        d_recent = p_recent.json()
        assert d_recent["is_recent"] is True
        assert d_recent["chapters_available"] is False
        assert d_recent["recommended_summary_mode"] == "pages"
        assert d_recent["recommended_max_pages"] <= 3
        assert len(d_recent["warnings"]) >= 1

        # Réutilisation du probe_id lors de /generate
        gen = client.post(
            "/api/books/generate",
            json={
                "title": "Germinal",
                "author": "Émile Zola",
                "study_level": "lycee",
                "summary_mode": "chapters",
                "summary_pages": 4,
                "probe_id": d_classic["probe_id"],
            },
        )
        assert gen.status_code == 201, gen.text

        # Garde hors-ligne 503 sur /probe
        assert (
            client.post(
                "/api/books/probe",
                json={"title": "Germinal"},
                headers={"X-Clair-Offline": "1"},
            ).status_code
            == 503
        )
