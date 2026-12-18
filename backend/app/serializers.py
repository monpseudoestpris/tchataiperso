import json
import re
import unicodedata
from datetime import timezone

from .blog import parse_cards_from_content, parse_trends_from_content
from .finance_reports import count_report_pages, extract_markdown_tables
from .user_modules import normalize_disabled_modules
from .models import (
    AgentPersona,
    AgentTeam,
    Attachment,
    Blog,
    BlogPost,
    Conversation,
    DeepSearchReport,
    FinanceCustomIndicator,
    FinanceQuarterlyReport,
    FinanceStockMoat,
    FinanceStockNews,
    FinanceWatchlist,
    FinanceWatchlistItem,
    GeneratedImage,
    GeneratedSound,
    LearnReport,
    Message,
    Presentation,
    PresentationSlide,
    Skill,
    TopicEvent,
    TopicMemory,
    TopicResource,
    TopicSpace,
    User,
    VisualDocument,
    WebPage,
    WebPageVersion,
)


MAX_SKILL_COUNT = 100
MAX_SKILL_CONTEXT_CHARS = 12000
MAX_GENERATED_IMAGES = 200
IMAGE_ASPECT_RATIOS = {"1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3"}
MAX_GENERATED_SOUNDS = 200
SOUND_OUTPUT_FORMATS = [
    {"id": "mp3_48000_192", "name": "MP3 48 kHz (192 kbps — Studio Vertex AI)", "mime": "audio/mpeg", "ext": "mp3"},
    {"id": "mp3_44100_128", "name": "MP3 44.1 kHz (128 kbps — Standard)", "mime": "audio/mpeg", "ext": "mp3"},
    {"id": "mp3_44100_192", "name": "MP3 44.1 kHz (192 kbps — Haute fidélité)", "mime": "audio/mpeg", "ext": "mp3"},
    {"id": "mp3_44100_96", "name": "MP3 44.1 kHz (96 kbps — Léger)", "mime": "audio/mpeg", "ext": "mp3"},
    {"id": "mp3_44100_64", "name": "MP3 44.1 kHz (64 kbps — Ultra léger)", "mime": "audio/mpeg", "ext": "mp3"},
    {"id": "wav_48000", "name": "WAV 48 kHz Stéréo (Non compressé — Lyria)", "mime": "audio/wav", "ext": "wav"},
    {"id": "wav_24000", "name": "WAV 24 kHz (Studio Voix — Gemini TTS / Chirp 3)", "mime": "audio/wav", "ext": "wav"},
    {"id": "pcm_44100", "name": "WAV / PCM 44.1 kHz (Non compressé — ElevenLabs)", "mime": "audio/wav", "ext": "wav"},
]


from .base_prompt import BASE_USER_PROMPT


def stamp(value) -> str:
    return value.replace(tzinfo=value.tzinfo or timezone.utc).isoformat()


def user_json(user: User) -> dict:
    effective_prompt = (getattr(user, "system_prompt", "") or "").strip() or BASE_USER_PROMPT
    return {
        "id": user.id,
        "username": user.username,
        "is_admin": user.is_admin,
        "family_group_id": user.family_group_id,
        "family_group_name": user.family_group.name if user.family_group else None,
        "system_prompt": effective_prompt,
        "prompt_cache_enabled": getattr(user, "prompt_cache_enabled", True),
        "auto_memory_enabled": getattr(user, "auto_memory_enabled", True),
        "default_voice": getattr(user, "default_voice", None),
        "disabled_modules": normalize_disabled_modules(getattr(user, "disabled_modules", None)),
    }


