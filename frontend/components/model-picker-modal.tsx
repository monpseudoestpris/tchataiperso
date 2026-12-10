"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  CheckCircle2,
  CircleAlert,
  Clock,
  Cpu,
  RefreshCw,
  Sparkles,
  Star,
  X,
  Zap,
} from "lucide-react";
import type { Model } from "@/lib/api";
import {
  beginCatalogRefresh,
  completeCatalogRefresh,
  formatModelReleaseDate,
  getLastRefreshOutcome,
  hasPendingCatalogRefresh,
  type RefreshReconcileOutcome,
  useModelCatalogTracker,
} from "@/lib/model-catalog-diff";
import { useModelFavorites } from "@/lib/model-favorites";
import {
  getEffectiveModelProfile,
  ModelProfileCardSection,
  modelProfileMatchesQuery,
  triggerBackgroundModelEnrichment,
} from "./model-profile-card-section";
import styles from "./model-picker-modal.module.css";
import updateStyles from "./model-modal-updates.module.css";

export type ModelPickerModalProps = {
  isOpen: boolean;
  onClose: () => void;
  models: Model[];
  selectedModelId: string;
  onSelectModel: (modelId: string) => void;
  onRefreshModels?: () => Promise<void>;
};

type RefreshFeedback =
  | { kind: "outcome"; outcome: RefreshReconcileOutcome }
  | { kind: "error"; message: string };

