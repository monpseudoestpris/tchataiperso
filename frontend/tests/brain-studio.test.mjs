import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, "..");
const nodeRequire = createRequire(import.meta.url);

function loadTsLibModule(relPath) {
  const fullPath = path.join(frontendRoot, relPath);
  const src = fs.readFileSync(fullPath, "utf8");
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  });
  const mod = { exports: {} };
  const fn = new Function("exports", "require", "module", outputText);
  fn(
    mod.exports,
    (id) => {
      if (id.startsWith("./")) {
        const resolved = path.join(path.dirname(relPath), `${id.slice(2)}.ts`);
        return loadTsLibModule(resolved);
      }
      return nodeRequire(id);
    },
    mod,
  );
  return mod.exports;
}

function loadBrainHtmlKatex() {
  return loadTsLibModule("lib/brain-html-katex.ts");
}

function loadBrainTextSanitizer() {
  return loadTsLibModule("lib/brain-text-sanitizer.ts");
}

function readBrainSources() {
  const componentsDir = path.join(frontendRoot, "components");
  const files = fs
    .readdirSync(componentsDir)
    .filter((f) => f.startsWith("brain-") && f.endsWith(".tsx"));
  return files.map((f) => ({
    name: f,
    content: fs.readFileSync(path.join(componentsDir, f), "utf8"),
  }));
}

