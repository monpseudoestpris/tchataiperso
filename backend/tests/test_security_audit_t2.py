import io
import socket
import zipfile
from pathlib import Path

from fastapi import HTTPException
from fastapi.testclient import TestClient
import pytest

from app.auth import hash_password
from app.brain_io import MAX_ZIP_UNCOMPRESSED_BYTES, import_zip_vault
from app.config import Settings
from app.hermes_leases import pop_gateway_mission_artifacts, register_gateway_mission_lease
from app.main import create_app
from app.models import Base, ChatSite, Conversation, Course, CourseDocument, CourseDocumentBlob, User
from app.openrouter import is_safe_model_identifier
from app.web import is_private_or_local_host, validate_web_url
from app.youtube import parse_youtube_captions


def _make_app(tmp_path: Path):
    settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path,
        finance_data_dir=tmp_path / "finance",
        brain_data_dir=tmp_path / "brain",
        database_url=f"sqlite:///{tmp_path / 'sec_t2.db'}",
        demo_mode=True,
    )
    app = create_app(settings)
    Base.metadata.create_all(app.state.engine)
    with app.state.sessions() as db:
        db.add(User(username="admin_t2", password_hash=hash_password("AdminPass12345!"), is_admin=True, active=True))
        db.add(User(username="victim_t2", password_hash=hash_password("VictimPass12345!"), is_admin=False, active=True))
        db.commit()
    return app, settings


def test_ssrf_strict_dns_fail_closed_on_gaierror(monkeypatch):
    def _fail_dns(*_args, **_kwargs):
        raise socket.gaierror("DNS failure")

    monkeypatch.setattr(socket, "getaddrinfo", _fail_dns)
    assert is_private_or_local_host("unresolvable.attacker.invalid", resolve_dns=True, strict_dns=True) is True
    with pytest.raises(HTTPException) as exc_info:
        validate_web_url("https://unresolvable.attacker.invalid/secret", strict_dns=True)
    assert exc_info.value.status_code == 422


def test_course_raw_upload_forces_attachment_and_inline_html_has_sandbox_csp(tmp_path: Path):
    app, settings = _make_app(tmp_path)
    origin = settings.origins[0]

    with app.state.sessions() as db:
        u = db.query(User).filter(User.username == "victim_t2").one()
        course = Course(user_id=u.id, title="Cours Sécu")
        db.add(course)
        db.flush()
        sha = "a" * 64
        html_payload = b"<html><body><script>alert(1)</script></body></html>"
        db.add(CourseDocumentBlob(sha256=sha, size_bytes=len(html_payload), content_bytes=html_payload))
        db.flush()
        doc = CourseDocument(
            course_id=course.id,
            user_id=u.id,
            filename='malicious"\r\n.html',
            mime_type="text/html",
            size_bytes=len(html_payload),
            blob_sha256=sha,
        )
        conv = Conversation(user_id=u.id, title="Conv Site", model=settings.default_model)
        db.add_all([doc, conv])
        db.flush()
        site = ChatSite(conversation_id=conv.id, input_hash="h1", scope="conversation", title="Mini Site", html_content="<html><body>Hi</body></html>")
        db.add(site)
        db.commit()
        course_id, doc_id, conv_id, site_id = course.id, doc.id, conv.id, site.id

    with TestClient(app, base_url=origin, headers={"Origin": origin}) as client:
        assert client.post("/api/auth/login", json={"username": "victim_t2", "password": "VictimPass12345!"}).status_code == 200

        raw_res = client.get(f"/api/courses/{course_id}/documents/{doc_id}/raw")
        assert raw_res.status_code == 200
        assert raw_res.headers["content-disposition"].startswith("attachment;")
        assert "\r" not in raw_res.headers["content-disposition"]
        assert "sandbox" in raw_res.headers["content-security-policy"]

        super_res = client.post(f"/api/courses/{course_id}/super-html", json={"include_course": True})
        assert super_res.status_code == 200
        assert "sandbox" in super_res.headers["content-security-policy"]

        site_res = client.get(f"/api/conversations/{conv_id}/sites/{site_id}")
        assert site_res.status_code == 200
        assert "sandbox" in site_res.headers["content-security-policy"]


def test_login_lockout_is_scoped_per_username_and_https_sets_secure_cookie(tmp_path: Path):
    app, settings = _make_app(tmp_path)
    origin = settings.origins[0]

    with TestClient(app, base_url=origin, headers={"Origin": origin}) as client:
        for _ in range(10):
            assert client.post("/api/auth/login", json={"username": "admin_t2", "password": "WrongPassword123!"}).status_code == 401
        assert client.post("/api/auth/login", json={"username": "admin_t2", "password": "WrongPassword123!"}).status_code == 429

        # Un autre utilisateur derrière la même IP de reverse-proxy n'est PAS bloqué !
        ok_res = client.post(
            "/api/auth/login",
            json={"username": "victim_t2", "password": "VictimPass12345!"},
            headers={"Origin": origin, "X-Forwarded-Proto": "https"},
        )
        assert ok_res.status_code == 200
        assert "Secure" in ok_res.headers.get("set-cookie", "")


def test_model_id_traversal_rejected_and_hermes_lease_token_guarded(tmp_path: Path):
    app, settings = _make_app(tmp_path)
    origin = settings.origins[0]

    assert is_safe_model_identifier("google/gemini-4-hydrogen") is True
    assert is_safe_model_identifier("../../auth/key") is False
    assert is_safe_model_identifier("openai/gpt-4o?foo=1") is False

    with TestClient(app, base_url=origin) as anon:
        assert anon.get("/api/models/..%2F..%2Fcredits/parameters").status_code == 400

    lease = register_gateway_mission_lease("sid-test", "user-1", {"web_search"}, model="m")
    # Un mauvais expected_token ne peut pas purger ni voler le bail actif
    assert pop_gateway_mission_artifacts("sid-test", expected_token="wrong-token") == ([], [])
    assert pop_gateway_mission_artifacts("sid-test", expected_token=lease.mission_token) == ([], [])


def test_youtube_xml_xxe_and_zip_stream_cap_rejected(tmp_path: Path):
    malicious_xml = '<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe "boom">]><transcript><text start="0">&xxe;</text></transcript>'
    with pytest.raises(ValueError):
        parse_youtube_captions(malicious_xml)

    # Test de dépassement réel du flux décompressé dans import_zip_vault
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("huge.md", b"A" * (1024 * 1024))
    import app.brain_io as bio
    orig_max = bio.MAX_ZIP_UNCOMPRESSED_BYTES
    bio.MAX_ZIP_UNCOMPRESSED_BYTES = 512 * 1024
    try:
        with pytest.raises(HTTPException) as exc_info:
            import_zip_vault(tmp_path / "brain", "u-zip", buf.getvalue(), git_enabled=False)
        assert exc_info.value.status_code == 413
    finally:
        bio.MAX_ZIP_UNCOMPRESSED_BYTES = orig_max
        assert bio.MAX_ZIP_UNCOMPRESSED_BYTES == MAX_ZIP_UNCOMPRESSED_BYTES
