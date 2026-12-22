"use client";

import React, { useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  BookMarked,
  Download,
  FileText,
  FolderSync,
  HardDrive,
  Plus,
  StickyNote,
  Trash2,
} from "lucide-react";

import {
  writingApi,
  type WritingChapter,
  type WritingNoteCategory,
  type WritingProjectDetail,
  type WritingProjectKind,
  type WritingProjectSummary,
} from "@/lib/writing-api";
import { supportsLocalDirectorySync } from "@/lib/writing-local-fs";
import styles from "./writing-studio.module.css";

interface WritingSidebarProps {
  projects: WritingProjectSummary[];
  activeProject: WritingProjectDetail | null;
  activeChapterId: string | null;
  localDirName: string | null;
  onSelectProject: (projectId: string) => void;
  onCreateProject: (payload: {
    title: string;
    kind: WritingProjectKind;
    genre: string;
    synopsis: string;
    initial_chapters: string[];
  }) => Promise<void>;
  onDeleteProject: (projectId: string) => Promise<void>;
  onSelectChapter: (chapterId: string) => void;
  onCreateChapter: (title: string, summary: string) => Promise<void>;
  onDeleteChapter: (chapterId: string) => Promise<void>;
  onMoveChapter: (chapterId: string, direction: -1 | 1) => Promise<void>;
  onCreateNote: (category: WritingNoteCategory, title: string, contentMd: string) => Promise<void>;
  onDeleteNote: (noteId: string) => Promise<void>;
  onCreateSnapshot: () => Promise<void>;
  onLinkLocalDir: () => Promise<void>;
  onSyncLocalDir: () => Promise<void>;
}

const CHAPTER_STATUS_DOT: Record<string, string> = {
  planned: "#94a3b8",
  drafting: "#d97706",
  revising: "#2563eb",
  done: "#16a34a",
};

