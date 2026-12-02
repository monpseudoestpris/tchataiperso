/**
 * Rendu Lightweight Charts v5 des 4 indicateurs Pine Script v5 Pro (Module Sprout) :
 * - Overlay : SuperTrend+ (ligne colorée + EMA filtre + marqueurs Achat/Vente + niveaux SL/TP1/TP2)
 * - Oscillateurs : Laguerre RSI, Waddah Attar Explosion (WAE v2), Squeeze Momentum LB (LazyBear)
 */

import {
  createSeriesMarkers,
  HistogramSeries,
  LineSeries,
  type IChartApi,
  type ISeriesApi,
  type SeriesMarker,
  type SeriesType,
  type Time,
} from "lightweight-charts";

import {
  attachZoneFill,
  buildOscillatorBandFillSpecs,
  buildSupertrendFillSpecs,
} from "./chart-zone-fills";
import type { IndicatorKey, IndicatorParamsMap } from "./indicator-params";
import {
  laguerreRsi,
  squeezeMomentumLazybear,
  supportResistanceChannels,
  supertrendPlus,
  waddahAttarExplosion,
  type SqueezeBarColor,
} from "./indicators-pro";
import { turtleBreakoutRevelio } from "./indicators-turtle";
import type { QuantCandleMarker } from "./indicators-quant";

const SQZ_BAR_COLORS: Record<SqueezeBarColor, string> = {
  lime: "#22c55e",
  green: "#15803d",
  red: "#ef4444",
  maroon: "#991b1b",
};

