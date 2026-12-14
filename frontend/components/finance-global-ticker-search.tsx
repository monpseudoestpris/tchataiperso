"use client";

import {
  Check,
  ChevronLeft,
  ChevronRight,
  LoaderCircle,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";

import {
  searchFinanceCatalog,
  type CatalogSearchItem,
  type FinanceSyncProgress,
  type TickerSyncStatus,
  type WatchlistItem,
} from "@/lib/api";
import {
  buildCurrentTickerKeys,
  buildGlobalTickerOptions,
  getAdjacentWatchlistItems,
  type GlobalTickerOption,
} from "@/lib/finance-global-ticker-helpers";

import styles from "./finance-global-ticker-search.module.css";

type FinanceGlobalTickerSearchProps = {
  isModalOpen: boolean;
  currentSymbol?: string | null;
  currentEodTicker?: string | null;
  currentYahooSymbol?: string | null;
  watchlist: WatchlistItem[];
  tickerSyncStatus?: TickerSyncStatus | null;
  isFetchingDetails?: boolean;
  onSelectTicker: (target: string, displayName?: string) => void | Promise<void>;
};

export function FinanceGlobalTickerSearch({
  isModalOpen,
  currentSymbol,
  currentEodTicker,
  currentYahooSymbol,
  watchlist,
  tickerSyncStatus,
  isFetchingDetails = false,
  onSelectTicker,
}: FinanceGlobalTickerSearchProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [searchText, setSearchText] = useState("");
  const [isOpen, setIsOpen] = useState(false);
  const [catalogMatches, setCatalogMatches] = useState<CatalogSearchItem[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(0);

  const currentKeys = useMemo(
    () => buildCurrentTickerKeys(currentSymbol, currentEodTicker, currentYahooSymbol),
    [currentSymbol, currentEodTicker, currentYahooSymbol],
  );

  const { prev: prevItem, next: nextItem } = useMemo(
    () => getAdjacentWatchlistItems(watchlist, currentKeys),
    [watchlist, currentKeys],
  );

  useEffect(() => {
    if (!isModalOpen) return;
    const handleGlobalShortcut = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.code === "KeyK") {
        event.preventDefault();
        setIsOpen(true);
        window.requestAnimationFrame(() => {
          inputRef.current?.focus();
          inputRef.current?.select();
        });
      }
    };
    window.addEventListener("keydown", handleGlobalShortcut);
    return () => window.removeEventListener("keydown", handleGlobalShortcut);
  }, [isModalOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const trimmed = searchText.trim();
    if (trimmed.length < 2) {
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setCatalogLoading(true);
      searchFinanceCatalog(trimmed, 12)
        .then(items => {
          if (!cancelled) setCatalogMatches(items);
        })
        .catch(() => {
          if (!cancelled) setCatalogMatches([]);
        })
        .finally(() => {
          if (!cancelled) setCatalogLoading(false);
        });
    }, 150);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isOpen, searchText]);

  const trimmedSearch = searchText.trim();
  const effectiveCatalogLoading = trimmedSearch.length >= 2 && catalogLoading;

  const options = useMemo<GlobalTickerOption[]>(
    () =>
      buildGlobalTickerOptions({
        searchText,
        watchlist,
        catalogMatches: trimmedSearch.length >= 2 ? catalogMatches : [],
        currentKeys,
      }),
    [searchText, trimmedSearch.length, watchlist, catalogMatches, currentKeys],
  );

  const safeHighlightedIndex = options.length > 0 ? Math.min(highlightedIndex, options.length - 1) : 0;

  const commitOption = useCallback(
    (option: GlobalTickerOption) => {
      setIsOpen(false);
      setSearchText("");
      setHighlightedIndex(0);
      inputRef.current?.blur();
      void onSelectTicker(
        option.target,
        option.source === "direct" ? option.target : option.displayName,
      );
    },
    [onSelectTicker],
  );

  const handleInputKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    const code = event.code;
    if (code === "ArrowDown") {
      event.preventDefault();
      if (!isOpen) setIsOpen(true);
      setHighlightedIndex(prev => (options.length > 0 ? (prev + 1) % options.length : 0));
      return;
    }
    if (code === "ArrowUp") {
      event.preventDefault();
      if (!isOpen) setIsOpen(true);
      setHighlightedIndex(prev => (options.length > 0 ? (prev - 1 + options.length) % options.length : 0));
      return;
    }
    if (code === "Enter" || code === "NumpadEnter") {
      event.preventDefault();
      const chosen = options[safeHighlightedIndex];
      if (chosen) {
        commitOption(chosen);
      } else if (trimmedSearch) {
        setIsOpen(false);
        setSearchText("");
        inputRef.current?.blur();
        void onSelectTicker(trimmedSearch, trimmedSearch);
      }
      return;
    }
    if (code === "Escape") {
      if (isOpen || searchText) {
        event.stopPropagation();
        setIsOpen(false);
        setSearchText("");
        inputRef.current?.blur();
      }
    }
  };

  const isBgTickerSyncing = Boolean(tickerSyncStatus?.syncing);
  const showSpinner = isFetchingDetails || isBgTickerSyncing;

  const watchlistOptions = options.filter(o => o.source === "watchlist");
  const catalogOptions = options.filter(o => o.source === "catalog");
  const directOptions = options.filter(o => o.source === "direct");

  const renderOption = (opt: GlobalTickerOption) => {
    const flatIdx = options.indexOf(opt);
    const isHighlighted = flatIdx === safeHighlightedIndex;
    return (
      <button
        key={opt.id}
        type="button"
        role="option"
        aria-selected={isHighlighted}
        className={`${styles.optionBtn} ${isHighlighted ? styles.isHighlighted : ""} ${opt.isCurrent ? styles.isCurrent : ""}`}
        onMouseEnter={() => setHighlightedIndex(flatIdx)}
        onMouseDown={e => {
          e.preventDefault();
          commitOption(opt);
        }}
      >
        <span className={styles.optionLeft}>
          {opt.source === "direct" ? (
            <Sparkles size={13} className={styles.searchIcon} />
          ) : (
            <span className={styles.symbolPill}>{opt.symbolTag}</span>
          )}
          <span className={styles.optionTexts}>
            <span className={styles.optionName}>{opt.displayName}</span>
            {opt.subtitle && <span className={styles.optionSub}>{opt.subtitle}</span>}
          </span>
        </span>
        <span className={styles.optionRight}>
          {opt.price != null && (
            <span className={styles.priceText}>
              {opt.price.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} {opt.currency || ""}
            </span>
          )}
          {opt.change1dPct != null && (
            <span className={opt.change1dPct >= 0 ? styles.changePos : styles.changeNeg}>
              {opt.change1dPct >= 0 ? "+" : ""}
              {opt.change1dPct.toFixed(2)}%
            </span>
          )}
          {opt.metaBadge && <span className={styles.metaBadge}>{opt.metaBadge}</span>}
          {opt.cached && <span className={styles.cachedDot} title="Déjà en entrepôt local" />}
          {opt.isCurrent && <Check size={13} />}
        </span>
      </button>
    );
  };

  return (
    <div className={styles.root} ref={rootRef}>
      <div className={`${styles.inputShell} ${isOpen ? styles.isOpen : ""}`}>
        {showSpinner ? (
          <LoaderCircle size={14} className={`${styles.searchIcon} spin`} />
        ) : (
          <Search size={14} className={styles.searchIcon} />
        )}
        <input
          ref={inputRef}
          type="text"
          className={styles.input}
          role="combobox"
          aria-expanded={isOpen}
          aria-controls="finance-global-ticker-listbox"
          aria-autocomplete="list"
          aria-label="Rechercher ou changer de ticker depuis n'importe quel onglet"
          placeholder={
            currentSymbol
              ? `Changer de ticker (${currentSymbol})…`
              : "Rechercher un ticker, nom, ISIN, fonds…"
          }
          value={searchText}
          onFocus={() => setIsOpen(true)}
          onChange={e => {
            setSearchText(e.target.value);
            setHighlightedIndex(0);
            if (!isOpen) setIsOpen(true);
          }}
          onKeyDown={handleInputKeyDown}
        />
        {isBgTickerSyncing && (
          <span
            className={styles.syncBadge}
            title={
              tickerSyncStatus?.is_initial_sync
                ? `Synchronisation initiale en arrière-plan pour ${tickerSyncStatus.canonical_symbol} : ${tickerSyncStatus.stage_label || "En cours"}`
                : `Mise à jour en arrière-plan pour ${tickerSyncStatus?.canonical_symbol || currentSymbol || ""} : ${tickerSyncStatus?.stage_label || "En cours"}`
            }
          >
            {tickerSyncStatus?.stage === "bars"
              ? `Cours ${tickerSyncStatus.progress_pct ?? 30}%`
              : tickerSyncStatus?.stage === "dossier"
                ? `Fondam. ${tickerSyncStatus.progress_pct ?? 75}%`
                : "Synchro…"}
          </span>
        )}
        {searchText ? (
          <button
            type="button"
            className={styles.clearBtn}
            aria-label="Effacer la recherche"
            onMouseDown={e => {
              e.preventDefault();
              setSearchText("");
              setHighlightedIndex(0);
              inputRef.current?.focus();
            }}
          >
            <X size={13} />
          </button>
        ) : (
          <span className={styles.kbdHint} aria-hidden="true">
            Ctrl K
          </span>
        )}
      </div>

      {prevItem && nextItem && (
        <div className={styles.navGroup} aria-label="Navigation rapide liste de suivi">
          <button
            type="button"
            className={styles.navBtn}
            title={`Titre précédent : ${prevItem.name || prevItem.symbol} (${prevItem.symbol})`}
            aria-label={`Titre précédent : ${prevItem.name || prevItem.symbol}`}
            onClick={() =>
              void onSelectTicker(
                prevItem.eod_ticker || prevItem.yahoo_symbol || prevItem.symbol,
                prevItem.name || prevItem.symbol,
              )
            }
          >
            <ChevronLeft size={15} />
          </button>
          <button
            type="button"
            className={styles.navBtn}
            title={`Titre suivant : ${nextItem.name || nextItem.symbol} (${nextItem.symbol})`}
            aria-label={`Titre suivant : ${nextItem.name || nextItem.symbol}`}
            onClick={() =>
              void onSelectTicker(
                nextItem.eod_ticker || nextItem.yahoo_symbol || nextItem.symbol,
                nextItem.name || nextItem.symbol,
              )
            }
          >
            <ChevronRight size={15} />
          </button>
        </div>
      )}

      {isOpen && (
        <div
          id="finance-global-ticker-listbox"
          className={styles.dropdown}
          role="listbox"
          aria-label="Résultats de recherche ticker"
        >
          {watchlistOptions.length > 0 && (
            <>
              <div className={styles.sectionHeader}>
                <span>Liste de suivi</span>
                <span>{watchlistOptions.length}</span>
              </div>
              {watchlistOptions.map(renderOption)}
            </>
          )}

          {(catalogOptions.length > 0 || effectiveCatalogLoading) && (
            <>
              <div className={styles.sectionHeader}>
                <span>Catalogue &amp; Entrepôt</span>
                {effectiveCatalogLoading ? (
                  <LoaderCircle size={11} className="spin" />
                ) : (
                  <span>{catalogOptions.length}</span>
                )}
              </div>
              {catalogOptions.map(renderOption)}
            </>
          )}

          {directOptions.length > 0 && (
            <>
              <div className={styles.sectionHeader}>
                <span>Recherche libre</span>
              </div>
              {directOptions.map(renderOption)}
            </>
          )}

          {options.length === 0 && !effectiveCatalogLoading && (
            <div className={styles.emptyState}>
              Tapez au moins 2 caractères (ticker, entreprise, ISIN, matière première ou fonds EUFUND).
            </div>
          )}
        </div>
      )}
    </div>
  );
}

