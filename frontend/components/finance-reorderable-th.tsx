"use client";

import { GripVertical, RotateCcw } from "lucide-react";
import { useCallback, useMemo, useState, type DragEvent, type KeyboardEvent, type ReactNode } from "react";

import { FinanceIndicatorHelpButton } from "@/components/finance-info-tip";
import { findFinanceTerm, type FinanceTermDefinition } from "@/lib/finance-glossary";

import styles from "./finance-reorderable-th.module.css";

const MEMORY_COL_ORDERS = new Map<string, string[]>();

function readStoredColumnOrder(tableId: string): string[] | null {
  const mem = MEMORY_COL_ORDERS.get(tableId);
  if (mem) return mem;
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(`clair:fin-col-order:${tableId}`);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.every(x => typeof x === "string")) {
      MEMORY_COL_ORDERS.set(tableId, parsed);
      return parsed;
    }
  } catch {
    // Fallback mémoire silencieux sous CSP sandbox
  }
  return null;
}

function writeStoredColumnOrder(tableId: string, order: string[]): void {
  MEMORY_COL_ORDERS.set(tableId, order);
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(`clair:fin-col-order:${tableId}`, JSON.stringify(order));
  } catch {
    // Ignore sous CSP sandbox
  }
}

export function reconcileColumnOrder(saved: readonly string[] | null, available: readonly string[]): string[] {
  if (!saved || saved.length === 0) return [...available];
  const availSet = new Set(available);
  const kept = saved.filter(k => availSet.has(k));
  const keptSet = new Set(kept);
  for (const k of available) {
    if (!keptSet.has(k)) kept.push(k);
  }
  return kept;
}

export function reorderColumnList(current: readonly string[], fromId: string, toId: string): string[] {
  if (fromId === toId) return [...current];
  const fromIdx = current.indexOf(fromId);
  const toIdx = current.indexOf(toId);
  if (fromIdx < 0 || toIdx < 0) return [...current];
  const next = [...current];
  const [moved] = next.splice(fromIdx, 1);
  next.splice(toIdx, 0, moved);
  return next;
}

export function sortRowsNullLast<Row>(
  rows: readonly Row[],
  sortCol: string | null,
  sortDir: "asc" | "desc",
  getters: Record<string, ((row: Row) => number | string | null | undefined) | undefined>,
): Row[] {
  if (!sortCol) return [...rows];
  const getter = getters[sortCol];
  if (!getter) return [...rows];
  const sign = sortDir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const va = getter(a);
    const vb = getter(b);
    const aNull = va == null || va === "" || (typeof va === "number" && !Number.isFinite(va));
    const bNull = vb == null || vb === "" || (typeof vb === "number" && !Number.isFinite(vb));
    if (aNull && bNull) return 0;
    if (aNull) return 1;
    if (bNull) return -1;
    if (typeof va === "number" && typeof vb === "number") {
      return (va - vb) * sign;
    }
    return String(va).localeCompare(String(vb), "fr", { sensitivity: "base" }) * sign;
  });
}

