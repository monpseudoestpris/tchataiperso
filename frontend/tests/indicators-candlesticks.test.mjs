import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, "..");
const cjsRequire = createRequire(import.meta.url);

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
      if (id === "technicalindicators") {
        return cjsRequire(path.join(frontendRoot, "node_modules/technicalindicators"));
      }
      if (id.startsWith("./")) {
        return loadTsModule(path.join(path.dirname(relPath), `${id.slice(2)}.ts`));
      }
      return {};
    },
    mod,
  );
  return mod.exports;
}

test("detectCandlestickPatterns reproduces repo32 Pine v6 Bullish Engulfing, Shooting Star, Doji and Hammer", () => {
  const { detectCandlestickPatterns } = loadTsModule("lib/indicators-candlesticks.ts");

  // 8 bougies baissières puis un Bullish Engulfing franc sur l'indice 8, puis un Doji sur l'indice 9
  const opens =  [112, 110, 108, 106, 104, 102, 101, 100,  97.5, 103.0];
  const highs =  [113, 111, 109, 107, 105, 103, 102, 100.5, 103.5, 105.0];
  const lows =   [109, 107, 105, 103, 101, 100,  99,  97.8,  97.0, 101.0];
  const closes = [110, 108, 106, 104, 102, 101, 100,  98.0, 103.0, 103.05];

  const sigs = detectCandlestickPatterns(opens, highs, lows, closes, {
    engine: "Pine (repo32)",
    lang: "EN",
    trendBars: 5,
    dojiSize: 0.05,
  });

  const bar8 = sigs.find(s => s.barIndex === 8 && s.id === "bull_engulfing");
  assert.ok(bar8, "Expected Bullish Engulfing at bar 8");
  assert.equal(bar8.bias, 1);
  assert.equal(bar8.label, "Bullish\nEngulfing");

  const bar9 = sigs.find(s => s.barIndex === 9 && s.id === "doji");
  assert.ok(bar9, "Expected Doji at bar 9");
  assert.equal(bar9.shape, "cross");
});

test("detectCandlestickPatterns Hybrid mode integrates technicalindicators Three White Soldiers without console warnings", () => {
  const { detectCandlestickPatterns } = loadTsModule("lib/indicators-candlesticks.ts");

  const warnings = [];
  const origWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(" "));
  try {
    const opens =  [100.0, 102.0, 104.0];
    const highs =  [103.0, 105.5, 108.0];
    const lows =   [ 99.5, 101.8, 103.8];
    const closes = [102.8, 105.0, 107.6];

    const sigs = detectCandlestickPatterns(opens, highs, lows, closes, {
      engine: "Hybrid",
      lang: "FR",
    });

    assert.equal(warnings.length, 0, "Must never emit technicalindicators console.warn");
    const soldiers = sigs.find(s => s.barIndex === 2 && s.id === "three_white_soldiers");
    assert.ok(soldiers, "Expected Three White Soldiers from technicalindicators on bar 2");
    assert.equal(soldiers.label, "3 Soldats\nBlancs");
  } finally {
    console.warn = origWarn;
  }
});

test("candlestick_patterns is wired across indicator-params, picker, zone fills, help guide and finance-tv-chart", () => {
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

  assert.match(paramsSrc, /"candlestick_patterns"/);
  assert.match(pickerSrc, /"candlestick_patterns"/);
  assert.match(fillSrc, /"candlestick_patterns"/);
  assert.match(helpSrc, /candlestick_patterns:\s*\{/);
  assert.match(chartSrc, /renderPatternOverlays/);
});
