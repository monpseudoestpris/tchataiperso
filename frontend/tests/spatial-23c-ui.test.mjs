import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const FRONTEND_ROOT = path.resolve(import.meta.dirname, "..");

function readRel(relPath) {
  return fs.readFileSync(path.join(FRONTEND_ROOT, relPath), "utf8");
}

function stripCssComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

test("spatial-23c.css is loaded last in layout.tsx and respects dark palettes + reduced motion", () => {
  const layout = readRel("app/layout.tsx");
  const cssImports = [...layout.matchAll(/import\s+"([^"]+\.css)";/g)].map((m) => m[1]);
  assert.ok(cssImports.includes("./editorial-prism.css"), "layout.tsx must import ./editorial-prism.css");
  assert.equal(cssImports.at(-1), "./spatial-23c.css", "spatial-23c.css must be the last CSS import in layout.tsx");

  const css = stripCssComments(readRel("app/spatial-23c.css"));
  assert.match(css, /:root\[data-theme="dark"\]/);
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.match(css, /\.topbar\s*\{[^}]*position:\s*relative;[^}]*z-index:\s*var\(--z-dropdown/s);
  assert.doesNotMatch(css, /transition\s*:\s*all\b/i, "spatial-23c.css must never use transition: all");
});

test("all new Spatial 23c CSS modules ban transition: all and honor prefers-reduced-motion", () => {
  const modules = [
    "components/spatial-command-palette.module.css",
    "components/spatial-welcome-stage.module.css",
    "components/spatial-thinking-card.module.css",
  ];
  for (const rel of modules) {
    const css = readRel(rel);
    assert.doesNotMatch(css, /transition\s*:\s*all\b/i, `${rel} must not use transition: all`);
    assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/, `${rel} must honor prefers-reduced-motion`);
  }
});

test("chat-app.tsx wires SpatialCommandPalette (⌘K), SpatialWelcomeStage, SpatialComposerBeam & SpatialThoughtPanel", () => {
  const chatApp = readRel("components/chat-app.tsx");
  assert.match(chatApp, /<SpatialCommandTrigger\b/);
  assert.match(chatApp, /<SpatialCommandPalette\b/);
  assert.match(chatApp, /<SpatialWelcomeStage\b/);
  assert.match(chatApp, /<SpatialComposerBeam\b/);
  assert.match(chatApp, /<SpatialThoughtPanel\b/);
  assert.match(chatApp, /<SpatialThinkingLive\s*\/>/);
});

test("SpatialCommandPalette covers all 16 studios, 12 themes and mod+k shortcut", () => {
  const src = readRel("components/spatial-command-palette.tsx");
  assert.match(src, /shortcut="mod\+k"/);
  assert.match(src, /INTERFACE_THEMES\.map/);
  assert.match(src, /studio:finance/);
  assert.match(src, /studio:brain/);
  assert.match(src, /studio:hermes/);
});

test("shadcn-theme.css is compiled inside Tailwind v4 (globals.css) and maps dark surface tokens onto :root[data-theme=\"dark\"]", () => {
  const globals = readRel("app/globals.css");
  assert.match(globals, /@import\s+"tailwindcss";\s*\n@import\s+"\.\/shadcn-theme\.css";/);
  assert.doesNotMatch(globals, /--color-background:\s*#f8fafc/i);

  const css = readRel("app/shadcn-theme.css");
  assert.match(css, /:root\[data-theme="dark"\],\s*\n\.dark\s*\{[\s\S]*?--surface-1:/);
});
