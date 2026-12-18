"""Recherche web multi-fournisseurs (SearXNG 2 passes, Brave Search API, DuckDuckGo Instant Answers, Images SearXNG).

Module feuille extrait de `providers.py` (B-D1-2).
Invariant façade (`safe-refactor`) : tous les appels `httpx.AsyncClient` passent par
`providers.httpx.AsyncClient` afin de préserver intégralement les `monkeypatch` de tests
(`test_providers.py`, `test_api.py`, `test_deep_search.py`, etc.).
"""

from __future__ import annotations

import html
import logging
import re
from typing import Any
from urllib.parse import urlsplit

import httpx

_logger = logging.getLogger("uvicorn.error")

_IMAGE_JUNK_DOMAINS = (
    "pinterest.", "pin.it", "f95zone.", "scribd.", "studocu.", "coursehero.", "slideshare.",
    "xvideos.", "pornhub.", "xnxx.", "xhamster.", "onlyfans.", "aliexpress.", "temu.",
    "1337x.", "thepiratebay.", "nulled.", "freepik.com/premium", "shutterstock.", "istockphoto.",
)


def _log_search_results(
    provider: str,
    query: str,
    sources: list[dict[str, str]],
    engines: set[str] | None = None,
) -> None:
    sites = sorted({urlsplit(source["url"]).hostname for source in sources if urlsplit(source["url"]).hostname})
    _logger.info(
        "Recherche web: requête=%r fournisseur=%s résultats=%d moteurs=%s sites=%s",
        query[:1000],
        provider,
        len(sources),
        ",".join(sorted(engines or ())) or "-",
        ",".join(sites) or "-",
    )


def detect_specialized_search_engines(query: str) -> list[str]:
    """Détecte les moteurs spécialisés SearXNG pertinents selon le domaine de la requête (Passe 2)."""
    q_low = (query or "").lower()
    engines: list[str] = []

    if any(k in q_low for k in ["quantique", "physique", "théorème", "mathémati", "algorithme", "machine learning", "deep learning", "arxiv", "équation", "astrophysique", "relativité"]):
        engines.extend(["arxiv", "openalex"])

    if any(k in q_low for k in ["médical", "santé", "pathologie", "syndrome", "maladie", "thérapie", "molécule", "clinique", "pharmac", "cellulaire", "cancer", "vaccin", "gène", "génétique"]):
        engines.extend(["pubmed", "europepmc", "openalex"])

    if any(k in q_low for k in ["python", "typescript", "javascript", "rust", "golang", "c++", "css", "html", "react", "api", "framework", "sdk", "linux", "docker", "posix", "azure", "dotnet", "c#"]):
        engines.extend(["mdn", "microsoft learn"])

    if any(k in q_low for k in ["actualité", "news", "direct", "déclaration", "sommet", "reuters", "élection", "conflit", "guerre", "ministre", "gouvernement"]):
        engines.extend(["reuters"])

    seen: set[str] = set()
    return [e for e in engines if not (e in seen or seen.add(e))]


async def _search_searxng(
    settings: Any,
    query: str,
    limit: int = 5,
    engines: list[str] | None = None,
) -> list[dict[str, str]]:
    from . import providers as _p

    try:
        params: dict[str, Any] = {"q": query, "format": "json"}
        if engines:
            params["engines"] = ",".join(engines)
        async with _p.httpx.AsyncClient(timeout=_p._TIMEOUT, follow_redirects=False) as client:
            response = await client.get(
                settings.searxng_url.rstrip("/") + "/search",
                params=params,
                headers={"Accept": "application/json", "X-Forwarded-For": "127.0.0.1"},
            )
        _p._check_response(response, "SearXNG")
        payload = _p._json(response, "SearXNG")
        results = payload.get("results", [])
        sources = _p._web_sources(results, "content", "SearXNG", limit=limit, query=query)
        active_engines = {
            engine
            for result in results
            if isinstance(result, dict)
            for engine in result.get("engines", [])
            if isinstance(engine, str) and re.fullmatch(r"[A-Za-z0-9_.-]{1,64}", engine)
        }
        _log_search_results("SearXNG", query, sources, active_engines)
        return sources
    except _p.ProviderError as exc:
        _logger.warning("Recherche web SearXNG en échec pour %r: %s", query[:1000], exc)
        raise
    except httpx.TimeoutException:
        raise _p.ProviderError("SearXNG met trop de temps à répondre.") from None
    except httpx.HTTPError:
        raise _p.ProviderError("Impossible de joindre SearXNG.") from None


