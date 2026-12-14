"use client";

import React, { useMemo, useState } from "react";
import { Lock, Save, X } from "lucide-react";
import { getEligibleParentThemes } from "@/lib/flashback/courseCatalog";
import type { CourseMode, SubjectRecord, ThemeRecord } from "@/lib/flashback/localFirstStore";
import { AccessibleDialog } from "./AccessibleDialog";
import styles from "./StudioShell.module.css";

const NATIVE_LANGUAGES: ReadonlyArray<{ code: string; label: string }> = [
  { code: "fr", label: "Français" },
  { code: "en", label: "Anglais" },
  { code: "es", label: "Espagnol" },
  { code: "de", label: "Allemand" },
  { code: "it", label: "Italien" },
  { code: "pt", label: "Portugais" },
];

const TARGET_LANGUAGES: ReadonlyArray<{ code: string; label: string }> = [
  { code: "en", label: "Anglais" },
  { code: "es", label: "Espagnol" },
  { code: "de", label: "Allemand" },
  { code: "it", label: "Italien" },
  { code: "ja", label: "Japonais" },
  { code: "zh", label: "Chinois mandarin" },
  { code: "ar", label: "Arabe" },
  { code: "pt", label: "Portugais" },
];

export interface EditThemeDialogProps {
  theme: ThemeRecord;
  subjects: SubjectRecord[];
  themes: ThemeRecord[];
  courseCount: number;
  onSave: (updated: ThemeRecord) => Promise<void>;
  onClose: () => void;
}

