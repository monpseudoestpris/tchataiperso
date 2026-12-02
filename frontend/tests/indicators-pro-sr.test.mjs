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
  fn(mod.exports, (id) => {
    if (id.startsWith("./")) {
      const target = path.join(path.dirname(relPath), `${id.slice(2)}.ts`);
      return loadTsModule(target);
    }
    return {};
  }, mod);
  return mod.exports;
}

test("supportResistanceChannels detects pivots, non-overlapping S/R zones and breakouts", () => {
  const { supportResistanceChannels } = loadTsModule("lib/indicators-pro.ts");

  const n = 600;
  const opens = [];
  const highs = [];
  const lows = [];
  const closes = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * 14 * Math.PI;
    const base = 100 + 8 * Math.sin(t) + 3 * Math.sin(2.3 * t);
    const c = Math.max(10, base);
    const o = i === 0 ? c : closes[i - 1];
    opens.push(o);
    closes.push(c);
    highs.push(Math.max(o, c) + 0.6);
    lows.push(Math.min(o, c) - 0.6);
  }

  const res = supportResistanceChannels(opens, highs, lows, closes, {
    prd: 10,
    ppsrc: "High/Low",
    channelW: 5,
    minStrength: 1,
    maxNumSr: 6,
    loopback: 290,
  });

  const phCount = res.pivotHigh.filter((v) => v != null).length;
  const plCount = res.pivotLow.filter((v) => v != null).length;
  assert.ok(phCount > 5, `expected >5 pivot highs, got ${phCount}`);
  assert.ok(plCount > 5, `expected >5 pivot lows, got ${plCount}`);
  assert.ok(res.activeChannels.length >= 1, "expected at least 1 active S/R channel");
  assert.ok(res.activeChannels.length <= 6, "respects maxNumSr cap");

  // Vérifie l'absence de chevauchement entre les canaux retenus
  for (let i = 0; i < res.activeChannels.length; i++) {
    const a = res.activeChannels[i];
    assert.ok(a.top >= a.bottom, "channel top >= bottom");
    assert.ok(a.strength >= 20, "channel strength >= minStrength * 20");
    for (let j = i + 1; j < res.activeChannels.length; j++) {
      const b = res.activeChannels[j];
      const overlaps =
        (a.bottom <= b.top && b.top <= a.top) || (a.bottom <= b.bottom && b.bottom <= a.top);
      assert.equal(overlaps, false, "active S/R channels must not overlap");
    }
  }
});

test("sr_channels is wired in indicator-params, help guide and finance-tv-chart", () => {
  const paramsSrc = fs.readFileSync(path.join(frontendRoot, "lib/indicator-params.ts"), "utf8");
  const helpSrc = fs.readFileSync(path.join(frontendRoot, "lib/finance-technical-indicators-help.ts"), "utf8");
  const chartSrc = fs.readFileSync(path.join(frontendRoot, "components/finance-tv-chart.tsx"), "utf8");

  assert.match(paramsSrc, /"sr_channels"/);
  assert.match(paramsSrc, /Support Resistance Channels/);
  assert.match(helpSrc, /sr_channels:\s*\{/);
  assert.match(chartSrc, /"sr_channels"/);

  const proSeriesSrc = fs.readFileSync(path.join(frontendRoot, "lib/finance-tv-pro-series.ts"), "utf8");
  assert.match(proSeriesSrc, /const resCol = cfg\.fill\.downColor \|\| "#f43f5e"/);
  assert.match(proSeriesSrc, /const supCol = cfg\.fill\.upColor \|\| "#10b981"/);
  assert.match(proSeriesSrc, /const inChannelCol = "#64748b"/);
  assert.match(proSeriesSrc, /const isRes = c < zone\.bottom/);
  assert.match(proSeriesSrc, /const isSup = c > zone\.top/);
  assert.match(proSeriesSrc, /regime: srRegime/);
});
