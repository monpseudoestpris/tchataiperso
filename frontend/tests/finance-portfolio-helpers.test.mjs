import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function loadTsModule(path) {
  const source = ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: {
      target: ts.ScriptTarget.ES2020,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText;
  const exportsObj = {};
  const moduleObj = { exports: exportsObj };
  vm.runInThisContext(`(function(exports, require, module) { ${source}\n})`)(
    exportsObj,
    modName =>
      modName === "react"
        ? { useCallback: fn => fn, useMemo: fn => fn(), useState: v => [typeof v === "function" ? v() : v, () => {}] }
        : modName === "react/jsx-runtime"
          ? { jsx: () => null, jsxs: () => null, Fragment: "Fragment" }
          : ({}),
    moduleObj,
  );
  return moduleObj.exports;
}

const { formatRebalancingCsv, parseFrenchNumber } = loadTsModule("lib/finance-portfolio-api.ts");

test("parseFrenchNumber normalizes spaces and French decimal commas", () => {
  assert.equal(parseFrenchNumber("12,45"), 12.45);
  assert.equal(parseFrenchNumber("1 250,5"), 1250.5);
  assert.equal(parseFrenchNumber("0.5"), 0.5);
  assert.equal(parseFrenchNumber(""), null);
  assert.equal(parseFrenchNumber("abc"), null);
});

test("formatRebalancingCsv exports clean semicolon CSV for portfolio rebalancing", () => {
  const csv = formatRebalancingCsv("HRP", [
    {
      symbol: "AI.PA",
      name: "Air Liquide",
      current_weight_pct: 40,
      target_weight_pct: 52.5,
      delta_weight_pct: 12.5,
      delta_eur: 1250,
      risk_contribution_pct: 33.3,
    },
  ]);
  const lines = csv.split("\n");
  assert.equal(lines.length, 2);
  assert.ok(lines[0].includes("Action_EUR"));
  assert.ok(lines[1].startsWith("HRP;AI.PA;Air Liquide;40.00;52.50;12.50;1250.00;33.30"));
});

test("CSS modules obey modern-ui motion and tabular-nums discipline", () => {
  for (const cssPath of [
    "components/finance-dividends-panel.module.css",
    "components/finance-portfolio-panel.module.css",
    "components/finance-portfolio-optimizer.module.css",
  ]) {
    const css = readFileSync(cssPath, "utf8");
    assert.ok(css.includes("tabular-nums"), `${cssPath} should enforce tabular-nums`);
    assert.ok(css.includes("prefers-reduced-motion"), `${cssPath} should honor prefers-reduced-motion`);
    assert.ok(!css.includes("transition: all"), `${cssPath} must never use transition: all`);
  }
});


test("computeInstantAllocationPreview calculates deployed cash and added annual/monthly dividends", () => {
  const { computeInstantAllocationPreview } = loadTsModule("lib/finance-portfolio-api.ts");
  const preview = computeInstantAllocationPreview(
    { "TTE.PA": 2000, "SAN.PA": 1500 },
    {
      "TTE.PA": { dividend_yield_pct: 5.0, price_eur: 60 },
      "SAN.PA": { dividend_yield_pct: 4.0, price_eur: 100 },
    },
  );
  assert.equal(preview.totalDeployedEur, 3500);
  assert.equal(preview.addedAnnualDivEur, 160);
  assert.equal(preview.addedMonthlyDivEur, 13.33);

  const advisorCss = readFileSync("components/finance-portfolio-advisor.module.css", "utf8");
  assert.ok(advisorCss.includes("tabular-nums"));
  assert.ok(advisorCss.includes("prefers-reduced-motion"));
  assert.ok(!advisorCss.includes("transition: all"));
});


test("rebalancePercentageMap normalizes weights to 100% and builder CSS obeys modern-ui", () => {
  const { rebalancePercentageMap, computeInstantAllocationPreview } = loadTsModule("lib/finance-portfolio-api.ts");
  const norm = rebalancePercentageMap({ Technology: 30, Healthcare: 20, Energy: 0 });
  assert.equal(norm.Technology, 60);
  assert.equal(norm.Healthcare, 40);
  assert.equal(norm.Energy, 0);

  const preview = computeInstantAllocationPreview(
    { "TTE.PA": 1000, "SAN.PA": 1000 },
    {
      "TTE.PA": { dividend_yield_pct: 5, price_eur: 60, sector: "Energy" },
      "SAN.PA": { dividend_yield_pct: 4, price_eur: 100, sector: "Healthcare" },
    },
  );
  assert.equal(preview.sectorBreakdown.length, 2);

  const builderCss = readFileSync("components/finance-portfolio-builder.module.css", "utf8");
  assert.ok(builderCss.includes("tabular-nums"));
  assert.ok(builderCss.includes("prefers-reduced-motion"));
  assert.ok(!builderCss.includes("transition: all"));
});


test("reorderColumnList, sortRowsNullLast and glossary definitions cover all Finance table columns", () => {
  const { reconcileColumnOrder, reorderColumnList, sortRowsNullLast } = loadTsModule(
    "components/finance-reorderable-th.tsx",
  );
  assert.deepEqual(
    reorderColumnList(["asset", "value_eur", "div_safety_score", "ex_div"], "div_safety_score", "value_eur"),
    ["asset", "div_safety_score", "value_eur", "ex_div"],
  );
  assert.deepEqual(
    reconcileColumnOrder(["div_safety_score", "asset"], ["asset", "value_eur", "div_safety_score"]),
    ["div_safety_score", "asset", "value_eur"],
  );

  const sample = [
    { id: "A", safety: null },
    { id: "B", safety: 84 },
    { id: "C", safety: 62 },
  ];
  const desc = sortRowsNullLast(sample, "safety", "desc", { safety: r => r.safety });
  assert.deepEqual(desc.map(x => x.id), ["B", "C", "A"]);
  const asc = sortRowsNullLast(sample, "safety", "asc", { safety: r => r.safety });
  assert.deepEqual(asc.map(x => x.id), ["C", "B", "A"]);

  const thCss = readFileSync("components/finance-reorderable-th.module.css", "utf8");
  assert.ok(thCss.includes("prefers-reduced-motion"));
  assert.ok(!thCss.includes("transition: all"));

  const glossarySrc = readFileSync("lib/finance-glossary.ts", "utf8");
  for (const term of [
    "div_safety_score",
    "div_consecutive_growth_years",
    "yield_on_cost_pct",
    "chowder_score",
    "fcf_payout_pct",
    "shareholder_yield_pct",
    "effective_n",
    "risk_contribution_pct",
  ]) {
    assert.ok(glossarySrc.includes(term), `finance-glossary.ts must define ${term}`);
  }
});
