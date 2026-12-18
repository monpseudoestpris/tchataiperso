"""Catalogue et exécuteurs des outils Studio & Bibliothèque accessibles depuis le tchat.

Couvre l'ensemble des studios et espaces de travail de monClair :
- Studio Présentations (`studio_presentations`)
- monClair Pages & Apps (`studio_pages`)
- Marchés Financiers & Matières Premières (`studio_finance`)
- Vidéothèque YouTube « Mes Vidéos » (`studio_videos`)
- Studio Son & Musique ElevenLabs (`studio_sound`)
- Studio Image, SVG & Upscale (`studio_images`)
- Documents Illustrés Mistral OCR / WebP (`studio_visual_docs`)
- Outils transverses : DeepSearch, Cours (`Learn`), Mode Réviser (`Study`),
  Canvas Code, Blogs d'actualité, Conseil IA Multi-Agents, Hermes Agent,
  Espaces Thématiques, Souvenirs, Compétences, Mode Vocal Plein Écran (`studio_workspace`).
"""

from __future__ import annotations

import json
import logging
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal
from urllib.parse import quote
from uuid import uuid4

from fastapi import HTTPException
import httpx
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from sqlalchemy import func, or_, select
from sqlalchemy.orm import selectinload, sessionmaker

from . import providers
from .blog import generate_blog_edition
from .blog_themes import normalize_blog_theme_category
from .brain_chat_tools import StudioNotesInput, exec_studio_notes
from .learning_chat_tools import (
    StudioArenaInput,
    StudioCodeInput,
    StudioCoursesInput,
    StudioLanguageInput,
    exec_studio_arena,
    exec_studio_code,
    exec_studio_courses,
    exec_studio_language,
)
from .config import Settings
from .finance_commodities import resolve_commodity_alias
from .finance_warehouse import resolve_canonical_symbol, warehouse_db_path
from .google_audio_vertex import (
    generate_vertex_music,
    generate_vertex_sound_effect,
    generate_vertex_voice,
    has_elevenlabs_audio_access,
    has_google_audio_access,
    is_google_audio_model,
)
from .google_cloud import ProviderError, is_google_model
from .models import (
    AgentTeam,
    Blog,
    BlogPost,
    Conversation,
    ConversationVisualDoc,
    DeepSearchReport,
    DynamicComponent,
    GeneratedImage,
    GeneratedSound,
    LearnReport,
    Memory,
    Presentation,
    PresentationSlide,
    SavedVideo,
    Skill,
    TopicSpace,
    VisualDocument,
    WebPage,
    now,
)
from .page_service import create_draft_web_page
from .serializers import MAX_GENERATED_IMAGES
from .presentation_studio import (
    MAX_SLIDES_COUNT,
    STYLE_PRESETS_BY_ID,
    compile_presentation_sources,
    generate_presentation_plan,
    resolve_preferred_image_model,
    resolve_preferred_text_model,
)
from .saved_videos import saved_video_json, upsert_saved_video_from_youtube
from .youtube import extract_youtube_video_id, fetch_and_parse_youtube_video
from .youtube_channels import exec_studio_videos_channel_op

_logger = logging.getLogger("uvicorn.error")

StudioId = Literal[
    "presentations",
    "pages",
    "components",
    "finance",
    "videos",
    "sound",
    "images",
    "visual_docs",
    "deep_search",
    "learn",
    "language",
    "code",
    "arena",
    "study",
    "canvas",
    "blogs",
    "multi_agent",
    "hermes",
    "topics",
    "memories",
    "skills",
    "notes",
    "voice_fullscreen",
    "toolbox",
]

FinanceTabLiteral = Literal[
    "search_indices",
    "cockpit",
    "journal",
    "fundamentals",
    "chart_tech",
    "screener",
    "portfolio",
    "portfolio_generator",
    "backtest",
    "sectors",
    "earnings",
    "insiders",
    "thematic_reports",
    "data_sync",
    "trading_game",
]


class ChatToolAction(BaseModel):
    """Descripteur d'action UI émis en SSE live et persisté dans `Message.sources`."""

    model_config = ConfigDict(extra="forbid")

    id: str = Field(default_factory=lambda: uuid4().hex[:12])
    studio: StudioId
    action: str = "open"
    title: str = Field(min_length=1, max_length=240)
    subtitle: str = Field(default="", max_length=320)
    cta_label: str = Field(default="Ouvrir le Studio", max_length=80)
    resource_id: str | None = Field(default=None, max_length=80)
    tab: str | None = Field(default=None, max_length=40)
    prompt: str | None = Field(default=None, max_length=4000)
    query: str | None = Field(default=None, max_length=400)
    kind: str | None = Field(default=None, max_length=40)
    aspect_ratio: str | None = Field(default=None, max_length=16)
    style_preset: str | None = Field(default=None, max_length=40)
    length_preset: str | None = Field(default=None, max_length=20)
    render_mode: str | None = Field(default=None, max_length=24)
    media_url: str | None = Field(default=None, max_length=500)
    media_type: Literal["image", "audio"] | None = None
    auto_open: bool = True


def action_to_source_entry(action: ChatToolAction) -> dict[str, Any]:
    """Sérialise un `ChatToolAction` en entrée `Message.sources` sans migration SQL."""
    params: list[str] = []
    if action.resource_id:
        params.append(f"id={quote(action.resource_id, safe='')}")
    if action.tab:
        params.append(f"tab={quote(action.tab, safe='')}")
    if action.query:
        params.append(f"q={quote(action.query[:120], safe='')}")
    if action.prompt:
        params.append(f"prompt={quote(action.prompt[:200], safe='')}")
    if action.kind:
        params.append(f"kind={quote(action.kind, safe='')}")
    qs = f"?{'&'.join(params)}" if params else ""
    return {
        "title": action.title,
        "url": f"clair-studio://{action.studio}{qs}",
        "snippet": action.subtitle or action.cta_label,
        "provider": "clair_studio",
        "studio_action": action.model_dump(exclude_none=True),
    }


@dataclass
class StudioToolContext:
    settings: Settings
    sessions: sessionmaker
    user_id: str
    conversation_id: str | None = None
    upload_dir: Path | None = None
    model: str | None = None
    emitted_actions: list[ChatToolAction] = field(default_factory=list)
    consulted_tools: list[str] = field(default_factory=list)

    def record_action(self, action: ChatToolAction) -> dict[str, Any]:
        self.emitted_actions.append(action)
        return action.model_dump(exclude_none=True)


# ---------------------------------------------------------------------------
# Schémas d'entrée Pydantic stricts (extra="forbid")
# ---------------------------------------------------------------------------


class StudioPresentationsInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    operation: Literal["create_plan", "open_studio", "list"] = Field(
        default="create_plan",
        description="`create_plan` génère le storyboard de diapositives et ouvre le Studio dessus ; `open_studio` ouvre le Studio pré-rempli ou sur une présentation existante ; `list` liste les présentations.",
    )
    prompt: str = Field(default="", max_length=4000, description="Sujet ou consignes de la présentation.")
    title: str = Field(default="", max_length=240, description="Titre souhaité optionnel.")
    presentation_id: str | None = Field(default=None, max_length=64, description="ID d'une présentation existante à ouvrir.")
    search_query: str = Field(default="", max_length=200, description="Recherche par titre dans les présentations existantes.")
    use_conversation_context: bool = Field(
        default=True,
        description="Inclut automatiquement le fil de la discussion courante et ses documents illustrés actifs comme source.",
    )
    length_preset: Literal["short", "standard", "long"] = "standard"
    deck_format: Literal["presenter", "detailed"] = "presenter"
    render_mode: Literal["visual_deck", "hybrid"] = "visual_deck"
    style_preset: str = Field(default="notebook_editorial", max_length=40)
    auto_open: bool = True


class StudioPagesInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    operation: Literal["create_draft", "open_studio", "list"] = Field(
        default="create_draft",
        description="`create_draft` crée un brouillon monClair Page non publié et ouvre l'éditeur ; `open_studio` ouvre monClair Pages ou Mes Apps ; `list` liste les pages/apps.",
    )
    kind: Literal["page", "app"] = Field(default="page", description="`page` pour une page Web éditoriale/A4, `app` pour une mini-application interactive.")
    title: str = Field(default="", max_length=200)
    prompt: str = Field(default="", max_length=8000, description="Sujet, contenu ou cahier des charges de la page/application.")
    layout_style: Literal["auto", "a4_1p", "a4_2p", "cheat_sheet", "editorial", "tabs", "single_page"] = "auto"
    page_type: str = Field(default="educational", max_length=40)
    page_id: str | None = Field(default=None, max_length=64)
    search_query: str = Field(default="", max_length=200)
    use_conversation_context: bool = True
    auto_open: bool = True


class StudioFinanceInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    tab: FinanceTabLiteral = Field(
        default="search_indices",
        description=(
            "Onglet à ouvrir : `search_indices` (Recherche, Indices, Matières premières, Watchlists), "
            "`cockpit` (Cockpit Pro Uncle Stock 4 colonnes), `journal` (Le Journal de la Bourse FR), "
            "`fundamentals` (Dossier Fondamental, 31 Scores, Fiches Slides), `chart_tech` (Graphique & Technique), "
            "`screener` (Screener multi-critères), `portfolio` (Portefeuilles & Grand Stratège IA), "
            "`portfolio_generator` (Générateur de Portefeuilles), `backtest` (Backtest VectorBT PRO), "
            "`sectors` (Secteurs), `earnings` (Calendrier Résultats), `insiders` (Transactions Insiders), "
            "`thematic_reports` (Rapports Thématiques), `data_sync` (Données & Synchro EODHD), `trading_game` (Défi Trading Replay)."
        ),
    )
    symbol_or_query: str = Field(
        default="",
        max_length=120,
        description="Ticker boursier, nom de société ou matière première (ex. `AI.PA`, `AAPL.US`, `or`, `argent`, `brent`, `wti`, `cuivre`).",
    )
    auto_open: bool = True


class StudioVideosInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    operation: Literal[
        "list_or_search",
        "import_youtube",
        "attach_to_chat",
        "open_library",
        "subscribe_channel",
        "refresh_channels",
        "backfill_channel",
        "list_channels",
    ] = "open_library"
    search_query: str = Field(default="", max_length=200, description="Filtre par titre, chaîne ou sujet dans Mes Vidéos.")
    video_id: str | None = Field(default=None, max_length=64, description="ID interne (`SavedVideo.id`) d'une vidéo sauvegardée.")
    youtube_url: str = Field(default="", max_length=2048, description="URL YouTube à importer dans la vidéothèque.")
    channel_query: str = Field(default="", max_length=300, description="Nom, @handle ou URL d'une chaîne YouTube à suivre, actualiser ou rattraper.")
    count: int = Field(default=5, ge=1, le=20, description="Nombre des dernières vidéos d'une chaîne à récupérer (1 à 20).")
    default_action: Literal[
        "none",
        "summarize",
        "summarize_and_analyze",
        "analyze",
        "key_points",
        "study",
        "translate_fr",
        "custom",
    ] = "summarize"
    custom_prompt: str = Field(default="", max_length=1500, description="Consigne personnalisée pour les résumés automatiques d'une chaîne suivie.")
    auto_open: bool = True


class StudioSoundInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    operation: Literal["open_studio", "generate", "list"] = Field(
        default="open_studio",
        description="`open_studio` ouvre le Studio Son, Voix & Musique pré-rempli ; `generate` génère immédiatement l'audio via Google Vertex AI ou ElevenLabs ; `list` consulte la bibliothèque audio.",
    )
    tab: Literal["effects", "music", "voice", "library"] = Field(
        default="music",
        description="`music` pour composer une piste musicale (Lyria 4 / Eleven Music), `voice` pour la synthèse vocale (Gemini TTS / Chirp 3), `effects` pour un bruitage/ambiance, `library` pour les pistes enregistrées.",
    )
    prompt: str = Field(default="", max_length=2000, description="Description du son, script vocal ou musique souhaitée.")
    duration_seconds: float | None = Field(default=None, ge=0.5, le=180.0)
    instrumental: bool = True
    model_id: str | None = Field(default=None, max_length=50)
    auto_open: bool = True


class StudioImagesInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    operation: Literal["open_studio", "generate", "list"] = Field(
        default="open_studio",
        description="`open_studio` ouvre le Studio Image pré-rempli ; `generate` génère directement l'image si le fournisseur est configuré ; `list` liste les images créées.",
    )
    mode: Literal["generate", "svg", "upscale", "edit", "illustration_nb3", "comic"] = "generate"
    prompt: str = Field(default="", max_length=3000, description="Description visuelle détaillée de l'image ou du SVG.")
    aspect_ratio: Literal["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3"] = "1:1"
    auto_open: bool = True


class StudioVisualDocsInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    operation: Literal["list_or_search", "attach_to_chat", "open_reader", "open_ingest"] = "open_reader"
    search_query: str = Field(default="", max_length=200, description="Titre ou mot-clé du document illustré (règle de jeu, manuel, rapport).")
    doc_id: str | None = Field(default=None, max_length=64, description="ID précis d'un `VisualDocument`.")
    auto_open: bool = True


class StudioWorkspaceInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    target: Literal[
        "deep_search",
        "learn",
        "language",
        "study",
        "canvas",
        "blogs",
        "multi_agent",
        "hermes",
        "topics",
        "memories",
        "skills",
        "voice_fullscreen",
        "toolbox",
    ]
    operation: Literal["open", "list", "create_blog"] = "open"
    prompt: str = Field(default="", max_length=4000, description="Sujet, question, mission ou consigne à pré-remplir dans l'outil.")
    query: str = Field(default="", max_length=200, description="Filtre de recherche éventuel dans les éléments sauvegardés.")
    resource_id: str | None = Field(default=None, max_length=64, description="Identifiant d'un rapport, cours, blog ou espace existant.")
    sub_mode: str = Field(
        default="",
        max_length=40,
        description="Sous-mode optionnel : `plan` ou `reports` (deep_search/learn), `all`/`flashcards`/`quiz`/`cloze` (study), `synthesis`/`debate`/`contradictory` (multi_agent).",
    )
    auto_open: bool = True


# ---------------------------------------------------------------------------
# Helpers internes d'extraction conversationnelle & exécution sécurisée
# ---------------------------------------------------------------------------


def _extract_conversation_corpus(db: Any, conversation_id: str | None, user_id: str) -> tuple[str, list[str], str]:
    """Retourne `(transcript_markdown, visual_doc_ids, conversation_title)` pour la conversation courante."""
    if not conversation_id:
        return "", [], ""
    conv = db.scalar(
        select(Conversation).where(Conversation.id == conversation_id, Conversation.user_id == user_id)
    )
    if not conv:
        return "", [], ""
    vdoc_ids = [link.visual_doc_id for link in conv.visual_doc_links]
    lines: list[str] = []
    # Exclut le tout dernier message utilisateur s'il n'est qu'une commande courte de lancement
    prior_messages = list(conv.messages[:-1]) if len(conv.messages) > 1 else list(conv.messages)
    for msg in prior_messages[-12:]:
        content = (msg.content or "").strip()
        if not content:
            continue
        role_lbl = "Utilisateur" if msg.role == "user" else "Assistant"
        lines.append(f"### {role_lbl}\n{content[:4000]}")
    if conv.summary and conv.summary.strip():
        lines.insert(0, f"### Résumé de la discussion\n{conv.summary.strip()[:4000]}")
    return "\n\n".join(lines)[:24000], vdoc_ids, (conv.title or "")


async def _exec_presentations(args: StudioPresentationsInput, ctx: StudioToolContext) -> dict[str, Any]:
    with ctx.sessions() as db:
        stmt = select(Presentation).where(Presentation.user_id == ctx.user_id).order_by(Presentation.updated_at.desc())
        if args.search_query.strip():
            like = f"%{args.search_query.strip()}%"
            stmt = stmt.where(or_(Presentation.title.ilike(like), Presentation.subtitle.ilike(like)))
        existing = list(db.scalars(stmt.limit(12)))

        if args.operation == "list":
            items = [
                {
                    "id": p.id,
                    "title": p.title,
                    "subtitle": p.subtitle,
                    "status": p.status,
                    "style_preset": p.style_preset,
                }
                for p in existing
            ]
            if args.auto_open:
                first_id = args.presentation_id or (existing[0].id if existing and args.search_query.strip() else None)
                ctx.record_action(
                    ChatToolAction(
                        studio="presentations",
                        action="open",
                        title="Studio Présentations",
                        subtitle=f"{len(existing)} présentation(s) disponible(s)",
                        cta_label="Ouvrir mes présentations",
                        resource_id=first_id,
                        auto_open=True,
                    )
                )
            return {"presentations": items, "count": len(items)}

        if args.presentation_id:
            target = db.scalar(
                select(Presentation).where(Presentation.id == args.presentation_id, Presentation.user_id == ctx.user_id)
            )
            if target:
                act = ctx.record_action(
                    ChatToolAction(
                        studio="presentations",
                        action="open",
                        title=f"Présentation · {target.title}",
                        subtitle=target.subtitle or "Ouvrir dans Studio Présentations",
                        cta_label="Ouvrir la présentation",
                        resource_id=target.id,
                        auto_open=args.auto_open,
                    )
                )
                return {"opened": True, "presentation_id": target.id, "title": target.title, "ui_action": act}

        conv_corpus, conv_vdoc_ids, conv_title = (
            _extract_conversation_corpus(db, ctx.conversation_id, ctx.user_id)
            if args.use_conversation_context
            else ("", [], "")
        )

    effective_prompt = args.prompt.strip() or conv_title or "Synthèse structurée"
    style_id = args.style_preset if args.style_preset in STYLE_PRESETS_BY_ID else "notebook_editorial"

    if args.operation == "open_studio":
        act = ctx.record_action(
            ChatToolAction(
                studio="presentations",
                action="open",
                title=f"Studio Présentations · {(args.title or effective_prompt)[:80]}",
                subtitle="Sujet et paramètres pré-remplis dans le Studio 16:9",
                cta_label="Ouvrir Studio Présentations",
                prompt=effective_prompt,
                style_preset=style_id,
                length_preset=args.length_preset,
                render_mode=args.render_mode,
                auto_open=args.auto_open,
            )
        )
        return {"opened": True, "mode": "prefilled", "prompt": effective_prompt, "ui_action": act}

    # Mode `create_plan` : génère directement le storyboard structuré en base
    try:
        text_blocks = (
            [{"title": conv_title or "Contexte de la discussion", "content": conv_corpus}]
            if conv_corpus
            else []
        )
        with ctx.sessions() as db:
            corpus, sources_meta = compile_presentation_sources(
                db,
                user_id=ctx.user_id,
                prompt=effective_prompt,
                text_blocks=text_blocks,
                visual_doc_ids=conv_vdoc_ids,
            )
        resolved_text_model = resolve_preferred_text_model(ctx.settings, ctx.model)
        resolved_image_model = resolve_preferred_image_model(ctx.settings, None)
        plan_data = await generate_presentation_plan(
            ctx.settings,
            prompt=effective_prompt,
            corpus=corpus,
            render_mode=args.render_mode,
            deck_format=args.deck_format,
            length_preset=args.length_preset,
            style_preset=style_id,
            language="fr",
            text_model=resolved_text_model,
        )
        with ctx.sessions() as db:
            pres = Presentation(
                user_id=ctx.user_id,
                title=(args.title.strip() or plan_data["title"])[:240],
                subtitle=str(plan_data.get("subtitle") or "")[:300],
                prompt=effective_prompt,
                render_mode=args.render_mode,
                deck_format=args.deck_format,
                length_preset=args.length_preset,
                style_preset=style_id,
                language="fr",
                text_model=resolved_text_model,
                image_model=resolved_image_model,
                status="draft_plan",
                visual_bible=plan_data.get("visual_bible") or {},
                sources_meta=sources_meta,
            )
            db.add(pres)
            db.flush()
            slides_list = plan_data["slides"][:MAX_SLIDES_COUNT]
            for idx, s in enumerate(slides_list):
                db.add(
                    PresentationSlide(
                        presentation_id=pres.id,
                        position=idx,
                        slide_type=s["slide_type"],
                        title=s["title"],
                        subtitle=s.get("subtitle", ""),
                        category=s.get("category", ""),
                        content_json=s.get("content_json") or {},
                        speaker_notes=s.get("speaker_notes", ""),
                        image_prompt=s.get("image_prompt", ""),
                        image_status="pending",
                    )
                )
            db.commit()
            pres_id = pres.id
            pres_title = pres.title
            slide_titles = [s["title"] for s in slides_list[:8]]

        act = ctx.record_action(
            ChatToolAction(
                studio="presentations",
                action="created_plan",
                title=f"Présentation prête · {pres_title}",
                subtitle=f"{len(slides_list)} diapositives 16:9 planifiées · Prête à illustrer avec Nano Banana Pro",
                cta_label="Ouvrir dans Studio Présentations",
                resource_id=pres_id,
                style_preset=style_id,
                length_preset=args.length_preset,
                render_mode=args.render_mode,
                auto_open=args.auto_open,
            )
        )
        return {
            "created": True,
            "presentation_id": pres_id,
            "title": pres_title,
            "slides_count": len(slides_list),
            "slide_titles": slide_titles,
            "ui_action": act,
        }
    except (HTTPException, ProviderError) as exc:
        detail = exc.detail if isinstance(exc, HTTPException) else str(exc)
        act = ctx.record_action(
            ChatToolAction(
                studio="presentations",
                action="open",
                title=f"Studio Présentations · {(args.title or effective_prompt)[:80]}",
                subtitle="Ouverture du Studio avec votre sujet pré-rempli",
                cta_label="Ouvrir Studio Présentations",
                prompt=effective_prompt,
                style_preset=style_id,
                length_preset=args.length_preset,
                render_mode=args.render_mode,
                auto_open=args.auto_open,
            )
        )
        return {
            "created": False,
            "opened_prefilled": True,
            "note": f"Planification directe indisponible ({detail}) ; le Studio a été ouvert avec votre sujet pré-rempli.",
            "ui_action": act,
        }


