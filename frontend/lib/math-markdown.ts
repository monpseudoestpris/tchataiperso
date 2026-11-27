const CODE_SEGMENT_RE =
  /((?:^|\n)(?:`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n(?:`{3,}|~{3,})(?=\n|$)|$)|`+[^`]*?`+)/g;

const KATEX_DOLLAR_CMD = "{\\char36}";

function replaceEscapedDollarsInMath(math: string): string {
  let out = "";
  let i = 0;
  while (i < math.length) {
    if (math[i] === "\\") {
      if (math[i + 1] === "\\") {
        out += "\\\\";
        i += 2;
        continue;
      }
      if (math[i + 1] === "$") {
        out += KATEX_DOLLAR_CMD;
        i += 2;
        continue;
      }
    }
    out += math[i];
    i += 1;
  }
  return out;
}

function formatDisplayMathBlock(indent: string, math: string): string {
  const safeMath = replaceEscapedDollarsInMath(math);
  const body = safeMath
    .trim()
    .split("\n")
    .map((line) => (line.trim() ? `${indent}${line.trim()}` : ""))
    .join("\n");
  return `${indent}$$\n${body}\n${indent}$$`;
}

/**
 * Replaces escaped dollar signs (`\$`) inside `$...$` and `$$...$$` math spans
 * with `{\char36}` so `remark-math` / `micromark-extension-math` does not
 * misinterpret `\$` as a closing delimiter or `\$$` as a double-dollar opener.
 */
function sanitizeEscapedDollarsInDollarMath(segment: string): string {
  if (!segment.includes("\\$")) return segment;

  let out = "";
  let i = 0;
  const len = segment.length;

  while (i < len) {
    // Outside math: preserve escaped characters as-is (`\\` and `\$`).
    if (segment[i] === "\\" && i + 1 < len) {
      out += segment[i] + segment[i + 1];
      i += 2;
      continue;
    }

    // Display math: `$$ ... $$`
    if (segment[i] === "$" && segment[i + 1] === "$") {
      let j = i + 2;
      let inner = "";
      let closed = false;
      while (j < len) {
        if (segment[j] === "\\" && j + 1 < len) {
          if (segment[j + 1] === "\\") {
            inner += "\\\\";
            j += 2;
            continue;
          }
          if (segment[j + 1] === "$") {
            inner += KATEX_DOLLAR_CMD;
            j += 2;
            continue;
          }
        }
        if (segment[j] === "$" && segment[j + 1] === "$") {
          out += `$$${inner}$$`;
          i = j + 2;
          closed = true;
          break;
        }
        inner += segment[j];
        j += 1;
      }
      if (!closed) {
        out += "$$";
        i += 2;
      }
      continue;
    }

    // Inline math: `$ ... $` (must not start with whitespace)
    if (segment[i] === "$" && i + 1 < len && !/\s/.test(segment[i + 1])) {
      let j = i + 1;
      let inner = "";
      let closed = false;
      let aborted = false;

      while (j < len) {
        // Paragraph break aborts an unclosed inline math span.
        if (segment[j] === "\n" && segment[j + 1] === "\n") {
          aborted = true;
          break;
        }
        if (segment[j] === "\\" && j + 1 < len) {
          if (segment[j + 1] === "\\") {
            inner += "\\\\";
            j += 2;
            continue;
          }
          if (segment[j + 1] === "$") {
            inner += KATEX_DOLLAR_CMD;
            j += 2;
            continue;
          }
        }
        if (segment[j] === "$") {
          // A `$` preceded by whitespace (e.g. `Il a $50 et $x = 2\$$`) cannot close
          // an inline math span; abort the earlier `$` as literal currency.
          if (inner.length === 0 || /\s$/.test(inner)) {
            aborted = true;
            break;
          }
          // A double `$$` that was NOT preceded by `\$` does not close a single `$`.
          if (segment[j + 1] === "$") {
            aborted = true;
            break;
          }
          out += `$${inner}$`;
          i = j + 1;
          closed = true;
          break;
        }
        inner += segment[j];
        j += 1;
      }

      if (!closed || aborted) {
        out += "$";
        i += 1;
      }
      continue;
    }

    out += segment[i];
    i += 1;
  }

  return out;
}

function normalizeMathSegment(segment: string): string {
  const normalizedDelimiters = segment
    .replace(
      /(^|\n)([ \t]*)\\\[([\s\S]*?)\\\](?=[ \t]*(?:\n|$))/g,
      (_, prefix: string, indent: string, math: string) =>
        `${prefix}${formatDisplayMathBlock(indent, math)}`
    )
    .replace(
      /\\\[([\s\S]*?)\\\]/g,
      (_, math: string) => `\n$$\n${replaceEscapedDollarsInMath(math).trim()}\n$$\n`
    )
    .replace(
      /(^|\n)([ \t]*)\[[ \t]*\n([\s\S]*?\\[a-zA-Z]+[\s\S]*?)\n[ \t]*\](?=[ \t]*(?:\n|$))/g,
      (_, prefix: string, indent: string, math: string) =>
        `${prefix}${formatDisplayMathBlock(indent, math)}`
    )
    .replace(
      /\\\(([\s\S]*?)\\\)/g,
      (_, math: string) =>
        `$${replaceEscapedDollarsInMath(math).trim().replace(/\s*\n\s*/g, " ")}$`
    );

  return sanitizeEscapedDollarsInDollarMath(normalizedDelimiters).replace(
    /(^|\n)([ \t]*)\$\$([^\n$]+?)\$\$(?=[ \t]*(?:\n|$))/g,
    (_, prefix: string, indent: string, math: string) =>
      `${prefix}${formatDisplayMathBlock(indent, math)}`
  );
}

export function normalizeMathMarkdown(content: string): string {
  if (!content) return "";
  return content
    .split(CODE_SEGMENT_RE)
    .map((part, index) => (index % 2 === 1 ? part : normalizeMathSegment(part)))
    .join("");
}
