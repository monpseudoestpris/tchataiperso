import katex from "katex";
import "katex/contrib/mhchem";

/**
 * Moteur de rendu LaTeX canonique (KaTeX sûr : trust=false, throwOnError=false)
 * + utilitaires de tokenisation Markdown/LaTeX utilisés partout dans flash2.
 */

export type MathSegment =
  | { kind: "text"; content: string }
  | { kind: "inline_math"; latex: string }
  | { kind: "display_math"; latex: string };

const HTML_ENTITY_TO_LATEX: Readonly<Record<string, string>> = {
  infin: "\\infty",
  le: "\\le",
  leq: "\\leq",
  ge: "\\ge",
  geq: "\\geq",
  ne: "\\ne",
  neq: "\\neq",
  lt: "<",
  gt: ">",
  minus: "-",
  times: "\\times",
  divide: "\\div",
  plusmn: "\\pm",
  middot: "\\cdot",
  sdot: "\\cdot",
  asymp: "\\approx",
  equiv: "\\equiv",
  rarr: "\\rightarrow",
  larr: "\\leftarrow",
  harr: "\\leftrightarrow",
  rArr: "\\Rightarrow",
  lArr: "\\Leftarrow",
  hArr: "\\Leftrightarrow",
  isin: "\\in",
  notin: "\\notin",
  cup: "\\cup",
  cap: "\\cap",
  sub: "\\subset",
  sube: "\\subseteq",
  empty: "\\emptyset",
  forall: "\\forall",
  exist: "\\exists",
  nabla: "\\nabla",
  part: "\\partial",
  sum: "\\sum",
  prod: "\\prod",
  int: "\\int",
  deg: "^{\\circ}",
  nbsp: " ",
  thinsp: " ",
  ensp: " ",
  emsp: " ",
  alpha: "\\alpha",
  beta: "\\beta",
  gamma: "\\gamma",
  Gamma: "\\Gamma",
  delta: "\\delta",
  Delta: "\\Delta",
  epsilon: "\\epsilon",
  zeta: "\\zeta",
  eta: "\\eta",
  theta: "\\theta",
  Theta: "\\Theta",
  iota: "\\iota",
  kappa: "\\kappa",
  lambda: "\\lambda",
  Lambda: "\\Lambda",
  mu: "\\mu",
  nu: "\\nu",
  xi: "\\xi",
  Xi: "\\Xi",
  pi: "\\pi",
  Pi: "\\Pi",
  rho: "\\rho",
  sigma: "\\sigma",
  Sigma: "\\Sigma",
  tau: "\\tau",
  upsilon: "\\upsilon",
  phi: "\\phi",
  Phi: "\\Phi",
  chi: "\\chi",
  psi: "\\psi",
  Psi: "\\Psi",
  omega: "\\omega",
  Omega: "\\Omega",
};

const UNICODE_TO_LATEX: Readonly<Record<string, string>> = {
  "∞": "\\infty",
  "≤": "\\le",
  "≥": "\\ge",
  "≠": "\\ne",
  "×": "\\times",
  "÷": "\\div",
  "±": "\\pm",
  "−": "-",
  "·": "\\cdot",
  "≈": "\\approx",
  "≡": "\\equiv",
  "→": "\\rightarrow",
  "←": "\\leftarrow",
  "↔": "\\leftrightarrow",
  "⇒": "\\Rightarrow",
  "⇐": "\\Leftarrow",
  "⇔": "\\Leftrightarrow",
  "∈": "\\in",
  "∉": "\\notin",
  "∪": "\\cup",
  "∩": "\\cap",
  "∅": "\\emptyset",
  "∀": "\\forall",
  "∃": "\\exists",
  "\u00a0": " ",
};

/**
 * Convertit les entités HTML égarées dans une formule LaTeX (ex. `&infin;`, `&le;`, `&#8734;`)
 * en commandes LaTeX valides, sans jamais altérer les `&` d'alignement (`aligned`, `cases`, `matrix`).
 */
