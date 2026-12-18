"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  FastForward,
  Layers,
  Lightbulb,
  Loader2,
  Mic,
  Plus,
  Send,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  XCircle,
} from "lucide-react";
import { VoiceRecorderButton } from "@/components/voice-recorder-button";
import {
  createFlashcardFromRecitationSession,
  deleteRecitationSession,
  fetchRecitationMeta,
  fetchRecitationSession,
  listRecitationSessions,
  runRecitationTurn,
  type RecitationAction,
  type RecitationLevelMetaDto,
  type RecitationMessageDto,
  type RecitationMetaDto,
  type RecitationSessionDto,
  type RecitationVerdict,
} from "@/lib/flashback/recitationApi";
import { synthesizeSpeech } from "@/lib/voice-api";
import { OFFLINE_DISABLED_REASON, useOfflineMode } from "@/lib/offline-mode";
import { formatHistoryDate } from "./GenerationHistoryPicker";
import rStyles from "./RecitationLab.module.css";
import { MathText, RichMarkdownMath } from "./RichMarkdownMath";
import styles from "./StudioShell.module.css";

export interface RecitationLabProps {
  themeId: string;
  themeTitle?: string;
  courses?: ReadonlyArray<{ id: string; title: string }>;
  nativeLanguage?: string;
  sttEnabled?: boolean;
  onFlashcardCreated?: () => void;
}

const FALLBACK_DIFFICULTY_LEVELS: ReadonlyArray<RecitationLevelMetaDto> = [
  { level: 1, label: "Je démarre sur ce cours", short: "Démarrage", prompt: "Questions très simples sur une seule idée de base à la fois." },
  { level: 2, label: "Découverte guidée", short: "Découverte", prompt: "Grandes idées et vocabulaire de base avec questions directes." },
  { level: 3, label: "Premiers repères", short: "Repères", prompt: "Définitions fondamentales et un exemple simple du cours." },
  { level: 4, label: "Bases solides", short: "Bases", prompt: "Règles principales, formules de base et liens simples." },
  { level: 5, label: "Niveau intermédiaire", short: "Intermédiaire", prompt: "Propriétés complètes, formules exactes et explications « pourquoi / comment »." },
  { level: 6, label: "Maîtrise du chapitre", short: "Maîtrise", prompt: "Restitutions structurées et premiers pièges classiques." },
  { level: 7, label: "Prêt pour le contrôle", short: "Contrôle / DS", prompt: "Questions croisées avec conditions d'application et contre-exemples." },
  { level: 8, label: "Niveau avancé", short: "Avancé", prompt: "Démonstrations, enchaînements logiques rigoureux et cas particuliers." },
  { level: 9, label: "Niveau expert", short: "Expert", prompt: "Synthèse poussée, distinctions subtiles et justifications sans guidage." },
  { level: 10, label: "Je suis déjà un pro", short: "Pro", prompt: "Récitation intégrale : démonstrations complètes, conditions exactes et contre-exemples pointus." },
];

const FALLBACK_STRICTNESS_LEVELS: ReadonlyArray<RecitationLevelMetaDto> = [
  { level: 1, label: "Très cool · réexplique tout", short: "Très cool", prompt: "Valide dès que l'idée générale est comprise et réexplique simplement." },
  { level: 2, label: "Cool & pédagogue", short: "Cool", prompt: "Tolère les formulations approximatives si le sens est bon." },
  { level: 3, label: "Bienveillant", short: "Bienveillant", prompt: "Encourage, réexplique ce qui manque et fait reformuler l'essentiel." },
  { level: 4, label: "Pédagogue attentif", short: "Attentif", prompt: "Chaleureux mais vérifie la présence des mots-clés importants." },
  { level: 5, label: "Prof équilibré", short: "Équilibré", prompt: "Attend une réponse claire, juste et structurée avant de valider." },
  { level: 6, label: "Sérieux", short: "Sérieux", prompt: "Exige les bons termes du cours et les étapes logiques clés." },
  { level: 7, label: "Exigeant", short: "Exigeant", prompt: "Relève chaque imprécision de vocabulaire, d'ordre ou de condition." },
  { level: 8, label: "Très exigeant", short: "Très exigeant", prompt: "Faible tolérance aux approximations : exige la définition ou formule précise." },
  { level: 9, label: "Sévère", short: "Sévère", prompt: "Presque aucune concession sur les notations, dates, signes et termes techniques." },
  { level: 10, label: "Impitoyable (Pro)", short: "Impitoyable", prompt: "Zéro tolérance : sanctionne la moindre imprécision jusqu'à une récitation irréprochable." },
];

