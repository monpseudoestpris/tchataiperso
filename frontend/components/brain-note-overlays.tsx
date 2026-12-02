"use client";

import { Plus, Sparkles, Sun, Tv } from "lucide-react";
import type { BrainBriefing, EpistemicStatus } from "@/lib/brain-api";
import { BrainTagsEditor } from "./brain-tags-editor";
import styles from "./brain-studio.module.css";

export function BrainEmptySheetState({
  onCreateNote,
  onOpenCapture,
  onOpenSavedVideos,
}: {
  onCreateNote: () => void;
  onOpenCapture: () => void;
  onOpenSavedVideos: () => void;
}) {
  return (
    <div className={styles.emptyState}>
      <p className={styles.emptyTitle}>Feuille blanche</p>
      <p className={styles.emptyDesc}>
        Créez une note, ouvrez votre Note du jour, lancez la Capture Express ou importez depuis « Mes Vidéos ».
      </p>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "center" }}>
        <button type="button" className={`${styles.iconBtn} ${styles.iconBtnPrimary}`} onClick={onCreateNote}>
          <Plus size={14} aria-hidden="true" />
          <span>Nouvelle page</span>
        </button>
        <button type="button" className={styles.iconBtn} onClick={onOpenCapture}>
          <Sparkles size={14} aria-hidden="true" />
          <span>Capture Express</span>
        </button>
        <button type="button" className={styles.iconBtn} onClick={onOpenSavedVideos}>
          <Tv size={14} aria-hidden="true" />
          <span>Depuis Mes Vidéos</span>
        </button>
      </div>
    </div>
  );
}

export function BrainMorningBriefing({
  briefing,
  onDismiss,
  onOpenNote,
}: {
  briefing: BrainBriefing;
  onDismiss: () => void;
  onOpenNote: (noteId: string) => void;
}) {
  return (
    <div className={styles.briefingCard}>
      <div className={styles.briefingHeader}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <Sun size={14} className={styles.inboxIcon} aria-hidden="true" />
          Briefing du matin
        </span>
        <button type="button" className={styles.ghostIconBtn} onClick={onDismiss}>
          Masquer
        </button>
      </div>
      <div className={styles.briefingItems}>
        {briefing.overdue_tasks.length > 0 && (
          <span>{briefing.overdue_tasks.length} tâche(s) en retard</span>
        )}
        {briefing.today_notes.map((tn) => (
          <button
            key={tn.note_id}
            type="button"
            className={styles.briefingPill}
            onClick={() => onOpenNote(tn.note_id)}
          >
            Liée à aujourd&apos;hui : {tn.title}
          </button>
        ))}
        {briefing.reading_reminder && (
          <button
            type="button"
            className={styles.briefingPill}
            onClick={() => onOpenNote(briefing.reading_reminder!.note_id)}
          >
            Rappel de lecture : {briefing.reading_reminder.title}
          </button>
        )}
      </div>
    </div>
  );
}

export function BrainNotePropsDrawer({
  folder,
  status,
  tagsText,
  existingThemes,
  onChangeFolder,
  onChangeStatus,
  onChangeTagsText,
}: {
  folder: string;
  status: EpistemicStatus;
  tagsText: string;
  existingThemes: string[];
  onChangeFolder: (v: string) => void;
  onChangeStatus: (v: EpistemicStatus) => void;
  onChangeTagsText: (v: string) => void;
}) {
  return (
    <div className={styles.propsDrawer}>
      <div className={styles.propsMetaRow}>
        <input
          type="text"
          className={styles.propInput}
          style={{ flex: "1 1 200px" }}
          value={folder}
          onChange={(e) => onChangeFolder(e.target.value)}
          placeholder="Dossier"
          aria-label="Dossier"
        />
        <select
          className={styles.propSelect}
          value={status}
          onChange={(e) => onChangeStatus(e.target.value as EpistemicStatus)}
          aria-label="Maturité"
        >
          <option value="seed">Graine</option>
          <option value="sprout">Pousse</option>
          <option value="evergreen">Ancré</option>
          <option value="archive">Archive</option>
        </select>
      </div>
      <BrainTagsEditor
        tagsText={tagsText}
        onChangeTagsText={onChangeTagsText}
        existingThemes={existingThemes}
      />
    </div>
  );
}
