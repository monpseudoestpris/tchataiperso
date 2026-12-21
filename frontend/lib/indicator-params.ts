import { type IndicatorFillConfig } from "./chart-zone-fills";
import { ISO_PRESSURE_STRATEGIES, type IsoPressureMaType, type IsoPressureStrategy } from "./indicators";
import type {
  CandlestickEngineMode,
  CandlestickLabelLang,
} from "./indicators-candlesticks";
import type { AcpLabelLang, AcpLastPivotFilter } from "./indicators-chart-patterns";
import type {
  SmcMode,
  SmcOrderBlockFilter,
  SmcOrderBlockMitigation,
  SmcStructureFilter,
  SmcStyle,
} from "./indicators-smc";

export type IndicatorKey =
  | "sma20"
  | "sma50"
  | "sma200"
  | "ema20"
  | "ema50"
  | "boll"
  | "keltner"
  | "donchian"
  | "std_dev_channel"
  | "log_reg_channel"
  | "smc_luxalgo"
  | "acp_trendoscope"
  | "candlestick_patterns"
  | "buy_levels"
  | "divergences"
  | "ichimoku"
  | "supertrend"
  | "supertrend_plus"
  | "sr_channels"
  | "turtle_revelio"
  | "weinstein"
  | "minervini"
  | "pivots"
  | "vwap"
  | "sar"
  | "volume"
  | "rsi"
  | "laguerre_rsi"
  | "macd"
  | "wae"
  | "rex"
  | "isopressure"
  | "ttm_squeeze"
  | "sqzmom_lb"
  | "mansfield"
  | "atr_ratio"
  | "frog_id"
  | "amihud"
  | "stoch"
  | "willr"
  | "cci"
  | "mfi"
  | "roc"
  | "atr"
  | "adx"
  | "obv";

export const DIVERGENCE_OSCILLATOR_SCOPES = [
  "Tous (13 oscillateurs)",
  "Classiques (RSI, MACD, Stoch, CCI, MFI, OBV)",
  "Momentum (RSI, MACD, Stoch, Will %R, ROC, LaRSI)",
  "Flux & Pression (MFI, OBV, IsoPressure, REX)",
  "Oscillateurs ouverts uniquement",
] as const;

export type DivergenceOscillatorScope = (typeof DIVERGENCE_OSCILLATOR_SCOPES)[number];

export type IsoPressureParams = {
  strategy: IsoPressureStrategy;
  length: number;
  showRaw: boolean;
  show5: boolean;
  show20: boolean;
  show50: boolean;
  show100: boolean;
  show200: boolean;
  wrsiTest: number;
  wstochTest: number;
  wcciTest: number;
  wmfiTest: number;
  maTypeTest: IsoPressureMaType;
};

const baseFill = (
  upColor = "#10b981",
  downColor = "#f43f5e",
  reference: IndicatorFillConfig["reference"] = "auto",
  extra: Partial<IndicatorFillConfig> = {},
): IndicatorFillConfig => ({
  enabled: false,
  upColor,
  downColor,
  opacity: 0.16,
  reference,
  ...extra,
});

