"use client";

import React from "react";
import { Clock, Plus, RotateCcw, Shuffle, Target, Trash2, X } from "lucide-react";
import { OFFLINE_DISABLED_REASON } from "@/lib/offline-mode";
import { DifficultySlider10 } from "./DifficultySlider10";
import styles from "./StudioShell.module.css";

export interface QuizSetSummary {
  id: string;
  difficulty_tier: string;
  score_pct: number | null;
  created_at?: string | null;
  question_count: number;
}

export interface QuizManageDrawerProps {
  themeId: string;
  targetCount: number;
  countOptions: readonly number[];
  difficultyLevel: number;
  focusPrompt: string;
  quizLoading: boolean;
  quizProgressLabel: string;
  isOffline: boolean;
  canAppendToActive: boolean;
  hasQuestions: boolean;
  quizReplayShuffle: boolean;
  quizSessions: QuizSetSummary[];
  activeSessionId: string | null;
  formatHistoryDate: (iso: string | null | undefined) => string;
  onChangeTargetCount: (n: number) => void;
  onChangeDifficulty: (n: number) => void;
  onClearFocusPrompt: () => void;
  onOpenFocusModal: () => void;
  onStartNewQuiz: (examMode: boolean) => void;
  onAppendQuestions: () => void;
  onReplayQuiz: (examMode: boolean) => void;
  onToggleReplayShuffle: (checked: boolean) => void;
  onSelectSession: (sessionId: string) => void;
  onRequestDeleteSession: (session: QuizSetSummary, displayIndex: number) => void;
  onClose: () => void;
}

