/**
 * Rendu Lightweight Charts v5 de :
 * 1. Auto Chart Patterns [Trendoscope®] (`acp_trendoscope`) — polygones colorés, droites de tendance,
 *    tracé ZigZag interne, numérotation des pivots et badge de la figure détectée.
 * 2. Candlestick Patterns (`candlestick_patterns`) — flèches haussières/baissières, croix Doji,
 *    losanges Marteau et étiquettes multi-lignes avec anti-chevauchement automatique au dézoom.
 */

import type {
  IChartApiBase,
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesApi,
  ISeriesPrimitive,
  ITimeScaleApi,
  Logical,
  PrimitivePaneViewZOrder,
  SeriesAttachedParameter,
  SeriesType,
  Time,
} from "lightweight-charts";

import { hexToRgba } from "./chart-zone-fills";
import type { IndicatorKey, IndicatorParamsMap } from "./indicator-params";
import {
  detectCandlestickPatterns,
  type CandlestickSignal,
} from "./indicators-candlesticks";
import {
  detectAutoChartPatterns,
  TRENDOSCOPE_DARK_PALETTE,
  TRENDOSCOPE_LIGHT_PALETTE,
  type AcpDetectedPattern,
} from "./indicators-chart-patterns";

type CanvasTarget = Parameters<IPrimitivePaneRenderer["draw"]>[0];
type TimeScaleApi = IChartApiBase<Time>["timeScale"] extends () => infer R ? R : never;

function indexToX(ts: ITimeScaleApi<Time>, times: readonly Time[], idx: number): number | null {
  if (idx >= 0 && idx < times.length) {
    const tx = ts.timeToCoordinate(times[idx]);
    if (tx !== null && Number.isFinite(tx)) return tx;
  }
  const lx = ts.logicalToCoordinate(idx as Logical);
  return lx !== null && Number.isFinite(lx) ? lx : null;
}

class GenericPaneView implements IPrimitivePaneView {
  private readonly _renderer: IPrimitivePaneRenderer;
  private readonly _zOrder: PrimitivePaneViewZOrder;

  constructor(renderer: IPrimitivePaneRenderer, zOrder: PrimitivePaneViewZOrder) {
    this._renderer = renderer;
    this._zOrder = zOrder;
  }

  zOrder(): PrimitivePaneViewZOrder {
    return this._zOrder;
  }

  renderer(): IPrimitivePaneRenderer {
    return this._renderer;
  }
}

// ==============================================================================
// 1. AUTO CHART PATTERNS [TRENDOSCOPE®] PRIMITIVE
// ==============================================================================

type AcpRenderOptions = {
  dark: boolean;
  lineWidth: number;
  showZigzag: boolean;
  showPatternLabel: boolean;
  showPivotLabels: boolean;
  fillEnabled: boolean;
  fillOpacity: number;
};

class AcpBackgroundRenderer implements IPrimitivePaneRenderer {
  private readonly getContext: () => {
    attached: SeriesAttachedParameter<Time, SeriesType> | null;
    times: Time[];
    patterns: AcpDetectedPattern[];
    opts: AcpRenderOptions;
  };

  constructor(
    getContext: () => {
      attached: SeriesAttachedParameter<Time, SeriesType> | null;
      times: Time[];
      patterns: AcpDetectedPattern[];
      opts: AcpRenderOptions;
    },
  ) {
    this.getContext = getContext;
  }

  draw(target: CanvasTarget): void {
    const { attached, times, patterns, opts } = this.getContext();
    if (!attached || times.length === 0 || patterns.length === 0 || !opts.fillEnabled) return;

    const { chart, series } = attached;
    const ts: TimeScaleApi = chart.timeScale();
    const vis = ts.getVisibleLogicalRange();
    const visStart = vis ? Math.floor(vis.from) - 4 : 0;
    const visEnd = vis ? Math.ceil(vis.to) + 4 : times.length - 1;
    const palette = opts.dark ? TRENDOSCOPE_DARK_PALETTE : TRENDOSCOPE_LIGHT_PALETTE;

    target.useMediaCoordinateSpace(({ context }) => {
      context.save();
      for (const pat of patterns) {
        if (pat.drawEndIndex < visStart || pat.startIndex > visEnd) continue;
        const x1 = indexToX(ts, times, pat.startIndex);
        const x2 = indexToX(ts, times, pat.drawEndIndex);
        const yu1 = series.priceToCoordinate(pat.upperStart);
        const yu2 = series.priceToCoordinate(pat.upperDrawEnd);
        const yl1 = series.priceToCoordinate(pat.lowerStart);
        const yl2 = series.priceToCoordinate(pat.lowerDrawEnd);
        if (x1 === null || x2 === null || yu1 === null || yu2 === null || yl1 === null || yl2 === null) {
          continue;
        }

        const baseColor = palette[pat.colorIndex % palette.length];
        context.fillStyle = hexToRgba(baseColor, opts.fillOpacity);
        context.beginPath();
        context.moveTo(x1, yu1);
        context.lineTo(x2, yu2);
        context.lineTo(x2, yl2);
        context.lineTo(x1, yl1);
        context.closePath();
        context.fill();
      }
      context.restore();
    });
  }
}

