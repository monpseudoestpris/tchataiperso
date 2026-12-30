import type { ChatToolAction, StudioToolId } from "./chat-studio-dispatcher";

export type StandaloneStudioSlug =
  | "finance"
  | "videos"
  | "presentations"
  | "components"
  | "visual-docs"
  | "pages"
  | "hermes"
  | "images"
  | "sounds"
  | "blogs"
  | "study"
  | "deepsearch"
  | "learn"
  | "language"
  | "code"
  | "notes"
  | "arena"
  | "miniature-paint"
  | "books"
  | "doc-reader"
  | "writing"
  | "interior";

export interface StandaloneStudioSpec {
  slug: StandaloneStudioSlug;
  studio: StudioToolId;
  title: string;
  shortTitle: string;
  aliases: readonly string[];
}

export interface StandaloneStudioParams {
  symbol?: string | null;
  q?: string | null;
  tab?: string | null;
  id?: string | null;
  prompt?: string | null;
  kind?: string | null;
  ratio?: string | null;
  posture?: string | null;
  mode?: string | null;
}

export const STANDALONE_STUDIO_SPECS: readonly StandaloneStudioSpec[] = [
  {
    slug: "finance",
    studio: "finance",
    title: "Marchés Financiers",
    shortTitle: "Finance",
    aliases: ["marches", "screener", "bourse"],
  },
  {
    slug: "videos",
    studio: "videos",
    title: "Mes Vidéos",
    shortTitle: "Vidéos",
    aliases: ["youtube", "videotheque"],
  },
  {
    slug: "presentations",
    studio: "presentations",
    title: "Studio Présentations",
    shortTitle: "Présentations",
    aliases: ["presentation", "slides"],
  },
  {
    slug: "components",
    studio: "components",
    title: "Mes Composants",
    shortTitle: "Composants",
    aliases: ["composants", "composant"],
  },
  {
    slug: "visual-docs",
    studio: "visual_docs",
    title: "Documents Illustrés",
    shortTitle: "Docs Illustrés",
    aliases: ["visual_docs", "livret", "docs"],
  },
  {
    slug: "books",
    studio: "books",
    title: "Fiches de Lecture",
    shortTitle: "Fiches Livres",
    aliases: ["livre", "livres", "lecture", "fiches-lecture", "book"],
  },
  {
    slug: "doc-reader",
    studio: "doc_reader",
    title: "Lecteur de Documents",
    shortTitle: "Lecteur Docs",
    aliases: ["lecteur", "pdf", "documents", "liseuse", "doc_reader"],
  },
  {
    slug: "writing",
    studio: "writing",
    title: "Création Littéraire",
    shortTitle: "Écriture",
    aliases: ["ecriture", "atelier", "roman", "litterature", "scenario", "nouvelle"],
  },
  {
    slug: "interior",
    studio: "interior",
    title: "Aménagement d'Intérieur",
    shortTitle: "Intérieur",
    aliases: ["deco", "interieur", "amenagement", "architecture"],
  },
  {
    slug: "pages",
    studio: "pages",
    title: "monClair Pages",
    shortTitle: "Pages",
    aliases: ["web-pages"],
  },
  {
    slug: "hermes",
    studio: "hermes",
    title: "Hermes Agent",
    shortTitle: "Hermes",
    aliases: [],
  },
  {
    slug: "images",
    studio: "images",
    title: "Studio Image",
    shortTitle: "Images",
    aliases: ["image", "svg"],
  },
  {
    slug: "sounds",
    studio: "sound",
    title: "Sons & Musique",
    shortTitle: "Sons & Musique",
    aliases: ["sound", "audio", "musique", "son"],
  },
  {
    slug: "blogs",
    studio: "blogs",
    title: "Blogs d'actualité",
    shortTitle: "Blogs",
    aliases: ["blog"],
  },
  {
    slug: "deepsearch",
    studio: "deep_search",
    title: "DeepSearch",
    shortTitle: "DeepSearch",
    aliases: ["deep_search", "deep-search"],
  },
  {
    slug: "learn",
    studio: "learn",
    title: "Cours & Formations",
    shortTitle: "Cours",
    aliases: ["cours", "study", "reviser"],
  },
  {
    slug: "language",
    studio: "language",
    title: "Studio Langues",
    shortTitle: "Langues",
    aliases: ["langues", "langue", "languages"],
  },
  {
    slug: "code",
    studio: "code",
    title: "Studio Code",
    shortTitle: "Code",
    aliases: ["coder", "dev", "programmation"],
  },
  {
    slug: "notes",
    studio: "brain",
    title: "Deuxième Cerveau",
    shortTitle: "Notes",
    aliases: ["cerveau", "brain", "second-brain", "inbox"],
  },
  {
    slug: "arena",
    studio: "arena",
    title: "Arène de Réflexion",
    shortTitle: "Arène",
    aliases: ["arene", "debate", "debat", "confrontation"],
  },
  {
    slug: "miniature-paint",
    studio: "miniature_paint",
    title: "Atelier Peinture Figurines",
    shortTitle: "Peinture",
    aliases: ["peinture", "figurine", "figurines", "paint"],
  },
];

