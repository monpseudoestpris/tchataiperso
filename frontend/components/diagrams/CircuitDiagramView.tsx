"use client";

import type { RefObject } from "react";
import {
  computeCircuitLayout,
  parseCircuitSpec,
  type PlacedBlock,
  type PlacedDipole,
  type PlacedMonopole,
} from "@/lib/diagrams/circuit-engine";
import styles from "./ChatDiagramBlock.module.css";

function renderDipoleSymbol(dipole: PlacedDipole) {
  const { type, standard, state } = dipole;
  if (type === "wire") return null;

  switch (type) {
    case "resistor":
      if (standard === "ansi") {
        return (
          <path
            d="M -22 0 L -18 -7 L -11 7 L -4 -7 L 4 7 L 11 -7 L 18 7 L 22 0"
            fill="none"
            stroke="var(--ink-primary)"
            strokeWidth={2}
            strokeLinejoin="round"
          />
        );
      }
      return (
        <rect
          x={-22}
          y={-8}
          width={44}
          height={16}
          rx={1.5}
          fill="var(--bg-surface)"
          stroke="var(--ink-primary)"
          strokeWidth={2}
        />
      );

    case "fuse":
      return (
        <g>
          <rect
            x={-22}
            y={-7}
            width={44}
            height={14}
            rx={1.5}
            fill="var(--bg-surface)"
            stroke="var(--ink-primary)"
            strokeWidth={2}
          />
          <line x1={-22} y1={0} x2={22} y2={0} stroke="var(--ink-primary)" strokeWidth={1.6} />
        </g>
      );

    case "capacitor":
      return (
        <g stroke="var(--ink-primary)" strokeWidth={2.4} strokeLinecap="round">
          <line x1={-6} y1={-15} x2={-6} y2={15} />
          <line x1={6} y1={-15} x2={6} y2={15} />
        </g>
      );

    case "polarized_capacitor":
      return (
        <g>
          <line x1={-6} y1={-15} x2={-6} y2={15} stroke="var(--ink-primary)" strokeWidth={2.5} />
          <path d="M 8 -15 Q 2 0 8 15" fill="none" stroke="var(--ink-primary)" strokeWidth={2.3} />
          <text x={-14} y={-9} fill="var(--ink-primary)" fontSize={11} fontWeight={700}>
            +
          </text>
        </g>
      );

    case "inductor":
      return (
        <path
          d="M -24 0 A 6 7 0 0 1 -12 0 A 6 7 0 0 1 0 0 A 6 7 0 0 1 12 0 A 6 7 0 0 1 24 0"
          fill="none"
          stroke="var(--ink-primary)"
          strokeWidth={2}
          strokeLinecap="round"
        />
      );

    case "battery":
      return (
        <g stroke="var(--ink-primary)" strokeLinecap="round">
          <line x1={-8} y1={-15} x2={-8} y2={15} strokeWidth={2} />
          <line x1={-2} y1={-8} x2={-2} y2={8} strokeWidth={3.2} />
          <line x1={4} y1={-15} x2={4} y2={15} strokeWidth={2} />
          <line x1={10} y1={-8} x2={10} y2={8} strokeWidth={3.2} />
        </g>
      );

    case "voltage_source":
      return (
        <g>
          <circle cx={0} cy={0} r={18} fill="var(--bg-surface)" stroke="var(--ink-primary)" strokeWidth={2} />
          <line x1={-18} y1={0} x2={18} y2={0} stroke="var(--ink-primary)" strokeWidth={1.6} />
          <line x1={10} y1={-4} x2={16} y2={0} stroke="var(--ink-primary)" strokeWidth={1.6} />
          <line x1={10} y1={4} x2={16} y2={0} stroke="var(--ink-primary)" strokeWidth={1.6} />
        </g>
      );

    case "ac_source":
      return (
        <g>
          <circle cx={0} cy={0} r={18} fill="var(--bg-surface)" stroke="var(--ink-primary)" strokeWidth={2} />
          <path
            d="M -10 0 Q -5 -8 0 0 T 10 0"
            fill="none"
            stroke="var(--ink-primary)"
            strokeWidth={2}
            strokeLinecap="round"
          />
        </g>
      );

    case "current_source":
      return (
        <g>
          <circle cx={0} cy={0} r={18} fill="var(--bg-surface)" stroke="var(--ink-primary)" strokeWidth={2} />
          <line x1={0} y1={-18} x2={0} y2={18} stroke="var(--ink-primary)" strokeWidth={1.8} />
        </g>
      );

    case "lamp":
      return (
        <g>
          <circle cx={0} cy={0} r={18} fill="var(--bg-surface)" stroke="var(--ink-primary)" strokeWidth={2} />
          <line x1={-12} y1={-12} x2={12} y2={12} stroke="var(--ink-primary)" strokeWidth={1.8} />
          <line x1={-12} y1={12} x2={12} y2={-12} stroke="var(--ink-primary)" strokeWidth={1.8} />
        </g>
      );

    case "voltmeter":
    case "ammeter":
    case "ohmmeter": {
      const letter = type === "voltmeter" ? "V" : type === "ammeter" ? "A" : "Ω";
      return (
        <g>
          <circle cx={0} cy={0} r={18} fill="var(--bg-surface)" stroke="var(--ink-primary)" strokeWidth={2} />
          <text
            x={0}
            y={5}
            textAnchor="middle"
            fill="var(--ink-primary)"
            fontSize={14}
            fontWeight={700}
            fontFamily="var(--font-sans)"
            transform={`rotate(${-dipole.angleDeg})`}
          >
            {letter}
          </text>
        </g>
      );
    }

    case "switch":
      return (
        <g>
          <circle cx={-16} cy={0} r={2.8} fill="var(--bg-surface)" stroke="var(--ink-primary)" strokeWidth={2} />
          <circle cx={16} cy={0} r={2.8} fill="var(--bg-surface)" stroke="var(--ink-primary)" strokeWidth={2} />
          {state === "closed" ? (
            <line x1={-14} y1={-2} x2={14} y2={-2} stroke="var(--ink-primary)" strokeWidth={2.2} strokeLinecap="round" />
          ) : (
            <line x1={-14} y1={-2} x2={12} y2={-16} stroke="var(--ink-primary)" strokeWidth={2.2} strokeLinecap="round" />
          )}
        </g>
      );

    case "diode":
    case "led":
    case "zener":
      return (
        <g>
          <polygon
            points="-12,-11 10,0 -12,11"
            fill="var(--bg-surface)"
            stroke="var(--ink-primary)"
            strokeWidth={2}
            strokeLinejoin="round"
          />
          {type === "zener" ? (
            <path d="M 6 -12 L 10 -10 L 10 10 L 14 12" fill="none" stroke="var(--ink-primary)" strokeWidth={2.2} />
          ) : (
            <line x1={10} y1={-11} x2={10} y2={11} stroke="var(--ink-primary)" strokeWidth={2.3} />
          )}
          {type === "led" && (
            <g stroke="var(--chroma-amber)" strokeWidth={1.6} strokeLinecap="round">
              <line x1={-2} y1={-14} x2={6} y2={-22} />
              <line x1={5} y1={-10} x2={13} y2={-18} />
            </g>
          )}
        </g>
      );
  }
}

