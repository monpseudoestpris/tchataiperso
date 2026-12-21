import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, "..");
const nodeRequire = createRequire(import.meta.url);
const moduleCache = new Map();

function loadTsModule(relPath) {
  const normRel = relPath.replace(/\\/g, "/");
  if (moduleCache.has(normRel)) return moduleCache.get(normRel);

  const fullPath = path.join(frontendRoot, normRel);
  const src = fs.readFileSync(fullPath, "utf8");
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  });
  const mod = { exports: {} };
  moduleCache.set(normRel, mod.exports);
  const fn = new Function("exports", "require", "module", outputText);
  fn(
    mod.exports,
    id => {
      if (id.startsWith("@/")) {
        const target = `${id.slice(2)}.ts`;
        if (fs.existsSync(path.join(frontendRoot, target))) {
          return loadTsModule(target);
        }
      }
      if (id.startsWith("./") || id.startsWith("../")) {
        const target = path.normalize(path.join(path.dirname(normRel), `${id}.ts`));
        if (fs.existsSync(path.join(frontendRoot, target))) {
          return loadTsModule(target);
        }
      }
      return nodeRequire(id);
    },
    mod,
  );
  moduleCache.set(normRel, mod.exports);
  return mod.exports;
}

const divMod = loadTsModule("lib/indicators-divergences.ts");
const customMod = loadTsModule("lib/custom-indicators.ts");
const paramsMod = loadTsModule("lib/indicator-params.ts");
const helpMod = loadTsModule("lib/finance-technical-indicators-help.ts");
const indMod = loadTsModule("lib/indicators.ts");
const scrColsMod = loadTsModule("lib/finance-screener-columns.ts");
const wlColsMod = loadTsModule("lib/finance-watchlist-columns.ts");

function piecewiseSeries(anchors) {
  const lastIdx = anchors[anchors.length - 1][0];
  const out = new Array(lastIdx + 1).fill(0);
  for (let a = 0; a < anchors.length - 1; a++) {
    const [i0, v0] = anchors[a];
    const [i1, v1] = anchors[a + 1];
    const span = Math.max(1, i1 - i0);
    for (let k = i0; k <= i1; k++) {
      out[k] = v0 + (v1 - v0) * ((k - i0) / span);
    }
  }
  return out;
}

test("detectOscillatorDivergences: regular & hidden positive/negative + line-of-sight filter", () => {
  // 1) Positive regular: Price Lower Low (90 -> 84), Osc Higher Low (22 -> 31)
  const closesBull = piecewiseSeries([
    [0, 110],
    [10, 90],
    [20, 106],
    [32, 84],
    [38, 96],
  ]);
  const oscBull = piecewiseSeries([
    [0, 55],
    [10, 22],
    [20, 52],
    [32, 31],
    [38, 50],
  ]);
  const highsBull = closesBull.map(c => c + 0.8);
  const lowsBull = closesBull.map(c => c - 0.8);

  const bulls = divMod.detectOscillatorDivergences(highsBull, lowsBull, closesBull, oscBull);
  const regBull = bulls.filter(d => d.kind === "bullish_regular");
  assert.equal(regBull.length, 1);
  assert.equal(regBull[0].signal, 2);
  assert.equal(regBull[0].p1, 10);
  assert.equal(regBull[0].p2, 32);
  assert.equal(regBull[0].confirmIndex, 34);

  // 2) Negative regular: Price Higher High (120 -> 128), Osc Lower High (78 -> 66)
  const closesBear = piecewiseSeries([
    [0, 100],
    [12, 120],
    [22, 105],
    [34, 128],
    [40, 112],
  ]);
  const oscBear = piecewiseSeries([
    [0, 48],
    [12, 78],
    [22, 46],
    [34, 66],
    [40, 45],
  ]);
  const highsBear = closesBear.map(c => c + 0.8);
  const lowsBear = closesBear.map(c => c - 0.8);
  const bears = divMod.detectOscillatorDivergences(highsBear, lowsBear, closesBear, oscBear);
  assert.equal(bears.filter(d => d.kind === "bearish_regular").length, 1);
  assert.equal(bears.filter(d => d.kind === "bearish_regular")[0].signal, -2);

  // 3) Hidden bullish toggle
  const closesHid = piecewiseSeries([
    [0, 108],
    [10, 90],
    [20, 112],
    [31, 95],
    [37, 110],
  ]);
  const oscHid = piecewiseSeries([
    [0, 58],
    [10, 34],
    [20, 64],
    [31, 24],
    [37, 56],
  ]);
  const withHid = divMod.detectOscillatorDivergences(
    closesHid.map(c => c + 0.8),
    closesHid.map(c => c - 0.8),
    closesHid,
    oscHid,
    { includeHidden: true },
  );
  assert.ok(withHid.some(d => d.kind === "bullish_hidden" && d.signal === 1));
  const noHid = divMod.detectOscillatorDivergences(
    closesHid.map(c => c + 0.8),
    closesHid.map(c => c - 0.8),
    closesHid,
    oscHid,
    { includeHidden: false },
  );
  assert.equal(noHid.some(d => d.kind === "bullish_hidden"), false);
});

