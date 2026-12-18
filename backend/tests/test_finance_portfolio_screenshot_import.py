"""Tests unitaires et d'intégration pour l'import de portefeuille par captures d'écran."""

from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient

from app.config import Settings
from app.deps import current_user, get_settings
from app.finance_portfolio import compute_portfolio_snapshot, create_user_portfolio
from app.finance_portfolio_screenshot_import import (
    merge_and_resolve_extracted_payloads,
    parse_localized_number,
    validate_screenshot_uploads,
)
from app.finance_warehouse import init_warehouse, replace_exchange_symbols, warehouse_db_path
from app.main import app

# PNG minimal 1x1 valide (magic bytes \x89PNG\r\n\x1a\n)
_TINY_PNG = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
    b"\x08\x02\x00\x00\x00\x90wS\xde\x00\x00\x00\x0cIDATx\x9cc\xf8\xcf\xc0"
    b"\x00\x00\x03\x01\x01\x00\xc9\xfe\x92\xef\x00\x00\x00\x00IEND\xaeB`\x82"
)


def _make_settings(tmp_path: Path, *, demo_mode: bool = True) -> Settings:
    return Settings(
        _env_file=None,
        app_data_dir=tmp_path,
        finance_data_dir=tmp_path / "finance",
        finance_backup_dir=tmp_path / "finance_backups",
        demo_mode=demo_mode,
    )


def test_parse_localized_numbers_and_upload_validation() -> None:
    assert parse_localized_number("1 250,40 €") == 1250.40
    assert parse_localized_number("12,5") == 12.5
    assert parse_localized_number("1,234.56 USD") == 1234.56
    assert parse_localized_number("1.234,56") == 1234.56
    assert parse_localized_number("") is None

    ok = validate_screenshot_uploads([("capture1.png", _TINY_PNG)])
    assert len(ok) == 1
    assert ok[0]["mime"] == "image/png"


def test_merge_dedup_and_warehouse_resolution(tmp_path: Path) -> None:
    db_path = tmp_path / "finance_warehouse.db"
    init_warehouse(db_path)
    replace_exchange_symbols(
        db_path,
        "PA",
        [
            {
                "symbol": "AI",
                "name": "Air Liquide SA",
                "country": "France",
                "currency": "EUR",
                "type": "Common Stock",
                "isin": "FR0000120073",
            },
            {
                "symbol": "CW8",
                "name": "Amundi MSCI World UCITS ETF",
                "country": "France",
                "currency": "EUR",
                "type": "ETF",
                "isin": "LU1681043599",
            },
        ],
    )

    # Capture 1 et Capture 2 ont Air Liquide en chevauchement de scroll
    p1 = {
        "account_type": "PEA",
        "cash_balance": "1 240,50 €",
        "cash_currency": "EUR",
        "holdings": [
            {
                "name": "AIR LIQUIDE",
                "isin": "FR0000120073",
                "quantity": "15",
                "avg_cost": "162,40 €",
                "currency": "EUR",
            },
            {
                "name": "Amundi MSCI World",
                "ticker": "CW8.PA",
                "quantity": "4,5",
                "avg_cost": "495,10 €",
                "currency": "EUR",
            },
        ],
    }
    p2 = {
        "holdings": [
            {
                "name": "AIR LIQUIDE SA",
                "isin": "FR0000120073",
                "quantity": "15",
                "avg_cost": "162,40",
            },
            {
                "name": "Fonds Inconnu Maison",
                "quantity": "100",
                "avg_cost": "10,00",
                "currency": "EUR",
            },
        ]
    }

    merged = merge_and_resolve_extracted_payloads(db_path, [p1, p2])
    assert merged["detected_account_type"] == "pea"
    assert merged["detected_cash_balance"] == 1240.50
    assert len(merged["items"]) == 3  # Air Liquide dédupliqué !

    by_sym = {it["symbol"] or it["name"]: it for it in merged["items"]}
    assert by_sym["AI.PA"]["resolution_status"] == "matched"
    assert by_sym["AI.PA"]["quantity"] == 15.0
    assert by_sym["AI.PA"]["avg_cost"] == 162.40
    assert by_sym["CW8.PA"]["asset_type"] == "etf"
    assert by_sym["Fonds Inconnu Maison"]["resolution_status"] == "unresolved"


