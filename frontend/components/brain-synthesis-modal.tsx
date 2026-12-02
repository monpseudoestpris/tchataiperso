"use client";

import { BookOpenCheck, Folder, Layers, Search, Sparkles, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { synthesizeBrainNotes, type BrainNoteSummary } from "@/lib/brain-api";
import styles from "./brain-studio.module.css";

export interface BrainSynthesisModalProps {
  open: boolean;
  notes: BrainNoteSummary[];
  onClose: () => void;
  onSynthesized: (noteId: string, title: string) => Promise<void>;
}

export function BrainSynthesisModal({
  open,
  notes,
  onClose,
  onSynthesized,
}: BrainSynthesisModalProps) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [filterQ, setFilterQ] = useState("");
  const [title, setTitle] = useState("");
  const [folder, setFolder] = useState("Synthèses");
  const [topicFocus, setTopicFocus] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const filteredNotes = useMemo(() => {
    const q = filterQ.trim().toLowerCase();
    return notes
      .filter((n) => n.status !== "archive")
      .filter((n) => !q || n.title.toLowerCase().includes(q) || n.folder.toLowerCase().includes(q));
  }, [notes, filterQ]);

  if (!open) return null;

  const toggleId = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : prev.length < 12 ? [...prev, id] : prev,
    );
  };

  const handleGenerate = async () => {
    if (selectedIds.length < 2 || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await synthesizeBrainNotes({
        note_ids: selectedIds,
        title: title.trim(),
        folder: folder.trim() || "Synthèses",
        topic_focus: topicFocus.trim(),
      });
      await onSynthesized(res.note_id, res.title);
      setSelectedIds([]);
      setTitle("");
      setTopicFocus("");
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible de générer la synthèse.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={styles.modalBackdrop} onClick={onClose}>
      <div
        className={styles.modalCard}
        style={{ width: "min(680px, 94vw)" }}
        role="dialog"
        aria-modal="true"
        aria-label="Dossier de synthèse multi-sources"
        onClick={(e) => e.stopPropagation()}
      >
        <div className={styles.modalHeader}>
          <span className={styles.modalTitle}>
            <Layers size={15} className={styles.inboxIcon} aria-hidden="true" />
            <span>Dossier de synthèse multi-sources</span>
            <span className={styles.relBadge} style={{ marginLeft: 6, fontVariantNumeric: "tabular-nums" }}>
              {selectedIds.length}/12 sélectionnées
            </span>
          </span>
          <button type="button" className={styles.ghostIconBtn} onClick={onClose} aria-label="Fermer">
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <p className={styles.modalSub}>
          Sélectionnez 2 à 12 notes, cours PDF ou vidéos YouTube pour produire une fiche unique où chaque affirmation cite sa source exacte (page ou seconde).
        </p>

        {error && <div className={styles.modalError}>{error}</div>}

        <div className={styles.triageRow}>
          <input
            type="text"
            className={styles.propInput}
            style={{ flex: 1 }}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Titre du dossier (optionnel, généré sinon)"
            aria-label="Titre du dossier de synthèse"
          />
          <span className={styles.folderBadge}>
            <Folder size={13} aria-hidden="true" />
            <input
              type="text"
              className={styles.folderInlineInput}
              value={folder}
              onChange={(e) => setFolder(e.target.value)}
              placeholder="Synthèses"
              aria-label="Dossier de destination"
            />
          </span>
        </div>

        <input
          type="text"
          className={styles.propInput}
          value={topicFocus}
          onChange={(e) => setTopicFocus(e.target.value)}
          placeholder="Angle ou question directrice (optionnel, ex. comparer les règles de sortie)…"
          aria-label="Angle de synthèse"
        />

        <div className={styles.triageRow}>
          <Search size={14} aria-hidden="true" />
          <input
            type="text"
            className={styles.propInput}
            style={{ flex: 1 }}
            value={filterQ}
            onChange={(e) => setFilterQ(e.target.value)}
            placeholder="Filtrer vos notes, cours et vidéos…"
            aria-label="Filtrer les sources"
          />
        </div>

        <div
          className={styles.noteList}
          style={{ maxHeight: 240, overflowY: "auto", padding: "4px 2px" }}
        >
          {filteredNotes.length === 0 ? (
            <p className={styles.wikiEmpty}>Aucune note disponible.</p>
          ) : (
            filteredNotes.map((n) => {
              const checked = selectedIds.includes(n.note_id);
              return (
                <label key={n.note_id} className={styles.taskRow} style={{ alignItems: "center" }}>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleId(n.note_id)}
                  />
                  <div style={{ flex: 1, minWidth: 0, display: "flex", justifyContent: "space-between", gap: 8 }}>
                    <span style={{ fontWeight: checked ? 600 : 450 }}>{n.title}</span>
                    <span className={styles.countBadge}>{n.folder || "Racine"}</span>
                  </div>
                </label>
              );
            })
          )}
        </div>

        <div className={styles.modalFooter}>
          <button type="button" className={styles.iconBtn} onClick={onClose}>
            Annuler
          </button>
          <button
            type="button"
            className={`${styles.iconBtn} ${styles.iconBtnPrimary}`}
            disabled={selectedIds.length < 2 || busy}
            onClick={() => void handleGenerate()}
          >
            {busy ? <Sparkles size={14} aria-hidden="true" /> : <BookOpenCheck size={14} aria-hidden="true" />}
            <span>
              {busy
                ? "Synthèse croisée en cours…"
                : `Générer la synthèse (${selectedIds.length} source${selectedIds.length > 1 ? "s" : ""})`}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
