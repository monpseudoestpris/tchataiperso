"""Service métier du suivi des chaînes YouTube dans « Mes Vidéos » (flux Atom, résolution, actualisation)."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import html as html_lib
import json
import logging
import re
from typing import Any
import urllib.parse
import xml.etree.ElementTree as ET

import httpx
from fastapi import HTTPException
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, sessionmaker

from .config import Settings
from .models import SavedVideo, YouTubeChannel, now
from .saved_videos import (
    VIDEO_ACTION_SPECS,
    build_video_action_prompt,
    generate_video_analysis,
    record_video_analysis,
    saved_video_json,
    upsert_saved_video_from_youtube,
    youtube_thumbnail_url,
)
from .serializers import stamp
from .youtube import (
    DEFAULT_USER_AGENT,
    INNERTUBE_CONTEXT,
    INNERTUBE_URL,
    extract_player_response_from_html,
    extract_youtube_video_id,
    fetch_and_parse_youtube_video,
    get_innertube_api_key,
)

_logger = logging.getLogger("uvicorn.error")

CHANNEL_ID_RE = re.compile(r"^UC[a-zA-Z0-9_-]{20,30}$")
MAX_AUTO_SUMMARIES_PER_REFRESH = 3
MAX_BACKFILL_VIDEOS = 20
MAX_SEEN_VIDEO_IDS = 250
PENDING_TRANSCRIPT_TTL_HOURS = 48
SHORT_MAX_SECONDS = 90
MAX_FEED_BYTES = 2 * 1024 * 1024
MAX_CHANNEL_HTML_BYTES = 5 * 1024 * 1024

ALLOWED_YOUTUBE_HOSTS = {
    "youtube.com",
    "www.youtube.com",
    "m.youtube.com",
    "youtu.be",
}
ALLOWED_CHANNEL_ACTIONS = {
    "none",
    *VIDEO_ACTION_SPECS.keys(),
}

_YT_HEADERS = {
    "User-Agent": DEFAULT_USER_AGENT,
    "Accept-Language": "fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7",
    "Cookie": "CONSENT=YES+cb.20210328-17-p0.fr+FX+478; SOCS=CAESEwgDEgk0ODEzNzk0MjEaAmZyIAEaBgiA_LyaBg;",
}


def _validate_youtube_url(raw_url: str) -> str:
    """Valide strictement qu'une URL pointe vers YouTube en HTTPS (anti-SSRF)."""
    parsed = urllib.parse.urlparse((raw_url or "").strip())
    host = (parsed.hostname or "").lower()
    if parsed.scheme not in {"http", "https"} or host not in ALLOWED_YOUTUBE_HOSTS:
        raise HTTPException(422, "Adresse YouTube non autorisée ou invalide.")
    return urllib.parse.urlunparse(("https", host, parsed.path or "/", "", parsed.query, ""))


def _extract_yt_initial_data(html_text: str) -> dict[str, Any] | None:
    """Extrait l'objet JSON ytInitialData depuis une page YouTube."""
    if not html_text:
        return None
    markers = (
        "var ytInitialData =",
        "ytInitialData =",
        'window["ytInitialData"] =',
    )
    decoder = json.JSONDecoder()
    for marker in markers:
        pos = html_text.find(marker)
        if pos < 0:
            continue
        brace_start = html_text.find("{", pos + len(marker))
        if brace_start < 0:
            continue
        try:
            obj, _ = decoder.raw_decode(html_text, brace_start)
            if isinstance(obj, dict):
                return obj
        except (ValueError, json.JSONDecodeError):
            continue
    return None


def _runs_text(node: Any) -> str:
    if isinstance(node, dict):
        simple = str(node.get("simpleText") or "").strip()
        if simple:
            return simple
        runs = node.get("runs")
        if isinstance(runs, list):
            return "".join(str(r.get("text") or "") for r in runs if isinstance(r, dict)).strip()
    elif isinstance(node, str):
        return node.strip()
    return ""


def _pick_thumbnail(thumbs_obj: Any) -> str:
    if not isinstance(thumbs_obj, dict):
        return ""
    thumbs = thumbs_obj.get("thumbnails")
    if not isinstance(thumbs, list) or not thumbs:
        return ""
    last = thumbs[-1]
    if not isinstance(last, dict):
        return ""
    url = str(last.get("url") or "").strip()
    if url.startswith("//"):
        return f"https:{url}"
    return url


def _collect_renderers(node: Any, key: str, out: list[dict[str, Any]], limit: int = 10) -> None:
    if len(out) >= limit:
        return
    if isinstance(node, dict):
        val = node.get(key)
        if isinstance(val, dict):
            out.append(val)
            if len(out) >= limit:
                return
        for child in node.values():
            _collect_renderers(child, key, out, limit)
            if len(out) >= limit:
                return
    elif isinstance(node, list):
        for item in node:
            _collect_renderers(item, key, out, limit)
            if len(out) >= limit:
                return


def parse_youtube_atom_feed(xml_text: str) -> dict[str, Any]:
    """Parse le flux Atom public YouTube (`feeds/videos.xml?channel_id=UC...`)."""
    cleaned = (xml_text or "").strip()
    if not cleaned:
        raise HTTPException(502, "Le flux RSS/Atom de la chaîne YouTube est vide.")
    upper_head = cleaned[:2048].upper()
    if "<!DOCTYPE" in upper_head or "<!ENTITY" in upper_head:
        raise HTTPException(422, "Flux XML non sécurisé refusé.")

    try:
        root = ET.fromstring(cleaned)
    except ET.ParseError as exc:
        raise HTTPException(502, "Impossible de lire le flux RSS de cette chaîne YouTube.") from exc

    ns_atom = "{http://www.w3.org/2005/Atom}"
    ns_yt = "{http://www.youtube.com/xml/schemas/2015}"
    ns_media = "{http://search.yahoo.com/mrss/}"

    channel_id = (root.findtext(f"{ns_yt}channelId") or "").strip()
    if not channel_id:
        raw_feed_id = (root.findtext(f"{ns_atom}id") or "").strip()
        if raw_feed_id.startswith("yt:channel:"):
            channel_id = raw_feed_id.split("yt:channel:", 1)[1].strip()
    channel_title = (root.findtext(f"{ns_atom}title") or "").strip()
    channel_url = f"https://www.youtube.com/channel/{channel_id}" if channel_id else ""
    for link_el in root.findall(f"{ns_atom}link"):
        if link_el.attrib.get("rel") == "alternate" and link_el.attrib.get("href"):
            channel_url = str(link_el.attrib["href"]).strip()
            break

    entries: list[dict[str, Any]] = []
    for entry in root.findall(f"{ns_atom}entry"):
        vid_id = (entry.findtext(f"{ns_yt}videoId") or "").strip()
        raw_link = ""
        for link_el in entry.findall(f"{ns_atom}link"):
            href = (link_el.attrib.get("href") or "").strip()
            if href:
                raw_link = href
                if not vid_id:
                    vid_id = extract_youtube_video_id(href) or ""
                break
        if not vid_id:
            continue
        is_short_url = "/shorts/" in raw_link.lower()
        canonical_url = f"https://www.youtube.com/watch?v={vid_id}"
        title = (entry.findtext(f"{ns_atom}title") or f"Vidéo YouTube ({vid_id})").strip()
        published_at = (
            entry.findtext(f"{ns_atom}published") or entry.findtext(f"{ns_atom}updated") or ""
        ).strip()
        author = (entry.findtext(f"{ns_atom}author/{ns_atom}name") or channel_title).strip()
        thumb_el = entry.find(f"{ns_media}group/{ns_media}thumbnail")
        thumb_url = (
            str(thumb_el.attrib.get("url") or "").strip() if thumb_el is not None else ""
        ) or youtube_thumbnail_url(vid_id)

        entries.append(
            {
                "video_id": vid_id,
                "title": title,
                "url": canonical_url,
                "raw_url": raw_link or canonical_url,
                "is_short_url": is_short_url,
                "published_at": published_at,
                "author": author,
                "thumbnail_url": thumb_url,
            }
        )

    return {
        "channel_id": channel_id,
        "channel_title": channel_title,
        "channel_url": channel_url,
        "entries": entries,
    }


