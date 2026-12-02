import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const ROOT = path.resolve(import.meta.dirname, "..");

test("FinanceDebugPanel is accessible to all users in FinanceModal without an admin gate", () => {
  const modalSrc = fs.readFileSync(path.join(ROOT, "components/finance-modal.tsx"), "utf8");

  assert.match(modalSrc, /setActiveTab\("debug"\)/);
  assert.match(modalSrc, /\(activeTab === "debug" \|\| mountedSubTabs\.debug\)/);
  assert.doesNotMatch(modalSrc, /\{isAdmin\s*&&\s*\(\s*<button[\s\S]*?setActiveTab\("debug"\)/);
  assert.doesNotMatch(modalSrc, /\{isAdmin\s*&&\s*\(activeTab === "debug" \|\| mountedSubTabs\.debug\)/);
});

test("finance-debug-panel.module.css obeys modern-ui tabular-nums and reduced-motion invariants", () => {
  const css = fs.readFileSync(path.join(ROOT, "components/finance-debug-panel.module.css"), "utf8");
  const modalCss = fs.readFileSync(path.join(ROOT, "components/finance-debug-calc-modal.module.css"), "utf8");
  const panelSrc = fs.readFileSync(path.join(ROOT, "components/finance-debug-panel.tsx"), "utf8");
  const modalSrc = fs.readFileSync(path.join(ROOT, "components/finance-debug-calc-modal.tsx"), "utf8");
  assert.match(css, /font-variant-numeric:\s*tabular-nums/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
  assert.doesNotMatch(css, /transition:\s*all\b/);
  assert.match(modalCss, /font-variant-numeric:\s*tabular-nums/);
  assert.match(modalCss, /prefers-reduced-motion:\s*reduce/);
  assert.doesNotMatch(modalCss, /transition:\s*all\b/);
  assert.match(panelSrc, /history_5y/);
  assert.match(panelSrc, /role="tooltip"/);
  assert.match(panelSrc, /openCalcTooltip/);
  assert.match(panelSrc, /FinanceDebugCalcModal/);
  assert.match(modalSrc, /stopPropagation/);
  assert.match(modalSrc, /role="dialog"/);
});
