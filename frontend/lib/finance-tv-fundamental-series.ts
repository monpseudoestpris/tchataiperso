/**
 * Rendu Lightweight Charts v5 des données fondamentales et de leurs évolutions (% YoY,
 * valorisation dynamique P/E · P/S · P/FCF, surprises BPA).
 * Module Sprout gardant `finance-tv-chart.tsx` léger et lisible.
 */

import {
  AreaSeries,
  HistogramSeries,
  LineSeries,
  LineStyle,
  LineType,
  type IChartApi,
  type ISeriesApi,
  type SeriesType,
  type Time,
} from "lightweight-charts";

import type { AnnualComputedHistoryResponse, EodBar, FinancialStatements } from "./api";
import type { BarInterval } from "./bar-aggregation";
import {
  formatFundamentalValue,
  formatMarginOfSafety,
  formatSignedPct,
  getFundamentalMetricDef,
  projectAnnualComputedSeriesToBars,
  projectEarningsSurprisesToBars,
  projectFundamentalSeriesToBars,
  type FundamentalOverlayConfig,
  type ProjectedEarningsSurprise,
  type ProjectedFundamentalSeries,
  type ScoreGuideThreshold,
  type WindowEvolutionSummary,
} from "./chart-fundamentals";
import type { ChartMarkerOverlay } from "./finance-game-helpers";

export type FundamentalPaneBinding = {
  target: string;
  paneIndex: number;
  series: ISeriesApi<SeriesType>;
};

export type FundamentalHoverItem = {
  metricId: string;
  shortLabel: string;
  color: string;
  periodLabel: string;
  valueText: string;
  yoyPct: number | null;
  yoyText: string | null;
  marginOfSafetyPct?: number | null;
  marginOfSafetyText?: string | null;
  extraText?: string;
};

export type RenderFundamentalsResult = {
  nextPaneIndex: number;
  bindings: FundamentalPaneBinding[];
  markers: ChartMarkerOverlay[];
  hoverByIsoDate: Map<string, FundamentalHoverItem[]>;
  summariesByMetricId: Record<string, WindowEvolutionSummary>;
};

const MAX_EARNINGS_MARKERS = 20;

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return `rgba(59, 130, 246, ${alpha})`;
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function pushHoverItem(
  map: Map<string, FundamentalHoverItem[]>,
  isoDate: string,
  item: FundamentalHoverItem,
) {
  const list = map.get(isoDate);
  if (list) list.push(item);
  else map.set(isoDate, [item]);
}

function addZeroGuideLine(series: ISeriesApi<SeriesType>, dark: boolean) {
  series.createPriceLine({
    price: 0,
    color: dark ? "rgba(148, 163, 184, 0.45)" : "rgba(100, 116, 139, 0.45)",
    lineWidth: 1,
    lineStyle: LineStyle.Dashed,
    axisLabelVisible: false,
    title: "0%",
  });
}

function addScoreThresholds(
  series: ISeriesApi<SeriesType>,
  thresholds: readonly ScoreGuideThreshold[] | undefined,
  dark: boolean,
) {
  if (!thresholds || thresholds.length === 0) return;
  for (const th of thresholds) {
    const color =
      th.tone === "good"
        ? dark
          ? "rgba(16, 185, 129, 0.6)"
          : "rgba(5, 150, 105, 0.55)"
        : th.tone === "bad"
          ? dark
            ? "rgba(244, 63, 94, 0.6)"
            : "rgba(225, 29, 72, 0.55)"
          : dark
            ? "rgba(148, 163, 184, 0.5)"
            : "rgba(100, 116, 139, 0.5)";
    series.createPriceLine({
      price: th.value,
      color,
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      axisLabelVisible: true,
      title: th.label,
    });
  }
}