def attachment_json(item: Attachment) -> dict:
    url_source = item.extraction.get("url") if isinstance(item.extraction, dict) else None
    finance_meta = None
    youtube_meta = None
    if isinstance(item.extraction, dict) and item.extraction.get("model") in ("yahoo-finance", "eod-historical-data"):
        finance_meta = {
            k: item.extraction.get(k)
            for k in ("symbol", "short_name", "long_name", "price", "currency", "change_percent", "exchange", "url",
                      "provider", "source_label", "eod_bars", "financial_stats")
            if item.extraction.get(k) is not None
        }
    elif isinstance(item.extraction, dict) and item.extraction.get("model") == "youtube-transcript":
        youtube_meta = {
            k: item.extraction.get(k)
            for k in (
                "video_id",
                "author",
                "duration",
                "lang_label",
                "has_transcript",
                "transcript_segments",
                "transcript_chars",
                "saved_video_id",
            )
            if item.extraction.get(k) is not None
        }
    analysis_mode = "local"
    if isinstance(item.extraction, dict):
        pages = item.extraction.get("pages") or []
        first_page = pages[0] if pages else {}
        if first_page.get("method") == "vision" or "vision" in str(item.extraction.get("model", "")).lower():
            analysis_mode = "vision"
        elif first_page.get("method") in ("ocr", "mistral-ocr") or "ocr" in str(item.extraction.get("model", "")).lower():
            analysis_mode = "ocr"
        elif item.extraction.get("model") in ("yahoo-finance", "eod-historical-data"):
            analysis_mode = "finance"
    elif item.mime_type.startswith("image/"):
        analysis_mode = "vision"
    return {
        "id": item.id,
        "filename": item.filename,
        "mime_type": item.mime_type,
        "size": item.size,
        "url": f"/api/attachments/{item.id}/file",
        "created_at": stamp(item.created_at),
        "extracted_chars": len(item.extracted_text),
        "has_extraction": bool(item.extraction),
        "page_count": len(item.extraction["pages"]) if item.extraction and "pages" in item.extraction else 0,
        "source_url": url_source,
        "finance_meta": finance_meta,
        "youtube_meta": youtube_meta,
        "analysis_mode": analysis_mode,
    }


def generated_image_json(item: GeneratedImage) -> dict:
    return {
        "id": item.id,
        "prompt": item.prompt,
        "aspect_ratio": item.aspect_ratio,
        "filename": item.filename,
        "mime_type": item.mime_type,
        "size": item.size,
        "url": f"/api/images/{item.id}/file",
        "download_url": f"/api/images/{item.id}/file?download=1",
        "created_at": stamp(item.created_at),
    }


from .google_audio_vertex import ELEVEN_MUSIC_MODELS, GOOGLE_MUSIC_MODELS, is_google_audio_model

MUSIC_MODELS = [
    {"id": m["id"], "name": m["name"], "badge": m["badge"], "provider": m["provider"]}
    for m in (*GOOGLE_MUSIC_MODELS, *ELEVEN_MUSIC_MODELS)
]


def _parse_sound_metadata(raw_json: str | None) -> dict:
    if not raw_json or not isinstance(raw_json, str):
        return {}
    try:
        import json as _json_mod
        parsed = _json_mod.loads(raw_json)
        return parsed if isinstance(parsed, dict) else {}
    except ValueError:
        return {}


def generated_sound_json(item: GeneratedSound) -> dict:
    metadata = _parse_sound_metadata(getattr(item, "metadata_json", None))
    model_id = getattr(item, "model_id", None)
    sound_type = getattr(item, "sound_type", "sound_effect") or "sound_effect"
    provider = metadata.get("provider") or (
        "google_vertex" if (sound_type == "voice" or is_google_audio_model(model_id)) else "elevenlabs"
    )
    return {
        "id": item.id,
        "sound_type": sound_type,
        "prompt": item.prompt,
        "duration_seconds": item.duration_seconds,
        "prompt_influence": item.prompt_influence,
        "output_format": item.output_format,
        "loop": bool(item.loop),
        "instrumental": getattr(item, "instrumental", None),
        "model_id": model_id,
        "provider": provider,
        "metadata": metadata,
        "filename": item.filename,
        "mime_type": item.mime_type,
        "size": item.size,
        "url": f"/api/sounds/{item.id}/file",
        "download_url": f"/api/sounds/{item.id}/file?download=1",
        "created_at": stamp(item.created_at),
    }


def message_json(item: Message) -> dict:
    reports = getattr(item, "deep_search_reports", None)
    report_id = reports[0].id if reports else None
    learn_reports = getattr(item, "learn_reports", None)
    learn_report_id = learn_reports[0].id if learn_reports else None
    return {
        "id": item.id,
        "role": item.role,
        "content": item.content,
        "created_at": stamp(item.created_at),
        "attachments": [attachment_json(value) for value in item.attachments],
        "sources": item.sources,
        "deep_search_report_id": report_id,
        "learn_report_id": learn_report_id,
    }


