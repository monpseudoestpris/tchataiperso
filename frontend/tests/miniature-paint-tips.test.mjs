import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import vm from "node:vm";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const libDir = path.resolve(__dirname, "../lib");

function loadTsModule(filename) {
  const src = readFileSync(path.join(libDir, filename), "utf8");
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2020,
      module: ts.ModuleKind.CommonJS,
    },
  }).outputText;
  const exportsObj = {};
  const moduleObj = { exports: exportsObj };
  vm.runInThisContext(`(function(exports, require, module) { ${transpiled}\n})`)(
    exportsObj,
    () => {
      throw new Error("Unexpected require");
    },
    moduleObj,
  );
  return moduleObj.exports;
}

const tipsMod = loadTsModule("miniature-paint-tips.ts");
const { TIP_CATEGORIES, PRO_PAINT_TIPS, filterProPaintTips } = tipsMod;

test("PRO_PAINT_TIPS est exhaustif (>= 45 astuces), couvre les 9 catégories sans doublon d'id", () => {
  assert.equal(TIP_CATEGORIES.length, 9);
  assert.ok(
    PRO_PAINT_TIPS.length >= 45,
    `Attendu >= 45 astuces, obtenu ${PRO_PAINT_TIPS.length}`,
  );

  const ids = new Set();
  const catIds = new Set(TIP_CATEGORIES.map((c) => c.id));
  const countsByCat = new Map();

  for (const tip of PRO_PAINT_TIPS) {
    assert.ok(!ids.has(tip.id), `Doublon d'id détecté : ${tip.id}`);
    ids.add(tip.id);
    assert.ok(catIds.has(tip.category), `Catégorie inconnue : ${tip.category}`);
    assert.ok(tip.title.length > 5);
    assert.ok(tip.trick.length > 15);
    assert.ok(tip.why.length > 15);
    assert.ok(tip.benchTip.length > 15);
    assert.ok(Array.isArray(tip.tags) && tip.tags.length > 0);
    countsByCat.set(tip.category, (countsByCat.get(tip.category) ?? 0) + 1);
  }

  for (const cat of TIP_CATEGORIES) {
    assert.ok(
      (countsByCat.get(cat.id) ?? 0) >= 4,
      `Catégorie ${cat.id} doit contenir au moins 4 astuces`,
    );
  }

  // Vérification de la présence des astuces incontournables
  const allIds = new Set(PRO_PAINT_TIPS.map((t) => t.id));
  for (const mustHave of [
    "colors-yellow-over-pink",
    "prep-zenithal",
    "brush-two-thin-coats",
    "faces-eyes-first",
    "fx-battle-damage",
    "basing-matte-then-gloss",
    "workflow-strip-ipa",
  ]) {
    assert.ok(allIds.has(mustHave), `Astuce clé manquante : ${mustHave}`);
  }
});

test("filterProPaintTips filtre par catégorie, niveau, favoris et recherche insensible aux accents", () => {
  const zenithalHits = filterProPaintTips(PRO_PAINT_TIPS, { query: "zenithal" });
  assert.ok(zenithalHits.some((t) => t.id === "prep-zenithal"));

  const yellowPinkHits = filterProPaintTips(PRO_PAINT_TIPS, { query: "jaune" });
  assert.ok(yellowPinkHits.some((t) => t.id === "colors-yellow-over-pink"));

  const facesOnly = filterProPaintTips(PRO_PAINT_TIPS, { category: "faces" });
  assert.ok(facesOnly.length >= 4);
  assert.ok(facesOnly.every((t) => t.category === "faces"));

  const malinOnly = filterProPaintTips(PRO_PAINT_TIPS, { level: "malin" });
  assert.ok(malinOnly.length >= 10);
  assert.ok(malinOnly.every((t) => t.level === "malin"));

  const favOnly = filterProPaintTips(PRO_PAINT_TIPS, {
    onlyFavorites: true,
    favoriteIds: ["colors-yellow-over-pink", "fx-battle-damage"],
  });
  assert.equal(favOnly.length, 2);
});
