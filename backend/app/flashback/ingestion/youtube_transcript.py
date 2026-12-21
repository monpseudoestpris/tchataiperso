"""Extraction SSRF-safe des métadonnées et sous-titres/transcripts YouTube."""

from __future__ import annotations

from dataclasses import dataclass
import html
import ipaddress
import json
import logging
import re
import urllib.parse
import xml.etree.ElementTree as ET

import httpx

from app.flashback.ingestion.extractors import SectionSlice, parse_youtube_video_id
from app.flashback.ingestion.ssrf_guard import (
    DnsResolver,
    SsrfBlockedError,
    _build_pinned_request,
    _resolve_and_validate_url,
    default_dns_resolver,
)
from app.flashback.models import AnchorLocatorKind

_logger = logging.getLogger("uvicorn.error")

DEFAULT_INNERTUBE_API_KEY = "AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8"
INNERTUBE_URL_TEMPLATE = "https://www.youtube.com/youtubei/v1/player?key={api_token}"
INNERTUBE_ANDROID_CONTEXT: dict[str, object] = {
    "client": {
        "clientName": "ANDROID",
        "clientVersion": "20.10.38",
    }
}
INNERTUBE_WEB_CONTEXT: dict[str, object] = {
    "client": {
        "clientName": "WEB",
        "clientVersion": "2.20250101.00.00",
    }
}
DEFAULT_USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36"
)
YOUTUBE_CONSENT_COOKIE = (
    "CONSENT=YES+cb.20210328-17-p0.fr+FX+478; "
    "SOCS=CAESEwgDEgk0ODEzNzk0MjEaAmZyIAEaBgiA_LyaBg;"
)
MAX_CAPTION_RESPONSE_BYTES = 15 * 1024 * 1024
MAX_HTML_RESPONSE_BYTES = 10 * 1024 * 1024
MAX_DESCRIPTION_CHARS = 2500
_ALLOWED_CAPTION_HOST_SUFFIXES = (
    "youtube.com",
    "youtube-nocookie.com",
    "video.google.com",
)
_REDIRECT_STATUSES = frozenset({301, 302, 303, 307, 308})


@dataclass(frozen=True)
class YoutubeExtractionResult:
    video_id: str
    url: str
    title: str
    author: str
    duration: str
    length_seconds: int
    lang_label: str
    has_transcript: bool
    transcript_segments: int
    thumbnail_url: str
    description: str
    slices: list[SectionSlice]


def extract_innertube_key_from_html(html_text: str) -> str | None:
    """Extrait dynamiquement la clé publique InnerTube depuis le HTML YouTube."""
    if not html_text:
        return None
    patterns = (
        r'"INNERTUBE_API_KEY":\s*"([^"]+)"',
        r'"innertubeApiKey":\s*"([^"]+)"',
        r'INNERTUBE_API_KEY\s*[:=]\s*["\']([^"\']+)["\']',
    )
    for pattern in patterns:
        match = re.search(pattern, html_text)
        if match and match.group(1).strip():
            return match.group(1).strip()
    return None


