export type ExternalLinkCategory = "ai" | "workspace" | "services";
export type ExternalLinkCategoryFilter = "all" | ExternalLinkCategory;

export type ExternalLinkIconKey =
  | "film"
  | "music"
  | "book"
  | "terminal"
  | "sparkles"
  | "wand"
  | "palette"
  | "layout"
  | "blocks"
  | "bot"
  | "flask"
  | "mail"
  | "harddrive"
  | "filetext"
  | "table"
  | "presentation"
  | "calendar"
  | "sticky"
  | "video"
  | "clipboard"
  | "clapperboard"
  | "users"
  | "play"
  | "headphones"
  | "image"
  | "map"
  | "languages"
  | "trending"
  | "newspaper"
  | "graduation"
  | "globe"
  | "cloud";

export interface ExternalLinkItem {
  id: string;
  title: string;
  desc: string;
  url: string;
  domain: string;
  badge: string;
  category: ExternalLinkCategory;
  icon: ExternalLinkIconKey;
  keywords: readonly string[];
}

export interface ExternalLinkCategoryDef {
  id: ExternalLinkCategory;
  label: string;
  shortLabel: string;
}

export const GOOGLE_LINK_CATEGORIES: readonly ExternalLinkCategoryDef[] = [
  { id: "ai", label: "IA & Google Labs", shortLabel: "IA & Labs" },
  { id: "workspace", label: "Google Workspace & Productivité", shortLabel: "Workspace" },
  { id: "services", label: "Médias, Services & Cloud", shortLabel: "Services & Médias" },
] as const;

