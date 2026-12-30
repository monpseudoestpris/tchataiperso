"""Tests unitaires pour `book_document_extract.py` et le filtrage anti-hors-sujet / PDF-DOC dans `book_research.py`."""

from __future__ import annotations

import io
import zipfile

from docx import Document
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

from app.book_document_extract import (
    classify_book_document_kind,
    detect_document_format,
    extract_book_document_text,
    is_source_relevant_to_book,
)
from app.book_research import build_book_search_queries, deduplicate_book_sources


def _make_pdf_bytes(pages_text: list[str]) -> bytes:
    """Crée un vrai PDF multi-pages en mémoire (avec texte extractible par pypdf)."""
    writer = PdfWriter()
    for text in pages_text:
        page = writer.add_blank_page(width=595, height=842)
        safe = text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
        stream = DecodedStreamObject()
        stream.set_data(f"BT /F1 12 Tf 40 780 Td ({safe}) Tj ET".encode("latin-1", errors="ignore"))
        font_dict = DictionaryObject(
            {
                NameObject("/Type"): NameObject("/Font"),
                NameObject("/Subtype"): NameObject("/Type1"),
                NameObject("/BaseFont"): NameObject("/Helvetica"),
            }
        )
        font_ref = writer._add_object(font_dict)
        page[NameObject("/Resources")] = DictionaryObject(
            {NameObject("/Font"): DictionaryObject({NameObject("/F1"): font_ref})}
        )
        page[NameObject("/Contents")] = writer._add_object(stream)
    buf = io.BytesIO()
    writer.write(buf)
    return buf.getvalue()


def _make_docx_bytes(paragraphs: list[str]) -> bytes:
    doc = Document()
    for p in paragraphs:
        doc.add_paragraph(p)
    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()


def test_source_relevance_rejects_microsoft_azure_and_qa_for_pierre_et_jean() -> None:
    azure = {
        "title": "Documentation des services de données de santé Azure",
        "url": "https://learn.microsoft.com/fr-fr/azure/healthcare-apis/",
        "snippet": "Vue d'ensemble Qu'est-ce que Services de données de santé Azure.",
    }
    ms_qa = {
        "title": "j'ai des notes en bas de page qui ne suivent pas les précédentes - Microsoft Q&A",
        "url": "https://learn.microsoft.com/fr-fr/answers/questions/12345",
        "snippet": "Je rédige une thèse. Quand j'ai rassemblé les chapitres, un bog est survenu.",
    }
    valid_fiche = {
        "title": "Fiche de lecture de Pierre et Jean - Guy de Maupassant",
        "url": "https://texteslibres.fr/pierre-et-jean-fiche.pdf",
        "snippet": "Résumé complet, analyse des personnages et du style.",
    }
    valid_full_pdf = {
        "title": "Pierre et Jean — Texte intégral (PDF)",
        "url": "https://beq.ebooksgratuits.com/vents/Maupassant-Pierre_et_Jean.pdf",
        "snippet": "Roman de Guy de Maupassant en édition intégrale gratuite.",
    }

    assert not is_source_relevant_to_book(azure, title="Pierre et Jean", author="Guy de Maupassant")
    assert not is_source_relevant_to_book(ms_qa, title="Pierre et Jean", author="Guy de Maupassant")
    assert is_source_relevant_to_book(valid_fiche, title="Pierre et Jean", author="Guy de Maupassant")
    assert is_source_relevant_to_book(valid_full_pdf, title="Pierre et Jean", author="Guy de Maupassant")

    sources = deduplicate_book_sources(
        [[azure, ms_qa, valid_fiche, valid_full_pdf]],
        title="Pierre et Jean",
        author="Guy de Maupassant",
    )
    urls = [s["url"] for s in sources]
    assert len(urls) == 2
    assert all("learn.microsoft.com" not in u for u in urls)
    kinds = {s["url"]: s.get("document_kind") for s in sources}
    assert kinds[valid_full_pdf["url"]] == "full_book_pdf"
    assert kinds[valid_fiche["url"]] == "study_sheet_pdf"


def test_build_book_search_queries_includes_pdf_doc_and_full_text() -> None:
    queries = build_book_search_queries(title="Pierre et Jean", author="Guy de Maupassant")
    assert len(queries) >= 8
    assert any("filetype:pdf" in q and "fiche de lecture" in q for q in queries)
    assert any("texte intégral" in q and "filetype:pdf" in q for q in queries)


def test_extract_pdf_and_docx_real_bytes_and_sampling() -> None:
    pdf_data = _make_pdf_bytes(
        [
            "Pierre et Jean de Guy de Maupassant Chapitre 1 Le Havre et la famille Roland.",
            "Chapitre 2 L heritage de Marechal provoque la jalousie de Pierre.",
        ]
    )
    assert detect_document_format("https://example.org/pierre-et-jean.pdf", "application/pdf", pdf_data[:16]) == "pdf"
    extracted_pdf = extract_book_document_text(pdf_data, "pdf")
    assert "Pierre et Jean" in extracted_pdf
    assert "Marechal" in extracted_pdf

    # PDF long (> 60 pages) : doit échantillonner début, milieu et fin
    long_pdf = _make_pdf_bytes([f"Page {i + 1} du roman Pierre et Jean" for i in range(75)])
    extracted_long = extract_book_document_text(long_pdf, "pdf", max_chars=25_000)
    assert "[p.1/75]" in extracted_long
    assert "[p.75/75]" in extracted_long

    # DOCX valide
    docx_data = _make_docx_bytes(
        [
            "Fiche de lecture : Pierre et Jean",
            "Le roman psychologique et realiste publie en 1888.",
        ]
    )
    assert detect_document_format("https://ac-normandie.fr/pierre-et-jean.docx") == "docx"
    assert classify_book_document_kind(url="https://ac-normandie.fr/pierre-et-jean.docx") == "doc"
    extracted_docx = extract_book_document_text(docx_data, "docx")
    assert "Pierre et Jean" in extracted_docx
    assert "1888" in extracted_docx

    # Fichiers corrompus -> chaîne vide, jamais d'exception
    assert extract_book_document_text(b"not a pdf", "pdf") == ""
    bad_zip = io.BytesIO()
    with zipfile.ZipFile(bad_zip, "w") as zfp:
        zfp.writestr("dummy.txt", "hello")
    assert extract_book_document_text(bad_zip.getvalue(), "docx") == ""
