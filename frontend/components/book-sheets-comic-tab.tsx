"use client";

import { useEffect, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  FileDown,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  RefreshCw,
  Sparkles,
  X,
} from "lucide-react";

import {
  downloadBookComicPdf,
  type BookComicAspectRatio,
  type BookComicPresentation,
  type BookComicStyle,
} from "@/lib/books-api";

import styles from "./book-sheets-modal.module.css";

const COMIC_STYLE_OPTIONS: ReadonlyArray<{ id: BookComicStyle; label: string }> = [
  { id: "franco_belge", label: "Ligne claire franco-belge" },
  { id: "moderne", label: "BD moderne expressive" },
  { id: "manga", label: "Manga couleur expressif" },
  { id: "manga_nb", label: "Manga noir & blanc tramé" },
  { id: "aquarelle", label: "Roman graphique aquarelle" },
  { id: "polar_noir", label: "Roman noir clair-obscur" },
  { id: "comics_us", label: "Comics américain dynamique" },
  { id: "ghibli", label: "Animation poétique (style Ghibli)" },
  { id: "gravure_classique", label: "Gravure & livre illustré XIXe" },
  { id: "peinture_huile", label: "BD peinte (couleur directe)" },
  { id: "minimaliste", label: "Roman graphique minimaliste / bichromie" },
  { id: "enfant_conte", label: "Album illustré / Conte" },
];

const COMIC_STEPS = [
  "1. Scénario & bible graphique (Gemini Helium)",
  "2. Relecture & musclage (Agent Relecteur DA)",
  "3. Dessin des planches (Nano Banana 3)",
  "4. Sauvegarde locale",
] as const;

interface BookComicTabProps {
  sheetId: string;
  bookTitle: string;
  comic: BookComicPresentation | null | undefined;
  offline: boolean;
  onGenerateComic: (payload: {
    pages_count: number;
    style: BookComicStyle;
    aspect_ratio: BookComicAspectRatio;
  }) => Promise<void>;
  onRegeneratePage: (pageNumber: number, revisionNote: string) => Promise<void>;
  onRetryFailedPages: () => Promise<void>;
}

