import asyncio
import json
from contextlib import contextmanager
from datetime import datetime, timezone
from unittest.mock import AsyncMock, patch

import httpx
import pytest
from fastapi.testclient import TestClient

from app.auth import hash_password
from app.blog import (
    _enrich_sources_with_content,
    _extract_complete_article,
    generate_blog_edition,
    is_landing_or_index_url,
    looks_like_article_url,
    parse_cards_from_content,
    parse_trends_from_content,
    search_blog_news,
)
from app.blog_themes import (
    build_theme_targeted_queries,
    get_blog_theme_category,
    improve_blog_prompt,
    load_blog_theme_categories,
    prioritize_sources_by_theme,
)
from app.config import Settings
from app.main import create_app
from app.models import Base, Blog, BlogPost, User


@pytest.fixture
def settings(tmp_path):
    return Settings(
        _env_file=None,
        app_data_dir=tmp_path,
        database_url=f"sqlite:///{tmp_path}/test_blogs_app.db",
        demo_mode=True,
        searxng_url="http://clair-searxng:8080",
    )


@contextmanager
def auth_client_for_user(app, settings, username: str, is_admin: bool = False):
    origin = settings.origins[0]
    Base.metadata.create_all(app.state.engine)
    with app.state.sessions() as db:
        admin_user = db.scalar(Base.metadata.tables["users"].select().where(Base.metadata.tables["users"].c.is_admin == True))
        if not admin_user:
            db.add(User(username="admin", password_hash=hash_password("securepassword123"), is_admin=True))
        existing = db.scalar(Base.metadata.tables["users"].select().where(Base.metadata.tables["users"].c.username == username))
        if not existing:
            db.add(User(username=username, password_hash=hash_password("securepassword123"), is_admin=is_admin))
        db.commit()
    with TestClient(app, base_url=origin, headers={"Origin": origin}) as c:
        resp = c.post("/api/auth/login", json={"username": username, "password": "securepassword123"})
        assert resp.status_code == 200
        yield c


def test_parse_cards_from_content_json():
    json_content = json.dumps({
        "title": "Titre",
        "summary": "Chapeau",
        "trends": ["Tendance 1 : Montée des agents", "Tendance 2 : Efficacité énergétique"],
        "cards": [
            {
                "title": "Avancée majeure sur les puces IA",
                "text": "Nouvelle architecture 2nm dévoilée avec 40% de gains énergétiques.",
                "url": "https://example.com/puces",
                "source_name": "TechCrunch",
                "tag": "Hardware",
                "color": "emerald",
            }
        ]
    })
    cards = parse_cards_from_content(json_content)
    assert len(cards) == 1
    assert cards[0]["title"] == "Avancée majeure sur les puces IA"
    assert cards[0]["color"] == "emerald"
    assert cards[0]["source_name"] == "TechCrunch"
    trends = parse_trends_from_content(json_content)
    assert len(trends) == 2
    assert "Montée des agents" in trends[0]


def test_parse_cards_from_content_markdown_fallback():
    markdown = """# Mon Titre

## [Premier fait](https://lemonde.fr/article)
Des chercheurs ont publié de nouveaux résultats.

## [Deuxième fait](https://wired.com/post)
Une entreprise lève 50 millions.
"""
    cards = parse_cards_from_content(markdown)
    assert len(cards) == 2
    assert "Premier fait" in cards[0]["title"]
    assert cards[0]["url"] == "https://lemonde.fr/article"
    assert cards[0]["source_name"] == "lemonde.fr"


def test_generate_blog_edition_demo_mode(settings):
    title, summary, content, sources = asyncio.run(
        generate_blog_edition(settings, "les news IA", blog_title="Les News IA")
    )
    assert "Les News IA" in title
    assert "news IA" in summary
    cards = parse_cards_from_content(content)
    assert len(cards) >= 10
    assert cards[0]["color"] in ["blue", "emerald", "purple", "amber", "rose", "cyan"]
    trends = parse_trends_from_content(content)
    assert len(trends) >= 1
    assert any("news IA" in t.lower() or "accélération" in t.lower() for t in trends)


def test_generate_blog_edition_real_mode(tmp_path):
    real_settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path,
        database_url=f"sqlite:///{tmp_path}/test_real.db",
        demo_mode=False,
        llm_api_key="sk-test-key",
        llm_base_url="https://llm.example/v1",
        default_model="test-model",
        searxng_url="http://clair-searxng:8080",
    )

    llm_payload = {
        "title": "Révolution des agents autonomes : l'actualité IA",
        "summary": "Cette semaine marque un tournant avec des agents capables d'orchestrer des tâches complexes.",
        "cards": [
            {
                "title": "Déploiement massif des agents de recherche",
                "text": "Les entreprises adoptent à grande échelle des systèmes d'automatisation.",
                "url": "https://example.com/ia",
                "source_name": "TechNews",
                "tag": "Modèles",
                "color": "blue"
            }
        ]
    }

    def handler(request: httpx.Request) -> httpx.Response:
        if "chat/completions" in str(request.url):
            payload = {
                "choices": [{"message": {"content": json.dumps(llm_payload), "role": "assistant"}}],
            }
            return httpx.Response(200, json=payload)
        return httpx.Response(404)

    mock_sources = [
        {"title": "TechNews IA", "url": "https://example.com/ia", "snippet": "Annonce majeure d'un modèle..."}
    ]

    real_async_client = httpx.AsyncClient

    with patch("app.blog.search_blog_news", AsyncMock(return_value=mock_sources)), \
         patch("httpx.AsyncClient", lambda *args, **kwargs: real_async_client(transport=httpx.MockTransport(handler))):
        title, summary, content, sources = asyncio.run(
            generate_blog_edition(real_settings, "actualités IA", blog_title="Mon Blog IA")
        )
        assert title == "Révolution des agents autonomes : l'actualité IA"
        assert "Cette semaine marque un tournant" in summary
        cards = parse_cards_from_content(content)
        assert len(cards) == 1
        assert cards[0]["url"] == "https://example.com/ia"
        assert cards[0]["color"] == "blue"
        assert not any("Point clé sur" in c.get("title", "") for c in cards)


