"use client";

import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Underline from "@tiptap/extension-underline";
import TextAlign from "@tiptap/extension-text-align";
import Placeholder from "@tiptap/extension-placeholder";
import CharacterCount from "@tiptap/extension-character-count";
import Highlight from "@tiptap/extension-highlight";
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Heading1,
  Heading2,
  Heading3,
  Italic,
  List,
  ListOrdered,
  Maximize2,
  Minimize2,
  Minus,
  Quote,
  Redo2,
  Search,
  Sparkles,
  Strikethrough,
  Underline as UnderlineIcon,
  Undo2,
  X,
} from "lucide-react";

import type { WritingChapterStatus } from "@/lib/writing-api";
import type { WritingEditorPrefs } from "@/lib/writing-local-fs";
import styles from "./writing-studio.module.css";

export interface WritingEditorHandle {
  insertTextAtCursor: (text: string, replaceSelection?: boolean) => void;
  focusQuote: (quote: string) => void;
  getSelectedText: () => string;
}

interface WritingEditorProps {
  docKey: string;
  title?: string;
  summary?: string;
  status?: WritingChapterStatus;
  showChapterHeader?: boolean;
  initialHtml: string;
  placeholder?: string;
  prefs: WritingEditorPrefs;
  zenMode: boolean;
  saveState: "saved" | "saving" | "dirty" | "error";
  offlineMode: boolean;
  chapterIndex?: number;
  chaptersCount?: number;
  onPrevChapter?: () => void;
  onNextChapter?: () => void;
  onChangeTitle?: (title: string) => void;
  onChangeSummary?: (summary: string) => void;
  onChangeStatus?: (status: WritingChapterStatus) => void;
  onContentChange: (payload: { json: Record<string, unknown>; html: string; text: string }) => void;
  onToggleZen: () => void;
  onAskSelectionReview?: (excerpt: string) => void;
  onAskSelectionLexicon?: (word: string, mode: "synonyms" | "lexicon") => void;
}

const FONT_STACKS: Record<WritingEditorPrefs["fontFamily"], string> = {
  serif: 'Georgia, "Iowan Old Style", Cambria, "Times New Roman", serif',
  sans: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  mono: 'ui-monospace, SFMono-Regular, "Courier New", monospace',
};