function renderProjectedSeries(args: {
  chart: IChartApi;
  times: Time[];
  projected: ProjectedFundamentalSeries;
  paneIndex: number;
  dark: boolean;
  hoverByIsoDate: Map<string, FundamentalHoverItem[]>;
}): { primarySeries: ISeriesApi<SeriesType> | null; usedPane: boolean } {
  const { chart, times, projected, paneIndex, dark, hoverByIsoDate } = args;
  const { config, def, currency, stepPoints } = projected;
  if (stepPoints.length === 0) return { primarySeries: null, usedPane: false };

  const isMarginMode = def.kind === "intrinsic" && config.displayMode === "margin_of_safety";
  const isOverlay = config.placement === "overlay" && !isMarginMode;
  const targetPane = isOverlay ? 0 : paneIndex;
  const isValuation = def.kind === "valuation";
  const lineType = isValuation ? LineType.Simple : LineType.WithSteps;
  const valueFormatter = (v: number) => formatFundamentalValue(v, def.unit, currency, def.scoreMax);
  const pctFormatter = (v: number) => formatSignedPct(v);

  // Alimentation O(1) du bandeau de survol par date ISO
  for (const pt of stepPoints) {
    const iso = pt.barDate.slice(0, 10);
    pushHoverItem(hoverByIsoDate, iso, {
      metricId: def.id,
      shortLabel: def.shortLabel,
      color: config.color,
      periodLabel: pt.periodLabel,
      valueText: formatFundamentalValue(pt.value, def.unit, currency, def.scoreMax),
      yoyPct: pt.yoyPct,
      yoyText: pt.yoyPct != null ? formatSignedPct(pt.yoyPct) : null,
      marginOfSafetyPct: pt.marginOfSafetyPct ?? null,
      marginOfSafetyText:
        pt.marginOfSafetyPct != null ? formatMarginOfSafety(pt.marginOfSafetyPct) : null,
    });
  }

  // Cas spécial : Mode "Décote %" (Marge de sécurité = (VI - Cours) / VI) en panneau dédié
  if (isMarginMode) {
    const mosPts = stepPoints.flatMap(pt =>
      pt.marginOfSafetyPct == null
        ? []
        : [
            {
              time: times[pt.barIndex],
              value: pt.marginOfSafetyPct,
              color:
                pt.marginOfSafetyPct >= 0
                  ? dark
                    ? "rgba(16, 185, 129, 0.56)"
                    : "rgba(16, 185, 129, 0.44)"
                  : dark
                    ? "rgba(244, 63, 94, 0.56)"
                    : "rgba(244, 63, 94, 0.44)",
            },
          ],
    );
    if (mosPts.length === 0) return { primarySeries: null, usedPane: false };
    const hist = chart.addSeries(
      HistogramSeries,
      {
        priceLineVisible: false,
        lastValueVisible: true,
        title: `${def.shortLabel} Décote %`,
        priceFormat: { type: "custom", formatter: pctFormatter, minMove: 0.1 },
      },
      targetPane,
    );
    hist.setData(mosPts);
    addZeroGuideLine(hist, dark);
    return { primarySeries: hist, usedPane: true };
  }

  const yoyPts = stepPoints.flatMap(pt =>
    pt.yoyPct == null
      ? []
      : [
          {
            time: times[pt.barIndex],
            value: pt.yoyPct,
            color:
              pt.yoyPct >= 0
                ? dark
                  ? "rgba(16, 185, 129, 0.52)"
                  : "rgba(16, 185, 129, 0.42)"
                : dark
                  ? "rgba(244, 63, 94, 0.52)"
                  : "rgba(244, 63, 94, 0.42)",
          },
        ],
  );

  // Cas 1 : Superposition sur le graphique de prix (Pane 0, axe gauche indépendant)
  if (isOverlay) {
    if (config.displayMode === "yoy" && def.supportsYoy && yoyPts.length > 0) {
      const s = chart.addSeries(
        LineSeries,
        {
          color: config.color,
          lineWidth: 2,
          lineType: LineType.WithSteps,
          priceScaleId: "left",
          priceLineVisible: false,
          lastValueVisible: true,
          title: `${def.shortLabel} % YoY`,
          priceFormat: { type: "custom", formatter: pctFormatter, minMove: 0.1 },
        },
        0,
      );
      s.setData(
        yoyPts.map(p => ({
          time: p.time,
          value: p.value,
          color: p.value >= 0 ? "#10b981" : "#f43f5e",
        })),
      );
      return { primarySeries: s, usedPane: false };
    }

    const useRightPriceScale = def.kind === "intrinsic";
    const s = chart.addSeries(
      LineSeries,
      {
        color: config.color,
        lineWidth: 2,
        lineType,
        priceScaleId: useRightPriceScale ? "right" : "left",
        priceLineVisible: false,
        lastValueVisible: true,
        title: def.shortLabel,
        priceFormat: { type: "custom", formatter: valueFormatter, minMove: 0.01 },
      },
      0,
    );
    s.setData(stepPoints.map(pt => ({ time: times[pt.barIndex], value: pt.value })));
    return { primarySeries: s, usedPane: false };
  }

  // Cas 2 : Panneau dédié — Mode "% YoY" seul
  if (config.displayMode === "yoy" && def.supportsYoy) {
    if (yoyPts.length === 0) return { primarySeries: null, usedPane: false };
    const hist = chart.addSeries(
      HistogramSeries,
      {
        priceLineVisible: false,
        lastValueVisible: true,
        title: `${def.shortLabel} % YoY`,
        priceFormat: { type: "custom", formatter: pctFormatter, minMove: 0.1 },
      },
      targetPane,
    );
    hist.setData(yoyPts);
    addZeroGuideLine(hist, dark);
    return { primarySeries: hist, usedPane: true };
  }

  // Cas 3 : Panneau dédié — Mode "Valeur" ou "Combiné"
  const useAreaBlock = def.kind === "flow" || def.kind === "stock" || def.kind === "score";
  let primary: ISeriesApi<SeriesType>;

  if (useAreaBlock) {
    const area = chart.addSeries(
      AreaSeries,
      {
        lineColor: config.color,
        topColor: hexToRgba(config.color, dark ? 0.34 : 0.24),
        bottomColor: hexToRgba(config.color, 0.03),
        lineWidth: 2,
        lineType: LineType.WithSteps,
        priceLineVisible: false,
        lastValueVisible: true,
        title: def.shortLabel,
        priceFormat: { type: "custom", formatter: valueFormatter, minMove: 0.01 },
      },
      targetPane,
    );
    area.setData(stepPoints.map(pt => ({ time: times[pt.barIndex], value: pt.value })));
    if (stepPoints.some(pt => pt.value < 0)) {
      addZeroGuideLine(area, dark);
    }
    if (def.guideThresholds) {
      addScoreThresholds(area, def.guideThresholds, dark);
    }
    primary = area;
  } else {
    const line = chart.addSeries(
      LineSeries,
      {
        color: config.color,
        lineWidth: 2,
        lineType,
        priceLineVisible: false,
        lastValueVisible: true,
        title: def.shortLabel,
        priceFormat: { type: "custom", formatter: valueFormatter, minMove: 0.01 },
      },
      targetPane,
    );
    line.setData(stepPoints.map(pt => ({ time: times[pt.barIndex], value: pt.value })));
    if (stepPoints.some(pt => pt.value < 0)) {
      addZeroGuideLine(line, dark);
    }
    primary = line;
  }

  // Mode Combiné : ajoute la courbe % YoY sur l'axe gauche du même panneau
  if (config.displayMode === "combined" && def.supportsYoy && yoyPts.length > 0) {
    const yoyLine = chart.addSeries(
      LineSeries,
      {
        color: "#10b981",
        lineWidth: 2,
        lineType: LineType.WithSteps,
        priceScaleId: "left",
        priceLineVisible: false,
        lastValueVisible: true,
        title: "% YoY",
        priceFormat: { type: "custom", formatter: pctFormatter, minMove: 0.1 },
      },
      targetPane,
    );
    yoyLine.setData(
      yoyPts.map(p => ({
        time: p.time,
        value: p.value,
        color: p.value >= 0 ? "#10b981" : "#f43f5e",
      })),
    );
    try {
      chart.priceScale("left", targetPane).applyOptions({ visible: true });
    } catch {
      // Sécurité si l'API multi-pane left scale n'est pas encore initialisée
    }
  }

  return { primarySeries: primary, usedPane: true };
}

