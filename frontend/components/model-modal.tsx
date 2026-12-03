"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  Clock,
  Coins,
  Cpu,
  Eye,
  Pin,
  RefreshCw,
  Search,
  Sparkles,
  Star,
  X,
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
import {
  resolveStartupDefaultModel,
  useDefaultModelPreference,
  useModelFavorites,
} from "@/lib/model-favorites";
import {
  getEffectiveModelProfile,
  ModelProfileCardSection,
  modelProfileMatchesQuery,
  triggerBackgroundModelEnrichment,
} from "./model-profile-card-section";
import updateStyles from "./model-modal-updates.module.css";

type ModelModalProps = {
  currentModel: string;
  models: Model[];
  serverDefaultModel?: string;
  onSelectModel: (modelId: string) => void | Promise<void>;
  onClose: () => void;
  onRefreshModels?: () => Promise<void>;
};

type SortOption =
  | "recommended"
  | "created_desc"
  | "price_asc"
  | "price_desc"
  | "context_desc"
  | "name_asc";

type RefreshFeedback =
  | { kind: "outcome"; outcome: RefreshReconcileOutcome; previousSort: SortOption }
  | { kind: "error"; message: string };

const POPULAR_PROVIDERS = [
  { id: "all", label: "Tous" },
  { id: "favorites", label: "Favoris" },
  { id: "new", label: "Nouveaux" },
  { id: "vision", label: "Vision" },
  { id: "free", label: "Gratuits" },
  { id: "reasoning", label: "Raisonnement" },
  { id: "openai", label: "OpenAI" },
  { id: "anthropic", label: "Anthropic" },
  { id: "google", label: "Google" },
  { id: "deepseek", label: "DeepSeek" },
  { id: "mistralai", label: "Mistral" },
  { id: "meta-llama", label: "Meta Llama" },
  { id: "x-ai", label: "xAI" },
  { id: "qwen", label: "Qwen" },
  { id: "moonshotai", label: "Kimi" },
];

function formatTokens(tokens?: number): string {
  if (!tokens || tokens <= 0) return "—";
  if (tokens >= 1_000_000) {
    const val = tokens / 1_000_000;
    return `${val % 1 === 0 ? val.toFixed(0) : val.toFixed(1)}M`;
  }
  if (tokens >= 1_000) {
    return `${Math.round(tokens / 1_000)}k`;
  }
  return `${tokens}`;
}

function formatPrice(val?: number): string {
  if (val === undefined || val === null) return "—";
  if (val === 0) return "Gratuit";
  if (val < 0.01) return "<$0.01";
  if (val < 1) return `$${val.toFixed(2)}`;
  return `$${val.toFixed(2)}`;
}

function providerColor(provider?: string): string {
  switch (provider?.toLowerCase()) {
    case "openai":
      return "#10a37f";
    case "anthropic":
      return "#d97706";
    case "google":
      return "#2563eb";
    case "deepseek":
      return "#6366f1";
    case "mistralai":
      return "#ea580c";
    case "meta-llama":
      return "#0284c7";
    case "x-ai":
      return "#334155";
    case "qwen":
      return "#7c3aed";
    case "moonshotai":
      return "#db2777";
    default:
      return "#64748b";
  }
}

