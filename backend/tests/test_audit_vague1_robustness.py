"""Tests de non-régression permanents pour la Vague 1 (P0 & robustesse) de l'audit qualité."""

from __future__ import annotations

import asyncio
from pathlib import Path

import pytest

from app import brain_io, documents, page_generator
from app.config import Settings
from app.offline_mode import set_offline_mode


def test_brain_io_offline_skips_image_ocr_and_parses_pdf_once(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """En mode hors-ligne, brain_io ne doit jamais appeler extract_document, et attach PDF ne parse le PDF qu'une fois."""
    settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path / "appdata",
        brain_data_dir=tmp_path / "brain",
        database_url=f"sqlite:///{tmp_path / 'test.db'}",
        demo_mode=False,
        mistral_api_key="fake-key",
        vision_model="google/gemini-4-neon",
    )
    set_offline_mode(settings, True)

    extract_calls = 0

    async def _forbid_extract(*args, **kwargs):
        nonlocal extract_calls
        extract_calls += 1
        raise AssertionError("extract_document ne doit pas être appelé en mode hors-ligne")

    normalize_calls = 0

    def _fake_normalize(content: bytes, max_pages: int = 300):
        nonlocal normalize_calls
        normalize_calls += 1
        return content, 2, ["Page 1 texte local", "Page 2 texte local"]

    monkeypatch.setattr(documents, "extract_document", _forbid_extract)
    monkeypatch.setattr(documents, "normalize_unlocked_pdf", _fake_normalize)
    monkeypatch.setattr(brain_io, "commit_vault_changes", lambda *a, **kw: None)

    # 1. Ingestion d'image en mode hors-ligne : 0 appel réseau OCR/Vision
    tiny_png = (
        b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
        b"\x08\x02\x00\x00\x00\x90wS\xde\x00\x00\x00\x0cIDATx\x9cc\xf8\xcf\xc0\x00\x00\x03\x01\x01\x00"
        b"\x18\xdd\x8d\xb0\x00\x00\x00\x00IEND\xaeB`\x82"
    )
    res_img = asyncio.run(
        brain_io.ingest_uploaded_file(
            settings,
            settings.resolved_brain_data_dir,
            "user_test",
            filename="schema.png",
            content=tiny_png,
            content_type="image/png",
        )
    )
    assert extract_calls == 0
    assert res_img["extraction_method"] == "image_only"

    # 2. Pièce jointe PDF sur la note créée : 0 appel OCR et 1 seul normalize_unlocked_pdf
    res_pdf = asyncio.run(
        brain_io.attach_file_to_note(
            settings,
            settings.resolved_brain_data_dir,
            "user_test",
            str(res_img.get("id") or res_img.get("note_id") or "note-1"),
            rel_path=res_img["rel_path"],
            filename="rapport.pdf",
            content=b"%PDF-1.4\n%test\n",
            content_type="application/pdf",
            append_ocr=True,
        )
    )
    assert extract_calls == 0
    assert normalize_calls == 1
    assert res_pdf["attachment"]["page_count"] == 2
    assert res_pdf["attachment"]["extraction_method"] == "local_pypdf"


def test_page_generator_reraises_programmer_type_error(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """Un TypeError interne dans generate_page_html ne doit pas être masqué silencieusement par generate_fallback_page."""
    settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path / "appdata",
        database_url=f"sqlite:///{tmp_path / 'test.db'}",
        demo_mode=False,
        llm_api_key="fake-key",
    )

    async def _boom_type_error(*args, **kwargs):
        raise TypeError("simulated programmer bug")

    monkeypatch.setattr(page_generator, "post_chat_completion", _boom_type_error)

    with pytest.raises(TypeError, match="simulated programmer bug"):
        asyncio.run(
            page_generator.generate_page_html(
                settings,
                prompt="Une page de test",
                title="Test",
                raise_on_failure=False,
            )
        )
