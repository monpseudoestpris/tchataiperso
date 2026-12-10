"""Deduplication engine for SearXNG blog sources and generated blog cards.

Prevents duplicate articles, wire-service reprints, tracking-URL variants,
and overlapping topics/themes from appearing twice in the same blog edition.
"""

from __future__ import annotations

import re
import unicodedata
from typing import Any
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

_TRACKING_QUERY_PARAMS = {
    "utm_source",
    "utm_medium",
    "utm_campaign",
    "utm_term",
    "utm_content",
    "utm_id",
    "fbclid",
    "gclid",
    "mc_cid",
    "mc_eid",
    "ref",
    "ref_src",
    "source",
    "si",
    "feature",
    "output",
    "amp",
    "oc",
    "rss",
}

_STOPWORDS = {
    # French
    "le", "la", "les", "un", "une", "des", "du", "de", "d", "l", "et", "ou", "en",
    "au", "aux", "a", "dans", "par", "pour", "sur", "avec", "sans", "sous", "vers",
    "chez", "entre", "contre", "apres", "avant", "depuis", "pendant", "selon",
    "ce", "cet", "cette", "ces", "son", "sa", "ses", "leur", "leurs", "nos", "vos",
    "qui", "que", "quoi", "dont", "ou", "qu", "est", "sont", "ete", "etre", "avoir",
    "fait", "font", "faire", "plus", "moins", "tres", "bien", "tout", "tous", "toute",
    "toutes", "autre", "autres", "meme", "aussi", "mais", "donc", "car", "comme",
    "pas", "ne", "ni", "se", "si", "il", "elle", "ils", "elles", "on", "nous", "vous",
    "y", "en", "voici", "voila", "comment", "pourquoi", "quand", "quel", "quelle",
    "quels", "quelles", "nouveau", "nouvelle", "nouveaux", "nouvelles", "dernier",
    "derniere", "derniers", "dernieres", "actualite", "actualites", "article",
    "articles", "analyse", "analyses", "guide", "video", "videos", "edition",
    "monde", "france", "jour", "semaine", "mois", "annee", "ans",
    # English
    "the", "a", "an", "and", "or", "in", "on", "at", "to", "for", "of", "with",
    "by", "from", "as", "is", "are", "was", "were", "be", "been", "being", "has",
    "have", "had", "do", "does", "did", "will", "would", "could", "should", "may",
    "might", "can", "this", "that", "these", "those", "it", "its", "they", "their",
    "them", "we", "our", "you", "your", "he", "she", "his", "her", "not", "no",
    "but", "if", "about", "into", "over", "after", "before", "new", "latest",
    "news", "update", "updates", "review", "reviews", "report", "how", "why",
    "what", "when", "where", "who", "best", "top", "all", "more", "most", "out",
    "up", "down", "now", "here", "official", "full", "watch", "read",
}

_YOUTUBE_ID_RE = re.compile(
    r"(?:youtube\.com/(?:watch\?.*v=|embed/|shorts/|live/)|youtu\.be/)([A-Za-z0-9_-]{11})",
    re.IGNORECASE,
)


def _strip_accents(text: str) -> str:
    decomposed = unicodedata.normalize("NFKD", text or "")
    return "".join(ch for ch in decomposed if not unicodedata.combining(ch))


def canonicalize_url(url: str | None) -> str:
    """Normalize a URL by removing tracking params, amp/mobile prefixes, and normalizing YouTube IDs."""
    raw = (url or "").strip()
    if not raw or raw == "#":
        return ""
    yt_match = _YOUTUBE_ID_RE.search(raw)
    if yt_match:
        return f"yt:{yt_match.group(1)}"
    try:
        parsed = urlsplit(raw)
    except ValueError:
        return raw.lower()
    host = (parsed.hostname or "").lower()
    for prefix in ("www.", "m.", "mobile.", "amp."):
        if host.startswith(prefix):
            host = host[len(prefix):]
    path = re.sub(r"/amp/?$", "", parsed.path or "", flags=re.IGNORECASE).rstrip("/")
    filtered_query = [
        (k.lower(), v)
        for k, v in parse_qsl(parsed.query, keep_blank_values=False)
        if k.lower() not in _TRACKING_QUERY_PARAMS and not k.lower().startswith("utm_")
    ]
    filtered_query.sort()
    query_str = urlencode(filtered_query)
    return urlunsplit((parsed.scheme.lower() or "https", host, path, query_str, ""))