test("BrainStudio preserves outer backdrop wrapper, ADR-0006 iframe sandbox and keyboard shortcuts", () => {
  const studioSrc = fs.readFileSync(path.join(frontendRoot, "components/brain-studio.tsx"), "utf8");
  const allBrainFiles = readBrainSources();
  const combined = allBrainFiles.map((f) => f.content).join("\n");

  // 1. Contrat public exporté
  assert.match(studioSrc, /export interface BrainStudioProps/);
  assert.match(studioSrc, /export function BrainStudio\(/);

  // 2. Wrapper .backdrop obligatoire pour studio-standalone-shell (.studioViewport > div > :first-child)
  assert.match(studioSrc, /<div className=\{styles\.backdrop\}>/);

  // 3. Raccourcis clavier globaux (Ctrl+K / Alt+N via e.code)
  assert.match(studioSrc, /e\.code === "KeyK"/);
  assert.match(studioSrc, /e\.code === "KeyN"/);

  // 4. ADR-0006 : aucune iframe du Deuxième Cerveau ne combine allow-scripts et allow-same-origin
  for (const file of allBrainFiles) {
    assert.doesNotMatch(
      file.content,
      /allow-same-origin/,
      `${file.name} must never enable allow-same-origin on sandboxed iframes`,
    );
  }

  // 5. Fonctionnalités clés présentes dans l'ensemble modulaire Brain*
  assert.match(combined, /Capture Express/);
  assert.match(combined, /Note du jour/);
  assert.match(combined, /Thèmes/);
  assert.match(combined, /Versions Git/);
  assert.match(combined, /Rétro-liens/);

  // 6. V3 Phase 0 (T0a / T0b) : 4 modes cognitifs, Canvas & Frise branchés, menu + Insérer, anti-monolithe
  assert.match(studioSrc, /BrainCanvasView/);
  assert.match(studioSrc, /BrainTimelineView/);
  assert.match(studioSrc, /BrainInsertMenu/);
  assert.match(studioSrc, /BrainSidebar/);
  assert.match(studioSrc, /BrainInspectorDrawer/);
  assert.ok(
    studioSrc.split("\n").length < 1450,
    `expected brain-studio.tsx < 1450 lines after Phase 0 extraction, got ${studioSrc.split("\n").length}`,
  );
});

test("brain-studio.module.css obeys modern-ui motion discipline", () => {
  const cssSrc = fs.readFileSync(path.join(frontendRoot, "components/brain-studio.module.css"), "utf8");
  assert.doesNotMatch(cssSrc, /transition:\s*all\b/);
  assert.match(cssSrc, /prefers-reduced-motion:\s*reduce/);
});

test("renderLatexInHtml cleans $58\\,000\\,\\$$ currency without corrupting HTML tags or emitting red katex-error", () => {
  const { renderLatexInHtml } = loadBrainHtmlKatex();
  const sampleHtml = `<!DOCTYPE html><html><head><title>RSI</title></head><body>
    <p>Consolidation comprise entre <strong>$58\\,000\\,\\$$</strong> (bas du range) et <strong>$67\\,100\\,\\$$</strong> (haut du range) :</p>
    <ul>
      <li><strong>Structure de prix :</strong> Casse franchement les $67\\,100\\,\\$$ (signal de <em>breakout</em>).</li>
      <li><strong>Momentum ($RSI\\,50$) :</strong> Au-dessus de la ligne et en zone ($RSI > 70$) ou ($RSI < 30$).</li>
    </ul>
  </body></html>`;

  const out = renderLatexInHtml(sampleHtml);
  assert.doesNotMatch(out, /katex-error/);
  assert.doesNotMatch(out, /#cc0000/);
  assert.doesNotMatch(out, /in math mode at position/);
  assert.match(out, /<strong>58 000 \$<\/strong>/);
  assert.match(out, /<strong>67 100 \$<\/strong>/);
  assert.match(out, /les 67 100 \$ \(signal de <em>breakout<\/em>\)\.<\/li>/);
  assert.match(out, /class="katex"/);
});

test("brain-text-sanitizer cleans currencies, entities, invisible chars, \\(...\\) and never emits katex-error", () => {
  const {
    cleanBrainDisplayText,
    classifyMathOrCurrency,
    renderBrainInlineHtml,
    safeRenderKatexToHtml,
  } = loadBrainTextSanitizer();

  const dirty =
    "L&#x27;objectif\u200B est entre $58\\,000\\,\\$$ et $120\\,€$&nbsp;(+ $75\\%$) avec \\(RSI > 70\\) et `raw\\,code`.";
  const cleaned = cleanBrainDisplayText(dirty);
  assert.equal(
    cleaned,
    "L'objectif est entre 58 000 $ et 120 € (+ 75 %) avec $RSI > 70$ et `raw\\,code`.",
  );

  assert.deepEqual(classifyMathOrCurrency("58\\,000\\,\\$"), { kind: "currency", text: "58 000 $" });
  assert.deepEqual(classifyMathOrCurrency("120\\,\\text{€}"), { kind: "currency", text: "120 €" });
  assert.deepEqual(classifyMathOrCurrency("75\\%"), { kind: "currency", text: "75 %" });
  assert.equal(classifyMathOrCurrency("23 à "), null);
  assert.equal(classifyMathOrCurrency("<strong>oops</strong>"), null);
  assert.deepEqual(classifyMathOrCurrency("RSI > 70"), { kind: "math", tex: "RSI > 70" });

  // Formule cassée -> safeRenderKatexToHtml renvoie null (zéro katex-error rouge)
  assert.equal(safeRenderKatexToHtml("\\frac{1}{", false), null);
  const cellHtml = renderBrainInlineHtml(
    "**Breakout** à $67\\,100\\,\\$$, condition $RSI > 70$, cassé $\\frac{1}{$ et <script>alert(1)</script>",
  );
  assert.match(cellHtml, /<strong>Breakout<\/strong>/);
  assert.match(cellHtml, /67 100 \$/);
  assert.match(cellHtml, /class="katex"/);
  assert.doesNotMatch(cellHtml, /katex-error/);
  assert.doesNotMatch(cellHtml, /<script>/);
  assert.match(cellHtml, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
});

test("BrainAudioRecorder, BrainDocStack audio player and BrainKnowledgeView obey V3/modern-ui contracts", () => {
  const audioSrc = fs.readFileSync(path.join(frontendRoot, "components/brain-audio-recorder.tsx"), "utf8");
  const docStackSrc = fs.readFileSync(path.join(frontendRoot, "components/brain-doc-stack.tsx"), "utf8");
  const knowledgeSrc = fs.readFileSync(path.join(frontendRoot, "components/brain-knowledge-view.tsx"), "utf8");

  assert.match(audioSrc, /SpeechRecognition/);
  assert.match(audioSrc, /MediaRecorder/);
  assert.match(audioSrc, /<audio controls/);
  assert.match(audioSrc, /transcribeVoiceBlob/);

  assert.match(docStackSrc, /doc\.mime\.startsWith\("audio\/"\)/);
  assert.match(docStackSrc, /<audio controls/);

  assert.match(knowledgeSrc, /extractBrainKnowledge/);
  assert.match(knowledgeSrc, /fetchBrainKnowledge/);
  assert.match(knowledgeSrc, /<BrainRichText/);
});

test("Ergonomic invariants: zero native prompt/confirm, mobile drawers, Dossiers|Thèmes switch and studio optgroups", () => {
  for (const rel of ["components/brain-studio.tsx", "components/brain-editor.tsx", "components/brain-canvas-view.tsx"]) {
    const src = fs.readFileSync(path.join(frontendRoot, rel), "utf8");
    assert.doesNotMatch(src, /window\.(prompt|confirm)\(/, `${rel} must use BrainInlineDialog instead of native prompt/confirm`);
  }
  const cssSrc = fs.readFileSync(path.join(frontendRoot, "components/brain-studio.module.css"), "utf8");
  assert.match(cssSrc, /@media\s*\(max-width:\s*900px\)[\s\S]*?\.calmSidebar/);
  assert.match(cssSrc, /@media\s*\(max-width:\s*900px\)[\s\S]*?\.connectionsDrawer/);

  const sidebarSrc = fs.readFileSync(path.join(frontendRoot, "components/brain-sidebar.tsx"), "utf8");
  assert.match(sidebarSrc, /navTreeMode/);

  const shellSrc = fs.readFileSync(path.join(frontendRoot, "components/studio-standalone-shell.tsx"), "utf8");
  assert.match(shellSrc, /<optgroup/);
});
