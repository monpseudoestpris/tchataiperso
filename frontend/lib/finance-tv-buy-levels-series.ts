/**
 * Rendu Lightweight Charts v5 de l'indicateur `buy_levels` :
 * - 3 zones d'achat horizontales semi-transparentes (Repli / Support / Valeur)
 * - Stop-Loss ATR(14) en ligne rouge pointillée
 * - Objectifs 2R / 3R et 1re résistance
 * - Retracements Fibonacci (38,2 % / 50 % / 61,8 %) et Supports/Résistances pivots
 */

import type {
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesApi,
  ISeriesPrimitive,
  PrimitivePaneViewZOrder,
  SeriesAttachedParameter,
  SeriesType,
  Time,
} from "lightweight-charts";

import { hexToRgba } from "./chart-zone-fills";
import type { IndicatorKey, IndicatorParamsMap } from "./indicator-params";
import { computeBuyLevels, type BuyLevelsResult } from "./indicators-buy-levels";

type CanvasTarget = Parameters<IPrimitivePaneRenderer["draw"]>[0];

type BuyLevelsRenderOpts = {
  dark: boolean;
  showFib: boolean;
  showPivots: boolean;
  showTargets: boolean;
};

class BuyLevelsPaneView implements IPrimitivePaneView {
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

class BuyLevelsRenderer implements IPrimitivePaneRenderer {
  private readonly getContext: () => {
    attached: SeriesAttachedParameter<Time, SeriesType> | null;
    data: BuyLevelsResult;
    opts: BuyLevelsRenderOpts;
  };

  constructor(
    getContext: () => {
      attached: SeriesAttachedParameter<Time, SeriesType> | null;
      data: BuyLevelsResult;
      opts: BuyLevelsRenderOpts;
    },
  ) {
    this.getContext = getContext;
  }

