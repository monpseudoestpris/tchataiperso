"use client";

/**
 * Composant React canonique d'affichage de texte enrichi (LaTeX + Markdown léger + nettoyage
 * des entités HTML / monnaies / caractères invisibles) pour l'ensemble du Deuxième Cerveau.
 */

import { Fragment, type ReactNode } from "react";
import {
  classifyMathOrCurrency,
  cleanBrainDisplayText,
  fallbackReadableTex,
  safeRenderKatexToHtml,
} from "./brain-text-sanitizer";

// Tokeniseur inline : code, math $...$, surlignage ==...==, gras **...**, italique *...*
const INLINE_TOKEN_RE =
  /`([^`\n]+)`|(?<!\\)\$(?!\$|\s)((?:\\.|[^$\\\n])+?)(?<!\\|\s)\$(?!\$)|==([^=\n]{1,180})==|\*\*([^*\n]+?)\*\*|(?<!\*)\*(?!\*|\s)([^*\n]+?)(?<!\s|\*)\*(?!\*)/g;

function renderInlineLine(line: string, keyPrefix: string): ReactNode {
  if (!line) return null;
  const parts: ReactNode[] = [];
  let lastIndex = 0;
  let seq = 0;
  const re = new RegExp(INLINE_TOKEN_RE.source, "g");
  let match: RegExpExecArray | null;

  while ((match = re.exec(line)) !== null) {
    if (match.index > lastIndex) {
      parts.push(<Fragment key={`${keyPrefix}-t-${seq++}`}>{line.slice(lastIndex, match.index)}</Fragment>);
    }

    const [full, codeText, mathExpr, highlightText, boldText, italicText] = match;

    if (codeText !== undefined) {
      parts.push(<code key={`${keyPrefix}-c-${seq++}`}>{codeText}</code>);
    } else if (mathExpr !== undefined) {
      const classified = classifyMathOrCurrency(mathExpr);
      if (!classified) {
        parts.push(<Fragment key={`${keyPrefix}-r-${seq++}`}>{full}</Fragment>);
      } else if (classified.kind === "currency") {
        parts.push(<Fragment key={`${keyPrefix}-u-${seq++}`}>{classified.text}</Fragment>);
      } else {
        const html = safeRenderKatexToHtml(classified.tex, false);
        if (html) {
          parts.push(<span key={`${keyPrefix}-m-${seq++}`} dangerouslySetInnerHTML={{ __html: html }} />);
        } else {
          parts.push(<Fragment key={`${keyPrefix}-f-${seq++}`}>{fallbackReadableTex(classified.tex)}</Fragment>);
        }
      }
    } else if (highlightText !== undefined) {
      parts.push(<mark key={`${keyPrefix}-h-${seq++}`}>{renderInlineLine(highlightText, `${keyPrefix}-h-${seq}`)}</mark>);
    } else if (boldText !== undefined) {
      parts.push(<strong key={`${keyPrefix}-b-${seq++}`}>{renderInlineLine(boldText, `${keyPrefix}-b-${seq}`)}</strong>);
    } else if (italicText !== undefined) {
      parts.push(<em key={`${keyPrefix}-i-${seq++}`}>{renderInlineLine(italicText, `${keyPrefix}-i-${seq}`)}</em>);
    } else {
      parts.push(<Fragment key={`${keyPrefix}-o-${seq++}`}>{full}</Fragment>);
    }

    lastIndex = match.index + full.length;
  }

  if (parts.length === 0) return line;
  if (lastIndex < line.length) {
    parts.push(<Fragment key={`${keyPrefix}-tail`}>{line.slice(lastIndex)}</Fragment>);
  }
  return parts;
}

export interface BrainRichTextProps {
  text: string;
  className?: string;
  /** Conserver les retours à la ligne `\n` sous forme de `<br />`. */
  preserveNewlines?: boolean;
}

export function BrainRichText({ text, className, preserveNewlines = false }: BrainRichTextProps) {
  if (!text) return null;
  const cleaned = cleanBrainDisplayText(text);

  if (!preserveNewlines || !cleaned.includes("\n")) {
    const content = renderInlineLine(cleaned, "brt");
    return className ? <span className={className}>{content}</span> : <>{content}</>;
  }

  const lines = cleaned.split("\n");
  const content = lines.map((line, idx) => (
    <Fragment key={`ln-${idx}`}>
      {idx > 0 ? <br /> : null}
      {renderInlineLine(line, `ln-${idx}`)}
    </Fragment>
  ));
  return className ? <span className={className}>{content}</span> : <>{content}</>;
}