function renderMonopole(m: PlacedMonopole) {
  if (m.type === "ground") {
    return (
      <g key={m.id} transform={`translate(${m.at.x}, ${m.at.y})`} stroke="var(--ink-primary)" strokeWidth={2} strokeLinecap="round">
        <line x1={0} y1={0} x2={0} y2={14} />
        <line x1={-13} y1={14} x2={13} y2={14} />
        <line x1={-8} y1={19} x2={8} y2={19} />
        <line x1={-3.5} y1={24} x2={3.5} y2={24} />
      </g>
    );
  }
  return (
    <g key={m.id} transform={`translate(${m.at.x}, ${m.at.y})`}>
      <line x1={0} y1={0} x2={0} y2={-16} stroke="var(--ink-primary)" strokeWidth={2} />
      <line x1={-10} y1={-16} x2={10} y2={-16} stroke="var(--ink-primary)" strokeWidth={2.4} />
      <text
        x={0}
        y={-22}
        textAnchor="middle"
        fill="var(--ink-primary)"
        fontSize={11.5}
        fontWeight={700}
        fontFamily="var(--font-sans)"
      >
        {m.label || "Vcc"}
      </text>
    </g>
  );
}

function renderBlock(blk: PlacedBlock) {
  const { at, type, label } = blk;
  if (type === "opamp") {
    return (
      <g key={blk.id} transform={`translate(${at.x}, ${at.y})`}>
        <polygon
          points="-30,-28 30,0 -30,28"
          fill="var(--bg-surface)"
          stroke="var(--ink-primary)"
          strokeWidth={2}
          strokeLinejoin="round"
        />
        <line x1={-38} y1={-16} x2={-30} y2={-16} stroke="var(--ink-primary)" strokeWidth={2} />
        <line x1={-38} y1={16} x2={-30} y2={16} stroke="var(--ink-primary)" strokeWidth={2} />
        <line x1={30} y1={0} x2={38} y2={0} stroke="var(--ink-primary)" strokeWidth={2} />
        <text x={-23} y={-12} fill="var(--ink-primary)" fontSize={13} fontWeight={700}>
          −
        </text>
        <text x={-23} y={20} fill="var(--ink-primary)" fontSize={13} fontWeight={700}>
          +
        </text>
        {label && (
          <text x={0} y={-34} textAnchor="middle" fill="var(--ink-secondary)" fontSize={12} fontWeight={600}>
            {label}
          </text>
        )}
      </g>
    );
  }

  if (type === "npn" || type === "pnp") {
    return (
      <g key={blk.id} transform={`translate(${at.x}, ${at.y})`}>
        <circle cx={0} cy={0} r={22} fill="var(--bg-surface)" stroke="var(--ink-primary)" strokeWidth={1.8} />
        <line x1={-28} y1={0} x2={-6} y2={0} stroke="var(--ink-primary)" strokeWidth={2} />
        <line x1={-6} y1={-12} x2={-6} y2={12} stroke="var(--ink-primary)" strokeWidth={3} />
        <line x1={-6} y1={-6} x2={12} y2={-18} stroke="var(--ink-primary)" strokeWidth={2} />
        <line x1={12} y1={-18} x2={20} y2={-26} stroke="var(--ink-primary)" strokeWidth={2} />
        <line x1={-6} y1={6} x2={12} y2={18} stroke="var(--ink-primary)" strokeWidth={2} />
        <line x1={12} y1={18} x2={20} y2={26} stroke="var(--ink-primary)" strokeWidth={2} />
        {label && (
          <text x={-32} y={-14} textAnchor="end" fill="var(--ink-secondary)" fontSize={12} fontWeight={600}>
            {label}
          </text>
        )}
      </g>
    );
  }

  const gateText = type.toUpperCase();
  return (
    <g key={blk.id} transform={`translate(${at.x}, ${at.y})`}>
      <rect
        x={-26}
        y={-22}
        width={52}
        height={44}
        rx={type === "and" || type === "nand" ? 6 : 12}
        fill="var(--bg-surface)"
        stroke="var(--ink-primary)"
        strokeWidth={2}
      />
      {type === "not" ? (
        <line x1={-34} y1={0} x2={-26} y2={0} stroke="var(--ink-primary)" strokeWidth={2} />
      ) : (
        <>
          <line x1={-36} y1={-14} x2={-26} y2={-14} stroke="var(--ink-primary)" strokeWidth={2} />
          <line x1={-36} y1={14} x2={-26} y2={14} stroke="var(--ink-primary)" strokeWidth={2} />
        </>
      )}
      {(type === "not" || type === "nand" || type === "nor") && (
        <circle cx={29} cy={0} r={3.5} fill="var(--bg-surface)" stroke="var(--ink-primary)" strokeWidth={1.8} />
      )}
      <line x1={26} y1={0} x2={36} y2={0} stroke="var(--ink-primary)" strokeWidth={2} />
      <text
        x={0}
        y={4.5}
        textAnchor="middle"
        fill="var(--ink-primary)"
        fontSize={12}
        fontWeight={700}
        fontFamily="var(--font-mono)"
      >
        {label || gateText}
      </text>
    </g>
  );
}

