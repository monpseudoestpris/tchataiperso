"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Award,
  BookOpen,
  ChevronDown,
  ChevronRight,
  FolderPlus,
  GitBranch,
  Home,
  Layers,
  LifeBuoy,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Wand2,
} from "lucide-react";
import type { CourseRecord, SubjectRecord, ThemeRecord } from "@/lib/flashback/localFirstStore";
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
  subjects,
  themes,
  subjectCourseCounts,
  totalCoursesCount,
  activeSubjectId,
  isAllCoursesActive,
  selectedThemeId,
  activeTheme,
  activeModule,
  isCourseViewOpen,
  magicImportBusy,
  quickAutoImportOpen,
  onToggleCollapsed,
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
  const [collapsedSubjects, setCollapsedSubjects] = useState<Record<string, boolean>>({});
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [newCourseMenuOpen, setNewCourseMenuOpen] = useState(false);
  const sidebarRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!openMenuId && !newCourseMenuOpen) return;
    function handleOutside(ev: MouseEvent) {
      if (sidebarRef.current && !sidebarRef.current.contains(ev.target as Node)) {
        setOpenMenuId(null);
        setNewCourseMenuOpen(false);
      }
    }
    function handleKey(ev: KeyboardEvent) {
      if (ev.code === "Escape") {
        setOpenMenuId(null);
        setNewCourseMenuOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutside);
    window.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      window.removeEventListener("keydown", handleKey);
    };
  }, [openMenuId, newCourseMenuOpen]);

  const themesBySubject = useMemo(() => {
    const map = new Map<string, ThemeRecord[]>();
    for (const th of themes) {
      const list = map.get(th.subject_id) ?? [];
      list.push(th);
      map.set(th.subject_id, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.title.localeCompare(b.title, "fr", { sensitivity: "base" }));
    }
    return map;
  }, [themes]);

  function isSubjectExpanded(subjectId: string): boolean {
    if (subjectId in collapsedSubjects) {
      return !collapsedSubjects[subjectId];
    }
    return subjects.length <= 5 || subjectId === activeSubjectId;
  }

  function toggleSubjectExpanded(subjectId: string) {
    setCollapsedSubjects((prev) => {
      const currentlyExpanded =
        subjectId in prev ? !prev[subjectId] : subjects.length <= 5 || subjectId === activeSubjectId;
      return { ...prev, [subjectId]: currentlyExpanded };
    });
  }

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
            title={`Accueil (${totalCoursesCount} cours)`}
            aria-label="Accueil des cours"
          >
            <Home size={17} />
          </button>
          <button
            type="button"
            className={styles.railIconBtn}
            onClick={onOpenThemeExplorer}
            title="Rechercher un cours ou un chapitre (Ctrl+K)"
            aria-label="Rechercher un cours ou un chapitre"
          >
            <Search size={17} />
          </button>

          {activeTheme && isCourseViewOpen && (
            <>
              <div className={sStyles.railDivider} aria-hidden="true" />
              <button
                type="button"
                className={`${styles.railIconBtn} ${activeModule === "courses" ? styles.railIconBtnActive : ""}`}
                onClick={() => onSelectModule("courses")}
                title="Le Cours"
                aria-label="Le Cours"
              >
                <BookOpen size={17} />
              </button>
              <button
                type="button"
                className={`${styles.railIconBtn} ${activeModule === "workshops" ? styles.railIconBtnActive : ""}`}
                onClick={() => onSelectModule("workshops")}
                title="S'entraîner"
                aria-label="S'entraîner"
              >
                <Layers size={17} />
              </button>
              <button
                type="button"
                className={`${styles.railIconBtn} ${
                  activeModule === "oscours" || activeModule === "chats" ? styles.railIconBtnActive : ""
                }`}
                onClick={() => onSelectModule("oscours")}
                title="Besoin d'aide"
                aria-label="Besoin d'aide"
              >
                <LifeBuoy size={17} />
              </button>
              <button
                type="button"
                className={`${styles.railIconBtn} ${activeModule === "mindmap" ? styles.railIconBtnActive : ""}`}
                onClick={() => onSelectModule("mindmap")}
                title="Carte mentale"
                aria-label="Carte mentale"
              >
                <GitBranch size={17} />
              </button>
              <button
                type="button"
                className={`${styles.railIconBtn} ${
                  activeModule === "mastery" || activeModule === "studio" ? styles.railIconBtnActive : ""
                }`}
                onClick={() => onSelectModule("mastery")}
                title="Progression & Médias"
                aria-label="Progression et Médias"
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
    <aside
      ref={sidebarRef}
      id="workspace-sidebar"
      className={styles.sidebar}
      aria-label="Navigation des matières et chapitres"
    >
      <div className={sStyles.topActions}>
        <div className={sStyles.topActionRow}>
          <button
            type="button"
            className={sStyles.searchTrigger}
            onClick={onOpenThemeExplorer}
            title="Rechercher un cours, un chapitre ou le nuage de thèmes (Ctrl+K)"
          >
            <span className={sStyles.searchTriggerLeft}>
              <Search size={14} strokeWidth={1.85} aria-hidden="true" />
              <span>Rechercher…</span>
            </span>
            <kbd className={sStyles.kbdHint}>Ctrl K</kbd>
          </button>
          <button
            type="button"
            className={styles.btnGhost}
            style={{ padding: "0.42rem", flexShrink: 0 }}
            onClick={onToggleCollapsed}
            title="Replier la barre latérale"
            aria-label="Replier la barre latérale"
          >
            <PanelLeftClose size={16} />
          </button>
        </div>

        <button
          type="button"
          className={`${sStyles.allCoursesBtn} ${isAllCoursesActive ? sStyles.allCoursesBtnActive : ""}`}
          onClick={onSelectAllCourses}
        >
          <span className={sStyles.allCoursesLeft}>
            <Home size={15} strokeWidth={1.85} aria-hidden="true" />
            <span>Accueil</span>
          </span>
          <span className={sStyles.countBadge}>{totalCoursesCount}</span>
        </button>
      </div>

      <div className={sStyles.navGroup} style={{ flex: 1, minHeight: 0 }}>
        <div className={styles.sectionHeader}>
          <h2 className={styles.sectionHeading}>Mes matières</h2>
          <button
            type="button"
            className={styles.btnGhost}
            style={{ padding: "0.24rem 0.45rem", fontSize: "0.76rem" }}
            onClick={onCreateSubject}
            title="Ajouter une matière"
            aria-label="Ajouter une matière"
          >
            <Plus size={14} strokeWidth={1.9} aria-hidden="true" />
          </button>
        </div>

        {subjects.length === 0 ? (
          <p className={sStyles.emptyHint}>
            Ajoute ton premier cours en bas pour créer automatiquement ta première matière.
          </p>
        ) : (
          <ul className={sStyles.treeList} aria-label="Arborescence matières et chapitres">
            {subjects.map((subj) => {
              const subjectThemes = themesBySubject.get(subj.id) ?? [];
              const expanded = isSubjectExpanded(subj.id);
              const isSubjectSelected = !isAllCoursesActive && activeSubjectId === subj.id && !isCourseViewOpen;
              const courseCount = subjectCourseCounts.get(subj.id) ?? 0;
              const menuKey = `subject:${subj.id}`;
              const isMenuOpen = openMenuId === menuKey;

              return (
                <li key={subj.id} className={sStyles.treeSubjectItem}>
                  <div className={sStyles.treeSubjectRow}>
                    <button
                      type="button"
                      className={sStyles.treeExpandBtn}
                      onClick={() => toggleSubjectExpanded(subj.id)}
                      aria-expanded={expanded}
                      aria-label={
                        expanded
                          ? `Replier les chapitres de ${subj.name}`
                          : `Déplier les chapitres de ${subj.name}`
                      }
                    >
                      {expanded ? (
                        <ChevronDown size={14} strokeWidth={2} aria-hidden="true" />
                      ) : (
                        <ChevronRight size={14} strokeWidth={2} aria-hidden="true" />
                      )}
                    </button>

                    <button
                      type="button"
                      className={`${sStyles.treeSubjectBtn} ${
                        isSubjectSelected ? sStyles.treeSubjectBtnActive : ""
                      }`}
                      onClick={() => {
                        onSelectSubject(subj.id);
                        if (!expanded) {
                          setCollapsedSubjects((prev) => ({ ...prev, [subj.id]: false }));
                        }
                      }}
                      title={`${subj.name} (${courseCount} cours)`}
                    >
                      <span
                        className={sStyles.subjectColorDot}
                        data-color={subj.color_token}
                        aria-hidden="true"
                      />
                      <span className={styles.truncateLabel}>{subj.name}</span>
                      <span className={sStyles.countBadge}>{subjectThemes.length || courseCount}</span>
                    </button>

                    <div className={sStyles.rowMenuWrap}>
                      <button
                        type="button"
                        className={sStyles.rowMenuTrigger}
                        onClick={() => setOpenMenuId(isMenuOpen ? null : menuKey)}
                        aria-haspopup="menu"
                        aria-expanded={isMenuOpen}
                        aria-label={`Options pour la matière ${subj.name}`}
                        title={`Options pour ${subj.name}`}
                      >
                        <MoreHorizontal size={14} strokeWidth={2} aria-hidden="true" />
                      </button>
                      {isMenuOpen && (
                        <div className={sStyles.rowMenuPopover} role="menu">
                          <button
                            type="button"
                            role="menuitem"
                            className={sStyles.rowMenuItem}
                            onClick={() => {
                              onSelectSubject(subj.id);
                              onCreateTheme();
                              setOpenMenuId(null);
                            }}
                          >
                            <FolderPlus size={13} aria-hidden="true" />
                            <span>Nouveau chapitre</span>
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            className={`${sStyles.rowMenuItem} ${sStyles.rowMenuItemDanger}`}
                            onClick={() => {
                              setOpenMenuId(null);
                              onRequestDeleteSubject(subj);
                            }}
                          >
                            <Trash2 size={13} aria-hidden="true" />
                            <span>Supprimer la matière</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {expanded && (
                    <ul className={sStyles.treeChaptersList} aria-label={`Chapitres de ${subj.name}`}>
                      {subjectThemes.length === 0 ? (
                        <li className={sStyles.treeEmptyChapter}>Aucun chapitre</li>
                      ) : (
                        subjectThemes.map((th) => {
                          const isSelected = selectedThemeId === th.id;
                          const thMenuKey = `theme:${th.id}`;
                          const isThMenuOpen = openMenuId === thMenuKey;
                          return (
                            <li key={th.id} className={sStyles.treeChapterRow}>
                              <button
                                type="button"
                                className={`${sStyles.treeChapterBtn} ${
                                  isSelected ? sStyles.treeChapterBtnActive : ""
                                }`}
                                onClick={() => onSelectTheme(th)}
                                title={th.title}
                              >
                                <span className={sStyles.treeChapterTitle}>{th.title}</span>
                              </button>
                              <div className={sStyles.rowMenuWrap}>
                                <button
                                  type="button"
                                  className={sStyles.rowMenuTrigger}
                                  onClick={() => setOpenMenuId(isThMenuOpen ? null : thMenuKey)}
                                  aria-haspopup="menu"
                                  aria-expanded={isThMenuOpen}
                                  aria-label={`Options pour le chapitre ${th.title}`}
                                  title={`Options pour ${th.title}`}
                                >
                                  <MoreHorizontal size={13} strokeWidth={2} aria-hidden="true" />
                                </button>
                                {isThMenuOpen && (
                                  <div className={sStyles.rowMenuPopover} role="menu">
                                    <button
                                      type="button"
                                      role="menuitem"
                                      className={sStyles.rowMenuItem}
                                      onClick={() => {
                                        setOpenMenuId(null);
                                        onEditTheme(th);
                                      }}
                                    >
                                      <Pencil size={13} aria-hidden="true" />
                                      <span>Modifier le chapitre</span>
                                    </button>
                                  </div>
                                )}
                              </div>
                            </li>
                          );
                        })
                      )}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className={sStyles.sidebarFooter}>
        <div className={sStyles.newCourseWrap}>
          {newCourseMenuOpen && (
            <div className={sStyles.newCoursePopover} role="menu" aria-label="Ajouter un cours">
              <button
                type="button"
                role="menuitem"
                className={sStyles.rowMenuItem}
                onClick={() => {
                  setNewCourseMenuOpen(false);
                  onOpenQuickImport();
                }}
              >
                <Sparkles size={14} strokeWidth={1.9} aria-hidden="true" />
                <span>Importer un fichier ou photo</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className={sStyles.rowMenuItem}
                onClick={() => {
                  setNewCourseMenuOpen(false);
                  onOpenCourseBuilder();
                }}
              >
                <Wand2 size={14} strokeWidth={1.9} aria-hidden="true" />
                <span>Créer un cours de zéro</span>
              </button>
            </div>
          )}
          <button
            type="button"
            className={sStyles.newCourseTrigger}
            onClick={() => setNewCourseMenuOpen((prev) => !prev)}
            aria-haspopup="menu"
            aria-expanded={newCourseMenuOpen || quickAutoImportOpen}
          >
            <Plus size={15} strokeWidth={2} aria-hidden="true" />
            <span>Nouveau cours</span>
            {magicImportBusy && (
              <span className={styles.livePulseDot} aria-label="Import en cours" />
            )}
          </button>
        </div>
      </div>
    </aside>
  );
}
