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

const channels = loadTsModule("lib/indicators-channels.ts");

test("keltnerChannels: EMA vs SMA midlines and exact mult * ATR symmetry", () => {
  const n = 40;
  const closes = Array.from({ length: n }, (_, i) => 100 + i * 0.5 + (i % 2 === 0 ? 1 : -1));
  const highs = closes.map(c => c + 2);
  const lows = closes.map(c => c - 2);

  const kcEma = channels.keltnerChannels(highs, lows, closes, {
    period: 10,
    atrPeriod: 10,
    mult: 2.0,
    useEma: true,
  });

  // ATR warmup = atrPeriod - 1 => index 0..8 null, index 9+ valid
  assert.equal(kcEma.upper[8], null);
  assert.notEqual(kcEma.upper[9], null);
  assert.notEqual(kcEma.lower[9], null);

  for (let i = 9; i < n; i++) {
    const spreadUp = kcEma.upper[i] - kcEma.mid[i];
    const spreadDn = kcEma.mid[i] - kcEma.lower[i];
    assert.ok(Math.abs(spreadUp - 2.0 * kcEma.atr[i]) < 1e-9);
    assert.ok(Math.abs(spreadDn - 2.0 * kcEma.atr[i]) < 1e-9);
  }

  const kcSma = channels.keltnerChannels(highs, lows, closes, {
    period: 15,
    atrPeriod: 10,
    mult: 1.5,
    useEma: false,
  });
  // SMA 15 warmup => index 13 null, index 14 valid
  assert.equal(kcSma.mid[13], null);
  assert.equal(kcSma.upper[13], null);
  assert.notEqual(kcSma.mid[14], null);
  assert.notEqual(kcSma.upper[14], null);
  assert.ok(Math.abs(kcSma.upper[25] - kcSma.mid[25] - 1.5 * kcSma.atr[25]) < 1e-9);
});

test("donchianChannels: rolling high/low/mid and breakout signals without look-ahead", () => {
  const highs = [10, 12, 11, 13, 12, 15, 16, 14, 13, 9, 8];
  const lows = [8, 9, 9, 10, 10, 11, 13, 11, 10, 7, 6];
  const closes = [9, 11, 10, 12, 11, 14, 15.5, 12, 11, 8, 6.5];

  const dc = channels.donchianChannels(highs, lows, closes, 4);

  // Warmup: indices 0, 1, 2 are null; index 3 is first valid
  assert.equal(dc.upper[2], null);
  assert.equal(dc.upper[3], 13);
  assert.equal(dc.lower[3], 8);
  assert.equal(dc.mid[3], 10.5);

  // Bar 5: prevUpper (bar 4) = max(12,11,13,12) = 13; close[5]=14 > 13 => breakoutUp
  assert.equal(dc.breakoutUp[5], true);
  // Bar 6: close[6]=15.5 > prevUpper(bar 5)=15, still breaking out consecutively => no duplicate spam
  assert.equal(dc.breakoutUp[6], false);
  // Bar 9: prevLower (bar 8) = min(11,13,11,10) = 10; close[9]=8 < 10 => breakoutDown
  assert.equal(dc.breakoutDown[9], true);
  assert.equal(dc.breakoutDown[10], false);
});

test("standardDeviationChannel: exact linear fit and windowed vs full-range bounds", () => {
  // Exact line y = 2x + 10
  const line = Array.from({ length: 30 }, (_, i) => 10 + 2 * i);
  const exact = channels.standardDeviationChannel(line, {
    length: 20,
    upperMult: 2,
    lowerMult: 2,
    useFullRange: false,
  });

  assert.equal(exact.startIndex, 10);
  assert.equal(exact.mid[9], null);
  assert.ok(Math.abs(exact.slope - 2) < 1e-9);
  assert.ok(Math.abs(exact.stdDev) < 1e-9);
  assert.ok(Math.abs(exact.pearsonR - 1) < 1e-9);
  assert.ok(Math.abs(exact.mid[29] - 68) < 1e-9);
  assert.ok(Math.abs(exact.upper[29] - 68) < 1e-9);

  // Noisy series with asymmetric multipliers
  const noisy = Array.from({ length: 40 }, (_, i) => 50 + i * 1.2 + (i % 2 === 0 ? 3 : -3));
  const full = channels.standardDeviationChannel(noisy, {
    length: 10,
    upperMult: 2.0,
    lowerMult: 1.5,
    useFullRange: true,
  });

  assert.equal(full.startIndex, 0);
  assert.notEqual(full.mid[0], null);
  assert.ok(full.stdDev > 2.5);
  assert.ok(Math.abs(full.upper[20] - full.mid[20] - 2.0 * full.stdDev) < 1e-9);
  assert.ok(Math.abs(full.mid[20] - full.lower[20] - 1.5 * full.stdDev) < 1e-9);
  assert.ok(Math.abs(full.innerUpper[20] - full.mid[20] - full.stdDev) < 1e-9);
});

