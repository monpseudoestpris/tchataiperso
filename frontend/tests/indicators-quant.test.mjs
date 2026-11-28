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
const quant = loadTs("lib/indicators-quant.ts");
const indParams = loadTs("lib/indicator-params.ts");
const glossary = loadTs("lib/finance-glossary.ts");
const techHelp = loadTs("lib/finance-technical-indicators-help.ts");
const wlColumns = loadTs("lib/finance-watchlist-columns.ts");

function buildSteadyUptrendSeries(count = 360) {
  const dates = [];
  const opens = [];
  const highs = [];
  const lows = [];
  const closes = [];
  const volumes = [];
  const start = new Date(Date.UTC(2024, 0, 2));
  let price = 40;
  let dOffset = 0;
  for (let i = 0; i < count; i++) {
    let dt = new Date(start.getTime() + dOffset * 86_400_000);
    while (dt.getUTCDay() === 0 || dt.getUTCDay() === 6) {
      dOffset++;
      dt = new Date(start.getTime() + dOffset * 86_400_000);
    }
    dOffset++;
    const step = i % 5 === 0 ? -0.002 : 0.0045;
    const prev = price;
    price = Number((price * (1 + step)).toFixed(4));
    const tail = count - i;
    const amp = tail <= 10 ? 0.006 : tail <= 30 ? 0.016 : 0.03;
    dates.push(dt.toISOString().slice(0, 10));
    opens.push(prev);
    highs.push(Number((Math.max(prev, price) * (1 + amp * 0.5)).toFixed(4)));
    lows.push(Number((Math.min(prev, price) * (1 - amp * 0.5)).toFixed(4)));
    closes.push(price);
    volumes.push(i === count - 1 ? 320_000 : tail <= 5 ? 85_000 : 140_000);
  }
  return { dates, opens, highs, lows, closes, volumes };
}

test("weinsteinStages detects Stage 2 in steady uptrend and Stage 4 in sustained decline", () => {
  const up = buildSteadyUptrendSeries(360);
  const wUp = quant.weinsteinStages(up.dates, up.closes, 30, 0.35, true);
  assert.equal(wUp.ma.length, 360);
  assert.equal(wUp.stage[359], 2);
  assert.equal(wUp.regime[359], 1);

  const downCloses = up.closes.slice().reverse();
  const wDown = quant.weinsteinStages(up.dates, downCloses, 30, 0.35, true);
  assert.equal(wDown.stage[359], 4);
  assert.equal(wDown.regime[359], -1);
});

test("minerviniSepaOverlay, pivotAndCompressionMarkers and quant oscillators compute valid series", () => {
  const s = buildSteadyUptrendSeries(360);

  const sepa = quant.minerviniSepaOverlay(s.highs, s.lows, s.closes, 150);
  assert.equal(sepa.score7[359], 7);
  assert.equal(sepa.colors[359], "#10b981");

  const markers = quant.pivotAndCompressionMarkers(
    s.dates,
    s.opens,
    s.highs,
    s.lows,
    s.closes,
    s.volumes,
    { showPP: true, showEP: true, showVCP: true, showNR7: true },
  );
  assert.ok(markers.some(m => m.text === "PP"), "Expected at least one Pocket Pivot marker");

  const sqz = quant.ttmSqueeze(s.highs, s.lows, s.closes, 20, 2.0, 1.5);
  assert.ok(sqz.momentum[359] != null && sqz.momentum[359] > 0);
  assert.equal(typeof sqz.squeezeOn[359], "boolean");

  const mrs = quant.mansfieldRs(s.dates, s.closes, 52, 8.0);
  assert.ok(mrs[359] != null && mrs[359] > 0);

  const ar = quant.atrRatio(s.highs, s.lows, s.closes, 5, 60);
  assert.ok(ar[359] != null && ar[359] < 0.75);

  const fip = quant.frogInPanRolling(s.closes, 126);
  assert.ok(fip[359] != null && fip[359] < -0.2);

  const illiq = quant.amihudRolling(s.closes, s.volumes, 21);
  assert.ok(illiq[359] != null && illiq[359] > 0);
});

test("indicator-params exposes labels and definitions for all 8 new chart indicators", () => {
  const newKeys = [
    "weinstein",
    "minervini",
    "pivots",
    "ttm_squeeze",
    "mansfield",
    "atr_ratio",
    "frog_id",
    "amihud",
  ];
  for (const k of newKeys) {
    assert.equal(indParams.isConfigurableIndicator(k), true, `Missing param def for ${k}`);
    const lbl = indParams.formatIndicatorLabel(k, indParams.DEFAULT_INDICATOR_PARAMS);
    assert.ok(typeof lbl === "string" && lbl.length > 2);
  }
});

