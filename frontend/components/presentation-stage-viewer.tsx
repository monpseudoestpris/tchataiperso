"use client";

import { useEffect, useState } from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  CircleAlert,
  Download,
  FileCode2,
  FileDown,
  LayoutList,
  LoaderCircle,
  Maximize2,
  Minimize2,
  NotebookPen,
  Play,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
} from "lucide-react";
import type {
  PresentationDetail,
  PresentationPresetCatalog,
  PresentationSlideItem,
  PresentationSlideType,
} from "@/lib/api";
import styles from "./presentation-studio-modal.module.css";

const SLIDE_TYPE_OPTIONS: { value: PresentationSlideType; label: string }[] = [
  { value: "cover", label: "Couverture" },
  { value: "agenda", label: "Sommaire" },
  { value: "kpi", label: "Chiffres clés (KPI)" },
  { value: "bullets", label: "Points clés" },
  { value: "cards", label: "Cartes comparatives" },
  { value: "infographic", label: "Infographie / Schéma" },
  { value: "quote", label: "Citation" },
  { value: "conclusion", label: "Conclusion" },
];

type OutlineSlideCardProps = {
  slide: PresentationSlideItem;
  index: number;
  total: number;
  disabled: boolean;
  onSave: (
    slideId: string,
    patch: {
      slide_type?: PresentationSlideType;
      title?: string;
      subtitle?: string;
      speaker_notes?: string;
      image_prompt?: string;
    },
  ) => Promise<void>;
  onMove: (index: number, direction: -1 | 1) => void;
  onDelete: (slideId: string) => void;
};

