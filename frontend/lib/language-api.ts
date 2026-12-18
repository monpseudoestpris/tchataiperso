/**
 * Client API TypeScript strict du Studio Langues (ADR-0014).
 * Requêtes same-origin (proxy Next `/api`) : le cookie de session est envoyé par défaut.
 */

export interface LanguageVariantInfo {
  id: string;
  label: string;
  tts_locale: string;
  stt_language: string;
}

export interface LanguageInfo {
  code: string;
  name_fr: string;
  native_name: string;
  flag: string;
  script: string;
  needs_transliteration: boolean;
  variants: LanguageVariantInfo[];
}

export interface CefrLevel {
  id: string;
  label: string;
  guidance: string;
}

export interface LanguageTheme {
  id: string;
  label: string;
  emoji: string;
  min_level: string;
  max_level: string;
}

export interface LanguageScenario {
  id: string;
  title: string;
  emoji: string;
  min_level: string;
  max_level: string;
  bot_role: string;
  user_role: string;
  objectives: string[];
}

export const CEFR_ORDER = ["A1", "A2", "B1", "B2", "C1", "C2"] as const;

export function isLevelInRange(level: string, minLevel?: string, maxLevel?: string): boolean {
  const cur = CEFR_ORDER.indexOf(level as (typeof CEFR_ORDER)[number]);
  if (cur === -1) return true;
  const min = minLevel ? CEFR_ORDER.indexOf(minLevel as (typeof CEFR_ORDER)[number]) : 0;
  const max = maxLevel ? CEFR_ORDER.indexOf(maxLevel as (typeof CEFR_ORDER)[number]) : CEFR_ORDER.length - 1;
  return cur >= (min === -1 ? 0 : min) && cur <= (max === -1 ? CEFR_ORDER.length - 1 : max);
}

export function formatLevelRange(minLevel?: string, maxLevel?: string): string {
  if (!minLevel) return "";
  if (!maxLevel || maxLevel === minLevel) return minLevel;
  return `${minLevel}–${maxLevel}`;
}

export interface LanguageVoiceInfo {
  id: string;
  name: string;
  tone: string;
  provider?: string;
}

export interface LanguageCatalog {
  languages: LanguageInfo[];
  levels: CefrLevel[];
  themes: LanguageTheme[];
  scenarios: LanguageScenario[];
  voices?: LanguageVoiceInfo[];
  default_voice?: string;
}

export interface QuestItem {
  id: string;
  label: string;
  target: number;
  progress: number;
  reward_xp: number;
  claimed: boolean;
}

export interface BadgeItem {
  id: string;
  label: string;
  desc: string;
  unlocked: boolean;
}

export interface GamificationState {
  xp_level: number;
  xp_in_level: number;
  xp_next_level: number;
  hearts: number;
  max_hearts: number;
  next_heart_seconds: number;
  streak_freezes: number;
  max_freezes: number;
  unopened_chests: number;
  quests: QuestItem[];
  badges: BadgeItem[];
}

export interface PlacementQuestion {
  id: string;
  level: string;
  prompt_fr: string;
  excerpt: string;
  options: string[];
  answer: string;
}

export interface PlacementResult {
  recommended_level: string;
  correct_count: number;
  total_count: number;
  score_pct: number;
  summary_fr: string;
}

export interface LanguageProfile {
  id: string;
  language: string;
  variant: string;
  level: string;
  daily_goal_xp: number;
  xp_total: number;
  xp_today: number;
  streak_days: number;
  last_active_on: string;
  cards_due: number;
  cards_total: number;
  cards_mastered: number;
  gamification?: GamificationState;
  created_at: string | null;
}

export interface VocabWord {
  term: string;
  translation: string;
  transliteration: string;
  emoji: string;
  example: string;
  example_translation: string;
  tip_fr: string;
  image_url?: string;
  thumbnail_url?: string;
}

export type LessonKind = "vocab" | "shadowing" | "course" | "grammar" | "story";

export interface ShadowingSentence {
  sentence: string;
  translation: string;
  transliteration: string;
  focus_fr: string;
}

export interface LessonExample {
  text: string;
  translation: string;
  transliteration: string;
}

export interface CourseSection {
  heading: string;
  body_fr: string;
  examples: LessonExample[];
}

