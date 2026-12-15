import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import ts from "typescript";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

function loadTsModule(relPath) {
  const abs = path.join(rootDir, relPath);
  const src = fs.readFileSync(abs, "utf8");
  const transpiled = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  const fn = new Function("exports", "module", "require", transpiled);
  fn(mod.exports, mod, () => ({}));
  return mod.exports;
}

test("adjustWeightAndRebalance keeps total at exactly 100% when moving any slider", () => {
  const { adjustWeightAndRebalance, sumPositiveWeights } = loadTsModule(
    "lib/finance-portfolio-generator-helpers.ts",
  );
  const keys = ["europe", "north_america", "asia_pacific", "emerging_other"];

  // 1. Cas nominal : 50/35/15/0 → monter Europe à 70 % réduit proportionnellement US et Asie
  const r1 = adjustWeightAndRebalance(
    { europe: 50, north_america: 35, asia_pacific: 15, emerging_other: 0 },
    keys,
    "europe",
    70,
  );
  assert.equal(r1.europe, 70);
  assert.equal(r1.north_america, 21);
  assert.equal(r1.asia_pacific, 9);
  assert.equal(r1.emerging_other, 0);
  assert.equal(sumPositiveWeights(r1), 100);

  // 2. Cas extrême : baisser depuis 100/0/0/0 à 40 % répartit les 60 % restants sur les autres zones
  const r2 = adjustWeightAndRebalance(
    { europe: 100, north_america: 0, asia_pacific: 0, emerging_other: 0 },
    keys,
    "europe",
    40,
  );
  assert.equal(r2.europe, 40);
  assert.equal(r2.north_america, 20);
  assert.equal(r2.asia_pacific, 20);
  assert.equal(r2.emerging_other, 20);
  assert.equal(sumPositiveWeights(r2), 100);

  // 3. Cas 100 % sur une réglette : toutes les autres passent à 0 %
  const r3 = adjustWeightAndRebalance(
    { europe: 50, north_america: 35, asia_pacific: 15, emerging_other: 0 },
    keys,
    "north_america",
    100,
  );
  assert.equal(r3.north_america, 100);
  assert.equal(r3.europe, 0);
  assert.equal(r3.asia_pacific, 0);
  assert.equal(sumPositiveWeights(r3), 100);

  // 4. Cas secteur unique sélectionné : reste toujours à 100 %
  const r4 = adjustWeightAndRebalance({ Technology: 100 }, ["Technology"], "Technology", 40);
  assert.equal(r4.Technology, 100);
});

test("equalizeActiveKeys distributes exactly 100% across selected sectors", () => {
  const { equalizeActiveKeys, sumPositiveWeights } = loadTsModule("lib/finance-portfolio-generator-helpers.ts");
  const all = ["Technology", "Healthcare", "Industrials", "Energy"];
  const eq = equalizeActiveKeys(all, ["Technology", "Healthcare", "Industrials"]);
  assert.equal(eq.Energy, 0);
  assert.equal(sumPositiveWeights(eq), 100);
  assert.ok(eq.Technology > 33 && eq.Healthcare > 33 && eq.Industrials > 33);
});

test("fillRemainderForKey completes missing percentage to 100% without going negative", () => {
  const { fillRemainderForKey } = loadTsModule("lib/finance-portfolio-generator-helpers.ts");
  const filled = fillRemainderForKey(
    { europe: 50, north_america: 10, asia_pacific: 0, emerging_other: 0 },
    "asia_pacific",
  );
  assert.equal(filled.asia_pacific, 40);

  const clamped = fillRemainderForKey(
    { europe: 70, north_america: 50, asia_pacific: 0, emerging_other: 0 },
    "asia_pacific",
  );
  assert.equal(clamped.asia_pacific, 0);
});

test("buildZoneWeightsPayload supports simple Europe shorthand, detailed Europe, and PEA-only mode", () => {
  const { buildZoneWeightsPayload } = loadTsModule("lib/finance-portfolio-generator-helpers.ts");

  const simple = buildZoneWeightsPayload({
    simpleZones: { europe: 50, north_america: 10, asia_pacific: 40, emerging_other: 0 },
    detailedEurope: false,
    eurozonePct: 35,
    europeExEuroPct: 15,
    peaOnly: false,
  });
  assert.deepEqual(simple, { europe: 50, north_america: 10, asia_pacific: 40 });

  const detailed = buildZoneWeightsPayload({
    simpleZones: { europe: 50, north_america: 50, asia_pacific: 0, emerging_other: 0 },
    detailedEurope: true,
    eurozonePct: 35,
    europeExEuroPct: 15,
    peaOnly: false,
  });
  assert.deepEqual(detailed, { eurozone: 35, europe_ex_euro: 15, north_america: 50 });

  const pea = buildZoneWeightsPayload({
    simpleZones: { europe: 50, north_america: 50, asia_pacific: 0, emerging_other: 0 },
    detailedEurope: false,
    eurozonePct: 0,
    europeExEuroPct: 0,
    peaOnly: true,
  });
  assert.deepEqual(pea, { europe: 100 });
});

test("buildRecipeSummaryChips formats quality thresholds and dividend policies concisely", () => {
  const { buildRecipeSummaryChips, QUALITY_PRESETS } = loadTsModule("lib/finance-portfolio-generator-helpers.ts");
  const high = QUALITY_PRESETS.find(p => p.id === "high");
  assert.ok(high);
  const chips = buildRecipeSummaryChips({
    capitalEur: 15000,
    targetLines: 12,
    peaOnly: true,
    activeSectorCount: 4,
    thresholds: high.thresholds,
    dividendPolicy: "dividend",
    targetDividendYieldPct: 3.5,
    noDividendStrict: false,
  });
  assert.ok(chips.some(c => c.includes("12 actions")));
  assert.ok(chips.includes("PEA uniquement"));
  assert.ok(chips.includes("4 secteurs"));
  assert.ok(chips.includes("Uncle ≥ 65"));
  assert.ok(chips.includes("IH ≥ 6/9"));
  assert.ok(chips.includes("Piotroski ≥ 6/9"));
  assert.ok(chips.includes("Dividendes ~3.5 %"));

  const noDivChips = buildRecipeSummaryChips({
    capitalEur: 10000,
    targetLines: 8,
    peaOnly: false,
    activeSectorCount: 0,
    thresholds: QUALITY_PRESETS[0].thresholds,
    dividendPolicy: "no_dividend",
    targetDividendYieldPct: null,
    noDividendStrict: true,
  });
  assert.ok(noDivChips.includes("Tous secteurs"));
  assert.ok(noDivChips.includes("0 % dividende"));
});
