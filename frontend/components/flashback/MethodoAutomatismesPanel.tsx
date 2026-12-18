"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  BookMarked,
  CheckCircle2,
  Compass,
  Eye,
  EyeOff,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
  Zap,
} from "lucide-react";
import { backgroundJobsStore, useBackgroundTask } from "@/lib/flashback/backgroundJobsStore";
import {
  addCustomMethodoCard,
  deleteMethodoCard,
  exportMethodoToFlashcards,
  fetchThemeMethodoCards,
  generateThemeMethodoCards,
  type MethodoCardDto,
  type MethodoCardsResponseDto,
} from "@/lib/flashback/methodoApi";
import { DifficultySlider10 } from "./DifficultySlider10";
import { MathText, SmartMathContent } from "./RichMarkdownMath";
import { OFFLINE_DISABLED_REASON, useOfflineMode } from "@/lib/offline-mode";
import mStyles from "./MethodoAutomatismesPanel.module.css";
import styles from "./StudioShell.module.css";

type MethodoViewMode = "sheets" | "drill";

const BARE_LATEX_CMD_RE =
  /\\(?:text|mathcal|mathbb|mathrm|vec|overrightarrow|frac|sqrt|in|notin|iff|implies|Rightarrow|Leftrightarrow|xrightarrow|rightarrow|to|le|ge|neq|approx|times|cdot|det|sum|int|lim|infty|alpha|beta|gamma|delta|theta|pi|tau|omega|Delta|Sigma|forall|exists|subset|cup|cap|pm|mp|perp|parallel)\b/;
const BARE_MATH_EXPR_RE = /(?:[A-Za-z0-9)\]}]\^\{?[A-Za-z0-9+-]+\}?|[A-Za-z]_\{?[A-Za-z0-9+-]+\}?)/;

function ensureFormulaDelimited(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed.includes("$") || trimmed.includes("\\(") || trimmed.includes("\\[")) {
    return trimmed;
  }
  if (BARE_LATEX_CMD_RE.test(trimmed) || BARE_MATH_EXPR_RE.test(trimmed)) {
    return `$${trimmed}$`;
  }
  return trimmed;
}

