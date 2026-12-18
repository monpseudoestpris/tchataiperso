"use client";

import { useMemo, useState, type FormEvent, type KeyboardEvent } from "react";
import { ArrowDown, ArrowUp, LoaderCircle, Plus, X } from "lucide-react";

import type { FinanceWatchlistMeta } from "@/lib/api";
import type { ScreenerPreset, ScreenerRow } from "@/lib/finance-api";
import {
  COCKPIT_COLUMN_VIEWS,
  evaluateCockpitTone,
  formatCockpitValue,
  getCockpitViewById,
  getScreenerFieldValue,
} from "@/lib/finance-cockpit-views";

import styles from "./finance-cockpit-panel.module.css";

export type CockpitSourceTab =
  | { kind: "whiteboard" }
  | { kind: "watchlist"; id: string; name: string }
  | { kind: "screener"; id: string; name: string };

type Props = {
  watchlists: FinanceWatchlistMeta[];
  savedScreeners: ScreenerPreset[];
  activeSource: CockpitSourceTab;
  onSelectSource: (source: CockpitSourceTab) => void;
  rows: ScreenerRow[];
  loading: boolean;
  selectedSymbol: string;
  onSelectRow: (row: ScreenerRow) => void;
  onAddWhiteboardSymbol: (rawSymbol: string) => void;
  onRemoveWhiteboardSymbol: (symbol: string) => void;
};

