import type { BlogDesignConfig, BlogPost } from "./api";

export type ResolvedBlogDesign = {
  preset: string | null;
  surface: "auto" | "alabaster" | "pure" | "sepia" | "slate" | "obsidian";
  accent: string;
  custom_accent: string | null;
  typography: "editorial" | "press" | "literary" | "modern" | "technical";
  layout: "magazine" | "editorial" | "bento" | "newsletter" | "gallery";
  header_style: "journal" | "hero" | "minimal" | "split";
  card_style: "hairline" | "elevated" | "glass" | "borderless";
  card_tint: "monochrome" | "subtle" | "editorial";
  radius: "sharp" | "soft" | "rounded";
  density: "airy" | "balanced" | "compact";
  font_scale: "sm" | "md" | "lg";
  reading_width: "narrow" | "normal" | "wide";
  cover_image_url: string | null;
  cover_height: "compact" | "medium" | "tall";
  tagline: string | null;
  author_name: string | null;
  kicker: string | null;
  show_trends: boolean;
  show_images: boolean;
  show_badges: boolean;
  show_sources: boolean;
  show_reading_time: boolean;
};

export type BlogSurfaceDef = {
  id: ResolvedBlogDesign["surface"];
  label: string;
  description: string;
  isDark: boolean;
  swatchBg: string;
  swatchInk: string;
  bg: string;
  surface: string;
  surfaceAlt: string;
  border: string;
  borderStrong: string;
  ink: string;
  inkSecondary: string;
  inkMuted: string;
};

export type BlogAccentDef = {
  id: string;
  label: string;
  hexLight: string;
  hexDark: string;
};

export type BlogTypographyDef = {
  id: ResolvedBlogDesign["typography"];
  label: string;
  subtitle: string;
  displayFont: string;
  bodyFont: string;
  metaFont: string;
  sample: string;
};

export type BlogLayoutDef = {
  id: ResolvedBlogDesign["layout"];
  label: string;
  description: string;
};

export type BlogHeaderStyleDef = {
  id: ResolvedBlogDesign["header_style"];
  label: string;
  description: string;
};

export type BlogPresetDef = {
  id: string;
  name: string;
  subtitle: string;
  badge: string;
  config: Partial<ResolvedBlogDesign>;
};

export const DEFAULT_BLOG_DESIGN: ResolvedBlogDesign = {
  preset: "grand_quotidien",
  surface: "alabaster",
  accent: "sienna",
  custom_accent: null,
  typography: "editorial",
  layout: "magazine",
  header_style: "journal",
  card_style: "hairline",
  card_tint: "monochrome",
  radius: "soft",
  density: "balanced",
  font_scale: "md",
  reading_width: "wide",
  cover_image_url: null,
  cover_height: "medium",
  tagline: null,
  author_name: null,
  kicker: null,
  show_trends: true,
  show_images: true,
  show_badges: true,
  show_sources: true,
  show_reading_time: true,
};

