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
        const target = path.join(path.dirname(relPath), `${id.slice(2)}.ts`);
        return loadTsModule(target);
      }
      return {};
    },
    mod,
  );
  return mod.exports;
}

function buildMultiWaveSeries(count = 280) {
  const dates = [];
  const opens = [];
  const highs = [];
  const lows = [];
  const closes = [];
  const startMs = Date.UTC(2024, 0, 2);
  let price = 100;

  for (let i = 0; i < count; i++) {
    const dt = new Date(startMs + i * 86_400_000).toISOString().slice(0, 10);
    // Alternance de phases haussières et baissières avec oscillations internes pour générer BOS, CHoCH, OB, Swings
    let drift = 0;
    if (i < 60) drift = 0.45;
    else if (i < 110) drift = -0.55;
    else if (i < 185) drift = 0.65;
    else if (i < 235) drift = -0.6;
    else drift = 0.55;

    const wave = Math.sin(i * 0.42) * 1.35;
    const o = price;
    const c = Math.max(15, Number((o + drift + wave).toFixed(4)));
    const h = Number((Math.max(o, c) + 0.9).toFixed(4));
    const l = Number((Math.min(o, c) - 0.9).toFixed(4));

    dates.push(dt);
    opens.push(o);
    highs.push(h);
    lows.push(l);
    closes.push(c);
    price = c;
  }
  return { dates, opens, highs, lows, closes };
}

test("computeSmartMoneyConcepts detects BOS/CHoCH structures, Swing points, Order Blocks and Trailing zones", () => {
  const { computeSmartMoneyConcepts } = loadTsModule("lib/indicators-smc.ts");
  const s = buildMultiWaveSeries(280);

  const res = computeSmartMoneyConcepts(s.dates, s.opens, s.highs, s.lows, s.closes, {
    mode: "Historical",
    swingsLength: 15,
    showInternals: true,
    showStructure: true,
    showSwings: true,
    showHighLowSwings: true,
    showInternalOrderBlocks: true,
    internalOrderBlocksSize: 5,
    showSwingOrderBlocks: true,
    swingOrderBlocksSize: 5,
    showPremiumDiscountZones: true,
    showWeeklyLevels: true,
    showMonthlyLevels: true,
  });

  assert.ok(res.structures.length >= 4, "Expected multiple BOS/CHoCH structure breaks");
  assert.ok(res.structures.some(x => x.tag === "BOS"), "Expected BOS structures");
  assert.ok(res.structures.some(x => x.tag === "CHoCH"), "Expected CHoCH structures");
  assert.ok(res.structures.some(x => x.internal), "Expected internal structures");
  assert.ok(res.structures.some(x => !x.internal), "Expected swing structures");

  for (const brk of res.structures) {
    assert.ok(brk.startIndex < brk.endIndex, "Structure line must go chronologically forward");
    assert.ok(Number.isFinite(brk.price));
  }

  assert.ok(res.swingLabels.length >= 2, "Expected HH/HL/LH/LL swing labels");
  assert.ok(res.internalOrderBlocks.length <= 5, "Internal OBs capped by internalOrderBlocksSize");
  assert.ok(res.swingOrderBlocks.length <= 5, "Swing OBs capped by swingOrderBlocksSize");
  for (const ob of [...res.internalOrderBlocks, ...res.swingOrderBlocks]) {
    assert.ok(ob.top >= ob.bottom, "Order block top must be >= bottom");
  }

  assert.ok(res.trailingSwings !== null, "Expected trailing Strong/Weak High & Low");
  assert.ok(res.trailingSwings.top >= res.trailingSwings.bottom);
  assert.ok(res.premiumDiscountZones !== null, "Expected Premium/Equilibrium/Discount zones");
  assert.ok(
    res.premiumDiscountZones.premiumTop > res.premiumDiscountZones.equilibriumMid &&
      res.premiumDiscountZones.equilibriumMid > res.premiumDiscountZones.discountBottom,
  );

  // Sur bougies journalières, PWH/PWL et PMH/PML doivent être calculés sans look-ahead
  assert.equal(res.mtfLevels.length, 2);
  assert.deepEqual(
    res.mtfLevels.map(m => m.timeframe),
    ["W", "M"],
  );
  assert.equal(res.candleBias.length, s.dates.length);
});

