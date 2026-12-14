import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, "..");

async function loadHelperModule() {
  const source = readFileSync(path.join(frontendRoot, "lib/finance-global-ticker-helpers.ts"), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const encoded = Buffer.from(outputText, "utf8").toString("base64");
  return import(`data:text/javascript;base64,${encoded}`);
}

const SAMPLE_WATCHLIST = [
  {
    id: "wl-1",
    list_id: "list-1",
    symbol: "AI.PA",
    eod_ticker: "AI.PA",
    yahoo_symbol: "AI.PA",
    name: "Air Liquide",
    exchange: "PA",
    currency: "EUR",
    price: 175.4,
    change_1d_pct: 1.2,
  },
  {
    id: "wl-2",
    list_id: "list-1",
    symbol: "MC.PA",
    eod_ticker: "MC.PA",
    yahoo_symbol: "MC.PA",
    name: "LVMH",
    exchange: "PA",
    currency: "EUR",
    price: 612.0,
    change_1d_pct: -0.5,
  },
  {
    id: "wl-3",
    list_id: "list-1",
    symbol: "AAPL.US",
    eod_ticker: "AAPL.US",
    yahoo_symbol: "AAPL",
    name: "Apple Inc.",
    exchange: "US",
    currency: "USD",
    price: 228.5,
    change_1d_pct: 0.8,
  },
];

test("resolveMainTabAfterGlobalTickerSelect stays on ticker tabs and routes global tabs to fundamentals", async () => {
  const helpers = await loadHelperModule();
  assert.equal(helpers.isTickerScopedMainTab("fundamentals"), true);
  assert.equal(helpers.isTickerScopedMainTab("chart_tech"), true);
  assert.equal(helpers.isTickerScopedMainTab("screener"), false);
  assert.equal(helpers.isTickerScopedMainTab("portfolio"), false);

  assert.equal(helpers.resolveMainTabAfterGlobalTickerSelect("fundamentals"), "fundamentals");
  assert.equal(helpers.resolveMainTabAfterGlobalTickerSelect("chart_tech"), "chart_tech");
  assert.equal(helpers.resolveMainTabAfterGlobalTickerSelect("screener"), "fundamentals");
  assert.equal(helpers.resolveMainTabAfterGlobalTickerSelect("search_indices"), "fundamentals");
  assert.equal(helpers.resolveMainTabAfterGlobalTickerSelect("sectors"), "fundamentals");
});

test("getAdjacentWatchlistItems wraps around cleanly", async () => {
  const helpers = await loadHelperModule();
  const keysFirst = helpers.buildCurrentTickerKeys("AI.PA", "AI.PA", "AI.PA");
  const adjFirst = helpers.getAdjacentWatchlistItems(SAMPLE_WATCHLIST, keysFirst);
  assert.equal(adjFirst.prev?.symbol, "AAPL.US");
  assert.equal(adjFirst.next?.symbol, "MC.PA");

  const keysUnknown = helpers.buildCurrentTickerKeys("MSFT.US");
  const adjUnknown = helpers.getAdjacentWatchlistItems(SAMPLE_WATCHLIST, keysUnknown);
  assert.equal(adjUnknown.prev?.symbol, "AAPL.US");
  assert.equal(adjUnknown.next?.symbol, "AI.PA");

  const adjSingle = helpers.getAdjacentWatchlistItems([SAMPLE_WATCHLIST[0]], keysFirst);
  assert.equal(adjSingle.prev, null);
  assert.equal(adjSingle.next, null);
});

test("buildGlobalTickerOptions deduplicates watchlist vs catalog and adds direct lookup", async () => {
  const helpers = await loadHelperModule();
  const currentKeys = helpers.buildCurrentTickerKeys("AI.PA", "AI.PA", "AI.PA");
  const options = helpers.buildGlobalTickerOptions({
    searchText: "lvm",
    watchlist: SAMPLE_WATCHLIST,
    catalogMatches: [
      {
        symbol: "MC",
        eod_ticker: "MC.PA",
        yahoo_symbol: "MC.PA",
        name: "LVMH Moet Hennessy",
        exchange: "PA",
        sector: "Consumer Cyclical",
        cached: true,
      },
      {
        symbol: "RMS",
        eod_ticker: "RMS.PA",
        yahoo_symbol: "RMS.PA",
        name: "Hermes International",
        exchange: "PA",
        sector: "Consumer Cyclical",
        cached: false,
      },
    ],
    currentKeys,
  });

  const mcEntries = options.filter(o => o.target === "MC.PA");
  assert.equal(mcEntries.length, 1);
  assert.equal(mcEntries[0].source, "watchlist");

  const rmsEntry = options.find(o => o.target === "RMS.PA");
  assert.ok(rmsEntry);
  assert.equal(rmsEntry.source, "catalog");

  const directEntry = options.find(o => o.source === "direct");
  assert.ok(directEntry);
  assert.equal(directEntry.target, "lvm");
});

test("finance-modal.tsx mounts FinanceGlobalTickerSearch in the general header and polls background sync", () => {
  const src = readFileSync(path.join(frontendRoot, "components/finance-modal.tsx"), "utf8");
  assert.ok(src.includes("<FinanceGlobalTickerSearch"));
  assert.ok(src.includes("fetchTickerSyncStatus"));
  assert.ok(src.includes("handleGlobalSelectTicker"));
  assert.ok(!src.includes("handleSearchSubmit"));
});
