"use client";

import type { RefObject } from "react";
import { computeVariationLayout, parseVariationSpec } from "@/lib/diagrams/variation-engine";
import styles from "./ChatDiagramBlock.module.css";

function textFill(tone?: string): string {
  switch (tone) {
    case "accent":
      return "var(--accent-primary)";
    case "positive":
      return "var(--chroma-emerald, #15803d)";
    case "negative":
      return "var(--chroma-rose, #be123c)";
    case "secondary":
      return "var(--ink-secondary)";
    case "muted":
      return "var(--ink-muted)";
    default:
      return "var(--ink-primary)";
  }
}

export function VariationTableView({
  source,
  svgRef,
  idSuffix = "inline",
}: {
  source: string;
  svgRef?: RefObject<SVGSVGElement | null>;
  idSuffix?: string;
}) {
  const spec = parseVariationSpec(source);
  const layout = computeVariationLayout(spec);
  const arrowUpId = `var-up-${idSuffix}`;
  const arrowDownId = `var-down-${idSuffix}`;

  return (
    <div className={styles.svgFrame}>
      <svg
        ref={svgRef}
        viewBox={layout.viewBox}
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label={spec.title || (spec.mode === "avancement" ? "Tableau d'avancement" : "Tableau de variations")}
        style={{ width: `min(100%, ${Math.max(360, layout.width)}px)`, height: "auto" }}
      >
        <defs>
          <marker id={arrowUpId} markerWidth="9" markerHeight="9" refX="7" refY="3" orient="auto">
            <path d="M0,0 L8,3 L0,6 Z" fill="var(--chroma-emerald, #15803d)" />
          </marker>
          <marker id={arrowDownId} markerWidth="9" markerHeight="9" refX="7" refY="3" orient="auto">
            <path d="M0,0 L8,3 L0,6 Z" fill="var(--chroma-rose, #be123c)" />
          </marker>
        </defs>

        {layout.rects.map((r, i) => (
          <rect
            key={`rect-${i}`}
            x={r.x}
            y={r.y}
            width={r.width}
            height={r.height}
            fill={
              r.tone === "zeroBg"
                ? "var(--surface-primary, #ffffff)"
                : r.tone === "header"
                  ? "var(--surface-secondary, rgba(148,163,184,0.12))"
                  : "var(--surface-subtle, rgba(148,163,184,0.06))"
            }
          />
        ))}

        {layout.lines.map((ln, i) => (
          <line
            key={`ln-${i}`}
            x1={ln.x1}
            y1={ln.y1}
            x2={ln.x2}
            y2={ln.y2}
            stroke={
              ln.tone === "primary"
                ? "var(--ink-primary)"
                : ln.tone === "accent"
                  ? "var(--accent-primary)"
                  : "var(--border-subtle, #cbd5e1)"
            }
            strokeWidth={ln.strokeWidth ?? 1.2}
            strokeDasharray={ln.dashed ? "4 3" : undefined}
          />
        ))}

        {layout.arrows.map((ar, i) => (
          <line
            key={`ar-${i}`}
            x1={ar.x1}
            y1={ar.y1}
            x2={ar.x2}
            y2={ar.y2}
            stroke={ar.rising ? "var(--chroma-emerald, #15803d)" : "var(--chroma-rose, #be123c)"}
            strokeWidth={2}
            markerEnd={`url(#${ar.rising ? arrowUpId : arrowDownId})`}
          />
        ))}

        {layout.texts.map((t, i) => (
          <text
            key={`txt-${i}`}
            x={t.x}
            y={t.y}
            textAnchor={t.anchor ?? "middle"}
            fill={textFill(t.tone)}
            fontSize={t.fontSize ?? 13}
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
