"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  BookOpen,
  Feather,
  GraduationCap,
  PanelLeft,
  PanelRight,
  Sparkles,
  Users,
  Wand2,
  WifiOff,
  X,
} from "lucide-react";

import { AiPremiumToggle } from "@/components/ai-premium-toggle";
import { useOfflineMode } from "@/lib/offline-mode";
import {
  writingApi,
  type WritingChapterStatus,
  type WritingNoteCategory,
  type WritingProjectDetail,
  type WritingProjectKind,
  type WritingProjectSummary,
  type WritingReviewFocus,
  type WritingWriter,
} from "@/lib/writing-api";
import {
  loadEditorPrefs,
  pickLocalWritingDirectory,
  saveEditorPrefs,
  syncProjectToLocalDirectory,
  type FsDirectoryHandle,
  type WritingEditorPrefs,
  type WritingFontFamily,
  type WritingPaperTheme,
} from "@/lib/writing-local-fs";
import { WritingAutoStoryPanel } from "./writing-auto-story-panel";
import { WritingEditor, type WritingEditorHandle } from "./writing-editor";
import { WritingLexiconPanel } from "./writing-lexicon-panel";
import { WritingReviewPanel } from "./writing-review-panel";
import { WritingSidebar } from "./writing-sidebar";
import { WritingWorkshopPanel } from "./writing-workshop-panel";
import { WritingWritersPanel } from "./writing-writers-panel";
import styles from "./writing-studio.module.css";

export interface WritingStudioModalProps {
  open: boolean;
  standalone?: boolean;
  initialTab?: string | null;
  onClose: () => void;
}

type MainMode = "write" | "workshop" | "auto";
type RightSalonTab = "review" | "writers" | "lexicon";

