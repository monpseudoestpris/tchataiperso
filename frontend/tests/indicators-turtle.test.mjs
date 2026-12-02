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

function buildIntraday30mSeries(days = 50) {
  const dates = [];
  const opens = [];
  const highs = [];
  const lows = [];
  const closes = [];
  const startUtc = Date.UTC(2025, 0, 5, 23, 0, 0); // Dimanche 18:00 EST
  let price = 2000;
  let barIdx = 0;

  for (let step = 0; step < days * 48; step++) {
    const ms = startUtc + step * 30 * 60_000;
    const d = new Date(ms);
    // Heure EST (hiver = UTC-5)
    const nyDate = new Date(ms - 5 * 3_600_000);
    const dow = nyDate.getUTCDay(); // 0=Dim, 5=Ven, 6=Sam
    const hour = nyDate.getUTCHours();
    if (dow === 6 || (dow === 0 && hour < 18) || (dow === 5 && hour >= 17)) {
      continue;
    }

    let ret = 0.00015 * Math.sin(barIdx * 0.15);
    if (barIdx >= 550 && barIdx < 1100) ret = 0.00075;
    else if (barIdx >= 1100) ret = -0.0011;
    const o = price;
    price = Number((price * Math.exp(ret)).toFixed(4));
    const spread = 0.0022;
    const h = Number((Math.max(o, price) * (1 + spread)).toFixed(4));
    const l = Number((Math.min(o, price) * (1 - spread)).toFixed(4));

    const iso = d.toISOString();
    dates.push(`${iso.slice(0, 10)} ${iso.slice(11, 16)}`);
    opens.push(o);
    highs.push(h);
    lows.push(l);
    closes.push(price);
    barIdx++;
  }
  return { dates, opens, highs, lows, closes };
}

test("turtleBreakoutRevelio handles intraday 30m NY rollover, day-trading close/re-entry and trades", () => {
  const { turtleBreakoutRevelio } = loadTsModule("lib/indicators-turtle.ts");
  const s = buildIntraday30mSeries(55);

  const res = turtleBreakoutRevelio(s.dates, s.opens, s.highs, s.lows, s.closes, {
    nEntry: 10,
    mExit: 5,
    atrLen: 10,
    atrMult: 2.0,
    dayTrading: true,
    closeH: 16,
    closeMin: 30,
    openH: 18,
    openMin: 0,
  });

  assert.equal(res.isIntraday, true);
  assert.equal(res.entryLevel.length, s.dates.length);
  assert.ok(res.entryEvent.some(Boolean), "Expected at least one breakout entry event");
  assert.ok(res.closeEvent.some(Boolean), "Expected scheduled 16:30 NY day-trading close events");
  assert.ok(res.reentryEvent.some(Boolean), "Expected 18:00 NY re-entry events while signal active");
  assert.ok(res.exitEvent.some(Boolean), "Expected at least one stop/Donchian exit event");
  assert.ok(res.trades.length >= 1, "Expected at least one completed trade record");

  for (let i = 0; i < s.dates.length; i++) {
    if (res.signalLong[i] && res.exitLevel[i] != null) {
      assert.ok(res.activeStop[i] != null && res.activeStop[i] >= res.exitLevel[i]);
    } else {
      assert.equal(res.activeStop[i], null);
    }
  }
});

test("turtleBreakoutRevelio adapts cleanly to daily OHLC bars without intraday day-trading cutoff", () => {
  const { turtleBreakoutRevelio } = loadTsModule("lib/indicators-turtle.ts");

  const dates = [];
  const opens = [];
  const highs = [];
  const lows = [];
  const closes = [];
  let price = 100;
  const start = Date.UTC(2024, 0, 2);
  for (let i = 0; i < 160; i++) {
    const dt = new Date(start + i * 86_400_000).toISOString().slice(0, 10);
    const o = price;
    const step = i < 40 ? 0.001 : i < 95 ? 0.012 : i < 130 ? -0.014 : 0.01;
    price = Number((price * (1 + step)).toFixed(4));
    dates.push(dt);
    opens.push(o);
    highs.push(Number((Math.max(o, price) * 1.008).toFixed(4)));
    lows.push(Number((Math.min(o, price) * 0.992).toFixed(4)));
    closes.push(price);
  }

  const res = turtleBreakoutRevelio(dates, opens, highs, lows, closes, {
    nEntry: 20,
    mExit: 10,
    atrLen: 20,
    atrMult: 2.0,
    dayTrading: true,
  });

  assert.equal(res.isIntraday, false);
  assert.ok(res.entryEvent.some(Boolean), "Expected breakout entry on daily uptrend");
  assert.ok(res.exitEvent.some(Boolean), "Expected exit on daily reversal");
  assert.equal(res.closeEvent.some(Boolean), false, "No 16:30 NY day-trading close on daily bars");
  assert.ok(res.trades.length >= 1, "Expected completed trade on daily series");
});

test("turtle_revelio is wired in indicator-params, zone fills, help guide and finance-tv-chart", () => {
  const paramsSrc = fs.readFileSync(path.join(frontendRoot, "lib/indicator-params.ts"), "utf8");
  const helpSrc = fs.readFileSync(path.join(frontendRoot, "lib/finance-technical-indicators-help.ts"), "utf8");
  const chartSrc = fs.readFileSync(path.join(frontendRoot, "components/finance-tv-chart.tsx"), "utf8");
  const fillSrc = fs.readFileSync(path.join(frontendRoot, "lib/chart-zone-fills.ts"), "utf8");

  assert.match(paramsSrc, /"turtle_revelio"/);
  assert.match(paramsSrc, /Turtle Breakout/);
  assert.match(helpSrc, /turtle_revelio:\s*\{/);
  assert.match(chartSrc, /"turtle_revelio"/);
  assert.match(fillSrc, /"turtle_revelio"/);
});