export function useTableColumnOrderAndSort(opts: {
  tableId: string;
  availableColumns: readonly string[];
  defaultSortCol?: string | null;
  defaultSortDir?: "asc" | "desc";
}) {
  const { tableId, availableColumns, defaultSortCol = null, defaultSortDir = "desc" } = opts;
  const [savedOrder, setSavedOrder] = useState<string[] | null>(() => readStoredColumnOrder(tableId));
  const [dragCol, setDragCol] = useState<string | null>(null);
  const [overCol, setOverCol] = useState<string | null>(null);
  const [sortCol, setSortCol] = useState<string | null>(defaultSortCol);
  const [sortDir, setSortDir] = useState<"asc" | "desc">(defaultSortDir);

  const orderedColumns = useMemo(
    () => reconcileColumnOrder(savedOrder, availableColumns),
    [availableColumns, savedOrder],
  );

  const isCustomOrder = useMemo(
    () =>
      orderedColumns.length === availableColumns.length &&
      orderedColumns.some((k, idx) => k !== availableColumns[idx]),
    [availableColumns, orderedColumns],
  );

  const applyNewOrder = useCallback(
    (next: string[]) => {
      setSavedOrder(next);
      writeStoredColumnOrder(tableId, next);
    },
    [tableId],
  );

  const resetColumnOrder = useCallback(() => {
    setSavedOrder(null);
    writeStoredColumnOrder(tableId, [...availableColumns]);
  }, [availableColumns, tableId]);

  const moveByDelta = useCallback(
    (colId: string, delta: -1 | 1) => {
      const idx = orderedColumns.indexOf(colId);
      const target = idx + delta;
      if (idx < 0 || target < 0 || target >= orderedColumns.length) return;
      const next = [...orderedColumns];
      const [moved] = next.splice(idx, 1);
      next.splice(target, 0, moved);
      applyNewOrder(next);
    },
    [applyNewOrder, orderedColumns],
  );

  const toggleSort = useCallback((colId: string) => {
    setSortCol(prev => {
      if (prev === colId) {
        setSortDir(d => (d === "desc" ? "asc" : "desc"));
        return colId;
      }
      setSortDir(colId === "symbol" || colId === "name" || colId === "asset" ? "asc" : "desc");
      return colId;
    });
  }, []);

  const getDragProps = useCallback(
    (colId: string) => ({
      dragActive: dragCol === colId,
      dropActive: overCol === colId && dragCol !== null && dragCol !== colId,
      onDragStart: (e: DragEvent<HTMLTableCellElement>) => {
        setDragCol(colId);
        e.dataTransfer.effectAllowed = "move";
        try {
          e.dataTransfer.setData("text/plain", colId);
        } catch {
          // Ignore
        }
      },
      onDragOver: (e: DragEvent<HTMLTableCellElement>) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        if (overCol !== colId) setOverCol(colId);
      },
      onDrop: (e: DragEvent<HTMLTableCellElement>) => {
        e.preventDefault();
        const from = dragCol || e.dataTransfer.getData("text/plain");
        setDragCol(null);
        setOverCol(null);
        if (from && from !== colId) {
          applyNewOrder(reorderColumnList(orderedColumns, from, colId));
        }
      },
      onDragEnd: () => {
        setDragCol(null);
        setOverCol(null);
      },
      onKeyMove: (delta: -1 | 1) => moveByDelta(colId, delta),
    }),
    [applyNewOrder, dragCol, moveByDelta, orderedColumns, overCol],
  );

  return {
    orderedColumns,
    isCustomOrder,
    resetColumnOrder,
    sortCol,
    sortDir,
    setSortCol,
    setSortDir,
    toggleSort,
    getDragProps,
  };
}

export type FinanceColumnHeaderProps = {
  colId: string;
  label: ReactNode;
  plainTitle?: string;
  termId?: string;
  helpDefinition?: FinanceTermDefinition | null;
  fallbackHelpSummary?: string;
  align?: "left" | "right" | "center";
  className?: string;
  style?: React.CSSProperties;
  sortable?: boolean;
  activeSortCol?: string | null;
  activeSortDir?: "asc" | "desc";
  onSort?: (colId: string) => void;
  reorderable?: boolean;
  dragActive?: boolean;
  dropActive?: boolean;
  onDragStart?: (e: DragEvent<HTMLTableCellElement>) => void;
  onDragOver?: (e: DragEvent<HTMLTableCellElement>) => void;
  onDrop?: (e: DragEvent<HTMLTableCellElement>) => void;
  onDragEnd?: () => void;
  onKeyMove?: (delta: -1 | 1) => void;
  extraAfter?: ReactNode;
};

