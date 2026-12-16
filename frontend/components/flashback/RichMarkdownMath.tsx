"use client";

import React, { Fragment, useMemo, useState } from "react";
import { ChatDiagramBlock, diagramKindFromLang } from "@/components/diagrams/ChatDiagramBlock";
import type { VerifiedAnchorBadge } from "@/lib/flashback/chatStreamsStore";
import {
  cleanAnchorExcerpt,
  extractAnchorCode,
  formatAnchorLongLabel,
  formatAnchorShortLabel,
  parsePageDividerMeta,
} from "@/lib/flashback/citationFormat";
import { renderLatexToHtml, splitTextWithMath } from "@/lib/flashback/latexMathPreview";
import styles from "./RichMarkdownMath.module.css";

const INLINE_TOKEN_RE =
  /(`[^`]+`|\*\*[^*]+\*\*|(?<!\*)\*(?!\*)[^*]+(?<!\*)\*(?!\*)|\[[A-Z0-9]{2,14}-[A-Z0-9_]{2,14}\])/g;

const HEADING_RE = /^(#{1,6})\s+(.+)$/;
const ORDERED_LIST_RE = /^\d+[.)]\s+(.+)$/;
const HR_RE = /^(?:---+|\*\*\*+|___+)\s*$/;
const SAFE_API_IMG_RE = /^!\[([^\]]*)\]\((\/api\/[^\s)]+)\)\s*$/;
const ORPHAN_LOCAL_IMG_RE = /^!\[[^\]]*\]\((?!https?:\/\/|\/api\/)[^)\s]+\)\s*$/;
const PAGE_HEADING_RE = /^Page\s+\d+\s*(?:\[[A-Z0-9-]+\])?$/i;
const PAGE_COUNTER_NOISE_RE = /^\d{1,3}\s*\/\s*\d{1,3}$/;
const SEMANTIC_HEADING_RE =
  /^(D[EÉ]FINITION|TH[EÉ]OR[EÈ]ME|PROPRI[EÉ]T[EÉ]|EXEMPLE|REMARQUE|M[EÉ]THODE|COROLLAIRE|LEMME|ATTENTION)\b[\s:—-]*(.*)$/i;

type CalloutKind = "definition" | "theorem" | "warning" | "example" | "figure" | "note";

const CALLOUT_PREFIXES: ReadonlyArray<readonly [readonly string[], CalloutKind]> = [
  [["définition", "definition", "vocabulaire"], "definition"],
  [
    [
      "théorème",
      "theoreme",
      "propriété",
      "propriete",
      "formule",
      "règle",
      "regle",
      "grammaire",
      "corollaire",
      "lemme",
    ],
    "theorem",
  ],
  [["attention", "piège", "piege", "faux-ami", "important", "remarque"], "warning"],
  [["exemple", "application", "astuce", "méthode", "methode", "exercice"], "example"],
  [["description du schéma", "description du schema", "schéma", "schema"], "figure"],
];

function detectCalloutKind(line: string): CalloutKind {
  const cleaned = line
    .replace(/^>\s*/, "")
    .replace(/\*\*/g, "")
    .replace(/^\[/, "")
    .trim()
    .toLowerCase();
  for (const [prefixes, kind] of CALLOUT_PREFIXES) {
    if (prefixes.some((p) => cleaned.startsWith(p))) {
      return kind;
    }
  }
  return "note";
}

function isInlineCalloutLine(line: string): boolean {
  const cleaned = line.replace(/\*\*/g, "").replace(/^\[/, "").trim().toLowerCase();
  return CALLOUT_PREFIXES.some(([prefixes]) =>
    prefixes.some((p) => cleaned.startsWith(`${p} :`) || cleaned.startsWith(`${p}:`)),
  );
}

function calloutClassName(kind: CalloutKind): string {
  switch (kind) {
    case "definition":
      return `${styles.callout} ${styles.calloutDefinition}`;
    case "theorem":
      return `${styles.callout} ${styles.calloutTheorem}`;
    case "warning":
      return `${styles.callout} ${styles.calloutWarning}`;
    case "example":
      return `${styles.callout} ${styles.calloutExample}`;
    case "figure":
      return `${styles.callout} ${styles.calloutFigure}`;
    default:
      return styles.callout ?? "";
  }
}

export interface AnchorRenderOptions {
  anchorLookup?: ReadonlyMap<string, VerifiedAnchorBadge>;
  activeAnchorCode?: string | null;
  onSelectAnchor?: (anchorCode: string) => void;
}

function buildAnchorTooltip(code: string, anchor?: VerifiedAnchorBadge): string {
  const longLabel = formatAnchorLongLabel(code, anchor);
  const prefix = anchor?.course_title ? `${anchor.course_title} · ${longLabel}` : `${longLabel} du cours`;
  if (!anchor?.excerpt) {
    return prefix;
  }
  const snippet = cleanAnchorExcerpt(anchor.excerpt).slice(0, 140);
  return snippet ? `${prefix} — « ${snippet} »` : prefix;
}

function renderPlainInlineTokens(
  text: string,
  keyPrefix: string,
  anchorOpts?: AnchorRenderOptions,
): React.ReactNode[] {
  const parts = text.split(INLINE_TOKEN_RE);
  return parts.map((part, idx) => {
    const key = `${keyPrefix}-t-${idx}`;
    if (!part) {
      return null;
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length >= 2) {
      return (
        <code key={key} className={styles.inlineCode}>
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith("**") && part.endsWith("**") && part.length >= 4) {
      return <strong key={key}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("*") && part.endsWith("*") && part.length >= 2) {
      return <em key={key}>{part.slice(1, -1)}</em>;
    }
    const anchorCode = extractAnchorCode(part);
    if (anchorCode) {
      const anchor = anchorOpts?.anchorLookup?.get(anchorCode);
      const label = formatAnchorShortLabel(anchorCode, anchor);
      const tooltip = buildAnchorTooltip(anchorCode, anchor);
      const isActive = anchorOpts?.activeAnchorCode === anchorCode;
      if (anchor && anchorOpts?.onSelectAnchor) {
        return (
          <button
            key={key}
            type="button"
            className={`${styles.anchorBadge} ${styles.anchorBadgeInteractive} ${
              isActive ? styles.anchorBadgeActive : ""
            }`}
            title={tooltip}
            aria-pressed={isActive}
            onClick={() => anchorOpts.onSelectAnchor?.(anchorCode)}
          >
            {label}
          </button>
        );
      }
      return (
        <span key={key} className={styles.anchorBadge} title={tooltip}>
          {label}
        </span>
      );
    }
    return <Fragment key={key}>{part}</Fragment>;
  });
}

/**
 * Composant léger canonique pour afficher du texte contenant du LaTeX ($...$, $$...$$, \(...\), \[...\])
 * et du formatage inline (**gras**, *italique*, `code`, badges [ANCRE]).
 * À utiliser partout : flashcards, QCM, chats, slides, corrections, fiches mémo.
 */
export function MathText({
  text,
  className,
  anchorLookup,
  activeAnchorCode,
  onSelectAnchor,
}: {
  text: string;
  className?: string;
  anchorLookup?: ReadonlyMap<string, VerifiedAnchorBadge>;
  activeAnchorCode?: string | null;
  onSelectAnchor?: (anchorCode: string) => void;
}) {
  const segments = useMemo(() => splitTextWithMath(text), [text]);
  const anchorOpts: AnchorRenderOptions | undefined =
    anchorLookup || onSelectAnchor || activeAnchorCode
      ? { anchorLookup, activeAnchorCode, onSelectAnchor }
      : undefined;

  return (
    <span className={className}>
      {segments.map((seg, idx) => {
        if (seg.kind === "display_math") {
          const html = renderLatexToHtml(seg.latex, true);
          return (
            <span
              key={`dm-${idx}`}
              className={styles.mathBlock}
              style={{ display: "block" }}
              // KaTeX avec trust:false ne génère aucun script ni lien exécutable
              dangerouslySetInnerHTML={{ __html: html }}
            />
          );
        }
        if (seg.kind === "inline_math") {
          const html = renderLatexToHtml(seg.latex, false);
          return (
            <span
              key={`im-${idx}`}
              className={styles.inlineMath}
              dangerouslySetInnerHTML={{ __html: html }}
            />
          );
        }
        const lines = seg.content.split("\n");
        return (
          <Fragment key={`tx-${idx}`}>
            {lines.map((line, lIdx) => (
              <Fragment key={`ln-${idx}-${lIdx}`}>
                {lIdx > 0 && <br />}
                {renderPlainInlineTokens(line, `p-${idx}-${lIdx}`, anchorOpts)}
              </Fragment>
            ))}
          </Fragment>
        );
      })}
    </span>
  );
}

type EditorialBlock =
  | { id: string; kind: "page_divider"; text: string }
  | { id: string; kind: "heading"; level: 2 | 3 | 4 | 5 | 6; text: string }
  | { id: string; kind: "paragraph"; text: string }
  | { id: string; kind: "callout"; calloutKind: CalloutKind; lines: string[] }
  | { id: string; kind: "math_block"; latex: string }
  | { id: string; kind: "code_block"; code: string; lang?: string; streaming?: boolean }
  | { id: string; kind: "ul"; items: string[] }
  | { id: string; kind: "ol"; items: string[] }
  | { id: string; kind: "table"; header: string[]; rows: string[][] }
  | { id: string; kind: "figure"; src: string; alt: string }
  | { id: string; kind: "hr" };

function parseEditorialMarkdown(markdown: string, title?: string): EditorialBlock[] {
  const lines = markdown.split(/\r?\n/);
  const blocks: EditorialBlock[] = [];
  let seq = 0;
  const nextId = () => `eb-${(seq += 1)}`;

  let inCode = false;
  let codeLang = "";
  let codeLines: string[] = [];
  let inMath = false;
  let mathLines: string[] = [];
  let ulItems: string[] = [];
  let olItems: string[] = [];
  let quoteLines: string[] = [];
  let tableRows: string[][] = [];

  const flushLists = () => {
    if (ulItems.length > 0) {
      blocks.push({ id: nextId(), kind: "ul", items: ulItems });
      ulItems = [];
    }
    if (olItems.length > 0) {
      blocks.push({ id: nextId(), kind: "ol", items: olItems });
      olItems = [];
    }
  };

  const flushQuote = () => {
    const firstQuote = quoteLines[0];
    if (firstQuote !== undefined) {
      blocks.push({
        id: nextId(),
        kind: "callout",
        calloutKind: detectCalloutKind(firstQuote),
        lines: quoteLines,
      });
      quoteLines = [];
    }
  };

  const flushTable = () => {
    const header = tableRows[0];
    if (!header) {
      return;
    }
    const body = tableRows
      .slice(1)
      .filter((row) => !row.every((cell) => /^[-:\s]+$/.test(cell.trim())));
    blocks.push({ id: nextId(), kind: "table", header, rows: body });
    tableRows = [];
  };

  const flushAll = () => {
    flushLists();
    flushQuote();
    flushTable();
  };

  for (const raw of lines) {
    const trimmed = raw.trim();

    if (trimmed.startsWith("```")) {
      flushAll();
      if (inCode) {
        blocks.push({ id: nextId(), kind: "code_block", code: codeLines.join("\n"), lang: codeLang, streaming: false });
        codeLines = [];
        codeLang = "";
        inCode = false;
      } else {
        codeLang = trimmed.slice(3).trim().split(/\s+/)[0]?.toLowerCase() ?? "";
        inCode = true;
      }
      continue;
    }

    if (inCode) {
      codeLines.push(raw);
      continue;
    }

    if (trimmed === "$$" || trimmed === "\\[") {
      flushAll();
      if (inMath) {
        const latex = mathLines.join("\n").trim();
        if (latex) {
          blocks.push({ id: nextId(), kind: "math_block", latex });
        }
        mathLines = [];
        inMath = false;
      } else {
        inMath = true;
      }
      continue;
    }

    if (inMath) {
      if (trimmed === "\\]") {
        const latex = mathLines.join("\n").trim();
        if (latex) {
          blocks.push({ id: nextId(), kind: "math_block", latex });
        }
        mathLines = [];
        inMath = false;
      } else {
        mathLines.push(raw);
      }
      continue;
    }

    if (!trimmed) {
      flushAll();
      continue;
    }

    if (trimmed.startsWith("$$") && trimmed.endsWith("$$") && trimmed.length > 4) {
      flushAll();
      blocks.push({ id: nextId(), kind: "math_block", latex: trimmed.slice(2, -2).trim() });
      continue;
    }

    if (trimmed.startsWith("\\[") && trimmed.endsWith("\\]") && trimmed.length > 4) {
      flushAll();
      blocks.push({ id: nextId(), kind: "math_block", latex: trimmed.slice(2, -2).trim() });
      continue;
    }

    if (HR_RE.test(trimmed)) {
      flushAll();
      blocks.push({ id: nextId(), kind: "hr" });
      continue;
    }

    const safeImg = SAFE_API_IMG_RE.exec(trimmed);
    if (safeImg && safeImg[2]) {
      flushAll();
      const rawSrc = safeImg[2];
      const normalizedSrc = rawSrc.startsWith("/api/ingestion/")
        ? `/api/flashback/ingestion/${rawSrc.slice("/api/ingestion/".length)}`
        : rawSrc.startsWith("/api/vault/")
          ? `/api/flashback/vault/${rawSrc.slice("/api/vault/".length)}`
          : rawSrc;
      blocks.push({
        id: nextId(),
        kind: "figure",
        alt: safeImg[1] || "Schéma du cours",
        src: normalizedSrc,
      });
      continue;
    }

    if (ORPHAN_LOCAL_IMG_RE.test(trimmed) || PAGE_COUNTER_NOISE_RE.test(trimmed)) {
      // Masque les références locales brutes non résolues (img-0.jpeg) et numéros de page isolés (1/13)
      continue;
    }

    if (trimmed.startsWith("|") && trimmed.endsWith("|") && trimmed.split("|").length >= 3) {
      flushLists();
      flushQuote();
      const cells = trimmed
        .slice(1, -1)
        .split("|")
        .map((c) => c.trim());
      tableRows.push(cells);
      continue;
    }
    flushTable();

    if (trimmed.startsWith(">")) {
      flushLists();
      quoteLines.push(trimmed.replace(/^>\s*/, ""));
      continue;
    }
    flushQuote();

    if (trimmed.startsWith("- ") || trimmed.startsWith("* ")) {
      if (olItems.length > 0) {
        flushLists();
      }
      ulItems.push(trimmed.slice(2).trim());
      continue;
    }

    const ordMatch = ORDERED_LIST_RE.exec(trimmed);
    if (ordMatch && ordMatch[1] !== undefined) {
      if (ulItems.length > 0) {
        flushLists();
      }
      olItems.push(ordMatch[1].trim());
      continue;
    }
    flushLists();

    const headingMatch = HEADING_RE.exec(trimmed);
    if (headingMatch && headingMatch[1] && headingMatch[2]) {
      const level = headingMatch[1].length;
      const text = headingMatch[2].trim();
      if (level === 1 && title && text.toLowerCase() === title.trim().toLowerCase()) {
        continue;
      }
      if (PAGE_HEADING_RE.test(text)) {
        blocks.push({ id: nextId(), kind: "page_divider", text });
        continue;
      }
      const clamped = Math.min(6, Math.max(2, level)) as 2 | 3 | 4 | 5 | 6;
      blocks.push({ id: nextId(), kind: "heading", level: clamped, text });
      continue;
    }

    if (isInlineCalloutLine(trimmed)) {
      blocks.push({
        id: nextId(),
        kind: "callout",
        calloutKind: detectCalloutKind(trimmed),
        lines: [trimmed],
      });
      continue;
    }

    blocks.push({ id: nextId(), kind: "paragraph", text: trimmed });
  }

  if (inCode && (codeLines.length > 0 || diagramKindFromLang(codeLang))) {
    blocks.push({ id: nextId(), kind: "code_block", code: codeLines.join("\n"), lang: codeLang, streaming: true });
  }
  if (inMath && mathLines.length > 0) {
    blocks.push({ id: nextId(), kind: "math_block", latex: mathLines.join("\n").trim() });
  }
  flushAll();
  return blocks;
}

