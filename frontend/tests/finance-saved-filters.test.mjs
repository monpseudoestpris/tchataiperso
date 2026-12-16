import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import ts from "typescript";

function loadTsModule(filePath, cache = new Map()) {
  const resolved = path.resolve(filePath);
  if (cache.has(resolved)) return cache.get(resolved).exports;
  const source = fs.readFileSync(resolved, "utf8");
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const mod = { exports: {} };
  cache.set(resolved, mod);
  const localRequire = (specifier) => {
    if (specifier.startsWith(".")) {
      const base = path.resolve(path.dirname(resolved), specifier);
      const candidate = fs.existsSync(`${base}.ts`)
        ? `${base}.ts`
        : fs.existsSync(`${base}.tsx`)
          ? `${base}.tsx`
          : base;
      return loadTsModule(candidate, cache);
    }
    throw new Error(`Unexpected non-relative require in test: ${specifier}`);
  };
  vm.runInThisContext(
    `(function(module, exports, require) {\n${transpiled.outputText}\n})`,
    { filename: resolved },
  )(mod, mod.exports, localRequire);
  return mod.exports;
}

function loadSavedFiltersModule() {
  return loadTsModule(path.resolve(process.cwd(), "lib/finance-saved-filters.ts"));
}

const {
  captureScreenerFilterConfig,
  groupPersonalFiltersByCategory,
  hasUnsavedChangesFromPreset,
  mergePersonalFiltersIntoPresets,
  PERSONAL_FILTERS_FAMILY_ID,
  summarizeCapturedFilter,
} = loadSavedFiltersModule();

test("captures full Screener state and detects unsaved tweaks on an active personal filter", () => {
  const captured = captureScreenerFilterConfig({
    timeframe: "week",
    assetType: "stock",
    universeType: "all",
    universeValue: "",
    selectedIndices: ["CAC40"],
    selectedZones: ["europe"],
    selectedCountries: ["France", "Italie"],
    selectedExchanges: ["PA", "MI"],
    sectorFilter: "Industrials",
    currencyFilter: "eur",
    capCategoryFilter: "Mid-Cap",
    searchText: "",
    onlyWithFundamentals: true,
    liquidityEnabled: true,
    minTurnoverKeur: 200,
    excludeFinancialsReits: true,
    excludeUtilities: false,
    beneishGuardrail: true,
    adviceFilter: "Buy",
    categoryFilter: "Quality",
    scoringMethod: "zscore_msci",
    sectorNeutral: true,
    antiValueTrapGate: true,
    sortBy: "roic_pct",
    sortDir: "desc",
    columnGroup: "custom",
    presetColumns: [],
    customColumns: ["roic_pct", "ev_ebit", "isopressure_p20"],
    rankingWeights: [],
    apiRules: [{ kind: "metric", field: "roic_pct", op: "gte", value: 15 }],
  });

  assert.equal(captured.timeframe, "week");
  assert.equal(captured.currency, "EUR");
  assert.equal(captured.hygiene.min_turnover_3m_eur, 200_000);
  assert.deepEqual(captured.preset_columns, ["roic_pct", "ev_ebit", "isopressure_p20"]);

  const activePreset = {
    id: "saved:abc-1",
    saved_filter_id: "abc-1",
    is_personal: true,
    family: PERSONAL_FILTERS_FAMILY_ID,
    name: "PEA Swing",
    description: "",
    sort_by: "roic_pct",
    sort_dir: "desc",
    rules: captured.rules,
    filter_config: structuredClone(captured),
  };

  assert.equal(hasUnsavedChangesFromPreset(activePreset, captured), false);

  const modified = {
    ...captured,
    countries: ["France", "Italie", "Allemagne"],
  };
  assert.equal(hasUnsavedChangesFromPreset(activePreset, modified), true);

  const pills = summarizeCapturedFilter(captured);
  assert.ok(pills.includes("1 critère"));
  assert.ok(pills.includes("Unité : Semaine"));
  assert.ok(pills.some(p => p.startsWith("Marchés : France + Italie")));
});

test("sorts pinned filters first, preserves position order, and groups by category", () => {
  const presets = [
    {
      id: "graham_net_net",
      family: "value_deep",
      name: "Graham Net-Net",
      description: "",
      sort_by: "composite_rank_score",
      sort_dir: "desc",
      rules: [],
    },
    {
      id: "saved:2",
      is_personal: true,
      family: PERSONAL_FILTERS_FAMILY_ID,
      category: "Deep Value & NCAV",
      position: 2,
      is_pinned: false,
      name: "NCAV + NNCW",
      description: "",
      sort_by: "score:uncle_stock_score",
      sort_dir: "desc",
      rules: [],
    },
    {
      id: "saved:3",
      is_personal: true,
      family: PERSONAL_FILTERS_FAMILY_ID,
      category: "Baggers & Multibaggers",
      position: 5,
      is_pinned: true,
      name: "Baggers Monde 2 2",
      description: "",
      sort_by: "score:uncle_stock_score",
      sort_dir: "desc",
      rules: [],
    },
    {
      id: "saved:1",
      is_personal: true,
      family: PERSONAL_FILTERS_FAMILY_ID,
      category: "Deep Value & NCAV",
      position: 0,
      is_pinned: false,
      name: "Abadie - deep val",
      description: "",
      sort_by: "score:uncle_stock_score",
      sort_dir: "desc",
      rules: [],
    },
  ];

  const grouped = groupPersonalFiltersByCategory(presets);
  assert.deepEqual(
    grouped.all.map(x => x.id),
    ["saved:3", "saved:1", "saved:2"],
  );
  assert.equal(grouped.pinned.length, 1);
  assert.deepEqual(
    grouped.groups.map(g => `${g.category}:${g.items.length}`),
    ["Baggers & Multibaggers:1", "Deep Value & NCAV:2"],
  );

  const merged = mergePersonalFiltersIntoPresets(presets, [presets[1]]);
  assert.deepEqual(
    merged.map(x => x.id),
    ["graham_net_net", "saved:2"],
  );
});

test("FinanceScreenerSavedModal obeys modern-ui CSS and event isolation invariants", () => {
  const css = fs.readFileSync(
    path.resolve(process.cwd(), "components/finance-screener-saved-modal.module.css"),
    "utf8",
  );
  assert.doesNotMatch(css, /transition\s*:\s*all\b/i);
  assert.match(css, /font-variant-numeric:\s*tabular-nums/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);

  const modalSrc = fs.readFileSync(
    path.resolve(process.cwd(), "components/finance-screener-saved-modal.tsx"),
    "utf8",
  );
  assert.match(modalSrc, /e\.stopPropagation\(\)/);
  assert.match(modalSrc, /role="dialog"/);
  assert.match(modalSrc, /aria-modal="true"/);
});