def deep_search_report_json(item: DeepSearchReport, include_html: bool = False) -> dict:
    data = {
        "id": item.id,
        "user_id": item.user_id,
        "conversation_id": item.conversation_id,
        "message_id": item.message_id,
        "title": item.title,
        "topic": item.topic,
        "markdown_content": item.markdown_content,
        "sources": item.sources or [],
        "sources_count": len(item.sources or []),
        "created_at": stamp(item.created_at),
        "html_url": f"/api/deep-search/reports/{item.id}/html",
        "pdf_url": f"/api/deep-search/reports/{item.id}/html?pdf=1",
        "download_url": f"/api/deep-search/reports/{item.id}/html?download=1",
    }
    if include_html:
        data["html_content"] = item.html_content
    return data


def learn_report_json(item: LearnReport, include_html: bool = False) -> dict:
    from app.learn_html import parse_flashcards, parse_quiz
    data = {
        "id": item.id,
        "user_id": item.user_id,
        "conversation_id": item.conversation_id,
        "message_id": item.message_id,
        "title": item.title,
        "topic": item.topic,
        "markdown_content": item.markdown_content,
        "sources": item.sources or [],
        "sources_count": len(item.sources or []),
        "created_at": stamp(item.created_at),
        "html_url": f"/api/learn/reports/{item.id}/html",
        "pdf_url": f"/api/learn/reports/{item.id}/html?pdf=1",
        "download_url": f"/api/learn/reports/{item.id}/html?download=1",
        "flashcards": parse_flashcards(item.markdown_content, item.topic),
        "quiz": parse_quiz(item.markdown_content, item.topic),
    }
    if include_html:
        data["html_content"] = item.html_content
    return data


def skill_json(item: Skill) -> dict:
    return {
        "id": item.id,
        "name": item.name,
        "prompt": item.prompt,
        "creativity": getattr(item, "creativity", None),
        "sampling_params": getattr(item, "sampling_params", None),
        "created_at": stamp(item.created_at),
        "updated_at": stamp(item.updated_at),
    }


def blog_post_json(item: BlogPost) -> dict:
    cards = parse_cards_from_content(item.content)
    trends = parse_trends_from_content(item.content)
    return {
        "id": item.id,
        "blog_id": item.blog_id,
        "title": item.title,
        "summary": item.summary,
        "trends": trends,
        "content": item.content,
        "cards": cards,
        "sources": item.sources or [],
        "created_at": stamp(item.created_at),
    }


def blog_json(item: Blog, include_posts: bool = False) -> dict:
    posts = item.posts or []
    latest = posts[0] if posts else None
    result = {
        "id": item.id,
        "title": item.title,
        "prompt": item.prompt,
        "auto_refresh": item.auto_refresh,
        "theme": getattr(item, "theme", None) or "sunset",
        "topic_category": getattr(item, "topic_category", None) or "general",
        "categories": getattr(item, "categories", None) or ["news"],
        "design_config": getattr(item, "design_config", None) if isinstance(getattr(item, "design_config", None), dict) else {},
        "created_at": stamp(item.created_at),
        "updated_at": stamp(item.updated_at),
        "posts_count": len(posts),
        "latest_post": {
            "id": latest.id,
            "title": latest.title,
            "summary": latest.summary,
            "created_at": stamp(latest.created_at),
        } if latest else None,
    }
    if include_posts:
        result["posts"] = [blog_post_json(p) for p in posts]
    return result


