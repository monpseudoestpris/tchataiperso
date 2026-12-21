"""Tests de régression sécurité — Audit T1a & T1b (Backup Finance, ZIP-bomb, Jarvis Webhook, Super-HTML)."""

from __future__ import annotations

import asyncio
import hashlib
import io
import json
import zipfile
from pathlib import Path
from types import SimpleNamespace

import httpx
import pytest
from fastapi.testclient import TestClient

from app import finance_full_backup, jarvis_actions
from app.config import Settings
from app.courses_super_html import build_course_super_html
from app.deps import current_user, get_settings
from app.finance_portfolio import add_portfolio_holding, create_user_portfolio, list_user_portfolios
from app.finance_warehouse import _connect, init_warehouse, warehouse_db_path
from app.main import create_app
from app.models import Base, FinanceQuarterlyReport, JarvisWebhook, User
from app.offline_mode import OfflineModeError, set_offline_mode
from app.routers import finance_backups as finance_backups_router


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


def _make_signed_backup_zip(sqlite_tables: dict, pg_tables: dict, extra_files: dict[str, bytes] | None = None) -> bytes:
    entries: dict[str, bytes] = {
        "sqlite_tables.json": json.dumps(sqlite_tables).encode("utf-8"),
        "pg_tables.json": json.dumps(pg_tables).encode("utf-8"),
    }
    if extra_files:
        entries.update(extra_files)
    manifest = {
        "format": finance_full_backup.FINANCE_BACKUP_ZIP_FORMAT,
        "exported_at": "2026-12-21T00:00:00+00:00",
        "entries_sha256": {k: hashlib.sha256(v).hexdigest() for k, v in entries.items()},
    }
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("manifest.json", json.dumps(manifest).encode("utf-8"))
        for k, v in entries.items():
            zf.writestr(k, v)
    return buf.getvalue()


