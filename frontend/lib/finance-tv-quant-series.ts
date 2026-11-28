/**
 * Rendu Lightweight Charts v5 des 8 indicateurs quantitatifs & institutionnels (Module Sprout).
 * Garde `finance-tv-chart.tsx` léger tout en supportant les couleurs barre par barre,
 * les remplissages de zone et les marqueurs sur bougies.
 */

import {
  HistogramSeries,
  LineSeries,
  type IChartApi,
  type ISeriesApi,
  type SeriesType,
  type Time,
} from "lightweight-charts";

import {
  attachZoneFill,
  buildOscillatorBandFillSpecs,
  buildSupertrendFillSpecs,
  buildThresholdSplitFillSpecs,
} from "./chart-zone-fills";
import type { IndicatorKey, IndicatorParamsMap } from "./indicator-params";
import type { Num } from "./indicators";
import {
  amihudRolling,
  atrRatio,
  frogInPanRolling,
  mansfieldRs,
  minerviniSepaOverlay,
  pivotAndCompressionMarkers,
  ttmSqueeze,
  WEINSTEIN_STAGE_COLORS,
  weinsteinStages,
  type QuantCandleMarker,
} from "./indicators-quant";

export function renderQuantOverlays(args: {
  chart: IChartApi;
  active: ReadonlySet<IndicatorKey>;
  params: IndicatorParamsMap;
  times: Time[];
  dates: string[];
  opens: number[];
  highs: number[];
  lows: number[];
  closes: number[];
  volumes: number[];
}): QuantCandleMarker[] {
  const { chart, active, params, times, dates, opens, highs, lows, closes, volumes } = args;
  const collectedMarkers: QuantCandleMarker[] = [];

  if (active.has("weinstein")) {
    const cfg = params.weinstein;
    const w = weinsteinStages(dates, closes, cfg.weeksPeriod, cfg.slopePct, cfg.showMarkers);
    const wSeries = chart.addSeries(LineSeries, {
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: true,
      title: `Weinstein ${cfg.weeksPeriod}S`,
    });
    wSeries.setData(
      w.ma.flatMap((v, i) => {
        if (v == null || !Number.isFinite(v)) return [];
        const st = w.stage[i];
        return [
          {
            time: times[i],
            value: v,
            color: st != null ? WEINSTEIN_STAGE_COLORS[st] : "#94a3b8",
          },
        ];
      }),
    );
    attachZoneFill(
      wSeries,
      times,
      buildSupertrendFillSpecs(w.ma, w.regime, cfg.fill, closes, highs, lows),
      cfg.fill,
    );
    collectedMarkers.push(...w.markers);
  }

  if (active.has("minervini")) {
    const cfg = params.minervini;
    const m = minerviniSepaOverlay(highs, lows, closes, cfg.period);
    const mSeries = chart.addSeries(LineSeries, {
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: true,
      title: `SEPA SMA ${cfg.period}`,
    });
    mSeries.setData(
      m.sma150.flatMap((v, i) =>
        v == null || !Number.isFinite(v)
          ? []
          : [
              {
                time: times[i],
                value: v,
                color: m.colors[i],
              },
            ],
      ),
    );
    attachZoneFill(
      mSeries,
      times,
      buildSupertrendFillSpecs(m.sma150, m.regime, cfg.fill, closes, highs, lows),
      cfg.fill,
    );
  }

  if (active.has("pivots")) {
    const cfg = params.pivots;
    const pMarkers = pivotAndCompressionMarkers(dates, opens, highs, lows, closes, volumes, {
      showPP: cfg.showPP,
      showEP: cfg.showEP,
      showVCP: cfg.showVCP,
      showNR7: cfg.showNR7,
    });
    collectedMarkers.push(...pMarkers);
  }

  return collectedMarkers;
}

export function isQuantOscillatorKey(
  key: IndicatorKey,
): key is "ttm_squeeze" | "mansfield" | "atr_ratio" | "frog_id" | "amihud" {
  return (
    key === "ttm_squeeze" ||
    key === "mansfield" ||
    key === "atr_ratio" ||
    key === "frog_id" ||
    key === "amihud"
  );
}

