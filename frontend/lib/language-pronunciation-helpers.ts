import type { PronunciationAnalysis, PronunciationDrillItem } from "./language-api";

export type PronunciationVerdictTier = "passed" | "almost" | "retry";

export interface PronunciationVerdict {
  tier: PronunciationVerdictTier;
  label: string;
}

export interface PronunciationSessionSummary {
  practicedCount: number;
  passedCount: number;
  averageScorePct: number;
  weakItems: PronunciationDrillItem[];
}

const MAX_CUSTOM_ITEMS = 20;
const MAX_ITEM_LENGTH = 320;

function normalizeText(value: string): string {
  return value.replace(/\s+/g, " ").trim().slice(0, MAX_ITEM_LENGTH);
}

/**
 * Découpe la saisie libre de l'élève en mots/phrases à répéter.
 * - Sépare toujours sur les retours à la ligne et les points-virgules.
 * - Sépare sur les virgules uniquement si chaque segment est court (≤ 3 mots),
 *   pour ne pas casser une phrase complète contenant une virgule.
 */
export function parsePronunciationInput(raw: string, maxItems = MAX_CUSTOM_ITEMS): PronunciationDrillItem[] {
  const limit = Math.max(1, Math.min(MAX_CUSTOM_ITEMS, maxItems));
  const primaryChunks = raw
    .split(/[\r\n;]+/)
    .map((chunk) => normalizeText(chunk))
    .filter(Boolean);

  const expanded: string[] = [];
  for (const chunk of primaryChunks) {
    if (chunk.includes(",")) {
      const commaParts = chunk
        .split(",")
        .map((part) => normalizeText(part))
        .filter(Boolean);
      const looksLikeWordList =
        commaParts.length >= 2 && commaParts.every((part) => part.split(/\s+/).length <= 3);
      if (looksLikeWordList) {
        expanded.push(...commaParts);
        continue;
      }
    }
    expanded.push(chunk);
  }

  const seen = new Set<string>();
  const items: PronunciationDrillItem[] = [];
  for (const text of expanded) {
    const key = text.toLocaleLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({ text, translation: "", transliteration: "", focus_fr: "" });
    if (items.length >= limit) break;
  }
  return items;
}

export function pronunciationVerdict(scorePct: number): PronunciationVerdict {
  const score = Math.max(0, Math.min(100, Math.round(scorePct)));
  if (score >= 75) return { tier: "passed", label: "Bravo !" };
  if (score >= 50) return { tier: "almost", label: "Presque !" };
  return { tier: "retry", label: "À retravailler" };
}

export function summarizePronunciationSession(
  items: PronunciationDrillItem[],
  bestByIndex: Record<number, PronunciationAnalysis>,
): PronunciationSessionSummary {
  let practicedCount = 0;
  let passedCount = 0;
  let totalScore = 0;
  const weakItems: PronunciationDrillItem[] = [];

  items.forEach((item, idx) => {
    const analysis = bestByIndex[idx];
    if (!analysis) return;
    practicedCount += 1;
    totalScore += analysis.score_pct;
    if (analysis.score_pct >= 75) {
      passedCount += 1;
    } else {
      weakItems.push(item);
    }
  });

  const averageScorePct = practicedCount > 0 ? Math.round(totalScore / practicedCount) : 0;
  return { practicedCount, passedCount, averageScorePct, weakItems };
}
