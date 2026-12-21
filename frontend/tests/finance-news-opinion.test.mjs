import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import ts from "typescript";

const FRONTEND_DIR = path.resolve(import.meta.dirname, "..");

function readRel(relPath) {
  return fs.readFileSync(path.join(FRONTEND_DIR, relPath), "utf8");
}

function loadTsModule(relPath) {
  const fullPath = path.join(FRONTEND_DIR, relPath);
  const source = fs.readFileSync(fullPath, "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const mod = { exports: {} };
  const ctx = vm.createContext({ module: mod, exports: mod.exports, require: () => ({}) });
  vm.runInContext(outputText, ctx, { filename: fullPath });
  return mod.exports;
}

test("FinanceNewsOpinionBanner est câblé dans News, Dossier et Cockpit Pro", () => {
  const banner = readRel("components/finance-news-opinion-banner.tsx");
  const newsPanel = readRel("components/finance-news-panel.tsx");
  const dossierPanel = readRel("components/finance-dossier-panel.tsx");
  const cockpitPanel = readRel("components/finance-cockpit-panel.tsx");
  const apiTypes = readRel("lib/api.ts");

  assert.match(banner, /export function FinanceNewsOpinionBanner/);
  assert.match(banner, /export function resolveArticleSentimentBadge/);
  assert.match(banner, /Consensus \(tendance générale\)/);
  assert.match(banner, /Pas dispo/);
  assert.match(newsPanel, /<FinanceNewsOpinionBanner opinion=\{feed\?\.opinion\} \/>/);
  assert.match(newsPanel, /resolveArticleSentimentBadge\(item\)/);
  assert.match(dossierPanel, /<FinanceNewsOpinionBanner opinion=\{dossier\.news\?\.opinion\} \/>/);
  assert.match(dossierPanel, /resolveArticleSentimentBadge\(item\)/);
  assert.match(cockpitPanel, /<FinanceNewsOpinionBanner opinion=\{dossier\?\.news\?\.opinion\} compact \/>/);
  assert.match(apiTypes, /export type StockNewsOpinion = \{/);
  assert.match(apiTypes, /avg_score: number \| null;/);
  assert.match(apiTypes, /getSameDayFinanceCache/);
  assert.match(apiTypes, /setSameDayFinanceCache/);
});

test("finance-same-day-cache sert le même jour, expire le lendemain et supporte l'invalidation", () => {
  const mod = loadTsModule("lib/finance-same-day-cache.ts");
  mod.clearSameDayFinanceCache();

  mod.setSameDayFinanceCache("dossier", ["AI.PA", "Air Liquide"], { symbol: "AI.PA", ok: true }, "2026-12-21");
  assert.deepEqual(mod.getSameDayFinanceCache("dossier", "ai.pa", "2026-12-21"), { symbol: "AI.PA", ok: true });
  assert.deepEqual(mod.getSameDayFinanceCache("dossier", "Air Liquide", "2026-12-21"), { symbol: "AI.PA", ok: true });
  // Expiré le lendemain
  assert.equal(mod.getSameDayFinanceCache("dossier", "AI.PA", "2026-12-22"), null);

  // Invalidation ciblée avec préfixe range (details)
  mod.setSameDayFinanceCache("details", ["AI.PA::10y", "MC.PA::10y"], { ok: 1 }, "2026-12-21");
  mod.invalidateSameDayFinanceBucket("details", "AI.PA");
  assert.equal(mod.getSameDayFinanceCache("details", "AI.PA::10y", "2026-12-21"), null);
  assert.deepEqual(mod.getSameDayFinanceCache("details", "MC.PA::10y", "2026-12-21"), { ok: 1 });
});
