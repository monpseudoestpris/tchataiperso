"use client";

import {
  BookOpen,
  CheckCircle2,
  Code2,
  Flame,
  Home,
  Layers,
  LoaderCircle,
  Plus,
  Terminal,
  Trash2,
  Zap,
} from "lucide-react";
import { useEffect, useState } from "react";
import {
  deleteCodeProfile,
  fetchCodeCatalog,
  fetchCodeExercises,
  fetchCodeProfiles,
  patchCodeProfile,
  upsertCodeProfile,
  type CodeCatalog,
  type CodeExercise,
  type CodeLevelId,
  type CodeProfile,
} from "@/lib/code-api";
import { CodeExerciseWorkspace } from "./code-exercise-workspace";
import { CodeLessonsPanel } from "./code-lessons-panel";
import { CodeReviewPanel } from "./code-review-panel";
import { OfflineModeToggle } from "./offline-mode-toggle";
import styles from "./code-studio.module.css";

type TabId = "home" | "workspace" | "lessons" | "review";

export interface CodeStudioProps {
  initialTab?: string | null;
}

const ACTIVE_PROFILE_STORAGE = "clair.code.activeProfile";

function readStoredProfileId(): string {
  try {
    return typeof window !== "undefined" ? (window.localStorage.getItem(ACTIVE_PROFILE_STORAGE) ?? "") : "";
  } catch {
    return "";
  }
}

function storeProfileId(id: string): void {
  try {
    window.localStorage.setItem(ACTIVE_PROFILE_STORAGE, id);
  } catch {
    // stockage indisponible
  }
}

function parseTab(raw?: string | null): TabId {
  if (raw === "workspace" || raw === "lessons" || raw === "review" || raw === "home") return raw;
  return "home";
}

