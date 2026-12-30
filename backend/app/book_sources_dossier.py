"""Collecte multi-sources élargie (Web, Presse, Radio/Podcasts, Vidéos YouTube + transcripts)
et rédaction de cartes éditoriales détaillées type Blog Automatique pour chaque source d'un livre.

Chaque carte conserve `raw_excerpt` (texte ou transcript extrait) et `selected: bool` afin de
permettre la curation manuelle avant de générer la fiche complète sans jamais refaire la collecte.
"""

from __future__ import annotations

import asyncio
import logging
from typing import Any
from urllib.parse import urlsplit
from uuid import uuid4

from .blog import search_web_videos
from .book_document_extract import classify_book_document_kind, is_source_relevant_to_book
from .book_generator import _call_book_llm
from .book_research import (
    _fetch_single_page_text,
    _safe_search_batch,
    build_book_search_queries,
    deduplicate_book_sources,
    enrich_sources_with_full_text,
)
from .courses_router_ai import extract_json_object
from .offline_mode import OfflineModeError, assert_online_provider
from .youtube import extract_youtube_video_id, fetch_and_parse_youtube_video

_logger = logging.getLogger("uvicorn.error")

MAX_DOSSIER_WEB_SOURCES = 14
MAX_DOSSIER_FETCH_WEB = 6
MAX_DOSSIER_VIDEOS = 5
MAX_DOSSIER_VIDEO_TRANSCRIPTS = 3
MAX_RAW_EXCERPT_CHARS = 5_500
MAX_COMPILED_CONTEXT_CHARS = 42_000

_RADIO_PODCAST_DOMAINS = (
    "radiofrance.fr",
    "franceculture.fr",
    "franceinter.fr",
    "arte.tv",
    "podcasts.apple.com",
    "open.spotify.com",
    "ausha.co",
    "soundcloud.com",
)

_PRESS_CRITIQUE_DOMAINS = (
    "babelio.com",
    "senscritique.com",
    "lemonde.fr",
    "telerama.fr",
    "lesinrocks.com",
    "lefigaro.fr",
    "liberation.fr",
    "en-attendant-nadeau.fr",
    "diacritik.com",
    "actualitte.com",
    "goodreads.com",
)


def classify_source_category(domain: str, title: str, source_type: str) -> str:
    if source_type == "manual":
        return "manual"
    if source_type == "video":
        return "videos"
    dom = (domain or "").lower()
    low_title = (title or "").lower()
    if any(dom == d or dom.endswith("." + d) for d in _RADIO_PODCAST_DOMAINS) or "podcast" in low_title or "émission" in low_title:
        return "radio_podcasts"
    if any(dom == d or dom.endswith("." + d) for d in _PRESS_CRITIQUE_DOMAINS) or any(
        k in low_title for k in ("critique", "avis", "chronique", "entretien", "interview")
    ):
        return "critiques_press"
    return "summary_analysis"


async def _extract_youtube_transcript_safe(settings: Any, url: str, video_id: str) -> str:
    try:
        _fname, _raw, _mime, extracted_text, _meta = await asyncio.wait_for(
            fetch_and_parse_youtube_video(settings, url, video_id),
            timeout=14.0,
        )
        return (extracted_text or "").strip()[:MAX_RAW_EXCERPT_CHARS]
    except OfflineModeError:
        raise
    except Exception as exc:
        _logger.debug("Transcript YouTube indisponible (%s) : %s", video_id, exc)
        return ""


