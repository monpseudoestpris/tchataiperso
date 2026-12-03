import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const FRONTEND_DIR = path.resolve(import.meta.dirname, "..");

test("buy_levels is wired across indicator-params, picker, help guide and finance-tv-chart", () => {
  const paramsSrc = fs.readFileSync(path.join(FRONTEND_DIR, "lib/indicator-params.ts"), "utf8");
  const pickerSrc = fs.readFileSync(path.join(FRONTEND_DIR, "components/finance-indicator-picker.tsx"), "utf8");
  const chartSrc = fs.readFileSync(path.join(FRONTEND_DIR, "components/finance-tv-chart.tsx"), "utf8");
  const helpSrc = fs.readFileSync(path.join(FRONTEND_DIR, "lib/finance-technical-indicators-help.ts"), "utf8");
  const engineSrc = fs.readFileSync(path.join(FRONTEND_DIR, "lib/indicators-buy-levels.ts"), "utf8");
  const seriesSrc = fs.readFileSync(path.join(FRONTEND_DIR, "lib/finance-tv-buy-levels-series.ts"), "utf8");

  assert.match(paramsSrc, /\| "buy_levels"/);
  assert.match(paramsSrc, /buy_levels:\s*\{/);
  assert.match(paramsSrc, /case "buy_levels":/);
  assert.match(pickerSrc, /"buy_levels"/);
  assert.match(pickerSrc, /Perso \(\{customIndicators\.length\}\)/);
  assert.match(chartSrc, /attachBuyLevelsOverlay/);
  assert.match(chartSrc, /"buy_levels"/);
  assert.match(helpSrc, /buy_levels:\s*\{/);
  assert.match(engineSrc, /export function computeBuyLevels/);
  assert.match(seriesSrc, /export function attachBuyLevelsOverlay/);
});
