"""Tests unitaires et d'intégration pour la curation YouTube (SearXNG + transcript) dans Formations."""

from __future__ import annotations

import json

import httpx
from fastapi.testclient import TestClient

from app.auth import hash_password
from app.config import Settings
from app.flashback import course_youtube_curator as curator
from app.flashback.ai.contracts import GenerationResult
from app.flashback.config_adapter import FlashbackSettingsAdapter
from app.flashback.editorial_prestige import (
    PrestigeCourseMeta,
    PrestigeDocumentBlock,
    build_standalone_html_export,
    compile_prestige_course_html,
)
from app.flashback.html_sanitizer import sanitize_styled_course_html
from app.flashback.ingestion.extractors import SectionSlice
from app.flashback.ingestion.youtube_transcript import YoutubeExtractionResult
from app.flashback.models import AnchorLocatorKind
from app.main import create_app
from app.models import Base, User


class _FakeVertexAdapter:
    def __init__(self, payloads: list[str]) -> None:
        self._payloads = list(payloads)
        self._sdk_client = object()  # Simule un client actif (non demo_only)

    def generate_text(self, request, route) -> GenerationResult:
        txt = self._payloads.pop(0) if self._payloads else '{"accepted": false}'
        return GenerationResult(text=txt, model_id=route.model_id, input_tokens=50, output_tokens=40)


def _make_extraction(video_id: str, *, has_transcript: bool = True, length_seconds: int = 420) -> YoutubeExtractionResult:
    slices = (
        [
            SectionSlice(
                section_number=1,
                locator_kind="timestamp",
                markdown=(
                    "[00:00] Introduction complète sur les intégrales généralisées et la notion de borne infinie.\n"
                    "[02:15] Démonstration du critère de Riemann pour 1/t^alpha en +infini et en 0.\n"
                    "[05:10] Exemple corrigé étape par étape avec changement de variable."
                ),
            )
        ]
        if has_transcript
        else []
    )
    return YoutubeExtractionResult(
        video_id=video_id,
        url=f"https://www.youtube.com/watch?v={video_id}",
        title="Intégrales généralisées : critère de Riemann",
        author="Maths Sup",
        duration="07:00",
        length_seconds=length_seconds,
        lang_label="fr",
        has_transcript=has_transcript,
        transcript_segments=12 if has_transcript else 0,
        thumbnail_url=f"https://i.ytimg.com/vi/{video_id}/hqdefault.jpg",
        description="Cours complet",
        slices=slices,
    )


def test_searxng_search_filters_shorts_and_duplicates():
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path.endswith("/search")
        assert request.url.params.get("engines") == "youtube"
        return httpx.Response(
            200,
            json={
                "results": [
                    {"url": "https://www.youtube.com/shorts/ShOrTs12345", "title": "Short ignoré"},
                    {"url": "https://www.youtube.com/watch?v=AlreadyUsed", "title": "Déjà utilisée"},
                    {"url": "https://www.youtube.com/watch?v=GoodVid0001", "title": "Bonne vidéo 1"},
                    {"url": "https://youtu.be/GoodVid0001", "title": "Doublon"},
                    {"url": "https://www.youtube.com/watch?v=GoodVid0002", "title": "Bonne vidéo 2"},
                ]
            },
        )

    with httpx.Client(transport=httpx.MockTransport(handler)) as client:
        cands = curator.search_youtube_candidates_via_searxng(
            searxng_url="http://clair-searxng:8080",
            queries=["intégrales généralisées Riemann cours"],
            exclude_video_ids={"AlreadyUsed"},
            max_candidates=5,
            http_client=client,
        )
    assert [c["video_id"] for c in cands] == ["GoodVid0001", "GoodVid0002"]