export const GOOGLE_LINKS: readonly ExternalLinkItem[] = [
  // ── IA & Google Labs ────────────────────────────────────────────────────────
  {
    id: "google-flow",
    title: "Google Flow",
    desc: "Studio de création vidéo et cinéma IA (Veo, montage de scènes, plans caméra et direction artistique).",
    url: "https://flow.google",
    domain: "flow.google",
    badge: "Vidéo · Veo",
    category: "ai",
    icon: "film",
    keywords: ["google", "flow", "veo", "video", "cinema", "labs", "ia"],
  },
  {
    id: "google-flow-music",
    title: "Flow Music",
    desc: "Studio de création musicale IA Google Labs (Lyria) pour composer, arranger et générer des morceaux.",
    url: "https://flowmusic.google",
    domain: "flowmusic.google",
    badge: "Musique · Lyria",
    category: "ai",
    icon: "music",
    keywords: ["google", "flow", "music", "musique", "studio", "lyria", "audio", "labs"],
  },
  {
    id: "google-notebooklm",
    title: "NotebookLM",
    desc: "Carnet de recherche IA ancré sur vos sources (PDF, Docs, YouTube, résumés audio et podcasts).",
    url: "https://notebooklm.google.com",
    domain: "notebooklm.google.com",
    badge: "Sources · Audio",
    category: "ai",
    icon: "book",
    keywords: ["google", "notebooklm", "notebook", "lm", "sources", "podcast", "pdf", "recherche"],
  },
  {
    id: "google-ai-studio",
    title: "Google AI Studio",
    desc: "Playground et prototypage Gemini, prompts multimodaux, tests API et génération d'apps web.",
    url: "https://aistudio.google.com",
    domain: "aistudio.google.com",
    badge: "Gemini · Dev",
    category: "ai",
    icon: "terminal",
    keywords: ["google", "ai studio", "aistudio", "gemini", "api", "prompt", "dev", "build"],
  },
  {
    id: "google-gemini",
    title: "Gemini",
    desc: "Assistant conversationnel Google avec Deep Research, Canvas, Gems et compréhension multimodale.",
    url: "https://gemini.google.com",
    domain: "gemini.google.com",
    badge: "Assistant IA",
    category: "ai",
    icon: "sparkles",
    keywords: ["google", "gemini", "chat", "assistant", "deep research", "gems", "ia"],
  },
  {
    id: "google-whisk",
    title: "Whisk",
    desc: "Remix visuel IA combinant sujet, scène et style à partir d'images (Google Labs FX).",
    url: "https://labs.google/fx/tools/whisk",
    domain: "labs.google/fx",
    badge: "Image · Remix",
    category: "ai",
    icon: "wand",
    keywords: ["google", "whisk", "image", "remix", "imagen", "labs", "fx"],
  },
  {
    id: "google-labs-fx",
    title: "Labs FX (ImageFX & MusicFX)",
    desc: "Portail créatif Google Labs FX : génération d'images (Imagen) et de boucles musicales (MusicFX).",
    url: "https://labs.google/fx",
    domain: "labs.google/fx",
    badge: "Labs FX",
    category: "ai",
    icon: "palette",
    keywords: ["google", "labs", "fx", "imagefx", "musicfx", "imagen", "musique", "creation"],
  },
  {
    id: "google-stitch",
    title: "Google Stitch",
    desc: "Conception d'interfaces UI web et mobile par prompt avec export Figma et code front-end.",
    url: "https://stitch.withgoogle.com",
    domain: "stitch.withgoogle.com",
    badge: "Design UI",
    category: "ai",
    icon: "layout",
    keywords: ["google", "stitch", "ui", "ux", "design", "figma", "maquette", "interface"],
  },
  {
    id: "google-opal",
    title: "Google Opal",
    desc: "Création no-code de mini-applications et workflows IA enchaînés en langage naturel.",
    url: "https://opal.withgoogle.com",
    domain: "opal.withgoogle.com",
    badge: "Mini-Apps",
    category: "ai",
    icon: "blocks",
    keywords: ["google", "opal", "nocode", "workflow", "mini-app", "labs", "ia"],
  },
  {
    id: "google-jules",
    title: "Jules",
    desc: "Agent de développement autonome connecté à GitHub (correctifs, tests, pull requests).",
    url: "https://jules.google",
    domain: "jules.google",
    badge: "Code · Agent",
    category: "ai",
    icon: "bot",
    keywords: ["google", "jules", "agent", "code", "github", "dev", "pr"],
  },
  {
    id: "google-labs",
    title: "Google Labs",
    desc: "Catalogue complet des expériences IA Google (Mixboard, Pomelli, Illuminate, Learn About…).",
    url: "https://labs.google",
    domain: "labs.google",
    badge: "Expériences",
    category: "ai",
    icon: "flask",
    keywords: ["google", "labs", "mixboard", "pomelli", "illuminate", "learn about", "experiences"],
  },

  // ── Google Workspace & Productivité ─────────────────────────────────────────
  {
    id: "google-gmail",
    title: "Gmail",
    desc: "Messagerie Google avec recherche instantanée, libellés et rédaction assistée.",
    url: "https://mail.google.com",
    domain: "mail.google.com",
    badge: "Messagerie",
    category: "workspace",
    icon: "mail",
    keywords: ["google", "gmail", "mail", "email", "courrier", "workspace"],
  },
  {
    id: "google-drive",
    title: "Google Drive",
    desc: "Stockage cloud, partage de dossiers et synchronisation de vos fichiers Workspace.",
    url: "https://drive.google.com",
    domain: "drive.google.com",
    badge: "Stockage",
    category: "workspace",
    icon: "harddrive",
    keywords: ["google", "drive", "fichiers", "cloud", "stockage", "workspace"],
  },
  {
    id: "google-docs",
    title: "Google Docs",
    desc: "Traitement de texte collaboratif en ligne avec historique et commentaires.",
    url: "https://docs.google.com/document",
    domain: "docs.google.com",
    badge: "Documents",
    category: "workspace",
    icon: "filetext",
    keywords: ["google", "docs", "document", "texte", "word", "redaction", "workspace"],
  },
  {
    id: "google-sheets",
    title: "Google Sheets",
    desc: "Tableur collaboratif en ligne : formules, graphiques, tableaux croisés et scripts.",
    url: "https://docs.google.com/spreadsheets",
    domain: "docs.google.com",
    badge: "Tableur",
    category: "workspace",
    icon: "table",
    keywords: ["google", "sheets", "tableur", "excel", "calcul", "csv", "workspace"],
  },
  {
    id: "google-slides",
    title: "Google Slides",
    desc: "Création et présentation de diaporamas collaboratifs en ligne.",
    url: "https://docs.google.com/presentation",
    domain: "docs.google.com",
    badge: "Présentation",
    category: "workspace",
    icon: "presentation",
    keywords: ["google", "slides", "diaporama", "powerpoint", "presentation", "workspace"],
  },
  {
    id: "google-calendar",
    title: "Google Agenda",
    desc: "Calendrier, événements partagés, rappels et créneaux de rendez-vous.",
    url: "https://calendar.google.com",
    domain: "calendar.google.com",
    badge: "Calendrier",
    category: "workspace",
    icon: "calendar",
    keywords: ["google", "agenda", "calendar", "calendrier", "rdv", "planning", "workspace"],
  },
  {
    id: "google-keep",
    title: "Google Keep",
    desc: "Notes rapides, listes à cocher, mémos vocaux et pense-bêtes synchronisés.",
    url: "https://keep.google.com",
    domain: "keep.google.com",
    badge: "Notes",
    category: "workspace",
    icon: "sticky",
    keywords: ["google", "keep", "notes", "listes", "post-it", "memo", "workspace"],
  },
  {
    id: "google-meet",
    title: "Google Meet",
    desc: "Visioconférences sécurisées, partage d'écran et sous-titres en direct.",
    url: "https://meet.google.com",
    domain: "meet.google.com",
    badge: "Visio",
    category: "workspace",
    icon: "video",
    keywords: ["google", "meet", "visio", "reunion", "appel", "video", "workspace"],
  },
  {
    id: "google-forms",
    title: "Google Forms",
    desc: "Questionnaires, sondages et quiz avec collecte directe vers Google Sheets.",
    url: "https://docs.google.com/forms",
    domain: "docs.google.com",
    badge: "Formulaires",
    category: "workspace",
    icon: "clipboard",
    keywords: ["google", "forms", "formulaire", "sondage", "questionnaire", "workspace"],
  },
  {
    id: "google-vids",
    title: "Google Vids",
    desc: "Création de vidéos de présentation assistée par Gemini dans Google Workspace.",
    url: "https://docs.google.com/videos",
    domain: "docs.google.com",
    badge: "Vidéo pro",
    category: "workspace",
    icon: "clapperboard",
    keywords: ["google", "vids", "video", "presentation", "montage", "workspace"],
  },
  {
    id: "google-contacts",
    title: "Google Contacts",
    desc: "Carnet d'adresses synchronisé sur tous vos appareils et services Google.",
    url: "https://contacts.google.com",
    domain: "contacts.google.com",
    badge: "Carnet",
    category: "workspace",
    icon: "users",
    keywords: ["google", "contacts", "carnet", "adresses", "telephone", "workspace"],
  },

  // ── Médias, Services & Cloud ────────────────────────────────────────────────
  {
    id: "google-youtube",
    title: "YouTube",
    desc: "Vidéos, tutoriels, podcasts, chaînes suivies et diffusions en direct.",
    url: "https://www.youtube.com",
    domain: "youtube.com",
    badge: "Vidéos",
    category: "services",
    icon: "play",
    keywords: ["google", "youtube", "video", "chaines", "streaming", "media"],
  },
  {
    id: "google-youtube-music",
    title: "YouTube Music",
    desc: "Streaming musical, playlists personnalisées, albums et titres en direct.",
    url: "https://music.youtube.com",
    domain: "music.youtube.com",
    badge: "Musique",
    category: "services",
    icon: "headphones",
    keywords: ["google", "youtube music", "musique", "audio", "playlist", "streaming"],
  },
  {
    id: "google-photos",
    title: "Google Photos",
    desc: "Bibliothèque photo et vidéo cloud avec recherche visuelle et albums partagés.",
    url: "https://photos.google.com",
    domain: "photos.google.com",
    badge: "Photos",
    category: "services",
    icon: "image",
    keywords: ["google", "photos", "images", "albums", "souvenirs", "cloud"],
  },
  {
    id: "google-maps",
    title: "Google Maps",
    desc: "Cartographie, itinéraires, trafic en temps réel, Street View et lieux favoris.",
    url: "https://maps.google.com",
    domain: "maps.google.com",
    badge: "Cartes",
    category: "services",
    icon: "map",
    keywords: ["google", "maps", "cartes", "itineraire", "gps", "lieux"],
  },
  {
    id: "google-translate",
    title: "Google Traduction",
    desc: "Traduction instantanée de textes, documents, images et pages web en 100+ langues.",
    url: "https://translate.google.com",
    domain: "translate.google.com",
    badge: "Langues",
    category: "services",
    icon: "languages",
    keywords: ["google", "traduction", "translate", "langues", "dictionnaire"],
  },
  {
    id: "google-finance",
    title: "Google Finance",
    desc: "Suivi rapide des marchés, indices mondiaux, cours boursiers et actualités financières.",
    url: "https://www.google.com/finance",
    domain: "google.com/finance",
    badge: "Bourse",
    category: "services",
    icon: "trending",
    keywords: ["google", "finance", "bourse", "actions", "marches", "indices"],
  },
  {
    id: "google-news",
    title: "Google Actualités",
    desc: "Agrégateur d'actualités en direct, revue de presse et suivi de sujets.",
    url: "https://news.google.com",
    domain: "news.google.com",
    badge: "Presse",
    category: "services",
    icon: "newspaper",
    keywords: ["google", "actualites", "news", "presse", "veille", "info"],
  },
  {
    id: "google-scholar",
    title: "Google Scholar",
    desc: "Moteur de recherche d'articles scientifiques, thèses, revues et citations académiques.",
    url: "https://scholar.google.com",
    domain: "scholar.google.com",
    badge: "Recherche",
    category: "services",
    icon: "graduation",
    keywords: ["google", "scholar", "science", "articles", "recherche", "academique"],
  },
  {
    id: "google-earth",
    title: "Google Earth",
    desc: "Exploration interactive du globe en 3D, imagerie satellite et mesures de distances.",
    url: "https://earth.google.com/web",
    domain: "earth.google.com",
    badge: "Globe 3D",
    category: "services",
    icon: "globe",
    keywords: ["google", "earth", "satellite", "globe", "3d", "geographie"],
  },
  {
    id: "google-cloud-console",
    title: "Google Cloud Console",
    desc: "Administration GCP, Vertex AI, quotas, facturation et projets cloud.",
    url: "https://console.cloud.google.com",
    domain: "console.cloud.google.com",
    badge: "Cloud · GCP",
    category: "services",
    icon: "cloud",
    keywords: ["google", "cloud", "gcp", "vertex", "console", "api", "billing"],
  },
] as const;

export function isSafeExternalHttpUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

export function filterExternalLinks(
  links: readonly ExternalLinkItem[],
  category: ExternalLinkCategoryFilter,
): ExternalLinkItem[] {
  if (category === "all") {
    return [...links];
  }
  return links.filter((item) => item.category === category);
}
