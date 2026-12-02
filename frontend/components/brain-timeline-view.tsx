"use client";

import { Calendar, Layers } from "lucide-react";
import { useMemo, useState } from "react";
import type { BrainNoteSummary } from "@/lib/brain-api";
import styles from "./brain-views.module.css";

export interface BrainTimelineViewProps {
  notes: BrainNoteSummary[];
  onOpenNote: (noteId: string) => void;
}

export function BrainTimelineView({ notes, onOpenNote }: BrainTimelineViewProps) {
  const [sortMode, setSortMode] = useState<"date" | "order">("date");

  const { tracks, undated } = useMemo(() => {
    const dated: BrainNoteSummary[] = [];
    const rest: BrainNoteSummary[] = [];
    for (const n of notes) {
      if (sortMode === "date" ? Boolean(n.date) : n.order !== null) {
        dated.push(n);
      } else {
        rest.push(n);
      }
    }
    dated.sort((a, b) => {
      if (sortMode === "order") {
        return (a.order ?? 0) - (b.order ?? 0);
      }
      return a.date.localeCompare(b.date) || (a.order ?? 0) - (b.order ?? 0);
    });

    const grouped = new Map<string, BrainNoteSummary[]>();
    for (const n of dated) {
      const track = n.project || n.folder || "Fil principal";
      const list = grouped.get(track) ?? [];
      list.push(n);
      grouped.set(track, list);
    }
    return {
      tracks: Array.from(grouped.entries()).map(([name, items]) => ({ name, items })),
      undated: rest,
    };
  }, [notes, sortMode]);

  return (
    <div className={styles.viewRoot}>
      <div className={styles.viewToolbar}>
        <div className={styles.segGroup}>
          <button
            type="button"
            className={`${styles.segBtn} ${sortMode === "date" ? styles.segBtnActive : ""}`}
            onClick={() => setSortMode("date")}
          >
            <Calendar size={14} aria-hidden="true" />
            <span>Chronologie (date)</span>
          </button>
          <button
            type="button"
            className={`${styles.segBtn} ${sortMode === "order" ? styles.segBtnActive : ""}`}
            onClick={() => setSortMode("order")}
          >
            <Layers size={14} aria-hidden="true" />
            <span>Ordre narratif (order)</span>
          </button>
        </div>
        <span className={styles.toolbarMeta}>
          {tracks.length} piste(s) · {undated.length} sans repère
        </span>
      </div>

      <div className={styles.timelineWrap}>
        {tracks.length === 0 ? (
          <div className={styles.emptyBox}>
            Ajoutez un champ <code>date</code> (ex. <code>2026-12-01</code>) ou <code>order</code> dans le bandeau YAML
            de vos notes pour les projeter sur la Timeline multi-pistes.
          </div>
        ) : (
          tracks.map((track) => (
            <section key={track.name} className={styles.timelineTrack}>
              <h3 className={styles.trackTitle}>{track.name}</h3>
              <div className={styles.trackRail}>
                {track.items.map((n) => (
                  <button
                    key={n.note_id}
                    type="button"
                    className={styles.timelineNode}
                    onClick={() => onOpenNote(n.note_id)}
                  >
                    <span className={styles.timelineStamp}>
                      {sortMode === "date" ? n.date : `#${n.order}`}
                    </span>
                    <span className={styles.timelineTitle}>{n.title}</span>
                    <span className={styles.timelineStatus}>{n.status}</span>
                  </button>
                ))}
              </div>
            </section>
          ))
        )}

        {undated.length > 0 && (
          <section className={styles.timelineTrack}>
            <h3 className={styles.trackTitle}>Notes sans {sortMode === "date" ? "date" : "ordre narratif"}</h3>
            <div className={styles.undatedChips}>
              {undated.slice(0, 30).map((n) => (
                <button
                  key={n.note_id}
                  type="button"
                  className={styles.undatedChip}
                  onClick={() => onOpenNote(n.note_id)}
                >
                  {n.title}
                </button>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