test("every chart, screener and watchlist technical indicator has a detailed Pourquoi/Comment/Interprétation guide", () => {
  const all29ChartKeys = [
    "sma20",
    "sma50",
    "sma200",
    "ema20",
    "ema50",
    "boll",
    "supertrend",
    "weinstein",
    "minervini",
    "pivots",
    "vwap",
    "sar",
    "volume",
    "rsi",
    "macd",
    "rex",
    "isopressure",
    "ttm_squeeze",
    "mansfield",
    "atr_ratio",
    "frog_id",
    "amihud",
    "stoch",
    "willr",
    "cci",
    "roc",
    "atr",
    "adx",
    "obv",
  ];

  for (const key of all29ChartKeys) {
    const term = glossary.findFinanceTerm(key);
    assert.ok(term, `Missing glossary definition for chart indicator '${key}'`);
    assert.ok(term.why && term.why.length >= 30, `Missing 'why' for '${key}'`);
    assert.ok(term.how && term.how.length >= 30, `Missing 'how' for '${key}'`);
    assert.ok(term.formula && term.formula.length >= 5, `Missing 'formula' for '${key}'`);
    assert.ok(term.interpretation && term.interpretation.length >= 30, `Missing 'interpretation' for '${key}'`);
    assert.ok(term.pitfalls && term.pitfalls.length >= 20, `Missing 'pitfalls' for '${key}'`);
  }

  const screenerTechKeys = [
    "sma150",
    "dist_sma50_pct",
    "dist_sma200_pct",
    "sma200_slope_20d_pct",
    "sma_golden_cross",
    "rsi_14",
    "macd_hist",
    "macd_cross",
    "boll_pct_b",
    "boll_width_pct",
    "boll_squeeze_6m",
    "ttm_squeeze_state",
    "atr_ratio_5_60",
    "adx_14",
    "dmi_plus",
    "dmi_minus",
    "dmi_bullish",
    "stoch_k",
    "atr_pct",
    "roc_12",
    "supertrend_dir",
    "rel_volume_20d",
    "zero_vol_days_pct",
    "amihud_illiq",
    "isopressure_raw",
    "isopressure_p5",
    "isopressure_p20",
    "isopressure_p50",
    "isopressure_p100",
    "isopressure_p200",
    "isopressure_20_50_diff",
    "isopressure_20_50_dir",
    "isopressure_20_50_cross",
    "isopressure_5_20_cross",
    "weinstein_stage",
    "mansfield_rs",
    "minervini_score",
    "minervini_7_rules",
    "vcp_detected",
    "nr7_inside_signal",
    "pocket_pivot_signal",
    "episodic_pivot_signal",
    "gap_open_pct",
    "frog_in_pan_id",
    "mom_12_1_pct",
    "mom_6_1_pct",
    "vol_36m_pct",
    "risk_adj_mom_score",
    "sue_score",
  ];

  for (const key of screenerTechKeys) {
    const term = glossary.findFinanceTerm(key);
    assert.ok(term, `Missing glossary definition for screener key '${key}'`);
    assert.ok(term.why && term.how && term.interpretation, `Incomplete guide for screener key '${key}'`);
  }

  for (const col of wlColumns.WATCHLIST_COLUMN_CATALOG) {
    if (col.category === "technical") {
      const resolved = wlColumns.WATCHLIST_COLUMN_BY_KEY.get(col.key);
      assert.ok(resolved?.termKey, `Watchlist technical column '${col.key}' lacks termKey`);
      const term = glossary.findFinanceTerm(resolved.termKey);
      assert.ok(term?.why && term?.how && term?.interpretation, `Watchlist column '${col.key}' lacks rich guide`);
    }
  }

  const customDef = techHelp.buildCustomIndicatorHelpDefinition({
    name: "Spread EMA 10/30",
    pane: "oscillator",
    formula: "ema(close, 10) - ema(close, 30)",
    guide_lines: [{ value: 0, label: "Équilibre" }],
  });
  assert.ok(customDef.why && customDef.how && customDef.interpretation.includes("Équilibre"));

  const cssSource = fs.readFileSync(
    path.resolve(process.cwd(), "components/finance-info-tip.module.css"),
    "utf8",
  );
  assert.equal(/transition\s*:\s*all\b/i.test(cssSource), false, "Forbidden transition: all found in module CSS");
});
