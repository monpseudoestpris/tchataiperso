"use client";

import type {
  HoldingReportItem,
  HoldingsReportResponse,
  ThematicFivePillars,
  ThematicPillarLevel,
} from "@/lib/finance-thematic-api";

import styles from "./finance-thematic-reports-panel.module.css";

const FREQ_LABELS: Record<string, string> = {
  M: "Mensuel (12x/an)",
  T: "Trimestriel (4x/an)",
  S: "Semestriel (2x/an)",
  A: "Annuel (1x/an)",
};

export function DividendFreqBadge({ code }: { code: string }) {
  if (!code) return <span className={styles.muted}>—</span>;
  return (
    <span className={styles.freqBadge} title={FREQ_LABELS[code] || code}>
      {code}
    </span>
  );
}

export function CreditGradeBadge({ grade, outlook }: { grade: string; outlook?: string }) {
  if (!grade || grade === "—") return <span className={styles.muted}>—</span>;
  const cls =
    grade.startsWith("AA") || grade === "A" || grade === "A-"
      ? styles.creditHigh
      : grade.startsWith("BBB")
        ? styles.creditMid
        : styles.creditLow;
  return (
    <span
      className={`${styles.creditBadge} ${cls}`}
      title={`Note de solidité crédit synthétique estimée (${grade}${outlook && outlook !== "—" ? ` · ${outlook}` : ""})`}
    >
      {grade}
    </span>
  );
}

export function Range52wBar({
  posPct,
  distLowPct,
  distHighPct,
}: {
  posPct: number | null | undefined;
  distLowPct?: number | null;
  distHighPct?: number | null;
}) {
  if (posPct == null || !Number.isFinite(posPct)) {
    return <span className={styles.muted}>—</span>;
  }
  const clamped = Math.max(2, Math.min(98, posPct));
  const title = `Position 52 sem. : ${Math.round(posPct)}%${
    distLowPct != null ? ` (+${distLowPct.toFixed(0)}% vs bas)` : ""
  }${distHighPct != null ? ` (${distHighPct.toFixed(0)}% vs haut)` : ""}`;
  return (
    <div className={styles.rangeWrap} title={title} aria-label={title}>
      <div className={styles.rangeTrack}>
        <span className={styles.rangeMarker} style={{ left: `${clamped}%` }} />
      </div>
    </div>
  );
}

function pillarCls(lvl: ThematicPillarLevel): string {
  if (lvl === "strong") return styles.pillarStrong;
  if (lvl === "moderate") return styles.pillarModerate;
  if (lvl === "weak") return styles.pillarWeak;
  return styles.pillarNeutral;
}

function pillarLabel(lvl: ThematicPillarLevel): string {
  if (lvl === "strong") return "Solide";
  if (lvl === "moderate") return "Intermédiaire";
  if (lvl === "weak") return "Vigilance";
  return "N/D";
}

export function FivePillarsStrip({ pillars }: { pillars: ThematicFivePillars }) {
  const entries: Array<{ id: string; short: string; label: string; level: ThematicPillarLevel }> = [
    { id: "bm", short: "M", label: "Modèle d'affaires", level: pillars.business_model },
    { id: "sec", short: "S", label: "Secteur / Croissance", level: pillars.sector },
    { id: "comp", short: "C", label: "Position compétitive", level: pillars.competitive },
    { id: "lev", short: "L", label: "Levier financier", level: pillars.leverage },
    { id: "gov", short: "G", label: "Gouvernance / Dividende", level: pillars.governance },
  ];
  return (
    <div className={styles.pillarsStrip}>
      {entries.map(e => (
        <span
          key={e.id}
          className={`${styles.pillarDot} ${pillarCls(e.level)}`}
          title={`${e.label} : ${pillarLabel(e.level)}`}
        >
          {e.short}
        </span>
      ))}
    </div>
  );
}

