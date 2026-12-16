"use client";

import type { RefObject } from "react";
import { computeGraphLayout, parseGraphSpec } from "@/lib/diagrams/graph-engine";
import styles from "./ChatDiagramBlock.module.css";

export function GraphDiagramView({
  source,
  svgRef,
  idSuffix = "inline",
}: {
  source: string;
  svgRef?: RefObject<SVGSVGElement | null>;
  idSuffix?: string;
}) {
  const spec = parseGraphSpec(source);
  const layout = computeGraphLayout(spec);
  const arrowId = `graph-arr-${idSuffix}`;
  const arrowHiId = `graph-arr-hi-${idSuffix}`;

  return (
    <div className={styles.svgFrame}>
      <svg
        ref={svgRef}
        viewBox={layout.viewBox}
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label={spec.title || "Graphe pondéré"}
        style={{ width: `min(100%, ${layout.width}px)`, height: "auto" }}
      >
        <defs>
          <marker id={arrowId} markerWidth="9" markerHeight="9" refX="7" refY="3" orient="auto">
            <path d="M0,0 L8,3 L0,6 Z" fill="var(--ink-secondary)" />
          </marker>
          <marker id={arrowHiId} markerWidth="9" markerHeight="9" refX="7" refY="3" orient="auto">
            <path d="M0,0 L8,3 L0,6 Z" fill="var(--accent-primary)" />
          </marker>
        </defs>

        {layout.edges.map((e) => (
          <g key={e.id}>
            <path
              d={e.pathD}
              fill="none"
              stroke={e.highlight ? "var(--accent-primary)" : "var(--ink-secondary)"}
              strokeWidth={e.highlight ? 2.5 : 1.7}
              markerEnd={
                e.directed
                  ? `url(#${e.highlight ? arrowHiId : arrowId})`
                  : undefined
              }
            />
            {e.weight && (
              <g>
                <rect
                  x={e.labelX - Math.max(14, e.weight.length * 4.2)}
                  y={e.labelY - 11}
                  width={Math.max(28, e.weight.length * 8.4)}
                  height={16}
                  rx={4}
                  fill="var(--surface-primary, #ffffff)"
                  fillOpacity={0.9}
                />
                <text
                  x={e.labelX}
                  y={e.labelY + 1}
                  textAnchor="middle"
                  fill={e.highlight ? "var(--accent-primary)" : "var(--ink-primary)"}
                  fontSize={12}
                  fontWeight={e.highlight ? 700 : 500}
                  fontFamily="var(--font-sans)"
                >
                  {e.weight}
                </text>
              </g>
            )}
          </g>
        ))}

        {layout.nodes.map((n) => (
          <g key={n.id}>
            <circle
              cx={n.x}
              cy={n.y}
              r={n.r}
              fill={n.highlight ? "var(--accent-primary)" : "var(--surface-primary, #ffffff)"}
              fillOpacity={n.highlight ? 0.16 : 1}
              stroke={n.highlight ? "var(--accent-primary)" : "var(--ink-primary)"}
              strokeWidth={n.highlight ? 2.5 : 1.8}
            />
            <text
              x={n.x}
              y={n.y + 4.5}
              textAnchor="middle"
              fill={n.highlight ? "var(--accent-primary)" : "var(--ink-primary)"}
              fontSize={n.label.length > 4 ? 11 : 13}
              fontWeight={600}
              fontFamily="var(--font-sans)"
            >
              {n.label}
            </text>
            {n.sublabel && (
              <text
                x={n.x}
                y={n.y + n.r + 14}
                textAnchor="middle"
                fill="var(--ink-secondary)"
                fontSize={11}
                fontFamily="var(--font-sans)"
              >
                {n.sublabel}
              </text>
            )}
          </g>
        ))}
      </svg>
    </div>
  );
}
