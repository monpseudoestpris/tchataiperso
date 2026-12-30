"use client";

import { useMemo, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { buildPlotGeometry, parsePlotSpec } from "@/lib/diagrams/math-plot-engine";
import styles from "./ChatDiagramBlock.module.css";

const CURVE_PALETTE = [
  "var(--chroma-indigo)",
  "var(--chroma-rose)",
  "var(--chroma-emerald)",
  "var(--chroma-amber)",
  "var(--chroma-cyan)",
  "var(--chroma-violet)",
] as const;

function formatCoord(n: number): string {
  if (!Number.isFinite(n)) return "—";
  if (Math.abs(n) < 1e-9) return "0";
  if (Math.abs(n) >= 1000 || Math.abs(n) < 1e-3) return n.toExponential(2);
  return Number(n.toFixed(3)).toString();
}

export function MathPlotView({
  source,
  svgRef,
  idSuffix = "inline",
}: {
  source: string;
  svgRef?: RefObject<SVGSVGElement | null>;
  idSuffix?: string;
}) {
  const { spec, geom } = useMemo(() => {
    const parsed = parsePlotSpec(source);
    return { spec: parsed, geom: buildPlotGeometry(parsed, 640, 380) };
  }, [source]);

  const [hiddenCurves, setHiddenCurves] = useState<ReadonlySet<string>>(() => new Set());
  const [hoverX, setHoverX] = useState<number | null>(null);

  const clipId = `plot-clip-${idSuffix}`;
  const vecMarkerId = `plot-vec-${idSuffix}`;

  const readout = useMemo(() => {
    if (hoverX === null) return null;
    const values = geom
      .evaluateAtX(hoverX)
      .filter((item) => !hiddenCurves.has(item.id));
    return { x: hoverX, pxX: geom.toPxX(hoverX), values };
  }, [geom, hoverX, hiddenCurves]);

  function handlePointerMove(event: ReactPointerEvent<SVGSVGElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width) return;
    const svgX = ((event.clientX - rect.left) / rect.width) * geom.width;
    const minPx = geom.padLeft;
    const maxPx = geom.width - geom.padRight;
    if (svgX < minPx || svgX > maxPx) {
      setHoverX(null);
      return;
    }
    setHoverX(geom.fromPxX(svgX));
  }

  function toggleCurve(id: string) {
    setHiddenCurves((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <div className={styles.plotWrap}>
      {geom.curves.length > 0 && (
        <div className={styles.plotReadoutBar} aria-live="polite">
          {readout ? (
            <>
              <span className={styles.plotReadoutX}>x = {formatCoord(readout.x)}</span>
              {readout.values.map((v) => (
                <span key={v.id} className={styles.plotReadoutItem}>
                  <span
                    className={styles.plotDot}
                    style={{ background: CURVE_PALETTE[v.colorIndex % CURVE_PALETTE.length] }}
                  />
                  <span>
                    {v.label}: {v.y === null ? "non déf." : formatCoord(v.y)}
                  </span>
                </span>
              ))}
            </>
          ) : (
            <span className={styles.plotReadoutItem}>
              {spec.xLabel
                ? "Survolez la courbe pour lire les valeurs"
                : "Survolez la courbe pour lire les coordonnées (x, f(x))"}
            </span>
          )}
        </div>
      )}

      <div className={styles.svgFrame}>
        <svg
          ref={svgRef}
          viewBox={`0 0 ${geom.width} ${geom.height}`}
          role="img"
          aria-label={spec.title || "Courbe mathématique"}
          onPointerMove={handlePointerMove}
          onPointerLeave={() => setHoverX(null)}
          style={{ width: "100%", maxWidth: 680, height: "auto", touchAction: "pan-y" }}
        >
          <defs>
            <clipPath id={clipId}>
              <rect
                x={geom.padLeft}
                y={geom.padTop}
                width={geom.width - geom.padLeft - geom.padRight}
                height={geom.height - geom.padTop - geom.padBottom}
              />
            </clipPath>
            <marker
              id={vecMarkerId}
              markerWidth="8"
              markerHeight="8"
              refX="7"
              refY="3"
              orient="auto"
            >
              <path d="M0,0 L7,3 L0,6 Z" fill="var(--chroma-amber)" />
            </marker>
          </defs>

          {/* Grille verticale et horizontale */}
          <g stroke="var(--border-subtle)" strokeWidth={1}>
            {geom.xTicks.map((t, i) => (
              <line
                key={`gx-${i}`}
                x1={t.pos}
                y1={geom.padTop}
                x2={t.pos}
                y2={geom.height - geom.padBottom}
              />
            ))}
            {geom.yTicks.map((t, i) => (
              <line
                key={`gy-${i}`}
                x1={geom.padLeft}
                y1={t.pos}
                x2={geom.width - geom.padRight}
                y2={t.pos}
              />
            ))}
          </g>

          {/* Cadre */}
          <rect
            x={geom.padLeft}
            y={geom.padTop}
            width={geom.width - geom.padLeft - geom.padRight}
            height={geom.height - geom.padTop - geom.padBottom}
            fill="none"
            stroke="var(--border-strong)"
            strokeWidth={1}
          />

          {/* Axes X et Y */}
          {geom.xAxisY !== null && (
            <line
              x1={geom.padLeft}
              y1={geom.xAxisY}
              x2={geom.width - geom.padRight}
              y2={geom.xAxisY}
              stroke="var(--ink-secondary)"
              strokeWidth={1.4}
            />
          )}
          {geom.yAxisX !== null && (
            <line
              x1={geom.yAxisX}
              y1={geom.padTop}
              x2={geom.yAxisX}
              y2={geom.height - geom.padBottom}
              stroke="var(--ink-secondary)"
              strokeWidth={1.4}
            />
          )}

          {/* Zone tracée clippée */}
          <g clipPath={`url(#${clipId})`}>
            {geom.shadedAreas.map((area) => (
              <polygon
                key={area.id}
                points={area.polygonPoints}
                fill="var(--chroma-indigo)"
                fillOpacity={0.16}
                stroke="none"
              />
            ))}

            {geom.asymptotes.map((asym) => {
              const isVertical = Math.abs(asym.x1 - asym.x2) < 0.5;
              const isHorizontal = Math.abs(asym.y1 - asym.y2) < 0.5;
              return (
                <g key={asym.id}>
                  <line
                    x1={asym.x1}
                    y1={asym.y1}
                    x2={asym.x2}
                    y2={asym.y2}
                    stroke="var(--ink-muted)"
                    strokeWidth={1.4}
                    strokeDasharray="6 5"
                  />
                  {asym.label && (
                    <text
                      x={isVertical ? Math.min(asym.x1 + 5, geom.width - geom.padRight - 6) : geom.width - geom.padRight - 6}
                      y={isVertical ? geom.padTop + 14 : isHorizontal ? Math.max(asym.y1 - 5, geom.padTop + 12) : geom.padTop + 14}
                      textAnchor={isVertical && asym.x1 < geom.width - geom.padRight - 90 ? "start" : "end"}
                      fill="var(--ink-secondary)"
                      fontSize={10.5}
                      fontWeight={600}
                      fontFamily="var(--font-sans)"
                    >
                      {asym.label}
                    </text>
                  )}
                </g>
              );
            })}

            {geom.curves.map((curve) => {
              if (hiddenCurves.has(curve.id)) return null;
              const stroke = CURVE_PALETTE[curve.colorIndex % CURVE_PALETTE.length]!;
              return (
                <g
                  key={curve.id}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={2.4}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeDasharray={curve.dashed ? "7 5" : undefined}
                >
                  {curve.paths.map((d, pIdx) => (
                    <path key={`${curve.id}-p-${pIdx}`} d={d} />
                  ))}
                </g>
              );
            })}

            {geom.parametricPaths.map((p) => {
              const stroke = CURVE_PALETTE[p.colorIndex % CURVE_PALETTE.length]!;
              return (
                <g
                  key={p.id}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={2.4}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  {p.paths.map((d, pIdx) => (
                    <path key={`${p.id}-p-${pIdx}`} d={d} />
                  ))}
                </g>
              );
            })}

            {geom.vectors.map((vec) => (
              <g key={vec.id}>
                <line
                  x1={vec.x1}
                  y1={vec.y1}
                  x2={vec.x2}
                  y2={vec.y2}
                  stroke="var(--chroma-amber)"
                  strokeWidth={2.2}
                  markerEnd={`url(#${vecMarkerId})`}
                />
                {vec.label && (
                  <text
                    x={(vec.x1 + vec.x2) / 2 + 6}
                    y={(vec.y1 + vec.y2) / 2 - 6}
                    fill="var(--chroma-amber)"
                    fontSize={12}
                    fontWeight={600}
                    fontFamily="var(--font-sans)"
                  >
                    {vec.label}
                  </text>
                )}
              </g>
            ))}

            {geom.points.map((pt) => (
              <g key={pt.id}>
                <circle
                  cx={pt.cx}
                  cy={pt.cy}
                  r={4.2}
                  fill="var(--bg-surface)"
                  stroke="var(--accent-primary)"
                  strokeWidth={2.2}
                />
                {pt.label && (
                  <text
                    x={pt.cx + 7}
                    y={pt.cy - 7}
                    fill="var(--ink-primary)"
                    fontSize={11.5}
                    fontWeight={600}
                    fontFamily="var(--font-sans)"
                  >
                    {pt.label}
                  </text>
                )}
              </g>
            ))}

            {/* Réticule curseur */}
            {readout && (
              <g pointerEvents="none">
                <line
                  x1={readout.pxX}
                  y1={geom.padTop}
                  x2={readout.pxX}
                  y2={geom.height - geom.padBottom}
                  stroke="var(--ink-muted)"
                  strokeWidth={1}
                  strokeDasharray="3 3"
                />
                {readout.values.map((v) => {
                  if (v.y === null || v.y < geom.yDomain[0] || v.y > geom.yDomain[1]) return null;
                  return (
                    <circle
                      key={`cur-${v.id}`}
                      cx={readout.pxX}
                      cy={geom.toPxY(v.y)}
                      r={4.5}
                      fill={CURVE_PALETTE[v.colorIndex % CURVE_PALETTE.length]}
                      stroke="var(--bg-surface)"
                      strokeWidth={1.6}
                    />
                  );
                })}
              </g>
            )}
          </g>

          {/* Graduations X / Y */}
          <g fill="var(--ink-muted)" fontSize={11} fontFamily="var(--font-mono)">
            {geom.xTicks.map((t, i) => (
              <text
                key={`tx-${i}`}
                x={t.pos}
                y={geom.height - geom.padBottom + 16}
                textAnchor="middle"
              >
                {t.label}
              </text>
            ))}
            {geom.yTicks.map((t, i) => (
              <text
                key={`ty-${i}`}
                x={geom.padLeft - 7}
                y={t.pos + 4}
                textAnchor="end"
              >
                {t.label}
              </text>
            ))}
          </g>

          {spec.xLabel && (
            <text
              x={geom.padLeft + (geom.width - geom.padLeft - geom.padRight) / 2}
              y={geom.height - 10}
              textAnchor="middle"
              fill="var(--ink-secondary)"
              fontSize={12}
              fontWeight={600}
              fontFamily="var(--font-sans)"
            >
              {spec.xLabel}
            </text>
          )}
          {spec.yLabel && (
            <text
              x={16}
              y={geom.padTop + (geom.height - geom.padTop - geom.padBottom) / 2}
              textAnchor="middle"
              transform={`rotate(-90 16 ${geom.padTop + (geom.height - geom.padTop - geom.padBottom) / 2})`}
              fill="var(--ink-secondary)"
              fontSize={12}
              fontWeight={600}
              fontFamily="var(--font-sans)"
            >
              {spec.yLabel}
            </text>
          )}
        </svg>
      </div>

      {(geom.curves.length > 0 || geom.parametricPaths.length > 0) && (
        <div className={styles.plotLegend}>
          {geom.curves.map((curve) => {
            const isHidden = hiddenCurves.has(curve.id);
            return (
              <button
                key={curve.id}
                type="button"
                className={`${styles.legendPill} ${isHidden ? styles.legendPillMuted : ""}`}
                onClick={() => toggleCurve(curve.id)}
                title={isHidden ? "Afficher la courbe" : "Masquer la courbe"}
              >
                <span
                  className={styles.plotDot}
                  style={{ background: CURVE_PALETTE[curve.colorIndex % CURVE_PALETTE.length] }}
                />
                <span>{curve.label}</span>
              </button>
            );
          })}
          {geom.parametricPaths.map((p) => (
            <span key={p.id} className={styles.legendPill}>
              <span
                className={styles.plotDot}
                style={{ background: CURVE_PALETTE[p.colorIndex % CURVE_PALETTE.length] }}
              />
              <span>{p.label}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
