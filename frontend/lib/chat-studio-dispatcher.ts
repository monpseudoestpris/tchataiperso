export type StudioToolId =
  | "presentations"
  | "pages"
  | "components"
  | "finance"
  | "videos"
  | "sound"
  | "images"
  | "visual_docs"
  | "deep_search"
  | "learn"
  | "language"
  | "code"
  | "brain"
  | "study"
  | "canvas"
  | "blogs"
  | "multi_agent"
  | "arena"
  | "hermes"
  | "topics"
  | "memories"
  | "skills"
  | "voice_fullscreen"
  | "toolbox";

export interface ChatToolAction {
  id?: string;
  studio: StudioToolId;
  action?: string;
  title: string;
  subtitle?: string;
  cta_label?: string;
  resource_id?: string | null;
  tab?: string | null;
  prompt?: string | null;
  query?: string | null;
  kind?: string | null;
  aspect_ratio?: string | null;
  style_preset?: string | null;
  length_preset?: string | null;
  render_mode?: string | null;
  media_url?: string | null;
  media_type?: "image" | "audio" | null;
  auto_open?: boolean;
}

export interface SlashToolCommandSpec {
  command: string;
  studio: StudioToolId;
  label: string;
  description: string;
  placeholderHint: string;
  keywords: string[];
  directOpenWhenEmpty?: boolean;
  defaultTab?: string;
  defaultKind?: string;
}