export function CodeStudio({ initialTab }: CodeStudioProps) {
  const [catalog, setCatalog] = useState<CodeCatalog | null>(null);
  const [profiles, setProfiles] = useState<CodeProfile[] | null>(null);
  const [activeId, setActiveId] = useState<string>("");
  const [tab, setTab] = useState<TabId>(parseTab(initialTab));
  const [showCreator, setShowCreator] = useState(false);

  const [exercises, setExercises] = useState<CodeExercise[]>([]);
  const [activeExerciseId, setActiveExerciseId] = useState<string>("");
  const [practiceTheme, setPracticeTheme] = useState<string>("");

  // Formulaire de création de profil
  const [selectedCategory, setSelectedCategory] = useState<string>("all");
  const [techSearch, setTechSearch] = useState<string>("");
  const [selectedTechId, setSelectedTechId] = useState<string>("python");
  const [customTechLabel, setCustomTechLabel] = useState<string>("");
  const [bridgeTech, setBridgeTech] = useState<string>("");
  const [selectedLevel, setSelectedLevel] = useState<CodeLevelId>("L1");
  const [savingProfile, setSavingProfile] = useState(false);

  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([fetchCodeCatalog(), fetchCodeProfiles()])
      .then(([cat, profs]) => {
        if (cancelled) return;
        setCatalog(cat);
        setProfiles(profs);
        const stored = readStoredProfileId();
        const chosen = profs.find((p) => p.id === stored)?.id ?? profs[0]?.id ?? "";
        setActiveId(chosen);
        setShowCreator(profs.length === 0);
        setError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Impossible de charger le Studio Code.");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const activeProfile = profiles?.find((p) => p.id === activeId) ?? null;

  useEffect(() => {
    if (!activeId) return;
    let cancelled = false;
    storeProfileId(activeId);
    void fetchCodeExercises(activeId, 25)
      .then((list) => {
        if (cancelled) return;
        setExercises(list);
        setActiveExerciseId((prev) => (list.some((e) => e.id === prev) ? prev : (list[0]?.id ?? "")));
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Impossible de charger les exercices.");
      });
    return () => {
      cancelled = true;
    };
  }, [activeId]);

  function handleProfileUpdate(updated: CodeProfile) {
    setProfiles((prev) => (prev ? prev.map((p) => (p.id === updated.id ? updated : p)) : [updated]));
  }

  function handleExerciseUpdate(updated: CodeExercise) {
    setExercises((prev) => {
      const exists = prev.some((e) => e.id === updated.id);
      return exists ? prev.map((e) => (e.id === updated.id ? updated : e)) : [updated, ...prev];
    });
    setActiveExerciseId(updated.id);
  }

  async function handleCreateProfile() {
    if (savingProfile) return;
    const isCustom = selectedTechId === "__custom__";
    const techId = isCustom ? customTechLabel.trim() : selectedTechId;
    if (!techId) return;
    setSavingProfile(true);
    setError(null);
    try {
      const created = await upsertCodeProfile({
        tech_id: techId,
        tech_label: isCustom ? customTechLabel.trim() : undefined,
        bridge_tech: bridgeTech.trim(),
        level: selectedLevel,
      });
      setProfiles((prev) => {
        const rest = (prev ?? []).filter((p) => p.id !== created.id);
        return [created, ...rest];
      });
      setActiveId(created.id);
      setShowCreator(false);
      setCustomTechLabel("");
      setTab("workspace");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Échec de la création du profil.");
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleChangeLevel(nextLevel: CodeLevelId) {
    if (!activeProfile) return;
    try {
      const updated = await patchCodeProfile(activeProfile.id, { level: nextLevel });
      handleProfileUpdate(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible de changer le niveau.");
    }
  }

  async function handleDeleteProfile() {
    if (!activeProfile) return;
    try {
      await deleteCodeProfile(activeProfile.id);
      const nextList = (profiles ?? []).filter((p) => p.id !== activeProfile.id);
      setProfiles(nextList);
      setActiveId(nextList[0]?.id ?? "");
      if (nextList.length === 0) setShowCreator(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible de supprimer le profil.");
    }
  }

  if (!catalog || profiles === null) {
    return (
      <div className={styles.backdrop}>
        <div className={styles.root}>
          <div className={styles.container}>
            <div className={styles.card}>
              <span className={styles.row}>
                <LoaderCircle size={16} className="animate-spin" />
                Chargement du Studio Code...
              </span>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const activeExercise = exercises.find((e) => e.id === activeExerciseId) ?? null;
  const categories = catalog.categories ?? [
    { id: "language", label: "Langages à la mode" },
    { id: "web", label: "Web & Frameworks" },
    { id: "gaming", label: "Gaming & 3D" },
    { id: "data", label: "Data, IA & SQL" },
    { id: "devops", label: "DevOps & Outils" },
  ];
  const searchNorm = techSearch.trim().toLowerCase();
  const filteredTechs = catalog.techs.filter((t) => {
    if (selectedCategory !== "all" && t.category !== selectedCategory) return false;
    if (!searchNorm) return true;
    return (
      t.name.toLowerCase().includes(searchNorm) ||
      t.description.toLowerCase().includes(searchNorm) ||
      t.badge.toLowerCase().includes(searchNorm)
    );
  });

  return (
    <div className={styles.backdrop}>
      <div className={styles.root}>
      {/* En-tête */}
      <header className={styles.header}>
        <div className={styles.brand}>
          <Terminal size={18} />
          <span>Studio Code</span>
          {activeProfile && (
            <select
              className={styles.profileSelect}
              value={activeProfile.id}
              onChange={(e) => {
                setActiveId(e.target.value);
                setShowCreator(false);
              }}
              aria-label="Profil technologique actif"
            >
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.tech_label} ({p.level})
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            className={styles.btn}
            onClick={() => setShowCreator((s) => !s)}
          >
            <Plus size={14} />
            {showCreator ? "Fermer" : "Nouvelle techno"}
          </button>
        </div>

        {activeProfile && (
          <div className={styles.headerStats}>
            <span className={styles.stat} title="Série quotidienne">
              <Flame size={15} />
              <span className={styles.statStrong}>{activeProfile.streak_days}j</span>
            </span>
            <span className={styles.stat} title="Expérience du jour / objectif">
              <Zap size={15} />
              <span className={styles.statStrong}>
                {activeProfile.xp_today}/{activeProfile.daily_goal_xp} XP
              </span>
            </span>
            <span className={styles.stat} title="Exercices réussis">
              <CheckCircle2 size={15} />
              <span className={styles.statStrong}>{activeProfile.passed_exercises_count}</span>
            </span>
            <OfflineModeToggle variant="compact" />
          </div>
        )}
      </header>

      {/* Onglets */}
      {activeProfile && !showCreator && (
        <nav className={styles.tabs} aria-label="Navigation du Studio Code">
          <button
            type="button"
            className={`${styles.tab} ${tab === "home" ? styles.tabActive : ""}`}
            onClick={() => setTab("home")}
          >
            <Home size={15} />
            Accueil
          </button>
          <button
            type="button"
            className={`${styles.tab} ${tab === "workspace" ? styles.tabActive : ""}`}
            onClick={() => setTab("workspace")}
          >
            <Code2 size={15} />
            Atelier Code
          </button>
          <button
            type="button"
            className={`${styles.tab} ${tab === "lessons" ? styles.tabActive : ""}`}
            onClick={() => setTab("lessons")}
          >
            <BookOpen size={15} />
            Fiches & Cours
          </button>
          <button
            type="button"
            className={`${styles.tab} ${tab === "review" ? styles.tabActive : ""}`}
            onClick={() => setTab("review")}
          >
            <Layers size={15} />
            Flashcards SM-2
            {activeProfile.due_cards_count > 0 && (
              <span className={styles.badgeCount}>{activeProfile.due_cards_count}</span>
            )}
          </button>
        </nav>
      )}

      {error && (
        <div className={styles.errorBanner} role="alert">
          <span>{error}</span>
          <button type="button" className={styles.btnGhost} onClick={() => setError(null)}>
            Fermer
          </button>
        </div>
      )}

      <main className={styles.body}>
        {showCreator || !activeProfile ? (
          <div className={styles.container}>
            <div className={styles.card}>
              <h2 className={styles.cardTitle}>Choisis un langage ou une technologie à apprendre</h2>
              <p className={styles.muted}>
                L&apos;éditeur adapte automatiquement la coloration syntaxique, les exercices et le niveau de difficulté.
              </p>

              <div className={styles.row} style={{ justifyContent: "space-between" }}>
                <div className={styles.row}>
                  <button
                    type="button"
                    className={selectedCategory === "all" ? styles.btnPrimary : styles.btn}
                    onClick={() => setSelectedCategory("all")}
                  >
                    Toutes ({catalog.techs.length})
                  </button>
                  {categories.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      className={selectedCategory === cat.id ? styles.btnPrimary : styles.btn}
                      onClick={() => setSelectedCategory(cat.id)}
                    >
                      {cat.label}
                    </button>
                  ))}
                </div>
                <input
                  type="search"
                  className={styles.input}
                  style={{ maxWidth: 260 }}
                  value={techSearch}
                  onChange={(e) => setTechSearch(e.target.value)}
                  placeholder="Filtrer (Rust, Godot, React...)"
                  aria-label="Filtrer les langages et technologies"
                />
              </div>

              <div className={styles.gridCards}>
                {filteredTechs.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    className={`${styles.techTile} ${selectedTechId === t.id ? styles.techTileActive : ""}`}
                    onClick={() => setSelectedTechId(t.id)}
                  >
                    <span className={styles.techBadge}>{t.badge}</span>
                    <strong style={{ fontSize: 14 }}>{t.name}</strong>
                    <span className={styles.muted}>{t.description}</span>
                  </button>
                ))}
                <button
                  type="button"
                  className={`${styles.techTile} ${selectedTechId === "__custom__" ? styles.techTileActive : ""}`}
                  onClick={() => setSelectedTechId("__custom__")}
                >
                  <span className={styles.techBadge}>+</span>
                  <strong style={{ fontSize: 14 }}>Autre techno libre</strong>
                  <span className={styles.muted}>Svelte 5, Polars, Terraform, Zig, GraphQL...</span>
                </button>
              </div>

              {selectedTechId === "__custom__" && (
                <input
                  type="text"
                  className={styles.input}
                  value={customTechLabel}
                  onChange={(e) => setCustomTechLabel(e.target.value)}
                  placeholder="Nom de la technologie (ex: Svelte 5, Polars Python, Kubernetes...)"
                  aria-label="Nom de la technologie libre"
                />
              )}

              <div className={styles.row}>
                <select
                  className={styles.select}
                  value={selectedLevel}
                  onChange={(e) => setSelectedLevel(e.target.value as CodeLevelId)}
                  aria-label="Niveau de départ"
                >
                  {catalog.levels.map((lv) => (
                    <option key={lv.id} value={lv.id}>
                      {lv.label} — {lv.description}
                    </option>
                  ))}
                </select>

                <input
                  type="text"
                  className={styles.input}
                  value={bridgeTech}
                  onChange={(e) => setBridgeTech(e.target.value)}
                  placeholder="Langage passerelle connu (optionnel, ex: Python)"
                  aria-label="Langage passerelle optionnel"
                />

                <button
                  type="button"
                  className={styles.btnPrimary}
                  disabled={savingProfile || (selectedTechId === "__custom__" && !customTechLabel.trim())}
                  onClick={() => void handleCreateProfile()}
                >
                  {savingProfile ? <LoaderCircle size={14} className="animate-spin" /> : <Code2 size={14} />}
                  Démarrer ce parcours
                </button>
              </div>
            </div>
          </div>
        ) : tab === "home" ? (
          <div className={styles.container}>
            <div className={styles.card}>
              <div className={styles.row} style={{ justifyContent: "space-between" }}>
                <div>
                  <h2 style={{ margin: 0, fontSize: 20 }}>
                    {activeProfile.tech_label} · {activeProfile.level}
                  </h2>
                  <p className={styles.muted}>
                    {activeProfile.bridge_tech
                      ? `Passerelle activée depuis ${activeProfile.bridge_tech} · `
                      : ""}
                    {activeProfile.xp_total} XP au total · {activeProfile.passed_exercises_count}/
                    {activeProfile.total_exercises_count} exercice(s) validé(s)
                  </p>
                </div>

                <div className={styles.row}>
                  <select
                    className={styles.select}
                    value={activeProfile.level}
                    onChange={(e) => void handleChangeLevel(e.target.value as CodeLevelId)}
                    aria-label="Changer de niveau"
                  >
                    {catalog.levels.map((lv) => (
                      <option key={lv.id} value={lv.id}>
                        {lv.label}
                      </option>
                    ))}
                  </select>
                  <button type="button" className={styles.btnPrimary} onClick={() => setTab("workspace")}>
                    <Code2 size={14} />
                    Ouvrir l&apos;Atelier
                  </button>
                  <button
                    type="button"
                    className={styles.btnGhost}
                    onClick={() => void handleDeleteProfile()}
                    title="Supprimer ce parcours"
                    aria-label="Supprimer ce parcours"
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>
            </div>

            <div className={styles.card}>
              <h3 className={styles.cardTitle}>Exercices récents ({exercises.length})</h3>
              {exercises.length === 0 ? (
                <p className={styles.muted}>
                  Aucun exercice encore créé pour {activeProfile.tech_label}. Ouvre l&apos;Atelier pour générer ton premier défi.
                </p>
              ) : (
                <div className={styles.exerciseList}>
                  {exercises.map((ex) => (
                    <button
                      key={ex.id}
                      type="button"
                      className={styles.exerciseRow}
                      onClick={() => {
                        setActiveExerciseId(ex.id);
                        setTab("workspace");
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 600, fontSize: 14 }}>{ex.title}</div>
                        <div className={styles.muted}>
                          {ex.kind} · {ex.level} · {ex.theme_label}
                        </div>
                      </div>
                      <span
                        className={`${styles.pill} ${
                          ex.status === "passed"
                            ? styles.pillPass
                            : ex.status === "in_progress"
                              ? styles.pillWarn
                              : ""
                        }`}
                      >
                        {ex.status === "passed"
                          ? `Validé (${ex.best_score_pct}%)`
                          : ex.status === "in_progress"
                            ? "En cours"
                            : "À faire"}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : tab === "workspace" ? (
          <CodeExerciseWorkspace
            profile={activeProfile}
            catalog={catalog}
            exercise={activeExercise}
            onExerciseChange={handleExerciseUpdate}
            onProfileUpdate={handleProfileUpdate}
            initialTheme={practiceTheme}
          />
        ) : tab === "lessons" ? (
          <CodeLessonsPanel
            profile={activeProfile}
            catalog={catalog}
            onPracticeTheme={(t) => {
              setPracticeTheme(t);
              setActiveExerciseId("");
              setTab("workspace");
            }}
          />
        ) : (
          <CodeReviewPanel profile={activeProfile} onProfileUpdate={handleProfileUpdate} />
        )}
      </main>
    </div>
    </div>
  );
}
