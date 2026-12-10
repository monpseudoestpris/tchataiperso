"use client";

import Link from "next/link";

import { BrainInlineDialog, type BrainInlineDialogSpec } from "./brain-inline-dialog";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Archive,
  BookOpen,
  Calendar,
  Check,
  Cloud,
  Database,
  Download,
  FileCode2,
  FolderPlus,
  GraduationCap,
  Layers,
  LoaderCircle,
  MessageSquare,
  Pencil,
  Plus,
  Repeat2,
  RotateCcw,
  Search,
  Settings2,
  Sparkles,
  Tag,
  Trash2,
  Trophy,
  Upload,
  X,
} from "lucide-react";
import {
  createCourseFromPayload,
  createCourseFromUpload,
  deleteCourse,
  fetchCourseDetail,
  fetchCoursesList,
  fetchCoursesMeta,
  fetchDueSrsCards,
  generateCourseActivity,
  restoreCourse,
  reviewSrsCard,
  runCrossCourseRevision,
  searchCourses,
  updateCourse,
  type CourseArtifactItem,
  type CourseDetail,
  type CourseDocumentItem,
  type CourseMetaResponse,
  type CourseSearchResult,
  type CourseSrsCardItem,
  type CourseSummary,
  type CourseTutorThreadItem,
} from "@/lib/courses-api";
import { getThemeTone, type ThemeTone } from "@/lib/course-theme-cloud";
import { MathMarkdown } from "@/components/math-markdown";
import { CourseThemeCloud } from "./course-theme-cloud";
import { CourseNotebookEditor } from "./course-notebook-editor";
import { CourseActivitiesPanel } from "./course-activities-panel";
import { CourseTutorsPanel } from "./course-tutors-panel";
import { CourseRecitePanel } from "./course-recite-panel";
import { CourseExportsPanel } from "./course-exports-panel";
import { StudioFullscreenButton, useStudioFullscreen } from "./studio-modal-controls";
import styles from "./course-studio-modal.module.css";

export interface CourseStudioModalProps {
  isOpen: boolean;
  standalone?: boolean;
  initialTopic?: string;
  initialCourseText?: string;
  conversationId?: string | null;
  sttEnabled?: boolean;
  onClose: () => void;
  onOpenPresentation?: (presentationId: string) => void;
}

type LeftView = "courses" | "srs" | "search" | "trash";
type CourseTab = "notebook" | "recite" | "activities" | "tutors" | "exports";

const BORDER_TONE_CLASS: Record<ThemeTone, string> = {
  stem: styles.borderStem,
  humanities: styles.borderHumanities,
  economics: styles.borderEconomics,
  science: styles.borderScience,
  arts: styles.borderArts,
  neutral: styles.borderNeutral,
};

const BADGE_TONE_CLASS: Record<ThemeTone, string> = {
  stem: styles.toneStem,
  humanities: styles.toneHumanities,
  economics: styles.toneEconomics,
  science: styles.toneScience,
  arts: styles.toneArts,
  neutral: styles.toneNeutral,
};

