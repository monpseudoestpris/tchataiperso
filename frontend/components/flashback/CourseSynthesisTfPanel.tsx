"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  BookOpen,
  Check,
  CheckCircle2,
  Eye,
  Flame,
  HelpCircle,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  X,
  XCircle,
} from "lucide-react";
import { OFFLINE_DISABLED_REASON, useOfflineMode } from "@/lib/offline-mode";
import { safeGetStorageItem, safeRemoveStorageItem, safeSetStorageItem } from "@/lib/safe-storage";
import { SmartMathContent } from "./RichMarkdownMath";
import sStyles from "./CourseSynthesisTfPanel.module.css";

export type SynthesisDifficulty = "decouverte" | "approfondi" | "exigeant" | "boss";

export interface SynthesisTfQuestionDto {
  id: string;
  index: number;
  statement: string;
  is_true: boolean;
  angle: string;
  reread_cue: string;
  explanation: string;
  trap_or_nuance: string;
  course_reference: string;
  reflection_prompt: string;
}

export interface SynthesisTfDifficultySetDto {
  difficulty: SynthesisDifficulty;
  label: string;
  theme_title: string;
  model_id: string;
  reasoning_effort: string;
  target_count: number;
  questions: SynthesisTfQuestionDto[];
  updated_at: string;
}

export interface ThemeSynthesisTfResponseDto {
  theme_id: string;
  theme_title: string;
  by_difficulty: Partial<Record<SynthesisDifficulty, SynthesisTfDifficultySetDto>>;
}

interface PersistedAttemptState {
  answers: Record<string, boolean>;
  attempts: number;
  lastErrorCount: number | null;
  history: number[];
  highlightWrong: boolean;
  revealCorrections: boolean;
}

const EMPTY_ATTEMPT: PersistedAttemptState = {
  answers: {},
  attempts: 0,
  lastErrorCount: null,
  history: [],
  highlightWrong: false,
  revealCorrections: false,
};

const TOTAL_BATCHES = 4;
const TARGET_QUESTIONS = 20;

const DIFFICULTIES: readonly {
  id: SynthesisDifficulty;
  label: string;
  desc: string;
}[] = [
  {
    id: "decouverte",
    label: "Socle",
    desc: "Vérifie les définitions actives, causes/effets et confusions fréquentes.",
  },
  {
    id: "approfondi",
    label: "Pièges",
    desc: "Traque les fausses intuitions, généralisations abusives et conditions oubliées.",
  },
  {
    id: "exigeant",
    label: "Retranchements",
    desc: "Cas limites, contre-exemples, liens inter-notions et raisonnements en 2 temps.",
  },
  {
    id: "boss",
    label: "Épreuve critique",
    desc: "Niveau oral/concours : subtilités conceptuelles qui forcent à relire le cours mot pour mot.",
  },
];

function storageKey(themeId: string, diff: SynthesisDifficulty): string {
  return `clair:synthesis-tf:${themeId}:${diff}`;
}

function loadAttempt(themeId: string, diff: SynthesisDifficulty): PersistedAttemptState {
  const raw = safeGetStorageItem(storageKey(themeId, diff));
  if (!raw) return EMPTY_ATTEMPT;
  try {
    const parsed = JSON.parse(raw) as Partial<PersistedAttemptState>;
    return {
      answers: parsed.answers && typeof parsed.answers === "object" ? parsed.answers : {},
      attempts: typeof parsed.attempts === "number" ? parsed.attempts : 0,
      lastErrorCount: typeof parsed.lastErrorCount === "number" ? parsed.lastErrorCount : null,
      history: Array.isArray(parsed.history) ? parsed.history.filter((n) => typeof n === "number") : [],
      highlightWrong: Boolean(parsed.highlightWrong),
      revealCorrections: Boolean(parsed.revealCorrections),
    };
  } catch {
    return EMPTY_ATTEMPT;
  }
}

function saveAttempt(themeId: string, diff: SynthesisDifficulty, state: PersistedAttemptState): void {
  safeSetStorageItem(storageKey(themeId, diff), JSON.stringify(state));
}

export interface CourseSynthesisTfPanelProps {
  themeId: string;
  open: boolean;
  onClose: () => void;
  onError: (msg: string) => void;
}

