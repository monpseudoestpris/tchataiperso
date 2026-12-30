import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");

function readRel(relPath) {
  return fs.readFileSync(path.join(root, relPath), "utf8");
}

test("CourseDefinitionsPanel + CourseTripleViewer — zone Définitions à connaître floutée au clic", () => {
  const panel = readRel("components/flashback/CourseDefinitionsPanel.tsx");
  const css = readRel("components/flashback/CourseDefinitionsPanel.module.css");
  const viewer = readRel("components/flashback/CourseTripleViewer.tsx");

  // Composant Définitions à connaître
  assert.match(panel, /Définitions à connaître/);
  assert.match(panel, /Cliquer pour révéler/);
  assert.match(panel, /Tout révéler/);
  assert.match(panel, /Tout masquer/);
  assert.match(panel, /aria-expanded=\{isRevealed\}/);
  assert.match(panel, /SmartMathContent/);
  assert.match(panel, /\/definitions\/custom/);
  assert.match(panel, /OFFLINE_DISABLED_REASON/);

  // Floutage CSS + prefers-reduced-motion
  assert.match(css, /filter:\s*blur\(/);
  assert.match(css, /user-select:\s*none/);
  assert.match(css, /prefers-reduced-motion/);

  // Intégration dans CourseTripleViewer
  assert.match(viewer, /CourseDefinitionsPanel/);
  assert.match(viewer, /<span>Définitions<\/span>/);
  assert.match(viewer, /definitionsOpen/);
});
