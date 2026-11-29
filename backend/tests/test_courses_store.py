"""Tests unitaires de la couche de persistance du Studio Cours & Révision (T1)."""

from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

from app.courses_store import (
    apply_sm2_review,
    attach_document_to_course,
    compile_course_full_markdown,
    enqueue_srs_cards,
    make_block,
    make_comment,
    restore_course,
    restore_document,
    soft_delete_course,
    soft_delete_document,
    sync_legacy_learn_reports_for_user,
    upsert_document_blob,
)
from app.models import Base, Course, CourseDocumentBlob, CourseSrsCard, LearnReport, User


def _make_session():
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    SessionLocal = sessionmaker(bind=engine)
    db = SessionLocal()
    user = User(username="alice", password_hash="x", is_admin=False)
    db.add(user)
    db.commit()
    return db, user


def test_blob_sha256_deduplication_and_document_attachment():
    db, user = _make_session()
    course = Course(
        user_id=user.id,
        title="Crise de 1929",
        theme="Histoire",
        class_level="Terminale",
        blocks_json=[make_block("section", title="Introduction", content_markdown="Jeudi noir.")],
    )
    db.add(course)
    db.flush()

    payload = b"%PDF-1.4 fake pdf content for 1929"
    doc1 = attach_document_to_course(
        db,
        course=course,
        user_id=user.id,
        filename="cours_1929.pdf",
        mime_type="application/pdf",
        content_bytes=payload,
        ocr_engine="mistral",
        ocr_text="Wall Street s'effondre en octobre 1929.",
    )
    doc2 = attach_document_to_course(
        db,
        course=course,
        user_id=user.id,
        filename="copie_1929.pdf",
        mime_type="application/pdf",
        content_bytes=payload,
        ocr_engine="mistral",
        ocr_text="Doublon",
    )
    db.commit()

    blobs = db.scalars(select(CourseDocumentBlob)).all()
    assert len(blobs) == 1
    assert blobs[0].content_bytes == payload
    assert doc1.blob_sha256 == doc2.blob_sha256
    assert len(course.blocks_json) == 3

    doc1.comments_json = [make_comment("Date clé à retenir !", page=1)]
    db.commit()
    full_md = compile_course_full_markdown(course, [doc1, doc2])
    assert "Wall Street s'effondre en octobre 1929." in full_md
    assert "Date clé à retenir !" in full_md


def test_soft_delete_and_restore_course_and_document():
    db, user = _make_session()
    course = Course(user_id=user.id, title="Algèbre linéaire", theme="Mathématiques", blocks_json=[])
    db.add(course)
    db.flush()
    doc = attach_document_to_course(
        db,
        course=course,
        user_id=user.id,
        filename="matrices.png",
        mime_type="image/png",
        content_bytes=b"\x89PNG\r\n\x1a\nfake",
    )
    db.commit()

    soft_delete_document(db, course, doc)
    assert doc.is_deleted is True
    assert all(b.get("document_id") != doc.id for b in course.blocks_json)

    restore_document(db, course, doc)
    assert doc.is_deleted is False
    assert any(b.get("document_id") == doc.id for b in course.blocks_json)

    soft_delete_course(db, course)
    assert course.is_deleted is True
    assert course.deleted_at is not None

    restore_course(db, course)
    assert course.is_deleted is False
    assert course.deleted_at is None


def test_legacy_learn_report_migration_is_idempotent():
    db, user = _make_session()
    report = LearnReport(
        user_id=user.id,
        title="Relativité restreinte",
        topic="Einstein 1905",
        markdown_content="# Relativité\nE = mc^2",
        html_content="<html></html>",
        sources=[],
    )
    db.add(report)
    db.commit()

    count1 = sync_legacy_learn_reports_for_user(db, user.id)
    count2 = sync_legacy_learn_reports_for_user(db, user.id)
    assert count1 == 1
    assert count2 == 0

    courses = db.scalars(select(Course).where(Course.user_id == user.id)).all()
    assert len(courses) == 1
    assert courses[0].legacy_learn_report_id == report.id
    assert "E = mc^2" in courses[0].blocks_json[0]["content_markdown"]


def test_sm2_spaced_repetition_and_deduplication():
    db, user = _make_session()
    course = Course(user_id=user.id, title="Histoire", theme="Histoire", blocks_json=[])
    db.add(course)
    db.flush()

    cards = enqueue_srs_cards(
        db,
        course_id=course.id,
        user_id=user.id,
        cards=[
            ("Date du Jeudi Noir ?", "24 octobre 1929"),
            ("date du jeudi noir ?", "Doublon ignoré"),
            ("Président du New Deal ?", "Franklin D. Roosevelt"),
        ],
    )
    assert len(cards) == 2

    t0 = datetime(2026, 11, 29, 10, 0, tzinfo=timezone.utc)
    card = cards[0]
    apply_sm2_review(card, quality=5, reviewed_at=t0)
    assert card.repetitions == 1
    assert card.interval_days == 1
    apply_sm2_review(card, quality=5, reviewed_at=t0)
    assert card.repetitions == 2
    assert card.interval_days == 6
    apply_sm2_review(card, quality=1, reviewed_at=t0)
    assert card.repetitions == 0
    assert card.interval_days == 1
    assert card.ease_factor >= 1.3


def test_attach_document_strips_postgresql_forbidden_nul_bytes_while_preserving_binary_blob():
    db, user = _make_session()
    course = Course(
        user_id=user.id,
        title="Vecteurs",
        theme="Mathématiques",
        blocks_json=[make_block("section", title="Intro\x00", content_markdown="Texte\x00propre")],
    )
    db.add(course)
    db.flush()

    raw_binary = b"%PDF-1.5\x00\x00binary_payload_with_nul_bytes\x00"
    doc = attach_document_to_course(
        db,
        course=course,
        user_id=user.id,
        filename="cours\x00_vecteurs.pdf",
        mime_type="application/pdf\x00",
        content_bytes=raw_binary,
        ocr_engine="local_pypdf\x00",
        ocr_text="Relation de Chasles\x00 : AB + BC = AC",
        ocr_pages=[{"index": 0, "markdown": "Page 1\x00 avec NUL"}],
        description_markdown="Description\x00 test",
    )
    db.commit()

    assert "\x00" not in doc.filename
    assert "\x00" not in doc.mime_type
    assert "\x00" not in doc.ocr_engine
    assert "\x00" not in doc.ocr_text
    assert "\x00" not in doc.description_markdown
    assert "\x00" not in doc.ocr_pages_json[0]["markdown"]
    for blk in course.blocks_json:
        assert "\x00" not in blk["title"]
        assert "\x00" not in blk["content_markdown"]

    blob = db.get(CourseDocumentBlob, doc.blob_sha256)
    assert blob is not None
    assert blob.content_bytes == raw_binary

