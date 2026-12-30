"use client";

import { useEffect, useMemo, useRef } from "react";
import {
  AudioLines,
  BookOpen,
  Bot,
  Brain,
  Code2,
  Compass,
  ExternalLink,
  Feather,
  FileImage,
  Globe,
  Globe2,
  GraduationCap,
  Image as ImageIcon,
  Languages,
  LayoutGrid,
  MessageSquarePlus,
  Moon,
  Music,
  Newspaper,
  Palette,
  Presentation,
  Scale,
  Search,
  Settings,
  Sparkles,
  Sun,
  Terminal,
  TrendingUp,
  Users,
  Video,
  WifiOff,
  Wrench,
} from "lucide-react";
import {
  CommandMenu,
  CommandMenuDialog,
  CommandMenuEmpty,
  CommandMenuFooter,
  CommandMenuInput,
  CommandMenuList,
  type CommandMenuItemData,
} from "@/components/ui/command-menu";
import { KeyCaps } from "@/lib/key-cap";
import { GOOGLE_LINKS, isSafeExternalHttpUrl } from "@/lib/external-links-catalog";
import { isModuleEnabled } from "@/lib/user-modules";
import {
  INTERFACE_THEMES,
  saveInterfaceTheme,
} from "@/lib/interface-themes";
import { useOfflineMode } from "@/lib/offline-mode";
import styles from "./spatial-command-palette.module.css";

export interface SpatialCommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  currentModelName?: string;
  onNewConversation: () => void;
  onOpenModels: () => void;
  onOpenTools: () => void;
  onOpenSettings: () => void;
  onOpenJarvis: () => void;
  onOpenFinance: () => void;
  onOpenBrain: () => void;
  onOpenCode: () => void;
  onOpenLanguage: () => void;
  onOpenDeepSearch: () => void;
  onOpenLearn: () => void;
  onOpenBlog: () => void;
  onOpenImageStudio: () => void;
  onOpenSoundStudio: () => void;
  onOpenMiniaturePaint?: () => void;
  onOpenBooks?: () => void;
  onOpenWriting?: () => void;
  onOpenVideos: () => void;
  onOpenPresentations: () => void;
  onOpenVisualDocs: () => void;
  onOpenWebPages: () => void;
  onOpenComponents: () => void;
  onOpenMultiAgent: () => void;
  onOpenArena?: () => void;
  onOpenHermes: () => void;
  onToggleCodeMode: () => void;
  onToggleFinanceMode: () => void;
  disabledModules?: readonly string[];
}

export function SpatialCommandTrigger({
  onOpen,
  compact = false,
}: {
  onOpen: () => void;
  compact?: boolean;
}) {
  return (
    <button
      type="button"
      className={compact ? `${styles.trigger} ${styles.triggerCompact}` : styles.trigger}
      onClick={onOpen}
      aria-label="Ouvrir la palette de commandes (Ctrl+K)"
      title="Palette de commandes universelle (⌘K / Ctrl+K)"
    >
      <Search size={14} className={styles.triggerIcon} aria-hidden="true" />
      <span className={styles.triggerLabel}>Commandes</span>
      <KeyCaps keys={["⌘", "K"]} className={styles.triggerCaps} />
    </button>
  );
}

const DEFAULT_SUGGESTIONS = [
  "chat:new",
  "system:toggle-offline",
  "studio:finance",
  "studio:brain",
  "chat:models",
  "chat:jarvis",
] as const;

