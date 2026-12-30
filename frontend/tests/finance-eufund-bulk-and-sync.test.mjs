import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const ROOT = path.resolve(import.meta.dirname, "..");

function readRel(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), "utf8");
}

test("FinanceScreenerPanel exposes Fonds (fund) filter and Perfs 1A–20A & Sharpe view", () => {
  const screenerSrc = readRel("components/finance-screener-panel.tsx");
  const colsSrc = readRel("lib/finance-screener-columns.ts");
  const apiSrc = readRel("lib/finance-api.ts");

  assert.match(apiSrc, /export type ScreenerAssetType = "" \| "stock" \| "etf" \| "fund"/);
  assert.match(apiSrc, /fund_count\?: number;/);
  assert.match(apiSrc, /change_20y_pct\?: number \| null;/);
  assert.match(apiSrc, /sharpe_5y\?: number \| null;/);

  assert.match(screenerSrc, /\["fund",\s*"Fonds",\s*coverage\?\.fund_count/);
  assert.match(screenerSrc, /Perfs 1A–20A & Sharpe/);
  assert.match(screenerSrc, /setSortBy\("sharpe_5y"\)/);

  assert.match(colsSrc, /colKey === "change_20y_pct"/);
  assert.match(colsSrc, /colKey === "sharpe_5y"/);
  assert.match(colsSrc, /colKey === "sortino_5y"/);
});

test("FinanceSyncPanel is simplified into 4 tabs and mounts FinanceEufundBulkCard", () => {
  const syncSrc = readRel("components/finance-sync-panel.tsx");
  const bulkSrc = readRel("components/finance-eufund-bulk-card.tsx");
  const bulkCss = readRel("components/finance-eufund-bulk-card.module.css");

  assert.match(syncSrc, /<span>Essentiel<\/span>/);
  assert.match(syncSrc, /<span>Bourses &amp; Fonds EU<\/span>/);
  assert.match(syncSrc, /<span>Quota &amp; Maintenance<\/span>/);
  assert.match(syncSrc, /<span>Sauvegardes &amp; Intégrité<\/span>/);
  assert.match(syncSrc, /<FinanceEufundBulkCard/);

  assert.match(bulkSrc, /fetchEufundBulkSummary/);
  assert.match(bulkSrc, /runEufundBulkBackfill/);
  assert.match(bulkSrc, /EUR uniquement/);
  assert.match(bulkSrc, /Toutes devises/);
  assert.match(bulkSrc, /useOfflineMode\(/);

  assert.doesNotMatch(bulkCss, /transition:\s*all\b/i);
  assert.doesNotMatch(bulkCss, /#[0-9a-fA-F]{3,8}\b/);
  assert.match(bulkCss, /font-variant-numeric:\s*tabular-nums/);
  assert.match(bulkCss, /prefers-reduced-motion:\s*reduce/);

  // Garde-fou non-régression : api(...) ajoute déjà /api, donc jamais de /api/finance/backups/* dans api(...)
  const backupsApiSrc = readRel("lib/finance-backups-api.ts");
  assert.doesNotMatch(backupsApiSrc, /\bapi(?:<[^>]+>)?\(\s*["'`]\/api\//);
});

test("FinanceHeaderSyncPill displays Cours (actions/ETFs) and Fonds (.EUFUND all currencies) separately", () => {
  const pillSrc = readRel("components/finance-global-ticker-search.tsx");
  const apiSrc = readRel("lib/api.ts");

  assert.match(apiSrc, /funds_total\?: number;/);
  assert.match(apiSrc, /funds_loaded\?: number;/);
  assert.match(apiSrc, /funds_loaded_pct\?: number;/);
  assert.match(pillSrc, /Cours EOD \(actions\/ETFs\)/);
  assert.match(pillSrc, /Fonds \.EUFUND \(toutes devises\)/);
  assert.match(pillSrc, /fundsTotal > 0/);
});
