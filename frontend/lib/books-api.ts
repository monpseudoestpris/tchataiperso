/**
 * Client API TypeScript strict du Studio Fiches de Lecture & Découverte (`/api/books/*`).
 * Propage automatiquement `X-Clair-Offline: 1` via `withOfflineHeader`.
 */

import { getAiTierHeadersForUrl } from "./ai-tier-store";
import {
  loadCachedBookList,
  loadCachedBookSheet,
  loadCachedTasteProfile,
  removeCachedBookSheet,
  saveCachedBookList,
  saveCachedBookSheet,
  saveCachedTasteProfile,
} from "./books-offline-cache";
import {
  parseSseEventsFromBuffer,
  type BookTutorPersona,
} from "./books-tutors-helpers";
import { withOfflineHeader } from "./offline-mode-store";

export type { BookTutorPersona };

export interface BookTutorMessage {
  id: string;
  role: "user" | "assistant";
  content_markdown: string;
  quick_replies: string[];
  is_absent_from_book?: boolean;
  includes_off_book_supplement?: boolean;
  model_id?: string | null;
  created_at: string;
}

export interface BookTutorSocratesProgress {
  current_turn: number;
  max_turns: number;
  stage_label: string;
  bridge_ready: boolean;
}

export interface BookTutorThread {
  persona: BookTutorPersona;
  allow_off_book: boolean;
  difficulty_level: number;
  messages: BookTutorMessage[];
  socrates_progress?: BookTutorSocratesProgress | null;
  updated_at?: string | null;
}

export type BookTutorStreamEvent =
  | {
      event: "meta";
      data: {
        persona: BookTutorPersona;
        model_id?: string | null;
        allow_off_book?: boolean;
        difficulty_level?: number;
      };
    }
  | { event: "delta"; data: { text: string } }
  | {
      event: "done";
      data: {
        user_message: BookTutorMessage;
        assistant_message: BookTutorMessage;
        socrates_progress?: BookTutorSocratesProgress | null;
      };
    }
  | { event: "error"; data: { detail?: string; code?: string } };

export type BookStudyLevel = "college" | "lycee" | "prepa" | "general";
export type BookSummaryMode = "pages" | "chapters";
export type BookPreferredLength = "short" | "medium" | "long" | "any";
export type BookRevisionCount = 10 | 20 | 30;
export type BookQuizMode = "mixte" | "controle_lecture" | "comprehension";
export type BookRevisionTheme =
  | "all"
  | "lecture_comprehension"
  | "personnages"
  | "lieux"
  | "intrigue"
  | "interet"
  | "style"
  | "auteur"
  | "contexte_historique"
  | "citations"
  | "etudes_francais"
  | "critiques";
export type BookComicStyle =
  | "franco_belge"
  | "moderne"
  | "manga"
  | "manga_nb"
  | "aquarelle"
  | "polar_noir"
  | "comics_us"
  | "ghibli"
  | "gravure_classique"
  | "peinture_huile"
  | "minimaliste"
  | "enfant_conte";
export type BookComicAspectRatio = "16:9" | "3:4";

export interface BookComicPanel {
  shot: string;
  camera_angle?: string;
  scene: string;
  speaker: string;
  bubble: string;
  sfx?: string;
}

export interface BookComicPage {
  page_number: number;
  title: string;
  chapter_ref: string;
  page_mood?: string;
  narration_caption: string;
  panels: BookComicPanel[];
  image_url: string | null;
  status: "pending" | "ready" | "error";
  error: string | null;
}

export interface BookComicPresentation {
  style: BookComicStyle;
  aspect_ratio: BookComicAspectRatio;
  model: string;
  visual_bible: string;
  review_notes?: string[];
  pages: BookComicPage[];
  job_status?: "running" | "ready" | "error";
  job_stage?: string;
  pages_done?: number;
  pages_total?: number;
  job_error?: string | null;
  generated_at?: string;
  updated_at?: string;
}

export type BookSourceCategory =
  | "summary_analysis"
  | "critiques_press"
  | "videos"
  | "radio_podcasts"
  | "manual";

