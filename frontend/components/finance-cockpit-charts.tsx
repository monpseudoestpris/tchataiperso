"use client";

import { useState } from "react";

import {
  scaleChartValue,
  type CockpitChartDataset,
  type CockpitChartSeries,
} from "@/lib/finance-cockpit-views";

import styles from "./finance-cockpit-panel.module.css";

type SingleChartProps = {
  title: string;
  unitLabel: string;
  years: string[];
  series: CockpitChartSeries[];
  currency: string;
};

function formatCompactMoney(val: number | null, isPrice: boolean, currency: string): string {
  if (val === null || !Number.isFinite(val)) return "—";
  if (isPrice) return `${val.toFixed(2)} ${currency}`;
  const abs = Math.abs(val);
  if (abs >= 1e9) return `${(val / 1e9).toFixed(2)} Md`;
  if (abs >= 1e6) return `${(val / 1e6).toFixed(1)} M`;
  if (abs >= 1e3) return `${(val / 1e3).toFixed(1)} k`;
  return val.toFixed(1);
}

function SingleMiniChart({ title, unitLabel, years, series, currency }: SingleChartProps) {
  const [logScale, setLogScale] = useState(false);
  const [hiddenIds, setHiddenIds] = useState<Record<string, boolean>>({});
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const visibleSeries = series.filter(s => !hiddenIds[s.id]);
  const mainSeries = visibleSeries.filter(s => !s.isPrice);
  const priceSeries = visibleSeries.find(s => s.isPrice);

  const w = 420;
  const h = 158;
  const padL = 44;
  const padR = 14;
  const padT = 10;
  const padB = 22;
  const innerW = w - padL - padR;
  const innerH = h - padT - padB;

  const mainVals: number[] = [];
  for (const s of mainSeries) {
    for (const v of s.values) {
      const sv = scaleChartValue(v, logScale);
      if (sv !== null) mainVals.push(sv);
    }
  }
  const minMain = mainVals.length > 0 ? Math.min(...mainVals) : 0;
  const maxMain = mainVals.length > 0 ? Math.max(...mainVals) : 1;
  const spanMain = maxMain - minMain || 1;

  const priceVals: number[] = [];
  if (priceSeries) {
    for (const v of priceSeries.values) {
      const sv = scaleChartValue(v, logScale);
      if (sv !== null) priceVals.push(sv);
    }
  }
  const minPrice = priceVals.length > 0 ? Math.min(...priceVals) : 0;
  const maxPrice = priceVals.length > 0 ? Math.max(...priceVals) : 1;
  const spanPrice = maxPrice - minPrice || 1;

  const xFor = (idx: number) =>
    years.length <= 1 ? padL + innerW / 2 : padL + (idx / (years.length - 1)) * innerW;

  const yFor = (val: number | null, isPrice: boolean): number | null => {
    const sv = scaleChartValue(val, logScale);
    if (sv === null) return null;
    if (isPrice) {
      return padT + innerH - ((sv - minPrice) / spanPrice) * innerH;
    }
    return padT + innerH - ((sv - minMain) / spanMain) * innerH;
  };

  const buildPath = (s: CockpitChartSeries): string => {
    const parts: string[] = [];
    s.values.forEach((v, idx) => {
      const y = yFor(v, Boolean(s.isPrice));
      if (y === null) return;
      parts.push(`${parts.length === 0 ? "M" : "L"}${xFor(idx).toFixed(1)},${y.toFixed(1)}`);
    });
    return parts.join(" ");
  };

  const ticks = [0, 0.5, 1].map(frac => {
    const scaled = minMain + frac * spanMain;
    const real = logScale ? Math.pow(10, scaled) : scaled;
    return {
      y: padT + innerH - frac * innerH,
      label: formatCompactMoney(real, false, currency),
    };
  });

  const toggleSeries = (id: string) => {
    setHiddenIds(prev => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div className={styles.chartCard}>
      <div className={styles.chartHeader}>
        <div className={styles.chartLegend}>
          <span className={styles.chartTitle}>{title}</span>
          {series.map(s => (
            <button
              key={s.id}
              type="button"
              className={`${styles.legendBtn} ${hiddenIds[s.id] ? styles.legendBtnHidden : ""}`}
              onClick={() => toggleSeries(s.id)}
            >
              <span className={styles.legendDot} style={{ background: s.color }} />
              {s.label}
            </button>
          ))}
        </div>
        <label className={styles.logToggle}>
          <input
            type="checkbox"
            checked={logScale}
            onChange={e => setLogScale(e.target.checked)}
          />
          <span>Échelle log</span>
        </label>
      </div>

      {years.length === 0 || series.length === 0 ? (
        <div className={styles.chartEmpty}>Historique annuel indisponible pour ce titre.</div>
      ) : (
        <div className={styles.chartSvgWrap} onMouseLeave={() => setHoverIdx(null)}>
          <svg viewBox={`0 0 ${w} ${h}`} className={styles.chartSvg} role="img" aria-label={title}>
            {ticks.map((t, i) => (
              <g key={i}>
                <line
                  x1={padL}
                  y1={t.y}
                  x2={w - padR}
                  y2={t.y}
                  stroke="currentColor"
                  strokeOpacity={0.12}
                  strokeDasharray="2 3"
                />
                <text
                  x={padL - 5}
                  y={t.y + 3}
                  textAnchor="end"
                  fontSize="9"
                  fill="currentColor"
                  opacity={0.62}
                >
                  {t.label}
                </text>
              </g>
            ))}

            {years.map((yr, idx) => {
              const showTick =
                years.length <= 7 || idx === 0 || idx === years.length - 1 || idx % 2 === 0;
              const x = xFor(idx);
              return (
                <g key={yr}>
                  {showTick && (
                    <text
                      x={x}
                      y={h - 5}
                      textAnchor="middle"
                      fontSize="9"
                      fill="currentColor"
                      opacity={0.65}
                    >
                      {yr}
                    </text>
                  )}
                  <rect
                    x={x - innerW / Math.max(2, years.length * 2)}
                    y={padT}
                    width={innerW / Math.max(1, years.length)}
                    height={innerH}
                    fill="transparent"
                    onMouseEnter={() => setHoverIdx(idx)}
                  />
                </g>
              );
            })}

            {hoverIdx !== null && (
              <line
                x1={xFor(hoverIdx)}
                y1={padT}
                x2={xFor(hoverIdx)}
                y2={padT + innerH}
                stroke="currentColor"
                strokeOpacity={0.28}
              />
            )}

            {visibleSeries.map(s => {
              const d = buildPath(s);
              if (!d) return null;
              return (
                <path
                  key={s.id}
                  d={d}
                  fill="none"
                  stroke={s.color}
                  strokeWidth={s.isPrice ? 1.5 : 2}
                  strokeDasharray={s.isPrice ? "4 3" : undefined}
                />
              );
            })}

            {hoverIdx !== null &&
              visibleSeries.map(s => {
                const y = yFor(s.values[hoverIdx] ?? null, Boolean(s.isPrice));
                if (y === null) return null;
                return (
                  <circle
                    key={`${s.id}-pt`}
                    cx={xFor(hoverIdx)}
                    cy={y}
                    r={3.2}
                    fill={s.color}
                  />
                );
              })}
          </svg>

          {hoverIdx !== null && years[hoverIdx] && (
            <div className={styles.chartTooltip}>
              <strong>{years[hoverIdx]}</strong> · <span className={styles.chartUnit}>{unitLabel}</span>
              <div className={styles.chartTooltipRows}>
                {visibleSeries.map(s => (
                  <span key={s.id} style={{ color: s.color }}>
                    {s.label}: {formatCompactMoney(s.values[hoverIdx] ?? null, Boolean(s.isPrice), currency)}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

type Props = {
  dataset: CockpitChartDataset;
  currency: string;
};

export function FinanceCockpitCharts({ dataset, currency }: Props) {
  return (
    <div className={styles.chartsStack}>
      <SingleMiniChart
        title="Revenus & Profits vs Cours"
        unitLabel={currency || "EUR"}
        years={dataset.years}
        series={dataset.incomeSeries}
        currency={currency || "EUR"}
      />
      <SingleMiniChart
        title="Cash-Flows (CFO / FCF) vs Cours"
        unitLabel={currency || "EUR"}
        years={dataset.years}
        series={dataset.cashFlowSeries}
        currency={currency || "EUR"}
      />
      <SingleMiniChart
        title="Profitabilité (Marge Brute / ROIC / ROE) vs Cours"
        unitLabel="%"
        years={dataset.years}
        series={dataset.profitabilitySeries}
        currency={currency || "EUR"}
      />
    </div>
  );
}
