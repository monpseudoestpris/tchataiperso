"""Illustration gratuite des mots et leçons via SearXNG Images + cache concept partagé (ADR-0014, T8).

Requêtes contextualisées par thème (ou `image_query` visuelle générée par le LLM) et filtrage anti-images-de-texte
(citations, mèmes, typographie, affiches, logos) afin de privilégier de vraies photos ou scènes concrètes.
"""

from __future__ import annotations

import asyncio
import ipaddress
import json
import os
import tempfile
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from .language_content import normalize_term
from .providers import search_web_images

_MAX_CACHE_ENTRIES = 1500
_CONCURRENCY = 4

# Mots-clés dans l'URL ou le titre indiquant du texte en image (citations, mèmes, wordart, logos)
_TEXT_IMAGE_JUNK_TOKENS: tuple[str, ...] = (
    "quote",
    "citation",
    "proverb",
    "meme",
    "wordart",
    "typography",
    "calligraphy",
    "lettering",
    "text-only",
    "banner",
    "poster",
    "flyer",
    "logo",
    "icon",
    "clipart",
    "sticker",
    "vector-text",
    "lyrics",
    "paroles",
    "dictionnaire",
    "dictionary",
    "definition",
    "flashcard",
    "worksheet",
    "pinterest",
    "dreamstime",
    "shutterstock",
    "123rf",
    "alamy",
    "istockphoto",
    "gettyimages",
)


def _safe_http_url(url: Any) -> str:
    value = str(url or "").strip()
    if not value.startswith("https://") or len(value) > 1000:
        return ""
    try:
        parsed = urlparse(value)
    except ValueError:
        return ""
    host = (parsed.hostname or "").strip().lower().rstrip(".")
    if not host or host in {"localhost", "0.0.0.0"} or host.endswith((".local", ".internal", ".localhost")):
        return ""
    try:
        ip = ipaddress.ip_address(host)
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
            return ""
    except ValueError:
        pass
    return value


def is_clean_photo_candidate(item: dict[str, Any]) -> bool:
    """Écarte les images contenant probablement du texte, des citations, des logos ou des banques filigranées."""
    haystack = " ".join(
        str(item.get(field) or "")
        for field in ("title", "snippet", "url", "img_src", "thumbnail_src", "image_source")
    ).lower()
    if any(tok in haystack for tok in _TEXT_IMAGE_JUNK_TOKENS):
        return False
    # Éviter les SVG / GIF animés (souvent icônes ou mèmes texte)
    img = str(item.get("img_src") or "").lower().split("?", 1)[0]
    if img.endswith((".svg", ".gif")):
        return False
    return True


def build_contextual_image_query(
    concept: str,
    *,
    theme_label: str = "",
    image_query: str = "",
) -> str:
    """Construit une requête SearXNG contextualisée et orientée photo (sans texte/citation)."""
    base = " ".join((image_query or "").split()).strip()
    if not base:
        clean_concept = " ".join((concept or "").split()).strip()
        clean_theme = " ".join((theme_label or "").split()).strip()
        # Si le thème existe et ne répète pas déjà le concept, l'ajouter pour lever les ambiguïtés (ex. « enchanté » + salutations)
        if clean_theme and clean_theme.lower() not in clean_concept.lower():
            base = f"{clean_concept} {clean_theme}"
        else:
            base = clean_concept
    if not base:
        return ""
    if "photo" not in base.lower():
        base = f"{base} photo"
    return f"{base} -texte -citation -quote -meme -logo -clipart"[:220]


class ConceptImageCache:
    """Cache JSON disque par requête normalisée, partagé entre toutes les langues."""

    def __init__(self, path: Path) -> None:
        self.path = Path(path)

    def load(self) -> dict[str, dict[str, str]]:
        try:
            raw = json.loads(self.path.read_text(encoding="utf-8"))
            return raw if isinstance(raw, dict) else {}
        except (FileNotFoundError, ValueError, OSError):
            return {}

    def save(self, data: dict[str, dict[str, str]]) -> None:
        if len(data) > _MAX_CACHE_ENTRIES:
            trimmed_items = list(data.items())[-_MAX_CACHE_ENTRIES:]
            data = dict(trimmed_items)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp_name = tempfile.mkstemp(dir=self.path.parent, suffix=".tmp")
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as handle:
                json.dump(data, handle, ensure_ascii=False)
            os.replace(tmp_name, self.path)
        except BaseException:
            try:
                os.unlink(tmp_name)
            except FileNotFoundError:
                pass
            raise


async def fetch_concept_image(
    settings: Any,
    concept_fr: str,
    *,
    theme_label: str = "",
    image_query: str = "",
    cache: dict[str, dict[str, str]],
    sem: asyncio.Semaphore,
    force: bool = False,
) -> dict[str, str] | None:
    """Cherche une photo SearXNG contextualisée (cache d'abord) ; renvoie `{image_url, thumbnail_url}` ou None."""
    query = build_contextual_image_query(concept_fr, theme_label=theme_label, image_query=image_query)
    cache_id = normalize_term(f"v2:{query}")
    if not query or len(cache_id) < 4:
        return None
    if not force and cache_id in cache:
        cached = cache[cache_id]
        return cached if cached.get("image_url") or cached.get("thumbnail_url") else None

    if getattr(settings, "demo_mode", False):
        return None

    async with sem:
        results = await search_web_images(settings, query, limit=8)
    clean_results = [item for item in results if is_clean_photo_candidate(item)]
    for item in clean_results:
        img = _safe_http_url(item.get("img_src"))
        thumb = _safe_http_url(item.get("thumbnail_src")) or img
        if img or thumb:
            entry = {"image_url": img or thumb, "thumbnail_url": thumb or img}
            cache[cache_id] = entry
            return entry
    cache[cache_id] = {}
    return None


async def illustrate_lesson_content(
    settings: Any,
    content_json: dict[str, Any],
    *,
    fallback_query: str = "",
    cache_path: Path,
    force: bool = False,
) -> tuple[dict[str, Any], int]:
    """Enrichit `content_json` (`words[*]` et `banner_image_url`) avec des photos SearXNG contextualisées."""
    updated = dict(content_json or {})
    store = ConceptImageCache(cache_path)
    cache = store.load()
    sem = asyncio.Semaphore(_CONCURRENCY)
    added = 0

    words = [dict(w) for w in (updated.get("words") or []) if isinstance(w, dict)]
    if words:
        async def _illustrate_word(w: dict[str, Any]) -> bool:
            if not force and (w.get("image_url") or w.get("thumbnail_url")):
                return False
            concept = (w.get("translation") or w.get("term") or "").strip()
            found = await fetch_concept_image(
                settings,
                concept,
                theme_label=fallback_query,
                image_query=str(w.get("image_query") or ""),
                cache=cache,
                sem=sem,
                force=force,
            )
            if found:
                w["image_url"] = found["image_url"]
                w["thumbnail_url"] = found["thumbnail_url"]
                return True
            return False

        results = await asyncio.gather(*(_illustrate_word(w) for w in words))
        added += sum(1 for ok in results if ok)
        updated["words"] = words

    if (force or not updated.get("banner_image_url")) and fallback_query.strip():
        banner = await fetch_concept_image(
            settings,
            fallback_query.strip(),
            cache=cache,
            sem=sem,
            force=force,
        )
        if banner:
            updated["banner_image_url"] = banner["image_url"] or banner["thumbnail_url"]
            added += 1

    store.save(cache)
    return updated, added