export type IndicatorParamsMap = {
  sma20: { period: number; fill: IndicatorFillConfig };
  sma50: { period: number; fill: IndicatorFillConfig };
  sma200: { period: number; fill: IndicatorFillConfig };
  ema20: { period: number; fill: IndicatorFillConfig };
  ema50: { period: number; fill: IndicatorFillConfig };
  boll: { period: number; mult: number; fill: IndicatorFillConfig };
  keltner: {
    period: number;
    atrPeriod: number;
    mult: number;
    useEma: boolean;
    fill: IndicatorFillConfig;
  };
  donchian: {
    period: number;
    showMid: boolean;
    showBreakouts: boolean;
    fill: IndicatorFillConfig;
  };
  std_dev_channel: {
    length: number;
    upperMult: number;
    lowerMult: number;
    showInner: boolean;
    useFullRange: boolean;
    fill: IndicatorFillConfig;
  };
  log_reg_channel: {
    length: number;
    upperMult: number;
    lowerMult: number;
    showInner: boolean;
    useFullRange: boolean;
    fill: IndicatorFillConfig;
  };
  smc_luxalgo: {
    mode: SmcMode;
    style: SmcStyle;
    swingsLength: number;
    showInternals: boolean;
    showInternalBull: SmcStructureFilter;
    showInternalBear: SmcStructureFilter;
    internalFilterConfluence: boolean;
    showStructure: boolean;
    showSwingBull: SmcStructureFilter;
    showSwingBear: SmcStructureFilter;
    showSwings: boolean;
    showHighLowSwings: boolean;
    showInternalOrderBlocks: boolean;
    internalOrderBlocksSize: number;
    showSwingOrderBlocks: boolean;
    swingOrderBlocksSize: number;
    orderBlockFilter: SmcOrderBlockFilter;
    orderBlockMitigation: SmcOrderBlockMitigation;
    showEqualHighsLows: boolean;
    equalHighsLowsLength: number;
    equalHighsLowsThreshold: number;
    showFairValueGaps: boolean;
    fairValueGapsThreshold: boolean;
    fairValueGapsExtend: number;
    showPremiumDiscountZones: boolean;
    showDailyLevels: boolean;
    showWeeklyLevels: boolean;
    showMonthlyLevels: boolean;
    colorCandles: boolean;
    fill: IndicatorFillConfig;
  };
  acp_trendoscope: {
    lang: AcpLabelLang;
    numberOfPivots: number;
    useZigzag1: boolean;
    zigzagLength1: number;
    depth1: number;
    useZigzag2: boolean;
    zigzagLength2: number;
    depth2: number;
    useZigzag3: boolean;
    zigzagLength3: number;
    depth3: number;
    useZigzag4: boolean;
    zigzagLength4: number;
    depth4: number;
    errorThreshold: number;
    flatThreshold: number;
    lastPivotDirection: AcpLastPivotFilter;
    checkBarRatio: boolean;
    avoidOverlap: boolean;
    repaint: boolean;
    allowChannels: boolean;
    allowWedges: boolean;
    allowTriangles: boolean;
    allowRisingPatterns: boolean;
    allowFallingPatterns: boolean;
    allowNonDirectionalPatterns: boolean;
    showZigzag: boolean;
    showPatternLabel: boolean;
    showPivotLabels: boolean;
    patternLineWidth: number;
    maxPatterns: number;
    fill: IndicatorFillConfig;
  };
  candlestick_patterns: {
    engine: CandlestickEngineMode;
    lang: CandlestickLabelLang;
    trendBars: number;
    dojiSize: number;
    showBullish: boolean;
    showBearish: boolean;
    showNeutral: boolean;
    antiOverlap: boolean;
    fill: IndicatorFillConfig;
  };
  buy_levels: {
    fibLookback: number;
    atrStopMult: number;
    showFib: boolean;
    showPivots: boolean;
    showTargets: boolean;
    fill: IndicatorFillConfig;
  };
  divergences: {
    showRegularBull: boolean;
    showRegularBear: boolean;
    showHiddenBull: boolean;
    showHiddenBear: boolean;
    oscillatorScope: DivergenceOscillatorScope;
    minConfluence: number;
    pivotSource: "High/Low" | "Close";
    pivotLeft: number;
    pivotRight: number;
    maxLookbackBars: number;
    checkLineOfSight: boolean;
    extremeZoneOnly: boolean;
    drawOnOscillators: boolean;
    maxDisplayed: number;
    fill: IndicatorFillConfig;
  };
  ichimoku: {
    tenkanPeriod: number;
    kijunPeriod: number;
    senkouBPeriod: number;
    displacement: number;
    showTenkan: boolean;
    showKijun: boolean;
    showChikou: boolean;
    showCloud: boolean;
    showFutureCloud: boolean;
    showSignals: boolean;
    fill: IndicatorFillConfig;
  };
  supertrend: { period: number; multiplier: number; fill: IndicatorFillConfig };
  supertrend_plus: {
    atrPeriod: number;
    multiplier: number;
    emaPeriod: number;
    volMaPeriod: number;
    useEmaFilter: boolean;
    useVolFilter: boolean;
    tp1Mult: number;
    tp2Mult: number;
    showMarkers: boolean;
    showTpSl: boolean;
    fill: IndicatorFillConfig;
  };
  sr_channels: {
    prd: number;
    ppsrc: "High/Low" | "Close/Open";
    channelW: number;
    minStrength: number;
    maxNumSr: number;
    loopback: number;
    showBreakouts: boolean;
    fill: IndicatorFillConfig;
  };
  turtle_revelio: {
    nEntry: number;
    mExit: number;
    atrLen: number;
    atrMult: number;
    dayTrading: boolean;
    closeH: number;
    closeMin: number;
    openH: number;
    openMin: number;
    showMarkers: boolean;
    fill: IndicatorFillConfig;
  };
  weinstein: { weeksPeriod: number; slopePct: number; showMarkers: boolean; fill: IndicatorFillConfig };
  minervini: { period: number; fill: IndicatorFillConfig };
  pivots: { showPP: boolean; showEP: boolean; showVCP: boolean; showNR7: boolean; fill: IndicatorFillConfig };
  vwap: { fill: IndicatorFillConfig };
  sar: { step: number; max: number; fill: IndicatorFillConfig };
  rsi: { period: number; overbought: number; oversold: number; fill: IndicatorFillConfig };
  laguerre_rsi: {
    alpha: number;
    overbought: number;
    oversold: number;
    showSignals: boolean;
    fill: IndicatorFillConfig;
  };
  macd: { fast: number; slow: number; signal: number; fill: IndicatorFillConfig };
  wae: {
    sensitivity: number;
    fastLength: number;
    slowLength: number;
    channelLength: number;
    mult: number;
    deadzoneAtrLen: number;
    deadzoneMult: number;
    fill: IndicatorFillConfig;
  };
  rex: { period: number; signal: number; fill: IndicatorFillConfig };
  isopressure: IsoPressureParams & { fill: IndicatorFillConfig };
  ttm_squeeze: { period: number; bbMult: number; kcMult: number; fill: IndicatorFillConfig };
  sqzmom_lb: {
    bbLength: number;
    bbMult: number;
    kcLength: number;
    kcMult: number;
    useTrueRange: boolean;
    strictLazybear: boolean;
    fill: IndicatorFillConfig;
  };
  mansfield: { weeksPeriod: number; driftPct: number; fill: IndicatorFillConfig };
  atr_ratio: { fast: number; slow: number; threshold: number; fill: IndicatorFillConfig };
  frog_id: { windowBars: number; fill: IndicatorFillConfig };
  amihud: { windowBars: number; fill: IndicatorFillConfig };
  stoch: { period: number; signal: number; fill: IndicatorFillConfig };
  willr: { period: number; fill: IndicatorFillConfig };
  cci: { period: number; fill: IndicatorFillConfig };
  mfi: { period: number; overbought: number; oversold: number; fill: IndicatorFillConfig };
  roc: { period: number; fill: IndicatorFillConfig };
  atr: { period: number; fill: IndicatorFillConfig };
  adx: { period: number; fill: IndicatorFillConfig };
  obv: { fill: IndicatorFillConfig };
};

export type ConfigurableIndicatorKey = keyof IndicatorParamsMap;