def _clean_search_title(value: Any, fallback: str = "", limit: int = 300) -> str:
    if not isinstance(value, str):
        return fallback
    cleaned = html.unescape(re.sub(r"<[^>]*>", "", value))
    cleaned = re.sub(r"[\ue000-\uf8ff]", "", cleaned)
    cleaned = " ".join(cleaned.split()).strip()
    return cleaned[:limit] if cleaned else fallback


def _web_image_sources(results: Any, limit: int = 6) -> list[dict[str, str]]:
    from . import providers as _p

    if not isinstance(results, list):
        return []
    images: list[dict[str, str]] = []
    seen_img_urls: set[str] = set()
    for result in results:
        if len(images) >= max(1, limit):
            break
        if not isinstance(result, dict):
            continue
        raw_img = result.get("img_src") or ""
        raw_thumb = result.get("thumbnail_src") or result.get("thumbnail") or ""
        raw_page = result.get("url") or ""

        valid_img = raw_img if _p._safe_web_url(raw_img) else ""
        valid_thumb = raw_thumb if _p._safe_web_url(raw_thumb) else ""
        if not valid_img and not valid_thumb:
            continue

        primary_img = valid_img or valid_thumb
        if primary_img.startswith("http://") and valid_thumb.startswith("https://"):
            primary_img = valid_thumb
        fallback_thumb = valid_thumb or valid_img

        norm_img = _p._normalize_source_url(primary_img)
        if norm_img in seen_img_urls:
            continue
        seen_img_urls.add(norm_img)

        page_url = raw_page if _p._safe_web_url(raw_page) else primary_img
        source_domain = (
            _clean_search_title(result.get("source"), fallback="", limit=100)
            or (urlsplit(page_url).hostname or "")
        ).lower()

        all_urls_text = f"{source_domain} {page_url.lower()} {primary_img.lower()}"
        if any(bad in all_urls_text for bad in _IMAGE_JUNK_DOMAINS):
            continue

        resolution = _clean_search_title(result.get("resolution"), fallback="", limit=40)
        if resolution:
            m_res = re.search(r"(\d{2,5})\s*[xX×]\s*(\d{2,5})", resolution)
            if m_res:
                try:
                    w, h = int(m_res.group(1)), int(m_res.group(2))
                    if w > 0 and h > 0:
                        ratio = w / h
                        if ratio < 0.15 or ratio > 4.5:
                            continue
                except (ValueError, ZeroDivisionError):
                    pass

        title = _clean_search_title(result.get("title") or result.get("content"), fallback="Illustration Web", limit=300)
        snippet = _clean_search_title(result.get("content") or title, fallback=title, limit=500)

        entry: dict[str, str] = {
            "title": title,
            "url": page_url,
            "snippet": snippet,
            "img_src": primary_img,
            "thumbnail_src": fallback_thumb,
            "provider": "searxng_images",
            "media_type": "image",
        }
        if source_domain:
            entry["image_source"] = source_domain
        if resolution:
            entry["resolution"] = resolution
        images.append(entry)
    return images


def deduplicate_markdown_images(markdown_text: str) -> str:
    """Conserve uniquement la première occurrence de chaque image (URL identique) dans le texte markdown."""
    seen_urls: set[str] = set()

    def _replace_img(match: re.Match[str]) -> str:
        url = match.group(2).strip()
        norm_url = url.split("?")[0].lower()
        if norm_url in seen_urls:
            return ""
        seen_urls.add(norm_url)
        return match.group(0)

    cleaned = re.sub(r"!\[([^\]]*)\]\((https?://[^)\s]+)\)", _replace_img, markdown_text)
    return re.sub(r"\n{3,}", "\n\n", cleaned)


