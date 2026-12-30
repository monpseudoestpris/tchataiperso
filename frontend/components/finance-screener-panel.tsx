"use client";

import {
  BookmarkPlus,
  Database,
  Filter,
  FlaskConical,
  FolderTree,
  LineChart,
  LoaderCircle,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { FinanceHelpGuideId } from "@/components/finance-help-modal";
import { FinanceIndicatorHelpButton } from "@/components/finance-info-tip";
import {
  FinanceColumnHeader,
  FinanceResetColumnsButton,
  useTableColumnOrderAndSort,
} from "@/components/finance-reorderable-th";
import {
  FinanceScreenerColumnPicker,
  FinanceScreenerSortPicker,
} from "@/components/finance-screener-column-picker";
import { FinanceScreenerMultiSelect, type MultiSelectOption } from "@/components/finance-screener-multi-select";
import { FinanceScreenerPresetsBar } from "@/components/finance-screener-presets-bar";
import {
  FinanceScreenerSavedModal,
  type SavedModalInitialTab,
} from "@/components/finance-screener-saved-modal";
import {
  boostFundamentalsQueue,
  exportScreenerToWatchlist,
  fetchFinanceScreenerMeta,
  fetchFinanceSyncStatus,
  queryFinanceScreener,
  updateSavedScreenerFilter,
  type FinanceSyncProgress,
  type FinanceWatchlistMeta,
  type PrincipalIndexInfo,
  type ScreenerAssetType,
  type ScreenerCoverage,
  type ScreenerFieldMeta,
  type ScreenerPreset,
  type ScreenerPresetFamily,
  type ScreenerQueryRequest,
  type ScreenerRow,
  type ScreenerScoringMethod,
  type ScreenerTimeframe,
} from "@/lib/api";
import {
  captureScreenerFilterConfig,
  hasUnsavedChangesFromPreset,
  isPersonalPreset,
  mergePersonalFiltersIntoPresets,
} from "@/lib/finance-saved-filters";
import type { SavedScreenerFilterConfig } from "@/lib/finance-api";
import {
  buildScreenerQueryPayload,
  defaultSortDirForField,
  editableToApiRules,
  ensureSortColumnVisible,
  formatScreenerCellValue,
  getPresetRulesForMode,
  loadSavedScreenerColumns,
  nextEditableRuleId,
  ruleToEditable,
  saveScreenerColumns,
  shortColumnHeader,
  SPECIAL_TEXT_COLUMNS,
  type EditableRule,
} from "@/lib/finance-screener-columns";

import styles from "./finance-screener-panel.module.css";
import { OFFLINE_DISABLED_REASON, useOfflineMode } from "@/lib/offline-mode";

type FinanceScreenerPanelProps = {
  indices: PrincipalIndexInfo[];
  watchlists: FinanceWatchlistMeta[];
  activeListId: string | null;
  onOpenStock: (target: string, displayName: string, openTab: "fundamentals" | "chart_tech") => void | Promise<void>;
  onWatchlistExported: (listId: string) => void | Promise<void>;
  onOpenDataSync?: () => void;
  onOpenHelp?: (guide: FinanceHelpGuideId) => void;
  onBacktestFilter?: (config: SavedScreenerFilterConfig, label: string) => void;
  externalSectorRequest?: { nonce: number; sector: string } | null;
};

type ColumnGroup = "preset" | "overview" | "long_term" | "valuation" | "quality" | "dividends" | "scores_iv" | "technical" | "custom";

const LONG_TERM_COLUMNS: readonly string[] = [
  "change_3y_pct",
  "change_5y_pct",
  "change_10y_pct",
  "change_20y_pct",
  "cagr_5y_pct",
  "cagr_10y_pct",
  "sharpe_5y",
  "sortino_5y",
  "volatility_5y_pct",
  "max_drawdown_5y_pct",
];

const DIVIDENDS_COLUMNS: readonly string[] = [
  "dividend_yield_pct",
  "div_tier",
  "div_consecutive_growth_years",
  "div_safety_score",
  "div_cagr_5y_pct",
  "chowder_score",
  "fcf_payout_pct",
  "payout_ratio_pct",
  "shareholder_yield_pct",
  "div_payments_per_year",
];

const SCORES_IV_COLUMNS: readonly string[] = [
  "us_advice",
  "score:uncle_stock_score",
  "score:quality_score",
  "score:value_score",
  "score:financial_health_score",
  "score:greenblatt_score",
  "score:beneish_m_score",
  "iv_corrected",
  "mos_intrinsic_pct",
  "wacc_pct",
];

const TIMEFRAME_OPTIONS: ReadonlyArray<{ key: ScreenerTimeframe; label: string }> = [
  { key: "day", label: "Jour" },
  { key: "week", label: "Semaine" },
  { key: "month", label: "Mois" },
  { key: "quarter", label: "3 Mois" },
];

const TIMEFRAME_SHORT: Record<ScreenerTimeframe, string> = {
  day: "Jour",
  week: "Sem.",
  month: "Mois",
  quarter: "3 Mois",
};

const CATEGORY_LABELS: Record<ScreenerFieldMeta["category"], string> = {
  performance: "Cours & Performances",
  valuation: "Valorisation",
  quality: "Qualité, Rentabilité & Bilan",
  scores: "Scores & Intrinsèque",
  technical: "Indicateurs Techniques & IsoPressure",
};

const METRIC_OPS = [
  { value: "gte", label: "≥" },
  { value: "gt", label: ">" },
  { value: "lte", label: "≤" },
  { value: "lt", label: "<" },
  { value: "between", label: "Entre" },
  { value: "eq", label: "=" },
];

const COMPARE_OPS = [
  { value: "gt", label: ">" },
  { value: "gte", label: "≥" },
  { value: "lt", label: "<" },
  { value: "lte", label: "≤" },
];

function fmtNum(v: number | null | undefined, digits = 2, suffix = ""): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return `${v.toFixed(digits)}${suffix}`;
}

function fmtSignedPct(v: number | null | undefined, digits = 1): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return `${v >= 0 ? "+" : ""}${v.toFixed(digits)}%`;
}

function fmtMcap(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "—";
  if (v >= 1e12) return `${(v / 1e12).toFixed(2)} T`;
  if (v >= 1e9) return `${(v / 1e9).toFixed(1)} Md`;
  if (v >= 1e6) return `${(v / 1e6).toFixed(0)} M`;
  return v.toFixed(0);
}