export interface GrammarTable {
  title: string;
  headers: string[];
  rows: string[][];
}

export interface ComprehensionQuestion {
  id: string;
  question_fr: string;
  options: string[];
  answer: string;
  explanation_fr: string;
}

export interface LanguageLesson {
  id: string;
  profile_id: string;
  kind: LessonKind | string;
  theme_id: string;
  theme_label: string;
  level: string;
  title: string;
  best_score_pct: number;
  word_count: number;
  created_at: string | null;
  content?: {
    intro_fr?: string;
    words?: VocabWord[];
    sentences?: ShadowingSentence[];
    summary_fr?: string;
    sections?: CourseSection[];
    pitfalls_fr?: string[];
    rule_fr?: string;
    tables?: GrammarTable[];
    examples?: LessonExample[];
    exceptions_fr?: string[];
    paragraphs?: LessonExample[];
    questions?: ComprehensionQuestion[];
    banner_image_url?: string;
    model_used?: string;
  };
}

export interface PronunciationAnalysis extends PronunciationResult {
  fluency_pct: number;
  intonation_pct: number;
  mispronounced: Array<{ word: string; issue_fr: string; tip_fr: string }>;
  advice_fr: string;
  model_used: string;
}

export type PronunciationDrillStyle = "natural" | "phonetics" | "professional";

export interface PronunciationDrillItem {
  text: string;
  translation: string;
  transliteration: string;
  focus_fr: string;
}

export interface PronunciationSessionPayload {
  title: string;
  intro_fr: string;
  items: PronunciationDrillItem[];
  model_used: string;
}

export type AdvancedQuizItem =
  | {
      id: string;
      kind: "match_pairs";
      pairs: Array<{ id: string; term: string; translation: string; emoji: string; transliteration: string }>;
    }
  | {
      id: string;
      kind: "word_order";
      prompt_fr: string;
      tokens: string[];
      answer_tokens: string[];
      answer: string;
      term: string;
      translation: string;
    }
  | {
      id: string;
      kind: "fill_blank";
      sentence_masked: string;
      prompt_fr: string;
      options: string[];
      answer: string;
      term: string;
      translation: string;
    };

export interface MistakeEntry {
  id: string;
  source: "conversation" | "report" | string;
  conversation_title: string;
  level: string;
  original: string;
  corrected: string;
  explanation_fr: string;
}

export interface MistakeDrill {
  id: string;
  prompt_fr: string;
  sentence_masked: string;
  options: string[];
  answer: string;
  explanation_fr: string;
}

export type QuizKind = "mcq_to_fr" | "mcq_to_target" | "listen_choose" | "listen_type" | "speak";

export interface QuizItem {
  id: string;
  kind: QuizKind;
  term: string;
  translation: string;
  transliteration: string;
  emoji: string;
  options?: string[];
  answer: string;
}

export interface LanguageCard {
  id: string;
  term: string;
  translation: string;
  transliteration: string;
  example: string;
  example_translation: string;
  emoji: string;
  theme_id: string;
  source_kind: string;
  interval_days: number;
  repetitions: number;
  next_review_at: string | null;
}

export interface ProgressDelta {
  gained: number;
  xp_total: number;
  xp_today: number;
  streak_days: number;
}

export interface PronunciationWord {
  word: string;
  status: "ok" | "wrong" | "missing";
  heard: string;
}

export interface PronunciationResult {
  score_pct: number;
  words: PronunciationWord[];
  transcript: string;
  passed: boolean;
}

export interface ConversationCorrection {
  original: string;
  corrected: string;
  explanation_fr: string;
}

export interface ConversationMessage {
  role: "user" | "assistant";
  content: string;
  ts?: string;
  hint_fr?: string;
  corrections?: ConversationCorrection[];
}

export interface ConversationObjective {
  text: string;
  done: boolean;
}

export interface ConversationReport {
  summary_fr: string;
  score_pct: number;
  strengths_fr: string[];
  recurring_errors: Array<{ pattern_fr: string; example: string; fix: string }>;
  new_words: VocabWord[];
  objectives_done: number;
  objectives_total: number;
  corrections_count: number;
}

