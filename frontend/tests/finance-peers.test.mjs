import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const FRONTEND_DIR = path.resolve(import.meta.dirname, "..");

test("finance-api exposes stock peers client and pure formatters/filters", () => {
  const src = fs.readFileSync(path.join(FRONTEND_DIR, "lib", "finance-api.ts"), "utf8");
  assert.match(src, /export async function fetchStockPeers\(/);
  assert.match(src, /export function formatPeerMarketCap\(/);
  assert.match(src, /export function formatPeerDelta\(/);
  assert.match(src, /export function filterPeersLocally\(/);
  assert.match(src, /\/finance\/peers\?/);
});

test("finance-modal and finance-dossier-panel wire the Concurrents & Secteur tab and shortcut", () => {
  const modalSrc = fs.readFileSync(path.join(FRONTEND_DIR, "components", "finance-modal.tsx"), "utf8");
  const dossierSrc = fs.readFileSync(path.join(FRONTEND_DIR, "components", "finance-dossier-panel.tsx"), "utf8");

  assert.match(modalSrc, /\|\s*"peers"/);
  assert.match(modalSrc, /FinancePeersPanel/);
  assert.match(modalSrc, /Concurrents &amp; Secteur/);
  assert.match(modalSrc, /onOpenPeers=\{\(\) => setActiveTab\("peers"\)\}/);
  assert.match(dossierSrc, /onOpenPeers\?:/);
  assert.match(dossierSrc, /<span>Concurrents<\/span>/);
});

test("finance-peers-panel uses AbortController, FinanceInteractiveDataTable and zero transition:all", () => {
  const panelSrc = fs.readFileSync(path.join(FRONTEND_DIR, "components", "finance-peers-panel.tsx"), "utf8");
  const cssSrc = fs.readFileSync(path.join(FRONTEND_DIR, "components", "finance-peers-panel.module.css"), "utf8");

  assert.match(panelSrc, /new AbortController\(\)/);
  assert.match(panelSrc, /FinanceInteractiveDataTable/);
  assert.match(panelSrc, /buildMedianRowItem/);
  assert.doesNotMatch(cssSrc, /transition:\s*all/);
  assert.match(cssSrc, /font-variant-numeric:\s*tabular-nums/);
});
