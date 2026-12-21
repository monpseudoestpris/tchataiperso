/**
 * Primitives Canvas Lightweight Charts v5 pour le tracé synchronisé des divergences :
 * 1. `DivergencePricePrimitive` (sur `candles`, panneau principal 0) :
 *    - Segments pleins (divergences régulières) ou tiretés (divergences cachées), halo discret si confluence >= 2
 *    - Points d'ancrage pivots et pastilles anti-chevauchement (`Div+ · RSI`, `Div+ (3) · RSI+MACD+MFI`)
 * 2. `DivergenceOscillatorPrimitive` (sur chaque sous-panneau d'oscillateur ouvert `pane > 0`) :
 *    - Trace dans l'échelle verticale propre de chaque oscillateur le segment `(oscIdx1, osc1) -> (oscIdx2, osc2)`
 *      et son repère court (`Div+`, `Div-`, `H+`, `H-`).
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
import type { IndicatorParamsMap } from "./indicator-params";
import type {
  DivergencePriceCluster,
  MultiOscillatorScanResult,
  OscillatorDivergenceHit,
} from "./indicators-divergences";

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

class SinglePaneView implements IPrimitivePaneView {
  private readonly _renderer: IPrimitivePaneRenderer;
  private readonly _zOrder: PrimitivePaneViewZOrder;

  constructor(renderer: IPrimitivePaneRenderer, zOrder: PrimitivePaneViewZOrder = "top") {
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

type DivergenceRenderTheme = {
  dark: boolean;
  bullColor: string;
  bearColor: string;
};

// ==============================================================================
// 1. PRIMITIVE SUR LE GRAPHIQUE DES PRIX (PANE 0)
// ==============================================================================

class DivergencePriceRenderer implements IPrimitivePaneRenderer {
  private readonly getContext: () => {
    attached: SeriesAttachedParameter<Time, SeriesType> | null;
    times: readonly Time[];
    clusters: readonly DivergencePriceCluster[];
    theme: DivergenceRenderTheme;
  };

  constructor(
    getContext: () => {
      attached: SeriesAttachedParameter<Time, SeriesType> | null;
      times: readonly Time[];
      clusters: readonly DivergencePriceCluster[];
      theme: DivergenceRenderTheme;
    },
  ) {
    this.getContext = getContext;
  }

  draw(target: CanvasTarget): void {
    const { attached, times, clusters, theme } = this.getContext();
    if (!attached || times.length === 0 || clusters.length === 0) return;

    const { chart, series } = attached;
    const ts: TimeScaleApi = chart.timeScale();
    const vis = ts.getVisibleLogicalRange();
    const visStart = vis ? Math.floor(vis.from) - 4 : 0;
    const visEnd = vis ? Math.ceil(vis.to) + 4 : times.length - 1;
    const fontFamily = "ui-sans-serif, system-ui, -apple-system, sans-serif";

    target.useMediaCoordinateSpace(({ context, mediaSize }) => {
      context.save();
      context.font = `700 10px ${fontFamily}`;

      const occupiedTopX: Array<{ left: number; right: number }> = [];
      const occupiedBottomX: Array<{ left: number; right: number }> = [];

      // Tracé des segments d'abord (du plus ancien au plus récent)
      const projected: Array<{
        cluster: DivergencePriceCluster;
        x1: number;
        y1: number;
        x2: number;
        y2: number;
        col: string;
      }> = [];

      for (const cluster of clusters) {
        if (cluster.p2 < visStart || cluster.p1 > visEnd) continue;
        const x1 = indexToX(ts, times, cluster.p1);
        const x2 = indexToX(ts, times, cluster.p2);
        const y1 = series.priceToCoordinate(cluster.price1);
        const y2 = series.priceToCoordinate(cluster.price2);
        if (x1 === null || x2 === null || y1 === null || y2 === null) continue;

        const col = cluster.isBullish ? theme.bullColor : theme.bearColor;
        projected.push({ cluster, x1, y1, x2, y2, col });

        if (cluster.confluence >= 2) {
          context.strokeStyle = hexToRgba(col, 0.22);
          context.lineWidth = 6;
          context.setLineDash([]);
          context.beginPath();
          context.moveTo(x1, y1);
          context.lineTo(x2, y2);
          context.stroke();
        }

        context.strokeStyle = col;
        context.lineWidth = cluster.confluence >= 2 ? 2.5 : 1.85;
        context.setLineDash(cluster.isHidden ? [5, 4] : []);
        context.beginPath();
        context.moveTo(x1, y1);
        context.lineTo(x2, y2);
        context.stroke();
        context.setLineDash([]);

        context.fillStyle = col;
        for (const [px, py] of [
          [x1, y1],
          [x2, y2],
        ]) {
          context.beginPath();
          context.arc(px, py, cluster.confluence >= 2 ? 3.2 : 2.6, 0, Math.PI * 2);
          context.fill();
        }
      }

      // Pastilles du plus récent / plus fort vers le plus ancien (anti-chevauchement)
      const orderedForBadges = [...projected].sort(
        (a, b) => b.cluster.confluence - a.cluster.confluence || b.cluster.p2 - a.cluster.p2,
      );

      for (const item of orderedForBadges) {
        const { cluster, x2, y2, col } = item;
        if (x2 < 4 || x2 > mediaSize.width - 4) continue;

        const textW = context.measureText(cluster.badgeText).width;
        const boxW = textW + 10;
        const boxH = 16;
        const bx = Math.max(4, Math.min(mediaSize.width - boxW - 4, x2 - boxW / 2));
        const lane = cluster.isBullish ? occupiedBottomX : occupiedTopX;
        const overlaps = lane.some(b => !(bx + boxW + 4 < b.left || bx - 4 > b.right));
        if (overlaps) continue;
        lane.push({ left: bx, right: bx + boxW });

        const rawBy = cluster.isBullish ? y2 + 8 : y2 - 8 - boxH;
        const by = Math.max(4, Math.min(mediaSize.height - boxH - 4, rawBy));

        context.fillStyle = theme.dark ? "rgba(15, 23, 42, 0.9)" : "rgba(255, 255, 255, 0.94)";
        context.strokeStyle = col;
        context.lineWidth = cluster.confluence >= 2 ? 1.4 : 1;
        context.beginPath();
        context.roundRect(bx, by, boxW, boxH, 4);
        context.fill();
        context.stroke();

        context.fillStyle = col;
        context.textAlign = "center";
        context.textBaseline = "middle";
        context.fillText(cluster.badgeText, bx + boxW / 2, by + boxH / 2 + 0.5);
      }

      context.restore();
    });
  }
}

export class DivergencePricePrimitive implements ISeriesPrimitive<Time> {
  private _attached: SeriesAttachedParameter<Time, SeriesType> | null = null;
  private readonly _paneViews: readonly IPrimitivePaneView[];

  constructor(
    times: readonly Time[],
    clusters: readonly DivergencePriceCluster[],
    theme: DivergenceRenderTheme,
  ) {
    const renderer = new DivergencePriceRenderer(() => ({
      attached: this._attached,
      times,
      clusters,
      theme,
    }));
    this._paneViews = [new SinglePaneView(renderer, "top")];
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
// 2. PRIMITIVE SUR CHAQUE SOUS-PANNEAU D'OSCILLATEUR OUVERT (PANE > 0)
// ==============================================================================

class DivergenceOscillatorRenderer implements IPrimitivePaneRenderer {
  private readonly getContext: () => {
    attached: SeriesAttachedParameter<Time, SeriesType> | null;
    times: readonly Time[];
    hits: readonly OscillatorDivergenceHit[];
    theme: DivergenceRenderTheme;
  };

  constructor(
    getContext: () => {
      attached: SeriesAttachedParameter<Time, SeriesType> | null;
      times: readonly Time[];
      hits: readonly OscillatorDivergenceHit[];
      theme: DivergenceRenderTheme;
    },
  ) {
    this.getContext = getContext;
  }

  draw(target: CanvasTarget): void {
    const { attached, times, hits, theme } = this.getContext();
    if (!attached || times.length === 0 || hits.length === 0) return;

    const { chart, series } = attached;
    const ts: TimeScaleApi = chart.timeScale();
    const vis = ts.getVisibleLogicalRange();
    const visStart = vis ? Math.floor(vis.from) - 4 : 0;
    const visEnd = vis ? Math.ceil(vis.to) + 4 : times.length - 1;
    const fontFamily = "ui-sans-serif, system-ui, -apple-system, sans-serif";

    target.useMediaCoordinateSpace(({ context, mediaSize }) => {
      context.save();
      context.font = `700 9.5px ${fontFamily}`;

      for (const hit of hits) {
        if (hit.oscIdx2 < visStart || hit.oscIdx1 > visEnd) continue;
        const x1 = indexToX(ts, times, hit.oscIdx1);
        const x2 = indexToX(ts, times, hit.oscIdx2);
        const y1 = series.priceToCoordinate(hit.osc1);
        const y2 = series.priceToCoordinate(hit.osc2);
        if (x1 === null || x2 === null || y1 === null || y2 === null) continue;

        const isBull = hit.signal > 0;
        const isHidden = Math.abs(hit.signal) === 1;
        const col = isBull ? theme.bullColor : theme.bearColor;

        context.strokeStyle = col;
        context.lineWidth = 1.85;
        context.setLineDash(isHidden ? [4, 3] : []);
        context.beginPath();
        context.moveTo(x1, y1);
        context.lineTo(x2, y2);
        context.stroke();
        context.setLineDash([]);

        context.fillStyle = col;
        for (const [px, py] of [
          [x1, y1],
          [x2, y2],
        ]) {
          context.beginPath();
          context.arc(px, py, 2.5, 0, Math.PI * 2);
          context.fill();
        }

        if (x2 >= 6 && x2 <= mediaSize.width - 6) {
          const shortTag = isBull ? (isHidden ? "H+" : "Div+") : isHidden ? "H-" : "Div-";
          const tw = context.measureText(shortTag).width;
          const bw = tw + 8;
          const bh = 14;
          const bx = Math.max(3, Math.min(mediaSize.width - bw - 3, x2 - bw / 2));
          const rawBy = isBull ? y2 + 5 : y2 - 5 - bh;
          const by = Math.max(2, Math.min(mediaSize.height - bh - 2, rawBy));

          context.fillStyle = theme.dark ? "rgba(15, 23, 42, 0.88)" : "rgba(255, 255, 255, 0.92)";
          context.strokeStyle = col;
          context.lineWidth = 1;
          context.beginPath();
          context.roundRect(bx, by, bw, bh, 3.5);
          context.fill();
          context.stroke();

          context.fillStyle = col;
          context.textAlign = "center";
          context.textBaseline = "middle";
          context.fillText(shortTag, bx + bw / 2, by + bh / 2 + 0.5);
        }
      }

      context.restore();
    });
  }
}

export class DivergenceOscillatorPrimitive implements ISeriesPrimitive<Time> {
  private _attached: SeriesAttachedParameter<Time, SeriesType> | null = null;
  private readonly _paneViews: readonly IPrimitivePaneView[];

  constructor(
    times: readonly Time[],
    hits: readonly OscillatorDivergenceHit[],
    theme: DivergenceRenderTheme,
  ) {
    const renderer = new DivergenceOscillatorRenderer(() => ({
      attached: this._attached,
      times,
      hits,
      theme,
    }));
    this._paneViews = [new SinglePaneView(renderer, "top")];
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
// 3. ORCHESTRATEUR D'ATTACHEMENT MULTI-PANNEAUX
// ==============================================================================

export function attachDivergencePrimitives(args: {
  candles: ISeriesApi<"Candlestick">;
  bindings: ReadonlyArray<{ target: string; paneIndex: number; series: ISeriesApi<SeriesType> }>;
  times: readonly Time[];
  scan: MultiOscillatorScanResult | null;
  params: IndicatorParamsMap;
  dark: boolean;
}): void {
  const { candles, bindings, times, scan, params, dark } = args;
  if (!scan || times.length === 0) return;

  const cfg = params.divergences;
  const theme: DivergenceRenderTheme = {
    dark,
    bullColor: cfg.fill.upColor || "#10b981",
    bearColor: cfg.fill.downColor || "#f43f5e",
  };

  if (scan.priceClusters.length > 0) {
    candles.attachPrimitive(new DivergencePricePrimitive(times, scan.priceClusters, theme));
  }

  if (!cfg.drawOnOscillators) return;
  for (const binding of bindings) {
    if (binding.target === "price" || binding.paneIndex <= 0) continue;
    const hits = scan.byPaneTarget[binding.target];
    if (hits && hits.length > 0) {
      binding.series.attachPrimitive(new DivergenceOscillatorPrimitive(times, hits, theme));
    }
  }
}