export function normalizeLatexForKatex(expr: string): string {
  if (!expr || !expr.includes("&")) {
    return expr;
  }
  return expr.replace(
    /&(?:#x([0-9a-fA-F]{1,6})|#(\d{1,7})|([A-Za-z][A-Za-z0-9]{1,15}));/g,
    (fullMatch, hexCode: string | undefined, decCode: string | undefined, named: string | undefined, offset: number, source: string) => {
      let replacement: string | undefined;
      if (named) {
        replacement = HTML_ENTITY_TO_LATEX[named];
      } else {
        const codePoint = hexCode ? Number.parseInt(hexCode, 16) : Number.parseInt(decCode ?? "", 10);
        if (Number.isFinite(codePoint) && codePoint > 0 && codePoint <= 0x10ffff) {
          const ch = String.fromCodePoint(codePoint);
          replacement = UNICODE_TO_LATEX[ch] ?? (ch === "&" ? "\\&" : ch);
        }
      }
      if (replacement === undefined) {
        return fullMatch;
      }
      const nextChar = source[offset + fullMatch.length] ?? "";
      if (replacement.startsWith("\\") && /[A-Za-z]$/.test(replacement) && /[A-Za-z]/.test(nextChar)) {
        return `${replacement} `;
      }
      return replacement;
    },
  );
}

/**
 * Rend une expression LaTeX en HTML + MathML sûr via KaTeX.
 * `trust: false` bloque strictement toute commande dangereuse (\href, \url, \htmlClass, etc.).
 */
export function renderLatexToHtml(expr: string, displayMode: boolean): string {
  const cleaned = normalizeLatexForKatex(expr.trim());
  if (!cleaned) {
    return "";
  }
  return katex.renderToString(cleaned, {
    displayMode,
    throwOnError: false,
    strict: false,
    trust: false,
    output: "htmlAndMathml",
    macros: {
      "\\prescript": "{}^{#1}_{#2}\\!#3",
    },
  });
}

/**
 * Répare les commandes LaTeX orphelines oubliées hors des délimiteurs `$...$`
 * (ex. `\\frac{1}{2}`, `\\overrightarrow{AB}`, `\\sqrt{2}`) sans jamais altérer
 * les blocs mathématiques déjà délimités (porté de `flash/Flashcard3FaceViewer.tsx`).
 */
export function fixBrokenMath(text: string): string {
  if (!text) {
    return "";
  }
  const normalized = text
    .replace(/\\cdotp\b/g, "\\cdot ")
    // Répare un saut de ligne parasite juste après un `$` ouvrant (ex. "Soient $\mathcal{C}_f$ et $\n\mathcal{C}_g$")
    // sans toucher aux blocs `$$...$$` ni aux montants isolés ("10 $\n20 $").
    .replace(/(?<!\$)\$(?!\$)[ \t]*\r?\n[ \t]*((?=[^\n$]*[\\_^=<>])[^\n$]{1,120}\$)/g, "$$$1")
    // Répare les intervalles où `$` a été placé à l'intérieur des crochets (ex. "[$ -5; -2 ] \cup [ 3; 5 $]" ou "[$ -2; 3 $]")
    .replace(/([[\]])\$(?!\$)\s*([^$\n]{1,160}?)\s*\$(?!\$)([[\]])/g, (_m, open: string, inner: string, close: string) => {
      return `$${open}${inner.trim()}${close}$`;
    })
    // Répare les délimiteurs `$ ... $` avec espaces internes contenant de vraies maths (jamais les montants "10 $ et 20 $")
    .replace(
      /(?<!\$)\$(?!\$)[ \t]+((?=[^$\n]*(?:\\(?:[a-zA-Z]+|[{}\[\]()])|[_^=<>]|;\s*-?\d))[^$\n]{1,160}?)[ \t]*\$(?!\$)/g,
      (_m, inner: string) => `$${inner.trim()}$`,
    )
    .replace(
      /(?<!\$)\$(?!\$)([^$\n]{1,160}?(?:\\(?:[a-zA-Z]+|[{}\[\]()])|[_^=<>]|;\s*-?\d)[^$\n]{0,80}?)[ \t]+\$(?!\$)/g,
      (_m, inner: string) => `$${inner.trim()}$`,
    );

  const mathSplitRe = /(\$\$[\s\S]*?\$\$|\$[^$\n]+?\$|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\))/;
  const wrapOutsideMath = (source: string, pattern: RegExp): string => {
    const segs = source.split(mathSplitRe);
    for (let i = 0; i < segs.length; i += 2) {
      const chunk = segs[i];
      if (chunk) {
        segs[i] = chunk.replace(pattern, "$$$1$$");
      }
    }
    return segs.join("");
  };

  let work = normalized;
  // 1. Blocs délimités complets orphelins (\left...\right et ensembles \{...\}) avant les commandes atomiques
  work = wrapOutsideMath(
    work,
    /(\\left\s*(?:\\?[{}\[\]()|.])[^\n$]{1,160}?\\right\s*(?:\\?[{}\[\]()|.]))/g,
  );
  work = wrapOutsideMath(
    work,
    /(\\\{(?:[^{}\\\n$]|\\[A-Za-z]+(?:\s*\{[^{}\n$]*\})*|\{[^{}\n$]*\})+\\\})/g,
  );
  // 2. Commandes LaTeX à arguments oubliées hors $...$
  work = wrapOutsideMath(work, /(\\overrightarrow\s*\{[^{}]+\})/g);
  work = wrapOutsideMath(work, /(\\vec\s*\{[^{}]+\})/g);
  work = wrapOutsideMath(work, /(\\(?:d|t)?frac\s*\{[^{}]+\}\s*\{[^{}]+\})/g);
  work = wrapOutsideMath(work, /(\\binom\s*\{[^{}]+\}\s*\{[^{}]+\})/g);
  work = wrapOutsideMath(work, /(\\sqrt\s*(?:\[[^\]]+\])?\s*\{[^{}]+\})/g);
  work = wrapOutsideMath(
    work,
    /(\\(?:mathcal|mathbb|mathrm|mathbf|overline|underline|widehat|bar|hat|tilde|ce)\s*\{[^{}]+\}(?:_\{?[A-Za-z0-9]+\}?)?)/g,
  );
  // 3. Symboles LaTeX atomiques orphelins
  work = wrapOutsideMath(
    work,
    /(\\(?:cup|cap|infty|emptyset|varnothing|le|leq|ge|geq|neq|ne|approx|equiv|sim|times|div|pm|mp|cdot|in|notin|subset|subseteq|forall|exists|iff|implies|rightarrow|leftarrow|leftrightarrow|Rightarrow|Leftarrow|Leftrightarrow|to|mapsto|perp|parallel|angle|alpha|beta|gamma|delta|Delta|epsilon|theta|lambda|mu|pi|rho|sigma|Sigma|tau|phi|omega|Omega|sum|prod|int)\b)/g,
  );
  return work;
}

