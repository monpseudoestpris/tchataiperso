import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

test("FinanceExchangePicker and FinanceSyncPanel expose full EODHD markets with bounded precount and modern-ui invariants", () => {
  const pickerSrc = fs.readFileSync(
    path.join(rootDir, "components", "finance-exchange-picker.tsx"),
    "utf8",
  );
  const syncSrc = fs.readFileSync(
    path.join(rootDir, "components", "finance-sync-panel.tsx"),
    "utf8",
  );
  const fundCardSrc = fs.readFileSync(
    path.join(rootDir, "components", "finance-fundamentals-plan-card.tsx"),
    "utf8",
  );
  const browserSrc = fs.readFileSync(
    path.join(rootDir, "components", "finance-eufund-browser.tsx"),
    "utf8",
  );
  const cssSrc = fs.readFileSync(
    path.join(rootDir, "components", "finance-sync-panel.module.css"),
    "utf8",
  );

  // 1. Recherche sans accents et filtres par zone géographique
  assert.match(pickerSrc, /normalize\("NFD"\)/);
  assert.match(pickerSrc, /asia_pacific/);
  assert.match(pickerSrc, /north_america/);
  assert.match(pickerSrc, /latin_america/);
  assert.match(pickerSrc, /Liste EODHD/);

  // 2. Câblage dans les 3 sections Cours (Actions, ETFs, Catalogues) + Fondamentaux + Navigateur de catalogues
  assert.match(syncSrc, /Ajouter une bourse d'actions/);
  assert.match(syncSrc, /Ajouter une bourse d'ETFs/);
  assert.match(syncSrc, /Ajouter un catalogue EODHD/);
  assert.match(syncSrc, /ensureFinanceSyncCatalogCounts\(missingActiveCodes\)/);
  assert.match(fundCardSrc, /Toutes les bourses/);
  assert.match(browserSrc, /Autres bourses EODHD/);

  // 3. Invariants modern-ui : pas de `transition: all`, pas de couleurs hex brutes, `tabular-nums`, reduced-motion et 0 `: any`
  assert.doesNotMatch(cssSrc, /transition\s*:\s*all/i);
  assert.doesNotMatch(cssSrc, /#[0-9a-fA-F]{3,8}\b/);
  assert.match(cssSrc, /font-variant-numeric:\s*tabular-nums/);
  assert.match(cssSrc, /prefers-reduced-motion:\s*reduce/);
  for (const src of [pickerSrc, syncSrc, fundCardSrc, browserSrc]) {
    assert.doesNotMatch(src, /:\s*any\b/);
  }
});

test("FinanceCommoditiesStrip exposes EODHD FOREX spot and ETF commodities with modern-ui invariants", () => {
  const commSrc = fs.readFileSync(
    path.join(rootDir, "components", "finance-commodities-strip.tsx"),
    "utf8",
  );
  const commCss = fs.readFileSync(
    path.join(rootDir, "components", "finance-commodities-strip.module.css"),
    "utf8",
  );
  const syncSrc = fs.readFileSync(
    path.join(rootDir, "components", "finance-sync-panel.tsx"),
    "utf8",
  );

  assert.match(commSrc, /Matières premières/);
  assert.match(commSrc, /Métaux précieux/);
  assert.match(commSrc, /fetchFinanceCommodities/);
  assert.match(syncSrc, /handleRunSource\("commodities"\)/);

  assert.doesNotMatch(commCss, /transition\s*:\s*all/i);
  assert.doesNotMatch(commCss, /#[0-9a-fA-F]{3,8}\b/);
  assert.match(commCss, /font-variant-numeric:\s*tabular-nums/);
  assert.match(commCss, /prefers-reduced-motion:\s*reduce/);
  assert.doesNotMatch(commSrc, /:\s*any\b/);
});
