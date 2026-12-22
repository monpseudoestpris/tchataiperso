"use client";

import React, { useEffect, useMemo, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  ArrowRightCircle,
  CheckCircle2,
  Image as ImageIcon,
  Loader2,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Wand2,
} from "lucide-react";

import {
  writingApi,
  type WritingAutoStep,
  type WritingAutoStory,
  type WritingAutoStoryType,
  type WritingProjectDetail,
  type WritingStyleAuthor,
} from "@/lib/writing-api";
import styles from "./writing-studio.module.css";

interface WritingAutoStoryPanelProps {
  offlineMode: boolean;
  onConvertedToProject: (project: WritingProjectDetail) => void;
}

const STEPS: { id: WritingAutoStep; num: string; label: string }[] = [
  { id: "outline", num: "1", label: "Ébauche" },
  { id: "characters", num: "2", label: "Personnages" },
  { id: "npcs", num: "3", label: "PNJ" },
  { id: "locations", num: "4", label: "Lieux" },
  { id: "items", num: "5", label: "Objets" },
  { id: "events", num: "6", label: "Événements" },
  { id: "scenario", num: "7", label: "Scénario détaillé" },
  { id: "pitch", num: "8", label: "Pitch / Résumé" },
];

const DEFAULT_STORY_TYPES: { id: WritingAutoStoryType; label: string }[] = [
  { id: "rpg_scenario", label: "Scénario de Jeu de Rôle (JDR)" },
  { id: "investigation", label: "Jeu d'Enquête / Murder Party" },
  { id: "short_story", label: "Nouvelle littéraire" },
  { id: "tale", label: "Conte / Récit illustré" },
  { id: "custom", label: "Histoire sur-mesure" },
];

