"use client";

import { useEffect, useMemo, useState } from "react";
import { Edit3, HelpCircle, Layers, List, Plus, RefreshCw, Sparkles, Trash2 } from "lucide-react";

import type { BookFlashcard, BookRevisionCount, BookRevisionTheme } from "@/lib/books-api";
import {
  computeFlashcardStats,
  FLASHCARD_CATEGORY_LABELS,
  flashcardCategoryLabel,
  formatSm2Interval,
  REVISION_COUNT_OPTIONS,
  REVISION_THEME_OPTIONS,
  sortFlashcardsForReview,
} from "@/lib/books-helpers";

import styles from "./book-sheets-modal.module.css";

interface BookFlashcardsTabProps {
  cards: BookFlashcard[];
  offline: boolean;
  regenerating: boolean;
  onReviewCard: (cardId: string, quality: number) => Promise<void>;
  onCreateCard: (payload: { front: string; back: string; hint: string; category: string }) => Promise<void>;
  onUpdateCard: (
    cardId: string,
    payload: { front: string; back: string; hint: string; category: string },
  ) => Promise<void>;
  onDeleteCard: (cardId: string) => Promise<void>;
  onGenerateMore: (opts: { count: BookRevisionCount; theme: BookRevisionTheme }) => Promise<number>;
}

const SM2_BUTTONS: ReadonlyArray<{ quality: number; label: string; sub: string; keyHint: string }> = [
  { quality: 1, label: "À revoir", sub: "1 j", keyHint: "1" },
  { quality: 3, label: "Difficile", sub: "Court", keyHint: "2" },
  { quality: 4, label: "Bien", sub: "Normal", keyHint: "3" },
  { quality: 5, label: "Facile", sub: "Long", keyHint: "4" },
];