def test_analyze_and_bulk_import_endpoints_security_and_auto_backup(tmp_path: Path) -> None:
    s = _make_settings(tmp_path, demo_mode=False)
    db_path = warehouse_db_path(s)
    init_warehouse(db_path)
    replace_exchange_symbols(
        db_path,
        "PA",
        [
            {
                "symbol": "TTE",
                "name": "TotalEnergies SE",
                "country": "France",
                "currency": "EUR",
                "type": "Common Stock",
                "isin": "FR0000120271",
            }
        ],
    )

    user1 = SimpleNamespace(id="user-1", username="stephan", is_admin=True, active=True)
    user2 = SimpleNamespace(id="user-2", username="other", is_admin=False, active=True)
    active_user = {"u": user1}

    app.dependency_overrides[get_settings] = lambda: s
    app.dependency_overrides[current_user] = lambda: active_user["u"]
    try:
        client = TestClient(app, headers={"Origin": "http://localhost:3001"})

        # 1. Rejet 415 sur faux PNG (magic bytes invalides)
        bad_resp = client.post(
            "/api/finance/portfolios/import-screenshot/analyze",
            files=[("files", ("evil.png", b"not an image at all", "image/png"))],
        )
        assert bad_resp.status_code == 415

        # 2. Rejet 400 si > 10 fichiers et si aucune source fournie
        too_many = client.post(
            "/api/finance/portfolios/import-screenshot/analyze",
            files=[("files", (f"c{i}.png", _TINY_PNG, "image/png")) for i in range(11)],
        )
        assert too_many.status_code == 400

        empty_req = client.post(
            "/api/finance/portfolios/import-screenshot/analyze",
            data={"raw_text": "   "},
        )
        assert empty_req.status_code == 400

        bad_pdf = client.post(
            "/api/finance/portfolios/import-screenshot/analyze",
            files=[("files", ("fake.pdf", b"not a real pdf", "application/pdf"))],
        )
        assert bad_pdf.status_code == 415

        # 3. Analyse réussie avec mock Vision LLM
        fake_llm_payload = {
            "account_type": "pea",
            "cash_balance": "350,00 €",
            "cash_currency": "EUR",
            "holdings": [
                {
                    "name": "TotalEnergies",
                    "isin": "FR0000120271",
                    "quantity": "20",
                    "avg_cost": "59,80 €",
                    "currency": "EUR",
                }
            ],
        }
        with patch(
            "app.finance_portfolio_screenshot_import._extract_single_screenshot_via_vision",
            new=AsyncMock(return_value=fake_llm_payload),
        ):
            ok_resp = client.post(
                "/api/finance/portfolios/import-screenshot/analyze",
                files=[("files", ("pea.png", _TINY_PNG, "image/png"))],
            )
        assert ok_resp.status_code == 200
        analyzed = ok_resp.json()
        assert analyzed["detected_cash_balance"] == 350.0
        assert len(analyzed["items"]) == 1
        assert analyzed["items"][0]["symbol"] == "TTE.PA"
        assert analyzed["items"][0]["resolution_status"] == "matched"

        # 4. Import bulk dans une poche + vérification BOLA 404 + vérification sauvegarde auto latest.json
        pocket = create_user_portfolio(db_path, "user-1", name="Mon PEA", account_type="pea")
        active_user["u"] = user2
        bola_resp = client.post(
            f"/api/finance/portfolios/{pocket['id']}/holdings/bulk",
            json={"mode": "merge", "items": analyzed["items"]},
        )
        assert bola_resp.status_code == 404

        active_user["u"] = user1
        imp_resp = client.post(
            f"/api/finance/portfolios/{pocket['id']}/holdings/bulk",
            json={
                "mode": "merge",
                "update_cash_balance": 350.0,
                "items": analyzed["items"],
            },
        )
        assert imp_resp.status_code == 200
        imp_data = imp_resp.json()
        assert imp_data["imported_count"] == 1

        snap = compute_portfolio_snapshot(db_path, "user-1", portfolio_id=pocket["id"])
        assert len(snap["holdings"]) == 1
        assert snap["holdings"][0]["symbol"] == "TTE.PA"
        assert snap["holdings"][0]["quantity"] == 20.0
        assert snap["summary"]["cash_eur"] == 350.0

        # Le backup hôte latest.json DOIT avoir été écrit automatiquement !
        latest_backup = s.resolved_finance_backup_dir / "latest.json"
        assert latest_backup.exists()
        bkp = json.loads(latest_backup.read_text(encoding="utf-8"))
        assert len(bkp["tables"]["finance_user_portfolios"]) == 1
        assert len(bkp["tables"]["finance_user_portfolio_holdings"]) == 1
    finally:
        app.dependency_overrides.clear()


