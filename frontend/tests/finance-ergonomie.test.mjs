import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const ROOT = path.resolve(import.meta.dirname, "..");

function readRel(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), "utf8");
}

function loadTsModule(relPath, mocks = {}) {
  const tsCode = readRel(relPath);
  const { outputText } = ts.transpileModule(tsCode, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const mod = { exports: {} };
  const fakeRequire = id => {
    if (id in mocks) return mocks[id];
    throw new Error(`Unexpected require(${id}) in ${relPath}`);
  };
  vm.runInNewContext(outputText, {
    module: mod,
    exports: mod.exports,
    require: fakeRequire,
    URL,
    Date,
    Set,
    Map,
    Math,
    Number,
    String,
    Array,
    JSON,
    Object,
  });
  return mod.exports;
}

test("finance-nav-prefs handles breadcrumbs, storage resume, and LRU 8 recent tickers", () => {
  const store = new Map();
  const navPrefs = loadTsModule("lib/finance-nav-prefs.ts", {
    "./safe-storage": {
      safeGetStorageItem: k => (store.has(k) ? store.get(k) : null),
      safeSetStorageItem: (k, v) => {
        store.set(k, v);
        return true;
      },
      safeRemoveStorageItem: k => store.delete(k),
    },
  });

  // Fil d'Ariane clair
  assert.deepEqual(Array.from(navPrefs.getFinanceBreadcrumb("fundamentals", "AI.PA")), [
    "Finance",
    "Fiche Valeur",
    "AI.PA",
  ]);
  assert.deepEqual(Array.from(navPrefs.getFinanceBreadcrumb("sectors")), [
    "Finance",
    "Marchés & Secteurs",
    "Secteurs",
  ]);
  assert.deepEqual(Array.from(navPrefs.getFinanceBreadcrumb("insiders")), [
    "Finance",
    "Résultats & Insiders",
    "Insiders",
  ]);

  // Reprise du dernier onglet et alias portfolio_generator -> portfolio
  navPrefs.saveLastFinanceTab("portfolio_generator");
  assert.equal(navPrefs.loadLastFinanceTab(), "portfolio");
  navPrefs.saveLastFinanceTab("screener");
  assert.equal(navPrefs.loadLastFinanceTab(), "screener");
  navPrefs.saveLastFinanceTab("unknown_tab");
  assert.equal(navPrefs.loadLastFinanceTab(), "screener");

  // Reprise du dernier symbole
  navPrefs.saveLastFinanceSymbol("MC.PA");
  assert.equal(navPrefs.loadLastFinanceSymbol(), "MC.PA");

  // LRU 8 titres avec déduplication insensible à la casse
  for (let i = 1; i <= 10; i += 1) {
    navPrefs.recordRecentFinanceTicker({
      symbol: `S${i}.PA`,
      target: `S${i}.PA`,
      name: `Société ${i}`,
      price: 100 + i,
      currency: "EUR",
    });
  }
  let recents = navPrefs.loadRecentFinanceTickers();
  assert.equal(recents.length, 8);
  assert.equal(recents[0].symbol, "S10.PA");
  assert.equal(recents[7].symbol, "S3.PA");

  // Re-visiter un titre existant le remonte en tête sans doublon
  recents = navPrefs.recordRecentFinanceTicker({
    symbol: "s5.pa",
    target: "S5.PA",
    name: "Société 5 (maj)",
    price: 205,
    currency: "EUR",
  });
  assert.equal(recents.length, 8);
  assert.equal(recents[0].target, "S5.PA");
  assert.equal(recents.filter(x => x.target.toUpperCase() === "S5.PA").length, 1);
});

test("finance-omnisearch searches 4 blocks accent-insensitively with live stock values", () => {
  const omni = loadTsModule("lib/finance-omnisearch.ts");

  const fakeData = {
    symbol: "AI.PA",
    eod_ticker: "AI.PA",
    currency: "EUR",
    price: 175.4,
    change_percent: 1.25,
    next_earnings: { report_date: "2027-02-18" },
    financial_stats: {
      valuation: { market_cap: "100 Md", pe_trailing: "24.5" },
      profitability: { total_revenue: "27 Md" },
      analysts: { target_mean: "198", recommendation: "BUY" },
    },
  };

  const fakeDossier = {
    symbol: "AI.PA",
    currency: "EUR",
    header: { market_cap: 100e9, dividend_yield_pct: 2.1, beta: 0.72, ih_score: 7.5 },
    capital_valuation: { pe_ttm: 24.5, roe_ttm: 14.2 },
    annual_tables: {
      profitability: [{ key: "roic", values: [11.2, 12.8] }],
      solvency: [{ key: "nd_ebitda", values: [1.4] }],
      distribution: [{ key: "payout_fcf", values: [52] }],
      piotroski: { latest_score: 8 },
      altman: { latest_score: 3.9 },
    },
    intrinsic_valuation: {
      summary: { corrected: { intrinsic_value: 205.5, margin_of_safety_pct: 14.6 } },
      cost_of_capital: { wacc_pct: 7.85 },
    },
    uncle_stock_scores: {
      summary: { uncle_stock_score_verified: 78 },
      items: [
        {
          id: "greenblatt",
          name: "Greenblatt Magic Formula",
          category: "Value",
          available: true,
          verified: { display_value: "82%" },
        },
      ],
    },
    news: { items: [{ title: "Résultats solides" }] },
  };

  // Recherche sans accent sur "piotroski" -> trouve la valeur live "8/9"
  const piotroskiHits = omni.searchFinanceOmnisearch({
    query: "piotroski",
    watchlist: [],
    recentTickers: [],
    catalogMatches: [],
    currentKeys: new Set(["AI.PA"]),
    data: fakeData,
    dossier: fakeDossier,
    glossaryItems: [{ id: "piotroski_f", title: "F-Score Piotroski", category: "Scores", summary: "Score sur 9" }],
  });
  const stockPio = piotroskiHits.find(r => r.group === "stock_data" && r.id === "stk-piotroski");
  assert.ok(stockPio);
  assert.equal(stockPio.valuePreview, "8/9");
  assert.ok(piotroskiHits.some(r => r.group === "glossary"));

  // Recherche ROIC -> valeur live
  const roicHits = omni.searchStockDataLocally("roic", fakeData, fakeDossier);
  assert.equal(roicHits[0]?.id, "stk-roic");
  assert.equal(roicHits[0]?.valuePreview, "ROIC 12.8%");

  // Recherche d'écran sans accent ("thematique" ou "13f")
  const screenHits = omni.searchFinanceOmnisearch({
    query: "thematique 13f",
    watchlist: [],
    recentTickers: [],
    catalogMatches: [],
    currentKeys: new Set(),
    data: null,
    dossier: null,
  });
  assert.ok(screenHits.some(r => r.group === "screens" && r.id === "scr-thematic"));

  // Recherche glossaire / cours ("buffett")
  const buffettHits = omni.searchFinanceOmnisearch({
    query: "buffett",
    watchlist: [],
    recentTickers: [],
    catalogMatches: [],
    currentKeys: new Set(),
    data: fakeData,
    dossier: fakeDossier,
  });
  assert.ok(buffettHits.some(r => r.group === "glossary" && r.id === "guide-buffett"));

  // Recherche vide -> expose Récents + Écrans + Raccourcis action active
  const emptyHits = omni.searchFinanceOmnisearch({
    query: "",
    watchlist: [],
    recentTickers: [{ symbol: "MC.PA", target: "MC.PA", name: "LVMH", price: 612, currency: "EUR", visitedAt: 1 }],
    catalogMatches: [],
    currentKeys: new Set(),
    data: fakeData,
    dossier: fakeDossier,
  });
  assert.ok(emptyHits.some(r => r.group === "recent"));
  assert.ok(emptyHits.some(r => r.group === "stock_data"));
  assert.ok(emptyHits.some(r => r.group === "screens"));
});

test("finance ergonomic redesign wires sidebar, header tools menu, compact header, quick filter, and 6-tab Fiche Valeur", () => {
  const modal = readRel("components/finance-modal.tsx");
  const dossier = readRel("components/finance-dossier-panel.tsx");
  const helpModal = readRel("components/finance-help-modal.tsx");
  const glossaryPanel = readRel("components/finance-help-glossary-panel.tsx");

  assert.match(modal, /<FinanceSidebarNav/);
  assert.match(modal, /<FinanceHeaderToolsMenu/);
  assert.match(modal, /<FinanceStockCompactHeader/);
  assert.match(modal, /<FinanceStockQuickFilter/);
  assert.match(modal, /onOmnisearchAction=\{handleOmnisearchAction\}/);
  assert.match(modal, /finance-header-breadcrumb/);
  assert.match(modal, /finance-group-subnav/);

  // 6 onglets de niveau 1 Fiche Valeur
  assert.match(modal, /<span>Synthèse<\/span>/);
  assert.match(modal, /<span>Valorisation &amp; Scores<\/span>/);
  assert.match(modal, /<span>Finances &amp; Ratios<\/span>/);
  assert.match(modal, /<span>Concurrents &amp; Parties<\/span>/);
  assert.match(modal, /<span>Actualités<\/span>/);
  assert.match(modal, /<span>Studio IA &amp; Docs<\/span>/);

  // Pilotage contrôlé de FinanceDossierPanel
  assert.match(dossier, /forcedSubTab\?:/);
  assert.match(dossier, /hideInternalSubTabs\?:/);
  assert.match(dossier, /onDossierLoaded\?:/);

  // Pré-filtrage glossaire depuis Omnisearch
  assert.match(helpModal, /initialGlossaryQuery/);
  assert.match(glossaryPanel, /initialQuery/);
});

test("new finance ergonomic CSS modules obey motion, tabular-nums, and zero transition:all invariants", () => {
  const cssFiles = [
    "components/finance-header-tools-menu.module.css",
    "components/finance-sidebar-nav.module.css",
    "components/finance-stock-compact-header.module.css",
    "components/finance-stock-quick-filter.module.css",
    "components/finance-global-ticker-search.module.css",
  ];
  for (const rel of cssFiles) {
    const css = readRel(rel);
    assert.doesNotMatch(css, /transition:\s*all\b/i, `${rel} must not use transition: all`);
    assert.match(css, /prefers-reduced-motion:\s*reduce/i, `${rel} must honor prefers-reduced-motion`);
  }
  for (const rel of [
    "components/finance-sidebar-nav.module.css",
    "components/finance-stock-compact-header.module.css",
    "components/finance-stock-quick-filter.module.css",
  ]) {
    const css = readRel(rel);
    assert.match(css, /font-variant-numeric:\s*tabular-nums/i, `${rel} must use tabular-nums`);
  }
});