export const DEFAULT_INDICATOR_PARAMS: IndicatorParamsMap = {
  sma20: { period: 20, fill: baseFill("#10b981", "#f43f5e", "close", { opacity: 0.14 }) },
  sma50: { period: 50, fill: baseFill("#10b981", "#f43f5e", "close", { opacity: 0.14 }) },
  sma200: { period: 200, fill: baseFill("#10b981", "#f43f5e", "close", { opacity: 0.14 }) },
  ema20: { period: 20, fill: baseFill("#10b981", "#f43f5e", "close", { opacity: 0.14 }) },
  ema50: { period: 50, fill: baseFill("#10b981", "#f43f5e", "close", { opacity: 0.14 }) },
  boll: { period: 20, mult: 2, fill: baseFill("#64748b", "#64748b", "auto", { opacity: 0.12 }) },
  keltner: {
    period: 20,
    atrPeriod: 10,
    mult: 2.0,
    useEma: true,
    fill: baseFill("#0ea5e9", "#0ea5e9", "auto", { enabled: true, opacity: 0.1 }),
  },
  donchian: {
    period: 20,
    showMid: true,
    showBreakouts: true,
    fill: baseFill("#14b8a6", "#14b8a6", "auto", { enabled: true, opacity: 0.1 }),
  },
  std_dev_channel: {
    length: 100,
    upperMult: 2.0,
    lowerMult: 2.0,
    showInner: true,
    useFullRange: false,
    fill: baseFill("#6366f1", "#6366f1", "auto", { enabled: true, opacity: 0.1 }),
  },
  log_reg_channel: {
    length: 252,
    upperMult: 2.0,
    lowerMult: 2.0,
    showInner: true,
    useFullRange: true,
    fill: baseFill("#a855f7", "#a855f7", "auto", { enabled: true, opacity: 0.1 }),
  },
  smc_luxalgo: {
    mode: "Historical",
    style: "Colored",
    swingsLength: 50,
    showInternals: true,
    showInternalBull: "All",
    showInternalBear: "All",
    internalFilterConfluence: false,
    showStructure: true,
    showSwingBull: "All",
    showSwingBear: "All",
    showSwings: false,
    showHighLowSwings: true,
    showInternalOrderBlocks: true,
    internalOrderBlocksSize: 5,
    showSwingOrderBlocks: false,
    swingOrderBlocksSize: 5,
    orderBlockFilter: "Atr",
    orderBlockMitigation: "High/Low",
    showEqualHighsLows: true,
    equalHighsLowsLength: 3,
    equalHighsLowsThreshold: 0.1,
    showFairValueGaps: false,
    fairValueGapsThreshold: true,
    fairValueGapsExtend: 1,
    showPremiumDiscountZones: false,
    showDailyLevels: false,
    showWeeklyLevels: false,
    showMonthlyLevels: false,
    colorCandles: false,
    fill: baseFill("#089981", "#f23645", "auto", { enabled: true, opacity: 0.2 }),
  },
  acp_trendoscope: {
    lang: "FR",
    numberOfPivots: 5,
    useZigzag1: true,
    zigzagLength1: 8,
    depth1: 55,
    useZigzag2: false,
    zigzagLength2: 13,
    depth2: 34,
    useZigzag3: false,
    zigzagLength3: 21,
    depth3: 21,
    useZigzag4: false,
    zigzagLength4: 34,
    depth4: 13,
    errorThreshold: 20,
    flatThreshold: 20,
    lastPivotDirection: "both",
    checkBarRatio: true,
    avoidOverlap: true,
    repaint: false,
    allowChannels: true,
    allowWedges: true,
    allowTriangles: true,
    allowRisingPatterns: true,
    allowFallingPatterns: true,
    allowNonDirectionalPatterns: true,
    showZigzag: true,
    showPatternLabel: true,
    showPivotLabels: true,
    patternLineWidth: 2,
    maxPatterns: 20,
    fill: baseFill("#10b981", "#f43f5e", "auto", { enabled: true, opacity: 0.14 }),
  },
  candlestick_patterns: {
    engine: "Hybrid",
    lang: "FR",
    trendBars: 5,
    dojiSize: 0.05,
    showBullish: true,
    showBearish: true,
    showNeutral: true,
    antiOverlap: true,
    fill: baseFill("#22c55e", "#f43f5e", "auto", { enabled: false, opacity: 0.14 }),
  },
  buy_levels: {
    fibLookback: 120,
    atrStopMult: 1.5,
    showFib: true,
    showPivots: true,
    showTargets: true,
    fill: baseFill("#059669", "#dc2626", "auto", { enabled: true, opacity: 0.14 }),
  },
  divergences: {
    showRegularBull: true,
    showRegularBear: true,
    showHiddenBull: false,
    showHiddenBear: false,
    oscillatorScope: "Tous (13 oscillateurs)",
    minConfluence: 1,
    pivotSource: "High/Low",
    pivotLeft: 5,
    pivotRight: 2,
    maxLookbackBars: 60,
    checkLineOfSight: true,
    extremeZoneOnly: false,
    drawOnOscillators: true,
    maxDisplayed: 12,
    fill: baseFill("#10b981", "#f43f5e", "auto", { enabled: true, opacity: 0.2 }),
  },
  ichimoku: {
    tenkanPeriod: 9,
    kijunPeriod: 26,
    senkouBPeriod: 52,
    displacement: 26,
    showTenkan: true,
    showKijun: true,
    showChikou: true,
    showCloud: true,
    showFutureCloud: true,
    showSignals: true,
    fill: baseFill("#10b981", "#f43f5e", "auto", { enabled: true, opacity: 0.18 }),
  },
  supertrend: {
    period: 10,
    multiplier: 3,
    fill: baseFill("#10b981", "#f43f5e", "close", { enabled: true, opacity: 0.16 }),
  },
  supertrend_plus: {
    atrPeriod: 10,
    multiplier: 3.0,
    emaPeriod: 200,
    volMaPeriod: 20,
    useEmaFilter: true,
    useVolFilter: false,
    tp1Mult: 1.5,
    tp2Mult: 3.0,
    showMarkers: true,
    showTpSl: true,
    fill: baseFill("#10b981", "#f43f5e", "close", { enabled: true, opacity: 0.16 }),
  },
  sr_channels: {
    prd: 10,
    ppsrc: "High/Low",
    channelW: 5,
    minStrength: 1,
    maxNumSr: 6,
    loopback: 290,
    showBreakouts: true,
    fill: baseFill("#10b981", "#f43f5e", "auto", { enabled: true, opacity: 0.16 }),
  },
  turtle_revelio: {
    nEntry: 20,
    mExit: 10,
    atrLen: 20,
    atrMult: 2.0,
    dayTrading: true,
    closeH: 16,
    closeMin: 30,
    openH: 18,
    openMin: 0,
    showMarkers: true,
    fill: baseFill("#10b981", "#f43f5e", "close", { enabled: true, opacity: 0.14 }),
  },
  weinstein: {
    weeksPeriod: 30,
    slopePct: 0.35,
    showMarkers: true,
    fill: baseFill("#10b981", "#f43f5e", "close", { enabled: true, opacity: 0.12 }),
  },
  minervini: {
    period: 150,
    fill: baseFill("#10b981", "#f43f5e", "close", { enabled: false, opacity: 0.12 }),
  },
  pivots: {
    showPP: true,
    showEP: true,
    showVCP: true,
    showNR7: false,
    fill: baseFill("#10b981", "#f43f5e", "close", { enabled: false, opacity: 0.1 }),
  },
  vwap: { fill: baseFill("#10b981", "#f43f5e", "close", { opacity: 0.14 }) },
  sar: { step: 0.02, max: 0.2, fill: baseFill("#10b981", "#f43f5e", "close", { opacity: 0.14 }) },
  rsi: {
    period: 14,
    overbought: 70,
    oversold: 30,
    fill: baseFill("#f43f5e", "#10b981", "auto", { opacity: 0.18, upperThreshold: 70, lowerThreshold: 30 }),
  },
  laguerre_rsi: {
    alpha: 0.2,
    overbought: 80,
    oversold: 20,
    showSignals: true,
    fill: baseFill("#f43f5e", "#10b981", "auto", { opacity: 0.18, upperThreshold: 80, lowerThreshold: 20 }),
  },
  macd: {
    fast: 12,
    slow: 26,
    signal: 9,
    fill: baseFill("#10b981", "#f43f5e", "auto", { opacity: 0.16, upperThreshold: 0, lowerThreshold: 0 }),
  },
  wae: {
    sensitivity: 150,
    fastLength: 20,
    slowLength: 40,
    channelLength: 20,
    mult: 2.0,
    deadzoneAtrLen: 100,
    deadzoneMult: 3.7,
    fill: baseFill("#10b981", "#f43f5e", "auto", { opacity: 0.14, upperThreshold: 0, lowerThreshold: 0 }),
  },
  rex: {
    period: 14,
    signal: 14,
    fill: baseFill("#10b981", "#f43f5e", "auto", { opacity: 0.16, upperThreshold: 0, lowerThreshold: 0 }),
  },
  isopressure: {
    strategy: "Best Overall 5 20",
    length: 14,
    showRaw: false,
    show5: true,
    show20: true,
    show50: false,
    show100: false,
    show200: false,
    wrsiTest: 0.3,
    wstochTest: 0.1,
    wcciTest: 0.1,
    wmfiTest: 0.5,
    maTypeTest: "RMA",
    fill: baseFill("#10b981", "#f43f5e", "auto", { opacity: 0.15, upperThreshold: 0, lowerThreshold: 0 }),
  },
  ttm_squeeze: {
    period: 20,
    bbMult: 2.0,
    kcMult: 1.5,
    fill: baseFill("#10b981", "#f43f5e", "auto", { opacity: 0.14, upperThreshold: 0, lowerThreshold: 0 }),
  },
  sqzmom_lb: {
    bbLength: 20,
    bbMult: 2.0,
    kcLength: 20,
    kcMult: 1.5,
    useTrueRange: true,
    strictLazybear: true,
    fill: baseFill("#10b981", "#f43f5e", "auto", { opacity: 0.14, upperThreshold: 0, lowerThreshold: 0 }),
  },
  mansfield: {
    weeksPeriod: 52,
    driftPct: 8.0,
    fill: baseFill("#10b981", "#f43f5e", "auto", { enabled: true, opacity: 0.16, upperThreshold: 0, lowerThreshold: 0 }),
  },
  atr_ratio: {
    fast: 5,
    slow: 60,
    threshold: 0.75,
    fill: baseFill("#f43f5e", "#10b981", "auto", { enabled: true, opacity: 0.16, upperThreshold: 1.0, lowerThreshold: 0.75 }),
  },
  frog_id: {
    windowBars: 126,
    fill: baseFill("#f59e0b", "#10b981", "auto", { enabled: true, opacity: 0.16, upperThreshold: 0, lowerThreshold: -0.05 }),
  },
  amihud: {
    windowBars: 21,
    fill: baseFill("#f43f5e", "#10b981", "auto", { opacity: 0.15, upperThreshold: 2.0, lowerThreshold: 0.5 }),
  },
  stoch: {
    period: 14,
    signal: 3,
    fill: baseFill("#10b981", "#f43f5e", "auto", { opacity: 0.16, upperThreshold: 80, lowerThreshold: 20 }),
  },
  willr: {
    period: 14,
    fill: baseFill("#f43f5e", "#10b981", "auto", { opacity: 0.18, upperThreshold: -20, lowerThreshold: -80 }),
  },
  cci: {
    period: 20,
    fill: baseFill("#f43f5e", "#10b981", "auto", { opacity: 0.18, upperThreshold: 100, lowerThreshold: -100 }),
  },
  mfi: {
    period: 14,
    overbought: 80,
    oversold: 20,
    fill: baseFill("#f43f5e", "#10b981", "auto", { opacity: 0.18, upperThreshold: 80, lowerThreshold: 20 }),
  },
  roc: {
    period: 12,
    fill: baseFill("#10b981", "#f43f5e", "auto", { opacity: 0.16, upperThreshold: 0, lowerThreshold: 0 }),
  },
  atr: {
    period: 14,
    fill: baseFill("#f97316", "#64748b", "auto", { opacity: 0.16, upperThreshold: 0, lowerThreshold: 0 }),
  },
  adx: {
    period: 14,
    fill: baseFill("#10b981", "#f43f5e", "auto", { opacity: 0.15, upperThreshold: 25, lowerThreshold: 25 }),
  },
  obv: {
    fill: baseFill("#10b981", "#f43f5e", "auto", { opacity: 0.15, upperThreshold: 0, lowerThreshold: 0 }),
  },
};

