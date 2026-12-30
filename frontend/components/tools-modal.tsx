"use client";

import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  BookOpen,
  Bot,
  Brain,
  Check,
  Code2,
  Compass,
  ExternalLink,
  Feather,
  FileText,
  Film,
  Globe,
  GraduationCap,
  GripVertical,
  ImagePlus,
  Languages,
  LayoutGrid,
  Link2,
  Newspaper,
  Palette,
  Pause,
  Play,
  Presentation,
  Puzzle,
  RotateCcw,
  Scale,
  Star,
  TrendingUp,
  Users,
  Volume2,
  X,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import type { DynamicComponentSummary } from "@/lib/api";
import {
  GOOGLE_LINKS,
  isSafeExternalHttpUrl,
  type ExternalLinkItem,
} from "@/lib/external-links-catalog";
import {
  buildStandaloneStudioHref,
  type StandaloneStudioParams,
  type StandaloneStudioSlug,
} from "@/lib/studio-standalone-registry";
import {
  applyCustomOrder,
  moveIdByDelta,
  reorderIdList,
  useToolsPreferences,
} from "@/lib/tools-preferences";
import { isModuleEnabled, standaloneSlugToUserModuleId } from "@/lib/user-modules";
import { useOfflineMode } from "@/lib/offline-mode";
import { ComponentIcon } from "./dynamic-component-renderer";
import { OfflineModeToggle } from "./offline-mode-toggle";
import { StudioFullscreenButton, useModalEscape, useStudioFullscreen } from "./studio-modal-controls";
import { LINK_ICON_MAP, ToolsLinksSection } from "./tools-links-section";
import styles from "./tools-modal.module.css";

export interface ToolsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenDeepSearch: () => void;
  onOpenLearn: () => void;
  onOpenBlog: () => void;
  onOpenCanvas: () => void;
  onOpenImageStudio: () => void;
  onOpenSoundStudio: () => void;
  onOpenMultiAgent: () => void;
  onOpenFinance: () => void;
  onOpenWebPages?: () => void;
  onOpenComponents?: () => void;
  onOpenComponentById?: (id: string) => void;
  onOpenHermes?: () => void;
  onOpenArena?: () => void;
  onOpenVisualDocs?: () => void;
  onOpenVideos?: () => void;
  onOpenPresentations?: () => void;
  onOpenBrain?: () => void;
  onOpenCode?: () => void;
  onOpenLanguage?: () => void;
  onOpenMiniaturePaint?: () => void;
  onOpenBooks?: () => void;
  onOpenWriting?: () => void;
  canvasFilesCount: number;
  visualDocsCount?: number;
  savedVideosCount?: number;
  presentationsCount?: number;
  componentsCount?: number;
  pinnedComponents?: DynamicComponentSummary[];
  isMultiAgentActive: boolean;
  autoMemoryEnabled: boolean;
  onToggleAutoMemory: () => void;
  disabledModules?: readonly string[];
}

type ThemeId = "all" | "favorites" | "knowledge" | "creation" | "analysis" | "dev" | "links";

const LINKS_TONE_VAR = "var(--chroma-cyan, #0891b2)";
const FAVORITES_TONE_VAR = "var(--chroma-amber, #d97706)";

interface StudioCardDef {
  id: string;
  title: string;
  desc: string;
  actionLabel: string;
  tooltip: string;
  badgeText: string;
  badgeActive?: boolean;
  icon: ReactNode;
  iconToneClass: string;
  externalOnly?: boolean;
  newTabSlug?: StandaloneStudioSlug;
  onClick: () => void;
}

interface StudioThemeGroup {
  id: Exclude<ThemeId, "all" | "favorites" | "links">;
  label: string;
  toneVar: string;
  cards: StudioCardDef[];
}

type OrderedSectionEntry =
  | { id: StudioThemeGroup["id"]; kind: "studios"; group: StudioThemeGroup }
  | { id: "links"; kind: "links" };

type FavoriteRenderItem =
  | { id: string; kind: "studio"; card: StudioCardDef; toneVar: string }
  | { id: string; kind: "link"; link: ExternalLinkItem };

