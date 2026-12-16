"use client";

import type { RefObject } from "react";
import { computeOpticsLayout, parseOpticsSpec } from "@/lib/diagrams/optics-engine";
import styles from "./ChatDiagramBlock.module.css";

const OPTICS_MARKERS = [
  ["amber", "var(--chroma-amber, #d97706)"],
  ["indigo", "var(--chroma-indigo, #4f46e5)"],
  ["emerald", "var(--chroma-emerald, #059669)"],
  ["rose", "var(--chroma-rose, #e11d48)"],
  ["primary", "var(--ink-primary)"],
] as const;

export function OpticsDiagramView({
  source,
  svgRef,
  idSuffix = "inline",
}: {
  source: string;
  svgRef?: RefObject<SVGSVGElement | null>;
  idSuffix?: string;
}) {
  const spec = parseOpticsSpec(source);
  const layout = computeOpticsLayout(spec);

  return (
    <div className={styles.svgFrame} style={{ flexDirection: "column", gap: 4 }}>
      <svg
        ref={svgRef}
        viewBox={layout.viewBox}
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label={spec.title || "Schéma d'optique géométrique"}
        style={{ width: `min(100%, ${layout.width}px)`, height: "auto" }}
      >
        <defs>
          {OPTICS_MARKERS.map(([key, fill]) => (
            <marker
              key={key}
              id={`opt-${key}-${idSuffix}`}
              markerWidth="9"
              markerHeight="9"
              refX="7"
              refY="3"
              orient="auto"
            >
              <path d="M0,0 L8,3 L0,6 Z" fill={fill} />
            </marker>
          ))}
        </defs>

        {layout.rects.map((r, i) => (
          <rect key={`r-${i}`} x={r.x} y={r.y} width={r.width} height={r.height} fill={r.fill} fillOpacity={r.opacity} />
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
            markerEnd={ln.arrow ? `url(#opt-${ln.arrow}-${idSuffix})` : undefined}
          />
        ))}

        {layout.points.map((pt, i) => (
          <circle key={`p-${i}`} cx={pt.cx} cy={pt.cy} r={pt.r} fill={pt.fill} />
        ))}

        {layout.texts.map((t, i) => (
          <text
            key={`t-${i}`}
            x={t.x}
            y={t.y}
            textAnchor={t.anchor ?? "middle"}
            fill={t.fill}
            fontSize={t.fontSize ?? 12}
            fontWeight={t.bold ? 600 : 400}
            fontStyle={t.italic ? "italic" : "normal"}
            fontFamily="var(--font-sans)"
          >
            {t.text}
          </text>
        ))}
      </svg>
      {layout.summary && (
        <div style={{ fontSize: "0.75rem", color: "var(--ink-secondary)", fontVariantNumeric: "tabular-nums" }}>
          {layout.summary}
        </div>
      )}
    </div>
  );
}
