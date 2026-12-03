"use client";

import type { CSSProperties, ReactNode } from "react";
import type {
  ComponentDesignConfig,
  DesignBgPattern,
  DesignCardStyle,
  DesignFontPairing,
  DesignHeroStyle,
  DesignPresetId,
} from "@/lib/dynamic-components";
import styles from "./dynamic-component-renderer.module.css";

export interface DesignPresetSpec {
  id: Exclude<DesignPresetId, "auto">;
  label: string;
  hint: string;
  accent_color: string;
  secondary_color: string;
  font_pairing: DesignFontPairing;
  bg_pattern: DesignBgPattern;
  card_style: DesignCardStyle;
  hero_style: DesignHeroStyle;
  logo_key: string;
}

export const DESIGN_PRESET_SPECS: DesignPresetSpec[] = [
  {
    id: "botanical_fresh",
    label: "Botanique & Frais",
    hint: "Vert sauge, police éditoriale, idéal Nutrition & Bien-être",
    accent_color: "#15803d",
    secondary_color: "#d97706",
    font_pairing: "editorial_serif",
    bg_pattern: "botanical_waves",
    card_style: "soft_tinted",
    hero_style: "photo_backdrop",
    logo_key: "nutrition",
  },
  {
    id: "editorial_warm",
    label: "Éditorial Chaleureux",
    hint: "Terre de Sienne & crème, élégant pour cuisine ou gestion",
    accent_color: "#b4532a",
    secondary_color: "#d97706",
    font_pairing: "editorial_serif",
    bg_pattern: "dots",
    card_style: "elevated",
    hero_style: "editorial",
    logo_key: "productivity",
  },
  {
    id: "ocean_travel",
    label: "Océan & Évasion",
    hint: "Azur, topographie et bannière lumineuse pour voyages",
    accent_color: "#0284c7",
    secondary_color: "#f59e0b",
    font_pairing: "modern_sans",
    bg_pattern: "topography",
    card_style: "elevated",
    hero_style: "photo_backdrop",
    logo_key: "travel",
  },
  {
    id: "fintech_slate",
    label: "Ardoise & Finance",
    hint: "Émeraude sobre, grille technique et chiffres précis",
    accent_color: "#0f766e",
    secondary_color: "#3b82f6",
    font_pairing: "mono_precision",
    bg_pattern: "grid",
    card_style: "bordered",
    hero_style: "gradient_mesh",
    logo_key: "finance",
  },
  {
    id: "academic_atelier",
    label: "Atelier Académique",
    hint: "Ambre chaud & police littéraire pour cours et révisions",
    accent_color: "#b45309",
    secondary_color: "#4f46e5",
    font_pairing: "literary_classic",
    bg_pattern: "diagonal_soft",
    card_style: "soft_tinted",
    hero_style: "editorial",
    logo_key: "learning",
  },
  {
    id: "creative_studio",
    label: "Studio Créatif",
    hint: "Violet/corail, verre doux et typographie géométrique",
    accent_color: "#7c3aed",
    secondary_color: "#e11d48",
    font_pairing: "geometric_tech",
    bg_pattern: "dots",
    card_style: "glass",
    hero_style: "gradient_mesh",
    logo_key: "creative",
  },
  {
    id: "minimal_clean",
    label: "Minimaliste Épuré",
    hint: "Sobriété maximale, contraste net, zéro distraction",
    accent_color: "#334155",
    secondary_color: "#0891b2",
    font_pairing: "modern_sans",
    bg_pattern: "none",
    card_style: "bordered",
    hero_style: "minimal",
    logo_key: "tech",
  },
];

export const DESIGN_FONT_SPECS: {
  id: DesignFontPairing;
  label: string;
  headingCss: string;
  bodyCss: string;
  sample: string;
}[] = [
  {
    id: "editorial_serif",
    label: "Éditorial Serif (Fraunces)",
    headingCss: "var(--font-comp-editorial)",
    bodyCss: "var(--font-sans)",
    sample: "Fraunces + Jakarta",
  },
  {
    id: "modern_sans",
    label: "Moderne Sans (Jakarta)",
    headingCss: "var(--font-sans)",
    bodyCss: "var(--font-sans)",
    sample: "Plus Jakarta Sans",
  },
  {
    id: "geometric_tech",
    label: "Géométrique (Space Grotesk)",
    headingCss: "var(--font-comp-geometric)",
    bodyCss: "var(--font-sans)",
    sample: "Space Grotesk",
  },
  {
    id: "literary_classic",
    label: "Classique (Lora Serif)",
    headingCss: "var(--font-comp-literary)",
    bodyCss: "var(--font-sans)",
    sample: "Lora + Jakarta",
  },
  {
    id: "mono_precision",
    label: "Précision (JetBrains Mono)",
    headingCss: "var(--font-mono)",
    bodyCss: "var(--font-sans)",
    sample: "JetBrains Mono",
  },
];

export const DESIGN_PATTERN_SPECS: { id: DesignBgPattern; label: string }[] = [
  { id: "none", label: "Aucun" },
  { id: "botanical_waves", label: "Ondes douces" },
  { id: "dots", label: "Points subtils" },
  { id: "grid", label: "Grille fine" },
  { id: "topography", label: "Topographie" },
  { id: "diagonal_soft", label: "Trame diagonale" },
];