export const BLOG_SURFACES: BlogSurfaceDef[] = [
  {
    id: "auto",
    label: "Thème monClair",
    description: "Suit automatiquement l'apparence globale",
    isDark: false,
    swatchBg: "var(--bg-canvas, #faf9f6)",
    swatchInk: "var(--ink-primary, #1c1917)",
    bg: "var(--bg-canvas, #faf9f6)",
    surface: "var(--bg-surface, #ffffff)",
    surfaceAlt: "var(--bg-subtle, #edeae2)",
    border: "var(--border-subtle, #e5e1d7)",
    borderStrong: "var(--border-strong, #d4cfc3)",
    ink: "var(--ink-primary, #1c1917)",
    inkSecondary: "var(--ink-secondary, #44403c)",
    inkMuted: "var(--ink-muted, #78716c)",
  },
  {
    id: "alabaster",
    label: "Albâtre",
    description: "Papier éditorial chaud",
    isDark: false,
    swatchBg: "#faf8f4",
    swatchInk: "#1b1917",
    bg: "#faf8f4",
    surface: "#ffffff",
    surfaceAlt: "#f2eee6",
    border: "#e6e0d5",
    borderStrong: "#d2c9ba",
    ink: "#1b1917",
    inkSecondary: "#45403a",
    inkMuted: "#756e65",
  },
  {
    id: "pure",
    label: "Galerie",
    description: "Blanc pur minimaliste",
    isDark: false,
    swatchBg: "#ffffff",
    swatchInk: "#111318",
    bg: "#ffffff",
    surface: "#ffffff",
    surfaceAlt: "#f6f7f9",
    border: "#e6e8ec",
    borderStrong: "#cfd4dc",
    ink: "#111318",
    inkSecondary: "#3d4451",
    inkMuted: "#6c7585",
  },
  {
    id: "sepia",
    label: "Papier Sépia",
    description: "Confort de lecture prolongée",
    isDark: false,
    swatchBg: "#f4ede0",
    swatchInk: "#282018",
    bg: "#f4ede0",
    surface: "#fbf7ee",
    surfaceAlt: "#ebe1cf",
    border: "#dfd2bd",
    borderStrong: "#c8b69b",
    ink: "#282018",
    inkSecondary: "#4f4134",
    inkMuted: "#7c6b58",
  },
  {
    id: "slate",
    label: "Ardoise Nuit",
    description: "Sombre élégant & reposant",
    isDark: true,
    swatchBg: "#11151f",
    swatchInk: "#eef2f8",
    bg: "#11151f",
    surface: "#171d2b",
    surfaceAlt: "#1e2638",
    border: "#283247",
    borderStrong: "#3a4864",
    ink: "#eef2f8",
    inkSecondary: "#c2ccdc",
    inkMuted: "#8d9bb2",
  },
  {
    id: "obsidian",
    label: "Obsidienne",
    description: "Noir profond haute couture",
    isDark: true,
    swatchBg: "#0b0b0d",
    swatchInk: "#f4f2ee",
    bg: "#0b0b0d",
    surface: "#131317",
    surfaceAlt: "#1c1c22",
    border: "#26262f",
    borderStrong: "#3a3a47",
    ink: "#f4f2ee",
    inkSecondary: "#c9c5bd",
    inkMuted: "#8f8b82",
  },
];

export const BLOG_ACCENTS: BlogAccentDef[] = [
  { id: "sienna", label: "Terre de Sienne", hexLight: "#b4532a", hexDark: "#e58962" },
  { id: "forest", label: "Vert Forêt", hexLight: "#1b6b50", hexDark: "#4cc99b" },
  { id: "navy", label: "Bleu Marine", hexLight: "#1e4b8f", hexDark: "#6ea4f7" },
  { id: "burgundy", label: "Bordeaux", hexLight: "#8f2440", hexDark: "#e56d8c" },
  { id: "indigo", label: "Indigo", hexLight: "#4338ca", hexDark: "#8f88ff" },
  { id: "gold", label: "Or Champagne", hexLight: "#9c6f19", hexDark: "#dfb458" },
  { id: "teal", label: "Sarcelle", hexLight: "#0f766e", hexDark: "#3cc9be" },
  { id: "plum", label: "Prune", hexLight: "#702892", hexDark: "#c784ea" },
  { id: "slate", label: "Graphite", hexLight: "#334155", hexDark: "#9fb0c7" },
  { id: "rose", label: "Bois de Rose", hexLight: "#be2e5b", hexDark: "#f07ca0" },
  { id: "amber", label: "Ambre", hexLight: "#b45309", hexDark: "#f2a54a" },
  { id: "cyan", label: "Cyan Quant", hexLight: "#0e7490", hexDark: "#38cae8" },
];

export const BLOG_TYPOGRAPHIES: BlogTypographyDef[] = [
  {
    id: "editorial",
    label: "Éditorial",
    subtitle: "Fraunces & Jakarta Sans",
    displayFont: "var(--font-comp-editorial, 'Fraunces', Georgia, serif)",
    bodyFont: "var(--font-sans, 'Plus Jakarta Sans', system-ui, sans-serif)",
    metaFont: "var(--font-sans, 'Plus Jakarta Sans', system-ui, sans-serif)",
    sample: "Aa",
  },
  {
    id: "press",
    label: "Grande Presse",
    subtitle: "Instrument Serif & Sans",
    displayFont: "var(--font-display, 'Instrument Serif', Georgia, serif)",
    bodyFont: "var(--font-sans, 'Plus Jakarta Sans', system-ui, sans-serif)",
    metaFont: "var(--font-mono, 'JetBrains Mono', monospace)",
    sample: "Aa",
  },
  {
    id: "literary",
    label: "Littéraire",
    subtitle: "Lora intégrale",
    displayFont: "var(--font-comp-literary, 'Lora', Georgia, serif)",
    bodyFont: "var(--font-comp-literary, 'Lora', Georgia, serif)",
    metaFont: "var(--font-sans, 'Plus Jakarta Sans', system-ui, sans-serif)",
    sample: "Aa",
  },
  {
    id: "modern",
    label: "Moderne",
    subtitle: "Space Grotesk & Sans",
    displayFont: "var(--font-comp-geometric, 'Space Grotesk', system-ui, sans-serif)",
    bodyFont: "var(--font-sans, 'Plus Jakarta Sans', system-ui, sans-serif)",
    metaFont: "var(--font-sans, 'Plus Jakarta Sans', system-ui, sans-serif)",
    sample: "Aa",
  },
  {
    id: "technical",
    label: "Tech & Quant",
    subtitle: "Space Grotesk & Mono",
    displayFont: "var(--font-comp-geometric, 'Space Grotesk', system-ui, sans-serif)",
    bodyFont: "var(--font-sans, 'Plus Jakarta Sans', system-ui, sans-serif)",
    metaFont: "var(--font-mono, 'JetBrains Mono', monospace)",
    sample: "01",
  },
];

