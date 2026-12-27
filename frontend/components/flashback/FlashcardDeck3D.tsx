"use client";

import React, { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, type Variants } from "motion/react";
import {
  ChevronLeft,
  ChevronRight,
  Cpu,
  MoreHorizontal,
  Pencil,
  RotateCcw,
  RotateCw,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { formatAnchorShortLabel } from "@/lib/flashback/citationFormat";
import { SPRING_SMOOTH, SPRING_SNAPPY, TAP_SCALE } from "@/lib/flashback/motion";
import { OFFLINE_DISABLED_REASON, useOfflineMode } from "@/lib/offline-mode";
import { SmartMathContent } from "./RichMarkdownMath";
import styles from "./StudioShell.module.css";
import mStyles from "./StudioToolsMenu.module.css";
import wStyles from "./WorkshopsPanel.module.css";

export function suggestFsrsRatingFromTime(timeOnFrontMs: number): 1 | 2 | 3 | 4 {
  if (timeOnFrontMs < 4_500) {
    return 4;
  }
  if (timeOnFrontMs < 11_000) {
    return 3;
  }
  if (timeOnFrontMs < 22_000) {
    return 2;
  }
  return 1;
}

/** Direction de sortie d'une carte : gauche = à revoir / précédente, droite = maîtrisée / suivante. */
type ExitDirection = -1 | 1;

const FLIP_SPRING = { type: "spring", stiffness: 210, damping: 21, mass: 0.9 } as const;

const cardSlideVariants: Variants = {
  enter: (dir: ExitDirection) => ({ opacity: 0, x: dir * 64, rotate: dir * 2.5, scale: 0.97 }),
  center: { opacity: 1, x: 0, rotate: 0, scale: 1, transition: SPRING_SMOOTH },
  exit: (dir: ExitDirection) => ({
    opacity: 0,
    x: dir * -96,
    rotate: dir * -5,
    scale: 0.95,
    transition: { duration: 0.22, ease: [0.4, 0, 1, 1] },
  }),
};

const RATING_BUTTONS: ReadonlyArray<{
  rating: 1 | 2 | 3 | 4;
  label: string;
  hint: string;
  toneClass: "rateAgain" | "rateHard" | "rateGood" | "rateEasy";
}> = [
  { rating: 1, label: "1 · À revoir", hint: "Oubli · 10 min", toneClass: "rateAgain" },
  { rating: 2, label: "2 · Difficile", hint: "Hésitant · Court terme", toneClass: "rateHard" },
  { rating: 3, label: "3 · Bien", hint: "Maîtrisé · Révision espacée", toneClass: "rateGood" },
  { rating: 4, label: "4 · Facile", hint: "Instantané · Long terme", toneClass: "rateEasy" },
];

export interface FlashcardDeckItem {
  id: string;
  card_kind: string;
  difficulty_tier: string;
  front_markdown: string;
  back_markdown: string;
  source_anchor_code: string | null;
  occlusion_figure_anchor_id: string | null;
  occlusion_masks: Array<{
    id: string;
    x_pct: number;
    y_pct: number;
    w_pct: number;
    h_pct: number;
    label: string;
  }> | null;
  stability: number;
  reps: number;
}

export function FlashcardDeck3D({
  themeId,
  card,
  cardIndex,
  totalCards,
  flipped,
  isWeaknessCopy = false,
  modelUsed,
  onToggleFlip,
  onPrev,
  onNext,
  onRate,
  onCardPatched,
  onEditCard,
  onDeleteCard,
  onError,
}: {
  themeId: string;
  card: FlashcardDeckItem;
  cardIndex: number;
  totalCards: number;
  flipped: boolean;
  isWeaknessCopy?: boolean;
  modelUsed: string | null;
  onToggleFlip: () => void;
  onPrev: () => void;
  onNext: () => void;
  onRate: (rating: 1 | 2 | 3 | 4) => void;
  onCardPatched?: (cardId: string, front: string, back: string) => void;
  onEditCard?: () => void;
  onDeleteCard?: () => void;
  onError?: (msg: string) => void;
}) {
  const { isOffline } = useOfflineMode();
  const [cardMenuOpen, setCardMenuOpen] = useState(false);
  const cardMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!cardMenuOpen) return;
    function handleOutside(ev: MouseEvent) {
      if (cardMenuRef.current && !cardMenuRef.current.contains(ev.target as Node)) {
        setCardMenuOpen(false);
      }
    }
    function handleEsc(ev: KeyboardEvent) {
      if (ev.code === "Escape") setCardMenuOpen(false);
    }
    document.addEventListener("mousedown", handleOutside);
    window.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      window.removeEventListener("keydown", handleEsc);
    };
  }, [cardMenuOpen]);
  const progressPct = Math.round(((cardIndex + 1) / Math.max(1, totalCards)) * 100);
  const cardIdentity = `${card.id}:${cardIndex}`;
  const [checkState, setCheckState] = useState<{
    identity: string;
    open: boolean;
    note: string;
    msg: string | null;
  }>({ identity: cardIdentity, open: false, note: "", msg: null });
  const [checking, setChecking] = useState(false);
  // La carte suivante entre du côté opposé à la sortie de la précédente.
  const [slideDir, setSlideDir] = useState<ExitDirection>(1);

  const checkOpen = checkState.identity === cardIdentity ? checkState.open : false;
  const checkNote = checkState.identity === cardIdentity ? checkState.note : "";
  const checkMsg = checkState.identity === cardIdentity ? checkState.msg : null;

  const goPrev = () => {
    setSlideDir(-1);
    onPrev();
  };
  const goNext = () => {
    setSlideDir(1);
    onNext();
  };
  const rate = (rating: 1 | 2 | 3 | 4) => {
    // « À revoir » repart vers la gauche (la carte reviendra), les autres filent à droite.
    setSlideDir(rating === 1 ? -1 : 1);
    onRate(rating);
  };

  useEffect(() => {
    function handleDeckShortcut(ev: KeyboardEvent) {
      const target = ev.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (ev.metaKey || ev.ctrlKey || ev.altKey) {
        return;
      }
      if (ev.code === "Space") {
        ev.preventDefault();
        onToggleFlip();
      } else if (ev.code === "ArrowLeft") {
        ev.preventDefault();
        setSlideDir(-1);
        onPrev();
      } else if (ev.code === "ArrowRight") {
        ev.preventDefault();
        setSlideDir(1);
        onNext();
      } else if (flipped) {
        if (ev.code === "Digit1" || ev.code === "Numpad1") {
          ev.preventDefault();
          setSlideDir(-1);
          onRate(1);
        } else if (ev.code === "Digit2" || ev.code === "Numpad2") {
          ev.preventDefault();
          setSlideDir(1);
          onRate(2);
        } else if (ev.code === "Digit3" || ev.code === "Numpad3") {
          ev.preventDefault();
          setSlideDir(1);
          onRate(3);
        } else if (ev.code === "Digit4" || ev.code === "Numpad4") {
          ev.preventDefault();
          setSlideDir(1);
          onRate(4);
        }
      }
    }
    window.addEventListener("keydown", handleDeckShortcut);
    return () => window.removeEventListener("keydown", handleDeckShortcut);
  }, [flipped, onNext, onPrev, onRate, onToggleFlip]);

  async function handleCheckCard() {
    if (checking) {
      return;
    }
    setChecking(true);
    setCheckState((prev) => ({
      identity: cardIdentity,
      open: prev.identity === cardIdentity ? prev.open : false,
      note: prev.identity === cardIdentity ? prev.note : "",
      msg: null,
    }));
    try {
      const resp = await fetch("/api/flashback/workshops/check-item", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          theme_id: themeId,
          item_kind: "flashcard",
          question: card.front_markdown,
          expected_answer: card.back_markdown,
          student_note: checkNote,
          flashcard_id: card.id,
        }),
      });
      if (!resp.ok) {
        throw new Error(`Vérification impossible (HTTP ${resp.status}).`);
      }
      const data = (await resp.json()) as {
        status: "valid" | "corrected";
        diagnostic: string;
        question: string;
        expected_answer: string;
      };
      if (data.status === "corrected" && onCardPatched) {
        onCardPatched(card.id, data.question, data.expected_answer);
      }
      setCheckState({
        identity: cardIdentity,
        open: false,
        note: checkNote,
        msg:
          data.status === "corrected"
            ? `✓ Carte corrigée : ${data.diagnostic}`
            : `✓ Carte validée : ${data.diagnostic}`,
      });
    } catch (err) {
      onError?.(err instanceof Error ? err.message : "Erreur de vérification de la carte.");
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className={wStyles.deckWrap}>
      <div className={wStyles.deckProgressRow}>
        <span className="tabular-nums" style={{ display: "inline-flex", alignItems: "center", gap: "0.45rem" }}>
          Carte <strong>{cardIndex + 1}</strong> / {totalCards}
          {isWeaknessCopy && <span className={wStyles.weaknessBadge}>À consolider</span>}
        </span>
        <div className={mStyles.menuRoot} ref={cardMenuRef}>
          <button
            type="button"
            className={mStyles.triggerBtn}
            style={{ minHeight: 28, padding: "0.2rem 0.45rem" }}
            onClick={() => setCardMenuOpen((prev) => !prev)}
            aria-haspopup="menu"
            aria-expanded={cardMenuOpen}
            aria-label="Options de cette carte"
            title="Modifier, vérifier ou supprimer cette carte"
          >
            <MoreHorizontal size={15} strokeWidth={2} aria-hidden="true" />
          </button>

          {cardMenuOpen && (
            <div className={mStyles.popover} role="menu" aria-label="Actions sur la carte">
              {onEditCard && (
                <button
                  type="button"
                  role="menuitem"
                  className={mStyles.menuItem}
                  onClick={() => {
                    setCardMenuOpen(false);
                    onEditCard();
                  }}
                >
                  <span className={mStyles.menuItemLeft}>
                    <Pencil size={14} strokeWidth={1.9} aria-hidden="true" />
                    <span>Modifier cette carte</span>
                  </span>
                </button>
              )}
              <button
                type="button"
                role="menuitem"
                className={mStyles.menuItem}
                disabled={isOffline}
                title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
                onClick={() => {
                  setCardMenuOpen(false);
                  setCheckState({
                    identity: cardIdentity,
                    open: !checkOpen,
                    note: checkNote,
                    msg: null,
                  });
                }}
              >
                <span className={mStyles.menuItemLeft}>
                  <ShieldCheck size={14} strokeWidth={1.9} aria-hidden="true" />
                  <span>Vérifier la carte (IA)</span>
                </span>
              </button>
              {onDeleteCard && (
                <button
                  type="button"
                  role="menuitem"
                  className={mStyles.menuItem}
                  style={{ color: "var(--status-err-ink, #dc2626)" }}
                  onClick={() => {
                    setCardMenuOpen(false);
                    onDeleteCard();
                  }}
                >
                  <span className={mStyles.menuItemLeft}>
                    <Trash2 size={14} strokeWidth={1.9} aria-hidden="true" />
                    <span>Supprimer cette carte</span>
                  </span>
                </button>
              )}
              <div className={mStyles.divider} />
              <div className={mStyles.syncFooter} style={{ flexDirection: "column", alignItems: "flex-start", gap: "0.2rem" }}>
                {modelUsed && (
                  <span style={{ display: "inline-flex", alignItems: "center", gap: "0.3rem" }}>
                    <Cpu size={12} aria-hidden="true" />
                    {modelUsed}
                  </span>
                )}
                <span className="tabular-nums">
                  Stabilité FSRS : {card.stability.toFixed(1)}j · Répétitions : {card.reps}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>

      {checkOpen && (
        <div className={wStyles.checkPanel}>
          <div style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
            <input
              type="text"
              className={styles.textInput}
              style={{ flex: 1, padding: "0.4rem 0.65rem", fontSize: "0.82rem" }}
              placeholder="Décris ton doute sur cette carte (calcul, ambiguïté, formule)..."
              value={checkNote}
              onChange={(e) =>
                setCheckState({
                  identity: cardIdentity,
                  open: true,
                  note: e.target.value,
                  msg: checkMsg,
                })
              }
            />
            <button
              type="button"
              className={styles.btnPrimary}
              style={{ padding: "0.38rem 0.72rem", fontSize: "0.8rem" }}
              disabled={checking || isOffline}
              title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
              onClick={() => void handleCheckCard()}
            >
              {checking ? "Vérif..." : "Vérifier IA"}
            </button>
          </div>
        </div>
      )}

      {checkMsg && (
        <div
          style={{
            fontSize: "0.82rem",
            padding: "0.42rem 0.7rem",
            borderRadius: "var(--radius-sm)",
            background: "var(--status-ok-bg)",
            border: "1px solid var(--status-ok-border)",
            color: "var(--status-ok-ink)",
          }}
        >
          {checkMsg}
        </div>
      )}

      <div className={wStyles.deckProgressTrack} aria-hidden="true">
        <motion.div
          className={wStyles.deckProgressFill}
          initial={false}
          animate={{ width: `${progressPct}%` }}
          transition={SPRING_SMOOTH}
        />
      </div>

      <div className={wStyles.cardScene}>
        <AnimatePresence mode="wait" initial={false} custom={slideDir}>
          <motion.div
            key={`${card.id}-${cardIndex}`}
            custom={slideDir}
            variants={cardSlideVariants}
            initial="enter"
            animate="center"
            exit="exit"
            style={{ width: "100%" }}
          >
            <motion.div
              role="button"
              tabIndex={0}
              aria-pressed={flipped}
              aria-label={
                flipped
                  ? "Verso affiché. Cliquer pour revenir à la question."
                  : "Recto affiché. Cliquer pour retourner la flashcard."
              }
              className={wStyles.card3d}
              initial={{ rotateY: 0 }}
              animate={{ rotateY: flipped ? 180 : 0 }}
              transition={FLIP_SPRING}
              whileHover={{ y: -3 }}
              onClick={onToggleFlip}
              onKeyDown={(ev) => {
                if (ev.code === "Space" || ev.code === "Enter") {
                  ev.preventDefault();
                  onToggleFlip();
                }
              }}
            >
              {/* RECTO */}
              <div className={wStyles.cardFace}>
                <div className={wStyles.cardMetaBar}>
                  <span className={wStyles.faceLabel}>Question · Recto</span>
                  <span className={styles.modeChip}>{card.difficulty_tier.toUpperCase()}</span>
                </div>

                <div className={wStyles.cardContent}>
                  <SmartMathContent text={card.front_markdown} stopPropagationOnDiagram />

                  {card.card_kind === "image_occlusion" && card.occlusion_figure_anchor_id && (
                    <div style={{ position: "relative", maxWidth: "460px", width: "100%" }}>
                      <img
                        src={`/api/flashback/ingestion/figures/${card.occlusion_figure_anchor_id}`}
                        alt="Schéma à légender"
                        style={{ width: "100%", display: "block", borderRadius: "var(--radius-sm)" }}
                      />
                      <svg
                        viewBox="0 0 100 100"
                        preserveAspectRatio="none"
                        style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }}
                      >
                        {(card.occlusion_masks ?? []).map((mask) => (
                          <rect
                            key={mask.id}
                            x={mask.x_pct}
                            y={mask.y_pct}
                            width={mask.w_pct}
                            height={mask.h_pct}
                            rx={2}
                            fill="#ea580c"
                            stroke="#8a2c13"
                            strokeWidth={0.8}
                          />
                        ))}
                      </svg>
                    </div>
                  )}
                </div>

                <div className={wStyles.cardFooterHint}>
                  <span>Clique sur la carte pour la retourner en 3D</span>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: "0.3rem" }}>
                    <RotateCw size={13} strokeWidth={2} aria-hidden="true" />
                    Retourner
                  </span>
                </div>
              </div>

              {/* VERSO */}
              <div className={`${wStyles.cardFace} ${wStyles.cardBack}`}>
                <div className={wStyles.cardMetaBar}>
                  <span className={`${wStyles.faceLabel} ${wStyles.faceLabelBack}`}>
                    Réponse · Verso
                  </span>
                  <div style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem" }}>
                    {card.source_anchor_code && (
                      <span className={styles.modeChip} title="Repère dans ton cours">
                        {formatAnchorShortLabel(card.source_anchor_code)}
                      </span>
                    )}
                    <span className={styles.modeChip}>{card.difficulty_tier.toUpperCase()}</span>
                  </div>
                </div>

                <div className={`${wStyles.cardContent} ${wStyles.cardBackContent}`}>
                  <SmartMathContent text={card.back_markdown} stopPropagationOnDiagram />
                </div>

                <div className={wStyles.cardFooterHint}>
                  <span>Évalue ta mémorisation ci-dessous (FSRS)</span>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: "0.3rem" }}>
                    <RotateCcw size={13} strokeWidth={2} aria-hidden="true" />
                    Voir la question
                  </span>
                </div>
              </div>
            </motion.div>
          </motion.div>
        </AnimatePresence>
      </div>

      <AnimatePresence mode="wait" initial={false}>
        {flipped ? (
          <motion.div
            key="rating"
            className={wStyles.ratingGrid}
            initial="hidden"
            animate="shown"
            exit={{ opacity: 0, y: 6, transition: { duration: 0.12 } }}
            variants={{ shown: { transition: { staggerChildren: 0.045 } } }}
          >
            {RATING_BUTTONS.map((btn) => (
              <motion.button
                key={btn.rating}
                type="button"
                className={`${wStyles.rateBtn} ${wStyles[btn.toneClass]}`}
                variants={{
                  hidden: { opacity: 0, y: 14, scale: 0.94 },
                  shown: { opacity: 1, y: 0, scale: 1, transition: SPRING_SNAPPY },
                }}
                whileHover={{ y: -3 }}
                whileTap={{ scale: TAP_SCALE }}
                onClick={() => rate(btn.rating)}
              >
                {btn.label}
                <small>{btn.hint}</small>
              </motion.button>
            ))}
          </motion.div>
        ) : (
          <motion.div
            key="nav"
            className={wStyles.cardNavRow}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0, transition: SPRING_SNAPPY }}
            exit={{ opacity: 0, y: 6, transition: { duration: 0.12 } }}
          >
            <button
              type="button"
              className={styles.btnSecondary}
              disabled={totalCards <= 1}
              onClick={goPrev}
            >
              <ChevronLeft size={15} strokeWidth={1.9} aria-hidden="true" />
              Précédente
            </button>
            <button type="button" className={styles.btnPrimary} onClick={onToggleFlip}>
              <RotateCw size={15} strokeWidth={1.9} aria-hidden="true" />
              Retourner la carte
            </button>
            <button
              type="button"
              className={styles.btnSecondary}
              disabled={totalCards <= 1}
              onClick={goNext}
            >
              Suivante
              <ChevronRight size={15} strokeWidth={1.9} aria-hidden="true" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
