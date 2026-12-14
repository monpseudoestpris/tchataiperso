export const SLIDE_COUNT_MIN = 3;
export const SLIDE_COUNT_MAX = 30;

/** Fourchette tolérante : bornée à [3, 30], et min ≤ max (on échange au besoin plutôt que de refuser). */
export function normalizeSlideRange(rawMin: number, rawMax: number): { min: number; max: number } {
  const clamp = (n: number) =>
    Math.max(SLIDE_COUNT_MIN, Math.min(SLIDE_COUNT_MAX, Math.round(Number.isFinite(n) ? n : SLIDE_COUNT_MIN)));
  const a = clamp(rawMin);
  const b = clamp(rawMax);
  return a <= b ? { min: a, max: b } : { min: b, max: a };
}
