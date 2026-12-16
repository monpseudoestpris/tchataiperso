export type ThemeId =
  | "auto"
  | "playful"
  | "obsidian-gold"
  | "cyber-neon"
  | "aurora-emerald"
  | "solar-crimson"
  | "prism-light"
  | "ocean"
  | "forest"
  | "sunset"
  | "monochrome";

export interface ThemeIframePalette {
  bg: string;
  ink: string;
  boxBg: string;
  boxBorder: string;
  boxInk: string;
  accent: string;
}

export interface ThemeDefinition {
  id: ThemeId;
  name: string;
  tagline: string;
  isDark: boolean;
  previewColors: readonly [string, string, string];
  hasGoldMotes: boolean;
  iframePalette: ThemeIframePalette;
}

export const DEFAULT_THEME_ID: ThemeId = "auto";
export const THEME_STORAGE_PREFIX = "clair:fb-theme";

const AUTO_CLAIR_THEME: ThemeDefinition = {
  id: "auto",
  name: "Auto (monClair)",
  tagline: "Synchronisé automatiquement avec votre palette monClair active",
  isDark: false,
  previewColors: ["#FAF7F2", "#3B5BDB", "#182232"],
  hasGoldMotes: false,
  iframePalette: {
    bg: "#FFFFFF",
    ink: "#182232",
    boxBg: "#EEF2FF",
    boxBorder: "#C7D2FE",
    boxInk: "#1E3A8A",
    accent: "#3B5BDB",
  },
};

const PLAYFUL_THEME: ThemeDefinition = {
  id: "playful",
  name: "Pop Vivant",
  tagline: "Crème chaleureuse, violet électrique & corail",
  isDark: false,
  previewColors: ["#FFF8F1", "#6D28D9", "#F97316"],
  hasGoldMotes: false,
  iframePalette: {
    bg: "#FFFFFF",
    ink: "#1F1534",
    boxBg: "#F2E9FF",
    boxBorder: "#C4A5FD",
    boxInk: "#4C1D95",
    accent: "#6D28D9",
  },
};

const OBSIDIAN_GOLD_THEME: ThemeDefinition = {
  id: "obsidian-gold",
  name: "Noir & Doré",
  tagline: "Obsidienne profonde & reflets or liquide",
  isDark: true,
  previewColors: ["#07070A", "#F5C451", "#FFE49E"],
  hasGoldMotes: true,
  iframePalette: {
    bg: "#14141C",
    ink: "#FBF7EC",
    boxBg: "#211B0F",
    boxBorder: "#785A1E",
    boxInk: "#FDE8B0",
    accent: "#F5C451",
  },
};

export const THEMES: readonly ThemeDefinition[] = [
  AUTO_CLAIR_THEME,
  PLAYFUL_THEME,
  OBSIDIAN_GOLD_THEME,
  {
    id: "cyber-neon",
    name: "Cyber Néon",
    tagline: "Magenta électrique & cyan synthwave",
    isDark: true,
    previewColors: ["#080716", "#FF2E93", "#00F0FF"],
    hasGoldMotes: false,
    iframePalette: {
      bg: "#171333",
      ink: "#F7F3FF",
      boxBg: "#271447",
      boxBorder: "#8B2FC9",
      boxInk: "#F3D9FF",
      accent: "#FF2E93",
    },
  },
  {
    id: "aurora-emerald",
    name: "Aurore Émeraude",
    tagline: "Émeraude boréale & turquoise vif",
    isDark: true,
    previewColors: ["#051210", "#10F5A0", "#00D4FF"],
    hasGoldMotes: false,
    iframePalette: {
      bg: "#0F2621",
      ink: "#EEFFF8",
      boxBg: "#0D382D",
      boxBorder: "#158063",
      boxInk: "#C6FCE6",
      accent: "#10F5A0",
    },
  },
  {
    id: "solar-crimson",
    name: "Solaire Rubis",
    tagline: "Rubis incandescent & ambre doré",
    isDark: true,
    previewColors: ["#12070A", "#FF3D5A", "#FF9F1C"],
    hasGoldMotes: false,
    iframePalette: {
      bg: "#241016",
      ink: "#FFF4F5",
      boxBg: "#3A131E",
      boxBorder: "#9E2A45",
      boxInk: "#FFD6DE",
      accent: "#FF3D5A",
    },
  },
  {
    id: "prism-light",
    name: "Prisme Clair",
    tagline: "Blanc nacré, cobalt électrique & iris",
    isDark: false,
    previewColors: ["#F7F8FC", "#3B5BFF", "#A855F7"],
    hasGoldMotes: false,
    iframePalette: {
      bg: "#FFFFFF",
      ink: "#14162B",
      boxBg: "#EEF2FF",
      boxBorder: "#C7D2FE",
      boxInk: "#1E3A8A",
      accent: "#3B5BFF",
    },
  },
  {
    id: "ocean",
    name: "Océan",
    tagline: "Bleu abyssal & cyan lumineux",
    isDark: true,
    previewColors: ["#071F30", "#06B6D4", "#67E8F9"],
    hasGoldMotes: false,
    iframePalette: {
      bg: "#0D3247",
      ink: "#E0F2FE",
      boxBg: "#083344",
      boxBorder: "#0E7490",
      boxInk: "#BAE6FD",
      accent: "#06B6D4",
    },
  },
  {
    id: "forest",
    name: "Forêt",
    tagline: "Pin profond & émeraude apaisante",
    isDark: true,
    previewColors: ["#022C22", "#22C55E", "#86EFAC"],
    hasGoldMotes: false,
    iframePalette: {
      bg: "#064E3B",
      ink: "#D1FAE5",
      boxBg: "#14532D",
      boxBorder: "#15803D",
      boxInk: "#BBF7D0",
      accent: "#22C55E",
    },
  },
  {
    id: "sunset",
    name: "Sunset",
    tagline: "Violet crépusculaire & rose corail",
    isDark: true,
    previewColors: ["#2E1065", "#F43F5E", "#FDA4AF"],
    hasGoldMotes: false,
    iframePalette: {
      bg: "#4C1D95",
      ink: "#EDE9FE",
      boxBg: "#881337",
      boxBorder: "#BE123C",
      boxInk: "#FECDD3",
      accent: "#F43F5E",
    },
  },
  {
    id: "monochrome",
    name: "Monochrome",
    tagline: "Noir pur & contraste blanc net",
    isDark: true,
    previewColors: ["#000000", "#404040", "#FFFFFF"],
    hasGoldMotes: false,
    iframePalette: {
      bg: "#171717",
      ink: "#F5F5F5",
      boxBg: "#262626",
      boxBorder: "#525252",
      boxInk: "#E5E5E5",
      accent: "#FFFFFF",
    },
  },
] as const;

