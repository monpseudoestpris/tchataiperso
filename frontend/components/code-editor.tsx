"use client";

import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { cpp } from "@codemirror/lang-cpp";
import { css } from "@codemirror/lang-css";
import { go } from "@codemirror/lang-go";
import { html } from "@codemirror/lang-html";
import { java } from "@codemirror/lang-java";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { python } from "@codemirror/lang-python";
import { rust } from "@codemirror/lang-rust";
import { sql } from "@codemirror/lang-sql";
import { yaml } from "@codemirror/lang-yaml";
import {
  bracketMatching,
  defaultHighlightStyle,
  HighlightStyle,
  indentOnInput,
  syntaxHighlighting,
} from "@codemirror/language";
import { Compartment, EditorState, RangeSetBuilder, type Extension } from "@codemirror/state";
import {
  Decoration,
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  type DecorationSet,
} from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { useEffect, useRef } from "react";
import type { CodeLineComment } from "@/lib/code-api";

export interface CodeEditorProps {
  value: string;
  onChange?: (next: string) => void;
  language: string;
  readOnly?: boolean;
  lineComments?: CodeLineComment[];
  onSubmit?: () => void;
  minHeight?: string;
  ariaLabel?: string;
}

function languageExtension(lang: string): Extension {
  switch ((lang || "").toLowerCase()) {
    case "python":
      return python();
    case "typescript":
      return javascript({ typescript: true });
    case "tsx":
      return javascript({ typescript: true, jsx: true });
    case "javascript":
      return javascript();
    case "rust":
      return rust();
    case "go":
      return go();
    case "sql":
      return sql();
    case "html":
      return html();
    case "css":
      return css();
    case "json":
      return json();
    case "cpp":
      return cpp();
    case "java":
      return java();
    case "yaml":
      return yaml();
    case "markdown":
      return markdown();
    default:
      return [];
  }
}

const {
  atom,
  attributeName,
  blockComment,
  bool,
  className,
  comment,
  controlKeyword,
  definitionKeyword,
  function: fnTag,
  keyword,
  lineComment,
  namespace,
  null: nullTag,
  number,
  operator,
  operatorKeyword,
  propertyName,
  punctuation,
  special,
  string: strTag,
  typeName,
  variableName,
} = tags;

const codeHighlightStyle = HighlightStyle.define([
  { tag: [keyword, controlKeyword, operatorKeyword, definitionKeyword], color: "var(--cm-kw, #c678dd)", fontWeight: "600" },
  { tag: [typeName, className, namespace], color: "var(--cm-type, #e5c07b)" },
  { tag: [fnTag(variableName), fnTag(propertyName)], color: "var(--cm-fn, #61afef)" },
  { tag: [strTag, special(strTag)], color: "var(--cm-str, #98c379)" },
  { tag: [number, bool, nullTag, atom], color: "var(--cm-num, #d19a66)" },
  { tag: [comment, lineComment, blockComment], color: "var(--cm-comment, var(--muted))", fontStyle: "italic" },
  { tag: [propertyName, attributeName], color: "var(--cm-prop, #e06c75)" },
  { tag: [operator, punctuation], color: "var(--cm-op, var(--ink))" },
]);

function buildBaseTheme(minHeight: string): Extension {
  return EditorView.theme({
    "&": {
      backgroundColor: "var(--cm-bg, var(--surface, var(--bg)))",
      color: "var(--ink)",
      fontFamily: "var(--font-mono, ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace)",
      fontSize: "13.5px",
      lineHeight: "1.6",
      height: "100%",
      minHeight,
    },
    ".cm-scroller": {
      overflow: "auto",
      fontFamily: "inherit",
    },
    ".cm-content": {
      padding: "12px 0",
      caretColor: "var(--accent, #3b82f6)",
    },
    ".cm-gutters": {
      backgroundColor: "var(--sidebar, var(--bg))",
      color: "var(--muted)",
      borderRight: "1px solid var(--line)",
      userSelect: "none",
    },
    ".cm-activeLineGutter": {
      backgroundColor: "color-mix(in srgb, var(--accent, #3b82f6) 10%, transparent)",
      color: "var(--ink)",
    },
    ".cm-activeLine": {
      backgroundColor: "color-mix(in srgb, var(--accent, #3b82f6) 6%, transparent)",
    },
    ".cm-cursor, .cm-dropCursor": {
      borderLeftColor: "var(--accent, #3b82f6)",
      borderLeftWidth: "2px",
    },
    "&.cm-focused": {
      outline: "none",
    },
    ".cm-line-comment-error": {
      backgroundColor: "color-mix(in srgb, #ef4444 16%, transparent)",
      borderLeft: "3px solid #ef4444",
    },
    ".cm-line-comment-warn": {
      backgroundColor: "color-mix(in srgb, #f59e0b 15%, transparent)",
      borderLeft: "3px solid #f59e0b",
    },
    ".cm-line-comment-info": {
      backgroundColor: "color-mix(in srgb, #3b82f6 12%, transparent)",
      borderLeft: "3px solid #3b82f6",
    },
  });
}

