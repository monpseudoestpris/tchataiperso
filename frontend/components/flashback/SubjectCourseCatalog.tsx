"use client";

import React, { useMemo, useState } from "react";
import {
  ArrowRight,
  BookOpen,
  Calendar,
  FolderPlus,
  Layers,
  MoreHorizontal,
  Play,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from "lucide-react";
import {
  filterAndSortCourses,
  formatCourseAddedDate,
  getThemeStatsForScope,
} from "@/lib/flashback/courseCatalog";
import { loadLastOpenedChapter } from "@/lib/flashback/lastChapterStorage";
import {
  getCourseThemeIds,
  type CourseRecord,
  type SubjectRecord,
  type ThemeRecord,
} from "@/lib/flashback/localFirstStore";
import type { TargetWorkspaceModule } from "./ThemeExplorerModal";
import styles from "./StudioShell.module.css";
import cStyles from "./SubjectCourseCatalog.module.css";

export interface SubjectCourseCatalogProps {
  userId?: string | null;
  activeSubject: SubjectRecord | null;
  subjects: SubjectRecord[];
  themes: ThemeRecord[];
  courses: CourseRecord[];
  selectedThemeFilterId: string | null;
  onSelectThemeFilter: (themeId: string | null) => void;
  onSelectSubjectFilter?: (subjectId: string | null) => void;
  onOpenCourse: (course: CourseRecord) => void;
  onOpenThemeModule: (theme: ThemeRecord, module: TargetWorkspaceModule) => void;
  onSoftDeleteCourse: (courseId: string) => void;
  onOpenQuickImport: () => void;
  onOpenCourseBuilder: () => void;
  onCreateTheme?: () => void;
  onEditTheme?: (theme: ThemeRecord) => void;
  onOpenThemeExplorer: () => void;
}

export function SubjectCourseCatalog({
  userId = null,
  activeSubject,
  subjects,
  themes,
  courses,
  selectedThemeFilterId,
  onSelectThemeFilter,
  onSelectSubjectFilter,
  onOpenCourse,
  onOpenThemeModule,
  onSoftDeleteCourse,
  onOpenQuickImport,
  onOpenCourseBuilder,
  onCreateTheme,
  onOpenThemeExplorer,
}: SubjectCourseCatalogProps) {
  const [query, setQuery] = useState("");
  const [openCourseMenuId, setOpenCourseMenuId] = useState<string | null>(null);
  const [addMenuOpen, setAddMenuOpen] = useState(false);

  const subjectsById = useMemo(
    () => new Map(subjects.map((s) => [s.id, s])),
    [subjects],
  );
  const themesById = useMemo(
    () => new Map(themes.map((t) => [t.id, t])),
    [themes],
  );

  const scopeThemeStats = useMemo(
    () => getThemeStatsForScope(themes, courses, activeSubject?.id ?? null),
    [themes, courses, activeSubject?.id],
  );

  const filteredCourses = useMemo(
    () =>
      filterAndSortCourses(courses, themesById, subjectsById, {
        subjectId: activeSubject?.id ?? null,
        themeId: selectedThemeFilterId,
        query,
        sort: "updated_desc",
      }),
    [courses, themesById, subjectsById, activeSubject?.id, selectedThemeFilterId, query],
  );

  const resumeTarget = useMemo(() => {
    const stored = loadLastOpenedChapter(userId);
    if (stored) {
      const storedTheme = themesById.get(stored.themeId);
      const storedSubject = subjectsById.get(stored.subjectId);
      const storedCourse = stored.courseId
        ? (courses.find((c) => c.id === stored.courseId) ?? null)
        : null;
      if (storedTheme && storedSubject) {
        return {
          subject: storedSubject,
          theme: storedTheme,
          course: storedCourse,
        };
      }
    }
    const latestCourse = [...courses].sort((a, b) =>
      (b.updated_at || b.created_at || "").localeCompare(a.updated_at || a.created_at || ""),
    )[0];
    if (latestCourse) {
      const th = themesById.get(latestCourse.theme_id);
      const subj = th ? subjectsById.get(th.subject_id) : undefined;
      if (th && subj) {
        return { subject: subj, theme: th, course: latestCourse };
      }
    }
    return null;
  }, [userId, themesById, subjectsById, courses]);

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

  const coursesCountByTheme = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of courses) {
      for (const tid of getCourseThemeIds(c)) {
        map.set(tid, (map.get(tid) ?? 0) + 1);
      }
    }
    return map;
  }, [courses]);

  const hasActiveFilters = Boolean(query.trim() || selectedThemeFilterId);
  const showHomeOverview = !activeSubject && !hasActiveFilters && subjects.length > 0;

  return (
    <section className={cStyles.catalogRoot} aria-label="Accueil des cours">
      {showHomeOverview && resumeTarget && (
        <div className={cStyles.resumeHero} aria-label="Reprendre où tu en étais">
          <div className={cStyles.resumeHeroCopy}>
            <span className={cStyles.resumeEyebrow}>Reprendre où tu en étais</span>
            <div className={cStyles.resumeTitleRow}>
              <span
                className={cStyles.subjectTag}
                data-color={resumeTarget.subject.color_token}
              >
                {resumeTarget.subject.name}
              </span>
              <h2 className={cStyles.resumeTitle}>{resumeTarget.theme.title}</h2>
            </div>
            {resumeTarget.course && resumeTarget.course.title !== resumeTarget.theme.title && (
              <p className={cStyles.resumeSubcopy}>{resumeTarget.course.title}</p>
            )}
          </div>
          <div className={cStyles.resumeHeroActions}>
            <button
              type="button"
              className={styles.btnPrimary}
              style={{ minHeight: 40, padding: "0.52rem 1.05rem", fontSize: "0.88rem" }}
              onClick={() => {
                if (resumeTarget.course) {
                  onOpenCourse(resumeTarget.course);
                } else {
                  onOpenThemeModule(resumeTarget.theme, "courses");
                }
              }}
            >
              <Play size={15} strokeWidth={2.1} aria-hidden="true" />
              Continuer
            </button>
            <button
              type="button"
              className={styles.btnSecondary}
              style={{ minHeight: 40, padding: "0.52rem 0.95rem", fontSize: "0.86rem" }}
              onClick={() => onOpenThemeModule(resumeTarget.theme, "workshops")}
            >
              <Layers size={15} strokeWidth={1.9} aria-hidden="true" />
              S&apos;entraîner
            </button>
          </div>
        </div>
      )}

      <header className={cStyles.headerBar}>
        <div className={cStyles.headerIdentity}>
          <div className={cStyles.headerTitleRow}>
            <h2 className={cStyles.headerTitle}>
              {activeSubject ? activeSubject.name : "Mes matières & chapitres"}
            </h2>
            {activeSubject && onSelectSubjectFilter && (
              <button
                type="button"
                className={styles.btnGhost}
                style={{ padding: "0.2rem 0.55rem", fontSize: "0.78rem" }}
                onClick={() => onSelectSubjectFilter(null)}
              >
                Toutes les matières
              </button>
            )}
          </div>
          <span className={cStyles.headerStats}>
            {scopeThemeStats.length} chapitre{scopeThemeStats.length > 1 ? "s" : ""} ·{" "}
            {filteredCourses.length} cours
          </span>
        </div>

        <div className={cStyles.headerActions}>
          <div className={cStyles.addMenuWrap}>
            <button
              type="button"
              className={styles.btnSecondary}
              style={{ padding: "0.42rem 0.78rem", fontSize: "0.82rem" }}
              onClick={() => setAddMenuOpen((prev) => !prev)}
              aria-haspopup="menu"
              aria-expanded={addMenuOpen}
            >
              <Plus size={14} strokeWidth={2} aria-hidden="true" />
              Nouveau cours
            </button>
            {addMenuOpen && (
              <div className={cStyles.addMenuPopover} role="menu">
                <button
                  type="button"
                  role="menuitem"
                  className={cStyles.addMenuItem}
                  onClick={() => {
                    setAddMenuOpen(false);
                    onOpenQuickImport();
                  }}
                >
                  <Sparkles size={14} aria-hidden="true" />
                  <span>Importer un fichier ou photo</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className={cStyles.addMenuItem}
                  onClick={() => {
                    setAddMenuOpen(false);
                    onOpenCourseBuilder();
                  }}
                >
                  <Wand2 size={14} aria-hidden="true" />
                  <span>Créer un cours de zéro</span>
                </button>
                {activeSubject && onCreateTheme && (
                  <button
                    type="button"
                    role="menuitem"
                    className={cStyles.addMenuItem}
                    onClick={() => {
                      setAddMenuOpen(false);
                      onCreateTheme();
                    }}
                  >
                    <FolderPlus size={14} aria-hidden="true" />
                    <span>Nouveau chapitre</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </header>

      <div className={cStyles.controlsRow}>
        <div className={cStyles.searchBox}>
          <Search size={15} className={cStyles.searchIcon} aria-hidden="true" />
          <input
            type="search"
            className={cStyles.searchInput}
            value={query}
            onChange={(ev) => setQuery(ev.target.value)}
            placeholder={
              activeSubject
                ? `Rechercher un chapitre ou un cours dans ${activeSubject.name}…`
                : "Rechercher un chapitre, un cours ou une matière…"
            }
            aria-label="Rechercher un cours ou un chapitre"
          />
          {query && (
            <button
              type="button"
              className={cStyles.clearSearchBtn}
              onClick={() => setQuery("")}
              aria-label="Effacer la recherche"
            >
              <X size={14} />
            </button>
          )}
        </div>
        <button
          type="button"
          className={styles.btnGhost}
          style={{ padding: "0.46rem 0.72rem", fontSize: "0.8rem" }}
          onClick={onOpenThemeExplorer}
          title="Ouvrir la recherche avancée et le nuage de thèmes (Ctrl+K)"
        >
          Explorer (Ctrl K)
        </button>
      </div>

      {showHomeOverview ? (
        <div className={cStyles.subjectsCardsGrid} role="list" aria-label="Matières et chapitres">
          {subjects.map((subj) => {
            const subjThemes = themesBySubject.get(subj.id) ?? [];
            return (
              <article key={subj.id} className={cStyles.subjectOverviewCard} role="listitem">
                <div className={cStyles.subjectOverviewHeader}>
                  <button
                    type="button"
                    className={cStyles.subjectOverviewTitleBtn}
                    onClick={() => onSelectSubjectFilter?.(subj.id)}
                  >
                    <span className={cStyles.subjectTag} data-color={subj.color_token}>
                      {subj.name}
                    </span>
                    <span className={cStyles.subjectOverviewCount}>
                      {subjThemes.length} chapitre{subjThemes.length > 1 ? "s" : ""}
                    </span>
                  </button>
                </div>

                {subjThemes.length === 0 ? (
                  <p className={cStyles.subjectEmptyNote}>Aucun chapitre pour l&apos;instant.</p>
                ) : (
                  <ul className={cStyles.subjectChapterList}>
                    {subjThemes.map((th) => {
                      const count = coursesCountByTheme.get(th.id) ?? 0;
                      return (
                        <li key={th.id} className={cStyles.subjectChapterItem}>
                          <button
                            type="button"
                            className={cStyles.subjectChapterBtn}
                            onClick={() => onOpenThemeModule(th, "courses")}
                          >
                            <span className={cStyles.subjectChapterName}>{th.title}</span>
                            <span className={cStyles.subjectChapterMeta}>
                              {count} cours
                              <ArrowRight size={13} strokeWidth={2} aria-hidden="true" />
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </article>
            );
          })}
        </div>
      ) : filteredCourses.length === 0 ? (
        <div className={cStyles.emptyCatalog}>
          <h3 className={cStyles.emptyCatalogTitle}>
            {hasActiveFilters
              ? "Aucun cours ne correspond à cette recherche"
              : activeSubject
                ? `Aucun cours dans ${activeSubject.name}`
                : "Ta bibliothèque est encore vide"}
          </h3>
          <p className={cStyles.emptyCatalogCopy}>
            {hasActiveFilters
              ? "Essaie un autre mot-clé ou réinitialise la recherche."
              : "Importe un PDF, une photo ou crée un cours structuré pour commencer."}
          </p>
          <div className={cStyles.headerActions}>
            {hasActiveFilters ? (
              <button
                type="button"
                className={styles.btnSecondary}
                onClick={() => {
                  setQuery("");
                  onSelectThemeFilter(null);
                }}
              >
                Effacer la recherche
              </button>
            ) : (
              <>
                <button type="button" className={styles.btnPrimary} onClick={onOpenQuickImport}>
                  <Sparkles size={15} aria-hidden="true" />
                  Importer un document
                </button>
                <button type="button" className={styles.btnSecondary} onClick={onOpenCourseBuilder}>
                  <Wand2 size={15} aria-hidden="true" />
                  Créer de zéro
                </button>
              </>
            )}
          </div>
        </div>
      ) : (
        <div className={cStyles.courseListSurface} role="list" aria-label="Liste des cours">
          {filteredCourses.map((course) => {
            const added = formatCourseAddedDate(course.created_at, course.updated_at);
            const primaryTheme = themesById.get(course.theme_id);
            const courseSubject = primaryTheme ? subjectsById.get(primaryTheme.subject_id) : undefined;
            const isMenuOpen = openCourseMenuId === course.id;
            return (
              <div key={course.id} className={cStyles.courseRow} role="listitem">
                <button
                  type="button"
                  className={cStyles.courseRowMain}
                  onClick={() => onOpenCourse(course)}
                >
                  <div className={cStyles.courseTitleLine}>
                    <BookOpen size={15} strokeWidth={1.9} aria-hidden="true" style={{ flexShrink: 0 }} />
                    <span className={cStyles.courseTitle}>{course.title}</span>
                  </div>
                  <div className={cStyles.courseTagsRow}>
                    {!activeSubject && courseSubject && (
                      <span className={cStyles.subjectTag} data-color={courseSubject.color_token}>
                        {courseSubject.name}
                      </span>
                    )}
                    {primaryTheme && (
                      <span className={cStyles.subMeta}>{primaryTheme.title}</span>
                    )}
                  </div>
                </button>

                <div className={cStyles.courseMetaRight}>
                  <span className={cStyles.dateChip} title={added.fullLabel}>
                    <Calendar size={12} strokeWidth={1.9} aria-hidden="true" />
                    {added.shortLabel}
                  </span>
                  <div className={cStyles.addMenuWrap}>
                    <button
                      type="button"
                      className={styles.btnGhost}
                      style={{ padding: "0.28rem" }}
                      onClick={() => setOpenCourseMenuId(isMenuOpen ? null : course.id)}
                      aria-haspopup="menu"
                      aria-expanded={isMenuOpen}
                      aria-label={`Options pour le cours ${course.title}`}
                    >
                      <MoreHorizontal size={15} strokeWidth={1.9} aria-hidden="true" />
                    </button>
                    {isMenuOpen && (
                      <div className={cStyles.addMenuPopover} role="menu">
                        {primaryTheme && (
                          <button
                            type="button"
                            role="menuitem"
                            className={cStyles.addMenuItem}
                            onClick={() => {
                              setOpenCourseMenuId(null);
                              onOpenThemeModule(primaryTheme, "workshops");
                            }}
                          >
                            <Layers size={14} aria-hidden="true" />
                            <span>S&apos;entraîner sur ce chapitre</span>
                          </button>
                        )}
                        <button
                          type="button"
                          role="menuitem"
                          className={`${cStyles.addMenuItem} ${cStyles.addMenuItemDanger}`}
                          onClick={() => {
                            setOpenCourseMenuId(null);
                            onSoftDeleteCourse(course.id);
                          }}
                        >
                          <Trash2 size={14} aria-hidden="true" />
                          <span>Déplacer vers la corbeille</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
