import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import vm from "node:vm";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const libDir = path.resolve(__dirname, "../lib");

function loadTsModule(filename, deps = {}) {
  const src = readFileSync(path.join(libDir, filename), "utf8");
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2020,
      module: ts.ModuleKind.CommonJS,
    },
  }).outputText;
  const exportsObj = {};
  const moduleObj = { exports: exportsObj };
  const localRequire = (spec) => {
    if (deps[spec]) return deps[spec];
    throw new Error(`Unexpected require: ${spec}`);
  };
  vm.runInThisContext(`(function(exports, require, module) { ${transpiled}\n})`)(
    exportsObj,
    localRequire,
    moduleObj,
  );
  return moduleObj.exports;
}

const catalogMod = loadTsModule("miniature-paint-catalog.ts");
const colorMod = loadTsModule("miniature-paint-color.ts", {
  "./miniature-paint-catalog": catalogMod,
});
const mixerMod = loadTsModule("miniature-paint-mixer.ts", {
  "./miniature-paint-catalog": catalogMod,
  "./miniature-paint-color": colorMod,
});

const { MINIATURE_PAINTS } = catalogMod;
const {
  computeColorHarmony,
  computeHueShiftedRamp,
  deltaE2000,
  hexToHsl,
  rgbHueToRybHue,
  rybHueToRgbHue,
} = colorMod;
const {
  computePaintGradient,
  mixKubelkaMunk,
  mixNaiveRgb,
  simulatePaintOverPrimer,
  solvePaintMix,
} = mixerMod;

test("Kubelka-Munk : Bleu Outremer + Jaune Solaire produit un vert riche (pas gris RGB)", () => {
  const blue = MINIATURE_PAINTS.find((p) => p.id === "ultramarine_blue");
  const yellow = MINIATURE_PAINTS.find((p) => p.id === "solar_yellow");
  assert.ok(blue && yellow);

  const kmHex = mixKubelkaMunk([
    { hex: blue.hex, weight: 1, tintingStrength: blue.tintingStrength },
    { hex: yellow.hex, weight: 1, tintingStrength: yellow.tintingStrength },
  ]);
  const rgbHex = mixNaiveRgb([
    { hex: blue.hex, weight: 1 },
    { hex: yellow.hex, weight: 1 },
  ]);

  const kmHsl = hexToHsl(kmHex);
  const rgbHsl = hexToHsl(rgbHex);

  assert.ok(
    kmHsl.h >= 85 && kmHsl.h <= 165,
    `Teinte attendue dans le vert [85..165°], obtenu ${kmHsl.h.toFixed(1)}° (${kmHex})`,
  );
  assert.ok(
    kmHsl.s > rgbHsl.s + 15,
    `Saturation Kubelka-Munk (${kmHsl.s.toFixed(1)}%) doit dépasser RGB naïf (${rgbHsl.s.toFixed(1)}%)`,
  );
});

test("Roue RYB : complémentaire du Rouge (0°) est le Vert (120° RGB)", () => {
  assert.equal(Math.round(rybHueToRgbHue(0)), 0);
  assert.equal(Math.round(rybHueToRgbHue(180)), 120);
  assert.equal(Math.round(rgbHueToRybHue(120)), 180);

  const harm = computeColorHarmony("#C8242C", "complementary", "ryb");
  const comp = harm.swatches.find((s) => s.role.includes("Complémentaire"));
  assert.ok(comp);
  const compHue = hexToHsl(comp.hex).h;
  assert.ok(compHue >= 95 && compHue <= 150, `Complémentaire RYB du rouge attendue verte, obtenu ${compHue}°`);
});

test("Solveur inverse : trouve une recette fidèle en ratios simples et rejette < 2 peintures", () => {
  assert.deepEqual(solvePaintMix("#3B8ACA", [MINIATURE_PAINTS[0]]), []);

  const recipes = solvePaintMix("#3A7D44", MINIATURE_PAINTS, 3);
  assert.equal(recipes.length, 3);
  assert.ok(recipes[0].deltaE <= recipes[1].deltaE + 1.5);
  assert.ok(recipes[0].deltaE < 12, `Delta E attendu < 12, obtenu ${recipes[0].deltaE}`);
  assert.match(recipes[0].ratioLabel, /^\d+(:\d+){0,2}$/);
  assert.equal(recipes[0].primerPreviews.length, 3);
});

test("Simulation couvrance : 3 couches de jaune sur sous-couche noire sont plus proches du jaune qu'1 couche", () => {
  const yellowHex = "#F4C81E";
  const blackPrimer = "#1B1D21";
  const coat1 = simulatePaintOverPrimer(yellowHex, 0.38, blackPrimer, 1);
  const coat3 = simulatePaintOverPrimer(yellowHex, 0.38, blackPrimer, 3);

  assert.ok(
    deltaE2000(yellowHex, coat3) < deltaE2000(yellowHex, coat1),
    "3 couches doivent rapprocher le rendu de la teinte cible",
  );
});

test("Dégradés A -> B : détecte la zone boueuse sur Rouge -> Vert et propose un pivot vibrant", () => {
  const muddyGrad = computePaintGradient("#C8242C", "#1B6F42", 5);
  assert.equal(muddyGrad.directSteps.length, 5);
  assert.equal(muddyGrad.isMuddy, true);
  assert.ok(muddyGrad.muddyReason);
  assert.equal(muddyGrad.pivotSteps.length, 5);

  const smoothGrad = computePaintGradient("#1E3F98", "#147E84", 5);
  assert.equal(smoothGrad.isMuddy, false);
});

test("Hue Shifting : Zénithale chaude décale les lumières vers le chaud et les ombres vers le violet/bleu", () => {
  const ramp = computeHueShiftedRamp("#23784C", "warm_zenithal");
  assert.equal(ramp.steps.length, 5);

  const deep = ramp.steps.find((s) => s.id === "deep_shadow");
  const maxL = ramp.steps.find((s) => s.id === "max_light");
  assert.ok(deep && maxL);
  assert.notEqual(deep.shiftedHex, deep.naiveHex);
  assert.notEqual(maxL.shiftedHex, maxL.naiveHex);

  const neutral = computeHueShiftedRamp("#23784C", "neutral_studio");
  const neutralMax = neutral.steps.find((s) => s.id === "max_light");
  assert.ok(neutralMax);
  assert.equal(
    Math.round(hexToHsl(neutralMax.shiftedHex).h),
    Math.round(hexToHsl("#23784C").h),
  );
});
