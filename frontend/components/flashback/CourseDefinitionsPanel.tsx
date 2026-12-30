"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  BookMarked,
  Eye,
  EyeOff,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import { OFFLINE_DISABLED_REASON, useOfflineMode } from "@/lib/offline-mode";
import { SmartMathContent } from "./RichMarkdownMath";
import dStyles from "./CourseDefinitionsPanel.module.css";

export interface ThemeDefinitionItemDto {
  id: string;
  term: string;
  definition: string;
  is_custom?: boolean;
}

export interface ThemeDefinitionsDto {
  theme_title: string;
  items: ThemeDefinitionItemDto[];
  updated_at: string;
}

export interface CourseDefinitionsPanelProps {
  themeId: string;
  open: boolean;
  onClose: () => void;
  onError: (msg: string) => void;
}

export function CourseDefinitionsPanel({
  themeId,
  open,
  onClose,
  onError,
}: CourseDefinitionsPanelProps) {
  const { isOffline } = useOfflineMode();
  const [data, setData] = useState<ThemeDefinitionsDto | null>(null);
  const [loadedThemeId, setLoadedThemeId] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [revealedByTheme, setRevealedByTheme] = useState<Record<string, Record<string, boolean>>>({});
  const [addingOpen, setAddingOpen] = useState(false);
  const [newTerm, setNewTerm] = useState("");
  const [newDef, setNewDef] = useState("");
  const [savingCustom, setSavingCustom] = useState(false);

  const activeData = loadedThemeId === themeId ? data : null;
  const items = activeData?.items ?? [];
  const revealedMap = revealedByTheme[themeId] ?? {};
  const revealedCount = items.filter((it) => Boolean(revealedMap[it.id])).length;
  const allRevealed = items.length > 0 && revealedCount === items.length;
  const isBusy = generating || (open && loadedThemeId !== themeId);

  const generateDefinitions = useCallback(
    async (force: boolean) => {
      if (isOffline) return;
      setGenerating(true);
      try {
        const resp = await fetch(
          `/api/flashback/themes/${encodeURIComponent(themeId)}/definitions`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ force }),
          },
        );
        if (!resp.ok) {
          throw new Error(`Impossible d'extraire les définitions (HTTP ${resp.status}).`);
        }
        const payload = (await resp.json()) as { data?: ThemeDefinitionsDto | null };
        if (payload.data) {
          setData(payload.data);
          setLoadedThemeId(themeId);
        }
      } catch (err) {
        onError(err instanceof Error ? err.message : "Erreur lors de l'extraction des définitions.");
      } finally {
        setGenerating(false);
      }
    },
    [isOffline, onError, themeId],
  );

  useEffect(() => {
    if (!open || loadedThemeId === themeId) return;
    let cancelled = false;
    void fetch(`/api/flashback/themes/${encodeURIComponent(themeId)}/definitions`)
      .then(async (resp) => {
        if (!resp.ok || cancelled) return;
        const payload = (await resp.json()) as { data?: ThemeDefinitionsDto | null };
        if (cancelled) return;
        const existing = payload.data ?? null;
        setData(existing);
        setLoadedThemeId(themeId);
        if ((!existing || existing.items.length === 0) && !isOffline) {
          void generateDefinitions(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLoadedThemeId(themeId);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [generateDefinitions, isOffline, loadedThemeId, open, themeId]);

  function toggleReveal(itemId: string) {
    setRevealedByTheme((prev) => {
      const current = prev[themeId] ?? {};
      return {
        ...prev,
        [themeId]: {
          ...current,
          [itemId]: !current[itemId],
        },
      };
    });
  }

  function setAllRevealed(next: boolean) {
    const nextMap: Record<string, boolean> = {};
    for (const item of items) {
      nextMap[item.id] = next;
    }
    setRevealedByTheme((prev) => ({
      ...prev,
      [themeId]: nextMap,
    }));
  }

  async function handleAddCustom(ev: React.FormEvent) {
    ev.preventDefault();
    const term = newTerm.trim();
    const definition = newDef.trim();
    if (!term || !definition || savingCustom) return;
    setSavingCustom(true);
    try {
      const resp = await fetch(
        `/api/flashback/themes/${encodeURIComponent(themeId)}/definitions/custom`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ term, definition }),
        },
      );
      if (!resp.ok) {
        throw new Error(`Impossible d'ajouter cette définition (HTTP ${resp.status}).`);
      }
      const payload = (await resp.json()) as { data?: ThemeDefinitionsDto | null };
      if (payload.data) {
        setData(payload.data);
        setLoadedThemeId(themeId);
      }
      setNewTerm("");
      setNewDef("");
      setAddingOpen(false);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Ajout de la définition impossible.");
    } finally {
      setSavingCustom(false);
    }
  }

  async function handleDeleteItem(itemId: string) {
    try {
      const resp = await fetch(
        `/api/flashback/themes/${encodeURIComponent(themeId)}/definitions/${encodeURIComponent(itemId)}`,
        { method: "DELETE" },
      );
      if (!resp.ok) {
        throw new Error(`Suppression impossible (HTTP ${resp.status}).`);
      }
      const payload = (await resp.json()) as { data?: ThemeDefinitionsDto | null };
      if (payload.data) {
        setData(payload.data);
        setLoadedThemeId(themeId);
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : "Impossible de supprimer la définition.");
    }
  }

  if (!open) {
    return null;
  }

  return (
    <section className={dStyles.card} aria-label="Définitions à connaître">
      <div className={dStyles.header}>
        <div className={dStyles.titleGroup}>
          <BookMarked size={15} strokeWidth={2} aria-hidden="true" />
          <h4 className={dStyles.title}>Définitions à connaître</h4>
          {items.length > 0 && (
            <span className={dStyles.progressBadge}>
              {revealedCount} / {items.length} révélées
            </span>
          )}
        </div>

        <div className={dStyles.headerActions}>
          {items.length > 0 && (
            <button
              type="button"
              className={dStyles.iconBtn}
              onClick={() => setAllRevealed(!allRevealed)}
            >
              {allRevealed ? <EyeOff size={13} aria-hidden="true" /> : <Eye size={13} aria-hidden="true" />}
              <span>{allRevealed ? "Tout masquer" : "Tout révéler"}</span>
            </button>
          )}
          <button
            type="button"
            className={dStyles.iconBtn}
            onClick={() => setAddingOpen((v) => !v)}
            aria-expanded={addingOpen}
          >
            <Plus size={13} aria-hidden="true" />
            <span>Ajouter</span>
          </button>
          <button
            type="button"
            className={dStyles.iconBtn}
            disabled={isBusy || isOffline}
            title={isOffline ? OFFLINE_DISABLED_REASON : "Ré-extraire les définitions depuis le cours"}
            onClick={() => void generateDefinitions(true)}
          >
            {generating ? (
              <Loader2 size={13} className={dStyles.spin} aria-hidden="true" />
            ) : (
              <RefreshCw size={13} aria-hidden="true" />
            )}
            <span>Régénérer</span>
          </button>
          <button
            type="button"
            className={dStyles.iconBtn}
            onClick={onClose}
            aria-label="Fermer les définitions à connaître"
          >
            <X size={13} aria-hidden="true" />
          </button>
        </div>
      </div>

      {addingOpen && (
        <form className={dStyles.addForm} onSubmit={(ev) => void handleAddCustom(ev)}>
          <input
            type="text"
            className={dStyles.input}
            placeholder="Le mot ou la notion…"
            value={newTerm}
            onChange={(ev) => setNewTerm(ev.target.value)}
            maxLength={140}
            required
          />
          <input
            type="text"
            className={dStyles.input}
            placeholder="Sa définition exacte…"
            value={newDef}
            onChange={(ev) => setNewDef(ev.target.value)}
            maxLength={700}
            required
          />
          <button type="submit" className={dStyles.iconBtn} disabled={savingCustom}>
            {savingCustom ? "Ajout…" : "Enregistrer"}
          </button>
        </form>
      )}

      {isBusy && items.length === 0 ? (
        <p className={dStyles.emptyState} role="status">
          Extraction des définitions clés du cours en cours…
        </p>
      ) : items.length === 0 ? (
        <p className={dStyles.emptyState}>
          Aucune définition enregistrée pour ce thème. Clique sur « Régénérer » ou ajoute une
          définition manuellement.
        </p>
      ) : (
        <div className={dStyles.list} role="list">
          {items.map((item) => {
            const isRevealed = Boolean(revealedMap[item.id]);
            return (
              <div key={item.id} className={dStyles.row} role="listitem">
                <span className={dStyles.termCell}>
                  <span>{item.term}</span>
                  <span className={dStyles.colon} aria-hidden="true">:</span>
                </span>

                <button
                  type="button"
                  className={`${dStyles.defTrigger} ${
                    isRevealed ? dStyles.defTriggerRevealed : ""
                  }`}
                  aria-expanded={isRevealed}
                  aria-label={
                    isRevealed
                      ? `Masquer la définition de ${item.term}`
                      : `Révéler la définition de ${item.term}`
                  }
                  onClick={() => toggleReveal(item.id)}
                >
                  <span
                    className={`${dStyles.defText} ${isRevealed ? "" : dStyles.defBlurred}`}
                    aria-hidden={!isRevealed}
                  >
                    <SmartMathContent text={item.definition} />
                  </span>
                  {!isRevealed && (
                    <span className={dStyles.revealPill} aria-hidden="true">
                      <Eye size={12} />
                      Cliquer pour révéler
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  className={dStyles.deleteBtn}
                  onClick={() => void handleDeleteItem(item.id)}
                  title={`Supprimer « ${item.term} »`}
                  aria-label={`Supprimer la définition ${item.term}`}
                >
                  <Trash2 size={13} aria-hidden="true" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
