"use client";

import { Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import {
  fetchBrainFolderTable,
  patchBrainNoteProperty,
  runBrainFolderTableCommand,
  type BrainFolderTable,
} from "@/lib/brain-api";
import styles from "./brain-views.module.css";

export interface BrainFolderTableViewProps {
  folder: string;
  onOpenNote: (noteId: string) => void;
}

export function BrainFolderTableView({ folder, onOpenNote }: BrainFolderTableViewProps) {
  const [table, setTable] = useState<BrainFolderTable | null>(null);
  const [command, setCommand] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editingCell, setEditingCell] = useState<{ noteId: string; col: string; val: string } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void fetchBrainFolderTable({ folder }, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) {
          setTable(data);
          setError(null);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setError(err instanceof Error ? err.message : "Impossible de charger le tableau.");
        }
      });
    return () => controller.abort();
  }, [folder]);

  const handleCommandSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cmd = command.trim();
    if (!cmd || busy) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await runBrainFolderTableCommand(folder, cmd);
      setTable(updated);
      setCommand("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Commande non reconnue.");
    } finally {
      setBusy(false);
    }
  };

  const handleCommitCell = async () => {
    if (!editingCell) return;
    const { noteId, col, val } = editingCell;
    setEditingCell(null);
    try {
      const parsedVal: string | number = val !== "" && !Number.isNaN(Number(val)) ? Number(val) : val;
      await patchBrainNoteProperty(noteId, col, parsedVal);
      const refreshed = await fetchBrainFolderTable({
        folder,
        sort_by: table?.sort_by,
        sort_dir: table?.sort_dir,
      });
      setTable(refreshed);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible de mettre à jour la cellule.");
    }
  };

  return (
    <div className={styles.viewRoot}>
      <form className={styles.viewToolbar} onSubmit={handleCommandSubmit}>
        <Sparkles size={14} aria-hidden="true" />
        <input
          type="text"
          className={styles.toolbarInput}
          style={{ flex: "1 1 300px" }}
          placeholder="Commande naturelle : « Ajoute une colonne Date de fin et trie par note »…"
          value={command}
          onChange={(e) => setCommand(e.target.value)}
        />
        <button type="submit" className={`${styles.toolbarBtn} ${styles.toolbarBtnPrimary}`} disabled={busy || !command.trim()}>
          {busy ? "Application…" : "Appliquer"}
        </button>
        <span className={styles.toolbarMeta}>
          {folder || "Toutes les notes"} · {table?.rows.length ?? 0} fiche(s)
        </span>
      </form>

      {error && <div className={styles.liveBlockError} style={{ padding: "8px 16px" }}>{error}</div>}

      <div className={styles.tableWrap}>
        {!table || table.rows.length === 0 ? (
          <div className={styles.emptyBox}>
            Aucune note dans ce dossier. Créez ou capturez des fiches : les colonnes du tableau apparaissent
            automatiquement depuis leurs propriétés.
          </div>
        ) : (
          <table className={styles.dataTable}>
            <thead>
              <tr>
                <th>Titre</th>
                {table.columns.map((col) => (
                  <th key={col}>{col.replace(/_/g, " ")}</th>
                ))}
                <th>Tâches</th>
              </tr>
            </thead>
            <tbody>
              {table.rows.map((row) => (
                <tr key={row.note_id}>
                  <td>
                    <button type="button" className={styles.tableLink} onClick={() => onOpenNote(row.note_id)}>
                      {row.title}
                    </button>
                  </td>
                  {table.columns.map((col) => {
                    const isEditing = editingCell?.noteId === row.note_id && editingCell.col === col;
                    const rawVal = row.properties[col] ?? "";
                    const strVal = rawVal === null || rawVal === undefined ? "" : String(rawVal);
                    return (
                      <td
                        key={col}
                        onClick={() => {
                          if (!isEditing) setEditingCell({ noteId: row.note_id, col, val: strVal });
                        }}
                        style={{ cursor: "text" }}
                      >
                        {isEditing ? (
                          <input
                            type="text"
                            className={styles.toolbarInput}
                            value={editingCell.val}
                            autoFocus
                            onChange={(e) => setEditingCell({ ...editingCell, val: e.target.value })}
                            onBlur={() => void handleCommitCell()}
                            onKeyDown={(e) => {
                              if (e.code === "Enter") void handleCommitCell();
                              if (e.code === "Escape") setEditingCell(null);
                            }}
                          />
                        ) : (
                          strVal || <span style={{ opacity: 0.35 }}>—</span>
                        )}
                      </td>
                    );
                  })}
                  <td className={styles.numCell}>
                    {row.task_total > 0 ? `${row.task_done}/${row.task_total}` : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
