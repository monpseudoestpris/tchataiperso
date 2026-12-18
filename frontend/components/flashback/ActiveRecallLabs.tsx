"use client";

import React, { useState } from "react";
import {
  backgroundJobsStore,
  taskKeys,
  useBackgroundTask,
} from "@/lib/flashback/backgroundJobsStore";
import { formatAnchorShortLabel } from "@/lib/flashback/citationFormat";
import { OFFLINE_DISABLED_REASON, useOfflineMode } from "@/lib/offline-mode";
import { MathText, RichMarkdownMath, SmartMathContent } from "./RichMarkdownMath";
import styles from "./StudioShell.module.css";

interface HeatmapZone {
  anchor_code: string;
  status: "green" | "orange" | "red";
  concept_excerpt: string;
  feedback?: string;
  coverage_pct: number;
}

interface SaboteurTaskData {
  session_id: string;
  sabotaged_markdown: string;
  result: string | null;
}

interface DrillItem {
  id: string;
  prompt: string;
  expected_summary: string;
}

function readSessionDraft(storageKey: string): string {
  if (typeof window === "undefined") {
    return "";
  }
  try {
    return window.sessionStorage.getItem(storageKey) ?? "";
  } catch {
    return "";
  }
}

function persistSessionDraft(storageKey: string, nextValue: string): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    if (nextValue) {
      window.sessionStorage.setItem(storageKey, nextValue);
    } else {
      window.sessionStorage.removeItem(storageKey);
    }
  } catch {
    // Ignorer quota storage
  }
}