export const SLASH_TOOL_COMMANDS: SlashToolCommandSpec[] = [
  {
    command: "presentation",
    studio: "presentations",
    label: "Studio Présentations",
    description: "Créer un storyboard 16:9 illustré (Nano Banana Pro) ou ouvrir vos decks",
    placeholderHint: "Sujet de la présentation (ou Entrée pour ouvrir le Studio)",
    keywords: ["slides", "diaporama", "deck", "ppt", "notebooklm"],
    directOpenWhenEmpty: true,
  },
  {
    command: "pages",
    studio: "pages",
    label: "monClair Pages",
    description: "Générer une page Web autonome, fiche A4 ou antisèche HTML5",
    placeholderHint: "Sujet de la page Web ou fiche A4",
    keywords: ["page", "html", "a4", "cheatsheet", "site"],
    directOpenWhenEmpty: true,
    defaultTab: "pages",
  },
  {
    command: "composants",
    studio: "components",
    label: "Mes Composants Dynamiques",
    description: "Ouvrir la bibliothèque et la fabrique d'outils IA (Mode Wizard & Briques Lego)",
    placeholderHint: "Nom d'un composant à lancer (ou Entrée pour la bibliothèque)",
    keywords: ["composant", "atelier", "fabrique", "briques", "wizard", "widgets"],
    directOpenWhenEmpty: true,
    defaultTab: "library",
  },
  {
    command: "composant",
    studio: "components",
    label: "Créer un Composant Dynamique",
    description: "Concevoir un nouvel outil réutilisable par entretien Wizard ou Briques Lego",
    placeholderHint: "Décrivez ce que doit faire votre composant dynamique",
    keywords: ["creer", "wizard", "briques", "outil"],
    directOpenWhenEmpty: true,
    defaultTab: "wizard",
  },
  {
    command: "app",
    studio: "components",
    label: "Mes Composants · Mini-Apps",
    description: "Ouvrir ou concevoir une application interactive dans Mes Composants",
    placeholderHint: "Idée de composant ou mini-application interactive",
    keywords: ["application", "briques", "outil"],
    directOpenWhenEmpty: true,
    defaultTab: "library",
  },
  {
    command: "finance",
    studio: "finance",
    label: "Marchés Financiers",
    description: "Cotations, courbes EODHD, Matières premières (Or, Brent…), Dossiers & Watchlists",
    placeholderHint: "Ticker ou matière première (ex. AI.PA, or, brent)",
    keywords: ["bourse", "actions", "or", "brent", "cours", "watchlist", "eodhd"],
    directOpenWhenEmpty: true,
    defaultTab: "search_indices",
  },
  {
    command: "screener",
    studio: "finance",
    label: "Screener Boursier",
    description: "Filtrer Actions & ETFs par Piotroski, RSI, IsoPressure, PER et 31 scores",
    placeholderHint: "Ouvrir le Screener multi-critères",
    keywords: ["filtre", "piotroski", "rsi", "isopressure", "etf"],
    directOpenWhenEmpty: true,
    defaultTab: "screener",
  },
  {
    command: "youtube",
    studio: "videos",
    label: "Mes Vidéos (YouTube)",
    description: "Ouvrir votre vidéothèque YouTube, chercher ou importer un lien",
    placeholderHint: "Titre à chercher ou URL YouTube à importer",
    keywords: ["videos", "videotheque", "transcription", "resume"],
    directOpenWhenEmpty: true,
  },
  {
    command: "musique",
    studio: "sound",
    label: "Sons & Musique · Musique IA",
    description: "Composer une piste musicale originale via ElevenLabs Music",
    placeholderHint: "Style, ambiance et instruments souhaités",
    keywords: ["music", "audio", "chanson", "instru", "elevenlabs"],
    directOpenWhenEmpty: true,
    defaultTab: "music",
  },
  {
    command: "son",
    studio: "sound",
    label: "Sons & Musique · Effets Sonores",
    description: "Créer un bruitage immersif ou consulter votre bibliothèque audio",
    placeholderHint: "Description de l'effet sonore (ex. pluie et orage)",
    keywords: ["bruitage", "sfx", "effets", "sons"],
    directOpenWhenEmpty: true,
    defaultTab: "effects",
  },
  {
    command: "image",
    studio: "images",
    label: "Studio Image",
    description: "Générer, retoucher ou agrandir (Upscale HD) des visuels IA",
    placeholderHint: "Description visuelle de l'image à créer",
    keywords: ["illustration", "photo", "affiche", "ideogram", "upscale"],
    directOpenWhenEmpty: true,
    defaultTab: "create",
  },
  {
    command: "svg",
    studio: "images",
    label: "Studio Image · Vectoriel SVG",
    description: "Créer ou vectoriser un logo / pictogramme SVG propre",
    placeholderHint: "Description du logo ou icône vectorielle SVG",
    keywords: ["logo", "vecteur", "icone", "vectoriser"],
    directOpenWhenEmpty: true,
    defaultTab: "svg",
  },
  {
    command: "illustration",
    studio: "images",
    label: "Planche Illustrée (Nano Banana 3 HD)",
    description: "Générer une planche pédagogique 2K dans le tchat via Google Nano Banana 3",
    placeholderHint: "Sujet de la planche illustrée (ex. coupe d'une cellule animale)",
    keywords: ["nb3", "planche", "nano", "banana", "schema", "infographie"],
    directOpenWhenEmpty: false,
  },
  {
    command: "livret",
    studio: "visual_docs",
    label: "Documents Illustrés",
    description: "Ouvrir la Liseuse 3D ou ingérer un PDF / règles de jeu (Mistral OCR + WebP)",
    placeholderHint: "Nom du document illustré à chercher",
    keywords: ["docs", "liseuse", "regles", "manuel", "ocr"],
    directOpenWhenEmpty: true,
  },
  {
    command: "deepsearch",
    studio: "deep_search",
    label: "DeepSearch",
    description: "Investigation web multi-sources et grands rapports HTML / PDF",
    placeholderHint: "Sujet d'investigation approfondie",
    keywords: ["recherche", "rapport", "sonar", "searxng"],
    directOpenWhenEmpty: true,
  },
  {
    command: "cours",
    studio: "learn",
    label: "Cours & Formations",
    description: "Concevoir un cours magistral complet avec 20 Flashcards & 20 QCM",
    placeholderHint: "Sujet ou compétence à apprendre",
    keywords: ["apprendre", "formation", "lecon", "pedagogie"],
    directOpenWhenEmpty: true,
  },
  {
    command: "langue",
    studio: "language",
    label: "Studio Langues",
    description: "Apprendre 15 langues : conversation vocale, vocabulaire, quiz SM-2, shadowing",
    placeholderHint: "Langue ou thème à pratiquer (ex. espagnol, café)",
    keywords: ["langues", "anglais", "espagnol", "allemand", "japonais", "vocal"],
    directOpenWhenEmpty: true,
  },
  {
    command: "notes",
    studio: "brain",
    label: "Deuxième Cerveau",
    description: "Notes Markdown souveraines, liens typés [[Note::relation]], graphe et capture Inbox",
    placeholderHint: "Recherche ou sujet de note (ou Entrée pour ouvrir le Deuxième Cerveau)",
    keywords: ["cerveau", "brain", "notes", "obsidian", "joplin", "inbox", "graphe"],
    directOpenWhenEmpty: true,
  },
  {
    command: "reviser",
    studio: "study",
    label: "Mode Réviser",
    description: "S'entraîner sur la discussion (Flashcards 3D, QCM, Textes à trous)",
    placeholderHint: "Notions à réviser (ou Entrée pour cette conversation)",
    keywords: ["flashcards", "quiz", "qcm", "entrainement"],
    directOpenWhenEmpty: true,
    defaultKind: "all",
  },
  {
    command: "canvas",
    studio: "canvas",
    label: "Canvas Code",
    description: "Éditeur multi-fichiers interactif avec aperçu en direct et export .zip",
    placeholderHint: "Projet ou application à coder dans le Canvas",
    keywords: ["code", "editeur", "zip", "dev"],
    directOpenWhenEmpty: true,
  },
  {
    command: "blog",
    studio: "blogs",
    label: "Blogs d'actualité",
    description: "Créer ou consulter vos journaux de veille thématique SearXNG",
    placeholderHint: "Thème de veille (ou Entrée pour ouvrir vos blogs)",
    keywords: ["blogs", "actualites", "veille", "news"],
    directOpenWhenEmpty: true,
  },
  {
    command: "conseil",
    studio: "multi_agent",
    label: "Conseil IA (Multi-Agents)",
    description: "Table ronde, synthèse d'experts ou débat contradictoire multi-modèles",
    placeholderHint: "Configurer le Conseil Multi-Agents",
    keywords: ["debat", "experts", "agents"],
    directOpenWhenEmpty: true,
  },
  {
    command: "hermes",
    studio: "hermes",
    label: "Hermes Agent",
    description: "Lancer une mission autonome outillée (NousResearch Hermes + MCP)",
    placeholderHint: "Mission à confier à Hermes Agent",
    keywords: ["agent", "autonome", "mission", "mcp"],
    directOpenWhenEmpty: true,
  },
  {
    command: "espace",
    studio: "topics",
    label: "Espaces Thématiques",
    description: "Ouvrir et gérer vos espaces projets et leur mémoire dédiée",
    placeholderHint: "Nom de l'espace thématique",
    keywords: ["espaces", "projets", "suivi"],
    directOpenWhenEmpty: true,
  },
  {
    command: "jarvis",
    studio: "voice_fullscreen",
    label: "Mode Jarvis (HUD Vocal Temps Réel)",
    description: "Assistant vocal mains-libres temps réel avec détection VAD et HUD Stark",
    placeholderHint: "Activer le Mode Jarvis",
    keywords: ["vocal", "voix", "micro", "oral", "stark", "hud"],
    directOpenWhenEmpty: true,
  },
  {
    command: "vocal",
    studio: "voice_fullscreen",
    label: "Mode Jarvis · Vocal Plein Écran",
    description: "Alias rapide vers l'assistant vocal temps réel Jarvis",
    placeholderHint: "Activer le Mode Jarvis",
    keywords: ["jarvis", "voix", "micro", "oral"],
    directOpenWhenEmpty: true,
  },
  {
    command: "outils",
    studio: "toolbox",
    label: "Boîte à outils complète",
    description: "Afficher la grille complète de tous les Studios IA",
    placeholderHint: "Ouvrir la Boîte à outils",
    keywords: ["studios", "menu", "tout"],
    directOpenWhenEmpty: true,
  },
];

