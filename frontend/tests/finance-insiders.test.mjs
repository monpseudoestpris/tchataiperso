import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const FRONTEND_DIR = path.resolve(import.meta.dirname, "..");

test("finance-api exposes insider transactions client, formatters and SEC URL guard", () => {
  const src = fs.readFileSync(path.join(FRONTEND_DIR, "lib", "finance-api.ts"), "utf8");
  assert.match(src, /export async function fetchInsiderTransactions\(/);
  assert.match(src, /export async function syncInsiderTransactions\(/);
  assert.match(src, /export function isSafeSecUrl\(/);
  assert.match(src, /export function formatInsiderMoneyUsd\(/);
});

test("finance-modal integrates mainTab 'insiders' and FinanceInsidersPanel", () => {
  const src = fs.readFileSync(path.join(FRONTEND_DIR, "components", "finance-modal.tsx"), "utf8");
  assert.match(src, /\|\s*"insiders"/);
  assert.match(src, /FinanceInsidersPanel/);
  assert.match(src, /switchMainTab\("insiders"\)/);
  assert.match(src, /onOpenInsiders=/);
});

test("finance-insiders-panel enforces SEC link safety, zero transition:all and glossary terms", () => {
  const panelSrc = fs.readFileSync(path.join(FRONTEND_DIR, "components", "finance-insiders-panel.tsx"), "utf8");
  const cssSrc = fs.readFileSync(path.join(FRONTEND_DIR, "components", "finance-insiders-panel.module.css"), "utf8");
  const glossSrc = fs.readFileSync(path.join(FRONTEND_DIR, "lib", "finance-glossary.ts"), "utf8");
  const dossierSrc = fs.readFileSync(path.join(FRONTEND_DIR, "components", "finance-dossier-panel.tsx"), "utf8");

  assert.match(panelSrc, /isSafeSecUrl/);
  assert.match(panelSrc, /rel="noopener noreferrer"/);
  assert.match(panelSrc, /FinanceInteractiveDataTable/);
  assert.doesNotMatch(cssSrc, /transition:\s*all/);
  assert.match(glossSrc, /insider_form4:\s*\{/);
  assert.match(glossSrc, /insider_cluster_buy:\s*\{/);
  assert.match(dossierSrc, /Voir tout dans Insiders/);
  assert.match(dossierSrc, /tr\.sec_link/);
});