function resolveLevelMeta(
  levels: ReadonlyArray<RecitationLevelMetaDto>,
  targetLevel: number,
  fallback: ReadonlyArray<RecitationLevelMetaDto>,
): RecitationLevelMetaDto {
  const clamped = Math.max(1, Math.min(10, Math.round(targetLevel)));
  return (
    levels.find((item) => item.level === clamped) ??
    fallback.find((item) => item.level === clamped) ??
    fallback[2]!
  );
}

function stripMarkdownForSpeech(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\[[A-Z0-9]{2,14}-[A-Z0-9_]{2,14}\]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function readRecitationDraft(storageId: string): string {
  if (typeof window === "undefined") {
    return "";
  }
  try {
    return window.sessionStorage.getItem(storageId) ?? "";
  } catch {
    return "";
  }
}

function persistRecitationDraft(storageId: string, value: string): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    if (value) {
      window.sessionStorage.setItem(storageId, value);
    } else {
      window.sessionStorage.removeItem(storageId);
    }
  } catch {
    // Ignorer quota storage
  }
}

function renderVerdictBadge(verdict: RecitationVerdict | null | undefined): React.ReactNode {
  if (verdict === "ok") {
    return (
      <span className={rStyles.verdictOk}>
        <CheckCircle2 size={13} strokeWidth={2} aria-hidden="true" />
        Validé
      </span>
    );
  }
  if (verdict === "partial") {
    return (
      <span className={rStyles.verdictPartial}>
        <AlertTriangle size={13} strokeWidth={2} aria-hidden="true" />
        À préciser
      </span>
    );
  }
  if (verdict === "miss") {
    return (
      <span className={rStyles.verdictMiss}>
        <XCircle size={13} strokeWidth={2} aria-hidden="true" />
        Lacune
      </span>
    );
  }
  return null;
}

export function RecitationLab(props: RecitationLabProps) {
  return <RecitationLabScoped key={props.themeId} {...props} />;
}