export function BookFlashcardsTab({
  cards,
  offline,
  regenerating,
  onReviewCard,
  onCreateCard,
  onUpdateCard,
  onDeleteCard,
  onGenerateMore,
}: BookFlashcardsTabProps) {
  const [viewMode, setViewMode] = useState<"review" | "list">("review");
  const [onlyDue, setOnlyDue] = useState(false);
  const [category, setCategory] = useState("all");
  const [listSearch, setListSearch] = useState("");
  const [cursor, setCursor] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [showHint, setShowHint] = useState(false);

  const [genCount, setGenCount] = useState<BookRevisionCount>(10);
  const [genTheme, setGenTheme] = useState<BookRevisionTheme>("lecture_comprehension");
  const [genNotice, setGenNotice] = useState<string | null>(null);

  const [showAddForm, setShowAddForm] = useState(false);
  const [front, setFront] = useState("");
  const [back, setBack] = useState("");
  const [hint, setHint] = useState("");
  const [newCategory, setNewCategory] = useState("lecture_comprehension");

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editFront, setEditFront] = useState("");
  const [editBack, setEditBack] = useState("");
  const [editHint, setEditHint] = useState("");
  const [editCategory, setEditCategory] = useState("general");
  const [busyCardId, setBusyCardId] = useState<string | null>(null);

  const stats = useMemo(() => computeFlashcardStats(cards), [cards]);
  const deck = useMemo(
    () => sortFlashcardsForReview(cards, { onlyDue, category }),
    [cards, onlyDue, category],
  );
  const currentCard = deck[cursor % Math.max(1, deck.length)] ?? null;

  const listFiltered = useMemo(() => {
    const q = listSearch.trim().toLowerCase();
    return deck.filter((c) => {
      if (!q) return true;
      return (
        c.front.toLowerCase().includes(q) ||
        c.back.toLowerCase().includes(q) ||
        flashcardCategoryLabel(c.category).toLowerCase().includes(q)
      );
    });
  }, [deck, listSearch]);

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

  useEffect(() => {
    if (viewMode !== "review" || !currentCard || showAddForm || editingId) return;
    function onKeyDown(evt: KeyboardEvent) {
      const target = evt.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (evt.code === "Space" && !revealed) {
        evt.preventDefault();
        setRevealed(true);
        return;
      }
      if (revealed && busyCardId === null) {
        const match = SM2_BUTTONS.find((b) => b.keyHint === evt.key);
        if (match) {
          evt.preventDefault();
          void handleRate(match.quality);
        }
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  async function handleGenerateClick() {
    setGenNotice(null);
    const added = await onGenerateMore({ count: genCount, theme: genTheme });
    if (added > 0) {
      setGenNotice(`+${added} nouvelle${added > 1 ? "s" : ""} flashcard${added > 1 ? "s" : ""} unique${added > 1 ? "s" : ""} ajoutée${added > 1 ? "s" : ""}.`);
      if (genTheme !== "all") {
        setCategory(genTheme);
        setOnlyDue(false);
        setCursor(0);
        setRevealed(false);
      }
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

  function startEdit(card: BookFlashcard) {
    setEditingId(card.id);
    setEditFront(card.front);
    setEditBack(card.back);
    setEditHint(card.hint || "");
    setEditCategory(card.category || "general");
  }

  async function handleSaveEdit(evt: React.FormEvent) {
    evt.preventDefault();
    if (!editingId || !editFront.trim() || !editBack.trim()) return;
    setBusyCardId(editingId);
    try {
      await onUpdateCard(editingId, {
        front: editFront.trim(),
        back: editBack.trim(),
        hint: editHint.trim(),
        category: editCategory,
      });
      setEditingId(null);
    } finally {
      setBusyCardId(null);
    }
  }

  return (
    <>
      {/* Panneau de génération IA calibrée 10 / 20 / 30 par thème */}
      <section className={styles.card}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <h3 className={styles.cardTitle}>
            <Layers size={17} />
            Flashcards SM-2 ({stats.total} cartes · {stats.due} dues · {stats.masteryPct} % maîtrisées)
          </h3>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button
              type="button"
              className={`${styles.iconBtn} ${viewMode === "review" ? styles.chipActive : ""}`}
              onClick={() => setViewMode("review")}
            >
              <Layers size={14} />
              Réviser
            </button>
            <button
              type="button"
              className={`${styles.iconBtn} ${viewMode === "list" ? styles.chipActive : ""}`}
              onClick={() => setViewMode("list")}
            >
              <List size={14} />
              Liste ({cards.length})
            </button>
            <button type="button" className={styles.iconBtn} onClick={() => setShowAddForm((v) => !v)}>
              <Plus size={14} />
              Ajouter
            </button>
          </div>
        </div>

        {/* Sélecteur 10 / 20 / 30 cartes + Thème à travailler */}
        <div
          style={{
            display: "flex",
            gap: 10,
            alignItems: "flex-end",
            flexWrap: "wrap",
            padding: "10px 12px",
            borderRadius: 10,
            border: "1px solid var(--border, rgba(120, 120, 120, 0.22))",
            background: "var(--surface-2, rgba(120, 120, 120, 0.05))",
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <span className={styles.label}>Nombre de cartes uniques</span>
            <div style={{ display: "flex", gap: 6 }}>
              {REVISION_COUNT_OPTIONS.map((n) => (
                <button
                  key={n}
                  type="button"
                  className={`${styles.chip} ${genCount === n ? styles.chipActive : ""}`}
                  onClick={() => setGenCount(n)}
                >
                  {n} cartes
                </button>
              ))}
            </div>
          </div>

          <label className={styles.field} style={{ minWidth: 230, flex: "1 1 230px" }}>
            <span className={styles.label}>Aspect du livre à travailler</span>
            <select
              className={styles.select}
              value={genTheme}
              onChange={(e) => setGenTheme(e.target.value as BookRevisionTheme)}
            >
              {REVISION_THEME_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>

          <button
            type="button"
            className={styles.primaryBtn}
            disabled={offline || regenerating}
            title={
              offline
                ? "Indisponible hors-ligne"
                : `Générer ${genCount} flashcards toutes différentes sur ce thème`
            }
            onClick={() => void handleGenerateClick()}
          >
            {regenerating ? <RefreshCw size={14} className={styles.spin} /> : <Sparkles size={14} />}
            {regenerating ? `Génération (${genCount})…` : `Générer ${genCount} cartes IA`}
          </button>
        </div>

        {genNotice && (
          <div role="status" className={styles.bannerWarn} style={{ marginTop: 4 }}>
            {genNotice}
          </div>
        )}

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

      {editingId && (
        <form className={styles.card} onSubmit={(e) => void handleSaveEdit(e)}>
          <h4 className={styles.cardTitle}>Modifier la flashcard</h4>
          <div className={styles.formGrid}>
            <label className={styles.field}>
              <span className={styles.label}>Catégorie</span>
              <select
                className={styles.select}
                value={editCategory}
                onChange={(e) => setEditCategory(e.target.value)}
              >
                {Object.entries(FLASHCARD_CATEGORY_LABELS).map(([id, label]) => (
                  <option key={id} value={id}>{label}</option>
                ))}
              </select>
            </label>
            <label className={styles.field}>
              <span className={styles.label}>Indice</span>
              <input
                className={styles.input}
                value={editHint}
                onChange={(e) => setEditHint(e.target.value)}
              />
            </label>
          </div>
          <label className={styles.field}>
            <span className={styles.label}>Question (recto)</span>
            <textarea
              className={styles.textarea}
              rows={2}
              required
              value={editFront}
              onChange={(e) => setEditFront(e.target.value)}
            />
          </label>
          <label className={styles.field}>
            <span className={styles.label}>Réponse (verso)</span>
            <textarea
              className={styles.textarea}
              rows={3}
              required
              value={editBack}
              onChange={(e) => setEditBack(e.target.value)}
            />
          </label>
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <button type="button" className={styles.iconBtn} onClick={() => setEditingId(null)}>
              Annuler
            </button>
            <button type="submit" className={styles.primaryBtn} disabled={busyCardId === editingId}>
              Enregistrer
            </button>
          </div>
        </form>
      )}

      {viewMode === "list" ? (
        <section className={styles.card}>
          <input
            className={styles.input}
            value={listSearch}
            onChange={(e) => setListSearch(e.target.value)}
            placeholder="Rechercher dans vos flashcards…"
          />
          {listFiltered.length === 0 ? (
            <p className={styles.muted}>Aucune flashcard ne correspond à ce filtre.</p>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {listFiltered.map((card) => (
                <div key={card.id} className={styles.card}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      <span className={`${styles.badge} ${styles.badgeAccent}`}>
                        {flashcardCategoryLabel(card.category)}
                      </span>
                      <span className={styles.badge}>{formatSm2Interval(card.interval_days)}</span>
                    </div>
                    <div style={{ display: "flex", gap: 6 }}>
                      <button
                        type="button"
                        className={styles.iconBtn}
                        title="Modifier"
                        onClick={() => startEdit(card)}
                      >
                        <Edit3 size={13} />
                      </button>
                      <button
                        type="button"
                        className={styles.iconBtn}
                        title="Supprimer"
                        onClick={() => void onDeleteCard(card.id)}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                  <strong style={{ fontSize: "0.92rem" }}>{card.front}</strong>
                  <p className={styles.prose} style={{ margin: 0 }}>{card.back}</p>
                </div>
              ))}
            </div>
          )}
        </section>
      ) : currentCard ? (
        <div className={styles.flashcardStage}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
            <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
              <span className={`${styles.badge} ${styles.badgeAccent}`}>
                {flashcardCategoryLabel(currentCard.category)}
              </span>
              <span className={styles.badge}>
                {(cursor % deck.length) + 1} / {deck.length}
              </span>
              <span className={styles.badge}>{formatSm2Interval(currentCard.interval_days)}</span>
            </div>
            <div style={{ display: "flex", gap: 6 }}>
              <button
                type="button"
                className={styles.iconBtn}
                title="Modifier cette flashcard"
                onClick={() => startEdit(currentCard)}
              >
                <Edit3 size={14} />
              </button>
              <button
                type="button"
                className={styles.iconBtn}
                title="Supprimer cette flashcard"
                onClick={() => void onDeleteCard(currentCard.id)}
              >
                <Trash2 size={14} />
              </button>
            </div>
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
                    <div className={styles.muted} style={{ fontSize: "0.73rem" }}>
                      {btn.sub} · [{btn.keyHint}]
                    </div>
                  </button>
                ))}
              </div>
            </>
          ) : (
            <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
              <button
                type="button"
                className={styles.primaryBtn}
                onClick={() => setRevealed(true)}
              >
                Révéler la réponse (Espace)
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
