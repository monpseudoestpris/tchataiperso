import type { VisualDocPage, VisualDocTocEntry } from "./api";

export type BookTocDisplayEntry = {
  page: number;
  title: string;
  tables: string[];
  figureCount: number;
  xrefs: number[];
};

export type BookSearchHit = {
  page: number;
  matchCount: number;
  snippet: string;
  title: string;
};

export type RibbonItem = number | "ellipsis-left" | "ellipsis-right";

export type MarkdownSliceInfo = {
  sliceIndex: number;
  totalSlices: number;
  startPage: number;
  endPage: number;
  content: string;
  ranges: Array<{ index: number; startPage: number; endPage: number }>;
};

const HEADING_RE = /^#{1,4}\s+(.+?)\s*$/gm;
const PAGE_HEADER_RE = /^##\s*\[p\.\s*\d+\]\s*/im;
const PAGE_LINE_MARKER_RE = /^\[p\.\s*\d+\]\s*$/i;
const TABLE_SEP_RE = /^\s*\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?\s*$/;

function normalizeForSearch(raw: string): string {
  return (raw || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function cleanPageTextForSearch(rawMd: string): string {
  return (rawMd || "")
    .replace(PAGE_HEADER_RE, "")
    .replace(/!\[[^\]]*\]\([^)]+\)/g, " ")
    .replace(/^_Page originale de secours.*$/gim, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractFallbackHeadingsAndTables(rawMd: string): { headings: string[]; tables: string[] } {
  const headings: string[] = [];
  HEADING_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = HEADING_RE.exec(rawMd || "")) !== null) {
    const cleaned = match[1].replace(/\s+/g, " ").replace(/^[`*_]+|[`*_]+$/g, "").trim();
    if (!cleaned || PAGE_LINE_MARKER_RE.test(cleaned)) continue;
    if (!headings.includes(cleaned)) {
      headings.push(cleaned.slice(0, 120));
    }
    if (headings.length >= 4) break;
  }

  const lines = (rawMd || "").split(/\r?\n/);
  const tables: string[] = [];
  for (let i = 0; i < lines.length - 1; i++) {
    const head = lines[i].trim();
    const sep = lines[i + 1].trim();
    if (!head.includes("|") || !TABLE_SEP_RE.test(sep)) continue;
    const cols = head
      .replace(/^\|+|\|+$/g, "")
      .split("|")
      .map((c) => c.replace(/\s+/g, " ").trim())
      .filter(Boolean);
    if (cols.length >= 2) {
      tables.push(`Tableau : ${cols.join(" · ")}`.slice(0, 110));
      if (tables.length >= 2) break;
    }
  }
  return { headings, tables };
}

export function buildBookTocEntries(
  pages: VisualDocPage[],
  tocIndex?: VisualDocTocEntry[],
): BookTocDisplayEntry[] {
  const figureCountByPage = new Map<number, number>();
  const firstHeadingByPage = new Map<number, { headings: string[]; tables: string[] }>();

  for (const p of pages) {
    const figs = Array.isArray(p.figures) ? p.figures : [];
    figureCountByPage.set(p.page, figs.length);
    firstHeadingByPage.set(p.page, extractFallbackHeadingsAndTables(p.compiled_markdown || ""));
  }

  if (Array.isArray(tocIndex) && tocIndex.length > 0) {
    const out: BookTocDisplayEntry[] = [];
    for (const item of tocIndex) {
      const headings = (item.headings || []).filter(Boolean);
      const tables = (item.tables || []).filter(Boolean);
      const figs = (item.figures || []).filter(Boolean);
      if (headings.length === 0 && tables.length === 0 && figs.length === 0) continue;
      out.push({
        page: item.page,
        title: headings[0] || tables[0] || figs[0] || `Page ${item.page}`,
        tables,
        figureCount: figureCountByPage.get(item.page) ?? figs.length,
        xrefs: Array.isArray(item.xrefs) ? item.xrefs : [],
      });
    }
    if (out.length > 0) return out;
  }

  const fallbackOut: BookTocDisplayEntry[] = [];
  for (const p of pages) {
    const extracted = firstHeadingByPage.get(p.page) || { headings: [], tables: [] };
    const figCount = figureCountByPage.get(p.page) ?? 0;
    if (extracted.headings.length === 0 && extracted.tables.length === 0 && figCount === 0) continue;
    fallbackOut.push({
      page: p.page,
      title: extracted.headings[0] || extracted.tables[0] || `Schémas page ${p.page}`,
      tables: extracted.tables,
      figureCount: figCount,
      xrefs: [],
    });
  }
  return fallbackOut;
}