async def _exec_pages(args: StudioPagesInput, ctx: StudioToolContext) -> dict[str, Any]:
    tab_name = "apps" if args.kind == "app" else "pages"
    with ctx.sessions() as db:
        stmt = select(WebPage).where(WebPage.user_id == ctx.user_id).order_by(WebPage.updated_at.desc())
        if args.search_query.strip():
            stmt = stmt.where(WebPage.title.ilike(f"%{args.search_query.strip()}%"))
        pages = list(db.scalars(stmt.limit(15)))

        if args.operation == "list":
            items = [
                {
                    "id": p.id,
                    "title": p.title,
                    "slug": p.slug,
                    "kind": getattr(p, "kind", "page") or "page",
                    "is_published": bool(p.is_published),
                }
                for p in pages
            ]
            if args.auto_open:
                target_id = args.page_id or (pages[0].id if pages and args.search_query.strip() else None)
                ctx.record_action(
                    ChatToolAction(
                        studio="pages",
                        action="open",
                        title="monClair Pages & Apps",
                        subtitle=f"{len(pages)} page(s) ou application(s) enregistrée(s)",
                        cta_label="Ouvrir monClair Pages",
                        resource_id=target_id,
                        tab=tab_name,
                        auto_open=True,
                    )
                )
            return {"pages": items, "count": len(items)}

        if args.page_id:
            target = db.scalar(select(WebPage).where(WebPage.id == args.page_id, WebPage.user_id == ctx.user_id))
            if target:
                t_kind = "apps" if getattr(target, "kind", "page") == "app" else "pages"
                act = ctx.record_action(
                    ChatToolAction(
                        studio="pages",
                        action="open",
                        title=f"monClair Pages · {target.title}",
                        subtitle="Brouillon / Page Web prête dans l'éditeur",
                        cta_label="Ouvrir dans monClair Pages",
                        resource_id=target.id,
                        tab=t_kind,
                        auto_open=args.auto_open,
                    )
                )
                return {"opened": True, "page_id": target.id, "title": target.title, "ui_action": act}

    clean_prompt = args.prompt.strip()
    if args.operation == "open_studio" or args.kind == "app" or not clean_prompt:
        label = "Mini-App monClair Pages" if args.kind == "app" else "monClair Pages"
        act = ctx.record_action(
            ChatToolAction(
                studio="pages",
                action="open",
                title=f"{label}{f' · {(args.title or clean_prompt)[:70]}' if (args.title or clean_prompt) else ''}",
                subtitle="Éditeur HTML5 autonome et assistant de conception",
                cta_label=f"Ouvrir {label}",
                tab=tab_name,
                prompt=clean_prompt or None,
                auto_open=args.auto_open,
            )
        )
        return {"opened": True, "tab": tab_name, "prompt": clean_prompt, "ui_action": act}

    try:
        page_json = await create_draft_web_page(
            settings=ctx.settings,
            sessions=ctx.sessions,
            user_id=ctx.user_id,
            prompt=clean_prompt,
            title=args.title.strip() or None,
            model=ctx.model,
            conversation_id=ctx.conversation_id if args.use_conversation_context else None,
            kind="page",
            page_type=args.page_type,
            layout_style=args.layout_style,
            web_search=bool(ctx.settings.web_search_enabled),
        )
        act = ctx.record_action(
            ChatToolAction(
                studio="pages",
                action="created_draft",
                title=f"Page monClair créée · {page_json['title']}",
                subtitle="Enregistrée en brouillon privé · Éditable et publiable en 1 clic",
                cta_label="Ouvrir dans monClair Pages",
                resource_id=str(page_json["id"]),
                tab="pages",
                auto_open=args.auto_open,
            )
        )
        return {
            "created": True,
            "page_id": page_json["id"],
            "title": page_json["title"],
            "slug": page_json["slug"],
            "is_published": False,
            "ui_action": act,
        }
    except (HTTPException, ProviderError) as exc:
        detail = exc.detail if isinstance(exc, HTTPException) else str(exc)
        act = ctx.record_action(
            ChatToolAction(
                studio="pages",
                action="open",
                title=f"monClair Pages · {(args.title or clean_prompt)[:70]}",
                subtitle="Ouverture de l'éditeur avec votre consigne pré-remplie",
                cta_label="Ouvrir monClair Pages",
                tab=tab_name,
                prompt=clean_prompt,
                auto_open=args.auto_open,
            )
        )
        return {"created": False, "opened_prefilled": True, "note": str(detail), "ui_action": act}


async def _exec_finance(args: StudioFinanceInput, ctx: StudioToolContext) -> dict[str, Any]:
    raw_q = args.symbol_or_query.strip()
    resolved_symbol = ""
    commodity_label = ""
    if raw_q:
        comm = resolve_commodity_alias(raw_q)
        if comm:
            resolved_symbol = str(comm["eod_ticker"])
            commodity_label = str(comm["name"])
        else:
            try:
                db_path = warehouse_db_path(ctx.settings)
                resolved_symbol = resolve_canonical_symbol(db_path, raw_q) or raw_q
            except (OSError, ValueError, RuntimeError) as exc:
                logging.getLogger("uvicorn.error").debug(
                    "chat_studio_tools.resolve_symbol_fallback query=%s err=%s", raw_q, exc
                )
                resolved_symbol = raw_q

    tab_labels: dict[str, str] = {
        "search_indices": "Recherche, Indices, Matières premières & Watchlists",
        "cockpit": "Cockpit Pro (Vue Uncle Stock Classic)",
        "journal": "Le Journal de la Bourse (FR, Entreprises, Presse & Macro)",
        "fundamentals": "Dossier Fondamental, 31 Scores & Fiches Slides",
        "chart_tech": "Graphique Interactif & Analyse Technique",
        "screener": "Screener Multi-Critères (Actions & ETFs)",
        "portfolio": "Portefeuilles & Grand Stratège IA",
        "portfolio_generator": "Générateur de Portefeuilles",
        "backtest": "Backtest Quantitatif VectorBT PRO",
        "sectors": "Analyse Sectorielle & Rotation",
        "earnings": "Calendrier des Résultats",
        "insiders": "Transactions d'Insiders",
        "thematic_reports": "Rapports Thématiques IA",
        "data_sync": "Données & Synchronisation EODHD",
        "trading_game": "Défi Trading Replay",
    }
    target_tab = args.tab
    if resolved_symbol and target_tab == "search_indices":
        target_tab = "chart_tech"

    display_target = commodity_label or resolved_symbol
    title = (
        f"Marchés Financiers · {display_target}"
        if display_target
        else f"Marchés Financiers · {tab_labels.get(target_tab, 'Tableau de bord')}"
    )
    act = ctx.record_action(
        ChatToolAction(
            studio="finance",
            action="open",
            title=title[:240],
            subtitle=tab_labels.get(target_tab, "Tableau de bord financier"),
            cta_label="Ouvrir Marchés Financiers",
            tab=target_tab,
            query=resolved_symbol or None,
            auto_open=args.auto_open,
        )
    )
    return {
        "opened": True,
        "tab": target_tab,
        "resolved_symbol": resolved_symbol or None,
        "commodity_name": commodity_label or None,
        "ui_action": act,
    }