def visual_doc_json(item: VisualDocument, detail: bool = False, app_data_dir=None) -> dict:
    from .visual_doc_profiles import (
        get_visual_doc_category_spec,
        get_visual_doc_language_spec,
        normalize_visual_doc_category,
        normalize_visual_doc_language,
    )
    from .visual_documents import resolve_visual_doc_asset

    from .visual_doc_youtube import extract_primary_youtube_meta

    cat_id = normalize_visual_doc_category(getattr(item, "doc_category", None))
    cat_spec = get_visual_doc_category_spec(cat_id)
    lang_id = normalize_visual_doc_language(getattr(item, "work_language", None))
    lang_spec = get_visual_doc_language_spec(lang_id)
    raw_links = item.external_links if isinstance(getattr(item, "external_links", None), list) else []
    source_type_val = item.source_type or "pdf"
    primary_yt = (
        extract_primary_youtube_meta(item.pages_meta if isinstance(item.pages_meta, list) else None)
        if source_type_val == "youtube"
        else None
    )
    has_custom_cover = False
    cover_url: str | None = (
        f"/api/docs/{item.slug}/page_1.webp"
        if source_type_val != "youtube" and (item.page_count or 0) > 0
        else None
    )
    if app_data_dir is not None and resolve_visual_doc_asset(app_data_dir, item.id, "cover.webp") is not None:
        has_custom_cover = True
        ts = int(item.updated_at.timestamp()) if getattr(item, "updated_at", None) else 1
        cover_url = f"/api/docs/{item.slug}/cover.webp?v={ts}"

    youtube_links = [
        {
            "id": str(l.get("id") or ""),
            "title": str(l.get("title") or l.get("domain") or "Vidéo YouTube"),
            "video_id": str(l.get("video_id") or ""),
            "url": str(l.get("url") or f"https://www.youtube.com/watch?v={l.get('video_id')}"),
            "duration": l.get("duration"),
        }
        for l in raw_links
        if isinstance(l, dict) and l.get("link_type") == "youtube" and l.get("video_id")
    ]

    supplementary_docs = [
        {
            "id": str(l.get("id") or ""),
            "title": str(l.get("title") or l.get("filename") or ""),
            "asset_prefix": str(l.get("asset_prefix") or ""),
            "page_count": int(l.get("page_count") or 0),
        }
        for l in raw_links
        if isinstance(l, dict) and l.get("link_type") == "document" and l.get("asset_prefix")
    ]

    data = {
        "id": item.id,
        "slug": item.slug,
        "title": item.title,
        "filename": item.filename,
        "source_type": source_type_val,
        "youtube_video_id": primary_yt["video_id"] if primary_yt else None,
        "youtube_url": primary_yt["url"] if primary_yt else None,
        "youtube_author": primary_yt["author"] if primary_yt else None,
        "youtube_duration": primary_yt["duration"] if primary_yt else None,
        "youtube_links": youtube_links,
        "doc_category": cat_id,
        "doc_category_label": cat_spec["short_label"],
        "work_language": lang_id,
        "work_language_label": lang_spec["label"],
        "forum_label": cat_spec["forum_label"],
        "ocr_model": item.ocr_model or "",
        "vision_enriched": bool(item.vision_enriched),
        "vision_mode": getattr(item, "vision_mode", "smart") or "smart",
        "ingest_status": getattr(item, "ingest_status", "ready") or "ready",
        "ingest_stage": getattr(item, "ingest_stage", "") or "",
        "ingest_done": int(getattr(item, "ingest_done", 0) or 0),
        "ingest_total": int(getattr(item, "ingest_total", 0) or 0),
        "ingest_error": getattr(item, "ingest_error", "") or "",
        "page_count": int(item.page_count or 0),
        "figure_count": int(item.figure_count or 0),
        "link_count": len(raw_links),
        "supplementary_docs": supplementary_docs,
        "has_custom_cover": has_custom_cover,
        "cover_url": cover_url,
        "compiled_chars": len(item.compiled_markdown or ""),
        "warnings": item.warnings if isinstance(item.warnings, list) else [],
        "created_at": stamp(item.created_at),
        "updated_at": stamp(item.updated_at),
    }
    if detail:
        data["compiled_markdown"] = item.compiled_markdown or ""
        data["pages"] = item.pages_meta if isinstance(item.pages_meta, list) else []
        data["toc_index"] = item.toc_index if isinstance(getattr(item, "toc_index", None), list) else []
        data["external_links"] = raw_links
    return data


def conversation_json(item: Conversation, detail: bool = False) -> dict:
    raw_keywords = item.keywords if isinstance(item.keywords, list) else []
    keywords = [str(k).strip() for k in raw_keywords if isinstance(k, str) and str(k).strip()][:5]
    visual_docs = [visual_doc_json(doc, detail=False) for doc in getattr(item, "visual_docs", []) or []]
    result = {
        "id": item.id,
        "title": item.title,
        "model": item.model,
        "theme": (item.theme or "").strip(),
        "keywords": keywords,
        "topic_space_id": getattr(item, "topic_space_id", None),
        "is_pinned": bool(getattr(item, "is_pinned", False)),
        "creativity": getattr(item, "creativity", None),
        "sampling_params": getattr(item, "sampling_params", None),
        "created_at": stamp(item.created_at),
        "updated_at": stamp(item.updated_at),
        "summary": item.summary,
        "visual_docs": visual_docs,
    }
    if detail:
        result["messages"] = [message_json(message) for message in item.messages]
        result["skills"] = [skill_json(link.skill) for link in item.skill_links]
    return result


