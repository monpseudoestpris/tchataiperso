import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, "..");

function loadOscoursApi() {
  const fullPath = path.join(frontendRoot, "lib/flashback/oscoursApi.ts");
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

const { buildOscoursSpeechText, cleanTextForFrenchSpeech } = loadOscoursApi();

test("buildOscoursSpeechText strips code fences and markdown syntax for natural TTS", () => {
  const text = buildOscoursSpeechText({
    step_index: 0,
    title: "**Comprendre les intervalles**",
    core_idea: "Un intervalle regroupe tous les nombres entre $a$ et $b$.",
    analogy_markdown: "Imagine une règle graduée.\n```clair-plot\n{}\n```",
    diagram_markdown: "",
    jargon_items: [],
    course_link_markdown: "On écrit `[-3 ; 4[`.",
    micro_check: null,
    simpler_versions: [],
    dumb_qa: [],
  });
  assert.match(text, /Étape 1/);
  assert.doesNotMatch(text, /clair-plot/);
  assert.doesNotMatch(text, /\*\*/);
  assert.match(text, /règle graduée/);
});

test("cleanTextForFrenchSpeech converts LaTeX commands (\\rightarrow, \\frac, \\le, ^2) into spoken French", () => {
  const spoken = cleanTextForFrenchSpeech(
    "Axe vertical $\\rightarrow y$ et axe horizontal $\\rightarrow x$, avec $f(x) = \\frac{1}{2}x^2 \\le 4$ et $x \\in \\mathbb{R}$.",
  );
  assert.doesNotMatch(spoken, /\\|rightarrow|frac|mathbb|le\b/);
  assert.match(spoken, /Axe vertical: y/);
  assert.match(spoken, /axe horizontal: x/);
  assert.match(spoken, /1 sur 2/);
  assert.match(spoken, /au carré/);
  assert.match(spoken, /inférieur ou égal à 4/);
  assert.match(spoken, /appartient à R/);
});

test("StudioShell, QuizStepViewer, StemExerciseLab and CourseTripleViewer wire Oscours entry points", () => {
  const studioShell = fs.readFileSync(
    path.join(frontendRoot, "components/flashback/StudioShell.tsx"),
    "utf8",
  );
  const quizStep = fs.readFileSync(
    path.join(frontendRoot, "components/flashback/QuizStepViewer.tsx"),
    "utf8",
  );
  const stemLab = fs.readFileSync(
    path.join(frontendRoot, "components/flashback/StemExerciseLab.tsx"),
    "utf8",
  );
  const courseViewer = fs.readFileSync(
    path.join(frontendRoot, "components/flashback/CourseTripleViewer.tsx"),
    "utf8",
  );

  assert.match(studioShell, /activeModule === "oscours"/);
  assert.match(studioShell, /<OscoursPanel/);
  assert.match(quizStep, /Oscours ! J&apos;ai pas compris/);
  assert.match(stemLab, /onOpenOscours/);
  assert.match(courseViewer, /onOpenOscours/);
});
