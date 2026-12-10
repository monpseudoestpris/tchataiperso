import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import ts from "typescript";

function loadScreenerColumnsModule() {
  const filePath = path.resolve(process.cwd(), "lib/finance-screener-columns.ts");
  const source = fs.readFileSync(filePath, "utf8");
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const mod = { exports: {} };
  vm.runInThisContext(
    `(function(module, exports) {\n${transpiled.outputText}\n})`,
    { filename: filePath },
  )(mod, mod.exports);
  return mod.exports;
}

const {
  buildScreenerQueryPayload,
  defaultSortDirForField,
  editableToApiRules,
  ensureSortColumnVisible,
  formatScreenerCellValue,
  getPresetRulesForMode,
  resolveSortFieldLabel,
  ruleToEditable,
  shortColumnHeader,
} = loadScreenerColumnsModule();

test("serializes multi-market selections and hygiene filters into ScreenerQueryRequest", () => {
  const payload = buildScreenerQueryPayload({
    timeframe: "day",
    assetType: "stock",
    universeType: "all",
    universeValue: "",
    selectedIndices: ["CAC40", "FTSEMIB"],
    selectedZones: ["eurozone"],
    selectedCountries: ["France", "Italie"],
    selectedExchanges: ["PA", "MI"],
    currencyFilter: "EUR",
    capCategoryFilter: "",
    searchText: "",
    sectorFilter: "",
    onlyWithFundamentals: true,
    activePresetId: "magic_formula_greenblatt",
    presetMode: "strict",
    liquidityEnabled: true,
    minTurnoverKeur: 150,
    excludeFinancialsReits: true,
    excludeUtilities: true,
    beneishGuardrail: false,
    adviceFilter: "Buy",
    categoryFilter: "Quality",
    apiRules: [{ kind: "metric", field: "roic_pct", op: "gte", value: 15 }],
    sortBy: "composite_rank_score",
    sortDir: "desc",
  });

  assert.deepEqual(payload.countries, ["France", "Italie"]);
  assert.deepEqual(payload.exchanges, ["PA", "MI"]);
  assert.deepEqual(payload.index_codes, ["CAC40", "FTSEMIB"]);
  assert.equal(payload.min_turnover_3m_eur, 150000);
  assert.equal(payload.exclude_financials_reits, true);
  assert.equal(payload.exclude_utilities, true);
  assert.equal(payload.preset_id, "magic_formula_greenblatt");
  assert.equal(payload.advice_filter, "Buy");
  assert.equal(payload.category_filter, "Quality");
});

test("roundtrips compare rules with multiplier (#12 Operating Leverage) and Uncle Stock score rules (#20)", () => {
  const fieldsMap = new Map([
    ["ebit_yoy_pct", { key: "ebit_yoy_pct", label: "EBIT YoY", category: "quality", type: "number" }],
    ["rev_yoy_pct", { key: "rev_yoy_pct", label: "CA YoY", category: "quality", type: "number" }],
    ["score:beneish_m_score", { key: "score:beneish_m_score", label: "Beneish", category: "scores", type: "number" }],
  ]);

  const edCompare = ruleToEditable({
    kind: "compare",
    left: "ebit_yoy_pct",
    op: "gte",
    right: "rev_yoy_pct",
    multiplier: 1.5,
  });
  const edScore = ruleToEditable({
    kind: "score",
    field: "beneish_m_score",
    op: "lte",
    value: -1.78,
  });

  const apiRules = editableToApiRules([edCompare, edScore], fieldsMap);
  assert.equal(apiRules.length, 2);
  assert.deepEqual(apiRules[0], {
    kind: "compare",
    left: "ebit_yoy_pct",
    op: "gte",
    right: "rev_yoy_pct",
    multiplier: 1.5,
  });
  assert.deepEqual(apiRules[1], {
    kind: "score",
    field: "beneish_m_score",
    op: "lte",
    value: -1.78,
  });
});