def test_blog_api_crud_and_refresh(settings):
    app = create_app(settings)

    with auth_client_for_user(app, settings, "blogger") as client:
        # Initially empty
        list_resp = client.get("/api/blogs")
        assert list_resp.status_code == 200
        assert list_resp.json() == []

        # Create blog
        create_resp = client.post(
            "/api/blogs",
            json={"title": "Actus Intelligence Artificielle", "prompt": "les dernières news IA", "auto_refresh": True},
        )
        assert create_resp.status_code == 201
        blog = create_resp.json()
        blog_id = blog["id"]
        assert blog["title"] == "Actus Intelligence Artificielle"
        assert blog["prompt"] == "les dernières news IA"
        assert blog["auto_refresh"] is True
        assert blog["posts_count"] == 1
        assert len(blog["posts"]) == 1
        first_post = blog["posts"][0]
        assert "Actus Intelligence Artificielle" in first_post["title"] or "news IA" in first_post["title"]
        assert len(first_post["cards"]) >= 10

        # Get single blog
        get_resp = client.get(f"/api/blogs/{blog_id}")
        assert get_resp.status_code == 200
        assert get_resp.json()["id"] == blog_id
        assert len(get_resp.json()["posts"]) == 1
        assert len(get_resp.json()["posts"][0]["cards"]) >= 10

        # Update blog settings
        patch_resp = client.patch(
            f"/api/blogs/{blog_id}",
            json={"title": "Mon Super Blog IA", "auto_refresh": False},
        )
        assert patch_resp.status_code == 200
        assert patch_resp.json()["title"] == "Mon Super Blog IA"
        assert patch_resp.json()["auto_refresh"] is False

        # Refresh blog (generate a second edition)
        refresh_resp = client.post(f"/api/blogs/{blog_id}/refresh")
        assert refresh_resp.status_code == 200
        refreshed = refresh_resp.json()
        assert refreshed["blog"]["posts_count"] == 2
        assert len(refreshed["blog"]["posts"]) == 2
        new_post = refreshed["new_post"]
        assert new_post["id"] == refreshed["blog"]["posts"][0]["id"]
        assert len(new_post["cards"]) >= 10

        # Delete one edition
        delete_post_resp = client.delete(f"/api/blogs/{blog_id}/posts/{first_post['id']}")
        assert delete_post_resp.status_code == 204

        # Verify only 1 edition remains
        after_post_del = client.get(f"/api/blogs/{blog_id}")
        assert after_post_del.status_code == 200
        assert after_post_del.json()["posts_count"] == 1

        # Delete the entire blog
        delete_blog_resp = client.delete(f"/api/blogs/{blog_id}")
        assert delete_blog_resp.status_code == 204

        # Verify blog is gone
        assert client.get(f"/api/blogs/{blog_id}").status_code == 404
        assert client.get("/api/blogs").json() == []


def test_blog_multi_user_isolation(settings):
    app = create_app(settings)

    with auth_client_for_user(app, settings, "usera") as client_a:
        res = client_a.post("/api/blogs", json={"title": "Blog A", "prompt": "Topic A"})
        assert res.status_code == 201
        blog_a_id = res.json()["id"]

    with auth_client_for_user(app, settings, "userb") as client_b:
        # User B cannot see or manipulate User A's blog
        assert client_b.get("/api/blogs").json() == []
        assert client_b.get(f"/api/blogs/{blog_a_id}").status_code == 404
        assert client_b.patch(f"/api/blogs/{blog_a_id}", json={"title": "Hacked"}).status_code == 404
        assert client_b.post(f"/api/blogs/{blog_a_id}/refresh").status_code == 404
        assert client_b.delete(f"/api/blogs/{blog_a_id}").status_code == 404


def test_generate_blog_edition_categories(settings):
    # Test single category: facts
    title, summary, content, sources = asyncio.run(
        generate_blog_edition(settings, "culture générale", blog_title="Curiosités du Monde", categories=["facts"])
    )
    assert "Curiosités du Monde" in title
    cards = parse_cards_from_content(content)
    assert len(cards) >= 10
    assert any(c.get("category") == "facts" for c in cards)

    # Test mixed categories: news, facts, images, tips
    title_mix, summary_mix, content_mix, _ = asyncio.run(
        generate_blog_edition(
            settings,
            "sciences et espace",
            blog_title="Magazine Espace",
            categories=["news", "facts", "images", "tips"],
        )
    )
    assert "Magazine Espace" in title_mix
    cards_mix = parse_cards_from_content(content_mix)
    assert len(cards_mix) >= 10
    categories_present = {c.get("category") for c in cards_mix}
    assert "facts" in categories_present or "images" in categories_present or "news" in categories_present


