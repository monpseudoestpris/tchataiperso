/**
 * Cache local navigateur résilient pour les Fiches de Lecture (via `safe-storage.ts`, ADR-0006).
 *
 * Permet de consulter instantanément ses fiches, son profil de goûts et sa liste « À lire »
 * en mode hors-ligne ou même si le serveur local redémarre brièvement.
 */

import type { BookSheetDetail, BookSheetSummary, BookTasteProfile } from "./books-api";
import { safeGetStorageItem, safeRemoveStorageItem, safeSetStorageItem } from "./safe-storage";

const LIST_STORAGE_ID = "clair_books_cache_list_v1";
const PROFILE_STORAGE_ID = "clair_books_cache_profile_v1";
const SHEET_PREFIX = "clair_books_cache_sheet_v1_";

function parseJson<T>(raw: string | null): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function saveCachedBookList(items: BookSheetSummary[]): void {
  safeSetStorageItem(LIST_STORAGE_ID, JSON.stringify(items));
}

export function loadCachedBookList(): BookSheetSummary[] | null {
  const parsed = parseJson<BookSheetSummary[]>(safeGetStorageItem(LIST_STORAGE_ID));
  return Array.isArray(parsed) ? parsed : null;
}

export function saveCachedBookSheet(sheet: BookSheetDetail): void {
  safeSetStorageItem(`${SHEET_PREFIX}${sheet.id}`, JSON.stringify(sheet));
}

export function loadCachedBookSheet(sheetId: string): BookSheetDetail | null {
  const parsed = parseJson<BookSheetDetail>(safeGetStorageItem(`${SHEET_PREFIX}${sheetId}`));
  return parsed && typeof parsed.id === "string" ? parsed : null;
}

export function removeCachedBookSheet(sheetId: string): void {
  safeRemoveStorageItem(`${SHEET_PREFIX}${sheetId}`);
}

export function saveCachedTasteProfile(profile: BookTasteProfile): void {
  safeSetStorageItem(PROFILE_STORAGE_ID, JSON.stringify(profile));
}

export function loadCachedTasteProfile(): BookTasteProfile | null {
  const parsed = parseJson<BookTasteProfile>(safeGetStorageItem(PROFILE_STORAGE_ID));
  return parsed && Array.isArray(parsed.genres) ? parsed : null;
}