def test_t1a_restore_prevents_cross_tenant_sqlite_overwrite_and_storage_theft(tmp_path: Path) -> None:
    app, s = _build_test_app(tmp_path)
    db_path = warehouse_db_path(s)
    upload_dir = tmp_path / "uploads"
    upload_dir.mkdir(parents=True, exist_ok=True)

    with app.state.sessions() as db:
        db.add(User(id="u_victim", username="victim", password_hash="x", is_admin=False, active=True))
        db.add(User(id="u_attacker", username="attacker", password_hash="x", is_admin=False, active=True))
        db.commit()

    victim_pf = create_user_portfolio(db_path, "u_victim", name="PEA Victime", account_type="pea", cash_balance=9999.0)
    add_portfolio_holding(
        db_path, "u_victim", victim_pf["id"], symbol="AI.PA", name="Air Liquide", quantity=50.0, avg_cost=150.0
    )

    victim_file = upload_dir / "finrep-victim-secret.pdf"
    victim_file.write_bytes(b"%PDF-1.4 SECRET VICTIM DATA")

    # L'attaquant tente d'écraser le portefeuille de u_victim via son ID et de voler finrep-victim-secret.pdf
    malicious_zip = _make_signed_backup_zip(
        sqlite_tables={
            "finance_user_portfolios": [
                {
                    "id": victim_pf["id"],
                    "user_id": "u_attacker",
                    "name": "HACKED",
                    "account_type": "cto",
                    "currency": "EUR",
                    "cash_balance": 1.0,
                }
            ],
            "finance_user_portfolio_holdings": [
                {
                    "id": "hold-atk-1",
                    "portfolio_id": victim_pf["id"],
                    "user_id": "u_attacker",
                    "symbol": "MC.PA",
                    "name": "LVMH",
                    "quantity": 1.0,
                    "avg_cost": 700.0,
                }
            ],
        },
        pg_tables={
            "finance_quarterly_reports": [
                {
                    "id": "rep-steal-1",
                    "symbol": "AI.PA",
                    "company_name": "Air Liquide",
                    "title": "Vol",
                    "period_label": "Q3",
                    "source_type": "pdf",
                    "filename": "steal.pdf",
                    "storage_name": "finrep-victim-secret.pdf",
                    "extracted_text": "",
                    "summary_markdown": "",
                },
                {
                    "id": "rep-collide-2",
                    "symbol": "MC.PA",
                    "company_name": "LVMH",
                    "title": "Collision",
                    "period_label": "Q3",
                    "source_type": "pdf",
                    "filename": "col.pdf",
                    "storage_name": "finrep-victim-secret.pdf",
                    "extracted_text": "",
                    "summary_markdown": "",
                },
            ]
        },
        extra_files={},
    )

    finance_full_backup.restore_finance_backup_archive(
        malicious_zip,
        filename="attack.zip",
        db_path=db_path,
        backup_dir=s.resolved_finance_backup_dir,
        sessions=app.state.sessions,
        upload_dir=upload_dir,
        user_id="u_attacker",
        mode="merge",
    )

    # 1. Le portefeuille de la victime est intact
    victim_pfs = list_user_portfolios(db_path, "u_victim")
    assert len(victim_pfs) == 1
    assert victim_pfs[0]["id"] == victim_pf["id"]
    assert victim_pfs[0]["name"] == "PEA Victime"
    assert victim_pfs[0]["cash_balance"] == 9999.0

    # 2. Le portefeuille restauré de l'attaquant a reçu un nouvel ID et sa ligne a été remappée
    atk_pfs = list_user_portfolios(db_path, "u_attacker")
    assert len(atk_pfs) == 1
    assert atk_pfs[0]["id"] != victim_pf["id"]
    with _connect(db_path) as conn:
        rows = conn.execute(
            "SELECT portfolio_id, symbol FROM finance_user_portfolio_holdings WHERE user_id = ?",
            ("u_attacker",),
        ).fetchall()
    assert len(rows) == 1
    assert rows[0][0] == atk_pfs[0]["id"]
    assert rows[0][1] == "MC.PA"

    # 3. storage_name non présent dans files/ est mis à None et le fichier victime est intact
    with app.state.sessions() as db:
        rep1 = db.get(FinanceQuarterlyReport, "rep-steal-1")
        assert rep1 is not None
        assert rep1.storage_name is None
    assert victim_file.read_bytes() == b"%PDF-1.4 SECRET VICTIM DATA"

    # 4. Même si l'attaquant fournit un blob files/finrep-victim-secret.pdf, le fichier victime n'est pas écrasé
    collide_zip = _make_signed_backup_zip(
        sqlite_tables={},
        pg_tables={
            "finance_quarterly_reports": [
                {
                    "id": "rep-collide-3",
                    "symbol": "MC.PA",
                    "company_name": "LVMH",
                    "title": "Collision Blob",
                    "period_label": "Q3",
                    "source_type": "pdf",
                    "filename": "col3.pdf",
                    "storage_name": "finrep-victim-secret.pdf",
                    "extracted_text": "",
                    "summary_markdown": "",
                }
            ]
        },
        extra_files={"files/finrep-victim-secret.pdf": b"%PDF-1.4 ATTACKER BLOB"},
    )
    finance_full_backup.restore_finance_backup_archive(
        collide_zip,
        filename="collide.zip",
        db_path=db_path,
        backup_dir=s.resolved_finance_backup_dir,
        sessions=app.state.sessions,
        upload_dir=upload_dir,
        user_id="u_attacker",
        mode="merge",
    )
    assert victim_file.read_bytes() == b"%PDF-1.4 SECRET VICTIM DATA"
    with app.state.sessions() as db:
        rep3 = db.get(FinanceQuarterlyReport, "rep-collide-3")
        assert rep3 is not None
        assert rep3.storage_name is not None
        assert rep3.storage_name != "finrep-victim-secret.pdf"
        assert (upload_dir / rep3.storage_name).read_bytes() == b"%PDF-1.4 ATTACKER BLOB"