export function ToolsModal({
  isOpen,
  onClose,
  onOpenDeepSearch,
  onOpenLearn,
  onOpenBlog,
  onOpenCanvas,
  onOpenImageStudio,
  onOpenSoundStudio,
  onOpenMultiAgent,
  onOpenFinance,
  onOpenWebPages,
  onOpenComponents,
  onOpenComponentById,
  onOpenHermes,
  onOpenArena,
  onOpenVisualDocs,
  onOpenVideos,
  onOpenPresentations,
  onOpenBrain,
  onOpenCode,
  onOpenLanguage,
  onOpenMiniaturePaint,
  onOpenBooks,
  onOpenWriting,
  canvasFilesCount,
  visualDocsCount = 0,
  savedVideosCount = 0,
  presentationsCount = 0,
  componentsCount = 0,
  pinnedComponents = [],
  isMultiAgentActive,
  autoMemoryEnabled,
  onToggleAutoMemory,
  disabledModules = [],
}: ToolsModalProps) {
  const [activeTheme, setActiveTheme] = useState<ThemeId>("all");
  const [isReordering, setIsReordering] = useState(false);
  const [dragState, setDragState] = useState<{ groupKey: string; fromId: string } | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const { isFullscreen, toggleFullscreen, backdropFsAttr, modalFsAttr } = useStudioFullscreen(false);
  const { isOffline } = useOfflineMode();
  const {
    prefs,
    favorites,
    favoriteSet,
    toggleFavorite,
    setFavoritesOrder,
    setGroupOrder,
    setCardOrderForGroup,
    resetOrder,
    hasCustomOrder,
  } = useToolsPreferences();
  useModalEscape(isOpen, onClose);

  if (!isOpen) return null;

  function handleSelect(action: () => void) {
    onClose();
    action();
  }

  function renderNewTabLink(slug: StandaloneStudioSlug, label: string, params?: StandaloneStudioParams) {
    return (
      <a
        href={buildStandaloneStudioHref(slug, params)}
        target="_blank"
        rel="noopener noreferrer"
        className={styles.newTabLink}
        onClick={onClose}
        title={`Ouvrir ${label} dans un nouvel onglet`}
        aria-label={`Ouvrir ${label} dans un nouvel onglet`}
      >
        <span>Onglet</span>
        <ExternalLink size={12} />
      </a>
    );
  }

  const knowledgeCards: StudioCardDef[] = [
    {
      id: "notes",
      title: "Deuxième Cerveau",
      desc: "Notes Markdown + YAML souveraines, audio temps réel/enregistré, fiches Bristol, flashcards SM-2 et Base de Connaissances par thèmes.",
      actionLabel: "Ouvrir le studio",
      tooltip: "Ouvrir le Deuxième Cerveau",
      badgeText: "Savoir",
      icon: <Brain size={19} />,
      iconToneClass: styles.toneIndigo,
      newTabSlug: "notes",
      onClick: onOpenBrain ?? (() => window.open(buildStandaloneStudioHref("notes"), "_blank", "noopener,noreferrer")),
    },
    ...(onOpenVisualDocs
      ? [
          {
            id: "visual-docs",
            title: "Documents Illustrés",
            desc: "Ingérez un PDF ou des photos de livret (règles de jeu, manuels) : réponses illustrées en direct avec schémas et pages cliquables [p. X].",
            actionLabel: "Ingérer ou interroger",
            tooltip: "Ingérer un PDF ou une série d'images (règles de jeu, manuels) avec Mistral OCR et schémas WebP",
            badgeText: visualDocsCount > 0 ? `${visualDocsCount} actif${visualDocsCount > 1 ? "s" : ""}` : "Mistral OCR · WebP",
            badgeActive: visualDocsCount > 0,
            icon: <BookOpen size={19} />,
            iconToneClass: styles.toneAccent,
            newTabSlug: "visual-docs" as StandaloneStudioSlug,
            onClick: onOpenVisualDocs,
          },
        ]
      : []),
    {
      id: "learn",
      title: "Cours & Formations",
      desc: "Cours & OCR, récitation guidée, flashcards 3D, quiz, 5 Profs IA, slides et fiches de révision.",
      actionLabel: "Accéder aux cours",
      tooltip: "Ouvrir mes cours et formations",
      badgeText: "Apprentissage",
      icon: <GraduationCap size={19} />,
      iconToneClass: styles.toneEmerald,
      newTabSlug: "learn",
      onClick: onOpenLearn,
    },
    {
      id: "books",
      title: "Fiches de Lecture",
      desc: "Fiches livres SearXNG (X pages ou chapitres), personnages, lieux, études de français, flashcards SM-2, quiz, notes & idées selon vos goûts.",
      actionLabel: "Ouvrir la bibliothèque",
      tooltip: "Ouvrir le Studio Fiches de Lecture & Découverte",
      badgeText: "SearXNG · SM-2",
      icon: <BookOpen size={19} />,
      iconToneClass: styles.toneAmber,
      newTabSlug: "books",
      onClick:
        onOpenBooks ??
        (() => window.open(buildStandaloneStudioHref("books"), "_blank", "noopener,noreferrer")),
    },
    {
      id: "doc-reader",
      title: "Lecteur de Documents",
      desc: "Liseuse locale 100 % hors-ligne : PDF, Word (.doc/.docx), RTF, TXT, Markdown, CSV et bibliothèque Bourse.",
      actionLabel: "Ouvrir le lecteur",
      tooltip: "Ouvrir le Lecteur de Documents dans son onglet",
      badgeText: "PDF · DOC · TXT",
      icon: <FileText size={19} />,
      iconToneClass: styles.toneIndigo,
      newTabSlug: "doc-reader",
      onClick: () => window.open(buildStandaloneStudioHref("doc-reader"), "_blank", "noopener,noreferrer"),
    },
    {
      id: "writing",
      title: "Création Littéraire",
      desc: "Traitement de texte WYSIWYG hors-ligne, ouvrages & chapitres, 10 écrivains célèbres, ateliers (élèves & prof) et scénarios illustrés.",
      actionLabel: "Ouvrir le studio",
      tooltip: "Ouvrir le Studio Création Littéraire",
      badgeText: "Hors-ligne · 3 Modes",
      icon: <Feather size={19} />,
      iconToneClass: styles.toneAmber,
      newTabSlug: "writing",
      onClick:
        onOpenWriting ??
        (() => window.open(buildStandaloneStudioHref("writing"), "_blank", "noopener,noreferrer")),
    },
    {
      id: "language",
      title: "Studio Langues",
      desc: "15 langues : conversation vocale en situation, vocabulaire prononcé à répéter, quiz et révisions espacées.",
      actionLabel: "Ouvrir le studio",
      tooltip: "Ouvrir le Studio Langues",
      badgeText: "Apprentissage",
      icon: <Languages size={19} />,
      iconToneClass: styles.toneEmerald,
      newTabSlug: "language",
      onClick: onOpenLanguage ?? (() => window.open(buildStandaloneStudioHref("language"), "_blank", "noopener,noreferrer")),
    },
  ];

  const creationCards: StudioCardDef[] = [
    ...(onOpenPresentations
      ? [
          {
            id: "presentations",
            title: "Studio Présentations",
            desc: "Transformez vos consignes, textes, PDF et fichiers .doc en présentations 16:9 illustrées avec styles prédéfinis et export PDF.",
            actionLabel: "Créer une présentation",
            tooltip: "Ouvrir le Studio Présentations façon NotebookLM",
            badgeText: presentationsCount > 0 ? `${presentationsCount} deck${presentationsCount > 1 ? "s" : ""}` : "NotebookLM · Nano Banana Pro",
            badgeActive: presentationsCount > 0,
            icon: <Presentation size={19} />,
            iconToneClass: styles.toneAccent,
            newTabSlug: "presentations" as StandaloneStudioSlug,
            onClick: onOpenPresentations,
          },
        ]
      : []),
    {
      id: "images",
      title: "Studio Image",
      desc: "Génération et retouche d'illustrations artistiques et visuels haute résolution.",
      actionLabel: "Créer des images",
      tooltip: "Ouvrir le Studio Image",
      badgeText: "Studio IA",
      icon: <ImagePlus size={19} />,
      iconToneClass: styles.toneCrimson,
      newTabSlug: "images",
      onClick: onOpenImageStudio,
    },
    ...(onOpenWebPages
      ? [
          {
            id: "pages",
            title: "monClair Pages",
            desc: "Générateur de pages web interactives autonomes (HTML/CSS/SVG/JS) sans serveur ni compilation.",
            actionLabel: "Générer une page web",
            tooltip: "Ouvrir monClair Pages",
            badgeText: "HTML5 · Autonome",
            icon: <Globe size={19} />,
            iconToneClass: styles.toneInfo,
            newTabSlug: "pages" as StandaloneStudioSlug,
            onClick: onOpenWebPages,
          },
        ]
      : []),
    {
      id: "sounds",
      title: "Sons, Voix & Musique",
      desc: "Composition musicale (Google Lyria 4 & Eleven Music), voix/dialogues (Gemini TTS & Chirp 3) et effets sonores.",
      actionLabel: "Composer de l'audio",
      tooltip: "Ouvrir le Studio Son, Voix & Musique",
      badgeText: "Vertex AI · ElevenLabs",
      icon: <Volume2 size={19} />,
      iconToneClass: styles.toneAmber,
      newTabSlug: "sounds",
      onClick: onOpenSoundStudio,
    },
    {
      id: "blogs",
      title: "Blogs d'actualité",
      desc: "Synthèses d'articles et veille d'actualité générées automatiquement via SearXNG.",
      actionLabel: "Lire les articles",
      tooltip: "Ouvrir mes blogs",
      badgeText: "Veille web",
      icon: <Newspaper size={19} />,
      iconToneClass: styles.toneAmber,
      newTabSlug: "blogs",
      onClick: onOpenBlog,
    },
    {
      id: "miniature-paint",
      title: "Atelier Peinture Figurines",
      desc: "Roue RYB 60/30/10, ombres sur objets 3D, NMM/glacis/lavis, dégradés, mélanges Kubelka-Munk & Hue Shifting.",
      actionLabel: "Ouvrir l'atelier",
      tooltip: "Ouvrir l'Atelier Peinture Figurines (100 % hors-ligne)",
      badgeText: "3D · Kubelka-Munk",
      icon: <Palette size={19} />,
      iconToneClass: styles.toneCrimson,
      newTabSlug: "miniature-paint",
      onClick:
        onOpenMiniaturePaint ??
        (() => window.open(buildStandaloneStudioHref("miniature-paint"), "_blank", "noopener,noreferrer")),
    },
    {
      id: "interior",
      title: "Aménagement d'Intérieur",
      desc: "Photos de pièces, plans 2D, roue chromatique & neutres, matériauthèque perso, Architecte IA et rendus Avant/Après.",
      actionLabel: "Ouvrir le studio",
      tooltip: "Ouvrir le Studio Aménagement d'Intérieur",
      badgeText: "Avant / Après",
      icon: <Palette size={19} />,
      iconToneClass: styles.toneEmerald,
      newTabSlug: "interior",
      onClick: () => window.open(buildStandaloneStudioHref("interior"), "_blank", "noopener,noreferrer"),
    },
  ];

  const analysisCards: StudioCardDef[] = [
    {
      id: "finance",
      title: "Marchés Financiers",
      desc: "Courbes de cours boursiers en direct, graphiques interactifs, screener, backtest et fondamentaux.",
      actionLabel: "Voir les cotations",
      tooltip: "Ouvrir le tableau de bord financier",
      badgeText: "Cotations",
      icon: <TrendingUp size={19} />,
      iconToneClass: styles.toneEmerald,
      newTabSlug: "finance",
      onClick: onOpenFinance,
    },
    {
      id: "deepsearch",
      title: "DeepSearch",
      desc: "Recherche approfondie multi-sources, analyse critique et grands rapports HTML structurés.",
      actionLabel: "Consulter les rapports",
      tooltip: "Ouvrir DeepSearch",
      badgeText: "SearXNG",
      icon: <Compass size={19} />,
      iconToneClass: styles.toneInfo,
      newTabSlug: "deepsearch",
      onClick: onOpenDeepSearch,
    },
    ...(onOpenVideos
      ? [
          {
            id: "videos",
            title: "Mes Vidéos",
            desc: "Retrouvez toutes vos vidéos YouTube importées : titres, liens, transcriptions intégrales et résumés structurés.",
            actionLabel: "Ouvrir ma vidéothèque",
            tooltip: "Ouvrir votre espace Mes Vidéos",
            badgeText: savedVideosCount > 0 ? `${savedVideosCount} vidéo${savedVideosCount > 1 ? "s" : ""}` : "YouTube · Transcript",
            badgeActive: savedVideosCount > 0,
            icon: <Film size={19} />,
            iconToneClass: styles.toneCrimson,
            newTabSlug: "videos" as StandaloneStudioSlug,
            onClick: onOpenVideos,
          },
        ]
      : []),
    {
      id: "multiagent",
      title: "Conseil IA",
      desc: "Débat contradictoire ou synthèse collaborative entre plusieurs modèles et experts IA.",
      actionLabel: "Configurer le conseil",
      tooltip: "Ouvrir le Conseil Multi-Agents",
      badgeText: isMultiAgentActive ? "Actif" : "Délibération",
      badgeActive: isMultiAgentActive,
      icon: <Users size={19} />,
      iconToneClass: styles.toneAccent,
      onClick: onOpenMultiAgent,
    },
  ];

  const devCards: StudioCardDef[] = [
    {
      id: "code",
      title: "Studio Code",
      desc: "Apprends un langage ou une techno : exercices progressifs L1→L5, éditeur avec coloration syntaxique, coach IA et flashcards SM-2.",
      actionLabel: "Ouvrir le studio",
      tooltip: "Ouvrir le Studio Code",
      badgeText: "Apprentissage",
      icon: <Code2 size={19} />,
      iconToneClass: styles.toneIndigo,
      newTabSlug: "code",
      onClick: onOpenCode ?? (() => window.open(buildStandaloneStudioHref("code"), "_blank", "noopener,noreferrer")),
    },
    {
      id: "canvas",
      title: "Canvas Code",
      desc: "Éditeur multi-fichiers interactif avec aperçu en direct et téléchargement .zip.",
      actionLabel: "Ouvrir le Canvas",
      tooltip: "Ouvrir le Canvas Code",
      badgeText: canvasFilesCount > 0 ? `${canvasFilesCount} fichier${canvasFilesCount > 1 ? "s" : ""}` : "Éditeur",
      badgeActive: canvasFilesCount > 0,
      icon: <Code2 size={19} />,
      iconToneClass: styles.toneAccent,
      onClick: onOpenCanvas,
    },
    ...(onOpenComponents
      ? [
          {
            id: "components",
            title: "Mes Composants",
            desc: "Créez vos propres outils IA dynamiques par assemblage de briques ou Wizard (Web, Finance, Docs, Médias, Tchat).",
            actionLabel: "Ouvrir la fabrique",
            tooltip: "Ouvrir votre bibliothèque et fabrique de composants dynamiques",
            badgeText: componentsCount > 0 ? `${componentsCount} outil${componentsCount > 1 ? "s" : ""}` : "Wizard · Briques IA",
            badgeActive: componentsCount > 0,
            icon: <Puzzle size={19} />,
            iconToneClass: styles.toneAccent,
            newTabSlug: "components" as StandaloneStudioSlug,
            onClick: onOpenComponents,
          },
        ]
      : []),
    ...(onOpenArena
      ? [
          {
            id: "arena",
            title: "Arène de Réflexion",
            desc: "Confrontez 2 à 6 modèles de réflexion (Round 1 à l'aveugle, critiques croisées, chaînes de pensée et Verdict Juge).",
            actionLabel: "Lancer un débat",
            tooltip: "Ouvrir le Studio Arène de Réflexion",
            badgeText: "2–6 Modèles · Thinking",
            icon: <Scale size={19} />,
            iconToneClass: styles.toneAccent,
            newTabSlug: "arena" as StandaloneStudioSlug,
            onClick: onOpenArena,
          },
        ]
      : []),
    ...(onOpenHermes
      ? [
          {
            id: "hermes",
            title: "Hermes Agent",
            desc: "Agent autonome à boucle d'outils, mémoire persistante USER.md et création de compétences.",
            actionLabel: "Lancer une mission",
            tooltip: "Ouvrir Hermes Agent (Nous Research)",
            badgeText: "Nous Research · Agent",
            icon: <Bot size={19} />,
            iconToneClass: styles.toneAccent,
            newTabSlug: "hermes" as StandaloneStudioSlug,
            onClick: onOpenHermes,
          },
        ]
      : []),
  ];

  const isCardVisible = (card: StudioCardDef): boolean => {
    const modId = standaloneSlugToUserModuleId(card.newTabSlug ?? card.id);
    return modId ? isModuleEnabled(disabledModules, modId) : true;
  };

  const allThemeGroups: StudioThemeGroup[] = [
    { id: "knowledge", label: "Savoir & Apprentissage", toneVar: "var(--chroma-indigo, #4f46e5)", cards: knowledgeCards.filter(isCardVisible) },
    { id: "creation", label: "Création & Médias", toneVar: "var(--chroma-rose, #e11d48)", cards: creationCards.filter(isCardVisible) },
    { id: "analysis", label: "Analyse, Veille & Marchés", toneVar: "var(--chroma-emerald, #059669)", cards: analysisCards.filter(isCardVisible) },
    { id: "dev", label: "Développement & Agents", toneVar: "var(--chroma-amber, #d97706)", cards: devCards.filter(isCardVisible) },
  ];
  const themeGroups: StudioThemeGroup[] = allThemeGroups
    .filter((grp) => grp.cards.length > 0)
    .map((grp) => ({
      ...grp,
      cards: applyCustomOrder(grp.cards, prefs.cardOrderByGroup[grp.id]),
    }));

  const defaultSections: OrderedSectionEntry[] = [
    ...themeGroups.map((group) => ({ id: group.id, kind: "studios" as const, group })),
    { id: "links", kind: "links" },
  ];
  const orderedSections = applyCustomOrder(defaultSections, prefs.groupOrder);
  const orderedSectionIds = orderedSections.map((sec) => sec.id);

  // Construire la liste des Favoris (Studios visibles + Liens Google) dans l'ordre exact de l'utilisateur
  const studioLookup = new Map<string, { card: StudioCardDef; toneVar: string }>();
  for (const grp of themeGroups) {
    for (const card of grp.cards) {
      studioLookup.set(card.id, { card, toneVar: grp.toneVar });
    }
  }
  const linkLookup = new Map<string, ExternalLinkItem>();
  for (const link of GOOGLE_LINKS) {
    if (isSafeExternalHttpUrl(link.url)) {
      linkLookup.set(link.id, link);
    }
  }
  const favoriteItems: FavoriteRenderItem[] = [];
  for (const favId of favorites) {
    const studioMatch = studioLookup.get(favId);
    if (studioMatch) {
      favoriteItems.push({ id: favId, kind: "studio", card: studioMatch.card, toneVar: studioMatch.toneVar });
      continue;
    }
    const linkMatch = linkLookup.get(favId);
    if (linkMatch) {
      favoriteItems.push({ id: favId, kind: "link", link: linkMatch });
    }
  }
  const favoriteItemIds = favoriteItems.map((item) => item.id);

  const effectiveTheme: ThemeId =
    activeTheme === "all" ||
    activeTheme === "links" ||
    (activeTheme === "favorites" && favoriteItems.length > 0) ||
    themeGroups.some((g) => g.id === activeTheme)
      ? activeTheme
      : "all";

  const visibleSections: OrderedSectionEntry[] =
    effectiveTheme === "all"
      ? orderedSections
      : effectiveTheme === "favorites"
        ? []
        : orderedSections.filter((sec) => sec.id === effectiveTheme);
  const showFavoritesSection =
    favoriteItems.length > 0 && (effectiveTheme === "all" || effectiveTheme === "favorites");
  const showPinnedComponents =
    isModuleEnabled(disabledModules, "components") &&
    pinnedComponents.length > 0 &&
    Boolean(onOpenComponentById);

  function renderStudioCard(
    card: StudioCardDef,
    toneVar: string,
    groupKey: string,
    index: number,
    orderedIds: string[],
    onUpdateOrder: (nextIds: string[]) => void,
  ) {
    const fav = favoriteSet.has(card.id);
    const isDropTarget = isReordering && dropTargetId === card.id && dragState?.groupKey === groupKey;

    return (
      <article
        key={`${groupKey}:${card.id}`}
        draggable={isReordering}
        onDragStart={(e) => {
          if (!isReordering) return;
          setDragState({ groupKey, fromId: card.id });
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", card.id);
        }}
        onDragOver={(e) => {
          if (!isReordering || !dragState || dragState.groupKey !== groupKey) return;
          e.preventDefault();
          if (dropTargetId !== card.id) setDropTargetId(card.id);
        }}
        onDragLeave={() => {
          if (dropTargetId === card.id) setDropTargetId(null);
        }}
        onDrop={(e) => {
          if (!isReordering) return;
          e.preventDefault();
          if (dragState && dragState.groupKey === groupKey && dragState.fromId !== card.id) {
            onUpdateOrder(reorderIdList(orderedIds, dragState.fromId, card.id));
          }
          setDragState(null);
          setDropTargetId(null);
        }}
        onDragEnd={() => {
          setDragState(null);
          setDropTargetId(null);
        }}
        className={`${styles.toolCard} ${isReordering ? styles.cardReordering : ""} ${isDropTarget ? styles.cardDropTarget : ""}`}
        style={{ borderTop: `3px solid ${toneVar}` }}
      >
        <button
          type="button"
          className={`${styles.starBtn} ${styles.starBtnFloating} ${fav ? styles.starBtnActive : ""}`}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            toggleFavorite(card.id);
          }}
          aria-pressed={fav}
          aria-label={fav ? `Retirer ${card.title} des favoris` : `Ajouter ${card.title} aux favoris`}
          title={fav ? "Retirer des favoris" : "Ajouter aux favoris"}
        >
          <Star size={14} fill={fav ? "currentColor" : "none"} aria-hidden="true" />
        </button>

        {isReordering ? (
          <>
            <div className={styles.toolCardBody}>
              <div className={`${styles.toolCardHeader} ${styles.toolCardHeaderWithStar}`}>
                <div className={`${styles.toolIconWrap} ${card.iconToneClass}`}>{card.icon}</div>
                <span className={styles.dragGrip} aria-hidden="true">
                  <GripVertical size={14} />
                </span>
              </div>
              <h4 className={styles.toolTitle}>{card.title}</h4>
              <p className={styles.toolDesc}>{card.desc}</p>
            </div>
            <div className={styles.reorderCardFooter}>
              <span className={styles.toolTag}>{card.badgeText}</span>
              <div className={styles.reorderMoveBtns}>
                <button
                  type="button"
                  className={styles.reorderMiniBtn}
                  disabled={index === 0}
                  onClick={() => onUpdateOrder(moveIdByDelta(orderedIds, card.id, -1))}
                  aria-label={`Déplacer ${card.title} vers la gauche`}
                  title="Déplacer avant"
                >
                  <ArrowLeft size={12} />
                </button>
                <button
                  type="button"
                  className={styles.reorderMiniBtn}
                  disabled={index === orderedIds.length - 1}
                  onClick={() => onUpdateOrder(moveIdByDelta(orderedIds, card.id, 1))}
                  aria-label={`Déplacer ${card.title} vers la droite`}
                  title="Déplacer après"
                >
                  <ArrowRight size={12} />
                </button>
              </div>
            </div>
          </>
        ) : (
          <>
            <button
              type="button"
              className={styles.toolCardBody}
              onClick={() => handleSelect(card.onClick)}
              title={card.tooltip}
            >
              <div className={`${styles.toolCardHeader} ${styles.toolCardHeaderWithStar}`}>
                <div className={`${styles.toolIconWrap} ${card.iconToneClass}`}>{card.icon}</div>
                <span className={`${styles.toolTag} ${card.badgeActive ? styles.active : ""}`}>
                  {card.badgeText}
                </span>
              </div>
              <h4 className={styles.toolTitle}>{card.title}</h4>
              <p className={styles.toolDesc}>{card.desc}</p>
            </button>
            <div className={styles.toolCardFooter}>
              <button
                type="button"
                className={styles.toolPrimaryBtn}
                onClick={() => handleSelect(card.onClick)}
                title={card.tooltip}
              >
                <span className={styles.toolPrimaryLabel}>{card.actionLabel}</span>
                {card.externalOnly ? (
                  <ExternalLink size={14} className={styles.toolPrimaryArrow} />
                ) : (
                  <ArrowRight size={14} className={styles.toolPrimaryArrow} />
                )}
              </button>
              {card.newTabSlug && renderNewTabLink(card.newTabSlug, card.title)}
            </div>
          </>
        )}
      </article>
    );
  }

  function renderFavoriteLinkCard(link: ExternalLinkItem, index: number) {
    const Icon = LINK_ICON_MAP[link.icon] ?? Link2;
    const isDropTarget = isReordering && dropTargetId === link.id && dragState?.groupKey === "favorites";

    return (
      <article
        key={`favorites:${link.id}`}
        draggable={isReordering}
        onDragStart={(e) => {
          if (!isReordering) return;
          setDragState({ groupKey: "favorites", fromId: link.id });
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", link.id);
        }}
        onDragOver={(e) => {
          if (!isReordering || !dragState || dragState.groupKey !== "favorites") return;
          e.preventDefault();
          if (dropTargetId !== link.id) setDropTargetId(link.id);
        }}
        onDragLeave={() => {
          if (dropTargetId === link.id) setDropTargetId(null);
        }}
        onDrop={(e) => {
          if (!isReordering) return;
          e.preventDefault();
          if (dragState && dragState.groupKey === "favorites" && dragState.fromId !== link.id) {
            setFavoritesOrder(reorderIdList(favoriteItemIds, dragState.fromId, link.id));
          }
          setDragState(null);
          setDropTargetId(null);
        }}
        onDragEnd={() => {
          setDragState(null);
          setDropTargetId(null);
        }}
        className={`${styles.toolCard} ${styles.linkCardWrap} ${isReordering ? styles.cardReordering : ""} ${isDropTarget ? styles.cardDropTarget : ""}`}
        style={{ borderTop: `3px solid ${LINKS_TONE_VAR}` }}
      >
        <button
          type="button"
          className={`${styles.starBtn} ${styles.starBtnFloating} ${styles.starBtnActive}`}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            toggleFavorite(link.id);
          }}
          aria-pressed
          aria-label={`Retirer ${link.title} des favoris`}
          title="Retirer des favoris"
        >
          <Star size={14} fill="currentColor" aria-hidden="true" />
        </button>

        {isReordering ? (
          <>
            <div className={styles.linkCardBody}>
              <div className={`${styles.toolCardHeader} ${styles.toolCardHeaderWithStar}`}>
                <div className={`${styles.toolIconWrap} ${styles.toneIndigo}`}>
                  <Icon size={18} />
                </div>
                <span className={styles.dragGrip} aria-hidden="true">
                  <GripVertical size={14} />
                </span>
              </div>
              <h4 className={styles.toolTitle}>{link.title}</h4>
              <p className={styles.toolDesc}>{link.desc}</p>
            </div>
            <div className={styles.reorderCardFooter}>
              <span className={styles.linkDomain}>{link.domain}</span>
              <div className={styles.reorderMoveBtns}>
                <button
                  type="button"
                  className={styles.reorderMiniBtn}
                  disabled={index === 0}
                  onClick={() => setFavoritesOrder(moveIdByDelta(favoriteItemIds, link.id, -1))}
                  aria-label={`Déplacer ${link.title} vers la gauche`}
                  title="Déplacer avant"
                >
                  <ArrowLeft size={12} />
                </button>
                <button
                  type="button"
                  className={styles.reorderMiniBtn}
                  disabled={index === favoriteItemIds.length - 1}
                  onClick={() => setFavoritesOrder(moveIdByDelta(favoriteItemIds, link.id, 1))}
                  aria-label={`Déplacer ${link.title} vers la droite`}
                  title="Déplacer après"
                >
                  <ArrowRight size={12} />
                </button>
              </div>
            </div>
          </>
        ) : (
          <a
            href={link.url}
            target="_blank"
            rel="noopener noreferrer"
            className={styles.linkCard}
            onClick={onClose}
            title={`Ouvrir ${link.title} (${link.domain}) dans un nouvel onglet`}
          >
            <div className={styles.linkCardBody}>
              <div className={`${styles.toolCardHeader} ${styles.toolCardHeaderWithStar}`}>
                <div className={`${styles.toolIconWrap} ${styles.toneIndigo}`}>
                  <Icon size={18} />
                </div>
                <span className={styles.toolTag}>{link.badge}</span>
              </div>
              <h4 className={styles.toolTitle}>{link.title}</h4>
              <p className={styles.toolDesc}>{link.desc}</p>
            </div>
            <div className={styles.linkCardFooter}>
              <span className={styles.linkDomain}>{link.domain}</span>
              <span className={styles.linkOpenPill}>
                <span>Ouvrir</span>
                <ExternalLink size={12} aria-hidden="true" />
              </span>
            </div>
          </a>
        )}
      </article>
    );
  }

  return (
    <div
      className={styles.backdrop}
      data-studio-backdrop-fullscreen={backdropFsAttr}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="tools-modal-title"
      onKeyDown={(e) => {
        if (e.code === "Escape") onClose();
      }}
    >
      <div
        className={styles.modal}
        data-studio-modal-fullscreen={modalFsAttr}
        onClick={(e) => e.stopPropagation()}
      >
        <header className={styles.header}>
          <div className={styles.headerLeft}>
            <div className={styles.headerIcon}>
              <LayoutGrid size={22} />
            </div>
            <div>
              <h2 id="tools-modal-title" className={styles.headerTitle}>
                Boîte à outils &amp; Studios IA
              </h2>
              <p className={styles.headerSubtitle}>
                Vos studios classés par thèmes et vos liens rapides vers les outils Google.
              </p>
            </div>
          </div>
          <div className={styles.headerControls}>
            <OfflineModeToggle variant="compact" />
            <StudioFullscreenButton
              isFullscreen={isFullscreen}
              onToggle={toggleFullscreen}
              className={styles.closeButton}
              size={16}
            />
            <button
              type="button"
              className={styles.closeButton}
              onClick={onClose}
              aria-label="Fermer la boîte à outils"
              title="Fermer (Échap)"
            >
              <X size={18} />
            </button>
          </div>
        </header>

        <div className={styles.body}>
          {/* Carte Mémorisation continue */}
          <div className={`${styles.memoryCard} ${!autoMemoryEnabled ? styles.isPaused : ""}`}>
            <div className={styles.memoryCardLeft}>
              <div className={styles.memoryCardIcon}>
                <Brain size={20} />
              </div>
              <div className={styles.memoryCardContent}>
                <div className={styles.memoryCardTitleRow}>
                  <span className={styles.memoryCardTitle}>Mémorisation continue</span>
                  <span className={`${styles.memoryStatusBadge} ${!autoMemoryEnabled || isOffline ? styles.paused : ""}`}>
                    <span className={styles.memoryStatusDot} />
                    {isOffline ? "Hors-ligne (consultation locale)" : autoMemoryEnabled ? "Active" : "En pause"}
                  </span>
                </div>
                <p className={styles.memoryCardDesc}>
                  {autoMemoryEnabled
                    ? "L'assistant IA mémorise automatiquement vos préférences, compétences et informations clés au fil des échanges."
                    : "La capture de souvenirs est suspendue. Aucun nouveau fait ne sera enregistré dans votre mémoire."}
                </p>
              </div>
            </div>
            <button
              type="button"
              className={`${styles.memoryToggleButton} ${autoMemoryEnabled ? styles.btnActive : styles.btnPaused}`}
              onClick={onToggleAutoMemory}
              title={autoMemoryEnabled ? "Mettre la mémorisation en pause à la demande" : "Activer la mémorisation automatique"}
            >
              {autoMemoryEnabled ? (
                <>
                  <Pause size={14} />
                  <span>Désactiver</span>
                </>
              ) : (
                <>
                  <Play size={14} />
                  <span>Activer</span>
                </>
              )}
            </button>
          </div>

          {showPinnedComponents && onOpenComponentById && (
            <div>
              <h3 className={styles.sectionTitle}>Mes Composants Épinglés</h3>
              <div className={styles.grid}>
                {pinnedComponents.map((comp) => (
                  <article key={comp.id} className={styles.toolCard}>
                    <button
                      type="button"
                      className={styles.toolCardBody}
                      onClick={() => handleSelect(() => onOpenComponentById(comp.id))}
                      title={comp.tagline || comp.mission || comp.name}
                    >
                      <div className={styles.toolCardHeader}>
                        <div className={`${styles.toolIconWrap} ${styles.toneAccent}`}>
                          <ComponentIcon icon={comp.icon} size={19} />
                        </div>
                        <span className={`${styles.toolTag} ${styles.active}`}>Épinglé</span>
                      </div>
                      <h4 className={styles.toolTitle}>{comp.name}</h4>
                      <p className={styles.toolDesc}>
                        {comp.tagline || comp.mission || "Composant dynamique personnalisé."}
                      </p>
                    </button>
                    <div className={styles.toolCardFooter}>
                      <button
                        type="button"
                        className={styles.toolPrimaryBtn}
                        onClick={() => handleSelect(() => onOpenComponentById(comp.id))}
                      >
                        <span className={styles.toolPrimaryLabel}>Ouvrir le composant</span>
                        <ArrowRight size={14} className={styles.toolPrimaryArrow} />
                      </button>
                      {renderNewTabLink("components", comp.name, { id: comp.id, posture: "use" })}
                    </div>
                  </article>
                ))}
              </div>
            </div>
          )}

          {/* Filtre rapide par thèmes + Contrôles de réorganisation */}
          <div className={styles.themeTabsRow}>
            <div className={styles.themeTabsBar} role="tablist" aria-label="Filtrer les studios par thème">
              <button
                type="button"
                role="tab"
                aria-selected={effectiveTheme === "all"}
                className={`${styles.themeTabBtn} ${effectiveTheme === "all" ? styles.themeTabBtnActive : ""}`}
                onClick={() => setActiveTheme("all")}
              >
                Tous les thèmes
              </button>
              {favoriteItems.length > 0 && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={effectiveTheme === "favorites"}
                  className={`${styles.themeTabBtn} ${effectiveTheme === "favorites" ? styles.themeTabBtnActive : ""}`}
                  style={
                    effectiveTheme === "favorites"
                      ? {
                          color: FAVORITES_TONE_VAR,
                          borderColor: `color-mix(in srgb, ${FAVORITES_TONE_VAR} 45%, var(--border-subtle))`,
                          background: `color-mix(in srgb, ${FAVORITES_TONE_VAR} 11%, var(--bg-surface))`,
                        }
                      : undefined
                  }
                  onClick={() => setActiveTheme("favorites")}
                >
                  <Star size={11} fill="currentColor" style={{ color: FAVORITES_TONE_VAR }} aria-hidden="true" />
                  <span>Favoris ({favoriteItems.length})</span>
                </button>
              )}
              {orderedSections.map((sec) => {
                if (sec.kind === "links") {
                  const active = effectiveTheme === "links";
                  return (
                    <button
                      key="links"
                      type="button"
                      role="tab"
                      aria-selected={active}
                      className={`${styles.themeTabBtn} ${active ? styles.themeTabBtnActive : ""}`}
                      style={
                        active
                          ? {
                              color: LINKS_TONE_VAR,
                              borderColor: `color-mix(in srgb, ${LINKS_TONE_VAR} 45%, var(--border-subtle))`,
                              background: `color-mix(in srgb, ${LINKS_TONE_VAR} 11%, var(--bg-surface))`,
                            }
                          : undefined
                      }
                      onClick={() => setActiveTheme("links")}
                    >
                      <span className={styles.themeTabDot} style={{ background: LINKS_TONE_VAR }} aria-hidden="true" />
                      <span>Liens</span>
                    </button>
                  );
                }
                const grp = sec.group;
                const active = effectiveTheme === grp.id;
                return (
                  <button
                    key={grp.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    className={`${styles.themeTabBtn} ${active ? styles.themeTabBtnActive : ""}`}
                    style={
                      active
                        ? {
                            color: grp.toneVar,
                            borderColor: `color-mix(in srgb, ${grp.toneVar} 45%, var(--border-subtle))`,
                            background: `color-mix(in srgb, ${grp.toneVar} 11%, var(--bg-surface))`,
                          }
                        : undefined
                    }
                    onClick={() => setActiveTheme(grp.id)}
                  >
                    <span className={styles.themeTabDot} style={{ background: grp.toneVar }} aria-hidden="true" />
                    <span>{grp.label}</span>
                  </button>
                );
              })}
            </div>

            <div className={styles.reorderActionsBar}>
              {isReordering && hasCustomOrder && (
                <button
                  type="button"
                  className={styles.reorderResetBtn}
                  onClick={resetOrder}
                  title="Rétablir l'ordre par défaut des groupes et des cartes (conserve vos favoris)"
                >
                  <RotateCcw size={12} aria-hidden="true" />
                  <span>Réinitialiser l&apos;ordre</span>
                </button>
              )}
              <button
                type="button"
                className={`${styles.reorderToggleBtn} ${isReordering ? styles.reorderToggleBtnActive : ""}`}
                onClick={() => {
                  setIsReordering((prev) => !prev);
                  setDragState(null);
                  setDropTargetId(null);
                }}
                aria-pressed={isReordering}
                title={
                  isReordering
                    ? "Terminer la réorganisation"
                    : "Réorganiser les cartes et l'ordre des sections"
                }
              >
                {isReordering ? (
                  <>
                    <Check size={13} aria-hidden="true" />
                    <span>Terminé</span>
                  </>
                ) : (
                  <>
                    <ArrowUpDown size={13} aria-hidden="true" />
                    <span>Réorganiser</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {isReordering && (
            <div className={styles.reorderHintBanner} role="status">
              Glissez-déposez les cartes ou utilisez les flèches pour réordonner vos favoris, vos studios, vos liens et vos sections.
            </div>
          )}

          {/* Groupes thématiques colorés + Mes Favoris */}
          <div className={styles.themeGroupsStack}>
            {showFavoritesSection && (
              <section className={styles.themeGroupSection} aria-labelledby="tools-favorites-title">
                <div className={styles.themeGroupHeader}>
                  <span
                    id="tools-favorites-title"
                    className={styles.themeGroupBadge}
                    style={{ color: FAVORITES_TONE_VAR }}
                  >
                    <Star size={13} fill="currentColor" aria-hidden="true" />
                    <span>Mes Favoris</span>
                  </span>
                  <span className={styles.themeGroupCount}>
                    {favoriteItems.length} favori{favoriteItems.length > 1 ? "s" : ""}
                  </span>
                </div>
                <div className={styles.grid}>
                  {favoriteItems.map((item, idx) =>
                    item.kind === "studio"
                      ? renderStudioCard(
                          item.card,
                          item.toneVar,
                          "favorites",
                          idx,
                          favoriteItemIds,
                          setFavoritesOrder,
                        )
                      : renderFavoriteLinkCard(item.link, idx),
                  )}
                </div>
              </section>
            )}

            {visibleSections.map((sec) => {
              const secIdx = orderedSectionIds.indexOf(sec.id);
              const canUp = effectiveTheme === "all" && secIdx > 0;
              const canDown = effectiveTheme === "all" && secIdx >= 0 && secIdx < orderedSectionIds.length - 1;

              if (sec.kind === "links") {
                return (
                  <ToolsLinksSection
                    key="links"
                    toneVar={LINKS_TONE_VAR}
                    isOffline={isOffline}
                    favoriteSet={favoriteSet}
                    onToggleFavorite={toggleFavorite}
                    isReordering={isReordering}
                    cardOrderByGroup={prefs.cardOrderByGroup}
                    onReorderCards={setCardOrderForGroup}
                    canMoveGroupUp={canUp}
                    canMoveGroupDown={canDown}
                    onMoveGroupUp={
                      effectiveTheme === "all"
                        ? () => setGroupOrder(moveIdByDelta(orderedSectionIds, "links", -1))
                        : undefined
                    }
                    onMoveGroupDown={
                      effectiveTheme === "all"
                        ? () => setGroupOrder(moveIdByDelta(orderedSectionIds, "links", 1))
                        : undefined
                    }
                    onNavigate={onClose}
                  />
                );
              }

              const grp = sec.group;
              const groupCardIds = grp.cards.map((c) => c.id);
              return (
                <section key={grp.id} className={styles.themeGroupSection}>
                  <div className={styles.themeGroupHeader}>
                    <span className={styles.themeGroupBadge} style={{ color: grp.toneVar }}>
                      <span className={styles.themeTabDot} style={{ background: grp.toneVar }} aria-hidden="true" />
                      <span>{grp.label}</span>
                    </span>
                    <div className={styles.linksHeaderMeta}>
                      <span className={styles.themeGroupCount}>
                        {grp.cards.length} studio{grp.cards.length > 1 ? "s" : ""}
                      </span>
                      {isReordering && effectiveTheme === "all" && (
                        <div className={styles.reorderMoveBtns}>
                          <button
                            type="button"
                            className={styles.reorderMiniBtn}
                            disabled={!canUp}
                            onClick={() => setGroupOrder(moveIdByDelta(orderedSectionIds, grp.id, -1))}
                            aria-label={`Monter la section ${grp.label}`}
                            title="Monter cette section"
                          >
                            <ArrowUp size={12} />
                          </button>
                          <button
                            type="button"
                            className={styles.reorderMiniBtn}
                            disabled={!canDown}
                            onClick={() => setGroupOrder(moveIdByDelta(orderedSectionIds, grp.id, 1))}
                            aria-label={`Descendre la section ${grp.label}`}
                            title="Descendre cette section"
                          >
                            <ArrowDown size={12} />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className={styles.grid}>
                    {grp.cards.map((card, idx) =>
                      renderStudioCard(card, grp.toneVar, grp.id, idx, groupCardIds, (nextIds) =>
                        setCardOrderForGroup(grp.id, nextIds),
                      ),
                    )}
                  </div>
                </section>
              );
            })}
          </div>
        </div>

        <footer className={styles.footer}>
          <span className={styles.footerHint}>
            Astuce : lancez n&apos;importe quel outil directement depuis le tchat en langage naturel ou en tapant / (ex. /notes, /presentation, /pages, /finance, /youtube).
          </span>
          <button type="button" className={styles.footerCloseBtn} onClick={onClose}>
            Fermer
          </button>
        </footer>
      </div>
    </div>
  );
}
