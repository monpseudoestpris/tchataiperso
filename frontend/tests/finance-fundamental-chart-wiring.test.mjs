import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, "..");

test("Fundamental chart overlays, picker and modal lazy caching are wired cleanly", () => {
  const chartSrc = fs.readFileSync(
    path.join(frontendRoot, "components/finance-tv-chart.tsx"),
    "utf8",
  );
  const modalSrc = fs.readFileSync(
    path.join(frontendRoot, "components/finance-modal.tsx"),
    "utf8",
  );
  const pickerSrc = fs.readFileSync(
    path.join(frontendRoot, "components/finance-fundamental-picker.tsx"),
    "utf8",
  );
  const rendererSrc = fs.readFileSync(
    path.join(frontendRoot, "lib/finance-tv-fundamental-series.ts"),
    "utf8",
  );

  // FinanceTvChart wiring
  assert.ok(chartSrc.includes("<FinanceFundamentalPicker"));
  assert.ok(chartSrc.includes("renderFundamentalOverlaysAndPanes("));
  assert.ok(chartSrc.includes("leftPriceScale:"));
  assert.ok(chartSrc.includes("activeFundamentalPaneCount"));
  assert.ok(chartSrc.includes("hoveredFundamentals"));
  // Blind trading game guard: picker hidden when blindCutoffIndex != null
  assert.ok(chartSrc.includes("blindCutoffIndex == null"));

  // FinanceModal lazy loading & tab persistence
  assert.ok(modalSrc.includes("normalizeFundamentalConfigs(obj.fundamentals)"));
  assert.ok(modalSrc.includes("fetchFinanceStatements("));
  assert.ok(modalSrc.includes("fetchFinanceAnnualHistory("));
  assert.ok(modalSrc.includes("statements={cachedStatements}"));
  assert.ok(modalSrc.includes("annualHistory={cachedAnnualHistory}"));
  assert.ok(modalSrc.includes("activeFundamentals={activeFundamentals}"));

  // Picker accessibility & controls
  assert.ok(pickerSrc.includes('role="dialog"'));
  assert.ok(pickerSrc.includes('role="tablist"'));
  assert.ok(pickerSrc.includes("Escape"));
  assert.ok(pickerSrc.includes("Sur prix"));
  assert.ok(pickerSrc.includes("% YoY"));
  assert.ok(pickerSrc.includes("Décote %"));
  assert.ok(pickerSrc.includes("Valo. intr."));
  assert.ok(pickerSrc.includes("Scores"));
  assert.ok(pickerSrc.includes("CAGR"));

  // Renderer dual-axis, right-axis intrinsic overlay, margin_of_safety & score thresholds
  assert.ok(rendererSrc.includes("LineType.WithSteps"));
  assert.ok(rendererSrc.includes('priceScaleId: "left"'));
  assert.ok(rendererSrc.includes('useRightPriceScale ? "right" : "left"'));
  assert.ok(rendererSrc.includes("margin_of_safety"));
  assert.ok(rendererSrc.includes("addScoreThresholds"));
  assert.ok(rendererSrc.includes("renderEarningsSurprisePane"));
});