export function CircuitDiagramView({
  source,
  svgRef,
  idSuffix = "inline",
}: {
  source: string;
  svgRef?: RefObject<SVGSVGElement | null>;
  idSuffix?: string;
}) {
  const spec = parseCircuitSpec(source);
  const layout = computeCircuitLayout(spec);
  const voltageMarkerId = `circuit-u-${idSuffix}`;

  return (
    <div className={styles.svgFrame}>
      <svg
        ref={svgRef}
        viewBox={layout.viewBox}
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label={spec.title || "Circuit électrique"}
        style={{ width: `min(100%, ${Math.max(320, layout.width)}px)`, height: "auto" }}
      >
        <defs>
          <marker
            id={voltageMarkerId}
            markerWidth="8"
            markerHeight="8"
            refX="7"
            refY="3"
            orient="auto"
          >
            <path d="M0,0 L7,3 L0,6 Z" fill="var(--chroma-indigo)" />
          </marker>
        </defs>

        {/* Fils de connexion */}
        <g stroke="var(--ink-primary)" strokeWidth={2} strokeLinecap="round">
          {layout.extraWires.map((w, idx) => (
            <line key={`ew-${idx}`} x1={w.x1} y1={w.y1} x2={w.x2} y2={w.y2} />
          ))}
          {layout.dipoles.flatMap((d) =>
            d.wireSegments.map((w, idx) => (
              <line key={`${d.id}-w-${idx}`} x1={w.x1} y1={w.y1} x2={w.x2} y2={w.y2} />
            )),
          )}
        </g>

        {/* Symboles des dipôles */}
        {layout.dipoles.map((d) => (
          <g key={d.id}>
            <g transform={`translate(${d.mid.x}, ${d.mid.y}) rotate(${d.angleDeg})`}>
              {renderDipoleSymbol(d)}
            </g>
            {d.label && d.labelPos && (
              <text
                x={d.labelPos.x}
                y={d.labelPos.y}
                textAnchor="middle"
                dominantBaseline="central"
                fill="var(--ink-primary)"
                fontSize={13}
                fontWeight={600}
                fontFamily="var(--font-sans)"
              >
                {d.label}
              </text>
            )}
            {d.currentArrow && (
              <g>
                <g transform={`translate(${d.currentArrow.x}, ${d.currentArrow.y}) rotate(${d.currentArrow.angleDeg})`}>
                  <path
                    d="M -6 -4.5 L 5 0 L -6 4.5"
                    fill="none"
                    stroke="var(--chroma-emerald)"
                    strokeWidth={2.2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </g>
                <text
                  x={d.currentArrow.labelPos.x}
                  y={d.currentArrow.labelPos.y}
                  textAnchor="middle"
                  dominantBaseline="central"
                  fill="var(--chroma-emerald)"
                  fontSize={12.5}
                  fontWeight={700}
                  fontFamily="var(--font-sans)"
                >
                  {d.currentArrow.label}
                </text>
              </g>
            )}
            {d.voltageArrow && (
              <g>
                <line
                  x1={d.voltageArrow.x1}
                  y1={d.voltageArrow.y1}
                  x2={d.voltageArrow.x2}
                  y2={d.voltageArrow.y2}
                  stroke="var(--chroma-indigo)"
                  strokeWidth={1.8}
                  markerEnd={`url(#${voltageMarkerId})`}
                />
                <text
                  x={d.voltageArrow.labelPos.x}
                  y={d.voltageArrow.labelPos.y}
                  textAnchor="middle"
                  dominantBaseline="central"
                  fill="var(--chroma-indigo)"
                  fontSize={12.5}
                  fontWeight={700}
                  fontFamily="var(--font-sans)"
                >
                  {d.voltageArrow.label}
                </text>
              </g>
            )}
          </g>
        ))}

        {layout.monopoles.map(renderMonopole)}
        {layout.blocks.map(renderBlock)}

        {/* Points de jonction automatiques */}
        {layout.junctions.map((j, idx) => (
          <circle key={`j-${idx}`} cx={j.x} cy={j.y} r={4} fill="var(--ink-primary)" />
        ))}

        {/* Noms explicites des nœuds */}
        {layout.nodeLabels.map((nl, idx) => (
          <text
            key={`nl-${idx}`}
            x={nl.x}
            y={nl.y}
            textAnchor="end"
            fill="var(--ink-muted)"
            fontSize={12}
            fontWeight={600}
            fontFamily="var(--font-mono)"
          >
            {nl.text}
          </text>
        ))}
      </svg>
    </div>
  );
}
