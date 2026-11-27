import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import ts from "typescript";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkRehype from "remark-rehype";
import rehypeKatex from "rehype-katex";

function loadMathMarkdownModule() {
  const filePath = path.resolve(process.cwd(), "lib/math-markdown.ts");
  const source = fs.readFileSync(filePath, "utf8");
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const mod = { exports: {} };
  vm.runInNewContext(transpiled.outputText, {
    module: mod,
    exports: mod.exports,
  });
  return mod.exports;
}

const { normalizeMathMarkdown } = loadMathMarkdownModule();

const processor = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkMath)
  .use(remarkRehype)
  .use(rehypeKatex, { throwOnError: true, strict: "ignore" });

async function renderStrict(markdown) {
  const normalized = normalizeMathMarkdown(markdown);
  const tree = processor.parse(normalized);
  const hast = await processor.run(tree);
  return { normalized, hast, serialized: JSON.stringify(hast) };
}

test("renders escaped dollar currency inside inline math without KaTeX parse errors", async () => {
  const input = [
    "Gardons $V_0 = 5\\text{ M}\\$$ et $C = 150\\,000\\$/\\text{an}$.",
    "",
    "- **Valeur de l'actif à 20 ans** : $V(20) = 5 \\times 1{,}07^{20} = \\mathbf{19{,}35\\text{ M}\\$}$.",
    "- **Dette accumulée à 20 ans** : $D(20) = 0{,}15 \\times \\frac{1{,}04^{20}-1}{0{,}04} = \\mathbf{4{,}47\\text{ M}\\$}$ (dont $3{,}00\\text{ M}\\$$ consommés par Papa et $1{,}47\\text{ M}\\$$ d'intérêts).",
    "- **Au décès** : les enfants vendent à $19{,}35\\text{ M}\\$$ sans impôt sur le gain, remboursent les $4{,}47\\text{ M}\\$$.",
    "",
    "1. **S'il vend tout à $t = 0$** : il paie $1{,}225\\text{ M}\\$$ d'impôt, réinvestit $3{,}775\\text{ M}\\$$ à 7% et prélève $150\\text{ k}\\$/\\text{an}$. Au bout de 20 ans, il ne reste que **$\\mathbf{8{,}46\\text{ M}\\$}$**.",
  ].join("\n");

  const { serialized } = await renderStrict(input);
  assert.doesNotMatch(serialized, /katex-error/);
  assert.match(serialized, /"value":"\$"/);
  assert.match(serialized, /sans impôt sur le gain/);
  assert.match(serialized, /à 7% et prélève/);
});

test("renders escaped dollar inside display math, \\(...\\), and \\[...\\]", async () => {
  const samples = [
    "$$V_0 = 5\\text{ M}\\$$$",
    "$$\nV_0 = 5\\text{ M}\\$\n$$",
    "Montant : \\(V_0 = 5\\text{ M}\\$\\) et \\(C = 150\\,000\\$/\\text{an}\\).",
    "\\[D(20) = \\mathbf{4{,}47\\text{ M}\\$}\\]",
  ];

  for (const sample of samples) {
    const { serialized } = await renderStrict(sample);
    assert.doesNotMatch(serialized, /katex-error/);
    assert.match(serialized, /"value":"\$"/);
  }
});

test("preserves LaTeX line break \\\\ immediately before closing $ or \\$", async () => {
  const { normalized, serialized } = await renderStrict(
    "$$a \\\\ b \\\\\\$$$"
  );
  assert.match(normalized, /a \\\\ b \\\\\{\\char36\}/);
  assert.doesNotMatch(serialized, /katex-error/);
});

test("does not corrupt code blocks, inline code, or literal currency outside math", async () => {
  const input = [
    "Inline code `$V_0 = 5\\text{ M}\\$$` stays untouched.",
    "",
    "```tex",
    "$V_0 = 5\\text{ M}\\$$",
    "```",
    "",
    "Hors math : 50\\$ par jour, ou $50 et $x = 2\\$$.",
  ].join("\n");

  const normalized = normalizeMathMarkdown(input);
  assert.match(normalized, /`\$V_0 = 5\\text\{ M\}\\\$\$`/);
  assert.match(normalized, /```tex\n\$V_0 = 5\\text\{ M\}\\\$\$\n```/);
  assert.match(normalized, /50\\\$ par jour/);
  assert.match(normalized, /\$x = 2\{\\char36\}\$/);
});