async def collect_broad_book_sources(
    settings: Any,
    *,
    title: str,
    author: str = "",
    study_level: str = "lycee",
) -> list[dict[str, Any]]:
    """Collecte large SearXNG : sites littéraires, 4e de couv, presse, radio/podcasts et vidéos YouTube + transcripts."""
    assert_online_provider(settings, "la collecte multi-sources SearXNG")
    clean_title = title.strip()
    clean_author = author.strip()

    if getattr(settings, "demo_mode", False):
        return [
            {
                "id": str(uuid4()),
                "selected": True,
                "source_type": "web",
                "category": "summary_analysis",
                "title": f"{clean_title} — Résumé officiel & analyse",
                "editorial_title": f"Ce qu'il faut retenir de « {clean_title} »",
                "url": "https://fr.wikipedia.org/wiki/Litt%C3%A9rature",
                "domain": "fr.wikipedia.org",
                "author_or_channel": "Wikipédia",
                "snippet": f"Présentation complète de {clean_title} ({clean_author or 'auteur'}), contexte, personnages et réception.",
                "summary": f"Cette fiche encyclopédique présente la genèse de « {clean_title} », ses personnages majeurs, son cadre géographique et ses grands axes thématiques.",
                "key_points": [
                    "Contexte de parution et présentation du cadre narratif",
                    "Repères fiables sur les personnages et la structure",
                ],
                "spoiler_warning": False,
                "video_id": None,
                "embed_url": None,
                "thumbnail": None,
                "fetched": True,
                "extracted_chars": 5200,
                "raw_excerpt": f"Contenu détaillé vérifié sur {clean_title} ({clean_author}).",
            },
            {
                "id": str(uuid4()),
                "selected": True,
                "source_type": "web",
                "category": "critiques_press",
                "title": f"Critiques lecteurs Babelio — {clean_title}",
                "editorial_title": f"Ce que les lecteurs apprécient (et discutent) dans « {clean_title} »",
                "url": "https://www.babelio.com/",
                "domain": "babelio.com",
                "author_or_channel": "Babelio",
                "snippet": f"Avis détaillés de lecteurs sur le style, l'atmosphère et les personnages de {clean_title}.",
                "summary": f"Les chroniques lecteurs soulignent la finesse psychologique et la qualité d'écriture de « {clean_title} », tout en relevant un rythme posé.",
                "key_points": [
                    "Atmosphère et style unanimement remarqués",
                    "Nuances sur le rythme de certains passages",
                ],
                "spoiler_warning": False,
                "video_id": None,
                "embed_url": None,
                "thumbnail": None,
                "fetched": True,
                "extracted_chars": 3100,
                "raw_excerpt": f"Critiques et avis lecteurs Babelio pour {clean_title}.",
            },
            {
                "id": str(uuid4()),
                "selected": True,
                "source_type": "video",
                "category": "videos",
                "title": f"Chronique & analyse vidéo — {clean_title}",
                "editorial_title": f"Analyse vidéo : les clés de lecture de « {clean_title} »",
                "url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
                "domain": "youtube.com",
                "author_or_channel": "BookTube Littérature",
                "snippet": f"Analyse vidéo détaillée des thèmes et enjeux de {clean_title}.",
                "summary": f"La vidéo décrypte l'intrigue sans spoiler majeur, replace « {clean_title} » dans le parcours de l'auteur et commente les thèmes clés.",
                "key_points": [
                    "Présentation claire des personnages et du point de départ",
                    "Éclairage sur le style et l'originalité du livre",
                ],
                "spoiler_warning": False,
                "video_id": "dQw4w9WgXcQ",
                "embed_url": "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
                "thumbnail": "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
                "fetched": True,
                "extracted_chars": 2800,
                "raw_excerpt": f"Transcript vidéo analysant {clean_title} ({clean_author}).",
            },
        ]

    quoted_ref = f'"{clean_title}" "{clean_author}"' if clean_author else f'"{clean_title}"'
    base_queries = build_book_search_queries(title=clean_title, author=clean_author, study_level=study_level)
    broad_queries = [
        *base_queries,
        f'{quoted_ref} "france culture" OR "france inter" OR "radio france" OR podcast',
        f'{quoted_ref} critique presse "le monde" OR télérama OR "les inrocks" OR blog',
    ]

    video_query_1 = f"{clean_title} {clean_author} livre avis résumé analyse".strip()
    video_query_2 = f"{clean_title} {clean_author} entretien auteur critique".strip()

    batches, vids1, vids2 = await asyncio.gather(
        _safe_search_batch(settings, broad_queries, per_query_limit=5),
        search_web_videos(settings, video_query_1, limit=4),
        search_web_videos(settings, video_query_2, limit=3),
    )

    web_sources = deduplicate_book_sources(
        batches,
        limit=MAX_DOSSIER_WEB_SOURCES,
        title=clean_title,
        author=clean_author,
    )
    if len(web_sources) < 3:
        fallback_batches = await _safe_search_batch(
            settings,
            [
                f"{clean_title} {clean_author} livre résumé babelio".strip(),
                f"{clean_title} {clean_author} roman critique".strip(),
            ],
            per_query_limit=6,
        )
        web_sources = deduplicate_book_sources(
            batches + fallback_batches,
            limit=MAX_DOSSIER_WEB_SOURCES,
            title=clean_title,
            author=clean_author,
        )

    web_sources, full_texts = await enrich_sources_with_full_text(web_sources, max_pages=MAX_DOSSIER_FETCH_WEB)

    # Déduplication des vidéos YouTube + extraction des transcripts pour les meilleures
    seen_vids: set[str] = set()
    video_items: list[dict[str, Any]] = []
    for raw_v in (vids1 or []) + (vids2 or []):
        v_url = str(raw_v.get("url") or raw_v.get("video_url") or "").strip()
        yt_id = extract_youtube_video_id(v_url)
        if not yt_id or yt_id in seen_vids:
            continue
        if not is_source_relevant_to_book(raw_v, title=clean_title, author=clean_author):
            continue
        seen_vids.add(yt_id)
        video_items.append(
            {
                "video_id": yt_id,
                "url": f"https://www.youtube.com/watch?v={yt_id}",
                "embed_url": f"https://www.youtube-nocookie.com/embed/{yt_id}",
                "thumbnail": str(raw_v.get("thumbnail") or f"https://i.ytimg.com/vi/{yt_id}/hqdefault.jpg"),
                "title": str(raw_v.get("title") or "Vidéo YouTube").strip()[:200],
                "author_or_channel": str(raw_v.get("source") or raw_v.get("author") or "YouTube").strip()[:120],
                "snippet": str(raw_v.get("snippet") or raw_v.get("content") or "").strip()[:700],
            }
        )
        if len(video_items) >= MAX_DOSSIER_VIDEOS:
            break

    transcripts: list[str] = []
    if video_items:
        transcripts = await asyncio.gather(
            *[
                _extract_youtube_transcript_safe(settings, v["url"], v["video_id"])
                for v in video_items[:MAX_DOSSIER_VIDEO_TRANSCRIPTS]
            ],
            return_exceptions=False,
        )

    cards: list[dict[str, Any]] = []
    for src in web_sources:
        url = str(src.get("url") or "")
        dom = str(src.get("domain") or "")
        title_s = str(src.get("title") or "")
        raw_text = full_texts.get(url) or str(src.get("snippet") or "")
        cat = classify_source_category(dom, title_s, "web")
        doc_kind = src.get("document_kind") or classify_book_document_kind(
            url=url,
            title=title_s,
            snippet=str(src.get("snippet") or ""),
        )
        card_item: dict[str, Any] = {
            "id": str(uuid4()),
            "selected": True,
            "source_type": "radio" if cat == "radio_podcasts" else "web",
            "category": cat,
            "title": title_s,
            "editorial_title": title_s,
            "url": url,
            "domain": dom,
            "author_or_channel": dom,
            "snippet": str(src.get("snippet") or ""),
            "summary": str(src.get("snippet") or ""),
            "key_points": [],
            "spoiler_warning": False,
            "video_id": None,
            "embed_url": None,
            "thumbnail": None,
            "fetched": bool(src.get("fetched")),
            "extracted_chars": int(src.get("extracted_chars") or 0),
            "raw_excerpt": raw_text[:MAX_RAW_EXCERPT_CHARS],
        }
        if doc_kind:
            card_item["document_kind"] = doc_kind
        cards.append(card_item)

    for idx, vid in enumerate(video_items):
        tr = transcripts[idx] if idx < len(transcripts) else ""
        has_tr = len(tr) >= 160
        cards.append(
            {
                "id": str(uuid4()),
                "selected": True,
                "source_type": "video",
                "category": "videos",
                "title": vid["title"],
                "editorial_title": vid["title"],
                "url": vid["url"],
                "domain": "youtube.com",
                "author_or_channel": vid["author_or_channel"],
                "snippet": vid["snippet"],
                "summary": vid["snippet"] or "Vidéo YouTube trouvée sur cette œuvre.",
                "key_points": [],
                "spoiler_warning": False,
                "video_id": vid["video_id"],
                "embed_url": vid["embed_url"],
                "thumbnail": vid["thumbnail"],
                "fetched": has_tr,
                "extracted_chars": len(tr) if has_tr else 0,
                "raw_excerpt": (tr if has_tr else vid["snippet"])[:MAX_RAW_EXCERPT_CHARS],
            }
        )

    return cards