type FinanceHeaderSyncPillProps = {
  syncProgress: FinanceSyncProgress | null;
  tickerSyncStatus: TickerSyncStatus | null;
  onOpenDataSync: () => void;
};

/**
 * Pastille toujours visible dans la barre générale Finance :
 * affiche le stade de synchro en cours (titre courant ou synchro globale) + le % de tickers à jour.
 */
export function FinanceHeaderSyncPill({
  syncProgress,
  tickerSyncStatus,
  onOpenDataSync,
}: FinanceHeaderSyncPillProps) {
  const coverage = syncProgress?.coverage;
  const tracked = coverage?.tracked_tickers ?? 0;
  const eodUpToDate = coverage?.eod_up_to_date ?? 0;
  const eodPct = coverage?.eod_up_to_date_pct ?? 0;
  const fundTracked = coverage?.fundamentals_tracked ?? 0;
  const fundUpToDate = coverage?.fundamentals_up_to_date ?? 0;
  const fundPct = coverage?.fundamentals_up_to_date_pct ?? 0;

  const activeTicker =
    tickerSyncStatus?.syncing
      ? tickerSyncStatus
      : syncProgress?.active_ticker_syncs?.find(s => s.syncing) ?? null;
  const isGlobalRunning = Boolean(syncProgress?.is_running);
  const isSyncing = Boolean(activeTicker || isGlobalRunning);

  const scheduledHour = syncProgress?.scheduled_hour ?? 4;
  const scheduledHourLabel = `${String(scheduledHour).padStart(2, "0")}h00`;

  let stageText = `Auto ${scheduledHourLabel}`;
  let barPct = tracked > 0 ? eodPct : fundPct;

  if (activeTicker) {
    const pct = activeTicker.progress_pct ?? 25;
    stageText = `${activeTicker.canonical_symbol} · ${activeTicker.stage_label || "Synchro…"} (${pct}%)`;
    barPct = pct;
  } else if (isGlobalRunning && syncProgress) {
    const label = syncProgress.current_label || "Synchro auto…";
    stageText = syncProgress.total_steps > 0 ? `${label} (${syncProgress.percent}%)` : label;
    barPct = syncProgress.percent;
  } else if (tracked > 0) {
    stageText = eodPct >= 95 ? "À jour" : eodPct >= 50 ? "Partiel" : `Auto ${scheduledHourLabel}`;
  }

  const eodRounded = tracked > 0 ? Math.round(eodPct) : null;
  const fundRounded = fundTracked > 0 ? Math.round(fundPct) : null;
  const eodGood = (eodRounded ?? 0) >= 80;
  const eodWarn = (eodRounded ?? 0) >= 30 && !eodGood;
  const fundGood = (fundRounded ?? 0) >= 80;
  const fundWarn = (fundRounded ?? 0) >= 30 && !fundGood;

  const refDateLabel = coverage?.reference_market_date ? ` (séance ${coverage.reference_market_date})` : "";
  const tooltipLines = [
    `Stade : ${stageText}`,
    tracked > 0
      ? `Cours EOD à jour${refDateLabel} : ${eodUpToDate.toLocaleString("fr-FR")} / ${tracked.toLocaleString("fr-FR")} (${eodPct.toFixed(1)}%)`
      : "Aucun cours suivi dans l'entrepôt local",
    fundTracked > 0
      ? `Données fondamentales à jour : ${fundUpToDate.toLocaleString("fr-FR")} / ${fundTracked.toLocaleString("fr-FR")} (${fundPct.toFixed(1)}%)`
      : "Aucune donnée fondamentale suivie dans la file",
    `Synchro auto nocturne : tous les jours à ${scheduledHourLabel} (${syncProgress?.scheduled_timezone || "Europe/Paris"})`,
    "Cliquer pour ouvrir l'onglet Données & Synchro",
  ];

  return (
    <button
      type="button"
      className={`${styles.statusPill} ${isSyncing ? styles.isSyncing : ""}`}
      onClick={onOpenDataSync}
      title={tooltipLines.join("\n")}
      aria-label={`${stageText}${eodRounded != null ? ` — Cours ${eodRounded}%` : ""}${fundRounded != null ? `, Fondamentaux ${fundRounded}%` : ""}`}
    >
      <span className={styles.statusStage}>
        {isSyncing ? (
          <LoaderCircle size={13} className="spin" />
        ) : (
          <span
            className={`${styles.statusDot} ${eodGood ? styles.statusDotGood : eodWarn ? styles.statusDotWarn : ""}`}
          />
        )}
        <span className={styles.statusStageText}>{stageText}</span>
      </span>

      <span className={styles.statusDivider} aria-hidden="true" />
      <span className={styles.statusMetrics}>
        <span className={styles.statusMetric} title={`Cours EOD : ${eodUpToDate.toLocaleString("fr-FR")} / ${tracked.toLocaleString("fr-FR")}`}>
          <span
            className={`${styles.statusDot} ${eodGood ? styles.statusDotGood : eodWarn ? styles.statusDotWarn : ""}`}
            aria-hidden="true"
          />
          <span className={styles.statusMetricLabel}>Cours</span>
          <span className={eodGood ? styles.statusMetricGood : eodWarn ? styles.statusMetricWarn : undefined}>
            {eodRounded != null ? `${eodRounded}%` : "—"}
          </span>
        </span>
        <span className={styles.statusMetric} title={`Données fondamentales : ${fundUpToDate.toLocaleString("fr-FR")} / ${fundTracked.toLocaleString("fr-FR")}`}>
          <span
            className={`${styles.statusDot} ${fundGood ? styles.statusDotGood : fundWarn ? styles.statusDotWarn : ""}`}
            aria-hidden="true"
          />
          <span className={styles.statusMetricLabel}>Fond.</span>
          <span className={fundGood ? styles.statusMetricGood : fundWarn ? styles.statusMetricWarn : undefined}>
            {fundRounded != null ? `${fundRounded}%` : "—"}
          </span>
        </span>
      </span>

      <span className={styles.statusProgressTrack} aria-hidden="true">
        <span
          className={`${styles.statusProgressFill} ${
            !isSyncing && eodGood ? styles.statusProgressFillGood : !isSyncing && eodWarn ? styles.statusProgressFillWarn : ""
          }`}
          style={{ width: `${Math.max(isSyncing ? 8 : 0, Math.min(100, barPct))}%` }}
        />
      </span>
    </button>
  );
}