export interface BookSource {
  id?: string;
  selected?: boolean;
  source_type?: "web" | "video" | "radio" | "manual";
  category?: BookSourceCategory;
  title: string;
  editorial_title?: string;
  url: string;
  domain: string;
  author_or_channel?: string;
  snippet: string;
  summary?: string;
  key_points?: string[];
  spoiler_warning?: boolean;
  video_id?: string | null;
  embed_url?: string | null;
  thumbnail?: string | null;
  fetched?: boolean;
  extracted_chars?: number;
  document_kind?: "full_book_pdf" | "study_sheet_pdf" | "doc";
}

export interface BookSourcesDossierMeta {
  job_status?: "running" | "ready" | "error";
  job_stage?: string;
  sources_count?: number;
  verdict?: Omit<BookProbeResult, "probe_id" | "sources">;
  job_error?: string | null;
  updated_at?: string;
}

export interface BookProbeResult {
  probe_id: string;
  canonical_title: string;
  canonical_author: string;
  publication_year: string;
  is_classic: boolean;
  is_recent: boolean;
  coverage_level: "rich" | "moderate" | "limited" | "insufficient";
  chapters_available: boolean;
  recommended_summary_mode: BookSummaryMode;
  recommended_max_pages: number;
  recommended_pages: number;
  fetched_pages_count: number;
  total_extracted_chars: number;
  sources_count: number;
  verdict_summary: string;
  warnings: string[];
  decision_model: string;
  sources: BookSource[];
}

export interface BookSummaryPage {
  page_number: number;
  heading: string;
  content: string;
}

export interface BookChapterSummary {
  number: string;
  title: string;
  summary: string;
  key_events?: string[];
  characters_present?: string[];
  places?: string[];
  key_stakes: string;
  key_quote: string;
}

export interface BookSummaryPayload {
  mode: BookSummaryMode;
  target_pages: number;
  overview: string;
  pages: BookSummaryPage[];
  chapters: BookChapterSummary[];
}

export interface BookCharacter {
  name: string;
  role: string;
  portrait: string;
  evolution: string;
  relationships: string;
  key_quote: string;
}

export interface BookPlace {
  name: string;
  description: string;
  symbolism: string;
  key_scenes: string;
}

export interface BookNarrativeStage {
  stage: string;
  detail: string;
}

export interface BookSubplot {
  title: string;
  summary: string;
}

export interface BookPlots {
  main_plot: string;
  narrative_arc: BookNarrativeStage[];
  subplots: BookSubplot[];
  central_conflicts: string[];
}

export type BookEpistemicBasis = "sourced" | "mixed" | "interpreted";

export interface BookEpistemicBlock {
  text: string;
  basis: BookEpistemicBasis;
  source_ref: string;
}

export interface BookEpistemicTakeaway {
  title?: string;
  point: string;
  basis: BookEpistemicBasis;
  source_ref: string;
}

export interface BookPurposeAndTakeaways {
  why_author_wrote: BookEpistemicBlock;
  moral_and_message: BookEpistemicBlock;
  what_it_brings: BookEpistemicBlock;
  key_takeaways: BookEpistemicTakeaway[];
  sources_honesty_note: string;
  verified_by?: "gemini-decision-2" | "generator";
}

export interface BookCritiques {
  historical_reception: string;
  modern_analysis: string;
  strengths: string[];
  debates_and_limits: string[];
  legacy: string;
  purpose_and_takeaways?: BookPurposeAndTakeaways | null;
}

export interface BookEssayTopic {
  question: string;
  axes: string[];
}

export interface BookStylisticDevice {
  device: string;
  effect: string;
  example: string;
}

export interface BookKeyQuote {
  quote: string;
  context: string;
  analysis: string;
}

export interface BookAuthorProfile {
  bio_summary: string;
  dates_and_background: string;
  literary_position: string;
  link_to_book: string;
  other_key_works: string[];
}

export interface BookHistoricalFact {
  date_or_period: string;
  event: string;
  explanation: string;
  link_to_book: string;
}