function MiniSparkline({ points }: { points: number[] }) {
  if (!points || points.length < 2) return <span className={styles.muted}>—</span>;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const w = 68;
  const h = 22;
  const coords = points
    .map((p, i) => {
      const x = (i / (points.length - 1)) * w;
      const y = h - 2 - ((p - min) / span) * (h - 4);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  const isUp = points[points.length - 1] >= points[0];
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className={styles.sparkline} aria-hidden="true">
      <polyline
        fill="none"
        stroke={isUp ? "#10b981" : "#f43f5e"}
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={coords}
      />
    </svg>
  );
}

/**
 * Onglet Screener Boursier intégré (multi-unités Jour / Semaine / Mois / 3 Mois + IsoPressure + Fondamentaux).
 */
export function FinanceScreenerPanel({
  indices,
  watchlists,
  activeListId,
  onOpenStock,
  onWatchlistExported,
  onOpenDataSync,
  onOpenHelp,
  onBacktestFilter,
  externalSectorRequest,
}: FinanceScreenerPanelProps) {
  const [fields, setFields] = useState<ScreenerFieldMeta[]>([]);
  const [presetFamilies, setPresetFamilies] = useState<ScreenerPresetFamily[]>([]);
  const [presets, setPresets] = useState<ScreenerPreset[]>([]);
  const [coverage, setCoverage] = useState<ScreenerCoverage | null>(null);

  const [timeframe, setTimeframe] = useState<ScreenerTimeframe>("day");
  const [assetType, setAssetType] = useState<ScreenerAssetType>("");
  const [universeType, setUniverseType] = useState<"all" | "watchlist">("all");
  const [universeValue, setUniverseValue] = useState<string>("");
  const [selectedIndices, setSelectedIndices] = useState<string[]>([]);
  const [selectedZones, setSelectedZones] = useState<string[]>([]);
  const presetZonesAppliedRef = useRef<boolean>(false);
  const [selectedCountries, setSelectedCountries] = useState<string[]>([]);
  const [selectedExchanges, setSelectedExchanges] = useState<string[]>([]);
  const [currencyFilter, setCurrencyFilter] = useState<string>("");
  const [capCategoryFilter, setCapCategoryFilter] = useState<string>("");
  const [searchText, setSearchText] = useState<string>("");
  const [sectorFilter, setSectorFilter] = useState<string>(
    () => externalSectorRequest?.sector ?? "",
  );
  const [lastExternalSectorNonce, setLastExternalSectorNonce] = useState<number>(
    () => externalSectorRequest?.nonce ?? 0,
  );
  if (
    externalSectorRequest &&
    externalSectorRequest.nonce !== lastExternalSectorNonce
  ) {
    setLastExternalSectorNonce(externalSectorRequest.nonce);
    setSectorFilter(externalSectorRequest.sector);
  }
  const [onlyWithFundamentals, setOnlyWithFundamentals] = useState<boolean>(false);

  const [liquidityEnabled, setLiquidityEnabled] = useState<boolean>(false);
  const [minTurnoverKeur, setMinTurnoverKeur] = useState<number>(150);
  const [excludeFinancialsReits, setExcludeFinancialsReits] = useState<boolean>(false);
  const [excludeUtilities, setExcludeUtilities] = useState<boolean>(false);
  const [beneishGuardrail, setBeneishGuardrail] = useState<boolean>(false);
  const [adviceFilter, setAdviceFilter] = useState<string>("");
  const [categoryFilter, setCategoryFilter] = useState<string>("");
  const [scoringMethod, setScoringMethod] = useState<ScreenerScoringMethod>("percentile");
  const [sectorNeutral, setSectorNeutral] = useState<boolean>(false);
  const [antiValueTrapGate, setAntiValueTrapGate] = useState<boolean>(false);

  const [rules, setRules] = useState<EditableRule[]>([]);
  const [activePresetId, setActivePresetId] = useState<string | null>(null);
  const [presetMode, setPresetMode] = useState<"strict" | "relaxed">("strict");
  const [sortBy, setSortBy] = useState<string>("market_cap");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [columnGroup, setColumnGroup] = useState<ColumnGroup>("overview");
  const [customColumns, setCustomColumns] = useState<string[]>(() => loadSavedScreenerColumns());

  const [items, setItems] = useState<ScreenerRow[]>([]);
  const [total, setTotal] = useState<number>(0);
  const [universeTotal, setUniverseTotal] = useState<number>(0);
  const [missingCount, setMissingCount] = useState<number>(0);
  const [fillBatchSize, setFillBatchSize] = useState<number>(50);
  const [fillingMissing, setFillingMissing] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(false);
  const [bgProgress, setBgProgress] = useState<FinanceSyncProgress | null>(null);
  const [exporting, setExporting] = useState<boolean>(false);
  const [banner, setBanner] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savedModalState, setSavedModalState] = useState<{
    open: boolean;
    tab: SavedModalInitialTab;
    saveTarget: "new" | "update";
  }>({ open: false, tab: "save", saveTarget: "new" });
  const [savingQuickUpdate, setSavingQuickUpdate] = useState<boolean>(false);
  const { isOffline } = useOfflineMode();
  const [nameColWidth, setNameColWidth] = useState<number>(() => {
    if (typeof window === "undefined") return 360;
    try {
      const saved = window.localStorage.getItem("clair:screener:nameColWidth");
      if (saved) {
        const parsed = Number(saved);
        if (Number.isFinite(parsed) && parsed >= 220 && parsed <= 720) {
          return parsed;
        }
      }
    } catch {
      /* ignore storage errors */
    }
    return 360;
  });

  function handleStartResizeNameCol(event: React.MouseEvent<HTMLSpanElement>) {
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const startWidth = nameColWidth;
    let latestWidth = startWidth;

    function onMouseMove(moveEvent: MouseEvent) {
      const delta = moveEvent.clientX - startX;
      latestWidth = Math.max(220, Math.min(720, Math.round(startWidth + delta)));
      setNameColWidth(latestWidth);
    }

    function onMouseUp() {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
      try {
        window.localStorage.setItem("clair:screener:nameColWidth", String(latestWidth));
      } catch {
        /* ignore storage errors */
      }
    }

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
  }

  function handleResetNameColWidth(event: React.MouseEvent<HTMLSpanElement>) {
    event.preventDefault();
    event.stopPropagation();
    setNameColWidth(360);
    try {
      window.localStorage.removeItem("clair:screener:nameColWidth");
    } catch {
      /* ignore storage errors */
    }
  }

  const isBgRunning = Boolean(bgProgress?.is_running);

  const fieldsByKey = useMemo(() => {
    const m = new Map<string, ScreenerFieldMeta>();
    for (const f of fields) m.set(f.key, f);
    return m;
  }, [fields]);

  const comparableGrouped = useMemo(() => {
    const priceItems = fields.filter(f => f.comparable && (!f.compare_group || f.compare_group === "price"));
    const isoItems = fields.filter(f => f.comparable && f.compare_group === "isopressure");
    const growthItems = fields.filter(f => f.comparable && f.compare_group === "growth");
    const piotroskiItems = fields.filter(f => f.comparable && f.compare_group === "piotroski");
    return { priceItems, isoItems, growthItems, piotroskiItems };
  }, [fields]);

  const fieldsGrouped = useMemo(() => {
    const order: ScreenerFieldMeta["category"][] = [
      "scores",
      "valuation",
      "quality",
      "performance",
      "technical",
    ];
    return order
      .map(cat => ({
        category: cat,
        label: CATEGORY_LABELS[cat],
        items: fields.filter(f => f.category === cat && f.key !== "composite_rank_score"),
      }))
      .filter(g => g.items.length > 0);
  }, [fields]);

  const apiRules = useMemo(() => editableToApiRules(rules, fieldsByKey), [rules, fieldsByKey]);

  const indexSelectOptions = useMemo<MultiSelectOption[]>(() => {
    const map = new Map<string, MultiSelectOption>();
    for (const idx of coverage?.indices || []) {
      map.set(idx.code, { value: idx.code, label: `${idx.flag || "📊"} ${idx.name}`, count: idx.count });
    }
    for (const idx of indices) {
      if (!map.has(idx.code)) {
        map.set(idx.code, { value: idx.code, label: `${idx.flag || "📊"} ${idx.name}`, count: null });
      }
    }
    return Array.from(map.values());
  }, [coverage?.indices, indices]);

  const zoneSelectOptions = useMemo<MultiSelectOption[]>(
    () => (coverage?.market_zones || []).map(z => ({ value: z.code, label: z.label, count: z.count })),
    [coverage?.market_zones],
  );

  const countrySelectOptions = useMemo<MultiSelectOption[]>(
    () => (coverage?.countries || []).map(c => ({ value: c.code, label: c.label, count: c.count })),
    [coverage?.countries],
  );

  const exchangeSelectOptions = useMemo<MultiSelectOption[]>(() => {
    if (!coverage) return [];
    if (coverage.exchange_items && coverage.exchange_items.length > 0) {
      return coverage.exchange_items.map(ex => ({ value: ex.code, label: ex.label, count: ex.count }));
    }
    return (coverage.exchanges || []).map(ex => ({ value: ex, label: ex, count: null }));
  }, [coverage]);

  const activePreset = useMemo(
    () => presets.find(p => p.id === activePresetId) || null,
    [presets, activePresetId],
  );

  const presetViewColumns = useMemo(() => {
    if (!activePreset) return [];
    const cols: string[] = [];
    if (activePreset.ranking_weights && activePreset.ranking_weights.length > 0) {
      cols.push("composite_rank_score");
    }
    for (const ck of activePreset.preset_columns || []) {
      if (!cols.includes(ck)) cols.push(ck);
    }
    return cols;
  }, [activePreset]);

  const personalPresets = useMemo(
    () => presets.filter(p => isPersonalPreset(p)),
    [presets],
  );

  const capturedFilterConfig = useMemo(
    () =>
      captureScreenerFilterConfig({
        timeframe,
        assetType,
        universeType,
        universeValue,
        selectedIndices,
        selectedZones,
        selectedCountries,
        selectedExchanges,
        sectorFilter,
        currencyFilter,
        capCategoryFilter,
        searchText,
        onlyWithFundamentals,
        liquidityEnabled,
        minTurnoverKeur,
        excludeFinancialsReits,
        excludeUtilities,
        beneishGuardrail,
        adviceFilter,
        categoryFilter,
        scoringMethod,
        sectorNeutral,
        antiValueTrapGate,
        sortBy,
        sortDir,
        columnGroup,
        presetColumns: presetViewColumns,
        customColumns,
        rankingWeights: activePreset?.ranking_weights ?? [],
        apiRules,
        relaxedRules: activePreset?.relaxed_rules,
      }),
    [
      timeframe,
      assetType,
      universeType,
      universeValue,
      selectedIndices,
      selectedZones,
      selectedCountries,
      selectedExchanges,
      sectorFilter,
      currencyFilter,
      capCategoryFilter,
      searchText,
      onlyWithFundamentals,
      liquidityEnabled,
      minTurnoverKeur,
      excludeFinancialsReits,
      excludeUtilities,
      beneishGuardrail,
      adviceFilter,
      categoryFilter,
      scoringMethod,
      sectorNeutral,
      antiValueTrapGate,
      sortBy,
      sortDir,
      columnGroup,
      presetViewColumns,
      customColumns,
      activePreset,
      apiRules,
    ],
  );

  const activePersonalHasChanges = useMemo(
    () => hasUnsavedChangesFromPreset(activePreset, capturedFilterConfig),
    [activePreset, capturedFilterConfig],
  );

  const hasAnyActiveFilter = Boolean(
    assetType ||
      rules.length > 0 ||
      searchText ||
      selectedIndices.length > 0 ||
      selectedZones.length > 0 ||
      selectedCountries.length > 0 ||
      selectedExchanges.length > 0 ||
      currencyFilter ||
      capCategoryFilter ||
      sectorFilter ||
      onlyWithFundamentals ||
      liquidityEnabled ||
      excludeFinancialsReits ||
      excludeUtilities ||
      beneishGuardrail ||
      adviceFilter ||
      categoryFilter ||
      scoringMethod !== "percentile" ||
      sectorNeutral ||
      antiValueTrapGate,
  );

  const queryRequest = useMemo<ScreenerQueryRequest>(
    () =>
      buildScreenerQueryPayload({
        timeframe,
        assetType,
        universeType,
        universeValue,
        selectedIndices,
        selectedZones,
        selectedCountries,
        selectedExchanges,
        currencyFilter,
        capCategoryFilter,
        searchText,
        sectorFilter,
        onlyWithFundamentals,
        activePresetId,
        presetMode,
        scoringMethod,
        sectorNeutral,
        antiValueTrapGate,
        liquidityEnabled,
        minTurnoverKeur,
        excludeFinancialsReits,
        excludeUtilities,
        beneishGuardrail,
        adviceFilter,
        categoryFilter,
        apiRules,
        sortBy,
        sortDir,
        limit: 120,
      }),
    [
      timeframe,
      assetType,
      universeType,
      universeValue,
      selectedIndices,
      selectedZones,
      selectedCountries,
      selectedExchanges,
      currencyFilter,
      capCategoryFilter,
      searchText,
      sectorFilter,
      onlyWithFundamentals,
      activePresetId,
      presetMode,
      scoringMethod,
      sectorNeutral,
      antiValueTrapGate,
      liquidityEnabled,
      minTurnoverKeur,
      excludeFinancialsReits,
      excludeUtilities,
      beneishGuardrail,
      adviceFilter,
      categoryFilter,
      apiRules,
      sortBy,
      sortDir,
    ],
  );

  const runQuery = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await queryFinanceScreener(queryRequest);
      setItems(res.items || []);
      setTotal(res.total || 0);
      setUniverseTotal(res.universe_total || 0);
      setMissingCount(res.missing_data_count || 0);
      setCoverage(res.coverage);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Erreur lors de l'exécution du screener.");
    } finally {
      setLoading(false);
    }
  }, [queryRequest]);

  async function handleFillMissing() {
    if (fillingMissing || isBgRunning || missingCount === 0 || assetType === "etf" || isOffline) return;
    setFillingMissing(true);
    setError(null);
    setBanner(null);
    try {
      const res = await boostFundamentalsQueue({
        screener_filters: queryRequest,
        batch_size: fillBatchSize,
        run: true,
      });
      window.dispatchEvent(new Event("finance-sync-started"));
      setBanner(
        res.started
          ? `${res.boosted} titre(s) placé(s) en tête de la file des fondamentaux : chargement en arrière-plan (dans la limite du budget du jour)…`
          : `${res.boosted} titre(s) placé(s) en tête de file : ils seront chargés au prochain passage (une synchronisation est déjà en cours).`,
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Impossible de compléter les données manquantes.");
    } finally {
      setFillingMissing(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    fetchFinanceScreenerMeta()
      .then(meta => {
        if (cancelled) return;
        setFields(meta.fields || []);
        setPresetFamilies(meta.preset_families || []);
        setPresets(meta.presets || []);
        setCoverage(meta.coverage);
      })
      .catch(err => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Impossible d'initialiser le screener.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void runQuery();
    }, 180);
    return () => window.clearTimeout(timer);
  }, [runQuery]);

  // Suit l'avancement en arrière-plan (survit aux changements d'onglets)
  useEffect(() => {
    if (isOffline) return;
    let cancelled = false;
    const poll = () => {
      fetchFinanceSyncStatus()
        .then(st => {
          if (cancelled) return;
          setBgProgress(prev => {
            if (prev?.is_running && !st.is_running) {
              if (st.last_message) {
                setBanner(st.last_message);
              }
              void runQuery();
            }
            return st;
          });
        })
        .catch(() => {});
    };
    poll();
    const timer = window.setInterval(poll, isBgRunning ? 2000 : 12000);
    window.addEventListener("finance-sync-started", poll);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("finance-sync-started", poll);
    };
  }, [isBgRunning, runQuery, isOffline]);

  function handleApplyPreset(preset: ScreenerPreset, nextMode: "strict" | "relaxed" = presetMode) {
    setActivePresetId(preset.id);
    setPresetMode(nextMode);
    const targetRules = getPresetRulesForMode(preset, nextMode);
    setRules(targetRules.map(ruleToEditable));
    setSortBy(preset.sort_by || "market_cap");
    setSortDir(preset.sort_dir || "desc");

    const cfg = preset.filter_config;
    if (cfg) {
      setTimeframe(cfg.timeframe || "day");
      setAssetType(cfg.asset_type || "");
      const nextUType = cfg.universe_type === "watchlist" ? "watchlist" : "all";
      setUniverseType(nextUType);
      setUniverseValue(
        nextUType === "watchlist" ? cfg.universe_value || activeListId || watchlists[0]?.id || "" : "",
      );
      setSelectedIndices([...(cfg.index_codes || [])]);
      setSelectedZones([...(cfg.market_zones || [])]);
      presetZonesAppliedRef.current = (cfg.market_zones || []).length > 0;
      setSelectedCountries([...(cfg.countries || [])]);
      setSelectedExchanges([...(cfg.exchanges || [])]);
      setSectorFilter(cfg.sector || "");
      setCurrencyFilter(cfg.currency || "");
      setCapCategoryFilter(cfg.cap_category || "");
      setSearchText(cfg.search || "");
      setOnlyWithFundamentals(Boolean(cfg.only_with_fundamentals));
      setAdviceFilter(cfg.advice_filter || "");
      setCategoryFilter(cfg.category_filter || "");
      setScoringMethod(cfg.scoring_method || "percentile");
      setSectorNeutral(Boolean(cfg.sector_neutral));
      setAntiValueTrapGate(Boolean(cfg.anti_value_trap_gate));

      const hyg = cfg.hygiene || preset.hygiene;
      if (hyg?.min_turnover_3m_eur != null && hyg.min_turnover_3m_eur > 0) {
        setLiquidityEnabled(true);
        setMinTurnoverKeur(Math.round(hyg.min_turnover_3m_eur / 1000));
      } else {
        setLiquidityEnabled(false);
      }
      setExcludeFinancialsReits(Boolean(hyg?.exclude_financials_reits));
      setExcludeUtilities(Boolean(hyg?.exclude_utilities));
      setBeneishGuardrail(Boolean(hyg?.beneish_guardrail));

      if (cfg.column_group === "custom" && cfg.custom_columns && cfg.custom_columns.length > 0) {
        setCustomColumns(cfg.custom_columns);
        saveScreenerColumns(cfg.custom_columns);
        setColumnGroup("custom");
      } else if (cfg.column_group && cfg.column_group !== "preset") {
        setColumnGroup(cfg.column_group);
      } else if (preset.preset_columns && preset.preset_columns.length > 0) {
        setColumnGroup("preset");
      } else {
        setColumnGroup("overview");
      }
      setBanner(null);
      return;
    }

    const hyg = preset.hygiene;
    if (hyg) {
      if (hyg.min_turnover_3m_eur != null && hyg.min_turnover_3m_eur > 0) {
        setLiquidityEnabled(true);
        setMinTurnoverKeur(Math.round(hyg.min_turnover_3m_eur / 1000));
      } else {
        setLiquidityEnabled(false);
      }
      setExcludeFinancialsReits(Boolean(hyg.exclude_financials_reits));
      setExcludeUtilities(Boolean(hyg.exclude_utilities));
      setBeneishGuardrail(Boolean(hyg.beneish_guardrail));
    }

    const defZones = preset.default_market_zones ?? [];
    const hasManualSubGeo =
      selectedCountries.length > 0 || selectedExchanges.length > 0 || selectedIndices.length > 0;
    if (defZones.length > 0 && !hasManualSubGeo && (selectedZones.length === 0 || presetZonesAppliedRef.current)) {
      setSelectedZones([...defZones]);
      presetZonesAppliedRef.current = true;
    } else if (defZones.length === 0 && presetZonesAppliedRef.current) {
      setSelectedZones([]);
      presetZonesAppliedRef.current = false;
    }

    if (preset.preset_columns && preset.preset_columns.length > 0) {
      setColumnGroup("preset");
    } else if (preset.family === "clair_technical") {
      setColumnGroup("technical");
    }
    setBanner(null);
  }

  function handlePersonalPresetsUpdated(nextPersonalItems: ScreenerPreset[], selectItem?: ScreenerPreset | null) {
    setPresets(prev => mergePersonalFiltersIntoPresets(prev, nextPersonalItems));
    if (selectItem === null) {
      setActivePresetId(null);
    } else if (selectItem) {
      setActivePresetId(selectItem.id);
    }
  }

  async function handleQuickUpdateActivePersonal() {
    if (!activePreset || !isPersonalPreset(activePreset) || savingQuickUpdate) return;
    setSavingQuickUpdate(true);
    setError(null);
    try {
      const targetId = activePreset.saved_filter_id || activePreset.id;
      const res = await updateSavedScreenerFilter(targetId, { config: capturedFilterConfig });
      handlePersonalPresetsUpdated(res.items, res.item);
      setBanner(`Filtre perso « ${res.item.name} » mis à jour.`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Impossible de mettre à jour ce filtre personnel.");
    } finally {
      setSavingQuickUpdate(false);
    }
  }

  function handleChangePresetMode(nextMode: "strict" | "relaxed") {
    setPresetMode(nextMode);
    if (activePreset) {
      setRules(getPresetRulesForMode(activePreset, nextMode).map(ruleToEditable));
    }
  }

  function handleChangeCustomColumns(nextCols: string[]) {
    setCustomColumns(nextCols);
    saveScreenerColumns(nextCols);
  }

  function handleResetFilters() {
    setActivePresetId(null);
    setPresetMode("strict");
    setAssetType("");
    setRules([]);
    setSelectedIndices([]);
    setSelectedZones([]);
    presetZonesAppliedRef.current = false;
    setSelectedCountries([]);
    setSelectedExchanges([]);
    setCurrencyFilter("");
    setCapCategoryFilter("");
    setSearchText("");
    setSectorFilter("");
    setOnlyWithFundamentals(false);
    setLiquidityEnabled(false);
    setMinTurnoverKeur(150);
    setExcludeFinancialsReits(false);
    setExcludeUtilities(false);
    setBeneishGuardrail(false);
    setAdviceFilter("");
    setCategoryFilter("");
    setScoringMethod("percentile");
    setSectorNeutral(false);
    setAntiValueTrapGate(false);
    setSortBy("market_cap");
    setSortDir("desc");
    if (columnGroup === "preset") {
      setColumnGroup("overview");
    }
    setBanner(null);
  }

  function handleAddMetricRule() {
    setRules(prev => [
      ...prev,
      {
        id: nextEditableRuleId(),
        kind: "metric",
        field: "roic_pct",
        op: "gte",
        value: "15",
        valueMax: "",
        left: "price",
        right: "sma200",
        multiplier: "",
        timeframe: "",
      },
    ]);
  }

  function handleAddCompareRule(presetPair: "price" | "isopressure" = "price") {
    setRules(prev => [
      ...prev,
      {
        id: nextEditableRuleId(),
        kind: "compare",
        field: "rsi_14",
        op: "gt",
        value: "",
        valueMax: "",
        left: presetPair === "isopressure" ? "isopressure_p20" : "price",
        right: presetPair === "isopressure" ? "isopressure_p50" : "sma200",
        multiplier: "",
        timeframe: "",
      },
    ]);
  }

  function handleUpdateRule(id: string, patch: Partial<EditableRule>) {
    setRules(prev =>
      prev.map(r => {
        if (r.id !== id) return r;
        const next = { ...r, ...patch };
        if (patch.field) {
          const meta = fieldsByKey.get(patch.field);
          if (meta?.type === "signal" && !patch.field.startsWith("score:")) {
            next.kind = "signal";
            next.op = "eq";
            next.value = String(meta.options?.[0]?.value ?? 1);
          } else if (patch.field.startsWith("score:")) {
            next.kind = "score";
            if (r.kind === "signal") {
              next.op = "gte";
              next.value = "";
            }
          } else if (r.kind === "signal" || r.kind === "score") {
            next.kind = "metric";
            next.op = "gte";
            next.value = "";
          }
        }
        return next;
      }),
    );
  }

  function handleRemoveRule(id: string) {
    setRules(prev => prev.filter(r => r.id !== id));
  }

  function handleToggleSort(column: string) {
    if (column === "us_advice" || column === "us_categories") return;
    if (sortBy === column) {
      setSortDir(prev => (prev === "desc" ? "asc" : "desc"));
    } else {
      setSortBy(column);
      setSortDir(defaultSortDirForField(column));
    }
  }

  function handleSelectSortField(column: string) {
    if (column === "us_advice" || column === "us_categories") return;
    if (sortBy !== column) {
      setSortBy(column);
      setSortDir(defaultSortDirForField(column));
    }
  }

  async function handleExportWatchlist() {
    if (items.length === 0 || exporting) return;
    setExporting(true);
    setBanner(null);
    setError(null);
    try {
      const activePreset = presets.find(p => p.id === activePresetId);
      const tfLabel = TIMEFRAME_SHORT[timeframe];
      const listName = activePreset
        ? `Screener · ${activePreset.name} (${tfLabel})`
        : `Screener ${tfLabel} (${new Date().toLocaleDateString("fr-FR")})`;
      const res = await exportScreenerToWatchlist({
        list_name: listName,
        items: items.slice(0, 80).map(it => ({
          symbol: it.symbol,
          eod_ticker: it.eod_ticker,
          yahoo_symbol: it.yahoo_symbol,
          name: it.name,
          exchange: it.exchange,
          currency: it.currency,
        })),
      });
      setBanner(
        res.added_count > 0
          ? `${res.added_count} titre(s) ajouté(s) à la liste « ${res.list.name} » — ouvrez un titre en plein écran pour les parcourir avec ← / →.`
          : `Ces titres sont déjà présents dans la liste « ${res.list.name} ».`,
      );
      await onWatchlistExported(res.list.id);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Impossible d'exporter vers une liste de suivi.");
    } finally {
      setExporting(false);
    }
  }

  function renderIso2050Badge(row: ScreenerRow) {
    if (row.isopressure_20_50_dir === 1) {
      return (
        <span
          className={styles.badgePos}
          title={`Iso20=${fmtNum(row.isopressure_p20, 1)} · Iso50=${fmtNum(row.isopressure_p50, 1)}`}
        >
          20 &gt; 50 ({row.isopressure_20_50_diff != null ? `+${row.isopressure_20_50_diff.toFixed(1)}` : ""})
        </span>
      );
    }
    if (row.isopressure_20_50_dir === -1) {
      return (
        <span
          className={styles.badgeNeg}
          title={`Iso20=${fmtNum(row.isopressure_p20, 1)} · Iso50=${fmtNum(row.isopressure_p50, 1)}`}
        >
          20 &lt; 50 ({row.isopressure_20_50_diff != null ? row.isopressure_20_50_diff.toFixed(1) : ""})
        </span>
      );
    }
    return <span className={styles.muted}>—</span>;
  }

  const hasCompositeRank = Boolean(activePreset?.ranking_weights && activePreset.ranking_weights.length > 0);

  const { columns: availableScreenerCols, injectedSortCol } = useMemo(() => {
    const base = ["symbol", "price", "change_1d_pct", "change_1y_pct", "sparkline"];
    const groupCols =
      columnGroup === "overview"
        ? ["market_cap", "pe_ttm", "roic_pct", "ih_score", "rsi_14", "isopressure_20_50_diff", "supertrend_dir"]
        : columnGroup === "long_term"
          ? LONG_TERM_COLUMNS
          : columnGroup === "valuation"
          ? ["market_cap", "pe_ttm", "pe_forward", "peg_ratio", "ev_ebitda", "fcf_yield_pct", "dividend_yield_pct", "mos_intrinsic_pct"]
          : columnGroup === "quality"
            ? ["roic_pct", "roe_pct", "op_margin_pct", "net_debt_ebitda", "rev_cagr_3y_pct", "ih_score", "piotroski_f", "altman_z"]
            : columnGroup === "technical"
              ? ["isopressure_p5", "isopressure_p20", "isopressure_p50", "isopressure_20_50_diff", "rsi_14", "dist_sma50_pct", "dist_sma200_pct", "macd_hist", "supertrend_dir"]
              : columnGroup === "preset"
                ? presetViewColumns
                : columnGroup === "dividends"
                  ? DIVIDENDS_COLUMNS
                  : columnGroup === "scores_iv"
                    ? SCORES_IV_COLUMNS
                    : customColumns;
    return ensureSortColumnVisible(base, groupCols, sortBy, { hasCompositeRank });
  }, [columnGroup, customColumns, presetViewColumns, sortBy, hasCompositeRank]);

  const {
    orderedColumns: orderedScreenerCols,
    isCustomOrder: isCustomScreenerOrder,
    resetColumnOrder: resetScreenerOrder,
    getDragProps: getScreenerDragProps,
  } = useTableColumnOrderAndSort({
    tableId: `screener-cols-${columnGroup}`,
    availableColumns: availableScreenerCols,
  });

  function getStaticScreenerColMeta(colId: string): {
    label: string;
    termId: string;
    align: "left" | "right" | "center";
    sortable: boolean;
  } | null {
    switch (colId) {
      case "symbol":
        return { label: "Titre", termId: "col_asset", align: "left", sortable: true };
      case "price":
        return { label: "Cours", termId: "col_price", align: "right", sortable: true };
      case "change_1d_pct":
        return { label: "1J", termId: "change_1d_pct", align: "right", sortable: true };
      case "change_1y_pct":
        return { label: "1A", termId: "change_1y_pct", align: "right", sortable: true };
      case "sparkline":
        return { label: "Tendance", termId: "sparkline_3m", align: "left", sortable: false };
      case "market_cap":
        return { label: "Cap.", termId: "market_cap", align: "right", sortable: true };
      case "pe_ttm":
        return { label: columnGroup === "valuation" ? "PER TTM" : "PER", termId: "pe_ttm", align: "right", sortable: true };
      case "pe_forward":
        return { label: "PER Fwd", termId: "pe_forward", align: "right", sortable: true };
      case "peg_ratio":
        return { label: "PEG", termId: "peg_ratio", align: "right", sortable: true };
      case "ev_ebitda":
        return { label: "VE/EBITDA", termId: "ev_ebitda", align: "right", sortable: true };
      case "fcf_yield_pct":
        return { label: "FCF Yield", termId: "fcf_yield_pct", align: "right", sortable: true };
      case "dividend_yield_pct":
        return { label: columnGroup === "valuation" ? "Div." : "Rdt %", termId: "dividend_yield_pct", align: "right", sortable: true };
      case "mos_intrinsic_pct":
        return { label: "MoS %", termId: "mos_intrinsic_pct", align: "right", sortable: true };
      case "roic_pct":
        return { label: "ROIC", termId: "roic_pct", align: "right", sortable: true };
      case "roe_pct":
        return { label: "ROE", termId: "roe_pct", align: "right", sortable: true };
      case "op_margin_pct":
        return { label: "Marge Op.", termId: "op_margin_pct", align: "right", sortable: true };
      case "net_debt_ebitda":
        return { label: "DN/EBITDA", termId: "net_debt_ebitda", align: "right", sortable: true };
      case "rev_cagr_3y_pct":
        return { label: "CA 3A", termId: "rev_cagr_3y_pct", align: "right", sortable: true };
      case "ih_score":
        return { label: "IH /9", termId: "ih_score", align: "right", sortable: true };
      case "piotroski_f":
        return { label: "Piotroski", termId: "piotroski_f", align: "right", sortable: true };
      case "altman_z":
        return { label: "Altman Z", termId: "altman_z", align: "right", sortable: true };
      case "isopressure_p5":
        return { label: "Iso 5", termId: "isopressure_p5", align: "right", sortable: true };
      case "isopressure_p20":
        return { label: "Iso 20", termId: "isopressure_p20", align: "right", sortable: true };
      case "isopressure_p50":
        return { label: "Iso 50", termId: "isopressure_p50", align: "right", sortable: true };
      case "isopressure_20_50_diff":
        return { label: "Iso 20/50", termId: "isopressure_20_50_diff", align: "left", sortable: true };
      case "rsi_14":
        return { label: "RSI 14", termId: "rsi_14", align: "right", sortable: true };
      case "dist_sma50_pct":
        return { label: "vs SMA50", termId: "dist_sma50_pct", align: "right", sortable: true };
      case "dist_sma200_pct":
        return { label: "vs SMA200", termId: "dist_sma200_pct", align: "right", sortable: true };
      case "macd_hist":
        return { label: "MACD", termId: "macd_hist", align: "right", sortable: true };
      case "supertrend_dir":
        return { label: "Supertrend", termId: "supertrend", align: "left", sortable: false };
      case "chart_action":
        return { label: "Graph.", termId: "col_actions", align: "center", sortable: false };
      default:
        return null;
    }
  }

  function renderScreenerColCell(row: ScreenerRow, colId: string, target: string) {
    if (colId === "symbol") {
      const fullName = row.name || row.symbol;
      const subLabel =
        [
          row.country,
          row.sector || (row.asset_type === "etf" ? "ETF" : ""),
          row.indices.length > 0 ? row.indices.slice(0, 2).join(", ") : "",
        ]
          .filter(Boolean)
          .join(" · ") || "—";
      const tooltipText = [
        `${fullName} (${row.symbol})`,
        row.exchange ? `Place : ${row.exchange}` : "",
        subLabel !== "—" ? subLabel : "",
      ]
        .filter(Boolean)
        .join(" — ");
      return (
        <td key={colId}>
          <div
            className={styles.stockCell}
            style={{ width: nameColWidth, maxWidth: nameColWidth }}
            title={tooltipText}
          >
            <div className={styles.stockMeta}>
              <strong className={styles.stockName}>{fullName}</strong>
              <div className={styles.stockMetaRow}>
                <span className={styles.symbolBadge}>{row.symbol}</span>
                {row.asset_type === "etf" && <span className={styles.etfBadge}>ETF</span>}
                {row.asset_type === "fund" && <span className={styles.etfBadge}>Fonds</span>}
                {row.exchange && <span className={styles.exchBadge}>{row.exchange}</span>}
                {subLabel !== "—" && <small className={styles.stockSub}>{subLabel}</small>}
              </div>
            </div>
            <div className={styles.stockHoverTooltip} role="tooltip">
              <strong>{fullName}</strong>
              <span>
                {row.symbol}
                {row.exchange ? ` · ${row.exchange}` : ""}
                {subLabel !== "—" ? ` · ${subLabel}` : ""}
              </span>
            </div>
          </div>
        </td>
      );
    }
    if (colId === "price") {
      return (
        <td key={colId} className={styles.numCol}>
          {row.price != null ? (
            <strong>
              {row.price.toFixed(2)} <span className={styles.curr}>{row.currency}</span>
            </strong>
          ) : (
            "—"
          )}
        </td>
      );
    }
    if (colId === "change_1d_pct") {
      return (
        <td key={colId} className={`${styles.numCol} ${(row.change_1d_pct ?? 0) >= 0 ? styles.pos : styles.neg}`}>
          {fmtSignedPct(row.change_1d_pct, 2)}
        </td>
      );
    }
    if (colId === "change_1y_pct") {
      return (
        <td key={colId} className={`${styles.numCol} ${(row.change_1y_pct ?? 0) >= 0 ? styles.pos : styles.neg}`}>
          {fmtSignedPct(row.change_1y_pct, 1)}
        </td>
      );
    }
    if (colId === "sparkline") {
      return (
        <td key={colId}>
          <MiniSparkline points={row.sparkline} />
        </td>
      );
    }
    if (colId === "chart_action") {
      return (
        <td key={colId} className={styles.actionCol} onClick={e => e.stopPropagation()}>
          <button
            type="button"
            className={styles.chartIconBtn}
            onClick={() => void onOpenStock(target, row.name || row.symbol, "chart_tech")}
            title="Ouvrir directement sur le graphique technique"
            aria-label={`Ouvrir le graphique de ${row.name || row.symbol}`}
          >
            <LineChart size={14} />
          </button>
        </td>
      );
    }
    if (columnGroup !== "preset" && columnGroup !== "long_term" && columnGroup !== "dividends" && columnGroup !== "scores_iv" && columnGroup !== "custom") {
      if (colId === "market_cap") return <td key={colId} className={styles.numCol}>{fmtMcap(row.market_cap)}</td>;
      if (colId === "pe_ttm") return <td key={colId} className={styles.numCol}>{fmtNum(row.pe_ttm, 1, "×")}</td>;
      if (colId === "pe_forward") return <td key={colId} className={styles.numCol}>{fmtNum(row.pe_forward, 1, "×")}</td>;
      if (colId === "peg_ratio") return <td key={colId} className={styles.numCol}>{fmtNum(row.peg_ratio, 2)}</td>;
      if (colId === "ev_ebitda") return <td key={colId} className={styles.numCol}>{fmtNum(row.ev_ebitda, 1, "×")}</td>;
      if (colId === "fcf_yield_pct") return <td key={colId} className={styles.numCol}>{fmtNum(row.fcf_yield_pct, 1, "%")}</td>;
      if (colId === "dividend_yield_pct") return <td key={colId} className={styles.numCol}>{fmtNum(row.dividend_yield_pct, 2, "%")}</td>;
      if (colId === "mos_intrinsic_pct") {
        return (
          <td key={colId} className={`${styles.numCol} ${(row.mos_intrinsic_pct ?? 0) >= 15 ? styles.pos : ""}`}>
            {fmtSignedPct(row.mos_intrinsic_pct, 1)}
          </td>
        );
      }
      if (colId === "roic_pct") return <td key={colId} className={styles.numCol}>{fmtNum(row.roic_pct, 1, "%")}</td>;
      if (colId === "roe_pct") return <td key={colId} className={styles.numCol}>{fmtNum(row.roe_pct, 1, "%")}</td>;
      if (colId === "op_margin_pct") return <td key={colId} className={styles.numCol}>{fmtNum(row.op_margin_pct, 1, "%")}</td>;
      if (colId === "net_debt_ebitda") return <td key={colId} className={styles.numCol}>{fmtNum(row.net_debt_ebitda, 2, "×")}</td>;
      if (colId === "rev_cagr_3y_pct") return <td key={colId} className={styles.numCol}>{fmtSignedPct(row.rev_cagr_3y_pct, 1)}</td>;
      if (colId === "ih_score") {
        return (
          <td key={colId} className={styles.numCol}>
            {row.ih_score != null ? (
              columnGroup === "overview" ? (
                <span className={row.ih_score >= 6 ? styles.badgePos : styles.badgeNeutral}>
                  {row.ih_score.toFixed(0)}/9
                </span>
              ) : (
                `${row.ih_score.toFixed(0)}/9`
              )
            ) : (
              "—"
            )}
          </td>
        );
      }
      if (colId === "piotroski_f") return <td key={colId} className={styles.numCol}>{row.piotroski_f != null ? `${row.piotroski_f.toFixed(0)}/9` : "—"}</td>;
      if (colId === "altman_z") return <td key={colId} className={styles.numCol}>{fmtNum(row.altman_z, 2)}</td>;
      if (colId === "isopressure_p5") return <td key={colId} className={styles.numCol}>{fmtNum(row.isopressure_p5, 1)}</td>;
      if (colId === "isopressure_p20") return <td key={colId} className={styles.numCol}>{fmtNum(row.isopressure_p20, 1)}</td>;
      if (colId === "isopressure_p50") return <td key={colId} className={styles.numCol}>{fmtNum(row.isopressure_p50, 1)}</td>;
      if (colId === "isopressure_20_50_diff") return <td key={colId}>{renderIso2050Badge(row)}</td>;
      if (colId === "rsi_14") {
        return (
          <td key={colId} className={styles.numCol}>
            {row.rsi_14 != null ? (
              columnGroup === "overview" ? (
                <span
                  className={
                    row.rsi_14 <= 35
                      ? styles.badgePos
                      : row.rsi_14 >= 70
                        ? styles.badgeNeg
                        : styles.badgeNeutral
                  }
                >
                  {row.rsi_14.toFixed(1)}
                </span>
              ) : (
                fmtNum(row.rsi_14, 1)
              )
            ) : (
              "—"
            )}
          </td>
        );
      }
      if (colId === "dist_sma50_pct") {
        return (
          <td key={colId} className={`${styles.numCol} ${(row.dist_sma50_pct ?? 0) >= 0 ? styles.pos : styles.neg}`}>
            {fmtSignedPct(row.dist_sma50_pct, 1)}
          </td>
        );
      }
      if (colId === "dist_sma200_pct") {
        return (
          <td key={colId} className={`${styles.numCol} ${(row.dist_sma200_pct ?? 0) >= 0 ? styles.pos : styles.neg}`}>
            {fmtSignedPct(row.dist_sma200_pct, 1)}
          </td>
        );
      }
      if (colId === "macd_hist") {
        return (
          <td key={colId} className={`${styles.numCol} ${(row.macd_hist ?? 0) >= 0 ? styles.pos : styles.neg}`}>
            {fmtNum(row.macd_hist, 3)}
          </td>
        );
      }
      if (colId === "supertrend_dir") {
        return (
          <td key={colId}>
            {row.supertrend_dir === 1 ? (
              <span className={styles.badgePos}>Haussier</span>
            ) : row.supertrend_dir === -1 ? (
              <span className={styles.badgeNeg}>Baissier</span>
            ) : (
              "—"
            )}
          </td>
        );
      }
    }
    const fMeta = fieldsByKey.get(colId);
    const isTextCol = colId === "us_advice" || colId === "us_categories";
    const cell = formatScreenerCellValue(row, colId, fMeta);
    const badgeClass =
      cell.tone === "badgePos"
        ? styles.badgePos
        : cell.tone === "badgeNeg"
          ? styles.badgeNeg
          : cell.tone === "badgeNeutral"
            ? styles.badgeNeutral
            : cell.tone === "rank"
              ? styles.badgeRank
              : "";
    const textClass = cell.tone === "pos" ? styles.pos : cell.tone === "neg" ? styles.neg : "";
    return (
      <td
        key={`${row.symbol}-${colId}`}
        className={`${isTextCol ? "" : styles.numCol} ${textClass}`.trim()}
        title={cell.title}
      >
        {badgeClass ? <span className={badgeClass}>{cell.text}</span> : cell.text}
      </td>
    );
  }

  return (
    <div className={styles.root}>
      {/* En-tête Univers & Couverture */}
      <div className={styles.topCard}>
        <div className={styles.topHeader}>
          <div className={styles.titleBlock}>
            <span className={styles.titleIcon}>
              <SlidersHorizontal size={17} />
            </span>
            <div>
              <h3>Screener Boursier · Fondamentaux &amp; Technique</h3>
              <p className={styles.subtitle}>
                Filtrage instantané multi-unités (Jour · Semaine · Mois · 3 Mois) · IsoPressure &amp; fondamentaux en entrepôt SQLite
              </p>
            </div>
          </div>

          <div className={styles.coveragePills}>
            <div className={styles.tfSelectorGroup} role="group" aria-label="Unité des indicateurs techniques">
              <span className={styles.tfLabel}>Unité tech.</span>
              {TIMEFRAME_OPTIONS.map(opt => (
                <button
                  key={opt.key}
                  type="button"
                  className={`${styles.tfBtn} ${timeframe === opt.key ? styles.tfBtnActive : ""}`}
                  onClick={() => setTimeframe(opt.key)}
                  title={`Calculer et afficher les indicateurs techniques en barres « ${opt.label} »`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <span className={styles.coveragePill} title="Titres indexés dans la table matérialisée du Screener">
              <Database size={12} />
              <strong>{coverage?.total_snapshots ?? 0}</strong> indexés
            </span>
            <span className={styles.coveragePill} title="Titres disposant de leurs ratios fondamentaux et scores en cache">
              Fondamentaux : <strong>{coverage?.with_fundamentals ?? 0}</strong>
            </span>
          </div>
        </div>

        {/* Contrôles d'univers & recherche */}
        <div className={styles.universeRow}>
          <div className={styles.controlGroup}>
            <label className={styles.label}>Univers</label>
            <select
              className={styles.select}
              value={universeType}
              onChange={e => {
                const next = e.target.value as "all" | "watchlist";
                setUniverseType(next);
                if (next === "watchlist") {
                  setUniverseValue(activeListId || watchlists[0]?.id || "");
                } else {
                  setUniverseValue("");
                }
              }}
            >
              <option value="all">Tout l&apos;entrepôt local</option>
              <option value="watchlist">Ma liste de suivi</option>
            </select>

            {universeType === "watchlist" && (
              <select
                className={styles.select}
                value={universeValue}
                onChange={e => setUniverseValue(e.target.value)}
                aria-label="Choisir une liste de suivi"
              >
                {watchlists.map(wl => (
                  <option key={wl.id} value={wl.id}>
                    {wl.name} ({wl.items_count})
                  </option>
                ))}
              </select>
            )}

            <div className={styles.tfSelectorGroup} role="group" aria-label="Type d'instrument">
              {(
                [
                  ["", "Tous", coverage?.total_snapshots ?? 0],
                  ["stock", "Actions", coverage?.stock_count ?? 0],
                  ["etf", "ETFs", coverage?.etf_count ?? 0],
                  ["fund", "Fonds", coverage?.fund_count ?? 0],
                ] as const
              ).map(([typeVal, typeLabel, cnt]) => (
                <button
                  key={typeVal || "all"}
                  type="button"
                  className={`${styles.tfBtn} ${assetType === typeVal ? styles.tfBtnActive : ""}`}
                  onClick={() => {
                    setAssetType(typeVal);
                    if ((typeVal === "fund" || typeVal === "etf") && columnGroup !== "custom") {
                      setColumnGroup("long_term");
                      setSortBy("sharpe_5y");
                      setSortDir("desc");
                    }
                  }}
                >
                  {typeLabel} ({cnt.toLocaleString("fr-FR")})
                </button>
              ))}
            </div>

            <div className={styles.searchWrap}>
              <Search size={13} className={styles.searchIcon} />
              <input
                type="text"
                className={styles.searchInput}
                placeholder="Filtrer ticker ou nom..."
                value={searchText}
                onChange={e => setSearchText(e.target.value)}
              />
            </div>

            <label className={styles.checkboxLabel}>
              <input
                type="checkbox"
                checked={onlyWithFundamentals}
                onChange={e => setOnlyWithFundamentals(e.target.checked)}
              />
              <span>Fondamentaux seuls</span>
            </label>
          </div>

          <div className={styles.syncActions}>
            {onBacktestFilter && (
              <button
                type="button"
                className={styles.secondaryBtn}
                onClick={() => onBacktestFilter(capturedFilterConfig, activePreset?.name || "Filtre Screener")}
                title="Transférer les règles de ce filtre dans Backtest (VectorBT PRO Point-in-Time)"
              >
                <FlaskConical size={13} />
                <span>Backtester ce filtre</span>
              </button>
            )}
            {onOpenDataSync && (
              <button
                type="button"
                className={styles.secondaryBtn}
                onClick={onOpenDataSync}
                title="Ouvrir Données & Sécurité (Cours quotidiens, ETFs, Fondamentaux, Sauvegardes)"
              >
                <Database size={13} />
                <span>Données &amp; Sécurité</span>
              </button>
            )}
          </div>
        </div>

        {/* Filtres combinables multi-marchés : Indices, Zones, Pays (ex. France + Italie), Bourses, Secteur, Devise, Cap. */}
        <div className={styles.geoFiltersRow}>
          <span className={styles.label}>Marchés</span>

          <FinanceScreenerMultiSelect
            label="Pays"
            placeholder="Tous les pays"
            options={countrySelectOptions}
            selected={selectedCountries}
            onChange={setSelectedCountries}
          />

          {exchangeSelectOptions.length > 0 && (
            <FinanceScreenerMultiSelect
              label="Bourses"
              placeholder="Toutes les bourses"
              options={exchangeSelectOptions}
              selected={selectedExchanges}
              onChange={setSelectedExchanges}
            />
          )}

          {zoneSelectOptions.length > 0 && (
            <FinanceScreenerMultiSelect
              label="Zones"
              placeholder="Toutes les zones"
              options={zoneSelectOptions}
              selected={selectedZones}
              onChange={zones => {
                presetZonesAppliedRef.current = false;
                setSelectedZones(zones);
              }}
            />
          )}

          <FinanceScreenerMultiSelect
            label="Indices"
            placeholder="Tous les indices"
            options={indexSelectOptions}
            selected={selectedIndices}
            onChange={setSelectedIndices}
          />

          {coverage && coverage.sectors.length > 0 && (
            <select
              className={`${styles.select} ${sectorFilter ? styles.selectActive : ""}`}
              value={sectorFilter}
              onChange={e => setSectorFilter(e.target.value)}
              aria-label="Filtrer par secteur"
              title="Filtrer par secteur d'activité"
            >
              <option value="">Tous les secteurs</option>
              {coverage.sectors.map(sec => (
                <option key={sec} value={sec}>
                  {sec}
                </option>
              ))}
            </select>
          )}

          {coverage && coverage.currencies.length > 0 && (
            <select
              className={`${styles.select} ${currencyFilter ? styles.selectActive : ""}`}
              value={currencyFilter}
              onChange={e => setCurrencyFilter(e.target.value)}
              aria-label="Filtrer par devise"
              title="Filtrer par devise de cotation"
            >
              <option value="">Toutes devises</option>
              {coverage.currencies.map(cur => (
                <option key={cur} value={cur}>
                  {cur}
                </option>
              ))}
            </select>
          )}

          {coverage?.cap_categories && coverage.cap_categories.length > 0 && (
            <select
              className={`${styles.select} ${capCategoryFilter ? styles.selectActive : ""}`}
              value={capCategoryFilter}
              onChange={e => setCapCategoryFilter(e.target.value)}
              aria-label="Filtrer par taille de capitalisation"
              title="Filtrer par taille de capitalisation"
            >
              <option value="">Toutes cap.</option>
              {coverage.cap_categories.map(cap => (
                <option key={cap.code} value={cap.code}>
                  {cap.label} ({cap.count})
                </option>
              ))}
            </select>
          )}
        </div>

        {(selectedCountries.length > 0 ||
          selectedExchanges.length > 0 ||
          selectedZones.length > 0 ||
          selectedIndices.length > 0) && (
          <div className={styles.activeMarketChipsRow} aria-label="Marchés sélectionnés">
            {selectedCountries.map(code => {
              const lbl = countrySelectOptions.find(o => o.value === code)?.label || code;
              return (
                <button
                  key={`c-${code}`}
                  type="button"
                  className={styles.activeMarketChip}
                  onClick={() => setSelectedCountries(prev => prev.filter(x => x !== code))}
                  title="Retirer ce pays"
                >
                  <span>{lbl}</span>
                  <X size={11} />
                </button>
              );
            })}
            {selectedExchanges.map(code => {
              const lbl = exchangeSelectOptions.find(o => o.value === code)?.label || code;
              return (
                <button
                  key={`e-${code}`}
                  type="button"
                  className={styles.activeMarketChip}
                  onClick={() => setSelectedExchanges(prev => prev.filter(x => x !== code))}
                  title="Retirer cette place boursière"
                >
                  <span>{lbl}</span>
                  <X size={11} />
                </button>
              );
            })}
            {selectedZones.map(code => {
              const lbl = zoneSelectOptions.find(o => o.value === code)?.label || code;
              return (
                <button
                  key={`z-${code}`}
                  type="button"
                  className={styles.activeMarketChip}
                  onClick={() => setSelectedZones(prev => prev.filter(x => x !== code))}
                  title="Retirer cette zone"
                >
                  <span>{lbl}</span>
                  <X size={11} />
                </button>
              );
            })}
            {selectedIndices.map(code => {
              const lbl = indexSelectOptions.find(o => o.value === code)?.label || code;
              return (
                <button
                  key={`i-${code}`}
                  type="button"
                  className={styles.activeMarketChip}
                  onClick={() => setSelectedIndices(prev => prev.filter(x => x !== code))}
                  title="Retirer cet indice"
                >
                  <span>{lbl}</span>
                  <X size={11} />
                </button>
              );
            })}
          </div>
        )}

        {isBgRunning && (
          <div className="finance-sync-progress-box" role="status" aria-live="polite" style={{ marginBottom: 10 }}>
            <div className="finance-sync-progress-head">
              <span className="finance-sync-progress-title">
                <LoaderCircle size={14} className="spin" />
                <strong>Tâche en arrière-plan en cours</strong>
                <span>· {bgProgress?.current_label || "Traitement des données…"}</span>
              </span>
              <span className="finance-sync-progress-pct">
                {bgProgress?.total_steps ? `${bgProgress.percent}%` : ""}
              </span>
            </div>
            <div className="finance-sync-progress-track">
              <div
                className="finance-sync-progress-fill"
                style={{ width: `${Math.max(8, bgProgress?.percent || 10)}%` }}
              />
            </div>
          </div>
        )}

        {/* 24 Presets (6 Familles), Logique & Intérêt, Mode Strict/Assoupli & Pré-filtres d'hygiène */}
        {presets.length > 0 && (
          <FinanceScreenerPresetsBar
            families={presetFamilies}
            presets={presets}
            activePresetId={activePresetId}
            presetMode={presetMode}
            onSelectPreset={handleApplyPreset}
            onChangePresetMode={handleChangePresetMode}
            hasAnyActiveFilter={hasAnyActiveFilter}
            onResetAll={handleResetFilters}
            liquidityEnabled={liquidityEnabled}
            onToggleLiquidity={setLiquidityEnabled}
            minTurnoverKeur={minTurnoverKeur}
            onChangeMinTurnoverKeur={setMinTurnoverKeur}
            excludeFinancialsReits={excludeFinancialsReits}
            onToggleExcludeFinancialsReits={setExcludeFinancialsReits}
            excludeUtilities={excludeUtilities}
            onToggleExcludeUtilities={setExcludeUtilities}
            beneishGuardrail={beneishGuardrail}
            onToggleBeneishGuardrail={setBeneishGuardrail}
            adviceFilter={adviceFilter}
            onChangeAdviceFilter={setAdviceFilter}
            categoryFilter={categoryFilter}
            onChangeCategoryFilter={setCategoryFilter}
            scoringMethod={scoringMethod}
            onChangeScoringMethod={setScoringMethod}
            sectorNeutral={sectorNeutral}
            onToggleSectorNeutral={setSectorNeutral}
            antiValueTrapGate={antiValueTrapGate}
            onToggleAntiValueTrapGate={setAntiValueTrapGate}
            onOpenHelp={onOpenHelp}
            activePersonalHasChanges={activePersonalHasChanges}
            savingQuickUpdate={savingQuickUpdate}
            onOpenSaveModal={(saveTarget = "new") =>
              setSavedModalState({ open: true, tab: "save", saveTarget })
            }
            onOpenManageModal={() =>
              setSavedModalState({ open: true, tab: "manage", saveTarget: "new" })
            }
            onQuickUpdateActivePersonal={() => void handleQuickUpdateActivePersonal()}
          />
        )}
      </div>

      {/* Constructeur de règles */}
      <div className={styles.rulesCard}>
        <div className={styles.rulesHeader}>
          <div className={styles.rulesTitle}>
            <Filter size={14} />
            <strong>
              Critères de sélection ({apiRules.length} actif{apiRules.length > 1 ? "s" : ""}) · Unité par défaut :{" "}
              {TIMEFRAME_SHORT[timeframe]}
            </strong>
          </div>
          <div className={styles.rulesButtons}>
            <button type="button" className={styles.addRuleBtn} onClick={handleAddMetricRule}>
              <Plus size={13} /> Critère
            </button>
            <button type="button" className={styles.addRuleBtn} onClick={() => handleAddCompareRule("isopressure")}>
              <Plus size={13} /> IsoPressure 20 &gt; 50
            </button>
            <button type="button" className={styles.addRuleBtn} onClick={() => handleAddCompareRule("price")}>
              <Plus size={13} /> Comparer Cours / MM
            </button>
            <button
              type="button"
              className={styles.addRuleBtn}
              onClick={() => setSavedModalState({ open: true, tab: "save", saveTarget: "new" })}
              title="Enregistrer et classer ces critères dans Filtres persos"
            >
              <BookmarkPlus size={13} /> Sauvegarder dans Filtres persos
            </button>
            <button
              type="button"
              className={styles.addRuleBtn}
              onClick={() => setSavedModalState({ open: true, tab: "manage", saveTarget: "new" })}
              title="Classer, renommer ou réordonner vos Filtres persos"
            >
              <FolderTree size={13} /> Filtres persos ({personalPresets.length})
            </button>
          </div>
        </div>

        <FinanceScreenerSortPicker
          fields={fields}
          sortBy={sortBy}
          sortDir={sortDir}
          hasCompositeRank={hasCompositeRank}
          injectedSortCol={injectedSortCol}
          onSelectSortField={handleSelectSortField}
          onToggleSortDir={() => setSortDir(prev => (prev === "desc" ? "asc" : "desc"))}
        />

        {rules.length === 0 ? (
          <p className={styles.emptyRulesHint}>
            Aucun filtre actif : toutes les valeurs de l&apos;univers s&apos;affichent. Choisissez un preset (ex.{" "}
            <strong>IsoPressure 20 &gt; 50</strong>) ou ajoutez un critère en choisissant son unité (Jour, Semaine, Mois ou 3 Mois).
          </p>
        ) : (
          <div className={styles.rulesList}>
            {rules.map(r => {
              if (r.kind === "compare") {
                return (
                  <div key={r.id} className={styles.ruleRow}>
                    <span className={styles.ruleKindBadge}>Comparaison</span>
                    <select
                      className={styles.select}
                      value={r.left}
                      onChange={e => handleUpdateRule(r.id, { left: e.target.value })}
                    >
                      {comparableGrouped.isoItems.length > 0 && (
                        <optgroup label="IsoPressure">
                          {comparableGrouped.isoItems.map(f => (
                            <option key={f.key} value={f.key}>
                              {f.label}
                            </option>
                          ))}
                        </optgroup>
                      )}
                      {comparableGrouped.growthItems.length > 0 && (
                        <optgroup label="Croissance YoY">
                          {comparableGrouped.growthItems.map(f => (
                            <option key={f.key} value={f.key}>
                              {f.label}
                            </option>
                          ))}
                        </optgroup>
                      )}
                      {comparableGrouped.piotroskiItems.length > 0 && (
                        <optgroup label="Piotroski N vs N-1">
                          {comparableGrouped.piotroskiItems.map(f => (
                            <option key={f.key} value={f.key}>
                              {f.label}
                            </option>
                          ))}
                        </optgroup>
                      )}
                      <optgroup label="Cours & Moyennes Mobiles">
                        {comparableGrouped.priceItems.map(f => (
                          <option key={f.key} value={f.key}>
                            {f.label}
                          </option>
                        ))}
                      </optgroup>
                    </select>
                    <FinanceIndicatorHelpButton termKey={r.left} compact />
                    <select
                      className={styles.opSelect}
                      value={r.op}
                      onChange={e => handleUpdateRule(r.id, { op: e.target.value })}
                    >
                      {COMPARE_OPS.map(o => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      step="0.1"
                      className={styles.numInput}
                      style={{ width: 64 }}
                      placeholder="1.0×"
                      title="Coefficient multiplicateur optionnel sur le champ de droite (ex. 1.5 pour EBIT YoY ≥ 1,5 × CA YoY)"
                      value={r.multiplier}
                      onChange={e => handleUpdateRule(r.id, { multiplier: e.target.value })}
                    />
                    <select
                      className={styles.select}
                      value={r.right}
                      onChange={e => handleUpdateRule(r.id, { right: e.target.value })}
                    >
                      {comparableGrouped.isoItems.length > 0 && (
                        <optgroup label="IsoPressure">
                          {comparableGrouped.isoItems.map(f => (
                            <option key={f.key} value={f.key}>
                              {f.label}
                            </option>
                          ))}
                        </optgroup>
                      )}
                      {comparableGrouped.growthItems.length > 0 && (
                        <optgroup label="Croissance YoY">
                          {comparableGrouped.growthItems.map(f => (
                            <option key={f.key} value={f.key}>
                              {f.label}
                            </option>
                          ))}
                        </optgroup>
                      )}
                      {comparableGrouped.piotroskiItems.length > 0 && (
                        <optgroup label="Piotroski N vs N-1">
                          {comparableGrouped.piotroskiItems.map(f => (
                            <option key={f.key} value={f.key}>
                              {f.label}
                            </option>
                          ))}
                        </optgroup>
                      )}
                      <optgroup label="Cours & Moyennes Mobiles">
                        {comparableGrouped.priceItems.map(f => (
                          <option key={f.key} value={f.key}>
                            {f.label}
                          </option>
                        ))}
                      </optgroup>
                    </select>
                    <FinanceIndicatorHelpButton termKey={r.right} compact />
                    <select
                      className={styles.ruleTfSelect}
                      value={r.timeframe}
                      onChange={e => handleUpdateRule(r.id, { timeframe: e.target.value as "" | ScreenerTimeframe })}
                      title="Unité de temps de cette règle (par défaut : unité globale du screener)"
                      aria-label="Unité de temps de la règle"
                    >
                      <option value="">Unité : {TIMEFRAME_SHORT[timeframe]}</option>
                      {TIMEFRAME_OPTIONS.map(opt => (
                        <option key={opt.key} value={opt.key}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className={styles.deleteRuleBtn}
                      onClick={() => handleRemoveRule(r.id)}
                      aria-label="Supprimer cette règle"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                );
              }

              const meta = fieldsByKey.get(r.field);
              const isSignal = r.kind === "signal" || meta?.type === "signal";
              const supportsTf = Boolean(meta?.supports_timeframe);

              return (
                <div key={r.id} className={styles.ruleRow}>
                  <span className={styles.ruleKindBadge}>{isSignal ? "Signal" : "Critère"}</span>
                  <select
                    className={styles.select}
                    value={r.field}
                    onChange={e => handleUpdateRule(r.id, { field: e.target.value })}
                  >
                    {fieldsGrouped.map(grp => (
                      <optgroup key={grp.category} label={grp.label}>
                        {grp.items.map(f => (
                          <option key={f.key} value={f.key}>
                            {f.label}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                  <FinanceIndicatorHelpButton termKey={r.field} compact />

                  {isSignal ? (
                    <select
                      className={styles.select}
                      value={r.value}
                      onChange={e => handleUpdateRule(r.id, { value: e.target.value })}
                    >
                      {(meta?.options || []).map(opt => (
                        <option key={opt.value} value={String(opt.value)}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <>
                      <select
                        className={styles.opSelect}
                        value={r.op}
                        onChange={e => handleUpdateRule(r.id, { op: e.target.value })}
                      >
                        {METRIC_OPS.map(o => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                      <input
                        type="number"
                        step="any"
                        className={styles.numInput}
                        placeholder="Valeur"
                        value={r.value}
                        onChange={e => handleUpdateRule(r.id, { value: e.target.value })}
                      />
                      {r.op === "between" && (
                        <>
                          <span className={styles.muted}>et</span>
                          <input
                            type="number"
                            step="any"
                            className={styles.numInput}
                            placeholder="Max"
                            value={r.valueMax}
                            onChange={e => handleUpdateRule(r.id, { valueMax: e.target.value })}
                          />
                        </>
                      )}
                    </>
                  )}

                  {supportsTf && (
                    <select
                      className={styles.ruleTfSelect}
                      value={r.timeframe}
                      onChange={e => handleUpdateRule(r.id, { timeframe: e.target.value as "" | ScreenerTimeframe })}
                      title="Unité de temps de cette règle (par défaut : unité globale du screener)"
                      aria-label="Unité de temps de la règle"
                    >
                      <option value="">Unité : {TIMEFRAME_SHORT[timeframe]}</option>
                      {TIMEFRAME_OPTIONS.map(opt => (
                        <option key={opt.key} value={opt.key}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  )}

                  {meta?.description && (
                    <span className={styles.ruleHint} title={meta.description}>
                      {meta.description}
                    </span>
                  )}

                  <button
                    type="button"
                    className={styles.deleteRuleBtn}
                    onClick={() => handleRemoveRule(r.id)}
                    aria-label="Supprimer cette règle"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {banner && <div className={styles.bannerInfo}>{banner}</div>}
      {error && (
        <div className={styles.bannerError} role="alert">
          ⚠️ {error}
        </div>
      )}

      {/* Barre de résultats & groupes de colonnes */}
      <div className={styles.resultsCard}>
        <div className={styles.resultsToolbar}>
          <div className={styles.resultsCount}>
            {loading && <LoaderCircle size={14} className="spin" />}
            <strong>{total}</strong> résultat{total > 1 ? "s" : ""}
            <span className={styles.muted}>
              sur {universeTotal} titre{universeTotal > 1 ? "s" : ""} · Technique :{" "}
              <strong>{TIMEFRAME_SHORT[timeframe]}</strong>
            </span>
          </div>

          {missingCount > 0 && (
            assetType === "etf" ? (
              <div className={styles.fillMissingGroup}>
                <span className={styles.muted} title="ETFs référencés sans cours chargés">
                  {missingCount} ETF(s) sans cours
                </span>
                {onOpenDataSync && (
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    onClick={onOpenDataSync}
                    title="Ouvrir Données & Sécurité pour charger les cours des ETFs"
                  >
                    <Database size={13} />
                    <span>Charger dans Données &amp; Sécurité</span>
                  </button>
                )}
              </div>
            ) : (
              <div className={styles.fillMissingGroup}>
                <span className={styles.muted} title="Titres référencés depuis la liste de la bourse, sans cours chargés">
                  {missingCount} sans données
                </span>
                <select
                  className={styles.opSelect}
                  value={fillBatchSize}
                  onChange={e => setFillBatchSize(Number(e.target.value))}
                  aria-label="Nombre de titres à compléter"
                  disabled={fillingMissing || isBgRunning || isOffline}
                  title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
                >
                  {[25, 50, 100].map(n => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  onClick={() => void handleFillMissing()}
                  disabled={fillingMissing || isBgRunning || isOffline}
                  title={
                    isOffline
                      ? OFFLINE_DISABLED_REASON
                      : `Charge en arrière-plan les cours et fondamentaux EODHD d'un lot de titres sans données correspondant aux filtres actuels (≈ ${(Math.min(fillBatchSize, missingCount) * 11).toLocaleString("fr-FR")} calls EODHD : 1 historique + 10 fondamentaux par titre)`
                  }
                >
                  {fillingMissing || isBgRunning ? <LoaderCircle size={13} className="spin" /> : <Database size={13} />}
                  <span>
                    Compléter {Math.min(fillBatchSize, missingCount)} (≈ {(Math.min(fillBatchSize, missingCount) * 11).toLocaleString("fr-FR")} calls)
                  </span>
                </button>
              </div>
            )
          )}

          <div className={styles.colGroupTabs} role="tablist" aria-label="Vue des colonnes">
            {presetViewColumns.length > 0 && (
              <button
                type="button"
                role="tab"
                aria-selected={columnGroup === "preset"}
                className={`${styles.colGroupBtn} ${columnGroup === "preset" ? styles.colGroupBtnActive : ""}`}
                onClick={() => setColumnGroup("preset")}
                title="Affiche le Score de Rang (/100) et les métriques exactes du preset actif"
              >
                Vue Preset
              </button>
            )}
            {(
              [
                ["overview", "Synthèse"],
                ["long_term", "Perfs 1A–20A & Sharpe"],
                ["valuation", "Valorisation"],
                ["quality", "Qualité"],
                ["dividends", "Dividendes"],
                ["scores_iv", "31 Scores & VI"],
                ["technical", `Tech. (${TIMEFRAME_SHORT[timeframe]})`],
                ["custom", `Mes Colonnes (${customColumns.length})`],
              ] as const
            ).map(([gid, label]) => (
              <button
                key={gid}
                type="button"
                role="tab"
                aria-selected={columnGroup === gid}
                className={`${styles.colGroupBtn} ${columnGroup === gid ? styles.colGroupBtnActive : ""}`}
                onClick={() => setColumnGroup(gid)}
              >
                {label}
              </button>
            ))}
          </div>

          <FinanceScreenerColumnPicker
            fields={fields}
            selectedColumns={customColumns}
            onChangeColumns={handleChangeCustomColumns}
            onActivateCustomView={() => setColumnGroup("custom")}
          />

          <button
            type="button"
            className={styles.exportBtn}
            disabled={items.length === 0 || exporting}
            onClick={() => void handleExportWatchlist()}
            title="Enregistre ces résultats dans une liste de suivi pour les parcourir en plein écran"
          >
            {exporting ? <LoaderCircle size={13} className="spin" /> : <Plus size={13} />}
            <span>Envoyer en Watchlist ({Math.min(items.length, 80)})</span>
          </button>
        </div>

        <div className={styles.tableWrap}>
          {items.length === 0 ? (
            <div className={styles.emptyTable}>
              {assetType === "etf" && (coverage?.etf_count ?? 0) === 0 ? (
                <>
                  <p>Aucun ETF n&apos;est encore chargé dans le Screener.</p>
                  <p className={styles.muted}>
                    Rendez-vous dans <strong>Données &amp; Synchro</strong> pour choisir les bourses d&apos;ETFs (Paris, US, Xetra, Londres…) à charger et tenir à jour.
                  </p>
                  {onOpenDataSync && (
                    <button type="button" className={styles.secondaryBtn} onClick={onOpenDataSync} style={{ marginTop: 8 }}>
                      <Database size={13} />
                      <span>Ouvrir Données &amp; Synchro</span>
                    </button>
                  )}
                </>
              ) : coverage && coverage.total_snapshots === 0 ? (
                <>
                  <p>Aucune valeur n&apos;est encore indexée dans le Screener.</p>
                  <p className={styles.muted}>
                    Choisissez un indice ci-dessus (ex. CAC 40) puis cliquez sur <strong>« Enrichir univers »</strong>, ou cliquez sur <strong>« Indexer cache »</strong> si vous avez déjà consulté des valeurs.
                  </p>
                </>
              ) : (
                <>
                  <p>Aucune valeur ne correspond à l&apos;ensemble de vos critères actifs ({TIMEFRAME_SHORT[timeframe]}).</p>
                  {(timeframe === "month" || timeframe === "quarter") && (
                    <p className={styles.muted}>
                      Astuce : les indicateurs longs (ex. IsoPressure 50 ou SMA 50) en <strong>Mois</strong> ou <strong>3 Mois</strong> nécessitent un historique pluriannuel (~5 à 15 ans). Cliquez sur <strong>« Enrichir univers »</strong> pour charger l&apos;historique long.
                    </p>
                  )}
                </>
              )}
            </div>
          ) : (
            <>
              {isCustomScreenerOrder && (
                <div style={{ display: "flex", justifyContent: "flex-end", padding: "6px 10px 0" }}>
                  <FinanceResetColumnsButton visible={isCustomScreenerOrder} onReset={resetScreenerOrder} />
                </div>
              )}
              <table className={styles.table}>
                <thead>
                  <tr>
                    {(orderedScreenerCols
                    ).map(colKey => {
                      const fMeta = fieldsByKey.get(colKey);
                      const spMeta = SPECIAL_TEXT_COLUMNS.find(s => s.key === colKey);
                      const isTextCol = Boolean(spMeta);
                      const lookupKey = colKey.replace(/^(score|iv):/, "");
                      const staticMeta =
                        columnGroup !== "preset" && columnGroup !== "long_term" && columnGroup !== "dividends" && columnGroup !== "scores_iv" && columnGroup !== "custom"
                          ? getStaticScreenerColMeta(colKey)
                          : colKey === "symbol" || colKey === "price" || colKey === "change_1d_pct" || colKey === "change_1y_pct" || colKey === "sparkline" || colKey === "chart_action"
                            ? getStaticScreenerColMeta(colKey)
                            : null;
                      const headerLabel = staticMeta ? staticMeta.label : shortColumnHeader(colKey, fMeta);
                      const alignDir = staticMeta ? staticMeta.align : isTextCol ? "left" : "right";
                      const canSort = staticMeta ? staticMeta.sortable : !isTextCol;
                      const dragProps = getScreenerDragProps(colKey);
                      return (
                        <FinanceColumnHeader
                          key={colKey}
                          colId={colKey}
                          label={headerLabel}
                          plainTitle={fMeta?.label || spMeta?.label || headerLabel}
                          termId={staticMeta ? staticMeta.termId : lookupKey}
                          fallbackHelpSummary={fMeta?.description || spMeta?.description}
                          align={alignDir}
                          className={
                            colKey === "symbol"
                              ? styles.titleTh
                              : colKey === "chart_action"
                                ? styles.actionCol
                                : alignDir === "right"
                                  ? styles.numCol
                                  : undefined
                          }
                          style={
                            colKey === "symbol"
                              ? { width: nameColWidth, minWidth: nameColWidth, maxWidth: nameColWidth }
                              : undefined
                          }
                          sortable={canSort}
                          activeSortCol={sortBy}
                          activeSortDir={sortDir}
                          onSort={handleToggleSort}
                          extraAfter={
                            colKey === "symbol" ? (
                              <span
                                className={styles.colResizeHandle}
                                role="separator"
                                aria-orientation="vertical"
                                aria-label="Redimensionner la colonne Titre"
                                title="Glisser pour agrandir la colonne Titre (double-clic pour réinitialiser)"
                                onClick={e => e.stopPropagation()}
                                onMouseDown={handleStartResizeNameCol}
                                onDoubleClick={handleResetNameColWidth}
                              />
                            ) : undefined
                          }
                          {...dragProps}
                        />
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {items.map(row => {
                    const target = row.eod_ticker || row.yahoo_symbol || row.symbol;
                    return (
                      <tr
                        key={row.symbol}
                        className={styles.dataRow}
                        onClick={() => void onOpenStock(target, row.name || row.symbol, "fundamentals")}
                      >
                        {orderedScreenerCols.map(colKey => renderScreenerColCell(row, colKey, target))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </>
          )}
        </div>
      </div>

      {savedModalState.open && (
        <FinanceScreenerSavedModal
          initialTab={savedModalState.tab}
          initialSaveTarget={savedModalState.saveTarget}
          personalPresets={personalPresets}
          activePreset={activePreset}
          capturedConfig={capturedFilterConfig}
          fieldsByKey={fieldsByKey}
          onClose={() => setSavedModalState(prev => ({ ...prev, open: false }))}
          onPersonalPresetsUpdated={handlePersonalPresetsUpdated}
          onApplyPreset={preset => handleApplyPreset(preset)}
        />
      )}
    </div>
  );
}
