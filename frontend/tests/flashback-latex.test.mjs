import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import katex from "katex";
import "katex/contrib/mhchem";
import ts from "typescript";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, "..");
const nodeRequire = createRequire(import.meta.url);

function loadLatexMathPreview() {
  const fullPath = path.join(frontendRoot, "lib/flashback/latexMathPreview.ts");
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
      if (id === "katex") return katex;
      if (id === "katex/contrib/mhchem") return {};
      return nodeRequire(id);
    },
    mod,
  );
  return mod.exports;
}

const { fixBrokenMath, normalizeLatexForKatex, renderLatexToHtml, splitTextWithMath } =
  loadLatexMathPreview();

test("fixBrokenMath and splitTextWithMath repair accidental newline after opening $ without breaking $$ or currency", () => {
  const broken =
    "Soient $\\mathcal{C}_f$ et $\n\\mathcal{C}_g$ les courbes représentatives de $f$ et $g$.";
  const segs = splitTextWithMath(broken);
  const mathSegs = segs.filter((s) => s.kind === "inline_math").map((s) => s.latex);
  assert.deepEqual(mathSegs, ["\\mathcal{C}_f", "\\mathcal{C}_g", "f", "g"]);

  // Ne casse pas les blocs $$...$$
  const block = "Calcul :\n$$\nx^2 + 1 = 0\n$$";
  assert.equal(fixBrokenMath(block), block);

  // Ne transforme pas des montants isolés en math
  const currency = "Prix : 10 $\nTotal : 20 $";
  assert.equal(fixBrokenMath(currency), currency);
});

test("normalizeLatexForKatex converts HTML math entities (&infin;, &le;, numeric) to valid LaTeX", () => {
  assert.equal(normalizeLatexForKatex("x \\in [a; +&infin;["), "x \\in [a; +\\infty[");
  assert.equal(normalizeLatexForKatex("-&infin;"), "-\\infty");
  assert.equal(normalizeLatexForKatex("a &le; x &lt; b &ne; c"), "a \\le x < b \\ne c");
  assert.equal(normalizeLatexForKatex("&#8734; + &#x221e;"), "\\infty + \\infty");
  assert.equal(normalizeLatexForKatex("&alpha;x + &beta;y"), "\\alpha x + \\beta y");
  assert.equal(normalizeLatexForKatex("x &rarr; +&infin;"), "x \\rightarrow +\\infty");
});

test("normalizeLatexForKatex preserves bare alignment & in aligned/cases/matrix environments", () => {
  const aligned = "\\begin{aligned} x &= 1 \\\\ y &= 2 \\end{aligned}";
  assert.equal(normalizeLatexForKatex(aligned), aligned);

  const cases = "f(x) = \\begin{cases} x & \\text{si } x \\ge 0 \\\\ -x & \\text{sinon} \\end{cases}";
  assert.equal(normalizeLatexForKatex(cases), cases);
});

test("renderLatexToHtml renders &infin; and alignment environments with zero KaTeX error", () => {
  const htmlInterval = renderLatexToHtml("x \\in [a; +&infin;[", false);
  assert.doesNotMatch(htmlInterval, /katex-error/);
  assert.match(htmlInterval, /∞/);

  const htmlNumeric = renderLatexToHtml("]-&#8734;; b[", false);
  assert.doesNotMatch(htmlNumeric, /katex-error/);
  assert.match(htmlNumeric, /∞/);

  const htmlAligned = renderLatexToHtml("\\begin{aligned} x &= a + b \\\\ y &= c \\end{aligned}", true);
  assert.doesNotMatch(htmlAligned, /katex-error/);
});
