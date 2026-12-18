import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const FRONTEND_ROOT = path.resolve(import.meta.dirname, "..");

function readRel(relPath) {
  return fs.readFileSync(path.join(FRONTEND_ROOT, relPath), "utf8");
}

test("FinanceModal mounts OfflineModeToggle, skips background_sync offline, and falls back when Air Liquide is absent", () => {
  const modal = readRel("components/finance-modal.tsx");
  assert.match(modal, /<OfflineModeToggle\s+variant="compact"\s*\/>/);
  assert.match(modal, /!isOffline\s*&&\s*\(options\?\.backgroundSync\s*\?\?\s*true\)/);
  assert.match(modal, /fallbackToFirstLocal:\s*true/);
  assert.match(modal, /if\s*\(!isOpen\s*\|\|\s*isOffline\)\s*return;/);
  assert.match(modal, /disabled=\{!data\s*\|\|\s*isOffline\}/);
});

test("FinanceDossierPanel & FinanceStatements preserve loaded data on refresh error and skip external logos offline", () => {
  const dossier = readRel("components/finance-dossier-panel.tsx");
  assert.match(dossier, /!isOffline\s*&&\s*hdr\.logo_url/);
  assert.match(dossier, /if\s*\(error\s*&&\s*\(!dossier\s*\|\|\s*!slicedAnnual\)\)/);
  assert.match(dossier, /disabled=\{analyzing\s*\|\|\s*isOffline\}/);
  assert.match(dossier, /disabled=\{refreshing\s*\|\|\s*isOffline\}/);

  const statements = readRel("components/finance-statements.tsx");
  assert.match(statements, /if\s*\(error\s*&&\s*\(!statements\s*\|\|\s*!period\)\)/);
  assert.match(statements, /disabled=\{refreshing\s*\|\|\s*isOffline\}/);
});

test("FinanceScreenerPanel disables Compléter (boost) offline while FinanceSyncFooter keeps local Screener rebuild active", () => {
  const screener = readRel("components/finance-screener-panel.tsx");
  assert.match(
    screener,
    /onClick=\{\(\)\s*=>\s*void\s+handleFillMissing\(\)\}[\s\S]*?disabled=\{fillingMissing\s*\|\|\s*isBgRunning\s*\|\|\s*isOffline\}/,
  );
  assert.match(screener, /if\s*\(isOffline\)\s*return;/);

  const syncPanel = readRel("components/finance-sync-panel.tsx");
  assert.match(syncPanel, /disabled=\{loading\s*\|\|\s*disabledAll\s*\|\|\s*isOffline\}/);
  assert.match(syncPanel, /disabled=\{disabled\s*\|\|\s*isOffline\}/);

  const syncFooter = readRel("components/finance-sync-footer.tsx");
  assert.match(syncFooter, /disabled=\{disabled\s*\|\|\s*isOffline\s*\|\|\s*!warehouseSources\.eodhd_configured\}/);
  assert.match(syncFooter, /disabled=\{disabled\}\s*\n\s*onClick=\{onRebuildScreener\}/);
});

test("Finance AI & external sync controls across all 13 tabs respect useOfflineMode while keeping local Studio/Quant/Backtest active", () => {
  const guardedPanels = [
    "components/finance-experts-panel.tsx",
    "components/finance-moat-panel.tsx",
    "components/finance-news-panel.tsx",
    "components/finance-slides-panel.tsx",
    "components/finance-reports-panel.tsx",
    "components/finance-rich-report.tsx",
    "components/finance-portfolio-panel.tsx",
    "components/finance-portfolio-architect.tsx",
    "components/finance-backtest-results.tsx",
    "components/finance-indices-panel.tsx",
    "components/finance-eufund-browser.tsx",
    "components/finance-watchlist-table.tsx",
    "components/finance-commodities-strip.tsx",
    "components/finance-earnings-calendar.tsx",
    "components/finance-insiders-panel.tsx",
    "components/finance-thematic-reports-panel.tsx",
    "components/finance-debug-panel.tsx",
  ];
  for (const rel of guardedPanels) {
    const src = readRel(rel);
    assert.match(src, /useOfflineMode\(/, `${rel} must subscribe to useOfflineMode()`);
  }

  const architect = readRel("components/finance-portfolio-architect.tsx");
  assert.match(architect, /Ouvrir l&apos;Atelier Dividendes/);
  assert.match(architect, /Ouvrir l&apos;Optimisation Quant/);
});