export interface BookFrenchStudies {
  author_profile?: BookAuthorProfile | null;
  historical_context: string;
  historical_facts?: BookHistoricalFact[];
  style_overview?: string;
  themes: string[];
  essay_topics: BookEssayTopic[];
  stylistic_devices: BookStylisticDevice[];
  key_quotes: BookKeyQuote[];
  comparable_works: string[];
  exam_tips: string[];
}

export interface BookQuizQuestion {
  question: string;
  options: string[];
  correct_index: number;
  hint: string;
  explanation: string;
  category: string;
  focus_mode?: "controle_lecture" | "comprehension";
}

export interface BookFlashcard {
  id: string;
  book_sheet_id: string;
  category: string;
  front: string;
  back: string;
  hint: string;
  ease_factor: number;
  interval_days: number;
  repetitions: number;
  last_reviewed_at: string | null;
  next_review_at: string | null;
  is_due: boolean;
  created_at: string | null;
}

export interface BookSheetSummary {
  id: string;
  title: string;
  author: string;
  publication_year: string;
  genre: string;
  literary_movement: string;
  study_level: BookStudyLevel;
  summary_mode: BookSummaryMode;
  summary_pages: number;
  rating: number | null;
  has_sheet_content?: boolean;
  sources_count?: number;
  sources_job_status?: "running" | "ready" | "error" | null;
  flashcards_count: number;
  due_flashcards_count: number;
  quiz_count: number;
  quiz_best_score_pct: number;
  quiz_attempts_count: number;
  has_notes: boolean;
  created_at: string | null;
  updated_at: string | null;
}

export interface BookSheetDetail extends BookSheetSummary {
  summary: BookSummaryPayload;
  comic_presentation?: BookComicPresentation | null;
  sources_dossier?: BookSourcesDossierMeta | null;
  tutor_chats?: Partial<Record<BookTutorPersona, BookTutorThread>>;
  characters: BookCharacter[];
  places: BookPlace[];
  plots: BookPlots;
  critiques: BookCritiques;
  purpose_and_takeaways?: BookPurposeAndTakeaways | null;
  french_studies: BookFrenchStudies;
  quiz: BookQuizQuestion[];
  sources: BookSource[];
  personal_notes: string;
  flashcards: BookFlashcard[];
}

export interface BookWishlistItem {
  id: string;
  title: string;
  author: string;
  genre: string;
  reason: string;
  added_at: string | null;
}

export interface BookRecommendationItem {
  title: string;
  author: string;
  year: string;
  genre: string;
  length_label: string;
  pitch: string;
  why_it_matches: string;
  critiques_consensus: string;
  pros: string[];
  cons: string[];
}

export interface BookRecommendationsResult {
  mood_prompt?: string;
  summary_intro?: string;
  recommendations?: BookRecommendationItem[];
  sources?: BookSource[];
}

export interface BookReviewsDigest {
  title: string;
  author: string;
  overall_sentiment: string;
  press_summary: string;
  readers_summary: string;
  strengths: string[];
  weaknesses: string[];
  fit_verdict: string;
  recommended_for: string;
  sources: BookSource[];
}

export interface BookTasteProfile {
  genres: string[];
  moods: string[];
  favorite_books: string[];
  favorite_authors: string[];
  dislikes: string;
  preferred_length: BookPreferredLength;
  wishlist: BookWishlistItem[];
  last_recommendations: BookRecommendationsResult;
  rated_favorites: Array<{ title: string; author: string; rating: number }>;
  updated_at: string | null;
}

async function booksRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = withOfflineHeader(init?.headers);
  if (init?.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const res = await fetch(`/api/books${path}`, {
    ...init,
    headers,
    credentials: "same-origin",
  });
  if (res.status === 204) {
    return undefined as T;
  }
  const text = await res.text();
  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      data = { detail: text };
    }
  }
  if (!res.ok) {
    const detail =
      typeof data.detail === "string"
        ? data.detail
        : typeof data.message === "string"
          ? data.message
          : `Erreur HTTP ${res.status}`;
    throw new Error(detail);
  }
  return data as T;
}

export interface BooksBackupStatus {
  has_local_backup: boolean;
  sheets_count: number;
  updated_at: string | null;
}

