/**
 * Helpers purs pour l'import multi-sources de portefeuille (captures multiples, PDF, Word, texte collé).
 */

import type { PortfolioAssetType, ScreenshotExtractedHolding, ScreenshotResolutionStatus } from "./finance-portfolio-api";

export const MAX_PORTFOLIO_IMPORT_FILES = 10;
export const MAX_PORTFOLIO_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_PORTFOLIO_DOC_BYTES = 15 * 1024 * 1024;
export const MAX_PORTFOLIO_TEXT_BYTES = 2 * 1024 * 1024;
export const MAX_PORTFOLIO_RAW_TEXT_CHARS = 120_000;

export type PortfolioImportEditableRow = {
  rowId: string;
  selected: boolean;
  symbol: string;
  isin: string;
  name: string;
  assetType: PortfolioAssetType;
  quantity: string;
  avgCost: string;
  currency: string;
  resolutionStatus: ScreenshotResolutionStatus;
  eodCurrentPrice: number | null;
  detectedMarketPrice: number | null;
  priceGapPct: number | null;
  priceWarning: string | null;
  note: string;
};

export type PortfolioImportFileKind = "image" | "pdf" | "docx" | "doc" | "spreadsheet" | "text";

export function classifyPortfolioImportFile(file: { name: string; type: string; size: number }): {
  ok: true;
  kind: PortfolioImportFileKind;
} | {
  ok: false;
  error: string;
} {
  const lowerName = (file.name || "").toLowerCase();
  const mime = (file.type || "").toLowerCase();

  if (mime.startsWith("image/") || /\.(png|jpe?g|webp)$/i.test(lowerName)) {
    if (file.size > MAX_PORTFOLIO_IMAGE_BYTES) {
      return { ok: false, error: `« ${file.name} » dépasse 10 Mo.` };
    }
    return { ok: true, kind: "image" };
  }
  if (mime === "application/pdf" || lowerName.endsWith(".pdf")) {
    if (file.size > MAX_PORTFOLIO_DOC_BYTES) {
      return { ok: false, error: `« ${file.name} » dépasse 15 Mo.` };
    }
    return { ok: true, kind: "pdf" };
  }
  if (
    mime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
    lowerName.endsWith(".docx")
  ) {
    if (file.size > MAX_PORTFOLIO_DOC_BYTES) {
      return { ok: false, error: `« ${file.name} » dépasse 15 Mo.` };
    }
    return { ok: true, kind: "docx" };
  }
  if (mime === "application/msword" || lowerName.endsWith(".doc")) {
    if (file.size > MAX_PORTFOLIO_DOC_BYTES) {
      return { ok: false, error: `« ${file.name} » dépasse 15 Mo.` };
    }
    return { ok: true, kind: "doc" };
  }
  if (
    mime === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" ||
    mime === "application/vnd.ms-excel.sheet.macroenabled.12" ||
    mime === "application/vnd.ms-excel" ||
    mime === "application/vnd.oasis.opendocument.spreadsheet" ||
    /\.(xlsx|xlsm|xls|ods)$/i.test(lowerName)
  ) {
    if (file.size > MAX_PORTFOLIO_DOC_BYTES) {
      return { ok: false, error: `« ${file.name} » dépasse 15 Mo.` };
    }
    return { ok: true, kind: "spreadsheet" };
  }
  if (
    mime.startsWith("text/") ||
    lowerName.endsWith(".txt") ||
    lowerName.endsWith(".csv") ||
    lowerName.endsWith(".tsv")
  ) {
    if (file.size > MAX_PORTFOLIO_TEXT_BYTES) {
      return { ok: false, error: `« ${file.name} » dépasse 2 Mo.` };
    }
    return { ok: true, kind: "text" };
  }
  return {
    ok: false,
    error: `« ${file.name} » n'est pas un format accepté (PNG, JPEG, WebP, PDF, Excel .xlsx/.xlsm/.xls/.ods, Word .doc/.docx, TXT ou CSV).`,
  };
}

function normalizeAssetType(raw: string): PortfolioAssetType {
  if (raw === "etf" || raw === "fund" || raw === "other") return raw;
  return "stock";
}

function rowSignature(row: { isin: string; symbol: string; name: string; quantity: string }): string {
  const id =
    row.isin.trim().toUpperCase() ||
    row.symbol.trim().toUpperCase() ||
    row.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "");
  const qty = Number.parseFloat(row.quantity.replace(",", ".").replace(/\s+/g, ""));
  const qtyPart = Number.isFinite(qty) ? qty.toFixed(6) : row.quantity.trim();
  return id ? `${id}:${qtyPart}` : "";
}

/**
 * Convertit les positions extraites par le backend en lignes éditables et les cumule
 * par défaut avec les lignes déjà présentes (sans écraser les captures précédentes).
 */
