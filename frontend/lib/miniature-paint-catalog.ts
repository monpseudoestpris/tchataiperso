/**
 * Catalogue de peintures acryliques pour figurines, presets de teintes et
 * ambiances lumineuses (Hue Shifting). 100 % local et hors-ligne.
 */

export type PaintFamily =
  | "neutral"
  | "yellow"
  | "red"
  | "purple"
  | "blue"
  | "green"
  | "earth";

export type CoverageLevel =
  | "opaque"
  | "semi-opaque"
  | "semi-transparent"
  | "transparent";

export interface MiniaturePaint {
  id: string;
  name: string;
  shortName: string;
  hex: string;
  family: PaintFamily;
  /** Opacité par couche fine diluée (0.25 = très transparent, 0.92 = très couvrant). */
  opacity: number;
  /** Force colorante du pigment dans un mélange (0.5 = faible, 1.3 = dominant). */
  tintingStrength: number;
  coverage: CoverageLevel;
  defaultOwned: boolean;
}

export interface MiniatureColorPreset {
  id: string;
  name: string;
  hex: string;
  usage: string;
}

export type HueShiftAmbianceId =
  | "warm_zenithal"
  | "moonlight"
  | "forest_magic"
  | "forge_osl"
  | "neutral_studio";

export interface HueShiftAmbiance {
  id: HueShiftAmbianceId;
  name: string;
  shortName: string;
  description: string;
  /** Teinte cible des lumières (degrés HSL 0..360) ou null si neutre. */
  highlightTargetHue: number | null;
  /** Teinte cible des ombres (degrés HSL 0..360) ou null si neutre. */
  shadowTargetHue: number | null;
  /** Intensité par défaut du décalage (0..1). */
  defaultIntensity: number;
  /** Couleur de teinte d'éclaircissement (pour recette de mélange). */
  highlightTintHex: string;
  highlightTintName: string;
  /** Couleur de teinte d'ombre (pour recette de mélange). */
  shadowTintHex: string;
  shadowTintName: string;
  /** Couleur de lumière réfléchie du socle/environnement. */
  ambientBounceHex: string;
}