export function HoldingsEfficiencyMatrix({
  items,
  benchmark,
  onSelectSymbol,
}: {
  items: readonly HoldingReportItem[];
  benchmark: HoldingsReportResponse["benchmark"];
  onSelectSymbol: (symbol: string) => void;
}) {
  const plotted = items.filter(
    it => it.cagr_3y_pct != null && it.ulcer_index_pct != null,
  );
  if (plotted.length < 2) {
    return (
      <div className={styles.matrixEmpty}>
        Historique EOD insuffisant (min. 2 holdings avec barres 1–3 ans) pour tracer la matrice rendement / risque.
      </div>
    );
  }

  const w = 640;
  const h = 270;
  const padL = 46;
  const padR = 20;
  const padT = 18;
  const padB = 34;

  const xs = plotted.map(p => p.ulcer_index_pct as number);
  const ys = plotted.map(p => p.cagr_3y_pct as number);
  if (benchmark.ulcer_index_pct != null) xs.push(benchmark.ulcer_index_pct);
  if (benchmark.cagr_3y_pct != null) ys.push(benchmark.cagr_3y_pct);

  const minX = Math.max(0, Math.min(...xs) - 2);
  const maxX = Math.max(...xs) + 2;
  const minY = Math.min(...ys) - 3;
  const maxY = Math.max(...ys) + 3;

  const toX = (v: number) => padL + ((v - minX) / Math.max(1e-6, maxX - minX)) * (w - padL - padR);
  const toY = (v: number) => h - padB - ((v - minY) / Math.max(1e-6, maxY - minY)) * (h - padT - padB);

  const bx = benchmark.ulcer_index_pct != null ? toX(benchmark.ulcer_index_pct) : null;
  const by = benchmark.cagr_3y_pct != null ? toY(benchmark.cagr_3y_pct) : null;

  return (
    <div className={styles.matrixCard}>
      <div className={styles.matrixHeader}>
        <strong>Matrice de positionnement vs {benchmark.label}</strong>
        <span className={styles.matrixLegend}>
          Axe X : Indice d&apos;Ulcer (plus bas = moins stressant) · Axe Y : Rendement annualisé (%)
        </span>
      </div>
      <svg
        viewBox={`0 0 ${w} ${h}`}
        className={styles.matrixSvg}
        role="img"
        aria-label={`Matrice de positionnement Holdings vs ${benchmark.label}`}
      >
        <rect x={padL} y={padT} width={w - padL - padR} height={h - padT - padB} className={styles.matrixPlotBg} />
        {bx != null && (
          <line x1={bx} y1={padT} x2={bx} y2={h - padB} className={styles.matrixBenchLine} />
        )}
        {by != null && (
          <line x1={padL} y1={by} x2={w - padR} y2={by} className={styles.matrixBenchLine} />
        )}
        {bx != null && by != null && (
          <g>
            <circle cx={bx} cy={by} r={5} className={styles.matrixBenchDot} />
            <text x={bx + 7} y={by - 5} className={styles.matrixBenchLabel}>
              {benchmark.label}
            </text>
          </g>
        )}
        {plotted.slice(0, 60).map(it => {
          const cx = toX(it.ulcer_index_pct as number);
          const cy = toY(it.cagr_3y_pct as number);
          const dotCls =
            it.vs_world_quadrant === "leader"
              ? styles.matrixDotLeader
              : it.vs_world_quadrant === "dynamic"
                ? styles.matrixDotDynamic
                : it.vs_world_quadrant === "defensive"
                  ? styles.matrixDotDefensive
                  : styles.matrixDotLagging;
          const shortSym = (it.eod_ticker || it.symbol).split(".")[0];
          return (
            <g
              key={it.eod_ticker}
              className={styles.matrixPointGroup}
              onClick={() => onSelectSymbol(it.eod_ticker || it.symbol)}
            >
              <title>
                {`${it.name} (${it.eod_ticker}) — CAGR: ${it.cagr_3y_pct?.toFixed(1)}% · Ulcer: ${it.ulcer_index_pct?.toFixed(1)}% · Sortino: ${it.sortino_ratio ?? "—"}`}
              </title>
              <circle cx={cx} cy={cy} r={4.5} className={dotCls} />
              <text x={cx + 6} y={cy + 3} className={styles.matrixPointLabel}>
                {shortSym}
              </text>
            </g>
          );
        })}
        <text x={padL} y={h - 8} className={styles.matrixAxisLabel}>
          Ulcer {minX.toFixed(0)}% (risque faible) → {maxX.toFixed(0)}%
        </text>
        <text x={padL} y={12} className={styles.matrixAxisLabel}>
          Rendement {maxY.toFixed(0)}% / an
        </text>
      </svg>
    </div>
  );
}
