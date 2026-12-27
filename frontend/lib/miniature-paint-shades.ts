/**
 * Moteur pur « Teintes & Mélanges d'une couleur » pour l'Atelier Peinture Figurines.
 * Pour n'importe quelle couleur choisie (12 familles chromatiques ou HEX libre),
 * calcule les déclinaisons (Très foncé, Foncé, Base, Clair, Très clair, Plus chaud,
 * Plus froid, Désaturé / Vieilli) avec recettes pigmentaires en ratios simples,
 * rendu physique soustractif Kubelka-Munk et repli sur les peintures possédées.
 * 100 % local et hors-ligne.
 */

import {
  MINIATURE_PAINTS,
  type MiniaturePaint,
} from "./miniature-paint-catalog";
import {
  hexToHsl,
  normalizeHex,
  relativeLuminance,
} from "./miniature-paint-color";
import {
  mixKubelkaMunk,
  solvePaintMix,
  type MixRecipe,
} from "./miniature-paint-mixer";

export type ShadeColorFamilyId =
  | "violet"
  | "red"
  | "blue"
  | "green"
  | "yellow"
  | "orange"
  | "turquoise"
  | "pink_magenta"
  | "brown"
  | "skin"
  | "white_ivory"
  | "gray_black";

export type ShadeVariantId =
  | "very_dark"
  | "dark"
  | "base"
  | "light"
  | "very_light"
  | "warmer"
  | "cooler"
  | "muted";

export type ShadeVariantGroup = "value" | "character";

export interface ShadeAdditivePart {
  paintId: string;
  name: string;
  shortName: string;
  hex: string;
  parts: number;
}

export interface ShadeVariantRecipe {
  id: ShadeVariantId;
  group: ShadeVariantGroup;
  label: string;
  usage: string;
  baseParts: number;
  additives: ShadeAdditivePart[];
  ratioLabel: string;
  predictedHex: string;
  recipeText: string;
  alternativeTip: string;
  warningNote?: string;
  missingOwnedPaintIds: string[];
  ownedFallbackRecipe: MixRecipe | null;
}

export interface ShadeFamilyPreset {
  id: ShadeColorFamilyId;
  label: string;
  sampleHex: string;
  darkenRule: string;
  lightenRule: string;
  pitfallWarning: string;
}

export interface ColorShadeGuide {
  baseHex: string;
  familyId: ShadeColorFamilyId;
  familyLabel: string;
  isAutoDetected: boolean;
  darkenRule: string;
  lightenRule: string;
  pitfallWarning: string;
  variants: ShadeVariantRecipe[];
}

interface AdditiveSpec {
  paintId: string;
  parts: number;
}

interface VariantSpec {
  id: ShadeVariantId;
  group: ShadeVariantGroup;
  label: string;
  usage: string;
  baseParts: number;
  additives: readonly AdditiveSpec[];
  alternativeTip: string;
  warningNote?: string;
}

interface FamilyDefinition extends ShadeFamilyPreset {
  variants: readonly VariantSpec[];
}

const PAINT_BY_ID = new Map<string, MiniaturePaint>(
  MINIATURE_PAINTS.map((p) => [p.id, p]),
);

function getPaintOrFallback(paintId: string): MiniaturePaint {
  return PAINT_BY_ID.get(paintId) ?? MINIATURE_PAINTS[0];
}