export const MINIATURE_PAINTS: readonly MiniaturePaint[] = [
  {
    id: "titanium_white",
    name: "Blanc Titane",
    shortName: "Blanc",
    hex: "#F6F4EC",
    family: "neutral",
    opacity: 0.72,
    tintingStrength: 0.9,
    coverage: "semi-opaque",
    defaultOwned: true,
  },
  {
    id: "bone_ivory",
    name: "Ivoire Os",
    shortName: "Ivoire",
    hex: "#E8DEC4",
    family: "neutral",
    opacity: 0.82,
    tintingStrength: 0.78,
    coverage: "opaque",
    defaultOwned: true,
  },
  {
    id: "neutral_gray",
    name: "Gris Pierre",
    shortName: "Gris",
    hex: "#7D8288",
    family: "neutral",
    opacity: 0.88,
    tintingStrength: 0.82,
    coverage: "opaque",
    defaultOwned: true,
  },
  {
    id: "abyss_black",
    name: "Noir Abysse",
    shortName: "Noir",
    hex: "#191B1F",
    family: "neutral",
    opacity: 0.94,
    tintingStrength: 1.25,
    coverage: "opaque",
    defaultOwned: true,
  },
  {
    id: "solar_yellow",
    name: "Jaune Solaire",
    shortName: "Jaune",
    hex: "#F4C81E",
    family: "yellow",
    opacity: 0.38,
    tintingStrength: 0.58,
    coverage: "transparent",
    defaultOwned: true,
  },
  {
    id: "golden_ochre",
    name: "Ocre Doré",
    shortName: "Ocre",
    hex: "#C98B2B",
    family: "yellow",
    opacity: 0.76,
    tintingStrength: 0.76,
    coverage: "semi-opaque",
    defaultOwned: true,
  },
  {
    id: "heroic_flesh",
    name: "Chair Héroïque",
    shortName: "Chair",
    hex: "#E3B291",
    family: "yellow",
    opacity: 0.74,
    tintingStrength: 0.72,
    coverage: "semi-opaque",
    defaultOwned: true,
  },
  {
    id: "flame_orange",
    name: "Orange Flamme",
    shortName: "Orange",
    hex: "#E35A1E",
    family: "red",
    opacity: 0.48,
    tintingStrength: 0.68,
    coverage: "semi-transparent",
    defaultOwned: true,
  },
  {
    id: "vermilion_red",
    name: "Rouge Vermillon",
    shortName: "Rouge",
    hex: "#C8242C",
    family: "red",
    opacity: 0.66,
    tintingStrength: 0.86,
    coverage: "semi-opaque",
    defaultOwned: true,
  },
  {
    id: "crimson_blood",
    name: "Cramoisi Profond",
    shortName: "Cramoisi",
    hex: "#7A1626",
    family: "red",
    opacity: 0.62,
    tintingStrength: 0.96,
    coverage: "semi-transparent",
    defaultOwned: true,
  },
  {
    id: "imperial_magenta",
    name: "Magenta Impérial",
    shortName: "Magenta",
    hex: "#AA226B",
    family: "purple",
    opacity: 0.56,
    tintingStrength: 0.92,
    coverage: "semi-transparent",
    defaultOwned: true,
  },
  {
    id: "royal_violet",
    name: "Violet Royal",
    shortName: "Violet",
    hex: "#4C297B",
    family: "purple",
    opacity: 0.78,
    tintingStrength: 1.02,
    coverage: "semi-opaque",
    defaultOwned: true,
  },
  {
    id: "ultramarine_blue",
    name: "Bleu Outremer",
    shortName: "Outremer",
    hex: "#1E3F98",
    family: "blue",
    opacity: 0.84,
    tintingStrength: 1.06,
    coverage: "opaque",
    defaultOwned: true,
  },
  {
    id: "sky_blue",
    name: "Bleu Ciel",
    shortName: "Ciel",
    hex: "#3B8ACA",
    family: "blue",
    opacity: 0.76,
    tintingStrength: 0.82,
    coverage: "semi-opaque",
    defaultOwned: true,
  },
  {
    id: "abyssal_turquoise",
    name: "Turquoise Abyssal",
    shortName: "Turquoise",
    hex: "#147E84",
    family: "blue",
    opacity: 0.72,
    tintingStrength: 0.95,
    coverage: "semi-opaque",
    defaultOwned: true,
  },
  {
    id: "emerald_green",
    name: "Vert Émeraude",
    shortName: "Émeraude",
    hex: "#1B6F42",
    family: "green",
    opacity: 0.78,
    tintingStrength: 0.94,
    coverage: "semi-opaque",
    defaultOwned: true,
  },
  {
    id: "goblin_green",
    name: "Vert Gobelin",
    shortName: "Gobelin",
    hex: "#5C9C31",
    family: "green",
    opacity: 0.68,
    tintingStrength: 0.76,
    coverage: "semi-opaque",
    defaultOwned: true,
  },
  {
    id: "olive_drab",
    name: "Vert Olive",
    shortName: "Olive",
    hex: "#566434",
    family: "green",
    opacity: 0.88,
    tintingStrength: 0.85,
    coverage: "opaque",
    defaultOwned: true,
  },
  {
    id: "burnt_sienna",
    name: "Terre de Sienne",
    shortName: "Sienne",
    hex: "#8F4422",
    family: "earth",
    opacity: 0.86,
    tintingStrength: 0.9,
    coverage: "opaque",
    defaultOwned: true,
  },
  {
    id: "raw_umber",
    name: "Terre d'Ombre",
    shortName: "Ombre",
    hex: "#463022",
    family: "earth",
    opacity: 0.92,
    tintingStrength: 1.08,
    coverage: "opaque",
    defaultOwned: true,
  },
];

