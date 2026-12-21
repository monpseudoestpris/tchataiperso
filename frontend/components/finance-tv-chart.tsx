"use client";

import {
  CandlestickSeries,
  ColorType,
  createChart,
  createSeriesMarkers,
  HistogramSeries,
  LineSeries,
  TickMarkType,
  type IChartApi,
  type ISeriesApi,
  type Logical,
  type SeriesMarker,
  type SeriesType,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import { BookOpen, ChevronDown, ChevronUp, Eraser, Minus, MousePointer, RotateCcw, Square, Trash2, TrendingUp, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { FinanceDivergenceLiveBanner } from "@/components/finance-divergence-banner";
import { FinanceFundamentalPicker } from "@/components/finance-fundamental-picker";
import {
  FinanceIchimokuGuideModal,
  FinanceIchimokuLiveBanner,
} from "@/components/finance-ichimoku-guide-modal";
import { FinanceIndicatorPicker } from "@/components/finance-indicator-picker";
import { FinanceIndicatorHelpButton } from "@/components/finance-info-tip";
import { buildCustomIndicatorHelpDefinition } from "@/lib/finance-technical-indicators-help";
import type { AnnualComputedHistoryResponse, CustomIndicator, EodBar, FinancialStatements } from "@/lib/api";
import type { BarInterval } from "@/lib/bar-aggregation";
import {
  getFundamentalMetricDef,
  type FundamentalOverlayConfig,
  type WindowEvolutionSummary,
} from "@/lib/chart-fundamentals";
import {
  renderFundamentalOverlaysAndPanes,
  type FundamentalHoverItem,
} from "@/lib/finance-tv-fundamental-series";
import {
  formatDividendHoverSummary,
  type ProjectedBarDividend,
} from "@/lib/chart-dividends";
import {
  formatRelativeSessionLabel,
  type ChartMarkerOverlay,
  type ChartPriceLineOverlay,
} from "@/lib/finance-game-helpers";
import type { GameTimeframe } from "@/lib/finance-game-api";
import {
  dateToLogicalIndex,
  DRAWING_COLORS,
  loadChartDrawings,
  saveChartDrawings,
  type ChartDrawing,
  type DrawingTool,
} from "@/lib/chart-drawings";
import { evaluateCustomIndicator } from "@/lib/custom-indicators";
import {
  attachZoneFill,
  buildBollingerFillSpecs,
  buildCustomOscillatorFillSpecs,
  buildDualCurveFillSpecs,
  buildOscillatorBandFillSpecs,
  buildOverlayLineFillSpecs,
  buildSupertrendFillSpecs,
  buildThresholdSplitFillSpecs,
  getCustomFillReferenceOptions,
  getFillReferenceOptions,
  resolveDefaultCustomFill,
  supportsCustomThresholds,
  type IndicatorFillConfig,
  type IndicatorFillReference,
} from "@/lib/chart-zone-fills";
import {
  DEFAULT_INDICATOR_PARAMS,
  INDICATOR_PARAM_DEFS,
  loadCustomIndicatorFills,
  loadIndicatorParams,
  saveCustomIndicatorFills,
  saveIndicatorParams,
  type ConfigurableIndicatorKey,
  type IndicatorKey,
  type IndicatorParamsMap,
} from "@/lib/indicator-params";
import {
  isQuantOscillatorKey,
  renderQuantOscillatorPane,
  renderQuantOverlays,
} from "@/lib/finance-tv-quant-series";
import {
  isProOscillatorKey,
  renderProOscillatorPane,
  renderProOverlays,
} from "@/lib/finance-tv-pro-series";
import { renderChannelOverlays } from "@/lib/finance-tv-channel-series";
import { renderIchimokuOverlay } from "@/lib/finance-tv-ichimoku-series";
import { attachDivergencePrimitives } from "@/lib/finance-tv-divergence-series";
import { renderPatternOverlays } from "@/lib/finance-tv-patterns-series";
import { analyzeIchimokuState, computeIchimoku } from "@/lib/indicators-ichimoku";
import { scanChartMultiOscillatorDivergences } from "@/lib/indicators-divergences";
import { attachBuyLevelsOverlay } from "@/lib/finance-tv-buy-levels-series";
import { renderSmcOverlay } from "@/lib/finance-tv-smc-series";
import {
  adx,
  atr,
  bollinger,
  cci,
  ema,
  isoPressure,
  macd,
  mfi,
  obv,
  parabolicSar,
  rex,
  roc,
  rsi,
  sma,
  stochastic,
  supertrend,
  vwap,
  williamsR,
  type Num,
} from "@/lib/indicators";

const OVERLAY_KEYS: IndicatorKey[] = [
  "sma20",
  "sma50",
  "sma200",
  "ema20",
  "ema50",
  "boll",
  "keltner",
  "donchian",
  "std_dev_channel",
  "log_reg_channel",
  "smc_luxalgo",
  "acp_trendoscope",
  "candlestick_patterns",
  "buy_levels",
  "divergences",
  "ichimoku",
  "supertrend",
  "supertrend_plus",
  "sr_channels",
  "turtle_revelio",
  "weinstein",
  "minervini",
  "pivots",
  "vwap",
  "sar",
  "volume",
];

const OSCILLATOR_KEYS: IndicatorKey[] = [
  "rsi",
  "laguerre_rsi",
  "macd",
  "wae",
  "rex",
  "isopressure",
  "ttm_squeeze",
  "sqzmom_lb",
  "mansfield",
  "atr_ratio",
  "frog_id",
  "amihud",
  "stoch",
  "willr",
  "cci",
  "mfi",
  "roc",
  "atr",
  "adx",
  "obv",
];

/** "YYYY-MM-DD" reste une date métier ; "YYYY-MM-DD HH:MM" (intraday) devient un timestamp UTC. */
function toTime(date: string): Time {
  if (date.length <= 10) return date;
  return (Date.parse(date.replace(" ", "T") + ":00Z") / 1000) as UTCTimestamp;
}

const MONTHS_SHORT_FR = [
  "janv.", "févr.", "mars", "avr.", "mai", "juin",
  "juil.", "août", "sept.", "oct.", "nov.", "déc.",
];

function formatFrenchTickWithYear(time: Time, tickMarkType: TickMarkType): string | null {
  const iso = timeToIsoKey(time);
  if (iso.length < 10) return null;
  const yyyy = iso.slice(0, 4);
  const yy = iso.slice(2, 4);
  const mmIdx = Number(iso.slice(5, 7)) - 1;
  const mm = iso.slice(5, 7);
  const dd = iso.slice(8, 10);
  if (tickMarkType === TickMarkType.Year) {
    return yyyy;
  }
  if (tickMarkType === TickMarkType.Month && mmIdx >= 0 && mmIdx < 12) {
    return `${MONTHS_SHORT_FR[mmIdx]} ${yy}`;
  }
  if (tickMarkType === TickMarkType.DayOfMonth) {
    return `${dd}/${mm}/${yy}`;
  }
  return null;
}

function timeToIsoKey(time: Time): string {
  if (typeof time === "string") return time.slice(0, 10);
  if (typeof time === "number") {
    return new Date(time * 1000).toISOString().slice(0, 10);
  }
  const mm = String(time.month).padStart(2, "0");
  const dd = String(time.day).padStart(2, "0");
  return `${time.year}-${mm}-${dd}`;
}

function pick(times: Time[], values: Num[]) {
  return values.flatMap((v, i) => (v == null || !Number.isFinite(v) ? [] : [{ time: times[i], value: v }]));
}

type FinanceTvChartProps = {
  bars: EodBar[];
  symbol?: string;
  tabId?: string;
  dark: boolean;
  fullscreen?: boolean;
  customIndicators?: CustomIndicator[];
  activeNativeKeys?: IndicatorKey[];
  onChangeActiveNativeKeys?: (keys: IndicatorKey[]) => void;
  activeCustomIds?: string[];
  onChangeActiveCustomIds?: (ids: string[]) => void;
  indicatorParams?: IndicatorParamsMap;
  onChangeIndicatorParams?: (params: IndicatorParamsMap) => void;
  customFills?: Record<string, IndicatorFillConfig>;
  onChangeCustomFills?: (fills: Record<string, IndicatorFillConfig>) => void;
  onOpenIndicatorEditor?: (indicator?: CustomIndicator | null) => void;
  onDeleteCustomIndicator?: (id: string) => void;
  priceLines?: ChartPriceLineOverlay[];
  markers?: ChartMarkerOverlay[];
  dividendByDate?: ReadonlyMap<string, ProjectedBarDividend>;
  blindCutoffIndex?: number | null;
  blindTimeframe?: GameTimeframe;
  disableDrawingsPersistence?: boolean;
  statements?: FinancialStatements | null;
  statementsLoading?: boolean;
  statementsError?: string | null;
  annualHistory?: AnnualComputedHistoryResponse | null;
  annualHistoryLoading?: boolean;
  annualHistoryError?: string | null;
  onRequestStatements?: () => void;
  barInterval?: BarInterval;
  activeFundamentals?: FundamentalOverlayConfig[];
  onChangeActiveFundamentals?: (configs: FundamentalOverlayConfig[]) => void;
};

type ProjectedDrawing = {
  id: string;
  type: "line" | "hline" | "rect";
  target: string;
  paneTop: number;
  paneHeight: number;
  color: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  priceLabel?: string;
};

type PaneBinding = {
  target: string;
  paneIndex: number;
  series: ISeriesApi<SeriesType>;
};

type MeasuredPane = PaneBinding & {
  top: number;
  height: number;
};

/** Graphique en chandeliers (TradingView lightweight-charts) avec indicateurs natifs, personnalisés et outils de dessin. */
export function FinanceTvChart({
  bars,
  symbol,
  tabId,
  dark,
  fullscreen = false,
  customIndicators = [],
  activeNativeKeys,
  onChangeActiveNativeKeys,
  activeCustomIds,
  onChangeActiveCustomIds,
  indicatorParams,
  onChangeIndicatorParams,
  customFills: controlledCustomFills,
  onChangeCustomFills,
  onOpenIndicatorEditor,
  onDeleteCustomIndicator,
  priceLines,
  markers,
  dividendByDate,
  blindCutoffIndex = null,
  blindTimeframe = "day",
  disableDrawingsPersistence = false,
  statements = null,
  statementsLoading = false,
  statementsError = null,
  annualHistory = null,
  annualHistoryLoading = false,
  annualHistoryError = null,
  onRequestStatements,
  barInterval = "day",
  activeFundamentals,
  onChangeActiveFundamentals,
}: FinanceTvChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candlesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const paneBindingsRef = useRef<PaneBinding[]>([]);
  const rowsRef = useRef<EodBar[]>([]);
  const dividendByDateRef = useRef<ReadonlyMap<string, ProjectedBarDividend> | undefined>(dividendByDate);
  const fundamentalHoverMapRef = useRef<Map<string, FundamentalHoverItem[]>>(new Map());
  const [hoveredDividend, setHoveredDividend] = useState<ProjectedBarDividend | null>(null);
  const [hoveredFundamentals, setHoveredFundamentals] = useState<FundamentalHoverItem[]>([]);
  const [fundamentalSummaries, setFundamentalSummaries] = useState<Record<string, WindowEvolutionSummary>>({});
  const [internalFundamentals, setInternalFundamentals] = useState<FundamentalOverlayConfig[]>([]);
  const fundamentals = useMemo(
    () => activeFundamentals ?? internalFundamentals,
    [activeFundamentals, internalFundamentals],
  );
  const updateFundamentals = useCallback(
    (next: FundamentalOverlayConfig[]) => {
      if (onChangeActiveFundamentals) onChangeActiveFundamentals(next);
      else setInternalFundamentals(next);
    },
    [onChangeActiveFundamentals],
  );
  useEffect(() => {
    dividendByDateRef.current = dividendByDate;
  }, [dividendByDate]);
  const [internalActive, setInternalActive] = useState<Set<IndicatorKey>>(new Set(["sma20", "volume", "rsi"]));
  const [internalActiveCustom, setInternalActiveCustom] = useState<Set<string>>(new Set());
  const [internalParams, setInternalParams] = useState<IndicatorParamsMap>(() => loadIndicatorParams());
  const [internalCustomFills, setInternalCustomFills] = useState<Record<string, IndicatorFillConfig>>(() => loadCustomIndicatorFills());
  const [editingParamKey, setEditingParamKey] = useState<ConfigurableIndicatorKey | null>(null);
  const [editingCustomId, setEditingCustomId] = useState<string | null>(null);
  const [toolbarsCollapsed, setToolbarsCollapsed] = useState(false);
  const [prevTabId, setPrevTabId] = useState<string | undefined>(tabId);
  const [prevSymbol, setPrevSymbol] = useState<string | undefined>(symbol);
  const [knownCustomIds, setKnownCustomIds] = useState<string[]>([]);

  const active = useMemo(
    () => (activeNativeKeys !== undefined ? new Set(activeNativeKeys) : internalActive),
    [activeNativeKeys, internalActive],
  );
  const activeCustom = useMemo(
    () => (activeCustomIds !== undefined ? new Set(activeCustomIds) : internalActiveCustom),
    [activeCustomIds, internalActiveCustom],
  );
  const params = indicatorParams ?? internalParams;
  const customFills = controlledCustomFills ?? internalCustomFills;

  if (tabId !== prevTabId) {
    setPrevTabId(tabId);
    setEditingParamKey(null);
    setEditingCustomId(null);
  }

  function updateParams(updater: (prev: IndicatorParamsMap) => IndicatorParamsMap) {
    const next = updater(params);
    if (onChangeIndicatorParams) {
      onChangeIndicatorParams(next);
    } else {
      setInternalParams(next);
    }
    saveIndicatorParams(next);
  }

  function updateCustomFills(
    updater: (prev: Record<string, IndicatorFillConfig>) => Record<string, IndicatorFillConfig>,
  ) {
    const next = updater(customFills);
    if (onChangeCustomFills) {
      onChangeCustomFills(next);
    } else {
      setInternalCustomFills(next);
    }
    saveCustomIndicatorFills(next);
  }

  // Drawing state
  const [tool, setTool] = useState<DrawingTool>("none");
  const [drawColor, setDrawColor] = useState<string>(DRAWING_COLORS[0]);
  const [drawings, setDrawings] = useState<ChartDrawing[]>(() =>
    disableDrawingsPersistence ? [] : loadChartDrawings(symbol),
  );
  const [draft, setDraft] = useState<ChartDrawing | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const dragStartPxRef = useRef<{ x: number; y: number } | null>(null);
  const [overlaySize, setOverlaySize] = useState<{ width: number; height: number }>({ width: 0, height: 0 });
  const [projectedDrawings, setProjectedDrawings] = useState<ProjectedDrawing[]>([]);
  const [projectedDraft, setProjectedDraft] = useState<ProjectedDrawing | null>(null);

  // Sync drawings when symbol or game round changes
  if (tabId !== prevTabId) {
    setPrevTabId(tabId);
    setEditingParamKey(null);
    setEditingCustomId(null);
    if (disableDrawingsPersistence) {
      setDrawings([]);
      setDraft(null);
      setSelectedId(null);
    }
  }

  if (symbol !== prevSymbol) {
    setPrevSymbol(symbol);
    setDrawings(disableDrawingsPersistence ? [] : loadChartDrawings(symbol));
    setDraft(null);
    setSelectedId(null);
  }

  useEffect(() => {
    if (disableDrawingsPersistence) return;
    saveChartDrawings(symbol, drawings);
  }, [symbol, drawings, disableDrawingsPersistence]);

  // En mode non contrôlé, active automatiquement tout nouvel indicateur personnalisé ayant enabled_by_default
  if (activeCustomIds === undefined) {
    const newIds: string[] = [];
    const nextKnown = new Set(knownCustomIds);
    let addedKnown = false;
    for (const ind of customIndicators) {
      if (!nextKnown.has(ind.id)) {
        nextKnown.add(ind.id);
        addedKnown = true;
        if (ind.enabled_by_default) {
          newIds.push(ind.id);
        }
      }
    }
    if (addedKnown) {
      setKnownCustomIds(Array.from(nextKnown));
      if (newIds.length > 0) {
        setInternalActiveCustom(prev => {
          const next = new Set(prev);
          for (const id of newIds) next.add(id);
          return next;
        });
      }
    }
  }

  const [ichimokuGuideOpen, setIchimokuGuideOpen] = useState(false);

  const ichimokuDiagnostic = useMemo(() => {
    if (!active.has("ichimoku")) return null;
    const validRows = bars.filter(
      b => b.close != null && b.open != null && b.high != null && b.low != null,
    );
    const highs = validRows.map(b => b.high as number);
    const lows = validRows.map(b => b.low as number);
    const closes = validRows.map(b => b.close as number);
    const cfg = params.ichimoku;
    const res = computeIchimoku(highs, lows, closes, {
      tenkanPeriod: cfg.tenkanPeriod,
      kijunPeriod: cfg.kijunPeriod,
      senkouBPeriod: cfg.senkouBPeriod,
      displacement: cfg.displacement,
    });
    return analyzeIchimokuState(highs, lows, closes, res);
  }, [active, bars, params.ichimoku]);

  const customResults = useMemo(() => {
    const rows = bars.filter(
      b => b.close != null && b.open != null && b.high != null && b.low != null,
    );
    const out: Record<string, { values?: Num[]; error?: string }> = {};
    for (const ind of customIndicators) {
      if (!activeCustom.has(ind.id)) continue;
      try {
        out[ind.id] = { values: evaluateCustomIndicator(ind.formula, rows) };
      } catch (err) {
        out[ind.id] = { error: err instanceof Error ? err.message : "Erreur de formule." };
      }
    }
    return out;
  }, [bars, customIndicators, activeCustom]);

  const divergenceScan = useMemo(() => {
    if (!active.has("divergences")) return null;
    const validRows = bars.filter(
      b => b.close != null && b.open != null && b.high != null && b.low != null,
    );
    const opens = validRows.map(b => b.open as number);
    const highs = validRows.map(b => b.high as number);
    const lows = validRows.map(b => b.low as number);
    const closes = validRows.map(b => b.close as number);
    const volumes = validRows.map(b => b.volume ?? 0);

    const activePaneTargets = new Set<string>();
    for (const k of OSCILLATOR_KEYS) {
      if (active.has(k)) activePaneTargets.add(k);
    }
    const customOscs: Array<{ id: string; name: string; values: Num[] }> = [];
    for (const ind of customIndicators) {
      if (ind.pane !== "oscillator" || !activeCustom.has(ind.id)) continue;
      const vals = customResults[ind.id]?.values;
      if (vals) {
        activePaneTargets.add(`custom:${ind.id}`);
        customOscs.push({ id: ind.id, name: ind.name, values: vals });
      }
    }

    return scanChartMultiOscillatorDivergences({
      opens,
      highs,
      lows,
      closes,
      volumes,
      params,
      activePaneTargets,
      customOscillators: customOscs,
    });
  }, [active, activeCustom, bars, customIndicators, customResults, params]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const rows = bars.filter(
      b => b.close != null && b.open != null && b.high != null && b.low != null,
    );
    const times = rows.map(b => toTime(b.date));
    const opens = rows.map(b => b.open as number);
    const closes = rows.map(b => b.close as number);
    const highs = rows.map(b => b.high as number);
    const lows = rows.map(b => b.low as number);
    const volumes = rows.map(b => b.volume ?? 0);

    const dateIndexMap = new Map<string, number>();
    if (blindCutoffIndex != null) {
      rows.forEach((b, idx) => {
        dateIndexMap.set(b.date.slice(0, 10), idx);
      });
    }

    const hasFundamentalPriceOverlay = Boolean(
      (statements || annualHistory) &&
        fundamentals.some(f => {
          if (f.placement !== "overlay" || f.displayMode === "margin_of_safety") return false;
          const def = getFundamentalMetricDef(f.metricId);
          // Les valorisations intrinsèques partagent l'axe droit des chandeliers (sauf en mode % YoY)
          if (def?.kind === "intrinsic" && f.displayMode !== "yoy") return false;
          return true;
        }),
    );

    const chart = createChart(el, {
      autoSize: true,
      leftPriceScale: {
        visible: hasFundamentalPriceOverlay,
        borderVisible: hasFundamentalPriceOverlay,
      },
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: dark ? "#cbd5e1" : "#334155",
        panes: { separatorColor: dark ? "#334155" : "#cbd5e1" },
      },
      grid: {
        vertLines: { color: dark ? "#1e293b" : "#f1f5f9" },
        horzLines: { color: dark ? "#1e293b" : "#f1f5f9" },
      },
      timeScale: {
        visible: true,
        borderVisible: true,
        timeVisible: rows.length > 0 && rows[0].date.length > 10,
        tickMarkFormatter:
          blindCutoffIndex != null
            ? (time: Time) => {
                const idx = dateIndexMap.get(timeToIsoKey(time));
                return idx == null ? "" : formatRelativeSessionLabel(idx, blindCutoffIndex, blindTimeframe);
              }
            : (time: Time, tickMarkType: TickMarkType) => formatFrenchTickWithYear(time, tickMarkType),
      },
      ...(blindCutoffIndex != null
        ? {
            localization: {
              timeFormatter: (time: Time) => {
                const idx = dateIndexMap.get(timeToIsoKey(time));
                return idx == null ? "" : formatRelativeSessionLabel(idx, blindCutoffIndex, blindTimeframe);
              },
            },
          }
        : {}),
    });
    chartRef.current = chart;
    rowsRef.current = rows;

    const candles = chart.addSeries(CandlestickSeries, {
      upColor: "#10b981",
      downColor: "#f43f5e",
      borderVisible: false,
      wickUpColor: "#10b981",
      wickDownColor: "#f43f5e",
    });
    candlesRef.current = candles;
    candles.setData(
      rows.map((b, i) => ({
        time: times[i],
        open: b.open as number,
        high: b.high as number,
        low: b.low as number,
        close: b.close as number,
      })),
    );

    if (priceLines && priceLines.length > 0) {
      for (const pl of priceLines) {
        if (!Number.isFinite(pl.price)) continue;
        candles.createPriceLine({
          price: pl.price,
          color: pl.color,
          lineWidth: 1,
          lineStyle: pl.lineStyle ?? 2,
          axisLabelVisible: true,
          title: pl.title,
        });
      }
    }

    const addLine = (values: Num[], color: string, pane = 0, title?: string) => {
      const s = chart.addSeries(
        LineSeries,
        { color, lineWidth: 2, priceLineVisible: false, lastValueVisible: pane > 0, title },
        pane,
      );
      s.setData(pick(times, values));
      return s;
    };

    const plotCustomSeries = (ind: CustomIndicator, values: Num[], paneIndex: number): ISeriesApi<SeriesType> | null => {
      const pts = pick(times, values);
      if (pts.length === 0) return null;

      let primarySeries: ISeriesApi<SeriesType> | null = null;
      if (ind.series_type === "histogram") {
        const hist = chart.addSeries(
          HistogramSeries,
          { color: ind.color, priceLineVisible: false, lastValueVisible: paneIndex > 0, title: ind.name },
          paneIndex,
        );
        hist.setData(
          pts.map(p => ({
            time: p.time,
            value: p.value,
            color: ind.pane === "oscillator" ? (p.value >= 0 ? `${ind.color}cc` : "#f43f5ecc") : ind.color,
          })),
        );
        primarySeries = hist;
      } else if (ind.series_type === "dots") {
        const dots = chart.addSeries(
          LineSeries,
          {
            color: ind.color,
            lineVisible: false,
            pointMarkersVisible: true,
            pointMarkersRadius: 2,
            priceLineVisible: false,
            lastValueVisible: paneIndex > 0,
            title: ind.name,
          },
          paneIndex,
        );
        dots.setData(pts);
        primarySeries = dots;
      } else {
        primarySeries = addLine(values, ind.color, paneIndex, ind.name);
      }

      if (primarySeries) {
        const customFill =
          customFills[ind.id] ??
          resolveDefaultCustomFill(
            ind.pane,
            (ind.guide_lines || []).map(g => g.value),
          );
        if (customFill.enabled) {
          const specs =
            ind.pane === "overlay"
              ? buildOverlayLineFillSpecs(values, customFill, closes, highs, lows)
              : buildCustomOscillatorFillSpecs(
                  values,
                  customFill,
                  (ind.guide_lines || []).map(g => g.value),
                );
          attachZoneFill(primarySeries as ReturnType<typeof addLine>, times, specs, customFill);
        }
      }

      if (primarySeries && Array.isArray(ind.guide_lines)) {
        for (const guide of ind.guide_lines) {
          if (typeof guide?.value === "number" && Number.isFinite(guide.value)) {
            primarySeries.createPriceLine({
              price: guide.value,
              color: guide.color || "#94a3b8",
              lineWidth: 1,
              lineStyle: 2,
              axisLabelVisible: false,
              title: "",
            });
          }
        }
      }
      return primarySeries;
    };

    if (active.has("sma20")) {
      const vals = sma(closes, params.sma20.period);
      const s = addLine(vals, "#3b82f6");
      attachZoneFill(s, times, buildOverlayLineFillSpecs(vals, params.sma20.fill, closes, highs, lows), params.sma20.fill);
    }
    if (active.has("sma50")) {
      const vals = sma(closes, params.sma50.period);
      const s = addLine(vals, "#f59e0b");
      attachZoneFill(s, times, buildOverlayLineFillSpecs(vals, params.sma50.fill, closes, highs, lows), params.sma50.fill);
    }
    if (active.has("sma200")) {
      const vals = sma(closes, params.sma200.period);
      const s = addLine(vals, "#ef4444");
      attachZoneFill(s, times, buildOverlayLineFillSpecs(vals, params.sma200.fill, closes, highs, lows), params.sma200.fill);
    }
    if (active.has("ema20")) {
      const vals = ema(closes, params.ema20.period);
      const s = addLine(vals, "#a855f7");
      attachZoneFill(s, times, buildOverlayLineFillSpecs(vals, params.ema20.fill, closes, highs, lows), params.ema20.fill);
    }
    if (active.has("ema50")) {
      const vals = ema(closes, params.ema50.period);
      const s = addLine(vals, "#ec4899");
      attachZoneFill(s, times, buildOverlayLineFillSpecs(vals, params.ema50.fill, closes, highs, lows), params.ema50.fill);
    }
    if (active.has("vwap")) {
      const vals = vwap(highs, lows, closes, volumes, rows.map(b => b.date.slice(0, 10)));
      const s = addLine(vals, "#0ea5e9");
      attachZoneFill(s, times, buildOverlayLineFillSpecs(vals, params.vwap.fill, closes, highs, lows), params.vwap.fill);
    }
    if (active.has("sar")) {
      const sarVals = parabolicSar(highs, lows, params.sar.step, params.sar.max);
      const sar = chart.addSeries(LineSeries, {
        color: "#f97316",
        lineVisible: false,
        pointMarkersVisible: true,
        pointMarkersRadius: 2,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      sar.setData(pick(times, sarVals));
      attachZoneFill(sar, times, buildOverlayLineFillSpecs(sarVals, params.sar.fill, closes, highs, lows), params.sar.fill);
    }
    if (active.has("boll")) {
      const b = bollinger(closes, params.boll.period, params.boll.mult);
      addLine(b.upper, "#94a3b8");
      const midSeries = addLine(b.mid, "#64748b");
      addLine(b.lower, "#94a3b8");
      attachZoneFill(
        midSeries,
        times,
        buildBollingerFillSpecs(b.upper, b.mid, b.lower, params.boll.fill, closes, highs, lows),
        params.boll.fill,
      );
    }
    if (active.has("supertrend")) {
      const st = supertrend(highs, lows, closes, params.supertrend.period, params.supertrend.multiplier);
      const stSeries = chart.addSeries(LineSeries, {
        lineWidth: 2,
        priceLineVisible: false,
        lastValueVisible: false,
        title: "Supertrend",
      });
      stSeries.setData(
        st.value.flatMap((v, i) =>
          v == null || !Number.isFinite(v)
            ? []
            : [
                {
                  time: times[i],
                  value: v,
                  color: st.direction[i] === 1 ? "#10b981" : "#f43f5e",
                },
              ],
        ),
      );
      attachZoneFill(
        stSeries,
        times,
        buildSupertrendFillSpecs(st.value, st.direction, params.supertrend.fill, closes, highs, lows),
        params.supertrend.fill,
      );
    }

    const datesStr = rows.map(b => b.date);
    const quantMarkers = renderQuantOverlays({
      chart,
      active,
      params,
      times,
      dates: datesStr,
      opens,
      highs,
      lows,
      closes,
      volumes,
    });
    const proMarkers = renderProOverlays({
      chart,
      active,
      params,
      times,
      dates: datesStr,
      opens,
      highs,
      lows,
      closes,
      volumes,
    });
    const channelMarkers = renderChannelOverlays({
      chart,
      active,
      params,
      times,
      dates: datesStr,
      highs,
      lows,
      closes,
    });
    const ichimokuMarkers = renderIchimokuOverlay({
      chart,
      active,
      params,
      times,
      dates: datesStr,
      highs,
      lows,
      closes,
      barInterval,
    });
    renderSmcOverlay({
      candles,
      active,
      params,
      times,
      dates: datesStr,
      opens,
      highs,
      lows,
      closes,
    });
    renderPatternOverlays({
      candles,
      active,
      params,
      times,
      opens,
      highs,
      lows,
      closes,
      dark,
    });
    attachBuyLevelsOverlay({
      candleSeries: candles,
      active,
      params,
      highs,
      lows,
      closes,
      dark,
    });

    const combinedRawMarkers = [...(markers ?? []), ...quantMarkers, ...proMarkers, ...channelMarkers, ...ichimokuMarkers];

    if (active.has("volume")) {
      const vol = chart.addSeries(
        HistogramSeries,
        { priceFormat: { type: "volume" }, priceScaleId: "vol", lastValueVisible: false, priceLineVisible: false },
        0,
      );
      chart.priceScale("vol").applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } });
      vol.setData(
        rows.flatMap((b, i) =>
          b.volume == null
            ? []
            : [{ time: times[i], value: b.volume, color: (b.close as number) >= (b.open as number) ? "#10b98155" : "#f43f5e55" }],
        ),
      );
    }

    // Indicateurs personnalisés en superposition (Overlay) sur le graphique principal (pane 0)
    for (const ind of customIndicators) {
      if (ind.pane !== "overlay" || !activeCustom.has(ind.id)) continue;
      const res = customResults[ind.id];
      if (res?.values) {
        plotCustomSeries(ind, res.values, 0);
      }
    }

    const bindings: PaneBinding[] = [{ target: "price", paneIndex: 0, series: candles }];
    let pane = 1;
    const guides = (line: ReturnType<typeof addLine>, levels: [number, string][]) =>
      levels.forEach(([price, color]) =>
        line.createPriceLine({ price, color, lineWidth: 1, lineStyle: 2, axisLabelVisible: false, title: "" }),
      );
    // Un panneau dédié par oscillateur natif actif, dans l'ordre de la barre d'outils.
    for (const key of OSCILLATOR_KEYS) {
      if (!active.has(key)) continue;
      if (key === "rsi") {
        const rsiVals = rsi(closes, params.rsi.period);
        const s = addLine(rsiVals, "#8b5cf6", pane, `RSI ${params.rsi.period}`);
        guides(s, [
          [params.rsi.overbought, "#f43f5e"],
          [params.rsi.oversold, "#10b981"],
        ]);
        attachZoneFill(
          s,
          times,
          buildOscillatorBandFillSpecs(rsiVals, params.rsi.fill, params.rsi.overbought, params.rsi.oversold),
          params.rsi.fill,
        );
        bindings.push({ target: "rsi", paneIndex: pane, series: s });
      } else if (key === "macd") {
        const m = macd(closes, params.macd.fast, params.macd.slow, params.macd.signal);
        const hist = chart.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: false }, pane);
        hist.setData(
          m.hist.flatMap((v, i) =>
            v == null ? [] : [{ time: times[i], value: v, color: v >= 0 ? "#10b98199" : "#f43f5e99" }],
          ),
        );
        const macdSeries = addLine(m.line, "#3b82f6", pane, "MACD");
        addLine(m.signal, "#f59e0b", pane, "Signal");
        attachZoneFill(macdSeries, times, buildDualCurveFillSpecs(m.line, m.signal, params.macd.fill, 0), params.macd.fill);
        bindings.push({ target: "macd", paneIndex: pane, series: macdSeries });
      } else if (key === "rex") {
        const r = rex(opens, highs, lows, closes, params.rex.period, params.rex.signal);
        const rexSeries = addLine(r.rex, "#3b82f6", pane, "REX");
        guides(rexSeries, [[0, "#94a3b8"]]);
        addLine(r.signal, "#f59e0b", pane, "Signal");
        attachZoneFill(rexSeries, times, buildDualCurveFillSpecs(r.rex, r.signal, params.rex.fill, 0), params.rex.fill);
        bindings.push({ target: "rex", paneIndex: pane, series: rexSeries });
      } else if (key === "isopressure") {
        const ipCfg = params.isopressure;
        const ip = isoPressure(highs, lows, closes, volumes, ipCfg);
        let firstIpSeries: ReturnType<typeof addLine> | null = null;
        const visibleCurves: Num[][] = [];
        if (ipCfg.showRaw) {
          firstIpSeries ??= addLine(ip.raw, "#94a3b8", pane, "Pression brute");
          visibleCurves.push(ip.raw);
        }
        if (ipCfg.show5) {
          const s = addLine(ip.p5, "#a855f7", pane, "Pression 5");
          firstIpSeries ??= s;
          visibleCurves.push(ip.p5);
        }
        if (ipCfg.show20) {
          const s = addLine(ip.p20, "#3b82f6", pane, "Pression 20");
          firstIpSeries ??= s;
          visibleCurves.push(ip.p20);
        }
        if (ipCfg.show50) {
          const s = addLine(ip.p50, "#f97316", pane, "Pression 50");
          firstIpSeries ??= s;
          visibleCurves.push(ip.p50);
        }
        if (ipCfg.show100) {
          const s = addLine(ip.p100, "#ef4444", pane, "Pression 100");
          firstIpSeries ??= s;
          visibleCurves.push(ip.p100);
        }
        if (ipCfg.show200) {
          const s = addLine(ip.p200, dark ? "#e2e8f0" : "#0f172a", pane, "Pression 200");
          firstIpSeries ??= s;
          visibleCurves.push(ip.p200);
        }
        if (firstIpSeries && visibleCurves.length > 0) {
          const specs =
            visibleCurves.length >= 2 && ipCfg.fill.reference !== "threshold"
              ? buildDualCurveFillSpecs(visibleCurves[0], visibleCurves[1], ipCfg.fill, 0)
              : buildThresholdSplitFillSpecs(visibleCurves[0], ipCfg.fill, 0);
          attachZoneFill(firstIpSeries, times, specs, ipCfg.fill);
          bindings.push({ target: "isopressure", paneIndex: pane, series: firstIpSeries });
        } else {
          // Si toutes les courbes sont masquées, éviter de décaler l'index des panneaux suivants
          const placeholder = addLine(ip.raw, "transparent", pane);
          bindings.push({ target: "isopressure", paneIndex: pane, series: placeholder });
        }
      } else if (key === "stoch") {
        const st = stochastic(highs, lows, closes, params.stoch.period, params.stoch.signal);
        const kSeries = addLine(st.k, "#3b82f6", pane, "%K");
        guides(kSeries, [[80, "#f43f5e"], [20, "#10b981"]]);
        addLine(st.d, "#f59e0b", pane, "%D");
        const stochSpecs =
          params.stoch.fill.reference === "threshold"
            ? buildOscillatorBandFillSpecs(st.k, params.stoch.fill, 80, 20)
            : buildDualCurveFillSpecs(st.k, st.d, params.stoch.fill, 50);
        attachZoneFill(kSeries, times, stochSpecs, params.stoch.fill);
        bindings.push({ target: "stoch", paneIndex: pane, series: kSeries });
      } else if (key === "willr") {
        const wrVals = williamsR(highs, lows, closes, params.willr.period);
        const s = addLine(wrVals, "#14b8a6", pane, "%R");
        guides(s, [[-20, "#f43f5e"], [-80, "#10b981"]]);
        attachZoneFill(s, times, buildOscillatorBandFillSpecs(wrVals, params.willr.fill, -20, -80), params.willr.fill);
        bindings.push({ target: "willr", paneIndex: pane, series: s });
      } else if (key === "cci") {
        const cciVals = cci(highs, lows, closes, params.cci.period);
        const s = addLine(cciVals, "#6366f1", pane, "CCI");
        guides(s, [[100, "#f43f5e"], [-100, "#10b981"]]);
        attachZoneFill(s, times, buildOscillatorBandFillSpecs(cciVals, params.cci.fill, 100, -100), params.cci.fill);
        bindings.push({ target: "cci", paneIndex: pane, series: s });
      } else if (key === "mfi") {
        const hasVol = volumes.some(v => v > 0);
        const mfiVals = hasVol
          ? mfi(highs, lows, closes, volumes, params.mfi.period)
          : new Array<Num>(closes.length).fill(null);
        const s = addLine(mfiVals, "#06b6d4", pane, `MFI ${params.mfi.period}`);
        guides(s, [
          [params.mfi.overbought, "#f43f5e"],
          [params.mfi.oversold, "#10b981"],
        ]);
        attachZoneFill(
          s,
          times,
          buildOscillatorBandFillSpecs(mfiVals, params.mfi.fill, params.mfi.overbought, params.mfi.oversold),
          params.mfi.fill,
        );
        bindings.push({ target: "mfi", paneIndex: pane, series: s });
      } else if (key === "roc") {
        const rocVals = roc(closes, params.roc.period);
        const s = addLine(rocVals, "#0ea5e9", pane, "ROC");
        guides(s, [[0, "#94a3b8"]]);
        attachZoneFill(s, times, buildThresholdSplitFillSpecs(rocVals, params.roc.fill, 0), params.roc.fill);
        bindings.push({ target: "roc", paneIndex: pane, series: s });
      } else if (key === "atr") {
        const atrVals = atr(highs, lows, closes, params.atr.period);
        const s = addLine(atrVals, "#f97316", pane, "ATR");
        attachZoneFill(s, times, buildThresholdSplitFillSpecs(atrVals, params.atr.fill, 0), params.atr.fill);
        bindings.push({ target: "atr", paneIndex: pane, series: s });
      } else if (key === "adx") {
        const a = adx(highs, lows, closes, params.adx.period);
        const adxSeries = addLine(a.adx, "#0f172a", pane, "ADX");
        guides(adxSeries, [[25, "#94a3b8"]]);
        addLine(a.plusDi, "#10b981", pane, "+DI");
        addLine(a.minusDi, "#f43f5e", pane, "-DI");
        const adxSpecs =
          params.adx.fill.reference === "threshold"
            ? buildThresholdSplitFillSpecs(a.adx, params.adx.fill, 25)
            : buildDualCurveFillSpecs(a.plusDi, a.minusDi, params.adx.fill, 25);
        attachZoneFill(adxSeries, times, adxSpecs, params.adx.fill);
        bindings.push({ target: "adx", paneIndex: pane, series: adxSeries });
      } else if (key === "obv") {
        const obvVals = obv(closes, volumes);
        const obvSeries = addLine(obvVals, "#a855f7", pane, "OBV");
        const obvSignal = ema(
          obvVals.map(v => v ?? 0),
          20,
        );
        attachZoneFill(obvSeries, times, buildDualCurveFillSpecs(obvVals, obvSignal, params.obv.fill, 0), params.obv.fill);
        bindings.push({ target: "obv", paneIndex: pane, series: obvSeries });
      } else if (isQuantOscillatorKey(key)) {
        const qSeries = renderQuantOscillatorPane({
          key,
          chart,
          pane,
          params,
          times,
          dates: datesStr,
          highs,
          lows,
          closes,
          volumes,
        });
        bindings.push({ target: key, paneIndex: pane, series: qSeries });
      } else if (isProOscillatorKey(key)) {
        const pSeries = renderProOscillatorPane({
          key,
          chart,
          pane,
          params,
          times,
          highs,
          lows,
          closes,
          dark,
        });
        bindings.push({ target: key, paneIndex: pane, series: pSeries });
      }
      pane++;
    }

    // Panneau dédié pour chaque oscillateur personnalisé actif
    for (const ind of customIndicators) {
      if (ind.pane !== "oscillator" || !activeCustom.has(ind.id)) continue;
      const res = customResults[ind.id];
      if (res?.values) {
        const primary = plotCustomSeries(ind, res.values, pane);
        if (primary) {
          bindings.push({ target: `custom:${ind.id}`, paneIndex: pane, series: primary });
          pane++;
        }
      }
    }

    if (active.has("divergences") && divergenceScan) {
      attachDivergencePrimitives({
        candles,
        bindings,
        times,
        scan: divergenceScan,
        params,
        dark,
      });
    }

    // Données fondamentales (superposition axe droit/gauche + panneaux dédiés + scores + surprises BPA)
    const fundResult = renderFundamentalOverlaysAndPanes({
      chart,
      bars: rows,
      times,
      statements,
      annualHistory,
      configs: fundamentals,
      interval: barInterval,
      startPaneIndex: pane,
      dark,
    });
    for (const fb of fundResult.bindings) {
      bindings.push(fb);
    }
    pane = fundResult.nextPaneIndex;
    fundamentalHoverMapRef.current = fundResult.hoverByIsoDate;
    queueMicrotask(() => setFundamentalSummaries(fundResult.summariesByMetricId));

    const allCandleMarkers = [...combinedRawMarkers, ...fundResult.markers];
    if (allCandleMarkers.length > 0) {
      const validDates = new Set(rows.map(b => b.date.slice(0, 10)));
      const seriesMarkers: SeriesMarker<Time>[] = allCandleMarkers
        .filter(m => validDates.has(m.time.slice(0, 10)))
        .sort((a, b) => a.time.localeCompare(b.time))
        .map(m => ({
          time: toTime(m.time),
          position: m.position,
          shape: m.shape,
          color: m.color,
          text: m.text,
        }));
      if (seriesMarkers.length > 0) {
        createSeriesMarkers(candles, seriesMarkers);
      }
    }

    paneBindingsRef.current = bindings;
    chart.timeScale().fitContent();

    const handleCrosshairMove = (param: { time?: Time }) => {
      if (param.time === undefined) {
        setHoveredDividend(null);
        setHoveredFundamentals([]);
        return;
      }
      const isoKey = timeToIsoKey(param.time);
      const divMap = dividendByDateRef.current;
      setHoveredDividend(divMap && divMap.size > 0 ? divMap.get(isoKey) ?? null : null);
      const fundList = fundamentalHoverMapRef.current.get(isoKey);
      setHoveredFundamentals(fundList && fundList.length > 0 ? fundList : []);
    };
    chart.subscribeCrosshairMove(handleCrosshairMove);

    return () => {
      chart.unsubscribeCrosshairMove(handleCrosshairMove);
      chart.remove();
      chartRef.current = null;
      candlesRef.current = null;
      paneBindingsRef.current = [];
      fundamentalHoverMapRef.current = new Map();
    };
  }, [bars, active, activeCustom, customIndicators, customResults, divergenceScan, dark, params, customFills, priceLines, markers, blindCutoffIndex, blindTimeframe, statements, annualHistory, fundamentals, barInterval]);

  const measurePanes = useCallback((): MeasuredPane[] => {
    const chart = chartRef.current;
    const containerEl = containerRef.current;
    const bindings = paneBindingsRef.current;
    if (!chart || !containerEl || bindings.length === 0) return [];
    const containerTop = containerEl.getBoundingClientRect().top;
    const panes = chart.panes();
    const out: MeasuredPane[] = [];
    for (const b of bindings) {
      const paneEl = panes[b.paneIndex]?.getHTMLElement();
      if (!paneEl) continue;
      const rect = paneEl.getBoundingClientRect();
      if (rect.height <= 0) continue;
      out.push({ ...b, top: rect.top - containerTop, height: rect.height });
    }
    return out;
  }, []);

  const projectDrawing = useCallback(
    (d: ChartDrawing, paneWidth: number, measured: MeasuredPane[]): ProjectedDrawing | null => {
      const chart = chartRef.current;
      const rows = rowsRef.current;
      if (!chart || rows.length === 0) return null;
      const targetKey = d.target || "price";
      const mp = measured.find(p => p.target === targetKey);
      if (!mp || mp.height <= 0) return null;

      const y1Local = mp.series.priceToCoordinate(d.p1);
      if (y1Local == null) return null;
      const y1 = mp.top + y1Local;

      if (d.type === "hline") {
        return {
          id: d.id,
          type: "hline",
          target: targetKey,
          paneTop: mp.top,
          paneHeight: mp.height,
          color: d.color,
          x1: 0,
          y1,
          x2: paneWidth,
          y2: y1,
          priceLabel: d.p1.toFixed(2),
        };
      }

      const idx1 = dateToLogicalIndex(rows, d.t1);
      const idx2 = dateToLogicalIndex(rows, d.t2);
      if (idx1 == null || idx2 == null) return null;
      const x1 = chart.timeScale().logicalToCoordinate(idx1 as Logical);
      const x2 = chart.timeScale().logicalToCoordinate(idx2 as Logical);
      const y2Local = mp.series.priceToCoordinate(d.p2);
      if (x1 == null || x2 == null || y2Local == null) return null;

      return {
        id: d.id,
        type: d.type,
        target: targetKey,
        paneTop: mp.top,
        paneHeight: mp.height,
        color: d.color,
        x1,
        y1,
        x2,
        y2: mp.top + y2Local,
      };
    },
    [],
  );

  const recomputeOverlay = useCallback(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const panes = chart.panes();
    if (panes.length === 0 || !panes[0]?.getHTMLElement()) return;
    let width = 0;
    let pane0Height = 0;
    try {
      const sz0 = chart.paneSize(0);
      width = sz0.width;
      pane0Height = sz0.height;
    } catch {
      return;
    }
    if (width <= 0) return;
    const measured = measurePanes();
    const totalHeight =
      measured.length > 0
        ? Math.max(...measured.map(p => p.top + p.height))
        : pane0Height;
    setOverlaySize({ width, height: totalHeight });
    setProjectedDrawings(
      drawings.flatMap(d => {
        const p = projectDrawing(d, width, measured);
        return p ? [p] : [];
      }),
    );
    setProjectedDraft(draft ? projectDrawing(draft, width, measured) : null);
  }, [drawings, draft, measurePanes, projectDrawing]);

  useEffect(() => {
    const chart = chartRef.current;
    const el = containerRef.current;
    if (!chart) return;
    const observedEls = new Set<Element>();
    const ro = new ResizeObserver(() => recomputeOverlay());
    const observeAll = () => {
      if (el && !observedEls.has(el)) {
        observedEls.add(el);
        ro.observe(el);
      }
      for (const p of chart.panes()) {
        const pEl = p.getHTMLElement();
        if (pEl && !observedEls.has(pEl)) {
          observedEls.add(pEl);
          ro.observe(pEl);
        }
      }
    };
    const handler = () => {
      observeAll();
      recomputeOverlay();
    };
    handler();
    const rafId = window.requestAnimationFrame(handler);
    chart.timeScale().subscribeVisibleLogicalRangeChange(handler);
    return () => {
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(handler);
    };
  }, [recomputeOverlay, bars, active, activeCustom, fullscreen]);

  // Delete selected drawing with Delete / Backspace
  useEffect(() => {
    if (!selectedId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Delete" || e.key === "Backspace") {
        const target = e.target as HTMLElement | null;
        if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
        e.preventDefault();
        setDrawings(prev => prev.filter(d => d.id !== selectedId));
        setSelectedId(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedId]);

  function pickPaneForY(measured: MeasuredPane[], globalY: number, lockedTarget?: string): MeasuredPane | null {
    if (measured.length === 0) return null;
    if (lockedTarget) {
      return measured.find(p => p.target === lockedTarget) ?? null;
    }
    const exact = measured.find(p => globalY >= p.top && globalY <= p.top + p.height);
    if (exact) return exact;
    let best = measured[0];
    let bestDist = Infinity;
    for (const p of measured) {
      const dist = globalY < p.top ? p.top - globalY : globalY - (p.top + p.height);
      if (dist < bestDist) {
        bestDist = dist;
        best = p;
      }
    }
    return best;
  }

  function pointFromEvent(
    e: React.MouseEvent<SVGSVGElement>,
    lockedTarget?: string,
  ): { target: string; date: string; price: number; px: { x: number; y: number } } | null {
    const chart = chartRef.current;
    const rows = rowsRef.current;
    if (!chart || rows.length === 0) return null;
    const measured = measurePanes();
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const globalY = e.clientY - rect.top;
    const mp = pickPaneForY(measured, globalY, lockedTarget);
    if (!mp || mp.height <= 0) return null;
    const localY = Math.max(0, Math.min(mp.height, globalY - mp.top));
    const price = mp.series.coordinateToPrice(localY);
    const logical = chart.timeScale().coordinateToLogical(x);
    if (price == null || logical == null) return null;
    const clampedIdx = Math.max(0, Math.min(rows.length - 1, Math.round(logical)));
    return { target: mp.target, date: rows[clampedIdx].date, price: Number(price), px: { x, y: mp.top + localY } };
  }

  function commitDraft(nextDraft: ChartDrawing) {
    setDrawings(prev => [...prev, nextDraft]);
    setDraft(null);
    dragStartPxRef.current = null;
    setSelectedId(nextDraft.id);
  }

  function deleteDrawing(id: string) {
    setDrawings(prev => prev.filter(d => d.id !== id));
    setSelectedId(prev => (prev === id ? null : prev));
  }

  function startShapeDrag(
    e: React.MouseEvent,
    projected: ProjectedDrawing,
    mode: "move" | "p1" | "p2",
  ) {
    if (tool !== "none") return;
    e.stopPropagation();
    e.preventDefault();
    setSelectedId(projected.id);

    const svgEl = svgRef.current;
    const chart = chartRef.current;
    const rows = rowsRef.current;
    const orig = drawings.find(d => d.id === projected.id);
    const measured = measurePanes();
    const mp = measured.find(p => p.target === (orig?.target || "price"));
    if (!svgEl || !chart || rows.length === 0 || !orig || !mp) return;

    const rect = svgEl.getBoundingClientRect();
    const startX = e.clientX - rect.left;
    const startY = e.clientY - rect.top;

    chart.applyOptions({ handleScroll: { mouseWheel: true, pressedMouseMove: false } });

    const pxToDate = (x: number): string | null => {
      const logical = chart.timeScale().coordinateToLogical(x);
      if (logical == null) return null;
      const idx = Math.max(0, Math.min(rows.length - 1, Math.round(logical)));
      return rows[idx].date;
    };

    const onMouseMove = (ev: MouseEvent) => {
      const curX = ev.clientX - rect.left;
      const curY = ev.clientY - rect.top;
      const dx = curX - startX;
      const dy = curY - startY;

      setDrawings(prev =>
        prev.map(d => {
          if (d.id !== orig.id) return d;
          if (mode === "move") {
            const p1Local = Math.max(0, Math.min(mp.height, (projected.y1 - mp.top) + dy));
            const p1 = mp.series.coordinateToPrice(p1Local);
            if (p1 == null) return d;
            if (orig.type === "hline") {
              return { ...d, p1: Number(p1), p2: Number(p1) };
            }
            const p2Local = Math.max(0, Math.min(mp.height, (projected.y2 - mp.top) + dy));
            const p2 = mp.series.coordinateToPrice(p2Local);
            const t1 = pxToDate(projected.x1 + dx);
            const t2 = pxToDate(projected.x2 + dx);
            if (p2 == null || !t1 || !t2) return d;
            return { ...d, t1, p1: Number(p1), t2, p2: Number(p2) };
          }
          const localY = Math.max(0, Math.min(mp.height, curY - mp.top));
          const price = mp.series.coordinateToPrice(localY);
          const date = pxToDate(curX);
          if (price == null || !date) return d;
          if (mode === "p1") return { ...d, t1: date, p1: Number(price) };
          return { ...d, t2: date, p2: Number(price) };
        }),
      );
    };

    const onMouseUp = () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
      chartRef.current?.applyOptions({ handleScroll: { mouseWheel: true, pressedMouseMove: true } });
    };

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
  }

  function handleOverlayMouseDown(e: React.MouseEvent<SVGSVGElement>) {
    if (tool === "none") {
      setSelectedId(null);
      return;
    }
    const pt = pointFromEvent(e, draft?.target);
    if (!pt) return;

    if (tool === "hline") {
      const id = `d_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      commitDraft({
        id,
        type: "hline",
        target: pt.target,
        color: drawColor,
        t1: pt.date,
        p1: pt.price,
        t2: pt.date,
        p2: pt.price,
      });
      return;
    }

    if (!draft) {
      const id = `d_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      dragStartPxRef.current = pt.px;
      setDraft({
        id,
        type: tool,
        target: pt.target,
        color: drawColor,
        t1: pt.date,
        p1: pt.price,
        t2: pt.date,
        p2: pt.price,
      });
    } else {
      commitDraft({ ...draft, t2: pt.date, p2: pt.price });
    }
  }

  function handleOverlayMouseMove(e: React.MouseEvent<SVGSVGElement>) {
    if (!draft) return;
    const pt = pointFromEvent(e, draft.target || "price");
    if (!pt) return;
    setDraft(prev => (prev ? { ...prev, t2: pt.date, p2: pt.price } : null));
  }

  function handleOverlayMouseUp(e: React.MouseEvent<SVGSVGElement>) {
    if (!draft || !dragStartPxRef.current) return;
    const pt = pointFromEvent(e, draft.target || "price");
    if (!pt) return;
    const dx = pt.px.x - dragStartPxRef.current.x;
    const dy = pt.px.y - dragStartPxRef.current.y;
    if (Math.hypot(dx, dy) > 8) {
      commitDraft({ ...draft, t2: pt.date, p2: pt.price });
    }
  }

  function toggle(key: IndicatorKey) {
    const next = new Set(active);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    if (onChangeActiveNativeKeys) {
      onChangeActiveNativeKeys(Array.from(next));
    } else {
      setInternalActive(next);
    }
  }

  function toggleCustom(id: string) {
    const next = new Set(activeCustom);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    if (onChangeActiveCustomIds) {
      onChangeActiveCustomIds(Array.from(next));
    } else {
      setInternalActiveCustom(next);
    }
  }

  function clearAllIndicators() {
    if (onChangeActiveNativeKeys) {
      onChangeActiveNativeKeys([]);
    } else {
      setInternalActive(new Set());
    }
    if (onChangeActiveCustomIds) {
      onChangeActiveCustomIds([]);
    } else {
      setInternalActiveCustom(new Set());
    }
    setEditingParamKey(null);
    setEditingCustomId(null);
  }

  const customOscillators = customIndicators.filter(ind => ind.pane === "oscillator");
  const activeCustomOscCount = customOscillators.filter(
    ind => activeCustom.has(ind.id) && customResults[ind.id]?.values,
  ).length;
  const activeFundamentalPaneCount = fundamentals.filter(f => {
    const def = getFundamentalMetricDef(f.metricId);
    if (!def) return false;
    const isPane = f.placement === "pane" || f.displayMode === "margin_of_safety";
    if (!isPane) return false;
    if (def.kind === "intrinsic" || def.kind === "score") return Boolean(annualHistory);
    return Boolean(statements);
  }).length;
  const panes =
    1 +
    OSCILLATOR_KEYS.filter(k => active.has(k)).length +
    activeCustomOscCount +
    activeFundamentalPaneCount;
  const customFormulaErrors = customIndicators
    .filter(ind => activeCustom.has(ind.id) && customResults[ind.id]?.error)
    .map(ind => `${ind.name} : ${customResults[ind.id]?.error}`);

  const showToolbars = !toolbarsCollapsed;

  const editingMeta = editingParamKey ? INDICATOR_PARAM_DEFS[editingParamKey] : null;
  const editingValues = editingParamKey
    ? (params[editingParamKey] as unknown as Record<string, number | string | boolean>)
    : null;
  const editingCustomInd = editingCustomId
    ? customIndicators.find(ind => ind.id === editingCustomId) ?? null
    : null;
  const editingFill: IndicatorFillConfig | null = editingParamKey
    ? params[editingParamKey].fill
    : editingCustomInd
      ? customFills[editingCustomInd.id] ??
        resolveDefaultCustomFill(
          editingCustomInd.pane,
          (editingCustomInd.guide_lines || []).map(g => g.value),
        )
      : null;

  const updateEditingFill = (patch: Partial<IndicatorFillConfig>) => {
    if (editingParamKey) {
      updateParams(prev => ({
        ...prev,
        [editingParamKey]: {
          ...prev[editingParamKey],
          fill: {
            ...prev[editingParamKey].fill,
            ...patch,
          },
        },
      }));
    } else if (editingCustomInd && editingFill) {
      updateCustomFills(prev => ({
        ...prev,
        [editingCustomInd.id]: {
          ...editingFill,
          ...patch,
        },
      }));
    }
  };

  const editingRefOptions = editingParamKey
    ? getFillReferenceOptions(editingParamKey)
    : editingCustomInd
      ? getCustomFillReferenceOptions(editingCustomInd.pane)
      : [];
  const showFillThresholds = Boolean(
    editingFill &&
      editingFill.enabled &&
      (editingParamKey
        ? supportsCustomThresholds(editingParamKey, editingFill)
        : editingFill.reference === "threshold"),
  );

  return (
    <div className={`finance-tv-wrap${fullscreen ? " is-fullscreen" : ""}`}>
      <div className="finance-tv-collapse-row">
        <button
          type="button"
          className="finance-tv-collapse-btn"
          onClick={() => setToolbarsCollapsed(prev => !prev)}
          aria-expanded={showToolbars}
        >
          {toolbarsCollapsed ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
          <span>
            {toolbarsCollapsed
              ? `Afficher légendes & outils (${active.size + activeCustom.size} ind.${fundamentals.length > 0 ? ` · ${fundamentals.length} fond.` : ""})`
              : "Masquer légendes & outils"}
          </span>
        </button>
        {toolbarsCollapsed && active.has("ichimoku") && ichimokuDiagnostic && (
          <button
            type="button"
            className="finance-tv-collapse-btn"
            onClick={() => setIchimokuGuideOpen(true)}
            title={ichimokuDiagnostic.summaryText}
          >
            <BookOpen size={12} />
            <span>
              Ichimoku : {ichimokuDiagnostic.verdictLabel}
              {!ichimokuDiagnostic.insufficientData ? ` (${ichimokuDiagnostic.bullCount}/5)` : ""} · Guide
            </span>
          </button>
        )}
        {toolbarsCollapsed && active.has("divergences") && divergenceScan && (
          <button
            type="button"
            className="finance-tv-collapse-btn"
            onClick={() => {
              setToolbarsCollapsed(false);
              setEditingParamKey("divergences");
            }}
            title={divergenceScan.diagnostic.summaryText}
          >
            <span>
              Divergences : {divergenceScan.diagnostic.verdictLabel} ({divergenceScan.diagnostic.totalClusters})
            </span>
          </button>
        )}
      </div>

      {showToolbars && (
        <>
          <FinanceIndicatorPicker
            overlayKeys={OVERLAY_KEYS}
            oscillatorKeys={OSCILLATOR_KEYS}
            activeNative={active}
            params={params}
            editingParamKey={editingParamKey}
            onToggleNative={toggle}
            onEditNative={setEditingParamKey}
            customIndicators={customIndicators}
            activeCustom={activeCustom}
            customFills={customFills}
            editingCustomId={editingCustomId}
            onToggleCustom={toggleCustom}
            onEditCustomFill={setEditingCustomId}
            onOpenIndicatorEditor={onOpenIndicatorEditor}
            onDeleteCustomIndicator={onDeleteCustomIndicator}
            onClearAll={clearAllIndicators}
          />

          {blindCutoffIndex == null && (
            <FinanceFundamentalPicker
              activeConfigs={fundamentals}
              onChangeConfigs={updateFundamentals}
              summariesByMetricId={fundamentalSummaries}
              currency={statements?.currency || annualHistory?.currency || ""}
              loading={statementsLoading || annualHistoryLoading}
              error={statementsError || annualHistoryError}
              onRequestStatements={onRequestStatements}
            />
          )}

          {active.has("ichimoku") && ichimokuDiagnostic && (
            <FinanceIchimokuLiveBanner
              symbol={symbol}
              diagnostic={ichimokuDiagnostic}
              dark={dark}
              onOpenGuide={() => setIchimokuGuideOpen(true)}
            />
          )}

          {active.has("divergences") && divergenceScan && (
            <FinanceDivergenceLiveBanner
              symbol={symbol}
              diagnostic={divergenceScan.diagnostic}
              hiddenEnabled={Boolean(params.divergences.showHiddenBull || params.divergences.showHiddenBear)}
              onToggleHidden={() => {
                const nextHidden = !(params.divergences.showHiddenBull || params.divergences.showHiddenBear);
                updateParams(prev => ({
                  ...prev,
                  divergences: {
                    ...prev.divergences,
                    showHiddenBull: nextHidden,
                    showHiddenBear: nextHidden,
                  },
                }));
              }}
              onOpenSettings={() => {
                setEditingCustomId(null);
                setEditingParamKey(prev => (prev === "divergences" ? null : "divergences"));
              }}
            />
          )}

          {((editingParamKey && editingMeta && editingValues) || editingCustomInd) && editingFill && (
            <div className="finance-ind-params-panel">
              <strong className="finance-ind-params-title">
                {editingMeta ? editingMeta.title : `${editingCustomInd!.name} (Perso)`}
              </strong>
              <FinanceIndicatorHelpButton
                termKey={editingParamKey ?? undefined}
                definition={editingCustomInd ? buildCustomIndicatorHelpDefinition(editingCustomInd) : undefined}
              />
              {editingParamKey === "ichimoku" && (
                <button
                  type="button"
                  className="finance-tf-btn finance-draw-btn"
                  onClick={() => setIchimokuGuideOpen(true)}
                  title="Ouvrir le grand guide interactif d'interprétation Ichimoku"
                >
                  <BookOpen size={11} />
                  <span>Guide complet</span>
                </button>
              )}
              <div className="finance-ind-params-fields">
                {editingParamKey &&
                  editingMeta &&
                  editingValues &&
                  editingMeta.fields
                    .filter(f => {
                      if (
                        editingParamKey === "isopressure" &&
                        editingValues.strategy !== "Test" &&
                        (f.field === "wrsiTest" ||
                          f.field === "wstochTest" ||
                          f.field === "wcciTest" ||
                          f.field === "wmfiTest" ||
                          f.field === "maTypeTest")
                      ) {
                        return false;
                      }
                      if (editingParamKey === "smc_luxalgo") {
                        if (
                          !editingValues.showInternals &&
                          (f.field === "showInternalBull" ||
                            f.field === "showInternalBear" ||
                            f.field === "internalFilterConfluence")
                        ) {
                          return false;
                        }
                        if (
                          !editingValues.showStructure &&
                          (f.field === "showSwingBull" || f.field === "showSwingBear")
                        ) {
                          return false;
                        }
                        if (!editingValues.showInternalOrderBlocks && f.field === "internalOrderBlocksSize") {
                          return false;
                        }
                        if (!editingValues.showSwingOrderBlocks && f.field === "swingOrderBlocksSize") {
                          return false;
                        }
                        if (
                          !editingValues.showInternalOrderBlocks &&
                          !editingValues.showSwingOrderBlocks &&
                          (f.field === "orderBlockFilter" || f.field === "orderBlockMitigation")
                        ) {
                          return false;
                        }
                        if (
                          !editingValues.showEqualHighsLows &&
                          (f.field === "equalHighsLowsLength" || f.field === "equalHighsLowsThreshold")
                        ) {
                          return false;
                        }
                        if (
                          !editingValues.showFairValueGaps &&
                          (f.field === "fairValueGapsThreshold" || f.field === "fairValueGapsExtend")
                        ) {
                          return false;
                        }
                      }
                      if (editingParamKey === "acp_trendoscope") {
                        if (!editingValues.useZigzag1 && f.field === "zigzagLength1") return false;
                        if (!editingValues.useZigzag2 && f.field === "zigzagLength2") return false;
                        if (!editingValues.useZigzag3 && f.field === "zigzagLength3") return false;
                        if (!editingValues.useZigzag4 && f.field === "zigzagLength4") return false;
                      }
                      if (editingParamKey === "candlestick_patterns") {
                        if (
                          editingValues.engine === "Library (TI)" &&
                          (f.field === "trendBars" || f.field === "dojiSize")
                        ) {
                          return false;
                        }
                      }
                      return true;
                    })
                    .map(f => {
                      if (f.type === "select") {
                        return (
                          <label key={f.field} className="finance-ind-param-field">
                            <span>{f.label}</span>
                            <select
                              value={String(editingValues[f.field] ?? f.options[0])}
                                onChange={e => {
                                  const val = e.target.value;
                                  updateParams(prev => ({
                                    ...prev,
                                    [editingParamKey]: {
                                      ...prev[editingParamKey],
                                      [f.field]: val,
                                    },
                                  }));
                                }}
                            >
                              {f.options.map(opt => (
                                <option key={opt} value={opt}>
                                  {opt}
                                </option>
                              ))}
                            </select>
                          </label>
                        );
                      }
                      if (f.type === "boolean") {
                        return (
                          <label key={f.field} className="finance-ind-param-field is-checkbox">
                            <input
                              type="checkbox"
                              checked={Boolean(editingValues[f.field])}
                              onChange={e => {
                                const checked = e.target.checked;
                                updateParams(prev => ({
                                  ...prev,
                                  [editingParamKey]: {
                                    ...prev[editingParamKey],
                                    [f.field]: checked,
                                  },
                                }));
                              }}
                            />
                            <span>{f.label}</span>
                          </label>
                        );
                      }
                      return (
                        <label key={f.field} className="finance-ind-param-field">
                          <span>{f.label}</span>
                          <input
                            type="number"
                            min={f.min}
                            max={f.max}
                            step={f.step}
                            value={Number(editingValues[f.field] ?? f.min)}
                            onChange={e => {
                              const raw = Number(e.target.value);
                              if (!Number.isFinite(raw)) return;
                              const clamped = Math.max(f.min, Math.min(f.max, raw));
                              updateParams(prev => ({
                                ...prev,
                                [editingParamKey]: {
                                  ...prev[editingParamKey],
                                  [f.field]: clamped,
                                },
                              }));
                            }}
                          />
                        </label>
                      );
                    })}

                <div className="finance-ind-fill-group">
                  <label className="finance-ind-param-field is-checkbox">
                    <input
                      type="checkbox"
                      checked={editingFill.enabled}
                      onChange={e => updateEditingFill({ enabled: e.target.checked })}
                    />
                    <span>Zone remplie</span>
                  </label>

                  {editingFill.enabled && (
                    <>
                      <label className="finance-ind-param-field">
                        <span>Référence</span>
                        <select
                          value={editingFill.reference}
                          onChange={e =>
                            updateEditingFill({ reference: e.target.value as IndicatorFillReference })
                          }
                        >
                          {editingRefOptions.map(opt => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label
                        className="finance-ind-param-field is-color"
                        title={
                          editingParamKey === "sr_channels"
                            ? "Couleur des supports en dessous du prix (sup_col)"
                            : "Couleur haussière / haute"
                        }
                      >
                        <span>{editingParamKey === "sr_channels" ? "Support" : "Haussier"}</span>
                        <input
                          type="color"
                          value={editingFill.upColor}
                          onChange={e => updateEditingFill({ upColor: e.target.value })}
                        />
                      </label>

                      <label
                        className="finance-ind-param-field is-color"
                        title={
                          editingParamKey === "sr_channels"
                            ? "Couleur des résistances au-dessus du prix (res_col)"
                            : "Couleur baissière / basse"
                        }
                      >
                        <span>{editingParamKey === "sr_channels" ? "Résistance" : "Baissier"}</span>
                        <input
                          type="color"
                          value={editingFill.downColor}
                          onChange={e => updateEditingFill({ downColor: e.target.value })}
                        />
                      </label>

                      <label className="finance-ind-param-field is-range">
                        <span>Opacité ({Math.round(editingFill.opacity * 100)}%)</span>
                        <input
                          type="range"
                          min={5}
                          max={65}
                          step={1}
                          value={Math.round(editingFill.opacity * 100)}
                          onChange={e => updateEditingFill({ opacity: Number(e.target.value) / 100 })}
                        />
                      </label>

                      {showFillThresholds && (
                        <>
                          <label className="finance-ind-param-field">
                            <span>Seuil +</span>
                            <input
                              type="number"
                              step="any"
                              value={editingFill.upperThreshold ?? 0}
                              onChange={e => {
                                const val = Number(e.target.value);
                                if (Number.isFinite(val)) updateEditingFill({ upperThreshold: val });
                              }}
                            />
                          </label>
                          <label className="finance-ind-param-field">
                            <span>Seuil -</span>
                            <input
                              type="number"
                              step="any"
                              value={editingFill.lowerThreshold ?? 0}
                              onChange={e => {
                                const val = Number(e.target.value);
                                if (Number.isFinite(val)) updateEditingFill({ lowerThreshold: val });
                              }}
                            />
                          </label>
                        </>
                      )}
                    </>
                  )}
                </div>
              </div>
              <div className="finance-ind-params-actions">
                <button
                  type="button"
                  className="finance-tf-btn finance-draw-btn"
                  onClick={() => {
                    if (editingParamKey) {
                      updateParams(prev => ({
                        ...prev,
                        [editingParamKey]: DEFAULT_INDICATOR_PARAMS[editingParamKey],
                      }));
                    } else if (editingCustomInd) {
                      updateCustomFills(prev => ({
                        ...prev,
                        [editingCustomInd.id]: resolveDefaultCustomFill(
                          editingCustomInd.pane,
                          (editingCustomInd.guide_lines || []).map(g => g.value),
                        ),
                      }));
                    }
                  }}
                  title="Rétablir les valeurs par défaut"
                >
                  <RotateCcw size={11} />
                  <span>Défaut</span>
                </button>
                <button
                  type="button"
                  className="finance-tf-btn finance-draw-btn"
                  onClick={() => {
                    setEditingParamKey(null);
                    setEditingCustomId(null);
                  }}
                  aria-label="Fermer les paramètres"
                >
                  <X size={11} />
                  <span>Fermer</span>
                </button>
              </div>
            </div>
          )}
          {customFormulaErrors.length > 0 && (
            <div className="finance-watchlist-error">⚠️ {customFormulaErrors.join(" · ")}</div>
          )}

          <div className="finance-tv-draw-toolbar">
        <small>Dessin</small>
        <button
          type="button"
          className={`finance-tf-btn finance-draw-btn ${tool === "none" ? "active" : ""}`}
          onClick={() => {
            setTool("none");
            setDraft(null);
          }}
          title="Curseur (navigation & sélection)"
        >
          <MousePointer size={11} />
          <span>Curseur</span>
        </button>
        <button
          type="button"
          className={`finance-tf-btn finance-draw-btn ${tool === "line" ? "active" : ""}`}
          onClick={() => {
            setTool("line");
            setDraft(null);
            setSelectedId(null);
          }}
          title="Tracer une ligne (2 clics ou glisser)"
        >
          <TrendingUp size={11} />
          <span>Ligne</span>
        </button>
        <button
          type="button"
          className={`finance-tf-btn finance-draw-btn ${tool === "hline" ? "active" : ""}`}
          onClick={() => {
            setTool("hline");
            setDraft(null);
            setSelectedId(null);
          }}
          title="Tracer une ligne horizontale (1 clic)"
        >
          <Minus size={11} />
          <span>Horizontale</span>
        </button>
        <button
          type="button"
          className={`finance-tf-btn finance-draw-btn ${tool === "rect" ? "active" : ""}`}
          onClick={() => {
            setTool("rect");
            setDraft(null);
            setSelectedId(null);
          }}
          title="Tracer un rectangle (2 clics ou glisser)"
        >
          <Square size={11} />
          <span>Rectangle</span>
        </button>

        <span className="finance-draw-colors" aria-label="Couleur de dessin">
          {DRAWING_COLORS.map(c => (
            <button
              key={c}
              type="button"
              className={`finance-draw-color-dot ${drawColor === c ? "active" : ""}`}
              style={{ background: c }}
              onClick={() => setDrawColor(c)}
              aria-label={`Couleur ${c}`}
            />
          ))}
        </span>

        {selectedId && (
          <button
            type="button"
            className="finance-tf-btn finance-draw-btn is-danger"
            onClick={() => {
              setDrawings(prev => prev.filter(d => d.id !== selectedId));
              setSelectedId(null);
            }}
            title="Supprimer le tracé sélectionné (Suppr)"
          >
            <Trash2 size={11} />
            <span>Supprimer</span>
          </button>
        )}

        {drawings.length > 0 && (
          <button
            type="button"
            className="finance-tf-btn finance-draw-btn"
            onClick={() => {
              setDrawings([]);
              setDraft(null);
              setSelectedId(null);
            }}
            title="Effacer tous les tracés de cette action"
          >
            <Eraser size={11} />
            <span>Effacer ({drawings.length})</span>
          </button>
        )}
      </div>
        </>
      )}

      {bars.length < 2 ? (
        <div className="finance-chart-empty">Pas assez de données pour cette durée.</div>
      ) : (
        <div
          className="finance-tv-canvas-stage"
          style={
            fullscreen
              ? { flex: 1, minHeight: 0, height: "100%" }
              : { height: (toolbarsCollapsed ? 420 : 300) + (panes - 1) * (toolbarsCollapsed ? 150 : 140) }
          }
        >
          <div ref={containerRef} className="finance-tv-chart" style={{ height: "100%" }} />
          {dividendByDate && hoveredDividend && dividendByDate.get(hoveredDividend.barDate.slice(0, 10)) && (
            <div
              role="status"
              aria-live="polite"
              style={{
                position: "absolute",
                top: 10,
                left: 12,
                zIndex: 6,
                pointerEvents: "none",
                padding: "4px 10px",
                borderRadius: 999,
                fontSize: 12,
                fontWeight: 600,
                fontVariantNumeric: "tabular-nums",
                background: dark ? "rgba(24, 22, 19, 0.9)" : "rgba(255, 251, 235, 0.96)",
                color: dark ? "#fbbf24" : "#92400e",
                border: dark ? "1px solid rgba(245, 158, 11, 0.4)" : "1px solid rgba(180, 83, 9, 0.28)",
                boxShadow: "0 2px 8px rgba(0,0,0,0.12)",
              }}
            >
              {formatDividendHoverSummary(hoveredDividend)}
            </div>
          )}
          {hoveredFundamentals.length > 0 && (
            <div
              role="status"
              aria-live="polite"
              style={{
                position: "absolute",
                top: dividendByDate && hoveredDividend ? 42 : 10,
                left: 12,
                zIndex: 6,
                pointerEvents: "none",
                display: "flex",
                flexWrap: "wrap",
                gap: "6px 10px",
                maxWidth: "calc(100% - 92px)",
                padding: "4px 10px",
                borderRadius: 10,
                fontSize: 11.5,
                fontWeight: 600,
                fontVariantNumeric: "tabular-nums",
                background: dark ? "rgba(15, 23, 42, 0.88)" : "rgba(255, 255, 255, 0.94)",
                color: dark ? "#e2e8f0" : "#1e293b",
                border: dark ? "1px solid rgba(148, 163, 184, 0.28)" : "1px solid rgba(148, 163, 184, 0.42)",
                boxShadow: "0 2px 10px rgba(0,0,0,0.12)",
              }}
            >
              {hoveredFundamentals.map(item => (
                <span key={`${item.metricId}-${item.periodLabel}`} style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                  <span
                    style={{
                      width: 7,
                      height: 7,
                      borderRadius: 999,
                      background: item.color,
                      flexShrink: 0,
                    }}
                  />
                  <span>{item.shortLabel}</span>
                  <span style={{ opacity: 0.7, fontWeight: 500 }}>({item.periodLabel})</span>
                  <strong>{item.valueText}</strong>
                  {item.marginOfSafetyText && (
                    <span
                      style={{
                        color:
                          item.marginOfSafetyPct != null && item.marginOfSafetyPct < 0
                            ? "#f43f5e"
                            : "#10b981",
                      }}
                    >
                      {item.marginOfSafetyText}
                    </span>
                  )}
                  {!item.marginOfSafetyText && item.yoyText && (
                    <span
                      style={{
                        color:
                          item.yoyPct != null && item.yoyPct < 0
                            ? "#f43f5e"
                            : "#10b981",
                      }}
                    >
                      {item.yoyText}
                    </span>
                  )}
                </span>
              ))}
            </div>
          )}
          {overlaySize.width > 0 && overlaySize.height > 0 && (
            <svg
              ref={svgRef}
              className={`finance-tv-draw-overlay${tool !== "none" ? " is-drawing" : ""}`}
              width={overlaySize.width}
              height={overlaySize.height}
              viewBox={`0 0 ${overlaySize.width} ${overlaySize.height}`}
              onMouseDown={handleOverlayMouseDown}
              onMouseMove={handleOverlayMouseMove}
              onMouseUp={handleOverlayMouseUp}
            >
              <defs>
                {Array.from(
                  new Map(
                    [...projectedDrawings, ...(projectedDraft ? [projectedDraft] : [])].map(it => [
                      it.target,
                      { top: it.paneTop, height: it.paneHeight },
                    ]),
                  ).entries(),
                ).map(([targetKey, box]) => (
                  <clipPath key={targetKey} id={`finance-pane-clip-${targetKey.replace(/[^a-zA-Z0-9_-]/g, "_")}`}>
                    <rect x={0} y={box.top} width={overlaySize.width} height={box.height} />
                  </clipPath>
                ))}
              </defs>
              {[...projectedDrawings, ...(projectedDraft ? [projectedDraft] : [])].map(item => {
                const isSelected = item.id === selectedId && !projectedDraft;
                const isDraft = projectedDraft?.id === item.id;
                const clipUrl = `url(#finance-pane-clip-${item.target.replace(/[^a-zA-Z0-9_-]/g, "_")})`;
                if (item.type === "rect") {
                  const rx = Math.min(item.x1, item.x2);
                  const ry = Math.min(item.y1, item.y2);
                  const rw = Math.max(1, Math.abs(item.x2 - item.x1));
                  const rh = Math.max(1, Math.abs(item.y2 - item.y1));
                  return (
                    <g key={item.id} clipPath={clipUrl}>
                      <rect
                        x={rx}
                        y={ry}
                        width={rw}
                        height={rh}
                        fill={item.color}
                        fillOpacity={isSelected ? 0.22 : 0.14}
                        stroke={item.color}
                        strokeWidth={isSelected ? 2.5 : 1.5}
                        strokeDasharray={isDraft ? "5 4" : undefined}
                        className="finance-draw-shape"
                        onMouseDown={e => startShapeDrag(e, item, "move")}
                        onContextMenu={e => {
                          if (tool !== "none") return;
                          e.preventDefault();
                          e.stopPropagation();
                          deleteDrawing(item.id);
                        }}
                      />
                      {isSelected && (
                        <>
                          <circle
                            cx={item.x1}
                            cy={item.y1}
                            r={5}
                            fill="#ffffff"
                            stroke={item.color}
                            strokeWidth={2}
                            className="finance-draw-handle"
                            onMouseDown={e => startShapeDrag(e, item, "p1")}
                          />
                          <circle
                            cx={item.x2}
                            cy={item.y2}
                            r={5}
                            fill="#ffffff"
                            stroke={item.color}
                            strokeWidth={2}
                            className="finance-draw-handle"
                            onMouseDown={e => startShapeDrag(e, item, "p2")}
                          />
                          <g
                            transform={`translate(${rx + rw - 10}, ${Math.max(item.paneTop + 10, ry - 10)})`}
                            className="finance-draw-delete-badge"
                            onMouseDown={e => e.stopPropagation()}
                            onClick={e => {
                              e.stopPropagation();
                              deleteDrawing(item.id);
                            }}
                          >
                            <circle r={9} fill="#ef4444" stroke="#ffffff" strokeWidth={1.5} />
                            <text x={0} y={3.5} textAnchor="middle" fill="#ffffff" fontSize={11} fontWeight={700}>
                              ×
                            </text>
                          </g>
                        </>
                      )}
                    </g>
                  );
                }

                return (
                  <g
                    key={item.id}
                    clipPath={clipUrl}
                    className="finance-draw-shape"
                    onMouseDown={e => startShapeDrag(e, item, "move")}
                    onContextMenu={e => {
                      if (tool !== "none") return;
                      e.preventDefault();
                      e.stopPropagation();
                      deleteDrawing(item.id);
                    }}
                  >
                    <line
                      x1={item.x1}
                      y1={item.y1}
                      x2={item.x2}
                      y2={item.y2}
                      stroke="transparent"
                      strokeWidth={12}
                    />
                    <line
                      x1={item.x1}
                      y1={item.y1}
                      x2={item.x2}
                      y2={item.y2}
                      stroke={item.color}
                      strokeWidth={isSelected ? 3 : 2}
                      strokeDasharray={item.type === "hline" ? "6 4" : isDraft ? "5 4" : undefined}
                    />
                    {item.priceLabel && (
                      <g
                        transform={`translate(${Math.max(8, item.x2 - 58)}, ${
                          item.y1 - item.paneTop < 20 ? item.y1 + 4 : item.y1 - 18
                        })`}
                      >
                        <rect width={54} height={16} rx={4} fill={item.color} />
                        <text x={27} y={11.5} textAnchor="middle" fill="#ffffff" fontSize={10} fontWeight={700}>
                          {item.priceLabel}
                        </text>
                      </g>
                    )}
                    {isSelected && item.type !== "hline" && (
                      <>
                        <circle
                          cx={item.x1}
                          cy={item.y1}
                          r={5}
                          fill="#ffffff"
                          stroke={item.color}
                          strokeWidth={2}
                          className="finance-draw-handle"
                          onMouseDown={e => startShapeDrag(e, item, "p1")}
                        />
                        <circle
                          cx={item.x2}
                          cy={item.y2}
                          r={5}
                          fill="#ffffff"
                          stroke={item.color}
                          strokeWidth={2}
                          className="finance-draw-handle"
                          onMouseDown={e => startShapeDrag(e, item, "p2")}
                        />
                      </>
                    )}
                    {isSelected && (
                      <g
                        transform={`translate(${
                          item.type === "hline" ? Math.max(24, item.x2 - 74) : (item.x1 + item.x2) / 2
                        }, ${Math.max(item.paneTop + 12, (item.y1 + item.y2) / 2 - 14)})`}
                        className="finance-draw-delete-badge"
                        onMouseDown={e => e.stopPropagation()}
                        onClick={e => {
                          e.stopPropagation();
                          deleteDrawing(item.id);
                        }}
                      >
                        <circle r={9} fill="#ef4444" stroke="#ffffff" strokeWidth={1.5} />
                        <text x={0} y={3.5} textAnchor="middle" fill="#ffffff" fontSize={11} fontWeight={700}>
                          ×
                        </text>
                      </g>
                    )}
                  </g>
                );
              })}
            </svg>
          )}
        </div>
      )}

      {ichimokuDiagnostic && (
        <FinanceIchimokuGuideModal
          open={ichimokuGuideOpen}
          onClose={() => setIchimokuGuideOpen(false)}
          symbol={symbol}
          diagnostic={ichimokuDiagnostic}
          currentParams={{
            tenkanPeriod: params.ichimoku.tenkanPeriod,
            kijunPeriod: params.ichimoku.kijunPeriod,
            senkouBPeriod: params.ichimoku.senkouBPeriod,
            displacement: params.ichimoku.displacement,
          }}
          onApplyPreset={preset =>
            updateParams(prev => ({
              ...prev,
              ichimoku: {
                ...prev.ichimoku,
                ...preset,
              },
            }))
          }
          dark={dark}
        />
      )}
    </div>
  );
}
