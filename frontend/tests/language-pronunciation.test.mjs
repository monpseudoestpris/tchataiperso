import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, "..");

function loadHelpers() {
  const fullPath = path.join(frontendRoot, "lib/language-pronunciation-helpers.ts");
  const src = fs.readFileSync(fullPath, "utf8");
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  });
  const mod = { exports: {} };
  const fn = new Function("exports", "module", outputText);
  fn(mod.exports, mod);
  return mod.exports;
}

const {
  parsePronunciationInput,
  pronunciationVerdict,
  summarizePronunciationSession,
} = loadHelpers();

test("parsePronunciationInput splits lines, semicolons and short comma word lists without breaking full sentences", () => {
  const words = parsePronunciationInput("squirrel, thorough, schedule\nthrough ; squirrel\n\n");
  assert.deepEqual(
    words.map((w) => w.text),
    ["squirrel", "thorough", "schedule", "through"],
  );

  const sentence = parsePronunciationInput("Good morning, how are you feeling today?");
  assert.deepEqual(
    sentence.map((w) => w.text),
    ["Good morning, how are you feeling today?"],
  );
});

test("parsePronunciationInput caps at 20 items", () => {
  const raw = Array.from({ length: 30 }, (_, i) => `word${i + 1}`).join("\n");
  const items = parsePronunciationInput(raw);
  assert.equal(items.length, 20);
});

test("pronunciationVerdict maps 3 clear tiers", () => {
  assert.equal(pronunciationVerdict(82).tier, "passed");
  assert.equal(pronunciationVerdict(75).tier, "passed");
  assert.equal(pronunciationVerdict(60).tier, "almost");
  assert.equal(pronunciationVerdict(49).tier, "retry");
});

test("summarizePronunciationSession computes averages and weak items", () => {
  const items = parsePronunciationInput("apple\nbanana\ncherry");
  const summary = summarizePronunciationSession(items, {
    0: {
      score_pct: 90,
      fluency_pct: 88,
      intonation_pct: 85,
      transcript: "apple",
      words: [],
      passed: true,
      mispronounced: [],
      advice_fr: "Bien",
      model_used: "demo",
    },
    1: {
      score_pct: 60,
      fluency_pct: 58,
      intonation_pct: 62,
      transcript: "banane",
      words: [],
      passed: false,
      mispronounced: [],
      advice_fr: "Accent tonique",
      model_used: "demo",
    },
  });
  assert.equal(summary.practicedCount, 2);
  assert.equal(summary.passedCount, 1);
  assert.equal(summary.averageScorePct, 75);
  assert.deepEqual(
    summary.weakItems.map((i) => i.text),
    ["banana"],
  );
});
