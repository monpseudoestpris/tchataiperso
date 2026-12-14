/**
 * Nettoyeur et moteur de rendu LaTeX / chaînes parasites canonique pour le Deuxième Cerveau.
 * Module pur TypeScript (sans JSX ni DOM), partagé par :
 * - l'éditeur CodeMirror (`brain-editor.tsx`)
 * - le rendu HTML de la Page Web (`brain-html-katex.ts`)
 * - le composant React `<BrainRichText />` (`brain-rich-text.tsx`)
 * - les tests unitaires Node (`tests/brain-studio.test.mjs`)
 */

import katex from "katex";
import "katex/contrib/mhchem";

const INVISIBLE_CHARS_RE = /[\u200B-\u200D\uFEFF\u00AD]/g;
const LINE_SEP_RE = /[\u2028\u2029]/g;
const HTML_TAG_INSIDE_RE = /<\/?[a-zA-Z][^>]*>/;

// Artefacts monétaires / pourcentages générés par LLM en mode LaTeX :
// `$58\,000\,\$$`, `$58\,000\,$$`, `67\,100\,\$`, `$120\,€$`, `$120\,\text{€}$`, `$75\%$`, `$\$58\,000$`
const CURRENCY_USD_TRAIL_RE =
  /(?<!\\)\$\s*([0-9][0-9.,\s\\,'’]*?)\s*(?:\\[,;!]?\s*)*(?:\\\$|\$)\s*\$(?!\$)/g;
const CURRENCY_USD_LEAD_RE =
  /(?<!\\)\$\s*\\\$\s*(?:\\[,;!]?\s*)*([0-9][0-9.,\s\\,'’]*?)\s*\$(?!\$)/g;
const CURRENCY_USD_BARE_RE =
  /(?:\$\s*)?([0-9][0-9.,\s\\,'’]*?)\s*(?:\\[,;!]\s*)+\\\$/g;
const CURRENCY_EUR_WRAPPED_RE =
  /(?<!\\)\$\s*([0-9][0-9.,\s\\,'’]*?)\s*(?:\\[,;!]?\s*)*(?:€|\\text\{\s*€\s*\}|\\euro\b)\s*\$(?!\$)/g;
const CURRENCY_EUR_BARE_RE =
  /([0-9][0-9.,\s\\,'’]*?)\s*(?:\\[,;!]\s*)+€/g;
const PERCENT_WRAPPED_RE =
  /(?<!\\)\$\s*([+-]?[0-9][0-9.,\s\\,'’]*?)\s*(?:\\[,;!]?\s*)*\\%\s*\$(?!\$)/g;
const PERCENT_BARE_RE =
  /([+-]?[0-9][0-9.,\s\\,'’]*?)\s*(?:\\[,;!]\s*)+\\%/g;
const PURE_SPACED_NUM_RE =
  /(?<!\\)\$\s*([0-9]{1,3}(?:\s*\\[,;!]\s*[0-9]{3})+)\s*\$(?!\$)/g;

const NAMED_HTML_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ensp: " ",
  emsp: " ",
  thinsp: " ",
  rsquo: "’",
  lsquo: "‘",
  ldquo: "«",
  rdquo: "»",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  euro: "€",
  times: "×",
  minus: "−",
  ge: "≥",
  le: "≤",
  rarr: "→",
  larr: "←",
};

function formatHumanNumber(rawNum: string): string {
  return rawNum
    .replace(/\\[,;!]/g, " ")
    .replace(/\u00A0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function decodeHtmlEntities(raw: string): string {
  if (!raw || !raw.includes("&")) return raw;
  return raw.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (full, entity: string) => {
    if (entity.startsWith("#x") || entity.startsWith("#X")) {
      const cp = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : full;
    }
    if (entity.startsWith("#")) {
      const cp = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : full;
    }
    return NAMED_HTML_ENTITIES[entity.toLowerCase()] ?? full;
  });
}

/**
 * Nettoie uniquement les artefacts monétaires / pourcentages LaTeX (`$58\,000\,\$$` → `58 000 $`).
 * Sûr à appeler directement sur du HTML (ne touche ni aux balises ni aux entités HTML).
 */
export function cleanLatexCurrencyArtifacts(text: string): string {
  if (!text) return text;
  return text
    .replace(CURRENCY_USD_TRAIL_RE, (_m, num: string) => `${formatHumanNumber(num)} $`)
    .replace(CURRENCY_USD_LEAD_RE, (_m, num: string) => `$${formatHumanNumber(num)}`)
    .replace(CURRENCY_USD_BARE_RE, (_m, num: string) => `${formatHumanNumber(num)} $`)
    .replace(CURRENCY_EUR_WRAPPED_RE, (_m, num: string) => `${formatHumanNumber(num)} €`)
    .replace(CURRENCY_EUR_BARE_RE, (_m, num: string) => `${formatHumanNumber(num)} €`)
    .replace(PERCENT_WRAPPED_RE, (_m, num: string) => `${formatHumanNumber(num)} %`)
    .replace(PERCENT_BARE_RE, (_m, num: string) => `${formatHumanNumber(num)} %`)
    .replace(PURE_SPACED_NUM_RE, (_m, num: string) => formatHumanNumber(num));
}

/**
 * Nettoie un texte brut / Markdown issu d'un LLM, d'un transcript ou d'un OCR avant affichage :
 * - supprime les caractères invisibles (ZWSP, BOM, soft hyphen)
 * - décode les entités HTML (`&#x27;`, `&nbsp;`, `&rsquo;`, etc.)
 * - normalise les montants monétaires et pourcentages LaTeX (`$58\,000\,\$$`, `$120\,€$`, `$75\%$`)
 * - convertit `\(...\)` en `$...$` hors blocs de code
 * - nettoie les espaces fines LaTeX orphelines (`\,`, `\;`, `\!`) hors blocs math/code
 */
export function cleanBrainDisplayText(raw: string): string {
  if (!raw) return raw;
  let out = raw
    .replace(/\r\n?/g, "\n")
    .replace(INVISIBLE_CHARS_RE, "")
    .replace(LINE_SEP_RE, "\n")
    .replace(/\u00A0/g, " ");

  out = decodeHtmlEntities(out);
  out = cleanLatexCurrencyArtifacts(out);

  // Protéger les spans de code inline (`...`) pour ne pas altérer le code source
  const codeSpans: string[] = [];
  out = out.replace(/`[^`\n]+`/g, (match) => {
    const idx = codeSpans.length;
    codeSpans.push(match);
    return `\uE000CODE_${idx}\uE001`;
  });

  // Normaliser \( ... \) -> $...$ et \[ ... \] -> $$...$$
  out = out.replace(/\\\(([^()\n]*(?:\([^()\n]*\)[^()\n]*)*?)\\\)/g, (_m, inner: string) => `$${inner.trim()}$`);
  out = out.replace(/\\\[([\s\S]+?)\\\]/g, (_m, inner: string) => `$$${inner.trim()}$$`);

  // Protéger les blocs math légitimes avant de nettoyer les `\,` / `\$` / `\%` orphelins hors math
  const mathSpans: string[] = [];
  out = out.replace(
    /(?<!\\)\$\$(?!\$)([\s\S]+?)(?<!\\)\$\$(?!\$)|(?<!\\)\$(?!\$|\s)((?:\\.|[^$\\\n])+?)(?<!\\|\s)\$(?!\$)/g,
    (match) => {
      const idx = mathSpans.length;
      mathSpans.push(match);
      return `\uE000MATH_${idx}\uE001`;
    },
  );

  // Hors math et hors code : supprimer les espaces fines LaTeX parasites et échappements \$ / \%
  out = out
    .replace(/(\d)\s*\\[,;!]\s*(\d)/g, "$1 $2")
    .replace(/\\[,;!]/g, " ")
    .replace(/\\\$/g, "$")
    .replace(/\\%/g, "%");

  // Restaurer math puis code
  out = out.replace(/\uE000MATH_(\d+)\uE001/g, (_m, idx: string) => mathSpans[Number(idx)] ?? "");
  out = out.replace(/\uE000CODE_(\d+)\uE001/g, (_m, idx: string) => codeSpans[Number(idx)] ?? "");
  return out;
}

export type MathOrCurrencyResult =
  | { kind: "currency"; text: string }
  | { kind: "math"; tex: string }
  | null;

/**
 * Classifie le contenu entre `$...$` :
 * - montant monétaire / pourcentage / nombre formaté (`58\,000\,\$`, `120\,€`, `75\%`) -> `{ kind: "currency", text }`
 * - faux positif texte entre deux prix (`23 à `, contenant balise HTML) -> `null`
 * - véritable expression mathématique (`RSI > 70`, `\frac{a}{b}`) -> `{ kind: "math", tex }`
 */
export function classifyMathOrCurrency(rawExpr: string): MathOrCurrencyResult {
  const trimmed = decodeHtmlEntities(rawExpr).trim();
  if (!trimmed || HTML_TAG_INSIDE_RE.test(trimmed)) return null;

  // Montant en dollars : `58\,000\,\$`, `\$58\,000`, `58\,000`
  if (/^(?:\\\$)?\s*[\d.,\s\\,'’]+(?:\s*\\\$)?$/.test(trimmed)) {
    const hasDollar = trimmed.includes("\\$");
    const hasThinSpace = /\\[,;!]/.test(trimmed);
    if (hasDollar || hasThinSpace) {
      const cleanNum = formatHumanNumber(trimmed.replace(/\\\$/g, ""));
      return { kind: "currency", text: hasDollar ? `${cleanNum} $` : cleanNum };
    }
    return null;
  }

  // Montant en euros : `120\,€` ou `120\,\text{€}`
  if (/^[\d.,\s\\,'’]+(?:\\[,;!]?\s*)*(?:€|\\text\{\s*€\s*\}|\\euro)$/.test(trimmed)) {
    const cleanNum = formatHumanNumber(trimmed.replace(/(?:€|\\text\{\s*€\s*\}|\\euro)/g, ""));
    return { kind: "currency", text: `${cleanNum} €` };
  }

  // Pourcentage pur : `75\%` ou `75\,\%`
  if (/^[+-]?[\d.,\s\\,'’]+(?:\\[,;!]?\s*)*\\%$/.test(trimmed)) {
    const cleanNum = formatHumanNumber(trimmed.replace(/\\%/g, ""));
    return { kind: "currency", text: `${cleanNum} %` };
  }

  // Faux positif entre deux prix (`$23 à $62` -> expr = `23 à `)
  if (/^\d[\d,.\s]*\s+[a-zA-ZÀ-ÿ]/.test(trimmed) && !/[=<>+\-*/^_\\]/.test(trimmed)) {
    return null;
  }

  return { kind: "math", tex: trimmed.replace(/\\\$/g, "\\text{\\$}") };
}

/**
 * Rend une expression LaTeX avec KaTeX en mode strict (`throwOnError: true`) :
 * retourne `null` en cas d'erreur pour ne JAMAIS produire de `<span class="katex-error" style="color:#cc0000">`.
 */
export function safeRenderKatexToHtml(tex: string, displayMode: boolean): string | null {
  if (!tex || HTML_TAG_INSIDE_RE.test(tex)) return null;
  const cleaned = decodeHtmlEntities(tex).trim().replace(/\\\$/g, "\\text{\\$}");
  if (!cleaned) return null;
  try {
    return katex.renderToString(cleaned, {
      displayMode,
      throwOnError: true,
      strict: false,
    });
  } catch {
    return null;
  }
}

/** Convertit un fragment LaTeX invalide en texte lisible de secours (sans `\,`, `\$`, `\%`). */
export function fallbackReadableTex(tex: string): string {
  return decodeHtmlEntities(tex)
    .replace(/\\text\{([^}]*)\}/g, "$1")
    .replace(/\\mathrm\{([^}]*)\}/g, "$1")
    .replace(/\\[,;!]/g, " ")
    .replace(/\\\$/g, "$")
    .replace(/\\%/g, "%")
    .replace(/\s+/g, " ")
    .trim();
}

export function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Rend un texte inline Markdown + LaTeX en HTML sûr (pour cellules de tableaux CodeMirror).
 * Tous les caractères HTML du texte source sont échappés avant d'injecter KaTeX / <strong> / <em> / <code> / <mark>.
 */
export function renderBrainInlineHtml(raw: string): string {
  const cleaned = cleanBrainDisplayText(raw);
  const placeholders: string[] = [];
  const stash = (html: string): string => {
    const idx = placeholders.length;
    placeholders.push(html);
    return `\uE002HTML_${idx}\uE003`;
  };

  // 1. Extraire le code inline avant tout
  let work = cleaned.replace(/`([^`\n]+)`/g, (_m, code: string) => stash(`<code>${escapeHtml(code)}</code>`));

  // 2. Extraire et rendre les formules inline `$...$`
  work = work.replace(
    /(?<!\\)\$(?!\$|\s)((?:\\.|[^$\\\n])+?)(?<!\\|\s)\$(?!\$)/g,
    (full, expr: string) => {
      const classified = classifyMathOrCurrency(expr);
      if (!classified) return full;
      if (classified.kind === "currency") return escapeHtml(classified.text);
      const rendered = safeRenderKatexToHtml(classified.tex, false);
      return rendered ? stash(rendered) : escapeHtml(fallbackReadableTex(classified.tex));
    },
  );

  // 3. Échapper le reste du texte puis appliquer les styles Markdown simples
  work = escapeHtml(work)
    .replace(/==([^=\n]{1,180})==/g, "<mark>$1</mark>")
    .replace(/\*\*([^*\n]+?)\*\*/g, "<strong>$1</strong>")
    .replace(/(?<!\*)\*(?!\*|\s)([^*\n]+?)(?<!\s|\*)\*(?!\*)/g, "<em>$1</em>");

  // 4. Restaurer les fragments HTML/KaTeX sûrs
  return work.replace(/\uE002HTML_(\d+)\uE003/g, (_m, idx: string) => placeholders[Number(idx)] ?? "");
}
