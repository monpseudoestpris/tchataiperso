/**
 * Rendu Lightweight Charts v5 de Smart Money Concepts [LuxAlgo] (Module Sprout).
 *
 * Utilise une primitive Canvas unique (`ISeriesPrimitive<Time>`) à 2 plans (`bottom` pour les
 * boîtes Order Blocks / FVG / Zones Premium-Discount et `top` pour les segments BOS/CHoCH,
 * EQH/EQL, niveaux MTF, Strong/Weak High-Low et étiquettes) avec viewport culling.
 */

import type {
  CandlestickData,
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
  computeSmartMoneyConcepts,
  type SmartMoneyConceptsResult,
  type SmcStyle,
} from "./indicators-smc";

type CanvasTarget = Parameters<IPrimitivePaneRenderer["draw"]>[0];

const LUX_GREEN = "#089981";
const LUX_RED = "#f23645";
const LUX_BLUE = "#2157f3";
const LUX_GRAY = "#878b94";
const MONO_BULL = "#b2b5be";
const MONO_BEAR = "#5d606b";

const INTERNAL_BULL_OB = "#3179f5";
const INTERNAL_BEAR_OB = "#f77c80";
const SWING_BULL_OB = "#1848cc";
const SWING_BEAR_OB = "#b22833";
const FVG_BULL = "#00ff68";
const FVG_BEAR = "#ff0008";

export type SmcVisualTheme = {
  style: SmcStyle;
  bullColor: string;
  bearColor: string;
  fillEnabled: boolean;
  boxOpacity: number;
};

function indexToX(
  ts: ITimeScaleApi<Time>,
  times: readonly Time[],
  idx: number,
): number | null {
  if (idx >= 0 && idx < times.length) {
    const tx = ts.timeToCoordinate(times[idx]);
    if (tx !== null && Number.isFinite(tx)) return tx;
  }
  const lx = ts.logicalToCoordinate(idx as Logical);
  return lx !== null && Number.isFinite(lx) ? lx : null;
}

function drawFilledBox(
  ctx: CanvasRenderingContext2D,
  x1: number,
  x2: number,
  yTop: number,
  yBot: number,
  fillRgba: string,
  borderColor?: string,
) {
  const left = Math.min(x1, x2);
  const width = Math.max(2, Math.abs(x2 - x1));
  const top = Math.min(yTop, yBot);
  const height = Math.max(1.5, Math.abs(yBot - yTop));

  ctx.fillStyle = fillRgba;
  ctx.fillRect(left, top, width, height);

  if (borderColor) {
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = 1;
    ctx.setLineDash([]);
    ctx.strokeRect(left, top, width, height);
  }
}

class SmcBackgroundRenderer implements IPrimitivePaneRenderer {
  private readonly getContext: () => {
    attached: SeriesAttachedParameter<Time, SeriesType> | null;
    times: Time[];
    data: SmartMoneyConceptsResult;
    theme: SmcVisualTheme;
  };

  constructor(
    getContext: () => {
      attached: SeriesAttachedParameter<Time, SeriesType> | null;
      times: Time[];
      data: SmartMoneyConceptsResult;
      theme: SmcVisualTheme;
    },
  ) {
    this.getContext = getContext;
  }

