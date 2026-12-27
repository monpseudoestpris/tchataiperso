"""Tests API & sécurité pour les Sauvegardes Complètes Finance (`/api/finance/backups/*`)."""

from __future__ import annotations

import io
import zipfile
from pathlib import Path
from types import SimpleNamespace

from fastapi.testclient import TestClient

from app.config import Settings
from app.deps import current_user, get_settings, require_admin
from app.finance_portfolio import add_portfolio_holding, create_user_portfolio
from app.finance_warehouse import init_warehouse, warehouse_db_path
from app.main import create_app
from app.models import (
    Base,
    FinanceCustomIndicator,
    FinanceQuarterlyReport,
    FinanceStockMoat,
    FinanceStockNews,
    FinanceStockSlideDeck,
    User,
)
from app.offline_mode import set_offline_mode


def _build_test_app(tmp_path: Path):
    s = Settings(
        _env_file=None,
        app_data_dir=tmp_path,
        database_url=f"sqlite:///{tmp_path / 'main.db'}",
        finance_data_dir=tmp_path / "finance",
        finance_backup_dir=tmp_path / "finance_backups",
        demo_mode=True,
    )
    app = create_app(s)
    Base.metadata.create_all(app.state.engine)
    init_warehouse(warehouse_db_path(s))
    return app, s