export type ParamFieldDef =
  | {
      type?: "number";
      field: string;
      label: string;
      min: number;
      max: number;
      step: number;
    }
  | {
      type: "select";
      field: string;
      label: string;
      options: readonly string[];
    }
  | {
      type: "boolean";
      field: string;
      label: string;
    };

export const INDICATOR_PARAM_DEFS: Record<
  ConfigurableIndicatorKey,
  { title: string; fields: ParamFieldDef[] }
> = {
  sma20: { title: "SMA 1", fields: [{ field: "period", label: "Période", min: 2, max: 500, step: 1 }] },
  sma50: { title: "SMA 2", fields: [{ field: "period", label: "Période", min: 2, max: 500, step: 1 }] },
  sma200: { title: "SMA 3", fields: [{ field: "period", label: "Période", min: 2, max: 500, step: 1 }] },
  ema20: { title: "EMA 1", fields: [{ field: "period", label: "Période", min: 2, max: 500, step: 1 }] },
  ema50: { title: "EMA 2", fields: [{ field: "period", label: "Période", min: 2, max: 500, step: 1 }] },
  boll: {
    title: "Bandes de Bollinger",
    fields: [
      { field: "period", label: "Période", min: 2, max: 200, step: 1 },
      { field: "mult", label: "Écart-type (σ)", min: 0.5, max: 6, step: 0.1 },
    ],
  },
  keltner: {
    title: "Canaux de Keltner (EMA/SMA + ATR)",
    fields: [
      { field: "period", label: "Période MM", min: 2, max: 200, step: 1 },
      { field: "atrPeriod", label: "Période ATR", min: 2, max: 100, step: 1 },
      { field: "mult", label: "Multiplicateur (×ATR)", min: 0.5, max: 6, step: 0.1 },
      { type: "boolean", field: "useEma", label: "Utiliser EMA (sinon SMA)" },
    ],
  },
  donchian: {
    title: "Canal de Donchian (Plus Haut / Plus Bas)",
    fields: [
      { field: "period", label: "Période (N)", min: 2, max: 400, step: 1 },
      { type: "boolean", field: "showMid", label: "Ligne médiane" },
      { type: "boolean", field: "showBreakouts", label: "Signaux cassures" },
    ],
  },
  std_dev_channel: {
    title: "Standard Deviation Channel (Régression Linéaire)",
    fields: [
      { field: "length", label: "Fenêtre (barres)", min: 10, max: 2000, step: 5 },
      { field: "upperMult", label: "Bande haute (+σ)", min: 0.5, max: 5, step: 0.1 },
      { field: "lowerMult", label: "Bande basse (−σ)", min: 0.5, max: 5, step: 0.1 },
      { type: "boolean", field: "showInner", label: "Bandes internes (±1σ)" },
      { type: "boolean", field: "useFullRange", label: "Toute la plage" },
    ],
  },
  log_reg_channel: {
    title: "Log Regression Channel (Régression Logarithmique)",
    fields: [
      { field: "length", label: "Fenêtre (barres)", min: 10, max: 2000, step: 5 },
      { field: "upperMult", label: "Bande haute (+σ)", min: 0.5, max: 5, step: 0.1 },
      { field: "lowerMult", label: "Bande basse (−σ)", min: 0.5, max: 5, step: 0.1 },
      { type: "boolean", field: "showInner", label: "Bandes internes (±1σ)" },
      { type: "boolean", field: "useFullRange", label: "Toute la plage" },
    ],
  },
  smc_luxalgo: {
    title: "Smart Money Concepts [LuxAlgo] (BOS · CHoCH · Order Blocks · FVG · EQH/EQL)",
    fields: [
      { type: "select", field: "mode", label: "Mode", options: ["Historical", "Present"] },
      { type: "select", field: "style", label: "Thème", options: ["Colored", "Monochrome"] },
      { field: "swingsLength", label: "Longueur Swing", min: 10, max: 200, step: 5 },
      { type: "boolean", field: "showInternals", label: "Structure Interne" },
      { type: "select", field: "showInternalBull", label: "Interne Haussière", options: ["All", "BOS", "CHoCH"] },
      { type: "select", field: "showInternalBear", label: "Interne Baissière", options: ["All", "BOS", "CHoCH"] },
      { type: "boolean", field: "internalFilterConfluence", label: "Filtre Confluence" },
      { type: "boolean", field: "showStructure", label: "Structure Swing" },
      { type: "select", field: "showSwingBull", label: "Swing Haussière", options: ["All", "BOS", "CHoCH"] },
      { type: "select", field: "showSwingBear", label: "Swing Baissière", options: ["All", "BOS", "CHoCH"] },
      { type: "boolean", field: "showSwings", label: "Points HH/HL/LH/LL" },
      { type: "boolean", field: "showHighLowSwings", label: "Strong/Weak H/L" },
      { type: "boolean", field: "showInternalOrderBlocks", label: "Internal OB" },
      { field: "internalOrderBlocksSize", label: "Max Internal OB", min: 1, max: 20, step: 1 },
      { type: "boolean", field: "showSwingOrderBlocks", label: "Swing OB" },
      { field: "swingOrderBlocksSize", label: "Max Swing OB", min: 1, max: 20, step: 1 },
      { type: "select", field: "orderBlockFilter", label: "Filtre Volatilité OB", options: ["Atr", "Cumulative Mean Range"] },
      { type: "select", field: "orderBlockMitigation", label: "Mitigation OB", options: ["High/Low", "Close"] },
      { type: "boolean", field: "showEqualHighsLows", label: "EQH / EQL" },
      { field: "equalHighsLowsLength", label: "Barres EQH/EQL", min: 1, max: 20, step: 1 },
      { field: "equalHighsLowsThreshold", label: "Seuil EQH/EQL", min: 0.05, max: 0.5, step: 0.05 },
      { type: "boolean", field: "showFairValueGaps", label: "Fair Value Gaps (FVG)" },
      { type: "boolean", field: "fairValueGapsThreshold", label: "Seuil auto FVG" },
      { field: "fairValueGapsExtend", label: "Extension FVG", min: 0, max: 20, step: 1 },
      { type: "boolean", field: "showPremiumDiscountZones", label: "Zones Premium/Discount" },
      { type: "boolean", field: "showDailyLevels", label: "Jour (PDH/PDL)" },
      { type: "boolean", field: "showWeeklyLevels", label: "Semaine (PWH/PWL)" },
      { type: "boolean", field: "showMonthlyLevels", label: "Mois (PMH/PML)" },
      { type: "boolean", field: "colorCandles", label: "Colorer les bougies" },
    ],
  },
  acp_trendoscope: {
    title: "Auto Chart Patterns [Trendoscope®] (Triangles · Biseaux · Canaux · ZigZag)",
    fields: [
      { type: "select", field: "lang", label: "Langue", options: ["FR", "EN"] },
      { field: "numberOfPivots", label: "Nb de pivots", min: 5, max: 6, step: 1 },
      { type: "boolean", field: "useZigzag1", label: "ZigZag 1" },
      { field: "zigzagLength1", label: "Longueur ZZ1", min: 2, max: 100, step: 1 },
      { type: "boolean", field: "useZigzag2", label: "ZigZag 2" },
      { field: "zigzagLength2", label: "Longueur ZZ2", min: 2, max: 120, step: 1 },
      { type: "boolean", field: "useZigzag3", label: "ZigZag 3" },
      { field: "zigzagLength3", label: "Longueur ZZ3", min: 2, max: 150, step: 1 },
      { type: "boolean", field: "useZigzag4", label: "ZigZag 4" },
      { field: "zigzagLength4", label: "Longueur ZZ4", min: 2, max: 200, step: 1 },
      { field: "errorThreshold", label: "Tolérance (%)", min: 5, max: 60, step: 5 },
      { field: "flatThreshold", label: "Seuil plat (%)", min: 5, max: 35, step: 5 },
      { type: "select", field: "lastPivotDirection", label: "Dernier pivot", options: ["both", "up", "down", "custom"] },
      { type: "boolean", field: "checkBarRatio", label: "Ratio barres (0,382)" },
      { type: "boolean", field: "avoidOverlap", label: "Sans chevauchement" },
      { type: "boolean", field: "repaint", label: "Temps réel (Repaint)" },
      { type: "boolean", field: "allowChannels", label: "Canaux" },
      { type: "boolean", field: "allowWedges", label: "Biseaux (Wedges)" },
      { type: "boolean", field: "allowTriangles", label: "Triangles" },
      { type: "boolean", field: "allowRisingPatterns", label: "Figures haussières" },
      { type: "boolean", field: "allowFallingPatterns", label: "Figures baissières" },
      { type: "boolean", field: "allowNonDirectionalPatterns", label: "Bi-directionnelles" },
      { type: "boolean", field: "showZigzag", label: "Tracé ZigZag" },
      { type: "boolean", field: "showPatternLabel", label: "Nom des figures" },
      { type: "boolean", field: "showPivotLabels", label: "Numéros pivots" },
      { field: "patternLineWidth", label: "Épaisseur traits", min: 1, max: 4, step: 1 },
      { field: "maxPatterns", label: "Max figures", min: 1, max: 50, step: 1 },
    ],
  },
  candlestick_patterns: {
    title: "Figures de Chandeliers Japonais (Pine repo32 + technicalindicators)",
    fields: [
      { type: "select", field: "engine", label: "Moteur", options: ["Hybrid", "Pine (repo32)", "Library (TI)"] },
      { type: "select", field: "lang", label: "Langue", options: ["FR", "EN"] },
      { field: "trendBars", label: "Tendance (barres)", min: 1, max: 30, step: 1 },
      { field: "dojiSize", label: "Seuil Doji", min: 0.01, max: 0.25, step: 0.01 },
      { type: "boolean", field: "showBullish", label: "Figures haussières" },
      { type: "boolean", field: "showBearish", label: "Figures baissières" },
      { type: "boolean", field: "showNeutral", label: "Doji & Marteaux" },
      { type: "boolean", field: "antiOverlap", label: "Anti-chevauchement" },
    ],
  },
  buy_levels: {
    title: "Zones d'Achat, Fibonacci & Stop-Loss ATR",
    fields: [
      { field: "fibLookback", label: "Fenêtre Fibonacci (barres)", min: 30, max: 260, step: 10 },
      { field: "atrStopMult", label: "Multiplicateur Stop ATR", min: 0.5, max: 4.0, step: 0.1 },
      { type: "boolean", field: "showFib", label: "Afficher Fibonacci (38,2 / 50 / 61,8%)" },
      { type: "boolean", field: "showPivots", label: "Afficher Supports/Résistances pivots" },
      { type: "boolean", field: "showTargets", label: "Afficher Objectifs TP 2R / 3R" },
    ],
  },
  divergences: {
    title: "Scanner de Divergences Multi-Oscillateurs (Positives / Négatives & Cachées)",
    fields: [
      { type: "boolean", field: "showRegularBull", label: "Div. positive régulière (↑)" },
      { type: "boolean", field: "showRegularBear", label: "Div. négative régulière (↓)" },
      { type: "boolean", field: "showHiddenBull", label: "Div. positive cachée (H+)" },
      { type: "boolean", field: "showHiddenBear", label: "Div. négative cachée (H-)" },
      { type: "select", field: "oscillatorScope", label: "Oscillateurs scannés", options: DIVERGENCE_OSCILLATOR_SCOPES },
      { field: "minConfluence", label: "Confluence min.", min: 1, max: 6, step: 1 },
      { type: "select", field: "pivotSource", label: "Source pivots prix", options: ["High/Low", "Close"] },
      { field: "pivotLeft", label: "Barres gauche", min: 2, max: 25, step: 1 },
      { field: "pivotRight", label: "Confirmation droite", min: 1, max: 15, step: 1 },
      { field: "maxLookbackBars", label: "Écart max (barres)", min: 15, max: 150, step: 5 },
      { type: "boolean", field: "checkLineOfSight", label: "Sans cassure de droite" },
      { type: "boolean", field: "extremeZoneOnly", label: "Zones extrêmes seules" },
      { type: "boolean", field: "drawOnOscillators", label: "Tracer sur sous-panneaux" },
      { field: "maxDisplayed", label: "Max figures tracées", min: 1, max: 40, step: 1 },
    ],
  },
  ichimoku: {
    title: "Ichimoku Kinko Hyo (Nuage Kumo, Tenkan, Kijun, Chikou)",
    fields: [
      { field: "tenkanPeriod", label: "Tenkan-sen", min: 2, max: 100, step: 1 },
      { field: "kijunPeriod", label: "Kijun-sen", min: 5, max: 200, step: 1 },
      { field: "senkouBPeriod", label: "Senkou Span B", min: 10, max: 300, step: 1 },
      { field: "displacement", label: "Décalage (Kumo/Chikou)", min: 1, max: 100, step: 1 },
      { type: "boolean", field: "showTenkan", label: "Tenkan (bleu)" },
      { type: "boolean", field: "showKijun", label: "Kijun (rouge)" },
      { type: "boolean", field: "showChikou", label: "Chikou (-26)" },
      { type: "boolean", field: "showCloud", label: "Nuage Kumo" },
      { type: "boolean", field: "showFutureCloud", label: "Projeter Kumo (+26)" },
      { type: "boolean", field: "showSignals", label: "Signaux Kumo/TK" },
    ],
  },
  supertrend: {
    title: "Supertrend",
    fields: [
      { field: "period", label: "Période ATR", min: 2, max: 100, step: 1 },
      { field: "multiplier", label: "Multiplicateur", min: 0.5, max: 10, step: 0.1 },
    ],
  },
  supertrend_plus: {
    title: "SuperTrend+ (ATR + Filtres EMA/Vol + TP/SL)",
    fields: [
      { field: "atrPeriod", label: "Période ATR", min: 2, max: 100, step: 1 },
      { field: "multiplier", label: "Multiplicateur", min: 0.5, max: 10, step: 0.1 },
      { field: "emaPeriod", label: "Période EMA", min: 10, max: 500, step: 5 },
      { field: "volMaPeriod", label: "MM Volume", min: 2, max: 200, step: 1 },
      { type: "boolean", field: "useEmaFilter", label: "Filtre EMA" },
      { type: "boolean", field: "useVolFilter", label: "Filtre Volume" },
      { field: "tp1Mult", label: "TP1 (×ATR)", min: 0.5, max: 10, step: 0.1 },
      { field: "tp2Mult", label: "TP2 (×ATR)", min: 0.5, max: 15, step: 0.1 },
      { type: "boolean", field: "showMarkers", label: "Signaux A/V" },
      { type: "boolean", field: "showTpSl", label: "Niveaux SL/TP" },
    ],
  },
  sr_channels: {
    title: "Support Resistance Channels (LonesomeTheBlue)",
    fields: [
      { field: "prd", label: "Période pivots (prd)", min: 4, max: 30, step: 1 },
      { type: "select", field: "ppsrc", label: "Source pivots", options: ["High/Low", "Close/Open"] },
      { field: "channelW", label: "Largeur max (%)", min: 1, max: 8, step: 0.5 },
      { field: "minStrength", label: "Force min.", min: 1, max: 10, step: 1 },
      { field: "maxNumSr", label: "Max canaux S/R", min: 1, max: 10, step: 1 },
      { field: "loopback", label: "Fenêtre loopback", min: 100, max: 400, step: 10 },
      { type: "boolean", field: "showBreakouts", label: "Signaux cassures" },
    ],
  },
  turtle_revelio: {
    title: "Turtle Breakout — Revelio (Donchian + Stop ATR)",
    fields: [
      { field: "nEntry", label: "Entrée (N jours)", min: 2, max: 400, step: 1 },
      { field: "mExit", label: "Sortie (M jours)", min: 2, max: 400, step: 1 },
      { field: "atrLen", label: "Période ATR", min: 2, max: 400, step: 1 },
      { field: "atrMult", label: "Stop ATR (×)", min: 0.5, max: 10, step: 0.1 },
      { type: "boolean", field: "dayTrading", label: "Day-Trading NY" },
      { field: "closeH", label: "Clôture NY (h)", min: 0, max: 23, step: 1 },
      { field: "closeMin", label: "Clôture NY (min)", min: 0, max: 55, step: 5 },
      { field: "openH", label: "Ré-entrée NY (h)", min: 0, max: 23, step: 1 },
      { field: "openMin", label: "Ré-entrée NY (min)", min: 0, max: 55, step: 5 },
      { type: "boolean", field: "showMarkers", label: "Marqueurs A/V" },
    ],
  },
  weinstein: {
    title: "Stan Weinstein — Phases 1 à 4 (MM Hebdo)",
    fields: [
      { field: "weeksPeriod", label: "Semaines MM", min: 10, max: 60, step: 1 },
      { field: "slopePct", label: "Seuil pente 4S (%)", min: 0.05, max: 2.0, step: 0.05 },
      { type: "boolean", field: "showMarkers", label: "Marqueurs P1..P4" },
    ],
  },
  minervini: {
    title: "Mark Minervini — SEPA Trend Template (SMA 150)",
    fields: [{ field: "period", label: "Période SMA pivot", min: 50, max: 250, step: 5 }],
  },
  pivots: {
    title: "Signaux Institutionnels (Pocket Pivot · EP · VCP · NR7)",
    fields: [
      { type: "boolean", field: "showPP", label: "Pocket Pivot (PP)" },
      { type: "boolean", field: "showEP", label: "Episodic Pivot (EP)" },
      { type: "boolean", field: "showVCP", label: "Contraction VCP" },
      { type: "boolean", field: "showNR7", label: "NR7 + Inside Bar" },
    ],
  },
  vwap: {
    title: "VWAP",
    fields: [],
  },
  sar: {
    title: "Parabolic SAR",
    fields: [
      { field: "step", label: "Pas (Step)", min: 0.005, max: 0.2, step: 0.005 },
      { field: "max", label: "Maximum", min: 0.05, max: 1, step: 0.05 },
    ],
  },
  rsi: {
    title: "RSI",
    fields: [
      { field: "period", label: "Période", min: 2, max: 100, step: 1 },
      { field: "overbought", label: "Surachat", min: 50, max: 95, step: 1 },
      { field: "oversold", label: "Survente", min: 5, max: 50, step: 1 },
    ],
  },
  laguerre_rsi: {
    title: "Laguerre RSI (John Ehlers / Kıvanç Özbilgiç)",
    fields: [
      { field: "alpha", label: "Alpha (réactivité)", min: 0.05, max: 1.0, step: 0.05 },
      { field: "overbought", label: "Surachat", min: 55, max: 95, step: 1 },
      { field: "oversold", label: "Survente", min: 5, max: 45, step: 1 },
      { type: "boolean", field: "showSignals", label: "Signaux A/V" },
    ],
  },
  macd: {
    title: "MACD",
    fields: [
      { field: "fast", label: "Rapide", min: 2, max: 100, step: 1 },
      { field: "slow", label: "Lente", min: 3, max: 200, step: 1 },
      { field: "signal", label: "Signal", min: 2, max: 50, step: 1 },
    ],
  },
  wae: {
    title: "Waddah Attar Explosion (WAE v2)",
    fields: [
      { field: "sensitivity", label: "Sensibilité", min: 10, max: 500, step: 10 },
      { field: "fastLength", label: "EMA rapide", min: 2, max: 100, step: 1 },
      { field: "slowLength", label: "EMA lente", min: 5, max: 200, step: 1 },
      { field: "channelLength", label: "Période BB", min: 5, max: 100, step: 1 },
      { field: "mult", label: "Multiplicateur BB", min: 0.5, max: 5.0, step: 0.1 },
      { field: "deadzoneAtrLen", label: "ATR DeadZone", min: 10, max: 300, step: 5 },
      { field: "deadzoneMult", label: "Mult. DeadZone", min: 0.5, max: 10, step: 0.1 },
    ],
  },
  rex: {
    title: "Rex Oscillator (REX)",
    fields: [
      { field: "period", label: "Période REX", min: 2, max: 100, step: 1 },
      { field: "signal", label: "Signal", min: 2, max: 100, step: 1 },
    ],
  },
  isopressure: {
    title: "IsoPressure (Isostock backtested)",
    fields: [
      { type: "select", field: "strategy", label: "Stratégie", options: ISO_PRESSURE_STRATEGIES },
      { field: "length", label: "Période", min: 2, max: 100, step: 1 },
      { type: "boolean", field: "showRaw", label: "Brute" },
      { type: "boolean", field: "show5", label: "Pression 5" },
      { type: "boolean", field: "show20", label: "Pression 20" },
      { type: "boolean", field: "show50", label: "Pression 50" },
      { type: "boolean", field: "show100", label: "Pression 100" },
      { type: "boolean", field: "show200", label: "Pression 200" },
      { field: "wrsiTest", label: "Poids RSI (Test)", min: 0, max: 1, step: 0.05 },
      { field: "wstochTest", label: "Poids Stoch (Test)", min: 0, max: 1, step: 0.05 },
      { field: "wcciTest", label: "Poids CCI (Test)", min: 0, max: 1, step: 0.05 },
      { field: "wmfiTest", label: "Poids MFI (Test)", min: 0, max: 1, step: 0.05 },
      { type: "select", field: "maTypeTest", label: "MA (Test)", options: ["RMA", "KMA", "EMA", "WMA", "DEMA", "ALMA", "HMA"] },
    ],
  },
  ttm_squeeze: {
    title: "TTM Squeeze (Bollinger dans Keltner + Momentum)",
    fields: [
      { field: "period", label: "Période", min: 5, max: 60, step: 1 },
      { field: "bbMult", label: "Bollinger (σ)", min: 1.0, max: 4.0, step: 0.1 },
      { field: "kcMult", label: "Keltner (×ATR)", min: 0.8, max: 3.0, step: 0.1 },
    ],
  },
  sqzmom_lb: {
    title: "Squeeze Momentum Indicator (LazyBear / SQZMOM_LB)",
    fields: [
      { field: "bbLength", label: "Période BB", min: 5, max: 100, step: 1 },
      { field: "bbMult", label: "Multiplicateur BB", min: 0.5, max: 5.0, step: 0.1 },
      { field: "kcLength", label: "Période KC", min: 5, max: 100, step: 1 },
      { field: "kcMult", label: "Multiplicateur KC", min: 0.5, max: 5.0, step: 0.1 },
      { type: "boolean", field: "useTrueRange", label: "True Range (KC)" },
      { type: "boolean", field: "strictLazybear", label: "Mode LazyBear strict" },
    ],
  },
  mansfield: {
    title: "Mansfield Relative Strength (Force Relative)",
    fields: [
      { field: "weeksPeriod", label: "Horizon (sem.)", min: 13, max: 104, step: 1 },
      { field: "driftPct", label: "Réf. marché (%/an)", min: 0, max: 20, step: 0.5 },
    ],
  },
  atr_ratio: {
    title: "Contraction Volatilité ATR Court / Long",
    fields: [
      { field: "fast", label: "ATR court", min: 2, max: 30, step: 1 },
      { field: "slow", label: "ATR long", min: 20, max: 200, step: 5 },
      { field: "threshold", label: "Seuil compression", min: 0.4, max: 1.2, step: 0.05 },
    ],
  },
  frog_id: {
    title: "Frog-in-the-Pan — Information Discreteness (ID)",
    fields: [{ field: "windowBars", label: "Fenêtre (barres)", min: 21, max: 252, step: 21 }],
  },
  amihud: {
    title: "Ratio d'Illiquidité d'Amihud (% / M devise)",
    fields: [{ field: "windowBars", label: "Fenêtre (barres)", min: 5, max: 126, step: 1 }],
  },
  stoch: {
    title: "Stochastique",
    fields: [
      { field: "period", label: "Période %K", min: 2, max: 100, step: 1 },
      { field: "signal", label: "Lissage %D", min: 1, max: 30, step: 1 },
    ],
  },
  willr: { title: "Williams %R", fields: [{ field: "period", label: "Période", min: 2, max: 100, step: 1 }] },
  cci: { title: "CCI", fields: [{ field: "period", label: "Période", min: 2, max: 200, step: 1 }] },
  mfi: {
    title: "MFI — Money Flow Index (RSI pondéré par les volumes)",
    fields: [
      { field: "period", label: "Période", min: 2, max: 100, step: 1 },
      { field: "overbought", label: "Surachat", min: 55, max: 95, step: 1 },
      { field: "oversold", label: "Survente", min: 5, max: 45, step: 1 },
    ],
  },
  roc: { title: "ROC (%)", fields: [{ field: "period", label: "Période", min: 1, max: 200, step: 1 }] },
  atr: { title: "ATR", fields: [{ field: "period", label: "Période", min: 2, max: 100, step: 1 }] },
  adx: { title: "ADX / +DI / -DI", fields: [{ field: "period", label: "Période", min: 2, max: 100, step: 1 }] },
  obv: { title: "OBV (On-Balance Volume)", fields: [] },
};

