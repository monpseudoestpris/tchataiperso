"use client";

import { useState } from "react";
import { Check, FileText, Save } from "lucide-react";

import styles from "./book-sheets-modal.module.css";

interface BookNotesTabProps {
  sheetId: string;
  initialNotes: string;
  onSaveNotes: (notes: string) => Promise<void>;
}

const NOTE_TEMPLATES: ReadonlyArray<{ label: string; snippet: string }> = [
  { label: "+ Remarque de cours", snippet: "\n### Remarque de cours\n- \n" },
  { label: "+ Citation repérée", snippet: "\n> « Citation… » (p. )\n- Analyse : \n" },
  { label: "+ Idée de dissertation", snippet: "\n### Piste de dissertation\n- Problématique : \n- Arguments : \n" },
];

export function BookNotesTab({ initialNotes, onSaveNotes }: BookNotesTabProps) {
  const [draft, setDraft] = useState(initialNotes);
  const [preview, setPreview] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  const isDirty = draft !== initialNotes;

  async function handleSave() {
    setSaving(true);
    try {
      await onSaveNotes(draft);
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2200);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className={styles.card}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <h3 className={styles.cardTitle}>
          <FileText size={17} />
          Mes notes personnelles
        </h3>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <button
            type="button"
            className={`${styles.chip} ${!preview ? styles.chipActive : ""}`}
            onClick={() => setPreview(false)}
          >
            Écrire
          </button>
          <button
            type="button"
            className={`${styles.chip} ${preview ? styles.chipActive : ""}`}
            onClick={() => setPreview(true)}
          >
            Aperçu
          </button>
          <button
            type="button"
            className={styles.primaryBtn}
            disabled={saving || !isDirty}
            onClick={() => void handleSave()}
          >
            {savedNotice ? <Check size={14} /> : <Save size={14} />}
            {saving ? "Enregistrement…" : savedNotice ? "Enregistré" : "Enregistrer"}
          </button>
        </div>
      </div>

      {!preview && (
        <div className={styles.chipRow}>
          {NOTE_TEMPLATES.map((tpl) => (
            <button
              key={tpl.label}
              type="button"
              className={styles.chip}
              onClick={() => setDraft((prev) => `${prev}${tpl.snippet}`)}
            >
              {tpl.label}
            </button>
          ))}
        </div>
      )}

      {preview ? (
        <div className={styles.card} style={{ minHeight: 280 }}>
          {draft.trim() ? (
            <p className={styles.prose}>{draft}</p>
          ) : (
            <p className={styles.muted}>Aucune note pour l&apos;instant.</p>
          )}
        </div>
      ) : (
        <textarea
          className={styles.textarea}
          rows={14}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(evt) => {
            const { ctrlKey, metaKey, key: pressed } = evt;
            if ((ctrlKey || metaKey) && pressed.toLowerCase() === "s") {
              evt.preventDefault();
              if (isDirty && !saving) void handleSave();
            }
          }}
          placeholder="Notez ici vos remarques de cours, citations repérées, pistes de dissertation ou impressions de lecture… (Ctrl+S pour enregistrer, 100 % actif hors-ligne)"
        />
      )}
    </section>
  );
}