export function renderQuantOscillatorPane(args: {
  key: "ttm_squeeze" | "mansfield" | "atr_ratio" | "frog_id" | "amihud";
  chart: IChartApi;
  pane: number;
  params: IndicatorParamsMap;
  times: Time[];
  dates: string[];
  highs: number[];
  lows: number[];
  closes: number[];
  volumes: number[];
}): ISeriesApi<SeriesType> {
  const { key, chart, pane, params, times, dates, highs, lows, closes, volumes } = args;

  const addGuide = (series: ISeriesApi<SeriesType>, price: number, color: string) => {
    series.createPriceLine({
      price,
      color,
      lineWidth: 1,
      lineStyle: 2,
      axisLabelVisible: false,
      title: "",
    });
  };

  const setColoredLineData = (
    series: ISeriesApi<"Line">,
    values: Num[],
    colorFn: (v: number, i: number) => string,
  ) => {
    series.setData(
      values.flatMap((v, i) =>
        v == null || !Number.isFinite(v) ? [] : [{ time: times[i], value: v, color: colorFn(v, i) }],
      ),
    );
  };

  if (key === "ttm_squeeze") {
    const cfg = params.ttm_squeeze;
    const sqz = ttmSqueeze(highs, lows, closes, cfg.period, cfg.bbMult, cfg.kcMult);
    const hist = chart.addSeries(
      HistogramSeries,
      { priceLineVisible: false, lastValueVisible: true, title: "TTM Mom." },
      pane,
    );
    hist.setData(
      sqz.momentum.flatMap((v, i) =>
        v == null || !Number.isFinite(v)
          ? []
          : [{ time: times[i], value: v, color: sqz.histColors[i] }],
      ),
    );

    const dots = chart.addSeries(
      LineSeries,
      {
        color: "#f43f5e",
        lineVisible: false,
        pointMarkersVisible: true,
        pointMarkersRadius: 3,
        priceLineVisible: false,
        lastValueVisible: false,
        title: "Squeeze",
      },
      pane,
    );
    dots.setData(
      sqz.squeezeOn.flatMap((on, i) =>
        on == null ? [] : [{ time: times[i], value: 0, color: sqz.dotColors[i] }],
      ),
    );
    addGuide(hist, 0, "#94a3b8");
    return hist;
  }

  if (key === "mansfield") {
    const cfg = params.mansfield;
    const vals = mansfieldRs(dates, closes, cfg.weeksPeriod, cfg.driftPct);
    const s = chart.addSeries(
      LineSeries,
      { lineWidth: 2, priceLineVisible: false, lastValueVisible: true, title: `MRS ${cfg.weeksPeriod}S` },
      pane,
    );
    setColoredLineData(s, vals, v => (v >= 0 ? "#10b981" : "#f43f5e"));
    addGuide(s, 0, "#94a3b8");
    attachZoneFill(s, times, buildThresholdSplitFillSpecs(vals, cfg.fill, 0), cfg.fill);
    return s;
  }

  if (key === "atr_ratio") {
    const cfg = params.atr_ratio;
    const vals = atrRatio(highs, lows, closes, cfg.fast, cfg.slow);
    const s = chart.addSeries(
      LineSeries,
      { lineWidth: 2, priceLineVisible: false, lastValueVisible: true, title: `ATR ${cfg.fast}/${cfg.slow}` },
      pane,
    );
    setColoredLineData(s, vals, v => (v <= cfg.threshold ? "#10b981" : v >= 1.15 ? "#f43f5e" : "#64748b"));
    addGuide(s, cfg.threshold, "#10b981");
    addGuide(s, 1.0, "#94a3b8");
    attachZoneFill(
      s,
      times,
      buildOscillatorBandFillSpecs(vals, cfg.fill, 1.15, cfg.threshold),
      cfg.fill,
    );
    return s;
  }

  if (key === "frog_id") {
    const cfg = params.frog_id;
    const vals = frogInPanRolling(closes, cfg.windowBars);
    const s = chart.addSeries(
      LineSeries,
      { lineWidth: 2, priceLineVisible: false, lastValueVisible: true, title: `Frog ID (${cfg.windowBars})` },
      pane,
    );
    // Pour l'ID de Da et al., négatif (< 0) = hausse régulière continue (favorable)
    setColoredLineData(s, vals, v => (v < -0.02 ? "#10b981" : v > 0.08 ? "#f43f5e" : "#f59e0b"));
    addGuide(s, 0, "#94a3b8");
    attachZoneFill(s, times, buildOscillatorBandFillSpecs(vals, cfg.fill, 0.08, -0.02), cfg.fill);
    return s;
  }

  const cfg = params.amihud;
  const vals = amihudRolling(closes, volumes, cfg.windowBars);
  const s = chart.addSeries(
    LineSeries,
    { color: "#0ea5e9", lineWidth: 2, priceLineVisible: false, lastValueVisible: true, title: `Amihud (${cfg.windowBars})` },
    pane,
  );
  setColoredLineData(s, vals, v => (v <= 0.5 ? "#10b981" : v >= 2.0 ? "#f43f5e" : "#0ea5e9"));
  addGuide(s, 2.0, "#f43f5e");
  attachZoneFill(s, times, buildOscillatorBandFillSpecs(vals, cfg.fill, 2.0, 0.5), cfg.fill);
  return s;
}