class AcpForegroundRenderer implements IPrimitivePaneRenderer {
  private readonly getContext: () => {
    attached: SeriesAttachedParameter<Time, SeriesType> | null;
    times: Time[];
    patterns: AcpDetectedPattern[];
    opts: AcpRenderOptions;
  };

  constructor(
    getContext: () => {
      attached: SeriesAttachedParameter<Time, SeriesType> | null;
      times: Time[];
      patterns: AcpDetectedPattern[];
      opts: AcpRenderOptions;
    },
  ) {
    this.getContext = getContext;
  }

  draw(target: CanvasTarget): void {
    const { attached, times, patterns, opts } = this.getContext();
    if (!attached || times.length === 0 || patterns.length === 0) return;

    const { chart, series } = attached;
    const ts: TimeScaleApi = chart.timeScale();
    const vis = ts.getVisibleLogicalRange();
    const visStart = vis ? Math.floor(vis.from) - 4 : 0;
    const visEnd = vis ? Math.ceil(vis.to) + 4 : times.length - 1;
    const palette = opts.dark ? TRENDOSCOPE_DARK_PALETTE : TRENDOSCOPE_LIGHT_PALETTE;
    const fontFamily = "ui-sans-serif, system-ui, -apple-system, sans-serif";

    target.useMediaCoordinateSpace(({ context, mediaSize }) => {
      context.save();

      for (const pat of patterns) {
        if (pat.drawEndIndex < visStart || pat.startIndex > visEnd) continue;
        const x1 = indexToX(ts, times, pat.startIndex);
        const xEnd = indexToX(ts, times, pat.endIndex);
        const xDraw = indexToX(ts, times, pat.drawEndIndex);
        const yu1 = series.priceToCoordinate(pat.upperStart);
        const yuEnd = series.priceToCoordinate(pat.upperEnd);
        const yuDraw = series.priceToCoordinate(pat.upperDrawEnd);
        const yl1 = series.priceToCoordinate(pat.lowerStart);
        const ylEnd = series.priceToCoordinate(pat.lowerEnd);
        const ylDraw = series.priceToCoordinate(pat.lowerDrawEnd);
        if (
          x1 === null ||
          xEnd === null ||
          xDraw === null ||
          yu1 === null ||
          yuEnd === null ||
          yuDraw === null ||
          yl1 === null ||
          ylEnd === null ||
          ylDraw === null
        ) {
          continue;
        }

        const col = palette[pat.colorIndex % palette.length];

        // 1. Tracé ZigZag interne optionnel
        if (opts.showZigzag && pat.pivots.length >= 2) {
          context.strokeStyle = opts.dark ? "rgba(96, 165, 250, 0.78)" : "rgba(37, 99, 235, 0.72)";
          context.lineWidth = 1;
          context.setLineDash([3, 3]);
          context.beginPath();
          let started = false;
          for (const piv of pat.pivots) {
            const px = indexToX(ts, times, piv.index);
            const py = series.priceToCoordinate(piv.price);
            if (px === null || py === null) continue;
            if (!started) {
              context.moveTo(px, py);
              started = true;
            } else {
              context.lineTo(px, py);
            }
          }
          context.stroke();
        }

        // 2. Droites haute et basse de la figure (pleines sur les pivots, tiretées en projection)
        context.strokeStyle = col;
        context.lineWidth = opts.lineWidth;
        context.setLineDash([]);
        context.beginPath();
        context.moveTo(x1, yu1);
        context.lineTo(xEnd, yuEnd);
        context.moveTo(x1, yl1);
        context.lineTo(xEnd, ylEnd);
        context.stroke();

        if (pat.drawEndIndex > pat.endIndex) {
          context.setLineDash([4, 3]);
          context.beginPath();
          context.moveTo(xEnd, yuEnd);
          context.lineTo(xDraw, yuDraw);
          context.moveTo(xEnd, ylEnd);
          context.lineTo(xDraw, ylDraw);
          context.stroke();
          context.setLineDash([]);
        }

        // 3. Numéros de pivots (1..5 / 6)
        if (opts.showPivotLabels) {
          context.font = `700 9.5px ${fontFamily}`;
          context.textAlign = "center";
          pat.pivots.forEach((piv, idx) => {
            const px = indexToX(ts, times, piv.index);
            const py = series.priceToCoordinate(piv.price);
            if (px === null || py === null || px < 0 || px > mediaSize.width) return;
            context.fillStyle = col;
            if (piv.dir === 1) {
              context.textBaseline = "bottom";
              context.fillText(String(idx + 1), px, py - 4);
            } else {
              context.textBaseline = "top";
              context.fillText(String(idx + 1), px, py + 4);
            }
          });
        }

        // 4. Étiquette de la figure (pastille lisible centrée au-dessus de la figure)
        if (opts.showPatternLabel) {
          const midX = Math.max(48, Math.min(mediaSize.width - 48, 0.5 * (x1 + xEnd)));
          const midUpperY = 0.5 * (yu1 + yuEnd) - 10;
          context.font = `700 10px ${fontFamily}`;
          const textW = context.measureText(pat.label).width;
          const padX = 6;
          const boxW = textW + padX * 2;
          const boxH = 16;
          const bx = midX - boxW / 2;
          const by = Math.max(4, midUpperY - boxH);

          context.fillStyle = opts.dark ? "rgba(15, 23, 42, 0.86)" : "rgba(255, 255, 255, 0.92)";
          context.strokeStyle = col;
          context.lineWidth = 1;
          context.beginPath();
          context.roundRect(bx, by, boxW, boxH, 4);
          context.fill();
          context.stroke();

          context.fillStyle = col;
          context.textAlign = "center";
          context.textBaseline = "middle";
          context.fillText(pat.label, midX, by + boxH / 2 + 0.5);
        }
      }

      context.restore();
    });
  }
}

