import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const FRONTEND_DIR = path.resolve(import.meta.dirname, "..");

test("finance-thematic-api exposes REIT, Holdings and Managers 13F clients", () => {
  const src = fs.readFileSync(path.join(FRONTEND_DIR, "lib", "finance-thematic-api.ts"), "utf8");
  assert.match(src, /export async function fetchReitReport\(/);
  assert.match(src, /export async function fetchHoldingsReport\(/);
  assert.match(src, /export async function fetchManagersReport\(/);
  assert.match(src, /export async function syncManagers13f\(/);
});

test("finance-modal integrates thematic_reports main tab and FinanceThematicReportsPanel", () => {
  const modalSrc = fs.readFileSync(path.join(FRONTEND_DIR, "components", "finance-modal.tsx"), "utf8");
  assert.match(modalSrc, /\|\s*"thematic_reports"/);
  assert.match(modalSrc, /FinanceThematicReportsPanel/);
  assert.match(modalSrc, /switchMainTab\("thematic_reports"\)/);
});

test("thematic reports panel, widgets and glossary obey modern-ui invariants", () => {
  const panelSrc = fs.readFileSync(path.join(FRONTEND_DIR, "components", "finance-thematic-reports-panel.tsx"), "utf8");
  const widgetsSrc = fs.readFileSync(path.join(FRONTEND_DIR, "components", "finance-thematic-widgets.tsx"), "utf8");
  const cssSrc = fs.readFileSync(path.join(FRONTEND_DIR, "components", "finance-thematic-reports-panel.module.css"), "utf8");
  const glossSrc = fs.readFileSync(path.join(FRONTEND_DIR, "lib", "finance-glossary.ts"), "utf8");

  assert.match(panelSrc, /new AbortController\(\)/);
  assert.match(panelSrc, /FinanceInteractiveDataTable/);
  assert.match(widgetsSrc, /HoldingsEfficiencyMatrix/);
  assert.match(widgetsSrc, /Range52wBar/);
  assert.match(widgetsSrc, /FivePillarsStrip/);
  assert.doesNotMatch(cssSrc, /transition:\s*all/);
  assert.match(cssSrc, /font-variant-numeric:\s*tabular-nums/);
  assert.match(glossSrc, /ulcer_index:\s*\{/);
  assert.match(glossSrc, /sortino_ratio:\s*\{/);
  assert.match(glossSrc, /martin_ratio:\s*\{/);
  assert.match(glossSrc, /managers_13f_count:\s*\{/);
});