function OutlineSlideCard({
  slide,
  index,
  total,
  disabled,
  onSave,
  onMove,
  onDelete,
}: OutlineSlideCardProps) {
  const [title, setTitle] = useState(slide.title);
  const [subtitle, setSubtitle] = useState(slide.subtitle);
  const [slideType, setSlideType] = useState<PresentationSlideType>(slide.slide_type);
  const [speakerNotes, setSpeakerNotes] = useState(slide.speaker_notes);
  const [imagePrompt, setImagePrompt] = useState(slide.image_prompt);
  const [saving, setSaving] = useState(false);
  const [savedTick, setSavedTick] = useState(false);

  const isDirty =
    title !== slide.title ||
    subtitle !== slide.subtitle ||
    slideType !== slide.slide_type ||
    speakerNotes !== slide.speaker_notes ||
    imagePrompt !== slide.image_prompt;

  async function handleSave() {
    if (!title.trim() || saving) return;
    setSaving(true);
    try {
      await onSave(slide.id, {
        title: title.trim(),
        subtitle,
        slide_type: slideType,
        speaker_notes: speakerNotes,
        image_prompt: imagePrompt,
      });
      setSavedTick(true);
      setTimeout(() => setSavedTick(false), 1400);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className={styles.outlineCard}>
      <div className={styles.outlineCardHeader}>
        <div className={styles.stageToolbarLeft}>
          <span className={styles.outlineIndex}>Slide {String(index + 1).padStart(2, "0")}</span>
          <select
            className={styles.selectInput}
            style={{ width: "auto", minHeight: 30 }}
            value={slideType}
            disabled={disabled || saving}
            onChange={(e) => setSlideType(e.target.value as PresentationSlideType)}
          >
            {SLIDE_TYPE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          {slide.image_status === "ready" && (
            <span className={styles.numericBadge}>Visuel prêt</span>
          )}
        </div>

        <div className={styles.outlineControls}>
          <button
            type="button"
            className={styles.iconBtn}
            style={{ width: 30, height: 30 }}
            disabled={disabled || index === 0}
            onClick={() => onMove(index, -1)}
            aria-label="Monter la diapositive"
            title="Monter"
          >
            <ArrowUp size={14} />
          </button>
          <button
            type="button"
            className={styles.iconBtn}
            style={{ width: 30, height: 30 }}
            disabled={disabled || index >= total - 1}
            onClick={() => onMove(index, 1)}
            aria-label="Descendre la diapositive"
            title="Descendre"
          >
            <ArrowDown size={14} />
          </button>
          {total > 1 && (
            <button
              type="button"
              className={styles.iconBtn}
              style={{ width: 30, height: 30 }}
              disabled={disabled}
              onClick={() => onDelete(slide.id)}
              aria-label="Supprimer la diapositive"
              title="Supprimer"
            >
              <Trash2 size={14} />
            </button>
          )}
        </div>
      </div>

      <div className={styles.outlineGrid}>
        <div className={styles.fieldGroup}>
          <label className={styles.fieldLabel}>Titre de la diapositive</label>
          <input
            type="text"
            className={styles.textInput}
            value={title}
            disabled={disabled || saving}
            onChange={(e) => setTitle(e.target.value)}
          />
          <label className={styles.fieldLabel}>Sous-titre</label>
          <input
            type="text"
            className={styles.textInput}
            value={subtitle}
            disabled={disabled || saving}
            onChange={(e) => setSubtitle(e.target.value)}
          />
        </div>

        <div className={styles.fieldGroup}>
          <label className={styles.fieldLabel}>Prompt visuel 16:9 (Nano Banana Pro)</label>
          <textarea
            className={styles.textarea}
            rows={3}
            value={imagePrompt}
            disabled={disabled || saving}
            onChange={(e) => setImagePrompt(e.target.value)}
          />
        </div>
      </div>

      <div className={styles.fieldGroup}>
        <label className={styles.fieldLabel}>Notes d&apos;orateur</label>
        <textarea
          className={styles.textarea}
          rows={2}
          value={speakerNotes}
          disabled={disabled || saving}
          onChange={(e) => setSpeakerNotes(e.target.value)}
        />
      </div>

      {(isDirty || savedTick) && (
        <div className={styles.stageToolbarRight}>
          <button
            type="button"
            className={styles.secondaryBtn}
            style={{ minHeight: 32 }}
            disabled={disabled || saving || !isDirty || !title.trim()}
            onClick={() => void handleSave()}
          >
            {saving ? (
              <LoaderCircle size={13} className={styles.spin} />
            ) : savedTick ? (
              <Check size={13} />
            ) : null}
            <span>{savedTick ? "Modifications enregistrées" : "Enregistrer cette slide"}</span>
          </button>
        </div>
      )}
    </div>
  );
}

type SlideInspectorCardProps = {
  slide: PresentationSlideItem;
  disabled: boolean;
  regenerating: boolean;
  onSaveSlide: (
    slideId: string,
    patch: { title?: string; subtitle?: string; speaker_notes?: string; image_prompt?: string },
  ) => Promise<void>;
  onRegenerateSlide: (slideId: string, customPrompt: string) => Promise<void>;
};

function SlideInspectorCard({
  slide,
  disabled,
  regenerating,
  onSaveSlide,
  onRegenerateSlide,
}: SlideInspectorCardProps) {
  const [title, setTitle] = useState(slide.title);
  const [notes, setNotes] = useState(slide.speaker_notes);
  const [imgPrompt, setImgPrompt] = useState(slide.image_prompt);
  const [saving, setSaving] = useState(false);

  const isDirty =
    title !== slide.title || notes !== slide.speaker_notes || imgPrompt !== slide.image_prompt;

  return (
    <div className={styles.inspectorPanel}>
      <div className={styles.outlineGrid}>
        <div className={styles.fieldGroup}>
          <label className={styles.fieldLabel}>
            <NotebookPen size={13} />
            <span>Titre & Notes d&apos;orateur (Slide {String(slide.position + 1).padStart(2, "0")})</span>
          </label>
          <input
            type="text"
            className={styles.textInput}
            value={title}
            disabled={disabled || saving || regenerating}
            onChange={(e) => setTitle(e.target.value)}
          />
          <textarea
            className={styles.textarea}
            rows={3}
            placeholder="Notes pour l'oral..."
            value={notes}
            disabled={disabled || saving || regenerating}
            onChange={(e) => setNotes(e.target.value)}
          />
        </div>

        <div className={styles.fieldGroup}>
          <label className={styles.fieldLabel}>
            <Sparkles size={13} />
            <span>Directive visuelle 16:9 de cette diapositive</span>
          </label>
          <textarea
            className={styles.textarea}
            rows={4}
            value={imgPrompt}
            disabled={disabled || saving || regenerating}
            onChange={(e) => setImgPrompt(e.target.value)}
          />
          <div className={styles.stageToolbarRight}>
            {isDirty && (
              <button
                type="button"
                className={styles.secondaryBtn}
                style={{ minHeight: 34 }}
                disabled={disabled || saving || regenerating || !title.trim()}
                onClick={async () => {
                  setSaving(true);
                  try {
                    await onSaveSlide(slide.id, {
                      title: title.trim(),
                      speaker_notes: notes,
                      image_prompt: imgPrompt,
                    });
                  } finally {
                    setSaving(false);
                  }
                }}
              >
                {saving ? <LoaderCircle size={13} className={styles.spin} /> : <Check size={13} />}
                <span>Sauvegarder le texte</span>
              </button>
            )}

            <button
              type="button"
              className={styles.primaryBtn}
              style={{ minHeight: 34 }}
              disabled={disabled || regenerating}
              onClick={() => void onRegenerateSlide(slide.id, imgPrompt)}
            >
              {regenerating ? (
                <LoaderCircle size={13} className={styles.spin} />
              ) : (
                <RefreshCw size={13} />
              )}
              <span>Régénérer ce visuel</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export type PresentationStageViewerProps = {
  presentation: PresentationDetail | null;
  presets: PresentationPresetCatalog | null;
  activeSlideIndex: number;
  onSelectSlideIndex: (index: number) => void;
  stageTab: "deck" | "outline";
  onChangeStageTab: (tab: "deck" | "outline") => void;
  busyState: "idle" | "planning" | "streaming";
  streamStatusText: string;
  regeneratingSlideId: string | null;
  error: string;
  onDismissError: () => void;
  onRenderSlides: (onlyMissing: boolean) => void;
  onSaveSlide: (
    slideId: string,
    patch: {
      slide_type?: PresentationSlideType;
      title?: string;
      subtitle?: string;
      speaker_notes?: string;
      image_prompt?: string;
    },
  ) => Promise<void>;
  onAddSlide: () => Promise<void>;
  onDeleteSlide: (slideId: string) => Promise<void>;
  onMoveSlide: (index: number, direction: -1 | 1) => Promise<void>;
  onRegenerateSlide: (slideId: string, customPrompt: string) => Promise<void>;
  presenterOpen: boolean;
  onTogglePresenter: (open: boolean) => void;
  hiddenOnMobile?: boolean;
};

export function PresentationStageViewer({
  presentation,
  presets,
  activeSlideIndex,
  onSelectSlideIndex,
  stageTab,
  onChangeStageTab,
  busyState,
  streamStatusText,
  regeneratingSlideId,
  error,
  onDismissError,
  onRenderSlides,
  onSaveSlide,
  onAddSlide,
  onDeleteSlide,
  onMoveSlide,
  onRegenerateSlide,
  presenterOpen,
  onTogglePresenter,
  hiddenOnMobile = false,
}: PresentationStageViewerProps) {
  const [showInspector, setShowInspector] = useState(true);

  const slides = presentation?.slides ?? [];
  const clampedIdx = slides.length > 0 ? Math.min(activeSlideIndex, slides.length - 1) : 0;
  const currentSlide = slides[clampedIdx] ?? null;

  const activeStyleColors =
    presets?.styles.find((s) => s.id === presentation?.style_preset)?.colors ?? {
      bg: "#FAF7F2",
      surface: "#FFFFFF",
      ink: "#182232",
      muted: "#5B677A",
      accent: "#3B5BDB",
    };

  useEffect(() => {
    if (!presenterOpen) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.stopPropagation();
        onTogglePresenter(false);
      } else if (e.key === "ArrowRight" || e.key === "PageDown") {
        onSelectSlideIndex(Math.min(slides.length - 1, clampedIdx + 1));
      } else if (e.key === "ArrowLeft" || e.key === "PageUp") {
        onSelectSlideIndex(Math.max(0, clampedIdx - 1));
      }
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [presenterOpen, clampedIdx, slides.length, onSelectSlideIndex, onTogglePresenter]);

  function renderSlideVisualContent(slide: PresentationSlideItem) {
    const isRegen = regeneratingSlideId === slide.id || slide.image_status === "generating";

    if (presentation?.render_mode === "visual_deck") {
      if (slide.image_url && !isRegen) {
        return (
          <img
            src={slide.image_url}
            alt={slide.title}
            className={styles.fullSlideImg}
          />
        );
      }
      return (
        <div
          className={styles.slideGeneratingPlaceholder}
          style={{ color: activeStyleColors.ink }}
        >
          {isRegen || busyState === "streaming" ? (
            <>
              <LoaderCircle size={26} className={styles.spin} />
              <strong>Composition 16:9 en cours pour « {slide.title} »…</strong>
              <span>Le modèle visuel assemble la planche graphique et la typographie.</span>
            </>
          ) : slide.image_status === "error" ? (
            <>
              <CircleAlert size={24} />
              <strong>Échec du rendu de cette planche</strong>
              <span>{slide.image_error || "Vous pouvez relancer uniquement cette diapositive ci-dessous."}</span>
              <button
                type="button"
                className={styles.primaryBtn}
                onClick={() => void onRegenerateSlide(slide.id, slide.image_prompt)}
              >
                <RefreshCw size={14} />
                <span>Réessayer cette diapositive</span>
              </button>
            </>
          ) : (
            <>
              <Sparkles size={24} />
              <strong>{slide.title}</strong>
              <span>Plan prêt — lancez le rendu visuel pour générer la planche 16:9.</span>
            </>
          )}
        </div>
      );
    }

    // Mode Diaporama Hybride (HTML net + illustration IA)
    const c = slide.content_json || {};
    const hasMedia = Boolean(slide.image_url) || isRegen;
    return (
      <div
        className={`${styles.hybridStageGrid} ${!hasMedia ? styles.hybridStageSingle : ""}`}
        style={{ color: activeStyleColors.ink }}
      >
        <div className={styles.hybridTextCol}>
          {slide.category && (
            <span
              className={styles.hybridSlideCategory}
              style={{ color: activeStyleColors.accent }}
            >
              {slide.category}
            </span>
          )}
          <h3 className={styles.hybridSlideTitle}>{slide.title}</h3>
          {slide.subtitle && <p className={styles.hybridSlideSub}>{slide.subtitle}</p>}

          {Array.isArray(c.kpis) && c.kpis.length > 0 && (
            <div className={styles.hybridKpiRow}>
              {c.kpis.map((k, idx) => (
                <div
                  key={`${slide.id}-kpi-${idx}`}
                  className={styles.hybridKpiBox}
                  style={{ backgroundColor: activeStyleColors.surface }}
                >
                  <div
                    className={styles.hybridKpiValue}
                    style={{ color: activeStyleColors.accent }}
                  >
                    {k.value}
                  </div>
                  <div style={{ fontSize: 11.5, opacity: 0.82 }}>{k.label}</div>
                </div>
              ))}
            </div>
          )}

          {Array.isArray(c.bullets) && c.bullets.length > 0 && (
            <ul className={styles.hybridBullets}>
              {c.bullets.map((b, idx) => (
                <li key={`${slide.id}-b-${idx}`}>
                  {b.bold ? <strong>{b.bold} : </strong> : null}
                  {b.text}
                </li>
              ))}
            </ul>
          )}

          {Array.isArray(c.cards) && c.cards.length > 0 && (
            <div className={styles.hybridKpiRow}>
              {c.cards.map((card, idx) => (
                <div
                  key={`${slide.id}-c-${idx}`}
                  className={styles.hybridKpiBox}
                  style={{ backgroundColor: activeStyleColors.surface }}
                >
                  <strong style={{ fontSize: 12.5 }}>{card.title}</strong>
                  <p style={{ margin: "4px 0 0", fontSize: 11.5, opacity: 0.85 }}>{card.text}</p>
                </div>
              ))}
            </div>
          )}

          {c.quote && (
            <blockquote
              style={{
                margin: "6px 0 0",
                padding: "10px 14px",
                borderLeft: `3px solid ${activeStyleColors.accent}`,
                backgroundColor: activeStyleColors.surface,
                borderRadius: "0 8px 8px 0",
                fontSize: 13,
              }}
            >
              « {c.quote} »{c.author ? ` — ${c.author}` : ""}
            </blockquote>
          )}

          {Array.isArray(c.takeaways) && c.takeaways.length > 0 && (
            <ul className={styles.hybridBullets}>
              {c.takeaways.map((t, idx) => (
                <li key={`${slide.id}-t-${idx}`}>{t}</li>
              ))}
            </ul>
          )}
        </div>

        {hasMedia && (
          <div
            className={styles.hybridImgBox}
            style={{ backgroundColor: activeStyleColors.surface }}
          >
            {isRegen ? (
              <LoaderCircle size={22} className={styles.spin} />
            ) : slide.image_url ? (
              <img src={slide.image_url} alt={slide.title} />
            ) : null}
          </div>
        )}
      </div>
    );
  }

  return (
    <section
      className={`${styles.stagePane} ${hiddenOnMobile ? styles.hiddenMobilePane : ""}`}
      aria-label="Aperçu et édition du diaporama"
    >
      {error && (
        <div className={styles.errorBanner} role="alert">
          <div className={styles.stageToolbarLeft}>
            <CircleAlert size={15} />
            <span>{error}</span>
          </div>
          <button type="button" className={styles.secondaryBtn} style={{ minHeight: 28 }} onClick={onDismissError}>
            Fermer
          </button>
        </div>
      )}

      {busyState !== "idle" && (
        <div className={styles.progressBanner} role="status" aria-live="polite">
          <div className={styles.stageToolbarLeft}>
            <LoaderCircle size={15} className={styles.spin} />
            <span>{streamStatusText || "Traitement IA en cours…"}</span>
          </div>
          {presentation && (
            <span>
              {presentation.ready_images_count} / {presentation.slides_count} visuels prêts
            </span>
          )}
        </div>
      )}

      {!presentation ? (
        <div className={styles.emptyStage}>
          <div className={styles.emptyIconBox}>
            <Sparkles size={24} />
          </div>
          <h3 className={styles.emptyTitle}>Votre Studio Présentations type NotebookLM</h3>
          <p className={styles.emptyDesc}>
            Ajoutez une consigne, collez vos notes ou importez un PDF / document Word (<code>.doc</code>,{" "}
            <code>.docx</code>) dans la colonne de gauche, choisissez l&apos;un des 8 styles visuels et lancez{" "}
            <strong>Nano Banana Pro</strong> pour composer un deck 16:9 complet.
          </p>
        </div>
      ) : (
        <>
          <div className={styles.stageToolbar}>
            <div className={styles.stageToolbarLeft}>
              <div className={styles.segmented} style={{ width: 250 }}>
                <button
                  type="button"
                  className={`${styles.segBtn} ${stageTab === "deck" ? styles.segBtnActive : ""}`}
                  onClick={() => onChangeStageTab("deck")}
                >
                  <Play size={12} style={{ display: "inline", marginRight: 5 }} />
                  Diaporama ({slides.length})
                </button>
                <button
                  type="button"
                  className={`${styles.segBtn} ${stageTab === "outline" ? styles.segBtnActive : ""}`}
                  onClick={() => onChangeStageTab("outline")}
                >
                  <LayoutList size={12} style={{ display: "inline", marginRight: 5 }} />
                  Plan & Storyboard
                </button>
              </div>

              {presentation.ready_images_count < presentation.slides_count && busyState === "idle" && (
                <button
                  type="button"
                  className={styles.primaryBtn}
                  style={{ minHeight: 34 }}
                  onClick={() => onRenderSlides(true)}
                >
                  <Sparkles size={14} />
                  <span>
                    Générer les visuels manquants ({presentation.slides_count - presentation.ready_images_count})
                  </span>
                </button>
              )}
            </div>

            <div className={styles.stageToolbarRight}>
              <button
                type="button"
                className={styles.secondaryBtn}
                style={{ minHeight: 34 }}
                onClick={() => onTogglePresenter(true)}
                disabled={slides.length === 0}
                title="Ouvrir le mode Présentateur plein écran avec notes d'orateur"
              >
                <Maximize2 size={14} />
                <span>Présenter</span>
              </button>

              <a
                href={presentation.pdf_url}
                download
                className={styles.secondaryBtn}
                style={{ minHeight: 34, textDecoration: "none" }}
                title="Télécharger la présentation en PDF 16:9"
              >
                <FileDown size={14} />
                <span>PDF 16:9</span>
              </a>

              <a
                href={presentation.html_download_url}
                download
                className={styles.secondaryBtn}
                style={{ minHeight: 34, textDecoration: "none" }}
                title="Télécharger le diaporama HTML5 autonome hors-ligne"
              >
                <FileCode2 size={14} />
                <span>HTML autonome</span>
              </a>
            </div>
          </div>

          {stageTab === "outline" ? (
            <div className={styles.outlineScroll}>
              {slides.map((s, idx) => (
                <OutlineSlideCard
                  key={`${s.id}-${s.updated_at}`}
                  slide={s}
                  index={idx}
                  total={slides.length}
                  disabled={busyState !== "idle"}
                  onSave={onSaveSlide}
                  onMove={(i, dir) => void onMoveSlide(i, dir)}
                  onDelete={(sid) => void onDeleteSlide(sid)}
                />
              ))}

              <div className={styles.stageToolbarLeft}>
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  disabled={busyState !== "idle" || slides.length >= 24}
                  onClick={() => void onAddSlide()}
                >
                  <Plus size={14} />
                  <span>Ajouter une diapositive</span>
                </button>

                <button
                  type="button"
                  className={styles.primaryBtn}
                  disabled={busyState !== "idle"}
                  onClick={() => {
                    onChangeStageTab("deck");
                    onRenderSlides(false);
                  }}
                >
                  <Sparkles size={14} />
                  <span>Générer / actualiser tous les visuels 16:9 ({slides.length})</span>
                </button>
              </div>
            </div>
          ) : (
            <div className={styles.deckBody}>
              {currentSlide && (
                <>
                  <div
                    className={styles.canvas16x9}
                    style={{ backgroundColor: activeStyleColors.bg }}
                  >
                    {renderSlideVisualContent(currentSlide)}
                  </div>

                  {/* Barre de navigation rapide sous la scène 16:9 */}
                  <div
                    className={styles.stageToolbar}
                    style={{
                      maxWidth: 920,
                      width: "100%",
                      margin: "0 auto",
                      borderRadius: 10,
                      border: "1px solid var(--border-subtle)",
                    }}
                  >
                    <div className={styles.stageToolbarLeft}>
                      <button
                        type="button"
                        className={styles.iconBtn}
                        style={{ width: 32, height: 32 }}
                        disabled={clampedIdx <= 0}
                        onClick={() => onSelectSlideIndex(clampedIdx - 1)}
                        aria-label="Diapositive précédente"
                      >
                        <ArrowLeft size={15} />
                      </button>
                      <span className={styles.numericBadge}>
                        Slide {String(clampedIdx + 1).padStart(2, "0")} /{" "}
                        {String(slides.length).padStart(2, "0")}
                      </span>
                      <button
                        type="button"
                        className={styles.iconBtn}
                        style={{ width: 32, height: 32 }}
                        disabled={clampedIdx >= slides.length - 1}
                        onClick={() => onSelectSlideIndex(clampedIdx + 1)}
                        aria-label="Diapositive suivante"
                      >
                        <ArrowRight size={15} />
                      </button>
                    </div>

                    <div className={styles.stageToolbarRight}>
                      {currentSlide.image_download_url && (
                        <a
                          href={currentSlide.image_download_url}
                          download
                          className={styles.secondaryBtn}
                          style={{ minHeight: 32, textDecoration: "none" }}
                        >
                          <Download size={13} />
                          <span>Image PNG</span>
                        </a>
                      )}
                      <button
                        type="button"
                        className={styles.secondaryBtn}
                        style={{ minHeight: 32 }}
                        onClick={() => setShowInspector((v) => !v)}
                      >
                        <NotebookPen size={13} />
                        <span>{showInspector ? "Masquer retouche & notes" : "Retouche & notes"}</span>
                      </button>
                    </div>
                  </div>

                  {/* Pellicule de miniatures */}
                  <div
                    className={styles.filmstrip}
                    style={{ maxWidth: 920, width: "100%", margin: "0 auto" }}
                  >
                    {slides.map((s, idx) => (
                      <button
                        key={s.id}
                        type="button"
                        className={`${styles.thumbBtn} ${idx === clampedIdx ? styles.thumbBtnActive : ""}`}
                        onClick={() => onSelectSlideIndex(idx)}
                      >
                        <div className={styles.thumbPreview}>
                          {s.image_url ? (
                            <img src={s.image_url} alt={s.title} />
                          ) : s.image_status === "generating" ? (
                            <LoaderCircle size={14} className={styles.spin} />
                          ) : (
                            <span>{String(idx + 1).padStart(2, "0")}</span>
                          )}
                        </div>
                        <span className={styles.thumbCaption}>
                          {String(idx + 1).padStart(2, "0")} · {s.title}
                        </span>
                      </button>
                    ))}
                  </div>

                  {showInspector && (
                    <SlideInspectorCard
                      key={`${currentSlide.id}-${currentSlide.updated_at}`}
                      slide={currentSlide}
                      disabled={busyState !== "idle"}
                      regenerating={regeneratingSlideId === currentSlide.id}
                      onSaveSlide={onSaveSlide}
                      onRegenerateSlide={onRegenerateSlide}
                    />
                  )}
                </>
              )}
            </div>
          )}
        </>
      )}

      {/* Mode Présentateur Plein Écran avec Notes d'orateur */}
      {presenterOpen && presentation && currentSlide && (
        <div className={styles.presenterOverlay} role="dialog" aria-modal="true" aria-label="Mode Présentateur">
          <div className={styles.presenterMain}>
            <div
              className={styles.canvas16x9}
              style={{ maxWidth: 1120, backgroundColor: activeStyleColors.bg }}
            >
              {renderSlideVisualContent(currentSlide)}
            </div>
            <div className={styles.stageToolbarLeft}>
              <button
                type="button"
                className={styles.secondaryBtn}
                disabled={clampedIdx <= 0}
                onClick={() => onSelectSlideIndex(clampedIdx - 1)}
              >
                <ArrowLeft size={15} />
                <span>Précédente</span>
              </button>
              <span className={styles.numericBadge}>
                {String(clampedIdx + 1).padStart(2, "0")} / {String(slides.length).padStart(2, "0")}
              </span>
              <button
                type="button"
                className={styles.secondaryBtn}
                disabled={clampedIdx >= slides.length - 1}
                onClick={() => onSelectSlideIndex(clampedIdx + 1)}
              >
                <span>Suivante</span>
                <ArrowRight size={15} />
              </button>
            </div>
          </div>

          <aside className={styles.presenterNotes}>
            <div className={styles.stageToolbar} style={{ background: "transparent", padding: 0, border: 0 }}>
              <strong>Notes d&apos;orateur</strong>
              <button
                type="button"
                className={styles.secondaryBtn}
                style={{ minHeight: 32 }}
                onClick={() => onTogglePresenter(false)}
              >
                <Minimize2 size={14} />
                <span>Quitter (Échap)</span>
              </button>
            </div>
            <div style={{ fontSize: 13, opacity: 0.75 }}>{currentSlide.title}</div>
            <div className={styles.presenterNotesBody}>
              {currentSlide.speaker_notes || "Aucune note d'orateur renseignée pour cette diapositive."}
            </div>
          </aside>
        </div>
      )}
    </section>
  );
}