export function BlankPageLab({
  themeId,
  onError,
}: {
  themeId: string;
  onError: (msg: string) => void;
}) {
  const draftKey = `flash2:draft:blank:${themeId}`;
  const [draftState, setDraftState] = useState<{ scope: string; value: string }>(() => ({
    scope: draftKey,
    value: readSessionDraft(draftKey),
  }));
  const blankText = draftState.scope === draftKey ? draftState.value : readSessionDraft(draftKey);

  function updateBlankText(nextValue: string) {
    setDraftState({ scope: draftKey, value: nextValue });
    persistSessionDraft(draftKey, nextValue);
  }

  const taskKey = taskKeys.blankPage(themeId);
  const task = useBackgroundTask<HeatmapZone[]>(taskKey);
  const submitting = task.status === "running";
  const heatmap = task.data;
  const { isOffline } = useOfflineMode();

  function runHeatmapEvaluation() {
    const trimmed = blankText.trim();
    if (!trimmed || submitting) {
      return;
    }
    void backgroundJobsStore.runTask<HeatmapZone[]>(
      taskKey,
      async () => {
        const r = await fetch(`/api/flashback/workshops/themes/${themeId}/blank-page`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: trimmed }),
        });
        if (!r.ok) {
          throw new Error("Impossible d'analyser la page blanche.");
        }
        const d = (await r.json()) as { heatmap: HeatmapZone[] };
        return d.heatmap;
      },
      { onError },
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.85rem" }}>
      <p style={{ margin: 0 }}>
        Écris tout ce dont tu te souviens de ce thème sans regarder le cours ; l&apos;IA compare ton
        rappel à 100 % du dossier pour dresser ta carte thermique.
      </p>
      <textarea
        className={styles.markdownEditor}
        value={blankText}
        onChange={(e) => updateBlankText(e.target.value)}
        placeholder="Restitue librement définitions, formules, démonstrations..."
      />
      <button
        type="button"
        className={styles.btnPrimary}
        disabled={!blankText.trim() || submitting || isOffline}
        title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
        onClick={runHeatmapEvaluation}
      >
        {submitting ? "Comparaison intégrale en cours..." : "Générer ma carte thermique de maîtrise"}
      </button>
      {heatmap && (
        <div style={{ display: "flex", flexDirection: "column", gap: "0.45rem" }}>
          {heatmap.map((z, idx) => {
            const readableRef = /^[A-Z0-9]{2,14}-[A-Z0-9_]{2,14}$/.test(z.anchor_code)
              ? formatAnchorShortLabel(z.anchor_code)
              : z.anchor_code || `Notion ${idx + 1}`;
            return (
              <div
                key={`${z.anchor_code}-${idx}`}
                style={{
                  padding: "0.65rem 0.9rem",
                  borderRadius: "var(--radius-sm)",
                  backgroundColor:
                    z.status === "green"
                      ? "var(--status-ok-bg)"
                      : z.status === "orange"
                        ? "var(--status-warn-bg)"
                        : "var(--status-err-bg)",
                  color:
                    z.status === "green"
                      ? "var(--status-ok-ink)"
                      : z.status === "orange"
                        ? "var(--status-warn-ink)"
                        : "var(--status-err-ink)",
                }}
              >
                <div>
                  <strong className="tabular-nums">
                    {readableRef} ({z.coverage_pct} %) :
                  </strong>{" "}
                  <MathText text={z.concept_excerpt} />
                </div>
                {z.feedback && (
                  <p style={{ margin: "0.3rem 0 0", fontSize: "0.84rem", opacity: 0.92 }}>
                    <MathText text={z.feedback} />
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function SaboteurLab({
  themeId,
  onError,
}: {
  themeId: string;
  onError: (msg: string) => void;
}) {
  const draftKey = `flash2:draft:saboteur:${themeId}`;
  const [draftState, setDraftState] = useState<{ scope: string; value: string }>(() => ({
    scope: draftKey,
    value: readSessionDraft(draftKey),
  }));
  const saboteurAnswer = draftState.scope === draftKey ? draftState.value : readSessionDraft(draftKey);

  function updateSaboteurAnswer(nextValue: string) {
    setDraftState({ scope: draftKey, value: nextValue });
    persistSessionDraft(draftKey, nextValue);
  }

  const taskKey = taskKeys.saboteur(themeId);
  const task = useBackgroundTask<SaboteurTaskData>(taskKey);
  const busy = task.status === "running";
  const saboteurSession = task.data;
  const { isOffline } = useOfflineMode();

  function startChallenge() {
    if (busy) {
      return;
    }
    updateSaboteurAnswer("");
    void backgroundJobsStore.runTask<SaboteurTaskData>(
      taskKey,
      async () => {
        const r = await fetch(`/api/flashback/workshops/themes/${themeId}/saboteur`, { method: "POST" });
        if (!r.ok) {
          const errBody = (await r.json().catch(() => ({}))) as { detail?: string };
          throw new Error(errBody.detail || "Impossible de générer le défi Saboteur.");
        }
        const d = (await r.json()) as { session_id: string; sabotaged_markdown: string };
        return {
          session_id: d.session_id,
          sabotaged_markdown: d.sabotaged_markdown,
          result: null,
        };
      },
      { onError },
    );
  }

  function verifyDiagnosis() {
    if (!saboteurSession || !saboteurAnswer.trim() || busy) {
      return;
    }
    const answerText = saboteurAnswer.trim();
    const currentSession = saboteurSession;
    void backgroundJobsStore.runTask<SaboteurTaskData>(
      taskKey,
      async () => {
        const r = await fetch(`/api/flashback/workshops/saboteur/${currentSession.session_id}/verify`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: answerText }),
        });
        if (!r.ok) {
          const errBody = (await r.json().catch(() => ({}))) as { detail?: string };
          throw new Error(errBody.detail || "Vérification du diagnostic indisponible.");
        }
        const d = (await r.json()) as {
          hidden_flaw: string;
          reference_truth: string;
          feedback?: string;
        };
        const fbPrefix = d.feedback ? `${d.feedback}\n\n` : "";
        return {
          ...currentSession,
          result: `${fbPrefix}Piège : ${d.hidden_flaw} — Vérité : ${d.reference_truth}`,
        };
      },
      { onError },
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.85rem" }}>
      <button
        type="button"
        className={styles.btnPrimary}
        disabled={busy || isOffline}
        title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
        onClick={startChallenge}
      >
        {busy ? "Préparation du défi..." : "Lancer un défi Saboteur Pédagogique"}
      </button>
      {saboteurSession && (
        <>
          <blockquote
            style={{
              margin: 0,
              padding: "1rem",
              borderRadius: "var(--radius-md)",
              backgroundColor: "var(--subj-amber-bg)",
              color: "var(--subj-amber-ink)",
            }}
          >
            <RichMarkdownMath markdown={saboteurSession.sabotaged_markdown} compact />
          </blockquote>
          <textarea
            className={styles.textInput}
            rows={3}
            value={saboteurAnswer}
            onChange={(e) => updateSaboteurAnswer(e.target.value)}
            placeholder="Débusque l'erreur cachée et explique la correction..."
          />
          <button
            type="button"
            className={styles.btnPrimary}
            disabled={!saboteurAnswer.trim() || busy || isOffline}
            title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
            onClick={verifyDiagnosis}
          >
            {busy ? "Vérification en cours..." : "Vérifier mon diagnostic"}
          </button>
          {saboteurSession.result && (
            <p>
              <strong>
                <MathText text={saboteurSession.result} />
              </strong>
            </p>
          )}
        </>
      )}
    </div>
  );
}

export function QuickDrillLab({
  themeId,
  onError,
}: {
  themeId: string;
  onError: (msg: string) => void;
}) {
  const [revealedDrills, setRevealedDrills] = useState<Record<string, boolean>>({});
  const [selfScores, setSelfScores] = useState<Record<string, "ok" | "review">>({});
  const taskKey = taskKeys.drill(themeId);
  const task = useBackgroundTask<DrillItem[]>(taskKey);
  const busy = task.status === "running";
  const drills = task.data ?? [];
  const { isOffline } = useOfflineMode();
  const scoreValues = Object.values(selfScores);
  const scoredCount = scoreValues.length;
  const okCount = scoreValues.filter((v) => v === "ok").length;

  function launchBurst() {
    if (busy) {
      return;
    }
    setRevealedDrills({});
    setSelfScores({});
    void backgroundJobsStore.runTask<DrillItem[]>(
      taskKey,
      async () => {
        const r = await fetch(`/api/flashback/workshops/themes/${themeId}/drill`, { method: "POST" });
        if (!r.ok) {
          const errBody = (await r.json().catch(() => ({}))) as { detail?: string };
          throw new Error(errBody.detail || "Impossible de lancer la rafale Drill.");
        }
        const d = (await r.json()) as { drills: DrillItem[] };
        return d.drills;
      },
      { onError },
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.6rem", flexWrap: "wrap" }}>
        <button
          type="button"
          className={styles.btnPrimary}
          disabled={busy || isOffline}
          title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
          onClick={launchBurst}
        >
          {busy ? "Génération de la rafale..." : "Lancer une rafale de 5 questions éclairs"}
        </button>
        {drills.length > 0 && scoredCount > 0 && (
          <span className={`${styles.modeChip} tabular-nums`}>
            Auto-bilan : {okCount} / {drills.length} maîtrisées
          </span>
        )}
      </div>
      {drills.map((dr) => {
        const revealed = Boolean(revealedDrills[dr.id]);
        const score = selfScores[dr.id];
        return (
          <div key={dr.id} className={styles.subjectPill} style={{ alignItems: "flex-start" }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <strong>
                <SmartMathContent text={dr.prompt} />
              </strong>
              {revealed && (
                <div style={{ margin: "0.35rem 0 0", color: "var(--status-ok-ink)" }}>
                  <SmartMathContent text={dr.expected_summary} />
                </div>
              )}
            </div>
            {!revealed ? (
              <button
                type="button"
                className={styles.btnSecondary}
                onClick={() => setRevealedDrills((prev) => ({ ...prev, [dr.id]: true }))}
              >
                Révéler
              </button>
            ) : (
              <div style={{ display: "inline-flex", gap: "0.35rem", flexShrink: 0 }}>
                <button
                  type="button"
                  className={score === "ok" ? styles.btnPrimary : styles.btnGhost}
                  style={{ padding: "0.25rem 0.55rem", fontSize: "0.78rem" }}
                  onClick={() => setSelfScores((prev) => ({ ...prev, [dr.id]: "ok" }))}
                >
                  Réussi
                </button>
                <button
                  type="button"
                  className={score === "review" ? styles.btnDanger : styles.btnGhost}
                  style={{ padding: "0.25rem 0.55rem", fontSize: "0.78rem" }}
                  onClick={() => setSelfScores((prev) => ({ ...prev, [dr.id]: "review" }))}
                >
                  À revoir
                </button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
