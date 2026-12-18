"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, LoaderCircle } from "lucide-react";

import {
  fetchFinanceAnnualHistory,
  fetchFinanceDossier,
  type AnnualComputedHistoryResponse,
  type DossierMetricRow,
  type FinancialDossier,
} from "@/lib/api";
import { useOfflineMode } from "@/lib/offline-mode";

import styles from "./finance-metrics-explorer.module.css";

type MetricMatrixRow = {
  id: string;
  label: string;
  unitLabel: string;
  format: string;
  values: (number | null)[];
};

type MetricCategory = {
  id: string;
  label: string;
  years: string[];
  rows: MetricMatrixRow[];
};

type Props = {
  symbol: string;
  dossier?: FinancialDossier | null;
  annualHistory?: AnnualComputedHistoryResponse | null;
  externalSearchQuery?: string;
};

const SCORE_LABELS: Record<string, { label: string; unit: string }> = {
  uncle_stock_score: { label: "Uncle Stock Score", unit: "score %" },
  quality_score: { label: "Quality Score", unit: "score %" },
  value_score: { label: "Value Score", unit: "score %" },
  financial_health_score: { label: "Financial Health", unit: "score %" },
  piotroski_f: { label: "Piotroski F-Score", unit: "/ 9" },
  altman_z: { label: "Altman Z-Score", unit: "ratio" },
  ohlson_o: { label: "Ohlson O-Score", unit: "score" },
  beneish_m: { label: "Beneish M-Score", unit: "score" },
  dechow_f: { label: "Dechow F-Score", unit: "score" },
  montier_c: { label: "Montier C-Score", unit: "/ 6" },
  mohanram_g: { label: "Mohanram G-Score", unit: "/ 8" },
  levermann: { label: "Levermann Score", unit: "score" },
  greenblatt: { label: "Greenblatt Score", unit: "score %" },
  erp5: { label: "ERP5 Score", unit: "score %" },
  slater: { label: "Slater Score", unit: "score %" },
  vc3: { label: "O'Shaughnessy VC3", unit: "score %" },
  pim_van_vliet: { label: "Pim Van Vliet", unit: "score %" },
};

const INTRINSIC_LABELS: Record<string, string> = {
  iv_corrected: "Valeur Intrinsèque (Corrigée)",
  iv_unclestock: "Valeur Intrinsèque (Uncle Stock)",
  mos_corrected_pct: "Marge de Sécurité (Corrigée %)",
  mos_unclestock_pct: "Marge de Sécurité (Uncle Stock %)",
  dcf_fcf: "DCF Free Cash-Flow",
  buffett: "Méthode Buffett",
  residual_income: "Residual Income",
  graham_formula: "Formule de Graham",
  graham_number: "Nombre de Graham",
  epv: "Earnings Power Value (EPV)",
  lynch: "Peter Lynch GARP",
  value_driver: "Value Driver",
};

function formatMatrixVal(val: number | null, fmt: string): string {
  if (val === null || !Number.isFinite(val)) return "—";
  if (fmt === "pct" || fmt === "percent" || fmt === "score %") {
    return `${val.toFixed(1)}%`;
  }
  if (fmt === "ratio" || fmt === "x" || fmt === "multiple") {
    return `${val.toFixed(2)}`;
  }
  if (fmt === "money" || fmt === "currency" || fmt === "amount") {
    const abs = Math.abs(val);
    if (abs >= 1e9) return `${(val / 1e9).toFixed(2)} Md`;
    if (abs >= 1e6) return `${(val / 1e6).toFixed(1)} M`;
    if (abs >= 1e3) return `${(val / 1e3).toFixed(1)} k`;
    return val.toFixed(2);
  }
  return val.toFixed(2);
}

function toneForMatrixVal(val: number | null, fmt: string, id: string): string {
  if (val === null || !Number.isFinite(val)) return styles.valNeutral;
  const lowId = id.toLowerCase();
  if (
    lowId.includes("mos") ||
    lowId.includes("growth") ||
    lowId.includes("cagr") ||
    lowId.includes("margin") ||
    lowId.includes("roic") ||
    lowId.includes("roe")
  ) {
    if (val >= 12) return styles.valGood;
    if (val < 0) return styles.valBad;
    return styles.valNeutral;
  }
  if (fmt === "score %") {
    if (val >= 65) return styles.valGood;
    if (val <= 35) return styles.valBad;
    return styles.valNeutral;
  }
  if (lowId.includes("piotroski")) {
    if (val >= 7) return styles.valGood;
    if (val <= 4) return styles.valBad;
  }
  return styles.valNeutral;
}