export function QuizManageDrawer({
  themeId,
  targetCount,
  countOptions,
  difficultyLevel,
  focusPrompt,
  quizLoading,
  quizProgressLabel,
  isOffline,
  canAppendToActive,
  hasQuestions,
  quizReplayShuffle,
  quizSessions,
  activeSessionId,
  formatHistoryDate,
  onChangeTargetCount,
  onChangeDifficulty,
  onClearFocusPrompt,
  onOpenFocusModal,
  onStartNewQuiz,
  onAppendQuestions,
  onReplayQuiz,
  onToggleReplayShuffle,
  onSelectSession,
  onRequestDeleteSession,
  onClose,
}: QuizManageDrawerProps) {
  return (
    <div
      role="region"
      aria-label="Créer ou gérer mes quiz"
      style={{
        padding: "0.85rem 1rem",
        borderRadius: "var(--radius-md)",
        border: "1px solid var(--border-subtle)",
        background: "var(--bg-panel)",
        display: "flex",
        flexDirection: "column",
        gap: "0.75rem",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem" }}>
        <strong style={{ fontSize: "0.88rem", color: "var(--ink-primary)" }}>
          Créer ou gérer mes quiz
        </strong>
        <button
          type="button"
          className={styles.btnGhost}
          style={{ padding: "0.24rem 0.45rem" }}
          onClick={onClose}
          aria-label="Fermer le panneau de gestion des quiz"
        >
          <X size={14} aria-hidden="true" />
        </button>
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.5rem" }}>
        <button
          type="button"
          className={`${styles.btnPrimary} tabular-nums`}
          onClick={() => onStartNewQuiz(false)}
          disabled={quizLoading || isOffline}
          title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
        >
          <Plus size={15} strokeWidth={1.85} aria-hidden="true" />
          {quizLoading ? quizProgressLabel : `Générer +${targetCount} questions`}
        </button>

        {canAppendToActive && (
          <button
            type="button"
            className={`${styles.btnSecondary} tabular-nums`}
            onClick={onAppendQuestions}
            disabled={quizLoading || isOffline}
            title={
              isOffline
                ? OFFLINE_DISABLED_REASON
                : `Ajouter ${targetCount} questions supplémentaires au quiz en cours`
            }
          >
            <Plus size={14} strokeWidth={1.9} aria-hidden="true" />
            Ajouter +{targetCount} au quiz actuel
          </button>
        )}

        <button
          type="button"
          className={styles.btnSecondary}
          onClick={() => onStartNewQuiz(true)}
          disabled={quizLoading || isOffline}
          title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
        >
          <Clock size={14} strokeWidth={1.75} aria-hidden="true" />
          Mode Examen ({Math.max(10, targetCount)} min)
        </button>

        <button
          type="button"
          className={styles.btnSecondary}
          onClick={onOpenFocusModal}
          disabled={quizLoading || isOffline}
          title={
            isOffline
              ? OFFLINE_DISABLED_REASON
              : "Cibler une partie précise du cours"
          }
        >
          <Target size={14} strokeWidth={1.9} aria-hidden="true" />
          Cibler une partie…
        </button>

        <select
          className={styles.selectInput}
          style={{ width: "auto", padding: "0.38rem 0.65rem", fontSize: "0.82rem" }}
          value={targetCount}
          onChange={(e) => onChangeTargetCount(Number(e.target.value))}
          aria-label="Nombre de questions à générer"
        >
          {countOptions.map((n) => (
            <option key={n} value={n}>
              {n} questions
            </option>
          ))}
        </select>

        <DifficultySlider10
          id={`workshop-difficulty-quiz-${themeId}`}
          value={difficultyLevel}
          onChange={onChangeDifficulty}
          compact
        />
      </div>

      {hasQuestions && (
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            gap: "0.5rem",
            paddingTop: "0.4rem",
            borderTop: "1px solid var(--border-subtle)",
          }}
        >
          <button
            type="button"
            className={styles.btnSecondary}
            onClick={() => onReplayQuiz(false)}
            title="Réinitialiser les réponses et rejouer ce set de quiz (fonctionne 100 % hors-ligne)"
          >
            <RotateCcw size={14} strokeWidth={1.85} aria-hidden="true" />
            Rejouer ce quiz
          </button>
          <button
            type="button"
            className={styles.btnGhost}
            onClick={() => onReplayQuiz(true)}
            title="Rejouer ce set existant en mode Examen chronométré (100 % hors-ligne)"
          >
            <Clock size={13} strokeWidth={1.8} aria-hidden="true" />
            Rejouer Examen
          </button>
          <label
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "0.3rem",
              fontSize: "0.78rem",
              cursor: "pointer",
              color: "var(--ink-secondary)",
            }}
            title="Mélanger l'ordre des questions et des choix QCM lors du rejeu"
          >
            <input
              type="checkbox"
              checked={quizReplayShuffle}
              onChange={(e) => onToggleReplayShuffle(e.target.checked)}
            />
            <Shuffle size={12} aria-hidden="true" />
            <span>Mélanger au rejeu</span>
          </label>
        </div>
      )}

      {focusPrompt.trim() && (
        <div style={{ display: "flex", alignItems: "center", gap: "0.4rem", flexWrap: "wrap" }}>
          <span className={styles.modeChip} title={focusPrompt}>
            Cible : {focusPrompt.trim().slice(0, 48)}
            {focusPrompt.trim().length > 48 ? "…" : ""}
            <button
              type="button"
              onClick={onClearFocusPrompt}
              aria-label="Retirer le ciblage"
              style={{
                background: "transparent",
                border: "none",
                color: "inherit",
                cursor: "pointer",
                padding: 0,
                display: "inline-flex",
              }}
            >
              <X size={12} />
            </button>
          </span>
        </div>
      )}

      {quizSessions.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: "0.4rem" }}>
          <span style={{ fontSize: "0.75rem", fontWeight: 700, color: "var(--ink-secondary)" }}>
            Mes sets de quiz ({quizSessions.length})
          </span>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
            {quizSessions.map((sess, sIdx) => {
              const displayIdx = quizSessions.length - sIdx;
              const isSelected = activeSessionId === sess.id;
              return (
                <div
                  key={sess.id}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "0.35rem",
                    padding: "0.3rem 0.55rem",
                    borderRadius: "var(--radius-sm)",
                    border: isSelected
                      ? "1px solid var(--accent-primary)"
                      : "1px solid var(--border-subtle)",
                    background: isSelected ? "var(--accent-soft-bg)" : "var(--bg-canvas)",
                    fontSize: "0.78rem",
                  }}
                >
                  <button
                    type="button"
                    onClick={() => onSelectSession(sess.id)}
                    style={{
                      border: "none",
                      background: "transparent",
                      color: "var(--ink-primary)",
                      fontWeight: isSelected ? 700 : 500,
                      cursor: "pointer",
                      padding: 0,
                      textAlign: "left",
                    }}
                  >
                    Set #{displayIdx} · {sess.difficulty_tier.toUpperCase()} · {sess.question_count} q.
                    {sess.score_pct !== null ? ` · ${sess.score_pct}%` : ""}
                    {sess.created_at ? ` · ${formatHistoryDate(sess.created_at)}` : ""}
                  </button>
                  <button
                    type="button"
                    onClick={() => onRequestDeleteSession(sess, displayIdx)}
                    aria-label={`Supprimer le set de quiz ${displayIdx}`}
                    title={`Supprimer le set de quiz #${displayIdx}`}
                    style={{
                      border: "none",
                      background: "transparent",
                      color: "var(--ink-muted)",
                      cursor: "pointer",
                      padding: "0.1rem",
                      display: "inline-flex",
                    }}
                  >
                    <Trash2 size={13} aria-hidden="true" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