export function WritingSidebar({
  projects,
  activeProject,
  activeChapterId,
  localDirName,
  onSelectProject,
  onCreateProject,
  onDeleteProject,
  onSelectChapter,
  onCreateChapter,
  onDeleteChapter,
  onMoveChapter,
  onCreateNote,
  onDeleteNote,
  onCreateSnapshot,
  onLinkLocalDir,
  onSyncLocalDir,
}: WritingSidebarProps) {
  const [section, setSection] = useState<"chapters" | "notes" | "export">("chapters");
  const [showNewProj, setShowNewProj] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newKind, setNewKind] = useState<WritingProjectKind>("book");
  const [newGenre, setNewGenre] = useState("");
  const [newSynopsis, setNewSynopsis] = useState("");
  const [newPlanLines, setNewPlanLines] = useState("Chapitre 1\nChapitre 2\nChapitre 3");

  const [newChTitle, setNewChTitle] = useState("");
  const [newNoteCat, setNewNoteCat] = useState<WritingNoteCategory>("character");
  const [newNoteTitle, setNewNoteTitle] = useState("");
  const [newNoteBody, setNewNoteBody] = useState("");
  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);

  const handleSubmitProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    const chapters = newKind === "book"
      ? newPlanLines.split("\n").map((s) => s.trim()).filter(Boolean)
      : ["Texte principal"];
    await onCreateProject({
      title: newTitle.trim(),
      kind: newKind,
      genre: newGenre.trim(),
      synopsis: newSynopsis.trim(),
      initial_chapters: chapters,
    });
    setNewTitle("");
    setNewGenre("");
    setNewSynopsis("");
    setShowNewProj(false);
  };

  const handleAddChapter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newChTitle.trim()) return;
    await onCreateChapter(newChTitle.trim(), "");
    setNewChTitle("");
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newNoteTitle.trim()) return;
    await onCreateNote(newNoteCat, newNoteTitle.trim(), newNoteBody);
    setNewNoteTitle("");
    setNewNoteBody("");
  };

  return (
    <aside className={styles.sidebar}>
      <div style={{ padding: "10px 12px", borderBottom: "1px solid var(--w-border)", display: "flex", flexDirection: "column", gap: 8 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
          <span style={{ fontWeight: 700, fontSize: "0.84rem", display: "inline-flex", alignItems: "center", gap: 6 }}>
            <BookMarked size={15} /> Mes Ouvrages
          </span>
          <button type="button" className={styles.primaryBtn} style={{ padding: "4px 9px", fontSize: "0.76rem" }} onClick={() => setShowNewProj((v) => !v)}>
            <Plus size={13} /> Nouveau
          </button>
        </div>

        {showNewProj && (
          <form onSubmit={handleSubmitProject} className={styles.cardMuted} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <input className={styles.input} placeholder="Titre de l'ouvrage…" value={newTitle} onChange={(e) => setNewTitle(e.target.value)} required />
            <div style={{ display: "flex", gap: 6 }}>
              <select className={styles.select} value={newKind} onChange={(e) => setNewKind(e.target.value as WritingProjectKind)}>
                <option value="book">Ouvrage / Roman (chapitres)</option>
                <option value="short">Texte court / Nouvelle</option>
              </select>
            </div>
            <input className={styles.input} placeholder="Genre (ex. Polar, SF, Fantasy…)" value={newGenre} onChange={(e) => setNewGenre(e.target.value)} />
            <textarea className={styles.textarea} style={{ minHeight: 50 }} placeholder="Synopsis court (optionnel)…" value={newSynopsis} onChange={(e) => setNewSynopsis(e.target.value)} />
            {newKind === "book" && (
              <div>
                <label style={{ fontSize: "0.74rem", color: "var(--w-muted)" }}>Plan des chapitres (1 par ligne) :</label>
                <textarea className={styles.textarea} style={{ minHeight: 62 }} value={newPlanLines} onChange={(e) => setNewPlanLines(e.target.value)} />
              </div>
            )}
            <div style={{ display: "flex", gap: 6 }}>
              <button type="submit" className={styles.primaryBtn} style={{ flex: 1 }}>Créer</button>
              <button type="button" className={styles.secondaryBtn} onClick={() => setShowNewProj(false)}>Annuler</button>
            </div>
          </form>
        )}

        <div style={{ display: "flex", gap: 6 }}>
          <select
            className={styles.select}
            value={activeProject?.id ?? ""}
            onChange={(e) => e.target.value && onSelectProject(e.target.value)}
            aria-label="Choisir un ouvrage"
          >
            {projects.length === 0 && <option value="">Aucun ouvrage</option>}
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title} ({p.total_words} mots)
              </option>
            ))}
          </select>
          {activeProject && (
            <button
              type="button"
              className={confirmDeleteKey === `proj:${activeProject.id}` ? styles.primaryBtn : styles.iconBtn}
              title="Supprimer cet ouvrage"
              onClick={() => {
                const key = `proj:${activeProject.id}`;
                if (confirmDeleteKey === key) {
                  setConfirmDeleteKey(null);
                  void onDeleteProject(activeProject.id);
                } else {
                  setConfirmDeleteKey(key);
                }
              }}
            >
              <Trash2 size={14} />
              {confirmDeleteKey === `proj:${activeProject.id}` && <span>Confirmer</span>}
            </button>
          )}
        </div>
      </div>

      {activeProject && (
        <>
          <div className={styles.subTabs}>
            <button type="button" className={`${styles.subTab} ${section === "chapters" ? styles.subTabActive : ""}`} onClick={() => setSection("chapters")}>
              Chapitres ({activeProject.chapters.length})
            </button>
            <button type="button" className={`${styles.subTab} ${section === "notes" ? styles.subTabActive : ""}`} onClick={() => setSection("notes")}>
              Univers ({activeProject.notes.length})
            </button>
            <button type="button" className={`${styles.subTab} ${section === "export" ? styles.subTabActive : ""}`} onClick={() => setSection("export")}>
              Disque
            </button>
          </div>

          <div className={styles.scrollPane}>
            {section === "chapters" && (
              <>
                {activeProject.chapters.map((ch: WritingChapter, idx: number) => (
                  <div
                    key={ch.id}
                    className={`${styles.chapterItem} ${ch.id === activeChapterId ? styles.chapterItemActive : ""}`}
                    onClick={() => onSelectChapter(ch.id)}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 7, minWidth: 0, flex: 1 }}>
                      <span style={{ width: 8, height: 8, borderRadius: "50%", background: CHAPTER_STATUS_DOT[ch.status] ?? "#94a3b8", flexShrink: 0 }} />
                      <div style={{ minWidth: 0 }}>
                        <div style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{ch.title}</div>
                        <div style={{ fontSize: "0.72rem", color: "var(--w-muted)" }}>{ch.word_count} mots</div>
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: 2 }} onClick={(e) => e.stopPropagation()}>
                      <button type="button" className={styles.iconBtn} style={{ padding: 3 }} disabled={idx === 0} onClick={() => void onMoveChapter(ch.id, -1)} title="Monter">
                        <ArrowUp size={12} />
                      </button>
                      <button type="button" className={styles.iconBtn} style={{ padding: 3 }} disabled={idx === activeProject.chapters.length - 1} onClick={() => void onMoveChapter(ch.id, 1)} title="Descendre">
                        <ArrowDown size={12} />
                      </button>
                      {activeProject.chapters.length > 1 && (
                        <button
                          type="button"
                          className={styles.iconBtn}
                          style={{ padding: 3, color: confirmDeleteKey === `ch:${ch.id}` ? "var(--w-danger)" : undefined }}
                          title={confirmDeleteKey === `ch:${ch.id}` ? "Cliquer encore pour confirmer" : "Supprimer ce chapitre"}
                          onClick={() => {
                            const key = `ch:${ch.id}`;
                            if (confirmDeleteKey === key) {
                              setConfirmDeleteKey(null);
                              void onDeleteChapter(ch.id);
                            } else {
                              setConfirmDeleteKey(key);
                            }
                          }}
                        >
                          <Trash2 size={12} />
                        </button>
                      )}
                    </div>
                  </div>
                ))}

                <form onSubmit={handleAddChapter} style={{ display: "flex", gap: 5, marginTop: 6 }}>
                  <input className={styles.input} placeholder="Nouveau chapitre…" value={newChTitle} onChange={(e) => setNewChTitle(e.target.value)} />
                  <button type="submit" className={styles.secondaryBtn} title="Ajouter un chapitre">
                    <Plus size={14} />
                  </button>
                </form>
              </>
            )}

            {section === "notes" && (
              <>
                <form onSubmit={handleAddNote} className={styles.cardMuted} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <select className={styles.select} value={newNoteCat} onChange={(e) => setNewNoteCat(e.target.value as WritingNoteCategory)}>
                    <option value="character">Personnage</option>
                    <option value="place">Lieu</option>
                    <option value="plot">Intrigue</option>
                    <option value="lexicon">Lexique épinglé</option>
                    <option value="research">Recherche / Doc</option>
                  </select>
                  <input className={styles.input} placeholder="Titre de la fiche…" value={newNoteTitle} onChange={(e) => setNewNoteTitle(e.target.value)} required />
                  <textarea className={styles.textarea} style={{ minHeight: 56 }} placeholder="Détails…" value={newNoteBody} onChange={(e) => setNewNoteBody(e.target.value)} />
                  <button type="submit" className={styles.primaryBtn}>
                    <StickyNote size={13} /> Ajouter la fiche
                  </button>
                </form>

                {activeProject.notes.map((n) => (
                  <div key={n.id} className={styles.card}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                      <span style={{ fontWeight: 600, fontSize: "0.82rem" }}>{n.title}</span>
                      <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                        <span className={styles.badge}>{n.category}</span>
                        <button type="button" className={styles.iconBtn} style={{ padding: 2 }} onClick={() => void onDeleteNote(n.id)}>
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                    <div style={{ fontSize: "0.78rem", color: "var(--w-muted)", whiteSpace: "pre-wrap" }}>{n.content_md}</div>
                  </div>
                ))}
              </>
            )}

            {section === "export" && (
              <>
                <div className={styles.card}>
                  <div style={{ fontWeight: 600, fontSize: "0.83rem", display: "flex", alignItems: "center", gap: 6 }}>
                    <HardDrive size={14} /> Sauvegarde locale DD
                  </div>
                  <div style={{ fontSize: "0.77rem", color: "var(--w-muted)" }}>
                    Miroir automatique dans <code>./data/writing_vault/</code> à chaque sauvegarde (100 % hors-ligne).
                  </div>
                  <button type="button" className={styles.secondaryBtn} onClick={() => void onCreateSnapshot()}>
                    Créer un snapshot daté
                  </button>
                </div>

                {supportsLocalDirectorySync() && (
                  <div className={styles.card}>
                    <div style={{ fontWeight: 600, fontSize: "0.83rem", display: "flex", alignItems: "center", gap: 6 }}>
                      <FolderSync size={14} /> Dossier PC local
                    </div>
                    <div style={{ fontSize: "0.77rem", color: "var(--w-muted)" }}>
                      {localDirName ? `Dossier lié : ${localDirName}` : "Lie un dossier de ton PC pour y écrire directement tes chapitres .md."}
                    </div>
                    <div style={{ display: "flex", gap: 6 }}>
                      <button type="button" className={styles.secondaryBtn} onClick={() => void onLinkLocalDir()}>
                        {localDirName ? "Changer" : "Lier un dossier"}
                      </button>
                      {localDirName && (
                        <button type="button" className={styles.primaryBtn} onClick={() => void onSyncLocalDir()}>
                          Synchroniser
                        </button>
                      )}
                    </div>
                  </div>
                )}

                <div className={styles.card}>
                  <div style={{ fontWeight: 600, fontSize: "0.83rem", display: "flex", alignItems: "center", gap: 6 }}>
                    <Download size={14} /> Exporter l&apos;ouvrage
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                    <a className={styles.secondaryBtn} href={writingApi.exportUrl(activeProject.id, "docx")} download>
                      <FileText size={13} /> Word (.docx)
                    </a>
                    <a className={styles.secondaryBtn} href={writingApi.exportUrl(activeProject.id, "html")} target="_blank" rel="noreferrer">
                      <FileText size={13} /> PDF / HTML
                    </a>
                    <a className={styles.secondaryBtn} href={writingApi.exportUrl(activeProject.id, "md")} download>
                      Markdown (.md)
                    </a>
                    <a className={styles.secondaryBtn} href={writingApi.exportUrl(activeProject.id, "txt")} download>
                      Texte (.txt)
                    </a>
                  </div>
                </div>
              </>
            )}
          </div>
        </>
      )}
    </aside>
  );
}