function convertDossierRows(rows: DossierMetricRow[] | undefined): MetricMatrixRow[] {
  if (!rows || rows.length === 0) return [];
  return rows.map((r, idx) => {
    const { key: rowId, label, format, values } = r;
    return {
      id: rowId || `row-${idx}`,
      label: label || rowId || `Métrique ${idx + 1}`,
      unitLabel: format === "pct" ? "%" : format === "ratio" ? "ratio" : format === "money" ? "montant" : format || "val",
      format: format || "num",
      values: values || [],
    };
  });
}

function InlineSparkline({ years, values, format }: { years: string[]; values: (number | null)[]; format: string }) {
  const valid = values.filter((v): v is number => v !== null && Number.isFinite(v));
  if (valid.length < 2) {
    return <span className={styles.sparkMeta}>Historique insuffisant pour tracer la courbe.</span>;
  }
  const minV = Math.min(...valid);
  const maxV = Math.max(...valid);
  const span = maxV - minV || 1;
  const w = 280;
  const h = 46;
  const pts: string[] = [];
  values.forEach((v, idx) => {
    if (v === null || !Number.isFinite(v)) return;
    const x = values.length <= 1 ? w / 2 : 8 + (idx / (values.length - 1)) * (w - 16);
    const y = h - 6 - ((v - minV) / span) * (h - 12);
    pts.push(`${pts.length === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`);
  });
  const firstVal = valid[0];
  const lastVal = valid[valid.length - 1];
  const delta = lastVal - firstVal;
  return (
    <div className={styles.sparkWrap}>
      <svg viewBox={`0 0 ${w} ${h}`} className={styles.sparkSvg} role="img" aria-label="Évolution historique">
        <path d={pts.join(" ")} fill="none" stroke={delta >= 0 ? "#10b981" : "#ef4444"} strokeWidth={2} />
      </svg>
      <div className={styles.sparkMeta}>
        <div>
          Période : <strong>{years[0]} → {years[years.length - 1]}</strong>
        </div>
        <div>
          Min : <strong>{formatMatrixVal(minV, format)}</strong> · Max :{" "}
          <strong>{formatMatrixVal(maxV, format)}</strong> · Dernier :{" "}
          <strong>{formatMatrixVal(lastVal, format)}</strong>
        </div>
      </div>
    </div>
  );
}

