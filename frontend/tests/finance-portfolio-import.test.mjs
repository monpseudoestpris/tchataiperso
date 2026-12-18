import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const FRONTEND_ROOT = path.resolve(import.meta.dirname, "..");

function loadTsModule(relPath) {
  const resolved = path.join(FRONTEND_ROOT, relPath);
  const source = fs.readFileSync(resolved, "utf8");
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const mod = { exports: {} };
  vm.runInThisContext(
    `(function(module, exports) {\n${transpiled.outputText}\n})`,
    { filename: resolved },
  )(mod, mod.exports);
  return mod.exports;
}

test("classifyPortfolioImportFile accepts PNG/JPEG/WebP, PDF, DOC, DOCX, TXT, CSV and rejects executables", () => {
  const mod = loadTsModule("lib/finance-portfolio-import-helpers.ts");

  assert.deepEqual(mod.classifyPortfolioImportFile({ name: "cap.png", type: "image/png", size: 5000 }), {
    ok: true,
    kind: "image",
  });
  assert.deepEqual(mod.classifyPortfolioImportFile({ name: "releve.pdf", type: "application/pdf", size: 200_000 }), {
    ok: true,
    kind: "pdf",
  });
  assert.deepEqual(mod.classifyPortfolioImportFile({ name: "pf.docx", type: "", size: 120_000 }), {
    ok: true,
    kind: "docx",
  });
  assert.deepEqual(mod.classifyPortfolioImportFile({ name: "ancien.doc", type: "application/msword", size: 90_000 }), {
    ok: true,
    kind: "doc",
  });
  assert.deepEqual(mod.classifyPortfolioImportFile({ name: "export.csv", type: "text/csv", size: 4000 }), {
    ok: true,
    kind: "text",
  });
  assert.deepEqual(mod.classifyPortfolioImportFile({ name: "pea.xlsx", type: "", size: 45_000 }), {
    ok: true,
    kind: "spreadsheet",
  });
  assert.deepEqual(mod.classifyPortfolioImportFile({ name: "calc.ods", type: "", size: 35_000 }), {
    ok: true,
    kind: "spreadsheet",
  });

  const bad = mod.classifyPortfolioImportFile({ name: "payload.exe", type: "application/octet-stream", size: 1000 });
  assert.equal(bad.ok, false);
});

test("mergeExtractedPortfolioRows cumulates multiple screenshots without overwriting earlier captures and deduplicates overlaps", () => {
  const mod = loadTsModule("lib/finance-portfolio-import-helpers.ts");

  const batch1 = mod.mergeExtractedPortfolioRows(
    [],
    [
      {
        symbol: "AI.PA",
        isin: "FR0000120073",
        name: "Air Liquide",
        asset_type: "stock",
        quantity: 10,
        avg_cost: 162.5,
        cost_currency: "EUR",
        exchange: "PA",
        resolution_status: "matched",
        confidence: "high",
        already_in_pocket: false,
        estimated_avg_cost: false,
        raw_label: "Air Liquide",
        note: "",
      },
    ],
    "append",
    1000,
  );
  assert.equal(batch1.length, 1);

  const batch2 = mod.mergeExtractedPortfolioRows(
    batch1,
    [
      {
        symbol: "AI.PA",
        isin: "FR0000120073",
        name: "Air Liquide SA",
        asset_type: "stock",
        quantity: 10,
        avg_cost: 162.5,
        cost_currency: "EUR",
        exchange: "PA",
        resolution_status: "matched",
        confidence: "high",
        already_in_pocket: false,
        estimated_avg_cost: false,
        raw_label: "Air Liquide",
        note: "",
      },
      {
        symbol: "TTE.PA",
        isin: "FR0000120271",
        name: "TotalEnergies",
        asset_type: "stock",
        quantity: 25,
        avg_cost: 59.4,
        cost_currency: "EUR",
        exchange: "PA",
        resolution_status: "matched",
        confidence: "high",
        already_in_pocket: false,
        estimated_avg_cost: false,
        raw_label: "TotalEnergies",
        note: "",
      },
    ],
    "append",
    2000,
  );

  assert.equal(batch2.length, 2);
  assert.deepEqual(
    batch2.map(r => r.symbol),
    ["AI.PA", "TTE.PA"],
  );
});

