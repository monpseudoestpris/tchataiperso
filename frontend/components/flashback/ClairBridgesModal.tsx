"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  Archive,
  BookImage,
  Brain,
  Download,
  FolderSync,
  Loader2,
  MessageSquarePlus,
  Send,
  Share2,
  Upload,
  Users,
  X,
} from "lucide-react";
import {
  type BridgeCreatedCourseDto,
  type ClairBridgesCatalogDto,
  createCourseFromConversation,
  exportFlashbackToBrain,
  fetchClairBridgesCatalog,
  importCourseFromBrainNote,
  importCourseFromVisualDocument,
  importExternalFlash2HostDirectory,
  restoreFlashbackBackupZip,
  shareCourseWithFamily,
  shareThemeWithFamily,
} from "@/lib/flashback/bridgesApi";
import type { CourseRecord, SubjectRecord, ThemeRecord } from "@/lib/flashback/localFirstStore";
import { AccessibleDialog } from "./AccessibleDialog";
import bStyles from "./ClairBridgesModal.module.css";
import styles from "./StudioShell.module.css";

export type ClairBridgeTab = "import" | "export" | "family" | "backup";

export interface ClairBridgesModalProps {
  initialTab?: ClairBridgeTab;
  initialConversationId?: string | null;
  subjects: ReadonlyArray<SubjectRecord>;
  themes: ReadonlyArray<ThemeRecord>;
  courses: ReadonlyArray<CourseRecord>;
  activeThemeId: string | null;
  activeCourseId: string | null;
  onClose: () => void;
  onWorkspaceMutated: (focus?: { themeId?: string | null; courseId?: string | null }) => Promise<void> | void;
  onSendCourseToChat?: (course: CourseRecord) => void;
}

