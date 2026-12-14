"use client";

import React, { useId, useMemo, useState } from "react";
import {
  type ChartColorToken,
  type CommentaryChartSpecDto,
  computeNiceNumericDomain,
  formatAxisTick,
} from "@/lib/flashback/commentaryApi";

const COLOR_VAR_BY_TOKEN: Record<ChartColorToken, string> = {
  accent: "var(--accent-primary)",
  cobalt: "var(--subj-cobalt-solid)",
  coral: "var(--subj-coral-solid)",
  emerald: "var(--subj-emerald-solid)",
  iris: "var(--subj-iris-solid)",
  amber: "var(--subj-amber-solid)",
};

interface ActivePointInfo {
  seriesName: string;
  xLabel: string;
  yValue: number;
  note?: string;
}

export function CommentaryChartSvg({ spec }: { spec: CommentaryChartSpecDto }) {
  const titleId = useId();
  const descId = useId();
  const [showDataTable, setShowDataTable] = useState(false);
  const [activeInfo, setActiveInfo] = useState<ActivePointInfo | null>(null);

  const width = 640;
  const height = 340;
  const padLeft = 62;
  const padRight = 24;
  const padTop = 24;
  const padBottom = 56;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const layout = useMemo(() => {
    const allPoints = spec.series.flatMap((s) => s.points);
    const yDomain = computeNiceNumericDomain(allPoints.map((p) => p.y), 5);
    const isNumericX =
      spec.chart_type !== "bar" &&
      allPoints.length > 0 &&
      allPoints.every((p) => typeof p.x === "number" && Number.isFinite(p.x));

    const categories: string[] = [];
    if (!isNumericX) {
      for (const s of spec.series) {
        for (const p of s.points) {
          const lbl = String(p.x);
          if (!categories.includes(lbl)) {
            categories.push(lbl);
          }
        }
      }
    }

    const xNumericDomain = isNumericX
      ? computeNiceNumericDomain(
          allPoints.map((p) => Number(p.x)),
          5,
        )
      : null;

    const mapY = (y: number): number => {
      const span = Math.max(1e-9, yDomain.max - yDomain.min);
      return padTop + plotH - ((y - yDomain.min) / span) * plotH;
    };

    const mapX = (x: number | string): number => {
      if (xNumericDomain) {
        const span = Math.max(1e-9, xNumericDomain.max - xNumericDomain.min);
        return padLeft + ((Number(x) - xNumericDomain.min) / span) * plotW;
      }
      const idx = Math.max(0, categories.indexOf(String(x)));
      if (categories.length <= 1) {
        return padLeft + plotW / 2;
      }
      if (spec.chart_type === "bar") {
        const slot = plotW / categories.length;
        return padLeft + slot * idx + slot / 2;
      }
      return padLeft + (idx / (categories.length - 1)) * plotW;
    };

    return {
      yDomain,
      isNumericX,
      xNumericDomain,
      categories,
      mapX,
      mapY,
    };
  }, [spec, plotW, plotH]);

  const barSeriesCount = Math.max(1, spec.series.length);
  const categorySlotW =
    layout.categories.length > 0 ? plotW / layout.categories.length : plotW;
  const barWidth = Math.max(8, Math.min(36, (categorySlotW * 0.72) / barSeriesCount));

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.55rem", minWidth: 0 }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: "0.5rem",
          flexWrap: "wrap",
        }}
      >
        <span
          style={{
            fontSize: "0.82rem",
            color: "var(--ink-secondary)",
            fontVariantNumeric: "tabular-nums",
          }}
        >
          {activeInfo
            ? `${activeInfo.seriesName} · ${spec.x_label}: ${activeInfo.xLabel}${spec.x_unit ? ` ${spec.x_unit}` : ""} · ${spec.y_label}: ${formatAxisTick(activeInfo.yValue)}${spec.y_unit ? ` ${spec.y_unit}` : ""}${activeInfo.note ? ` (${activeInfo.note})` : ""}`
            : "Survole ou sélectionne un point pour lire les coordonnées exactes."}
        </span>
        <button
          type="button"
          onClick={() => setShowDataTable((v) => !v)}
          style={{
            border: "1px solid var(--border-subtle)",
            background: "var(--bg-elevated)",
            color: "var(--ink-primary)",
            borderRadius: "8px",
            padding: "0.28rem 0.6rem",
            fontSize: "0.78rem",
            cursor: "pointer",
          }}
        >
          {showDataTable ? "Masquer les valeurs" : "Tableau des valeurs"}
        </button>
      </div>

      <div
        style={{
          width: "100%",
          borderRadius: "12px",
          border: "1px solid var(--border-subtle)",
          background: "var(--bg-elevated)",
          padding: "0.5rem",
          overflow: "hidden",
        }}
      >
        <svg
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-labelledby={`${titleId} ${descId}`}
          style={{ width: "100%", height: "auto", display: "block" }}
        >
          <title id={titleId}>{spec.title}</title>
          <desc id={descId}>
            Graphique {spec.chart_type} représentant {spec.y_label} en fonction de {spec.x_label}.
          </desc>

          {/* Grille horizontale Y */}
          {layout.yDomain.ticks.map((tick) => {
            const y = layout.mapY(tick);
            return (
              <g key={`y-${tick}`}>
                <line
                  x1={padLeft}
                  y1={y}
                  x2={width - padRight}
                  y2={y}
                  stroke="var(--border-subtle)"
                  strokeDasharray="3 4"
                />
                <text
                  x={padLeft - 8}
                  y={y + 4}
                  textAnchor="end"
                  fill="var(--ink-muted)"
                  fontSize="11"
                  style={{ fontVariantNumeric: "tabular-nums" }}
                >
                  {formatAxisTick(tick)}
                </text>
              </g>
            );
          })}

          {/* Axes principaux */}
          <line
            x1={padLeft}
            y1={padTop}
            x2={padLeft}
            y2={padTop + plotH}
            stroke="var(--ink-muted)"
            strokeWidth="1.25"
          />
          <line
            x1={padLeft}
            y1={padTop + plotH}
            x2={width - padRight}
            y2={padTop + plotH}
            stroke="var(--ink-muted)"
            strokeWidth="1.25"
          />

          {/* Graduations X */}
          {layout.xNumericDomain
            ? layout.xNumericDomain.ticks.map((tick) => {
                const x = layout.mapX(tick);
                return (
                  <g key={`x-num-${tick}`}>
                    <line
                      x1={x}
                      y1={padTop + plotH}
                      x2={x}
                      y2={padTop + plotH + 5}
                      stroke="var(--ink-muted)"
                    />
                    <text
                      x={x}
                      y={padTop + plotH + 18}
                      textAnchor="middle"
                      fill="var(--ink-muted)"
                      fontSize="11"
                      style={{ fontVariantNumeric: "tabular-nums" }}
                    >
                      {formatAxisTick(tick)}
                    </text>
                  </g>
                );
              })
            : layout.categories.map((cat) => {
                const x = layout.mapX(cat);
                return (
                  <text
                    key={`x-cat-${cat}`}
                    x={x}
                    y={padTop + plotH + 18}
                    textAnchor="middle"
                    fill="var(--ink-muted)"
                    fontSize="11"
                  >
                    {cat.length > 14 ? `${cat.slice(0, 12)}…` : cat}
                  </text>
                );
              })}

          {/* Libellés des axes */}
          <text
            x={padLeft + plotW / 2}
            y={height - 8}
            textAnchor="middle"
            fill="var(--ink-secondary)"
            fontSize="12"
            fontWeight="600"
          >
            {spec.x_label}
            {spec.x_unit ? ` (${spec.x_unit})` : ""}
          </text>
          <text
            x={16}
            y={padTop + plotH / 2}
            textAnchor="middle"
            fill="var(--ink-secondary)"
            fontSize="12"
            fontWeight="600"
            transform={`rotate(-90 16 ${padTop + plotH / 2})`}
          >
            {spec.y_label}
            {spec.y_unit ? ` (${spec.y_unit})` : ""}
          </text>

          {/* Séries */}
          {spec.series.map((series, sIdx) => {
            const strokeColor = COLOR_VAR_BY_TOKEN[series.color_token] ?? "var(--accent-primary)";
            if (spec.chart_type === "bar") {
              const baselineY = layout.mapY(Math.max(layout.yDomain.min, 0));
              return (
                <g key={`series-${series.name}-${sIdx}`}>
                  {series.points.map((pt, pIdx) => {
                    const centerX = layout.mapX(pt.x);
                    const groupOffset = (sIdx - (barSeriesCount - 1) / 2) * (barWidth + 3);
                    const bx = centerX + groupOffset - barWidth / 2;
                    const by = layout.mapY(pt.y);
                    const rectY = Math.min(by, baselineY);
                    const rectH = Math.max(2, Math.abs(baselineY - by));
                    return (
                      <rect
                        key={`bar-${sIdx}-${pIdx}`}
                        x={bx}
                        y={rectY}
                        width={barWidth}
                        height={rectH}
                        rx={4}
                        fill={strokeColor}
                        fillOpacity={0.85}
                        tabIndex={0}
                        onMouseEnter={() =>
                          setActiveInfo({
                            seriesName: series.name,
                            xLabel: String(pt.x),
                            yValue: pt.y,
                            note: pt.label,
                          })
                        }
                        onFocus={() =>
                          setActiveInfo({
                            seriesName: series.name,
                            xLabel: String(pt.x),
                            yValue: pt.y,
                            note: pt.label,
                          })
                        }
                      />
                    );
                  })}
                </g>
              );
            }

            const coords = series.points.map((pt) => ({
              cx: layout.mapX(pt.x),
              cy: layout.mapY(pt.y),
              pt,
            }));
            const linePath = coords
              .map((c, idx) => `${idx === 0 ? "M" : "L"} ${c.cx.toFixed(1)} ${c.cy.toFixed(1)}`)
              .join(" ");
            const firstCoord = coords[0];
            const lastCoord = coords[coords.length - 1];
            const areaPath =
              spec.chart_type === "area" && firstCoord && lastCoord && coords.length >= 2
                ? `${linePath} L ${lastCoord.cx.toFixed(1)} ${(padTop + plotH).toFixed(1)} L ${firstCoord.cx.toFixed(1)} ${(padTop + plotH).toFixed(1)} Z`
                : null;

            return (
              <g key={`series-${series.name}-${sIdx}`}>
                {areaPath && (
                  <path d={areaPath} fill={strokeColor} fillOpacity={0.16} stroke="none" />
                )}
                {spec.chart_type !== "scatter" && coords.length >= 2 && (
                  <path
                    d={linePath}
                    fill="none"
                    stroke={strokeColor}
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                )}
                {coords.map((c, pIdx) => (
                  <circle
                    key={`pt-${sIdx}-${pIdx}`}
                    cx={c.cx}
                    cy={c.cy}
                    r={spec.chart_type === "scatter" ? 5 : 4.2}
                    fill={strokeColor}
                    stroke="var(--bg-elevated)"
                    strokeWidth="1.5"
                    tabIndex={0}
                    style={{ cursor: "pointer" }}
                    onMouseEnter={() =>
                      setActiveInfo({
                        seriesName: series.name,
                        xLabel: String(c.pt.x),
                        yValue: c.pt.y,
                        note: c.pt.label,
                      })
                    }
                    onFocus={() =>
                      setActiveInfo({
                        seriesName: series.name,
                        xLabel: String(c.pt.x),
                        yValue: c.pt.y,
                        note: c.pt.label,
                      })
                    }
                  />
                ))}
              </g>
            );
          })}

          {/* Annotations repères */}
          {spec.annotations.map((ann, idx) => {
            const ax = layout.mapX(ann.x);
            const ay =
              typeof ann.y === "number" ? layout.mapY(ann.y) : padTop + 18;
            return (
              <g key={`ann-${idx}`}>
                <line
                  x1={ax}
                  y1={padTop}
                  x2={ax}
                  y2={padTop + plotH}
                  stroke="var(--accent-primary)"
                  strokeDasharray="4 3"
                  strokeOpacity={0.65}
                />
                <text
                  x={Math.min(width - padRight - 8, Math.max(padLeft + 8, ax))}
                  y={Math.max(padTop + 12, ay - 8)}
                  textAnchor="middle"
                  fill="var(--accent-primary)"
                  fontSize="11"
                  fontWeight="600"
                >
                  {ann.label}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* Légende des séries */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: "0.75rem", fontSize: "0.8rem" }}>
        {spec.series.map((series, idx) => (
          <span
            key={`leg-${series.name}-${idx}`}
            style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem", color: "var(--ink-secondary)" }}
          >
            <span
              aria-hidden="true"
              style={{
                width: "10px",
                height: "10px",
                borderRadius: "999px",
                background: COLOR_VAR_BY_TOKEN[series.color_token] ?? "var(--accent-primary)",
                display: "inline-block",
              }}
            />
            {series.name}
          </span>
        ))}
      </div>

      {showDataTable && (
        <div style={{ overflowX: "auto", border: "1px solid var(--border-subtle)", borderRadius: "10px" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.82rem" }}>
            <thead>
              <tr style={{ background: "var(--bg-panel)", textAlign: "left" }}>
                <th style={{ padding: "0.45rem 0.65rem", borderBottom: "1px solid var(--border-subtle)" }}>
                  Série
                </th>
                <th style={{ padding: "0.45rem 0.65rem", borderBottom: "1px solid var(--border-subtle)" }}>
                  {spec.x_label}
                </th>
                <th style={{ padding: "0.45rem 0.65rem", borderBottom: "1px solid var(--border-subtle)" }}>
                  {spec.y_label}
                </th>
              </tr>
            </thead>
            <tbody>
              {spec.series.flatMap((series) =>
                series.points.map((pt, idx) => (
                  <tr key={`row-${series.name}-${idx}`}>
                    <td style={{ padding: "0.38rem 0.65rem", borderBottom: "1px solid var(--border-subtle)" }}>
                      {series.name}
                    </td>
                    <td
                      style={{
                        padding: "0.38rem 0.65rem",
                        borderBottom: "1px solid var(--border-subtle)",
                        fontVariantNumeric: "tabular-nums",
                      }}
                    >
                      {String(pt.x)}
                    </td>
                    <td
                      style={{
                        padding: "0.38rem 0.65rem",
                        borderBottom: "1px solid var(--border-subtle)",
                        fontVariantNumeric: "tabular-nums",
                      }}
                    >
                      {formatAxisTick(pt.y)}
                      {spec.y_unit ? ` ${spec.y_unit}` : ""}
                    </td>
                  </tr>
                )),
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
