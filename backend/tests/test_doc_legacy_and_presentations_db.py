from __future__ import annotations

import io
import struct

import pytest
from docx import Document
from fastapi import HTTPException
from sqlalchemy import create_engine, inspect, select
from sqlalchemy.orm import sessionmaker

from app.config import Settings
from app.db_bootstrap import bootstrap_database
from app.doc_legacy import LegacyDocError, extract_legacy_doc_text
from app.documents import extract_document, inspect_document
from app.models import Base, GeneratedImage, Presentation, PresentationSlide, User


def _build_minimal_ole2_word97_doc(text_utf16_part: str, text_ansi_part: str, encrypted: bool = False) -> bytes:
    """Construit un fichier binaire OLE2 Word 97–2003 synthétique valide avec FIB + Piece Table Clx."""
    sector_size = 512

    # 1. Construire WordDocument stream (>= 4096 octets pour passer le mini-cutoff OLE2 = 4096)
    fib = bytearray(1024)
    struct.pack_into("<H", fib, 0x0000, 0xA5EC)  # wIdent Word 97
    flags = 0x0200 | (0x0100 if encrypted else 0)  # fWhichTblStm = 1Table
    struct.pack_into("<H", fib, 0x000A, flags)

    utf16_bytes = text_utf16_part.encode("utf-16le")
    ansi_bytes = text_ansi_part.encode("cp1252")

    fc_utf16 = 1024
    fc_ansi = fc_utf16 + len(utf16_bytes)
    body_pad = b"\x00" * max(0, 4096 - (fc_ansi + len(ansi_bytes)))
    word_stream = bytearray(fib) + utf16_bytes + ansi_bytes + body_pad
    struct.pack_into("<I", word_stream, 0x0018, fc_utf16)
    struct.pack_into("<I", word_stream, 0x001C, fc_ansi + len(ansi_bytes))

    # 2. Construire Piece Table (Clx) dans 1Table (>= 4096 octets également)
    cp0 = 0
    cp1 = len(text_utf16_part)
    cp2 = cp1 + len(text_ansi_part)
    # PCD 8 octets : 2 octets flags + 4 octets fc + 2 octets prm
    pcd0 = struct.pack("<HIH", 0, fc_utf16, 0)
    pcd1 = struct.pack("<HIH", 0, (fc_ansi * 2) | 0x40000000, 0)
    plc_pcd = struct.pack("<III", cp0, cp1, cp2) + pcd0 + pcd1
    clx = b"\x02" + struct.pack("<I", len(plc_pcd)) + plc_pcd
    table_stream = clx + b"\x00" * (4096 - len(clx))

    struct.pack_into("<II", word_stream, 0x01A2, 0, len(clx))

    def pad_sectors(data: bytes) -> bytes:
        rem = len(data) % sector_size
        return data + (b"\x00" * (sector_size - rem) if rem else b"")

    ws_padded = pad_sectors(bytes(word_stream))
    ts_padded = pad_sectors(table_stream)
    ws_sects = len(ws_padded) // sector_size
    ts_sects = len(ts_padded) // sector_size

    # Secteurs :
    # 0 : FAT
    # 1 : Directory
    # 2 .. 2+ws_sects-1 : WordDocument
    # 2+ws_sects .. 2+ws_sects+ts_sects-1 : 1Table
    ws_start = 2
    ts_start = ws_start + ws_sects

    def dir_entry(name: str, obj_type: int, start_sec: int, size: int) -> bytes:
        buf = bytearray(128)
        encoded = (name + "\x00").encode("utf-16le")
        buf[: len(encoded)] = encoded
        struct.pack_into("<H", buf, 64, len(encoded))
        buf[66] = obj_type
        buf[67] = 1
        struct.pack_into("<III", buf, 68, 0xFFFFFFFF, 0xFFFFFFFF, 0xFFFFFFFF)
        struct.pack_into("<II", buf, 116, start_sec, size)
        return bytes(buf)

    root = bytearray(dir_entry("Root Entry", 5, 0xFFFFFFFE, 0))
    struct.pack_into("<I", root, 76, 1)
    dir_sector = pad_sectors(
        bytes(root)
        + dir_entry("WordDocument", 2, ws_start, len(word_stream))
        + dir_entry("1Table", 2, ts_start, len(table_stream))
        + bytes(128)
    )

    fat_entries = [0xFFFFFFFF] * 128
    fat_entries[0] = 0xFFFFFFFD  # FATSECT
    fat_entries[1] = 0xFFFFFFFE  # Directory end
    for i in range(ws_sects):
        sec = ws_start + i
        fat_entries[sec] = (sec + 1) if i + 1 < ws_sects else 0xFFFFFFFE
    for i in range(ts_sects):
        sec = ts_start + i
        fat_entries[sec] = (sec + 1) if i + 1 < ts_sects else 0xFFFFFFFE
    fat_sector = struct.pack("<128I", *fat_entries)

    header = bytearray(512)
    header[:8] = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"
    struct.pack_into("<HH", header, 0x18, 0x003E, 0x0003)
    struct.pack_into("<H", header, 0x1C, 0xFFFE)
    struct.pack_into("<HH", header, 0x1E, 9, 6)  # 512B sector, 64B mini-sector
    struct.pack_into(
        "<IIIIIIII",
        header,
        0x2C,
        1,           # num FAT sectors
        1,           # first dir sector
        0,           # transaction sig
        4096,        # mini cutoff
        0xFFFFFFFE,  # first minifat
        0,           # num minifat
        0xFFFFFFFE,  # first difat
        0,           # num difat
    )
    difat = [0] + [0xFFFFFFFF] * 108
    struct.pack_into("<109I", header, 0x4C, *difat)

    return bytes(header) + fat_sector + dir_sector + ws_padded + ts_padded


