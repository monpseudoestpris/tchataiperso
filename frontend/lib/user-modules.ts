export type UserModuleCategoryId = "knowledge" | "creation" | "analysis" | "dev";

export type UserModuleId =
  | "notes"
  | "learn"
  | "visual-docs"
  | "books"
  | "doc-reader"
  | "writing"
  | "images"
  | "presentations"
  | "pages"
  | "sounds"
  | "blogs"
  | "miniature-paint"
  | "interior"
  | "finance"
  | "deepsearch"
  | "videos"
  | "code"
  | "language"
  | "components"
  | "hermes"
  | "arena";

export interface UserModuleSpec {
  id: UserModuleId;
  title: string;
  description: string;
  category: UserModuleCategoryId;
}

export interface UserModuleCategory {
  id: UserModuleCategoryId;
  label: string;
}

export const USER_MODULE_CATEGORIES: readonly UserModuleCategory[] = [
  { id: "knowledge", label: "Savoir & Notes" },
  { id: "creation", label: "Création & Médias" },
  { id: "analysis", label: "Analyse & Marchés" },
  { id: "dev", label: "Apprentissage & Dev" },
];

export const USER_MODULE_SPECS: readonly UserModuleSpec[] = [
  // Savoir & Notes
  {
    id: "notes",
    title: "Deuxième Cerveau",
    description: "Coffre de notes Markdown, graphes et recherche sémantique.",
    category: "knowledge",
  },
  {
    id: "learn",
    title: "Cours & Formations",
    description: "Studio de cours, flashcards FSRS, quiz, mode réciter et tuteurs IA.",
    category: "knowledge",
  },
  {
    id: "visual-docs",
    title: "Documents Illustrés",
    description: "Liseuse PDF/manuels avec schémas, vidéos et mémoire Q&R.",
    category: "knowledge",
  },
  {
    id: "books",
    title: "Fiches de Lecture",
    description: "Fiches livres via SearXNG : résumés X pages/chapitres, études de français, flashcards SM-2, quiz, notes & idées selon vos goûts.",
    category: "knowledge",
  },
  {
    id: "doc-reader",
    title: "Lecteur de Documents",
    description: "Liseuse locale 100 % hors-ligne pour PDF, Word (.doc/.docx), RTF, TXT, Markdown, CSV et bibliothèque Bourse.",
    category: "knowledge",
  },
  // Création & Médias
  {
    id: "writing",
    title: "Création Littéraire",
    description: "Traitement de texte WYSIWYG hors-ligne, ouvrages & chapitres, relecture IA, 10 écrivains célèbres, ateliers (élèves & prof) et scénarios illustrés.",
    category: "creation",
  },
  {
    id: "images",
    title: "Studio Image",
    description: "Génération d'images, BD/storyboard, SVG et agrandissement HD.",
    category: "creation",
  },
  {
    id: "presentations",
    title: "Studio Présentations",
    description: "Diaporamas structurés et exports PowerPoint / PDF.",
    category: "creation",
  },
  {
    id: "pages",
    title: "monClair Pages",
    description: "Création et hébergement de pages web interactives.",
    category: "creation",
  },
  {
    id: "sounds",
    title: "Sons & Musique",
    description: "Génération musicale et effets sonores.",
    category: "creation",
  },
  {
    id: "blogs",
    title: "Blogs d'actualité",
    description: "Veille thématique et articles illustrés automatisés.",
    category: "creation",
  },
  {
    id: "miniature-paint",
    title: "Atelier Peinture Figurines",
    description: "Roue RYB, ombres 3D, NMM/glacis/lavis, dégradés, mélanges Kubelka-Munk et Hue Shifting.",
    category: "creation",
  },
  {
    id: "interior",
    title: "Aménagement d'Intérieur",
    description: "Photos de pièces, plans 2D, roue chromatique & neutres, matériauthèque, Architecte IA et rendus Avant/Après.",
    category: "creation",
  },
  // Analyse & Marchés
  {
    id: "finance",
    title: "Marchés Financiers",
    description: "Screener, fondamentaux, valorisations, portefeuilles et alertes.",
    category: "analysis",
  },
  {
    id: "deepsearch",
    title: "DeepSearch",
    description: "Recherche approfondie multi-sources avec rapport détaillé.",
    category: "analysis",
  },
  {
    id: "videos",
    title: "Mes Vidéos",
    description: "Vidéothèque YouTube, transcriptions et suivi de chaînes.",
    category: "analysis",
  },
  // Apprentissage & Dev
  {
    id: "code",
    title: "Studio Code",
    description: "Parcours d'apprentissage de programmation avec exercices et coach.",
    category: "dev",
  },
  {
    id: "language",
    title: "Studio Langues",
    description: "Pratique orale et écrite de langues étrangères.",
    category: "dev",
  },
  {
    id: "components",
    title: "Mes Composants",
    description: "Fabrique d'outils IA dynamiques et widgets épinglés.",
    category: "dev",
  },
  {
    id: "hermes",
    title: "Hermes Agent",
    description: "Agent autonome connecté aux outils et tâches de fond.",
    category: "dev",
  },
  {
    id: "arena",
    title: "Arène de Réflexion",
    description: "Débats à l'aveugle entre plusieurs modèles IA et verdict.",
    category: "dev",
  },
];

export const ALL_USER_MODULE_IDS: readonly UserModuleId[] = USER_MODULE_SPECS.map((m) => m.id);

const VALID_MODULE_SET = new Set<string>(ALL_USER_MODULE_IDS);
const CANONICAL_RANK = new Map<string, number>(
  ALL_USER_MODULE_IDS.map((id, idx) => [id, idx]),
);

export function normalizeDisabledModules(
  raw: readonly string[] | null | undefined,
): UserModuleId[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<UserModuleId>();
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const cleaned = item.trim().toLowerCase();
    if (VALID_MODULE_SET.has(cleaned)) {
      seen.add(cleaned as UserModuleId);
    }
  }
  return Array.from(seen).sort(
    (a, b) => (CANONICAL_RANK.get(a) ?? 999) - (CANONICAL_RANK.get(b) ?? 999),
  );
}

export function isModuleEnabled(
  disabledModules: readonly string[] | null | undefined,
  moduleId: UserModuleId,
): boolean {
  if (!Array.isArray(disabledModules) || disabledModules.length === 0) {
    return true;
  }
  return !disabledModules.some((item) => item.trim().toLowerCase() === moduleId);
}

export function toggleDisabledModule(
  disabledModules: readonly string[] | null | undefined,
  moduleId: UserModuleId,
  enabled: boolean,
): UserModuleId[] {
  const next = new Set<UserModuleId>(normalizeDisabledModules(disabledModules));
  if (enabled) {
    next.delete(moduleId);
  } else {
    next.add(moduleId);
  }
  return normalizeDisabledModules(Array.from(next));
}

export function standaloneSlugToUserModuleId(
  slug: string | null | undefined,
): UserModuleId | null {
  if (!slug) return null;
  const clean = slug.trim().toLowerCase();
  if (clean === "study") return "learn";
  if (VALID_MODULE_SET.has(clean)) {
    return clean as UserModuleId;
  }
  return null;
}
