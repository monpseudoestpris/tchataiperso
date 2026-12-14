"use client";

import type { RefObject } from "react";
import { computeGeometryLayout, parseGeometrySpec } from "@/lib/diagrams/geometry-engine";
import styles from "./ChatDiagramBlock.module.css";

export function GeometryDiagramView({
  source,
  svgRef,
  idSuffix = "inline",
}: {
  source: string;
  svgRef?: RefObject<SVGSVGElement | null>;
  idSuffix?: string;
}) {
  const spec = parseGeometrySpec(source);
  const layout = computeGeometryLayout(spec, 540);
  const vecMarkerId = `geo-vec-${idSuffix}`;

  return (
    <div className={styles.svgFrame}>
      <svg
        ref={svgRef}
        viewBox={layout.viewBox}
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label={spec.title || "Figure géométrique"}
        style={{ width: `min(100%, ${Math.max(300, layout.width)}px)`, height: "auto" }}
      >
        <defs>
          <marker
            id={vecMarkerId}
            markerWidth="9"
            markerHeight="9"
            refX="8"
            refY="3"
            orient="auto"
          >
            <path d="M0,0 L8,3 L0,6 Z" fill="var(--accent-primary)" />
          </marker>
        </defs>

        {/* Grille et axes optionnels */}
        {layout.gridLines.map((gl, idx) => (
          <line
            key={`gl-${idx}`}
            x1={gl.x1}
            y1={gl.y1}
            x2={gl.x2}
            y2={gl.y2}
            stroke={gl.isAxis ? "var(--ink-muted)" : "var(--border-subtle)"}
            strokeWidth={gl.isAxis ? 1.3 : 1}
          />
        ))}

        {/* Polygones */}
        {layout.polygons.map((poly) => (
          <polygon
            key={poly.id}
            points={poly.pointsStr}
            fill={poly.fill ? "var(--chroma-indigo)" : "none"}
            fillOpacity={poly.fill ? 0.08 : 0}
            stroke="var(--ink-primary)"
            strokeWidth={2}
            strokeLinejoin="round"
            strokeDasharray={poly.dashed ? "6 4" : undefined}
          />
        ))}

        {/* Droites infinies et demi-droites clippées */}
        {layout.lines.map((ln) => (
          <g key={ln.id}>
            <line
              x1={ln.x1}
              y1={ln.y1}
              x2={ln.x2}
              y2={ln.y2}
              stroke="var(--ink-secondary)"
              strokeWidth={1.6}
              strokeDasharray={ln.dashed ? "6 4" : undefined}
            />
            {ln.label && ln.labelPos && (
              <text
                x={ln.labelPos.x}
                y={ln.labelPos.y}
                fill="var(--ink-secondary)"
                fontSize={12.5}
                fontStyle="italic"
                fontFamily="var(--font-sans)"
              >
                {ln.label}
              </text>
            )}
          </g>
        ))}

        {/* Cercles */}
        {layout.circles.map((c) => (
          <g key={c.id}>
            <circle
              cx={c.cx}
              cy={c.cy}
              r={c.r}
              fill="none"
              stroke="var(--chroma-cyan)"
              strokeWidth={1.8}
              strokeDasharray={c.dashed ? "6 4" : undefined}
            />
            {c.label && c.labelPos && (
              <text
                x={c.labelPos.x}
                y={c.labelPos.y}
                fill="var(--chroma-cyan)"
                fontSize={12.5}
                fontWeight={600}
                fontFamily="var(--font-sans)"
              >
                {c.label}
              </text>
            )}
          </g>
        ))}

        {/* Angles droits orientés */}
        {layout.rightAngles.map((ra) => (
          <path
            key={ra.id}
            d={ra.path}
            fill="none"
            stroke="var(--chroma-emerald)"
            strokeWidth={1.8}
            strokeLinejoin="miter"
          />
        ))}

        {/* Arcs d'angles codés */}
        {layout.angles.map((ang) => (
          <g key={ang.id}>
            {ang.paths.map((d, pIdx) => (
              <path
                key={`${ang.id}-a-${pIdx}`}
                d={d}
                fill="none"
                stroke="var(--chroma-indigo)"
                strokeWidth={1.8}
                strokeLinecap="round"
              />
            ))}
            {ang.label && ang.labelPos && (
              <text
                x={ang.labelPos.x}
                y={ang.labelPos.y}
                textAnchor="middle"
                dominantBaseline="central"
                fill="var(--chroma-indigo)"
                fontSize={13}
                fontWeight={600}
                fontFamily="var(--font-sans)"
              >
                {ang.label}
              </text>
            )}
          </g>
        ))}

        {/* Segments, vecteurs et codages d'égalité */}
        {layout.segments.map((seg) => (
          <g key={seg.id}>
            <line
              x1={seg.x1}
              y1={seg.y1}
              x2={seg.x2}
              y2={seg.y2}
              stroke={seg.vector ? "var(--accent-primary)" : "var(--ink-primary)"}
              strokeWidth={seg.vector ? 2.3 : 2}
              strokeDasharray={seg.dashed ? "6 4" : undefined}
              markerEnd={seg.vector ? `url(#${vecMarkerId})` : undefined}
            />
            {seg.tickMarks.map((tm, tIdx) => (
              <line
                key={`${seg.id}-t-${tIdx}`}
                x1={tm.x1}
                y1={tm.y1}
                x2={tm.x2}
                y2={tm.y2}
                stroke="var(--chroma-rose)"
                strokeWidth={2}
                strokeLinecap="round"
              />
            ))}
            {seg.label && seg.labelPos && (
              <text
                x={seg.labelPos.x}
                y={seg.labelPos.y}
                textAnchor="middle"
                dominantBaseline="central"
                fill="var(--ink-primary)"
                stroke="var(--bg-surface)"
                strokeWidth={3.5}
                paintOrder="stroke"
                fontSize={12.5}
                fontWeight={600}
                fontFamily="var(--font-sans)"
              >
                {seg.label}
              </text>
            )}
          </g>
        ))}

        {/* Sommets et lettres */}
        {layout.points.map((pt) => {
          if (pt.hidden) return null;
          return (
            <g key={pt.id}>
              <circle
                cx={pt.x}
                cy={pt.y}
                r={3.5}
                fill="var(--ink-primary)"
                stroke="var(--bg-surface)"
                strokeWidth={1.5}
              />
              <text
                x={pt.labelPos.x}
                y={pt.labelPos.y}
                textAnchor="middle"
                dominantBaseline="central"
                fill="var(--ink-primary)"
                stroke="var(--bg-surface)"
                strokeWidth={4}
                paintOrder="stroke"
                fontSize={14}
                fontWeight={700}
                fontFamily="var(--font-sans)"
              >
                {pt.label}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
