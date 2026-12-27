"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Award,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Headphones,
  Maximize2,
  Mic2,
  Presentation,
  RefreshCw,
  Sparkles,
  Upload,
} from "lucide-react";
import {
  backgroundJobsStore,
  taskKeys,
  useBackgroundTask,
} from "@/lib/flashback/backgroundJobsStore";
import {
  exportSlideDeckToClairPresentations,
  restoreFlashbackBackupZip,
} from "@/lib/flashback/bridgesApi";
import { MathText, RichMarkdownMath } from "./RichMarkdownMath";
import { TextSlideView } from "./TextSlideView";
import { CourseSlideStage, type CourseSlideStageHandle } from "./CourseSlideStage";
import { GenerationHistoryPicker, formatHistoryDate } from "./GenerationHistoryPicker";
import { SLIDE_COUNT_MAX, SLIDE_COUNT_MIN, normalizeSlideRange } from "@/lib/flashback/slideRange";
import { OFFLINE_DISABLED_REASON, useOfflineMode } from "@/lib/offline-mode";
import sStyles from "./StudioAndMasteryPanel.module.css";
import styles from "./StudioShell.module.css";

type VisualStylePreset = "auto" | "chalkboard" | "postit_board" | "notebook" | "blueprint" | "editorial";

const VISUAL_STYLE_OPTIONS: ReadonlyArray<{ id: VisualStylePreset; label: string }> = [
  { id: "auto", label: "Style : Adaptatif & Original (selon le cours)" },
  { id: "chalkboard", label: "Style : Tableau de classe (craie)" },
  { id: "postit_board", label: "Style : Mur de Post-its & Tableau blanc" },
  { id: "notebook", label: "Style : Carnet quadrillé & Croquis" },
  { id: "blueprint", label: "Style : Blueprint / Labo scientifique" },
  { id: "editorial", label: "Style : Planche Éditoriale / Musée" },
];

interface PodcastDto {
  id: string;
  title: string;
  duration_seconds: number;
  audio_url: string;
  dialogue_script: Array<{ speaker: string; text: string; language_code: string }>;
  created_at?: string;
}

interface SlideItemDto {
  slide_number: number;
  title: string;
  bullets: string[];
  visual_callout: string;
  speaker_notes: string;
  anchor_code: string | null;
  image_url?: string | null;
  kind?: string;
  example?: string;
  concrete_example?: string;
  pitfall?: string;
  takeaway?: string;
}

interface SlideDeckDto {
  id: string;
  title: string;
  slide_style_mode: "text_dense" | "notebooklm_visual";
  format_kind: "pitch_5m" | "detailed_lecture" | "visual_review";
  slides: SlideItemDto[];
  pptx_url: string;
  pdf_url: string;
  created_at?: string;
}

interface RehearsalResultDto {
  evaluation: {
    overall_score: number;
    timing_score: number;
    clarity_score: number;
    fidelity_score: number;
    pacing_verdict: string;
  };
  jury_questions: Array<{ number: number; angle: string; question: string }>;
}

function normalizeStudioUrl(url: string | null | undefined): string {
  if (!url) {
    return "";
  }
  if (url.startsWith("/api/studio/")) {
    return `/api/flashback/studio/${url.slice("/api/studio/".length)}`;
  }
  return url;
}