def test_blog_api_categories_crud(settings):
    app = create_app(settings)

    with auth_client_for_user(app, settings, "cat_blogger") as client:
        # Create blog with specific categories
        create_resp = client.post(
            "/api/blogs",
            json={
                "title": "Culture G & Faits Insolites",
                "prompt": "faits insolites et culture générale",
                "categories": ["facts", "images", "tips"],
            },
        )
        assert create_resp.status_code == 201
        blog = create_resp.json()
        assert blog["categories"] == ["facts", "images", "tips"]
        first_post = blog["posts"][0]
        assert len(first_post["cards"]) >= 10

        # Patch categories
        patch_resp = client.patch(
            f"/api/blogs/{blog['id']}",
            json={"categories": ["facts", "quotes", "concepts"]},
        )
        assert patch_resp.status_code == 200
        assert patch_resp.json()["categories"] == ["facts", "quotes", "concepts"]

        # Refresh with updated categories
        refresh_resp = client.post(f"/api/blogs/{blog['id']}/refresh")
        assert refresh_resp.status_code == 200
        refreshed = refresh_resp.json()
        assert refreshed["blog"]["categories"] == ["facts", "quotes", "concepts"]
        assert len(refreshed["new_post"]["cards"]) >= 10


def test_generate_blog_edition_videos_category(settings):
    title, summary, content, sources = asyncio.run(
        generate_blog_edition(
            settings,
            "documentaires et conférences espace",
            blog_title="Vidéos Documentaires Espace",
            categories=["videos", "news"],
        )
    )
    assert "Vidéos Documentaires Espace" in title
    cards = parse_cards_from_content(content)
    assert len(cards) >= 10
    video_cards = [c for c in cards if c.get("category") == "videos" or c.get("video_embed_url")]
    assert len(video_cards) >= 1
    sample = video_cards[0]
    assert sample.get("video_url")
    assert sample.get("video_embed_url")
    assert sample.get("image_url")


def test_search_blog_videos_endpoint(settings):
    app = create_app(settings)

    mock_videos = [
        {
            "title": "Documentaire sur l'Univers",
            "url": "https://www.youtube.com/watch?v=mock123",
            "video_url": "https://www.youtube.com/watch?v=mock123",
            "video_embed_url": "https://www.youtube-nocookie.com/embed/mock123",
            "thumbnail_url": "https://i.ytimg.com/vi/mock123/hqdefault.jpg",
            "image_url": "https://i.ytimg.com/vi/mock123/hqdefault.jpg",
            "content": "Super documentaire sur les nébuleuses.",
            "source": "Astronomie France",
        }
    ]

    with patch("app.routers.blogs.search_web_videos", new=AsyncMock(return_value=mock_videos)):
        with auth_client_for_user(app, settings, "videouser") as client:
            resp = client.get("/api/blogs/search-videos?q=astronomie")
            assert resp.status_code == 200
            data = resp.json()
            assert len(data) == 1
            assert data[0]["title"] == "Documentaire sur l'Univers"
            assert "mock123" in data[0]["video_embed_url"]


def test_search_blog_images_endpoint(settings):
    app = create_app(settings)

    mock_images = [
        {
            "title": "Nébuleuse d'Orion",
            "img_src": "https://example.com/orion.jpg",
            "thumbnail_src": "https://example.com/orion_thumb.jpg",
            "url": "https://example.com/page",
            "image_source": "NASA",
        }
    ]

    with patch("app.routers.blogs.providers.search_web_images", new=AsyncMock(return_value=mock_images)):
        with auth_client_for_user(app, settings, "imguser") as client:
            resp = client.get("/api/blogs/search-images?q=orion")
            assert resp.status_code == 200
            data = resp.json()
            assert len(data) == 1
            assert data[0]["title"] == "Nébuleuse d'Orion"
            assert data[0]["img_src"] == "https://example.com/orion.jpg"


def test_landing_vs_article_url_detection():
    landing_urls = [
        "https://www.lesechos.fr/finance-marches",
        "https://www.investing.com/news/economy",
        "https://www.lemonde.fr/economie/",
        "https://example.com/tag/ia",
        "https://www.boursier.com/actualites/news-du-jour",
    ]
    for url in landing_urls:
        assert is_landing_or_index_url(url) is True, f"Expected landing URL: {url}"
        assert looks_like_article_url(url) is False, f"Expected non-article URL: {url}"

    article_urls = [
        "https://www.lesechos.fr/finance-marches/banques-assurances/la-fed-maintient-ses-taux-directeurs-en-novembre-2026-2134567",
        "https://www.boursier.com/actualites/economie/la-fed-maintient-ses-taux-directeurs-en-novembre-945678.html",
        "https://www.lemonde.fr/economie/article/2026/11/13/inflation-ralentit-en-zone-euro_6234567_3234.html",
    ]
    for article_url in article_urls:
        assert is_landing_or_index_url(article_url) is False, f"Expected article URL: {article_url}"
        assert looks_like_article_url(article_url) is True, f"Expected article markers: {article_url}"


