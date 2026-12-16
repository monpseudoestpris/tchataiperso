import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const FRONTEND_ROOT = path.resolve(import.meta.dirname, "..");

function loadTsModule(relPath) {
  const fullPath = path.join(FRONTEND_ROOT, relPath);
  const source = ts.transpileModule(fs.readFileSync(fullPath, "utf8"), {
    compilerOptions: {
      target: ts.ScriptTarget.ES2020,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText;
  const exportsObj = {};
  const moduleObj = { exports: exportsObj };
  vm.runInThisContext(`(function(exports, require, module) { ${source}\n})`)(
    exportsObj,
    () => ({}),
    moduleObj,
  );
  return moduleObj.exports;
}

test("T4: zero native window.confirm or confirm() calls remain across frontend components", () => {
  const compDir = path.join(FRONTEND_ROOT, "components");
  for (const entry of fs.readdirSync(compDir)) {
    if (!entry.endsWith(".tsx") && !entry.endsWith(".ts")) continue;
    const raw = fs.readFileSync(path.join(compDir, entry), "utf8");
    const withoutComments = raw
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "");
    assert.doesNotMatch(
      withoutComments,
      /\bwindow\.confirm\s*\(|\bconfirm\s*\(/,
      `${entry} must use BrainInlineDialog instead of native confirm()`,
    );
  }
});

test("T5: errorMessage translates raw browser network failures into actionable French microcopy", () => {
  const { errorMessage, isAbortError } = loadTsModule("lib/api-client.ts");

  assert.match(
    errorMessage(new TypeError("Failed to fetch")),
    /Connexion au serveur monClair interrompue/,
  );
  assert.match(
    errorMessage(new TypeError("Load failed")),
    /Connexion au serveur monClair interrompue/,
  );
  assert.match(
    errorMessage(new Error("NetworkError when attempting to fetch resource.")),
    /Connexion au serveur monClair interrompue/,
  );
  assert.equal(errorMessage(new Error("Quota dépassé")), "Quota dépassé");

  const abortErr = new Error("Aborted");
  abortErr.name = "AbortError";
  assert.equal(isAbortError(abortErr), true);
  assert.equal(errorMessage(abortErr), "Opération interrompue.");
});

test("T5: StudioStandaloneShell supports earnings tab and hides duplicate inner studio chrome", () => {
  const shellSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, "components/studio-standalone-shell.tsx"),
    "utf8",
  );
  const modalsCss = fs.readFileSync(
    path.join(FRONTEND_ROOT, "app/editorial-modals.css"),
    "utf8",
  );

  assert.match(shellSrc, /VALID_FINANCE_TABS[\s\S]*?"earnings"/);
  assert.match(shellSrc, /data-standalone-studio-viewport="true"/);
  assert.match(modalsCss, /\[data-standalone-studio-viewport="true"\]\s+\[data-studio-fullscreen-btn="true"\]/);
});

test("T5: FinancePortfolioArchitect uses parseFrenchNumber, explicit error reporting and Interrompre", () => {
  const { parseFrenchNumber } = loadTsModule("lib/finance-portfolio-api.ts");
  assert.equal(parseFrenchNumber("10 000"), 10000);
  assert.equal(parseFrenchNumber("10\u00a0000,50"), 10000.5);

  const archSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, "components/finance-portfolio-architect.tsx"),
    "utf8",
  );
  assert.match(archSrc, /parseFrenchNumber\(capitalEur\)/);
  assert.match(archSrc, /Recalcul de la simulation indisponible/);
  assert.match(archSrc, /stopStrategistChat/);
  assert.match(archSrc, /Interrompre/);
});

test("T5: BlogModal and VideoLibraryModal expose AbortController cancellation", () => {
  const blogSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, "components/blog-modal.tsx"),
    "utf8",
  );
  const videoSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, "components/video-library-modal.tsx"),
    "utf8",
  );

  assert.match(blogSrc, /cancelBlogGeneration/);
  assert.match(blogSrc, /Interrompre/);
  assert.match(videoSrc, /cancelVideoJob/);
  assert.match(videoSrc, /Interrompre/);
});

test("T6: FinanceModal groups guides into Guides & Référentiels and ChatApp groups secondary controls into Options", () => {
  const financeSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, "components/finance-modal.tsx"),
    "utf8",
  );
  const chatSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, "components/chat-app.tsx"),
    "utf8",
  );

  assert.match(financeSrc, /Guides &amp; Référentiels/);
  assert.match(financeSrc, /finance-guides-dropdown/);
  assert.match(chatSrc, /topbar-options-dropdown/);
  assert.match(chatSrc, /Options &amp; Mémoire/);
});

test("T6: remediated CSS modules forbid transition: all and honor prefers-reduced-motion", () => {
  const targets = [
    "components/canvas-bricks-modal.module.css",
    "components/model-picker-modal.module.css",
    "components/visual-doc-book-reader.module.css",
    "components/topic-modal.module.css",
    "components/web-page-modal.module.css",
    "components/canvas-diagram-editor.module.css",
  ];
  for (const rel of targets) {
    const css = fs.readFileSync(path.join(FRONTEND_ROOT, rel), "utf8");
    assert.doesNotMatch(css, /transition\s*:\s*all/i, `${rel} must not use transition: all`);
    assert.match(css, /prefers-reduced-motion:\s*reduce/, `${rel} must honor prefers-reduced-motion`);
  }
});
