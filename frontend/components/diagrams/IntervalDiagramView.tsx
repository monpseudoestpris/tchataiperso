"use client";

import type { RefObject } from "react";
import { computeIntervalLayout, parseIntervalSpec } from "@/lib/diagrams/interval-engine";
import styles from "./ChatDiagramBlock.module.css";

export function IntervalDiagramView({
  source,
  svgRef,
  idSuffix = "inline",
}: {
  source: string;
  svgRef?: RefObject<SVGSVGElement | null>;
  idSuffix?: string;
}) {
  const spec = parseIntervalSpec(source);
  const layout = computeIntervalLayout(spec);
  const axisArrowId = `int-ax-${idSuffix}`;

  return (
    <div className={styles.svgFrame} style={{ flexDirection: "column", gap: 6 }}>
      <svg
        ref={svgRef}
        viewBox={layout.viewBox}
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label={spec.title || "Représentation d'intervalles sur la droite réelle"}
        style={{ width: `min(100%, ${layout.width}px)`, height: "auto" }}
      >
        <defs>
          <marker id={axisArrowId} markerWidth="8" markerHeight="8" refX="7" refY="3" orient="auto">
            <path d="M0,0 L8,3 L0,6 Z" fill="var(--ink-primary)" />
          </marker>
        </defs>

        {/* Lignes verticales de projection vers l'axe pour chaque borne */}
        {layout.rows.map((row, rIdx) =>
          row.brackets.map((br, bIdx) => (
            <line
              key={`proj-${rIdx}-${bIdx}`}
              x1={br.x}
              y1={br.y + 8}
              x2={br.x}
              y2={layout.axisY}
              stroke="var(--border-subtle, #cbd5e1)"
              strokeWidth={1}
              strokeDasharray="3 3"
            />
          )),
        )}

        {/* Intervalles */}
        {layout.rows.map((row, rIdx) => (
          <g key={`row-${rIdx}`}>
            <text
              x={layout.axisX1 - 12}
              y={row.y + 4}
              textAnchor="end"
              fill={row.color}
              fontSize={12.5}
              fontWeight={700}
              fontFamily="var(--font-sans)"
            >
              {row.label}
            </text>
            {row.segments.map((seg, sIdx) => (
              <g key={`seg-${rIdx}-${sIdx}`}>
                <line
                  x1={seg.x1}
                  y1={row.y}
                  x2={seg.x2}
                  y2={row.y}
                  stroke={seg.color}
                  strokeWidth={4.5}
                  strokeLinecap="butt"
                />
                {seg.arrowLeft && (
                  <path
                    d={`M ${seg.x1 + 8} ${row.y - 5} L ${seg.x1 - 2} ${row.y} L ${seg.x1 + 8} ${row.y + 5}`}
                    fill="none"
                    stroke={seg.color}
                    strokeWidth={2.2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                )}
                {seg.arrowRight && (
                  <path
                    d={`M ${seg.x2 - 8} ${row.y - 5} L ${seg.x2 + 2} ${row.y} L ${seg.x2 - 8} ${row.y + 5}`}
                    fill="none"
                    stroke={seg.color}
                    strokeWidth={2.2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                )}
              </g>
            ))}

            {/* Crochets français `[` et `]` */}
            {row.brackets.map((br, bIdx) => {
              const arm = 6 * br.armsDir;
              const h = 9;
              return (
                <path
                  key={`br-${rIdx}-${bIdx}`}
                  d={`M ${br.x + arm} ${br.y - h} L ${br.x} ${br.y - h} L ${br.x} ${br.y + h} L ${br.x + arm} ${br.y + h}`}
                  fill="none"
                  stroke={br.color}
                  strokeWidth={2.4}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              );
            })}
          </g>
        ))}

        {/* Axe réel R */}
        <line
          x1={layout.axisX1}
          y1={layout.axisY}
          x2={layout.axisX2}
          y2={layout.axisY}
          stroke="var(--ink-primary)"
          strokeWidth={1.6}
          markerEnd={`url(#${axisArrowId})`}
        />
        <text
          x={layout.axisX2 + 12}
          y={layout.axisY + 4}
          fill="var(--ink-primary)"
          fontSize={12.5}
          fontWeight={700}
          fontFamily="var(--font-sans)"
        >
          ℝ
        </text>

        {/* Graduations */}
        {layout.ticks.map((tk, i) => (
          <g key={`tk-${i}`}>
            <line
              x1={tk.x}
              y1={layout.axisY - (tk.isZero ? 6 : 4)}
              x2={tk.x}
              y2={layout.axisY + (tk.isZero ? 6 : 4)}
              stroke="var(--ink-primary)"
              strokeWidth={tk.isZero ? 1.8 : 1.2}
            />
            <text
              x={tk.x}
              y={layout.axisY + 20}
              textAnchor="middle"
              fill={tk.isZero ? "var(--ink-primary)" : "var(--ink-secondary)"}
              fontSize={11.5}
              fontWeight={tk.isZero ? 700 : 400}
              fontFamily="var(--font-sans)"
            >
              {tk.label}
            </text>
          </g>
        ))}
      </svg>

      {layout.summaryLines.length > 0 && (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 2,
            fontSize: "0.78rem",
            color: "var(--ink-secondary)",
            fontVariantNumeric: "tabular-nums",
            textAlign: "center",
          }}
        >
          {layout.summaryLines.map((line, i) => (
            <div key={`sum-${i}`}>{line}</div>
          ))}
        </div>
      )}
    </div>
  );
}
