/**
 * Logique pure du Nuage de Mots interactif (Thèmes & Matières) pour le Studio Cours Flashback.
 * Réutilise la normalisation NFD et les tonalités disciplinaires canoniques de `course-theme-cloud.ts`.
 */

import {
  getThemeTone,
  normalizeSearchText,
  type ThemeTone,
} from "@/lib/course-theme-cloud";
import {
  getCourseThemeIds,
  type CourseRecord,
  type SubjectRecord,
  type ThemeRecord,
} from "@/lib/flashback/localFirstStore";

export type FlashbackCloudItemKind = "theme" | "subject";
export type FlashbackCloudScope = "all" | FlashbackCloudItemKind;
export type FlashbackCloudSort = "importance" | "alpha";

export interface FlashbackCloudItem {
  id: string;
  entityId: string;
  label: string;
  kind: FlashbackCloudItemKind;
  subjectId: string;
  subjectName: string;
  courseCount: number;
  totalTokens: number;
  tier: 1 | 2 | 3 | 4;
  tone: ThemeTone;
}

export interface BuildFlashbackCloudOptions {
  activeSubjectId?: string | null;
  filterText?: string;
  scope?: FlashbackCloudScope;
  sort?: FlashbackCloudSort;
}

const COLOR_TOKEN_TO_TONE: Record<string, ThemeTone> = {
  cobalt: "stem",
  iris: "stem",
  indigo: "stem",
  cyan: "stem",
  emerald: "science",
  sage: "science",
  amber: "humanities",
  ochre: "humanities",
  terracotta: "humanities",
  teal: "economics",
  coral: "arts",
  rose: "arts",
};

export function resolveSubjectTone(subject: SubjectRecord | undefined): ThemeTone {
  if (!subject) {
    return "neutral";
  }
  const byName = getThemeTone(subject.name);
  if (byName !== "neutral") {
    return byName;
  }
  const low = normalizeSearchText(subject.name);
  if (/(math|algebre|geometr|physiqu|chimi|info|algo|code|ingenier|tech)/.test(low)) {
    return "stem";
  }
  if (/(svt|biolog|medec|sante|ecolog|geolog)/.test(low)) {
    return "science";
  }
  if (/(histoir|geograph|philo|litterat|francais|langu|anglais|espagnol|allemand|socio|psycho)/.test(low)) {
    return "humanities";
  }
  if (/(econom|financ|droit|gestion|manag|politiq|compta)/.test(low)) {
    return "economics";
  }
  if (/(art|musiqu|cinem|design|cultur|architect)/.test(low)) {
    return "arts";
  }
  return COLOR_TOKEN_TO_TONE[subject.color_token.toLowerCase()] ?? "neutral";
}

function computeCloudTier(count: number, maxCount: number): 1 | 2 | 3 | 4 {
  if (count <= 0) {
    return 1;
  }
  if (maxCount <= 1) {
    return 2;
  }
  const ratio = count / maxCount;
  if (ratio >= 0.78) {
    return 4;
  }
  if (ratio >= 0.45) {
    return 3;
  }
  if (ratio >= 0.2) {
    return 2;
  }
  return 1;
}

export function buildFlashbackCloudItems(
  subjects: readonly SubjectRecord[],
  themes: readonly ThemeRecord[],
  courses: readonly CourseRecord[],
  options: BuildFlashbackCloudOptions = {},
): FlashbackCloudItem[] {
  const {
    activeSubjectId = null,
    filterText = "",
    scope = "all",
    sort = "importance",
  } = options;

  const subjectsById = new Map<string, SubjectRecord>(subjects.map((s) => [s.id, s]));
  const themesById = new Map<string, ThemeRecord>(themes.map((t) => [t.id, t]));

  const themeStats = new Map<string, { courseCount: number; totalTokens: number }>();
  const subjectStats = new Map<string, { courseCount: number; totalTokens: number }>();

  for (const c of courses) {
    const tids = getCourseThemeIds(c);
    const seenSubjectsForCourse = new Set<string>();
    for (const tid of tids) {
      const th = themesById.get(tid);
      if (!th) {
        continue;
      }
      const prevT = themeStats.get(tid) ?? { courseCount: 0, totalTokens: 0 };
      prevT.courseCount += 1;
      prevT.totalTokens += c.token_estimate || 0;
      themeStats.set(tid, prevT);

      if (!seenSubjectsForCourse.has(th.subject_id)) {
        seenSubjectsForCourse.add(th.subject_id);
        const prevS = subjectStats.get(th.subject_id) ?? { courseCount: 0, totalTokens: 0 };
        prevS.courseCount += 1;
        prevS.totalTokens += c.token_estimate || 0;
        subjectStats.set(th.subject_id, prevS);
      }
    }
  }

  const rawItems: Array<Omit<FlashbackCloudItem, "tier">> = [];

  if (!activeSubjectId && (scope === "all" || scope === "subject")) {
    for (const subj of subjects) {
      const stat = subjectStats.get(subj.id) ?? { courseCount: 0, totalTokens: 0 };
      rawItems.push({
        id: `subject:${subj.id}`,
        entityId: subj.id,
        label: subj.name,
        kind: "subject",
        subjectId: subj.id,
        subjectName: subj.name,
        courseCount: stat.courseCount,
        totalTokens: stat.totalTokens,
        tone: resolveSubjectTone(subj),
      });
    }
  }

  if (scope === "all" || scope === "theme") {
    for (const th of themes) {
      if (activeSubjectId && th.subject_id !== activeSubjectId) {
        continue;
      }
      const subj = subjectsById.get(th.subject_id);
      const stat = themeStats.get(th.id) ?? { courseCount: 0, totalTokens: 0 };
      rawItems.push({
        id: `theme:${th.id}`,
        entityId: th.id,
        label: th.title,
        kind: "theme",
        subjectId: th.subject_id,
        subjectName: subj?.name ?? "Autre",
        courseCount: stat.courseCount,
        totalTokens: stat.totalTokens,
        tone: resolveSubjectTone(subj),
      });
    }
  }

  const maxCount = rawItems.reduce((acc, item) => Math.max(acc, item.courseCount), 0);
  const queryNorm = normalizeSearchText(filterText);

  const filtered = rawItems
    .filter((item) => {
      if (!queryNorm) {
        return true;
      }
      return (
        normalizeSearchText(item.label).includes(queryNorm) ||
        normalizeSearchText(item.subjectName).includes(queryNorm)
      );
    })
    .map((item) => ({
      ...item,
      tier: computeCloudTier(item.courseCount, maxCount),
    }));

  filtered.sort((a, b) => {
    if (sort === "alpha") {
      return a.label.localeCompare(b.label, "fr");
    }
    if (b.courseCount !== a.courseCount) {
      return b.courseCount - a.courseCount;
    }
    if (b.totalTokens !== a.totalTokens) {
      return b.totalTokens - a.totalTokens;
    }
    if (a.kind !== b.kind) {
      return a.kind === "theme" ? -1 : 1;
    }
    return a.label.localeCompare(b.label, "fr");
  });

  return filtered;
}
