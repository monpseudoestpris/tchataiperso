import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

test("DynamicComponents Studio covers Wizard, Lego Bricks, ADR-0006 Sandbox, Pinning and modern-ui invariants", () => {
  const clientSrc = fs.readFileSync(
    path.join(rootDir, "lib", "dynamic-components.ts"),
    "utf8",
  );
  const rendererSrc = fs.readFileSync(
    path.join(rootDir, "components", "dynamic-component-renderer.tsx"),
    "utf8",
  );
  const richWidgetsSrc = fs.readFileSync(
    path.join(rootDir, "components", "dynamic-component-rich-widgets.tsx"),
    "utf8",
  );
  const geoMindmapSrc = fs.readFileSync(
    path.join(rootDir, "components", "dynamic-component-geo-mindmap.tsx"),
    "utf8",
  );
  const rendererCss = fs.readFileSync(
    path.join(rootDir, "components", "dynamic-component-renderer.module.css"),
    "utf8",
  );
  const builderSrc = fs.readFileSync(
    path.join(rootDir, "components", "dynamic-component-builder.tsx"),
    "utf8",
  );
  const brickCardsSrc = fs.readFileSync(
    path.join(rootDir, "components", "dynamic-component-brick-cards.tsx"),
    "utf8",
  );
  const studyChartsSrc = fs.readFileSync(
    path.join(rootDir, "components", "dynamic-component-study-charts.tsx"),
    "utf8",
  );
  const blankSheetSrc = fs.readFileSync(
    path.join(rootDir, "components", "dynamic-component-blank-sheet.tsx"),
    "utf8",
  );
  const modalSrc = fs.readFileSync(
    path.join(rootDir, "components", "dynamic-components-modal.tsx"),
    "utf8",
  );
  const modalCss = fs.readFileSync(
    path.join(rootDir, "components", "dynamic-components-modal.module.css"),
    "utf8",
  );
  const toolsModalSrc = fs.readFileSync(
    path.join(rootDir, "components", "tools-modal.tsx"),
    "utf8",
  );
  const dispatcherSrc = fs.readFileSync(
    path.join(rootDir, "lib", "chat-studio-dispatcher.ts"),
    "utf8",
  );

  // 1. Slash commands & Toolbox pinning
  assert.match(dispatcherSrc, /command:\s*"composants"/);
  assert.match(dispatcherSrc, /command:\s*"composant"/);
  assert.match(toolsModalSrc, /Mes Composants Épinglés/);
  assert.match(toolsModalSrc, /Mes Composants/);

  // 2. Dual conception mode (Wizard <-> Lego Bricks) & Split-Screen
  assert.match(builderSrc, /Mode Wizard/);
  assert.match(builderSrc, /Briques Lego/);
  assert.match(modalSrc, /splitWorkspace/);
  assert.match(modalSrc, /Aperçu Interactif en Direct/);

  // 3. Security ADR-0006: sandboxed iframe without allow-same-origin + postMessage verification
  const artifactFrameSrc = fs.readFileSync(
    path.join(rootDir, "components", "dynamic-component-artifact-frame.tsx"),
    "utf8",
  );
  assert.match(artifactFrameSrc, /sandbox="allow-scripts allow-forms allow-modals allow-downloads"/);
  assert.doesNotMatch(rendererSrc, /allow-same-origin/);
  assert.doesNotMatch(artifactFrameSrc, /allow-same-origin/);
  assert.match(rendererSrc, /ev\.source !== iframeWin/);

  // 4. Rich visual widget bricks (Study revision toolkit + Histograms/Curves + Geo/MindMap)
  for (const kind of [
    "map",
    "mind_map",
    "checklist",
    "timeline",
    "kanban",
    "comparison",
    "flashcards",
    "quiz",
    "cloze",
    "study_sheet",
    "exam_drill",
    "blank_sheet",
    "histogram",
    "line_chart",
    "radar_chart",
    "progress_bars",
    "schedule_grid",
    "decision_matrix",
    "accordion",
  ]) {
    assert.match(clientSrc, new RegExp(`kind:\\s*"${kind}"`));
  }
  assert.match(clientSrc, /sanitizeComponentOptionLabel/);
  assert.match(modalSrc, /modalFullscreen/);
  assert.match(modalSrc, /builderCollapsed/);
  assert.match(modalCss, /container-type:\s*inline-size/);
  assert.match(rendererCss, /@container\s*\(max-width:/);

  // 4b. Direction artistique & design sur-mesure (zéro dangerouslySetInnerHTML pour les logos SVG)
  const themeSrc = fs.readFileSync(
    path.join(rootDir, "components/dynamic-component-theme.tsx"),
    "utf8",
  );
  const designEditorSrc = fs.readFileSync(
    path.join(rootDir, "components/dynamic-component-design-editor.tsx"),
    "utf8",
  );
  assert.doesNotMatch(themeSrc, /dangerouslySetInnerHTML/);
  assert.match(themeSrc, /svgToSafeDataUri/);
  assert.match(themeSrc, /ComponentHeroBanner/);
  assert.match(themeSrc, /botanical_fresh/);
  assert.match(themeSrc, /color-mix\(in srgb/);
  assert.match(designEditorSrc, /generateComponentDesignBackground/);
  assert.match(builderSrc, /5\. Design & Identité/);
  assert.match(rendererSrc, /ComponentHeroBanner/);
  assert.match(modalSrc, /ComponentCustomLogo/);
  assert.doesNotMatch(themeSrc, /:\s*any\b/);
  assert.doesNotMatch(designEditorSrc, /:\s*any\b/);
  assert.match(richWidgetsSrc, /MapBrickWidget/);
  assert.match(richWidgetsSrc, /MindMapBrickWidget/);
  assert.match(studyChartsSrc, /LearnQuiz/);
  assert.match(studyChartsSrc, /LearnCloze/);
  assert.match(studyChartsSrc, /StudySheetBrickWidget/);
  assert.match(studyChartsSrc, /ExamDrillBrickWidget/);
  assert.match(studyChartsSrc, /MultiChartBrickWidget/);
  assert.match(blankSheetSrc, /BlankSheetBrickWidget/);
  assert.match(blankSheetSrc, /Soumettre ma Page Blanche au Correcteur/);
  assert.match(geoMindmapSrc, /import\("maplibre-gl"\)/);
  assert.match(geoMindmapSrc, /import\("markmap-view"\)/);
  assert.match(geoMindmapSrc, /projection:\s*\{\s*type:\s*"mercator"\s*\}/);
  assert.match(geoMindmapSrc, /tile\.openstreetmap\.org/);
  assert.match(geoMindmapSrc, /tile\.opentopomap\.org/);
  assert.doesNotMatch(geoMindmapSrc, /cartocdn\.com/);
  assert.doesNotMatch(geoMindmapSrc, /openfreemap\.org/);
  assert.match(geoMindmapSrc, /mapMarkerAnchor/);
  assert.match(geoMindmapSrc, /escapeHtml/);
  assert.match(brickCardsSrc, /Décrivez précisément ce que vous voulez dans cette brique/);
  assert.match(brickCardsSrc, /ActiveCapabilityBricksConfig/);
  assert.match(rendererSrc, /resolveBrickData/);
  assert.match(richWidgetsSrc, /ChecklistBrickWidget/);
  assert.match(richWidgetsSrc, /WeightedMixInputWidget/);
  assert.match(clientSrc, /type:\s*"weighted_mix"/);
  assert.match(clientSrc, /TRAVEL_STYLE_OPTIONS/);

  // 5. modern-ui strict invariants: 0 `: any`, 0 `transition: all`, 0 raw hex in CSS modules, tabular-nums & reduced-motion
  for (const src of [
    clientSrc,
    rendererSrc,
    richWidgetsSrc,
    geoMindmapSrc,
    studyChartsSrc,
    blankSheetSrc,
    brickCardsSrc,
    builderSrc,
    modalSrc,
  ]) {
    assert.doesNotMatch(src, /:\s*any\b/);
  }
  for (const css of [rendererCss, modalCss]) {
    assert.doesNotMatch(css, /transition\s*:\s*all/i);
    assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/);
    assert.match(css, /prefers-reduced-motion:\s*reduce/);
    assert.match(css, /tabular-nums/);
  }
});
