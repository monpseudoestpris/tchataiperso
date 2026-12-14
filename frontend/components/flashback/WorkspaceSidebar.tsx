"use client";

import React, { useMemo, useState } from "react";
import {
  Award,
  BookOpen,
  Compass,
  GitBranch,
  Headphones,
  Layers,
  LayoutGrid,
  Lock,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Tag,
  Trash2,
  Wand2,
  X,
} from "lucide-react";
import { filterAndSortThemesForSidebar } from "@/lib/flashback/courseCatalog";
import type { CourseRecord, SubjectRecord, ThemeRecord } from "@/lib/flashback/localFirstStore";
import { FlashbackThemeCloud } from "./FlashbackThemeCloud";
import type { TargetWorkspaceModule } from "./ThemeExplorerModal";
import styles from "./StudioShell.module.css";
import sStyles from "./WorkspaceSidebar.module.css";

export interface WorkspaceSidebarProps {
  collapsed: boolean;
  activeTab: "subjects" | "themes";
  subjects: SubjectRecord[];
  themes: ThemeRecord[];
  courses: CourseRecord[];
  subjectCourseCounts: ReadonlyMap<string, number>;
  totalCoursesCount: number;
  totalThemesCount: number;
  activeSubjectId: string | null;
  isAllCoursesActive: boolean;
  selectedThemeId: string | null;
  activeTheme: ThemeRecord | null;
  activeModule: TargetWorkspaceModule;
  isCourseViewOpen: boolean;
  magicImportBusy: boolean;
  quickAutoImportOpen: boolean;
  onToggleCollapsed: () => void;
  onChangeTab: (tab: "subjects" | "themes") => void;
  onOpenThemesSidebar: () => void;
  onOpenQuickImport: () => void;
  onOpenCourseBuilder: () => void;
  onOpenThemeExplorer: () => void;
  onSelectAllCourses: () => void;
  onSelectSubject: (subjectId: string) => void;
  onSelectTheme: (theme: ThemeRecord) => void;
  onEditTheme: (theme: ThemeRecord) => void;
  onCreateSubject: () => void;
  onCreateTheme: () => void;
  onRequestDeleteSubject: (subject: SubjectRecord) => void;
  onSelectModule: (module: TargetWorkspaceModule) => void;
}

