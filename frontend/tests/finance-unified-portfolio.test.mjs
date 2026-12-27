import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

test("Unified Portfolio exposes 2 sub-tabs, Neon Strategist default, ModelModal and CSS motion/tabular invariants", () => {
  const modalSrc = fs.readFileSync(path.join(rootDir, "components/finance-modal.tsx"), "utf8");
  const panelSrc = fs.readFileSync(path.join(rootDir, "components/finance-portfolio-panel.tsx"), "utf8");
  const archSrc = fs.readFileSync(path.join(rootDir, "components/finance-portfolio-architect.tsx"), "utf8");
  const archCss = fs.readFileSync(path.join(rootDir, "components/finance-portfolio-architect.module.css"), "utf8");
  const glossarySrc = fs.readFileSync(path.join(rootDir, "lib/finance-glossary.ts"), "utf8");

  // L'onglet principal redondant Dividendes est retiré au profit de Portefeuille
  assert.ok(!modalSrc.includes('mainTab === "dividends"'), "Top-level dividends tab must be removed");

  // Portefeuille expose les 2 sous-onglets Mon Portefeuille & Architecte + les 3 lentilles
  assert.ok(panelSrc.includes('subView === "my_portfolio"'));
  assert.ok(panelSrc.includes('subView === "architect"'));
  assert.ok(panelSrc.includes('tableLens === "overview"'));
  assert.ok(panelSrc.includes('tableLens === "dividends"'));
  assert.ok(panelSrc.includes('tableLens === "valuation"'));

  // L'Architecte utilise Gemini Helium par défaut (IA+ sur demande) et ouvre ModelModal
  assert.ok(archSrc.includes('"google/gemini-helium"'));
  assert.ok(archSrc.includes("<ModelModal"));
  assert.ok(archSrc.includes('tableId="architect-proposal"'));

  // CSS modern-ui : tabular-nums, prefers-reduced-motion, zéro transition: all
  assert.ok(archCss.includes("tabular-nums"));
  assert.ok(archCss.includes("prefers-reduced-motion: reduce"));
  assert.ok(!/transition\s*:\s*all\b/i.test(archCss));

  // Glossaire Sûreté V2 multi-régimes documenté
  assert.ok(glossarySrc.includes("Score de Sûreté du Dividende V2 (/100)"));
  assert.ok(glossarySrc.includes("4 régimes sectoriels"));
});
