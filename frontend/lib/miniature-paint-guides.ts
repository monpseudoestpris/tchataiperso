/**
 * Registre des 7 guides HTML pédagogiques (À quoi ça sert + Théorie)
 * pour chaque sous-onglet de l'Atelier Peinture Figurines. 100 % hors-ligne.
 */

import type { MiniaturePaintTabId } from "@/components/miniature-paint-modal";

export interface MiniaturePaintGuideMeta {
  tabId: MiniaturePaintTabId;
  shortLabel: string;
  title: string;
  shortDesc: string;
  src: string;
}

export const MINIATURE_PAINT_GUIDES: Record<
  MiniaturePaintTabId,
  MiniaturePaintGuideMeta
> = {
  wheel: {
    tabId: "wheel",
    shortLabel: "Roue & Harmonies",
    title: "Aide & Théorie — Roue Chromatique RYB & Harmonies 60/30/10",
    shortDesc:
      "Choisir un schéma de couleurs équilibré (roue artistique RYB, 6 harmonies et règle 60/30/10).",
    src: "/guides/peinture-roue-harmonies.html",
  },
  volumes: {
    tabId: "volumes",
    shortLabel: "Volumes 3D",
    title: "Aide & Théorie — Volumes 3D, Lumière Zénithale & Valeurs N&B",
    shortDesc:
      "Comprendre où placer ombres, base et lumières selon la lumière zénithale et les bandes de valeurs.",
    src: "/guides/peinture-volumes-3d.html",
  },
  effects: {
    tabId: "effects",
    shortLabel: "NMM · Métaux",
    title: "Aide & Théorie — NMM (Métal Non Métallique), Lavis, Glacis & Arêtes",
    shortDesc:
      "Théorie spéculaire du métal peint et bonnes dilutions entre Base, Lavis, Glacis et Arêtes.",
    src: "/guides/peinture-nmm-metaux.html",
  },
  gradients: {
    tabId: "gradients",
    shortLabel: "Dégradés A → B",
    title: "Aide & Théorie — Dégradés A → B & Anti-Zone Boueuse",
    shortDesc:
      "Réussir une transition entre 2 couleurs sans zone gris-brun grâce à la couleur pivot.",
    src: "/guides/peinture-degrades.html",
  },
  shades: {
    tabId: "shades",
    shortLabel: "Teintes & Mélanges",
    title: "Aide & Théorie — Teintes & Mélanges d'une Couleur",
    shortDesc:
      "Savoir quoi mélanger pour foncer, éclaircir, réchauffer, refroidir ou vieillir chaque couleur sans piège.",
    src: "/guides/peinture-teintes-melanges.html",
  },
  mixer: {
    tabId: "mixer",
    shortLabel: "Mélanges & Couvrance",
    title: "Aide & Théorie — Modèle Kubelka-Munk (K/S) & Couvrance",
    shortDesc:
      "Physique soustractive des pigments (Bleu + Jaune = Vert), force colorante et sous-couches N/G/B.",
    src: "/guides/peinture-melanges-couvrance.html",
  },
  hueshift: {
    tabId: "hueshift",
    shortLabel: "Décalage de teinte",
    title: "Aide & Théorie — Décalage de Teinte (Hue Shifting)",
    shortDesc:
      "Créer des ombres froides et des lumières chaudes (ou l'inverse) pour des figurines vivantes.",
    src: "/guides/peinture-decalage-teinte.html",
  },
  tips: {
    tabId: "tips",
    shortLabel: "Astuces de Pro",
    title: "Aide & Théorie — Astuces de Pro & Secrets d'Atelier",
    shortDesc:
      "48 astuces incontournables et trucs malins (jaune sur rose, yeux en premier, glacis, vernis, sauvetage).",
    src: "/guides/peinture-astuces-pro.html",
  },
};

export const MINIATURE_PAINT_GUIDE_ORDER: readonly MiniaturePaintTabId[] = [
  "wheel",
  "volumes",
  "effects",
  "gradients",
  "shades",
  "mixer",
  "hueshift",
  "tips",
];
