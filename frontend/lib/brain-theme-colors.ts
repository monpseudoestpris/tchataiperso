/** Palette déterministe et accessible pour colorer les Thèmes du Deuxième Cerveau (sans `#`). */

const THEME_PALETTE = [
  "#6366f1", // indigo
  "#0ea5e9", // sky
  "#10b981", // emerald
  "#f59e0b", // amber
  "#ec4899", // pink
  "#8b5cf6", // violet
  "#14b8a6", // teal
  "#f97316", // orange
] as const;

export function getBrainThemeColor(slug: string): string {
  const clean = (slug || "").trim().toLowerCase();
  let hash = 0;
  for (let i = 0; i < clean.length; i += 1) {
    hash = (hash * 31 + clean.charCodeAt(i)) >>> 0;
  }
  return THEME_PALETTE[hash % THEME_PALETTE.length];
}