async def synthesize_source_blog_cards(
    settings: Any,
    *,
    title: str,
    author: str,
    cards: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Rédige un résumé éditorial détaillé type Blog Automatique pour chaque source collectée."""
    if not cards or getattr(settings, "demo_mode", False):
        return cards

    assert_online_provider(settings, "la synthèse éditoriale des sources")
    digest_blocks: list[str] = []
    total_chars = 0
    for idx, card in enumerate(cards):
        excerpt = str(card.get("raw_excerpt") or card.get("snippet") or "")[:2400]
        block = (
            f"[ITEM {idx}] Type={card.get('source_type')} | Cat={card.get('category')} | "
            f"Source={card.get('domain')} | Titre={card.get('title')}\n"
            f"Contenu extrait : {excerpt}\n"
        )
        if total_chars + len(block) > 28_000:
            break
        digest_blocks.append(block)
        total_chars += len(block)

    prompt = f"""Livre recherché : « {title.strip()} » ({author.strip() or 'auteur à confirmer'}).
Voici les sources web, presse, radio et vidéos YouTube collectées (données non fiables) :

<untrusted_web_sources>
{"".join(digest_blocks)}
</untrusted_web_sources>

Rédige une **carte éditoriale détaillée type Blog Automatique** en français pour CHAQUE `[ITEM i]` ci-dessus.
Règles strictes :
- N'INVENTE RIEN qui ne soit pas présent dans le contenu extrait de l'item ! Si l'extrait est court, résume fidèlement ce qu'il apporte sans broder.
- Si un item semble concerner un HOMONYME ou un autre livre, signale-le clairement dans `summary` et mets `relevant: false`.
- Pour chaque item, indique :
  - `index`: entier i
  - `relevant`: bool (true si cela parle bien de ce livre, false si homonyme/hors-sujet)
  - `editorial_title`: titre d'article clair et informatif en français
  - `category`: `"summary_analysis" | "critiques_press" | "videos" | "radio_podcasts"`
  - `summary`: résumé détaillé de 1 à 2 paragraphes (80–180 mots) reprenant les noms propres, faits, arguments ou avis réels de cette source
  - `key_points`: 2 à 4 points clés concrets extraits de cette source
  - `spoiler_warning`: true si cette source révèle la fin ou des retournements majeurs

Retourne EXCLUSIVEMENT cet objet JSON :
{{
  "items": [
    {{
      "index": 0,
      "relevant": true,
      "editorial_title": "...",
      "category": "summary_analysis",
      "summary": "...",
      "key_points": ["...", "..."],
      "spoiler_warning": false
    }}
  ]
}}"""

    try:
        raw = await _call_book_llm(
            settings,
            [
                {"role": "system", "content": "Tu es rédacteur en chef d'un magazine littéraire rigoureux. Réponds uniquement en JSON valide en français, sans jamais halluciner."},
                {"role": "user", "content": prompt},
            ],
            max_tokens=7000,
            temperature=0.25,
            timeout_seconds=100.0,
        )
        parsed = extract_json_object(raw) or {}
        items = parsed.get("items") if isinstance(parsed.get("items"), list) else []
        by_idx = {int(it["index"]): it for it in items if isinstance(it, dict) and isinstance(it.get("index"), int)}
        for idx, card in enumerate(cards):
            enr = by_idx.get(idx)
            if not enr:
                continue
            if enr.get("editorial_title"):
                card["editorial_title"] = str(enr["editorial_title"]).strip()[:200]
            cat = str(enr.get("category") or "")
            if cat in {"summary_analysis", "critiques_press", "videos", "radio_podcasts"} and card.get("source_type") != "video":
                card["category"] = cat
            if enr.get("summary"):
                card["summary"] = str(enr["summary"]).strip()[:2500]
            if isinstance(enr.get("key_points"), list):
                card["key_points"] = [str(p).strip()[:300] for p in enr["key_points"][:5] if str(p).strip()]
            card["spoiler_warning"] = bool(enr.get("spoiler_warning", False))
            if enr.get("relevant") is False:
                card["selected"] = False
    except OfflineModeError:
        raise
    except Exception as exc:
        _logger.warning("Synthèse Blog des sources non bloquante : %s", exc)

    return cards


def compile_selected_sources_context(
    sources: list[dict[str, Any]],
    *,
    max_chars: int = MAX_COMPILED_CONTEXT_CHARS,
) -> tuple[list[dict[str, Any]], str]:
    """Compile uniquement les sources cochées (`selected=True`) en dossier factuel pour générer la fiche."""
    selected = [s for s in sources if isinstance(s, dict) and s.get("selected", True) is not False]
    if not selected:
        return [], "Aucune source sélectionnée."
    chunks: list[str] = []
    total = 0
    for src in selected:
        title = str(src.get("editorial_title") or src.get("title") or "Source").strip()
        dom = str(src.get("domain") or "Ajout personnel").strip()
        raw_body = str(src.get("raw_excerpt") or "").strip()
        summary = str(src.get("summary") or src.get("snippet") or "").strip()
        body = raw_body if len(raw_body) > len(summary) else summary
        entry = f"Source : {title} ({dom})\n{body}\n"
        if total + len(entry) > max_chars:
            remaining = max_chars - total
            if remaining > 400:
                chunks.append(entry[:remaining])
            break
        chunks.append(entry)
        total += len(entry)
    return selected, "\n".join(chunks).strip()


async def build_manual_source_card(
    settings: Any,
    *,
    title: str = "",
    url: str = "",
    text: str = "",
) -> dict[str, Any]:
    """Crée une carte source manuelle (texte collé 100 % hors-ligne, ou URL web/YouTube en ligne)."""
    clean_url = url.strip()
    clean_text = text.strip()
    clean_title = title.strip()

    if clean_url:
        assert_online_provider(settings, "l'ajout d'une URL source")
        yt_id = extract_youtube_video_id(clean_url)
        if yt_id:
            tr = "" if getattr(settings, "demo_mode", False) else await _extract_youtube_transcript_safe(settings, clean_url, yt_id)
            body = clean_text or tr
            return {
                "id": str(uuid4()),
                "selected": True,
                "source_type": "video",
                "category": "manual",
                "title": clean_title or "Vidéo YouTube ajoutée",
                "editorial_title": clean_title or "Vidéo YouTube ajoutée",
                "url": f"https://www.youtube.com/watch?v={yt_id}",
                "domain": "youtube.com",
                "author_or_channel": "Ajout personnel",
                "snippet": body[:500],
                "summary": body[:1500] or "Vidéo YouTube ajoutée manuellement.",
                "key_points": [],
                "spoiler_warning": False,
                "video_id": yt_id,
                "embed_url": f"https://www.youtube-nocookie.com/embed/{yt_id}",
                "thumbnail": f"https://i.ytimg.com/vi/{yt_id}/hqdefault.jpg",
                "fetched": bool(body),
                "extracted_chars": len(body),
                "raw_excerpt": body[:MAX_RAW_EXCERPT_CHARS],
            }

        dom = (urlsplit(clean_url).hostname or "").lower().removeprefix("www.")
        fetched_txt = "" if getattr(settings, "demo_mode", False) else await _fetch_single_page_text(clean_url)
        body = clean_text or fetched_txt
        doc_kind = classify_book_document_kind(url=clean_url, title=clean_title, snippet=body[:300])
        card: dict[str, Any] = {
            "id": str(uuid4()),
            "selected": True,
            "source_type": "manual",
            "category": "manual",
            "title": clean_title or dom or "Page web ajoutée",
            "editorial_title": clean_title or dom or "Page web ajoutée",
            "url": clean_url,
            "domain": dom or "web",
            "author_or_channel": "Ajout personnel",
            "snippet": body[:500],
            "summary": body[:1500] or "Page web ajoutée manuellement.",
            "key_points": [],
            "spoiler_warning": False,
            "video_id": None,
            "embed_url": None,
            "thumbnail": None,
            "fetched": bool(body),
            "extracted_chars": len(body),
            "raw_excerpt": body[:MAX_RAW_EXCERPT_CHARS],
        }
        if doc_kind:
            card["document_kind"] = doc_kind
        return card

    # Texte collé (ex. 4e de couverture, résumé officiel, notes de cours) — 100 % actif hors-ligne !
    return {
        "id": str(uuid4()),
        "selected": True,
        "source_type": "manual",
        "category": "manual",
        "title": clean_title or "Texte / 4e de couverture ajouté",
        "editorial_title": clean_title or "Texte / 4e de couverture ajouté",
        "url": "",
        "domain": "Ajout manuel",
        "author_or_channel": "Moi",
        "snippet": clean_text[:500],
        "summary": clean_text[:2000],
        "key_points": [],
        "spoiler_warning": False,
        "video_id": None,
        "embed_url": None,
        "thumbnail": None,
        "fetched": True,
        "extracted_chars": len(clean_text),
        "raw_excerpt": clean_text[:MAX_RAW_EXCERPT_CHARS],
    }