export const THEMATIC_LOGO_PRESETS: { id: string; label: string; svg: string }[] = [
  {
    id: "nutrition",
    label: "Salade & Nutrition",
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><rect width="64" height="64" rx="16" fill="#ecfdf5"/><path d="M14 35h36c0 10.5-8 18-18 18s-18-7.5-18-18Z" fill="#059669"/><path d="M18 35c2-9 9-15 16-16-1 8-5 13-11 16" fill="#34d399"/><path d="M46 35c-2-8-7-13-14-14 1 6 4 11 9 14" fill="#10b981"/><circle cx="32" cy="24" r="5" fill="#f59e0b"/><circle cx="24" cy="29" r="3" fill="#fb7185"/><circle cx="40" cy="29" r="2.8" fill="#84cc16"/><path d="M22 53h20" stroke="#047857" stroke-width="3" stroke-linecap="round"/></svg>',
  },
  {
    id: "travel",
    label: "Voyage & Montagnes",
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><rect width="64" height="64" rx="16" fill="#eff6ff"/><circle cx="44" cy="19" r="6" fill="#fbbf24"/><path d="M10 46 25 25l10 13 7-9 12 17H10Z" fill="#0284c7"/><path d="M25 25l5 7-4 2-4-2 3-7Z" fill="#e0f2fe"/><path d="M12 50c7-3 14 3 21 0s13-3 19 0" stroke="#0ea5e9" stroke-width="3" stroke-linecap="round"/></svg>',
  },
  {
    id: "finance",
    label: "Finance & Marchés",
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><rect width="64" height="64" rx="16" fill="#f1f5f9"/><path d="M14 48h36" stroke="#94a3b8" stroke-width="2.5" stroke-linecap="round"/><rect x="17" y="33" width="7" height="12" rx="2" fill="#0f766e"/><rect x="28" y="25" width="7" height="20" rx="2" fill="#0d9488"/><rect x="39" y="18" width="7" height="27" rx="2" fill="#14b8a6"/><path d="M16 26 28 19l10 4 11-10" stroke="#0f172a" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/><circle cx="49" cy="13" r="3" fill="#f59e0b"/></svg>',
  },
  {
    id: "learning",
    label: "Cours & Savoir",
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><rect width="64" height="64" rx="16" fill="#fffbeb"/><path d="M14 22c6-2 13-1 18 3 5-4 12-5 18-3v24c-6-2-13-1-18 3-5-4-12-5-18-3V22Z" fill="#d97706"/><path d="M32 25v24" stroke="#fef3c7" stroke-width="2.5"/><path d="M32 10l2.2 4.5 5 .7-3.6 3.5.9 5-4.5-2.4-4.5 2.4.9-5-3.6-3.5 5-.7L32 10Z" fill="#f59e0b"/></svg>',
  },
  {
    id: "fitness",
    label: "Sport & Énergie",
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><rect width="64" height="64" rx="16" fill="#fef2f2"/><path d="M34 12c6 7 11 13 11 22a13 13 0 1 1-26 0c0-6 3-11 7-15 0 4 2 6 4 7 0-6 2-10 4-14Z" fill="#e11d48"/><path d="M32 28c3 3 5 6 5 10a6 6 0 1 1-12 0c0-3 2-5 4-7 0 2 1 3 3-3Z" fill="#fda4af"/></svg>',
  },
  {
    id: "creative",
    label: "Créatif & Design",
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><rect width="64" height="64" rx="16" fill="#f5f3ff"/><path d="M32 14c11 0 19 7.5 19 16.5 0 4.5-3.2 7.5-7.5 7.5H39c-2.2 0-3.8 1.8-3.5 4 .3 2.5 1.5 4.2 1.5 6 0 2.4-2.2 4-5 4-11 0-19-8.5-19-19S21 14 32 14Z" fill="#7c3aed"/><circle cx="24" cy="27" r="3" fill="#fbbf24"/><circle cx="33" cy="22" r="3" fill="#34d399"/><circle cx="42" cy="27" r="3" fill="#fb7185"/><circle cx="23" cy="37" r="3" fill="#38bdf8"/></svg>',
  },
  {
    id: "tech",
    label: "Tech & Code",
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><rect width="64" height="64" rx="16" fill="#eef2ff"/><path d="M24 23 15 32l9 9M40 23l9 9-9 9M35 19l-6 26" stroke="#4f46e5" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  },
  {
    id: "productivity",
    label: "Productivité",
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><rect width="64" height="64" rx="16" fill="#fef3c7"/><rect x="14" y="16" width="36" height="34" rx="7" fill="#b4532a"/><path d="M14 25h36" stroke="#fef3c7" stroke-width="2.5"/><path d="M23 36l6 6 13-13" stroke="#ffffff" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  },
];