export function StudioRestitutionPanel({
  themeId,
  onError,
  onOpenPresentation,
}: {
  themeId: string;
  onError: (msg: string) => void;
  onOpenPresentation?: (presentationId: string) => void;
}) {
  const [podcasts, setPodcasts] = useState<PodcastDto[]>([]);
  const [activePodcastId, setActivePodcastId] = useState<string | null>(null);
  const [decks, setDecks] = useState<SlideDeckDto[]>([]);
  const [activeDeckId, setActiveDeckId] = useState<string | null>(null);
  const [slideIdx, setSlideIdx] = useState(0);
  const slideStageRef = useRef<CourseSlideStageHandle | null>(null);
  const [exportingToPres, setExportingToPres] = useState(false);

  const [styleMode, setStyleMode] = useState<"notebooklm_visual" | "text_dense">(
    "notebooklm_visual",
  );
  const [formatKind, setFormatKind] = useState<
    "pitch_5m" | "detailed_lecture" | "visual_review" | "custom"
  >("pitch_5m");
  // Fourchette « sur mesure » : saisie texte tolérante (pas de saut sur effacement), bornée à la validation.
  const [minSlidesInput, setMinSlidesInput] = useState("10");
  const [maxSlidesInput, setMaxSlidesInput] = useState("20");
  const [visualStyle, setVisualStyle] = useState<VisualStylePreset>("auto");
  const [customStylePrompt, setCustomStylePrompt] = useState("");
  const [regenBusySlide, setRegenBusySlide] = useState<number | null>(null);
  const [completingMissing, setCompletingMissing] = useState<{ done: number; total: number } | null>(
    null,
  );
  // Demande précise de l'élève (sujet, angle, niveau…) : les slides ne portent que sur ça, à partir du cours.
  const [slideFocusPrompt, setSlideFocusPrompt] = useState("");
  const { isOffline } = useOfflineMode();
  const podcastTaskKey = taskKeys.podcast(themeId);
  const slidesTaskKey = taskKeys.slides(themeId);
  const rehearsalTaskKey = taskKeys.rehearsal(themeId);
  const podcastTask = useBackgroundTask<boolean>(podcastTaskKey);
  const slidesTask = useBackgroundTask<SlideDeckDto>(slidesTaskKey);
  const rehearsalTask = useBackgroundTask<RehearsalResultDto>(rehearsalTaskKey);

  const busyPodcast = podcastTask.status === "running";
  const busySlides = slidesTask.status === "running";
  const busyRehearsal = rehearsalTask.status === "running";

  // Coach Présentation (Répétition d'oral + Jury 3 questions)
  const oralDraftKey = `flash2:draft:oral:${themeId}`;
  const [oralTranscript, setOralTranscript] = useState(() => {
    if (typeof window === "undefined") {
      return "";
    }
    try {
      return window.sessionStorage.getItem(oralDraftKey) ?? "";
    } catch {
      return "";
    }
  });
  const [oralDuration, setOralDuration] = useState(290);
  const rehearsalResult = rehearsalTask.data;

  useEffect(() => {
    try {
      if (oralTranscript) {
        window.sessionStorage.setItem(oralDraftKey, oralTranscript);
      } else {
        window.sessionStorage.removeItem(oralDraftKey);
      }
    } catch {
      // sessionStorage indisponible
    }
  }, [oralDraftKey, oralTranscript]);

  const refreshStudio = useCallback(
    async (signal?: AbortSignal) => {
      const [pResp, sResp] = await Promise.all([
        fetch(`/api/flashback/studio/themes/${themeId}/podcasts`, { signal }),
        fetch(`/api/flashback/studio/themes/${themeId}/slides`, { signal }),
      ]);
      if (signal?.aborted) {
        return;
      }
      if (pResp.ok) {
        const pd = (await pResp.json()) as { podcasts?: PodcastDto[] };
        setPodcasts(pd.podcasts ?? []);
      }
      if (sResp.ok) {
        const sd = (await sResp.json()) as { slide_decks?: SlideDeckDto[] };
        const list = sd.slide_decks ?? [];
        setDecks(list);
        if (list[0]) {
          setActiveDeckId((prev) => prev ?? list[0]?.id ?? null);
        }
      }
    },
    [themeId],
  );

  useEffect(() => {
    const ctrl = new AbortController();
    queueMicrotask(() => {
      if (!ctrl.signal.aborted) {
        void refreshStudio(ctrl.signal).catch(() => undefined);
      }
    });
    return () => ctrl.abort();
  }, [themeId, refreshStudio]);

  function handleCreatePodcast() {
    if (busyPodcast) {
      return;
    }
    const targetThemeId = themeId;
    void backgroundJobsStore.runTask<boolean>(
      podcastTaskKey,
      async () => {
        const r = await fetch(`/api/flashback/studio/themes/${targetThemeId}/podcasts`, { method: "POST" });
        if (!r.ok) {
          const errBody = (await r.json().catch(() => ({}))) as { detail?: string };
          throw new Error(errBody.detail || "Échec de synthèse du podcast à 2 voix.");
        }
        return true;
      },
      {
        onSuccess: () => {
          setActivePodcastId(null);
          void refreshStudio().catch(() => undefined);
        },
        onError,
      },
    );
  }

  function handleCreateSlides() {
    if (busySlides) {
      return;
    }
    const targetThemeId = themeId;
    const chosenStyle = styleMode;
    const isCustom = formatKind === "custom";
    const chosenFormat = isCustom ? "detailed_lecture" : formatKind;
    const range = isCustom
      ? normalizeSlideRange(
          Number.parseInt(minSlidesInput, 10),
          Number.parseInt(maxSlidesInput, 10),
        )
      : null;
    if (range) {
      setMinSlidesInput(String(range.min));
      setMaxSlidesInput(String(range.max));
    }
    const chosenVisualStyle = visualStyle;
    const chosenCustomPrompt = customStylePrompt.trim();
    const chosenFocus = slideFocusPrompt.trim();
    void backgroundJobsStore.runTask<SlideDeckDto>(
      slidesTaskKey,
      async () => {
        const isVisual = chosenStyle === "notebooklm_visual";
        const r = await fetch(`/api/flashback/studio/themes/${targetThemeId}/slides`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            slide_style_mode: chosenStyle,
            format_kind: chosenFormat,
            visual_style: chosenVisualStyle,
            custom_style_prompt: chosenCustomPrompt,
            focus_prompt: chosenFocus,
            defer_images: isVisual,
            ...(range ? { min_slides: range.min, max_slides: range.max } : {}),
          }),
        });
        if (!r.ok) {
          const errBody = (await r.json().catch(() => ({}))) as { detail?: string };
          throw new Error(errBody.detail || "Échec de génération des diapositives.");
        }
        const createdDeck = (await r.json()) as SlideDeckDto;
        if (!isVisual || createdDeck.slides.length === 0) {
          return createdDeck;
        }
        // Affiche immédiatement le deck puis génère chaque visuel Nano Banana 3 HD au compte-gouttes (1 requête = 1 slide, zéro timeout HTTP)
        setDecks((prev) => [createdDeck, ...prev.filter((d) => d.id !== createdDeck.id)]);
        setActiveDeckId(createdDeck.id);
        setSlideIdx(0);

        let latestDeck = createdDeck;
        const total = createdDeck.slides.length;
        setCompletingMissing({ done: 0, total });
        try {
          for (let i = 0; i < total; i += 1) {
            const sl = createdDeck.slides[i];
            if (!sl) {
              continue;
            }
            if (i > 0) {
              await new Promise((resolve) => setTimeout(resolve, 2500));
            }
            setCompletingMissing({ done: i, total });
            const imgResp = await fetch(
              `/api/flashback/studio/slides/${createdDeck.id}/slides/${sl.slide_number}/regenerate-image`,
              {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  visual_style: chosenVisualStyle,
                  custom_style_prompt: chosenCustomPrompt,
                }),
              },
            );
            if (imgResp.ok) {
              latestDeck = (await imgResp.json()) as SlideDeckDto;
              setDecks((prev) => prev.map((d) => (d.id === latestDeck.id ? latestDeck : d)));
            }
            setCompletingMissing({ done: i + 1, total });
          }
        } finally {
          setCompletingMissing(null);
        }
        return latestDeck;
      },
      {
        onSuccess: (created) => {
          setDecks((prev) => (prev.some((d) => d.id === created.id) ? prev : [created, ...prev]));
          setActiveDeckId(created.id);
          setSlideIdx(0);
        },
        onError,
      },
    );
  }

  function handleSubmitRehearsal(e: React.FormEvent) {
    e.preventDefault();
    if (!activeDeck || !oralTranscript.trim() || busyRehearsal) {
      return;
    }
    const deckId = activeDeck.id;
    const transcript = oralTranscript.trim();
    const duration = oralDuration;
    void backgroundJobsStore.runTask<RehearsalResultDto>(
      rehearsalTaskKey,
      async () => {
        const r = await fetch(`/api/flashback/studio/slides/${deckId}/rehearse`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            spoken_transcript: transcript,
            duration_seconds: duration,
          }),
        });
        if (!r.ok) {
          throw new Error("Évaluation d'oral indisponible.");
        }
        return (await r.json()) as RehearsalResultDto;
      },
      { onError },
    );
  }

  const activeDeck = decks.find((d) => d.id === activeDeckId) ?? decks[0] ?? null;
  const activePodcast = podcasts.find((p) => p.id === activePodcastId) ?? podcasts[0] ?? null;

  async function deleteDeck(deckId: string) {
    const r = await fetch(`/api/flashback/studio/slides/${deckId}`, { method: "DELETE" });
    if (!r.ok) {
      onError("Impossible de supprimer ce jeu de slides. Réessaie dans un instant.");
      return;
    }
    setDecks((prev) => prev.filter((d) => d.id !== deckId));
    if (activeDeckId === deckId) {
      setActiveDeckId(null);
      setSlideIdx(0);
    }
  }

  async function deletePodcast(podcastId: string) {
    const r = await fetch(`/api/flashback/studio/podcasts/${podcastId}`, { method: "DELETE" });
    if (!r.ok) {
      onError("Impossible de supprimer ce podcast. Réessaie dans un instant.");
      return;
    }
    setPodcasts((prev) => prev.filter((p) => p.id !== podcastId));
    if (activePodcastId === podcastId) {
      setActivePodcastId(null);
    }
  }
  const currentSlide = activeDeck?.slides[slideIdx] ?? null;
  const missingVisualSlides =
    activeDeck?.slide_style_mode === "notebooklm_visual"
      ? activeDeck.slides.filter((s) => !s.image_url)
      : [];

  async function handleRegenerateSlideImage(deckId: string, slideNumber: number) {
    if (regenBusySlide !== null || completingMissing !== null) {
      return;
    }
    setRegenBusySlide(slideNumber);
    try {
      const resp = await fetch(
        `/api/flashback/studio/slides/${deckId}/slides/${slideNumber}/regenerate-image`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            visual_style: visualStyle,
            custom_style_prompt: customStylePrompt.trim(),
          }),
        },
      );
      if (!resp.ok) {
        const errBody = (await resp.json().catch(() => ({}))) as { detail?: string };
        throw new Error(errBody.detail || "Impossible de régénérer le visuel de cette slide.");
      }
      const updated = (await resp.json()) as SlideDeckDto;
      setDecks((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
    } catch (err: unknown) {
      onError(err instanceof Error ? err.message : "Erreur lors de la régénération du visuel.");
    } finally {
      setRegenBusySlide(null);
    }
  }

  async function handleCompleteMissingVisuals(deck: SlideDeckDto) {
    if (regenBusySlide !== null || completingMissing !== null) {
      return;
    }
    const missing = deck.slides.filter((s) => !s.image_url);
    if (missing.length === 0) {
      return;
    }
    setCompletingMissing({ done: 0, total: missing.length });
    try {
      for (let i = 0; i < missing.length; i += 1) {
        const sl = missing[i];
        if (!sl) {
          continue;
        }
        setCompletingMissing({ done: i, total: missing.length });
        const resp = await fetch(
          `/api/flashback/studio/slides/${deck.id}/slides/${sl.slide_number}/regenerate-image`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              visual_style: visualStyle,
              custom_style_prompt: customStylePrompt.trim(),
            }),
          },
        );
        if (!resp.ok) {
          const errBody = (await resp.json().catch(() => ({}))) as { detail?: string };
          throw new Error(
            errBody.detail || `Échec sur la slide ${sl.slide_number} (Nano Banana 3 HD).`,
          );
        }
        const updated = (await resp.json()) as SlideDeckDto;
        setDecks((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
        setCompletingMissing({ done: i + 1, total: missing.length });
      }
    } catch (err: unknown) {
      onError(err instanceof Error ? err.message : "Erreur lors de la complétion des visuels.");
    } finally {
      setCompletingMissing(null);
    }
  }

  return (
    <section
      className={styles.viewerSheet}
      style={{ overflowY: "auto" }}
      aria-label="Studio Podcast et Présentations"
    >
      {/* 1. Synthèse Audio Mode Podcast 2 Voix */}
      <div
        style={{
          padding: "1.1rem 1.25rem",
          borderRadius: "var(--radius-lg)",
          backgroundColor: "var(--subj-iris-bg)",
          border: "1px solid var(--subj-iris-border)",
          color: "var(--subj-iris-ink)",
          display: "flex",
          flexDirection: "column",
          gap: "0.8rem",
        }}
      >
        <div className={styles.sectionHeader}>
          <strong>
            <Headphones size={16} strokeWidth={1.75} aria-hidden="true" /> Synthèse Audio (Podcast
            IA à 2 voix)
          </strong>
          <button
            type="button"
            className={styles.btnPrimary}
            onClick={() => void handleCreatePodcast()}
            disabled={busyPodcast || isOffline}
            title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
          >
            {busyPodcast ? "Synthèse Gemini TTS..." : "Générer un Podcast 2 voix"}
          </button>
        </div>

        <GenerationHistoryPicker
          title="Podcasts générés"
          items={podcasts.map((p, i) => ({
            id: p.id,
            label: `Podcast #${podcasts.length - i}`,
            meta: [formatHistoryDate(p.created_at), `${Math.max(1, Math.round(p.duration_seconds / 60))} min`]
              .filter(Boolean)
              .join(" · "),
          }))}
          activeId={activePodcast?.id ?? null}
          onSelect={setActivePodcastId}
          onDelete={(id) => void deletePodcast(id)}
        />

        {activePodcast && (
          <div style={{ display: "flex", flexDirection: "column", gap: "0.55rem" }}>
            <audio controls src={normalizeStudioUrl(activePodcast.audio_url)} style={{ width: "100%" }} />
            <details>
              <summary style={{ cursor: "pointer", fontWeight: 600 }}>
                Lire la transcription dialoguée ({activePodcast.dialogue_script.length} répliques)
              </summary>
              <div style={{ marginTop: "0.5rem", display: "flex", flexDirection: "column", gap: "0.35rem" }}>
                {activePodcast.dialogue_script.map((turn, i) => (
                  <p key={`${turn.speaker}-${i}`} style={{ margin: 0, fontSize: "0.9rem" }}>
                    <strong>{turn.speaker} :</strong> <MathText text={turn.text} />
                  </p>
                ))}
              </div>
            </details>
          </div>
        )}
      </div>

      {/* 2. Générateur de Présentations : Mode Texte vs Mode NotebookLM */}
      <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
        <div className={styles.sectionHeader}>
          <strong>
            <Presentation size={16} strokeWidth={1.75} aria-hidden="true" /> Studio de Présentations
            (Mode Texte & Mode NotebookLM)
          </strong>
          <div className={styles.topbarActions}>
            <select
              className={styles.selectInput}
              style={{ width: "auto" }}
              value={styleMode}
              onChange={(e) =>
                setStyleMode(e.target.value as "notebooklm_visual" | "text_dense")
              }
              aria-label="Style des diapositives"
            >
              <option value="notebooklm_visual">Mode NotebookLM (Infographie Nano Banana 3 HD)</option>
              <option value="text_dense">Mode Texte (Support écrit complet)</option>
            </select>

            <select
              className={styles.selectInput}
              style={{ width: "auto" }}
              value={formatKind}
              onChange={(e) =>
                setFormatKind(
                  e.target.value as "pitch_5m" | "detailed_lecture" | "visual_review" | "custom",
                )
              }
              aria-label="Format de présentation"
            >
              <option value="pitch_5m">Pitch 5 min (5 slides)</option>
              <option value="visual_review">Révision visuelle (6 slides)</option>
              <option value="detailed_lecture">Exposé détaillé (8 slides)</option>
              <option value="custom">Sur mesure (min – max)</option>
            </select>

            {formatKind === "custom" && (
              <div className={sStyles.slideRangeGroup} role="group" aria-label="Nombre de slides">
                <label className={sStyles.slideRangeField}>
                  <span>Min</span>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={SLIDE_COUNT_MIN}
                    max={SLIDE_COUNT_MAX}
                    value={minSlidesInput}
                    onChange={(e) => setMinSlidesInput(e.target.value)}
                    onBlur={() => {
                      const r = normalizeSlideRange(
                        Number.parseInt(minSlidesInput, 10),
                        Number.parseInt(maxSlidesInput, 10),
                      );
                      setMinSlidesInput(String(r.min));
                      setMaxSlidesInput(String(r.max));
                    }}
                    className={styles.textInput}
                  />
                </label>
                <label className={sStyles.slideRangeField}>
                  <span>Max</span>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={SLIDE_COUNT_MIN}
                    max={SLIDE_COUNT_MAX}
                    value={maxSlidesInput}
                    onChange={(e) => setMaxSlidesInput(e.target.value)}
                    onBlur={() => {
                      const r = normalizeSlideRange(
                        Number.parseInt(minSlidesInput, 10),
                        Number.parseInt(maxSlidesInput, 10),
                      );
                      setMinSlidesInput(String(r.min));
                      setMaxSlidesInput(String(r.max));
                    }}
                    className={styles.textInput}
                  />
                </label>
                <span className={sStyles.slideRangeHint}>ajusté à la longueur du cours</span>
              </div>
            )}

            <button
              type="button"
              className={styles.btnPrimary}
              onClick={() => void handleCreateSlides()}
              disabled={busySlides || isOffline}
              title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
            >
              {busySlides
                ? completingMissing
                  ? `Visuels ${completingMissing.done}/${completingMissing.total}…`
                  : "Plan des slides…"
                : "Générer les Slides"}
            </button>
          </div>
        </div>

        <label className={sStyles.slideFocusField}>
          <span className={sStyles.slideFocusLabel}>Ce que tu veux précisément (optionnel)</span>
          <textarea
            className={styles.textInput}
            rows={2}
            maxLength={600}
            value={slideFocusPrompt}
            onChange={(e) => setSlideFocusPrompt(e.target.value)}
            onKeyDown={(ev) => {
              if ((ev.code === "Enter" || ev.code === "NumpadEnter") && (ev.ctrlKey || ev.metaKey)) {
                ev.preventDefault();
                handleCreateSlides();
              }
            }}
            placeholder="Ex. : seulement la concordance des temps, avec beaucoup d'exemples ; ou : comparer voix active et voix passive pour un exposé oral…"
          />
          <span className={sStyles.slideFocusHint}>
            Les slides ne porteront que sur cette demande, à partir de ton cours (Ctrl+Entrée pour générer).{" "}
            {slideFocusPrompt.length}/600
          </span>
        </label>

        {styleMode === "notebooklm_visual" && (
          <div className={sStyles.stylePromptBar}>
            <select
              className={styles.selectInput}
              style={{ width: "auto", fontSize: "0.84rem" }}
              value={visualStyle}
              onChange={(e) => setVisualStyle(e.target.value as VisualStylePreset)}
              aria-label="Direction artistique des slides NotebookLM"
            >
              {VISUAL_STYLE_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
            <input
              type="text"
              className={styles.textInput}
              style={{ flex: 1, minWidth: "220px", fontSize: "0.84rem" }}
              value={customStylePrompt}
              onChange={(e) => setCustomStylePrompt(e.target.value)}
              maxLength={400}
              placeholder="Direction libre optionnelle (ex. post-its fluo, tableau noir à la craie, style BD rétro...)"
              aria-label="Direction visuelle libre pour les slides"
            />
          </div>
        )}

        <GenerationHistoryPicker
          title="Jeux de slides générés"
          items={decks.map((d) => ({
            id: d.id,
            label: d.title,
            meta: [
              formatHistoryDate(d.created_at),
              `${d.slides.length} slides`,
              d.slide_style_mode === "notebooklm_visual" ? "NotebookLM" : "Texte",
            ]
              .filter(Boolean)
              .join(" · "),
          }))}
          activeId={activeDeck?.id ?? null}
          onSelect={(id) => {
            setActiveDeckId(id);
            setSlideIdx(0);
          }}
          onDelete={(id) => void deleteDeck(id)}
        />

        {activeDeck && currentSlide && (
          <div className={sStyles.slideCanvas}>
            <div className={sStyles.slideHeaderBar}>
              <div className={sStyles.slideMetaGroup}>
                <span className={styles.modeChip}>
                  {activeDeck.slide_style_mode === "notebooklm_visual"
                    ? "Mode NotebookLM · Nano Banana 3 HD"
                    : "Mode Texte Structuré"}
                </span>
                <span className={sStyles.slideNumberPill}>
                  Slide {String(slideIdx + 1).padStart(2, "0")} /{" "}
                  {String(activeDeck.slides.length).padStart(2, "0")}
                </span>
              </div>
              <div className={styles.topbarActions}>
                {activeDeck.slide_style_mode === "notebooklm_visual" && (
                  <>
                    <button
                      type="button"
                      className={styles.btnSecondary}
                      disabled={regenBusySlide !== null || completingMissing !== null || isOffline}
                      onClick={() =>
                        void handleRegenerateSlideImage(activeDeck.id, currentSlide.slide_number)
                      }
                      title={isOffline ? OFFLINE_DISABLED_REASON : "Régénérer le visuel de cette slide en Nano Banana 3 HD (2K + Thinking)"}
                    >
                      <RefreshCw size={14} strokeWidth={1.75} aria-hidden="true" />
                      {regenBusySlide === currentSlide.slide_number
                        ? "Génération 2K…"
                        : currentSlide.image_url
                          ? "Régénérer ce visuel"
                          : "Générer ce visuel HD"}
                    </button>
                    {missingVisualSlides.length > 0 && (
                      <button
                        type="button"
                        className={styles.btnPrimary}
                        disabled={regenBusySlide !== null || completingMissing !== null || isOffline}
                        onClick={() => void handleCompleteMissingVisuals(activeDeck)}
                        title={isOffline ? OFFLINE_DISABLED_REASON : "Compléter au compte-gouttes les slides encore sans visuel"}
                      >
                        <Sparkles size={14} strokeWidth={1.75} aria-hidden="true" />
                        {completingMissing
                          ? `Visuels ${completingMissing.done}/${completingMissing.total}…`
                          : `Compléter les ${missingVisualSlides.length} visuels manquants`}
                      </button>
                    )}
                  </>
                )}
                {onOpenPresentation && (
                  <button
                    type="button"
                    className={styles.btnPrimary}
                    disabled={exportingToPres}
                    onClick={() => {
                      setExportingToPres(true);
                      exportSlideDeckToClairPresentations(activeDeck.id)
                        .then((res) => {
                          onOpenPresentation(res.presentation_id);
                        })
                        .catch((err: unknown) => {
                          onError(
                            err instanceof Error
                              ? err.message
                              : "Impossible d'ouvrir dans Studio Présentations.",
                          );
                        })
                        .finally(() => {
                          setExportingToPres(false);
                        });
                    }}
                  >
                    <ExternalLink size={14} strokeWidth={1.75} aria-hidden="true" />
                    {exportingToPres
                      ? "Transfert…"
                      : "Ouvrir dans Studio Présentations"}
                  </button>
                )}
                <a href={normalizeStudioUrl(activeDeck.pptx_url)} className={styles.btnSecondary}>
                  <Download size={14} strokeWidth={1.75} aria-hidden="true" />
                  PowerPoint (.pptx)
                </a>
                <a href={normalizeStudioUrl(activeDeck.pdf_url)} className={styles.btnSecondary}>
                  <Download size={14} strokeWidth={1.75} aria-hidden="true" />
                  Export PDF
                </a>
                <button
                  type="button"
                  className={styles.btnSecondary}
                  onClick={() => slideStageRef.current?.toggleFullscreen()}
                  title="Afficher les diapositives en plein écran (touche F)"
                >
                  <Maximize2 size={14} strokeWidth={1.75} aria-hidden="true" />
                  Plein écran
                </button>
              </div>
            </div>

            <CourseSlideStage
              stageHandleRef={slideStageRef}
              slideIndex={slideIdx}
              totalSlides={activeDeck.slides.length}
              slideTitle={currentSlide.title}
              slidesMeta={activeDeck.slides}
              onSelectSlide={setSlideIdx}
            >
              {currentSlide.image_url ? (
                <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
                  <h4 className={sStyles.slideHeroTitle}>
                    {currentSlide.slide_number}. <MathText text={currentSlide.title} />
                  </h4>
                  <img
                    src={normalizeStudioUrl(currentSlide.image_url)}
                    alt={`Slide ${currentSlide.slide_number} — ${currentSlide.title}`}
                    className={sStyles.slideImageStage}
                  />
                  <details>
                    <summary style={{ cursor: "pointer", fontWeight: 600, fontSize: "0.88rem" }}>
                      Afficher les blocs textuels de la slide ({currentSlide.bullets.length})
                    </summary>
                    <div className={sStyles.slideBentoGrid} style={{ marginTop: "0.65rem" }}>
                      {currentSlide.bullets.map((b, bIdx) => (
                        <div key={`${currentSlide.slide_number}-img-b-${bIdx}`} className={sStyles.slideBulletCard}>
                          <span className={sStyles.slideBulletIndex}>{bIdx + 1}</span>
                          <div className={sStyles.slideBulletBody}>
                            <RichMarkdownMath markdown={b} compact />
                          </div>
                        </div>
                      ))}
                    </div>
                  </details>
                </div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: "0.65rem" }}>
                  {activeDeck.slide_style_mode === "notebooklm_visual" &&
                    (completingMissing !== null || regenBusySlide === currentSlide.slide_number) && (
                      <div
                        role="status"
                        style={{
                          padding: "0.7rem 0.95rem",
                          borderRadius: "var(--radius-md)",
                          backgroundColor: "var(--subj-iris-bg)",
                          border: "1px solid var(--subj-iris-border)",
                          color: "var(--subj-iris-ink)",
                          fontSize: "0.88rem",
                          fontWeight: 500,
                        }}
                      >
                        {completingMissing
                          ? `Génération du visuel Nano Banana 3 HD en cours au compte-gouttes (${completingMissing.done}/${completingMissing.total})… L'image remplacera ce plan automatiquement.`
                          : `Régénération du visuel Nano Banana 3 HD de la slide ${currentSlide.slide_number} en cours…`}
                      </div>
                    )}
                  <TextSlideView key={`${activeDeck.id}-${slideIdx}`} slide={currentSlide} index={slideIdx} />
                </div>
              )}
            </CourseSlideStage>

            <aside className={sStyles.speakerNotesBox}>
              <strong>Notes d&apos;orateur :</strong> <MathText text={currentSlide.speaker_notes} />
            </aside>

            <div className={sStyles.slideNavFooter}>
              <button
                type="button"
                className={styles.btnSecondary}
                disabled={slideIdx === 0}
                onClick={() => setSlideIdx((i) => Math.max(0, i - 1))}
              >
                <ChevronLeft size={15} strokeWidth={1.75} aria-hidden="true" />
                Précédente
              </button>
              <div className={sStyles.slideDotStrip} role="tablist" aria-label="Navigation directe des diapositives">
                {activeDeck.slides.map((sl, idx) => (
                  <button
                    key={sl.slide_number}
                    type="button"
                    role="tab"
                    aria-selected={idx === slideIdx}
                    className={`${sStyles.slideDotBtn} ${idx === slideIdx ? sStyles.slideDotBtnActive : ""}`}
                    onClick={() => setSlideIdx(idx)}
                    title={sl.title}
                  >
                    {idx + 1}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className={styles.btnSecondary}
                disabled={slideIdx >= activeDeck.slides.length - 1}
                onClick={() =>
                  setSlideIdx((i) => Math.min(activeDeck.slides.length - 1, i + 1))
                }
              >
                Suivante
                <ChevronRight size={15} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </div>

            {/* 3. Coach Présentation & Simulation Jury 3 Questions */}
            <form
              onSubmit={(e) => void handleSubmitRehearsal(e)}
              style={{
                marginTop: "0.75rem",
                paddingTop: "1rem",
                borderTop: "1px solid var(--border-subtle)",
                display: "flex",
                flexDirection: "column",
                gap: "0.75rem",
              }}
            >
              <strong>
                <Mic2 size={15} strokeWidth={1.75} aria-hidden="true" /> Coach Présentation &
                Simulation de Jury (3 questions pointues)
              </strong>
              <div className={styles.topbarActions}>
                <label className={styles.fieldLabel} style={{ flexDirection: "row", alignItems: "center" }}>
                  Durée de ton oral (secondes) :
                  <input
                    type="number"
                    min={10}
                    max={3600}
                    className={styles.textInput}
                    style={{ width: "110px" }}
                    value={oralDuration}
                    onChange={(e) => setOralDuration(Number(e.target.value) || 60)}
                  />
                </label>
              </div>
              <textarea
                className={styles.textInput}
                rows={3}
                value={oralTranscript}
                onChange={(e) => setOralTranscript(e.target.value)}
                placeholder="Colle ou dicte ton discours d'entraînement sur ces slides..."
              />
              <button
                type="submit"
                className={styles.btnPrimary}
                disabled={!oralTranscript.trim() || busyRehearsal || isOffline}
                title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
              >
                {busyRehearsal
                  ? "Évaluation du jury en cours..."
                  : "Évaluer mon oral & affronter le Jury"}
              </button>
            </form>

            {rehearsalResult && (
              <div
                style={{
                  padding: "1rem",
                  borderRadius: "var(--radius-md)",
                  backgroundColor: "var(--subj-emerald-bg)",
                  border: "1px solid var(--subj-emerald-border)",
                  color: "var(--subj-emerald-ink)",
                  display: "flex",
                  flexDirection: "column",
                  gap: "0.55rem",
                }}
              >
                <strong className="tabular-nums">
                  Score global : {rehearsalResult.evaluation.overall_score} / 100 (Timing{" "}
                  {rehearsalResult.evaluation.timing_score} · Clarté{" "}
                  {rehearsalResult.evaluation.clarity_score} · Fidélité cours{" "}
                  {rehearsalResult.evaluation.fidelity_score})
                </strong>
                <p style={{ margin: 0 }}>{rehearsalResult.evaluation.pacing_verdict}</p>
                <ul style={{ margin: 0, paddingLeft: "1.2rem" }}>
                  {rehearsalResult.jury_questions.map((jq) => (
                    <li key={jq.number}>
                      <MathText text={jq.question} />
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

interface MasteryDashboardDto {
  overall_retention_pct: number;
  total_active_themes: number;
  total_flashcards: number;
  total_open_mistakes: number;
  themes: Array<{
    theme_id: string;
    theme_title: string;
    subject_name: string;
    retention_pct: number;
    due_flashcards_count: number;
    open_mistakes_count: number;
  }>;
  forgetting_alerts: Array<{
    theme_id: string;
    theme_title: string;
    retention_pct: number;
    reason: string;
  }>;
  daily_plan: Array<{ theme_id: string; label: string }>;
}

export function MasteryDashboardPanel({
  onSelectTheme,
  onWorkspaceRestored,
}: {
  onSelectTheme: (themeId: string) => void;
  onWorkspaceRestored?: () => void;
}) {
  const [data, setData] = useState<MasteryDashboardDto | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [restoringZip, setRestoringZip] = useState(false);
  const [restoreNotice, setRestoreNotice] = useState<string | null>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    fetch("/api/flashback/mastery/dashboard", { signal: ctrl.signal })
      .then((r) => {
        if (!r.ok) {
          throw new Error("Impossible de charger le tableau de bord de maîtrise.");
        }
        return r.json() as Promise<MasteryDashboardDto>;
      })
      .then((d) => {
        setData(d);
      })
      .catch((err: unknown) => {
        if (ctrl.signal.aborted) {
          return;
        }
        setLoadError(
          err instanceof Error
            ? err.message
            : "Connexion interrompue pendant le chargement du pilotage.",
        );
      });
    return () => ctrl.abort();
  }, [reloadTick]);

  if (loadError) {
    return (
      <section className={styles.viewerSheet} aria-label="Erreur de chargement du pilotage">
        <div className={styles.errorBanner} role="alert">
          <span>{loadError}</span>
          <button
            type="button"
            className={styles.btnSecondary}
            onClick={() => {
              setLoadError(null);
              setReloadTick((n) => n + 1);
            }}
          >
            Réessayer
          </button>
        </div>
      </section>
    );
  }

  if (!data) {
    return <div className={styles.skeletonBlock} aria-busy="true" />;
  }

  return (
    <section
      className={styles.viewerSheet}
      style={{ overflowY: "auto" }}
      aria-label="Tableau de bord de maîtrise et sauvegarde"
    >
      <div className={styles.sectionHeader}>
        <div>
          <h3 className={styles.sectionHeading}>
            <Award size={18} strokeWidth={1.75} aria-hidden="true" /> Pilotage de Maîtrise &
            Programme Quotidien
          </h3>
          <p style={{ margin: "0.25rem 0 0", color: "var(--ink-secondary)" }} className="tabular-nums">
            Rétention globale estimée : <strong>{data.overall_retention_pct} %</strong> ·{" "}
            {data.total_flashcards} cartes FSRS · {data.total_open_mistakes} erreurs actives
          </p>
        </div>

        <div className={styles.topbarActions}>
          <a href="/api/flashback/backup-zip" className={styles.btnPrimary}>
            <Download size={15} strokeWidth={1.75} aria-hidden="true" />
            Télécharger ma sauvegarde complète (.zip)
          </a>
          <label className={styles.btnSecondary} style={{ cursor: "pointer" }}>
            <Upload size={15} strokeWidth={1.75} aria-hidden="true" />
            {restoringZip ? "Restauration…" : "Restaurer (.zip)"}
            <input
              type="file"
              accept=".zip,application/zip"
              hidden
              disabled={restoringZip}
              onChange={(ev) => {
                const f = ev.target.files?.[0];
                ev.target.value = "";
                if (!f) {
                  return;
                }
                setRestoringZip(true);
                setRestoreNotice(null);
                restoreFlashbackBackupZip(f)
                  .then((res) => {
                    setRestoreNotice(
                      `Sauvegarde restaurée (${res.restored_rows} lignes, ${res.restored_raw_files + res.restored_derived_files} fichiers).`,
                    );
                    setReloadTick((n) => n + 1);
                    onWorkspaceRestored?.();
                  })
                  .catch((err: unknown) => {
                    setLoadError(
                      err instanceof Error
                        ? err.message
                        : "Impossible de restaurer l'archive ZIP.",
                    );
                  })
                  .finally(() => {
                    setRestoringZip(false);
                  });
              }}
            />
          </label>
        </div>
      </div>

      {restoreNotice && (
        <div
          role="status"
          style={{
            padding: "0.75rem 1rem",
            borderRadius: "var(--radius-md)",
            border: "1px solid rgba(16, 185, 129, 0.45)",
            backgroundColor: "rgba(16, 185, 129, 0.12)",
          }}
        >
          {restoreNotice}
        </div>
      )}

      {data.forgetting_alerts.length > 0 && (
        <div
          style={{
            padding: "0.9rem 1.1rem",
            borderRadius: "var(--radius-md)",
            backgroundColor: "var(--status-warn-bg)",
            border: "1px solid var(--status-warn-border)",
            color: "var(--status-warn-ink)",
          }}
        >
          <strong>
            <AlertTriangle size={15} strokeWidth={1.75} aria-hidden="true" /> Alertes notions en
            voie d&apos;oubli :
          </strong>
          <ul style={{ margin: "0.4rem 0 0", paddingLeft: "1.2rem" }}>
            {data.forgetting_alerts.map((al) => (
              <li key={al.theme_id}>
                <strong>{al.theme_title}</strong> — {al.reason}
              </li>
            ))}
          </ul>
        </div>
      )}

      {data.daily_plan.length > 0 && (
        <div>
          <strong>Programme de révision quotidien personnalisé :</strong>
          <ul className={styles.subjectList} style={{ marginTop: "0.5rem" }}>
            {data.daily_plan.map((item, idx) => (
              <li key={`${item.theme_id}-${idx}`}>
                <button
                  type="button"
                  className={styles.subjectPill}
                  onClick={() => onSelectTheme(item.theme_id)}
                >
                  <span>{item.label}</span>
                  <span>Ouvrir →</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div>
        <strong>Cartographie de rétention par thème :</strong>
        <div style={{ display: "flex", flexDirection: "column", gap: "0.55rem", marginTop: "0.55rem" }}>
          {data.themes.map((th) => (
            <div key={th.theme_id} className={styles.subjectPill}>
              <div>
                <strong>{th.theme_title}</strong>{" "}
                <small style={{ color: "var(--ink-secondary)" }}>({th.subject_name})</small>
              </div>
              <span className="tabular-nums">
                Rétention : <strong>{th.retention_pct} %</strong> · Échues :{" "}
                {th.due_flashcards_count}
              </span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