export function isConfigurableIndicator(key: IndicatorKey): key is ConfigurableIndicatorKey {
  return key in INDICATOR_PARAM_DEFS;
}

export function formatIndicatorLabel(key: IndicatorKey, params: IndicatorParamsMap): string {
  switch (key) {
    case "sma20":
      return `SMA ${params.sma20.period}`;
    case "sma50":
      return `SMA ${params.sma50.period}`;
    case "sma200":
      return `SMA ${params.sma200.period}`;
    case "ema20":
      return `EMA ${params.ema20.period}`;
    case "ema50":
      return `EMA ${params.ema50.period}`;
    case "boll":
      return `Bollinger (${params.boll.period}, ${params.boll.mult})`;
    case "keltner":
      return `Keltner (${params.keltner.period}, ${params.keltner.mult})`;
    case "donchian":
      return `Donchian (${params.donchian.period})`;
    case "std_dev_channel":
      return `StdDev Ch. (${params.std_dev_channel.useFullRange ? "Tout" : params.std_dev_channel.length}, ${params.std_dev_channel.upperMult}σ)`;
    case "log_reg_channel":
      return `LogReg Ch. (${params.log_reg_channel.useFullRange ? "Tout" : params.log_reg_channel.length}, ${params.log_reg_channel.upperMult}σ)`;
    case "smc_luxalgo":
      return `SMC LuxAlgo (${params.smc_luxalgo.swingsLength})`;
    case "acp_trendoscope":
      return `Auto Patterns (${params.acp_trendoscope.zigzagLength1}, ${params.acp_trendoscope.numberOfPivots}P)`;
    case "candlestick_patterns":
      return `Chandeliers (${params.candlestick_patterns.engine === "Hybrid" ? "Hybride" : params.candlestick_patterns.engine === "Pine (repo32)" ? "Pine" : "TI"})`;
    case "buy_levels":
      return `Zones d'achat & Stop ATR (${params.buy_levels.atrStopMult}×)`;
    case "divergences":
      return `Divergences (${params.divergences.pivotLeft}/${params.divergences.pivotRight}${params.divergences.minConfluence > 1 ? `, ≥${params.divergences.minConfluence}` : ""})`;
    case "ichimoku":
      return `Ichimoku (${params.ichimoku.tenkanPeriod},${params.ichimoku.kijunPeriod},${params.ichimoku.senkouBPeriod})`;
    case "supertrend":
      return `Supertrend (${params.supertrend.period}, ${params.supertrend.multiplier})`;
    case "supertrend_plus":
      return `SuperTrend+ (${params.supertrend_plus.atrPeriod}, ${params.supertrend_plus.multiplier})`;
    case "sr_channels":
      return `S/R Channels (${params.sr_channels.prd}, ${params.sr_channels.maxNumSr})`;
    case "turtle_revelio":
      return `Turtle (${params.turtle_revelio.nEntry}/${params.turtle_revelio.mExit})`;
    case "weinstein":
      return `Weinstein (${params.weinstein.weeksPeriod}S)`;
    case "minervini":
      return `Minervini (${params.minervini.period})`;
    case "pivots":
      return "Pivots & VCP";
    case "vwap":
      return "VWAP";
    case "sar":
      return "SAR";
    case "volume":
      return "Volume";
    case "rsi":
      return `RSI ${params.rsi.period}`;
    case "laguerre_rsi":
      return `Laguerre RSI (${params.laguerre_rsi.alpha})`;
    case "macd":
      return `MACD (${params.macd.fast},${params.macd.slow},${params.macd.signal})`;
    case "wae":
      return `WAE (${params.wae.sensitivity})`;
    case "rex":
      return `REX (${params.rex.period},${params.rex.signal})`;
    case "isopressure":
      return `IsoPressure (${params.isopressure.length})`;
    case "ttm_squeeze":
      return `TTM Squeeze (${params.ttm_squeeze.period})`;
    case "sqzmom_lb":
      return `Squeeze Mom. LB (${params.sqzmom_lb.kcLength})`;
    case "mansfield":
      return `Mansfield RS (${params.mansfield.weeksPeriod}S)`;
    case "atr_ratio":
      return `ATR ${params.atr_ratio.fast}/${params.atr_ratio.slow}`;
    case "frog_id":
      return `Frog ID (${params.frog_id.windowBars})`;
    case "amihud":
      return `Amihud (${params.amihud.windowBars})`;
    case "stoch":
      return `Stoch. (${params.stoch.period},${params.stoch.signal})`;
    case "willr":
      return `Williams %R (${params.willr.period})`;
    case "cci":
      return `CCI ${params.cci.period}`;
    case "mfi":
      return `MFI ${params.mfi.period}`;
    case "roc":
      return `ROC ${params.roc.period}`;
    case "atr":
      return `ATR ${params.atr.period}`;
    case "adx":
      return `ADX ${params.adx.period}`;
    case "obv":
      return "OBV";
  }
}

