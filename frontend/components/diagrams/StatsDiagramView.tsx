"use client";

import type { RefObject } from "react";
import { computeStatsLayout, parseStatsSpec } from "@/lib/diagrams/stats-engine";
import styles from "./ChatDiagramBlock.module.css";

export function StatsDiagramView({
  source,
  svgRef,
}: {
  source: string;
  svgRef?: RefObject<SVGSVGElement | null>;
}) {
  const spec = parseStatsSpec(source);
  const layout = computeStatsLayout(spec);

  return (
    <div className={styles.svgFrame} style={{ flexDirection: "column", gap: 4 }}>
      <svg
        ref={svgRef}
        viewBox={layout.viewBox}
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label={spec.title || "Graphique statistique"}
        style={{ width: `min(100%, ${layout.width}px)`, height: "auto" }}
      >
        {layout.rects.map((r, i) => (
          <rect
            key={`r-${i}`}
            x={r.x}
            y={r.y}
            width={r.width}
            height={r.height}
            fill={r.fill}
            fillOpacity={r.opacity}
            stroke={r.stroke}
            strokeWidth={r.stroke ? 1.8 : 0}
            rx={2}
          />
        ))}

        {layout.paths.map((p, i) => (
          <path
            key={`p-${i}`}
            d={p.d}
            fill={p.fill}
            fillOpacity={p.fillOpacity ?? 1}
            stroke={p.stroke}
            strokeWidth={p.strokeWidth}
          />
        ))}

        {layout.lines.map((ln, i) => (
          <line
            key={`l-${i}`}
            x1={ln.x1}
            y1={ln.y1}
            x2={ln.x2}
            y2={ln.y2}
            stroke={ln.stroke}
            strokeWidth={ln.strokeWidth}
            strokeDasharray={ln.dashed ? "5 4" : undefined}
          />
        ))}

        {layout.circles.map((c, i) => (
          <circle key={`c-${i}`} cx={c.cx} cy={c.cy} r={c.r} fill={c.fill} />
        ))}

        {layout.texts.map((t, i) => (
          <text
            key={`t-${i}`}
            x={t.x}
            y={t.y}
            textAnchor={t.anchor ?? "middle"}
            fill={t.fill}
            fontSize={t.fontSize ?? 11.5}
            fontWeight={t.bold ? 600 : 400}
            fontFamily="var(--font-sans)"
          >
            {t.text}
          </text>
        ))}
      </svg>
      {layout.subtitle && (
        <div style={{ fontSize: "0.75rem", color: "var(--ink-secondary)", fontVariantNumeric: "tabular-nums" }}>
          {layout.subtitle}
        </div>
      )}
    </div>
  );
}