test("switches between strict and relaxed preset rules and formats extended Screener cells", () => {
  const preset = {
    id: "graham_net_net",
    name: "Graham Net-Net",
    description: "",
    sort_by: "composite_rank_score",
    sort_dir: "desc",
    rules: [{ kind: "metric", field: "p_ncav", op: "between", value: 0.01, value_max: 0.67 }],
    relaxed_rules: [{ kind: "metric", field: "p_ncav", op: "between", value: 0.01, value_max: 0.85 }],
  };
  assert.equal(getPresetRulesForMode(preset, "strict")[0].value_max, 0.67);
  assert.equal(getPresetRulesForMode(preset, "relaxed")[0].value_max, 0.85);

  const sampleRow = {
    symbol: "ALPHA.PA",
    currency: "EUR",
    composite_rank_score: 91.4,
    market_cap_eur: 450_000_000,
    avg_turnover_3m_eur: 850_000,
    us_advice: "Strong Buy",
    scores: { beneish_m_score: -2.35, uncle_stock_score: 84 },
  };

  assert.equal(formatScreenerCellValue(sampleRow, "composite_rank_score").text, "91.4");
  assert.equal(formatScreenerCellValue(sampleRow, "composite_rank_score").tone, "badgePos");
  assert.equal(formatScreenerCellValue(sampleRow, "market_cap_eur").text, "450 M€");
  assert.equal(formatScreenerCellValue(sampleRow, "avg_turnover_3m_eur").text, "850 k€/j");
  assert.equal(formatScreenerCellValue(sampleRow, "us_advice").tone, "badgePos");
  assert.equal(
    formatScreenerCellValue(sampleRow, "score:beneish_m_score", { key: "score:beneish_m_score", type: "number" }).tone,
    "badgePos",
  );
  assert.equal(
    formatScreenerCellValue(sampleRow, "score:uncle_stock_score", {
      key: "score:uncle_stock_score",
      type: "number",
      unit: "index",
    }).text,
    "84/100",
  );
});

test("finance-screener-panel.module.css obeys modern-ui motion and tabular-nums rules", () => {
  const cssPath = path.resolve(process.cwd(), "components/finance-screener-panel.module.css");
  const css = fs.readFileSync(cssPath, "utf8");
  assert.doesNotMatch(css, /transition\s*:\s*all\b/i);
  assert.match(css, /font-variant-numeric:\s*tabular-nums/);
});

