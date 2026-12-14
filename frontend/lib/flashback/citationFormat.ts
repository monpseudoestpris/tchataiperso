import type { VerifiedAnchorBadge } from "./chatStreamsStore";

export const ANCHOR_BRACKET_EXACT_RE = /^\[([A-Z0-9]{2,14}-[A-Z0-9_]{2,14})\]$/;

const PAGE_SUFFIX_RE = /-P(\d+)(?:_\d+)?$/i;
const BLOCK_SUFFIX_RE = /-B(\d+)(?:_\d+)?$/i;
const FIGURE_SUFFIX_RE = /-F(\d+)$/i;
const TIME_SUFFIX_RE = /-T(\d+)(?:_\d+)?$/i;
const INLINE_ANCHOR_CODE_RE = /\[[A-Z0-9]{2,14}-[A-Z0-9_]{2,14}\]/g;
const PAGE_DIVIDER_META_RE = /^Page\s+(\d+)\s*(?:\[([A-Z0-9]{2,14}-[A-Z0-9_]{2,14})\])?$/i;

export function formatTimestampMmSs(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const mm = String(mins).padStart(2, "0");
  const ss = String(secs).padStart(2, "0");
  return hrs > 0 ? `${hrs}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function extractAnchorCode(token: string): string | null {
  const m = ANCHOR_BRACKET_EXACT_RE.exec(token.trim());
  return m?.[1] ?? null;
}

/**
 * Transforme un code d'ancre technique (ex: "S2CBA55C5-P01") en repère lisible ("p. 1", "Section 2", "02:05", "Schéma 1").
 * Fonctionne à la fois avec les métadonnées vérifiées et en mode streaming avant l'événement `verified`.
 */
export function formatAnchorShortLabel(
  anchorCode: string,
  anchor?: Partial<VerifiedAnchorBadge>,
): string {
  const code = anchorCode.trim();
  const figMatch = FIGURE_SUFFIX_RE.exec(code);
  if (anchor?.locator_kind === "figure" || figMatch) {
    const num = figMatch ? Number(figMatch[1]) : null;
    if (num) {
      return anchor?.page_number ? `Schéma ${num} · p. ${anchor.page_number}` : `Schéma ${num}`;
    }
    return anchor?.page_number ? `Schéma · p. ${anchor.page_number}` : "Schéma";
  }

  if (anchor?.timestamp_seconds != null && Number.isFinite(anchor.timestamp_seconds)) {
    return formatTimestampMmSs(anchor.timestamp_seconds);
  }
  const timeMatch = TIME_SUFFIX_RE.exec(code);
  if (timeMatch?.[1]) {
    return formatTimestampMmSs(Number(timeMatch[1]));
  }

  if (anchor?.page_number != null && anchor.page_number > 0) {
    return `p. ${anchor.page_number}`;
  }
  const pageMatch = PAGE_SUFFIX_RE.exec(code);
  if (pageMatch?.[1]) {
    return `p. ${Number(pageMatch[1])}`;
  }

  const blockMatch = BLOCK_SUFFIX_RE.exec(code);
  if (blockMatch?.[1]) {
    return `Section ${Number(blockMatch[1])}`;
  }

  return "Source";
}

export function formatAnchorLongLabel(
  anchorCode: string,
  anchor?: Partial<VerifiedAnchorBadge>,
): string {
  const code = anchorCode.trim();
  const figMatch = FIGURE_SUFFIX_RE.exec(code);
  if (anchor?.locator_kind === "figure" || figMatch) {
    const num = figMatch ? ` ${Number(figMatch[1])}` : "";
    return anchor?.page_number ? `Schéma${num} (page ${anchor.page_number})` : `Schéma${num}`;
  }

  if (anchor?.timestamp_seconds != null && Number.isFinite(anchor.timestamp_seconds)) {
    return `Passage audio ${formatTimestampMmSs(anchor.timestamp_seconds)}`;
  }
  const timeMatch = TIME_SUFFIX_RE.exec(code);
  if (timeMatch?.[1]) {
    return `Passage audio ${formatTimestampMmSs(Number(timeMatch[1]))}`;
  }

  if (anchor?.page_number != null && anchor.page_number > 0) {
    return `Page ${anchor.page_number}`;
  }
  const pageMatch = PAGE_SUFFIX_RE.exec(code);
  if (pageMatch?.[1]) {
    return `Page ${Number(pageMatch[1])}`;
  }

  const blockMatch = BLOCK_SUFFIX_RE.exec(code);
  if (blockMatch?.[1]) {
    return `Section ${Number(blockMatch[1])}`;
  }

  return "Extrait du cours";
}

export function truncateCourseTitle(title: string, maxLen = 28): string {
  const clean = title.trim();
  if (clean.length <= maxLen) {
    return clean;
  }
  return `${clean.slice(0, maxLen - 1).trimEnd()}…`;
}

/**
 * Nettoie l'extrait brut d'une ancre pour un affichage lisible dans l'aperçu du chat
 * (retire les titres techniques `### Page N [CODE]` et les codes d'ancres bruts).
 */
export function cleanAnchorExcerpt(rawExcerpt: string): string {
  const withoutTechHeaders = rawExcerpt
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => {
      if (!line) {
        return false;
      }
      const strippedHeading = line.replace(/^#{1,6}\s+/, "");
      if (PAGE_DIVIDER_META_RE.test(strippedHeading)) {
        return false;
      }
      if (/^Section\s+\d+\s*(?:\[[A-Z0-9_-]+\])?$/i.test(strippedHeading)) {
        return false;
      }
      return true;
    })
    .join(" ");

  return withoutTechHeaders
    .replace(INLINE_ANCHOR_CODE_RE, "")
    .replace(/^#{1,6}\s+/g, "")
    .replace(/\s+([.,;:!?])/g, "$1")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function parsePageDividerMeta(text: string): {
  label: string;
  pageNumber: number | null;
  anchorCode: string | null;
} {
  const m = PAGE_DIVIDER_META_RE.exec(text.trim());
  if (!m?.[1]) {
    return {
      label: text.replace(INLINE_ANCHOR_CODE_RE, "").trim() || text,
      pageNumber: null,
      anchorCode: null,
    };
  }
  const pageNumber = Number(m[1]);
  return {
    label: `Page ${pageNumber}`,
    pageNumber: Number.isFinite(pageNumber) ? pageNumber : null,
    anchorCode: m[2] ?? null,
  };
}