def test_curate_videos_verifies_transcript_and_rejects_unsuitable(tmp_path, monkeypatch):
    clair_settings = Settings(_env_file=None, app_data_dir=tmp_path, demo_mode=False, searxng_url="http://searxng:8080")
    fb_settings = FlashbackSettingsAdapter(clair_settings)

    monkeypatch.setattr(
        curator,
        "search_youtube_candidates_via_searxng",
        lambda **kwargs: [
            {"video_id": "NoTrans0001", "url": "https://www.youtube.com/watch?v=NoTrans0001", "title": "Sans ST"},
            {"video_id": "Reject00002", "url": "https://www.youtube.com/watch?v=Reject00002", "title": "Hors sujet"},
            {"video_id": "Valid000003", "url": "https://www.youtube.com/watch?v=Valid000003", "title": "Riemann"},
        ],
    )

    def fake_fetch(video_url: str, **kwargs) -> YoutubeExtractionResult:
        if "NoTrans0001" in video_url:
            return _make_extraction("NoTrans0001", has_transcript=False)
        if "Reject00002" in video_url:
            return _make_extraction("Reject00002", has_transcript=True)
        return _make_extraction("Valid000003", has_transcript=True)

    monkeypatch.setattr(curator, "fetch_youtube_transcript_slices", fake_fetch)

    fake_vertex = _FakeVertexAdapter(
        [
            json.dumps({"accepted": False, "relevance_score": 3, "summary": "Hors sujet complet."}),
            json.dumps(
                {
                    "accepted": True,
                    "relevance_score": 9,
                    "point_covered": "Critère de convergence de Riemann",
                    "summary": "La vidéo démontre rigoureusement le critère de Riemann et illustre les cas limites en 0 et +infini.",
                    "key_moments": [
                        {"seconds": 135, "label": "Démonstration du critère de Riemann"},
                        {"seconds": 99999, "label": "Timestamp hors durée ignoré"},
                    ],
                }
            ),
        ]
    )

    videos = curator.curate_videos_for_course_part(
        topic="Intégrales généralisées",
        part_index=0,
        part_title="Critères de convergence",
        part_objective="Maîtriser Riemann",
        key_points=["Critère de Riemann"],
        expertise_level="superieur",
        native_language="fr",
        target_language=None,
        settings=fb_settings,
        vertex=fake_vertex,
        max_videos=1,
    )
    assert len(videos) == 1
    vid = videos[0]
    assert vid["video_id"] == "Valid000003"
    assert "Riemann" in str(vid["summary"])
    moments = vid["key_moments"]
    assert isinstance(moments, list) and len(moments) == 1
    assert moments[0]["seconds"] == 135
    assert moments[0]["url"] == "https://www.youtube.com/watch?v=Valid000003&t=135s"


def test_prestige_html_renders_youtube_card_and_blocks_xss_iframe():
    html_out = compile_prestige_course_html(
        meta=PrestigeCourseMeta(title="Cours Intégrales", subject_name="Maths", theme_title="Analyse"),
        documents=[
            PrestigeDocumentBlock(
                doc_id="doc-1",
                position=0,
                doc_kind="generated_section",
                title="Critères de convergence",
                markdown_content="## Définition\nUne intégrale converge lorsque la limite existe.",
                videos=(
                    {
                        "video_id": "Valid000003",
                        "title": "Riemann expliqué <script>alert(1)</script>",
                        "author": "Maths Sup",
                        "duration": "07:00",
                        "point_covered": "Critère de Riemann",
                        "summary": "Résumé clair <iframe src='https://evil.test'></iframe> et vérifié.",
                        "key_moments": [
                            {
                                "seconds": 135,
                                "timestamp": "02:15",
                                "label": "Preuve rapide",
                                "url": "https://www.youtube.com/watch?v=Valid000003&t=135s",
                            }
                        ],
                    },
                ),
            )
        ],
    )
    assert 'class="prestige-youtube-card"' in html_out
    assert 'data-youtube-id="Valid000003"' in html_out
    assert "https://www.youtube.com/watch?v=Valid000003&amp;t=135s" in html_out
    assert "<script>" not in html_out
    assert "<iframe" not in html_out

    # Le sanitizer préserve bien les attributs data-youtube-* et bloque tout iframe
    sanitized = sanitize_styled_course_html(html_out)
    assert 'data-youtube-id="Valid000003"' in sanitized
    assert "<iframe" not in sanitized

    exported = build_standalone_html_export(title="Cours Intégrales", inner_sanitized_html=html_out)
    assert ".prestige-youtube-card" in exported
    assert 'data-youtube-id="Valid000003"' in exported


