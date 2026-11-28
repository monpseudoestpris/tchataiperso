"use client";

import {
  AreaSeries,
  ColorType,
  createChart,
  createSeriesMarkers,
  HistogramSeries,
  LineSeries,
  type IChartApi,
  type ISeriesApi,
  type LogicalRange,
  type MouseEventParams,
  type SeriesMarker,
  type SeriesType,
  type Time,
  type WhitespaceData,
} from "lightweight-charts";
import { Eye, EyeOff, LoaderCircle, PieChart, RotateCcw, SlidersHorizontal } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { LivePortfolioCompositionBar } from "@/components/finance-backtest-composition";
import {
  fetchBacktestSymbolInspection,
  type BacktestRunResult,
  type BacktestSymbolInspection,
} from "@/lib/finance-backtest-api";

import styles from "./finance-backtest-panel.module.css";

interface FinanceBacktestChartsProps {
  dark: boolean;
  result: BacktestRunResult;
  externalPinnedDate?: string | null;
  onChangePinnedDate?: (next: string | null) => void;
}

type LineOrWhitespace = { time: Time; value: number } | WhitespaceData<Time>;

function toAlignedSeriesData(dates: string[], values: (number | null)[]): LineOrWhitespace[] {
  const n = dates.length;
  const out: LineOrWhitespace[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const v = values[i];
    if (v != null && Number.isFinite(v)) {
      out[i] = { time: dates[i] as Time, value: v };
    } else {
      out[i] = { time: dates[i] as Time };
    }
  }
  return out;
}

function snapToCurveDate(sortedDates: string[], target: string): string | null {
  if (sortedDates.length === 0 || !target) return null;
  let lo = 0;
  let hi = sortedDates.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const cmp = sortedDates[mid].localeCompare(target);
    if (cmp === 0) return sortedDates[mid];
    if (cmp < 0) lo = mid + 1;
    else hi = mid - 1;
  }
  if (lo < sortedDates.length) return sortedDates[lo];
  return sortedDates[sortedDates.length - 1];
}

function fmtSigned(val: number | null | undefined, suffix = "%"): string {
  if (val == null || !Number.isFinite(val)) return "—";
  return `${val >= 0 ? "+" : ""}${val.toFixed(2)}${suffix}`;
}

interface SyncedChartEntry {
  chart: IChartApi;
  primarySeries: ISeriesApi<SeriesType>;
  valMap: Map<string, number>;
}

