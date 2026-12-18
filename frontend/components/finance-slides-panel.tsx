"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Download,
  FileDown,
  Globe2,
  LayoutGrid,
  LoaderCircle,
  Maximize2,
  Pencil,
  Presentation,
  RefreshCw,
  Sparkles,
  X,
} from "lucide-react";
import {
  deleteFinanceSlideDeck,
  fetchFinanceSlidePresets,
  generateFinanceSlidesStream,
  getFinanceSlideDeckPdfUrl,
  listFinanceSlideDecks,
  regenerateFinanceSlide,
  type FinanceSlideCount,
  type FinanceSlideDeck,
  type FinanceSlideItem,
  type FinanceSlideProgressEvent,
  type FinanceSlideStyleId,
  type FinanceSlideStylePreset,
} from "@/lib/finance-slides-api";
import { FinanceConfirmDeleteButton } from "@/components/finance-confirm-delete-button";
import styles from "@/components/finance-slides-panel.module.css";
import { OFFLINE_DISABLED_REASON, useOfflineMode } from "@/lib/offline-mode";

const SLIDE_COUNT_OPTIONS: readonly FinanceSlideCount[] = [1, 2, 3, 4, 5];

const FALLBACK_STYLES: FinanceSlideStylePreset[] = [
  {
    id: "sketchnote_fun",
    name: "Sketchnote / Carnet fun",
    tagline: "Papier crème, feutres fins, surligneurs pastel, post-its scotchés et mini-doodles.",
    colors: { bg: "#FAF6EE", accent: "#2563EB" },
  },
  {
    id: "comics_pop",
    name: "Comics / BD Pop",
    tagline: "Cases dynamiques encrées, encarts colorés, icônes expressives et esprit BD moderne.",
    colors: { bg: "#FFFDF7", accent: "#EA580C" },
  },
  {
    id: "whiteboard_markers",
    name: "Tableau blanc feutres",
    tagline: "Fond blanc mat, marqueurs bleu/vert/rouge/orange et schémas tracés à main levée.",
    colors: { bg: "#FFFFFF", accent: "#0284C7" },
  },
];

type FinanceSlidesPanelProps = {
  symbol: string;
  companyName?: string;
};

type ViewMode = "carousel" | "grid";

