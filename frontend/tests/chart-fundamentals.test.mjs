import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, "..");

function loadTsModule(relPath, mocks = {}) {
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
  const customRequire = spec => {
    if (spec in mocks) return mocks[spec];
    if (spec.startsWith("./")) {
      const target = path.join(path.dirname(relPath), `${spec.slice(2)}.ts`);
      return loadTsModule(target, mocks);
    }
    throw new Error(`Unexpected require in test: ${spec}`);
  };
  const fn = new Function("require", "module", "exports", outputText);
  fn(customRequire, mod, mod.exports);
  return mod.exports;
}

const cf = loadTsModule("lib/chart-fundamentals.ts");

function makeStatements() {
  return {
    symbol: "TEST.US",
    currency: "USD",
    annual: {
      dates: ["2021-12-31", "2022-12-31", "2023-12-31", "2024-12-31"],
      income: [
        { key: "TotalRevenue", label: "CA", values: [100e9, 120e9, 132e9, 158.4e9] },
        { key: "NetIncome", label: "RN", values: [10e9, 12e9, 15e9, 18e9] },
        { key: "DilutedEPS", label: "BPA", values: [2.0, 2.4, 3.0, 3.6] },
        { key: "DilutedAverageShares", label: "Actions", values: [5e9, 5e9, 5e9, 5e9] },
      ],
      balance: [
        { key: "CashAndCashEquivalents", label: "Cash", values: [20e9, 25e9, 30e9, 35e9] },
        { key: "CommonStockSharesOutstanding", label: "Actions", values: [5e9, 5e9, 5e9, 5e9] },
      ],
      cashflow: [
        { key: "OperatingCashFlow", label: "OCF", values: [18e9, 22e9, 25e9, 30e9] },
        { key: "CapitalExpenditure", label: "CAPEX", values: [-3e9, -4e9, -5e9, -6e9] },
      ],
      ratios: [
        { key: "operating_margin", label: "Marge opé", values: [20, 21, 22.5, 24], format: "pct" },
      ],
    },
    quarterly: {
      dates: [
        "2023-03-31",
        "2023-06-30",
        "2023-09-30",
        "2023-12-31",
        "2024-03-31",
        "2024-06-30",
        "2024-09-30",
        "2024-12-31",
      ],
      income: [
        { key: "TotalRevenue", label: "CA", values: [30e9, 32e9, 34e9, 36e9, 36e9, 38.4e9, 40.8e9, 43.2e9] },
        { key: "DilutedEPS", label: "BPA", values: [0.7, 0.75, 0.75, 0.8, 0.85, 0.9, 0.9, 0.95] },
      ],
      balance: [
        { key: "CashAndCashEquivalents", label: "Cash", values: [26e9, 27e9, 28e9, 30e9, 31e9, 32e9, 33e9, 35e9] },
        { key: "CommonStockSharesOutstanding", label: "Actions", values: [5e9, 5e9, 5e9, 5e9, 5e9, 5e9, 5e9, 5e9] },
      ],
      cashflow: [],
      ratios: [],
    },
    earnings_history: [
      {
        date: "2024-09-30",
        report_date: "2024-10-28",
        currency: "USD",
        eps_actual: 0.9,
        eps_estimate: 0.85,
        eps_difference: 0.05,
        surprise_pct: 5.88,
      },
      {
        date: "2024-12-31",
        report_date: "2025-01-29",
        currency: "USD",
        eps_actual: 0.92,
        eps_estimate: 0.95,
        eps_difference: -0.03,
        surprise_pct: -3.16,
      },
    ],
  };
}

function makeBars(dates, closes) {
  return dates.map((date, i) => ({
    date,
    open: closes[i],
    high: closes[i] * 1.01,
    low: closes[i] * 0.99,
    close: closes[i],
    volume: 1_000_000,
  }));
}

test("extractFundamentalPoints computes annual YoY % accurately and derives FCF fallback", () => {
  const stmts = makeStatements();
  const rev = cf.extractFundamentalPoints(stmts, "TotalRevenue", "annual");
  assert.equal(rev.effectivePeriod, "annual");
  assert.equal(rev.points.length, 4);
  assert.equal(rev.points[0].yoyPct, null);
  assert.equal(rev.points[1].yoyPct, 20);
  assert.equal(rev.points[2].yoyPct, 10);
  assert.equal(rev.points[3].yoyPct, 20);

  // FreeCashFlow n'est pas fourni directement -> dérivé de OCF - |CAPEX|
  const fcf = cf.extractFundamentalPoints(stmts, "FreeCashFlow", "annual");
  assert.equal(fcf.points.length, 4);
  assert.equal(fcf.points[0].value, 15e9);
  assert.equal(fcf.points[3].value, 24e9);
});

