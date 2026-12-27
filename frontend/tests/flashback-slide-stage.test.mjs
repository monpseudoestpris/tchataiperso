import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const frontendRoot = path.resolve(import.meta.dirname, "..");

test("CourseSlideStage ajoute les flèches transparentes sur diapo, la navigation clavier et le plein écran", () => {
  const panelSrc = fs.readFileSync(
    path.join(frontendRoot, "components/flashback/StudioAndMasteryPanel.tsx"),
    "utf8",
  );
  const stageSrc = fs.readFileSync(
    path.join(frontendRoot, "components/flashback/CourseSlideStage.tsx"),
    "utf8",
  );
  const cssSrc = fs.readFileSync(
    path.join(frontendRoot, "components/flashback/CourseSlideStage.module.css"),
    "utf8",
  );

  // Intégration Sprout dans StudioAndMasteryPanel
  assert.match(panelSrc, /<CourseSlideStage/);
  assert.match(panelSrc, /slideStageRef\.current\?\.toggleFullscreen\(\)/);

  // Navigation clavier (flèches, PageUp/Down, Home/End, F, Escape) avec garde sur champs éditables
  assert.match(stageSrc, /ArrowLeft/);
  assert.match(stageSrc, /ArrowRight/);
  assert.match(stageSrc, /ev\.key === "f" \|\| ev\.key === "F"/);
  assert.match(stageSrc, /ev\.key === "Escape"/);
  assert.match(stageSrc, /isEditableElement/);
  assert.match(stageSrc, /requestFullscreen/);
  assert.doesNotMatch(stageSrc, /:\s*any\b/);

  // Flèches transparentes superposées + plein écran immersif + reduced-motion
  assert.match(cssSrc, /\.navArrowLeft/);
  assert.match(cssSrc, /\.navArrowRight/);
  assert.match(cssSrc, /\.stageFullscreen/);
  assert.match(cssSrc, /backdrop-filter:\s*blur/);
  assert.match(cssSrc, /prefers-reduced-motion:\s*reduce/);
  assert.doesNotMatch(cssSrc, /transition\s*:\s*all/i);
});
