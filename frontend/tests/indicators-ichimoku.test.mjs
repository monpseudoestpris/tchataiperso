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
        if (fs.existsSync(path.join(frontendRoot, target))) {
          return loadTsModule(target);
        }
      }
      return {};
    },
    mod,
  );
  return mod.exports;
}

const ichi = loadTsModule("lib/indicators-ichimoku.ts");

test("computeIchimoku: exact warmups, midpoints, +26 future cloud and -26 chikou shift", () => {
  const n = 100;
  const closes = Array.from({ length: n }, (_, i) => 100 + i * 1.0);
  const highs = closes.map(c => c + 2);
  const lows = closes.map(c => c - 2);

  const res = ichi.computeIchimoku(highs, lows, closes, {
    tenkanPeriod: 9,
    kijunPeriod: 26,
    senkouBPeriod: 52,
    displacement: 26,
  });

  // Warmup Tenkan (9): index 0..7 null, index 8 valid
  assert.equal(res.tenkan[7], null);
  assert.equal(res.tenkan[8], (highs[8] + lows[0]) / 2);

  // Warmup Kijun (26): index 0..24 null, index 25 valid
  assert.equal(res.kijun[24], null);
  assert.equal(res.kijun[25], (highs[25] + lows[0]) / 2);

  // SSA & SSB projected +26 => total length = n + 26 = 126
  assert.equal(res.ssa.length, n + 26);
  assert.equal(res.ssb.length, n + 26);
  assert.equal(res.ssa[25 + 26], (res.tenkan[25] + res.kijun[25]) / 2);
  assert.equal(res.ssb[51 + 26], (highs[51] + lows[0]) / 2);

  // Future cloud tail (indices 100..125) populated
  assert.notEqual(res.ssa[n + 25], null);
  assert.notEqual(res.ssb[n + 25], null);

  // Chikou shifted -26: chikou[i - 26] === closes[i], last 26 bars are null
  assert.equal(res.chikou[0], closes[26]);
  assert.equal(res.chikou[n - 27], closes[n - 1]);
  assert.equal(res.chikou[n - 26], null);
  assert.equal(res.chikou[n - 1], null);
});

