"use client";

import {
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  LifeBuoy,
  Lightbulb,
  Loader2,
  RefreshCw,
  RotateCcw,
  Sigma,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  STEM_DISCIPLINE_OPTIONS,
  addCustomThemeStemSuggestion,
  convertStemErrorsToFlashcards,
  defaultVisualsForDiscipline,
  deleteStemSession,
  deleteThemeStemSuggestion,
  fetchThemeStemSuggestions,
  generateThemeStemExercise,
  generateThemeStemExerciseFromImages,
  generateStemSessionVariant,
  inferDisciplineFromSubject,
  listStemSessions,
  revealStemHint,
  submitStemAnswers,
  type StemDiscipline,
  type StemFormat,
  type StemLevel,
  type StemSessionDto,
  type StemSuggestionDto,
  type StemSuggestionsResponseDto,
  type StemVisualType,
} from "@/lib/flashback/stemExercisesApi";
import { backgroundJobsStore, useBackgroundTask } from "@/lib/flashback/backgroundJobsStore";
import { DifficultySlider10 } from "./DifficultySlider10";
import { MathText, RichMarkdownMath } from "./RichMarkdownMath";
import { StemSuggestionsPanel } from "./StemSuggestionsPanel";
import { OFFLINE_DISABLED_REASON, useOfflineMode } from "@/lib/offline-mode";
import labStyles from "./StemExerciseLab.module.css";
import styles from "./StudioShell.module.css";

type StemGeneratorMode = "custom" | "auto";

interface AttachedRefImage {
  id: string;
  file: File;
  previewUrl: string;
}

const MAX_REF_IMAGES = 3;
const MAX_REF_IMAGE_BYTES = 10 * 1024 * 1024;
const ALLOWED_REF_IMAGE_MIMES = new Set(["image/png", "image/jpeg", "image/webp"]);

const VISUAL_OPTIONS: Array<{ id: StemVisualType; label: string; group: "math" | "physics" }> = [
  { id: "plot", label: "Courbe", group: "math" },
  { id: "variation", label: "Tableau var./signes", group: "math" },
  { id: "interval", label: "Intervalles (ℝ)", group: "math" },
  { id: "geometry", label: "Géométrie 2D", group: "math" },
  { id: "geo3d", label: "Géométrie 3D", group: "math" },
  { id: "graph", label: "Graphe / Arbre", group: "math" },
  { id: "stats", label: "Stats / Lois", group: "math" },
  { id: "mechanics", label: "Forces / Mécanique", group: "physics" },
  { id: "circuit", label: "Circuit électrique", group: "physics" },
  { id: "optics", label: "Optique", group: "physics" },
];

const VALID_LEVELS_SET = new Set<StemLevel>(["college", "seconde", "premiere", "terminale", "superieur"]);

function readStoredStemLevel(): StemLevel {
  try {
    const raw = window.localStorage.getItem("clair_fb_stem_level") as StemLevel | null;
    if (raw && VALID_LEVELS_SET.has(raw)) return raw;
  } catch {
    // ignore CSP sandbox
  }
  return "seconde";
}

function readStoredStemDifficulty(themeId: string): number {
  try {
    const raw = Number(window.localStorage.getItem(`clair_fb_diff_${themeId}`));
    if (Number.isFinite(raw) && raw >= 1 && raw <= 10) return Math.round(raw);
  } catch {
    // ignore CSP sandbox
  }
  return 5;
}