export interface LanguageConversation {
  id: string;
  profile_id: string;
  scenario_id: string;
  title: string;
  level: string;
  voice: string;
  status: "active" | "finished";
  objectives: ConversationObjective[];
  report: ConversationReport | null;
  turns: number;
  created_at: string | null;
  messages?: ConversationMessage[];
}

export interface ConversationTurnResponse {
  reply: string;
  corrections: ConversationCorrection[];
  hint_fr: string;
  ended: boolean;
  conversation: LanguageConversation;
}

const BASE = "/api/language";

async function readError(res: Response): Promise<Error> {
  let msg = `Erreur ${res.status}`;
  try {
    const err = (await res.json()) as { detail?: unknown };
    if (typeof err?.detail === "string" && err.detail) msg = err.detail;
  } catch {
    // corps d'erreur non JSON
  }
  return new Error(msg);
}

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) throw await readError(res);
  return (await res.json()) as T;
}

function postJson<T>(url: string, body?: unknown): Promise<T> {
  return apiJson<T>(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const enc = encodeURIComponent;

export const fetchLanguageCatalog = () => apiJson<LanguageCatalog>(`${BASE}/catalog`);
export const fetchLanguageProfiles = () => apiJson<LanguageProfile[]>(`${BASE}/profiles`);
export const saveLanguageProfile = (body: {
  language: string;
  variant?: string | null;
  level: string;
  daily_goal_xp?: number;
}) => postJson<LanguageProfile>(`${BASE}/profiles`, body);

export const fetchLessons = (profileId: string, kind?: LessonKind) =>
  apiJson<LanguageLesson[]>(`${BASE}/profiles/${enc(profileId)}/lessons${kind ? `?kind=${enc(kind)}` : ""}`);
export const createLesson = (
  profileId: string,
  body: { kind?: LessonKind; theme_id?: string; theme_label?: string; count?: number; force_regenerate?: boolean },
) => postJson<LanguageLesson>(`${BASE}/profiles/${enc(profileId)}/lessons`, body);
export const fetchLesson = (lessonId: string) => apiJson<LanguageLesson>(`${BASE}/lessons/${enc(lessonId)}`);
export const deleteLesson = (lessonId: string) =>
  apiJson<{ deleted: boolean }>(`${BASE}/lessons/${enc(lessonId)}`, { method: "DELETE" });
export const fetchLessonQuiz = (lessonId: string, size = 10) =>
  apiJson<{ lesson_id: string; items: QuizItem[] }>(`${BASE}/lessons/${enc(lessonId)}/quiz?size=${size}`);
export const fetchLessonAdvancedQuiz = (lessonId: string, size = 8) =>
  apiJson<{ lesson_id: string; items: AdvancedQuizItem[] }>(`${BASE}/lessons/${enc(lessonId)}/advanced-quiz?size=${size}`);
export const completeLesson = (lessonId: string, scorePct: number) =>
  postJson<{ cards_created: number; progress: ProgressDelta; profile: LanguageProfile }>(
    `${BASE}/lessons/${enc(lessonId)}/complete`,
    { score_pct: Math.max(0, Math.min(100, Math.round(scorePct))) },
  );

export const fetchMistakes = (profileId: string, limit = 50) =>
  apiJson<{ items: MistakeEntry[] }>(`${BASE}/profiles/${enc(profileId)}/mistakes?limit=${limit}`);
export const generateMistakeDrills = (profileId: string) =>
  postJson<{ drills: MistakeDrill[] }>(`${BASE}/profiles/${enc(profileId)}/mistakes/drills`);

export const illustrateLesson = (lessonId: string, force = false) =>
  postJson<{ lesson: LanguageLesson; images_added: number }>(
    `${BASE}/lessons/${enc(lessonId)}/illustrate${force ? "?force=true" : ""}`,
  );

export const claimQuest = (profileId: string, questId: string) =>
  postJson<{ reward_xp: number; progress: ProgressDelta; profile: LanguageProfile }>(
    `${BASE}/profiles/${enc(profileId)}/quests/${enc(questId)}/claim`,
  );
export const openChest = (profileId: string) =>
  postJson<{ reward: { kind: string; amount: number; label: string }; profile: LanguageProfile }>(
    `${BASE}/profiles/${enc(profileId)}/chests/open`,
  );
export const spendHeart = (profileId: string) =>
  postJson<{ profile: LanguageProfile }>(`${BASE}/profiles/${enc(profileId)}/hearts/spend`);

export const startPlacement = (profileId: string) =>
  postJson<{ profile_id: string; questions: PlacementQuestion[] }>(`${BASE}/profiles/${enc(profileId)}/placement/start`);
export const submitPlacement = (
  profileId: string,
  answers: Array<{ level: string; correct: boolean }>,
  applyLevel = true,
) =>
  postJson<{ result: PlacementResult; profile: LanguageProfile }>(`${BASE}/profiles/${enc(profileId)}/placement/submit`, {
    answers,
    apply_level: applyLevel,
  });

export async function analyzePronunciationAudio(params: {
  blob: Blob;
  filename: string;
  expected: string;
  language: string;
  variant?: string | null;
}): Promise<PronunciationAnalysis> {
  const form = new FormData();
  form.append("file", params.blob, params.filename);
  form.append("expected", params.expected);
  form.append("language", params.language);
  if (params.variant) form.append("variant", params.variant);
  const res = await fetch(`${BASE}/pronunciation/analyze`, { method: "POST", body: form });
  if (!res.ok) throw await readError(res);
  return (await res.json()) as PronunciationAnalysis;
}

export const generatePronunciationDrills = (
  profileId: string,
  body: {
    mode: "sentences" | "from_words";
    style?: PronunciationDrillStyle;
    theme_id?: string;
    theme_label?: string;
    seed_words?: string[];
    count?: number;
  },
) => postJson<PronunciationSessionPayload>(`${BASE}/profiles/${enc(profileId)}/pronunciation/generate`, body);

export const completePronunciationSession = (
  profileId: string,
  body: { items_practiced: number; average_score_pct: number },
) =>
  postJson<{ progress: ProgressDelta; profile: LanguageProfile }>(
    `${BASE}/profiles/${enc(profileId)}/pronunciation/complete`,
    body,
  );

export const fetchDueCards = (profileId: string, limit = 20) =>
  apiJson<LanguageCard[]>(`${BASE}/profiles/${enc(profileId)}/cards/due?limit=${limit}`);
export const fetchReviewQuiz = (profileId: string, size = 10) =>
  apiJson<{ items: QuizItem[] }>(`${BASE}/profiles/${enc(profileId)}/review-quiz?size=${size}`);
export const reviewCard = (cardId: string, quality: number) =>
  postJson<{ card: LanguageCard; progress: ProgressDelta }>(`${BASE}/cards/${enc(cardId)}/review`, { quality });

export const checkPronunciation = (body: { expected: string; transcript: string; language: string }) =>
  postJson<PronunciationResult>(`${BASE}/pronunciation/check`, body);
export const checkTypedAnswer = (expected: string, given: string) =>
  postJson<{ correct: boolean }>(`${BASE}/answers/check`, { expected, given });

export const fetchConversations = (profileId: string) =>
  apiJson<LanguageConversation[]>(`${BASE}/profiles/${enc(profileId)}/conversations`);
export const startConversation = (profileId: string, body: { scenario_id: string; custom_brief?: string }) =>
  postJson<LanguageConversation>(`${BASE}/profiles/${enc(profileId)}/conversations`, body);
export const fetchConversation = (conversationId: string) =>
  apiJson<LanguageConversation>(`${BASE}/conversations/${enc(conversationId)}`);
export const deleteConversation = (conversationId: string) =>
  apiJson<{ deleted: boolean }>(`${BASE}/conversations/${enc(conversationId)}`, { method: "DELETE" });
export const sendConversationTurn = (conversationId: string, text: string) =>
  postJson<ConversationTurnResponse>(`${BASE}/conversations/${enc(conversationId)}/turn`, { text });
export const finishConversation = (conversationId: string) =>
  postJson<{ conversation: LanguageConversation; cards_created: number; progress: ProgressDelta | null }>(
    `${BASE}/conversations/${enc(conversationId)}/finish`,
  );

export async function fetchLanguageSpeech(
  body: { text: string; language: string; variant?: string | null; voice?: string | null },
  signal?: AbortSignal,
): Promise<Blob> {
  const res = await fetch(`${BASE}/tts`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) throw await readError(res);
  return await res.blob();
}