export function FinanceMetricsExplorer({
  symbol,
  dossier: propDossier,
  annualHistory: propHistory,
  externalSearchQuery = "",
}: Props) {
  const { isOffline } = useOfflineMode();
  const [fetchedDossier, setFetchedDossier] = useState<FinancialDossier | null>(null);
  const [fetchedHistory, setFetchedHistory] = useState<AnnualComputedHistoryResponse | null>(null);
  const [loading, setLoading] = useState(false);

  const [activeCatId, setActiveCatId] = useState("ih_view");
  const [spanMode, setSpanMode] = useState<"5y" | "all">("5y");
  const [localSearch, setLocalSearch] = useState("");
  const [expandedRowId, setExpandedRowId] = useState<string | null>(null);

  useEffect(() => {
    const cleanSym = (symbol || "").trim().toUpperCase();
    if (!cleanSym) return;
    const needDos = !propDossier;
    const needHist = !propHistory;
    if (!needDos && !needHist) return;

    let cancelled = false;
    Promise.all([
      needDos ? fetchFinanceDossier(cleanSym, false, !isOffline).catch(() => null) : Promise.resolve(null),
      needHist ? fetchFinanceAnnualHistory(cleanSym, false).catch(() => null) : Promise.resolve(null),
    ])
      .then(([dos, hist]) => {
        if (cancelled) return;
        if (dos) setFetchedDossier(dos);
        if (hist) setFetchedHistory(hist);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOffline, propDossier, propHistory, symbol]);

  const dossier = propDossier ?? fetchedDossier;
  const history = propHistory ?? fetchedHistory;

  const categories = useMemo((): MetricCategory[] => {
    const out: MetricCategory[] = [];
    const dosYears = dossier?.annual_tables?.years || [];
    const histRows = history?.rows || [];
    const histYears = histRows.map(r => r.fiscal_year);

    const summaryRows = convertDossierRows(dossier?.annual_tables?.summary);
    const profRows = convertDossierRows(dossier?.annual_tables?.profitability);
    const solvRows = convertDossierRows(dossier?.annual_tables?.solvency);
    const distRows = convertDossierRows(dossier?.annual_tables?.distribution);
    const effRows = convertDossierRows(dossier?.annual_tables?.efficiency);

    const combinedIh = [
      ...summaryRows.slice(0, 6),
      ...profRows.slice(0, 6),
      ...solvRows.slice(0, 4),
      ...distRows.slice(0, 3),
    ];
    if (dosYears.length > 0 && combinedIh.length > 0) {
      out.push({ id: "ih_view", label: "IH Score View", years: dosYears, rows: combinedIh });
    }

    if (histYears.length > 0) {
      const scoreIds = new Set<string>();
      for (const r of histRows) {
        for (const [sid] of Object.entries(r.scores || {})) {
          scoreIds.add(sid);
        }
      }
      const scoreMatrix: MetricMatrixRow[] = Array.from(scoreIds).map(sid => {
        const meta = SCORE_LABELS[sid] || { label: sid, unit: "score" };
        return {
          id: sid,
          label: meta.label,
          unitLabel: meta.unit,
          format: meta.unit === "score %" ? "score %" : "num",
          values: histRows.map(r => (r.scores ? (r.scores[sid] ?? null) : null)),
        };
      });
      if (scoreMatrix.length > 0) {
        out.push({ id: "scores", label: "Scores (Historique)", years: histYears, rows: scoreMatrix });
      }

      const ivIds = new Set<string>();
      for (const r of histRows) {
        for (const [iid] of Object.entries(r.intrinsic || {})) {
          ivIds.add(iid);
        }
      }
      const ivMatrix: MetricMatrixRow[] = [
        {
          id: "ref_price",
          label: "Cours de référence",
          unitLabel: history?.currency || dossier?.currency || "EUR",
          format: "num",
          values: histRows.map(r => r.ref_price ?? null),
        },
        ...Array.from(ivIds).map(iid => ({
          id: iid,
          label: INTRINSIC_LABELS[iid] || iid,
          unitLabel: iid.includes("pct") ? "%" : (history?.currency || dossier?.currency || "EUR"),
          format: iid.includes("pct") ? "pct" : "num",
          values: histRows.map(r => (r.intrinsic ? (r.intrinsic[iid] ?? null) : null)),
        })),
      ];
      if (ivMatrix.length > 1) {
        out.push({ id: "intrinsic", label: "Valeur Intrinsèque", years: histYears, rows: ivMatrix });
      }
    }

    if (dosYears.length > 0 && summaryRows.length > 0) {
      out.push({ id: "summary", label: "Revenus & Cash-Flow", years: dosYears, rows: summaryRows });
    }
    if (dosYears.length > 0 && profRows.length > 0) {
      out.push({ id: "profitability", label: "Profitabilité & Marges", years: dosYears, rows: profRows });
    }
    if (dosYears.length > 0 && solvRows.length > 0) {
      out.push({ id: "solvency", label: "Solvabilité & Liquidité", years: dosYears, rows: solvRows });
    }
    if (dosYears.length > 0 && distRows.length > 0) {
      out.push({ id: "distribution", label: "Dividendes & Distribution", years: dosYears, rows: distRows });
    }
    if (dosYears.length > 0 && effRows.length > 0) {
      out.push({ id: "efficiency", label: "Efficacité & Bilan", years: dosYears, rows: effRows });
    }

    return out;
  }, [dossier, history]);

  const activeCat = categories.find(c => c.id === activeCatId) || categories[0] || null;
  const activeCatIdx = activeCat ? categories.findIndex(c => c.id === activeCat.id) : 0;

  const effectiveQuery = (localSearch || externalSearchQuery).trim().toLowerCase();

  const visibleYearsAndRows = useMemo(() => {
    if (!activeCat) return { years: [] as string[], rows: [] as MetricMatrixRow[] };
    const totalCols = activeCat.years.length;
    const startIdx = spanMode === "5y" && totalCols > 6 ? totalCols - 6 : 0;
    const slicedYears = activeCat.years.slice(startIdx);
    const filteredRows = activeCat.rows
      .filter(r => !effectiveQuery || `${r.label} ${r.id} ${r.unitLabel}`.toLowerCase().includes(effectiveQuery))
      .map(r => ({
        ...r,
        values: r.values.slice(startIdx),
      }));
    return { years: slicedYears, rows: filteredRows };
  }, [activeCat, effectiveQuery, spanMode]);

  const stepCategory = (delta: number) => {
    if (categories.length === 0) return;
    const nextIdx = (activeCatIdx + delta + categories.length) % categories.length;
    setActiveCatId(categories[nextIdx].id);
    setExpandedRowId(null);
  };

  if (loading && !dossier && !history) {
    return (
      <div className={styles.emptyBox}>
        <LoaderCircle size={18} className="spin" /> Chargement de la matrice des métriques…
      </div>
    );
  }

  if (categories.length === 0 || !activeCat) {
    return (
      <div className={styles.emptyBox}>
        Aucune série historique annuelle disponible localement pour {symbol}.
      </div>
    );
  }

  return (
    <div className={styles.shell}>
      <nav className={styles.treePane} aria-label="Catégories de métriques">
        <span className={styles.treeTitle}>Catégories</span>
        {categories.map(cat => (
          <button
            key={cat.id}
            type="button"
            className={`${styles.treeBtn} ${cat.id === activeCat.id ? styles.treeBtnActive : ""}`}
            onClick={() => {
              setActiveCatId(cat.id);
              setExpandedRowId(null);
            }}
          >
            <span>{cat.label}</span>
            <span className={styles.treeCount}>{cat.rows.length}</span>
          </button>
        ))}
      </nav>

      <div className={styles.mainPane}>
        <div className={styles.toolbar}>
          <div className={styles.toolbarLeft}>
            <button
              type="button"
              className={styles.navArrowBtn}
              onClick={() => stepCategory(-1)}
              title="Catégorie précédente"
              aria-label="Catégorie précédente"
            >
              <ChevronLeft size={14} />
            </button>
            <button
              type="button"
              className={styles.navArrowBtn}
              onClick={() => stepCategory(1)}
              title="Catégorie suivante"
              aria-label="Catégorie suivante"
            >
              <ChevronRight size={14} />
            </button>
            <h3 className={styles.catHeading}>{activeCat.label}</h3>
          </div>

          <div className={styles.toolbarRight}>
            <div className={styles.spanGroup}>
              <button
                type="button"
                className={`${styles.spanBtn} ${spanMode === "5y" ? styles.spanBtnActive : ""}`}
                onClick={() => setSpanMode("5y")}
              >
                5–6 ans
              </button>
              <button
                type="button"
                className={`${styles.spanBtn} ${spanMode === "all" ? styles.spanBtnActive : ""}`}
                onClick={() => setSpanMode("all")}
              >
                Tout ({activeCat.years.length} ex.)
              </button>
            </div>
            <input
              type="search"
              value={localSearch}
              onChange={ev => setLocalSearch(ev.target.value)}
              placeholder="Filtrer une métrique…"
              className={styles.searchInput}
              aria-label="Filtrer les métriques historiques"
            />
          </div>
        </div>

        <div className={styles.tableWrap}>
          {visibleYearsAndRows.rows.length === 0 ? (
            <div className={styles.emptyBox}>Aucune métrique ne correspond au filtre.</div>
          ) : (
            <table className={styles.matrixTable}>
              <thead>
                <tr>
                  <th>Métrique</th>
                  <th>Unité</th>
                  {visibleYearsAndRows.years.map(yr => (
                    <th key={yr}>{yr === "TTM" ? "TTM / Récent" : `FY ${yr}`}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visibleYearsAndRows.rows.map(row => {
                  const isOpen = expandedRowId === row.id;
                  return (
                    <Fragment key={row.id}>
                      <tr
                        className={styles.matrixRow}
                        onClick={() => setExpandedRowId(prev => (prev === row.id ? null : row.id))}
                        title="Cliquer pour afficher la courbe d'évolution historique"
                      >
                        <td className={styles.metricCell}>
                          {isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                          <span>{row.label}</span>
                        </td>
                        <td className={styles.unitCell}>{row.unitLabel}</td>
                        {row.values.map((val, idx) => (
                          <td
                            key={`${row.id}-${idx}`}
                            className={`${styles.valCell} ${toneForMatrixVal(val, row.format, row.id)}`}
                          >
                            {formatMatrixVal(val, row.format)}
                          </td>
                        ))}
                      </tr>
                      {isOpen && (
                        <tr className={styles.sparkRow}>
                          <td colSpan={2 + visibleYearsAndRows.years.length}>
                            <InlineSparkline
                              years={visibleYearsAndRows.years}
                              values={row.values}
                              format={row.format}
                            />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
