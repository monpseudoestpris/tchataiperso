import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import vm from "node:vm";
import ts from "typescript";

const nodeRequire = createRequire(import.meta.url);

function createTsLoader() {
  const cache = new Map();
  function loadTs(relPath) {
    const absPath = path.resolve(process.cwd(), relPath);
    if (cache.has(absPath)) return cache.get(absPath).exports;
    const source = fs.readFileSync(absPath, "utf8");
    const transpiled = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    });
    const mod = { exports: {} };
    cache.set(absPath, mod);
    const localRequire = spec => {
      if (spec.startsWith("./")) {
        const target = path.join(path.dirname(relPath), `${spec.slice(2)}.ts`);
        return loadTs(target);
      }
      return nodeRequire(spec);
    };
    vm.runInThisContext(
      `(function(module, exports, require) {\n${transpiled.outputText}\n})`,
      { filename: absPath },
    )(mod, mod.exports, localRequire);
    return mod.exports;
  }
  return loadTs;
}

const loadTs = createTsLoader();
const pro = loadTs("lib/indicators-pro.ts");
const indParams = loadTs("lib/indicator-params.ts");
const techHelp = loadTs("lib/finance-technical-indicators-help.ts");
const zoneFills = loadTs("lib/chart-zone-fills.ts");

function buildRegimeSeries(n = 420) {
  const highs = [];
  const lows = [];
  const closes = [];
  const volumes = [];
  let price = 100;
  for (let i = 0; i < n; i++) {
    let ret = 0.002;
    if (i >= 120 && i < 230) ret = -0.0045;
    else if (i >= 230 && i < 300) ret = ((i % 4) - 1.5) * 0.0012;
    else if (i >= 300) ret = 0.0055;
    const wave = Math.sin(i * 0.27) * 0.006;
    price = Number((price * Math.exp(ret + wave)).toFixed(6));
    const spread = i >= 230 && i < 300 ? 0.0025 : 0.011;
    highs.push(Number((price * (1 + spread)).toFixed(6)));
    lows.push(Number((price * (1 - spread)).toFixed(6)));
    closes.push(price);
    volumes.push(i % 7 === 0 ? 4200 : 1400 + (i % 5) * 180);
  }
  return { highs, lows, closes, volumes };
}

test("laguerreRsi computes bounded [0, 100] series and detects oversold/overbought crossings", () => {
  const s = buildRegimeSeries(420);
  const res = pro.laguerreRsi(s.closes, 0.2, 20, 80);

  assert.equal(res.larsi.length, 420);
  for (let i = 0; i < res.larsi.length; i++) {
    const v = res.larsi[i];
    assert.ok(v != null && v >= 0 && v <= 100, `LaRSI out of [0,100] at ${i}: ${v}`);
  }
  assert.ok(res.buy.some(Boolean), "Expected at least one Laguerre RSI buy signal");
  assert.ok(res.sell.some(Boolean), "Expected at least one Laguerre RSI sell signal");

  // Verify exact crossing semantics on every buy/sell bar
  for (let i = 1; i < 420; i++) {
    if (res.buy[i]) {
      assert.ok(res.larsi[i - 1] <= 20 && res.larsi[i] > 20);
    }
    if (res.sell[i]) {
      assert.ok(res.larsi[i - 1] >= 80 && res.larsi[i] < 80);
    }
  }
});

test("supertrendPlus applies EMA/volume filters and computes SL, TP1, TP2 levels on signals", () => {
  const s = buildRegimeSeries(420);
  const st = pro.supertrendPlus(s.highs, s.lows, s.closes, s.volumes, {
    atrPeriod: 10,
    multiplier: 3.0,
    emaPeriod: 200,
    useEmaFilter: true,
    useVolFilter: false,
    tp1Mult: 1.5,
    tp2Mult: 3.0,
  });

  assert.equal(st.supertrend.length, 420);
  assert.equal(st.supertrend[8], null, "Warm-up ATR(10) should be null before index 9");
  assert.ok(st.supertrend[9] != null && Number.isFinite(st.supertrend[9]));
  assert.equal(st.direction[419], 1, "Final strong uptrend should be bullish");

  let signalCount = 0;
  for (let i = 0; i < 420; i++) {
    if (st.buy[i]) {
      signalCount++;
      assert.ok(s.closes[i] > st.ema[i], "Buy signal must satisfy EMA filter");
      assert.ok(st.sl[i] === st.supertrend[i]);
      assert.ok(st.tp1[i] > s.closes[i] && st.tp2[i] > st.tp1[i]);
    }
    if (st.sell[i]) {
      signalCount++;
      assert.ok(s.closes[i] < st.ema[i], "Sell signal must satisfy EMA filter");
      assert.ok(st.sl[i] === st.supertrend[i]);
      assert.ok(st.tp1[i] < s.closes[i] && st.tp2[i] < st.tp1[i]);
    }
  }
  assert.ok(signalCount >= 1, "Expected at least one filtered SuperTrend+ signal");
});