  draw(target: CanvasTarget): void {
    const { attached, data, opts } = this.getContext();
    if (!attached) return;
    const { series } = attached;

    target.useMediaCoordinateSpace(({ context, mediaSize }) => {
      const width = mediaSize.width;
      const height = mediaSize.height;
      if (width <= 20 || height <= 20) return;

      const xStart = Math.max(0, width * 0.42);
      const xEnd = width;

      context.save();
      context.font = "600 10.5px ui-monospace, SFMono-Regular, Menlo, monospace";

      const drawHorizontalLine = (
        price: number | null,
        color: string,
        label: string,
        dash: number[],
        lineWidth = 1.1,
      ) => {
        if (price === null) return;
        const y = series.priceToCoordinate(price);
        if (y === null || !Number.isFinite(y) || y < -10 || y > height + 10) return;
        context.save();
        context.strokeStyle = color;
        context.lineWidth = lineWidth;
        context.setLineDash(dash);
        context.beginPath();
        context.moveTo(xStart, y);
        context.lineTo(xEnd, y);
        context.stroke();
        context.setLineDash([]);

        const padX = 5;
        const textW = context.measureText(label).width;
        const boxW = textW + padX * 2;
        const boxH = 16;
        const bx = Math.max(4, xEnd - boxW - 6);
        const by = Math.max(2, Math.min(height - boxH - 2, y - boxH / 2));

        context.fillStyle = opts.dark ? "rgba(15, 23, 42, 0.86)" : "rgba(255, 255, 255, 0.9)";
        context.strokeStyle = color;
        context.lineWidth = 1;
        context.beginPath();
        context.roundRect(bx, by, boxW, boxH, 4);
        context.fill();
        context.stroke();

        context.fillStyle = color;
        context.textBaseline = "middle";
        context.fillText(label, bx + padX, by + boxH / 2);
        context.restore();
      };

      // 1. Zones d'achat (bandes semi-transparentes)
      const zoneColors: Record<1 | 2 | 3, string> = {
        1: opts.dark ? "#34d399" : "#059669",
        2: opts.dark ? "#2dd4bf" : "#0d9488",
        3: opts.dark ? "#38bdf8" : "#0284c7",
      };

      for (const z of data.zones) {
        const yTop = series.priceToCoordinate(z.entryHigh);
        const yBot = series.priceToCoordinate(z.entryLow);
        if (yTop === null || yBot === null || !Number.isFinite(yTop) || !Number.isFinite(yBot)) {
          continue;
        }
        const top = Math.min(yTop, yBot);
        const bandH = Math.max(4, Math.abs(yBot - yTop));
        if (top > height + 20 || top + bandH < -20) continue;

        const col = zoneColors[z.tier];
        context.fillStyle = hexToRgba(col, opts.dark ? 0.17 : 0.14);
        context.fillRect(xStart, top, xEnd - xStart, bandH);

        context.strokeStyle = hexToRgba(col, 0.55);
        context.lineWidth = 1;
        context.beginPath();
        context.moveTo(xStart, top);
        context.lineTo(xEnd, top);
        context.moveTo(xStart, top + bandH);
        context.lineTo(xEnd, top + bandH);
        context.stroke();

        const sign = z.vsCurrentPct > 0 ? "+" : "";
        const lbl = `${z.label} · ${z.entryLow.toFixed(2)}–${z.entryHigh.toFixed(2)} (${sign}${z.vsCurrentPct.toFixed(1)}%)`;
        const ty = Math.max(10, Math.min(height - 10, top + bandH / 2));
        context.fillStyle = col;
        context.textBaseline = "middle";
        context.fillText(lbl, xStart + 8, ty);
      }

      // 2. Retracements Fibonacci
      if (opts.showFib) {
        const fibCol = opts.dark ? "#c084fc" : "#7c3aed";
        drawHorizontalLine(data.fib382, fibCol, `Fib 38,2% · ${data.fib382?.toFixed(2) ?? ""}`, [3, 4], 0.95);
        drawHorizontalLine(data.fib500, fibCol, `Fib 50% · ${data.fib500?.toFixed(2) ?? ""}`, [3, 4], 0.95);
        drawHorizontalLine(data.fib618, fibCol, `Fib 61,8% · ${data.fib618?.toFixed(2) ?? ""}`, [3, 4], 0.95);
      }

      // 3. Supports & Résistances pivots
      if (opts.showPivots) {
        const supCol = opts.dark ? "#4ade80" : "#15803d";
        const resCol = opts.dark ? "#fb7185" : "#e11d48";
        data.supports.slice(0, 2).forEach((s, i) => {
          drawHorizontalLine(s, supCol, `S${i + 1} · ${s.toFixed(2)}`, [2, 3], 0.9);
        });
        data.resistances.slice(0, 2).forEach((r, i) => {
          drawHorizontalLine(r, resCol, `R${i + 1} · ${r.toFixed(2)}`, [2, 3], 0.9);
        });
      }

      // 4. Stop-Loss ATR & Objectifs 2R/3R
      const slCol = opts.dark ? "#f87171" : "#dc2626";
      drawHorizontalLine(
        data.stopLoss,
        slCol,
        `SL ATR · ${data.stopLoss.toFixed(2)} (${data.stopDistancePct.toFixed(1)}%)`,
        [6, 3],
        1.4,
      );

      if (opts.showTargets) {
        const tpCol = opts.dark ? "#fbbf24" : "#d97706";
        drawHorizontalLine(data.target2r, tpCol, `TP 2R · ${data.target2r.toFixed(2)}`, [5, 3], 1.25);
        drawHorizontalLine(data.target3r, tpCol, `TP 3R · ${data.target3r.toFixed(2)}`, [5, 3], 1.15);
      }

      context.restore();
    });
  }
}

class BuyLevelsPrimitive implements ISeriesPrimitive<Time> {
  private _attached: SeriesAttachedParameter<Time, SeriesType> | null = null;
  private readonly _views: IPrimitivePaneView[];

  constructor(data: BuyLevelsResult, opts: BuyLevelsRenderOpts) {
    const renderer = new BuyLevelsRenderer(() => ({
      attached: this._attached,
      data,
      opts,
    }));
    this._views = [new BuyLevelsPaneView(renderer, "normal")];
  }

  attached(param: SeriesAttachedParameter<Time, SeriesType>): void {
    this._attached = param;
  }

  detached(): void {
    this._attached = null;
  }

  paneViews(): readonly IPrimitivePaneView[] {
    return this._views;
  }
}

export function attachBuyLevelsOverlay(opts: {
  candleSeries: ISeriesApi<"Candlestick", Time>;
  active: ReadonlySet<IndicatorKey>;
  params: IndicatorParamsMap;
  highs: readonly number[];
  lows: readonly number[];
  closes: readonly number[];
  dark: boolean;
}): void {
  if (!opts.active.has("buy_levels")) return;
  const cfg = opts.params.buy_levels;
  const result = computeBuyLevels(opts.highs, opts.lows, opts.closes, cfg);
  if (!result) return;
  const primitive = new BuyLevelsPrimitive(result, {
    dark: opts.dark,
    showFib: cfg.showFib,
    showPivots: cfg.showPivots,
    showTargets: cfg.showTargets,
  });
  opts.candleSeries.attachPrimitive(primitive);
}
