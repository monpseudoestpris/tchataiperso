import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function loadTsModule(filename) {
  const fullPath = path.resolve(import.meta.dirname, "../lib", filename);
  const src = fs.readFileSync(fullPath, "utf8");
  const transpiled = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  const fn = new vm.Script(`(function(exports, module, require) {\n${transpiled}\n})`);
  fn.runInThisContext()(mod.exports, mod, () => ({}));
  return mod.exports;
}

const helpers = loadTsModule("books-helpers.ts");

test("computeFlashcardStats et sortFlashcardsForReview priorisent les cartes dues", () => {
  const cards = [
    { id: "1", category: "intrigue", is_due: false, repetitions: 3, interval_days: 15 },
    { id: "2", category: "personnages", is_due: true, repetitions: 1, interval_days: 1 },
    { id: "3", category: "intrigue", is_due: true, repetitions: 0, interval_days: 0 },
  ];
  const stats = helpers.computeFlashcardStats(cards);
  assert.equal(stats.total, 3);
  assert.equal(stats.due, 2);
  assert.equal(stats.mastered, 1);
  assert.equal(stats.masteryPct, 33);

  const sortedAll = helpers.sortFlashcardsForReview(cards);
  assert.deepEqual(
    sortedAll.map((c) => c.id),
    ["3", "2", "1"],
  );

  const onlyDueIntrigue = helpers.sortFlashcardsForReview(cards, {
    onlyDue: true,
    category: "intrigue",
  });
  assert.deepEqual(
    onlyDueIntrigue.map((c) => c.id),
    ["3"],
  );
});

test("buildBookSheetMarkdownExport exporte toutes les sections et les notes personnelles", () => {
  const md = helpers.buildBookSheetMarkdownExport({
    id: "s1",
    title: "Madame Bovary",
    author: "Gustave Flaubert",
    publication_year: "1857",
    genre: "Roman",
    literary_movement: "Réalisme",
    study_level: "lycee",
    summary_mode: "chapters",
    summary_pages: 3,
    rating: 5,
    summary: {
      mode: "chapters",
      target_pages: 3,
      overview: "Vue globale",
      pages: [],
      chapters: [
        {
          number: "Chapitre 1",
          title: "La casquette de Charles",
          summary: "Entrée au collège",
          key_stakes: "Ironie initiale",
          key_quote: "« Nous étions à l'Étude... »",
        },
      ],
    },
    characters: [{ name: "Emma", role: "Protagoniste", portrait: "Rêveuse", evolution: "", relationships: "", key_quote: "" }],
    places: [{ name: "Yonville", description: "Bourg normand", symbolism: "Ennui", key_scenes: "" }],
    plots: { main_plot: "Désillusion", narrative_arc: [], subplots: [], central_conflicts: [] },
    critiques: { historical_reception: "Procès de 1857", modern_analysis: "", strengths: [], debates_and_limits: [], legacy: "" },
    french_studies: {
      historical_context: "Second Empire",
      themes: ["Bovarysme"],
      essay_topics: [{ question: "Le réalisme tue-t-il le rêve ?", axes: ["I. Oui", "II. Non"] }],
      stylistic_devices: [],
      key_quotes: [],
      comparable_works: [],
      exam_tips: [],
    },
    quiz: [],
    sources: [{ title: "Wikipédia", url: "https://fr.wikipedia.org/", domain: "fr.wikipedia.org", snippet: "" }],
    personal_notes: "Relire la scène des comices agricoles.",
    flashcards: [],
  });

  assert.match(md, /# Madame Bovary/);
  assert.match(md, /Chapitre 1 — La casquette de Charles/);
  assert.match(md, /## 2\. Personnages clés/);
  assert.match(md, /## 6\. Auteur, Faits historiques, Style & Études de Français/);
  assert.match(md, /Relire la scène des comices agricoles/);
  assert.match(md, /https:\/\/fr\.wikipedia\.org\//);
});

test("options 10/20/30, thèmes enrichis et pont quiz -> flashcard SM-2", () => {
  assert.deepEqual(helpers.REVISION_COUNT_OPTIONS, [10, 20, 30]);
  const themeIds = helpers.REVISION_THEME_OPTIONS.map((t) => t.id);
  for (const required of [
    "all",
    "lecture_comprehension",
    "personnages",
    "lieux",
    "interet",
    "style",
    "auteur",
    "contexte_historique",
  ]) {
    assert.ok(themeIds.includes(required), `Thème manquant: ${required}`);
  }

  const card = helpers.buildFlashcardFromQuizQuestion("Pierre et Jean", {
    question: "Pourquoi Pierre jalouse-t-il son frère Jean ?",
    options: ["À cause de l'héritage de Maréchal", "Pour un voyage", "Pour un cheval", "Sans raison"],
    correct_index: 0,
    hint: "Pensez au notaire",
    explanation: "L'héritage exclusif reçu par Jean éveille les soupçons de Pierre.",
    category: "lecture_comprehension",
  });
  assert.match(card.front, /Pierre et Jean/);
  assert.match(card.back, /Maréchal/);
  assert.equal(card.category, "lecture_comprehension");
});