async def fetch_youtube_channel_feed(channel_id: str) -> dict[str, Any]:
    """Télécharge et parse le flux Atom d'une chaîne YouTube identifiée par son channel_id UC..."""
    from .offline_mode import assert_online_provider

    assert_online_provider(None, "la lecture de flux YouTube")
    clean_id = (channel_id or "").strip()
    if not CHANNEL_ID_RE.fullmatch(clean_id):
        raise HTTPException(422, "Identifiant de chaîne YouTube invalide (format UC... attendu).")
    feed_url = f"https://www.youtube.com/feeds/videos.xml?channel_id={clean_id}"
    try:
        async with httpx.AsyncClient(
            timeout=httpx.Timeout(15.0, connect=5.0),
            follow_redirects=False,
            headers=_YT_HEADERS,
        ) as client:
            res = await client.get(feed_url)
    except httpx.TimeoutException as exc:
        raise HTTPException(504, "YouTube n'a pas répondu à temps lors de la vérification du flux.") from exc
    except Exception as exc:
        raise HTTPException(502, f"Erreur lors de la lecture du flux YouTube ({type(exc).__name__}).") from exc

    if res.status_code != 200 or not res.content:
        raise HTTPException(
            422 if res.status_code == 404 else 502,
            f"Flux YouTube introuvable ou indisponible pour cette chaîne (HTTP {res.status_code}).",
        )
    if len(res.content) > MAX_FEED_BYTES:
        raise HTTPException(502, "Le flux RSS de la chaîne dépasse la taille maximale autorisée.")
    return parse_youtube_atom_feed(res.text)


def _extract_channel_meta_from_html(html_text: str, fallback_url: str = "") -> dict[str, str] | None:
    if not html_text:
        return None
    channel_id = ""
    for pat in (
        r'"externalId"\s*:\s*"(UC[a-zA-Z0-9_-]{20,30})"',
        r'<meta\s+itemprop="channelId"\s+content="(UC[a-zA-Z0-9_-]{20,30})"',
        r'https?://(?:www\.)?youtube\.com/channel/(UC[a-zA-Z0-9_-]{20,30})',
    ):
        m = re.search(pat, html_text)
        if m:
            channel_id = m.group(1)
            break
    if not channel_id:
        return None

    title = ""
    og_title = re.search(r'<meta\s+(?:property="og:title"|name="title")\s+content="([^"]+)"', html_text)
    if og_title:
        title = html_lib.unescape(og_title.group(1)).replace(" - YouTube", "").strip()
    if not title:
        title_m = re.search(r"<title>(.*?)</title>", html_text, re.IGNORECASE | re.DOTALL)
        if title_m:
            title = html_lib.unescape(title_m.group(1)).replace(" - YouTube", "").strip()

    thumb = ""
    og_img = re.search(r'<meta\s+property="og:image"\s+content="([^"]+)"', html_text)
    if og_img:
        thumb = html_lib.unescape(og_img.group(1)).strip()

    handle = ""
    handle_m = re.search(r'https?://(?:www\.)?youtube\.com/(@[a-zA-Z0-9._-]+)', html_text)
    if handle_m:
        handle = handle_m.group(1)
    elif "/@" in fallback_url:
        h_m = re.search(r"/@([a-zA-Z0-9._-]+)", fallback_url)
        if h_m:
            handle = f"@{h_m.group(1)}"

    canonical = f"https://www.youtube.com/{handle}" if handle else f"https://www.youtube.com/channel/{channel_id}"
    return {
        "channel_id": channel_id,
        "title": title or channel_id,
        "handle": handle,
        "url": canonical,
        "thumbnail_url": thumb,
        "description": "",
    }


async def _resolve_channel_from_video_id(client: httpx.AsyncClient, video_id: str) -> dict[str, str] | None:
    watch_url = f"https://www.youtube.com/watch?v={video_id}"
    watch_html = ""
    try:
        res = await client.get(watch_url)
        if res.status_code == 200 and len(res.content) <= MAX_CHANNEL_HTML_BYTES:
            watch_html = res.text
    except Exception:
        watch_html = ""

    video_details: dict[str, Any] = {}
    if watch_html:
        player = extract_player_response_from_html(watch_html)
        if player and isinstance(player.get("videoDetails"), dict):
            video_details = player["videoDetails"]

    if not video_details.get("channelId"):
        try:
            api_key = await get_innertube_api_key(client, video_id=video_id)
            inner_res = await client.post(
                INNERTUBE_URL.format(api_key=api_key),
                json={"context": INNERTUBE_CONTEXT, "videoId": video_id},
            )
            if inner_res.status_code == 200 and inner_res.content:
                data = inner_res.json()
                if isinstance(data, dict) and isinstance(data.get("videoDetails"), dict):
                    video_details = data["videoDetails"]
        except Exception as exc:
            _logger.debug("Résolution chaîne via InnerTube échouée (%s): %s", video_id, exc)

    cid = str(video_details.get("channelId") or "").strip()
    if not cid and watch_html:
        m = re.search(r'"channelId"\s*:\s*"(UC[a-zA-Z0-9_-]{20,30})"', watch_html)
        if m:
            cid = m.group(1)
    if not CHANNEL_ID_RE.fullmatch(cid):
        return None
    author = str(video_details.get("author") or cid).strip()
    return {
        "channel_id": cid,
        "title": author,
        "handle": "",
        "url": f"https://www.youtube.com/channel/{cid}",
        "thumbnail_url": "",
        "description": "",
    }


