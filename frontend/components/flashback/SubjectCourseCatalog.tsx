"use client";

import React, { useMemo, useState } from "react";
import {
  Award,
  Calendar,
  FileText,
  FolderPlus,
  GitBranch,
  Headphones,
  Layers,
  LayoutGrid,
  List,
  MessageSquare,
  Pencil,
  Search,
  Sparkles,
  Tag,
  Trash2,
  Wand2,
  X,
} from "lucide-react";
import {
  filterAndSortCourses,
  formatCourseAddedDate,
  getThemeStatsForScope,
  type CourseSortKey,
} from "@/lib/flashback/courseCatalog";
import {
  getCourseThemeIds,
  type CourseRecord,
  type SubjectRecord,
  type ThemeRecord,
} from "@/lib/flashback/localFirstStore";
import { FlashbackThemeCloud } from "./FlashbackThemeCloud";
import type { TargetWorkspaceModule } from "./ThemeExplorerModal";
import styles from "./StudioShell.module.css";
import cStyles from "./SubjectCourseCatalog.module.css";

export interface SubjectCourseCatalogProps {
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
  onEditTheme,
  onOpenThemeExplorer,
}: SubjectCourseCatalogProps) {
  const [query, setQuery] = useState("");
  const [sortBy, setSortBy] = useState<CourseSortKey>("created_desc");
  const [viewMode, setViewMode] = useState<"list" | "grid">("list");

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
        sort: sortBy,
      }),
    [courses, themesById, subjectsById, activeSubject?.id, selectedThemeFilterId, query, sortBy],
  );

  const totalInScopeCount = useMemo(
    () =>
      filterAndSortCourses(courses, themesById, subjectsById, {
        subjectId: activeSubject?.id ?? null,
        themeId: null,
        query: "",
        sort: "created_desc",
      }).length,
    [courses, themesById, subjectsById, activeSubject?.id],
  );

  const selectedThemeRecord = selectedThemeFilterId
    ? (themesById.get(selectedThemeFilterId) ?? null)
    : null;

  const hasActiveFilters = Boolean(query.trim() || selectedThemeFilterId);

  function renderCourseBadges(course: CourseRecord) {
    const tids = getCourseThemeIds(course);
    const primaryTheme = themesById.get(course.theme_id);
    const courseSubject = primaryTheme ? subjectsById.get(primaryTheme.subject_id) : undefined;
    return (
      <div className={cStyles.courseTagsRow}>
        {!activeSubject && courseSubject && (
          <span className={cStyles.subjectTag} data-color={courseSubject.color_token}>
            {courseSubject.name}
          </span>
        )}
        {tids.map((tid) => {
          const th = themesById.get(tid);
          if (!th) {
            return null;
          }
          return (
            <button
              key={tid}
              type="button"
              className={cStyles.themeTagBtn}
              onClick={(ev) => {
                ev.stopPropagation();
                onSelectThemeFilter(selectedThemeFilterId === tid ? null : tid);
              }}
              title={`Filtrer sur le thème « ${th.title} »`}
            >
              <Tag size={11} strokeWidth={1.9} aria-hidden="true" />
              <span>{th.title}</span>
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <section className={cStyles.catalogRoot} aria-label="Catalogue des cours">
      <header className={cStyles.headerBar}>
        <div className={cStyles.headerIdentity}>
          <div className={cStyles.headerTitleRow}>
            <h2 className={cStyles.headerTitle}>
              {activeSubject ? activeSubject.name : "Tous mes cours"}
            </h2>
            {activeSubject && (
              <span className={cStyles.subjectTag} data-color={activeSubject.color_token}>
                Matière
              </span>
            )}
          </div>
          <span className={cStyles.headerStats}>
            {totalInScopeCount} cours · {scopeThemeStats.length} thème
            {scopeThemeStats.length > 1 ? "s" : ""}
            {hasActiveFilters && ` · ${filteredCourses.length} affiché${filteredCourses.length > 1 ? "s" : ""}`}
          </span>
        </div>

        <div className={cStyles.headerActions}>
          <button
            type="button"
            className={styles.btnPrimary}
            style={{ padding: "0.46rem 0.85rem", fontSize: "0.84rem" }}
            onClick={onOpenQuickImport}
          >
            <Sparkles size={14} strokeWidth={1.85} aria-hidden="true" />
            Importer
          </button>
          <button
            type="button"
            className={styles.btnSecondary}
            style={{ padding: "0.46rem 0.8rem", fontSize: "0.84rem" }}
            onClick={onOpenCourseBuilder}
          >
            <Wand2 size={14} strokeWidth={1.8} aria-hidden="true" />
            Créer de zéro
          </button>
          {activeSubject && onCreateTheme && (
            <button
              type="button"
              className={styles.btnGhost}
              style={{ padding: "0.44rem 0.72rem", fontSize: "0.82rem" }}
              onClick={onCreateTheme}
            >
              <FolderPlus size={14} strokeWidth={1.8} aria-hidden="true" />
              Thème
            </button>
          )}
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
                ? `Rechercher dans ${activeSubject.name} (titre, thème, fichier)…`
                : "Rechercher un cours, un thème, une matière ou un fichier…"
            }
            aria-label="Rechercher un cours"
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

        <select
          className={cStyles.sortSelect}
          value={sortBy}
          onChange={(ev) => setSortBy(ev.target.value as CourseSortKey)}
          aria-label="Trier les cours"
        >
          <option value="created_desc">Ajoutés récemment</option>
          <option value="created_asc">Ajoutés anciennement</option>
          <option value="updated_desc">Modifiés récemment</option>
          <option value="title_asc">Ordre alphabétique (A → Z)</option>
        </select>

        <div className={cStyles.viewSwitch} role="group" aria-label="Mode d'affichage">
          <button
            type="button"
            className={`${cStyles.viewSwitchBtn} ${viewMode === "list" ? cStyles.viewSwitchBtnActive : ""}`}
            onClick={() => setViewMode("list")}
            aria-pressed={viewMode === "list"}
            title="Vue liste compacte"
          >
            <List size={14} aria-hidden="true" />
            Liste
          </button>
          <button
            type="button"
            className={`${cStyles.viewSwitchBtn} ${viewMode === "grid" ? cStyles.viewSwitchBtnActive : ""}`}
            onClick={() => setViewMode("grid")}
            aria-pressed={viewMode === "grid"}
            title="Vue cartes"
          >
            <LayoutGrid size={14} aria-hidden="true" />
            Cartes
          </button>
        </div>
      </div>

      {(scopeThemeStats.length > 0 || (!activeSubject && subjects.length > 0)) && (
        <FlashbackThemeCloud
          subjects={subjects}
          themes={themes}
          courses={courses}
          activeSubjectId={activeSubject?.id ?? null}
          selectedThemeId={selectedThemeFilterId}
          variant="hero"
          collapsible
          onSelectTheme={onSelectThemeFilter}
          onSelectSubject={onSelectSubjectFilter}
          onSearchKeyword={(kw) => setQuery(kw)}
          onOpenExplorer={onOpenThemeExplorer}
        />
      )}

      {selectedThemeRecord && (
        <div className={cStyles.themeWorkspaceStrip}>
          <span className={cStyles.themeWorkspaceLabel}>
            Outils du thème « {selectedThemeRecord.title} »
          </span>
          <div className={cStyles.themeWorkspaceActions}>
            <button
              type="button"
              className={cStyles.themeActionBtn}
              onClick={() => onOpenThemeModule(selectedThemeRecord, "chats")}
            >
              <MessageSquare size={13} aria-hidden="true" />
              Chats Personas
            </button>
            <button
              type="button"
              className={cStyles.themeActionBtn}
              onClick={() => onOpenThemeModule(selectedThemeRecord, "workshops")}
            >
              <Layers size={13} aria-hidden="true" />
              Ateliers & FSRS
            </button>
            <button
              type="button"
              className={cStyles.themeActionBtn}
              onClick={() => onOpenThemeModule(selectedThemeRecord, "mindmap")}
            >
              <GitBranch size={13} aria-hidden="true" />
              Mindmap
            </button>
            <button
              type="button"
              className={cStyles.themeActionBtn}
              onClick={() => onOpenThemeModule(selectedThemeRecord, "studio")}
            >
              <Headphones size={13} aria-hidden="true" />
              Podcast & Slides
            </button>
            <button
              type="button"
              className={cStyles.themeActionBtn}
              onClick={() => onOpenThemeModule(selectedThemeRecord, "mastery")}
            >
              <Award size={13} aria-hidden="true" />
              Pilotage
            </button>
            {onEditTheme && (
              <button
                type="button"
                className={cStyles.themeActionBtn}
                onClick={() => onEditTheme(selectedThemeRecord)}
              >
                <Pencil size={13} aria-hidden="true" />
                Éditer le thème
              </button>
            )}
          </div>
        </div>
      )}

      {filteredCourses.length === 0 ? (
        <div className={cStyles.emptyCatalog}>
          <h3 className={cStyles.emptyCatalogTitle}>
            {hasActiveFilters
              ? "Aucun cours ne correspond à ce filtre"
              : activeSubject
                ? `Aucun cours dans ${activeSubject.name}`
                : "Ta bibliothèque est encore vide"}
          </h3>
          <p className={cStyles.emptyCatalogCopy}>
            {hasActiveFilters
              ? "Essaie un autre mot-clé ou réinitialise le filtre de thème pour revoir tous tes cours."
              : "Importe un PDF, une vidéo YouTube, un audio ou crée un cours structuré de zéro."}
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
                Réinitialiser les filtres
              </button>
            ) : (
              <>
                <button type="button" className={styles.btnPrimary} onClick={onOpenQuickImport}>
                  <Sparkles size={15} aria-hidden="true" />
                  Import Magique
                </button>
                <button type="button" className={styles.btnSecondary} onClick={onOpenCourseBuilder}>
                  <Wand2 size={15} aria-hidden="true" />
                  Créer de zéro
                </button>
              </>
            )}
          </div>
        </div>
      ) : viewMode === "list" ? (
        <div className={cStyles.courseListSurface} role="list" aria-label="Liste des cours">
          {filteredCourses.map((course) => {
            const added = formatCourseAddedDate(course.created_at, course.updated_at);
            const docCount = course.documents?.length ?? course.document_count ?? 1;
            return (
              <div key={course.id} className={cStyles.courseRow} role="listitem">
                <div style={{ display: "flex", flexDirection: "column", gap: "0.38rem", minWidth: 0 }}>
                  <button
                    type="button"
                    className={cStyles.courseRowMain}
                    onClick={() => onOpenCourse(course)}
                  >
                    <div className={cStyles.courseTitleLine}>
                      <span className={cStyles.courseTitle}>{course.title}</span>
                      {course.course_mode === "language" && (
                        <span className={styles.modeChip}>
                          {course.native_language}→{course.target_language}
                        </span>
                      )}
                    </div>
                  </button>
                  {renderCourseBadges(course)}
                </div>

                <div className={cStyles.courseMetaRight}>
                  <div className={cStyles.metaCluster}>
                    <span className={cStyles.dateChip} title={added.fullLabel}>
                      <Calendar size={12} strokeWidth={1.9} aria-hidden="true" />
                      {added.shortLabel}
                    </span>
                    <span className={cStyles.subMeta}>
                      {docCount > 1 ? `${docCount} docs · ` : ""}~{course.token_estimate} jetons
                    </span>
                  </div>
                  <button
                    type="button"
                    className={cStyles.rowDeleteBtn}
                    onClick={() => onSoftDeleteCourse(course.id)}
                    aria-label={`Supprimer le cours ${course.title}`}
                    title="Déplacer vers la corbeille"
                  >
                    <Trash2 size={15} strokeWidth={1.75} aria-hidden="true" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className={cStyles.courseGrid} role="list" aria-label="Grille des cours">
          {filteredCourses.map((course) => {
            const added = formatCourseAddedDate(course.created_at, course.updated_at);
            const docCount = course.documents?.length ?? course.document_count ?? 1;
            return (
              <article key={course.id} className={cStyles.courseCard} role="listitem">
                <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
                  <button
                    type="button"
                    className={cStyles.courseRowMain}
                    onClick={() => onOpenCourse(course)}
                  >
                    <span className={cStyles.courseTitle}>{course.title}</span>
                  </button>
                  {renderCourseBadges(course)}
                </div>

                <div className={cStyles.courseCardFooter}>
                  <span className={cStyles.dateChip} title={added.fullLabel}>
                    <Calendar size={12} strokeWidth={1.9} aria-hidden="true" />
                    {added.shortLabel}
                  </span>
                  <div style={{ display: "inline-flex", alignItems: "center", gap: "0.55rem" }}>
                    <span className={cStyles.subMeta}>
                      {docCount > 1 ? (
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 3 }}>
                          <FileText size={11} aria-hidden="true" />
                          {docCount}
                        </span>
                      ) : (
                        `~${course.token_estimate} j.`
                      )}
                    </span>
                    <button
                      type="button"
                      className={cStyles.rowDeleteBtn}
                      onClick={() => onSoftDeleteCourse(course.id)}
                      aria-label={`Supprimer le cours ${course.title}`}
                      title="Déplacer vers la corbeille"
                    >
                      <Trash2 size={14} strokeWidth={1.75} aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
