/**
 * Synchronisation optionnelle vers un dossier PC local (File System Access API — Chrome/Edge)
 * et cache navigateur hors-ligne (`safe-storage.ts`) pour les préférences de confort d'écriture.
 */

import { safeGetStorageItem, safeSetStorageItem } from "./safe-storage";
import type { WritingProjectDetail } from "./writing-api";

export type WritingPaperTheme = "ivory" | "studio" | "night";
export type WritingFontFamily = "serif" | "sans" | "mono";

export interface WritingEditorPrefs {
  paperTheme: WritingPaperTheme;
  fontFamily: WritingFontFamily;
  fontSizePx: number;
  lineHeight: number;
}

const PREFS_KEY = "clair_writing_editor_prefs_v1";

export const DEFAULT_EDITOR_PREFS: WritingEditorPrefs = {
  paperTheme: "ivory",
  fontFamily: "serif",
  fontSizePx: 17,
  lineHeight: 1.8,
};

export function loadEditorPrefs(): WritingEditorPrefs {
  const raw = safeGetStorageItem(PREFS_KEY);
  if (!raw) return DEFAULT_EDITOR_PREFS;
  try {
    const parsed = JSON.parse(raw) as Partial<WritingEditorPrefs>;
    return {
      paperTheme:
        parsed.paperTheme === "studio" || parsed.paperTheme === "night" ? parsed.paperTheme : "ivory",
      fontFamily:
        parsed.fontFamily === "sans" || parsed.fontFamily === "mono" ? parsed.fontFamily : "serif",
      fontSizePx:
        typeof parsed.fontSizePx === "number" && parsed.fontSizePx >= 13 && parsed.fontSizePx <= 24
          ? parsed.fontSizePx
          : 17,
      lineHeight:
        typeof parsed.lineHeight === "number" && parsed.lineHeight >= 1.4 && parsed.lineHeight <= 2.3
          ? parsed.lineHeight
          : 1.8,
    };
  } catch {
    return DEFAULT_EDITOR_PREFS;
  }
}

export function saveEditorPrefs(prefs: WritingEditorPrefs): void {
  safeSetStorageItem(PREFS_KEY, JSON.stringify(prefs));
}

interface FsWritableStream {
  write: (data: string) => Promise<void>;
  close: () => Promise<void>;
}

interface FsFileHandle {
  createWritable: () => Promise<FsWritableStream>;
}

export interface FsDirectoryHandle {
  name: string;
  getDirectoryHandle: (name: string, opts?: { create?: boolean }) => Promise<FsDirectoryHandle>;
  getFileHandle: (name: string, opts?: { create?: boolean }) => Promise<FsFileHandle>;
}

export function supportsLocalDirectorySync(): boolean {
  return typeof window !== "undefined" && typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker === "function";
}

export async function pickLocalWritingDirectory(): Promise<FsDirectoryHandle | null> {
  if (!supportsLocalDirectorySync()) return null;
  const picker = (window as unknown as { showDirectoryPicker: (opts?: { mode?: string }) => Promise<FsDirectoryHandle> }).showDirectoryPicker;
  try {
    return await picker({ mode: "readwrite" });
  } catch {
    return null;
  }
}

function slugFile(raw: string, fallback: string): string {
  const clean = raw
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase()
    .slice(0, 48);
  return clean || fallback;
}

export async function syncProjectToLocalDirectory(
  rootHandle: FsDirectoryHandle,
  project: WritingProjectDetail,
): Promise<number> {
  const projDir = await rootHandle.getDirectoryHandle(
    `${slugFile(project.title, "ouvrage")}_${project.id.slice(0, 6)}`,
    { create: true },
  );
  const chaptersDir = await projDir.getDirectoryHandle("chapitres", { create: true });

  let written = 0;
  const metaHandle = await projDir.getFileHandle("ouvrage.json", { create: true });
  const metaW = await metaHandle.createWritable();
  await metaW.write(
    JSON.stringify(
      {
        title: project.title,
        subtitle: project.subtitle,
        genre: project.genre,
        synopsis: project.synopsis,
        total_words: project.total_words,
        updated_at: project.updated_at,
      },
      null,
      2,
    ),
  );
  await metaW.close();
  written += 1;

  for (let i = 0; i < project.chapters.length; i += 1) {
    const ch = project.chapters[i];
    const num = String(i + 1).padStart(3, "0");
    const fname = `${num}_${slugFile(ch.title, `chapitre-${i + 1}`)}.md`;
    const fh = await chaptersDir.getFileHandle(fname, { create: true });
    const w = await fh.createWritable();
    await w.write(`# ${ch.title}\n\n${ch.content_text ?? ""}\n`);
    await w.close();
    written += 1;
  }
  return written;
}
