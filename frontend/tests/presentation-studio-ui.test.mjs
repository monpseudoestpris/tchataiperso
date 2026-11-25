import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

test("PresentationStudioModal enforces NotebookLM features, Nano Banana Pro default, and modern-ui invariants", () => {
  const modalSrc = fs.readFileSync(
    path.join(rootDir, "components", "presentation-studio-modal.tsx"),
    "utf8",
  );
  const sourcesSrc = fs.readFileSync(
    path.join(rootDir, "components", "presentation-sources-panel.tsx"),
    "utf8",
  );
  const stageSrc = fs.readFileSync(
    path.join(rootDir, "components", "presentation-stage-viewer.tsx"),
    "utf8",
  );
  const cssSrc = fs.readFileSync(
    path.join(rootDir, "components", "presentation-studio-modal.module.css"),
    "utf8",
  );
  const toolsSrc = fs.readFileSync(
    path.join(rootDir, "components", "tools-modal.tsx"),
    "utf8",
  );

  // 1. Modèle par défaut Nano Banana Pro
  assert.match(modalSrc, /google\/gemini-3-pro-image/);
  assert.match(sourcesSrc, /Nano Banana Pro/);

  // 2. Ingestion PDF, .doc et .docx + texte + bibliothèque
  assert.match(sourcesSrc, /accept="\.pdf,\.doc,\.docx,\.txt,\.md,\.csv,\.json"/);
  assert.match(sourcesSrc, /Planches Visuelles 16:9/);
  assert.match(sourcesSrc, /Diaporama Hybride/);

  // 3. Exports PDF 16:9, HTML autonome et Mode Présentateur
  assert.match(stageSrc, /PDF 16:9/);
  assert.match(stageSrc, /HTML autonome/);
  assert.match(stageSrc, /Notes d&apos;orateur/);

  // 4. Câblage ToolsModal
  assert.match(toolsSrc, /Studio Présentations/);
  assert.match(toolsSrc, /onOpenPresentations/);

  // 5. Invariants modern-ui : pas de `transition: all`, présence de `tabular-nums`, et 0 `: any`
  assert.doesNotMatch(cssSrc, /transition\s*:\s*all/i);
  assert.match(cssSrc, /font-variant-numeric:\s*tabular-nums/);
  for (const src of [modalSrc, sourcesSrc, stageSrc]) {
    assert.doesNotMatch(src, /:\s*any\b/);
  }
});
