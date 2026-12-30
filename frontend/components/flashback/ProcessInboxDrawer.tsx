"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  FileAudio,
  FileText,
  Globe,
  Image as ImageIcon,
  Inbox,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Square,
  Video,
  Wand2,
  X,
} from "lucide-react";
import {
  backgroundJobsStore,
  useAllBackgroundTasks,
  useInboxSummary,
  useIngestionJobs,
} from "@/lib/flashback/backgroundJobsStore";
import {
  listBuilderSessions,
  pauseBuilderSession,
  type CourseBuilderSessionDto,
} from "@/lib/flashback/courseBuilderApi";
import { retryIngestionJob } from "@/lib/flashback/ingestionApi";
import { cancelIngestionJob, type IngestionJobItemDto } from "@/lib/flashback/processInboxApi";
import inboxStyles from "./ProcessInboxDrawer.module.css";
import styles from "./StudioShell.module.css";

type InboxFilter = "active" | "completed" | "failed" | "all";

export interface ProcessInboxDrawerProps {
  open: boolean;
  onClose: () => void;
  onOpenNewImport: () => void;
  onOpenCourse: (job: IngestionJobItemDto) => void;
  onResumeBuilderSession?: (session: CourseBuilderSessionDto) => void;
  onError: (msg: string) => void;
}

function renderSourceKindIcon(kind: string | null) {
  switch (kind) {
    case "youtube":
      return <Video size={16} strokeWidth={1.8} className={inboxStyles.kindIcon} aria-hidden="true" />;
    case "audio":
      return <FileAudio size={16} strokeWidth={1.8} className={inboxStyles.kindIcon} aria-hidden="true" />;
    case "image":
      return <ImageIcon size={16} strokeWidth={1.8} className={inboxStyles.kindIcon} aria-hidden="true" />;
    case "web_url":
      return <Globe size={16} strokeWidth={1.8} className={inboxStyles.kindIcon} aria-hidden="true" />;
    default:
      return <FileText size={16} strokeWidth={1.8} className={inboxStyles.kindIcon} aria-hidden="true" />;
  }
}

function formatLocalTaskLabel(taskName: string): string {
  if (taskName.startsWith("workshops:flashcards:")) return "Génération de flashcards";
  if (taskName.startsWith("workshops:quiz:")) return "Génération de QCM";
  if (taskName.startsWith("workshops:blank_page:")) return "Évaluation Page Blanche";
  if (taskName.startsWith("workshops:saboteur:")) return "Défi du Saboteur";
  if (taskName.startsWith("workshops:drill:")) return "Drill rapide";
  if (taskName.startsWith("mindmap:")) return "Génération de Mindmap";
  if (taskName.startsWith("studio:podcast:")) return "Synthèse de Podcast 2 voix";
  if (taskName.startsWith("studio:slides:")) return "Génération de Slides";
  if (taskName.startsWith("studio:rehearsal:")) return "Simulation Coach Oral";
  if (taskName.startsWith("courses:memo:")) return "Fiche Mémo de synthèse";
  if (taskName.startsWith("courses:custom_course:")) return "Rédaction de cours personnalisé";
  if (taskName.startsWith("oscours:generate:")) return "Parcours Oscours !";
  if (taskName.startsWith("oscours:diagnostic:")) return "Mini-quiz diagnostic Oscours !";
  if (taskName.startsWith("oscours:illustration:")) return "Illustration Oscours !";
  if (taskName.startsWith("oscours:simpler:")) return "Autre analogie Oscours !";
  if (taskName.startsWith("oscours:ask:")) return "Réponse Oscours !";
  return taskName;
}