function renderEarningsSurprisePane(args: {
  chart: IChartApi;
  times: Time[];
  surprises: ProjectedEarningsSurprise[];
  paneIndex: number;
  dark: boolean;
  color: string;
  hoverByIsoDate: Map<string, FundamentalHoverItem[]>;
}): { primarySeries: ISeriesApi<SeriesType> | null; markers: ChartMarkerOverlay[] } {
  const { chart, times, surprises, paneIndex, dark, color, hoverByIsoDate } = args;
  if (surprises.length === 0) return { primarySeries: null, markers: [] };

  const pctFormatter = (v: number) => formatSignedPct(v);
  const validSurprise = surprises.filter(s => s.surprisePct != null && Number.isFinite(s.surprisePct));
  const markers: ChartMarkerOverlay[] = [];
  const labelStart = Math.max(0, surprises.length - MAX_EARNINGS_MARKERS);

  for (let i = 0; i < surprises.length; i += 1) {
    const s = surprises[i];
    const isBeat = (s.surprisePct ?? s.epsDifference ?? 0) >= 0;
    const iso = s.barDate.slice(0, 10);
    const actualTxt = s.epsActual != null ? s.epsActual.toFixed(2) : "—";
    const estTxt = s.epsEstimate != null ? s.epsEstimate.toFixed(2) : "—";
    pushHoverItem(hoverByIsoDate, iso, {
      metricId: "earnings_surprise",
      shortLabel: "BPA",
      color: isBeat ? "#10b981" : "#f43f5e",
      periodLabel: `Pub. ${s.reportDate}`,
      valueText: `${actualTxt} vs ${estTxt}${s.currency ? ` ${s.currency}` : ""}`,
      yoyPct: s.surprisePct,
      yoyText: s.surprisePct != null ? `Surpr. ${formatSignedPct(s.surprisePct)}` : null,
    });

    markers.push({
      time: s.barDate,
      position: isBeat ? "belowBar" : "aboveBar",
      shape: isBeat ? "arrowUp" : "arrowDown",
      color: isBeat ? "#10b981" : "#f43f5e",
      text:
        i >= labelStart
          ? s.surprisePct != null
            ? `BPA ${s.surprisePct >= 0 ? "+" : ""}${s.surprisePct.toFixed(1)}%`
            : `BPA ${actualTxt}`
          : "",
    });
  }

  if (validSurprise.length === 0) {
    return { primarySeries: null, markers };
  }

  const line = chart.addSeries(
    LineSeries,
    {
      color,
      lineWidth: 2,
      lineType: LineType.WithSteps,
      priceLineVisible: false,
      lastValueVisible: true,
      title: "Surprise BPA %",
      priceFormat: { type: "custom", formatter: pctFormatter, minMove: 0.1 },
    },
    paneIndex,
  );
  line.setData(
    validSurprise.map(s => ({
      time: times[s.barIndex],
      value: s.surprisePct as number,
      color: (s.surprisePct as number) >= 0 ? "#10b981" : "#f43f5e",
    })),
  );
  addZeroGuideLine(line, dark);

  return { primarySeries: line, markers };
}