export function FinanceColumnHeader({
  colId,
  label,
  plainTitle,
  termId,
  helpDefinition,
  fallbackHelpSummary,
  align = "left",
  className,
  style,
  sortable = false,
  activeSortCol,
  activeSortDir = "desc",
  onSort,
  reorderable = true,
  dragActive = false,
  dropActive = false,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
  onKeyMove,
  extraAfter,
}: FinanceColumnHeaderProps) {
  const resolvedDef = useMemo<FinanceTermDefinition>(() => {
    if (helpDefinition) return helpDefinition;
    const found = findFinanceTerm(termId ?? colId) || (plainTitle ? findFinanceTerm(plainTitle) : null);
    if (found) return found;
    return {
      title: plainTitle || (typeof label === "string" ? label : colId),
      summary:
        fallbackHelpSummary ||
        "Indicateur de cette colonne du tableau financier (glissez l'en-tête pour déplacer la colonne ou cliquez pour trier).",
    };
  }, [colId, fallbackHelpSummary, helpDefinition, label, plainTitle, termId]);

  const isSorted = sortable && activeSortCol === colId;

  function handleKeyDown(e: KeyboardEvent<HTMLTableCellElement>) {
    const { altKey, code } = e;
    if (reorderable && onKeyMove && altKey && (code === "ArrowLeft" || code === "ArrowRight")) {
      e.preventDefault();
      onKeyMove(code === "ArrowLeft" ? -1 : 1);
    }
  }

  const thCls = [
    styles.thCell,
    dragActive ? styles.thDragging : "",
    dropActive ? styles.thDropTarget : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  const innerCls = [
    styles.thInner,
    align === "right" ? styles.thInnerRight : align === "center" ? styles.thInnerCenter : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <th
      className={thCls}
      style={style}
      draggable={reorderable}
      onDragStart={reorderable ? onDragStart : undefined}
      onDragOver={reorderable ? onDragOver : undefined}
      onDrop={reorderable ? onDrop : undefined}
      onDragEnd={reorderable ? onDragEnd : undefined}
      onKeyDown={handleKeyDown}
      aria-sort={isSorted ? (activeSortDir === "asc" ? "ascending" : "descending") : undefined}
      title={reorderable ? "Glisser pour réordonner la colonne (Alt + ←/→ au clavier)" : plainTitle}
    >
      <div className={innerCls}>
        {reorderable && <GripVertical size={11} className={styles.gripIcon} aria-hidden="true" />}
        {sortable && onSort ? (
          <button
            type="button"
            className={styles.sortTrigger}
            onClick={() => onSort(colId)}
          >
            <span>{label}</span>
            <span className={isSorted ? styles.sortArrow : styles.sortArrowMuted} aria-hidden="true">
              {isSorted ? (activeSortDir === "asc" ? "↑" : "↓") : "↕"}
            </span>
          </button>
        ) : (
          <span className={styles.staticLabel}>{label}</span>
        )}
        <FinanceIndicatorHelpButton definition={resolvedDef} compact />
        {extraAfter}
      </div>
    </th>
  );
}

export function FinanceResetColumnsButton({
  visible,
  onReset,
}: {
  visible: boolean;
  onReset: () => void;
}) {
  if (!visible) return null;
  return (
    <button
      type="button"
      className={styles.resetOrderBtn}
      onClick={onReset}
      title="Remettre les colonnes dans leur ordre initial"
    >
      <RotateCcw size={11} />
      <span>Réinitialiser l&apos;ordre des colonnes</span>
    </button>
  );
}


export type FinanceInteractiveCol<Row> = {
  id: string;
  label: ReactNode;
  plainTitle?: string;
  termId?: string;
  helpDefinition?: FinanceTermDefinition | null;
  fallbackHelpSummary?: string;
  align?: "left" | "right" | "center";
  thClassName?: string;
  thStyle?: React.CSSProperties;
  extraAfter?: ReactNode;
  tdClassName?: string | ((row: Row) => string | undefined);
  tdTitle?: (row: Row) => string | undefined;
  onCellClick?: (e: React.MouseEvent<HTMLTableCellElement>, row: Row) => void;
  sortable?: boolean;
  sortValue?: (row: Row) => number | string | null | undefined;
  renderCell: (row: Row) => ReactNode;
  renderFooter?: () => ReactNode;
};

export function FinanceInteractiveDataTable<Row>({
  tableId,
  rows,
  rowId,
  columns,
  defaultSortCol = null,
  defaultSortDir = "desc",
  externalSortCol,
  externalSortDir,
  onExternalSort,
  tableClassName,
  wrapClassName,
  rowClassName,
  onRowClick,
  rowTitle,
}: {
  tableId: string;
  rows: readonly Row[];
  rowId: (row: Row) => string;
  columns: ReadonlyArray<FinanceInteractiveCol<Row>>;
  defaultSortCol?: string | null;
  defaultSortDir?: "asc" | "desc";
  externalSortCol?: string | null;
  externalSortDir?: "asc" | "desc";
  onExternalSort?: (colId: string) => void;
  tableClassName?: string;
  wrapClassName?: string;
  rowClassName?: (row: Row) => string | undefined;
  onRowClick?: (row: Row) => void;
  rowTitle?: (row: Row) => string | undefined;
}) {
  const availIds = useMemo(() => columns.map(c => c.id), [columns]);
  const {
    orderedColumns,
    isCustomOrder,
    resetColumnOrder,
    sortCol: localSortCol,
    sortDir: localSortDir,
    toggleSort: localToggleSort,
    getDragProps,
  } = useTableColumnOrderAndSort({
    tableId,
    availableColumns: availIds,
    defaultSortCol,
    defaultSortDir,
  });

  const colById = useMemo(() => {
    const m = new Map<string, FinanceInteractiveCol<Row>>();
    for (const c of columns) m.set(c.id, c);
    return m;
  }, [columns]);

  const activeCols = useMemo(
    () => orderedColumns.map(id => colById.get(id)).filter((c): c is FinanceInteractiveCol<Row> => Boolean(c)),
    [colById, orderedColumns],
  );

  const effSortCol = onExternalSort ? (externalSortCol ?? null) : localSortCol;
  const effSortDir = onExternalSort ? (externalSortDir ?? "desc") : localSortDir;
  const effOnSort = onExternalSort || localToggleSort;

  const sortedRows = useMemo(() => {
    if (onExternalSort) return rows;
    const getters: Record<string, ((row: Row) => number | string | null | undefined) | undefined> = {};
    for (const c of columns) {
      if (c.sortValue) getters[c.id] = c.sortValue;
    }
    return sortRowsNullLast(rows, localSortCol, localSortDir, getters);
  }, [columns, localSortCol, localSortDir, onExternalSort, rows]);

  const hasFooter = useMemo(() => activeCols.some(c => Boolean(c.renderFooter)), [activeCols]);

  return (
    <div className={wrapClassName}>
      {isCustomOrder && (
        <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 6 }}>
          <FinanceResetColumnsButton visible={isCustomOrder} onReset={resetColumnOrder} />
        </div>
      )}
      <table className={tableClassName}>
        <thead>
          <tr>
            {activeCols.map(col => {
              const drag = getDragProps(col.id);
              const canSort = col.sortable !== false && (Boolean(col.sortValue) || Boolean(onExternalSort));
              return (
                <FinanceColumnHeader
                  key={col.id}
                  colId={col.id}
                  label={col.label}
                  plainTitle={col.plainTitle}
                  termId={col.termId ?? col.id}
                  helpDefinition={col.helpDefinition}
                  fallbackHelpSummary={col.fallbackHelpSummary}
                  align={col.align}
                  className={col.thClassName}
                  style={col.thStyle}
                  extraAfter={col.extraAfter}
                  sortable={canSort}
                  activeSortCol={effSortCol}
                  activeSortDir={effSortDir}
                  onSort={effOnSort}
                  {...drag}
                />
              );
            })}
          </tr>
        </thead>
        <tbody>
          {sortedRows.map(row => (
            <tr
              key={rowId(row)}
              className={rowClassName ? rowClassName(row) : undefined}
              onClick={onRowClick ? () => onRowClick(row) : undefined}
              title={rowTitle ? rowTitle(row) : undefined}
            >
              {activeCols.map(col => {
                const tdCls = typeof col.tdClassName === "function" ? col.tdClassName(row) : col.tdClassName;
                return (
                  <td
                    key={col.id}
                    className={tdCls}
                    title={col.tdTitle ? col.tdTitle(row) : undefined}
                    onClick={col.onCellClick ? e => col.onCellClick!(e, row) : undefined}
                  >
                    {col.renderCell(row)}
                  </td>
                );
              })}
            </tr>
          ))}
          {hasFooter && (
            <tr>
              {activeCols.map(col => {
                const tdCls = typeof col.tdClassName === "string" ? col.tdClassName : undefined;
                return (
                  <td key={col.id} className={tdCls}>
                    {col.renderFooter ? col.renderFooter() : null}
                  </td>
                );
              })}
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
