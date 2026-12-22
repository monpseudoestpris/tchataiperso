"use client";

import React, { useEffect, useState } from "react";
import { BookmarkPlus, BookOpen, Loader2, Sparkles } from "lucide-react";

import { writingApi, type WritingLexiconResult } from "@/lib/writing-api";
import styles from "./writing-studio.module.css";

interface WritingLexiconPanelProps {
  initialQuery?: string;
  initialMode?: "synonyms" | "lexicon";
  triggerNonce?: number;
  offlineMode: boolean;
  canPinToProject: boolean;
  onInsertWord: (word: string) => void;
  onPinLexiconNote: (title: string, contentMd: string) => Promise<void>;
}

const QUICK_THEMES = ["océan", "forêt la nuit", "la peur sans la nommer", "pluie en ville", "colère contenue", "manoir ancien"];

export function WritingLexiconPanel({
  initialQuery = "",
  initialMode = "lexicon",
  triggerNonce = 0,
  offlineMode,
  canPinToProject,
  onInsertWord,
  onPinLexiconNote,
}: WritingLexiconPanelProps) {
  const [mode, setMode] = useState<"synonyms" | "lexicon">(initialMode);
  const [query, setQuery] = useState(initialQuery);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<WritingLexiconResult | null>(null);
  const [pinned, setPinned] = useState(false);

  const runSearch = async (targetQuery: string, targetMode: "synonyms" | "lexicon") => {
    if (!targetQuery.trim() || offlineMode) return;
    setBusy(true);
    setError("");
    setPinned(false);
    try {
      const data = await writingApi.queryLexicon({ mode: targetMode, query: targetQuery.trim() });
      setResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur lexique");
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (triggerNonce <= 0 || !initialQuery.trim() || offlineMode) return;
    let cancelled = false;
    void (async () => {
      try {
        const data = await writingApi.queryLexicon({ mode: initialMode, query: initialQuery.trim() });
        if (!cancelled) {
          setMode(initialMode);
          setQuery(initialQuery);
          setResult(data);
          setError("");
          setPinned(false);
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Erreur lexique");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [triggerNonce, initialQuery, initialMode, offlineMode]);

  const handlePin = async () => {
    if (!result) return;
    const lines: string[] = [];
    if (result.groups) {
      for (const g of result.groups) lines.push(`**${g.register}** : ${g.items.join(", ")}`);
    }
    if (result.categories) {
      for (const c of result.categories) lines.push(`**${c.name}** : ${c.items.join(", ")}`);
    }
    if (result.usage_tip) lines.push(`\n*Conseil* : ${result.usage_tip}`);
    await onPinLexiconNote(
      `${result.mode === "synonyms" ? "Synonymes" : "Champ lexical"} : ${result.query}`,
      lines.join("\n\n"),
    );
    setPinned(true);
  };

  return (
    <div className={styles.scrollPane}>
      <div className={styles.card}>
        <div style={{ fontWeight: 700, fontSize: "0.84rem", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <BookOpen size={14} /> Trouver le mot juste (Helium)
          </span>
          {offlineMode && <span className={`${styles.badge} ${styles.badgeOffline}`}>Hors-ligne</span>}
        </div>

        <div style={{ display: "flex", gap: 4 }}>
          <button type="button" className={`${styles.subTab} ${mode === "lexicon" ? styles.subTabActive : ""}`} style={{ flex: 1 }} onClick={() => setMode("lexicon")}>
            Champ lexical
          </button>
          <button type="button" className={`${styles.subTab} ${mode === "synonyms" ? styles.subTabActive : ""}`} style={{ flex: 1 }} onClick={() => setMode("synonyms")}>
            Synonymes
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runSearch(query, mode);
          }}
          style={{ display: "flex", gap: 6 }}
        >
          <input
            className={styles.input}
            placeholder={mode === "synonyms" ? "Un mot (ex. sombre, courir…)" : "Un thème (ex. océan, tempête, peur…)"}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            disabled={offlineMode}
          />
          <button type="submit" className={styles.primaryBtn} disabled={busy || offlineMode || !query.trim()}>
            {busy ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
          </button>
        </form>

        {mode === "lexicon" && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
            {QUICK_THEMES.map((t) => (
              <button
                key={t}
                type="button"
                className={styles.chip}
                disabled={offlineMode || busy}
                onClick={() => {
                  setQuery(t);
                  void runSearch(t, "lexicon");
                }}
              >
                {t}
              </button>
            ))}
          </div>
        )}

        {error && <div style={{ color: "var(--w-danger)", fontSize: "0.78rem" }}>{error}</div>}
      </div>

      {result && (
        <div className={styles.card}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
            <strong style={{ fontSize: "0.86rem" }}>{result.query}</strong>
            {canPinToProject && (
              <button type="button" className={styles.secondaryBtn} style={{ padding: "3px 8px", fontSize: "0.74rem" }} onClick={() => void handlePin()} disabled={pinned}>
                <BookmarkPlus size={12} /> {pinned ? "Épinglé (hors-ligne)" : "Épingler"}
              </button>
            )}
          </div>
          <div style={{ fontSize: "0.73rem", color: "var(--w-muted)" }}>Clique sur un mot pour l&apos;insérer dans ton texte :</div>

          {result.groups?.map((g) => (
            <div key={g.register} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <div style={{ fontSize: "0.75rem", fontWeight: 700, color: "var(--w-muted)" }}>{g.register}</div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                {g.items.map((w) => (
                  <button key={w} type="button" className={styles.chip} onClick={() => onInsertWord(w)}>
                    {w}
                  </button>
                ))}
              </div>
            </div>
          ))}

          {result.categories?.map((c) => (
            <div key={c.name} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <div style={{ fontSize: "0.75rem", fontWeight: 700, color: "var(--w-muted)" }}>{c.name}</div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                {c.items.map((w) => (
                  <button key={w} type="button" className={styles.chip} onClick={() => onInsertWord(w)}>
                    {w}
                  </button>
                ))}
              </div>
            </div>
          ))}

          {result.antonyms && result.antonyms.length > 0 && (
            <div style={{ fontSize: "0.76rem", color: "var(--w-muted)" }}>
              <strong>Antonymes :</strong> {result.antonyms.join(", ")}
            </div>
          )}

          {result.usage_tip && (
            <div className={styles.cardMuted} style={{ fontSize: "0.78rem" }}>
              {result.usage_tip}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