const FAMILY_DEFINITIONS: readonly FamilyDefinition[] = [
  {
    id: "violet",
    label: "Violet",
    sampleHex: "#5B2C8A",
    darkenRule: "Ajoutez du Bleu Outremer pour un violet profond, puis une pointe de Noir Abysse dans les creux.",
    lightenRule: "Ajoutez de l'Ivoire Os ou de la Chair Héroïque pour un violet clair lumineux (ou du Bleu Ciel pour un lilas froid).",
    pitfallWarning: "Évitez trop de Noir pur seul qui éteint la richesse du violet, et trop de Blanc pur qui le rend vite crayeux.",
    variants: [
      {
        id: "very_dark",
        group: "value",
        label: "Violet très foncé",
        usage: "Creux & ombres profondes",
        baseParts: 1,
        additives: [
          { paintId: "ultramarine_blue", parts: 1 },
          { paintId: "abyss_black", parts: 2 },
        ],
        alternativeTip: "Remplacez le Noir par de la Terre d'Ombre pour un violet sombre plus naturel/gritty.",
      },
      {
        id: "dark",
        group: "value",
        label: "Violet foncé",
        usage: "Ombres principales",
        baseParts: 3,
        additives: [
          { paintId: "ultramarine_blue", parts: 1 },
          { paintId: "abyss_black", parts: 1 },
        ],
        alternativeTip: "Ajoutez plutôt du Cramoisi Profond + pointe de Noir (3:1:1) pour une ombre prune plus chaude.",
      },
      {
        id: "base",
        group: "value",
        label: "Teinte de base",
        usage: "Couleur choisie (2 couches fines)",
        baseParts: 1,
        additives: [],
        alternativeTip: "Posez 2 couches fines bien diluées pour une couvrance homogène.",
      },
      {
        id: "light",
        group: "value",
        label: "Violet clair",
        usage: "Éclaircissements des volumes",
        baseParts: 2,
        additives: [{ paintId: "bone_ivory", parts: 1 }],
        alternativeTip: "Essayez avec de la Chair Héroïque (2:1) pour un lavande chaleureux, ou du Bleu Ciel pour un lilas froid.",
      },
      {
        id: "very_light",
        group: "value",
        label: "Violet très clair",
        usage: "Arêtes & points lumineux",
        baseParts: 1,
        additives: [
          { paintId: "bone_ivory", parts: 2 },
          { paintId: "titanium_white", parts: 1 },
        ],
        alternativeTip: "À poser uniquement sur les arêtes fines et sommets pour garder la lecture violette.",
      },
      {
        id: "warmer",
        group: "character",
        label: "Plus chaud · Pourpre",
        usage: "Tissus nobles, magie chaude",
        baseParts: 2,
        additives: [{ paintId: "imperial_magenta", parts: 1 }],
        alternativeTip: "Sans Magenta, une pointe de Rouge Vermillon (3:1) réchauffe aussi le violet.",
      },
      {
        id: "cooler",
        group: "character",
        label: "Plus froid · Indigo",
        usage: "Scènes nocturnes, armures sombres",
        baseParts: 1,
        additives: [{ paintId: "ultramarine_blue", parts: 1 }],
        alternativeTip: "Une pointe de Turquoise Abyssal (3:1) donne un violet cosmique très froid.",
      },
      {
        id: "muted",
        group: "character",
        label: "Vieilli / Poussiéreux",
        usage: "Capes usées, rendu réaliste",
        baseParts: 4,
        additives: [{ paintId: "golden_ochre", parts: 1 }],
        alternativeTip: "L'Ocre (complémentaire jaune) casse la saturation proprement ; sinon utilisez du Gris Pierre (3:1).",
      },
    ],
  },
  {
    id: "red",
    label: "Rouge",
    sampleHex: "#C8242C",
    darkenRule: "Ombrez le rouge avec du Violet Royal ou du Bleu Outremer (ou de la Terre d'Ombre), jamais du noir pur seul.",
    lightenRule: "Éclaircissez d'abord avec de l'Orange Flamme ou de la Chair Héroïque pour garder un vrai rouge lumineux.",
    pitfallWarning: "Piège classique : mélanger du Blanc pur directement dans du Rouge donne du rose bonbon crayeux !",
    variants: [
      {
        id: "very_dark",
        group: "value",
        label: "Rouge très foncé",
        usage: "Creux profonds & plis",
        baseParts: 1,
        additives: [
          { paintId: "royal_violet", parts: 1 },
          { paintId: "abyss_black", parts: 1 },
        ],
        alternativeTip: "Avec de la Terre d'Ombre (1:1) vous obtenez un bordeaux brun très réaliste.",
      },
      {
        id: "dark",
        group: "value",
        label: "Rouge foncé",
        usage: "Ombres & carmin",
        baseParts: 2,
        additives: [{ paintId: "royal_violet", parts: 1 }],
        alternativeTip: "Une pointe de Vert Émeraude (4:1) fonce le rouge en un cramoisi naturel ultra profond.",
      },
      {
        id: "base",
        group: "value",
        label: "Teinte de base",
        usage: "Couleur choisie (2–3 couches fines)",
        baseParts: 1,
        additives: [],
        alternativeTip: "Sur sous-couche noire, posez d'abord une base marron/ocre avant le rouge.",
      },
      {
        id: "light",
        group: "value",
        label: "Rouge clair",
        usage: "Éclaircissements vifs",
        baseParts: 2,
        additives: [
          { paintId: "flame_orange", parts: 1 },
          { paintId: "heroic_flesh", parts: 1 },
        ],
        alternativeTip: "Avec de l'Orange Flamme (2:1) pour un rouge feu éclatant, ou de la Chair Héroïque (2:1) pour un rouge doux.",
        warningNote: "Évitez le Blanc pur seul qui transforme votre rouge en rose.",
      },
      {
        id: "very_light",
        group: "value",
        label: "Rouge très clair",
        usage: "Arêtes & reflets finaux",
        baseParts: 1,
        additives: [
          { paintId: "flame_orange", parts: 1 },
          { paintId: "bone_ivory", parts: 2 },
        ],
        alternativeTip: "Réservez cette teinte saumon/ivoire chaud aux arêtes ultra fines.",
      },
      {
        id: "warmer",
        group: "character",
        label: "Plus chaud · Écarlate",
        usage: "Armures héroïques, flammes",
        baseParts: 2,
        additives: [{ paintId: "flame_orange", parts: 1 }],
        alternativeTip: "Une pointe de Jaune Solaire (4:1) pousse encore plus vers le rouge-orangé.",
      },
      {
        id: "cooler",
        group: "character",
        label: "Plus froid · Framboise",
        usage: "Capes royales, vampires",
        baseParts: 2,
        additives: [{ paintId: "imperial_magenta", parts: 1 }],
        alternativeTip: "Sans Magenta, une pointe de Bleu Outremer (5:1) refroidit le rouge vers le rubis.",
      },
      {
        id: "muted",
        group: "character",
        label: "Vieilli / Terracotta",
        usage: "Tissus usés, rouille, briques",
        baseParts: 3,
        additives: [{ paintId: "olive_drab", parts: 1 }],
        alternativeTip: "Le Vert Olive (complémentaire) désature le rouge sans le ternir en gris plat.",
      },
    ],
  },
  {
    id: "blue",
    label: "Bleu",
    sampleHex: "#1E3F98",
    darkenRule: "Ajoutez du Noir Abysse ou du Violet Royal (ou de la Terre d'Ombre pour un bleu marine réaliste).",
    lightenRule: "Ajoutez du Bleu Ciel ou du Turquoise pour garder de la vibrance, puis de l'Ivoire/Blanc pour les arêtes.",
    pitfallWarning: "Éclaircir un bleu uniquement au Blanc pur le rend vite pastel/délavé : passez d'abord par du Bleu Ciel ou du Turquoise.",
    variants: [
      {
        id: "very_dark",
        group: "value",
        label: "Bleu très foncé",
        usage: "Creux & bleu nuit",
        baseParts: 1,
        additives: [{ paintId: "abyss_black", parts: 2 }],
        alternativeTip: "Ajoutez une pointe de Violet Royal (2:1:2) pour des ombres nocturnes plus riches.",
      },
      {
        id: "dark",
        group: "value",
        label: "Bleu foncé",
        usage: "Ombres d'armure & plis",
        baseParts: 3,
        additives: [
          { paintId: "royal_violet", parts: 1 },
          { paintId: "abyss_black", parts: 1 },
        ],
        alternativeTip: "Avec de la Terre d'Ombre (3:1) vous obtenez un bleu-gris militaire très réaliste.",
      },
      {
        id: "base",
        group: "value",
        label: "Teinte de base",
        usage: "Couleur choisie (2 couches fines)",
        baseParts: 1,
        additives: [],
        alternativeTip: "Le Bleu Outremer couvre bien : 2 couches fines suffisent généralement.",
      },
      {
        id: "light",
        group: "value",
        label: "Bleu clair",
        usage: "Éclaircissements des volumes",
        baseParts: 1,
        additives: [{ paintId: "sky_blue", parts: 2 }],
        alternativeTip: "Si vous n'avez pas de Bleu Ciel, mélangez 2× Bleu + 1× Ivoire Os (ou Blanc + micro-pointe de Jaune).",
      },
      {
        id: "very_light",
        group: "value",
        label: "Bleu très clair",
        usage: "Arêtes & reflets glacés",
        baseParts: 1,
        additives: [
          { paintId: "sky_blue", parts: 1 },
          { paintId: "titanium_white", parts: 2 },
        ],
        alternativeTip: "Utilisez de l'Ivoire Os à la place du Blanc pour une lumière soleil chaude.",
      },
      {
        id: "warmer",
        group: "character",
        label: "Plus chaud · Outremer violacé",
        usage: "Mages, héraldique royale",
        baseParts: 2,
        additives: [{ paintId: "royal_violet", parts: 1 }],
        alternativeTip: "Une pointe de Magenta (4:1) tire le bleu vers un cobalt profond.",
      },
      {
        id: "cooler",
        group: "character",
        label: "Plus froid · Pétrole / Cyan",
        usage: "Sci-fi, océan, glace",
        baseParts: 2,
        additives: [{ paintId: "abyssal_turquoise", parts: 1 }],
        alternativeTip: "Sans Turquoise, une petite pointe de Vert Émeraude (4:1) crée le même effet.",
      },
      {
        id: "muted",
        group: "character",
        label: "Bleu-gris / Délavé",
        usage: "Uniformes, jeans, acier bleuté",
        baseParts: 3,
        additives: [{ paintId: "burnt_sienna", parts: 1 }],
        alternativeTip: "La Terre de Sienne (complémentaire orange) grisaille le bleu de façon très naturelle.",
      },
    ],
  },
  {
    id: "green",
    label: "Vert",
    sampleHex: "#1B6F42",
    darkenRule: "Ombrez le vert avec du Bleu Outremer, du Violet Royal ou de la Terre d'Ombre plutôt qu'avec du noir seul.",
    lightenRule: "Éclaircissez avec du Jaune Solaire (ou Vert Gobelin) pour un vert vivant, puis une pointe d'Ivoire sur les arêtes.",
    pitfallWarning: "Piège classique : éclaircir un vert directement avec du Blanc pur le transforme en vert menthe/dentifrice pastel !",
    variants: [
      {
        id: "very_dark",
        group: "value",
        label: "Vert très foncé",
        usage: "Creux & forêt profonde",
        baseParts: 1,
        additives: [
          { paintId: "ultramarine_blue", parts: 1 },
          { paintId: "abyss_black", parts: 1 },
        ],
        alternativeTip: "Avec du Violet Royal (1:1) les ombres restent très riches et contrastées.",
      },
      {
        id: "dark",
        group: "value",
        label: "Vert foncé",
        usage: "Ombres & feuillage",
        baseParts: 2,
        additives: [{ paintId: "ultramarine_blue", parts: 1 }],
        alternativeTip: "Pour un vert militaire/organique, ombrez plutôt avec de la Terre d'Ombre (2:1).",
      },
      {
        id: "base",
        group: "value",
        label: "Teinte de base",
        usage: "Couleur choisie (2 couches fines)",
        baseParts: 1,
        additives: [],
        alternativeTip: "Les verts émeraude couvrent bien ; les verts clairs gagnent à être posés sur base grise ou olive.",
      },
      {
        id: "light",
        group: "value",
        label: "Vert clair",
        usage: "Éclaircissements lumineux",
        baseParts: 2,
        additives: [{ paintId: "solar_yellow", parts: 1 }],
        alternativeTip: "Le Jaune Solaire garde toute la saturation du vert ; ajoutez de l'Ivoire si vous voulez un vert plus doux.",
        warningNote: "Évitez le Blanc pur seul qui donne un vert menthe délavé.",
      },
      {
        id: "very_light",
        group: "value",
        label: "Vert très clair",
        usage: "Arêtes & pointes lumineuses",
        baseParts: 1,
        additives: [
          { paintId: "solar_yellow", parts: 1 },
          { paintId: "bone_ivory", parts: 2 },
        ],
        alternativeTip: "Parfait pour les arêtes d'écailles, de capes elfiques ou d'armures vertes.",
      },
      {
        id: "warmer",
        group: "character",
        label: "Plus chaud · Vert pomme / Olive",
        usage: "Peaux d'orcs, mousses, prairies",
        baseParts: 2,
        additives: [{ paintId: "golden_ochre", parts: 1 }],
        alternativeTip: "L'Ocre Doré donne un vert naturel organique ; le Jaune Solaire un vert acide vif.",
      },
      {
        id: "cooler",
        group: "character",
        label: "Plus froid · Émeraude / Jade",
        usage: "Armures fantastiques, magie",
        baseParts: 2,
        additives: [{ paintId: "abyssal_turquoise", parts: 1 }],
        alternativeTip: "Sans Turquoise, ajoutez du Bleu Ciel (2:1) pour un jade froid.",
      },
      {
        id: "muted",
        group: "character",
        label: "Kaki / Camouflage",
        usage: "Uniformes, toiles, nature réaliste",
        baseParts: 3,
        additives: [{ paintId: "burnt_sienna", parts: 1 }],
        alternativeTip: "Une pointe de Rouge/Terre de Sienne (complémentaire) casse l'aspect fluo en vrai kaki.",
      },
    ],
  },
  {
    id: "yellow",
    label: "Jaune",
    sampleHex: "#F4C81E",
    darkenRule: "Ombrez le jaune avec de l'Ocre Doré, de l'Orange Flamme ou de la Terre de Sienne (et une micro-pointe de Violet/Marron dans les creux).",
    lightenRule: "Éclaircissez avec de l'Ivoire Os puis du Blanc Titane sur les arêtes fines.",
    pitfallWarning: "Piège n°1 de la peinture : mélanger du Noir pur dans du Jaune donne un vert kaki sale ! Passez toujours par Ocre/Marron/Orange.",
    variants: [
      {
        id: "very_dark",
        group: "value",
        label: "Jaune très foncé (Ombre)",
        usage: "Creux profonds d'armure jaune",
        baseParts: 1,
        additives: [{ paintId: "burnt_sienna", parts: 2 }],
        alternativeTip: "Ajoutez une micro-pointe de Cramoisi ou Violet dans la Terre de Sienne pour un contraste chaud sublime.",
        warningNote: "Ne mettez jamais de Noir pur dans du Jaune (effet vert kaki garanti).",
      },
      {
        id: "dark",
        group: "value",
        label: "Jaune foncé · Ocre chaud",
        usage: "Ombres principales",
        baseParts: 1,
        additives: [{ paintId: "golden_ochre", parts: 1 }],
        alternativeTip: "Sans Ocre, mélangez 3× Jaune + 1× Orange Flamme ou 4× Jaune + 1× Terre de Sienne.",
      },
      {
        id: "base",
        group: "value",
        label: "Teinte de base",
        usage: "Couleur choisie (sur sous-couche claire/rose)",
        baseParts: 1,
        additives: [],
        alternativeTip: "Astuce pro : posez le jaune sur une base Ivoire, Ocre ou même Rose pâle pour couvrir en 2 couches.",
      },
      {
        id: "light",
        group: "value",
        label: "Jaune clair",
        usage: "Éclaircissements des volumes",
        baseParts: 1,
        additives: [{ paintId: "bone_ivory", parts: 1 }],
        alternativeTip: "L'Ivoire Os éclaircit le jaune tout en gardant de la chaleur et améliore la couvrance.",
      },
      {
        id: "very_light",
        group: "value",
        label: "Jaune très clair",
        usage: "Arêtes & reflets max",
        baseParts: 1,
        additives: [{ paintId: "titanium_white", parts: 3 }],
        alternativeTip: "Un blanc à peine teinté de jaune suffit pour les arêtes finales.",
      },
      {
        id: "warmer",
        group: "character",
        label: "Plus chaud · Doré / Ambre",
        usage: "Héraldique, NMM or, soleils",
        baseParts: 3,
        additives: [{ paintId: "flame_orange", parts: 1 }],
        alternativeTip: "L'Orange Flamme donne un jaune soleil riche très lisible sur la table.",
      },
      {
        id: "cooler",
        group: "character",
        label: "Plus froid · Jaune citron",
        usage: "Énergie, poison, néon",
        baseParts: 5,
        additives: [{ paintId: "goblin_green", parts: 1 }],
        alternativeTip: "Une micro-pointe de Vert ou de Bleu Ciel (6:1) refroidit le jaune vers le citron.",
      },
      {
        id: "muted",
        group: "character",
        label: "Moutarde / Sable",
        usage: "Uniformes désert, parchemins",
        baseParts: 3,
        additives: [{ paintId: "raw_umber", parts: 1 }],
        alternativeTip: "Ou une micro-pointe de Violet Royal (6:1, complémentaire) pour désaturer proprement.",
      },
    ],
  },
  {
    id: "orange",
    label: "Orange",
    sampleHex: "#E35A1E",
    darkenRule: "Ombrez l'orange avec du Rouge Vermillon, du Cramoisi Profond ou de la Terre de Sienne.",
    lightenRule: "Éclaircissez avec du Jaune Solaire pour garder le feu, puis de l'Ivoire Os sur les arêtes.",
    pitfallWarning: "Évitez le Noir pur (donne un marron boueux) et le Blanc pur seul (donne un pêche pastel fade).",
    variants: [
      {
        id: "very_dark",
        group: "value",
        label: "Orange très foncé",
        usage: "Creux & ombres profondes",
        baseParts: 1,
        additives: [
          { paintId: "crimson_blood", parts: 1 },
          { paintId: "raw_umber", parts: 1 },
        ],
        alternativeTip: "La Terre d'Ombre + Cramoisi crée une ombre rouille profonde sans boue grise.",
      },
      {
        id: "dark",
        group: "value",
        label: "Orange foncé",
        usage: "Ombres principales",
        baseParts: 2,
        additives: [{ paintId: "vermilion_red", parts: 1 }],
        alternativeTip: "Avec de la Terre de Sienne (2:1) l'ombre est plus naturelle et terreuse.",
      },
      {
        id: "base",
        group: "value",
        label: "Teinte de base",
        usage: "Couleur choisie (2–3 couches fines)",
        baseParts: 1,
        additives: [],
        alternativeTip: "L'orange est semi-transparent : appliquez-le idéalement sur une base Ocre ou Chair.",
      },
      {
        id: "light",
        group: "value",
        label: "Orange clair",
        usage: "Éclaircissements vifs",
        baseParts: 1,
        additives: [{ paintId: "solar_yellow", parts: 1 }],
        alternativeTip: "Le Jaune Solaire fait littéralement briller l'orange.",
      },
      {
        id: "very_light",
        group: "value",
        label: "Orange très clair",
        usage: "Arêtes & incandescence",
        baseParts: 1,
        additives: [
          { paintId: "solar_yellow", parts: 2 },
          { paintId: "bone_ivory", parts: 2 },
        ],
        alternativeTip: "Idéal pour les arêtes vives ou le cœur d'une flamme.",
      },
      {
        id: "warmer",
        group: "character",
        label: "Plus chaud · Feu intense",
        usage: "Lave, flammes, magie",
        baseParts: 2,
        additives: [{ paintId: "vermilion_red", parts: 1 }],
        alternativeTip: "Tirez vers le vermillon pour un orange brûlant très saturé.",
      },
      {
        id: "cooler",
        group: "character",
        label: "Plus doux · Abricot / Pêche",
        usage: "Tissus clairs, visages",
        baseParts: 2,
        additives: [{ paintId: "heroic_flesh", parts: 1 }],
        alternativeTip: "La Chair Héroïque adoucit l'orange sans le rendre crayeux.",
      },
      {
        id: "muted",
        group: "character",
        label: "Rouille / Cuir fauve",
        usage: "Armes oxydées, cuirs clairs",
        baseParts: 2,
        additives: [{ paintId: "burnt_sienna", parts: 1 }],
        alternativeTip: "Ajoutez une micro-pointe de Bleu Outremer (6:1) pour vieillir encore plus.",
      },
    ],
  },
  {
    id: "turquoise",
    label: "Turquoise",
    sampleHex: "#147E84",
    darkenRule: "Ombrez avec du Bleu Outremer puis une pointe de Noir Abysse ou de Violet Royal.",
    lightenRule: "Éclaircissez avec du Bleu Ciel ou de l'Ivoire Os / Blanc Titane selon l'ambiance chaude ou glacée.",
    pitfallWarning: "Le Noir pur seul éteint vite l'éclat aquatique du turquoise : passez d'abord par du Bleu Outremer.",
    variants: [
      {
        id: "very_dark",
        group: "value",
        label: "Turquoise très foncé",
        usage: "Creux & abysses",
        baseParts: 1,
        additives: [
          { paintId: "ultramarine_blue", parts: 1 },
          { paintId: "abyss_black", parts: 1 },
        ],
        alternativeTip: "Garde un bleu-vert profond très lisible dans les creux.",
      },
      {
        id: "dark",
        group: "value",
        label: "Turquoise foncé",
        usage: "Ombres principales",
        baseParts: 2,
        additives: [{ paintId: "ultramarine_blue", parts: 1 }],
        alternativeTip: "Avec du Vert Émeraude (2:1) l'ombre reste plus verte (jade profond).",
      },
      {
        id: "base",
        group: "value",
        label: "Teinte de base",
        usage: "Couleur choisie (2 couches fines)",
        baseParts: 1,
        additives: [],
        alternativeTip: "Très polyvalent pour armures sci-fi, capes, eau ou oxydation vert-de-gris.",
      },
      {
        id: "light",
        group: "value",
        label: "Turquoise clair",
        usage: "Éclaircissements des volumes",
        baseParts: 2,
        additives: [{ paintId: "bone_ivory", parts: 1 }],
        alternativeTip: "Avec du Bleu Ciel (1:1) le rendu est plus électrique ; avec de l'Ivoire il est plus doux/patiné.",
      },
      {
        id: "very_light",
        group: "value",
        label: "Turquoise très clair",
        usage: "Arêtes & énergie / glace",
        baseParts: 1,
        additives: [{ paintId: "titanium_white", parts: 2 }],
        alternativeTip: "Parfait pour les arêtes d'armures pétrole ou les runes lumineuses.",
      },
      {
        id: "warmer",
        group: "character",
        label: "Plus chaud · Vert d'eau",
        usage: "Oxydation bronze, lagons",
        baseParts: 2,
        additives: [{ paintId: "goblin_green", parts: 1 }],
        alternativeTip: "Une pointe de Jaune Solaire (4:1) pousse aussi vers un vert d'eau lumineux.",
      },
      {
        id: "cooler",
        group: "character",
        label: "Plus froid · Bleu glacier",
        usage: "Glace, armures froides",
        baseParts: 2,
        additives: [{ paintId: "sky_blue", parts: 1 }],
        alternativeTip: "Le Bleu Ciel tire le turquoise vers un cyan pur très froid.",
      },
      {
        id: "muted",
        group: "character",
        label: "Gris-vert / Ardoise",
        usage: "Toits, pierres humides, uniformes",
        baseParts: 3,
        additives: [{ paintId: "neutral_gray", parts: 2 }],
        alternativeTip: "Une pointe de Terre de Sienne (5:1) crée un vert-de-gris patiné très naturel.",
      },
    ],
  },
  {
    id: "pink_magenta",
    label: "Rose / Magenta",
    sampleHex: "#AA226B",
    darkenRule: "Ombrez avec du Violet Royal ou du Cramoisi Profond pour garder une profondeur somptueuse.",
    lightenRule: "Éclaircissez avec de la Chair Héroïque ou de l'Ivoire Os pour un rose lumineux sans effet craie.",
    pitfallWarning: "Le Noir pur salit immédiatement le magenta en gris terne : ombrez toujours au Violet Royal !",
    variants: [
      {
        id: "very_dark",
        group: "value",
        label: "Magenta très foncé",
        usage: "Creux & ombres profondes",
        baseParts: 1,
        additives: [
          { paintId: "royal_violet", parts: 1 },
          { paintId: "abyss_black", parts: 1 },
        ],
        alternativeTip: "Le Violet Royal sert de pont pour descendre vers le noir sans salir la teinte.",
      },
      {
        id: "dark",
        group: "value",
        label: "Magenta foncé · Prune",
        usage: "Ombres principales",
        baseParts: 2,
        additives: [{ paintId: "royal_violet", parts: 1 }],
        alternativeTip: "Avec du Cramoisi Profond (2:1) l'ombre reste plus chaude et bordeaux.",
      },
      {
        id: "base",
        group: "value",
        label: "Teinte de base",
        usage: "Couleur choisie (2–3 couches fines)",
        baseParts: 1,
        additives: [],
        alternativeTip: "Les magentas sont souvent semi-transparents : posez-les sur base grise ou blanche.",
      },
      {
        id: "light",
        group: "value",
        label: "Rose clair",
        usage: "Éclaircissements des volumes",
        baseParts: 2,
        additives: [{ paintId: "heroic_flesh", parts: 1 }],
        alternativeTip: "La Chair Héroïque donne un rose chaud naturel ; le Blanc Titane donne un rose néon/bonbon.",
      },
      {
        id: "very_light",
        group: "value",
        label: "Rose très clair",
        usage: "Arêtes & reflets",
        baseParts: 1,
        additives: [{ paintId: "titanium_white", parts: 2 }],
        alternativeTip: "Utilisez de l'Ivoire Os (1:2) pour une lumière plus douce et moins froide.",
      },
      {
        id: "warmer",
        group: "character",
        label: "Plus chaud · Corail / Framboise",
        usage: "Tissus vifs, fleurs, magie",
        baseParts: 2,
        additives: [{ paintId: "vermilion_red", parts: 1 }],
        alternativeTip: "Ajoutez de la Chair Héroïque en plus pour un vrai rose corail.",
      },
      {
        id: "cooler",
        group: "character",
        label: "Plus froid · Orchidée / Mauve",
        usage: "Énergie psychique, démons",
        baseParts: 2,
        additives: [{ paintId: "royal_violet", parts: 1 }],
        alternativeTip: "Ajoutez une pointe de Bleu Ciel (3:1) pour un mauve glacé.",
      },
      {
        id: "muted",
        group: "character",
        label: "Vieux rose / Poudré",
        usage: "Tissus anciens, cicatrices, lèvres",
        baseParts: 3,
        additives: [{ paintId: "neutral_gray", parts: 1 }],
        alternativeTip: "Une pointe d'Olive ou d'Ocre (5:1) vieillit le rose de façon très réaliste.",
      },
    ],
  },
  {
    id: "brown",
    label: "Marron / Cuir",
    sampleHex: "#7A4322",
    darkenRule: "Ombrez avec de la Terre d'Ombre puis du Noir Abysse (ou du Violet/Bleu nuit pour des ombres riches).",
    lightenRule: "Éclaircissez avec de l'Ocre Doré ou de la Chair Héroïque, puis de l'Ivoire Os sur les rayures d'usure.",
    pitfallWarning: "Éclaircir un marron uniquement au Blanc pur donne un marron grisâtre/chocolat au lait fade : utilisez Ocre ou Ivoire !",
    variants: [
      {
        id: "very_dark",
        group: "value",
        label: "Marron très foncé",
        usage: "Creux, coutures & cuir noirci",
        baseParts: 1,
        additives: [{ paintId: "abyss_black", parts: 1 }],
        alternativeTip: "Mélangez plutôt 1× Base + 1× Terre d'Ombre + pointe de Bleu Outremer pour un cuir très riche.",
      },
      {
        id: "dark",
        group: "value",
        label: "Marron foncé",
        usage: "Ombres de cuir & bois",
        baseParts: 1,
        additives: [{ paintId: "raw_umber", parts: 1 }],
        alternativeTip: "Sans Terre d'Ombre, utilisez 3× Marron + 1× Noir Abysse ou 2× Marron + 1× Violet Royal.",
      },
      {
        id: "base",
        group: "value",
        label: "Teinte de base",
        usage: "Couleur choisie (2 couches fines)",
        baseParts: 1,
        additives: [],
        alternativeTip: "Les terres et marrons ont une excellente couvrance naturelle.",
      },
      {
        id: "light",
        group: "value",
        label: "Marron clair · Cuir patiné",
        usage: "Éclaircissements & usure",
        baseParts: 1,
        additives: [{ paintId: "golden_ochre", parts: 1 }],
        alternativeTip: "Avec de la Chair Héroïque (1:1) vous obtenez un cuir souple/daim très réaliste.",
        warningNote: "Évitez le Blanc pur seul qui grise le marron.",
      },
      {
        id: "very_light",
        group: "value",
        label: "Beige / Rayures de cuir",
        usage: "Arêtes usées & griffures",
        baseParts: 1,
        additives: [{ paintId: "bone_ivory", parts: 2 }],
        alternativeTip: "Tracez de fines micro-rayures et points sur les bords des sacoches et bottes.",
      },
      {
        id: "warmer",
        group: "character",
        label: "Plus chaud · Acajou / Cuir rouge",
        usage: "Fourreaux, bois noble, bottes",
        baseParts: 2,
        additives: [{ paintId: "vermilion_red", parts: 1 }],
        alternativeTip: "Avec de l'Orange Flamme (3:1) le cuir prend un superbe ton cognac.",
      },
      {
        id: "cooler",
        group: "character",
        label: "Plus froid · Bois flotté / Terre",
        usage: "Socles, boue, bois vieilli",
        baseParts: 2,
        additives: [{ paintId: "neutral_gray", parts: 1 }],
        alternativeTip: "Le Gris Pierre refroidit le marron pour imiter du vieux bois grisé par la pluie.",
      },
      {
        id: "muted",
        group: "character",
        label: "Terre / Olive boueux",
        usage: "Socles, salissures, bottes",
        baseParts: 2,
        additives: [{ paintId: "olive_drab", parts: 1 }],
        alternativeTip: "Idéal pour lier la figurine à son socle forestier ou boueux.",
      },
    ],
  },
  {
    id: "skin",
    label: "Peau / Chair",
    sampleHex: "#D89E7C",
    darkenRule: "Ombrez la peau avec de la Terre de Sienne, du Rouge/Magenta (chaleur du sang) ou une pointe de Violet dans les creux.",
    lightenRule: "Éclaircissez avec de l'Ivoire Os (jamais du blanc pur seul qui donne un teint cadavérique).",
    pitfallWarning: "Piège classique : le Noir ou le Gris dans la peau donne un teint malade/sale — ombrez toujours avec du brun chaud ou du rouge-violet !",
    variants: [
      {
        id: "very_dark",
        group: "value",
        label: "Ombre profonde de peau",
        usage: "Orbites, sous le menton, creux",
        baseParts: 1,
        additives: [
          { paintId: "burnt_sienna", parts: 1 },
          { paintId: "crimson_blood", parts: 1 },
        ],
        alternativeTip: "Une micro-pointe de Violet Royal dans la Terre de Sienne donne des ombres réalistes.",
        warningNote: "Évitez le Noir pur dans la peau.",
      },
      {
        id: "dark",
        group: "value",
        label: "Peau foncée · Ombre",
        usage: "Ombres musculaires & joues",
        baseParts: 2,
        additives: [{ paintId: "burnt_sienna", parts: 1 }],
        alternativeTip: "Avec une micro-pointe de Cramoisi (4:1) la peau paraît vivante et irriguée.",
      },
      {
        id: "base",
        group: "value",
        label: "Teinte de base",
        usage: "Couleur choisie (2 couches fines)",
        baseParts: 1,
        additives: [],
        alternativeTip: "Travaillez en fines couches diluées sur les visages pour ne pas empâter les traits.",
      },
      {
        id: "light",
        group: "value",
        label: "Peau claire",
        usage: "Pommettes, front, nez, reliefs",
        baseParts: 2,
        additives: [{ paintId: "bone_ivory", parts: 1 }],
        alternativeTip: "L'Ivoire Os garde une chaleur naturelle bien plus flatteuse que le Blanc pur.",
      },
      {
        id: "very_light",
        group: "value",
        label: "Lumière max de peau",
        usage: "Arête du nez, arcades, lèvre",
        baseParts: 1,
        additives: [
          { paintId: "bone_ivory", parts: 2 },
          { paintId: "titanium_white", parts: 1 },
        ],
        alternativeTip: "À poser par petites touches ponctuelles sur les points les plus hauts.",
      },
      {
        id: "warmer",
        group: "character",
        label: "Plus chaud · Rosé / Vivant",
        usage: "Joues, nez, oreilles, coudes",
        baseParts: 4,
        additives: [{ paintId: "vermilion_red", parts: 1 }],
        alternativeTip: "Passez-le en glacis très dilué sur les joues et les articulations.",
      },
      {
        id: "cooler",
        group: "character",
        label: "Plus froid · Barbe / Pâle",
        usage: "Mâchoire (barbe naissante), vampires",
        baseParts: 4,
        additives: [{ paintId: "sky_blue", parts: 1 }],
        alternativeTip: "Un glacis très fin bleu-gris sur le bas du visage crée instantanément une barbe de 3 jours.",
      },
      {
        id: "muted",
        group: "character",
        label: "Hâlé / Peau de voyageur",
        usage: "Peaux tannées, barbares",
        baseParts: 3,
        additives: [{ paintId: "golden_ochre", parts: 1 }],
        alternativeTip: "L'Ocre Doré réchauffe la peau vers un ton bronzé/méditerranéen.",
      },
    ],
  },
  {
    id: "white_ivory",
    label: "Blanc / Os",
    sampleHex: "#E8DEC4",
    darkenRule: "On ne peint jamais du blanc pur partout : partez d'un gris clair ou d'un ivoire, et ombrez au Gris Pierre, Bleu Ciel ou Terre d'Ombre.",
    lightenRule: "Réservez le Blanc Titane pur uniquement pour les arêtes finales et les points de lumière extrêmes.",
    pitfallWarning: "Piège classique : si votre base est déjà Blanc pur, vous ne pourrez plus rien éclaircir ! Gardez toujours de la marge.",
    variants: [
      {
        id: "very_dark",
        group: "value",
        label: "Ombre profonde",
        usage: "Creux de plis & crânes",
        baseParts: 1,
        additives: [{ paintId: "raw_umber", parts: 2 }],
        alternativeTip: "Pour un blanc froid (armure sci-fi), utilisez Gris Pierre + Bleu Outremer (2:1) à la place.",
      },
      {
        id: "dark",
        group: "value",
        label: "Ombre moyenne",
        usage: "Ombres de tissus blancs & os",
        baseParts: 2,
        additives: [{ paintId: "neutral_gray", parts: 1 }],
        alternativeTip: "Avec de la Terre d'Ombre (3:1) l'ombre est chaude (parchemin/os) ; avec du Gris, elle est neutre.",
      },
      {
        id: "base",
        group: "value",
        label: "Teinte de base",
        usage: "Couleur choisie (base de travail)",
        baseParts: 1,
        additives: [],
        alternativeTip: "Un blanc cassé ou gris très clair en base rendra vos éclaircissements blancs éclatants.",
      },
      {
        id: "light",
        group: "value",
        label: "Blanc lumineux",
        usage: "Zones exposées à la lumière",
        baseParts: 1,
        additives: [{ paintId: "titanium_white", parts: 2 }],
        alternativeTip: "Diluez bien le Blanc Titane (consistance lait) pour éviter les traces de pinceau.",
      },
      {
        id: "very_light",
        group: "value",
        label: "Blanc pur · Arêtes",
        usage: "Lumières finales uniquement",
        baseParts: 1,
        additives: [{ paintId: "titanium_white", parts: 5 }],
        alternativeTip: "Blanc Titane quasi pur réservé aux 10 % les plus lumineux.",
      },
      {
        id: "warmer",
        group: "character",
        label: "Plus chaud · Parchemin / Os",
        usage: "Sceaux de pureté, crânes, lin",
        baseParts: 3,
        additives: [{ paintId: "golden_ochre", parts: 1 }],
        alternativeTip: "L'Ocre Doré vieillit instantanément le blanc en parchemin ancien.",
      },
      {
        id: "cooler",
        group: "character",
        label: "Plus froid · Blanc glacier",
        usage: "Neige, armures futuristes",
        baseParts: 4,
        additives: [{ paintId: "sky_blue", parts: 1 }],
        alternativeTip: "Le Blanc bleuté paraît encore plus pur et lumineux à l'œil nu.",
      },
      {
        id: "muted",
        group: "character",
        label: "Blanc sale / Pierre",
        usage: "Statues, vêtements usés",
        baseParts: 2,
        additives: [{ paintId: "neutral_gray", parts: 1 }],
        alternativeTip: "Ajoutez une micro-pointe de Terre d'Ombre pour un blanc poussiéreux.",
      },
    ],
  },
  {
    id: "gray_black",
    label: "Gris / Noir",
    sampleHex: "#3A3E46",
    darkenRule: "Descendez vers le Noir Abysse pur dans les creux les plus profonds (et gardez votre base gris anthracite pour pouvoir ombrer).",
    lightenRule: "Éclaircissez avec du Gris Pierre + une pointe de Bleu Ciel (noir froid/armure) ou d'Ivoire Os (noir chaud/cuir) plutôt que du blanc pur.",
    pitfallWarning: "Piège classique : un noir éclairci uniquement au Gris/Blanc paraît vite fade ou grisâtre — gardez 60 % de la surface sombre et teintez légèrement les lumières !",
    variants: [
      {
        id: "very_dark",
        group: "value",
        label: "Noir profond",
        usage: "Creux absolus & sous-faces",
        baseParts: 1,
        additives: [{ paintId: "abyss_black", parts: 4 }],
        alternativeTip: "Utilisez le Noir Abysse pur uniquement dans les creux profonds.",
      },
      {
        id: "dark",
        group: "value",
        label: "Gris anthracite",
        usage: "Ombres & base d'armure noire",
        baseParts: 1,
        additives: [{ paintId: "abyss_black", parts: 1 }],
        alternativeTip: "Pour peindre du noir crédible, cette teinte très sombre doit couvrir la majorité de la surface.",
      },
      {
        id: "base",
        group: "value",
        label: "Teinte de base",
        usage: "Couleur choisie",
        baseParts: 1,
        additives: [],
        alternativeTip: "Très couvrant en 2 couches fines.",
      },
      {
        id: "light",
        group: "value",
        label: "Gris moyen · Éclaircissement",
        usage: "Volumes exposés",
        baseParts: 1,
        additives: [{ paintId: "neutral_gray", parts: 2 }],
        alternativeTip: "Ajoutez une pointe de Bleu Ciel pour une armure noire froide, ou d'Ivoire pour un tissu noir chaud.",
      },
      {
        id: "very_light",
        group: "value",
        label: "Gris clair · Arêtes",
        usage: "Arêtes fines & reflets acier",
        baseParts: 1,
        additives: [
          { paintId: "neutral_gray", parts: 1 },
          { paintId: "titanium_white", parts: 2 },
        ],
        alternativeTip: "Tracez des arêtes très fines pour que la figurine reste lue comme noire et non grise.",
      },
      {
        id: "warmer",
        group: "character",
        label: "Plus chaud · Gris pierre / Taupe",
        usage: "Fourrure sombre, cuir noir, roche",
        baseParts: 2,
        additives: [{ paintId: "raw_umber", parts: 1 }],
        alternativeTip: "Ou avec de l'Ivoire Os (3:1) pour un gris chaud très élégant.",
      },
      {
        id: "cooler",
        group: "character",
        label: "Plus froid · Acier bleuté",
        usage: "Armures noires, lames, nuit",
        baseParts: 2,
        additives: [{ paintId: "sky_blue", parts: 1 }],
        alternativeTip: "C'est le secret des armures noires de vitrine : des éclaircissements bleu-gris froids.",
      },
      {
        id: "muted",
        group: "character",
        label: "Gris vert / Tactique",
        usage: "Blindés, pierres moussues",
        baseParts: 2,
        additives: [{ paintId: "olive_drab", parts: 1 }],
        alternativeTip: "Parfait pour casser la monotonie d'un socle ou d'un véhicule gris.",
      },
    ],
  },
];