async def resolve_youtube_channel_candidates(settings: Settings, query_or_url: str) -> list[dict[str, str]]:
    """Résout un nom, @handle, URL de chaîne ou URL de vidéo en candidats de chaînes YouTube."""
    from .offline_mode import assert_online_provider

    assert_online_provider(settings, "la recherche de chaînes YouTube")
    raw = (query_or_url or "").strip()
    if not raw:
        raise HTTPException(422, "Indiquez un nom de chaîne, un @handle ou une URL YouTube.")

    # 1. Identifiant brut UC...
    if CHANNEL_ID_RE.fullmatch(raw):
        feed = await fetch_youtube_channel_feed(raw)
        return [
            {
                "channel_id": raw,
                "title": feed["channel_title"] or raw,
                "handle": "",
                "url": feed["channel_url"] or f"https://www.youtube.com/channel/{raw}",
                "thumbnail_url": "",
                "description": "",
            }
        ]

    # 2. URL explicite YouTube
    if raw.startswith(("http://", "https://")):
        safe_url = _validate_youtube_url(raw)
        parsed = urllib.parse.urlparse(safe_url)

        chan_m = re.search(r"/channel/(UC[a-zA-Z0-9_-]{20,30})", parsed.path)
        if chan_m:
            cid = chan_m.group(1)
            feed = await fetch_youtube_channel_feed(cid)
            return [
                {
                    "channel_id": cid,
                    "title": feed["channel_title"] or cid,
                    "handle": "",
                    "url": feed["channel_url"] or f"https://www.youtube.com/channel/{cid}",
                    "thumbnail_url": "",
                    "description": "",
                }
            ]

        vid_id = extract_youtube_video_id(safe_url)
        async with httpx.AsyncClient(
            timeout=httpx.Timeout(15.0, connect=5.0),
            follow_redirects=True,
            headers=_YT_HEADERS,
        ) as client:
            if vid_id:
                cand = await _resolve_channel_from_video_id(client, vid_id)
                if cand:
                    return [cand]
                raise HTTPException(422, "Impossible d'identifier la chaîne de cette vidéo YouTube.")

            res = await client.get(safe_url)
            if res.status_code == 200 and len(res.content) <= MAX_CHANNEL_HTML_BYTES:
                meta = _extract_channel_meta_from_html(res.text, safe_url)
                if meta:
                    return [meta]
        raise HTTPException(422, "Impossible d'extraire l'identifiant de cette chaîne YouTube.")

    # 3. @handle saisi sans https://
    if raw.startswith("@"):
        handle_slug = re.sub(r"[^a-zA-Z0-9._-]", "", raw[1:])
        if not handle_slug:
            raise HTTPException(422, "Identifiant @handle invalide.")
        target = f"https://www.youtube.com/@{handle_slug}"
        async with httpx.AsyncClient(
            timeout=httpx.Timeout(15.0, connect=5.0),
            follow_redirects=True,
            headers=_YT_HEADERS,
        ) as client:
            res = await client.get(target)
            if res.status_code == 200 and len(res.content) <= MAX_CHANNEL_HTML_BYTES:
                meta = _extract_channel_meta_from_html(res.text, target)
                if meta:
                    return [meta]
        raise HTTPException(422, f"Chaîne YouTube introuvable pour @{handle_slug}.")

    # 4. Recherche par nom libre (ex. « Julien Flot »)
    candidates: list[dict[str, str]] = []
    seen_cids: set[str] = set()
    encoded_q = urllib.parse.quote_plus(raw[:160])
    search_url = f"https://www.youtube.com/results?search_query={encoded_q}&sp=EgIQAg%3D%3D"

    async with httpx.AsyncClient(
        timeout=httpx.Timeout(15.0, connect=5.0),
        follow_redirects=True,
        headers=_YT_HEADERS,
    ) as client:
        try:
            res = await client.get(search_url)
            if res.status_code == 200 and len(res.content) <= MAX_CHANNEL_HTML_BYTES:
                initial_data = _extract_yt_initial_data(res.text)
                if initial_data:
                    ch_renderers: list[dict[str, Any]] = []
                    _collect_renderers(initial_data, "channelRenderer", ch_renderers, limit=6)
                    for cr in ch_renderers:
                        cid = str(cr.get("channelId") or "").strip()
                        if not CHANNEL_ID_RE.fullmatch(cid) or cid in seen_cids:
                            continue
                        seen_cids.add(cid)
                        nav = (
                            cr.get("navigationEndpoint", {}).get("browseEndpoint", {})
                            if isinstance(cr.get("navigationEndpoint"), dict)
                            else {}
                        )
                        canon_base = str(nav.get("canonicalBaseUrl") or "").strip()
                        handle = canon_base.lstrip("/") if canon_base.startswith("/@") else ""
                        sub_parts = [
                            _runs_text(cr.get("videoCountText")),
                            _runs_text(cr.get("subscriberCountText")),
                        ]
                        subscribers = ""
                        for part in sub_parts:
                            if not part:
                                continue
                            if part.startswith("@") and not handle:
                                handle = part
                            elif not part.startswith("@") and not subscribers:
                                subscribers = part
                        ch_url = (
                            f"https://www.youtube.com{canon_base}"
                            if canon_base.startswith("/")
                            else f"https://www.youtube.com/channel/{cid}"
                        )
                        candidates.append(
                            {
                                "channel_id": cid,
                                "title": _runs_text(cr.get("title")) or cid,
                                "handle": handle,
                                "subscribers": subscribers,
                                "url": ch_url,
                                "thumbnail_url": _pick_thumbnail(cr.get("thumbnail")),
                                "description": _runs_text(cr.get("descriptionSnippet"))[:200],
                            }
                        )
        except Exception as exc:
            _logger.debug("Recherche chaîne YouTube échouée (%s): %s", raw, exc)

        # Fallback via videoRenderer sur recherche standard YouTube
        if not candidates:
            try:
                vid_search_url = f"https://www.youtube.com/results?search_query={encoded_q}"
                res = await client.get(vid_search_url)
                if res.status_code == 200 and len(res.content) <= MAX_CHANNEL_HTML_BYTES:
                    initial_data = _extract_yt_initial_data(res.text)
                    if initial_data:
                        vr_list: list[dict[str, Any]] = []
                        _collect_renderers(initial_data, "videoRenderer", vr_list, limit=8)
                        for vr in vr_list:
                            runs = vr.get("ownerText", {}).get("runs", [])
                            if not isinstance(runs, list) or not runs or not isinstance(runs[0], dict):
                                continue
                            owner_run = runs[0]
                            browse = owner_run.get("navigationEndpoint", {}).get("browseEndpoint", {})
                            cid = str(browse.get("browseId") or "").strip()
                            if not CHANNEL_ID_RE.fullmatch(cid) or cid in seen_cids:
                                continue
                            seen_cids.add(cid)
                            canon_base = str(browse.get("canonicalBaseUrl") or "").strip()
                            handle = canon_base.lstrip("/") if canon_base.startswith("/@") else ""
                            candidates.append(
                                {
                                    "channel_id": cid,
                                    "title": str(owner_run.get("text") or cid).strip(),
                                    "handle": handle,
                                    "url": f"https://www.youtube.com{canon_base}"
                                    if canon_base.startswith("/")
                                    else f"https://www.youtube.com/channel/{cid}",
                                    "thumbnail_url": "",
                                    "description": "",
                                }
                            )
                            if len(candidates) >= 5:
                                break
            except Exception as exc:
                _logger.debug("Fallback videoRenderer échoué (%s): %s", raw, exc)

        # Second fallback via SearXNG si configuré
        searxng_url = getattr(settings, "searxng_url", "").strip()
        if not candidates and searxng_url and not getattr(settings, "demo_mode", False):
            try:
                sx_res = await client.get(
                    searxng_url.rstrip("/") + "/search",
                    params={"q": raw[:160], "engines": "youtube", "format": "json"},
                    headers={"Accept": "application/json", "X-Forwarded-For": "127.0.0.1"},
                )
                if sx_res.status_code == 200 and sx_res.content:
                    for item in sx_res.json().get("results", [])[:5]:
                        vid_id = extract_youtube_video_id(str(item.get("url") or ""))
                        if not vid_id:
                            continue
                        cand = await _resolve_channel_from_video_id(client, vid_id)
                        if cand and cand["channel_id"] not in seen_cids:
                            seen_cids.add(cand["channel_id"])
                            candidates.append(cand)
                            if len(candidates) >= 3:
                                break
            except Exception as exc:
                _logger.debug("Fallback SearXNG YouTube échoué (%s): %s", raw, exc)

    if not candidates:
        raise HTTPException(
            404,
            f"Aucune chaîne YouTube trouvée pour « {raw} ». Essayez avec le @handle ou une URL directe.",
        )
    return candidates[:5]