export function CourseSynthesisTfPanel({
  themeId,
  open,
  onClose,
  onError,
}: CourseSynthesisTfPanelProps) {
  const { isOffline } = useOfflineMode();
  const [difficulty, setDifficulty] = useState<SynthesisDifficulty>("approfondi");
  const [store, setStore] = useState<ThemeSynthesisTfResponseDto | null>(null);
  const [loadedThemeId, setLoadedThemeId] = useState<string | null>(null);
  const [generatingBatch, setGeneratingBatch] = useState<number | null>(null);
  const [openCues, setOpenCues] = useState<Record<string, boolean>>({});
  const [attemptState, setAttemptState] = useState<PersistedAttemptState>(() =>
    loadAttempt(themeId, "approfondi"),
  );
  const abortRef = useRef<AbortController | null>(null);

  const activeSet = store?.by_difficulty?.[difficulty] ?? null;
  const questions = useMemo(() => activeSet?.questions ?? [], [activeSet]);
  const isInitialFetch = open && loadedThemeId !== themeId;
  const isGenerating = generatingBatch !== null;

  // Synchronise l'état sauvegardé lorsqu'on change de thème ou de difficulté
  const switchDifficulty = useCallback(
    (nextDiff: SynthesisDifficulty) => {
      setDifficulty(nextDiff);
      setOpenCues({});
      setAttemptState(loadAttempt(themeId, nextDiff));
    },
    [themeId],
  );

  // Charge le cache serveur à l'ouverture
  useEffect(() => {
    if (!open || loadedThemeId === themeId) return;
    let cancelled = false;
    fetch(`/api/flashback/themes/${encodeURIComponent(themeId)}/synthesis-tf`, {
      credentials: "same-origin",
    })
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(`Impossible de charger la synthèse Vrai/Faux (${res.status}).`);
        }
        return (await res.json()) as ThemeSynthesisTfResponseDto;
      })
      .then((dto) => {
        if (cancelled) return;
        setStore(dto);
        setLoadedThemeId(themeId);
        setAttemptState(loadAttempt(themeId, difficulty));
      })
      .catch((err) => {
        if (!cancelled) {
          setLoadedThemeId(themeId);
          onError(err instanceof Error ? err.message : "Erreur de chargement.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [open, themeId, loadedThemeId, difficulty, onError]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const runGenerate20 = useCallback(
    async (targetDiff: SynthesisDifficulty, force: boolean) => {
      if (isOffline) {
        onError(OFFLINE_DISABLED_REASON);
        return;
      }
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      if (force) {
        safeRemoveStorageItem(storageKey(themeId, targetDiff));
        setAttemptState(EMPTY_ATTEMPT);
        setOpenCues({});
      }

      try {
        for (let batch = 1; batch <= TOTAL_BATCHES; batch += 1) {
          if (controller.signal.aborted) return;
          setGeneratingBatch(batch);
          const res = await fetch(
            `/api/flashback/themes/${encodeURIComponent(themeId)}/synthesis-tf`,
            {
              method: "POST",
              credentials: "same-origin",
              headers: { "Content-Type": "application/json" },
              signal: controller.signal,
              body: JSON.stringify({
                difficulty: targetDiff,
                batch_index: batch,
                force: force && batch === 1,
              }),
            },
          );
          if (!res.ok) {
            const errData = await res.json().catch(() => null);
            const detail =
              typeof errData?.detail === "string"
                ? errData.detail
                : errData?.detail?.message || `Erreur génération lot ${batch}/4 (${res.status}).`;
            throw new Error(detail);
          }
          const dto = (await res.json()) as ThemeSynthesisTfResponseDto;
          if (controller.signal.aborted) return;
          setStore(dto);
          setLoadedThemeId(themeId);
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          onError(err instanceof Error ? err.message : "Erreur lors de la génération.");
        }
      } finally {
        if (!controller.signal.aborted) {
          setGeneratingBatch(null);
        }
      }
    },
    [isOffline, onError, themeId],
  );

  const updateAttempt = useCallback(
    (updater: (prev: PersistedAttemptState) => PersistedAttemptState) => {
      setAttemptState((prev) => {
        const next = updater(prev);
        saveAttempt(themeId, difficulty, next);
        return next;
      });
    },
    [themeId, difficulty],
  );

  const handleSelectAnswer = useCallback(
    (qId: string, val: boolean) => {
      updateAttempt((prev) => ({
        ...prev,
        answers: { ...prev.answers, [qId]: val },
      }));
    },
    [updateAttempt],
  );

  const answeredCount = useMemo(
    () => questions.reduce((acc, q) => (attemptState.answers[q.id] !== undefined ? acc + 1 : acc), 0),
    [questions, attemptState.answers],
  );

  const allAnswered = questions.length > 0 && answeredCount === questions.length && !isGenerating;

  const handleValidate = useCallback(() => {
    if (questions.length === 0) return;
    let errors = 0;
    for (const q of questions) {
      if (attemptState.answers[q.id] !== q.is_true) {
        errors += 1;
      }
    }
    updateAttempt((prev) => ({
      ...prev,
      attempts: prev.attempts + 1,
      lastErrorCount: errors,
      history: [...prev.history, errors],
      revealCorrections: errors === 0 ? true : prev.revealCorrections,
    }));
  }, [questions, attemptState.answers, updateAttempt]);

  const handleResetAttempt = useCallback(() => {
    safeRemoveStorageItem(storageKey(themeId, difficulty));
    setAttemptState(EMPTY_ATTEMPT);
    setOpenCues({});
  }, [themeId, difficulty]);

  const nextDifficulty = useMemo(() => {
    const idx = DIFFICULTIES.findIndex((d) => d.id === difficulty);
    return idx >= 0 && idx < DIFFICULTIES.length - 1 ? DIFFICULTIES[idx + 1] : null;
  }, [difficulty]);

  if (!open) return null;

  const currentRubric = DIFFICULTIES.find((d) => d.id === difficulty) ?? DIFFICULTIES[1];
  const isPerfect = attemptState.attempts > 0 && attemptState.lastErrorCount === 0;

  return (
    <section
      className={sStyles.panel}
      aria-label="Synthèse Vrai ou Faux — 20 questions de réflexion"
    >
      <div className={sStyles.header}>
        <div className={sStyles.titleGroup}>
          <span className={sStyles.titleText}>
            <ShieldCheck size={16} strokeWidth={2} aria-hidden="true" />
            <span>Synthèse Vrai / Faux ({questions.length}/{TARGET_QUESTIONS})</span>
          </span>
          <span className={sStyles.modelBadge} title="Généré par Gemini 4 Neon en réflexion élevée">
            <Sparkles size={11} aria-hidden="true" />
            Neon High
          </span>
        </div>

        <div className={sStyles.headerActions}>
          {questions.length > 0 && (
            <button
              type="button"
              className={sStyles.iconBtn}
              onClick={handleResetAttempt}
              disabled={isGenerating}
              title="Effacer mes réponses pour recommencer"
            >
              <RotateCcw size={12} aria-hidden="true" />
              Recommencer
            </button>
          )}
          <button
            type="button"
            className={sStyles.iconBtn}
            onClick={() => void runGenerate20(difficulty, true)}
            disabled={isGenerating || isOffline}
            title={
              isOffline
                ? OFFLINE_DISABLED_REASON
                : "Régénérer 20 nouvelles questions pour ce niveau avec Neon High"
            }
          >
            <RefreshCw
              size={12}
              className={isGenerating ? sStyles.spinIcon : undefined}
              aria-hidden="true"
            />
            {isGenerating ? `Lot ${generatingBatch}/4…` : questions.length > 0 ? "Régénérer" : "Générer 20 Q"}
          </button>
          <button
            type="button"
            className={sStyles.iconBtn}
            onClick={onClose}
            aria-label="Fermer la synthèse Vrai/Faux"
          >
            <X size={13} aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className={sStyles.diffRow} role="tablist" aria-label="Niveau de difficulté">
        {DIFFICULTIES.map((d) => {
          const count = store?.by_difficulty?.[d.id]?.questions?.length ?? 0;
          const active = difficulty === d.id;
          return (
            <button
              key={d.id}
              type="button"
              role="tab"
              aria-selected={active}
              className={`${sStyles.diffPill} ${active ? sStyles.diffPillActive : ""}`}
              onClick={() => switchDifficulty(d.id)}
              disabled={isGenerating && !active}
            >
              {d.id === "boss" && <Flame size={12} aria-hidden="true" />}
              <span>{d.label}</span>
              {count > 0 && <span className={sStyles.countChip}>({count})</span>}
            </button>
          );
        })}
      </div>

      <p className={sStyles.rubricHint}>
        <strong>{currentRubric.label} :</strong> {currentRubric.desc} — Remplis les 20 réponses puis valide :
        je te dirai <strong>combien d&apos;erreurs</strong> tu as faites <strong>sans te dire où</strong>, pour te forcer à relire et douter.
      </p>

      {isInitialFetch && (
        <div className={sStyles.statusBar} role="status">
          <span className={sStyles.progressText}>
            <Loader2 size={14} className={sStyles.spinIcon} aria-hidden="true" />
            Chargement des séries enregistrées…
          </span>
        </div>
      )}

      {!isInitialFetch && questions.length === 0 && !isGenerating && (
        <div className={sStyles.emptyState}>
          <span>
            Aucune série <strong>{currentRubric.label}</strong> n&apos;est encore générée pour ce cours.
          </span>
          <button
            type="button"
            className={sStyles.primaryBtn}
            onClick={() => void runGenerate20(difficulty, false)}
            disabled={isOffline}
            title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
          >
            <Sparkles size={14} aria-hidden="true" />
            Générer 20 questions ({currentRubric.label} · Neon High)
          </button>
        </div>
      )}

      {isGenerating && (
        <div className={sStyles.statusBar} role="status">
          <span className={sStyles.progressText}>
            <Loader2 size={14} className={sStyles.spinIcon} aria-hidden="true" />
            Gemini 4 Neon High prépare tes 20 affirmations… (lot {generatingBatch}/{TOTAL_BATCHES} ·{" "}
            {questions.length}/{TARGET_QUESTIONS} prêtes)
          </span>
        </div>
      )}

      {attemptState.attempts > 0 && attemptState.lastErrorCount !== null && (
        <div
          className={`${sStyles.resultBanner} ${
            isPerfect ? sStyles.resultBannerPerfect : sStyles.resultBannerErrors
          }`}
          role="status"
        >
          <div className={sStyles.resultHeadline}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: "0.4rem" }}>
              {isPerfect ? (
                <>
                  <CheckCircle2 size={16} color="#16a34a" aria-hidden="true" />
                  <span>
                    Sans-faute : {questions.length}/{questions.length} en {attemptState.attempts} essai
                    {attemptState.attempts > 1 ? "s" : ""} !
                  </span>
                </>
              ) : (
                <>
                  <AlertTriangle size={16} color="#d97706" aria-hidden="true" />
                  <span>
                    Essai #{attemptState.attempts} : {attemptState.lastErrorCount} erreur
                    {attemptState.lastErrorCount > 1 ? "s" : ""} sur {questions.length} — sans te dire lesquelles !
                  </span>
                </>
              )}
            </span>
            {attemptState.history.length > 1 && (
              <span style={{ fontSize: "0.74rem", fontWeight: 600, color: "var(--ink-secondary)" }}>
                Évolution : {attemptState.history.map((e) => `${e} err.`).join(" → ")}
              </span>
            )}
          </div>

          {!isPerfect ? (
            <>
              <p className={sStyles.resultSub}>
                Relis ton cours juste en dessous, traque les nuances ou les mots piégeux (« toujours »,
                « uniquement », conditions oubliées), modifie tes réponses et revalide.
              </p>
              <div className={sStyles.escapeActions}>
                {!attemptState.highlightWrong && !attemptState.revealCorrections && (
                  <button
                    type="button"
                    className={sStyles.iconBtn}
                    onClick={() =>
                      updateAttempt((prev) => ({ ...prev, highlightWrong: true }))
                    }
                  >
                    <Eye size={12} aria-hidden="true" />
                    Repérer les questions fausses (sans le corrigé)
                  </button>
                )}
                {!attemptState.revealCorrections && (
                  <button
                    type="button"
                    className={sStyles.iconBtn}
                    onClick={() =>
                      updateAttempt((prev) => ({
                        ...prev,
                        highlightWrong: true,
                        revealCorrections: true,
                      }))
                    }
                  >
                    <BookOpen size={12} aria-hidden="true" />
                    Révéler le corrigé complet
                  </button>
                )}
              </div>
            </>
          ) : (
            <div className={sStyles.escapeActions}>
              <span className={sStyles.resultSub}>
                Toutes les explications, pièges déjoués et questions de prolongement sont débloqués ci-dessous.
              </span>
              {nextDifficulty && (
                <button
                  type="button"
                  className={sStyles.primaryBtn}
                  onClick={() => switchDifficulty(nextDifficulty.id)}
                >
                  Passer au niveau {nextDifficulty.label}
                  <ArrowUpRight size={13} aria-hidden="true" />
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {questions.length > 0 && (
        <div className={sStyles.list}>
          {questions.map((q) => {
            const chosen = attemptState.answers[q.id];
            const isCorrectChoice = chosen !== undefined && chosen === q.is_true;
            const showWrongHighlight =
              attemptState.attempts > 0 &&
              (attemptState.highlightWrong || attemptState.revealCorrections) &&
              chosen !== undefined &&
              !isCorrectChoice;
            const showCorrectHighlight =
              attemptState.attempts > 0 &&
              attemptState.revealCorrections &&
              isCorrectChoice;
            const cueOpen = Boolean(openCues[q.id]);

            return (
              <article
                key={q.id}
                className={`${sStyles.qCard} ${
                  showWrongHighlight
                    ? sStyles.qCardWrongFlag
                    : showCorrectHighlight
                      ? sStyles.qCardCorrect
                      : ""
                }`}
              >
                <div className={sStyles.qTopRow}>
                  <div className={sStyles.qMeta}>
                    <span className={sStyles.qNumber}>#{q.index}</span>
                    <span className={sStyles.angleTag}>{q.angle}</span>
                    {showWrongHighlight && !attemptState.revealCorrections && (
                      <span
                        style={{
                          fontSize: "0.72rem",
                          fontWeight: 700,
                          color: "#dc2626",
                        }}
                      >
                        À revoir dans le cours
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    className={sStyles.cueToggle}
                    aria-expanded={cueOpen}
                    onClick={() =>
                      setOpenCues((prev) => ({ ...prev, [q.id]: !prev[q.id] }))
                    }
                  >
                    <HelpCircle size={12} aria-hidden="true" />
                    <span>{cueOpen ? "Masquer le repère" : "Où relire ?"}</span>
                  </button>
                </div>

                <div className={sStyles.statement}>
                  <SmartMathContent text={q.statement} />
                </div>

                {cueOpen && (
                  <div className={sStyles.cueBox}>
                    <strong>Repère de relecture :</strong>{" "}
                    <SmartMathContent text={q.reread_cue} />
                  </div>
                )}

                <div className={sStyles.qControls}>
                  <div className={sStyles.tfGroup} role="radiogroup" aria-label={`Réponse question ${q.index}`}>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={chosen === true}
                      className={`${sStyles.tfBtn} ${chosen === true ? sStyles.tfBtnSelected : ""}`}
                      onClick={() => handleSelectAnswer(q.id, true)}
                    >
                      <Check size={13} aria-hidden="true" />
                      Vrai
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={chosen === false}
                      className={`${sStyles.tfBtn} ${chosen === false ? sStyles.tfBtnSelected : ""}`}
                      onClick={() => handleSelectAnswer(q.id, false)}
                    >
                      <XCircle size={13} aria-hidden="true" />
                      Faux
                    </button>
                  </div>
                </div>

                {attemptState.revealCorrections && (
                  <div className={sStyles.correctionBox}>
                    <div
                      className={`${sStyles.verdictLine} ${
                        q.is_true ? sStyles.verdictTrue : sStyles.verdictFalse
                      }`}
                    >
                      <span>Verdict : {q.is_true ? "VRAI" : "FAUX"}</span>
                      {chosen !== undefined && (
                        <span style={{ fontSize: "0.75rem", color: "var(--ink-secondary)" }}>
                          (ta réponse : {chosen ? "Vrai" : "Faux"}{" "}
                          {isCorrectChoice ? "✓" : "✗"})
                        </span>
                      )}
                    </div>
                    <div>
                      <SmartMathContent text={q.explanation} />
                    </div>
                    {q.trap_or_nuance && (
                      <div className={sStyles.correctionMeta}>
                        <strong>Piège / Nuance :</strong>{" "}
                        <SmartMathContent text={q.trap_or_nuance} />
                      </div>
                    )}
                    {q.course_reference && (
                      <div className={sStyles.correctionMeta}>
                        <strong>À relire :</strong> {q.course_reference}
                      </div>
                    )}
                    {q.reflection_prompt && (
                      <div className={sStyles.correctionMeta}>
                        <strong>Pour aller plus loin :</strong>{" "}
                        <SmartMathContent text={q.reflection_prompt} />
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {questions.length > 0 && (
        <div className={sStyles.footerBar}>
          <span className={sStyles.progressText}>
            {answeredCount}/{questions.length} réponses remplies
            {questions.length < TARGET_QUESTIONS && !isGenerating ? (
              <button
                type="button"
                className={sStyles.iconBtn}
                onClick={() => void runGenerate20(difficulty, false)}
                disabled={isOffline}
              >
                Compléter jusqu&apos;à {TARGET_QUESTIONS}
              </button>
            ) : null}
          </span>
          <button
            type="button"
            className={sStyles.primaryBtn}
            onClick={handleValidate}
            disabled={!allAnswered}
            title={
              !allAnswered
                ? "Remplis toutes les affirmations avant de valider"
                : "Vérifier le nombre d'erreurs sans révéler lesquelles"
            }
          >
            <ShieldCheck size={14} aria-hidden="true" />
            {attemptState.attempts === 0
              ? `Valider mes ${questions.length} réponses`
              : `Revalider (essai #${attemptState.attempts + 1})`}
          </button>
        </div>
      )}
    </section>
  );
}
