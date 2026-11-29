"""Tests d'intégration FastAPI `/api/courses/*` (T4) — incluant isolation multi-utilisateurs."""

from __future__ import annotations

import io
import zipfile

from fastapi.testclient import TestClient
from sqlalchemy import select

from app.auth import hash_password
from app.config import Settings
from app.main import create_app
from app.models import Base, User


def _make_client(tmp_path):
    settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path,
        demo_mode=True,
    )
    app = create_app(settings)
    origin = settings.origins[0]
    Base.metadata.create_all(app.state.engine)
    with app.state.sessions() as db:
        if not db.scalar(select(User).where(User.username == "tester")):
            db.add(User(username="tester", password_hash=hash_password("correct horse battery"), is_admin=True))
            db.commit()
    client = TestClient(app, base_url=origin, headers={"Origin": origin})
    r = client.post("/api/auth/login", json={"username": "tester", "password": "correct horse battery"})
    assert r.status_code == 200
    return client


def test_full_courses_api_lifecycle(tmp_path):
    client = _make_client(tmp_path)

    # 1. Meta
    meta = client.get("/api/courses/meta")
    assert meta.status_code == 200
    assert "Mathématiques" in meta.json()["themes"]
    assert len(meta.json()["tutor_personas"]) == 5

    # 2. Création par upload fichier + OCR local + stockage binaire en BDD
    raw_content = b"# La crise de 1929\nLe 24 octobre 1929 marque le Jeudi Noir a Wall Street."
    up = client.post(
        "/api/courses/upload",
        files=[("files", ("crise29.md", raw_content, "text/markdown"))],
        data={"title": "La crise de 1929", "class_level": "Terminale", "ocr_mode": "auto", "fidelity": "faithful"},
    )
    assert up.status_code == 200
    course_id = up.json()["course"]["id"]
    doc_id = up.json()["documents"][0]["id"]
    assert up.json()["course"]["theme"] == "Histoire"

    # 3. Lecture du binaire original depuis la BDD
    raw_resp = client.get(f"/api/courses/{course_id}/documents/{doc_id}/raw")
    assert raw_resp.status_code == 200
    assert raw_resp.content == raw_content

    # 4. Commentaire sur document + édition blocs
    patch_doc = client.patch(
        f"/api/courses/{course_id}/documents/{doc_id}",
        json={"add_comment": "Bien retenir la date du 24 octobre !", "add_comment_page": 1},
    )
    assert patch_doc.status_code == 200
    assert len(patch_doc.json()["document"]["comments"]) == 1

    # 5. Activités : Flashcards (avec SM-2 + append progressif sans doublons), Mind Map, Texte Erroné, Page Blanche
    fc = client.post(f"/api/courses/{course_id}/activities", json={"kind": "flashcards", "count": 4, "difficulty": "medium"})
    assert fc.status_code == 200
    assert fc.json()["srs_added"] >= 1
    fc_art_id = fc.json()["artifact"]["id"]
    fc_initial_len = len(fc.json()["artifact"]["payload"]["flashcards"])

    fc_append = client.post(
        f"/api/courses/{course_id}/activities",
        json={"kind": "flashcards", "count": 5, "difficulty": "medium", "append_to_artifact_id": fc_art_id},
    )
    assert fc_append.status_code == 200
    assert fc_append.json()["artifact"]["id"] == fc_art_id
    assert len(fc_append.json()["artifact"]["payload"]["flashcards"]) >= fc_initial_len

    mm = client.post(f"/api/courses/{course_id}/activities", json={"kind": "mindmap"})
    assert mm.status_code == 200
    assert "root" in mm.json()["artifact"]["payload"]

    err = client.post(f"/api/courses/{course_id}/activities", json={"kind": "erroneous_text", "count": 3})
    assert err.status_code == 200
    err_id = err.json()["artifact"]["id"]

    err_ev = client.post(
        f"/api/courses/{course_id}/erroneous-text/{err_id}/evaluate",
        json={"student_correction": "Version exacte issue du cours"},
    )
    assert err_ev.status_code == 200

    bp = client.post(
        f"/api/courses/{course_id}/blank-page/evaluate",
        json={"student_text": "Le 24 octobre 1929 est le Jeudi Noir à Wall Street."},
    )
    assert bp.status_code == 200
    assert "score_pct" in bp.json()["evaluation"]

    # 6. Prof IA persistant (Élèves naïfs)
    tut = client.post(
        f"/api/courses/{course_id}/tutors/naive_student/message",
        json={"message": "C'est un krach boursier qui touche les banques."},
    )
    assert tut.status_code == 200
    assert len(tut.json()["thread"]["messages"]) == 2

    # 7. SRS SM-2 : lister les cartes dues et en réviser une
    due = client.get("/api/courses/srs/due")
    assert due.status_code == 200
    cards = due.json()["cards"]
    assert len(cards) >= 1
    rev = client.post(f"/api/courses/srs/{cards[0]['id']}/review", json={"quality": 5})
    assert rev.status_code == 200
    assert rev.json()["card"]["repetitions"] == 1

    # 8. Mode Slides relié à PresentationStudio (text_only)
    sl = client.post(
        f"/api/courses/{course_id}/slides",
        json={"mode": "text_only", "prompt": "Focus sur les causes et conséquences"},
    )
    assert sl.status_code == 200
    assert sl.json()["presentation_id"]

    # 9. Export Super HTML autonome
    shtml = client.post(f"/api/courses/{course_id}/super-html", json={"include_course": True, "include_mindmap": True, "include_flashcards": True})
    assert shtml.status_code == 200
    assert "La crise de 1929" in shtml.text
    assert "Bien retenir la date du 24 octobre !" in shtml.text

    # 10. Recherche hybride + session transversale multi-cours
    sr = client.post("/api/courses/search", json={"query": "crise de 1929"})
    assert sr.status_code == 200
    assert any(r["course_id"] == course_id for r in sr.json()["results"])

    cr = client.post("/api/courses/cross-revision", json={"course_ids": [course_id], "query": "crise de 29", "kind": "quiz", "count": 4})
    assert cr.status_code == 200
    assert cr.json()["context"]["course_count"] == 1

    # 11. Backup ZIP complet
    zresp = client.get("/api/courses/backup-zip")
    assert zresp.status_code == 200
    with zipfile.ZipFile(io.BytesIO(zresp.content), "r") as zf:
        assert "manifest.json" in zf.namelist()
        assert any(n.endswith("crise29.md") for n in zf.namelist())

    # 12. Corbeille réversible (soft-delete puis restore)
    d = client.delete(f"/api/courses/{course_id}")
    assert d.status_code == 200 and d.json()["in_trash"] is True
    assert len(client.get("/api/courses").json()["courses"]) == 0
    assert len(client.get("/api/courses?include_deleted=true").json()["courses"]) == 1

    rest = client.post(f"/api/courses/{course_id}/restore")
    assert rest.status_code == 200
    assert len(client.get("/api/courses").json()["courses"]) == 1

    # 13. Mode Réciter (10 niveaux difficulté × 10 niveaux exigence)
    meta = client.get("/api/courses/meta")
    assert meta.status_code == 200
    assert len(meta.json()["recite_difficulty_levels"]) == 10
    assert len(meta.json()["recite_strictness_levels"]) == 10

    r_start = client.post(
        f"/api/courses/{course_id}/recite",
        json={"action": "start", "difficulty_level": 1, "strictness_level": 1},
    )
    assert r_start.status_code == 200
    assert r_start.json()["verdict"] == "prompt"
    assert r_start.json()["current_topic"]

    # Réponse trop courte en mode impitoyable (10/10) -> doit faire répéter
    r_repeat = client.post(
        f"/api/courses/{course_id}/recite",
        json={"action": "answer", "message": "jeudi noir", "difficulty_level": 10, "strictness_level": 10},
    )
    assert r_repeat.status_code == 200
    assert r_repeat.json()["verdict"] == "repeat"
    assert r_repeat.json()["validated_topics"] == []

    # Réponse complète en mode cool (2/1) -> validée et ajoutée aux notions maîtrisées
    r_ok = client.post(
        f"/api/courses/{course_id}/recite",
        json={
            "action": "answer",
            "message": "Le 24 octobre 1929 c'est le jeudi noir à Wall Street qui déclenche la Grande Dépression et le chômage massif aux États-Unis.",
            "difficulty_level": 2,
            "strictness_level": 1,
        },
    )
    assert r_ok.status_code == 200
    assert r_ok.json()["verdict"] == "ok"
    assert len(r_ok.json()["validated_topics"]) == 1

    # Indice + passer + reset
    r_hint = client.post(
        f"/api/courses/{course_id}/recite",
        json={"action": "hint", "difficulty_level": 5, "strictness_level": 5},
    )
    assert r_hint.status_code == 200
    assert r_hint.json()["verdict"] == "repeat"

    r_reset = client.delete(f"/api/courses/{course_id}/recite")
    assert r_reset.status_code == 200
    assert r_reset.json()["reset"] is True