export function renderProOverlays(args: {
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

  if (active.has("supertrend_plus")) {
    const cfg = params.supertrend_plus;
    const st = supertrendPlus(highs, lows, closes, volumes, {
      atrPeriod: cfg.atrPeriod,
      multiplier: cfg.multiplier,
      emaPeriod: cfg.emaPeriod,
      volMaPeriod: cfg.volMaPeriod,
      useEmaFilter: cfg.useEmaFilter,
      useVolFilter: cfg.useVolFilter,
      tp1Mult: cfg.tp1Mult,
      tp2Mult: cfg.tp2Mult,
    });

    const stSeries = chart.addSeries(LineSeries, {
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: true,
      title: `ST+ (${cfg.atrPeriod},${cfg.multiplier})`,
    });
    stSeries.setData(
      st.supertrend.flatMap((v, i) =>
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
      buildSupertrendFillSpecs(st.supertrend, st.direction, cfg.fill, closes, highs, lows),
      cfg.fill,
    );

    if (cfg.useEmaFilter) {
      const emaSeries = chart.addSeries(LineSeries, {
        color: "#f59e0b",
        lineWidth: 1,
        lineStyle: 2,
        priceLineVisible: false,
        lastValueVisible: false,
        title: `ST+ EMA ${cfg.emaPeriod}`,
      });
      emaSeries.setData(
        st.ema.flatMap((v, i) =>
          v == null || !Number.isFinite(v) ? [] : [{ time: times[i], value: v }],
        ),
      );
    }

    let lastSignalIdx = -1;
    for (let i = 0; i < dates.length; i++) {
      if (st.buy[i]) {
        lastSignalIdx = i;
        if (cfg.showMarkers) {
          collectedMarkers.push({
            time: dates[i],
            position: "belowBar",
            shape: "arrowUp",
            color: "#10b981",
            text: "ST+",
          });
        }
      } else if (st.sell[i]) {
        lastSignalIdx = i;
        if (cfg.showMarkers) {
          collectedMarkers.push({
            time: dates[i],
            position: "aboveBar",
            shape: "arrowDown",
            color: "#f43f5e",
            text: "ST-",
          });
        }
      }
    }

    if (cfg.showTpSl && lastSignalIdx >= 0) {
      const slVal = st.sl[lastSignalIdx];
      const tp1Val = st.tp1[lastSignalIdx];
      const tp2Val = st.tp2[lastSignalIdx];
      if (slVal != null && Number.isFinite(slVal)) {
        stSeries.createPriceLine({
          price: slVal,
          color: "#f43f5e",
          lineWidth: 1,
          lineStyle: 2,
          axisLabelVisible: true,
          title: "SL",
        });
      }
      if (tp1Val != null && Number.isFinite(tp1Val)) {
        stSeries.createPriceLine({
          price: tp1Val,
          color: "#10b981",
          lineWidth: 1,
          lineStyle: 2,
          axisLabelVisible: true,
          title: `TP1 (${cfg.tp1Mult}×)`,
        });
      }
      if (tp2Val != null && Number.isFinite(tp2Val)) {
        stSeries.createPriceLine({
          price: tp2Val,
          color: "#0ea5e9",
          lineWidth: 1,
          lineStyle: 2,
          axisLabelVisible: true,
          title: `TP2 (${cfg.tp2Mult}×)`,
        });
      }
    }
  }

  if (active.has("sr_channels")) {
    const cfg = params.sr_channels;
    const sr = supportResistanceChannels(opens, highs, lows, closes, {
      prd: cfg.prd,
      ppsrc: cfg.ppsrc,
      channelW: cfg.channelW,
      minStrength: cfg.minStrength,
      maxNumSr: cfg.maxNumSr,
      loopback: cfg.loopback,
    });

    const startIdx = Math.max(0, times.length - cfg.loopback);
    const resCol = cfg.fill.downColor || "#f43f5e"; // Résistances (au-dessus du prix) : rouge
    const supCol = cfg.fill.upColor || "#10b981"; // Supports (en dessous du prix) : vert
    const inChannelCol = "#64748b"; // Prix à l'intérieur du canal : gris
    let resCount = 0;
    let supCount = 0;

    for (const zone of sr.activeChannels) {
      const zoneColor =
        zone.type === "resistance"
          ? resCol
          : zone.type === "support"
            ? supCol
            : inChannelCol;
      const labelPrefix =
        zone.type === "resistance"
          ? `R${++resCount}`
          : zone.type === "support"
            ? `S${++supCount}`
            : "SR";

      const topArr: (number | null)[] = new Array(times.length).fill(null);
      const botArr: (number | null)[] = new Array(times.length).fill(null);
      const srRegime: (1 | -1 | null)[] = new Array(times.length).fill(null);
      const inRegime: (1 | -1 | null)[] = new Array(times.length).fill(null);
      const topData: Array<{ time: Time; value: number; color: string }> = [];
      const botData: Array<{ time: Time; value: number; color: string }> = [];
      for (let i = startIdx; i < times.length; i++) {
        const c = closes[i];
        const isRes = c < zone.bottom;
        const isSup = c > zone.top;
        const barColor = isRes ? resCol : isSup ? supCol : inChannelCol;
        topArr[i] = zone.top;
        botArr[i] = zone.bottom;
        srRegime[i] = isRes ? -1 : isSup ? 1 : null;
        inRegime[i] = !isRes && !isSup ? 1 : null;
        topData.push({ time: times[i], value: zone.top, color: barColor });
        botData.push({ time: times[i], value: zone.bottom, color: barColor });
      }

      const topSeries = chart.addSeries(LineSeries, {
        color: zoneColor,
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
        title: `${labelPrefix} (${Math.round(zone.strength)})`,
      });
      topSeries.setData(topData);

      const botSeries = chart.addSeries(LineSeries, {
        color: zoneColor,
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
        title: "",
      });
      botSeries.setData(botData);

      if (cfg.fill.enabled) {
        attachZoneFill(
          topSeries,
          times,
          [
            {
              a: topArr,
              b: botArr,
              upColor: supCol,
              downColor: resCol,
              opacity: cfg.fill.opacity,
              regime: srRegime,
            },
            {
              a: topArr,
              b: botArr,
              upColor: inChannelCol,
              downColor: inChannelCol,
              opacity: cfg.fill.opacity,
              regime: inRegime,
            },
          ],
          cfg.fill,
        );
      }

      topSeries.createPriceLine({
        price: zone.mid,
        color: zoneColor,
        lineWidth: 1,
        lineStyle: 2,
        axisLabelVisible: true,
        title: `${labelPrefix} · F${Math.round(zone.strength)}`,
      });
    }

    if (cfg.showBreakouts) {
      for (let i = 0; i < dates.length; i++) {
        if (sr.resistanceBroken[i]) {
          collectedMarkers.push({
            time: dates[i],
            position: "belowBar",
            shape: "arrowUp",
            color: supCol,
            text: "R↑",
          });
        }
        if (sr.supportBroken[i]) {
          collectedMarkers.push({
            time: dates[i],
            position: "aboveBar",
            shape: "arrowDown",
            color: resCol,
            text: "S↓",
          });
        }
      }
    }
  }

  if (active.has("turtle_revelio")) {
    const cfg = params.turtle_revelio;
    const tb = turtleBreakoutRevelio(dates, opens, highs, lows, closes, {
      nEntry: cfg.nEntry,
      mExit: cfg.mExit,
      atrLen: cfg.atrLen,
      atrMult: cfg.atrMult,
      dayTrading: cfg.dayTrading,
      closeH: cfg.closeH,
      closeMin: cfg.closeMin,
      openH: cfg.openH,
      openMin: cfg.openMin,
    });

    const entrySeries = chart.addSeries(LineSeries, {
      color: "#0ea5e9",
      lineWidth: 1,
      lineStyle: 2,
      priceLineVisible: false,
      lastValueVisible: true,
      title: `Turtle H(${cfg.nEntry})`,
    });
    entrySeries.setData(
      tb.entryLevel.flatMap((v, i) =>
        v == null || !Number.isFinite(v) ? [] : [{ time: times[i], value: v }],
      ),
    );

    const exitSeries = chart.addSeries(LineSeries, {
      color: "#f59e0b",
      lineWidth: 1,
      lineStyle: 2,
      priceLineVisible: false,
      lastValueVisible: false,
      title: `Turtle L(${cfg.mExit})`,
    });
    exitSeries.setData(
      tb.exitLevel.flatMap((v, i) =>
        v == null || !Number.isFinite(v) ? [] : [{ time: times[i], value: v }],
      ),
    );

    const stopSeries = chart.addSeries(LineSeries, {
      color: "#f43f5e",
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: true,
      title: "Turtle Stop",
    });
    stopSeries.setData(
      tb.activeStop.flatMap((v, i) =>
        v == null || !Number.isFinite(v) ? [] : [{ time: times[i], value: v }],
      ),
    );

    if (cfg.fill.enabled) {
      const heldRegime: (1 | -1 | null)[] = tb.activeStop.map((v, i) =>
        v != null && tb.shadeHeld[i] ? 1 : null,
      );
      attachZoneFill(
        stopSeries,
        times,
        buildSupertrendFillSpecs(tb.activeStop, heldRegime, cfg.fill, closes, highs, lows),
        cfg.fill,
      );
    }

    if (cfg.showMarkers) {
      for (let i = 0; i < dates.length; i++) {
        if (tb.entryEvent[i]) {
          collectedMarkers.push({
            time: dates[i],
            position: "belowBar",
            shape: "arrowUp",
            color: "#10b981",
            text: "TB+",
          });
        } else if (tb.reentryEvent[i]) {
          collectedMarkers.push({
            time: dates[i],
            position: "belowBar",
            shape: "arrowUp",
            color: "#0ea5e9",
            text: "TB↻",
          });
        }
        if (tb.exitEvent[i]) {
          collectedMarkers.push({
            time: dates[i],
            position: "aboveBar",
            shape: "arrowDown",
            color: "#f43f5e",
            text: "TB✕",
          });
        } else if (tb.closeEvent[i]) {
          collectedMarkers.push({
            time: dates[i],
            position: "aboveBar",
            shape: "circle",
            color: "#64748b",
            text: `${String(cfg.closeH).padStart(2, "0")}:${String(cfg.closeMin).padStart(2, "0")}`,
          });
        }
      }
    }
  }

  return collectedMarkers;
}

export function isProOscillatorKey(
  key: IndicatorKey,
): key is "laguerre_rsi" | "wae" | "sqzmom_lb" {
  return key === "laguerre_rsi" || key === "wae" || key === "sqzmom_lb";
}

export function renderProOscillatorPane(args: {
  key: "laguerre_rsi" | "wae" | "sqzmom_lb";
  chart: IChartApi;
  pane: number;
  params: IndicatorParamsMap;
  times: Time[];
  highs: number[];
  lows: number[];
  closes: number[];
  dark: boolean;
}): ISeriesApi<SeriesType> {
  const { key, chart, pane, params, times, highs, lows, closes, dark } = args;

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

  if (key === "laguerre_rsi") {
    const cfg = params.laguerre_rsi;
    const res = laguerreRsi(closes, cfg.alpha, cfg.oversold, cfg.overbought);
    const s = chart.addSeries(
      LineSeries,
      {
        color: "#8b5cf6",
        lineWidth: 2,
        priceLineVisible: false,
        lastValueVisible: true,
        title: `LaRSI (${cfg.alpha})`,
      },
      pane,
    );
    s.setData(
      res.larsi.flatMap((v, i) =>
        v == null || !Number.isFinite(v) ? [] : [{ time: times[i], value: v }],
      ),
    );
    addGuide(s, cfg.overbought, "#f43f5e");
    addGuide(s, 50, "#94a3b8");
    addGuide(s, cfg.oversold, "#10b981");
    attachZoneFill(
      s,
      times,
      buildOscillatorBandFillSpecs(res.larsi, cfg.fill, cfg.overbought, cfg.oversold),
      cfg.fill,
    );

    if (cfg.showSignals) {
      const sigMarkers: SeriesMarker<Time>[] = [];
      for (let i = 0; i < times.length; i++) {
        if (res.buy[i]) {
          sigMarkers.push({
            time: times[i],
            position: "belowBar",
            shape: "arrowUp",
            color: "#10b981",
            text: "A",
          });
        } else if (res.sell[i]) {
          sigMarkers.push({
            time: times[i],
            position: "aboveBar",
            shape: "arrowDown",
            color: "#f43f5e",
            text: "V",
          });
        }
      }
      if (sigMarkers.length > 0) {
        createSeriesMarkers(s, sigMarkers);
      }
    }
    return s;
  }

  if (key === "wae") {
    const cfg = params.wae;
    const res = waddahAttarExplosion(highs, lows, closes, {
      sensitivity: cfg.sensitivity,
      fastLength: cfg.fastLength,
      slowLength: cfg.slowLength,
      channelLength: cfg.channelLength,
      mult: cfg.mult,
      deadzoneAtrLen: cfg.deadzoneAtrLen,
      deadzoneMult: cfg.deadzoneMult,
    });

    const hist = chart.addSeries(
      HistogramSeries,
      {
        priceLineVisible: false,
        lastValueVisible: true,
        title: `WAE (${cfg.sensitivity})`,
      },
      pane,
    );
    hist.setData(
      times.flatMap((t, i) => {
        const up = res.trendUp[i];
        const dn = res.trendDown[i];
        if (up > 0) {
          return [{ time: t, value: up, color: res.buy[i] ? "#10b981" : "#10b98166" }];
        }
        if (dn > 0) {
          return [{ time: t, value: dn, color: res.sell[i] ? "#f43f5e" : "#f43f5e66" }];
        }
        return [{ time: t, value: 0, color: "#64748b44" }];
      }),
    );

    const expSeries = chart.addSeries(
      LineSeries,
      {
        color: "#f59e0b",
        lineWidth: 2,
        priceLineVisible: false,
        lastValueVisible: true,
        title: "Explosion",
      },
      pane,
    );
    expSeries.setData(
      res.explosion.flatMap((v, i) =>
        v == null || !Number.isFinite(v) ? [] : [{ time: times[i], value: v }],
      ),
    );

    const dzSeries = chart.addSeries(
      LineSeries,
      {
        color: "#38bdf8",
        lineWidth: 1,
        lineStyle: 2,
        priceLineVisible: false,
        lastValueVisible: false,
        title: "DeadZone",
      },
      pane,
    );
    dzSeries.setData(
      res.deadzone.flatMap((v, i) =>
        v == null || !Number.isFinite(v) ? [] : [{ time: times[i], value: v }],
      ),
    );

    return expSeries;
  }

  // key === "sqzmom_lb"
  const cfg = params.sqzmom_lb;
  const sqz = squeezeMomentumLazybear(highs, lows, closes, {
    bbLength: cfg.bbLength,
    bbMult: cfg.bbMult,
    kcLength: cfg.kcLength,
    kcMult: cfg.kcMult,
    useTrueRange: cfg.useTrueRange,
    strictLazybear: cfg.strictLazybear,
  });

  const hist = chart.addSeries(
    HistogramSeries,
    {
      priceLineVisible: false,
      lastValueVisible: true,
      title: `SQZMOM LB (${cfg.kcLength})`,
    },
    pane,
  );
  hist.setData(
    sqz.val.flatMap((v, i) =>
      v == null || !Number.isFinite(v)
        ? []
        : [{ time: times[i], value: v, color: SQZ_BAR_COLORS[sqz.bcolor[i]] }],
    ),
  );

  const dots = chart.addSeries(
    LineSeries,
    {
      color: "#94a3b8",
      lineVisible: false,
      pointMarkersVisible: true,
      pointMarkersRadius: 3,
      priceLineVisible: false,
      lastValueVisible: false,
      title: "Compression",
    },
    pane,
  );
  dots.setData(
    sqz.val.flatMap((v, i) => {
      if (v == null || !Number.isFinite(v)) return [];
      const sc = sqz.scolor[i];
      const dotColor =
        sc === "blue" ? "#3b82f6" : sc === "black" ? (dark ? "#f8fafc" : "#0f172a") : "#94a3b8";
      return [{ time: times[i], value: 0, color: dotColor }];
    }),
  );
  addGuide(hist, 0, "#94a3b8");
  return hist;
}
