"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronUp,
  FolderPlus,
  GripVertical,
  LineChart,
  LoaderCircle,
  Maximize2,
  Minimize2,
  PanelRightClose,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Sparkles,
  StickyNote,
  Trash2,
  X,
} from "lucide-react";

import { FinanceIndicatorHelpButton } from "@/components/finance-info-tip";
import { reorderColumnList } from "@/components/finance-reorderable-th";
import { FinanceWatchlistColumnPicker } from "@/components/finance-watchlist-column-picker";
import type { FinanceWatchlistMeta, ScreenerTimeframe, WatchlistItem } from "@/lib/api";
import {
  WATCHLIST_COLUMN_BY_KEY,
  compareWatchlistItemsByColumn,
  formatWatchlistCellValue,
  getWatchlistCellRawValue,
  hasTechnicalColumns,
  loadSavedWatchlistColumns,
  saveWatchlistColumns,
  type WatchlistColumnDef,
} from "@/lib/finance-watchlist-columns";
import styles from "./finance-watchlist-table.module.css";
import { OFFLINE_DISABLED_REASON, useOfflineMode } from "@/lib/offline-mode";

const TIMEFRAME_PILLS: ReadonlyArray<{ key: ScreenerTimeframe; label: string }> = [
  { key: "day", label: "Jour" },
  { key: "week", label: "Sem." },
  { key: "month", label: "Mois" },
  { key: "quarter", label: "3M" },
];

type FinanceWatchlistTableProps = {
  lists: FinanceWatchlistMeta[];
  activeListId: string | null;
  items: WatchlistItem[];
  loading: boolean;
  selectedSymbol?: string | null;
  inSidebar?: boolean;
  sidebarWide?: boolean;
  isFullscreen?: boolean;
  timeframe?: ScreenerTimeframe;
  onChangeTimeframe?: (tf: ScreenerTimeframe) => void;
  selectedColumns?: string[];
  onChangeColumns?: (next: string[]) => void;
  onToggleFullscreen?: () => void;
  onToggleSidebarWide?: () => void;
  onCollapseSidebar?: () => void;
  onSelectList: (listId: string) => void;
  onCreateList: (name: string) => Promise<void>;
  onRenameList: (listId: string, name: string) => Promise<void>;
  onDeleteList: (listId: string) => Promise<void>;
  onSelectStock: (item: WatchlistItem) => void;
  onAddStock: (query: string) => Promise<void>;
  onUpdateItemNote?: (itemId: string, note: string) => Promise<void>;
  onRemoveStock: (id: string) => Promise<void>;
  onReorderItems?: (orderedIds: string[]) => Promise<void>;
  onRefresh: () => void;
  onSeedDefaults: () => Promise<void>;
};

