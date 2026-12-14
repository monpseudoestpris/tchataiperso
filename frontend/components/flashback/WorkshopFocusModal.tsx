"use client";

import React, { useCallback, useEffect, useState } from "react";
import { RefreshCw, Sparkles, Target, X } from "lucide-react";
import { AccessibleDialog } from "./AccessibleDialog";
import styles from "./StudioShell.module.css";
import fStyles from "./WorkshopFocusModal.module.css";

export interface FocusSuggestionItem {
  label: string;
  prompt: string;
}

export interface WorkshopFocusModalProps {
  themeId: string;
  mode: "flashcards" | "quiz" | "exam";
  targetCount: number;
  initialPrompt: string;
  onConfirm: (focusPrompt: string) => void;
  onClose: () => void;
}

export function WorkshopFocusModal({
  themeId,
  mode,
  targetCount,
  initialPrompt,
  onConfirm,
  onClose,
}: WorkshopFocusModalProps) {
  const [prompt, setPrompt] = useState(initialPrompt);
  const [suggestions, setSuggestions] = useState<FocusSuggestionItem[]>([]);
  const [modelUsed, setModelUsed] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const fetchSuggestionsPayload = useCallback(
    async (signal?: AbortSignal) => {
      const resp = await fetch(
        `/api/flashback/workshops/themes/${encodeURIComponent(themeId)}/focus-suggestions`,
        { signal },
      );
      if (!resp.ok) {
        throw new Error(`Impossible de charger les suggestions (HTTP ${resp.status}).`);
      }
      return (await resp.json()) as {
        suggestions?: FocusSuggestionItem[];
        model_used?: string;
      };
    },
    [themeId],
  );

  useEffect(() => {
    const ctrl = new AbortController();
    void fetchSuggestionsPayload(ctrl.signal)
      .then((data) => {
        if (!ctrl.signal.aborted) {
          setSuggestions(Array.isArray(data.suggestions) ? data.suggestions : []);
          setModelUsed(data.model_used ?? null);
          setLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (!ctrl.signal.aborted) {
          setErrorMsg(
            err instanceof Error
              ? err.message
              : "Impossible de charger les 10 suggestions automatiques.",
          );
          setLoading(false);
        }
      });
    return () => ctrl.abort();
  }, [fetchSuggestionsPayload]);

  async function handleRefreshSuggestions() {
    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await fetchSuggestionsPayload();
      setSuggestions(Array.isArray(data.suggestions) ? data.suggestions : []);
      setModelUsed(data.model_used ?? null);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "Impossible de charger les 10 suggestions automatiques.",
      );
    } finally {
      setLoading(false);
    }
  }

  const modeLabel =
    mode === "flashcards"
      ? `Flashcards (+${targetCount} cartes)`
      : mode === "exam"
        ? `Examen Blanc (${targetCount} questions)`
        : `Quiz (+${targetCount} questions)`;

  return (
    <AccessibleDialog labelledBy="workshop-focus-title" onClose={onClose}>
      <section className={fStyles.modalCard} onClick={(ev) => ev.stopPropagation()}>
        <header className={fStyles.header}>
          <div className={fStyles.titleGroup}>
            <Target size={18} strokeWidth={2} aria-hidden="true" />
            <h2 id="workshop-focus-title" className={fStyles.title}>
              Cibler une partie du cours — {modeLabel}
            </h2>
          </div>
          <button
            type="button"
            className={styles.btnGhost}
            style={{ padding: "0.35rem" }}
            onClick={onClose}
            aria-label="Fermer la fenêtre de ciblage"
          >
            <X size={18} />
          </button>
        </header>

        <div className={fStyles.body}>
          <label className={fStyles.fieldLabel}>
            <span>Consigne ou partie du cours à cibler (optionnel)</span>
            <textarea
              className={fStyles.promptTextarea}
              value={prompt}
              onChange={(ev) => setPrompt(ev.target.value)}
              maxLength={600}
              placeholder="Ex : Uniquement la voix passive et ses exceptions, ou les figures d'amplification avec exemples littéraires…"
              autoFocus
            />
            <p className={fStyles.promptHint}>
              Laisse vide pour couvrir l&apos;ensemble du cours, ou clique sur une des 10 idées ci-dessous.
            </p>
          </label>

          <div style={{ display: "flex", flexDirection: "column", gap: "0.65rem" }}>
            <div className={fStyles.suggestionsHeader}>
              <span className={fStyles.suggestionsTitle}>
                <Sparkles size={13} strokeWidth={2} aria-hidden="true" />
                10 cibles suggérées automatiquement
                {modelUsed && <span className={fStyles.modelPill}>{modelUsed}</span>}
              </span>
              <button
                type="button"
                className={styles.btnGhost}
                style={{ padding: "0.24rem 0.55rem", fontSize: "0.78rem" }}
                onClick={() => void handleRefreshSuggestions()}
                disabled={loading}
              >
                <RefreshCw size={12} strokeWidth={2} aria-hidden="true" />
                Actualiser
              </button>
            </div>

            {errorMsg && (
              <div className={styles.bannerError} role="alert">
                <span>{errorMsg}</span>
              </div>
            )}

            {loading ? (
              <div className={fStyles.suggestionsGrid} aria-label="Chargement des 10 suggestions">
                {Array.from({ length: 10 }).map((_, idx) => (
                  <div key={idx} className={fStyles.skeletonCard} />
                ))}
              </div>
            ) : (
              <div className={fStyles.suggestionsGrid} role="list">
                {suggestions.map((item) => {
                  const isPicked = prompt.trim() === item.prompt.trim();
                  return (
                    <button
                      key={item.label}
                      type="button"
                      role="listitem"
                      className={`${fStyles.suggestionCard} ${isPicked ? fStyles.suggestionCardActive : ""}`}
                      onClick={() => setPrompt(item.prompt)}
                      onDoubleClick={() => onConfirm(item.prompt)}
                      title="Cliquer pour sélectionner · Double-cliquer pour lancer"
                    >
                      <span className={fStyles.suggestionLabel}>{item.label}</span>
                      <span className={fStyles.suggestionPrompt}>{item.prompt}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <footer className={fStyles.footer}>
          <button
            type="button"
            className={styles.btnGhost}
            onClick={() => setPrompt("")}
            disabled={!prompt.trim()}
          >
            Tout le cours (effacer)
          </button>

          <div className={fStyles.footerActions}>
            <button type="button" className={styles.btnSecondary} onClick={onClose}>
              Annuler
            </button>
            <button
              type="button"
              className={styles.btnPrimary}
              onClick={() => onConfirm(prompt.trim())}
            >
              <Sparkles size={14} strokeWidth={1.9} aria-hidden="true" />
              Générer {modeLabel}
            </button>
          </div>
        </footer>
      </section>
    </AccessibleDialog>
  );
}