test("extractFundamentalPoints computes 4Q rolling TTM and quarterly YoY %", () => {
  const stmts = makeStatements();
  const ttm = cf.extractFundamentalPoints(stmts, "TotalRevenue", "ttm");
  assert.equal(ttm.effectivePeriod, "ttm");
  assert.equal(ttm.points.length, 5); // 8 trimestres -> 5 fenêtres TTM
  assert.equal(ttm.points[0].date, "2023-12-31");
  assert.equal(ttm.points[0].value, 132e9);
  assert.equal(ttm.points[4].date, "2024-12-31");
  assert.equal(ttm.points[4].value, 158.4e9);
  assert.equal(ttm.points[4].yoyPct, 20);

  // Stock de bilan en TTM garde la valeur instantanée (pas de somme 4Q)
  const cashTtm = cf.extractFundamentalPoints(stmts, "CashAndCashEquivalents", "ttm");
  assert.equal(cashTtm.effectivePeriod, "quarterly");
  assert.equal(cashTtm.points[cashTtm.points.length - 1].value, 35e9);
});

test("extractFundamentalPoints handles semi-annual European companies for TTM and falls back to annual when quarterly is empty", () => {
  const euroStmts = {
    symbol: "MC.PA",
    currency: "EUR",
    annual: {
      dates: ["2023-12-31", "2024-12-31"],
      income: [{ key: "TotalRevenue", label: "CA", values: [80e9, 86e9] }],
      balance: [],
      cashflow: [],
      ratios: [],
    },
    quarterly: {
      dates: ["2023-06-30", "2023-12-31", "2024-06-30", "2024-12-31"],
      income: [{ key: "TotalRevenue", label: "CA", values: [39e9, 41e9, 42e9, 44e9] }],
      balance: [],
      cashflow: [],
      ratios: [],
    },
  };
  const semiTtm = cf.extractFundamentalPoints(euroStmts, "TotalRevenue", "ttm");
  assert.equal(semiTtm.effectivePeriod, "ttm");
  assert.equal(semiTtm.points.length, 3); // 2S glissant
  assert.equal(semiTtm.points[0].value, 80e9);
  assert.equal(semiTtm.points[2].value, 86e9);

  // Fallback annuel si quarterly vide
  const noQ = { ...euroStmts, quarterly: { dates: [], income: [], balance: [], cashflow: [], ratios: [] } };
  const fb = cf.extractFundamentalPoints(noQ, "TotalRevenue", "quarterly");
  assert.equal(fb.effectivePeriod, "annual");
  assert.equal(fb.points.length, 2);
});

test("computeDynamicValuationSeries calculates point-in-time P/E and P/S without look-ahead bias", () => {
  const stmts = makeStatements();
  const bars = makeBars(
    ["2022-06-15", "2023-06-15", "2024-06-15", "2025-02-10"],
    [40, 48, 60, 72],
  );
  const peConfig = {
    metricId: "val_pe",
    period: "annual",
    displayMode: "value",
    placement: "pane",
    color: "#f59e0b",
  };
  const res = cf.projectFundamentalSeriesToBars(bars, stmts, peConfig, "day");
  assert.ok(res);
  assert.equal(res.stepPoints.length, 4);
  // 2022-06-15 utilise FY 2021 EPS=2.0 -> 40/2 = 20x
  assert.equal(res.stepPoints[0].value, 20);
  assert.equal(res.stepPoints[0].fiscalDate, "2021-12-31");
  // 2023-06-15 utilise FY 2022 EPS=2.4 -> 48/2.4 = 20x
  assert.equal(res.stepPoints[1].value, 20);
  // 2025-02-10 utilise FY 2024 EPS=3.6 -> 72/3.6 = 20x
  assert.equal(res.stepPoints[3].value, 20);
});