def test_full_backup_zip_roundtrip_offline_bola_and_integrity(tmp_path: Path) -> None:
    app, s = _build_test_app(tmp_path)
    db_path = warehouse_db_path(s)
    upload_dir = tmp_path / "uploads"
    upload_dir.mkdir(parents=True, exist_ok=True)

    with app.state.sessions() as db:
        db.add(User(id="u1", username="alice", password_hash="x", is_admin=True, active=True))
        db.add(User(id="u2", username="bob", password_hash="x", is_admin=False, active=True))
        db.flush()
        db.add(
            FinanceCustomIndicator(
                id="ci-1",
                user_id="u1",
                name="Mon RSI",
                formula="rsi(close, 14)",
                pane="oscillator",
                series_type="line",
                color="#2563eb",
            )
        )
        pdf_name = "finrep-testpdf123"
        (upload_dir / pdf_name).write_bytes(b"%PDF-1.4 sample report")
        db.add(
            FinanceQuarterlyReport(
                id="rep-1",
                user_id="u1",
                symbol="AI.PA",
                company_name="Air Liquide",
                title="T3 2026",
                period_label="Q3 2026",
                source_type="pdf",
                filename="ai_q3.pdf",
                storage_name=pdf_name,
                extracted_text="CA en hausse",
                summary_markdown="Solide trimestre",
            )
        )
        db.add(
            FinanceStockMoat(
                id="moat-1",
                user_id="u1",
                symbol="AI.PA",
                company_name="Air Liquide",
                moat_rating="wide",
                moat_score=82,
                pillars=[{"name": "Effet de réseau", "score": 85}],
                strengths=["Contrats longs gaz industriels"],
                weaknesses=["Intensité capitalistique"],
                quantitative_signals=[{"metric": "ROIC", "value": 12.5}],
                summary_markdown="Large avantage concurrentiel.",
            )
        )
        db.add(
            FinanceStockNews(
                id="news-1",
                user_id="u1",
                symbol="AI.PA",
                company_name="Air Liquide",
                search_query="Air Liquide résultats 2026",
                summary_markdown="Synthèse actualités.",
                articles=[{"title": "Résultats solides", "url": "https://example.com"}],
            )
        )
        db.add(
            FinanceStockSlideDeck(
                id="deck-1",
                user_id="u1",
                symbol="AI.PA",
                company_name="Air Liquide",
                slide_count=2,
                style_preset="sketchnote_fun",
                include_web_search=False,
                status="ready",
                text_model="google/gemini-helium",
                image_model="ideogram-4-5",
                data_snapshot_json={"price": 182.0},
                slides_json=[{"title": "Slide 1"}],
            )
        )
        db.commit()

    p1 = create_user_portfolio(db_path, "u1", name="PEA Alice", account_type="pea", cash_balance=400.0)
    add_portfolio_holding(db_path, "u1", p1["id"], symbol="AI.PA", name="Air Liquide", quantity=10.0, avg_cost=160.0)
    p2 = create_user_portfolio(db_path, "u2", name="CTO Bob", account_type="cto", cash_balance=100.0)
    add_portfolio_holding(db_path, "u2", p2["id"], symbol="AAPL.US", name="Apple", quantity=5.0, avg_cost=200.0)

    user1 = SimpleNamespace(id="u1", username="alice", is_admin=True, active=True)
    user2 = SimpleNamespace(id="u2", username="bob", is_admin=False, active=True)
    active = {"u": user1}

    app.dependency_overrides[get_settings] = lambda: s
    app.dependency_overrides[current_user] = lambda: active["u"]

    def _override_admin():
        if not active["u"].is_admin:
            from fastapi import HTTPException

            raise HTTPException(403, "Admin requis")
        return active["u"]

    app.dependency_overrides[require_admin] = _override_admin

    try:
        # 100 % actif en Mode Hors-Ligne
        set_offline_mode(s, True)
        client = TestClient(app, headers={"Origin": "http://localhost:3001"})

        # 1. Status + PRAGMA quick_check
        st = client.get("/api/finance/backups/status?check_integrity=true")
        assert st.status_code == 200
        body = st.json()
        assert body["warehouse_health"]["ok"] is True
        assert body["counts"]["portfolios"] == 1
        assert body["counts"]["custom_indicators"] == 1
        assert body["counts"]["quarterly_reports"] == 1
        assert body["counts"]["moats"] == 1
        assert body["counts"]["stock_news"] == 1
        assert body["counts"]["slide_decks"] == 1

        # 2. Export ZIP complet avec préférences navigateur
        exp = client.post(
            "/api/finance/backups/export-zip",
            json={
                "include_files": True,
                "browser_preferences": {"clair_cockpit_whiteboard_v1": ["AI.PA", "MC.PA"]},
            },
        )
        assert exp.status_code == 200
        assert exp.headers["x-content-type-options"] == "nosniff"
        zip_bytes = exp.content

        # Vérifier que le ZIP ne contient aucune donnée de u2
        with zipfile.ZipFile(io.BytesIO(zip_bytes), "r") as zf:
            names = set(zf.namelist())
            assert "manifest.json" in names
            assert "browser_preferences.json" in names
            assert "files/finrep-testpdf123" in names
            sq_txt = zf.read("sqlite_tables.json").decode("utf-8")
            assert "PEA Alice" in sq_txt
            assert "CTO Bob" not in sq_txt

        # 3. Preview dry-run
        prev = client.post(
            "/api/finance/backups/preview-restore",
            files={"file": ("backup.zip", zip_bytes, "application/zip")},
        )
        assert prev.status_code == 200
        assert prev.json()["integrity_ok"] is True
        assert prev.json()["has_browser_preferences"] is True
        assert prev.json()["files_count"] == 1

        # 4. Snapshot manuel + Restore replace après suppression PDF
        snap = client.post("/api/finance/backups/snapshot", json={"reason": "manual"})
        assert snap.status_code == 200
        (upload_dir / pdf_name).unlink()

        rest = client.post(
            "/api/finance/backups/restore",
            files={"file": ("backup.zip", zip_bytes, "application/zip")},
            data={"mode": "replace"},
        )
        assert rest.status_code == 200
        assert rest.json()["browser_preferences"]["clair_cockpit_whiteboard_v1"] == ["AI.PA", "MC.PA"]
        assert (upload_dir / pdf_name).is_file()

        # 5. Rejet ZIP altéré (SHA-256 invalide)
        tampered_buf = io.BytesIO()
        with zipfile.ZipFile(io.BytesIO(zip_bytes), "r") as zin, zipfile.ZipFile(tampered_buf, "w") as zout:
            for item in zin.infolist():
                data = zin.read(item)
                if item.filename == "sqlite_tables.json":
                    data = b"{}"
                zout.writestr(item, data)
        bad_sha = client.post(
            "/api/finance/backups/preview-restore",
            files={"file": ("bad.zip", tampered_buf.getvalue(), "application/zip")},
        )
        assert bad_sha.status_code == 400
        assert "SHA-256" in bad_sha.json()["detail"]

        # 6. Rejet ZIP path-traversal
        evil_buf = io.BytesIO()
        with zipfile.ZipFile(evil_buf, "w") as zout:
            zout.writestr("../evil.txt", b"boom")
        bad_path = client.post(
            "/api/finance/backups/preview-restore",
            files={"file": ("evil.zip", evil_buf.getvalue(), "application/zip")},
        )
        assert bad_path.status_code == 400

        # 7. Snapshot SQLite à chaud : admin 200, non-admin 403
        wh_ok = client.post("/api/finance/backups/warehouse-snapshot")
        assert wh_ok.status_code == 200
        assert wh_ok.json()["integrity_ok"] is True

        active["u"] = user2
        wh_403 = client.post("/api/finance/backups/warehouse-snapshot")
        assert wh_403.status_code == 403
    finally:
        set_offline_mode(s, False)
        app.dependency_overrides.clear()