test("waddahAttarExplosion computes trendUp/trendDown, explosion line, deadzone and signals", () => {
  const s = buildRegimeSeries(420);
  const wae = pro.waddahAttarExplosion(s.highs, s.lows, s.closes, {
    sensitivity: 150,
    fastLength: 20,
    slowLength: 40,
    channelLength: 20,
    mult: 2.0,
    deadzoneAtrLen: 100,
    deadzoneMult: 3.7,
  });

  assert.equal(wae.explosion[18], null);
  assert.ok(wae.explosion[19] != null && wae.explosion[19] >= 0);
  assert.equal(wae.deadzone[98], null);
  assert.ok(wae.deadzone[99] != null && wae.deadzone[99] > 0);
  assert.ok(wae.buy.some(Boolean) || wae.sell.some(Boolean), "Expected WAE explosive signal");

  for (let i = 1; i < 420; i++) {
    if (wae.buy[i]) {
      assert.ok(
        wae.trendUp[i] > wae.explosion[i] &&
          wae.trendUp[i] > wae.deadzone[i] &&
          wae.trendUp[i] > wae.trendUp[i - 1],
      );
    }
    if (wae.sell[i]) {
      assert.ok(
        wae.trendDown[i] > wae.explosion[i] &&
          wae.trendDown[i] > wae.deadzone[i] &&
          wae.trendDown[i] > wae.trendDown[i - 1],
      );
    }
  }
});

test("squeezeMomentumLazybear reproduces strict LazyBear vs standard BB mult and 4-color histogram", () => {
  const s = buildRegimeSeries(420);
  const strictRes = pro.squeezeMomentumLazybear(s.highs, s.lows, s.closes, {
    bbLength: 20,
    bbMult: 2.0,
    kcLength: 20,
    kcMult: 1.5,
    useTrueRange: true,
    strictLazybear: true,
  });
  const stdRes = pro.squeezeMomentumLazybear(s.highs, s.lows, s.closes, {
    bbLength: 20,
    bbMult: 2.0,
    kcLength: 20,
    kcMult: 1.5,
    useTrueRange: true,
    strictLazybear: false,
  });

  assert.equal(strictRes.val.length, 420);
  assert.ok(strictRes.val[419] != null && strictRes.val[419] > 0);
  assert.ok(strictRes.sqzOn.some(Boolean), "Expected squeeze-on bars during range compression");
  assert.ok(strictRes.sqzOff.some(Boolean), "Expected squeeze-off bars during trend expansion");
  assert.ok(strictRes.buy.some(Boolean), "Expected bullish squeeze momentum signal");
  assert.ok(
    strictRes.sqzOn.filter(Boolean).length >= stdRes.sqzOn.filter(Boolean).length,
    "Strict LazyBear (1.5σ) should compress at least as often as 2.0σ BB",
  );
  for (const c of strictRes.bcolor) {
    assert.ok(["lime", "green", "red", "maroon"].includes(c));
  }
  for (const c of strictRes.scolor) {
    assert.ok(["blue", "black", "gray"].includes(c));
  }
});

test("buildConfluenceSignals combines all 4 indicators cleanly and handles empty input safely", () => {
  const s = buildRegimeSeries(420);
  const conf = pro.buildConfluenceSignals(s.highs, s.lows, s.closes, s.volumes);
  assert.equal(conf.confluenceLong.length, 420);
  assert.equal(conf.confluenceShort.length, 420);

  const empty = pro.buildConfluenceSignals([], [], [], []);
  assert.equal(empty.larsi.larsi.length, 0);
  assert.equal(empty.st.supertrend.length, 0);
  assert.equal(empty.wae.explosion.length, 0);
  assert.equal(empty.sqz.val.length, 0);
});

test("all 4 pro indicators are registered in params, labels, zone fills and pedagogical glossary", () => {
  const keys = ["supertrend_plus", "laguerre_rsi", "wae", "sqzmom_lb"];
  for (const key of keys) {
    assert.ok(indParams.DEFAULT_INDICATOR_PARAMS[key], `Missing default params for ${key}`);
    assert.ok(indParams.INDICATOR_PARAM_DEFS[key], `Missing param defs for ${key}`);
    assert.ok(
      indParams.formatIndicatorLabel(key, indParams.DEFAULT_INDICATOR_PARAMS).length > 0,
      `Missing label for ${key}`,
    );
    assert.ok(
      techHelp.TECHNICAL_INDICATORS_GLOSSARY[key]?.title,
      `Missing pedagogical help entry for ${key}`,
    );
    assert.ok(
      zoneFills.getFillReferenceOptions(key).length > 0,
      `Missing fill reference options for ${key}`,
    );
  }
});
