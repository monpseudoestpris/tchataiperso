import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const FRONTEND_ROOT = path.resolve(import.meta.dirname, "..");

function readRel(relPath) {
  return fs.readFileSync(path.join(FRONTEND_ROOT, relPath), "utf8");
}

test("editorial-modals.css defines mobile full-screen and compact header rules for ModelModal & other modals", () => {
  const css = readRel("app/editorial-modals.css");
  assert.match(css, /@media\s*\(max-width:\s*760px\)/, "expected <=760px media query in editorial-modals.css");
  assert.match(css, /\.model-modal-container\s*\{[^}]*height:\s*100dvh;/s, "expected 100dvh mobile height on .model-modal-container");
  assert.match(css, /\.model-modal-badge-icon,\s*\.model-modal-header p\s*\{[^}]*display:\s*none;/s, "expected decorative icon & subtitle hidden on mobile");
  assert.match(css, /\.model-modal-toolbar\s*\{[^}]*flex-direction:\s*row;/s, "expected single-row search + sort toolbar on mobile");
  assert.match(css, /\.settings-modal-container\s*\{[^}]*height:\s*100dvh;/s, "expected 100dvh mobile height on .settings-modal-container");
  assert.match(css, /\.deepsearch-modal-container\s*\{[^}]*height:\s*100dvh;/s, "expected 100dvh mobile height on .deepsearch-modal-container");
  assert.match(css, /\.multi-agent-modal\s*\{[^}]*height:\s*100dvh;/s, "expected 100dvh mobile height on .multi-agent-modal");
});

test("ModelModal and ImageModelModal guard search auto-focus behind pointer: fine", () => {
  for (const file of ["components/model-modal.tsx", "components/image-model-modal.tsx"]) {
    const src = readRel(file);
    assert.match(src, /matchMedia\?\.\("\(\s*pointer:\s*fine\s*\)"\)\.matches/, `${file} must guard focus() behind (pointer: fine)`);
    assert.match(src, /aria-label="Actualiser la liste des modèles/, `${file} must have aria-label on refresh button`);
  }
});

test("ToolsModal and ModelPickerModal include mobile full-screen media queries", () => {
  for (const file of ["components/tools-modal.module.css", "components/model-picker-modal.module.css"]) {
    const css = readRel(file);
    assert.match(css, /@media\s*\(max-width:\s*640px\)/, `${file} must include @media (max-width: 640px)`);
    assert.match(css, /height:\s*100dvh;/, `${file} must use 100dvh on mobile`);
  }
});

test("Composer collapse bar is wired into chat-app.tsx and editorial-shell.css", () => {
  const chatApp = readRel("components/chat-app.tsx");
  assert.match(chatApp, /ComposerCollapseHandle/);
  assert.match(chatApp, /ComposerCollapsedDock/);
  assert.match(chatApp, /is-composer-collapsed/);

  const shellCss = readRel("app/editorial-shell.css");
  assert.match(shellCss, /\.chat-panel\.is-composer-collapsed\s+\.scroll-bottom/);
  assert.match(shellCss, /\.composer-area\.is-collapsed/);

  const barSrc = readRel("components/composer-collapse-bar.tsx");
  assert.match(barSrc, /aria-label="Réduire la zone de saisie"/);
  assert.match(barSrc, /aria-label="Afficher la zone de saisie"/);
  assert.match(barSrc, /aria-label="Interrompre la génération"/);
});