def test_analyze_three_screenshots_and_text_doc_docx_pdf_sources(tmp_path: Path) -> None:
    import io
    from docx import Document

    s = _make_settings(tmp_path, demo_mode=False)
    db_path = warehouse_db_path(s)
    init_warehouse(db_path)
    replace_exchange_symbols(
        db_path,
        "PA",
        [
            {"symbol": "AI", "name": "Air Liquide SA", "country": "France", "currency": "EUR", "type": "Common Stock", "isin": "FR0000120073"},
            {"symbol": "TTE", "name": "TotalEnergies SE", "country": "France", "currency": "EUR", "type": "Common Stock", "isin": "FR0000120271"},
            {"symbol": "MC", "name": "LVMH", "country": "France", "currency": "EUR", "type": "Common Stock", "isin": "FR0000121014"},
        ],
    )

    user1 = SimpleNamespace(id="user-1", username="stephan", is_admin=True, active=True)
    app.dependency_overrides[get_settings] = lambda: s
    app.dependency_overrides[current_user] = lambda: user1
    try:
        client = TestClient(app, headers={"Origin": "http://localhost:3001"})

        # 1. Trois captures simultanées -> toutes les 3 sont fusionnées (jamais uniquement la dernière)
        payloads_by_file = {
            "cap1.png": {"holdings": [{"name": "Air Liquide", "isin": "FR0000120073", "quantity": 10, "avg_cost": 160}]},
            "cap2.png": {"holdings": [{"name": "TotalEnergies", "isin": "FR0000120271", "quantity": 25, "avg_cost": 60}]},
            "cap3.png": {"holdings": [{"name": "LVMH", "isin": "FR0000121014", "quantity": 2, "avg_cost": 700}]},
        }

        async def _fake_vision(_settings, _client, *, image_bytes, image_mime, filename):
            return payloads_by_file[filename]

        with patch("app.finance_portfolio_screenshot_import._extract_single_screenshot_via_vision", side_effect=_fake_vision):
            resp = client.post(
                "/api/finance/portfolios/import-screenshot/analyze",
                files=[
                    ("files", ("cap1.png", _TINY_PNG, "image/png")),
                    ("files", ("cap2.png", _TINY_PNG, "image/png")),
                    ("files", ("cap3.png", _TINY_PNG, "image/png")),
                ],
            )
        assert resp.status_code == 200
        data = resp.json()
        assert data["files_analyzed"] == 3
        assert len(data["sources_summary"]) == 3
        assert {it["symbol"] for it in data["items"]} == {"AI.PA", "TTE.PA", "MC.PA"}

        # 2. Texte collé + .docx + .doc (RTF) + .pdf
        docx_buf = io.BytesIO()
        doc = Document()
        doc.add_paragraph("Relevé PEA : TotalEnergies FR0000120271 Quantité 12 PRU 58,20 EUR")
        doc.save(docx_buf)
        docx_bytes = docx_buf.getvalue()

        rtf_doc_bytes = b"{\\rtf1\\ansi Air Liquide FR0000120073 Qty 8 PRU 165.00 EUR}"

        # PDF minimal valide avec texte lisible (>= 40 car.)
        pdf_stream = (
            b"BT /F1 12 Tf 50 700 Td "
            b"(Releve Portefeuille LVMH FR0000121014 Quantite 3 PRU 710.00 EUR) Tj ET"
        )
        pdf_parts = [
            b"%PDF-1.4\n",
            b"1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n",
            b"2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n",
            b"3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj\n",
            f"4 0 obj << /Length {len(pdf_stream)} >> stream\n".encode("ascii") + pdf_stream + b"\nendstream endobj\n",
            b"5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n",
        ]
        offsets = []
        buf = bytearray()
        for part in pdf_parts:
            if part.startswith(tuple(f"{i} 0 obj".encode() for i in range(1, 6))):
                offsets.append(len(buf))
            buf.extend(part)
        xref_pos = len(buf)
        buf.extend(b"xref\n0 6\n0000000000 65535 f \n")
        for off in offsets:
            buf.extend(f"{off:010d} 00000 n \n".encode("ascii"))
        buf.extend(f"trailer << /Size 6 /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n".encode("ascii"))
        pdf_bytes = bytes(buf)

        captured_texts: dict[str, str] = {}

        async def _fake_text_llm(_settings, _client, *, text_content, source_label, parse_json_fn):
            captured_texts[source_label] = text_content
            if "FR0000120271" in text_content:
                return {"holdings": [{"name": "TotalEnergies", "isin": "FR0000120271", "quantity": 12, "avg_cost": 58.2}]}
            if "FR0000120073" in text_content:
                return {"holdings": [{"name": "Air Liquide", "isin": "FR0000120073", "quantity": 8, "avg_cost": 165.0}]}
            if "FR0000121014" in text_content:
                return {"holdings": [{"name": "LVMH", "isin": "FR0000121014", "quantity": 3, "avg_cost": 710.0}]}
            return {"holdings": [{"name": "Ligne Texte", "quantity": 5, "avg_cost": 10.0}]}

        with patch("app.finance_portfolio_screenshot_import.extract_portfolio_from_text_via_llm", side_effect=_fake_text_llm):
            multi_resp = client.post(
                "/api/finance/portfolios/import-screenshot/analyze",
                files=[
                    ("files", ("releve.docx", docx_bytes, "application/vnd.openxmlformats-officedocument.wordprocessingml.document")),
                    ("files", ("ancien.doc", rtf_doc_bytes, "application/msword")),
                    ("files", ("courtier.pdf", pdf_bytes, "application/pdf")),
                ],
                data={"raw_text": "Ligne Texte | 5 | 10,00 EUR"},
            )
        assert multi_resp.status_code == 200
        multi_data = multi_resp.json()
        assert multi_data["files_analyzed"] == 4
        assert len(multi_data["sources_summary"]) == 4
        assert {s_item["kind"] for s_item in multi_data["sources_summary"]} == {"docx", "doc", "pdf", "raw_text"}
        assert "FR0000120271" in captured_texts["releve.docx"]
        assert "FR0000120073" in captured_texts["ancien.doc"]
        assert "FR0000121014" in captured_texts["courtier.pdf"]
        assert {it["symbol"] for it in multi_data["items"] if it["symbol"]} == {"TTE.PA", "AI.PA", "MC.PA"}
    finally:
        app.dependency_overrides.clear()


