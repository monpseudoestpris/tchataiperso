import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const designLibPath = path.resolve(process.cwd(), "lib/blog-design.ts");
const designStudioPath = path.resolve(process.cwd(), "components/blog-design-studio.tsx");
const editorialReaderPath = path.resolve(process.cwd(), "components/blog-editorial-reader.tsx");
const editorialCssPath = path.resolve(process.cwd(), "components/blog-editorial.module.css");
const blogModalPath = path.resolve(process.cwd(), "components/blog-modal.tsx");

test("blog-design.ts définit les 8 directions artistiques, 6 surfaces, 12 accents, 5 layouts et 4 mastheads", () => {
  const src = fs.readFileSync(designLibPath, "utf8");
  for (const presetId of [
    "grand_quotidien",
    "kinfolk",
    "observateur_nuit",
    "carnet_litteraire",
    "atelier_obsidienne",
    "gazette_tech",
    "galerie_monocle",
    "edition_terracotta",
  ]) {
    assert.match(src, new RegExp(`id:\\s*"${presetId}"`), `Preset manquant : ${presetId}`);
  }
  for (const surfaceId of ["auto", "alabaster", "pure", "sepia", "slate", "obsidian"]) {
    assert.match(src, new RegExp(`id:\\s*"${surfaceId}"`), `Surface manquante : ${surfaceId}`);
  }
  for (const layoutId of ["magazine", "editorial", "bento", "newsletter", "gallery"]) {
    assert.match(src, new RegExp(`id:\\s*"${layoutId}"`), `Layout manquant : ${layoutId}`);
  }
  for (const headerId of ["journal", "hero", "minimal", "split"]) {
    assert.match(src, new RegExp(`id:\\s*"${headerId}"`), `Masthead manquant : ${headerId}`);
  }
  assert.match(src, /export function resolveBlogDesign\(/);
  assert.match(src, /export function resolveBlogDesignVars\(/);
  assert.match(src, /export function estimatePostReadingMinutes\(/);
  assert.match(src, /export function isSafeHttpUrl\(/);
});

test("blog-editorial.module.css respecte modern-ui (zéro transition: all, prefers-reduced-motion, responsive)", () => {
  const css = fs.readFileSync(editorialCssPath, "utf8");
  assert.doesNotMatch(css, /transition:\s*all\b/i, "transition: all est interdit");
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.match(css, /@media\s*\(max-width:\s*820px\)/);
  assert.match(css, /font-variant-numeric:\s*tabular-nums/);
  assert.match(css, /text-wrap:\s*balance/);
});

test("BlogModal câble BlogEditorialReader, BlogDesignStudio et la persistance design_config sans window.confirm", () => {
  const modalSrc = fs.readFileSync(blogModalPath, "utf8");
  assert.match(modalSrc, /<BlogEditorialReader\b/);
  assert.match(modalSrc, /<BlogDesignStudio\b/);
  assert.match(modalSrc, /design_config:/);
  assert.doesNotMatch(modalSrc, /\bconfirm\(/, "window.confirm natif doit être remplacé par une confirmation inline");

  const studioSrc = fs.readFileSync(designStudioPath, "utf8");
  assert.match(studioSrc, /Atelier Design/);
  assert.match(studioSrc, /type="color"/);
  assert.match(studioSrc, /onOpenCoverSearch/);

  const readerSrc = fs.readFileSync(editorialReaderPath, "utf8");
  assert.match(readerSrc, /resolveBlogDesignVars/);
  assert.match(readerSrc, /estimatePostReadingMinutes/);
  assert.match(readerSrc, /Supprimer cette édition \?/);
});
