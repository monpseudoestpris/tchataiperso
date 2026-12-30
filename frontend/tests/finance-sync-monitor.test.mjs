import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const ROOT = path.resolve(import.meta.dirname, "..");

function readRel(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), "utf8");
}

test("FinanceSyncMonitorModal is wired into FinanceModal, FinanceSyncPanel, and FinanceHeaderSyncPill", () => {
  const modalSrc = readRel("components/finance-modal.tsx");
  const syncPanelSrc = readRel("components/finance-sync-panel.tsx");
  const pillSrc = readRel("components/finance-global-ticker-search.tsx");
  const monitorSrc = readRel("components/finance-sync-monitor-modal.tsx");
  const monitorCss = readRel("components/finance-sync-monitor-modal.module.css");

  assert.match(modalSrc, /import \{ FinanceSyncMonitorModal \}/);
  assert.match(modalSrc, /<FinanceSyncMonitorModal/);
  assert.match(modalSrc, /onOpenSyncMonitor=\{\(\) => setSyncMonitorOpen\(true\)\}/);

  assert.match(syncPanelSrc, /rebuildFinanceScreener\(\{ background: true \}\)/);
  assert.match(syncPanelSrc, /Journal en direct/);
  assert.match(pillSrc, /onOpenSyncMonitor/);

  assert.match(monitorSrc, /fetchFinanceSyncLogs/);
  assert.match(monitorSrc, /clearFinanceSyncLogs/);
  assert.match(monitorSrc, /stopFinanceSyncNow/);
  assert.match(monitorSrc, /e\.key === "Escape"/);

  assert.doesNotMatch(monitorCss, /transition:\s*all\b/i);
  assert.doesNotMatch(monitorCss, /#[0-9a-fA-F]{3,8}\b/);
  assert.match(monitorCss, /font-variant-numeric:\s*tabular-nums/);
  assert.match(monitorCss, /prefers-reduced-motion:\s*reduce/);
});