test("projectFundamentalSeriesToBars computes window summary (totalChangePct & CAGR) and projects discrete bars", () => {
  const stmts = makeStatements();
  const bars = makeBars(
    ["2021-12-30", "2022-12-30", "2023-12-29", "2024-12-31"],
    [100, 110, 120, 130],
  );
  const config = {
    metricId: "TotalRevenue",
    period: "annual",
    displayMode: "combined",
    placement: "pane",
    color: "#3b82f6",
  };
  const projected = cf.projectFundamentalSeriesToBars(bars, stmts, config, "day");
  assert.ok(projected);
  assert.equal(projected.discretePoints.length, 4);
  assert.equal(projected.stepPoints.length, 3); // 2021-12-30 est avant 2021-12-31
  assert.equal(projected.summary.totalChangePct, 58.4);
  assert.ok(projected.summary.cagrPct != null && projected.summary.cagrPct > 16 && projected.summary.cagrPct < 17);
  assert.equal(projected.summary.latestYoyPct, 20);
});

test("projectEarningsSurprisesToBars maps report dates to trading bars and normalizeFundamentalConfigs sanitizes invalid storage", () => {
  const stmts = makeStatements();
  const bars = makeBars(
    ["2024-10-25", "2024-10-28", "2025-01-29", "2025-01-30"],
    [100, 105, 110, 108],
  );
  const surprises = cf.projectEarningsSurprisesToBars(bars, stmts.earnings_history, "day", "USD");
  assert.equal(surprises.length, 2);
  assert.equal(surprises[0].barDate, "2024-10-28");
  assert.equal(surprises[0].surprisePct, 5.88);
  assert.equal(surprises[1].barDate, "2025-01-29");
  assert.equal(surprises[1].surprisePct, -3.16);

  const normalized = cf.normalizeFundamentalConfigs([
    { metricId: "TotalRevenue", period: "ttm", displayMode: "yoy", placement: "overlay", color: "#3b82f6" },
    { metricId: "TotalRevenue", period: "annual", displayMode: "value", placement: "pane", color: "#000000" }, // duplicate
    { metricId: "unknown_metric", period: "annual", displayMode: "value", placement: "pane", color: "#3b82f6" },
    { metricId: "earnings_surprise", period: "annual", displayMode: "yoy", placement: "overlay", color: "invalid" },
  ]);
  assert.equal(normalized.length, 2);
  assert.equal(normalized[0].metricId, "TotalRevenue");
  assert.equal(normalized[0].placement, "overlay");
  assert.equal(normalized[1].metricId, "earnings_surprise");
  assert.equal(normalized[1].displayMode, "value"); // earnings doesn't support yoy
  assert.equal(normalized[1].placement, "pane"); // earnings forced to pane
});

