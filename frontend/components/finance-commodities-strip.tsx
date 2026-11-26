"use client";

import { Check, Coins, Flame, Layers, LoaderCircle, Plus, RefreshCw } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { fetchFinanceCommodities, type CommodityQuoteItem } from "@/lib/api";

import styles from "./finance-commodities-strip.module.css";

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
  const [items, setItems] = useState<CommodityQuoteItem[]>([]);
  const [category, setCategory] = useState<CategoryFilter>("all");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [addingTicker, setAddingTicker] = useState<string | null>(null);
  const [addedTickers, setAddedTickers] = useState<Record<string, boolean>>({});
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fetchFinanceCommodities(true, reloadTick > 0)
      .then(res => {
        if (!cancelled) {
          setItems(res.items || []);
          setError(null);
        }
      })
      .catch(err => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Impossible de charger les matières premières.");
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
  }, [reloadTick]);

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
            disabled={loading || refreshing || disabled}
            onClick={() => triggerReload(true)}
            title="Rafraîchir les cotations des matières premières depuis EODHD"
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
        <div className={styles.pillsGrid}>
          {visibleItems.map(item => {
            const isActive =
              Boolean(selectedUpper) &&
              (selectedUpper === item.eod_ticker.toUpperCase() || selectedUpper === item.yahoo_symbol.toUpperCase());
            const hasChg = item.change_pct != null && Number.isFinite(item.change_pct);
            const isUp = (item.change_pct ?? 0) >= 0;
            const isAdding = addingTicker === item.eod_ticker;
            const isAdded = Boolean(addedTickers[item.eod_ticker]);
            const CategoryIcon =
              item.category === "precious_metals" ? Coins : item.category === "energy" ? Flame : Layers;

            return (
              <div
                key={item.code}
                className={`${styles.pillWrap} ${isActive ? styles.pillWrapActive : ""}`}
              >
                <button
                  type="button"
                  className={styles.pillMainBtn}
                  disabled={disabled}
                  onClick={() => onSelectCommodity(item.eod_ticker, item.name)}
                  title={`${item.description} (${item.eod_ticker})`}
                >
                  <CategoryIcon size={12} className={styles.pillIcon} aria-hidden="true" />
                  <span className={styles.pillName}>{item.short_name}</span>
                  <span className={styles.kindTag}>{item.kind === "spot" ? "FOREX" : "ETF"}</span>
                  {item.last_price != null && (
                    <span className={styles.price}>{formatCommodityPrice(item.last_price, item.currency)}</span>
                  )}
                  {hasChg && (
                    <span className={isUp ? styles.chgUp : styles.chgDown}>
                      {isUp ? "+" : ""}
                      {item.change_pct!.toFixed(2)}%
                    </span>
                  )}
                </button>
                {onAddWatchlist && (
                  <button
                    type="button"
                    className={`${styles.pillAddBtn} ${isAdded ? styles.pillAdded : ""}`}
                    disabled={disabled || isAdding}
                    onClick={() => void handleAdd(item)}
                    aria-label={`Ajouter ${item.name} à ma liste de suivi`}
                    title={isAdded ? "Ajouté à votre liste de suivi" : `Ajouter ${item.name} (${item.eod_ticker}) à ma liste`}
                  >
                    {isAdding ? <LoaderCircle size={11} className="spin" /> : isAdded ? <Check size={11} /> : <Plus size={11} />}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
