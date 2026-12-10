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

const heatmap = loadTsModule("lib/finance-market-heatmap.ts");

test("classifyHeatmapTone adapts thresholds per horizon", () => {
  // +3 % sur 1J est vert foncé, mais neutre sur 1 An
  assert.equal(heatmap.classifyHeatmapTone(3.0, "1d"), "strong_pos");
  assert.equal(heatmap.classifyHeatmapTone(3.0, "1y"), "neutral");

  // Palette 7 paliers complète sur 1J
  assert.equal(heatmap.classifyHeatmapTone(-3.0, "1d"), "strong_neg");
  assert.equal(heatmap.classifyHeatmapTone(-1.5, "1d"), "neg");
  assert.equal(heatmap.classifyHeatmapTone(-0.5, "1d"), "mild_neg");
  assert.equal(heatmap.classifyHeatmapTone(0.0, "1d"), "neutral");
  assert.equal(heatmap.classifyHeatmapTone(0.6, "1d"), "mild_pos");
  assert.equal(heatmap.classifyHeatmapTone(1.8, "1d"), "pos");
  assert.equal(heatmap.classifyHeatmapTone(4.2, "1d"), "strong_pos");

  // Valeurs absentes / NaN
  assert.equal(heatmap.classifyHeatmapTone(null, "1m"), "empty");
  assert.equal(heatmap.classifyHeatmapTone(undefined, "1m"), "empty");
  assert.equal(heatmap.classifyHeatmapTone(Number.NaN, "1m"), "empty");
});

test("formatSignedPct, formatCompactMarketCap and formatMarketPrice format cleanly", () => {
  assert.equal(heatmap.formatSignedPct(null), "—");
  assert.ok(heatmap.formatSignedPct(3.25).startsWith("+"));
  assert.ok(heatmap.formatSignedPct(-1.5).startsWith("-"));
  assert.equal(heatmap.formatCompactMarketCap(2.5e12), "2,5 T");
  assert.equal(heatmap.formatCompactMarketCap(420e9), "420 Md");
  assert.ok(heatmap.formatMarketPrice(7520, "EUR").endsWith("€"));
  assert.ok(heatmap.formatMarketPrice(2650.5, "USD").endsWith("$"));
});

test("buildSparklinePath produces valid SVG path and handles edge cases", () => {
  assert.equal(heatmap.buildSparklinePath([], 80, 24), "");
  assert.equal(heatmap.buildSparklinePath([100], 80, 24), "");
  const flat = heatmap.buildSparklinePath([100, 100, 100], 80, 24);
  assert.ok(flat.startsWith("M"));
  const rising = heatmap.buildSparklinePath([10, 20, 30], 84, 24, 2);
  assert.ok(rising.startsWith("M2.0,22.0"));
  assert.ok(rising.endsWith("L82.0,2.0"));
});

test("FinanceModal wires vertical collapsible sidebar with unified Marchés & Indices and Secteurs tabs", () => {
  const modalSrc = fs.readFileSync(path.join(ROOT, "components/finance-modal.tsx"), "utf8");
  const shellSrc = fs.readFileSync(path.join(ROOT, "components/studio-standalone-shell.tsx"), "utf8");

  assert.match(modalSrc, /aria-orientation="vertical"/);
  assert.match(modalSrc, /data-collapsed=\{navCollapsed \? "true" : "false"\}/);
  assert.match(modalSrc, /switchMainTab\("search_indices"\)/);
  assert.match(modalSrc, /switchMainTab\("sectors"\)/);
  assert.match(modalSrc, /<FinanceSectorsPanel/);
  assert.doesNotMatch(modalSrc, /<FinanceMarketsPanel/);
  assert.match(shellSrc, /"sectors"/);
});

test("New sectors and indices/commodities CSS modules obey motion and tabular-nums invariants", () => {
  for (const rel of [
    "components/finance-sectors-panel.module.css",
    "components/finance-indices-cards.module.css",
  ]) {
    const css = fs.readFileSync(path.join(ROOT, rel), "utf8");
    assert.doesNotMatch(css, /transition:\s*all\b/i, `${rel} must not use transition: all`);
    assert.match(css, /prefers-reduced-motion:\s*reduce/i, `${rel} must honor reduced motion`);
    assert.match(css, /font-variant-numeric:\s*tabular-nums/i, `${rel} must use tabular-nums`);
  }
});

test("finance-markets-api uses /finance/* paths without duplicating /api prefix", () => {
  const apiSrc = fs.readFileSync(path.join(ROOT, "lib/finance-markets-api.ts"), "utf8");
  assert.doesNotMatch(apiSrc, /\/api\/finance\//);
  assert.match(apiSrc, /\/finance\/sectors\/heatmap/);
  assert.match(apiSrc, /\/finance\/markets\/overview/);
});

test("FinanceIndicesStrip and FinanceCommoditiesStrip render 1J/1S/1M/6M/1A heatmap cells and SVG sparklines", () => {
  for (const rel of [
    "components/finance-indices-panel.tsx",
    "components/finance-commodities-strip.tsx",
  ]) {
    const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
    assert.match(src, /buildSparklinePath/);
    assert.match(src, /label: "1J"/);
    assert.match(src, /label: "1S"/);
    assert.match(src, /label: "1M"/);
    assert.match(src, /label: "6M"/);
    assert.match(src, /label: "1A"/);
  }
});