test("logRegressionChannel: exact exponential fit and resilience to non-positive prices", () => {
  // Exact exponential growth: y = 100 * exp(0.02 * i)
  const expSeries = Array.from({ length: 50 }, (_, i) => 100 * Math.exp(0.02 * i));
  const fit = channels.logRegressionChannel(expSeries, {
    length: 30,
    upperMult: 2,
    lowerMult: 2,
    useFullRange: true,
  });

  assert.equal(fit.startIndex, 0);
  assert.ok(Math.abs(fit.slope - 0.02) < 1e-9);
  assert.ok(Math.abs(fit.stdDev) < 1e-9);
  assert.ok(Math.abs(fit.pearsonR - 1) < 1e-9);
  for (let i = 0; i < expSeries.length; i++) {
    assert.ok(Math.abs(fit.mid[i] - expSeries[i]) < 1e-6);
  }

  // Non-positive or NaN entries must never produce NaN or throw
  const dirty = [0, -5, Number.NaN, 100, 110, 121, 133.1, 146.41];
  const safeFit = channels.logRegressionChannel(dirty, { useFullRange: true });
  assert.ok(safeFit.pearsonR !== null && Math.abs(safeFit.pearsonR - 1) < 1e-6);
  for (let i = 0; i < dirty.length; i++) {
    assert.ok(safeFit.mid[i] !== null && Number.isFinite(safeFit.mid[i]) && safeFit.mid[i] > 0);
  }

  // All non-positive => graceful empty output
  const allBad = [0, -1, -2];
  const emptyFit = channels.logRegressionChannel(allBad, { useFullRange: true });
  assert.equal(emptyFit.slope, null);
  assert.equal(emptyFit.mid[0], null);
});

test("channel indicators are wired in indicator-params, zone fills, help guide and finance-tv-chart", () => {
  const indParams = loadTsModule("lib/indicator-params.ts");
  const zoneFills = loadTsModule("lib/chart-zone-fills.ts");
  const helpSrc = fs.readFileSync(path.join(frontendRoot, "lib/finance-technical-indicators-help.ts"), "utf8");
  const chartSrc = fs.readFileSync(path.join(frontendRoot, "components/finance-tv-chart.tsx"), "utf8");

  const keys = ["keltner", "donchian", "std_dev_channel", "log_reg_channel"];
  for (const key of keys) {
    assert.ok(indParams.DEFAULT_INDICATOR_PARAMS[key], `Missing default params for ${key}`);
    assert.ok(indParams.INDICATOR_PARAM_DEFS[key], `Missing param defs for ${key}`);
    assert.ok(
      indParams.formatIndicatorLabel(key, indParams.DEFAULT_INDICATOR_PARAMS).length > 0,
      `Empty label for ${key}`,
    );
    const refOpts = zoneFills.getFillReferenceOptions(key);
    assert.ok(
      refOpts.some(o => o.value === "auto" && o.label.includes("Canal")),
      `Expected channel fill reference options for ${key}`,
    );
    assert.ok(helpSrc.includes(`${key}: {`), `Missing help entry for ${key}`);
    assert.ok(chartSrc.includes(`"${key}"`), `Missing chart OVERLAY_KEYS entry for ${key}`);
  }
  assert.ok(chartSrc.includes("renderChannelOverlays("), "renderChannelOverlays not wired in finance-tv-chart.tsx");
});
