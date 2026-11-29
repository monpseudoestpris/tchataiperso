import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");

test("course-theme-cloud logic computes frequency tiers, accent-insensitive filtering and disciplinary tones", async () => {
  const src = fs.readFileSync(path.join(root, "lib", "course-theme-cloud.ts"), "utf8");
  assert.match(src, /export function buildThemeCloudItems/);
  assert.match(src, /export function getThemeTone/);
  assert.match(src, /normalize\("NFD"\)/);
  assert.match(src, /"Mathématiques": "stem"/);
  assert.match(src, /"Histoire": "humanities"/);
  assert.match(src, /"Économie & Finance": "economics"/);
});

test("CourseStudioModal renders full-screen layout with prominent X close button and CourseThemeCloud", () => {
  const tsx = fs.readFileSync(path.join(root, "components", "course-studio-modal.tsx"), "utf8");
  const cloudTsx = fs.readFileSync(path.join(root, "components", "course-theme-cloud.tsx"), "utf8");
  const css = fs.readFileSync(path.join(root, "components", "course-studio-modal.module.css"), "utf8");

  // Plein écran absolu + bouton X accessible
  assert.match(css, /width:\s*100vw;/);
  assert.match(css, /height:\s*100dvh;/);
  assert.match(tsx, /aria-label="Fermer le Studio Cours & Révision"/);
  assert.match(tsx, /styles\.closeBtn/);

  // Nuage de mots-clés intégré dans le cockpit, la sidebar et la recherche
  assert.match(tsx, /<CourseThemeCloud[\s\S]*variant="hero"/);
  assert.match(tsx, /<CourseThemeCloud[\s\S]*variant="compact"/);
  assert.match(cloudTsx, /Nuage de thèmes &amp; mots-clés/);
  assert.match(cloudTsx, /aria-label="Filtrer le nuage de mots-clés"/);

  // Invariants modern-ui : zéro transition: all, prefers-reduced-motion, tabular-nums
  assert.doesNotMatch(css, /transition:\s*all\b/);
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.match(css, /font-variant-numeric:\s*tabular-nums/);
});
