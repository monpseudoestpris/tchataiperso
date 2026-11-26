import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const source = ts.transpileModule(readFileSync("lib/finance-watchlist-columns.ts", "utf8"), {
  compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
}).outputText;

const mod = {};
vm.runInThisContext(`(function(exports, require) { ${source}\n})`)(mod, () => ({}));

const {
  DEFAULT_WATCHLIST_COLUMNS,
  WATCHLIST_COLUMN_BY_KEY,
  WATCHLIST_COLUMN_PRESETS,
  compareWatchlistItemsByColumn,
  formatWatchlistCellValue,
  getWatchlistCellRawValue,
  hasTechnicalColumns,
  sanitizeWatchlistColumns,
} = mod;

test("sanitizeWatchlistColumns filters invalid keys, deduplicates and falls back to defaults", () => {
  assert.deepEqual(sanitizeWatchlistColumns(null), [...DEFAULT_WATCHLIST_COLUMNS]);
  assert.deepEqual(sanitizeWatchlistColumns(["unknown_col"]), [...DEFAULT_WATCHLIST_COLUMNS]);
  assert.deepEqual(
    sanitizeWatchlistColumns(["price", "rsi_14", "price", "bad_key", "pe_ttm"]),
    ["price", "rsi_14", "pe_ttm"],
  );
});

test("all presets only reference valid catalog keys", () => {
  for (const preset of WATCHLIST_COLUMN_PRESETS) {
    assert.ok(preset.columns.length > 0, `Preset ${preset.id} should not be empty`);
    for (const key of preset.columns) {
      assert.ok(WATCHLIST_COLUMN_BY_KEY.has(key), `Preset ${preset.id} references unknown key ${key}`);
    }
  }
});

test("hasTechnicalColumns detects timeframe-aware columns", () => {
  assert.equal(hasTechnicalColumns(["price", "pe_ttm", "roic_pct"]), false);
  assert.equal(hasTechnicalColumns(["price", "rsi_14"]), true);
  assert.equal(hasTechnicalColumns(["isopressure_20_50_dir"]), true);
});

test("formatWatchlistCellValue formats metrics, percentages, market cap and signals", () => {
  const pctCol = WATCHLIST_COLUMN_BY_KEY.get("change_1d_pct");
  const mcapCol = WATCHLIST_COLUMN_BY_KEY.get("market_cap");
  const rsiCol = WATCHLIST_COLUMN_BY_KEY.get("rsi_14");
  const dirCol = WATCHLIST_COLUMN_BY_KEY.get("supertrend_dir");
  const smaCol = WATCHLIST_COLUMN_BY_KEY.get("sma_golden_cross");
  assert.ok(pctCol && mcapCol && rsiCol && dirCol && smaCol);

  assert.deepEqual(formatWatchlistCellValue(pctCol, 2.345), { text: "+2.35%", tone: "up", pill: true });
  assert.deepEqual(formatWatchlistCellValue(pctCol, -1.5), { text: "-1.50%", tone: "down", pill: true });
  assert.equal(formatWatchlistCellValue(mcapCol, 2_450_000_000_000).text, "2.45 T");
  assert.equal(formatWatchlistCellValue(mcapCol, 95_000_000_000).text, "95.0 Md");
  assert.equal(formatWatchlistCellValue(rsiCol, 28.4).tone, "up");
  assert.equal(formatWatchlistCellValue(rsiCol, 74.1).tone, "down");
  assert.deepEqual(formatWatchlistCellValue(dirCol, 1), { text: "Haussier", tone: "up", pill: true });
  assert.deepEqual(formatWatchlistCellValue(smaCol, 2), { text: "Golden X", tone: "up", pill: true });
  assert.deepEqual(formatWatchlistCellValue(pctCol, null), { text: "—", tone: "neutral" });
});

test("compareWatchlistItemsByColumn sorts numeric indicators with nulls last", () => {
  const itemA = {
    id: "1",
    symbol: "AI.PA",
    yahoo_symbol: "AI.PA",
    eod_ticker: "AI.PA",
    name: "Air Liquide",
    exchange: "PA",
    currency: "EUR",
    position: 0,
    price: 175,
    change_1d_pct: 1.2,
    change_1w_pct: null,
    change_1m_pct: null,
    change_3m_pct: null,
    change_1y_pct: null,
    indicators: { pe_ttm: 28.4, rsi_14: 55 },
  };
  const itemB = {
    ...itemA,
    id: "2",
    symbol: "MC.PA",
    name: "LVMH",
    indicators: { pe_ttm: 21.0, rsi_14: null },
  };

  assert.equal(getWatchlistCellRawValue(itemA, "pe_ttm"), 28.4);
  assert.ok(compareWatchlistItemsByColumn(itemA, itemB, "pe_ttm", "asc") > 0);
  assert.ok(compareWatchlistItemsByColumn(itemA, itemB, "pe_ttm", "desc") < 0);
  assert.ok(compareWatchlistItemsByColumn(itemA, itemB, "rsi_14", "asc") < 0);
  assert.ok(compareWatchlistItemsByColumn(itemA, itemB, "rsi_14", "desc") < 0);
});