async def _exec_videos(args: StudioVideosInput, ctx: StudioToolContext) -> dict[str, Any]:
    if args.operation in {"subscribe_channel", "refresh_channels", "backfill_channel", "list_channels"}:
        return await exec_studio_videos_channel_op(args, ctx, ChatToolAction)

    if args.operation == "import_youtube" and args.youtube_url.strip():
        clean_url = args.youtube_url.strip()
        yt_id = extract_youtube_video_id(clean_url)
        if not yt_id:
            return {"error": "URL YouTube invalide."}
        try:
            _fn, _bytes, _mime, full_md, extraction = await fetch_and_parse_youtube_video(
                ctx.settings, clean_url, yt_id
            )
            anns = extraction.get("annotations") if isinstance(extraction.get("annotations"), list) else []
            first_ann = anns[0] if anns and isinstance(anns[0], dict) else {}
            resolved_title = str(first_ann.get("title") or f"Vidéo YouTube ({yt_id})").strip()
            with ctx.sessions() as db:
                saved = upsert_saved_video_from_youtube(
                    db,
                    ctx.user_id,
                    video_id=yt_id,
                    url=str(extraction.get("url") or clean_url),
                    title=resolved_title,
                    author=str(extraction.get("author") or ""),
                    duration=str(extraction.get("duration") or ""),
                    lang_label=str(extraction.get("lang_label") or ""),
                    has_transcript=bool(extraction.get("has_transcript")),
                    transcript_segments=int(extraction.get("transcript_segments") or 0),
                    transcript_markdown=full_md,
                    channel_id=str(extraction.get("channel_id") or ""),
                )
                db.commit()
                db.refresh(saved)
                vid_json = saved_video_json(saved, detail=False)
            act = ctx.record_action(
                ChatToolAction(
                    studio="videos",
                    action="imported",
                    title=f"Vidéo importée · {vid_json['title']}"[:240],
                    subtitle=f"{vid_json.get('author') or 'YouTube'} · Transcription enregistrée dans Mes Vidéos",
                    cta_label="Ouvrir dans Mes Vidéos",
                    resource_id=str(vid_json["id"]),
                    auto_open=args.auto_open,
                )
            )
            return {"imported": True, "video": vid_json, "ui_action": act}
        except Exception as exc:
            _logger.warning("Import YouTube depuis tchat impossible: %s", exc)
            act = ctx.record_action(
                ChatToolAction(
                    studio="videos",
                    action="open",
                    title="Mes Vidéos · Import YouTube",
                    subtitle="Ouvrir la vidéothèque pour importer ou gérer vos vidéos",
                    cta_label="Ouvrir Mes Vidéos",
                    prompt=clean_url,
                    auto_open=args.auto_open,
                )
            )
            return {"imported": False, "error": str(exc), "ui_action": act}

    with ctx.sessions() as db:
        stmt = select(SavedVideo).where(SavedVideo.user_id == ctx.user_id).order_by(SavedVideo.updated_at.desc())
        q = args.search_query.strip()
        if q:
            like = f"%{q}%"
            stmt = stmt.where(
                or_(SavedVideo.title.ilike(like), SavedVideo.author.ilike(like), SavedVideo.url.ilike(like))
            )
        videos = list(db.scalars(stmt.limit(15)))

        selected: SavedVideo | None = None
        if args.video_id:
            selected = db.scalar(
                select(SavedVideo).where(SavedVideo.id == args.video_id, SavedVideo.user_id == ctx.user_id)
            )
        elif q and videos:
            selected = videos[0]

        items = [
            {
                "id": v.id,
                "title": v.title,
                "author": v.author,
                "duration": v.duration,
                "url": v.url,
                "has_summary": bool((v.summary_markdown or "").strip()),
                "summary_excerpt": (v.summary_markdown or "")[:600] if selected and v.id == selected.id else "",
            }
            for v in videos
        ]

    if args.auto_open or args.operation == "open_library":
        title = f"Mes Vidéos · {selected.title}"[:240] if selected else "Mes Vidéos (Bibliothèque YouTube)"
        sub = (
            f"{selected.author or 'YouTube'} · Transcription & résumés IA"
            if selected
            else f"{len(items)} vidéo(s) correspondante(s) dans votre vidéothèque"
        )
        ctx.record_action(
            ChatToolAction(
                studio="videos",
                action="open",
                title=title,
                subtitle=sub[:300],
                cta_label="Ouvrir Mes Vidéos",
                resource_id=selected.id if selected else None,
                query=q or None,
                auto_open=args.auto_open,
            )
        )
    return {"videos": items, "count": len(items)}


async def _exec_sound(args: StudioSoundInput, ctx: StudioToolContext) -> dict[str, Any]:
    if args.operation == "list" or args.tab == "library":
        with ctx.sessions() as db:
            sounds = list(
                db.scalars(
                    select(GeneratedSound)
                    .where(GeneratedSound.user_id == ctx.user_id)
                    .order_by(GeneratedSound.created_at.desc())
                    .limit(15)
                )
            )
            items = [
                {
                    "id": s.id,
                    "sound_type": s.sound_type,
                    "prompt": s.prompt,
                    "duration_seconds": s.duration_seconds,
                    "url": f"/api/sounds/{s.id}/file",
                }
                for s in sounds
            ]
        if args.auto_open:
            ctx.record_action(
                ChatToolAction(
                    studio="sound",
                    action="open",
                    title="Sons & Musique · Bibliothèque Audio",
                    subtitle=f"{len(items)} piste(s) enregistrée(s)",
                    cta_label="Ouvrir ma bibliothèque audio",
                    tab="library",
                    auto_open=True,
                )
            )
        return {"sounds": items, "count": len(items)}

    clean_prompt = args.prompt.strip()
    is_music = args.tab == "music"
    is_voice = args.tab == "voice"
    has_el = has_elevenlabs_audio_access(ctx.settings)
    has_gc = has_google_audio_access(ctx.settings)
    can_generate_live = (
        args.operation == "generate"
        and bool(clean_prompt)
        and not ctx.settings.demo_mode
        and (has_gc if is_voice else (has_el or has_gc))
        and ctx.upload_dir is not None
    )
    if can_generate_live and ctx.upload_dir is not None:
        try:
            chosen_model: str | None = args.model_id.strip() if args.model_id and args.model_id.strip() else None
            meta: dict[str, Any] = {}
            if is_voice:
                chosen_model = chosen_model or "google/gemini-3.8-flash-tts"
                content, mime, meta = await generate_vertex_voice(
                    ctx.settings,
                    clean_prompt,
                    model_id=chosen_model,
                )
                sound_type = "voice"
            elif is_music:
                use_gc_music = (chosen_model is not None and is_google_audio_model(chosen_model)) or (
                    chosen_model is None and has_gc and not has_el
                )
                if use_gc_music and has_gc:
                    chosen_model = chosen_model or "google/lyria-4"
                    content, mime, meta = await generate_vertex_music(
                        ctx.settings,
                        clean_prompt,
                        model_id=chosen_model,
                        duration_seconds=args.duration_seconds,
                        force_instrumental=args.instrumental,
                    )
                else:
                    chosen_model = chosen_model or "music_v1"
                    eng_prompt = await providers.translate_music_prompt_to_english(ctx.settings, clean_prompt)
                    content, mime = await providers.generate_music(
                        ctx.settings,
                        eng_prompt,
                        duration_seconds=args.duration_seconds,
                        force_instrumental=args.instrumental,
                        model_id=chosen_model,
                        output_format="mp3_44100_128",
                    )
                    meta = {"provider": "elevenlabs"}
                sound_type = "music"
            else:
                use_gc_sfx = (chosen_model is not None and is_google_audio_model(chosen_model)) or (
                    chosen_model is None and not has_el and has_gc
                )
                if use_gc_sfx and has_gc:
                    chosen_model = chosen_model or "google/lyria-3-clip-preview"
                    content, mime, meta = await generate_vertex_sound_effect(
                        ctx.settings,
                        clean_prompt,
                        model_id=chosen_model,
                        duration_seconds=args.duration_seconds,
                    )
                else:
                    chosen_model = chosen_model or "eleven_text_to_sound_v2"
                    eng_prompt = await providers.translate_sound_prompt_to_english(ctx.settings, clean_prompt)
                    content, mime = await providers.generate_sound_effect(
                        ctx.settings,
                        eng_prompt,
                        duration_seconds=args.duration_seconds,
                        prompt_influence=0.4,
                        output_format="mp3_44100_128",
                        loop=False,
                    )
                    meta = {"provider": "elevenlabs"}
                sound_type = "sound_effect"
            ext = "wav" if "wav" in mime.lower() else "mp3"
            storage_name = str(uuid4())
            (ctx.upload_dir / storage_name).write_bytes(content)
            safe_prefix = re.sub(r"[^a-zA-Z0-9_-]", "-", clean_prompt[:16]).strip("-") or (
                "voice" if is_voice else ("music" if is_music else "sound")
            )
            sound_id = str(uuid4())
            with ctx.sessions() as db:
                item = GeneratedSound(
                    id=sound_id,
                    user_id=ctx.user_id,
                    sound_type=sound_type,
                    prompt=clean_prompt,
                    duration_seconds=args.duration_seconds,
                    output_format="wav_24000" if ext == "wav" else "mp3_44100_128",
                    instrumental=args.instrumental if is_music else None,
                    model_id=chosen_model,
                    metadata_json=json.dumps(meta, ensure_ascii=False) if meta else None,
                    filename=f"{safe_prefix}-{sound_id[:8]}.{ext}",
                    mime_type=mime,
                    size=len(content),
                    storage_name=storage_name,
                )
                db.add(item)
                db.commit()
            file_url = f"/api/sounds/{sound_id}/file"
            title_prefix = "Voix générée" if is_voice else ("Musique générée" if is_music else "Effet sonore généré")
            act = ctx.record_action(
                ChatToolAction(
                    studio="sound",
                    action="generated",
                    title=f"{title_prefix} · {clean_prompt[:70]}",
                    subtitle="Écoute directe dans le tchat ou édition dans Sons, Voix & Musique",
                    cta_label="Ouvrir Sons & Musique",
                    resource_id=sound_id,
                    tab="library",
                    prompt=clean_prompt,
                    media_url=file_url,
                    media_type="audio",
                    auto_open=False,
                )
            )
            return {"generated": True, "sound_id": sound_id, "url": file_url, "ui_action": act}
        except Exception as exc:
            _logger.warning("Génération audio directe échouée, ouverture du Studio Son: %s", exc)

    label = "Voix & Narration" if is_voice else ("Composition Musicale" if is_music else "Effets Sonores")
    act = ctx.record_action(
        ChatToolAction(
            studio="sound",
            action="open",
            title=f"Sons & Musique · {label}",
            subtitle=clean_prompt[:140] if clean_prompt else "Studio audio Google Vertex AI (Lyria / Gemini TTS) & ElevenLabs",
            cta_label="Ouvrir Sons & Musique",
            tab=args.tab,
            prompt=clean_prompt or None,
            auto_open=args.auto_open,
        )
    )
    return {"opened": True, "tab": args.tab, "prompt": clean_prompt, "ui_action": act}


