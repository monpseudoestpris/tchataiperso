/**
 * Rendu Lightweight Charts v5 de l'indicateur Ichimoku Kinko Hyo (`ichimoku`) :
 * - Tenkan-sen (bleu #2563eb), Kijun-sen (rouge #dc2626), Chikou Span (violet #a855f7, décalée -26)
 * - Senkou Span A (vert #10b981) & Senkou Span B (rouge rosé #f43f5e) projetées +26 barres dans le futur
 * - Nuage Kumo bicolore via `ZoneFillPrimitive` (vert haussier SSA >= SSB, rouge baissier SSA < SSB)
 * - Marqueurs discrets optionnels (cassure Kumo & croisement TK)
 */

import { LineSeries, type IChartApi, type Time } from "lightweight-charts";

import type { BarInterval } from "./bar-aggregation";
import { attachZoneFill, type ZoneFillSegmentSpec } from "./chart-zone-fills";
import type { IndicatorKey, IndicatorParamsMap } from "./indicator-params";
import type { Num } from "./indicators";
import { buildFutureChartTimes, computeIchimoku } from "./indicators-ichimoku";
import type { QuantCandleMarker } from "./indicators-quant";

function toLinePoints(times: readonly Time[], values: readonly Num[]): Array<{ time: Time; value: number }> {
  const out: Array<{ time: Time; value: number }> = [];
  const limit = Math.min(times.length, values.length);
  for (let i = 0; i < limit; i++) {
    const v = values[i];
    if (v != null && Number.isFinite(v)) {
      out.push({ time: times[i], value: v });
    }
  }
  return out;
}

export function renderIchimokuOverlay(args: {
  chart: IChartApi;
  active: ReadonlySet<IndicatorKey>;
  params: IndicatorParamsMap;
  times: Time[];
  dates: string[];
  highs: number[];
  lows: number[];
  closes: number[];
  barInterval?: BarInterval;
}): QuantCandleMarker[] {
  const { chart, active, params, times, dates, highs, lows, closes, barInterval } = args;
  if (!active.has("ichimoku") || times.length === 0) return [];

  const cfg = params.ichimoku;
  const res = computeIchimoku(highs, lows, closes, {
    tenkanPeriod: cfg.tenkanPeriod,
    kijunPeriod: cfg.kijunPeriod,
    senkouBPeriod: cfg.senkouBPeriod,
    displacement: cfg.displacement,
  });

  const collectedMarkers: QuantCandleMarker[] = [];

  if (cfg.showCloud) {
    const futureTimes = cfg.showFutureCloud
      ? buildFutureChartTimes(dates, cfg.displacement, barInterval ?? "day")
      : [];
    const cloudTimes: Time[] = futureTimes.length > 0 ? [...times, ...futureTimes] : times;
    const ssaSlice = res.ssa.slice(0, cloudTimes.length);
    const ssbSlice = res.ssb.slice(0, cloudTimes.length);

    const ssaSeries = chart.addSeries(LineSeries, {
      color: cfg.fill.upColor || "#10b981",
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
      title: "SSA",
    });
    ssaSeries.setData(toLinePoints(cloudTimes, ssaSlice));

    const ssbSeries = chart.addSeries(LineSeries, {
      color: cfg.fill.downColor || "#f43f5e",
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
      title: "SSB",
    });
    ssbSeries.setData(toLinePoints(cloudTimes, ssbSlice));

    if (cfg.fill.enabled) {
      const specs: ZoneFillSegmentSpec[] = [
        {
          a: ssaSlice,
          b: ssbSlice,
          upColor: cfg.fill.upColor || "#10b981",
          downColor: cfg.fill.downColor || "#f43f5e",
          opacity: cfg.fill.opacity,
          mode: "between",
        },
      ];
      attachZoneFill(ssaSeries, cloudTimes, specs, cfg.fill);
    }
  }

  if (cfg.showTenkan) {
    const tenkanSeries = chart.addSeries(LineSeries, {
      color: "#2563eb",
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: true,
      title: `Tenkan (${cfg.tenkanPeriod})`,
    });
    tenkanSeries.setData(toLinePoints(times, res.tenkan));
  }

  if (cfg.showKijun) {
    const kijunSeries = chart.addSeries(LineSeries, {
      color: "#dc2626",
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: true,
      title: `Kijun (${cfg.kijunPeriod})`,
    });
    kijunSeries.setData(toLinePoints(times, res.kijun));
  }

  if (cfg.showChikou) {
    const chikouSeries = chart.addSeries(LineSeries, {
      color: "#a855f7",
      lineWidth: 1,
      lineStyle: 2,
      priceLineVisible: false,
      lastValueVisible: false,
      title: `Chikou (-${cfg.displacement})`,
    });
    chikouSeries.setData(toLinePoints(times, res.chikou));
  }

  if (cfg.showSignals) {
    for (let i = 0; i < dates.length; i++) {
      if (res.signals.kumoBreakoutUp[i]) {
        collectedMarkers.push({
          time: dates[i],
          position: "belowBar",
          shape: "arrowUp",
          color: "#10b981",
          text: "Kumo↑",
        });
      } else if (res.signals.kumoBreakoutDown[i]) {
        collectedMarkers.push({
          time: dates[i],
          position: "aboveBar",
          shape: "arrowDown",
          color: "#f43f5e",
          text: "Kumo↓",
        });
      } else if (res.signals.tkCrossUp[i] && res.signals.tkCrossQuality[i] === "strong") {
        collectedMarkers.push({
          time: dates[i],
          position: "belowBar",
          shape: "circle",
          color: "#2563eb",
          text: "TK↑",
        });
      } else if (res.signals.tkCrossDown[i] && res.signals.tkCrossQuality[i] === "strong") {
        collectedMarkers.push({
          time: dates[i],
          position: "aboveBar",
          shape: "circle",
          color: "#dc2626",
          text: "TK↓",
        });
      }
    }
  }

  return collectedMarkers;
}
