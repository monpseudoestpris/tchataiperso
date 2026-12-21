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

test("Le studio Fiches de Lecture (books) est câblé dans ToolsModal, Shell, Palette et ChatApp", () => {
  const toolsSrc = readSrc("components/tools-modal.tsx");
  assert.match(toolsSrc, /id:\s*"books"/);
  assert.match(toolsSrc, /newTabSlug:\s*"books"/);

  const shellSrc = readSrc("components/studio-standalone-shell.tsx");
  assert.match(shellSrc, /spec\.slug === "books"/);
  assert.match(shellSrc, /<BookSheetsModal/);

  const paletteSrc = readSrc("components/spatial-command-palette.tsx");
  assert.match(paletteSrc, /value:\s*"studio:books"/);

  const chatSrc = readSrc("components/chat-app.tsx");
  assert.match(chatSrc, /case "books":/);
  assert.match(chatSrc, /<BookSheetsModal/);

  const dispatcherSrc = readSrc("lib/chat-studio-dispatcher.ts");
  assert.match(dispatcherSrc, /command:\s*"livre"/);
  assert.match(dispatcherSrc, /command:\s*"fiche-livre"/);

  const registrySrc = readSrc("lib/studio-standalone-registry.ts");
  assert.match(registrySrc, /slug:\s*"books"/);
  assert.match(registrySrc, /"livre"/);
});
