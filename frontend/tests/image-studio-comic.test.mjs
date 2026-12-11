import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

test("ImageStudioModal exposes the BD & Storyboard tab, comic preset, and Nano Banana 3 editing support", () => {
  const modalSrc = fs.readFileSync(
    path.join(rootDir, "components", "image-studio-modal.tsx"),
    "utf8",
  );

  assert.match(modalSrc, /type StudioTab = "create" \| "upscale" \| "svg" \| "comic"/);
  assert.match(modalSrc, /BD &amp; Storyboard/);
  assert.match(modalSrc, /Bande dessinée moderne humoristique/);
  assert.match(modalSrc, /<ImageStudioComicPanel/);
  assert.match(modalSrc, /<ImageStudioNb3Controls/);
  assert.match(modalSrc, /<ImageStudioLayerInspector/);
  assert.match(modalSrc, /"decompose_layers"/);
  assert.match(modalSrc, /supportsStudioEditing = isIdeogramSelected \|\| isNb3Selected/);
});

test("ImageStudioComicPanel embeds the exact default BD artistic direction (Do / Don't) and editable storyboard controls", () => {
  const comicSrc = fs.readFileSync(
    path.join(rootDir, "components", "image-studio-comic-panel.tsx"),
    "utf8",
  );

  assert.match(comicSrc, /Illustration de bande dessinée moderne au trait noir précis et expressif/);
  assert.match(comicSrc, /contours noirs nets à épaisseur modulée/);
  assert.match(comicSrc, /expressions faciales exagérées et expressives dans un registre humoristique/);
  assert.match(comicSrc, /décor hospitalier ni les textes de l'image de référence/);
  assert.match(comicSrc, /rendu photoréaliste, les textures picturales brutes/);
  assert.match(comicSrc, /\/images\/comic\/storyboard/);
  assert.match(comicSrc, /\/images\/comic\/render/);
  assert.match(comicSrc, /function movePanel/);
  assert.match(comicSrc, /function duplicatePanel/);
  assert.match(comicSrc, /function addCharacter/);
});

test("Nano Banana 3 controls cover 1K-8K, Thinking, Alpha, Grounding, Hex, Font, Layer Inspector, Upscale 8K and SVG Vertex", () => {
  const nb3Src = fs.readFileSync(
    path.join(rootDir, "components", "image-studio-nb3-controls.tsx"),
    "utf8",
  );
  const upscaleSrc = fs.readFileSync(
    path.join(rootDir, "components", "image-studio-upscale-panel.tsx"),
    "utf8",
  );
  const svgSrc = fs.readFileSync(
    path.join(rootDir, "components", "image-studio-svg-panel.tsx"),
    "utf8",
  );

  assert.match(nb3Src, /option value="8K"/);
  assert.match(nb3Src, /option value="TRANSPARENT"/);
  assert.match(nb3Src, /Grounding/);
  assert.match(nb3Src, /Inspecteur de calques RGBA/);
  assert.match(nb3Src, /onMoveLayer/);
  assert.match(upscaleSrc, /id:\s*"nano-banana-3"/);
  assert.match(upscaleSrc, /"8K"/);
  assert.match(svgSrc, /"nano-banana-3"/);
  assert.match(svgSrc, /engine:\s*svgEngine/);
});