export function StemExerciseLab({
  themeId,
  subjectName,
  themeTitle,
  courseMode,
  targetLanguage,
  onError,
  onOpenCommentary,
  onOpenOscours,
}: {
  themeId: string;
  subjectName?: string;
  themeTitle?: string;
  courseMode?: string;
  targetLanguage?: string | null;
  onError: (msg: string) => void;
  onOpenCommentary?: () => void;
  onOpenOscours?: (topic: string, context: Record<string, unknown>) => void;
}) {
  const initialDiscipline = inferDisciplineFromSubject({ subjectName, themeTitle, courseMode });
  const [mode, setMode] = useState<StemGeneratorMode>("custom");
  const [discipline, setDiscipline] = useState<StemDiscipline>(initialDiscipline);
  const [level, setLevelState] = useState<StemLevel>(() => readStoredStemLevel());
  const [format, setFormat] = useState<StemFormat>("guided_steps");
  const [difficultyLevel, setDifficultyLevelState] = useState<number>(() =>
    readStoredStemDifficulty(themeId),
  );
  const [configCollapsed, setConfigCollapsed] = useState(false);

  const setLevel = useCallback((next: StemLevel) => {
    setLevelState(next);
    try {
      window.localStorage.setItem("clair_fb_stem_level", next);
    } catch {
      // ignore CSP sandbox
    }
  }, []);

  const setDifficultyLevel = useCallback(
    (next: number) => {
      setDifficultyLevelState(next);
      try {
        window.localStorage.setItem(`clair_fb_diff_${themeId}`, String(next));
      } catch {
        // ignore CSP sandbox
      }
    },
    [themeId],
  );
  const [visualTypes, setVisualTypes] = useState<StemVisualType[]>(() =>
    defaultVisualsForDiscipline(initialDiscipline),
  );
  const [topicPrompt, setTopicPrompt] = useState("");
  const [refImages, setRefImages] = useState<AttachedRefImage[]>([]);
  const [dragActive, setDragActive] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const refImagesRef = useRef<AttachedRefImage[]>([]);

  const [generatingSuggestionId, setGeneratingSuggestionId] = useState<string | null>(null);

  const [sessions, setSessions] = useState<StemSessionDto[]>([]);
  const [active, setActive] = useState<StemSessionDto | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [hintLoadingId, setHintLoadingId] = useState<string | null>(null);
  const [fsrsNotice, setFsrsNotice] = useState<string | null>(null);

  const suggestionsTaskKey = `stem:suggestions:${themeId}:${discipline}:${level}`;
  const generateTaskKey = `stem:generate:${themeId}`;
  const submitTaskKey = `stem:submit:${themeId}`;

  const suggestionsTask = useBackgroundTask<StemSuggestionsResponseDto>(suggestionsTaskKey);
  const generateTask = useBackgroundTask<StemSessionDto>(generateTaskKey);
  const submitTask = useBackgroundTask<StemSessionDto>(submitTaskKey);

  const loading = generateTask.status === "running";
  const submitting = submitTask.status === "running";
  const { isOffline } = useOfflineMode();
  const loadingSuggestions = suggestionsTask.status === "running";
  const suggestions = suggestionsTask.data?.suggestions ?? [];
  const suggestionsModelId = suggestionsTask.data?.model_id ?? "google/gemini-4-neon";

  const lastGenRevisionRef = useRef<number>(generateTask.revision);
  const lastSubmitRevisionRef = useRef<number>(submitTask.revision);

  useEffect(() => {
    if (generateTask.status === "success" && generateTask.data && generateTask.revision !== lastGenRevisionRef.current) {
      lastGenRevisionRef.current = generateTask.revision;
      const created = generateTask.data;
      setSessions((prev) => [created, ...prev.filter((s) => s.id !== created.id)]);
      setActive(created);
      setAnswers(created.student_answers || {});
      setGeneratingSuggestionId(null);
      setConfigCollapsed(true);
    } else if (generateTask.status === "error" && generateTask.revision !== lastGenRevisionRef.current) {
      lastGenRevisionRef.current = generateTask.revision;
      setGeneratingSuggestionId(null);
    }
  }, [generateTask.status, generateTask.data, generateTask.revision]);

  useEffect(() => {
    if (submitTask.status === "success" && submitTask.data && submitTask.revision !== lastSubmitRevisionRef.current) {
      lastSubmitRevisionRef.current = submitTask.revision;
      const graded = submitTask.data;
      setActive((prev) => (prev && prev.id === graded.id ? graded : prev));
      setSessions((prev) => prev.map((s) => (s.id === graded.id ? graded : s)));
    }
  }, [submitTask.status, submitTask.data, submitTask.revision]);

  useEffect(() => {
    refImagesRef.current = refImages;
  }, [refImages]);

  useEffect(() => {
    return () => {
      for (const item of refImagesRef.current) {
        URL.revokeObjectURL(item.previewUrl);
      }
    };
  }, []);

  const addReferenceFiles = useCallback(
    (incoming: FileList | File[]) => {
      const files = Array.from(incoming);
      if (files.length === 0) return;
      const accepted: AttachedRefImage[] = [];
      let currentCount = refImagesRef.current.length;
      for (const file of files) {
        if (currentCount >= MAX_REF_IMAGES) {
          onError(`Maximum ${MAX_REF_IMAGES} images d'exercice autorisées.`);
          break;
        }
        if (!ALLOWED_REF_IMAGE_MIMES.has(file.type)) {
          onError(`Format non supporté pour « ${file.name} » (PNG, JPEG ou WebP uniquement).`);
          continue;
        }
        if (file.size > MAX_REF_IMAGE_BYTES) {
          onError(`L'image « ${file.name} » dépasse 10 Mo.`);
          continue;
        }
        accepted.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          file,
          previewUrl: URL.createObjectURL(file),
        });
        currentCount += 1;
      }
      if (accepted.length > 0) {
        setRefImages((prev) => [...prev, ...accepted]);
      }
    },
    [onError],
  );

  const removeReferenceImage = useCallback((id: string) => {
    setRefImages((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((item) => item.id !== id);
    });
  }, []);

  const handleRefreshSuggestions = useCallback(() => {
    void backgroundJobsStore.runTask(
      suggestionsTaskKey,
      () =>
        fetchThemeStemSuggestions(themeId, {
          discipline,
          level,
          force_refresh: true,
          difficulty_level: difficultyLevel,
        }),
      {
        preservePreviousData: true,
        onError: (msg) => onError(msg || "Impossible de charger les propositions Neon."),
      },
    );
  }, [difficultyLevel, discipline, level, onError, suggestionsTaskKey, themeId]);

  useEffect(() => {
    if (mode !== "auto") return;
    if (suggestionsTask.status === "running" || suggestionsTask.data !== null) return;
    void backgroundJobsStore.runTask(
      suggestionsTaskKey,
      () =>
        fetchThemeStemSuggestions(themeId, {
          discipline,
          level,
          force_refresh: false,
          difficulty_level: difficultyLevel,
        }),
      {
        preservePreviousData: true,
        onError: (msg) => onError(msg || "Impossible de charger les propositions Neon."),
      },
    );
  }, [mode, themeId, discipline, level, difficultyLevel, suggestionsTaskKey, suggestionsTask.status, suggestionsTask.data, onError]);

  const handleAddCustomSuggestion = useCallback(
    async (payload: { title: string; description: string }) => {
      await backgroundJobsStore.runTask(
        suggestionsTaskKey,
        () =>
          addCustomThemeStemSuggestion(themeId, {
            title: payload.title,
            description: payload.description,
            discipline,
            level,
            exercise_format: format,
            visual_types: visualTypes.slice(0, 2),
          }),
        {
          preservePreviousData: true,
          onError: (msg) => onError(msg || "Impossible d'enregistrer cette idée."),
        },
      );
    },
    [discipline, format, level, onError, suggestionsTaskKey, themeId, visualTypes],
  );

  const handleDeleteSuggestion = useCallback(
    async (suggestionId: string) => {
      await backgroundJobsStore.runTask(
        suggestionsTaskKey,
        () => deleteThemeStemSuggestion(themeId, suggestionId),
        {
          preservePreviousData: true,
          onError: (msg) => onError(msg || "Suppression impossible."),
        },
      );
    },
    [onError, suggestionsTaskKey, themeId],
  );

  const selectSession = useCallback((session: StemSessionDto | null) => {
    setActive(session);
    setAnswers(session?.student_answers || {});
    setFsrsNotice(null);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void listStemSessions(themeId)
      .then((list) => {
        if (cancelled) return;
        setSessions(list);
        const first = list[0] ?? null;
        setActive(first);
        setAnswers(first?.student_answers || {});
        setFsrsNotice(null);
      })
      .catch((err) => {
        if (cancelled) return;
        onError(err instanceof Error ? err.message : "Erreur de chargement des exercices.");
      });
    return () => {
      cancelled = true;
    };
  }, [themeId, onError]);

  const toggleVisual = (v: StemVisualType) => {
    setVisualTypes((prev) =>
      prev.includes(v) ? prev.filter((x) => x !== v) : [...prev, v].slice(0, 4),
    );
  };

  const handleDisciplineSwitch = (next: StemDiscipline) => {
    setDiscipline(next);
    setVisualTypes(defaultVisualsForDiscipline(next));
  };

  const handleGenerate = () => {
    setFsrsNotice(null);
    const imagesSnapshot = refImages.map((item) => item.file);
    void backgroundJobsStore.runTask(
      generateTaskKey,
      () =>
        imagesSnapshot.length > 0
          ? generateThemeStemExerciseFromImages(themeId, {
              images: imagesSnapshot,
              discipline,
              level,
              exercise_format: format,
              visual_types: visualTypes,
              topic_prompt: topicPrompt,
              difficulty_level: difficultyLevel,
            })
          : generateThemeStemExercise(themeId, {
              discipline,
              level,
              exercise_format: format,
              visual_types: visualTypes,
              topic_prompt: topicPrompt,
              difficulty_level: difficultyLevel,
            }),
      {
        onError: (msg) => onError(msg || "Échec de génération de l'exercice."),
      },
    );
  };

  const handleLaunchSuggestion = (suggestion: StemSuggestionDto) => {
    setGeneratingSuggestionId(suggestion.id);
    setFsrsNotice(null);
    void backgroundJobsStore.runTask(
      generateTaskKey,
      () =>
        generateThemeStemExercise(themeId, {
          discipline: suggestion.discipline,
          level: suggestion.level,
          exercise_format: suggestion.exercise_format,
          visual_types: suggestion.visual_types,
          topic_prompt: suggestion.topic_prompt,
          difficulty_level: difficultyLevel,
        }),
      {
        onError: (msg) => onError(msg || "Échec de génération de l'exercice."),
      },
    );
  };

  const handleRevealHint = async (questionId: string) => {
    if (!active) return;
    setHintLoadingId(questionId);
    try {
      const updated = await revealStemHint(active.id, questionId);
      setActive(updated);
      setSessions((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
    } catch (err) {
      onError(err instanceof Error ? err.message : "Impossible d'afficher l'indice.");
    } finally {
      setHintLoadingId(null);
    }
  };

  const handleSubmit = () => {
    if (!active) return;
    const sessionId = active.id;
    const answersSnapshot = { ...answers };
    void backgroundJobsStore.runTask(
      submitTaskKey,
      () => submitStemAnswers(sessionId, answersSnapshot),
      {
        onError: (msg) => onError(msg || "Erreur lors de la correction."),
      },
    );
  };

  const handleConvertFsrs = async () => {
    if (!active) return;
    try {
      const res = await convertStemErrorsToFlashcards(active.id, themeId);
      setFsrsNotice(`${res.created_count} flashcard(s) FSRS ajoutée(s) au thème !`);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Impossible de créer les flashcards.");
    }
  };

  const handleRegenerateVariant = () => {
    if (!active || loading || isOffline) return;
    const sourceId = active.id;
    setFsrsNotice(null);
    void backgroundJobsStore.runTask(
      generateTaskKey,
      () => generateStemSessionVariant(sourceId, difficultyLevel),
      {
        onError: (msg) => onError(msg || "Impossible de régénérer une variante de cet exercice."),
      },
    );
  };

  const handleResetSameExercise = () => {
    if (!active) return;
    setFsrsNotice(null);
    setAnswers({});
    setActive((prev) =>
      prev
        ? {
            ...prev,
            status: "in_progress",
            score_20: null,
            student_answers: {},
            grading: null,
          }
        : prev,
    );
  };

  const handleDelete = async (id: string) => {
    try {
      await deleteStemSession(id);
      const next = sessions.filter((s) => s.id !== id);
      setSessions(next);
      if (active?.id === id) selectSession(next[0] ?? null);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Suppression impossible.");
    }
  };

  const gradeByQ = new Map(
    (active?.grading?.results ?? []).map((r) => [r.question_id, r]),
  );

  return (
    <div className={labStyles.root}>
      {configCollapsed && active ? (
        <div
          className={labStyles.configCard}
          style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: "0.55rem 0.85rem" }}
        >
          <span style={{ fontSize: "0.84rem", fontWeight: 600 }}>
            Mode Focus Exercice — {active.title}
          </span>
          <button
            type="button"
            className={styles.btnSecondary}
            style={{ padding: "0.28rem 0.65rem", fontSize: "0.8rem" }}
            onClick={() => setConfigCollapsed(false)}
          >
            <ChevronDown size={14} aria-hidden="true" />
            <span>+ Config &amp; Nouvel exercice</span>
          </button>
        </div>
      ) : (
      <section
        className={labStyles.configCard}
        aria-label="Générateur d'exercices"
        onPaste={(e) => {
          if (mode !== "custom") return;
          const pastedImages: File[] = [];
          for (const item of Array.from(e.clipboardData?.items ?? [])) {
            if (item.kind === "file" && item.type.startsWith("image/")) {
              const f = item.getAsFile();
              if (f) pastedImages.push(f);
            }
          }
          if (pastedImages.length > 0) {
            e.preventDefault();
            addReferenceFiles(pastedImages);
          }
        }}
      >
        <div className={labStyles.modeBar} role="tablist" aria-label="Mode de génération d'exercice">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "custom"}
            className={`${labStyles.modeTab} ${mode === "custom" ? labStyles.modeTabActive : ""}`}
            onClick={() => setMode("custom")}
          >
            <Camera size={14} aria-hidden="true" />
            <span>Sur mesure / Photo d&apos;exo</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "auto"}
            className={`${labStyles.modeTab} ${mode === "auto" ? labStyles.modeTabActive : ""}`}
            onClick={() => setMode("auto")}
          >
            <Sparkles size={14} aria-hidden="true" />
            <span>Propositions auto du cours (Neon)</span>
          </button>
          {active && (
            <button
              type="button"
              className={styles.btnGhost}
              style={{ marginLeft: "auto", padding: "0.24rem 0.55rem", fontSize: "0.78rem" }}
              onClick={() => setConfigCollapsed(true)}
              title="Replier la configuration pour afficher l'exercice en plein écran"
            >
              <ChevronUp size={14} aria-hidden="true" />
              <span>Mode Focus</span>
            </button>
          )}
        </div>

        <div className={labStyles.row}>
          <div className={labStyles.pillGroup} role="group" aria-label="Matière de l'exercice">
            {STEM_DISCIPLINE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`${labStyles.pill} ${discipline === opt.id ? labStyles.pillActive : ""}`}
                onClick={() => handleDisciplineSwitch(opt.id)}
              >
                {opt.id === "languages" && targetLanguage
                  ? `Langues (${targetLanguage.toUpperCase()})`
                  : opt.label}
              </button>
            ))}
            {onOpenCommentary && (
              <button
                type="button"
                className={labStyles.pill}
                onClick={onOpenCommentary}
                title="Ouvrir l'atelier Prof Agrégé : commentaire de 2–3 textes, rédaction d'introduction, conclusion ou plan"
              >
                Commentaire &amp; Rédaction →
              </button>
            )}
          </div>

          <select
            className={styles.selectInput}
            style={{ width: "auto", padding: "0.38rem 0.65rem", fontSize: "0.82rem" }}
            value={level}
            onChange={(e) => setLevel(e.target.value as StemLevel)}
            aria-label="Niveau scolaire"
          >
            <option value="college">Collège</option>
            <option value="seconde">Seconde</option>
            <option value="premiere">Première</option>
            <option value="terminale">Terminale</option>
            <option value="superieur">Supérieur / Prépa</option>
          </select>

          {mode === "custom" && (
            <select
              className={styles.selectInput}
              style={{ width: "auto", padding: "0.38rem 0.65rem", fontSize: "0.82rem" }}
              value={format}
              onChange={(e) => setFormat(e.target.value as StemFormat)}
              aria-label="Format d'exercice"
            >
              <option value="guided_steps">Étapes guidées</option>
              <option value="bac_problem">Problème type Bac</option>
              <option value="application">Application directe</option>
              <option value="challenge">Défi / Approfondissement</option>
            </select>
          )}

          <DifficultySlider10
            id={`stem-difficulty-${themeId}`}
            value={difficultyLevel}
            onChange={setDifficultyLevel}
            compact
          />
        </div>

        {mode === "custom" ? (
          <>
            <div className={labStyles.pillGroup} role="group" aria-label="Supports visuels souhaités">
              {VISUAL_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`${labStyles.pill} ${visualTypes.includes(opt.id) ? labStyles.pillActive : ""}`}
                  onClick={() => toggleVisual(opt.id)}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div
              className={`${labStyles.dropZone} ${dragActive ? labStyles.dropZoneActive : ""}`}
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragActive(false);
                if (e.dataTransfer.files?.length) {
                  addReferenceFiles(e.dataTransfer.files);
                }
              }}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                multiple
                className={labStyles.hiddenFileInput}
                onChange={(e) => {
                  if (e.target.files?.length) {
                    addReferenceFiles(e.target.files);
                  }
                  e.target.value = "";
                }}
              />
              <div className={labStyles.dropZoneContent}>
                <button
                  type="button"
                  className={styles.btnGhost}
                  onClick={() => fileInputRef.current?.click()}
                  disabled={refImages.length >= MAX_REF_IMAGES || loading || isOffline}
                  title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
                >
                  <Upload size={14} aria-hidden="true" />
                  <span>Ajouter une photo / feuille d&apos;exo</span>
                </button>
                <span className={labStyles.dropZoneHint}>
                  Glisse-dépose ou colle (<code>Ctrl+V</code>) jusqu&apos;à 3 images (PNG/JPEG/WebP) : l&apos;IA lit la feuille et reproduit le même type d&apos;exercice avec de <strong>nouvelles valeurs</strong>.
                </span>
              </div>

              {refImages.length > 0 && (
                <div className={labStyles.thumbList}>
                  {refImages.map((img) => (
                    <div key={img.id} className={labStyles.thumbItem}>
                      <img src={img.previewUrl} alt={img.file.name} className={labStyles.thumbImg} />
                      <span className={labStyles.thumbName} title={img.file.name}>
                        {img.file.name}
                      </span>
                      <button
                        type="button"
                        className={labStyles.thumbRemoveBtn}
                        onClick={() => removeReferenceImage(img.id)}
                        aria-label={`Retirer ${img.file.name}`}
                        title="Retirer cette image"
                      >
                        <X size={12} aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className={labStyles.row}>
              <input
                type="text"
                className={labStyles.topicInput}
                value={topicPrompt}
                disabled={isOffline}
                onChange={(e) => setTopicPrompt(e.target.value)}
                placeholder={
                  isOffline
                    ? OFFLINE_DISABLED_REASON
                    : refImages.length > 0
                      ? "Consigne optionnelle (ex. « uniquement l'exo 2 », « un peu plus difficile »)…"
                      : "Décris l'exercice voulu : calcul d'images/antécédents, étude de courbe, circuit RC…"
                }
              />
              <button
                type="button"
                className={`${styles.btnPrimary} ${labStyles.generateBtn}`}
                onClick={() => void handleGenerate()}
                disabled={loading || isOffline}
                title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
              >
                {loading ? (
                  <Loader2 size={14} className={styles.spinIcon} />
                ) : refImages.length > 0 ? (
                  <Camera size={14} />
                ) : (
                  <Sigma size={14} />
                )}
                <span>
                  {loading
                    ? "Génération…"
                    : refImages.length > 0
                      ? "Reproduire (nouvelles valeurs)"
                      : "Générer un exercice"}
                </span>
              </button>
            </div>
          </>
        ) : (
          <StemSuggestionsPanel
            suggestions={suggestions}
            modelId={suggestionsModelId}
            loadingSuggestions={loadingSuggestions}
            generatingSuggestionId={generatingSuggestionId}
            disabled={loading || isOffline}
            onRefresh={handleRefreshSuggestions}
            onLaunchSuggestion={handleLaunchSuggestion}
            onAddCustomSuggestion={handleAddCustomSuggestion}
            onDeleteSuggestion={handleDeleteSuggestion}
          />
        )}
      </section>
      )}

      {sessions.length > 0 && (
        <div className={labStyles.historyBar}>
          <span style={{ fontSize: "0.78rem", color: "var(--ink-muted)" }}>Historique :</span>
          {sessions.slice(0, 8).map((s) => (
            <button
              key={s.id}
              type="button"
              className={`${labStyles.pill} ${active?.id === s.id ? labStyles.pillActive : ""}`}
              onClick={() => selectSession(s)}
            >
              {s.title.slice(0, 34)}
              {s.score_20 !== null ? ` · ${s.score_20}/20` : ""}
            </button>
          ))}
        </div>
      )}

      {active && (
        <article className={labStyles.exerciseCard}>
          <header className={labStyles.headerBar}>
            <div>
              <h3 style={{ margin: 0, fontSize: "1.05rem" }}>{active.title}</h3>
              <span style={{ fontSize: "0.78rem", color: "var(--ink-muted)" }}>
                {STEM_DISCIPLINE_OPTIONS.find((d) => d.id === active.discipline)?.label ?? active.discipline} · {active.level}
              </span>
            </div>
            <div className={labStyles.row}>
              {active.score_20 !== null && (
                <span className={labStyles.scoreBadge}>Note : {active.score_20} / 20</span>
              )}
              {onOpenOscours && (
                <button
                  type="button"
                  className={styles.btnGhost}
                  style={{ padding: "0.28rem 0.58rem", fontSize: "0.78rem" }}
                  onClick={() =>
                    onOpenOscours(active.title || active.topic_prompt || themeTitle || "Exercice", {
                      exercise_title: active.title,
                      statement_excerpt: active.statement_markdown.slice(0, 600),
                      score_20: active.score_20,
                    })
                  }
                  title="Ouvrir le parcours Oscours pas-à-pas sur cette notion"
                >
                  <LifeBuoy size={13} aria-hidden="true" />
                  <span>Oscours !</span>
                </button>
              )}
              <button
                type="button"
                className={styles.btnSecondary}
                style={{ padding: "0.28rem 0.62rem", fontSize: "0.8rem" }}
                onClick={handleResetSameExercise}
                title="Réinitialiser tes réponses pour refaire cet exercice hors-ligne"
              >
                <RotateCcw size={13} />
                <span>Recommencer</span>
              </button>
              <button
                type="button"
                className={styles.btnSecondary}
                style={{ padding: "0.28rem 0.62rem", fontSize: "0.8rem" }}
                onClick={handleRegenerateVariant}
                disabled={loading || isOffline}
                title={isOffline ? OFFLINE_DISABLED_REASON : "Générer une variante inédite avec le même principe mais de nouvelles valeurs"}
              >
                {loading ? <Loader2 size={13} className={styles.spinIcon} /> : <RefreshCw size={13} />}
                <span>{loading ? "Variante…" : "Refaire (nouvelles valeurs)"}</span>
              </button>
              <button
                type="button"
                className={styles.btnGhost}
                onClick={() => void handleDelete(active.id)}
                title="Supprimer cet exercice"
              >
                <Trash2 size={14} />
              </button>
            </div>
          </header>

          <div className={labStyles.statementBox}>
            <RichMarkdownMath markdown={active.statement_markdown} />
          </div>

          {active.questions.map((q, idx) => {
            const grade = gradeByQ.get(q.id);
            const canRevealMore = q.revealed_hints.length < q.total_hints && active.status !== "graded";
            return (
              <div key={q.id} className={labStyles.questionCard}>
                <div className={labStyles.questionHead}>
                  <strong>
                    Question {idx + 1} ({q.points} pts)
                  </strong>
                  {canRevealMore && (
                    <button
                      type="button"
                      className={styles.btnGhost}
                      onClick={() => void handleRevealHint(q.id)}
                      disabled={hintLoadingId === q.id}
                    >
                      <Lightbulb size={13} />
                      <span>
                        Indice {q.revealed_hints.length + 1}/{q.total_hints}
                      </span>
                    </button>
                  )}
                </div>

                <RichMarkdownMath markdown={q.prompt_markdown} />

                {q.revealed_hints.length > 0 && (
                  <div className={labStyles.hintList}>
                    {q.revealed_hints.map((hint, hIdx) => (
                      <div key={`${q.id}-h-${hIdx}`} className={labStyles.hintItem}>
                        <strong>Indice {hIdx + 1} :</strong> <RichMarkdownMath markdown={hint} compact />
                      </div>
                    ))}
                  </div>
                )}

                {q.question_type === "mcq" && q.choices.length > 0 ? (
                  <div className={labStyles.pillGroup}>
                    {q.choices.map((ch) => (
                      <button
                        key={ch}
                        type="button"
                        disabled={active.status === "graded"}
                        className={`${labStyles.pill} ${answers[q.id] === ch ? labStyles.pillActive : ""}`}
                        onClick={() => setAnswers((prev) => ({ ...prev, [q.id]: ch }))}
                      >
                        <MathText text={ch} />
                      </button>
                    ))}
                  </div>
                ) : (
                  <input
                    type="text"
                    className={labStyles.answerInput}
                    disabled={active.status === "graded"}
                    value={answers[q.id] ?? ""}
                    onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                    placeholder={
                      q.question_type === "numeric"
                        ? `Ta valeur${q.unit ? ` (en ${q.unit})` : ""}… ex. 4,9 ou sqrt(2)/2`
                        : "Rédige ta réponse ou ta démarche…"
                    }
                  />
                )}

                {grade && (
                  <div className={grade.is_correct ? labStyles.feedbackOk : labStyles.feedbackKo}>
                    <strong>
                      {grade.is_correct ? "✓ Correct" : "✗ À reprendre"} ({grade.earned_points}/{grade.max_points} pts)
                    </strong>
                    <RichMarkdownMath markdown={grade.feedback_markdown} compact />
                  </div>
                )}
              </div>
            );
          })}

          <div className={labStyles.row}>
            {active.status !== "graded" ? (
              <button
                type="button"
                className={styles.btnPrimary}
                onClick={() => void handleSubmit()}
                disabled={submitting}
              >
                {submitting ? <Loader2 size={14} className={styles.spinIcon} /> : <CheckCircle2 size={14} />}
                <span>{submitting ? "Correction en cours…" : "Corriger mon exercice"}</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className={styles.btnSecondary}
                  onClick={handleResetSameExercise}
                  title="Réinitialiser tes réponses et refaire cet exercice hors-ligne"
                >
                  <RotateCcw size={14} />
                  <span>Recommencer cet exercice</span>
                </button>
                <button
                  type="button"
                  className={styles.btnPrimary}
                  onClick={handleRegenerateVariant}
                  disabled={loading || isOffline}
                  title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
                >
                  {loading ? <Loader2 size={14} className={styles.spinIcon} /> : <RefreshCw size={14} />}
                  <span>{loading ? "Génération de la variante…" : "Refaire avec nouvelles valeurs"}</span>
                </button>
                <button
                  type="button"
                  className={styles.btnSecondary}
                  onClick={() => void handleConvertFsrs()}
                >
                  <Sparkles size={14} />
                  <span>Ajouter les points faibles en Flashcards FSRS</span>
                </button>
                {fsrsNotice && (
                  <span style={{ fontSize: "0.84rem", color: "var(--chroma-emerald, #059669)", fontWeight: 600 }}>
                    {fsrsNotice}
                  </span>
                )}
              </>
            )}
          </div>
        </article>
      )}
    </div>
  );
}