def test_doc_legacy_extracts_ole2_rtf_xml_and_renamed_docx():
    # 1. OLE2 binaire Word 97-2003 (hybride UTF-16LE + CP1252 Piece Table)
    ole_bytes = _build_minimal_ole2_word97_doc(
        "Synthèse Stratégique 2026 — Énergies propres.\r",
        "Deuxième paragraphe : croissance de +42% en Europe.",
    )
    extracted_ole = extract_legacy_doc_text(ole_bytes)
    assert "Synthèse Stratégique 2026" in extracted_ole
    assert "croissance de +42% en Europe" in extracted_ole

    # 2. OLE2 chiffré rejeté proprement
    enc_bytes = _build_minimal_ole2_word97_doc("Secret", "Texte", encrypted=True)
    with pytest.raises(LegacyDocError, match="chiffré"):
        extract_legacy_doc_text(enc_bytes)

    # 3. RTF avec accents hex CP1252 et Unicode \uN
    rtf_bytes = (
        b"{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Arial;}}"
        b"Titre de pr\\'e9sentation\\par Objectif cl\\'e9 : r\\u233?ussite clients.}"
    )
    extracted_rtf = extract_legacy_doc_text(rtf_bytes)
    assert "Titre de présentation" in extracted_rtf
    assert "Objectif clé : réussite clients." in extracted_rtf

    # 4. Word 2003 XML
    xml_bytes = (
        b'<?xml version="1.0"?><w:wordDocument><w:body>'
        b"<w:p><w:r><w:t>Plan Produit Q4</w:t></w:r></w:p>"
        b"<w:p><w:r><w:t>Lancement Nano Banana Pro</w:t></w:r></w:p>"
        b"</w:body></w:wordDocument>"
    )
    extracted_xml = extract_legacy_doc_text(xml_bytes)
    assert "Plan Produit Q4" in extracted_xml
    assert "Lancement Nano Banana Pro" in extracted_xml

    # 5. Archive .docx renommée en .doc via inspect_document / extract_document
    buf = io.BytesIO()
    doc = Document()
    doc.add_paragraph("Rapport renommé en point doc")
    doc.save(buf)
    mime, txt = inspect_document(buf.getvalue(), "notes_client.doc")
    assert mime == "application/msword"
    assert "Rapport renommé en point doc" in txt

    # 6. Fichier corrompu -> HTTPException 422
    with pytest.raises(HTTPException) as exc_info:
        inspect_document(b"not-a-valid-word-binary-stream", "corrompu.doc")
    assert exc_info.value.status_code == 422


@pytest.mark.anyio
async def test_extract_document_handles_doc_and_presentations_tables_persist(tmp_path):
    ole_bytes = _build_minimal_ole2_word97_doc("Architecture NotebookLM\r", "Points essentiels.")
    settings = Settings(_env_file=None, demo_mode=True, app_data_dir=tmp_path / "data")
    mime, text, extraction = await extract_document(settings, ole_bytes, "brief.doc")
    assert mime == "application/msword"
    assert "Architecture NotebookLM" in text
    assert extraction is not None

    db_path = tmp_path / "test_pres.db"
    engine = create_engine(f"sqlite:///{db_path}")
    sessions = sessionmaker(engine, expire_on_commit=False)
    Base.metadata.create_all(engine)
    with sessions() as db:
        admin = User(username="admin", password_hash="x", is_admin=True, active=True)
        db.add(admin)
        db.commit()
        admin_id = admin.id

    bootstrap_database(engine, sessions, settings)
    inspector = inspect(engine)
    assert "presentations" in inspector.get_table_names()
    assert "presentation_slides" in inspector.get_table_names()

    with sessions() as db:
        img = GeneratedImage(
            user_id=admin_id,
            prompt="Slide 1 cover",
            aspect_ratio="16:9",
            filename="slide-1.png",
            mime_type="image/png",
            size=1024,
            storage_name="uuid-slide-1",
        )
        db.add(img)
        db.flush()

        pres = Presentation(
            user_id=admin_id,
            title="Deck Stratégie IA",
            subtitle="Synthèse 2026",
            render_mode="visual_deck",
            deck_format="presenter",
            style_preset="notebook_editorial",
            image_model="google/gemini-3-pro-image",
            visual_bible={"palette": ["#FAF8F5", "#1E293B", "#4F46E5"]},
            sources_meta=[{"kind": "file", "title": "brief.doc", "chars": len(text)}],
        )
        db.add(pres)
        db.flush()

        slide = PresentationSlide(
            presentation_id=pres.id,
            position=0,
            slide_type="cover",
            title="Deck Stratégie IA",
            speaker_notes="Mot d'ouverture.",
            image_prompt="Clean 16:9 editorial slide...",
            generated_image_id=img.id,
            image_status="ready",
        )
        db.add(slide)
        db.commit()

        loaded = db.scalar(select(Presentation).where(Presentation.id == pres.id))
        assert loaded is not None
        assert len(loaded.slides) == 1
        assert loaded.slides[0].generated_image is not None
        assert loaded.slides[0].generated_image.aspect_ratio == "16:9"
