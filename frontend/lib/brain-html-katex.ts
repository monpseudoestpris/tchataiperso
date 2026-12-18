/** Post-traitement KaTeX sûr pour les pages HTML générées par l'agent du Deuxième Cerveau. */

import {
  classifyMathOrCurrency,
  cleanLatexCurrencyArtifacts,
  escapeHtml,
  safeRenderKatexToHtml,
} from "./brain-text-sanitizer";
import { readOfflineMode } from "./offline-mode";

const KATEX_CSS_LINK =
  '<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.47/dist/katex.min.css" crossorigin="anonymous" />';

const KATEX_FALLBACK_STYLE = `<style>
.katex-display { margin: 14px 0; overflow-x: auto; overflow-y: hidden; padding: 4px 0; text-align: center; }
.katex { font-size: 1.05em; font-family: KaTeX_Main, "Times New Roman", serif; }
.katex-mathml { position: absolute; clip: rect(1px, 1px, 1px, 1px); padding: 0; border: 0; height: 1px; width: 1px; overflow: hidden; }
.katex .mfrac { display: inline-flex; flex-direction: column; vertical-align: middle; text-align: center; padding: 0 0.15em; }
.katex .mfrac > span:first-child { border-bottom: 1px solid currentColor; padding-bottom: 1px; }
</style>`;

const LATEX_COMMAND_HINT = /\\(?:frac|sum|mathrm|text|begin\{|sqrt|sigma|mu|alpha|beta|gamma|delta|ge|le|neq|times|cdot|left|right|prod|int|log|exp|max|min)\b/;
const HTML_TAG_INSIDE_RE = /<\/?[a-zA-Z][^>]*>/;

function renderTexOrFallback(expr: string, displayMode: boolean, fallbackHtml: string): string {
  if (HTML_TAG_INSIDE_RE.test(expr)) {
    return fallbackHtml;
  }
  const rendered = safeRenderKatexToHtml(expr, displayMode);
  return rendered ?? fallbackHtml;
}

export function renderLatexInHtml(rawHtml: string): string {
  if (!rawHtml) return rawHtml;

  // Protéger <script> et <style> pour ne jamais toucher au CSS/JS
  const protectedBlocks: string[] = [];
  let work = rawHtml.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, (match) => {
    const idx = protectedBlocks.length;
    protectedBlocks.push(match);
    return `__BRAIN_PROTECTED_${idx}__`;
  });

  // 0. Nettoyer tous les artefacts monétaires / pourcentages (`$58\,000\,\$$`, `$120\,€$`, `$75\%$`)
  work = cleanLatexCurrencyArtifacts(work);

  // 1. Blocs display $$...$$ (sans aucune balise HTML à l'intérieur) et \[...\]
  work = work.replace(/(?<!\\)\$\$(?!\$)([\s\S]+?)(?<!\\)\$\$(?!\$)/g, (full, expr: string) =>
    renderTexOrFallback(expr, true, full),
  );
  work = work.replace(/\\\[([\s\S]+?)\\\]/g, (full, expr: string) =>
    renderTexOrFallback(expr, true, full),
  );

  // 2. Inline \(...\) et $...$ (sans jamais traverser une balise HTML `<strong>`, `<li>`, etc.)
  work = work.replace(/\\\(([\s\S]+?)\\\)/g, (full, expr: string) =>
    renderTexOrFallback(expr, false, full),
  );
  work = work.replace(/(?<!\\)\$(?!\$|\s)((?:\\.|[^$\\\n])+?)(?<!\\|\s)\$(?!\$)/g, (full, expr: string) => {
    const classified = classifyMathOrCurrency(expr);
    if (!classified) return full;
    if (classified.kind === "currency") return escapeHtml(classified.text);
    return renderTexOrFallback(classified.tex, false, full);
  });

  // 3. Rattrapage : blocs <div>, <p>, <code> ou <pre> où l'IA a écrit du LaTeX brut sans $
  work = work.replace(
    /<(div|p|pre|code)([^>]*)>([^<>]*\\(?:frac|sum|mathrm|text|begin\{|sigma|mu|ge|le)[^<>]*)<\/\1>/gi,
    (full, tag: string, attrs: string, inner: string) => {
      if (!LATEX_COMMAND_HINT.test(inner)) return full;
      const isDisplay = tag.toLowerCase() !== "code" || inner.includes("\\frac") || inner.includes("\\begin{");
      const rendered = renderTexOrFallback(inner, isDisplay, inner);
      return `<${tag}${attrs}>${rendered}</${tag}>`;
    },
  );

  // Restaurer <script> et <style>
  work = work.replace(/__BRAIN_PROTECTED_(\d+)__/g, (_m, idxStr: string) => protectedBlocks[Number(idxStr)] ?? "");

  // Injecter le CSS KaTeX dans <head> si absent (zéro requête CDN externe en Mode Hors-Ligne)
  if (!work.includes("katex.min.css")) {
    const headAssets = readOfflineMode()
      ? KATEX_FALLBACK_STYLE
      : `${KATEX_CSS_LINK}\n${KATEX_FALLBACK_STYLE}`;
    if (/<\/head>/i.test(work)) {
      work = work.replace(/<\/head>/i, `${headAssets}\n</head>`);
    } else {
      work = `${headAssets}\n${work}`;
    }
  }
  return work;
}