export function mergeExtractedPortfolioRows(
  existingRows: PortfolioImportEditableRow[],
  incomingItems: ScreenshotExtractedHolding[],
  mode: "append" | "replace" = "append",
  batchStamp = Date.now(),
): PortfolioImportEditableRow[] {
  const base = mode === "replace" ? [] : [...existingRows];
  const seen = new Map<string, number>();
  base.forEach((r, idx) => {
    const sig = rowSignature(r);
    if (sig) seen.set(sig, idx);
  });

  incomingItems.forEach((it, idx) => {
    const candidate: PortfolioImportEditableRow = {
      rowId: `${it.isin || it.symbol || it.name}-${batchStamp}-${idx}`,
      selected: true,
      symbol: it.symbol || "",
      isin: it.isin || "",
      name: it.name || "",
      assetType: normalizeAssetType(it.asset_type),
      quantity: String(it.quantity),
      avgCost: it.avg_cost != null ? String(it.avg_cost) : "",
      currency: it.cost_currency || "EUR",
      resolutionStatus: it.resolution_status,
      eodCurrentPrice: it.eod_current_price ?? null,
      detectedMarketPrice: it.detected_market_price ?? null,
      priceGapPct: it.price_gap_pct ?? null,
      priceWarning: it.price_warning ?? null,
      note: it.note || "",
    };
    const sig = rowSignature(candidate);
    if (sig && seen.has(sig)) {
      const existingIdx = seen.get(sig)!;
      const prev = base[existingIdx];
      if (!prev.avgCost.trim() && candidate.avgCost.trim()) {
        base[existingIdx] = { ...prev, avgCost: candidate.avgCost };
      }
      return;
    }
    if (sig) seen.set(sig, base.length);
    base.push(candidate);
  });

  return base;
}

/**
 * Extrait les images d'un événement `ClipboardEvent` en inspectant `items` ET `files`
 * (sans doublon) afin de supporter tous les outils de capture OS/navigateur.
 */
export function extractClipboardImageFiles(
  clipboardData: {
    items?: ArrayLike<{ kind: string; type: string; getAsFile: () => File | null }> | null;
    files?: ArrayLike<File> | null;
  } | null,
  nowMs = Date.now(),
): File[] {
  if (!clipboardData) return [];
  const out: File[] = [];
  const seenSizes = new Set<string>();

  const pushBlob = (blob: File, mimeHint: string, index: number) => {
    const mime = blob.type || mimeHint || "image/png";
    if (!mime.startsWith("image/")) return;
    const dedupTag = `${mime}:${blob.size}:${blob.lastModified || 0}`;
    if (seenSizes.has(dedupTag)) return;
    seenSizes.add(dedupTag);
    const ext = (mime.split("/")[1] || "png").replace(/[^a-z0-9]/gi, "") || "png";
    const named = new File([blob], `capture-${nowMs}-${index + 1}.${ext}`, { type: mime });
    out.push(named);
  };

  if (clipboardData.items) {
    for (let i = 0; i < clipboardData.items.length; i += 1) {
      const it = clipboardData.items[i];
      if (it && it.kind === "file" && it.type.startsWith("image/")) {
        const f = it.getAsFile();
        if (f) pushBlob(f, it.type, out.length);
      }
    }
  }

  if (clipboardData.files) {
    for (let i = 0; i < clipboardData.files.length; i += 1) {
      const f = clipboardData.files[i];
      if (f && (f.type.startsWith("image/") || /\.(png|jpe?g|webp)$/i.test(f.name || ""))) {
        pushBlob(f, f.type || "image/png", out.length);
      }
    }
  }

  return out;
}

export type PortfolioJsonBackupPreview = {
  portfoliosCount: number;
  holdingsCount: number;
  exportedAt: string | null;
};

/**
 * Valide et résume un fichier JSON de sauvegarde de portefeuille avant envoi au backend
 * (accepte le format natif `clair-portefeuilles-*.json` et `data/finance_backups/latest.json`).
 */
export function inspectPortfolioJsonBackup(raw: unknown): PortfolioJsonBackupPreview | null {
  if (!raw || typeof raw !== "object") return null;

  if (Array.isArray(raw)) {
    const pockets = raw.filter((p): p is Record<string, unknown> => Boolean(p && typeof p === "object"));
    if (pockets.length === 0) return null;
    const holdingsCount = pockets.reduce(
      (sum, p) => sum + (Array.isArray(p.holdings) ? p.holdings.length : 0),
      0,
    );
    return { portfoliosCount: pockets.length, holdingsCount, exportedAt: null };
  }

  const obj = raw as Record<string, unknown>;
  const exportedAt = typeof obj.exported_at === "string" ? obj.exported_at : null;

  if (Array.isArray(obj.portfolios)) {
    const pockets = obj.portfolios.filter((p): p is Record<string, unknown> => Boolean(p && typeof p === "object"));
    if (pockets.length === 0) return null;
    const holdingsCount = pockets.reduce(
      (sum, p) => sum + (Array.isArray(p.holdings) ? p.holdings.length : 0),
      0,
    );
    return { portfoliosCount: pockets.length, holdingsCount, exportedAt };
  }

  if (obj.tables && typeof obj.tables === "object") {
    const tables = obj.tables as Record<string, unknown>;
    if (Array.isArray(tables.finance_user_portfolios) && tables.finance_user_portfolios.length > 0) {
      const holdingsCount = Array.isArray(tables.finance_user_portfolio_holdings)
        ? tables.finance_user_portfolio_holdings.length
        : 0;
      return {
        portfoliosCount: tables.finance_user_portfolios.length,
        holdingsCount,
        exportedAt,
      };
    }
  }

  return null;
}

