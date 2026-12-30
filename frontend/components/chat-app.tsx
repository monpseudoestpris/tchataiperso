"use client";

import {
  ArrowDown, ArrowRightLeft, ArrowUp, AudioLines, Bookmark, BookOpen, Brain, Check, ChevronDown, ChevronLeft, ChevronRight,
  CircleAlert, Code2, Compass, Copy, Download, ExternalLink, Eye, FileCode2, FileText, FolderArchive, FolderKanban,
  Globe, Globe2, GraduationCap, ImagePlus, LayoutGrid, LineChart, Link2, LoaderCircle, LogOut, Maximize2, Menu, MessageCircle, Newspaper, PanelLeftClose, Paperclip,
  Pause, Pencil, Pin, Play, Plus, Power, Presentation, Search, Settings, Share2, Shield, Sliders, SlidersHorizontal, Sparkles, Square, SquarePlay, Star, Target, Trash2, TrendingUp, Trophy, Unlink, Users, Volume2, WandSparkles, X,
} from "lucide-react";
import { isValidElement, memo, useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import { AdminPanel } from "@/components/admin-panel";
import { AuthPanel } from "@/components/auth-panel";
import { BlogModal } from "@/components/blog-modal";
import { BrainStudio } from "@/components/brain-studio";
import { BrainCrystallizeModal, type CrystallizeSource } from "@/components/brain-crystallize-modal";
import { CodeStudio } from "@/components/code-studio";
import { LanguageStudio } from "@/components/language-studio";
import { StudioOverlayModal } from "@/components/studio-modal-controls";
import {
  AttachmentAnalysis,
  AttachmentView,
  ChatUrlAttachModal,
  markdownRehypePlugins,
  markdownRemarkPlugins,
  normalizeMathMarkdown,
  type YoutubeTranscriptAction,
} from "@/components/chat-attachment-analysis";
import { VideoLibraryModal } from "@/components/video-library-modal";
import { QuitAppButton, QuitAppModal } from "@/components/quit-app-modal";
import {
  buildYoutubeActionPrompt,
  isYoutubeUrl,
  type UrlImportSubmitPayload,
} from "@/lib/youtube-actions";
import { CodeCanvas } from "@/components/code-canvas";
import { ArtifactInlineCard } from "@/components/artifact-inline-card";
import {
  collectConversationArtifactVersions,
  parseMessageArtifacts,
  type ArtifactVersionEntry,
} from "@/lib/artifacts";
import { DeepSearchModal } from "@/components/deep-search-modal";
import { ResearchActivityModal } from "@/components/research-activity-modal";
import type { ResearchActivity, ResearchRun } from "@/lib/research-activity";
import { safeChatUrlTransform, safeExternalHref } from "@/lib/url-safety";
import { FamilyModal } from "@/components/family-modal";
import { ImageStudioModal } from "@/components/image-studio-modal";
import { DynamicComponentsModal, type StudioPosture } from "@/components/dynamic-components-modal";
import { PresentationStudioModal } from "@/components/presentation-studio-modal";
import { SoundStudioModal } from "@/components/sound-studio-modal";
import { MiniaturePaintModal } from "@/components/miniature-paint-modal";
import { BookSheetsModal } from "@/components/book-sheets-modal";
import { WritingStudioModal } from "@/components/writing-studio-modal";
import { FinanceModal, type FinanceMainTab } from "@/components/finance-modal";
import { EarningsTodayAlertModal } from "@/components/earnings-today-alert-modal";
import { MultiAgentModal } from "@/components/multi-agent-modal";
import { ArenaStudioModal } from "@/components/arena-studio-modal";
import { HermesAgentModal } from "@/components/hermes-agent-modal";
import { ChatInteractiveBlock, interactiveKindFromClass } from "@/components/chat-interactive-block";
import { ChatDiagramBlock, extractDiagramFromPreChildren } from "@/components/diagrams/ChatDiagramBlock";
import { CourseStudioModal } from "@/components/course-studio-modal";
import { ModelModal } from "@/components/model-modal";
import { SettingsModal } from "@/components/settings-modal";
import { SkillsPanel } from "@/components/skills-panel";
import { ToolsModal } from "@/components/tools-modal";
import { isModuleEnabled, normalizeDisabledModules } from "@/lib/user-modules";
import { SpatialThoughtPanel, SpatialThinkingLive } from "@/components/spatial-thinking-card";
import { SpatialComposerBeam } from "@/components/spatial-composer-beam";
import { TopicModal } from "@/components/topic-modal";
import { ChatAttachedSites } from "@/components/chat-attached-sites";
import { CreativityControl, formatCreativityBadge } from "@/components/creativity-control";
import {
  applyReasoningEffort,
  getReasoningCapabilities,
  readReasoningEffort,
  TopbarReasoningControl,
  type ReasoningEffortLevel,
} from "@/components/reasoning-effort-control";
import { QuickThemeToggle } from "@/components/quick-theme-toggle";
import { OfflineModeToggle } from "@/components/offline-mode-toggle";
import { QuickGoogleLinksButton } from "@/components/quick-google-links";
import {
  OFFLINE_DISABLED_REASON,
  hydrateOfflineModeFromServer,
  useOfflineMode,
} from "@/lib/offline-mode";
import { SidebarCreativityPotentiometer } from "@/components/sidebar-creativity-potentiometer";
import { WebPageModal } from "@/components/web-page-modal";
import { VisualDocModal } from "@/components/visual-doc-modal";
import { searchVisualDocQas, type QaCacheHitMeta, type VisualDocQAItem } from "@/lib/api";
import { ChatStudioInlinePill, ChatToolActionCards, SlashCommandMenu } from "@/components/chat-tool-action-card";
import {
  filterSlashToolCommands,
  findSlashCommandQuery,
  parseClairStudioHref,
  type ChatToolAction,
  type SlashToolCommandSpec,
} from "@/lib/chat-studio-dispatcher";
import { ChatFocusDiscussionModal } from "@/components/chat-focus-discussion-modal";
import { VoiceFullscreenModal } from "@/components/voice-fullscreen-modal";
import { VoiceRecorderButton } from "@/components/voice-recorder-button";
import { VoiceSettingsMenu } from "@/components/voice-settings-menu";
import { ComposerCollapseHandle, ComposerCollapsedDock } from "@/components/composer-collapse-bar";
import { LanHttpsSwitchButton } from "@/components/lan-https-switch-button";
import { synthesizeSpeech } from "@/lib/voice-api";
import { PipelinedTtsPlayer } from "@/lib/streaming-tts-queue";
import { ApiError, api, attachUrl, attachVisualDocToConversation, createLearnReportFromMessage, createReportFromMessage, detachVisualDocFromConversation, ensureVisualDocFromFinanceReport, errorMessage, fetchDynamicComponents, fetchSavedVideos, fetchTopics, linkConversationToTopic, unlinkConversationFromTopic, updateSavedVideo, skillToSlug, streamMessage, type Attachment, type AuthUser, type Config, type Conversation, type DynamicComponentSummary, type FamilyGroupInfo, type FinancialDashboardData, type ImageModel, type Memory, type Message, type Model, type MultiAgentConfig, type PageBrick, type QuarterlyReport, type SamplingParameters, type Skill, type Source, type StageModelsConfig, type TopicSpace, type VisualDocSummary, type WebPage } from "@/lib/api";
import { completeCatalogRefresh } from "@/lib/model-catalog-diff";
import { extractDocMetaFromImageSrc, isIncompleteLocalDocImage, isLocalVisualDocImage, linkifyPageCitations, parseAssetCitationHref, parsePageCitationHref, prepareStreamingVisualMarkdown } from "@/lib/visual-doc-markdown";
import { collectConversationCanvasFiles, createZipBlob, extractCanvasFiles, hasExplicitCanvasFiles, triggerBlobDownload, type CanvasFile } from "@/lib/code-canvas";
import { hasInteractiveLearnModules, stripInteractiveModulesForBody } from "@/lib/learn-parser";
import { resolveStartupDefaultModel, useModelFavorites } from "@/lib/model-favorites";
import { GoogleQuickModelsBar } from "@/components/google-quick-models-bar";
import { SpatialCommandPalette, SpatialCommandTrigger } from "@/components/spatial-command-palette";
import { SpatialWelcomeStage } from "@/components/spatial-welcome-stage";
import { broadcastCrossTabLogout, type CrossTabChatPayload } from "@/lib/cross-tab-bridge";
import { useCrossTabChatReceiver } from "@/lib/use-cross-tab-chat-receiver";

function extractThoughtAndContent(text: string): { thought: string; cleanContent: string } {
  if (!text) return { thought: "", cleanContent: "" };
  const thinkMatch = text.match(/^<think>([\s\S]*?)<\/think>\s*/);
  if (thinkMatch) {
    return {
      thought: thinkMatch[1].trim(),
      cleanContent: text.slice(thinkMatch[0].length),
    };
  }
  return { thought: "", cleanContent: text };
}

const DEFAULT_THEMES = [
  "Codage",
  "Santé",
  "Travail & Projets",
  "Sciences & Tech",
  "Apprentissage",
  "Finance & Droit",
  "Création & Design",
  "Vie quotidienne",
  "Culture & Loisirs",
  "Général",
];

function themeTone(theme?: string) {
  const key = (theme || "Général").toLocaleLowerCase("fr");
  if (key.includes("codage") || key.includes("code") || key.includes("dev")) return "code";
  if (key.includes("santé") || key.includes("sante") || key.includes("médecin")) return "health";
  if (key.includes("travail") || key.includes("projet")) return "work";
  if (key.includes("science") || key.includes("tech")) return "science";
  if (key.includes("apprenti") || key.includes("cours")) return "learn";
  if (key.includes("finance") || key.includes("droit")) return "finance";
  if (key.includes("création") || key.includes("design") || key.includes("art")) return "creative";
  if (key.includes("quotidien") || key.includes("cuisine") || key.includes("maison")) return "daily";
  if (key.includes("culture") || key.includes("loisir")) return "culture";
  return "general";
}

const suggestions = [
  { icon: WandSparkles, title: "Faire émerger une idée", description: "Explorer une piste et lui donner forme", prompt: "Aide-moi à explorer une idée. Pose-moi quelques questions pour comprendre ce que je veux créer." },
  { icon: Newspaper, title: "Créer un blog d’actualités", description: "Veille auto sur les news IA via SearXNG", prompt: "Les dernières actualités et avancées en intelligence artificielle" },
  { icon: FileText, title: "Travailler un document", description: "Résumer, analyser, prendre du recul", prompt: "Je vais joindre un document. Peux-tu m’en proposer une synthèse et en faire ressortir les points essentiels ?" },
  { icon: ImagePlus, title: "Imaginer une image", description: "Du premier mot à une création visuelle", prompt: "Une petite maison d’architecte au milieu d’une forêt brumeuse, lumière du matin, photographie cinématographique." },
];

function subscribeToLocation(callback: () => void) {
  window.addEventListener("popstate", callback);
  window.addEventListener("hashchange", callback);
  return () => {
    window.removeEventListener("popstate", callback);
    window.removeEventListener("hashchange", callback);
  };
}

function getInvitationToken() {
  return new URLSearchParams(window.location.hash.slice(1)).get("invite") ?? "";
}

function shortDate(value: string) {
  return new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short" }).format(new Date(value));
}

function dateGroup(value: string) {
  const day = new Date(value);
  const today = new Date();
  if (day.toDateString() === today.toDateString()) return "Aujourd’hui";
  if (today.getTime() - day.getTime() < 7 * 86400000) return "Ces 7 derniers jours";
  return "Plus tôt";
}

function BrandMark({ small = false }: { small?: boolean }) {
  return (
    <span className={`brand-mark ${small ? "small" : ""}`} aria-hidden="true">
      <svg viewBox="0 0 32 32" fill="none">
        <path d="M16 5v22M5 16h22M8.2 8.2l15.6 15.6M8.2 23.8 23.8 8.2" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
        <circle cx="16" cy="16" r="2.4" fill="var(--accent-primary)" />
      </svg>
    </span>
  );
}

function IconButton({ label, children, className = "", ...props }: { label: string; children: ReactNode; className?: string } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" className={`icon-button ${className}`} aria-label={label} title={label} {...props}>{children}</button>;
}

function extractFollowUpQuestions(markdown: string): { cleanMarkdown: string; questions: string[] } {
  if (!markdown) return { cleanMarkdown: markdown, questions: [] };
  // Matches header like "### 💡 Questions connexes", "### Questions connexes", "**Questions connexes :**"
  // followed by bullet points "- Question ?" or "- Affirmation / réponse"
  const regex = /(?:^|\n)(?:###?\s*(?:💡\s*)?(?:Questions connexes|Pistes de relance|Pour continuer)(?:\s*\(.*?\))?|\*\*(?:💡\s*)?(?:Questions connexes|Pistes de relance|Pour continuer)(?:\s*:)?\*\*)\s*\n([\s\S]*?)$/i;
  const match = markdown.match(regex);
  if (!match) return { cleanMarkdown: markdown, questions: [] };

  const rawList = match[1];
  const lines = rawList.split("\n");
  const questions: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    // Bullet item: "- [Question]" or "* [Question]" or "1. [Question]"
    const bulletMatch = trimmed.match(/^(?:[-*]|\d+\.)\s*(?:\[(.*?)\]|(.*?))$/);
    if (bulletMatch) {
      const q = (bulletMatch[1] || bulletMatch[2] || "").trim();
      if (q && q.length > 3) {
        questions.push(q);
      }
    }
  }

  if (questions.length === 0) {
    return { cleanMarkdown: markdown, questions: [] };
  }

  const cleanMarkdown = markdown.slice(0, match.index).trimEnd();
  return { cleanMarkdown, questions };
}

type LightboxImageInfo = {
  src: string;
  fallbackSrc?: string;
  title: string;
  pageUrl?: string;
  domain?: string;
  resolution?: string;
  docSlug?: string;
  docTitle?: string;
  docPage?: number;
  docPageCount?: number;
};

function safeHostname(url?: string): string {
  if (!url) return "";
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function MarkdownInlineImage({
  src,
  alt,
  imageSources,
  visualDocs,
  onOpenLightbox,
}: {
  src?: string;
  alt?: string;
  imageSources: Source[];
  visualDocs?: VisualDocSummary[];
  onOpenLightbox: (info: LightboxImageInfo) => void;
}) {
  const rawSrc = typeof src === "string" ? src.trim() : "";
  const isIncomplete = isIncompleteLocalDocImage(rawSrc);
  const isLocalDoc = isLocalVisualDocImage(rawSrc);
  const docMeta = useMemo(() => extractDocMetaFromImageSrc(rawSrc), [rawSrc]);
  const matchedVisualDoc = useMemo(
    () => (docMeta && visualDocs ? visualDocs.find(d => d.slug === docMeta.slug) : undefined),
    [docMeta, visualDocs],
  );
  const matched = useMemo(
    () =>
      imageSources.find(
        item =>
          item.img_src === rawSrc ||
          item.thumbnail_src === rawSrc ||
          item.url === rawSrc,
      ),
    [imageSources, rawSrc],
  );
  const primarySrc = matched?.img_src || rawSrc;
  const fallbackSrc =
    matched?.thumbnail_src && matched.thumbnail_src !== primarySrc
      ? matched.thumbnail_src
      : undefined;
  const [activeSrc, setActiveSrc] = useState(primarySrc);
  const [triedFallback, setTriedFallback] = useState(false);
  const [failed, setFailed] = useState(false);

  const [prevPrimarySrc, setPrevPrimarySrc] = useState(primarySrc);
  if (prevPrimarySrc !== primarySrc) {
    setPrevPrimarySrc(primarySrc);
    setActiveSrc(primarySrc);
    setTriedFallback(false);
    setFailed(false);
  }

  // 1. Anti-clignotement pendant le streaming :
  // Tant que le LLM n'a pas fini d'écrire ".webp", on affiche un placeholder propre
  if (isIncomplete) {
    return (
      <span className="markdown-inline-placeholder" role="status" aria-live="polite">
        <LoaderCircle size={15} className="spin" />
        <span>Chargement du schéma…</span>
      </span>
    );
  }

  // 2. Sécurité : si le LLM hallucine une URL inexistante, on masque proprement
  if (!activeSrc || failed) return null;

  const caption = (alt && alt.trim() && alt.trim() !== "Image" ? alt.trim() : matched?.title) || "";
  const pageUrl = isLocalDoc ? undefined : (matched?.url || primarySrc);
  const domain = isLocalDoc ? undefined : (matched?.image_source || safeHostname(pageUrl));

  const lightboxPayload: LightboxImageInfo = {
    src: activeSrc,
    fallbackSrc,
    title: caption || (isLocalDoc ? "Illustration de la règle" : "Illustration Web"),
    pageUrl,
    domain,
    resolution: matched?.resolution,
    docSlug: docMeta?.slug,
    docTitle: matchedVisualDoc?.title,
    docPage: docMeta?.isFullPage ? docMeta.page : undefined,
    docPageCount: matchedVisualDoc?.page_count,
  };

  return (
    <span className={`markdown-inline-figure ${isLocalDoc ? "is-visual-doc" : ""}`}>
      <span
        className="markdown-inline-img-wrap"
        role="button"
        tabIndex={0}
        title="Cliquer pour agrandir le schéma"
        onClick={() => onOpenLightbox(lightboxPayload)}
        onKeyDown={e => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onOpenLightbox(lightboxPayload);
          }
        }}
      >
        <img
          src={activeSrc}
          alt={caption || (isLocalDoc ? "Illustration de la règle" : "Illustration web")}
          loading="lazy"
          className="markdown-inline-img"
          onError={() => {
            if (!triedFallback && fallbackSrc) {
              setTriedFallback(true);
              setActiveSrc(fallbackSrc);
            } else {
              setFailed(true);
            }
          }}
        />
        <span className="markdown-inline-zoom-badge">
          <Eye size={12} />
          <span>Agrandir</span>
        </span>
      </span>
      {(caption || domain || (isLocalDoc && docMeta)) && (
        <span className="markdown-inline-caption">
          {caption && <span className="markdown-inline-caption-text">{caption}</span>}
          {isLocalDoc && docMeta && !docMeta.isFullPage && (
            <button
              type="button"
              className="vdoc-page-citation-pill"
              title={`Voir la page ${docMeta.page} complète d’origine`}
              onClick={e => {
                e.stopPropagation();
                onOpenLightbox({
                  src: `/api/docs/${docMeta.slug}/${docMeta.assetPrefix}page_${docMeta.page}.webp`,
                  title: `${matchedVisualDoc?.title || "Livret"} — Page ${docMeta.page}`,
                  docSlug: docMeta.assetPrefix ? undefined : docMeta.slug,
                  docTitle: matchedVisualDoc?.title,
                  docPage: docMeta.assetPrefix ? undefined : docMeta.page,
                  docPageCount: docMeta.assetPrefix ? undefined : matchedVisualDoc?.page_count,
                });
              }}
            >
              <BookOpen size={11} />
              <span>Page {docMeta.page}</span>
            </button>
          )}
          {pageUrl && domain && (
            <a
              href={pageUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="markdown-inline-source-pill"
              title={`Voir la page d’origine sur ${domain}`}
              onClick={e => e.stopPropagation()}
            >
              <Globe2 size={10} />
              <span>{domain}</span>
              <ExternalLink size={10} />
            </a>
          )}
        </span>
      )}
    </span>
  );
}

function SourceImageThumb({
  source,
  onOpenLightbox,
}: {
  source: Source;
  onOpenLightbox: (info: LightboxImageInfo) => void;
}) {
  const thumbSrc = source.thumbnail_src || source.img_src || "";
  const fullSrc = source.img_src || source.thumbnail_src || "";
  const [activeSrc, setActiveSrc] = useState(thumbSrc);
  const [triedFallback, setTriedFallback] = useState(false);
  const [failed, setFailed] = useState(false);

  if (!activeSrc || failed) return null;
  const domain = source.image_source || safeHostname(source.url);

  return (
    <button
      type="button"
      className="source-image-card"
      onClick={() =>
        onOpenLightbox({
          src: fullSrc,
          fallbackSrc: thumbSrc !== fullSrc ? thumbSrc : undefined,
          title: source.title || "Illustration Web",
          pageUrl: source.url,
          domain,
          resolution: source.resolution,
        })
      }
      title={`${source.title || "Image Web"}${domain ? ` (${domain})` : ""}`}
    >
      <span className="source-image-thumb-wrap">
        <img
          src={activeSrc}
          alt={source.title || "Image web"}
          loading="lazy"
          onError={() => {
            if (!triedFallback && fullSrc && fullSrc !== activeSrc) {
              setTriedFallback(true);
              setActiveSrc(fullSrc);
            } else {
              setFailed(true);
            }
          }}
        />
      </span>
      <span className="source-image-meta">
        <span className="source-image-title">{source.title || domain || "Image"}</span>
        {domain && <small className="source-image-domain">{domain}</small>}
      </span>
    </button>
  );
}

const MessageView = memo(function MessageView({
  message,
  streaming,
  visualDocs,
  onOpenCanvas,
  onOpenDeepSearchReport,
  onOpenLearnReport,
  onOpenFinanceModal,
  onTriggerToolAction,
  onYoutubeAction,
  actionDisabled,
  onRegenerateExercise,
  onSelectFollowUp,
  researchActivity,
  onOpenResearchActivity,
  ttsEnabled,
  isSpeaking,
  isSpeechPaused,
  isLoadingTts,
  onToggleSpeak,
  onStopSpeak,
  onCrystallize,
  artifactVersionByMsgAndId,
  conversationId,
  currentModel,
  onOpenedInPages,
}: {
  message: Message;
  streaming?: boolean;
  visualDocs?: VisualDocSummary[];
  onOpenCanvas?: (messageId: string, filePath?: string, forceUnnamed?: boolean) => void;
  onOpenDeepSearchReport?: (message: Message) => void;
  onOpenLearnReport?: (message: Message) => void;
  onOpenFinanceModal?: (queryOrSymbol?: string, directData?: FinancialDashboardData | null, tab?: FinanceMainTab | null) => void;
  onTriggerToolAction?: (action: ChatToolAction) => void;
  onYoutubeAction?: (attachment: Attachment, action: YoutubeTranscriptAction) => void;
  actionDisabled?: boolean;
  onRegenerateExercise?: (prompt: string) => void;
  onSelectFollowUp?: (question: string) => void;
  researchActivity?: ResearchRun;
  onOpenResearchActivity?: (messageId: string) => void;
  ttsEnabled?: boolean;
  isSpeaking?: boolean;
  isSpeechPaused?: boolean;
  isLoadingTts?: boolean;
  onToggleSpeak?: (message: Message) => void;
  onStopSpeak?: () => void;
  onCrystallize?: (message: Message) => void;
  artifactVersionByMsgAndId?: Record<string, number>;
  conversationId?: string | null;
  currentModel?: string;
  onOpenedInPages?: (page: WebPage) => void;
}) {
  const [copied, setCopied] = useState(false);
  const [zipDownloaded, setZipDownloaded] = useState(false);
  const [showAllSources, setShowAllSources] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<LightboxImageInfo | null>(null);
  const [lightboxZoomed, setLightboxZoomed] = useState(false);
  const exportRef = useRef<HTMLDivElement>(null);

  function openLightbox(info: LightboxImageInfo) {
    setLightboxZoomed(false);
    setLightboxImage(info);
  }

  useEffect(() => {
    if (!lightboxImage) return;
    function onKey(e: globalThis.KeyboardEvent) {
      if (e.key === "Escape") {
        setLightboxZoomed(false);
        setLightboxImage(null);
      } else if (lightboxImage?.docSlug && lightboxImage.docPage && lightboxImage.docPageCount) {
        if (e.key === "ArrowLeft" && lightboxImage.docPage > 1) {
          const prevPage = lightboxImage.docPage - 1;
          setLightboxZoomed(false);
          setLightboxImage({
            ...lightboxImage,
            docPage: prevPage,
            src: `/api/docs/${lightboxImage.docSlug}/page_${prevPage}.webp`,
            title: `${lightboxImage.docTitle || "Livret"} — Page ${prevPage}`,
          });
        } else if (e.key === "ArrowRight" && lightboxImage.docPage < lightboxImage.docPageCount) {
          const nextPage = lightboxImage.docPage + 1;
          setLightboxZoomed(false);
          setLightboxImage({
            ...lightboxImage,
            docPage: nextPage,
            src: `/api/docs/${lightboxImage.docSlug}/page_${nextPage}.webp`,
            title: `${lightboxImage.docTitle || "Livret"} — Page ${nextPage}`,
          });
        }
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lightboxImage]);

  useEffect(() => {
    if (!exportOpen) return;
    function handleClickOutside(event: MouseEvent) {
      if (exportRef.current && !exportRef.current.contains(event.target as Node)) {
        setExportOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [exportOpen]);
  const isUser = message.role === "user";
  const sources = useMemo(() => message.sources ?? [], [message.sources]);
  const studioActions = useMemo(
    () =>
      sources
        .filter((source): source is Source & { studio_action: ChatToolAction } => source.provider === "clair_studio" && Boolean(source.studio_action))
        .map(source => source.studio_action),
    [sources],
  );
  const imageSources = useMemo(
    () => sources.filter(source => source.media_type === "image" || source.provider === "searxng_images" || Boolean(source.img_src)),
    [sources],
  );
  const textSources = useMemo(
    () => sources.filter(source => source.provider !== "clair_studio" && source.media_type !== "image" && source.provider !== "searxng_images" && !source.img_src),
    [sources],
  );
  const autoSearchReason = sources.find(source => source.auto_search_reason)?.auto_search_reason;
  const searchNotices = [...new Set(sources.flatMap(source => source.provider === "duckduckgo_instant_answers" && source.search_notice ? [source.search_notice] : []))];
  const exploredQueries = Array.from(new Set(textSources.map(item => item.query?.trim()).filter((item): item is string => Boolean(item))));
  const hasFinance = sources.some(source => source.provider === "yahoo_finance" || source.provider === "eodhd" || source.provider === "finance_warehouse") ||
    message.attachments?.some(item => item.filename.startsWith("📈") || item.mime_type.includes("finance"));
  const financeSources = sources.filter(source => source.provider === "yahoo_finance" || source.provider === "eodhd" || source.provider === "finance_warehouse");
  const hasWarehouseFinance = financeSources.some(source => source.provider === "finance_warehouse");
  const financeProviders = [...new Set(financeSources.map(source =>
    source.provider === "finance_warehouse"
      ? "Entrepôt Finance local"
      : source.provider === "eodhd"
        ? "EOD Historical Data"
        : "Yahoo Finance"
  ))];
  const financeSymbols = [...new Set(financeSources.map(source => /\(([^()]+)\)\s*$/.exec(source.title ?? "")?.[1]).filter((item): item is string => Boolean(item)))];
  const isLearnResult = Boolean(message.learn_report_id);
  const isDeepSearchResult = !isLearnResult && (exploredQueries.length > 0 || textSources.length > 5);
  const hasInteractiveModules = !isUser && (isLearnResult || hasInteractiveLearnModules(message.content));
  const rawDisplayContent = hasInteractiveModules ? stripInteractiveModulesForBody(message.content) : message.content;
  const followUpData = useMemo(
    () => (!isUser && !streaming ? extractFollowUpQuestions(rawDisplayContent) : { cleanMarkdown: rawDisplayContent, questions: [] }),
    [isUser, streaming, rawDisplayContent],
  );
  const contentForParsing = followUpData.cleanMarkdown;
  const parsed = useMemo(() => extractThoughtAndContent(contentForParsing), [contentForParsing]);
  const effectiveThought = message.thought || parsed.thought;
  const mainContent = parsed.cleanContent;
  const streamingSafeContent = useMemo(
    () => prepareStreamingVisualMarkdown(mainContent, Boolean(streaming)),
    [mainContent, streaming],
  );
  const displayContent = useMemo(
    () => (!isUser && visualDocs?.length ? linkifyPageCitations(streamingSafeContent, visualDocs) : streamingSafeContent),
    [isUser, visualDocs, streamingSafeContent],
  );
  const parsedArtifacts = useMemo(
    () =>
      isUser
        ? { artifacts: [], strippedMarkdown: displayContent }
        : parseMessageArtifacts(displayContent, Boolean(streaming)),
    [isUser, displayContent, streaming],
  );
  const proseContent = parsedArtifacts.strippedMarkdown;
  const followUpQuestions = followUpData.questions;
  const visibleSources = showAllSources ? textSources : textSources.slice(0, 8);
  const explicitCanvasFiles = useMemo(
    () => (isUser ? [] : extractCanvasFiles(displayContent, { isStreaming: streaming, includeUnnamed: false })),
    [isUser, displayContent, streaming],
  );
  const fallbackCanvasFiles = useMemo(
    () => (isUser || explicitCanvasFiles.length > 0 ? [] : extractCanvasFiles(displayContent, { isStreaming: streaming, includeUnnamed: true })),
    [isUser, explicitCanvasFiles.length, displayContent, streaming],
  );
  const canvasFiles = explicitCanvasFiles.length > 0 ? explicitCanvasFiles : fallbackCanvasFiles;
  const isExplicitCanvas = explicitCanvasFiles.length > 0;
  async function copy() {
    try {
      await navigator.clipboard.writeText(displayContent);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { setCopied(false); }
  }

  function downloadMessageZip() {
    if (!canvasFiles.length) return;
    const blob = createZipBlob(canvasFiles.map(file => ({ path: file.path, content: file.content })));
    triggerBlobDownload(blob, "projet-canvas.zip");
    setZipDownloaded(true);
    setTimeout(() => setZipDownloaded(false), 2000);
  }

  function renderNodeWithMentions(node: ReactNode): ReactNode {
    if (typeof node === "string") {
      const parts = node.split(/(@[a-zA-Z0-9_\u00C0-\u017F-]+)/g);
      if (parts.length <= 1) return node;
      return parts.map((part, index) => {
        if (part.startsWith("@") && part.length > 1) {
          return <span key={index} className="mention-pill">{part}</span>;
        }
        return part;
      });
    }
    if (Array.isArray(node)) {
      return node.map((child, i) => <span key={i}>{renderNodeWithMentions(child)}</span>);
    }
    return node;
  }

  return <article className={`message ${isUser ? "from-user" : "from-assistant"}`} aria-label={isUser ? "Votre message" : "Réponse de l’assistant"}>
    {!isUser && <div className="message-author"><BrandMark small /><span>monClair</span>{isDeepSearchResult && !streaming && <span className="deepsearch-badge"><Compass size={11} />DeepSearch</span>}{isExplicitCanvas && <span className="codecanvas-badge"><Code2 size={11} />Canvas Code</span>}{hasFinance && <span className="finance-badge" title="Cours et données financières téléchargés en direct"><TrendingUp size={11} />Finances & Bourse</span>}{streaming && <span className="streaming-label">en train d’écrire</span>}</div>}
    {!isUser && (researchActivity || message.deep_search_report_id) && <button type="button" className="tool-button" onClick={() => onOpenResearchActivity?.(message.id)}><Compass size={14} />{researchActivity?.state === "running" ? "Voir l’activité en direct" : "Voir l’activité DeepSearch"}</button>}
    {!isUser && financeSources.length > 0 && <div className="finance-live-banner" role="note" aria-label="Données financières consultées">
      <span className="finance-live-icon"><TrendingUp size={18} /></span>
      <div className="finance-live-text">
        <strong>{hasWarehouseFinance ? "Entrepôt Finance · Screener & Dossiers" : "Données boursières en direct"}</strong>
        <small>{financeSymbols.length ? `${financeSymbols.join(" · ")} — ` : ""}{hasWarehouseFinance ? "données consultées dans " : "téléchargées via l’API "}{financeProviders.join(" + ")}</small>
      </div>
      <div className="finance-live-providers">
        {financeProviders.map(name => <span key={name} className={`finance-live-pill ${name.startsWith("EOD") || name.startsWith("Entrepôt") ? "is-eod" : "is-yahoo"}`}>{name}</span>)}
        {onOpenFinanceModal && hasWarehouseFinance && (
          <button
            type="button"
            className="finance-live-modal-trigger"
            onClick={() => onOpenFinanceModal("", null, "screener")}
            title="Ouvrir le Screener Boursier multi-critères"
          >
            <SlidersHorizontal size={13} />
            <span>Screener</span>
          </button>
        )}
        {onOpenFinanceModal && (financeSymbols.length > 0 || !hasWarehouseFinance) && (
          <button
            type="button"
            className="finance-live-modal-trigger"
            onClick={() => onOpenFinanceModal(financeSymbols[0] || "")}
            title="Ouvrir la modale interactive avec courbe de cours et tableaux financiers"
          >
            <LineChart size={13} />
            <span>{financeSymbols[0] ? `Fiche ${financeSymbols[0]}` : "Courbe & Tableaux"}</span>
          </button>
        )}
      </div>
    </div>}
    {!isUser && effectiveThought ? (
      <SpatialThoughtPanel thought={effectiveThought} isStreaming={streaming && !displayContent.trim()} />
    ) : null}
    {proseContent ? <div className={`markdown ${streaming ? "is-streaming" : ""}`}><ReactMarkdown urlTransform={safeChatUrlTransform} remarkPlugins={markdownRemarkPlugins} rehypePlugins={markdownRehypePlugins} components={{
      p: ({ children }) => <p>{isUser ? renderNodeWithMentions(children) : children}</p>,
      a: ({ children, href }) => {
        const citation = parsePageCitationHref(href);
        if (citation) {
          const matchedDoc = visualDocs?.find(d => d.slug === citation.slug);
          return (
            <button
              type="button"
              className="vdoc-page-citation-pill"
              title={`Voir la page ${citation.page} originale${matchedDoc ? ` (${matchedDoc.title})` : ""}`}
              onClick={() =>
                openLightbox({
                  src: `/api/docs/${citation.slug}/page_${citation.page}.webp`,
                  title: `${matchedDoc?.title || "Livret"} — Page ${citation.page}`,
                  docSlug: citation.slug,
                  docTitle: matchedDoc?.title,
                  docPage: citation.page,
                  docPageCount: matchedDoc?.page_count,
                })
              }
            >
              <BookOpen size={11} />
              <span>{children}</span>
            </button>
          );
        }
        const assetCitation = parseAssetCitationHref(href);
        if (assetCitation) {
          const matchedDoc = visualDocs?.find(d => d.slug === assetCitation.slug);
          return (
            <button
              type="button"
              className="vdoc-page-citation-pill"
              title={`Afficher le schéma extrait${matchedDoc ? ` (${matchedDoc.title})` : ""}`}
              onClick={() =>
                openLightbox({
                  src: `/api/docs/${assetCitation.slug}/${assetCitation.filename}`,
                  title: `${matchedDoc?.title || "Document"} — ${assetCitation.page ? `Page ${assetCitation.page}` : "Illustration"}`,
                })
              }
            >
              <Eye size={11} />
              <span>{children}</span>
            </button>
          );
        }
        if (href?.startsWith("clair-finance://ticker/")) {
          let rawTicker = "";
          try {
            rawTicker = decodeURIComponent(href.slice("clair-finance://ticker/".length)).trim();
          } catch {
            rawTicker = href.slice("clair-finance://ticker/".length).trim();
          }
          if (/^[A-Za-z0-9._^-]{1,32}$/.test(rawTicker)) {
            return (
              <button
                type="button"
                className="finance-ticker-pill"
                title={`Ouvrir la fiche complète de ${rawTicker}`}
                onClick={() => onOpenFinanceModal?.(rawTicker)}
              >
                <TrendingUp size={11} />
                <span>{children}</span>
              </button>
            );
          }
        }
        if (href === "clair-finance://screener") {
          return (
            <button
              type="button"
              className="finance-ticker-pill is-screener"
              title="Ouvrir le Screener Boursier"
              onClick={() => onOpenFinanceModal?.("", null, "screener")}
            >
              <SlidersHorizontal size={11} />
              <span>{children}</span>
            </button>
          );
        }
        const studioLinkAction = parseClairStudioHref(href);
        if (studioLinkAction && onTriggerToolAction) {
          return (
            <ChatStudioInlinePill action={studioLinkAction} onTriggerAction={onTriggerToolAction}>
              {children}
            </ChatStudioInlinePill>
          );
        }
        const safeHref = safeExternalHref(href);
        if (!safeHref) {
          return <span>{children}</span>;
        }
        return <a href={safeHref} target="_blank" rel="noopener noreferrer">{children}</a>;
      },
      img: ({ src, alt }) => (
        <MarkdownInlineImage
          src={typeof src === "string" ? src : undefined}
          alt={alt}
          imageSources={imageSources}
          visualDocs={visualDocs}
          onOpenLightbox={openLightbox}
        />
      ),
      pre: ({ children }) => {
        const child = Array.isArray(children) ? children[0] : children;
        const props = (isValidElement(child) ? child.props : {}) as { className?: string; children?: ReactNode };
        const kind = !isUser ? interactiveKindFromClass(props.className) : null;
        if (kind) return <ChatInteractiveBlock kind={kind} source={String(props.children ?? "")} streaming={!!streaming} onRegenerate={onRegenerateExercise} />;
        const diagram = !isUser ? extractDiagramFromPreChildren(children) : null;
        if (diagram) return <ChatDiagramBlock kind={diagram.kind} source={diagram.source} streaming={!!streaming} onSendPrompt={actionDisabled ? undefined : onRegenerateExercise} />;
        return <div className="code-block"><div className="code-label"><span>Code</span>{onOpenCanvas && canvasFiles.length > 0 && <button type="button" className="code-open-canvas" onClick={() => onOpenCanvas(message.id, canvasFiles[0]?.path, !isExplicitCanvas)}><Code2 size={11} />Ouvrir dans le Canvas</button>}</div><pre>{children}</pre></div>;
      },
      table: ({ children }) => <div className="table-scroll"><table>{children}</table></div>,
    }}>{normalizeMathMarkdown(proseContent)}</ReactMarkdown></div> : streaming && !effectiveThought && parsedArtifacts.artifacts.length === 0 ? <SpatialThinkingLive /> : null}
    {!isUser && parsedArtifacts.artifacts.map((art) => (
      <ArtifactInlineCard
        key={`${message.id}-${art.id}`}
        artifact={art}
        versionNumber={artifactVersionByMsgAndId?.[`${message.id}:${art.id}`] ?? 1}
        conversationId={conversationId}
        currentModel={currentModel}
        onOpen={() => onOpenCanvas?.(message.id, art.filePath, false)}
        onOpenedInPages={onOpenedInPages}
      />
    ))}
    {hasInteractiveModules && (
      <div className="chat-learn-interactive-banner" role="region" aria-label="Auto-évaluation et révision active">
        <div className="chat-learn-banner-icon">
          <GraduationCap size={20} />
        </div>
        <div className="chat-learn-banner-body">
          <strong>20 Flashcards 3D & Quizz (20 QCM) interactifs prêts</strong>
          <p>
            Les cartes de mémorisation active et les questions d&apos;auto-évaluation sont intégrées au cours interactif pour vous entraîner sans dévoiler les réponses dans le tchat.
          </p>
        </div>
        {onOpenLearnReport && (
          <button
            type="button"
            className="chat-learn-banner-btn"
            onClick={() => onOpenLearnReport(message)}
            title="Consulter le cours avec les Flashcards 3D et le Quizz interactif"
          >
            <Sparkles size={14} />
            <span>Tester mes connaissances</span>
          </button>
        )}
      </div>
    )}
    {!isUser && parsedArtifacts.artifacts.length === 0 && canvasFiles.length > 0 && <div className="message-canvas-card" role="region" aria-label="Projet Canvas généré">
      <div className="message-canvas-card-header">
        <div className="message-canvas-card-title">
          <span className="message-canvas-icon"><Code2 size={16} /></span>
          <div>
            <strong>{isExplicitCanvas ? "Projet Canvas multi-fichiers" : "Code prêt pour le Canvas"}</strong>
            <small>{canvasFiles.length} fichier{canvasFiles.length > 1 ? "s" : ""}{streaming ? " · Génération en direct…" : " · Éditable & exportable en .zip"}</small>
          </div>
        </div>
        <div className="message-canvas-card-actions">
          {onOpenCanvas && <button type="button" className="canvas-card-open-btn" onClick={() => onOpenCanvas(message.id, canvasFiles[0]?.path, !isExplicitCanvas)}><Code2 size={13} /><span>Ouvrir le Canvas</span></button>}
          <button type="button" className="canvas-card-zip-btn" onClick={downloadMessageZip}><FolderArchive size={13} /><span>{zipDownloaded ? "ZIP téléchargé" : "Télécharger .zip"}</span></button>
        </div>
      </div>
      <div className="message-canvas-files">
        {canvasFiles.map(file => <button key={file.path} type="button" className="message-canvas-file-pill" onClick={() => onOpenCanvas?.(message.id, file.path, !isExplicitCanvas)} title={`Ouvrir ${file.path} dans le Canvas`}><FileCode2 size={12} /><span>{file.path}</span>{file.streaming && <LoaderCircle size={11} className="spin" />}</button>)}
      </div>
    </div>}
    {!isUser && studioActions.length > 0 && onTriggerToolAction && (
      <ChatToolActionCards actions={studioActions} onTriggerAction={onTriggerToolAction} />
    )}
    {!!message.attachments?.length && <div className="message-attachments">{message.attachments.map(item => <AttachmentView key={item.id} attachment={item} onOpenFinanceModal={onOpenFinanceModal} onYoutubeAction={onYoutubeAction} actionDisabled={actionDisabled} />)}</div>}
    {!!textSources.length || !!imageSources.length ? <div className={`sources ${isLearnResult ? "sources-learn" : isDeepSearchResult ? "sources-deepsearch" : ""}`}>
      <div className="sources-header">
        <p>
          {isLearnResult ? (
            <><GraduationCap size={13} /> Cours structuré · {textSources.length || sources.length} supports didactiques{imageSources.length > 0 ? ` · ${imageSources.length} images web` : ""}</>
          ) : isDeepSearchResult ? (
            <><Compass size={13} /> Rapport DeepSearch · {textSources.length || sources.length} sources collectées{imageSources.length > 0 ? ` · ${imageSources.length} images web` : ""}</>
          ) : autoSearchReason ? (
            <><Globe2 size={13} /><span className="auto-badge">Auto</span> Recherche activée automatiquement ({textSources.length || sources.length}{imageSources.length > 0 ? ` + ${imageSources.length} images` : ""}) · <span className="auto-reason">{autoSearchReason}</span></>
          ) : (
            <><Globe2 size={13} /> Résultats de recherche & données ({textSources.length || sources.length}{imageSources.length > 0 ? ` · ${imageSources.length} images web` : ""})</>
          )}
        </p>
        <div className="sources-header-actions">
          {isLearnResult && (
            <div className="sources-report-buttons-group">
              <button
                type="button"
                className="sources-report-btn learn-sources-report-btn"
                onClick={() => onOpenLearnReport?.(message)}
                title="Consulter le cours complet dans le lecteur interactif ou en beau site HTML"
              >
                <GraduationCap size={12} />
                <span>Beau site HTML</span>
              </button>
              <a
                href={message.learn_report_id ? `/api/learn/reports/${message.learn_report_id}/html?pdf=1` : `/api/messages/${message.id}/html?pdf=1`}
                target="_blank"
                rel="noopener noreferrer"
                className="sources-report-btn sources-pdf-btn"
                title="Exporter ce cours au format Beau polycopié PDF (A4)"
              >
                <FileText size={12} />
                <span>Beau PDF</span>
              </a>
              <a
                href={message.learn_report_id ? `/api/learn/reports/${message.learn_report_id}/slides` : `/api/messages/${message.id}/slides?scope=turn`}
                target="_blank"
                rel="noopener noreferrer"
                className="sources-report-btn sources-slides-btn"
                title="Consulter ou présenter ce cours en diaporama type PowerPoint (16:9)"
                onClick={(e) => {
                  const base = message.learn_report_id ? `/api/learn/reports/${message.learn_report_id}/slides` : `/api/messages/${message.id}/slides?scope=turn`;
                  e.currentTarget.href = `${base}${base.includes('?') ? '&' : '?'}t=${Date.now()}`;
                }}
              >
                <Presentation size={12} />
                <span>Présentation PPT</span>
              </a>
              <a
                href={message.learn_report_id ? `/api/learn/reports/${message.learn_report_id}/html?download=1` : `/api/messages/${message.id}/html?download=1`}
                download
                className="sources-report-btn sources-download-btn"
                title="Télécharger directement le fichier HTML du cours"
              >
                <Download size={12} />
                <span>Télécharger HTML</span>
              </a>
            </div>
          )}
          {isDeepSearchResult && (
            <div className="sources-report-buttons-group">
              <button
                type="button"
                className="sources-report-btn"
                onClick={() => onOpenDeepSearchReport?.(message)}
                title="Consulter le grand rapport d'analyse dans le lecteur blog ou en beau site HTML"
              >
                <Globe2 size={12} />
                <span>Beau site HTML</span>
              </button>
              <a
                href={message.deep_search_report_id ? `/api/deep-search/reports/${message.deep_search_report_id}/html?pdf=1` : `/api/messages/${message.id}/html?pdf=1`}
                target="_blank"
                rel="noopener noreferrer"
                className="sources-report-btn sources-pdf-btn"
                title="Exporter ce grand rapport d'analyse au format Beau PDF (A4)"
              >
                <FileText size={12} />
                <span>Beau PDF</span>
              </a>
              <a
                href={message.deep_search_report_id ? `/api/deep-search/reports/${message.deep_search_report_id}/slides` : `/api/messages/${message.id}/slides?scope=turn`}
                target="_blank"
                rel="noopener noreferrer"
                className="sources-report-btn sources-slides-btn"
                title="Consulter ou présenter ce grand rapport en diaporama type PowerPoint (16:9)"
                onClick={(e) => {
                  const base = message.deep_search_report_id ? `/api/deep-search/reports/${message.deep_search_report_id}/slides` : `/api/messages/${message.id}/slides?scope=turn`;
                  e.currentTarget.href = `${base}${base.includes('?') ? '&' : '?'}t=${Date.now()}`;
                }}
              >
                <Presentation size={12} />
                <span>Présentation PPT</span>
              </a>
              <a
                href={message.deep_search_report_id ? `/api/deep-search/reports/${message.deep_search_report_id}/html?download=1` : `/api/messages/${message.id}/html?download=1`}
                download
                className="sources-report-btn sources-download-btn"
                title="Télécharger directement le fichier HTML du rapport"
              >
                <Download size={12} />
                <span>Télécharger HTML</span>
              </a>
            </div>
          )}
          {textSources.length > 8 && <button type="button" className="sources-toggle" onClick={() => setShowAllSources(old => !old)}>{showAllSources ? "Réduire" : `Voir les ${textSources.length} sources`}</button>}
        </div>
      </div>
      {imageSources.length > 0 && (
        <div className="sources-images-section" aria-label="Images web SearXNG associées">
          <div className="sources-images-label">
            <ImagePlus size={12} />
            <span>Images web trouvées via SearXNG ({imageSources.length})</span>
          </div>
          <div className="sources-images-strip">
            {imageSources.map((imgSource, idx) => (
              <SourceImageThumb
                key={`${imgSource.img_src || imgSource.url}-${idx}`}
                source={imgSource}
                onOpenLightbox={setLightboxImage}
              />
            ))}
          </div>
        </div>
      )}
      {exploredQueries.length > 0 && <div className="sources-queries" aria-label="Pistes explorées sur SearXNG">{exploredQueries.map(q => <span key={q} className="source-query-pill"><Search size={10} />{q}</span>)}</div>}
      {visibleSources.length > 0 && <div className="sources-links">{visibleSources.map((source, index) => <a key={`${source.url}-${index}`} href={source.url} target="_blank" rel="noreferrer" title={source.query ? `[Piste : ${source.query}]\n${source.snippet ?? ""}` : source.snippet}><span>{index + 1}</span><span>{source.title || safeHostname(source.url) || "Source"}</span>{source.provider === "yahoo_finance" ? <small className="source-provider source-provider-finance">Yahoo Finance</small> : source.provider === "eodhd" ? <small className="source-provider source-provider-finance">EOD Historical Data</small> : source.provider === "duckduckgo_instant_answers" ? <small className="source-provider">DuckDuckGo</small> : null}<ExternalLink size={12} /></a>)}</div>}
      {searchNotices.map(notice => <p className="source-notice" key={notice}><CircleAlert size={12} />{notice}</p>)}
      {sources.some(source => source.provider === "yahoo_finance") && <p className="source-attribution source-attribution-finance"><TrendingUp size={12} />Cours de bourse et états financiers téléchargés en direct sur <a href="https://finance.yahoo.com" target="_blank" rel="noreferrer">Yahoo Finance<ExternalLink size={10} /></a>.</p>}
      {sources.some(source => source.provider === "eodhd") && <p className="source-attribution source-attribution-finance"><TrendingUp size={12} />Cotations et historique téléchargés en direct via <a href="https://eodhd.com" target="_blank" rel="noreferrer">EOD Historical Data<ExternalLink size={10} /></a>.</p>}
      {sources.some(source => source.provider === "duckduckgo_instant_answers") && <p className="source-attribution">Réponses instantanées fournies par <a href="https://duckduckgo.com" target="_blank" rel="noreferrer">DuckDuckGo<ExternalLink size={10} /></a>.</p>}
    </div> : null}
    {lightboxImage && (
      <div
        className="web-image-lightbox-backdrop"
        role="dialog"
        aria-modal="true"
        aria-label={lightboxImage.title}
        onClick={() => setLightboxImage(null)}
      >
        <div className="web-image-lightbox-card" onClick={e => e.stopPropagation()}>
          <div className="web-image-lightbox-header">
            <div className="web-image-lightbox-title-wrap">
              <strong>{lightboxImage.title}</strong>
              <div className="web-image-lightbox-badges">
                {lightboxImage.domain && <span className="web-image-lightbox-domain">{lightboxImage.domain}</span>}
                {lightboxImage.resolution && <span className="web-image-lightbox-res">{lightboxImage.resolution}</span>}
              </div>
            </div>
            <div className="web-image-lightbox-actions">
              {lightboxImage.docSlug && lightboxImage.docPage && lightboxImage.docPageCount && lightboxImage.docPageCount > 1 && (
                <div className="vdoc-lightbox-pager">
                  <button
                    type="button"
                    className="web-image-lightbox-source-btn"
                    disabled={lightboxImage.docPage <= 1}
                    onClick={() => {
                      const prevPage = lightboxImage.docPage! - 1;
                      setLightboxImage({
                        ...lightboxImage,
                        docPage: prevPage,
                        src: `/api/docs/${lightboxImage.docSlug}/page_${prevPage}.webp`,
                        title: `${lightboxImage.docTitle || "Livret"} — Page ${prevPage}`,
                      });
                    }}
                    title="Page précédente (←)"
                  >
                    <ChevronLeft size={13} />
                    <span>p. {lightboxImage.docPage - 1}</span>
                  </button>
                  <span className="web-image-lightbox-domain">
                    {lightboxImage.docPage} / {lightboxImage.docPageCount}
                  </span>
                  <button
                    type="button"
                    className="web-image-lightbox-source-btn"
                    disabled={lightboxImage.docPage >= lightboxImage.docPageCount}
                    onClick={() => {
                      const nextPage = lightboxImage.docPage! + 1;
                      setLightboxImage({
                        ...lightboxImage,
                        docPage: nextPage,
                        src: `/api/docs/${lightboxImage.docSlug}/page_${nextPage}.webp`,
                        title: `${lightboxImage.docTitle || "Livret"} — Page ${nextPage}`,
                      });
                    }}
                    title="Page suivante (→)"
                  >
                    <span>p. {lightboxImage.docPage + 1}</span>
                    <ChevronRight size={13} />
                  </button>
                </div>
              )}
              <button
                type="button"
                className="web-image-lightbox-source-btn"
                onClick={() => setLightboxZoomed(z => !z)}
                title={lightboxZoomed ? "Réduire à la taille de l'écran" : "Zoomer 2× pour lire les petits détails"}
              >
                <Search size={13} />
                <span>{lightboxZoomed ? "Zoom 1×" : "Zoom 2×"}</span>
              </button>
              {lightboxImage.pageUrl && /^https?:\/\//i.test(lightboxImage.pageUrl) && (
                <a
                  href={lightboxImage.pageUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="web-image-lightbox-source-btn"
                >
                  <Globe2 size={13} />
                  <span>Voir la page source</span>
                  <ExternalLink size={12} />
                </a>
              )}
              <button
                type="button"
                className="web-image-lightbox-close"
                onClick={() => setLightboxImage(null)}
                aria-label="Fermer l’aperçu"
              >
                <X size={18} />
              </button>
            </div>
          </div>
          <div className={`web-image-lightbox-body ${lightboxZoomed ? "is-zoomed" : ""}`}>
            <img
              src={lightboxImage.src}
              alt={lightboxImage.title}
              onClick={() => setLightboxZoomed(z => !z)}
              style={{ cursor: lightboxZoomed ? "zoom-out" : "zoom-in" }}
              onError={e => {
                const target = e.currentTarget;
                if (lightboxImage.fallbackSrc && target.src !== lightboxImage.fallbackSrc) {
                  target.src = lightboxImage.fallbackSrc;
                }
              }}
            />
          </div>
        </div>
      </div>
    )}
    {!isUser && !streaming && followUpQuestions.length > 0 && (
      <div className="followup-questions-box" role="region" aria-label="Relances suggérées pour continuer">
        <div className="followup-questions-header">
          <Sparkles size={13} className="followup-questions-icon" />
          <span>Continuer la discussion</span>
        </div>
        <div className="followup-questions-list">
          {followUpQuestions.map((q, idx) => (
            <button
              key={`${q}-${idx}`}
              type="button"
              className="followup-question-chip"
              onClick={() => onSelectFollowUp?.(q)}
              title={`Envoyer cette relance : ${q}`}
            >
              <span>{q}</span>
              <ChevronRight size={13} className="followup-chip-arrow" />
            </button>
          ))}
        </div>
      </div>
    )}
    {!isUser && message.content && !streaming && (
      <div className="message-actions">
        <button type="button" onClick={copy} aria-label={copied ? "Réponse copiée" : "Copier la réponse"}>
          {copied ? <Check size={14} /> : <Copy size={14} />}
          {copied ? "Copié" : "Copier"}
        </button>
        {ttsEnabled && onToggleSpeak && (
          <>
            <span className="message-action-separator" />
            <button
              type="button"
              className={`message-speak-btn ${isSpeaking ? "is-speaking" : ""}`}
              onClick={() => onToggleSpeak(message)}
              disabled={Boolean(isLoadingTts)}
              aria-label={
                isSpeaking
                  ? (isSpeechPaused ? "Reprendre la lecture vocale" : "Mettre en pause la lecture vocale")
                  : "Écouter cette réponse à voix haute"
              }
              title={
                isSpeaking
                  ? (isSpeechPaused ? "Reprendre la lecture" : "Mettre en pause")
                  : "Lire la réponse à voix haute (voix Google, filtrée)"
              }
            >
              {isLoadingTts ? (
                <LoaderCircle size={14} className="spin" />
              ) : isSpeaking ? (
                isSpeechPaused ? <Play size={13} fill="currentColor" /> : <Pause size={13} fill="currentColor" />
              ) : (
                <Volume2 size={14} />
              )}
              {isLoadingTts ? "Synthèse…" : isSpeaking ? (isSpeechPaused ? "Reprendre" : "Pause") : "Écouter"}
            </button>
            {isSpeaking && onStopSpeak && (
              <button
                type="button"
                className="message-speak-btn"
                onClick={onStopSpeak}
                aria-label="Arrêter la lecture vocale"
                title="Arrêter la lecture"
              >
                <Square size={11} fill="currentColor" />
                Arrêter
              </button>
            )}
          </>
        )}
        <span className="message-action-separator" />
        {onCrystallize && (
          <>
            <button
              type="button"
              onClick={() => onCrystallize(message)}
              aria-label="Cristalliser cette réponse en note dans le Deuxième Cerveau"
              title="Enregistrer cette réponse comme note dans le Deuxième Cerveau (avec provenance)"
            >
              <Brain size={13} />
              <span>Cristalliser</span>
            </button>
            <span className="message-action-separator" />
          </>
        )}
        {parsedArtifacts.artifacts.length === 0 && onRegenerateExercise && (
          <>
            <button
              type="button"
              disabled={actionDisabled}
              onClick={() =>
                onRegenerateExercise(
                  "Transforme ta réponse précédente en un Artifact interactif autonome (<clair-artifact id=\"artifact-interactif\" type=\"html\" title=\"...\">) visuel, complet et manipulable.",
                )
              }
              title="Transformer cette réponse en Artifact interactif dans le panneau latéral"
            >
              <Sparkles size={13} />
              <span>En Artifact</span>
            </button>
            <span className="message-action-separator" />
          </>
        )}
        <div className="message-export-wrapper" ref={exportRef}>
          <button
            type="button"
            className={`message-export-btn ${exportOpen ? "is-open" : ""}`}
            onClick={() => setExportOpen(prev => !prev)}
            aria-expanded={exportOpen}
            aria-label="Sortie du document : PDF ou HTML (Question & Réponse ou Synthèse des messages)"
            title="Sortie et export en HTML ou PDF"
          >
            <Share2 size={13} />
            <span>Sortie</span>
            <ChevronDown size={11} className={`export-chevron-icon ${exportOpen ? "is-rotated" : ""}`} />
          </button>

          {exportOpen && (
            <div className="message-export-popover" role="menu">
              <div className="message-export-popover-header">
                <span className="export-popover-title">
                  <Share2 size={13} />
                  <span>Sortie de document</span>
                </span>
                <span className="export-popover-tag">HTML · PDF · PPT</span>
              </div>

              {/* Option 1 : Question & Réponse */}
              <div className="message-export-item">
                <div className="export-item-desc">
                  <div className="export-item-title-row">
                    <span className="export-scope-tag scope-turn">Ce tour</span>
                    <strong>Question & Réponse</strong>
                  </div>
                  <p>Exporte la question posée et cette réponse détaillée.</p>
                </div>
                <div className="export-item-actions">
                  <a
                    href={`/api/messages/${message.id}/html?scope=turn`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="export-link-btn btn-html"
                    title="Consulter au format Beau site HTML interactif"
                    onClick={() => setExportOpen(false)}
                  >
                    <Globe2 size={12} />
                    <span>Site HTML</span>
                  </a>
                  <a
                    href={`/api/messages/${message.id}/html?scope=turn&pdf=1`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="export-link-btn btn-pdf"
                    title="Générer et imprimer le Beau document PDF d'édition (A4)"
                    onClick={() => setExportOpen(false)}
                  >
                    <FileText size={12} />
                    <span>Beau PDF</span>
                  </a>
                  <a
                    href={`/api/messages/${message.id}/slides?scope=turn`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="export-link-btn btn-slides"
                    title="Présentation type PowerPoint (diaporama interactif 16:9 et export PDF)"
                    onClick={(e) => {
                      e.currentTarget.href = `/api/messages/${message.id}/slides?scope=turn&t=${Date.now()}`;
                      setExportOpen(false);
                    }}
                  >
                    <Presentation size={12} />
                    <span>Présentation PPT</span>
                  </a>
                  <a
                    href={`/api/messages/${message.id}/html?scope=turn&download=1`}
                    download
                    className="export-link-btn btn-download-html"
                    title="Télécharger directement le fichier HTML de ce tour"
                    onClick={() => setExportOpen(false)}
                  >
                    <Download size={12} />
                    <span>Télécharger .html</span>
                  </a>
                </div>
              </div>

              <div className="export-popover-divider" />

              {/* Option 2 : Synthèse des messages */}
              <div className="message-export-item">
                <div className="export-item-desc">
                  <div className="export-item-title-row">
                    <span className="export-scope-tag scope-all">Discussion</span>
                    <strong>Synthèse des messages</strong>
                  </div>
                  <p>Exporte l’historique structuré et la synthèse de tous les échanges.</p>
                </div>
                <div className="export-item-actions">
                  <a
                    href={`/api/messages/${message.id}/html?scope=conversation`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="export-link-btn btn-html"
                    title="Consulter la synthèse complète en site HTML"
                    onClick={() => setExportOpen(false)}
                  >
                    <Globe2 size={12} />
                    <span>Site HTML</span>
                  </a>
                  <a
                    href={`/api/messages/${message.id}/html?scope=conversation&pdf=1`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="export-link-btn btn-pdf"
                    title="Générer et imprimer la synthèse au format PDF (A4)"
                    onClick={() => setExportOpen(false)}
                  >
                    <FileText size={12} />
                    <span>Beau PDF</span>
                  </a>
                  <a
                    href={`/api/messages/${message.id}/slides?scope=conversation`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="export-link-btn btn-slides"
                    title="Présentation type PowerPoint de l'ensemble de la discussion (diaporama 16:9)"
                    onClick={(e) => {
                      e.currentTarget.href = `/api/messages/${message.id}/slides?scope=conversation&t=${Date.now()}`;
                      setExportOpen(false);
                    }}
                  >
                    <Presentation size={12} />
                    <span>Présentation PPT</span>
                  </a>
                  <a
                    href={`/api/messages/${message.id}/html?scope=conversation&download=1`}
                    download
                    className="export-link-btn btn-download-html"
                    title="Télécharger directement la synthèse au format HTML"
                    onClick={() => setExportOpen(false)}
                  >
                    <Download size={12} />
                    <span>Télécharger .html</span>
                  </a>
                </div>
              </div>
            </div>
          )}
        </div>
        <span className="message-timestamp">
          {new Date(message.created_at).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}
        </span>
      </div>
    )}
  </article>;
});

export function ChatApp() {
  const { isFavorite } = useModelFavorites("llm");
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState("");
  const invitationToken = useSyncExternalStore(subscribeToLocation, getInvitationToken, () => "");
  const [adminOpen, setAdminOpen] = useState(false);
  const [config, setConfig] = useState<Config | null>(null);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [memories, setMemories] = useState<Memory[]>([]);
  const [skills, setSkills] = useState<Skill[]>([]);
  const [streamingConversationIds, setStreamingConversationIds] = useState<string[]>([]);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [slashQuery, setSlashQuery] = useState<string | null>(null);
  const [slashIndex, setSlashIndex] = useState(0);
  const [model, setModel] = useState("");
  const [modelModalOpen, setModelModalOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [webSearchMode, setWebSearchMode] = useState<"auto" | "always" | "off">("auto");
  const [deepSearch, setDeepSearch] = useState(false);
  const [deepSearchModalOpen, setDeepSearchModalOpen] = useState(false);
  const [deepSearchModalQuestion, setDeepSearchModalQuestion] = useState("");
  const [deepSearchModalTab, setDeepSearchModalTab] = useState<"plan" | "reports">("plan");
  const [deepSearchModalReportId, setDeepSearchModalReportId] = useState<string | null>(null);
  const [learnMode, setLearnMode] = useState(false);
  const [learnModeStageModels] = useState<StageModelsConfig>(() => {
    try {
      const stored = localStorage.getItem("clair_stage_models_learn_mode");
      if (stored) return JSON.parse(stored);
    } catch {}
    return {
      plan_model: "google/gemini-helium",
      search_model: "google/gemini-3.8-flash",
      expert_model: "google/gemini-3.8-flash",
      synthesis_model: "google/gemini-3.8-flash",
      audit_model: "google/gemini-helium",
    };
  });
  const [learnModalOpen, setLearnModalOpen] = useState(false);
  const [learnModalQuestion, setLearnModalQuestion] = useState("");
  const [codeMode, setCodeMode] = useState(false);
  const [financeMode, setFinanceMode] = useState(false);
  const [followupQuestionsEnabled, setFollowupQuestionsEnabled] = useState(false);
  const [financeModalOpen, setFinanceModalOpen] = useState(false);
  const [financeModalQuery, setFinanceModalQuery] = useState<string | null>(null);
  const [financeModalData, setFinanceModalData] = useState<FinancialDashboardData | null>(null);
  const [financeModalTab, setFinanceModalTab] = useState<FinanceMainTab | null>(null);

  function openFinanceModal(
    queryOrSymbol?: string,
    directData?: FinancialDashboardData | null,
    tab?: FinanceMainTab | null,
  ) {
    setFinanceModalQuery(queryOrSymbol || null);
    setFinanceModalData(directData || null);
    setFinanceModalTab(tab ?? null);
    setFinanceModalOpen(true);
  }
  const [canvasOpen, setCanvasOpen] = useState(false);
  const [canvasSessionKey, setCanvasSessionKey] = useState(0);
  const [canvasMessageId, setCanvasMessageId] = useState<string | null>(null);
  const [canvasSelectedPath, setCanvasSelectedPath] = useState<string | null>(null);
  const [canvasIncludeUnnamed, setCanvasIncludeUnnamed] = useState(false);
  const [canvasImportedApp, setCanvasImportedApp] = useState<{
    pageId: string;
    title: string;
    files: CanvasFile[];
    bricks: PageBrick[];
  } | null>(null);
  const liveCanvasFilesRef = useRef<CanvasFile[]>([]);
  const [imageStudioOpen, setImageStudioOpen] = useState(false);
  const [imageStudioPrompt, setImageStudioPrompt] = useState("");
  const [imageStudioTab, setImageStudioTab] = useState<"create" | "upscale" | "svg">("create");
  const [imageStudioRatio, setImageStudioRatio] = useState("1:1");
  const [imageStudioInitialId, setImageStudioInitialId] = useState<string | null>(null);
  const [soundStudioOpen, setSoundStudioOpen] = useState(false);
  const [miniaturePaintOpen, setMiniaturePaintOpen] = useState(false);
  const [bookSheetsOpen, setBookSheetsOpen] = useState(false);
  const [writingStudioOpen, setWritingStudioOpen] = useState(false);
  const [writingStudioTab, setWritingStudioTab] = useState<string | null>(null);
  const [bookSheetsPrompt, setBookSheetsPrompt] = useState<string | null>(null);
  const [soundStudioPrompt, setSoundStudioPrompt] = useState("");
  const [soundStudioInitialTab, setSoundStudioInitialTab] = useState<"effects" | "music" | "voice" | "library">("effects");
  const [studyModalOpen, setStudyModalOpen] = useState(false);
  const [studyModalCourseText, setStudyModalCourseText] = useState("");
  const [multiAgentActive, setMultiAgentActive] = useState(false);
  const [multiAgentConfig, setMultiAgentConfig] = useState<MultiAgentConfig | null>(null);
  const [showMultiAgentModal, setShowMultiAgentModal] = useState(false);
  const [blogModalOpen, setBlogModalOpen] = useState(false);
  const [blogModalSeedPrompt, setBlogModalSeedPrompt] = useState("");
  const [blogModalInitialId, setBlogModalInitialId] = useState<string | null>(null);
  const [webPagesModalOpen, setWebPagesModalOpen] = useState(false);
  const [webPagesModalPrompt, setWebPagesModalPrompt] = useState<string | undefined>(undefined);
  const [webPagesModalTab, setWebPagesModalTab] = useState<"pages" | "apps">("pages");
  const [webPagesInitialPageId, setWebPagesInitialPageId] = useState<string | null>(null);
  const [hermesModalOpen, setHermesModalOpen] = useState(false);
  const [arenaModalOpen, setArenaModalOpen] = useState(false);
  const [hermesSeedPrompt, setHermesSeedPrompt] = useState("");
  const [visualDocModalOpen, setVisualDocModalOpen] = useState(false);
  const [visualDocModalTab, setVisualDocModalTab] = useState<"library" | "ingest">("library");
  const [visualDocModalInitialId, setVisualDocModalInitialId] = useState<string | null>(null);
  const [pendingVisualDocs, setPendingVisualDocs] = useState<VisualDocSummary[]>([]);
  const [qaCacheHitsByMessageId, setQaCacheHitsByMessageId] = useState<Record<string, QaCacheHitMeta>>({});
  const [pendingQaPrompt, setPendingQaPrompt] = useState<{ question: string; match: VisualDocQAItem } | null>(null);
  const [topics, setTopics] = useState<TopicSpace[]>([]);
  const [topicModalOpen, setTopicModalOpen] = useState(false);
  const [topicModalId, setTopicModalId] = useState<string | null>(null);
  const [activeTopicSpaceId, setActiveTopicSpaceId] = useState<string | null>(null);
  const [linkTopicDialogOpen, setLinkTopicDialogOpen] = useState(false);
  const [crystallizeSource, setCrystallizeSource] = useState<CrystallizeSource | null>(null);
  const [busy, setBusy] = useState<string | null>("init");
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [streamingId, setStreamingId] = useState<string | null>(null);
  const [researchRuns, setResearchRuns] = useState<Record<string, ResearchRun>>({});
  const [researchActivityMessageId, setResearchActivityMessageId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [groupMode, setGroupMode] = useState<"date" | "theme" | "space">("date");
  const [collapsedSpaces, setCollapsedSpaces] = useState<Record<string, boolean>>({});
  const [selectedKeyword, setSelectedKeyword] = useState("");
  const [selectedTheme, setSelectedTheme] = useState("");
  const [collapsedThemes, setCollapsedThemes] = useState<Record<string, boolean>>({});
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);
  const [skillsOpen, setSkillsOpen] = useState(false);
  const [creativityOpen, setCreativityOpen] = useState(false);
  const [pendingCreativity, setPendingCreativity] = useState<number | null>(null);
  const [pendingSamplingParams, setPendingSamplingParams] = useState<SamplingParameters | null>(null);
  const [contextTab, setContextTab] = useState<"summary" | "memories">("summary");
  const [memoryDraft, setMemoryDraft] = useState("");
  const [dialog, setDialog] = useState<{ type: "rename" | "delete"; conversation: Conversation } | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [renameTheme, setRenameTheme] = useState("");
  const [renameKeywords, setRenameKeywords] = useState("");
  const [showUrlModal, setShowUrlModal] = useState(false);
  const [urlInputValue, setUrlInputValue] = useState("");
  const [urlLoading, setUrlLoading] = useState(false);
  const [urlError, setUrlError] = useState("");
  const [videoLibraryOpen, setVideoLibraryOpen] = useState(false);
  const [quitAppModalOpen, setQuitAppModalOpen] = useState(false);
  const [savedVideosCount, setSavedVideosCount] = useState(0);
  const [autoOpenTranscriptId, setAutoOpenTranscriptId] = useState<string | null>(null);
  const pendingVideoSummarySaveRef = useRef<{
    savedVideoId: string;
    action: string;
    prompt: string;
  } | null>(null);
  const streamControllersRef = useRef<Map<string, AbortController>>(new Map());
  const streamingDeltasRef = useRef<Map<string, { assistantId: string; userMessage: Message; text: string; thought?: string; status: string }>>(new Map());
  const conversationIdRef = useRef<string | null>(conversation?.id ?? null);
  const docInputRef = useRef<HTMLInputElement>(null);
  const visionInputRef = useRef<HTMLInputElement>(null);
  const attachMenuRef = useRef<HTMLDivElement>(null);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const messagesRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const [atBottom, setAtBottom] = useState(true);
  const [familyInfo, setFamilyInfo] = useState<FamilyGroupInfo | null>(null);
  const [familyModalOpen, setFamilyModalOpen] = useState(false);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const profileMenuRef = useRef<HTMLDivElement>(null);
  const [topbarExportOpen, setTopbarExportOpen] = useState(false);
  const topbarExportRef = useRef<HTMLDivElement>(null);
  const [topbarOptionsOpen, setTopbarOptionsOpen] = useState(false);
  const topbarOptionsRef = useRef<HTMLDivElement>(null);
  const [memoryNotice, setMemoryNotice] = useState<string | null>(null);
  const [topicNotice, setTopicNotice] = useState<string | null>(null);
  const [toolsModalOpen, setToolsModalOpen] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const { isOffline } = useOfflineMode();
  const [embeddedStudio, setEmbeddedStudio] = useState<"notes" | "code" | "language" | null>(null);
  const [presentationStudioOpen, setPresentationStudioOpen] = useState(false);
  const [presentationInitialId, setPresentationInitialId] = useState<string | null>(null);
  const [presentationSeedPrompt, setPresentationSeedPrompt] = useState("");
  const [presentationStylePreset, setPresentationStylePreset] = useState<string | null>(null);
  const [presentationLengthPreset, setPresentationLengthPreset] = useState<"short" | "standard" | "long" | null>(null);
  const [presentationRenderMode, setPresentationRenderMode] = useState<"visual_deck" | "hybrid" | null>(null);
  const [presentationsCount, setPresentationsCount] = useState(0);
  const [componentsModalOpen, setComponentsModalOpen] = useState(false);
  const [componentsInitialId, setComponentsInitialId] = useState<string | null>(null);
  const [componentsPosture, setComponentsPosture] = useState<StudioPosture>("library");
  const [componentsBuilderMode, setComponentsBuilderMode] = useState<"wizard" | "bricks">("wizard");
  const [componentsSeedPrompt, setComponentsSeedPrompt] = useState("");
  const [componentsSearchQuery, setComponentsSearchQuery] = useState("");
  const [dynamicComponentsList, setDynamicComponentsList] = useState<DynamicComponentSummary[]>([]);

  useEffect(() => {
    if (!user?.id) return;
    let cancelled = false;
    void fetchDynamicComponents()
      .then(res => {
        if (!cancelled) setDynamicComponentsList(res.components);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  const pinnedComponents = useMemo(
    () => dynamicComponentsList.filter(c => c.is_pinned),
    [dynamicComponentsList],
  );
  const [videoLibraryInitialId, setVideoLibraryInitialId] = useState<string | null>(null);
  const [videoLibrarySearch, setVideoLibrarySearch] = useState("");
  const [ttsVoice, setTtsVoice] = useState<string>(() => {
    if (typeof window !== "undefined") {
      return window.localStorage.getItem("clair_tts_voice") || "Aoede";
    }
    return "Aoede";
  });

  useEffect(() => {
    let cancelled = false;
    const preferredVoice = user?.default_voice?.trim();
    if (preferredVoice) {
      if (typeof window !== "undefined") {
        window.localStorage.setItem("clair_tts_voice", preferredVoice);
      }
      queueMicrotask(() => {
        if (!cancelled) setTtsVoice(preferredVoice);
      });
      return () => {
        cancelled = true;
      };
    }
    const serverVoice = config?.voice?.default_voice?.trim();
    if (serverVoice && typeof window !== "undefined" && !window.localStorage.getItem("clair_tts_voice")) {
      queueMicrotask(() => {
        if (!cancelled) setTtsVoice(serverVoice);
      });
    }
    return () => {
      cancelled = true;
    };
  }, [user?.id, user?.default_voice, config?.voice?.default_voice]);
  const [ttsTone, setTtsTone] = useState<string>(() => {
    if (typeof window !== "undefined") {
      return window.localStorage.getItem("clair_tts_tone") || "natural";
    }
    return "natural";
  });
  const [ttsSpeed, setTtsSpeed] = useState<number>(() => {
    if (typeof window !== "undefined") {
      const parsed = Number.parseFloat(window.localStorage.getItem("clair_tts_speed") || "1");
      if (Number.isFinite(parsed) && parsed >= 0.5 && parsed <= 2.5) return parsed;
    }
    return 1;
  });
  const [autoReadEnabled, setAutoReadEnabled] = useState<boolean>(() => {
    if (typeof window !== "undefined") {
      return window.localStorage.getItem("clair_tts_auto_read") === "1";
    }
    return false;
  });
  const autoReadEnabledRef = useRef(autoReadEnabled);
  const ttsVoiceRef = useRef(ttsVoice);
  const ttsToneRef = useRef(ttsTone);
  const ttsSpeedRef = useRef(ttsSpeed);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [isSpeechPaused, setIsSpeechPaused] = useState(false);
  const [loadingTtsMessageId, setLoadingTtsMessageId] = useState<string | null>(null);
  const [voiceFullscreenOpen, setVoiceFullscreenOpen] = useState(false);
  const [focusDiscussionOpen, setFocusDiscussionOpen] = useState(false);
  const [focusAutoRead, setFocusAutoRead] = useState(true);
  const voiceFullscreenOpenRef = useRef(voiceFullscreenOpen);
  const focusDiscussionOpenRef = useRef(focusDiscussionOpen);
  const focusAutoReadRef = useRef(focusAutoRead);
  useEffect(() => {
    conversationIdRef.current = conversation?.id ?? null;
    autoReadEnabledRef.current = autoReadEnabled;
    ttsVoiceRef.current = ttsVoice;
    ttsToneRef.current = ttsTone;
    ttsSpeedRef.current = ttsSpeed;
    voiceFullscreenOpenRef.current = voiceFullscreenOpen;
    focusDiscussionOpenRef.current = focusDiscussionOpen;
    focusAutoReadRef.current = focusAutoRead;
  }, [conversation?.id, autoReadEnabled, ttsVoice, ttsTone, ttsSpeed, voiceFullscreenOpen, focusDiscussionOpen, focusAutoRead]);
  const [speechEndTick, setSpeechEndTick] = useState(0);
  const [ttsProgress, setTtsProgress] = useState<{ current: number; total: number } | null>(null);
  const activeAudioRef = useRef<HTMLAudioElement | null>(null);
  const streamingTtsRef = useRef<PipelinedTtsPlayer | null>(null);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const ttsCacheRef = useRef<Map<string, string>>(new Map());

  function stopSpeech() {
    if (streamingTtsRef.current) {
      streamingTtsRef.current.stop();
      streamingTtsRef.current = null;
    }
    if (ttsAbortRef.current) {
      ttsAbortRef.current.abort();
      ttsAbortRef.current = null;
    }
    if (activeAudioRef.current) {
      activeAudioRef.current.pause();
      activeAudioRef.current.currentTime = 0;
      activeAudioRef.current = null;
    }
    setSpeakingMessageId(null);
    setIsSpeechPaused(false);
    setLoadingTtsMessageId(null);
    setTtsProgress(null);
  }

  function createStreamingTtsPlayer(messageId: string): PipelinedTtsPlayer {
    stopSpeech();
    const voiceId = ttsVoiceRef.current || config?.voice?.default_voice || "Aoede";
    const toneValue = ttsToneRef.current || "natural";
    const player = new PipelinedTtsPlayer({
      voice: voiceId,
      tone: toneValue,
      playbackRate: ttsSpeedRef.current,
      onStateChange: (state) => {
        if (streamingTtsRef.current !== player) return;
        setLoadingTtsMessageId(state.loading ? messageId : null);
        setSpeakingMessageId(state.playing || state.paused ? messageId : null);
        setIsSpeechPaused(state.paused);
        setTtsProgress(
          state.totalChunks > 1 && (state.playing || state.paused || state.loading)
            ? { current: Math.max(1, state.currentIndex), total: state.totalChunks }
            : null,
        );
      },
      onEnded: () => {
        if (streamingTtsRef.current !== player) return;
        streamingTtsRef.current = null;
        setSpeakingMessageId(null);
        setIsSpeechPaused(false);
        setLoadingTtsMessageId(null);
        setTtsProgress(null);
        setSpeechEndTick((n) => n + 1);
      },
      onError: (err) => {
        if (streamingTtsRef.current !== player) return;
        setError(errorMessage(err));
      },
    });
    streamingTtsRef.current = player;
    return player;
  }

  function togglePauseSpeech() {
    if (streamingTtsRef.current) {
      if (isSpeechPaused) {
        void streamingTtsRef.current.resume();
      } else {
        streamingTtsRef.current.pause();
      }
      return;
    }
    const audio = activeAudioRef.current;
    if (!audio) return;
    if (audio.paused) {
      audio.playbackRate = ttsSpeedRef.current;
      void audio.play().then(() => setIsSpeechPaused(false)).catch((err) => setError(errorMessage(err)));
    } else {
      audio.pause();
      setIsSpeechPaused(true);
    }
  }

  function handleSelectSpeed(nextSpeed: number) {
    setTtsSpeed(nextSpeed);
    ttsSpeedRef.current = nextSpeed;
    if (typeof window !== "undefined") {
      window.localStorage.setItem("clair_tts_speed", String(nextSpeed));
    }
    if (streamingTtsRef.current) {
      streamingTtsRef.current.setPlaybackRate(nextSpeed);
    }
    if (activeAudioRef.current) {
      activeAudioRef.current.playbackRate = nextSpeed;
    }
  }

  async function speakMessageContent(messageId: string, rawContent: string) {
    const cleanBody = extractThoughtAndContent(rawContent).cleanContent;
    if (!cleanBody.trim()) return;
    stopSpeech();

    const voiceId = ttsVoiceRef.current || config?.voice?.default_voice || "Aoede";
    const toneValue = ttsToneRef.current || "natural";
    const cacheKey = `${messageId}:${voiceId}:${toneValue}`;
    const cachedUrl = ttsCacheRef.current.get(cacheKey);
    if (cachedUrl) {
      const audio = new Audio(cachedUrl);
      audio.playbackRate = ttsSpeedRef.current;
      activeAudioRef.current = audio;
      setSpeakingMessageId(messageId);
      setIsSpeechPaused(false);
      audio.onended = () => {
        if (activeAudioRef.current === audio) {
          activeAudioRef.current = null;
          setSpeakingMessageId(null);
          setIsSpeechPaused(false);
          setSpeechEndTick((n) => n + 1);
        }
      };
      audio.onerror = () => {
        if (activeAudioRef.current === audio) {
          activeAudioRef.current = null;
          setSpeakingMessageId(null);
          setIsSpeechPaused(false);
        }
      };
      try {
        await audio.play();
      } catch (err) {
        setSpeakingMessageId(null);
        setIsSpeechPaused(false);
        setError(errorMessage(err));
      }
      return;
    }

    // Pour les réponses longues (> 400 car.), démarrer immédiatement par paquets de 2 phrases
    if (cleanBody.length > 400) {
      const player = createStreamingTtsPlayer(messageId);
      player.pushDelta(cleanBody);
      player.finish();
      return;
    }

    const controller = new AbortController();
    ttsAbortRef.current = controller;
    setLoadingTtsMessageId(messageId);
    try {
      const blob = await synthesizeSpeech(cleanBody, voiceId, toneValue, controller.signal);
      if (ttsAbortRef.current !== controller) return;
      const objectUrl = URL.createObjectURL(blob);
      // Limiter le cache client à 15 pistes audio récentes
      if (ttsCacheRef.current.size >= 15) {
        const oldestKey = ttsCacheRef.current.keys().next().value;
        if (oldestKey) {
          const oldUrl = ttsCacheRef.current.get(oldestKey);
          if (oldUrl) URL.revokeObjectURL(oldUrl);
          ttsCacheRef.current.delete(oldestKey);
        }
      }
      ttsCacheRef.current.set(cacheKey, objectUrl);
      const audio = new Audio(objectUrl);
      audio.playbackRate = ttsSpeedRef.current;
      activeAudioRef.current = audio;
      setLoadingTtsMessageId(null);
      setSpeakingMessageId(messageId);
      setIsSpeechPaused(false);
      audio.onended = () => {
        if (activeAudioRef.current === audio) {
          activeAudioRef.current = null;
          setSpeakingMessageId(null);
          setIsSpeechPaused(false);
          setSpeechEndTick((n) => n + 1);
        }
      };
      audio.onerror = () => {
        if (activeAudioRef.current === audio) {
          activeAudioRef.current = null;
          setSpeakingMessageId(null);
          setIsSpeechPaused(false);
        }
      };
      await audio.play();
    } catch (err) {
      const aborted = err instanceof DOMException && err.name === "AbortError";
      if (!aborted) {
        setError(errorMessage(err));
      }
      setLoadingTtsMessageId(null);
      setSpeakingMessageId(null);
      setIsSpeechPaused(false);
    } finally {
      if (ttsAbortRef.current === controller) {
        ttsAbortRef.current = null;
      }
    }
  }

  function handleToggleSpeakMessage(msg: Message) {
    if (loadingTtsMessageId === msg.id) {
      stopSpeech();
      return;
    }
    if (speakingMessageId === msg.id) {
      togglePauseSpeech();
      return;
    }
    if (isOffline) {
      setError(OFFLINE_DISABLED_REASON);
      return;
    }
    void speakMessageContent(msg.id, msg.content);
  }

  function handleSelectVoice(nextVoice: string) {
    setTtsVoice(nextVoice);
    if (typeof window !== "undefined") {
      window.localStorage.setItem("clair_tts_voice", nextVoice);
    }
  }

  function handleSelectTone(nextTone: string) {
    setTtsTone(nextTone);
    if (typeof window !== "undefined") {
      window.localStorage.setItem("clair_tts_tone", nextTone);
    }
  }

  function handleToggleAutoRead() {
    setAutoReadEnabled((prev) => {
      const next = !prev;
      if (typeof window !== "undefined") {
        window.localStorage.setItem("clair_tts_auto_read", next ? "1" : "0");
      }
      if (!next) stopSpeech();
      return next;
    });
  }

  const [composerCollapsed, setComposerCollapsed] = useState(false);

  function expandComposer(focusTextarea = true) {
    setComposerCollapsed(false);
    if (focusTextarea) {
      requestAnimationFrame(() => {
        textareaRef.current?.focus();
      });
    }
  }

  function handleVoiceTranscript(transcript: string) {
    const clean = transcript.trim();
    if (!clean) return;
    setComposerCollapsed(false);
    setDraft((prev) => {
      if (!prev.trim()) return clean;
      return `${prev.trimEnd()} ${clean}`;
    });
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        el.style.height = "auto";
        el.style.height = `${Math.min(Math.max(el.scrollHeight, 48), 180)}px`;
      }
    });
  }

  useEffect(() => {
    const cache = ttsCacheRef.current;
    return () => {
      if (ttsAbortRef.current) ttsAbortRef.current.abort();
      if (activeAudioRef.current) {
        activeAudioRef.current.pause();
        activeAudioRef.current = null;
      }
      cache.forEach((url) => URL.revokeObjectURL(url));
      cache.clear();
    };
  }, []);

  const autoMemoryActive = user?.auto_memory_enabled ?? true;
  const userDisabledModules = normalizeDisabledModules(user?.disabled_modules);
  const financeModuleEnabled = isModuleEnabled(userDisabledModules, "finance");
  const deepSearchModuleEnabled = isModuleEnabled(userDisabledModules, "deepsearch");
  const learnModuleEnabled = isModuleEnabled(userDisabledModules, "learn");
  const pagesModuleEnabled = isModuleEnabled(userDisabledModules, "pages");
  const visualDocsModuleEnabled = isModuleEnabled(userDisabledModules, "visual-docs");
  const imagesModuleEnabled = isModuleEnabled(userDisabledModules, "images");
  const blogsModuleEnabled = isModuleEnabled(userDisabledModules, "blogs");

  async function toggleAutoMemory() {
    if (!user) return;
    const nextVal = !autoMemoryActive;
    setUser(prev => prev ? { ...prev, auto_memory_enabled: nextVal } : prev);
    setMemoryNotice(
      nextVal
        ? "Mémorisation activée : l’IA retient vos préférences et faits utiles."
        : "Mémorisation en pause : aucun souvenir ne sera retenu."
    );
    try {
      const res = await api<{ auto_memory_enabled: boolean }>("/settings", {
        method: "PATCH",
        body: JSON.stringify({ auto_memory_enabled: nextVal }),
      });
      setUser(prev => prev ? { ...prev, auto_memory_enabled: res.auto_memory_enabled ?? nextVal } : prev);
    } catch (err) {
      setUser(prev => prev ? { ...prev, auto_memory_enabled: autoMemoryActive } : prev);
      setError(`Impossible de modifier la mémorisation : ${errorMessage(err)}`);
    }
  }

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (profileMenuRef.current && !profileMenuRef.current.contains(event.target as Node)) {
        setProfileMenuOpen(false);
      }
      if (topbarExportRef.current && !topbarExportRef.current.contains(event.target as Node)) {
        setTopbarExportOpen(false);
      }
      if (topbarOptionsRef.current && !topbarOptionsRef.current.contains(event.target as Node)) {
        setTopbarOptionsOpen(false);
      }
      if (attachMenuRef.current && !attachMenuRef.current.contains(event.target as Node)) {
        setAttachMenuOpen(false);
      }
    }
    const handleEscape = (ev: WindowEventMap["keydown"]) => {
      if (ev.code === "Escape") {
        setTopbarOptionsOpen(false);
        setTopbarExportOpen(false);
        setProfileMenuOpen(false);
        setAttachMenuOpen(false);
      }
    };
    if (profileMenuOpen || topbarExportOpen || topbarOptionsOpen || attachMenuOpen) {
      document.addEventListener("mousedown", handleClickOutside);
      window.addEventListener("keydown", handleEscape);
      return () => {
        document.removeEventListener("mousedown", handleClickOutside);
        window.removeEventListener("keydown", handleEscape);
      };
    }
  }, [profileMenuOpen, topbarExportOpen, topbarOptionsOpen, attachMenuOpen]);

  async function loadFamily(signal?: AbortSignal) {
    try {
      const family = await api<FamilyGroupInfo>("/family", { signal });
      setFamilyInfo(family);
    } catch {
      // Ignorer si non disponible
    }
  }

  async function switchAccount(targetUserId: string, adminPassword?: string) {
    setBusy("switch");
    setProfileMenuOpen(false);
    setError("");
    try {
      const newUser = await api<AuthUser>(`/family/switch/${targetUserId}`, {
        method: "POST",
        body: adminPassword ? JSON.stringify({ password: adminPassword }) : undefined,
      });
      setUser(newUser);
      setConversation(null);
      setConversations([]);
      setMemories([]);
      setSkills([]);
      setAttachments([]);
      setDraft("");
      await loadWorkspace();
      await loadFamily();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function refreshTopics() {
    setTopics(await fetchTopics().catch(() => []));
  }

  async function loadWorkspace(signal?: AbortSignal) {
    const [settings, chats, savedMemories, userSkills, topicsList] = await Promise.all([
      api<Config>("/config", { signal }),
      api<Conversation[]>("/conversations", { signal }),
      api<Memory[]>("/memories", { signal }),
      api<Skill[]>("/skills", { signal }).catch(() => [] as Skill[]),
      fetchTopics().catch(() => [] as TopicSpace[]),
    ]);
    hydrateOfflineModeFromServer(settings.offline_mode);
    setConfig(settings); setModel(resolveStartupDefaultModel(settings.models, settings.default_model)); setConversations(chats); setMemories(savedMemories); setSkills(userSkills); setTopics(topicsList);
    void loadFamily(signal);
  }

  async function bootstrap(signal?: AbortSignal) {
    setBusy("init"); setError("");
    try {
      const current = await api<AuthUser>("/auth/session", { signal });
      setUser(current);
      await loadWorkspace(signal);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) setUser(null);
      else setError(`Connexion au serveur impossible. ${errorMessage(err)}`);
    } finally { setBusy(null); setAuthReady(true); }
  }

  useEffect(() => {
    let active = true;
    let timedOut = false;
    const streamControllers = streamControllersRef.current;
    const controller = new AbortController();
    const sessionTimeoutId = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 15_000);
    api<AuthUser>("/auth/session", { signal: controller.signal })
      .then(async current => {
        window.clearTimeout(sessionTimeoutId);
        if (!active) return;
        setUser(current);
        const [settings, chats, savedMemories, userSkills, topicsList] = await Promise.all([
          api<Config>("/config", { signal: controller.signal }),
          api<Conversation[]>("/conversations", { signal: controller.signal }),
          api<Memory[]>("/memories", { signal: controller.signal }),
          api<Skill[]>("/skills", { signal: controller.signal }).catch(() => [] as Skill[]),
          fetchTopics().catch(() => [] as TopicSpace[]),
        ]);
        if (!active) return;
        hydrateOfflineModeFromServer(settings.offline_mode);
        setConfig(settings); setModel(resolveStartupDefaultModel(settings.models, settings.default_model)); setConversations(chats); setMemories(savedMemories); setSkills(userSkills); setTopics(topicsList);
        void loadFamily(controller.signal);
      }).catch(err => {
        if (!active || (err instanceof ApiError && err.status === 401)) return;
        if (timedOut) {
          setAuthError("Le serveur met trop de temps à répondre. Réessayez dans quelques secondes.");
          return;
        }
        setAuthError(`Connexion au serveur impossible. ${errorMessage(err)}`);
      }).finally(() => {
        window.clearTimeout(sessionTimeoutId);
        if (active) { setAuthReady(true); setBusy(null); }
      });
    return () => {
      active = false;
      window.clearTimeout(sessionTimeoutId);
      controller.abort();
      streamControllers.forEach(c => c.abort());
    };
  }, []);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    if (!draft) {
      textarea.style.height = "48px";
    }
  }, [draft]);

  useEffect(() => {
    if (!dialog) return;
    const previous = document.activeElement as HTMLElement | null;
    const focusTarget = document.querySelector<HTMLElement>(dialog.type === "rename" ? "#rename-input" : ".modal .secondary-button");
    focusTarget?.focus();
    return () => previous?.focus();
  }, [dialog]);

  const atBottomRef = useRef(true);

  useEffect(() => {
    atBottomRef.current = atBottom;
  }, [atBottom]);

  useEffect(() => {
    if (!atBottomRef.current) return;
    const el = messagesRef.current;
    if (!el) return;

    if (streamingId) {
      // Instant non-jumping scroll directly on container during streaming
      el.scrollTop = el.scrollHeight;
    } else {
      // Smooth scroll only on new completed messages
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    }
  }, [conversation?.messages, streamingId]);

  const messages = useMemo(() => conversation?.messages ?? [], [conversation?.messages]);
  const activeVisualDocs = useMemo(
    () => (conversation ? (conversation.visual_docs ?? []) : pendingVisualDocs),
    [conversation, pendingVisualDocs],
  );
  const researchActivityMessage = messages.find(message => message.id === researchActivityMessageId);
  const isCurrentStreaming = Boolean(conversation?.id && streamingConversationIds.includes(conversation.id));
  const working = busy !== null && busy !== "send";
  const needsVision = attachments.some(file => file.mime_type.startsWith("image/") && !file.has_extraction) && !config?.demo_mode && !config?.models.find(item => item.id === model)?.vision;
  const canSend = !!config && !isOffline && !working && !isCurrentStreaming && config.features.chat && !needsVision && (!!draft.trim() || attachments.length > 0);

  const currentModelInfo = useMemo(() => config?.models.find(item => item.id === model), [config?.models, model]);
  const currentModelPriceTag = useMemo(() => {
    if (!currentModelInfo) return null;
    if (currentModelInfo.prompt_price_1m === 0) return "Gratuit";
    if (currentModelInfo.prompt_price_1m !== undefined) {
      const val = currentModelInfo.prompt_price_1m;
      return val < 0.01 ? "<$0.01/M" : val < 1 ? `$${val.toFixed(2)}/M` : `$${val.toFixed(1)}/M`;
    }
    return null;
  }, [currentModelInfo]);

  async function refreshModels() {
    const [llmSettled, imgSettled] = await Promise.allSettled([
      api<{ models: Model[]; default_model: string }>("/models?refresh=true"),
      api<ImageModel[]>("/images/models?force_refresh=true"),
    ]);

    const freshLlm =
      llmSettled.status === "fulfilled" && Array.isArray(llmSettled.value?.models)
        ? llmSettled.value.models
        : null;
    const freshImg =
      imgSettled.status === "fulfilled" && Array.isArray(imgSettled.value)
        ? imgSettled.value
        : null;

    if (freshLlm) {
      completeCatalogRefresh(freshLlm, "llm");
    }
    if (freshImg) {
      completeCatalogRefresh(freshImg, "image");
    }

    if (freshLlm || freshImg) {
      setConfig(old =>
        old
          ? {
              ...old,
              ...(freshLlm ? { models: freshLlm } : {}),
              ...(freshImg ? { image_models: freshImg } : {}),
            }
          : old,
      );
      return;
    }

    const newConfig = await api<Config>("/config");
    hydrateOfflineModeFromServer(newConfig.offline_mode);
    completeCatalogRefresh(newConfig.models ?? [], "llm");
    completeCatalogRefresh(newConfig.image_models ?? [], "image");
    setConfig(newConfig);
  }

  const filteredMentionSkills = useMemo(() => {
    if (mentionQuery === null) return [];
    const q = mentionQuery.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    return skills.filter(skill => {
      if (!q) return true;
      const slug = skillToSlug(skill.name);
      const nameNorm = skill.name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      const words = nameNorm.split(/[^a-z0-9]+/).filter(Boolean);
      return (
        slug.includes(q) ||
        nameNorm.includes(q) ||
        words.some(w => w.startsWith(q))
      );
    }).slice(0, 8);
  }, [skills, mentionQuery]);

  function findMentionQuery(text: string, cursorPos: number): { query: string; start: number; end: number } | null {
    const before = text.slice(0, cursorPos);
    const match = before.match(/(?:^|\s)@([a-zA-Z0-9_\u00C0-\u017F-]*)$/);
    if (!match) return null;
    const query = match[1];
    const atPos = before.lastIndexOf("@");
    return { query, start: atPos, end: cursorPos };
  }

  function skillMatchesTag(skill: Skill, tag: string): boolean {
    const cleanTag = tag.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const slug = skillToSlug(skill.name);
    const nameNorm = skill.name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const words = nameNorm.split(/[^a-z0-9]+/).filter(Boolean);
    return (
      slug === cleanTag ||
      slug.startsWith(cleanTag) ||
      words.some(w => w.startsWith(cleanTag) || cleanTag.startsWith(w)) ||
      (cleanTag.length >= 3 && slug.includes(cleanTag))
    );
  }

  function extractMentionedSkillIds(text: string, allSkills: Skill[]): string[] {
    const matches = Array.from(text.matchAll(/@([a-zA-Z0-9_\u00C0-\u017F-]+)/g));
    if (!matches.length || !allSkills.length) return [];
    const matchedIds = new Set<string>();
    for (const match of matches) {
      const tag = match[1];
      for (const skill of allSkills) {
        if (skillMatchesTag(skill, tag)) {
          matchedIds.add(skill.id);
        }
      }
    }
    return Array.from(matchedIds);
  }

  function insertMention(skill: Skill) {
    const textarea = textareaRef.current;
    const cursorPos = textarea?.selectionStart ?? draft.length;
    const mention = findMentionQuery(draft, cursorPos);
    const slug = skillToSlug(skill.name);
    const insertText = `@${slug} `;
    if (mention) {
      const before = draft.slice(0, mention.start);
      const after = draft.slice(mention.end);
      const nextVal = `${before}${insertText}${after}`;
      setDraft(nextVal);
      setMentionQuery(null);
      setTimeout(() => {
        if (textareaRef.current) {
          const newPos = before.length + insertText.length;
          textareaRef.current.focus();
          textareaRef.current.setSelectionRange(newPos, newPos);
        }
      }, 0);
    }
  }

  function stopCurrentStream() {
    if (conversation?.id) {
      const controller = streamControllersRef.current.get(conversation.id);
      controller?.abort();
    }
  }
  const isWebSearchAvailable = Boolean(config?.features.web_search);
  const effectiveWebMode = isWebSearchAvailable ? webSearchMode : "off";
  const searchProviders = config?.search_providers ?? (config?.features.web_search ? ["searxng", "brave"] : []);
  const hasPrimarySearch = searchProviders.includes("searxng") || searchProviders.includes("brave");
  const hasDuckDuckGo = searchProviders.includes("duckduckgo_instant_answers");
  const duckDuckGoOnly = hasDuckDuckGo && !hasPrimarySearch;
  const showDuckDuckGoNotice = duckDuckGoOnly && (effectiveWebMode !== "off" || deepSearch) && isWebSearchAvailable;
  const webSearchTooltip = !isWebSearchAvailable
    ? "Configurez SearXNG, une clé Brave ou activez DuckDuckGo côté serveur (DUCKDUCKGO_ENABLED=true) pour utiliser la recherche."
    : effectiveWebMode === "auto"
      ? "Mode Web Auto : un agent ultra-rapide (Mistral Small / Gemini Flash Lite) décide automatiquement si votre message nécessite une recherche web (actualités, prix, offres, santé/droit, versions...). Cliquez pour forcer."
      : effectiveWebMode === "always"
        ? "Mode Web Forcé : recherche web systématique à chaque message. Cliquez pour désactiver."
        : "Mode Web Désactivé : aucune recherche web. Cliquez pour réactiver le mode Auto.";

  const availableThemes = useMemo(() => {
    const base = config?.themes?.length ? config.themes : DEFAULT_THEMES;
    const extra = conversations
      .map(item => item.theme?.trim())
      .filter((t): t is string => typeof t === "string" && t.length > 0 && !base.includes(t));
    return Array.from(new Set([...base, ...extra]));
  }, [config?.themes, conversations]);

  const topKeywords = useMemo(() => {
    const counts = new Map<string, { label: string; count: number }>();
    for (const item of conversations) {
      for (const rawKw of item.keywords ?? []) {
        const clean = rawKw.trim().replace(/^#+/, "");
        if (!clean) continue;
        const key = clean.toLocaleLowerCase("fr");
        const existing = counts.get(key);
        if (existing) existing.count += 1;
        else counts.set(key, { label: clean, count: 1 });
      }
    }
    return Array.from(counts.values())
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, "fr"))
      .slice(0, 14);
  }, [conversations]);

  const filteredConversations = useMemo(() => {
    const cleanQuery = query.trim().replace(/^#+/, "").toLocaleLowerCase("fr");
    const cleanKeyword = selectedKeyword.trim().replace(/^#+/, "").toLocaleLowerCase("fr");
    const cleanTheme = selectedTheme.trim().toLocaleLowerCase("fr");
    return conversations.filter(item => {
      const itemTheme = (item.theme?.trim() || "Général");
      const itemKeywords = item.keywords ?? [];
      if (cleanTheme && itemTheme.toLocaleLowerCase("fr") !== cleanTheme) return false;
      if (cleanKeyword && !itemKeywords.some(kw => kw.toLocaleLowerCase("fr") === cleanKeyword)) return false;
      if (!cleanQuery) return true;
      const inTitle = item.title.toLocaleLowerCase("fr").includes(cleanQuery);
      const inKeywords = itemKeywords.some(kw => kw.toLocaleLowerCase("fr").includes(cleanQuery));
      const inTheme = itemTheme.toLocaleLowerCase("fr").includes(cleanQuery);
      const inSummary = (item.summary ?? "").toLocaleLowerCase("fr").includes(cleanQuery);
      return inTitle || inKeywords || inTheme || inSummary;
    });
  }, [conversations, query, selectedKeyword, selectedTheme]);

  const groups = useMemo(() => {
    if (groupMode === "space") {
      const bySpace = new Map<string, { label: string; icon: string; items: Conversation[]; topicId?: string }>();
      for (const t of topics) {
        bySpace.set(t.id, { label: t.title, icon: t.icon || "📌", items: [], topicId: t.id });
      }
      for (const item of filteredConversations) {
        const spaceId = item.topic_space_id;
        if (spaceId && bySpace.has(spaceId)) {
          bySpace.get(spaceId)!.items.push(item);
        } else {
          const freeKey = "__none__";
          const grp = bySpace.get(freeKey) ?? { label: "Discussions libres", icon: "💬", items: [], topicId: undefined };
          grp.items.push(item);
          bySpace.set(freeKey, grp);
        }
      }
      return Array.from(bySpace.values())
        .filter(grp => grp.items.length > 0)
        .map(grp => ({
          ...grp,
          items: [...grp.items].sort((a, b) => Number(Boolean(b.is_pinned)) - Number(Boolean(a.is_pinned))),
        }))
        .sort((a, b) => {
          if (a.topicId && !b.topicId) return -1;
          if (!a.topicId && b.topicId) return 1;
          return a.label.localeCompare(b.label, "fr");
        });
    }
    if (groupMode === "theme") {
      const byTheme = new Map<string, Conversation[]>();
      for (const item of filteredConversations) {
        const label = item.theme?.trim() || "Général";
        const list = byTheme.get(label) ?? [];
        list.push(item);
        byTheme.set(label, list);
      }
      const order = availableThemes;
      return Array.from(byTheme.entries())
        .map(([label, items]) => ({
          label,
          icon: undefined,
          topicId: undefined,
          items: [...items].sort((a, b) => Number(Boolean(b.is_pinned)) - Number(Boolean(a.is_pinned))),
        }))
        .sort((a, b) => {
          if (a.label === "Général" && b.label !== "Général") return 1;
          if (b.label === "Général" && a.label !== "Général") return -1;
          const idxA = order.indexOf(a.label);
          const idxB = order.indexOf(b.label);
          if (idxA !== -1 && idxB !== -1) return idxA - idxB;
          return b.items.length - a.items.length || a.label.localeCompare(b.label, "fr");
        });
    }
    const pinnedItems = filteredConversations.filter(item => Boolean(item.is_pinned));
    const unpinnedItems = filteredConversations.filter(item => !item.is_pinned);
    const dateGroups = ["Aujourd’hui", "Ces 7 derniers jours", "Plus tôt"]
      .map(label => ({ label, icon: undefined, topicId: undefined, items: unpinnedItems.filter(item => dateGroup(item.updated_at) === label) }))
      .filter(group => group.items.length > 0);
    if (pinnedItems.length > 0) {
      return [{ label: "Épinglés", icon: undefined, topicId: undefined, items: pinnedItems }, ...dateGroups];
    }
    return dateGroups;
  }, [groupMode, filteredConversations, availableThemes, topics]);

  const hasActiveFilter = Boolean(query.trim() || selectedKeyword || selectedTheme);

  const artifactVersionsMap = useMemo(
    () => collectConversationArtifactVersions(messages, streamingId),
    [messages, streamingId],
  );

  const artifactVersionByMsgAndId = useMemo(() => {
    const out: Record<string, number> = {};
    for (const entries of artifactVersionsMap.values()) {
      for (const entry of entries) {
        out[`${entry.messageId}:${entry.artifact.id}`] = entry.versionNumber;
      }
    }
    return out;
  }, [artifactVersionsMap]);

  const activeArtifactVersions = useMemo<ArtifactVersionEntry[]>(() => {
    const allLists = Array.from(artifactVersionsMap.values());
    if (allLists.length === 0) return [];
    if (canvasMessageId) {
      const match = allLists.find((entries) =>
        entries.some((e) => e.messageId === canvasMessageId),
      );
      if (match) return match;
    }
    return allLists[allLists.length - 1];
  }, [artifactVersionsMap, canvasMessageId]);

  const activeArtifactVersionNumber = useMemo(() => {
    if (!activeArtifactVersions.length) return undefined;
    if (canvasMessageId) {
      const found = activeArtifactVersions.find((e) => e.messageId === canvasMessageId);
      if (found) return found.versionNumber;
    }
    return activeArtifactVersions[activeArtifactVersions.length - 1].versionNumber;
  }, [activeArtifactVersions, canvasMessageId]);

  const canvasFiles = useMemo(
    () => collectConversationCanvasFiles(messages, canvasMessageId, streamingId, codeMode || canvasIncludeUnnamed),
    [messages, canvasMessageId, streamingId, codeMode, canvasIncludeUnnamed],
  );

  const mergedCanvasAiFiles = useMemo(() => {
    if (!canvasImportedApp) return canvasFiles;
    if (!canvasFiles.length) return canvasImportedApp.files;
    const byPath = new Map(canvasImportedApp.files.map(file => [file.path, file]));
    for (const file of canvasFiles) {
      byPath.set(file.path, file);
    }
    return Array.from(byPath.values());
  }, [canvasImportedApp, canvasFiles]);

  function openCanvasForMessage(messageId: string, filePath?: string, forceUnnamed = false) {
    if (canvasImportedApp) {
      setCanvasImportedApp(null);
      setCanvasSessionKey(k => k + 1);
    }
    setCanvasMessageId(messageId);
    setCanvasIncludeUnnamed(forceUnnamed);
    if (filePath) setCanvasSelectedPath(filePath);
    setContextOpen(false);
    setSkillsOpen(false);
    setCanvasOpen(true);
  }

  function toggleCodeMode() {
    setCodeMode(old => {
      const next = !old;
      if (next) {
        if (!canvasOpen) {
          setCanvasImportedApp(null);
          setCanvasMessageId(null);
        }
        setContextOpen(false);
        setSkillsOpen(false);
        setCanvasOpen(true);
      }
      return next;
    });
  }

  function openImageStudio(
    seedPrompt = "",
    tab: "create" | "upscale" | "svg" = "create",
    ratio = "1:1",
    imageId: string | null = null,
  ) {
    setImageStudioPrompt(seedPrompt);
    setImageStudioTab(tab);
    setImageStudioRatio(ratio || "1:1");
    setImageStudioInitialId(imageId);
    setImageStudioOpen(true);
    setSidebarOpen(false);
  }

  function openSoundStudio(seedPrompt = "", tab: "effects" | "music" | "voice" | "library" = "effects") {
    setSoundStudioPrompt(seedPrompt);
    setSoundStudioInitialTab(tab);
    setSoundStudioOpen(true);
    setSidebarOpen(false);
  }

  function openStudyModal(customCourseText = "") {
    setStudyModalCourseText(customCourseText);
    setStudyModalOpen(true);
    setSidebarOpen(false);
  }

  function openBlogModal(seedPrompt = "", blogId: string | null = null) {
    setBlogModalSeedPrompt(seedPrompt);
    setBlogModalInitialId(blogId);
    setBlogModalOpen(true);
    setSidebarOpen(false);
  }

  function openWebPagesModal(
    seedPrompt?: string,
    tab: "pages" | "apps" = "pages",
    pageId: string | null = null,
  ) {
    setWebPagesModalPrompt(seedPrompt);
    setWebPagesModalTab(tab);
    setWebPagesInitialPageId(pageId);
    setWebPagesModalOpen(true);
    setSidebarOpen(false);
  }

  const filteredSlashCommands = useMemo(
    () => (slashQuery === null ? [] : filterSlashToolCommands(slashQuery)),
    [slashQuery],
  );

  function executeChatToolAction(action: ChatToolAction) {
    setSidebarOpen(false);
    setToolsModalOpen(false);

    switch (action.studio) {
      case "presentations": {
        setPresentationInitialId(action.resource_id ?? null);
        setPresentationSeedPrompt(action.prompt ?? "");
        setPresentationStylePreset(action.style_preset ?? null);
        setPresentationLengthPreset(
          action.length_preset === "short" || action.length_preset === "standard" || action.length_preset === "long"
            ? action.length_preset
            : null,
        );
        setPresentationRenderMode(
          action.render_mode === "visual_deck" || action.render_mode === "hybrid"
            ? action.render_mode
            : null,
        );
        setPresentationStudioOpen(true);
        break;
      }
      case "pages": {
        if (action.tab === "apps" || action.kind === "app") {
          setComponentsInitialId(null);
          setComponentsPosture(action.prompt ? "design" : "library");
          setComponentsBuilderMode("wizard");
          setComponentsSeedPrompt(action.prompt ?? "");
          setComponentsSearchQuery("");
          setComponentsModalOpen(true);
          break;
        }
        openWebPagesModal(action.prompt ?? undefined, "pages", action.resource_id ?? null);
        break;
      }
      case "components": {
        setComponentsInitialId(action.resource_id ?? null);
        const isWizard = action.tab === "wizard" || (!action.resource_id && Boolean(action.prompt));
        setComponentsPosture(
          action.resource_id
            ? action.tab === "design"
              ? "design"
              : "use"
            : isWizard
              ? "design"
              : "library",
        );
        setComponentsBuilderMode(isWizard ? "wizard" : "bricks");
        setComponentsSeedPrompt(action.prompt ?? "");
        setComponentsSearchQuery(action.query ?? "");
        setComponentsModalOpen(true);
        break;
      }
      case "finance": {
        const validTabs: FinanceMainTab[] = [
          "sectors",
          "search_indices",
          "journal",
          "cockpit",
          "fundamentals",
          "chart_tech",
          "screener",
          "portfolio",
          "portfolio_generator",
          "earnings",
          "insiders",
          "thematic_reports",
          "data_sync",
          "trading_game",
          "backtest",
        ];
        const mappedTab =
          action.tab === "chart"
            ? "chart_tech"
            : action.tab === "watchlist"
              ? "search_indices"
              : action.tab === "dividends"
                ? "portfolio"
                : action.tab;
        const fTab = validTabs.includes(mappedTab as FinanceMainTab)
          ? (mappedTab as FinanceMainTab)
          : null;
        openFinanceModal(action.query ?? undefined, null, fTab);
        break;
      }
      case "brain":
      case "notes": {
        const noteParam = action.resource_id ? `?id=${encodeURIComponent(action.resource_id)}` : "";
        window.open(`/studio/notes${noteParam}`, "_blank", "noopener,noreferrer");
        break;
      }
      case "videos": {
        setVideoLibraryInitialId(action.resource_id ?? null);
        setVideoLibrarySearch(action.query ?? "");
        setVideoLibraryOpen(true);
        break;
      }
      case "sound": {
        const sTab = action.tab === "effects" || action.tab === "music" || action.tab === "voice" || action.tab === "library"
          ? action.tab
          : "music";
        openSoundStudio(action.prompt ?? "", sTab);
        break;
      }
      case "miniature_paint": {
        setMiniaturePaintOpen(true);
        break;
      }
      case "books": {
        setBookSheetsPrompt(action.prompt?.trim() ? action.prompt.trim() : null);
        setBookSheetsOpen(true);
        break;
      }
      case "writing": {
        setWritingStudioTab(action.tab ?? null);
        setWritingStudioOpen(true);
        break;
      }
      case "interior": {
        window.open("/studio/interior", "_blank", "noopener,noreferrer");
        break;
      }
      case "images": {
        const iTab = action.tab === "svg" ? "svg" : action.tab === "upscale" ? "upscale" : "create";
        openImageStudio(action.prompt ?? "", iTab, action.aspect_ratio ?? "1:1", action.resource_id ?? null);
        break;
      }
      case "visual_docs": {
        setVisualDocModalInitialId(action.resource_id ?? activeVisualDocs[0]?.id ?? null);
        setVisualDocModalTab(action.tab === "ingest" ? "ingest" : "library");
        setVisualDocModalOpen(true);
        break;
      }
      case "deep_search": {
        setDeepSearchModalQuestion(action.prompt ?? "");
        setDeepSearchModalReportId(action.resource_id ?? null);
        setDeepSearchModalTab(action.tab === "reports" || Boolean(action.resource_id) ? "reports" : "plan");
        setDeepSearchModalOpen(true);
        break;
      }
      case "learn": {
        if (action.kind === "legacy_modal") {
          setLearnModalQuestion(action.prompt ?? "");
          setLearnModalOpen(true);
          break;
        }
        const params = new URLSearchParams();
        if (action.resource_id) params.set("themeId", action.resource_id);
        if (action.tab) params.set("tab", action.tab);
        const qs = params.toString();
        window.open(`/studio/learn${qs ? `?${qs}` : ""}`, "_blank", "noopener,noreferrer");
        break;
      }
      case "language": {
        const tabParam = action.tab ? `?tab=${encodeURIComponent(action.tab)}` : "";
        window.open(`/studio/language${tabParam}`, "_blank", "noopener,noreferrer");
        break;
      }
      case "code": {
        const qParam = action.query ? `?q=${encodeURIComponent(action.query)}` : "";
        window.open(`/studio/code${qParam}`, "_blank", "noopener,noreferrer");
        break;
      }
      case "arena": {
        const idParam = action.resource_id ? `?id=${encodeURIComponent(action.resource_id)}` : "";
        window.open(`/studio/arena${idParam}`, "_blank", "noopener,noreferrer");
        break;
      }
      case "study": {
        openStudyModal(action.prompt ?? "");
        break;
      }
      case "canvas": {
        setContextOpen(false);
        setSkillsOpen(false);
        if (action.prompt) setCodeMode(true);
        setCanvasOpen(true);
        break;
      }
      case "blogs": {
        openBlogModal(action.prompt ?? "", action.resource_id ?? null);
        break;
      }
      case "multi_agent": {
        setShowMultiAgentModal(true);
        break;
      }
      case "hermes": {
        setHermesSeedPrompt(action.prompt ?? "");
        setHermesModalOpen(true);
        break;
      }
      case "topics": {
        setTopicModalId(action.resource_id ?? activeTopicSpaceId ?? null);
        setTopicModalOpen(true);
        break;
      }
      case "memories": {
        setCanvasOpen(false);
        setSkillsOpen(false);
        setContextTab("memories");
        setContextOpen(true);
        break;
      }
      case "skills": {
        setContextOpen(false);
        setCreativityOpen(false);
        setSkillsOpen(true);
        break;
      }
      case "voice_fullscreen": {
        setVoiceFullscreenOpen(true);
        break;
      }
      case "toolbox":
      default: {
        setToolsModalOpen(true);
        break;
      }
    }
  }

  function applySlashCommand(spec: SlashToolCommandSpec) {
    const insertText = `/${spec.command} `;
    setDraft(insertText);
    setSlashQuery(null);
    setTimeout(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(insertText.length, insertText.length);
      }
    }, 0);
  }

  async function refreshConversations() { setConversations(await api<Conversation[]>("/conversations")); }

  async function discardUploads(files: Attachment[]) {
    const results = await Promise.allSettled(files.map(file => api(`/attachments/${file.id}`, { method: "DELETE" })));
    return results.some(result => result.status === "rejected") ? "Certains fichiers du brouillon n’ont pas pu être supprimés du serveur." : "";
  }

  async function removeAttachment(id: string) {
    if (working) return;
    setBusy("upload-delete"); setError("");
    try {
      await api(`/attachments/${id}`, { method: "DELETE" });
      setAttachments(old => old.filter(file => file.id !== id));
    } catch (err) { setError(errorMessage(err)); }
    finally { setBusy(null); }
  }

  async function openConversation(id: string) {
    setResearchActivityMessageId(null);
    if (busy === "switch") return;
    setBusy("switch"); setError(""); setSidebarOpen(false);
    try {
      const loaded = await api<Conversation>(`/conversations/${id}`);
      const warning = await discardUploads(attachments);
      const inProgress = streamingDeltasRef.current.get(id);
      if (inProgress && inProgress.assistantId) {
        const empty: Message = { id: inProgress.assistantId, role: "assistant", content: inProgress.text, thought: inProgress.thought, created_at: new Date().toISOString(), attachments: [], sources: [] };
        loaded.messages = [...(loaded.messages ?? []), empty];
        setStreamingId(inProgress.assistantId);
        setStatus(inProgress.status);
      } else {
        setStreamingId(null);
        setStatus("");
      }
      const hasCanvas = (loaded.messages ?? []).some(msg => msg.role === "assistant" && hasExplicitCanvasFiles(msg.content));
      setConversation(loaded); setModel(loaded.model); setDraft(""); setAttachments([]); setAtBottom(true);
      setPendingCreativity(loaded.creativity ?? null);
      setPendingSamplingParams(loaded.sampling_params ?? null);
      setActiveTopicSpaceId(loaded.topic_space_id ?? null);
      setCanvasImportedApp(null);
      setCanvasSessionKey(k => k + 1);
      setCanvasMessageId(null); setCanvasSelectedPath(null); setCanvasIncludeUnnamed(false);
      if (hasCanvas) { setContextOpen(false); setCanvasOpen(true); }
      if (warning) setError(warning);
    } catch (err) { setError(errorMessage(err)); }
    finally { setBusy(null); }
  }

  async function newConversation(topicId?: string) {
    setResearchActivityMessageId(null);
    if (busy === "cleanup" || busy === "switch") return;
    setBusy("cleanup");
    const warning = await discardUploads(attachments);
    setConversation(null); setDraft(""); setAttachments([]); setModel(resolveStartupDefaultModel(config?.models ?? [], config?.default_model)); setError(""); setSidebarOpen(false); setAtBottom(true);
    setPendingCreativity(null);
    setPendingSamplingParams(null);
    setActiveTopicSpaceId(topicId ?? null);
    setCanvasImportedApp(null);
    setCanvasSessionKey(k => k + 1);
    setCanvasMessageId(null); setCanvasSelectedPath(null); setCanvasIncludeUnnamed(false);
    setStreamingId(null); setStatus("");
    if (!codeMode) setCanvasOpen(false);
    if (warning) setError(warning);
    setBusy(null);
    textareaRef.current?.focus();
  }

  async function changeModel(value: string) {
    if (working) return;
    const previous = model;
    setModel(value);
    if (!conversation) return;
    setBusy("model"); setError("");
    try {
      const updated = await api<Conversation>(`/conversations/${conversation.id}`, { method: "PATCH", body: JSON.stringify({ model: value }) });
      setConversation(old => old ? { ...old, ...updated, messages: updated.messages ?? old.messages } : updated);
      await refreshConversations();
    } catch (err) { setModel(previous); setError(errorMessage(err)); }
    finally { setBusy(null); }
  }

  async function updateConversationCreativity(
    nextCreativity: number | null,
    nextParams: SamplingParameters | null,
  ) {
    setPendingCreativity(nextCreativity);
    setPendingSamplingParams(nextParams);
    if (!conversation || working) return;
    try {
      const body: Record<string, unknown> = {
        creativity: nextCreativity,
        sampling_params: nextParams,
      };
      if (nextCreativity === null && nextParams === null) {
        body.clear_creativity = true;
      }
      const updated = await api<Conversation>(`/conversations/${conversation.id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      });
      setConversation(old =>
        old
          ? {
              ...old,
              creativity: updated.creativity,
              sampling_params: updated.sampling_params,
            }
          : updated,
      );
      await refreshConversations();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function uploadFiles(files: FileList | null, mode: "ocr" | "vision" = "ocr") {
    if (!files?.length || working) return;
    const incoming = Array.from(files);
    const imageCount = attachments.filter(file => file.mime_type.startsWith("image/")).length + incoming.filter(file => file.type.startsWith("image/") || /\.(png|jpe?g|webp)$/i.test(file.name)).length;
    if (incoming.length + attachments.length > 5 || imageCount > 4) {
      setError("Un message peut contenir au maximum 5 pièces jointes, dont 4 images. Retirez des fichiers avant d’en ajouter.");
      if (docInputRef.current) docInputRef.current.value = "";
      if (visionInputRef.current) visionInputRef.current.value = "";
      return;
    }
    setBusy("upload"); setError("");
    const uploaded: Attachment[] = [];
    try {
      for (const file of incoming) {
        if (file.size > 20 * 1024 * 1024) throw new Error(`${file.name} dépasse la limite de 20 Mo par fichier.`);
        if ((file.type.startsWith("image/") || /\.(png|jpe?g|webp)$/i.test(file.name)) && file.size > 8 * 1024 * 1024) throw new Error(`${file.name} dépasse la limite de 8 Mo par image.`);
        setStatus(`Importation et analyse ${mode === "vision" ? "visuelle (Vision IA)" : "documentaire (Mistral OCR)"} de ${file.name}…`);
        const body = new FormData();
        body.append("file", file);
        body.append("mode", mode);
        uploaded.push(await api<Attachment>("/attachments", { method: "POST", body }));
      }
    } catch (err) { setError(errorMessage(err)); }
    finally {
      if (docInputRef.current) docInputRef.current.value = "";
      if (visionInputRef.current) visionInputRef.current.value = "";
      if (uploaded.length > 0) {
        const allFiles = [...attachments, ...uploaded];
        setAttachments([]);
        const currentDraft = draft.trim();
        const promptText = currentDraft || (
          mode === "vision"
            ? (uploaded.length === 1
                ? `Merci d'analyser en détail cette image (${uploaded[0].filename}) : décris ce qu'elle montre, relève le texte et les éléments visuels observables, et donne tes observations pour que nous puissions en discuter.`
                : "Merci d'analyser en détail ces images : décris ce qu'elles montrent et donne tes observations pour que nous puissions en discuter.")
            : (uploaded.length === 1
                ? `Merci d'analyser ce document (${uploaded[0].filename}) : présente une synthèse claire et structurée de son contenu et de ses points clés pour que nous puissions en discuter.`
                : "Merci d'analyser ces documents : présente une synthèse claire et structurée de leurs contenus pour que nous puissions en discuter.")
        );
        void send(undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, promptText, allFiles);
      } else {
        setBusy(null); setStatus("");
      }
    }
  }

  async function handleAttachUrl(payload: UrlImportSubmitPayload) {
    const clean = payload.url.trim();
    if (!clean) return;
    if (!/^https?:\/\//i.test(clean)) {
      setUrlError("Veuillez saisir une adresse web valide commençant par http:// ou https://");
      return;
    }
    if (attachments.length >= 5) {
      setUrlError("Un message peut contenir au maximum 5 pièces jointes. Retirez des fichiers avant d’en ajouter.");
      return;
    }
    setUrlLoading(true);
    setUrlError("");
    try {
      const attached = await attachUrl(clean, payload.saveToLibrary);
      const nextFiles = [...attachments, attached];
      setUrlInputValue("");
      setShowUrlModal(false);
      if (attached.youtube_meta?.saved_video_id) {
        void fetchSavedVideos()
          .then((list) => setSavedVideosCount(list.length))
          .catch(() => undefined);
      }

      if (payload.action === "attach_only") {
        setAttachments(nextFiles);
        if (payload.openTranscriptAfterImport) {
          setAutoOpenTranscriptId(attached.id);
        }
        return;
      }

      const detectedYoutube =
        isYoutubeUrl(clean) ||
        attached.filename.startsWith("🎬") ||
        attached.mime_type.includes("youtube");
      const prompt = buildYoutubeActionPrompt(payload.action, attached.filename, {
        customPrompt: payload.customPrompt,
        isYoutube: detectedYoutube,
      });

      if (working || isCurrentStreaming) {
        setAttachments(nextFiles);
        setDraft(prompt);
        return;
      }

      if (attached.youtube_meta?.saved_video_id) {
        pendingVideoSummarySaveRef.current = {
          savedVideoId: attached.youtube_meta.saved_video_id,
          action: payload.action,
          prompt,
        };
      }
      void send(
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        prompt,
        nextFiles,
      );
    } catch (err) {
      setUrlError(errorMessage(err));
    } finally {
      setUrlLoading(false);
    }
  }

  function handleYoutubeTranscriptAction(attachment: Attachment, action: YoutubeTranscriptAction) {
    const prompt = buildYoutubeActionPrompt(action, attachment.filename, { isYoutube: true });
    if (attachment.youtube_meta?.saved_video_id) {
      pendingVideoSummarySaveRef.current = {
        savedVideoId: attachment.youtube_meta.saved_video_id,
        action,
        prompt,
      };
    }
    const isPending = attachments.some(item => item.id === attachment.id);
    void send(
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      prompt,
      isPending ? attachments : [],
    );
  }

  async function handleOpenDeepSearchReport(msg: Message) {
    if (msg.deep_search_report_id) {
      setDeepSearchModalQuestion("");
      setDeepSearchModalTab("reports");
      setDeepSearchModalReportId(msg.deep_search_report_id);
      setDeepSearchModalOpen(true);
      return;
    }
    try {
      const rep = await createReportFromMessage(msg.id);
      msg.deep_search_report_id = rep.id;
      setDeepSearchModalQuestion("");
      setDeepSearchModalTab("reports");
      setDeepSearchModalReportId(rep.id);
      setDeepSearchModalOpen(true);
    } catch (err) {
      console.error("Erreur génération rapport:", err);
      setDeepSearchModalQuestion("");
      setDeepSearchModalTab("reports");
      setDeepSearchModalReportId(null);
      setDeepSearchModalOpen(true);
    }
  }

  async function handleOpenLearnReport(msg: Message) {
    if (msg.learn_report_id) {
      setLearnModalQuestion("");
      setLearnModalOpen(true);
      return;
    }
    try {
      const rep = await createLearnReportFromMessage(msg.id);
      msg.learn_report_id = rep.id;
      setLearnModalQuestion("");
      setLearnModalOpen(true);
    } catch (err) {
      console.error("Erreur génération cours:", err);
      setLearnModalQuestion("");
      setLearnModalOpen(true);
    }
  }

  function appendResearchActivity(messageId: string, event: ResearchActivity) {
    setResearchRuns(old => {
      const run = old[messageId];
      if (!run || run.state !== "running") return old;
      return { ...old, [messageId]: { ...run, events: [...run.events, event].slice(-600) } };
    });
  }

  async function send(
    event?: FormEvent,
    customDeepSearchQueries?: string[],
    customLearnQueries?: string[],
    customDetailLevel?: number,
    customStageModels?: StageModelsConfig,
    customModel?: string,
    interactionId?: string,
    planFeedback?: string,
    overrideText?: string,
    overrideFiles?: Attachment[],
    forceCodeMode?: boolean,
    bypassQaCache?: boolean,
    forceQaId?: string,
  ) {
    event?.preventDefault();
    if (!config) return;

    const files = overrideFiles !== undefined ? overrideFiles : attachments;
    let text = (
      overrideText !== undefined
        ? overrideText
        : (
            draft.trim()
            || (customDeepSearchQueries ? deepSearchModalQuestion : "")
            || (customLearnQueries ? learnModalQuestion : "")
          )
    ).trim();

    if (!text && files.length > 0) {
      const hasVision = files.some(a => a.analysis_mode === "vision");
      text = hasVision
        ? "Merci d'analyser en détail cette image : décris précisément ce qu'elle montre, ses éléments remarquables et partage tes observations pour que nous puissions en discuter."
        : "Merci d'analyser ce document : résume son contenu de façon claire et structurée et dégage les points clés pour que nous puissions en discuter.";
    }
    if (customDeepSearchQueries && !text && customDeepSearchQueries.length > 0) {
      text = customDeepSearchQueries[0].trim();
    }
    if (customLearnQueries && !text && customLearnQueries.length > 0) {
      text = customLearnQueries[0].trim();
    }
    if (isCurrentStreaming) {
      if (customDeepSearchQueries || customLearnQueries) {
        stopCurrentStream();
        await new Promise((r) => setTimeout(r, 120));
      } else {
        return;
      }
    }
    if (working) {
      if (customDeepSearchQueries || customLearnQueries) {
        throw new Error("Une opération est déjà en cours. Veuillez patienter un instant avant de lancer.");
      }
      return;
    }
    if (!config.features.chat) return;
    if (needsVision) {
      if (customDeepSearchQueries || customLearnQueries) {
        throw new Error("Le modèle sélectionné ne prend pas en charge les images jointes.");
      }
      return;
    }
    if (!text && files.length === 0) return;

    const useDeepSearch = deepSearch && config.features.web_search;
    if (useDeepSearch && !customDeepSearchQueries) {
      setDeepSearchModalQuestion(text);
      setDeepSearchModalTab("plan");
      setDeepSearchModalReportId(null);
      setDeepSearchModalOpen(true);
      return;
    }

    const useLearnMode = learnMode && config.features.web_search;
    if (useLearnMode && !customLearnQueries) {
      setLearnModalQuestion(text);
      setLearnModalOpen(true);
      return;
    }

    const messageSkillIds = extractMentionedSkillIds(text, skills);
    const controller = new AbortController();
    setPendingQaPrompt(null);
    if (
      activeVisualDocs.length > 0
      && !bypassQaCache
      && !forceQaId
      && !useDeepSearch
      && !useLearnMode
      && !multiAgentActive
      && !forceCodeMode
      && !codeMode
      && files.length === 0
      && text.length >= 6
    ) {
      setStatus("Vérification des questions déjà posées sur le document…");
      try {
        const matches = await searchVisualDocQas(activeVisualDocs[0].id, text, 1, 0.55, true);
        if (matches.length > 0) {
          setStatus("");
          setPendingQaPrompt({ question: text, match: matches[0] });
          return;
        }
      } catch {
        // Repli silencieux vers la génération IA normale
      }
      setStatus("");
    }
    setBusy("send"); setError(""); setStatus("Connexion au modèle…"); setDraft(""); setAttachments([]); setAtBottom(true);
    setMentionQuery(null);
    setSlashQuery(null);
    let activeId = conversation?.id;
    let persisted = false;
    let assistantId = "";
    try {
      if (!activeId) {
        const postData: Record<string, unknown> = { model };
        if (activeTopicSpaceId) postData.topic_space_id = activeTopicSpaceId;
        if (pendingCreativity !== null) postData.creativity = pendingCreativity;
        if (pendingSamplingParams !== null) postData.sampling_params = pendingSamplingParams;
        if (pendingVisualDocs.length > 0) {
          postData.visual_doc_ids = pendingVisualDocs.map(d => d.id);
          postData.title = pendingVisualDocs[0].title;
        }
        const created = await api<Conversation>("/conversations", { method: "POST", body: JSON.stringify(postData), signal: controller.signal });
        activeId = created.id;
        conversationIdRef.current = activeId;
        setConversation({ ...created, messages: created.messages ?? [] });
        if (pendingVisualDocs.length > 0) setPendingVisualDocs([]);
      }
      streamControllersRef.current.set(activeId, controller);
      setStreamingConversationIds(old => (old.includes(activeId!) ? old : [...old, activeId!]));

      const isAutoWeb = !useDeepSearch && !useLearnMode && effectiveWebMode === "auto";
      const isAlwaysWeb = !useDeepSearch && !useLearnMode && effectiveWebMode === "always";
      const useCodeMode = forceCodeMode ?? codeMode;
      const currentCanvasFiles =
        (canvasOpen && liveCanvasFilesRef.current.length > 0
          ? liveCanvasFilesRef.current
          : null) ??
        mergedCanvasAiFiles;
      const canvasFilesPayload =
        (useCodeMode || canvasOpen) && currentCanvasFiles.length > 0
          ? currentCanvasFiles.slice(0, 60).map(file => ({
              path: file.path,
              language: file.language || "text",
              content: file.content,
            }))
          : undefined;
      if (useCodeMode) {
        if (!canvasOpen) {
          setCanvasImportedApp(null);
          setCanvasMessageId(null);
        }
        setContextOpen(false);
        setSkillsOpen(false);
        setCanvasOpen(true);
      }
      let accumulatedText = "";
      let liveTtsPlayer: PipelinedTtsPlayer | null = null;
      const openedToolActionKeys = new Set<string>();
      await streamMessage(
        activeId,
        {
          content: text,
          model: customModel || model,
          web_search: isAlwaysWeb,
          auto_web_search: isAutoWeb,
          web_search_mode: effectiveWebMode,
          deep_search: useDeepSearch,
          deep_search_queries: customDeepSearchQueries,
          learn_mode: useLearnMode,
          learn_mode_queries: customLearnQueries,
          detail_level: customDetailLevel,
          stage_models: customStageModels || (useLearnMode ? learnModeStageModels : undefined),
          code_mode: useCodeMode,
          finance_mode: financeMode,
          multi_agent: multiAgentActive,
          multi_agent_config:
            multiAgentActive && multiAgentConfig
              ? {
                  ...multiAgentConfig,
                  agents:
                    multiAgentConfig.use_selected_model !== false && model
                      ? multiAgentConfig.agents.map((ag) => ({ ...ag, model }))
                      : multiAgentConfig.agents,
                  use_selected_model: multiAgentConfig.use_selected_model ?? true,
                }
              : undefined,
          attachment_ids: files.map(item => item.id),
          skill_ids: messageSkillIds,
          visual_doc_ids: activeVisualDocs.length > 0 ? activeVisualDocs.map(d => d.id) : undefined,
          interaction_id: interactionId,
          plan_feedback: planFeedback,
          auto_memory_enabled: autoMemoryActive,
          followup_questions: followupQuestionsEnabled,
          creativity: conversation ? conversation.creativity : pendingCreativity,
          sampling_params: conversation ? conversation.sampling_params : pendingSamplingParams,
          canvas_files: canvasFilesPayload,
          bypass_qa_cache: bypassQaCache || undefined,
          force_qa_id: forceQaId || undefined,
        },
        controller.signal,
        event => {
          if (event.type === "meta") {
            persisted = true; assistantId = event.data.assistant_message_id;
            if (useDeepSearch) setResearchRuns(old => ({ ...old, [assistantId]: { events: [], state: "running" } }));
            const empty: Message = { id: assistantId, role: "assistant", content: "", created_at: new Date().toISOString(), attachments: [], sources: [] };
            streamingDeltasRef.current.set(activeId!, {
              assistantId,
              userMessage: event.data.user_message,
              text: "",
              thought: "",
              status: useCodeMode ? "Canvas Code · Architecture du projet…" : "Le modèle réfléchit…",
            });
            if (conversationIdRef.current === activeId) {
              setStreamingId(assistantId);
              if (useCodeMode) setCanvasMessageId(assistantId);
              setConversation(old => (old && old.id === activeId ? { ...old, messages: [...(old.messages ?? []), event.data.user_message, empty] } : old));
              setStatus(useCodeMode ? "Canvas Code · Architecture du projet…" : "Le modèle réfléchit…");
              const shouldStreamVoice =
                (autoReadEnabledRef.current || (focusDiscussionOpenRef.current && focusAutoReadRef.current))
                && !voiceFullscreenOpenRef.current
                && Boolean(config?.features?.tts);
              if (shouldStreamVoice) {
                liveTtsPlayer = createStreamingTtsPlayer(assistantId);
              }
            }
          } else if (event.type === "status") {
            if (useDeepSearch) appendResearchActivity(assistantId, { kind: "stage", timestamp: new Date().toISOString(), message: event.data.message });
            const inProgress = streamingDeltasRef.current.get(activeId!);
            if (inProgress) inProgress.status = event.data.message;
            if (conversationIdRef.current === activeId) setStatus(event.data.message);
          } else if (event.type === "thought") {
            const inProgress = streamingDeltasRef.current.get(activeId!);
            if (inProgress) {
              inProgress.thought = (inProgress.thought || "") + event.data.text;
            }
            if (conversationIdRef.current === activeId) {
              setConversation(old => (old && old.id === activeId ? {
                ...old,
                messages: (old.messages ?? []).map(item =>
                  item.id === assistantId ? { ...item, thought: (item.thought || "") + event.data.text } : item
                )
              } : old));
            }
            if (useDeepSearch) {
              const rawT = (event.data.text || "").trim();
              const cleanT = rawT.replace(/^[#*•\s]+/, "").trim();
              if (cleanT && cleanT.length > 5) {
                appendResearchActivity(assistantId, {
                  kind: "stage",
                  timestamp: new Date().toISOString(),
                  message: cleanT.length > 200 ? cleanT.slice(0, 197) + "…" : cleanT,
                });
              }
            }
          } else if (event.type === "research_activity") {
            if (useDeepSearch) appendResearchActivity(assistantId, event.data);
          } else if (event.type === "tool_action") {
            const act = event.data;
            const dedupeKey = act.id || `${act.studio}:${act.resource_id ?? ""}:${act.tab ?? ""}:${act.prompt ?? ""}`;
            if (act.studio === "presentations" && act.action === "created_plan") {
              setPresentationsCount(c => c + 1);
            } else if (act.studio === "components" && act.action === "created") {
              void fetchDynamicComponents()
                .then(res => setDynamicComponentsList(res.components))
                .catch(() => undefined);
            } else if (
              act.studio === "videos"
              && (
                act.action === "imported"
                || act.action === "subscribed"
                || act.action === "refreshed"
                || act.action === "backfilled"
              )
            ) {
              void fetchSavedVideos()
                .then(list => setSavedVideosCount(list.length))
                .catch(() => undefined);
            } else if (act.studio === "visual_docs" && act.action === "attached" && conversationIdRef.current === activeId) {
              void api<Conversation>(`/conversations/${activeId}`)
                .then(fresh => {
                  if (conversationIdRef.current === activeId) {
                    setConversation(old => (old ? { ...old, visual_docs: fresh.visual_docs ?? old.visual_docs } : fresh));
                  }
                })
                .catch(() => undefined);
            }
            if (
              conversationIdRef.current === activeId
              && act.auto_open !== false
              && !openedToolActionKeys.has(dedupeKey)
            ) {
              openedToolActionKeys.add(dedupeKey);
              executeChatToolAction(act);
            }
          } else if (event.type === "delta") {
            const inProgress = streamingDeltasRef.current.get(activeId!);
            if (inProgress) {
              inProgress.text += event.data.text;
              inProgress.status = "";
            }
            accumulatedText += event.data.text;
            if (conversationIdRef.current === activeId) {
              setStatus("");
              if (!canvasOpen && (useCodeMode || hasExplicitCanvasFiles(accumulatedText))) {
                setCanvasMessageId(assistantId);
                setContextOpen(false);
                setSkillsOpen(false);
                setCanvasOpen(true);
              }
              setConversation(old => (old && old.id === activeId ? {
                ...old,
                messages: (old.messages ?? []).map(item => item.id === assistantId ? { ...item, content: item.content + event.data.text } : item)
              } : old));
              if (liveTtsPlayer && (autoReadEnabledRef.current || (focusDiscussionOpenRef.current && focusAutoReadRef.current))) {
                liveTtsPlayer.pushDelta(event.data.text);
              }
            }
          } else if (event.type === "done") {
            setResearchRuns(old => old[assistantId] ? { ...old, [assistantId]: { ...old[assistantId], state: "completed" } } : old);
            streamingDeltasRef.current.delete(activeId!);
            const pendingVidSave = pendingVideoSummarySaveRef.current;
            if (pendingVidSave && event.data.message?.content) {
              pendingVideoSummarySaveRef.current = null;
              void updateSavedVideo(pendingVidSave.savedVideoId, {
                summary_markdown: event.data.message.content,
                summary_action: pendingVidSave.action,
                summary_model: customModel || model || "",
                summary_prompt: pendingVidSave.prompt,
              }).catch(() => undefined);
            }
            if (conversationIdRef.current === activeId) {
              if (event.data.qa_cache_hit && event.data.message?.id) {
                setQaCacheHitsByMessageId(prev => ({
                  ...prev,
                  [event.data.message.id]: event.data.qa_cache_hit!,
                }));
              }
              setConversation(old => (old && old.id === activeId ? {
                ...event.data.conversation,
                skills: event.data.conversation.skills ?? old.skills ?? [],
                visual_docs: event.data.conversation.visual_docs ?? old.visual_docs ?? [],
                messages: event.data.conversation.messages ?? (old.messages ?? []).map(item => item.id === assistantId ? event.data.message : item)
              } : old));
              if (liveTtsPlayer) {
                liveTtsPlayer.finish();
                liveTtsPlayer = null;
              } else {
                const shouldAutoSpeak =
                  (autoReadEnabledRef.current || (focusDiscussionOpenRef.current && focusAutoReadRef.current))
                  && !voiceFullscreenOpenRef.current
                  && Boolean(config?.features?.tts)
                  && Boolean(event.data.message?.id)
                  && Boolean(event.data.message?.content);
                if (shouldAutoSpeak) {
                  void speakMessageContent(event.data.message.id, event.data.message.content);
                }
              }
            }
            if (event.data.memories) {
              setMemories(event.data.memories);
            }
            if (event.data.new_memories && event.data.new_memories.length > 0) {
              const count = event.data.new_memories.length;
              const notice = count === 1
                ? `Souvenir retenu : « ${event.data.new_memories[0]} »`
                : `${count} souvenirs retenus en mémoire`;
              setMemoryNotice(notice);
              setTimeout(() => setMemoryNotice(null), 7000);
            }
            if (event.data.topic_space_update) {
              void refreshTopics();
              const tUp = event.data.topic_space_update;
              if (tUp.new_memories && tUp.new_memories.length > 0) {
                const firstFact = tUp.new_memories[0].fact;
                setTopicNotice(`${tUp.icon || "📌"} Mémorisé dans ${tUp.title} : « ${firstFact.slice(0, 55)}${firstFact.length > 55 ? "..." : ""} »`);
                setTimeout(() => setTopicNotice(null), 8000);
              }
            }
          }
        }
      );
      const loaded = await api<Conversation>(`/conversations/${activeId}`);
      if (conversationIdRef.current === activeId) setConversation(loaded);
      await refreshConversations();
      if (activeTopicSpaceId || loaded.topic_space_id) {
        void refreshTopics();
      }
    } catch (err) {
      const aborted = err instanceof DOMException && err.name === "AbortError";
      setResearchRuns(old => old[assistantId]?.state === "running" ? { ...old, [assistantId]: { ...old[assistantId], state: aborted ? "interrupted" : "failed" } } : old);
      if (conversationIdRef.current === activeId) {
        setError(aborted ? "Génération interrompue. Les messages déjà enregistrés restent dans l’historique." : errorMessage(err));
        if (!persisted) { setDraft(text); setAttachments(files); }
      }
      if (activeId) {
        try {
          let fresh = await api<Conversation>(`/conversations/${activeId}`);
          if (persisted && (fresh.messages?.length ?? 0) <= 1) {
            await new Promise(r => setTimeout(r, 2000));
            fresh = await api<Conversation>(`/conversations/${activeId}`);
          }
          if (conversationIdRef.current === activeId) setConversation(fresh);
          await refreshConversations();
        } catch { /* Preserve history */ }
      }
    } finally {
      if (activeId) {
        streamControllersRef.current.delete(activeId);
        setStreamingConversationIds(old => old.filter(id => id !== activeId));
        streamingDeltasRef.current.delete(activeId);
      }
      if (conversationIdRef.current === activeId) {
        setStreamingId(null);
        setBusy(null);
        setStatus("");
        textareaRef.current?.focus();
      }
    }
  }

  async function saveMemory(event: FormEvent) {
    event.preventDefault();
    if (!memoryDraft.trim() || working) return;
    setBusy("memory"); setError("");
    try {
      const saved = await api<Memory>("/memories", { method: "POST", body: JSON.stringify({ content: memoryDraft.trim() }) });
      setMemories(old => [saved, ...old]); setMemoryDraft("");
    } catch (err) { setError(errorMessage(err)); }
    finally { setBusy(null); }
  }

  async function deleteMemory(id: string) {
    if (working) return;
    setBusy("memory"); setError("");
    try { await api(`/memories/${id}`, { method: "DELETE" }); setMemories(old => old.filter(item => item.id !== id)); }
    catch (err) { setError(errorMessage(err)); }
    finally { setBusy(null); }
  }

  async function authenticated(current: AuthUser) {
    setUser(current); setError(""); setBusy("init");
    try {
      await loadWorkspace();
      await loadFamily();
    }
    catch (err) { setError(`Connexion au serveur impossible. ${errorMessage(err)}`); }
    finally { setBusy(null); setAuthReady(true); }
  }

  function invitationAccepted() {
    setResearchRuns({}); setResearchActivityMessageId(null);
    setUser(null); setConfig(null); setConversations([]); setConversation(null); setMemories([]);
    setDraft(""); setAttachments([]); setMemoryDraft(""); setAdminOpen(false); setFamilyModalOpen(false); setSettingsModalOpen(false); setToolsModalOpen(false); setProfileMenuOpen(false);
    window.history.replaceState({}, "", window.location.pathname + window.location.search);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }

  async function handleCrossTabPayload(payload: CrossTabChatPayload) {
    const notify = (label: string) => {
      setMemoryNotice(label);
      setTimeout(() => setMemoryNotice(null), 5000);
    };
    if (payload.kind === "insert_draft") {
      setComposerCollapsed(false);
      setDraft(prev => (payload.append && prev.trim() ? `${prev}\n\n${payload.text}` : payload.text));
      notify(`↗ Reçu depuis ${payload.sourceLabel || "un onglet Studio"}`);
      setTimeout(() => {
        const el = textareaRef.current;
        if (el) {
          el.focus();
          el.style.height = "auto";
          el.style.height = `${Math.min(Math.max(el.scrollHeight, 48), 180)}px`;
        }
      }, 60);
      return;
    }
    if (payload.kind === "attach_to_chat") {
      setComposerCollapsed(false);
      setAttachments(old => (old.length >= 5 || old.some(item => item.id === payload.attachment.id) ? old : [...old, payload.attachment]));
      notify(`↗ Pièce jointe reçue depuis ${payload.sourceLabel || "Mes Vidéos"}`);
      setTimeout(() => textareaRef.current?.focus(), 60);
      return;
    }
    if (payload.kind === "open_finance_report_as_doc") {
      try {
        const vdoc = await ensureVisualDocFromFinanceReport(payload.reportId);
        setConversation(null);
        setPendingVisualDocs([vdoc]);
        setDraft("");
        if (payload.openVoiceFullscreen) {
          setVoiceFullscreenOpen(true);
        } else {
          setComposerCollapsed(false);
          notify(`↗ Rapport financier prêt dans le tchat : « ${vdoc.title} »`);
          setTimeout(() => textareaRef.current?.focus(), 60);
        }
      } catch (err) {
        setError(errorMessage(err));
      }
      return;
    }
    if (payload.kind === "start_chat_with_visual_doc") {
      conversationIdRef.current = null;
      setConversation(null);
      setPendingVisualDocs([payload.doc]);
      if (payload.modelId) setModel(payload.modelId);
      setDraft("");
      if (payload.openVoiceFullscreen) {
        setFocusDiscussionOpen(true);
      } else {
        setComposerCollapsed(false);
        notify(`↗ Document illustré prêt dans le tchat : « ${payload.doc.title} »`);
        setTimeout(() => textareaRef.current?.focus(), 60);
      }
      return;
    }
    if (payload.kind === "open_conversation") {
      await refreshConversations();
      await openConversation(payload.conversationId);
      return;
    }
    if (payload.kind === "launch_deep_search_or_learn") {
      if (payload.mode === "deep_search") {
        await send(undefined, payload.queries, undefined, undefined, undefined, payload.selectedModel, payload.interactionId, payload.planFeedback);
      } else {
        await send(undefined, undefined, payload.queries, undefined, learnModeStageModels, payload.selectedModel, payload.interactionId, payload.planFeedback);
      }
    }
  }

  useCrossTabChatReceiver({
    enabled: Boolean(user),
    onChatPayload: handleCrossTabPayload,
    onRemoteLogout: () => {
      setUser(null); setConfig(null); setConversations([]); setConversation(null); setMemories([]);
      setResearchRuns({}); setResearchActivityMessageId(null);
      setSkills([]); setFamilyInfo(null); setAdminOpen(false); setFamilyModalOpen(false); setSettingsModalOpen(false); setToolsModalOpen(false); setProfileMenuOpen(false);
      setAuthReady(true);
    },
    onCatalogMutated: (domain) => {
      if (domain === "skills") {
        void api<Skill[]>("/skills").then(setSkills).catch(() => undefined);
      } else if (domain === "memories") {
        void api<Memory[]>("/memories").then(setMemories).catch(() => undefined);
      } else if (domain === "conversations") {
        void refreshConversations();
      } else if (domain === "components") {
        void fetchDynamicComponents().then(res => setDynamicComponentsList(res.components)).catch(() => undefined);
      } else if (domain === "videos") {
        void fetchSavedVideos().then(list => setSavedVideosCount(list.length)).catch(() => undefined);
      }
    },
  });

  async function logout() {
    setError("");
    try {
      await api<void>("/auth/logout", { method: "POST" });
    } catch (err) {
      console.error("Logout error", err);
    } finally {
      broadcastCrossTabLogout();
      setUser(null); setConfig(null); setConversations([]); setConversation(null); setMemories([]);
      setResearchRuns({}); setResearchActivityMessageId(null);
      setSkills([]); setFamilyInfo(null); setAdminOpen(false); setFamilyModalOpen(false); setSettingsModalOpen(false); setToolsModalOpen(false); setProfileMenuOpen(false);
      setAuthReady(true);
    }
  }

  function openEditDialog(target: Conversation) {
    setDialog({ type: "rename", conversation: target });
    setRenameValue(target.title);
    setRenameTheme(target.theme?.trim() || "Général");
    setRenameKeywords((target.keywords ?? []).join(", "));
  }

  function toggleKeywordFilter(kw: string) {
    const clean = kw.trim().replace(/^#+/, "");
    setSelectedKeyword(old => (old.toLocaleLowerCase("fr") === clean.toLocaleLowerCase("fr") ? "" : clean));
  }

  function toggleThemeCollapse(label: string) {
    setCollapsedThemes(old => ({ ...old, [label]: !old[label] }));
  }

  function toggleSpaceCollapse(label: string) {
    setCollapsedSpaces(old => ({ ...old, [label]: !old[label] }));
  }

  async function classifyConversation(id: string, updateTitle = true) {
    if (working) return;
    setBusy("classify"); setError("");
    try {
      const updated = await api<Conversation>(`/conversations/${id}/classify`, {
        method: "POST",
        body: JSON.stringify({ update_title: updateTitle }),
      });
      if (conversation?.id === id) {
        setConversation(old => old ? { ...old, ...updated, messages: updated.messages ?? old.messages } : updated);
      }
      if (dialog?.conversation.id === id) {
        if (updateTitle) setRenameValue(updated.title);
        setRenameTheme(updated.theme?.trim() || "Général");
        setRenameKeywords((updated.keywords ?? []).join(", "));
      }
      await refreshConversations();
    } catch (err) { setError(errorMessage(err)); }
    finally { setBusy(null); }
  }

  async function classifyAllConversations() {
    if (working) return;
    setBusy("classify-all"); setError("");
    try {
      const updatedList = await api<Conversation[]>("/conversations/classify-all?force=true", { method: "POST" });
      setConversations(updatedList);
      if (conversation) {
        const match = updatedList.find(item => item.id === conversation.id);
        if (match) {
          setConversation(old => old ? { ...old, title: match.title, theme: match.theme, keywords: match.keywords } : old);
        }
      }
    } catch (err) { setError(errorMessage(err)); }
    finally { setBusy(null); }
  }

  async function togglePinConversation(target: Conversation) {
    if (working) return;
    const nextPinned = !Boolean(target.is_pinned);
    setError("");
    try {
      const updated = await api<Conversation>(`/conversations/${target.id}`, {
        method: "PATCH",
        body: JSON.stringify({ is_pinned: nextPinned }),
      });
      setConversations(prev =>
        prev.map(item => (item.id === target.id ? { ...item, is_pinned: Boolean(updated.is_pinned) } : item)),
      );
      if (conversation?.id === target.id) {
        setConversation(old => (old ? { ...old, is_pinned: Boolean(updated.is_pinned) } : old));
      }
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function submitDialog(event: FormEvent) {
    event.preventDefault();
    if (!dialog || working || (dialog.type === "rename" && !renameValue.trim())) return;
    setBusy("edit"); setError("");
    try {
      const id = dialog.conversation.id;
      if (dialog.type === "delete") {
        await api(`/conversations/${id}`, { method: "DELETE" });
        if (conversation?.id === id) { setConversation(null); setDraft(""); setAttachments([]); }
      } else {
        const parsedKeywords = renameKeywords
          .split(/[,;]+/)
          .map(k => k.trim().replace(/^#+/, ""))
          .filter(Boolean)
          .slice(0, 5);
        const updated = await api<Conversation>(`/conversations/${id}`, {
          method: "PATCH",
          body: JSON.stringify({
            title: renameValue.trim(),
            theme: renameTheme.trim() || "Général",
            keywords: parsedKeywords,
          }),
        });
        if (conversation?.id === id) setConversation(old => old ? { ...old, ...updated, messages: updated.messages ?? old.messages } : updated);
      }
      await refreshConversations(); setDialog(null);
    } catch (err) { setError(errorMessage(err)); }
    finally { setBusy(null); }
  }

  function composerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (slashQuery !== null && filteredSlashCommands.length > 0) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setSlashIndex(i => (i + 1) % filteredSlashCommands.length);
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setSlashIndex(i => (i - 1 + filteredSlashCommands.length) % filteredSlashCommands.length);
        return;
      }
      if (event.key === "Tab") {
        event.preventDefault();
        applySlashCommand(filteredSlashCommands[slashIndex]);
        return;
      }
      if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
        const picked = filteredSlashCommands[slashIndex];
        if (slashQuery.toLowerCase() !== picked.command.toLowerCase()) {
          event.preventDefault();
          applySlashCommand(picked);
          return;
        }
        if (picked.directOpenWhenEmpty) {
          event.preventDefault();
          setDraft("");
          setSlashQuery(null);
          executeChatToolAction({
            studio: picked.studio,
            action: "open",
            title: picked.label,
            tab: picked.defaultTab ?? null,
            kind: picked.defaultKind ?? null,
            auto_open: true,
          });
          return;
        }
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setSlashQuery(null);
        return;
      }
    }
    if (mentionQuery !== null && filteredMentionSkills.length > 0) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setMentionIndex(i => (i + 1) % filteredMentionSkills.length);
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setMentionIndex(i => (i - 1 + filteredMentionSkills.length) % filteredMentionSkills.length);
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        insertMention(filteredMentionSkills[mentionIndex]);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setMentionQuery(null);
        return;
      }
    }
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (isCurrentStreaming) {
        setStatus("Réponse en cours dans cette discussion… Cliquez sur Arrêter ou patientez avant d’envoyer.");
        return;
      }
      void send();
    }
  }

  if (!authReady) return <div className="auth-loading" role="status"><LoaderCircle className="spin" size={20} />Vérification de la session…</div>;
  if (invitationToken || !user) return (
    <>
      <LanHttpsSwitchButton httpsPort={config?.jarvis?.https_port} variant="floating" />
      <AuthPanel invitationToken={invitationToken} serviceError={authError} onAuthenticated={authenticated} onRegistration={invitationAccepted} />
    </>
  );

  const effectiveCreativity = conversation ? (conversation.creativity ?? null) : pendingCreativity;
  const effectiveSampling = conversation ? (conversation.sampling_params ?? null) : pendingSamplingParams;
  const reasoningCaps = getReasoningCapabilities(model, currentModelInfo);
  const effectiveReasoningEffort = readReasoningEffort(effectiveSampling);
  const inheritedReasoningEffort =
    (conversation?.skills ?? [])
      .map(s => readReasoningEffort(s.sampling_params))
      .find(effort => effort !== null) ?? null;
  const commitReasoningEffort = (nextEffort: ReasoningEffortLevel | null) => {
    const nextParams = applyReasoningEffort(effectiveSampling, nextEffort, reasoningCaps.paramField);
    void updateConversationCreativity(effectiveCreativity, nextParams);
  };
  const chatBadge = formatCreativityBadge(effectiveCreativity, effectiveSampling);
  const skillWithCreativity = (conversation?.skills ?? []).find(
    s => s.creativity !== null && s.creativity !== undefined || (s.sampling_params && Object.values(s.sampling_params).some(v => v !== null && v !== undefined))
  );
  const inheritedSkillBadge = !chatBadge && skillWithCreativity
    ? `${skillWithCreativity.name} (${formatCreativityBadge(skillWithCreativity.creativity, skillWithCreativity.sampling_params)})`
    : null;

  return <div className="app-shell">
    <a className="skip-link" href="#composer" onClick={() => expandComposer(true)}>Aller au message</a>
    {sidebarOpen && <button className="sidebar-overlay" type="button" aria-label="Fermer le menu" onClick={() => setSidebarOpen(false)} />}
    <aside className={`sidebar ${sidebarOpen ? "is-open" : ""}`} aria-label="Conversations">
      <div className="brand"><BrandMark small /><span>monClair<span className="brand-dot">.</span></span><IconButton label="Fermer le menu" className="mobile-only" onClick={() => setSidebarOpen(false)}><PanelLeftClose size={18} /></IconButton></div>
      <button type="button" className="new-chat" onClick={() => void newConversation()} disabled={working}><Plus size={18} /><span>Nouvelle conversation</span><kbd>+</kbd></button>
      <label className="search-field">
        <Search size={16} />
        <input
          value={query}
          onChange={event => setQuery(event.target.value)}
          placeholder="Titre, #mot-clé ou thème…"
          aria-label="Rechercher par titre, mot-clé ou thème"
        />
        {hasActiveFilter ? (
          <button
            type="button"
            className="search-clear"
            onClick={() => { setQuery(""); setSelectedKeyword(""); setSelectedTheme(""); }}
            aria-label="Effacer les filtres de recherche"
            title="Effacer les filtres"
          >
            <X size={13} />
          </button>
        ) : (
          <kbd>⌕</kbd>
        )}
      </label>

      {topKeywords.length > 0 && (
        <div className="sidebar-keywords-bar" aria-label="Filtrer par mot-clé">
          {selectedTheme && (
            <button
              type="button"
              className={`keyword-filter-chip is-theme is-active tone-${themeTone(selectedTheme)}`}
              onClick={() => setSelectedTheme("")}
              title="Retirer le filtre de thème"
            >
              <span>{selectedTheme}</span>
              <X size={11} />
            </button>
          )}
          {topKeywords.map(item => {
            const active = selectedKeyword.toLocaleLowerCase("fr") === item.label.toLocaleLowerCase("fr");
            return (
              <button
                key={item.label}
                type="button"
                className={`keyword-filter-chip ${active ? "is-active" : ""}`}
                onClick={() => toggleKeywordFilter(item.label)}
                title={`Filtrer par le mot-clé #${item.label} (${item.count})`}
              >
                <span>#{item.label}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Mes Espaces Thématiques */}
      <div className="sidebar-topics-section" aria-label="Mes espaces thématiques">
        <div className="sidebar-topics-header">
          <span className="sidebar-topics-title">
            <Compass size={13} />
            <span>MES ESPACES</span>
            {topics.length > 0 && <span className="sidebar-topics-count">· {topics.length}</span>}
          </span>
          <button
            type="button"
            className="sidebar-topics-add-btn"
            onClick={() => {
              setTopicModalId(null);
              setTopicModalOpen(true);
            }}
            title="Créer un nouvel espace thématique (Espagnol, Projet...)"
            aria-label="Créer un espace"
          >
            <Plus size={14} />
          </button>
        </div>

        {topics.length > 0 ? (
          <div className="sidebar-topics-list">
            {topics.map(t => {
              const isActive = conversation?.topic_space_id === t.id || activeTopicSpaceId === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  className={`sidebar-topic-item ${isActive ? "is-active" : ""}`}
                  onClick={() => {
                    setTopicModalId(t.id);
                    setTopicModalOpen(true);
                  }}
                  title={`Ouvrir l'espace « ${t.title} »`}
                >
                  <span className="sidebar-topic-icon">{t.icon || "📌"}</span>
                  <span className="sidebar-topic-name">{t.title}</span>
                  <span className={`sidebar-topic-type-tag type-${t.topic_type}`}>
                    {t.topic_type === "learning" ? "Apprendre" : t.topic_type === "project" ? "Projet" : t.topic_type === "interest" ? "Intérêt" : "Dossier"}
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <button
            type="button"
            className="sidebar-topic-empty-prompt"
            onClick={() => {
              setTopicModalId(null);
              setTopicModalOpen(true);
            }}
          >
            <Sparkles size={12} />
            <span>Créer un espace (Espagnol, Projet...)</span>
          </button>
        )}
      </div>

      <div className="history-header">
        <span>VOTRE ESPACE · {filteredConversations.length}</span>
        <div className="history-header-controls">
          {conversations.length > 0 && (
            <button
              type="button"
              className="history-autoclassify-btn"
              disabled={working || isOffline}
              onClick={() => void classifyAllConversations()}
              title={isOffline ? OFFLINE_DISABLED_REASON : "Générer automatiquement les titres, thèmes et mots-clés manquants (Mistral Small)"}
              aria-label="Classer automatiquement les discussions"
            >
              {busy === "classify-all" ? <LoaderCircle size={12} className="spin" /> : <WandSparkles size={12} />}
            </button>
          )}
          <div className="history-view-toggle" role="group" aria-label="Mode de regroupement">
            <button
              type="button"
              className={groupMode === "date" ? "is-active" : ""}
              aria-pressed={groupMode === "date"}
              onClick={() => setGroupMode("date")}
            >
              Date
            </button>
            <button
              type="button"
              className={groupMode === "theme" ? "is-active" : ""}
              aria-pressed={groupMode === "theme"}
              onClick={() => setGroupMode("theme")}
            >
              Thèmes
            </button>
            <button
              type="button"
              className={groupMode === "space" ? "is-active" : ""}
              aria-pressed={groupMode === "space"}
              onClick={() => setGroupMode("space")}
              title="Regrouper les discussions par Espace thématique"
            >
              Espaces
            </button>
          </div>
        </div>
      </div>
      <nav className="history-list" aria-label="Historique des conversations">
        {busy === "init" ? <p className="history-empty"><LoaderCircle className="spin" size={16} /> Chargement de l’historique…</p> : groups.length ? groups.map(group => {
          const isThemeCollapsed = groupMode === "theme" && Boolean(collapsedThemes[group.label]);
          const isSpaceCollapsed = groupMode === "space" && Boolean(collapsedSpaces[group.label]);
          const isCollapsed = isThemeCollapsed || isSpaceCollapsed;
          const tone = groupMode === "theme" ? themeTone(group.label) : "general";
          return (
            <div key={group.label} className={`history-group ${groupMode === "theme" ? "is-theme-group" : groupMode === "space" ? "is-space-group" : ""}`}>
              {groupMode === "theme" ? (
                <button
                  type="button"
                  className={`history-theme-header tone-${tone}`}
                  onClick={() => toggleThemeCollapse(group.label)}
                  aria-expanded={!isCollapsed}
                >
                  <span className={`theme-dot tone-${tone}`} />
                  <span className="history-theme-title">{group.label}</span>
                  <span className="history-theme-count">{group.items.length}</span>
                  {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                </button>
              ) : groupMode === "space" ? (
                <div
                  className="history-space-header"
                  onClick={() => toggleSpaceCollapse(group.label)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={e => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      toggleSpaceCollapse(group.label);
                    }
                  }}
                  aria-expanded={!isCollapsed}
                >
                  <span className="history-space-icon">{group.icon || "📁"}</span>
                  <span className="history-space-title">{group.label}</span>
                  <span className="history-space-count">{group.items.length}</span>
                  {group.topicId && (
                    <div className="history-space-actions" onClick={e => e.stopPropagation()}>
                      <button
                        type="button"
                        className="history-space-action-btn"
                        title="Ouvrir le tableau de bord de l'espace"
                        onClick={() => {
                          setTopicModalId(group.topicId!);
                          setTopicModalOpen(true);
                        }}
                      >
                        <Sparkles size={11} />
                      </button>
                      <button
                        type="button"
                        className="history-space-action-btn"
                        title="Nouvelle discussion dans cet espace"
                        onClick={() => void newConversation(group.topicId)}
                      >
                        <Plus size={11} />
                      </button>
                    </div>
                  )}
                  {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                </div>
              ) : (
                <h2>{group.label}</h2>
              )}
              {!isCollapsed && group.items.map(item => {
                const itemTheme = item.theme?.trim() || "";
                const itemKeywords = (item.keywords ?? []).slice(0, 3);
                const itemTopic = item.topic_space_id ? topics.find(t => t.id === item.topic_space_id) : null;
                return (
                  <div key={item.id} className={`history-item ${conversation?.id === item.id ? "is-active" : ""} ${item.is_pinned ? "is-pinned" : ""}`}>
                    <div className="history-item-main">
                      <button type="button" className="history-select" disabled={busy === "switch"} onClick={() => void openConversation(item.id)}>
                        {item.is_pinned ? <Pin size={14} className="history-pin-glyph" /> : <MessageCircle size={15} />}
                        <span>{item.title}</span>
                        {streamingConversationIds.includes(item.id) && (
                          <span title="Réponse en cours…">
                            <LoaderCircle size={12} className="spin history-streaming-icon" />
                          </span>
                        )}
                      </button>
                      {(itemKeywords.length > 0 || (groupMode === "date" && itemTheme) || (groupMode !== "space" && itemTopic)) && (
                        <div className="history-item-meta">
                          {groupMode !== "space" && itemTopic && (
                            <button
                              type="button"
                              className="history-space-badge"
                              onClick={() => {
                                setTopicModalId(itemTopic.id);
                                setTopicModalOpen(true);
                              }}
                              title={`Espace : ${itemTopic.title} (cliquer pour ouvrir)`}
                            >
                              <span>{itemTopic.icon || "📌"}</span>
                              <span>{itemTopic.title}</span>
                            </button>
                          )}
                          {groupMode === "date" && itemTheme && (
                            <button
                              type="button"
                              className={`history-theme-badge tone-${themeTone(itemTheme)}`}
                              onClick={() => {
                                setGroupMode("theme");
                                setSelectedTheme(old => (old === itemTheme ? "" : itemTheme));
                              }}
                              title={`Regrouper ou filtrer par le thème « ${itemTheme} »`}
                            >
                              {itemTheme}
                            </button>
                          )}
                          {itemKeywords.map(kw => {
                            const kwActive = selectedKeyword.toLocaleLowerCase("fr") === kw.toLocaleLowerCase("fr");
                            return (
                              <button
                                key={kw}
                                type="button"
                                className={`history-keyword-pill ${kwActive ? "is-active" : ""}`}
                                onClick={() => toggleKeywordFilter(kw)}
                                title={`Chercher les discussions avec #${kw}`}
                              >
                                #{kw}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                    <div className="history-tools">
                      <IconButton
                        label={item.is_pinned ? `Désépingler « ${item.title} »` : `Épingler « ${item.title} »`}
                        className={item.is_pinned ? "history-pin-btn is-pinned" : "history-pin-btn"}
                        disabled={working}
                        onClick={() => void togglePinConversation(item)}
                      >
                        <Pin size={13} />
                      </IconButton>
                      <IconButton label={`Modifier « ${item.title} »`} disabled={working} onClick={() => openEditDialog(item)}><Pencil size={13} /></IconButton>
                      <IconButton label={`Supprimer « ${item.title} »`} disabled={working} onClick={() => setDialog({ type: "delete", conversation: item })}><Trash2 size={13} /></IconButton>
                    </div>
                  </div>
                );
              })}
            </div>
          );
        }) : <div className="history-empty"><MessageCircle size={20} /><p>{hasActiveFilter ? "Aucune discussion ne correspond à ce filtre." : "Une idée, une question…\nVotre historique commence ici."}</p></div>}
      </nav>
      <div className="sidebar-bottom">
        {(() => {
          const sidebarCreativity = conversation ? (conversation.creativity ?? null) : pendingCreativity;
          const sidebarSampling = conversation ? (conversation.sampling_params ?? null) : pendingSamplingParams;
          const hasOverrides = Boolean(
            sidebarSampling && Object.values(sidebarSampling).some(v => v !== null && v !== undefined && v !== ""),
          );
          const skillCreat = (conversation?.skills ?? []).find(
            s => s.creativity !== null && s.creativity !== undefined,
          );
          return (
            <SidebarCreativityPotentiometer
              creativity={sidebarCreativity}
              inheritedCreativity={skillCreat?.creativity ?? null}
              inheritedSkillName={skillCreat?.name ?? null}
              hasSamplingOverrides={hasOverrides}
              supportsReasoning={reasoningCaps.supported}
              reasoningEffort={effectiveReasoningEffort}
              inheritedReasoningEffort={inheritedReasoningEffort}
              isMandatoryReasoning={reasoningCaps.isMandatory}
              disabled={working}
              onCommitCreativity={nextVal => {
                if (nextVal === null) {
                  void updateConversationCreativity(null, null);
                } else {
                  void updateConversationCreativity(nextVal, sidebarSampling);
                }
              }}
              onCommitReasoningEffort={commitReasoningEffort}
              onOpenDetails={() => {
                setContextOpen(false);
                setSkillsOpen(false);
                setCreativityOpen(true);
                setSidebarOpen(false);
              }}
            />
          );
        })()}
        <div className="profile">
          <div
            className="profile-main"
            onClick={() => setFamilyModalOpen(true)}
            onKeyDown={(e) => {
              if (e.code === "Enter" || e.code === "Space") {
                e.preventDefault();
                setFamilyModalOpen(true);
              }
            }}
            title="Gérer le groupe familial ou basculer"
            role="button"
            tabIndex={0}
          >
            <span className="avatar">{user.username[0].toLocaleUpperCase("fr")}</span>
            <span className="profile-user">
              <strong>{user.username}</strong>
              <small>
                {familyInfo?.name ? (
                  <span className="family-sub-link"><Users size={11} /> {familyInfo.name}</span>
                ) : (
                  <><span className="connection-dot" /> Compte sécurisé</>
                )}
              </small>
            </span>
          </div>
          <div className="profile-actions">
            <IconButton label="Paramètres & Prompt général" onClick={() => setSettingsModalOpen(true)}>
              <Settings size={15} />
            </IconButton>
            {user.is_admin && (
              <IconButton label="Quitter proprement l’application (sauvegarder les BDDs)" onClick={() => setQuitAppModalOpen(true)} className="profile-logout-btn">
                <Power size={15} />
              </IconButton>
            )}
            <IconButton label="Se déconnecter (retour au login)" onClick={() => void logout()} className="profile-logout-btn">
              <LogOut size={15} />
            </IconButton>
          </div>
        </div>
      </div>
    </aside>

    <main className="main-panel">
      <header className="topbar">
        <div className="topbar-left">
          <IconButton label="Ouvrir le menu" className="mobile-only" onClick={() => setSidebarOpen(true)}><Menu size={21} /></IconButton>
          <div className="model-select-wrap"><button type="button" className="model-selector-btn" onClick={() => setModelModalOpen(true)} disabled={!config || working} title="Changer de modèle IA (voir tous les modèles, prix, contexte, vision)" aria-label="Changer de modèle IA"><span className="model-indicator" />{isFavorite(model) && <span className="model-topbar-pill favorite" title="Modèle favori"><Star size={11} fill="currentColor" /></span>}<span className="model-current-name">{currentModelInfo?.name || model || "Modèle IA"}</span>{currentModelInfo?.vision && <span className="model-topbar-pill vision" title="Modèle multimodal avec vision (images acceptées)"><Eye size={11} /><span>Vision</span></span>}{currentModelPriceTag && <span className={`model-topbar-pill price ${currentModelPriceTag === "Gratuit" ? "is-free" : ""}`}>{currentModelPriceTag}</span>}<ChevronDown size={14} className="model-chevron" /></button></div>
        </div>
        <div className="topbar-right">
          <SpatialCommandTrigger onOpen={() => setCommandPaletteOpen(true)} />
          {/* Compétences & Boîte à outils (actions primaires 1-clic) */}
          <button
            type="button"
            className={`topbar-skills-btn ${skillsOpen ? "is-active" : ""}`}
            onClick={() => {
              setContextOpen(false);
              setCreativityOpen(false);
              setTopbarOptionsOpen(false);
              setSkillsOpen(old => !old);
            }}
            aria-expanded={skillsOpen}
            title={conversation?.skills?.length ? `Compétences actives : ${conversation.skills.map(s => s.name).join(" · ")}` : "Activer ou créer des compétences (@mentions)"}
          >
            <Sparkles size={15} />
            <span>Compétences</span>
            {(conversation?.skills?.length ?? 0) > 0 && (
              <span className="topbar-skills-count">{conversation?.skills?.length}</span>
            )}
          </button>

          {/* Boîte à outils & Studios IA */}
          <button
            type="button"
            className={`tools-topbar-button ${toolsModalOpen ? "is-selected" : ""}`}
            onClick={() => {
              setTopbarOptionsOpen(false);
              setToolsModalOpen(true);
            }}
            aria-label="Ouvrir la boîte à outils IA"
            title="Boîte à outils IA : DeepSearch, Cours & Formations, Blogs, Studio Image, Sons & Musique, Canvas Code, Conseil IA, Marchés..."
          >
            <LayoutGrid size={15} />
            <span>Outils</span>
            {(multiAgentActive || canvasFiles.length > 0) && (
              <span className="topbar-active-dot" title="Outils actifs en cours" />
            )}
          </button>

          {/* Menu Options regroupant les réglages secondaires (Créativité, Raisonnement, Mémoire & Souvenirs) */}
          <div className="topbar-options-wrap" ref={topbarOptionsRef}>
            <button
              type="button"
              className={`topbar-export-btn topbar-options-btn ${
                topbarOptionsOpen || Boolean(chatBadge) || creativityOpen || contextOpen || !autoMemoryActive
                  ? "is-active"
                  : ""
              }`}
              onClick={() => {
                setTopbarExportOpen(false);
                setProfileMenuOpen(false);
                setTopbarOptionsOpen(prev => !prev);
              }}
              aria-expanded={topbarOptionsOpen}
              aria-haspopup="menu"
              aria-label="Options de génération et mémoire"
              title="Options secondaires : créativité, effort de raisonnement, mémorisation et souvenirs"
            >
              <Sliders size={15} />
              <span>Options</span>
              {(Boolean(chatBadge) || !autoMemoryActive || contextOpen) && (
                <span className="topbar-active-dot" aria-hidden="true" />
              )}
              <ChevronDown size={13} className={`topbar-chevron ${topbarOptionsOpen ? "is-open" : ""}`} />
            </button>
            {topbarOptionsOpen && (
              <div className="topbar-options-dropdown" role="menu" aria-label="Options du tchat">
                <div className="topbar-options-header">
                  <strong>Options &amp; Mémoire</strong>
                  <small>Paramètres du modèle et souvenirs</small>
                </div>
                <div className="topbar-options-list">
                  <button
                    type="button"
                    className={`topbar-creativity-btn ${(chatBadge || creativityOpen) ? "is-active" : ""}`}
                    onClick={() => {
                      setContextOpen(false);
                      setSkillsOpen(false);
                      setTopbarOptionsOpen(false);
                      setCreativityOpen(old => !old);
                    }}
                    aria-expanded={creativityOpen}
                    title="Régler la créativité et les paramètres du modèle (temperature, top_p, top_k, pénalités, seed) pour ce tchat"
                  >
                    <Sliders size={15} />
                    <span>{chatBadge || (inheritedSkillBadge ? `Créativité · ${inheritedSkillBadge}` : "Créativité")}</span>
                  </button>

                  {reasoningCaps.supported && (
                    <div className="topbar-options-reasoning-row">
                      <TopbarReasoningControl
                        effort={effectiveReasoningEffort}
                        inheritedEffort={inheritedReasoningEffort}
                        isMandatory={reasoningCaps.isMandatory}
                        disabled={working}
                        onChange={commitReasoningEffort}
                      />
                    </div>
                  )}

                  <button
                    type="button"
                    className={`topbar-memory-toggle-btn ${autoMemoryActive ? "is-active" : "is-paused"}`}
                    onClick={() => void toggleAutoMemory()}
                    aria-pressed={autoMemoryActive}
                    aria-label={autoMemoryActive ? "Mémorisation active. Cliquer pour désactiver à la demande." : "Mémorisation en pause. Cliquer pour réactiver."}
                    title={
                      autoMemoryActive
                        ? "Mémorisation active : l’IA retient automatiquement vos faits utiles et préférences. Cliquez pour désactiver à la demande."
                        : "Mémorisation en pause : l’IA ne retient rien de vos échanges. Cliquez pour réactiver à la demande."
                    }
                  >
                    <Brain size={15} />
                    <span className="topbar-memory-label">Mémorisation</span>
                    <span className={`topbar-memory-pill ${autoMemoryActive ? "is-on" : "is-off"}`}>
                      <span className="topbar-memory-dot" />
                      {autoMemoryActive ? "Active" : "En pause"}
                    </span>
                  </button>

                  <button
                    type="button"
                    className={`context-toggle ${contextOpen ? "is-selected" : ""}`}
                    onClick={() => {
                      setTopbarOptionsOpen(false);
                      setContextOpen(old => {
                        const next = !old;
                        if (next) setCanvasOpen(false);
                        return next;
                      });
                    }}
                    aria-expanded={contextOpen}
                    aria-controls="context-panel"
                    aria-label="Consulter mes souvenirs"
                    title="Consulter vos souvenirs enregistrés et le fil du contexte"
                  >
                    <Bookmark size={15} />
                    <span>Souvenirs</span>
                    <span className="memory-count">{memories.length}</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Sortie & Export de la discussion */}
          {conversation && (
            <div className="topbar-export-wrap" ref={topbarExportRef}>
              <button
                type="button"
                className={`topbar-export-btn ${topbarExportOpen ? "is-active" : ""}`}
                onClick={() => setTopbarExportOpen(prev => !prev)}
                title="Sortie et export de la conversation (PDF ou HTML)"
                aria-expanded={topbarExportOpen}
                aria-label="Sortie de la discussion"
              >
                <Share2 size={16} />
                <span>Sortie</span>
                <ChevronDown size={13} className={`topbar-chevron ${topbarExportOpen ? "is-open" : ""}`} />
              </button>
              {topbarExportOpen && (
                <div className="topbar-export-dropdown" role="menu">
                  <div className="topbar-export-dropdown-header">
                    <span className="dropdown-export-icon"><Share2 size={13} /></span>
                    <div>
                      <strong>Sortie de la discussion</strong>
                      <small>{conversation.title || "Discussion monClair"}</small>
                    </div>
                  </div>
                  <div className="topbar-export-options">
                    <a
                      href={`/api/conversations/${conversation.id}/html`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="topbar-export-link btn-html"
                      onClick={() => setTopbarExportOpen(false)}
                      title="Consulter la synthèse complète en site HTML"
                    >
                      <Globe2 size={14} />
                      <span>Site HTML</span>
                    </a>
                    <a
                      href={`/api/conversations/${conversation.id}/html?pdf=1`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="topbar-export-link btn-pdf"
                      onClick={() => setTopbarExportOpen(false)}
                      title="Imprimer ou enregistrer la discussion en Beau PDF (A4)"
                    >
                      <FileText size={14} />
                      <span>Beau PDF</span>
                    </a>
                    <a
                      href={`/api/conversations/${conversation.id}/slides`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="topbar-export-link btn-slides"
                      onClick={(e) => {
                        e.currentTarget.href = `/api/conversations/${conversation.id}/slides?t=${Date.now()}`;
                        setTopbarExportOpen(false);
                      }}
                      title="Consulter la présentation type PowerPoint (diaporama interactif 16:9)"
                    >
                      <Presentation size={14} />
                      <span>Présentation PPT</span>
                    </a>
                    <a
                      href={`/api/conversations/${conversation.id}/html?download=1`}
                      download
                      className="topbar-export-link btn-download-html"
                      onClick={() => setTopbarExportOpen(false)}
                      title="Télécharger la discussion au format fichier .html complet"
                    >
                      <Download size={14} />
                      <span>Télécharger .html</span>
                    </a>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Bascule 1-clic vers HTTPS (:3443) si ouvert en HTTP sur le réseau local */}
          <LanHttpsSwitchButton httpsPort={config?.jarvis?.https_port} variant="topbar" />

          {/* Liens rapides Google accessibles partout (Alt+G) */}
          <QuickGoogleLinksButton variant="topbar" />

          {/* Interrupteur explicite Mode Hors-Ligne */}
          <OfflineModeToggle variant="topbar" />

          {/* Bouton bien visible : Quitter proprement (sauvegarde & arrêt sûr des BDDs) */}
          {user.is_admin && (
            <QuitAppButton variant="topbar" onClick={() => setQuitAppModalOpen(true)} />
          )}

          {/* Bascule rapide Clair / Sombre */}
          <QuickThemeToggle />

          {/* Profil utilisateur & Bascule rapide de compte */}
          <div className="topbar-profile-wrap" ref={profileMenuRef}>
            <button
              type="button"
              className={`topbar-profile-btn ${profileMenuOpen ? "is-active" : ""}`}
              onClick={() => setProfileMenuOpen(prev => !prev)}
              aria-expanded={profileMenuOpen}
              aria-label="Mon compte et groupe familial"
            >
              <span className="topbar-profile-avatar">{user.username[0].toLocaleUpperCase("fr")}</span>
              <span className="topbar-profile-name">{user.username}</span>
              {familyInfo?.id && (
                <span className="topbar-family-pill" title={`Groupe familial : ${familyInfo.name}`}>
                  <Users size={12} />
                </span>
              )}
              <ChevronDown size={14} className={`topbar-chevron ${profileMenuOpen ? "is-open" : ""}`} />
            </button>

            {profileMenuOpen && (
              <div className="profile-dropdown-menu" role="menu">
                <div className="profile-dropdown-header">
                  <span className="dropdown-avatar">{user.username[0].toLocaleUpperCase("fr")}</span>
                  <div className="dropdown-user-details">
                    <strong>{user.username}</strong>
                    <small>{user.is_admin ? "Administrateur" : "Compte membre"} · <span className="status-dot-active" /> Connecté</small>
                  </div>
                </div>

                <div className="profile-dropdown-section">
                  <div className="profile-dropdown-section-header">
                    <span className="dropdown-section-title">
                      <Users size={13} /> {familyInfo?.name || "Groupe familial"}
                    </span>
                    <button
                      type="button"
                      className="dropdown-section-link"
                      onClick={() => {
                        setProfileMenuOpen(false);
                        setFamilyModalOpen(true);
                      }}
                    >
                      {familyInfo?.id ? "Gérer" : "+ Créer"}
                    </button>
                  </div>

                  {familyInfo?.members && familyInfo.members.filter(m => m.id !== user.id).length > 0 ? (
                    <div className="family-switch-list">
                      <span className="family-switch-hint">Basculer sur un compte sans mot de passe :</span>
                      {familyInfo.members
                        .filter(m => m.id !== user.id)
                        .map(member => (
                          <button
                            key={member.id}
                            type="button"
                            className="family-quick-switch-item"
                            onClick={() => {
                              if (member.is_admin && !user.is_admin) {
                                setProfileMenuOpen(false);
                                setFamilyModalOpen(true);
                                return;
                              }
                              void switchAccount(member.id);
                            }}
                            title={`Basculer immédiatement sur ${member.username}`}
                          >
                            <span className="quick-avatar">{member.username[0].toLocaleUpperCase("fr")}</span>
                            <span className="quick-name">{member.username}</span>
                            <span className="quick-badge"><ArrowRightLeft size={11} /> Basculer</span>
                          </button>
                        ))}
                    </div>
                  ) : familyInfo?.id ? (
                    <div className="dropdown-empty-family">
                      <span>Aucun autre compte dans la famille.</span>
                      <button
                        type="button"
                        className="dropdown-action-text"
                        onClick={() => {
                          setProfileMenuOpen(false);
                          setFamilyModalOpen(true);
                        }}
                      >
                        + Ajouter un membre
                      </button>
                    </div>
                  ) : (
                    <div className="dropdown-empty-family">
                      <span>Partagez l’app en famille avec bascule instantanée.</span>
                      <button
                        type="button"
                        className="dropdown-action-text"
                        onClick={() => {
                          setProfileMenuOpen(false);
                          setFamilyModalOpen(true);
                        }}
                      >
                        Créer un groupe familial
                      </button>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  className="profile-menu-item"
                  onClick={() => {
                    setProfileMenuOpen(false);
                    setSettingsModalOpen(true);
                  }}
                >
                  <Settings size={15} />
                  <span>Paramètres & Prompt général</span>
                </button>

                {user.is_admin && (
                  <button
                    type="button"
                    className="profile-menu-item"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      setAdminOpen(true);
                    }}
                  >
                    <Shield size={15} />
                    <span>Administration &amp; Coûts IA</span>
                  </button>
                )}

                <div className="profile-dropdown-divider" />

                {user.is_admin && (
                  <button
                    type="button"
                    className="profile-menu-item"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      setQuitAppModalOpen(true);
                    }}
                  >
                    <Power size={15} />
                    <span>Quitter proprement</span>
                  </button>
                )}

                <button
                  type="button"
                  className="profile-menu-item is-logout"
                  onClick={() => void logout()}
                  title="Fermer la session et retourner à la page de connexion"
                >
                  <LogOut size={15} />
                  <span>Se déconnecter (retour au login)</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {config?.demo_mode && <div className="demo-banner" role="status"><CircleAlert size={17} /><span><strong>Mode démonstration.</strong> Les réponses sont simulées, aucun modèle IA n’est appelé. Configurez une clé côté serveur et désactivez <code>DEMO_MODE</code> pour activer l’IA.</span></div>}
      {config && !config.features.chat && !config.demo_mode && <div className="demo-banner" role="status"><CircleAlert size={17} /><span><strong>Le tchat attend sa configuration.</strong> Ajoutez une clé du fournisseur IA dans le fichier <code>.env</code> du serveur, puis redémarrez le backend.</span></div>}

      <div className="workspace">
        <section className={`chat-panel${composerCollapsed ? " is-composer-collapsed" : ""}`} aria-label="Conversation">
          {creativityOpen && (
            <div className="creativity-drawer">
              <div className="creativity-drawer-header">
                <span>Réglage de créativité de ce tchat</span>
                <button
                  type="button"
                  className="icon-button"
                  aria-label="Fermer le panneau de créativité"
                  onClick={() => setCreativityOpen(false)}
                >
                  <X size={15} />
                </button>
              </div>
              <CreativityControl
                creativity={effectiveCreativity}
                samplingParams={effectiveSampling}
                onChange={(nextCreat, nextParams) => void updateConversationCreativity(nextCreat, nextParams)}
                model={model}
                models={config?.models ?? []}
                disabled={working}
                inheritedLabel={inheritedSkillBadge ? `Hérité : ${inheritedSkillBadge}` : "Auto (Modèle)"}
              />
            </div>
          )}
          {skillsOpen && <SkillsPanel conversation={conversation} model={model} config={config} onClose={() => setSkillsOpen(false)} onConversationChange={setConversation} onRefreshConversations={refreshConversations} onSkillsChange={setSkills} />}
          <div className="chat-scroll" ref={messagesRef} onScroll={() => { const el = messagesRef.current; if (el) { const isBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 120; atBottomRef.current = isBottom; setAtBottom(isBottom); } }}>
            {!messages.length && busy !== "switch" ? (
              activeTopicSpaceId && topics.find(t => t.id === activeTopicSpaceId) ? (() => {
                const at = topics.find(t => t.id === activeTopicSpaceId)!;
                return (
                  <div className="welcome">
                    <div className="welcome-eyebrow topic-welcome-eyebrow">
                      <span /> ESPACE THÉMATIQUE · {at.topic_type.toUpperCase()}
                    </div>
                    <div className="brand-mark small topic-welcome-mark">
                      {at.icon || "📌"}
                    </div>
                    <h1>{at.title}</h1>
                    {at.objective && (
                      <p className="topic-welcome-objective">
                        {at.objective}
                      </p>
                    )}

                    {at.current_resume_context && (
                      <div className="topic-welcome-card">
                        <div className="topic-welcome-card-header">
                          <strong>
                            <Compass size={13} />
                            Ton point de reprise
                          </strong>
                          <button
                            type="button"
                            className="topic-welcome-open-btn"
                            onClick={() => { setTopicModalId(at.id); setTopicModalOpen(true); }}
                          >
                            Ouvrir l&apos;espace
                          </button>
                        </div>
                        <p>
                          {at.current_resume_context}
                        </p>
                        {at.suggested_next_step && (
                          <div className="topic-next-step">
                            <Target size={14} />
                            <span><strong>Prochaine étape :</strong> {at.suggested_next_step}</span>
                          </div>
                        )}
                      </div>
                    )}

                    <div className="suggestions" style={{ marginTop: "18px" }}>
                      <button
                        type="button"
                        className="suggestion"
                        disabled={working}
                        onClick={() => {
                          setDraft(at.suggested_next_step ? `Continuons sur la prochaine étape : ${at.suggested_next_step}` : "Reprenons là où nous en étions.");
                          textareaRef.current?.focus();
                        }}
                      >
                        <span className="suggestion-icon suggestion-icon-0"><Target size={19} /></span>
                        <strong>Reprendre la suite</strong>
                        <span>{at.suggested_next_step || "Continuer la progression"}</span>
                        <ChevronRight size={15} className="suggestion-arrow" />
                      </button>

                      <button
                        type="button"
                        className="suggestion"
                        disabled={working}
                        onClick={() => {
                          setDraft("Faisons un point rapide sur mes acquis et mes difficultés actuelles sur ce sujet.");
                          textareaRef.current?.focus();
                        }}
                      >
                        <span className="suggestion-icon suggestion-icon-1"><Brain size={19} /></span>
                        <strong>Faire le point</strong>
                        <span>Tester mes acquis et identifier les difficultés</span>
                        <ChevronRight size={15} className="suggestion-arrow" />
                      </button>

                      <button
                        type="button"
                        className="suggestion"
                        disabled={working}
                        onClick={() => {
                          setDraft("Je souhaite aborder une nouvelle notion ou étape sur ce sujet.");
                          textareaRef.current?.focus();
                        }}
                      >
                        <span className="suggestion-icon suggestion-icon-2"><Sparkles size={19} /></span>
                        <strong>Nouvelle étape</strong>
                        <span>Découvrir un nouvel aspect</span>
                        <ChevronRight size={15} className="suggestion-arrow" />
                      </button>
                    </div>

                    <div className="welcome-note">
                      <Compass size={14} />
                      <span>Mémoire active : les progrès et décisions seront synchronisés avec cet espace.</span>
                    </div>
                  </div>
                );
              })() : (
                <SpatialWelcomeStage
                  brandMark={<BrandMark />}
                  suggestions={suggestions}
                  working={working}
                  currentModelName={currentModelInfo?.name || model || undefined}
                  autoMemoryActive={autoMemoryActive}
                  onSelectSuggestion={(item, index) => {
                    if (index === 3 && imagesModuleEnabled) {
                      openImageStudio(item.prompt);
                    } else if (index === 1 && blogsModuleEnabled) {
                      openBlogModal(item.prompt);
                    } else {
                      setDraft(item.prompt);
                      expandComposer(true);
                    }
                  }}
                  onOpenCommandPalette={() => setCommandPaletteOpen(true)}
                  onOpenFinance={() => openFinanceModal()}
                  onOpenBrain={() => setEmbeddedStudio("notes")}
                  onOpenCode={() => setEmbeddedStudio("code")}
                  onOpenTools={() => setToolsModalOpen(true)}
                  disabledModules={userDisabledModules}
                />
              )
            ) : busy === "switch" ? <div className="loading-conversation"><LoaderCircle size={23} className="spin" />Ouverture de votre conversation…</div> : <div className="messages"><div className="conversation-heading"><div className="conversation-heading-top"><span>CONVERSATION</span>{conversation?.topic_space_id && (() => { const curTopic = topics.find(t => t.id === conversation.topic_space_id); if (!curTopic) return null; return <button type="button" className="conversation-topic-badge" onClick={() => { setTopicModalId(curTopic.id); setTopicModalOpen(true); }} title={`Espace : ${curTopic.title} (cliquer pour voir la synthèse et mémoire)`}><span>{curTopic.icon || "📌"}</span><span>{curTopic.title}</span></button>; })()}{conversation?.theme && <button type="button" className={`conversation-theme-badge tone-${themeTone(conversation.theme)}`} onClick={() => { setGroupMode("theme"); setSelectedTheme(old => (old === conversation.theme ? "" : (conversation.theme ?? ""))); setSidebarOpen(true); }} title={`Voir toutes les discussions du thème « ${conversation.theme} »`}>{conversation.theme}</button>}<div className="conversation-heading-actions">{conversation && <button type="button" className={`conversation-meta-btn ${conversation.is_pinned ? "is-pinned" : ""}`} disabled={working} onClick={() => void togglePinConversation(conversation)} title={conversation.is_pinned ? "Désépingler cette discussion" : "Épingler cette discussion en haut de la liste"}><Pin size={12} /><span>{conversation.is_pinned ? "Épinglé" : "Épingler"}</span></button>}{conversation && <button type="button" className="conversation-meta-btn" onClick={() => setFocusDiscussionOpen(true)} title="Mode Discussion plein écran : texte en grand format + micro animé pour répondre à la voix"><Maximize2 size={12} /><span>Plein écran</span></button>}{conversation && <button type="button" className="conversation-meta-btn" disabled={working} onClick={() => setLinkTopicDialogOpen(true)} title="Associer ou détacher cette discussion d'un espace thématique"><FolderKanban size={12} /><span>{conversation.topic_space_id ? "Espace lié" : "Lier à un espace"}</span></button>}{conversation && pagesModuleEnabled && <button type="button" className="conversation-meta-btn conversation-page-btn" disabled={working} onClick={() => openWebPagesModal()} title="Générer une page web autonome (HTML5 + SVG + JS) à partir de cette conversation"><Globe size={12} /><span>Page Web</span></button>}{conversation && learnModuleEnabled && <button type="button" className="conversation-meta-btn conversation-study-btn" disabled={working} onClick={() => openStudyModal()} title="Réviser les notions de cette discussion : Flashcards 3D, Quizz QCM et Phrases à trous"><GraduationCap size={12} /><span>Réviser</span></button>}{conversation && <button type="button" className="conversation-meta-btn" disabled={working} onClick={() => openEditDialog(conversation)} title="Modifier le titre, le thème et les mots-clés"><Pencil size={12} /><span>Éditer</span></button>}{conversation && <button type="button" className="conversation-meta-btn" disabled={working} onClick={() => void classifyConversation(conversation.id, true)} title="Régénérer le titre, le thème et les mots-clés automatiquement (Mistral Small)">{busy === "classify" ? <LoaderCircle size={12} className="spin" /> : <WandSparkles size={12} />}<span>Auto-tags IA</span></button>}</div></div><h1>{conversation?.title}</h1>{!!conversation?.keywords?.length && <div className="conversation-keywords-row" aria-label="Mots-clés de la discussion">{conversation.keywords.map(kw => <button key={kw} type="button" className={`conversation-keyword-chip ${selectedKeyword.toLocaleLowerCase("fr") === kw.toLocaleLowerCase("fr") ? "is-active" : ""}`} onClick={() => { toggleKeywordFilter(kw); setSidebarOpen(true); }} title={`Filtrer les discussions avec #${kw}`}>#{kw}</button>)}</div>}</div>{conversation && <ChatAttachedSites key={conversation.id} conversationId={conversation.id} />}{messages.map(message => <MessageView key={message.id} message={message} streaming={streamingId === message.id} visualDocs={activeVisualDocs} onOpenCanvas={openCanvasForMessage} onOpenDeepSearchReport={handleOpenDeepSearchReport} researchActivity={researchRuns[message.id]} onOpenResearchActivity={setResearchActivityMessageId} onOpenLearnReport={handleOpenLearnReport} onOpenFinanceModal={openFinanceModal} onTriggerToolAction={executeChatToolAction} onYoutubeAction={handleYoutubeTranscriptAction} actionDisabled={working || isCurrentStreaming} onRegenerateExercise={prompt => void send(undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, prompt)} onSelectFollowUp={q => void send(undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, q)} ttsEnabled={Boolean(config?.features?.tts)} isSpeaking={speakingMessageId === message.id} isSpeechPaused={speakingMessageId === message.id && isSpeechPaused} isLoadingTts={loadingTtsMessageId === message.id} onToggleSpeak={handleToggleSpeakMessage} onStopSpeak={stopSpeech} onCrystallize={msg => { const idx = messages.findIndex(m => m.id === msg.id); const prevUser = idx > 0 ? [...messages.slice(0, idx)].reverse().find(m => m.role === "user") : undefined; setCrystallizeSource({ content: msg.content, question: prevUser?.content, conversationId: conversation?.id, conversationTitle: conversation?.title, messageId: msg.id, modelName: conversation?.model }); }} artifactVersionByMsgAndId={artifactVersionByMsgAndId} conversationId={conversation?.id} currentModel={model} onOpenedInPages={createdPage => { setWebPagesModalTab("pages"); setWebPagesInitialPageId(createdPage.id); setWebPagesModalOpen(true); }} />)}<div ref={bottomRef} /></div>}
          </div>
          {!atBottom && !!messages.length && <IconButton className="scroll-bottom" label="Aller aux derniers messages" onClick={() => { atBottomRef.current = true; setAtBottom(true); messagesRef.current?.scrollTo({ top: messagesRef.current.scrollHeight, behavior: "smooth" }); }}><ArrowDown size={18} /></IconButton>}

          <div className={`composer-area${composerCollapsed ? " is-collapsed" : ""}`}>
            {topicNotice && (
              <div className="memory-toast is-topic" role="status">
                <Compass size={14} className="memory-toast-icon" />
                <span className="memory-toast-text">{topicNotice}</span>
                {activeTopicSpaceId && (
                  <button
                    type="button"
                    className="memory-toast-action"
                    onClick={() => {
                      setTopicModalId(activeTopicSpaceId);
                      setTopicModalOpen(true);
                      setTopicNotice(null);
                    }}
                  >
                    Voir l&apos;espace
                  </button>
                )}
                <IconButton label="Fermer la notification espace" onClick={() => setTopicNotice(null)}>
                  <X size={13} />
                </IconButton>
              </div>
            )}
            {memoryNotice && (
              <div className="memory-toast" role="status">
                <Brain size={14} className="memory-toast-icon" />
                <span className="memory-toast-text">{memoryNotice}</span>
                <button
                  type="button"
                  className="memory-toast-action"
                  onClick={() => {
                    setContextTab("memories");
                    setContextOpen(true);
                    setMemoryNotice(null);
                  }}
                >
                  Voir mes souvenirs
                </button>
                <IconButton label="Fermer la notification mémoire" onClick={() => setMemoryNotice(null)}>
                  <X size={13} />
                </IconButton>
              </div>
            )}
            {error && <div className="error-banner" role="alert"><CircleAlert size={17} /><p>{error}</p>{!config && <button type="button" disabled={working} onClick={() => void bootstrap()}>Réessayer</button>}<IconButton label="Fermer le message d’erreur" onClick={() => setError("")}><X size={15} /></IconButton></div>}
            {showDuckDuckGoNotice && <div className="search-notice" id="web-search-hint" role="status"><Globe2 size={13} />DuckDuckGo fournit des réponses instantanées et des sujets associés ; couverture limitée.</div>}
            {needsVision && <div className="vision-notice" role="status"><CircleAlert size={13} />Pour analyser vos images, choisissez un modèle compatible avec la vision.</div>}
            {status && <div className="generation-status" role="status"><LoaderCircle size={13} className="spin" />{status}{streamingId && researchRuns[streamingId] && <button type="button" className="tool-button" onClick={() => setResearchActivityMessageId(streamingId)}>Voir l’activité</button>}</div>}

            {composerCollapsed ? (
              <ComposerCollapsedDock
                draft={draft}
                attachmentCount={attachments.length}
                visualDocCount={activeVisualDocs.length}
                activeModes={[
                  ...(deepSearch ? ["DeepSearch"] : []),
                  ...(learnMode ? ["Apprendre"] : []),
                  ...(codeMode ? ["Code"] : []),
                  ...(financeMode ? ["Finance"] : []),
                  ...(multiAgentActive ? ["Multi-Agents"] : []),
                ]}
                isStreaming={isCurrentStreaming}
                disabled={!config}
                onExpand={() => expandComposer(true)}
                onStopStreaming={stopCurrentStream}
              />
            ) : (
            <>
            {slashQuery !== null && filteredSlashCommands.length > 0 && (
              <SlashCommandMenu
                commands={filteredSlashCommands}
                selectedIndex={slashIndex}
                onSelect={applySlashCommand}
                onHoverIndex={setSlashIndex}
              />
            )}

            {mentionQuery !== null && (
              <div className="mention-autocomplete-menu" role="listbox" aria-label="Compétences disponibles">
                <div className="mention-menu-header">
                  <Sparkles size={13} />
                  <span>Compétences ({filteredMentionSkills.length})</span>
                  <small>↑↓ pour naviguer, Entrée pour insérer</small>
                </div>
                {filteredMentionSkills.length > 0 ? (
                  <div className="mention-menu-list">
                    {filteredMentionSkills.map((skill, index) => {
                      const isSelected = index === mentionIndex;
                      const slug = skillToSlug(skill.name);
                      return (
                        <button
                          key={skill.id}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          className={`mention-item ${isSelected ? "is-selected" : ""}`}
                          onMouseDown={event => {
                            event.preventDefault();
                            insertMention(skill);
                          }}
                          onMouseEnter={() => setMentionIndex(index)}
                        >
                          <span className="mention-item-handle">@{slug}</span>
                          <span className="mention-item-name">{skill.name}</span>
                          <span className="mention-item-prompt">{skill.prompt}</span>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="mention-menu-empty">
                    <p>Aucune compétence ne correspond à <code>@{mentionQuery}</code>.</p>
                    <button
                      type="button"
                      className="mention-create-btn"
                      onMouseDown={event => {
                        event.preventDefault();
                        setMentionQuery(null);
                        setSkillsOpen(true);
                      }}
                    >
                      <Plus size={13} />
                      <span>Créer une compétence (@prof, @feynman…)</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            <ComposerCollapseHandle onCollapse={() => setComposerCollapsed(true)} />
            <form className={`composer ${deepSearch ? "deepsearch-mode" : ""} ${learnMode ? "learn-mode" : ""} ${codeMode ? "codecanvas-mode" : ""} ${financeMode ? "finance-mode" : ""}`} onSubmit={event => void send(event)}>
              <SpatialComposerBeam streaming={isCurrentStreaming} active={draft.trim().length > 0 || deepSearch || codeMode || financeMode} />
              {deepSearch && (
                <div className="deepsearch-mode-label">
                  <Compass size={14} />
                  <span><strong>Mode DeepSearch</strong> · Exploration exhaustive sans limite de sources via SearXNG, recherche multi-vagues jusqu’à complétude, traduction et grand rapport d’analyse approfondi</span>
                  <button
                    type="button"
                    className="deepsearch-plan-btn"
                    onClick={() => {
                      if (!draft.trim()) {
                        setError("Saisissez d'abord votre question dans le champ pour préparer le plan de recherche.");
                        return;
                      }
                      setDeepSearchModalQuestion(draft.trim());
                      setDeepSearchModalTab("plan");
                      setDeepSearchModalReportId(null);
                      setDeepSearchModalOpen(true);
                    }}
                    title="Prévisualiser et modifier le plan de recherche avant de lancer"
                  >
                    <WandSparkles size={12} />
                    <span>Ajuster le plan</span>
                  </button>
                  <button
                    type="button"
                    className="deepsearch-plan-btn"
                    onClick={() => {
                      setDeepSearchModalQuestion(draft.trim());
                      setDeepSearchModalTab("reports");
                      setDeepSearchModalReportId(null);
                      setDeepSearchModalOpen(true);
                    }}
                    title="Consulter mes rapports DeepSearch et leurs pages HTML"
                  >
                    <BookOpen size={12} />
                    <span>Mes Rapports</span>
                  </button>
                  <button type="button" onClick={() => setDeepSearch(false)}>
                    <X size={12} />
                    Désactiver
                  </button>
                </div>
              )}
              {learnMode && (
                <div className="learn-mode-label">
                  <GraduationCap size={14} />
                  <span><strong>Mode Apprendre</strong> · Conception d’un cours complet et structuré multi-étapes avec plan pédagogique, cas pratiques et auto-évaluation</span>
                  <button
                    type="button"
                    className="learn-plan-btn"
                    onClick={() => {
                      if (!draft.trim()) {
                        setError("Saisissez d'abord votre sujet dans le champ pour préparer le plan du cours.");
                        return;
                      }
                      setLearnModalQuestion(draft.trim());
                      setLearnModalOpen(true);
                    }}
                    title="Prévisualiser et modifier le plan du cours avant de lancer"
                  >
                    <WandSparkles size={12} />
                    <span>Ajuster le plan</span>
                  </button>
                  <button
                    type="button"
                    className="learn-plan-btn"
                    onClick={() => {
                      setLearnModalQuestion(draft.trim());
                      setLearnModalOpen(true);
                    }}
                    title="Consulter mes cours et formations sauvegardés"
                  >
                    <BookOpen size={12} />
                    <span>Mes Cours</span>
                  </button>
                  <button type="button" onClick={() => setLearnMode(false)}>
                    <X size={12} />
                    Désactiver
                  </button>
                </div>
              )}
              {codeMode && <div className="codecanvas-mode-label"><Code2 size={14} /><span><strong>Mode Code · Canvas</strong> · L’éditeur multi-fichiers s’ouvre en direct avec aperçu web et téléchargement <code>.zip</code></span><button type="button" onClick={() => setCodeMode(false)}><X size={12} />Désactiver</button></div>}
              {financeMode && (
                <div className="finance-mode-label">
                  <TrendingUp size={14} />
                  <span><strong>Mode Finances &amp; Screener</strong> · Accès direct à tout votre entrepôt (Screener Piotroski/RSI/IsoPressure, dossiers, watchlists, MOAT, rapports)</span>
                  <button type="button" className="finance-mode-modal-link" onClick={() => openFinanceModal(undefined, null, "screener")} title="Ouvrir le Screener Boursier multi-critères">
                    <SlidersHorizontal size={12} />
                    <span>Screener</span>
                  </button>
                  <button type="button" className="finance-mode-modal-link" style={{ marginLeft: "4px" }} onClick={() => openFinanceModal()} title="Ouvrir le tableau de bord avec courbe de cours et tableaux financiers">
                    <LineChart size={12} />
                    <span>Tableau de bord</span>
                  </button>
                  <button type="button" className="finance-mode-modal-link" style={{ marginLeft: "4px" }} onClick={() => openFinanceModal(undefined, null, "trading_game")} title="Jouer à Trading Replay (prévoir Achat / Vente sur historique réel)">
                    <Trophy size={12} />
                    <span>Défi Replay</span>
                  </button>
                  <button type="button" onClick={() => setFinanceMode(false)}>
                    <X size={12} />
                    Désactiver
                  </button>
                </div>
              )}
              {multiAgentActive && multiAgentConfig && (
                <div className="multiagent-mode-label">
                  <Users size={14} />
                  <span>
                    <strong>Conseil Multi-Agents ({multiAgentConfig.mode === "synthesis" ? "🎯 Synthèse" : multiAgentConfig.mode === "debate" ? "🎙️ Table Ronde" : "⚔️ Débat Contradictoire"})</strong> ·{" "}
                    {multiAgentConfig.agents.map((ag) => `${ag.avatar} ${ag.name}`).join(" · ")}
                  </span>
                  <button type="button" className="config-link" onClick={() => setShowMultiAgentModal(true)}>
                    Modifier
                  </button>
                  <button type="button" onClick={() => setMultiAgentActive(false)}>
                    <X size={12} />
                    Désactiver
                  </button>
                </div>
              )}
              {activeVisualDocs.length > 0 && (
                <div className="vdoc-active-bar" role="region" aria-label="Documents illustrés actifs">
                  <span className="vdoc-active-bar-title">
                    <BookOpen size={14} />
                    <strong>Document{activeVisualDocs.length > 1 ? "s" : ""} illustré{activeVisualDocs.length > 1 ? "s" : ""}</strong>
                  </span>
                  <div className="vdoc-active-chips">
                    {activeVisualDocs.map(doc => (
                      <span key={doc.id} className="vdoc-active-chip">
                        <button
                          type="button"
                          className="vdoc-active-chip-open"
                          onClick={() => {
                            setVisualDocModalInitialId(doc.id);
                            setVisualDocModalTab("library");
                            setVisualDocModalOpen(true);
                          }}
                          title={`Inspecter ${doc.title} (${doc.page_count} p. · ${doc.figure_count} schémas)`}
                        >
                          <span>{doc.title}</span>
                          <small>{doc.page_count} p. · {doc.figure_count} fig.</small>
                        </button>
                        <button
                          type="button"
                          className="vdoc-active-chip-remove"
                          aria-label={`Détacher ${doc.title}`}
                          onClick={async () => {
                            if (conversation) {
                              try {
                                const updated = await detachVisualDocFromConversation(conversation.id, doc.id);
                                setConversation(updated);
                              } catch (err) {
                                setError(errorMessage(err));
                              }
                            } else {
                              setPendingVisualDocs(prev => prev.filter(item => item.id !== doc.id));
                            }
                          }}
                        >
                          <X size={12} />
                        </button>
                      </span>
                    ))}
                  </div>
                  <button
                    type="button"
                    className="vdoc-active-chip-open"
                    style={{ marginLeft: "auto", fontWeight: 600 }}
                    onClick={() => setVoiceFullscreenOpen(true)}
                    title="Interagir à voix haute avec ce document en Mode Vocal Plein Écran"
                  >
                    <AudioLines size={13} />
                    <span>Vocal Plein Écran</span>
                  </button>
                </div>
              )}
              {!!attachments.length && <div className="pending-attachments">{attachments.map(item => {
                const isYoutube = item.filename.startsWith("🎬") || item.mime_type.includes("youtube");
                const isFinance = item.filename.startsWith("📈") || item.mime_type.includes("finance");
                const isWeb = item.mime_type.startsWith("text/html") || !!item.source_url || item.filename.startsWith("🌐");
                const isVision = item.analysis_mode === "vision";
                const isOcr = item.analysis_mode === "ocr";
                return <div className="pending-entry" key={item.id}><div className="pending-file">{isYoutube ? <SquarePlay size={15} color="#dc2626" /> : isFinance ? <TrendingUp size={15} color="#059669" /> : isWeb ? <Globe2 size={15} /> : isVision ? <Eye size={15} color="#7c3aed" /> : <FileText size={15} />}<span>{item.filename}</span>{isVision ? <span className="attachment-mode-tag mode-vision"><Eye size={10} /> Vision IA</span> : isOcr ? <span className="attachment-mode-tag mode-ocr"><FileText size={10} /> Mistral OCR</span> : null}<IconButton label={`Retirer ${item.filename}`} disabled={working} onClick={() => void removeAttachment(item.id)}><X size={13} /></IconButton></div><AttachmentAnalysis attachment={item} onYoutubeAction={handleYoutubeTranscriptAction} actionDisabled={working || isCurrentStreaming} autoOpenModal={autoOpenTranscriptId === item.id} onAutoOpened={() => setAutoOpenTranscriptId(null)} /></div>;
              })}</div>}
              <label className="sr-only" htmlFor="composer">Votre message</label>
              <textarea
                id="composer"
                ref={textareaRef}
                value={draft}
                onChange={event => {
                  const val = event.target.value;
                  setDraft(val);
                  const el = event.target;
                  el.style.height = "auto";
                  el.style.height = `${Math.min(Math.max(el.scrollHeight, 48), 180)}px`;
                  const cursorPos = el.selectionStart ?? val.length;
                  const slash = findSlashCommandQuery(val, cursorPos);
                  if (slash) {
                    setSlashQuery(slash.query);
                    setSlashIndex(0);
                    setMentionQuery(null);
                  } else {
                    setSlashQuery(null);
                    const mention = findMentionQuery(val, cursorPos);
                    if (mention) {
                      setMentionQuery(mention.query);
                      setMentionIndex(0);
                    } else {
                      setMentionQuery(null);
                    }
                  }
                }}
                onKeyDown={composerKeyDown}
                placeholder={isOffline ? "Mode Hors-Ligne actif — Consultez vos discussions, Cours, Flashcards, Finances et Deuxième Cerveau, ou repassez en ligne pour discuter avec l'IA." : activeVisualDocs.length > 0 ? `Posez une question sur « ${activeVisualDocs[0].title} » (symbole, carte, mise en place, exception de règle)…` : financeMode ? "Posez une question Finance (ex. actions françaises Piotroski > 5 et RSI < 40, ma watchlist, dossier Air Liquide)…" : codeMode ? "Décrivez l’application, le script ou le projet multi-fichiers à coder dans le Canvas…" : deepSearch ? "Quel sujet voulez-vous explorer en profondeur avec SearXNG ?" : learnMode ? "Sur quel sujet ou compétence souhaitez-vous concevoir un cours complet ?" : "Une question, une idée, tapez / pour lancer un outil (/presentation, /pages, /finance, /youtube…) ou @ pour une compétence…"}
                rows={2}
                maxLength={20000}
                disabled={working || !config || isOffline}
                aria-describedby="composer-hint"
              />
              {pendingQaPrompt && !focusDiscussionOpen && (
                <div
                  role="region"
                  aria-label="Question similaire déjà posée sur ce document"
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: 6,
                    padding: "10px 12px",
                    margin: "6px 0",
                    borderRadius: "var(--radius-md, 10px)",
                    border: "1px solid var(--accent-border)",
                    background: "var(--accent-soft)",
                    color: "var(--ink-primary)",
                    fontSize: 12.5,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                    <strong>
                      Une question similaire avait déjà été posée
                      {typeof pendingQaPrompt.match.score === "number"
                        ? ` (${Math.round(pendingQaPrompt.match.score * 100)} %)`
                        : ""}
                      {" :"}
                    </strong>
                    <button
                      type="button"
                      onClick={() => setPendingQaPrompt(null)}
                      aria-label="Fermer la proposition"
                      style={{ border: "none", background: "transparent", color: "var(--ink-muted)", cursor: "pointer", padding: 2 }}
                    >
                      <X size={13} />
                    </button>
                  </div>
                  <div style={{ fontStyle: "italic", color: "var(--ink-secondary)" }}>
                    « {pendingQaPrompt.match.question} »
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <span style={{ color: "var(--ink-secondary)" }}>Voulez-vous voir la réponse ?</span>
                    <button
                      type="button"
                      className="tool-button active"
                      disabled={working}
                      onClick={() => {
                        const { question, match } = pendingQaPrompt;
                        setPendingQaPrompt(null);
                        void send(undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, question, undefined, undefined, false, match.id);
                      }}
                    >
                      <span>Oui, voir la réponse</span>
                    </button>
                    <button
                      type="button"
                      className="tool-button"
                      disabled={working}
                      onClick={() => {
                        const { question } = pendingQaPrompt;
                        setPendingQaPrompt(null);
                        void send(undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, question, undefined, undefined, true);
                      }}
                    >
                      <span>Non, demander à l&apos;IA</span>
                    </button>
                  </div>
                </div>
              )}
              <div className="composer-toolbar"><div className="composer-tools"><div className="composer-attach-wrapper" ref={attachMenuRef}><input className="sr-only" type="file" ref={docInputRef} multiple accept=".txt,.md,.csv,.json,.pdf,.docx,image/png,image/jpeg,image/webp" onChange={event => void uploadFiles(event.target.files, "ocr")} tabIndex={-1} /><input className="sr-only" type="file" ref={visionInputRef} multiple accept="image/png,image/jpeg,image/webp" onChange={event => void uploadFiles(event.target.files, "vision")} tabIndex={-1} /><IconButton label={isOffline ? OFFLINE_DISABLED_REASON : "Joindre un document ou analyser une image"} aria-expanded={attachMenuOpen} aria-haspopup="menu" disabled={working || !config || isOffline} onMouseDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); setAttachMenuOpen(prev => !prev); }}><Paperclip size={19} /></IconButton>{attachMenuOpen && <div className="composer-attach-popover" role="menu" onMouseDown={e => e.stopPropagation()}><div className="attach-popover-header"><span className="attach-popover-title">Joindre une pièce</span></div><button type="button" className="attach-popover-item" role="menuitem" onMouseDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); docInputRef.current?.click(); setAttachMenuOpen(false); }}><span className="attach-popover-icon is-doc"><FileText size={17} /></span><div className="attach-popover-text"><span className="attach-item-title">Document (Mistral OCR)</span><span className="attach-item-desc">PDF, Word, scans, tableaux — extraction structurée & fidèle</span></div></button><button type="button" className="attach-popover-item" role="menuitem" onMouseDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); visionInputRef.current?.click(); setAttachMenuOpen(false); }}><span className="attach-popover-icon is-vision"><Eye size={17} /></span><div className="attach-popover-text"><span className="attach-item-title">Image (Vision IA détaillée)</span><span className="attach-item-desc">Photos, infographies, schémas — analyse visuelle exhaustive</span></div></button>{visualDocsModuleEnabled && <button type="button" className="attach-popover-item" role="menuitem" onMouseDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); setAttachMenuOpen(false); setVisualDocModalInitialId(null); setVisualDocModalTab("ingest"); setVisualDocModalOpen(true); }}><span className="attach-popover-icon is-doc"><BookOpen size={17} /></span><div className="attach-popover-text"><span className="attach-item-title">Document illustré (Règle / Manuel)</span><span className="attach-item-desc">PDF ou photos — Mistral OCR + schémas WebP &amp; citations [p. X]</span></div></button>}</div>}</div><IconButton label={isOffline ? OFFLINE_DISABLED_REASON : "Analyser un lien web ou vidéo YouTube (URL)"} disabled={working || !config || isOffline} onClick={() => { setUrlError(""); setUrlInputValue(""); setShowUrlModal(true); }}><Link2 size={19} /></IconButton><span className="tool-divider" /><GoogleQuickModelsBar models={config?.models ?? []} currentModel={model} serverDefaultModel={config?.default_model} reasoningEffort={effectiveReasoningEffort} inheritedReasoningEffort={inheritedReasoningEffort} disabled={!config || working || isOffline} onSelectModel={(selectedId) => { void changeModel(selectedId); }} onChangeReasoningEffort={commitReasoningEffort} onOpenAllModels={() => setModelModalOpen(true)} /><span className="tool-divider" /><button type="button" className={`tool-button web-trigger ${effectiveWebMode !== "off" && !deepSearch && !learnMode ? "active" : ""} ${effectiveWebMode === "auto" && !deepSearch && !learnMode ? "web-auto" : ""} ${effectiveWebMode === "always" && !deepSearch && !learnMode ? "web-always" : ""} ${effectiveWebMode === "off" && !deepSearch && !learnMode ? "web-off" : ""}`} disabled={working || !isWebSearchAvailable || isOffline} aria-pressed={effectiveWebMode !== "off" && !deepSearch && !learnMode} title={isOffline ? OFFLINE_DISABLED_REASON : webSearchTooltip} aria-describedby={showDuckDuckGoNotice ? "web-search-hint" : undefined} onClick={() => { if (deepSearch || learnMode) { setDeepSearch(false); setLearnMode(false); setWebSearchMode("auto"); return; } setWebSearchMode(current => { if (current === "auto") return "always"; if (current === "always") return "off"; return "auto"; }); }}><Globe2 size={16} /><span>Web</span>{effectiveWebMode === "auto" && !deepSearch && !learnMode && <span className="auto-badge" title="Décision automatique par agent rapide">Auto</span>}{effectiveWebMode === "always" && !deepSearch && !learnMode && <Check size={12} />}</button>{deepSearchModuleEnabled && <button type="button" className={`tool-button deepsearch-trigger ${deepSearch ? "active" : ""}`} disabled={working || !isWebSearchAvailable || isOffline} aria-pressed={deepSearch} title={isOffline ? OFFLINE_DISABLED_REASON : isWebSearchAvailable ? "DeepSearch : recherche large multi-requêtes via SearXNG et grand rapport d’analyse approfondi" : webSearchTooltip} onClick={() => { setDeepSearch(old => { if (!old) setLearnMode(false); return !old; }); }}><Compass size={16} /><span>DeepSearch</span>{deepSearch && <Check size={12} />}</button>}<button type="button" className={`tool-button codecanvas-trigger ${codeMode ? "active" : ""}`} disabled={working || !config || isOffline} aria-pressed={codeMode} title={isOffline ? OFFLINE_DISABLED_REASON : "Mode Code Canvas : générer une application ou un projet multi-fichiers dans l’éditeur interactif avec téléchargement .zip"} onClick={toggleCodeMode}><Code2 size={16} /><span>Code · Canvas</span>{codeMode && <Check size={12} />}</button>{financeModuleEnabled && <button type="button" className={`tool-button finance-trigger ${financeMode ? "active" : ""}`} disabled={working || !config || isOffline} aria-pressed={financeMode} title={isOffline ? OFFLINE_DISABLED_REASON : "Mode Finances & Screener : forcer l'accès direct à tout votre entrepôt boursier (Screener, Piotroski, RSI, IsoPressure, dossiers, watchlists, MOAT, rapports)"} onClick={() => setFinanceMode(old => !old)}><TrendingUp size={16} /><span>Finance</span>{financeMode && <Check size={12} />}</button>}<button type="button" className={`tool-button followup-trigger ${followupQuestionsEnabled ? "active" : ""}`} disabled={working || !config || isOffline} aria-pressed={followupQuestionsEnabled} title={isOffline ? OFFLINE_DISABLED_REASON : "Relances auto : proposer en fin de message au moins 5 questions, affirmations ou réponses pour continuer (désactivé par défaut)"} onClick={() => setFollowupQuestionsEnabled(old => !old)}><Sparkles size={16} /><span>Relances</span>{followupQuestionsEnabled && <Check size={12} />}</button></div><div className="composer-submit"><VoiceSettingsMenu disabled={!config || isOffline} ttsEnabled={Boolean(config?.features?.tts) && !isOffline} voices={config?.voice?.voices ?? []} tones={config?.voice?.tones} selectedVoice={ttsVoice} selectedTone={ttsTone} playbackSpeed={ttsSpeed} autoReadEnabled={autoReadEnabled} isSpeaking={Boolean(speakingMessageId)} isPaused={isSpeechPaused} onSelectVoice={handleSelectVoice} onSelectTone={handleSelectTone} onSelectSpeed={handleSelectSpeed} onToggleAutoRead={handleToggleAutoRead} onTogglePause={togglePauseSpeech} onStopSpeaking={stopSpeech} /><VoiceRecorderButton disabled={working || !config || isOffline} sttEnabled={Boolean(config?.features?.stt) && !isOffline} sttProvider={config?.voice?.stt_provider} onTranscribed={handleVoiceTranscript} onError={setError} /><button type="button" className="voice-icon-btn" disabled={!config || isOffline} onClick={() => setFocusDiscussionOpen(true)} title={isOffline ? OFFLINE_DISABLED_REASON : "Mode Discussion plein écran (texte en grand format + micro animé)"} aria-label="Activer le Mode Discussion plein écran"><Maximize2 size={16} /></button><button type="button" className="voice-icon-btn" disabled={!config || isOffline} onClick={() => setVoiceFullscreenOpen(true)} title={isOffline ? OFFLINE_DISABLED_REASON : "Mode Jarvis (assistant vocal temps réel mains-libres)"} aria-label="Activer le Mode Jarvis"><AudioLines size={17} /></button><span className="enter-hint">↵ pour envoyer</span>{isCurrentStreaming ? <button className="send-button stop-button" type="button" onClick={stopCurrentStream} aria-label="Interrompre la génération" title="Interrompre la génération"><Square size={14} fill="currentColor" /></button> : <button className="send-button" type="submit" disabled={!canSend} aria-label="Envoyer le message" title={isOffline ? OFFLINE_DISABLED_REASON : "Envoyer le message"}>{busy === "upload" ? <LoaderCircle size={19} className="spin" /> : <ArrowUp size={20} />}</button>}</div></div>
            </form>
            <div className="composer-footnote" id="composer-hint"><span>monClair peut se tromper. Gardez un regard critique sur les réponses.</span><span>Maj + Entrée pour un saut de ligne</span></div>
            </>
            )}
          </div>
        </section>

        {canvasOpen && (
          <CodeCanvas
            key={canvasSessionKey}
            title={canvasImportedApp ? canvasImportedApp.title : (conversation?.title || "Projet Canvas")}
            aiFiles={mergedCanvasAiFiles}
            onFilesChange={files => {
              liveCanvasFilesRef.current = files;
            }}
            streaming={Boolean(streamingId)}
            selectedPath={canvasSelectedPath}
            onSelectPath={setCanvasSelectedPath}
            onClose={() => setCanvasOpen(false)}
            onQuickPrompt={promptText => {
              setCodeMode(true);
              setDraft(promptText);
              textareaRef.current?.focus();
            }}
            onRunPrompt={promptText => {
              if (activeArtifactVersions.length === 0) {
                setCodeMode(true);
              }
              void send(
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                promptText,
                undefined,
                true,
              );
            }}
            artifactVersions={activeArtifactVersions}
            activeVersionNumber={activeArtifactVersionNumber}
            onSelectArtifactVersion={entry =>
              openCanvasForMessage(entry.messageId, entry.artifact.filePath, false)
            }
            models={config?.models ?? []}
            currentModel={model}
            conversationId={conversation?.id}
            initialBricks={canvasImportedApp?.bricks}
            integratedPageId={canvasImportedApp?.pageId}
            onIntegratedToPages={(createdApp: WebPage) => {
              setWebPagesModalTab("apps");
              setWebPagesInitialPageId(createdApp.id);
              setWebPagesModalOpen(true);
            }}
          />
        )}

        {contextOpen && <aside className="context-panel" id="context-panel" aria-label="Mémoire et contexte"><div className="context-heading"><div><span className="eyebrow">GARDER LE FIL</span><h2>Mémoire & contexte</h2></div><IconButton label="Fermer le panneau mémoire" onClick={() => setContextOpen(false)}><X size={18} /></IconButton></div><div className="context-tabs" role="tablist" aria-label="Contexte"><button id="summary-tab" type="button" role="tab" aria-selected={contextTab === "summary"} aria-controls="summary-panel" className={contextTab === "summary" ? "active" : ""} onClick={() => setContextTab("summary")}>Cette conversation</button><button id="memories-tab" type="button" role="tab" aria-selected={contextTab === "memories"} aria-controls="memories-panel" className={contextTab === "memories" ? "active" : ""} onClick={() => setContextTab("memories")}>Mes souvenirs <span>{memories.length}</span></button></div>
          {contextTab === "summary" ? <div className="context-content" role="tabpanel" id="summary-panel" aria-labelledby="summary-tab"><div className="context-info"><BookOpen size={19} /><h3>L’essentiel, au même endroit.</h3><p>Un résumé progressif aide l’IA à garder le contexte quand la conversation s’allonge.</p></div>{conversation?.summary ? <div className="summary-card markdown"><ReactMarkdown remarkPlugins={markdownRemarkPlugins} rehypePlugins={markdownRehypePlugins}>{normalizeMathMarkdown(conversation.summary)}</ReactMarkdown></div> : <div className="context-empty"><span className="empty-orbit"><BookOpen size={24} strokeWidth={1.2} /></span><strong>Chaque échange a son fil.</strong><p>{conversation ? "Le résumé apparaîtra ici lorsque cette conversation sera assez longue." : "Commencez une conversation pour retrouver son résumé ici."}</p></div>}<p className="context-explainer"><CircleAlert size={14} />Ce résumé est lié à cette conversation. Vos souvenirs, eux, peuvent enrichir tous vos échanges.</p></div> : <div className="context-content" role="tabpanel" id="memories-panel" aria-labelledby="memories-tab"><div className="context-info"><Brain size={20} /><h3>Les petites choses à retenir.</h3><p>Vos souvenirs s&apos;enrichissent soit automatiquement par l&apos;agent IA au fil des échanges, soit dès que vous lui dites <em>« note en mémoire que... »</em>. Vous gardez le contrôle total.</p></div><div className="memory-panel-toggle-card"><div className="memory-panel-toggle-text"><div className="memory-panel-status-row"><span className={`memory-panel-dot ${autoMemoryActive ? "is-active" : "is-paused"}`} /><strong>Mémorisation continue {autoMemoryActive ? "active" : "en pause"}</strong></div><p>{autoMemoryActive ? "L’assistant IA retient intelligemment vos faits et préférences durables." : "La capture de souvenirs est en pause. Aucun nouveau fait n’est enregistré."}</p></div><button type="button" className={`memory-panel-toggle-btn ${autoMemoryActive ? "btn-pause" : "btn-resume"}`} onClick={() => void toggleAutoMemory()} title={autoMemoryActive ? "Désactiver la mémorisation à la demande" : "Activer la mémorisation"}>{autoMemoryActive ? "Désactiver" : "Activer"}</button></div><form className="memory-form" onSubmit={event => void saveMemory(event)}><label className="sr-only" htmlFor="memory-input">Nouvelle information à mémoriser</label><textarea id="memory-input" placeholder="Par exemple : je préfère des réponses courtes et concrètes." value={memoryDraft} onChange={event => setMemoryDraft(event.target.value)} disabled={working} maxLength={2000} rows={3} /><button type="submit" disabled={!memoryDraft.trim() || working}><Plus size={15} />Mémoriser</button></form>{memories.length ? <ul className="memory-list">{memories.map(memory => <li key={memory.id}><div><span className="memory-bullet" /><p>{memory.content}</p><IconButton label={`Oublier : ${memory.content.slice(0, 45)}`} disabled={working} onClick={() => void deleteMemory(memory.id)}><Trash2 size={14} /></IconButton></div><small>Ajouté le {shortDate(memory.created_at)}</small></li>)}</ul> : <div className="memory-empty"><Brain size={23} strokeWidth={1.3} /><p>Votre mémoire est encore une page blanche.</p></div>}<p className="context-explainer"><CircleAlert size={14} />Ces informations sont envoyées au modèle dans vos conversations. Vous pouvez les supprimer à tout moment.</p></div>}
        </aside>}
      </div>
    </main>

    {blogModalOpen && (
      <BlogModal
        initialPrompt={blogModalSeedPrompt}
        initialBlogId={blogModalInitialId}
        onClose={() => {
          setBlogModalOpen(false);
          setBlogModalInitialId(null);
        }}
      />
    )}
    {modelModalOpen && (
      <ModelModal
        currentModel={model}
        models={config?.models ?? []}
        serverDefaultModel={config?.default_model}
        onSelectModel={async (selectedId) => {
          await changeModel(selectedId);
          setModelModalOpen(false);
        }}
        onClose={() => setModelModalOpen(false)}
        onRefreshModels={refreshModels}
      />
    )}
    {researchActivityMessage && <ResearchActivityModal
      run={researchRuns[researchActivityMessage.id]}
      sources={(researchActivityMessage.sources ?? []).filter(source => source.media_type !== "image" && !source.img_src && source.provider !== "searxng_images")}
      onClose={() => setResearchActivityMessageId(null)}
    />}
    {deepSearchModalOpen && (
      <DeepSearchModal
        isOpen={deepSearchModalOpen}
        question={deepSearchModalQuestion}
        conversationId={conversation?.id}
        initialTab={deepSearchModalTab}
        initialReportId={deepSearchModalReportId}
        models={config?.models ?? []}
        onRefreshModels={refreshModels}
        onClose={() => {
          setDeepSearchModalOpen(false);
          setDeepSearchModalReportId(null);
        }}
        onLaunch={async (finalQueries, _detailLevel, selectedModel, interactionId, planFeedback) => {
          await send(undefined, finalQueries, undefined, undefined, undefined, selectedModel, interactionId, planFeedback);
        }}
      />
    )}
    {(learnModalOpen || studyModalOpen) && (
      <CourseStudioModal
        isOpen={learnModalOpen || studyModalOpen}
        initialTopic={learnModalQuestion}
        initialCourseText={studyModalCourseText || draft.trim()}
        conversationId={conversation?.id ?? null}
        sttEnabled={Boolean(config?.features?.stt)}
        onClose={() => {
          setLearnModalOpen(false);
          setStudyModalOpen(false);
          setStudyModalCourseText("");
        }}
        onOpenPresentation={(presentationId) => {
          setLearnModalOpen(false);
          setStudyModalOpen(false);
          setPresentationInitialId(presentationId);
          setPresentationStudioOpen(true);
        }}
        onSendToChat={(coursePromptText) => {
          setLearnModalOpen(false);
          setStudyModalOpen(false);
          setStudyModalCourseText("");
          setDraft((prev) =>
            prev.trim() ? `${prev.trim()}\n\n${coursePromptText}` : coursePromptText,
          );
        }}
      />
    )}
    {imageStudioOpen && (
      <ImageStudioModal
        config={config}
        initialPrompt={imageStudioPrompt}
        initialTab={imageStudioTab}
        initialAspectRatio={imageStudioRatio}
        initialImageId={imageStudioInitialId}
        onClose={() => {
          setImageStudioOpen(false);
          setImageStudioInitialId(null);
        }}
      />
    )}
    {soundStudioOpen && (
      <SoundStudioModal
        config={config}
        initialPrompt={soundStudioPrompt}
        initialTab={soundStudioInitialTab}
        onClose={() => setSoundStudioOpen(false)}
        onSendToChat={(sound) => {
          const label = sound.sound_type === "music" ? "Musique" : sound.sound_type === "voice" ? "Voix" : "Effet sonore";
          const tag = `[${label} : ${sound.prompt}](${sound.url})`;
          setDraft(prev => prev ? `${prev}\n\n${tag}` : tag);
          setSoundStudioOpen(false);
          textareaRef.current?.focus();
        }}
      />
    )}
    {miniaturePaintOpen && (
      <MiniaturePaintModal
        isOpen={miniaturePaintOpen}
        onClose={() => setMiniaturePaintOpen(false)}
      />
    )}
    {bookSheetsOpen && (
      <BookSheetsModal
        open={bookSheetsOpen}
        initialPrompt={bookSheetsPrompt}
        onClose={() => {
          setBookSheetsOpen(false);
          setBookSheetsPrompt(null);
        }}
      />
    )}
    {writingStudioOpen && (
      <WritingStudioModal
        open={writingStudioOpen}
        initialTab={writingStudioTab}
        onClose={() => {
          setWritingStudioOpen(false);
          setWritingStudioTab(null);
        }}
      />
    )}
    {adminOpen && user.is_admin && <AdminPanel currentUser={user} onClose={() => setAdminOpen(false)} />}
    {familyModalOpen && (
      <FamilyModal
        currentUser={user}
        familyInfo={familyInfo}
        onClose={() => setFamilyModalOpen(false)}
        onFamilyUpdated={setFamilyInfo}
        onSwitchAccount={switchAccount}
      />
    )}
    {settingsModalOpen && (
      <SettingsModal
        currentUser={user}
        isOpen={settingsModalOpen}
        onClose={() => setSettingsModalOpen(false)}
        voices={config?.voice?.voices ?? []}
        serverDefaultVoice={config?.voice?.default_voice ?? "Aoede"}
        ttsEnabled={Boolean(config?.features?.tts)}
        onApiKeysUpdated={() => {
          void api<Config>("/config")
            .then((fresh) => {
              hydrateOfflineModeFromServer(fresh.offline_mode);
              setConfig(fresh);
            })
            .catch(() => undefined);
        }}
        onSettingsUpdated={(updated) => {
          setUser(prev => prev ? { ...prev, ...updated } : prev);
          if (updated.default_voice) {
            handleSelectVoice(updated.default_voice);
          }
          if (!isModuleEnabled(updated.disabled_modules, "finance")) {
            setFinanceMode(false);
          }
          if (!isModuleEnabled(updated.disabled_modules, "deepsearch")) {
            setDeepSearch(false);
          }
          if (!isModuleEnabled(updated.disabled_modules, "learn")) {
            setLearnMode(false);
          }
        }}
      />
    )}
    <MultiAgentModal
      isOpen={showMultiAgentModal}
      onClose={() => setShowMultiAgentModal(false)}
      models={config?.models ?? []}
      defaultModel={model}
      activeConfig={multiAgentConfig}
      onApplyConfig={(cfg) => {
        if (cfg) {
          setMultiAgentConfig(cfg);
          setMultiAgentActive(true);
        } else {
          setMultiAgentActive(false);
        }
      }}
    />
    <FinanceModal
      isOpen={financeModalOpen}
      onClose={() => setFinanceModalOpen(false)}
      isAdmin={Boolean(user?.is_admin)}
      initialQuery={financeModalQuery}
      initialData={financeModalData}
      initialMainTab={financeModalTab}
      models={config?.models ?? []}
      defaultModel={model}
      onRefreshModels={refreshModels}
      onInsertIntoChat={(promptText) => {
        setDraft(promptText);
        setFinanceModalOpen(false);
        setTimeout(() => {
          const el = textareaRef.current;
          if (el) {
            el.focus();
            el.style.height = "auto";
            el.style.height = `${Math.min(Math.max(el.scrollHeight, 48), 180)}px`;
          }
        }, 60);
      }}
      onOpenReportAsDoc={async (report: QuarterlyReport, openVoiceFullscreen = false) => {
        const vdoc = await ensureVisualDocFromFinanceReport(report.id);
        setConversation(null);
        setPendingVisualDocs([vdoc]);
        setDraft("");
        setFinanceModalOpen(false);
        if (openVoiceFullscreen) {
          setVoiceFullscreenOpen(true);
        } else {
          setTimeout(() => textareaRef.current?.focus(), 60);
        }
      }}
    />
    {financeModuleEnabled && (
      <EarningsTodayAlertModal
        userId={user?.id ?? null}
        suppressed={financeModalOpen}
        onOpenSymbol={(sym) => openFinanceModal(sym, null, "fundamentals")}
        onOpenCalendar={() => openFinanceModal("", null, "earnings")}
      />
    )}
    <ToolsModal
      isOpen={toolsModalOpen}
      onClose={() => setToolsModalOpen(false)}
      onOpenDeepSearch={() => {
        setDeepSearchModalQuestion(draft.trim());
        setDeepSearchModalTab("reports");
        setDeepSearchModalReportId(null);
        setDeepSearchModalOpen(true);
      }}
      onOpenLearn={() => {
        setLearnModalQuestion(draft.trim());
        setLearnModalOpen(true);
      }}
      onOpenBlog={() => openBlogModal("")}
      onOpenCanvas={() => {
        setCanvasOpen(old => {
          const next = !old;
          if (next) {
            setContextOpen(false);
            setSkillsOpen(false);
          }
          return next;
        });
      }}
      onOpenImageStudio={() => openImageStudio(draft.trim())}
      onOpenSoundStudio={() => openSoundStudio(draft.trim())}
      onOpenMiniaturePaint={() => setMiniaturePaintOpen(true)}
      onOpenBooks={() => {
        setBookSheetsPrompt(draft.trim() || null);
        setBookSheetsOpen(true);
      }}
      onOpenWriting={() => {
        setWritingStudioTab(null);
        setWritingStudioOpen(true);
      }}
      onOpenMultiAgent={() => setShowMultiAgentModal(true)}
      onOpenFinance={() => openFinanceModal()}
      onOpenWebPages={() => openWebPagesModal()}
      onOpenComponents={() => {
        setComponentsInitialId(null);
        setComponentsPosture("library");
        setComponentsSeedPrompt(draft.trim());
        setComponentsSearchQuery("");
        setComponentsModalOpen(true);
      }}
      onOpenComponentById={(compId) => {
        setComponentsInitialId(compId);
        setComponentsPosture("use");
        setComponentsSeedPrompt("");
        setComponentsSearchQuery("");
        setComponentsModalOpen(true);
      }}
      onOpenArena={() => {
        setArenaModalOpen(true);
      }}
      onOpenHermes={() => {
        setHermesSeedPrompt(draft.trim());
        setHermesModalOpen(true);
      }}
      onOpenVisualDocs={() => {
        setVisualDocModalInitialId(activeVisualDocs[0]?.id ?? null);
        setVisualDocModalTab("library");
        setVisualDocModalOpen(true);
      }}
      onOpenVideos={() => {
        setVideoLibraryInitialId(null);
        setVideoLibrarySearch("");
        setVideoLibraryOpen(true);
      }}
      onOpenPresentations={() => {
        setPresentationInitialId(null);
        setPresentationSeedPrompt(draft.trim());
        setPresentationStudioOpen(true);
      }}
      onOpenBrain={() => setEmbeddedStudio("notes")}
      onOpenCode={() => setEmbeddedStudio("code")}
      onOpenLanguage={() => setEmbeddedStudio("language")}
      canvasFilesCount={canvasFiles.length}
      visualDocsCount={activeVisualDocs.length}
      savedVideosCount={savedVideosCount}
      presentationsCount={presentationsCount}
      componentsCount={dynamicComponentsList.length}
      pinnedComponents={pinnedComponents}
      isMultiAgentActive={multiAgentActive}
      autoMemoryEnabled={autoMemoryActive}
      onToggleAutoMemory={() => void toggleAutoMemory()}
      disabledModules={userDisabledModules}
    />
    <SpatialCommandPalette
      open={commandPaletteOpen}
      onOpenChange={setCommandPaletteOpen}
      currentModelName={currentModelInfo?.name || model || undefined}
      disabledModules={userDisabledModules}
      onNewConversation={() => void newConversation()}
      onOpenModels={() => setModelModalOpen(true)}
      onOpenTools={() => setToolsModalOpen(true)}
      onOpenSettings={() => setSettingsModalOpen(true)}
      onOpenJarvis={() => setVoiceFullscreenOpen(true)}
      onOpenFinance={() => openFinanceModal()}
      onOpenBrain={() => setEmbeddedStudio("notes")}
      onOpenCode={() => setEmbeddedStudio("code")}
      onOpenLanguage={() => setEmbeddedStudio("language")}
      onOpenDeepSearch={() => {
        setDeepSearchModalQuestion(draft.trim());
        setDeepSearchModalTab("reports");
        setDeepSearchModalReportId(null);
        setDeepSearchModalOpen(true);
      }}
      onOpenLearn={() => {
        setLearnModalQuestion(draft.trim());
        setLearnModalOpen(true);
      }}
      onOpenBlog={() => openBlogModal("")}
      onOpenImageStudio={() => openImageStudio(draft.trim())}
      onOpenSoundStudio={() => openSoundStudio(draft.trim())}
      onOpenMiniaturePaint={() => setMiniaturePaintOpen(true)}
      onOpenBooks={() => {
        setBookSheetsPrompt(draft.trim() || null);
        setBookSheetsOpen(true);
      }}
      onOpenWriting={() => {
        setWritingStudioTab(null);
        setWritingStudioOpen(true);
      }}
      onOpenVideos={() => {
        setVideoLibraryInitialId(null);
        setVideoLibrarySearch("");
        setVideoLibraryOpen(true);
      }}
      onOpenPresentations={() => {
        setPresentationInitialId(null);
        setPresentationSeedPrompt(draft.trim());
        setPresentationStudioOpen(true);
      }}
      onOpenVisualDocs={() => {
        setVisualDocModalInitialId(activeVisualDocs[0]?.id ?? null);
        setVisualDocModalTab("library");
        setVisualDocModalOpen(true);
      }}
      onOpenWebPages={() => openWebPagesModal()}
      onOpenComponents={() => {
        setComponentsInitialId(null);
        setComponentsPosture("library");
        setComponentsSeedPrompt(draft.trim());
        setComponentsSearchQuery("");
        setComponentsModalOpen(true);
      }}
      onOpenMultiAgent={() => setShowMultiAgentModal(true)}
      onOpenArena={() => {
        setArenaModalOpen(true);
      }}
      onOpenHermes={() => {
        setHermesSeedPrompt(draft.trim());
        setHermesModalOpen(true);
      }}
      onToggleCodeMode={toggleCodeMode}
      onToggleFinanceMode={() => setFinanceMode(old => !old)}
    />
    <StudioOverlayModal
      isOpen={embeddedStudio === "notes"}
      title="Deuxième Cerveau"
      standaloneSlug="notes"
      onClose={() => setEmbeddedStudio(null)}
    >
      <BrainStudio />
    </StudioOverlayModal>
    <StudioOverlayModal
      isOpen={embeddedStudio === "code"}
      title="Studio Code"
      standaloneSlug="code"
      onClose={() => setEmbeddedStudio(null)}
    >
      <CodeStudio />
    </StudioOverlayModal>
    <StudioOverlayModal
      isOpen={embeddedStudio === "language"}
      title="Studio Langues"
      standaloneSlug="language"
      onClose={() => setEmbeddedStudio(null)}
    >
      <LanguageStudio onClose={() => setEmbeddedStudio(null)} />
    </StudioOverlayModal>
    {dialog && <div className="modal-backdrop" onClick={event => { if (event.target === event.currentTarget && !working) setDialog(null); }}><section className="modal" role="dialog" aria-modal="true" aria-labelledby="dialog-title" onKeyDown={event => { if (event.key === "Escape" && !working) setDialog(null); if (event.key === "Tab") { const elements = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled)')); if (!elements.length) return; const first = elements[0]; const last = elements[elements.length - 1]; if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); } else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); } } }}><form onSubmit={event => void submitDialog(event)}><div className="modal-header"><span className="modal-icon">{dialog.type === "delete" ? <Trash2 size={20} /> : <Pencil size={20} />}</span><IconButton label="Fermer" disabled={working} onClick={() => setDialog(null)}><X size={18} /></IconButton></div><h2 id="dialog-title">{dialog.type === "delete" ? "Supprimer cette conversation ?" : "Organiser la discussion"}</h2>{dialog.type === "delete" ? <p>« {dialog.conversation.title} » et ses messages seront supprimés. Cette action est définitive.</p> : <div className="modal-fields"><div className="modal-field-header"><label htmlFor="rename-input">Titre de la conversation</label><button type="button" className="modal-ai-generate-btn" disabled={working} onClick={() => void classifyConversation(dialog.conversation.id, true)} title="Générer titre, thème et mots-clés avec Mistral Small">{busy === "classify" ? <LoaderCircle size={12} className="spin" /> : <WandSparkles size={12} />}<span>Générer en auto (IA)</span></button></div><input id="rename-input" value={renameValue} onChange={event => setRenameValue(event.target.value)} maxLength={200} autoFocus disabled={working} /><label htmlFor="theme-select">Thème</label><select id="theme-select" className="modal-select" value={renameTheme} onChange={event => setRenameTheme(event.target.value)} disabled={working}>{availableThemes.map(t => <option key={t} value={t}>{t}</option>)}</select><label htmlFor="keywords-input">Mots-clés (2 ou 3, séparés par des virgules)</label><input id="keywords-input" value={renameKeywords} onChange={event => setRenameKeywords(event.target.value)} placeholder="ex. santé, sommeil, récupération" maxLength={160} disabled={working} /></div>}<div className="modal-actions"><button type="button" className="secondary-button" disabled={working} onClick={() => setDialog(null)}>Annuler</button><button type="submit" className={dialog.type === "delete" ? "danger-button" : "primary-button"} disabled={working || (dialog.type === "rename" && !renameValue.trim())}>{working ? <LoaderCircle className="spin" size={15} /> : null}{dialog.type === "delete" ? "Supprimer" : "Enregistrer"}</button></div></form></section></div>}
    <ChatUrlAttachModal
      open={showUrlModal}
      loading={urlLoading}
      urlValue={urlInputValue}
      error={urlError}
      savedVideosCount={savedVideosCount}
      onChangeUrl={setUrlInputValue}
      onClose={() => setShowUrlModal(false)}
      onSubmit={payload => void handleAttachUrl(payload)}
      onOpenVideoLibrary={() => setVideoLibraryOpen(true)}
    />

    <VideoLibraryModal
      open={videoLibraryOpen}
      defaultModel={model}
      initialVideoId={videoLibraryInitialId}
      initialSearchQuery={videoLibrarySearch}
      onClose={() => {
        setVideoLibraryOpen(false);
        setVideoLibraryInitialId(null);
      }}
      onAttachToChat={(att) => {
        setAttachments(old => (old.length >= 5 ? old : [...old, att]));
      }}
      onCountChange={setSavedVideosCount}
    />

    <PresentationStudioModal
      isOpen={presentationStudioOpen}
      onClose={() => {
        setPresentationStudioOpen(false);
        setPresentationInitialId(null);
      }}
      initialPrompt={presentationSeedPrompt || draft.trim()}
      initialPresentationId={presentationInitialId}
      initialStylePreset={presentationStylePreset}
      initialLengthPreset={presentationLengthPreset}
      initialRenderMode={presentationRenderMode}
      models={config?.models ?? []}
      imageModels={config?.image_models ?? []}
      currentTextModel={model}
      onRefreshModels={refreshModels}
      onCountChange={setPresentationsCount}
    />

    <DynamicComponentsModal
      isOpen={componentsModalOpen}
      onClose={() => {
        setComponentsModalOpen(false);
        setComponentsInitialId(null);
      }}
      initialPosture={componentsPosture}
      initialComponentId={componentsInitialId}
      initialBuilderMode={componentsBuilderMode}
      initialPrompt={componentsSeedPrompt}
      initialSearchQuery={componentsSearchQuery}
      conversationId={conversation?.id ?? null}
      models={config?.models ?? []}
      currentModel={model}
      onRefreshModels={refreshModels}
      onComponentsChanged={setDynamicComponentsList}
      onOpenBridgedResource={(res) => {
        setComponentsModalOpen(false);
        if (res.target === "chat" && res.conversation_id) {
          void refreshConversations();
          void openConversation(res.conversation_id);
        } else if (res.target === "page" && res.page_id) {
          openWebPagesModal(undefined, "pages", res.page_id);
        } else if (res.target === "presentation" && res.presentation_id) {
          setPresentationInitialId(res.presentation_id);
          setPresentationStudioOpen(true);
        }
      }}
    />

    <QuitAppModal
      open={quitAppModalOpen}
      onClose={() => setQuitAppModalOpen(false)}
    />

    <TopicModal
      open={topicModalOpen}
      topicId={topicModalId}
      onClose={() => setTopicModalOpen(false)}
      onOpenConversation={(convId) => {
        void openConversation(convId);
      }}
      onStartNewConversation={(tId) => {
        void newConversation(tId);
      }}
      onStartCustomChat={(tId, promptText) => {
        void newConversation(tId);
        setDraft(promptText);
        textareaRef.current?.focus();
      }}
      onOpenStudyModal={(_tId, _initialKind, courseText) => {
        setTopicModalOpen(false);
        openStudyModal(courseText);
      }}
      onTopicsChanged={() => {
        void refreshTopics();
        void refreshConversations();
      }}
    />

    <WebPageModal
      isOpen={webPagesModalOpen}
      onClose={() => {
        setWebPagesModalOpen(false);
        setWebPagesInitialPageId(null);
      }}
      conversationId={conversation?.id}
      conversationTitle={conversation?.title}
      initialPrompt={webPagesModalPrompt}
      initialTab={webPagesModalTab}
      initialPageId={webPagesInitialPageId}
      models={config?.models ?? []}
      currentModel={model}
      onRefreshModels={refreshModels}
      onOpenComponents={() => {
        setComponentsInitialId(null);
        setComponentsPosture("library");
        setComponentsModalOpen(true);
      }}
      onOpenInCanvas={(files, appTitle, appBricks, pageId) => {
        setCanvasImportedApp({
          pageId,
          title: appTitle,
          files,
          bricks: appBricks,
        });
        setCanvasSessionKey(k => k + 1);
        setCanvasSelectedPath(files[0]?.path ?? null);
        setContextOpen(false);
        setSkillsOpen(false);
        setCanvasOpen(true);
      }}
    />

    {arenaModalOpen && (
      <ArenaStudioModal
        isOpen={arenaModalOpen}
        onClose={() => setArenaModalOpen(false)}
        models={config?.models ?? []}
        defaultModel={model}
        initialPrompt={draft.trim() || null}
        onRefreshModels={refreshModels}
        onOpenConversation={(convId) => {
          void openConversation(convId);
        }}
      />
    )}

    {hermesModalOpen && (
      <HermesAgentModal
        key={user?.id ?? "anon"}
        userId={user?.id}
        isOpen={hermesModalOpen}
        onClose={() => {
          setHermesModalOpen(false);
          setHermesSeedPrompt("");
        }}
        models={config?.models ?? []}
        currentModel={model}
        initialPrompt={hermesSeedPrompt || draft.trim()}
        onRefreshModels={refreshModels}
        onOpenStudioAction={(action) => {
          setHermesModalOpen(false);
          executeChatToolAction(action);
        }}
        onInsertIntoChat={(text) => {
          setDraft((prev) => (prev ? `${prev}\n\n${text}` : text));
          textareaRef.current?.focus();
        }}
        onSkillCreated={(created) => {
          setSkills((prev) => [...prev, created]);
        }}
        onMemoryCreated={(created) => {
          setMemories((prev) => [...prev, created]);
        }}
      />
    )}

    <VisualDocModal
      isOpen={visualDocModalOpen}
      onClose={() => setVisualDocModalOpen(false)}
      activeConversationId={conversation?.id ?? null}
      attachedDocIds={activeVisualDocs.map(d => d.id)}
      initialDocId={visualDocModalInitialId}
      initialTab={visualDocModalTab}
      ocrEnabled={Boolean(config?.features.ocr)}
      demoMode={Boolean(config?.demo_mode)}
      onAttachToConversation={async (doc) => {
        if (conversation) {
          const updated = await attachVisualDocToConversation(conversation.id, doc.id);
          setConversation(updated);
        } else {
          setPendingVisualDocs(prev => (prev.some(item => item.id === doc.id) ? prev : [...prev, doc]));
        }
      }}
      onDetachFromConversation={async (docId) => {
        if (conversation) {
          const updated = await detachVisualDocFromConversation(conversation.id, docId);
          setConversation(updated);
        } else {
          setPendingVisualDocs(prev => prev.filter(item => item.id !== docId));
        }
      }}
      onStartChatWithDoc={async (doc, modelId) => {
        conversationIdRef.current = null;
        setConversation(null);
        setPendingVisualDocs([doc]);
        if (modelId) setModel(modelId);
        setDraft("");
        setTimeout(() => textareaRef.current?.focus(), 60);
      }}
      onStartVoiceWithDoc={async (doc, modelId) => {
        conversationIdRef.current = null;
        setConversation(null);
        setPendingVisualDocs([doc]);
        if (modelId) setModel(modelId);
        setDraft("");
        setFocusDiscussionOpen(true);
      }}
    />

    <VoiceFullscreenModal
      isOpen={voiceFullscreenOpen}
      onClose={() => setVoiceFullscreenOpen(false)}
      conversationId={conversation?.id ?? null}
      conversationTitle={conversation?.title || (activeVisualDocs[0]?.title ?? "Session Jarvis")}
      conversationModel={conversation?.model || model}
      messages={messages}
      streamingMessageId={streamingId}
      working={working}
      activeVisualDocs={activeVisualDocs}
      onEnsureConversation={async () => {
        if (conversation?.id) return conversation.id;
        const postData: Record<string, unknown> = { model };
        if (activeTopicSpaceId) postData.topic_space_id = activeTopicSpaceId;
        if (pendingCreativity !== null) postData.creativity = pendingCreativity;
        if (pendingSamplingParams !== null) postData.sampling_params = pendingSamplingParams;
        if (pendingVisualDocs.length > 0) {
          postData.visual_doc_ids = pendingVisualDocs.map(d => d.id);
          postData.title = pendingVisualDocs[0].title;
        }
        const created = await api<Conversation>("/conversations", {
          method: "POST",
          body: JSON.stringify(postData),
        });
        conversationIdRef.current = created.id;
        setConversation({ ...created, messages: created.messages ?? [] });
        setConversations(prev => [created, ...prev.filter(item => item.id !== created.id)]);
        if (pendingVisualDocs.length > 0) setPendingVisualDocs([]);
        return created.id;
      }}
      onConversationSynced={(updated) => {
        setConversation(old => ({
          ...updated,
          skills: updated.skills ?? old?.skills ?? [],
          visual_docs: updated.visual_docs ?? old?.visual_docs ?? [],
          messages: updated.messages ?? old?.messages ?? [],
        }));
        setConversations(prev => {
          const summaryItem: Conversation = {
            id: updated.id,
            title: updated.title,
            model: updated.model,
            theme: updated.theme,
            keywords: updated.keywords,
            topic_space_id: updated.topic_space_id,
            is_pinned: updated.is_pinned,
            creativity: updated.creativity,
            sampling_params: updated.sampling_params,
            created_at: updated.created_at,
            updated_at: updated.updated_at,
            summary: updated.summary,
            visual_docs: updated.visual_docs,
          };
          return [summaryItem, ...prev.filter(item => item.id !== updated.id)];
        });
      }}
      onUserMessageCreated={(userMsg) => {
        setConversation(old =>
          old
            ? {
                ...old,
                messages: (old.messages ?? []).some(m => m.id === userMsg.id)
                  ? old.messages
                  : [...(old.messages ?? []), userMsg],
              }
            : old,
        );
      }}
      onOpenFinanceLink={(sym, tab) => {
        setVoiceFullscreenOpen(false);
        openFinanceModal(sym || "", null, tab ?? null);
      }}
      onTriggerToolAction={(act) => {
        if (act.studio !== "voice_fullscreen") {
          setVoiceFullscreenOpen(false);
        }
        executeChatToolAction(act);
      }}
      onAttachVisualDoc={async (doc) => {
        if (conversation) {
          const updated = await attachVisualDocToConversation(conversation.id, doc.id);
          setConversation(updated);
        } else {
          setPendingVisualDocs(prev => (prev.some(item => item.id === doc.id) ? prev : [...prev, doc]));
        }
      }}
      onDetachVisualDoc={async (docId) => {
        if (conversation) {
          const updated = await detachVisualDocFromConversation(conversation.id, docId);
          setConversation(updated);
        } else {
          setPendingVisualDocs(prev => prev.filter(item => item.id !== docId));
        }
      }}
      onSendText={async (text) => {
        await send(undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, text);
      }}
      onStopStream={stopCurrentStream}
      jarvisConfig={config?.jarvis}
      ttsEnabled={Boolean(config?.features?.tts)}
      sttEnabled={Boolean(config?.features?.stt)}
      sttProvider={config?.voice?.stt_provider}
      voices={config?.voice?.voices ?? []}
      tones={config?.voice?.tones}
      selectedVoice={ttsVoice}
      selectedTone={ttsTone}
      playbackSpeed={ttsSpeed}
      autoReadEnabled={autoReadEnabled}
      speakingMessageId={speakingMessageId}
      isSpeechPaused={isSpeechPaused}
      loadingTtsMessageId={loadingTtsMessageId}
      speechEndTick={speechEndTick}
      onSelectVoice={handleSelectVoice}
      onSelectTone={handleSelectTone}
      onSelectSpeed={handleSelectSpeed}
      onToggleAutoRead={handleToggleAutoRead}
      onTogglePauseSpeech={togglePauseSpeech}
      onStopSpeech={stopSpeech}
      onSpeakMessage={handleToggleSpeakMessage}
    />

    <ChatFocusDiscussionModal
      isOpen={focusDiscussionOpen}
      onClose={() => setFocusDiscussionOpen(false)}
      conversationTitle={conversation?.title || activeVisualDocs[0]?.title || "Nouvelle discussion"}
      modelName={currentModelInfo?.name || model || ""}
      activeVisualDocs={activeVisualDocs}
      messages={messages}
      streamingMessageId={streamingId}
      working={working}
      sttEnabled={Boolean(config?.features?.stt)}
      sttProvider={config?.voice?.stt_provider}
      ttsEnabled={Boolean(config?.features?.tts)}
      autoReadEnabled={focusAutoRead}
      onToggleAutoRead={() => {
        setFocusAutoRead(old => {
          const next = !old;
          if (!next) {
            stopSpeech();
          }
          return next;
        });
      }}
      speakingMessageId={speakingMessageId}
      isSpeechPaused={isSpeechPaused}
      loadingTtsMessageId={loadingTtsMessageId}
      ttsProgress={ttsProgress}
      onTogglePauseSpeech={togglePauseSpeech}
      qaCacheHitsByMessageId={qaCacheHitsByMessageId}
      pendingQaPrompt={pendingQaPrompt}
      onAcceptQaPrompt={async () => {
        if (!pendingQaPrompt) return;
        const { question, match } = pendingQaPrompt;
        setPendingQaPrompt(null);
        await send(undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, question, undefined, undefined, false, match.id);
      }}
      onDeclineQaPrompt={async () => {
        if (!pendingQaPrompt) return;
        const { question } = pendingQaPrompt;
        setPendingQaPrompt(null);
        await send(undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, question, undefined, undefined, true);
      }}
      onDismissQaPrompt={() => setPendingQaPrompt(null)}
      onRegenerateWithoutQaCache={async (question) => {
        await send(undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, question, undefined, undefined, true);
      }}
      onSendText={async (text) => {
        await send(undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, text);
      }}
      onStopStream={stopCurrentStream}
      onSpeakMessage={handleToggleSpeakMessage}
      onStopSpeech={stopSpeech}
    />

    {linkTopicDialogOpen && conversation && (
      <div className="modal-backdrop" onClick={e => { if (e.target === e.currentTarget && !working) setLinkTopicDialogOpen(false); }}>
        <section className="modal" role="dialog" aria-modal="true" aria-labelledby="link-topic-title" style={{ maxWidth: 440 }}>
          <div className="modal-header">
            <span className="modal-icon" style={{ background: "#eff6ff", color: "#2563eb" }}>
              <FolderKanban size={20} />
            </span>
            <IconButton label="Fermer" disabled={working} onClick={() => setLinkTopicDialogOpen(false)}>
              <X size={18} />
            </IconButton>
          </div>
          <h2 id="link-topic-title">Associer à un espace thématique</h2>
          <p>
            Rattacher « {conversation.title} » à un espace permet de mutualiser sa mémoire, son suivi et ses acquis.
          </p>

          <div style={{ display: "flex", flexDirection: "column", gap: "8px", margin: "16px 0" }}>
            {conversation.topic_space_id && (
              <button
                type="button"
                className="secondary-button"
                style={{ justifyContent: "flex-start", color: "#dc2626" }}
                disabled={working}
                onClick={async () => {
                  try {
                    await unlinkConversationFromTopic(conversation.topic_space_id!, conversation.id);
                    await refreshConversations();
                    await refreshTopics();
                    const updated = await api<Conversation>(`/conversations/${conversation.id}`);
                    setConversation(updated);
                    setLinkTopicDialogOpen(false);
                  } catch (err) {
                    setError(errorMessage(err));
                  }
                }}
              >
                <Unlink size={15} />
                <span>Détacher de l&apos;espace actuel</span>
              </button>
            )}

            {topics.length > 0 && (
              <div>
                <label style={{ display: "block", fontSize: "11px", fontWeight: 600, color: "var(--text-secondary, #64748b)", marginBottom: "6px" }}>
                  Choisir un espace existant :
                </label>
                <div style={{ display: "flex", flexDirection: "column", gap: "6px", maxHeight: "180px", overflowY: "auto" }}>
                  {topics.map(t => {
                    const isSelected = conversation.topic_space_id === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        className="secondary-button"
                        style={{
                          justifyContent: "space-between",
                          padding: "8px 12px",
                          border: isSelected ? "2px solid #2563eb" : undefined,
                          background: isSelected ? "rgba(37,99,235,0.08)" : undefined,
                        }}
                        disabled={working || isSelected}
                        onClick={async () => {
                          try {
                            await linkConversationToTopic(t.id, conversation.id);
                            await refreshConversations();
                            await refreshTopics();
                            const updated = await api<Conversation>(`/conversations/${conversation.id}`);
                            setConversation(updated);
                            setLinkTopicDialogOpen(false);
                          } catch (err) {
                            setError(errorMessage(err));
                          }
                        }}
                      >
                        <span style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                          <span>{t.icon || "📌"}</span>
                          <strong style={{ fontSize: "12px" }}>{t.title}</strong>
                        </span>
                        {isSelected && <span style={{ fontSize: "11px", color: "#2563eb" }}>✓ Actif</span>}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <button
              type="button"
              className="primary-button"
              style={{ marginTop: "8px", justifyContent: "center" }}
              onClick={() => {
                setLinkTopicDialogOpen(false);
                setTopicModalId(null);
                setTopicModalOpen(true);
              }}
            >
              <Plus size={15} />
              <span>Créer un nouvel espace</span>
            </button>
          </div>

          <div className="modal-actions">
            <button type="button" className="secondary-button" onClick={() => setLinkTopicDialogOpen(false)}>
              Fermer
            </button>
          </div>
        </section>
      </div>
    )}

    <BrainCrystallizeModal
      source={crystallizeSource}
      onClose={() => setCrystallizeSource(null)}
    />

  </div>;
}
