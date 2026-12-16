"use client";

import React, { useEffect, useMemo, useState } from "react";
import { CheckCircle2, Loader2, Pause, Play, RefreshCw, Wand2, X } from "lucide-react";
import {
  courseBuilderRunner,
  createBuilderSession,
  listBuilderSessions,
  refineBuilderOutline,
  saveBuilderOutline,
  useCourseBuilderRunner,
  validateBuilderSession,
  type CourseBuilderSessionDto,
  type CourseFormatDepth,
  type ExpertiseLevel,
} from "@/lib/flashback/courseBuilderApi";
import type {
  CourseMode,
  CourseRecord,
  SubjectRecord,
  ThemeRecord,
} from "@/lib/flashback/localFirstStore";
import { AccessibleDialog } from "./AccessibleDialog";
import { CourseBuilderBriefStep } from "./CourseBuilderBriefStep";
import {
  CourseBuilderOutlineStep,
  type EditableOutlinePart,
} from "./CourseBuilderOutlineStep";
import modalStyles from "./CourseBuilderModal.module.css";
import styles from "./StudioShell.module.css";

export interface CourseBuilderModalProps {
  mode: "new_course" | "append_course";
  subjects: SubjectRecord[];
  themes: ThemeRecord[];
  initialSubjectId?: string | null;
  initialThemeId?: string | null;
  targetCourse?: CourseRecord | null;
  defaultNativeLanguage: string;
  onCourseUpdated: (courseId: string) => void;
  onOpenCourse: (courseId: string) => void;
  onClose: () => void;
  onError: (msg: string) => void;
}