/**
 * Découpe un texte contenant des délimiteurs LaTeX :
 * - Bloc : $$...$$ ou \[...\]
 * - En ligne : $...$ ou \(...\)
 * Ignore les dollars échappés (\$) et les montants isolés (ex. "10 $ et 20 $").
 */
export function splitTextWithMath(rawInput: string): MathSegment[] {
  if (!rawInput) {
    return [];
  }
  const input = fixBrokenMath(rawInput);

  const out: MathSegment[] = [];
  const len = input.length;
  let cursor = 0;
  let textStart = 0;

  const flushText = (end: number) => {
    if (end > textStart) {
      out.push({ kind: "text", content: input.slice(textStart, end) });
    }
  };

  while (cursor < len) {
    // 1. Dollar échappé \$
    if (input[cursor] === "\\" && input[cursor + 1] === "$") {
      cursor += 2;
      continue;
    }

    // 2. Display math \[ ... \]
    if (input[cursor] === "\\" && input[cursor + 1] === "[") {
      const closeIdx = input.indexOf("\\]", cursor + 2);
      if (closeIdx !== -1) {
        const latex = input.slice(cursor + 2, closeIdx).trim();
        if (latex) {
          flushText(cursor);
          out.push({ kind: "display_math", latex });
          cursor = closeIdx + 2;
          textStart = cursor;
          continue;
        }
      }
    }

    // 3. Inline math \( ... \)
    if (input[cursor] === "\\" && input[cursor + 1] === "(") {
      const closeIdx = input.indexOf("\\)", cursor + 2);
      if (closeIdx !== -1) {
        const latex = input.slice(cursor + 2, closeIdx).trim();
        if (latex) {
          flushText(cursor);
          out.push({ kind: "inline_math", latex });
          cursor = closeIdx + 2;
          textStart = cursor;
          continue;
        }
      }
    }

    // 4. Display math $$ ... $$
    if (input[cursor] === "$" && input[cursor + 1] === "$") {
      const closeIdx = input.indexOf("$$", cursor + 2);
      if (closeIdx !== -1) {
        const latex = input.slice(cursor + 2, closeIdx).trim();
        if (latex) {
          flushText(cursor);
          out.push({ kind: "display_math", latex });
          cursor = closeIdx + 2;
          textStart = cursor;
          continue;
        }
      }
      cursor += 2;
      continue;
    }

    // 5. Inline math $ ... $ (ne traverse pas un double saut de ligne, pas d'espace juste après $)
    if (input[cursor] === "$") {
      const nextChar = input[cursor + 1];
      if (nextChar && nextChar !== "$" && nextChar !== " " && nextChar !== "\t" && nextChar !== "\n") {
        let search = cursor + 1;
        let closeIdx = -1;
        while (search < len) {
          if (input[search] === "\\" && search + 1 < len) {
            search += 2;
            continue;
          }
          if (input[search] === "\n" && input[search + 1] === "\n") {
            break;
          }
          if (input[search] === "$") {
            const prevChar = input[search - 1];
            if (prevChar !== " " && prevChar !== "\t") {
              closeIdx = search;
              break;
            }
          }
          search += 1;
        }

        if (closeIdx !== -1) {
          const latex = input.slice(cursor + 1, closeIdx).trim();
          if (latex) {
            flushText(cursor);
            out.push({ kind: "inline_math", latex });
            cursor = closeIdx + 1;
            textStart = cursor;
            continue;
          }
        }
      }
    }

    cursor += 1;
  }

  flushText(len);
  return out;
}

