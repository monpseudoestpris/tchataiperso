"use client";

import { ChevronRight, X } from "lucide-react";
import { Fragment, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";

import type {
  UncleStockStatementColumn,
  UncleStockStatementRow,
  UncleStockStatementSection,
  UncleStockSummaryCell,
  UncleStockSummaryPayload,
  UncleStockSummaryRow,
} from "@/lib/api";
import {
  buildCellFormulaSubstitution,
  computeVisibleColumnIndices,
  filterUncleStockSections,
  formatUncleStockValue,
} from "@/lib/finance-statements-unclestock-helpers";
import { resolveUncleStockGuide, type UncleStockTermGuide } from "@/lib/finance-unclestock-glossary";
import styles from "./finance-statements-unclestock.module.css";

type ActiveTermHelp = {
  labelEn: string;
  labelFr: string;
  guide: UncleStockTermGuide;
  liveCalc?: string | null;
};

function UncleStockHelpDialog({
  item,
  onClose,
}: {
  item: ActiveTermHelp | null;
  onClose: () => void;
}) {
  useEffect(() => {
    if (!item) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const { code } = e;
      if (code === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [item, onClose]);

  if (!item || typeof document === "undefined") return null;

  return createPortal(
    <div
      className={styles.helpBackdrop}
      role="presentation"
      onMouseDown={e => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={styles.helpDialog}
        role="dialog"
        aria-modal="true"
        aria-label={`Explication : ${item.labelEn}`}
      >
        <div className={styles.helpDialogHead}>
          <div>
            <h4 className={styles.helpDialogTitleEn}>{item.labelEn}</h4>
            <div className={styles.helpDialogTitleFr}>{item.labelFr}</div>
          </div>
          <button
            type="button"
            className={styles.helpCloseBtn}
            onClick={onClose}
            aria-label="Fermer l'explication"
          >
            <X size={14} />
          </button>
        </div>

        <div className={styles.helpDialogBody}>
          <div>
            <h5 className={styles.helpBlockTitle}>Ce que c&apos;est</h5>
            <p className={styles.helpBlockText}>{item.guide.what}</p>
          </div>

          {(item.guide.formula || item.liveCalc) && (
            <div>
              <h5 className={styles.helpBlockTitle}>Formule &amp; calcul</h5>
              <div className={styles.helpFormulaBox}>
                {item.guide.formula && <div>{item.guide.formula}</div>}
                {item.liveCalc && item.liveCalc !== item.guide.formula && (
                  <div className={styles.helpLiveCalc}>{item.liveCalc}</div>
                )}
              </div>
            </div>
          )}

          <div>
            <h5 className={styles.helpBlockTitle}>Comment l&apos;interpréter</h5>
            <p className={styles.helpBlockText}>{item.guide.interpret}</p>
          </div>

          {item.guide.masters && (
            <div className={styles.helpMastersBox}>
              <h5 className={styles.helpMastersTitle}>
                Regard des grands investisseurs (Buffett, Lynch, Graham…)
              </h5>
              <p className={styles.helpBlockText}>{item.guide.masters}</p>
            </div>
          )}

          {item.guide.watch && (
            <div className={styles.helpWatchBox}>
              <strong>Point de vigilance :</strong> {item.guide.watch}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

function SummaryCellView({ cell }: { cell: UncleStockSummaryCell | null }) {
  if (!cell) return <span className={styles.mutedDash}>—</span>;
  const toneClass =
    cell.tone === "pos"
      ? styles.tonePos
      : cell.tone === "neg"
        ? styles.toneNeg
        : undefined;
  return (
    <span className={toneClass}>
      {cell.arrow === "up" && (
        <span className={styles.arrowIcon} aria-hidden="true">
          ↗
        </span>
      )}
      {cell.arrow === "down" && (
        <span className={styles.arrowIcon} aria-hidden="true">
          ↘
        </span>
      )}
      {cell.display}
    </span>
  );
}

function SummaryCardBlock({
  titleEn,
  titleFr,
  rows,
  onOpenHelp,
}: {
  titleEn: string;
  titleFr: string;
  rows: UncleStockSummaryRow[];
  onOpenHelp: (item: ActiveTermHelp) => void;
}) {
  return (
    <section className={styles.summaryCard}>
      <div className={styles.summaryHeader}>
        <span className={styles.summaryTitleEn}>{titleEn}</span>
        <span className={styles.summaryTitleFr}>{titleFr}</span>
      </div>
      <table className={styles.summaryTable}>
        <tbody>
          {rows.map(row => {
            const { key: itemId, label_en, label_fr, left, right } = row;
            const isMerged = left === null || right === null;
            const singleCell = right ?? left;
            return (
              <tr key={itemId} className={styles.summaryRow}>
                <td className={styles.summaryLabelCell}>
                  <div className={styles.summaryLabelInner}>
                    <div>
                      <span className={styles.summaryLabelEn}>{label_en}</span>
                      <span className={styles.summaryLabelFr}>{label_fr}</span>
                    </div>
                    <button
                      type="button"
                      className={styles.helpBtn}
                      aria-label={`Expliquer ${label_en}`}
                      title={`Expliquer ${label_en}`}
                      onClick={() =>
                        onOpenHelp({
                          labelEn: label_en,
                          labelFr: label_fr,
                          guide: resolveUncleStockGuide(itemId, label_en, label_fr),
                        })
                      }
                    >
                      ?
                    </button>
                  </div>
                </td>
                {isMerged ? (
                  <td colSpan={2} className={`${styles.summaryValCell} ${styles.summaryValMerged}`}>
                    <SummaryCellView cell={singleCell} />
                  </td>
                ) : (
                  <>
                    <td className={styles.summaryValCell}>
                      <SummaryCellView cell={left} />
                    </td>
                    <td className={styles.summaryValCell}>
                      <SummaryCellView cell={right} />
                    </td>
                  </>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

/** Panneau synthèse Uncle Stock : Stock (12 lignes) & Key Fundamentals (23 lignes). */
export function FinanceUncleStockSummaryCard({
  summary,
  wide = false,
}: {
  summary: UncleStockSummaryPayload;
  wide?: boolean;
}) {
  const { stock, key_fundamentals: keyFundamentals } = summary;
  const [activeHelp, setActiveHelp] = useState<ActiveTermHelp | null>(null);
  return (
    <>
      <div className={wide ? styles.summaryWrapWide : styles.summaryWrap}>
        <SummaryCardBlock
          titleEn="Stock"
          titleFr="Cours & Titre"
          rows={stock}
          onOpenHelp={setActiveHelp}
        />
        <SummaryCardBlock
          titleEn="Key Fundamentals"
          titleFr="Fondamentaux Clés"
          rows={keyFundamentals}
          onOpenHelp={setActiveHelp}
        />
      </div>
      <UncleStockHelpDialog item={activeHelp} onClose={() => setActiveHelp(null)} />
    </>
  );
}

function InlineSparkline({
  values,
  width = 68,
  height = 20,
}: {
  values: (number | null)[];
  width?: number;
  height?: number;
}) {
  const pts = values
    .map((v, i) => (v != null && Number.isFinite(v) ? { i, v } : null))
    .filter((p): p is { i: number; v: number } => p !== null);
  if (pts.length < 2) return <span className={styles.mutedDash}>—</span>;
  const min = Math.min(...pts.map(p => p.v));
  const max = Math.max(...pts.map(p => p.v));
  const span = max - min || 1;
  const pad = 2;
  const isUp = pts[pts.length - 1].v >= pts[0].v;
  const d = pts
    .map((p, idx) => {
      const x = pad + (idx / Math.max(1, pts.length - 1)) * (width - pad * 2);
      const y = height - pad - ((p.v - min) / span) * (height - pad * 2);
      return `${idx === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      <path
        d={d}
        fill="none"
        stroke={isUp ? "var(--status-success-ink)" : "var(--status-danger-ink)"}
        strokeWidth={1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

type ActiveFormulaPin = {
  rowId: string;
  label: string;
  text: string;
};

/** Tableau d'état financier classé façon Uncle Stock (sections, sous-sections, TTM/Récent, tooltips formules). */
export function FinanceUncleStockStatementTable({
  titleEn,
  titleFr,
  columns,
  sections,
  currency,
  depth,
  newestFirst,
  showVarPct,
  showEmptyRows,
  searchTerm,
  granularity,
}: {
  titleEn: string;
  titleFr: string;
  columns: UncleStockStatementColumn[];
  sections: UncleStockStatementSection[];
  currency: string;
  depth: "5" | "10" | "all";
  newestFirst: boolean;
  showVarPct: boolean;
  showEmptyRows: boolean;
  searchTerm: string;
  granularity: "annual" | "quarterly";
}) {
  const [expandedRows, setExpandedRows] = useState<Record<string, boolean>>({});
  const [pinnedFormula, setPinnedFormula] = useState<ActiveFormulaPin | null>(null);
  const [activeHelp, setActiveHelp] = useState<ActiveTermHelp | null>(null);

  const visibleIndices = useMemo(
    () => computeVisibleColumnIndices(columns, depth, newestFirst),
    [columns, depth, newestFirst],
  );

  const filteredSections = useMemo(
    () => filterUncleStockSections(sections, searchTerm, showEmptyRows, visibleIndices),
    [sections, searchTerm, showEmptyRows, visibleIndices],
  );

  const totalVisibleRows = useMemo(
    () => filteredSections.reduce((acc, s) => acc + s.rows.length, 0),
    [filteredSections],
  );

  if (columns.length === 0 || totalVisibleRows === 0) return null;

  const colSpanAll = 3 + visibleIndices.length;
  const chronoVisibleIndices = newestFirst ? [...visibleIndices].reverse() : visibleIndices;

  function toggleRow(rowId: string) {
    setExpandedRows(prev => ({ ...prev, [rowId]: !prev[rowId] }));
  }

  function handleInspectCell(row: UncleStockStatementRow, colIdx: number) {
    const col = columns[colIdx];
    if (!col) return;
    const text = buildCellFormulaSubstitution(row, colIdx, col.label, currency);
    if (!text) return;
    const { key: rowId, label_en, label_fr } = row;
    setPinnedFormula({
      rowId,
      label: `${label_en} · ${label_fr}`,
      text,
    });
  }

  return (
    <div className={styles.statementBlock}>
      <div className={styles.statementHead}>
        <div className={styles.statementTitleGroup}>
          <h4 className={styles.statementTitleEn}>{titleEn}</h4>
          <span className={styles.statementTitleFr}>· {titleFr}</span>
        </div>
        <span className={styles.statementMeta}>
          {totalVisibleRows} postes · {visibleIndices.length} périodes · {currency}
        </span>
      </div>

      <div className={styles.tableScroll}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th className={styles.stickyMetric}>Metric · Poste</th>
              <th className={styles.stickyUnit}>Unit · Unité</th>
              <th className={styles.trendCol} title="Évolution chronologique sur la période affichée">
                Tendance
              </th>
              {visibleIndices.map(idx => {
                const { key: colId, label, kind, date } = columns[idx];
                const isLive = kind === "ttm" || kind === "recent";
                return (
                  <th
                    key={colId}
                    title={date}
                    className={isLive ? styles.colTtmHeader : undefined}
                  >
                    {label}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {filteredSections.map(sec => {
              const { key: secId, title_en, title_fr, rows } = sec;
              let lastSubsection: string | null = null;
              return (
                <Fragment key={secId}>
                  <tr className={styles.sectionHeaderRow}>
                    <td colSpan={colSpanAll}>
                      {title_en}
                      <span className={styles.sectionFr}>· {title_fr}</span>
                    </td>
                  </tr>
                  {rows.map(row => {
                    const { key: rowId } = row;
                    const showSub =
                      Boolean(row.subsection_en) && row.subsection_en !== lastSubsection;
                    if (row.subsection_en) {
                      lastSubsection = row.subsection_en;
                    } else {
                      lastSubsection = null;
                    }
                    const isOpen = Boolean(expandedRows[rowId]);
                    const isSelected = pinnedFormula?.rowId === rowId;
                    const hasFormula = Boolean(row.formula_terms?.length || row.formula);

                    const displayedChronoVals = chronoVisibleIndices.map(i => row.values[i] ?? null);
                    const chronoVals = displayedChronoVals.filter(
                      (v): v is number => v != null && Number.isFinite(v),
                    );
                    const avgPeriod =
                      chronoVals.length > 0
                        ? chronoVals.reduce((a, b) => a + b, 0) / chronoVals.length
                        : null;
                    const evolPct =
                      chronoVals.length >= 2 && chronoVals[0] !== 0
                        ? ((chronoVals[chronoVals.length - 1] - chronoVals[0]) /
                            Math.abs(chronoVals[0])) *
                          100
                        : null;

                    return (
                      <Fragment key={rowId}>
                        {showSub && (
                          <tr className={styles.subsectionHeaderRow}>
                            <td colSpan={colSpanAll}>
                              {row.subsection_en}
                              {row.subsection_fr ? ` · ${row.subsection_fr}` : ""}
                            </td>
                          </tr>
                        )}
                        <tr
                          className={[
                            styles.dataRow,
                            row.is_total ? styles.totalRow : "",
                            isSelected ? styles.selectedRow : "",
                          ]
                            .filter(Boolean)
                            .join(" ")}
                        >
                          <td className={styles.stickyMetric}>
                            <div className={styles.metricCellInner}>
                              <button
                                type="button"
                                className={styles.metricBtn}
                                onClick={() => toggleRow(rowId)}
                                aria-expanded={isOpen}
                              >
                                <ChevronRight
                                  size={13}
                                  className={`${styles.chevron} ${isOpen ? styles.chevronOpen : ""}`}
                                />
                                <span className={styles.metricTextWrap}>
                                  <span className={styles.metricEn}>{row.label_en}</span>
                                  <span className={styles.metricFr}>{row.label_fr}</span>
                                </span>
                              </button>
                              <button
                                type="button"
                                className={styles.helpBtn}
                                aria-label={`Expliquer ${row.label_en}`}
                                title={`Expliquer ${row.label_en} (${row.label_fr})`}
                                onClick={e => {
                                  e.stopPropagation();
                                  const latestIdx = chronoVisibleIndices[chronoVisibleIndices.length - 1];
                                  const latestCol = latestIdx != null ? columns[latestIdx] : undefined;
                                  const liveCalc =
                                    latestIdx != null && latestCol
                                      ? buildCellFormulaSubstitution(row, latestIdx, latestCol.label, currency)
                                      : null;
                                  setActiveHelp({
                                    labelEn: row.label_en,
                                    labelFr: row.label_fr,
                                    guide: resolveUncleStockGuide(
                                      rowId,
                                      row.label_en,
                                      row.label_fr,
                                      row.formula,
                                      row.description,
                                    ),
                                    liveCalc,
                                  });
                                }}
                              >
                                ?
                              </button>
                            </div>
                          </td>
                          <td className={styles.stickyUnit}>{row.submetric}</td>
                          <td
                            className={styles.trendCol}
                            title={
                              evolPct != null
                                ? `Évolution sur la période affichée : ${evolPct >= 0 ? "+" : ""}${evolPct.toFixed(1)}%`
                                : "Tendance sur la période affichée"
                            }
                          >
                            <span className={styles.trendWrap}>
                              <InlineSparkline values={displayedChronoVals} />
                            </span>
                          </td>
                          {visibleIndices.map(idx => {
                            const { key: colId, label, kind } = columns[idx];
                            const isLive = kind === "ttm" || kind === "recent";
                            const v = row.values[idx] ?? null;
                            const prevIdx = granularity === "annual" ? idx - 1 : idx - 4;
                            const prev = prevIdx >= 0 ? (row.values[prevIdx] ?? null) : null;
                            let yoy: number | null = null;
                            if (
                              showVarPct &&
                              row.unit === "currency" &&
                              v != null &&
                              prev != null &&
                              prev !== 0 &&
                              !isLive
                            ) {
                              yoy = ((v - prev) / Math.abs(prev)) * 100;
                            }
                            const valueTone =
                              v == null
                                ? styles.mutedDash
                                : row.tone === "flow"
                                  ? v > 0
                                    ? styles.tonePos
                                    : v < 0
                                      ? styles.toneNeg
                                      : undefined
                                  : v < 0
                                    ? styles.toneNeg
                                    : undefined;

                            const cellTooltip = hasFormula
                              ? buildCellFormulaSubstitution(row, idx, label, currency) ?? undefined
                              : undefined;

                            return (
                              <td
                                key={colId}
                                title={cellTooltip}
                                onClick={hasFormula ? () => handleInspectCell(row, idx) : undefined}
                                className={[
                                  styles.numCell,
                                  isLive ? styles.colTtmCell : "",
                                  hasFormula ? styles.numCellClickable : "",
                                ]
                                  .filter(Boolean)
                                  .join(" ")}
                              >
                                <div className={valueTone}>
                                  {formatUncleStockValue(v, row.unit)}
                                </div>
                                {yoy != null && (
                                  <div
                                    className={`${styles.cellYoy} ${yoy >= 0 ? styles.tonePos : styles.toneNeg}`}
                                  >
                                    {yoy >= 0 ? "+" : ""}
                                    {yoy.toFixed(1)}%
                                  </div>
                                )}
                              </td>
                            );
                          })}
                        </tr>
                        {isOpen && (
                          <tr className={styles.drawerRow}>
                            <td colSpan={colSpanAll}>
                              <div className={styles.drawerGrid}>
                                <InlineSparkline values={displayedChronoVals} width={96} height={24} />
                                {evolPct != null && (
                                  <span className={styles.drawerStat}>
                                    Évol. période affichée :{" "}
                                    <strong className={evolPct >= 0 ? styles.tonePos : styles.toneNeg}>
                                      {evolPct >= 0 ? "+" : ""}
                                      {evolPct.toFixed(1)}%
                                    </strong>
                                  </span>
                                )}
                                {avgPeriod != null && (
                                  <span className={styles.drawerStat}>
                                    Moy. période :{" "}
                                    <strong>{formatUncleStockValue(avgPeriod, row.unit)}</strong>
                                  </span>
                                )}
                                {row.formula && (
                                  <span className={styles.drawerFormula}>{row.formula}</span>
                                )}
                                {row.description && (
                                  <span className={styles.drawerDesc}>{row.description}</span>
                                )}
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>

      {pinnedFormula && (
        <div className={styles.formulaBar} role="status">
          <div>
            <span className={styles.formulaBarLabel}>{pinnedFormula.label} :</span>
            <span className={styles.formulaBarCode}>{pinnedFormula.text}</span>
          </div>
          <button
            type="button"
            className={styles.formulaBarClose}
            onClick={() => setPinnedFormula(null)}
          >
            Fermer
          </button>
        </div>
      )}

      <UncleStockHelpDialog item={activeHelp} onClose={() => setActiveHelp(null)} />
    </div>
  );
}