async def search_web_images(settings: Any, query: str, limit: int = 6) -> list[dict[str, str]]:
    """Interroge la catégorie images de SearXNG (`categories=images`) pour récupérer des illustrations web."""
    from . import providers as _p
    from .offline_mode import assert_online_provider

    assert_online_provider(settings, "la recherche d'images web")
    if getattr(settings, "demo_mode", False):
        return []
    searxng_url = getattr(settings, "searxng_url", "").strip()
    if not searxng_url or not query or not query.strip():
        return []
    clean_q = query.strip()[:500]
    try:
        async with _p.httpx.AsyncClient(timeout=_p._IMAGE_SEARCH_TIMEOUT, follow_redirects=False) as client:
            response = await client.get(
                searxng_url.rstrip("/") + "/search",
                params={"q": clean_q, "categories": "images", "format": "json"},
                headers={"Accept": "application/json", "X-Forwarded-For": "127.0.0.1"},
            )
        _p._check_response(response, "SearXNG Images")
        payload = _p._json(response, "SearXNG Images")
        results = payload.get("results", [])
        images = _web_image_sources(results, limit=limit)
        _logger.info(
            "Recherche images SearXNG: requête=%r images=%d",
            clean_q[:200],
            len(images),
        )
        return images
    except (_p.ProviderError, httpx.HTTPError, ValueError, TypeError) as exc:
        _logger.warning("Recherche images SearXNG ignorée pour %r: %s", clean_q[:200], exc)
        return []


async def _search_brave(settings: Any, query: str, limit: int = 5) -> list[dict[str, str]]:
    from . import providers as _p

    key = _p._key(settings, "brave_api_key", "Brave Search")
    count = min(max(1, limit), 20)
    try:
        async with _p.httpx.AsyncClient(timeout=_p._TIMEOUT, follow_redirects=False) as client:
            response = await client.get(
                "https://api.search.brave.com/res/v1/web/search",
                params={"q": query, "count": count},
                headers={"X-Subscription-Token": key, "Accept": "application/json"},
            )
        _p._check_response(response, "Brave Search")
        payload = _p._json(response, "Brave Search")
        web = payload.get("web") or {}
        results = web.get("results", []) if isinstance(web, dict) else []
        sources = _p._web_sources(results, "description", "Brave Search", limit=limit, query=query)
        _log_search_results("Brave Search API", query, sources)
        return sources
    except _p.ProviderError as exc:
        _logger.error("Recherche web Brave Search API en échec pour %r: %s", query[:1000], exc)
        raise
    except httpx.TimeoutException:
        raise _p.ProviderError("La recherche web met trop de temps à répondre ; réessayez.") from None
    except httpx.HTTPError:
        raise _p.ProviderError("Impossible de joindre Brave Search.") from None


def _plain_search_text(value: Any, limit: int) -> str:
    if not isinstance(value, str):
        return ""
    decoded = html.unescape(value[:20000])
    return " ".join(re.sub(r"<[^>]*>", "", decoded).split())[:limit]


def _duckduckgo_sources(payload: dict[str, Any]) -> list[dict[str, str]]:
    """Extrait les Instant Answers DuckDuckGo sourcés sans prétendre avoir lu les pages."""
    from . import providers as _p

    sources: list[dict[str, str]] = []
    seen: set[tuple[str, str, str, str]] = set()
    heading = _plain_search_text(payload.get("Heading"), 200)

    def add(url: Any, text: Any, title: str) -> None:
        if len(sources) >= _p._DUCKDUCKGO_MAX_RESULTS or not isinstance(url, str):
            return
        url = url.strip()
        snippet = _plain_search_text(text, 3000)
        if not snippet or not _p._safe_web_url(url):
            return
        parsed = urlsplit(url)
        identity = (parsed.scheme.lower(), parsed.netloc.lower(), parsed.path or "/", parsed.query)
        if identity in seen:
            return
        seen.add(identity)
        sources.append({
            "title": title[:500],
            "url": url,
            "snippet": snippet,
            "provider": "duckduckgo_instant_answers",
        })

    add(payload.get("AbstractURL"), payload.get("AbstractText"), f"Résumé : {heading or 'réponse instantanée DuckDuckGo'}")
    add(payload.get("DefinitionURL"), payload.get("Definition"), f"Définition : {heading or 'réponse instantanée DuckDuckGo'}")

    visited = 0

    def walk(items: Any, kind: str, depth: int = 0) -> None:
        nonlocal visited
        if not isinstance(items, list) or depth > _p._DUCKDUCKGO_MAX_DEPTH:
            return
        for item in items:
            if visited >= _p._DUCKDUCKGO_MAX_NODES or len(sources) >= _p._DUCKDUCKGO_MAX_RESULTS:
                return
            visited += 1
            if not isinstance(item, dict):
                continue
            text = _plain_search_text(item.get("Text"), 3000) or _plain_search_text(item.get("Result"), 3000)
            add(item.get("FirstURL"), text, f"{kind} : {text[:200] or heading or 'DuckDuckGo'}")
            walk(item.get("Topics"), "Sujet lié", depth + 1)

    walk(payload.get("Results"), "Résultat instantané")
    walk(payload.get("RelatedTopics"), "Sujet lié")
    return sources