export const WritingEditor = forwardRef<WritingEditorHandle, WritingEditorProps>(function WritingEditor(
  {
    docKey,
    title = "",
    summary = "",
    status = "drafting",
    showChapterHeader = true,
    initialHtml,
    placeholder = "Commence à écrire ici… (100 % sauvegardé en local)",
    prefs,
    zenMode,
    saveState,
    offlineMode,
    chapterIndex,
    chaptersCount,
    onPrevChapter,
    onNextChapter,
    onChangeTitle,
    onChangeSummary,
    onChangeStatus,
    onContentChange,
    onToggleZen,
    onAskSelectionReview,
    onAskSelectionLexicon,
  },
  ref,
) {
  const [selectedText, setSelectedText] = useState("");
  const [showFind, setShowFind] = useState(false);
  const [findTerm, setFindTerm] = useState("");
  const [replaceTerm, setReplaceTerm] = useState("");
  const [findFeedback, setFindFeedback] = useState("");
  const lastDocKeyRef = useRef(docKey);

  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      StarterKit.configure({ heading: { levels: [1, 2, 3] } }),
      Underline,
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      Placeholder.configure({ placeholder }),
      CharacterCount,
      Highlight,
    ],
    content: initialHtml || "",
    onUpdate: ({ editor: ed }) => {
      onContentChange({
        json: ed.getJSON() as Record<string, unknown>,
        html: ed.getHTML(),
        text: ed.getText(),
      });
    },
    onSelectionUpdate: ({ editor: ed }) => {
      const { from, to } = ed.state.selection;
      if (to > from) {
        setSelectedText(ed.state.doc.textBetween(from, to, " ").trim());
      } else {
        setSelectedText("");
      }
    },
  });

  useEffect(() => {
    if (!editor) return;
    if (lastDocKeyRef.current !== docKey) {
      lastDocKeyRef.current = docKey;
      editor.commands.setContent(initialHtml || "", { emitUpdate: false });
      setSelectedText("");
    }
  }, [docKey, initialHtml, editor]);

  useImperativeHandle(
    ref,
    () => ({
      insertTextAtCursor(text: string, replaceSelection = true) {
        if (!editor) return;
        const chain = editor.chain().focus();
        if (replaceSelection) {
          chain.insertContent(text).run();
        } else {
          chain.insertContent(` ${text}`).run();
        }
      },
      focusQuote(quote: string) {
        if (!editor || !quote.trim()) return;
        const needle = quote.trim().toLowerCase();
        let foundPos: { from: number; to: number } | null = null;
        editor.state.doc.descendants((node, pos) => {
          if (foundPos || !node.isText || !node.text) return;
          const idx = node.text.toLowerCase().indexOf(needle.slice(0, 60));
          if (idx >= 0) {
            foundPos = { from: pos + idx, to: pos + idx + Math.min(needle.length, node.text.length - idx) };
          }
        });
        if (foundPos) {
          const { from, to } = foundPos as { from: number; to: number };
          editor.chain().focus().setTextSelection({ from, to }).scrollIntoView().run();
        }
      },
      getSelectedText() {
        return selectedText;
      },
    }),
    [editor, selectedText],
  );

  const words = editor?.storage.characterCount.words() ?? 0;
  const chars = editor?.storage.characterCount.characters() ?? 0;
  const stats = {
    words,
    chars,
    pages: Math.max(1, Math.ceil(words / 250)),
    readMin: Math.max(1, Math.ceil(words / 220)),
  };

  const handleReplaceAll = () => {
    if (!editor || !findTerm.trim()) return;
    const html = editor.getHTML();
    const escaped = findTerm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(escaped, "gi");
    const matches = html.match(regex);
    if (!matches || matches.length === 0) {
      setFindFeedback("Aucune occurrence trouvée.");
      return;
    }
    const nextHtml = html.replace(regex, replaceTerm);
    editor.commands.setContent(nextHtml, { emitUpdate: true });
    setFindFeedback(`${matches.length} occurrence(s) remplacée(s).`);
  };

  return (
    <div className={styles.centerStage}>
      <div className={styles.editorToolbar}>
        <button type="button" className={styles.iconBtn} title="Annuler" onClick={() => editor?.chain().focus().undo().run()} disabled={!editor?.can().undo()}>
          <Undo2 size={15} />
        </button>
        <button type="button" className={styles.iconBtn} title="Rétablir" onClick={() => editor?.chain().focus().redo().run()} disabled={!editor?.can().redo()}>
          <Redo2 size={15} />
        </button>
        <span className={styles.toolDivider} />

        <button
          type="button"
          className={`${styles.iconBtn} ${editor?.isActive("heading", { level: 1 }) ? styles.iconBtnActive : ""}`}
          title="Titre 1"
          onClick={() => editor?.chain().focus().toggleHeading({ level: 1 }).run()}
        >
          <Heading1 size={15} />
        </button>
        <button
          type="button"
          className={`${styles.iconBtn} ${editor?.isActive("heading", { level: 2 }) ? styles.iconBtnActive : ""}`}
          title="Titre 2"
          onClick={() => editor?.chain().focus().toggleHeading({ level: 2 }).run()}
        >
          <Heading2 size={15} />
        </button>
        <button
          type="button"
          className={`${styles.iconBtn} ${editor?.isActive("heading", { level: 3 }) ? styles.iconBtnActive : ""}`}
          title="Titre 3"
          onClick={() => editor?.chain().focus().toggleHeading({ level: 3 }).run()}
        >
          <Heading3 size={15} />
        </button>
        <span className={styles.toolDivider} />

        <button
          type="button"
          className={`${styles.iconBtn} ${editor?.isActive("bold") ? styles.iconBtnActive : ""}`}
          title="Gras"
          onClick={() => editor?.chain().focus().toggleBold().run()}
        >
          <Bold size={15} />
        </button>
        <button
          type="button"
          className={`${styles.iconBtn} ${editor?.isActive("italic") ? styles.iconBtnActive : ""}`}
          title="Italique"
          onClick={() => editor?.chain().focus().toggleItalic().run()}
        >
          <Italic size={15} />
        </button>
        <button
          type="button"
          className={`${styles.iconBtn} ${editor?.isActive("underline") ? styles.iconBtnActive : ""}`}
          title="Souligné"
          onClick={() => editor?.chain().focus().toggleUnderline().run()}
        >
          <UnderlineIcon size={15} />
        </button>
        <button
          type="button"
          className={`${styles.iconBtn} ${editor?.isActive("strike") ? styles.iconBtnActive : ""}`}
          title="Barré"
          onClick={() => editor?.chain().focus().toggleStrike().run()}
        >
          <Strikethrough size={15} />
        </button>
        <span className={styles.toolDivider} />

        <button
          type="button"
          className={`${styles.iconBtn} ${editor?.isActive({ textAlign: "left" }) ? styles.iconBtnActive : ""}`}
          title="Aligner à gauche"
          onClick={() => editor?.chain().focus().setTextAlign("left").run()}
        >
          <AlignLeft size={15} />
        </button>
        <button
          type="button"
          className={`${styles.iconBtn} ${editor?.isActive({ textAlign: "center" }) ? styles.iconBtnActive : ""}`}
          title="Centrer"
          onClick={() => editor?.chain().focus().setTextAlign("center").run()}
        >
          <AlignCenter size={15} />
        </button>
        <button
          type="button"
          className={`${styles.iconBtn} ${editor?.isActive({ textAlign: "right" }) ? styles.iconBtnActive : ""}`}
          title="Aligner à droite"
          onClick={() => editor?.chain().focus().setTextAlign("right").run()}
        >
          <AlignRight size={15} />
        </button>
        <button
          type="button"
          className={`${styles.iconBtn} ${editor?.isActive({ textAlign: "justify" }) ? styles.iconBtnActive : ""}`}
          title="Justifier"
          onClick={() => editor?.chain().focus().setTextAlign("justify").run()}
        >
          <AlignJustify size={15} />
        </button>
        <span className={styles.toolDivider} />

        <button
          type="button"
          className={`${styles.iconBtn} ${editor?.isActive("blockquote") ? styles.iconBtnActive : ""}`}
          title="Citation"
          onClick={() => editor?.chain().focus().toggleBlockquote().run()}
        >
          <Quote size={15} />
        </button>
        <button
          type="button"
          className={`${styles.iconBtn} ${editor?.isActive("bulletList") ? styles.iconBtnActive : ""}`}
          title="Liste à puces"
          onClick={() => editor?.chain().focus().toggleBulletList().run()}
        >
          <List size={15} />
        </button>
        <button
          type="button"
          className={`${styles.iconBtn} ${editor?.isActive("orderedList") ? styles.iconBtnActive : ""}`}
          title="Liste numérotée"
          onClick={() => editor?.chain().focus().toggleOrderedList().run()}
        >
          <ListOrdered size={15} />
        </button>
        <button
          type="button"
          className={styles.iconBtn}
          title="Séparateur de scène (* * *)"
          onClick={() => editor?.chain().focus().setHorizontalRule().run()}
        >
          <Minus size={15} />
        </button>
        <span className={styles.toolDivider} />

        <button
          type="button"
          className={`${styles.iconBtn} ${showFind ? styles.iconBtnActive : ""}`}
          title="Rechercher et remplacer"
          onClick={() => setShowFind((v) => !v)}
        >
          <Search size={15} />
        </button>
        <button
          type="button"
          className={`${styles.iconBtn} ${zenMode ? styles.iconBtnActive : ""}`}
          title={zenMode ? "Quitter le Mode Zen" : "Mode Zen (sans distraction)"}
          onClick={onToggleZen}
        >
          {zenMode ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          <span>{zenMode ? "Quitter Zen" : "Zen"}</span>
        </button>
      </div>

      {showFind && (
        <div className={styles.findBar}>
          <input
            className={styles.input}
            style={{ maxWidth: 180 }}
            placeholder="Rechercher…"
            value={findTerm}
            onChange={(e) => setFindTerm(e.target.value)}
          />
          <input
            className={styles.input}
            style={{ maxWidth: 180 }}
            placeholder="Remplacer par…"
            value={replaceTerm}
            onChange={(e) => setReplaceTerm(e.target.value)}
          />
          <button type="button" className={styles.secondaryBtn} onClick={handleReplaceAll}>
            Tout remplacer
          </button>
          {findFeedback && <span style={{ fontSize: "0.78rem", color: "var(--w-muted)" }}>{findFeedback}</span>}
          <button type="button" className={styles.iconBtn} onClick={() => setShowFind(false)} aria-label="Fermer recherche">
            <X size={14} />
          </button>
        </div>
      )}

      {selectedText && (onAskSelectionReview || onAskSelectionLexicon) && (
        <div className={styles.selectionBar}>
          <span style={{ maxWidth: 320, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            Sélection : « {selectedText} »
          </span>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {onAskSelectionLexicon && (
              <>
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  disabled={offlineMode}
                  onClick={() => onAskSelectionLexicon(selectedText, "synonyms")}
                >
                  <BookOpen size={13} /> Synonymes
                </button>
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  disabled={offlineMode}
                  onClick={() => onAskSelectionLexicon(selectedText, "lexicon")}
                >
                  <Sparkles size={13} /> Champ lexical
                </button>
              </>
            )}
            {onAskSelectionReview && (
              <button
                type="button"
                className={styles.primaryBtn}
                disabled={offlineMode}
                onClick={() => onAskSelectionReview(selectedText)}
              >
                <Sparkles size={13} /> Avis IA sur ce passage
              </button>
            )}
          </div>
        </div>
      )}

      <div className={styles.paperScroll}>
        <div
          className={styles.paperSheet}
          style={{
            fontFamily: FONT_STACKS[prefs.fontFamily],
            fontSize: `${prefs.fontSizePx}px`,
            lineHeight: prefs.lineHeight,
          }}
        >
          {showChapterHeader && (
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <input
                  className={styles.chapterTitleInput}
                  value={title}
                  onChange={(e) => onChangeTitle?.(e.target.value)}
                  placeholder="Titre du chapitre…"
                />
                {onChangeStatus && (
                  <select
                    className={styles.select}
                    style={{ width: "auto", fontSize: "0.78rem" }}
                    value={status}
                    onChange={(e) => onChangeStatus(e.target.value as WritingChapterStatus)}
                  >
                    <option value="planned">À écrire</option>
                    <option value="drafting">Brouillon</option>
                    <option value="revising">Révision</option>
                    <option value="done">Terminé</option>
                  </select>
                )}
              </div>
              <input
                className={styles.chapterSummaryInput}
                value={summary}
                onChange={(e) => onChangeSummary?.(e.target.value)}
                placeholder="Objectif / résumé rapide de ce chapitre (optionnel)…"
              />
            </div>
          )}
          <div className={styles.tiptapHost}>
            <EditorContent editor={editor} />
          </div>
        </div>
      </div>

      <div className={styles.statusBar}>
        <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <span><strong>{stats.words}</strong> mots</span>
          <span>{stats.chars} car.</span>
          <span>~{stats.pages} p.</span>
          <span>~{stats.readMin} min de lecture</span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {typeof chapterIndex === "number" && typeof chaptersCount === "number" && chaptersCount > 1 && (
            <div style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
              <button type="button" className={styles.iconBtn} disabled={chapterIndex <= 0} onClick={onPrevChapter} title="Chapitre précédent">
                <ChevronLeft size={14} /> Préc.
              </button>
              <span>Ch. {chapterIndex + 1}/{chaptersCount}</span>
              <button type="button" className={styles.iconBtn} disabled={chapterIndex >= chaptersCount - 1} onClick={onNextChapter} title="Chapitre suivant">
                Suiv. <ChevronRight size={14} />
              </button>
            </div>
          )}
          <span className={styles.badge}>
            {saveState === "saving"
              ? "Enregistrement…"
              : saveState === "dirty"
                ? "Modifications locales"
                : saveState === "error"
                  ? "Erreur sauvegarde"
                  : "Sauvegardé sur disque"}
          </span>
        </div>
      </div>
    </div>
  );
});