test("buildCausalDivergenceSeries: strict zero look-ahead truncation invariance", () => {
  const n = 120;
  const closes = Array.from(
    { length: n },
    (_, i) => 100 + 11 * Math.sin(i * 0.34) - 0.12 * i + 3.5 * Math.cos(i * 0.19),
  );
  const highs = closes.map((c, i) => c + 1.1 + 0.3 * Math.abs(Math.sin(i)));
  const lows = closes.map((c, i) => c - 1.1 - 0.3 * Math.abs(Math.cos(i)));
  const rsiFull = indMod.rsi(closes, 14);
  const fullSeries = divMod.buildCausalDivergenceSeries(
    highs,
    lows,
    closes,
    rsiFull,
    { pivotLeft: 5, pivotRight: 2, includeHidden: true },
    3,
  );

  for (let t = 20; t < n; t++) {
    const cSub = closes.slice(0, t + 1);
    const hSub = highs.slice(0, t + 1);
    const lSub = lows.slice(0, t + 1);
    const rSub = indMod.rsi(cSub, 14);
    const subSeries = divMod.buildCausalDivergenceSeries(
      hSub,
      lSub,
      cSub,
      rSub,
      { pivotLeft: 5, pivotRight: 2, includeHidden: true },
      3,
    );
    assert.equal(subSeries[t], fullSeries[t], `Look-ahead mismatch at bar t=${t}`);
  }
});

test("scanChartMultiOscillatorDivergences & AST custom formulas + glossary coverage", () => {
  const closes = piecewiseSeries([
    [0, 140],
    [16, 132],
    [22, 95],
    [34, 118],
    [46, 112],
    [68, 91],
    [71, 99],
  ]);
  const bars = closes.map((c, i) => ({
    date: `2026-03-${String((i % 28) + 1).padStart(2, "0")}`,
    open: c + 0.3,
    high: c + 1.2,
    low: c - 1.2,
    close: c,
    volume: i <= 28 ? 350000 : 120000,
  }));

  const scan = divMod.scanChartMultiOscillatorDivergences({
    opens: bars.map(b => b.open),
    highs: bars.map(b => b.high),
    lows: bars.map(b => b.low),
    closes,
    volumes: bars.map(b => b.volume),
    params: paramsMod.DEFAULT_INDICATOR_PARAMS,
    activePaneTargets: new Set(["rsi", "macd", "mfi"]),
  });

  assert.ok(scan.priceClusters.length >= 1);
  assert.ok(scan.priceClusters.some(c => c.isBullish && !c.isHidden));
  assert.ok(Array.isArray(scan.byPaneTarget.rsi));
  assert.ok(scan.diagnostic.verdict === "bull" || scan.diagnostic.verdict === "strong_bull");

  const astBull = customMod.evaluateCustomIndicator("bull_div(rsi(close, 14), 5, 2)", bars);
  assert.equal(astBull[69], 0);
  assert.equal(astBull[70], 1);

  const astMfi = customMod.validateCustomFormula("divergence(mfi(14), 5, 2)", bars);
  assert.equal(astMfi.ok, true);

  for (const termId of [
    "divergences",
    "mfi",
    "rsi_div",
    "macd_div",
    "stoch_div",
    "cci_div",
    "mfi_div",
    "obv_div",
    "isopressure_div",
    "div_bull_count",
    "div_bear_count",
  ]) {
    const def = helpMod.TECHNICAL_INDICATORS_GLOSSARY[termId];
    assert.ok(def && def.why && def.how && def.interpretation, `Incomplete glossary entry for ${termId}`);
  }
});

