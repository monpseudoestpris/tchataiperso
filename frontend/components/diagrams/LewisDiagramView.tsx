"use client";

import type { RefObject } from "react";
import { computeLewisLayout, parseLewisSpec } from "@/lib/diagrams/lewis-engine";
import styles from "./ChatDiagramBlock.module.css";

function elementColor(el: string): string {
  const sym = el.replace(/[^A-Za-z]/g, "").toUpperCase();
  switch (sym) {
    case "O":
      return "var(--chroma-rose)";
    case "N":
      return "var(--chroma-indigo)";
    case "S":
    case "P":
      return "var(--chroma-amber)";
    case "F":
    case "CL":
    case "BR":
    case "I":
      return "var(--chroma-emerald)";
    case "B":
      return "var(--chroma-violet)";
    default:
      return "var(--ink-primary)";
  }
}

export function LewisDiagramView({
  source,
  svgRef,
  idSuffix = "inline",
}: {
  source: string;
  svgRef?: RefObject<SVGSVGElement | null>;
  idSuffix?: string;
}) {
  const spec = parseLewisSpec(source);
  const layout = computeLewisLayout(spec);
  const markerId = `lewis-dative-${idSuffix}`;

  return (
    <div className={styles.svgFrame}>
      <svg
        ref={svgRef}
        viewBox={layout.viewBox}
        role="img"
        aria-label={spec.title || "Schéma de Lewis"}
        style={{ width: `min(100%, ${Math.max(260, layout.width)}px)`, height: "auto" }}
      >
        <defs>
          <marker
            id={markerId}
            markerWidth="8"
            markerHeight="8"
            refX="7"
            refY="3"
            orient="auto"
          >
            <path d="M0,0 L7,3 L0,6 Z" fill="var(--ink-primary)" />
          </marker>
        </defs>

        {layout.bracketBox && (
          <g stroke="var(--ink-secondary)" strokeWidth={1.8} fill="none">
            <path
              d={`M ${layout.bracketBox.left + 8} ${layout.bracketBox.top} H ${layout.bracketBox.left} V ${layout.bracketBox.bottom} H ${layout.bracketBox.left + 8}`}
            />
            <path
              d={`M ${layout.bracketBox.right - 8} ${layout.bracketBox.top} H ${layout.bracketBox.right} V ${layout.bracketBox.bottom} H ${layout.bracketBox.right - 8}`}
            />
            <text
              x={layout.bracketBox.right + 7}
              y={layout.bracketBox.top + 12}
              fill="var(--accent-primary)"
              stroke="none"
              fontSize={13}
              fontWeight={700}
              fontFamily="var(--font-sans)"
            >
              {layout.bracketBox.chargeLabel}
            </text>
          </g>
        )}

        {layout.bonds.map((bond) => {
          if (bond.wedgePolygon) {
            return (
              <polygon
                key={bond.id}
                points={bond.wedgePolygon}
                fill="var(--ink-primary)"
              />
            );
          }
          if (bond.dashLines) {
            return (
              <g key={bond.id} stroke="var(--ink-primary)" strokeWidth={1.6} strokeLinecap="round">
                {bond.dashLines.map((seg, i) => (
                  <line key={`${bond.id}-d-${i}`} x1={seg.x1} y1={seg.y1} x2={seg.x2} y2={seg.y2} />
                ))}
              </g>
            );
          }
          if (bond.dativeArrow) {
            return (
              <line
                key={bond.id}
                x1={bond.dativeArrow.x1}
                y1={bond.dativeArrow.y1}
                x2={bond.dativeArrow.x2}
                y2={bond.dativeArrow.y2}
                stroke="var(--ink-primary)"
                strokeWidth={2}
                markerEnd={`url(#${markerId})`}
              />
            );
          }
          return (
            <g key={bond.id} stroke="var(--ink-primary)" strokeWidth={2.2} strokeLinecap="round">
              {bond.segments.map((seg, i) => (
                <line key={`${bond.id}-s-${i}`} x1={seg.x1} y1={seg.y1} x2={seg.x2} y2={seg.y2} />
              ))}
            </g>
          );
        })}

        {layout.atoms.map((atom) => {
          const color = elementColor(atom.el);
          return (
            <g key={atom.id}>
              <circle cx={atom.x} cy={atom.y} r={14} fill="var(--bg-surface)" />
              <text
                x={atom.x}
                y={atom.y + 5.5}
                textAnchor="middle"
                fill={color}
                fontSize={16}
                fontWeight={700}
                fontFamily="var(--font-sans)"
              >
                {atom.el}
              </text>

              {atom.lonePairs.map((lp, idx) =>
                lp.kind === "dots" ? (
                  <g key={`${atom.id}-lp-${idx}`} fill={color}>
                    <circle cx={lp.cx1} cy={lp.cy1} r={2.2} />
                    <circle cx={lp.cx2} cy={lp.cy2} r={2.2} />
                  </g>
                ) : (
                  <line
                    key={`${atom.id}-lp-${idx}`}
                    x1={lp.x1}
                    y1={lp.y1}
                    x2={lp.x2}
                    y2={lp.y2}
                    stroke={color}
                    strokeWidth={2.4}
                    strokeLinecap="round"
                  />
                ),
              )}

              {atom.vacancies.map((vac, idx) => (
                <rect
                  key={`${atom.id}-vac-${idx}`}
                  x={vac.cx - 7}
                  y={vac.cy - 3.5}
                  width={14}
                  height={7}
                  rx={1.5}
                  fill="var(--bg-surface)"
                  stroke="var(--chroma-amber)"
                  strokeWidth={1.7}
                  transform={`rotate(${vac.angleDeg.toFixed(1)} ${vac.cx.toFixed(1)} ${vac.cy.toFixed(1)})`}
                />
              ))}

              {atom.radicals.map((rad, idx) => (
                <circle
                  key={`${atom.id}-rad-${idx}`}
                  cx={rad.cx}
                  cy={rad.cy}
                  r={2.8}
                  fill="var(--chroma-rose)"
                />
              ))}

              {atom.formalCharge && (
                <g>
                  <circle
                    cx={atom.formalCharge.cx}
                    cy={atom.formalCharge.cy}
                    r={7.5}
                    fill="var(--bg-surface)"
                    stroke={atom.formalCharge.positive ? "var(--chroma-indigo)" : "var(--chroma-rose)"}
                    strokeWidth={1.4}
                  />
                  <text
                    x={atom.formalCharge.cx}
                    y={atom.formalCharge.cy + 3.5}
                    textAnchor="middle"
                    fill={atom.formalCharge.positive ? "var(--chroma-indigo)" : "var(--chroma-rose)"}
                    fontSize={10.5}
                    fontWeight={700}
                    fontFamily="var(--font-sans)"
                  >
                    {atom.formalCharge.label}
                  </text>
                </g>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