export const MINIATURE_COLOR_PRESETS: readonly MiniatureColorPreset[] = [
  { id: "cobalt_armor", name: "Armure Cobalt", hex: "#2855A8", usage: "Armure héroïque" },
  { id: "crimson_cape", name: "Cape Cramoisie", hex: "#A82430", usage: "Drapé / Tabard" },
  { id: "emerald_scales", name: "Écailles Émeraude", hex: "#23784C", usage: "Peau / Dragon" },
  { id: "warm_leather", name: "Cuir Patiné", hex: "#8B4E2A", usage: "Sangles / Bottes" },
  { id: "royal_amethyst", name: "Robe Améthyste", hex: "#643A92", usage: "Mage / Prestige" },
  { id: "parchment_bone", name: "Os & Parchemin", hex: "#D6C49A", usage: "Sceaux / Crânes" },
  { id: "hero_skin", name: "Peau Naturelle", hex: "#D89E7C", usage: "Visage / Mains" },
  { id: "dark_teal", name: "Armure Pétrole", hex: "#1B6B74", usage: "Sci-fi / Profondeurs" },
];

export const HUE_SHIFT_AMBIANCES: readonly HueShiftAmbiance[] = [
  {
    id: "warm_zenithal",
    name: "Lumière zénithale chaude",
    shortName: "Zénithale chaude",
    description:
      "Soleil ou éclairage chaud de dessus : les lumières tirent vers l'ivoire/jaune pâle, les ombres vers le violet/bleu froid.",
    highlightTargetHue: 46,
    shadowTargetHue: 256,
    defaultIntensity: 0.65,
    highlightTintHex: "#F2E2B6",
    highlightTintName: "Ivoire / Jaune pâle",
    shadowTintHex: "#35245E",
    shadowTintName: "Violet / Bleu nuit",
    ambientBounceHex: "#4E3C5C",
  },
  {
    id: "moonlight",
    name: "Scène nocturne · Clair de lune",
    shortName: "Nocturne",
    description:
      "Lumières froides bleutées/cyan glacé et ombres profondes tirant vers l'indigo et le prune.",
    highlightTargetHue: 200,
    shadowTargetHue: 274,
    defaultIntensity: 0.72,
    highlightTintHex: "#C5E8F7",
    highlightTintName: "Bleu glacé / Cyan pâle",
    shadowTintHex: "#241942",
    shadowTintName: "Indigo / Prune profond",
    ambientBounceHex: "#2A3E59",
  },
  {
    id: "forest_magic",
    name: "Sous-bois & Magie verte",
    shortName: "Sous-bois",
    description:
      "Éclaircissements vert-jaune lumineux et ombres froides bleu-vert / terre sombre.",
    highlightTargetHue: 86,
    shadowTargetHue: 208,
    defaultIntensity: 0.62,
    highlightTintHex: "#D8EB9A",
    highlightTintName: "Jaune-vert acide",
    shadowTintHex: "#1E3A47",
    shadowTintName: "Bleu-vert profond",
    ambientBounceHex: "#2B4A38",
  },
  {
    id: "forge_osl",
    name: "Feu · Forge & Torche (OSL)",
    shortName: "Feu / OSL",
    description:
      "Lumières incandescentes orange-jaune vif contrastées par des ombres froides pourpre-ardoise.",
    highlightTargetHue: 34,
    shadowTargetHue: 262,
    defaultIntensity: 0.78,
    highlightTintHex: "#F9B85B",
    highlightTintName: "Jaune-orangé incandescent",
    shadowTintHex: "#312346",
    shadowTintName: "Pourpre ardoise froid",
    ambientBounceHex: "#693221",
  },
  {
    id: "neutral_studio",
    name: "Studio neutre (référence)",
    shortName: "Neutre",
    description:
      "Éclaircissements et ombres sans décalage de teinte — utile pour comparer l'impact du Hue Shifting.",
    highlightTargetHue: null,
    shadowTargetHue: null,
    defaultIntensity: 0,
    highlightTintHex: "#F6F4EC",
    highlightTintName: "Blanc pur",
    shadowTintHex: "#191B1F",
    shadowTintName: "Noir pur",
    ambientBounceHex: "#4A4D52",
  },
];

export const PRIMER_COATS: readonly {
  id: "black" | "gray" | "white";
  label: string;
  hex: string;
}[] = [
  { id: "black", label: "Sous-couche Noire", hex: "#1B1D21" },
  { id: "gray", label: "Sous-couche Grise", hex: "#858990" },
  { id: "white", label: "Sous-couche Blanche", hex: "#F4F2EA" },
];

