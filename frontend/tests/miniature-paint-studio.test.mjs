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

test("Atelier Peinture Figurines est câblé dans ToolsModal, StudioStandaloneShell, ChatApp et Slash Commands", () => {
  const toolsSrc = readSrc("components/tools-modal.tsx");
  assert.match(toolsSrc, /id:\s*"miniature-paint"/);
  assert.match(toolsSrc, /Atelier Peinture Figurines/);

  const shellSrc = readSrc("components/studio-standalone-shell.tsx");
  assert.match(shellSrc, /spec\.slug === "miniature-paint"/);
  assert.match(shellSrc, /<MiniaturePaintModal/);

  const chatSrc = readSrc("components/chat-app.tsx");
  assert.match(chatSrc, /case "miniature_paint":/);
  assert.match(chatSrc, /<MiniaturePaintModal/);

  const dispatcherSrc = readSrc("lib/chat-studio-dispatcher.ts");
  assert.match(dispatcherSrc, /command:\s*"peinture"/);
  assert.match(dispatcherSrc, /command:\s*"figurine"/);
});

test("MiniaturePaintModal monte les 8 onglets métier et utilise safe-storage", () => {
  const modalSrc = readSrc("components/miniature-paint-modal.tsx");
  assert.match(modalSrc, /MiniaturePaintWheelTab/);
  assert.match(modalSrc, /MiniaturePaintVolumesTab/);
  assert.match(modalSrc, /MiniaturePaintEffectsTab/);
  assert.match(modalSrc, /MiniaturePaintGradientsTab/);
  assert.match(modalSrc, /MiniaturePaintShadesTab/);
  assert.match(modalSrc, /MiniaturePaintMixerTab/);
  assert.match(modalSrc, /MiniaturePaintHueShiftTab/);
  assert.match(modalSrc, /MiniaturePaintTipsTab/);
  assert.match(modalSrc, /safeGetStorageItem/);
  assert.match(modalSrc, /safeSetStorageItem/);

  const shellSrc = readSrc("components/studio-standalone-shell.tsx");
  assert.match(shellSrc, /initialTab === "shades"/);
  assert.match(shellSrc, /initialTab === "tips"/);
});

test("Les 8 guides HTML d'aide peinture existent, sont 100 % hors-ligne et câblés sur chaque sous-onglet", () => {
  const expectedGuides = [
    ["wheel", "peinture-roue-harmonies.html"],
    ["volumes", "peinture-volumes-3d.html"],
    ["effects", "peinture-nmm-metaux.html"],
    ["gradients", "peinture-degrades.html"],
    ["shades", "peinture-teintes-melanges.html"],
    ["mixer", "peinture-melanges-couvrance.html"],
    ["hueshift", "peinture-decalage-teinte.html"],
    ["tips", "peinture-astuces-pro.html"],
  ];

  const guidesRegistrySrc = readSrc("lib/miniature-paint-guides.ts");
  for (const [tabId, filename] of expectedGuides) {
    assert.match(guidesRegistrySrc, new RegExp(`${tabId}:\\s*\\{`));
    assert.ok(
      guidesRegistrySrc.includes(`/guides/${filename}`),
      `Registre doit référencer /guides/${filename}`,
    );

    const htmlPath = path.join(FRONTEND_DIR, "public/guides", filename);
    assert.ok(fs.existsSync(htmlPath), `Guide HTML manquant : ${htmlPath}`);
    const html = fs.readFileSync(htmlPath, "utf8");
    assert.match(html, /^<!doctype html>/i, `${filename} doit être du HTML5 valide`);
    assert.match(html, /lang="fr"/, `${filename} doit déclarer lang="fr"`);
    assert.match(html, /data-theme=/, `${filename} doit supporter data-theme`);
    assert.match(html, /À quoi ça sert/i, `${filename} doit expliquer à quoi sert l'onglet`);
    assert.match(html, /Théorie/i, `${filename} doit expliquer la théorie`);
    assert.match(html, /<svg\b/i, `${filename} doit contenir au moins un schéma SVG`);
    assert.doesNotMatch(
      html,
      /https?:\/\//i,
      `${filename} ne doit contenir aucune URL externe (100 % hors-ligne)`,
    );
  }

  const modalSrc = readSrc("components/miniature-paint-modal.tsx");
  assert.match(modalSrc, /MiniaturePaintHelpModal/);
  assert.match(modalSrc, /MINIATURE_PAINT_GUIDES/);
  assert.match(modalSrc, /helpGuideTab === null/);
});
