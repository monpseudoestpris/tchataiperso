import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const FRONTEND_ROOT = path.resolve(import.meta.dirname, "..");

test("interior studio is registered across modules, standalone shell, palette and slash commands", () => {
  const userModules = fs.readFileSync(path.join(FRONTEND_ROOT, "lib/user-modules.ts"), "utf8");
  const registry = fs.readFileSync(path.join(FRONTEND_ROOT, "lib/studio-standalone-registry.ts"), "utf8");
  const shell = fs.readFileSync(path.join(FRONTEND_ROOT, "components/studio-standalone-shell.tsx"), "utf8");
  const dispatcher = fs.readFileSync(path.join(FRONTEND_ROOT, "lib/chat-studio-dispatcher.ts"), "utf8");
  const aiTier = fs.readFileSync(path.join(FRONTEND_ROOT, "lib/ai-tier-store.ts"), "utf8");

  assert.match(userModules, /id:\s*"interior"/);
  assert.match(registry, /slug:\s*"interior"/);
  assert.match(shell, /spec\.slug === "interior"/);
  assert.match(dispatcher, /command:\s*"deco"/);
  assert.match(aiTier, /"\/api\/interior\/",\s*"interior"/);
});

test("interior color wheel & harmony engine covers 60/30/10 and black/white neutrals", () => {
  const apiSrc = fs.readFileSync(path.join(FRONTEND_ROOT, "lib/interior-api.ts"), "utf8");
  const wheelSrc = fs.readFileSync(path.join(FRONTEND_ROOT, "components/interior-color-wheel.tsx"), "utf8");
  const sliderSrc = fs.readFileSync(path.join(FRONTEND_ROOT, "components/interior-before-after-slider.tsx"), "utf8");
  const chatSrc = fs.readFileSync(path.join(FRONTEND_ROOT, "components/interior-architect-chat.tsx"), "utf8");

  assert.match(apiSrc, /INTERIOR_NEUTRAL_SWATCHES/);
  assert.match(apiSrc, /#FFFFFF/);
  assert.match(apiSrc, /#000000/);
  assert.match(apiSrc, /mode === "black_white"/);
  assert.match(apiSrc, /mode === "neutrals_accent"/);
  assert.match(wheelSrc, /Noirs, Blancs & Neutres/);
  assert.match(wheelSrc, /onSavePaintToMaterials/);
  assert.match(sliderSrc, /role="slider"/);
  assert.match(sliderSrc, /ArrowLeft/);
  assert.match(sliderSrc, /Plein écran/);
  assert.match(sliderSrc, /createPortal/);
  assert.match(sliderSrc, /sliderZoomHud/);
  assert.match(sliderSrc, /ZoomIn/);
  assert.match(chatSrc, /Générer ce rendu/);
  assert.match(chatSrc, /AiPremiumToggle scope="interior"/);
});

test("interior studio includes interactive 2D floorplan drawer with architectural tools and PNG export", () => {
  const drawerSrc = fs.readFileSync(path.join(FRONTEND_ROOT, "components/interior-floorplan-drawer.tsx"), "utf8");
  const modalSrc = fs.readFileSync(path.join(FRONTEND_ROOT, "components/interior-studio-modal.tsx"), "utf8");

  assert.match(drawerSrc, /Dessiner le plan 2D/);
  assert.match(drawerSrc, /kind: "wall"/);
  assert.match(drawerSrc, /kind: "door"/);
  assert.match(drawerSrc, /kind: "window"/);
  assert.match(drawerSrc, /kind: "furniture"/);
  assert.match(drawerSrc, /segmentLengthMeters/);
  assert.match(drawerSrc, /Déplacer \/ Ajuster/);
  assert.match(drawerSrc, /hitSelectedHandle/);
  assert.match(drawerSrc, /translateShape/);
  assert.match(drawerSrc, /Pivoter 90°/);
  assert.match(drawerSrc, /Enregistrer le plan dans la pièce/);
  assert.match(modalSrc, /InteriorFloorplanDrawer/);
  assert.match(modalSrc, /Repartir de :/);
  assert.match(modalSrc, /Rendus déjà générés/);
  assert.match(modalSrc, /1\. Scanner photos/);
  assert.match(modalSrc, /2\. Plan 2D IA/);
  assert.match(modalSrc, /Description architecturale plein écran/);
  assert.match(modalSrc, /handleDropMaterialOnPhoto/);
  assert.match(modalSrc, /Envoyés au rendu :/);
  assert.match(drawerSrc, /Déduire par IA/);
  assert.match(drawerSrc, /ZoomIn/);
  assert.match(drawerSrc, /ZoomOut/);
});
