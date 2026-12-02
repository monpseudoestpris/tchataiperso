"use client";

import { CheckCircle2, Layers, LoaderCircle, RefreshCw, RotateCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  fetchCodeDueCards,
  reviewCodeCard,
  type CodeCard,
  type CodeProfile,
} from "@/lib/code-api";
import { CodeEditor } from "./code-editor";
import styles from "./code-studio.module.css";

interface CodeReviewPanelProps {
  profile: CodeProfile;
  onProfileUpdate: (next: CodeProfile) => void;
}

const QUALITY_OPTIONS = [
  { q: 1, label: "À revoir", tone: styles.pillErr },
  { q: 3, label: "Difficile", tone: styles.pillWarn },
  { q: 4, label: "Bien", tone: "" },
  { q: 5, label: "Maîtrisé", tone: styles.pillPass },
];

export function CodeReviewPanel({ profile, onProfileUpdate }: CodeReviewPanelProps) {
  const [cards, setCards] = useState<CodeCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [revealed, setRevealed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reloadCards = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await fetchCodeDueCards(profile.id, 25);
      setCards(list);
      setRevealed(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible de charger les flashcards.");
    } finally {
      setLoading(false);
    }
  }, [profile.id]);

  useEffect(() => {
    let cancelled = false;
    void fetchCodeDueCards(profile.id, 25)
      .then((list) => {
        if (cancelled) return;
        setCards(list);
        setRevealed(false);
        setError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Impossible de charger les flashcards.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [profile.id]);

  const current = cards[0] ?? null;

  async function handleRate(quality: number) {
    if (!current || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await reviewCodeCard(current.id, quality);
      onProfileUpdate(res.profile);
      setCards((prev) => prev.slice(1));
      setRevealed(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Échec de l'enregistrement de la révision.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className={styles.container}>
      <div className={styles.row} style={{ justifyContent: "space-between" }}>
        <div>
          <h2 className={styles.cardTitle}>Flashcards SM-2 — {profile.tech_label}</h2>
          <p className={styles.muted}>
            Répétition espacée des syntaxes, idiomes et pièges rencontrés dans tes exercices.
          </p>
        </div>
        <button type="button" className={styles.btn} onClick={() => void reloadCards()} disabled={loading}>
          <RefreshCw size={14} />
          Actualiser
        </button>
      </div>

      {error && (
        <div className={styles.errorBanner} style={{ margin: 0 }} role="alert">
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className={styles.card}>
          <span className={styles.row}>
            <LoaderCircle size={16} className="animate-spin" />
            Chargement des cartes dues...
          </span>
        </div>
      ) : !current ? (
        <div className={styles.card}>
          <div className={styles.row}>
            <CheckCircle2 size={18} />
            <strong>Aucune carte due pour le moment !</strong>
          </div>
          <p className={styles.muted}>
            Tu as {profile.total_cards_count} carte(s) enregistrée(s). Termine un exercice dans l&apos;Atelier puis clique sur
            « Ajouter en Flashcards SM-2 » pour enrichir ton deck.
          </p>
        </div>
      ) : (
        <div className={styles.card}>
          <div className={styles.row} style={{ justifyContent: "space-between" }}>
            <span className={styles.pill}>
              <Layers size={13} />
              {cards.length} restante(s)
            </span>
            {current.theme_label && <span className={styles.pill}>{current.theme_label}</span>}
          </div>

          <h3 style={{ fontSize: 17, margin: "4px 0", lineHeight: 1.4 }}>{current.front}</h3>

          {!revealed ? (
            <button type="button" className={styles.btnPrimary} onClick={() => setRevealed(true)}>
              <RotateCw size={15} />
              Afficher la réponse
            </button>
          ) : (
            <>
              <div className={styles.prose}>{current.back}</div>
              {current.code_snippet && (
                <div style={{ border: "1px solid var(--line)", borderRadius: 8, overflow: "hidden" }}>
                  <CodeEditor
                    value={current.code_snippet}
                    language={profile.editor_lang}
                    readOnly
                    minHeight="96px"
                    ariaLabel="Extrait de code de la flashcard"
                  />
                </div>
              )}
              <div className={styles.row}>
                {QUALITY_OPTIONS.map((opt) => (
                  <button
                    key={opt.q}
                    type="button"
                    className={`${styles.btn} ${opt.tone}`}
                    disabled={submitting}
                    onClick={() => void handleRate(opt.q)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