export const BLOG_LAYOUTS: BlogLayoutDef[] = [
  { id: "magazine", label: "Magazine", description: "Article à la Une + grille 2 colonnes" },
  { id: "editorial", label: "Journal", description: "Colonnes presse séparées par filets fins" },
  { id: "bento", label: "Bento", description: "Cartes asymétriques rythmées" },
  { id: "newsletter", label: "Newsletter", description: "Colonne unique centrée façon Substack" },
  { id: "gallery", label: "Galerie", description: "Grille 3 colonnes orientée visuels" },
];

export const BLOG_HEADER_STYLES: BlogHeaderStyleDef[] = [
  { id: "journal", label: "Journal", description: "Filet double, date & titre de Une" },
  { id: "hero", label: "Couverture", description: "Bandeau panoramique immersif" },
  { id: "minimal", label: "Minimaliste", description: "Centré, épuré et respirant" },
  { id: "split", label: "Asymétrique", description: "Titre à gauche, chapeau à droite" },
];

export const BLOG_PRESETS: BlogPresetDef[] = [
  {
    id: "grand_quotidien",
    name: "Le Grand Quotidien",
    subtitle: "Presse classique · Albâtre · Filets fins",
    badge: "Presse",
    config: {
      preset: "grand_quotidien",
      surface: "alabaster",
      accent: "sienna",
      custom_accent: null,
      typography: "press",
      layout: "editorial",
      header_style: "journal",
      card_style: "hairline",
      card_tint: "monochrome",
      radius: "sharp",
      density: "balanced",
    },
  },
  {
    id: "kinfolk",
    name: "Revue Kinfolk",
    subtitle: "Minimalisme pur · Fraunces · Aéré",
    badge: "Design",
    config: {
      preset: "kinfolk",
      surface: "pure",
      accent: "forest",
      custom_accent: null,
      typography: "editorial",
      layout: "magazine",
      header_style: "minimal",
      card_style: "borderless",
      card_tint: "monochrome",
      radius: "soft",
      density: "airy",
    },
  },
  {
    id: "observateur_nuit",
    name: "L'Observateur Nuit",
    subtitle: "Ardoise sombre · Bento · Verre subtil",
    badge: "Sombre",
    config: {
      preset: "observateur_nuit",
      surface: "slate",
      accent: "indigo",
      custom_accent: null,
      typography: "modern",
      layout: "bento",
      header_style: "split",
      card_style: "glass",
      card_tint: "subtle",
      radius: "rounded",
      density: "balanced",
    },
  },
  {
    id: "carnet_litteraire",
    name: "Carnet Littéraire",
    subtitle: "Papier sépia · Lora · Lecture sereine",
    badge: "Essai",
    config: {
      preset: "carnet_litteraire",
      surface: "sepia",
      accent: "burgundy",
      custom_accent: null,
      typography: "literary",
      layout: "newsletter",
      header_style: "minimal",
      card_style: "hairline",
      card_tint: "monochrome",
      radius: "soft",
      density: "airy",
      reading_width: "wide",
    },
  },
  {
    id: "atelier_obsidienne",
    name: "Atelier Obsidienne",
    subtitle: "Noir profond · Or champagne · Luxe",
    badge: "Luxe",
    config: {
      preset: "atelier_obsidienne",
      surface: "obsidian",
      accent: "gold",
      custom_accent: null,
      typography: "editorial",
      layout: "magazine",
      header_style: "hero",
      card_style: "hairline",
      card_tint: "monochrome",
      radius: "sharp",
      density: "airy",
    },
  },
  {
    id: "gazette_tech",
    name: "Gazette Tech & Quant",
    subtitle: "Ardoise · Mono · Bento dense",
    badge: "Tech",
    config: {
      preset: "gazette_tech",
      surface: "slate",
      accent: "cyan",
      custom_accent: null,
      typography: "technical",
      layout: "bento",
      header_style: "split",
      card_style: "hairline",
      card_tint: "subtle",
      radius: "soft",
      density: "compact",
    },
  },
  {
    id: "galerie_monocle",
    name: "Galerie Monocle",
    subtitle: "Albâtre · Bleu marine · 3 colonnes",
    badge: "Visuel",
    config: {
      preset: "galerie_monocle",
      surface: "alabaster",
      accent: "navy",
      custom_accent: null,
      typography: "press",
      layout: "gallery",
      header_style: "journal",
      card_style: "elevated",
      card_tint: "monochrome",
      radius: "soft",
      density: "balanced",
      reading_width: "wide",
    },
  },
  {
    id: "edition_terracotta",
    name: "Édition Terracotta",
    subtitle: "Chaleureux · Fraunces · Magazine",
    badge: "Éditorial",
    config: {
      preset: "edition_terracotta",
      surface: "alabaster",
      accent: "sienna",
      custom_accent: null,
      typography: "editorial",
      layout: "magazine",
      header_style: "hero",
      card_style: "elevated",
      card_tint: "editorial",
      radius: "rounded",
      density: "balanced",
    },
  },
];