test("UI wiring: Screener/Watchlist divergence formatting, Canvas primitives & CSS token discipline", () => {
  // 1) Screener cell badges
  assert.equal(scrColsMod.formatScreenerCellValue({ rsi_div: 2 }, "rsi_div").text, "Div+ Rég.");
  assert.equal(scrColsMod.formatScreenerCellValue({ rsi_div: 2 }, "rsi_div").tone, "badgePos");
  assert.equal(scrColsMod.formatScreenerCellValue({ rsi_div: 1 }, "rsi_div").text, "Div+ Cach.");
  assert.equal(scrColsMod.formatScreenerCellValue({ rsi_div: 0 }, "rsi_div").text, "—");
  assert.equal(scrColsMod.formatScreenerCellValue({ macd_div: -2 }, "macd_div").text, "Div− Rég.");
  assert.equal(scrColsMod.formatScreenerCellValue({ div_bull_count: 3 }, "div_bull_count").text, "3 osc. ↑");
  assert.equal(scrColsMod.formatScreenerCellValue({ div_bull_count: 0 }, "div_bull_count").text, "—");

  // 2) Watchlist cell badges
  const rsiDivCol = wlColsMod.WATCHLIST_COLUMN_BY_KEY.get("rsi_div");
  assert.ok(rsiDivCol);
  assert.equal(wlColsMod.formatWatchlistCellValue(rsiDivCol, 2).text, "Div+ Rég.");
  assert.equal(wlColsMod.formatWatchlistCellValue(rsiDivCol, -2).text, "Div− Rég.");
  assert.equal(wlColsMod.formatWatchlistCellValue(rsiDivCol, 0).text, "—");

  const bullCntCol = wlColsMod.WATCHLIST_COLUMN_BY_KEY.get("div_bull_count");
  assert.ok(bullCntCol);
  assert.deepEqual(wlColsMod.formatWatchlistCellValue(bullCntCol, 2), {
    text: "2 osc. ↑",
    tone: "up",
    pill: true,
  });

  // 3) Chart wiring & CSS token guardrails (0 raw hex, 0 transition: all)
  const chartSrc = fs.readFileSync(path.join(frontendRoot, "components/finance-tv-chart.tsx"), "utf8");
  assert.match(chartSrc, /attachDivergencePrimitives/);
  assert.match(chartSrc, /FinanceDivergenceLiveBanner/);
  assert.match(chartSrc, /"divergences"/);
  assert.match(chartSrc, /"mfi"/);

  const bannerCss = fs.readFileSync(
    path.join(frontendRoot, "components/finance-divergence-banner.module.css"),
    "utf8",
  );
  assert.equal(/#[0-9a-fA-F]{3,8}\b/.test(bannerCss), false, "Raw hex color forbidden in banner CSS module");
  assert.equal(/transition\s*:\s*all\b/i.test(bannerCss), false, "transition: all forbidden in CSS module");
});