def _tokenize(text: str, extra_stopwords: set[str] | None = None) -> list[str]:
    cleaned = _strip_accents(text).lower()
    raw_tokens = re.findall(r"[a-z0-9]{2,}", cleaned)
    stop = _STOPWORDS if not extra_stopwords else (_STOPWORDS | extra_stopwords)
    return [tok for tok in raw_tokens if tok not in stop and not (tok.isdigit() and len(tok) == 4 and tok.startswith("20"))]


def _bigrams(tokens: list[str]) -> set[tuple[str, str]]:
    if len(tokens) < 2:
        return set()
    return {(tokens[i], tokens[i + 1]) for i in range(len(tokens) - 1)}


def _jaccard(a: set[Any], b: set[Any]) -> float:
    if not a or not b:
        return 0.0
    inter = len(a & b)
    if inter == 0:
        return 0.0
    return inter / len(a | b)


def _overlap_coeff(a: set[Any], b: set[Any]) -> float:
    if not a or not b:
        return 0.0
    denom = min(len(a), len(b))
    if denom == 0:
        return 0.0
    return len(a & b) / denom


def _build_topic_stopwords(topic_prompt: str) -> set[str]:
    """Tokens from the global blog prompt are ignored when checking theme overlap between two articles."""
    if not topic_prompt:
        return set()
    return set(_tokenize(topic_prompt))


def _item_signature(item: dict[str, Any], topic_stopwords: set[str]) -> dict[str, Any]:
    title = str(item.get("title") or "").strip()
    body = str(item.get("content") or item.get("text") or item.get("snippet") or "").strip()
    url = canonicalize_url(str(item.get("video_url") or item.get("url") or ""))
    img_url = canonicalize_url(str(item.get("image_url") or ""))

    title_tokens_all = _tokenize(title)
    title_tokens = [t for t in title_tokens_all if t not in topic_stopwords]
    # Keep full tokens if stripping topic words left almost nothing
    if len(title_tokens) < 2:
        title_tokens = title_tokens_all

    body_tokens = _tokenize(f"{title} {body[:1200]}", extra_stopwords=topic_stopwords)
    if len(body_tokens) < 3:
        body_tokens = _tokenize(f"{title} {body[:1200]}")

    return {
        "url": url,
        "img_url": img_url,
        "title_set": set(title_tokens),
        "title_bigrams": _bigrams(title_tokens),
        "body_set": set(body_tokens),
        "body_bigrams": _bigrams(body_tokens),
    }


def _signatures_collide(sig_a: dict[str, Any], sig_b: dict[str, Any]) -> bool:
    # 1. Same canonical URL or YouTube video ID
    if sig_a["url"] and sig_a["url"] == sig_b["url"]:
        return True

    # 2. High title similarity (same news event covered by two different outlets)
    ta, tb = sig_a["title_set"], sig_b["title_set"]
    if ta and tb:
        title_jaccard = _jaccard(ta, tb)
        title_overlap = _overlap_coeff(ta, tb)
        shared_title_tokens = len(ta & tb)
        if title_jaccard >= 0.48:
            return True
        if shared_title_tokens >= 3 and title_overlap >= 0.65:
            return True
        if shared_title_tokens >= 2 and min(len(ta), len(tb)) <= 3 and title_overlap >= 0.66:
            return True

    # 3. Same specific theme / multi-word topic phrase in titles
    tba, tbb = sig_a["title_bigrams"], sig_b["title_bigrams"]
    if tba and tbb and len(tba & tbb) >= 2:
        return True

    # 4. Content / wire-reprint similarity (same content rewritten or syndicated)
    ba, bb = sig_a["body_set"], sig_b["body_set"]
    if ba and bb:
        body_jaccard = _jaccard(ba, bb)
        if body_jaccard >= 0.40:
            return True
        bba, bbb = sig_a["body_bigrams"], sig_b["body_bigrams"]
        if bba and bbb:
            bigram_overlap = _overlap_coeff(bba, bbb)
            if len(bba & bbb) >= 4 and bigram_overlap >= 0.32:
                return True
        # Cross-signal: moderate title overlap + strong body overlap = same theme
        if ta and tb and len(ta & tb) >= 2 and _overlap_coeff(ba, bb) >= 0.50:
            return True

    return False


