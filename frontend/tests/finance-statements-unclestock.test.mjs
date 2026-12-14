import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, "..");

test("finance-statements-unclestock-helpers exports formatting, substitution and filtering", async () => {
  const src = readFileSync(
    path.join(frontendRoot, "lib/finance-statements-unclestock-helpers.ts"),
    "utf8",
  );
  assert.ok(src.includes("export function formatUncleStockValue"));
  assert.ok(src.includes("export function buildCellFormulaSubstitution"));
  assert.ok(src.includes("export function filterUncleStockSections"));
  assert.ok(src.includes("export function computeVisibleColumnIndices"));
});

test("finance-statements-unclestock.tsx renders Stock, Key Fundamentals and classified statement tables", () => {
  const src = readFileSync(
    path.join(frontendRoot, "components/finance-statements-unclestock.tsx"),
    "utf8",
  );
  assert.ok(src.includes("export function FinanceUncleStockSummaryCard"));
  assert.ok(src.includes("export function FinanceUncleStockStatementTable"));
  assert.ok(src.includes('titleEn="Stock"'));
  assert.ok(src.includes('titleEn="Key Fundamentals"'));
  assert.ok(src.includes("Metric · Poste"));
  assert.ok(src.includes("Unit · Unité"));
});

test("finance-statements-unclestock.module.css uses zero hardcoded hex colors and zero transition: all", () => {
  const css = readFileSync(
    path.join(frontendRoot, "components/finance-statements-unclestock.module.css"),
    "utf8",
  );
  assert.equal(/#[0-9a-fA-F]{3,8}\b/.test(css), false, "No hardcoded hex color allowed");
  assert.equal(/transition\s*:\s*all\b/.test(css), false, "No transition: all allowed");
  assert.ok(css.includes("tabular-nums"));
});

test("finance-statements.tsx and finance-modal.tsx wire defaultSection and Uncle Stock views", () => {
  const stmtSrc = readFileSync(
    path.join(frontendRoot, "components/finance-statements.tsx"),
    "utf8",
  );
  const modalSrc = readFileSync(
    path.join(frontendRoot, "components/finance-modal.tsx"),
    "utf8",
  );
  assert.ok(stmtSrc.includes("FinanceUncleStockSummaryCard"));
  assert.ok(stmtSrc.includes("FinanceUncleStockStatementTable"));
  assert.ok(stmtSrc.includes('titleEn="Income Statement"'));
  assert.ok(stmtSrc.includes('titleEn="Balance Sheet"'));
  assert.ok(stmtSrc.includes('titleEn="Cash Flow"'));
  assert.ok(modalSrc.includes('defaultSection="balance"'));
  assert.ok(modalSrc.includes('defaultSection="income"'));
});