export function MethodoAutomatismesPanel({
  themeId,
  difficultyLevel,
  onDifficultyChange,
  onError,
  onFlashcardsExported,
}: {
  themeId: string;
  difficultyLevel: number;
  onDifficultyChange: (next: number) => void;
  onError: (msg: string) => void;
  onFlashcardsExported?: () => void;
}) {
  const taskKey = `methodo:cards:${themeId}`;
  const task = useBackgroundTask<MethodoCardsResponseDto>(taskKey);
  const [hydratedCards, setHydratedCards] = useState<MethodoCardDto[] | null>(null);
  const [viewMode, setViewMode] = useState<MethodoViewMode>("sheets");
  const [selectedCategory, setSelectedCategory] = useState<string>("all");
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});
  const [showCustomForm, setShowCustomForm] = useState(false);
  const [customQuestion, setCustomQuestion] = useState("");
  const [customReflex, setCustomReflex] = useState("");
  const [customCategory, setCustomCategory] = useState("Perso");
  const [customPitfall, setCustomPitfall] = useState("");
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const { isOffline } = useOfflineMode();

  // Drill Flash Réflexe state
  const [drillQueue, setDrillQueue] = useState<string[]>([]);
  const [drillMastered, setDrillMastered] = useState<string[]>([]);
  const [drillRevealed, setDrillRevealed] = useState(false);

  const cards = useMemo(
    () => task.data?.cards ?? hydratedCards ?? [],
    [task.data, hydratedCards],
  );
  const loading = task.status === "running";

  useEffect(() => {
    let cancelled = false;
    void fetchThemeMethodoCards(themeId)
      .then((res) => {
        if (!cancelled) {
          setHydratedCards(res.cards);
        }
      })
      .catch(() => {
        // Silencieux au montage : l'utilisateur pourra générer à la demande
      });
    return () => {
      cancelled = true;
    };
  }, [themeId]);

  const handleGenerate = useCallback(
    (forceRefresh: boolean) => {
      setExportNotice(null);
      void backgroundJobsStore.runTask(
        taskKey,
        () =>
          generateThemeMethodoCards(themeId, {
            difficulty_level: difficultyLevel,
            force_refresh: forceRefresh,
          }),
        {
          preservePreviousData: true,
          onError: (msg) => onError(msg || "Impossible de générer les fiches Méthodo."),
        },
      );
    },
    [difficultyLevel, onError, taskKey, themeId],
  );

  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of cards) {
      counts.set(c.category, (counts.get(c.category) ?? 0) + 1);
    }
    return Array.from(counts.entries());
  }, [cards]);

  const filteredCards = useMemo(() => {
    if (selectedCategory === "all") return cards;
    return cards.filter((c) => c.category === selectedCategory);
  }, [cards, selectedCategory]);

  const allRevealed =
    filteredCards.length > 0 && filteredCards.every((c) => Boolean(revealedIds[c.id]));

  const toggleRevealAll = () => {
    if (allRevealed) {
      setRevealedIds({});
    } else {
      const next: Record<string, boolean> = {};
      for (const c of filteredCards) next[c.id] = true;
      setRevealedIds(next);
    }
  };

  const handleAddCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customQuestion.trim() || !customReflex.trim()) return;
    await backgroundJobsStore.runTask(
      taskKey,
      () =>
        addCustomMethodoCard(themeId, {
          question: customQuestion.trim(),
          reflex: customReflex.trim(),
          category: customCategory.trim() || "Perso",
          pitfall: customPitfall.trim(),
        }),
      {
        preservePreviousData: true,
        onError: (msg) => onError(msg || "Impossible d'ajouter ce réflexe."),
      },
    );
    setCustomQuestion("");
    setCustomReflex("");
    setCustomPitfall("");
    setShowCustomForm(false);
  };

  const handleDeleteCard = async (cardId: string) => {
    await backgroundJobsStore.runTask(
      taskKey,
      () => deleteMethodoCard(themeId, cardId),
      {
        preservePreviousData: true,
        onError: (msg) => onError(msg || "Suppression impossible."),
      },
    );
  };

  const handleExportFsrs = async () => {
    if (cards.length === 0 || exporting) return;
    setExporting(true);
    setExportNotice(null);
    try {
      const res = await exportMethodoToFlashcards(themeId);
      setExportNotice(
        res.created_count > 0
          ? `${res.created_count} automatisme(s) ajouté(s) en Flashcards FSRS !`
          : "Tous ces automatismes sont déjà dans tes Flashcards FSRS.",
      );
      if (res.created_count > 0) {
        onFlashcardsExported?.();
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : "Export FSRS impossible.");
    } finally {
      setExporting(false);
    }
  };

  const startDrill = () => {
    const ids = filteredCards.map((c) => c.id);
    setDrillQueue(ids);
    setDrillMastered([]);
    setDrillRevealed(false);
    setViewMode("drill");
  };

  const activeDrillCard = useMemo(() => {
    if (drillQueue.length === 0) return null;
    return cards.find((c) => c.id === drillQueue[0]) ?? null;
  }, [cards, drillQueue]);

  const handleDrillAnswer = (mastered: boolean) => {
    if (drillQueue.length === 0) return;
    const [currentId, ...rest] = drillQueue;
    if (mastered) {
      setDrillMastered((prev) => (prev.includes(currentId) ? prev : [...prev, currentId]));
      setDrillQueue(rest);
    } else {
      // Réinsère 2 crans plus loin (ou en fin de file) pour ancrer le réflexe
      const insertAt = Math.min(2, rest.length);
      const nextQueue = [...rest.slice(0, insertAt), currentId, ...rest.slice(insertAt)];
      setDrillQueue(nextQueue);
    }
    setDrillRevealed(false);
  };

  const drillTotal = drillMastered.length + drillQueue.length;

  return (
    <div className={mStyles.root}>
      <section className={mStyles.toolbarCard} aria-label="Méthodo et Automatismes">
        <div className={mStyles.toolbarTop}>
          <div className={mStyles.modeTabs} role="tablist" aria-label="Mode Méthodo">
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === "sheets"}
              className={`${mStyles.modeTab} ${viewMode === "sheets" ? mStyles.modeTabActive : ""}`}
              onClick={() => setViewMode("sheets")}
            >
              <BookMarked size={14} aria-hidden="true" />
              <span>Fiches Réflexes ({cards.length})</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === "drill"}
              className={`${mStyles.modeTab} ${viewMode === "drill" ? mStyles.modeTabActive : ""}`}
              onClick={startDrill}
              disabled={cards.length === 0}
            >
              <Zap size={14} aria-hidden="true" />
              <span>Flash Réflexe</span>
            </button>
          </div>

          <div className={mStyles.toolbarActions}>
            <DifficultySlider10
              id={`methodo-difficulty-${themeId}`}
              value={difficultyLevel}
              onChange={onDifficultyChange}
              compact
            />

            <button
              type="button"
              className={styles.btnPrimary}
              onClick={() => handleGenerate(cards.length > 0)}
              disabled={loading || isOffline}
              title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
            >
              {loading ? (
                <>
                  <Loader2 size={14} className={mStyles.spin} aria-hidden="true" />
                  <span>Extraction Neon…</span>
                </>
              ) : (
                <>
                  {cards.length > 0 ? (
                    <RefreshCw size={14} aria-hidden="true" />
                  ) : (
                    <Sparkles size={14} aria-hidden="true" />
                  )}
                  <span>{cards.length > 0 ? "Régénérer (Neon)" : "Générer les automatismes"}</span>
                </>
              )}
            </button>

            <button
              type="button"
              className={styles.btnSecondary}
              onClick={() => setShowCustomForm((prev) => !prev)}
            >
              <Plus size={14} aria-hidden="true" />
              <span>Ajouter un réflexe</span>
            </button>

            {cards.length > 0 && (
              <button
                type="button"
                className={styles.btnGhost}
                onClick={() => void handleExportFsrs()}
                disabled={exporting}
                title="Convertir ces réflexes en Flashcards FSRS pour les réviser dans la durée"
              >
                <Layers size={14} aria-hidden="true" />
                <span>{exporting ? "Export…" : "Envoyer en FSRS"}</span>
              </button>
            )}
          </div>
        </div>

        {exportNotice && (
          <div className={mStyles.noticeBanner} role="status">
            <CheckCircle2 size={15} aria-hidden="true" />
            <span>{exportNotice}</span>
          </div>
        )}

        {showCustomForm && (
          <form className={mStyles.customForm} onSubmit={(e) => void handleAddCustom(e)}>
            <div className={mStyles.customFormRow}>
              <input
                type="text"
                className={styles.textInput}
                value={customQuestion}
                onChange={(e) => setCustomQuestion(e.target.value)}
                placeholder="Question type (ex. Comment démontrer qu'un point D appartient à la droite (AC) ?)"
                required
              />
              <input
                type="text"
                className={styles.textInput}
                style={{ maxWidth: "170px" }}
                value={customCategory}
                onChange={(e) => setCustomCategory(e.target.value)}
                placeholder="Catégorie (ex. Alignement)"
              />
            </div>
            <textarea
              className={styles.textInput}
              rows={2}
              value={customReflex}
              onChange={(e) => setCustomReflex(e.target.value)}
              placeholder="Réflexe immédiat (ex. Montrer que les vecteurs AC et AD sont colinéaires via det = 0)"
              required
            />
            <div className={mStyles.customFormRow}>
              <input
                type="text"
                className={styles.textInput}
                value={customPitfall}
                onChange={(e) => setCustomPitfall(e.target.value)}
                placeholder="Piège à éviter (optionnel)"
              />
              <button type="submit" className={styles.btnPrimary} disabled={loading}>
                Enregistrer ce réflexe
              </button>
              <button
                type="button"
                className={styles.btnGhost}
                onClick={() => setShowCustomForm(false)}
              >
                Annuler
              </button>
            </div>
          </form>
        )}
      </section>

      {cards.length === 0 && !loading ? (
        <div className={mStyles.emptyState}>
          <Compass size={32} strokeWidth={1.6} aria-hidden="true" />
          <h3>Construis tes automatismes « Si on me demande X → Réflexe Y »</h3>
          <p>
            Extrais automatiquement du cours toutes les questions classiques d&apos;examen et le
            réflexe méthode immédiat associé (ex. alignement, parallélisme, analyse de document,
            choix de formule…), puis entraîne-toi en mode <strong>Flash Réflexe</strong>.
          </p>
          <button
            type="button"
            className={styles.btnPrimary}
            disabled={isOffline}
            title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
            onClick={() => handleGenerate(false)}
          >
            <Sparkles size={15} aria-hidden="true" />
            <span>Générer mes fiches Méthodo (Neon)</span>
          </button>
        </div>
      ) : viewMode === "drill" ? (
        <div className={mStyles.drillStage}>
          <div className={mStyles.drillHeader}>
            <span className="tabular-nums">
              Automatismes acquis : <strong>{drillMastered.length}</strong> / {drillTotal}
            </span>
            <button type="button" className={styles.btnGhost} onClick={startDrill}>
              <RotateCcw size={13} aria-hidden="true" />
              <span>Recommencer</span>
            </button>
          </div>
          <div className={mStyles.progressTrack}>
            <div
              className={mStyles.progressFill}
              style={{
                width: `${drillTotal > 0 ? Math.round((drillMastered.length / drillTotal) * 100) : 0}%`,
              }}
            />
          </div>

          {!activeDrillCard ? (
            <div className={mStyles.drillDone}>
              <CheckCircle2 size={36} aria-hidden="true" />
              <h3>100 % des automatismes ancrés !</h3>
              <p>Tu maîtrises tous les réflexes méthode de cette sélection.</p>
              <div className={mStyles.drillBtnRow}>
                <button type="button" className={styles.btnPrimary} onClick={startDrill}>
                  Refaire un tour rapide
                </button>
                <button
                  type="button"
                  className={styles.btnSecondary}
                  onClick={() => setViewMode("sheets")}
                >
                  Revenir aux fiches
                </button>
              </div>
            </div>
          ) : (
            <article className={mStyles.drillCard}>
              <span className={mStyles.catBadge}>{activeDrillCard.category}</span>
              <h3 className={mStyles.drillQuestion}>
                <MathText text={activeDrillCard.question} />
              </h3>

              {!drillRevealed ? (
                <div className={mStyles.drillPromptBox}>
                  <p>Formule mentalement le réflexe immédiat avant de révéler la méthode.</p>
                  <button
                    type="button"
                    className={styles.btnPrimary}
                    onClick={() => setDrillRevealed(true)}
                  >
                    <Eye size={15} aria-hidden="true" />
                    <span>Révéler le réflexe</span>
                  </button>
                </div>
              ) : (
                <div className={mStyles.answerPanel}>
                  <div className={mStyles.reflexBox}>
                    <strong>Réflexe immédiat</strong>
                    <div>
                      <MathText text={activeDrillCard.reflex} />
                    </div>
                  </div>
                  {activeDrillCard.formula_or_rule && (
                    <div className={mStyles.formulaBox}>
                      <MathText text={ensureFormulaDelimited(activeDrillCard.formula_or_rule)} />
                    </div>
                  )}
                  {activeDrillCard.steps.length > 0 && (
                    <ol className={mStyles.stepsList}>
                      {activeDrillCard.steps.map((s, i) => (
                        <li key={i}>
                          <MathText text={s} />
                        </li>
                      ))}
                    </ol>
                  )}
                  {activeDrillCard.pitfall && (
                    <div className={mStyles.pitfallBox}>
                      <AlertTriangle size={14} aria-hidden="true" />
                      <span>
                        <strong>Piège :</strong> <MathText text={activeDrillCard.pitfall} />
                      </span>
                    </div>
                  )}
                  <div className={mStyles.drillBtnRow}>
                    <button
                      type="button"
                      className={styles.btnSecondary}
                      onClick={() => handleDrillAnswer(false)}
                    >
                      <RotateCcw size={14} aria-hidden="true" />
                      <span>À ancrer (revoir bientôt)</span>
                    </button>
                    <button
                      type="button"
                      className={styles.btnPrimary}
                      onClick={() => handleDrillAnswer(true)}
                    >
                      <CheckCircle2 size={14} aria-hidden="true" />
                      <span>Automatique ✓</span>
                    </button>
                  </div>
                </div>
              )}
            </article>
          )}
        </div>
      ) : (
        <>
          <div className={mStyles.filterBar}>
            <div className={mStyles.filterPills}>
              <button
                type="button"
                className={`${mStyles.catPill} ${selectedCategory === "all" ? mStyles.catPillActive : ""}`}
                onClick={() => setSelectedCategory("all")}
              >
                Tout ({cards.length})
              </button>
              {categories.map(([cat, count]) => (
                <button
                  key={cat}
                  type="button"
                  className={`${mStyles.catPill} ${selectedCategory === cat ? mStyles.catPillActive : ""}`}
                  onClick={() => setSelectedCategory(cat)}
                >
                  {cat} ({count})
                </button>
              ))}
            </div>
            <button type="button" className={styles.btnGhost} onClick={toggleRevealAll}>
              {allRevealed ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}
              <span>{allRevealed ? "Tout masquer" : "Tout déplier"}</span>
            </button>
          </div>

          <div className={mStyles.cardsGrid}>
            {filteredCards.map((card) => {
              const isOpen = Boolean(revealedIds[card.id]);
              return (
                <article key={card.id} className={mStyles.methodCard}>
                  <div className={mStyles.cardTopRow}>
                    <span className={mStyles.catBadge}>
                      {card.is_custom ? `★ ${card.category}` : card.category}
                    </span>
                    <button
                      type="button"
                      className={mStyles.deleteBtn}
                      onClick={() => void handleDeleteCard(card.id)}
                      title="Supprimer cette fiche"
                      aria-label="Supprimer cette fiche"
                    >
                      <Trash2 size={13} aria-hidden="true" />
                    </button>
                  </div>

                  <h4 className={mStyles.cardQuestion}>
                    <MathText text={card.question} />
                  </h4>

                  {!isOpen ? (
                    <button
                      type="button"
                      className={mStyles.revealBtn}
                      onClick={() =>
                        setRevealedIds((prev) => ({ ...prev, [card.id]: true }))
                      }
                    >
                      <Eye size={14} aria-hidden="true" />
                      <span>Voir le réflexe méthode →</span>
                    </button>
                  ) : (
                    <div className={mStyles.answerPanel}>
                      <div className={mStyles.reflexBox}>
                        <strong>Réflexe immédiat</strong>
                        <div>
                          <MathText text={card.reflex} />
                        </div>
                      </div>
                      {card.formula_or_rule && (
                        <div className={mStyles.formulaBox}>
                          <MathText text={ensureFormulaDelimited(card.formula_or_rule)} />
                        </div>
                      )}
                      {card.steps.length > 0 && (
                        <ol className={mStyles.stepsList}>
                          {card.steps.map((s, idx) => (
                            <li key={idx}>
                              <MathText text={s} />
                            </li>
                          ))}
                        </ol>
                      )}
                      {card.pitfall && (
                        <div className={mStyles.pitfallBox}>
                          <AlertTriangle size={14} aria-hidden="true" />
                          <span>
                            <strong>Piège :</strong> <MathText text={card.pitfall} />
                          </span>
                        </div>
                      )}
                      {card.mini_example && (
                        <div className={mStyles.exampleBox}>
                          <strong>Exemple éclair :</strong> <SmartMathContent text={card.mini_example} />
                        </div>
                      )}
                      <button
                        type="button"
                        className={mStyles.hideBtn}
                        onClick={() =>
                          setRevealedIds((prev) => ({ ...prev, [card.id]: false }))
                        }
                      >
                        <EyeOff size={13} aria-hidden="true" />
                        <span>Masquer</span>
                      </button>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
