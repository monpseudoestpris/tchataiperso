"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen,
  Compass,
  Download,
  HardDriveDownload,
  Loader2,
  Maximize2,
  Minimize2,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";

import { AiPremiumToggle } from "@/components/ai-premium-toggle";
import {
  addBookWishlistItem,
  addManualBookSource,
  collectBookSources,
  createBookFlashcard,
  createManualBookSheet,
  deleteBookFlashcard,
  deleteBookSheet,
  deleteBookSource,
  discoverBooks,
  downloadBooksBackupJson,
  evaluateBookSourcesFormat,
  generateBookComic,
  generateBookSheet,
  generateBookSheetFromSources,
  getBooksBackupStatus,
  getBookSheet,
  getBookTasteProfile,
  importBooksBackupJson,
  listBookSheets,
  lookupBookReviews,
  probeBookCoverage,
  recordBookQuizResult,
  refreshBookSheetWeb,
  refreshBookSources,
  regenerateBookComicPage,
  regenerateBookPurpose,
  regenerateBookRevision,
  regenerateBookSummary,
  removeBookWishlistItem,
  restoreLocalBooksBackup,
  retryFailedBookComicPages,
  reviewBookFlashcard,
  toggleBookSource,
  updateBookFlashcard,
  updateBookSheet,
  updateBookTasteProfile,
  type BookPreferredLength,
  type BookProbeResult,
  type BooksBackupStatus,
  type BookSheetDetail,
  type BookSheetSummary,
  type BookStudyLevel,
  type BookSummaryMode,
  type BookTasteProfile,
} from "@/lib/books-api";
import { saveCachedBookList, saveCachedBookSheet } from "@/lib/books-offline-cache";
import {
  buildBookSheetMarkdownExport,
  STUDY_LEVEL_OPTIONS,
  studyLevelLabel,
} from "@/lib/books-helpers";
import { useOfflineMode } from "@/lib/offline-mode";

import { BookComicTab } from "./book-sheets-comic-tab";
import {
  BookCharactersPlacesTab,
  BookFrenchStudiesTab,
  BookPlotsCritiquesTab,
  BookPurposeTab,
  BookSummaryTab,
} from "./book-sheets-content-tabs";
import { BookDiscoverTab } from "./book-sheets-discover-tab";
import { BookFlashcardsTab } from "./book-sheets-flashcards-tab";
import { BookNotesTab } from "./book-sheets-notes-tab";
import { BookQuizTab } from "./book-sheets-quiz-tab";
import { BookSourcesTab } from "./book-sheets-sources-tab";
import { BookTutorsTab } from "./book-sheets-tutors-tab";
import styles from "./book-sheets-modal.module.css";

export type BookSheetTabId =
  | "sources"
  | "purpose"
  | "summary"
  | "comic"
  | "characters_places"
  | "plots_critiques"
  | "french_studies"
  | "revision"
  | "tutors"
  | "notes";

export interface BookSheetsModalProps {
  open: boolean;
  onClose?: () => void;
  standalone?: boolean;
  initialPrompt?: string | null;
  initialTab?: string | null;
}