def topic_memory_json(item: TopicMemory) -> dict:
    return {
        "id": item.id,
        "topic_space_id": item.topic_space_id,
        "fact": item.fact,
        "category": item.category,
        "status": item.status,
        "confidence": item.confidence,
        "source_message_id": item.source_message_id,
        "user_verified": item.user_verified,
        "is_archived": item.is_archived,
        "created_at": stamp(item.created_at),
        "updated_at": stamp(item.updated_at),
    }


def topic_event_json(item: TopicEvent) -> dict:
    return {
        "id": item.id,
        "topic_space_id": item.topic_space_id,
        "event_type": item.event_type,
        "title": item.title,
        "details": item.details or {},
        "created_at": stamp(item.created_at),
    }


def topic_resource_json(item: TopicResource) -> dict:
    return {
        "id": item.id,
        "topic_space_id": item.topic_space_id,
        "title": item.title,
        "resource_type": item.resource_type,
        "url": item.url,
        "content": item.content or "",
        "created_at": stamp(item.created_at),
        "updated_at": stamp(item.updated_at),
    }


def topic_space_json(item: TopicSpace, detail: bool = False) -> dict:
    convs = item.conversations or []
    memories = [m for m in (item.memories or []) if not m.is_archived]
    resources = item.resources or []
    data = {
        "id": item.id,
        "user_id": item.user_id,
        "title": item.title,
        "icon": item.icon or "📌",
        "topic_type": item.topic_type or "learning",
        "objective": item.objective or "",
        "current_resume_context": item.current_resume_context or "",
        "suggested_next_step": item.suggested_next_step or "",
        "created_at": stamp(item.created_at),
        "updated_at": stamp(item.updated_at),
        "conversations_count": len(convs),
        "memories_count": len(memories),
        "resources_count": len(resources),
    }
    if detail:
        data["conversations"] = [conversation_json(c) for c in convs]
        data["memories"] = [topic_memory_json(m) for m in (item.memories or [])]
        data["events"] = [topic_event_json(e) for e in (item.events or [])]
        data["resources"] = [topic_resource_json(r) for r in resources]
    return data



def sse(name: str, value: dict) -> str:
    return f"event: {name}\ndata: {json.dumps(value, ensure_ascii=False)}\n\n"


def extract_mentioned_skills(content: str, user_skills: list[Skill]) -> list[Skill]:
    """Finds user skills mentioned in the content via @slug or @name (e.g. @prof, @feynman)."""
    raw_tags = re.findall(r"@([a-zA-Z0-9_\u00C0-\u017F-]+)", content)
    if not raw_tags or not user_skills:
        return []
    resolved: list[Skill] = []
    for tag in raw_tags:
        tag_norm = unicodedata.normalize("NFKD", tag).encode("ascii", "ignore").decode("ascii").lower().strip("-_")
        if not tag_norm:
            continue
        for skill in user_skills:
            if skill in resolved:
                continue
            skill_norm = unicodedata.normalize("NFKD", skill.name).encode("ascii", "ignore").decode("ascii").lower().strip()
            skill_slug = re.sub(r"[^a-z0-9]+", "-", skill_norm).strip("-")
            skill_words = [w for w in re.split(r"[^a-z0-9]+", skill_norm) if w]
            matches = (
                tag_norm == skill_slug
                or tag_norm in skill_words
                or skill_slug.startswith(tag_norm)
                or any(w.startswith(tag_norm) for w in skill_words)
                or (len(skill_slug) >= 3 and tag_norm.startswith(skill_slug))
                or (len(tag_norm) >= 3 and tag_norm in skill_slug)
            )
            if matches:
                resolved.append(skill)
    return resolved


def agent_team_json(team: AgentTeam) -> dict:
    return {
        "id": team.id,
        "name": team.name,
        "description": team.description or "",
        "mode": team.mode or "synthesis",
        "agents": team.agents or [],
        "created_at": team.created_at.isoformat() if team.created_at else None,
        "updated_at": team.updated_at.isoformat() if team.updated_at else None,
    }