export function CourseStudioModal({
  isOpen,
  standalone = false,
  initialTopic = "",
  initialCourseText = "",
  conversationId = null,
  sttEnabled = true,
  onClose,
  onOpenPresentation,
}: CourseStudioModalProps) {
  const { isFullscreen, toggleFullscreen, backdropFsAttr, modalFsAttr } = useStudioFullscreen(false);
  const [meta, setMeta] = useState<CourseMetaResponse | null>(null);
  const [leftView, setLeftView] = useState<LeftView>("courses");
  const [allActiveCourses, setAllActiveCourses] = useState<CourseSummary[]>([]);
  const [courses, setCourses] = useState<CourseSummary[]>([]);
  const [trashCount, setTrashCount] = useState(0);
  const [themeFilter, setThemeFilter] = useState("Tous");
  const [classFilter, setClassFilter] = useState("");
  const [sidebarCloudOpen, setSidebarCloudOpen] = useState(false);
  const [loadingList, setLoadingList] = useState(false);

  // Cours sélectionné
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<{
    course: CourseDetail;
    documents: CourseDocumentItem[];
    artifacts: CourseArtifactItem[];
    tutor_threads: CourseTutorThreadItem[];
  } | null>(null);
  const [courseTab, setCourseTab] = useState<CourseTab>("notebook");
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [pendingActivitiesCount, setPendingActivitiesCount] = useState(0);
  const [pendingReciteCount, setPendingReciteCount] = useState(0);
  const [pendingTutorsCount, setPendingTutorsCount] = useState(0);
  const [pendingExportsCount, setPendingExportsCount] = useState(0);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const [keywordDraft, setKeywordDraft] = useState("");

  // Création de cours
  const [showCreate, setShowCreate] = useState(false);
  const [createMode, setCreateMode] = useState<"upload" | "paste" | "topic" | "conversation">(
    initialCourseText ? "paste" : "upload",
  );
  const [newTitle, setNewTitle] = useState(initialTopic || "");
  const [newTheme, setNewTheme] = useState("");
  const [newClassLevel, setNewClassLevel] = useState("Seconde");
  const [newText, setNewText] = useState(initialCourseText || "");
  const [newFiles, setNewFiles] = useState<File[]>([]);
  const [newOcrMode, setNewOcrMode] = useState<"auto" | "mistral" | "google_vertex">("auto");
  const [newFidelity, setNewFidelity] = useState<"faithful" | "enriched">("faithful");
  const [newModelOverride, setNewModelOverride] = useState("");
  const [showAdvancedCreate, setShowAdvancedCreate] = useState(false);
  const [creating, setCreating] = useState(false);

  // SM-2
  const [dueCards, setDueCards] = useState<CourseSrsCardItem[]>([]);
  const [srsFlipped, setSrsFlipped] = useState(false);

  // Recherche transversale
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<CourseSearchResult[]>([]);
  const [selectedCrossIds, setSelectedCrossIds] = useState<string[]>([]);
  const [crossKind, setCrossKind] = useState("quiz");
  const [crossResult, setCrossResult] = useState<Record<string, unknown> | null>(null);
  const [searching, setSearching] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [confirmSpec, setConfirmSpec] = useState<BrainInlineDialogSpec | null>(null);

  const loadList = useCallback(async (view: LeftView, theme: string, cls: string) => {
    setLoadingList(true);
    try {
      const [filteredRes, fullRes] = await Promise.all([
        fetchCoursesList({
          theme: theme === "Tous" ? "" : theme,
          class_level: cls,
          include_deleted: view === "trash",
        }),
        theme === "Tous" && !cls && view !== "trash"
          ? Promise.resolve(null)
          : fetchCoursesList({ include_deleted: false }),
      ]);
      setCourses(filteredRes.courses);
      setTrashCount(filteredRes.trash_count);
      if (fullRes) {
        setAllActiveCourses(fullRes.courses);
      } else if (view !== "trash") {
        setAllActiveCourses(filteredRes.courses);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Impossible de charger les cours.");
    } finally {
      setLoadingList(false);
    }
  }, []);

  const loadDetail = useCallback(async (id: string, silent = false) => {
    if (!silent) setLoadingDetail(true);
    try {
      const d = await fetchCourseDetail(id);
      setDetail(d);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Impossible de charger ce cours.");
    } finally {
      if (!silent) setLoadingDetail(false);
    }
  }, []);

  const loadDueSrs = useCallback(async () => {
    try {
      const res = await fetchDueSrsCards();
      setDueCards(res.cards);
      setSrsFlipped(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erreur chargement SM-2.");
    }
  }, []);

  const runSearch = useCallback(
    async (queryText: string) => {
      setSearching(true);
      setError(null);
      setCrossResult(null);
      try {
        const res = await searchCourses({
          query: queryText,
          theme: themeFilter === "Tous" ? "" : themeFilter,
          class_level: classFilter,
        });
        setSearchResults(res.results);
        setSelectedCrossIds(res.results.map((r) => r.course_id));
      } catch (e) {
        setError(e instanceof Error ? e.message : "Erreur lors de la recherche.");
      } finally {
        setSearching(false);
      }
    },
    [themeFilter, classFilter],
  );

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    void (async () => {
      try {
        const m = await fetchCoursesMeta();
        if (!cancelled) setMeta(m);
      } catch {
        // ignore meta fetch error
      }
      if (!cancelled) {
        await loadList(leftView, themeFilter, classFilter);
        await loadDueSrs();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isOpen, leftView, themeFilter, classFilter, loadList, loadDueSrs]);

  useEffect(() => {
    if (!isOpen || standalone) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, standalone, onClose]);

  const kpis = useMemo(() => {
    const totalDocs = allActiveCourses.reduce((acc, c) => acc + (c.docs_count || 0), 0);
    const activeThemes = new Set(allActiveCourses.map((c) => c.theme).filter(Boolean)).size;
    return {
      totalCourses: allActiveCourses.length,
      totalDocs,
      activeThemes,
      dueSrs: dueCards.length,
    };
  }, [allActiveCourses, dueCards.length]);

  if (!isOpen) return null;

  function handleSelectThemeFromCloud(theme: string) {
    setThemeFilter(theme);
    setLeftView("courses");
    setShowCreate(false);
  }

  function handleSelectClassFromCloud(cls: string) {
    setClassFilter(cls);
    setLeftView("courses");
    setShowCreate(false);
  }

  function handleSelectKeywordFromCloud(keyword: string) {
    setSearchQuery(keyword);
    setLeftView("search");
    setShowCreate(false);
    setSelectedId(null);
    void runSearch(keyword);
  }

  async function handleCreateCourse() {
    setCreating(true);
    setError(null);
    try {
      let createdId = "";
      if (newFiles.length > 0) {
        const fd = new FormData();
        for (const f of newFiles) fd.append("files", f);
        fd.append("title", newTitle.trim());
        fd.append("theme", newTheme);
        fd.append("class_level", newClassLevel);
        fd.append("ocr_mode", newOcrMode);
        fd.append("fidelity", newFidelity);
        fd.append("vertex_model_override", newModelOverride);
        const res = await createCourseFromUpload(fd);
        createdId = res.course.id;
      } else {
        const cleanText = newText.trim();
        const cleanTitle = newTitle.trim();
        if (!cleanText && !cleanTitle && createMode !== "conversation") {
          throw new Error("Dépose un fichier (photo/PDF) ou écris le sujet de ton cours !");
        }
        const effectiveKind =
          createMode === "conversation"
            ? "conversation"
            : cleanText.length > 120
              ? "paste"
              : "topic";
        const res = await createCourseFromPayload({
          title: cleanTitle,
          source_kind: effectiveKind,
          source_text: cleanText || cleanTitle,
          theme: newTheme,
          class_level: newClassLevel,
          fidelity: newFidelity,
          vertex_model_override: newModelOverride,
          conversation_id: createMode === "conversation" ? conversationId : null,
        });
        createdId = res.course.id;
      }
      setShowCreate(false);
      setNewFiles([]);
      setNewTitle("");
      setNewText("");
      setLeftView("courses");
      await loadList("courses", themeFilter, classFilter);
      setSelectedId(createdId);
      setCourseTab("notebook");
      await loadDetail(createdId);

      // Pré-génération automatique en arrière-plan (5 Cartes 3D + Fiches Bristol) pour zéro attente !
      void (async () => {
        setPendingActivitiesCount((c) => c + 1);
        try {
          await Promise.allSettled([
            generateCourseActivity(createdId, { kind: "flashcards", count: 5, difficulty: "medium" }),
            generateCourseActivity(createdId, { kind: "cheatsheet", count: 6, difficulty: "medium" }),
          ]);
          await loadDetail(createdId, true);
          await loadDueSrs();
        } finally {
          setPendingActivitiesCount((c) => Math.max(0, c - 1));
        }
      })();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erreur lors de la création du cours.");
    } finally {
      setCreating(false);
    }
  }

  async function handleCrossRevision() {
    if (selectedCrossIds.length === 0) return;
    setSearching(true);
    setError(null);
    try {
      const res = await runCrossCourseRevision({
        course_ids: selectedCrossIds,
        query: searchQuery,
        kind: crossKind,
        count: 8,
        difficulty: "medium",
      });
      setCrossResult(res.result);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erreur révision transversale.");
    } finally {
      setSearching(false);
    }
  }

  const content = (
    <div
      className={`${styles.shell} ${standalone ? styles.shellStandalone : ""}`}
      data-studio-modal-fullscreen={standalone ? undefined : modalFsAttr}
    >
      {/* Topbar Plein Écran Flash & Classe + Bouton X de sortie */}
      <header className={styles.topbar}>
        <div className={styles.brandRow}>
          <button
            type="button"
            className={styles.brandIcon}
            onClick={() => {
              setSelectedId(null);
              setDetail(null);
              setShowCreate(false);
              setLeftView("courses");
            }}
            title="Retour au cockpit d'accueil"
            aria-label="Retour au cockpit d'accueil"
          >
            <GraduationCap size={20} />
          </button>
          <div>
            <h2 className={styles.title}>Studio Cours &amp; Révision</h2>
            <div className={styles.subtitle}>
              <span>{kpis.totalCourses} cours</span>
              <span>·</span>
              <span>{kpis.dueSrs} à réviser</span>
              <span>·</span>
              <span>Stockage BDD anti-perte &amp; Vertex auto</span>
            </div>
          </div>
        </div>
        <div className={styles.topbarActions}>
          <button
            type="button"
            className={`${styles.btn} ${styles.btnPrimary}`}
            onClick={() => {
              setCreateMode("upload");
              setShowCreate(true);
              setSelectedId(null);
            }}
          >
            <FolderPlus size={15} /> Nouveau cours
          </button>
          <a className={styles.btn} href="/api/courses/backup-zip" download>
            <Download size={15} /> Backup ZIP
          </a>
          <span className={styles.topbarDivider} aria-hidden="true" />
          {standalone ? (
            <Link
              href="/"
              className={styles.closeBtn}
              aria-label="Quitter le Studio et revenir au tchat"
              title="Revenir au tchat"
            >
              <X size={18} />
              <span className={styles.closeBtnHint}>Quitter</span>
            </Link>
          ) : (
            <>
              <StudioFullscreenButton
                isFullscreen={isFullscreen}
                onToggle={toggleFullscreen}
                className={styles.btn}
                size={15}
              />
              <button
                type="button"
                className={styles.closeBtn}
                onClick={onClose}
                aria-label="Fermer le Studio Cours & Révision"
                title="Fermer (Échap)"
              >
                <X size={18} />
                <span className={styles.closeBtnHint}>Échap</span>
              </button>
            </>
          )}
        </div>
      </header>

      <div className={styles.body}>
        {/* Sidebar Bibliothèque */}
        <aside className={styles.sidebar}>
          <div className={styles.sidebarHeader}>
            <div className={styles.navPills}>
              <button
                type="button"
                className={`${styles.pill} ${leftView === "courses" ? styles.pillActive : ""}`}
                onClick={() => {
                  setLeftView("courses");
                  setShowCreate(false);
                }}
              >
                <BookOpen size={12} /> Cours
              </button>
              <button
                type="button"
                className={`${styles.pill} ${leftView === "srs" ? styles.pillActive : ""}`}
                onClick={() => {
                  setLeftView("srs");
                  setShowCreate(false);
                  void loadDueSrs();
                }}
              >
                <Layers size={12} /> À réviser ({dueCards.length})
              </button>
              <button
                type="button"
                className={`${styles.pill} ${leftView === "search" ? styles.pillActive : ""}`}
                onClick={() => {
                  setLeftView("search");
                  setShowCreate(false);
                }}
              >
                <Search size={12} /> Recherche
              </button>
              <button
                type="button"
                className={`${styles.pill} ${leftView === "trash" ? styles.pillActive : ""}`}
                onClick={() => {
                  setLeftView("trash");
                  setShowCreate(false);
                }}
              >
                <Archive size={12} /> Corbeille ({trashCount})
              </button>
            </div>

            <div className={styles.filterRow}>
              <select
                className={styles.select}
                value={themeFilter}
                onChange={(e) => setThemeFilter(e.target.value)}
                aria-label="Filtrer par thème"
              >
                <option value="Tous">Tous thèmes</option>
                {(meta?.themes || []).map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
              <input
                className={styles.input}
                placeholder="Classe (ex: Term.)"
                value={classFilter}
                onChange={(e) => setClassFilter(e.target.value)}
              />
            </div>

            <button
              type="button"
              className={`${styles.pill} ${sidebarCloudOpen ? styles.pillActive : ""}`}
              style={{ justifyContent: "center" }}
              onClick={() => setSidebarCloudOpen((v) => !v)}
            >
              <Cloud size={13} /> {sidebarCloudOpen ? "Masquer le nuage de thèmes" : "Nuage de thèmes & mots-clés"}
            </button>
          </div>

          {sidebarCloudOpen && (
            <CourseThemeCloud
              courses={allActiveCourses}
              allThemes={meta?.themes || []}
              activeTheme={themeFilter}
              activeClassLevel={classFilter}
              variant="compact"
              onSelectTheme={handleSelectThemeFromCloud}
              onSelectKeyword={handleSelectKeywordFromCloud}
              onSelectClassLevel={handleSelectClassFromCloud}
            />
          )}

          <div className={styles.courseList}>
            {loadingList ? (
              <div className={styles.emptyState}>
                <LoaderCircle size={20} className="animate-spin" />
              </div>
            ) : courses.length === 0 ? (
              <div className={styles.emptyState}>
                <p style={{ fontSize: 12.5, margin: 0 }}>
                  {leftView === "trash"
                    ? "Corbeille vide."
                    : themeFilter !== "Tous" || classFilter
                      ? "Aucun cours pour ce filtre."
                      : "Aucun cours pour le moment."}
                </p>
                {(themeFilter !== "Tous" || classFilter) && (
                  <button
                    type="button"
                    className={styles.pill}
                    onClick={() => {
                      setThemeFilter("Tous");
                      setClassFilter("");
                    }}
                  >
                    Réinitialiser les filtres
                  </button>
                )}
              </div>
            ) : (
              courses.map((c) => {
                const tone = getThemeTone(c.theme);
                return (
                  <button
                    key={c.id}
                    type="button"
                    className={[
                      styles.courseItem,
                      BORDER_TONE_CLASS[tone],
                      selectedId === c.id && !showCreate ? styles.courseItemActive : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    onClick={() => {
                      setShowCreate(false);
                      setLeftView(c.is_deleted ? "trash" : "courses");
                      setSelectedId(c.id);
                      void loadDetail(c.id);
                    }}
                  >
                    <div className={styles.courseItemTitle}>{c.title}</div>
                    <div className={styles.courseItemMeta}>
                      <span className={`${styles.badge} ${BADGE_TONE_CLASS[tone]}`}>{c.theme}</span>
                      {c.class_level && <span>{c.class_level}</span>}
                      <span>
                        <Calendar size={10} style={{ display: "inline", marginRight: 2 }} />
                        {new Date(c.created_at).toLocaleDateString("fr-FR")}
                      </span>
                      {c.docs_count > 0 && <span>{c.docs_count} doc(s)</span>}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Zone principale */}
        <section className={styles.main}>
          {error && (
            <div style={{ padding: "12px 24px 0" }}>
              <div className={styles.errorBanner}>
                <span>{error}</span>
                <button type="button" className={styles.btn} onClick={() => setError(null)}>
                  Fermer
                </button>
              </div>
            </div>
          )}

          {/* Vue Création « 1 seul geste Zéro Jargon » pour ado */}
          {showCreate ? (
            <div className={styles.workspace}>
              <div className={styles.card} style={{ maxWidth: 820, margin: "0 auto" }}>
                <div className={styles.cardHeader}>
                  <div>
                    <h3 className={styles.cardTitle}>Nouveau cours en 1 clic</h3>
                    <div style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 2 }}>
                      Le titre, la matière, les mots-clés, les 5 premières Cartes 3D et les Fiches Bristol se génèrent tout seuls !
                    </div>
                  </div>
                  {conversationId && (
                    <button
                      type="button"
                      className={`${styles.pill} ${createMode === "conversation" ? styles.pillActive : ""}`}
                      onClick={() => setCreateMode(createMode === "conversation" ? "upload" : "conversation")}
                    >
                      <MessageSquare size={12} /> Depuis la discussion actuelle
                    </button>
                  )}
                </div>

                <div style={{ display: "grid", gap: 12 }}>
                  {/* 1. Zone de dépôt de photo/PDF */}
                  <label className={styles.dropZoneAdo}>
                    <Upload size={22} color="var(--primary)" />
                    <strong style={{ fontSize: 14 }}>
                      {newFiles.length > 0
                        ? `${newFiles.length} fichier(s) sélectionné(s) : ${newFiles.map((f) => f.name).join(", ")}`
                        : "1. Dépose une photo de ton cahier, ton PDF ou un document (optionnel)"}
                    </strong>
                    <span style={{ fontSize: 12, color: "var(--muted)" }}>
                      Lecture OCR automatique + sauvegarde anti-perte en base de données
                    </span>
                    <input
                      type="file"
                      multiple
                      hidden
                      accept=".pdf,.png,.jpg,.jpeg,.webp,.docx,.md,.txt,.csv"
                      onChange={(e) => setNewFiles(Array.from(e.target.files || []))}
                    />
                  </label>

                  {/* 2. Sujet ou texte collé */}
                  <textarea
                    className={styles.textarea}
                    rows={4}
                    placeholder="2. Ou tape simplement le sujet à réviser / colle ton cours ici (ex : Les vecteurs en seconde, La crise de 1929, Le théorème de Thalès...)"
                    value={newText}
                    onChange={(e) => setNewText(e.target.value)}
                  />

                  {/* 3. Choix rapide de la classe en 1 clic */}
                  <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                    <span style={{ fontSize: 12, fontWeight: 600, color: "var(--muted)" }}>Ta classe :</span>
                    {["Collège", "Seconde", "Première", "Terminale", "Supérieur"].map((lvl) => (
                      <button
                        key={lvl}
                        type="button"
                        className={`${styles.pill} ${newClassLevel === lvl ? styles.pillActive : ""}`}
                        onClick={() => setNewClassLevel(lvl)}
                      >
                        {lvl}
                      </button>
                    ))}
                    <input
                      className={styles.input}
                      style={{ width: 130, padding: "4px 8px", fontSize: 12 }}
                      placeholder="Autre classe..."
                      value={newClassLevel}
                      onChange={(e) => setNewClassLevel(e.target.value)}
                    />
                  </div>

                  {/* Options avancées repliées par défaut */}
                  <div>
                    <button
                      type="button"
                      className={styles.pill}
                      onClick={() => setShowAdvancedCreate((v) => !v)}
                    >
                      <Settings2 size={12} /> {showAdvancedCreate ? "Masquer les options avancées" : "Options avancées (Titre, Matière, OCR, Modèle IA)"}
                    </button>

                    {showAdvancedCreate && (
                      <div style={{ display: "grid", gap: 8, marginTop: 10, padding: 12, borderRadius: 10, background: "var(--bg-canvas, var(--bg))", border: "1px solid var(--border-subtle, var(--line))" }}>
                        <input
                          className={styles.input}
                          placeholder="Titre personnalisé (sinon généré automatiquement)"
                          value={newTitle}
                          onChange={(e) => setNewTitle(e.target.value)}
                        />
                        <div className={styles.filterRow}>
                          <select className={styles.select} value={newTheme} onChange={(e) => setNewTheme(e.target.value)}>
                            <option value="">Matière automatique (IA)</option>
                            {(meta?.themes || []).map((t) => (
                              <option key={t} value={t}>
                                {t}
                              </option>
                            ))}
                          </select>
                          <select
                            className={styles.select}
                            value={newFidelity}
                            onChange={(e) => setNewFidelity(e.target.value as "faithful" | "enriched")}
                          >
                            <option value="faithful">Fidèle au document uploadé</option>
                            <option value="enriched">Cours enrichi &amp; approfondi</option>
                          </select>
                        </div>
                        <div className={styles.filterRow}>
                          <select
                            className={styles.select}
                            value={newOcrMode}
                            onChange={(e) => setNewOcrMode(e.target.value as "auto" | "mistral" | "google_vertex")}
                          >
                            <option value="auto">OCR Auto (Mistral PDF · Vertex Images)</option>
                            <option value="mistral">Mistral OCR</option>
                            <option value="google_vertex">Google Vertex Vision</option>
                          </select>
                          <select
                            className={styles.select}
                            value={newModelOverride}
                            onChange={(e) => setNewModelOverride(e.target.value)}
                          >
                            {(meta?.vertex_models || [{ id: "", label: "Auto (Vertex intelligent)", profile: "auto" }]).map((m) => (
                              <option key={m.id || "auto"} value={m.id}>
                                {m.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    )}
                  </div>

                  <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                    <button
                      type="button"
                      className={`${styles.btn} ${styles.btnPrimary}`}
                      disabled={creating}
                      onClick={() => void handleCreateCourse()}
                    >
                      {creating ? <LoaderCircle size={15} className="animate-spin" /> : <Sparkles size={15} />}
                      {creating ? "Création express en cours..." : "Lancer mon cours & mes fiches"}
                    </button>
                    <button type="button" className={styles.btn} onClick={() => setShowCreate(false)}>
                      Annuler
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ) : leftView === "srs" ? (
            /* Vue SM-2 : À réviser aujourd'hui */
            <div className={styles.workspace}>
              <div className={styles.card} style={{ maxWidth: 820, margin: "0 auto" }}>
                <h3 className={styles.cardTitle} style={{ marginBottom: 8 }}>
                  Répétition espacée (SM-2) — À réviser aujourd&apos;hui ({dueCards.length})
                </h3>
                {dueCards.length === 0 ? (
                  <p style={{ color: "var(--muted)" }}>Bravo, aucune carte en retard aujourd&apos;hui !</p>
                ) : (
                  <div>
                    <div className={styles.badge} style={{ marginBottom: 10 }}>
                      {dueCards[0].course_title} · Intervalle actuel : {dueCards[0].interval_days} j
                    </div>
                    <button
                      type="button"
                      onClick={() => setSrsFlipped((f) => !f)}
                      style={{
                        width: "100%",
                        minHeight: 160,
                        padding: 24,
                        borderRadius: 12,
                        border: "1px solid var(--border-subtle, var(--line))",
                        background: "var(--bg-canvas, var(--bg))",
                        textAlign: "center",
                      }}
                    >
                      <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 6 }}>
                        {srsFlipped ? "Réponse" : "Question · Cliquer pour révéler"}
                      </div>
                      <strong style={{ fontSize: 16 }}>
                        <MathMarkdown content={srsFlipped ? dueCards[0].back : dueCards[0].front} />
                      </strong>
                    </button>
                    {srsFlipped && (
                      <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
                        {[
                          { q: 1, label: "Oublié (demain)" },
                          { q: 3, label: "Difficile" },
                          { q: 4, label: "Bien" },
                          { q: 5, label: "Facile" },
                        ].map((opt) => (
                          <button
                            key={opt.q}
                            type="button"
                            className={`${styles.btn} ${opt.q >= 4 ? styles.btnPrimary : ""}`}
                            onClick={async () => {
                              await reviewSrsCard(dueCards[0].id, opt.q);
                              await loadDueSrs();
                            }}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          ) : leftView === "search" ? (
            /* Vue Recherche Transversale multi-cours + Nuage de mots-clés */
            <div className={styles.workspace}>
              <div className={styles.cockpitWrap}>
                <CourseThemeCloud
                  courses={allActiveCourses}
                  allThemes={meta?.themes || []}
                  activeTheme={themeFilter}
                  activeClassLevel={classFilter}
                  variant="hero"
                  onSelectTheme={handleSelectThemeFromCloud}
                  onSelectKeyword={handleSelectKeywordFromCloud}
                  onSelectClassLevel={handleSelectClassFromCloud}
                />

                <div className={styles.card}>
                  <h3 className={styles.cardTitle} style={{ marginBottom: 8 }}>
                    Recherche transversale &amp; Révision multi-cours
                  </h3>
                  <p style={{ fontSize: 13, color: "var(--muted)", marginTop: 0 }}>
                    Ex. « la crise de 29 » : cherche dans tous vos cours, textes OCR et commentaires, puis lancez une session de révision sur l&apos;ensemble.
                  </p>
                  <div style={{ display: "flex", gap: 8 }}>
                    <input
                      className={styles.input}
                      placeholder="Sujet à réviser dans toute votre bibliothèque..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void runSearch(searchQuery);
                      }}
                    />
                    <button
                      type="button"
                      className={`${styles.btn} ${styles.btnPrimary}`}
                      disabled={searching}
                      onClick={() => void runSearch(searchQuery)}
                    >
                      {searching ? <LoaderCircle size={15} className="animate-spin" /> : <Search size={15} />}
                      Chercher
                    </button>
                  </div>

                  {searchResults.length > 0 && (
                    <div style={{ marginTop: 14 }}>
                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 12 }}>
                        <span className={styles.badge}>{selectedCrossIds.length} cours sélectionnés</span>
                        <select
                          className={styles.select}
                          style={{ width: "auto" }}
                          value={crossKind}
                          onChange={(e) => setCrossKind(e.target.value)}
                        >
                          <option value="quiz">Quiz transversal</option>
                          <option value="flashcards">Flashcards transversales</option>
                          <option value="mindmap">Mind Map transversale</option>
                          <option value="cheatsheet">Fiche synthèse transversale</option>
                          <option value="erroneous_text">Texte erroné transversal</option>
                        </select>
                        <button
                          type="button"
                          className={`${styles.btn} ${styles.btnPrimary}`}
                          disabled={selectedCrossIds.length === 0 || searching}
                          onClick={() => void handleCrossRevision()}
                        >
                          <Sparkles size={14} /> Lancer session transversale
                        </button>
                      </div>

                      {searchResults.map((r) => (
                        <label
                          key={r.course_id}
                          style={{
                            display: "flex",
                            gap: 10,
                            padding: 10,
                            borderRadius: 10,
                            border: "1px solid var(--border-subtle, var(--line))",
                            background: "var(--bg-canvas, var(--bg))",
                            marginBottom: 8,
                            cursor: "pointer",
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={selectedCrossIds.includes(r.course_id)}
                            onChange={(e) =>
                              setSelectedCrossIds((prev) =>
                                e.target.checked ? [...prev, r.course_id] : prev.filter((id) => id !== r.course_id),
                              )
                            }
                          />
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                              <strong>{r.title}</strong>
                              <span className={`${styles.badge} ${BADGE_TONE_CLASS[getThemeTone(r.theme)]}`}>{r.theme}</span>
                              {r.class_level && <span className={styles.badge}>{r.class_level}</span>}
                            </div>
                            {r.reason && <div style={{ fontSize: 12, color: "var(--primary)" }}>{r.reason}</div>}
                            {r.snippets[0] && (
                              <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 2 }}>
                                <MathMarkdown inline content={r.snippets[0]} />
                              </div>
                            )}
                          </div>
                        </label>
                      ))}
                    </div>
                  )}

                  {crossResult && (
                    <pre
                      style={{
                        marginTop: 14,
                        padding: 12,
                        borderRadius: 10,
                        background: "var(--bg-canvas, var(--bg))",
                        border: "1px solid var(--border-subtle, var(--line))",
                        overflow: "auto",
                        maxHeight: 360,
                        fontSize: 12,
                      }}
                    >
                      {JSON.stringify(crossResult, null, 2)}
                    </pre>
                  )}
                </div>
              </div>
            </div>
          ) : loadingDetail ? (
            <div className={styles.emptyState}>
              <LoaderCircle size={24} className="animate-spin" />
            </div>
          ) : detail ? (
            <>
              {/* En-tête du cours actif */}
              <div
                style={{
                  padding: "12px 22px",
                  borderBottom: "1px solid var(--border-subtle, var(--line))",
                  background: "var(--bg-surface, var(--sidebar))",
                  display: "flex",
                  justifyContent: "space-between",
                  gap: 12,
                  flexWrap: "wrap",
                  alignItems: "center",
                }}
              >
                <div style={{ minWidth: 0, flex: 1 }}>
                  {editingTitle ? (
                    <div style={{ display: "flex", alignItems: "center", gap: 6, maxWidth: 520 }}>
                      <input
                        className={styles.input}
                        style={{ fontWeight: 700, fontSize: 15, padding: "5px 10px" }}
                        value={titleDraft}
                        onChange={(e) => setTitleDraft(e.target.value)}
                        onKeyDown={async (e) => {
                          if (e.key === "Enter" && titleDraft.trim()) {
                            await updateCourse(detail.course.id, { title: titleDraft.trim() });
                            setEditingTitle(false);
                            await loadDetail(detail.course.id, true);
                            await loadList(leftView, themeFilter, classFilter);
                          } else if (e.key === "Escape") {
                            setEditingTitle(false);
                          }
                        }}
                        aria-label="Renommer le cours"
                      />
                      <button
                        type="button"
                        className={`${styles.btn} ${styles.btnPrimary}`}
                        style={{ minHeight: 32, padding: "4px 10px" }}
                        disabled={!titleDraft.trim()}
                        onClick={async () => {
                          if (!titleDraft.trim()) return;
                          await updateCourse(detail.course.id, { title: titleDraft.trim() });
                          setEditingTitle(false);
                          await loadDetail(detail.course.id, true);
                          await loadList(leftView, themeFilter, classFilter);
                        }}
                      >
                        <Check size={14} /> OK
                      </button>
                      <button
                        type="button"
                        className={styles.btn}
                        style={{ minHeight: 32, padding: "4px 8px" }}
                        aria-label="Annuler le renommage"
                        title="Annuler"
                        onClick={() => setEditingTitle(false)}
                      >
                        <X size={14} />
                      </button>
                    </div>
                  ) : (
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <h3 style={{ margin: 0, fontSize: 16.5, fontWeight: 750 }}>{detail.course.title}</h3>
                      {!detail.course.is_deleted && (
                        <button
                          type="button"
                          className={styles.pill}
                          style={{ padding: "3px 7px" }}
                          title="Renommer le cours"
                          aria-label="Renommer le cours"
                          onClick={() => {
                            setTitleDraft(detail.course.title);
                            setEditingTitle(true);
                          }}
                        >
                          <Pencil size={11} /> Renommer
                        </button>
                      )}
                    </div>
                  )}
                  <div style={{ display: "flex", gap: 6, marginTop: 6, flexWrap: "wrap", alignItems: "center" }}>
                    <select
                      className={styles.select}
                      style={{ width: "auto", padding: "3px 8px", fontSize: 12 }}
                      value={detail.course.theme}
                      onChange={async (e) => {
                        await updateCourse(detail.course.id, { theme: e.target.value });
                        await loadDetail(detail.course.id, true);
                        await loadList(leftView, themeFilter, classFilter);
                      }}
                    >
                      {(meta?.themes || [detail.course.theme]).map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                    <input
                      key={`cls-${detail.course.id}`}
                      className={styles.input}
                      style={{ width: 130, padding: "3px 8px", fontSize: 12 }}
                      placeholder="Classe / Niveau"
                      defaultValue={detail.course.class_level}
                      onBlur={async (e) => {
                        if (e.target.value !== detail.course.class_level) {
                          await updateCourse(detail.course.id, { class_level: e.target.value });
                          await loadList(leftView, themeFilter, classFilter);
                        }
                      }}
                    />
                    <span className={styles.badge}>
                      Créé le {new Date(detail.course.created_at).toLocaleDateString("fr-FR")}
                    </span>
                    {detail.course.auto_model_last && (
                      <span className={styles.modelTagDiscrete} title={detail.course.auto_model_last}>
                        <Sparkles size={10} /> {detail.course.auto_model_last}
                      </span>
                    )}
                    {(detail.course.subthemes || []).map((kw) => (
                      <span key={kw} className={styles.badge} style={{ gap: 4 }}>
                        #{kw}
                        {!detail.course.is_deleted && (
                          <button
                            type="button"
                            aria-label={`Retirer le mot-clé ${kw}`}
                            style={{ background: "transparent", color: "inherit", padding: 0, display: "inline-flex" }}
                            onClick={async () => {
                              const next = (detail.course.subthemes || []).filter((item) => item !== kw);
                              await updateCourse(detail.course.id, { subthemes: next });
                              await loadDetail(detail.course.id, true);
                              await loadList(leftView, themeFilter, classFilter);
                            }}
                          >
                            <X size={10} />
                          </button>
                        )}
                      </span>
                    ))}
                    {!detail.course.is_deleted && (
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                        <input
                          className={styles.input}
                          style={{ width: 120, padding: "2px 8px", fontSize: 11.5 }}
                          placeholder="+ mot-clé..."
                          value={keywordDraft}
                          onChange={(e) => setKeywordDraft(e.target.value)}
                          onKeyDown={async (e) => {
                            if (e.key === "Enter" && keywordDraft.trim()) {
                              const clean = keywordDraft.trim().replace(/^#+/, "");
                              const prev = detail.course.subthemes || [];
                              if (clean && !prev.some((k) => k.toLowerCase() === clean.toLowerCase())) {
                                await updateCourse(detail.course.id, { subthemes: [...prev, clean] });
                                setKeywordDraft("");
                                await loadDetail(detail.course.id, true);
                                await loadList(leftView, themeFilter, classFilter);
                              }
                            }
                          }}
                          aria-label="Ajouter un mot-clé"
                        />
                        <button
                          type="button"
                          className={styles.pill}
                          style={{ padding: "3px 6px" }}
                          aria-label="Valider le mot-clé"
                          disabled={!keywordDraft.trim()}
                          onClick={async () => {
                            const clean = keywordDraft.trim().replace(/^#+/, "");
                            const prev = detail.course.subthemes || [];
                            if (clean && !prev.some((k) => k.toLowerCase() === clean.toLowerCase())) {
                              await updateCourse(detail.course.id, { subthemes: [...prev, clean] });
                              setKeywordDraft("");
                              await loadDetail(detail.course.id, true);
                              await loadList(leftView, themeFilter, classFilter);
                            }
                          }}
                        >
                          <Plus size={11} />
                        </button>
                      </span>
                    )}
                  </div>
                </div>

                <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                  {(() => {
                    const artCount = detail.artifacts.length;
                    const tutorMsgs = detail.tutor_threads.reduce((acc, t) => acc + (t.messages?.length || 0), 0);
                    const scored = detail.artifacts.filter((a) => typeof a.score_pct === "number");
                    const avgScore =
                      scored.length > 0
                        ? scored.reduce((acc, a) => acc + Number(a.score_pct || 0), 0) / scored.length
                        : 0;
                    const masteryPct = Math.min(
                      100,
                      Math.round(
                        Math.min(40, artCount * 12) +
                          Math.min(20, tutorMsgs * 4) +
                          (scored.length > 0 ? avgScore * 0.4 : artCount > 0 ? 15 : 5),
                      ),
                    );
                    const totalXp = artCount * 25 + tutorMsgs * 10 + Math.round(avgScore);
                    return (
                      <>
                        <span className={styles.masteryPill} title="Niveau de maîtrise du cours">
                          <span>Maîtrise {masteryPct}%</span>
                          <span className={styles.masteryMiniBar}>
                            <span className={styles.masteryMiniFill} style={{ width: `${masteryPct}%` }} />
                          </span>
                        </span>
                        <span className={styles.xpBadge} title="Points d'expérience cumulés sur ce cours">
                          <Trophy size={12} /> {totalXp} XP
                        </span>
                      </>
                    );
                  })()}
                  <select
                    className={styles.select}
                    style={{ width: "auto", padding: "4px 8px", fontSize: 12 }}
                    value={detail.course.vertex_model_override}
                    onChange={async (e) => {
                      await updateCourse(detail.course.id, { vertex_model_override: e.target.value });
                      await loadDetail(detail.course.id, true);
                    }}
                    aria-label="Surcharge modèle Google Vertex"
                  >
                    {(meta?.vertex_models || [{ id: "", label: "Auto (Vertex)", profile: "auto" }]).map((m) => (
                      <option key={m.id || "auto"} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>

                  {detail.course.is_deleted ? (
                    <>
                      <button
                        type="button"
                        className={`${styles.btn} ${styles.btnPrimary}`}
                        onClick={async () => {
                          try {
                            await restoreCourse(detail.course.id);
                            setLeftView("courses");
                            await loadList("courses", themeFilter, classFilter);
                            await loadDetail(detail.course.id);
                          } catch (err) {
                            setError(err instanceof Error ? err.message : "Échec de la restauration du cours.");
                          }
                        }}
                      >
                        <RotateCcw size={14} /> Restaurer
                      </button>
                      <button
                        type="button"
                        className={`${styles.btn} ${styles.btnDanger}`}
                        style={{ marginLeft: 10 }}
                        onClick={() => {
                          const targetCourse = detail.course;
                          setConfirmSpec({
                            mode: "confirm",
                            title: "Supprimer définitivement le cours",
                            description: `Supprimer définitivement « ${targetCourse.title} » et toutes ses activités ? Cette action est irréversible.`,
                            confirmLabel: "Supprimer définitivement",
                            cancelLabel: "Conserver dans la corbeille",
                            danger: true,
                            onConfirm: async () => {
                              try {
                                await deleteCourse(targetCourse.id, true);
                                setDetail(null);
                                setSelectedId(null);
                                await loadList("trash", themeFilter, classFilter);
                              } catch (err) {
                                setError(err instanceof Error ? err.message : "Échec de la suppression définitive.");
                              }
                            },
                          });
                        }}
                      >
                        <Trash2 size={14} /> Supprimer définitivement
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className={styles.btn}
                        onClick={async () => {
                          try {
                            await deleteCourse(detail.course.id, false);
                            setDetail(null);
                            setSelectedId(null);
                            await loadList(leftView, themeFilter, classFilter);
                          } catch (err) {
                            setError(err instanceof Error ? err.message : "Impossible de placer le cours dans la corbeille.");
                          }
                        }}
                      >
                        <Archive size={14} /> Mettre à la corbeille
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* Onglets du cours (tous montés en mémoire via hidden pour ne jamais interrompre une génération) */}
              <div className={styles.tabsBar}>
                <button
                  type="button"
                  className={`${styles.tabBtn} ${courseTab === "notebook" ? styles.tabBtnActive : ""}`}
                  onClick={() => setCourseTab("notebook")}
                >
                  <BookOpen size={14} /> Cahier &amp; Docs ({detail.documents.filter((d) => !d.is_deleted).length})
                </button>
                <button
                  type="button"
                  className={`${styles.tabBtn} ${courseTab === "recite" ? styles.tabBtnActive : ""}`}
                  onClick={() => setCourseTab("recite")}
                >
                  {pendingReciteCount > 0 ? (
                    <LoaderCircle size={13} className={`animate-spin ${styles.tabPendingDot}`} />
                  ) : (
                    <Repeat2 size={14} />
                  )}
                  Réciter
                </button>
                <button
                  type="button"
                  className={`${styles.tabBtn} ${courseTab === "activities" ? styles.tabBtnActive : ""}`}
                  onClick={() => setCourseTab("activities")}
                >
                  {pendingActivitiesCount > 0 ? (
                    <LoaderCircle size={13} className={`animate-spin ${styles.tabPendingDot}`} />
                  ) : (
                    <Layers size={14} />
                  )}
                  Activités, Mind Map, Page Blanche &amp; Podcast
                </button>
                <button
                  type="button"
                  className={`${styles.tabBtn} ${courseTab === "tutors" ? styles.tabBtnActive : ""}`}
                  onClick={() => setCourseTab("tutors")}
                >
                  {pendingTutorsCount > 0 ? (
                    <LoaderCircle size={13} className={`animate-spin ${styles.tabPendingDot}`} />
                  ) : (
                    <MessageSquare size={14} />
                  )}
                  5 Profs IA
                </button>
                <button
                  type="button"
                  className={`${styles.tabBtn} ${courseTab === "exports" ? styles.tabBtnActive : ""}`}
                  onClick={() => setCourseTab("exports")}
                >
                  {pendingExportsCount > 0 ? (
                    <LoaderCircle size={13} className={`animate-spin ${styles.tabPendingDot}`} />
                  ) : (
                    <FileCode2 size={14} />
                  )}
                  Slides &amp; Super HTML
                </button>
              </div>

              <div className={styles.workspace}>
                <div hidden={courseTab !== "notebook"}>
                  <CourseNotebookEditor
                    key={detail.course.id}
                    course={detail.course}
                    documents={detail.documents}
                    onUpdated={async () => {
                      await loadDetail(detail.course.id, true);
                      await loadList(leftView, themeFilter, classFilter);
                    }}
                  />
                </div>
                <div hidden={courseTab !== "recite"}>
                  <CourseRecitePanel
                    key={detail.course.id}
                    course={detail.course}
                    thread={detail.tutor_threads.find((t) => t.persona === "reciter") || null}
                    difficultyLevels={meta?.recite_difficulty_levels}
                    strictnessLevels={meta?.recite_strictness_levels}
                    overrideModel={detail.course.vertex_model_override}
                    sttEnabled={sttEnabled}
                    onPendingChange={setPendingReciteCount}
                    onUpdated={() => loadDetail(detail.course.id, true)}
                  />
                </div>
                <div hidden={courseTab !== "activities"}>
                  <CourseActivitiesPanel
                    key={detail.course.id}
                    course={detail.course}
                    artifacts={detail.artifacts}
                    overrideModel={detail.course.vertex_model_override}
                    sttEnabled={sttEnabled}
                    onPendingChange={setPendingActivitiesCount}
                    onUpdated={async () => {
                      await loadDetail(detail.course.id, true);
                      await loadDueSrs();
                    }}
                  />
                </div>
                <div hidden={courseTab !== "tutors"}>
                  <CourseTutorsPanel
                    key={detail.course.id}
                    course={detail.course}
                    personas={meta?.tutor_personas || []}
                    threads={detail.tutor_threads}
                    overrideModel={detail.course.vertex_model_override}
                    sttEnabled={sttEnabled}
                    onPendingChange={setPendingTutorsCount}
                    onUpdated={() => loadDetail(detail.course.id, true)}
                  />
                </div>
                <div hidden={courseTab !== "exports"}>
                  <CourseExportsPanel
                    key={detail.course.id}
                    course={detail.course}
                    artifacts={detail.artifacts}
                    onPendingChange={setPendingExportsCount}
                    onUpdated={() => loadDetail(detail.course.id, true)}
                    onOpenPresentation={onOpenPresentation}
                  />
                </div>
              </div>
            </>
          ) : (
            /* Cockpit d'accueil « Flash & Classe » + Nuage de Mots-Clés Panoramique */
            <div className={styles.workspace}>
              <div className={styles.cockpitWrap}>
                <div className={styles.cockpitHero}>
                  <div>
                    <div className={styles.cockpitEyebrow}>
                      <Sparkles size={13} /> Espace d&apos;apprentissage unifié
                    </div>
                    <h1 className={styles.cockpitTitle}>Votre bibliothèque de cours &amp; révisions</h1>
                    <p className={styles.cockpitDesc}>
                      Importez vos PDF, photos ou notes (archivés en BDD anti-perte), explorez vos matières par le nuage de mots-clés et entraînez-vous avec les 5 Profs IA, la Page Blanche, la Mind Map et SM-2.
                    </p>
                  </div>
                  <div className={styles.cockpitQuickActions}>
                    <button
                      type="button"
                      className={`${styles.btn} ${styles.btnPrimary}`}
                      onClick={() => {
                        setCreateMode("upload");
                        setShowCreate(true);
                      }}
                    >
                      <Upload size={15} /> Importer doc / OCR
                    </button>
                    <button
                      type="button"
                      className={styles.btn}
                      onClick={() => {
                        setCreateMode("topic");
                        setShowCreate(true);
                      }}
                    >
                      <Sparkles size={15} /> Cours depuis un sujet
                    </button>
                    <button
                      type="button"
                      className={styles.btn}
                      onClick={() => setLeftView("search")}
                    >
                      <Search size={15} /> Recherche transversale
                    </button>
                  </div>
                </div>

                {/* 4 KPI rapides */}
                <div className={styles.kpiGrid}>
                  <button
                    type="button"
                    className={styles.kpiCard}
                    onClick={() => {
                      setLeftView("courses");
                      setThemeFilter("Tous");
                      setClassFilter("");
                    }}
                  >
                    <span className={styles.kpiLabel}>
                      <BookOpen size={13} /> Cours archivés
                    </span>
                    <span className={styles.kpiValue}>{kpis.totalCourses}</span>
                    <span className={styles.kpiHint}>Tous thèmes confondus</span>
                  </button>
                  <button type="button" className={styles.kpiCard} onClick={() => setLeftView("srs")}>
                    <span className={styles.kpiLabel}>
                      <Layers size={13} /> À réviser aujourd&apos;hui
                    </span>
                    <span className={styles.kpiValue}>{kpis.dueSrs}</span>
                    <span className={styles.kpiHint}>Répétition espacée SM-2</span>
                  </button>
                  <div className={styles.kpiCard}>
                    <span className={styles.kpiLabel}>
                      <Database size={13} /> Documents en BDD
                    </span>
                    <span className={styles.kpiValue}>{kpis.totalDocs}</span>
                    <span className={styles.kpiHint}>Binaires SHA-256 anti-perte</span>
                  </div>
                  <div className={styles.kpiCard}>
                    <span className={styles.kpiLabel}>
                      <Tag size={13} /> Thèmes couverts
                    </span>
                    <span className={styles.kpiValue}>{kpis.activeThemes}</span>
                    <span className={styles.kpiHint}>Sur {(meta?.themes || []).length || 18} disciplines</span>
                  </div>
                </div>

                {/* Nuage de mots-clés panoramique */}
                <CourseThemeCloud
                  courses={allActiveCourses}
                  allThemes={meta?.themes || []}
                  activeTheme={themeFilter}
                  activeClassLevel={classFilter}
                  variant="hero"
                  onSelectTheme={handleSelectThemeFromCloud}
                  onSelectKeyword={handleSelectKeywordFromCloud}
                  onSelectClassLevel={handleSelectClassFromCloud}
                />
              </div>
            </div>
          )}
        </section>
      </div>
      <BrainInlineDialog spec={confirmSpec} onClose={() => setConfirmSpec(null)} />
    </div>
  );

  if (standalone) return content;
  return (
    <div
      className={styles.backdrop}
      data-studio-backdrop-fullscreen={backdropFsAttr}
      role="dialog"
      aria-modal="true"
      aria-label="Studio Cours & Révision"
    >
      {content}
    </div>
  );
}