export async function listBookSheets(): Promise<BookSheetSummary[]> {
  try {
    const data = await booksRequest<{ items: BookSheetSummary[] }>("");
    const items = data.items ?? [];
    saveCachedBookList(items);
    return items;
  } catch (err) {
    const cached = loadCachedBookList();
    if (cached) return cached;
    throw err;
  }
}

export async function getBookSheet(sheetId: string): Promise<BookSheetDetail> {
  try {
    const detail = await booksRequest<BookSheetDetail>(`/${encodeURIComponent(sheetId)}`);
    saveCachedBookSheet(detail);
    return detail;
  } catch (err) {
    const cached = loadCachedBookSheet(sheetId);
    if (cached) return cached;
    throw err;
  }
}

export async function createManualBookSheet(payload: {
  title: string;
  author?: string;
  study_level: BookStudyLevel;
  summary_overview?: string;
  personal_notes?: string;
}): Promise<BookSheetDetail> {
  const detail = await booksRequest<BookSheetDetail>("/manual", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  saveCachedBookSheet(detail);
  return detail;
}

export async function getBooksBackupStatus(): Promise<BooksBackupStatus> {
  return booksRequest<BooksBackupStatus>("/backup-status");
}

export async function downloadBooksBackupJson(): Promise<void> {
  const res = await fetch("/api/books/export", {
    headers: withOfflineHeader(),
  });
  if (!res.ok) {
    throw new Error(`Impossible d'exporter la sauvegarde (HTTP ${res.status})`);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "clair-fiches-de-lecture-backup.json";
  a.click();
  URL.revokeObjectURL(url);
}

export async function importBooksBackupJson(
  backup: Record<string, unknown>,
  mode: "merge" | "replace" = "merge",
): Promise<{ imported_sheets: number; skipped_sheets: number; imported_flashcards: number }> {
  return booksRequest<{ imported_sheets: number; skipped_sheets: number; imported_flashcards: number }>(
    "/import",
    {
      method: "POST",
      body: JSON.stringify({ mode, backup }),
    },
  );
}

export async function restoreLocalBooksBackup(
  mode: "merge" | "replace" = "merge",
): Promise<{ imported_sheets: number; skipped_sheets: number; imported_flashcards: number }> {
  return booksRequest<{ imported_sheets: number; skipped_sheets: number; imported_flashcards: number }>(
    `/restore-local-backup?mode=${encodeURIComponent(mode)}`,
    { method: "POST" },
  );
}

export async function probeBookCoverage(payload: {
  title: string;
  author?: string;
  study_level: BookStudyLevel;
}): Promise<BookProbeResult> {
  return booksRequest<BookProbeResult>("/probe", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function collectBookSources(payload: {
  title: string;
  author?: string;
  study_level: BookStudyLevel;
}): Promise<BookSheetDetail> {
  const detail = await booksRequest<BookSheetDetail>("/collect-sources", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  saveCachedBookSheet(detail);
  return detail;
}

export async function refreshBookSources(sheetId: string): Promise<BookSheetDetail> {
  const detail = await booksRequest<BookSheetDetail>(
    `/${encodeURIComponent(sheetId)}/sources/refresh`,
    { method: "POST" },
  );
  saveCachedBookSheet(detail);
  return detail;
}

export async function toggleBookSource(
  sheetId: string,
  sourceId: string,
  selected: boolean,
): Promise<BookSheetDetail> {
  const detail = await booksRequest<BookSheetDetail>(
    `/${encodeURIComponent(sheetId)}/sources/${encodeURIComponent(sourceId)}`,
    {
      method: "PATCH",
      body: JSON.stringify({ selected }),
    },
  );
  saveCachedBookSheet(detail);
  return detail;
}

export async function addManualBookSource(
  sheetId: string,
  payload: { title?: string; url?: string; text?: string },
): Promise<BookSheetDetail> {
  const detail = await booksRequest<BookSheetDetail>(
    `/${encodeURIComponent(sheetId)}/sources/manual`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
  saveCachedBookSheet(detail);
  return detail;
}

export async function deleteBookSource(sheetId: string, sourceId: string): Promise<BookSheetDetail> {
  const detail = await booksRequest<BookSheetDetail>(
    `/${encodeURIComponent(sheetId)}/sources/${encodeURIComponent(sourceId)}`,
    { method: "DELETE" },
  );
  saveCachedBookSheet(detail);
  return detail;
}

export async function evaluateBookSourcesFormat(sheetId: string): Promise<BookSheetDetail> {
  const detail = await booksRequest<BookSheetDetail>(
    `/${encodeURIComponent(sheetId)}/sources/evaluate`,
    { method: "POST" },
  );
  saveCachedBookSheet(detail);
  return detail;
}

export async function generateBookSheetFromSources(
  sheetId: string,
  payload: {
    study_level?: BookStudyLevel;
    summary_mode: BookSummaryMode;
    summary_pages: number;
  },
): Promise<BookSheetDetail> {
  const detail = await booksRequest<BookSheetDetail>(
    `/${encodeURIComponent(sheetId)}/generate-from-sources`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
  saveCachedBookSheet(detail);
  return detail;
}

export async function generateBookSheet(payload: {
  title: string;
  author?: string;
  study_level: BookStudyLevel;
  summary_mode: BookSummaryMode;
  summary_pages: number;
  probe_id?: string | null;
}): Promise<BookSheetDetail> {
  return booksRequest<BookSheetDetail>("/generate", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function updateBookSheet(
  sheetId: string,
  payload: {
    personal_notes?: string;
    rating?: number;
    clear_rating?: boolean;
    title?: string;
    author?: string;
    study_level?: BookStudyLevel;
  },
): Promise<BookSheetDetail> {
  return booksRequest<BookSheetDetail>(`/${encodeURIComponent(sheetId)}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export async function deleteBookSheet(sheetId: string): Promise<void> {
  await booksRequest<void>(`/${encodeURIComponent(sheetId)}`, {
    method: "DELETE",
  });
  removeCachedBookSheet(sheetId);
}

export async function regenerateBookSummary(
  sheetId: string,
  payload: {
    summary_mode: BookSummaryMode;
    summary_pages: number;
    refresh_web?: boolean;
  },
): Promise<BookSheetDetail> {
  return booksRequest<BookSheetDetail>(`/${encodeURIComponent(sheetId)}/regenerate-summary`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function regenerateBookRevision(
  sheetId: string,
  payload: {
    regenerate_quiz: boolean;
    add_flashcards: boolean;
    count?: BookRevisionCount;
    theme?: BookRevisionTheme;
    quiz_mode?: BookQuizMode;
  },
): Promise<BookSheetDetail> {
  return booksRequest<BookSheetDetail>(`/${encodeURIComponent(sheetId)}/regenerate-revision`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function recordBookQuizResult(sheetId: string, scorePct: number): Promise<BookSheetSummary> {
  return booksRequest<BookSheetSummary>(`/${encodeURIComponent(sheetId)}/quiz-result`, {
    method: "POST",
    body: JSON.stringify({ score_pct: scorePct }),
  });
}

export async function createBookFlashcard(
  sheetId: string,
  payload: { front: string; back: string; hint?: string; category?: string },
): Promise<BookFlashcard> {
  return booksRequest<BookFlashcard>(`/${encodeURIComponent(sheetId)}/flashcards`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function updateBookFlashcard(
  sheetId: string,
  cardId: string,
  payload: { front?: string; back?: string; hint?: string; category?: string },
): Promise<BookFlashcard> {
  return booksRequest<BookFlashcard>(
    `/${encodeURIComponent(sheetId)}/flashcards/${encodeURIComponent(cardId)}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    },
  );
}

export async function deleteBookFlashcard(sheetId: string, cardId: string): Promise<void> {
  return booksRequest<void>(
    `/${encodeURIComponent(sheetId)}/flashcards/${encodeURIComponent(cardId)}`,
    { method: "DELETE" },
  );
}

export async function reviewBookFlashcard(
  sheetId: string,
  cardId: string,
  quality: number,
): Promise<BookFlashcard> {
  return booksRequest<BookFlashcard>(
    `/${encodeURIComponent(sheetId)}/flashcards/${encodeURIComponent(cardId)}/review`,
    {
      method: "POST",
      body: JSON.stringify({ quality }),
    },
  );
}

export async function getBookTasteProfile(): Promise<BookTasteProfile> {
  try {
    const profile = await booksRequest<BookTasteProfile>("/taste-profile");
    saveCachedTasteProfile(profile);
    return profile;
  } catch (err) {
    const cached = loadCachedTasteProfile();
    if (cached) return cached;
    throw err;
  }
}

export async function updateBookTasteProfile(payload: {
  genres?: string[];
  moods?: string[];
  favorite_books?: string[];
  favorite_authors?: string[];
  dislikes?: string;
  preferred_length?: BookPreferredLength;
}): Promise<BookTasteProfile> {
  return booksRequest<BookTasteProfile>("/taste-profile", {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

export async function discoverBooks(moodPrompt: string): Promise<BookRecommendationsResult> {
  return booksRequest<BookRecommendationsResult>("/discover", {
    method: "POST",
    body: JSON.stringify({ mood_prompt: moodPrompt }),
  });
}

export async function lookupBookReviews(payload: {
  title: string;
  author?: string;
}): Promise<BookReviewsDigest> {
  return booksRequest<BookReviewsDigest>("/reviews-lookup", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function addBookWishlistItem(payload: {
  title: string;
  author?: string;
  genre?: string;
  reason?: string;
}): Promise<{ item: BookWishlistItem; wishlist: BookWishlistItem[] }> {
  return booksRequest<{ item: BookWishlistItem; wishlist: BookWishlistItem[] }>("/wishlist", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function removeBookWishlistItem(
  itemId: string,
): Promise<{ wishlist: BookWishlistItem[] }> {
  return booksRequest<{ wishlist: BookWishlistItem[] }>(`/wishlist/${encodeURIComponent(itemId)}`, {
    method: "DELETE",
  });
}

export async function generateBookComic(
  sheetId: string,
  payload: {
    pages_count: number;
    style: BookComicStyle;
    aspect_ratio: BookComicAspectRatio;
  },
): Promise<BookSheetDetail> {
  const detail = await booksRequest<BookSheetDetail>(`/${encodeURIComponent(sheetId)}/comic/generate`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
  saveCachedBookSheet(detail);
  return detail;
}

export async function regenerateBookComicPage(
  sheetId: string,
  pageNumber: number,
  revisionNote = "",
): Promise<BookSheetDetail> {
  const detail = await booksRequest<BookSheetDetail>(
    `/${encodeURIComponent(sheetId)}/comic/pages/${pageNumber}/regenerate`,
    {
      method: "POST",
      body: JSON.stringify({ revision_note: revisionNote }),
    },
  );
  saveCachedBookSheet(detail);
  return detail;
}

export async function retryFailedBookComicPages(sheetId: string): Promise<BookSheetDetail> {
  const detail = await booksRequest<BookSheetDetail>(
    `/${encodeURIComponent(sheetId)}/comic/retry-failed`,
    { method: "POST" },
  );
  saveCachedBookSheet(detail);
  return detail;
}

export async function downloadBookComicPdf(sheetId: string, bookTitle: string): Promise<void> {
  const res = await fetch(`/api/books/${encodeURIComponent(sheetId)}/comic/pdf`, {
    headers: withOfflineHeader(),
  });
  if (!res.ok) {
    throw new Error(`Impossible de télécharger le PDF de la BD (HTTP ${res.status})`);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const slug = bookTitle.toLowerCase().replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").slice(0, 60) || "livre";
  const a = document.createElement("a");
  a.href = url;
  a.download = `${slug}-bd.pdf`;
  a.click();
  URL.revokeObjectURL(url);
}


export async function regenerateBookPurpose(
  sheetId: string,
  refreshWeb = false,
): Promise<BookSheetDetail> {
  return booksRequest<BookSheetDetail>(`/${encodeURIComponent(sheetId)}/regenerate-purpose`, {
    method: "POST",
    body: JSON.stringify({ refresh_web: refreshWeb }),
  });
}

export async function refreshBookSheetWeb(
  sheetId: string,
): Promise<{ sheet: BookSheetDetail; added_sources_count: number }> {
  return booksRequest<{ sheet: BookSheetDetail; added_sources_count: number }>(
    `/${encodeURIComponent(sheetId)}/refresh-web`,
    { method: "POST" },
  );
}

// ------------------------------------------------------------ Tuteurs IA Livre

export async function getBookTutorThread(
  sheetId: string,
  persona: BookTutorPersona,
): Promise<BookTutorThread> {
  return booksRequest<BookTutorThread>(
    `/${encodeURIComponent(sheetId)}/tutors/${encodeURIComponent(persona)}`,
  );
}

export async function updateBookTutorSettings(
  sheetId: string,
  persona: BookTutorPersona,
  payload: { allow_off_book?: boolean; difficulty_level?: number },
): Promise<BookTutorThread> {
  return booksRequest<BookTutorThread>(
    `/${encodeURIComponent(sheetId)}/tutors/${encodeURIComponent(persona)}/settings`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    },
  );
}

export async function ensureBookTutorOpener(
  sheetId: string,
  persona: BookTutorPersona,
  difficultyLevel?: number,
): Promise<{
  created: boolean;
  message: BookTutorMessage;
  socrates_progress?: BookTutorSocratesProgress | null;
}> {
  const path = `/${encodeURIComponent(sheetId)}/tutors/${encodeURIComponent(persona)}/opener`;
  const url = `/api/books${path}`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...withOfflineHeader(),
      ...getAiTierHeadersForUrl(url),
    },
    body: JSON.stringify(difficultyLevel != null ? { difficulty_level: difficultyLevel } : {}),
  });
  const text = await res.text();
  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      data = { detail: text };
    }
  }
  if (!res.ok) {
    const detail =
      typeof data.detail === "string"
        ? data.detail
        : typeof data.message === "string"
          ? data.message
          : `Erreur HTTP ${res.status}`;
    throw new Error(detail);
  }
  return data as {
    created: boolean;
    message: BookTutorMessage;
    socrates_progress?: BookTutorSocratesProgress | null;
  };
}

export async function resetBookTutorThread(
  sheetId: string,
  persona: BookTutorPersona,
): Promise<BookTutorThread> {
  return booksRequest<BookTutorThread>(
    `/${encodeURIComponent(sheetId)}/tutors/${encodeURIComponent(persona)}`,
    { method: "DELETE" },
  );
}

export async function streamBookTutorMessage(
  sheetId: string,
  persona: BookTutorPersona,
  payload: { question: string; difficulty_level?: number },
  onEvent: (ev: BookTutorStreamEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const url = `/api/books/${encodeURIComponent(sheetId)}/tutors/${encodeURIComponent(persona)}/messages`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
      ...withOfflineHeader(),
      ...getAiTierHeadersForUrl(url),
    },
    body: JSON.stringify(payload),
    signal,
  });

  if (!res.ok || !res.body) {
    const errText = await res.text();
    let msg = `Erreur HTTP ${res.status}`;
    if (errText) {
      try {
        const parsed = JSON.parse(errText) as Record<string, unknown>;
        if (typeof parsed.detail === "string") msg = parsed.detail;
        else if (parsed.detail && typeof parsed.detail === "object") {
          const inner = parsed.detail as Record<string, unknown>;
          if (typeof inner.message === "string") msg = inner.message;
        }
      } catch {
        msg = errText.slice(0, 240);
      }
    }
    throw new Error(msg);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const { events, rest } = parseSseEventsFromBuffer(buffer);
    buffer = rest;
    for (const ev of events) {
      onEvent(ev as unknown as BookTutorStreamEvent);
    }
  }

  if (buffer.trim()) {
    const { events } = parseSseEventsFromBuffer(`${buffer}\n\n`);
    for (const ev of events) {
      onEvent(ev as unknown as BookTutorStreamEvent);
    }
  }
}
