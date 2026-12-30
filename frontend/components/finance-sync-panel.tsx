"use client";

import {
  Activity,
  CalendarClock,
  Check,
  Database,
  Download,
  DownloadCloud,
  LoaderCircle,
  Play,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Square,
  Trash2,
  TrendingUp,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  ensureFinanceSyncCatalogCounts,
  fetchEodhdIndxCatalog,
  fetchFinanceSyncMissingSummary,
  fetchFinanceSyncPreferences,
  fetchFinanceSyncStatus,
  rebuildFinanceScreener,
  runFinanceLoadAllMissing,
  runFinanceSyncNow,
  runFinanceSyncSourceNow,
  stopFinanceSyncNow,
  updateFinanceSyncPreferences,
  upgradeFinanceWarehouseToEodhd,
  type EodhdIndxCatalogItem,
  type FinanceExchangeSourceStatus,
  type FinanceSyncAvailableIndex,
  type FinanceSyncMissingSummary,
  type FinanceSyncPreferences,
  type FinanceSyncProgress,
  type FinanceSyncSourceKind,
  type FinanceSyncStateResponse,
  type FinanceWarehouseSourcesSummary,
  type FinanceWatchlistMeta,
  type SupportedExchangeInfo,
} from "@/lib/api";

import { FinanceBackupsPanel } from "./finance-backups-panel";
import { FinanceEufundBulkCard } from "./finance-eufund-bulk-card";
import { FinanceExchangePicker, type ExchangePickerItem } from "./finance-exchange-picker";
import { FinanceHelpBanner } from "./finance-help-banner";
import { OFFLINE_DISABLED_REASON, useOfflineMode } from "@/lib/offline-mode";
import { FinanceFundamentalsPlanCard } from "./finance-fundamentals-plan-card";
import { FinanceSyncFooter } from "./finance-sync-footer";
import { FinanceSyncMissingDrawer } from "./finance-sync-missing-drawer";
import styles from "./finance-sync-panel.module.css";

const CORE_EXCHANGES = ["PA", "US", "XETRA", "LSE"];
const CORE_EXCHANGE_SET = new Set(CORE_EXCHANGES);
const DEFAULT_CATALOG_CODES = ["EUFUND", "CC"];
const DEFAULT_CATALOG_SET = new Set(DEFAULT_CATALOG_CODES);

type FinanceSyncPanelProps = {
  watchlists?: FinanceWatchlistMeta[];
  activeListId?: string | null;
  onSynced?: () => void;
  onClose?: () => void;
  onOpenSyncMonitor?: () => void;
};

type SyncSourceRowProps = {
  title: string;
  badges?: Array<{ text: string; variant?: "code" | "type" | "info" }>;
  meta: string;
  dailyEnabled: boolean;
  onToggleDaily: () => void;
  onLoadNow: () => void;
  loadingThis: boolean;
  disabled: boolean;
  onRemove?: () => void;
  removeLabel?: string;
};