function formatDeckDate(iso: string | null): string {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleString("fr-FR", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

export function FinanceSlidesPanel({ symbol, companyName }: FinanceSlidesPanelProps) {
  const [stylePresets, setStylePresets] = useState<FinanceSlideStylePreset[]>(FALLBACK_STYLES);
  const [slideCount, setSlideCount] = useState<FinanceSlideCount>(2);
  const [stylePreset, setStylePreset] = useState<FinanceSlideStyleId>("sketchnote_fun");
  const [includeWebSearch, setIncludeWebSearch] = useState<boolean>(false);
  const [viewMode, setViewMode] = useState<ViewMode>("carousel");

  const [decks, setDecks] = useState<FinanceSlideDeck[]>([]);
  const [loadedSymbol, setLoadedSymbol] = useState<string>("");
  const [selectedDeckId, setSelectedDeckId] = useState<string | null>(null);
  const [activeSlideIdx, setActiveSlideIdx] = useState<number>(0);
  const [generating, setGenerating] = useState<boolean>(false);
  const [progress, setProgress] = useState<FinanceSlideProgressEvent | null>(null);
  const [streamingSlides, setStreamingSlides] = useState<FinanceSlideItem[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [editingSlideNum, setEditingSlideNum] = useState<number | null>(null);
  const [editBrief, setEditBrief] = useState<string>("");
  const [editInstruction, setEditInstruction] = useState<string>("");
  const [regeneratingSlideNum, setRegeneratingSlideNum] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [lightboxOpen, setLightboxOpen] = useState<boolean>(false);
  const { isOffline } = useOfflineMode();

  const genAbortRef = useRef<AbortController | null>(null);
  const normalizedSymbol = (symbol || "").trim().toUpperCase();

  useEffect(() => {
    const controller = new AbortController();
    void fetchFinanceSlidePresets(controller.signal)
      .then((res) => {
        if (res.styles && res.styles.length > 0) {
          setStylePresets(res.styles);
        }
      })
      .catch(() => {
        // Fallback presets already populated
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!normalizedSymbol) return;
    const controller = new AbortController();

    void listFinanceSlideDecks(normalizedSymbol, controller.signal)
      .then((items) => {
        if (controller.signal.aborted) return;
        setDecks(items);
        setLoadedSymbol(normalizedSymbol);
        setErrorMsg(null);
        setEditingSlideNum(null);
        setLightboxOpen(false);
        setActiveSlideIdx(0);
        setSelectedDeckId((prev) => (prev && items.some((d) => d.id === prev) ? prev : items[0]?.id ?? null));
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || (err as { name?: string })?.name === "AbortError") return;
        setLoadedSymbol(normalizedSymbol);
        setErrorMsg(err instanceof Error ? err.message : "Impossible de charger l'historique des fiches.");
      });

    return () => {
      controller.abort();
    };
  }, [normalizedSymbol]);

  const loadingHistory = Boolean(normalizedSymbol) && loadedSymbol !== normalizedSymbol;

  useEffect(() => {
    return () => {
      genAbortRef.current?.abort();
    };
  }, []);

  const activeDeck = decks.find((d) => d.id === selectedDeckId) ?? decks[0] ?? null;
  const displayedSlides: FinanceSlideItem[] = generating ? streamingSlides : activeDeck?.slides ?? [];
  const totalSlides = displayedSlides.length;
  const safeSlideIdx = totalSlides > 0 ? Math.min(activeSlideIdx, totalSlides - 1) : 0;
  const currentSlide = totalSlides > 0 ? displayedSlides[safeSlideIdx] : null;

  const goPrevSlide = useCallback(() => {
    if (totalSlides <= 1) return;
    setActiveSlideIdx((prev) => {
      const clamped = Math.min(prev, totalSlides - 1);
      return clamped > 0 ? clamped - 1 : totalSlides - 1;
    });
  }, [totalSlides]);

  const goNextSlide = useCallback(() => {
    if (totalSlides <= 1) return;
    setActiveSlideIdx((prev) => {
      const clamped = Math.min(prev, totalSlides - 1);
      return clamped < totalSlides - 1 ? clamped + 1 : 0;
    });
  }, [totalSlides]);

  useEffect(() => {
    if (totalSlides === 0) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (isEditableElement(ev.target)) return;
      const code = ev.code;
      if (code === "Escape" && lightboxOpen) {
        ev.preventDefault();
        setLightboxOpen(false);
        return;
      }
      if (totalSlides <= 1) return;
      if (!lightboxOpen && viewMode !== "carousel") return;
      if (code === "ArrowLeft") {
        ev.preventDefault();
        goPrevSlide();
      } else if (code === "ArrowRight") {
        ev.preventDefault();
        goNextSlide();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [totalSlides, lightboxOpen, viewMode, goPrevSlide, goNextSlide]);

  const handleGenerate = useCallback(async () => {
    if (!normalizedSymbol || generating) return;
    genAbortRef.current?.abort();
    const controller = new AbortController();
    genAbortRef.current = controller;

    setGenerating(true);
    setErrorMsg(null);
    setEditingSlideNum(null);
    setLightboxOpen(false);
    setActiveSlideIdx(0);
    setStreamingSlides([]);
    setProgress({
      stage: "collecting",
      message: `Préparation du dossier ${normalizedSymbol}…`,
      step: 1,
      total_steps: slideCount + 2,
    });

    try {
      const createdDeck = await generateFinanceSlidesStream(
        {
          symbol: normalizedSymbol,
          slide_count: slideCount,
          style_preset: stylePreset,
          include_web_search: includeWebSearch,
        },
        {
          signal: controller.signal,
          onProgress: (ev) => setProgress(ev),
          onSlide: (slide) => {
            setStreamingSlides((prev) => {
              const filtered = prev.filter((s) => s.slide_number !== slide.slide_number);
              const next = [...filtered, slide].sort((a, b) => a.slide_number - b.slide_number);
              setActiveSlideIdx(next.length - 1);
              return next;
            });
          },
        },
      );
      setDecks((prev) => [createdDeck, ...prev.filter((d) => d.id !== createdDeck.id)]);
      setSelectedDeckId(createdDeck.id);
      setActiveSlideIdx(0);
      setStreamingSlides([]);
    } catch (err: unknown) {
      if ((err as { name?: string })?.name !== "AbortError") {
        setErrorMsg(err instanceof Error ? err.message : "Erreur lors de la génération des slides.");
      }
    } finally {
      if (genAbortRef.current === controller) {
        genAbortRef.current = null;
      }
      setGenerating(false);
      setProgress(null);
    }
  }, [normalizedSymbol, generating, slideCount, stylePreset, includeWebSearch]);

  const handleOpenEditor = (slide: FinanceSlideItem) => {
    if (editingSlideNum === slide.slide_number) {
      setEditingSlideNum(null);
      return;
    }
    setEditingSlideNum(slide.slide_number);
    setEditBrief(slide.brief_markdown || "");
    setEditInstruction("");
  };

  const handleRegenerateSlide = async (deck: FinanceSlideDeck, slideNum: number, useEditorValues: boolean) => {
    if (regeneratingSlideNum !== null) return;
    setRegeneratingSlideNum(slideNum);
    setErrorMsg(null);
    try {
      const updated = await regenerateFinanceSlide(deck.id, slideNum, {
        brief_markdown: useEditorValues ? editBrief : undefined,
        instruction: useEditorValues && editInstruction.trim() ? editInstruction.trim() : undefined,
        style_preset: stylePreset,
      });
      setDecks((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
      setEditingSlideNum(null);
      setEditInstruction("");
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : `Impossible de régénérer la slide ${slideNum}.`);
    } finally {
      setRegeneratingSlideNum(null);
    }
  };

  const handleDeleteDeck = async (deckId: string) => {
    if (deletingId) return;
    setDeletingId(deckId);
    setErrorMsg(null);
    try {
      await deleteFinanceSlideDeck(deckId);
      setDecks((prev) => {
        const remaining = prev.filter((d) => d.id !== deckId);
        if (selectedDeckId === deckId) {
          setSelectedDeckId(remaining[0]?.id ?? null);
          setActiveSlideIdx(0);
        }
        return remaining;
      });
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : "Impossible de supprimer cette fiche.");
    } finally {
      setDeletingId(null);
    }
  };

  const progressPct =
    progress && progress.total_steps > 0
      ? Math.min(98, Math.max(10, Math.round((progress.step / progress.total_steps) * 100)))
      : 0;

  const hasReadyImage = Boolean(activeDeck?.slides.some((s) => s.status === "ready" && s.image_url));

  const renderSlideCard = (slide: FinanceSlideItem, slideIndex: number) => {
    const isRegenerating = regeneratingSlideNum === slide.slide_number;
    const isEditing = editingSlideNum === slide.slide_number && !generating && Boolean(activeDeck);

    return (
      <article key={`${activeDeck?.id ?? "stream"}-slide-${slide.slide_number}`} className={styles.slideCard}>
        <header className={styles.slideCardHead}>
          <div className={styles.slideTitleGroup}>
            <span className={styles.slideTitle}>
              Slide {slide.slide_number}/{totalSlides} — {slide.title || "Synthèse"}
            </span>
            {slide.subtitle && <span className={styles.slideSub}>{slide.subtitle}</span>}
          </div>
          <span className={styles.badge}>
            {slide.status === "ready" ? "Prête" : slide.status === "error" ? "Erreur" : "En cours"}
          </span>
        </header>

        <div className={styles.slideMedia}>
          {slide.image_url ? (
            <button
              type="button"
              className={styles.slideImgBtn}
              onClick={() => {
                setActiveSlideIdx(slideIndex);
                setLightboxOpen(true);
              }}
              title="Ouvrir en plein écran"
            >
              <img
                src={slide.image_url}
                alt={`Slide ${slide.slide_number} — ${slide.title}`}
                className={styles.slideImg}
              />
            </button>
          ) : (
            <div className={styles.slidePlaceholder}>
              <AlertTriangle size={20} />
              <span>{slide.error || "Visuel non généré pour cette slide."}</span>
            </div>
          )}
        </div>

        {!generating && activeDeck && (
          <>
            <div className={styles.slideFooter}>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {slide.image_url && (
                  <>
                    <button
                      type="button"
                      className={styles.actionBtn}
                      onClick={() => {
                        setActiveSlideIdx(slideIndex);
                        setLightboxOpen(true);
                      }}
                    >
                      <Maximize2 size={13} />
                      <span>Plein écran</span>
                    </button>
                    <a
                      href={slide.image_url}
                      download={`fiche-${activeDeck.symbol.toLowerCase()}-slide-${slide.slide_number}.png`}
                      className={styles.actionBtn}
                    >
                      <Download size={13} />
                      <span>PNG</span>
                    </a>
                  </>
                )}
              </div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                <button
                  type="button"
                  className={styles.actionBtn}
                  onClick={() => handleOpenEditor(slide)}
                  disabled={isRegenerating || isOffline}
                  title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
                >
                  <Pencil size={13} />
                  <span>{isEditing ? "Fermer le brief" : "Éditer le brief"}</span>
                </button>
                <button
                  type="button"
                  className={styles.actionBtn}
                  onClick={() => void handleRegenerateSlide(activeDeck, slide.slide_number, false)}
                  disabled={isRegenerating || isOffline}
                  title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
                >
                  <RefreshCw size={13} className={isRegenerating ? styles.spin : ""} />
                  <span>{isRegenerating ? "Dessin…" : "Régénérer"}</span>
                </button>
              </div>
            </div>

            {isEditing && (
              <div className={styles.editorBox}>
                <label style={{ fontSize: "0.76rem", fontWeight: 600 }}>
                  Contenu condensé envoyé à Nano Banana 3 :
                </label>
                <textarea
                  className={styles.textarea}
                  value={editBrief}
                  onChange={(e) => setEditBrief(e.target.value)}
                  maxLength={5000}
                />
                <input
                  type="text"
                  className={styles.input}
                  placeholder="Instruction de retouche optionnelle (ex. : grossir les scores, ajouter un post-it dividende)…"
                  value={editInstruction}
                  onChange={(e) => setEditInstruction(e.target.value)}
                  maxLength={600}
                />
                <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                  <button
                    type="button"
                    className={styles.actionBtn}
                    onClick={() => setEditingSlideNum(null)}
                  >
                    Annuler
                  </button>
                  <button
                    type="button"
                    className={styles.generateBtn}
                    style={{ marginLeft: 0, padding: "6px 12px", fontSize: "0.78rem" }}
                    onClick={() => void handleRegenerateSlide(activeDeck, slide.slide_number, true)}
                    disabled={isRegenerating || isOffline}
                    title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
                  >
                    {isRegenerating ? <LoaderCircle size={13} className={styles.spin} /> : <RefreshCw size={13} />}
                    <span>Redessiner cette slide</span>
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </article>
    );
  };

  return (
    <div className={styles.container}>
      <section className={styles.controlCard} aria-label="Paramètres de génération Fiche Slides">
        <div className={styles.headerRow}>
          <div className={styles.titleWrap}>
            <h3 className={styles.title}>
              <Sparkles size={17} />
              <span>Fiche Slides — {companyName || normalizedSymbol}</span>
            </h3>
            <p className={styles.subtitle}>
              Synthèse condensée sur 1 à 5 slides (tableaux, courbes 5 ans, scores, les + / les −, perspectives) dessinée façon carnet fun en 16:9 2K.
            </p>
          </div>
          <div className={styles.modelBadges}>
            <span className={styles.badge}>Synthèse : Gemini 4 Neon</span>
            <span className={styles.badge}>Visuels : Nano Banana 3 · 2K</span>
          </div>
        </div>

        <div className={styles.optionsGrid}>
          <div className={styles.optionGroup}>
            <span className={styles.optionLabel}>Slides :</span>
            <div className={styles.segmented} role="group" aria-label="Nombre de slides (1 à 5)">
              {SLIDE_COUNT_OPTIONS.map((cnt) => (
                <button
                  key={cnt}
                  type="button"
                  className={`${styles.segBtn} ${slideCount === cnt ? styles.segBtnActive : ""}`}
                  onClick={() => setSlideCount(cnt)}
                  disabled={generating}
                >
                  {cnt}
                </button>
              ))}
            </div>
          </div>

          <div className={styles.optionGroup}>
            <span className={styles.optionLabel}>Style :</span>
            <div className={styles.segmented} role="group" aria-label="Style visuel">
              {stylePresets.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  title={preset.tagline}
                  className={`${styles.segBtn} ${stylePreset === preset.id ? styles.segBtnActive : ""}`}
                  onClick={() => setStylePreset(preset.id)}
                  disabled={generating}
                >
                  <span
                    className={styles.swatch}
                    style={{ background: preset.colors?.accent || "#2563EB" }}
                    aria-hidden="true"
                  />
                  <span>{preset.name}</span>
                </button>
              ))}
            </div>
          </div>

          <label className={styles.checkboxLabel} title={isOffline ? OFFLINE_DISABLED_REASON : "Enrichir les perspectives et catalyseurs récents via recherche web"}>
            <input
              type="checkbox"
              checked={includeWebSearch}
              onChange={(e) => setIncludeWebSearch(e.target.checked)}
              disabled={generating || isOffline}
            />
            <Globe2 size={14} />
            <span>Perspectives web</span>
          </label>

          <button
            type="button"
            className={styles.generateBtn}
            onClick={() => void handleGenerate()}
            disabled={generating || !normalizedSymbol || isOffline}
            title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
          >
            {generating ? <LoaderCircle size={15} className={styles.spin} /> : <Sparkles size={15} />}
            <span>{generating ? "Génération en cours…" : `Générer ${slideCount} slide${slideCount > 1 ? "s" : ""}`}</span>
          </button>
        </div>
      </section>

      {errorMsg && (
        <div className={styles.errorBanner} role="alert">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <AlertTriangle size={16} />
            <span>{errorMsg}</span>
          </div>
          <button
            type="button"
            className={styles.actionBtn}
            onClick={() => setErrorMsg(null)}
            aria-label="Fermer l'alerte"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {generating && progress && (
        <div className={styles.progressCard} role="status" aria-live="polite">
          <div className={styles.progressTop}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
              <LoaderCircle size={15} className={styles.spin} />
              {progress.message}
            </span>
            <span className={styles.progressStep}>
              Étape {progress.step}/{progress.total_steps}
            </span>
          </div>
          <div className={styles.progressTrack}>
            <div className={styles.progressFill} style={{ width: `${progressPct}%` }} />
          </div>
        </div>
      )}

      {!generating && activeDeck && (
        <div className={styles.deckBar}>
          <div className={styles.deckMeta}>
            <strong>{activeDeck.company_name || activeDeck.symbol}</strong>
            <span>·</span>
            <span>{formatDeckDate(activeDeck.created_at)}</span>
            <span>·</span>
            <span>
              {activeDeck.slide_count} slide{activeDeck.slide_count > 1 ? "s" : ""}
            </span>
            {activeDeck.sources_used.length > 0 && (
              <>
                <span>·</span>
                <span>Sources : {activeDeck.sources_used.join(" + ")}</span>
              </>
            )}
          </div>
          <div className={styles.deckActions}>
            {totalSlides > 1 && (
              <div className={styles.segmented} role="group" aria-label="Mode d'affichage des slides">
                <button
                  type="button"
                  className={`${styles.segBtn} ${viewMode === "carousel" ? styles.segBtnActive : ""}`}
                  onClick={() => setViewMode("carousel")}
                  title="Vue Diaporama (navigation flèches clavier & souris)"
                >
                  <Presentation size={13} />
                  <span>Diaporama</span>
                </button>
                <button
                  type="button"
                  className={`${styles.segBtn} ${viewMode === "grid" ? styles.segBtnActive : ""}`}
                  onClick={() => setViewMode("grid")}
                  title="Vue Grille (toutes les slides côte à côte)"
                >
                  <LayoutGrid size={13} />
                  <span>Grille</span>
                </button>
              </div>
            )}
            {hasReadyImage && (
              <a
                href={getFinanceSlideDeckPdfUrl(activeDeck.id)}
                download
                className={styles.actionBtn}
              >
                <FileDown size={14} />
                <span>Télécharger PDF</span>
              </a>
            )}
            <FinanceConfirmDeleteButton
              label="Supprimer cette Fiche Slides"
              confirmLabel="Supprimer ?"
              buttonText="Supprimer"
              compact={false}
              disabled={deletingId === activeDeck.id}
              onConfirm={() => handleDeleteDeck(activeDeck.id)}
            />
          </div>
        </div>
      )}

      {totalSlides > 0 && viewMode === "carousel" && currentSlide && (
        <div className={styles.carouselWrap}>
          <div className={styles.carouselStage}>
            {totalSlides > 1 && (
              <button
                type="button"
                className={`${styles.navArrow} ${styles.navArrowPrev}`}
                onClick={goPrevSlide}
                aria-label="Slide précédente"
                title="Slide précédente (←)"
              >
                <ChevronLeft size={20} />
              </button>
            )}
            {renderSlideCard(currentSlide, safeSlideIdx)}
            {totalSlides > 1 && (
              <button
                type="button"
                className={`${styles.navArrow} ${styles.navArrowNext}`}
                onClick={goNextSlide}
                aria-label="Slide suivante"
                title="Slide suivante (→)"
              >
                <ChevronRight size={20} />
              </button>
            )}
          </div>

          {totalSlides > 1 && (
            <>
              <div className={styles.thumbStrip} role="tablist" aria-label="Sélection directe d'une slide">
                {displayedSlides.map((s, idx) => (
                  <button
                    key={`thumb-${s.slide_number}`}
                    type="button"
                    role="tab"
                    aria-selected={idx === safeSlideIdx}
                    className={`${styles.thumbBtn} ${idx === safeSlideIdx ? styles.thumbBtnActive : ""}`}
                    onClick={() => setActiveSlideIdx(idx)}
                  >
                    {s.image_url && (
                      <img src={s.image_url} alt="" className={styles.thumbPreview} aria-hidden="true" />
                    )}
                    <span className={styles.thumbLabel}>
                      {s.slide_number}. {s.title || `Slide ${s.slide_number}`}
                    </span>
                  </button>
                ))}
              </div>
              <div className={styles.navHint}>
                Astuce : utilise les flèches clavier ← / → ou les boutons / miniatures pour naviguer entre les slides.
              </div>
            </>
          )}
        </div>
      )}

      {totalSlides > 0 && viewMode === "grid" && (
        <div className={styles.slidesGrid}>
          {displayedSlides.map((slide, idx) => renderSlideCard(slide, idx))}
        </div>
      )}

      {!generating && !loadingHistory && !activeDeck && (
        <div className={styles.emptyState}>
          <Sparkles size={24} />
          <h4 className={styles.emptyTitle}>Aucune fiche slides générée pour {normalizedSymbol}</h4>
          <p className={styles.emptyDesc}>
            Choisis de <strong>1 à 5 slides</strong> puis clique sur <strong>Générer</strong> pour que{" "}
            <strong>Gemini 4 Neon</strong> condense les fondamentaux, courbes 5 ans, tableaux, scores monClair,
            les + / les − et les perspectives, illustrés par <strong>Nano Banana 3</strong>.
          </p>
        </div>
      )}

      {loadingHistory && !generating && !activeDeck && (
        <div className={styles.emptyState}>
          <LoaderCircle size={20} className={styles.spin} />
          <p className={styles.emptyDesc}>Chargement de l&apos;historique des fiches slides…</p>
        </div>
      )}

      {decks.length > 1 && (
        <section className={styles.historyBar} aria-label="Historique des fiches pour cette action">
          <span className={styles.optionLabel}>Historique pour {normalizedSymbol} ({decks.length})</span>
          <div className={styles.historyList}>
            {decks.map((d) => (
              <button
                key={d.id}
                type="button"
                className={`${styles.historyChip} ${d.id === activeDeck?.id ? styles.historyChipActive : ""}`}
                onClick={() => {
                  setSelectedDeckId(d.id);
                  setActiveSlideIdx(0);
                  setEditingSlideNum(null);
                }}
              >
                <span>{formatDeckDate(d.created_at)}</span>
                <span>·</span>
                <span>{d.slide_count}p</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {lightboxOpen && currentSlide?.image_url && (
        <div
          className={styles.lightboxBackdrop}
          role="dialog"
          aria-modal="true"
          aria-label={`Aperçu plein écran — ${currentSlide.title}`}
          onClick={(e) => {
            if (e.target === e.currentTarget) setLightboxOpen(false);
          }}
        >
          <div className={styles.lightboxContent}>
            <div className={styles.lightboxHeader}>
              <span>
                Slide {currentSlide.slide_number}/{totalSlides} — {currentSlide.title}
              </span>
              <button
                type="button"
                className={styles.actionBtn}
                onClick={() => setLightboxOpen(false)}
                aria-label="Fermer l'aperçu"
              >
                <X size={16} />
                <span>Fermer (Échap)</span>
              </button>
            </div>
            <div className={styles.lightboxStage}>
              {totalSlides > 1 && (
                <button
                  type="button"
                  className={`${styles.lightboxNavBtn} ${styles.lightboxNavPrev}`}
                  onClick={goPrevSlide}
                  aria-label="Slide précédente"
                  title="Slide précédente (←)"
                >
                  <ChevronLeft size={24} />
                </button>
              )}
              <img
                src={currentSlide.image_url}
                alt={`Slide ${currentSlide.slide_number} — ${currentSlide.title}`}
                className={styles.lightboxImg}
              />
              {totalSlides > 1 && (
                <button
                  type="button"
                  className={`${styles.lightboxNavBtn} ${styles.lightboxNavNext}`}
                  onClick={goNextSlide}
                  aria-label="Slide suivante"
                  title="Slide suivante (→)"
                >
                  <ChevronRight size={24} />
                </button>
              )}
            </div>
            {totalSlides > 1 && (
              <div className={styles.lightboxDots}>
                {displayedSlides.map((s, idx) => (
                  <button
                    key={`lb-dot-${s.slide_number}`}
                    type="button"
                    className={`${styles.lightboxDot} ${idx === safeSlideIdx ? styles.lightboxDotActive : ""}`}
                    onClick={() => setActiveSlideIdx(idx)}
                  >
                    Slide {s.slide_number}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