  draw(target: CanvasTarget): void {
    const { attached, times, data, theme } = this.getContext();
    if (!attached || times.length === 0 || !theme.fillEnabled) return;

    const { chart, series } = attached;
    const ts = chart.timeScale();
    const vis = ts.getVisibleLogicalRange();
    const visStart = vis ? Math.floor(vis.from) - 4 : 0;
    const visEnd = vis ? Math.ceil(vis.to) + 25 : times.length + 25;
    const lastIdx = times.length - 1;

    target.useMediaCoordinateSpace(({ context, mediaSize }) => {
      const clampX = (x: number) => Math.max(-4, Math.min(mediaSize.width + 4, x));
      const rightBarX =
        indexToX(ts, times, lastIdx + 2) ??
        indexToX(ts, times, lastIdx) ??
        mediaSize.width - 8;

      context.save();

      // 1. Zones Premium / Equilibrium / Discount
      if (data.premiumDiscountZones) {
        const z = data.premiumDiscountZones;
        if (z.endIndex >= visStart && z.startIndex <= visEnd) {
          const x1 = indexToX(ts, times, Math.max(0, z.startIndex));
          const x2 = rightBarX;
          if (x1 !== null) {
            const premColor = theme.style === "Monochrome" ? MONO_BEAR : theme.bearColor;
            const discColor = theme.style === "Monochrome" ? MONO_BULL : theme.bullColor;

            const yPremTop = series.priceToCoordinate(z.premiumTop);
            const yPremBot = series.priceToCoordinate(z.premiumBottom);
            if (yPremTop !== null && yPremBot !== null) {
              drawFilledBox(
                context,
                clampX(x1),
                clampX(x2),
                yPremTop,
                yPremBot,
                hexToRgba(premColor, theme.boxOpacity),
              );
            }

            const yEqTop = series.priceToCoordinate(z.equilibriumTop);
            const yEqBot = series.priceToCoordinate(z.equilibriumBottom);
            if (yEqTop !== null && yEqBot !== null) {
              drawFilledBox(
                context,
                clampX(x1),
                clampX(x2),
                yEqTop,
                yEqBot,
                hexToRgba(LUX_GRAY, theme.boxOpacity),
              );
            }

            const yDiscTop = series.priceToCoordinate(z.discountTop);
            const yDiscBot = series.priceToCoordinate(z.discountBottom);
            if (yDiscTop !== null && yDiscBot !== null) {
              drawFilledBox(
                context,
                clampX(x1),
                clampX(x2),
                yDiscTop,
                yDiscBot,
                hexToRgba(discColor, theme.boxOpacity),
              );
            }
          }
        }
      }

      // 2. Swing Order Blocks (avec bordure, étendus jusqu'au bord droit)
      for (const ob of data.swingOrderBlocks) {
        if (lastIdx < visStart || ob.barIndex > visEnd) continue;
        const x1 = indexToX(ts, times, ob.barIndex);
        const yTop = series.priceToCoordinate(ob.top);
        const yBot = series.priceToCoordinate(ob.bottom);
        if (x1 === null || yTop === null || yBot === null) continue;

        const baseCol =
          theme.style === "Monochrome"
            ? ob.bias === 1
              ? MONO_BULL
              : MONO_BEAR
            : ob.bias === 1
              ? SWING_BULL_OB
              : SWING_BEAR_OB;
        drawFilledBox(
          context,
          clampX(x1),
          clampX(rightBarX),
          yTop,
          yBot,
          hexToRgba(baseCol, theme.boxOpacity),
          hexToRgba(baseCol, Math.min(0.85, theme.boxOpacity + 0.35)),
        );
      }

      // 3. Internal Order Blocks (sans bordure, étendus jusqu'au bord droit)
      for (const ob of data.internalOrderBlocks) {
        if (lastIdx < visStart || ob.barIndex > visEnd) continue;
        const x1 = indexToX(ts, times, ob.barIndex);
        const yTop = series.priceToCoordinate(ob.top);
        const yBot = series.priceToCoordinate(ob.bottom);
        if (x1 === null || yTop === null || yBot === null) continue;

        const baseCol =
          theme.style === "Monochrome"
            ? ob.bias === 1
              ? MONO_BULL
              : MONO_BEAR
            : ob.bias === 1
              ? INTERNAL_BULL_OB
              : INTERNAL_BEAR_OB;
        drawFilledBox(
          context,
          clampX(x1),
          clampX(rightBarX),
          yTop,
          yBot,
          hexToRgba(baseCol, theme.boxOpacity),
        );
      }

      // 4. Fair Value Gaps (double boîte séparée par la médiane)
      const fvgAlpha = Math.min(0.85, theme.boxOpacity * 1.4);
      for (const fvg of data.fairValueGaps) {
        if (fvg.endIndex < visStart || fvg.startIndex > visEnd) continue;
        const x1 = indexToX(ts, times, fvg.startIndex);
        const x2 = indexToX(ts, times, fvg.endIndex);
        const yTop = series.priceToCoordinate(fvg.top);
        const yMid = series.priceToCoordinate(fvg.mid);
        const yBot = series.priceToCoordinate(fvg.bottom);
        if (x1 === null || x2 === null || yTop === null || yMid === null || yBot === null) continue;

        const baseCol =
          theme.style === "Monochrome"
            ? fvg.bias === 1
              ? MONO_BULL
              : MONO_BEAR
            : fvg.bias === 1
              ? FVG_BULL
              : FVG_BEAR;
        const fill = hexToRgba(baseCol, fvgAlpha);
        const border = hexToRgba(baseCol, Math.min(0.85, fvgAlpha + 0.2));
        drawFilledBox(context, clampX(x1), clampX(x2), yTop, yMid, fill, border);
        drawFilledBox(context, clampX(x1), clampX(x2), yMid, yBot, fill, border);
      }

      context.restore();
    });
  }
}