def _source_quality_score(source: dict[str, Any]) -> tuple[int, int, int]:
    is_complete = 1 if source.get("is_complete_article") else 0
    has_theme_source = 1 if source.get("theme_source_name") else 0
    body_len = len(str(source.get("content") or source.get("snippet") or ""))
    return (is_complete, has_theme_source, body_len)


def deduplicate_blog_sources(
    sources: list[dict[str, str]],
    topic_prompt: str = "",
) -> list[dict[str, str]]:
    """Remove duplicate SearXNG sources covering the same article, content, or specific theme.

    Preserves the highest-quality representative (complete article / prioritized theme source / richest text).
    """
    if len(sources) <= 1:
        return list(sources)

    topic_stop = _build_topic_stopwords(topic_prompt)
    kept: list[dict[str, str]] = []
    kept_sigs: list[dict[str, Any]] = []

    for src in sources:
        if not isinstance(src, dict):
            continue
        sig = _item_signature(src, topic_stop)
        duplicate_idx: int | None = None
        for idx, existing_sig in enumerate(kept_sigs):
            if _signatures_collide(sig, existing_sig):
                duplicate_idx = idx
                break
        if duplicate_idx is None:
            kept.append(src)
            kept_sigs.append(sig)
        elif _source_quality_score(src) > _source_quality_score(kept[duplicate_idx]):
            kept[duplicate_idx] = src
            kept_sigs[duplicate_idx] = sig

    return kept


def _card_quality_score(card: dict[str, Any]) -> tuple[int, int, int]:
    has_media = 1 if (card.get("image_url") or card.get("video_url")) else 0
    has_url = 1 if (card.get("url") and str(card.get("url")).strip() != "#") else 0
    text_len = len(str(card.get("text") or ""))
    return (has_media, has_url, text_len)


def deduplicate_blog_cards(
    cards: list[dict[str, Any]],
    topic_prompt: str = "",
) -> list[dict[str, Any]]:
    """Remove duplicate or same-theme cards from a generated edition while preserving order."""
    if len(cards) <= 1:
        return list(cards)

    topic_stop = _build_topic_stopwords(topic_prompt)
    kept: list[dict[str, Any]] = []
    kept_sigs: list[dict[str, Any]] = []

    for card in cards:
        if not isinstance(card, dict):
            continue
        sig = _item_signature(card, topic_stop)
        duplicate_idx: int | None = None
        for idx, existing_sig in enumerate(kept_sigs):
            if _signatures_collide(sig, existing_sig):
                duplicate_idx = idx
                break
        if duplicate_idx is None:
            kept.append(card)
            kept_sigs.append(sig)
        elif _card_quality_score(card) > _card_quality_score(kept[duplicate_idx]):
            kept[duplicate_idx] = card
            kept_sigs[duplicate_idx] = sig

    return kept


def is_duplicate_of_existing(
    candidate: dict[str, Any],
    existing_items: list[dict[str, Any]],
    topic_prompt: str = "",
) -> bool:
    """Return True if candidate overlaps in URL, content, or specific theme with any existing item."""
    if not existing_items:
        return False
    topic_stop = _build_topic_stopwords(topic_prompt)
    cand_sig = _item_signature(candidate, topic_stop)
    for item in existing_items:
        if _signatures_collide(cand_sig, _item_signature(item, topic_stop)):
            return True
    return False
