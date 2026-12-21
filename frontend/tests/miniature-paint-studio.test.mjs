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

test("Atelier Peinture Figurines est câblé dans ToolsModal, StudioStandaloneShell, ChatApp et Slash Commands", () => {
  const toolsSrc = readSrc("components/tools-modal.tsx");
  assert.match(toolsSrc, /id:\s*"miniature-paint"/);
  assert.match(toolsSrc, /Atelier Peinture Figurines/);

  const shellSrc = readSrc("components/studio-standalone-shell.tsx");
  assert.match(shellSrc, /spec\.slug === "miniature-paint"/);
  assert.match(shellSrc, /<MiniaturePaintModal/);

  const chatSrc = readSrc("components/chat-app.tsx");
  assert.match(chatSrc, /case "miniature_paint":/);
  assert.match(chatSrc, /<MiniaturePaintModal/);

  const dispatcherSrc = readSrc("lib/chat-studio-dispatcher.ts");
  assert.match(dispatcherSrc, /command:\s*"peinture"/);
  assert.match(dispatcherSrc, /command:\s*"figurine"/);
});

test("MiniaturePaintModal monte les 6 onglets métier et utilise safe-storage", () => {
  const modalSrc = readSrc("components/miniature-paint-modal.tsx");
  assert.match(modalSrc, /MiniaturePaintWheelTab/);
  assert.match(modalSrc, /MiniaturePaintVolumesTab/);
  assert.match(modalSrc, /MiniaturePaintEffectsTab/);
  assert.match(modalSrc, /MiniaturePaintGradientsTab/);
  assert.match(modalSrc, /MiniaturePaintMixerTab/);
  assert.match(modalSrc, /MiniaturePaintHueShiftTab/);
  assert.match(modalSrc, /safeGetStorageItem/);
  assert.match(modalSrc, /safeSetStorageItem/);
});
