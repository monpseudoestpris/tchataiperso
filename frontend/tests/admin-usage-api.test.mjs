import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import vm from "node:vm";

const source = ts.transpileModule(readFileSync("lib/admin-usage-api.ts", "utf8"), {
  compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
}).outputText;

const mod = {};
const fakeRequire = id => {
  if (id === "./api") return { api: () => Promise.resolve(null) };
  throw new Error(`Unexpected require: ${id}`);
};
vm.runInThisContext(`(function(exports, require) { ${source}\n})`)(mod, fakeRequire);

const {
  buildAdminUsageCsvUrl,
  buildUsageQueryString,
  formatEur,
  formatLatency,
  formatTokens,
  formatUsd,
  sortRows,
} = mod;

test("buildUsageQueryString handles days, explicit dates and filters cleanly", () => {
  assert.equal(
    buildUsageQueryString({ days: 30, component: "flashback", ai_tier: "premium" }),
    "?days=30&component=flashback&ai_tier=premium",
  );
  assert.equal(
    buildUsageQueryString({ days: 30, date_from: "2026-12-01", date_to: "2026-12-27", search: "  neon  " }),
    "?date_from=2026-12-01&date_to=2026-12-27&search=neon",
  );
  assert.equal(
    buildAdminUsageCsvUrl({ days: 7, component: "finance" }),
    "/api/admin/usage/export.csv?days=7&component=finance",
  );
});

test("formatEur, formatUsd, formatTokens and formatLatency format French values", () => {
  assert.equal(formatEur(0), "0,00 €");
  assert.equal(formatEur(0.0042), "0,0042 €");
  assert.equal(formatEur(12.345), "12,35 €");
  assert.equal(formatUsd(0.0031), "$0.0031");
  assert.equal(formatUsd(5.5), "$5.50");
  assert.equal(formatTokens(1_500_000), "1,50 M");
  assert.equal(formatTokens(25_400), "25,4 k");
  assert.equal(formatLatency(420), "420 ms");
  assert.equal(formatLatency(1850), "1,9 s");
});

test("sortRows sorts numerically and alphabetically in both directions", () => {
  const rows = [
    { name: "Finance", cost: 0.45 },
    { name: "Tchat", cost: 1.2 },
    { name: "Brain", cost: 0.1 },
  ];
  assert.deepEqual(
    sortRows(rows, "cost", "desc").map(r => r.name),
    ["Tchat", "Finance", "Brain"],
  );
  assert.deepEqual(
    sortRows(rows, "name", "asc").map(r => r.name),
    ["Brain", "Finance", "Tchat"],
  );
});