export function WritingStudioModal({
  open,
  standalone = false,
  initialTab,
  onClose,
}: WritingStudioModalProps) {
  const { isOffline: offlineMode } = useOfflineMode();
  const [mode, setMode] = useState<MainMode>(
    initialTab === "workshop" ? "workshop" : initialTab === "auto" ? "auto" : "write",
  );
  const [prefs, setPrefs] = useState<WritingEditorPrefs>(() => loadEditorPrefs());
  const [zenMode, setZenMode] = useState(false);
  const [showLeft, setShowLeft] = useState(true);
  const [showRight, setShowRight] = useState(true);
  const [rightTab, setRightTab] = useState<RightSalonTab>("review");

  const [projects, setProjects] = useState<WritingProjectSummary[]>([]);
  const [activeProject, setActiveProject] = useState<WritingProjectDetail | null>(null);
  const [activeChapterId, setActiveChapterId] = useState<string | null>(null);
  const [writers, setWriters] = useState<WritingWriter[]>([]);
  const [saveState, setSaveState] = useState<"saved" | "saving" | "dirty" | "error">("saved");
  const [reviewBusy, setReviewBusy] = useState(false);
  const [pendingExcerpt, setPendingExcerpt] = useState("");
  const [lexiconQuery, setLexiconQuery] = useState("");
  const [lexiconMode, setLexiconMode] = useState<"synonyms" | "lexicon">("lexicon");
  const [lexiconNonce, setLexiconNonce] = useState(0);
  const [toast, setToast] = useState("");

  const [localDirHandle, setLocalDirHandle] = useState<FsDirectoryHandle | null>(null);
  const editorRef = useRef<WritingEditorHandle>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? "" : cur)), 3200);
  };

  const loadProject = useCallback(async (projectId: string) => {
    const detail = await writingApi.getProject(projectId);
    setActiveProject(detail);
    setActiveChapterId((prev) =>
      prev && detail.chapters.some((c) => c.id === prev) ? prev : detail.chapters[0]?.id ?? null,
    );
  }, []);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void (async () => {
      const [projRes, writersRes] = await Promise.all([writingApi.listProjects(), writingApi.listWriters()]);
      if (cancelled) return;
      setProjects(projRes.projects);
      setWriters(writersRes.writers);
      if (projRes.projects.length > 0) {
        const detail = await writingApi.getProject(projRes.projects[0].id);
        if (cancelled) return;
        setActiveProject(detail);
        setActiveChapterId((prev) =>
          prev && detail.chapters.some((c) => c.id === prev) ? prev : detail.chapters[0]?.id ?? null,
        );
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    saveEditorPrefs(prefs);
  }, [prefs]);

  const activeChapter = activeProject?.chapters.find((c) => c.id === activeChapterId) ?? activeProject?.chapters[0] ?? null;
  const activeChapterIndex = activeProject && activeChapter
    ? activeProject.chapters.findIndex((c) => c.id === activeChapter.id)
    : -1;

  const scheduleChapterSave = (
    chapterId: string,
    patch: Partial<{
      title: string;
      summary: string;
      status: WritingChapterStatus;
      content_json: Record<string, unknown>;
      content_html: string;
      content_text: string;
    }>,
  ) => {
    setSaveState("dirty");
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(async () => {
      setSaveState("saving");
      try {
        const updated = await writingApi.updateChapter(chapterId, patch);
        setActiveProject((prev) => {
          if (!prev) return prev;
          const nextChs = prev.chapters.map((c) => (c.id === updated.id ? updated : c));
          const total = nextChs.reduce((sum, c) => sum + (c.word_count || 0), 0);
          return { ...prev, chapters: nextChs, total_words: total };
        });
        setSaveState("saved");
      } catch {
        setSaveState("error");
      }
    }, 600);
  };

  const handleCreateProject = async (payload: {
    title: string;
    kind: WritingProjectKind;
    genre: string;
    synopsis: string;
    initial_chapters: string[];
  }) => {
    const created = await writingApi.createProject(payload);
    setActiveProject(created);
    setActiveChapterId(created.chapters[0]?.id ?? null);
    const list = await writingApi.listProjects();
    setProjects(list.projects);
    showToast(`Ouvrage « ${created.title} » créé et sauvegardé sur disque.`);
  };

  const handleDeleteProject = async (projectId: string) => {
    await writingApi.deleteProject(projectId);
    const list = await writingApi.listProjects();
    setProjects(list.projects);
    if (list.projects.length > 0) {
      await loadProject(list.projects[0].id);
    } else {
      setActiveProject(null);
      setActiveChapterId(null);
    }
  };

  const handleCreateChapter = async (title: string, summary: string) => {
    if (!activeProject) return;
    const ch = await writingApi.createChapter(activeProject.id, { title, summary });
    await loadProject(activeProject.id);
    setActiveChapterId(ch.id);
  };

  const handleDeleteChapter = async (chapterId: string) => {
    if (!activeProject) return;
    await writingApi.deleteChapter(chapterId);
    await loadProject(activeProject.id);
  };

  const handleMoveChapter = async (chapterId: string, dir: -1 | 1) => {
    if (!activeProject) return;
    const ids = activeProject.chapters.map((c) => c.id);
    const idx = ids.indexOf(chapterId);
    const target = idx + dir;
    if (idx < 0 || target < 0 || target >= ids.length) return;
    [ids[idx], ids[target]] = [ids[target], ids[idx]];
    await writingApi.reorderChapters(activeProject.id, ids);
    await loadProject(activeProject.id);
  };

  const handleCreateNote = async (category: WritingNoteCategory, title: string, contentMd: string) => {
    if (!activeProject) return;
    await writingApi.createNote(activeProject.id, { category, title, content_md: contentMd });
    await loadProject(activeProject.id);
    showToast("Fiche ajoutée et sauvegardée hors-ligne.");
  };

  const handleDeleteNote = async (noteId: string) => {
    if (!activeProject) return;
    await writingApi.deleteNote(noteId);
    await loadProject(activeProject.id);
  };

  const handleRunReview = async (opts: {
    reviewer_kind: "editor" | "writer";
    writer_id?: string | null;
    focus: WritingReviewFocus;
    selected_excerpt?: string;
  }) => {
    if (!activeProject || !activeChapter) return;
    setReviewBusy(true);
    try {
      const rev = await writingApi.runReview(activeProject.id, {
        chapter_id: activeChapter.id,
        selected_excerpt: opts.selected_excerpt ?? "",
        reviewer_kind: opts.reviewer_kind,
        writer_id: opts.writer_id ?? null,
        focus: opts.focus,
      });
      setActiveProject((prev) => (prev ? { ...prev, reviews: [rev, ...prev.reviews] } : prev));
      setPendingExcerpt("");
      setRightTab("review");
      setShowRight(true);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Erreur de relecture");
    } finally {
      setReviewBusy(false);
    }
  };

  const handleReplyReview = async (reviewId: string, message: string) => {
    setReviewBusy(true);
    try {
      const updated = await writingApi.replyReview(reviewId, message);
      setActiveProject((prev) =>
        prev ? { ...prev, reviews: prev.reviews.map((r) => (r.id === updated.id ? updated : r)) } : prev,
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Erreur discussion");
    } finally {
      setReviewBusy(false);
    }
  };

  if (!open) return null;

  const content = (
    <div className={styles.shell} data-paper={prefs.paperTheme}>
      <header className={styles.topbar}>
        <div className={styles.brandGroup}>
          <span className={styles.brandIcon}>
            <Feather size={17} />
          </span>
          <span className={styles.brandTitle}>Studio Création Littéraire</span>
          {offlineMode && (
            <span className={`${styles.badge} ${styles.badgeOffline}`}>
              <WifiOff size={12} /> Hors-ligne (écriture active)
            </span>
          )}
        </div>

        <nav className={styles.modeTabs} aria-label="Modes du studio d'écriture">
          <button type="button" className={`${styles.modeTab} ${mode === "write" ? styles.modeTabActive : ""}`} onClick={() => setMode("write")}>
            <Feather size={14} /> 1. Écriture
          </button>
          <button type="button" className={`${styles.modeTab} ${mode === "workshop" ? styles.modeTabActive : ""}`} onClick={() => setMode("workshop")}>
            <GraduationCap size={14} /> 2. Apprentissage
          </button>
          <button type="button" className={`${styles.modeTab} ${mode === "auto" ? styles.modeTabActive : ""}`} onClick={() => setMode("auto")}>
            <Wand2 size={14} /> 3. Écriture auto
          </button>
        </nav>

        <div className={styles.topbarActions}>
          {!standalone && <AiPremiumToggle scope="writing" compact />}
          <select
            className={styles.select}
            style={{ width: "auto", padding: "4px 8px", fontSize: "0.78rem" }}
            value={prefs.paperTheme}
            onChange={(e) => setPrefs((p) => ({ ...p, paperTheme: e.target.value as WritingPaperTheme }))}
            aria-label="Ambiance papier"
          >
            <option value="ivory">Papier Ivoire</option>
            <option value="studio">Clair Studio</option>
            <option value="night">Nuit Douce</option>
          </select>

          <select
            className={styles.select}
            style={{ width: "auto", padding: "4px 8px", fontSize: "0.78rem" }}
            value={prefs.fontFamily}
            onChange={(e) => setPrefs((p) => ({ ...p, fontFamily: e.target.value as WritingFontFamily }))}
            aria-label="Police littéraire"
          >
            <option value="serif">Serif éditorial</option>
            <option value="sans">Sans moderne</option>
            <option value="mono">Machine à écrire</option>
          </select>

          <button type="button" className={styles.iconBtn} title="Réduire texte" onClick={() => setPrefs((p) => ({ ...p, fontSizePx: Math.max(13, p.fontSizePx - 1) }))}>
            A-
          </button>
          <button type="button" className={styles.iconBtn} title="Agrandir texte" onClick={() => setPrefs((p) => ({ ...p, fontSizePx: Math.min(24, p.fontSizePx + 1) }))}>
            A+
          </button>

          {mode === "write" && !zenMode && (
            <>
              <button type="button" className={`${styles.iconBtn} ${showLeft ? styles.iconBtnActive : ""}`} title="Volet gauche" onClick={() => setShowLeft((v) => !v)}>
                <PanelLeft size={15} />
              </button>
              <button type="button" className={`${styles.iconBtn} ${showRight ? styles.iconBtnActive : ""}`} title="Salon littéraire" onClick={() => setShowRight((v) => !v)}>
                <PanelRight size={15} />
              </button>
            </>
          )}

          {!standalone && (
            <button type="button" className={styles.iconBtn} onClick={onClose} aria-label="Fermer le studio">
              <X size={16} />
            </button>
          )}
        </div>
      </header>

      {toast && (
        <div style={{ padding: "5px 14px", background: "var(--w-accent-soft)", color: "var(--w-accent)", fontSize: "0.8rem", textAlign: "center", fontWeight: 600 }}>
          {toast}
        </div>
      )}

      {mode === "write" && (
        <div className={styles.body}>
          {showLeft && !zenMode && (
            <WritingSidebar
              projects={projects}
              activeProject={activeProject}
              activeChapterId={activeChapter?.id ?? null}
              localDirName={localDirHandle?.name ?? null}
              onSelectProject={(id) => void loadProject(id)}
              onCreateProject={handleCreateProject}
              onDeleteProject={handleDeleteProject}
              onSelectChapter={(cid) => setActiveChapterId(cid)}
              onCreateChapter={handleCreateChapter}
              onDeleteChapter={handleDeleteChapter}
              onMoveChapter={handleMoveChapter}
              onCreateNote={handleCreateNote}
              onDeleteNote={handleDeleteNote}
              onCreateSnapshot={async () => {
                if (!activeProject) return;
                await writingApi.createSnapshot(activeProject.id, `Snapshot ${new Date().toLocaleString("fr-FR")}`);
                showToast("Snapshot daté enregistré sur disque.");
              }}
              onLinkLocalDir={async () => {
                const handle = await pickLocalWritingDirectory();
                if (handle) {
                  setLocalDirHandle(handle);
                  showToast(`Dossier local « ${handle.name} » lié.`);
                }
              }}
              onSyncLocalDir={async () => {
                if (!localDirHandle || !activeProject) return;
                const count = await syncProjectToLocalDirectory(localDirHandle, activeProject);
                showToast(`${count} fichier(s) synchronisés dans « ${localDirHandle.name} ».`);
              }}
            />
          )}

          {activeProject && activeChapter ? (
            <WritingEditor
              ref={editorRef}
              docKey={`ch-${activeChapter.id}`}
              title={activeChapter.title}
              summary={activeChapter.summary}
              status={activeChapter.status}
              initialHtml={activeChapter.content_html ?? ""}
              prefs={prefs}
              zenMode={zenMode}
              saveState={saveState}
              offlineMode={offlineMode}
              chapterIndex={activeChapterIndex}
              chaptersCount={activeProject.chapters.length}
              onPrevChapter={() => {
                if (activeChapterIndex > 0) setActiveChapterId(activeProject.chapters[activeChapterIndex - 1].id);
              }}
              onNextChapter={() => {
                if (activeChapterIndex >= 0 && activeChapterIndex < activeProject.chapters.length - 1) {
                  setActiveChapterId(activeProject.chapters[activeChapterIndex + 1].id);
                }
              }}
              onChangeTitle={(t) => {
                setActiveProject((prev) =>
                  prev ? { ...prev, chapters: prev.chapters.map((c) => (c.id === activeChapter.id ? { ...c, title: t } : c)) } : prev,
                );
                scheduleChapterSave(activeChapter.id, { title: t });
              }}
              onChangeSummary={(s) => {
                setActiveProject((prev) =>
                  prev ? { ...prev, chapters: prev.chapters.map((c) => (c.id === activeChapter.id ? { ...c, summary: s } : c)) } : prev,
                );
                scheduleChapterSave(activeChapter.id, { summary: s });
              }}
              onChangeStatus={(st) => {
                setActiveProject((prev) =>
                  prev ? { ...prev, chapters: prev.chapters.map((c) => (c.id === activeChapter.id ? { ...c, status: st } : c)) } : prev,
                );
                scheduleChapterSave(activeChapter.id, { status: st });
              }}
              onContentChange={({ json, html, text }) => {
                scheduleChapterSave(activeChapter.id, { content_json: json, content_html: html, content_text: text });
              }}
              onToggleZen={() => setZenMode((v) => !v)}
              onAskSelectionReview={(excerpt) => {
                setPendingExcerpt(excerpt);
                setRightTab("review");
                setShowRight(true);
              }}
              onAskSelectionLexicon={(word, lMode) => {
                setLexiconQuery(word);
                setLexiconMode(lMode);
                setLexiconNonce((n) => n + 1);
                setRightTab("lexicon");
                setShowRight(true);
              }}
            />
          ) : (
            <div className={styles.centerStage} style={{ alignItems: "center", justifyContent: "center", padding: 32 }}>
              <div className={styles.emptyHero}>
                <span className={styles.brandIcon} style={{ width: 48, height: 48, borderRadius: 14 }}>
                  <Feather size={24} />
                </span>
                <h3 style={{ margin: 0, fontFamily: "Georgia, serif", fontSize: "1.4rem" }}>
                  Commence ton premier ouvrage
                </h3>
                <p style={{ margin: 0, color: "var(--w-muted)", fontSize: "0.88rem", lineHeight: 1.55 }}>
                  Écris chapitre par chapitre dans un vrai traitement de texte hors-ligne, sauvegardé automatiquement
                  sur ton disque dur, avec relecture IA, 10 écrivains célèbres et boîte à outils lexicale.
                </p>
                <div style={{ display: "flex", gap: 10, flexWrap: "wrap", justifyContent: "center", marginTop: 4 }}>
                  <button
                    type="button"
                    className={styles.primaryBtn}
                    onClick={() =>
                      void handleCreateProject({
                        title: "Mon premier roman",
                        kind: "book",
                        genre: "",
                        synopsis: "",
                        initial_chapters: ["Chapitre 1", "Chapitre 2", "Chapitre 3"],
                      })
                    }
                  >
                    Nouvel ouvrage (chapitres)
                  </button>
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    onClick={() =>
                      void handleCreateProject({
                        title: "Nouvelle sans titre",
                        kind: "short",
                        genre: "",
                        synopsis: "",
                        initial_chapters: ["Texte principal"],
                      })
                    }
                  >
                    Texte court / Nouvelle
                  </button>
                </div>
              </div>
            </div>
          )}

          {showRight && !zenMode && (
            <aside className={styles.sidebarRight}>
              <div className={styles.subTabs}>
                <button type="button" className={`${styles.subTab} ${rightTab === "review" ? styles.subTabActive : ""}`} onClick={() => setRightTab("review")}>
                  <Sparkles size={12} /> Relecture
                </button>
                <button type="button" className={`${styles.subTab} ${rightTab === "writers" ? styles.subTabActive : ""}`} onClick={() => setRightTab("writers")}>
                  <Users size={12} /> 10 Écrivains
                </button>
                <button type="button" className={`${styles.subTab} ${rightTab === "lexicon" ? styles.subTabActive : ""}`} onClick={() => setRightTab("lexicon")}>
                  <BookOpen size={12} /> Lexique
                </button>
              </div>

              {rightTab === "review" && (
                <WritingReviewPanel
                  reviews={activeProject?.reviews ?? []}
                  writers={writers}
                  pendingExcerpt={pendingExcerpt}
                  offlineMode={offlineMode}
                  busy={reviewBusy}
                  onClearExcerpt={() => setPendingExcerpt("")}
                  onRunReview={handleRunReview}
                  onReplyReview={handleReplyReview}
                  onFocusQuote={(q) => editorRef.current?.focusQuote(q)}
                />
              )}

              {rightTab === "writers" && (
                <WritingWritersPanel
                  writers={writers}
                  offlineMode={offlineMode}
                  busy={reviewBusy}
                  onAskWriterReview={async (writerId) => {
                    await handleRunReview({
                      reviewer_kind: "writer",
                      writer_id: writerId,
                      focus: "global",
                      selected_excerpt: editorRef.current?.getSelectedText() || pendingExcerpt,
                    });
                  }}
                  onCreateCustomWriter={async (payload) => {
                    await writingApi.createCustomWriter(payload);
                    const res = await writingApi.listWriters();
                    setWriters(res.writers);
                  }}
                  onDeleteCustomWriter={async (writerId) => {
                    await writingApi.deleteCustomWriter(writerId);
                    const res = await writingApi.listWriters();
                    setWriters(res.writers);
                  }}
                />
              )}

              {rightTab === "lexicon" && (
                <WritingLexiconPanel
                  initialQuery={lexiconQuery}
                  initialMode={lexiconMode}
                  triggerNonce={lexiconNonce}
                  offlineMode={offlineMode}
                  canPinToProject={Boolean(activeProject)}
                  onInsertWord={(word) => editorRef.current?.insertTextAtCursor(word, true)}
                  onPinLexiconNote={async (t, md) => {
                    await handleCreateNote("lexicon", t, md);
                  }}
                />
              )}
            </aside>
          )}
        </div>
      )}

      {mode === "workshop" && (
        <WritingWorkshopPanel
          writers={writers}
          prefs={prefs}
          zenMode={zenMode}
          offlineMode={offlineMode}
          onToggleZen={() => setZenMode((v) => !v)}
        />
      )}

      {mode === "auto" && (
        <WritingAutoStoryPanel
          offlineMode={offlineMode}
          onConvertedToProject={(proj) => {
            setActiveProject(proj);
            setActiveChapterId(proj.chapters[0]?.id ?? null);
            setMode("write");
            void writingApi.listProjects().then((r) => setProjects(r.projects));
            showToast(`Scénario « ${proj.title} » ouvert en Mode Écriture !`);
          }}
        />
      )}
    </div>
  );

  if (standalone) {
    return <div className={styles.standaloneWrapper}>{content}</div>;
  }

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 70,
        background: "rgba(0,0,0,0.55)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 12,
      }}
    >
      <div style={{ width: "98vw", height: "95vh", borderRadius: 14, overflow: "hidden", boxShadow: "0 20px 60px rgba(0,0,0,0.4)" }}>
        {content}
      </div>
    </div>
  );
}