export function createDefaultDesignConfig(): ComponentDesignConfig {
  return {
    preset_id: "auto",
    accent_color: "",
    secondary_color: "",
    font_pairing: "modern_sans",
    bg_pattern: "none",
    card_style: "bordered",
    hero_enabled: true,
    hero_style: "editorial",
    hero_badge: "",
    custom_logo_svg: "",
    background_image_url: "",
    background_image_prompt: "",
    background_opacity: 0.24,
  };
}

export function resolveDesignConfig(
  raw?: ComponentDesignConfig | null,
): ComponentDesignConfig {
  const base = createDefaultDesignConfig();
  if (!raw) return base;
  const preset = DESIGN_PRESET_SPECS.find((p) => p.id === raw.preset_id);
  return {
    ...base,
    ...raw,
    accent_color: raw.accent_color || preset?.accent_color || "",
    secondary_color: raw.secondary_color || preset?.secondary_color || "",
    font_pairing: raw.font_pairing || preset?.font_pairing || "modern_sans",
    bg_pattern: raw.bg_pattern || preset?.bg_pattern || "none",
    card_style: raw.card_style || preset?.card_style || "bordered",
    hero_style: raw.hero_style || preset?.hero_style || "editorial",
    background_opacity:
      typeof raw.background_opacity === "number" && Number.isFinite(raw.background_opacity)
        ? Math.max(0.08, Math.min(0.55, raw.background_opacity))
        : 0.24,
  };
}

export function buildComponentThemeStyle(
  raw?: ComponentDesignConfig | null,
): CSSProperties {
  const dc = resolveDesignConfig(raw);
  const fontSpec =
    DESIGN_FONT_SPECS.find((f) => f.id === dc.font_pairing) ?? DESIGN_FONT_SPECS[1];

  const vars: Record<string, string> = {
    "--comp-heading-font": fontSpec.headingCss,
    "--comp-body-font": fontSpec.bodyCss,
    "--comp-bg-opacity": String(dc.background_opacity),
  };

  if (/^#[0-9a-fA-F]{6}$/.test(dc.accent_color)) {
    vars["--comp-accent"] = dc.accent_color;
    vars["--comp-accent-soft"] = `color-mix(in srgb, ${dc.accent_color} 12%, var(--bg-surface))`;
    vars["--comp-accent-border"] = `color-mix(in srgb, ${dc.accent_color} 34%, var(--border-subtle))`;
  }
  if (/^#[0-9a-fA-F]{6}$/.test(dc.secondary_color)) {
    vars["--comp-secondary"] = dc.secondary_color;
  }

  return vars as CSSProperties;
}

export function svgToSafeDataUri(rawSvg: string): string | null {
  const s = (rawSvg || "").trim();
  if (!s.toLowerCase().startsWith("<svg") || !s.toLowerCase().includes("</svg>")) {
    return null;
  }
  // Défense en profondeur côté client : bloque tout script/handler même si déjà assaini backend
  if (/<script|on\w+\s*=|javascript:/i.test(s)) {
    return null;
  }
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(s)}`;
}

export function ComponentCustomLogo({
  svg,
  size = 44,
  fallback,
  alt = "",
}: {
  svg?: string | null;
  size?: number;
  fallback: ReactNode;
  alt?: string;
}) {
  const dataUri = svg ? svgToSafeDataUri(svg) : null;
  if (!dataUri) return <>{fallback}</>;
  return (
    <img
      src={dataUri}
      alt={alt}
      width={size}
      height={size}
      draggable={false}
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.25),
        display: "block",
        flexShrink: 0,
        objectFit: "contain",
      }}
    />
  );
}

export function ComponentHeroBanner({
  name,
  tagline,
  design,
  fallbackIcon,
}: {
  name: string;
  tagline?: string;
  design?: ComponentDesignConfig | null;
  fallbackIcon: ReactNode;
}) {
  const dc = resolveDesignConfig(design);
  if (!dc.hero_enabled) return null;

  const hasPhoto = Boolean(
    dc.background_image_url &&
      /^\/api\/(?:images|files|components)\/[a-zA-Z0-9._/\-]+$/.test(dc.background_image_url),
  );
  const effectiveHeroStyle =
    dc.hero_style === "photo_backdrop" && !hasPhoto ? "gradient_mesh" : dc.hero_style;

  return (
    <header
      className={styles.heroBanner}
      data-hero-style={effectiveHeroStyle}
      data-has-photo={hasPhoto ? "true" : "false"}
    >
      {hasPhoto && (
        <div
          className={styles.heroPhotoLayer}
          aria-hidden="true"
          style={{
            backgroundImage: `url("${dc.background_image_url}")`,
            opacity: dc.background_opacity + 0.14,
          }}
        />
      )}
      <div className={styles.heroContent}>
        <div className={styles.heroLogoBox}>
          <ComponentCustomLogo svg={dc.custom_logo_svg} size={56} fallback={fallbackIcon} />
        </div>
        <div className={styles.heroTextCol}>
          {dc.hero_badge && <span className={styles.heroBadge}>{dc.hero_badge}</span>}
          <h3 className={styles.heroTitle}>{name}</h3>
          {tagline && <p className={styles.heroSubtitle}>{tagline}</p>}
        </div>
      </div>
    </header>
  );
}
