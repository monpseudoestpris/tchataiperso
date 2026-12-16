"use client";

import type { RefObject } from "react";
import { computeMechanicsLayout, parseMechanicsSpec } from "@/lib/diagrams/mechanics-engine";
import styles from "./ChatDiagramBlock.module.css";

const MARKER_COLORS = [
  ["rose", "var(--chroma-rose, #e11d48)"],
  ["indigo", "var(--chroma-indigo, #4f46e5)"],
  ["emerald", "var(--chroma-emerald, #059669)"],
  ["amber", "var(--chroma-amber, #d97706)"],
  ["cyan", "var(--chroma-cyan, #0891b2)"],
  ["muted", "var(--ink-muted)"],
] as const;

export function MechanicsDiagramView({
  source,
  svgRef,
  idSuffix = "inline",
}: {
  source: string;
  svgRef?: RefObject<SVGSVGElement | null>;
  idSuffix?: string;
}) {
  const spec = parseMechanicsSpec(source);
  const layout = computeMechanicsLayout(spec);

  return (
    <div className={styles.svgFrame}>
      <svg
        ref={svgRef}
        viewBox={layout.viewBox}
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label={spec.title || "Schéma de mécanique"}
        style={{ width: `min(100%, ${layout.width}px)`, height: "auto" }}
      >
        <defs>
          {MARKER_COLORS.map(([key, fill]) => (
            <marker
              key={key}
              id={`mech-${key}-${idSuffix}`}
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

        {layout.paths.map((p, i) => (
          <path
            key={`p-${i}`}
            d={p.d}
            fill={p.fill}
            fillOpacity={p.fillOpacity ?? 1}
            stroke={p.stroke}
            strokeWidth={p.strokeWidth}
            strokeDasharray={p.dashed ? "5 4" : undefined}
            strokeLinejoin="round"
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
            markerEnd={ln.arrow ? `url(#mech-${ln.arrow}-${idSuffix})` : undefined}
          />
        ))}

        {layout.circles.map((c, i) => (
          <circle
            key={`c-${i}`}
            cx={c.cx}
            cy={c.cy}
            r={c.r}
            fill={c.fill}
            stroke={c.stroke}
            strokeWidth={c.strokeWidth ?? 1.5}
          />
        ))}

        {layout.texts.map((t, i) => (
          <text
            key={`t-${i}`}
            x={t.x}
            y={t.y}
            textAnchor={t.anchor ?? "middle"}
            fill={t.fill}
            fontSize={t.fontSize ?? 12.5}
            fontWeight={t.bold ? 600 : 400}
            fontStyle={t.italic ? "italic" : "normal"}
            fontFamily="var(--font-sans)"
          >
            {t.text}
          </text>
        ))}
      </svg>
    </div>
  );
}
