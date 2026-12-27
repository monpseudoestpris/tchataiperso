import { safeGetStorageItem, safeSetStorageItem } from "@/lib/safe-storage";

export interface LastOpenedChapter {
  subjectId: string;
  themeId: string;
  courseId: string | null;
  updatedAt: string;
}

function storageKey(userId: string): string {
  return `flashback:last_chapter:v1:${userId}`;
}

export function loadLastOpenedChapter(userId: string | null | undefined): LastOpenedChapter | null {
  if (!userId) return null;
  const raw = safeGetStorageItem(storageKey(userId));
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<LastOpenedChapter>;
    if (
      typeof parsed.subjectId === "string" &&
      parsed.subjectId.length > 0 &&
      typeof parsed.themeId === "string" &&
      parsed.themeId.length > 0
    ) {
      return {
        subjectId: parsed.subjectId,
        themeId: parsed.themeId,
        courseId: typeof parsed.courseId === "string" ? parsed.courseId : null,
        updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : "",
      };
    }
  } catch {
    return null;
  }
  return null;
}

export function saveLastOpenedChapter(
  userId: string | null | undefined,
  entry: Omit<LastOpenedChapter, "updatedAt">,
): void {
  if (!userId || !entry.subjectId || !entry.themeId) return;
  const payload: LastOpenedChapter = {
    subjectId: entry.subjectId,
    themeId: entry.themeId,
    courseId: entry.courseId ?? null,
    updatedAt: new Date().toISOString(),
  };
  safeSetStorageItem(storageKey(userId), JSON.stringify(payload));
}