class SmcForegroundRenderer implements IPrimitivePaneRenderer {
  private readonly getContext: () => {
    attached: SeriesAttachedParameter<Time, SeriesType> | null;
    times: Time[];
    data: SmartMoneyConceptsResult;
    theme: SmcVisualTheme;
  };

  constructor(
    getContext: () => {
      attached: SeriesAttachedParameter<Time, SeriesType> | null;
      times: Time[];
      data: SmartMoneyConceptsResult;
      theme: SmcVisualTheme;
    },
  ) {
    this.getContext = getContext;
  }

  draw(target: CanvasTarget): void {
    const { attached, times, data, theme } = this.getContext();
    if (!attached || times.length === 0) return;

    const { chart, series } = attached;
    const ts: IChartApiBase<Time>["timeScale"] extends () => infer R ? R : never = chart.timeScale();
    const vis = ts.getVisibleLogicalRange();
    const visStart = vis ? Math.floor(vis.from) - 4 : 0;
    const visEnd = vis ? Math.ceil(vis.to) + 25 : times.length + 25;
    const lastIdx = times.length - 1;

    const bullCol = theme.style === "Monochrome" ? MONO_BULL : theme.bullColor;
    const bearCol = theme.style === "Monochrome" ? MONO_BEAR : theme.bearColor;

    target.useMediaCoordinateSpace(({ context, mediaSize }) => {
      context.save();
      const fontFamily = "ui-sans-serif, system-ui, -apple-system, sans-serif";

      // 1. Lignes & étiquettes de structure (`BOS` / `CHoCH`, internes tiretées & swing pleines)
      for (const brk of data.structures) {
        if (brk.endIndex < visStart || brk.startIndex > visEnd) continue;
        const x1 = indexToX(ts, times, brk.startIndex);
        const x2 = indexToX(ts, times, brk.endIndex);
        const y = series.priceToCoordinate(brk.price);
        if (x1 === null || x2 === null || y === null || !Number.isFinite(y)) continue;

        const col = brk.bias === 1 ? bullCol : bearCol;
        context.strokeStyle = col;
        context.lineWidth = brk.internal ? 1 : 1.25;
        context.setLineDash(brk.internal ? [4, 3] : []);
        context.beginPath();
        context.moveTo(x1, y);
        context.lineTo(x2, y);
        context.stroke();

        const midX = 0.5 * (x1 + x2);
        if (midX >= 0 && midX <= mediaSize.width) {
          context.font = brk.internal ? `600 9.5px ${fontFamily}` : `700 10.5px ${fontFamily}`;
          context.fillStyle = col;
          context.textAlign = "center";
          if (brk.bias === 1) {
            context.textBaseline = "bottom";
            context.fillText(brk.tag, midX, y - 2);
          } else {
            context.textBaseline = "top";
            context.fillText(brk.tag, midX, y + 2);
          }
        }
      }

      // 2. Liquidité Equal Highs / Equal Lows (`EQH` / `EQL`)
      for (const eq of data.equalHighsLows) {
        if (eq.endIndex < visStart || eq.startIndex > visEnd) continue;
        const x1 = indexToX(ts, times, eq.startIndex);
        const x2 = indexToX(ts, times, eq.endIndex);
        const y1 = series.priceToCoordinate(eq.startPrice);
        const y2 = series.priceToCoordinate(eq.endPrice);
        if (x1 === null || x2 === null || y1 === null || y2 === null) continue;

        const col = eq.tag === "EQH" ? bearCol : bullCol;
        context.strokeStyle = col;
        context.lineWidth = 1;
        context.setLineDash([2, 3]);
        context.beginPath();
        context.moveTo(x1, y1);
        context.lineTo(x2, y2);
        context.stroke();

        const midX = 0.5 * (x1 + x2);
        const midY = 0.5 * (y1 + y2);
        if (midX >= 0 && midX <= mediaSize.width) {
          context.font = `600 9.5px ${fontFamily}`;
          context.fillStyle = col;
          context.textAlign = "center";
          if (eq.tag === "EQH") {
            context.textBaseline = "bottom";
            context.fillText("EQH", midX, midY - 3);
          } else {
            context.textBaseline = "top";
            context.fillText("EQL", midX, midY + 3);
          }
        }
      }

      // 3. Étiquettes de points de Swing (`HH`, `HL`, `LH`, `LL`)
      context.setLineDash([]);
      for (const sw of data.swingLabels) {
        if (sw.barIndex < visStart || sw.barIndex > visEnd) continue;
        const x = indexToX(ts, times, sw.barIndex);
        const y = series.priceToCoordinate(sw.price);
        if (x === null || y === null || x < 0 || x > mediaSize.width) continue;

        const isLow = sw.tag === "HL" || sw.tag === "LL";
        context.font = `700 10px ${fontFamily}`;
        context.fillStyle = isLow ? bullCol : bearCol;
        context.textAlign = "center";
        if (isLow) {
          context.textBaseline = "top";
          context.fillText(sw.tag, x, y + 5);
        } else {
          context.textBaseline = "bottom";
          context.fillText(sw.tag, x, y - 5);
        }
      }

      const rawRightProj =
        indexToX(ts, times, lastIdx + 20) ??
        indexToX(ts, times, lastIdx) ??
        mediaSize.width - 8;
      const rightProjX = Math.min(mediaSize.width - 6, rawRightProj);

      // 4. Étiquettes Premium / Equilibrium / Discount
      if (data.premiumDiscountZones) {
        const z = data.premiumDiscountZones;
        const x1 = indexToX(ts, times, Math.max(0, z.startIndex));
        const xLast = indexToX(ts, times, lastIdx);
        if (x1 !== null && xLast !== null) {
          const midX = Math.max(24, Math.min(mediaSize.width - 24, 0.5 * (x1 + xLast)));
          const yPrem = series.priceToCoordinate(z.premiumTop);
          const yEq = series.priceToCoordinate(z.equilibriumMid);
          const yDisc = series.priceToCoordinate(z.discountBottom);

          context.font = `600 10px ${fontFamily}`;
          if (yPrem !== null) {
            context.fillStyle = bearCol;
            context.textAlign = "center";
            context.textBaseline = "bottom";
            context.fillText("Premium", midX, yPrem - 3);
          }
          if (yEq !== null) {
            context.fillStyle = LUX_GRAY;
            context.textAlign = "right";
            context.textBaseline = "middle";
            context.fillText("Equilibrium", Math.min(mediaSize.width - 6, xLast + 56), yEq);
          }
          if (yDisc !== null) {
            context.fillStyle = bullCol;
            context.textAlign = "center";
            context.textBaseline = "top";
            context.fillText("Discount", midX, yDisc + 3);
          }
        }
      }

      // 5. Extrêmes suiveurs Strong / Weak High & Low
      if (data.trailingSwings) {
        const tr = data.trailingSwings;
        const xTop = indexToX(ts, times, tr.lastTopIndex);
        const yTop = series.priceToCoordinate(tr.top);
        if (xTop !== null && yTop !== null && rightProjX > xTop) {
          context.strokeStyle = bearCol;
          context.lineWidth = 1;
          context.setLineDash([]);
          context.beginPath();
          context.moveTo(xTop, yTop);
          context.lineTo(rightProjX, yTop);
          context.stroke();

          context.font = `600 10px ${fontFamily}`;
          context.fillStyle = bearCol;
          context.textAlign = "right";
          context.textBaseline = "bottom";
          context.fillText(tr.topTag, rightProjX, yTop - 3);
        }

        const xBot = indexToX(ts, times, tr.lastBottomIndex);
        const yBot = series.priceToCoordinate(tr.bottom);
        if (xBot !== null && yBot !== null && rightProjX > xBot) {
          context.strokeStyle = bullCol;
          context.lineWidth = 1;
          context.setLineDash([]);
          context.beginPath();
          context.moveTo(xBot, yBot);
          context.lineTo(rightProjX, yBot);
          context.stroke();

          context.font = `600 10px ${fontFamily}`;
          context.fillStyle = bullCol;
          context.textAlign = "right";
          context.textBaseline = "top";
          context.fillText(tr.bottomTag, rightProjX, yBot + 3);
        }
      }

      // 6. Niveaux Multi-Timeframes (`PDH`/`PDL`, `PWH`/`PWL`, `PMH`/`PML`)
      for (const lvl of data.mtfLevels) {
        const xTop = indexToX(ts, times, lvl.topStartIndex);
        const yTop = series.priceToCoordinate(lvl.top);
        if (xTop !== null && yTop !== null && rightProjX > xTop) {
          context.strokeStyle = LUX_BLUE;
          context.lineWidth = 1;
          context.setLineDash([5, 3]);
          context.beginPath();
          context.moveTo(xTop, yTop);
          context.lineTo(rightProjX, yTop);
          context.stroke();

          context.font = `600 10px ${fontFamily}`;
          context.fillStyle = LUX_BLUE;
          context.textAlign = "right";
          context.textBaseline = "bottom";
          context.fillText(lvl.topLabel, rightProjX, yTop - 2);
        }

        const xBot = indexToX(ts, times, lvl.bottomStartIndex);
        const yBot = series.priceToCoordinate(lvl.bottom);
        if (xBot !== null && yBot !== null && rightProjX > xBot) {
          context.strokeStyle = LUX_BLUE;
          context.lineWidth = 1;
          context.setLineDash([5, 3]);
          context.beginPath();
          context.moveTo(xBot, yBot);
          context.lineTo(rightProjX, yBot);
          context.stroke();

          context.font = `600 10px ${fontFamily}`;
          context.fillStyle = LUX_BLUE;
          context.textAlign = "right";
          context.textBaseline = "top";
          context.fillText(lvl.bottomLabel, rightProjX, yBot + 2);
        }
      }

      context.restore();
    });
  }
}

