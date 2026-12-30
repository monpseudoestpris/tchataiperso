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

function loadOscoursDiagnostic() {
  const fullPath = path.join(frontendRoot, "lib/flashback/oscoursDiagnostic.ts");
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

const { evaluateOscoursDiagnostic, buildDiagnosticSourceContext } = loadOscoursDiagnostic();

const SAMPLE_DIAG_QUESTIONS = [
  {
    id: "diag_1",
    level: "base",
    concept_tag: "Définition",
    question: "Q1",
    choices: ["A", "B", "C"],
    correct_index: 0,
    explanation: "Exp 1",
  },
  {
    id: "diag_2",
    level: "concept",
    concept_tag: "Pente",
    question: "Q2",
    choices: ["A", "B", "C"],
    correct_index: 1,
    explanation: "Exp 2",
  },
  {
    id: "diag_3",
    level: "application",
    concept_tag: "Calcul simple",
    question: "Q3",
    choices: ["A", "B", "C"],
    correct_index: 2,
    explanation: "Exp 3",
  },
  {
    id: "diag_4",
    level: "nuance",
    concept_tag: "Piège signe",
    question: "Q4",
    choices: ["A", "B", "C"],
    correct_index: 0,
    explanation: "Exp 4",
  },
];

test("evaluateOscoursDiagnostic classifies 4/4 and 3/4 (0 dont_know) as all_good", () => {
  const perfect = evaluateOscoursDiagnostic(SAMPLE_DIAG_QUESTIONS, {
    diag_1: 0,
    diag_2: 1,
    diag_3: 2,
    diag_4: 0,
  });
  assert.equal(perfect.verdict, "all_good");
  assert.equal(perfect.score, 4);
  assert.equal(perfect.dontKnowCount, 0);
  assert.equal(perfect.recommendedEntryMode, "course_ok_exos_hard");
  assert.equal(perfect.masteredConcepts.length, 4);
  assert.equal(perfect.weakConcepts.length, 0);

  const almost = evaluateOscoursDiagnostic(SAMPLE_DIAG_QUESTIONS, {
    diag_1: 0,
    diag_2: 1,
    diag_3: 2,
    diag_4: 1,
  });
  assert.equal(almost.verdict, "all_good");
  assert.equal(almost.score, 3);
  assert.deepEqual(almost.weakConcepts, ["Piège signe"]);
  assert.equal(almost.recommendedEntryMode, "specific_concept");
});

test("evaluateOscoursDiagnostic classifies 2/4 or 3/4 with dont_know as partial", () => {
  const twoOfFour = evaluateOscoursDiagnostic(SAMPLE_DIAG_QUESTIONS, {
    diag_1: 0,
    diag_2: 1,
    diag_3: 0,
    diag_4: "dont_know",
  });
  assert.equal(twoOfFour.verdict, "partial");
  assert.equal(twoOfFour.score, 2);
  assert.equal(twoOfFour.dontKnowCount, 1);
  assert.deepEqual(twoOfFour.masteredConcepts, ["Définition", "Pente"]);
  assert.deepEqual(twoOfFour.weakConcepts, ["Calcul simple", "Piège signe"]);
  assert.equal(twoOfFour.recommendedEntryMode, "specific_concept");

  const threeWithDontKnow = evaluateOscoursDiagnostic(SAMPLE_DIAG_QUESTIONS, {
    diag_1: 0,
    diag_2: 1,
    diag_3: 2,
    diag_4: "dont_know",
  });
  assert.equal(threeWithDontKnow.verdict, "partial");
  assert.equal(threeWithDontKnow.dontKnowCount, 1);

  const ctx = buildDiagnosticSourceContext(twoOfFour);
  assert.equal(ctx.diagnostic_verdict, "partial");
  assert.deepEqual(ctx.weak_concepts, ["Calcul simple", "Piège signe"]);
});

test("evaluateOscoursDiagnostic classifies 0/4 or 1/4 as from_scratch", () => {
  const zero = evaluateOscoursDiagnostic(SAMPLE_DIAG_QUESTIONS, {
    diag_1: "dont_know",
    diag_2: "dont_know",
    diag_3: "dont_know",
    diag_4: "dont_know",
  });
  assert.equal(zero.verdict, "from_scratch");
  assert.equal(zero.score, 0);
  assert.equal(zero.dontKnowCount, 4);
  assert.equal(zero.recommendedEntryMode, "from_scratch");

  const one = evaluateOscoursDiagnostic(SAMPLE_DIAG_QUESTIONS, {
    diag_1: 0,
    diag_2: 0,
    diag_3: 0,
    diag_4: 2,
  });
  assert.equal(one.verdict, "from_scratch");
  assert.equal(one.score, 1);
  assert.equal(one.recommendedEntryMode, "from_scratch");
});

test("OscoursPanel mounts OscoursDiagnosticCard at the top of the entry screen", () => {
  const panelSrc = fs.readFileSync(
    path.join(frontendRoot, "components/flashback/OscoursPanel.tsx"),
    "utf8",
  );
  assert.match(panelSrc, /<OscoursDiagnosticCard/);
});

test("OscoursPanel applique les garanties anti-frustration et le moteur d'analogies fil rouge", () => {
  const panelSrc = fs.readFileSync(
    path.join(frontendRoot, "components/flashback/OscoursPanel.tsx"),
    "utf8",
  );
  const mappingSrc = fs.readFileSync(
    path.join(frontendRoot, "components/flashback/OscoursAnalogyMappingCard.tsx"),
    "utf8",
  );

  // Voix auto OFF par défaut (mémorisée via safe-storage)
  assert.match(panelSrc, /safeGetStorageItem\(OSCOURS_AUTOSPEAK_KEY\)\s*===\s*"1"/);
  assert.doesNotMatch(panelSrc, /setAutoSpeak\]\s*=\s*useState\(true\)/);
  // Stepper cliquable, confirmation 2 temps suppression, annulation via backgroundJobsStore, préchargement
  assert.match(panelSrc, /jumpToStep/);
  assert.match(panelSrc, /confirmDeleteId/);
  assert.match(panelSrc, /backgroundJobsStore\.runTask/);
  assert.match(panelSrc, /backgroundJobsStore\.cancelTask/);
  assert.doesNotMatch(panelSrc, /genAbortRef/);
  assert.match(panelSrc, /<OscoursAnalogyMappingCard/);
  assert.match(panelSrc, /OSCOURS_UNIVERSE_OPTIONS/);
  assert.match(mappingSrc, /Dans l&apos;image/);
  assert.match(mappingSrc, /Dans ton cours/);
  assert.match(mappingSrc, /Mémo mental/);

  // buildOscoursSpeechText inclut le memory_hook
  const speech = buildOscoursSpeechText({
    step_index: 0,
    title: "La cuisine solaire",
    core_idea: "La feuille fabrique du sucre.",
    analogy_markdown: "Imagine un robot pâtissier.",
    memory_hook: "Lumière + eau + air = sucre.",
    diagram_markdown: "",
    jargon_items: [],
    course_link_markdown: "",
    micro_check: null,
    simpler_versions: [],
    dumb_qa: [],
  });
  assert.match(speech, /À retenir en une image/);
  assert.match(speech, /Lumière \+ eau \+ air = sucre/);
});