function buildLineCommentExtension(comments: CodeLineComment[]): Extension {
  if (!comments.length) return [];
  const byLine = new Map<number, CodeLineComment["severity"]>();
  for (const item of comments) {
    const prev = byLine.get(item.line);
    if (!prev || item.severity === "error" || (item.severity === "warn" && prev === "info")) {
      byLine.set(item.line, item.severity);
    }
  }
  return EditorView.decorations.compute(["doc"], (state): DecorationSet => {
    const builder = new RangeSetBuilder<Decoration>();
    const sortedLines = Array.from(byLine.entries()).sort((a, b) => a[0] - b[0]);
    for (const [lineNo, sev] of sortedLines) {
      if (lineNo < 1 || lineNo > state.doc.lines) continue;
      const line = state.doc.line(lineNo);
      builder.add(line.from, line.from, Decoration.line({ class: `cm-line-comment-${sev}` }));
    }
    return builder.finish();
  });
}

export function CodeEditor({
  value,
  onChange,
  language,
  readOnly = false,
  lineComments = [],
  onSubmit,
  minHeight = "320px",
  ariaLabel = "Éditeur de code",
}: CodeEditorProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  const onSubmitRef = useRef(onSubmit);
  const langCompRef = useRef(new Compartment());
  const readOnlyCompRef = useRef(new Compartment());
  const commentsCompRef = useRef(new Compartment());
  const initialValueRef = useRef(value);
  const initialLangRef = useRef(language);
  const initialReadOnlyRef = useRef(readOnly);
  const initialCommentsRef = useRef(lineComments);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    onSubmitRef.current = onSubmit;
  }, [onSubmit]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const langComp = langCompRef.current;
    const readOnlyComp = readOnlyCompRef.current;
    const commentsComp = commentsCompRef.current;

    const submitKeymap = keymap.of([
      {
        key: "Mod-Enter",
        run: () => {
          if (onSubmitRef.current) {
            onSubmitRef.current();
            return true;
          }
          return false;
        },
      },
    ]);

    const state = EditorState.create({
      doc: initialValueRef.current,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        drawSelection(),
        history(),
        indentOnInput(),
        bracketMatching(),
        syntaxHighlighting(codeHighlightStyle),
        syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
        buildBaseTheme(minHeight),
        submitKeymap,
        keymap.of([indentWithTab, ...defaultKeymap, ...historyKeymap]),
        langComp.of(languageExtension(initialLangRef.current)),
        readOnlyComp.of([
          EditorState.readOnly.of(initialReadOnlyRef.current),
          EditorView.editable.of(!initialReadOnlyRef.current),
        ]),
        commentsComp.of(buildLineCommentExtension(initialCommentsRef.current)),
        EditorView.contentAttributes.of({ "aria-label": ariaLabel }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && onChangeRef.current) {
            onChangeRef.current(update.state.doc.toString());
          }
        }),
      ],
    });

    const view = new EditorView({ state, parent: host });
    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, [ariaLabel, minHeight]);

  // Synchronisation externe de `value` (changement d'exercice ou réinitialisation)
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== value) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value },
      });
    }
  }, [value]);

  // Reconfiguration dynamique du langage
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: langCompRef.current.reconfigure(languageExtension(language)),
    });
  }, [language]);

  // Reconfiguration dynamique lecture seule
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: readOnlyCompRef.current.reconfigure([
        EditorState.readOnly.of(readOnly),
        EditorView.editable.of(!readOnly),
      ]),
    });
  }, [readOnly]);

  // Reconfiguration dynamique des annotations de lignes IA
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: commentsCompRef.current.reconfigure(buildLineCommentExtension(lineComments)),
    });
  }, [lineComments]);

  return <div ref={hostRef} style={{ width: "100%", height: "100%", minHeight }} />;
}