export class AcpCanvasPrimitive implements ISeriesPrimitive<Time> {
  private _attached: SeriesAttachedParameter<Time, SeriesType> | null = null;
  private readonly _times: Time[];
  private readonly _patterns: AcpDetectedPattern[];
  private readonly _opts: AcpRenderOptions;
  private readonly _paneViews: readonly IPrimitivePaneView[];

  constructor(times: Time[], patterns: AcpDetectedPattern[], opts: AcpRenderOptions) {
    this._times = times;
    this._patterns = patterns;
    this._opts = opts;
    const getCtx = () => ({
      attached: this._attached,
      times: this._times,
      patterns: this._patterns,
      opts: this._opts,
    });
    this._paneViews = [
      new GenericPaneView(new AcpBackgroundRenderer(getCtx), "bottom"),
      new GenericPaneView(new AcpForegroundRenderer(getCtx), "top"),
    ];
  }

  attached(param: SeriesAttachedParameter<Time, SeriesType>): void {
    this._attached = param;
    param.requestUpdate();
  }

  detached(): void {
    this._attached = null;
  }

  paneViews(): readonly IPrimitivePaneView[] {
    return this._paneViews;
  }
}

// ==============================================================================
// 2. CANDLESTICK PATTERNS PRIMITIVE (repo32 Pine v6 + technicalindicators)
// ==============================================================================

type CandlePatternsRenderOpts = {
  dark: boolean;
  bullColor: string;
  bearColor: string;
  antiOverlap: boolean;
};

class CandlestickPatternsRenderer implements IPrimitivePaneRenderer {
  private readonly getContext: () => {
    attached: SeriesAttachedParameter<Time, SeriesType> | null;
    times: Time[];
    highs: number[];
    lows: number[];
    signals: CandlestickSignal[];
    opts: CandlePatternsRenderOpts;
  };

  constructor(
    getContext: () => {
      attached: SeriesAttachedParameter<Time, SeriesType> | null;
      times: Time[];
      highs: number[];
      lows: number[];
      signals: CandlestickSignal[];
      opts: CandlePatternsRenderOpts;
    },
  ) {
    this.getContext = getContext;
  }

