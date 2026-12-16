"use client";

import React, { useMemo, useState } from "react";
import {
  BookOpen,
  Calendar,
  GitBranch,
  Layers,
  MessageSquare,
  Pencil,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { formatCourseAddedDate } from "@/lib/flashback/courseCatalog";
import {
  getCourseThemeIds,
  type CourseRecord,
  type SubjectRecord,
  type ThemeRecord,
} from "@/lib/flashback/localFirstStore";
import type { ThemeTone } from "@/lib/course-theme-cloud";
import { resolveSubjectTone } from "@/lib/flashback/themeWordCloud";
import { AccessibleDialog } from "./AccessibleDialog";
import cloudStyles from "./FlashbackThemeCloud.module.css";
import styles from "./StudioShell.module.css";
import eStyles from "./ThemeExplorerModal.module.css";

const EXPLORER_TONE_CLASS: Record<ThemeTone, string> = {
  stem: cloudStyles.toneStem,
  humanities: cloudStyles.toneHumanities,
  economics: cloudStyles.toneEconomics,
  science: cloudStyles.toneScience,
  arts: cloudStyles.toneArts,
  neutral: cloudStyles.toneNeutral,
};

export type TargetWorkspaceModule =
  | "courses"
  | "oscours"
  | "chats"
  | "workshops"
  | "mindmap"
  | "studio"
  | "mastery";

export function ThemeExplorerModal({
  subjects,
  themes,
  courses,
  activeThemeId,
  onSelectThemeAndModule,
  onOpenCourse,
  onEditTheme,
  onClose,
}: {
  subjects: SubjectRecord[];
  themes: ThemeRecord[];
  courses: CourseRecord[];
  activeThemeId: string | null;
  onSelectThemeAndModule: (subjectId: string, themeId: string, module: TargetWorkspaceModule) => void;
  onOpenCourse?: (course: CourseRecord) => void;
  onEditTheme?: (theme: ThemeRecord) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [selectedSubjectIds, setSelectedSubjectIds] = useState<string[]>([]);
  const [cloudSort, setCloudSort] = useState<"importance" | "alpha">("importance");
  const [highlightedThemeId, setHighlightedThemeId] = useState<string | null>(null);

  const subjectById = useMemo(
    () => new Map(subjects.map((s) => [s.id, s])),
    [subjects],
  );

  const coursesByTheme = useMemo(() => {
    const map = new Map<string, CourseRecord[]>();
    for (const c of courses) {
      for (const tid of getCourseThemeIds(c)) {
        const list = map.get(tid) ?? [];
        list.push(c);
        map.set(tid, list);
      }
    }
    return map;
  }, [courses]);

  const enrichedThemes = useMemo(() => {
    return themes.map((th) => {
      const thCourses = coursesByTheme.get(th.id) ?? [];
      const totalTokens = thCourses.reduce((acc, c) => acc + c.token_estimate, 0);
      const subj = subjectById.get(th.subject_id);
      return {
        theme: th,
        subjectName: subj?.name ?? "Autre",
        courseCount: thCourses.length,
        totalTokens,
        courseTitles: thCourses.map((c) => c.title).join(" "),
      };
    });
  }, [themes, coursesByTheme, subjectById]);

  const subjectStats = useMemo(() => {
    const counts = new Map<string, number>();
    for (const th of themes) {
      counts.set(th.subject_id, (counts.get(th.subject_id) ?? 0) + 1);
    }
    return subjects.map((s) => ({
      subject: s,
      themeCount: counts.get(s.id) ?? 0,
    }));
  }, [subjects, themes]);

  const filteredThemes = useMemo(() => {
    const q = query.trim().toLowerCase();
    return enrichedThemes.filter((item) => {
      if (selectedSubjectIds.length > 0 && !selectedSubjectIds.includes(item.theme.subject_id)) {
        return false;
      }
      if (highlightedThemeId && item.theme.id !== highlightedThemeId) {
        return false;
      }
      if (!q) {
        return true;
      }
      return (
        item.theme.title.toLowerCase().includes(q) ||
        item.subjectName.toLowerCase().includes(q) ||
        item.courseTitles.toLowerCase().includes(q)
      );
    });
  }, [enrichedThemes, selectedSubjectIds, highlightedThemeId, query]);

  const cloudThemes = useMemo(() => {
    const base =
      selectedSubjectIds.length > 0
        ? enrichedThemes.filter((i) => selectedSubjectIds.includes(i.theme.subject_id))
        : enrichedThemes;
    const sorted = [...base].sort((a, b) =>
      cloudSort === "alpha"
        ? a.theme.title.localeCompare(b.theme.title, "fr")
        : b.courseCount - a.courseCount || b.totalTokens - a.totalTokens,
    );
    return sorted.slice(0, 60);
  }, [enrichedThemes, selectedSubjectIds, cloudSort]);

  const minWeight = useMemo(
    () => Math.min(1, ...cloudThemes.map((t) => Math.max(1, t.courseCount))),
    [cloudThemes],
  );
  const maxWeight = useMemo(
    () => Math.max(1, ...cloudThemes.map((t) => Math.max(1, t.courseCount))),
    [cloudThemes],
  );

  const themesById = useMemo(
    () => new Map(themes.map((t) => [t.id, t])),
    [themes],
  );

  const matchingCourses = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q && !highlightedThemeId && selectedSubjectIds.length === 0) {
      return [];
    }
    return courses
      .filter((c) => {
        const tids = getCourseThemeIds(c);
        if (highlightedThemeId && !tids.includes(highlightedThemeId)) {
          return false;
        }
        if (selectedSubjectIds.length > 0) {
          const inSubj = tids.some((tid) => {
            const th = themesById.get(tid);
            return th ? selectedSubjectIds.includes(th.subject_id) : false;
          });
          if (!inSubj) {
            return false;
          }
        }
        if (!q) {
          return true;
        }
        if (c.title.toLowerCase().includes(q)) {
          return true;
        }
        return tids.some((tid) => {
          const th = themesById.get(tid);
          if (!th) {
            return false;
          }
          const subj = subjectById.get(th.subject_id);
          return (
            th.title.toLowerCase().includes(q) ||
            (subj?.name.toLowerCase().includes(q) ?? false)
          );
        });
      })
      .slice(0, 8);
  }, [courses, query, highlightedThemeId, selectedSubjectIds, themesById, subjectById]);

  function toggleSubject(id: string) {
    setHighlightedThemeId(null);
    setSelectedSubjectIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }

  return (
    <AccessibleDialog labelledBy="theme-explorer-title" onClose={onClose}>
      <section className={eStyles.explorerCard} onClick={(ev) => ev.stopPropagation()}>
        <div className={eStyles.explorerHeader}>
          <div style={{ display: "inline-flex", alignItems: "center", gap: "0.5rem" }}>
            <Sparkles size={18} strokeWidth={1.9} aria-hidden="true" />
            <h2 id="theme-explorer-title" style={{ margin: 0, fontSize: "1.05rem", fontWeight: 800 }}>
              Explorateur des Matières & Thèmes
            </h2>
          </div>

          <div className={eStyles.searchWrap}>
            <Search size={15} className={eStyles.searchIcon} aria-hidden="true" />
            <input
              type="text"
              className={eStyles.searchInput}
              aria-label="Rechercher une matière, un thème ou un cours"
              placeholder="Rechercher une matière, un thème ou un cours..."
              value={query}
              onChange={(ev) => setQuery(ev.target.value)}
              autoFocus
            />
          </div>

          <button
            type="button"
            className={styles.btnGhost}
            style={{ padding: "0.35rem" }}
            onClick={onClose}
            aria-label="Fermer l'explorateur"
          >
            <X size={18} />
          </button>
        </div>

        <div className={eStyles.explorerBody}>
          {onOpenCourse && matchingCourses.length > 0 && (
            <div>
              <div className={eStyles.subSectionLabel}>
                <span>Cours correspondants ({matchingCourses.length})</span>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: "0.38rem" }}>
                {matchingCourses.map((course) => {
                  const primaryTheme = themesById.get(course.theme_id);
                  const subj = primaryTheme ? subjectById.get(primaryTheme.subject_id) : undefined;
                  const added = formatCourseAddedDate(course.created_at, course.updated_at);
                  return (
                    <button
                      key={course.id}
                      type="button"
                      className={eStyles.themeCard}
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "space-between",
                        padding: "0.62rem 0.85rem",
                        cursor: "pointer",
                        textAlign: "left",
                      }}
                      onClick={() => {
                        onOpenCourse(course);
                        onClose();
                      }}
                    >
                      <span style={{ display: "flex", flexDirection: "column", gap: "0.18rem", minWidth: 0 }}>
                        <strong style={{ fontSize: "0.9rem", color: "var(--ink-primary)" }}>
                          {course.title}
                        </strong>
                        <span style={{ fontSize: "0.76rem", color: "var(--ink-secondary)" }}>
                          {subj?.name ?? "Matière"} · {primaryTheme?.title ?? "Thème"}
                        </span>
                      </span>
                      <span
                        className="tabular-nums"
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: "0.3rem",
                          fontSize: "0.75rem",
                          color: "var(--ink-muted)",
                          flexShrink: 0,
                        }}
                        title={added.fullLabel}
                      >
                        <Calendar size={12} aria-hidden="true" />
                        {added.shortLabel}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div>
            <div className={eStyles.subSectionLabel}>
              <span>Matières ({subjects.length})</span>
              {selectedSubjectIds.length > 0 && (
                <button
                  type="button"
                  className={styles.btnGhost}
                  style={{ padding: "0.1rem 0.45rem", fontSize: "0.75rem" }}
                  onClick={() => {
                    setSelectedSubjectIds([]);
                    setHighlightedThemeId(null);
                  }}
                >
                  Tout effacer
                </button>
              )}
            </div>
            <div className={eStyles.subjectChipsRow}>
              {subjectStats.map(({ subject, themeCount }) => {
                const selected = selectedSubjectIds.includes(subject.id);
                return (
                  <button
                    key={subject.id}
                    type="button"
                    className={`${eStyles.subjectChip} ${selected ? eStyles.subjectChipActive : ""}`}
                    onClick={() => toggleSubject(subject.id)}
                  >
                    <span>{subject.name}</span>
                    <span className={eStyles.chipCount}>{themeCount}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {cloudThemes.length > 0 && (
            <div>
              <div className={eStyles.subSectionLabel}>
                <span>Nuage de Thèmes ({cloudThemes.length})</span>
                <div style={{ display: "inline-flex", gap: "0.4rem" }}>
                  <button
                    type="button"
                    className={styles.btnGhost}
                    style={{ padding: "0.14rem 0.5rem", fontSize: "0.74rem" }}
                    onClick={() =>
                      setCloudSort((s) => (s === "importance" ? "alpha" : "importance"))
                    }
                  >
                    {cloudSort === "importance" ? "⬇ Importance" : "🔤 A→Z"}
                  </button>
                  {highlightedThemeId && (
                    <button
                      type="button"
                      className={styles.btnGhost}
                      style={{ padding: "0.14rem 0.5rem", fontSize: "0.74rem" }}
                      onClick={() => setHighlightedThemeId(null)}
                    >
                      Afficher tous
                    </button>
                  )}
                </div>
              </div>
              <div className={eStyles.cloudBox}>
                {cloudThemes.map((item) => {
                  const weight = Math.max(1, item.courseCount);
                  const ratio =
                    maxWeight === minWeight ? 0.5 : (weight - minWeight) / (maxWeight - minWeight);
                  const fontSize = Math.round(12 + ratio * 7);
                  const isPicked = highlightedThemeId === item.theme.id;
                  const tone = resolveSubjectTone(subjectById.get(item.theme.subject_id));
                  return (
                    <button
                      key={item.theme.id}
                      type="button"
                      aria-pressed={isPicked}
                      className={`${cloudStyles.cloudTag} ${EXPLORER_TONE_CLASS[tone]} ${isPicked ? cloudStyles.cloudTagSelected : ""}`}
                      style={{
                        fontSize: `${fontSize}px`,
                        padding: "0.3rem 0.72rem",
                      }}
                      onClick={() =>
                        setHighlightedThemeId((cur) => (cur === item.theme.id ? null : item.theme.id))
                      }
                      title={`${item.subjectName} · ${item.courseCount} cours`}
                    >
                      <span>{item.theme.title}</span>
                      {item.courseCount > 0 && (
                        <span className={cloudStyles.cloudCount}>{item.courseCount}</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div>
            <div className={eStyles.subSectionLabel}>
              <span>Thèmes disponibles ({filteredThemes.length})</span>
            </div>
            {filteredThemes.length === 0 ? (
              <p style={{ color: "var(--ink-secondary)", textAlign: "center", padding: "1.5rem 0" }}>
                Aucun thème ne correspond à ce filtre.
              </p>
            ) : (
              <div className={eStyles.themesGrid}>
                {filteredThemes.map((item) => {
                  const isCurrent = item.theme.id === activeThemeId;
                  return (
                    <article
                      key={item.theme.id}
                      className={`${eStyles.themeCard} ${isCurrent ? eStyles.themeCardActive : ""}`}
                    >
                      <div className={eStyles.themeCardTitleRow}>
                        <h3 className={eStyles.themeCardTitle}>{item.theme.title}</h3>
                        <span className={styles.modeChip}>{item.subjectName}</span>
                      </div>
                      <div
                        className="tabular-nums"
                        style={{ fontSize: "0.78rem", color: "var(--ink-secondary)" }}
                      >
                        {item.courseCount} cours · {item.totalTokens} jetons
                        {item.theme.course_mode === "language"
                          ? ` · ${item.theme.native_language}→${item.theme.target_language}`
                          : ""}
                      </div>
                      <div className={eStyles.themeQuickActions}>
                        <button
                          type="button"
                          className={eStyles.quickActionPill}
                          onClick={() => {
                            onSelectThemeAndModule(item.theme.subject_id, item.theme.id, "courses");
                            onClose();
                          }}
                        >
                          <BookOpen size={12} /> Cours
                        </button>
                        <button
                          type="button"
                          className={eStyles.quickActionPill}
                          onClick={() => {
                            onSelectThemeAndModule(
                              item.theme.subject_id,
                              item.theme.id,
                              "workshops",
                            );
                            onClose();
                          }}
                        >
                          <Layers size={12} /> Flashcards & Quiz
                        </button>
                        <button
                          type="button"
                          className={eStyles.quickActionPill}
                          onClick={() => {
                            onSelectThemeAndModule(item.theme.subject_id, item.theme.id, "mindmap");
                            onClose();
                          }}
                        >
                          <GitBranch size={12} /> Mindmap
                        </button>
                        <button
                          type="button"
                          className={eStyles.quickActionPill}
                          onClick={() => {
                            onSelectThemeAndModule(item.theme.subject_id, item.theme.id, "chats");
                            onClose();
                          }}
                        >
                          <MessageSquare size={12} /> Chats
                        </button>
                        {onEditTheme && (
                          <button
                            type="button"
                            className={eStyles.quickActionPill}
                            onClick={() => {
                              onClose();
                              onEditTheme(item.theme);
                            }}
                          >
                            <Pencil size={12} aria-hidden="true" /> Éditer
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </section>
    </AccessibleDialog>
  );
}