const BY_SLUG_OR_ALIAS = new Map<string, StandaloneStudioSpec>();
const BY_STUDIO_ID = new Map<StudioToolId, StandaloneStudioSpec>();

for (const spec of STANDALONE_STUDIO_SPECS) {
  BY_SLUG_OR_ALIAS.set(spec.slug, spec);
  BY_STUDIO_ID.set(spec.studio, spec);
  for (const alias of spec.aliases) {
    BY_SLUG_OR_ALIAS.set(alias, spec);
  }
}
const learnSpec = BY_STUDIO_ID.get("learn");
if (learnSpec) {
  BY_STUDIO_ID.set("study", learnSpec);
}

export function resolveStandaloneStudio(rawSlug: string | null | undefined): StandaloneStudioSpec | null {
  if (!rawSlug) return null;
  const clean = rawSlug.trim().toLowerCase();
  if (!clean) return null;
  return BY_SLUG_OR_ALIAS.get(clean) ?? null;
}

export function studioToolIdToStandaloneSlug(studio: StudioToolId): StandaloneStudioSlug | null {
  return BY_STUDIO_ID.get(studio)?.slug ?? null;
}

export function buildStandaloneStudioHref(
  slug: StandaloneStudioSlug,
  params?: StandaloneStudioParams,
): string {
  const base = `/studio/${encodeURIComponent(slug)}`;
  if (!params) return base;
  const search = new URLSearchParams();
  const entries: ReadonlyArray<readonly [keyof StandaloneStudioParams, string | null | undefined]> = [
    ["symbol", params.symbol],
    ["q", params.q],
    ["tab", params.tab],
    ["id", params.id],
    ["prompt", params.prompt],
    ["kind", params.kind],
    ["ratio", params.ratio],
    ["posture", params.posture],
    ["mode", params.mode],
  ];
  for (const [key, value] of entries) {
    const trimmed = typeof value === "string" ? value.trim() : "";
    if (trimmed) {
      search.set(key, trimmed);
    }
  }
  const qs = search.toString();
  return qs ? `${base}?${qs}` : base;
}

export function buildStandaloneHrefFromToolAction(action: ChatToolAction): string | null {
  if (action.studio === "pages" && (action.tab === "apps" || action.kind === "app")) {
    return buildStandaloneStudioHref("components", {
      posture: action.prompt ? "design" : "library",
      mode: "wizard",
      prompt: action.prompt ?? null,
    });
  }
  const slug = studioToolIdToStandaloneSlug(action.studio);
  if (!slug) return null;

  if (slug === "finance") {
    return buildStandaloneStudioHref("finance", {
      symbol: action.query ?? null,
      tab: action.tab ?? null,
    });
  }
  return buildStandaloneStudioHref(slug, {
    id: action.resource_id ?? null,
    tab: action.tab ?? null,
    q: action.query ?? null,
    prompt: action.prompt ?? null,
    kind: action.kind ?? null,
    ratio: action.aspect_ratio ?? null,
    mode: action.render_mode ?? null,
  });
}