export function BookSheetsModal({
  open,
  onClose,
  standalone = false,
  initialPrompt = null,
  initialTab = null,
}: BookSheetsModalProps) {
  const { isOffline: offline } = useOfflineMode();
  const [fullscreen, setFullscreen] = useState(false);
  const [viewMode, setViewMode] = useState<"sheets" | "discover">(
    initialTab === "discover" ? "discover" : "sheets",
  );
  const [activeTab, setActiveTab] = useState<BookSheetTabId>(
    initialTab === "tutors" ? "tutors" : "summary",
  );
  const [revisionSubTab, setRevisionSubTab] = useState<"flashcards" | "quiz">("flashcards");

  const [sheets, setSheets] = useState<BookSheetSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loadedSheet, setLoadedSheet] = useState<BookSheetDetail | null>(null);
  const [tasteProfile, setTasteProfile] = useState<BookTasteProfile | null>(null);
  const [searchQuery, setSearchQuery] = useState("");

  const [showCreateForm, setShowCreateForm] = useState(() => Boolean(initialPrompt?.trim()));
  const [formTitle, setFormTitle] = useState(() => initialPrompt?.trim() ?? "");
  const [formAuthor, setFormAuthor] = useState("");
  const [formLevel, setFormLevel] = useState<BookStudyLevel>("lycee");
  const [formSummaryMode, setFormSummaryMode] = useState<BookSummaryMode>("pages");
  const [formSummaryPages, setFormSummaryPages] = useState<number>(3);
  const [formManualOverview, setFormManualOverview] = useState("");
  const [backupStatus, setBackupStatus] = useState<BooksBackupStatus | null>(null);
  const [infoNotice, setInfoNotice] = useState<string | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const [loadingList, setLoadingList] = useState(true);
  const [probing, setProbing] = useState(false);
  const [probeResult, setProbeResult] = useState<BookProbeResult | null>(null);
  const [generating, setGenerating] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const [refreshingWeb, setRefreshingWeb] = useState(false);
  const [refreshNotice, setRefreshNotice] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open && !standalone) return;
    let cancelled = false;
    void Promise.all([
      listBookSheets(),
      getBookTasteProfile(),
      getBooksBackupStatus().catch(() => null),
    ])
      .then(([items, profile, bStatus]) => {
        if (cancelled) return;
        setSheets(items);
        setTasteProfile(profile);
        setBackupStatus(bStatus);
        setSelectedId((prev) => {
          if (prev && items.some((i) => i.id === prev)) return prev;
          return items[0]?.id ?? null;
        });
      })
      .catch((err) => {
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : "Impossible de charger vos fiches de lecture.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingList(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, standalone]);

  useEffect(() => {
    if (!selectedId) return;
    let cancelled = false;
    void getBookSheet(selectedId)
      .then((detail) => {
        if (!cancelled) setLoadedSheet(detail);
      })
      .catch((err) => {
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : "Impossible d'ouvrir cette fiche.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId]);

  const activeSheet = selectedId && loadedSheet?.id === selectedId ? loadedSheet : null;
  const comicJobRunning = activeSheet?.comic_presentation?.job_status === "running";
  const sourcesJobRunning = activeSheet?.sources_dossier?.job_status === "running";

  useEffect(() => {
    if (!selectedId || (!comicJobRunning && !sourcesJobRunning)) return;
    let cancelled = false;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "hidden") return;
      void getBookSheet(selectedId)
        .then((detail) => {
          if (!cancelled) {
            setLoadedSheet(detail);
            saveCachedBookSheet(detail);
          }
        })
        .catch(() => {
          // polling silencieux en cas de micro-coupure
        });
    }, 2500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [selectedId, comicJobRunning, sourcesJobRunning]);

  const filteredSheets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return sheets;
    return sheets.filter(
      (s) =>
        s.title.toLowerCase().includes(q) ||
        s.author.toLowerCase().includes(q) ||
        s.genre.toLowerCase().includes(q),
    );
  }, [sheets, searchQuery]);

  function syncSummaryInList(detail: BookSheetDetail) {
    setLoadedSheet(detail);
    saveCachedBookSheet(detail);
    setSheets((prev) => {
      const nextSummary: BookSheetSummary = {
        id: detail.id,
        title: detail.title,
        author: detail.author,
        publication_year: detail.publication_year,
        genre: detail.genre,
        literary_movement: detail.literary_movement,
        study_level: detail.study_level,
        summary_mode: detail.summary_mode,
        summary_pages: detail.summary_pages,
        rating: detail.rating,
        flashcards_count: detail.flashcards.length,
        due_flashcards_count: detail.flashcards.filter((c) => c.is_due).length,
        quiz_count: detail.quiz.length,
        quiz_best_score_pct: detail.quiz_best_score_pct,
        quiz_attempts_count: detail.quiz_attempts_count,
        has_notes: Boolean(detail.personal_notes.trim()),
        created_at: detail.created_at,
        updated_at: detail.updated_at,
      };
      const exists = prev.some((item) => item.id === detail.id);
      const nextList = exists
        ? prev.map((item) => (item.id === detail.id ? nextSummary : item))
        : [nextSummary, ...prev];
      saveCachedBookList(nextList);
      return nextList;
    });
  }

  async function handleCreateManualOffline() {
    if (!formTitle.trim()) return;
    setGenerating(true);
    setErrorMsg(null);
    setInfoNotice(null);
    try {
      const detail = await createManualBookSheet({
        title: formTitle.trim(),
        author: formAuthor.trim(),
        study_level: formLevel,
        summary_overview: formManualOverview.trim(),
      });
      syncSummaryInList(detail);
      setSelectedId(detail.id);
      setShowCreateForm(false);
      setViewMode("sheets");
      setActiveTab("notes");
      setFormTitle("");
      setFormAuthor("");
      setFormManualOverview("");
      setInfoNotice("Fiche locale créée hors-ligne et sauvegardée sur disque.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Erreur lors de la création locale.");
    } finally {
      setGenerating(false);
    }
  }

  async function handleImportJsonFile(evt: React.ChangeEvent<HTMLInputElement>) {
    const file = evt.target.files?.[0];
    evt.target.value = "";
    if (!file) return;
    setErrorMsg(null);
    setInfoNotice(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Record<string, unknown>;
      const stats = await importBooksBackupJson(parsed, "merge");
      const [items, profile] = await Promise.all([listBookSheets(), getBookTasteProfile()]);
      setSheets(items);
      setTasteProfile(profile);
      if (items[0]) setSelectedId(items[0].id);
      setInfoNotice(
        `Restauration terminée : ${stats.imported_sheets} fiche(s) importée(s), ${stats.imported_flashcards} flashcard(s) (${stats.skipped_sheets} déjà présente(s)).`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Fichier de sauvegarde JSON invalide.");
    }
  }

  async function handleRestoreLocalDiskBackup() {
    setErrorMsg(null);
    setInfoNotice(null);
    try {
      const stats = await restoreLocalBooksBackup("merge");
      const [items, profile] = await Promise.all([listBookSheets(), getBookTasteProfile()]);
      setSheets(items);
      setTasteProfile(profile);
      if (items[0]) setSelectedId(items[0].id);
      setInfoNotice(
        `Backup local restauré : ${stats.imported_sheets} fiche(s) récupérée(s) (${stats.skipped_sheets} déjà présente(s)).`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Aucune sauvegarde locale à restaurer.");
    }
  }

  async function handleCollectSourcesFirst() {
    if (!formTitle.trim()) return;
    setProbing(true);
    setErrorMsg(null);
    setInfoNotice(null);
    try {
      const detail = await collectBookSources({
        title: formTitle.trim(),
        author: formAuthor.trim(),
        study_level: formLevel,
      });
      syncSummaryInList(detail);
      setSelectedId(detail.id);
      setShowCreateForm(false);
      setProbeResult(null);
      setViewMode("sheets");
      setActiveTab("sources");
      setFormTitle("");
      setFormAuthor("");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Erreur lors de la collecte des sources.");
    } finally {
      setProbing(false);
    }
  }

  async function handleProbeBook() {
    if (!formTitle.trim()) return;
    setProbing(true);
    setErrorMsg(null);
    setInfoNotice(null);
    try {
      const res = await probeBookCoverage({
        title: formTitle.trim(),
        author: formAuthor.trim(),
        study_level: formLevel,
      });
      setProbeResult(res);
      if (res.canonical_title) setFormTitle(res.canonical_title);
      if (res.canonical_author && !formAuthor.trim()) setFormAuthor(res.canonical_author);
      setFormSummaryMode(res.recommended_summary_mode);
      setFormSummaryPages(res.recommended_pages);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Erreur lors de l'analyse SearXNG.");
    } finally {
      setProbing(false);
    }
  }

  async function handleGenerate(evt: React.FormEvent) {
    evt.preventDefault();
    if (!formTitle.trim()) return;
    setGenerating(true);
    setErrorMsg(null);
    try {
      const detail = await generateBookSheet({
        title: formTitle.trim(),
        author: formAuthor.trim(),
        study_level: formLevel,
        summary_mode: formSummaryMode,
        summary_pages: formSummaryPages,
        probe_id: probeResult?.probe_id ?? null,
      });
      syncSummaryInList(detail);
      setSelectedId(detail.id);
      setShowCreateForm(false);
      setProbeResult(null);
      setViewMode("sheets");
      setActiveTab("summary");
      setFormTitle("");
      setFormAuthor("");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Erreur lors de la génération de la fiche.");
    } finally {
      setGenerating(false);
    }
  }

  async function handleDeleteSheet(sheetId: string) {
    if (confirmDeleteId !== sheetId) {
      setConfirmDeleteId(sheetId);
      return;
    }
    setConfirmDeleteId(null);
    await deleteBookSheet(sheetId);
    setSheets((prev) => {
      const next = prev.filter((s) => s.id !== sheetId);
      setSelectedId(next[0]?.id ?? null);
      return next;
    });
  }

  function handleExportMarkdown() {
    if (!activeSheet) return;
    const md = buildBookSheetMarkdownExport(activeSheet);
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${activeSheet.title.toLowerCase().replace(/[^a-z0-9]+/gi, "-").slice(0, 60) || "fiche-livre"}.md`;
    a.click();
    URL.revokeObjectURL(url);
  }

  if (!open && !standalone) return null;

  const content = (
    <div
      className={`${styles.modal} ${standalone ? styles.standaloneModal : ""}`}
      data-fullscreen={fullscreen}
    >
      <header className={styles.header}>
        <div className={styles.headerLeft}>
          <div className={styles.headerIcon}>
            <BookOpen size={19} />
          </div>
          <div>
            <h2 className={styles.headerTitle}>Fiches de Lecture & Découverte</h2>
            <p className={styles.headerSubtitle}>
              SearXNG · Résumés X pages / Chapitres · Études de Français · Flashcards SM-2 · Quiz · Goûts & Critiques
            </p>
          </div>
        </div>
        <div className={styles.headerActions}>
          {!standalone && <AiPremiumToggle scope="books" compact />}
          <input
            ref={importInputRef}
            type="file"
            accept="application/json,.json"
            style={{ display: "none" }}
            onChange={(e) => void handleImportJsonFile(e)}
          />
          <button
            type="button"
            className={styles.iconBtn}
            title="Sauvegarder toutes vos fiches, flashcards SM-2, notes et goûts en JSON local (100 % hors-ligne)"
            onClick={() => {
              setErrorMsg(null);
              void downloadBooksBackupJson()
                .then(() => setInfoNotice("Sauvegarde JSON téléchargée et miroir disque mis à jour."))
                .catch((err) => setErrorMsg(err instanceof Error ? err.message : "Erreur d'export JSON."));
            }}
          >
            <HardDriveDownload size={14} />
            Sauvegarder
          </button>
          <button
            type="button"
            className={styles.iconBtn}
            title="Importer / fusionner une sauvegarde JSON locale (100 % hors-ligne)"
            onClick={() => importInputRef.current?.click()}
          >
            <Upload size={14} />
            Restaurer
          </button>
          {backupStatus?.has_local_backup && sheets.length === 0 && (
            <button
              type="button"
              className={styles.iconBtn}
              title={`Récupérer les ${backupStatus.sheets_count} fiche(s) du backup disque automatique`}
              onClick={() => void handleRestoreLocalDiskBackup()}
            >
              Récupérer ({backupStatus.sheets_count})
            </button>
          )}
          <button
            type="button"
            className={styles.primaryBtn}
            onClick={() => {
              setViewMode("sheets");
              setShowCreateForm(true);
            }}
          >
            <Plus size={15} />
            Nouvelle fiche
          </button>
          {!standalone && (
            <button
              type="button"
              className={styles.iconBtn}
              title={fullscreen ? "Réduire" : "Plein écran"}
              onClick={() => setFullscreen((v) => !v)}
            >
              {fullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            </button>
          )}
          {!standalone && onClose && (
            <button type="button" className={styles.iconBtn} title="Fermer" onClick={onClose}>
              <X size={16} />
            </button>
          )}
        </div>
      </header>

      <div className={styles.body}>
        {/* Colonne gauche */}
        <aside className={styles.sidebar}>
          <div className={styles.modeSwitch}>
            <button
              type="button"
              className={`${styles.modeBtn} ${viewMode === "sheets" ? styles.modeBtnActive : ""}`}
              onClick={() => setViewMode("sheets")}
            >
              <BookOpen size={14} />
              Mes fiches ({sheets.length})
            </button>
            <button
              type="button"
              className={`${styles.modeBtn} ${viewMode === "discover" ? styles.modeBtnActive : ""}`}
              onClick={() => setViewMode("discover")}
            >
              <Compass size={14} />
              Découvrir
            </button>
          </div>

          <input
            className={styles.searchInput}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filtrer mes fiches…"
          />

          <div className={styles.bookList}>
            {loadingList && sheets.length === 0 ? (
              <p className={styles.muted}>Chargement…</p>
            ) : filteredSheets.length === 0 ? (
              <p className={styles.muted}>
                Aucune fiche pour l&apos;instant. Cliquez sur « Nouvelle fiche » ou explorez « Découvrir ».
              </p>
            ) : (
              filteredSheets.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`${styles.bookItem} ${
                    viewMode === "sheets" && selectedId === item.id && !showCreateForm
                      ? styles.bookItemActive
                      : ""
                  }`}
                  onClick={() => {
                    setSelectedId(item.id);
                    setViewMode("sheets");
                    setShowCreateForm(false);
                    setConfirmDeleteId(null);
                  }}
                >
                  <span className={styles.bookItemTitle}>{item.title}</span>
                  {item.author && <span className={styles.bookItemAuthor}>{item.author}</span>}
                  <div className={styles.bookItemMeta}>
                    <span>
                      {item.summary_mode === "chapters" ? "Chapitres" : `${item.summary_pages} p.`}
                    </span>
                    {item.due_flashcards_count > 0 && (
                      <span>· {item.due_flashcards_count} à réviser</span>
                    )}
                    {item.rating && <span>· {item.rating}★</span>}
                  </div>
                </button>
              ))
            )}
          </div>
        </aside>

        {/* Zone principale */}
        <main className={styles.main}>
          {errorMsg && (
            <div style={{ padding: "10px 20px 0" }}>
              <div className={styles.bannerError}>{errorMsg}</div>
            </div>
          )}
          {infoNotice && (
            <div style={{ padding: "10px 20px 0" }}>
              <div className={styles.bannerWarn}>{infoNotice}</div>
            </div>
          )}

          {viewMode === "discover" ? (
            <div className={styles.scrollArea}>
              <BookDiscoverTab
                key={tasteProfile?.updated_at ?? "empty"}
                profile={tasteProfile}
                offline={offline}
                onSaveProfile={async (payload: {
                  genres: string[];
                  moods: string[];
                  favorite_books: string[];
                  favorite_authors: string[];
                  dislikes: string;
                  preferred_length: BookPreferredLength;
                }) => {
                  const updated = await updateBookTasteProfile(payload);
                  setTasteProfile(updated);
                }}
                onDiscover={async (prompt) => {
                  const res = await discoverBooks(prompt);
                  setTasteProfile((prev) => (prev ? { ...prev, last_recommendations: res } : prev));
                  return res;
                }}
                onLookupReviews={(title, author) => lookupBookReviews({ title, author })}
                onAddWishlist={async (payload) => {
                  const res = await addBookWishlistItem(payload);
                  setTasteProfile((prev) => (prev ? { ...prev, wishlist: res.wishlist } : prev));
                }}
                onRemoveWishlist={async (itemId) => {
                  const res = await removeBookWishlistItem(itemId);
                  setTasteProfile((prev) => (prev ? { ...prev, wishlist: res.wishlist } : prev));
                }}
                onCreateSheetFromBook={(title, author) => {
                  setFormTitle(title);
                  setFormAuthor(author);
                  setViewMode("sheets");
                  setShowCreateForm(true);
                }}
              />
            </div>
          ) : showCreateForm || !activeSheet ? (
            <div className={styles.scrollArea}>
              <form className={styles.card} onSubmit={(e) => void handleGenerate(e)}>
                <h3 className={styles.cardTitle}>
                  <Sparkles size={18} />
                  Générer une fiche de lecture complète (via SearXNG)
                </h3>
                {offline && (
                  <div className={styles.bannerWarn}>
                    Mode hors-ligne actif : la génération d&apos;une nouvelle fiche via SearXNG nécessite une connexion. Vos fiches existantes restent 100 % consultables et révisables.
                  </div>
                )}
                <div className={styles.formGrid}>
                  <label className={styles.field}>
                    <span className={styles.label}>Titre du livre *</span>
                    <input
                      className={styles.input}
                      required
                      value={formTitle}
                      onChange={(e) => setFormTitle(e.target.value)}
                      placeholder="Ex. Madame Bovary, Germinal, 1984, Antigone…"
                    />
                  </label>
                  <label className={styles.field}>
                    <span className={styles.label}>Auteur (optionnel)</span>
                    <input
                      className={styles.input}
                      value={formAuthor}
                      onChange={(e) => setFormAuthor(e.target.value)}
                      placeholder="Ex. Gustave Flaubert"
                    />
                  </label>
                  <label className={styles.field}>
                    <span className={styles.label}>Niveau d&apos;étude (Français)</span>
                    <select
                      className={styles.select}
                      value={formLevel}
                      onChange={(e) => setFormLevel(e.target.value as BookStudyLevel)}
                    >
                      {STUDY_LEVEL_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>{opt.label}</option>
                      ))}
                    </select>
                  </label>
                  <label className={styles.field}>
                    <span className={styles.label}>Format du résumé</span>
                    <select
                      className={styles.select}
                      value={formSummaryMode}
                      onChange={(e) => setFormSummaryMode(e.target.value as BookSummaryMode)}
                    >
                      <option value="pages">Résumé calibré en X pages</option>
                      <option value="chapters">Résumé chapitre par chapitre / acte par acte</option>
                    </select>
                  </label>
                </div>

                {formSummaryMode === "pages" && (
                  <label className={styles.field} style={{ maxWidth: 360 }}>
                    <span className={styles.label}>
                      Longueur du résumé : {formSummaryPages} page{formSummaryPages > 1 ? "s" : ""}
                      {probeResult ? ` (conseillé ≤ ${probeResult.recommended_max_pages} p.)` : ""}
                    </span>
                    <input
                      type="range"
                      min={1}
                      max={15}
                      value={formSummaryPages}
                      onChange={(e) => setFormSummaryPages(Number(e.target.value))}
                    />
                  </label>
                )}

                {probing && (
                  <div className={styles.loadingPanel} role="status" aria-live="polite">
                    <div className={styles.loadingHeader}>
                      <Loader2 size={16} className={styles.spin} />
                      <span>Recherche SearXNG + lecture des pages web + vérification de suffisance…</span>
                    </div>
                    <div className={styles.progressTrack}>
                      <div className={styles.progressBar} />
                    </div>
                  </div>
                )}

                {probeResult && !probing && (
                  <div className={styles.card} style={{ borderColor: "rgba(180, 83, 9, 0.38)" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <strong>Verdict de l&apos;Agent Vérificateur de sources</strong>
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        <span className={`${styles.badge} ${styles.badgeAccent}`}>
                          {probeResult.coverage_level === "rich"
                            ? "Matière riche"
                            : probeResult.coverage_level === "moderate"
                              ? "Matière modérée"
                              : probeResult.coverage_level === "limited"
                                ? "Matière limitée"
                                : "Couverture insuffisante"}
                        </span>
                        <span className={styles.badge}>
                          {probeResult.is_classic
                            ? "Grand classique"
                            : probeResult.is_recent
                              ? "Livre récent · Prudence"
                              : "Ouvrage contemporain"}
                        </span>
                        <span className={styles.badge}>
                          {probeResult.fetched_pages_count} page(s) lues · {probeResult.total_extracted_chars.toLocaleString("fr-FR")} car.
                        </span>
                      </div>
                    </div>
                    <p className={styles.prose}>{probeResult.verdict_summary}</p>
                    {probeResult.warnings.length > 0 && (
                      <div className={styles.bannerWarn}>
                        {probeResult.warnings.map((w, idx) => (
                          <div key={idx}>• {w}</div>
                        ))}
                      </div>
                    )}
                    <div className={styles.muted} style={{ fontSize: "0.78rem" }}>
                      Recommandation :{" "}
                      <strong>
                        {probeResult.chapters_available && probeResult.recommended_summary_mode === "chapters"
                          ? "Chapitre par chapitre détaillé"
                          : `Résumé de ${probeResult.recommended_pages} page(s) (max conseillé : ${probeResult.recommended_max_pages} p.)`}
                      </strong>
                      {!probeResult.chapters_available && " · Chapitre par chapitre déconseillé faute de découpage détaillé vérifié"}
                      {" · "}Décideur : {probeResult.decision_model}
                    </div>
                  </div>
                )}

                {offline && (
                  <label className={styles.field}>
                    <span className={styles.label}>Résumé rapide (pour création manuelle hors-ligne)</span>
                    <textarea
                      className={styles.textarea}
                      rows={3}
                      value={formManualOverview}
                      onChange={(e) => setFormManualOverview(e.target.value)}
                      placeholder="Saisissez un premier résumé ou laissez vide pour remplir vos notes et flashcards hors-ligne…"
                    />
                  </label>
                )}

                <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", flexWrap: "wrap" }}>
                  {activeSheet && (
                    <button
                      type="button"
                      className={styles.iconBtn}
                      onClick={() => setShowCreateForm(false)}
                    >
                      Annuler
                    </button>
                  )}
                  <button
                    type="button"
                    className={styles.iconBtn}
                    disabled={generating || !formTitle.trim()}
                    onClick={() => void handleCreateManualOffline()}
                  >
                    Créer en local (hors-ligne)
                  </button>
                  <button
                    type="button"
                    className={styles.primaryBtn}
                    disabled={offline || probing || generating || !formTitle.trim()}
                    onClick={() => void handleCollectSourcesFirst()}
                  >
                    {probing ? <Loader2 size={14} className={styles.spin} /> : <Sparkles size={14} />}
                    {probing ? "Création du dossier…" : "1. Collecter les sources (Dossier Blog & Vidéos)"}
                  </button>
                  <button
                    type="button"
                    className={styles.iconBtn}
                    disabled={offline || probing || generating || !formTitle.trim()}
                    onClick={() => void handleProbeBook()}
                  >
                    Aperçu rapide
                  </button>
                  <button type="submit" className={styles.iconBtn} disabled={offline || generating || probing}>
                    {generating ? <Loader2 size={15} className={styles.spin} /> : <Sparkles size={15} />}
                    {generating
                      ? "Rédaction…"
                      : probeResult
                        ? "Créer directement la fiche (sources vérifiées)"
                        : "Créer directement la fiche IA"}
                  </button>
                </div>

                {generating && (
                  <div className={styles.loadingPanel} role="status" aria-live="polite">
                    <div className={styles.loadingHeader}>
                      <Loader2 size={16} className={styles.spin} />
                      <span>Recherche SearXNG et rédaction complète de la fiche (Gemini Helium)…</span>
                    </div>
                    <div className={styles.progressTrack}>
                      <div className={styles.progressBar} />
                    </div>
                  </div>
                )}
              </form>
            </div>
          ) : (
            <>
              <div className={styles.sheetHeader}>
                <div className={styles.sheetTitleRow}>
                  <div>
                    <h3 className={styles.sheetTitle}>{activeSheet.title}</h3>
                    <div className={styles.sheetBadges}>
                      {activeSheet.author && <span className={styles.badge}>{activeSheet.author}</span>}
                      {activeSheet.publication_year && <span className={styles.badge}>{activeSheet.publication_year}</span>}
                      {activeSheet.genre && <span className={styles.badge}>{activeSheet.genre}</span>}
                      {activeSheet.literary_movement && (
                        <span className={`${styles.badge} ${styles.badgeAccent}`}>{activeSheet.literary_movement}</span>
                      )}
                      <span className={styles.badge}>{studyLevelLabel(activeSheet.study_level)}</span>
                    </div>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <div className={styles.starRow} title="Noter ce livre (alimente vos recommandations)">
                      {[1, 2, 3, 4, 5].map((star) => (
                        <button
                          key={star}
                          type="button"
                          className={`${styles.starBtn} ${(activeSheet.rating ?? 0) >= star ? styles.starBtnActive : ""}`}
                          onClick={async () => {
                            const updated = await updateBookSheet(activeSheet.id, {
                              rating: star,
                              clear_rating: activeSheet.rating === star,
                            });
                            syncSummaryInList(updated);
                          }}
                        >
                          ★
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      className={styles.iconBtn}
                      disabled={offline || refreshingWeb || regenerating}
                      title={
                        offline
                          ? "Indisponible en mode hors-ligne"
                          : "Relancer SearXNG pour intégrer les nouvelles infos (livre récent) sans perdre tes notes ni SM-2"
                      }
                      onClick={async () => {
                        setRefreshingWeb(true);
                        setErrorMsg(null);
                        setRefreshNotice(null);
                        try {
                          const res = await refreshBookSheetWeb(activeSheet.id);
                          syncSummaryInList(res.sheet);
                          setRefreshNotice(
                            res.added_sources_count > 0
                              ? `Fiche mise à jour via SearXNG (+${res.added_sources_count} nouvelle(s) source(s)).`
                              : "Fiche actualisée via SearXNG (sources déjà à jour).",
                          );
                        } catch (err) {
                          setErrorMsg(
                            err instanceof Error ? err.message : "Erreur lors de la mise à jour SearXNG.",
                          );
                        } finally {
                          setRefreshingWeb(false);
                        }
                      }}
                    >
                      <RefreshCw size={14} />
                      {refreshingWeb ? "Mise à jour…" : "Mettre à jour (SearXNG)"}
                    </button>
                    <button type="button" className={styles.iconBtn} onClick={handleExportMarkdown}>
                      <Download size={14} />
                      Export .md
                    </button>
                    <button
                      type="button"
                      className={confirmDeleteId === activeSheet.id ? styles.dangerBtn : styles.iconBtn}
                      onClick={() => void handleDeleteSheet(activeSheet.id)}
                    >
                      <Trash2 size={14} />
                      {confirmDeleteId === activeSheet.id ? "Confirmer ?" : "Supprimer"}
                    </button>
                  </div>
                </div>

                <nav className={styles.tabsBar}>
                  {(
                    [
                      [
                        "sources",
                        activeSheet.sources_dossier?.job_status === "running"
                          ? "Sources (collecte…)"
                          : `Sources (${activeSheet.sources.length})`,
                      ],
                      ["purpose", "Intention & Morale"],
                      ["summary", "Résumé"],
                      [
                        "comic",
                        activeSheet.comic_presentation?.job_status === "running"
                          ? `BD (${activeSheet.comic_presentation.pages_done ?? 0}/${activeSheet.comic_presentation.pages_total ?? "?"}…)`
                          : activeSheet.comic_presentation?.pages?.length
                            ? `BD (${activeSheet.comic_presentation.pages.length} p.)`
                            : "BD (Banana 3)",
                      ],
                      ["characters_places", "Personnages & Lieux"],
                      ["plots_critiques", "Intrigues & Critiques"],
                      ["french_studies", "Auteur, Histoire & Français"],
                      ["revision", `Flashcards & Quiz (${activeSheet.flashcards.length} · ${activeSheet.quiz.length})`],
                      ["tutors", "Tuteurs IA"],
                      ["notes", "Mes Notes"],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      className={`${styles.tabBtn} ${activeTab === id ? styles.tabBtnActive : ""}`}
                      onClick={() => setActiveTab(id)}
                    >
                      {label}
                    </button>
                  ))}
                </nav>
              </div>

              <div className={styles.scrollArea}>
                {refreshNotice && (
                  <div
                    role="status"
                    style={{
                      padding: "8px 12px",
                      borderRadius: 10,
                      background: "var(--status-ok-bg, rgba(16, 185, 129, 0.12))",
                      color: "var(--status-ok-ink, #047857)",
                      fontSize: "0.84rem",
                      fontWeight: 600,
                      marginBottom: 10,
                    }}
                  >
                    {refreshNotice}
                  </div>
                )}
                {activeTab === "sources" && (
                  <BookSourcesTab
                    key={`${activeSheet.id}:${activeSheet.sources_dossier?.updated_at ?? "0"}`}
                    sheet={activeSheet}
                    offline={offline}
                    generatingSheet={generating}
                    onRefreshSources={async () => {
                      setErrorMsg(null);
                      const updated = await refreshBookSources(activeSheet.id);
                      syncSummaryInList(updated);
                    }}
                    onEvaluateFormat={async () => {
                      setErrorMsg(null);
                      const updated = await evaluateBookSourcesFormat(activeSheet.id);
                      syncSummaryInList(updated);
                    }}
                    onToggleSource={async (sourceId, selected) => {
                      const updated = await toggleBookSource(activeSheet.id, sourceId, selected);
                      syncSummaryInList(updated);
                    }}
                    onAddManualSource={async (payload) => {
                      setErrorMsg(null);
                      const updated = await addManualBookSource(activeSheet.id, payload);
                      syncSummaryInList(updated);
                    }}
                    onDeleteSource={async (sourceId) => {
                      const updated = await deleteBookSource(activeSheet.id, sourceId);
                      syncSummaryInList(updated);
                    }}
                    onGenerateFromSources={async (mode, pages) => {
                      setGenerating(true);
                      setErrorMsg(null);
                      try {
                        const updated = await generateBookSheetFromSources(activeSheet.id, {
                          study_level: activeSheet.study_level,
                          summary_mode: mode,
                          summary_pages: pages,
                        });
                        syncSummaryInList(updated);
                        setActiveTab("summary");
                      } catch (err) {
                        setErrorMsg(err instanceof Error ? err.message : "Erreur de génération depuis les sources.");
                      } finally {
                        setGenerating(false);
                      }
                    }}
                  />
                )}

                {activeTab === "purpose" && (
                  <BookPurposeTab
                    sheet={activeSheet}
                    offline={offline}
                    regenerating={regenerating}
                    onRegeneratePurpose={async (refreshWeb) => {
                      setErrorMsg(null);
                      try {
                        const updated = await regenerateBookPurpose(activeSheet.id, refreshWeb);
                        syncSummaryInList(updated);
                      } catch (err) {
                        setErrorMsg(
                          err instanceof Error ? err.message : "Erreur lors de l'analyse intention/morale.",
                        );
                      }
                    }}
                  />
                )}

                {activeTab === "summary" && (
                  <BookSummaryTab
                    sheet={activeSheet}
                    offline={offline}
                    regenerating={regenerating}
                    onRegenerateSummary={async (mode, pages, refreshWeb) => {
                      setRegenerating(true);
                      setErrorMsg(null);
                      try {
                        const updated = await regenerateBookSummary(activeSheet.id, {
                          summary_mode: mode,
                          summary_pages: pages,
                          refresh_web: refreshWeb,
                        });
                        syncSummaryInList(updated);
                      } catch (err) {
                        setErrorMsg(err instanceof Error ? err.message : "Erreur de régénération du résumé.");
                      } finally {
                        setRegenerating(false);
                      }
                    }}
                    onRegeneratePurpose={async (refreshWeb) => {
                      setErrorMsg(null);
                      try {
                        const updated = await regenerateBookPurpose(activeSheet.id, refreshWeb);
                        syncSummaryInList(updated);
                      } catch (err) {
                        setErrorMsg(
                          err instanceof Error ? err.message : "Erreur lors de l'analyse intention/morale.",
                        );
                      }
                    }}
                  />
                )}

                {activeTab === "comic" && (
                  <BookComicTab
                    key={activeSheet.id}
                    sheetId={activeSheet.id}
                    bookTitle={activeSheet.title}
                    comic={activeSheet.comic_presentation}
                    offline={offline}
                    onGenerateComic={async (payload) => {
                      setErrorMsg(null);
                      try {
                        const updated = await generateBookComic(activeSheet.id, payload);
                        syncSummaryInList(updated);
                      } catch (err) {
                        setErrorMsg(err instanceof Error ? err.message : "Erreur lors de la génération de la BD.");
                      }
                    }}
                    onRegeneratePage={async (pageNumber, revisionNote) => {
                      setErrorMsg(null);
                      try {
                        const updated = await regenerateBookComicPage(activeSheet.id, pageNumber, revisionNote);
                        syncSummaryInList(updated);
                      } catch (err) {
                        setErrorMsg(err instanceof Error ? err.message : "Erreur lors de la retouche de la planche.");
                      }
                    }}
                    onRetryFailedPages={async () => {
                      setErrorMsg(null);
                      try {
                        const updated = await retryFailedBookComicPages(activeSheet.id);
                        syncSummaryInList(updated);
                      } catch (err) {
                        setErrorMsg(err instanceof Error ? err.message : "Erreur lors de la relance des planches.");
                      }
                    }}
                  />
                )}

                {activeTab === "characters_places" && <BookCharactersPlacesTab sheet={activeSheet} />}

                {activeTab === "plots_critiques" && <BookPlotsCritiquesTab sheet={activeSheet} />}

                {activeTab === "french_studies" && <BookFrenchStudiesTab sheet={activeSheet} />}

                {activeTab === "revision" && (
                  <>
                    <div className={styles.chipRow}>
                      <button
                        type="button"
                        className={`${styles.chip} ${revisionSubTab === "flashcards" ? styles.chipActive : ""}`}
                        onClick={() => setRevisionSubTab("flashcards")}
                      >
                        Flashcards SM-2 ({activeSheet.flashcards.length})
                      </button>
                      <button
                        type="button"
                        className={`${styles.chip} ${revisionSubTab === "quiz" ? styles.chipActive : ""}`}
                        onClick={() => setRevisionSubTab("quiz")}
                      >
                        Quiz QCM ({activeSheet.quiz.length})
                      </button>
                    </div>
                    {revisionSubTab === "flashcards" ? (
                      <BookFlashcardsTab
                        cards={activeSheet.flashcards}
                        offline={offline}
                        regenerating={regenerating}
                        onReviewCard={async (cardId, quality) => {
                          const updatedCard = await reviewBookFlashcard(activeSheet.id, cardId, quality);
                          const updatedSheet: BookSheetDetail = {
                            ...activeSheet,
                            flashcards: activeSheet.flashcards.map((c) =>
                              c.id === cardId ? updatedCard : c,
                            ),
                          };
                          syncSummaryInList(updatedSheet);
                        }}
                        onCreateCard={async (payload) => {
                          const created = await createBookFlashcard(activeSheet.id, payload);
                          syncSummaryInList({
                            ...activeSheet,
                            flashcards: [...activeSheet.flashcards, created],
                          });
                        }}
                        onUpdateCard={async (cardId, payload) => {
                          const updatedCard = await updateBookFlashcard(activeSheet.id, cardId, payload);
                          syncSummaryInList({
                            ...activeSheet,
                            flashcards: activeSheet.flashcards.map((c) =>
                              c.id === cardId ? updatedCard : c,
                            ),
                          });
                        }}
                        onDeleteCard={async (cardId) => {
                          await deleteBookFlashcard(activeSheet.id, cardId);
                          syncSummaryInList({
                            ...activeSheet,
                            flashcards: activeSheet.flashcards.filter((c) => c.id !== cardId),
                          });
                        }}
                        onGenerateMore={async ({ count, theme }) => {
                          setRegenerating(true);
                          setErrorMsg(null);
                          const before = activeSheet.flashcards.length;
                          try {
                            const updated = await regenerateBookRevision(activeSheet.id, {
                              regenerate_quiz: false,
                              add_flashcards: true,
                              count,
                              theme,
                            });
                            syncSummaryInList(updated);
                            return Math.max(0, updated.flashcards.length - before);
                          } catch (err) {
                            setErrorMsg(err instanceof Error ? err.message : "Erreur de génération de flashcards.");
                            return 0;
                          } finally {
                            setRegenerating(false);
                          }
                        }}
                      />
                    ) : (
                      <BookQuizTab
                        key={`${activeSheet.id}:${activeSheet.quiz.length}:${activeSheet.quiz[0]?.question ?? ""}`}
                        sheetId={activeSheet.id}
                        bookTitle={activeSheet.title}
                        questions={activeSheet.quiz}
                        bestScorePct={activeSheet.quiz_best_score_pct}
                        attemptsCount={activeSheet.quiz_attempts_count}
                        offline={offline}
                        regenerating={regenerating}
                        onRecordScore={async (pct) => {
                          const summary = await recordBookQuizResult(activeSheet.id, pct);
                          syncSummaryInList({
                            ...activeSheet,
                            quiz_best_score_pct: summary.quiz_best_score_pct,
                            quiz_attempts_count: summary.quiz_attempts_count,
                          });
                        }}
                        onRegenerateQuiz={async ({ count, theme, quizMode }) => {
                          setRegenerating(true);
                          setErrorMsg(null);
                          try {
                            const updated = await regenerateBookRevision(activeSheet.id, {
                              regenerate_quiz: true,
                              add_flashcards: false,
                              count,
                              theme,
                              quiz_mode: quizMode,
                            });
                            syncSummaryInList(updated);
                          } catch (err) {
                            setErrorMsg(err instanceof Error ? err.message : "Erreur de génération du quiz.");
                          } finally {
                            setRegenerating(false);
                          }
                        }}
                        onCreateFlashcardFromError={async (payload) => {
                          const created = await createBookFlashcard(activeSheet.id, payload);
                          syncSummaryInList({
                            ...activeSheet,
                            flashcards: [...activeSheet.flashcards, created],
                          });
                        }}
                      />
                    )}
                  </>
                )}

                {activeTab === "tutors" && (
                  <BookTutorsTab
                    key={activeSheet.id}
                    sheet={activeSheet}
                    offline={offline}
                    onOpenSummary={() => setActiveTab("summary")}
                    onThreadUpdated={(persona, thread) => {
                      const updated: BookSheetDetail = {
                        ...activeSheet,
                        tutor_chats: {
                          ...(activeSheet.tutor_chats ?? {}),
                          [persona]: thread,
                        },
                      };
                      setLoadedSheet(updated);
                      saveCachedBookSheet(updated);
                    }}
                  />
                )}

                {activeTab === "notes" && (
                  <BookNotesTab
                    key={activeSheet.id}
                    sheetId={activeSheet.id}
                    initialNotes={activeSheet.personal_notes}
                    onSaveNotes={async (notes) => {
                      const updated = await updateBookSheet(activeSheet.id, { personal_notes: notes });
                      syncSummaryInList(updated);
                    }}
                  />
                )}
              </div>
            </>
          )}
        </main>
      </div>
    </div>
  );

  if (standalone) {
    return <div className={styles.standaloneRoot}>{content}</div>;
  }

  return (
    <div
      className={styles.backdrop}
      data-fullscreen={fullscreen}
      onClick={(e) => {
        if (e.target === e.currentTarget && onClose) onClose();
      }}
    >
      {content}
    </div>
  );
}