function parseLocaleDecimal(raw: string): number | null {
  const cleaned = raw
    .replace(/[\u00a0\u202f\s]/g, "")
    .replace(",", ".");
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

export type ImportRowValuation = {
  value: number;
  unitPrice: number;
  source: "market" | "eod" | "pru";
};

/**
 * Calcule la valeur actuelle estimée d'une ligne importée en utilisant le cours (détecté ou EOD),
 * et uniquement le PRU en dernier recours si aucun cours n'est disponible.
 */
export function computeImportRowValuation(row: {
  quantity: string;
  avgCost: string;
  detectedMarketPrice?: number | null;
  eodCurrentPrice?: number | null;
}): ImportRowValuation | null {
  const qty = parseLocaleDecimal(row.quantity);
  if (qty == null || qty <= 0) return null;

  if (row.detectedMarketPrice != null && Number.isFinite(row.detectedMarketPrice) && row.detectedMarketPrice > 0) {
    return {
      value: Math.round(qty * row.detectedMarketPrice * 100) / 100,
      unitPrice: row.detectedMarketPrice,
      source: "market",
    };
  }
  if (row.eodCurrentPrice != null && Number.isFinite(row.eodCurrentPrice) && row.eodCurrentPrice > 0) {
    return {
      value: Math.round(qty * row.eodCurrentPrice * 100) / 100,
      unitPrice: row.eodCurrentPrice,
      source: "eod",
    };
  }
  const avg = parseLocaleDecimal(row.avgCost);
  if (avg != null && avg >= 0) {
    return {
      value: Math.round(qty * avg * 100) / 100,
      unitPrice: avg,
      source: "pru",
    };
  }
  return null;
}

export function computeImportRowTotal(row: {
  quantity: string;
  avgCost: string;
  detectedMarketPrice?: number | null;
  eodCurrentPrice?: number | null;
}): number | null {
  return computeImportRowValuation(row)?.value ?? null;
}

export type PortfolioImportTotalsByCurrency = {
  currency: string;
  holdingsTotal: number;
  investedPruTotal: number;
  cashTotal: number;
  grandTotal: number;
  pricedRowsCount: number;
};

/**
 * Calcule la valorisation totale (titres cochés au cours actuel + espèces détectées si cochées)
 * et le total investi au PRU, agrégés par devise.
 */
export function computePortfolioImportTotals(
  rows: ReadonlyArray<{
    selected: boolean;
    quantity: string;
    avgCost: string;
    currency: string;
    detectedMarketPrice?: number | null;
    eodCurrentPrice?: number | null;
  }>,
  detectedCash: number | null,
  detectedCashCurrency: string,
  applyDetectedCash: boolean,
): {
  byCurrency: PortfolioImportTotalsByCurrency[];
  missingPriceCount: number;
} {
  const map = new Map<string, PortfolioImportTotalsByCurrency>();
  let missingPriceCount = 0;

  const ensure = (curr: string): PortfolioImportTotalsByCurrency => {
    const c = (curr || "EUR").trim().toUpperCase() || "EUR";
    let entry = map.get(c);
    if (!entry) {
      entry = {
        currency: c,
        holdingsTotal: 0,
        investedPruTotal: 0,
        cashTotal: 0,
        grandTotal: 0,
        pricedRowsCount: 0,
      };
      map.set(c, entry);
    }
    return entry;
  };

  for (const r of rows) {
    if (!r.selected) continue;
    const val = computeImportRowValuation(r);
    if (val == null) {
      missingPriceCount += 1;
      continue;
    }
    const bucket = ensure(r.currency);
    bucket.holdingsTotal = Math.round((bucket.holdingsTotal + val.value) * 100) / 100;
    bucket.grandTotal = Math.round((bucket.grandTotal + val.value) * 100) / 100;
    bucket.pricedRowsCount += 1;

    const qty = parseLocaleDecimal(r.quantity);
    const pru = parseLocaleDecimal(r.avgCost);
    if (qty != null && qty > 0 && pru != null && pru >= 0) {
      bucket.investedPruTotal = Math.round((bucket.investedPruTotal + qty * pru) * 100) / 100;
    }
  }

  if (applyDetectedCash && detectedCash != null && Number.isFinite(detectedCash) && detectedCash > 0) {
    const bucket = ensure(detectedCashCurrency);
    const cash = Math.round(detectedCash * 100) / 100;
    bucket.cashTotal = Math.round((bucket.cashTotal + cash) * 100) / 100;
    bucket.grandTotal = Math.round((bucket.grandTotal + cash) * 100) / 100;
  }

  const byCurrency = Array.from(map.values()).sort((a, b) => {
    if (a.currency === "EUR") return -1;
    if (b.currency === "EUR") return 1;
    return b.grandTotal - a.grandTotal;
  });

  return { byCurrency, missingPriceCount };
}