const STORAGE_KEY = "clair_finance_indicator_params_v1";
const CUSTOM_FILLS_STORAGE_KEY = "clair_finance_custom_fills_v1";

export function loadIndicatorParams(): IndicatorParamsMap {
  if (typeof window === "undefined") return DEFAULT_INDICATOR_PARAMS;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_INDICATOR_PARAMS;
    const parsed = JSON.parse(raw) as Partial<IndicatorParamsMap>;
    const merged: IndicatorParamsMap = { ...DEFAULT_INDICATOR_PARAMS };
    for (const k of Object.keys(DEFAULT_INDICATOR_PARAMS) as ConfigurableIndicatorKey[]) {
      const entry = parsed[k] as ({ fill?: Partial<IndicatorFillConfig> } & Record<string, unknown>) | undefined;
      if (entry && typeof entry === "object") {
        const def = DEFAULT_INDICATOR_PARAMS[k];
        merged[k] = {
          ...def,
          ...entry,
          fill: {
            ...def.fill,
            ...(entry.fill && typeof entry.fill === "object" ? entry.fill : {}),
          },
        } as never;
      }
    }
    return merged;
  } catch {
    return DEFAULT_INDICATOR_PARAMS;
  }
}

export function loadCustomIndicatorFills(): Record<string, IndicatorFillConfig> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(CUSTOM_FILLS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, Partial<IndicatorFillConfig>>;
    const out: Record<string, IndicatorFillConfig> = {};
    for (const [id, cfg] of Object.entries(parsed)) {
      if (cfg && typeof cfg === "object") {
        out[id] = {
          enabled: Boolean(cfg.enabled),
          upColor: typeof cfg.upColor === "string" ? cfg.upColor : "#10b981",
          downColor: typeof cfg.downColor === "string" ? cfg.downColor : "#f43f5e",
          opacity: typeof cfg.opacity === "number" ? cfg.opacity : 0.16,
          reference: (cfg.reference as IndicatorFillConfig["reference"]) ?? "auto",
          upperThreshold: typeof cfg.upperThreshold === "number" ? cfg.upperThreshold : 0,
          lowerThreshold: typeof cfg.lowerThreshold === "number" ? cfg.lowerThreshold : 0,
        };
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function saveCustomIndicatorFills(fills: Record<string, IndicatorFillConfig>): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(CUSTOM_FILLS_STORAGE_KEY, JSON.stringify(fills));
  } catch {
    // Ignore storage quota errors
  }
}

export function saveIndicatorParams(params: IndicatorParamsMap): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(params));
  } catch {
    // Ignore storage quota errors
  }
}
