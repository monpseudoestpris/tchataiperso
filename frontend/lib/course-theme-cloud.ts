/**
 * Logique pure du Nuage de Mots-Clés thématique & palette disciplinaire
 * pour le Studio Unifié « Cours & Révision ».
 */

import type { CourseSummary } from "./courses-api";

export type ThemeTone = "stem" | "humanities" | "economics" | "science" | "arts" | "neutral";

export type CloudItemKind = "theme" | "subtheme" | "class_level";

export interface ThemeCloudItem {
  key: string;
  label: string;
  kind: CloudItemKind;
  count: number;
  tier: 1 | 2 | 3 | 4;
  tone: ThemeTone;
}

export const THEME_TONE_MAP: Record<string, ThemeTone> = {
  "Mathématiques": "stem",
  "Informatique": "stem",
  "Physique-Chimie": "stem",
  "Ingénierie & Tech": "stem",
  "SVT & Biologie": "science",
  "Médecine & Santé": "science",
  "Histoire": "humanities",
  "Géographie": "humanities",
  "Philosophie": "humanities",
  "Littérature & Français": "humanities",
  "Langues": "humanities",
  "Psychologie & Sociologie": "humanities",
  "Économie & Finance": "economics",
  "Droit": "economics",
  "Sciences Politiques": "economics",
  "Gestion & Management": "economics",
  "Art & Culture": "arts",
  "Autre": "neutral",
};

export function getThemeTone(theme: string): ThemeTone {
  return THEME_TONE_MAP[theme] ?? "neutral";
}

export function normalizeSearchText(value: string): string {
  return (value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function computeTier(count: number, maxCount: number): 1 | 2 | 3 | 4 {
  if (count <= 0) return 1;
  if (maxCount <= 1) return 2;
  const ratio = count / maxCount;
  if (ratio >= 0.78) return 4;
  if (ratio >= 0.45) return 3;
  if (ratio >= 0.2) return 2;
  return 1;
}

export function buildThemeCloudItems(
  courses: CourseSummary[],
  allThemes: string[],
  filterText = "",
  scope: "all" | CloudItemKind = "all",
): ThemeCloudItem[] {
  const themeCounts = new Map<string, number>();
  const subthemeCounts = new Map<string, { label: string; count: number; tone: ThemeTone }>();
  const classCounts = new Map<string, { label: string; count: number }>();

  for (const t of allThemes) {
    if (t && t !== "Tous") {
      themeCounts.set(t, 0);
    }
  }

  for (const c of courses) {
    if (c.is_deleted) continue;
    const theme = c.theme || "Autre";
    themeCounts.set(theme, (themeCounts.get(theme) ?? 0) + 1);
    const tone = getThemeTone(theme);

    for (const rawTag of c.subthemes || []) {
      const clean = rawTag.trim();
      if (!clean) continue;
      const k = normalizeSearchText(clean);
      const prev = subthemeCounts.get(k);
      if (prev) {
        prev.count += 1;
      } else {
        subthemeCounts.set(k, { label: clean, count: 1, tone });
      }
    }

    const cls = (c.class_level || "").trim();
    if (cls) {
      const ck = normalizeSearchText(cls);
      const prev = classCounts.get(ck);
      if (prev) {
        prev.count += 1;
      } else {
        classCounts.set(ck, { label: cls, count: 1 });
      }
    }
  }

  const rawItems: Array<Omit<ThemeCloudItem, "tier">> = [];

  if (scope === "all" || scope === "theme") {
    for (const [label, count] of themeCounts.entries()) {
      rawItems.push({
        key: `theme:${label}`,
        label,
        kind: "theme",
        count,
        tone: getThemeTone(label),
      });
    }
  }

  if (scope === "all" || scope === "subtheme") {
    for (const [normKey, entry] of subthemeCounts.entries()) {
      rawItems.push({
        key: `subtheme:${normKey}`,
        label: entry.label,
        kind: "subtheme",
        count: entry.count,
        tone: entry.tone,
      });
    }
  }

  if (scope === "all" || scope === "class_level") {
    for (const [normKey, entry] of classCounts.entries()) {
      rawItems.push({
        key: `class:${normKey}`,
        label: entry.label,
        kind: "class_level",
        count: entry.count,
        tone: "neutral",
      });
    }
  }

  const maxCount = rawItems.reduce((acc, item) => Math.max(acc, item.count), 0);
  const queryNorm = normalizeSearchText(filterText);

  const filtered = rawItems
    .filter((item) => !queryNorm || normalizeSearchText(item.label).includes(queryNorm))
    .map((item) => ({
      ...item,
      tier: computeTier(item.count, maxCount),
    }));

  // Tri : éléments avec cours d'abord (du plus fréquent au moins fréquent), puis catalogue alphabétique
  filtered.sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    if (a.kind !== b.kind) {
      const order: Record<CloudItemKind, number> = { theme: 0, subtheme: 1, class_level: 2 };
      return order[a.kind] - order[b.kind];
    }
    return a.label.localeCompare(b.label, "fr");
  });

  return filtered;
}
