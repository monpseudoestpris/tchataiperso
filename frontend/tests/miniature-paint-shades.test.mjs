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
const shadesMod = loadTsModule("miniature-paint-shades.ts", {
  "./miniature-paint-catalog": catalogMod,
  "./miniature-paint-color": colorMod,
  "./miniature-paint-mixer": mixerMod,
});

const { MINIATURE_PAINTS } = catalogMod;
const { relativeLuminance } = colorMod;
const {
  SHADE_COLOR_FAMILIES,
  computeColorShadeGuide,
  detectColorFamily,
} = shadesMod;

test("detectColorFamily classe correctement les 12 familles représentatives", () => {
  const expected = [
    ["#5B2C8A", "violet"],
    ["#C8242C", "red"],
    ["#1E3F98", "blue"],
    ["#1B6F42", "green"],
    ["#F4C81E", "yellow"],
    ["#E35A1E", "orange"],
    ["#147E84", "turquoise"],
    ["#AA226B", "pink_magenta"],
    ["#7A4322", "brown"],
    ["#D89E7C", "skin"],
    ["#E8DEC4", "white_ivory"],
    ["#3A3E46", "gray_black"],
  ];

  for (const [hex, family] of expected) {
    assert.equal(
      detectColorFamily(hex),
      family,
      `HEX ${hex} attendu dans ${family}, obtenu ${detectColorFamily(hex)}`,
    );
  }
});

test("computeColorShadeGuide(Violet #5B2C8A) produit 8 nuances cohérentes et bien ordonnées en luminance", () => {
  const guide = computeColorShadeGuide("#5B2C8A");
  assert.equal(guide.familyId, "violet");
  assert.equal(guide.variants.length, 8);

  const byId = Object.fromEntries(guide.variants.map((v) => [v.id, v]));
  const lumVeryDark = relativeLuminance(byId.very_dark.predictedHex);
  const lumDark = relativeLuminance(byId.dark.predictedHex);
  const lumBase = relativeLuminance(byId.base.predictedHex);
  const lumLight = relativeLuminance(byId.light.predictedHex);
  const lumVeryLight = relativeLuminance(byId.very_light.predictedHex);

  assert.ok(
    lumVeryDark < lumDark && lumDark < lumBase,
    `Ombres violet attendues plus sombres que la base: ${lumVeryDark.toFixed(3)} < ${lumDark.toFixed(3)} < ${lumBase.toFixed(3)}`,
  );
  assert.ok(
    lumBase < lumLight && lumLight < lumVeryLight,
    `Lumières violet attendues plus claires que la base: ${lumBase.toFixed(3)} < ${lumLight.toFixed(3)} < ${lumVeryLight.toFixed(3)}`,
  );

  // Recettes concrètes pour Violet
  assert.ok(byId.dark.additives.some((a) => a.paintId === "ultramarine_blue"));
  assert.ok(byId.light.additives.some((a) => a.paintId === "bone_ivory"));
  assert.ok(byId.warmer.additives.some((a) => a.paintId === "imperial_magenta"));
});

test("Les 12 familles génèrent des HEX valides, des ratios non vides, des règles d'or et une progression de luminance cohérente", () => {
  assert.equal(SHADE_COLOR_FAMILIES.length, 12);

  for (const fam of SHADE_COLOR_FAMILIES) {
    const guide = computeColorShadeGuide(fam.sampleHex);
    assert.equal(guide.familyId, fam.id);
    assert.equal(guide.variants.length, 8);
    assert.ok(guide.darkenRule.length > 10);
    assert.ok(guide.lightenRule.length > 10);
    assert.ok(guide.pitfallWarning.length > 10);

    for (const v of guide.variants) {
      assert.match(v.predictedHex, /^#[0-9A-F]{6}$/);
      assert.ok(v.ratioLabel.length > 0);
      assert.ok(v.recipeText.length > 0);
      assert.ok(v.alternativeTip.length > 0);
    }

    const byId = Object.fromEntries(guide.variants.map((v) => [v.id, v]));
    const lumVeryDark = relativeLuminance(byId.very_dark.predictedHex);
    const lumDark = relativeLuminance(byId.dark.predictedHex);
    const lumBase = relativeLuminance(byId.base.predictedHex);
    const lumLight = relativeLuminance(byId.light.predictedHex);
    const lumVeryLight = relativeLuminance(byId.very_light.predictedHex);

    assert.ok(
      lumVeryDark < lumBase && lumDark < lumBase,
      `Famille ${fam.id}: very_dark (${byId.very_dark.predictedHex}) et dark (${byId.dark.predictedHex}) doivent être plus sombres que base (${byId.base.predictedHex})`,
    );
    assert.ok(
      lumLight > lumBase && lumVeryLight > lumBase,
      `Famille ${fam.id}: light (${byId.light.predictedHex}) et very_light (${byId.very_light.predictedHex}) doivent être plus clairs que base (${byId.base.predictedHex})`,
    );
  }
});

test("Repli peintures possédées : kit 6 primaires signale les additifs manquants et propose une recette de substitution", () => {
  const primaryIds = new Set([
    "titanium_white",
    "abyss_black",
    "solar_yellow",
    "vermilion_red",
    "ultramarine_blue",
    "burnt_sienna",
  ]);
  const primaryKit = MINIATURE_PAINTS.filter((p) => primaryIds.has(p.id));

  const guide = computeColorShadeGuide("#5B2C8A", { ownedPaints: primaryKit });
  const warmer = guide.variants.find((v) => v.id === "warmer");
  assert.ok(warmer);
  assert.deepEqual(warmer.missingOwnedPaintIds, ["imperial_magenta"]);
  assert.ok(warmer.ownedFallbackRecipe, "Une recette de repli doit être calculée avec le kit 6 primaires");
  assert.ok(warmer.ownedFallbackRecipe.ingredients.length >= 1);
  for (const ing of warmer.ownedFallbackRecipe.ingredients) {
    assert.ok(primaryIds.has(ing.paint.id), `Ingrédient de repli ${ing.paint.id} doit appartenir au kit possédé`);
  }
});

test("HEX invalide est normalisé proprement sans lever d'exception", () => {
  const guide = computeColorShadeGuide("not-a-color");
  assert.match(guide.baseHex, /^#[0-9A-F]{6}$/);
  assert.equal(guide.variants.length, 8);
});
