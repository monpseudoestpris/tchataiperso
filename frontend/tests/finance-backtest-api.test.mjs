import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const FRONTEND_DIR = path.resolve(import.meta.dirname, "..");

function loadBacktestApiModule() {
  const filePath = path.resolve(FRONTEND_DIR, "lib/finance-backtest-api.ts");
  const source = fs.readFileSync(filePath, "utf8");
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const mod = { exports: {} };
  const fakeRequire = spec => {
    if (spec === "./api-client") return { api: async () => ({}) };
    return {};
  };
  vm.runInThisContext(
    `(function(require, module, exports) {\n${transpiled.outputText}\n})`,
    { filename: filePath },
  )(fakeRequire, mod, mod.exports);
  return mod.exports;
}

test("Backtest preset merge, chat summary and modern-ui CSS invariants", () => {
  const {
    REBALANCE_FREQ_OPTIONS,
    createDefaultStrategyConfig,
    mergePresetIntoConfig,
    buildBacktestChatSummaryMarkdown,
  } = loadBacktestApiModule();

  const def = createDefaultStrategyConfig();
  assert.equal(def.mode, "hybrid");
  assert.equal(def.rebalance_freq, "quarterly");
  assert.equal(def.max_positions_mode, "capped");
  assert.equal(def.allocation_mode, "fixed_slots");
  assert.ok(REBALANCE_FREQ_OPTIONS.some(o => o.value === "daily"));
  assert.ok(REBALANCE_FREQ_OPTIONS.some(o => o.value === "monthly"));
  assert.ok(REBALANCE_FREQ_OPTIONS.some(o => o.value === "quarterly"));

  const merged = mergePresetIntoConfig({
    mode: "technical",
    entry_rules: [{ left: "isopressure_p20", op: "crosses_above", right_field: "isopressure_p50" }],
    risk: { stop_loss_pct: 9 },
  });
  assert.equal(merged.mode, "technical");
  assert.equal(merged.rebalance_freq, "monthly");
  assert.equal(merged.max_positions_mode, "capped");
  assert.equal(merged.allocation_mode, "fixed_slots");
  assert.equal(merged.ranking_field, "mom_12_1_pct");
  assert.equal(merged.fundamental_rules.length, 0);
  assert.equal(merged.entry_rules.length, 1);
  assert.equal(merged.risk.stop_loss_pct, 9);

  const md = buildBacktestChatSummaryMarkdown("Test IsoPressure", {
    engine_used: "vectorbtpro-2026.10.5",
    mode: "technical",
    universe_label: "Titre · AI.PA",
    start_date: "2021-01-01",
    end_date: "2026-01-01",
    bars_tested: 1260,
    symbols_tested: ["AI.PA"],
    symbols_count: 1,
    execution_timing: "next_open",
    fees_bps: 10,
    slippage_bps: 5,
    summary: {
      initial_capital: 10000,
      final_equity: 15420,
      total_return_pct: 54.2,
      cagr_pct: 9.05,
      benchmark_return_pct: 38.1,
      benchmark_cagr_pct: 6.67,
      alpha_pct: 2.38,
      beta: 0.82,
      volatility_pct: 14.5,
      sharpe_ratio: 0.92,
      sortino_ratio: 1.31,
      calmar_ratio: 0.75,
      max_drawdown_pct: 12.1,
      max_drawdown_days: 95,
      total_trades: 14,
      open_positions: 1,
      win_rate_pct: 64.3,
      profit_factor: 2.15,
      avg_win_pct: 8.4,
      avg_loss_pct: -3.9,
      expectancy_pct: 4.0,
      exposure_pct: 61.2,
      turnover_annual_pct: 85.0,
      total_fees: 42.5,
      years_tested: 5.0,
    },
    equity_curve: [],
    monthly_returns: [],
    trades: [],
    rebalance_log: [],
    normalized_config: merged,
  });
  assert.match(md, /vectorbtpro-2026\.10\.5/);
  assert.match(md, /Sharpe \*\*0\.92\*\*/);

  const css = fs.readFileSync(
    path.resolve(FRONTEND_DIR, "components/finance-backtest-panel.module.css"),
    "utf8",
  );
  assert.match(css, /tabular-nums/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
  assert.doesNotMatch(css, /transition:\s*all/);

  const chartsTsx = fs.readFileSync(
    path.resolve(FRONTEND_DIR, "components/finance-backtest-charts.tsx"),
    "utf8",
  );
  assert.match(chartsTsx, /subscribeVisibleLogicalRangeChange/);
  assert.match(chartsTsx, /subscribeCrosshairMove/);
  assert.match(chartsTsx, /setShowBenchmark/);
  assert.match(chartsTsx, /setShowCriteriaPanes/);
  assert.match(chartsTsx, /LivePortfolioCompositionBar/);

  const compTsx = fs.readFileSync(
    path.resolve(FRONTEND_DIR, "components/finance-backtest-composition.tsx"),
    "utf8",
  );
  assert.match(compTsx, /PortfolioSizingControls/);
  assert.match(compTsx, /PortfolioCompositionHistoryTab/);
  assert.match(compTsx, /fixed_slots/);
  assert.match(compTsx, /all_eligible/);
});