function WatchlistSparkline({ points }: { points?: number[] }) {
  if (!points || points.length < 2) {
    return <span className="finance-perf-na">—</span>;
  }
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const w = 68;
  const h = 22;
  const coords = points
    .map((p, i) => {
      const x = (i / (points.length - 1)) * w;
      const y = h - 2 - ((p - min) / span) * (h - 4);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  const isUp = points[points.length - 1] >= points[0];
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className={styles.sparkline} aria-hidden="true">
      <polyline
        fill="none"
        stroke={isUp ? "var(--status-success-ink, #10b981)" : "var(--status-danger-ink, #f43f5e)"}
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={coords}
      />
    </svg>
  );
}

function IndicatorCell({ col, item }: { col: WatchlistColumnDef; item: WatchlistItem }) {
  if (col.format === "sparkline") {
    return <WatchlistSparkline points={item.sparkline} />;
  }
  const raw = getWatchlistCellRawValue(item, col.key);
  if (col.key === "price") {
    if (typeof raw !== "number" || !Number.isFinite(raw)) {
      return <span className="finance-perf-na">—</span>;
    }
    return (
      <strong className={`finance-wl-price ${styles.tabular}`}>
        {raw.toFixed(2)} <small>{item.currency}</small>
      </strong>
    );
  }
  const formatted = formatWatchlistCellValue(col, raw);
  if (formatted.text === "—") {
    return <span className="finance-perf-na">—</span>;
  }
  if (formatted.pill) {
    const cls =
      formatted.tone === "up"
        ? "is-up"
        : formatted.tone === "down"
          ? "is-down"
          : formatted.tone === "warn"
            ? styles.pillWarn
            : "is-flat";
    return <span className={`finance-perf-pill ${styles.tabular} ${cls}`}>{formatted.text}</span>;
  }
  if (col.format === "text") {
    return (
      <span className={styles.textCell} title={formatted.text}>
        {formatted.text}
      </span>
    );
  }
  const toneClass =
    formatted.tone === "up"
      ? styles.toneUp
      : formatted.tone === "down"
        ? styles.toneDown
        : formatted.tone === "warn"
          ? styles.toneWarn
          : "";
  return <span className={`${styles.metricValue} ${styles.tabular} ${toneClass}`}>{formatted.text}</span>;
}

export function FinanceWatchlistTable({
  lists,
  activeListId,
  items,
  loading,
  selectedSymbol,
  inSidebar = false,
  sidebarWide = false,
  isFullscreen = false,
  timeframe = "day",
  onChangeTimeframe,
  selectedColumns: controlledColumns,
  onChangeColumns: onControlledColumnsChange,
  onToggleFullscreen,
  onToggleSidebarWide,
  onCollapseSidebar,
  onSelectList,
  onCreateList,
  onRenameList,
  onDeleteList,
  onSelectStock,
  onAddStock,
  onUpdateItemNote,
  onRemoveStock,
  onReorderItems,
  onRefresh,
  onSeedDefaults,
}: FinanceWatchlistTableProps) {
  const [newQuery, setNewQuery] = useState("");
  const [filterText, setFilterText] = useState("");
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [reordering, setReordering] = useState(false);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ id: string; position: "before" | "after" } | null>(null);
  const [sortKey, setSortKey] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [creatingList, setCreatingList] = useState(false);
  const [newListName, setNewListName] = useState("");
  const [renamingListId, setRenamingListId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [listBusy, setListBusy] = useState(false);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState("");
  const { isOffline } = useOfflineMode();
  const [savingNoteId, setSavingNoteId] = useState<string | null>(null);
  const [internalColumns, setInternalColumns] = useState<string[]>(() => loadSavedWatchlistColumns());
  const selectedColumns = controlledColumns ?? internalColumns;
  const [pickerOpen, setPickerOpen] = useState(false);

  const activeList = useMemo(
    () => lists.find(l => l.id === activeListId) || lists[0] || null,
    [lists, activeListId],
  );

  const activeColumnDefs = useMemo(() => {
    const defs: WatchlistColumnDef[] = [];
    for (const key of selectedColumns) {
      const def = WATCHLIST_COLUMN_BY_KEY.get(key);
      if (def) defs.push(def);
    }
    return defs;
  }, [selectedColumns]);

  const showTimeframeBar = useMemo(
    () => Boolean(onChangeTimeframe && hasTechnicalColumns(selectedColumns)),
    [onChangeTimeframe, selectedColumns],
  );

  function handleColumnsChange(next: string[]) {
    if (onControlledColumnsChange) {
      onControlledColumnsChange(next);
    } else {
      setInternalColumns(next);
      saveWatchlistColumns(next);
    }
    if (sortKey && sortKey !== "name" && !next.includes(sortKey)) {
      setSortKey(null);
    }
  }

  function handleHeaderDropByShortLabel(fromShort: string, toShort: string) {
    if (!fromShort || !toShort || fromShort === toShort) return;
    const fromIdx = activeColumnDefs.findIndex(d => d.shortLabel === fromShort);
    const toIdx = activeColumnDefs.findIndex(d => d.shortLabel === toShort);
    if (fromIdx < 0 || toIdx < 0) return;
    const fromColId = selectedColumns[fromIdx];
    const toColId = selectedColumns[toIdx];
    if (fromColId && toColId) {
      handleColumnsChange(reorderColumnList(selectedColumns, fromColId, toColId));
    }
  }

  const filteredItems = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      it =>
        it.name.toLowerCase().includes(q) ||
        it.symbol.toLowerCase().includes(q) ||
        (it.exchange || "").toLowerCase().includes(q) ||
        (it.sector || "").toLowerCase().includes(q) ||
        (it.note || "").toLowerCase().includes(q),
    );
  }, [items, filterText]);

  const sortedItems = useMemo(() => {
    if (!sortKey) return filteredItems;
    return [...filteredItems].sort((a, b) => compareWatchlistItemsByColumn(a, b, sortKey, sortDir));
  }, [filteredItems, sortKey, sortDir]);

  function toggleSort(key: string) {
    if (sortKey === key) {
      if (sortDir === "desc") {
        setSortDir("asc");
      } else {
        setSortKey(null);
      }
    } else {
      setSortKey(key);
      setSortDir(key === "name" || key === "sector" ? "asc" : "desc");
    }
  }

  async function handleAddSubmit(e: React.FormEvent) {
    e.preventDefault();
    const q = newQuery.trim();
    if (!q || adding) return;
    setAdding(true);
    setAddError(null);
    try {
      await onAddStock(q);
      setNewQuery("");
    } catch (err: unknown) {
      setAddError(err instanceof Error ? err.message : "Impossible d'ajouter cette action.");
    } finally {
      setAdding(false);
    }
  }

  async function handleRemove(e: React.MouseEvent, id: string) {
    e.stopPropagation();
    setRemovingId(id);
    setAddError(null);
    try {
      await onRemoveStock(id);
    } catch (err: unknown) {
      setAddError(err instanceof Error ? err.message : "Impossible de retirer cette action.");
    } finally {
      setRemovingId(null);
    }
  }

  const canReorder = Boolean(onReorderItems && sortKey === null && !filterText.trim() && items.length > 1);

  async function commitReorder(nextIds: string[]) {
    if (!onReorderItems || reordering) return;
    const currentIds = items.map(it => it.id);
    if (
      nextIds.length === currentIds.length &&
      nextIds.every((id, idx) => id === currentIds[idx])
    ) {
      return;
    }
    setReordering(true);
    setAddError(null);
    try {
      await onReorderItems(nextIds);
    } catch (err: unknown) {
      setAddError(err instanceof Error ? err.message : "Impossible d'enregistrer le nouvel ordre.");
    } finally {
      setReordering(false);
    }
  }

  function handleMoveStep(e: React.MouseEvent, index: number, delta: -1 | 1) {
    e.stopPropagation();
    if (!canReorder || reordering) return;
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= items.length) return;
    const nextIds = items.map(it => it.id);
    const [moved] = nextIds.splice(index, 1);
    nextIds.splice(targetIdx, 0, moved);
    void commitReorder(nextIds);
  }

  function handleRowDragStart(e: React.DragEvent<HTMLTableRowElement>, itemId: string) {
    if (!canReorder || reordering) {
      e.preventDefault();
      return;
    }
    setDraggingId(itemId);
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", itemId);
  }

  function handleRowDragOver(e: React.DragEvent<HTMLTableRowElement>, targetId: string) {
    if (!canReorder || !draggingId || draggingId === targetId) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const rect = e.currentTarget.getBoundingClientRect();
    const position: "before" | "after" = e.clientY < rect.top + rect.height / 2 ? "before" : "after";
    setDropTarget(prev =>
      prev && prev.id === targetId && prev.position === position ? prev : { id: targetId, position },
    );
  }

  function handleRowDrop(e: React.DragEvent<HTMLTableRowElement>, targetId: string) {
    e.preventDefault();
    const sourceId = draggingId || e.dataTransfer.getData("text/plain");
    const pos = dropTarget?.id === targetId ? dropTarget.position : "before";
    setDraggingId(null);
    setDropTarget(null);
    if (!canReorder || !sourceId || sourceId === targetId) return;
    const nextIds = items.map(it => it.id);
    const fromIdx = nextIds.indexOf(sourceId);
    const toIdx = nextIds.indexOf(targetId);
    if (fromIdx < 0 || toIdx < 0) return;
    nextIds.splice(fromIdx, 1);
    const adjustedTarget = fromIdx < toIdx ? toIdx - 1 : toIdx;
    const insertIdx = pos === "after" ? adjustedTarget + 1 : adjustedTarget;
    nextIds.splice(insertIdx, 0, sourceId);
    void commitReorder(nextIds);
  }

  function handleRowDragEnd() {
    setDraggingId(null);
    setDropTarget(null);
  }

  function startEditNote(e: React.MouseEvent, item: WatchlistItem) {
    e.stopPropagation();
    setEditingNoteId(item.id);
    setNoteDraft(item.note || "");
  }

  async function handleSaveNote(e: React.FormEvent, itemId: string) {
    e.preventDefault();
    e.stopPropagation();
    if (!onUpdateItemNote || savingNoteId === itemId) return;
    setSavingNoteId(itemId);
    setAddError(null);
    try {
      await onUpdateItemNote(itemId, noteDraft.trim());
      setEditingNoteId(null);
    } catch (err: unknown) {
      setAddError(err instanceof Error ? err.message : "Impossible d'enregistrer la note.");
    } finally {
      setSavingNoteId(null);
    }
  }

  function renderSortIcon(key: string) {
    if (sortKey !== key) return null;
    return sortDir === "asc" ? <ArrowUp size={11} /> : <ArrowDown size={11} />;
  }

  async function handleCreateListSubmit(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = newListName.trim();
    if (!cleaned || listBusy) return;
    setListBusy(true);
    setAddError(null);
    try {
      await onCreateList(cleaned);
      setNewListName("");
      setCreatingList(false);
    } catch (err: unknown) {
      setAddError(err instanceof Error ? err.message : "Impossible de créer la liste.");
    } finally {
      setListBusy(false);
    }
  }

  async function handleRenameSubmit(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = renameValue.trim();
    if (!cleaned || !renamingListId || listBusy) return;
    setListBusy(true);
    setAddError(null);
    try {
      await onRenameList(renamingListId, cleaned);
      setRenamingListId(null);
    } catch (err: unknown) {
      setAddError(err instanceof Error ? err.message : "Impossible de renommer la liste.");
    } finally {
      setListBusy(false);
    }
  }

  async function handleDeleteActiveList() {
    if (!activeList || lists.length <= 1 || listBusy) return;
    setListBusy(true);
    setAddError(null);
    try {
      await onDeleteList(activeList.id);
    } catch (err: unknown) {
      setAddError(err instanceof Error ? err.message : "Impossible de supprimer la liste.");
    } finally {
      setListBusy(false);
    }
  }

  const totalColSpan = activeColumnDefs.length + 1;

  return (
    <section
      className={`finance-watchlist-section ${inSidebar ? "is-sidebar" : ""} ${isFullscreen ? styles.fullscreenSection : ""}`}
      aria-label="Tableau de suivi des actions et fonds"
    >
      <div className={`finance-watchlist-header ${isFullscreen ? styles.fullscreenHeader : ""}`}>
        <div className="finance-watchlist-title">
          <span className="chart-icon-wrap">
            <LineChart size={15} />
          </span>
          <div>
            <strong>
              {activeList ? `${activeList.name} (${items.length})` : `Mon suivi (${items.length})`}
            </strong>
            <small>
              {isFullscreen
                ? "Vue plein écran personnalisable — cliquez sur une valeur pour ouvrir son analyse"
                : "Cliquez sur une ligne pour charger la courbe et les indicateurs"}
            </small>
          </div>
        </div>

        {inSidebar && (
          <div className="finance-wl-sidebar-head-btns">
            {onToggleFullscreen && (
              <button
                type="button"
                className="finance-wl-sidebar-icon-btn"
                onClick={onToggleFullscreen}
                title="Afficher la liste de suivi en plein écran"
                aria-label="Afficher la liste de suivi en plein écran"
              >
                <Maximize2 size={13} />
              </button>
            )}
            {onToggleSidebarWide && (
              <button
                type="button"
                className={`finance-wl-sidebar-icon-btn ${sidebarWide ? "active" : ""}`}
                onClick={onToggleSidebarWide}
                title={sidebarWide ? "Réduire la largeur de la barre" : "Élargir la barre pour voir toutes les colonnes"}
                aria-label={sidebarWide ? "Réduire la largeur" : "Élargir la largeur"}
              >
                <ArrowLeftRight size={13} />
              </button>
            )}
            {onCollapseSidebar && (
              <button
                type="button"
                className="finance-wl-sidebar-icon-btn"
                onClick={onCollapseSidebar}
                title="Rétracter les listes sur la droite"
                aria-label="Rétracter les listes de suivi"
              >
                <PanelRightClose size={14} />
              </button>
            )}
          </div>
        )}

        <div className={`finance-watchlist-controls ${isFullscreen ? styles.fullscreenControls : ""}`}>
          <form className="finance-watchlist-add-form" onSubmit={handleAddSubmit}>
            <input
              type="text"
              value={newQuery}
              onChange={e => setNewQuery(e.target.value)}
              placeholder={`Ajouter à « ${activeList?.name || "Suivi"} » (ex. SAN.PA, TSLA, FR0013202132.EUFUND)...`}
              disabled={adding}
            />
            <button type="submit" disabled={adding || !newQuery.trim()}>
              {adding ? <LoaderCircle size={13} className="spin" /> : <Plus size={13} />}
              <span>Suivre</span>
            </button>
          </form>

          {isFullscreen && (
            <div className={styles.filterInputWrap}>
              <Search size={13} className={styles.filterIcon} aria-hidden="true" />
              <input
                type="text"
                value={filterText}
                onChange={e => setFilterText(e.target.value)}
                placeholder="Filtrer dans la liste…"
                className={styles.filterInput}
                aria-label="Filtrer les valeurs affichées"
              />
              {filterText && (
                <button
                  type="button"
                  className={styles.filterClearBtn}
                  onClick={() => setFilterText("")}
                  aria-label="Effacer le filtre"
                >
                  <X size={12} />
                </button>
              )}
            </div>
          )}

          <div className={styles.toolbarGroup}>
            {showTimeframeBar && onChangeTimeframe && (
              <div className={styles.tfSwitcher} role="group" aria-label="Unité des indicateurs techniques">
                {TIMEFRAME_PILLS.map(tf => (
                  <button
                    key={tf.key}
                    type="button"
                    className={`${styles.tfBtn} ${timeframe === tf.key ? styles.tfBtnActive : ""}`}
                    onClick={() => onChangeTimeframe(tf.key)}
                    title={`Calculer les indicateurs techniques en unité ${tf.label}`}
                  >
                    {tf.label}
                  </button>
                ))}
              </div>
            )}

            <div className={styles.pickerAnchor}>
              <button
                type="button"
                className={`${styles.columnsBtn} ${pickerOpen ? styles.columnsBtnActive : ""}`}
                onClick={() => setPickerOpen(prev => !prev)}
                aria-expanded={pickerOpen}
                title="Choisir et réordonner les indicateurs affichés"
              >
                <SlidersHorizontal size={13} />
                <span>Indicateurs ({selectedColumns.length})</span>
              </button>
              {pickerOpen && (
                <FinanceWatchlistColumnPicker
                  selectedColumns={selectedColumns}
                  onChangeColumns={handleColumnsChange}
                  onClose={() => setPickerOpen(false)}
                />
              )}
            </div>

            <button
              type="button"
              className="finance-watchlist-refresh-btn"
              onClick={onRefresh}
              disabled={loading || isOffline}
              title={isOffline ? OFFLINE_DISABLED_REASON : "Actualiser les cours et évolutions"}
            >
              <RefreshCw size={13} className={loading ? "spin" : ""} />
              <span>Actualiser</span>
            </button>

            {isFullscreen && onToggleFullscreen && (
              <button
                type="button"
                className={styles.exitFullscreenBtn}
                onClick={onToggleFullscreen}
                title="Quitter le plein écran (Échap)"
              >
                <Minimize2 size={14} />
                <span>Quitter le plein écran</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Barre des listes personnalisées */}
      <div className="finance-wl-lists-bar">
        <div className="finance-wl-lists-tabs" role="tablist" aria-label="Listes d'actions personnalisées">
          {lists.map(wl => {
            const isActive = wl.id === (activeList?.id ?? activeListId);
            const count = isActive ? items.length : wl.items_count;
            if (renamingListId === wl.id) {
              return (
                <form key={wl.id} className="finance-wl-inline-form" onSubmit={handleRenameSubmit}>
                  <input
                    type="text"
                    value={renameValue}
                    onChange={e => setRenameValue(e.target.value)}
                    placeholder="Nom de la liste..."
                    maxLength={80}
                    autoFocus
                    disabled={listBusy}
                  />
                  <button type="submit" className="finance-wl-inline-ok" disabled={listBusy || !renameValue.trim()} title="Valider">
                    <Check size={12} />
                  </button>
                  <button type="button" className="finance-wl-inline-cancel" onClick={() => setRenamingListId(null)} title="Annuler">
                    <X size={12} />
                  </button>
                </form>
              );
            }
            return (
              <div key={wl.id} className={`finance-wl-tab-pill ${isActive ? "active" : ""}`}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  className="finance-wl-tab-btn"
                  onClick={() => onSelectList(wl.id)}
                >
                  <span>{wl.name}</span>
                  <span className="finance-wl-tab-count">{count}</span>
                </button>
                {isActive && (
                  <div className="finance-wl-tab-actions">
                    <button
                      type="button"
                      className="finance-wl-tab-icon-btn"
                      onClick={() => {
                        setRenamingListId(wl.id);
                        setRenameValue(wl.name);
                      }}
                      title="Renommer cette liste"
                      aria-label={`Renommer ${wl.name}`}
                    >
                      <Pencil size={11} />
                    </button>
                    {lists.length > 1 && (
                      <button
                        type="button"
                        className="finance-wl-tab-icon-btn is-del"
                        onClick={() => void handleDeleteActiveList()}
                        disabled={listBusy}
                        title="Supprimer cette liste"
                        aria-label={`Supprimer ${wl.name}`}
                      >
                        <Trash2 size={11} />
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          {creatingList ? (
            <form className="finance-wl-inline-form" onSubmit={handleCreateListSubmit}>
              <input
                type="text"
                value={newListName}
                onChange={e => setNewListName(e.target.value)}
                placeholder="Ex. Tech US, PEA Dividendes..."
                maxLength={80}
                autoFocus
                disabled={listBusy}
              />
              <button type="submit" className="finance-wl-inline-ok" disabled={listBusy || !newListName.trim()} title="Créer la liste">
                <Check size={12} />
              </button>
              <button type="button" className="finance-wl-inline-cancel" onClick={() => { setCreatingList(false); setNewListName(""); }} title="Annuler">
                <X size={12} />
              </button>
            </form>
          ) : (
            <button
              type="button"
              className="finance-wl-new-btn"
              onClick={() => {
                setCreatingList(true);
                setRenamingListId(null);
              }}
              title="Créer une nouvelle liste personnalisée"
            >
              <FolderPlus size={12} />
              <span>Nouvelle liste</span>
            </button>
          )}
        </div>
      </div>

      {addError && (
        <div className="finance-watchlist-error" role="alert">
          <AlertTriangle size={14} aria-hidden="true" />
          <span>{addError}</span>
        </div>
      )}

      {onReorderItems && sortKey !== null && items.length > 1 && (
        <div className={styles.sortNotice}>
          <span>Tri par colonne actif : revenez à l&apos;ordre manuel pour déplacer les actions.</span>
          <button
            type="button"
            className={styles.sortResetBtn}
            onClick={() => setSortKey(null)}
          >
            Ordre manuel
          </button>
        </div>
      )}

      <div className={`finance-table-wrapper finance-watchlist-table-wrap ${isFullscreen ? styles.fullscreenTableWrap : ""}`}>
        <table className={`finance-data-table finance-watchlist-table ${isFullscreen ? styles.fullscreenTable : ""}`}>
          <thead>
            <tr>
              <th className={isFullscreen ? styles.stickyColHead : undefined}>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 3 }}>
                  <button type="button" className="finance-sort-btn" onClick={() => toggleSort("name")}>
                    Action {renderSortIcon("name")}
                  </button>
                  <FinanceIndicatorHelpButton termKey="col_asset" compact />
                </span>
              </th>
              {activeColumnDefs.map(col => {
                const alignClass =
                  col.align === "center"
                    ? styles.colCenter
                    : col.align === "left"
                      ? styles.colLeft
                      : "is-num";
                const labelNode =
                  col.sortable !== false ? (
                    <button
                      type="button"
                      className="finance-sort-btn"
                      onClick={() => toggleSort(col.key)}
                      title={col.description}
                    >
                      {col.shortLabel} {renderSortIcon(col.key)}
                    </button>
                  ) : (
                    <span className={styles.nonSortHead} title={col.description}>
                      {col.shortLabel}
                    </span>
                  );
                return (
                  <th key={col.key} className={alignClass}>
                    {col.category === "technical" ? (
                      <span
                        draggable
                        style={{ display: "inline-flex", alignItems: "center", gap: 3, cursor: "grab" }}
                        onDragStart={e => {
                          e.stopPropagation();
                          e.dataTransfer.setData("text/wl-col", col.shortLabel);
                          e.dataTransfer.effectAllowed = "move";
                        }}
                        onDragOver={e => {
                          e.preventDefault();
                          e.stopPropagation();
                        }}
                        onDrop={e => {
                          e.preventDefault();
                          e.stopPropagation();
                          const fromShort = e.dataTransfer.getData("text/wl-col");
                          handleHeaderDropByShortLabel(fromShort, col.shortLabel);
                        }}
                      >
                        {labelNode}
                        <FinanceIndicatorHelpButton termKey={col.termKey ?? col.key} compact />
                      </span>
                    ) : (
                      <span
                        draggable
                        style={{ display: "inline-flex", alignItems: "center", gap: 3, cursor: "grab" }}
                        onDragStart={e => {
                          e.stopPropagation();
                          e.dataTransfer.setData("text/wl-col", col.shortLabel);
                          e.dataTransfer.effectAllowed = "move";
                        }}
                        onDragOver={e => {
                          e.preventDefault();
                          e.stopPropagation();
                        }}
                        onDrop={e => {
                          e.preventDefault();
                          e.stopPropagation();
                          const fromShort = e.dataTransfer.getData("text/wl-col");
                          handleHeaderDropByShortLabel(fromShort, col.shortLabel);
                        }}
                      >
                        {labelNode}
                        <FinanceIndicatorHelpButton
                          termKey={col.termKey}
                          definition={
                            col.termKey
                              ? undefined
                              : { title: col.label, summary: col.description }
                          }
                          compact
                        />
                      </span>
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {loading && items.length === 0 ? (
              <tr>
                <td colSpan={totalColSpan} className="finance-watchlist-empty-cell">
                  <LoaderCircle size={16} className="spin" /> Chargement de votre liste de suivi…
                </td>
              </tr>
            ) : sortedItems.length === 0 ? (
              <tr>
                <td colSpan={totalColSpan} className="finance-watchlist-empty-cell">
                  {filterText.trim() ? (
                    <span>Aucune valeur ne correspond à « {filterText.trim()} ».</span>
                  ) : (
                    <>
                      <span>Aucune action dans votre suivi. Ajoutez un ticker ci-dessus ou </span>
                      <button type="button" className="finance-inline-link-btn" onClick={() => void onSeedDefaults()}>
                        <Sparkles size={12} /> charger la sélection type (CAC 40 &amp; Tech)
                      </button>
                    </>
                  )}
                </td>
              </tr>
            ) : (
              sortedItems.map((item, rowIndex) => {
                const isSelected =
                  !!selectedSymbol &&
                  (selectedSymbol.toUpperCase() === item.symbol.toUpperCase() ||
                    selectedSymbol.toUpperCase() === item.eod_ticker.toUpperCase() ||
                    selectedSymbol.toUpperCase() === item.yahoo_symbol.toUpperCase());
                const isEufund =
                  item.exchange.toUpperCase() === "EUFUND" ||
                  item.eod_ticker.toUpperCase().endsWith(".EUFUND");
                const isDragging = draggingId === item.id;
                const dropClass =
                  dropTarget?.id === item.id
                    ? dropTarget.position === "before"
                      ? styles.rowDropBefore
                      : styles.rowDropAfter
                    : "";
                return (
                  <tr
                    key={item.id}
                    draggable={canReorder && !reordering && editingNoteId !== item.id}
                    onDragStart={e => handleRowDragStart(e, item.id)}
                    onDragOver={e => handleRowDragOver(e, item.id)}
                    onDrop={e => handleRowDrop(e, item.id)}
                    onDragEnd={handleRowDragEnd}
                    className={`finance-watchlist-row ${isSelected ? "is-selected" : ""} ${isDragging ? styles.rowDragging : ""} ${dropClass}`}
                    onClick={() => onSelectStock(item)}
                    title={`Cliquer pour ouvrir la courbe et les indicateurs de ${item.name}`}
                  >
                    <td className={isFullscreen ? styles.stickyColCell : undefined}>
                      <div className={styles.identityCell}>
                        {canReorder && (
                          <span
                            className={styles.dragHandle}
                            title="Glisser pour déplacer dans la liste"
                            aria-hidden="true"
                            onClick={e => e.stopPropagation()}
                          >
                            <GripVertical size={13} />
                          </span>
                        )}
                        <div className={`finance-wl-identity ${styles.identityMain}`}>
                          <strong className={styles.identityTitle} title={item.name}>
                            {item.name}
                          </strong>
                          <div className={styles.identityMetaRow}>
                            <div className="finance-wl-meta">
                              <span className="finance-symbol-tag">{item.symbol}</span>
                              {isEufund ? (
                                <span className="finance-wl-exch is-eufund">Fonds · EUFUND</span>
                              ) : (
                                item.exchange && <span className="finance-wl-exch">{item.exchange}</span>
                              )}
                            </div>
                            <div className={styles.rowActions} onClick={e => e.stopPropagation()}>
                              {canReorder && (
                                <>
                                  <button
                                    type="button"
                                    className={styles.iconBtn}
                                    onClick={e => handleMoveStep(e, rowIndex, -1)}
                                    disabled={reordering || rowIndex === 0}
                                    title={`Monter ${item.name}`}
                                    aria-label={`Monter ${item.name}`}
                                  >
                                    <ChevronUp size={12} />
                                  </button>
                                  <button
                                    type="button"
                                    className={styles.iconBtn}
                                    onClick={e => handleMoveStep(e, rowIndex, 1)}
                                    disabled={reordering || rowIndex === sortedItems.length - 1}
                                    title={`Descendre ${item.name}`}
                                    aria-label={`Descendre ${item.name}`}
                                  >
                                    <ChevronDown size={12} />
                                  </button>
                                </>
                              )}
                              <button
                                type="button"
                                className={`${styles.iconBtn} ${styles.removeBtn}`}
                                onClick={e => void handleRemove(e, item.id)}
                                disabled={removingId === item.id}
                                title={`Retirer ${item.name} de la liste`}
                                aria-label={`Retirer ${item.name}`}
                              >
                                {removingId === item.id ? <LoaderCircle size={12} className="spin" /> : <Trash2 size={12} />}
                              </button>
                            </div>
                          </div>
                          {editingNoteId === item.id ? (
                            <form
                              className="finance-wl-note-form"
                              onSubmit={e => void handleSaveNote(e, item.id)}
                              onClick={e => e.stopPropagation()}
                            >
                              <input
                                type="text"
                                value={noteDraft}
                                onChange={e => setNoteDraft(e.target.value)}
                                onKeyDown={e => {
                                  if (e.key === "Escape") {
                                    e.stopPropagation();
                                    setEditingNoteId(null);
                                  }
                                }}
                                placeholder="Note (nom du fonds, stratégie…)"
                                maxLength={240}
                                autoFocus
                                disabled={savingNoteId === item.id}
                              />
                              <button
                                type="submit"
                                className="finance-wl-inline-ok"
                                disabled={savingNoteId === item.id}
                                title="Enregistrer la note"
                                aria-label="Enregistrer la note"
                              >
                                {savingNoteId === item.id ? <LoaderCircle size={11} className="spin" /> : <Check size={11} />}
                              </button>
                              <button
                                type="button"
                                className="finance-wl-inline-cancel"
                                onClick={e => {
                                  e.stopPropagation();
                                  setEditingNoteId(null);
                                }}
                                title="Annuler"
                                aria-label="Annuler l'édition de note"
                              >
                                <X size={11} />
                              </button>
                            </form>
                          ) : (
                            <div className="finance-wl-note-row">
                              {item.note ? (
                                <button
                                  type="button"
                                  className="finance-wl-note-pill"
                                  onClick={e => startEditNote(e, item)}
                                  title={`${item.note} (cliquer pour modifier)`}
                                >
                                  <StickyNote size={10} />
                                  <span>{item.note}</span>
                                </button>
                              ) : (
                                onUpdateItemNote && (
                                  <button
                                    type="button"
                                    className="finance-wl-note-add-btn"
                                    onClick={e => startEditNote(e, item)}
                                    title="Ajouter une note personnelle"
                                    aria-label={`Ajouter une note à ${item.name}`}
                                  >
                                    <StickyNote size={10} />
                                    <span>+ Note</span>
                                  </button>
                                )
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    </td>
                    {activeColumnDefs.map(col => {
                      const alignClass =
                        col.align === "center"
                          ? styles.colCenter
                          : col.align === "left"
                            ? styles.colLeft
                            : "is-num";
                      return (
                        <td key={col.key} className={alignClass}>
                          <IndicatorCell col={col} item={item} />
                        </td>
                      );
                    })}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
