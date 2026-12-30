import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

const root = path.resolve(import.meta.dirname, "..");

function readRel(relPath) {
  return fs.readFileSync(path.join(root, relPath), "utf8");
}

function loadTsModule(relPath) {
  const src = readRel(relPath);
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

test("courseDocuments.ts — helpers d'importance, comptage OCR, réordonnancement et client PATCH /documents/order", async () => {
  const mod = loadTsModule("lib/flashback/courseDocuments.ts");

  assert.equal(mod.normalizeDocumentImportance("primary"), "primary");
  assert.equal(mod.normalizeDocumentImportance("SECONDARY"), "secondary");
  assert.equal(mod.normalizeDocumentImportance("inconnu"), "standard");
  assert.equal(mod.normalizeDocumentImportance(null), "standard");

  assert.equal(
    mod.getDocumentImportance({ importance: "primary", section_meta: { importance: "secondary" } }),
    "primary",
  );
  assert.equal(
    mod.getDocumentImportance({ section_meta: { importance: "secondary" } }),
    "secondary",
  );
  assert.equal(mod.getDocumentImportance({}), "standard");

  assert.equal(mod.countOcrWords(""), 0);
  assert.equal(mod.countOcrWords("   \n\t "), 0);
  assert.equal(mod.countOcrWords("Loi d'Ohm : U = R * I"), 8);

  const list = [{ id: "a" }, { id: "b" }, { id: "c" }];
  assert.deepEqual(
    mod.moveDocumentInList(list, 2, 0).map((x) => x.id),
    ["c", "a", "b"],
  );
  assert.deepEqual(
    mod.moveDocumentInList(list, 0, 5).map((x) => x.id),
    ["a", "b", "c"],
  );

  // Client PATCH /documents/order
  let capturedUrl = "";
  let capturedInit = null;
  const fakeFetch = async (url, init) => {
    capturedUrl = String(url);
    capturedInit = init;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        course_id: "c1",
        version: 3,
        ocr_markdown: "# Cours",
        styled_html: "<article></article>",
        documents: [],
        regeneration_job_id: "job-1",
        already_queued: false,
      }),
    };
  };
  const res = await mod.reorderCourseDocuments(
    "c1",
    [
      { doc_id: "d2", importance: "primary" },
      { doc_id: "d1", importance: "secondary" },
    ],
    true,
    fakeFetch,
  );
  assert.equal(capturedUrl, "/api/flashback/courses/c1/documents/order");
  assert.equal(capturedInit.method, "PATCH");
  assert.deepEqual(JSON.parse(capturedInit.body), {
    items: [
      { doc_id: "d2", importance: "primary" },
      { doc_id: "d1", importance: "secondary" },
    ],
    regenerate: true,
  });
  assert.equal(res.regeneration_job_id, "job-1");
});

test("BackgroundJobsStore — syncIngestionJobs ne perd plus une synchro déclenchée pendant un vol en cours", async () => {
  const src = readRel("lib/flashback/backgroundJobsStore.ts");
  assert.match(src, /inboxSyncPending/);
  assert.match(src, /if \(this\.inboxSyncInFlight\)\s*\{\s*this\.inboxSyncPending = true;\s*return;/);
  assert.match(src, /if \(this\.inboxSyncPending\)\s*\{\s*this\.inboxSyncPending = false;/);
});

test("OriginalSourceViewer + CourseDocumentsOrderPanel + StudioShell — câblage OCR, classement/importance et suivi régénération", () => {
  const viewer = readRel("components/flashback/OriginalSourceViewer.tsx");
  const orderPanel = readRel("components/flashback/CourseDocumentsOrderPanel.tsx");
  const triple = readRel("components/flashback/CourseTripleViewer.tsx");
  const shell = readRel("components/flashback/StudioShell.tsx");

  // OCR sur documents importés (PDF, image, other)
  assert.match(viewer, /supportsOcrToggle/);
  assert.match(viewer, /OCR généré/);
  assert.match(viewer, /Côte à côte/);
  assert.match(viewer, /Texte brut/);
  assert.match(viewer, /Rendu formaté/);
  assert.match(viewer, /Aucun texte OCR extrait pour ce document/);
  assert.match(viewer, /Voir l'OCR/);
  assert.match(viewer, /Classer \/ Importance/);

  // Panneau ordre & importance
  assert.match(orderPanel, /Ordre &amp; importance des documents/);
  assert.match(orderPanel, /Principal/);
  assert.match(orderPanel, /Complément/);
  assert.match(orderPanel, /Régénérer automatiquement le cours illustré HTML/);

  // Câblage TripleViewer & StudioShell
  assert.match(triple, /fallbackOcrMarkdown=\{activeCourse\.ocr_markdown\}/);
  assert.match(triple, /onReorderDocuments/);
  assert.match(shell, /reorderCourseDocuments/);
  assert.match(shell, /backgroundJobsStore\.ensureInboxPolling\(\)/);
  assert.match(shell, /HTML illustré et condensé IA régénérés/);
});