class SmcPaneView implements IPrimitivePaneView {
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

export class SmcCanvasPrimitive implements ISeriesPrimitive<Time> {
  private _attached: SeriesAttachedParameter<Time, SeriesType> | null = null;
  private readonly _times: Time[];
  private readonly _data: SmartMoneyConceptsResult;
  private readonly _theme: SmcVisualTheme;
  private readonly _paneViews: readonly IPrimitivePaneView[];

  constructor(times: Time[], data: SmartMoneyConceptsResult, theme: SmcVisualTheme) {
    this._times = times;
    this._data = data;
    this._theme = theme;
    const getCtx = () => ({
      attached: this._attached,
      times: this._times,
      data: this._data,
      theme: this._theme,
    });
    this._paneViews = [
      new SmcPaneView(new SmcBackgroundRenderer(getCtx), "bottom"),
      new SmcPaneView(new SmcForegroundRenderer(getCtx), "top"),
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

export function renderSmcOverlay(args: {
  candles: ISeriesApi<"Candlestick">;
  active: ReadonlySet<IndicatorKey>;
  params: IndicatorParamsMap;
  times: Time[];
  dates: string[];
  opens: number[];
  highs: number[];
  lows: number[];
  closes: number[];
}): void {
  const { candles, active, params, times, dates, opens, highs, lows, closes } = args;
  if (!active.has("smc_luxalgo") || times.length === 0) return;

  const cfg = params.smc_luxalgo;
  const smc = computeSmartMoneyConcepts(dates, opens, highs, lows, closes, {
    mode: cfg.mode,
    style: cfg.style,
    colorCandles: cfg.colorCandles,
    showInternals: cfg.showInternals,
    showInternalBull: cfg.showInternalBull,
    showInternalBear: cfg.showInternalBear,
    internalFilterConfluence: cfg.internalFilterConfluence,
    showStructure: cfg.showStructure,
    showSwingBull: cfg.showSwingBull,
    showSwingBear: cfg.showSwingBear,
    showSwings: cfg.showSwings,
    swingsLength: cfg.swingsLength,
    showHighLowSwings: cfg.showHighLowSwings,
    showInternalOrderBlocks: cfg.showInternalOrderBlocks,
    internalOrderBlocksSize: cfg.internalOrderBlocksSize,
    showSwingOrderBlocks: cfg.showSwingOrderBlocks,
    swingOrderBlocksSize: cfg.swingOrderBlocksSize,
    orderBlockFilter: cfg.orderBlockFilter,
    orderBlockMitigation: cfg.orderBlockMitigation,
    showEqualHighsLows: cfg.showEqualHighsLows,
    equalHighsLowsLength: cfg.equalHighsLowsLength,
    equalHighsLowsThreshold: cfg.equalHighsLowsThreshold,
    showFairValueGaps: cfg.showFairValueGaps,
    fairValueGapsThreshold: cfg.fairValueGapsThreshold,
    fairValueGapsExtend: cfg.fairValueGapsExtend,
    showDailyLevels: cfg.showDailyLevels,
    showWeeklyLevels: cfg.showWeeklyLevels,
    showMonthlyLevels: cfg.showMonthlyLevels,
    showPremiumDiscountZones: cfg.showPremiumDiscountZones,
  });

  const bullColor =
    cfg.style === "Monochrome" ? MONO_BULL : cfg.fill.upColor || LUX_GREEN;
  const bearColor =
    cfg.style === "Monochrome" ? MONO_BEAR : cfg.fill.downColor || LUX_RED;

  if (cfg.colorCandles) {
    const tintedCandles: CandlestickData<Time>[] = times.map((t, i) => {
      const col = smc.candleBias[i] === 1 ? bullColor : bearColor;
      return {
        time: t,
        open: opens[i],
        high: highs[i],
        low: lows[i],
        close: closes[i],
        color: col,
        wickColor: col,
        borderColor: col,
      };
    });
    candles.setData(tintedCandles);
  }

  const primitive = new SmcCanvasPrimitive(times, smc, {
    style: cfg.style,
    bullColor,
    bearColor,
    fillEnabled: cfg.fill.enabled,
    boxOpacity: cfg.fill.opacity,
  });
  candles.attachPrimitive(primitive);
}