const FAMILY_BY_ID = new Map<ShadeColorFamilyId, FamilyDefinition>(
  FAMILY_DEFINITIONS.map((f) => [f.id, f]),
);

export const SHADE_COLOR_FAMILIES: readonly ShadeFamilyPreset[] =
  FAMILY_DEFINITIONS.map(({ id, label, sampleHex, darkenRule, lightenRule, pitfallWarning }) => ({
    id,
    label,
    sampleHex,
    darkenRule,
    lightenRule,
    pitfallWarning,
  }));

/**
 * Classe déterministiquement n'importe quel code HEX dans l'une des 12 familles
 * chromatiques de l'atelier peinture.
 */
export function detectColorFamily(rawHex: string): ShadeColorFamilyId {
  const hex = normalizeHex(rawHex);
  const { h, s, l } = hexToHsl(hex);

  // Neutres (Blanc/Os vs Gris/Noir)
  if (l >= 82 && s <= 48) return "white_ivory";
  if (s <= 14) {
    return l >= 72 ? "white_ivory" : "gray_black";
  }
  if (l <= 14 && s <= 35) return "gray_black";

  // Tons peau / chair (teintes orangées claires et modérément saturées)
  if (h >= 12 && h <= 40 && l >= 54 && l <= 84 && s >= 22 && s <= 68) {
    return "skin";
  }

  // Tons marron / cuir (teintes rouges-orangées-jaunes sombres ou peu saturées)
  if (h >= 10 && h <= 46 && l < 44 && s >= 15) {
    return "brown";
  }

  // Classification par secteur de teinte HSL
  if (h >= 342 || h < 14) return "red";
  if (h < 42) return "orange";
  if (h < 68) return "yellow";
  if (h < 162) return "green";
  if (h < 200) return "turquoise";
  if (h < 252) return "blue";
  if (h < 305) return "violet";
  return "pink_magenta";
}