async def _search_duckduckgo(query: str) -> list[dict[str, str]]:
    from . import providers as _p

    # Client et en-têtes séparés : le jeton Brave ne doit jamais atteindre DuckDuckGo.
    try:
        async with _p.httpx.AsyncClient(timeout=_p._DUCKDUCKGO_TIMEOUT, follow_redirects=False) as client:
            response = await client.get(
                "https://api.duckduckgo.com/",
                params={"q": query, "format": "json", "no_html": 1, "no_redirect": 1, "t": "clair"},
                headers={"Accept": "application/json"},
            )
        _p._check_response(response, "DuckDuckGo Instant Answers")
        return _duckduckgo_sources(_p._json(response, "DuckDuckGo Instant Answers"))
    except httpx.TimeoutException:
        raise _p.ProviderError("DuckDuckGo Instant Answers met trop de temps à répondre ; réessayez.") from None
    except httpx.HTTPError:
        raise _p.ProviderError("Impossible de joindre DuckDuckGo Instant Answers.") from None


async def search_web(
    settings: Any,
    query: str,
    limit: int = 5,
    engines: list[str] | None = None,
) -> list[dict[str, str]]:
    """Recherche web à deux passes clAIr DeepSearch :
    1. Passe 1 : Recherche générale ciblée (DuckDuckGo, Google, Qwant, Bing via SearXNG).
    2. Passe 2 : Moteurs spécialisés selon le domaine (arXiv, OpenAlex, PubMed, EuropePMC, MDN, Microsoft Learn, Reuters).
    3. Secours : repli vers Brave Search API ou DuckDuckGo Instant Answers si résultats insuffisants.
    """
    from . import providers as _p
    from .offline_mode import assert_online_provider

    assert_online_provider(settings, "la recherche web externe")
    if getattr(settings, "demo_mode", False):
        raise _p.ProviderError("La recherche web externe est désactivée en mode démonstration.")
    searxng_url = getattr(settings, "searxng_url", "").strip()
    allow_duckduckgo = bool(getattr(settings, "duckduckgo_enabled", False))
    brave_key = getattr(settings, "brave_api_key", None)
    brave_configured = bool(brave_key and brave_key.get_secret_value())
    prior_error: Any = None
    cause = "Brave Search n'est pas configuré."

    target_engines = engines or detect_specialized_search_engines(query)

    if searxng_url:
        try:
            sources = await _search_searxng(settings, query, limit=limit, engines=engines)

            if target_engines and not engines and len(sources) < limit:
                try:
                    spec_sources = await _search_searxng(settings, query, limit=limit, engines=target_engines)
                    if spec_sources:
                        sources = _p.merge_web_sources(sources, spec_sources, limit=limit)
                except (_p.ProviderError, httpx.HTTPError, ValueError) as exc:
                    _logger.debug("Passe spécialisée SearXNG non bloquante: %s", exc)

            if sources or (not brave_configured and not allow_duckduckgo):
                return sources
            if brave_configured:
                _logger.info("Recherche web: aucun résultat SearXNG, repli vers Brave Search API")
            else:
                cause = "SearXNG n'a trouvé aucun résultat exploitable."
        except _p.ProviderError as exc:
            if not brave_configured and not allow_duckduckgo:
                raise
            prior_error = exc
            cause = str(exc)
            if brave_configured:
                _logger.info("Recherche web: repli de SearXNG vers Brave Search API")

    if brave_configured or (not searxng_url and not allow_duckduckgo):
        try:
            sources = await _search_brave(settings, query, limit=limit)
            if sources or not allow_duckduckgo:
                return sources
            cause = "Brave Search n'a trouvé aucun résultat exploitable."
        except _p.ProviderError as exc:
            if not allow_duckduckgo:
                raise
            prior_error = exc
            cause = str(exc)

    try:
        sources = await _search_duckduckgo(query)
    except _p.ProviderError as exc:
        if prior_error is not None:
            raise _p.ProviderError(f"{prior_error} Le relais DuckDuckGo a également échoué : {exc}") from None
        raise
    if not sources and prior_error is not None:
        raise prior_error
    if sources:
        sources[0]["search_notice"] = (
            f"{cause} Relais DuckDuckGo Instant Answers : réponses instantanées et sujets liés uniquement ; "
            "cette API ne fournit pas une recherche web générale ni une lecture des pages citées."
        )
    return sources