def agent_persona_json(persona: AgentPersona) -> dict:
    return {
        "id": persona.id,
        "name": persona.name,
        "role": persona.role or "",
        "category": persona.category or "personnalisé",
        "avatar": persona.avatar or "🤖",
        "color": persona.color or "#6366f1",
        "prompt": persona.prompt or "",
        "model": persona.model or "",
        "created_at": persona.created_at.isoformat() if persona.created_at else None,
        "updated_at": persona.updated_at.isoformat() if persona.updated_at else None,
    }


def web_page_version_json(version: WebPageVersion, include_html: bool = True) -> dict:
    data = {
        "id": version.id,
        "page_id": version.page_id,
        "version_number": version.version_number,
        "prompt_used": version.prompt_used,
        "canvas_files": getattr(version, "canvas_files", None) or [],
        "created_at": stamp(version.created_at),
    }
    if include_html:
        data["html_content"] = version.html_content
    return data


def web_page_json(page: WebPage, include_versions: bool = False, include_latest_html: bool = True) -> dict:
    versions = page.versions or []
    latest = versions[0] if versions else None
    data = {
        "id": page.id,
        "user_id": page.user_id,
        "title": page.title,
        "slug": page.slug,
        "kind": getattr(page, "kind", None) or "page",
        "bricks": getattr(page, "bricks", None) or [],
        "public_token": page.public_token,
        "is_published": page.is_published,
        "created_at": stamp(page.created_at),
        "updated_at": stamp(page.updated_at),
        "versions_count": len(versions),
        "latest_version_number": latest.version_number if latest else 0,
        "latest_canvas_files": (getattr(latest, "canvas_files", None) or []) if latest else [],
    }
    if include_latest_html and latest:
        data["latest_html"] = latest.html_content
        data["latest_prompt"] = latest.prompt_used
    if include_versions:
        data["versions"] = [web_page_version_json(v, include_html=True) for v in versions]
    return data


def watchlist_json(wl: FinanceWatchlist, items_count: int = 0) -> dict:
    return {
        "id": wl.id,
        "name": wl.name,
        "position": wl.position,
        "items_count": int(items_count),
        "created_at": stamp(wl.created_at),
        "updated_at": stamp(wl.updated_at),
    }


def watchlist_item_json(item: FinanceWatchlistItem) -> dict:
    return {
        "id": item.id,
        "list_id": getattr(item, "list_id", None),
        "symbol": item.symbol,
        "yahoo_symbol": item.yahoo_symbol or item.symbol,
        "eod_ticker": item.eod_ticker or item.symbol,
        "name": item.name,
        "exchange": item.exchange or "",
        "currency": item.currency or "EUR",
        "note": getattr(item, "note", "") or "",
        "position": item.position,
        "created_at": stamp(item.created_at),
    }


def custom_indicator_json(item: FinanceCustomIndicator) -> dict:
    return {
        "id": item.id,
        "name": item.name,
        "formula": item.formula,
        "pane": item.pane or "overlay",
        "series_type": item.series_type or "line",
        "color": item.color or "#3b82f6",
        "guide_lines": item.guide_lines if isinstance(item.guide_lines, list) else [],
        "enabled_by_default": bool(item.enabled_by_default),
        "created_at": stamp(item.created_at),
        "updated_at": stamp(item.updated_at),
    }


def stock_news_json(item: FinanceStockNews) -> dict:
    return {
        "id": item.id,
        "symbol": item.symbol,
        "company_name": item.company_name or item.symbol,
        "search_query": item.search_query or "",
        "summary_markdown": item.summary_markdown or "",
        "articles": item.articles if isinstance(item.articles, list) else [],
        "created_at": stamp(item.created_at),
    }