const THEME_MAP: ReadonlyMap<ThemeId, ThemeDefinition> = new Map(
  THEMES.map((theme) => [theme.id, theme]),
);

export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === "string" && THEME_MAP.has(value as ThemeId);
}

function isClairDocumentDark(): boolean {
  if (typeof document === "undefined") {
    return false;
  }
  const root = document.documentElement;
  const dataMode = root.getAttribute("data-color-mode") || root.getAttribute("data-theme-mode");
  if (dataMode === "dark") {
    return true;
  }
  if (root.classList.contains("dark")) {
    return true;
  }
  try {
    const rawBg = getComputedStyle(root).getPropertyValue("--bg-canvas").trim();
    if (rawBg.startsWith("#") && rawBg.length === 7) {
      const r = parseInt(rawBg.slice(1, 3), 16);
      const g = parseInt(rawBg.slice(3, 5), 16);
      const b = parseInt(rawBg.slice(5, 7), 16);
      return 0.299 * r + 0.587 * g + 0.114 * b < 110;
    }
  } catch {
    // Repli clair par défaut
  }
  return false;
}

export function getThemeDefinition(id: ThemeId): ThemeDefinition {
  const base = THEME_MAP.get(id) ?? AUTO_CLAIR_THEME;
  if (base.id !== "auto") {
    return base;
  }
  if (!isClairDocumentDark()) {
    return base;
  }
  return {
    ...base,
    isDark: true,
    iframePalette: {
      bg: "#141824",
      ink: "#F3F4F6",
      boxBg: "#1E2538",
      boxBorder: "#3B4B6B",
      boxInk: "#DBEAFE",
      accent: "#60A5FA",
    },
  };
}

export function buildThemeStorageSlot(userId?: string | null): string {
  const clean = (userId ?? "").trim().replace(/[^a-zA-Z0-9_-]/g, "_");
  return `${THEME_STORAGE_PREFIX}:${clean || "default"}`;
}

export function loadStoredThemeId(userId?: string | null): ThemeId {
  if (typeof window === "undefined") {
    return DEFAULT_THEME_ID;
  }
  try {
    const scoped = window.localStorage.getItem(buildThemeStorageSlot(userId));
    if (isThemeId(scoped)) {
      return scoped;
    }
    const fallback = window.localStorage.getItem(buildThemeStorageSlot(null));
    if (isThemeId(fallback)) {
      return fallback;
    }
  } catch {
    // Repli sûr si localStorage est restreint
  }
  return DEFAULT_THEME_ID;
}

export function saveStoredThemeId(id: ThemeId, userId?: string | null): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(buildThemeStorageSlot(userId), id);
  } catch {
    // Ignorer silencieusement sous sandbox strict
  }
}
