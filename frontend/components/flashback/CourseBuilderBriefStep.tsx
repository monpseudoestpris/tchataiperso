"use client";

import React from "react";
import { Sparkles } from "lucide-react";
import type { CourseFormatDepth, ExpertiseLevel } from "@/lib/flashback/courseBuilderApi";
import type { CourseMode, SubjectRecord, ThemeRecord } from "@/lib/flashback/localFirstStore";
import modalStyles from "./CourseBuilderModal.module.css";
import styles from "./StudioShell.module.css";

const ACADEMIC_LEVEL_OPTIONS: ReadonlyArray<{ value: ExpertiseLevel; label: string }> = [
  { value: "debutant", label: "Débutant (bases progressives)" },
  { value: "lycee", label: "Lycée (méthode & bac)" },
  { value: "superieur", label: "Supérieur / Prépa / Licence" },
  { value: "avance", label: "Avancé (Master / Ingénieur · Carbon)" },
  { value: "expert", label: "Expert (preuves & nuances · Carbon)" },
];

const HOBBY_LEVEL_OPTIONS: ReadonlyArray<{ value: ExpertiseLevel; label: string }> = [
  { value: "loisir_decouverte", label: "Loisir · Découverte & premiers pas (concret, matériel de base)" },
  { value: "loisir_pratique", label: "Loisir · Pratique & techniques clés (atelier, astuces, pas à pas)" },
  { value: "loisir_perfectionnement", label: "Loisir · Perfectionnement & passionné (finitions pro, zéro blabla scolaire)" },
];

const FORMAT_OPTIONS: ReadonlyArray<{ value: CourseFormatDepth; label: string }> = [
  { value: "essentiel", label: "Essentiel (3–4 parties)" },
  { value: "complet", label: "Complet (5–6 parties)" },
  { value: "exhaustif", label: "Exhaustif (7–8 parties)" },
];

export interface CourseBuilderBriefStepProps {
  mode: "new_course" | "append_course";
  subjects: SubjectRecord[];
  themes: ThemeRecord[];
  subjectMode: "existing" | "new";
  setSubjectMode: (m: "existing" | "new") => void;
  selectedSubjectId: string;
  setSelectedSubjectId: (id: string) => void;
  newSubjectName: string;
  setNewSubjectName: (val: string) => void;
  themeMode: "existing" | "new";
  setThemeMode: (m: "existing" | "new") => void;
  selectedThemeId: string;
  setSelectedThemeId: (id: string) => void;
  newThemeTitle: string;
  setNewThemeTitle: (val: string) => void;
  topic: string;
  setTopic: (val: string) => void;
  expertiseLevel: ExpertiseLevel;
  setExpertiseLevel: (lvl: ExpertiseLevel) => void;
  expertiseDetail: string;
  setExpertiseDetail: (val: string) => void;
  formatDepth: CourseFormatDepth;
  setFormatDepth: (depth: CourseFormatDepth) => void;
  courseMode: CourseMode;
  setCourseMode: (m: CourseMode) => void;
  nativeLanguage: string;
  targetLanguage: string;
  setTargetLanguage: (lang: string) => void;
  customInstruction: string;
  setCustomInstruction: (val: string) => void;
  generateIllustrations: boolean;
  setGenerateIllustrations: (val: boolean) => void;
  includeYoutubeVideos: boolean;
  setIncludeYoutubeVideos: (val: boolean) => void;
  busy: boolean;
  onSubmit: (e: React.FormEvent) => void;
  onClose: () => void;
}