export function WritingAutoStoryPanel({ offlineMode, onConvertedToProject }: WritingAutoStoryPanelProps) {
  const [stories, setStories] = useState<WritingAutoStory[]>([]);
  const [authors, setAuthors] = useState<WritingStyleAuthor[]>([]);
  const [storyTypes, setStoryTypes] = useState<{ id: WritingAutoStoryType; label: string }[]>(DEFAULT_STORY_TYPES);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [activeStep, setActiveStep] = useState<WritingAutoStep>("outline");
  const [showCreate, setShowCreate] = useState(false);
  const [editingOutline, setEditingOutline] = useState(false);
  const [outlineDraft, setOutlineDraft] = useState("");

  // Formulaire de création
  const [title, setTitle] = useState("");
  const [storyType, setStoryType] = useState<WritingAutoStoryType>("rpg_scenario");
  const [brief, setBrief] = useState("");
  const [universe, setUniverse] = useState("");
  const [tone, setTone] = useState("Sombre, immersif et tendu");
  const [artStyle, setArtStyle] = useState("illustration cinématographique détaillée");
  const [styleAuthor, setStyleAuthor] = useState("");
  const [authorSearch, setAuthorSearch] = useState("");
  const [authorGenre, setAuthorGenre] = useState("Tous");

  const [instruction, setInstruction] = useState("");
  const [busyKey, setBusyKey] = useState("");
  const [pipelineProgress, setPipelineProgress] = useState<string>("");
  const [withImagesOnAll, setWithImagesOnAll] = useState(false);
  const [error, setError] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const cancelPipelineRef = React.useRef(false);

  const activeStory = stories.find((s) => s.id === activeId) ?? stories[0] ?? null;

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [metaRes, listRes] = await Promise.allSettled([
        writingApi.listStyleAuthors(),
        writingApi.listAutoStories(),
      ]);
      if (cancelled) return;
      if (metaRes.status === "fulfilled") {
        setAuthors(metaRes.value.authors);
        if (metaRes.value.story_types.length > 0) setStoryTypes(metaRes.value.story_types);
      } else {
        setError(metaRes.reason instanceof Error ? metaRes.reason.message : "Impossible de charger les 100 auteurs");
      }
      if (listRes.status === "fulfilled") {
        setStories(listRes.value.stories);
        if (listRes.value.stories.length > 0) setActiveId(listRes.value.stories[0].id);
      } else {
        setError(listRes.reason instanceof Error ? listRes.reason.message : "Erreur de chargement des scénarios");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const authorGenres = useMemo(() => {
    const set = new Set<string>(["Tous"]);
    for (const a of authors) set.add(a.genre);
    return Array.from(set);
  }, [authors]);

  const filteredAuthors = useMemo(() => {
    const q = authorSearch.trim().toLowerCase();
    return authors.filter((a) => {
      if (authorGenre !== "Tous" && a.genre !== authorGenre) return false;
      if (!q) return true;
      return a.name.toLowerCase().includes(q) || a.genre.toLowerCase().includes(q) || a.signature.toLowerCase().includes(q);
    });
  }, [authors, authorGenre, authorSearch]);

  const groupedFilteredAuthors = useMemo(() => {
    const map = new Map<string, WritingStyleAuthor[]>();
    for (const a of filteredAuthors) {
      const list = map.get(a.genre) ?? [];
      list.push(a);
      map.set(a.genre, list);
    }
    return Array.from(map.entries());
  }, [filteredAuthors]);

  const groupedAllAuthors = useMemo(() => {
    const map = new Map<string, WritingStyleAuthor[]>();
    for (const a of authors) {
      const list = map.get(a.genre) ?? [];
      list.push(a);
      map.set(a.genre, list);
    }
    return Array.from(map.entries());
  }, [authors]);

  const replaceStory = (updated: WritingAutoStory) => {
    setStories((prev) => [updated, ...prev.filter((s) => s.id !== updated.id)]);
    setActiveId(updated.id);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setBusyKey("create");
    setError("");
    try {
      const created = await writingApi.createAutoStory({
        title: title.trim(),
        story_type: storyType,
        brief_md: brief.trim(),
        universe_md: universe.trim(),
        tone: tone.trim(),
        art_style: artStyle.trim(),
        style_author: styleAuthor.trim(),
      });
      replaceStory(created);
      setShowCreate(false);
      setTitle("");
      setBrief("");
      setUniverse("");
      setActiveStep("outline");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur de création");
    } finally {
      setBusyKey("");
    }
  };

  const handleGenerateStep = async (step: WritingAutoStep, customInstr = "") => {
    if (!activeStory) return;
    setBusyKey(`step:${step}`);
    setError("");
    try {
      const updated = await writingApi.generateAutoStep(activeStory.id, step, customInstr);
      replaceStory(updated);
      setInstruction("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur génération étape");
    } finally {
      setBusyKey("");
    }
  };

  const handleValidateOutlineAndLaunchRest = async () => {
    if (!activeStory) return;
    cancelPipelineRef.current = false;
    setBusyKey("pipeline");
    setError("");
    const ordered: { step: WritingAutoStep; label: string }[] = [
      { step: "characters", label: "Étape 2/7 : Création des personnages principaux…" },
      { step: "npcs", label: "Étape 3/7 : Création des PNJ (témoins, alliés, informateurs)…" },
      { step: "locations", label: "Étape 4/7 : Création des lieux (ancrés dans l'ébauche & persos)…" },
      { step: "items", label: "Étape 5/7 : Création des objets clés & indices matériels…" },
      { step: "events", label: "Étape 6/8 : Construction des événements clés & chronologie…" },
      { step: "scenario", label: "Étape 7/8 : Rédaction du scénario détaillé complet (tout incorporé)…" },
      { step: "pitch", label: "Étape 8/8 : Rédaction du Pitch / Résumé accrocheur (sans spoiler)…" },
    ];
    try {
      let currentStory = activeStory;
      if (!currentStory.outline_md.trim()) {
        setActiveStep("outline");
        setPipelineProgress("Étape 1/7 : Génération de l'ébauche de scénario…");
        currentStory = await writingApi.generateAutoStep(currentStory.id, "outline", "");
        replaceStory(currentStory);
        setPipelineProgress("");
        setBusyKey("");
        return;
      }
      if (editingOutline && outlineDraft.trim() !== currentStory.outline_md.trim()) {
        currentStory = await writingApi.updateAutoStory(currentStory.id, {
          outline_md: outlineDraft,
          outline_validated: true,
        });
        replaceStory(currentStory);
        setEditingOutline(false);
      } else if (!currentStory.outline_validated) {
        currentStory = await writingApi.updateAutoStory(currentStory.id, { outline_validated: true });
        replaceStory(currentStory);
      }
      for (const item of ordered) {
        if (cancelPipelineRef.current) break;
        setActiveStep(item.step);
        setPipelineProgress(item.label);
        currentStory = await writingApi.generateAutoStep(currentStory.id, item.step, "");
        replaceStory(currentStory);
      }
      if (withImagesOnAll && !cancelPipelineRef.current) {
        setPipelineProgress("Illustrations Nano Banana 3 : couverture…");
        currentStory = await writingApi.generateAutoImage(currentStory.id, {
          slot_id: "cover",
          target_kind: "cover",
          title: `Couverture — ${currentStory.title}`,
          prompt: `${currentStory.title}, ${currentStory.universe_md || currentStory.brief_md}`,
          aspect_ratio: "16:9",
        });
        replaceStory(currentStory);
        const sections = currentStory.scenario_sections.slice(0, 3);
        for (let i = 0; i < sections.length; i += 1) {
          if (cancelPipelineRef.current) break;
          const sec = sections[i];
          const slot = sec.id || `sec_${i + 1}`;
          setPipelineProgress(`Illustrations Nano Banana 3 : scène ${i + 1}/${sections.length}…`);
          currentStory = await writingApi.generateAutoImage(currentStory.id, {
            slot_id: slot,
            target_kind: "scene",
            title: sec.title,
            prompt: sec.image_prompt || `${sec.title}, ${sec.content_md.slice(0, 200)}`,
            aspect_ratio: "16:9",
          });
          replaceStory(currentStory);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur pendant la génération complète");
    } finally {
      setPipelineProgress("");
      setBusyKey("");
    }
  };

  const handleGenerateImage = async (
    slotId: string,
    targetKind: "cover" | "character" | "npc" | "location" | "item" | "scene",
    imgTitle: string,
    prompt: string,
    aspectRatio = "16:9",
  ) => {
    if (!activeStory) return;
    setBusyKey(`img:${slotId}`);
    setError("");
    try {
      const updated = await writingApi.generateAutoImage(activeStory.id, {
        slot_id: slotId,
        target_kind: targetKind,
        title: imgTitle,
        prompt,
        aspect_ratio: aspectRatio,
      });
      replaceStory(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur illustration Nano Banana 3");
    } finally {
      setBusyKey("");
    }
  };

  const handleUpdateStyleAuthor = async (authorName: string) => {
    if (!activeStory) return;
    try {
      const updated = await writingApi.updateAutoStory(activeStory.id, { style_author: authorName });
      replaceStory(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur mise à jour style");
    }
  };

  const handleConvertToProject = async () => {
    if (!activeStory) return;
    setBusyKey("convert");
    setError("");
    try {
      const proj = await writingApi.convertAutoStoryToProject(activeStory.id);
      onConvertedToProject(proj);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur conversion");
    } finally {
      setBusyKey("");
    }
  };

  const findImage = (slotId: string) => activeStory?.images.find((img) => img.slot_id === slotId) ?? null;

  return (
    <div className={styles.body}>
      <aside className={styles.sidebar}>
        <div style={{ padding: "10px 12px", borderBottom: "1px solid var(--w-border)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span style={{ fontWeight: 700, fontSize: "0.84rem", display: "inline-flex", alignItems: "center", gap: 6 }}>
            <Wand2 size={15} /> Scénarios Auto ({stories.length})
          </span>
          <button type="button" className={styles.primaryBtn} style={{ padding: "4px 9px", fontSize: "0.76rem" }} onClick={() => setShowCreate((v) => !v)}>
            <Plus size={13} /> Nouveau
          </button>
        </div>

        <div className={styles.scrollPane}>
          {showCreate && (
            <form onSubmit={handleCreate} className={styles.cardMuted} style={{ display: "flex", flexDirection: "column", gap: 7 }}>
              <input className={styles.input} placeholder="Titre du scénario ou de la nouvelle…" value={title} onChange={(e) => setTitle(e.target.value)} required />
              <select className={styles.select} value={storyType} onChange={(e) => setStoryType(e.target.value as WritingAutoStoryType)}>
                {storyTypes.map((st) => (
                  <option key={st.id} value={st.id}>{st.label}</option>
                ))}
              </select>
              <textarea className={styles.textarea} placeholder="Ce que tu veux raconter / intrigue / enjeux…" value={brief} onChange={(e) => setBrief(e.target.value)} />
              <textarea className={styles.textarea} style={{ minHeight: 54 }} placeholder="Univers, époque, ambiance…" value={universe} onChange={(e) => setUniverse(e.target.value)} />
              <input className={styles.input} placeholder="Ton (ex. polar gothique, épique…)" value={tone} onChange={(e) => setTone(e.target.value)} />
              <input className={styles.input} placeholder="Style visuel Nano Banana 3…" value={artStyle} onChange={(e) => setArtStyle(e.target.value)} />

              <div style={{ borderTop: "1px solid var(--w-border)", paddingTop: 6, display: "flex", flexDirection: "column", gap: 5 }}>
                <label style={{ fontSize: "0.75rem", fontWeight: 700 }}>Écrit à la façon de… ({authors.length} auteurs)</label>
                <input className={styles.input} placeholder="Filtrer ou saisir librement un auteur…" value={authorSearch} onChange={(e) => { setAuthorSearch(e.target.value); setStyleAuthor(e.target.value); }} />
                <select className={styles.select} value={authorGenre} onChange={(e) => setAuthorGenre(e.target.value)}>
                  {authorGenres.map((g) => <option key={g} value={g}>{g}</option>)}
                </select>
                <select className={styles.select} value={styleAuthor} onChange={(e) => setStyleAuthor(e.target.value)}>
                  <option value="">Neutre (sans pastiche d&apos;auteur)</option>
                  {groupedFilteredAuthors.map(([genre, list]) => (
                    <optgroup key={genre} label={genre}>
                      {list.map((a) => (
                        <option key={a.id} value={a.name}>
                          {a.name}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </div>

              <div style={{ display: "flex", gap: 6 }}>
                <button type="submit" className={styles.primaryBtn} style={{ flex: 1 }} disabled={busyKey === "create"}>Créer</button>
                <button type="button" className={styles.secondaryBtn} onClick={() => setShowCreate(false)}>Annuler</button>
              </div>
            </form>
          )}

          {stories.map((st) => (
            <div
              key={st.id}
              className={`${styles.chapterItem} ${st.id === activeStory?.id ? styles.chapterItemActive : ""}`}
              onClick={() => setActiveId(st.id)}
            >
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{st.title}</div>
                <div style={{ fontSize: "0.72rem", color: "var(--w-muted)" }}>
                  {st.story_type_label}{st.style_author ? ` · Façon ${st.style_author}` : ""}
                </div>
              </div>
              <button
                type="button"
                className={styles.iconBtn}
                style={{ padding: 3, color: confirmDeleteId === st.id ? "var(--w-danger)" : undefined }}
                title={confirmDeleteId === st.id ? "Cliquer encore pour supprimer" : "Supprimer ce scénario"}
                onClick={(e) => {
                  e.stopPropagation();
                  if (confirmDeleteId === st.id) {
                    setConfirmDeleteId(null);
                    void writingApi.deleteAutoStory(st.id).then(() => setStories((prev) => prev.filter((x) => x.id !== st.id)));
                  } else {
                    setConfirmDeleteId(st.id);
                  }
                }}
              >
                <Trash2 size={12} />
              </button>
            </div>
          ))}
        </div>
      </aside>

      {activeStory ? (
        <div className={styles.centerStage}>
          <div style={{ padding: "10px 16px", background: "var(--w-surface)", borderBottom: "1px solid var(--w-border)", display: "flex", flexDirection: "column", gap: 8 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <div>
                <strong style={{ fontSize: "1rem" }}>{activeStory.title}</strong>{" "}
                <span className={`${styles.badge} ${styles.badgeAccent}`}>{activeStory.story_type_label}</span>
                {activeStory.style_author && <span className={styles.badge} style={{ marginLeft: 6 }}>À la façon de {activeStory.style_author}</span>}
              </div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: "0.76rem", color: "var(--w-muted)" }}>
                  <input
                    type="checkbox"
                    checked={withImagesOnAll}
                    onChange={(e) => setWithImagesOnAll(e.target.checked)}
                    disabled={busyKey === "pipeline"}
                  />
                  + Images Banana 3
                </label>
                {busyKey === "pipeline" ? (
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    onClick={() => { cancelPipelineRef.current = true; }}
                  >
                    Arrêter
                  </button>
                ) : (
                  <button
                    type="button"
                    className={styles.primaryBtn}
                    disabled={Boolean(busyKey) || offlineMode}
                    onClick={() => void handleValidateOutlineAndLaunchRest()}
                  >
                    {!activeStory.outline_md.trim() ? (
                      <><Wand2 size={14} /> 1. Générer l&apos;ébauche</>
                    ) : !activeStory.outline_validated ? (
                      <><CheckCircle2 size={14} /> Valider l&apos;ébauche &amp; lancer la suite (6 étapes)</>
                    ) : (
                      <><Wand2 size={14} /> Relancer la suite (6 étapes)</>
                    )}
                  </button>
                )}
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  disabled={busyKey === "img:cover" || busyKey === "pipeline" || offlineMode}
                  onClick={() => void handleGenerateImage("cover", "cover", `Couverture — ${activeStory.title}`, `${activeStory.title}, ${activeStory.universe_md || activeStory.brief_md}`, "16:9")}
                >
                  {busyKey === "img:cover" ? <Loader2 size={13} className="animate-spin" /> : <ImageIcon size={13} />}
                  Couverture
                </button>
                <button type="button" className={styles.secondaryBtn} disabled={busyKey === "convert" || busyKey === "pipeline"} onClick={() => void handleConvertToProject()}>
                  <ArrowRightCircle size={14} /> Ouvrir en Mode Écriture
                </button>
              </div>
            </div>

            {pipelineProgress && (
              <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 10px", borderRadius: 8, background: "var(--w-accent-soft)", color: "var(--w-accent)", fontSize: "0.8rem", fontWeight: 600 }}>
                <Loader2 size={14} className="animate-spin" />
                <span>{pipelineProgress}</span>
              </div>
            )}

            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <div className={styles.modeTabs}>
                {STEPS.map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    className={`${styles.modeTab} ${activeStep === st.id ? styles.modeTabActive : ""}`}
                    onClick={() => setActiveStep(st.id)}
                  >
                    {st.num}. {st.label}
                  </button>
                ))}
              </div>
              <select
                className={styles.select}
                style={{ width: 240 }}
                value={activeStory.style_author}
                onChange={(e) => void handleUpdateStyleAuthor(e.target.value)}
                aria-label="Écrit à la façon de…"
              >
                <option value="">Style neutre (ou choisir parmi 100 auteurs…)</option>
                {groupedAllAuthors.map(([genre, list]) => (
                  <optgroup key={genre} label={genre}>
                    {list.map((a) => (
                      <option key={a.id} value={a.name}>
                        À la façon de {a.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>

            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              <input
                className={styles.input}
                style={{ flex: 1, minWidth: 240 }}
                placeholder={`Aller-retour / consigne de retouche pour « ${STEPS.find((s) => s.id === activeStep)?.label} » (ex. Ajoute un traître, rends le lieu plus sombre)…`}
                value={instruction}
                onChange={(e) => setInstruction(e.target.value)}
                disabled={offlineMode}
              />
              <button
                type="button"
                className={styles.primaryBtn}
                disabled={busyKey === `step:${activeStep}` || offlineMode}
                onClick={() => void handleGenerateStep(activeStep, instruction)}
              >
                {busyKey === `step:${activeStep}` ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
                {instruction.trim() ? "Appliquer l'aller-retour (Neon)" : "Générer cette étape (Neon)"}
              </button>
            </div>
            {error && <div style={{ color: "var(--w-danger)", fontSize: "0.78rem" }}>{error}</div>}
          </div>

          <div className={styles.scrollPane} style={{ padding: 18 }}>
            {findImage("cover") && (
              <div className={styles.card} style={{ maxWidth: 760 }}>
                <strong style={{ fontSize: "0.82rem" }}>Couverture générée (Nano Banana 3 · sauvegardée hors-ligne)</strong>
                <img src={findImage("cover")!.url} alt={activeStory.title} style={{ width: "100%", maxHeight: 280, objectFit: "cover", borderRadius: 8 }} />
              </div>
            )}

            {activeStep === "outline" && (
              <div className={styles.card} style={{ maxWidth: 840, padding: 18 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <strong style={{ fontSize: "0.95rem" }}>1. Ébauche &amp; Colonne vertébrale</strong>
                    {activeStory.outline_validated && (
                      <span className={`${styles.badge} ${styles.badgeAccent}`}>
                        <CheckCircle2 size={12} /> Validée
                      </span>
                    )}
                  </div>
                  {activeStory.outline_md && (
                    <div style={{ display: "flex", gap: 6 }}>
                      <button
                        type="button"
                        className={styles.secondaryBtn}
                        onClick={() => {
                          if (!editingOutline) {
                            setOutlineDraft(activeStory.outline_md);
                            setEditingOutline(true);
                          } else {
                            setEditingOutline(false);
                          }
                        }}
                      >
                        {editingOutline ? "Annuler" : "Modifier moi-même"}
                      </button>
                      {editingOutline && (
                        <button
                          type="button"
                          className={styles.primaryBtn}
                          onClick={async () => {
                            const upd = await writingApi.updateAutoStory(activeStory.id, { outline_md: outlineDraft });
                            replaceStory(upd);
                            setEditingOutline(false);
                          }}
                        >
                          Enregistrer mes modifs
                        </button>
                      )}
                      {!editingOutline && (
                        <button
                          type="button"
                          className={styles.primaryBtn}
                          disabled={Boolean(busyKey) || offlineMode}
                          onClick={() => void handleValidateOutlineAndLaunchRest()}
                        >
                          <CheckCircle2 size={14} />
                          {activeStory.outline_validated ? "Relancer la suite (6 étapes)" : "Valider & lancer la suite"}
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {!activeStory.outline_md ? (
                  <div className={styles.cardMuted} style={{ fontSize: "0.84rem" }}>
                    Commence par générer l&apos;ébauche (pitch, mystère/conflit central, vérité cachée, arc en 3 actes).
                    Tu pourras l&apos;ajuster par allers-retours ou à la main, puis la valider pour générer automatiquement
                    les Personnages, PNJ, Lieux, Objets clés, Événements et le Scénario détaillé.
                  </div>
                ) : editingOutline ? (
                  <textarea
                    className={styles.textarea}
                    style={{ minHeight: 260 }}
                    value={outlineDraft}
                    onChange={(e) => setOutlineDraft(e.target.value)}
                  />
                ) : (
                  <div className={styles.markdownRich}>
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>{activeStory.outline_md}</ReactMarkdown>
                  </div>
                )}
              </div>
            )}

            {activeStep === "characters" && (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))", gap: 12 }}>
                {activeStory.characters.length === 0 && (
                  <div className={styles.cardMuted}>Clique sur « Générer cette étape (Neon) » pour créer les personnages.</div>
                )}
                {activeStory.characters.map((ch, idx) => {
                  const slot = ch.id || `char_${idx + 1}`;
                  const img = findImage(slot);
                  return (
                    <div key={slot} className={styles.card}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <strong>{ch.name || `Personnage ${idx + 1}`}</strong>
                        <span className={styles.badge}>{ch.role}</span>
                      </div>
                      {img && (
                        <img src={img.url} alt={ch.name} style={{ width: "100%", height: 170, objectFit: "cover", borderRadius: 8 }} />
                      )}
                      <div style={{ fontSize: "0.8rem" }}><strong>Apparence :</strong> {ch.appearance}</div>
                      <div style={{ fontSize: "0.8rem" }}><strong>Personnalité :</strong> {ch.personality}</div>
                      <div style={{ fontSize: "0.8rem", color: "var(--w-accent)" }}><strong>Secret / Mobile :</strong> {ch.secret}</div>
                      <button
                        type="button"
                        className={styles.secondaryBtn}
                        disabled={busyKey === `img:${slot}` || offlineMode}
                        onClick={() => void handleGenerateImage(slot, "character", ch.name || slot, ch.image_prompt || `${ch.name}, ${ch.appearance}`, "3:4")}
                      >
                        {busyKey === `img:${slot}` ? <Loader2 size={13} className="animate-spin" /> : img ? <RefreshCw size={13} /> : <ImageIcon size={13} />}
                        {img ? "Régénérer portrait" : "Illustrer (Banana 3)"}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {activeStep === "npcs" && (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))", gap: 12 }}>
                {activeStory.npcs.length === 0 && (
                  <div className={styles.cardMuted}>Valide l&apos;ébauche ou clique sur « Générer cette étape (Neon) » pour créer les PNJ.</div>
                )}
                {activeStory.npcs.map((npc, idx) => {
                  const slot = npc.id || `npc_${idx + 1}`;
                  const img = findImage(slot);
                  return (
                    <div key={slot} className={styles.card}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <strong>{npc.name || `PNJ ${idx + 1}`}</strong>
                        <span className={styles.badge}>{npc.role}</span>
                      </div>
                      {img && (
                        <img src={img.url} alt={npc.name} style={{ width: "100%", height: 170, objectFit: "cover", borderRadius: 8 }} />
                      )}
                      <div style={{ fontSize: "0.8rem" }}><strong>Apparence :</strong> {npc.appearance}</div>
                      <div style={{ fontSize: "0.8rem" }}><strong>Personnalité :</strong> {npc.personality}</div>
                      <div style={{ fontSize: "0.8rem", color: "var(--w-accent)" }}><strong>Info / Accroche :</strong> {npc.info_or_hook}</div>
                      <button
                        type="button"
                        className={styles.secondaryBtn}
                        disabled={busyKey === `img:${slot}` || offlineMode}
                        onClick={() => void handleGenerateImage(slot, "npc", npc.name || slot, npc.image_prompt || `${npc.name}, ${npc.appearance}`, "3:4")}
                      >
                        {busyKey === `img:${slot}` ? <Loader2 size={13} className="animate-spin" /> : img ? <RefreshCw size={13} /> : <ImageIcon size={13} />}
                        {img ? "Régénérer portrait" : "Illustrer (Banana 3)"}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {activeStep === "locations" && (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))", gap: 12 }}>
                {activeStory.locations.length === 0 && (
                  <div className={styles.cardMuted}>Clique sur « Générer cette étape (Neon) » pour créer les lieux clés.</div>
                )}
                {activeStory.locations.map((loc, idx) => {
                  const slot = loc.id || `loc_${idx + 1}`;
                  const img = findImage(slot);
                  return (
                    <div key={slot} className={styles.card}>
                      <strong>{loc.name || `Lieu ${idx + 1}`}</strong>
                      {img && (
                        <img src={img.url} alt={loc.name} style={{ width: "100%", height: 180, objectFit: "cover", borderRadius: 8 }} />
                      )}
                      <div style={{ fontSize: "0.8rem" }}><strong>Atmosphère :</strong> {loc.atmosphere}</div>
                      <div style={{ fontSize: "0.8rem" }}><strong>Sensations :</strong> {loc.sensory_details}</div>
                      <div style={{ fontSize: "0.8rem", color: "var(--w-accent)" }}><strong>Secrets / Indices :</strong> {loc.secrets_clues}</div>
                      <button
                        type="button"
                        className={styles.secondaryBtn}
                        disabled={busyKey === `img:${slot}` || offlineMode}
                        onClick={() => void handleGenerateImage(slot, "location", loc.name || slot, loc.image_prompt || `${loc.name}, ${loc.atmosphere}`, "16:9")}
                      >
                        {busyKey === `img:${slot}` ? <Loader2 size={13} className="animate-spin" /> : img ? <RefreshCw size={13} /> : <ImageIcon size={13} />}
                        {img ? "Régénérer décor" : "Illustrer ce lieu (Banana 3)"}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {activeStep === "items" && (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))", gap: 12 }}>
                {activeStory.items.length === 0 && (
                  <div className={styles.cardMuted}>Valide l&apos;ébauche ou clique sur « Générer cette étape (Neon) » pour créer les objets clés &amp; indices.</div>
                )}
                {activeStory.items.map((it, idx) => {
                  const slot = it.id || `item_${idx + 1}`;
                  const img = findImage(slot);
                  return (
                    <div key={slot} className={styles.card}>
                      <strong>{it.name || `Objet ${idx + 1}`}</strong>
                      {img && (
                        <img src={img.url} alt={it.name} style={{ width: "100%", height: 160, objectFit: "cover", borderRadius: 8 }} />
                      )}
                      <div style={{ fontSize: "0.8rem" }}><strong>Apparence :</strong> {it.appearance}</div>
                      <div style={{ fontSize: "0.8rem" }}><strong>Où / Détenteur :</strong> {it.location_or_holder}</div>
                      <div style={{ fontSize: "0.8rem", color: "var(--w-accent)" }}><strong>Rôle / Indice :</strong> {it.role_or_clue}</div>
                      <button
                        type="button"
                        className={styles.secondaryBtn}
                        disabled={busyKey === `img:${slot}` || offlineMode}
                        onClick={() => void handleGenerateImage(slot, "item", it.name || slot, it.image_prompt || `${it.name}, ${it.appearance}`, "1:1")}
                      >
                        {busyKey === `img:${slot}` ? <Loader2 size={13} className="animate-spin" /> : img ? <RefreshCw size={13} /> : <ImageIcon size={13} />}
                        {img ? "Régénérer objet" : "Illustrer (Banana 3)"}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {activeStep === "events" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 10, maxWidth: 820 }}>
                {activeStory.events.length === 0 && (
                  <div className={styles.cardMuted}>Clique sur « Générer cette étape (Neon) » pour bâtir les événements clés &amp; indices.</div>
                )}
                {activeStory.events.map((ev, idx) => (
                  <div key={ev.id || idx} className={styles.card}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <strong>{ev.title || `Événement ${idx + 1}`}</strong>
                      <span className={`${styles.badge} ${styles.badgeAccent}`}>{ev.act}</span>
                    </div>
                    <div style={{ fontSize: "0.83rem", lineHeight: 1.55 }}>{ev.summary}</div>
                    {ev.clues_or_stakes && (
                      <div style={{ fontSize: "0.78rem", color: "var(--w-accent)" }}><strong>Indices / Enjeux :</strong> {ev.clues_or_stakes}</div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {activeStep === "pitch" && (
              <div className={styles.card} style={{ maxWidth: 820, padding: 20 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                  <strong style={{ fontSize: "0.95rem" }}>Pitch / Quatrième de couverture (sans spoiler)</strong>
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    disabled={busyKey === "step:pitch" || offlineMode}
                    onClick={() => void handleGenerateStep("pitch", instruction)}
                  >
                    {busyKey === "step:pitch" ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
                    {activeStory.pitch_md ? "Régénérer le pitch" : "Générer le pitch"}
                  </button>
                </div>
                {!activeStory.pitch_md ? (
                  <div className={styles.cardMuted} style={{ fontSize: "0.84rem" }}>
                    Le pitch (résumé accrocheur sans spoiler) est généré automatiquement à la fin du pipeline, ou en 1 clic ci-dessus.
                  </div>
                ) : (
                  <div className={styles.markdownRich} style={{ fontFamily: "Georgia, serif", fontSize: "1rem", lineHeight: 1.75 }}>
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>{activeStory.pitch_md}</ReactMarkdown>
                  </div>
                )}
              </div>
            )}

            {activeStep === "scenario" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 14, maxWidth: 840 }}>
                {activeStory.scenario_sections.length === 0 && (
                  <div className={styles.cardMuted}>Clique sur « Générer cette étape (Neon) » pour rédiger le scénario complet illustrable.</div>
                )}
                {activeStory.scenario_sections.map((sec, idx) => {
                  const slot = sec.id || `sec_${idx + 1}`;
                  const img = findImage(slot);
                  return (
                    <div key={slot} className={styles.card} style={{ padding: 18 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                        <h3 style={{ margin: 0, fontFamily: "Georgia, serif" }}>{sec.title}</h3>
                        <button
                          type="button"
                          className={styles.secondaryBtn}
                          disabled={busyKey === `img:${slot}` || offlineMode}
                          onClick={() => void handleGenerateImage(slot, "scene", sec.title, sec.image_prompt || `${sec.title}, ${sec.content_md.slice(0, 200)}`, "16:9")}
                        >
                          {busyKey === `img:${slot}` ? <Loader2 size={13} className="animate-spin" /> : <ImageIcon size={13} />}
                          {img ? "Régénérer" : "Illustrer (Banana 3)"}
                        </button>
                      </div>
                      {img && (
                        <img src={img.url} alt={sec.title} style={{ width: "100%", maxHeight: 320, objectFit: "cover", borderRadius: 8 }} />
                      )}
                      <div className={styles.markdownRich} style={{ fontFamily: "Georgia, serif", fontSize: "0.96rem", lineHeight: 1.75 }}>
                        <ReactMarkdown remarkPlugins={[remarkGfm]}>{sec.content_md}</ReactMarkdown>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className={styles.centerStage} style={{ alignItems: "center", justifyContent: "center", padding: 32, textAlign: "center", gap: 12 }}>
          <Wand2 size={40} style={{ color: "var(--w-accent)" }} />
          <h3 style={{ margin: 0 }}>Écriture Automatique — Scénarios JDR, Enquêtes &amp; Nouvelles</h3>
          <p style={{ maxWidth: 480, color: "var(--w-muted)", fontSize: "0.88rem" }}>
            Décris ton univers, choisis éventuellement parmi 100 auteurs (« À la façon de… »), puis construis ton histoire
            en 4 étapes avec allers-retours et illustrations Nano Banana 3.
          </p>
          <button type="button" className={styles.primaryBtn} onClick={() => setShowCreate(true)}>
            <Plus size={14} /> Créer mon premier scénario
          </button>
        </div>
      )}
    </div>
  );
}