export function CourseBuilderModal({
  mode,
  subjects,
  themes,
  initialSubjectId,
  initialThemeId,
  targetCourse,
  defaultNativeLanguage,
  onCourseUpdated,
  onOpenCourse,
  onClose,
  onError,
}: CourseBuilderModalProps) {
  const runner = useCourseBuilderRunner();

  const initialSubj = useMemo(
    () => subjects.find((s) => s.id === initialSubjectId) ?? null,
    [subjects, initialSubjectId],
  );
  const initialTheme = useMemo(
    () => themes.find((t) => t.id === initialThemeId) ?? null,
    [themes, initialThemeId],
  );

  const [subjectMode, setSubjectMode] = useState<"existing" | "new">(
    initialSubj ? "existing" : "new",
  );
  const [selectedSubjectId, setSelectedSubjectId] = useState<string>(initialSubj?.id ?? "");
  const [newSubjectName, setNewSubjectName] = useState<string>(initialSubj?.name ?? "");

  const [themeMode, setThemeMode] = useState<"existing" | "new">(
    initialTheme ? "existing" : "new",
  );
  const [selectedThemeId, setSelectedThemeId] = useState<string>(initialTheme?.id ?? "");
  const [newThemeTitle, setNewThemeTitle] = useState<string>(initialTheme?.title ?? "");

  const [topic, setTopic] = useState("");
  const [expertiseLevel, setExpertiseLevel] = useState<ExpertiseLevel>("superieur");
  const [expertiseDetail, setExpertiseDetail] = useState("");
  const [formatDepth, setFormatDepth] = useState<CourseFormatDepth>("complet");
  const [courseMode, setCourseMode] = useState<CourseMode>(
    targetCourse?.course_mode ?? initialTheme?.course_mode ?? "standard",
  );
  const [nativeLanguage] = useState(
    targetCourse?.native_language ?? initialTheme?.native_language ?? (defaultNativeLanguage || "fr"),
  );
  const [targetLanguage, setTargetLanguage] = useState(
    targetCourse?.target_language || initialTheme?.target_language || "en",
  );
  const [customInstruction, setCustomInstruction] = useState("");
  const [generateIllustrations, setGenerateIllustrations] = useState(false);
  const [includeYoutubeVideos, setIncludeYoutubeVideos] = useState(true);

  const [baseSession, setSession] = useState<CourseBuilderSessionDto | null>(null);
  const session =
    baseSession && runner.activeSession && runner.activeSession.id === baseSession.id
      ? runner.activeSession
      : baseSession;

  const [recentResumable, setRecentResumable] = useState<CourseBuilderSessionDto[]>([]);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [aiFeedback, setAiFeedback] = useState("");
  const [regenDrafts, setRegenDrafts] = useState<Record<number, string>>({});

  const [editTitle, setEditTitle] = useState("");
  const [editSubtitle, setEditSubtitle] = useState("");
  const [editObjectives, setEditObjectives] = useState("");
  const [editParts, setEditParts] = useState<EditableOutlinePart[]>([]);

  function syncOutlineEditorFromSession(sess: CourseBuilderSessionDto) {
    setEditTitle(sess.outline.title);
    setEditSubtitle(sess.outline.subtitle);
    setEditObjectives((sess.outline.learning_objectives ?? []).join("\n"));
    setEditParts(
      (sess.outline.parts ?? []).map(({ index, title, objective, key_points: partPoints }, idx) => ({
        id: `part-${sess.id}-${index ?? idx}`,
        title,
        objective,
        pointsText: (partPoints ?? []).join("\n"),
      })),
    );
  }

  useEffect(() => {
    let active = true;
    listBuilderSessions()
      .then((list) => {
        if (!active) {
          return;
        }
        const filtered = list.filter((s) =>
          mode === "append_course" && targetCourse
            ? s.course_id === targetCourse.id && s.status !== "completed"
            : s.status !== "completed",
        );
        setRecentResumable(filtered.slice(0, 3));
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [mode, targetCourse]);

  const activeStep: 1 | 2 | 3 = !session
    ? 1
    : session.status === "outline_draft"
      ? 2
      : 3;

  async function handleGenerateOutline(e: React.FormEvent) {
    e.preventDefault();
    if (!topic.trim() || busyAction) {
      return;
    }
    const chosenSubj = subjects.find((s) => s.id === selectedSubjectId) ?? null;
    const chosenTheme = themes.find((t) => t.id === selectedThemeId) ?? null;

    setLocalError(null);
    setBusyAction("outline");
    try {
      const created = await createBuilderSession({
        mode,
        subject_id:
          mode === "new_course" && subjectMode === "existing" && chosenSubj
            ? chosenSubj.id
            : null,
        theme_id:
          mode === "new_course" && themeMode === "existing" && chosenTheme
            ? chosenTheme.id
            : null,
        course_id: mode === "append_course" && targetCourse ? targetCourse.id : null,
        subject_name:
          subjectMode === "existing" && chosenSubj
            ? chosenSubj.name
            : newSubjectName.trim() || "Culture & Études Générales",
        theme_title:
          themeMode === "existing" && chosenTheme
            ? chosenTheme.title
            : (newThemeTitle.trim() || topic.trim()).slice(0, 200),
        topic: topic.trim(),
        expertise_level: expertiseLevel,
        expertise_detail: expertiseDetail.trim(),
        format_depth: formatDepth,
        course_mode: courseMode,
        native_language: nativeLanguage,
        target_language: courseMode === "language" ? targetLanguage || "en" : null,
        custom_instruction: customInstruction.trim(),
        generate_illustrations: generateIllustrations,
        include_youtube_videos: includeYoutubeVideos,
      });
      setSession(created);
      syncOutlineEditorFromSession(created);
      courseBuilderRunner.setSession(created);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Erreur lors de la création du plan.";
      setLocalError(msg);
      onError(msg);
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRefineWithAi() {
    if (!session || !aiFeedback.trim() || busyAction) {
      return;
    }
    setLocalError(null);
    setBusyAction("refine");
    try {
      const updated = await refineBuilderOutline(session.id, aiFeedback.trim());
      setSession(updated);
      courseBuilderRunner.setSession(updated);
      syncOutlineEditorFromSession(updated);
      setAiFeedback("");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Impossible d'ajuster le plan.";
      setLocalError(msg);
    } finally {
      setBusyAction(null);
    }
  }

  async function handleValidateAndStartGeneration() {
    if (!session || busyAction) {
      return;
    }
    setLocalError(null);
    setBusyAction("validate");
    try {
      const saved = await saveBuilderOutline(session.id, {
        title: editTitle.trim() || session.topic,
        subtitle: editSubtitle.trim(),
        learning_objectives: editObjectives
          .split("\n")
          .map((l) => l.trim())
          .filter(Boolean),
        parts: editParts
          .filter((p) => p.title.trim())
          .map((p) => ({
            title: p.title.trim(),
            objective: p.objective.trim(),
            key_points: p.pointsText
              .split("\n")
              .map((k) => k.trim())
              .filter(Boolean),
          })),
      });
      const validated = await validateBuilderSession(saved.id);
      setSession(validated);
      courseBuilderRunner.setSession(validated);
      if (validated.course_id) {
        onCourseUpdated(validated.course_id);
      }
      setBusyAction(null);
      void courseBuilderRunner.runRemainingParts(validated, {
        onPartReady: (cid, updatedSess) => {
          setSession(updatedSess);
          onCourseUpdated(cid);
        },
        onError: (msg) => {
          setLocalError(msg);
          onError(msg);
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Validation du plan impossible.";
      setLocalError(msg);
      setBusyAction(null);
    }
  }

  function handleResumeSession(sess: CourseBuilderSessionDto) {
    setSession(sess);
    syncOutlineEditorFromSession(sess);
    courseBuilderRunner.setSession(sess);
    setLocalError(null);
  }

  const doneCount =
    session?.outline.parts.filter((p) => p.status === "done").length ?? 0;
  const totalCount = session?.outline.parts.length ?? 0;
  const progressPct = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;

  return (
    <AccessibleDialog labelledBy="course-builder-title" onClose={onClose}>
      <div className={`${styles.dialogCard} ${modalStyles.dialogPanel}`}>
        <div className={modalStyles.headerRow}>
          <div className={modalStyles.titleGroup}>
            <span className={modalStyles.badgeIcon} aria-hidden="true">
              <Wand2 size={18} strokeWidth={1.85} />
            </span>
            <div>
              <h3 id="course-builder-title" className={styles.sectionHeading}>
                {mode === "append_course" && targetCourse
                  ? `Enrichir « ${targetCourse.title} » de zéro`
                  : "Créer un cours complet de zéro"}
              </h3>
              <p className={modalStyles.subtitle}>
                Brief → Validation du plan → Rédaction partie par partie avec belle page HTML
                unifiée, compatible cartes FSRS, quiz, chats et mindmap.
              </p>
            </div>
          </div>
          <button
            type="button"
            className={styles.btnGhost}
            onClick={onClose}
            aria-label="Fermer l'atelier de création"
          >
            <X size={16} strokeWidth={2} />
          </button>
        </div>

        <div className={modalStyles.stepperRow} aria-label="Étapes de création">
          <div
            className={`${modalStyles.stepPill} ${
              activeStep === 1 ? modalStyles.stepPillActive : modalStyles.stepPillDone
            }`}
          >
            1. Brief & Niveau
          </div>
          <div
            className={`${modalStyles.stepPill} ${
              activeStep === 2
                ? modalStyles.stepPillActive
                : activeStep === 3
                  ? modalStyles.stepPillDone
                  : ""
            }`}
          >
            2. Plan modifiable
          </div>
          <div
            className={`${modalStyles.stepPill} ${
              activeStep === 3 ? modalStyles.stepPillActive : ""
            }`}
          >
            3. Parties 1 par 1
          </div>
        </div>

        {(localError || runner.lastError) && (
          <div className={modalStyles.inlineError} role="alert">
            {localError || runner.lastError}
          </div>
        )}

        {activeStep === 1 && recentResumable.length > 0 && (
          <div className={modalStyles.resumeBanner}>
            <strong>Reprendre un cours en cours de conception :</strong>
            {recentResumable.map((sess) => (
              <div key={sess.id} className={modalStyles.resumeRow}>
                <span>
                  {sess.outline.title || sess.topic} ·{" "}
                  <small>
                    {sess.outline.parts.filter((p) => p.status === "done").length}/
                    {sess.outline.parts.length} parties
                  </small>
                </span>
                <button
                  type="button"
                  className={styles.btnSecondary}
                  onClick={() => handleResumeSession(sess)}
                >
                  Reprendre
                </button>
              </div>
            ))}
          </div>
        )}

        {activeStep === 1 && (
          <CourseBuilderBriefStep
            mode={mode}
            subjects={subjects}
            themes={themes}
            subjectMode={subjectMode}
            setSubjectMode={setSubjectMode}
            selectedSubjectId={selectedSubjectId}
            setSelectedSubjectId={setSelectedSubjectId}
            newSubjectName={newSubjectName}
            setNewSubjectName={setNewSubjectName}
            themeMode={themeMode}
            setThemeMode={setThemeMode}
            selectedThemeId={selectedThemeId}
            setSelectedThemeId={setSelectedThemeId}
            newThemeTitle={newThemeTitle}
            setNewThemeTitle={setNewThemeTitle}
            topic={topic}
            setTopic={setTopic}
            expertiseLevel={expertiseLevel}
            setExpertiseLevel={setExpertiseLevel}
            expertiseDetail={expertiseDetail}
            setExpertiseDetail={setExpertiseDetail}
            formatDepth={formatDepth}
            setFormatDepth={setFormatDepth}
            courseMode={courseMode}
            setCourseMode={setCourseMode}
            nativeLanguage={nativeLanguage}
            targetLanguage={targetLanguage}
            setTargetLanguage={setTargetLanguage}
            customInstruction={customInstruction}
            setCustomInstruction={setCustomInstruction}
            generateIllustrations={generateIllustrations}
            setGenerateIllustrations={setGenerateIllustrations}
            includeYoutubeVideos={includeYoutubeVideos}
            setIncludeYoutubeVideos={setIncludeYoutubeVideos}
            busy={Boolean(busyAction)}
            onSubmit={(e) => void handleGenerateOutline(e)}
            onClose={onClose}
          />
        )}

        {activeStep === 2 && session && (
          <CourseBuilderOutlineStep
            editTitle={editTitle}
            setEditTitle={setEditTitle}
            editSubtitle={editSubtitle}
            setEditSubtitle={setEditSubtitle}
            editObjectives={editObjectives}
            setEditObjectives={setEditObjectives}
            editParts={editParts}
            setEditParts={setEditParts}
            aiFeedback={aiFeedback}
            setAiFeedback={setAiFeedback}
            busyAction={busyAction}
            onRefineWithAi={() => void handleRefineWithAi()}
            onValidateAndStart={() => void handleValidateAndStartGeneration()}
            onBackToBrief={() => {
              setSession(null);
              courseBuilderRunner.setSession(null);
            }}
          />
        )}

        {activeStep === 3 && session && (
          <div style={{ display: "flex", flexDirection: "column", gap: "0.85rem" }}>
            <div className={modalStyles.partHeader}>
              <strong>
                Progression :{" "}
                <span className="tabular-nums">
                  {doneCount} / {totalCount} parties ({progressPct} %)
                </span>
              </strong>
              <label className={modalStyles.checkboxRow}>
                <input
                  type="checkbox"
                  checked={runner.stepByStep}
                  onChange={(e) => courseBuilderRunner.setStepByStep(e.target.checked)}
                />
                <span>Pause après chaque partie</span>
              </label>
            </div>

            <div className={modalStyles.progressBarTrack} aria-hidden="true">
              <div
                className={modalStyles.progressBarFill}
                style={{ width: `${progressPct}%` }}
              />
            </div>

            <div className={styles.topbarActions}>
              {runner.isRunning ? (
                <button
                  type="button"
                  className={styles.btnSecondary}
                  onClick={() => void courseBuilderRunner.requestPause()}
                >
                  <Pause size={15} strokeWidth={1.85} />
                  Mettre en pause
                </button>
              ) : (
                doneCount < totalCount && (
                  <button
                    type="button"
                    className={styles.btnPrimary}
                    onClick={() =>
                      void courseBuilderRunner.runRemainingParts(session, {
                        onPartReady: (cid, updated) => {
                          setSession(updated);
                          onCourseUpdated(cid);
                        },
                        onError: (msg) => {
                          setLocalError(msg);
                          onError(msg);
                        },
                      })
                    }
                  >
                    <Play size={15} strokeWidth={1.85} />
                    {doneCount === 0 ? "Lancer la partie suivante" : "Reprendre la génération"}
                  </button>
                )
              )}

              {session.course_id && doneCount > 0 && (
                <button
                  type="button"
                  className={styles.btnPrimary}
                  onClick={() => {
                    if (session.course_id) {
                      onOpenCourse(session.course_id);
                    }
                    onClose();
                  }}
                >
                  <CheckCircle2 size={15} strokeWidth={1.85} />
                  Ouvrir la page HTML du cours
                </button>
              )}
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: "0.6rem" }}>
              {session.outline.parts.map((part) => {
                const isActive =
                  runner.isRunning && runner.activePartIndex === part.index;
                const statusLabel = isActive
                  ? "Rédaction en cours..."
                  : part.status === "done"
                    ? "Prête"
                    : part.status === "error"
                      ? "Erreur"
                      : "En attente";
                return (
                  <div
                    key={`gen-part-${part.index}`}
                    className={`${modalStyles.partCard} ${
                      isActive ? modalStyles.partCardActive : ""
                    }`}
                  >
                    <div className={modalStyles.partHeader}>
                      <div style={{ display: "flex", alignItems: "center", gap: "0.55rem" }}>
                        <span className={modalStyles.partNumBadge}>#{part.index + 1}</span>
                        <strong>{part.title}</strong>
                      </div>
                      <span
                        className={`${modalStyles.statusChip} ${
                          part.status === "done"
                            ? modalStyles.statusDone
                            : part.status === "error"
                              ? modalStyles.statusErr
                              : ""
                        }`}
                      >
                        {isActive && <Loader2 size={13} />}
                        {statusLabel}
                        {part.model_used ? ` · ${part.model_used}` : ""}
                      </span>
                    </div>

                    {part.summary && (
                      <p style={{ margin: 0, fontSize: "0.84rem", color: "var(--ink-secondary)" }}>
                        {part.summary}
                      </p>
                    )}

                    {part.error_message && (
                      <div className={modalStyles.inlineError}>{part.error_message}</div>
                    )}

                    {!runner.isRunning && (part.status === "done" || part.status === "error") && (
                      <div className={modalStyles.refineBox}>
                        <input
                          className={styles.textInput}
                          style={{ flex: 1, minWidth: "200px" }}
                          value={regenDrafts[part.index] ?? ""}
                          onChange={(e) =>
                            setRegenDrafts((prev) => ({
                              ...prev,
                              [part.index]: e.target.value,
                            }))
                          }
                          placeholder="Consigne ciblée pour régénérer cette partie (optionnel)..."
                        />
                        <button
                          type="button"
                          className={styles.btnSecondary}
                          onClick={() =>
                            void courseBuilderRunner.regenerateSinglePart(
                              session.id,
                              part.index,
                              regenDrafts[part.index] ?? "",
                              {
                                onPartReady: (cid, updated) => {
                                  setSession(updated);
                                  onCourseUpdated(cid);
                                },
                                onError: (msg) => {
                                  setLocalError(msg);
                                  onError(msg);
                                },
                              },
                            )
                          }
                        >
                          <RefreshCw size={14} />
                          Régénérer
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </AccessibleDialog>
  );
}
