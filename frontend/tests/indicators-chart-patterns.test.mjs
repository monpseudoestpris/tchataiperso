import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, "..");

function loadTsModule(relPath) {
  const fullPath = path.join(frontendRoot, relPath);
  const src = fs.readFileSync(fullPath, "utf8");
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  });
  const mod = { exports: {} };
  const fn = new Function("exports", "require", "module", outputText);
  fn(
    mod.exports,
    id => {
      if (id.startsWith("./")) {
        return loadTsModule(path.join(path.dirname(relPath), `${id.slice(2)}.ts`));
      }
      return {};
    },
    mod,
  );
  return mod.exports;
}

function buildPatternSeries(upperFn, lowerFn, totalBars = 120, halfPeriod = 12) {
  const opens = [];
  const highs = [];
  const lows = [];
  const closes = [];
  let prevClose = 0.5 * (upperFn(0) + lowerFn(0));

  for (let i = 0; i < totalBars; i++) {
    const u = upperFn(i);
    const l = lowerFn(i);
    const mid = 0.5 * (u + l);
    const amp = 0.5 * (u - l);
    // Onde triangulaire touchant exactement les bornes haute et basse tous les `halfPeriod` barres
    const phase = (i % (2 * halfPeriod)) / halfPeriod;
    const tri = phase <= 1 ? -1 + 2 * phase : 3 - 2 * phase;
    const target = mid + amp * tri;

    const o = prevClose;
    const c = Number(target.toFixed(4));
    const h = Number((Math.max(o, c) + (tri > 0.92 ? 0.05 : 0.02)).toFixed(4));
    const lw = Number((Math.min(o, c) - (tri < -0.92 ? 0.05 : 0.02)).toFixed(4));

    opens.push(o);
    highs.push(h);
    lows.push(lw);
    closes.push(c);
    prevClose = c;
  }
  return { opens, highs, lows, closes };
}

test("detectAutoChartPatterns identifies Converging Triangle and Ascending Channel cleanly", () => {
  const { detectAutoChartPatterns } = loadTsModule("lib/indicators-chart-patterns.ts");

  // 1. Triangle Symétrique (Converging Triangle : haut baissier, bas haussier)
  const triSeries = buildPatternSeries(
    i => 130 - 0.22 * i,
    i => 90 + 0.22 * i,
    110,
    11,
  );
  const triPatterns = detectAutoChartPatterns(
    triSeries.opens,
    triSeries.highs,
    triSeries.lows,
    triSeries.closes,
    {
      zigzagLength1: 6,
      numberOfPivots: 5,
      lang: "FR",
    },
  );
  assert.ok(triPatterns.length >= 1, "Expected at least one detected pattern on converging waves");
  assert.ok(
    triPatterns.some(p => p.kind === "converging_triangle"),
    `Expected converging_triangle, got: ${triPatterns.map(p => p.kind).join(", ")}`,
  );

  // 2. Canal Ascendant (Ascending Channel : haut et bas parallèles haussiers)
  const chanSeries = buildPatternSeries(
    i => 115 + 0.35 * i,
    i => 95 + 0.35 * i,
    110,
    11,
  );
  const chanPatterns = detectAutoChartPatterns(
    chanSeries.opens,
    chanSeries.highs,
    chanSeries.lows,
    chanSeries.closes,
    {
      zigzagLength1: 6,
      numberOfPivots: 5,
      lang: "FR",
    },
  );
  assert.ok(
    chanPatterns.some(p => p.kind === "ascending_channel"),
    `Expected ascending_channel, got: ${chanPatterns.map(p => p.kind).join(", ")}`,
  );
});

test("detectAutoChartPatterns respects avoidOverlap, maxPatterns and category filters", () => {
  const { detectAutoChartPatterns, elevateZigzagLevel } = loadTsModule(
    "lib/indicators-chart-patterns.ts",
  );

  const chanSeries = buildPatternSeries(
    i => 120 + 0.3 * i,
    i => 100 + 0.3 * i,
    180,
    10,
  );

  const nonOverlapping = detectAutoChartPatterns(
    chanSeries.opens,
    chanSeries.highs,
    chanSeries.lows,
    chanSeries.closes,
    {
      zigzagLength1: 5,
      avoidOverlap: true,
      maxPatterns: 2,
    },
  );
  assert.ok(nonOverlapping.length <= 2, "Must respect maxPatterns cap");
  for (let k = 1; k < nonOverlapping.length; k++) {
    assert.ok(
      nonOverlapping[k].startIndex >= nonOverlapping[k - 1].endIndex,
      "Overlapping patterns must be filtered when avoidOverlap=true",
    );
  }

  // Désactivation des canaux -> 0 canal détecté
  const channelsDisabled = detectAutoChartPatterns(
    chanSeries.opens,
    chanSeries.highs,
    chanSeries.lows,
    chanSeries.closes,
    {
      zigzagLength1: 5,
      allowChannels: false,
    },
  );
  assert.equal(channelsDisabled.filter(p => p.category === "channel").length, 0);

  // Vérification de `elevateZigzagLevel`
  const samplePivots = [
    { index: 0, price: 100, dir: -1 },
    { index: 5, price: 110, dir: 1 },
    { index: 10, price: 104, dir: -1 },
    { index: 15, price: 118, dir: 1 },
    { index: 20, price: 102, dir: -1 },
    { index: 25, price: 112, dir: 1 },
    { index: 30, price: 98, dir: -1 },
  ];
  const elevated = elevateZigzagLevel(samplePivots);
  assert.ok(elevated.length > 0 && elevated.length < samplePivots.length);
});

test("acp_trendoscope is wired across indicator-params, picker, zone fills, help guide and finance-tv-chart", () => {
  const paramsSrc = fs.readFileSync(path.join(frontendRoot, "lib/indicator-params.ts"), "utf8");
  const pickerSrc = fs.readFileSync(
    path.join(frontendRoot, "components/finance-indicator-picker.tsx"),
    "utf8",
  );
  const fillSrc = fs.readFileSync(path.join(frontendRoot, "lib/chart-zone-fills.ts"), "utf8");
  const helpSrc = fs.readFileSync(
    path.join(frontendRoot, "lib/finance-technical-indicators-help.ts"),
    "utf8",
  );
  const chartSrc = fs.readFileSync(path.join(frontendRoot, "components/finance-tv-chart.tsx"), "utf8");
  const seriesSrc = fs.readFileSync(
    path.join(frontendRoot, "lib/finance-tv-patterns-series.ts"),
    "utf8",
  );

  assert.match(paramsSrc, /"acp_trendoscope"/);
  assert.match(paramsSrc, /Auto Chart Patterns \[Trendoscope®\]/);
  assert.match(pickerSrc, /"acp_trendoscope"/);
  assert.match(fillSrc, /"acp_trendoscope"/);
  assert.match(helpSrc, /acp_trendoscope:\s*\{/);
  assert.match(chartSrc, /renderPatternOverlays/);
  assert.match(seriesSrc, /export class AcpCanvasPrimitive/);
  assert.match(seriesSrc, /export class CandlestickPatternsPrimitive/);
});