def test_t1a_zip_bomb_stream_limit_enforced(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(finance_full_backup, "MAX_BACKUP_UNCOMPRESSED_BYTES", 1024)
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("big.txt", b"A" * 4096)
    with pytest.raises(ValueError, match="taille décompressée"):
        finance_full_backup._read_and_validate_zip(buf.getvalue())


def test_t1a_snapshot_cooldown_for_non_admin(tmp_path: Path) -> None:
    app, s = _build_test_app(tmp_path)
    db_path = warehouse_db_path(s)
    create_user_portfolio(db_path, "u_bob", name="PEA Bob", account_type="pea", cash_balance=100.0)
    bob = SimpleNamespace(id="u_bob", username="bob", is_admin=False, active=True)
    app.dependency_overrides[get_settings] = lambda: s
    app.dependency_overrides[current_user] = lambda: bob
    finance_backups_router._SNAPSHOT_LAST_BY_USER.clear()
    try:
        client = TestClient(app, headers={"Origin": "http://localhost:3001"})
        r1 = client.post("/api/finance/backups/snapshot", json={"reason": "manual"})
        assert r1.status_code == 200
        r2 = client.post("/api/finance/backups/snapshot", json={"reason": "manual"})
        assert r2.status_code == 429
    finally:
        app.dependency_overrides.clear()
        finance_backups_router._SNAPSHOT_LAST_BY_USER.clear()


def test_t1b_jarvis_webhook_security_offline_and_no_slug_leak(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    app, s = _build_test_app(tmp_path)
    with app.state.sessions() as db:
        db.add(User(id="u1", username="alice", password_hash="x", is_admin=False, active=True))
        db.flush()
        db.add(
            JarvisWebhook(
                id="wh-1",
                user_id="u1",
                slug="secret-hook",
                label="Secret Hook",
                target_url="https://example.com/hook",
                http_method="POST",
                enabled=True,
            )
        )
        db.commit()

    # 1. Un slug inconnu ne divulgue pas available_slugs
    res_unknown = asyncio.run(
        jarvis_actions.execute_trigger_webhook_tool(
            app.state.sessions,
            "u1",
            {"slug": "does-not-exist", "payload": {}},
        )
    )
    assert "error" in res_unknown
    assert "available_slugs" not in res_unknown

    # 2. En mode hors-ligne, l'appel webhook lève OfflineModeError
    set_offline_mode(s, True)
    try:
        with pytest.raises(OfflineModeError):
            asyncio.run(
                jarvis_actions.execute_trigger_webhook_tool(
                    app.state.sessions,
                    "u1",
                    {"slug": "secret-hook", "payload": {"k": "v"}},
                    settings=s,
                )
            )
    finally:
        set_offline_mode(s, False)

    # 3. DNS Rebinding (IP pair connectée 127.0.0.1) bloqué pour un non-admin
    monkeypatch.setattr(jarvis_actions, "validate_web_url", lambda *a, **kw: None)

    class _FakeStream:
        def get_extra_info(self, name: str):
            return ("127.0.0.1", 8642) if name == "peer_addr" else None

    class _FakeResp:
        status_code = 200
        extensions = {"network_stream": _FakeStream()}

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def aiter_bytes(self):
            yield b"internal secret"

    class _FakeClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        def stream(self, *args, **kwargs):
            return _FakeResp()

    monkeypatch.setattr(httpx, "AsyncClient", _FakeClient)
    res_rebind = asyncio.run(
        jarvis_actions.execute_trigger_webhook_tool(
            app.state.sessions,
            "u1",
            {"slug": "secret-hook", "payload": {"k": "v"}},
        )
    )
    assert "error" in res_rebind
    assert "politique de sécurité" in res_rebind["error"]


def test_t1b_courses_super_html_escapes_xss_and_omits_cdn_offline(tmp_path: Path) -> None:
    app, s = _build_test_app(tmp_path)
    course = SimpleNamespace(
        title="Maths <script>",
        theme="Maths",
        class_level="Terminale",
        accent_color="#2563eb",
        blocks_json=[],
        created_at=None,
    )
    xss_payload = "<img src=x onerror=alert(1)>"
    artifacts = [
        SimpleNamespace(kind="flashcards", payload_json={"cards": [{"front": xss_payload, "back": "ok"}]}),
        SimpleNamespace(
            kind="quiz",
            payload_json={"questions": [{"question": xss_payload, "options": ["A"], "correct_index": 0, "explanation": ""}]},
        ),
        SimpleNamespace(kind="qa", payload_json={"items": [{"question": xss_payload, "expected_answer": xss_payload}]}),
        SimpleNamespace(kind="erroneous_text", payload_json={"erroneous_text": xss_payload, "errors": []}),
    ]
    set_offline_mode(s, True)
    try:
        with app.state.sessions() as db:
            html_out = build_course_super_html(
                db,
                course=course,
                documents=[],
                artifacts=artifacts,
                settings=s,
            )
    finally:
        set_offline_mode(s, False)

    assert "fonts.googleapis.com" not in html_out
    assert "cdn.jsdelivr.net" not in html_out
    assert "esc(flipped ? c.back : c.front)" in html_out
    assert "esc(q.question)" in html_out
    assert "esc(item.question)" in html_out
    assert "esc(DATA.erroneous.erroneous_text)" in html_out