export function FinanceCockpitTopTable({
  watchlists,
  savedScreeners,
  activeSource,
  onSelectSource,
  rows,
  loading,
  selectedSymbol,
  onSelectRow,
  onAddWhiteboardSymbol,
  onRemoveWhiteboardSymbol,
}: Props) {
  const [viewId, setViewId] = useState<string>("ih_view");
  const [sortColId, setSortColId] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [wbInput, setWbInput] = useState("");

  const activeView = useMemo(() => getCockpitViewById(viewId), [viewId]);

  const sortedRows = useMemo(() => {
    if (!sortColId) return rows;
    if (sortColId === "__name__") {
      return [...rows].sort((a, b) => {
        const cmp = (a.name || a.symbol).localeCompare(b.name || b.symbol, "fr");
        return sortDir === "asc" ? cmp : -cmp;
      });
    }
    const col = activeView.columns.find(c => c.id === sortColId);
    if (!col) return rows;
    return [...rows].sort((a, b) => {
      const va = getScreenerFieldValue(a, col);
      const vb = getScreenerFieldValue(b, col);
      if (va === null && vb === null) return 0;
      if (va === null) return 1;
      if (vb === null) return -1;
      return sortDir === "asc" ? va - vb : vb - va;
    });
  }, [activeView.columns, rows, sortColId, sortDir]);

  const handleSort = (colId: string) => {
    if (sortColId === colId) {
      setSortDir(prev => (prev === "desc" ? "asc" : "desc"));
    } else {
      setSortColId(colId);
      setSortDir("desc");
    }
  };

  const handleTableNav = (ev: KeyboardEvent<HTMLDivElement>) => {
    if (sortedRows.length === 0) return;
    if (ev.code !== "ArrowDown" && ev.code !== "ArrowUp") return;
    ev.preventDefault();
    const curIdx = sortedRows.findIndex(r => r.symbol.toUpperCase() === selectedSymbol.toUpperCase());
    const nextIdx =
      ev.code === "ArrowDown"
        ? Math.min(sortedRows.length - 1, curIdx + 1)
        : Math.max(0, curIdx <= 0 ? 0 : curIdx - 1);
    const target = sortedRows[nextIdx];
    if (target) onSelectRow(target);
  };

  const handleWbSubmit = (ev: FormEvent) => {
    ev.preventDefault();
    const clean = wbInput.trim().toUpperCase();
    if (!clean) return;
    onAddWhiteboardSymbol(clean);
    setWbInput("");
  };

  const pinnedScreeners = savedScreeners.slice(0, 6);

  return (
    <section className={styles.topPane} aria-label="Tableau multi-listes Cockpit Pro">
      <div className={styles.topBar}>
        <div className={styles.sourceTabs} role="tablist" aria-label="Listes et screeners">
          <button
            type="button"
            role="tab"
            aria-selected={activeSource.kind === "whiteboard"}
            className={`${styles.sourceTab} ${activeSource.kind === "whiteboard" ? styles.sourceTabActive : ""}`}
            onClick={() => onSelectSource({ kind: "whiteboard" })}
          >
            White board
          </button>

          {watchlists.slice(0, 5).map(wl => {
            const active = activeSource.kind === "watchlist" && activeSource.id === wl.id;
            return (
              <button
                key={wl.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`${styles.sourceTab} ${active ? styles.sourceTabActive : ""}`}
                onClick={() => onSelectSource({ kind: "watchlist", id: wl.id, name: wl.name })}
              >
                ★ {wl.name}
              </button>
            );
          })}

          {pinnedScreeners.map(sc => {
            const active = activeSource.kind === "screener" && activeSource.id === sc.id;
            return (
              <button
                key={sc.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`${styles.sourceTab} ${active ? styles.sourceTabActive : ""}`}
                onClick={() => onSelectSource({ kind: "screener", id: sc.id, name: sc.name })}
                title={sc.description || sc.name}
              >
                {sc.name}
              </button>
            );
          })}
        </div>

        <div className={styles.topBarRight}>
          {activeSource.kind === "whiteboard" && (
            <form onSubmit={handleWbSubmit} className={styles.wbForm}>
              <input
                type="text"
                value={wbInput}
                onChange={ev => setWbInput(ev.target.value)}
                placeholder="+ Ticker (ex. AI.PA)"
                className={styles.wbInput}
                aria-label="Ajouter un ticker au White board"
              />
              <button type="submit" className={styles.wbAddBtn} title="Ajouter au White board">
                <Plus size={13} />
              </button>
            </form>
          )}

          <span className={styles.rowCountBadge}>
            {loading ? "Chargement…" : `${sortedRows.length} valeur(s)`}
          </span>

          <select
            value={viewId}
            onChange={ev => {
              setViewId(ev.target.value);
              setSortColId(null);
            }}
            className={styles.viewSelect}
            aria-label="Vue de colonnes"
          >
            {COCKPIT_COLUMN_VIEWS.map(v => (
              <option key={v.id} value={v.id}>
                {v.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div
        className={styles.tableScroll}
        tabIndex={0}
        onKeyDown={handleTableNav}
        role="region"
        aria-label="Tableau des actions"
      >
        {loading && sortedRows.length === 0 ? (
          <div className={styles.tableEmpty}>
            <LoaderCircle size={18} className="spin" />
            <span>Chargement des valeurs…</span>
          </div>
        ) : sortedRows.length === 0 ? (
          <div className={styles.tableEmpty}>
            Aucune valeur dans cette liste.
            {activeSource.kind === "whiteboard" && " Ajoutez un ticker ci-dessus (ex. AI.PA, TTE.PA, MSFT.US)."}
          </div>
        ) : (
          <table className={styles.denseTable}>
            <thead>
              <tr>
                <th className={styles.stickyCol} onClick={() => handleSort("__name__")}>
                  <span className={styles.thInner}>
                    Action
                    {sortColId === "__name__" && (sortDir === "asc" ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}
                  </span>
                </th>
                {activeView.columns.map(col => (
                  <th key={col.id} onClick={() => handleSort(col.id)}>
                    <span className={styles.thInner}>
                      {col.label}
                      {sortColId === col.id && (sortDir === "asc" ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sortedRows.map(row => {
                const isSelected = row.symbol.toUpperCase() === selectedSymbol.toUpperCase();
                return (
                  <tr
                    key={row.symbol}
                    className={isSelected ? styles.rowSelected : undefined}
                    onClick={() => onSelectRow(row)}
                  >
                    <td className={styles.stickyCol}>
                      <div className={styles.stockCell}>
                        {activeSource.kind === "whiteboard" && (
                          <button
                            type="button"
                            className={styles.removeRowBtn}
                            onClick={ev => {
                              ev.stopPropagation();
                              onRemoveWhiteboardSymbol(row.symbol);
                            }}
                            title={`Retirer ${row.symbol} du White board`}
                          >
                            <X size={11} />
                          </button>
                        )}
                        <span className={styles.stockSym}>{row.symbol}</span>
                        <span className={styles.stockName}>{row.name}</span>
                      </div>
                    </td>
                    {activeView.columns.map(col => {
                      const val = getScreenerFieldValue(row, col);
                      const tone = evaluateCockpitTone(val, col);
                      const toneCls =
                        tone === "good" ? styles.valGood : tone === "bad" ? styles.valBad : styles.valNeutral;
                      return (
                        <td key={col.id} className={`${styles.numCell} ${toneCls}`}>
                          {formatCockpitValue(val, col)}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}
