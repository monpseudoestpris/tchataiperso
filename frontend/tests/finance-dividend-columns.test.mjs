import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function loadTsModule(path) {
  const source = ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exportsObj = {};
  const moduleObj = { exports: exportsObj };
  vm.runInThisContext(`(function(exports, require, module) { ${source}\n})`)(
    exportsObj,
    () => ({}),
    moduleObj,
  );
  return moduleObj.exports;
}

const {
  estimateAnnualDividendIncome,
  formatScreenerCellValue,
  shortColumnHeader,
} = loadTsModule("lib/finance-screener-columns.ts");

test("dividend column headers and rich badges format properly", () => {
  assert.equal(shortColumnHeader("div_tier"), "Statut Div.");
  assert.equal(shortColumnHeader("div_safety_score"), "Sûreté /100");
  assert.equal(shortColumnHeader("div_payments_per_year"), "Fréq.");

  const row = {
    symbol: "KO.US",
    dividend_yield_pct: 3.1,
    div_tier: 4,
    div_consecutive_growth_years: 62,
    div_safety_score: 84,
    div_payments_per_year: 12,
    div_ex_date: "2026-09-15",
  };

  assert.equal(formatScreenerCellValue(row, "div_tier").text, "👑 King");
  assert.equal(formatScreenerCellValue(row, "div_tier").tone, "badgePos");
  assert.equal(formatScreenerCellValue(row, "div_consecutive_growth_years").text, "62 ans");
  assert.equal(formatScreenerCellValue(row, "div_safety_score").text, "84/100");
  assert.equal(formatScreenerCellValue(row, "div_safety_score").tone, "badgePos");
  assert.equal(formatScreenerCellValue(row, "div_payments_per_year").text, "Mensuel");
  assert.equal(formatScreenerCellValue(row, "div_ex_date").text, "2026-09-15");
});

test("estimateAnnualDividendIncome computes annual and monthly passive income", () => {
  const res = estimateAnnualDividendIncome(12000, 5.0);
  assert.deepEqual(res, { annual: 600, monthly: 50 });
  assert.equal(estimateAnnualDividendIncome(0, 5.0), null);
  assert.equal(estimateAnnualDividendIncome(10000, null), null);
});