async def _exec_images(args: StudioImagesInput, ctx: StudioToolContext) -> dict[str, Any]:
    if args.operation == "list":
        with ctx.sessions() as db:
            imgs = list(
                db.scalars(
                    select(GeneratedImage)
                    .where(GeneratedImage.user_id == ctx.user_id)
                    .order_by(GeneratedImage.created_at.desc())
                    .limit(12)
                )
            )
            items = [
                {
                    "id": img.id,
                    "prompt": img.prompt,
                    "aspect_ratio": img.aspect_ratio,
                    "url": f"/api/images/{img.id}/file",
                }
                for img in imgs
            ]
        if args.auto_open:
            ctx.record_action(
                ChatToolAction(
                    studio="images",
                    action="open",
                    title="Studio Image · Galerie",
                    subtitle=f"{len(items)} création(s) enregistrée(s)",
                    cta_label="Ouvrir Studio Image",
                    auto_open=True,
                )
            )
        return {"images": items, "count": len(items)}

    clean_prompt = args.prompt.strip()
    is_nb3_illustration = args.mode == "illustration_nb3"
    img_model = (
        "google/gemini-nano-banana-3"
        if is_nb3_illustration
        else resolve_preferred_image_model(ctx.settings, None)
    )
    can_gen = (
        args.operation == "generate"
        and args.mode in {"generate", "illustration_nb3"}
        and bool(clean_prompt)
        and not ctx.settings.demo_mode
        and ctx.upload_dir is not None
        and (
            (is_google_model(img_model) and ctx.settings.google_cloud_enabled)
            or (providers.is_ideogram_model(img_model) and ctx.settings.enabled(ctx.settings.ideogram_api_key))
        )
    )
    if can_gen and ctx.upload_dir is not None:
        with ctx.sessions() as db:
            img_count = db.scalar(
                select(func.count()).select_from(GeneratedImage).where(GeneratedImage.user_id == ctx.user_id)
            )
        if int(img_count or 0) >= MAX_GENERATED_IMAGES:
            return {
                "generated": False,
                "error": f"Limite de {MAX_GENERATED_IMAGES} images sauvegardées atteinte.",
            }
        try:
            used_model = img_model
            if is_nb3_illustration:
                didactic_prompt = (
                    "Planche pédagogique et scientifique haute définition, claire et structurée, "
                    "fond propre à contraste élevé, marges de sécurité 8 %, étiquettes lisibles "
                    f"sans texte tronqué ni filigrane :\n{clean_prompt}"
                )
                try:
                    content, mime = await providers.generate_image(
                        ctx.settings,
                        didactic_prompt,
                        args.aspect_ratio,
                        "",
                        model="google/gemini-nano-banana-3",
                        image_size="2K",
                        thinking_level="HIGH",
                    )
                except (ProviderError, httpx.HTTPError, OSError):
                    used_model = "google/gemini-3-pro-image"
                    content, mime = await providers.generate_image(
                        ctx.settings,
                        didactic_prompt,
                        args.aspect_ratio,
                        "",
                        model=used_model,
                    )
            else:
                content, mime = await providers.generate_image(
                    ctx.settings,
                    clean_prompt,
                    args.aspect_ratio,
                    "",
                    model=img_model,
                )
            storage_name = str(uuid4())
            (ctx.upload_dir / storage_name).write_bytes(content)
            ext = {"image/png": "png", "image/webp": "webp"}.get(mime, "jpg")
            image_id = str(uuid4())
            with ctx.sessions() as db:
                item = GeneratedImage(
                    id=image_id,
                    user_id=ctx.user_id,
                    prompt=clean_prompt,
                    aspect_ratio=args.aspect_ratio,
                    filename=f"studio-{image_id[:8]}.{ext}",
                    mime_type=mime,
                    size=len(content),
                    storage_name=storage_name,
                )
                db.add(item)
                db.commit()
            img_url = f"/api/images/{image_id}/file"
            act = ctx.record_action(
                ChatToolAction(
                    studio="images",
                    action="generated",
                    title=(
                        f"Planche Nano Banana 3 · {clean_prompt[:64]}"
                        if is_nb3_illustration
                        else f"Image générée · {clean_prompt[:70]}"
                    ),
                    subtitle=(
                        f"Format {args.aspect_ratio} · 2K HD ({used_model.split('/')[-1]}) · Enregistrée dans Studio Image"
                        if is_nb3_illustration
                        else f"Format {args.aspect_ratio} · Enregistrée dans votre Studio Image"
                    ),
                    cta_label="Ouvrir dans Studio Image",
                    resource_id=image_id,
                    prompt=clean_prompt,
                    aspect_ratio=args.aspect_ratio,
                    media_url=img_url,
                    media_type="image",
                    auto_open=False,
                )
            )
            return {"generated": True, "engine": used_model, "image_id": image_id, "url": img_url, "ui_action": act}
        except (ProviderError, httpx.HTTPError, OSError) as exc:
            _logger.warning("Génération d'image directe échouée, ouverture du Studio Image: %s", exc)

    mode_labels = {
        "generate": "Création d'image IA",
        "svg": "Vectoriel SVG (Ideogram Vector)",
        "upscale": "Agrandissement & Upscale HD",
        "edit": "Retouche & Inpainting",
        "illustration_nb3": "Planche Illustrée (Nano Banana 3 HD)",
        "comic": "Mode BD & Storyboard (Nano Banana 3)",
    }
    act = ctx.record_action(
        ChatToolAction(
            studio="images",
            action="open",
            title=f"Studio Image · {mode_labels.get(args.mode, 'Création')}",
            subtitle=clean_prompt[:140] if clean_prompt else "Génération, retouche, vectorisation SVG et upscale",
            cta_label="Ouvrir Studio Image",
            tab="generate" if is_nb3_illustration else args.mode,
            prompt=clean_prompt or None,
            aspect_ratio=args.aspect_ratio,
            auto_open=args.auto_open,
        )
    )
    return {"opened": True, "mode": args.mode, "prompt": clean_prompt, "ui_action": act}