def extract_player_response_from_html(html_text: str) -> dict[str, object] | None:
    """Extrait l'objet JSON `ytInitialPlayerResponse` d'une page watch/embed YouTube."""
    if not html_text:
        return None
    markers = (
        "var ytInitialPlayerResponse =",
        "ytInitialPlayerResponse =",
        'window["ytInitialPlayerResponse"] =',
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


def format_duration_clock(seconds: int) -> str:
    """Formate une durée en secondes vers `MM:SS` ou `HH:MM:SS`."""
    safe = max(0, int(seconds))
    m, s = divmod(safe, 60)
    h, m = divmod(m, 60)
    if h > 0:
        return f"{h:02d}:{m:02d}:{s:02d}"
    return f"{m:02d}:{s:02d}"


def select_best_caption_track(
    tracks: list[dict[str, object]],
    *,
    preferred_languages: tuple[str, ...] = ("fr", "en"),
) -> dict[str, object] | None:
    """Sélectionne la meilleure piste (langues demandées, manuelle avant ASR)."""
    if not tracks:
        return None

    ordered_langs: list[str] = []
    for lang in (*preferred_languages, "fr", "en"):
        base = (lang or "").strip().lower().split("-", 1)[0]
        if base and base not in ordered_langs:
            ordered_langs.append(base)

    for base in ordered_langs:
        for t in tracks:
            code = str(t.get("languageCode") or "").lower()
            if (code == base or code.startswith(f"{base}-")) and t.get("kind") != "asr":
                return t
        for t in tracks:
            code = str(t.get("languageCode") or "").lower()
            if code == base or code.startswith(f"{base}-"):
                return t

    for t in tracks:
        if t.get("kind") != "asr":
            return t

    return tracks[0]


def _extract_track_label(track: dict[str, object]) -> str:
    name_obj = track.get("name")
    if isinstance(name_obj, dict):
        simple = str(name_obj.get("simpleText") or "").strip()
        if simple:
            return simple
        runs = name_obj.get("runs")
        if isinstance(runs, list) and runs and isinstance(runs[0], dict):
            run_text = str(runs[0].get("text") or "").strip()
            if run_text:
                return run_text
    elif isinstance(name_obj, str) and name_obj.strip():
        return name_obj.strip()
    return str(track.get("languageCode") or "Langue originale")


def _with_query_param(url: str, param_name: str, value: str | None) -> str:
    parts = urllib.parse.urlsplit(url)
    params = [
        (k, v)
        for k, v in urllib.parse.parse_qsl(parts.query, keep_blank_values=True)
        if k != param_name
    ]
    if value is not None:
        params.append((param_name, value))
    return urllib.parse.urlunsplit(
        (parts.scheme, parts.netloc, parts.path, urllib.parse.urlencode(params), parts.fragment)
    )


def _normalize_caption_text(raw: str) -> str:
    if not raw:
        return ""
    unescaped = html.unescape(raw)
    return " ".join(unescaped.split()).strip()


def parse_youtube_captions(raw_text: str) -> list[tuple[float, str]]:
    """Parse les sous-titres YouTube (JSON3, Timedtext XML v3, XML classique) avec garde anti-XXE."""
    cleaned = (raw_text or "").strip()
    if not cleaned:
        return []

    if cleaned.startswith("{"):
        try:
            payload = json.loads(cleaned)
        except (ValueError, json.JSONDecodeError):
            payload = None
        if isinstance(payload, dict) and isinstance(payload.get("events"), list):
            segments: list[tuple[float, str]] = []
            for ev in payload["events"]:
                if not isinstance(ev, dict):
                    continue
                segs = ev.get("segs")
                if not isinstance(segs, list):
                    continue
                raw_seg_text = "".join(
                    str(seg.get("utf8") or "")
                    for seg in segs
                    if isinstance(seg, dict)
                )
                text_content = _normalize_caption_text(raw_seg_text)
                if not text_content:
                    continue
                try:
                    start = float(ev.get("tStartMs", 0)) / 1000.0
                except (TypeError, ValueError):
                    start = 0.0
                segments.append((max(0.0, start), text_content))
            return segments

    upper_head = cleaned[:4096].upper()
    if "<!DOCTYPE" in upper_head or "<!ENTITY" in upper_head:
        raise SsrfBlockedError("Entités XML externes ou DOCTYPE interdits dans les sous-titres.")

    try:
        root = ET.fromstring(cleaned)
    except ET.ParseError:
        return []

    p_nodes = root.findall(".//p")
    if p_nodes:
        segments = []
        for node in p_nodes:
            raw_t = node.attrib.get("t")
            raw_start = node.attrib.get("start")
            try:
                if raw_t is not None:
                    start = float(raw_t) / 1000.0
                elif raw_start is not None:
                    start = float(raw_start)
                else:
                    start = 0.0
            except (TypeError, ValueError):
                start = 0.0
            text_content = _normalize_caption_text("".join(node.itertext()))
            if text_content:
                segments.append((max(0.0, start), text_content))
        if segments:
            return segments

    text_nodes = root.findall(".//text")
    iter_nodes = text_nodes if text_nodes else list(root)
    segments = []
    for node in iter_nodes:
        try:
            start = float(node.attrib.get("start", 0))
        except (TypeError, ValueError):
            start = 0.0
        text_content = _normalize_caption_text("".join(node.itertext()))
        if text_content:
            segments.append((max(0.0, start), text_content))
    return segments


def _assert_youtube_caption_host(url: str) -> None:
    parsed = urllib.parse.urlparse(url.strip())
    host = (parsed.hostname or "").strip().lower().rstrip(".")
    if not host:
        raise SsrfBlockedError("URL de sous-titres YouTube sans hôte.")
    try:
        ipaddress.ip_address(host)
        raise SsrfBlockedError("Adresse IP littérale interdite pour une piste de sous-titres.")
    except ValueError:
        pass
    if not any(
        host == suffix or host.endswith(f".{suffix}")
        for suffix in _ALLOWED_CAPTION_HOST_SUFFIXES
    ):
        raise SsrfBlockedError(
            f"Hôte de sous-titres non autorisé ({host}) bloqué par la politique anti-SSRF."
        )


def _safe_youtube_request(
    client: httpx.Client,
    method: str,
    url: str,
    *,
    headers: dict[str, str],
    json_body: dict[str, object] | None = None,
    max_bytes: int = MAX_HTML_RESPONSE_BYTES,
    dns_resolver: DnsResolver = default_dns_resolver,
    pin_ip: bool = True,
) -> tuple[int, str, bytes]:
    """Exécute GET ou POST avec validation anti-SSRF par saut et épinglage IP."""
    target = _resolve_and_validate_url(url, dns_resolver=dns_resolver)
    max_redirects = 4
    current_method = method
    current_json = json_body

    for _hop in range(max_redirects + 1):
        if pin_ip:
            req_url, pinned_headers, extensions = _build_pinned_request(target)
            merged_headers = {**headers, **pinned_headers}
        else:
            req_url = target.url
            merged_headers = dict(headers)
            extensions = {}

        with client.stream(
            current_method,
            req_url,
            headers=merged_headers,
            json=current_json,
            extensions=extensions,
            follow_redirects=False,
        ) as resp:
            if resp.status_code in _REDIRECT_STATUSES:
                location = resp.headers.get("location", "").strip()
                if not location:
                    raise SsrfBlockedError("Redirection YouTube sans en-tête Location.")
                next_url = urllib.parse.urljoin(target.url, location)
                target = _resolve_and_validate_url(next_url, dns_resolver=dns_resolver)
                if resp.status_code in {301, 302, 303}:
                    current_method = "GET"
                    current_json = None
                continue

            chunks: list[bytes] = []
            total = 0
            for piece in resp.iter_bytes(chunk_size=32 * 1024):
                total += len(piece)
                if total > max_bytes:
                    raise SsrfBlockedError(
                        f"Réponse YouTube dépassant la limite de {max_bytes} octets."
                    )
                chunks.append(piece)

            return resp.status_code, target.url, b"".join(chunks)

    raise SsrfBlockedError("Trop de redirections HTTP YouTube.")


def group_transcript_slices(
    segments: list[tuple[float, str]],
    *,
    title: str,
    author: str,
    watch_url: str,
    duration: str,
    lang_label: str,
    description: str,
) -> list[SectionSlice]:
    """Regroupe les segments sous-titres en `SectionSlice` horodatés + métadonnées vidéo."""
    header_lines = [
        f"# {title}",
        f"**Chaîne :** [{author}]({watch_url}) · **Durée :** `{duration}` · **Sous-titres :** {lang_label}",
        f"**Lien vidéo :** {watch_url}",
    ]
    if description:
        short_desc = description[:MAX_DESCRIPTION_CHARS].replace("\n", " ")
        ellipsis = "…" if len(description) > MAX_DESCRIPTION_CHARS else ""
        header_lines.append(f"\n> **Description :** {short_desc}{ellipsis}")
    header_md = "\n\n".join(header_lines)

    if not segments:
        empty_note = (
            f"{header_md}\n\n---\n\n"
            "*(Aucun sous-titre ni transcription textuelle n'est publié par l'auteur sur cette vidéo. "
            "Les métadonnées et la description ci-dessus restent disponibles dans le cours.)*"
        )
        return [
            SectionSlice(
                section_number=0,
                locator_kind=AnchorLocatorKind.AUDIO_TIMESTAMP.value,
                markdown=empty_note,
            )
        ]

    paragraphs: list[tuple[int, str]] = []
    cur_start: float = 0.0
    cur_words: list[str] = []

    for start_sec, text in segments:
        clean = text.strip()
        if not clean:
            continue
        if not cur_words:
            cur_start = start_sec
        cur_words.append(clean)
        if (start_sec - cur_start >= 22.0) or clean.endswith((".", "!", "?")):
            stamp = format_duration_clock(int(cur_start))
            paragraphs.append((int(cur_start), f"[{stamp}] {' '.join(cur_words).strip()}"))
            cur_words = []

    if cur_words:
        stamp = format_duration_clock(int(cur_start))
        paragraphs.append((int(cur_start), f"[{stamp}] {' '.join(cur_words).strip()}"))

    if not paragraphs:
        return [
            SectionSlice(
                section_number=0,
                locator_kind=AnchorLocatorKind.AUDIO_TIMESTAMP.value,
                markdown=header_md,
            )
        ]

    slices: list[SectionSlice] = []
    bucket_start: int = paragraphs[0][0]
    bucket_lines: list[str] = [f"{header_md}\n\n---\n\n### Transcription horodatée ({lang_label})"]
    bucket_chars = 0

    for sec, para in paragraphs:
        if bucket_chars >= 1100 and len(bucket_lines) > 1:
            slices.append(
                SectionSlice(
                    section_number=bucket_start,
                    locator_kind=AnchorLocatorKind.AUDIO_TIMESTAMP.value,
                    markdown="\n\n".join(bucket_lines),
                )
            )
            bucket_start = sec
            bucket_lines = []
            bucket_chars = 0
        bucket_lines.append(para)
        bucket_chars += len(para)

    if bucket_lines:
        slices.append(
            SectionSlice(
                section_number=bucket_start,
                locator_kind=AnchorLocatorKind.AUDIO_TIMESTAMP.value,
                markdown="\n\n".join(bucket_lines),
            )
        )

    return slices


def _extract_caption_tracks(player_data: dict[str, object]) -> list[dict[str, object]]:
    captions = player_data.get("captions")
    if not isinstance(captions, dict):
        return []
    renderer = captions.get("playerCaptionsTracklistRenderer")
    if not isinstance(renderer, dict):
        return []
    raw_tracks = renderer.get("captionTracks")
    if not isinstance(raw_tracks, list):
        return []
    return [item for item in raw_tracks if isinstance(item, dict)]


def _extract_video_details(player_data: dict[str, object]) -> dict[str, object]:
    raw_details = player_data.get("videoDetails")
    return raw_details if isinstance(raw_details, dict) else {}


def fetch_youtube_transcript_slices(
    video_url: str,
    *,
    native_language: str = "fr",
    target_language: str | None = None,
    dns_resolver: DnsResolver = default_dns_resolver,
    http_client: httpx.Client | None = None,
) -> YoutubeExtractionResult:
    """Récupère titre, métadonnées et sous-titres horodatés YouTube (SSRF-safe)."""
    from ...offline_mode import assert_online_provider

    assert_online_provider(None, "l'importation de transcription YouTube")
    vid = parse_youtube_video_id(video_url)
    watch_url = f"https://www.youtube.com/watch?v={vid}"
    thumb_url = f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg"

    preferred: list[str] = []
    for candidate in (target_language, native_language, "fr", "en"):
        if candidate:
            base = candidate.strip().lower().split("-", 1)[0]
            if base and base not in preferred:
                preferred.append(base)
    preferred_tuple = tuple(preferred) if preferred else ("fr", "en")

    lang_header = f"{native_language}-FR,{native_language};q=0.9,en-US;q=0.8,en;q=0.7"
    base_headers = {
        "User-Agent": DEFAULT_USER_AGENT,
        "Accept-Language": lang_header,
        "Cookie": YOUTUBE_CONSENT_COOKIE,
    }

    pin_ip = http_client is None
    timeout = httpx.Timeout(20.0, connect=8.0)

    def _run_with_client(client: httpx.Client) -> YoutubeExtractionResult:
        watch_html = ""
        innertube_token: str | None = None

        for probe_url in (watch_url, f"https://www.youtube.com/embed/{vid}"):
            try:
                status_code, _, body = _safe_youtube_request(
                    client,
                    "GET",
                    probe_url,
                    headers=base_headers,
                    max_bytes=MAX_HTML_RESPONSE_BYTES,
                    dns_resolver=dns_resolver,
                    pin_ip=pin_ip,
                )
                if status_code == 200 and body:
                    text = body.decode("utf-8", errors="replace")
                    if "/watch" in probe_url and not watch_html:
                        watch_html = text
                    found_token = extract_innertube_key_from_html(text)
                    if found_token:
                        innertube_token = found_token
                        break
            except SsrfBlockedError:
                raise
            except (httpx.HTTPError, ValueError) as exc:
                _logger.debug("Requête probe YouTube %s échouée: %s", probe_url, exc)

        resolved_token = innertube_token or DEFAULT_INNERTUBE_API_KEY
        inner_url = INNERTUBE_URL_TEMPLATE.format(api_token=resolved_token)

        video_details: dict[str, object] = {}
        caption_tracks: list[dict[str, object]] = []

        try:
            st, _, raw = _safe_youtube_request(
                client,
                "POST",
                inner_url,
                headers={**base_headers, "Content-Type": "application/json"},
                json_body={"context": INNERTUBE_ANDROID_CONTEXT, "videoId": vid},
                max_bytes=MAX_HTML_RESPONSE_BYTES,
                dns_resolver=dns_resolver,
                pin_ip=pin_ip,
            )
            if st == 200 and raw:
                inner_data = json.loads(raw.decode("utf-8", errors="replace"))
                if isinstance(inner_data, dict):
                    video_details = _extract_video_details(inner_data)
                    caption_tracks = _extract_caption_tracks(inner_data)
        except SsrfBlockedError:
            raise
        except (httpx.HTTPError, ValueError) as exc:
            _logger.debug("InnerTube ANDROID échoué pour %s: %s", vid, exc)

        if (not caption_tracks or not video_details) and watch_html:
            watch_player = extract_player_response_from_html(watch_html)
            if watch_player:
                if not video_details:
                    video_details = _extract_video_details(watch_player)
                if not caption_tracks:
                    caption_tracks = _extract_caption_tracks(watch_player)

        if not caption_tracks:
            try:
                st_web, _, raw_web = _safe_youtube_request(
                    client,
                    "POST",
                    inner_url,
                    headers={**base_headers, "Content-Type": "application/json"},
                    json_body={"context": INNERTUBE_WEB_CONTEXT, "videoId": vid},
                    max_bytes=MAX_HTML_RESPONSE_BYTES,
                    dns_resolver=dns_resolver,
                    pin_ip=pin_ip,
                )
                if st_web == 200 and raw_web:
                    web_data = json.loads(raw_web.decode("utf-8", errors="replace"))
                    if isinstance(web_data, dict):
                        if not video_details:
                            video_details = _extract_video_details(web_data)
                        caption_tracks = _extract_caption_tracks(web_data)
            except SsrfBlockedError:
                raise
            except (httpx.HTTPError, ValueError) as exc:
                _logger.debug("InnerTube WEB échoué pour %s: %s", vid, exc)

        title = str(video_details.get("title") or "").strip() or f"Vidéo YouTube ({vid})"
        author = str(video_details.get("author") or "").strip() or "YouTube"
        raw_len = video_details.get("lengthSeconds")
        try:
            length_sec = int(str(raw_len)) if raw_len is not None else 0
        except (TypeError, ValueError):
            length_sec = 0
        duration_str = format_duration_clock(length_sec) if length_sec > 0 else "Inconnue"
        description = str(video_details.get("shortDescription") or "").strip()

        chosen_track = select_best_caption_track(
            caption_tracks,
            preferred_languages=preferred_tuple,
        )
        segments: list[tuple[float, str]] = []
        lang_label = "Aucun sous-titre publié"

        if chosen_track and chosen_track.get("baseUrl"):
            raw_base_url = str(chosen_track["baseUrl"]).strip()
            _assert_youtube_caption_host(raw_base_url)

            track_name = _extract_track_label(chosen_track)
            is_asr = chosen_track.get("kind") == "asr"
            lang_label = f"{track_name} (généré automatiquement)" if is_asr else track_name

            candidate_urls: list[str] = []
            for cand in (
                _with_query_param(raw_base_url, "fmt", None),
                _with_query_param(raw_base_url, "fmt", "json3"),
                _with_query_param(raw_base_url, "fmt", "srv3"),
            ):
                if cand not in candidate_urls:
                    candidate_urls.append(cand)

            for sub_url in candidate_urls:
                try:
                    _assert_youtube_caption_host(sub_url)
                    sub_st, _, sub_raw = _safe_youtube_request(
                        client,
                        "GET",
                        sub_url,
                        headers=base_headers,
                        max_bytes=MAX_CAPTION_RESPONSE_BYTES,
                        dns_resolver=dns_resolver,
                        pin_ip=pin_ip,
                    )
                    if sub_st != 200 or not sub_raw:
                        continue
                    parsed = parse_youtube_captions(sub_raw.decode("utf-8", errors="replace"))
                    if parsed:
                        segments = parsed
                        break
                except SsrfBlockedError:
                    raise
                except (httpx.HTTPError, ValueError) as exc:
                    _logger.debug("Échec lecture sous-titres %s (%s): %s", vid, sub_url[:70], exc)

        slices = group_transcript_slices(
            segments,
            title=title,
            author=author,
            watch_url=watch_url,
            duration=duration_str,
            lang_label=lang_label,
            description=description,
        )
        return YoutubeExtractionResult(
            video_id=vid,
            url=watch_url,
            title=title[:200],
            author=author[:120],
            duration=duration_str,
            length_seconds=length_sec,
            lang_label=lang_label,
            has_transcript=bool(segments),
            transcript_segments=len(segments),
            thumbnail_url=thumb_url,
            description=description[:MAX_DESCRIPTION_CHARS],
            slices=slices,
        )

    if http_client is not None:
        return _run_with_client(http_client)

    with httpx.Client(timeout=timeout, follow_redirects=False) as owned_client:
        return _run_with_client(owned_client)