function buildRatioLabel(baseParts: number, additives: readonly ShadeAdditivePart[]): string {
  if (additives.length === 0) return "Pur (100 %)";
  return [baseParts, ...additives.map((a) => a.parts)].join(":");
}

function buildRecipeText(
  familyLabel: string,
  baseParts: number,
  additives: readonly ShadeAdditivePart[],
): string {
  if (additives.length === 0) {
    return `Votre ${familyLabel.toLowerCase()} pur (sans mélange)`;
  }
  const baseLabel = `${baseParts} part${baseParts > 1 ? "s" : ""} Base`;
  const addLabels = additives.map(
    (a) => `${a.parts} part${a.parts > 1 ? "s" : ""} ${a.name}`,
  );
  return `${baseLabel} + ${addLabels.join(" + ")}`;
}

/**
 * Calcule le guide complet des 8 nuances (5 valeurs + 3 caractères) pour la
 * couleur choisie, avec aperçus physiques Kubelka-Munk et gestion optionnelle
 * de l'inventaire `ownedPaints`.
 */
export function computeColorShadeGuide(
  rawBaseHex: string,
  options?: {
    familyOverride?: ShadeColorFamilyId | null;
    ownedPaints?: readonly MiniaturePaint[];
  },
): ColorShadeGuide {
  const baseHex = normalizeHex(rawBaseHex);
  const autoFamily = detectColorFamily(baseHex);
  const familyId = options?.familyOverride ?? autoFamily;
  const def = FAMILY_BY_ID.get(familyId) ?? FAMILY_DEFINITIONS[0];

  const ownedSet = options?.ownedPaints
    ? new Set(options.ownedPaints.map((p) => p.id))
    : null;

  const baseLum = relativeLuminance(baseHex);

  const variants: ShadeVariantRecipe[] = def.variants.map((spec) => {
    const additives: ShadeAdditivePart[] = spec.additives.map((a) => {
      const paint = getPaintOrFallback(a.paintId);
      return {
        paintId: paint.id,
        name: paint.name,
        shortName: paint.shortName,
        hex: paint.hex,
        parts: a.parts,
      };
    });

    const predictedHex =
      additives.length === 0
        ? baseHex
        : mixKubelkaMunk([
            { hex: baseHex, weight: spec.baseParts, tintingStrength: 0.95 },
            ...additives.map((a) => {
              const p = getPaintOrFallback(a.paintId);
              return {
                hex: p.hex,
                weight: a.parts,
                tintingStrength: p.tintingStrength,
              };
            }),
          ]);

    const missingOwnedPaintIds = ownedSet
      ? additives.filter((a) => !ownedSet.has(a.paintId)).map((a) => a.paintId)
      : [];

    let ownedFallbackRecipe: MixRecipe | null = null;
    if (
      missingOwnedPaintIds.length > 0 &&
      options?.ownedPaints &&
      options.ownedPaints.length >= 2
    ) {
      const solved = solvePaintMix(predictedHex, options.ownedPaints, 1);
      ownedFallbackRecipe = solved[0] ?? null;
    }

    // Note additionnelle si la base est déjà très claire/sombre
    let warningNote = spec.warningNote;
    if (!warningNote && spec.id === "very_dark" && baseLum < 0.04) {
      warningNote = "Votre couleur de base est déjà quasi-noire : utilisez le Noir pur uniquement dans les creux.";
    } else if (!warningNote && spec.id === "very_light" && baseLum > 0.85) {
      warningNote = "Votre base est déjà très claire : réservez le Blanc Titane pur aux arêtes fines.";
    }

    return {
      id: spec.id,
      group: spec.group,
      label: spec.label,
      usage: spec.usage,
      baseParts: spec.baseParts,
      additives,
      ratioLabel: buildRatioLabel(spec.baseParts, additives),
      predictedHex,
      recipeText: buildRecipeText(def.label, spec.baseParts, additives),
      alternativeTip: spec.alternativeTip,
      ...(warningNote ? { warningNote } : {}),
      missingOwnedPaintIds,
      ownedFallbackRecipe,
    };
  });

  return {
    baseHex,
    familyId: def.id,
    familyLabel: def.label,
    isAutoDetected: !options?.familyOverride,
    darkenRule: def.darkenRule,
    lightenRule: def.lightenRule,
    pitfallWarning: def.pitfallWarning,
    variants,
  };
}