export function WorkspaceSidebar({
  collapsed,
  activeTab,
  subjects,
  themes,
  courses,
  subjectCourseCounts,
  totalCoursesCount,
  totalThemesCount,
  activeSubjectId,
  isAllCoursesActive,
  selectedThemeId,
  activeTheme,
  activeModule,
  isCourseViewOpen,
  magicImportBusy,
  quickAutoImportOpen,
  onToggleCollapsed,
  onChangeTab,
  onOpenThemesSidebar,
  onOpenQuickImport,
  onOpenCourseBuilder,
  onOpenThemeExplorer,
  onSelectAllCourses,
  onSelectSubject,
  onSelectTheme,
  onEditTheme,
  onCreateSubject,
  onCreateTheme,
  onRequestDeleteSubject,
  onSelectModule,
}: WorkspaceSidebarProps) {
  const [themeQuery, setThemeQuery] = useState("");
  const [themeSubjectFilter, setThemeSubjectFilter] = useState("");
  const [sidebarThemesView, setSidebarThemesView] = useState<"cloud" | "list">("cloud");

  const themesById = useMemo(
    () => new Map(themes.map((th) => [th.id, th])),
    [themes],
  );

  const subjectsById = useMemo(
    () => new Map(subjects.map((subj) => [subj.id, subj])),
    [subjects],
  );

  const effectiveSubjectFilter =
    themeSubjectFilter && subjectsById.has(themeSubjectFilter) ? themeSubjectFilter : "";

  const filteredThemes = useMemo(
    () =>
      filterAndSortThemesForSidebar(themes, subjectsById, courses, {
        subjectId: effectiveSubjectFilter || null,
        query: themeQuery,
      }),
    [themes, subjectsById, courses, effectiveSubjectFilter, themeQuery],
  );

  if (collapsed) {
    return (
      <aside
        id="workspace-sidebar"
        className={`${styles.sidebar} ${styles.sidebarRail}`}
        aria-label="Navigation principale"
      >
        <div className={sStyles.railWrap}>
          <button
            type="button"
            className={styles.railIconBtn}
            onClick={onToggleCollapsed}
            title="Déplier la barre des matières"
            aria-label="Déplier la barre des matières"
          >
            <PanelLeftOpen size={18} />
          </button>
          <button
            type="button"
            className={`${styles.railIconBtn} ${isAllCoursesActive ? styles.railIconBtnActive : ""}`}
            onClick={onSelectAllCourses}
            title={`Tous les cours (${totalCoursesCount})`}
            aria-label="Tous les cours"
          >
            <LayoutGrid size={17} />
          </button>
          <button
            type="button"
            className={styles.railIconBtn}
            onClick={onOpenThemesSidebar}
            title={`Afficher la barre latérale avec tous les thèmes (${totalThemesCount})`}
            aria-label="Afficher tous les thèmes"
          >
            <Tag size={17} />
          </button>
          <button
            type="button"
            className={styles.railIconBtn}
            onClick={onOpenThemeExplorer}
            title="Recherche rapide & Nuage de thèmes (Ctrl+K)"
            aria-label="Ouvrir la recherche rapide et le nuage de thèmes"
          >
            <Search size={17} />
          </button>
          <button
            type="button"
            className={styles.railIconBtn}
            onClick={onOpenQuickImport}
            aria-haspopup="dialog"
            aria-expanded={quickAutoImportOpen}
            title="Import Magique (Auto-classement)"
            aria-label="Import Magique"
          >
            <Sparkles size={17} />
            {magicImportBusy && (
              <span className={styles.livePulseDot} aria-label="Import magique en cours" />
            )}
          </button>

          {activeTheme && isCourseViewOpen && (
            <>
              <div className={sStyles.railDivider} aria-hidden="true" />
              <button
                type="button"
                className={`${styles.railIconBtn} ${activeModule === "courses" ? styles.railIconBtnActive : ""}`}
                onClick={() => onSelectModule("courses")}
                title="1. Cours & Triple Vue"
                aria-label="Cours"
              >
                <BookOpen size={17} />
              </button>
              <button
                type="button"
                className={`${styles.railIconBtn} ${activeModule === "chats" ? styles.railIconBtnActive : ""}`}
                onClick={() => onSelectModule("chats")}
                title="2. Chats Personas"
                aria-label="Chats"
              >
                <MessageSquare size={17} />
              </button>
              <button
                type="button"
                className={`${styles.railIconBtn} ${activeModule === "workshops" ? styles.railIconBtnActive : ""}`}
                onClick={() => onSelectModule("workshops")}
                title="3. Ateliers & FSRS"
                aria-label="Ateliers et FSRS"
              >
                <Layers size={17} />
              </button>
              <button
                type="button"
                className={`${styles.railIconBtn} ${activeModule === "mindmap" ? styles.railIconBtnActive : ""}`}
                onClick={() => onSelectModule("mindmap")}
                title="4. Mindmap interactive"
                aria-label="Mindmap"
              >
                <GitBranch size={17} />
              </button>
              <button
                type="button"
                className={`${styles.railIconBtn} ${activeModule === "studio" ? styles.railIconBtnActive : ""}`}
                onClick={() => onSelectModule("studio")}
                title="5. Podcast & Slides"
                aria-label="Podcast et Slides"
              >
                <Headphones size={17} />
              </button>
              <button
                type="button"
                className={`${styles.railIconBtn} ${activeModule === "mastery" ? styles.railIconBtnActive : ""}`}
                onClick={() => onSelectModule("mastery")}
                title="6. Pilotage"
                aria-label="Pilotage"
              >
                <Award size={17} />
              </button>
            </>
          )}
        </div>
      </aside>
    );
  }

  return (
    <aside id="workspace-sidebar" className={styles.sidebar} aria-label="Navigation des matières et thèmes">
      <div className={sStyles.topActions}>
        <div className={sStyles.topActionRow}>
          <button
            type="button"
            className={styles.btnPrimary}
            style={{ flex: 1, padding: "0.48rem 0.7rem", fontSize: "0.82rem" }}
            onClick={onOpenQuickImport}
            aria-haspopup="dialog"
            aria-expanded={quickAutoImportOpen}
          >
            <Sparkles size={14} strokeWidth={1.85} aria-hidden="true" />
            Import Magique
            {magicImportBusy && (
              <span className={styles.livePulseDot} aria-label="Import magique en cours" />
            )}
          </button>
          <button
            type="button"
            className={styles.btnGhost}
            style={{ padding: "0.42rem" }}
            onClick={onToggleCollapsed}
            title="Replier la barre latérale"
            aria-label="Replier la barre latérale"
          >
            <PanelLeftClose size={16} />
          </button>
        </div>

        <button
          type="button"
          className={styles.btnSecondary}
          style={{ width: "100%", padding: "0.45rem 0.75rem", fontSize: "0.82rem" }}
          onClick={onOpenCourseBuilder}
        >
          <Wand2 size={14} strokeWidth={1.8} aria-hidden="true" />
          Créer un cours de zéro
        </button>

        <button
          type="button"
          className={sStyles.searchTrigger}
          onClick={onOpenThemeExplorer}
          title="Rechercher un cours, un thème ou une matière (Ctrl+K)"
        >
          <span className={sStyles.searchTriggerLeft}>
            <Search size={14} strokeWidth={1.85} aria-hidden="true" />
            <span>Rechercher…</span>
          </span>
          <kbd className={sStyles.kbdHint}>Ctrl K</kbd>
        </button>
      </div>

      <div className={sStyles.navGroup}>
        <button
          type="button"
          className={`${sStyles.allCoursesBtn} ${isAllCoursesActive ? sStyles.allCoursesBtnActive : ""}`}
          onClick={onSelectAllCourses}
        >
          <span className={sStyles.allCoursesLeft}>
            <LayoutGrid size={15} strokeWidth={1.85} aria-hidden="true" />
            <span>Tous les cours</span>
          </span>
          <span className={sStyles.countBadge}>{totalCoursesCount}</span>
        </button>
      </div>

      <div className={sStyles.tabSwitch} role="tablist" aria-label="Navigation matières et thèmes">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "subjects"}
          className={`${sStyles.tabSwitchBtn} ${activeTab === "subjects" ? sStyles.tabSwitchBtnActive : ""}`}
          onClick={() => onChangeTab("subjects")}
        >
          <span>Matières</span>
          <span className={sStyles.countBadge}>{subjects.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "themes"}
          className={`${sStyles.tabSwitchBtn} ${activeTab === "themes" ? sStyles.tabSwitchBtnActive : ""}`}
          onClick={() => onChangeTab("themes")}
        >
          <span>Thèmes</span>
          <span className={sStyles.countBadge}>{themes.length}</span>
        </button>
      </div>

      {activeTab === "subjects" ? (
        <div className={sStyles.navGroup} style={{ flex: 1 }}>
          <div className={styles.sectionHeader}>
            <h2 className={styles.sectionHeading}>Matières</h2>
            <button
              type="button"
              className={styles.btnGhost}
              style={{ padding: "0.28rem 0.5rem", fontSize: "0.78rem" }}
              onClick={onCreateSubject}
              title="Créer une nouvelle matière"
            >
              <Plus size={14} strokeWidth={1.85} aria-hidden="true" />
              Ajouter
            </button>
          </div>

          {subjects.length === 0 ? (
            <p className={sStyles.emptyHint}>
              Importe un document ou crée ta première matière pour classer tes cours.
            </p>
          ) : (
            <ul className={sStyles.subjectsScroll}>
              {subjects.map((subj) => {
                const isSelected = !isAllCoursesActive && activeSubjectId === subj.id;
                const courseCount = subjectCourseCounts.get(subj.id) ?? 0;
                return (
                  <li key={subj.id} className={sStyles.subjectRow}>
                    <button
                      type="button"
                      data-color={subj.color_token}
                      className={`${styles.subjectPill} ${isSelected ? styles.subjectPillActive : ""}`}
                      style={{ flex: 1, minWidth: 0, padding: "0.56rem 0.78rem" }}
                      onClick={() => onSelectSubject(subj.id)}
                    >
                      <span className={styles.truncateLabel}>{subj.name}</span>
                      <span
                        className={sStyles.subjectCountBadge}
                        title={`${courseCount} cours dans ${subj.name}`}
                      >
                        {courseCount}
                      </span>
                    </button>
                    <button
                      type="button"
                      className={sStyles.deleteSubjectBtn}
                      onClick={() => onRequestDeleteSubject(subj)}
                      aria-label={`Supprimer la matière ${subj.name}`}
                      title={`Supprimer la matière ${subj.name}`}
                    >
                      <Trash2 size={14} strokeWidth={1.75} aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : (
        <div className={sStyles.navGroup} style={{ flex: 1, minHeight: 0 }}>
          <div className={styles.sectionHeader}>
            <h2 className={styles.sectionHeading}>Tous les thèmes</h2>
            <div style={{ display: "inline-flex", alignItems: "center", gap: "0.28rem" }}>
              {themes.length > 0 && (
                <button
                  type="button"
                  className={styles.btnGhost}
                  style={{ padding: "0.24rem 0.48rem", fontSize: "0.74rem" }}
                  onClick={() =>
                    setSidebarThemesView((v) => (v === "cloud" ? "list" : "cloud"))
                  }
                  title="Basculer entre Nuage de mots et Liste détaillée"
                >
                  {sidebarThemesView === "cloud" ? "Liste" : "Nuage"}
                </button>
              )}
              <button
                type="button"
                className={styles.btnGhost}
                style={{ padding: "0.28rem 0.5rem", fontSize: "0.78rem" }}
                onClick={onCreateTheme}
                disabled={subjects.length === 0}
                title={
                  subjects.length === 0
                    ? "Crée d'abord une matière pour y ajouter un thème"
                    : "Créer un nouveau thème"
                }
              >
                <Plus size={14} strokeWidth={1.85} aria-hidden="true" />
                Nouveau
              </button>
            </div>
          </div>

          {themes.length > 0 && sidebarThemesView === "cloud" ? (
            <FlashbackThemeCloud
              subjects={subjects}
              themes={themes}
              courses={courses}
              activeSubjectId={effectiveSubjectFilter || null}
              selectedThemeId={selectedThemeId}
              variant="compact"
              onSelectTheme={(tid) => {
                if (!tid) {
                  return;
                }
                const target = themesById.get(tid);
                if (target) {
                  onSelectTheme(target);
                }
              }}
            />
          ) : null}

          {themes.length > 0 && sidebarThemesView === "list" && (
            <div className={sStyles.themeFilterControls}>
              <div className={sStyles.themeFilterInputWrap}>
                <input
                  type="text"
                  className={sStyles.themeFilterInput}
                  value={themeQuery}
                  onChange={(ev) => setThemeQuery(ev.target.value)}
                  placeholder="Filtrer un thème…"
                  aria-label="Filtrer les thèmes de la barre latérale"
                />
                {themeQuery && (
                  <button
                    type="button"
                    className={sStyles.clearFilterBtn}
                    onClick={() => setThemeQuery("")}
                    aria-label="Effacer le filtre de thème"
                  >
                    <X size={13} aria-hidden="true" />
                  </button>
                )}
              </div>

              {subjects.length > 1 && (
                <select
                  className={sStyles.themeSubjectSelect}
                  value={effectiveSubjectFilter}
                  onChange={(ev) => setThemeSubjectFilter(ev.target.value)}
                  aria-label="Filtrer les thèmes par matière"
                >
                  <option value="">Toutes les matières</option>
                  {subjects.map((subj) => (
                    <option key={subj.id} value={subj.id}>
                      {subj.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}

          {themes.length === 0 ? (
            <div className={sStyles.navGroup}>
              <p className={sStyles.emptyHint}>
                Aucun thème enregistré pour le moment. Crée un thème ou importe un document.
              </p>
              <button
                type="button"
                className={styles.btnSecondary}
                style={{ width: "100%", padding: "0.42rem 0.7rem", fontSize: "0.8rem" }}
                onClick={subjects.length === 0 ? onCreateSubject : onCreateTheme}
              >
                <Plus size={14} aria-hidden="true" />
                {subjects.length === 0 ? "Créer une matière" : "Créer un thème"}
              </button>
            </div>
          ) : sidebarThemesView === "cloud" ? null : filteredThemes.length === 0 ? (
            <div className={sStyles.navGroup}>
              <p className={sStyles.emptyHint}>Aucun thème ne correspond à ce filtre.</p>
              <button
                type="button"
                className={styles.btnGhost}
                style={{ alignSelf: "flex-start", padding: "0.28rem 0.55rem", fontSize: "0.78rem" }}
                onClick={() => {
                  setThemeQuery("");
                  setThemeSubjectFilter("");
                }}
              >
                Effacer les filtres
              </button>
            </div>
          ) : (
            <ul className={sStyles.themesScroll} aria-label="Liste complète des thèmes">
              {filteredThemes.map((item) => {
                const isSelected = selectedThemeId === item.theme.id;
                return (
                  <li key={item.theme.id} className={sStyles.themeRow}>
                    <button
                      type="button"
                      className={`${sStyles.themeRowBtn} ${isSelected ? sStyles.themeRowBtnActive : ""}`}
                      onClick={() => onSelectTheme(item.theme)}
                      title={`${item.theme.title} · ${item.subjectName} (${item.courseCount} cours)`}
                    >
                      <span className={sStyles.themeRowTop}>
                        <span className={sStyles.themeRowIdentity}>
                          <span
                            className={sStyles.subjectColorDot}
                            data-color={item.subjectColor ?? undefined}
                            aria-hidden="true"
                          />
                          <span className={sStyles.themeTitleText}>{item.theme.title}</span>
                        </span>
                        <span className={sStyles.countBadge}>{item.courseCount}</span>
                      </span>
                      <span className={sStyles.themeRowMeta}>
                        <span className={sStyles.themeSubjectLabel}>{item.subjectName}</span>
                        {item.theme.course_mode === "language" && item.theme.target_language && (
                          <span className={sStyles.themeLangBadge}>
                            {item.theme.native_language}→{item.theme.target_language}
                          </span>
                        )}
                        {item.theme.is_locked_by_user && (
                          <Lock
                            size={11}
                            strokeWidth={2}
                            aria-label="Thème verrouillé"
                            style={{ flexShrink: 0 }}
                          />
                        )}
                      </span>
                    </button>
                    <button
                      type="button"
                      className={sStyles.editThemeBtn}
                      onClick={() => onEditTheme(item.theme)}
                      aria-label={`Éditer le thème ${item.theme.title}`}
                      title={`Éditer le thème ${item.theme.title}`}
                    >
                      <Pencil size={14} strokeWidth={1.8} aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      <div className={sStyles.sidebarFooter}>
        <button type="button" className={sStyles.explorerBtn} onClick={onOpenThemeExplorer}>
          <span className={sStyles.searchTriggerLeft}>
            <Compass size={14} strokeWidth={1.8} aria-hidden="true" />
            <span>Nuage de thèmes</span>
          </span>
          <span className={sStyles.countBadge}>{totalThemesCount}</span>
        </button>
      </div>
    </aside>
  );
}