export function ModelModal({
  currentModel,
  models,
  serverDefaultModel,
  onSelectModel,
  onClose,
  onRefreshModels,
}: ModelModalProps) {
  const { savedDefaultModel, setDefaultModel } = useDefaultModelPreference();
  const effectiveDefaultModelId = useMemo(
    () => resolveStartupDefaultModel(models, serverDefaultModel, savedDefaultModel),
    [models, serverDefaultModel, savedDefaultModel],
  );
  const effectiveDefaultModelInfo = useMemo(
    () => models.find((m) => m.id === effectiveDefaultModelId) ?? null,
    [models, effectiveDefaultModelId],
  );
  const { favoritesSet, isFavorite, toggleFavorite } = useModelFavorites("llm");
  const { referenceNowMs, newModelIdsSet, recentModelIdsSet, isNewModel, isRecentModel } =
    useModelCatalogTracker("llm", models);
  const [query, setQuery] = useState("");
  const [activeTab, setActiveTab] = useState<string>("all");
  const [sort, setSort] = useState<SortOption>("recommended");
  const [visibleCount, setVisibleCount] = useState(60);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [refreshFeedback, setRefreshFeedback] = useState<RefreshFeedback | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const listContainerRef = useRef<HTMLDivElement>(null);
  const latestModelsRef = useRef<Model[]>(models);

  useEffect(() => {
    latestModelsRef.current = models;
  }, [models]);

  // Focus search input on mount (desktop / fine pointer only so mobile keyboard does not hide the list) and handle Escape key
  useEffect(() => {
    if (typeof window !== "undefined" && window.matchMedia?.("(pointer: fine)").matches) {
      searchInputRef.current?.focus();
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  const hasNewCatalogItems = newModelIdsSet.size > 0;
  const newTabTargetSet = hasNewCatalogItems ? newModelIdsSet : recentModelIdsSet;

  // Handle refresh action
  async function handleRefresh() {
    if (!onRefreshModels || isRefreshing) return;
    const prevSort = sort;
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
        setRefreshFeedback({ kind: "outcome", outcome, previousSort: prevSort });
        setVisibleCount(60);
        if (outcome.activeNewIds.length > 0) {
          setQuery("");
          setActiveTab("new");
          setSort("created_desc");
          void triggerBackgroundModelEnrichment(outcome.addedNowIds, "llm", 2);
        } else if (outcome.recentIds.length > 0) {
          setQuery("");
          if (activeTab === "new") setActiveTab("new");
          else setActiveTab("all");
          setSort("created_desc");
        }
        listContainerRef.current?.scrollTo({ top: 0, behavior: "smooth" });
      }
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : "Impossible de contacter le serveur pour actualiser les modèles.";
      setRefreshFeedback({ kind: "error", message: msg });
    } finally {
      setIsRefreshing(false);
    }
  }

  // Filter models
  const filteredModels = useMemo(() => {
    const q = query.trim().toLowerCase();

    return models.filter((item) => {
      // Tab filter
      if (activeTab === "favorites" && !favoritesSet.has(item.id)) return false;
      if (activeTab === "new" && !newTabTargetSet.has(item.id)) return false;
      if (activeTab === "vision" && !item.vision) return false;
      if (activeTab === "free" && item.prompt_price_1m !== 0 && !item.id.endsWith(":free")) return false;
      if (activeTab === "reasoning" && !item.reasoning) return false;
      if (
        !["all", "favorites", "new", "vision", "free", "reasoning"].includes(activeTab) &&
        (item.provider || "").toLowerCase() !== activeTab.toLowerCase()
      ) {
        return false;
      }

      // Query filter
      if (q) {
        const idMatch = item.id.toLowerCase().includes(q);
        const nameMatch = item.name.toLowerCase().includes(q);
        const providerMatch = (item.provider || "").toLowerCase().includes(q);
        const descMatch = (item.description || "").toLowerCase().includes(q);
        const profileMatch = modelProfileMatchesQuery(
          getEffectiveModelProfile(item, "llm"),
          q,
        );
        if (!idMatch && !nameMatch && !providerMatch && !descMatch && !profileMatch) {
          return false;
        }
      }

      return true;
    });
  }, [models, query, activeTab, favoritesSet, newTabTargetSet]);

  // Sort models: favorite models appear at the top except when sorting explicitly by newest releases
  const sortedModels = useMemo(() => {
    const list = [...filteredModels];

    return list.sort((a, b) => {
      if (sort === "created_desc" || activeTab === "new") {
        const aNew = newModelIdsSet.has(a.id);
        const bNew = newModelIdsSet.has(b.id);
        if (aNew && !bNew) return -1;
        if (!aNew && bNew) return 1;

        const aCreated = a.created ?? 0;
        const bCreated = b.created ?? 0;
        if (aCreated !== bCreated) return bCreated - aCreated;

        return a.name.localeCompare(b.name);
      }

      // 1. Newly discovered models & favorites at the top
      const aFav = favoritesSet.has(a.id);
      const bFav = favoritesSet.has(b.id);
      if (aFav && !bFav) return -1;
      if (!aFav && bFav) return 1;

      // 2. Active model first within its tier (within favorites or within non-favorites)
      if (a.id === currentModel) return -1;
      if (b.id === currentModel) return 1;

      const aNew = newModelIdsSet.has(a.id);
      const bNew = newModelIdsSet.has(b.id);
      if (aNew && !bNew) return -1;
      if (!aNew && bNew) return 1;

      // 3. User chosen sort criteria
      switch (sort) {
        case "price_asc":
          return (a.prompt_price_1m ?? 9999) - (b.prompt_price_1m ?? 9999);
        case "price_desc":
          return (b.prompt_price_1m ?? 0) - (a.prompt_price_1m ?? 0);
        case "context_desc":
          return (b.context_length ?? 0) - (a.context_length ?? 0);
        case "name_asc":
          return a.name.localeCompare(b.name);
        case "recommended":
        default: {
          const topProviders = ["openai", "anthropic", "google", "deepseek", "mistralai"];
          const aIndex = topProviders.indexOf(a.provider || "");
          const bIndex = topProviders.indexOf(b.provider || "");

          if (aIndex !== -1 && bIndex !== -1) return aIndex - bIndex;
          if (aIndex !== -1) return -1;
          if (bIndex !== -1) return 1;

          return a.name.localeCompare(b.name);
        }
      }
    });
  }, [filteredModels, sort, activeTab, currentModel, favoritesSet, newModelIdsSet]);

  const displayedModels = sortedModels.slice(0, visibleCount);
  const activeModelObj = models.find((m) => m.id === currentModel);

  const visibleProviders = useMemo(
    () =>
      POPULAR_PROVIDERS.filter(
        (p) => p.id !== "new" || newTabTargetSet.size > 0 || activeTab === "new",
      ),
    [newTabTargetSet.size, activeTab],
  );

  return (
    <div
      className="model-modal-overlay"
      onClick={e => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Choisir un modèle IA"
    >
      <div className="model-modal-container" onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <header className="model-modal-header">
          <div className="model-modal-header-left">
            <div className="model-modal-badge-icon">
              <Sparkles size={20} />
            </div>
            <div>
              <div className="model-modal-title-row">
                <h2>Sélection du modèle d’intelligence artificielle</h2>
                <span className="model-count-pill">{models.length} modèles disponibles</span>
              </div>
              <p>Explorez les modèles OpenRouter avec tarifs au million de tokens, capacités et contexte.</p>
            </div>
          </div>
          <div className="model-modal-header-right">
            {onRefreshModels && (
              <button
                type="button"
                className="model-refresh-btn"
                onClick={handleRefresh}
                disabled={isRefreshing}
                aria-label="Actualiser la liste des modèles"
                title="Recharger la liste en direct depuis OpenRouter et afficher les nouveautés"
              >
                <RefreshCw size={14} className={isRefreshing ? "spin-icon" : ""} />
                <span>{isRefreshing ? "Actualisation…" : "Actualiser"}</span>
              </button>
            )}
            <button
              type="button"
              className="model-modal-close"
              onClick={onClose}
              aria-label="Fermer la modale"
            >
              <X size={19} />
            </button>
          </div>
        </header>

        {/* Refresh outcome / error banner */}
        {refreshFeedback?.kind === "error" && (
          <div className={`${updateStyles.refreshBanner} ${updateStyles.refreshBannerError}`} role="alert">
            <div className={updateStyles.bannerLeft}>
              <span className={updateStyles.bannerIcon}>
                <CircleAlert size={15} />
              </span>
              <span className={updateStyles.bannerText}>{refreshFeedback.message}</span>
            </div>
            <div className={updateStyles.bannerActions}>
              <button
                type="button"
                className={updateStyles.bannerActionBtn}
                onClick={() => void handleRefresh()}
              >
                <RefreshCw size={12} />
                <span>Réessayer</span>
              </button>
              <button
                type="button"
                className={updateStyles.bannerDismissBtn}
                onClick={() => setRefreshFeedback(null)}
                aria-label="Masquer le message d'actualisation"
              >
                <X size={14} />
              </button>
            </div>
          </div>
        )}

        {refreshFeedback?.kind === "outcome" && (() => {
          const { outcome, previousSort } = refreshFeedback;
          const hasNew = outcome.activeNewIds.length > 0;
          const previewList = (
            outcome.addedNowNames.length > 0 ? outcome.addedNowNames : outcome.activeNewNames
          ).slice(0, 3);
          const extraCount = Math.max(0, outcome.activeNewIds.length - previewList.length);

          return (
            <div
              className={`${updateStyles.refreshBanner} ${hasNew ? updateStyles.refreshBannerNew : ""}`}
              role="status"
              aria-live="polite"
            >
              <div className={updateStyles.bannerLeft}>
                <span className={updateStyles.bannerIcon}>
                  {hasNew ? <Sparkles size={15} /> : <CheckCircle2 size={15} />}
                </span>
                <span className={updateStyles.bannerText}>
                  {outcome.status === "found_new" ? (
                    <>
                      <strong>
                        {outcome.addedNowIds.length}{" "}
                        {outcome.addedNowIds.length > 1
                          ? "nouveaux modèles ajoutés"
                          : "nouveau modèle ajouté"}
                      </strong>
                      {previewList.length > 0 && (
                        <span className={updateStyles.bannerPreviewNames}>
                          — {previewList.join(", ")}
                          {extraCount > 0 ? ` (+${extraCount})` : ""}
                        </span>
                      )}
                    </>
                  ) : outcome.status === "found_session_new" ? (
                    <>
                      <strong>
                        Catalogue à jour · {outcome.activeNewIds.length}{" "}
                        {outcome.activeNewIds.length > 1
                          ? "nouveaux modèles détectés récemment"
                          : "nouveau modèle détecté récemment"}
                      </strong>
                      {previewList.length > 0 && (
                        <span className={updateStyles.bannerPreviewNames}>
                          — {previewList.join(", ")}
                          {extraCount > 0 ? ` (+${extraCount})` : ""}
                        </span>
                      )}
                    </>
                  ) : outcome.recentIds.length > 0 ? (
                    <>
                      <strong>Catalogue à jour</strong> — aucun ajout inédit depuis la dernière synchro ; les{" "}
                      <strong>{outcome.recentIds.length} dernières sorties</strong> sont affichées en tête.
                    </>
                  ) : (
                    <>
                      <strong>Catalogue actualisé</strong> ({outcome.totalCount} modèles disponibles) — aucun nouveau modèle détecté.
                    </>
                  )}
                </span>
              </div>
              <div className={updateStyles.bannerActions}>
                {hasNew ? (
                  activeTab === "new" ? (
                    <button
                      type="button"
                      className={updateStyles.bannerActionBtn}
                      onClick={() => {
                        setActiveTab("all");
                        setSort(previousSort);
                      }}
                    >
                      <span>Voir tous ({models.length})</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      className={updateStyles.bannerActionBtn}
                      onClick={() => {
                        setQuery("");
                        setActiveTab("new");
                      }}
                    >
                      <span>Voir les nouveaux ({outcome.activeNewIds.length})</span>
                    </button>
                  )
                ) : outcome.recentIds.length > 0 && sort === "created_desc" && previousSort !== "created_desc" ? (
                  <button
                    type="button"
                    className={updateStyles.bannerActionBtn}
                    onClick={() => setSort(previousSort)}
                  >
                    <span>Tri habituel</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  className={updateStyles.bannerDismissBtn}
                  onClick={() => setRefreshFeedback(null)}
                  aria-label="Fermer la notification d'actualisation"
                >
                  <X size={14} />
                </button>
              </div>
            </div>
          );
        })()}

        {/* Default model startup bar */}
        {effectiveDefaultModelId && (
          <div className={updateStyles.defaultStartupBar}>
            <div className={updateStyles.defaultStartupLeft}>
              <Pin size={13} />
              <span>
                Modèle par défaut au démarrage :{" "}
                <strong>{effectiveDefaultModelInfo?.name || effectiveDefaultModelId}</strong>
              </span>
            </div>
            {currentModel && currentModel !== effectiveDefaultModelId && (
              <button
                type="button"
                className={updateStyles.bannerActionBtn}
                onClick={() => setDefaultModel(currentModel)}
              >
                Définir le modèle actif par défaut
              </button>
            )}
          </div>
        )}

        {/* Current model reminder banner */}
        {activeModelObj && (
          <div className="model-active-banner">
            <div className="model-active-banner-left">
              <span className="model-active-dot" />
              <span>Modèle actif actuellement :</span>
              <strong>{activeModelObj.name}</strong>
              <code className="model-id-pill">{activeModelObj.id}</code>
              <button
                type="button"
                className={`model-favorite-toggle-banner ${isFavorite(activeModelObj.id) ? "is-favorite" : ""}`}
                onClick={() => toggleFavorite(activeModelObj.id)}
                title={isFavorite(activeModelObj.id) ? "Retirer ce modèle des favoris" : "Ajouter ce modèle aux favoris"}
                aria-label={isFavorite(activeModelObj.id) ? "Retirer ce modèle des favoris" : "Ajouter ce modèle aux favoris"}
              >
                <Star
                  size={14}
                  fill={isFavorite(activeModelObj.id) ? "#f59e0b" : "none"}
                  color={isFavorite(activeModelObj.id) ? "#f59e0b" : "#94a3b8"}
                />
                <span>{isFavorite(activeModelObj.id) ? "Favori" : "Mettre en favori"}</span>
              </button>
            </div>
            <div className="model-active-banner-right">
              {activeModelObj.vision && (
                <span className="model-tag-pill vision">
                  <Eye size={12} />
                  <span>Vision</span>
                </span>
              )}
              {activeModelObj.context_length ? (
                <span className="model-tag-pill context">
                  <Cpu size={12} />
                  <span>{formatTokens(activeModelObj.context_length)} tokens</span>
                </span>
              ) : null}
              <span className="model-tag-pill price">
                <Coins size={12} />
                <span>
                  {activeModelObj.prompt_price_1m === 0
                    ? "Gratuit"
                    : `${formatPrice(activeModelObj.prompt_price_1m)} in / ${formatPrice(activeModelObj.completion_price_1m)} out`}
                </span>
              </span>
            </div>
          </div>
        )}

        {/* Search & Filter Toolbar */}
        <div className="model-modal-toolbar">
          <div className="model-search-box">
            <Search size={16} className="model-search-icon" />
            <input
              ref={searchInputRef}
              type="text"
              placeholder="Rechercher par nom, ID (ex: astra, gpt-6, opus, flash), fournisseur ou mot-clé…"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setVisibleCount(60);
              }}
            />
            {query && (
              <button
                type="button"
                className="model-search-clear"
                onClick={() => setQuery("")}
                aria-label="Effacer la recherche"
              >
                <X size={14} />
              </button>
            )}
          </div>

          <div className="model-sort-box">
            <label htmlFor="model-sort-select">Trier par :</label>
            <div className="model-sort-select-wrap">
              <select
                id="model-sort-select"
                value={sort}
                onChange={(e) => setSort(e.target.value as SortOption)}
              >
                <option value="recommended">Recommandés & Populaires</option>
                <option value="created_desc">Plus récents (Nouveautés)</option>
                <option value="price_asc">Prix croissant (Économique)</option>
                <option value="price_desc">Prix décroissant (Puissant)</option>
                <option value="context_desc">Fenêtre de contexte (Max tokens)</option>
                <option value="name_asc">Nom alphabétique (A-Z)</option>
              </select>
              <ChevronDown size={14} />
            </div>
          </div>
        </div>

        {/* Quick filter pills */}
        <div className="model-filter-tabs">
          {visibleProviders.map((provider) => {
            const isSelected = activeTab === provider.id;
            const tabLabel =
              provider.id === "favorites"
                ? `Favoris (${favoritesSet.size})`
                : provider.id === "new"
                  ? hasNewCatalogItems
                    ? `Nouveaux (${newModelIdsSet.size})`
                    : `Récents (${recentModelIdsSet.size})`
                  : provider.label;
            const tabIcon =
              provider.id === "favorites" ? <Star size={13} /> :
              provider.id === "new" ? <Sparkles size={13} /> :
              provider.id === "vision" ? <Eye size={13} /> :
              provider.id === "free" ? <Sparkles size={13} /> :
              provider.id === "reasoning" ? <Brain size={13} /> : null;
            return (
              <button
                key={provider.id}
                type="button"
                className={`model-filter-tab ${isSelected ? "is-active" : ""}`}
                onClick={() => {
                  setActiveTab(provider.id);
                  setVisibleCount(60);
                }}
              >
                {tabIcon}
                <span>{tabLabel}</span>
              </button>
            );
          })}
        </div>

        {/* Models list */}
        <div className="model-modal-list" ref={listContainerRef}>
          {displayedModels.length === 0 ? (
            <div className="model-empty-state">
              <CircleAlert size={36} />
              <h3>Aucun modèle ne correspond à votre recherche</h3>
              <p>Essayez de modifier vos termes de recherche ou de sélectionner « Tous ».</p>
              <button
                type="button"
                className="model-reset-search-btn"
                onClick={() => {
                  setQuery("");
                  setActiveTab("all");
                }}
              >
                Réinitialiser les filtres
              </button>
            </div>
          ) : (
            <div className="model-grid">
              {displayedModels.map((item) => {
                const isSelected = item.id === currentModel;
                const isDefault = item.id === effectiveDefaultModelId;
                const isFav = isFavorite(item.id);
                const isNew = isNewModel(item.id);
                const isRecent = isRecentModel(item.id);
                const releaseLabel =
                  isNew || isRecent || sort === "created_desc"
                    ? formatModelReleaseDate(item.created, referenceNowMs)
                    : null;
                const pColor = providerColor(item.provider);

                return (
                  <div
                    key={item.id}
                    className={`model-card ${isSelected ? "is-selected" : ""} ${isFav ? "is-favorite" : ""} ${isNew && !isSelected ? updateStyles.newCardHighlight : ""}`}
                    onClick={() => onSelectModel(item.id)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onSelectModel(item.id);
                      }
                    }}
                  >
                    {/* Card Header */}
                    <div className="model-card-header">
                      <div className="model-card-title-group">
                        <span
                          className="model-provider-badge"
                          style={{
                            backgroundColor: `${pColor}15`,
                            color: pColor,
                            borderColor: `${pColor}30`,
                          }}
                        >
                          {item.provider || "OpenRouter"}
                        </span>
                        <h4 className="model-card-name" title={item.name}>
                          {item.name}
                        </h4>
                      </div>
                      <div className="model-card-actions">
                        <button
                          type="button"
                          className={`${updateStyles.defaultModelBtn} ${isDefault ? updateStyles.defaultModelBtnActive : ""}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setDefaultModel(item.id);
                            void onSelectModel(item.id);
                          }}
                          title={
                            isDefault
                              ? "Modèle par défaut au démarrage (mémorisé)"
                              : "Définir comme modèle par défaut au démarrage de l'app"
                          }
                          aria-label={
                            isDefault
                              ? `${item.name} est le modèle par défaut`
                              : `Définir ${item.name} comme modèle par défaut`
                          }
                        >
                          <Pin size={12} />
                          <span>{isDefault ? "Par défaut" : "Défaut"}</span>
                        </button>
                        <button
                          type="button"
                          className={`model-favorite-btn ${isFav ? "is-favorite" : ""}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleFavorite(item.id);
                          }}
                          title={isFav ? "Retirer des favoris" : "Ajouter aux favoris"}
                          aria-label={isFav ? "Retirer des favoris" : "Ajouter aux favoris"}
                        >
                          <Star
                            size={16}
                            fill={isFav ? "#f59e0b" : "none"}
                            color={isFav ? "#f59e0b" : "#94a3b8"}
                          />
                        </button>
                        {isSelected ? (
                          <span className="model-active-badge">
                            <Check size={13} />
                            <span>Actif</span>
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="model-select-action-btn"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectModel(item.id);
                            }}
                          >
                            Choisir
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Model ID snippet */}
                    <div className="model-card-id-row">
                      <code className="model-card-id">{item.id}</code>
                    </div>

                    {/* Badges row: New / Recent, Vision, Reasoning, Context window */}
                    <div className="model-card-specs">
                      {isNew && (
                        <span className={updateStyles.newBadge} title="Nouveau modèle ajouté au catalogue">
                          <Sparkles size={11} />
                          <span>Nouveau</span>
                        </span>
                      )}
                      {!isNew && isRecent && releaseLabel && (
                        <span className={updateStyles.recentBadge} title="Modèle sorti récemment sur OpenRouter">
                          <Clock size={11} />
                          <span>{releaseLabel}</span>
                        </span>
                      )}
                      {!isNew && !isRecent && sort === "created_desc" && releaseLabel && (
                        <span className="model-spec-badge context" title="Date d'ajout du modèle">
                          <Clock size={11} />
                          <span>{releaseLabel}</span>
                        </span>
                      )}
                      {isFav && (
                        <span className="model-spec-badge favorite" title="Modèle dans vos favoris">
                          <Star size={12} fill="currentColor" />
                          <span>Favori</span>
                        </span>
                      )}
                      {item.vision ? (
                        <span className="model-spec-badge vision" title="Ce modèle accepte les images en entrée">
                          <Eye size={12} />
                          <span>Vision</span>
                        </span>
                      ) : (
                        <span className="model-spec-badge text-only" title="Modèle textuel">
                          <span>Texte</span>
                        </span>
                      )}

                      {item.reasoning && (
                        <span className="model-spec-badge reasoning" title="Modèle spécialisé en raisonnement et réflexion">
                          <Brain size={12} />
                          <span>Raisonnement</span>
                        </span>
                      )}

                      <span className="model-spec-badge context" title="Longueur maximale du contexte">
                        <Cpu size={12} />
                        <span>{formatTokens(item.context_length)} ctx</span>
                      </span>
                    </div>

                    {/* Pricing section */}
                    <div className="model-card-pricing">
                      <div className="pricing-col">
                        <span className="pricing-label">Entrée (Prompt)</span>
                        <span className={`pricing-val ${item.prompt_price_1m === 0 ? "is-free" : ""}`}>
                          {item.prompt_price_1m === 0 ? "Gratuit" : `${formatPrice(item.prompt_price_1m)} / 1M`}
                        </span>
                      </div>
                      <div className="pricing-divider" />
                      <div className="pricing-col">
                        <span className="pricing-label">Sortie (Réponse)</span>
                        <span className={`pricing-val ${item.completion_price_1m === 0 ? "is-free" : ""}`}>
                          {item.completion_price_1m === 0 ? "Gratuit" : `${formatPrice(item.completion_price_1m)} / 1M`}
                        </span>
                      </div>
                      {item.input_cache_read_price_1m !== null && item.input_cache_read_price_1m !== undefined && (
                        <>
                          <div className="pricing-divider" />
                          <div className="pricing-col" title="Coût de lecture du cache pour les prompts longs">
                            <span className="pricing-label">Cache</span>
                            <span className="pricing-val cache">
                              {formatPrice(item.input_cache_read_price_1m)} / 1M
                            </span>
                          </div>
                        </>
                      )}
                    </div>

                    {/* Fiche francophone : usages, benchmarks, concurrents & SearXNG */}
                    <ModelProfileCardSection
                      model={item}
                      category="llm"
                      onFilterCompetitor={(comp) => {
                        setActiveTab("all");
                        setQuery(comp.split("/").pop()?.split("(")[0]?.trim() || comp);
                        setVisibleCount(60);
                      }}
                    />
                  </div>
                );
              })}
            </div>
          )}

          {/* Load more button */}
          {visibleCount < sortedModels.length && (
            <div className="model-load-more-wrap">
              <button
                type="button"
                className="model-load-more-btn"
                onClick={() => setVisibleCount((prev) => prev + 60)}
              >
                <span>Afficher 60 modèles de plus</span>
                <span className="model-load-more-count">
                  ({displayedModels.length} sur {sortedModels.length})
                </span>
              </button>
            </div>
          )}
        </div>

        {/* Footer */}
        <footer className="model-modal-footer">
          <div className="model-footer-stats">
            <span>
              Affichage de <strong>{displayedModels.length}</strong> modèles sur <strong>{sortedModels.length}</strong> correspondants ({models.length} au total)
            </span>
          </div>
          <button type="button" className="model-footer-close-btn" onClick={onClose}>
            Fermer
          </button>
        </footer>
      </div>
    </div>
  );
}
