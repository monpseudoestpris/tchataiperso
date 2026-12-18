import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const FRONTEND_ROOT = path.resolve(import.meta.dirname, "..");
const nodeRequire = createRequire(import.meta.url);

function readRel(relPath) {
  return fs.readFileSync(path.join(FRONTEND_ROOT, relPath), "utf8");
}

function loadTsModule(relPath, cache = new Map()) {
  const resolved = path.isAbsolute(relPath) ? relPath : path.join(FRONTEND_ROOT, relPath);
  if (cache.has(resolved)) return cache.get(resolved).exports;
  const source = fs.readFileSync(resolved, "utf8");
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  });
  const mod = { exports: {} };
  cache.set(resolved, mod);
  const localRequire = (specifier) => {
    if (specifier.startsWith("@/")) {
      const target = path.join(FRONTEND_ROOT, specifier.slice(2));
      const candidate = fs.existsSync(`${target}.ts`)
        ? `${target}.ts`
        : fs.existsSync(`${target}.tsx`)
          ? `${target}.tsx`
          : target;
      return loadTsModule(candidate, cache);
    }
    if (specifier.startsWith(".")) {
      const base = path.resolve(path.dirname(resolved), specifier);
      const candidate = fs.existsSync(`${base}.ts`)
        ? `${base}.ts`
        : fs.existsSync(`${base}.tsx`)
          ? `${base}.tsx`
          : base;
      return loadTsModule(candidate, cache);
    }
    return nodeRequire(specifier);
  };
  vm.runInThisContext(
    `(function(module, exports, require) {\n${transpiled.outputText}\n})`,
    { filename: resolved },
  )(mod, mod.exports, localRequire);
  return mod.exports;
}

test("replayQuizQuestions shuffles questions and choices without mutating input or altering correct_answer", () => {
  const { replayQuizQuestions } = loadTsModule("lib/flashback/workshopReplay.ts");
  const sample = [
    {
      id: "q1",
      stem: "Dérivée de x² ?",
      choices: ["2x", "x", "x³", "2"],
      correct_answer: "2x",
    },
    {
      id: "q2",
      stem: "Primitive de 1/x sur ]0, +∞[ ?",
      choices: ["ln(x)", "e^x", "-1/x²", "x ln(x)"],
      correct_answer: "ln(x)",
    },
    {
      id: "q3",
      stem: "cos(0) = ?",
      choices: ["1", "0", "-1", "1/2"],
      correct_answer: "1",
    },
  ];
  let seed = 7;
  const rng = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  const replayed = replayQuizQuestions(sample, {
    shuffleQuestions: true,
    shuffleChoices: true,
    rng,
  });

  assert.equal(replayed.length, 3);
  // Original array and choices untouched
  assert.deepEqual(
    sample.map((q) => q.id),
    ["q1", "q2", "q3"],
  );
  assert.deepEqual(sample[0].choices, ["2x", "x", "x³", "2"]);

  // Every replayed question retains its exact correct_answer inside its shuffled choices
  for (const q of replayed) {
    assert.ok(q.choices.includes(q.correct_answer), `choices must retain correct_answer for ${q.id}`);
    assert.equal(q.choices.length, 4);
  }
});

test("Studio Cours Wires offline quiz replay, manual FSRS cards, STEM exercise reset, and skips warm-cache offline", () => {
  const shell = readRel("components/flashback/StudioShell.tsx");
  assert.match(shell, /boot\.status !== "authenticated" \|\| !activeTheme \|\| isOffline/);
  assert.match(shell, /<OfflineModeToggle\s+variant="compact"\s*\/>/);

  const workshops = readRel("components/flashback/WorkshopsPanel.tsx");
  assert.match(workshops, /function replayCurrentQuiz\(/);
  assert.match(workshops, /Rejouer ce quiz/);
  assert.match(workshops, /Carte manuelle/);
  assert.match(workshops, /<ManualFlashcardDrawer\b/);
  assert.match(workshops, /disabled=\{fcLoading \|\| isOffline\}/);
  assert.match(workshops, /disabled=\{quizLoading \|\| isOffline\}/);

  const stepViewer = readRel("components/flashback/QuizStepViewer.tsx");
  assert.match(stepViewer, /replayNonce/);
  assert.match(stepViewer, /Rejouer ce quiz/);

  const stemLab = readRel("components/flashback/StemExerciseLab.tsx");
  assert.match(stemLab, /handleResetSameExercise/);
  assert.match(stemLab, /Recommencer cet exercice/);
});