def test_extract_complete_article_rejects_landing_page_and_accepts_full_article():
    landing_html = """
    <html>
      <head><title>Économie &amp; Marchés - Actualités</title></head>
      <body>
        <main>
          <p>L'analyse approfondie du marché du travail américain et des décisions de la Réserve fédérale dicte le rythme des marchés mondiaux.</p>
          <section>
            <h2><a href="/economie/la-fed-maintient-ses-taux-a-425-en-novembre-2026">La Fed maintient ses taux à 4,25 % en novembre 2026</a></h2>
            <h2><a href="/economie/inflation-zone-euro-recule-a-19-pourcent-octobre">L'inflation recule à 1,9 % en zone euro</a></h2>
            <p><a href="/economie/article-1">Lire la suite de l'article complet sur les taux américains et les marchés</a></p>
          </section>
        </main>
      </body>
    </html>
    """
    assert _extract_complete_article(landing_html) is None

    feed_html = """
    <html>
      <head><title>News du jour - Boursier.com</title></head>
      <body>
        <main>
          <h2><a href="/actualites/economie/article-un-taux-directeurs-945601.html">La BCE maintient ses taux directeurs en novembre</a></h2>
          <p>La Banque centrale europeenne a decide de laisser ses principaux taux inchanges lors de sa reunion mensuelle a Francfort.</p>
          <h2><a href="/actualites/societes/article-deux-resultats-trimestriels-945602.html">TotalEnergies publie ses resultats du troisieme trimestre</a></h2>
          <p>Le groupe energetique affiche un benefice ajuste en leger repli sur fond de baisse des marges de raffinage en Europe.</p>
          <h2><a href="/actualites/marches/article-trois-cac40-cloture-945603.html">Le CAC 40 cloture en hausse de 0,6 %</a></h2>
          <p>La Bourse de Paris a termine la seance dans le vert, soutenue par les valeurs technologiques et le secteur du luxe.</p>
          <h2><a href="/actualites/economie/article-quatre-inflation-usa-945604.html">L'inflation americaine conforme aux attentes</a></h2>
          <p>L'indice des prix a la consommation a progresse de 2,6 % sur un an aux Etats-Unis selon le departement du Travail.</p>
          <h2><a href="/actualites/societes/article-cinq-airbus-commandes-945605.html">Airbus enregistre une commande de 40 appareils</a></h2>
          <p>L'avionneur europeen renforce son carnet de commandes moyen-courrier avec un contrat signe au salon aeronautique.</p>
          <h2><a href="/actualites/marches/article-six-or-record-945606.html">L'once d'or se stabilise sous son record</a></h2>
          <p>Les investisseurs arbitrent entre les rendements obligataires americains et les valeurs refuges avant la fin de semaine.</p>
        </main>
      </body>
    </html>
    """
    assert _extract_complete_article(feed_html) is None

    article_html = """
    <html>
      <head>
        <title>La Fed maintient ses taux directeurs à 4,25 %</title>
        <meta property="og:type" content="article" />
      </head>
      <body>
        <nav><p>Menu principal du journal et liens vers toutes les rubriques économiques.</p></nav>
        <article>
          <h1>La Fed maintient ses taux directeurs entre 4,00 % et 4,25 %</h1>
          <p>Réunie mercredi à Washington, la Réserve fédérale américaine a décidé à 11 voix contre 1 de laisser son taux directeur inchangé dans la fourchette de 4,00 % à 4,25 %, invoquant une inflation sous-jacente encore supérieure à sa cible de 2 %.</p>
          <p>Selon le Bureau of Labor Statistics, les créations d'emplois non agricoles ont atteint 185 000 postes en octobre, tandis que le taux de chômage s'est stabilisé à 4,1 %, réduisant l'urgence d'un nouvel assouplissement monétaire immédiat.</p>
          <p>Jerome Powell a précisé lors de sa conférence de presse que le comité examinerait les données d'inflation PCE de décembre avant d'envisager une baisse de 25 points de base au premier trimestre 2027.</p>
        </article>
      </body>
    </html>
    """
    extracted = _extract_complete_article(article_html)
    assert extracted is not None
    title, body = extracted
    assert "Fed maintient ses taux" in title
    assert "185 000 postes" in body
    assert "Menu principal" not in body


def test_enrich_sources_follows_article_links_from_landing_page():
    landing_url = "https://news.example.com/finance-marches"
    article_url = "https://news.example.com/2026/11/la-fed-maintient-ses-taux-directeurs-en-novembre-2026-2134567"

    landing_html = f"""
    <html>
      <head><title>Finance &amp; Marchés</title></head>
      <body>
        <main>
          <p>Retrouvez toute l'actualité des marchés financiers et des banques centrales en temps réel.</p>
          <h2><a href="{article_url}">La Fed maintient ses taux directeurs en novembre 2026</a></h2>
        </main>
      </body>
    </html>
    """

    article_html = """
    <html>
      <head>
        <title>La Fed maintient ses taux directeurs à 4,25 %</title>
        <meta property="og:type" content="article" />
      </head>
      <body>
        <article>
          <p>La Réserve fédérale a maintenu son principal taux directeur entre 4,00 % et 4,25 % le 12 novembre 2026, confirmant une pause prudente face à la vigueur de la consommation des ménages américains.</p>
          <p>Les rendements des bons du Trésor à 10 ans ont progressé de 6 points de base à 4,38 % après la publication du communiqué, tandis que l'indice S&amp;P 500 clôturait en hausse de 0,45 % à New York.</p>
          <p>Les contrats à terme FedWatch n'accordent désormais plus que 38 % de probabilité à une baisse de taux dès janvier, contre 62 % une semaine plus tôt.</p>
        </article>
      </body>
    </html>
    """

    def handler(request: httpx.Request) -> httpx.Response:
        if str(request.url) == landing_url:
            return httpx.Response(200, text=landing_html, headers={"content-type": "text/html; charset=utf-8"})
        if str(request.url) == article_url:
            return httpx.Response(200, text=article_html, headers={"content-type": "text/html; charset=utf-8"})
        return httpx.Response(404)

    real_async_client = httpx.AsyncClient
    initial_sources = [
        {"title": "Finance & Marchés", "url": landing_url, "snippet": "L'analyse approfondie des marchés mondiaux."}
    ]

    with patch("httpx.AsyncClient", lambda *args, **kwargs: real_async_client(transport=httpx.MockTransport(handler))):
        enriched = asyncio.run(_enrich_sources_with_content(initial_sources))

    assert len(enriched) == 1
    assert enriched[0]["url"] == article_url
    assert enriched[0].get("is_complete_article") == "true"
    assert "4,38 %" in enriched[0]["content"]