const LEGACY_THEME_MAP: Record<string, Partial<ResolvedBlogDesign>> = {
  sunset: { surface: "alabaster", accent: "sienna", preset: "edition_terracotta" },
  cyber: { surface: "slate", accent: "indigo", preset: "observateur_nuit" },
  emerald: { surface: "pure", accent: "forest", preset: "kinfolk" },
  synthwave: { surface: "obsidian", accent: "plum", preset: "atelier_obsidienne" },
  ocean: { surface: "alabaster", accent: "navy", preset: "galerie_monocle" },
  ruby: { surface: "sepia", accent: "burgundy", preset: "carnet_litteraire" },
  mocha: { surface: "sepia", accent: "amber", preset: "carnet_litteraire" },
  sakura: { surface: "pure", accent: "rose", preset: "kinfolk" },
  matrix: { surface: "obsidian", accent: "forest", preset: "gazette_tech" },
  nordic: { surface: "pure", accent: "cyan", preset: "galerie_monocle" },
  terracotta: { surface: "alabaster", accent: "sienna", preset: "edition_terracotta" },
  plum: { surface: "alabaster", accent: "plum", preset: "grand_quotidien" },
  mint: { surface: "pure", accent: "teal", preset: "kinfolk" },
  slate: { surface: "slate", accent: "slate", preset: "gazette_tech" },
  gold: { surface: "obsidian", accent: "gold", preset: "atelier_obsidienne" },
  volcano: { surface: "obsidian", accent: "sienna", preset: "atelier_obsidienne" },
  peacock: { surface: "alabaster", accent: "teal", preset: "galerie_monocle" },
  aurora: { surface: "slate", accent: "indigo", preset: "observateur_nuit" },
  berry: { surface: "alabaster", accent: "rose", preset: "edition_terracotta" },
  caramel: { surface: "sepia", accent: "amber", preset: "carnet_litteraire" },
  steel: { surface: "pure", accent: "slate", preset: "grand_quotidien" },
};

const HEX_RE = /^#[0-9a-fA-F]{6}$/;
const HTTP_URL_RE = /^https?:\/\/[^\s<>"']+$/i;

export function normalizeHexColor(value?: string | null): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  return HEX_RE.test(trimmed) ? trimmed.toLowerCase() : null;
}

export function isSafeHttpUrl(value?: string | null): boolean {
  if (!value) return false;
  return HTTP_URL_RE.test(value.trim());
}

export function resolveBlogDesign(
  designConfig?: BlogDesignConfig | null,
  legacyTheme?: string | null,
): ResolvedBlogDesign {
  const legacyPatch = legacyTheme ? LEGACY_THEME_MAP[legacyTheme] || {} : {};
  const presetId = designConfig?.preset ?? legacyPatch.preset ?? DEFAULT_BLOG_DESIGN.preset;
  const presetDef = presetId ? BLOG_PRESETS.find(p => p.id === presetId) : undefined;

  const merged: ResolvedBlogDesign = {
    ...DEFAULT_BLOG_DESIGN,
    ...(presetDef ? presetDef.config : {}),
    ...legacyPatch,
    ...(designConfig || {}),
    custom_accent: normalizeHexColor(designConfig?.custom_accent ?? null),
    cover_image_url: isSafeHttpUrl(designConfig?.cover_image_url)
      ? designConfig!.cover_image_url!.trim()
      : null,
    tagline: designConfig?.tagline?.trim() || null,
    author_name: designConfig?.author_name?.trim() || null,
    kicker: designConfig?.kicker?.trim() || null,
    show_trends: designConfig?.show_trends ?? DEFAULT_BLOG_DESIGN.show_trends,
    show_images: designConfig?.show_images ?? DEFAULT_BLOG_DESIGN.show_images,
    show_badges: designConfig?.show_badges ?? DEFAULT_BLOG_DESIGN.show_badges,
    show_sources: designConfig?.show_sources ?? DEFAULT_BLOG_DESIGN.show_sources,
    show_reading_time: designConfig?.show_reading_time ?? DEFAULT_BLOG_DESIGN.show_reading_time,
  };
  return merged;
}