export function searchBookPages(
  pages: VisualDocPage[],
  query: string,
  maxResults = 60,
): BookSearchHit[] {
  const rawQuery = (query || "").trim();
  if (rawQuery.length < 2) return [];
  const normQuery = normalizeForSearch(rawQuery);
  const terms = normQuery.split(/\s+/).filter((t) => t.length >= 2);
  if (terms.length === 0) return [];

  const hits: BookSearchHit[] = [];
  for (const p of pages) {
    const plain = cleanPageTextForSearch(p.compiled_markdown || "");
    const figText = (Array.isArray(p.figures) ? p.figures : [])
      .map((f) => `${f.short_title || ""} ${f.visible_text || ""} ${f.alt || ""}`)
      .join(" ");
    const combined = `${plain} ${figText}`.trim();
    if (!combined) continue;
    const normCombined = normalizeForSearch(combined);

    let allPresent = true;
    let totalCount = 0;
    let firstIdx = -1;
    for (const term of terms) {
      let pos = normCombined.indexOf(term);
      if (pos < 0) {
        allPresent = false;
        break;
      }
      if (firstIdx < 0 || pos < firstIdx) firstIdx = pos;
      while (pos >= 0) {
        totalCount += 1;
        pos = normCombined.indexOf(term, pos + term.length);
      }
    }
    if (!allPresent) continue;

    const anchor = Math.max(0, firstIdx);
    const start = Math.max(0, anchor - 55);
    const end = Math.min(combined.length, anchor + 115);
    const snippet =
      (start > 0 ? "…" : "") +
      combined.slice(start, end).trim() +
      (end < combined.length ? "…" : "");

    const extracted = extractFallbackHeadingsAndTables(p.compiled_markdown || "");
    hits.push({
      page: p.page,
      matchCount: totalCount,
      snippet,
      title: extracted.headings[0] || `Page ${p.page}`,
    });
    if (hits.length >= maxResults) break;
  }
  return hits;
}

export function buildWindowedPageRibbon(
  totalPages: number,
  activeIndex: number,
  windowRadius = 4,
): RibbonItem[] {
  if (totalPages <= 0) return [];
  if (totalPages <= 40) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const activePage = Math.max(1, Math.min(totalPages, activeIndex + 1));
  const winStart = Math.max(2, activePage - windowRadius);
  const winEnd = Math.min(totalPages - 1, activePage + windowRadius);

  const items: RibbonItem[] = [1];
  if (winStart > 2) {
    items.push("ellipsis-left");
  }
  for (let p = winStart; p <= winEnd; p++) {
    items.push(p);
  }
  if (winEnd < totalPages - 1) {
    items.push("ellipsis-right");
  }
  if (totalPages > 1) {
    items.push(totalPages);
  }
  return items;
}

export function slicePagesForMarkdownView(
  pages: VisualDocPage[],
  fullMarkdown: string,
  requestedSliceIndex: number,
  sliceSize = 25,
): MarkdownSliceInfo {
  const safeSize = Math.max(1, sliceSize);
  if (!Array.isArray(pages) || pages.length <= 40) {
    return {
      sliceIndex: 0,
      totalSlices: 1,
      startPage: pages[0]?.page ?? 1,
      endPage: pages[pages.length - 1]?.page ?? 1,
      content: fullMarkdown,
      ranges: [
        {
          index: 0,
          startPage: pages[0]?.page ?? 1,
          endPage: pages[pages.length - 1]?.page ?? 1,
        },
      ],
    };
  }

  const totalSlices = Math.ceil(pages.length / safeSize);
  const sliceIndex = Math.max(0, Math.min(totalSlices - 1, requestedSliceIndex));
  const ranges = Array.from({ length: totalSlices }, (_, idx) => {
    const chunk = pages.slice(idx * safeSize, (idx + 1) * safeSize);
    return {
      index: idx,
      startPage: chunk[0]?.page ?? idx * safeSize + 1,
      endPage: chunk[chunk.length - 1]?.page ?? Math.min(pages.length, (idx + 1) * safeSize),
    };
  });

  const activeChunk = pages.slice(sliceIndex * safeSize, (sliceIndex + 1) * safeSize);
  const content = activeChunk
    .map((p) => (p.compiled_markdown || "").trim())
    .filter(Boolean)
    .join("\n\n---\n\n");

  return {
    sliceIndex,
    totalSlices,
    startPage: ranges[sliceIndex].startPage,
    endPage: ranges[sliceIndex].endPage,
    content: content || fullMarkdown,
    ranges,
  };
}