export function FinanceBacktestCharts({
  dark,
  result,
  externalPinnedDate,
  onChangePinnedDate,
}: FinanceBacktestChartsProps) {
  const [showBenchmark, setShowBenchmark] = useState(true);
  const [showCriteriaPanes, setShowCriteriaPanes] = useState(true);
  const [showExposurePane, setShowExposurePane] = useState(() => result.symbols_count > 1);
  const [hoveredDate, setHoveredDate] = useState<string | null>(null);
  const [localPinnedDate, setLocalPinnedDate] = useState<string | null>(null);
  const pinnedDate = externalPinnedDate !== undefined ? externalPinnedDate : localPinnedDate;
  const setPinnedDate = (next: string | null) => {
    if (onChangePinnedDate) onChangePinnedDate(next);
    else setLocalPinnedDate(next);
  };
  const [customInspection, setCustomInspection] = useState<{
    runKey: string;
    data: BacktestSymbolInspection;
  } | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);

  const runKey = `${result.run_id || ""}::${result.start_date}::${result.end_date}::${result.summary.final_equity}`;
  const inspection: BacktestSymbolInspection | undefined =
    customInspection && customInspection.runKey === runKey
      ? customInspection.data
      : result.inspection;

  const benchLabel = result.benchmark_label || "Benchmark";

  const wrapRef = useRef<HTMLDivElement | null>(null);
  const eqContainerRef = useRef<HTMLDivElement | null>(null);
  const expContainerRef = useRef<HTMLDivElement | null>(null);
  const priceContainerRef = useRef<HTMLDivElement | null>(null);
  const subPaneRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const ddContainerRef = useRef<HTMLDivElement | null>(null);

  const allChartsRef = useRef<IChartApi[]>([]);
  const eqChartRef = useRef<IChartApi | null>(null);
  const benchSeriesRef = useRef<ISeriesApi<"Line"> | null>(null);

  const handleSelectInspectSymbol = async (sym: string) => {
    if (!sym || sym === inspection?.symbol) return;
    setInspectLoading(true);
    try {
      const dates = result.equity_curve.map(pt => pt.date);
      const data = await fetchBacktestSymbolInspection({
        symbol: sym,
        dates,
        strategy: result.normalized_config,
        trades: result.trades,
        use_adjusted_prices: true,
      });
      setCustomInspection({ runKey, data });
    } finally {
      setInspectLoading(false);
    }
  };

  useEffect(() => {
    if (result.equity_curve.length < 2) return;
    const eqEl = eqContainerRef.current;
    const ddEl = ddContainerRef.current;
    if (!eqEl || !ddEl) return;

    const textColor = dark ? "#94a3b8" : "#64748b";
    const gridColor = dark ? "rgba(148, 163, 184, 0.08)" : "rgba(15, 23, 42, 0.06)";
    const dates = result.equity_curve.map(pt => pt.date);
    const width = wrapRef.current?.clientWidth ? wrapRef.current.clientWidth - 18 : eqEl.clientWidth || 640;

    const makeChart = (el: HTMLElement, height: number) =>
      createChart(el, {
        width,
        height,
        layout: {
          background: { type: ColorType.Solid, color: "transparent" },
          textColor,
          fontSize: 11,
        },
        grid: { vertLines: { color: gridColor }, horzLines: { color: gridColor } },
        rightPriceScale: { borderVisible: false, minimumWidth: 74 },
        timeScale: { borderVisible: false },
      });

    const syncedEntries: SyncedChartEntry[] = [];

    // 1. Courbe d'équité du Portefeuille + Benchmark
    const eqChart = makeChart(eqEl, 225);
    const stratSeries = eqChart.addSeries(LineSeries, {
      color: "#2563eb",
      lineWidth: 2,
      title: "Stratégie",
    });
    const benchSeries = eqChart.addSeries(LineSeries, {
      color: dark ? "#94a3b8" : "#64748b",
      lineWidth: 1,
      lineStyle: 2,
      title: benchLabel,
    });
    stratSeries.setData(result.equity_curve.map(pt => ({ time: pt.date as Time, value: pt.equity })));
    benchSeries.setData(result.equity_curve.map(pt => ({ time: pt.date as Time, value: pt.benchmark })));

    const eqValMap = new Map<string, number>();
    for (const pt of result.equity_curve) eqValMap.set(pt.date, pt.equity);
    syncedEntries.push({ chart: eqChart, primarySeries: stratSeries, valMap: eqValMap });

    // 1bis. Sous-courbe Exposition % investie vs Cash (synchronisée)
    const expEl = expContainerRef.current;
    if (showExposurePane && expEl) {
      const expChart = makeChart(expEl, 95);
      const expSeries = expChart.addSeries(AreaSeries, {
        lineColor: "#2563eb",
        topColor: "rgba(37, 99, 235, 0.24)",
        bottomColor: "rgba(37, 99, 235, 0.02)",
        lineWidth: 1,
        title: "Investi %",
      });
      const expVals = result.equity_curve.map(pt => pt.exposure_pct ?? null);
      expSeries.setData(toAlignedSeriesData(dates, expVals));
      const expValMap = new Map<string, number>();
      for (const pt of result.equity_curve) {
        if (pt.exposure_pct != null && Number.isFinite(pt.exposure_pct)) {
          expValMap.set(pt.date, pt.exposure_pct);
        }
      }
      syncedEntries.push({ chart: expChart, primarySeries: expSeries, valMap: expValMap });
    }

    // 2. Panneau Cours du Titre + Overlays des critères (SMA, EMA, Bollinger, Plus Hauts…) + Flèches Achat/Vente
    const priceEl = priceContainerRef.current;
    if (showCriteriaPanes && inspection && priceEl && inspection.close.length === dates.length) {
      const pxChart = makeChart(priceEl, 220);
      const pxSeries = pxChart.addSeries(LineSeries, {
        color: dark ? "#e2e8f0" : "#0f172a",
        lineWidth: 2,
        title: inspection.symbol,
      });
      pxSeries.setData(toAlignedSeriesData(dates, inspection.close));

      for (const ov of inspection.overlays) {
        const ovSeries = pxChart.addSeries(LineSeries, {
          color: ov.color,
          lineWidth: 2,
          lineStyle: ov.dashed ? 2 : 0,
          title: ov.label,
        });
        ovSeries.setData(toAlignedSeriesData(dates, ov.values));
      }

      // Flèches Achat / Vente directement sur le cours de l'action inspectée
      const tradesForSym = inspection.symbol_trades || [];
      if (tradesForSym.length > 0 && tradesForSym.length <= 500) {
        const pxMarkers: SeriesMarker<Time>[] = [];
        for (const tr of tradesForSym) {
          const buyD = snapToCurveDate(dates, tr.entry_date);
          if (buyD) {
            pxMarkers.push({
              time: buyD as Time,
              position: "belowBar",
              color: "#10b981",
              shape: "arrowUp",
              text: "Achat",
            });
          }
          if (tr.exit_date) {
            const sellD = snapToCurveDate(dates, tr.exit_date);
            if (sellD) {
              pxMarkers.push({
                time: sellD as Time,
                position: "aboveBar",
                color: "#ef4444",
                shape: "arrowDown",
                text: "Vente",
              });
            }
          }
        }
        pxMarkers.sort((a, b) => String(a.time).localeCompare(String(b.time)));
        if (pxMarkers.length > 0) {
          createSeriesMarkers(pxSeries, pxMarkers);
          if (result.symbols_count === 1) {
            createSeriesMarkers(stratSeries, pxMarkers);
          }
        }
      }

      const pxValMap = new Map<string, number>();
      for (let i = 0; i < dates.length; i++) {
        const v = inspection.close[i];
        if (v != null && Number.isFinite(v)) pxValMap.set(dates[i], v);
      }
      syncedEntries.push({ chart: pxChart, primarySeries: pxSeries, valMap: pxValMap });

      // 3. Sous-panneaux des oscillateurs & ratios fondamentaux Point-in-Time utilisés dans les critères
      for (const pane of inspection.sub_panes) {
        const subEl = subPaneRefs.current[pane.id];
        if (!subEl || pane.series.length === 0) continue;
        const subChart = makeChart(subEl, 125);
        let firstSubSeries: ISeriesApi<SeriesType> | null = null;
        const subValMap = new Map<string, number>();

        for (let sIdx = 0; sIdx < pane.series.length; sIdx++) {
          const sSpec = pane.series[sIdx];
          if (sSpec.values.length !== dates.length) continue;
          const serie =
            sSpec.kind === "histogram"
              ? subChart.addSeries(HistogramSeries, { color: sSpec.color, title: sSpec.label })
              : subChart.addSeries(LineSeries, { color: sSpec.color, lineWidth: 2, title: sSpec.label });
          serie.setData(toAlignedSeriesData(dates, sSpec.values));
          if (sIdx === 0) {
            firstSubSeries = serie;
            for (let i = 0; i < dates.length; i++) {
              const v = sSpec.values[i];
              if (v != null && Number.isFinite(v)) subValMap.set(dates[i], v);
            }
          }
        }

        // Tracer les lignes de seuils horizontales issues des règles de l'utilisateur (ex. RSI < 32, ROIC >= 12)
        if (firstSubSeries && pane.thresholds.length > 0) {
          for (const th of pane.thresholds) {
            firstSubSeries.createPriceLine({
              price: th,
              color: dark ? "#cbd5e1" : "#475569",
              lineWidth: 1,
              lineStyle: 2,
              axisLabelVisible: true,
              title: `Seuil ${th}`,
            });
          }
        }

        if (firstSubSeries) {
          syncedEntries.push({ chart: subChart, primarySeries: firstSubSeries, valMap: subValMap });
        } else {
          subChart.remove();
        }
      }
    }

    // 4. Courbe Underwater Drawdown (%)
    const ddChart = makeChart(ddEl, 110);
    const ddSeries = ddChart.addSeries(AreaSeries, {
      lineColor: "#ef4444",
      topColor: "rgba(239, 68, 68, 0.04)",
      bottomColor: "rgba(239, 68, 68, 0.28)",
      lineWidth: 1,
      title: "Drawdown %",
    });
    ddSeries.setData(result.equity_curve.map(pt => ({ time: pt.date as Time, value: pt.drawdown_pct })));
    const ddValMap = new Map<string, number>();
    for (const pt of result.equity_curve) ddValMap.set(pt.date, pt.drawdown_pct);
    syncedEntries.push({ chart: ddChart, primarySeries: ddSeries, valMap: ddValMap });

    for (const entry of syncedEntries) {
      entry.chart.timeScale().fitContent();
    }

    eqChartRef.current = eqChart;
    benchSeriesRef.current = benchSeries;
    allChartsRef.current = syncedEntries.map(e => e.chart);

    // Synchronisation globale N-panneaux (Zoom, Pan & Réticule vertical)
    let syncingRange = false;
    let syncingCross = false;
    const unsubs: Array<() => void> = [];

    for (let i = 0; i < syncedEntries.length; i++) {
      const source = syncedEntries[i];
      const onRange = (range: LogicalRange | null) => {
        if (syncingRange || !range) return;
        syncingRange = true;
        for (let j = 0; j < syncedEntries.length; j++) {
          if (j !== i) syncedEntries[j].chart.timeScale().setVisibleLogicalRange(range);
        }
        syncingRange = false;
      };
      source.chart.timeScale().subscribeVisibleLogicalRangeChange(onRange);
      unsubs.push(() => source.chart.timeScale().unsubscribeVisibleLogicalRangeChange(onRange));

      const onCross = (param: MouseEventParams<Time>) => {
        if (syncingCross) return;
        syncingCross = true;
        const dateKey = param.time ? String(param.time) : null;
        setHoveredDate(dateKey);
        for (let j = 0; j < syncedEntries.length; j++) {
          if (j === i) continue;
          const peer = syncedEntries[j];
          const peerVal = dateKey ? peer.valMap.get(dateKey) : undefined;
          if (param.time && peerVal !== undefined) {
            peer.chart.setCrosshairPosition(peerVal, param.time, peer.primarySeries);
          } else {
            peer.chart.clearCrosshairPosition();
          }
        }
        syncingCross = false;
      };
      source.chart.subscribeCrosshairMove(onCross);
      unsubs.push(() => source.chart.unsubscribeCrosshairMove(onCross));

      const onClick = (param: MouseEventParams<Time>) => {
        if (!param.time) return;
        const clickedDate = String(param.time);
        if (onChangePinnedDate) {
          onChangePinnedDate(clickedDate);
        } else {
          setLocalPinnedDate(prev => (prev === clickedDate ? null : clickedDate));
        }
      };
      source.chart.subscribeClick(onClick);
      unsubs.push(() => source.chart.unsubscribeClick(onClick));
    }

    const ro = new ResizeObserver(() => {
      const w = eqEl.clientWidth;
      if (w > 0) {
        for (const entry of syncedEntries) {
          entry.chart.applyOptions({ width: w });
        }
      }
    });
    ro.observe(eqEl);

    return () => {
      for (const fn of unsubs) fn();
      ro.disconnect();
      eqChartRef.current = null;
      benchSeriesRef.current = null;
      allChartsRef.current = [];
      for (const entry of syncedEntries) {
        entry.chart.remove();
      }
    };
  }, [result, inspection, showCriteriaPanes, showExposurePane, dark, benchLabel, onChangePinnedDate]);

  // Bascule instantanée du Benchmark sans perdre le zoom courant
  useEffect(() => {
    if (!benchSeriesRef.current || !eqChartRef.current) return;
    benchSeriesRef.current.applyOptions({ visible: showBenchmark });
    eqChartRef.current.priceScale("right").applyOptions({ autoScale: true });
  }, [showBenchmark, result, inspection, showCriteriaPanes, dark]);

  const handleResetZoom = () => {
    for (const ch of allChartsRef.current) {
      ch.timeScale().fitContent();
      ch.priceScale("right").applyOptions({ autoScale: true });
    }
  };

  return (
    <div ref={wrapRef} className={styles.chartWrap}>
      {/* Barre 1 : Courbe d'Équité Portefeuille & Contrôles */}
      <div className={styles.chartLegend}>
        <div className={styles.inlineRow}>
          <span>
            <strong style={{ color: "#2563eb" }}>● Portefeuille Stratégie</strong>
          </span>
          <button
            type="button"
            className={styles.quickBtn}
            onClick={() => setShowBenchmark(v => !v)}
            aria-pressed={showBenchmark}
          >
            <span className={styles.inlineRow}>
              {showBenchmark ? <Eye size={12} /> : <EyeOff size={12} />}
              <span style={{ opacity: showBenchmark ? 1 : 0.6 }}>
                {showBenchmark ? "Masquer" : "Afficher"} {benchLabel} ({fmtSigned(result.summary.benchmark_return_pct)})
              </span>
            </span>
          </button>

          {inspection && (
            <button
              type="button"
              className={styles.quickBtn}
              onClick={() => setShowCriteriaPanes(v => !v)}
              aria-pressed={showCriteriaPanes}
              title="Afficher ou masquer le cours de l'action et les courbes des critères de la stratégie"
            >
              <span className={styles.inlineRow}>
                <SlidersHorizontal size={12} />
                <span>{showCriteriaPanes ? "Masquer" : "Afficher"} Cours &amp; Critères</span>
              </span>
            </button>
          )}

          <button
            type="button"
            className={styles.quickBtn}
            onClick={() => setShowExposurePane(v => !v)}
            aria-pressed={showExposurePane}
            title="Afficher ou masquer la courbe d'exposition (% investi vs Cash)"
          >
            <span className={styles.inlineRow}>
              <PieChart size={12} />
              <span>{showExposurePane ? "Masquer" : "Afficher"} Exposition %</span>
            </span>
          </button>

          <button type="button" className={styles.quickBtn} onClick={handleResetZoom}>
            <span className={styles.inlineRow}>
              <RotateCcw size={11} /> Pleine période
            </span>
          </button>
        </div>
        <span>Exécution : {result.execution_timing === "next_open" ? "Ouverture J+1" : "Clôture J"}</span>
      </div>
      <div ref={eqContainerRef} style={{ width: "100%", height: 225 }} />

      {/* Inspecteur dynamique de la composition du portefeuille à la date survolée ou épinglée */}
      <LivePortfolioCompositionBar
        composition={result.composition}
        hoveredDate={hoveredDate}
        pinnedDate={pinnedDate}
        onTogglePinDate={setPinnedDate}
        activeInspectSymbol={inspection?.symbol}
        onSelectSymbol={sym => void handleSelectInspectSymbol(sym)}
      />

      {showExposurePane && (
        <>
          <div className={styles.chartLegend} style={{ borderTop: "1px solid var(--border-subtle)", paddingTop: 5 }}>
            <span style={{ color: "#2563eb", fontWeight: 600 }}>
              ● Exposition investie (% du portefeuille · complément en Cash)
            </span>
          </div>
          <div ref={expContainerRef} style={{ width: "100%", height: 95 }} />
        </>
      )}

      {/* Barre 2 + Panneau Cours & Overlays (SMA, EMA, Bollinger…) + Sous-panneaux (RSI, IsoPressure, ROIC…) */}
      {showCriteriaPanes && inspection && (
        <>
          <div className={styles.chartLegend} style={{ borderTop: "1px solid var(--border-subtle)", paddingTop: 6 }}>
            <div className={styles.inlineRow}>
              <strong>Cours &amp; Critères sur Prix · {inspection.symbol}</strong>
              {inspection.overlays.map(ov => (
                <span key={ov.key} style={{ color: ov.color, fontWeight: 600 }}>
                  {ov.dashed ? "-- " : "● "}
                  {ov.label}
                </span>
              ))}
              {inspection.overlays.length === 0 && (
                <span className={styles.subtitle}>(Flèches Achat / Vente sur le cours)</span>
              )}
            </div>

            {inspection.available_symbols.length > 1 && (
              <div className={styles.inlineRow}>
                <span className={styles.fieldLabel}>Inspecter le titre :</span>
                {inspectLoading && <LoaderCircle size={12} className="spin" />}
                <select
                  className={styles.select}
                  style={{ height: 28, width: 210, fontSize: 11.5 }}
                  value={inspection.symbol}
                  onChange={e => void handleSelectInspectSymbol(e.target.value)}
                  aria-label="Choisir l'action du portefeuille à inspecter"
                >
                  {inspection.available_symbols.map(it => (
                    <option key={it.symbol} value={it.symbol}>
                      {it.symbol} · {it.name} ({it.trades_count} trade{it.trades_count > 1 ? "s" : ""})
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
          <div ref={priceContainerRef} style={{ width: "100%", height: 220 }} />

          {inspection.sub_panes.map(pane => (
            <div key={pane.id} style={{ width: "100%" }}>
              <div className={styles.chartLegend} style={{ borderTop: "1px solid var(--border-subtle)", paddingTop: 5 }}>
                <div className={styles.inlineRow}>
                  <strong>Critère · {pane.title}</strong>
                  {pane.series.map(sr => (
                    <span key={sr.key} style={{ color: sr.color, fontWeight: 600 }}>
                      ● {sr.label}
                    </span>
                  ))}
                  {pane.thresholds.length > 0 && (
                    <span className={styles.subtitle}>
                      Seuils : {pane.thresholds.map(t => t.toString()).join(" · ")}
                    </span>
                  )}
                </div>
              </div>
              <div
                ref={el => {
                  subPaneRefs.current[pane.id] = el;
                }}
                style={{ width: "100%", height: 125 }}
              />
            </div>
          ))}
        </>
      )}

      {/* Barre finale : Courbe Underwater Drawdown */}
      <div className={styles.chartLegend} style={{ borderTop: "1px solid var(--border-subtle)", paddingTop: 5 }}>
        <span style={{ color: "#ef4444" }}>▼ Courbe Underwater (Drawdown % · synchronisée au zoom)</span>
      </div>
      <div ref={ddContainerRef} style={{ width: "100%", height: 110 }} />
    </div>
  );
}
