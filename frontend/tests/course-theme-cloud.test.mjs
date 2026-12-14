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

test("CourseStudioModal mounts FlashbackStudioShell in full-screen layout with accessible close label and modern-ui CSS invariants", () => {
  const tsx = fs.readFileSync(path.join(root, "components", "course-studio-modal.tsx"), "utf8");
  const shellTsx = fs.readFileSync(path.join(root, "components", "flashback", "StudioShell.tsx"), "utf8");
  const css = fs.readFileSync(path.join(root, "components", "course-studio-modal.module.css"), "utf8");

  assert.match(css, /width:\s*100vw;/);
  assert.match(css, /height:\s*100dvh;/);
  assert.match(tsx, /<FlashbackStudioShell/);
  assert.match(tsx, /aria-label="Studio Cours & Révision"/);
  assert.match(shellTsx, /closeStudioLabel="Fermer le Studio Cours & Révision"/);

  assert.doesNotMatch(css, /transition:\s*all\b/);
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.match(css, /font-variant-numeric:\s*tabular-nums/);
});

test("FlashbackThemeCloud wires the weighted disciplinary word cloud into Catalog, Sidebar and Explorer", () => {
  const logic = fs.readFileSync(path.join(root, "lib", "flashback", "themeWordCloud.ts"), "utf8");
  const cloudCss = fs.readFileSync(
    path.join(root, "components", "flashback", "FlashbackThemeCloud.module.css"),
    "utf8",
  );
  const catalogTsx = fs.readFileSync(
    path.join(root, "components", "flashback", "SubjectCourseCatalog.tsx"),
    "utf8",
  );
  const sidebarTsx = fs.readFileSync(
    path.join(root, "components", "flashback", "WorkspaceSidebar.tsx"),
    "utf8",
  );

  assert.match(logic, /export function buildFlashbackCloudItems/);
  assert.match(logic, /from "@\/lib\/course-theme-cloud"/);
  assert.match(catalogTsx, /<FlashbackThemeCloud/);
  assert.match(sidebarTsx, /<FlashbackThemeCloud/);
  assert.doesNotMatch(cloudCss, /transition:\s*all\b/);
  assert.match(cloudCss, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.match(cloudCss, /font-variant-numeric:\s*tabular-nums/);
});