function loadOscoursPersistence() {
  const fullPath = path.join(frontendRoot, "lib/flashback/oscoursPersistence.ts");
  const src = fs.readFileSync(fullPath, "utf8");
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  });
  const store = new Map();
  const fakeRequire = (id) => {
    if (id === "@/lib/safe-storage") {
      return {
        safeGetStorageItem: (k) => (store.has(k) ? store.get(k) : null),
        safeSetStorageItem: (k, v) => {
          store.set(k, v);
          return true;
        },
        safeRemoveStorageItem: (k) => {
          store.delete(k);
          return true;
        },
      };
    }
    throw new Error(`Unexpected require in test: ${id}`);
  };
  const mod = { exports: {} };
  const fn = new Function("exports", "module", "require", outputText);
  fn(mod.exports, mod, fakeRequire);
  return { ...mod.exports, store };
}

test("pickInitialOscoursSession et findMatchingOscoursSession reprennent les parcours déjà générés", () => {
  const {
    pickInitialOscoursSession,
    findMatchingOscoursSession,
    readLastOscoursSessionId,
    writeLastOscoursSessionId,
    readPersistedOscoursDiagnostic,
    writePersistedOscoursDiagnostic,
    readOscoursUiDraft,
    writeOscoursUiDraft,
  } = loadOscoursPersistence();

  const s1 = {
    id: "sess-latest",
    theme_id: "t1",
    entry_mode: "from_scratch",
    source_origin: "tab",
    target_topic: "",
    source_context: null,
    title: "Métabolisme cellulaire",
  };
  const s2 = {
    id: "sess-course",
    theme_id: "t1",
    entry_mode: "contextual_sos",
    source_origin: "course",
    target_topic: "Autotrophes et hétérotrophes",
    source_context: { course_id: "course-42", course_title: "Autotrophes et hétérotrophes" },
    title: "Autotrophes vs Hétérotrophes",
  };

  assert.equal(pickInitialOscoursSession([], null), null);
  assert.equal(pickInitialOscoursSession([s1, s2], null)?.id, "sess-latest");
  assert.equal(pickInitialOscoursSession([s1, s2], "sess-course")?.id, "sess-course");
  assert.equal(pickInitialOscoursSession([s1, s2], "deleted-id")?.id, "sess-latest");

  // Correspondance SOS cours par course_id ou titre normalisé
  assert.equal(
    findMatchingOscoursSession([s1, s2], {
      nonce: 1,
      source_origin: "course",
      target_topic: "Autre libellé",
      source_context: { course_id: "course-42" },
    })?.id,
    "sess-course",
  );
  assert.equal(
    findMatchingOscoursSession([s1, s2], {
      nonce: 2,
      source_origin: "course",
      target_topic: "  autotrophes   et hétérotrophes ",
    })?.id,
    "sess-course",
  );
  assert.equal(
    findMatchingOscoursSession([s1, s2], {
      nonce: 3,
      source_origin: "quiz",
      target_topic: "Question nouvelle",
    }),
    null,
  );

  // Persistance safe-storage dernière session + diagnostic
  writeLastOscoursSessionId("t1", "sess-course");
  assert.equal(readLastOscoursSessionId("t1"), "sess-course");
  writeLastOscoursSessionId("t1", null);
  assert.equal(readLastOscoursSessionId("t1"), null);

  writePersistedOscoursDiagnostic("t1", {
    quiz: { theme_id: "t1", target_topic: "", questions: SAMPLE_DIAG_QUESTIONS, model_id: "demo" },
    answers: { diag_1: 0 },
    currentIdx: 1,
    phase: "quiz",
    savedAt: "2026-12-30T15:00:00Z",
  });
  const restored = readPersistedOscoursDiagnostic("t1");
  assert.equal(restored?.phase, "quiz");
  assert.equal(restored?.currentIdx, 1);
  assert.equal(restored?.answers.diag_1, 0);
  writePersistedOscoursDiagnostic("t1", null);
  assert.equal(readPersistedOscoursDiagnostic("t1"), null);

  // Persistance brouillon UI (sujet, univers, micro-check, question) entre changements d'onglets
  writeOscoursUiDraft("t1", {
    customTopic: "ATP et mitochondrie",
    selectedUniverse: "cuisine",
    selectedMicroChoice: { "sess-latest:0": 1 },
    askDraft: "Pourquoi l'ATP ?",
  });
  const restoredDraft = readOscoursUiDraft("t1");
  assert.equal(restoredDraft.customTopic, "ATP et mitochondrie");
  assert.equal(restoredDraft.selectedUniverse, "cuisine");
  assert.equal(restoredDraft.selectedMicroChoice["sess-latest:0"], 1);
  assert.equal(restoredDraft.askDraft, "Pourquoi l'ATP ?");

  // Vérifie le câblage dans OscoursPanel, OscoursDiagnosticCard, StudioShell et ProcessInboxDrawer
  const panelSrc = fs.readFileSync(
    path.join(frontendRoot, "components/flashback/OscoursPanel.tsx"),
    "utf8",
  );
  const diagSrc = fs.readFileSync(
    path.join(frontendRoot, "components/flashback/OscoursDiagnosticCard.tsx"),
    "utf8",
  );
  const shellSrc = fs.readFileSync(
    path.join(frontendRoot, "components/flashback/StudioShell.tsx"),
    "utf8",
  );
  const inboxSrc = fs.readFileSync(
    path.join(frontendRoot, "components/flashback/ProcessInboxDrawer.tsx"),
    "utf8",
  );
  assert.match(panelSrc, /pickInitialOscoursSession/);
  assert.match(panelSrc, /findMatchingOscoursSession/);
  assert.match(panelSrc, /readOscoursUiDraft/);
  assert.match(diagSrc, /readPersistedOscoursDiagnostic/);
  assert.match(diagSrc, /writePersistedOscoursDiagnostic/);
  assert.match(diagSrc, /backgroundJobsStore\.runTask/);
  assert.match(shellSrc, /oscoursBusy/);
  assert.match(inboxSrc, /oscours:generate:/);
});

