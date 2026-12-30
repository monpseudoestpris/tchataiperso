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

function parseCatalogItems(src) {
  const items = [];
  const blockRegex =
    /\{\s*id:\s*"([^"]+)",\s*title:\s*"([^"]+)",\s*desc:\s*"([^"]+)",\s*url:\s*"([^"]+)",\s*domain:\s*"([^"]+)",\s*badge:\s*"([^"]+)",\s*category:\s*"(ai|workspace|services)",/g;
  let match;
  while ((match = blockRegex.exec(src)) !== null) {
    items.push({
      id: match[1],
      title: match[2],
      desc: match[3],
      url: match[4],
      domain: match[5],
      badge: match[6],
      category: match[7],
    });
  }
  return items;
}

test("external-links-catalog.ts contient les 32 liens Google valides, uniques et en HTTPS", () => {
  const src = readSrc("lib/external-links-catalog.ts");
  const items = parseCatalogItems(src);

  assert.equal(items.length, 32, `32 liens Google attendus, trouvé ${items.length}`);

  const ids = new Set();
  const urls = new Set();
  const byCategory = { ai: 0, workspace: 0, services: 0 };

  for (const item of items) {
    assert.ok(!ids.has(item.id), `ID dupliqué : ${item.id}`);
    ids.add(item.id);
    assert.ok(!urls.has(item.url), `URL dupliquée : ${item.url}`);
    urls.add(item.url);

    const parsed = new URL(item.url);
    assert.equal(parsed.protocol, "https:", `Protocole HTTPS requis pour ${item.id}`);
    assert.ok(parsed.hostname.length > 0, `Hostname requis pour ${item.id}`);
    byCategory[item.category] += 1;
  }

  assert.equal(byCategory.ai, 11, "11 outils IA & Google Labs attendus");
  assert.equal(byCategory.workspace, 11, "11 outils Google Workspace attendus");
  assert.equal(byCategory.services, 10, "10 services & médias Google attendus");

  // Vérifie la présence explicite des outils phares demandés
  for (const expectedId of [
    "google-flow",
    "google-flow-music",
    "google-notebooklm",
    "google-ai-studio",
    "google-gemini",
    "google-gmail",
    "google-docs",
    "google-drive",
    "google-sheets",
    "google-slides",
    "google-youtube",
  ]) {
    assert.ok(ids.has(expectedId), `Outil attendu manquant : ${expectedId}`);
  }
});

test("isSafeExternalHttpUrl impose strictement https://", () => {
  const src = readSrc("lib/external-links-catalog.ts");
  assert.match(src, /export function isSafeExternalHttpUrl/);
  assert.match(src, /parsed\.protocol === "https:"/);
});

test("ToolsModal et ToolsLinksSection intègrent la zone Liens avec onglet dédié, sous-filtres et liens sécurisés", () => {
  const toolsSrc = readSrc("components/tools-modal.tsx");
  assert.match(toolsSrc, /ToolsLinksSection/);
  assert.match(toolsSrc, /"links"/);
  assert.match(toolsSrc, /<span>Liens<\/span>/);

  const sectionSrc = readSrc("components/tools-links-section.tsx");
  assert.match(sectionSrc, /GOOGLE_LINKS/);
  assert.match(sectionSrc, /GOOGLE_LINK_CATEGORIES/);
  assert.match(sectionSrc, /isSafeExternalHttpUrl/);
  assert.match(sectionSrc, /target="_blank"/);
  assert.match(sectionSrc, /rel="noopener noreferrer"/);
  assert.match(sectionSrc, /Connexion requise/);
});

test("SpatialCommandPalette expose les liens Google depuis GOOGLE_LINKS", () => {
  const paletteSrc = readSrc("components/spatial-command-palette.tsx");
  assert.match(paletteSrc, /GOOGLE_LINKS/);
  assert.match(paletteSrc, /isSafeExternalHttpUrl/);
  assert.match(paletteSrc, /Liens Google/);
});