export function BookComicTab({
  sheetId,
  bookTitle,
  comic,
  offline,
  onGenerateComic,
  onRegeneratePage,
  onRetryFailedPages,
}: BookComicTabProps) {
  const [pagesCount, setPagesCount] = useState<number>(comic?.pages_total || comic?.pages?.length || 6);
  const [style, setStyle] = useState<BookComicStyle>(comic?.style ?? "franco_belge");
  const [aspectRatio, setAspectRatio] = useState<BookComicAspectRatio>(comic?.aspect_ratio ?? "16:9");
  const [submitting, setSubmitting] = useState(false);
  const [pageIdx, setPageIdx] = useState(0);
  const [fullscreenOpen, setFullscreenOpen] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [revisionNote, setRevisionNote] = useState("");
  const [regeneratingPage, setRegeneratingPage] = useState(false);

  const isServerRunning = comic?.job_status === "running";
  const generating = submitting || isServerRunning;
  const pagesDone = comic?.pages_done ?? 0;
  const pagesTotal = comic?.pages_total ?? pagesCount;
  const pages = comic?.pages ?? [];
  const failedCount = pages.filter((p) => p.status === "error").length;
  const safeIdx = Math.min(pageIdx, Math.max(0, pages.length - 1));
  const activePage = pages[safeIdx] ?? null;

  const currentStepIdx = !generating
    ? 3
    : comic?.job_stage === "storyboard" || pages.length === 0
      ? 0
      : comic?.job_stage === "reviewing"
        ? 1
        : pagesDone < pagesTotal
          ? 2
          : 3;

  useEffect(() => {
    if (pages.length <= 1) return;
    function onKeyDown(evt: KeyboardEvent) {
      const target = evt.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT")) {
        return;
      }
      const { key: pressed } = evt;
      if (pressed === "Escape" && fullscreenOpen) {
        setFullscreenOpen(false);
      } else if (pressed === "ArrowLeft") {
        setPageIdx((prev) => Math.max(0, prev - 1));
      } else if (pressed === "ArrowRight") {
        setPageIdx((prev) => Math.min(pages.length - 1, prev + 1));
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [pages.length, fullscreenOpen]);

  async function handleDownloadPdf() {
    setExportingPdf(true);
    setPdfError(null);
    try {
      await downloadBookComicPdf(sheetId, bookTitle);
    } catch (err) {
      setPdfError(err instanceof Error ? err.message : "Erreur lors de l'export PDF.");
    } finally {
      setExportingPdf(false);
    }
  }

  async function handleGenerate(evt: React.FormEvent) {
    evt.preventDefault();
    setSubmitting(true);
    try {
      await onGenerateComic({ pages_count: pagesCount, style, aspect_ratio: aspectRatio });
      setPageIdx(0);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRegenCurrentPage() {
    if (!activePage) return;
    setRegeneratingPage(true);
    try {
      await onRegeneratePage(activePage.page_number, revisionNote.trim());
      setRevisionNote("");
    } finally {
      setRegeneratingPage(false);
    }
  }

  return (
    <>
      <form className={styles.card} onSubmit={(e) => void handleGenerate(e)}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <h3 className={styles.cardTitle}>
            <ImageIcon size={17} />
            Présentation en Bande Dessinée (Nano Banana 3)
          </h3>
          <span className={`${styles.badge} ${styles.badgeAccent}`}>Bulles FR · Stocké en local</span>
        </div>
        <p className={styles.muted} style={{ margin: 0 }}>
          Raconte l&apos;histoire complète de « {bookTitle} » planche par planche avec des bulles de dialogue et cartouches narratifs en français. Une fois générée, toute la BD reste consultable 100 % hors-ligne.
        </p>

        <div className={styles.formGrid}>
          <label className={styles.field}>
            <span className={styles.label}>Nombre de planches : {pagesCount}</span>
            <input
              type="range"
              min={3}
              max={12}
              value={pagesCount}
              onChange={(e) => setPagesCount(Number(e.target.value))}
            />
          </label>
          <label className={styles.field}>
            <span className={styles.label}>Style graphique BD</span>
            <select
              className={styles.select}
              value={style}
              onChange={(e) => setStyle(e.target.value as BookComicStyle)}
            >
              {COMIC_STYLE_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>{opt.label}</option>
              ))}
            </select>
          </label>
          <label className={styles.field}>
            <span className={styles.label}>Format de présentation</span>
            <select
              className={styles.select}
              value={aspectRatio}
              onChange={(e) => setAspectRatio(e.target.value as BookComicAspectRatio)}
            >
              <option value="16:9">16:9 — Diaporama BD grand écran (3 cases/page)</option>
              <option value="3:4">3:4 — Album BD vertical (4 cases/page)</option>
            </select>
          </label>
        </div>

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, flexWrap: "wrap" }}>
          {failedCount > 0 && !generating && (
            <button
              type="button"
              className={styles.iconBtn}
              disabled={offline}
              onClick={() => void onRetryFailedPages()}
            >
              <RefreshCw size={14} />
              Réessayer les {failedCount} planche{failedCount > 1 ? "s" : ""} en échec
            </button>
          )}
          <button type="submit" className={styles.primaryBtn} disabled={offline || generating}>
            {generating ? <Loader2 size={15} className={styles.spin} /> : <Sparkles size={15} />}
            {generating
              ? `Dessin en arrière-plan (${pagesDone}/${pagesTotal})…`
              : pages.length > 0
                ? "Régénérer toute la BD (Nano Banana 3)"
                : "Générer la BD (Nano Banana 3)"}
          </button>
        </div>

        {comic?.job_status === "error" && comic.job_error && (
          <div className={styles.bannerError}>{comic.job_error}</div>
        )}

        {generating && (
          <div className={styles.loadingPanel} role="status" aria-live="polite">
            <div className={styles.loadingHeader}>
              <Loader2 size={16} className={styles.spin} />
              <span>
                {comic?.job_stage?.startsWith("regen_page_")
                  ? "Retouche de la planche en arrière-plan avec Nano Banana 3…"
                  : comic?.job_stage === "storyboard" || pages.length === 0
                    ? `Écriture du storyboard BD (${pagesTotal} planches) avec Gemini Helium…`
                    : comic?.job_stage === "reviewing"
                      ? "Relecture et musclage du storyboard par l'Agent Directeur Artistique…"
                      : `Dessin des planches avec Nano Banana 3 : ${pagesDone} / ${pagesTotal} terminée(s) — vous pouvez changer d'onglet sans rien perdre !`}
              </span>
            </div>
            <div className={styles.progressTrack}>
              <div className={styles.progressBar} />
            </div>
            <div className={styles.loadingSteps}>
              {COMIC_STEPS.map((label, idx) => (
                <span
                  key={label}
                  className={`${styles.loadingStep} ${idx <= currentStepIdx ? styles.loadingStepActive : ""}`}
                >
                  {label}
                </span>
              ))}
            </div>
          </div>
        )}
      </form>

      {activePage && (
        <section className={styles.card}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span className={`${styles.badge} ${styles.badgeAccent}`}>
                Planche {activePage.page_number} / {pages.length}
              </span>
              <strong>{activePage.title}</strong>
              {activePage.chapter_ref && <span className={styles.badge}>{activePage.chapter_ref}</span>}
            </div>
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <button
                type="button"
                className={styles.iconBtn}
                disabled={safeIdx === 0}
                onClick={() => setPageIdx((i) => Math.max(0, i - 1))}
              >
                <ChevronLeft size={15} />
                Précédente
              </button>
              <button
                type="button"
                className={styles.iconBtn}
                disabled={safeIdx >= pages.length - 1}
                onClick={() => setPageIdx((i) => Math.min(pages.length - 1, i + 1))}
              >
                Suivante
                <ChevronRight size={15} />
              </button>
              {activePage.image_url && (
                <button
                  type="button"
                  className={styles.iconBtn}
                  title="Afficher la planche en plein écran (←/→ pour naviguer, Échap pour fermer)"
                  onClick={() => setFullscreenOpen(true)}
                >
                  <Maximize2 size={14} />
                  Plein écran
                </button>
              )}
              <button
                type="button"
                className={styles.primaryBtn}
                disabled={exportingPdf}
                title="Télécharger toutes les planches de la BD en un seul PDF (100 % hors-ligne)"
                onClick={() => void handleDownloadPdf()}
              >
                {exportingPdf ? <Loader2 size={14} className={styles.spin} /> : <FileDown size={14} />}
                {exportingPdf ? "PDF…" : "Télécharger PDF"}
              </button>
              {activePage.image_url && (
                <a
                  href={activePage.image_url}
                  download={`bd-planche-${activePage.page_number}.png`}
                  className={styles.iconBtn}
                  title="Télécharger cette planche en PNG"
                  style={{ textDecoration: "none" }}
                >
                  <Download size={14} />
                </a>
              )}
            </div>
          </div>

          {pdfError && <div className={styles.bannerError}>{pdfError}</div>}

          {activePage.image_url ? (
            <div style={{ display: "flex", justifyContent: "center", background: "var(--bg-canvas)", borderRadius: 12, padding: 8, border: "1px solid var(--border-subtle)" }}>
              <img
                src={activePage.image_url}
                alt={`Planche BD ${activePage.page_number} — ${activePage.title}`}
                title="Cliquer pour afficher en plein écran"
                onClick={() => setFullscreenOpen(true)}
                style={{
                  maxWidth: "100%",
                  maxHeight: comic?.aspect_ratio === "3:4" ? 680 : 540,
                  borderRadius: 8,
                  objectFit: "contain",
                  cursor: "zoom-in",
                }}
              />
            </div>
          ) : (
            <div className={styles.bannerError}>
              {activePage.error || "Cette planche n'a pas encore pu être rendue. Cliquez sur « Régénérer cette planche »."}
            </div>
          )}

          {/* Miniatures de navigation */}
          <div className={styles.chipRow}>
            {pages.map((pg, idx) => (
              <button
                key={pg.page_number}
                type="button"
                className={`${styles.chip} ${idx === safeIdx ? styles.chipActive : ""}`}
                onClick={() => setPageIdx(idx)}
              >
                Planche {pg.page_number}
              </button>
            ))}
          </div>

          {/* Retouche / régénération d'une seule planche */}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <input
              className={styles.input}
              style={{ flex: "1 1 240px" }}
              value={revisionNote}
              onChange={(e) => setRevisionNote(e.target.value)}
              placeholder="Consigne de retouche pour cette planche (optionnel : ex. bulles plus grandes, décor plus sombre)…"
            />
            <button
              type="button"
              className={styles.iconBtn}
              disabled={offline || regeneratingPage}
              onClick={() => void handleRegenCurrentPage()}
            >
              {regeneratingPage ? <Loader2 size={14} className={styles.spin} /> : <RefreshCw size={14} />}
              {regeneratingPage ? "Retouche…" : "Régénérer cette planche"}
            </button>
          </div>

          {/* Script des bulles & cartouche narratif */}
          <details className={styles.card}>
            <summary style={{ cursor: "pointer", fontWeight: 650, fontSize: "0.86rem" }}>
              Script des bulles & cartouches (Planche {activePage.page_number})
            </summary>
            <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 8 }}>
              {activePage.narration_caption && (
                <div className={styles.quoteBox}>
                  <strong>Cartouche :</strong> {activePage.narration_caption}
                </div>
              )}
              {activePage.panels.map((p, idx) => (
                <div key={idx} style={{ fontSize: "0.84rem" }}>
                  <strong>Case {idx + 1} ({p.shot}) :</strong> {p.scene}
                  {p.bubble && (
                    <div style={{ marginTop: 2 }}>
                      <em>{p.speaker ? `${p.speaker} : ` : ""}« {p.bubble} »</em>
                    </div>
                  )}
                </div>
              ))}
              {comic?.visual_bible && (
                <p className={styles.muted} style={{ margin: "6px 0 0" }}>
                  <strong>Bible graphique constante :</strong> {comic.visual_bible}
                </p>
              )}
              {comic?.review_notes && comic.review_notes.length > 0 && (
                <div style={{ marginTop: 6 }}>
                  <strong style={{ fontSize: "0.82rem" }}>Notes de l&apos;Agent Relecteur DA :</strong>
                  <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
                    {comic.review_notes.map((note, idx) => (
                      <li key={idx} className={styles.muted}>{note}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </details>
        </section>
      )}

      {fullscreenOpen && activePage?.image_url && (
        <div
          className={styles.comicLightbox}
          role="dialog"
          aria-modal="true"
          aria-label={`Planche BD ${activePage.page_number} en plein écran`}
          onClick={(evt) => {
            if (evt.target === evt.currentTarget) setFullscreenOpen(false);
          }}
        >
          <div className={styles.comicLightboxBar}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <span className={`${styles.badge} ${styles.badgeAccent}`}>
                Planche {activePage.page_number} / {pages.length}
              </span>
              <strong>{activePage.title}</strong>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <button
                type="button"
                className={styles.comicLightboxBtn}
                disabled={safeIdx === 0}
                onClick={() => setPageIdx((i) => Math.max(0, i - 1))}
              >
                <ChevronLeft size={16} />
                Précédente
              </button>
              <button
                type="button"
                className={styles.comicLightboxBtn}
                disabled={safeIdx >= pages.length - 1}
                onClick={() => setPageIdx((i) => Math.min(pages.length - 1, i + 1))}
              >
                Suivante
                <ChevronRight size={16} />
              </button>
              <button
                type="button"
                className={styles.comicLightboxBtn}
                disabled={exportingPdf}
                onClick={() => void handleDownloadPdf()}
              >
                <FileDown size={15} />
                PDF
              </button>
              <button
                type="button"
                className={styles.comicLightboxBtn}
                title="Fermer (Échap)"
                onClick={() => setFullscreenOpen(false)}
              >
                <X size={16} />
                Fermer
              </button>
            </div>
          </div>
          <div
            className={styles.comicLightboxStage}
            onClick={(evt) => {
              if (evt.target === evt.currentTarget) setFullscreenOpen(false);
            }}
          >
            <img
              src={activePage.image_url}
              alt={`Planche BD ${activePage.page_number} — ${activePage.title}`}
              className={styles.comicLightboxImg}
            />
          </div>
        </div>
      )}
    </>
  );
}