def quarterly_report_json(item: FinanceQuarterlyReport, include_extracted: bool = False) -> dict:
    extracted = item.extracted_text or ""
    tables = (
        item.extracted_tables
        if isinstance(item.extracted_tables, list)
        else extract_markdown_tables(extracted)
    )
    extracted_at_dt = item.extracted_at or item.created_at
    data = {
        "id": item.id,
        "symbol": item.symbol,
        "company_name": item.company_name or item.symbol,
        "title": item.title,
        "period_label": item.period_label or "",
        "source_type": item.source_type or "pdf",
        "filename": item.filename or "",
        "extracted_chars": len(extracted),
        "page_count": count_report_pages(extracted),
        "tables_count": len(tables),
        "summary_markdown": item.summary_markdown or "",
        "key_metrics": item.key_metrics if isinstance(item.key_metrics, dict) else {},
        "has_file": bool(item.storage_name),
        "extracted_at": stamp(extracted_at_dt),
        "created_at": stamp(item.created_at),
    }
    if include_extracted:
        data["extracted_text"] = extracted
        data["extracted_tables"] = tables
    return data


def stock_moat_json(item: FinanceStockMoat) -> dict:
    return {
        "id": item.id,
        "symbol": item.symbol,
        "company_name": item.company_name or item.symbol,
        "moat_rating": item.moat_rating or "narrow",
        "moat_score": int(item.moat_score if item.moat_score is not None else 50),
        "pillars": item.pillars if isinstance(item.pillars, list) else [],
        "strengths": item.strengths if isinstance(item.strengths, list) else [],
        "weaknesses": item.weaknesses if isinstance(item.weaknesses, list) else [],
        "quantitative_signals": item.quantitative_signals if isinstance(item.quantitative_signals, list) else [],
        "summary_markdown": item.summary_markdown or "",
        "created_at": stamp(item.created_at),
    }


def presentation_slide_json(slide: PresentationSlide) -> dict:
    img = slide.generated_image
    return {
        "id": slide.id,
        "presentation_id": slide.presentation_id,
        "position": slide.position,
        "slide_type": slide.slide_type or "bullets",
        "title": slide.title or "",
        "subtitle": slide.subtitle or "",
        "category": slide.category or "",
        "content_json": slide.content_json if isinstance(slide.content_json, dict) else {},
        "speaker_notes": slide.speaker_notes or "",
        "image_prompt": slide.image_prompt or "",
        "generated_image_id": slide.generated_image_id,
        "image_url": f"/api/images/{img.id}/file" if img is not None else None,
        "image_download_url": f"/api/images/{img.id}/file?download=1" if img is not None else None,
        "image_status": slide.image_status or "pending",
        "image_error": slide.image_error or "",
        "updated_at": stamp(slide.updated_at),
    }


def presentation_summary_json(pres: Presentation) -> dict:
    slides = pres.slides or []
    ready_count = sum(1 for s in slides if s.image_status == "ready" and s.generated_image_id)
    cover_img = next((s.generated_image for s in slides if s.generated_image is not None), None)
    return {
        "id": pres.id,
        "title": pres.title or "Nouvelle présentation",
        "subtitle": pres.subtitle or "",
        "render_mode": pres.render_mode or "visual_deck",
        "deck_format": pres.deck_format or "presenter",
        "length_preset": pres.length_preset or "standard",
        "style_preset": pres.style_preset or "notebook_editorial",
        "language": pres.language or "fr",
        "text_model": pres.text_model or "",
        "image_model": pres.image_model or "google/gemini-3-pro-image",
        "status": pres.status or "draft_plan",
        "slides_count": len(slides),
        "ready_images_count": ready_count,
        "cover_image_url": f"/api/images/{cover_img.id}/file" if cover_img is not None else None,
        "sources_count": len(pres.sources_meta) if isinstance(pres.sources_meta, list) else 0,
        "created_at": stamp(pres.created_at),
        "updated_at": stamp(pres.updated_at),
    }


def presentation_detail_json(pres: Presentation) -> dict:
    base = presentation_summary_json(pres)
    base.update(
        {
            "prompt": pres.prompt or "",
            "custom_style": pres.custom_style or "",
            "error_message": pres.error_message or "",
            "visual_bible": pres.visual_bible if isinstance(pres.visual_bible, dict) else {},
            "sources_meta": pres.sources_meta if isinstance(pres.sources_meta, list) else [],
            "slides": [presentation_slide_json(s) for s in (pres.slides or [])],
            "pdf_url": f"/api/presentations/{pres.id}/pdf",
            "html_url": f"/api/presentations/{pres.id}/html",
            "html_download_url": f"/api/presentations/{pres.id}/html?download=1",
        }
    )
    return base