export function renderFundamentalOverlaysAndPanes(args: {
  chart: IChartApi;
  bars: EodBar[];
  times: Time[];
  statements: FinancialStatements | null | undefined;
  annualHistory?: AnnualComputedHistoryResponse | null;
  configs: readonly FundamentalOverlayConfig[];
  interval: BarInterval;
  startPaneIndex: number;
  dark: boolean;
}): RenderFundamentalsResult {
  const { chart, bars, times, statements, annualHistory, configs, interval, startPaneIndex, dark } = args;
  const bindings: FundamentalPaneBinding[] = [];
  const markers: ChartMarkerOverlay[] = [];
  const hoverByIsoDate = new Map<string, FundamentalHoverItem[]>();
  const summariesByMetricId: Record<string, WindowEvolutionSummary> = {};
  let pane = startPaneIndex;

  if ((!statements && !annualHistory) || configs.length === 0 || bars.length === 0) {
    return { nextPaneIndex: pane, bindings, markers, hoverByIsoDate, summariesByMetricId };
  }

  for (const cfg of configs) {
    const def = getFundamentalMetricDef(cfg.metricId);
    if (!def) continue;

    if (def.kind === "earnings") {
      if (!statements) continue;
      const surprises = projectEarningsSurprisesToBars(
        bars,
        statements.earnings_history,
        interval,
        statements.currency || "",
      );
      const res = renderEarningsSurprisePane({
        chart,
        times,
        surprises,
        paneIndex: pane,
        dark,
        color: cfg.color,
        hoverByIsoDate,
      });
      markers.push(...res.markers);
      if (res.primarySeries) {
        bindings.push({ target: `fund:${cfg.metricId}`, paneIndex: pane, series: res.primarySeries });
        pane += 1;
      }
      continue;
    }

    const projected =
      def.kind === "intrinsic" || def.kind === "score"
        ? projectAnnualComputedSeriesToBars(bars, annualHistory, cfg)
        : projectFundamentalSeriesToBars(bars, statements, cfg, interval);
    if (!projected) continue;
    summariesByMetricId[cfg.metricId] = projected.summary;

    const { primarySeries, usedPane } = renderProjectedSeries({
      chart,
      times,
      projected,
      paneIndex: pane,
      dark,
      hoverByIsoDate,
    });
    if (primarySeries && usedPane) {
      bindings.push({ target: `fund:${cfg.metricId}`, paneIndex: pane, series: primarySeries });
      pane += 1;
    }
  }

  return {
    nextPaneIndex: pane,
    bindings,
    markers,
    hoverByIsoDate,
    summariesByMetricId,
  };
}