export function applyPresetToDesign(
  current: ResolvedBlogDesign,
  presetId: string,
): ResolvedBlogDesign {
  const preset = BLOG_PRESETS.find(p => p.id === presetId);
  if (!preset) return current;
  return {
    ...current,
    ...preset.config,
    preset: preset.id,
  };
}

export function resolveAccentHex(design: ResolvedBlogDesign): string {
  const surface = BLOG_SURFACES.find(s => s.id === design.surface) ?? BLOG_SURFACES[1];
  if (design.accent === "custom" && design.custom_accent) {
    return design.custom_accent;
  }
  const found = BLOG_ACCENTS.find(a => a.id === design.accent) ?? BLOG_ACCENTS[0];
  return surface.isDark ? found.hexDark : found.hexLight;
}

export function resolveBlogDesignVars(design: ResolvedBlogDesign): Record<string, string> {
  const surface = BLOG_SURFACES.find(s => s.id === design.surface) ?? BLOG_SURFACES[1];
  const typo = BLOG_TYPOGRAPHIES.find(t => t.id === design.typography) ?? BLOG_TYPOGRAPHIES[0];
  const accentHex = resolveAccentHex(design);

  const radiusMap = {
    sharp: { lg: "4px", sm: "2px" },
    soft: { lg: "12px", sm: "7px" },
    rounded: { lg: "20px", sm: "12px" },
  }[design.radius];

  const densityMap = {
    airy: { gap: "28px", pad: "26px" },
    balanced: { gap: "20px", pad: "20px" },
    compact: { gap: "14px", pad: "15px" },
  }[design.density];

  const fontScaleMap = {
    sm: { body: "13.5px", lead: "28px" },
    md: { body: "15px", lead: "36px" },
    lg: { body: "16.5px", lead: "42px" },
  }[design.font_scale];

  const widthMap = {
    narrow: "1040px",
    normal: "1480px",
    wide: "100%",
  }[design.reading_width];

  const coverHeightMap = {
    compact: "180px",
    medium: "260px",
    tall: "350px",
  }[design.cover_height];

  return {
    "--blog-bg": surface.bg,
    "--blog-surface": surface.surface,
    "--blog-surface-alt": surface.surfaceAlt,
    "--blog-border": surface.border,
    "--blog-border-strong": surface.borderStrong,
    "--blog-ink": surface.ink,
    "--blog-ink-secondary": surface.inkSecondary,
    "--blog-ink-muted": surface.inkMuted,
    "--blog-accent": accentHex,
    "--blog-accent-soft": `color-mix(in srgb, ${accentHex} 11%, transparent)`,
    "--blog-accent-border": `color-mix(in srgb, ${accentHex} 32%, ${surface.border})`,
    "--blog-font-display": typo.displayFont,
    "--blog-font-body": typo.bodyFont,
    "--blog-font-meta": typo.metaFont,
    "--blog-radius": radiusMap.lg,
    "--blog-radius-sm": radiusMap.sm,
    "--blog-gap": densityMap.gap,
    "--blog-card-pad": densityMap.pad,
    "--blog-body-size": fontScaleMap.body,
    "--blog-lead-size": fontScaleMap.lead,
    "--blog-max-width": widthMap,
    "--blog-cover-height": coverHeightMap,
  };
}

export function estimatePostReadingMinutes(post?: BlogPost | null): number {
  if (!post) return 1;
  const textParts: string[] = [post.title || "", post.summary || ""];
  if (post.cards && post.cards.length > 0) {
    for (const c of post.cards) {
      textParts.push(c.title || "", c.text || "");
    }
  } else if (post.content) {
    textParts.push(post.content);
  }
  const words = textParts
    .join(" ")
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
  return Math.max(1, Math.round(words / 210));
}