export function ModelPickerModal({
  isOpen,
  onClose,
  models,
  selectedModelId,
  onSelectModel,
  onRefreshModels,
}: ModelPickerModalProps) {
  const { favoritesSet, isFavorite, toggleFavorite } = useModelFavorites("llm");
  const { referenceNowMs, newModelIdsSet, recentModelIdsSet, isNewModel, isRecentModel } =
    useModelCatalogTracker("llm", models);
  const [search, setSearch] = useState("");
  const [onlyNewOrRecent, setOnlyNewOrRecent] = useState(false);
  const [prioritizeRecent, setPrioritizeRecent] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [refreshFeedback, setRefreshFeedback] = useState<RefreshFeedback | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const latestModelsRef = useRef<Model[]>(models);

  useEffect(() => {
    latestModelsRef.current = models;
  }, [models]);

  useEffect(() => {
    if (!isOpen) return;
    if (typeof window !== "undefined" && window.matchMedia?.("(pointer: fine)").matches) {
      searchInputRef.current?.focus();
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  const hasNewCatalogItems = newModelIdsSet.size > 0;
  const newTargetSet = hasNewCatalogItems ? newModelIdsSet : recentModelIdsSet;

  async function handleRefresh() {
    if (!onRefreshModels || isRefreshing) return;
    const startedAt = Date.now();
    beginCatalogRefresh(models, "llm");
    setIsRefreshing(true);
    setRefreshFeedback(null);
    try {
      await onRefreshModels();
      let outcome = getLastRefreshOutcome("llm");
      if (!outcome || outcome.completedAt < startedAt) {
        if (hasPendingCatalogRefresh("llm")) {
          outcome = completeCatalogRefresh(latestModelsRef.current, "llm");
        }
      }
      if (outcome) {
        setRefreshFeedback({ kind: "outcome", outcome });
        setSearch("");
        if (outcome.activeNewIds.length > 0) {
          setOnlyNewOrRecent(true);
          setPrioritizeRecent(true);
          void triggerBackgroundModelEnrichment(outcome.addedNowIds, "llm", 2);
        } else if (outcome.recentIds.length > 0) {
          setOnlyNewOrRecent(false);
          setPrioritizeRecent(true);
        }
        listRef.current?.scrollTo({ top: 0, behavior: "smooth" });
      }
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : "Impossible d'actualiser les modèles.";
      setRefreshFeedback({ kind: "error", message: msg });
    } finally {
      setIsRefreshing(false);
    }
  }

  const filteredModels = useMemo(() => {
    const q = search.trim().toLowerCase();
    return models.filter((m) => {
      if (onlyNewOrRecent && !newTargetSet.has(m.id)) return false;
      if (!q) return true;
      return (
        (m.name || "").toLowerCase().includes(q) ||
        m.id.toLowerCase().includes(q) ||
        (m.provider || "").toLowerCase().includes(q) ||
        modelProfileMatchesQuery(getEffectiveModelProfile(m, "llm"), q)
      );
    });
  }, [models, search, onlyNewOrRecent, newTargetSet]);

  const sortedModels = useMemo(() => {
    return [...filteredModels].sort((a, b) => {
      if (prioritizeRecent || onlyNewOrRecent) {
        const aNew = newModelIdsSet.has(a.id);
        const bNew = newModelIdsSet.has(b.id);
        if (aNew && !bNew) return -1;
        if (!aNew && bNew) return 1;

        const aCreated = a.created ?? 0;
        const bCreated = b.created ?? 0;
        if (aCreated !== bCreated) return bCreated - aCreated;
      }

      const aFav = favoritesSet.has(a.id);
      const bFav = favoritesSet.has(b.id);
      if (aFav && !bFav) return -1;
      if (!aFav && bFav) return 1;

      if (a.id === selectedModelId) return -1;
      if (b.id === selectedModelId) return 1;

      const aNew = newModelIdsSet.has(a.id);
      const bNew = newModelIdsSet.has(b.id);
      if (aNew && !bNew) return -1;
      if (!aNew && bNew) return 1;

      return 0;
    });
  }, [filteredModels, favoritesSet, selectedModelId, prioritizeRecent, onlyNewOrRecent, newModelIdsSet]);

  if (!isOpen) return null;

  function getModelDetails(model: Model) {
    const id = model.id.toLowerCase();
    const isRecommended =
      id.includes("flash") || id.includes("sonnet") || id.includes("2.5");
    const isFast = id.includes("flash") || id.includes("mini") || id.includes("haiku");
    const isDeep = Boolean(model.reasoning) || id.includes("pro") || id.includes("opus") || id.includes("o1") || id.includes("o3") || id.includes("-r1");

    return { isRecommended, isFast, isDeep };
  }

  return (
    <div className={styles.backdrop} onClick={onClose} role="dialog" aria-modal="true" aria-label="Choisir un Modèle IA">
      <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div className={styles.header}>
          <div className={styles.titleArea}>
            <div className={styles.iconBadge}>
              <Cpu size={18} />
            </div>
            <div>
              <h3 className={styles.title}>Choisir un Modèle IA</h3>
              <p className={styles.subtitle}>
                Sélectionnez le moteur d&apos;intelligence artificielle ({models.length} disponibles)
              </p>
            </div>
          </div>
          <div className={styles.headerActions}>
            {onRefreshModels && (
              <button
                type="button"
                className={styles.refreshBtn}
                onClick={() => void handleRefresh()}
                disabled={isRefreshing}
                aria-label="Actualiser la liste des modèles"
                title="Recharger les modèles et afficher les nouveautés"
              >
                <RefreshCw size={13} className={isRefreshing ? "spin-icon" : ""} />
                <span>{isRefreshing ? "Actualisation…" : "Actualiser"}</span>
              </button>
            )}
            <button
              type="button"
              className={styles.closeBtn}
              onClick={onClose}
              aria-label="Fermer"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Refresh Feedback Banner */}
        {refreshFeedback?.kind === "error" && (
          <div className={`${updateStyles.refreshBanner} ${updateStyles.refreshBannerCompact} ${updateStyles.refreshBannerError}`} role="alert">
            <div className={updateStyles.bannerLeft}>
              <span className={updateStyles.bannerIcon}>
                <CircleAlert size={14} />
              </span>
              <span className={updateStyles.bannerText}>{refreshFeedback.message}</span>
            </div>
            <div className={updateStyles.bannerActions}>
              <button
                type="button"
                className={updateStyles.bannerActionBtn}
                onClick={() => void handleRefresh()}
              >
                <span>Réessayer</span>
              </button>
              <button
                type="button"
                className={updateStyles.bannerDismissBtn}
                onClick={() => setRefreshFeedback(null)}
                aria-label="Fermer le message"
              >
                <X size={13} />
              </button>
            </div>
          </div>
        )}

        {refreshFeedback?.kind === "outcome" && (() => {
          const { outcome } = refreshFeedback;
          const hasNew = outcome.activeNewIds.length > 0;
          return (
            <div
              className={`${updateStyles.refreshBanner} ${updateStyles.refreshBannerCompact} ${hasNew ? updateStyles.refreshBannerNew : ""}`}
              role="status"
              aria-live="polite"
            >
              <div className={updateStyles.bannerLeft}>
                <span className={updateStyles.bannerIcon}>
                  {hasNew ? <Sparkles size={14} /> : <CheckCircle2 size={14} />}
                </span>
                <span className={updateStyles.bannerText}>
                  {outcome.status === "found_new" ? (
                    <strong>
                      {outcome.addedNowIds.length}{" "}
                      {outcome.addedNowIds.length > 1 ? "nouveaux modèles ajoutés" : "nouveau modèle ajouté"}
                    </strong>
                  ) : outcome.status === "found_session_new" ? (
                    <strong>
                      Catalogue à jour · {outcome.activeNewIds.length}{" "}
                      {outcome.activeNewIds.length > 1 ? "nouveaux modèles récents" : "nouveau modèle récent"}
                    </strong>
                  ) : outcome.recentIds.length > 0 ? (
                    <>
                      <strong>Catalogue à jour</strong> — dernières sorties affichées en tête.
                    </>
                  ) : (
                    <>
                      <strong>Catalogue actualisé</strong> ({outcome.totalCount} modèles).
                    </>
                  )}
                </span>
              </div>
              <div className={updateStyles.bannerActions}>
                {hasNew && (
                  <button
                    type="button"
                    className={updateStyles.bannerActionBtn}
                    onClick={() => setOnlyNewOrRecent((prev) => !prev)}
                  >
                    <span>
                      {onlyNewOrRecent ? `Voir tous (${models.length})` : `Nouveaux (${outcome.activeNewIds.length})`}
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  className={updateStyles.bannerDismissBtn}
                  onClick={() => setRefreshFeedback(null)}
                  aria-label="Fermer la notification"
                >
                  <X size={13} />
                </button>
              </div>
            </div>
          );
        })()}

        {/* Search + Quick New Filter */}
        <div className={styles.searchBar}>
          <div className={styles.searchRow}>
            <input
              ref={searchInputRef}
              type="text"
              className={styles.searchInput}
              placeholder="Rechercher un modèle (Google, Gemini, Claude, OpenAI...)..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {newTargetSet.size > 0 && (
              <button
                type="button"
                className={`${styles.filterChip} ${onlyNewOrRecent ? styles.filterChipActive : ""}`}
                onClick={() => {
                  setOnlyNewOrRecent((prev) => {
                    const next = !prev;
                    if (next) setPrioritizeRecent(true);
                    return next;
                  });
                }}
              >
                <Sparkles size={12} />
                <span>
                  {hasNewCatalogItems
                    ? `Nouveaux (${newModelIdsSet.size})`
                    : `Récents (${recentModelIdsSet.size})`}
                </span>
              </button>
            )}
          </div>
        </div>

        {/* Models List */}
        <div className={styles.list} ref={listRef}>
          {sortedModels.length === 0 ? (
            <div style={{ padding: "2rem", textAlign: "center", color: "var(--ink-muted, #64748b)", fontSize: "0.85rem" }}>
              Aucun modèle ne correspond à votre recherche.
            </div>
          ) : (
            sortedModels.map((m) => {
              const isSelected = selectedModelId === m.id;
              const isFav = isFavorite(m.id);
              const isNew = isNewModel(m.id);
              const isRecent = isRecentModel(m.id);
              const releaseLabel =
                isNew || isRecent || prioritizeRecent
                  ? formatModelReleaseDate(m.created, referenceNowMs)
                  : null;
              const { isRecommended, isFast, isDeep } = getModelDetails(m);

              return (
                <div
                  key={m.id}
                  className={`${styles.modelCard} ${isSelected ? styles.selected : ""} ${isNew && !isSelected ? updateStyles.newCardHighlight : ""}`}
                  role="button"
                  tabIndex={0}
                  aria-label={`Sélectionner le modèle ${m.name || m.id}`}
                  onClick={() => {
                    onSelectModel(m.id);
                    onClose();
                  }}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    if (e.code === "Enter" || e.code === "Space") {
                      e.preventDefault();
                      onSelectModel(m.id);
                      onClose();
                    }
                  }}
                >
                  <div className={styles.cardTop}>
                    <div className={styles.modelNameRow}>
                      <span className={styles.modelName}>{m.name || m.id}</span>
                      {m.provider && (
                        <span className={styles.providerBadge}>{m.provider}</span>
                      )}
                    </div>

                    <div className={styles.tagPills}>
                      <button
                        type="button"
                        className={`${styles.favoriteBtn} ${isFav ? styles.isFavorite : ""}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleFavorite(m.id);
                        }}
                        title={isFav ? "Retirer des favoris" : "Ajouter aux favoris"}
                        aria-label={isFav ? "Retirer des favoris" : "Ajouter aux favoris"}
                      >
                        <Star
                          size={15}
                          fill={isFav ? "#f59e0b" : "none"}
                          color={isFav ? "#f59e0b" : "#94a3b8"}
                        />
                      </button>
                      {isNew && (
                        <span className={updateStyles.newBadge}>
                          <Sparkles size={10} />
                          <span>Nouveau</span>
                        </span>
                      )}
                      {!isNew && isRecent && releaseLabel && (
                        <span className={updateStyles.recentBadge}>
                          <Clock size={10} />
                          <span>{releaseLabel}</span>
                        </span>
                      )}
                      {isFav && (
                        <span className={styles.pillFavorite}>
                          <Star size={11} fill="currentColor" />
                          <span>Favori</span>
                        </span>
                      )}
                      {isRecommended && (
                        <span className={styles.pillRecommended}>
                          <Sparkles size={11} />
                          <span>Recommandé</span>
                        </span>
                      )}
                      {isFast && (
                        <span className={styles.pillSpeed}>
                          <Zap size={11} style={{ marginRight: 2 }} />
                          <span>Rapide</span>
                        </span>
                      )}
                      {isDeep && (
                        <span className={styles.pillSpeed} style={{ background: "rgba(124, 58, 237, 0.12)", color: "#7c3aed" }}>
                          <span>Raisonnement</span>
                        </span>
                      )}
                    </div>
                  </div>

                  <ModelProfileCardSection
                    model={m}
                    category="llm"
                    onFilterCompetitor={(comp) => {
                      setOnlyNewOrRecent(false);
                      setSearch(comp.split("/").pop()?.split("(")[0]?.trim() || comp);
                    }}
                  />

                  <div className={styles.cardFooter}>
                    <span style={{ fontFamily: "monospace", fontSize: "0.68rem" }}>{m.id}</span>
                    {isSelected ? (
                      <span className={styles.selectedBadge}>
                        <Check size={14} />
                        <span>Sélectionné</span>
                      </span>
                    ) : (
                      <button
                        type="button"
                        className={styles.selectBtn}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectModel(m.id);
                          onClose();
                        }}
                      >
                        Choisir ce modèle
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
