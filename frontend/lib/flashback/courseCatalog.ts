import {
  getCourseThemeIds,
  type CourseRecord,
  type SubjectColorToken,
  type SubjectRecord,
  type ThemeRecord,
} from "./localFirstStore";

export type CourseSortKey = "created_desc" | "created_asc" | "updated_desc" | "title_asc";

export interface FormattedAddedDate {
  shortLabel: string;
  fullLabel: string;
  timestampMs: number;
}

export interface ThemeStatItem {
  theme: ThemeRecord;
  courseCount: number;
  totalTokens: number;
}

export interface SidebarThemeItem extends ThemeStatItem {
  subjectName: string;
  subjectColor: SubjectColorToken | null;
}

function normalizeFoldedText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
}

function parseIsoMs(iso?: string | null): number {
  if (!iso) {
    return 0;
  }
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? 0 : ms;
}

/** Retourne la date d'ajout canonique d'un cours (avec repli sur updated_at pour les anciens caches). */
export function getCourseAddedIso(
  course: Pick<CourseRecord, "created_at" | "updated_at">,
): string {
  return course.created_at || course.updated_at;
}

/** Formate proprement la date d'ajout d'un cours pour les listes et en-têtes. */
export function formatCourseAddedDate(
  createdAt?: string | null,
  fallbackUpdatedAt?: string | null,
  nowMs: number = Date.now(),
): FormattedAddedDate {
  const iso = createdAt || fallbackUpdatedAt || "";
  const ms = parseIsoMs(iso);
  if (!ms) {
    return {
      shortLabel: "Date inconnue",
      fullLabel: "Date d'ajout non renseignée",
      timestampMs: 0,
    };
  }
  const date = new Date(ms);
  const now = new Date(nowMs);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfTarget = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const dayDiff = Math.round((startOfToday - startOfTarget) / 86_400_000);

  const fullLabel = new Intl.DateTimeFormat("fr-FR", {
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);

  if (dayDiff === 0) {
    return { shortLabel: "Aujourd'hui", fullLabel: `Ajouté le ${fullLabel}`, timestampMs: ms };
  }
  if (dayDiff === 1) {
    return { shortLabel: "Hier", fullLabel: `Ajouté le ${fullLabel}`, timestampMs: ms };
  }
  const sameYear = date.getFullYear() === now.getFullYear();
  const shortLabel = new Intl.DateTimeFormat("fr-FR", {
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
  }).format(date);
  return { shortLabel, fullLabel: `Ajouté le ${fullLabel}`, timestampMs: ms };
}

/** Calcule le nombre de cours UNIQUES rattachés à chaque matière (sans double comptage multi-thèmes). */
export function getSubjectCourseCounts(
  subjects: readonly SubjectRecord[],
  themes: readonly ThemeRecord[],
  courses: readonly CourseRecord[],
): Map<string, number> {
  const themeSubjectById = new Map<string, string>();
  for (const th of themes) {
    themeSubjectById.set(th.id, th.subject_id);
  }
  const counts = new Map<string, number>();
  for (const subj of subjects) {
    counts.set(subj.id, 0);
  }
  for (const course of courses) {
    const matchedSubjects = new Set<string>();
    for (const tid of getCourseThemeIds(course)) {
      const sid = themeSubjectById.get(tid);
      if (sid) {
        matchedSubjects.add(sid);
      }
    }
    for (const sid of matchedSubjects) {
      counts.set(sid, (counts.get(sid) ?? 0) + 1);
    }
  }
  return counts;
}

/** Retourne les thèmes du périmètre (une matière ou toutes), triés par volume de cours puis alphabétique. */
export function getThemeStatsForScope(
  themes: readonly ThemeRecord[],
  courses: readonly CourseRecord[],
  subjectId: string | null,
): ThemeStatItem[] {
  const scopedThemes = subjectId
    ? themes.filter((th) => th.subject_id === subjectId)
    : [...themes];

  const statsByThemeId = new Map<string, { count: number; tokens: number }>();
  for (const course of courses) {
    for (const tid of getCourseThemeIds(course)) {
      const entry = statsByThemeId.get(tid) ?? { count: 0, tokens: 0 };
      entry.count += 1;
      entry.tokens += course.token_estimate;
      statsByThemeId.set(tid, entry);
    }
  }

  return scopedThemes
    .map((theme) => {
      const st = statsByThemeId.get(theme.id);
      return {
        theme,
        courseCount: st?.count ?? 0,
        totalTokens: st?.tokens ?? 0,
      };
    })
    .sort(
      (a, b) =>
        b.courseCount - a.courseCount ||
        b.totalTokens - a.totalTokens ||
        a.theme.title.localeCompare(b.theme.title, "fr"),
    );
}

/** Filtre et trie les cours selon la matière, le thème, la recherche libre et l'ordre choisi. */
export function filterAndSortCourses(
  courses: readonly CourseRecord[],
  themesById: ReadonlyMap<string, ThemeRecord>,
  subjectsById: ReadonlyMap<string, SubjectRecord>,
  options: {
    subjectId: string | null;
    themeId: string | null;
    query: string;
    sort: CourseSortKey;
  },
): CourseRecord[] {
  const q = options.query.trim().toLowerCase();

  const filtered = courses.filter((course) => {
    const tids = getCourseThemeIds(course);

    if (options.themeId && !tids.includes(options.themeId)) {
      return false;
    }

    if (options.subjectId) {
      const belongsToSubject = tids.some(
        (tid) => themesById.get(tid)?.subject_id === options.subjectId,
      );
      if (!belongsToSubject) {
        return false;
      }
    }

    if (!q) {
      return true;
    }

    if (course.title.toLowerCase().includes(q)) {
      return true;
    }
    if (course.source_filename && course.source_filename.toLowerCase().includes(q)) {
      return true;
    }
    for (const tid of tids) {
      const th = themesById.get(tid);
      if (th?.title.toLowerCase().includes(q)) {
        return true;
      }
      const subj = th ? subjectsById.get(th.subject_id) : undefined;
      if (subj?.name.toLowerCase().includes(q)) {
        return true;
      }
    }
    return false;
  });

  return [...filtered].sort((a, b) => {
    switch (options.sort) {
      case "created_asc":
        return (
          parseIsoMs(getCourseAddedIso(a)) - parseIsoMs(getCourseAddedIso(b)) ||
          a.title.localeCompare(b.title, "fr")
        );
      case "updated_desc":
        return (
          parseIsoMs(b.updated_at) - parseIsoMs(a.updated_at) ||
          a.title.localeCompare(b.title, "fr")
        );
      case "title_asc":
        return a.title.localeCompare(b.title, "fr");
      case "created_desc":
      default:
        return (
          parseIsoMs(getCourseAddedIso(b)) - parseIsoMs(getCourseAddedIso(a)) ||
          a.title.localeCompare(b.title, "fr")
        );
    }
  });
}

/** Retourne les thèmes parents éligibles (même matière, hors le thème édité et tous ses descendants). */
export function getEligibleParentThemes(
  themes: readonly ThemeRecord[],
  editingThemeId: string,
  subjectId: string,
): ThemeRecord[] {
  const childrenByParent = new Map<string, string[]>();
  for (const th of themes) {
    if (th.parent_theme_id) {
      const list = childrenByParent.get(th.parent_theme_id) ?? [];
      list.push(th.id);
      childrenByParent.set(th.parent_theme_id, list);
    }
  }

  const excluded = new Set<string>([editingThemeId]);
  const queue: string[] = [editingThemeId];
  while (queue.length > 0) {
    const currentId = queue.shift();
    if (!currentId) {
      continue;
    }
    for (const childId of childrenByParent.get(currentId) ?? []) {
      if (!excluded.has(childId)) {
        excluded.add(childId);
        queue.push(childId);
      }
    }
  }

  return themes
    .filter((th) => th.subject_id === subjectId && !excluded.has(th.id))
    .sort((a, b) => a.title.localeCompare(b.title, "fr"));
}

/** Filtre et trie les thèmes pour la barre latérale (volume décroissant puis alphabétique FR). */
export function filterAndSortThemesForSidebar(
  themes: readonly ThemeRecord[],
  subjectsById: ReadonlyMap<string, SubjectRecord>,
  courses: readonly CourseRecord[],
  options: { subjectId: string | null; query: string },
): SidebarThemeItem[] {
  const stats = getThemeStatsForScope(themes, courses, options.subjectId);
  const foldedQuery = normalizeFoldedText(options.query);

  return stats
    .map((item): SidebarThemeItem => {
      const subj = subjectsById.get(item.theme.subject_id);
      return {
        ...item,
        subjectName: subj?.name ?? "Autre",
        subjectColor: subj?.color_token ?? null,
      };
    })
    .filter((item) => {
      if (!foldedQuery) {
        return true;
      }
      return (
        normalizeFoldedText(item.theme.title).includes(foldedQuery) ||
        normalizeFoldedText(item.subjectName).includes(foldedQuery)
      );
    });
}