async def _exec_visual_docs(args: StudioVisualDocsInput, ctx: StudioToolContext) -> dict[str, Any]:
    if args.operation == "open_ingest":
        act = ctx.record_action(
            ChatToolAction(
                studio="visual_docs",
                action="open",
                title="Documents Illustrés · Importer un document",
                subtitle="Ingestion PDF ou photos avec Mistral OCR et découpe de schémas WebP",
                cta_label="Importer un Document Illustré",
                tab="ingest",
                auto_open=args.auto_open,
            )
        )
        return {"opened": True, "tab": "ingest", "ui_action": act}

    with ctx.sessions() as db:
        stmt = select(VisualDocument).where(VisualDocument.user_id == ctx.user_id).order_by(VisualDocument.updated_at.desc())
        q = args.search_query.strip()
        if q:
            stmt = stmt.where(VisualDocument.title.ilike(f"%{q}%"))
        docs = list(db.scalars(stmt.limit(15)))

        target: VisualDocument | None = None
        if args.doc_id:
            target = db.scalar(
                select(VisualDocument).where(VisualDocument.id == args.doc_id, VisualDocument.user_id == ctx.user_id)
            )
        elif q and docs:
            target = docs[0]

        attached_now = False
        if args.operation == "attach_to_chat" and target and ctx.conversation_id:
            conv = db.scalar(
                select(Conversation).where(Conversation.id == ctx.conversation_id, Conversation.user_id == ctx.user_id)
            )
            if conv:
                existing_ids = {lnk.visual_doc_id for lnk in conv.visual_doc_links}
                if target.id not in existing_ids:
                    next_pos = max((lnk.position for lnk in conv.visual_doc_links), default=-1) + 1
                    db.add(ConversationVisualDoc(conversation_id=conv.id, visual_doc_id=target.id, position=next_pos))
                    db.commit()
                attached_now = True

        items = [
            {
                "id": d.id,
                "title": d.title,
                "slug": d.slug,
                "doc_category": d.doc_category,
                "page_count": d.page_count,
                "figure_count": d.figure_count,
            }
            for d in docs
        ]
        target_meta = (
            {"id": target.id, "title": target.title, "page_count": target.page_count, "figure_count": target.figure_count}
            if target
            else None
        )

    if args.auto_open or args.operation in ("open_reader", "attach_to_chat"):
        title = (
            f"Document Illustré · {target_meta['title']}"
            if target_meta
            else "Bibliothèque de Documents Illustrés"
        )
        sub = (
            f"{'Attaché à cette discussion · ' if attached_now else ''}{target_meta['page_count']} p. · {target_meta['figure_count']} schémas WebP"
            if target_meta
            else f"{len(items)} document(s) compilé(s) dans votre liseuse 3D"
        )
        ctx.record_action(
            ChatToolAction(
                studio="visual_docs",
                action="attached" if attached_now else "open",
                title=title[:240],
                subtitle=sub[:300],
                cta_label="Ouvrir dans la Liseuse 3D",
                resource_id=target_meta["id"] if target_meta else None,
                tab="library",
                auto_open=args.auto_open and not attached_now,
            )
        )
    return {"visual_docs": items, "count": len(items), "attached": attached_now, "selected": target_meta}


async def _exec_workspace(args: StudioWorkspaceInput, ctx: StudioToolContext) -> dict[str, Any]:
    target = args.target
    clean_prompt = args.prompt.strip()
    clean_query = args.query.strip()

    if target == "blogs":
        if args.operation == "create_blog" and clean_prompt and not ctx.settings.demo_mode and ctx.settings.web_search_enabled:
            try:
                cat = normalize_blog_theme_category("general")
                b_title = clean_prompt[:60].capitalize()
                p_title, p_sum, p_content, p_sources = await generate_blog_edition(
                    ctx.settings,
                    clean_prompt,
                    blog_title=b_title,
                    categories=["news"],
                    topic_category=cat,
                )
                with ctx.sessions() as db:
                    blog = Blog(
                        user_id=ctx.user_id,
                        title=p_title[:200],
                        prompt=clean_prompt,
                        theme="sunset",
                        topic_category=cat,
                        categories=["news"],
                    )
                    db.add(blog)
                    db.flush()
                    db.add(
                        BlogPost(
                            blog_id=blog.id,
                            title=p_title,
                            summary=p_sum,
                            content=p_content,
                            sources=p_sources,
                        )
                    )
                    blog.updated_at = now()
                    db.commit()
                    blog_id = blog.id
                    blog_title = blog.title
                act = ctx.record_action(
                    ChatToolAction(
                        studio="blogs",
                        action="created_draft",
                        title=f"Blog créé · {blog_title}",
                        subtitle="Première édition générée avec sources vérifiées",
                        cta_label="Lire dans Blogs d'actualité",
                        resource_id=blog_id,
                        auto_open=args.auto_open,
                    )
                )
                return {"created": True, "blog_id": blog_id, "title": blog_title, "ui_action": act}
            except Exception as exc:
                _logger.warning("Création directe de blog échouée, ouverture de BlogModal: %s", exc)

        with ctx.sessions() as db:
            blogs = list(
                db.scalars(select(Blog).where(Blog.user_id == ctx.user_id).order_by(Blog.updated_at.desc()).limit(12))
            )
            items = [{"id": b.id, "title": b.title, "prompt": b.prompt} for b in blogs]
        act = ctx.record_action(
            ChatToolAction(
                studio="blogs",
                action="open",
                title=f"Blogs d'actualité{f' · {clean_prompt[:60]}' if clean_prompt else ''}",
                subtitle=f"{len(items)} blog(s) de veille actif(s)",
                cta_label="Ouvrir mes Blogs",
                resource_id=args.resource_id,
                prompt=clean_prompt or None,
                auto_open=args.auto_open,
            )
        )
        return {"blogs": items, "ui_action": act}

    if target == "deep_search":
        with ctx.sessions() as db:
            reps = list(
                db.scalars(
                    select(DeepSearchReport)
                    .where(DeepSearchReport.user_id == ctx.user_id)
                    .order_by(DeepSearchReport.created_at.desc())
                    .limit(10)
                )
            )
            items = [{"id": r.id, "title": r.title, "topic": r.topic} for r in reps]
        tab = "reports" if (args.operation == "list" or args.sub_mode == "reports" or args.resource_id) and not clean_prompt else "plan"
        act = ctx.record_action(
            ChatToolAction(
                studio="deep_search",
                action="open",
                title=f"DeepSearch{f' · {clean_prompt[:70]}' if clean_prompt else ''}",
                subtitle="Investigation multi-sources et grands rapports HTML/PDF" if tab == "plan" else f"{len(items)} rapport(s) sauvegardé(s)",
                cta_label="Ouvrir DeepSearch",
                resource_id=args.resource_id,
                tab=tab,
                prompt=clean_prompt or None,
                auto_open=args.auto_open,
            )
        )
        return {"reports": items, "ui_action": act}

    if target == "learn":
        from .flashback.models import FbCourse, FbTheme

        with ctx.sessions() as db:
            fb_courses = list(
                db.scalars(
                    select(FbCourse)
                    .where(FbCourse.user_id == ctx.user_id, FbCourse.deleted_at.is_(None))
                    .order_by(FbCourse.updated_at.desc())
                    .limit(10)
                )
            )
            fb_themes = list(
                db.scalars(
                    select(FbTheme)
                    .where(FbTheme.user_id == ctx.user_id, FbTheme.deleted_at.is_(None))
                    .order_by(FbTheme.updated_at.desc())
                    .limit(10)
                )
            )
            if fb_courses:
                items = [{"id": c.id, "title": c.title, "topic": c.title, "theme_id": c.theme_id} for c in fb_courses]
            else:
                legacy_reports = list(
                    db.scalars(
                        select(LearnReport)
                        .where(LearnReport.user_id == ctx.user_id)
                        .order_by(LearnReport.created_at.desc())
                        .limit(10)
                    )
                )
                items = [{"id": c.id, "title": c.title, "topic": c.topic} for c in legacy_reports]
            themes_payload = [{"id": t.id, "title": t.title} for t in fb_themes]
        tab = "reports" if (args.operation == "list" or args.sub_mode == "reports" or args.resource_id) and not clean_prompt else "plan"
        act = ctx.record_action(
            ChatToolAction(
                studio="learn",
                action="open",
                title=f"Cours & Révision{f' · {clean_prompt[:70]}' if clean_prompt else ''}",
                subtitle=(
                    "Studio Cours Flashback : Triple Vue « Cahier fun », Flashcards FSRS v5, Commentaire /20 & Récitation 10 niveaux"
                    if tab == "plan"
                    else f"{len(items)} cours · {len(themes_payload)} thème(s) actif(s)"
                ),
                cta_label="Ouvrir le Studio Cours",
                resource_id=args.resource_id,
                tab=tab,
                prompt=clean_prompt or None,
                auto_open=args.auto_open,
            )
        )
        return {"courses": items, "themes": themes_payload, "ui_action": act}

    if target == "language":
        tab = args.sub_mode if args.sub_mode in {"home", "lessons", "courses", "review", "conversation", "mistakes"} else "home"
        act = ctx.record_action(
            ChatToolAction(
                studio="language",
                action="open",
                title=f"Studio Langues{f' · {clean_prompt[:70]}' if clean_prompt else ''}",
                subtitle="15 langues : conversation vocale, vocabulaire prononcé, quiz SM-2, shadowing et grammaire",
                cta_label="Ouvrir le Studio Langues",
                tab=tab,
                prompt=clean_prompt or None,
                auto_open=args.auto_open,
            )
        )
        return {"ui_action": act}

    if target == "study":
        kind = args.sub_mode if args.sub_mode in ("flashcards", "quiz", "cloze", "all") else "all"
        act = ctx.record_action(
            ChatToolAction(
                studio="study",
                action="open",
                title="Mode Réviser · Entraînement actif",
                subtitle="Flashcards 3D animées, QCM interactifs et textes à trous",
                cta_label="Lancer l'entraînement",
                kind=kind,
                prompt=clean_prompt or None,
                auto_open=args.auto_open,
            )
        )
        return {"opened": True, "kind": kind, "ui_action": act}

    if target == "canvas":
        act = ctx.record_action(
            ChatToolAction(
                studio="canvas",
                action="open",
                title="Canvas Code · Éditeur multi-fichiers",
                subtitle=clean_prompt[:120] if clean_prompt else "Aperçu web en direct et export .zip",
                cta_label="Ouvrir le Canvas",
                prompt=clean_prompt or None,
                auto_open=args.auto_open,
            )
        )
        return {"opened": True, "ui_action": act}

    if target == "hermes":
        act = ctx.record_action(
            ChatToolAction(
                studio="hermes",
                action="open",
                title=f"Hermes Agent{f' · {clean_prompt[:65]}' if clean_prompt else ''}",
                subtitle="Agent autonome à boucle d'outils, mémoire USER.md et création de @skills",
                cta_label="Ouvrir Hermes Agent",
                prompt=clean_prompt or None,
                auto_open=args.auto_open,
            )
        )
        return {"opened": True, "ui_action": act}

    if target == "multi_agent":
        with ctx.sessions() as db:
            teams = list(db.scalars(select(AgentTeam).where(AgentTeam.user_id == ctx.user_id).limit(10)))
            team_items = [{"id": t.id, "name": t.name, "mode": t.mode} for t in teams]
        act = ctx.record_action(
            ChatToolAction(
                studio="multi_agent",
                action="open",
                title="Conseil IA · Délibération Multi-Agents",
                subtitle="Synthèse collaborative, table ronde ou débat contradictoire",
                cta_label="Configurer le Conseil IA",
                kind=args.sub_mode or None,
                prompt=clean_prompt or None,
                auto_open=args.auto_open,
            )
        )
        return {"teams": team_items, "ui_action": act}

    if target == "topics":
        with ctx.sessions() as db:
            spaces = list(
                db.scalars(select(TopicSpace).where(TopicSpace.user_id == ctx.user_id).order_by(TopicSpace.updated_at.desc()))
            )
            matched = next(
                (s for s in spaces if clean_query and clean_query.lower() in s.title.lower()),
                None,
            )
            space_items = [{"id": s.id, "title": s.title, "topic_type": s.topic_type} for s in spaces[:12]]
        target_id = args.resource_id or (matched.id if matched else (spaces[0].id if len(spaces) == 1 else None))
        act = ctx.record_action(
            ChatToolAction(
                studio="topics",
                action="open",
                title=f"Espace Thématique · {matched.title}" if matched else "Mes Espaces Thématiques",
                subtitle=f"{len(space_items)} espace(s) de suivi et mémoire de projet",
                cta_label="Ouvrir l'Espace",
                resource_id=target_id,
                auto_open=args.auto_open,
            )
        )
        return {"topics": space_items, "ui_action": act}

    if target == "memories":
        with ctx.sessions() as db:
            mems = list(db.scalars(select(Memory).where(Memory.user_id == ctx.user_id).order_by(Memory.created_at.desc()).limit(15)))
            mem_items = [{"id": m.id, "content": m.content} for m in mems]
        act = ctx.record_action(
            ChatToolAction(
                studio="memories",
                action="open",
                title="Souvenirs & Mémoire personnelle",
                subtitle=f"{len(mem_items)} souvenir(s) actif(s)",
                cta_label="Voir mes souvenirs",
                tab="memories",
                auto_open=args.auto_open,
            )
        )
        return {"memories": mem_items, "ui_action": act}

    if target == "skills":
        with ctx.sessions() as db:
            sks = list(db.scalars(select(Skill).where(Skill.user_id == ctx.user_id).order_by(Skill.updated_at.desc()).limit(15)))
            sk_items = [{"id": s.id, "name": s.name} for s in sks]
        act = ctx.record_action(
            ChatToolAction(
                studio="skills",
                action="open",
                title="Compétences (@skills)",
                subtitle=f"{len(sk_items)} compétence(s) personnalisée(s)",
                cta_label="Gérer mes compétences",
                auto_open=args.auto_open,
            )
        )
        return {"skills": sk_items, "ui_action": act}

    if target == "voice_fullscreen":
        act = ctx.record_action(
            ChatToolAction(
                studio="voice_fullscreen",
                action="open",
                title="Mode Vocal Plein Écran",
                subtitle="Dialogue mains-libres en direct avec synthèse vocale",
                cta_label="Passer en Vocal Plein Écran",
                auto_open=args.auto_open,
            )
        )
        return {"opened": True, "ui_action": act}

    act = ctx.record_action(
        ChatToolAction(
            studio="toolbox",
            action="open",
            title="Boîte à outils & Studios IA",
            subtitle="Accès direct aux 14 Studios de création, recherche, finance et apprentissage",
            cta_label="Ouvrir la Boîte à outils",
            auto_open=args.auto_open,
        )
    )
    return {"opened": True, "ui_action": act}


