"use client";

import React, { useRef, useState } from "react";
import {
  Bold,
  Check,
  Columns2,
  Eye,
  Heading2,
  History,
  List,
  PenLine,
  Quote,
  RotateCcw,
  Sigma,
  Sparkles,
  X,
} from "lucide-react";
import { RichMarkdownMath } from "./RichMarkdownMath";
import editorStyles from "./HybridCourseEditor.module.css";
import styles from "./StudioShell.module.css";

export interface AiNoteSuggestion {
  id: string;
  kind: "completion" | "structure" | "formula_or_grammar";
  title: string;
  suggested_markdown: string;
  source_anchor: string | null;
}

interface RevisionSummary {
  revision_number: number;
  change_reason: string;
  created_at: string;
  char_length: number;
}

type EditorViewMode = "split" | "edit" | "preview";

export interface HybridCourseEditorProps {
  courseId: string;
  markdown: string;
  onChangeMarkdown: (nextMd: string, reason?: string) => void;
  onRestoredFromServer: (nextMd: string, nextHtml: string) => void;
  onError: (msg: string) => void;
}

export function HybridCourseEditor({
  courseId,
  markdown,
  onChangeMarkdown,
  onRestoredFromServer,
  onError,
}: HybridCourseEditorProps) {
  const [suggestions, setSuggestions] = useState<AiNoteSuggestion[]>([]);
  const [loadingSug, setLoadingSug] = useState(false);
  const [revisions, setRevisions] = useState<RevisionSummary[] | null>(null);
  const [viewMode, setViewMode] = useState<EditorViewMode>("split");
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const lineCount = markdown ? markdown.split(/\r?\n/).length : 0;
  const wordCount = markdown.trim() ? markdown.trim().split(/\s+/).length : 0;

  function insertSnippet(snippet: string) {
    const el = textareaRef.current;
    if (el && viewMode !== "preview") {
      const start = el.selectionStart ?? markdown.length;
      const end = el.selectionEnd ?? markdown.length;
      const before = markdown.slice(0, start);
      const after = markdown.slice(end);
      const prefix = before.length > 0 && !before.endsWith("\n") ? "\n\n" : "";
      const next = `${before}${prefix}${snippet}${after}`;
      onChangeMarkdown(next, "toolbar_insert");
      requestAnimationFrame(() => {
        el.focus();
        const nextPos = start + prefix.length + snippet.length;
        el.setSelectionRange(nextPos, nextPos);
      });
      return;
    }
    const separator = markdown.endsWith("\n") || markdown.length === 0 ? "" : "\n\n";
    onChangeMarkdown(`${markdown}${separator}${snippet}`, "toolbar_insert");
  }

  async function requestAiSuggestions() {
    if (loadingSug) {
      return;
    }
    setLoadingSug(true);
    try {
      const resp = await fetch(`/api/flashback/courses/${courseId}/ai-suggestions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ draft_markdown: markdown }),
      });
      if (!resp.ok) {
        throw new Error(`Suggestions IA indisponibles (HTTP ${resp.status}).`);
      }
      const data = (await resp.json()) as { suggestions?: AiNoteSuggestion[] };
      setSuggestions(data.suggestions ?? []);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Erreur lors de l'analyse IA.");
    } finally {
      setLoadingSug(false);
    }
  }

  function acceptSuggestion(sug: AiNoteSuggestion) {
    onChangeMarkdown(`${markdown}\n\n${sug.suggested_markdown.trim()}`, "ai_suggestion_accepted");
    setSuggestions((prev) => prev.filter((item) => item.id !== sug.id));
  }

  async function toggleRevisionsDrawer() {
    if (revisions !== null) {
      setRevisions(null);
      return;
    }
    try {
      const resp = await fetch(`/api/flashback/courses/${courseId}/revisions`);
      if (!resp.ok) {
        throw new Error("Impossible de lire l'historique des révisions.");
      }
      const data = (await resp.json()) as { revisions?: RevisionSummary[] };
      setRevisions(data.revisions ?? []);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Erreur historique.");
    }
  }

  async function handleRestoreRevision(revNumber: number) {
    try {
      const resp = await fetch(`/api/flashback/courses/${courseId}/revisions/${revNumber}/restore`, {
        method: "POST",
      });
      if (!resp.ok) {
        throw new Error(`Restauration #${revNumber} refusée.`);
      }
      const data = (await resp.json()) as { ocr_markdown: string; styled_html: string };
      onRestoredFromServer(data.ocr_markdown, data.styled_html);
      setRevisions(null);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Échec de restauration.");
    }
  }

  return (
    <div className={editorStyles.root}>
      {/* Barre d'outils unifiée : formatage, mode d'affichage, IA & historique */}
      <div className={editorStyles.toolbar}>
        <div className={editorStyles.toolGroup}>
          <button
            type="button"
            className={editorStyles.toolBtn}
            onClick={() => insertSnippet("## Nouvelle section")}
            title="Insérer un titre de section"
          >
            <Heading2 size={14} strokeWidth={1.9} aria-hidden="true" />
            Titre
          </button>
          <button
            type="button"
            className={editorStyles.toolBtn}
            onClick={() => insertSnippet("**Texte important**")}
            title="Insérer du texte en gras"
          >
            <Bold size={14} strokeWidth={1.9} aria-hidden="true" />
            Gras
          </button>
          <button
            type="button"
            className={editorStyles.toolBtn}
            onClick={() => insertSnippet("> Définition : ")}
            title="Insérer un encadré de définition"
          >
            <Quote size={14} strokeWidth={1.9} aria-hidden="true" />
            Encadré
          </button>
          <button
            type="button"
            className={editorStyles.toolBtn}
            onClick={() => insertSnippet("$$\\overrightarrow{AB} = \\overrightarrow{CD}$$")}
            title="Insérer une formule LaTeX centrée"
          >
            <Sigma size={14} strokeWidth={1.9} aria-hidden="true" />
            LaTeX
          </button>
          <button
            type="button"
            className={editorStyles.toolBtn}
            onClick={() => insertSnippet("- Point clé 1\n- Point clé 2")}
            title="Insérer une liste à puces"
          >
            <List size={14} strokeWidth={1.9} aria-hidden="true" />
            Liste
          </button>
        </div>

        <div className={editorStyles.segmented} role="group" aria-label="Disposition de l'éditeur">
          <button
            type="button"
            className={`${editorStyles.segBtn} ${viewMode === "split" ? editorStyles.segBtnActive : ""}`}
            onClick={() => setViewMode("split")}
          >
            <Columns2 size={13} strokeWidth={1.9} aria-hidden="true" />
            Côte-à-côte
          </button>
          <button
            type="button"
            className={`${editorStyles.segBtn} ${viewMode === "edit" ? editorStyles.segBtnActive : ""}`}
            onClick={() => setViewMode("edit")}
          >
            <PenLine size={13} strokeWidth={1.9} aria-hidden="true" />
            Éditeur
          </button>
          <button
            type="button"
            className={`${editorStyles.segBtn} ${viewMode === "preview" ? editorStyles.segBtnActive : ""}`}
            onClick={() => setViewMode("preview")}
          >
            <Eye size={13} strokeWidth={1.9} aria-hidden="true" />
            Aperçu
          </button>
        </div>

        <div className={editorStyles.toolGroup}>
          <button
            type="button"
            className={styles.btnPrimary}
            onClick={() => void requestAiSuggestions()}
            disabled={loadingSug}
          >
            <Sparkles size={14} strokeWidth={1.8} aria-hidden="true" />
            {loadingSug ? "Analyse..." : "Compléter (IA)"}
          </button>
          <button
            type="button"
            className={editorStyles.toolBtn}
            onClick={() => void toggleRevisionsDrawer()}
            title="Afficher l'historique des révisions"
          >
            <History size={14} strokeWidth={1.9} aria-hidden="true" />
            Versions
          </button>
        </div>
      </div>

      {/* Suggestions IA non-destructives */}
      {suggestions.length > 0 && (
        <section className={editorStyles.suggestionsBox} aria-label="Suggestions IA non-destructives">
          <strong>Suggestions issues des sources du thème (validation 1 clic) :</strong>
          {suggestions.map((s) => (
            <div key={s.id} className={editorStyles.suggestionCard}>
              <div className={styles.sectionHeader}>
                <strong>{s.title}</strong>
                <div className={styles.topbarActions}>
                  <button
                    type="button"
                    className={styles.btnPrimary}
                    onClick={() => acceptSuggestion(s)}
                  >
                    <Check size={14} strokeWidth={1.75} aria-hidden="true" />
                    Insérer
                  </button>
                  <button
                    type="button"
                    className={styles.btnGhost}
                    onClick={() =>
                      setSuggestions((prev) => prev.filter((item) => item.id !== s.id))
                    }
                    aria-label="Ignorer la suggestion"
                  >
                    <X size={14} strokeWidth={1.75} aria-hidden="true" />
                  </button>
                </div>
              </div>
              <RichMarkdownMath markdown={s.suggested_markdown.trim()} compact />
            </div>
          ))}
        </section>
      )}

      {/* Tiroir d'historique des révisions immuables */}
      {revisions !== null && (
        <section className={editorStyles.drawer}>
          <strong>Historique des révisions sauvegardées :</strong>
          {revisions.length === 0 ? (
            <p style={{ margin: 0 }}>Aucune révision serveur enregistrée pour le moment.</p>
          ) : (
            <ul className={styles.subjectList}>
              {revisions.map((r) => (
                <li key={r.revision_number} className={styles.subjectPill}>
                  <span className="tabular-nums">
                    v{r.revision_number} · {r.change_reason} ({r.char_length} car.)
                  </span>
                  <button
                    type="button"
                    className={styles.btnSecondary}
                    onClick={() => void handleRestoreRevision(r.revision_number)}
                  >
                    <RotateCcw size={14} strokeWidth={1.75} aria-hidden="true" />
                    Restaurer
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* Atelier unifié Éditeur + Aperçu en direct */}
      <div
        className={`${editorStyles.workbench} ${
          viewMode !== "split" ? editorStyles.workbenchSingle : ""
        }`}
      >
        {viewMode !== "preview" && (
          <div className={`${editorStyles.pane} ${editorStyles.paneEditor}`}>
            <div className={editorStyles.paneHeader}>
              <span>Source Markdown &amp; LaTeX</span>
              <span className={editorStyles.paneMeta}>
                {wordCount} mots · {lineCount} lignes
              </span>
            </div>
            <textarea
              ref={textareaRef}
              className={editorStyles.textarea}
              value={markdown}
              onChange={(e) => onChangeMarkdown(e.target.value, "user_edit")}
              placeholder="Saisis ou modifie le texte OCR en Markdown et LaTeX ($...$, $$...$$)..."
              aria-label="Éditeur hybride Markdown et LaTeX"
              spellCheck={false}
            />
          </div>
        )}

        {viewMode !== "edit" && (
          <div className={editorStyles.pane}>
            <div className={editorStyles.paneHeader}>
              <span>Aperçu rendu (LaTeX &amp; Schémas)</span>
              <span className={editorStyles.paneMeta}>KaTeX temps réel</span>
            </div>
            <div
              className={editorStyles.previewBody}
              aria-label="Aperçu structuré et formules mathématiques"
            >
              <RichMarkdownMath markdown={markdown} compact />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