function RecitationLabScoped({
  themeId,
  themeTitle,
  courses = [],
  nativeLanguage,
  sttEnabled = true,
  onFlashcardCreated,
}: RecitationLabProps) {
  const [meta, setMeta] = useState<RecitationMetaDto | null>(null);
  const [selectedCourseId, setSelectedCourseId] = useState<string>("");
  const [difficultyLevel, setDifficultyLevel] = useState<number>(3);
  const [strictnessLevel, setStrictnessLevel] = useState<number>(3);

  const [sessions, setSessions] = useState<RecitationSessionDto[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState<boolean>(true);
  const [sessionOpening, setSessionOpening] = useState<boolean>(false);
  const [activeSession, setActiveSession] = useState<RecitationSessionDto | null>(null);

  const [turnBusy, setTurnBusy] = useState<RecitationAction | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<boolean>(false);
  const [deleting, setDeleting] = useState<boolean>(false);

  const [creatingCardMsgId, setCreatingCardMsgId] = useState<string | null>(null);
  const [createdCardMsgIds, setCreatedCardMsgIds] = useState<Record<string, boolean>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [ttsAutoEnabled, setTtsAutoEnabled] = useState<boolean>(false);
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const [ttsLoadingMsgId, setTtsLoadingMsgId] = useState<string | null>(null);
  const { isOffline } = useOfflineMode();

  const draftStorageId = `clair:recite:draft:${themeId}:${activeSession?.id ?? "new"}`;
  const [draftState, setDraftState] = useState<{ scope: string; value: string }>(() => ({
    scope: draftStorageId,
    value: readRecitationDraft(draftStorageId),
  }));
  const draft = draftState.scope === draftStorageId ? draftState.value : readRecitationDraft(draftStorageId);

  const threadRef = useRef<HTMLDivElement | null>(null);
  const pinnedToBottomRef = useRef<boolean>(true);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const ttsAbortRef = useRef<AbortController | null>(null);

  const stopSpeech = useCallback(() => {
    if (ttsAbortRef.current) {
      ttsAbortRef.current.abort();
      ttsAbortRef.current = null;
    }
    if (audioRef.current) {
      try {
        audioRef.current.pause();
        audioRef.current.src = "";
      } catch {
        // Ignorer arrêt audio
      }
      audioRef.current = null;
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    setSpeakingMsgId(null);
    setTtsLoadingMsgId(null);
  }, []);

  useEffect(() => {
    return () => {
      stopSpeech();
    };
  }, [stopSpeech]);

  useEffect(() => {
    let cancelled = false;
    void fetchRecitationMeta()
      .then((res) => {
        if (!cancelled) {
          setMeta(res);
        }
      })
      .catch(() => {
        // Fallback local 10×10 déjà disponible si le chargement échoue
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const refreshSessionsList = useCallback(
    async (courseFilter: string) => {
      setSessionsLoading(true);
      try {
        const list = await listRecitationSessions(themeId, courseFilter || null);
        setSessions(list);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Impossible de charger les sessions de récitation.");
      } finally {
        setSessionsLoading(false);
      }
    },
    [themeId],
  );

  useEffect(() => {
    let cancelled = false;
    void listRecitationSessions(themeId, selectedCourseId || null)
      .then((list) => {
        if (!cancelled) {
          setSessions(list);
          setSessionsLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : "Impossible de charger les sessions de récitation.",
          );
          setSessionsLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [themeId, selectedCourseId]);

  const speakMessage = useCallback(
    async (msg: RecitationMessageDto) => {
      if (speakingMsgId === msg.id || ttsLoadingMsgId === msg.id) {
        stopSpeech();
        return;
      }
      stopSpeech();

      const combined =
        msg.next_question && !msg.content.includes(msg.next_question)
          ? `${msg.content}\n\n${msg.next_question}`
          : msg.content;
      const speechText = stripMarkdownForSpeech(combined);
      if (!speechText) {
        return;
      }

      const controller = new AbortController();
      ttsAbortRef.current = controller;
      setTtsLoadingMsgId(msg.id);

      try {
        const blob = await synthesizeSpeech(speechText, undefined, undefined, controller.signal);
        if (controller.signal.aborted) {
          return;
        }
        const url = URL.createObjectURL(blob);
        audioUrlRef.current = url;
        const audio = new Audio(url);
        audioRef.current = audio;
        audio.onended = () => {
          stopSpeech();
        };
        audio.onerror = () => {
          stopSpeech();
          setError("La lecture audio de la réponse du professeur a échoué.");
        };
        setTtsLoadingMsgId(null);
        setSpeakingMsgId(msg.id);
        await audio.play();
      } catch (err) {
        if (controller.signal.aborted || (err instanceof DOMException && err.name === "AbortError")) {
          return;
        }
        stopSpeech();
        setError(err instanceof Error ? err.message : "Synthèse vocale indisponible.");
      }
    },
    [speakingMsgId, stopSpeech, ttsLoadingMsgId],
  );

  function updateDraft(nextValue: string, targetStorageId = draftStorageId) {
    setDraftState({ scope: targetStorageId, value: nextValue });
    persistRecitationDraft(targetStorageId, nextValue);
  }

  function scrollThreadIfPinned() {
    const el = threadRef.current;
    if (!el || !pinnedToBottomRef.current) {
      return;
    }
    requestAnimationFrame(() => {
      el.scrollTop = el.scrollHeight;
    });
  }

  async function handleSelectExistingSession(sessionId: string) {
    setConfirmDelete(false);
    setNotice(null);
    setError(null);
    stopSpeech();
    if (!sessionId) {
      setActiveSession(null);
      return;
    }
    setSessionOpening(true);
    try {
      const full = await fetchRecitationSession(sessionId);
      setActiveSession(full);
      setDifficultyLevel(full.difficulty_level);
      setStrictnessLevel(full.strictness_level);
      pinnedToBottomRef.current = true;
      scrollThreadIfPinned();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible d'ouvrir cette session.");
    } finally {
      setSessionOpening(false);
    }
  }

  async function executeTurn(action: RecitationAction) {
    if (turnBusy !== null) {
      return;
    }
    const trimmedAnswer = draft.trim();
    if (action === "answer" && !trimmedAnswer) {
      return;
    }

    setTurnBusy(action);
    setError(null);
    setNotice(null);
    setConfirmDelete(false);
    stopSpeech();

    const isFreshStart = action === "start";
    const targetSessionId = isFreshStart ? null : activeSession?.id ?? null;
    const effectiveCourseId = isFreshStart
      ? selectedCourseId || null
      : activeSession
        ? activeSession.course_id
        : selectedCourseId || null;

    try {
      const turnRes = await runRecitationTurn({
        themeId,
        sessionId: targetSessionId,
        courseId: effectiveCourseId,
        action,
        userAnswer: action === "answer" ? trimmedAnswer : "",
        difficultyLevel,
        strictnessLevel,
      });

      const updatedSession = turnRes.session;
      setActiveSession(updatedSession);
      if (action === "answer") {
        const nextDraftScope = `clair:recite:draft:${themeId}:${updatedSession.id}`;
        updateDraft("", nextDraftScope);
        persistRecitationDraft(draftStorageId, "");
      }
      pinnedToBottomRef.current = true;
      scrollThreadIfPinned();
      void refreshSessionsList(selectedCourseId);

      if (ttsAutoEnabled) {
        const msgs = updatedSession.messages ?? [];
        const latestAssistant = [...msgs].reverse().find((m) => m.role === "assistant");
        if (latestAssistant) {
          void speakMessage(latestAssistant);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Échec du tour de récitation.");
    } finally {
      setTurnBusy(null);
    }
  }

  async function handleDeleteActiveSession() {
    if (!activeSession || deleting) {
      return;
    }
    const targetId = activeSession.id;
    setDeleting(true);
    setError(null);
    setNotice(null);
    stopSpeech();
    try {
      await deleteRecitationSession(targetId);
      persistRecitationDraft(`clair:recite:draft:${themeId}:${targetId}`, "");
      setActiveSession(null);
      setConfirmDelete(false);
      await refreshSessionsList(selectedCourseId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible de supprimer la session.");
    } finally {
      setDeleting(false);
    }
  }

  async function handleCreateFsrsCard(msg: RecitationMessageDto) {
    if (!activeSession || creatingCardMsgId !== null) {
      return;
    }
    setCreatingCardMsgId(msg.id);
    setError(null);
    try {
      await createFlashcardFromRecitationSession({
        sessionId: activeSession.id,
        frontMarkdown: msg.suggested_flashcard?.front,
        backMarkdown: msg.suggested_flashcard?.back,
      });
      setCreatedCardMsgIds((prev) => ({ ...prev, [msg.id]: true }));
      setNotice("Carte FSRS ajoutée au paquet !");
      onFlashcardCreated?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible de créer la flashcard FSRS.");
    } finally {
      setCreatingCardMsgId(null);
    }
  }

  const difficultyMeta = resolveLevelMeta(
    meta?.difficulty_levels ?? FALLBACK_DIFFICULTY_LEVELS,
    difficultyLevel,
    FALLBACK_DIFFICULTY_LEVELS,
  );
  const strictnessMeta = resolveLevelMeta(
    meta?.strictness_levels ?? FALLBACK_STRICTNESS_LEVELS,
    strictnessLevel,
    FALLBACK_STRICTNESS_LEVELS,
  );

  const messages = activeSession?.messages ?? [];
  const stats = activeSession?.stats ?? null;
  const sttLanguage = nativeLanguage?.slice(0, 2).toLowerCase() || "fr";

  const findCourseTitle = (cid: string | null): string => {
    if (!cid) {
      return themeTitle ? `Thème · ${themeTitle}` : "Thème entier";
    }
    return courses.find((c) => c.id === cid)?.title ?? "Cours ciblé";
  };

  return (
    <div className={rStyles.recitationRoot}>
      {/* Barre de portée, historique de séances, TTS et double curseur 10×10 */}
      <div className={rStyles.toolbarCard}>
        <div className={rStyles.toolbarTopRow}>
          <div className={rStyles.toolbarGroup}>
            <span className={rStyles.titleBadge}>
              <Mic size={16} strokeWidth={1.9} aria-hidden="true" />
              Mode Réciter 10×10
            </span>

            <label className={rStyles.scopeField}>
              <span>Portée :</span>
              <select
                className={rStyles.compactSelect}
                value={selectedCourseId}
                onChange={(e) => {
                  const nextCourse = e.target.value;
                  setSessionsLoading(true);
                  setSelectedCourseId(nextCourse);
                  setActiveSession(null);
                  setConfirmDelete(false);
                  stopSpeech();
                }}
                aria-label="Portée de la récitation"
              >
                <option value="">
                  {themeTitle ? `Thème entier (${themeTitle})` : "Thème entier"}
                </option>
                {courses.map((course) => (
                  <option key={course.id} value={course.id}>
                    Cours : {course.title}
                  </option>
                ))}
              </select>
            </label>

            <select
              className={rStyles.compactSelect}
              value={activeSession?.id ?? ""}
              disabled={sessionsLoading || sessionOpening}
              onChange={(e) => void handleSelectExistingSession(e.target.value)}
              aria-label="Historique des séances de récitation"
            >
              <option value="">
                {sessionsLoading
                  ? "Chargement des séances…"
                  : sessions.length === 0
                    ? "Aucune séance enregistrée"
                    : `Reprendre une séance (${sessions.length})`}
              </option>
              {sessions.map((sess) => {
                const scopeShort = findCourseTitle(sess.course_id).slice(0, 26);
                const validCount = sess.stats?.validated_topics?.length ?? 0;
                return (
                  <option key={sess.id} value={sess.id}>
                    {scopeShort} · D{sess.difficulty_level}/S{sess.strictness_level} ·{" "}
                    {validCount} validée(s) · {formatHistoryDate(sess.updated_at || sess.created_at)}
                  </option>
                );
              })}
            </select>
          </div>

          <div className={rStyles.toolbarGroup}>
            <button
              type="button"
              aria-pressed={ttsAutoEnabled}
              className={`${rStyles.ttsToggle} ${ttsAutoEnabled ? rStyles.ttsToggleActive : ""}`}
              onClick={() => {
                if (ttsAutoEnabled) {
                  stopSpeech();
                }
                setTtsAutoEnabled((prev) => !prev);
              }}
              title="Lire automatiquement à voix haute les retours du professeur"
            >
              {ttsAutoEnabled ? (
                <Volume2 size={14} strokeWidth={1.9} aria-hidden="true" />
              ) : (
                <VolumeX size={14} strokeWidth={1.9} aria-hidden="true" />
              )}
              Voix du prof (TTS)
            </button>

            <button
              type="button"
              className={styles.btnPrimary}
              disabled={turnBusy !== null || sessionOpening || isOffline}
              title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
              onClick={() => void executeTurn("start")}
            >
              {turnBusy === "start" ? (
                <Loader2 size={14} className={styles.spin} aria-hidden="true" />
              ) : (
                <Plus size={14} strokeWidth={1.9} aria-hidden="true" />
              )}
              Nouvelle séance
            </button>

            {activeSession && !confirmDelete && (
              <button
                type="button"
                className={styles.btnGhost}
                disabled={deleting || turnBusy !== null}
                onClick={() => setConfirmDelete(true)}
                aria-label="Supprimer cette séance de récitation"
                title="Supprimer cette séance"
              >
                <Trash2 size={14} strokeWidth={1.85} aria-hidden="true" />
                Supprimer
              </button>
            )}

            {activeSession && confirmDelete && (
              <div className={rStyles.deleteConfirmGroup} role="group" aria-label="Confirmer la suppression">
                <span>Supprimer cette séance ?</span>
                <button
                  type="button"
                  className={styles.btnDanger}
                  style={{ padding: "0.2rem 0.5rem", fontSize: "0.76rem" }}
                  disabled={deleting}
                  onClick={() => void handleDeleteActiveSession()}
                >
                  {deleting ? "Suppression…" : "Supprimer la séance"}
                </button>
                <button
                  type="button"
                  className={styles.btnSecondary}
                  style={{ padding: "0.2rem 0.5rem", fontSize: "0.76rem" }}
                  disabled={deleting}
                  onClick={() => setConfirmDelete(false)}
                >
                  Conserver
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Double curseur 10×10 : Difficulté × Sévérité */}
        <div className={rStyles.slidersGrid}>
          <div className={rStyles.sliderBox}>
            <div className={rStyles.sliderHeader}>
              <label htmlFor="recite-difficulty-slider" className={rStyles.sliderLabel}>
                Difficulté
              </label>
              <span className={rStyles.levelBadge}>
                {difficultyLevel}/10 · {difficultyMeta.label}
              </span>
            </div>
            <input
              id="recite-difficulty-slider"
              type="range"
              min={1}
              max={10}
              step={1}
              className={rStyles.rangeInput}
              value={difficultyLevel}
              onChange={(e) => setDifficultyLevel(Number(e.target.value))}
            />
            <p className={rStyles.sliderHint}>
              <strong>{difficultyMeta.short}</strong> — {difficultyMeta.prompt}
            </p>
          </div>

          <div className={rStyles.sliderBox}>
            <div className={rStyles.sliderHeader}>
              <label htmlFor="recite-strictness-slider" className={rStyles.sliderLabel}>
                Sévérité / Exigence
              </label>
              <span className={rStyles.levelBadge}>
                {strictnessLevel}/10 · {strictnessMeta.label}
              </span>
            </div>
            <input
              id="recite-strictness-slider"
              type="range"
              min={1}
              max={10}
              step={1}
              className={rStyles.rangeInput}
              value={strictnessLevel}
              onChange={(e) => setStrictnessLevel(Number(e.target.value))}
            />
            <p className={rStyles.sliderHint}>
              <strong>{strictnessMeta.short}</strong> — {strictnessMeta.prompt}
            </p>
          </div>
        </div>
      </div>

      {error && (
        <div className={rStyles.alertError} role="alert">
          <span>{error}</span>
          <button
            type="button"
            className={styles.btnSecondary}
            style={{ padding: "0.24rem 0.55rem", fontSize: "0.78rem" }}
            onClick={() => setError(null)}
          >
            Fermer
          </button>
        </div>
      )}

      {notice && (
        <div className={rStyles.alertSuccess} role="status">
          <span>{notice}</span>
          <button
            type="button"
            className={styles.btnSecondary}
            style={{ padding: "0.24rem 0.55rem", fontSize: "0.78rem" }}
            onClick={() => setNotice(null)}
          >
            OK
          </button>
        </div>
      )}

      {activeSession && stats && (
        <div className={rStyles.statsBar} aria-label="Progression de la séance">
          <div className={rStyles.statsMetrics}>
            <span className={rStyles.statChip}>
              Notions validées : <strong>{stats.validated_topics.length}</strong>
            </span>
            <span className={rStyles.statChip}>
              Réussites :{" "}
              <strong>
                {stats.ok_count} / {stats.turns_count}
              </strong>
            </span>
            {stats.partial_count > 0 && (
              <span className={rStyles.statChip}>À préciser : {stats.partial_count}</span>
            )}
            {stats.miss_count > 0 && (
              <span className={rStyles.statChip}>Lacunes : {stats.miss_count}</span>
            )}
          </div>
          {stats.current_topic && (
            <span className={rStyles.topicChip} title={stats.current_topic}>
              <span>Notion active :</span>
              <strong className={rStyles.topicChipText}>{stats.current_topic}</strong>
            </span>
          )}
        </div>
      )}

      {/* État vide ou chargement de session */}
      {sessionOpening ? (
        <div className={rStyles.emptyHero} role="status">
          <Loader2 size={26} className={styles.spin} aria-hidden="true" />
          <strong>Ouverture de la séance de récitation…</strong>
        </div>
      ) : !activeSession ? (
        <div className={rStyles.emptyHero}>
          <Mic size={28} strokeWidth={1.65} aria-hidden="true" />
          <strong>Prêt à réciter ton cours à l&apos;oral ou à l&apos;écrit</strong>
          <p className={rStyles.emptyDesc}>
            Choisis ta portée ({selectedCourseId ? findCourseTitle(selectedCourseId) : "Thème entier"}),
            ajuste la <strong>Difficulté ({difficultyLevel}/10)</strong> et l&apos;
            <strong>Exigence du professeur ({strictnessLevel}/10)</strong>, puis lance une séance.
            Dicte ta restitution au micro ou écris-la : chaque lacune détectée peut devenir une
            flashcard FSRS en un clic.
          </p>
          <button
            type="button"
            className={styles.btnPrimary}
            disabled={turnBusy !== null}
            onClick={() => void executeTurn("start")}
          >
            {turnBusy === "start" ? (
              <Loader2 size={16} className={styles.spin} aria-hidden="true" />
            ) : (
              <Mic size={16} strokeWidth={1.85} aria-hidden="true" />
            )}
            {turnBusy === "start" ? "Préparation de la 1re question…" : "Démarrer une séance de récitation"}
          </button>
        </div>
      ) : (
        <>
          {/* Fil de dialogue Élève <-> Professeur */}
          <div
            ref={threadRef}
            className={rStyles.dialogueViewport}
            onScroll={(e) => {
              const el = e.currentTarget;
              pinnedToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
            }}
          >
            {messages.map((msg) => {
              if (msg.role === "user") {
                const actionLabel =
                  msg.action === "hint"
                    ? "Demande d'indice"
                    : msg.action === "skip"
                      ? "Notion passée"
                      : "Ta récitation";
                return (
                  <article key={msg.id} className={rStyles.msgUser}>
                    <div className={rStyles.msgMetaLabel}>
                      <span>{actionLabel}</span>
                      <span className="tabular-nums">
                        D{msg.difficulty_level} · S{msg.strictness_level}
                      </span>
                    </div>
                    <RichMarkdownMath markdown={msg.content} />
                  </article>
                );
              }

              const missingPts = msg.missing_points ?? [];
              const canCreateFlashcard =
                Boolean(msg.suggested_flashcard) || missingPts.length > 0;
              const isCardCreated = Boolean(createdCardMsgIds[msg.id]);
              const isCreatingThisCard = creatingCardMsgId === msg.id;
              const isSpeaking = speakingMsgId === msg.id;
              const isLoadingTts = ttsLoadingMsgId === msg.id;
              const showDistinctNextQuestion =
                Boolean(msg.next_question?.trim()) &&
                !msg.content.includes(msg.next_question!.trim());

              return (
                <article key={msg.id} className={rStyles.msgTeacher}>
                  <div className={rStyles.teacherHeader}>
                    <div className={rStyles.teacherHeaderLeft}>
                      <strong style={{ fontSize: "0.82rem" }}>Professeur</strong>
                      {renderVerdictBadge(msg.verdict)}
                      {typeof msg.score_0_100 === "number" && (
                        <span className={rStyles.scorePill}>{msg.score_0_100} / 100</span>
                      )}
                      {msg.current_topic && (
                        <span className={styles.modeChip} style={{ fontSize: "0.73rem" }}>
                          {msg.current_topic}
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      className={rStyles.listenBtn}
                      onClick={() => void speakMessage(msg)}
                      aria-label={isSpeaking ? "Arrêter la lecture vocale" : "Écouter l'intervention du professeur"}
                    >
                      {isLoadingTts ? (
                        <Loader2 size={13} className={styles.spin} aria-hidden="true" />
                      ) : isSpeaking ? (
                        <Square size={12} strokeWidth={2} aria-hidden="true" />
                      ) : (
                        <Volume2 size={13} strokeWidth={1.9} aria-hidden="true" />
                      )}
                      {isSpeaking ? "Arrêter" : "Écouter"}
                    </button>
                  </div>

                  <RichMarkdownMath markdown={msg.content} />

                  {missingPts.length > 0 && (
                    <div className={rStyles.missingBox}>
                      <span className={rStyles.missingTitle}>Points à préciser / oubliés :</span>
                      <ul className={rStyles.missingList}>
                        {missingPts.map((pt, idx) => (
                          <li key={`${msg.id}-mp-${idx}`}>
                            <MathText text={pt} />
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {showDistinctNextQuestion && msg.next_question && (
                    <div className={rStyles.nextQuestionBox}>
                      <span className={rStyles.nextQuestionLabel}>Question suivante</span>
                      <RichMarkdownMath markdown={msg.next_question} />
                    </div>
                  )}

                  {canCreateFlashcard && (
                    <div className={rStyles.fsrsBridgeRow}>
                      {isCardCreated ? (
                        <span className={rStyles.fsrsAddedPill}>
                          <CheckCircle2 size={14} strokeWidth={2} aria-hidden="true" />
                          Carte FSRS ajoutée au paquet !
                        </span>
                      ) : (
                        <button
                          type="button"
                          className={styles.btnSecondary}
                          style={{ padding: "0.3rem 0.68rem", fontSize: "0.79rem" }}
                          disabled={creatingCardMsgId !== null}
                          onClick={() => void handleCreateFsrsCard(msg)}
                        >
                          {isCreatingThisCard ? (
                            <Loader2 size={13} className={styles.spin} aria-hidden="true" />
                          ) : (
                            <Layers size={13} strokeWidth={1.9} aria-hidden="true" />
                          )}
                          Créer une Flashcard FSRS
                        </button>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>

          {/* Zone de réponse active : saisie libre + dictée vocale STT + indice / passer */}
          <div className={rStyles.composerCard}>
            <div className={rStyles.composerInputRow}>
              <textarea
                className={rStyles.answerTextarea}
                rows={3}
                placeholder={isOffline ? OFFLINE_DISABLED_REASON : "Récite avec tes propres mots ou dicte au micro (Ctrl+Entrée pour envoyer)…"}
                value={draft}
                disabled={turnBusy !== null || isOffline}
                onChange={(e) => updateDraft(e.target.value)}
                onKeyDown={(ev) => {
                  if ((ev.ctrlKey || ev.metaKey) && (ev.code === "Enter" || ev.code === "NumpadEnter") && !isOffline) {
                    ev.preventDefault();
                    void executeTurn("answer");
                  }
                }}
              />
              <VoiceRecorderButton
                disabled={turnBusy !== null || isOffline}
                sttEnabled={sttEnabled && !isOffline}
                language={sttLanguage}
                onTranscribed={(txt) =>
                  updateDraft(draft.trim() ? `${draft.trimEnd()} ${txt}` : txt)
                }
                onError={setError}
              />
            </div>

            <div className={rStyles.composerActionsRow}>
              <div className={rStyles.secondaryActions}>
                <button
                  type="button"
                  className={styles.btnSecondary}
                  disabled={turnBusy !== null || isOffline}
                  onClick={() => void executeTurn("hint")}
                  title={isOffline ? OFFLINE_DISABLED_REASON : "Obtenir un indice progressif sans révéler la réponse complète"}
                >
                  {turnBusy === "hint" ? (
                    <Loader2 size={14} className={styles.spin} aria-hidden="true" />
                  ) : (
                    <Lightbulb size={14} strokeWidth={1.85} aria-hidden="true" />
                  )}
                  Demander un indice
                </button>
                <button
                  type="button"
                  className={styles.btnSecondary}
                  disabled={turnBusy !== null || isOffline}
                  onClick={() => void executeTurn("skip")}
                  title={isOffline ? OFFLINE_DISABLED_REASON : "Passer à la notion suivante du cours"}
                >
                  {turnBusy === "skip" ? (
                    <Loader2 size={14} className={styles.spin} aria-hidden="true" />
                  ) : (
                    <FastForward size={14} strokeWidth={1.85} aria-hidden="true" />
                  )}
                  Passer la notion
                </button>
              </div>

              <div className={rStyles.primaryActions}>
                <span className={rStyles.shortcutHint}>Ctrl+Entrée pour envoyer</span>
                <button
                  type="button"
                  className={styles.btnPrimary}
                  disabled={!draft.trim() || turnBusy !== null || isOffline}
                  title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
                  onClick={() => void executeTurn("answer")}
                >
                  {turnBusy === "answer" ? (
                    <Loader2 size={14} className={styles.spin} aria-hidden="true" />
                  ) : (
                    <Send size={14} strokeWidth={1.85} aria-hidden="true" />
                  )}
                  {turnBusy === "answer" ? "Évaluation…" : "Envoyer ma récitation"}
                </button>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
