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

const helpers = loadTsModule("books-tutors-helpers.ts");

test("BOOK_TUTOR_PERSONAS expose les 4 tuteurs du mode Cours dans l'ordre canonique", () => {
  const ids = helpers.BOOK_TUTOR_PERSONAS.map((p) => p.id);
  assert.deepEqual(ids, ["socrates", "professor", "feynman", "coach"]);
  for (const p of helpers.BOOK_TUTOR_PERSONAS) {
    assert.ok(p.label.length > 0);
    assert.ok(p.desc.length > 0);
    assert.ok(p.openingHint.length > 0);
  }
});

test("parseSseEventsFromBuffer découpe proprement les blocs complets et conserve le reste", () => {
  const raw =
    'event: meta\ndata: {"persona":"feynman","model_id":"google/gemini-3.8-flash"}\n\n' +
    'event: delta\ndata: {"text":"Bonjour "}\n\n' +
    'event: delta\ndata: {"text":"incomplet';

  const { events, rest } = helpers.parseSseEventsFromBuffer(raw);
  assert.equal(events.length, 2);
  assert.equal(events[0].event, "meta");
  assert.equal(events[0].data.persona, "feynman");
  assert.equal(events[1].event, "delta");
  assert.equal(events[1].data.text, "Bonjour ");
  assert.ok(rest.includes("incomplet"));
});

test("formatBookTutorModelLabel formate les identifiants de modèles en libellés humains", () => {
  assert.equal(helpers.formatBookTutorModelLabel("google/gemini-3.8-flash"), "Gemini 3.8 Flash");
  assert.equal(helpers.formatBookTutorModelLabel("google/gemini-helium"), "Gemini Helium");
  assert.equal(helpers.formatBookTutorModelLabel("google/gemini-4-neon"), "Gemini 4 Neon");
  assert.equal(helpers.formatBookTutorModelLabel("demo-book-tutor"), "Mode Démo");
  assert.equal(helpers.formatBookTutorModelLabel(null), null);
});