export function EditThemeDialog({
  theme,
  subjects,
  themes,
  courseCount,
  onSave,
  onClose,
}: EditThemeDialogProps) {
  const [title, setTitle] = useState(theme.title);
  const [subjectId, setSubjectId] = useState(theme.subject_id);
  const [parentThemeId, setParentThemeId] = useState(theme.parent_theme_id ?? "");
  const [courseMode, setCourseMode] = useState<CourseMode>(theme.course_mode);
  const [nativeLanguage, setNativeLanguage] = useState(theme.native_language || "fr");
  const [targetLanguage, setTargetLanguage] = useState(theme.target_language || "en");
  const [isLockedByUser, setIsLockedByUser] = useState(theme.is_locked_by_user);
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const eligibleParents = useMemo(
    () => getEligibleParentThemes(themes, theme.id, subjectId),
    [themes, theme.id, subjectId],
  );

  const nativeOptions = useMemo(() => {
    const base = [...NATIVE_LANGUAGES];
    if (nativeLanguage && !base.some((item) => item.code === nativeLanguage)) {
      base.push({ code: nativeLanguage, label: nativeLanguage.toUpperCase() });
    }
    return base;
  }, [nativeLanguage]);

  const targetOptions = useMemo(() => {
    const base = [...TARGET_LANGUAGES];
    if (targetLanguage && !base.some((item) => item.code === targetLanguage)) {
      base.push({ code: targetLanguage, label: targetLanguage.toUpperCase() });
    }
    return base;
  }, [targetLanguage]);

  function handleSubjectChange(nextSubjectId: string) {
    setSubjectId(nextSubjectId);
    if (parentThemeId) {
      const stillEligible = getEligibleParentThemes(themes, theme.id, nextSubjectId).some(
        (candidate) => candidate.id === parentThemeId,
      );
      if (!stillEligible) {
        setParentThemeId("");
      }
    }
  }

  async function handleSubmit(ev: React.FormEvent) {
    ev.preventDefault();
    if (saving) {
      return;
    }
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setErrorMessage("Le titre du thème ne peut pas être vide.");
      return;
    }
    if (!subjectId) {
      setErrorMessage("Sélectionne une matière de rattachement.");
      return;
    }
    const cleanTarget = targetLanguage.trim();
    if (courseMode === "language" && cleanTarget.length < 2) {
      setErrorMessage("Un thème de langue requiert une langue apprise.");
      return;
    }

    setSaving(true);
    setErrorMessage(null);
    try {
      await onSave({
        ...theme,
        title: cleanTitle,
        subject_id: subjectId,
        parent_theme_id: parentThemeId ? parentThemeId : null,
        course_mode: courseMode,
        native_language: nativeLanguage.trim() || "fr",
        target_language: courseMode === "language" ? cleanTarget : null,
        is_locked_by_user: isLockedByUser,
      });
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Impossible d'enregistrer les modifications du thème.",
      );
      setSaving(false);
    }
  }

  return (
    <AccessibleDialog labelledBy="edit-theme-dialog-title" onClose={onClose}>
      <form className={styles.dialogCard} onSubmit={handleSubmit}>
        <div
          style={{
            display: "flex",
            alignItems: "flex-start",
            justifyContent: "space-between",
            gap: "0.75rem",
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: "0.2rem" }}>
            <h2 id="edit-theme-dialog-title" className={styles.sectionHeading}>
              Éditer le thème
            </h2>
            <span
              className="tabular-nums"
              style={{ fontSize: "0.8rem", color: "var(--ink-secondary)" }}
            >
              {courseCount} cours associé{courseCount > 1 ? "s" : ""}
            </span>
          </div>
          <button
            type="button"
            className={styles.btnGhost}
            style={{ padding: "0.3rem" }}
            onClick={onClose}
            aria-label="Fermer l'édition du thème"
          >
            <X size={17} aria-hidden="true" />
          </button>
        </div>

        {errorMessage && (
          <div className={styles.bannerError} role="alert">
            <span>{errorMessage}</span>
          </div>
        )}

        <label className={styles.fieldLabel}>
          Titre du thème
          <input
            required
            autoFocus
            maxLength={200}
            className={styles.textInput}
            value={title}
            onChange={(ev) => setTitle(ev.target.value)}
            placeholder="Ex. Algèbre linéaire, Subjonctif B2…"
          />
        </label>

        <label className={styles.fieldLabel}>
          Matière
          <select
            className={styles.selectInput}
            value={subjectId}
            onChange={(ev) => handleSubjectChange(ev.target.value)}
          >
            {subjects.map((subj) => (
              <option key={subj.id} value={subj.id}>
                {subj.name}
              </option>
            ))}
          </select>
        </label>

        <label className={styles.fieldLabel}>
          Thème parent (optionnel)
          <select
            className={styles.selectInput}
            value={parentThemeId}
            onChange={(ev) => setParentThemeId(ev.target.value)}
          >
            <option value="">Aucun (thème principal)</option>
            {eligibleParents.map((candidate) => (
              <option key={candidate.id} value={candidate.id}>
                {candidate.title}
              </option>
            ))}
          </select>
        </label>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
            gap: "0.75rem",
          }}
        >
          <label className={styles.fieldLabel}>
            Type d&apos;enseignement
            <select
              className={styles.selectInput}
              value={courseMode}
              onChange={(ev) => setCourseMode(ev.target.value as CourseMode)}
            >
              <option value="standard">Cours normal (disciplinaire)</option>
              <option value="language">Cours de langue (bilingue)</option>
            </select>
          </label>

          <label className={styles.fieldLabel}>
            Langue principale
            <select
              className={styles.selectInput}
              value={nativeLanguage}
              onChange={(ev) => setNativeLanguage(ev.target.value)}
            >
              {nativeOptions.map((lang) => (
                <option key={lang.code} value={lang.code}>
                  {lang.label} ({lang.code})
                </option>
              ))}
            </select>
          </label>
        </div>

        {courseMode === "language" && (
          <label className={styles.fieldLabel}>
            Langue apprise
            <select
              className={styles.selectInput}
              value={targetLanguage}
              onChange={(ev) => setTargetLanguage(ev.target.value)}
            >
              {targetOptions.map((lang) => (
                <option key={lang.code} value={lang.code}>
                  {lang.label} ({lang.code})
                </option>
              ))}
            </select>
          </label>
        )}

        <label
          style={{
            display: "flex",
            alignItems: "flex-start",
            gap: "0.55rem",
            padding: "0.65rem 0.78rem",
            borderRadius: "var(--radius-sm)",
            border: "1px solid var(--border-subtle)",
            background: "var(--bg-panel)",
            color: "var(--ink-secondary)",
            fontSize: "0.84rem",
            lineHeight: 1.4,
            cursor: "pointer",
          }}
        >
          <input
            type="checkbox"
            checked={isLockedByUser}
            onChange={(ev) => setIsLockedByUser(ev.target.checked)}
            style={{ marginTop: "0.18rem", flexShrink: 0 }}
          />
          <span style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem", flexWrap: "wrap" }}>
            <Lock size={13} strokeWidth={1.9} aria-hidden="true" />
            <span>
              Verrouiller ce thème (empêcher l&apos;Agent Bibliothécaire de le renommer ou déplacer automatiquement)
            </span>
          </span>
        </label>

        <div className={styles.topbarActions} style={{ justifyContent: "flex-end", marginTop: "0.25rem" }}>
          <button type="button" className={styles.btnSecondary} onClick={onClose} disabled={saving}>
            Annuler
          </button>
          <button type="submit" className={styles.btnPrimary} disabled={saving}>
            <Save size={15} strokeWidth={1.85} aria-hidden="true" />
            {saving ? "Enregistrement…" : "Enregistrer les modifications"}
          </button>
        </div>
      </form>
    </AccessibleDialog>
  );
}