def youtube_channel_json(
    channel: YouTubeChannel,
    *,
    unread_count: int = 0,
    videos_count: int = 0,
) -> dict[str, Any]:
    return {
        "id": channel.id,
        "channel_id": channel.channel_id,
        "title": channel.title,
        "handle": channel.handle or "",
        "url": channel.url,
        "thumbnail_url": channel.thumbnail_url or "",
        "default_action": channel.default_action or "summarize",
        "custom_prompt": channel.custom_prompt or "",
        "exclude_shorts": bool(channel.exclude_shorts),
        "unread_count": int(unread_count),
        "videos_count": int(videos_count),
        "last_checked_at": stamp(channel.last_checked_at) if channel.last_checked_at else None,
        "created_at": stamp(channel.created_at),
        "updated_at": stamp(channel.updated_at),
    }


def list_user_youtube_channels(db: Session, user_id: str) -> list[dict[str, Any]]:
    """Retourne les chaînes suivies par l'utilisateur avec leurs compteurs de vidéos et non-lus."""
    channels = list(
        db.scalars(
            select(YouTubeChannel)
            .where(YouTubeChannel.user_id == user_id)
            .order_by(YouTubeChannel.title.asc())
        )
    )
    if not channels:
        return []

    # Rattachement rétroactif non ambigu des vidéos importées avant l'abonnement (channel_id vide)
    title_to_cids: dict[str, list[str]] = {}
    for ch in channels:
        key = (ch.title or "").strip().lower()
        if key:
            title_to_cids.setdefault(key, []).append(ch.channel_id)
    unambiguous_title_map = {
        key: cids[0] for key, cids in title_to_cids.items() if len(cids) == 1
    }
    if unambiguous_title_map:
        unlinked_videos = list(
            db.scalars(
                select(SavedVideo).where(
                    SavedVideo.user_id == user_id,
                    SavedVideo.channel_id == "",
                    SavedVideo.author != "",
                )
            )
        )
        linked_any = False
        for sv in unlinked_videos:
            matched_cid = unambiguous_title_map.get((sv.author or "").strip().lower())
            if matched_cid:
                sv.channel_id = matched_cid
                linked_any = True
        if linked_any:
            db.commit()

    counts_rows = db.execute(
        select(
            SavedVideo.channel_id,
            func.count(SavedVideo.id),
        )
        .where(SavedVideo.user_id == user_id, SavedVideo.channel_id != "")
        .group_by(SavedVideo.channel_id)
    ).all()
    unread_rows = db.execute(
        select(
            SavedVideo.channel_id,
            func.count(SavedVideo.id),
        )
        .where(SavedVideo.user_id == user_id, SavedVideo.channel_id != "", SavedVideo.is_unread.is_(True))
        .group_by(SavedVideo.channel_id)
    ).all()

    total_map = {str(cid): int(cnt) for cid, cnt in counts_rows}
    unread_map = {str(cid): int(cnt) for cid, cnt in unread_rows}
    return [
        youtube_channel_json(
            ch,
            unread_count=unread_map.get(ch.channel_id, 0),
            videos_count=total_map.get(ch.channel_id, 0),
        )
        for ch in channels
    ]


def _append_seen_ids(existing: list[str], additions: list[str]) -> list[str]:
    merged: list[str] = []
    seen: set[str] = set()
    for vid in [*additions, *existing]:
        clean = str(vid or "").strip()
        if not clean or clean in seen:
            continue
        seen.add(clean)
        merged.append(clean)
        if len(merged) >= MAX_SEEN_VIDEO_IDS:
            break
    return merged


def _parse_iso_dt(raw: str | None) -> datetime | None:
    if not raw:
        return None
    try:
        dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