def test_enrich_sources_blocks_ssrf_redirect_to_private_host():
    requested: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requested.append(str(request.url))
        if str(request.url) == "https://news.example.com/2026/11/redirect-trap-9999":
            return httpx.Response(
                302,
                headers={"location": "http://169.254.169.254/latest/meta-data/"},
                request=request,
            )
        return httpx.Response(200, text="<html><body>PRIVATE METADATA</body></html>", headers={"content-type": "text/html"})

    real_async_client = httpx.AsyncClient
    initial_sources = [
        {"title": "Piège redirection", "url": "https://news.example.com/2026/11/redirect-trap-9999", "snippet": "Test"}
    ]
    with patch("httpx.AsyncClient", lambda *args, **kwargs: real_async_client(transport=httpx.MockTransport(handler))):
        enriched = asyncio.run(_enrich_sources_with_content(initial_sources))

    assert requested == ["https://news.example.com/2026/11/redirect-trap-9999"]
    assert all("PRIVATE METADATA" not in s.get("content", "") for s in enriched)


def test_blog_theme_sources_catalog_exhaustiveness():
    categories = load_blog_theme_categories()
    assert len(categories) >= 20
    ids = {c["id"] for c in categories}
    for expected_id in (
        "general",
        "cinema_series",
        "gaming",
        "finance_markets",
        "economy_business",
        "crypto_web3",
        "ai_data",
        "tech_hardware",
        "dev_cyber_cloud",
        "science_space",
        "health_medicine",
        "geopolitics_news",
        "anime_manga_comics",
        "music_audio",
        "books_culture_arts",
        "sports",
        "auto_mobility",
        "food_gastronomy",
        "travel_outdoor",
        "environment_energy",
    ):
        assert expected_id in ids, f"Missing expected theme category {expected_id}"

    cinema = get_blog_theme_category("cinema_series")
    cinema_domains = {s["domain"] for s in cinema["sources"]}
    assert {"allocine.fr", "imdb.com", "ecranlarge.com", "premiere.fr"}.issubset(cinema_domains)
    assert {s["kind"] for s in cinema["sources"]} == {"primary", "journal", "blog"}

    gaming = get_blog_theme_category("gaming")
    gaming_domains = {s["domain"] for s in gaming["sources"]}
    assert {"jeuxvideo.com", "ign.com", "gamekult.com", "gameblog.fr"}.issubset(gaming_domains)

    finance = get_blog_theme_category("finance_markets")
    finance_domains = {s["domain"] for s in finance["sources"]}
    assert {"lesechos.fr", "boursorama.com", "zonebourse.com", "investing.com"}.issubset(finance_domains)


def test_theme_targeted_queries_and_source_prioritization():
    queries = build_theme_targeted_queries("critiques films science-fiction", "cinema_series")
    assert len(queries) >= 2
    assert any("site:allocine.fr" in q or "site:ecranlarge.com" in q for q in queries)

    raw_sources = [
        {"title": "Blog générique", "url": "https://random-blog.example.com/2026/11/film-sf-critique-longue-12345"},
        {"title": "Critique Écran Large", "url": "https://www.ecranlarge.com/films/critique/2026/11/dune-messiah-critique-12345"},
        {"title": "Fiche AlloCiné", "url": "https://www.allocine.fr/article/fichearticle_gen_carticle=1000012345.html"},
    ]
    prioritized = prioritize_sources_by_theme(raw_sources, "cinema_series")
    assert prioritized[0]["url"].startswith("https://www.ecranlarge.com")
    assert prioritized[0]["theme_source_name"] == "Écran Large"
    assert prioritized[1]["theme_source_name"] == "AlloCiné"


def test_blog_theme_categories_and_improve_prompt_api(settings):
    app = create_app(settings)

    with auth_client_for_user(app, settings, "theme_user") as client:
        cats_resp = client.get("/api/blogs/theme-categories")
        assert cats_resp.status_code == 200
        cats_data = cats_resp.json()
        assert isinstance(cats_data, list)
        assert len(cats_data) >= 20
        assert any(c["id"] == "cinema_series" for c in cats_data)
        assert any(c["id"] == "gaming" for c in cats_data)

        # Improve prompt in demo mode
        imp_resp = client.post(
            "/api/blogs/improve-prompt",
            json={
                "prompt": "les meilleurs RPG de l'année",
                "topic_category": "gaming",
                "categories": ["news", "tips"],
            },
        )
        assert imp_resp.status_code == 200
        imp_json = imp_resp.json()
        assert imp_json["topic_category"] == "gaming"
        assert "les meilleurs RPG de l'année" in imp_json["prompt"]
        assert "JeuxVideo.com" in imp_json["prompt"] or "IGN" in imp_json["prompt"]

        # Create a blog with topic_category="cinema_series"
        create_resp = client.post(
            "/api/blogs",
            json={
                "title": "Ciné & Séries Hebdo",
                "prompt": "les sorties cinéma et séries sci-fi",
                "topic_category": "cinema_series",
                "categories": ["news", "facts"],
            },
        )
        assert create_resp.status_code == 201
        created = create_resp.json()
        assert created["topic_category"] == "cinema_series"
        first_post_cards = created["posts"][0]["cards"]
        assert len(first_post_cards) >= 10
        assert any(
            c.get("source_name") in {"AlloCiné", "IMDb", "Écran Large", "SensCritique", "Première", "Variety"}
            for c in first_post_cards
        )

        # Update topic_category via PATCH
        patch_resp = client.patch(
            f"/api/blogs/{created['id']}",
            json={"topic_category": "gaming", "prompt": "les sorties RPG et tests Switch 2"},
        )
        assert patch_resp.status_code == 200
        assert patch_resp.json()["topic_category"] == "gaming"
        assert patch_resp.json()["prompt"] == "les sorties RPG et tests Switch 2"


