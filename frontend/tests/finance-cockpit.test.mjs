import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function loadTsModule(relPath) {
  const fullPath = path.resolve(process.cwd(), relPath);
  const source = fs.readFileSync(fullPath, "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const mod = { exports: {} };
  const ctx = vm.createContext({ module: mod, exports: mod.exports, require: () => ({}) });
  vm.runInContext(outputText, ctx, { filename: fullPath });
  return mod.exports;
}

const cockpit = loadTsModule("lib/finance-cockpit-views.ts");

test("COCKPIT_COLUMN_VIEWS exposes IH Score view and evaluates tones", () => {
  const ihView = cockpit.getCockpitViewById("ih_view");
  assert.equal(ihView.id, "ih_view");
  assert.ok(ihView.columns.length >= 12);

  const peCol = ihView.columns.find(c => c.id === "pe");
  assert.equal(cockpit.evaluateCockpitTone(12.5, peCol), "good");
  assert.equal(cockpit.evaluateCockpitTone(34.0, peCol), "bad");
  assert.equal(cockpit.evaluateCockpitTone(null, peCol), "neutral");
  assert.equal(cockpit.formatCockpitValue(12.5, peCol), "12.50×");

  const revCol = ihView.columns.find(c => c.id === "rev_5y");
  assert.equal(cockpit.evaluateCockpitTone(8.4, revCol), "good");
  assert.equal(cockpit.formatCockpitValue(8.4, revCol), "↗ 8.4%");
  assert.equal(cockpit.formatCockpitValue(-2.1, revCol), "↘ -2.1%");
});

test("getScreenerFieldValue reads both flat fields and nested scores", () => {
  const row = {
    pe_ttm: 14.2,
    scores: { uncle_stock_score: 72 },
  };
  const peCol = { id: "pe", label: "P/E", field: "pe_ttm", format: "x" };
  const usCol = { id: "us", label: "Uncle Stock", field: "scores", scoreName: "uncle_stock_score", format: "score100" };
  assert.equal(cockpit.getScreenerFieldValue(row, peCol), 14.2);
  assert.equal(cockpit.getScreenerFieldValue(row, usCol), 72);
});

test("matchesMetricSearch filters metrics case-insensitively", () => {
  assert.equal(cockpit.matchesMetricSearch("Piotroski F-Score", "quality", "piot"), true);
  assert.equal(cockpit.matchesMetricSearch("Piotroski F-Score", "quality", "altman"), false);
  assert.equal(cockpit.matchesMetricSearch("ROIC", "", ""), true);
});

test("scaleChartValue handles linear and log scales safely on zero/negative values", () => {
  assert.equal(cockpit.scaleChartValue(100, false), 100);
  assert.equal(cockpit.scaleChartValue(100, true), 2);
  assert.equal(cockpit.scaleChartValue(0, true), null);
  assert.equal(cockpit.scaleChartValue(-45, true), null);
  assert.equal(cockpit.scaleChartValue(null, true), null);
});