function foldSearch(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();
}

export function findSlashCommandQuery(
  text: string,
  cursorPos: number,
): { query: string; start: number; end: number } | null {
  const before = text.slice(0, cursorPos);
  // Active uniquement lorsque `/` est en tout début de message (sans saut de ligne ni espace dans le nom de commande)
  const match = before.match(/^\s*\/([a-zA-Z0-9_\u00C0-\u017F-]*)$/);
  if (!match) return null;
  const slashIdx = before.indexOf("/");
  return {
    query: match[1] ?? "",
    start: slashIdx,
    end: cursorPos,
  };
}

export function filterSlashToolCommands(query: string): SlashToolCommandSpec[] {
  const q = foldSearch(query);
  if (!q) return SLASH_TOOL_COMMANDS;
  return SLASH_TOOL_COMMANDS.filter((item) => {
    if (foldSearch(item.command).startsWith(q)) return true;
    if (foldSearch(item.label).includes(q)) return true;
    return item.keywords.some((kw) => foldSearch(kw).startsWith(q) || foldSearch(kw).includes(q));
  });
}

const VALID_STUDIOS = new Set<StudioToolId>([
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
]);

export function parseClairStudioHref(href?: string): ChatToolAction | null {
  if (!href || !href.startsWith("clair-studio://")) return null;
  const rest = href.slice("clair-studio://".length);
  const [rawStudio, rawQuery = ""] = rest.split("?", 2);
  const studioCandidate = rawStudio.replace(/\/+$/, "").trim() as StudioToolId;
  if (!VALID_STUDIOS.has(studioCandidate)) return null;

  const params = new URLSearchParams(rawQuery);
  return {
    studio: studioCandidate,
    action: "open",
    title: studioLabel(studioCandidate),
    resource_id: params.get("id"),
    tab: params.get("tab"),
    query: params.get("q"),
    prompt: params.get("prompt"),
    kind: params.get("kind"),
    auto_open: true,
  };
}

export function studioLabel(studio: StudioToolId): string {
  switch (studio) {
    case "presentations":
      return "Studio Présentations";
    case "pages":
      return "monClair Pages";
    case "components":
      return "Mes Composants";
    case "finance":
      return "Marchés Financiers";
    case "videos":
      return "Mes Vidéos";
    case "sound":
      return "Sons & Musique";
    case "images":
      return "Studio Image";
    case "visual_docs":
      return "Documents Illustrés";
    case "deep_search":
      return "DeepSearch";
    case "learn":
      return "Cours & Formations";
    case "language":
      return "Studio Langues";
    case "code":
      return "Studio Code";
    case "study":
      return "Mode Réviser";
    case "canvas":
      return "Canvas Code";
    case "blogs":
      return "Blogs d'actualité";
    case "multi_agent":
      return "Conseil IA";
    case "hermes":
      return "Hermes Agent";
    case "topics":
      return "Espaces Thématiques";
    case "memories":
      return "Souvenirs";
    case "skills":
      return "Compétences";
    case "voice_fullscreen":
      return "Mode Jarvis";
    case "toolbox":
    default:
      return "Boîte à outils";
  }
}
