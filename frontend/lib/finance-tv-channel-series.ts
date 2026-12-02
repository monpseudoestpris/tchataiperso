/**
 * Rendu Lightweight Charts v5 des 4 canaux de volatilité & régression (Module Sprout) :
 * - Canaux de Keltner (`keltner`)
 * - Canal de Donchian (`donchian`)
 * - Standard Deviation Channel (`std_dev_channel`)
 * - Log Regression Channel (`log_reg_channel`)
 */

import { LineSeries, type IChartApi, type Time } from "lightweight-charts";

import { attachZoneFill, buildBollingerFillSpecs } from "./chart-zone-fills";
import type { IndicatorKey, IndicatorParamsMap } from "./indicator-params";
import type { Num } from "./indicators";
import {
  donchianChannels,
  keltnerChannels,
  logRegressionChannel,
  standardDeviationChannel,
} from "./indicators-channels";
import type { QuantCandleMarker } from "./indicators-quant";

function toLinePoints(times: Time[], values: readonly Num[]): Array<{ time: Time; value: number }> {
  const out: Array<{ time: Time; value: number }> = [];
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v != null && Number.isFinite(v)) {
      out.push({ time: times[i], value: v });
    }
  }
  return out;
}

export function renderChannelOverlays(args: {
  chart: IChartApi;
  active: ReadonlySet<IndicatorKey>;
  params: IndicatorParamsMap;
  times: Time[];
  dates: string[];
  highs: number[];
  lows: number[];
  closes: number[];
}): QuantCandleMarker[] {
  const { chart, active, params, times, dates, highs, lows, closes } = args;
  const collectedMarkers: QuantCandleMarker[] = [];

  if (active.has("keltner")) {
    const cfg = params.keltner;
    const kc = keltnerChannels(highs, lows, closes, {
      period: cfg.period,
      atrPeriod: cfg.atrPeriod,
      mult: cfg.mult,
      useEma: cfg.useEma,
    });

    const upperSeries = chart.addSeries(LineSeries, {
      color: "#0ea5e9",
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      title: `KC+ (${cfg.period})`,
    });
    upperSeries.setData(toLinePoints(times, kc.upper));

    const midSeries = chart.addSeries(LineSeries, {
      color: "#0284c7",
      lineWidth: 1,
      lineStyle: 2,
      priceLineVisible: false,
      lastValueVisible: true,
      title: `Keltner (${cfg.period}, ${cfg.mult})`,
    });
    midSeries.setData(toLinePoints(times, kc.mid));

    const lowerSeries = chart.addSeries(LineSeries, {
      color: "#0ea5e9",
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      title: "",
    });
    lowerSeries.setData(toLinePoints(times, kc.lower));

    attachZoneFill(
      midSeries,
      times,
      buildBollingerFillSpecs(kc.upper, kc.mid, kc.lower, cfg.fill, closes, highs, lows),
      cfg.fill,
    );
  }

  if (active.has("donchian")) {
    const cfg = params.donchian;
    const dc = donchianChannels(highs, lows, closes, cfg.period);

    const upperSeries = chart.addSeries(LineSeries, {
      color: "#14b8a6",
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: true,
      title: `Donchian (${cfg.period})`,
    });
    upperSeries.setData(toLinePoints(times, dc.upper));

    const lowerSeries = chart.addSeries(LineSeries, {
      color: "#14b8a6",
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      title: "",
    });
    lowerSeries.setData(toLinePoints(times, dc.lower));

    let fillAnchor = upperSeries;
    if (cfg.showMid) {
      const midSeries = chart.addSeries(LineSeries, {
        color: "#0d9488",
        lineWidth: 1,
        lineStyle: 2,
        priceLineVisible: false,
        lastValueVisible: false,
        title: "",
      });
      midSeries.setData(toLinePoints(times, dc.mid));
      fillAnchor = midSeries;
    }

    attachZoneFill(
      fillAnchor,
      times,
      buildBollingerFillSpecs(dc.upper, dc.mid, dc.lower, cfg.fill, closes, highs, lows),
      cfg.fill,
    );

    if (cfg.showBreakouts) {
      for (let i = 0; i < dates.length; i++) {
        if (dc.breakoutUp[i]) {
          collectedMarkers.push({
            time: dates[i],
            position: "belowBar",
            shape: "arrowUp",
            color: "#10b981",
            text: "DC↑",
          });
        } else if (dc.breakoutDown[i]) {
          collectedMarkers.push({
            time: dates[i],
            position: "aboveBar",
            shape: "arrowDown",
            color: "#f43f5e",
            text: "DC↓",
          });
        }
      }
    }
  }

  if (active.has("std_dev_channel")) {
    const cfg = params.std_dev_channel;
    const sdc = standardDeviationChannel(closes, {
      length: cfg.length,
      upperMult: cfg.upperMult,
      lowerMult: cfg.lowerMult,
      useFullRange: cfg.useFullRange,
    });

    const rLabel = sdc.pearsonR != null ? `, R=${sdc.pearsonR.toFixed(2)}` : "";
    const rangeLabel = cfg.useFullRange ? "Tout" : String(cfg.length);

    const upperSeries = chart.addSeries(LineSeries, {
      color: "#6366f1",
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: false,
      title: "",
    });
    upperSeries.setData(toLinePoints(times, sdc.upper));

    const midSeries = chart.addSeries(LineSeries, {
      color: "#4f46e5",
      lineWidth: 1,
      lineStyle: 2,
      priceLineVisible: false,
      lastValueVisible: true,
      title: `SDC (${rangeLabel}${rLabel})`,
    });
    midSeries.setData(toLinePoints(times, sdc.mid));

    const lowerSeries = chart.addSeries(LineSeries, {
      color: "#6366f1",
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: false,
      title: "",
    });
    lowerSeries.setData(toLinePoints(times, sdc.lower));

    if (cfg.showInner) {
      const innerUp = chart.addSeries(LineSeries, {
        color: "#818cf8",
        lineWidth: 1,
        lineStyle: 3,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
        title: "",
      });
      innerUp.setData(toLinePoints(times, sdc.innerUpper));

      const innerDn = chart.addSeries(LineSeries, {
        color: "#818cf8",
        lineWidth: 1,
        lineStyle: 3,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
        title: "",
      });
      innerDn.setData(toLinePoints(times, sdc.innerLower));
    }

    attachZoneFill(
      midSeries,
      times,
      buildBollingerFillSpecs(sdc.upper, sdc.mid, sdc.lower, cfg.fill, closes, highs, lows),
      cfg.fill,
    );
  }

  if (active.has("log_reg_channel")) {
    const cfg = params.log_reg_channel;
    const lrc = logRegressionChannel(closes, {
      length: cfg.length,
      upperMult: cfg.upperMult,
      lowerMult: cfg.lowerMult,
      useFullRange: cfg.useFullRange,
    });

    const rLabel = lrc.pearsonR != null ? `, R=${lrc.pearsonR.toFixed(2)}` : "";
    const rangeLabel = cfg.useFullRange ? "Tout" : String(cfg.length);

    const upperSeries = chart.addSeries(LineSeries, {
      color: "#a855f7",
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: false,
      title: "",
    });
    upperSeries.setData(toLinePoints(times, lrc.upper));

    const midSeries = chart.addSeries(LineSeries, {
      color: "#9333ea",
      lineWidth: 1,
      lineStyle: 2,
      priceLineVisible: false,
      lastValueVisible: true,
      title: `LogReg (${rangeLabel}${rLabel})`,
    });
    midSeries.setData(toLinePoints(times, lrc.mid));

    const lowerSeries = chart.addSeries(LineSeries, {
      color: "#a855f7",
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: false,
      title: "",
    });
    lowerSeries.setData(toLinePoints(times, lrc.lower));

    if (cfg.showInner) {
      const innerUp = chart.addSeries(LineSeries, {
        color: "#c084fc",
        lineWidth: 1,
        lineStyle: 3,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
        title: "",
      });
      innerUp.setData(toLinePoints(times, lrc.innerUpper));

      const innerDn = chart.addSeries(LineSeries, {
        color: "#c084fc",
        lineWidth: 1,
        lineStyle: 3,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
        title: "",
      });
      innerDn.setData(toLinePoints(times, lrc.innerLower));
    }

    attachZoneFill(
      midSeries,
      times,
      buildBollingerFillSpecs(lrc.upper, lrc.mid, lrc.lower, cfg.fill, closes, highs, lows),
      cfg.fill,
    );
  }

  return collectedMarkers;
}