export function SpatialCommandPalette(props: SpatialCommandPaletteProps) {
  const { open, onOpenChange, currentModelName, disabledModules } = props;
  const { isOffline, toggleOfflineMode } = useOfflineMode();
  const disabledKey = Array.isArray(disabledModules) ? disabledModules.join(",") : "";

  // Keep latest callbacks in a ref so the items array stays referentially stable
  // while the user navigates with arrow keys inside CommandMenu.
  const actionsRef = useRef(props);
  useEffect(() => {
    actionsRef.current = props;
  });

  const items = useMemo<readonly CommandMenuItemData[]>(() => {
    const disabledList = disabledKey ? disabledKey.split(",") : [];
    const financeEnabled = isModuleEnabled(disabledList, "finance");
    const coreActions: CommandMenuItemData[] = [
      {
        value: "chat:new",
        label: "Nouvelle conversation",
        description: "Démarrer un fil vierge",
        group: "Actions Tchat",
        icon: MessageSquarePlus,
        keywords: ["nouveau", "tchat", "discussion", "reset"],
        onSelect: () => actionsRef.current.onNewConversation(),
      },
      {
        value: "chat:models",
        label: "Changer de modèle IA",
        description: currentModelName ? `Actif : ${currentModelName}` : "Catalogue complet des modèles",
        group: "Actions Tchat",
        icon: Sparkles,
        keywords: ["gemini", "claude", "gpt", "openrouter", "model", "llm"],
        onSelect: () => actionsRef.current.onOpenModels(),
      },
      {
        value: "chat:tools",
        label: "Ouvrir la Boîte à Outils IA",
        description: "Vue d'ensemble de vos studios actifs",
        group: "Actions Tchat",
        icon: LayoutGrid,
        keywords: ["outils", "studios", "apps"],
        onSelect: () => actionsRef.current.onOpenTools(),
      },
      {
        value: "chat:jarvis",
        label: "Activer le Mode Jarvis",
        description: "Assistant vocal temps réel mains-libres",
        group: "Actions Tchat",
        icon: AudioLines,
        keywords: ["voix", "vocal", "micro", "audio", "jarvis"],
        onSelect: () => actionsRef.current.onOpenJarvis(),
      },
      {
        value: "chat:toggle-code",
        label: "Basculer le mode Code · Canvas",
        description: "Générer une application multi-fichiers dans le tchat",
        group: "Actions Tchat",
        icon: Code2,
        keywords: ["canvas", "code", "artifact", "app"],
        onSelect: () => actionsRef.current.onToggleCodeMode(),
      },
      ...(financeEnabled
        ? [
            {
              value: "chat:toggle-finance",
              label: "Basculer le mode Finance",
              description: "Connecter l'entrepôt boursier directement au tchat",
              group: "Actions Tchat",
              icon: TrendingUp,
              keywords: ["bourse", "screener", "portefeuille", "actions"],
              onSelect: () => actionsRef.current.onToggleFinanceMode(),
            },
          ]
        : []),
      {
        value: "chat:settings",
        label: "Paramètres & Clés API",
        description: "Modules actifs, fournisseurs, voix, profil et sécurité",
        group: "Actions Tchat",
        icon: Settings,
        keywords: ["config", "reglages", "cles", "compte", "modules"],
        onSelect: () => actionsRef.current.onOpenSettings(),
      },
      {
        value: "system:toggle-offline",
        label: isOffline ? "Quitter le Mode Hors-Ligne (repasser en ligne)" : "Activer le Mode Hors-Ligne",
        description: isOffline
          ? "Réactiver les fonctions IA, recherches web et synchronisations externes"
          : "Travailler 100 % sur vos bases locales (Finances, Cours, Flashcards, Quiz, Cerveau)",
        group: "Actions Tchat",
        icon: WifiOff,
        keywords: ["offline", "hors ligne", "hors-ligne", "avion", "local", "reseau", "internet"],
        onSelect: () => {
          void toggleOfflineMode();
        },
      },
    ];

    const studios: CommandMenuItemData[] = [
      ...(isModuleEnabled(disabledList, "finance")
        ? [
            {
              value: "studio:finance",
              label: "Studio Finances & Marchés",
              description: "Screener, graphiques, portefeuille, résultats & IA",
              group: "Studios IA",
              icon: TrendingUp,
              keywords: ["bourse", "actions", "dividendes", "portfolio", "eodhd"],
              onSelect: () => actionsRef.current.onOpenFinance(),
            },
          ]
        : []),
      ...(isModuleEnabled(disabledList, "notes")
        ? [
            {
              value: "studio:brain",
              label: "Deuxième Cerveau",
              description: "Coffre de notes, graphes, base de connaissances & SRS",
              group: "Studios IA",
              icon: Brain,
              keywords: ["notes", "second cerveau", "connaissances", "vault"],
              onSelect: () => actionsRef.current.onOpenBrain(),
            },
          ]
        : []),
      ...(isModuleEnabled(disabledList, "code")
        ? [
            {
              value: "studio:code",
              label: "Studio Code",
              description: "Exercices CodeMirror 6, coach socratique & flashcards",
              group: "Studios IA",
              icon: Terminal,
              keywords: ["programmation", "python", "typescript", "dev"],
              onSelect: () => actionsRef.current.onOpenCode(),
            },
          ]
        : []),
      ...(isModuleEnabled(disabledList, "language")
        ? [
            {
              value: "studio:language",
              label: "Studio Langues",
              description: "Immersion orale, CECRL & exercices illustrés",
              group: "Studios IA",
              icon: Languages,
              keywords: ["anglais", "espagnol", "oral", "langue"],
              onSelect: () => actionsRef.current.onOpenLanguage(),
            },
          ]
        : []),
      ...(isModuleEnabled(disabledList, "deepsearch")
        ? [
            {
              value: "studio:deepsearch",
              label: "DeepSearch",
              description: "Recherche web multi-requêtes & rapport sourcé",
              group: "Studios IA",
              icon: Compass,
              keywords: ["recherche", "web", "rapport", "searxng"],
              onSelect: () => actionsRef.current.onOpenDeepSearch(),
            },
          ]
        : []),
      ...(isModuleEnabled(disabledList, "learn")
        ? [
            {
              value: "studio:learn",
              label: "Cours & Formations",
              description: "Parcours guidés, quiz et fiches de révision",
              group: "Studios IA",
              icon: GraduationCap,
              keywords: ["cours", "apprendre", "formation", "quiz"],
              onSelect: () => actionsRef.current.onOpenLearn(),
            },
          ]
        : []),
      ...(isModuleEnabled(disabledList, "blogs")
        ? [
            {
              value: "studio:blogs",
              label: "Blogs Personnels",
              description: "Éditions de veille éditoriale personnalisées",
              group: "Studios IA",
              icon: Newspaper,
              keywords: ["blog", "veille", "journal", "actualites"],
              onSelect: () => actionsRef.current.onOpenBlog(),
            },
          ]
        : []),
      ...(isModuleEnabled(disabledList, "images")
        ? [
            {
              value: "studio:images",
              label: "Studio Image",
              description: "Création, édition et upscale haute fidélité",
              group: "Studios IA",
              icon: ImageIcon,
              keywords: ["image", "illustration", "ideogram", "photo"],
              onSelect: () => actionsRef.current.onOpenImageStudio(),
            },
          ]
        : []),
      ...(isModuleEnabled(disabledList, "sounds")
        ? [
            {
              value: "studio:sounds",
              label: "Studio Sons, Voix & Musique",
              description: "Lyria 4, Gemini TTS, Chirp 3 HD, ambiances et ElevenLabs",
              group: "Studios IA",
              icon: Music,
              keywords: ["son", "musique", "audio", "voix", "tts", "lyria", "chirp", "vertex", "elevenlabs"],
              onSelect: () => actionsRef.current.onOpenSoundStudio(),
            },
          ]
        : []),
      ...(isModuleEnabled(disabledList, "miniature-paint")
        ? [
            {
              value: "studio:miniature-paint",
              label: "Atelier Peinture Figurines",
              description: "Roue RYB, ombres 3D, NMM/glacis/lavis, dégradés, Kubelka-Munk & Hue Shifting",
              group: "Studios IA",
              icon: Palette,
              keywords: ["peinture", "figurine", "miniature", "roue", "nmm", "glacis", "lavis", "kubelka", "hue"],
              onSelect: () => actionsRef.current.onOpenMiniaturePaint?.(),
            },
          ]
        : []),
      ...(isModuleEnabled(disabledList, "interior")
        ? [
            {
              value: "studio:interior",
              label: "Aménagement d'Intérieur",
              description: "Photos de pièces, plans 2D, roue chromatique & neutres, matériauthèque, Architecte IA et rendus Avant/Après",
              group: "Studios IA",
              icon: Palette,
              keywords: ["deco", "interieur", "amenagement", "architecture", "meuble", "carrelage", "couleurs", "piece"],
              onSelect: () => {
                window.open("/studio/interior", "_blank", "noopener,noreferrer");
              },
            },
          ]
        : []),
      ...(isModuleEnabled(disabledList, "books")
        ? [
            {
              value: "studio:books",
              label: "Fiches de Lecture & Découverte",
              description: "Fiches livres SearXNG (X pages/chapitres), études de français, flashcards SM-2, quiz, notes & goûts",
              group: "Studios IA",
              icon: BookOpen,
              keywords: ["livre", "livres", "lecture", "fiche", "roman", "francais", "bac", "critique", "gouts"],
              onSelect: () => actionsRef.current.onOpenBooks?.(),
            },
          ]
        : []),
      ...(isModuleEnabled(disabledList, "writing")
        ? [
            {
              value: "studio:writing",
              label: "Studio Création Littéraire",
              description: "Traitement de texte hors-ligne, ouvrages/chapitres, 10 écrivains, ateliers & scénarios Nano Banana 3",
              group: "Studios IA",
              icon: Feather,
              keywords: ["ecriture", "roman", "chapitre", "atelier", "litterature", "scenario", "jdr", "synonymes"],
              onSelect: () => actionsRef.current.onOpenWriting?.(),
            },
          ]
        : []),
      ...(isModuleEnabled(disabledList, "doc-reader")
        ? [
            {
              value: "studio:doc-reader",
              label: "Lecteur de Documents",
              description: "Lire PDF, Word (.doc/.docx), TXT, Markdown, CSV et la bibliothèque locale Bourse (hors-ligne)",
              group: "Studios IA",
              icon: BookOpen,
              keywords: ["lecteur", "pdf", "doc", "docx", "txt", "bourse", "liseuse", "documents", "local"],
              onSelect: () => {
                window.open("/studio/doc-reader", "_blank", "noopener,noreferrer");
              },
            },
          ]
        : []),
      ...(isModuleEnabled(disabledList, "videos")
        ? [
            {
              value: "studio:videos",
              label: "Mes Vidéos",
              description: "Bibliothèque YouTube, transcripts et résumés",
              group: "Studios IA",
              icon: Video,
              keywords: ["youtube", "video", "transcript"],
              onSelect: () => actionsRef.current.onOpenVideos(),
            },
          ]
        : []),
      ...(isModuleEnabled(disabledList, "presentations")
        ? [
            {
              value: "studio:presentations",
              label: "Studio Présentations",
              description: "Diaporamas structurés et exports",
              group: "Studios IA",
              icon: Presentation,
              keywords: ["slides", "diaporama", "deck"],
              onSelect: () => actionsRef.current.onOpenPresentations(),
            },
          ]
        : []),
      ...(isModuleEnabled(disabledList, "visual-docs")
        ? [
            {
              value: "studio:visual-docs",
              label: "Documents Illustrés",
              description: "Livres, fiches illustrées et lecture visuelle",
              group: "Studios IA",
              icon: FileImage,
              keywords: ["doc", "livre", "illustration", "pdf"],
              onSelect: () => actionsRef.current.onOpenVisualDocs(),
            },
          ]
        : []),
      ...(isModuleEnabled(disabledList, "pages")
        ? [
            {
              value: "studio:pages",
              label: "monClair Pages",
              description: "Pages web interactives autonomes",
              group: "Studios IA",
              icon: Globe,
              keywords: ["html", "page", "site", "web"],
              onSelect: () => actionsRef.current.onOpenWebPages(),
            },
          ]
        : []),
      ...(isModuleEnabled(disabledList, "components")
        ? [
            {
              value: "studio:components",
              label: "Mes Composants",
              description: "Micro-applications dynamiques sur mesure",
              group: "Studios IA",
              icon: Wrench,
              keywords: ["widget", "composant", "app", "briques"],
              onSelect: () => actionsRef.current.onOpenComponents(),
            },
          ]
        : []),
      {
        value: "studio:multi-agent",
        label: "Conseil IA (Multi-Agents)",
        description: "Débat structuré entre plusieurs modèles experts",
        group: "Studios IA",
        icon: Users,
        keywords: ["conseil", "agents", "debat", "multi"],
        onSelect: () => actionsRef.current.onOpenMultiAgent(),
      },
      ...(isModuleEnabled(disabledList, "arena")
        ? [
            {
              value: "studio:arena",
              label: "Arène de Réflexion",
              description: "Confrontation 2 à 6 modèles de réflexion (critiques croisées & Verdict)",
              group: "Studios IA",
              icon: Scale,
              keywords: ["arene", "reflexion", "debat", "algo", "confrontation", "thinking"],
              onSelect: () => actionsRef.current.onOpenArena?.(),
            },
          ]
        : []),
      ...(isModuleEnabled(disabledList, "hermes")
        ? [
            {
              value: "studio:hermes",
              label: "Agent Hermes",
              description: "Missions autonomes multi-outils",
              group: "Studios IA",
              icon: Bot,
              keywords: ["hermes", "agent", "autonome", "mcp"],
              onSelect: () => actionsRef.current.onOpenHermes(),
            },
          ]
        : []),
    ];

    const googleLinks: CommandMenuItemData[] = GOOGLE_LINKS.filter((link) =>
      isSafeExternalHttpUrl(link.url),
    ).map((link) => ({
      value: `link:${link.id}`,
      label: link.title,
      description: `${link.badge} · ${link.domain}`,
      group: "Liens Google",
      icon: ExternalLink,
      keywords: [...link.keywords, link.domain, link.badge.toLowerCase()],
      onSelect: () => {
        window.open(link.url, "_blank", "noopener,noreferrer");
      },
    }));

    const themes: CommandMenuItemData[] = INTERFACE_THEMES.map((theme) => ({
      value: `theme:${theme.id}`,
      label: `Thème ${theme.label}`,
      description: theme.mode === "dark" ? "Mode sombre · Verre fumé" : "Mode clair · Verre optique",
      group: "Apparence (12 palettes)",
      icon: theme.mode === "dark" ? Moon : theme.id === "light" ? Sun : Palette,
      keywords: ["theme", "couleur", "palette", theme.mode, theme.id, theme.label.toLowerCase()],
      onSelect: () => {
        saveInterfaceTheme(theme);
      },
    }));

    return [...coreActions, ...studios, ...googleLinks, ...themes];
  }, [currentModelName, disabledKey, isOffline, toggleOfflineMode]);

  return (
    <CommandMenuDialog
      open={open}
      onOpenChange={onOpenChange}
      shortcut="mod+k"
      title="Palette de commandes monClair"
      description="Rechercher un studio, un modèle, une action ou un thème"
      className={styles.dialogShell}
    >
      <CommandMenu
        items={items}
        suggestions={DEFAULT_SUGGESTIONS}
        suggestionsLabel="Accès rapides"
        className={styles.menuRoot}
      >
        <CommandMenuInput placeholder="Lancer un studio, changer de modèle ou de thème…" />
        <CommandMenuList />
        <CommandMenuEmpty>
          <BookOpen size={16} aria-hidden="true" />
          <span>Aucune commande correspondante.</span>
        </CommandMenuEmpty>
        <CommandMenuFooter />
      </CommandMenu>
    </CommandMenuDialog>
  );
}

export { Globe2 as SpatialGlobeIcon };