def test_eod_price_gap_warning_flags_suspect_lines(tmp_path: Path) -> None:
    from app.finance_warehouse import upsert_eod_bars

    db_path = tmp_path / "finance_warehouse.db"
    init_warehouse(db_path)
    replace_exchange_symbols(
        db_path,
        "PA",
        [
            {"symbol": "AI", "name": "Air Liquide SA", "country": "France", "currency": "EUR", "type": "Common Stock", "isin": "FR0000120073"},
            {"symbol": "TTE", "name": "TotalEnergies SE", "country": "France", "currency": "EUR", "type": "Common Stock", "isin": "FR0000120271"},
        ],
    )
    upsert_eod_bars(
        db_path,
        "AI.PA",
        [{"date": "2026-12-16", "open": 168.0, "high": 170.0, "low": 167.0, "close": 169.0, "adjusted_close": 169.0, "volume": 100000}],
        "eodhd",
    )
    upsert_eod_bars(
        db_path,
        "TTE.PA",
        [{"date": "2026-12-16", "open": 60.0, "high": 61.0, "low": 59.5, "close": 60.0, "adjusted_close": 60.0, "volume": 200000}],
        "eodhd",
    )

    merged = merge_and_resolve_extracted_payloads(
        db_path,
        [
            {
                "holdings": [
                    # Cours cohérent (~170 vs 169 EOD -> +0.6 % -> pas d'alerte)
                    {"name": "Air Liquide", "isin": "FR0000120073", "quantity": 10, "avg_cost": 160.0, "market_price": 170.0, "currency": "EUR"},
                    # Gros écart (150 détecté vs 60 EOD -> +150 % -> alerte obligatoire !)
                    {"name": "TotalEnergies", "isin": "FR0000120271", "quantity": 5, "avg_cost": 55.0, "market_price": 150.0, "currency": "EUR"},
                ]
            }
        ],
    )
    by_sym = {it["symbol"]: it for it in merged["items"]}
    assert by_sym["AI.PA"]["eod_current_price"] == 169.0
    assert by_sym["AI.PA"]["price_warning"] is None

    assert by_sym["TTE.PA"]["eod_current_price"] == 60.0
    assert by_sym["TTE.PA"]["price_gap_pct"] == 150.0
    assert by_sym["TTE.PA"]["price_warning"] is not None
    assert any("écart important" in w.lower() for w in merged["warnings"])


