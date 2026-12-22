"use client";

import { Check, Coins, Flame, Layers, LoaderCircle, Plus, RefreshCw } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { fetchFinanceCommodities, type CommodityQuoteItem } from "@/lib/api";
import {
  buildSparklinePath,
  classifyHeatmapTone,
  type HeatmapThresholdHorizon,
} from "@/lib/finance-market-heatmap";
import {
  loadCachedCommodities,
  saveCachedCommodities,
} from "@/lib/finance-markets-offline-cache";

import cardStyles from "./finance-indices-cards.module.css";
import styles from "./finance-commodities-strip.module.css";
import { OFFLINE_DISABLED_REASON, useOfflineMode } from "@/lib/offline-mode";

type CategoryFilter = "all" | "precious_metals" | "energy" | "industrial_agri";

const CATEGORY_TABS: Array<{ key: CategoryFilter; label: string }> = [
  { key: "all", label: "Toutes" },
  { key: "precious_metals", label: "Métaux précieux" },
  { key: "energy", label: "Énergie" },
  { key: "industrial_agri", label: "Industriel & Agri" },
];

function formatCommodityPrice(price: number, currency: string): string {
  const formatted = price.toLocaleString("fr-FR", {
    minimumFractionDigits: price >= 100 ? 1 : 2,
    maximumFractionDigits: price >= 100 ? 1 : 2,
  });
  const sym = currency === "EUR" ? "€" : "$";
  return `${formatted} ${sym}`;
}