  draw(target: CanvasTarget): void {
    const { attached, times, highs, lows, signals, opts } = this.getContext();
    if (!attached || times.length === 0 || signals.length === 0) return;

    const { chart, series } = attached;
    const ts: TimeScaleApi = chart.timeScale();
    const vis = ts.getVisibleLogicalRange();
    const visStart = vis ? Math.floor(vis.from) - 2 : 0;
    const visEnd = vis ? Math.ceil(vis.to) + 2 : times.length - 1;

    const visibleSignals = signals.filter(
      s => s.barIndex >= visStart && s.barIndex <= visEnd && s.barIndex < times.length,
    );
    if (visibleSignals.length === 0) return;

    // Tri par priorité décroissante pour que l'anti-chevauchement conserve toujours les figures majeures
    const ordered = opts.antiOverlap
      ? [...visibleSignals].sort((a, b) => b.priority - a.priority || b.barIndex - a.barIndex)
      : visibleSignals;

    const neutralColor = opts.dark ? "#cbd5e1" : "#475569";
    const diamondColor = opts.dark ? "#fbbf24" : "#d97706";
    const fontFamily = "ui-sans-serif, system-ui, -apple-system, sans-serif";

    target.useMediaCoordinateSpace(({ context, mediaSize }) => {
      context.save();
      context.font = `600 9.5px ${fontFamily}`;
      context.textAlign = "center";

      const occupiedAboveX: number[] = [];
      const occupiedBelowX: number[] = [];
      const minGapPx = 38;

      for (const sig of ordered) {
        const x = indexToX(ts, times, sig.barIndex);
        if (x === null || x < 8 || x > mediaSize.width - 8) continue;

        const isAbove = sig.position === "aboveBar";
        if (opts.antiOverlap) {
          const lane = isAbove ? occupiedAboveX : occupiedBelowX;
          if (lane.some(prevX => Math.abs(prevX - x) < minGapPx)) {
            continue;
          }
          lane.push(x);
        }

        const price = isAbove ? highs[sig.barIndex] : lows[sig.barIndex];
        const yCandle = series.priceToCoordinate(price);
        if (yCandle === null || !Number.isFinite(yCandle)) continue;

        const col =
          sig.bias === 1
            ? opts.bullColor
            : sig.bias === -1
              ? opts.bearColor
              : sig.shape === "diamond"
                ? diamondColor
                : neutralColor;

        context.fillStyle = col;
        context.strokeStyle = col;
        context.lineWidth = 1.5;

        // 1. Symbole géométrique (`arrowUp`, `arrowDown`, `cross`, `diamond`)
        if (sig.shape === "arrowUp") {
          const tipY = yCandle + 5;
          context.beginPath();
          context.moveTo(x, tipY);
          context.lineTo(x - 4.5, tipY + 7);
          context.lineTo(x + 4.5, tipY + 7);
          context.closePath();
          context.fill();
        } else if (sig.shape === "arrowDown") {
          const tipY = yCandle - 5;
          context.beginPath();
          context.moveTo(x, tipY);
          context.lineTo(x - 4.5, tipY - 7);
          context.lineTo(x + 4.5, tipY - 7);
          context.closePath();
          context.fill();
        } else if (sig.shape === "diamond") {
          const cy = isAbove ? yCandle - 9 : yCandle + 9;
          const r = 4;
          context.beginPath();
          context.moveTo(x, cy - r);
          context.lineTo(x + r, cy);
          context.lineTo(x, cy + r);
          context.lineTo(x - r, cy);
          context.closePath();
          context.fill();
        } else {
          // `cross` (Doji)
          const cy = isAbove ? yCandle - 9 : yCandle + 9;
          const r = 3.2;
          context.beginPath();
          context.moveTo(x - r, cy - r);
          context.lineTo(x + r, cy + r);
          context.moveTo(x - r, cy + r);
          context.lineTo(x + r, cy - r);
          context.stroke();
        }

        // 2. Étiquette multi-lignes (`\n`)
        const lines = sig.label.split("\n");
        const lineHeight = 10.5;
        if (isAbove) {
          context.textBaseline = "bottom";
          const baseBottomY = yCandle - 14;
          for (let li = 0; li < lines.length; li++) {
            const lineIdxFromBottom = lines.length - 1 - li;
            context.fillText(lines[li], x, baseBottomY - lineIdxFromBottom * lineHeight);
          }
        } else {
          context.textBaseline = "top";
          const baseTopY = yCandle + 14;
          for (let li = 0; li < lines.length; li++) {
            context.fillText(lines[li], x, baseTopY + li * lineHeight);
          }
        }
      }

      context.restore();
    });
  }
}

export class CandlestickPatternsPrimitive implements ISeriesPrimitive<Time> {
  private _attached: SeriesAttachedParameter<Time, SeriesType> | null = null;
  private readonly _times: Time[];
  private readonly _highs: number[];
  private readonly _lows: number[];
  private readonly _signals: CandlestickSignal[];
  private readonly _opts: CandlePatternsRenderOpts;
  private readonly _paneViews: readonly IPrimitivePaneView[];

