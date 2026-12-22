"use client";

import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { EditorState, RangeSetBuilder, type Extension } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type ViewUpdate,
  drawSelection,
  highlightActiveLine,
  keymap,
  placeholder,
} from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { Check, GraduationCap, Highlighter, Languages, ListChecks, Scissors, Sparkles, Wand2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { runBrainInlineAi, type BrainNoteSummary } from "@/lib/brain-api";
import {
  classifyMathOrCurrency,
  cleanLatexCurrencyArtifacts,
  fallbackReadableTex,
  renderBrainInlineHtml,
  safeRenderKatexToHtml,
} from "@/lib/brain-text-sanitizer";
import { BrainInlineDialog, type BrainInlineDialogSpec } from "./brain-inline-dialog";
import styles from "./brain-studio.module.css";

export interface BrainEditorProps {
  value: string;
  onChange: (next: string) => void;
  onSave?: () => void;
  onNavigateLink?: (targetRaw: string) => void;
  onRequestUpload?: () => void;
  onRequestHandwriting?: () => void;
  onRequestAiPrompt?: () => void;
  onPasteImage?: (file: File) => void;
  onActiveParagraphChange?: (paragraph: string) => void;
  onSeekTimestamp?: (seconds: number) => void;
  allNotes: BrainNoteSummary[];
  ariaLabel?: string;
}

const WIKILINK_RE = /\[\[([^\[\]\n]+)\]\]/g;
const HIGHLIGHT_RE = /==([^=\n]{2,180})==/g;
const TIMESTAMP_RE = /\[(?:t:)?(\d{1,2}):(\d{2})(?::(\d{2}))?\]/g;
const DISPLAY_MATH_RE = /(?<!\\)\$\$(?!\$)([\s\S]+?)(?<!\\)\$\$(?!\$)/g;
const INLINE_MATH_RE = /(?<!\\)\$(?!\$|\s)((?:\\.|[^$\\\n])+?)(?<!\\|\s)\$(?!\$)/g;
const PAREN_MATH_RE = /\\\(([^()\n]*(?:\([^()\n]*\)[^()\n]*)*?)\\\)/g;
const CURRENCY_ARTIFACT_RE =
  /(?<!\\)\$\s*[0-9][0-9.,\s\\,'’]*?\s*(?:\\[,;!]?\s*)*(?:\\\$|\$)\s*\$(?!\$)|(?:\$\s*)?[0-9][0-9.,\s\\,'’]*?\s*(?:\\[,;!]\s*)+(?:\\\$|€|\\%)/g;
const HEADING_RE = /^(#{1,4})\s+(.+)$/;
const HR_RE = /^\s*(?:---|\*\*\*|___)\s*$/;
const BULLET_RE = /^(\s*)([*+-])(\s+)(?!\[[ xX]\])/;
const INLINE_IMAGE_RE = /^!\[([^\]]*)\]\((\/api\/brain\/assets\/[A-Za-z0-9._%-]+)\)\s*$/;
const BOLD_RE = /\*\*([^*\n]+?)\*\*/g;
const ITALIC_RE = /(?<!\*)\*(?!\*|\s)([^*\n]+?)(?<!\s|\*)\*(?!\*)/g;
const TABLE_ROW_RE = /^\s*\|.+\|\s*$/;
const TABLE_SEP_RE = /^\s*\|(?:\s*:?-{2,}:?\s*\|)+\s*$/;
const TASK_RE = /^(\s*[-*+]\s+)(\[[ xX]\])(\s+)(.*)$/;
const CALLOUT_RE = /^>\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/i;

class InlineTextWidget extends WidgetType {
  constructor(
    private readonly text: string,
    private readonly className: string,
  ) {
    super();
  }

  eq(other: InlineTextWidget): boolean {
    return other.text === this.text && other.className === this.className;
  }

  toDOM(): HTMLElement {
    const span = document.createElement("span");
    span.className = this.className;
    span.textContent = this.text;
    return span;
  }

  ignoreEvent(): boolean {
    return false;
  }
}

class MarkdownTableWidget extends WidgetType {
  private readonly sig: string;
  constructor(
    private readonly rows: string[],
    private readonly startPos: number,
  ) {
    super();
    this.sig = `${startPos}:${rows.join("\n")}`;
  }

  eq(other: MarkdownTableWidget): boolean {
    return other.sig === this.sig;
  }

  toDOM(): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = "cm-brain-table-wrap";
    wrap.setAttribute("data-table-pos", String(this.startPos));
    wrap.title = "Cliquer pour modifier le tableau Markdown";

    const splitCells = (line: string): string[] =>
      line
        .trim()
        .replace(/^\|/, "")
        .replace(/\|$/, "")
        .split("|")
        .map((c) => c.trim());

    const headerCells = splitCells(this.rows[0] ?? "");
    const sepCells = splitCells(this.rows[1] ?? "");
    const alignments = sepCells.map((s) => {
      if (s.startsWith(":") && s.endsWith(":")) return "center";
      if (s.endsWith(":")) return "right";
      return "left";
    });

    const table = document.createElement("table");
    table.className = "cm-brain-table";

    const thead = document.createElement("thead");
    const trHead = document.createElement("tr");
    headerCells.forEach((cell, idx) => {
      const th = document.createElement("th");
      th.style.textAlign = alignments[idx] ?? "left";
      th.innerHTML = renderBrainInlineHtml(cell);
      trHead.appendChild(th);
    });
    thead.appendChild(trHead);
    table.appendChild(thead);

    const tbody = document.createElement("tbody");
    for (const rowLine of this.rows.slice(2)) {
      const cells = splitCells(rowLine);
      const tr = document.createElement("tr");
      headerCells.forEach((_h, idx) => {
        const td = document.createElement("td");
        td.style.textAlign = alignments[idx] ?? "left";
        td.innerHTML = renderBrainInlineHtml(cells[idx] ?? "");
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    wrap.appendChild(table);
    return wrap;
  }

  ignoreEvent(): boolean {
    return false;
  }
}

class KatexMathWidget extends WidgetType {
  constructor(
    private readonly expr: string,
    private readonly displayMode: boolean,
  ) {
    super();
  }

  eq(other: KatexMathWidget): boolean {
    return other.expr === this.expr && other.displayMode === this.displayMode;
  }

  toDOM(): HTMLElement {
    const el = document.createElement(this.displayMode ? "div" : "span");
    el.className = this.displayMode ? "cm-brain-math-display" : "cm-brain-math-inline";
    const rendered = safeRenderKatexToHtml(this.expr, this.displayMode);
    if (rendered) {
      el.innerHTML = rendered;
    } else {
      el.textContent = fallbackReadableTex(this.expr);
    }
    return el;
  }

  ignoreEvent(): boolean {
    return false;
  }
}

class MarkdownImageWidget extends WidgetType {
  constructor(
    private readonly alt: string,
    private readonly src: string,
  ) {
    super();
  }

  eq(other: MarkdownImageWidget): boolean {
    return other.alt === this.alt && other.src === this.src;
  }

  toDOM(): HTMLElement {
    const figure = document.createElement("figure");
    figure.className = "cm-brain-inline-figure";
    figure.style.margin = "10px 0";
    figure.style.padding = "8px";
    figure.style.borderRadius = "10px";
    figure.style.border = "1px solid var(--border-subtle, rgba(148, 163, 184, 0.28))";
    figure.style.background = "var(--bg-subtle, rgba(148, 163, 184, 0.08))";
    figure.style.display = "inline-flex";
    figure.style.flexDirection = "column";
    figure.style.alignItems = "center";
    figure.style.maxWidth = "100%";

    const img = document.createElement("img");
    img.src = this.src;
    img.alt = this.alt || "Illustration";
    img.loading = "lazy";
    img.style.maxWidth = "100%";
    img.style.maxHeight = "440px";
    img.style.borderRadius = "6px";
    img.style.objectFit = "contain";
    img.style.display = "block";
    figure.appendChild(img);

    if (this.alt) {
      const cap = document.createElement("figcaption");
      cap.textContent = this.alt;
      cap.style.marginTop = "6px";
      cap.style.fontSize = "0.78rem";
      cap.style.opacity = "0.75";
      figure.appendChild(cap);
    }
    return figure;
  }

  ignoreEvent(): boolean {
    return false;
  }
}

interface SlashItem {
  id: string;
  label: string;
  hint: string;
  insert?: string;
  action?: "upload" | "handwriting" | "ai";
}

const SLASH_ITEMS: readonly SlashItem[] = [
  { id: "h2", label: "Titre", hint: "Grande section", insert: "## " },
  { id: "h3", label: "Sous-titre", hint: "Sous-section", insert: "### " },
  { id: "task", label: "Liste de tâches", hint: "Case à cocher cliquable", insert: "- [ ] " },
  {
    id: "table",
    label: "Tableau",
    hint: "Grille Markdown simple",
    insert: "| Colonne 1 | Colonne 2 |\n| --- | --- |\n|  |  |\n",
  },
  { id: "code", label: "Bloc de code", hint: "Extrait formaté", insert: "```\n\n```\n" },
  { id: "quote", label: "Citation", hint: "Mise en avant", insert: "> " },
  { id: "flashcard", label: "Carte mémoire (SRS)", hint: "Question :: Réponse (répétition espacée)", insert: "- Question :: Réponse\n" },
  { id: "prereq", label: "Prérequis académique", hint: "Lien [[Concept de base::depends_on]]", insert: "[[Concept de base::depends_on]] " },
  { id: "timestamp", label: "Horodatage vidéo", hint: "Repère cliquable [t:04:12]", insert: "[t:00:00] " },
  { id: "handwriting", label: "Note manuscrite / Croquis", hint: "Stylet, souris ou tactile + OCR", action: "handwriting" },
  { id: "upload", label: "Image / PDF / Document", hint: "Importer un fichier", action: "upload" },
  { id: "ai", label: "Demander à l'IA", hint: "Ouvrir la barre magique Ctrl+K", action: "ai" },
];

const markdownHighlightStyle = HighlightStyle.define([
  { tag: tags.heading1, fontSize: "1.65em", fontWeight: "750", color: "var(--accent-primary, #6366f1)" },
  {
    tag: tags.heading2,
    fontSize: "1.32em",
    fontWeight: "700",
    color: "color-mix(in srgb, var(--accent-primary, #6366f1) 70%, #0ea5e9)",
  },
  {
    tag: tags.heading3,
    fontSize: "1.12em",
    fontWeight: "650",
    color: "color-mix(in srgb, var(--accent-primary, #6366f1) 55%, #10b981)",
  },
  {
    tag: tags.heading4,
    fontSize: "1.02em",
    fontWeight: "650",
    color: "color-mix(in srgb, var(--accent-primary, #6366f1) 45%, #f59e0b)",
  },
  { tag: tags.strong, fontWeight: "700", color: "var(--ink-primary, var(--ink))" },
  { tag: tags.emphasis, fontStyle: "italic" },
  {
    tag: tags.monospace,
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
    color: "var(--accent-primary, var(--primary, #6366f1))",
  },
  { tag: tags.quote, color: "var(--ink-secondary, var(--muted))", fontStyle: "italic" },
  { tag: tags.link, color: "var(--accent-primary, var(--primary, #6366f1))", textDecoration: "underline" },
  { tag: tags.processingInstruction, color: "var(--ink-secondary, var(--muted))" },
]);

function buildLivePreviewDecorations(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const sel = view.state.selection.main;
  const activeLine = view.state.doc.lineAt(sel.head).number;
  const marks: Array<{ from: number; to: number; deco: Decoration }> = [];
  const replacedRanges: Array<{ from: number; to: number }> = [];

  const overlapsReplaced = (from: number, to: number) =>
    replacedRanges.some((r) => from < r.to && to > r.from);

  const overlapsAnyMark = (from: number, to: number) =>
    overlapsReplaced(from, to) || marks.some((m) => m.from < to && m.to > from);

  // 1. Blocs LaTeX $$...$$ (mono-ligne ou multi-lignes authentiques, jamais \$$ monétaire) dans la zone visible
  for (const { from, to } of view.visibleRanges) {
    const slice = view.state.doc.sliceString(from, to);
    const displayRe = new RegExp(DISPLAY_MATH_RE.source, "g");
    let dMatch: RegExpExecArray | null;
    while ((dMatch = displayRe.exec(slice)) !== null) {
      const mFrom = from + dMatch.index;
      const mTo = mFrom + dMatch[0].length;
      if (sel.from <= mTo && sel.to >= mFrom) continue; // Curseur dedans -> afficher le LaTeX brut pour édition
      const expr = dMatch[1].trim();
      if (!expr) continue;
      // Garde anti-prose : un vrai bloc mathématique multi-lignes ne contient pas de listes Markdown ni de gras **...**
      if (dMatch[0].includes("\n") && (/\n\s*(?:[-*+]|\d+\.|#{1,4})\s/.test(expr) || expr.includes("**"))) {
        continue;
      }
      const cleanTex = expr.replace(/\\\$/g, "\\text{\\$}");
      if (!dMatch[0].includes("\n")) {
        replacedRanges.push({ from: mFrom, to: mTo });
        marks.push({
          from: mFrom,
          to: mTo,
          deco: Decoration.replace({ widget: new KatexMathWidget(cleanTex, true) }),
        });
      } else {
        marks.push({
          from: mTo,
          to: mTo,
          deco: Decoration.widget({ widget: new KatexMathWidget(cleanTex, true), side: 1 }),
        });
      }
    }
  }

  // 1bis. Tableaux Markdown | ... | dans la zone visible (rendus en vraie table quand le curseur est hors du tableau)
  const tableCoveredLines = new Set<number>();
  for (const { from, to } of view.visibleRanges) {
    const startLineNo = view.state.doc.lineAt(from).number;
    const endLineNo = view.state.doc.lineAt(to).number;
    let ln = startLineNo;
    while (ln <= endLineNo) {
      const firstLine = view.state.doc.line(ln);
      if (TABLE_ROW_RE.test(firstLine.text) && ln + 1 <= view.state.doc.lines) {
        const secondLine = view.state.doc.line(ln + 1);
        if (TABLE_SEP_RE.test(secondLine.text)) {
          const tableRows: string[] = [firstLine.text, secondLine.text];
          let endTblLine = ln + 1;
          while (endTblLine + 1 <= view.state.doc.lines) {
            const cand = view.state.doc.line(endTblLine + 1);
            if (!TABLE_ROW_RE.test(cand.text)) break;
            tableRows.push(cand.text);
            endTblLine += 1;
          }
          const blockFrom = firstLine.from;
          const blockTo = view.state.doc.line(endTblLine).to;
          const cursorInside =
            (activeLine >= ln && activeLine <= endTblLine) || (sel.from <= blockTo && sel.to >= blockFrom);
          if (!cursorInside && !overlapsReplaced(blockFrom, blockTo)) {
            tableCoveredLines.add(ln);
            replacedRanges.push({ from: firstLine.from, to: firstLine.to });
            marks.push({
              from: firstLine.from,
              to: firstLine.to,
              deco: Decoration.replace({ widget: new MarkdownTableWidget(tableRows, firstLine.from) }),
            });
            for (let hideLn = ln + 1; hideLn <= endTblLine; hideLn += 1) {
              tableCoveredLines.add(hideLn);
              const hl = view.state.doc.line(hideLn);
              marks.push({
                from: hl.from,
                to: hl.from,
                deco: Decoration.line({ class: "cm-brain-collapsed-row" }),
              });
            }
          }
          ln = endTblLine + 1;
          continue;
        }
      }
      ln += 1;
    }
  }

  // 2. Décorations ligne par ligne (titres, callouts, tâches, liens, LaTeX inline $...$, gras/italique)
  for (const { from, to } of view.visibleRanges) {
    let pos = from;
    while (pos <= to) {
      const line = view.state.doc.lineAt(pos);
      const isActive = line.number === activeLine;
      const text = line.text;

      if (!tableCoveredLines.has(line.number) && !overlapsReplaced(line.from, line.to)) {
        const imgMatch = INLINE_IMAGE_RE.exec(text.trim());
        if (imgMatch) {
          const alt = imgMatch[1] ?? "";
          const src = imgMatch[2] ?? "";
          if (src) {
            if (!isActive) {
              replacedRanges.push({ from: line.from, to: line.to });
              marks.push({
                from: line.from,
                to: line.to,
                deco: Decoration.replace({ widget: new MarkdownImageWidget(alt, src) }),
              });
            } else {
              marks.push({
                from: line.to,
                to: line.to,
                deco: Decoration.widget({ widget: new MarkdownImageWidget(alt, src), side: 1 }),
              });
            }
            if (line.to >= to) break;
            pos = line.to + 1;
            continue;
          }
        }

        if (!isActive && HR_RE.test(text)) {
          replacedRanges.push({ from: line.from, to: line.to });
          marks.push({
            from: line.from,
            to: line.from,
            deco: Decoration.line({ class: "cm-brain-hr-line" }),
          });
          marks.push({
            from: line.from,
            to: line.to,
            deco: Decoration.replace({}),
          });
          if (line.to >= to) break;
          pos = line.to + 1;
          continue;
        }

        const hMatch = HEADING_RE.exec(text);
        if (hMatch && !isActive) {
          const prefixEnd = Math.min(line.to, line.from + hMatch[1].length + 1);
          replacedRanges.push({ from: line.from, to: prefixEnd });
          marks.push({
            from: line.from,
            to: prefixEnd,
            deco: Decoration.replace({}),
          });
        }

        const bulletMatch = !isActive ? BULLET_RE.exec(text) : null;
        if (bulletMatch) {
          const bStart = line.from + bulletMatch[1].length;
          const bEnd = bStart + bulletMatch[2].length;
          if (!overlapsAnyMark(bStart, bEnd)) {
            replacedRanges.push({ from: bStart, to: bEnd });
            marks.push({
              from: bStart,
              to: bEnd,
              deco: Decoration.replace({ widget: new InlineTextWidget("•", "cm-brain-bullet-dot") }),
            });
          }
        }

        if (CALLOUT_RE.test(text)) {
          marks.push({
            from: line.from,
            to: line.from,
            deco: Decoration.line({ class: "cm-brain-callout-line" }),
          });
        }

        const taskMatch = TASK_RE.exec(text);
        if (taskMatch) {
          const boxStart = line.from + taskMatch[1].length;
          const boxEnd = boxStart + taskMatch[2].length;
          const checked = taskMatch[2].toLowerCase() === "[x]";
          marks.push({
            from: boxStart,
            to: boxEnd,
            deco: Decoration.mark({
              class: checked ? "cm-brain-task-done" : "cm-brain-task-open",
              attributes: { "data-task-pos": String(boxStart), title: "Cliquer pour cocher / décocher" },
            }),
          });
          if (checked) {
            marks.push({
              from: boxEnd + taskMatch[3].length,
              to: line.to,
              deco: Decoration.mark({ class: "cm-brain-task-text-done" }),
            });
          }
        }

        // 0. Montants monétaires / pourcentages mal formatés (`$58\,000\,\$$`, `67\,100\,\$`, `75\,\%`) sur lignes inactives
        if (!isActive && (text.includes("\\,") || text.includes("\\;") || text.includes("\\$"))) {
          const curRe = new RegExp(CURRENCY_ARTIFACT_RE.source, "g");
          let cMatch: RegExpExecArray | null;
          while ((cMatch = curRe.exec(text)) !== null) {
            const mFrom = line.from + cMatch.index;
            const mTo = mFrom + cMatch[0].length;
            if (overlapsAnyMark(mFrom, mTo)) continue;
            const cleanedCur = cleanLatexCurrencyArtifacts(cMatch[0]);
            if (cleanedCur === cMatch[0]) continue;
            replacedRanges.push({ from: mFrom, to: mTo });
            marks.push({
              from: mFrom,
              to: mTo,
              deco: Decoration.replace({
                widget: new InlineTextWidget(cleanedCur, "cm-brain-currency"),
              }),
            });
          }
        }

        // LaTeX inline $...$ et \(...\) sur les lignes non actives
        if (!isActive && (text.includes("$") || text.includes("\\("))) {
          const inlineRe = new RegExp(INLINE_MATH_RE.source, "g");
          let iMatch: RegExpExecArray | null;
          while ((iMatch = inlineRe.exec(text)) !== null) {
            const mFrom = line.from + iMatch.index;
            const mTo = mFrom + iMatch[0].length;
            if (overlapsAnyMark(mFrom, mTo)) continue;
            const norm = classifyMathOrCurrency(iMatch[1]);
            if (!norm) continue;
            replacedRanges.push({ from: mFrom, to: mTo });
            marks.push({
              from: mFrom,
              to: mTo,
              deco: Decoration.replace({
                widget:
                  norm.kind === "currency"
                    ? new InlineTextWidget(norm.text, "cm-brain-currency")
                    : new KatexMathWidget(norm.tex, false),
              }),
            });
          }
          if (text.includes("\\(")) {
            const pRe = new RegExp(PAREN_MATH_RE.source, "g");
            let pMatch: RegExpExecArray | null;
            while ((pMatch = pRe.exec(text)) !== null) {
              const mFrom = line.from + pMatch.index;
              const mTo = mFrom + pMatch[0].length;
              if (overlapsAnyMark(mFrom, mTo)) continue;
              const norm = classifyMathOrCurrency(pMatch[1]);
              if (!norm) continue;
              replacedRanges.push({ from: mFrom, to: mTo });
              marks.push({
                from: mFrom,
                to: mTo,
                deco: Decoration.replace({
                  widget:
                    norm.kind === "currency"
                      ? new InlineTextWidget(norm.text, "cm-brain-currency")
                      : new KatexMathWidget(norm.tex, false),
                }),
              });
            }
          }
        }

        const wikiRe = new RegExp(WIKILINK_RE.source, "g");
        let wMatch: RegExpExecArray | null;
        while ((wMatch = wikiRe.exec(text)) !== null) {
          const start = line.from + wMatch.index;
          const end = start + wMatch[0].length;
          if (overlapsReplaced(start, end)) continue;
          marks.push({
            from: start,
            to: end,
            deco: Decoration.mark({
              class: "cm-brain-wikilink",
              attributes: { "data-wikilink": wMatch[1], title: "Cliquer pour ouvrir la note liée" },
            }),
          });
        }

        if (text.includes("==")) {
          const hlRe = new RegExp(HIGHLIGHT_RE.source, "g");
          let hlMatch: RegExpExecArray | null;
          while ((hlMatch = hlRe.exec(text)) !== null) {
            const start = line.from + hlMatch.index;
            const end = start + hlMatch[0].length;
            if (overlapsReplaced(start, end)) continue;
            if (!isActive && end - start > 4 && !overlapsAnyMark(start, start + 2) && !overlapsAnyMark(end - 2, end)) {
              replacedRanges.push({ from: start, to: start + 2 });
              replacedRanges.push({ from: end - 2, to: end });
              marks.push({ from: start, to: start + 2, deco: Decoration.replace({}) });
              marks.push({
                from: start + 2,
                to: end - 2,
                deco: Decoration.mark({ class: "cm-brain-highlight", attributes: { title: "Concept surligné (Zoom 3 & Carte SRS)" } }),
              });
              marks.push({ from: end - 2, to: end, deco: Decoration.replace({}) });
            } else {
              marks.push({
                from: start,
                to: end,
                deco: Decoration.mark({ class: "cm-brain-highlight" }),
              });
            }
          }
        }

        // Masquer les délimiteurs `**` (gras) et `*` (italique) sur les lignes non actives
        if (!isActive && text.includes("*")) {
          const boldRe = new RegExp(BOLD_RE.source, "g");
          let bMatch: RegExpExecArray | null;
          while ((bMatch = boldRe.exec(text)) !== null) {
            const start = line.from + bMatch.index;
            const end = start + bMatch[0].length;
            if (end - start <= 4) continue;
            if (!overlapsAnyMark(start, start + 2) && !overlapsAnyMark(end - 2, end)) {
              replacedRanges.push({ from: start, to: start + 2 });
              replacedRanges.push({ from: end - 2, to: end });
              marks.push({ from: start, to: start + 2, deco: Decoration.replace({}) });
              marks.push({ from: end - 2, to: end, deco: Decoration.replace({}) });
            }
          }

          const italicRe = new RegExp(ITALIC_RE.source, "g");
          let itMatch: RegExpExecArray | null;
          while ((itMatch = italicRe.exec(text)) !== null) {
            const start = line.from + itMatch.index;
            const end = start + itMatch[0].length;
            if (end - start <= 2) continue;
            if (!overlapsAnyMark(start, start + 1) && !overlapsAnyMark(end - 1, end)) {
              replacedRanges.push({ from: start, to: start + 1 });
              replacedRanges.push({ from: end - 1, to: end });
              marks.push({ from: start, to: start + 1, deco: Decoration.replace({}) });
              marks.push({ from: end - 1, to: end, deco: Decoration.replace({}) });
            }
          }
        }

        if (text.includes("[") && text.includes(":")) {
          const tsRe = new RegExp(TIMESTAMP_RE.source, "g");
          let tsMatch: RegExpExecArray | null;
          while ((tsMatch = tsRe.exec(text)) !== null) {
            const start = line.from + tsMatch.index;
            const end = start + tsMatch[0].length;
            if (overlapsReplaced(start, end)) continue;
            const p1 = Number.parseInt(tsMatch[1], 10);
            const p2 = Number.parseInt(tsMatch[2], 10);
            const p3 = tsMatch[3] ? Number.parseInt(tsMatch[3], 10) : null;
            const secs = p3 !== null ? p1 * 3600 + p2 * 60 + p3 : p1 * 60 + p2;
            marks.push({
              from: start,
              to: end,
              deco: Decoration.mark({
                class: "cm-brain-timestamp",
                attributes: {
                  "data-ts-seconds": String(secs),
                  title: "Cliquer pour lancer la vidéo à ce moment précis",
                },
              }),
            });
          }
        }
      }

      if (line.to >= to) break;
      pos = line.to + 1;
    }
  }

  marks.sort((a, b) => a.from - b.from || a.to - b.to);
  for (const item of marks) {
    builder.add(item.from, item.to, item.deco);
  }
  return builder.finish();
}

const livePreviewPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = buildLivePreviewDecorations(view);
    }
    update(update: ViewUpdate) {
      if (update.docChanged || update.viewportChanged || update.selectionSet) {
        this.decorations = buildLivePreviewDecorations(update.view);
      }
    }
  },
  { decorations: (v) => v.decorations },
);

const editorTheme: Extension = EditorView.theme({
  "&": {
    height: "100%",
    fontSize: "1.01rem",
    lineHeight: "1.78",
    backgroundColor: "transparent",
    color: "var(--ink-primary, var(--ink))",
  },
  ".cm-scroller": {
    fontFamily: "var(--font-sans, system-ui, -apple-system, sans-serif)",
    padding: "14px 0 96px",
    overflow: "auto",
  },
  ".cm-content": {
    maxWidth: "74ch",
    minHeight: "65vh",
    margin: "0 auto",
    padding: "0 28px 120px",
    caretColor: "var(--accent-primary, var(--primary, #6366f1))",
  },
  ".cm-activeLine": {
    backgroundColor: "color-mix(in srgb, var(--ink-primary, var(--ink)) 2.5%, transparent)",
    borderRadius: "6px",
  },
  "&.cm-focused": { outline: "none" },
  ".cm-brain-md-syntax": { opacity: "0.28", fontSize: "0.8em" },
  ".cm-brain-callout-line": {
    borderLeft: "3px solid var(--accent-primary, var(--primary, #6366f1))",
    paddingLeft: "12px",
    borderRadius: "0 6px 6px 0",
    backgroundColor: "color-mix(in srgb, var(--accent-primary, var(--primary, #6366f1)) 5%, transparent)",
  },
  ".cm-brain-task-open": {
    color: "var(--accent-primary, var(--primary, #6366f1))",
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
    fontWeight: "700",
    cursor: "pointer",
  },
  ".cm-brain-task-done": {
    color: "#16a34a",
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
    fontWeight: "700",
    cursor: "pointer",
  },
  ".cm-brain-task-text-done": {
    textDecoration: "line-through",
    opacity: "0.55",
  },
  ".cm-brain-wikilink": {
    backgroundColor: "color-mix(in srgb, var(--accent-primary, var(--primary, #6366f1)) 11%, transparent)",
    color: "var(--accent-primary, var(--primary, #6366f1))",
    borderRadius: "5px",
    padding: "1px 5px",
    fontWeight: "500",
    cursor: "pointer",
  },
  ".cm-brain-highlight": {
    backgroundColor: "color-mix(in srgb, #f59e0b 26%, transparent)",
    borderRadius: "4px",
    padding: "1px 3px",
    fontWeight: "600",
  },
  ".cm-brain-timestamp": {
    backgroundColor: "color-mix(in srgb, #0ea5e9 14%, transparent)",
    color: "#0284c7",
    borderRadius: "5px",
    padding: "1px 5px",
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
    fontSize: "0.86em",
    fontWeight: "650",
    cursor: "pointer",
  },
  ".cm-brain-math-display": {
    margin: "12px 0",
    padding: "10px 14px",
    borderRadius: "8px",
    backgroundColor: "color-mix(in srgb, var(--ink-primary, var(--ink)) 3%, transparent)",
    overflowX: "auto",
    textAlign: "center",
    cursor: "pointer",
  },
  ".cm-brain-math-inline": {
    display: "inline-block",
    padding: "0 2px",
    verticalAlign: "middle",
    cursor: "pointer",
  },
  ".cm-brain-currency": {
    fontVariantNumeric: "tabular-nums",
  },
  ".cm-brain-bullet-dot": {
    color: "var(--accent-primary, #6366f1)",
    fontWeight: "700",
  },
  ".cm-brain-hr-line": {
    borderBottom: "1px solid var(--border-subtle, var(--line))",
    margin: "10px 0",
    lineHeight: "0.4",
  },
  ".cm-brain-collapsed-row": {
    display: "none",
  },
  ".cm-brain-table-wrap": {
    display: "block",
    margin: "14px 0",
    overflowX: "auto",
    borderRadius: "12px",
    border: "1px solid color-mix(in srgb, var(--border-subtle, var(--line)) 86%, transparent)",
    backgroundColor: "var(--bg-surface, var(--sidebar))",
    boxShadow: "0 1px 3px rgba(15, 23, 42, 0.04), 0 4px 12px rgba(15, 23, 42, 0.03)",
    cursor: "pointer",
  },
  ".cm-brain-table": {
    width: "100%",
    borderCollapse: "collapse",
    fontSize: "0.89rem",
    lineHeight: "1.55",
    fontVariantNumeric: "tabular-nums",
  },
  ".cm-brain-table th": {
    padding: "9px 14px",
    fontWeight: "650",
    fontSize: "0.82rem",
    letterSpacing: "0.01em",
    backgroundColor: "color-mix(in srgb, var(--ink-primary, #0f172a) 3.5%, transparent)",
    borderBottom: "1px solid var(--border-subtle, var(--line))",
  },
  ".cm-brain-table td": {
    padding: "8px 14px",
    borderBottom: "1px solid color-mix(in srgb, var(--border-subtle, var(--line)) 60%, transparent)",
  },
  ".cm-brain-table tbody tr:nth-child(even) td": {
    backgroundColor: "color-mix(in srgb, var(--ink-primary, #0f172a) 1.5%, transparent)",
  },
  ".cm-brain-table tbody tr:last-child td": {
    borderBottom: "none",
  },
});

export function BrainEditor({
  value,
  onChange,
  onSave,
  onNavigateLink,
  onRequestUpload,
  onRequestHandwriting,
  onRequestAiPrompt,
  onPasteImage,
  onActiveParagraphChange,
  onSeekTimestamp,
  allNotes,
  ariaLabel = "Feuille d'écriture",
}: BrainEditorProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  const onSaveRef = useRef(onSave);
  const onNavigateRef = useRef(onNavigateLink);
  const onPasteImageRef = useRef(onPasteImage);
  const onActiveParaRef = useRef(onActiveParagraphChange);
  const onSeekTsRef = useRef(onSeekTimestamp);

  const [linkSuggest, setLinkSuggest] = useState<{ from: number; to: number; query: string } | null>(null);
  const [slashMenu, setSlashMenu] = useState<{ from: number; to: number; query: string } | null>(null);
  const [selectionAi, setSelectionAi] = useState<{ from: number; to: number; text: string } | null>(null);
  const [inlineBusy, setInlineBusy] = useState<string | null>(null);
  const [dialogSpec, setDialogSpec] = useState<BrainInlineDialogSpec | null>(null);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);
  useEffect(() => {
    onSaveRef.current = onSave;
  }, [onSave]);
  useEffect(() => {
    onNavigateRef.current = onNavigateLink;
  }, [onNavigateLink]);
  useEffect(() => {
    onPasteImageRef.current = onPasteImage;
  }, [onPasteImage]);
  useEffect(() => {
    onActiveParaRef.current = onActiveParagraphChange;
  }, [onActiveParagraphChange]);
  useEffect(() => {
    onSeekTsRef.current = onSeekTimestamp;
  }, [onSeekTimestamp]);

  const filteredNotes = useMemo(() => {
    if (!linkSuggest) return [];
    const q = linkSuggest.query.trim().toLowerCase();
    return allNotes
      .filter((n) => !q || n.title.toLowerCase().includes(q) || n.folder.toLowerCase().includes(q))
      .slice(0, 7);
  }, [allNotes, linkSuggest]);

  const filteredSlash = useMemo(() => {
    if (!slashMenu) return [];
    const q = slashMenu.query.trim().toLowerCase();
    return SLASH_ITEMS.filter(
      (item) => !q || item.label.toLowerCase().includes(q) || item.hint.toLowerCase().includes(q),
    );
  }, [slashMenu]);

  const insertNoteLink = useCallback(
    (note: BrainNoteSummary) => {
      const view = viewRef.current;
      if (!view || !linkSuggest) return;
      const insert = `[[${note.title}]] `;
      view.dispatch({
        changes: { from: linkSuggest.from, to: linkSuggest.to, insert },
        selection: { anchor: linkSuggest.from + insert.length },
      });
      view.focus();
      setLinkSuggest(null);
    },
    [linkSuggest],
  );

  const applySlashItem = useCallback(
    (item: SlashItem) => {
      const view = viewRef.current;
      if (!view || !slashMenu) return;
      if (item.action === "upload") {
        view.dispatch({ changes: { from: slashMenu.from, to: slashMenu.to, insert: "" } });
        setSlashMenu(null);
        onRequestUpload?.();
        return;
      }
      if (item.action === "handwriting") {
        view.dispatch({ changes: { from: slashMenu.from, to: slashMenu.to, insert: "" } });
        setSlashMenu(null);
        onRequestHandwriting?.();
        return;
      }
      if (item.action === "ai") {
        view.dispatch({ changes: { from: slashMenu.from, to: slashMenu.to, insert: "" } });
        setSlashMenu(null);
        onRequestAiPrompt?.();
        return;
      }
      const insert = item.insert ?? "";
      view.dispatch({
        changes: { from: slashMenu.from, to: slashMenu.to, insert },
        selection: { anchor: slashMenu.from + insert.length },
      });
      view.focus();
      setSlashMenu(null);
    },
    [slashMenu, onRequestUpload, onRequestHandwriting, onRequestAiPrompt],
  );

  const handleInlineAction = async (action: "fix" | "shorten" | "tasks" | "translate") => {
    const view = viewRef.current;
    if (!view || !selectionAi || inlineBusy) return;
    setInlineBusy(action);
    try {
      const res = await runBrainInlineAi({ action, text: selectionAi.text });
      view.dispatch({
        changes: { from: selectionAi.from, to: selectionAi.to, insert: res.result },
        selection: { anchor: selectionAi.from + res.result.length },
      });
      view.focus();
      setSelectionAi(null);
    } finally {
      setInlineBusy(null);
    }
  };

  const handleHighlightConcept = () => {
    const view = viewRef.current;
    if (!view || !selectionAi) return;
    const clean = selectionAi.text.replace(/^==|==$/g, "").trim();
    if (!clean) return;
    const wrapped = `==${clean}==`;
    view.dispatch({
      changes: { from: selectionAi.from, to: selectionAi.to, insert: wrapped },
      selection: { anchor: selectionAi.from + wrapped.length },
    });
    view.focus();
    setSelectionAi(null);
  };

  const handleCreateQaFlashcard = () => {
    const view = viewRef.current;
    if (!view || !selectionAi) return;
    const answer = selectionAi.text.replace(/\s+/g, " ").trim();
    setDialogSpec({
      mode: "prompt",
      title: "Créer une carte mémoire (SRS)",
      description: "Saisissez la question — votre sélection actuelle servira automatiquement de réponse.",
      placeholder: "Ex. : Que signifie un RSI > 70 ?",
      defaultValue: "Que retenir sur ce concept ?",
      confirmLabel: "Ajouter la carte",
      onConfirm: (rawQ) => {
        const question = rawQ.trim();
        const curView = viewRef.current;
        if (!question || !curView) return;
        const docStr = curView.state.doc.toString();
        const cardLine = `- ${question.replace(/::/g, ":")} :: ${answer.replace(/::/g, ":")}\n`;
        const insertSuffix = docStr.includes("## Cartes mémoire")
          ? `\n${cardLine}`
          : `\n\n## Cartes mémoire (SRS)\n\n${cardLine}`;
        curView.dispatch({
          changes: { from: docStr.length, to: docStr.length, insert: insertSuffix },
        });
        curView.focus();
        setSelectionAi(null);
      },
    });
  };

  useEffect(() => {
    if (!hostRef.current) return;
    const state = EditorState.create({
      doc: value,
      extensions: [
        history(),
        drawSelection(),
        highlightActiveLine(),
        EditorView.lineWrapping,
        markdown(),
        syntaxHighlighting(markdownHighlightStyle),
        placeholder("Écrivez librement, collez du texte ou une capture (Ctrl+V), tapez / pour insérer ou @ pour relier…"),
        livePreviewPlugin,
        editorTheme,
        keymap.of([
          {
            key: "Mod-s",
            run: () => {
              onSaveRef.current?.();
              return true;
            },
          },
          indentWithTab,
          ...defaultKeymap,
          ...historyKeymap,
        ]),
        EditorView.contentAttributes.of({ "aria-label": ariaLabel }),
        EditorView.domEventHandlers({
          paste: (event) => {
            const items = event.clipboardData?.items;
            if (!items || !onPasteImageRef.current) return false;
            for (const item of Array.from(items)) {
              if (item.kind === "file" && item.type.startsWith("image/")) {
                const file = item.getAsFile();
                if (file) {
                  event.preventDefault();
                  onPasteImageRef.current(file);
                  return true;
                }
              }
            }
            return false;
          },
          mousedown: (event, view) => {
            const target = event.target as HTMLElement | null;
            // 1. Clic direct sur une case à cocher [ ] / [x]
            const taskEl = target?.closest("[data-task-pos]") as HTMLElement | null;
            if (taskEl) {
              const pos = Number(taskEl.getAttribute("data-task-pos"));
              if (Number.isFinite(pos)) {
                event.preventDefault();
                const current = view.state.doc.sliceString(pos, pos + 3);
                if (current === "[ ]" || current === "[x]" || current === "[X]") {
                  const next = current === "[ ]" ? "[x]" : "[ ]";
                  view.dispatch({ changes: { from: pos, to: pos + 3, insert: next } });
                  return true;
                }
              }
            }
            // 2. Clic sur un lien [[Note]]
            const linkEl = target?.closest("[data-wikilink]") as HTMLElement | null;
            if (linkEl && onNavigateRef.current) {
              const raw = linkEl.getAttribute("data-wikilink") ?? "";
              const clean = raw.split("|")[0].split("::")[0].trim();
              if (clean) {
                event.preventDefault();
                onNavigateRef.current(clean);
                return true;
              }
            }
            // 3. Clic sur un horodatage vidéo [t:MM:SS] ou [MM:SS]
            const tsEl = target?.closest("[data-ts-seconds]") as HTMLElement | null;
            if (tsEl && onSeekTsRef.current) {
              const secs = Number(tsEl.getAttribute("data-ts-seconds"));
              if (Number.isFinite(secs) && secs >= 0) {
                event.preventDefault();
                onSeekTsRef.current(secs);
                return true;
              }
            }
            // 4. Clic sur un tableau rendu -> placer le curseur dedans pour l'éditer
            const tblEl = target?.closest("[data-table-pos]") as HTMLElement | null;
            if (tblEl) {
              const pos = Number(tblEl.getAttribute("data-table-pos"));
              if (Number.isFinite(pos)) {
                event.preventDefault();
                view.dispatch({ selection: { anchor: pos } });
                view.focus();
                return true;
              }
            }
            return false;
          },
        }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChangeRef.current(update.state.doc.toString());
          }
          if (update.docChanged || update.selectionSet) {
            const sel = update.state.selection.main;
            // Sélection de texte -> mini-menu IA flottant
            if (sel.to - sel.from >= 6) {
              const selected = update.state.doc.sliceString(sel.from, sel.to).trim();
              if (selected.length >= 6) {
                setSelectionAi({ from: sel.from, to: sel.to, text: selected });
              } else {
                setSelectionAi(null);
              }
              setLinkSuggest(null);
              setSlashMenu(null);
              return;
            }
            setSelectionAi(null);

            const line = update.state.doc.lineAt(sel.head);
            if (onActiveParaRef.current && !line.text.trimStart().startsWith("```")) {
              onActiveParaRef.current(line.text.trim());
            }
            const before = line.text.slice(0, sel.head - line.from);

            // Menu `/` en début de ligne
            const slashMatch = /^\s*\/([a-zA-ZÀ-ÿ0-9 ]{0,24})$/.exec(before);
            if (slashMatch) {
              const slashIdx = before.lastIndexOf("/");
              setSlashMenu({ from: line.from + slashIdx, to: sel.head, query: slashMatch[1] });
              setLinkSuggest(null);
              return;
            }
            setSlashMenu(null);

            // Liens `@` ou `[[`
            const atMatch = /(?:^|\s)@([a-zA-Z0-9À-ÿ _-]{0,40})$/.exec(before);
            if (atMatch) {
              const atIdx = before.lastIndexOf("@");
              setLinkSuggest({ from: line.from + atIdx, to: sel.head, query: atMatch[1] });
              return;
            }
            const openIdx = before.lastIndexOf("[[");
            const closeIdx = before.lastIndexOf("]]");
            if (openIdx !== -1 && openIdx > closeIdx) {
              const query = before.slice(openIdx + 2);
              if (query.length <= 50) {
                setLinkSuggest({ from: line.from + openIdx, to: sel.head, query });
                return;
              }
            }
            setLinkSuggest(null);
          }
        }),
      ],
    });

    const view = new EditorView({ state, parent: hostRef.current });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ariaLabel]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== value) {
      view.dispatch({ changes: { from: 0, to: current.length, insert: value } });
    }
  }, [value]);

  return (
    <div
      className={styles.editorHostWrap}
      onClick={(e) => {
        if (e.target === e.currentTarget || e.target === hostRef.current) {
          viewRef.current?.focus();
        }
      }}
    >
      <div ref={hostRef} className={styles.editorHost} />

      {/* Mini-menu IA flottant sur sélection de texte */}
      {selectionAi && (
        <div className={styles.inlineAiBar} role="toolbar" aria-label="Actions IA et apprentissage sur la sélection">
          <Sparkles size={13} className={styles.inboxIcon} aria-hidden="true" />
          <button
            type="button"
            className={styles.inlineAiBtn}
            disabled={inlineBusy !== null}
            onMouseDown={(e) => {
              e.preventDefault();
              handleHighlightConcept();
            }}
            title="Surligner ==concept== (Zoom 3 + Carte à trou SRS automatique)"
          >
            <Highlighter size={13} aria-hidden="true" />
            <span>Surligner / Cloze</span>
          </button>
          <button
            type="button"
            className={styles.inlineAiBtn}
            disabled={inlineBusy !== null}
            onMouseDown={(e) => {
              e.preventDefault();
              handleCreateQaFlashcard();
            }}
            title="Créer une carte mémoire Question :: Réponse à partir de la sélection"
          >
            <GraduationCap size={13} aria-hidden="true" />
            <span>Carte Q/R</span>
          </button>
          <button
            type="button"
            className={styles.inlineAiBtn}
            disabled={inlineBusy !== null}
            onMouseDown={(e) => {
              e.preventDefault();
              void handleInlineAction("fix");
            }}
          >
            <Check size={13} aria-hidden="true" />
            <span>{inlineBusy === "fix" ? "Correction…" : "Corriger"}</span>
          </button>
          <button
            type="button"
            className={styles.inlineAiBtn}
            disabled={inlineBusy !== null}
            onMouseDown={(e) => {
              e.preventDefault();
              void handleInlineAction("shorten");
            }}
          >
            <Scissors size={13} aria-hidden="true" />
            <span>{inlineBusy === "shorten" ? "Synthèse…" : "Raccourcir"}</span>
          </button>
          <button
            type="button"
            className={styles.inlineAiBtn}
            disabled={inlineBusy !== null}
            onMouseDown={(e) => {
              e.preventDefault();
              void handleInlineAction("tasks");
            }}
          >
            <ListChecks size={13} aria-hidden="true" />
            <span>{inlineBusy === "tasks" ? "Extraction…" : "Extraire les tâches"}</span>
          </button>
          <button
            type="button"
            className={styles.inlineAiBtn}
            disabled={inlineBusy !== null}
            onMouseDown={(e) => {
              e.preventDefault();
              void handleInlineAction("translate");
            }}
          >
            <Languages size={13} aria-hidden="true" />
            <span>{inlineBusy === "translate" ? "Traduction…" : "Traduire"}</span>
          </button>
        </div>
      )}

      {/* Menu `/` façon Notion */}
      {slashMenu && (
        <div className={styles.wikiPopover} role="listbox" aria-label="Insérer un bloc">
          <div className={styles.wikiPopoverHeader}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
              <Wand2 size={12} aria-hidden="true" /> Insérer
            </span>
          </div>
          {filteredSlash.map((item) => (
            <button
              key={item.id}
              type="button"
              className={styles.wikiOption}
              onMouseDown={(e) => {
                e.preventDefault();
                applySlashItem(item);
              }}
            >
              <span className={styles.wikiOptionTitle}>{item.label}</span>
              <span className={styles.wikiOptionPath}>{item.hint}</span>
            </button>
          ))}
        </div>
      )}

      {/* Suggestions de liens `@` ou `[[` */}
      {linkSuggest && (
        <div className={styles.wikiPopover} role="listbox" aria-label="Relier une note">
          <div className={styles.wikiPopoverHeader}>
            <span>Relier une note (@)</span>
          </div>
          {filteredNotes.length === 0 ? (
            <div className={styles.wikiEmpty}>Aucune note trouvée</div>
          ) : (
            filteredNotes.map((n) => (
              <button
                key={n.note_id}
                type="button"
                className={styles.wikiOption}
                onMouseDown={(e) => {
                  e.preventDefault();
                  insertNoteLink(n);
                }}
              >
                <span className={styles.wikiOptionTitle}>{n.title}</span>
                <span className={styles.wikiOptionPath}>{n.folder || "Racine"}</span>
              </button>
            ))
          )}
        </div>
      )}
      <BrainInlineDialog spec={dialogSpec} onClose={() => setDialogSpec(null)} />
    </div>
  );
}