/* ============================================================================
 * Compatibilité descendante avec l'ancien helper MathML léger et ses tests
 * ============================================================================ */

const GREEK_MAP: Readonly<Record<string, string>> = {
  alpha: "α",
  beta: "β",
  gamma: "γ",
  Gamma: "Γ",
  delta: "δ",
  Delta: "Δ",
  epsilon: "ε",
  theta: "θ",
  Theta: "Θ",
  lambda: "λ",
  Lambda: "Λ",
  mu: "μ",
  pi: "π",
  Pi: "Π",
  sigma: "σ",
  Sigma: "Σ",
  tau: "τ",
  phi: "φ",
  Phi: "Φ",
  omega: "ω",
  Omega: "Ω",
  infty: "∞",
  sum: "∑",
  prod: "∏",
  int: "∫",
  partial: "∂",
  nabla: "∇",
  cdot: "·",
  times: "×",
  leq: "≤",
  geq: "≥",
  neq: "≠",
  approx: "≈",
  rightarrow: "→",
  Rightarrow: "⇒",
  in: "∈",
  forall: "∀",
  exists: "∃",
};

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function latexToSafeMathMl(expr: string, displayBlock: boolean): string {
  let work = escapeXml(expr.trim());

  for (let pass = 0; pass < 2; pass += 1) {
    work = work.replace(/([A-Za-z0-9)])\^\{([^{}]+)\}/g, "<msup><mi>$1</mi><mn>$2</mn></msup>");
    work = work.replace(/([A-Za-z0-9)])_\{([^{}]+)\}/g, "<msub><mi>$1</mi><mi>$2</mi></msub>");
  }
  work = work.replace(/([A-Za-z0-9)])\^([A-Za-z0-9])/g, "<msup><mi>$1</mi><mn>$2</mn></msup>");
  work = work.replace(/([A-Za-z0-9)])_([A-Za-z0-9])/g, "<msub><mi>$1</mi><mi>$2</mi></msub>");

  work = work.replace(/\\(?!frac\b|sqrt\b)([A-Za-z]+)/g, (_m, cmd: string) => {
    const sym = GREEK_MAP[cmd];
    return sym ? `<mo>${sym}</mo>` : `<mi>${cmd}</mi>`;
  });

  for (let pass = 0; pass < 3; pass += 1) {
    work = work.replace(/\\sqrt\{([^{}]+)\}/g, "<msqrt><mrow>$1</mrow></msqrt>");
    work = work.replace(
      /\\frac\{([^{}]+)\}\{([^{}]+)\}/g,
      "<mfrac><mrow>$1</mrow><mrow>$2</mrow></mfrac>",
    );
  }

  const displayAttr = displayBlock ? ' display="block"' : "";
  return `<math xmlns="http://www.w3.org/1998/Math/MathML"${displayAttr}><mrow>${work}</mrow></math>`;
}

export interface RenderedMarkdownSegment {
  id: string;
  kind: "heading" | "callout" | "math_block" | "paragraph";
  text: string;
  mathLatex?: string;
}

export function parseHybridNotePreview(markdown: string): RenderedMarkdownSegment[] {
  const blocks = markdown.split(/\n{2,}/);
  const out: RenderedMarkdownSegment[] = [];

  blocks.forEach((raw, idx) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      return;
    }
    if (trimmed.startsWith("$$") && trimmed.endsWith("$$") && trimmed.length > 4) {
      out.push({
        id: `b-${idx}`,
        kind: "math_block",
        text: trimmed.slice(2, -2).trim(),
        mathLatex: trimmed.slice(2, -2).trim(),
      });
    } else if (trimmed.startsWith("#")) {
      out.push({ id: `b-${idx}`, kind: "heading", text: trimmed.replace(/^#+\s*/, "") });
    } else if (trimmed.startsWith(">")) {
      out.push({ id: `b-${idx}`, kind: "callout", text: trimmed.replace(/^>\s*/, "") });
    } else {
      out.push({ id: `b-${idx}`, kind: "paragraph", text: trimmed });
    }
  });
  return out;
}