test("extractClipboardImageFiles inspects both clipboardData.items and clipboardData.files without duplicating", () => {
  const mod = loadTsModule("lib/finance-portfolio-import-helpers.ts");

  const img1 = new File([new Uint8Array([1, 2, 3, 4])], "image.png", { type: "image/png", lastModified: 111 });
  const img2 = new File([new Uint8Array([5, 6, 7, 8, 9])], "image2.png", { type: "image/png", lastModified: 222 });

  const extracted = mod.extractClipboardImageFiles(
    {
      items: [{ kind: "file", type: "image/png", getAsFile: () => img1 }],
      files: [img1, img2],
    },
    5000,
  );
  assert.equal(extracted.length, 2);
  assert.equal(extracted[0].name, "capture-5000-1.png");
  assert.equal(extracted[1].name, "capture-5000-2.png");
});

test("inspectPortfolioJsonBackup validates native export and server latest.json backup formats", () => {
  const mod = loadTsModule("lib/finance-portfolio-import-helpers.ts");

  const nativePreview = mod.inspectPortfolioJsonBackup({
    exported_at: "2026-12-17T19:00:00+00:00",
    portfolios: [
      { name: "PEA", holdings: [{ symbol: "AI.PA", quantity: 10 }, { symbol: "MC.PA", quantity: 2 }] },
      { name: "CTO", holdings: [{ symbol: "AAPL.US", quantity: 5 }] },
    ],
  });
  assert.deepEqual(nativePreview, {
    portfoliosCount: 2,
    holdingsCount: 3,
    exportedAt: "2026-12-17T19:00:00+00:00",
  });

  const serverPreview = mod.inspectPortfolioJsonBackup({
    exported_at: "2026-12-17T14:50:42+00:00",
    tables: {
      finance_user_portfolios: [{ id: "p1", name: "PEA" }],
      finance_user_portfolio_holdings: [{ id: "h1", portfolio_id: "p1" }],
    },
  });
  assert.deepEqual(serverPreview, {
    portfoliosCount: 1,
    holdingsCount: 1,
    exportedAt: "2026-12-17T14:50:42+00:00",
  });

  assert.equal(mod.inspectPortfolioJsonBackup({ random: true }), null);
});

test("computeImportRowValuation uses market/EOD price first and falls back to PRU, summing by currency", () => {
  const mod = loadTsModule("lib/finance-portfolio-import-helpers.ts");

  // Priorité 1: cours détecté sur le relevé (175 > PRU 160)
  assert.deepEqual(
    mod.computeImportRowValuation({ quantity: "10", avgCost: "160", detectedMarketPrice: 175, eodCurrentPrice: 174 }),
    { value: 1750, unitPrice: 175, source: "market" },
  );
  // Priorité 2: cours EOD actuel si pas de cours détecté
  assert.deepEqual(
    mod.computeImportRowValuation({ quantity: "10", avgCost: "160", detectedMarketPrice: null, eodCurrentPrice: 174 }),
    { value: 1740, unitPrice: 174, source: "eod" },
  );
  // Priorité 3: PRU uniquement en dernier recours
  assert.deepEqual(
    mod.computeImportRowValuation({ quantity: "10,5", avgCost: "160,00" }),
    { value: 1680, unitPrice: 160, source: "pru" },
  );
  assert.equal(mod.computeImportRowTotal({ quantity: "5", avgCost: "" }), null);

  const totals = mod.computePortfolioImportTotals(
    [
      { selected: true, quantity: "10", avgCost: "162,50", detectedMarketPrice: 180, currency: "EUR" },
      { selected: true, quantity: "2", avgCost: "500", eodCurrentPrice: 600, currency: "EUR" },
      { selected: false, quantity: "100", avgCost: "50", eodCurrentPrice: 70, currency: "EUR" },
      { selected: true, quantity: "4", avgCost: "200", currency: "USD" },
      { selected: true, quantity: "3", avgCost: "", currency: "EUR" },
    ],
    250.5,
    "EUR",
    true,
  );
  assert.equal(totals.missingPriceCount, 1);
  assert.equal(totals.byCurrency.length, 2);
  assert.equal(totals.byCurrency[0].currency, "EUR");
  assert.equal(totals.byCurrency[0].holdingsTotal, 3000);
  assert.equal(totals.byCurrency[0].investedPruTotal, 2625);
  assert.equal(totals.byCurrency[0].cashTotal, 250.5);
  assert.equal(totals.byCurrency[0].grandTotal, 3250.5);
  assert.equal(totals.byCurrency[1].currency, "USD");
  assert.equal(totals.byCurrency[1].grandTotal, 800);
});