def test_blog_design_config_crud_and_validation(settings):
    app = create_app(settings)

    with auth_client_for_user(app, settings, "design_user") as client:
        # Create blog with custom editorial design_config
        create_resp = client.post(
            "/api/blogs",
            json={
                "title": "Revue Éditoriale",
                "prompt": "architecture contemporaine et design industriel",
                "theme": "sunset",
                "categories": ["news", "images"],
                "design_config": {
                    "preset": "atelier_obsidienne",
                    "surface": "obsidian",
                    "accent": "custom",
                    "custom_accent": "#C9A24B",
                    "typography": "press",
                    "layout": "magazine",
                    "header_style": "hero",
                    "card_style": "hairline",
                    "card_tint": "monochrome",
                    "radius": "sharp",
                    "density": "airy",
                    "font_scale": "lg",
                    "reading_width": "wide",
                    "cover_image_url": "https://images.example.com/architecture.jpg",
                    "tagline": "Chroniques d'architecture et d'objets durables",
                    "author_name": "Rédaction monClair",
                    "kicker": "Édition Spéciale",
                    "show_trends": True,
                    "show_sources": False,
                },
            },
        )
        assert create_resp.status_code == 201
        created = create_resp.json()
        cfg = created["design_config"]
        assert cfg["preset"] == "atelier_obsidienne"
        assert cfg["surface"] == "obsidian"
        assert cfg["custom_accent"] == "#c9a24b"
        assert cfg["layout"] == "magazine"
        assert cfg["header_style"] == "hero"
        assert cfg["tagline"] == "Chroniques d'architecture et d'objets durables"
        assert cfg["show_sources"] is False

        # Reject unsafe cover_image_url (XSS guard)
        bad_url_resp = client.patch(
            f"/api/blogs/{created['id']}",
            json={
                "design_config": {
                    "cover_image_url": "javascript:alert(1)",
                }
            },
        )
        assert bad_url_resp.status_code == 422

        # Reject invalid hex color
        bad_color_resp = client.patch(
            f"/api/blogs/{created['id']}",
            json={
                "design_config": {
                    "accent": "custom",
                    "custom_accent": "red; background:url(x)",
                }
            },
        )
        assert bad_color_resp.status_code == 422

        # Update design_config via PATCH and verify persistence on GET
        patch_resp = client.patch(
            f"/api/blogs/{created['id']}",
            json={
                "design_config": {
                    "preset": "carnet_litteraire",
                    "surface": "sepia",
                    "accent": "burgundy",
                    "typography": "literary",
                    "layout": "newsletter",
                    "header_style": "minimal",
                    "reading_width": "narrow",
                    "show_sources": True,
                }
            },
        )
        assert patch_resp.status_code == 200
        fetched = client.get(f"/api/blogs/{created['id']}").json()
        assert fetched["design_config"]["preset"] == "carnet_litteraire"
        assert fetched["design_config"]["surface"] == "sepia"
        assert fetched["design_config"]["layout"] == "newsletter"
        assert fetched["design_config"]["reading_width"] == "narrow"
        assert fetched["design_config"]["show_sources"] is True


