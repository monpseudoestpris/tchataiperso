"use client";

import { Download, RefreshCw, Sparkles } from "lucide-react";
import { useMemo, useState } from "react";
import { formatBrainHtml, type BrainHtmlTheme } from "@/lib/brain-api";
import { renderLatexInHtml } from "@/lib/brain-html-katex";
import { injectSandboxStorageShim } from "@/lib/code-canvas";
import styles from "./brain-studio.module.css";

export interface BrainNoteWebHtml {
  html: string;
  filename: string;
  title: string;
}

export interface BrainNoteWebPaneProps {
  noteId: string;
  noteWebHtml: BrainNoteWebHtml | null;
  onUpdatedHtml: (next: BrainNoteWebHtml) => void;
  onError: (msg: string) => void;
}

export function BrainNoteWebPane({
  noteId,
  noteWebHtml,
  onUpdatedHtml,
  onError,
}: BrainNoteWebPaneProps) {
  const [webTheme, setWebTheme] = useState<BrainHtmlTheme>("editorial");
  const [webLengthPct, setWebLengthPct] = useState<number>(75);
  const [webIncludeToc, setWebIncludeToc] = useState<boolean>(true);
  const [webIncludeCallouts, setWebIncludeCallouts] = useState<boolean>(true);
  const [busy, setBusy] = useState(false);

  const renderedHtml = useMemo(
    () => (noteWebHtml ? renderLatexInHtml(noteWebHtml.html) : ""),
    [noteWebHtml],
  );

  const handleGenerate = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await formatBrainHtml({
        scope: "note",
        note_id: noteId,
        theme: webTheme,
        length_pct: webLengthPct,
        include_toc: webIncludeToc,
        include_callouts: webIncludeCallouts,
        include_theme_toggle: true,
      });
      onUpdatedHtml({ html: res.html, filename: res.filename, title: res.title });
    } catch (err) {
      onError(err instanceof Error ? err.message : "Échec de la mise en page HTML.");
    } finally {
      setBusy(false);
    }
  };

  const handleDownload = () => {
    if (!noteWebHtml) return;
    const blob = new Blob([renderedHtml || noteWebHtml.html], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = noteWebHtml.filename || "page.html";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className={styles.docStackRoot}>
      <div className={styles.docViewerHeader} style={{ flexWrap: "wrap", gap: 8 }}>
        <div style={{ display: "inline-flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <select
            className={styles.propSelect}
            style={{ width: "auto", fontSize: "0.76rem", padding: "3px 8px" }}
            value={webTheme}
            onChange={(e) => setWebTheme(e.target.value as BrainHtmlTheme)}
            aria-label="Thème de la Page Web"
          >
            <option value="editorial">Thème : Éditorial clair</option>
            <option value="dark">Thème : Sombre moderne</option>
            <option value="sepia">Thème : Papier / Livre</option>
            <option value="magazine">Thème : Magazine couleur</option>
            <option value="minimal">Thème : Minimaliste</option>
          </select>
          <select
            className={styles.propSelect}
            style={{ width: "auto", fontSize: "0.76rem", padding: "3px 8px" }}
            value={webLengthPct}
            onChange={(e) => setWebLengthPct(Number(e.target.value))}
            aria-label="Longueur du contenu Page Web"
          >
            <option value={35}>Longueur : Synthétique (35 %)</option>
            <option value={60}>Longueur : Équilibré (60 %)</option>
            <option value={75}>Longueur : Détaillé (75 %)</option>
            <option value={100}>Longueur : Intégral (100 %)</option>
          </select>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: "0.76rem", cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={webIncludeToc}
              onChange={(e) => setWebIncludeToc(e.target.checked)}
            />
            <span>Sommaire</span>
          </label>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: "0.76rem", cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={webIncludeCallouts}
              onChange={(e) => setWebIncludeCallouts(e.target.checked)}
            />
            <span>Encadrés</span>
          </label>
        </div>
        <div style={{ display: "flex", gap: 6 }}>
          <button
            type="button"
            className={styles.ghostIconBtn}
            style={{ padding: "2px 8px", minHeight: 24 }}
            onClick={() => void handleGenerate()}
            disabled={busy}
          >
            <RefreshCw size={12} aria-hidden="true" />
            <span>{busy ? "Mise en page…" : noteWebHtml ? "Régénérer" : "Générer"}</span>
          </button>
          {noteWebHtml && (
            <button
              type="button"
              className={styles.ghostIconBtn}
              style={{ padding: "2px 8px", minHeight: 24 }}
              onClick={handleDownload}
            >
              <Download size={12} aria-hidden="true" />
              <span>Télécharger .html</span>
            </button>
          )}
        </div>
      </div>
      {busy ? (
        <div className={styles.emptyState}>
          <p className={styles.emptyTitle}>L&apos;agent met en page votre note…</p>
          <p className={styles.emptyDesc}>
            Création du sommaire, des tableaux et rendu des formules LaTeX en cours.
          </p>
        </div>
      ) : noteWebHtml ? (
        <iframe
          title={noteWebHtml.title}
          srcDoc={injectSandboxStorageShim(renderedHtml)}
          sandbox="allow-scripts"
          className={styles.docIframe}
        />
      ) : (
        <div className={styles.emptyState}>
          <button
            type="button"
            className={`${styles.iconBtn} ${styles.iconBtnPrimary}`}
            onClick={() => void handleGenerate()}
          >
            <Sparkles size={14} aria-hidden="true" />
            <span>Générer la Page Web de cette note</span>
          </button>
        </div>
      )}
    </div>
  );
}
