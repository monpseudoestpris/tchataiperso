"use client";

import {
  AlertTriangle,
  Archive,
  ArrowRight,
  CheckCircle2,
  FolderInput,
  GraduationCap,
  Inbox,
  Loader2,
  RefreshCw,
  Sparkles,
  Sprout,
} from "lucide-react";
import { useMemo, useState } from "react";
import type { BrainJob, BrainNoteSummary } from "@/lib/brain-api";
import { getBrainThemeColor } from "@/lib/brain-theme-colors";
import { BrainGardenerPanel } from "./brain-gardener-panel";
import { BrainSrsReviewPanel } from "./brain-srs-review-panel";
import styles from "./brain-studio.module.css";

export interface BrainFluxViewProps {
  notes: BrainNoteSummary[];
  jobs?: BrainJob[];
  folders: string[];
  onOpenCapture: () => void;
  onOpenNote: (noteId: string) => void;
  onAnalyzeNote: (noteId: string) => void;
  onMoveNoteToFolder: (noteId: string, targetFolder: string) => Promise<void>;
  onArchiveNote: (noteId: string) => Promise<void>;
  onRetryJob?: (jobId: string) => Promise<void>;
  onGardenerMutated?: (toastMsg: string) => Promise<void>;
}

const JOB_KIND_LABEL: Record<string, string> = {
  url_capture: "Lien / Vidéo (Synthèse 75 % + Transcript)",
  voice_memo: "Mémo vocal structuré (Résumé + Tâches)",
  text_triage: " Classement & Métadonnées",
};