def test_blog_dedup_sources_and_cards_prevents_same_content_or_theme():
    from app.blog import ensure_minimum_cards
    from app.blog_dedup import canonicalize_url, deduplicate_blog_cards, deduplicate_blog_sources

    # 1. Canonical URL normalization (tracking params, www/m, YouTube variants)
    assert canonicalize_url("https://www.lemonde.fr/tech/article-1/?utm_source=x&fbclid=123") == (
        "https://lemonde.fr/tech/article-1"
    )
    assert canonicalize_url("https://youtu.be/dQw4w9WgXcQ?si=abc") == "yt:dQw4w9WgXcQ"
    assert canonicalize_url("https://www.youtube.com/watch?v=dQw4w9WgXcQ&feature=share") == "yt:dQw4w9WgXcQ"

    # 2. Deduplicating SearXNG sources covering the same event/theme while keeping distinct sub-topics
    topic_prompt = "Actualités Google Gemini 4 et IA"
    raw_sources = [
        {
            "title": "Google lance Gemini 4 Neon : prix divisé par trois et latence record",
            "url": "https://site-a.example/gemini-4-neon?utm_source=rss",
            "snippet": "Google dévoile Gemini 4 Neon à 3 dollars par million de tokens avec une latence record.",
        },
        {
            "title": "Gemini 4 Neon lancé par Google : prix et latence record en ingénierie",
            "url": "https://site-b.example/article/gemini-4-neon-lancement",
            "snippet": "Le nouveau modèle Gemini 4 Neon de Google affiche un tarif de 3 dollars par million de tokens et une latence record.",
            "content": "Article complet très détaillé sur Gemini 4 Neon, son tarif de 3 dollars par million de tokens et ses benchmarks de latence record en ingénierie logicielle.",
            "is_complete_article": "true",
        },
        {
            "title": "Gemini 4 Live révolutionne la voix temps réel multimodale sur mobile",
            "url": "https://site-c.example/gemini-4-live-voix",
            "snippet": "Gemini 4 Live introduit une conversation vocale bidirectionnelle fluide avec caméra en direct.",
            "is_complete_article": "true",
        },
        {
            "title": "Sécurité des chaînes de raisonnement : audit des modèles ouverts",
            "url": "https://site-d.example/securite-raisonnement",
            "snippet": "Des chercheurs publient une étude sur la surveillabilité des chaînes de pensée et les moniteurs de sécurité.",
            "is_complete_article": "true",
        },
    ]

    deduped_sources = deduplicate_blog_sources(raw_sources, topic_prompt=topic_prompt)
    # The two Neon articles must collapse into 1 (keeping the richer complete article from site-b),
    # while Live and Sécurité remain distinct.
    assert len(deduped_sources) == 3
    urls = [s["url"] for s in deduped_sources]
    assert "https://site-b.example/article/gemini-4-neon-lancement" in urls
    assert "https://site-a.example/gemini-4-neon?utm_source=rss" not in urls
    assert "https://site-c.example/gemini-4-live-voix" in urls
    assert "https://site-d.example/securite-raisonnement" in urls

    # 3. Deduplicating LLM cards + ensure_minimum_cards skipping already-covered themes
    cards = [
        {
            "title": "RTX 5090 : Nvidia confirme 32 Go de VRAM GDDR7 et un TDP de 575 W",
            "text": "Nvidia officialise sa carte graphique RTX 5090 équipée de 32 Go de mémoire GDDR7 pour un TDP de 575 W.",
            "url": "https://hardware-a.example/rtx-5090",
            "category": "news",
            "color": "blue",
        },
        {
            "title": "Nvidia RTX 5090 : 32 Go GDDR7 et TDP de 575 W confirmés",
            "text": "La RTX 5090 de Nvidia embarque bien 32 Go de VRAM GDDR7 avec une enveloppe thermique de 575 W.",
            "url": "https://hardware-b.example/rtx-5090-specs",
            "category": "news",
            "color": "emerald",
        },
    ]
    deduped_cards = deduplicate_blog_cards(cards, topic_prompt="Cartes graphiques PC")
    assert len(deduped_cards) == 1

    padded = ensure_minimum_cards(
        deduped_cards,
        sources=[
            {
                "title": "RTX 5090 officialisée : 32 Go de VRAM GDDR7 et TDP 575 W",
                "url": "https://hardware-c.example/rtx-5090-gdrr7",
                "content": "Nvidia confirme 32 Go de VRAM GDDR7 et un TDP de 575 W sur la RTX 5090.",
                "is_complete_article": "true",
            },
            {
                "title": "AMD FSR 4 déploie la reconstruction neuronale sur Radeon RX 9070",
                "url": "https://hardware-d.example/amd-fsr-4",
                "content": "AMD introduit FSR 4 basé sur l'apprentissage automatique pour améliorer la netteté en 4K sur Radeon RX 9070.",
                "is_complete_article": "true",
            },
        ],
        topic="Cartes graphiques PC",
        categories=["news"],
        min_count=2,
    )
    padded_urls = [c["url"] for c in padded]
    assert "https://hardware-c.example/rtx-5090-gdrr7" not in padded_urls
    assert "https://hardware-d.example/amd-fsr-4" in padded_urls


def test_long_improved_prompt_condenses_queries_and_never_fabricates_duplicate_cards(tmp_path):
    from app.blog_themes import condense_blog_search_query

    long_improved_prompt = (
        "Recherche les dernières recommandations stratégiques des gérants de portefeuille et analystes financiers "
        "concernant les meilleurs placements boursiers et opportunités d'investissement actuels, en analysant "
        "l'allocation d'actifs, les secteurs porteurs et les anticipations de marché. Adopte un angle journalistique "
        "axé sur les faits et l'actualité des marchés actions, en ciblant des termes techniques comme l'allocation "
        "d'actifs, la diversification et les perspectives sectorielles. Appuie ta veille sur les analyses de "
        "Boursorama, Zonebourse, Les Échos Finance, Morningstar et Bloomberg."
    )

    condensed = condense_blog_search_query(long_improved_prompt)
    assert condensed
    assert len(condensed) <= 75
    assert "adopte" not in condensed.lower()
    assert "appuie" not in condensed.lower()
    assert "d'investis" not in condensed.lower() or "d'investissement" in condensed.lower()

    targeted = build_theme_targeted_queries(long_improved_prompt, "finance_markets")
    assert len(targeted) >= 2
    for q in targeted:
        prefix = q.split(" (site:", 1)[0]
        assert len(prefix) <= 75
        assert "adopte" not in prefix.lower()

    real_settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path,
        database_url=f"sqlite:///{tmp_path}/test_real_no_dup.db",
        demo_mode=False,
        llm_api_key="sk-test-key",
        llm_base_url="https://llm.example/v1",
        default_model="test-model",
        searxng_url="http://clair-searxng:8080",
    )

    llm_payload = {
        "title": "Stratégies d'investissement · Actualités & Veille",
        "summary": "Revue factuelle des recommandations récentes des analystes actions.",
        "cards": [
            {
                "title": "Optimisation du PEA et critères de sélection des valeurs européennes",
                "text": "Analyse des valeurs européennes éligibles au PEA avec rendement du dividende supérieur à 4 %.",
                "url": "https://bourseur.fr/guides/meilleures-actions-pea-2026",
                "source_name": "Bourseur",
                "tag": "Actualité",
                "color": "blue",
                "category": "news",
            },
            {
                "title": "Saint-Gobain, Kering et Hermès : révisions d'objectifs de cours",
                "text": "Plusieurs bureaux d'analyse ajustent leurs objectifs sur les valeurs industrielles et du luxe.",
                "url": "https://investir.lesechos.fr/conseils-boursiers/recommandations-des-analystes/saint-gobain-kering-2265639",
                "source_name": "Investir (Les Échos)",
                "tag": "Actualité",
                "color": "emerald",
                "category": "news",
            },
        ],
    }

    def handler(request: httpx.Request) -> httpx.Response:
        if "chat/completions" in str(request.url):
            return httpx.Response(
                200,
                json={"choices": [{"message": {"content": json.dumps(llm_payload), "role": "assistant"}}]},
            )
        return httpx.Response(404)

    mock_sources = [
        {
            "title": "Meilleures actions PEA 2026",
            "url": "https://bourseur.fr/guides/meilleures-actions-pea-2026",
            "snippet": "Guide des valeurs européennes pour le PEA.",
        },
        {
            "title": "Recommandations analystes Saint-Gobain Kering",
            "url": "https://investir.lesechos.fr/conseils-boursiers/recommandations-des-analystes/saint-gobain-kering-2265639",
            "snippet": "Révisions d'objectifs de cours sur le CAC 40.",
        },
    ]

    real_async_client = httpx.AsyncClient
    with patch("app.blog.search_blog_news", AsyncMock(return_value=mock_sources)), \
         patch("httpx.AsyncClient", lambda *args, **kwargs: real_async_client(transport=httpx.MockTransport(handler))):
        _, _, content, _ = asyncio.run(
            generate_blog_edition(
                real_settings,
                long_improved_prompt,
                blog_title="Stratégies d'investissement",
                categories=["news"],
                topic_category="finance_markets",
            )
        )

    cards = parse_cards_from_content(content)
    assert len(cards) == 2
    assert all("Point clé sur" not in c.get("title", "") for c in cards)
    assert all(c.get("url") not in {"https://zonebourse.com", "https://boursier.com", "https://bloomberg.com"} for c in cards)


