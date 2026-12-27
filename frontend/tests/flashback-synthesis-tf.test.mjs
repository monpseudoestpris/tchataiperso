import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const FRONTEND_ROOT = path.resolve(import.meta.dirname, "..");

test("CourseSynthesisTfPanel expose les 4 niveaux, Neon High, l'affichage simultané des 20 questions et la validation aveugle", () => {
  const panelSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, "components/flashback/CourseSynthesisTfPanel.tsx"),
    "utf8",
  );
  assert.match(panelSrc, /TARGET_QUESTIONS = 20/);
  assert.match(panelSrc, /"decouverte"/);
  assert.match(panelSrc, /"approfondi"/);
  assert.match(panelSrc, /"exigeant"/);
  assert.match(panelSrc, /"boss"/);
  assert.match(panelSrc, /Neon High/);
  assert.match(panelSrc, /sans te dire lesquelles/);
  assert.match(panelSrc, /\/api\/flashback\/themes\/.*\/synthesis-tf/);

  const viewerSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, "components/flashback/CourseTripleViewer.tsx"),
    "utf8",
  );
  assert.match(viewerSrc, /CourseSynthesisTfPanel/);
  assert.match(viewerSrc, /Synthèse V\/F/);
  // Non-régression : passer l'UUID DB activeCourse.theme_id et jamais le thème visuel CSS `themeId` ("auto")
  assert.match(viewerSrc, /<CourseWhyItMattersCard[\s\S]*?themeId=\{activeCourse\.theme_id\}/);
  assert.match(viewerSrc, /<CourseSynthesisTfPanel[\s\S]*?themeId=\{activeCourse\.theme_id\}/);
});
