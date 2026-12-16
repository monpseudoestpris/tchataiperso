"use client";

import { useMemo, useRef, useState, type PointerEvent, type RefObject } from "react";
import { computeGeo3dLayout, parseGeo3dSpec } from "@/lib/diagrams/geo3d-engine";
import styles from "./ChatDiagramBlock.module.css";

function faceFillColor(fill: string): string {
  switch (fill) {
    case "emerald":
      return "var(--chroma-emerald, #10b981)";
    case "amber":
      return "var(--chroma-amber, #f59e0b)";
    case "rose":
      return "var(--chroma-rose, #f43f5e)";
    default:
      return "var(--chroma-indigo, #6366f1)";
  }
}

export function Geo3dDiagramView({
  source,
  svgRef,
  idSuffix = "inline",
}: {
  source: string;
  svgRef?: RefObject<SVGSVGElement | null>;
  idSuffix?: string;
}) {
  const spec = useMemo(() => parseGeo3dSpec(source), [source]);
  const [angles, setAngles] = useState<{ yaw: number; pitch: number }>(() => ({
    yaw: spec.yawDeg,
    pitch: spec.pitchDeg,
  }));
  const dragRef = useRef<{ x: number; y: number; yaw: number; pitch: number } | null>(null);

  const layout = useMemo(
    () => computeGeo3dLayout(spec, angles.yaw, angles.pitch),
    [spec, angles.yaw, angles.pitch],
  );

  const onPointerDown = (e: PointerEvent<SVGSVGElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { x: e.clientX, y: e.clientY, yaw: angles.yaw, pitch: angles.pitch };
  };

  const onPointerMove = (e: PointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    setAngles({
      yaw: drag.yaw + dx * 0.6,
      pitch: Math.max(-80, Math.min(80, drag.pitch + dy * 0.5)),
    });
  };

  const onPointerUp = () => {
    dragRef.current = null;
  };

  const vecAccentId = `g3d-vec-${idSuffix}`;
  const axisArrowId = `g3d-ax-${idSuffix}`;

  return (
    <div className={styles.svgFrame} style={{ flexDirection: "column", gap: 6 }}>
      <svg
        ref={svgRef}
        viewBox={layout.viewBox}
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label={spec.title || "Figure géométrique 3D interactive"}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        style={{
          width: `min(100%, ${layout.width}px)`,
          height: "auto",
          cursor: "grab",
          touchAction: "none",
          userSelect: "none",
        }}
      >
        <defs>
          <marker id={vecAccentId} markerWidth="9" markerHeight="9" refX="7" refY="3" orient="auto">
            <path d="M0,0 L8,3 L0,6 Z" fill="var(--accent-primary)" />
          </marker>
          <marker id={axisArrowId} markerWidth="7" markerHeight="7" refX="6" refY="2.5" orient="auto">
            <path d="M0,0 L6,2.5 L0,5 Z" fill="var(--ink-muted)" />
          </marker>
        </defs>

        {/* Axes 3D */}
        {layout.axesEdges.map((ax, i) => (
          <g key={`ax-${i}`}>
            <line
              x1={ax.x1}
              y1={ax.y1}
              x2={ax.x2}
              y2={ax.y2}
              stroke="var(--ink-muted)"
              strokeWidth={1.2}
              strokeDasharray="3 3"
              markerEnd={`url(#${axisArrowId})`}
            />
            <text
              x={ax.x2 + 8}
              y={ax.y2 + 4}
              fill="var(--ink-muted)"
              fontSize={12}
              fontStyle="italic"
              fontFamily="var(--font-sans)"
            >
              {ax.label}
            </text>
          </g>
        ))}

        {/* Faces / sections planes */}
        {layout.faces.map((f, i) => (
          <polygon
            key={`face-${i}`}
            points={f.pointsStr}
            fill={faceFillColor(f.fill)}
            fillOpacity={f.opacity}
            stroke="none"
          />
        ))}

        {/* Arêtes */}
        {layout.edges.map((e, i) => (
          <g key={`edge-${i}`}>
            <line
              x1={e.x1}
              y1={e.y1}
              x2={e.x2}
              y2={e.y2}
              stroke={
                e.color === "accent"
                  ? "var(--accent-primary)"
                  : e.color === "secondary"
                    ? "var(--ink-secondary)"
                    : "var(--ink-primary)"
              }
              strokeWidth={e.dashed ? 1.4 : 2}
              strokeDasharray={e.dashed ? "5 4" : undefined}
              strokeOpacity={e.dashed ? 0.65 : 1}
            />
            {e.label && (
              <text
                x={(e.x1 + e.x2) / 2 + 6}
                y={(e.y1 + e.y2) / 2 - 4}
                fill="var(--ink-secondary)"
                fontSize={11.5}
                fontFamily="var(--font-sans)"
              >
                {e.label}
              </text>
            )}
          </g>
        ))}

        {/* Vecteurs 3D */}
        {layout.vectors.map((v, i) => (
          <g key={`vec-${i}`}>
            <line
              x1={v.x1}
              y1={v.y1}
              x2={v.x2}
              y2={v.y2}
              stroke="var(--accent-primary)"
              strokeWidth={2.4}
              markerEnd={`url(#${vecAccentId})`}
            />
            {v.label && (
              <text
                x={(v.x1 + v.x2) / 2 + 8}
                y={(v.y1 + v.y2) / 2 - 6}
                fill="var(--accent-primary)"
                fontSize={12.5}
                fontWeight={600}
                fontFamily="var(--font-sans)"
              >
                {v.label}
              </text>
            )}
          </g>
        ))}

        {/* Sommets / Points */}
        {layout.points.map((pt) => (
          <g key={pt.id}>
            <circle cx={pt.x} cy={pt.y} r={3.5} fill="var(--ink-primary)" />
            <text
              x={pt.x + 7}
              y={pt.y - 6}
              fill="var(--ink-primary)"
              fontSize={12.5}
              fontWeight={600}
              fontFamily="var(--font-sans)"
            >
              {pt.label}
            </text>
          </g>
        ))}
      </svg>
      <div style={{ fontSize: "0.72rem", color: "var(--ink-muted)", display: "flex", gap: 10, alignItems: "center" }}>
        <span>Glisser pour pivoter la vue 3D</span>
        <button
          type="button"
          onClick={() => setAngles({ yaw: spec.yawDeg, pitch: spec.pitchDeg })}
          style={{
            border: "1px solid var(--border-subtle)",
            background: "transparent",
            borderRadius: 6,
            padding: "1px 7px",
            fontSize: "0.7rem",
            color: "var(--ink-secondary)",
            cursor: "pointer",
          }}
        >
          Réinitialiser
        </button>
      </div>
    </div>
  );
}
