import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_DIR = path.resolve(__dirname, "..");

function readSrc(relPath) {
  return fs.readFileSync(path.join(FRONTEND_DIR, relPath), "utf8");
}

test("tools-preferences.ts expose les primitives pures de favoris, réorganisation et persistance sûre", () => {
  const src = readSrc("lib/tools-preferences.ts");
  assert.match(src, /safeGetStorageItem/);
  assert.match(src, /safeSetStorageItem/);
  assert.match(src, /export function normalizeToolsPreferences/);
  assert.match(src, /export function toggleToolFavorite/);
  assert.match(src, /export function reorderIdList/);
  assert.match(src, /export function moveIdByDelta/);
  assert.match(src, /export function applyCustomOrder/);
  assert.match(src, /export function resetToolsOrder/);
  assert.match(src, /export function useToolsPreferences/);
  assert.match(src, /useSyncExternalStore/);
});

test("ToolsModal et ToolsLinksSection prennent en charge favoris et mode Réorganiser", () => {
  const modalSrc = readSrc("components/tools-modal.tsx");
  assert.match(modalSrc, /useToolsPreferences/);
  assert.match(modalSrc, /applyCustomOrder/);
  assert.match(modalSrc, /Mes Favoris/);
  assert.match(modalSrc, /Réorganiser/);
  assert.match(modalSrc, /Réinitialiser l&apos;ordre|Réinitialiser l'ordre/);
  assert.match(modalSrc, /draggable=\{isReordering\}/);

  const linksSrc = readSrc("components/tools-links-section.tsx");
  assert.match(linksSrc, /onToggleFavorite/);
  assert.match(linksSrc, /isReordering/);
  assert.match(linksSrc, /applyCustomOrder/);
});

test("QuickGoogleLinks est monté globalement (Alt+G) et accessible depuis ChatApp, StudioStandaloneShell et Studio Cours", () => {
  const quickSrc = readSrc("components/quick-google-links.tsx");
  assert.match(quickSrc, /GOOGLE_LINKS/);
  assert.match(quickSrc, /useToolsPreferences/);
  assert.match(quickSrc, /isSafeExternalHttpUrl/);
  assert.match(quickSrc, /target="_blank"/);
  assert.match(quickSrc, /rel="noopener noreferrer"/);
  assert.match(quickSrc, /Alt\+G|altKey/);

  const layoutSrc = readSrc("app/layout.tsx");
  assert.match(layoutSrc, /GlobalQuickLinksHost/);

  const chatSrc = readSrc("components/chat-app.tsx");
  assert.match(chatSrc, /QuickGoogleLinksButton/);

  const standaloneSrc = readSrc("components/studio-standalone-shell.tsx");
  assert.match(standaloneSrc, /QuickGoogleLinksButton/);

  const flashbackSrc = readSrc("components/flashback/StudioShell.tsx");
  assert.match(flashbackSrc, /QuickGoogleLinksButton/);
});