def test_real_mode_rejects_homepage_and_rubric_cards_and_requests_detailed_few_source_edition(tmp_path):
    real_settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path,
        database_url=f"sqlite:///{tmp_path}/test_no_homepages.db",
        demo_mode=False,
        llm_api_key="sk-test-key",
        llm_base_url="https://llm.example/v1",
        default_model="test-model",
        searxng_url="http://clair-searxng:8080",
    )

    captured_prompts: list[str] = []
    llm_payload = {
        "title": "Marchés actions · Actualités & Veille",
        "summary": "Synthèse détaillée basée sur les articles disponibles.",
        "cards": [
            {
                "title": "Saint-Gobain, Kering et Hermès : révisions d'objectifs de cours",
                "text": "Analyse approfondie des révisions d'objectifs de cours publiées cette semaine par plusieurs bureaux d'études.",
                "url": "https://investir.lesechos.fr/conseils-boursiers/recommandations-des-analystes/saint-gobain-kering-2265639",
                "source_name": "Investir (Les Échos)",
                "tag": "Actualité",
                "color": "blue",
                "category": "news",
            },
            {
                "title": "Financial Times : Panorama général des marchés mondiaux",
                "text": "Présentation générique de la page d'accueil du Financial Times.",
                "url": "https://www.ft.com/",
                "source_name": "Financial Times",
                "tag": "Actualité",
                "color": "emerald",
                "category": "news",
            },
            {
                "title": "Investing.com : Cotations et actualités boursières",
                "text": "Page d'accueil générique d'Investing.com.",
                "url": "https://investing.com",
                "source_name": "Investing.com",
                "tag": "Actualité",
                "color": "purple",
                "category": "news",
            },
            {
                "title": "Les Échos Finance & Marchés",
                "text": "Rubrique générale finance et marchés.",
                "url": "https://www.lesechos.fr/finance-marches",
                "source_name": "Les Échos",
                "tag": "Actualité",
                "color": "amber",
                "category": "news",
            },
        ],
    }

    def handler(request: httpx.Request) -> httpx.Response:
        if "chat/completions" in str(request.url):
            body = json.loads(request.content.decode("utf-8"))
            captured_prompts.append(body["messages"][0]["content"])
            return httpx.Response(
                200,
                json={"choices": [{"message": {"content": json.dumps(llm_payload), "role": "assistant"}}]},
            )
        return httpx.Response(404)

    mock_sources = [
        {
            "title": "Saint-Gobain, Kering et Hermès : recommandations des analystes",
            "url": "https://investir.lesechos.fr/conseils-boursiers/recommandations-des-analystes/saint-gobain-kering-2265639",
            "snippet": "Révisions d'objectifs de cours sur le CAC 40.",
        },
    ]

    real_async_client = httpx.AsyncClient
    with patch("app.blog.search_blog_news", AsyncMock(return_value=mock_sources)), \
         patch("httpx.AsyncClient", lambda *args, **kwargs: real_async_client(transport=httpx.MockTransport(handler))):
        _, _, content, _ = asyncio.run(
            generate_blog_edition(
                real_settings,
                "recommandations analystes actions",
                blog_title="Marchés actions",
                categories=["news"],
                topic_category="finance_markets",
            )
        )

    cards = parse_cards_from_content(content)
    assert len(cards) == 1
    assert cards[0]["url"] == "https://investir.lesechos.fr/conseils-boursiers/recommandations-des-analystes/saint-gobain-kering-2265639"
    assert captured_prompts
    assert "5 à 8 phrases" in captured_prompts[0]
    assert "INTERDICTION DES PAGES D'ACCUEIL" in captured_prompts[0]







