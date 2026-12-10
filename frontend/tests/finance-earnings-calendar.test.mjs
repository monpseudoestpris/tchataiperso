import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const FRONTEND_DIR = path.resolve(import.meta.dirname, "..");

test("finance-api exposes earnings calendar helpers and types", () => {
  const src = fs.readFileSync(path.join(FRONTEND_DIR, "lib", "finance-api.ts"), "utf8");
  assert.match(src, /export async function fetchEarningsCalendar\(/);
  assert.match(src, /export async function syncEarningsCalendar\(/);
  assert.match(src, /export function formatEarningsDateShort\(/);
  assert.match(src, /export function formatEarningsCountdown\(/);
  assert.match(src, /export function formatEarningsTimingShort\(/);
});

test("finance-modal integrates mainTab 'earnings' and Hero Banner next_earnings pill", () => {
  const src = fs.readFileSync(path.join(FRONTEND_DIR, "components", "finance-modal.tsx"), "utf8");
  assert.match(src, /\|\s*"earnings"/);
  assert.match(src, /FinanceEarningsCalendarPanel/);
  assert.match(src, /data\.next_earnings/);
  assert.match(src, /dossier-calendrier/);
});

test("portfolio, watchlist and glossary expose next_earnings column and term", () => {
  const portSrc = fs.readFileSync(path.join(FRONTEND_DIR, "components", "finance-portfolio-panel.tsx"), "utf8");
  const wlSrc = fs.readFileSync(path.join(FRONTEND_DIR, "lib", "finance-watchlist-columns.ts"), "utf8");
  const glossSrc = fs.readFileSync(path.join(FRONTEND_DIR, "lib", "finance-glossary.ts"), "utf8");
  assert.match(portSrc, /id:\s*"next_earnings"/);
  assert.match(wlSrc, /key:\s*"next_earnings"/);
  assert.match(glossSrc, /next_earnings:\s*\{/);
});