export function BrainFluxView({
  notes,
  jobs = [],
  folders,
  onOpenCapture,
  onOpenNote,
  onAnalyzeNote,
  onMoveNoteToFolder,
  onArchiveNote,
  onRetryJob,
  onGardenerMutated,
}: BrainFluxViewProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [filterMode, setFilterMode] = useState<"inbox" | "recent" | "gardener">("inbox");

  const visibleJobs = useMemo(
    () => jobs.filter((j) => j.status === "pending" || j.status === "running" || j.status === "failed"),
    [jobs],
  );

  const inboxNotes = useMemo(
    () => notes.filter((n) => n.folder.toLowerCase() === "inbox" || n.folder === ""),
    [notes],
  );
  const recentNotes = useMemo(() => notes.slice(0, 20), [notes]);
  const displayed = filterMode === "inbox" ? inboxNotes : recentNotes;
  const targetFolders = useMemo(
    () => folders.filter((f) => f && f.toLowerCase() !== "inbox"),
    [folders],
  );

  const runAction = async (noteId: string, fn: () => Promise<void>) => {
    if (busyId) return;
    setBusyId(noteId);
    try {
      await fn();
    } finally {
      setBusyId(null);
    }
  };

  return (
    <main className={styles.paperPane}>
      <div className={styles.modeContainer}>
        <div className={styles.modeHeader}>
          <div>
            <h2 className={styles.modeTitle}>
              <Inbox size={18} aria-hidden="true" />
              <span>Flux &amp; Boîte de réception</span>
            </h2>
            <p className={styles.modeSubtitle}>
              Triez vos captures rapides sans friction : analysez, classez dans un dossier ou mettez au compost.
            </p>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <div className={styles.docModeSwitch} role="group" aria-label="Filtre du flux">
              <button
                type="button"
                className={`${styles.docModeBtn} ${filterMode === "inbox" ? styles.docModeBtnActive : ""}`}
                onClick={() => setFilterMode("inbox")}
              >
                À trier ({inboxNotes.length})
              </button>
              <button
                type="button"
                className={`${styles.docModeBtn} ${filterMode === "recent" ? styles.docModeBtnActive : ""}`}
                onClick={() => setFilterMode("recent")}
              >
                Récentes ({recentNotes.length})
              </button>
              <button
                type="button"
                className={`${styles.docModeBtn} ${filterMode === "gardener" ? styles.docModeBtnActive : ""}`}
                onClick={() => setFilterMode("gardener")}
                title="Contradictions, 3 notes orphelines et propositions de compost"
              >
                <Sprout size={12} aria-hidden="true" />
                <span>Jardinier</span>
              </button>
            </div>
            <button
              type="button"
              className={`${styles.iconBtn} ${styles.iconBtnPrimary}`}
              onClick={onOpenCapture}
            >
              <Sparkles size={14} aria-hidden="true" />
              <span>Nouvelle capture</span>
            </button>
          </div>
        </div>

        {visibleJobs.length > 0 && (
          <section className={styles.fluxList} aria-label="Traitements en arrière-plan">
            <p className={styles.sectionLabel} style={{ margin: 0 }}>
              Traitements en arrière-plan ({visibleJobs.length})
            </p>
            {visibleJobs.map((job) => (
              <div key={job.job_id} className={styles.fluxCard}>
                <div className={styles.fluxCardMain}>
                  <button
                    type="button"
                    className={styles.fluxCardTitle}
                    onClick={() => onOpenNote(job.note_id)}
                  >
                    {job.status === "failed" ? (
                      <AlertTriangle size={14} color="#dc2626" aria-hidden="true" />
                    ) : (
                      <Loader2 size={14} className={styles.inboxIcon} aria-hidden="true" />
                    )}
                    <span>{job.note_title || "Capture en cours"}</span>
                  </button>
                  <div className={styles.fluxCardMeta}>
                    <span>{JOB_KIND_LABEL[job.job_kind] ?? job.job_kind}</span>
                    <span>
                      ·{" "}
                      {job.status === "running"
                        ? "Extraction & synthèse en cours…"
                        : job.status === "pending"
                          ? "En file d'attente…"
                          : `Échec (${job.error_msg || "erreur"})`}
                    </span>
                  </div>
                </div>
                {job.status === "failed" && onRetryJob && (
                  <button
                    type="button"
                    className={styles.iconBtn}
                    onClick={() => void onRetryJob(job.job_id)}
                  >
                    <RefreshCw size={13} aria-hidden="true" />
                    <span>Réessayer</span>
                  </button>
                )}
              </div>
            ))}
          </section>
        )}

        {filterMode === "gardener" ? (
          <BrainGardenerPanel
            notes={notes}
            onOpenNote={onOpenNote}
            onMutated={onGardenerMutated ?? (async () => {})}
          />
        ) : displayed.length === 0 ? (
          <div className={styles.emptyState} style={{ padding: "48px 16px" }}>
            <CheckCircle2 size={26} className={styles.inboxIcon} aria-hidden="true" />
            <p className={styles.emptyTitle}>Boîte de réception vide</p>
            <p className={styles.emptyDesc}>
              Toutes vos captures ont été classées. Jetez une idée, une URL YouTube, un PDF ou un mémo vocal à tout moment.
            </p>
            <button
              type="button"
              className={`${styles.iconBtn} ${styles.iconBtnPrimary}`}
              onClick={onOpenCapture}
            >
              <Sparkles size={14} aria-hidden="true" />
              <span>Lancer Capture Express</span>
            </button>
          </div>
        ) : (
          <div className={styles.fluxList}>
            {displayed.map((n) => {
              const isBusy = busyId === n.note_id;
              return (
                <article key={n.note_id} className={styles.fluxCard}>
                  <div className={styles.fluxCardMain}>
                    <button
                      type="button"
                      className={styles.fluxCardTitle}
                      onClick={() => onOpenNote(n.note_id)}
                    >
                      <span>{n.title}</span>
                      <ArrowRight size={13} aria-hidden="true" />
                    </button>
                    <div className={styles.fluxCardMeta}>
                      <span>{n.folder || "Sans dossier"}</span>
                      {n.date && <span>· {n.date}</span>}
                      <span>· {n.word_count} mots</span>
                      {(n.tags ?? []).slice(0, 4).map((t) => {
                        const tone = getBrainThemeColor(t);
                        return (
                          <span
                            key={t}
                            className={styles.fluxTagBadge}
                            style={{
                              color: tone,
                              background: `color-mix(in srgb, ${tone} 13%, transparent)`,
                            }}
                          >
                            {t}
                          </span>
                        );
                      })}
                    </div>
                  </div>

                  <div className={styles.fluxCardActions}>
                    <button
                      type="button"
                      className={styles.ghostIconBtn}
                      onClick={() => onAnalyzeNote(n.note_id)}
                      disabled={isBusy}
                      title="Analyser les liens et thèmes avec Gemini 4 Hydrogen"
                    >
                      <Sparkles size={13} aria-hidden="true" />
                      <span>Analyser</span>
                    </button>

                    {targetFolders.length > 0 && (
                      <label className={styles.fluxMoveSelectWrap}>
                        <FolderInput size={13} aria-hidden="true" />
                        <select
                          className={styles.propSelect}
                          style={{ width: "auto", fontSize: "0.76rem", padding: "3px 8px" }}
                          value=""
                          disabled={isBusy}
                          aria-label={`Classer ${n.title} dans un dossier`}
                          onChange={(e) => {
                            const dest = e.target.value;
                            if (dest) {
                              void runAction(n.note_id, () => onMoveNoteToFolder(n.note_id, dest));
                            }
                          }}
                        >
                          <option value="">Classer dans…</option>
                          {targetFolders.map((f) => (
                            <option key={f} value={f}>
                              {f}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}

                    <button
                      type="button"
                      className={styles.ghostIconBtn}
                      onClick={() => void runAction(n.note_id, () => onArchiveNote(n.note_id))}
                      disabled={isBusy}
                      title="Déplacer en archive froide (Compost)"
                    >
                      <Archive size={13} aria-hidden="true" />
                      <span>Compost</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </main>
  );
}

export interface BrainReviewModeViewProps {
  notes: BrainNoteSummary[];
  onOpenNote: (noteId: string) => void;
  onAnalyzeNote: (noteId: string) => void;
  onMutated?: (msg: string) => Promise<void>;
}

export function BrainReviewModeView({ notes, onOpenNote, onAnalyzeNote, onMutated }: BrainReviewModeViewProps) {
  const [reviewTab, setReviewTab] = useState<"srs" | "quiz" | "prereq" | "maturation">("srs");
  const seedsAndSprouts = useMemo(
    () => notes.filter((n) => n.status === "seed" || n.status === "sprout"),
    [notes],
  );
  const notesWithOpenTasks = useMemo(
    () => notes.filter((n) => n.task_total > n.task_done),
    [notes],
  );

  return (
    <main className={styles.paperPane} style={{ overflowY: "auto" }}>
      <div className={styles.modeContainer}>
        <div className={styles.modeHeader}>
          <div>
            <h2 className={styles.modeTitle}>
              <GraduationCap size={18} aria-hidden="true" />
              <span>Révision &amp; Apprentissage actif</span>
            </h2>
            <p className={styles.modeSubtitle}>
              Ancrez vos connaissances avec la répétition espacée SM-2, les mini-quiz d&apos;application et l&apos;ordre logique des prérequis.
            </p>
          </div>
          <div className={styles.docModeSwitch} role="group" aria-label="Outils de révision">
            <button
              type="button"
              className={`${styles.docModeBtn} ${reviewTab === "srs" ? styles.docModeBtnActive : ""}`}
              onClick={() => setReviewTab("srs")}
            >
              Cartes SM-2
            </button>
            <button
              type="button"
              className={`${styles.docModeBtn} ${reviewTab === "quiz" ? styles.docModeBtnActive : ""}`}
              onClick={() => setReviewTab("quiz")}
            >
              Mini-Quiz
            </button>
            <button
              type="button"
              className={`${styles.docModeBtn} ${reviewTab === "prereq" ? styles.docModeBtnActive : ""}`}
              onClick={() => setReviewTab("prereq")}
            >
              Prérequis
            </button>
            <button
              type="button"
              className={`${styles.docModeBtn} ${reviewTab === "maturation" ? styles.docModeBtnActive : ""}`}
              onClick={() => setReviewTab("maturation")}
            >
              Maturation ({seedsAndSprouts.length})
            </button>
          </div>
        </div>

        {reviewTab !== "maturation" ? (
          <BrainSrsReviewPanel
            notes={notes}
            activeTab={reviewTab}
            onOpenNote={onOpenNote}
            onMutated={onMutated}
          />
        ) : (
          <>
            <div className={styles.reviewStatsRow}>
              <div className={styles.reviewStatCard}>
                <span className={styles.reviewStatValue}>{seedsAndSprouts.length}</span>
                <span className={styles.reviewStatLabel}>Notes à faire mûrir</span>
              </div>
              <div className={styles.reviewStatCard}>
                <span className={styles.reviewStatValue}>
                  {notesWithOpenTasks.reduce((acc, n) => acc + (n.task_total - n.task_done), 0)}
                </span>
                <span className={styles.reviewStatLabel}>Tâches ouvertes</span>
              </div>
              <div className={styles.reviewStatCard}>
                <span className={styles.reviewStatValue}>
                  {notes.filter((n) => n.status === "evergreen").length}
                </span>
                <span className={styles.reviewStatLabel}>Notes ancrées</span>
              </div>
            </div>

            {seedsAndSprouts.length === 0 ? (
              <div className={styles.emptyState} style={{ padding: "36px 16px" }}>
                <Sprout size={24} className={styles.inboxIcon} aria-hidden="true" />
                <p className={styles.emptyTitle}>Aucune graine en attente</p>
                <p className={styles.emptyDesc}>
                  Toutes vos notes actives sont déjà ancrées ou archivées.
                </p>
              </div>
            ) : (
              <div className={styles.fluxList}>
                {seedsAndSprouts.slice(0, 25).map((n) => (
                  <article key={n.note_id} className={styles.fluxCard}>
                    <div className={styles.fluxCardMain}>
                      <button
                        type="button"
                        className={styles.fluxCardTitle}
                        onClick={() => onOpenNote(n.note_id)}
                      >
                        <span>{n.title}</span>
                        <ArrowRight size={13} aria-hidden="true" />
                      </button>
                      <div className={styles.fluxCardMeta}>
                        <span>{n.status === "seed" ? "Graine" : "Pousse"}</span>
                        <span>· {n.folder || "Racine"}</span>
                        {n.task_total > 0 && (
                          <span>
                            · Tâches {n.task_done}/{n.task_total}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className={styles.fluxCardActions}>
                      <button
                        type="button"
                        className={styles.ghostIconBtn}
                        onClick={() => onAnalyzeNote(n.note_id)}
                      >
                        <Sparkles size={13} aria-hidden="true" />
                        <span>Relier &amp; Thématiser</span>
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </main>
  );
}
