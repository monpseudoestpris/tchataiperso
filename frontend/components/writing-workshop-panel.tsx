"use client";

import React, { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  Award,
  BookOpen,
  Dice5,
  FileText,
  GraduationCap,
  Loader2,
  MessageSquare,
  Plus,
  Send,
  Sparkles,
  Trash2,
  Users,
} from "lucide-react";

import {
  writingApi,
  type WritingAuthorLevel,
  type WritingAuthorProfile,
  type WritingProfessorTone,
  type WritingSuggestedExercise,
  type WritingWorkshop,
  type WritingWorkshopCatalogExercise,
  type WritingWriter,
} from "@/lib/writing-api";
import type { WritingEditorPrefs } from "@/lib/writing-local-fs";
import { WritingEditor, type WritingEditorHandle } from "./writing-editor";
import styles from "./writing-studio.module.css";

interface WritingWorkshopPanelProps {
  writers: WritingWriter[];
  prefs: WritingEditorPrefs;
  zenMode: boolean;
  offlineMode: boolean;
  onToggleZen: () => void;
}

export function WritingWorkshopPanel({
  writers,
  prefs,
  zenMode,
  offlineMode,
  onToggleZen,
}: WritingWorkshopPanelProps) {
  const [exercises, setExercises] = useState<WritingWorkshopCatalogExercise[]>([]);
  const [tones, setTones] = useState<{ id: WritingProfessorTone; label: string }[]>([]);
  const [profile, setProfile] = useState<WritingAuthorProfile | null>(null);
  const [workshops, setWorkshops] = useState<WritingWorkshop[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [draftVersion, setDraftVersion] = useState<"v1" | "v2">("v1");
  const [saveState, setSaveState] = useState<"saved" | "saving" | "dirty" | "error">("saved");
  const [rightTab, setRightTab] = useState<"class" | "professor" | "copies" | "guest">("class");

  const [showNew, setShowNew] = useState(false);
  const [showPickCatalog, setShowPickCatalog] = useState(false);
  const [levelFilter, setLevelFilter] = useState<number | "auto">("auto");
  const [suggestedExo, setSuggestedExo] = useState<WritingSuggestedExercise | null>(null);
  const [selectedCatId, setSelectedCatId] = useState<string>("");
  const [customTopic, setCustomTopic] = useState("");
  const [tone, setTone] = useState<WritingProfessorTone>("benevolent");
  const [studentCount, setStudentCount] = useState(4);
  const [reuseClass, setReuseClass] = useState(false);

  const [discussTarget, setDiscussTarget] = useState("class");
  const [discussMsg, setDiscussMsg] = useState("");
  const [guestWriterId, setGuestWriterId] = useState("stephen_king");
  const [busyAction, setBusyAction] = useState("");
  const [error, setError] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [promptCollapsed, setPromptCollapsed] = useState(false);

  const extractStarterSentence = (md: string): string => {
    const match = md.match(/Phrase de départ[^:]*:\s*[«"]([^»"]+)[»"]/i);
    return match ? match[1].trim() : "";
  };

  const editorRef = useRef<WritingEditorHandle>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const activeWs = workshops.find((w) => w.id === activeId) ?? workshops[0] ?? null;

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [cat, list] = await Promise.all([writingApi.getWorkshopCatalog(), writingApi.listWorkshops()]);
        if (cancelled) return;
        setExercises(cat.exercises);
        setTones(cat.professor_tones);
        setProfile(cat.progress);
        setWorkshops(list.workshops);
        if (cat.exercises.length > 0) setSelectedCatId((prev) => prev || cat.exercises[0].id);
        if (list.workshops.length > 0) setActiveId((prev) => prev || list.workshops[0].id);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Erreur de chargement des ateliers");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const replaceWorkshop = (updated: WritingWorkshop) => {
    setWorkshops((prev) => [updated, ...prev.filter((w) => w.id !== updated.id)]);
    setActiveId(updated.id);
  };

  const handleUpdateLevel = async (level: WritingAuthorLevel) => {
    try {
      const next = await writingApi.updateProfile({ author_level: level });
      setProfile(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur profil");
    }
  };

  const handleSuggestInspired = async () => {
    setBusyAction("suggest");
    setError("");
    try {
      const suggestion = await writingApi.suggestWorkshopExercise({
        level_filter: levelFilter === "auto" ? null : levelFilter,
        theme_hint: customTopic.trim(),
      });
      setSuggestedExo(suggestion);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur de proposition d'exercice");
    } finally {
      setBusyAction("");
    }
  };

  const handleCreateWorkshop = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction("create");
    setError("");
    try {
      const created = suggestedExo
        ? await writingApi.createWorkshop({
            professor_tone: tone,
            student_count: studentCount,
            reuse_students_from_id: reuseClass && activeWs ? activeWs.id : null,
            custom_title: suggestedExo.title,
            custom_category: suggestedExo.category,
            custom_technique: suggestedExo.technique,
            custom_prompt_md: suggestedExo.prompt_md,
            target_words_override: suggestedExo.target_words,
          })
        : await writingApi.createWorkshop({
            catalog_id: customTopic.trim() ? null : selectedCatId || null,
            custom_topic: customTopic.trim(),
            professor_tone: tone,
            student_count: studentCount,
            reuse_students_from_id: reuseClass && activeWs ? activeWs.id : null,
          });
      replaceWorkshop(created);
      setDraftVersion("v1");
      setShowNew(false);
      setSuggestedExo(null);
      setCustomTopic("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible de créer l'atelier");
    } finally {
      setBusyAction("");
    }
  };

  const handleEditorChange = (payload: { html: string; text: string }) => {
    if (!activeWs) return;
    setSaveState("dirty");
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    const wsId = activeWs.id;
    const ver = draftVersion;
    saveTimerRef.current = setTimeout(async () => {
      setSaveState("saving");
      try {
        const updated = await writingApi.saveWorkshopDraft(wsId, {
          version: ver,
          content_html: payload.html,
          content_text: payload.text,
        });
        setWorkshops((prev) => prev.map((w) => (w.id === updated.id ? updated : w)));
        setSaveState("saved");
      } catch {
        setSaveState("error");
      }
    }, 650);
  };

  const handleSubmitVersion = async () => {
    if (!activeWs) return;
    setBusyAction("submit");
    setError("");
    try {
      const updated = await writingApi.submitWorkshop(activeWs.id, draftVersion);
      replaceWorkshop(updated);
      const prof = await writingApi.getProfile();
      setProfile(prof);
      setRightTab(draftVersion === "v1" ? "class" : "professor");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur lors de la soumission");
    } finally {
      setBusyAction("");
    }
  };

  const handleReroll = async () => {
    if (!activeWs) return;
    setBusyAction("reroll");
    setError("");
    try {
      replaceWorkshop(await writingApi.rerollStudents(activeWs.id, studentCount));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur reroll");
    } finally {
      setBusyAction("");
    }
  };

  const handleStudentDrafts = async () => {
    if (!activeWs) return;
    setBusyAction("copies");
    setError("");
    try {
      replaceWorkshop(await writingApi.generateStudentDrafts(activeWs.id));
      setRightTab("copies");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur génération copies");
    } finally {
      setBusyAction("");
    }
  };

  const handleDiscuss = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWs || !discussMsg.trim()) return;
    setBusyAction("discuss");
    setError("");
    const msg = discussMsg.trim();
    setDiscussMsg("");
    try {
      replaceWorkshop(await writingApi.discussWorkshop(activeWs.id, discussTarget, msg));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur discussion");
    } finally {
      setBusyAction("");
    }
  };

  const handleInviteWriter = async () => {
    if (!activeWs) return;
    setBusyAction("guest");
    setError("");
    try {
      replaceWorkshop(await writingApi.inviteWriterToWorkshop(activeWs.id, guestWriterId));
      setRightTab("guest");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur invité");
    } finally {
      setBusyAction("");
    }
  };

  return (
    <div className={styles.body}>
      {!zenMode && (
        <aside className={styles.sidebar}>
          <div style={{ padding: "10px 12px", borderBottom: "1px solid var(--w-border)", display: "flex", flexDirection: "column", gap: 8 }}>
            <div style={{ fontWeight: 700, fontSize: "0.84rem", display: "flex", alignItems: "center", gap: 6 }}>
              <GraduationCap size={15} /> Profil Auteur
            </div>
            {profile && (
              <>
                <select
                  className={styles.select}
                  value={profile.author_level}
                  onChange={(e) => void handleUpdateLevel(e.target.value as WritingAuthorLevel)}
                  aria-label="Niveau d'écriture"
                >
                  {profile.levels_catalog.map((lv) => (
                    <option key={lv.id} value={lv.id}>
                      {lv.label}
                    </option>
                  ))}
                </select>
                <div style={{ fontSize: "0.74rem", color: "var(--w-muted)" }}>
                  {profile.completed_count} atelier(s) terminé(s) · Le Prof &amp; les Élèves s&apos;adaptent à ton niveau.
                </div>
                {profile.strengths.length > 0 && (
                  <div style={{ fontSize: "0.73rem", color: "var(--w-ok)" }}>
                    <strong>Forces :</strong> {profile.strengths.slice(0, 3).join(" · ")}
                  </div>
                )}
                {profile.recurring_tics.length > 0 && (
                  <div style={{ fontSize: "0.73rem", color: "var(--w-warn)" }}>
                    <strong>À surveiller :</strong> {profile.recurring_tics.slice(0, 3).join(" · ")}
                  </div>
                )}
              </>
            )}
          </div>

          <div style={{ padding: "10px 12px", borderBottom: "1px solid var(--w-border)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span style={{ fontWeight: 700, fontSize: "0.84rem" }}>Mes Ateliers ({workshops.length})</span>
            <button type="button" className={styles.primaryBtn} style={{ padding: "4px 9px", fontSize: "0.76rem" }} onClick={() => setShowNew((v) => !v)}>
              <Plus size={13} /> Nouvel exo
            </button>
          </div>

          <div className={styles.scrollPane}>
            {showNew && (
              <form onSubmit={handleCreateWorkshop} className={styles.cardMuted} style={{ display: "flex", flexDirection: "column", gap: 7 }}>
                <label style={{ fontSize: "0.75rem", fontWeight: 700 }}>Niveau (100 exos de référence) :</label>
                <select
                  className={styles.select}
                  value={String(levelFilter)}
                  onChange={(e) => {
                    const v = e.target.value;
                    setLevelFilter(v === "auto" ? "auto" : Number(v));
                    setSuggestedExo(null);
                  }}
                >
                  <option value="auto">Auto (adapté à mon profil)</option>
                  <option value="1">Niveau 1 · Fondamentaux &amp; déblocage (1–25)</option>
                  <option value="2">Niveau 2 · Personnages &amp; dialogues (26–50)</option>
                  <option value="3">Niveau 3 · Style, rythme &amp; structure (51–75)</option>
                  <option value="4">Niveau 4 · Maîtrise &amp; réécriture (76–100)</option>
                </select>
                <input
                  className={styles.input}
                  placeholder="Envie / thème optionnel (ex. huis clos, mer…)"
                  value={customTopic}
                  onChange={(e) => {
                    setCustomTopic(e.target.value);
                    setSuggestedExo(null);
                  }}
                />
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  disabled={busyAction === "suggest" || offlineMode}
                  onClick={() => void handleSuggestInspired()}
                >
                  {busyAction === "suggest" ? <Loader2 size={13} className="animate-spin" /> : <Dice5 size={13} />}
                  {suggestedExo ? "Générer un autre atelier" : "Générer un atelier"}
                </button>

                {suggestedExo ? (
                  <div className={styles.card} style={{ fontSize: "0.76rem" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 4 }}>
                      <strong>{suggestedExo.title}</strong>
                      <span className={styles.badge}>#{suggestedExo.inspired_by.num} · Niv.{suggestedExo.level}</span>
                    </div>
                    <div className={styles.markdownRich} style={{ fontSize: "0.77rem", maxHeight: 160, overflowY: "auto" }}>
                      <ReactMarkdown remarkPlugins={[remarkGfm]}>{suggestedExo.prompt_md}</ReactMarkdown>
                    </div>
                  </div>
                ) : (
                  <>
                    <button
                      type="button"
                      className={styles.iconBtn}
                      style={{ justifyContent: "flex-start", padding: "2px 4px", fontSize: "0.73rem", color: "var(--w-muted)" }}
                      onClick={() => setShowPickCatalog((v) => !v)}
                    >
                      {showPickCatalog ? "▾ Masquer la liste des 100 exos" : "▸ Ou choisir un exo précis…"}
                    </button>
                    {showPickCatalog && (
                      <select className={styles.select} value={selectedCatId} onChange={(e) => setSelectedCatId(e.target.value)}>
                        {exercises
                          .filter((ex) => levelFilter === "auto" || ex.level === levelFilter)
                          .map((ex) => (
                            <option key={ex.id} value={ex.id}>
                              #{ex.num ?? ""} [Niv.{ex.level ?? 1}] {ex.title}
                            </option>
                          ))}
                      </select>
                    )}
                  </>
                )}

                <div style={{ display: "flex", gap: 6 }}>
                  <select className={styles.select} value={tone} onChange={(e) => setTone(e.target.value as WritingProfessorTone)}>
                    {tones.map((t) => (
                      <option key={t.id} value={t.id}>{t.label}</option>
                    ))}
                  </select>
                  <select className={styles.select} style={{ width: 96 }} value={studentCount} onChange={(e) => setStudentCount(Number(e.target.value))}>
                    <option value={3}>3 élèves</option>
                    <option value={4}>4 élèves</option>
                    <option value={5}>5 élèves</option>
                  </select>
                </div>
                {activeWs && (
                  <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: "0.76rem" }}>
                    <input type="checkbox" checked={reuseClass} onChange={(e) => setReuseClass(e.target.checked)} />
                    Garder la même classe d&apos;élèves
                  </label>
                )}
                <button type="submit" className={styles.primaryBtn} disabled={busyAction === "create" || offlineMode}>
                  {busyAction === "create" ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
                  {suggestedExo ? "Lancer l'atelier avec cette variante" : "Lancer l'atelier"}
                </button>
                {error && <div style={{ color: "var(--w-danger)", fontSize: "0.76rem" }}>{error}</div>}
              </form>
            )}

            {workshops.map((w) => (
              <div
                key={w.id}
                className={`${styles.chapterItem} ${w.id === activeWs?.id ? styles.chapterItemActive : ""}`}
                onClick={() => {
                  setActiveId(w.id);
                  setDraftVersion("v1");
                }}
              >
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{w.title}</div>
                  <div style={{ fontSize: "0.72rem", color: "var(--w-muted)" }}>
                    {w.category} · {w.status}
                  </div>
                </div>
                <button
                  type="button"
                  className={styles.iconBtn}
                  style={{ padding: 3, color: confirmDeleteId === w.id ? "var(--w-danger)" : undefined }}
                  title={confirmDeleteId === w.id ? "Cliquer encore pour supprimer" : "Supprimer cet atelier"}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (confirmDeleteId === w.id) {
                      setConfirmDeleteId(null);
                      void writingApi.deleteWorkshop(w.id).then(() => {
                        setWorkshops((prev) => prev.filter((item) => item.id !== w.id));
                      });
                    } else {
                      setConfirmDeleteId(w.id);
                    }
                  }}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
          </div>
        </aside>
      )}

      {activeWs ? (
        <div className={styles.centerStage}>
          <div style={{ padding: "10px 16px", background: "var(--w-surface)", borderBottom: "1px solid var(--w-border)", display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <div>
                <strong style={{ fontSize: "0.94rem" }}>{activeWs.title}</strong>{" "}
                <span className={`${styles.badge} ${styles.badgeAccent}`}>{activeWs.technique || activeWs.category}</span>{" "}
                <span className={styles.badge}>Objectif ~{activeWs.target_words} mots</span>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <div className={styles.modeTabs}>
                  <button type="button" className={`${styles.modeTab} ${draftVersion === "v1" ? styles.modeTabActive : ""}`} onClick={() => setDraftVersion("v1")}>
                    Brouillon V1
                  </button>
                  <button type="button" className={`${styles.modeTab} ${draftVersion === "v2" ? styles.modeTabActive : ""}`} onClick={() => setDraftVersion("v2")}>
                    Réécriture V2
                  </button>
                </div>
                <button type="button" className={styles.primaryBtn} disabled={busyAction === "submit" || offlineMode} onClick={() => void handleSubmitVersion()}>
                  {busyAction === "submit" ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
                  {draftVersion === "v1" ? "Soumettre à la classe & Prof" : "Faire évaluer la V2"}
                </button>
              </div>
            </div>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
              <button
                type="button"
                className={styles.iconBtn}
                style={{ padding: "2px 6px", fontSize: "0.75rem", color: "var(--w-muted)" }}
                onClick={() => setPromptCollapsed((v) => !v)}
              >
                {promptCollapsed ? "▸ Afficher la consigne & exemples" : "▾ Masquer la consigne"}
              </button>
            </div>
            {!promptCollapsed && (
              <div className={styles.promptCard}>
                <div className={styles.markdownRich}>
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>{activeWs.prompt_md}</ReactMarkdown>
                </div>
                {extractStarterSentence(activeWs.prompt_md) && (
                  <div className={styles.starterBanner}>
                    <span style={{ fontStyle: "italic" }}>
                      <strong>Amorce :</strong> « {extractStarterSentence(activeWs.prompt_md)} »
                    </span>
                    <button
                      type="button"
                      className={styles.primaryBtn}
                      style={{ padding: "4px 10px", fontSize: "0.76rem" }}
                      onClick={() => editorRef.current?.insertTextAtCursor(extractStarterSentence(activeWs.prompt_md), false)}
                    >
                      Insérer dans ma feuille
                    </button>
                  </div>
                )}
              </div>
            )}
            {error && <div style={{ color: "var(--w-danger)", fontSize: "0.78rem" }}>{error}</div>}
          </div>

          <WritingEditor
            ref={editorRef}
            docKey={`ws-${activeWs.id}-${draftVersion}`}
            showChapterHeader={false}
            initialHtml={draftVersion === "v2" ? activeWs.v2_html : activeWs.v1_html}
            placeholder={draftVersion === "v1" ? "Rédige ta V1 ici en suivant la consigne…" : "Rédige ta V2 améliorée après les retours du Prof et de la classe…"}
            prefs={prefs}
            zenMode={zenMode}
            saveState={saveState}
            offlineMode={offlineMode}
            onContentChange={handleEditorChange}
            onToggleZen={onToggleZen}
          />
        </div>
      ) : (
        <div className={styles.centerStage} style={{ alignItems: "center", justifyContent: "center", padding: 32, textAlign: "center", gap: 12 }}>
          <GraduationCap size={40} style={{ color: "var(--w-accent)" }} />
          <h3 style={{ margin: 0 }}>Bienvenue dans l&apos;Atelier d&apos;Écriture</h3>
          <p style={{ maxWidth: 460, color: "var(--w-muted)", fontSize: "0.88rem" }}>
            Choisis ton niveau dans le panneau de gauche et lance un exercice : une classe de 3 à 5 élèves (Gemini Helium)
            et ton Professeur d&apos;écriture (Gemini 4 Neon) liront et commenteront ton texte.
          </p>
          <button type="button" className={styles.primaryBtn} onClick={() => setShowNew(true)}>
            <Plus size={14} /> Démarrer mon premier atelier
          </button>
        </div>
      )}

      {!zenMode && activeWs && (
        <aside className={styles.sidebarRight}>
          <div className={styles.subTabs}>
            <button type="button" className={`${styles.subTab} ${rightTab === "class" ? styles.subTabActive : ""}`} onClick={() => setRightTab("class")}>
              <Users size={12} /> Classe ({activeWs.students.length})
            </button>
            <button type="button" className={`${styles.subTab} ${rightTab === "professor" ? styles.subTabActive : ""}`} onClick={() => setRightTab("professor")}>
              <Award size={12} /> Prof (Neon)
            </button>
            <button type="button" className={`${styles.subTab} ${rightTab === "copies" ? styles.subTabActive : ""}`} onClick={() => setRightTab("copies")}>
              <FileText size={12} /> Copies
            </button>
            <button type="button" className={`${styles.subTab} ${rightTab === "guest" ? styles.subTabActive : ""}`} onClick={() => setRightTab("guest")}>
              <BookOpen size={12} /> Invité
            </button>
          </div>

          <div className={styles.scrollPane}>
            {rightTab === "class" && (
              <>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span style={{ fontSize: "0.78rem", fontWeight: 700, color: "var(--w-muted)" }}>Élèves (Gemini Helium)</span>
                  <button type="button" className={styles.secondaryBtn} style={{ padding: "3px 8px", fontSize: "0.74rem" }} disabled={busyAction === "reroll" || offlineMode} onClick={() => void handleReroll()}>
                    <Dice5 size={13} /> Nouveau groupe
                  </button>
                </div>

                {activeWs.students.map((s) => (
                  <div key={s.id} className={styles.card}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span style={{ width: 26, height: 26, borderRadius: "50%", background: s.avatar_color, color: "#fff", display: "inline-flex", alignItems: "center", justifyContent: "center", fontWeight: 700, fontSize: "0.75rem" }}>
                        {s.name.slice(0, 2).toUpperCase()}
                      </span>
                      <div>
                        <strong style={{ fontSize: "0.83rem" }}>{s.name}, {s.age} ans</strong>
                        <div style={{ fontSize: "0.72rem", color: "var(--w-muted)" }}>{s.background}</div>
                      </div>
                    </div>
                    <div style={{ fontSize: "0.74rem", color: "var(--w-muted)" }}>
                      {s.personality} · <em>Tics : {s.speech_tics}</em>
                    </div>
                  </div>
                ))}

                {activeWs.student_comments.length > 0 && (
                  <>
                    <div style={{ fontSize: "0.78rem", fontWeight: 700, color: "var(--w-muted)", marginTop: 6 }}>
                      1. Tour de table des élèves ({activeWs.student_comments.length}) :
                    </div>
                    {activeWs.student_comments.map((c, idx) => (
                      <div key={`${c.student_id}-${idx}`} className={styles.card}>
                        <strong style={{ fontSize: "0.82rem", color: c.avatar_color }}>{c.student_name}</strong>
                        <div style={{ fontSize: "0.8rem", lineHeight: 1.5 }}>{c.comment}</div>
                        {c.favorite_line && (
                          <div style={{ fontSize: "0.74rem", fontStyle: "italic", color: "var(--w-muted)" }}>
                            Passage aimé : « {c.favorite_line} »
                          </div>
                        )}
                      </div>
                    ))}
                  </>
                )}

                {activeWs.professor_v1?.summary_md && (
                  <>
                    <div style={{ fontSize: "0.78rem", fontWeight: 700, color: "var(--w-accent)", marginTop: 8 }}>
                      2. Conclusion du Professeur (Neon) :
                    </div>
                    <div className={styles.card} style={{ borderColor: "var(--w-accent)" }}>
                      <div className={styles.markdownRich}>
                        <ReactMarkdown remarkPlugins={[remarkGfm]}>{activeWs.professor_v1.summary_md}</ReactMarkdown>
                      </div>
                      {activeWs.professor_v1.rewrite_mission && (
                        <div className={styles.cardMuted} style={{ fontSize: "0.79rem" }}>
                          <strong>Mission pour ta V2 :</strong> {activeWs.professor_v1.rewrite_mission}
                        </div>
                      )}
                      {(activeWs.professor_v1.annotations ?? []).map((a, idx) => (
                        <button key={idx} type="button" className={styles.cardMuted} style={{ textAlign: "left", cursor: "pointer" }} onClick={() => editorRef.current?.focusQuote(a.quote)}>
                          <div style={{ fontSize: "0.75rem", fontStyle: "italic", color: "var(--w-accent)" }}>« {a.quote} »</div>
                          <div style={{ fontSize: "0.78rem" }}>{a.comment}</div>
                        </button>
                      ))}
                    </div>
                  </>
                )}

                <div className={styles.card}>
                  <div style={{ fontSize: "0.8rem", fontWeight: 700, display: "flex", alignItems: "center", gap: 6 }}>
                    <MessageSquare size={13} /> Débattre avec la classe ou le Prof
                  </div>
                  {activeWs.discussion.map((d, i) => (
                    <div key={i} className={d.role === "user" ? styles.cardMuted : styles.card} style={{ fontSize: "0.78rem", whiteSpace: "pre-wrap" }}>
                      <strong>{d.speaker} :</strong> {d.content}
                    </div>
                  ))}
                  <form onSubmit={handleDiscuss} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <select className={styles.select} value={discussTarget} onChange={(e) => setDiscussTarget(e.target.value)}>
                      <option value="class">Toute la classe (Helium)</option>
                      <option value="professor">Le Professeur (Neon)</option>
                      {activeWs.students.map((s) => (
                        <option key={s.id} value={s.id}>{s.name} (Helium)</option>
                      ))}
                    </select>
                    <div style={{ display: "flex", gap: 6 }}>
                      <input className={styles.input} placeholder="Répondre ou poser une question…" value={discussMsg} onChange={(e) => setDiscussMsg(e.target.value)} disabled={offlineMode} />
                      <button type="submit" className={styles.primaryBtn} disabled={busyAction === "discuss" || offlineMode || !discussMsg.trim()}>
                        <Send size={13} />
                      </button>
                    </div>
                  </form>
                </div>
              </>
            )}

            {rightTab === "professor" && (
              <>
                {activeWs.professor_v1?.summary_md ? (
                  <div className={styles.card}>
                    <strong style={{ fontSize: "0.86rem" }}>Correction V1 — Professeur (Neon)</strong>
                    <div className={styles.markdownRich}>
                      <ReactMarkdown remarkPlugins={[remarkGfm]}>{activeWs.professor_v1.summary_md}</ReactMarkdown>
                    </div>
                    {activeWs.professor_v1.rewrite_mission && (
                      <div className={styles.cardMuted} style={{ fontSize: "0.79rem" }}>
                        <strong>Mission pour ta V2 :</strong> {activeWs.professor_v1.rewrite_mission}
                      </div>
                    )}
                    {(activeWs.professor_v1.annotations ?? []).map((a, idx) => (
                      <button key={idx} type="button" className={styles.cardMuted} style={{ textAlign: "left", cursor: "pointer" }} onClick={() => editorRef.current?.focusQuote(a.quote)}>
                        <div style={{ fontSize: "0.75rem", fontStyle: "italic", color: "var(--w-accent)" }}>« {a.quote} »</div>
                        <div style={{ fontSize: "0.78rem" }}>{a.comment}</div>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className={styles.cardMuted} style={{ fontSize: "0.8rem" }}>
                    Soumets ta V1 pour recevoir la synthèse structurée et les corrections du Professeur (Gemini 4 Neon).
                  </div>
                )}

                {activeWs.professor_v2?.summary_md && (
                  <div className={styles.card}>
                    <strong style={{ fontSize: "0.86rem", color: "var(--w-ok)" }}>Évaluation V2 — Progrès</strong>
                    <div className={styles.markdownRich}>
                      <ReactMarkdown remarkPlugins={[remarkGfm]}>{activeWs.professor_v2.summary_md}</ReactMarkdown>
                    </div>
                    {activeWs.professor_v2.next_exercise_suggestion && (
                      <div style={{ fontSize: "0.77rem", color: "var(--w-muted)" }}>
                        <strong>Suite suggérée :</strong> {activeWs.professor_v2.next_exercise_suggestion}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}

            {rightTab === "copies" && (
              <>
                <button type="button" className={styles.primaryBtn} disabled={busyAction === "copies" || offlineMode} onClick={() => void handleStudentDrafts()}>
                  {busyAction === "copies" ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
                  {activeWs.student_drafts.length > 0 ? "Régénérer les copies des élèves" : "Voir les copies des élèves (Helium)"}
                </button>
                {activeWs.student_drafts.map((d, idx) => (
                  <div key={`${d.student_id}-${idx}`} className={styles.card}>
                    <strong style={{ fontSize: "0.84rem", color: d.avatar_color }}>{d.student_name}</strong>
                    {d.approach_note && <div style={{ fontSize: "0.74rem", color: "var(--w-muted)" }}>{d.approach_note}</div>}
                    <div style={{ fontSize: "0.81rem", fontFamily: "Georgia, serif", lineHeight: 1.6, whiteSpace: "pre-wrap" }}>{d.excerpt}</div>
                  </div>
                ))}
              </>
            )}

            {rightTab === "guest" && (
              <>
                <div className={styles.card}>
                  <strong style={{ fontSize: "0.84rem" }}>Invité d&apos;honneur (Gemini 4 Neon)</strong>
                  <select className={styles.select} value={guestWriterId} onChange={(e) => setGuestWriterId(e.target.value)}>
                    {writers.map((w) => (
                      <option key={w.id} value={w.id}>{w.name}</option>
                    ))}
                  </select>
                  <button type="button" className={styles.primaryBtn} disabled={busyAction === "guest" || offlineMode} onClick={() => void handleInviteWriter()}>
                    {busyAction === "guest" ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
                    Inviter cet écrivain
                  </button>
                </div>
                {activeWs.writer_guest?.comment_md && (
                  <div className={styles.card}>
                    <strong style={{ fontSize: "0.86rem" }}>{activeWs.writer_guest.writer_name}</strong>
                    <div className={styles.markdownRich}>
                      <ReactMarkdown remarkPlugins={[remarkGfm]}>{activeWs.writer_guest.comment_md}</ReactMarkdown>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </aside>
      )}
    </div>
  );
}
