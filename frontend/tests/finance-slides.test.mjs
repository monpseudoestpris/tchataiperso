import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const FRONTEND_DIR = path.resolve(process.cwd());

test("finance-modal and finance-dossier-panel wire the Fiche Slides sub-tab and shortcut", () => {
  const modalSrc = fs.readFileSync(path.join(FRONTEND_DIR, "components", "finance-modal.tsx"), "utf8");
  const dossierSrc = fs.readFileSync(path.join(FRONTEND_DIR, "components", "finance-dossier-panel.tsx"), "utf8");

  assert.match(modalSrc, /import \{ FinanceSlidesPanel \} from "@\/components\/finance-slides-panel";/);
  assert.match(modalSrc, /\| "slides"/);
  assert.match(modalSrc, /onClick=\{\(\) => setActiveTab\("slides"\)\}/);
  assert.match(modalSrc, /<span>Fiche Slides<\/span>/);
  assert.match(modalSrc, /onOpenSlides=\{\(\) => setActiveTab\("slides"\)\}/);
  assert.match(modalSrc, /<FinanceSlidesPanel/);

  assert.match(dossierSrc, /onOpenSlides\?: \(\) => void;/);
  assert.match(dossierSrc, /onClick=\{onOpenSlides\}/);
});

test("finance-slides-panel exposes 1..5 slides selector, 3 hand-drawn styles, keyboard/mouse carousel navigation, brief editor, lightbox and PDF/PNG exports", () => {
  const panelSrc = fs.readFileSync(path.join(FRONTEND_DIR, "components", "finance-slides-panel.tsx"), "utf8");
  const apiSrc = fs.readFileSync(path.join(FRONTEND_DIR, "lib", "finance-slides-api.ts"), "utf8");

  assert.match(panelSrc, /SLIDE_COUNT_OPTIONS:\s*readonly FinanceSlideCount\[\]\s*=\s*\[1,\s*2,\s*3,\s*4,\s*5\]/);
  assert.match(panelSrc, /sketchnote_fun/);
  assert.match(panelSrc, /comics_pop/);
  assert.match(panelSrc, /whiteboard_markers/);
  assert.match(panelSrc, /ArrowLeft/);
  assert.match(panelSrc, /ArrowRight/);
  assert.match(panelSrc, /Slide précédente/);
  assert.match(panelSrc, /Slide suivante/);
  assert.match(panelSrc, /Diaporama/);
  assert.match(panelSrc, /Grille/);
  assert.match(panelSrc, /Perspectives web/);
  assert.match(panelSrc, /Gemini 4 Neon/);
  assert.match(panelSrc, /Nano Banana 3/);
  assert.match(panelSrc, /Télécharger PDF/);
  assert.match(panelSrc, /Éditer le brief/);
  assert.match(panelSrc, /Redessiner cette slide/);
  assert.match(panelSrc, /role="dialog"/);

  assert.match(apiSrc, /\/api\/finance\/slides\/generate-stream/);
  assert.match(apiSrc, /\/finance\/slides\/presets/);
  assert.match(apiSrc, /\/slides\/\$\{slideNumber\}\/regenerate/);
  assert.match(apiSrc, /\/api\/finance\/slides\/\$\{encodeURIComponent\(deckId\)\}\/pdf/);
});