function SyncSourceRow({
  title,
  badges = [],
  meta,
  dailyEnabled,
  onToggleDaily,
  onLoadNow,
  loadingThis,
  disabled,
  onRemove,
  removeLabel,
}: SyncSourceRowProps) {
  const { isOffline } = useOfflineMode();
  return (
    <div className={styles.sourceRow}>
      <div className={styles.sourceInfo}>
        <div className={styles.sourceNameLine}>
          <span>{title}</span>
          {badges.map(b => (
            <span
              key={`${b.variant || "code"}-${b.text}`}
              className={
                b.variant === "type"
                  ? styles.typeBadge
                  : b.variant === "info"
                    ? styles.infoBadge
                    : styles.codeBadge
              }
            >
              {b.text}
            </span>
          ))}
        </div>
        <span className={styles.sourceMeta}>{meta}</span>
      </div>

      <button
        type="button"
        role="switch"
        aria-checked={dailyEnabled}
        disabled={disabled}
        className={`${styles.switchBtn} ${dailyEnabled ? styles.switchBtnOn : ""}`}
        onClick={onToggleDaily}
        title="Inclure ou exclure les cours de cette source dans la mise à jour quotidienne automatique"
      >
        <span className={styles.switchTrack}>
          <span className={styles.switchThumb} />
        </span>
        <span>{dailyEnabled ? "Tous les jours : Oui" : "Tous les jours : Non"}</span>
      </button>

      <div className={styles.rowActions}>
        <button
          type="button"
          className={styles.loadBtn}
          disabled={disabled || isOffline}
          onClick={onLoadNow}
          title={isOffline ? OFFLINE_DISABLED_REASON : "Charger immédiatement les cours disponibles de cette source (en arrière-plan)"}
        >
          {loadingThis ? <LoaderCircle size={12} className="spin" /> : <Download size={12} />}
          <span>Charger tout de suite</span>
        </button>
        {onRemove && (
          <button
            type="button"
            className={styles.removeIconBtn}
            disabled={disabled}
            onClick={onRemove}
            aria-label={removeLabel || `Retirer ${title}`}
            title="Retirer cette ligne de ma liste"
          >
            <Trash2 size={13} />
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * Onglet 5 · Données & Synchro :
 * 1. Les Cours (tous les jours) — liste simple de sources avec interrupteur quotidien et action 1-clic.
 * 2. Les Données Fondamentales — chargement étalé sous budget & rafraîchissement après résultats.
 * 3. Pied de page — calls API EODHD, état de la base synchronisée et migration / réindexation.
 */
export function FinanceSyncPanel({
  watchlists = [],
  onSynced,
  onClose,
  onOpenSyncMonitor,
}: FinanceSyncPanelProps) {
  const [sectionTab, setSectionTab] = useState<"essential" | "markets" | "quota" | "backups">("essential");
  const [prefs, setPrefs] = useState<FinanceSyncPreferences | null>(null);
  const [indices, setIndices] = useState<FinanceSyncAvailableIndex[]>([]);
  const [exchanges, setExchanges] = useState<SupportedExchangeInfo[]>([]);
  const [exchangeSources, setExchangeSources] = useState<FinanceExchangeSourceStatus[]>([]);
  const [commoditiesSummary, setCommoditiesSummary] = useState<{ total: number; loaded_count: number } | null>(null);
  const [screenerSummary, setScreenerSummary] = useState<FinanceSyncStateResponse["screener_summary"] | null>(null);
  const [warehouseSources, setWarehouseSources] = useState<FinanceWarehouseSourcesSummary | null>(null);
  const [liveProgress, setLiveProgress] = useState<FinanceSyncProgress | null>(null);

  const [addIndexOpen, setAddIndexOpen] = useState(false);
  const [indexSearch, setIndexSearch] = useState("");
  const [eodhdIndxItems, setEodhdIndxItems] = useState<EodhdIndxCatalogItem[]>([]);
  const [eodhdIndxLoading, setEodhdIndxLoading] = useState(false);

  const [addStockExchOpen, setAddStockExchOpen] = useState(false);
  const [addEtfExchOpen, setAddEtfExchOpen] = useState(false);
  const [addCatalogExchOpen, setAddCatalogExchOpen] = useState(false);
  const [pinnedStockCodes, setPinnedStockCodes] = useState<string[]>([]);
  const [pinnedEtfCodes, setPinnedEtfCodes] = useState<string[]>([]);
  const [pinnedCatalogCodes, setPinnedCatalogCodes] = useState<string[]>([]);
  const [refreshingCatalogList, setRefreshingCatalogList] = useState(false);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [missingDrawerOpen, setMissingDrawerOpen] = useState(false);
  const [missingSummary, setMissingSummary] = useState<FinanceSyncMissingSummary | null>(null);
  const [missingLoading, setMissingLoading] = useState(false);
  const [missingError, setMissingError] = useState<string | null>(null);
  const [launchingMissing, setLaunchingMissing] = useState(false);
  const [busySourceKey, setBusySourceKey] = useState<string | null>(null);
  const [savedBanner, setSavedBanner] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [usageRefreshKey, setUsageRefreshKey] = useState(0);
  const precountTriggeredRef = useRef(false);
  const { isOffline } = useOfflineMode();

  const isSyncActive = running || Boolean(liveProgress?.is_running);

  const applyStateResponse = useCallback((res: FinanceSyncStateResponse) => {
    setPrefs(res.preferences);
    if (res.progress) setLiveProgress(res.progress);
    if (res.warehouse_sources) setWarehouseSources(res.warehouse_sources);
    if (res.exchange_sources) setExchangeSources(res.exchange_sources);
    if (res.commodities_summary) setCommoditiesSummary(res.commodities_summary);
    if (res.screener_summary) setScreenerSummary(res.screener_summary);
    setIndices(res.available_indices || []);
    setExchanges(res.available_exchanges || []);
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchFinanceSyncPreferences()
      .then(res => {
        if (cancelled) return;
        applyStateResponse(res);
        const activeCodes = new Set<string>([
          ...CORE_EXCHANGES,
          ...DEFAULT_CATALOG_CODES,
          ...(res.preferences?.stock_price_exchanges || []),
          ...(res.preferences?.full_data_exchanges || []),
          ...(res.preferences?.etf_exchanges || []),
          ...(res.preferences?.exchanges || []),
        ]);
        const missingActiveCodes: string[] = [];
        for (const src of res.exchange_sources || []) {
          const upper = src.code.toUpperCase();
          if (activeCodes.has(upper) && !src.catalog_synced) {
            missingActiveCodes.push(upper);
          }
        }
        for (const ex of res.available_exchanges || []) {
          const upper = ex.code.toUpperCase();
          if (activeCodes.has(upper) && ex.total === 0 && !missingActiveCodes.includes(upper)) {
            missingActiveCodes.push(upper);
          }
        }
        const needsCounts = Boolean(res.warehouse_sources?.eodhd_configured) && missingActiveCodes.length > 0;
        if (needsCounts && !precountTriggeredRef.current && !isOffline) {
          precountTriggeredRef.current = true;
          ensureFinanceSyncCatalogCounts(missingActiveCodes)
            .then(updated => {
              if (!cancelled) applyStateResponse(updated);
            })
            .catch(() => {});
        }
      })
      .catch(err => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Impossible de charger les préférences de synchronisation.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [applyStateResponse, isOffline]);

  const loadMissingSummary = useCallback(async () => {
    setMissingLoading(true);
    setMissingError(null);
    try {
      const res = await fetchFinanceSyncMissingSummary();
      setMissingSummary(res);
    } catch (err) {
      setMissingError(err instanceof Error ? err.message : "Impossible de calculer les données manquantes.");
    } finally {
      setMissingLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchFinanceSyncMissingSummary()
      .then(res => {
        if (!cancelled) {
          setMissingSummary(res);
          setMissingError(null);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [usageRefreshKey]);

  // Suit l'avancement en direct pendant toute synchro (automatique ou ponctuelle)
  useEffect(() => {
    if (isOffline) return;
    let cancelled = false;
    const poll = () => {
      fetchFinanceSyncStatus()
        .then(status => {
          if (cancelled) return;
          setLiveProgress(prev => {
            if (prev?.is_running && !status.is_running) {
              setUsageRefreshKey(k => k + 1);
              if (status.last_message) {
                setSavedBanner(status.last_message);
              }
              fetchFinanceSyncPreferences()
                .then(res => {
                  if (cancelled) return;
                  applyStateResponse(res);
                  if (onSynced) onSynced();
                })
                .catch(() => {});
            }
            return status;
          });
        })
        .catch(() => {});
    };
    const intervalMs = isSyncActive ? 2000 : 12000;
    const timer = window.setInterval(poll, intervalMs);
    window.addEventListener("finance-sync-started", poll);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("finance-sync-started", poll);
    };
  }, [isSyncActive, applyStateResponse, onSynced, isOffline]);

  // Recherche dans le catalogue .INDX uniquement lorsque l'utilisateur ouvre "+ Ajouter un indice"
  useEffect(() => {
    if (!addIndexOpen) return;
    const q = indexSearch.trim();
    if (q.length < 2) {
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setEodhdIndxLoading(true);
      fetchEodhdIndxCatalog(q, 60, false)
        .then(res => {
          if (!cancelled) setEodhdIndxItems(res.items || []);
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setEodhdIndxLoading(false);
        });
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [addIndexOpen, indexSearch]);

  const visibleIndxItems = indexSearch.trim().length >= 2 ? eodhdIndxItems : [];

  async function persistPrefs(next: FinanceSyncPreferences) {
    setPrefs(next);
    setSaving(true);
    setSavedBanner(null);
    setError(null);
    try {
      const res = await updateFinanceSyncPreferences({
        enabled: next.enabled,
        principal_indices: next.principal_indices,
        major_indices_constituents: next.major_indices_constituents,
        screener_fundamentals: next.screener_fundamentals,
        screener_fundamentals_daily_cap: next.screener_fundamentals_daily_cap,
        screener_fundamentals_interval_days: next.screener_fundamentals_interval_days,
        indx_catalog: next.indx_catalog,
        index_codes: next.index_codes,
        watchlists: next.watchlists,
        commodities: Boolean(next.commodities),
        exchanges: next.exchanges,
        stock_price_exchanges: next.stock_price_exchanges || [],
        full_data_exchanges: next.full_data_exchanges,
        etf_exchanges: next.etf_exchanges || [],
        fundamentals_watchlists: next.fundamentals_watchlists ?? true,
        fundamentals_indices: next.fundamentals_indices ?? true,
        fundamentals_budget_pct: next.fundamentals_budget_pct,
        fundamentals_quota_safety_pct: next.fundamentals_quota_safety_pct,
        fundamentals_priority_order: next.fundamentals_priority_order,
      });
      applyStateResponse(res);
      setUsageRefreshKey(k => k + 1);
      setSavedBanner("Préférences enregistrées.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible d'enregistrer les réglages.");
    } finally {
      setSaving(false);
    }
  }

  function precountIfNeeded(code: string) {
    const upper = code.toUpperCase();
    if (!warehouseSources?.eodhd_configured) return;
    const src = exchangeSources.find(s => s.code.toUpperCase() === upper);
    const cat = exchanges.find(e => e.code.toUpperCase() === upper);
    if ((src && src.catalog_synced) || (cat && cat.total > 0)) return;
    ensureFinanceSyncCatalogCounts([upper])
      .then(updated => applyStateResponse(updated))
      .catch(() => {});
  }

  async function handleRefreshExchangesList() {
    if (refreshingCatalogList || saving || isSyncActive) return;
    setRefreshingCatalogList(true);
    setError(null);
    try {
      const updated = await fetchFinanceSyncPreferences(true);
      applyStateResponse(updated);
      setSavedBanner(
        `Liste officielle des places EODHD actualisée (${(updated.exchange_sources || []).length} bourses d'actions/ETFs).`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible d'actualiser la liste EODHD.");
    } finally {
      setRefreshingCatalogList(false);
    }
  }

  function toggleListCode(
    key: "index_codes" | "exchanges" | "stock_price_exchanges" | "etf_exchanges",
    code: string,
  ) {
    if (!prefs || saving || isSyncActive) return;
    const upper = code.toUpperCase();
    const current = prefs[key] || [];
    const adding = !current.includes(upper);
    const nextList = adding ? [...current, upper] : current.filter(c => c !== upper);
    if (key === "etf_exchanges") {
      setPinnedEtfCodes(prev => (prev.includes(upper) ? prev : [...prev, upper]));
    } else if (key === "exchanges") {
      setPinnedCatalogCodes(prev => (prev.includes(upper) ? prev : [...prev, upper]));
    }
    void persistPrefs({ ...prefs, [key]: nextList });
    if (adding) precountIfNeeded(upper);
  }

  function toggleStockDailyExchange(code: string) {
    if (!prefs || saving || isSyncActive) return;
    const upper = code.toUpperCase();
    setPinnedStockCodes(prev => (prev.includes(upper) ? prev : [...prev, upper]));
    const stockPrices = prefs.stock_price_exchanges || [];
    const fullData = prefs.full_data_exchanges || [];
    const isOn = stockPrices.includes(upper) || fullData.includes(upper);
    if (isOn) {
      void persistPrefs({
        ...prefs,
        stock_price_exchanges: stockPrices.filter(c => c !== upper),
        full_data_exchanges: fullData.filter(c => c !== upper),
      });
    } else {
      void persistPrefs({
        ...prefs,
        stock_price_exchanges: [...stockPrices, upper],
      });
      precountIfNeeded(upper);
    }
  }

  function removeStockExchangeRow(code: string) {
    if (!prefs || saving || isSyncActive) return;
    const upper = code.toUpperCase();
    setPinnedStockCodes(prev => prev.filter(c => c !== upper));
    const stockPrices = prefs.stock_price_exchanges || [];
    const fullData = prefs.full_data_exchanges || [];
    if (stockPrices.includes(upper) || fullData.includes(upper)) {
      void persistPrefs({
        ...prefs,
        stock_price_exchanges: stockPrices.filter(c => c !== upper),
        full_data_exchanges: fullData.filter(c => c !== upper),
      });
    }
  }

  function removeEtfExchangeRow(code: string) {
    if (!prefs || saving || isSyncActive) return;
    const upper = code.toUpperCase();
    setPinnedEtfCodes(prev => prev.filter(c => c !== upper));
    const etfs = prefs.etf_exchanges || [];
    if (etfs.includes(upper)) {
      void persistPrefs({
        ...prefs,
        etf_exchanges: etfs.filter(c => c !== upper),
      });
    }
  }

  function removeCatalogExchangeRow(code: string) {
    if (!prefs || saving || isSyncActive) return;
    const upper = code.toUpperCase();
    setPinnedCatalogCodes(prev => prev.filter(c => c !== upper));
    const cats = prefs.exchanges || [];
    if (cats.includes(upper)) {
      void persistPrefs({
        ...prefs,
        exchanges: cats.filter(c => c !== upper),
      });
    }
  }

  async function handleRunSource(kind: FinanceSyncSourceKind, code?: string) {
    if (isSyncActive || saving || busySourceKey) return;
    const key = `${kind}:${code || ""}`;
    setBusySourceKey(key);
    setError(null);
    setSavedBanner(null);
    try {
      const res = await runFinanceSyncSourceNow({
        kind,
        code: code || null,
        batch_size: 150,
        background: true,
      });
      applyStateResponse(res);
      if (res.started) {
        window.dispatchEvent(new Event("finance-sync-started"));
        setSavedBanner(`Chargement immédiat (${code || kind}) lancé en arrière-plan…`);
      } else if (res.already_running || res.summary?.skipped) {
        setSavedBanner("Une synchronisation est déjà en cours en arrière-plan.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Échec du chargement de la source.");
    } finally {
      setBusySourceKey(null);
    }
  }

  async function handleRunNow(forceRefresh = false) {
    if (isSyncActive || saving) return;
    setRunning(true);
    setError(null);
    setSavedBanner(null);
    try {
      const res = await runFinanceSyncNow(forceRefresh);
      applyStateResponse(res);
      const s = res.summary;
      if (s?.skipped && s.reason === "already_running") {
        setSavedBanner("Une synchronisation est déjà en cours en arrière-plan.");
      } else if (res.started) {
        window.dispatchEvent(new Event("finance-sync-started"));
        setSavedBanner("Synchronisation lancée en arrière-plan — elle continue même si vous changez d'onglet.");
      } else {
        setSavedBanner("Synchronisation terminée.");
        setUsageRefreshKey(k => k + 1);
        if (onSynced) onSynced();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Échec de la synchronisation immédiate.");
    } finally {
      setRunning(false);
    }
  }

  async function handleUpgradeWarehouse(forceAllFundamentals: boolean) {
    if (isSyncActive || saving) return;
    setRunning(true);
    setError(null);
    setSavedBanner(null);
    try {
      const res = await upgradeFinanceWarehouseToEodhd({
        include_bars: true,
        include_fundamentals: true,
        force_all_fundamentals: forceAllFundamentals,
        max_fundamentals: 250,
        max_bars: 600,
      });
      applyStateResponse(res);
      const s = res.summary;
      if (s?.skipped && s.reason === "already_running") {
        setSavedBanner("Une synchronisation est déjà en cours en arrière-plan.");
      } else if (s?.skipped && s.reason === "eodhd_key_missing") {
        setError("Clé API EODHD (EOD_HISTORICAL_DATA_KEY) non configurée.");
      } else if (res.started) {
        window.dispatchEvent(new Event("finance-sync-started"));
        setSavedBanner("Migration / actualisation EODHD lancée en arrière-plan…");
      } else {
        setSavedBanner("Mise à jour EODHD terminée.");
        setUsageRefreshKey(k => k + 1);
        if (onSynced) onSynced();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Échec de la mise à jour EODHD.");
    } finally {
      setRunning(false);
    }
  }

  async function handleRebuildScreener() {
    if (isSyncActive || saving) return;
    setRunning(true);
    setError(null);
    setSavedBanner(null);
    try {
      const res = await rebuildFinanceScreener({ background: true });
      if (res.started) {
        if (res.progress) {
          setLiveProgress(res.progress);
        }
        window.dispatchEvent(new Event("finance-sync-started"));
        setSavedBanner(
          "Réindexation locale du Screener lancée en arrière-plan (0 crédit) — suivez l'avancement dans le Journal en direct.",
        );
      } else if (res.already_running || res.summary?.skipped) {
        setSavedBanner("Une synchronisation est déjà en cours en arrière-plan.");
      } else {
        const refreshed = await fetchFinanceSyncPreferences();
        applyStateResponse(refreshed);
        setSavedBanner(`Screener local réindexé (0 call) : ${res.indexed_count ?? 0} valeur(s) analysée(s).`);
        if (onSynced) onSynced();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Échec de réindexation locale du Screener.");
    } finally {
      setRunning(false);
    }
  }

  async function handleLaunchLoadAllMissing(opts: {
    include_catalogs: boolean;
    include_bars: boolean;
    include_fundamentals: boolean;
  }) {
    if (isSyncActive || saving || launchingMissing) return;
    setLaunchingMissing(true);
    setError(null);
    setSavedBanner(null);
    try {
      const res = await runFinanceLoadAllMissing({ ...opts, background: true });
      applyStateResponse(res);
      if (res.started) {
        setMissingDrawerOpen(false);
        window.dispatchEvent(new Event("finance-sync-started"));
        setSavedBanner(
          "Chargement complet des données manquantes lancé en arrière-plan — il continue même si vous changez d'onglet.",
        );
      } else if (res.already_running || res.summary?.skipped) {
        setSavedBanner("Une synchronisation est déjà en cours en arrière-plan.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Échec du lancement du chargement complet.");
    } finally {
      setLaunchingMissing(false);
    }
  }

  async function handleStopSync() {
    if (stopping || !isSyncActive) return;
    setStopping(true);
    setError(null);
    try {
      const res = await stopFinanceSyncNow();
      if (res.progress) setLiveProgress(res.progress);
      setSavedBanner(
        res.stopped ? "Synchronisation arrêtée proprement à votre demande." : "Aucune tâche active à arrêter.",
      );
      setUsageRefreshKey(k => k + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible d'arrêter la synchronisation.");
    } finally {
      setStopping(false);
    }
  }

  const totalWatchlistStocks = useMemo(
    () => watchlists.reduce((acc, wl) => acc + (wl.items_count || 0), 0),
    [watchlists],
  );

  const majorStats = useMemo(() => {
    const majors = indices.filter(i => i.tier === "major");
    return {
      count: majors.length || 9,
      totalStocks: majors.reduce((acc, i) => acc + (i.constituents_count || 0), 0),
      loadedStocks: majors.reduce((acc, i) => acc + (i.loaded_count || 0), 0),
    };
  }, [indices]);

  const selectedIndicesStocksCount = useMemo(() => {
    if (!prefs) return 0;
    const seen = new Set<string>();
    let sum = 0;
    for (const idx of indices) {
      const c = idx.code.toUpperCase();
      const active = (prefs.major_indices_constituents && idx.tier === "major") || prefs.index_codes.includes(c);
      if (active && !seen.has(c)) {
        seen.add(c);
        sum += idx.constituents_count || 0;
      }
    }
    return sum;
  }, [indices, prefs]);

  const extraIndexRows = useMemo(() => {
    if (!prefs) return [];
    const majorSet = new Set(indices.filter(i => i.tier === "major").map(i => i.code.toUpperCase()));
    const byCode = new Map(indices.map(i => [i.code.toUpperCase(), i]));
    return (prefs.index_codes || [])
      .map(c => c.toUpperCase())
      .filter(c => !(prefs.major_indices_constituents && majorSet.has(c)))
      .map(c => {
        const known = byCode.get(c);
        return {
          code: c,
          name: known?.name || c.replace(".INDX", ""),
          flag: known?.flag || "📊",
          count: known?.constituents_count || 0,
          loadedCount: known?.loaded_count || 0,
        };
      });
  }, [indices, prefs]);

  const indexAddCandidates = useMemo(() => {
    if (!prefs) return [];
    const needle = indexSearch.trim().toLowerCase();
    const majorSet = new Set(indices.filter(i => i.tier === "major").map(i => i.code.toUpperCase()));
    const selectedSet = new Set((prefs.index_codes || []).map(c => c.toUpperCase()));
    return indices.filter(idx => {
      const c = idx.code.toUpperCase();
      if (selectedSet.has(c) || (prefs.major_indices_constituents && majorSet.has(c))) return false;
      if (!needle) return true;
      return `${idx.code} ${idx.name} ${idx.region}`.toLowerCase().includes(needle);
    });
  }, [indices, indexSearch, prefs]);

  const exchangeSourceByCode = useMemo(() => {
    const m = new Map<string, FinanceExchangeSourceStatus>();
    for (const s of exchangeSources) m.set(s.code.toUpperCase(), s);
    return m;
  }, [exchangeSources]);

  const visibleStockExchanges = useMemo(() => {
    const visible = new Set(CORE_EXCHANGES);
    for (const c of prefs?.stock_price_exchanges || []) visible.add(c.toUpperCase());
    for (const c of prefs?.full_data_exchanges || []) visible.add(c.toUpperCase());
    for (const c of pinnedStockCodes) visible.add(c.toUpperCase());
    for (const s of exchangeSources) {
      if (s.stocks_with_bars > 0 || s.stocks_with_fundamentals > 0 || s.stocks_in_screener > 0) {
        visible.add(s.code.toUpperCase());
      }
    }
    return Array.from(visible).map(
      code =>
        exchangeSourceByCode.get(code) || {
          code,
          label: code,
          country: "",
          flag: "🌐",
          currency: "",
          catalog_synced: false,
          synced_at: null,
          stocks_total: 0,
          stocks_in_screener: 0,
          stocks_with_bars: 0,
          stocks_with_fundamentals: 0,
          etf_total: 0,
          etf_in_screener: 0,
          etf_with_bars: 0,
        },
    );
  }, [exchangeSourceByCode, exchangeSources, pinnedStockCodes, prefs]);

  const visibleEtfExchanges = useMemo(() => {
    const visible = new Set(CORE_EXCHANGES);
    for (const c of prefs?.etf_exchanges || []) visible.add(c.toUpperCase());
    for (const c of pinnedEtfCodes) visible.add(c.toUpperCase());
    for (const s of exchangeSources) {
      if (s.etf_in_screener > 0 || s.etf_with_bars > 0) visible.add(s.code.toUpperCase());
    }
    return Array.from(visible).map(
      code =>
        exchangeSourceByCode.get(code) || {
          code,
          label: code,
          country: "",
          flag: "🌐",
          currency: "",
          catalog_synced: false,
          synced_at: null,
          stocks_total: 0,
          stocks_in_screener: 0,
          stocks_with_bars: 0,
          stocks_with_fundamentals: 0,
          etf_total: 0,
          etf_in_screener: 0,
          etf_with_bars: 0,
        },
    );
  }, [exchangeSourceByCode, exchangeSources, pinnedEtfCodes, prefs]);

  const stockPickerItems = useMemo<ExchangePickerItem[]>(() => {
    const shown = new Set(visibleStockExchanges.map(s => s.code));
    return exchangeSources
      .filter(s => !shown.has(s.code))
      .map(s => {
        const countLabel = s.catalog_synced
          ? `${s.stocks_total.toLocaleString("fr-FR")} actions`
          : s.stocks_total > 0
            ? `≈ ${s.stocks_total.toLocaleString("fr-FR")} actions`
            : "Catalogue EODHD";
        return {
          code: s.code,
          label: s.label,
          country: s.country,
          flag: s.flag,
          currency: s.currency,
          marketZone: s.market_zone,
          operatingMic: s.operating_mic,
          searchTerms: s.search_terms,
          countLabel,
        };
      });
  }, [exchangeSources, visibleStockExchanges]);

  const etfPickerItems = useMemo<ExchangePickerItem[]>(() => {
    const shown = new Set(visibleEtfExchanges.map(s => s.code));
    return exchangeSources
      .filter(s => !shown.has(s.code))
      .map(s => {
        const countLabel = s.catalog_synced
          ? `${s.etf_total.toLocaleString("fr-FR")} ETFs`
          : s.etf_total > 0
            ? `≈ ${s.etf_total.toLocaleString("fr-FR")} ETFs`
            : "Catalogue EODHD";
        return {
          code: s.code,
          label: s.label,
          country: s.country,
          flag: s.flag,
          currency: s.currency,
          marketZone: s.market_zone,
          operatingMic: s.operating_mic,
          searchTerms: s.search_terms,
          countLabel,
        };
      });
  }, [exchangeSources, visibleEtfExchanges]);

  const catalogRows = useMemo(() => {
    const exchByCode = new Map(exchanges.map(e => [e.code.toUpperCase(), e]));
    const codes = Array.from(
      new Set([
        ...DEFAULT_CATALOG_CODES,
        ...(prefs?.exchanges || []).map(c => c.toUpperCase()),
        ...pinnedCatalogCodes.map(c => c.toUpperCase()),
      ]),
    );
    return codes.map(code => {
      const info = exchByCode.get(code);
      const total = info?.total || 0;
      const estimatedTotal = info?.estimated_total || 0;
      const countLabel =
        total > 0
          ? total.toLocaleString("fr-FR")
          : estimatedTotal > 0
            ? `≈ ${estimatedTotal.toLocaleString("fr-FR")}`
            : null;
      return {
        code,
        flag: info?.flag || "",
        label: info?.label || (code === "EUFUND" ? "Fonds Européens OPCVM" : code === "CC" ? "Cryptomonnaies" : code),
        total,
        countLabel,
      };
    });
  }, [exchanges, pinnedCatalogCodes, prefs?.exchanges]);

  const catalogPickerItems = useMemo<ExchangePickerItem[]>(() => {
    const shown = new Set(catalogRows.map(c => c.code.toUpperCase()));
    return exchanges
      .filter(e => !shown.has(e.code.toUpperCase()) && e.code.toUpperCase() !== "ALL" && e.code.toUpperCase() !== "INDX")
      .map(e => ({
        code: e.code.toUpperCase(),
        label: e.label,
        country: e.country,
        flag: e.flag || "🌐",
        currency: e.currency,
        marketZone: e.market_zone,
        operatingMic: e.operating_mic,
        searchTerms: `${e.search_terms || ""} ${e.description || ""}`,
        countLabel:
          e.total > 0
            ? `${e.total.toLocaleString("fr-FR")} titres`
            : e.estimated_total && e.estimated_total > 0
              ? `≈ ${e.estimated_total.toLocaleString("fr-FR")} titres`
              : "Liste EODHD",
      }));
  }, [catalogRows, exchanges]);

  const disabledAll = saving || isSyncActive;

  return (
    <section className={styles.root} aria-label="Données et synchronisation boursière">
      {/* En-tête global */}
      <div className={styles.headerCard}>
        <div className={styles.headerTop}>
          <div className={styles.titleRow}>
            <span className={styles.titleIcon}>
              <CalendarClock size={18} />
            </span>
            <div className={styles.titleText}>
              <h3>Données, Synchronisation &amp; Sécurité</h3>
              <p className={styles.subtitle}>
                Pilotez vos sources de données boursières et protégez tout votre espace Finance (sauvegardes
                SHA-256, export `.zip`, intégrité SQLite et restauration).
                {prefs?.last_run_at
                  ? ` · Dernière synchro : ${new Date(prefs.last_run_at).toLocaleString("fr-FR", {
                      day: "2-digit",
                      month: "2-digit",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}`
                  : ""}
              </p>
            </div>
          </div>

          <div className={styles.headerActions}>
            {prefs && (
              <button
                type="button"
                role="switch"
                aria-checked={prefs.enabled}
                className={`${styles.switchBtn} ${prefs.enabled ? styles.switchBtnOn : ""}`}
                disabled={disabledAll}
                onClick={() => void persistPrefs({ ...prefs, enabled: !prefs.enabled })}
                title="Activer ou mettre en pause la synchronisation automatique quotidienne en arrière-plan"
              >
                <span className={styles.switchTrack}>
                  <span className={styles.switchThumb} />
                </span>
                <span>{prefs.enabled ? "Auto 24h : Activée" : "Auto 24h : En pause"}</span>
              </button>
            )}
            <button
              type="button"
              className={styles.loadBtn}
              disabled={loading || disabledAll || isOffline}
              onClick={() => {
                const nextOpen = !missingDrawerOpen;
                setMissingDrawerOpen(nextOpen);
                if (nextOpen) void loadMissingSummary();
              }}
              title={
                isOffline
                  ? OFFLINE_DISABLED_REASON
                  : "Afficher tout ce qui manque (catalogues, cours EOD, fondamentaux) et tout charger en une seule fois"
              }
            >
              <DownloadCloud size={13} />
              <span>Tout charger ce qui manque</span>
              {missingSummary && missingSummary.total_missing_items > 0 && (
                <span className={styles.countPill}>{missingSummary.total_missing_items.toLocaleString("fr-FR")}</span>
              )}
            </button>
            <button
              type="button"
              className={styles.primaryBtn}
              disabled={loading || disabledAll || isOffline}
              onClick={() => void handleRunNow(false)}
              title={isOffline ? OFFLINE_DISABLED_REASON : "Exécuter maintenant la synchronisation complète selon vos réglages ci-dessous"}
            >
              {isSyncActive ? <LoaderCircle size={13} className="spin" /> : <Play size={13} />}
              <span>{isSyncActive ? "En cours…" : "Tout synchroniser maintenant"}</span>
            </button>
            <button
              type="button"
              className={styles.ghostBtn}
              disabled={loading || disabledAll || isOffline}
              onClick={() => void handleRunNow(true)}
              title={isOffline ? OFFLINE_DISABLED_REASON : "Forcer le re-téléchargement réseau même pour les valeurs déjà en cache aujourd'hui"}
            >
              <RefreshCw size={12} className={isSyncActive ? "spin" : ""} />
              <span>Forcer</span>
            </button>
            {onOpenSyncMonitor && (
              <button
                type="button"
                className={styles.ghostBtn}
                onClick={onOpenSyncMonitor}
                title="Ouvrir la fenêtre détaillée du journal de synchronisation en direct"
              >
                <Activity size={13} />
                <span>Journal en direct</span>
              </button>
            )}
            {onClose && (
              <button type="button" className={styles.ghostBtn} onClick={onClose} aria-label="Fermer">
                <X size={13} />
              </button>
            )}
          </div>
        </div>

        {error && <div className="finance-modal-error">⚠️ {error}</div>}
        {isSyncActive && (
          <div className="finance-sync-progress-box" role="status" aria-live="polite">
            <div className="finance-sync-progress-head">
              <span className="finance-sync-progress-title">
                <LoaderCircle size={14} className="spin" />
                <strong>
                  {liveProgress?.trigger === "auto" ? "Synchronisation automatique en cours" : "Synchronisation en cours"}
                </strong>
                <span>· {liveProgress?.current_label || "Traitement des données…"}</span>
              </span>
              <span className="finance-sync-progress-pct" style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                {liveProgress?.total_steps ? `${liveProgress.percent}%` : ""}
                {onOpenSyncMonitor && (
                  <button
                    type="button"
                    className={styles.ghostBtn}
                    onClick={onOpenSyncMonitor}
                    title="Voir tous les détails et événements en direct de la synchronisation"
                  >
                    <Activity size={12} />
                    <span>Détails</span>
                  </button>
                )}
                <button
                  type="button"
                  className={styles.stopBtn}
                  disabled={stopping}
                  onClick={() => void handleStopSync()}
                  title="Arrêter proprement la synchronisation en cours sans perdre les données déjà enregistrées"
                >
                  {stopping ? <LoaderCircle size={11} className="spin" /> : <Square size={10} />}
                  <span>{stopping ? "Arrêt…" : "Arrêter"}</span>
                </button>
              </span>
            </div>
            <div className="finance-sync-progress-track">
              <div
                className="finance-sync-progress-fill"
                style={{ width: `${Math.max(8, liveProgress?.percent || 12)}%` }}
              />
            </div>
          </div>
        )}
        {missingDrawerOpen && (
          <FinanceSyncMissingDrawer
            summary={missingSummary}
            loading={missingLoading}
            error={missingError}
            disabled={disabledAll}
            launching={launchingMissing}
            onRefresh={() => void loadMissingSummary()}
            onLaunch={opts => void handleLaunchLoadAllMissing(opts)}
            onClose={() => setMissingDrawerOpen(false)}
          />
        )}
        {savedBanner && (
          <div className="finance-index-import-banner">
            <Check size={13} style={{ display: "inline", verticalAlign: "-2px", marginRight: 5 }} />
            {savedBanner}
          </div>
        )}

        <div
          role="tablist"
          aria-label="Sections Données et Sécurité"
          style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}
        >
          <button
            type="button"
            role="tab"
            aria-selected={sectionTab === "essential"}
            className={sectionTab === "essential" ? styles.primaryBtn : styles.ghostBtn}
            onClick={() => setSectionTab("essential")}
          >
            <TrendingUp size={13} />
            <span>Essentiel</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={sectionTab === "markets"}
            className={sectionTab === "markets" ? styles.primaryBtn : styles.ghostBtn}
            onClick={() => setSectionTab("markets")}
          >
            <Database size={13} />
            <span>Bourses &amp; Fonds EU</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={sectionTab === "quota"}
            className={sectionTab === "quota" ? styles.primaryBtn : styles.ghostBtn}
            onClick={() => setSectionTab("quota")}
          >
            <CalendarClock size={13} />
            <span>Quota &amp; Maintenance</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={sectionTab === "backups"}
            className={sectionTab === "backups" ? styles.primaryBtn : styles.ghostBtn}
            onClick={() => setSectionTab("backups")}
          >
            <ShieldCheck size={13} />
            <span>Sauvegardes &amp; Intégrité</span>
          </button>
        </div>
      </div>

      {sectionTab === "backups" ? (
        <FinanceBackupsPanel onRestored={onSynced} />
      ) : loading && !prefs ? (
        <div className="finance-index-drawer-loading">
          <LoaderCircle size={18} className="spin text-emerald" />
          <span>Chargement de vos sources de données…</span>
        </div>
      ) : prefs ? (
        <>
          {sectionTab === "essential" && (
            <>
              {/* Suivi & Indices essentiels */}
              <section className={styles.card} aria-label="Mes suivis, indices et matières premières">
                <div className={styles.cardHead}>
                  <div className={styles.titleRow}>
                    <span className={styles.titleIcon}>
                      <TrendingUp size={17} />
                    </span>
                    <div className={styles.titleText}>
                      <h3>Mes suivis, Indices &amp; Matières premières</h3>
                      <p className={styles.subtitle}>
                        Sources prioritaires mises à jour chaque nuit (ou en 1 clic via <strong>Charger tout de suite</strong>).
                      </p>
                    </div>
                  </div>
                </div>

            {/* Suivi & Indices */}
            <div className={styles.sectionGroup}>
              <div className={styles.groupHeader}>
                <span className={styles.groupTitle}>Mes suivis &amp; Indices</span>
                <button
                  type="button"
                  className={styles.ghostBtn}
                  disabled={disabledAll}
                  onClick={() => setAddIndexOpen(v => !v)}
                >
                  <Plus size={12} />
                  <span>{addIndexOpen ? "Fermer" : "Ajouter un indice"}</span>
                </button>
              </div>

              <div className={styles.sourceList}>
                <SyncSourceRow
                  title="Mes listes de suivi"
                  badges={[
                    { text: "Watchlists", variant: "code" },
                    { text: `${totalWatchlistStocks.toLocaleString("fr-FR")} titres`, variant: "info" },
                  ]}
                  meta={
                    watchlists.length > 0
                      ? `${totalWatchlistStocks.toLocaleString("fr-FR")} titre${totalWatchlistStocks > 1 ? "s" : ""} dans ${watchlists.length} liste${watchlists.length > 1 ? "s" : ""}`
                      : "0 titre · aucune liste de suivi créée"
                  }
                  dailyEnabled={prefs.watchlists}
                  onToggleDaily={() => void persistPrefs({ ...prefs, watchlists: !prefs.watchlists })}
                  onLoadNow={() => void handleRunSource("watchlists")}
                  loadingThis={busySourceKey === "watchlists:"}
                  disabled={disabledAll}
                />

                <SyncSourceRow
                  title="Grands indices mondiaux"
                  badges={[
                    { text: `${majorStats.count} indices`, variant: "code" },
                    { text: `${majorStats.totalStocks.toLocaleString("fr-FR")} actions`, variant: "info" },
                  ]}
                  meta={`${majorStats.loadedStocks.toLocaleString("fr-FR")} / ${majorStats.totalStocks.toLocaleString("fr-FR")} actions avec cours en base (CAC 40, S&P 500, Nasdaq 100, Euro Stoxx 50, DAX…)`}
                  dailyEnabled={prefs.major_indices_constituents}
                  onToggleDaily={() =>
                    void persistPrefs({
                      ...prefs,
                      major_indices_constituents: !prefs.major_indices_constituents,
                      principal_indices: !prefs.major_indices_constituents,
                    })
                  }
                  onLoadNow={() => void handleRunSource("major_indices")}
                  loadingThis={busySourceKey === "major_indices:"}
                  disabled={disabledAll}
                />

                <SyncSourceRow
                  title="Matières premières (Or, Argent, Platine, Brent, WTI, Gaz, Cuivre…)"
                  badges={[
                    { text: "FOREX + ETF", variant: "code" },
                    { text: `${commoditiesSummary?.total ?? 12} matières`, variant: "info" },
                  ]}
                  meta={`${(commoditiesSummary?.loaded_count ?? 0).toLocaleString("fr-FR")} / ${(commoditiesSummary?.total ?? 12).toLocaleString("fr-FR")} historiques EOD en base (XAUUSD.FOREX, XAUEUR.FOREX, XAGUSD.FOREX, XBRUSD.FOREX, USO.US…)`}
                  dailyEnabled={Boolean(prefs.commodities)}
                  onToggleDaily={() => void persistPrefs({ ...prefs, commodities: !prefs.commodities })}
                  onLoadNow={() => void handleRunSource("commodities")}
                  loadingThis={busySourceKey === "commodities:"}
                  disabled={disabledAll}
                />

                {extraIndexRows.map(idx => (
                  <SyncSourceRow
                    key={idx.code}
                    title={`${idx.flag} ${idx.name}`}
                    badges={[
                      { text: idx.code, variant: "code" },
                      {
                        text: idx.count > 0 ? `${idx.count.toLocaleString("fr-FR")} actions` : "EODHD .INDX",
                        variant: "info",
                      },
                    ]}
                    meta={
                      idx.count > 0
                        ? `${idx.loadedCount.toLocaleString("fr-FR")} / ${idx.count.toLocaleString("fr-FR")} actions avec cours`
                        : "Composition d'indice EODHD (taille connue après premier chargement)"
                    }
                    dailyEnabled={true}
                    onToggleDaily={() => toggleListCode("index_codes", idx.code)}
                    onLoadNow={() => void handleRunSource("index", idx.code)}
                    loadingThis={busySourceKey === `index:${idx.code}`}
                    disabled={disabledAll}
                    onRemove={() => toggleListCode("index_codes", idx.code)}
                    removeLabel={`Retirer l'indice ${idx.name}`}
                  />
                ))}
              </div>

              {addIndexOpen && (
                <div className={styles.addDrawer}>
                  <div className={styles.addForm}>
                    <Search size={13} style={{ opacity: 0.65 }} />
                    <input
                      type="text"
                      className={styles.input}
                      value={indexSearch}
                      onChange={e => setIndexSearch(e.target.value)}
                      placeholder="Rechercher un indice (SBF 120, Russell 2000, MSCI, DAX…)"
                    />
                  </div>
                  <div className={styles.chipGrid}>
                    {indexAddCandidates.slice(0, 24).map(idx => (
                      <button
                        key={idx.code}
                        type="button"
                        className={styles.chip}
                        disabled={disabledAll}
                        onClick={() => toggleListCode("index_codes", idx.code)}
                      >
                        <Plus size={11} />
                        <span>
                          {idx.flag} {idx.name} ({idx.constituents_count.toLocaleString("fr-FR")} actions)
                        </span>
                      </button>
                    ))}
                    {eodhdIndxLoading && <small>Recherche dans le catalogue EODHD .INDX…</small>}
                    {visibleIndxItems.slice(0, 20).map(item => (
                      <button
                        key={item.eod_ticker}
                        type="button"
                        className={styles.chip}
                        disabled={disabledAll}
                        onClick={() => toggleListCode("index_codes", item.eod_ticker)}
                      >
                        <Plus size={11} />
                        <span>
                          {item.name} ({item.eod_ticker})
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </section>

              {/* Plan Données Fondamentales */}
              <FinanceFundamentalsPlanCard
                prefs={prefs}
                exchangeSources={exchangeSources}
                watchlistStocksCount={totalWatchlistStocks}
                selectedIndicesStocksCount={selectedIndicesStocksCount}
                disabled={disabledAll || isOffline}
                refreshingList={refreshingCatalogList}
                refreshKey={usageRefreshKey}
                onChangePrefs={next => void persistPrefs(next)}
                onRefreshList={() => void handleRefreshExchangesList()}
              />
            </>
          )}

          {sectionTab === "markets" && (
            <>
              <FinanceEufundBulkCard
                disabled={disabledAll}
                refreshKey={usageRefreshKey}
                onLaunched={(stateRes, msg) => {
                  applyStateResponse(stateRes);
                  setRunning(true);
                  setSavedBanner(msg);
                }}
              />

              <section className={styles.card} aria-label="Bourses Actions, ETFs et Catalogues EODHD">
                <div className={styles.cardHead}>
                  <div className={styles.titleRow}>
                    <span className={styles.titleIcon}>
                      <Database size={17} />
                    </span>
                    <div className={styles.titleText}>
                      <h3>Bourses Actions, ETFs &amp; Catalogues EODHD</h3>
                      <p className={styles.subtitle}>
                        Choisissez les places boursières à maintenir à jour ou chargez un catalogue de recherche (1 crédit).
                      </p>
                    </div>
                  </div>
                </div>

            {/* Actions par Bourse */}
            <div className={styles.sectionGroup}>
              <div className={styles.groupHeader}>
                <span className={styles.groupTitle}>Actions par bourse (cours &amp; indicateurs 4 unités)</span>
                <button
                  type="button"
                  className={styles.ghostBtn}
                  disabled={disabledAll}
                  onClick={() => setAddStockExchOpen(v => !v)}
                >
                  <Plus size={12} />
                  <span>
                    {addStockExchOpen
                      ? "Fermer"
                      : `Ajouter une bourse d'actions (${stockPickerItems.length})`}
                  </span>
                </button>
              </div>

              <div className={styles.sourceList}>
                {visibleStockExchanges.map(src => {
                  const hasDaily =
                    (prefs.stock_price_exchanges || []).includes(src.code) ||
                    (prefs.full_data_exchanges || []).includes(src.code);
                  const hasFund = (prefs.full_data_exchanges || []).includes(src.code);
                  const hasKnownTotal = src.catalog_synced || src.stocks_total > 0;
                  const prefix = src.counts_estimated && src.stocks_total > 0 ? "≈ " : "";
                  const totalTxt = hasKnownTotal ? `${prefix}${src.stocks_total.toLocaleString("fr-FR")}` : null;
                  const meta = totalTxt
                    ? `${src.stocks_with_bars.toLocaleString("fr-FR")} / ${totalTxt} actions avec cours${
                        src.catalog_synced
                          ? ` · ${src.stocks_in_screener.toLocaleString("fr-FR")} au Screener`
                          : " (catalogue non chargé)"
                      }`
                    : `${src.stocks_with_bars.toLocaleString("fr-FR")} action(s) chargée(s) · cliquez sur « Charger tout de suite » pour synchroniser ${src.code}`;
                  const canRemove =
                    !CORE_EXCHANGE_SET.has(src.code) &&
                    src.stocks_with_bars === 0 &&
                    src.stocks_with_fundamentals === 0 &&
                    src.stocks_in_screener === 0;
                  return (
                    <SyncSourceRow
                      key={`stk-${src.code}`}
                      title={`${src.flag} Actions ${src.label}`}
                      badges={[
                        { text: src.code, variant: "code" },
                        ...(src.currency ? [{ text: src.currency, variant: "code" as const }] : []),
                        { text: totalTxt ? `${totalTxt} actions` : "Catalogue EODHD", variant: "info" },
                        ...(hasFund ? [{ text: "+ Fondamentaux", variant: "info" as const }] : []),
                      ]}
                      meta={meta}
                      dailyEnabled={hasDaily}
                      onToggleDaily={() => toggleStockDailyExchange(src.code)}
                      onLoadNow={() => void handleRunSource("stocks_exchange", src.code)}
                      loadingThis={busySourceKey === `stocks_exchange:${src.code}`}
                      disabled={disabledAll}
                      onRemove={canRemove ? () => removeStockExchangeRow(src.code) : undefined}
                      removeLabel={`Retirer Actions ${src.label}`}
                    />
                  );
                })}
              </div>

              {addStockExchOpen && (
                <FinanceExchangePicker
                  items={stockPickerItems}
                  mode="add"
                  allowZoneFilter={true}
                  disabled={disabledAll}
                  refreshingList={refreshingCatalogList}
                  onSelectCode={code => toggleStockDailyExchange(code)}
                  onLoadCodeNow={code => {
                    setPinnedStockCodes(prev => (prev.includes(code) ? prev : [...prev, code]));
                    void handleRunSource("stocks_exchange", code);
                  }}
                  onRefreshList={() => void handleRefreshExchangesList()}
                  onClose={() => setAddStockExchOpen(false)}
                />
              )}
            </div>

            {/* ETFs par Bourse */}
            <div className={styles.sectionGroup}>
              <div className={styles.groupHeader}>
                <span className={styles.groupTitle}>ETFs par bourse (cours &amp; technique 4 unités — sans fondamentaux)</span>
                <button
                  type="button"
                  className={styles.ghostBtn}
                  disabled={disabledAll}
                  onClick={() => setAddEtfExchOpen(v => !v)}
                >
                  <Plus size={12} />
                  <span>
                    {addEtfExchOpen
                      ? "Fermer"
                      : `Ajouter une bourse d'ETFs (${etfPickerItems.length})`}
                  </span>
                </button>
              </div>

              <div className={styles.sourceList}>
                {visibleEtfExchanges.map(src => {
                  const hasDaily = (prefs.etf_exchanges || []).includes(src.code);
                  const hasKnownTotal = src.catalog_synced || src.etf_total > 0;
                  const prefix = src.counts_estimated && src.etf_total > 0 ? "≈ " : "";
                  const totalTxt = hasKnownTotal ? `${prefix}${src.etf_total.toLocaleString("fr-FR")}` : null;
                  const meta = totalTxt
                    ? `${src.etf_with_bars.toLocaleString("fr-FR")} / ${totalTxt} ETFs avec cours${
                        src.catalog_synced
                          ? ` · ${src.etf_in_screener.toLocaleString("fr-FR")} au Screener`
                          : " (catalogue non chargé)"
                      }`
                    : `${src.etf_with_bars.toLocaleString("fr-FR")} ETF chargé(s) · cliquez sur « Charger tout de suite » pour synchroniser ${src.code}`;
                  const canRemove =
                    !CORE_EXCHANGE_SET.has(src.code) && src.etf_in_screener === 0 && src.etf_with_bars === 0;
                  return (
                    <SyncSourceRow
                      key={`etf-${src.code}`}
                      title={`${src.flag} ETF ${src.label}`}
                      badges={[
                        { text: "ETF", variant: "type" },
                        { text: src.code, variant: "code" },
                        ...(src.currency ? [{ text: src.currency, variant: "code" as const }] : []),
                        { text: totalTxt ? `${totalTxt} ETFs` : "Catalogue EODHD", variant: "info" },
                      ]}
                      meta={meta}
                      dailyEnabled={hasDaily}
                      onToggleDaily={() => toggleListCode("etf_exchanges", src.code)}
                      onLoadNow={() => void handleRunSource("etf_exchange", src.code)}
                      loadingThis={busySourceKey === `etf_exchange:${src.code}`}
                      disabled={disabledAll}
                      onRemove={canRemove ? () => removeEtfExchangeRow(src.code) : undefined}
                      removeLabel={`Retirer ETF ${src.label}`}
                    />
                  );
                })}
              </div>

              {addEtfExchOpen && (
                <FinanceExchangePicker
                  items={etfPickerItems}
                  mode="add"
                  allowZoneFilter={true}
                  disabled={disabledAll}
                  refreshingList={refreshingCatalogList}
                  onSelectCode={code => toggleListCode("etf_exchanges", code)}
                  onLoadCodeNow={code => {
                    setPinnedEtfCodes(prev => (prev.includes(code) ? prev : [...prev, code]));
                    void handleRunSource("etf_exchange", code);
                  }}
                  onRefreshList={() => void handleRefreshExchangesList()}
                  onClose={() => setAddEtfExchOpen(false)}
                />
              )}
            </div>

            {/* Fonds OPCVM & Catalogues de recherche */}
            <div className={styles.sectionGroup}>
              <div className={styles.groupHeader}>
                <span className={styles.groupTitle}>Fonds OPCVM, Devises, Obligations &amp; Catalogues de recherche</span>
                <button
                  type="button"
                  className={styles.ghostBtn}
                  disabled={disabledAll}
                  onClick={() => setAddCatalogExchOpen(v => !v)}
                >
                  <Plus size={12} />
                  <span>
                    {addCatalogExchOpen
                      ? "Fermer"
                      : `Ajouter un catalogue EODHD (${catalogPickerItems.length})`}
                  </span>
                </button>
              </div>
              <div className={styles.sourceList}>
                {catalogRows.map(cat => {
                  const canRemove = !DEFAULT_CATALOG_SET.has(cat.code) && cat.total === 0;
                  return (
                    <SyncSourceRow
                      key={`cat-${cat.code}`}
                      title={cat.flag ? `${cat.flag} ${cat.label}` : cat.label}
                      badges={[
                        { text: cat.code, variant: "code" },
                        { text: cat.countLabel ? `${cat.countLabel} titres` : "Liste EODHD", variant: "info" },
                      ]}
                      meta={
                        cat.total > 0
                          ? `${cat.total.toLocaleString("fr-FR")} instruments référencés pour la recherche locale`
                          : cat.countLabel
                            ? `${cat.countLabel} instruments dans la liste · non chargée`
                            : "Catalogue EODHD non chargé · cliquez sur « Charger tout de suite »"
                      }
                      dailyEnabled={prefs.exchanges.includes(cat.code)}
                      onToggleDaily={() => toggleListCode("exchanges", cat.code)}
                      onLoadNow={() => void handleRunSource("catalog_exchange", cat.code)}
                      loadingThis={busySourceKey === `catalog_exchange:${cat.code}`}
                      disabled={disabledAll}
                      onRemove={canRemove ? () => removeCatalogExchangeRow(cat.code) : undefined}
                      removeLabel={`Retirer le catalogue ${cat.label}`}
                    />
                  );
                })}
              </div>

              {addCatalogExchOpen && (
                <FinanceExchangePicker
                  items={catalogPickerItems}
                  mode="add"
                  allowZoneFilter={true}
                  placeholder="Rechercher un catalogue EODHD (FOREX, GBOND, MONEY, EUFUND, CC, ou toute place boursière)…"
                  disabled={disabledAll}
                  refreshingList={refreshingCatalogList}
                  onSelectCode={code => toggleListCode("exchanges", code)}
                  onLoadCodeNow={code => {
                    setPinnedCatalogCodes(prev => (prev.includes(code) ? prev : [...prev, code]));
                    void handleRunSource("catalog_exchange", code);
                  }}
                  onRefreshList={() => void handleRefreshExchangesList()}
                  onClose={() => setAddCatalogExchOpen(false)}
                />
              )}
            </div>
          </section>
            </>
          )}

          {sectionTab === "quota" && (
            <>
              <FinanceHelpBanner
                storageId="data_sync"
                title="Comprendre les crédits EODHD & bien démarrer"
                summary="Barème exact des appels réseau (1 / 5 / 10 / 100 crédits) et réglages recommandés"
                points={[
                  {
                    label: "Barème des crédits EODHD",
                    text: "Cours EOD / Calendrier = 1 crédit · News = 5 · Fondamentaux / Insiders = 10 · Bulk 1 bourse = 100 · Consultations locales = 0.",
                    termKey: "eodhd_credits_scale",
                  },
                  {
                    label: "Réglage recommandé",
                    text: "Activez vos Watchlists + 2 à 3 grands indices (CAC 40, S&P 500, EuroStoxx 50) et utilisez le Backfill Bulk (100 crédits/date) pour les fonds .EUFUND.",
                  },
                  {
                    label: "Sécurité des données",
                    text: "Vos sauvegardes automatiques (onglet Sauvegardes & Intégrité) tournent chaque nuit à 04h même hors-ligne ou synchro en pause.",
                  },
                ]}
              />

              <FinanceSyncFooter
                refreshKey={usageRefreshKey}
                disabled={disabledAll}
                isSyncActive={isSyncActive}
                warehouseSources={warehouseSources}
                screenerSummary={screenerSummary}
                onUpgradeWarehouse={forceAll => void handleUpgradeWarehouse(forceAll)}
                onRebuildScreener={() => void handleRebuildScreener()}
              />
            </>
          )}
        </>
      ) : null}
    </section>
  );
}
