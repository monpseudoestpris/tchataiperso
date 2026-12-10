import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const ROOT = path.resolve(import.meta.dirname, "..");

function loadTsModule(relPath) {
  const tsCode = fs.readFileSync(path.join(ROOT, relPath), "utf8");
  const { outputText } = ts.transpileModule(tsCode, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const mod = { exports: {} };
  vm.runInNewContext(outputText, {
    module: mod,
    exports: mod.exports,
    URL,
  });
  return mod.exports;
}

test("FinanceDebugPanel is accessible to all users in FinanceModal without an admin gate", () => {
  const modalSrc = fs.readFileSync(path.join(ROOT, "components/finance-modal.tsx"), "utf8");

  assert.match(modalSrc, /setActiveTab\("debug"\)/);
  assert.match(modalSrc, /\(activeTab === "debug" \|\| mountedSubTabs\.debug\)/);
  assert.doesNotMatch(modalSrc, /\{isAdmin\s*&&\s*\(\s*<button[\s\S]*?setActiveTab\("debug"\)/);
  assert.doesNotMatch(modalSrc, /\{isAdmin\s*&&\s*\(activeTab === "debug" \|\| mountedSubTabs\.debug\)/);
});

test("finance-debug-panel.module.css obeys modern-ui tabular-nums and reduced-motion invariants", () => {
  const css = fs.readFileSync(path.join(ROOT, "components/finance-debug-panel.module.css"), "utf8");
  const modalCss = fs.readFileSync(path.join(ROOT, "components/finance-debug-calc-modal.module.css"), "utf8");
  const panelSrc = fs.readFileSync(path.join(ROOT, "components/finance-debug-panel.tsx"), "utf8");
  const modalSrc = fs.readFileSync(path.join(ROOT, "components/finance-debug-calc-modal.tsx"), "utf8");
  assert.match(css, /font-variant-numeric:\s*tabular-nums/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
  assert.doesNotMatch(css, /transition:\s*all\b/);
  assert.match(modalCss, /font-variant-numeric:\s*tabular-nums/);
  assert.match(modalCss, /prefers-reduced-motion:\s*reduce/);
  assert.doesNotMatch(modalCss, /transition:\s*all\b/);
  assert.match(panelSrc, /history_5y/);
  assert.match(panelSrc, /role="tooltip"/);
  assert.match(panelSrc, /openCalcTooltip/);
  assert.match(panelSrc, /FinanceDebugCalcModal/);
  assert.match(panelSrc, /UncleStockCellInput/);
  assert.match(panelSrc, /saveFinanceDebugUncleStock/);
  assert.match(panelSrc, /Export CSV/);
  assert.match(panelSrc, /Export JSON/);
  assert.match(modalSrc, /stopPropagation/);
  assert.match(modalSrc, /role="dialog"/);
});

test("finance-debug-validation parses FR/US numbers, compares units and builds CSV/JSON exports", () => {
  const {
    parseUncleStockInput,
    compareWithUncleStock,
    buildDebugValidationExportCsv,
    buildDebugValidationExportJson,
    uncleStockCellKey,
  } = loadTsModule("lib/finance-debug-validation.ts");

  assert.equal(parseUncleStockInput("19,25%").num, 19.25);
  assert.equal(parseUncleStockInput("28,5 Md").num, 28_500_000_000);
  assert.equal(parseUncleStockInput("1 234.56 EUR").num, 1234.56);
  assert.equal(parseUncleStockInput("Oui").boolVal, true);

  assert.equal(compareWithUncleStock(0.192, "pct_ratio", "19.2%").status, "match");
  assert.equal(compareWithUncleStock(24.5, "x", "25.2").status, "close");
  assert.equal(compareWithUncleStock(24.5, "x", "35.0").status, "mismatch");
  assert.equal(compareWithUncleStock(null, "pct", "12.0%").status, "missing_ours");
  assert.equal(compareWithUncleStock(1500, "millions_eur", "1.5 Md").status, "match");

  const sampleData = {
    symbol: "AI.PA",
    name: "Air Liquide",
    currency: "EUR",
    source_provider: "eodhd",
    source_label: "EODHD",
    sector: "Materials",
    industry: "Chemicals",
    price: 170,
    latest_fiscal_year: "2025",
    fiscal_years: ["2024", "2025"],
    history_years: ["2024", "2025"],
    screener_snapshot_present: true,
    screener_computed_at: "2026-12-04T10:00:00",
    fundamentals_updated_at: "2026-12-04T10:00:00",
    warehouse_stats: {},
    summary: { total: 1, ok: 1, missing: 0, mismatch: 0, catalog_508_total: 0, catalog_508_computed: 0 },
    categories: [
      {
        id: "valuation",
        label: "Valorisation",
        order: 1,
        counts: { total: 1, ok: 1, missing: 0, mismatch: 0 },
        metrics: [
          {
            metric_id: "pe_ttm",
            label: "P/E TTM",
            category: "valuation",
            sub_category: "Multiples",
            source: "dossier",
            raw_value: 24.5,
            formatted_value: "24.50×",
            unit: "x",
            period: "TTM",
            formula: "Prix / BPA",
            substitution: "170 / 6.94 = 24.50",
            steps: [],
            screener_key: "pe_ttm",
            screener_value: 24.5,
            screener_formatted: "24.50×",
            screener_delta_pct: 0,
            status: "ok",
            notes: "",
            history_5y: [
              { year: "2024", raw_value: 23.0, formatted_value: "23.00×", calculation: "23.0" },
              { year: "2025", raw_value: 24.5, formatted_value: "24.50×", calculation: "24.5" },
            ],
          },
        ],
      },
    ],
  };

  const checksMap = {
    [uncleStockCellKey("pe_ttm", "current")]: {
      metric_id: "pe_ttm",
      period_key: "current",
      uncle_stock_raw: "24.5",
      uncle_stock_num: 24.5,
      note: "",
      updated_at: "2026-12-04T12:00:00Z",
    },
  };

  const csv = buildDebugValidationExportCsv(sampleData, checksMap);
  assert.match(csv, /pe_ttm/);
  assert.match(csv, /24\.5/);
  assert.match(csv, /match/);

  const json = JSON.parse(buildDebugValidationExportJson(sampleData, checksMap));
  assert.equal(json.symbol, "AI.PA");
  assert.equal(json.uncle_stock_summary.entered, 1);
  assert.equal(json.uncle_stock_summary.match, 1);
});