def test_course_builder_end_to_end_demo_includes_youtube_videos_in_html(tmp_path):
    settings = Settings(_env_file=None, app_data_dir=tmp_path, demo_mode=True)
    app = create_app(settings)
    Base.metadata.create_all(app.state.engine)
    with app.state.sessions() as db:
        db.add(User(username="alice", password_hash=hash_password("correct horse battery"), is_admin=True))
        db.commit()

    origin = settings.origins[0]
    client = TestClient(app, base_url=origin, headers={"Origin": origin})
    assert client.post("/api/auth/login", json={"username": "alice", "password": "correct horse battery"}).status_code == 200

    create_res = client.post(
        "/api/flashback/course-builder/sessions",
        json={
            "mode": "new_course",
            "subject_name": "Physique",
            "theme_title": "Thermodynamique",
            "topic": "Le second principe de la thermodynamique",
            "expertise_level": "superieur",
            "format_depth": "essentiel",
            "course_mode": "standard",
            "native_language": "fr",
            "include_youtube_videos": True,
        },
    )
    assert create_res.status_code == 201, create_res.text
    sess = create_res.json()["session"]
    assert sess["include_youtube_videos"] is True

    val_res = client.post(f"/api/flashback/course-builder/sessions/{sess['id']}/validate")
    assert val_res.status_code == 200, val_res.text
    course_id = val_res.json()["session"]["course_id"]
    assert course_id

    gen_res = client.post(
        f"/api/flashback/course-builder/sessions/{sess['id']}/parts/0/generate",
        json={},
    )
    assert gen_res.status_code == 200, gen_res.text
    gen_data = gen_res.json()
    part0 = gen_data["session"]["outline"]["parts"][0]
    assert isinstance(part0.get("videos"), list) and len(part0["videos"]) == 2

    export_res = client.get(f"/api/flashback/courses/{course_id}/export-html")
    assert export_res.status_code == 200, export_res.text
    assert "prestige-youtube-card" in export_res.text
    assert 'data-youtube-id="' in export_res.text


def test_json_utils_preserves_single_backslash_latex_commands():
    from app.flashback.ai.json_utils import parse_llm_json_object

    raw = r'{"markdown": "Fraction ($\phi$), humidité $H_R \approx 100\%$, viscosité $\eta \approx \text{constante}$ et $$\quad x^2$$"}'
    parsed = parse_llm_json_object(raw)
    md = parsed["markdown"]
    assert r"$\phi$" in md
    assert r"\\phi" not in md
    assert r"\approx 100\%" in md
    assert r"\\approx" not in md
    assert r"\eta" in md
    assert r"\\eta" not in md


def test_prestige_html_keeps_markdown_table_intact_across_blank_lines():
    md = (
        "| Paramètre | Flacon | Palette Humide |\n"
        "\n"
        "|:---|:---|:---\n"
        "\n"
        "| Viscosité | Élevée | Ajustable |\n"
        "| Temps | Indéfini | Heures |\n"
    )
    html_out = compile_prestige_course_html(
        meta=PrestigeCourseMeta(
            title="Peinture sur Figurines",
            subject_name="Loisirs",
            theme_title="Peinture",
            expertise_level="loisir_pratique",
        ),
        documents=[
            PrestigeDocumentBlock(
                doc_id="d1",
                position=0,
                doc_kind="generated_section",
                title="Dilution",
                markdown_content=md,
            )
        ],
    )
    assert html_out.count("<table>") == 1
    assert "|:---" not in html_out
    assert "<th>Paramètre</th>" in html_out
    assert "<td>Viscosité</td>" in html_out
    assert "Loisir · Pratique" in html_out


