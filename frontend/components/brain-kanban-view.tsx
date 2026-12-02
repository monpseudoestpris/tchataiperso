"use client";

import { ArrowRight, Kanban, Table2 } from "lucide-react";
import { useMemo, useState } from "react";
import { updateBrainNote, type BrainNoteSummary, type EpistemicStatus } from "@/lib/brain-api";
import styles from "./brain-views.module.css";

type GroupBy = "kanban_column" | "status" | "project";

export interface BrainKanbanViewProps {
  notes: BrainNoteSummary[];
  onOpenNote: (noteId: string) => void;
  onMutated: () => Promise<void>;
}

const DEFAULT_KANBAN_COLS = ["À faire", "En cours", "En revue", "Terminé"];
const STATUS_COLS: { id: EpistemicStatus; label: string }[] = [
  { id: "seed", label: "Graine" },
  { id: "sprout", label: "Pousse" },
  { id: "evergreen", label: "Ancré" },
  { id: "archive", label: "Archive" },
];

export function BrainKanbanView({ notes, onOpenNote, onMutated }: BrainKanbanViewProps) {
  const [display, setDisplay] = useState<"kanban" | "table">("kanban");
  const [groupBy, setGroupBy] = useState<GroupBy>("kanban_column");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [dragNoteId, setDragNoteId] = useState<string | null>(null);

  const columns = useMemo(() => {
    if (groupBy === "status") {
      return STATUS_COLS.map((c) => ({
        id: c.id,
        label: c.label,
        items: notes.filter((n) => n.status === c.id),
      }));
    }
    if (groupBy === "project") {
      const names = Array.from(new Set(notes.map((n) => n.project || "Sans projet"))).sort();
      return names.map((name) => ({
        id: name === "Sans projet" ? "" : name,
        label: name,
        items: notes.filter((n) => (n.project || "Sans projet") === name),
      }));
    }
    const extraCols = Array.from(
      new Set(notes.map((n) => n.kanban_column).filter((c) => c && !DEFAULT_KANBAN_COLS.includes(c))),
    ).sort();
    const allCols = ["", ...DEFAULT_KANBAN_COLS, ...extraCols];
    return allCols.map((col) => ({
      id: col,
      label: col || "Non classé",
      items: notes.filter((n) => (n.kanban_column || "") === col),
    }));
  }, [notes, groupBy]);

  const moveNoteToColumn = async (noteId: string, colId: string) => {
    setBusyId(noteId);
    try {
      if (groupBy === "status") {
        await updateBrainNote(noteId, { status: colId as EpistemicStatus });
      } else if (groupBy === "project") {
        await updateBrainNote(noteId, { project: colId });
      } else {
        await updateBrainNote(noteId, { kanban_column: colId });
      }
      await onMutated();
    } finally {
      setBusyId(null);
      setDragNoteId(null);
    }
  };

  return (
    <div className={styles.viewRoot}>
      <div className={styles.viewToolbar}>
        <div className={styles.segGroup}>
          <button
            type="button"
            className={`${styles.segBtn} ${display === "kanban" ? styles.segBtnActive : ""}`}
            onClick={() => setDisplay("kanban")}
          >
            <Kanban size={14} aria-hidden="true" />
            <span>Kanban</span>
          </button>
          <button
            type="button"
            className={`${styles.segBtn} ${display === "table" ? styles.segBtnActive : ""}`}
            onClick={() => setDisplay("table")}
          >
            <Table2 size={14} aria-hidden="true" />
            <span>Tableau</span>
          </button>
        </div>

        {display === "kanban" && (
          <label className={styles.inlineLabel}>
            <span>Grouper par</span>
            <select
              className={styles.toolbarSelect}
              value={groupBy}
              onChange={(e) => setGroupBy(e.target.value as GroupBy)}
            >
              <option value="kanban_column">Colonne Kanban (YAML)</option>
              <option value="status">Statut épistémique</option>
              <option value="project">Projet</option>
            </select>
          </label>
        )}

        <span className={styles.toolbarMeta}>{notes.length} notes</span>
      </div>

      {display === "table" ? (
        <div className={styles.tableWrap}>
          <table className={styles.dataTable}>
            <thead>
              <tr>
                <th>Titre</th>
                <th>Statut</th>
                <th>Carnet</th>
                <th>Projet</th>
                <th>Colonne</th>
                <th>Date</th>
                <th>Tâches</th>
              </tr>
            </thead>
            <tbody>
              {notes.map((n) => (
                <tr key={n.note_id}>
                  <td>
                    <button type="button" className={styles.tableLink} onClick={() => onOpenNote(n.note_id)}>
                      {n.title}
                    </button>
                  </td>
                  <td>{n.status}</td>
                  <td>{n.folder || "Racine"}</td>
                  <td>{n.project || "—"}</td>
                  <td>{n.kanban_column || "—"}</td>
                  <td className={styles.numCell}>{n.date || "—"}</td>
                  <td className={styles.numCell}>
                    {n.task_total > 0 ? `${n.task_done}/${n.task_total}` : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className={styles.kanbanBoard}>
          {columns.map((col, colIdx) => (
            <div
              key={col.id || "__unassigned__"}
              className={styles.kanbanCol}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (dragNoteId) void moveNoteToColumn(dragNoteId, col.id);
              }}
            >
              <div className={styles.kanbanColHeader}>
                <span>{col.label}</span>
                <span className={styles.colBadge}>{col.items.length}</span>
              </div>
              <div className={styles.kanbanColBody}>
                {col.items.map((n) => (
                  <div
                    key={n.note_id}
                    className={styles.kanbanCard}
                    draggable
                    onDragStart={() => setDragNoteId(n.note_id)}
                  >
                    <button type="button" className={styles.kanbanCardTitle} onClick={() => onOpenNote(n.note_id)}>
                      {n.title}
                    </button>
                    <div className={styles.kanbanCardMeta}>
                      <span>{n.folder || "Racine"}</span>
                      {n.date && <span>{n.date}</span>}
                      {n.task_total > 0 && (
                        <span>
                          {n.task_done}/{n.task_total}
                        </span>
                      )}
                    </div>
                    {colIdx + 1 < columns.length && (
                      <button
                        type="button"
                        className={styles.kanbanMoveBtn}
                        disabled={busyId === n.note_id}
                        onClick={() => void moveNoteToColumn(n.note_id, columns[colIdx + 1].id)}
                        title={`Déplacer vers ${columns[colIdx + 1].label}`}
                      >
                        <span>{columns[colIdx + 1].label}</span>
                        <ArrowRight size={12} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
