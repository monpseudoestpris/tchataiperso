"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  Edit3,
  ExternalLink,
  FileCode2,
  Image as ImageIcon,
  Layers,
  LoaderCircle,
  Maximize2,
  Minimize2,
  Play,
  Presentation,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  X,
} from "lucide-react";
import {
  deletePresentation,
  fetchPresentation,
  fetchPresentationPresets,
  regeneratePresentationSlide,
  streamPresentationRender,
  updatePresentationSlide,
  type PresentationDetail,
  type PresentationPresetCatalog,
  type PresentationSlideItem,
} from "@/lib/api";
import { MathMarkdown } from "@/components/math-markdown";
import {
  createSlidesFromCourse,
  deleteCourseArtifact,
  formatVertexModelShort,
  type CourseArtifactItem,
  type CourseDetail,
} from "@/lib/courses-api";
import styles from "./course-studio-modal.module.css";

interface CourseSlidesPanelProps {
  course: CourseDetail;
  slideArtifacts: CourseArtifactItem[];
  onUpdated: () => Promise<void>;
  onOpenPresentation?: (presentationId: string) => void;
  onPendingChange?: (count: number) => void;
}

function slideContentToMarkdown(slide: PresentationSlideItem): string {
  const c = slide.content_json || {};
  const parts: string[] = [];
  if (slide.subtitle) parts.push(`*${slide.subtitle}*`);
  if (c.agenda_items && c.agenda_items.length > 0) {
    parts.push(c.agenda_items.map((item, i) => `${i + 1}. ${item}`).join("\n"));
  }
  if (c.kpis && c.kpis.length > 0) {
    parts.push(c.kpis.map((k) => `- **${k.value}** — ${k.label}`).join("\n"));
  }
  if (c.bullets && c.bullets.length > 0) {
    parts.push(
      c.bullets
        .map((b) => {
          if (typeof b === "string") return `- ${b}`;
          const bold = b.bold ? `**${b.bold}** : ` : "";
          return `- ${bold}${b.text || ""}`;
        })
        .join("\n"),
    );
  }
  if (c.cards && c.cards.length > 0) {
    parts.push(
      c.cards
        .map((card) => `- **${card.title}**${card.badge ? ` (${card.badge})` : ""} : ${card.text}`)
        .join("\n"),
    );
  }
  if (c.quote) {
    parts.push(`> « ${c.quote} »${c.author ? `\n> — *${c.author}*` : ""}`);
  }
  if (c.takeaway) {
    parts.push(`> **À retenir :** ${c.takeaway}`);
  }
  if (c.takeaways && c.takeaways.length > 0) {
    parts.push(c.takeaways.map((t) => `- ${t}`).join("\n"));
  }
  return parts.join("\n\n") || slide.speaker_notes || "*Contenu en attente.*";
}