test("buildFutureChartTimes: skips weekends on day, advances cleanly on week/month/quarter/intraday", () => {
  // 2026-12-18 is a Friday -> next business day must be Monday 2026-12-21
  const dayFuture = ichi.buildFutureChartTimes(["2026-12-17", "2026-12-18"], 4, "day");
  assert.deepEqual(dayFuture, ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24"]);

  const weekFuture = ichi.buildFutureChartTimes(["2026-12-18"], 2, "week");
  assert.deepEqual(weekFuture, ["2026-12-25", "2027-01-01"]);

  const monthFuture = ichi.buildFutureChartTimes(["2026-01-31"], 2, "month");
  assert.deepEqual(monthFuture, ["2026-02-28", "2026-03-31"]);

  const quarterFuture = ichi.buildFutureChartTimes(["2026-03-31"], 2, "quarter");
  assert.deepEqual(quarterFuture, ["2026-06-30", "2026-09-30"]);

  const intraFuture = ichi.buildFutureChartTimes(["2026-12-18 10:00", "2026-12-18 11:00"], 2, "day");
  assert.equal(intraFuture.length, 2);
  assert.equal(intraFuture[1] - intraFuture[0], 3600);
});

test("analyzeIchimokuState: detects San-Yaku Koten (strong bull) and San-Yaku Gyakuten (strong bear)", () => {
  const n = 120;
  // Steady uptrend -> San-Yaku Koten
  const upCloses = Array.from({ length: n }, (_, i) => 50 + i * 0.8);
  const upHighs = upCloses.map(c => c + 1.5);
  const upLows = upCloses.map(c => c - 1.5);
  const upRes = ichi.computeIchimoku(upHighs, upLows, upCloses);
  const upDiag = ichi.analyzeIchimokuState(upHighs, upLows, upCloses, upRes);

  assert.equal(upDiag.insufficientData, false);
  assert.equal(upDiag.sanYaku, "koten");
  assert.equal(upDiag.verdict, "strong_bull");
  assert.equal(upDiag.bullCount, 5);
  assert.equal(upDiag.pillars.length, 5);

  // Steady downtrend -> San-Yaku Gyakuten
  const dnCloses = Array.from({ length: n }, (_, i) => 200 - i * 0.8);
  const dnHighs = dnCloses.map(c => c + 1.5);
  const dnLows = dnCloses.map(c => c - 1.5);
  const dnRes = ichi.computeIchimoku(dnHighs, dnLows, dnCloses);
  const dnDiag = ichi.analyzeIchimokuState(dnHighs, dnLows, dnCloses, dnRes);

  assert.equal(dnDiag.insufficientData, false);
  assert.equal(dnDiag.sanYaku, "gyakuten");
  assert.equal(dnDiag.verdict, "strong_bear");
  assert.equal(dnDiag.bearCount, 5);
});

test("analyzeIchimokuState: neutral inside cloud, flat SSB detection & short history safety", () => {
  // Short history (< 9 bars) -> insufficientData without crash
  const shortRes = ichi.computeIchimoku([10, 11, 12], [9, 10, 11], [9.5, 10.5, 11.5]);
  const shortDiag = ichi.analyzeIchimokuState([10, 11, 12], [9, 10, 11], [9.5, 10.5, 11.5], shortRes);
  assert.equal(shortDiag.insufficientData, true);
  assert.equal(shortDiag.verdict, "neutral");

  // Flat range -> flat Kijun / SSB detected
  const n = 110;
  const flatCloses = Array.from({ length: n }, (_, i) => 100 + (i % 2 === 0 ? 1 : -1));
  const flatHighs = Array.from({ length: n }, () => 105);
  const flatLows = Array.from({ length: n }, () => 95);
  const flatRes = ichi.computeIchimoku(flatHighs, flatLows, flatCloses);
  const flatDiag = ichi.analyzeIchimokuState(flatHighs, flatLows, flatCloses, flatRes);
  assert.equal(flatDiag.insufficientData, false);
  assert.equal(flatDiag.verdict, "neutral");
  assert.equal(flatDiag.levels.flatKijunLevel, 100);
  assert.equal(flatDiag.levels.flatSsbLevel, 100);
});

test("computeIchimoku: detects kumoTwist in future cloud and TK cross quality", () => {
  // Uptrend then sharp reversal -> triggers bearish TK cross and future bearish Kumo twist
  const closes = [];
  for (let i = 0; i < 90; i++) closes.push(100 + i * 1.2);
  for (let i = 0; i < 40; i++) closes.push(208 - i * 3.0);
  const highs = closes.map(c => c + 2);
  const lows = closes.map(c => c - 2);

  const res = ichi.computeIchimoku(highs, lows, closes);
  assert.ok(res.signals.tkCrossDown.some(Boolean), "Expected a bearish TK cross on reversal");
  assert.ok(res.signals.kumoBreakoutDown.some(Boolean), "Expected a bearish Kumo breakout");
  assert.ok(
    res.signals.kumoTwist.some(t => t === "bearish"),
    "Expected a bearish Kumo twist",
  );
});

test("ichimoku: registered in glossary, aliases, params and picker", () => {
  const helpSrc = fs.readFileSync(
    path.join(frontendRoot, "lib/finance-technical-indicators-help.ts"),
    "utf8",
  );
  assert.ok(helpSrc.includes("ichimoku: {"), "Glossary entry ichimoku missing");
  assert.ok(helpSrc.includes('ishimoku: "ichimoku"'), "Alias ishimoku missing");
  assert.ok(helpSrc.includes('kumo: "ichimoku"'), "Alias kumo missing");

  const paramsSrc = fs.readFileSync(
    path.join(frontendRoot, "lib/indicator-params.ts"),
    "utf8",
  );
  assert.ok(paramsSrc.includes('| "ichimoku"'), "IndicatorKey ichimoku missing");
  assert.ok(paramsSrc.includes("tenkanPeriod: 9"), "Default tenkanPeriod missing");

  const pickerSrc = fs.readFileSync(
    path.join(frontendRoot, "components/finance-indicator-picker.tsx"),
    "utf8",
  );
  assert.ok(pickerSrc.includes('"ichimoku"'), "Picker entry ichimoku missing");
});