/**
 * Moteur de rendu éditorial complet en pur React (zéro iframe sandbox cassant les cookies/images).
 * Rend Markdown (H1–H6, tableaux, listes, callouts, code), LaTeX KaTeX et figures authentifiées zoomables.
 */
export function RichMarkdownMath({
  markdown,
  title,
  compact = false,
  anchorLookup,
  activeAnchorCode,
  onSelectAnchor,
}: {
  markdown: string;
  title?: string;
  compact?: boolean;
  anchorLookup?: ReadonlyMap<string, VerifiedAnchorBadge>;
  activeAnchorCode?: string | null;
  onSelectAnchor?: (anchorCode: string) => void;
}) {
  const [zoomedFigure, setZoomedFigure] = useState<{ src: string; alt: string } | null>(null);
  const blocks = useMemo(() => parseEditorialMarkdown(markdown, title), [markdown, title]);

  if (!markdown.trim()) {
    return (
      <div className={`${styles.article} ${compact ? styles.articleCompact : ""}`}>
        <p className={styles.paragraph}>
          La mise en page éditoriale enrichie apparaîtra ici dès l&apos;import ou la saisie.
        </p>
      </div>
    );
  }

  return (
    <article className={`${styles.article} ${compact ? styles.articleCompact : ""}`}>
      {title && !compact && <h1 className={styles.docTitle}>{title}</h1>}

      {blocks.map((blk) => {
        switch (blk.kind) {
          case "page_divider": {
            const meta = parsePageDividerMeta(blk.text);
            return (
              <div
                key={blk.id}
                className={styles.pageDivider}
                data-page-number={meta.pageNumber ?? undefined}
                data-anchor-code={meta.anchorCode ?? undefined}
              >
                <span>{meta.label}</span>
              </div>
            );
          }
          case "heading": {
            const sem = SEMANTIC_HEADING_RE.exec(blk.text);
            if (sem && sem[1]) {
              const badge = sem[1].toUpperCase();
              const rest = (sem[2] ?? "").trim();
              return (
                <div key={blk.id} className={styles.semanticHeading}>
                  <span className={styles.semanticBadge}>{badge}</span>
                  {rest && (
                    <MathText
                      text={rest}
                      anchorLookup={anchorLookup}
                      activeAnchorCode={activeAnchorCode}
                      onSelectAnchor={onSelectAnchor}
                    />
                  )}
                </div>
              );
            }
            const cls =
              blk.level === 2
                ? styles.h2
                : blk.level === 3
                  ? styles.h3
                  : blk.level === 4
                    ? styles.h4
                    : blk.level === 5
                      ? styles.h5
                      : styles.h6;
            const Tag = `h${blk.level}` as "h2" | "h3" | "h4" | "h5" | "h6";
            return (
              <Tag key={blk.id} className={cls}>
                <MathText
                  text={blk.text}
                  anchorLookup={anchorLookup}
                  activeAnchorCode={activeAnchorCode}
                  onSelectAnchor={onSelectAnchor}
                />
              </Tag>
            );
          }
          case "paragraph":
            return (
              <p key={blk.id} className={styles.paragraph}>
                <MathText
                  text={blk.text}
                  anchorLookup={anchorLookup}
                  activeAnchorCode={activeAnchorCode}
                  onSelectAnchor={onSelectAnchor}
                />
              </p>
            );
          case "callout":
            return (
              <aside key={blk.id} className={calloutClassName(blk.calloutKind)}>
                {blk.lines.map((line, lIdx) => (
                  <p key={`${blk.id}-l-${lIdx}`} className={styles.calloutLine}>
                    <MathText
                      text={line}
                      anchorLookup={anchorLookup}
                      activeAnchorCode={activeAnchorCode}
                      onSelectAnchor={onSelectAnchor}
                    />
                  </p>
                ))}
              </aside>
            );
          case "math_block":
            return (
              <div
                key={blk.id}
                className={styles.mathBlock}
                dangerouslySetInnerHTML={{ __html: renderLatexToHtml(blk.latex, true) }}
              />
            );
          case "code_block": {
            const diagramKind = diagramKindFromLang(blk.lang);
            if (diagramKind) {
              return (
                <ChatDiagramBlock
                  key={blk.id}
                  kind={diagramKind}
                  source={blk.code}
                  streaming={Boolean(blk.streaming)}
                  compact={compact}
                />
              );
            }
            return (
              <pre key={blk.id} className={styles.codeBlock}>
                <code>{blk.code}</code>
              </pre>
            );
          }
          case "ul":
            return (
              <ul key={blk.id} className={styles.list}>
                {blk.items.map((item, idx) => (
                  <li key={`${blk.id}-u-${idx}`}>
                    <MathText
                      text={item}
                      anchorLookup={anchorLookup}
                      activeAnchorCode={activeAnchorCode}
                      onSelectAnchor={onSelectAnchor}
                    />
                  </li>
                ))}
              </ul>
            );
          case "ol":
            return (
              <ol key={blk.id} className={styles.list}>
                {blk.items.map((item, idx) => (
                  <li key={`${blk.id}-o-${idx}`}>
                    <MathText
                      text={item}
                      anchorLookup={anchorLookup}
                      activeAnchorCode={activeAnchorCode}
                      onSelectAnchor={onSelectAnchor}
                    />
                  </li>
                ))}
              </ol>
            );
          case "table":
            return (
              <div key={blk.id} className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      {blk.header.map((cell, cIdx) => (
                        <th key={`${blk.id}-th-${cIdx}`}>
                          <MathText
                            text={cell}
                            anchorLookup={anchorLookup}
                            activeAnchorCode={activeAnchorCode}
                            onSelectAnchor={onSelectAnchor}
                          />
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {blk.rows.map((row, rIdx) => (
                      <tr key={`${blk.id}-tr-${rIdx}`}>
                        {row.map((cell, cIdx) => (
                          <td key={`${blk.id}-td-${rIdx}-${cIdx}`}>
                            <MathText
                              text={cell}
                              anchorLookup={anchorLookup}
                              activeAnchorCode={activeAnchorCode}
                              onSelectAnchor={onSelectAnchor}
                            />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          case "figure":
            return (
              <figure key={blk.id} className={styles.figureCard}>
                <button
                  type="button"
                  className={styles.figureBtn}
                  onClick={() => setZoomedFigure({ src: blk.src, alt: blk.alt })}
                  title="Cliquer pour agrandir le schéma"
                >
                  <img
                    src={blk.src}
                    alt={blk.alt}
                    loading="lazy"
                    className={styles.figureImg}
                  />
                </button>
                <figcaption className={styles.figureCaption}>{blk.alt}</figcaption>
              </figure>
            );
          case "hr":
            return <hr key={blk.id} className={styles.hr} />;
        }
      })}

      {zoomedFigure && (
        <div
          className={styles.lightboxBackdrop}
          role="dialog"
          aria-modal="true"
          aria-label={zoomedFigure.alt}
          onClick={() => setZoomedFigure(null)}
        >
          <div className={styles.lightboxPanel} onClick={(e) => e.stopPropagation()}>
            <div className={styles.lightboxHeader}>
              <strong>{zoomedFigure.alt}</strong>
              <button
                type="button"
                className={styles.lightboxCloseBtn}
                onClick={() => setZoomedFigure(null)}
              >
                Fermer
              </button>
            </div>
            <img src={zoomedFigure.src} alt={zoomedFigure.alt} className={styles.lightboxImg} />
          </div>
        </div>
      )}
    </article>
  );
}

/**
 * Rend automatiquement un contenu contenant des blocs clôturés (```clair-plot, ```clair-circuit,
 * ```clair-variation, ```mermaid, etc.) via `RichMarkdownMath compact`, et garde le rendu léger
 * `MathText` pour les contenus purement texte/LaTeX.
 */
export function SmartMathContent({
  text,
  className,
  stopPropagationOnDiagram = false,
}: {
  text: string;
  className?: string;
  stopPropagationOnDiagram?: boolean;
}) {
  if (text && text.includes("```")) {
    return (
      <div
        className={className}
        style={{ width: "100%", textAlign: "left" }}
        onClick={stopPropagationOnDiagram ? (e) => e.stopPropagation() : undefined}
      >
        <RichMarkdownMath markdown={text} compact />
      </div>
    );
  }
  return <MathText text={text} className={className} />;
}