export function CourseBuilderBriefStep({
  mode,
  subjects,
  themes,
  subjectMode,
  setSubjectMode,
  selectedSubjectId,
  setSelectedSubjectId,
  newSubjectName,
  setNewSubjectName,
  themeMode,
  setThemeMode,
  selectedThemeId,
  setSelectedThemeId,
  newThemeTitle,
  setNewThemeTitle,
  topic,
  setTopic,
  expertiseLevel,
  setExpertiseLevel,
  expertiseDetail,
  setExpertiseDetail,
  formatDepth,
  setFormatDepth,
  courseMode,
  setCourseMode,
  nativeLanguage,
  targetLanguage,
  setTargetLanguage,
  customInstruction,
  setCustomInstruction,
  generateIllustrations,
  setGenerateIllustrations,
  includeYoutubeVideos,
  setIncludeYoutubeVideos,
  busy,
  onSubmit,
  onClose,
}: CourseBuilderBriefStepProps) {
  const filteredThemes =
    subjectMode === "existing" && selectedSubjectId
      ? themes.filter((t) => t.subject_id === selectedSubjectId)
      : themes;

  return (
    <form
      onSubmit={onSubmit}
      style={{ display: "flex", flexDirection: "column", gap: "0.85rem" }}
    >
      {mode === "new_course" && (
        <div className={modalStyles.formGrid}>
          <div style={{ display: "flex", flexDirection: "column", gap: "0.4rem" }}>
            <label className={styles.fieldLabel}>
              Matière
              <select
                className={styles.selectInput}
                value={subjectMode === "existing" ? selectedSubjectId : "__new__"}
                onChange={(e) => {
                  if (e.target.value === "__new__") {
                    setSubjectMode("new");
                    setSelectedSubjectId("");
                    setThemeMode("new");
                    setSelectedThemeId("");
                  } else {
                    setSubjectMode("existing");
                    setSelectedSubjectId(e.target.value);
                  }
                }}
              >
                <option value="__new__">+ Nouvelle matière...</option>
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            {subjectMode === "new" && (
              <input
                className={styles.textInput}
                maxLength={160}
                value={newSubjectName}
                onChange={(e) => setNewSubjectName(e.target.value)}
                placeholder="Nom de la nouvelle matière (ex. Économie)"
              />
            )}
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: "0.4rem" }}>
            <label className={styles.fieldLabel}>
              Thème
              <select
                className={styles.selectInput}
                value={themeMode === "existing" ? selectedThemeId : "__new__"}
                onChange={(e) => {
                  if (e.target.value === "__new__") {
                    setThemeMode("new");
                    setSelectedThemeId("");
                  } else {
                    setThemeMode("existing");
                    setSelectedThemeId(e.target.value);
                  }
                }}
              >
                <option value="__new__">+ Nouveau thème...</option>
                {filteredThemes.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
              </select>
            </label>
            {themeMode === "new" && (
              <input
                className={styles.textInput}
                maxLength={200}
                value={newThemeTitle}
                onChange={(e) => setNewThemeTitle(e.target.value)}
                placeholder="Nom du thème (ex. Politique monétaire)"
              />
            )}
          </div>
        </div>
      )}

      <label className={styles.fieldLabel}>
        Sujet précis du cours (« Quoi »)
        <input
          required
          autoFocus
          maxLength={2000}
          className={styles.textInput}
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
          placeholder="Ex. Les intégrales généralisées et critères de convergence"
        />
      </label>

      <div className={modalStyles.formGrid}>
        <label className={styles.fieldLabel}>
          Niveau & expertise
          <select
            className={styles.selectInput}
            value={expertiseLevel}
            onChange={(e) => setExpertiseLevel(e.target.value as ExpertiseLevel)}
          >
            <optgroup label="Loisirs, Passion & Pratique">
              {HOBBY_LEVEL_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </optgroup>
            <optgroup label="Scolaire & Académique">
              {ACADEMIC_LEVEL_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </optgroup>
          </select>
        </label>

        <label className={styles.fieldLabel}>
          Format / Profondeur
          <select
            className={styles.selectInput}
            value={formatDepth}
            onChange={(e) => setFormatDepth(e.target.value as CourseFormatDepth)}
          >
            {FORMAT_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className={modalStyles.formGrid}>
        <label className={styles.fieldLabel}>
          Précision libre sur le niveau (optionnel)
          <input
            className={styles.textInput}
            maxLength={300}
            value={expertiseDetail}
            onChange={(e) => setExpertiseDetail(e.target.value)}
            placeholder="Ex. Prépa MPSI, concours X-ENS, vulgarisation claire..."
          />
        </label>

        {mode === "new_course" && (
          <div style={{ display: "flex", gap: "0.5rem", alignItems: "flex-end" }}>
            <label className={styles.fieldLabel} style={{ flex: 1 }}>
              Type de cours
              <select
                className={styles.selectInput}
                value={courseMode}
                onChange={(e) => setCourseMode(e.target.value as CourseMode)}
              >
                <option value="standard">Cours normal ({nativeLanguage})</option>
                <option value="language">Cours de langue bilingue</option>
              </select>
            </label>
            {courseMode === "language" && (
              <label className={styles.fieldLabel} style={{ width: "120px" }}>
                Cible
                <select
                  className={styles.selectInput}
                  value={targetLanguage}
                  onChange={(e) => setTargetLanguage(e.target.value)}
                >
                  <option value="en">Anglais</option>
                  <option value="es">Espagnol</option>
                  <option value="de">Allemand</option>
                  <option value="ja">Japonais</option>
                  <option value="it">Italien</option>
                  <option value="zh">Mandarin</option>
                </select>
              </label>
            )}
          </div>
        )}
      </div>

      <label className={styles.fieldLabel}>
        Consigne pédagogique libre (optionnel)
        <textarea
          rows={3}
          maxLength={12000}
          className={styles.textInput}
          value={customInstruction}
          onChange={(e) => setCustomInstruction(e.target.value)}
          placeholder="Ex. Insiste sur les intuitions visuelles, les contre-exemples et les méthodes d'examen..."
        />
      </label>

      <label className={modalStyles.checkboxRow}>
        <input
          type="checkbox"
          checked={generateIllustrations}
          onChange={(e) => setGenerateIllustrations(e.target.checked)}
        />
        <span>Ajouter des schémas / illustrations pédagogiques (Nano Banana 2 · plus lent)</span>
      </label>

      <label className={modalStyles.checkboxRow}>
        <input
          type="checkbox"
          checked={includeYoutubeVideos}
          onChange={(e) => setIncludeYoutubeVideos(e.target.checked)}
        />
        <span>
          Intégrer des vidéos YouTube explicatives vérifiées (recherche SearXNG + vérification du transcript + résumé)
        </span>
      </label>

      <div className={styles.topbarActions}>
        <button type="submit" className={styles.btnPrimary} disabled={busy}>
          <Sparkles size={15} strokeWidth={1.85} aria-hidden="true" />
          {busy ? "Architecture du plan..." : "Proposer un plan"}
        </button>
        <button type="button" className={styles.btnSecondary} onClick={onClose}>
          Annuler
        </button>
      </div>
    </form>
  );
}