test("projectAnnualComputedSeriesToBars computes intrinsic valuations with margin of safety % and historical scores with fallback aliases", () => {
  const annualHistory = {
    symbol: "AAPL.US",
    currency: "USD",
    rows: [
      {
        fiscal_year: "2023",
        period_date: "2023-09-30",
        ref_price: 170,
        scores: { piotroski_f: 7, us_uncle_stock_score: 71.5 },
        intrinsic: { iv_buffett: 200, iv_lynch: 180 },
      },
      {
        fiscal_year: "2024",
        period_date: "2024-09-28",
        ref_price: 220,
        scores: { us_piotroski_f_score: 8, us_uncle_stock_score: 76.0 },
        intrinsic: { iv_buffett: 250, iv_lynch: 240 },
      },
    ],
  };

  const bars = makeBars(["2023-11-15", "2024-11-15"], [160, 200]);

  // Buffett : 2023 IV=200 vs close=160 -> Décote +20% ; 2024 IV=250 vs close=200 -> Décote +20%
  const buffettCfg = cf.createDefaultFundamentalConfig("iv_buffett", []);
  assert.equal(buffettCfg.placement, "overlay");
  const buffettProj = cf.projectAnnualComputedSeriesToBars(bars, annualHistory, buffettCfg);
  assert.ok(buffettProj);
  assert.equal(buffettProj.stepPoints.length, 2);
  assert.equal(buffettProj.stepPoints[0].value, 200);
  assert.equal(buffettProj.stepPoints[0].marginOfSafetyPct, 20);
  assert.equal(buffettProj.stepPoints[1].value, 250);
  assert.equal(buffettProj.stepPoints[1].marginOfSafetyPct, 20);
  assert.equal(buffettProj.stepPoints[1].yoyPct, 25);
  assert.equal(buffettProj.summary.latestMarginOfSafetyPct, 20);

  // Piotroski F : utilise alias fallback piotroski_f en 2023 et us_piotroski_f_score en 2024
  const pioCfg = cf.createDefaultFundamentalConfig("us_piotroski_f_score", []);
  assert.equal(pioCfg.placement, "pane");
  const pioProj = cf.projectAnnualComputedSeriesToBars(bars, annualHistory, pioCfg);
  assert.ok(pioProj);
  assert.equal(pioProj.stepPoints[0].value, 7);
  assert.equal(pioProj.stepPoints[1].value, 8);
  assert.equal(cf.formatFundamentalValue(8, "score", "USD", 9), "8/9");

  // Normalisation : margin_of_safety force placement = "pane" sur intrinsic, rejeté sur score
  const norm = cf.normalizeFundamentalConfigs([
    { metricId: "iv_lynch", period: "ttm", displayMode: "margin_of_safety", placement: "overlay", color: "#8b5cf6" },
    { metricId: "us_piotroski_f_score", period: "quarterly", displayMode: "margin_of_safety", placement: "overlay", color: "#14b8a6" },
  ]);
  assert.equal(norm[0].period, "annual");
  assert.equal(norm[0].displayMode, "margin_of_safety");
  assert.equal(norm[0].placement, "pane");
  assert.equal(norm[1].displayMode, "value");

  // VI Moyenne Pondérée Uncle Stock : calcul de repli exact sur les poids officiels (incluant ref_price poids 1)
  const usHistory = {
    symbol: "US.TEST",
    currency: "USD",
    rows: [
      {
        fiscal_year: "2024",
        period_date: "2024-12-31",
        ref_price: 100, // weight 1
        scores: {},
        intrinsic: {
          iv_dcf_fcf: 200, // weight 5 -> 1000
          iv_buffett: 150, // weight 4 -> 600
          iv_lynch: 250,   // weight 2 -> 500
        }, // total = 2200 / 12 = 183.33
      },
    ],
  };
  const usCfg = cf.createDefaultFundamentalConfig("iv_summary_unclestock", []);
  assert.equal(usCfg.placement, "overlay");
  const usProj = cf.projectAnnualComputedSeriesToBars(
    makeBars(["2025-01-10"], [150]),
    usHistory,
    usCfg,
  );
  assert.ok(usProj);
  assert.equal(usProj.stepPoints[0].value, 183.33);

  // Palier TTM courant + bornes MoS [-900 %, +99.9 %] (ex. DCF 0% à 22.47 € face à un cours de 192.96 € -> -758.7 %)
  const ttmHistory = {
    symbol: "AI.PA",
    currency: "EUR",
    rows: [
      {
        fiscal_year: "2025",
        period_date: "2025-12-31",
        ref_price: 155,
        scores: {},
        intrinsic: { iv_dcf_fcf_no_growth: 59.4, iv_summary_unclestock: 105.0 },
      },
      {
        fiscal_year: "TTM",
        period_date: "2026-06-30",
        ref_price: 192.96,
        scores: {},
        intrinsic: { iv_dcf_fcf_no_growth: 22.47, iv_summary_unclestock: 86.24 },
      },
    ],
  };
  const ngCfg = cf.createDefaultFundamentalConfig("iv_dcf_fcf_no_growth", []);
  const ngProj = cf.projectAnnualComputedSeriesToBars(
    makeBars(["2026-03-15", "2026-09-15", "2026-12-09"], [160, 180, 192.96]),
    ttmHistory,
    ngCfg,
  );
  assert.ok(ngProj);
  assert.equal(ngProj.stepPoints[0].value, 59.4);
  assert.equal(ngProj.stepPoints[0].periodLabel, "FY 2025");
  assert.equal(ngProj.stepPoints[2].value, 22.47);
  assert.equal(ngProj.stepPoints[2].periodLabel, "TTM 2026 T2");
  assert.equal(ngProj.stepPoints[2].marginOfSafetyPct, -758.7);
  assert.equal(ngProj.summary.lastValue, 22.47);
  assert.equal(ngProj.summary.latestMarginOfSafetyPct, -758.7);
});
