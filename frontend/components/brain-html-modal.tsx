"use client";

import { Download, Globe, RefreshCw, Sparkles, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { fetchBrainNoteHtml, formatBrainHtml, type BrainHtmlExportResult, type BrainHtmlTheme } from "@/lib/brain-api";
import { renderLatexInHtml } from "@/lib/brain-html-katex";
import { injectSandboxStorageShim } from "@/lib/code-canvas";
import styles from "./brain-studio.module.css";

export interface BrainHtmlModalProps {
  open: boolean;
  activeNoteId: string | null;
  activeNoteTitle: string;
  activeFolder: string;
  initialScope?: "note" | "folder" | "all";
  onClose: () => void;
}

export function BrainHtmlModal({
  open,
  activeNoteId,
  activeNoteTitle,
  activeFolder,
  initialScope = "note",
  onClose,
}: BrainHtmlModalProps) {
  const [scope, setScope] = useState<"note" | "folder" | "all">(initialScope);
  const [theme, setTheme] = useState<BrainHtmlTheme>("editorial");
  const [lengthPct, setLengthPct] = useState<number>(75);
  const [includeToc, setIncludeToc] = useState<boolean>(true);
  const [includeCallouts, setIncludeCallouts] = useState<boolean>(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BrainHtmlExportResult | null>(null);

  useEffect(() => {
    if (!open || scope !== "note" || !activeNoteId) return;
    const controller = new AbortController();
    fetchBrainNoteHtml(activeNoteId, controller.signal)
      .then((saved) => {
        if (controller.signal.aborted) return;
        if (saved.exists && saved.html) {
          setResult({
            title: saved.title || activeNoteTitle || "Page HTML",
            filename: saved.filename || "page.html",
            rel_path: saved.rel_path || "",
            html: saved.html,
            ai_used: false,
            notes_count: 1,
          });
        }
      })
      .catch(() => {
        // aucune page sauvegardée : l'utilisateur peut générer à la demande
      });
    return () => controller.abort();
  }, [open, scope, activeNoteId, activeNoteTitle]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const renderedHtml = useMemo(() => (result ? renderLatexInHtml(result.html) : ""), [result]);

  if (!open) return null;

  const handleGenerate = async (targetScope: "note" | "folder" | "all" = scope) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await formatBrainHtml({
        scope: targetScope,
        note_id: targetScope === "note" ? activeNoteId : null,
        folder: targetScope === "folder" ? activeFolder : "",
        theme,
        length_pct: lengthPct,
        include_toc: includeToc,
        include_callouts: includeCallouts,
        include_theme_toggle: true,
      });
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Échec de la génération HTML.");
    } finally {
      setBusy(false);
    }
  };

  const handleDownload = () => {
    if (!result) return;
    const blob = new Blob([renderedHtml || result.html], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = result.filename || "page.html";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className={styles.modalBackdrop} onClick={onClose} style={{ padding: "4vh 16px" }}>
      <div
        className={styles.htmlModal}
        role="dialog"
        aria-modal="true"
        aria-label="Reformater en page HTML"
        onClick={(e) => e.stopPropagation()}
      >
        <div className={styles.modalHeader}>
          <span className={styles.modalTitle}>
            <Globe size={16} className={styles.inboxIcon} aria-hidden="true" />
            Mise en page HTML éditoriale
          </span>
          <button type="button" className={styles.ghostIconBtn} onClick={onClose} aria-label="Fermer">
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <div className={styles.hwToolbar}>
          <div className={styles.docModeSwitch} role="group" aria-label="Périmètre du reformatage">
            {activeNoteId && (
              <button
                type="button"
                className={`${styles.docModeBtn} ${scope === "note" ? styles.docModeBtnActive : ""}`}
                onClick={() => setScope("note")}
              >
                Cette note ({activeNoteTitle.slice(0, 22)})
              </button>
            )}
            {activeFolder && (
              <button
                type="button"
                className={`${styles.docModeBtn} ${scope === "folder" ? styles.docModeBtnActive : ""}`}
                onClick={() => setScope("folder")}
              >
                Dossier « {activeFolder} »
              </button>
            )}
            <button
              type="button"
              className={`${styles.docModeBtn} ${scope === "all" ? styles.docModeBtnActive : ""}`}
              onClick={() => setScope("all")}
            >
              Tout le coffre
            </button>
          </div>

          <select
            className={styles.propSelect}
            style={{ width: "auto", fontSize: "0.78rem", padding: "4px 8px" }}
            value={theme}
            onChange={(e) => setTheme(e.target.value as BrainHtmlTheme)}
            aria-label="Thème visuel HTML"
          >
            <option value="editorial">Éditorial clair</option>
            <option value="dark">Sombre moderne</option>
            <option value="sepia">Papier / Livre</option>
            <option value="magazine">Magazine couleur</option>
            <option value="minimal">Minimaliste</option>
          </select>

          <select
            className={styles.propSelect}
            style={{ width: "auto", fontSize: "0.78rem", padding: "4px 8px" }}
            value={lengthPct}
            onChange={(e) => setLengthPct(Number(e.target.value))}
            aria-label="Longueur du contenu HTML"
          >
            <option value={35}>Synthétique (35 %)</option>
            <option value={60}>Équilibré (60 %)</option>
            <option value={75}>Détaillé (75 %)</option>
            <option value={100}>Intégral (100 %)</option>
          </select>

          <label style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: "0.78rem", cursor: "pointer" }}>
            <input type="checkbox" checked={includeToc} onChange={(e) => setIncludeToc(e.target.checked)} />
            <span>Sommaire</span>
          </label>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: "0.78rem", cursor: "pointer" }}>
            <input type="checkbox" checked={includeCallouts} onChange={(e) => setIncludeCallouts(e.target.checked)} />
            <span>Encadrés</span>
          </label>

          <button
            type="button"
            className={`${styles.iconBtn} ${styles.iconBtnPrimary}`}
            onClick={() => void handleGenerate(scope)}
            disabled={busy}
          >
            {result ? <RefreshCw size={14} aria-hidden="true" /> : <Sparkles size={14} aria-hidden="true" />}
            <span>{busy ? "L'agent met en page…" : result ? "Régénérer" : "Générer la page HTML"}</span>
          </button>

          {result && (
            <button type="button" className={styles.iconBtn} onClick={handleDownload}>
              <Download size={14} aria-hidden="true" />
              <span>Télécharger .html</span>
            </button>
          )}
        </div>

        {error && <div className={styles.modalError}>{error}</div>}

        <div className={styles.htmlPreviewBox}>
          {busy ? (
            <div className={styles.emptyState}>
              <p className={styles.emptyTitle}>L&apos;agent parcourt vos notes…</p>
              <p className={styles.emptyDesc}>
                Structuration du sommaire, mise en page éditoriale, tableaux et formules en cours.
              </p>
            </div>
          ) : result ? (
            <iframe
              title={result.title}
              srcDoc={injectSandboxStorageShim(renderedHtml)}
              sandbox="allow-scripts"
              className={styles.docIframe}
            />
          ) : (
            <div className={styles.emptyState}>
              <p className={styles.emptyTitle}>Prêt à mettre en page</p>
              <p className={styles.emptyDesc}>
                Choisissez le périmètre ci-dessus (cette note, le dossier ou tout votre coffre) puis cliquez sur{" "}
                <strong>Générer la page HTML</strong>. Le fichier est aussi sauvegardé dans <code>exports/</code>.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