  constructor(
    times: Time[],
    highs: number[],
    lows: number[],
    signals: CandlestickSignal[],
    opts: CandlePatternsRenderOpts,
  ) {
    this._times = times;
    this._highs = highs;
    this._lows = lows;
    this._signals = signals;
    this._opts = opts;
    const renderer = new CandlestickPatternsRenderer(() => ({
      attached: this._attached,
      times: this._times,
      highs: this._highs,
      lows: this._lows,
      signals: this._signals,
      opts: this._opts,
    }));
    this._paneViews = [new GenericPaneView(renderer, "top")];
  }

  attached(param: SeriesAttachedParameter<Time, SeriesType>): void {
    this._attached = param;
    param.requestUpdate();
  }

  detached(): void {
    this._attached = null;
  }

  paneViews(): readonly IPrimitivePaneView[] {
    return this._paneViews;
  }
}

// ==============================================================================
// 3. ORCHESTRATEUR D'ATTACHEMENT SUR LA SÉRIE CHANDELIERS
// ==============================================================================

export function renderPatternOverlays(args: {
  candles: ISeriesApi<"Candlestick">;
  active: ReadonlySet<IndicatorKey>;
  params: IndicatorParamsMap;
  times: Time[];
  opens: number[];
  highs: number[];
  lows: number[];
  closes: number[];
  dark: boolean;
}): void {
  const { candles, active, params, times, opens, highs, lows, closes, dark } = args;
  if (times.length === 0) return;

  if (active.has("acp_trendoscope")) {
    const cfg = params.acp_trendoscope;
    const patterns = detectAutoChartPatterns(opens, highs, lows, closes, {
      useZigzag1: cfg.useZigzag1,
      zigzagLength1: cfg.zigzagLength1,
      depth1: cfg.depth1,
      useZigzag2: cfg.useZigzag2,
      zigzagLength2: cfg.zigzagLength2,
      depth2: cfg.depth2,
      useZigzag3: cfg.useZigzag3,
      zigzagLength3: cfg.zigzagLength3,
      depth3: cfg.depth3,
      useZigzag4: cfg.useZigzag4,
      zigzagLength4: cfg.zigzagLength4,
      depth4: cfg.depth4,
      numberOfPivots: cfg.numberOfPivots === 6 ? 6 : 5,
      errorThreshold: cfg.errorThreshold,
      flatThreshold: cfg.flatThreshold,
      lastPivotDirection: cfg.lastPivotDirection,
      checkBarRatio: cfg.checkBarRatio,
      avoidOverlap: cfg.avoidOverlap,
      repaint: cfg.repaint,
      allowChannels: cfg.allowChannels,
      allowWedges: cfg.allowWedges,
      allowTriangles: cfg.allowTriangles,
      allowRisingPatterns: cfg.allowRisingPatterns,
      allowFallingPatterns: cfg.allowFallingPatterns,
      allowNonDirectionalPatterns: cfg.allowNonDirectionalPatterns,
      patternLineWidth: cfg.patternLineWidth,
      maxPatterns: cfg.maxPatterns,
      lang: cfg.lang,
    } as Parameters<typeof detectAutoChartPatterns>[4]);

    if (patterns.length > 0) {
      candles.attachPrimitive(
        new AcpCanvasPrimitive(times, patterns, {
          dark,
          lineWidth: cfg.patternLineWidth,
          showZigzag: cfg.showZigzag,
          showPatternLabel: cfg.showPatternLabel,
          showPivotLabels: cfg.showPivotLabels,
          fillEnabled: cfg.fill.enabled,
          fillOpacity: cfg.fill.opacity,
        }),
      );
    }
  }

  if (active.has("candlestick_patterns")) {
    const cfg = params.candlestick_patterns;
    const signals = detectCandlestickPatterns(opens, highs, lows, closes, {
      engine: cfg.engine,
      lang: cfg.lang,
      trendBars: cfg.trendBars,
      dojiSize: cfg.dojiSize,
      showBullish: cfg.showBullish,
      showBearish: cfg.showBearish,
      showNeutral: cfg.showNeutral,
    });

    if (signals.length > 0) {
      candles.attachPrimitive(
        new CandlestickPatternsPrimitive(times, highs, lows, signals, {
          dark,
          bullColor: cfg.fill.upColor || (dark ? "#22c55e" : "#059669"),
          bearColor: cfg.fill.downColor || (dark ? "#f43f5e" : "#e11d48"),
          antiOverlap: cfg.antiOverlap,
        }),
      );
    }
  }
}
