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

test("earnings calendar panel supports ±1 year presets, custom date inputs and watchlist_names", () => {
  const calSrc = fs.readFileSync(path.join(FRONTEND_DIR, "components", "finance-earnings-calendar.tsx"), "utf8");
  const apiSrc = fs.readFileSync(path.join(FRONTEND_DIR, "lib", "finance-api.ts"), "utf8");
  assert.match(apiSrc, /"followed"/);
  assert.match(apiSrc, /watchlist_names\?:\s*string\[\]/);
  assert.match(calSrc, /EARNINGS_MAX_WINDOW_DAYS\s*=\s*365/);
  assert.match(calSrc, /"pm_1y"/);
  assert.match(calSrc, /"reported_1y"/);
  assert.match(calSrc, /type="date"/);
  assert.match(calSrc, /item\.watchlist_names/);
});

test("chat-app mounts EarningsTodayAlertModal and alert storage deduplicates per user and day", () => {
  const chatSrc = fs.readFileSync(path.join(FRONTEND_DIR, "components", "chat-app.tsx"), "utf8");
  const modalSrc = fs.readFileSync(path.join(FRONTEND_DIR, "components", "earnings-today-alert-modal.tsx"), "utf8");
  const storageSrc = fs.readFileSync(path.join(FRONTEND_DIR, "lib", "earnings-alert-storage.ts"), "utf8");
  assert.match(chatSrc, /EarningsTodayAlertModal/);
  assert.match(modalSrc, /scope:\s*"followed"/);
  assert.match(modalSrc, /role="dialog"/);
  assert.match(storageSrc, /clair_earnings_alert_dismissed/);
  assert.match(storageSrc, /getUnseenEarningsSymbols/);
  assert.match(storageSrc, /writeDismissedEarningsSymbols/);
});


test("EarningsTodayAlertModal integrates monthly watchlist dividends via fetchUpcomingDividends", () => {
  const apiSrc = fs.readFileSync(path.join(FRONTEND_DIR, "lib", "finance-api.ts"), "utf8");
  const modalSrc = fs.readFileSync(path.join(FRONTEND_DIR, "components", "earnings-today-alert-modal.tsx"), "utf8");
  const storageSrc = fs.readFileSync(path.join(FRONTEND_DIR, "lib", "earnings-alert-storage.ts"), "utf8");
  assert.match(apiSrc, /export async function fetchUpcomingDividends/);
  assert.match(apiSrc, /\/finance\/dividends-upcoming/);
  assert.match(storageSrc, /export function buildDividendAlertKey/);
  assert.match(modalSrc, /fetchUpcomingDividends/);
  assert.match(modalSrc, /Dividendes du mois/);
  assert.match(modalSrc, /buildDividendAlertKey/);
});