async def _fetch_channel_videos_tab_supplement(
    channel_id: str,
    existing_ids: set[str],
    limit: int = 25,
) -> list[dict[str, Any]]:
    """Complète le flux Atom (limité à 15 entrées) via l'onglet `/videos` de la chaîne."""
    from .offline_mode import is_offline_mode

    if is_offline_mode(None):
        return []
    clean_id = (channel_id or "").strip()
    if not CHANNEL_ID_RE.fullmatch(clean_id):
        return []
    tab_url = f"https://www.youtube.com/channel/{clean_id}/videos"
    try:
        async with httpx.AsyncClient(
            timeout=httpx.Timeout(15.0, connect=5.0),
            follow_redirects=True,
            headers=_YT_HEADERS,
        ) as client:
            res = await client.get(tab_url)
        if res.status_code != 200 or not res.content or len(res.content) > MAX_CHANNEL_HTML_BYTES:
            return []
        initial_data = _extract_yt_initial_data(res.text)
        if not initial_data:
            return []
        lockups: list[dict[str, Any]] = []
        _collect_renderers(initial_data, "lockupViewModel", lockups, limit=max(15, limit + 10))
        vr_list: list[dict[str, Any]] = []
        _collect_renderers(initial_data, "videoRenderer", vr_list, limit=max(10, limit + 5))
    except Exception as exc:
        _logger.debug("Complément onglet /videos ignoré pour %s: %s", clean_id, exc)
        return []

    out: list[dict[str, Any]] = []
    seen = set(existing_ids)

    for lvm in lockups:
        ctype = str(lvm.get("contentType") or "")
        if ctype and ctype != "LOCKUP_CONTENT_TYPE_VIDEO":
            continue
        vid_id = str(lvm.get("contentId") or "").strip()
        if not vid_id or len(vid_id) != 11 or vid_id in seen:
            continue
        seen.add(vid_id)
        lvm_meta = lvm.get("metadata", {}).get("lockupMetadataViewModel", {}) if isinstance(lvm.get("metadata"), dict) else {}
        raw_title = lvm_meta.get("title", {}).get("content") if isinstance(lvm_meta.get("title"), dict) else ""
        resolved_title = str(raw_title or "").strip() or _runs_text(lvm_meta.get("title")) or f"Vidéo YouTube ({vid_id})"
        canonical_url = f"https://www.youtube.com/watch?v={vid_id}"
        out.append(
            {
                "video_id": vid_id,
                "title": resolved_title,
                "url": canonical_url,
                "raw_url": canonical_url,
                "is_short_url": False,
                "published_at": "",
                "author": "",
                "thumbnail_url": youtube_thumbnail_url(vid_id),
            }
        )
        if len(out) >= limit:
            return out

    for vr in vr_list:
        vid_id = str(vr.get("videoId") or "").strip()
        if not vid_id or len(vid_id) != 11 or vid_id in seen:
            continue
        seen.add(vid_id)
        canonical_url = f"https://www.youtube.com/watch?v={vid_id}"
        out.append(
            {
                "video_id": vid_id,
                "title": _runs_text(vr.get("title")) or f"Vidéo YouTube ({vid_id})",
                "url": canonical_url,
                "raw_url": canonical_url,
                "is_short_url": False,
                "published_at": "",
                "author": "",
                "thumbnail_url": youtube_thumbnail_url(vid_id),
            }
        )
        if len(out) >= limit:
            break
    return out


async def _process_feed_entries(
    *,
    settings: Settings,
    channel_id: str,
    default_action: str,
    custom_prompt: str,
    exclude_shorts: bool,
    candidate_entries: list[dict[str, Any]],
    pending_map: dict[str, str],
    auto_summary_budget: int,
    max_eligible_count: int | None = None,
    already_summarized_ids: set[str] | None = None,
    model: str | None = None,
) -> tuple[list[dict[str, Any]], list[str], dict[str, str], int, int]:
    """
    Extrait les transcriptions et génère les résumés IA pour les entrées sélectionnées,
    sans maintenir de session DB ouverte pendant les appels réseau.
    """
    processed_records: list[dict[str, Any]] = []
    newly_seen_ids: list[str] = []
    updated_pending = dict(pending_map)
    summarized_count = 0
    pending_count = 0
    now_utc = datetime.now(timezone.utc)
    summarized_set = already_summarized_ids or set()

    for entry in candidate_entries:
        if max_eligible_count is not None and len(processed_records) >= max_eligible_count:
            break

        vid_id = entry["video_id"]
        if exclude_shorts and entry.get("is_short_url"):
            newly_seen_ids.append(vid_id)
            updated_pending.pop(vid_id, None)
            continue

        if vid_id in summarized_set:
            updated_pending.pop(vid_id, None)
            newly_seen_ids.append(vid_id)
            processed_records.append(
                {
                    "video_id": vid_id,
                    "channel_id": channel_id,
                    "published_at": str(entry.get("published_at") or ""),
                    "url": str(entry["url"]),
                    "title": str(entry.get("title") or f"Vidéo YouTube ({vid_id})"),
                    "author": str(entry.get("author") or ""),
                    "duration": "",
                    "lang_label": "",
                    "has_transcript": True,
                    "transcript_segments": 0,
                    "transcript_markdown": "",
                    "generated_md": "",
                    "used_model": "",
                    "action": default_action,
                    "custom_prompt": custom_prompt,
                    "skip_mark_unread": True,
                }
            )
            continue

        _fn, _b, _m, full_md, extraction = await fetch_and_parse_youtube_video(
            settings, entry["url"], vid_id
        )
        length_sec = int(extraction.get("length_seconds") or 0)
        if exclude_shorts and 0 < length_sec <= SHORT_MAX_SECONDS:
            newly_seen_ids.append(vid_id)
            updated_pending.pop(vid_id, None)
            continue

        if extraction.get("is_live_now") or extraction.get("is_upcoming"):
            continue

        has_transcript = bool(extraction.get("has_transcript"))
        first_seen_dt = _parse_iso_dt(updated_pending.get(vid_id))
        if not has_transcript:
            if first_seen_dt is None:
                updated_pending[vid_id] = now_utc.isoformat()
                pending_count += 1
                continue
            if now_utc - first_seen_dt < timedelta(hours=PENDING_TRANSCRIPT_TTL_HOURS):
                pending_count += 1
                continue

        updated_pending.pop(vid_id, None)
        newly_seen_ids.append(vid_id)

        anns = extraction.get("annotations") if isinstance(extraction.get("annotations"), list) else []
        first_ann = anns[0] if anns and isinstance(anns[0], dict) else {}
        resolved_title = str(first_ann.get("title") or entry["title"] or f"Vidéo YouTube ({vid_id})").strip()

        generated_md = ""
        used_model = ""
        used_action = default_action if default_action in ALLOWED_CHANNEL_ACTIONS else "summarize"
        if has_transcript and used_action != "none" and summarized_count < auto_summary_budget:
            generated_md, used_model = await generate_video_analysis(
                settings,
                title=resolved_title,
                url=str(extraction.get("url") or entry["url"]),
                transcript_markdown=full_md,
                action=used_action,
                custom_prompt=custom_prompt,
                model=model,
            )
            summarized_count += 1

        processed_records.append(
            {
                "video_id": vid_id,
                "channel_id": channel_id,
                "published_at": str(entry.get("published_at") or ""),
                "url": str(extraction.get("url") or entry["url"]),
                "title": resolved_title,
                "author": str(extraction.get("author") or entry.get("author") or ""),
                "duration": str(extraction.get("duration") or ""),
                "lang_label": str(extraction.get("lang_label") or ""),
                "has_transcript": has_transcript,
                "transcript_segments": int(extraction.get("transcript_segments") or 0),
                "transcript_markdown": full_md,
                "generated_md": generated_md,
                "used_model": used_model,
                "action": used_action,
                "custom_prompt": custom_prompt,
                "skip_mark_unread": False,
            }
        )

    return processed_records, newly_seen_ids, updated_pending, summarized_count, pending_count