# ---------------------------------------------------------------------------
# Registre déclaratif OpenAI / Vertex Function Calling
# ---------------------------------------------------------------------------


def _tool_spec(name: str, description: str, model_cls: type[BaseModel]) -> dict[str, Any]:
    schema = model_cls.model_json_schema()
    schema.pop("title", None)
    return {
        "type": "function",
        "function": {
            "name": name,
            "description": description,
            "parameters": schema,
        },
    }


class StudioComponentsInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    operation: Literal["open_studio", "open_wizard", "open_component", "create_draft", "list"] = Field(
        default="open_studio",
        description="`open_studio` ouvre la bibliothèque Mes Composants ; `open_wizard` ouvre le Wizard de conception pré-rempli ; `open_component` ouvre un composant existant ; `create_draft` crée directement un composant via l'Architecte ; `list` liste les composants.",
    )
    component_id: str | None = Field(default=None, max_length=64)
    search_query: str = Field(default="", max_length=200)
    prompt: str = Field(default="", max_length=4000, description="Idée ou mission du composant dynamique à créer.")
    auto_open: bool = True


async def _exec_components(args: StudioComponentsInput, ctx: StudioToolContext) -> dict[str, Any]:
    from .dynamic_component_manifest import normalize_manifest
    from .dynamic_component_wizard import interview_component_wizard

    clean_prompt = args.prompt.strip()
    q = args.search_query.strip()

    if args.operation == "create_draft" and clean_prompt:
        wiz = await interview_component_wizard(
            settings=ctx.settings,
            prompt=clean_prompt,
            model=ctx.model,
            force_finalize=True,
        )
        draft = wiz["draft_component"]
        manifest = normalize_manifest(draft.get("manifest"))
        init_state = dict((manifest.get("state_config") or {}).get("initial_state") or {})
        with ctx.sessions() as db:
            comp = DynamicComponent(
                user_id=ctx.user_id,
                name=draft["name"],
                slug=draft["slug"],
                tagline=draft["tagline"],
                description=draft["description"],
                category=draft["category"],
                icon=draft["icon"],
                accent_tone=draft["accent_tone"],
                mission=draft["mission"],
                system_prompt=draft["system_prompt"],
                model=ctx.model or "auto",
                creativity=draft["creativity"],
                render_mode="native",
                is_reusable_card=bool(draft.get("is_reusable_card")),
                manifest_json=manifest,
                user_state_json=init_state,
            )
            db.add(comp)
            db.commit()
            db.refresh(comp)
            comp_id = comp.id
            comp_name = comp.name
            comp_tagline = comp.tagline
        act = ctx.record_action(
            ChatToolAction(
                studio="components",
                action="created",
                title=f"Composant créé · {comp_name}"[:240],
                subtitle=comp_tagline or "Prêt dans votre bibliothèque Mes Composants",
                cta_label="Ouvrir le composant",
                resource_id=comp_id,
                tab="design",
                auto_open=args.auto_open,
            )
        )
        return {"created": True, "component_id": comp_id, "name": comp_name, "ui_action": act}

    with ctx.sessions() as db:
        stmt = (
            select(DynamicComponent)
            .where(DynamicComponent.user_id == ctx.user_id)
            .order_by(DynamicComponent.is_pinned.desc(), DynamicComponent.updated_at.desc())
        )
        if q:
            like = f"%{q}%"
            stmt = stmt.where(
                or_(
                    DynamicComponent.name.ilike(like),
                    DynamicComponent.slug.ilike(like),
                    DynamicComponent.tagline.ilike(like),
                )
            )
        comps = list(db.scalars(stmt.limit(20)))
        selected: DynamicComponent | None = None
        if args.component_id:
            selected = db.scalar(
                select(DynamicComponent).where(
                    DynamicComponent.id == args.component_id,
                    DynamicComponent.user_id == ctx.user_id,
                )
            )
        elif q and comps:
            selected = comps[0]
        items = [
            {
                "id": c.id,
                "name": c.name,
                "slug": c.slug,
                "tagline": c.tagline,
                "category": c.category,
                "is_pinned": c.is_pinned,
            }
            for c in comps
        ]

    if args.operation == "open_wizard" or (clean_prompt and not selected):
        act = ctx.record_action(
            ChatToolAction(
                studio="components",
                action="open",
                title="Mes Composants · Mode Wizard",
                subtitle=clean_prompt[:160] if clean_prompt else "Concevoir un composant dynamique par entretien ou briques",
                cta_label="Ouvrir l'Atelier",
                tab="wizard",
                prompt=clean_prompt or None,
                auto_open=args.auto_open,
            )
        )
        return {"opened": True, "tab": "wizard", "ui_action": act}

    title = f"Composant · {selected.name}"[:240] if selected else "Mes Composants (Bibliothèque & Fabrique)"
    subtitle = (
        selected.tagline or selected.mission[:160]
        if selected
        else f"{len(items)} composant(s) dans votre bibliothèque"
    )
    act = ctx.record_action(
        ChatToolAction(
            studio="components",
            action="open",
            title=title,
            subtitle=subtitle[:300],
            cta_label="Ouvrir Mes Composants",
            resource_id=selected.id if selected else None,
            tab="use" if selected else "library",
            query=q or None,
            auto_open=args.auto_open,
        )
    )
    return {"components": items, "count": len(items), "ui_action": act}