export function FinanceCommoditiesStrip({
  selectedSymbol,
  disabled = false,
  onSelectCommodity,
  onAddWatchlist,
}: {
  selectedSymbol?: string | null;
  disabled?: boolean;
  onSelectCommodity: (eodTicker: string, displayName: string) => void;
  onAddWatchlist?: (eodTicker: string) => Promise<void>;
}) {
  const [items, setItems] = useState<CommodityQuoteItem[]>(() => loadCachedCommodities() ?? []);
  const [category, setCategory] = useState<CategoryFilter>("all");
  const [loading, setLoading] = useState(() => (loadCachedCommodities()?.length ?? 0) === 0);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [addingTicker, setAddingTicker] = useState<string | null>(null);
  const [addedTickers, setAddedTickers] = useState<Record<string, boolean>>({});
  const [reloadTick, setReloadTick] = useState(0);
  const { isOffline } = useOfflineMode();

  useEffect(() => {
    let cancelled = false;
    const cached = loadCachedCommodities();
    fetchFinanceCommodities(true, !isOffline && reloadTick > 0)
      .then(res => {
        if (!cancelled) {
          const nextItems = res.items || [];
          if (nextItems.length > 0) {
            saveCachedCommodities(nextItems);
            setItems(nextItems);
          } else if (cached && cached.length > 0) {
            setItems(cached);
          }
          setError(null);
        }
      })
      .catch(err => {
        if (!cancelled) {
          if (cached && cached.length > 0) {
            setItems(cached);
          } else {
            setError(err instanceof Error ? err.message : "Impossible de charger les matières premières.");
          }
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
          setRefreshing(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [reloadTick, isOffline]);

  function triggerReload(forceRefresh: boolean) {
    if (forceRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);
    setReloadTick(t => t + 1);
  }

  const counts = useMemo(() => {
    const out: Record<CategoryFilter, number> = {
      all: items.length,
      precious_metals: 0,
      energy: 0,
      industrial_agri: 0,
    };
    for (const it of items) {
      out[it.category] += 1;
    }
    return out;
  }, [items]);

  const visibleItems = useMemo(
    () => (category === "all" ? items : items.filter(it => it.category === category)),
    [category, items],
  );

  const selectedUpper = (selectedSymbol || "").trim().toUpperCase();

  async function handleAdd(item: CommodityQuoteItem) {
    if (!onAddWatchlist || addingTicker === item.eod_ticker) return;
    setAddingTicker(item.eod_ticker);
    try {
      await onAddWatchlist(item.eod_ticker);
      setAddedTickers(prev => ({ ...prev, [item.eod_ticker]: true }));
    } catch (err) {
      setError(err instanceof Error ? err.message : `Impossible d'ajouter ${item.name} à la liste.`);
    } finally {
      setAddingTicker(null);
    }
  }

  return (
    <section className={styles.strip} aria-label="Matières premières EODHD">
      <div className={styles.controls}>
        <div className={styles.leftControls}>
          <span className={styles.label}>
            <Coins size={13} aria-hidden="true" />
            <span>Matières premières :</span>
          </span>
          <div className={styles.catTabs} role="group" aria-label="Catégories de matières premières">
            {CATEGORY_TABS.map(tab => {
              const cnt = counts[tab.key];
              const isSelected = category === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  aria-pressed={isSelected}
                  className={`${styles.catBtn} ${isSelected ? styles.catBtnActive : ""}`}
                  onClick={() => setCategory(tab.key)}
                >
                  <span>
                    {tab.label}
                    {cnt > 0 ? ` (${cnt})` : ""}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className={styles.rightControls}>
          <button
            type="button"
            className={styles.refreshBtn}
            disabled={loading || refreshing || disabled || isOffline}
            onClick={() => triggerReload(true)}
            title={isOffline ? OFFLINE_DISABLED_REASON : "Rafraîchir les cotations des matières premières depuis EODHD"}
          >
            <RefreshCw size={11} className={refreshing ? "spin" : ""} />
            <span>Actualiser</span>
          </button>
        </div>
      </div>

      {error && (
        <div className={styles.errorRow} role="alert">
          <span>{error}</span>
          <button type="button" className={styles.refreshBtn} onClick={() => triggerReload(false)}>
            Réessayer
          </button>
        </div>
      )}

      {loading && items.length === 0 ? (
        <div className={styles.statusRow}>
          <LoaderCircle size={13} className="spin" />
          <span>Chargement des cours Or, Argent, Brent, WTI, Gaz, Cuivre…</span>
        </div>
      ) : visibleItems.length === 0 ? (
        <div className={styles.statusRow}>
          <span>Aucune matière première dans cette catégorie.</span>
        </div>
      ) : (
        <div className={cardStyles.cardsGrid}>
          {visibleItems.map(item => {
            const isActive =
              Boolean(selectedUpper) &&
              (selectedUpper === item.eod_ticker.toUpperCase() || selectedUpper === item.yahoo_symbol.toUpperCase());
            const isAdding = addingTicker === item.eod_ticker;
            const isAdded = Boolean(addedTickers[item.eod_ticker]);
            const CategoryIcon =
              item.category === "precious_metals" ? Coins : item.category === "energy" ? Flame : Layers;
            const sparkPath = buildSparklinePath(item.sparkline ?? [], 112, 30, 2);
            const trendVal = item.perf_6m ?? item.perf_1m ?? item.perf_1d ?? item.change_pct ?? 0;
            const sparkColor =
              trendVal >= 0
                ? "var(--status-success-ink, #16a34a)"
                : "var(--status-danger-ink, #dc2626)";
            const horizons: ReadonlyArray<{
              id: HeatmapThresholdHorizon;
              label: string;
              val: number | null | undefined;
            }> = [
              { id: "1d", label: "1J", val: item.perf_1d ?? item.change_pct },
              { id: "1w", label: "1S", val: item.perf_1w },
              { id: "1m", label: "1M", val: item.perf_1m },
              { id: "6m", label: "6M", val: item.perf_6m },
              { id: "1y", label: "1A", val: item.perf_1y },
            ];

            return (
              <div
                key={item.code}
                role="button"
                tabIndex={disabled ? -1 : 0}
                className={`${cardStyles.card} ${isActive ? cardStyles.cardActive : ""}`}
                onClick={() => {
                  if (!disabled) onSelectCommodity(item.eod_ticker, item.name);
                }}
                onKeyDown={e => {
                  const { key: pressed } = e;
                  if (!disabled && (pressed === "Enter" || pressed === " ")) {
                    e.preventDefault();
                    onSelectCommodity(item.eod_ticker, item.name);
                  }
                }}
                title={`${item.description} (${item.eod_ticker})`}
              >
                <div className={cardStyles.cardHeader}>
                  <span className={cardStyles.cardIdentity}>
                    <CategoryIcon size={13} className={styles.pillIcon} aria-hidden="true" />
                    <span className={cardStyles.cardName}>{item.short_name}</span>
                    <span className={cardStyles.cardSubUnit}>
                      {item.kind === "spot" ? "FOREX" : "ETF"}
                    </span>
                  </span>
                  <span className={cardStyles.cardRightMeta}>
                    <span className={cardStyles.cardSubUnit}>{item.unit}</span>
                    {onAddWatchlist && (
                      <button
                        type="button"
                        className={`${cardStyles.cardActionBtn} ${isAdded ? cardStyles.cardActionBtnAdded : ""}`}
                        disabled={disabled || isAdding}
                        onClick={e => {
                          e.stopPropagation();
                          void handleAdd(item);
                        }}
                        aria-label={`Ajouter ${item.name} à ma liste de suivi`}
                        title={
                          isAdded
                            ? "Ajouté à votre liste de suivi"
                            : `Ajouter ${item.name} (${item.eod_ticker}) à ma liste`
                        }
                      >
                        {isAdding ? (
                          <LoaderCircle size={11} className="spin" />
                        ) : isAdded ? (
                          <Check size={11} />
                        ) : (
                          <Plus size={11} />
                        )}
                      </button>
                    )}
                  </span>
                </div>

                <div className={cardStyles.cardMiddle}>
                  <span className={cardStyles.cardLevel}>
                    {item.last_price != null
                      ? formatCommodityPrice(item.last_price, item.currency)
                      : "—"}
                  </span>
                  {sparkPath ? (
                    <svg
                      width={112}
                      height={30}
                      viewBox="0 0 112 30"
                      className={cardStyles.sparkWrap}
                      aria-hidden="true"
                    >
                      <path
                        d={sparkPath}
                        fill="none"
                        stroke={sparkColor}
                        strokeWidth={1.8}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  ) : (
                    <span className={cardStyles.sparkEmpty}>Courbe —</span>
                  )}
                </div>

                <div className={cardStyles.perfRow}>
                  {horizons.map(h => {
                    const hasVal = typeof h.val === "number" && Number.isFinite(h.val);
                    const tone = classifyHeatmapTone(h.val, h.id);
                    const formatted = hasVal
                      ? `${h.val! > 0 ? "+" : ""}${h.val!.toFixed(Math.abs(h.val!) >= 10 ? 1 : 2)}%`
                      : "—";
                    return (
                      <span key={h.id} className={cardStyles.perfCell} data-tone={tone}>
                        <span className={cardStyles.perfHorizon}>{h.label}</span>
                        <span className={cardStyles.perfVal}>{formatted}</span>
                      </span>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