def _persist_processed_records(
    db: Session,
    user_id: str,
    records: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    saved_items: list[dict[str, Any]] = []
    for rec in records:
        saved = upsert_saved_video_from_youtube(
            db,
            user_id,
            video_id=rec["video_id"],
            url=rec["url"],
            title=rec["title"],
            author=rec["author"],
            duration=rec["duration"],
            lang_label=rec["lang_label"],
            has_transcript=rec["has_transcript"],
            transcript_segments=rec["transcript_segments"],
            transcript_markdown=rec["transcript_markdown"],
            channel_id=rec["channel_id"],
            published_at=rec["published_at"],
            mark_unread=None if rec.get("skip_mark_unread") else True,
        )
        if rec["generated_md"]:
            record_video_analysis(
                saved,
                action=rec["action"],
                markdown=rec["generated_md"],
                model=rec["used_model"],
                prompt=build_video_action_prompt(rec["action"], saved.title, rec["custom_prompt"]),
            )
        saved_items.append(saved_video_json(saved, detail=False))
    return saved_items


async def subscribe_youtube_channel(
    sessions: sessionmaker,
    settings: Settings,
    user_id: str,
    *,
    channel_id: str,
    title: str = "",
    handle: str = "",
    url: str = "",
    thumbnail_url: str = "",
    initial_import_count: int = 1,
    default_action: str = "summarize",
    custom_prompt: str = "",
    exclude_shorts: bool = True,
    model: str | None = None,
) -> dict[str, Any]:
    """Abonne l'utilisateur à une chaîne YouTube et réalise le rattrapage initial (0 à 20 vidéos)."""
    clean_cid = (channel_id or "").strip()
    if not CHANNEL_ID_RE.fullmatch(clean_cid):
        raise HTTPException(422, "Identifiant de chaîne YouTube invalide.")
    clean_action = default_action if default_action in ALLOWED_CHANNEL_ACTIONS else "summarize"
    clean_custom = (custom_prompt or "").strip()[:2000]
    import_limit = max(0, min(MAX_BACKFILL_VIDEOS, int(initial_import_count)))

    feed = await fetch_youtube_channel_feed(clean_cid)
    resolved_title = (title or feed["channel_title"] or clean_cid).strip()[:200]
    resolved_url = (url or feed["channel_url"] or f"https://www.youtube.com/channel/{clean_cid}").strip()[:500]
    entries = list(feed["entries"])

    existing_id: str | None = None
    with sessions() as db:
        existing = db.scalar(
            select(YouTubeChannel).where(
                YouTubeChannel.user_id == user_id,
                YouTubeChannel.channel_id == clean_cid,
            )
        )
        if existing:
            existing.title = resolved_title or existing.title
            if handle:
                existing.handle = handle[:120]
            if resolved_url:
                existing.url = resolved_url
            if thumbnail_url:
                existing.thumbnail_url = thumbnail_url[:500]
            existing.default_action = clean_action
            existing.custom_prompt = clean_custom
            existing.exclude_shorts = bool(exclude_shorts)
            existing.updated_at = now()
            db.commit()
            existing_id = existing.id
            if import_limit == 0:
                channels = list_user_youtube_channels(db, user_id)
                ch_json = next((c for c in channels if c["id"] == existing.id), youtube_channel_json(existing))
                return {"channel": ch_json, "imported_videos": [], "already_subscribed": True}

    if existing_id is not None:
        backfill_res = await backfill_youtube_channel_videos(
            sessions,
            settings,
            user_id,
            channel_db_id=existing_id,
            count=import_limit,
            action=clean_action,
            custom_prompt=clean_custom,
            model=model,
        )
        return {
            "channel": backfill_res["channel"],
            "imported_videos": backfill_res["videos"],
            "already_subscribed": True,
        }

    eligible_entries = [
        e for e in entries if not (exclude_shorts and e.get("is_short_url"))
    ]
    if import_limit > len(eligible_entries):
        supp = await _fetch_channel_videos_tab_supplement(
            clean_cid,
            {e["video_id"] for e in entries},
            limit=import_limit - len(eligible_entries) + 5,
        )
        eligible_entries.extend(supp)

    records, newly_seen, pending_map, _sum_count, _pend_count = await _process_feed_entries(
        settings=settings,
        channel_id=clean_cid,
        default_action=clean_action,
        custom_prompt=clean_custom,
        exclude_shorts=exclude_shorts,
        candidate_entries=eligible_entries if import_limit > 0 else [],
        pending_map={},
        auto_summary_budget=max(MAX_AUTO_SUMMARIES_PER_REFRESH, import_limit),
        max_eligible_count=import_limit if import_limit > 0 else 0,
        model=model,
    )

    processed_ids = set(newly_seen)
    older_ids = [e["video_id"] for e in entries if e["video_id"] not in processed_ids]
    all_seen = _append_seen_ids([], [*newly_seen, *older_ids])
    with sessions() as db:
        created = YouTubeChannel(
            user_id=user_id,
            channel_id=clean_cid,
            title=resolved_title,
            handle=(handle or "")[:120],
            url=resolved_url,
            thumbnail_url=(thumbnail_url or "")[:500],
            default_action=clean_action,
            custom_prompt=clean_custom,
            exclude_shorts=bool(exclude_shorts),
            seen_video_ids=all_seen,
            pending_videos=pending_map,
            last_checked_at=now(),
        )
        db.add(created)
        imported_videos = _persist_processed_records(db, user_id, records)
        db.commit()
        channels = list_user_youtube_channels(db, user_id)
        ch_json = next((c for c in channels if c["id"] == created.id), youtube_channel_json(created))
        return {
            "channel": ch_json,
            "imported_videos": imported_videos,
            "already_subscribed": False,
        }


async def backfill_youtube_channel_videos(
    sessions: sessionmaker,
    settings: Settings,
    user_id: str,
    *,
    channel_db_id: str,
    count: int = 5,
    action: str | None = None,
    custom_prompt: str | None = None,
    model: str | None = None,
) -> dict[str, Any]:
    """Récupère à la demande les X dernières vidéos (1 à 20) d'une chaîne déjà suivie."""
    clean_target = (channel_db_id or "").strip()
    clean_count = max(1, min(MAX_BACKFILL_VIDEOS, int(count)))

    with sessions() as db:
        ch = db.scalar(
            select(YouTubeChannel).where(
                YouTubeChannel.user_id == user_id,
                or_(YouTubeChannel.id == clean_target, YouTubeChannel.channel_id == clean_target),
            )
        )
        if not ch:
            raise HTTPException(404, "Chaîne suivie introuvable.")
        snap = {
            "id": ch.id,
            "channel_id": ch.channel_id,
            "title": ch.title,
            "default_action": ch.default_action or "summarize",
            "custom_prompt": ch.custom_prompt or "",
            "exclude_shorts": bool(ch.exclude_shorts),
            "seen_video_ids": list(ch.seen_video_ids or []),
            "pending_videos": dict(ch.pending_videos or {}),
        }
        existing_rows = list(
            db.execute(
                select(SavedVideo.video_id, SavedVideo.summary_markdown).where(
                    SavedVideo.user_id == user_id,
                )
            ).all()
        )
        already_summarized_ids = {
            str(vid) for vid, summary_md in existing_rows if str(summary_md or "").strip()
        }

    chosen_action = action if (action and action in ALLOWED_CHANNEL_ACTIONS) else snap["default_action"]
    chosen_custom = custom_prompt.strip()[:2000] if custom_prompt is not None else snap["custom_prompt"]

    feed = await fetch_youtube_channel_feed(snap["channel_id"])
    entries = list(feed["entries"])
    eligible_entries = [
        e for e in entries if not (snap["exclude_shorts"] and e.get("is_short_url"))
    ]
    if len(eligible_entries) < clean_count:
        supp = await _fetch_channel_videos_tab_supplement(
            snap["channel_id"],
            {e["video_id"] for e in entries},
            limit=clean_count - len(eligible_entries) + 5,
        )
        eligible_entries.extend(supp)

    records, newly_seen, updated_pending, sum_count, _pend_count = await _process_feed_entries(
        settings=settings,
        channel_id=snap["channel_id"],
        default_action=chosen_action,
        custom_prompt=chosen_custom,
        exclude_shorts=snap["exclude_shorts"],
        candidate_entries=eligible_entries,
        pending_map=snap["pending_videos"],
        auto_summary_budget=clean_count,
        max_eligible_count=clean_count,
        already_summarized_ids=already_summarized_ids,
        model=model,
    )

    with sessions() as db:
        ch_row = db.scalar(
            select(YouTubeChannel).where(
                YouTubeChannel.id == snap["id"],
                YouTubeChannel.user_id == user_id,
            )
        )
        if ch_row:
            ch_row.seen_video_ids = _append_seen_ids(snap["seen_video_ids"], newly_seen)
            ch_row.pending_videos = updated_pending
            ch_row.last_checked_at = now()
        saved_videos = _persist_processed_records(db, user_id, records)
        db.commit()
        channels = list_user_youtube_channels(db, user_id)
        ch_json = next((c for c in channels if c["id"] == snap["id"]), None)

    already_present_count = sum(1 for r in records if r.get("skip_mark_unread"))
    imported_count = len(records) - already_present_count
    return {
        "channel": ch_json,
        "requested_count": clean_count,
        "imported_count": imported_count,
        "already_present_count": already_present_count,
        "summarized_count": sum_count,
        "videos": saved_videos,
        "channels": channels,
    }


async def refresh_youtube_channels(
    sessions: sessionmaker,
    settings: Settings,
    user_id: str,
    *,
    target_channel_id: str | None = None,
    model: str | None = None,
) -> dict[str, Any]:
    """Vérifie les flux RSS des chaînes suivies et importe/résume les nouvelles vidéos détectées."""
    with sessions() as db:
        stmt = select(YouTubeChannel).where(YouTubeChannel.user_id == user_id)
        if target_channel_id:
            clean_target = target_channel_id.strip()
            stmt = stmt.where(
                or_(YouTubeChannel.id == clean_target, YouTubeChannel.channel_id == clean_target)
            )
        targets = list(db.scalars(stmt.order_by(YouTubeChannel.title.asc())))
        if target_channel_id and not targets:
            raise HTTPException(404, "Chaîne suivie introuvable.")
        snapshots = [
            {
                "id": ch.id,
                "channel_id": ch.channel_id,
                "title": ch.title,
                "default_action": ch.default_action or "summarize",
                "custom_prompt": ch.custom_prompt or "",
                "exclude_shorts": bool(ch.exclude_shorts),
                "seen_video_ids": list(ch.seen_video_ids or []),
                "pending_videos": dict(ch.pending_videos or {}),
            }
            for ch in targets
        ]

    all_new_videos: list[dict[str, Any]] = []
    errors: list[dict[str, str]] = []
    total_summarized = 0
    total_pending = 0
    refreshed_count = 0

    for snap in snapshots:
        try:
            feed = await fetch_youtube_channel_feed(snap["channel_id"])
            seen_set = {str(v) for v in snap["seen_video_ids"]}
            pending_map = dict(snap["pending_videos"])
            candidate_entries = [
                e
                for e in feed["entries"]
                if e["video_id"] not in seen_set or e["video_id"] in pending_map
            ]

            records, newly_seen, updated_pending, sum_count, pend_count = await _process_feed_entries(
                settings=settings,
                channel_id=snap["channel_id"],
                default_action=snap["default_action"],
                custom_prompt=snap["custom_prompt"],
                exclude_shorts=snap["exclude_shorts"],
                candidate_entries=candidate_entries,
                pending_map=pending_map,
                auto_summary_budget=MAX_AUTO_SUMMARIES_PER_REFRESH,
                model=model,
            )

            with sessions() as db:
                ch_row = db.scalar(
                    select(YouTubeChannel).where(
                        YouTubeChannel.id == snap["id"],
                        YouTubeChannel.user_id == user_id,
                    )
                )
                if ch_row:
                    ch_row.seen_video_ids = _append_seen_ids(snap["seen_video_ids"], newly_seen)
                    ch_row.pending_videos = updated_pending
                    if feed.get("channel_title") and not ch_row.title:
                        ch_row.title = str(feed["channel_title"])[:200]
                    ch_row.last_checked_at = now()
                saved_batch = _persist_processed_records(db, user_id, records)
                db.commit()

            all_new_videos.extend(saved_batch)
            total_summarized += sum_count
            total_pending += pend_count
            refreshed_count += 1
        except HTTPException as exc:
            if len(snapshots) == 1:
                raise
            errors.append({"channel_id": snap["channel_id"], "title": snap["title"], "detail": str(exc.detail)})
        except Exception as exc:
            _logger.warning("Actualisation chaîne YouTube échouée (%s): %s", snap["channel_id"], exc)
            if len(snapshots) == 1:
                raise HTTPException(502, f"Impossible d'actualiser « {snap['title']} » ({type(exc).__name__}).") from exc
            errors.append({"channel_id": snap["channel_id"], "title": snap["title"], "detail": str(exc)})

    with sessions() as db:
        channels = list_user_youtube_channels(db, user_id)

    return {
        "refreshed_channels": refreshed_count,
        "new_videos_count": len(all_new_videos),
        "summarized_count": total_summarized,
        "pending_transcript_count": total_pending,
        "errors": errors,
        "new_videos": all_new_videos,
        "channels": channels,
    }


async def exec_studio_videos_channel_op(args: Any, ctx: Any, action_cls: Any) -> dict[str, Any]:
    """Exécute les opérations de suivi de chaînes YouTube depuis l'outil tchat `studio_videos`."""
    op = getattr(args, "operation", "")
    if op == "list_channels":
        with ctx.sessions() as db:
            channels = list_user_youtube_channels(db, ctx.user_id)
        act = ctx.record_action(
            action_cls(
                studio="videos",
                action="open",
                title=f"Chaînes YouTube suivies ({len(channels)})",
                subtitle="Ouvrir Mes Vidéos pour consulter vos chaînes et nouveautés",
                cta_label="Ouvrir Mes Vidéos",
                auto_open=args.auto_open,
            )
        )
        return {"channels": channels, "count": len(channels), "ui_action": act}

    if op == "subscribe_channel":
        raw_query = (getattr(args, "channel_query", "") or getattr(args, "youtube_url", "") or getattr(args, "search_query", "")).strip()
        if not raw_query:
            return {"error": "Précisez le nom, le @handle ou l'URL de la chaîne YouTube à suivre."}
        candidates = await resolve_youtube_channel_candidates(ctx.settings, raw_query)
        chosen = candidates[0]
        raw_count = getattr(args, "count", 1)
        init_count = max(0, min(MAX_BACKFILL_VIDEOS, int(raw_count if raw_count is not None else 1)))
        res = await subscribe_youtube_channel(
            ctx.sessions,
            ctx.settings,
            ctx.user_id,
            channel_id=chosen["channel_id"],
            title=chosen["title"],
            handle=chosen["handle"],
            url=chosen["url"],
            thumbnail_url=chosen["thumbnail_url"],
            initial_import_count=init_count,
            default_action=getattr(args, "default_action", "summarize") or "summarize",
            custom_prompt=getattr(args, "custom_prompt", "") or "",
            exclude_shorts=True,
            model=ctx.model,
        )
        imported = res["imported_videos"]
        latest_id = str(imported[0]["id"]) if imported else None
        act = ctx.record_action(
            action_cls(
                studio="videos",
                action="subscribed",
                title=f"Chaîne suivie · {res['channel']['title']}"[:240],
                subtitle=(
                    f"{len(imported)} vidéo(s) importée(s) · Dernière : {imported[0]['title']}"[:280]
                    if imported
                    else "Abonnement enregistré dans Mes Vidéos"
                ),
                cta_label="Ouvrir dans Mes Vidéos",
                resource_id=latest_id,
                auto_open=args.auto_open,
            )
        )
        return {
            "subscribed": True,
            "channel": res["channel"],
            "imported_videos": imported,
            "ui_action": act,
        }

    if op == "backfill_channel":
        target_query = (getattr(args, "channel_query", "") or getattr(args, "search_query", "")).strip()
        if not target_query:
            return {"error": "Précisez le nom ou l'identifiant de la chaîne suivie à rattraper."}
        with ctx.sessions() as db:
            channels = list_user_youtube_channels(db, ctx.user_id)
        if not channels:
            return {"error": "Aucune chaîne YouTube n'est encore suivie."}
        q_low = target_query.lower()
        match = next(
            (
                c
                for c in channels
                if q_low in c["title"].lower()
                or q_low in c["handle"].lower()
                or c["channel_id"] == target_query
            ),
            None,
        )
        if not match:
            return {"error": f"Aucune chaîne suivie ne correspond à « {target_query} ».", "channels": channels}
        req_count = max(1, min(MAX_BACKFILL_VIDEOS, int(getattr(args, "count", 5) or 5)))
        req_action = getattr(args, "default_action", None)
        req_prompt = getattr(args, "custom_prompt", None)
        res = await backfill_youtube_channel_videos(
            ctx.sessions,
            ctx.settings,
            ctx.user_id,
            channel_db_id=match["id"],
            count=req_count,
            action=req_action if req_action and req_action != "summarize" else None,
            custom_prompt=req_prompt if req_prompt else None,
            model=ctx.model,
        )
        vids = res["videos"]
        first_vid = vids[0] if vids else None
        act = ctx.record_action(
            action_cls(
                studio="videos",
                action="backfilled",
                title=f"{res['channel']['title']} · {len(vids)} dernière(s) vidéo(s)"[:240],
                subtitle=f"{res['imported_count']} importée(s), {res['summarized_count']} résumé(s) IA prêt(s)",
                cta_label="Ouvrir dans Mes Vidéos",
                resource_id=str(first_vid["id"]) if first_vid else None,
                auto_open=args.auto_open,
            )
        )
        return {**res, "ui_action": act}

    # refresh_channels
    target_query = (getattr(args, "channel_query", "") or getattr(args, "search_query", "")).strip()
    target_id: str | None = None
    with ctx.sessions() as db:
        channels = list_user_youtube_channels(db, ctx.user_id)
    if not channels:
        return {"refreshed_channels": 0, "new_videos_count": 0, "message": "Aucune chaîne YouTube n'est encore suivie."}
    if target_query:
        q_low = target_query.lower()
        match = next(
            (
                c
                for c in channels
                if q_low in c["title"].lower()
                or q_low in c["handle"].lower()
                or c["channel_id"] == target_query
            ),
            None,
        )
        if not match:
            return {"error": f"Aucune chaîne suivie ne correspond à « {target_query} ».", "channels": channels}
        target_id = match["id"]

    res = await refresh_youtube_channels(
        ctx.sessions,
        ctx.settings,
        ctx.user_id,
        target_channel_id=target_id,
        model=ctx.model,
    )
    new_videos = res["new_videos"]
    first_vid = new_videos[0] if new_videos else None
    act = ctx.record_action(
        action_cls(
            studio="videos",
            action="refreshed",
            title=(
                f"{res['new_videos_count']} nouvelle(s) vidéo(s) · {first_vid['title']}"[:240]
                if first_vid
                else "Chaînes YouTube à jour"
            ),
            subtitle=(
                f"{res['summarized_count']} résumé(s) IA prêt(s) dans Mes Vidéos"
                if first_vid
                else f"{res['refreshed_channels']} chaîne(s) vérifiée(s) — aucune nouvelle sortie"
            ),
            cta_label="Ouvrir dans Mes Vidéos",
            resource_id=str(first_vid["id"]) if first_vid else None,
            auto_open=args.auto_open,
        )
    )
    return {**res, "ui_action": act}