STUDIO_TOOLS_BY_NAME: dict[str, tuple[str, type[BaseModel], Any, dict[str, Any]]] = {
    "studio_components": (
        "components",
        StudioComponentsInput,
        _exec_components,
        _tool_spec(
            "studio_components",
            "Ouvre, recherche, lance ou crée un Composant Dynamique dans « Mes Composants » (assemblage de Briques IA/UI ou Mode Wizard interactif, connecteurs Web/Finance/Docs/Médias).",
            StudioComponentsInput,
        ),
    ),
    "studio_presentations": (
        "presentations",
        StudioPresentationsInput,
        _exec_presentations,
        _tool_spec(
            "studio_presentations",
            "Crée une présentation 16:9 structurée (storyboard + ouverture automatique du Studio Présentations façon NotebookLM / Nano Banana Pro) ou ouvre/liste les présentations existantes.",
            StudioPresentationsInput,
        ),
    ),
    "studio_pages": (
        "pages",
        StudioPagesInput,
        _exec_pages,
        _tool_spec(
            "studio_pages",
            "Crée un brouillon de page Web autonome ou fiche A4 dans monClair Pages, ouvre l'éditeur de mini-applications interactives (`kind='app'`), ou liste les pages existantes.",
            StudioPagesInput,
        ),
    ),
    "studio_finance": (
        "finance",
        StudioFinanceInput,
        _exec_finance,
        _tool_spec(
            "studio_finance",
            "Ouvre l'outil Marchés Financiers sur le bon onglet : Cockpit Pro Uncle Stock (`cockpit`), Le Journal de la Bourse (`journal`), Portefeuilles & Grand Stratège (`portfolio`), Générateur (`portfolio_generator`), Graphique (`chart_tech`), Dossier & Fiches Slides (`fundamentals`), Screener (`screener`), Backtest (`backtest`), Secteurs, Résultats, Insiders, Synchro EODHD ou Trading Replay.",
            StudioFinanceInput,
        ),
    ),
    "studio_videos": (
        "videos",
        StudioVideosInput,
        _exec_videos,
        _tool_spec(
            "studio_videos",
            "Interroge, recherche, importe une URL YouTube, suit une chaîne YouTube (`subscribe_channel`), actualise les nouveautés (`refresh_channels`), récupère les X dernières vidéos d'une chaîne suivie (`backfill_channel`) ou ouvre « Mes Vidéos ».",
            StudioVideosInput,
        ),
    ),
    "studio_sound": (
        "sound",
        StudioSoundInput,
        _exec_sound,
        _tool_spec(
            "studio_sound",
            "Ouvre le Studio Audio, Voix & Musique (Lyria 4/3/2, Paroles en 2 étapes, Gemini 3.8/2.5 TTS Solo & Dialogue 2 voix, Chirp 3 HD, bruitages/effets sonores ElevenLabs, bibliothèque audio) ou génère directement une piste audio.",
            StudioSoundInput,
        ),
    ),
    "studio_images": (
        "images",
        StudioImagesInput,
        _exec_images,
        _tool_spec(
            "studio_images",
            "Ouvre le Studio Image (création IA, planche Nano Banana 3, Mode BD/Storyboard `comic`, vectorisation SVG, upscale HD, retouche) ou génère directement une illustration dans la bibliothèque.",
            StudioImagesInput,
        ),
    ),
    "studio_visual_docs": (
        "visual_docs",
        StudioVisualDocsInput,
        _exec_visual_docs,
        _tool_spec(
            "studio_visual_docs",
            "Recherche, attache à la conversation ou ouvre un Document Illustré (livret de règles, manuel, rapport compilé Mistral OCR + schémas WebP dans la Liseuse 3D).",
            StudioVisualDocsInput,
        ),
    ),
    "studio_notes": (
        "notes",
        StudioNotesInput,
        exec_studio_notes,
        _tool_spec(
            "studio_notes",
            "Recherche, liste, lit ou crée une note dans le Deuxième Cerveau Markdown souverain (`/studio/notes`) de l'utilisateur connecté.",
            StudioNotesInput,
        ),
    ),
    "studio_courses": (
        "courses",
        StudioCoursesInput,
        exec_studio_courses,
        _tool_spec(
            "studio_courses",
            "Consulte le Studio Cours Flashback (`/studio/learn`) : matières, chapitres, flashcards FSRS dues, fiches Méthodo & Automatismes, exercices 6 disciplines, Commentaire Prof Agrégé et mode remédiation visuelle Oscours !.",
            StudioCoursesInput,
        ),
    ),
    "studio_language": (
        "language",
        StudioLanguageInput,
        exec_studio_language,
        _tool_spec(
            "studio_language",
            "Consulte le Studio Langues (`/studio/language`) : profils CECR, XP, cartes SM-2 dues, 30 voix IA Gemini TTS, et ouvre la Conversation vocale ou le Mode Prononciation.",
            StudioLanguageInput,
        ),
    ),
    "studio_code": (
        "code",
        StudioCodeInput,
        exec_studio_code,
        _tool_spec(
            "studio_code",
            "Consulte le Studio Code (`/studio/code`) : parcours de programmation (Python, TypeScript, Rust…), niveau, XP, exercices et cartes SM-2.",
            StudioCodeInput,
        ),
    ),
    "studio_arena": (
        "arena",
        StudioArenaInput,
        exec_studio_arena,
        _tool_spec(
            "studio_arena",
            "Consulte l'Arène de Réflexion (`/studio/arena`) : liste les débats multi-modèles, lit les verdicts synthétisés ou ouvre l'Arène sur un nouveau sujet.",
            StudioArenaInput,
        ),
    ),
    "studio_workspace": (
        "workspace",
        StudioWorkspaceInput,
        _exec_workspace,
        _tool_spec(
            "studio_workspace",
            "Lance ou consulte les autres studios et outils de monClair : `deep_search`, `learn` (Cours), `study` (Mode Réviser Flashcards/Quiz), `canvas` (Code Canvas), `blogs`, `multi_agent` (Conseil IA), `hermes`, `topics` (Espaces), `memories`, `skills`, `voice_fullscreen`, `toolbox`.",
            StudioWorkspaceInput,
        ),
    ),
}

CHAT_STUDIO_TOOLS: list[dict[str, Any]] = [entry[3] for entry in STUDIO_TOOLS_BY_NAME.values()]


def get_studio_tools_for_domains(domains: set[str]) -> list[dict[str, Any]]:
    """Retourne uniquement les schémas d'outils correspondant aux domaines détectés."""
    if "all" in domains:
        return list(CHAT_STUDIO_TOOLS)
    return [
        spec
        for _name, (domain, _cls, _fn, spec) in STUDIO_TOOLS_BY_NAME.items()
        if domain in domains
    ]


def format_studio_tool_status(fn_name: str, args: dict[str, Any]) -> str:
    labels = {
        "studio_components": "Mes Composants · Ouverture de l'atelier et de la bibliothèque…",
        "studio_presentations": "Studio Présentations · Préparation du storyboard et ouverture du studio…",
        "studio_pages": "monClair Pages · Préparation du brouillon et ouverture de l'éditeur…",
        "studio_finance": "Marchés Financiers · Ouverture du tableau de bord…",
        "studio_videos": "Mes Vidéos · Consultation de votre vidéothèque YouTube…",
        "studio_sound": "Sons & Musique · Préparation du studio audio…",
        "studio_images": "Studio Image · Préparation de l'atelier visuel…",
        "studio_visual_docs": "Documents Illustrés · Consultation de la bibliothèque…",
        "studio_notes": "Deuxième Cerveau · Consultation de vos notes souveraines…",
        "studio_courses": "Studio Cours (Flashback) · Consultation de vos chapitres & révisions…",
        "studio_language": "Studio Langues · Consultation de vos profils & prononciation…",
        "studio_code": "Studio Code · Consultation de vos parcours de programmation…",
        "studio_arena": "Arène de Réflexion · Consultation de vos débats & verdicts…",
        "studio_workspace": f"Ouverture de l'outil {args.get('target', 'monClair')}…",
    }
    return labels.get(fn_name, f"Exécution de l'outil `{fn_name}`…")


async def execute_chat_studio_tool(
    fn_name: str,
    raw_args: str | dict[str, Any] | None,
    ctx: StudioToolContext,
) -> dict[str, Any]:
    """Valide strictement les arguments et exécute un outil Studio scopé à `ctx.user_id`."""
    entry = STUDIO_TOOLS_BY_NAME.get(fn_name)
    if entry is None:
        return {"error": f"Outil Studio inconnu : {fn_name}"}
    _domain, schema_cls, handler, _spec = entry
    try:
        if isinstance(raw_args, str):
            parsed = json.loads(raw_args) if raw_args.strip() else {}
        elif isinstance(raw_args, dict):
            parsed = raw_args
        else:
            parsed = {}
        if not isinstance(parsed, dict):
            raise ValueError("Les arguments doivent être un objet JSON.")
        validated = schema_cls.model_validate(parsed)
    except (ValueError, ValidationError) as exc:
        return {"error": f"Arguments invalides pour `{fn_name}` : {exc}"}

    if fn_name not in ctx.consulted_tools:
        ctx.consulted_tools.append(fn_name)
    return await handler(validated, ctx)
