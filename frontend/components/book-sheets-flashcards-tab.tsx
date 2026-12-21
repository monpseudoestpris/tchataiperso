"use client";

import { useMemo, useState } from "react";
import { HelpCircle, Layers, Plus, RefreshCw, Trash2 } from "lucide-react";

import type { BookFlashcard } from "@/lib/books-api";
import {
  computeFlashcardStats,
  FLASHCARD_CATEGORY_LABELS,
  flashcardCategoryLabel,
  formatSm2Interval,
  sortFlashcardsForReview,
} from "@/lib/books-helpers";

import styles from "./book-sheets-modal.module.css";

interface BookFlashcardsTabProps {
  cards: BookFlashcard[];
  offline: boolean;
  regenerating: boolean;
  onReviewCard: (cardId: string, quality: number) => Promise<void>;
  onCreateCard: (payload: { front: string; back: string; hint: string; category: string }) => Promise<void>;
  onDeleteCard: (cardId: string) => Promise<void>;
  onGenerateMore: () => Promise<void>;
}

const SM2_BUTTONS: ReadonlyArray<{ quality: number; label: string; sub: string }> = [
  { quality: 1, label: "À revoir", sub: "1 j" },
  { quality: 3, label: "Difficile", sub: "Court" },
  { quality: 4, label: "Bien", sub: "Normal" },
  { quality: 5, label: "Facile", sub: "Long" },
];

