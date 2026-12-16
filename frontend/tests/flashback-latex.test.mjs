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

test("fixBrokenMath repairs bracket-inverted [$ ... $] and spaced $ ... $ quiz intervals without breaking currency", () => {
  const segsUnion = splitTextWithMath("[$ -5; -2 ] \\cup [ 3; 5 $]");
  assert.equal(segsUnion.length, 1);
  assert.equal(segsUnion[0].kind, "inline_math");
  assert.equal(segsUnion[0].latex, "[-5; -2 ] \\cup [ 3; 5]");
  assert.doesNotMatch(renderLatexToHtml(segsUnion[0].latex, false), /katex-error/);

  const segsSimple = splitTextWithMath("[$ -2; 3 $]");
  assert.equal(segsSimple.length, 1);
  assert.equal(segsSimple[0].kind, "inline_math");
  assert.equal(segsSimple[0].latex, "[-2; 3]");

  const segsSpaced = splitTextWithMath("Intervalle $ -3; -2 $ et $ x \\le 4 $");
  const mathParts = segsSpaced.filter((s) => s.kind === "inline_math").map((s) => s.latex);
  assert.deepEqual(mathParts, ["-3; -2", "x \\le 4"]);

  // Ne casse toujours pas les montants
  assert.equal(fixBrokenMath("Cela coûte 10 $ et 20 $."), "Cela coûte 10 $ et 20 $.");
});

test("fixBrokenMath repairs bare LaTeX sets (\\{-1{,}5; 0\\}), \\left...\\right, spaced $ \\{0; 1\\} $ and \\dfrac", () => {
  for (const rawSet of ["\\{-1{,}5; 0\\}", "\\{0; 1\\}", "\\{1; 1{,}5\\}", "\\{\\frac{1}{2}; 1\\}"]) {
    const segs = splitTextWithMath(rawSet);
    assert.equal(segs.length, 1, `Expected 1 math segment for ${rawSet}`);
    assert.equal(segs[0].kind, "inline_math");
    assert.doesNotMatch(renderLatexToHtml(segs[0].latex, false), /katex-error/);
  }

  const leftRight = splitTextWithMath("Intervalle \\left]-\\infty ; 2\\right] et \\dfrac{3}{2}");
  const lrMath = leftRight.filter((s) => s.kind === "inline_math").map((s) => s.latex);
  assert.deepEqual(lrMath, ["\\left]-\\infty ; 2\\right]", "\\dfrac{3}{2}"]);
  for (const expr of lrMath) {
    assert.doesNotMatch(renderLatexToHtml(expr, false), /katex-error/);
  }

  const spacedSet = splitTextWithMath("$ \\{0; 1\\} $");
  assert.equal(spacedSet.length, 1);
  assert.equal(spacedSet[0].kind, "inline_math");
  assert.equal(spacedSet[0].latex, "\\{0; 1\\}");
});