def test_spreadsheet_xlsx_ods_and_html_xls_extraction() -> None:
    import io
    import zipfile
    from app.spreadsheet_extract import extract_spreadsheet_text

    # 1. Vrai .xlsx minimal (sharedStrings + sheet1)
    xlsx_buf = io.BytesIO()
    with zipfile.ZipFile(xlsx_buf, "w") as zf:
        zf.writestr(
            "xl/sharedStrings.xml",
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
            "<si><t>Air Liquide</t></si><si><t>FR0000120073</t></si></sst>",
        )
        zf.writestr(
            "xl/worksheets/sheet1.xml",
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
            '<sheetData><row r="1">'
            '<c r="A1" t="s"><v>0</v></c>'
            '<c r="B1" t="s"><v>1</v></c>'
            '<c r="C1"><v>15</v></c>'
            '<c r="D1"><v>162.4</v></c>'
            "</row></sheetData></worksheet>",
        )
    xlsx_text = extract_spreadsheet_text(xlsx_buf.getvalue(), filename="mon-pea.xlsx")
    assert "Air Liquide | FR0000120073 | 15 | 162.4" in xlsx_text

    # 2. Vrai .ods minimal (content.xml)
    ods_buf = io.BytesIO()
    with zipfile.ZipFile(ods_buf, "w") as zf:
        zf.writestr(
            "content.xml",
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" '
            'xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" '
            'xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0">'
            "<office:body><office:spreadsheet><table:table>"
            "<table:table-row>"
            "<table:table-cell><text:p>LVMH</text:p></table:table-cell>"
            "<table:table-cell><text:p>FR0000121014</text:p></table:table-cell>"
            "<table:table-cell><text:p>3</text:p></table:table-cell>"
            "</table:table-row></table:table></office:spreadsheet></office:body></office:document-content>",
        )
    ods_text = extract_spreadsheet_text(ods_buf.getvalue(), filename="portefeuille.ods")
    assert "LVMH | FR0000121014 | 3" in ods_text

    # 3. Export courtier HTML renommé en .xls
    html_xls = b"<html><body><table><tr><th>Titre</th><th>ISIN</th><th>Qte</th></tr><tr><td>TotalEnergies</td><td>FR0000120271</td><td>20</td></tr></table></body></html>"
    xls_text = extract_spreadsheet_text(html_xls, filename="export-courtier.xls")
    assert "TotalEnergies | FR0000120271 | 20" in xls_text