export function CourseSlidesPanel({
  course,
  slideArtifacts,
  onUpdated,
  onOpenPresentation,
  onPendingChange,
}: CourseSlidesPanelProps) {
  const [presets, setPresets] = useState<PresentationPresetCatalog | null>(null);
  const [showOptions, setShowOptions] = useState(false);

  // Paramètres de génération
  const [slidesMode, setSlidesMode] = useState<"visual_images" | "text_only">("visual_images");
  const [deckFormat, setDeckFormat] = useState<"detailed" | "presenter">("detailed");
  const [slidesLength, setSlidesLength] = useState<"short" | "standard" | "long">("standard");
  const [stylePreset, setStylePreset] = useState("notebook_editorial");
  const [imageModel, setImageModel] = useState("google/gemini-3.1-flash-image");
  const [customStyle, setCustomStyle] = useState("");
  const [slidesPrompt, setSlidesPrompt] = useState("");
  const [autoRenderImages, setAutoRenderImages] = useState(false);

  // État actif de la présentation intégrée
  const [activePres, setActivePres] = useState<PresentationDetail | null>(null);
  const [loadingPres, setLoadingPres] = useState(false);
  const [activeSlideIdx, setActiveSlideIdx] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);

  // Génération & rendu progressif SSE
  const [generatingPlan, setGeneratingPlan] = useState(false);
  const [renderingImages, setRenderingImages] = useState(false);
  const [renderProgress, setRenderProgress] = useState<{ done: number; total: number; label: string } | null>(null);
  const renderAbortRef = useRef<AbortController | null>(null);

  // Édition rapide d'une slide du storyboard
  const [editingSlideId, setEditingSlideId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftSubtitle, setDraftSubtitle] = useState("");
  const [draftNotes, setDraftNotes] = useState("");
  const [draftImagePrompt, setDraftImagePrompt] = useState("");
  const [savingSlide, setSavingSlide] = useState(false);
  const [regeneratingSlideId, setRegeneratingSlideId] = useState<string | null>(null);

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const pendingCount = (generatingPlan ? 1 : 0) + (renderingImages ? 1 : 0) + (regeneratingSlideId ? 1 : 0);
  useEffect(() => {
    onPendingChange?.(pendingCount);
  }, [pendingCount, onPendingChange]);

  // Charge les presets de styles du Studio Présentations
  useEffect(() => {
    let active = true;
    fetchPresentationPresets()
      .then((res) => {
        if (active) setPresets(res);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  // Charge automatiquement la dernière présentation liée au cours
  const firstPresId = String(slideArtifacts[0]?.payload.presentation_id || "");
  const loadPresentationById = useCallback(async (presId: string) => {
    if (!presId) {
      setActivePres(null);
      return;
    }
    setLoadingPres(true);
    setError(null);
    try {
      const detail = await fetchPresentation(presId);
      setActivePres(detail);
      setActiveSlideIdx(0);
      setEditingSlideId(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Impossible de charger la présentation.");
    } finally {
      setLoadingPres(false);
    }
  }, []);

  useEffect(() => {
    if (!firstPresId || activePres?.id === firstPresId) return;
    let active = true;
    const controller = new AbortController();
    fetchPresentation(firstPresId, controller.signal)
      .then((detail) => {
        if (!active) return;
        setActivePres(detail);
        setActiveSlideIdx(0);
        setEditingSlideId(null);
      })
      .catch((e) => {
        if (!active || (e instanceof DOMException && e.name === "AbortError")) return;
        setError(e instanceof Error ? e.message : "Impossible de charger la présentation.");
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [firstPresId, activePres?.id]);

  // Nettoyage SSE au démontage
  useEffect(() => {
    return () => {
      renderAbortRef.current?.abort();
    };
  }, []);

  const slides = activePres?.slides || [];
  const safeSlideIdx = Math.min(activeSlideIdx, Math.max(0, slides.length - 1));
  const currentSlide = slides[safeSlideIdx] || null;

  // Raccourcis clavier en mode plein écran
  useEffect(() => {
    if (!fullscreen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.stopPropagation();
        setFullscreen(false);
      } else if (e.key === "ArrowRight" || e.key === " ") {
        e.preventDefault();
        setActiveSlideIdx((i) => Math.min(slides.length - 1, i + 1));
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        setActiveSlideIdx((i) => Math.max(0, i - 1));
      }
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [fullscreen, slides.length]);

  const startStreamRender = useCallback(async (presId: string, onlyMissing: boolean) => {
    renderAbortRef.current?.abort();
    const controller = new AbortController();
    renderAbortRef.current = controller;
    setRenderingImages(true);
    setError(null);
    setRenderProgress({ done: 0, total: 1, label: "Démarrage du rendu des planches 16:9…" });

    try {
      await streamPresentationRender(
        presId,
        { only_missing: onlyMissing },
        controller.signal,
        (event) => {
          if (event.type === "status") {
            setRenderProgress((prev) => ({
              done: prev?.done ?? 0,
              total: prev?.total ?? 1,
              label: event.data.message || "Génération en cours…",
            }));
          } else if (event.type === "slide_started") {
            setRenderProgress((prev) => ({
              done: prev?.done ?? 0,
              total: event.data.total || prev?.total || 1,
              label: `Slide ${event.data.position + 1}/${event.data.total} : ${event.data.title}`,
            }));
            setActivePres((prev) =>
              prev && prev.id === presId
                ? {
                    ...prev,
                    slides: prev.slides.map((s) =>
                      s.id === event.data.slide_id ? { ...s, image_status: "generating", image_error: "" } : s,
                    ),
                  }
                : prev,
            );
          } else if (event.type === "slide_ready") {
            setRenderProgress({
              done: event.data.completed,
              total: event.data.total_targets || event.data.total || 1,
              label: `Slide ${event.data.slide.position + 1} prête !`,
            });
            setActivePres((prev) =>
              prev && prev.id === presId
                ? {
                    ...prev,
                    slides: prev.slides.map((s) =>
                      s.id === event.data.slide.id ? event.data.slide : s,
                    ),
                  }
                : prev,
            );
          } else if (event.type === "slide_error") {
            setActivePres((prev) =>
              prev && prev.id === presId
                ? {
                    ...prev,
                    slides: prev.slides.map((s) =>
                      s.id === event.data.slide_id
                        ? { ...s, image_status: "error", image_error: event.data.error }
                        : s,
                    ),
                  }
                : prev,
            );
          } else if (event.type === "done") {
            setActivePres(event.data.presentation);
            setNotice("Toutes les planches 16:9 sont prêtes !");
            setTimeout(() => setNotice(null), 3500);
          }
        },
      );
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError")) {
        setError(e instanceof Error ? e.message : "Erreur pendant le rendu des images.");
      }
    } finally {
      setRenderingImages(false);
      setRenderProgress(null);
      if (renderAbortRef.current === controller) {
        renderAbortRef.current = null;
      }
    }
  }, []);

  async function handleGenerateStoryboardAndSlides() {
    setGeneratingPlan(true);
    setError(null);
    setNotice(null);
    try {
      const res = await createSlidesFromCourse(course.id, {
        mode: slidesMode,
        deck_format: deckFormat,
        length_preset: slidesLength,
        style_preset: stylePreset,
        custom_style: customStyle,
        image_model: slidesMode === "visual_images" ? imageModel : "",
        prompt: slidesPrompt,
      });
      setSlidesPrompt("");
      if (res.presentation) {
        setActivePres(res.presentation);
        setActiveSlideIdx(0);
        setEditingSlideId(null);
      } else if (res.presentation_id) {
        await loadPresentationById(res.presentation_id);
      }
      await onUpdated();
      setGeneratingPlan(false);

      // Enchaîne automatiquement le rendu visuel 16:9 uniquement si l'option explicite a été cochée
      if (slidesMode === "visual_images" && autoRenderImages && res.presentation_id) {
        await startStreamRender(res.presentation_id, false);
      } else {
        setNotice("Storyboard prêt ! Relis ou modifie les slides, puis clique sur « Valider & Générer les slides 16:9 ».");
        setTimeout(() => setNotice(null), 5000);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erreur de création du storyboard.");
      setGeneratingPlan(false);
    }
  }

  function startEditSlide(slide: PresentationSlideItem) {
    setEditingSlideId(slide.id);
    setDraftTitle(slide.title);
    setDraftSubtitle(slide.subtitle || "");
    setDraftNotes(slide.speaker_notes || "");
    setDraftImagePrompt(slide.image_prompt || "");
  }

  async function handleSaveSlide(andRegenerate: boolean) {
    if (!activePres || !editingSlideId) return;
    setSavingSlide(true);
    setError(null);
    try {
      const updated = await updatePresentationSlide(activePres.id, editingSlideId, {
        title: draftTitle,
        subtitle: draftSubtitle,
        speaker_notes: draftNotes,
        image_prompt: draftImagePrompt,
      });
      setActivePres((prev) =>
        prev ? { ...prev, slides: prev.slides.map((s) => (s.id === updated.id ? updated : s)) } : prev,
      );
      setEditingSlideId(null);
      if (andRegenerate && activePres.render_mode === "visual_deck") {
        await handleRegenerateSingleSlide(updated.id, draftImagePrompt);
      } else {
        setNotice("Slide du storyboard mise à jour.");
        setTimeout(() => setNotice(null), 2500);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erreur de sauvegarde de la slide.");
    } finally {
      setSavingSlide(false);
    }
  }

  async function handleRegenerateSingleSlide(slideId: string, overridePrompt?: string) {
    if (!activePres) return;
    setRegeneratingSlideId(slideId);
    setError(null);
    try {
      const updated = await regeneratePresentationSlide(activePres.id, slideId, {
        image_prompt: overridePrompt,
      });
      setActivePres((prev) =>
        prev ? { ...prev, slides: prev.slides.map((s) => (s.id === updated.id ? updated : s)) } : prev,
      );
      setNotice(`Planche #${updated.position + 1} regénérée fidèlement au storyboard !`);
      setTimeout(() => setNotice(null), 3000);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erreur lors de la regénération de la slide.");
    } finally {
      setRegeneratingSlideId(null);
    }
  }

  async function handleDeleteDeck(art: CourseArtifactItem) {
    const presId = String(art.payload.presentation_id || "");
    try {
      if (presId) {
        await deletePresentation(presId).catch(() => undefined);
      }
      await deleteCourseArtifact(course.id, art.id);
      if (activePres?.id === presId) {
        setActivePres(null);
      }
      await onUpdated();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erreur de suppression du diaporama.");
    }
  }

  const missingImagesCount = activePres
    ? activePres.slides.filter((s) => s.image_status !== "ready" && s.image_status !== "none").length
    : 0;

  return (
    <div className={styles.card}>
      <div className={styles.cardHeader}>
        <div>
          <h3 className={styles.cardTitle}>
            <Presentation size={17} style={{ display: "inline", marginRight: 6 }} />
            Slides de révision intégrés (Storyboard + Planches 16:9)
          </h3>
          <p style={{ margin: "3px 0 0", fontSize: 12, color: "var(--muted)" }}>
            Génère automatiquement le storyboard fidèle au cours puis chaque slide visuelle 16:9 directement ici.
          </p>
        </div>
        <button
          type="button"
          className={`${styles.pill} ${showOptions ? styles.pillActive : ""}`}
          onClick={() => setShowOptions((v) => !v)}
        >
          <SlidersHorizontal size={12} /> {showOptions ? "Masquer options" : "Options avancées"}
        </button>
      </div>

      {error && (
        <div className={styles.errorBanner}>
          <span>{error}</span>
          <button type="button" className={styles.btn} onClick={() => setError(null)}>
            Fermer
          </button>
        </div>
      )}

      {notice && (
        <div
          style={{
            padding: "9px 14px",
            borderRadius: 10,
            marginBottom: 12,
            fontSize: 12.5,
            fontWeight: 600,
            background: "rgba(22, 163, 74, 0.12)",
            border: "1px solid rgba(22, 163, 74, 0.35)",
            color: "#15803d",
            display: "flex",
            alignItems: "center",
            gap: 8,
          }}
        >
          <Check size={14} /> {notice}
        </div>
      )}

      {/* Barre simple 1-clic */}
      <div className={styles.slidesQuickBar}>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
          <button
            type="button"
            className={`${styles.pill} ${slidesMode === "visual_images" ? styles.pillActive : ""}`}
            onClick={() => setSlidesMode("visual_images")}
          >
            <ImageIcon size={12} /> Planches 16:9 illustrées
          </button>
          <button
            type="button"
            className={`${styles.pill} ${slidesMode === "text_only" ? styles.pillActive : ""}`}
            onClick={() => setSlidesMode("text_only")}
          >
            <Layers size={12} /> Diapos textuelles rapides
          </button>
          <select
            className={styles.select}
            style={{ width: "auto" }}
            value={slidesLength}
            onChange={(e) => setSlidesLength(e.target.value as "short" | "standard" | "long")}
            aria-label="Nombre de slides"
          >
            <option value="short">Courte (~6 slides)</option>
            <option value="standard">Standard (~10 slides)</option>
            <option value="long">Approfondie (~15 slides)</option>
          </select>
        </div>

        <button
          type="button"
          className={`${styles.btn} ${styles.btnPrimary}`}
          disabled={generatingPlan || renderingImages}
          onClick={() => void handleGenerateStoryboardAndSlides()}
        >
          {generatingPlan ? (
            <>
              <LoaderCircle size={15} className="animate-spin" /> Création du storyboard…
            </>
          ) : renderingImages ? (
            <>
              <LoaderCircle size={15} className="animate-spin" /> Rendu des slides…
            </>
          ) : (
            <>
              <Sparkles size={15} />
              {slidesMode === "visual_images" && autoRenderImages
                ? "Générer Storyboard + Slides"
                : "Générer le Storyboard"}
            </>
          )}
        </button>
      </div>

      {/* Options paramétrables dépliables */}
      {showOptions && (
        <div className={styles.slidesOptionsPanel}>
          <div className={styles.slidesOptionsGrid}>
            <div>
              <label style={{ fontSize: 11.5, fontWeight: 700, display: "block", marginBottom: 4 }}>
                Densité du contenu
              </label>
              <select
                className={styles.select}
                value={deckFormat}
                onChange={(e) => setDeckFormat(e.target.value as "detailed" | "presenter")}
              >
                <option value="detailed">Détaillé (auto-portant pour réviser seul)</option>
                <option value="presenter">Aéré / Oral (1 idée choc par slide)</option>
              </select>
            </div>

            <div>
              <label style={{ fontSize: 11.5, fontWeight: 700, display: "block", marginBottom: 4 }}>
                Style visuel
              </label>
              <select
                className={styles.select}
                value={stylePreset}
                onChange={(e) => setStylePreset(e.target.value)}
              >
                {(presets?.styles || [
                  { id: "notebook_editorial", name: "Notebook Éditorial (Chaleureux)" },
                  { id: "midnight_keynote", name: "Midnight Keynote (Sombre & Neon)" },
                  { id: "academic_slate", name: "Académique Ardoise (Sérieux)" },
                  { id: "warm_minimal", name: "Minimaliste Crème" },
                ]).map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label style={{ fontSize: 11.5, fontWeight: 700, display: "block", marginBottom: 4 }}>
                Modèle d&apos;image 16:9
              </label>
              <select
                className={styles.select}
                value={imageModel}
                onChange={(e) => setImageModel(e.target.value)}
                disabled={slidesMode === "text_only"}
              >
                <option value="google/gemini-3.1-flash-image">Nano Banana 2 (Rapide · sans blocage quota)</option>
                <option value="google/gemini-3-pro-image">Nano Banana Pro (Qualité max · repli auto si 429)</option>
                <option value="google/gemini-3.1-flash-lite-image">Nano Banana 2 Lite (Ultra-rapide)</option>
              </select>
            </div>

            <div>
              <label style={{ fontSize: 11.5, fontWeight: 700, display: "block", marginBottom: 4 }}>
                Style personnalisé (optionnel)
              </label>
              <input
                className={styles.input}
                placeholder="Ex: ambiance manga colorée, schémas fluo sur tableau noir..."
                value={customStyle}
                onChange={(e) => setCustomStyle(e.target.value)}
              />
            </div>
          </div>

          <div style={{ marginTop: 10 }}>
            <label style={{ fontSize: 11.5, fontWeight: 700, display: "block", marginBottom: 4 }}>
              Consigne / angle pédagogique (optionnel)
            </label>
            <textarea
              className={styles.textarea}
              rows={2}
              placeholder="Ex: Insiste sur les formules de contrôle, ajoute un schéma pour chaque théorème et une slide Pièges à éviter..."
              value={slidesPrompt}
              onChange={(e) => setSlidesPrompt(e.target.value)}
            />
          </div>

          {slidesMode === "visual_images" && (
            <label style={{ display: "inline-flex", alignItems: "center", gap: 8, marginTop: 10, fontSize: 12.5, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={autoRenderImages}
                onChange={(e) => setAutoRenderImages(e.target.checked)}
              />
              Lancer automatiquement les images 16:9 sans étape de validation du storyboard
            </label>
          )}
        </div>
      )}

      {/* Barre de progression SSE en direct */}
      {renderProgress && (
        <div className={styles.slidesProgressBar}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 6 }}>
            <span style={{ fontSize: 12.5, fontWeight: 700, display: "inline-flex", alignItems: "center", gap: 6 }}>
              <LoaderCircle size={14} className="animate-spin" />
              {renderProgress.label}
            </span>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ fontSize: 12, fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
                {renderProgress.done} / {renderProgress.total}
              </span>
              <button
                type="button"
                className={`${styles.pill} ${styles.btnDanger}`}
                onClick={() => renderAbortRef.current?.abort()}
              >
                <Square size={10} /> Arrêter
              </button>
            </div>
          </div>
          <div className={styles.masteryMiniTrack} style={{ width: "100%", height: 7 }}>
            <div
              className={styles.masteryMiniFill}
              style={{ width: `${Math.min(100, Math.round((renderProgress.done / Math.max(1, renderProgress.total)) * 100))}%` }}
            />
          </div>
        </div>
      )}

      {/* Sélecteur des decks déjà créés pour ce cours */}
      {slideArtifacts.length > 0 && (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", marginBottom: 12 }}>
          <span style={{ fontSize: 11.5, fontWeight: 700, color: "var(--muted)" }}>Présentations du cours :</span>
          {slideArtifacts.map((art) => {
            const presId = String(art.payload.presentation_id || "");
            const isActive = activePres?.id === presId;
            return (
              <div key={art.id} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                <button
                  type="button"
                  className={`${styles.pill} ${isActive ? styles.pillActive : ""}`}
                  onClick={() => void loadPresentationById(presId)}
                >
                  <Presentation size={11} />
                  <span>{art.title.replace(/^Slides\s*/i, "")}</span>
                  <span style={{ opacity: 0.75 }}>({String(art.payload.slides_count || 0)})</span>
                </button>
                <button
                  type="button"
                  className={styles.pill}
                  aria-label="Supprimer ce diaporama"
                  onClick={() => void handleDeleteDeck(art)}
                >
                  <Trash2 size={11} />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Lecteur & Storyboard intégré */}
      {loadingPres ? (
        <div className={styles.emptyState}>
          <LoaderCircle size={24} className="animate-spin" />
          <p>Chargement du storyboard et des slides…</p>
        </div>
      ) : activePres && currentSlide ? (
        <div className={styles.slidesWorkspace}>
          {/* Bandeau de validation du storyboard avant de lancer les images 16:9 */}
          {activePres.render_mode === "visual_deck" && missingImagesCount > 0 && !renderingImages && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
                flexWrap: "wrap",
                padding: "12px 16px",
                borderRadius: 12,
                border: "2px solid color-mix(in srgb, var(--primary) 50%, var(--border-subtle, var(--line)))",
                background: "color-mix(in srgb, var(--primary) 10%, var(--bg-canvas, var(--bg)))",
              }}
            >
              <div style={{ minWidth: 0 }}>
                <strong style={{ fontSize: 13.5, display: "block" }}>
                  Étape 2 : Valider le storyboard avant de générer les planches 16:9
                </strong>
                <span style={{ fontSize: 12, color: "var(--muted)" }}>
                  Parcours et modifie librement les {slides.length} slides ci-dessous, puis lance le rendu quand tout te convient.
                </span>
              </div>
              <button
                type="button"
                className={`${styles.btn} ${styles.btnPrimary}`}
                onClick={() => void startStreamRender(activePres.id, true)}
              >
                <Play size={14} /> Valider &amp; Générer les {missingImagesCount} slide(s) 16:9
              </button>
            </div>
          )}

          {/* Barre d'actions du deck actif */}
          <div className={styles.slidesDeckHeader}>
            <div style={{ minWidth: 0 }}>
              <strong style={{ fontSize: 14.5 }}>{activePres.title}</strong>
              <div style={{ fontSize: 11.5, color: "var(--muted)", display: "flex", gap: 8, flexWrap: "wrap", marginTop: 2 }}>
                <span>{slides.length} slides</span>
                {activePres.render_mode === "visual_deck" && (
                  <span>
                    · {slides.filter((s) => s.image_status === "ready").length}/{slides.length} images prêtes
                  </span>
                )}
                {activePres.text_model && (
                  <span className={styles.modelTagDiscrete}>
                    <Sparkles size={10} /> {formatVertexModelShort(activePres.text_model)}
                  </span>
                )}
              </div>
            </div>

            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
              {activePres.render_mode === "visual_deck" && missingImagesCount > 0 && (
                <button
                  type="button"
                  className={`${styles.btn} ${styles.btnPrimary}`}
                  disabled={renderingImages}
                  onClick={() => void startStreamRender(activePres.id, true)}
                >
                  <Play size={13} /> Générer {missingImagesCount} slide(s) manquante(s)
                </button>
              )}
              <button type="button" className={styles.btn} onClick={() => setFullscreen(true)}>
                <Maximize2 size={13} /> Plein écran
              </button>
              <a className={styles.btn} href={activePres.pdf_url} target="_blank" rel="noopener noreferrer">
                <Download size={13} /> PDF
              </a>
              <a className={styles.btn} href={activePres.html_url} target="_blank" rel="noopener noreferrer">
                <FileCode2 size={13} /> HTML
              </a>
              {onOpenPresentation && (
                <button type="button" className={styles.btn} onClick={() => onOpenPresentation(activePres.id)}>
                  <ExternalLink size={13} /> Studio complet
                </button>
              )}
            </div>
          </div>

          {/* Stage 16:9 + Storyboard côte à côte */}
          <div className={styles.slidesStageGrid}>
            {/* Gauche : Aperçu 16:9 de la slide active */}
            <div className={styles.slidesStageLeft}>
              <div className={styles.slideStageFrame}>
                {currentSlide.image_url ? (
                  <img
                    src={currentSlide.image_url}
                    alt={currentSlide.title}
                    className={styles.slideStageImg}
                  />
                ) : (
                  <div className={styles.slideTextCard}>
                    <div className={styles.slideTextBadge}>
                      Slide {safeSlideIdx + 1} / {slides.length} · {currentSlide.category || course.theme}
                    </div>
                    <h2 className={styles.slideTextTitle}>{currentSlide.title}</h2>
                    <div className={styles.slideTextBody}>
                      <MathMarkdown className={styles.courseProse} content={slideContentToMarkdown(currentSlide)} />
                    </div>
                    {currentSlide.image_status === "generating" && (
                      <div className={styles.slideGeneratingBadge}>
                        <LoaderCircle size={14} className="animate-spin" /> Génération de la planche 16:9 en cours…
                      </div>
                    )}
                    {currentSlide.image_status === "error" && (
                      <div className={styles.errorBanner} style={{ marginTop: 10 }}>
                        <span>Erreur image : {currentSlide.image_error || "échec de génération"}</span>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Navigation Précédent / Suivant */}
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 10 }}>
                <button
                  type="button"
                  className={styles.btn}
                  disabled={safeSlideIdx <= 0}
                  onClick={() => {
                    setEditingSlideId(null);
                    setActiveSlideIdx((i) => Math.max(0, i - 1));
                  }}
                >
                  <ChevronLeft size={15} /> Précédente
                </button>
                <span style={{ fontSize: 12.5, fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
                  Slide {safeSlideIdx + 1} / {slides.length}
                </span>
                <button
                  type="button"
                  className={styles.btn}
                  disabled={safeSlideIdx >= slides.length - 1}
                  onClick={() => {
                    setEditingSlideId(null);
                    setActiveSlideIdx((i) => Math.min(slides.length - 1, i + 1));
                  }}
                >
                  Suivante <ChevronRight size={15} />
                </button>
              </div>
            </div>

            {/* Droite : Storyboard détaillé & Édition de la slide active */}
            <div className={styles.slidesStoryboardPane}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, marginBottom: 8 }}>
                <strong style={{ fontSize: 13 }}>
                  Storyboard · Slide {safeSlideIdx + 1}
                </strong>
                <div style={{ display: "flex", gap: 6 }}>
                  {editingSlideId === currentSlide.id ? (
                    <button type="button" className={styles.pill} onClick={() => setEditingSlideId(null)}>
                      Annuler
                    </button>
                  ) : (
                    <button type="button" className={styles.pill} onClick={() => startEditSlide(currentSlide)}>
                      <Edit3 size={11} /> Modifier
                    </button>
                  )}
                  {activePres.render_mode === "visual_deck" && (
                    <button
                      type="button"
                      className={`${styles.pill} ${styles.pillActive}`}
                      disabled={regeneratingSlideId === currentSlide.id || renderingImages}
                      onClick={() => void handleRegenerateSingleSlide(currentSlide.id)}
                    >
                      {regeneratingSlideId === currentSlide.id ? (
                        <LoaderCircle size={11} className="animate-spin" />
                      ) : (
                        <RefreshCw size={11} />
                      )}
                      Regénérer cette slide
                    </button>
                  )}
                </div>
              </div>

              {editingSlideId === currentSlide.id ? (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <input
                    className={styles.input}
                    value={draftTitle}
                    onChange={(e) => setDraftTitle(e.target.value)}
                    placeholder="Titre de la slide"
                  />
                  <input
                    className={styles.input}
                    value={draftSubtitle}
                    onChange={(e) => setDraftSubtitle(e.target.value)}
                    placeholder="Sous-titre (optionnel)"
                  />
                  <label style={{ fontSize: 11, fontWeight: 700, color: "var(--muted)" }}>Notes & Contenu</label>
                  <textarea
                    className={styles.textarea}
                    rows={4}
                    value={draftNotes}
                    onChange={(e) => setDraftNotes(e.target.value)}
                  />
                  {activePres.render_mode === "visual_deck" && (
                    <>
                      <label style={{ fontSize: 11, fontWeight: 700, color: "var(--muted)" }}>
                        Consigne visuelle (prompt image)
                      </label>
                      <textarea
                        className={styles.textarea}
                        rows={3}
                        value={draftImagePrompt}
                        onChange={(e) => setDraftImagePrompt(e.target.value)}
                      />
                    </>
                  )}
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    <button
                      type="button"
                      className={styles.btn}
                      disabled={savingSlide}
                      onClick={() => void handleSaveSlide(false)}
                    >
                      <Check size={13} /> Sauver texte
                    </button>
                    {activePres.render_mode === "visual_deck" && (
                      <button
                        type="button"
                        className={`${styles.btn} ${styles.btnPrimary}`}
                        disabled={savingSlide}
                        onClick={() => void handleSaveSlide(true)}
                      >
                        <RefreshCw size={13} /> Sauver &amp; Regénérer l&apos;image
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  <div>
                    <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", color: "var(--muted)" }}>
                      Contenu de la slide
                    </div>
                    <MathMarkdown
                      className={styles.courseProse}
                      content={slideContentToMarkdown(currentSlide)}
                    />
                  </div>
                  {currentSlide.speaker_notes && (
                    <div style={{ paddingTop: 8, borderTop: "1px solid var(--border-subtle, var(--line))" }}>
                      <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", color: "var(--muted)", marginBottom: 4 }}>
                        Notes d&apos;explication / Oral
                      </div>
                      <MathMarkdown className={styles.courseProse} content={currentSlide.speaker_notes} />
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Ruban de vignettes du storyboard */}
          <div className={styles.slidesThumbStrip}>
            {slides.map((s, idx) => (
              <button
                key={s.id}
                type="button"
                className={`${styles.slideThumbItem} ${idx === safeSlideIdx ? styles.slideThumbActive : ""}`}
                onClick={() => {
                  setEditingSlideId(null);
                  setActiveSlideIdx(idx);
                }}
              >
                <div className={styles.slideThumbPreview}>
                  {s.image_url ? (
                    <img src={s.image_url} alt={s.title} className={styles.slideThumbImg} />
                  ) : (
                    <span style={{ fontSize: 11, fontWeight: 700, padding: 6, textAlign: "center" }}>
                      {s.image_status === "generating" ? "⏳" : `#${idx + 1}`}
                    </span>
                  )}
                </div>
                <span className={styles.slideThumbLabel}>
                  {idx + 1}. {s.title}
                </span>
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className={styles.emptyState} style={{ padding: "26px 16px" }}>
          <Presentation size={28} />
          <p style={{ margin: 0 }}>
            Cliquez sur <strong>« Générer Storyboard + Slides »</strong> pour créer un diaporama 16:9 complet et fidèle à ce cours.
          </p>
        </div>
      )}

      {/* Mode Plein Écran Diaporama */}
      {fullscreen && activePres && currentSlide && (
        <div className={styles.docFullscreenOverlay} role="dialog" aria-modal="true" aria-label="Présentation Plein Écran">
          <div className={styles.docFullscreenHeader}>
            <strong>
              {activePres.title} — Slide {safeSlideIdx + 1} / {slides.length}
            </strong>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <button
                type="button"
                className={styles.pill}
                disabled={safeSlideIdx <= 0}
                onClick={() => setActiveSlideIdx((i) => Math.max(0, i - 1))}
              >
                <ChevronLeft size={14} /> Précédente
              </button>
              <button
                type="button"
                className={styles.pill}
                disabled={safeSlideIdx >= slides.length - 1}
                onClick={() => setActiveSlideIdx((i) => Math.min(slides.length - 1, i + 1))}
              >
                Suivante <ChevronRight size={14} />
              </button>
              <button
                type="button"
                className={styles.closeBtn}
                onClick={() => setFullscreen(false)}
                aria-label="Quitter le plein écran"
              >
                <Minimize2 size={15} /> Quitter <X size={14} />
              </button>
            </div>
          </div>
          <div
            style={{
              flex: 1,
              minHeight: 0,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              background: "#0f172a",
              padding: 20,
            }}
          >
            {currentSlide.image_url ? (
              <img
                src={currentSlide.image_url}
                alt={currentSlide.title}
                style={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain", borderRadius: 12 }}
              />
            ) : (
              <div className={styles.slideTextCard} style={{ maxWidth: 960, width: "100%", maxHeight: "85vh", overflowY: "auto" }}>
                <div className={styles.slideTextBadge}>
                  Slide {safeSlideIdx + 1} / {slides.length}
                </div>
                <h2 className={styles.slideTextTitle}>{currentSlide.title}</h2>
                <MathMarkdown className={styles.courseProse} content={slideContentToMarkdown(currentSlide)} />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