export function ProcessInboxDrawer({
  open,
  onClose,
  onOpenNewImport,
  onOpenCourse,
  onResumeBuilderSession,
  onError,
}: ProcessInboxDrawerProps) {
  const jobs = useIngestionJobs();
  const summary = useInboxSummary();
  const localTasks = useAllBackgroundTasks();
  const [filter, setFilter] = useState<InboxFilter>("all");
  const [refreshing, setRefreshing] = useState(false);
  const [retryingJobId, setRetryingJobId] = useState<string | null>(null);
  const [cancellingJobId, setCancellingJobId] = useState<string | null>(null);
  const [stoppingAll, setStoppingAll] = useState(false);
  const [builderSessions, setBuilderSessions] = useState<CourseBuilderSessionDto[]>([]);

  useEffect(() => {
    if (!open) {
      return;
    }
    let active = true;
    void backgroundJobsStore.syncIngestionJobs();
    void listBuilderSessions()
      .then((sessions) => {
        if (active) {
          setBuilderSessions(sessions.filter((s) => s.status !== "completed"));
        }
      })
      .catch(() => undefined);

    const onWindowKeyDown = (ev: KeyboardEvent) => {
      if (ev.code === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onWindowKeyDown);
    return () => {
      active = false;
      window.removeEventListener("keydown", onWindowKeyDown);
    };
  }, [open, onClose]);

  const activeJobs = useMemo(
    () => jobs.filter((j) => j.status === "queued" || j.status === "running"),
    [jobs],
  );
  const completedJobs = useMemo(
    () => jobs.filter((j) => j.status === "completed"),
    [jobs],
  );
  const failedJobs = useMemo(
    () => jobs.filter((j) => j.status === "failed" || j.status === "cancelled"),
    [jobs],
  );

  const visibleJobs = useMemo(() => {
    switch (filter) {
      case "active":
        return activeJobs;
      case "completed":
        return completedJobs;
      case "failed":
        return failedJobs;
      default:
        return jobs;
    }
  }, [filter, activeJobs, completedJobs, failedJobs, jobs]);

  const runningLocalTasks = useMemo(
    () => localTasks.filter((item) => item.state.status === "running" || item.state.status === "error"),
    [localTasks],
  );

  if (!open) {
    return null;
  }

  async function handleManualRefresh() {
    setRefreshing(true);
    try {
      await backgroundJobsStore.syncIngestionJobs();
      const sessions = await listBuilderSessions().catch(() => []);
      setBuilderSessions(sessions.filter((s) => s.status !== "completed"));
    } finally {
      setRefreshing(false);
    }
  }

  async function handleRetry(job: IngestionJobItemDto) {
    if (retryingJobId) {
      return;
    }
    setRetryingJobId(job.job_id);
    try {
      await retryIngestionJob(job.job_id);
      if (job.source_id) {
        backgroundJobsStore.startImportPolling(
          job.theme_id ?? "__auto__",
          job.source_id,
        );
      }
      await backgroundJobsStore.syncIngestionJobs();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Impossible de relancer cette tâche.");
    } finally {
      setRetryingJobId(null);
    }
  }

  async function handleCancelJob(job: IngestionJobItemDto) {
    if (cancellingJobId) {
      return;
    }
    setCancellingJobId(job.job_id);
    try {
      await cancelIngestionJob(job.job_id);
      const sourceIds = [
        ...(job.source_id ? [job.source_id] : []),
        ...(Array.isArray(job.source_ids) ? job.source_ids : []),
      ];
      if (sourceIds.length > 0) {
        backgroundJobsStore.stopPollingForSourceIds(sourceIds);
      }
      await backgroundJobsStore.syncIngestionJobs();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Impossible d'arrêter cette tâche.");
    } finally {
      setCancellingJobId(null);
    }
  }

  async function handleStopBuilderSession(sess: CourseBuilderSessionDto) {
    try {
      const updated = await pauseBuilderSession(sess.id);
      setBuilderSessions((prev) =>
        prev.map((item) => (item.id === sess.id ? updated : item)),
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : "Impossible d'arrêter la génération du cours.");
    }
  }

  async function handleCancelAll() {
    if (stoppingAll) {
      return;
    }
    setStoppingAll(true);
    try {
      backgroundJobsStore.cancelAllLocalTasks();
      const toCancel = jobs.filter((j) => j.status === "queued" || j.status === "running");
      await Promise.allSettled(
        toCancel.map(async (job) => {
          await cancelIngestionJob(job.job_id);
          const sourceIds = [
            ...(job.source_id ? [job.source_id] : []),
            ...(Array.isArray(job.source_ids) ? job.source_ids : []),
          ];
          if (sourceIds.length > 0) {
            backgroundJobsStore.stopPollingForSourceIds(sourceIds);
          }
        }),
      );
      const generatingBuilders = builderSessions.filter((s) => s.status === "generating");
      if (generatingBuilders.length > 0) {
        await Promise.allSettled(generatingBuilders.map((s) => pauseBuilderSession(s.id)));
        const refreshed = await listBuilderSessions().catch(() => []);
        setBuilderSessions(refreshed.filter((s) => s.status !== "completed"));
      }
      await backgroundJobsStore.syncIngestionJobs();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Impossible d'arrêter toutes les tâches.");
    } finally {
      setStoppingAll(false);
    }
  }

  const hasAnyStoppable =
    summary.totalRunning > 0 || builderSessions.some((s) => s.status === "generating");

  return (
    <div
      className={inboxStyles.backdrop}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <aside
        className={inboxStyles.drawer}
        role="dialog"
        aria-modal="true"
        aria-labelledby="process-inbox-title"
      >
        <div className={inboxStyles.header}>
          <div className={inboxStyles.titleRow}>
            <span className={inboxStyles.iconBadge} aria-hidden="true">
              {summary.totalRunning > 0 ? (
                <Loader2 size={18} strokeWidth={2} className={inboxStyles.spin} />
              ) : (
                <Inbox size={18} strokeWidth={1.85} />
              )}
            </span>
            <div>
              <h2 id="process-inbox-title" className={styles.sectionHeading} style={{ margin: 0 }}>
                Inbox · Processus en cours
              </h2>
              <p className={inboxStyles.subtitle}>
                {summary.activeCount > 0
                  ? `${summary.activeCount} import${summary.activeCount > 1 ? "s" : ""} actif${summary.activeCount > 1 ? "s" : ""}`
                  : "Aucun import en attente"}
                {summary.failedCount > 0
                  ? ` · ${summary.failedCount} en échec`
                  : ""}
              </p>
            </div>
          </div>

          <div className={inboxStyles.headerActions}>
            {hasAnyStoppable && (
              <button
                type="button"
                className={styles.btnGhost}
                style={{
                  padding: "0.28rem 0.6rem",
                  fontSize: "0.76rem",
                  color: "var(--accent-coral)",
                }}
                onClick={() => void handleCancelAll()}
                disabled={stoppingAll}
                title="Arrêter toutes les tâches en cours"
              >
                <Square size={12} strokeWidth={2.2} fill="currentColor" aria-hidden="true" />
                {stoppingAll ? "Arrêt..." : "Tout arrêter"}
              </button>
            )}
            <button
              type="button"
              className={styles.btnGhost}
              onClick={() => void handleManualRefresh()}
              disabled={refreshing}
              title="Rafraîchir l'état des tâches"
              aria-label="Rafraîchir l'Inbox"
            >
              <RefreshCw
                size={15}
                strokeWidth={1.8}
                className={refreshing ? inboxStyles.spin : undefined}
              />
            </button>
            <button
              type="button"
              className={styles.btnGhost}
              onClick={onClose}
              aria-label="Fermer l'Inbox"
            >
              <X size={17} strokeWidth={2} />
            </button>
          </div>
        </div>

        <div className={inboxStyles.filtersRow}>
          <div className={inboxStyles.filterTabs} role="tablist" aria-label="Filtrer les processus">
            <button
              type="button"
              role="tab"
              aria-selected={filter === "all"}
              className={`${inboxStyles.filterBtn} ${
                filter === "all" ? inboxStyles.filterBtnActive : ""
              }`}
              onClick={() => setFilter("all")}
            >
              Tout ({jobs.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={filter === "active"}
              className={`${inboxStyles.filterBtn} ${
                filter === "active" ? inboxStyles.filterBtnActive : ""
              }`}
              onClick={() => setFilter("active")}
            >
              En cours ({activeJobs.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={filter === "completed"}
              className={`${inboxStyles.filterBtn} ${
                filter === "completed" ? inboxStyles.filterBtnActive : ""
              }`}
              onClick={() => setFilter("completed")}
            >
              Terminés ({completedJobs.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={filter === "failed"}
              className={`${inboxStyles.filterBtn} ${
                filter === "failed" ? inboxStyles.filterBtnActive : ""
              }`}
              onClick={() => setFilter("failed")}
            >
              Échecs ({failedJobs.length})
            </button>
          </div>

          <button
            type="button"
            className={styles.btnPrimary}
            style={{ padding: "0.34rem 0.72rem", fontSize: "0.78rem" }}
            onClick={() => {
              onClose();
              onOpenNewImport();
            }}
          >
            <Plus size={14} strokeWidth={2} aria-hidden="true" />
            Nouvel import
          </button>
        </div>

        <div className={inboxStyles.scrollBody}>
          {builderSessions.length > 0 && (filter === "all" || filter === "active") && (
            <section className={inboxStyles.sectionBlock} aria-label="Créations de cours de zéro">
              <p className={inboxStyles.sectionLabel}>
                Création de cours de zéro ({builderSessions.length})
              </p>
              {builderSessions.map((sess) => {
                const doneParts = sess.outline.parts.filter((p) => p.status === "done").length;
                const totalParts = sess.outline.parts.length;
                return (
                  <div
                    key={sess.id}
                    className={`${inboxStyles.jobCard} ${
                      sess.status === "generating" ? inboxStyles.jobCardActive : ""
                    }`}
                  >
                    <div className={inboxStyles.jobTopRow}>
                      <div className={inboxStyles.jobTitleGroup}>
                        <Wand2 size={16} className={inboxStyles.kindIcon} aria-hidden="true" />
                        <div>
                          <div className={inboxStyles.jobTitle}>{sess.outline.title || sess.topic}</div>
                          <div className={inboxStyles.jobTargetMeta}>
                            {doneParts}/{totalParts} parties · {sess.subject_name || "Cours IA"}
                          </div>
                        </div>
                      </div>
                      <span
                        className={`${inboxStyles.statusPill} ${
                          sess.status === "failed"
                            ? inboxStyles.statusFailed
                            : inboxStyles.statusRunning
                        }`}
                      >
                        {sess.status === "generating"
                          ? "Rédaction..."
                          : sess.status === "paused"
                            ? "En pause"
                            : "Plan à valider"}
                      </span>
                    </div>
                    {(onResumeBuilderSession || sess.status === "generating") && (
                      <div className={inboxStyles.jobFooterRow}>
                        <span className={inboxStyles.progressMsg}>{sess.theme_title}</span>
                        <div style={{ display: "inline-flex", gap: "0.4rem", flexWrap: "wrap" }}>
                          {sess.status === "generating" && (
                            <button
                              type="button"
                              className={styles.btnGhost}
                              style={{
                                padding: "0.28rem 0.62rem",
                                fontSize: "0.78rem",
                                color: "var(--accent-coral)",
                              }}
                              onClick={() => void handleStopBuilderSession(sess)}
                            >
                              <Square size={11} strokeWidth={2.2} fill="currentColor" aria-hidden="true" />
                              Arrêter
                            </button>
                          )}
                          {onResumeBuilderSession && (
                            <button
                              type="button"
                              className={styles.btnSecondary}
                              style={{ padding: "0.28rem 0.62rem", fontSize: "0.78rem" }}
                              onClick={() => {
                                onClose();
                                onResumeBuilderSession(sess);
                              }}
                            >
                              Reprendre
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </section>
          )}

          {runningLocalTasks.length > 0 && (filter === "all" || filter === "active") && (
            <section className={inboxStyles.sectionBlock} aria-label="Atelier et studio IA en cours">
              <p className={inboxStyles.sectionLabel}>
                Générations IA en arrière-plan ({runningLocalTasks.length})
              </p>
              {runningLocalTasks.map((item) => (
                <div
                  key={item.taskKey}
                  className={`${inboxStyles.jobCard} ${
                    item.state.status === "running"
                      ? inboxStyles.jobCardActive
                      : inboxStyles.jobCardFailed
                  }`}
                >
                  <div className={inboxStyles.jobTopRow}>
                    <div className={inboxStyles.jobTitleGroup}>
                      <Sparkles size={15} className={inboxStyles.kindIcon} aria-hidden="true" />
                      <div>
                        <div className={inboxStyles.jobTitle}>
                          {formatLocalTaskLabel(item.taskKey)}
                        </div>
                        {item.state.error && (
                          <div className={inboxStyles.errorMsg}>{item.state.error}</div>
                        )}
                      </div>
                    </div>
                    <div style={{ display: "inline-flex", alignItems: "center", gap: "0.45rem" }}>
                      <span
                        className={`${inboxStyles.statusPill} ${
                          item.state.status === "running"
                            ? inboxStyles.statusRunning
                            : inboxStyles.statusFailed
                        }`}
                      >
                        {item.state.status === "running" ? (
                          <>
                            <Loader2 size={12} className={inboxStyles.spin} aria-hidden="true" />
                            En cours
                          </>
                        ) : (
                          "Erreur"
                        )}
                      </span>
                      <button
                        type="button"
                        className={styles.btnGhost}
                        style={{
                          padding: "0.24rem 0.56rem",
                          fontSize: "0.76rem",
                          color: "var(--accent-coral)",
                        }}
                        onClick={() => backgroundJobsStore.cancelTask(item.taskKey)}
                        aria-label={
                          item.state.status === "running"
                            ? `Arrêter ${formatLocalTaskLabel(item.taskKey)}`
                            : `Effacer ${formatLocalTaskLabel(item.taskKey)}`
                        }
                      >
                        <Square size={11} strokeWidth={2.2} fill="currentColor" aria-hidden="true" />
                        {item.state.status === "running" ? "Arrêter" : "Effacer"}
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </section>
          )}

          <section className={inboxStyles.sectionBlock} aria-label="Imports et enrichissements de cours">
            <p className={inboxStyles.sectionLabel}>
              Imports &amp; enrichissements ({visibleJobs.length})
            </p>

            {visibleJobs.length === 0 ? (
              <div className={inboxStyles.emptyState}>
                <CheckCircle2 size={24} strokeWidth={1.75} aria-hidden="true" />
                <div>
                  {filter === "active"
                    ? "Aucun import en cours : tout est prêt."
                    : "Aucun traitement dans cette catégorie."}
                </div>
              </div>
            ) : (
              visibleJobs.map((job) => {
                const isRunning = job.status === "queued" || job.status === "running";
                const isCancelled = job.status === "cancelled";
                const isFailed = job.status === "failed";
                const isDone = job.status === "completed";
                return (
                  <article
                    key={job.job_id}
                    className={`${inboxStyles.jobCard} ${
                      isRunning
                        ? inboxStyles.jobCardActive
                        : isFailed || isCancelled
                          ? inboxStyles.jobCardFailed
                          : ""
                    }`}
                  >
                    <div className={inboxStyles.jobTopRow}>
                      <div className={inboxStyles.jobTitleGroup}>
                        {renderSourceKindIcon(job.source_kind)}
                        <div style={{ minWidth: 0 }}>
                          <div className={inboxStyles.jobTitle}>{job.label}</div>
                          <div className={inboxStyles.jobTargetMeta}>
                            {job.is_append
                              ? `Ajout dans « ${job.course_title || "le cours ciblé"} »`
                              : job.course_title
                                ? `Cours : ${job.course_title}`
                                : job.theme_title
                                  ? `Thème : ${job.theme_title}`
                                  : "Classement automatique par l'Agent Bibliothécaire"}
                          </div>
                        </div>
                      </div>

                      <span
                        className={`${inboxStyles.statusPill} ${
                          isDone
                            ? inboxStyles.statusDone
                            : isFailed || isCancelled
                              ? inboxStyles.statusFailed
                              : inboxStyles.statusRunning
                        }`}
                      >
                        {job.status === "running" && (
                          <>
                            <Loader2 size={12} className={inboxStyles.spin} aria-hidden="true" />
                            <span className="tabular-nums">{job.progress_pct} %</span>
                          </>
                        )}
                        {job.status === "queued" && (
                          <>
                            <Clock size={12} aria-hidden="true" />
                            File d&apos;attente
                          </>
                        )}
                        {isDone && (
                          <>
                            <CheckCircle2 size={12} aria-hidden="true" />
                            Terminé
                          </>
                        )}
                        {isFailed && (
                          <>
                            <AlertTriangle size={12} aria-hidden="true" />
                            Échec
                          </>
                        )}
                        {isCancelled && (
                          <>
                            <Square size={11} aria-hidden="true" />
                            Arrêté
                          </>
                        )}
                      </span>
                    </div>

                    {isRunning && (
                      <div className={inboxStyles.progressTrack}>
                        <div
                          className={inboxStyles.progressFill}
                          style={{ width: `${Math.max(8, job.progress_pct)}%` }}
                        />
                      </div>
                    )}

                    <div className={inboxStyles.jobFooterRow}>
                      <span className={isFailed ? inboxStyles.errorMsg : inboxStyles.progressMsg}>
                        {isFailed
                          ? job.last_error || job.progress_message || "Traitement interrompu (fichier intact)."
                          : isCancelled
                            ? job.progress_message || "Arrêté par l'utilisateur."
                            : job.progress_message || (isDone ? "Disponible dans le cours." : "En préparation...")}
                      </span>

                      <div style={{ display: "inline-flex", gap: "0.4rem", flexWrap: "wrap" }}>
                        {isRunning && (
                          <button
                            type="button"
                            className={styles.btnGhost}
                            style={{
                              padding: "0.28rem 0.65rem",
                              fontSize: "0.78rem",
                              color: "var(--accent-coral)",
                            }}
                            disabled={cancellingJobId === job.job_id}
                            onClick={() => void handleCancelJob(job)}
                          >
                            <Square size={11} strokeWidth={2.2} fill="currentColor" aria-hidden="true" />
                            {cancellingJobId === job.job_id ? "Arrêt..." : "Arrêter"}
                          </button>
                        )}
                        {(isFailed || isCancelled) && (
                          <button
                            type="button"
                            className={styles.btnSecondary}
                            style={{ padding: "0.28rem 0.65rem", fontSize: "0.78rem" }}
                            disabled={retryingJobId === job.job_id}
                            onClick={() => void handleRetry(job)}
                          >
                            <RotateCcw size={13} strokeWidth={1.8} aria-hidden="true" />
                            Relancer
                          </button>
                        )}
                        {job.course_id && (
                          <button
                            type="button"
                            className={styles.btnPrimary}
                            style={{ padding: "0.28rem 0.65rem", fontSize: "0.78rem" }}
                            onClick={() => onOpenCourse(job)}
                          >
                            Ouvrir le cours
                            <ArrowRight size={13} strokeWidth={1.9} aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })
            )}
          </section>
        </div>
      </aside>
    </div>
  );
}