export function BookFlashcardsTab({
  cards,
  offline,
  regenerating,
  onReviewCard,
  onCreateCard,
  onDeleteCard,
  onGenerateMore,
}: BookFlashcardsTabProps) {
  const [onlyDue, setOnlyDue] = useState(false);
  const [category, setCategory] = useState("all");
  const [cursor, setCursor] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [showHint, setShowHint] = useState(false);
  const [showAddForm, setShowAddForm] = useState(false);
  const [front, setFront] = useState("");
  const [back, setBack] = useState("");
  const [hint, setHint] = useState("");
  const [newCategory, setNewCategory] = useState("etudes_francais");
  const [busyCardId, setBusyCardId] = useState<string | null>(null);

  const stats = useMemo(() => computeFlashcardStats(cards), [cards]);
  const deck = useMemo(
    () => sortFlashcardsForReview(cards, { onlyDue, category }),
    [cards, onlyDue, category],
  );
  const currentCard = deck[cursor % Math.max(1, deck.length)] ?? null;

  const categories = useMemo(() => {
    const set = new Set(cards.map((c) => c.category || "general"));
    return ["all", ...Array.from(set)];
  }, [cards]);

  async function handleRate(quality: number) {
    if (!currentCard) return;
    setBusyCardId(currentCard.id);
    try {
      await onReviewCard(currentCard.id, quality);
      setRevealed(false);
      setShowHint(false);
      setCursor((prev) => (deck.length <= 1 ? 0 : (prev + 1) % deck.length));
    } finally {
      setBusyCardId(null);
    }
  }

  async function handleAdd(evt: React.FormEvent) {
    evt.preventDefault();
    if (!front.trim() || !back.trim()) return;
    await onCreateCard({ front: front.trim(), back: back.trim(), hint: hint.trim(), category: newCategory });
    setFront("");
    setBack("");
    setHint("");
    setShowAddForm(false);
  }

  return (
    <>
      <section className={styles.card}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <h3 className={styles.cardTitle}>
            <Layers size={17} />
            Flashcards SM-2 ({stats.total} cartes · {stats.due} dues · {stats.masteryPct} % maîtrisées)
          </h3>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button type="button" className={styles.iconBtn} onClick={() => setShowAddForm((v) => !v)}>
              <Plus size={14} />
              Ajouter une carte
            </button>
            <button
              type="button"
              className={styles.iconBtn}
              disabled={offline || regenerating}
              title={offline ? "Indisponible hors-ligne" : "Générer de nouvelles cartes IA"}
              onClick={() => void onGenerateMore()}
            >
              <RefreshCw size={14} />
              {regenerating ? "Génération…" : "+ Cartes IA"}
            </button>
          </div>
        </div>

        <div className={styles.chipRow}>
          <button
            type="button"
            className={`${styles.chip} ${!onlyDue ? styles.chipActive : ""}`}
            onClick={() => {
              setOnlyDue(false);
              setCursor(0);
              setRevealed(false);
            }}
          >
            Toutes ({stats.total})
          </button>
          <button
            type="button"
            className={`${styles.chip} ${onlyDue ? styles.chipActive : ""}`}
            onClick={() => {
              setOnlyDue(true);
              setCursor(0);
              setRevealed(false);
            }}
          >
            À réviser ({stats.due})
          </button>
          {categories.map((cat) => (
            <button
              key={cat}
              type="button"
              className={`${styles.chip} ${category === cat ? styles.chipActive : ""}`}
              onClick={() => {
                setCategory(cat);
                setCursor(0);
                setRevealed(false);
              }}
            >
              {cat === "all" ? "Tous thèmes" : flashcardCategoryLabel(cat)}
            </button>
          ))}
        </div>
      </section>

      {showAddForm && (
        <form className={styles.card} onSubmit={(e) => void handleAdd(e)}>
          <h4 className={styles.cardTitle}>Nouvelle flashcard personnelle</h4>
          <div className={styles.formGrid}>
            <label className={styles.field}>
              <span className={styles.label}>Catégorie</span>
              <select
                className={styles.select}
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value)}
              >
                {Object.entries(FLASHCARD_CATEGORY_LABELS).map(([id, label]) => (
                  <option key={id} value={id}>{label}</option>
                ))}
              </select>
            </label>
            <label className={styles.field}>
              <span className={styles.label}>Indice (optionnel)</span>
              <input
                className={styles.input}
                value={hint}
                onChange={(e) => setHint(e.target.value)}
                placeholder="Ex. Pensez au procédé stylistique du chapitre 3"
              />
            </label>
          </div>
          <label className={styles.field}>
            <span className={styles.label}>Question (recto)</span>
            <textarea
              className={styles.textarea}
              rows={2}
              required
              value={front}
              onChange={(e) => setFront(e.target.value)}
              placeholder="Question autosuffisante nommant le livre…"
            />
          </label>
          <label className={styles.field}>
            <span className={styles.label}>Réponse (verso)</span>
            <textarea
              className={styles.textarea}
              rows={3}
              required
              value={back}
              onChange={(e) => setBack(e.target.value)}
              placeholder="Réponse claire et complète…"
            />
          </label>
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <button type="button" className={styles.iconBtn} onClick={() => setShowAddForm(false)}>
              Annuler
            </button>
            <button type="submit" className={styles.primaryBtn}>
              Créer la flashcard
            </button>
          </div>
        </form>
      )}

      {currentCard ? (
        <div className={styles.flashcardStage}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <span className={`${styles.badge} ${styles.badgeAccent}`}>
                {flashcardCategoryLabel(currentCard.category)}
              </span>
              <span className={styles.badge}>
                {(cursor % deck.length) + 1} / {deck.length}
              </span>
              <span className={styles.badge}>{formatSm2Interval(currentCard.interval_days)}</span>
            </div>
            <button
              type="button"
              className={styles.iconBtn}
              title="Supprimer cette flashcard"
              onClick={() => void onDeleteCard(currentCard.id)}
            >
              <Trash2 size={14} />
            </button>
          </div>

          <p className={styles.flashcardQuestion}>{currentCard.front}</p>

          {!revealed && currentCard.hint && (
            <div>
              {showHint ? (
                <p className={styles.muted} style={{ margin: 0 }}>
                  <strong>Indice :</strong> {currentCard.hint}
                </p>
              ) : (
                <button type="button" className={styles.iconBtn} onClick={() => setShowHint(true)}>
                  <HelpCircle size={14} />
                  Afficher l&apos;indice
                </button>
              )}
            </div>
          )}

          {revealed ? (
            <>
              <div className={styles.flashcardAnswer}>{currentCard.back}</div>
              <div className={styles.ratingGrid}>
                {SM2_BUTTONS.map((btn) => (
                  <button
                    key={btn.quality}
                    type="button"
                    className={styles.ratingBtn}
                    disabled={busyCardId === currentCard.id}
                    onClick={() => void handleRate(btn.quality)}
                  >
                    <div>{btn.label}</div>
                    <div className={styles.muted} style={{ fontSize: "0.73rem" }}>{btn.sub}</div>
                  </button>
                ))}
              </div>
            </>
          ) : (
            <div style={{ display: "flex", gap: 10 }}>
              <button
                type="button"
                className={styles.primaryBtn}
                onClick={() => setRevealed(true)}
              >
                Révéler la réponse
              </button>
              {deck.length > 1 && (
                <button
                  type="button"
                  className={styles.iconBtn}
                  onClick={() => {
                    setCursor((prev) => (prev + 1) % deck.length);
                    setShowHint(false);
                  }}
                >
                  Passer
                </button>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className={styles.card}>
          <p className={styles.muted}>
            {onlyDue
              ? "Bravo ! Toutes les cartes filtrées sont à jour. Décochez « À réviser » pour parcourir l'ensemble du jeu."
              : "Aucune flashcard dans ce filtre."}
          </p>
        </div>
      )}
    </>
  );
}
