import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, "..");

test("FinanceIndicatorPicker replaces raw indicator walls in finance-tv-chart with multi-select menu", () => {
  const pickerSrc = fs.readFileSync(
    path.join(frontendRoot, "components/finance-indicator-picker.tsx"),
    "utf8",
  );
  const chartSrc = fs.readFileSync(
    path.join(frontendRoot, "components/finance-tv-chart.tsx"),
    "utf8",
  );

  // Wired in finance-tv-chart.tsx
  assert.ok(chartSrc.includes("<FinanceIndicatorPicker"));
  assert.ok(!chartSrc.includes("OVERLAY_KEYS.map(renderNativePill)"));
  assert.ok(!chartSrc.includes("OSCILLATOR_KEYS.map(renderNativePill)"));

  // Multi-select menu invariants: Escape, pointer: fine guard, categories, clear all, a11y roles
  assert.ok(pickerSrc.includes('role="dialog"'));
  assert.ok(pickerSrc.includes('role="tablist"'));
  assert.ok(pickerSrc.includes('=== "Escape"'));
  assert.ok(pickerSrc.includes("(pointer: fine)"));
  assert.ok(pickerSrc.includes("Tout désactiver"));
  assert.ok(pickerSrc.includes("Canaux de volatilité & Régression"));
});

test("finance-indicator-picker.module.css obeys modern-ui motion, tabular-nums and responsive invariants", () => {
  const css = fs.readFileSync(
    path.join(frontendRoot, "components/finance-indicator-picker.module.css"),
    "utf8",
  );

  assert.ok(!/transition\s*:\s*all\b/i.test(css), "Must never use transition: all");
  assert.ok(css.includes("prefers-reduced-motion: reduce"), "Must honor prefers-reduced-motion");
  assert.ok(css.includes("tabular-nums"), "Must enforce tabular-nums on counts/labels");
  assert.ok(css.includes("100vw"), "Popover width must clamp to viewport on mobile");
  assert.ok(css.includes("focus-visible"), "Must define focus-visible outlines");
});