export type PaintZoneRole =
  | "primary"
  | "secondary"
  | "leather"
  | "metal"
  | "accent"
  | "base_plinth";

export interface MiniaturePaintTheme {
  id: string;
  name: string;
  category: "chevaliers" | "soldats" | "monstres" | "universel";
  description: string;
  ambianceId: HueShiftAmbianceId;
  roleColors: Record<PaintZoneRole, string>;
}

export const MINIATURE_PAINT_THEMES: readonly MiniaturePaintTheme[] = [
  {
    id: "royal_knight",
    name: "Chevalier Royal",
    category: "chevaliers",
    description: "Armure bleu outremer, cape cramoisie, or héroïque et cuir chaud.",
    ambianceId: "warm_zenithal",
    roleColors: {
      primary: "#244D9C",
      secondary: "#9E222E",
      leather: "#6E3B20",
      metal: "#C89432",
      accent: "#E8DEC4",
      base_plinth: "#3C3A38",
    },
  },
  {
    id: "crimson_guard",
    name: "Garde Impériale",
    category: "soldats",
    description: "Cuirasse carmin, tissus sombres, acier froid et ornements ivoire.",
    ambianceId: "warm_zenithal",
    roleColors: {
      primary: "#A6202A",
      secondary: "#2F3542",
      leather: "#5B3826",
      metal: "#8A97A8",
      accent: "#E8C35A",
      base_plinth: "#3C3A38",
    },
  },
  {
    id: "forest_ranger",
    name: "Rôdeur Forestier",
    category: "soldats",
    description: "Capuche vert forêt, tunique olive, cuirs patinés et acier mat.",
    ambianceId: "forest_magic",
    roleColors: {
      primary: "#2C5E3B",
      secondary: "#5B6A3A",
      leather: "#7D4424",
      metal: "#7D858E",
      accent: "#D9A84E",
      base_plinth: "#3B3934",
    },
  },
  {
    id: "abyssal_demon",
    name: "Démon Cramoisi",
    category: "monstres",
    description: "Peau rouge feu, pagne pourpre, métal sombre et cornes d'os.",
    ambianceId: "forge_osl",
    roleColors: {
      primary: "#B52624",
      secondary: "#42244D",
      leather: "#4A2E20",
      metal: "#565D68",
      accent: "#E6D5A9",
      base_plinth: "#322C2A",
    },
  },
  {
    id: "cave_goblin",
    name: "Gobelin des Cavernes",
    category: "monstres",
    description: "Peau vert gobelin, tissus terre, bois usé et crocs ivoire.",
    ambianceId: "forest_magic",
    roleColors: {
      primary: "#5A8F32",
      secondary: "#7A4C2C",
      leather: "#5A3B22",
      metal: "#767E85",
      accent: "#EDE2C2",
      base_plinth: "#3B3835",
    },
  },
  {
    id: "ivory_paladin",
    name: "Paladin d'Ivoire",
    category: "chevaliers",
    description: "Armure os/ivoire, tabard turquoise profond et bronze doré.",
    ambianceId: "warm_zenithal",
    roleColors: {
      primary: "#DFD4B8",
      secondary: "#186E74",
      leather: "#6E3E24",
      metal: "#B97B3A",
      accent: "#C8242C",
      base_plinth: "#3C3A38",
    },
  },
  {
    id: "night_specter",
    name: "Spectre Nocturne",
    category: "monstres",
    description: "Teintes indigo/turquoise glacé sous clair de lune froid.",
    ambianceId: "moonlight",
    roleColors: {
      primary: "#2C4B78",
      secondary: "#4C2E75",
      leather: "#2E3548",
      metal: "#6B86A6",
      accent: "#72E2E8",
      base_plinth: "#282C38",
    },
  },
  {
    id: "grimdark_steel",
    name: "Grimdark Acier",
    category: "universel",
    description: "Métaux sombres, cuirs terre d'ombre et point focal ambre.",
    ambianceId: "moonlight",
    roleColors: {
      primary: "#4A525E",
      secondary: "#3A322E",
      leather: "#573724",
      metal: "#7E8996",
      accent: "#D97B29",
      base_plinth: "#2E2C2A",
    },
  },
];