test("FinanceHelpModal and FinanceModal stop click propagation so formula guides never close Finance mode", () => {
  const helpSrc = fs.readFileSync(path.resolve(process.cwd(), "components/finance-help-modal.tsx"), "utf8");
  assert.match(
    helpSrc,
    /className="finance-submodal-backdrop"[\s\S]*?onClick=\{e\s*=>\s*\{\s*e\.stopPropagation\(\);\s*if\s*\(e\.target\s*===\s*e\.currentTarget\)\s*onClose\(\);/,
  );
  assert.match(helpSrc, /className="finance-help-submodal"\s+onClick=\{e\s*=>\s*e\.stopPropagation\(\)\}/);

  const modalSrc = fs.readFileSync(path.resolve(process.cwd(), "components/finance-modal.tsx"), "utf8");
  assert.match(
    modalSrc,
    /className="modal-backdrop finance-modal-backdrop"[\s\S]*?if\s*\(e\.target\s*===\s*e\.currentTarget\)\s*onClose\(\);/,
  );
});

test("formats Uncle Stock 'Autres' preset metrics and exposes the 'Autres' preset selector", () => {
  assert.equal(shortColumnHeader("allen_ev_ebitda"), "Allen EV/EB");
  assert.equal(shortColumnHeader("p_nnwc"), "P/NNWC");
  assert.equal(shortColumnHeader("change_6m_vs_sector_pct"), "6M vs Sect.");

  const row = {
    symbol: "NETEU.PA",
    currency: "EUR",
    allen_ev_ebitda: -1.35,
    ev_eur_m: -20.0,
    p_nnwc: 0.62,
    change_6m_vs_sector_pct: 6.4,
    piotroski_5y_avg: 7.2,
  };
  assert.equal(formatScreenerCellValue(row, "allen_ev_ebitda").text, "-1.35×");
  assert.equal(formatScreenerCellValue(row, "allen_ev_ebitda").tone, "pos");
  assert.equal(formatScreenerCellValue(row, "ev_eur_m").text, "-20.0 M€");
  assert.equal(formatScreenerCellValue(row, "ev_eur_m").tone, "pos");
  assert.equal(formatScreenerCellValue(row, "p_nnwc").text, "0.62×");
  assert.equal(
    formatScreenerCellValue(row, "change_6m_vs_sector_pct", { key: "change_6m_vs_sector_pct", type: "number", unit: "pct" }).text,
    "+6.4%",
  );
  assert.equal(
    formatScreenerCellValue(row, "piotroski_5y_avg", { key: "piotroski_5y_avg", type: "number", unit: "score9" }).text,
    "7.2/9",
  );

  const barSrc = fs.readFileSync(path.resolve(process.cwd(), "components/finance-screener-presets-bar.tsx"), "utf8");
  assert.match(barSrc, /PERSONAL_FILTERS_FAMILY_ID/);
  assert.match(barSrc, /Filtres persos/);
});

test("integrates Guide 4/4 HTML, MSCI Z-Score / sector-neutral options, and institutional signal badges", () => {
  const guideHtml = fs.readFileSync(
    path.resolve(process.cwd(), "public/guides/quant-screening-algorithms-guide.html"),
    "utf8",
  );
  assert.match(guideHtml, /Pipeline de Screening Quantitatif en 4 Couches/);
  assert.match(guideHtml, /Mansfield Relative Strength/);
  assert.match(guideHtml, /McLean &amp; Pontiff/);

  const helpModalSrc = fs.readFileSync(path.resolve(process.cwd(), "components/finance-help-modal.tsx"), "utf8");
  assert.match(helpModalSrc, /quant_algos/);
  assert.match(helpModalSrc, /\/guides\/quant-screening-algorithms-guide\.html/);

  const payload = buildScreenerQueryPayload({
    timeframe: "day",
    assetType: "stock",
    universeType: "all",
    universeValue: "",
    selectedIndices: [],
    selectedZones: [],
    selectedCountries: [],
    selectedExchanges: [],
    currencyFilter: "",
    capCategoryFilter: "",
    searchText: "",
    sectorFilter: "",
    onlyWithFundamentals: false,
    activePresetId: "conservative_formula_van_vliet",
    presetMode: "strict",
    scoringMethod: "zscore_msci",
    sectorNeutral: true,
    antiValueTrapGate: true,
    liquidityEnabled: true,
    minTurnoverKeur: 150,
    excludeFinancialsReits: false,
    excludeUtilities: false,
    beneishGuardrail: false,
    adviceFilter: "",
    categoryFilter: "",
    apiRules: [],
    sortBy: "composite_rank_score",
    sortDir: "desc",
  });
  assert.equal(payload.scoring_method, "zscore_msci");
  assert.equal(payload.sector_neutral, true);
  assert.equal(payload.anti_value_trap_gate, true);

  const sample = {
    symbol: "SEPA.US",
    currency: "USD",
    weinstein_stage: 2,
    ttm_squeeze_state: 2,
    minervini_score: 8,
    fs_score_10: 9,
    p_ffo: 11.2,
    frog_in_pan_id: -0.34,
    pocket_pivot_signal: 1,
  };
  assert.equal(formatScreenerCellValue(sample, "weinstein_stage").text, "Phase 2 ↑");
  assert.equal(formatScreenerCellValue(sample, "weinstein_stage").tone, "badgePos");
  assert.equal(formatScreenerCellValue(sample, "ttm_squeeze_state").text, "Sortie ↑");
  assert.equal(formatScreenerCellValue(sample, "minervini_score").text, "8/8");
  assert.equal(formatScreenerCellValue(sample, "fs_score_10").text, "9/10");
  assert.equal(formatScreenerCellValue(sample, "p_ffo").text, "11.20×");
  assert.equal(formatScreenerCellValue(sample, "frog_in_pan_id").tone, "pos");
  assert.equal(formatScreenerCellValue(sample, "pocket_pivot_signal").text, "Pocket ↑");
});

test("resolves smart default sort direction, label, and auto-injects chosen sort column when absent", () => {
  assert.equal(defaultSortDirForField("score:uncle_stock_score"), "desc");
  assert.equal(defaultSortDirForField("roic_pct"), "desc");
  assert.equal(defaultSortDirForField("pe_ttm"), "asc");
  assert.equal(defaultSortDirForField("ev_ebitda"), "asc");
  assert.equal(defaultSortDirForField("score:beneish_m_score"), "asc");
  assert.equal(defaultSortDirForField("symbol"), "asc");

  const metaMap = new Map([
    ["score:uncle_stock_score", { key: "score:uncle_stock_score", label: "US · Uncle Stock Score" }],
  ]);
  assert.equal(resolveSortFieldLabel("score:uncle_stock_score", metaMap), "US · Uncle Stock Score");
  assert.equal(resolveSortFieldLabel("composite_rank_score", metaMap), "Score de Rang (/100)");
  assert.equal(resolveSortFieldLabel("symbol", metaMap), "Titre (alphabétique)");

  const base = ["symbol", "price", "change_1d_pct", "change_1y_pct", "sparkline"];
  const overview = ["market_cap", "pe_ttm", "roic_pct"];

  const injected = ensureSortColumnVisible(base, overview, "score:uncle_stock_score");
  assert.equal(injected.injectedSortCol, "score:uncle_stock_score");
  assert.deepEqual(injected.columns, [...base, "score:uncle_stock_score", ...overview, "chart_action"]);

  const alreadyThere = ensureSortColumnVisible(base, overview, "roic_pct");
  assert.equal(alreadyThere.injectedSortCol, null);
  assert.deepEqual(alreadyThere.columns, [...base, ...overview, "chart_action"]);

  const noComposite = ensureSortColumnVisible(base, overview, "composite_rank_score", { hasCompositeRank: false });
  assert.equal(noComposite.injectedSortCol, null);

  const withComposite = ensureSortColumnVisible(base, overview, "composite_rank_score", { hasCompositeRank: true });
  assert.equal(withComposite.injectedSortCol, "composite_rank_score");
  assert.equal(withComposite.columns[base.length], "composite_rank_score");
});




