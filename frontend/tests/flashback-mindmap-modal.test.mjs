import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const frontendRoot = path.resolve(import.meta.dirname, "..");

test("MindmapFlowCanvas utilise MindmapNodeModal avec couleurs sémantiques, animation ressort et relief", () => {
  const canvasSrc = fs.readFileSync(
    path.join(frontendRoot, "components/flashback/MindmapFlowCanvas.tsx"),
    "utf8",
  );
  const modalSrc = fs.readFileSync(
    path.join(frontendRoot, "components/flashback/MindmapNodeModal.tsx"),
    "utf8",
  );
  const cssSrc = fs.readFileSync(
    path.join(frontendRoot, "components/flashback/MindmapNodeModal.module.css"),
    "utf8",
  );

  // Intégration Sprout et fermeture Escape sans fermer le plein écran par erreur
  assert.match(canvasSrc, /<MindmapNodeModal/);
  assert.match(canvasSrc, /ev\.code === "Escape" && !inspectorOpen/);

  // Accessibilité, propagation couleur sémantique et isolation des événements pointer/wheel
  assert.match(modalSrc, /role="dialog"/);
  assert.match(modalSrc, /aria-modal="true"/);
  assert.match(modalSrc, /--node-accent/);
  assert.match(modalSrc, /onPointerDown=\{\(ev\) => ev\.stopPropagation\(\)\}/);
  assert.match(modalSrc, /ev\.code === "Escape"/);
  assert.doesNotMatch(modalSrc, /:\s*any\b/);

  // Couleurs, animation ressort 3D, relief multicouche et respect reduced-motion
  assert.match(cssSrc, /@keyframes mindmapModalPopIn/);
  assert.match(cssSrc, /@keyframes mindmapHeaderSheen/);
  assert.match(cssSrc, /box-shadow:/);
  assert.match(cssSrc, /prefers-reduced-motion:\s*reduce/);
  assert.doesNotMatch(cssSrc, /transition\s*:\s*all/i);
});