export function ClairBridgesModal({
  initialTab = "import",
  initialConversationId = null,
  subjects,
  themes,
  courses,
  activeThemeId,
  activeCourseId,
  onClose,
  onWorkspaceMutated,
  onSendCourseToChat,
}: ClairBridgesModalProps) {
  const [tab, setTab] = useState<ClairBridgeTab>(initialTab);
  const [catalog, setCatalog] = useState<ClairBridgesCatalogDto | null>(null);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Destination commune pour les imports
  const [destThemeId, setDestThemeId] = useState<string>(activeThemeId ?? "");
  const [newSubjectName, setNewSubjectName] = useState("Général");
  const [newThemeTitle, setNewThemeTitle] = useState("Imports monClair");

  // Source 1 : Conversation
  const [selectedConvId, setSelectedConvId] = useState<string>(initialConversationId ?? "");
  const [onlyAssistant, setOnlyAssistant] = useState(false);
  const [convCustomTitle, setConvCustomTitle] = useState("");

  // Source 2 : Second Brain
  const [selectedBrainPath, setSelectedBrainPath] = useState("");
  const [brainFilter, setBrainFilter] = useState("");

  // Source 3 : Document Illustré
  const [selectedVisualDocId, setSelectedVisualDocId] = useState("");

  // Export
  const [exportCourseId, setExportCourseId] = useState<string>(
    activeCourseId ?? courses[0]?.id ?? "",
  );
  const [brainFolder, setBrainFolder] = useState("cours-flashback");

  // Famille
  const [familyScopeKind, setFamilyScopeKind] = useState<"course" | "theme">(
    activeCourseId ? "course" : "theme",
  );
  const [familyEntityId, setFamilyEntityId] = useState<string>(
    activeCourseId ?? activeThemeId ?? courses[0]?.id ?? themes[0]?.id ?? "",
  );
  const [familyMode, setFamilyMode] = useState<"copy" | "move">("copy");
  const [entireFamily, setEntireFamily] = useState(true);
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    fetchClairBridgesCatalog()
      .then((data) => {
        if (cancelled) {
          return;
        }
        setCatalog(data);
        if (!selectedConvId && data.conversations.length > 0) {
          setSelectedConvId(initialConversationId || data.conversations[0]?.id || "");
        }
        if (data.brain_notes.length > 0) {
          setSelectedBrainPath(data.brain_notes[0]?.rel_path ?? "");
        }
        if (data.visual_docs.length > 0) {
          setSelectedVisualDocId(data.visual_docs[0]?.id ?? "");
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setErrorMessage(
            err instanceof Error ? err.message : "Impossible de charger le catalogue monClair.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingCatalog(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [initialConversationId, selectedConvId]);

  const subjectNameById = useMemo(
    () => new Map(subjects.map((s) => [s.id, s.name])),
    [subjects],
  );

  const filteredBrainNotes = useMemo(() => {
    const notes = catalog?.brain_notes ?? [];
    const q = brainFilter.trim().toLowerCase();
    if (!q) {
      return notes;
    }
    return notes.filter(
      (n) => n.title.toLowerCase().includes(q) || n.rel_path.toLowerCase().includes(q),
    );
  }, [catalog?.brain_notes, brainFilter]);

  async function handleAfterImport(created: BridgeCreatedCourseDto, label: string) {
    setErrorMessage(null);
    setStatusMessage(`${label} : « ${created.title} » ajouté avec succès.`);
    await onWorkspaceMutated({ themeId: created.theme_id, courseId: created.course_id });
  }

  async function handleImportConversation() {
    if (!selectedConvId) {
      return;
    }
    setBusyAction("conv");
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const created = await createCourseFromConversation({
        conversation_id: selectedConvId,
        theme_id: destThemeId || null,
        subject_name: destThemeId ? "" : newSubjectName,
        theme_title: destThemeId ? "" : newThemeTitle,
        custom_title: convCustomTitle.trim(),
        only_assistant_messages: onlyAssistant,
      });
      await handleAfterImport(created, "Conversation importée");
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Échec de l'import de conversation.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleImportBrain() {
    if (!selectedBrainPath) {
      return;
    }
    setBusyAction("brain-in");
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const created = await importCourseFromBrainNote({
        note_rel_path: selectedBrainPath,
        theme_id: destThemeId || null,
        subject_name: destThemeId ? "" : newSubjectName,
        theme_title: destThemeId ? "" : newThemeTitle,
      });
      await handleAfterImport(created, "Note Brain importée (0 crédit OCR)");
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Échec de l'import Brain.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleImportVisualDoc() {
    if (!selectedVisualDocId) {
      return;
    }
    setBusyAction("vdoc");
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const created = await importCourseFromVisualDocument({
        visual_doc_id: selectedVisualDocId,
        theme_id: destThemeId || null,
        subject_name: destThemeId ? "" : newSubjectName,
        theme_title: destThemeId ? "" : newThemeTitle,
      });
      await handleAfterImport(created, "Document Illustré importé avec ses figures (0 crédit OCR)");
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Échec de l'import Document Illustré.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleExportCourseToBrain() {
    if (!exportCourseId) {
      return;
    }
    setBusyAction("brain-out");
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const res = await exportFlashbackToBrain({
        entity_kind: "course",
        entity_id: exportCourseId,
        folder: brainFolder,
      });
      setStatusMessage(`Cours exporté dans Second Brain : ${res.rel_path}`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Échec de l'export vers Second Brain.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleFamilyShare() {
    if (!familyEntityId) {
      return;
    }
    setBusyAction("family");
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const res =
        familyScopeKind === "course"
          ? await shareCourseWithFamily({
              courseId: familyEntityId,
              mode: familyMode,
              recipientUserIds: entireFamily ? [] : selectedMemberIds,
              entireFamily,
            })
          : await shareThemeWithFamily({
              themeId: familyEntityId,
              mode: familyMode,
              recipientUserIds: entireFamily ? [] : selectedMemberIds,
              entireFamily,
            });
      setStatusMessage(
        familyMode === "copy"
          ? `Copie envoyée à ${res.recipient_count} membre(s) de la famille (progression FSRS réinitialisée).`
          : "Transfert familial effectué avec succès.",
      );
      if (familyMode === "move") {
        await onWorkspaceMutated();
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Échec du partage familial.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRestoreZip(ev: React.ChangeEvent<HTMLInputElement>) {
    const file = ev.target.files?.[0];
    ev.target.value = "";
    if (!file) {
      return;
    }
    setBusyAction("zip-restore");
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const summary = await restoreFlashbackBackupZip(file);
      setStatusMessage(
        `Archive restaurée : ${summary.restored_rows} entrées BDD, ${summary.restored_raw_files} fichiers sources et ${summary.restored_derived_files} médias dérivés.`,
      );
      await onWorkspaceMutated();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Échec de restauration de l'archive ZIP.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleImportFlash2Host() {
    setBusyAction("flash2-import");
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const res = await importExternalFlash2HostDirectory({ enqueueOcrForRawFiles: false });
      setStatusMessage(
        `Données flash2 importées : ${res.subjects_imported} matières, ${res.themes_imported} thèmes, ${res.courses_imported} cours, ${res.flashcards_imported} cartes FSRS (${res.raw_files_copied + res.derived_files_copied} fichiers copiés).`,
      );
      await onWorkspaceMutated();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Échec de l'import flash2.");
    } finally {
      setBusyAction(null);
    }
  }

  function toggleMember(memberId: string) {
    setSelectedMemberIds((prev) =>
      prev.includes(memberId) ? prev.filter((id) => id !== memberId) : [...prev, memberId],
    );
  }

  const selectedExportCourse = courses.find((c) => c.id === exportCourseId) ?? null;

  return (
    <AccessibleDialog labelledBy="clair-bridges-modal-title" onClose={onClose}>
      <div className={bStyles.modalCard}>
        <header className={bStyles.header}>
          <div className={bStyles.titleWrap}>
            <Share2 size={18} strokeWidth={2} aria-hidden="true" />
            <div>
              <h2 id="clair-bridges-modal-title">Ponts Écosystème monClair & Sauvegarde</h2>
              <p className={bStyles.subtitle}>
                Tchat, Deuxième Cerveau, Documents Illustrés (0 crédit OCR), Famille & Backup ZIP
              </p>
            </div>
          </div>
          <button
            type="button"
            className={`${styles.btnGhost} ${styles.iconBtnCompact}`}
            onClick={onClose}
            aria-label="Fermer la fenêtre des ponts monClair"
          >
            <X size={16} strokeWidth={2} aria-hidden="true" />
          </button>
        </header>

        <nav className={bStyles.tabsBar} aria-label="Catégories de ponts monClair">
          <button
            type="button"
            className={`${bStyles.tabBtn} ${tab === "import" ? bStyles.tabBtnActive : ""}`}
            onClick={() => setTab("import")}
          >
            <FolderSync size={14} aria-hidden="true" />
            Importer depuis monClair
          </button>
          <button
            type="button"
            className={`${bStyles.tabBtn} ${tab === "export" ? bStyles.tabBtnActive : ""}`}
            onClick={() => setTab("export")}
          >
            <Brain size={14} aria-hidden="true" />
            Exporter & Tchat
          </button>
          <button
            type="button"
            className={`${bStyles.tabBtn} ${tab === "family" ? bStyles.tabBtnActive : ""}`}
            onClick={() => setTab("family")}
          >
            <Users size={14} aria-hidden="true" />
            Partage Famille
          </button>
          <button
            type="button"
            className={`${bStyles.tabBtn} ${tab === "backup" ? bStyles.tabBtnActive : ""}`}
            onClick={() => setTab("backup")}
          >
            <Archive size={14} aria-hidden="true" />
            Backup ZIP & Migration
          </button>
        </nav>

        <div className={bStyles.body}>
          {statusMessage && (
            <div className={bStyles.noticeOk} role="status">
              {statusMessage}
            </div>
          )}
          {errorMessage && (
            <div className={bStyles.noticeErr} role="alert">
              {errorMessage}
            </div>
          )}

          {loadingCatalog ? (
            <div style={{ display: "flex", alignItems: "center", gap: "0.6rem", padding: "1rem" }}>
              <Loader2 size={16} className={styles.spinIcon} aria-hidden="true" />
              <span>Chargement de vos espaces monClair…</span>
            </div>
          ) : (
            <>
              {tab === "import" && (
                <>
                  <section className={bStyles.cardSection}>
                    <h3 className={bStyles.cardTitle}>Destination dans Mes Cours</h3>
                    <div className={bStyles.fieldGrid}>
                      <label className={bStyles.fieldLabel}>
                        Thème cible
                        <select
                          className={bStyles.selectInput}
                          value={destThemeId}
                          onChange={(e) => setDestThemeId(e.target.value)}
                        >
                          <option value="">+ Créer un nouveau thème</option>
                          {themes.map((th) => (
                            <option key={th.id} value={th.id}>
                              {subjectNameById.get(th.subject_id) ?? "Matière"} — {th.title}
                            </option>
                          ))}
                        </select>
                      </label>
                      {!destThemeId && (
                        <>
                          <label className={bStyles.fieldLabel}>
                            Matière à créer / réutiliser
                            <input
                              type="text"
                              className={bStyles.textInput}
                              value={newSubjectName}
                              onChange={(e) => setNewSubjectName(e.target.value)}
                              placeholder="Ex. Informatique"
                            />
                          </label>
                          <label className={bStyles.fieldLabel}>
                            Nom du nouveau thème
                            <input
                              type="text"
                              className={bStyles.textInput}
                              value={newThemeTitle}
                              onChange={(e) => setNewThemeTitle(e.target.value)}
                              placeholder="Ex. Notes & Synthèses"
                            />
                          </label>
                        </>
                      )}
                    </div>
                  </section>

                  <section className={bStyles.cardSection}>
                    <h3 className={bStyles.cardTitle}>
                      <MessageSquarePlus size={16} aria-hidden="true" />
                      Depuis une conversation Tchat monClair
                    </h3>
                    <p className={bStyles.cardHint}>
                      Transforme une discussion monClair en cours structuré « Cahier fun » révisable en FSRS.
                    </p>
                    <div className={bStyles.fieldGrid}>
                      <label className={bStyles.fieldLabel}>
                        Conversation
                        <select
                          className={bStyles.selectInput}
                          value={selectedConvId}
                          onChange={(e) => setSelectedConvId(e.target.value)}
                        >
                          {(catalog?.conversations ?? []).length === 0 && (
                            <option value="">Aucune conversation disponible</option>
                          )}
                          {(catalog?.conversations ?? []).map((conv) => (
                            <option key={conv.id} value={conv.id}>
                              {conv.title || "Sans titre"}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className={bStyles.fieldLabel}>
                        Titre personnalisé (optionnel)
                        <input
                          type="text"
                          className={bStyles.textInput}
                          value={convCustomTitle}
                          onChange={(e) => setConvCustomTitle(e.target.value)}
                          placeholder="Conserver le titre de la conversation"
                        />
                      </label>
                    </div>
                    <label className={bStyles.checkboxRow}>
                      <input
                        type="checkbox"
                        checked={onlyAssistant}
                        onChange={(e) => setOnlyAssistant(e.target.checked)}
                      />
                      Conserver uniquement les réponses de l&apos;assistant IA
                    </label>
                    <div className={bStyles.actionsRow}>
                      <button
                        type="button"
                        className={styles.btnPrimary}
                        disabled={!selectedConvId || busyAction !== null}
                        onClick={() => void handleImportConversation()}
                      >
                        {busyAction === "conv" ? "Création en cours…" : "Créer le cours depuis le Tchat"}
                      </button>
                    </div>
                  </section>

                  <section className={bStyles.cardSection}>
                    <h3 className={bStyles.cardTitle}>
                      <BookImage size={16} aria-hidden="true" />
                      Depuis un Document Illustré (0 crédit OCR)
                    </h3>
                    <p className={bStyles.cardHint}>
                      Récupère instantanément le Markdown déjà océrisé et toutes ses figures WebP extraites sans relancer Vertex OCR.
                    </p>
                    <label className={bStyles.fieldLabel}>
                      Document Illustré prêt
                      <select
                        className={bStyles.selectInput}
                        value={selectedVisualDocId}
                        onChange={(e) => setSelectedVisualDocId(e.target.value)}
                      >
                        {(catalog?.visual_docs ?? []).length === 0 && (
                          <option value="">Aucun document illustré prêt</option>
                        )}
                        {(catalog?.visual_docs ?? []).map((vd) => (
                          <option key={vd.id} value={vd.id}>
                            {vd.title} ({vd.page_count} p. · {vd.figure_count} figures)
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className={bStyles.actionsRow}>
                      <button
                        type="button"
                        className={styles.btnPrimary}
                        disabled={!selectedVisualDocId || busyAction !== null}
                        onClick={() => void handleImportVisualDoc()}
                      >
                        {busyAction === "vdoc" ? "Import en cours…" : "Importer le Document Illustré"}
                      </button>
                    </div>
                  </section>

                  <section className={bStyles.cardSection}>
                    <h3 className={bStyles.cardTitle}>
                      <Brain size={16} aria-hidden="true" />
                      Depuis une note Deuxième Cerveau (Brain)
                    </h3>
                    <div className={bStyles.fieldGrid}>
                      <label className={bStyles.fieldLabel}>
                        Filtrer les notes
                        <input
                          type="search"
                          className={bStyles.textInput}
                          value={brainFilter}
                          onChange={(e) => setBrainFilter(e.target.value)}
                          placeholder="Rechercher par titre ou dossier…"
                        />
                      </label>
                      <label className={bStyles.fieldLabel}>
                        Note Markdown
                        <select
                          className={bStyles.selectInput}
                          value={selectedBrainPath}
                          onChange={(e) => setSelectedBrainPath(e.target.value)}
                        >
                          {filteredBrainNotes.length === 0 && (
                            <option value="">Aucune note Brain trouvée</option>
                          )}
                          {filteredBrainNotes.map((note) => (
                            <option key={note.rel_path} value={note.rel_path}>
                              {note.title} ({note.rel_path})
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                    <div className={bStyles.actionsRow}>
                      <button
                        type="button"
                        className={styles.btnPrimary}
                        disabled={!selectedBrainPath || busyAction !== null}
                        onClick={() => void handleImportBrain()}
                      >
                        {busyAction === "brain-in" ? "Import en cours…" : "Importer la note Brain"}
                      </button>
                    </div>
                  </section>
                </>
              )}

              {tab === "export" && (
                <section className={bStyles.cardSection}>
                  <h3 className={bStyles.cardTitle}>
                    <Brain size={16} aria-hidden="true" />
                    Exporter un cours vers Second Brain ou le Tchat monClair
                  </h3>
                  <div className={bStyles.fieldGrid}>
                    <label className={bStyles.fieldLabel}>
                      Cours à exporter
                      <select
                        className={bStyles.selectInput}
                        value={exportCourseId}
                        onChange={(e) => setExportCourseId(e.target.value)}
                      >
                        {courses.length === 0 && <option value="">Aucun cours disponible</option>}
                        {courses.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.title}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className={bStyles.fieldLabel}>
                      Dossier Second Brain cible
                      <input
                        type="text"
                        className={bStyles.textInput}
                        value={brainFolder}
                        onChange={(e) => setBrainFolder(e.target.value)}
                        placeholder="cours-flashback"
                      />
                    </label>
                  </div>
                  <div className={bStyles.actionsRow}>
                    {onSendCourseToChat && selectedExportCourse && (
                      <button
                        type="button"
                        className={styles.btnSecondary}
                        onClick={() => {
                          onSendCourseToChat(selectedExportCourse);
                        }}
                      >
                        <Send size={14} aria-hidden="true" />
                        Envoyer au Tchat monClair
                      </button>
                    )}
                    <button
                      type="button"
                      className={styles.btnPrimary}
                      disabled={!exportCourseId || busyAction !== null}
                      onClick={() => void handleExportCourseToBrain()}
                    >
                      {busyAction === "brain-out"
                        ? "Export en cours…"
                        : "Enregistrer dans Second Brain"}
                    </button>
                  </div>
                </section>
              )}

              {tab === "family" && (
                <section className={bStyles.cardSection}>
                  <h3 className={bStyles.cardTitle}>
                    <Users size={16} aria-hidden="true" />
                    Partager ou transférer à un membre de la famille
                  </h3>
                  <p className={bStyles.cardHint}>
                    En mode <strong>Copie</strong>, les fichiers sources et illustrations sont clonés et toutes les cartes FSRS repartent à neuf pour le destinataire.
                  </p>

                  {(catalog?.family_members ?? []).length === 0 ? (
                    <p className={bStyles.cardHint}>
                      Aucun autre membre actif détecté dans votre groupe familial monClair.
                    </p>
                  ) : (
                    <>
                      <div className={bStyles.fieldGrid}>
                        <label className={bStyles.fieldLabel}>
                          Élément à partager
                          <select
                            className={bStyles.selectInput}
                            value={familyScopeKind}
                            onChange={(e) => {
                              const nextKind = e.target.value === "theme" ? "theme" : "course";
                              setFamilyScopeKind(nextKind);
                              setFamilyEntityId(
                                nextKind === "course"
                                  ? (activeCourseId ?? courses[0]?.id ?? "")
                                  : (activeThemeId ?? themes[0]?.id ?? ""),
                              );
                            }}
                          >
                            <option value="course">Un cours spécifique</option>
                            <option value="theme">Un thème complet (cours + cartes FSRS)</option>
                          </select>
                        </label>

                        <label className={bStyles.fieldLabel}>
                          {familyScopeKind === "course" ? "Cours" : "Thème"}
                          <select
                            className={bStyles.selectInput}
                            value={familyEntityId}
                            onChange={(e) => setFamilyEntityId(e.target.value)}
                          >
                            {familyScopeKind === "course"
                              ? courses.map((c) => (
                                  <option key={c.id} value={c.id}>
                                    {c.title}
                                  </option>
                                ))
                              : themes.map((th) => (
                                  <option key={th.id} value={th.id}>
                                    {th.title}
                                  </option>
                                ))}
                          </select>
                        </label>

                        <label className={bStyles.fieldLabel}>
                          Opération
                          <select
                            className={bStyles.selectInput}
                            value={familyMode}
                            onChange={(e) => {
                              const m = e.target.value === "move" ? "move" : "copy";
                              setFamilyMode(m);
                              if (m === "move") {
                                setEntireFamily(false);
                              }
                            }}
                          >
                            <option value="copy">Copier (reset FSRS pour le destinataire)</option>
                            <option value="move">Transférer la propriété (déplacer)</option>
                          </select>
                        </label>
                      </div>

                      {familyMode === "copy" && (
                        <label className={bStyles.checkboxRow}>
                          <input
                            type="checkbox"
                            checked={entireFamily}
                            onChange={(e) => setEntireFamily(e.target.checked)}
                          />
                          Envoyer à tous les membres de ma famille ({catalog?.family_members.length})
                        </label>
                      )}

                      {(!entireFamily || familyMode === "move") && (
                        <div className={bStyles.membersList}>
                          {(catalog?.family_members ?? []).map((m) => (
                            <label key={m.id} className={bStyles.memberChip}>
                              <input
                                type={familyMode === "move" ? "radio" : "checkbox"}
                                name="family-recipient"
                                checked={selectedMemberIds.includes(m.id)}
                                onChange={() => {
                                  if (familyMode === "move") {
                                    setSelectedMemberIds([m.id]);
                                  } else {
                                    toggleMember(m.id);
                                  }
                                }}
                              />
                              {m.username}
                            </label>
                          ))}
                        </div>
                      )}

                      <div className={bStyles.actionsRow}>
                        <button
                          type="button"
                          className={styles.btnPrimary}
                          disabled={
                            !familyEntityId ||
                            busyAction !== null ||
                            (!entireFamily && selectedMemberIds.length === 0)
                          }
                          onClick={() => void handleFamilyShare()}
                        >
                          {busyAction === "family"
                            ? "Traitement…"
                            : familyMode === "copy"
                              ? "Partager une copie"
                              : "Transférer la propriété"}
                        </button>
                      </div>
                    </>
                  )}
                </section>
              )}

              {tab === "backup" && (
                <>
                  <section className={bStyles.cardSection}>
                    <h3 className={bStyles.cardTitle}>
                      <Archive size={16} aria-hidden="true" />
                      Sauvegarde & Restauration complète (.zip)
                    </h3>
                    <p className={bStyles.cardHint}>
                      Inclut 100 % de vos matières, thèmes, cours « Cahier fun », cartes FSRS v5, sessions de récitation, podcasts, présentations et fichiers sources du coffre disque.
                    </p>
                    <div className={bStyles.actionsRow}>
                      <a href="/api/flashback/backup-zip" className={styles.btnPrimary}>
                        <Download size={15} aria-hidden="true" />
                        Télécharger ma sauvegarde (.zip)
                      </a>
                      <label className={styles.btnSecondary} style={{ cursor: "pointer" }}>
                        <Upload size={15} aria-hidden="true" />
                        {busyAction === "zip-restore"
                          ? "Restauration…"
                          : "Restaurer une archive (.zip)"}
                        <input
                          type="file"
                          accept=".zip,application/zip"
                          hidden
                          disabled={busyAction !== null}
                          onChange={(e) => void handleRestoreZip(e)}
                        />
                      </label>
                    </div>
                  </section>

                  {catalog?.can_import_flash2_host && (
                    <section className={bStyles.cardSection}>
                      <h3 className={bStyles.cardTitle}>
                        <FolderSync size={16} aria-hidden="true" />
                        Migration directe du projet local Flashback (flash2/data)
                      </h3>
                      <p className={bStyles.cardHint}>
                        Dossier hôte détecté : importe de façon idempotente vos cours, matières, cartes FSRS et les 172 fichiers du coffre local Flashback dans votre compte monClair.
                      </p>
                      <div className={bStyles.actionsRow}>
                        <button
                          type="button"
                          className={styles.btnPrimary}
                          disabled={busyAction !== null}
                          onClick={() => void handleImportFlash2Host()}
                        >
                          {busyAction === "flash2-import"
                            ? "Import de flash2/data en cours…"
                            : "Importer mes données Flashback (flash2/data)"}
                        </button>
                      </div>
                    </section>
                  )}
                </>
              )}
            </>
          )}
        </div>
      </div>
    </AccessibleDialog>
  );
}