test("computeSmartMoneyConcepts Present mode caps active structures, swing labels and EQH/EQL", () => {
  const { computeSmartMoneyConcepts } = loadTsModule("lib/indicators-smc.ts");
  const s = buildMultiWaveSeries(260);

  const hist = computeSmartMoneyConcepts(s.dates, s.opens, s.highs, s.lows, s.closes, {
    mode: "Historical",
    swingsLength: 12,
    showSwings: true,
    showEqualHighsLows: true,
    equalHighsLowsThreshold: 0.45,
  });
  const pres = computeSmartMoneyConcepts(s.dates, s.opens, s.highs, s.lows, s.closes, {
    mode: "Present",
    swingsLength: 12,
    showSwings: true,
    showEqualHighsLows: true,
    equalHighsLowsThreshold: 0.45,
  });

  assert.ok(hist.structures.length > pres.structures.length);
  assert.ok(pres.structures.length <= 4, "Present mode keeps at most 4 structure lines (int/swing × bull/bear)");
  assert.ok(pres.swingLabels.length <= 2, "Present mode keeps at most 1 swing high + 1 swing low label");
  assert.ok(pres.equalHighsLows.length <= 2, "Present mode keeps at most 1 EQH + 1 EQL");
});

test("computeSmartMoneyConcepts detects Fair Value Gaps and removes them upon mitigation", () => {
  const { computeSmartMoneyConcepts } = loadTsModule("lib/indicators-smc.ts");

  const dates = [];
  const opens = [];
  const highs = [];
  const lows = [];
  const closes = [];
  for (let i = 0; i < 30; i++) {
    dates.push(`2025-01-${String((i % 28) + 1).padStart(2, "0")}`);
    opens.push(100);
    highs.push(100.5);
    lows.push(99.5);
    closes.push(100.1);
  }
  // Barre 10 : impulsion haussière franche créant un Bullish FVG entre highs[9]=100.5 et lows[11]=104
  opens[10] = 100.2;
  highs[10] = 105.0;
  lows[10] = 100.1;
  closes[10] = 104.8;
  for (let i = 11; i < 30; i++) {
    opens[i] = 104.5;
    highs[i] = 105.5;
    lows[i] = 104.0;
    closes[i] = 105.0;
  }

  const unmitigated = computeSmartMoneyConcepts(dates, opens, highs, lows, closes, {
    showFairValueGaps: true,
    fairValueGapsThreshold: true,
  });
  assert.equal(unmitigated.fairValueGaps.length, 1);
  assert.equal(unmitigated.fairValueGaps[0].bias, 1);
  assert.equal(unmitigated.fairValueGaps[0].bottom, 100.5);
  assert.equal(unmitigated.fairValueGaps[0].top, 104.0);

  // Mitigation complète sur la barre 22 (low passe sous 100.5)
  lows[22] = 100.0;
  const mitigated = computeSmartMoneyConcepts(dates, opens, highs, lows, closes, {
    showFairValueGaps: true,
    fairValueGapsThreshold: true,
  });
  assert.equal(mitigated.fairValueGaps.length, 0, "Mitigated Bullish FVG must be deleted");
});

test("smc_luxalgo is wired across indicator-params, picker, zone fills, help guide and finance-tv-chart", () => {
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
  const smcSeriesSrc = fs.readFileSync(path.join(frontendRoot, "lib/finance-tv-smc-series.ts"), "utf8");

  assert.match(paramsSrc, /"smc_luxalgo"/);
  assert.match(paramsSrc, /Smart Money Concepts \[LuxAlgo\]/);
  assert.match(pickerSrc, /"smc_luxalgo"/);
  assert.match(fillSrc, /"smc_luxalgo"/);
  assert.match(helpSrc, /smc_luxalgo:\s*\{/);
  assert.match(chartSrc, /renderSmcOverlay/);
  assert.match(smcSeriesSrc, /export class SmcCanvasPrimitive/);
});

test("Finance fullscreen chart and submodals size to 100% of containing block so /studio/finance ribbon never clips X-axis", () => {
  const globalsCss = fs.readFileSync(path.join(frontendRoot, "app/globals.css"), "utf8");
  const chartFsBlock = globalsCss.match(/\.finance-chart-section\.is-fullscreen\s*\{[^}]+\}/)?.[0] ?? "";
  const submodalFsBlock = globalsCss.match(/\.finance-submodal-card\.is-fullscreen\s*\{[^}]+\}/)?.[0] ?? "";

  assert.ok(chartFsBlock.length > 0, "Expected .finance-chart-section.is-fullscreen rule");
  assert.doesNotMatch(
    chartFsBlock,
    /100d?vh|100vw/,
    "Must use 100% (not 100dvh/100vw) so StudioStandaloneShell 44px ribbon never clips the X-axis",
  );
  assert.ok(submodalFsBlock.length > 0, "Expected .finance-submodal-card.is-fullscreen rule");
  assert.doesNotMatch(
    submodalFsBlock,
    /100d?vh|100vw/,
    "Must use 100% (not 100dvh/100vw) inside StudioStandaloneShell transform containing block",
  );
});