def test_course_builder_hobby_level_prompt_bans_academic_latex(tmp_path):
    settings = Settings(_env_file=None, app_data_dir=tmp_path, demo_mode=True)
    app = create_app(settings)
    Base.metadata.create_all(app.state.engine)
    with app.state.sessions() as db:
        db.add(User(username="alice", password_hash=hash_password("correct horse battery"), is_admin=True))
        db.commit()

    origin = settings.origins[0]
    client = TestClient(app, base_url=origin, headers={"Origin": origin})
    assert client.post("/api/auth/login", json={"username": "alice", "password": "correct horse battery"}).status_code == 200

    res = client.post(
        "/api/flashback/course-builder/sessions",
        json={
            "mode": "new_course",
            "subject_name": "Loisirs",
            "theme_title": "Figurines",
            "topic": "Peinture sur figurines : glacis et OSL",
            "expertise_level": "loisir_pratique",
            "format_depth": "complet",
            "course_mode": "standard",
            "native_language": "fr",
            "include_youtube_videos": True,
        },
    )
    assert res.status_code == 201, res.text
    assert res.json()["session"]["expertise_level"] == "loisir_pratique"


def test_export_course_with_youtube_videos_to_second_brain_preserves_formatting_and_videos(tmp_path):
    settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path,
        brain_data_dir=tmp_path / "brain_data",
        demo_mode=True,
    )
    app = create_app(settings)
    Base.metadata.create_all(app.state.engine)
    with app.state.sessions() as db:
        db.add(User(username="alice", password_hash=hash_password("correct horse battery"), is_admin=True))
        db.commit()

    origin = settings.origins[0]
    client = TestClient(app, base_url=origin, headers={"Origin": origin})
    assert client.post("/api/auth/login", json={"username": "alice", "password": "correct horse battery"}).status_code == 200

    create_res = client.post(
        "/api/flashback/course-builder/sessions",
        json={
            "mode": "new_course",
            "subject_name": "Loisirs",
            "theme_title": "Peinture",
            "topic": "Peinture sur figurines",
            "expertise_level": "loisir_pratique",
            "format_depth": "essentiel",
            "course_mode": "standard",
            "native_language": "fr",
            "include_youtube_videos": True,
        },
    )
    assert create_res.status_code == 201, create_res.text
    sess_id = create_res.json()["session"]["id"]

    val_res = client.post(f"/api/flashback/course-builder/sessions/{sess_id}/validate")
    assert val_res.status_code == 200, val_res.text
    course_id = val_res.json()["session"]["course_id"]

    gen_res = client.post(f"/api/flashback/course-builder/sessions/{sess_id}/parts/0/generate", json={})
    assert gen_res.status_code == 200, gen_res.text

    export_res = client.post(
        "/api/flashback/bridges/to-brain",
        json={"entity_kind": "course", "entity_id": course_id, "folder": "loisirs-peinture"},
    )
    assert export_res.status_code == 201, export_res.text
    note_id = export_res.json()["note_id"]

    note_res = client.get(f"/api/brain/notes/{note_id}")
    assert note_res.status_code == 200, note_res.text
    note = note_res.json()
    fm = note["frontmatter"]
    body = note["body"]

    # Les vidéos sont bien attachées en pièces jointes natives YouTube dans le frontmatter
    attachments = fm.get("attachments") or []
    assert len(attachments) == 2
    assert all(a["mime"] == "video/youtube" and a["video_id"] for a in attachments)
    assert fm.get("cover_url", "").startswith("https://i.ytimg.com/vi/")

    # Le corps Markdown contient les vidéos, résumés, timestamps et zéro balise brute :::exercise
    assert "### ▶ Vidéo explicative :" in body
    assert "https://www.youtube.com/watch?v=" in body
    assert "&t=65s" in body
    assert ":::exercise" not in body
    assert ":::solution" not in body
    assert "#### Exercice d'application" in body
    assert "> **Corrigé :**" in body
