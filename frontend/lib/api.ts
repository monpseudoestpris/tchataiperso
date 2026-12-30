import type { ResearchActivity } from "./research-activity";
import type { ChatToolAction } from "./chat-studio-dispatcher";
import {
  getSameDayFinanceCache,
  invalidateSameDayFinanceBucket,
  setSameDayFinanceCache,
} from "./finance-same-day-cache";
import { readOfflineMode } from "./offline-mode-store";

export type { ChatToolAction };

export type SamplingParameters = {
  temperature?: number | null;
  top_p?: number | null;
  top_k?: number | null;
  min_p?: number | null;
  top_a?: number | null;
  presence_penalty?: number | null;
  frequency_penalty?: number | null;
  repetition_penalty?: number | null;
  logit_bias?: Record<string, number> | string | null;
  seed?: number | null;
  reasoning?: "none" | "minimal" | "low" | "medium" | "high" | null;
  reasoning_effort?: "none" | "minimal" | "low" | "medium" | "high" | null;
  verbosity?: "low" | "medium" | "high" | null;
};

export type ModelParameterSpec = {
  name: keyof SamplingParameters;
  label: string;
  role?: string;
  description: string;
  hint: string;
  unavailable_label?: string;
  min?: number;
  max?: number;
  step?: number;
  default: number | string | null;
  type: "float" | "int" | "select" | "json";
  options?: { value: string; label: string }[];
  available: boolean;
};

export type ModelParametersResponse = {
  model: string;
  supported_parameters: string[];
  parameters: ModelParameterSpec[];
};

export type ModelBenchmarkScore = {
  benchmark: string;
  score: string;
};

export type ModelWebSource = {
  title: string;
  url: string;
};

export type ModelProfile = {
  summary_fr: string;
  best_for: string[];
  strengths_fr?: string[];
  limitations_fr?: string;
  benchmarks: ModelBenchmarkScore[];
  competitors: string[];
  source: "curated" | "searxng" | "heuristic";
  updated_at?: string | null;
  web_sources?: ModelWebSource[];
};

export type Model = {
  id: string;
  name: string;
  vision: boolean;
  description?: string;
  context_length?: number;
  pricing?: {
    prompt?: string;
    completion?: string;
    input_cache_read?: string;
    [key: string]: unknown;
  };
  prompt_price_1m?: number;
  completion_price_1m?: number;
  input_cache_read_price_1m?: number | null;
  provider?: string;
  reasoning?: boolean;
  supported_parameters?: string[];
  created?: number | null;
  profile?: ModelProfile;
};
export type ImageModel = {
  id: string;
  name: string;
  provider: "ideogram" | "openrouter" | "google";
  routed_via?: "ideogram" | "google_cloud" | "openrouter";
  pricing_text?: string;
  description?: string;
  supported_aspect_ratios?: string[];
  supported_resolutions?: string[];
  supports_image_editing?: boolean;
  is_top?: boolean;
  created?: number | null;
  profile?: ModelProfile;
};
export type Config = {
  models: Model[];
  default_model: string;
  offline_mode?: boolean;
  image_prompt_model?: string;
  skill_prompt_model?: string;
  image_models?: ImageModel[];
  default_image_model?: string;
  themes?: string[];
  features: {
    chat: boolean;
    google_cloud?: boolean;
    web_search: boolean;
    ocr: boolean;
    image_generation: boolean;
    sound_effects?: boolean;
    music_generation?: boolean;
    voice_studio?: boolean;
    tts?: boolean;
    stt?: boolean;
  };
  voice?: {
    voices: { id: string; name: string; tone: string }[];
    tones?: { id: string; label: string }[];
    default_voice: string;
    default_tone?: string;
    stt_provider: string | null;
  };
  jarvis?: {
    enabled: boolean;
    https_port?: number;
    realtime_model: string;
    default_google_voice: string;
    default_tts_provider: "google" | "elevenlabs" | "none";
    tts_providers: {
      google: boolean;
      elevenlabs: boolean;
    };
    elevenlabs_voices: { id: string; name: string; tone: string }[];
    default_elevenlabs_voice: string;
    default_persona?: string;
    personas?: {
      id: string;
      name: string;
      emoji: string;
      tagline: string;
      default_google_voice: string;
      default_elevenlabs_voice?: string;
      visual_variant:
        | "british_butler"
        | "jarvis_classic"
        | "wall_street_quant"
        | "sherlock"
        | "robot_sarcastique"
        | "philosophe_zen"
        | "coach_spartiate"
        | "savant_excentrique"
        | "commandant_stellaire"
        | "pirate_corsaire"
        | "barman_minuit";
      accent_color: string;
      ring_color: string;
    }[];
    stt_provider: string | null;
    default_routes?: {
      stt: string;
      llm: string;
      tts: string;
    };
  };
  google_cloud_mode?: string;
  search_providers?: string[];
  demo_mode: boolean;
};
export type Attachment = {
  id: string;
  filename: string;
  mime_type: string;
  url: string;
  size?: number;
  extracted_chars?: number;
  has_extraction?: boolean;
  page_count?: number;
  source_url?: string | null;
  analysis_mode?: "ocr" | "vision" | "local" | "finance";
  youtube_meta?: {
    video_id?: string | null;
    author?: string | null;
    duration?: string | null;
    lang_label?: string | null;
    has_transcript?: boolean | null;
    transcript_segments?: number | null;
    transcript_chars?: number | null;
    saved_video_id?: string | null;
  } | null;
  finance_meta?: {
    symbol?: string;
    short_name?: string;
    long_name?: string;
    price?: number;
    currency?: string;
    change_percent?: number;
    exchange?: string;
    url?: string;
    provider?: string;
    source_label?: string;
    eod_bars?: EodBar[];
    financial_stats?: FinancialStats;
  } | null;
};
export type LayerizeTextBlock = {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  angle?: number;
  font_name?: string;
  font_alternatives?: string[];
  font_size?: number;
  line_height?: number;
  color?: string;
  alignment?: string;
  formatting?: string[];
  role?: string;
};
export type GeneratedImage = {
  id: string;
  prompt: string;
  aspect_ratio: string;
  filename: string;
  mime_type: string;
  size: number;
  url: string;
  download_url: string;
  created_at: string;
  edit_action?: string;
  text_blocks?: LayerizeTextBlock[];
  layers?: GeneratedImage[];
  compiled_prompt?: string;
  output_width?: number;
  output_height?: number;
};

export type Nb3ImageSize = "1K" | "2K" | "4K" | "8K";
export type Nb3ThinkingLevel = "MINIMAL" | "MEDIUM" | "HIGH";
export type Nb3BackgroundMode = "AUTO" | "OPAQUE" | "TRANSPARENT";

export type UpscaleModelId =
  | "auto"
  | "topaz-standard-2"
  | "topaz-text-refine"
  | "topaz-wonder-3-5"
  | "topaz-wonder-4"
  | "topaz-bloom-2"
  | "topaz-redefine"
  | "nano-banana-pro"
  | "nano-banana-3";

export type UpscaleFactor = "x2" | "x4" | "x8";
export type UpscaleResolutionTier = "1K" | "2K" | "4K" | "8K";

export type UpscaleModelSpec = {
  id: UpscaleModelId;
  name: string;
  kind: "automatic" | "faithful" | "detail" | "creative" | "regenerate";
  kind_label: string;
  description: string;
  supported_factors: UpscaleFactor[];
  supported_tiers: UpscaleResolutionTier[];
  max_side_px: number | null;
  max_megapixels: number | null;
  supports_prompt: boolean;
  supports_autoprompt: boolean;
  supports_creativity: boolean;
  supports_color_preservation: boolean;
  supports_enhancement_strength: boolean;
  supports_topaz_controls: boolean;
  supports_redefine_controls: boolean;
  supports_seed: boolean;
  routed_via?: string;
};

export type UpscaleImagePayload = {
  model: UpscaleModelId;
  reference_image_data?: string;
  source_image_id?: string;
  upscale_factor?: UpscaleFactor;
  resolution_tier?: UpscaleResolutionTier;
  thinking_level?: Nb3ThinkingLevel;
  prompt?: string;
  autoprompt?: boolean;
  creativity?: number;
  color_preservation?: boolean;
  enhancement_strength?: "low" | "medium" | "high";
  strength?: number;
  sharpen?: number;
  denoise?: number;
  fix_compression?: number;
  texture?: number;
  detail?: boolean;
  detail_strength?: number;
  face_enhancement?: boolean;
  face_enhancement_strength?: number;
  face_enhancement_creativity?: number;
  subject_detection?: "all" | "foreground" | "background";
  seed?: number;
};

export type CreateSvgPayload = {
  engine?: "ideogram" | "nano-banana-3";
  operation: "generate" | "vectorize";
  prompt?: string;
  reference_image_data?: string;
  source_image_id?: string;
  aspect_ratio?: string;
  quality?: "low" | "medium" | "high";
  mode?: "auto" | "simple" | "detailed";
  shape_density?: number;
  color_variety?: number;
  use_gradient?: boolean;
  seed?: number;
  thinking_level?: Nb3ThinkingLevel;
};

export type ComicLayoutId = "strip-3" | "grid-4" | "page-6" | "single";
export type ComicToneId = "humor" | "adventure" | "slice_of_life" | "satire" | "educational";
export type ComicLanguageId = "fr" | "en" | "es" | "de" | "none";

export type ComicCharacter = {
  name: string;
  appearance: string;
};

export type ComicPanel = {
  shot: string;
  description: string;
  dialogue: string;
  caption: string;
  sfx: string;
};

export type ComicStoryboardResponse = {
  title: string;
  layout: ComicLayoutId;
  aspect_ratio: string;
  tone: ComicToneId;
  language: ComicLanguageId;
  characters: ComicCharacter[];
  panels: ComicPanel[];
  compiled_prompt: string;
  negative_prompt: string;
};

export type RenderComicPayload = {
  title: string;
  layout: ComicLayoutId;
  aspect_ratio: string;
  language: ComicLanguageId;
  model: string;
  characters: ComicCharacter[];
  panels: ComicPanel[];
  style_summary: string;
  style_do: string[];
  style_dont: string[];
  custom_prompt?: string;
  reference_image_data?: string;
  source_image_id?: string;
  image_weight?: number;
  image_size?: Nb3ImageSize;
  thinking_level?: Nb3ThinkingLevel;
  grounding_search?: boolean;
};
export type SoundMetadata = {
  provider?: string;
  model_bare?: string;
  generated_lyrics?: string;
  lyrics?: string;
  negative_prompt?: string;
  seed?: number;
  voice_name?: string;
  voice_name_b?: string;
  speaker_mode?: "single" | "dialogue";
  tone?: string;
  language_code?: string;
  sfx_mode?: string;
  [key: string]: unknown;
};

export type GeneratedSound = {
  id: string;
  sound_type?: "sound_effect" | "music" | "voice";
  prompt: string;
  english_prompt?: string;
  duration_seconds?: number | null;
  prompt_influence?: number | null;
  output_format: string;
  loop?: boolean;
  instrumental?: boolean | null;
  model_id?: string | null;
  provider?: "google_vertex" | "elevenlabs" | string;
  metadata?: SoundMetadata;
  filename: string;
  mime_type: string;
  size: number;
  url: string;
  download_url: string;
  created_at: string;
};

export type SoundModelOption = {
  id: string;
  name: string;
  badge: string;
  provider: "google_vertex" | "elevenlabs";
  desc: string;
  available: boolean;
  min_duration?: number;
  max_duration?: number;
  default_duration?: number;
  supports_vocals?: boolean;
  supports_lyrics?: boolean;
  supports_negative_prompt?: boolean;
  supports_seed?: boolean;
  supports_loop?: boolean;
  supports_prompt_influence?: boolean;
  supports_multi_speaker?: boolean;
  supports_tone?: boolean;
  supports_expressive_tags?: boolean;
  default_format?: string;
  multilingual?: boolean;
};

export type SoundModelsCatalog = {
  music: SoundModelOption[];
  voice: SoundModelOption[];
  sound_effect: SoundModelOption[];
  voices: { id: string; name: string; tone: string }[];
  tones: { id: string; label: string }[];
  languages: { code: string; label: string }[];
  providers: {
    google_vertex: boolean;
    elevenlabs: boolean;
  };
  defaults: {
    music: string;
    voice: string;
    sound_effect: string;
  };
};
export type DocumentExtraction = {
  version: 1;
  model: string;
  pages: {
    index: number;
    markdown: string;
    method: "ocr" | "vision" | "local";
    vision_description: string;
    images: {
      id: string;
      annotation: { image_type: string; description: string; visible_text: string } | null;
    }[];
  }[];
  annotations: { title: string; summary: string }[];
  warnings: string[];
};
export interface StageModelsConfig {
  plan_model?: string;
  search_model?: string;
  expert_model?: string;
  synthesis_model?: string;
  audit_model?: string;
}

export type Source = {
  title: string;
  url: string;
  snippet?: string;
  query?: string;
  provider?: string;
  search_notice?: string;
  auto_search_reason?: string;
  img_src?: string;
  thumbnail_src?: string;
  image_source?: string;
  resolution?: string;
  media_type?: "web" | "image";
  studio_action?: ChatToolAction;
};
export type AgentPersonaConfig = {
  id?: string;
  name: string;
  role: string;
  model: string;
  prompt: string;
  avatar: string;
  color: string;
};

export type MultiAgentConfig = {
  mode: "synthesis" | "debate" | "dialectic" | "contradictory";
  agents: AgentPersonaConfig[];
  rounds: number;
  use_selected_model?: boolean;
};

export type AgentTeam = {
  id: string;
  name: string;
  description: string;
  mode: "synthesis" | "debate" | "dialectic" | "contradictory";
  agents: AgentPersonaConfig[];
  created_at?: string;
  updated_at?: string;
};

export type SavedAgentPersona = {
  id: string;
  name: string;
  role: string;
  category: string;
  avatar: string;
  color: string;
  prompt: string;
  model?: string;
  created_at?: string;
  updated_at?: string;
};

export type AgentTeamsResponse = {
  teams: AgentTeam[];
  personas?: SavedAgentPersona[];
  templates: Array<{
    id: string;
    name: string;
    role: string;
    category?: string;
    avatar: string;
    color: string;
    prompt: string;
  }>;
  preset_teams: Array<{
    id: string;
    name: string;
    description: string;
    mode: "synthesis" | "debate" | "dialectic" | "contradictory";
    agents: AgentPersonaConfig[];
  }>;
};

export type Message = { id: string; role: string; content: string; thought?: string; created_at: string; attachments: Attachment[]; sources: Source[]; deep_search_report_id?: string | null; learn_report_id?: string | null };
export type DeepSearchReport = {
  id: string;
  user_id: string;
  conversation_id?: string | null;
  message_id?: string | null;
  title: string;
  topic: string;
  markdown_content: string;
  html_content?: string;
  sources: Source[];
  sources_count: number;
  created_at: string;
  html_url: string;
  pdf_url?: string;
  download_url?: string;
};
export type Flashcard = {
  id: number;
  category: string;
  recto: string;
  verso: string;
};

export type QuizQuestion = {
  id: number;
  question: string;
  options: string[];
  answer: number;
  explanation: string;
};

export type LearnReport = {
  id: string;
  user_id: string;
  conversation_id?: string | null;
  message_id?: string | null;
  title: string;
  topic: string;
  markdown_content: string;
  html_content?: string;
  sources: Source[];
  sources_count: number;
  created_at: string;
  html_url: string;
  pdf_url?: string;
  download_url?: string;
  flashcards?: Flashcard[];
  quiz?: QuizQuestion[];
};
export type Skill = {
  id: string;
  name: string;
  prompt: string;
  creativity?: number | null;
  sampling_params?: SamplingParameters | null;
  created_at: string;
  updated_at: string;
};
export type BlogCard = {
  title: string;
  text: string;
  url: string;
  source_name: string;
  tag: string;
  color: "blue" | "emerald" | "purple" | "amber" | "rose" | "cyan" | string;
  category?: "news" | "facts" | "images" | "videos" | "tips" | "stats" | "quotes" | "concepts" | string;
  image_url?: string;
  video_url?: string;
  video_embed_url?: string;
};
export type BlogPost = {
  id: string;
  blog_id: string;
  title: string;
  summary: string;
  trends?: string[];
  content: string;
  cards?: BlogCard[];
  sources: Source[];
  created_at: string;
};
export type BlogThemeSourceItem = {
  name: string;
  domain: string;
  kind: "primary" | "journal" | "blog";
  url?: string;
};
export type BlogThemeCategoryDef = {
  id: string;
  group: string;
  label: string;
  emoji: string;
  description: string;
  sample_prompts?: string[];
  sources: BlogThemeSourceItem[];
};
export type BlogDesignConfig = {
  preset?: string | null;
  surface?: "auto" | "alabaster" | "pure" | "sepia" | "slate" | "obsidian";
  accent?: string;
  custom_accent?: string | null;
  typography?: "editorial" | "press" | "literary" | "modern" | "technical";
  layout?: "magazine" | "editorial" | "bento" | "newsletter" | "gallery";
  header_style?: "journal" | "hero" | "minimal" | "split";
  card_style?: "hairline" | "elevated" | "glass" | "borderless";
  card_tint?: "monochrome" | "subtle" | "editorial";
  radius?: "sharp" | "soft" | "rounded";
  density?: "airy" | "balanced" | "compact";
  font_scale?: "sm" | "md" | "lg";
  reading_width?: "narrow" | "normal" | "wide";
  cover_image_url?: string | null;
  cover_height?: "compact" | "medium" | "tall";
  tagline?: string | null;
  author_name?: string | null;
  kicker?: string | null;
  show_trends?: boolean;
  show_images?: boolean;
  show_badges?: boolean;
  show_sources?: boolean;
  show_reading_time?: boolean;
};

export type Blog = {
  id: string;
  title: string;
  prompt: string;
  auto_refresh: boolean;
  theme?: string;
  topic_category?: string;
  categories?: string[];
  design_config?: BlogDesignConfig;
  created_at: string;
  updated_at: string;
  posts_count: number;
  latest_post?: {
    id: string;
    title: string;
    summary: string;
    created_at: string;
  } | null;
  posts?: BlogPost[];
};

export type PageTopicItem = {
  id: string;
  title: string;
  description: string;
  category: string;
  recommended: boolean;
  detail_level?: number;
  output_format?: "auto" | "text" | "list" | "table" | "cards" | "timeline";
};

export type ProposePageTopicsResponse = {
  suggested_title: string;
  summary: string;
  topics: PageTopicItem[];
};

export type PageWizardQuestion = {
  id: string;
  question: string;
  options: string[];
  allow_multiple?: boolean;
  recommended_option?: string | null;
};

export type PageWizardCriteria = {
  suggested_title: string;
  refined_prompt: string;
  author_persona: string;
  visual_description: string;
  page_type: string;
  target_audience: string;
  editorial_tone: string;
  format_priorities: string[];
  mandatory_sections: string[];
  creative_freedom: "low" | "medium" | "high";
  orientation: "portrait" | "landscape";
  layout_style: "tabs" | "single_page" | "print_sheet" | "a4_1p" | "a4_2p" | "cheat_sheet" | "auto";
  text_density: number;
  interactivity: "auto" | "high" | "none";
  include_quiz: boolean;
  include_svg: boolean;
  theme_palette: string;
  visual_style: string;
  animation_engine: "auto" | "both" | "aos" | "gsap" | "none";
  font_family: string;
  text_effects: string[];
  web_search: boolean;
  multipass_exhaustive?: boolean;
};

export type PageWizardInterviewResponse = {
  status: "questions" | "ready";
  assistant_message: string;
  questions: PageWizardQuestion[];
  criteria: PageWizardCriteria;
};

import type { BrickExecutionResult, PageBrick } from "./canvas-bricks";
import type { AppDiagram } from "./canvas-diagram";

export type { AppDiagram, BrickExecutionResult, PageBrick };

export type WebPageCanvasFile = {
  path: string;
  language: string;
  content: string;
};

export type WebPageVersion = {
  id: string;
  page_id: string;
  version_number: number;
  prompt_used: string;
  html_content?: string;
  canvas_files?: WebPageCanvasFile[];
  created_at: string;
};

export type WebPage = {
  id: string;
  user_id: string;
  title: string;
  slug: string;
  kind?: "page" | "app";
  bricks?: PageBrick[];
  public_token: string;
  is_published: boolean;
  created_at: string;
  updated_at: string;
  versions_count: number;
  latest_version_number: number;
  latest_html?: string;
  latest_prompt?: string;
  latest_canvas_files?: WebPageCanvasFile[];
  versions?: WebPageVersion[];
};

export type Conversation = {
  id: string;
  title: string;
  model: string;
  theme?: string;
  keywords?: string[];
  topic_space_id?: string | null;
  is_pinned?: boolean;
  creativity?: number | null;
  sampling_params?: SamplingParameters | null;
  created_at: string;
  updated_at: string;
  summary?: string | null;
  messages?: Message[];
  skills?: Skill[];
  visual_docs?: VisualDocSummary[];
};
export type TopicType = "learning" | "project" | "interest" | "personal";
export type TopicMemoryStatus = "discussed" | "in_progress" | "needs_review" | "provisional_mastery" | "validated";

export type TopicMemory = {
  id: string;
  topic_space_id: string;
  fact: string;
  category: string;
  status: TopicMemoryStatus;
  confidence: number;
  source_message_id?: string | null;
  user_verified: boolean;
  is_archived: boolean;
  created_at: string;
  updated_at: string;
};

export type TopicEvent = {
  id: string;
  topic_space_id: string;
  event_type: string;
  title: string;
  details: Record<string, unknown>;
  created_at: string;
};

export type TopicResourceType = "link" | "document" | "note";

export type TopicResource = {
  id: string;
  topic_space_id: string;
  title: string;
  resource_type: TopicResourceType;
  url?: string | null;
  content: string;
  created_at: string;
  updated_at: string;
};

export type TopicSpace = {
  id: string;
  user_id: string;
  title: string;
  icon: string;
  topic_type: TopicType;
  objective: string;
  current_resume_context: string;
  suggested_next_step: string;
  created_at: string;
  updated_at: string;
  conversations_count: number;
  memories_count: number;
  resources_count?: number;
  conversations?: Conversation[];
  memories?: TopicMemory[];
  events?: TopicEvent[];
  resources?: TopicResource[];
};
export type Memory = { id: string; content: string; created_at: string };
export type PromptPreset = {
  id: string;
  title: string;
  description: string;
  prompt: string;
};

export type UserSettings = {
  system_prompt: string;
  prompt_cache_enabled: boolean;
  auto_memory_enabled: boolean;
  default_voice?: string;
  disabled_modules?: string[];
  default_system_prompt: string;
  prompt_presets: PromptPreset[];
};

export type UpdateUserSettings = {
  system_prompt?: string;
  prompt_cache_enabled?: boolean;
  auto_memory_enabled?: boolean;
  default_voice?: string;
  disabled_modules?: string[];
};

export type AdminApiKeyOriginStatus = "active_vault" | "active_env" | "missing";

export type AdminApiKeyItem = {
  key_name: string;
  env_name: string;
  label: string;
  description: string;
  is_llm_key: boolean;
  status: AdminApiKeyOriginStatus;
  has_env_fallback: boolean;
  updated_at?: string | null;
};

export type AdminApiKeysResponse = {
  demo_mode: boolean;
  baseline_demo_mode: boolean;
  items: AdminApiKeyItem[];
};

export type TestAdminApiKeyResponse = {
  key_name: string;
  valid: boolean;
  detail: string;
};

export async function fetchAdminApiKeys(signal?: AbortSignal): Promise<AdminApiKeysResponse> {
  return api<AdminApiKeysResponse>("/settings/api-keys", { signal });
}

export async function updateAdminApiKeys(payload: {
  current_password: string;
  keys?: Record<string, string>;
  clear_keys?: string[];
}): Promise<AdminApiKeysResponse> {
  return api<AdminApiKeysResponse>("/settings/api-keys", {
    method: "PATCH",
    body: JSON.stringify({
      current_password: payload.current_password,
      keys: payload.keys ?? {},
      clear_keys: payload.clear_keys ?? [],
    }),
  });
}

export async function testAdminApiKey(payload: {
  key_name: string;
  candidate_value?: string | null;
}): Promise<TestAdminApiKeyResponse> {
  return api<TestAdminApiKeyResponse>("/settings/api-keys/test", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export type AuthUser = {
  id: string;
  username: string;
  is_admin: boolean;
  family_group_id?: string | null;
  family_group_name?: string | null;
  system_prompt?: string;
  prompt_cache_enabled?: boolean;
  auto_memory_enabled?: boolean;
  default_voice?: string | null;
  disabled_modules?: string[];
};
export type FamilyMember = {
  id: string;
  username: string;
  is_admin: boolean;
  active: boolean;
  is_current: boolean;
};
export type FamilyGroupInfo = {
  id: string | null;
  name: string | null;
  members: FamilyMember[];
};
export type AdminUser = AuthUser & { active: boolean; created_at: string };
export type QaCacheHitMeta = {
  qa_id: string;
  visual_doc_id: string;
  original_question: string;
  score: number;
  match_source: "exact" | "semantic" | "lexical" | string;
};

export type VisualDocQAItem = {
  id: string;
  visual_doc_id: string;
  question: string;
  answer: string;
  model: string;
  work_language: string;
  hit_count: number;
  is_pinned: boolean;
  created_at: string;
  updated_at: string;
  score?: number;
  is_exact_match?: boolean;
};

export type StreamEvent =
  | { type: "meta"; data: { user_message: Message; assistant_message_id: string } }
  | { type: "status"; data: { message: string } }
  | { type: "thought"; data: { text: string } }
  | { type: "research_activity"; data: ResearchActivity }
  | { type: "tool_action"; data: ChatToolAction }
  | { type: "delta"; data: { text: string } }
  | {
      type: "done";
      data: {
        message: Message;
        conversation: Conversation;
        qa_cache_hit?: QaCacheHitMeta | null;
        deep_search_report_id?: string | null;
        learn_report_id?: string | null;
        tool_actions?: ChatToolAction[];
        memories?: Memory[];
        new_memories?: string[];
        deleted_memories?: string[];
        topic_space_update?: {
          topic_id?: string | null;
          title?: string | null;
          icon?: string | null;
          new_memories?: Array<{ fact: string; status: string; category?: string }>;
          resume_context?: string | null;
          suggested_next_step?: string | null;
        } | null;
      };
    }
  | { type: "error"; data: { message: string } };

import { ApiError, api, errorMessage, isAbortError, responseError } from "./api-client";
import type { FundamentalsSchedule } from "./finance-api";

export { ApiError, api, errorMessage, isAbortError };
export * from "./finance-api";
export * from "./finance-portfolio-api";
export * from "./dynamic-components";

export function skillToSlug(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Parses complete SSE frames while retaining partial UTF-8 and multiline data. */
export async function streamMessage(
  conversationId: string,
  body: {
    content: string;
    model: string;
    web_search: boolean;
    auto_web_search?: boolean;
    web_search_mode?: "auto" | "always" | "off";
    deep_search?: boolean;
    deep_search_queries?: string[];
    learn_mode?: boolean;
    learn_mode_queries?: string[];
    detail_level?: number;
    stage_models?: StageModelsConfig;
    code_mode?: boolean;
    finance_mode?: boolean;
    multi_agent?: boolean;
    multi_agent_config?: MultiAgentConfig;
    attachment_ids: string[];
    skill_ids?: string[];
    visual_doc_ids?: string[];
    interaction_id?: string;
    plan_feedback?: string;
    auto_memory_enabled?: boolean;
    followup_questions?: boolean;
    creativity?: number | null;
    sampling_params?: SamplingParameters | null;
    canvas_files?: { path: string; language: string; content: string }[];
    bypass_qa_cache?: boolean;
    force_qa_id?: string;
  },
  signal: AbortSignal,
  onEvent: (event: StreamEvent) => void,
) {
  const response = await fetch(`/api/conversations/${conversationId}/messages`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
      ...(readOfflineMode() ? { "X-Clair-Offline": "1" } : {}),
    },
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok) throw await responseError(response);
  if (!response.body) throw new Error("Le serveur ne fournit aucun flux de réponse.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let completed = false;
  function consume(frame: string) {
    let event = "message";
    const lines: string[] = [];
    for (const line of frame.split(/\r?\n/)) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      if (line.startsWith("data:")) lines.push(line.slice(5).replace(/^ /, ""));
    }
    if (!lines.length) return;
    const data = JSON.parse(lines.join("\n"));
    if (["meta", "status", "thought", "research_activity", "tool_action", "delta", "done", "error"].includes(event)) {
      if (event === "done") completed = true;
      if (event === "error") throw new Error(data.message ?? "La génération a échoué.");
      onEvent({ type: event, data } as StreamEvent);
    }
  }
  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      let match: RegExpMatchArray | null;
      while ((match = buffer.match(/\r?\n\r?\n/))) {
        const index = match.index!;
        consume(buffer.slice(0, index));
        buffer = buffer.slice(index + match[0].length);
      }
      if (done) break;
    }
    if (buffer.trim()) consume(buffer);
    if (!completed) throw new Error("La connexion a été interrompue avant la fin de la réponse. Votre message a peut-être été enregistré ; rechargez la conversation avant de le renvoyer.");
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export async function attachUrl(url: string, saveToLibrary = true): Promise<Attachment> {
  return api<Attachment>("/attachments/url", {
    method: "POST",
    body: JSON.stringify({ url, save_to_library: saveToLibrary }),
  });
}

export type SavedVideoAnalysis = {
  id: string;
  action: string;
  label: string;
  prompt?: string;
  markdown: string;
  model?: string;
  created_at: string;
};

export type SavedVideoAction =
  | "summarize"
  | "summarize_and_analyze"
  | "analyze"
  | "key_points"
  | "study"
  | "translate_fr"
  | "custom";

export type SavedVideoSummary = {
  id: string;
  video_id: string;
  channel_id: string;
  published_at: string;
  is_unread: boolean;
  url: string;
  title: string;
  author: string;
  duration: string;
  lang_label: string;
  thumbnail_url: string;
  has_transcript: boolean;
  transcript_segments: number;
  transcript_chars: number;
  has_summary: boolean;
  summary_action: string;
  summary_model: string;
  summary_preview: string;
  analyses_count: number;
  created_at: string;
  updated_at: string;
};

export type SavedVideoDetail = SavedVideoSummary & {
  transcript_markdown: string;
  summary_markdown: string;
  analyses: SavedVideoAnalysis[];
};

export type YouTubeChannelSubscription = {
  id: string;
  channel_id: string;
  title: string;
  handle: string;
  url: string;
  thumbnail_url: string;
  default_action: "none" | SavedVideoAction;
  custom_prompt: string;
  exclude_shorts: boolean;
  unread_count: number;
  videos_count: number;
  last_checked_at: string | null;
  created_at: string;
  updated_at: string;
};

export type YouTubeChannelCandidate = {
  channel_id: string;
  title: string;
  handle: string;
  subscribers?: string;
  url: string;
  thumbnail_url: string;
  description: string;
};

export type YouTubeRefreshResponse = {
  refreshed_channels: number;
  new_videos_count: number;
  summarized_count: number;
  pending_transcript_count: number;
  errors: Array<{ channel_id: string; title: string; detail: string }>;
  new_videos: SavedVideoSummary[];
  channels: YouTubeChannelSubscription[];
};

export type YouTubeBackfillResponse = {
  channel: YouTubeChannelSubscription | null;
  requested_count: number;
  imported_count: number;
  already_present_count: number;
  summarized_count: number;
  videos: SavedVideoSummary[];
  channels: YouTubeChannelSubscription[];
};

export async function fetchSavedVideos(query = "", channelId = ""): Promise<SavedVideoSummary[]> {
  const params = new URLSearchParams();
  if (query.trim()) params.set("q", query.trim());
  if (channelId.trim()) params.set("channel_id", channelId.trim());
  const qs = params.toString();
  return api<SavedVideoSummary[]>(`/videos${qs ? `?${qs}` : ""}`);
}

export async function fetchSavedVideo(savedVideoId: string): Promise<SavedVideoDetail> {
  return api<SavedVideoDetail>(`/videos/${savedVideoId}`);
}

export async function importSavedVideo(
  body: {
    url: string;
    action?: "none" | SavedVideoAction;
    custom_prompt?: string;
    model?: string | null;
  },
  options?: { signal?: AbortSignal },
): Promise<SavedVideoDetail> {
  return api<SavedVideoDetail>("/videos", {
    method: "POST",
    body: JSON.stringify(body),
    signal: options?.signal,
  });
}

export async function generateSavedVideoAnalysis(
  savedVideoId: string,
  body: {
    action: SavedVideoAction;
    custom_prompt?: string;
    model?: string | null;
  },
  options?: { signal?: AbortSignal },
): Promise<SavedVideoDetail> {
  return api<SavedVideoDetail>(`/videos/${savedVideoId}/generate`, {
    method: "POST",
    body: JSON.stringify(body),
    signal: options?.signal,
  });
}

export async function updateSavedVideo(
  savedVideoId: string,
  body: {
    title?: string;
    summary_markdown?: string;
    summary_action?: string;
    summary_model?: string;
    summary_prompt?: string;
    is_unread?: boolean;
  },
): Promise<SavedVideoDetail> {
  return api<SavedVideoDetail>(`/videos/${savedVideoId}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export async function attachSavedVideoToChat(savedVideoId: string): Promise<Attachment> {
  return api<Attachment>(`/videos/${savedVideoId}/attach`, {
    method: "POST",
  });
}

export async function deleteSavedVideo(savedVideoId: string): Promise<void> {
  await api<void>(`/videos/${savedVideoId}`, { method: "DELETE" });
}

export async function fetchYoutubeChannels(): Promise<YouTubeChannelSubscription[]> {
  return api<YouTubeChannelSubscription[]>("/videos/channels");
}

export async function resolveYoutubeChannel(query: string): Promise<{ candidates: YouTubeChannelCandidate[] }> {
  return api<{ candidates: YouTubeChannelCandidate[] }>("/videos/channels/resolve", {
    method: "POST",
    body: JSON.stringify({ query }),
  });
}

export async function subscribeYoutubeChannel(body: {
  channel_id: string;
  title?: string;
  handle?: string;
  url?: string;
  thumbnail_url?: string;
  initial_import_count?: number;
  default_action?: "none" | SavedVideoAction;
  custom_prompt?: string;
  exclude_shorts?: boolean;
  model?: string | null;
}): Promise<{
  channel: YouTubeChannelSubscription;
  imported_videos: SavedVideoSummary[];
  already_subscribed: boolean;
}> {
  return api("/videos/channels", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function updateYoutubeChannel(
  channelDbId: string,
  body: {
    default_action?: "none" | SavedVideoAction;
    custom_prompt?: string;
    exclude_shorts?: boolean;
  },
): Promise<YouTubeChannelSubscription> {
  return api<YouTubeChannelSubscription>(`/videos/channels/${channelDbId}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export async function deleteYoutubeChannel(channelDbId: string): Promise<void> {
  await api<void>(`/videos/channels/${channelDbId}`, { method: "DELETE" });
}

export async function refreshYoutubeChannels(body: {
  channel_id?: string | null;
  model?: string | null;
} = {}): Promise<YouTubeRefreshResponse> {
  return api<YouTubeRefreshResponse>("/videos/channels/refresh", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function backfillYoutubeChannelVideos(
  channelDbId: string,
  body: {
    count: number;
    action?: "none" | SavedVideoAction;
    custom_prompt?: string;
    model?: string | null;
  },
): Promise<YouTubeBackfillResponse> {
  return api<YouTubeBackfillResponse>(`/videos/channels/${channelDbId}/backfill`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export type ShutdownStatus = {
  shutting_down: boolean;
  active_chat_streams: number;
  finance_sync_running: boolean;
  running_in_docker: boolean;
  main_db_dialect: string;
};

export type PrepareShutdownResult = {
  status: string;
  shutting_down: boolean;
  running_in_docker: boolean;
  finance_sync_stopped: boolean;
  active_chat_streams_remaining: number;
  warehouse_checkpoint: {
    checkpointed: boolean;
    exists: boolean;
    busy: number;
    log_frames: number;
    checkpointed_frames: number;
  };
  finance_backup_ok?: boolean;
  finance_backup_counts?: Record<string, number>;
  main_db_flushed: boolean;
  process_stopping: boolean;
};

export async function fetchShutdownStatus(): Promise<ShutdownStatus> {
  return api<ShutdownStatus>("/system/shutdown-status");
}

export async function prepareAppShutdown(stopProcess = false): Promise<PrepareShutdownResult> {
  return api<PrepareShutdownResult>("/system/prepare-shutdown", {
    method: "POST",
    body: JSON.stringify({ stop_process: stopProcess }),
  });
}

export async function resumeAppAfterShutdown(): Promise<{ status: string; shutting_down: boolean }> {
  return api<{ status: string; shutting_down: boolean }>("/system/resume", {
    method: "POST",
  });
}

export async function fetchBlogs(): Promise<Blog[]> {
  return api<Blog[]>("/blogs");
}

export async function fetchBlog(blogId: string): Promise<Blog> {
  return api<Blog>(`/blogs/${blogId}`);
}

export async function fetchBlogThemeCategories(): Promise<BlogThemeCategoryDef[]> {
  return api<BlogThemeCategoryDef[]>("/blogs/theme-categories");
}

export async function improveBlogPrompt(body: {
  prompt: string;
  topic_category?: string;
  categories?: string[];
}): Promise<{ prompt: string; topic_category: string }> {
  return api<{ prompt: string; topic_category: string }>("/blogs/improve-prompt", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function createBlog(
  body: {
    prompt: string;
    title?: string;
    auto_refresh?: boolean;
    theme?: string;
    topic_category?: string;
    categories?: string[];
    design_config?: BlogDesignConfig;
  },
  options?: { signal?: AbortSignal },
): Promise<Blog> {
  return api<Blog>("/blogs", {
    method: "POST",
    body: JSON.stringify(body),
    signal: options?.signal,
  });
}

export async function updateBlog(
  blogId: string,
  body: {
    title?: string;
    prompt?: string;
    auto_refresh?: boolean;
    theme?: string;
    topic_category?: string;
    categories?: string[];
    design_config?: BlogDesignConfig;
  },
): Promise<Blog> {
  return api<Blog>(`/blogs/${blogId}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export async function deleteBlog(blogId: string): Promise<void> {
  return api<void>(`/blogs/${blogId}`, {
    method: "DELETE",
  });
}

export async function refreshBlog(
  blogId: string,
  options?: { signal?: AbortSignal },
): Promise<{ blog: Blog; new_post: BlogPost }> {
  return api<{ blog: Blog; new_post: BlogPost }>(`/blogs/${blogId}/refresh`, {
    method: "POST",
    signal: options?.signal,
  });
}

export async function deleteBlogPost(blogId: string, postId: string): Promise<void> {
  return api<void>(`/blogs/${blogId}/posts/${postId}`, {
    method: "DELETE",
  });
}

export type SearxngImageResult = {
  title: string;
  img_src: string;
  thumbnail_src: string;
  url: string;
  source: string;
};

export async function searchBlogImages(query: string): Promise<SearxngImageResult[]> {
  return api<SearxngImageResult[]>(`/blogs/search-images?q=${encodeURIComponent(query)}`);
}

export type SearxngVideoResult = {
  title: string;
  url: string;
  video_url: string;
  video_embed_url: string;
  thumbnail_url: string;
  image_url: string;
  content: string;
  source: string;
};

export async function searchBlogVideos(query: string): Promise<SearxngVideoResult[]> {
  return api<SearxngVideoResult[]>(`/blogs/search-videos?q=${encodeURIComponent(query)}`);
}

export async function updateBlogPostCards(blogId: string, postId: string, cards: BlogCard[]): Promise<BlogPost> {
  return api<BlogPost>(`/blogs/${blogId}/posts/${postId}`, {
    method: "PATCH",
    body: JSON.stringify({ cards }),
  });
}

export async function fetchWebPages(): Promise<WebPage[]> {
  return api<WebPage[]>("/pages");
}

export async function fetchWebPage(pageId: string): Promise<WebPage> {
  return api<WebPage>(`/pages/${pageId}`);
}

export async function proposeWebPageTopics(payload: {
  prompt: string;
  title?: string;
  conversation_id?: string;
  page_type?: string;
  target_audience?: string;
  editorial_tone?: string;
  format_priorities?: string[];
  mandatory_sections?: string[];
  author_persona?: string;
  visual_description?: string;
  layout_style?: string;
  model?: string;
  web_search?: boolean;
}): Promise<ProposePageTopicsResponse> {
  return api<ProposePageTopicsResponse>("/pages/propose-topics", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function interviewWebPageWizard(payload: {
  prompt?: string;
  title?: string;
  conversation_id?: string;
  messages?: { role: "user" | "assistant"; content: string }[];
  model?: string;
  force_finalize?: boolean;
}): Promise<PageWizardInterviewResponse> {
  return api<PageWizardInterviewResponse>("/pages/wizard/interview", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function createWebPage(payload: {
  prompt: string;
  title?: string;
  conversation_id?: string;
  model?: string;
  kind?: "page" | "app";
  page_type?: string;
  target_audience?: string;
  editorial_tone?: string;
  format_priorities?: string[];
  mandatory_sections?: string[];
  author_persona?: string;
  visual_description?: string;
  creative_freedom?: "low" | "medium" | "high";
  orientation?: "portrait" | "landscape";
  layout_style?: "tabs" | "single_page" | "print_sheet" | "a4_1p" | "a4_2p" | "cheat_sheet" | "auto";
  text_density?: number;
  interactivity?: "auto" | "high" | "none";
  include_quiz?: boolean;
  include_svg?: boolean;
  theme_palette?: string;
  visual_style?: string;
  animation_engine?: "auto" | "both" | "aos" | "gsap" | "none";
  font_family?: string;
  text_effects?: string[];
  selected_topics?: PageTopicItem[];
  html_content?: string;
  canvas_files?: WebPageCanvasFile[];
  bricks?: PageBrick[];
  web_search?: boolean;
  multipass_exhaustive?: boolean;
}): Promise<WebPage> {
  return api<WebPage>("/pages", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function updateWebPage(
  pageId: string,
  payload: {
    title?: string;
    is_published?: boolean;
    kind?: "page" | "app";
    bricks?: PageBrick[];
    html_content?: string;
    canvas_files?: WebPageCanvasFile[];
    prompt_used?: string;
  }
): Promise<WebPage> {
  return api<WebPage>(`/pages/${pageId}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export async function executePageBrick(payload: {
  page_id?: string;
  brick_id?: string;
  brick?: PageBrick;
  inputs: Record<string, unknown>;
  model?: string;
}): Promise<BrickExecutionResult> {
  return api<BrickExecutionResult>("/pages/bricks/execute", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function proposeAppDiagram(payload: {
  prompt: string;
  title?: string;
  model?: string;
}): Promise<AppDiagram> {
  return api<AppDiagram>("/pages/diagram/propose", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export type DiagramInterviewQuestion = {
  id: string;
  question: string;
  options: string[];
};

export type DiagramInterviewResponse = {
  status: "questions" | "ready";
  assistant_message: string;
  selected_brick_ids: string[];
  questions: DiagramInterviewQuestion[];
  diagram: AppDiagram | null;
};

export async function interviewAppDiagram(payload: {
  messages: { role: "user" | "assistant"; content: string }[];
  available_templates?: { templateId: string; name: string; tagline: string }[];
  model?: string;
  force_finalize?: boolean;
}): Promise<DiagramInterviewResponse> {
  return api<DiagramInterviewResponse>("/pages/diagram/interview", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function deleteWebPage(pageId: string): Promise<void> {
  return api<void>(`/pages/${pageId}`, {
    method: "DELETE",
  });
}

export async function refineWebPage(
  pageId: string,
  payload: { instruction: string; model?: string; web_search?: boolean }
): Promise<WebPage> {
  return api<WebPage>(`/pages/${pageId}/refine`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function restoreWebPageVersion(
  pageId: string,
  versionId: string
): Promise<WebPage> {
  return api<WebPage>(`/pages/${pageId}/versions/${versionId}/restore`, {
    method: "POST",
  });
}


export type PlanResearchResponse = {
  queries: string[];
  plan_text?: string;
  interaction_id?: string;
};

export async function planDeepSearch(
  conversationId: string | null | undefined,
  content: string,
  stage_models?: StageModelsConfig,
  model?: string,
  interaction_id?: string,
): Promise<PlanResearchResponse> {
  const url = conversationId ? `/conversations/${conversationId}/deep-search/plan` : "/deep-search/plan";
  const res = await api<PlanResearchResponse>(url, {
    method: "POST",
    body: JSON.stringify({ content, stage_models, model, interaction_id }),
  });
  return {
    queries: res.queries || [],
    plan_text: res.plan_text,
    interaction_id: res.interaction_id,
  };
}

export async function fetchDeepSearchReports(): Promise<DeepSearchReport[]> {
  return api<DeepSearchReport[]>("/deep-search/reports");
}

export async function fetchDeepSearchReport(id: string): Promise<DeepSearchReport> {
  return api<DeepSearchReport>(`/deep-search/reports/${id}`);
}

export async function deleteDeepSearchReport(id: string): Promise<void> {
  return api<void>(`/deep-search/reports/${id}`, {
    method: "DELETE",
  });
}

export async function createReportFromMessage(messageId: string): Promise<DeepSearchReport> {
  return api<DeepSearchReport>(`/deep-search/reports/from-message/${messageId}`, {
    method: "POST",
  });
}

export async function planLearnMode(
  conversationId: string | null | undefined,
  content: string,
  stage_models?: StageModelsConfig,
  model?: string,
  interaction_id?: string,
): Promise<PlanResearchResponse> {
  const url = conversationId ? `/conversations/${conversationId}/learn/plan` : "/learn/plan";
  const res = await api<PlanResearchResponse>(url, {
    method: "POST",
    body: JSON.stringify({ content, stage_models, model, interaction_id }),
  });
  return {
    queries: res.queries || [],
    plan_text: res.plan_text,
    interaction_id: res.interaction_id,
  };
}

export async function fetchLearnReports(): Promise<LearnReport[]> {
  return api<LearnReport[]>("/learn/reports");
}

export async function fetchLearnReport(id: string): Promise<LearnReport> {
  return api<LearnReport>(`/learn/reports/${id}`);
}

export async function deleteLearnReport(id: string): Promise<void> {
  return api<void>(`/learn/reports/${id}`, {
    method: "DELETE",
  });
}

export async function createLearnReportFromMessage(messageId: string): Promise<LearnReport> {
  return api<LearnReport>(`/learn/reports/from-message/${messageId}`, {
    method: "POST",
  });
}

export async function fetchSoundModels(): Promise<SoundModelsCatalog> {
  return api<SoundModelsCatalog>("/sounds/models");
}

export async function fetchGeneratedSounds(type?: "sound_effect" | "music" | "voice"): Promise<GeneratedSound[]> {
  const query = type ? `?type=${type}` : "";
  return api<GeneratedSound[]>(`/sounds${query}`);
}

export async function createGeneratedSound(payload: {
  prompt: string;
  sound_type?: "sound_effect" | "music" | "voice";
  duration_seconds?: number | null;
  prompt_influence?: number | null;
  output_format?: string;
  loop?: boolean;
  instrumental?: boolean | null;
  model_id?: string | null;
  negative_prompt?: string | null;
  lyrics?: string | null;
  seed?: number | null;
  voice_name?: string | null;
  voice_name_b?: string | null;
  speaker_mode?: "single" | "dialogue" | null;
  tone?: string | null;
  language_code?: string | null;
}): Promise<GeneratedSound> {
  return api<GeneratedSound>("/sounds", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function improveSoundPrompt(payload: {
  prompt: string;
  sound_type?: "sound_effect" | "music" | "voice";
  style_keywords?: string;
  duration_hint?: number | null;
  loop?: boolean;
  instrumental?: boolean | null;
  model?: string;
  model_id?: string | null;
  speaker_mode?: "single" | "dialogue" | null;
  tone?: string | null;
  language_code?: string | null;
}): Promise<{ prompt: string }> {
  return api<{ prompt: string }>("/sounds/improve", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function translateSoundPrompt(payload: {
  prompt: string;
  sound_type?: "sound_effect" | "music" | "voice";
}): Promise<{ prompt: string }> {
  return api<{ prompt: string }>("/sounds/translate", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function generateMusicLyrics(payload: {
  prompt: string;
  duration_seconds?: number | null;
  existing_lyrics?: string | null;
  revision_note?: string | null;
  language?: string | null;
  model?: string;
}): Promise<{ lyrics: string }> {
  return api<{ lyrics: string }>("/sounds/lyrics", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function deleteGeneratedSound(id: string): Promise<void> {
  return api<void>(`/sounds/${id}`, {
    method: "DELETE",
  });
}

export type ClozeTestItem = {
  id: number;
  sentence: string;
  text_with_blanks: string;
  missing_words: string[];
  hints?: string[];
  options?: string[];
  explanation?: string;
};

export type StudyMaterialRequest = {
  kind: "flashcards" | "quiz" | "cloze" | "all";
  count: number;
  difficulty: "easy" | "medium" | "hard";
  topic?: string;
  course_text?: string;
  conversation_id?: string;
};

export type StudyMaterialResponse = {
  kind: "flashcards" | "quiz" | "cloze" | "all";
  count: number;
  difficulty: "easy" | "medium" | "hard";
  topic: string;
  flashcards: Flashcard[];
  questions: QuizQuestion[];
  cloze_items?: ClozeTestItem[];
};

export async function generateStudyMaterial(
  conversationId: string | null | undefined,
  payload: StudyMaterialRequest,
  init?: RequestInit
): Promise<StudyMaterialResponse> {
  const url = conversationId ? `/conversations/${conversationId}/study` : "/study/generate";
  return api<StudyMaterialResponse>(url, {
    method: "POST",
    body: JSON.stringify(payload),
    ...init,
  });
}

export type GeneratedPersona = {
  name: string;
  role: string;
  avatar: string;
  color: string;
  prompt: string;
  suggested_model?: string;
};

export async function generateAiPersona(payload: {
  name_or_concept: string;
  model?: string;
}): Promise<GeneratedPersona> {
  return api<GeneratedPersona>("/agent-teams/generate-persona", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export type EodBar = {
  date: string;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number | null;
  adjusted_close?: number | null;
  raw_close?: number | null;
  volume: number | null;
};

export type FinancialStats = {
  valuation: {
    market_cap?: string;
    market_cap_raw?: number | null;
    pe_trailing?: string;
    pe_forward?: string;
    peg_ratio?: string;
    price_to_book?: string;
    enterprise_value?: string;
    ev_to_ebitda?: string;
    beta?: string;
    trailing_eps?: string;
    forward_eps?: string;
    dividend_rate?: string;
    dividend_yield?: string;
    payout_ratio?: string;
    w52_high?: string;
    w52_low?: string;
  };
  profitability: {
    total_revenue?: string;
    total_revenue_raw?: number | null;
    revenue_growth?: string;
    gross_margin?: string;
    operating_margin?: string;
    profit_margin?: string;
    ebitda?: string;
    ebitda_raw?: number | null;
    net_income?: string;
    free_cashflow?: string;
    operating_cashflow?: string;
    roe?: string;
    roa?: string;
  };
  balance_sheet: {
    total_cash?: string;
    total_debt?: string;
    debt_to_equity?: string;
    current_ratio?: string;
    quick_ratio?: string;
    book_value?: string;
  };
  analysts: {
    recommendation?: string;
    opinions_count?: number | null;
    target_mean?: string;
    target_high?: string;
    target_low?: string;
    upside_potential_pct?: number | null;
  };
  profile: {
    sector?: string;
    industry?: string;
    country?: string;
    employees?: string;
    website?: string;
    summary?: string;
  };
};

export type WarehouseStats = {
  eod_bars_count?: number;
  annual_periods_count?: number;
  quarterly_periods_count?: number;
  db_size_bytes?: number;
};

export type NextEarningsInfo = {
  report_date: string;
  fiscal_date: string;
  timing: string;
  timing_code: "before_market" | "after_market" | "";
  currency: string;
  eps_estimate: number | null;
  days_until: number;
};

export type TickerSyncStatus = {
  canonical_symbol: string;
  state: "fresh" | "idle" | "syncing" | "done" | "error" | string;
  status: "idle" | "syncing" | "done" | "error" | string;
  syncing: boolean;
  stage?: string;
  stage_label?: string;
  progress_pct?: number;
  generation: number;
  stale_parts?: string[];
  is_initial_sync?: boolean;
  updated_at?: string | null;
  error?: string | null;
};

export type FinancialDashboardData = {
  symbol: string;
  eod_ticker: string;
  yahoo_symbol: string;
  short_name: string;
  long_name: string;
  price: number | null;
  currency: string;
  change: number | null;
  change_percent: number | null;
  open: number | null;
  high: number | null;
  low: number | null;
  previous_close: number | null;
  volume: number | null;
  exchange: string;
  country?: string | null;
  isin?: string | null;
  has_eod: boolean;
  has_yahoo: boolean;
  fundamentals_source?: string;
  warehouse_stats?: WarehouseStats;
  eod_bars: EodBar[];
  financial_stats: FinancialStats;
  url_eod: string;
  url_yahoo: string;
  next_earnings?: NextEarningsInfo | null;
  sync_status?: TickerSyncStatus;
};

export type StatementRow = { key: string; label: string; values: (number | null)[] };
export type StatementRatio = StatementRow & { format: "pct" | "x" };
export type StatementPeriod = {
  dates: string[];
  income: StatementRow[];
  balance: StatementRow[];
  cashflow: StatementRow[];
  ratios: StatementRatio[];
};
export type EarningsHistoryRow = {
  date: string;
  report_date?: string | null;
  currency?: string | null;
  eps_actual: number | null;
  eps_estimate: number | null;
  eps_difference: number | null;
  surprise_pct: number | null;
};
export type UncleStockStatementColumn = {
  key: string;
  label: string;
  kind: "fy" | "ttm" | "recent" | "q";
  date: string;
};
export type UncleStockFormulaTerm = {
  label_en: string;
  label_fr: string;
  op: string;
  unit: "currency" | "pct" | "per_share" | "int" | "ratio";
  values: (number | null)[];
};
export type UncleStockStatementRow = {
  key: string;
  code: string;
  label_en: string;
  label_fr: string;
  submetric: string;
  unit: "currency" | "pct" | "per_share" | "int" | "ratio";
  is_total: boolean;
  subsection_en?: string | null;
  subsection_fr?: string | null;
  tone: "neutral" | "flow" | "pct_pos";
  formula?: string | null;
  description?: string | null;
  formula_terms?: UncleStockFormulaTerm[] | null;
  values: (number | null)[];
};
export type UncleStockStatementSection = {
  key: string;
  title_en: string;
  title_fr: string;
  rows: UncleStockStatementRow[];
};
export type UncleStockStatementPeriod = {
  columns: UncleStockStatementColumn[];
  balance_columns: UncleStockStatementColumn[];
  income: UncleStockStatementSection[];
  balance: UncleStockStatementSection[];
  cashflow: UncleStockStatementSection[];
};
export type UncleStockSummaryCell = {
  display: string;
  tone: "neutral" | "pos" | "neg";
  arrow?: "up" | "down" | null;
  raw?: number | null;
};
export type UncleStockSummaryRow = {
  key: string;
  label_en: string;
  label_fr: string;
  left: UncleStockSummaryCell | null;
  right: UncleStockSummaryCell | null;
};
export type UncleStockSummaryPayload = {
  currency: string;
  reporting_currency: string;
  stock: UncleStockSummaryRow[];
  key_fundamentals: UncleStockSummaryRow[];
};
export type UncleStockStatementsPayload = {
  currency: string;
  annual: UncleStockStatementPeriod;
  quarterly: UncleStockStatementPeriod;
  summary: UncleStockSummaryPayload;
};
export type FinancialStatements = {
  symbol: string;
  canonical_symbol?: string;
  currency?: string;
  reporting_currency?: string;
  source_provider?: string;
  source_label?: string;
  cached?: boolean;
  updated_at?: string | null;
  warehouse_stats?: WarehouseStats;
  annual: StatementPeriod;
  quarterly: StatementPeriod;
  earnings_history?: EarningsHistoryRow[];
  highlights?: Record<string, string | number | null>;
  unclestock?: UncleStockStatementsPayload;
  sync_status?: TickerSyncStatus;
};

export async function fetchFinanceStatements(
  symbol: string,
  refresh = false,
  backgroundSync = false,
): Promise<FinancialStatements> {
  if (!refresh) {
    const cached = getSameDayFinanceCache<FinancialStatements>("statements", symbol);
    if (cached) return cached;
  } else {
    invalidateSameDayFinanceBucket("statements", symbol);
  }
  const qs = new URLSearchParams({ symbol });
  if (refresh) qs.set("refresh", "true");
  if (backgroundSync && !refresh) qs.set("background_sync", "true");
  const res = await api<FinancialStatements>(`/finance/statements?${qs.toString()}`);
  if (!res.sync_status?.syncing) {
    setSameDayFinanceCache("statements", [symbol, res.symbol || ""].filter(Boolean), res);
  }
  return res;
}

export type AnnualComputedHistoryRow = {
  fiscal_year: string;
  period_date: string;
  ref_price: number | null;
  scores: Record<string, number | null>;
  intrinsic: Record<string, number | null>;
};

export type AnnualComputedHistoryResponse = {
  symbol: string;
  currency: string;
  rows: AnnualComputedHistoryRow[];
};

export async function fetchFinanceAnnualHistory(
  symbol: string,
  refresh = false,
): Promise<AnnualComputedHistoryResponse> {
  if (!refresh) {
    const cached = getSameDayFinanceCache<AnnualComputedHistoryResponse>("annualHistory", symbol);
    if (cached) return cached;
  } else {
    invalidateSameDayFinanceBucket("annualHistory", symbol);
  }
  const qs = new URLSearchParams({ symbol });
  if (refresh) qs.set("refresh", "true");
  const res = await api<AnnualComputedHistoryResponse>(`/finance/annual-history?${qs.toString()}`);
  setSameDayFinanceCache("annualHistory", [symbol, res.symbol || ""].filter(Boolean), res);
  return res;
}

export type FinanceRange = "1d" | "1w" | "1m" | "3m" | "6m" | "1y" | "2y" | "5y" | "10y" | "max";

export async function fetchFinanceDetails(
  query: string,
  range: FinanceRange = "1m",
  refresh = false,
  backgroundSync = false,
  signal?: AbortSignal,
): Promise<FinancialDashboardData> {
  const isIntraday = range === "1d" || range === "1w";
  const cacheId = `${query.trim()}::${range}`;
  if (!refresh && !isIntraday) {
    const cached = getSameDayFinanceCache<FinancialDashboardData>("details", cacheId);
    if (cached) return cached;
  } else if (refresh) {
    invalidateSameDayFinanceBucket("details", query);
  }
  const qs = new URLSearchParams({ query, range });
  if (refresh) qs.set("refresh", "true");
  if (backgroundSync && !refresh) qs.set("background_sync", "true");
  const res = await api<FinancialDashboardData>(`/finance/details?${qs.toString()}`, signal ? { signal } : undefined);
  if (!isIntraday && !res.sync_status?.syncing) {
    const aliases = [
      cacheId,
      res.symbol ? `${res.symbol}::${range}` : "",
      res.eod_ticker ? `${res.eod_ticker}::${range}` : "",
      res.yahoo_symbol ? `${res.yahoo_symbol}::${range}` : "",
    ].filter(Boolean);
    setSameDayFinanceCache("details", aliases, res);
  }
  return res;
}

export async function fetchTickerSyncStatus(symbol: string): Promise<TickerSyncStatus> {
  const qs = new URLSearchParams({ symbol });
  return api<TickerSyncStatus>(`/finance/ticker-sync/status?${qs.toString()}`);
}

export type DossierMetricRow = {
  key: string;
  label: string;
  format: string;
  values: (number | null)[];
  yoy: (number | null)[];
};

export type DossierScoreCriteria = {
  key: string;
  label: string;
  values: (number | null)[];
  avg?: number;
};

export type FinancialDossier = {
  symbol: string;
  currency: string;
  reporting_currency?: string;
  source_provider: string;
  source_label: string;
  warehouse_stats?: WarehouseStats;
  fundamentals_schedule?: FundamentalsSchedule | null;
  sync_status?: TickerSyncStatus;
  header: {
    name: string;
    logo_url?: string | null;
    cap_category: string;
    market_cap: number | null;
    dividend_yield_pct: number | null;
    beta: number | null;
    ih_score: number | null;
    ih_quality: string;
    ih_trend: string;
    price_dynamics: string;
    sector?: string | null;
    industry?: string | null;
    employees?: number | null;
    website?: string;
    address?: string;
    isin?: string | null;
    description?: string;
  };
  capital_valuation: {
    shares_outstanding: number | null;
    float_pct: number | null;
    insiders_pct: number | null;
    institutions_pct: number | null;
    short_ratio: number | null;
    short_pct_float: number | null;
    pe_ttm: number | null;
    pe_forward: number | null;
    peg: number | null;
    pb: number | null;
    ev_ebitda: number | null;
    ev_revenue: number | null;
    op_margin_ttm: number | null;
    net_margin_ttm: number | null;
    gross_margin_ttm: number | null;
    roe_ttm: number | null;
    roa_ttm: number | null;
    rev_growth_q_yoy: number | null;
    eps_growth_q_yoy: number | null;
    price: number | null;
    target_price: number | null;
    mma50: number | null;
    mma200: number | null;
    low_52w: number | null;
    high_52w: number | null;
  };
  performance: {
    horizons: { key: string; label: string; pct: number | null }[];
  };
  performance_chart: { date: string; price: number; adj_price: number; index_100: number }[];
  risk: {
    horizons: string[];
    rf_rates_pct?: number[];
    metrics: { key: string; label: string; format: string; group: string; values: (number | null)[] }[];
  };
  stakeholders: {
    analysts: {
      total: number;
      strong_buy: number;
      buy: number;
      hold: number;
      sell: number;
      strong_sell: number;
      target_price: number | null;
      rating: number | null;
      recommendation?: string | null;
      trend_history?: {
        period: string;
        strong_buy: number;
        buy: number;
        hold: number;
        sell: number;
        strong_sell: number;
        total: number;
        avg_reco: number | null;
      }[];
    };
    officers: { name: string; title: string; age: number | null }[];
    insiders: {
      date: string;
      report_date?: string;
      name: string;
      relation: string;
      transaction_code?: string;
      acquired_disposed?: string;
      action: string;
      action_code?: string;
      shares: number | null;
      price: number | null;
      amount: number | null;
      signed_amount: number | null;
      post_shares?: number | null;
      sec_link?: string;
    }[];
    insiders_net_amount: number | null;
    funds: { name: string; date: string; shares: number | null; weight_pct: number | null; change_pct: number | null }[];
    institutions: { name: string; date: string; shares: number | null; weight_pct: number | null; change_pct: number | null }[];
  };
  annual_tables: {
    years: string[];
    dates: string[];
    summary: DossierMetricRow[];
    profitability: DossierMetricRow[];
    solvency: DossierMetricRow[];
    distribution: DossierMetricRow[];
    efficiency: DossierMetricRow[];
    ih_score: {
      years: string[];
      criteria: DossierScoreCriteria[];
      trend_criteria: DossierScoreCriteria[];
      latest_score: number | null;
      quality_label?: string;
      trend: string;
    };
    piotroski: {
      years: string[];
      criteria: DossierScoreCriteria[];
      scores: number[];
      latest_score: number | null;
    };
    altman: {
      years: string[];
      criteria: DossierScoreCriteria[];
      scores: (number | null)[];
      latest_score: number | null;
    };
  };
  dividends_matrix: {
    years: number[];
    rows: { year: number; months: (number | null)[]; total: number | null }[];
  };
  statements: {
    annual: StatementPeriod;
    quarterly: StatementPeriod;
    earnings_history: EarningsHistoryRow[];
  };
  news?: {
    source: string;
    provider: string;
    updated_at?: string | null;
    items: DossierNewsItem[];
    opinion?: StockNewsOpinion | null;
    sentiment_summary?: {
      avg_normalized: number;
      latest_normalized: number;
      latest_date: string;
      article_count: number;
      days_covered: number;
      series: { date: string; normalized: number; count: number }[];
    } | null;
  };
  historical_market_cap?: {
    latest_value: number;
    latest_date: string;
    min_value: number;
    max_value: number;
    points: { date: string; value: number }[];
  } | null;
  earnings_calendar?: {
    report_date: string;
    fiscal_date: string;
    timing: string;
    currency: string;
    estimate: number | null;
    actual: number | null;
    difference: number | null;
    surprise_pct: number | null;
  }[];
  macro_context?: {
    country_iso3: string;
    country_name: string;
    gdp_growth_pct?: { value: number; date: string } | null;
    inflation_pct?: { value: number; date: string } | null;
    unemployment_pct?: { value: number; date: string } | null;
    us_treasury?: {
      date: string;
      rate_52w_pct: number | null;
      rate_13w_pct: number | null;
      rate_4wk_pct: number | null;
      risk_free_pct: number;
    } | null;
  } | null;
  intrinsic_valuation?: IntrinsicValuationPayload | null;
  uncle_stock_scores?: UncleStockScoresPayload | null;
  uncle_stock_catalog?: UncleStockCatalogPayload | null;
  fund_profile?: FundProfileData | null;
  ai_analysis: FinanceAiAnalysisRecord | null;
  ai_history?: FinanceAiAnalysisRecord[];
};

export type FundWeightedEntry = {
  name: string;
  code?: string;
  weight_pct: number | null;
  sector?: string;
  country?: string;
};

export type FundProfileData = {
  is_fund: boolean;
  name: string;
  isin: string | null;
  exchange: string;
  fund_type: string;
  category: string | null;
  fund_family: string | null;
  currency: string | null;
  country: string | null;
  inception_date: string | null;
  expense_ratio_pct: number | null;
  net_assets: number | null;
  yield_pct: number | null;
  morningstar_rating: number | null;
  morningstar_category: string | null;
  beta: number | null;
  description: string | null;
  website: string | null;
  asset_allocation: FundWeightedEntry[];
  sector_weights: FundWeightedEntry[];
  world_regions: FundWeightedEntry[];
  top_holdings: FundWeightedEntry[];
};

export interface UncleStockScoreComponent {
  name: string;
  input: number | string | boolean | null;
  transformed_input: number | string | null;
  weight: number | null;
  contribution: number | null;
}

export interface UncleStockScoreResult {
  id: string;
  name: string;
  category: string;
  unit: string;
  available: boolean;
  raw_score: number | string | null;
  clamped_score: number | string | null;
  normalized_score: number | null;
  final_score: number | string | null;
  display_value: string;
  components: UncleStockScoreComponent[];
  warnings: string[];
  summary: string;
  source_version: string;
}

export interface UncleStockScoreItem {
  id: string;
  name: string;
  category: string;
  unit: string;
  available: boolean;
  verified: UncleStockScoreResult;
  documented: UncleStockScoreResult;
}

export interface UncleStockScoresPayload {
  available: boolean;
  source_version: string;
  summary: {
    advice_verified: string;
    advice_documented: string;
    categories: string;
    uncle_stock_score_verified: number | null;
    uncle_stock_score_documented: number | null;
    quality_score: number | null;
    value_score: number | null;
    financial_health_score: number | null;
    trap_score: number | null;
  };
  items: UncleStockScoreItem[];
}

export interface IntrinsicAggregate {
  intrinsic_value: number;
  price_to_iv: number | null;
  margin_of_safety_pct: number | null;
  weight_used: number;
  weight_max: number;
  methods_used: number;
  methods_total: number;
}

export interface IntrinsicMethodResult {
  id: string;
  name: string;
  category: "weighted" | "complementary";
  weight: number;
  unclestock_value: number | null;
  corrected_value: number | null;
  status_unclestock: "valid" | "excluded" | "unavailable";
  status_corrected: "valid" | "excluded" | "unavailable";
  price_to_iv_unclestock: number | null;
  margin_of_safety_unclestock_pct: number | null;
  price_to_iv_corrected: number | null;
  margin_of_safety_corrected_pct: number | null;
  exclusion_reason?: string | null;
  warnings: string[];
  assumptions: string[];
  intermediates: Record<string, number | string | null>;
}

export interface IntrinsicValuationPayload {
  available: boolean;
  reason?: string;
  currency?: string;
  country_iso3?: string;
  current_price?: number | null;
  shares?: number | null;
  cost_of_capital: Record<string, number | null>;
  growth_inputs?: Record<string, number | null>;
  owner_returns: Record<string, number | null>;
  summary: {
    unclestock: IntrinsicAggregate | null;
    corrected: IntrinsicAggregate | null;
  };
  methods: IntrinsicMethodResult[];
  scenarios: {
    key: string;
    label: string;
    growth_pct: number;
    wacc_pct: number;
    intrinsic_value: number | null;
    margin_of_safety_pct: number | null;
  }[];
  sensitivity: {
    growth_headers_pct: number[];
    rows: {
      wacc_pct: number;
      cells: { growth_pct: number; wacc_pct: number; value: number | null; undervalued: boolean }[];
    }[];
  } | null;
}

export interface UncleStockCatalogSubmetrics {
  yr_avg?: string | null;
  avg_5y?: string | null;
  wavg_5y?: string | null;
  growth_1y?: string | null;
  rcagr_67?: string | null;
  sd_5y?: string | null;
  cv_5y?: string | null;
}

export interface UncleStockCatalogItem {
  id: string;
  category: string;
  section: string;
  name: string;
  formula: string;
  description: string;
  method?: string;
  notes?: string;
  example?: string;
  unit: string;
  available: boolean;
  latest_value: number | null;
  formatted_value: string;
  values_by_year: (number | null)[];
  submetrics?: UncleStockCatalogSubmetrics | null;
  substitution?: string | null;
}

export interface UncleStockCatalogCategory {
  name: string;
  total: number;
  computed: number;
}

export interface UncleStockCatalogPayload {
  total_count: number;
  computed_count: number;
  years: string[];
  categories: UncleStockCatalogCategory[];
  items: UncleStockCatalogItem[];
}

export interface DossierNewsItem {
  title: string;
  url: string;
  source: string;
  published_at: string;
  snippet?: string;
  tags?: string[];
  sentiment_label?: "positive" | "neutral" | "negative";
  sentiment?: {
    polarity?: number;
    pos?: number;
    neu?: number;
    neg?: number;
  } | null;
}

export async function fetchFinanceDossier(
  symbol: string,
  refresh = false,
  backgroundSync = false,
): Promise<FinancialDossier> {
  if (!refresh) {
    const cached = getSameDayFinanceCache<FinancialDossier>("dossier", symbol);
    if (cached) return cached;
  } else {
    invalidateSameDayFinanceBucket("dossier", symbol);
  }
  const qs = new URLSearchParams({ symbol });
  if (refresh) qs.set("refresh", "true");
  if (backgroundSync && !refresh) qs.set("background_sync", "true");
  const res = await api<FinancialDossier>(`/finance/dossier?${qs.toString()}`);
  if (!res.sync_status?.syncing) {
    setSameDayFinanceCache("dossier", [symbol, res.symbol || ""].filter(Boolean), res);
  }
  return res;
}

export type FinanceAiAnalysisKind = "expert" | "dossier" | "moat" | "news" | "report";

export type FinanceAiAnalysisRecord = {
  id?: string;
  symbol?: string;
  company_name?: string;
  kind?: FinanceAiAnalysisKind;
  expert_id?: string;
  expert_name?: string;
  model?: string | null;
  question?: string | null;
  verdict?: string;
  conviction?: string;
  horizon?: string;
  markdown: string;
  content_html?: string;
  news_sources?: string[];
  news_articles?: { title: string; url: string; source: string; published_at: string }[];
  created_at?: string | null;
  updated_at?: string | null;
};

export async function analyzeFinanceDossier(
  symbol: string,
  modelId?: string,
): Promise<FinanceAiAnalysisRecord> {
  return api<FinanceAiAnalysisRecord>("/finance/dossier/analyze", {
    method: "POST",
    body: JSON.stringify({ symbol, model_id: modelId || null }),
  });
}

export type FinanceExpertPersona = {
  id: string;
  name: string;
  monogram: string;
  accent: string;
  era_firm: string;
  style: string;
  tagline: string;
  favorite_metrics: string[];
};

export type FinanceExpertOpinion = FinanceAiAnalysisRecord & {
  expert_id: string;
  expert_name: string;
  model: string;
};

export type FinanceExpertsResponse = {
  experts: FinanceExpertPersona[];
  cached_opinions: Record<string, FinanceExpertOpinion>;
  history?: FinanceExpertOpinion[];
};

export async function fetchFinanceExperts(symbol?: string | null): Promise<FinanceExpertsResponse> {
  const qs = new URLSearchParams();
  if (symbol && symbol.trim()) qs.set("symbol", symbol.trim());
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return api<FinanceExpertsResponse>(`/finance/experts${suffix}`);
}

export async function fetchFinanceAiHistory(params?: {
  symbol?: string | null;
  kind?: FinanceAiAnalysisKind | null;
  expertId?: string | null;
  limit?: number;
}): Promise<{ items: FinanceAiAnalysisRecord[] }> {
  const qs = new URLSearchParams();
  if (params?.symbol?.trim()) qs.set("symbol", params.symbol.trim());
  if (params?.kind) qs.set("kind", params.kind);
  if (params?.expertId?.trim()) qs.set("expert_id", params.expertId.trim());
  if (params?.limit) qs.set("limit", String(params.limit));
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return api<{ items: FinanceAiAnalysisRecord[] }>(`/finance/ai-history${suffix}`);
}

export async function deleteFinanceAiHistoryItem(analysisId: string): Promise<void> {
  await api<void>(`/finance/ai-history/${encodeURIComponent(analysisId)}`, { method: "DELETE" });
}

export async function requestFinanceExpertOpinion(payload: {
  symbol: string;
  expertId: string;
  modelId?: string | null;
  question?: string | null;
}): Promise<FinanceExpertOpinion> {
  return api<FinanceExpertOpinion>("/finance/dossier/expert", {
    method: "POST",
    body: JSON.stringify({
      symbol: payload.symbol,
      expert_id: payload.expertId,
      model_id: payload.modelId || null,
      question: payload.question?.trim() || null,
    }),
  });
}

export type PrincipalIndexInfo = {
  code: string;
  tier?: "major" | "minor";
  name: string;
  region: string;
  flag: string;
  currency: string;
  eod_ticker: string;
  yahoo_symbol: string;
  description: string;
  constituents_count: number;
  last_price: number | null;
  change_pct: number | null;
  perf_1d?: number | null;
  perf_1w?: number | null;
  perf_1m?: number | null;
  perf_6m?: number | null;
  perf_1y?: number | null;
  sparkline?: number[];
  as_of: string | null;
};

export type WarehouseOverview = {
  instruments_count: number;
  eod_bars_count: number;
  fundamental_facts_count: number;
  snapshots_count: number;
  index_constituents_count: number;
  db_size_bytes: number;
};

export type IndexConstituent = {
  symbol: string;
  eod_ticker: string;
  yahoo_symbol: string;
  name: string;
  sector: string;
  industry: string;
  exchange: string;
  weight_pct: number | null;
  position: number;
  cached_in_warehouse: boolean;
  currency?: string | null;
  price?: number | null;
  change_1d_pct?: number | null;
  sparkline?: number[];
};

export type IndexCompositionResponse = {
  index: PrincipalIndexInfo & {
    cached_count: number;
    synced_today_count?: number;
    source: string;
    sectors: string[];
  };
  constituents: IndexConstituent[];
};

export type CatalogSearchItem = {
  symbol: string;
  eod_ticker: string;
  yahoo_symbol: string;
  name: string;
  exchange: string;
  sector: string;
  index_code: string | null;
  cached: boolean;
};

export async function fetchPrincipalIndices(
  includeQuotes = true,
  tier: "major" | "minor" | "all" = "major",
): Promise<{ indices: PrincipalIndexInfo[]; warehouse: WarehouseOverview }> {
  const qs = new URLSearchParams();
  if (!includeQuotes) qs.set("include_quotes", "false");
  if (tier !== "major") qs.set("tier", tier);
  const suffix = qs.toString();
  return api<{ indices: PrincipalIndexInfo[]; warehouse: WarehouseOverview }>(
    `/finance/indices${suffix ? `?${suffix}` : ""}`,
  );
}

export type EodhdIndxCatalogItem = {
  code: string;
  eod_ticker: string;
  name: string;
  country: string;
  currency: string;
  type: string;
};

export type EodhdIndxCatalogResponse = {
  total: number;
  matched: number;
  source: string;
  items: EodhdIndxCatalogItem[];
};

export async function fetchEodhdIndxCatalog(
  query = "",
  limit = 120,
  refresh = false,
): Promise<EodhdIndxCatalogResponse> {
  const qs = new URLSearchParams();
  if (query.trim()) qs.set("q", query.trim());
  if (limit !== 120) qs.set("limit", String(limit));
  if (refresh) qs.set("refresh", "true");
  const suffix = qs.toString();
  return api<EodhdIndxCatalogResponse>(`/finance/indices/eodhd-catalog${suffix ? `?${suffix}` : ""}`);
}

export async function fetchIndexComposition(
  indexCode: string,
  refresh = false,
): Promise<IndexCompositionResponse> {
  const qs = new URLSearchParams();
  if (refresh) qs.set("refresh", "true");
  const suffix = qs.toString();
  return api<IndexCompositionResponse>(
    `/finance/indices/${encodeURIComponent(indexCode)}${suffix ? `?${suffix}` : ""}`,
  );
}

export async function searchFinanceCatalog(
  query: string,
  limit = 25,
): Promise<CatalogSearchItem[]> {
  const qs = new URLSearchParams({ q: query, limit: String(limit) });
  const res = await api<{ items: CatalogSearchItem[] }>(`/finance/catalog/search?${qs.toString()}`);
  return res.items || [];
}

export type IndexPerformanceItem = IndexConstituent & {
  currency: string;
  price: number | null;
  change_1d_pct: number | null;
  change_1w_pct: number | null;
  change_1m_pct: number | null;
  change_3m_pct: number | null;
  change_ytd_pct: number | null;
  change_1y_pct: number | null;
  as_of: string | null;
  bars_count: number;
  eod_synced_date?: string | null;
  eod_synced_at?: string | null;
  loaded_from_cache?: boolean;
};

export type IndexPerformancesSummary = {
  total_count: number;
  loaded_count: number;
  from_cache_count?: number;
  fetched_count?: number;
  synced_today_count?: number;
  last_synced_at?: string | null;
  avg_1d_pct: number | null;
  avg_1w_pct: number | null;
  avg_1m_pct: number | null;
  avg_3m_pct: number | null;
  avg_ytd_pct: number | null;
  avg_1y_pct: number | null;
  gainers_1d: number;
  losers_1d: number;
  gainers_1y: number;
  losers_1y: number;
};

export type IndexPerformancesResponse = {
  index: PrincipalIndexInfo & {
    cached_count: number;
    synced_today_count?: number;
    source?: string;
    sectors?: string[];
  };
  summary: IndexPerformancesSummary;
  items: IndexPerformanceItem[];
  warehouse: WarehouseOverview;
};

export type ImportIndexWatchlistResponse = {
  list: FinanceWatchlistMeta;
  added_count: number;
  total_constituents: number;
};

export async function fetchCachedIndexPerformances(
  indexCode: string,
): Promise<IndexPerformancesResponse> {
  return api<IndexPerformancesResponse>(
    `/finance/indices/${encodeURIComponent(indexCode)}/performances`,
  );
}

export async function loadIndexPerformances(
  indexCode: string,
  refresh = false,
): Promise<IndexPerformancesResponse> {
  const qs = refresh ? "?refresh=true" : "";
  return api<IndexPerformancesResponse>(
    `/finance/indices/${encodeURIComponent(indexCode)}/performances${qs}`,
    { method: "POST" },
  );
}

export async function importIndexToWatchlist(
  indexCode: string,
  options?: { listId?: string | null; listName?: string | null },
): Promise<ImportIndexWatchlistResponse> {
  return api<ImportIndexWatchlistResponse>(
    `/finance/indices/${encodeURIComponent(indexCode)}/watchlist`,
    {
      method: "POST",
      body: JSON.stringify({
        list_id: options?.listId || null,
        list_name: options?.listName || null,
      }),
    },
  );
}

export type EodhdEufundItem = {
  symbol: string;
  eod_ticker: string;
  name: string;
  isin: string | null;
  fund_family?: string | null;
  country: string;
  currency: string;
  type: string;
  exchange: string;
  previous_close?: number | null;
  cached_in_warehouse: boolean;
};

export type ExchangeCatalogItem = EodhdEufundItem;

export type SupportedExchangeInfo = {
  code: string;
  label: string;
  description: string;
  country?: string;
  flag?: string;
  currency?: string;
  operating_mic?: string;
  market_zone?: string;
  search_terms?: string;
  total: number;
  estimated_total?: number;
  synced_at: string | null;
};

export type EodhdEufundCatalogResponse = {
  exchange: string;
  supported_exchanges?: SupportedExchangeInfo[];
  total: number;
  matched: number;
  offset: number;
  limit: number;
  source: string;
  synced_at: string | null;
  currencies: string[];
  countries: string[];
  types?: string[];
  fund_families?: string[];
  items: EodhdEufundItem[];
};

export type EodhdFundSearchResponse = {
  query: string;
  source: string;
  items: EodhdEufundItem[];
};

export async function fetchExchangeCatalog(params?: {
  exchange?: string;
  q?: string;
  currency?: string;
  country?: string;
  type?: string;
  fundFamily?: string;
  limit?: number;
  offset?: number;
  refresh?: boolean;
}): Promise<EodhdEufundCatalogResponse> {
  const qs = new URLSearchParams();
  if (params?.exchange?.trim()) qs.set("exchange", params.exchange.trim());
  if (params?.q?.trim()) qs.set("q", params.q.trim());
  if (params?.currency?.trim()) qs.set("currency", params.currency.trim());
  if (params?.country?.trim()) qs.set("country", params.country.trim());
  if (params?.type?.trim()) qs.set("type", params.type.trim());
  if (params?.fundFamily?.trim()) qs.set("fund_family", params.fundFamily.trim());
  if (params?.limit != null) qs.set("limit", String(params.limit));
  if (params?.offset != null && params.offset > 0) qs.set("offset", String(params.offset));
  if (params?.refresh) qs.set("refresh", "true");
  const suffix = qs.toString();
  return api<EodhdEufundCatalogResponse>(`/finance/catalog/exchanges${suffix ? `?${suffix}` : ""}`);
}

export async function syncExchangeCatalog(
  exchange = "ALL",
  refresh = true,
): Promise<{
  codes: string[];
  fetched_exchanges: number;
  exchanges: Record<string, { total: number; source: string; synced_at: string | number | null }>;
}> {
  const qs = new URLSearchParams({ exchange, refresh: String(refresh) });
  return api(`/finance/catalog/exchanges/sync?${qs.toString()}`, { method: "POST" });
}

export type FinanceSyncRunSummary = {
  skipped?: boolean;
  reason?: string;
  principal_indices_count?: number;
  indx_catalog_total?: number;
  indices?: Record<string, { loaded_count: number; from_cache_count: number; fetched_count: number }>;
  watchlist_items_count?: number;
  exchanges?: Record<string, { total: number; source: string; synced_at: string | null }>;
  errors?: string[];
};

export type FinanceSyncCoverage = {
  tracked_tickers: number;
  eod_up_to_date: number;
  eod_up_to_date_pct: number;
  eod_synced_today?: number;
  reference_market_date?: string;
  funds_total?: number;
  funds_loaded?: number;
  funds_loaded_pct?: number;
  funds_latest_date?: string | null;
  fundamentals_tracked: number;
  fundamentals_up_to_date: number;
  fundamentals_up_to_date_pct: number;
};

export type FinanceSyncProgress = {
  is_running: boolean;
  trigger: "auto" | "manual" | null;
  phase: string;
  current_label: string;
  completed_steps: number;
  total_steps: number;
  percent: number;
  indices_done: number;
  indices_total: number;
  fundamentals_done: number;
  fundamentals_total: number;
  started_at: string | null;
  updated_at: string | null;
  last_message?: string | null;
  last_completed_at?: string | null;
  coverage?: FinanceSyncCoverage;
  active_ticker_syncs?: TickerSyncStatus[];
  log_counts?: FinanceSyncLogCounts;
  scheduled_hour?: number;
  scheduled_timezone?: string;
  next_auto_sync_at?: string;
};

export type FinanceSyncPreferences = {
  enabled: boolean;
  principal_indices: boolean;
  major_indices_constituents: boolean;
  screener_fundamentals: boolean;
  screener_fundamentals_daily_cap: number;
  screener_fundamentals_interval_days: number;
  indx_catalog: boolean;
  index_codes: string[];
  watchlists: boolean;
  commodities?: boolean;
  exchanges: string[];
  /** Bourses dont les cours d'actions sont mis à jour chaque jour (sans forcer les fondamentaux). */
  stock_price_exchanges?: string[];
  /** Bourses dont toutes les actions doivent avoir leurs données (complétion progressive quotidienne). */
  full_data_exchanges: string[];
  /** Bourses dont les ETFs sont suivis indépendamment dans le Screener. */
  etf_exchanges?: string[];
  /** Inclure les listes de suivi dans la file des fondamentaux. */
  fundamentals_watchlists?: boolean;
  /** Inclure les actions des indices suivis dans la file des fondamentaux. */
  fundamentals_indices?: boolean;
  /** Budget quotidien des fondamentaux en % de la limite journalière du compte EODHD. */
  fundamentals_budget_pct: number;
  fundamentals_quota_safety_pct: number;
  fundamentals_priority_order: Array<"watchlists" | "indices" | "full_exchanges">;
  last_run_at: string | null;
  last_fundamentals_run_at: string | null;
  last_status: FinanceSyncRunSummary | null;
  updated_at: string | null;
};

export type FinanceSyncAvailableIndex = {
  code: string;
  eod_ticker?: string;
  name: string;
  flag: string;
  tier: "major" | "minor";
  region: string;
  constituents_count: number;
  loaded_count?: number;
};

export type FinanceWarehouseSourcesSummary = {
  eodhd_fundamentals_count: number;
  yahoo_only_fundamentals_count: number;
  eodhd_bars_symbols_count: number;
  yahoo_only_bars_symbols_count: number;
  total_bars_symbols: number;
  eodhd_configured: boolean;
};

export type FinanceExchangeSourceStatus = {
  code: string;
  label: string;
  country: string;
  flag: string;
  currency: string;
  market_zone?: string;
  operating_mic?: string;
  search_terms?: string;
  catalog_synced: boolean;
  counts_estimated?: boolean;
  synced_at: string | null;
  stocks_total: number;
  stocks_in_screener: number;
  stocks_with_bars: number;
  stocks_with_fundamentals: number;
  etf_total: number;
  etf_in_screener: number;
  etf_with_bars: number;
};

export type FinanceSyncStateResponse = {
  preferences: FinanceSyncPreferences;
  full_exchange_coverage?: Record<string, { total: number; with_data: number }>;
  commodities_summary?: { total: number; loaded_count: number };
  exchange_sources?: FinanceExchangeSourceStatus[];
  screener_summary?: {
    total_snapshots: number;
    stock_count: number;
    etf_count: number;
    with_technicals: number;
    with_fundamentals: number;
  };
  started?: boolean;
  already_running?: boolean;
  is_running?: boolean;
  progress?: FinanceSyncProgress;
  eodhd_indx_catalog_total?: number;
  warehouse_sources?: FinanceWarehouseSourcesSummary;
  available_indices: FinanceSyncAvailableIndex[];
  available_exchanges: SupportedExchangeInfo[];
  summary?: FinanceSyncRunSummary & {
    bars_targeted?: number;
    bars_upgraded?: number;
    bars_errors?: number;
    fundamentals_targeted?: number;
    fundamentals_upgraded?: number;
    fundamentals_errors?: number;
    force_all_fundamentals?: boolean;
    screener_fundamentals?: {
      skipped?: boolean;
      reason?: string | null;
      next_due_at?: string | null;
      enriched: number;
      cached: number;
      errors: number;
    };
  };
};

export async function fetchFinanceSyncPreferences(refreshCatalogs = false): Promise<FinanceSyncStateResponse> {
  const qs = refreshCatalogs ? "?refresh_catalogs=true" : "";
  return api<FinanceSyncStateResponse>(`/finance/sync-preferences${qs}`);
}

export async function fetchFinanceSyncStatus(): Promise<FinanceSyncProgress> {
  return api<FinanceSyncProgress>("/finance/sync-preferences/status");
}

export async function updateFinanceSyncPreferences(
  prefs: Pick<
    FinanceSyncPreferences,
    | "enabled"
    | "principal_indices"
    | "major_indices_constituents"
    | "screener_fundamentals"
    | "screener_fundamentals_daily_cap"
    | "screener_fundamentals_interval_days"
    | "indx_catalog"
    | "index_codes"
    | "watchlists"
    | "commodities"
    | "exchanges"
    | "stock_price_exchanges"
    | "full_data_exchanges"
    | "etf_exchanges"
    | "fundamentals_watchlists"
    | "fundamentals_indices"
    | "fundamentals_budget_pct"
    | "fundamentals_quota_safety_pct"
    | "fundamentals_priority_order"
  >,
): Promise<FinanceSyncStateResponse> {
  return api<FinanceSyncStateResponse>("/finance/sync-preferences", {
    method: "PUT",
    body: JSON.stringify(prefs),
  });
}

export async function runFinanceSyncNow(refresh = false): Promise<FinanceSyncStateResponse> {
  const qs = refresh ? "?refresh=true" : "";
  return api<FinanceSyncStateResponse>(`/finance/sync-preferences/run${qs}`, {
    method: "POST",
  });
}

export type FinanceSyncSourceKind =
  | "watchlists"
  | "major_indices"
  | "commodities"
  | "index"
  | "stocks_exchange"
  | "etf_exchange"
  | "catalog_exchange";

export type CommodityQuoteItem = {
  code: string;
  name: string;
  short_name: string;
  eod_ticker: string;
  yahoo_symbol: string;
  exchange: string;
  currency: string;
  unit: string;
  category: "precious_metals" | "energy" | "industrial_agri";
  kind: "spot" | "etf_proxy";
  description: string;
  cached: boolean;
  last_price: number | null;
  change_pct: number | null;
  perf_1d?: number | null;
  perf_1w?: number | null;
  perf_1m?: number | null;
  perf_6m?: number | null;
  perf_1y?: number | null;
  sparkline?: number[];
  as_of: string | null;
  source: string;
};

export type CommoditiesListResponse = {
  items: CommodityQuoteItem[];
  summary: { total: number; loaded_count: number };
};

export async function fetchFinanceCommodities(
  includeQuotes = true,
  refresh = false,
): Promise<CommoditiesListResponse> {
  const qs = new URLSearchParams({
    include_quotes: String(includeQuotes),
    ...(refresh ? { refresh: "true" } : {}),
  });
  return api<CommoditiesListResponse>(`/finance/commodities?${qs.toString()}`);
}

export async function runFinanceSyncSourceNow(body: {
  kind: FinanceSyncSourceKind;
  code?: string | null;
  batch_size?: number;
  background?: boolean;
}): Promise<FinanceSyncStateResponse> {
  return api<FinanceSyncStateResponse>("/finance/sync-preferences/run-source", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function ensureFinanceSyncCatalogCounts(codes?: string[]): Promise<FinanceSyncStateResponse> {
  return api<FinanceSyncStateResponse>("/finance/sync-preferences/ensure-counts", {
    method: "POST",
    body: JSON.stringify(codes ? { codes } : {}),
  });
}

export type FinanceSyncMissingSummary = {
  missing_catalogs: string[];
  missing_catalogs_count: number;
  missing_watchlist_bars: number;
  missing_commodities: number;
  missing_index_bars: number;
  incomplete_indices: string[];
  missing_stock_bars: number;
  missing_stock_bars_by_exchange: Record<string, number>;
  missing_etf_bars: number;
  missing_etf_bars_by_exchange: Record<string, number>;
  total_missing_bars: number;
  missing_fundamentals: number;
  fundamentals_breakdown: {
    never_loaded: number;
    reported: number;
    due: number;
    boosted: number;
  };
  total_missing_items: number;
  estimated_calls: number;
  safety_floor_pct: number;
};

export async function fetchFinanceSyncMissingSummary(): Promise<FinanceSyncMissingSummary> {
  return api<FinanceSyncMissingSummary>("/finance/sync-preferences/missing-summary");
}

export async function runFinanceLoadAllMissing(options?: {
  include_catalogs?: boolean;
  include_bars?: boolean;
  include_fundamentals?: boolean;
  background?: boolean;
}): Promise<FinanceSyncStateResponse> {
  return api<FinanceSyncStateResponse>("/finance/sync-preferences/load-missing", {
    method: "POST",
    body: JSON.stringify(options ?? {}),
  });
}

export async function stopFinanceSyncNow(): Promise<{ stopped: boolean; progress: FinanceSyncProgress }> {
  return api<{ stopped: boolean; progress: FinanceSyncProgress }>("/finance/sync-preferences/stop", {
    method: "POST",
  });
}

export type FinanceEufundBulkMode = "express_20y" | "monthly_5y_20y" | "monthly_20y";

export type FinanceEufundBulkModeSummary = {
  id: FinanceEufundBulkMode;
  label: string;
  description: string;
  total_dates: number;
  loaded_dates: number;
  missing_dates: number;
  estimated_credits: number;
};

export type FinanceEufundBulkSummary = {
  catalog_total: number;
  catalog_eur: number;
  screener_funds_total: number;
  screener_funds_with_bars: number;
  loaded_bulk_dates_count: number;
  bulk_cost_per_date: number;
  modes: FinanceEufundBulkModeSummary[];
};

export type FinanceSyncLogLevel = "info" | "success" | "warning" | "error";

export type FinanceSyncLogEvent = {
  id: number;
  ts: string;
  level: FinanceSyncLogLevel;
  phase: string;
  message: string;
  detail?: string | null;
};

export type FinanceSyncLogCounts = {
  total: number;
  errors: number;
  warnings: number;
  successes: number;
};

export type FinanceSyncLogsResponse = {
  events: FinanceSyncLogEvent[];
  counts: FinanceSyncLogCounts;
  progress: FinanceSyncProgress;
  active_ticker_syncs: TickerSyncStatus[];
};

export async function fetchFinanceSyncLogs(options?: {
  limit?: number;
  level?: "all" | FinanceSyncLogLevel;
  afterId?: number;
}): Promise<FinanceSyncLogsResponse> {
  const params = new URLSearchParams();
  if (options?.limit) params.set("limit", String(options.limit));
  if (options?.level && options.level !== "all") params.set("level", options.level);
  if (options?.afterId && options.afterId > 0) params.set("after_id", String(options.afterId));
  const qs = params.toString() ? `?${params.toString()}` : "";
  return api<FinanceSyncLogsResponse>(`/finance/sync-preferences/logs${qs}`);
}

export async function clearFinanceSyncLogs(): Promise<{ cleared: number }> {
  return api<{ cleared: number }>("/finance/sync-preferences/logs/clear", { method: "POST" });
}

export async function fetchEufundBulkSummary(
  currencyFilter: "EUR" | "ALL" = "ALL",
): Promise<FinanceEufundBulkSummary> {
  const qs = `?currency_filter=${encodeURIComponent(currencyFilter)}`;
  return api<FinanceEufundBulkSummary>(`/finance/sync-preferences/eufund-bulk-summary${qs}`);
}

export async function runEufundBulkBackfill(options: {
  mode: FinanceEufundBulkMode;
  currency_filter?: "EUR" | "ALL";
  background?: boolean;
}): Promise<FinanceSyncStateResponse> {
  return api<FinanceSyncStateResponse>("/finance/sync-preferences/eufund-bulk-run", {
    method: "POST",
    body: JSON.stringify({
      mode: options.mode,
      currency_filter: options.currency_filter ?? "ALL",
      background: options.background ?? true,
    }),
  });
}

export async function upgradeFinanceWarehouseToEodhd(options?: {
  include_bars?: boolean;
  include_fundamentals?: boolean;
  force_all_fundamentals?: boolean;
  max_fundamentals?: number;
  max_bars?: number;
}): Promise<FinanceSyncStateResponse> {
  return api<FinanceSyncStateResponse>("/finance/sync-preferences/upgrade-eodhd", {
    method: "POST",
    body: JSON.stringify(options ?? {}),
  });
}

export async function fetchEodhdEufundCatalog(params?: {
  q?: string;
  currency?: string;
  country?: string;
  limit?: number;
  offset?: number;
  refresh?: boolean;
}): Promise<EodhdEufundCatalogResponse> {
  const qs = new URLSearchParams();
  if (params?.q?.trim()) qs.set("q", params.q.trim());
  if (params?.currency?.trim()) qs.set("currency", params.currency.trim());
  if (params?.country?.trim()) qs.set("country", params.country.trim());
  if (params?.limit != null) qs.set("limit", String(params.limit));
  if (params?.offset != null && params.offset > 0) qs.set("offset", String(params.offset));
  if (params?.refresh) qs.set("refresh", "true");
  const suffix = qs.toString();
  return api<EodhdEufundCatalogResponse>(`/finance/funds/eufund${suffix ? `?${suffix}` : ""}`);
}

export async function searchEodhdFundsLive(
  query: string,
  limit = 25,
): Promise<EodhdFundSearchResponse> {
  const qs = new URLSearchParams({ q: query.trim(), limit: String(limit) });
  return api<EodhdFundSearchResponse>(`/finance/funds/search?${qs.toString()}`);
}

export type FinanceWatchlistMeta = {
  id: string;
  name: string;
  position: number;
  items_count: number;
  created_at?: string;
  updated_at?: string;
};

export type WatchlistItem = {
  id: string;
  list_id?: string | null;
  symbol: string;
  yahoo_symbol: string;
  eod_ticker: string;
  name: string;
  exchange: string;
  currency: string;
  note?: string;
  position: number;
  price: number | null;
  change_1d_pct: number | null;
  change_1w_pct: number | null;
  change_1m_pct: number | null;
  change_3m_pct: number | null;
  change_ytd_pct?: number | null;
  change_1y_pct: number | null;
  eod_synced_date?: string | null;
  loaded_from_cache?: boolean;
  indicators?: Record<string, number | null>;
  sparkline?: number[];
  sector?: string;
  has_fundamentals?: boolean;
  timeframe?: "day" | "week" | "month" | "quarter";
  next_earnings?: NextEarningsInfo | null;
};

export type WatchlistStateResponse = {
  active_list_id: string;
  lists: FinanceWatchlistMeta[];
  items: WatchlistItem[];
};

export async function fetchWatchlistState(
  seedDefaults = false,
  includeQuotes = true,
  listId?: string | null,
  refresh = false,
  timeframe?: "day" | "week" | "month" | "quarter",
): Promise<WatchlistStateResponse> {
  const qs = new URLSearchParams({
    seed_defaults: String(seedDefaults),
    include_quotes: String(includeQuotes),
  });
  if (listId) qs.set("list_id", listId);
  if (refresh) qs.set("refresh", "true");
  if (timeframe) qs.set("timeframe", timeframe);
  return api<WatchlistStateResponse>(`/finance/watchlist?${qs.toString()}`);
}

export async function fetchWatchlist(seedDefaults = false, includeQuotes = true): Promise<WatchlistItem[]> {
  const res = await fetchWatchlistState(seedDefaults, includeQuotes);
  return res.items || [];
}

export async function createWatchlist(name: string): Promise<FinanceWatchlistMeta> {
  return api<FinanceWatchlistMeta>("/finance/watchlists", {
    method: "POST",
    body: JSON.stringify({ name }),
  });
}

export async function renameWatchlist(listId: string, name: string): Promise<FinanceWatchlistMeta> {
  return api<FinanceWatchlistMeta>(`/finance/watchlists/${encodeURIComponent(listId)}`, {
    method: "PATCH",
    body: JSON.stringify({ name }),
  });
}

export async function deleteWatchlist(listId: string): Promise<void> {
  return api<void>(`/finance/watchlists/${encodeURIComponent(listId)}`, { method: "DELETE" });
}

export async function addWatchlistItem(query: string, listId?: string | null): Promise<WatchlistItem> {
  return api<WatchlistItem>("/finance/watchlist", {
    method: "POST",
    body: JSON.stringify({ query, list_id: listId || null }),
  });
}

export async function seedDefaultWatchlist(listId?: string | null): Promise<WatchlistItem[]> {
  const qs = listId ? `?list_id=${encodeURIComponent(listId)}` : "";
  const res = await api<{ items: WatchlistItem[] }>(`/finance/watchlist/seed-defaults${qs}`, {
    method: "POST",
  });
  return res.items || [];
}

export async function deleteWatchlistItem(itemId: string): Promise<void> {
  return api<void>(`/finance/watchlist/${itemId}`, { method: "DELETE" });
}

export async function updateWatchlistItemNote(itemId: string, note: string): Promise<WatchlistItem> {
  return api<WatchlistItem>(`/finance/watchlist/${encodeURIComponent(itemId)}`, {
    method: "PATCH",
    body: JSON.stringify({ note }),
  });
}

export async function reorderWatchlistItems(
  listId: string,
  itemIds: string[],
): Promise<{ list_id: string; item_ids: string[] }> {
  return api<{ list_id: string; item_ids: string[] }>(
    `/finance/watchlists/${encodeURIComponent(listId)}/reorder`,
    {
      method: "PATCH",
      body: JSON.stringify({ item_ids: itemIds }),
    },
  );
}

export type CustomIndicatorGuideLine = {
  value: number;
  color: string;
};

export type CustomIndicator = {
  id: string;
  name: string;
  formula: string;
  pane: "overlay" | "oscillator";
  series_type: "line" | "histogram" | "dots";
  color: string;
  guide_lines: CustomIndicatorGuideLine[];
  enabled_by_default: boolean;
  created_at: string;
  updated_at: string;
};

export async function fetchCustomIndicators(): Promise<CustomIndicator[]> {
  const res = await api<{ items: CustomIndicator[] }>("/finance/indicators");
  return res.items || [];
}

export async function createCustomIndicator(payload: {
  name: string;
  formula: string;
  pane: "overlay" | "oscillator";
  series_type: "line" | "histogram" | "dots";
  color: string;
  guide_lines: CustomIndicatorGuideLine[];
  enabled_by_default?: boolean;
}): Promise<CustomIndicator> {
  return api<CustomIndicator>("/finance/indicators", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function updateCustomIndicator(
  indicatorId: string,
  payload: Partial<{
    name: string;
    formula: string;
    pane: "overlay" | "oscillator";
    series_type: "line" | "histogram" | "dots";
    color: string;
    guide_lines: CustomIndicatorGuideLine[];
    enabled_by_default: boolean;
  }>,
): Promise<CustomIndicator> {
  return api<CustomIndicator>(`/finance/indicators/${indicatorId}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export async function deleteCustomIndicator(indicatorId: string): Promise<void> {
  return api<void>(`/finance/indicators/${indicatorId}`, { method: "DELETE" });
}

export type StockNewsOpinion = {
  available?: boolean;
  trend: "positive" | "neutral" | "negative";
  label: string;
  summary: string;
  positive_count: number;
  neutral_count: number;
  negative_count: number;
  total_count: number;
  avg_score: number | null;
  avg_polarity: number | null;
  signal_source: "eodhd" | "lexical" | "mixed" | "sentiment_summary" | "none";
};

export type StockNewsArticle = {
  title: string;
  url: string;
  source: string;
  published_at: string;
  snippet?: string;
  tags?: string[];
  sentiment_label?: "positive" | "neutral" | "negative";
  sentiment?: {
    polarity?: number;
    pos?: number;
    neu?: number;
    neg?: number;
  } | null;
};

export type StockNewsFeed = {
  source: string;
  provider: string;
  updated_at: string | null;
  items: StockNewsArticle[];
  opinion?: StockNewsOpinion | null;
  sentiment_summary?: {
    avg_normalized: number;
    latest_normalized: number;
    latest_date: string;
    article_count: number;
    days_covered: number;
    series: { date: string; normalized: number; count: number }[];
  } | null;
};

export type StockNewsEntry = {
  id: string;
  symbol: string;
  company_name: string;
  search_query: string;
  summary_markdown: string;
  articles: StockNewsArticle[];
  created_at: string;
};

export async function fetchStockNewsWithFeed(
  symbol?: string,
  refresh = false,
): Promise<{ items: StockNewsEntry[]; feed: StockNewsFeed | null }> {
  const cleanSym = (symbol || "").trim();
  if (cleanSym && !refresh) {
    const cached = getSameDayFinanceCache<{ items: StockNewsEntry[]; feed: StockNewsFeed | null }>(
      "news",
      cleanSym,
    );
    if (cached) return cached;
  } else if (cleanSym && refresh) {
    invalidateSameDayFinanceBucket("news", cleanSym);
  }
  const qs = new URLSearchParams();
  if (cleanSym) qs.set("symbol", cleanSym);
  if (refresh) qs.set("refresh", "true");
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  const res = await api<{ items: StockNewsEntry[]; feed?: StockNewsFeed | null }>(`/finance/news${suffix}`);
  const payload = {
    items: res.items || [],
    feed: res.feed ?? null,
  };
  if (cleanSym) {
    setSameDayFinanceCache("news", cleanSym, payload);
  }
  return payload;
}

export async function fetchStockNews(symbol?: string): Promise<StockNewsEntry[]> {
  const res = await fetchStockNewsWithFeed(symbol, false);
  return res.items;
}

export async function searchStockNews(payload: {
  symbol: string;
  company_name?: string;
  focus_query?: string;
}): Promise<StockNewsEntry> {
  const created = await api<StockNewsEntry>("/finance/news/search", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  invalidateSameDayFinanceBucket("news", payload.symbol);
  return created;
}

export async function deleteStockNews(newsId: string): Promise<void> {
  await api<void>(`/finance/news/${newsId}`, { method: "DELETE" });
  invalidateSameDayFinanceBucket("news");
}

export type QuarterlyReportTable = {
  index: number;
  page: number;
  title: string;
  markdown: string;
  rows_count: number;
  cols_count: number;
};

export type QuarterlyReport = {
  id: string;
  symbol: string;
  company_name: string;
  title: string;
  period_label: string;
  source_type: "pdf" | "pdf-ocr" | "docx" | "text" | string;
  filename: string;
  extracted_chars: number;
  page_count?: number;
  tables_count?: number;
  summary_markdown: string;
  key_metrics: Record<string, string>;
  has_file: boolean;
  extracted_at?: string;
  created_at: string;
  extracted_text?: string;
  extracted_tables?: QuarterlyReportTable[];
};

export async function fetchQuarterlyReports(symbol?: string): Promise<QuarterlyReport[]> {
  const q = symbol ? `?symbol=${encodeURIComponent(symbol)}` : "";
  const res = await api<{ items: QuarterlyReport[] }>(`/finance/reports${q}`);
  return res.items || [];
}

export async function fetchQuarterlyReport(reportId: string): Promise<QuarterlyReport> {
  return api<QuarterlyReport>(`/finance/reports/${reportId}`);
}

export async function ensureVisualDocFromFinanceReport(reportId: string): Promise<VisualDocDetail> {
  return api<VisualDocDetail>(`/finance/reports/${reportId}/visual-doc`, {
    method: "POST",
  });
}

export async function importQuarterlyReport(formData: FormData): Promise<QuarterlyReport> {
  const response = await fetch("/api/finance/reports", {
    method: "POST",
    body: formData,
  });
  if (!response.ok) {
    throw await responseError(response);
  }
  return (await response.json()) as QuarterlyReport;
}

export async function deleteQuarterlyReport(reportId: string): Promise<void> {
  return api<void>(`/finance/reports/${reportId}`, { method: "DELETE" });
}

export type MoatPillar = {
  name: string;
  status: "strong" | "moderate" | "absent";
  explanation: string;
};

export type MoatQuantitativeSignal = {
  label: string;
  value: string;
  verdict: "favorable" | "neutral" | "weak";
  reason: string;
};

export type StockMoatAnalysis = {
  id: string;
  symbol: string;
  company_name: string;
  moat_rating: "wide" | "narrow" | "none";
  moat_score: number;
  pillars: MoatPillar[];
  strengths: string[];
  weaknesses: string[];
  quantitative_signals: MoatQuantitativeSignal[];
  summary_markdown: string;
  created_at: string;
};

export async function fetchStockMoats(symbol?: string): Promise<StockMoatAnalysis[]> {
  const qs = symbol ? `?symbol=${encodeURIComponent(symbol)}` : "";
  const res = await api<{ items: StockMoatAnalysis[] }>(`/finance/moat${qs}`);
  return res.items || [];
}

export async function analyzeStockMoat(payload: {
  symbol: string;
  company_name?: string;
  custom_focus?: string;
  financial_stats?: FinancialStats;
}): Promise<StockMoatAnalysis> {
  return api<StockMoatAnalysis>("/finance/moat/analyze", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function deleteStockMoat(moatId: string): Promise<void> {
  return api<void>(`/finance/moat/${moatId}`, { method: "DELETE" });
}

export async function fetchTopics(): Promise<TopicSpace[]> {
  return api<TopicSpace[]>("/topics");
}

export async function createTopic(data: {
  title: string;
  icon?: string;
  topic_type?: TopicType;
  objective?: string;
}): Promise<TopicSpace> {
  return api<TopicSpace>("/topics", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export async function fetchTopic(id: string): Promise<TopicSpace> {
  return api<TopicSpace>(`/topics/${id}`);
}

export async function updateTopic(id: string, data: {
  title?: string;
  icon?: string;
  topic_type?: TopicType;
  objective?: string;
  current_resume_context?: string;
  suggested_next_step?: string;
}): Promise<TopicSpace> {
  return api<TopicSpace>(`/topics/${id}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

export async function deleteTopic(id: string): Promise<void> {
  return api<void>(`/topics/${id}`, { method: "DELETE" });
}

export async function linkConversationToTopic(topicId: string, conversationId: string): Promise<TopicSpace> {
  return api<TopicSpace>(`/topics/${topicId}/conversations/${conversationId}`, { method: "POST" });
}

export async function unlinkConversationFromTopic(topicId: string, conversationId: string): Promise<TopicSpace> {
  return api<TopicSpace>(`/topics/${topicId}/conversations/${conversationId}`, { method: "DELETE" });
}

export async function createTopicMemory(topicId: string, data: {
  fact: string;
  category?: string;
  status?: TopicMemoryStatus;
}): Promise<TopicMemory> {
  return api<TopicMemory>(`/topics/${topicId}/memories`, {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export async function updateTopicMemory(topicId: string, memoryId: string, data: {
  fact?: string;
  category?: string;
  status?: TopicMemoryStatus;
  user_verified?: boolean;
  is_archived?: boolean;
}): Promise<TopicMemory> {
  return api<TopicMemory>(`/topics/${topicId}/memories/${memoryId}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

export async function deleteTopicMemory(topicId: string, memoryId: string): Promise<void> {
  return api<void>(`/topics/${topicId}/memories/${memoryId}`, { method: "DELETE" });
}

export async function createTopicEvent(topicId: string, data: {
  event_type: string;
  title: string;
  details?: Record<string, unknown>;
}): Promise<TopicEvent> {
  return api<TopicEvent>(`/topics/${topicId}/events`, {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export async function fetchTopicResources(topicId: string): Promise<TopicResource[]> {
  return api<TopicResource[]>(`/topics/${topicId}/resources`);
}

export async function createTopicResource(topicId: string, data: {
  title: string;
  resource_type: TopicResourceType;
  url?: string;
  content?: string;
}): Promise<TopicResource> {
  return api<TopicResource>(`/topics/${topicId}/resources`, {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export async function updateTopicResource(topicId: string, resourceId: string, data: Partial<TopicResource>): Promise<TopicResource> {
  return api<TopicResource>(`/topics/${topicId}/resources/${resourceId}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

export async function deleteTopicResource(topicId: string, resourceId: string): Promise<void> {
  return api<void>(`/topics/${topicId}/resources/${resourceId}`, { method: "DELETE" });
}

export type HermesToolName =
  | "web_search"
  | "memory"
  | "skills"
  | "code_execution"
  | "create_page"
  | "finance"
  | "notes"
  | "courses"
  | "language"
  | "code"
  | "arena"
  | "presentations"
  | "videos"
  | "media"
  | "visual_docs"
  | "components"
  | "workspace";

export type HermesToolSpec = {
  id: HermesToolName;
  name: string;
  description: string;
  hermes_ref: string;
  category?: "core" | "studio";
};

export type HermesPreset = {
  id: string;
  title: string;
  description: string;
  prompt: string;
  tools: HermesToolName[];
};

export type HermesExecutionMode = "gateway" | "local_autonomous" | "demo" | "offline" | "disabled";
export type HermesEnginePreference = "auto" | "local_autonomous" | "gateway";

export type HermesStatusResponse = {
  enabled: boolean;
  mode: HermesExecutionMode;
  provider?: string;
  google_cloud_enabled?: boolean;
  google_cloud_mode?: string | null;
  gateway_reachable: boolean;
  gateway_url: string;
  gateway_models: string[];
  default_model: string;
  tools: HermesToolSpec[];
  presets: HermesPreset[];
  default_soul: string;
  user_memories_count: number;
  user_skills_count: number;
};

export type HermesStepEvent = {
  type: "step";
  id: string;
  tool: string;
  title: string;
  status: "running" | "done" | "error";
  detail?: string;
};

export type HermesSuggestedSkill = {
  name: string;
  prompt: string;
};

export type HermesRunMetrics = {
  llm_calls: number;
  tool_calls: number;
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  cost_usd?: number | null;
  duration_ms?: number;
  stop_reason?: string;
};

export type HermesCreatedPage = {
  id: string;
  title: string;
  slug: string;
  page_type: string;
  is_published: boolean;
};

export type HermesArtifactsEvent = {
  type: "artifacts";
  sources: Source[];
  created_pages?: HermesCreatedPage[];
  studio_actions?: ChatToolAction[];
  suggested_skill: HermesSuggestedSkill | null;
  suggested_memory: string | null;
  metrics?: HermesRunMetrics;
};

export type HermesStreamEvent =
  | { type: "meta"; data: { mode: HermesExecutionMode; session_id: string; model: string; gateway_url?: string } }
  | { type: "step"; data: HermesStepEvent }
  | { type: "thought"; data: { text: string } }
  | { type: "delta"; data: { text: string } }
  | { type: "artifacts"; data: HermesArtifactsEvent }
  | { type: "done"; data: { content: string; metrics?: HermesRunMetrics; created_pages?: HermesCreatedPage[]; studio_actions?: ChatToolAction[] } };

export async function fetchHermesStatus(): Promise<HermesStatusResponse> {
  return api<HermesStatusResponse>("/hermes/status");
}

export async function streamHermesRun(
  body: {
    prompt: string;
    model?: string;
    execution_mode?: HermesEnginePreference;
    session_id?: string;
    conversation_id?: string;
    soul_prompt?: string;
    enabled_tools?: HermesToolName[];
    auto_learn_skill?: boolean;
  },
  signal: AbortSignal,
  onEvent: (event: HermesStreamEvent) => void,
): Promise<void> {
  const response = await fetch("/api/hermes/run", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok) throw await responseError(response);
  if (!response.body) throw new Error("Le serveur ne fournit aucun flux Hermes.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let completed = false;

  function consume(frame: string) {
    let event = "message";
    const lines: string[] = [];
    for (const line of frame.split(/\r?\n/)) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      if (line.startsWith("data:")) lines.push(line.slice(5).replace(/^ /, ""));
    }
    if (!lines.length) return;
    const data = JSON.parse(lines.join("\n"));
    if (["meta", "step", "thought", "delta", "artifacts", "done", "error"].includes(event)) {
      if (event === "done") completed = true;
      if (event === "error") throw new Error(data.message ?? "La mission Hermes Agent a échoué.");
      onEvent({ type: event, data } as HermesStreamEvent);
    }
  }

  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      let match: RegExpMatchArray | null;
      while ((match = buffer.match(/\r?\n\r?\n/))) {
        const index = match.index!;
        consume(buffer.slice(0, index));
        buffer = buffer.slice(index + match[0].length);
      }
      if (done) break;
    }
    if (buffer.trim()) consume(buffer);
    if (!completed) {
      throw new Error("Le flux Hermes Agent a été interrompu avant la fin de la mission.");
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}


export type VisualDocFigure = {
  id: string;
  ocr_id?: string;
  filename: string;
  url: string;
  short_title: string;
  alt: string;
  image_type?: string;
  visible_text?: string;
  width?: number;
  height?: number;
};

export type VisualDocPage = {
  page: number;
  page_image: string;
  page_image_url: string;
  compiled_markdown?: string;
  figures: VisualDocFigure[];
};

export type VisualDocCategoryId =
  | "boardgame"
  | "rpg_lore"
  | "scientific"
  | "financial"
  | "technical"
  | "legal"
  | "medical"
  | "educational"
  | "general";

export type VisualDocCategorySpec = {
  id: VisualDocCategoryId;
  emoji: string;
  label: string;
  shortLabel: string;
  forumLabel: string;
  autoForumSearch: boolean;
};

export const VISUAL_DOC_CATEGORIES: VisualDocCategorySpec[] = [
  {
    id: "boardgame",
    emoji: "🎲",
    label: "Règle de jeu de société / Cartes / Wargame",
    shortLabel: "Jeu de société",
    forumLabel: "BoardGameGeek (Rules & FAQ), CWOWD, TricTrac",
    autoForumSearch: true,
  },
  {
    id: "rpg_lore",
    emoji: "🐉",
    label: "Jeu de Rôle (JdR / TTRPG) & Livre d'univers",
    shortLabel: "Jeu de Rôle (JdR)",
    forumLabel: "RPG StackExchange, Reddit r/rpg, CasusNO, BGG",
    autoForumSearch: true,
  },
  {
    id: "scientific",
    emoji: "🔬",
    label: "Rapport / Article scientifique & Recherche",
    shortLabel: "Rapport scientifique",
    forumLabel: "PubMed, arXiv, Semantic Scholar, PubPeer, StackExchange",
    autoForumSearch: true,
  },
  {
    id: "financial",
    emoji: "📈",
    label: "Rapport financier / Bourse / Résultats",
    shortLabel: "Rapport financier",
    forumLabel: "ZoneBourse, Seeking Alpha, Boursorama, AMF/SEC",
    autoForumSearch: true,
  },
  {
    id: "technical",
    emoji: "🛠️",
    label: "Manuel technique / Matériel / Logiciel",
    shortLabel: "Manuel technique",
    forumLabel: "StackOverflow, GitHub Discussions, SuperUser, Reddit Tech",
    autoForumSearch: true,
  },
  {
    id: "legal",
    emoji: "⚖️",
    label: "Contrat / Texte juridique / Fiscalité / Assurance",
    shortLabel: "Juridique & Contrat",
    forumLabel: "Légifrance, Service-Public, Cour de cassation, Village de la Justice",
    autoForumSearch: true,
  },
  {
    id: "medical",
    emoji: "🩺",
    label: "Document médical / Protocole clinique / Notice",
    shortLabel: "Médical & Santé",
    forumLabel: "HAS, ANSM, Vidal, PubMed, Cochrane",
    autoForumSearch: true,
  },
  {
    id: "educational",
    emoji: "🎓",
    label: "Cours / Manuel scolaire / Support pédagogique",
    shortLabel: "Cours & Pédagogie",
    forumLabel: "StackExchange, Bibm@th, Wikipédia, Éduscol",
    autoForumSearch: true,
  },
  {
    id: "general",
    emoji: "📄",
    label: "Autre document illustré / Livre / Magazine",
    shortLabel: "Document général",
    forumLabel: "Recherche web générale & forums pertinents",
    autoForumSearch: false,
  },
];

export type VisualDocLanguageId =
  | "fr"
  | "en"
  | "es"
  | "de"
  | "it"
  | "pt"
  | "nl"
  | "ja"
  | "zh"
  | "ar"
  | "auto";

export type VisualDocLanguageSpec = {
  id: VisualDocLanguageId;
  flag: string;
  label: string;
  nativeLabel: string;
};

export const VISUAL_DOC_LANGUAGES: VisualDocLanguageSpec[] = [
  { id: "fr", flag: "🇫🇷", label: "Français", nativeLabel: "Français" },
  { id: "en", flag: "🇬🇧", label: "Anglais", nativeLabel: "English" },
  { id: "es", flag: "🇪🇸", label: "Espagnol", nativeLabel: "Español" },
  { id: "de", flag: "🇩🇪", label: "Allemand", nativeLabel: "Deutsch" },
  { id: "it", flag: "🇮🇹", label: "Italien", nativeLabel: "Italiano" },
  { id: "pt", flag: "🇵🇹", label: "Portugais", nativeLabel: "Português" },
  { id: "nl", flag: "🇳🇱", label: "Néerlandais", nativeLabel: "Nederlands" },
  { id: "ja", flag: "🇯🇵", label: "Japonais", nativeLabel: "日本語" },
  { id: "zh", flag: "🇨🇳", label: "Chinois", nativeLabel: "中文" },
  { id: "ar", flag: "🇸🇦", label: "Arabe", nativeLabel: "العربية" },
  { id: "auto", flag: "🌐", label: "Auto (langue du doc)", nativeLabel: "Auto" },
];

export type SupplementaryDocRoleId = "faq_errata" | "aide_de_jeu" | "extension" | "annexe";

export const SUPPLEMENTARY_DOC_ROLES: { id: SupplementaryDocRoleId; emoji: string; label: string }[] = [
  { id: "faq_errata", emoji: "📜", label: "FAQ / Errata officiel" },
  { id: "aide_de_jeu", emoji: "🧭", label: "Aide de jeu / Référence" },
  { id: "extension", emoji: "🧩", label: "Extension / Module" },
  { id: "annexe", emoji: "📄", label: "Document / Annexe" },
];

export type VisualDocExternalLink = {
  id: string;
  url: string;
  link_type: "youtube" | "forum" | "site" | "document" | string;
  doc_role?: SupplementaryDocRoleId | string;
  doc_role_label?: string;
  filename?: string;
  mime_type?: string;
  file_size?: number;
  asset_prefix?: string;
  page_count?: number;
  figure_count?: number;
  compiled_markdown?: string;
  pages?: VisualDocPage[];
  domain?: string;
  title: string;
  video_id?: string | null;
  duration?: string | null;
  author?: string | null;
  summary_markdown: string;
  extracted_text?: string;
  extracted_chars?: number;
  created_at?: string;
};

export type VisualDocIngestStatus =
  | "queued"
  | "rendering"
  | "ocr"
  | "vision"
  | "translating"
  | "ready"
  | "paused"
  | "failed";

export type VisualDocVisionMode = "smart" | "all" | "none";

export type VisualDocTocEntry = {
  page: number;
  headings?: string[];
  tables?: string[];
  figures?: string[];
  xrefs?: number[];
};

export type VisualDocSummary = {
  id: string;
  slug: string;
  title: string;
  filename: string;
  source_type: "pdf" | "images" | "youtube" | string;
  youtube_video_id?: string | null;
  youtube_url?: string | null;
  youtube_author?: string | null;
  youtube_duration?: string | null;
  youtube_links?: Array<{
    id: string;
    title: string;
    video_id: string;
    url: string;
    duration?: string | null;
  }>;
  doc_category?: VisualDocCategoryId | string;
  doc_category_label?: string;
  work_language?: VisualDocLanguageId | string;
  work_language_label?: string;
  forum_label?: string;
  ocr_model?: string;
  vision_enriched?: boolean;
  vision_mode?: VisualDocVisionMode | string;
  ingest_status?: VisualDocIngestStatus | string;
  ingest_stage?: string;
  ingest_done?: number;
  ingest_total?: number;
  ingest_error?: string;
  page_count: number;
  figure_count: number;
  link_count?: number;
  supplementary_docs?: Array<{
    id: string;
    title: string;
    asset_prefix: string;
    page_count: number;
  }>;
  has_custom_cover?: boolean;
  cover_url?: string | null;
  compiled_chars?: number;
  warnings?: string[];
  created_at: string;
  updated_at: string;
};

export type VisualDocDetail = VisualDocSummary & {
  compiled_markdown: string;
  pages: VisualDocPage[];
  toc_index?: VisualDocTocEntry[];
  external_links?: VisualDocExternalLink[];
};

export async function listVisualDocs(): Promise<VisualDocSummary[]> {
  return api<VisualDocSummary[]>("/visual-docs");
}

export async function getVisualDoc(docId: string): Promise<VisualDocDetail> {
  return api<VisualDocDetail>(`/visual-docs/${docId}`);
}

export async function ingestVisualDoc(params: {
  files?: File[];
  youtubeUrl?: string;
  supplementaryFiles?: File[];
  coverImage?: File | null;
  title?: string;
  docCategory?: string;
  workLanguage?: string;
  links?: string[];
  enrichVision?: boolean;
  visionMode?: VisualDocVisionMode;
  asyncIngest?: boolean;
}): Promise<VisualDocDetail> {
  const form = new FormData();
  for (const file of params.files || []) {
    form.append("files", file);
  }
  if (params.youtubeUrl?.trim()) {
    form.append("youtube_url", params.youtubeUrl.trim());
  }
  if (params.supplementaryFiles && params.supplementaryFiles.length > 0) {
    for (const sFile of params.supplementaryFiles) {
      form.append("supplementary_files", sFile);
    }
  }
  if (params.coverImage) {
    form.append("cover_image", params.coverImage);
  }
  if (params.title?.trim()) {
    form.append("title", params.title.trim());
  }
  if (params.docCategory?.trim()) {
    form.append("doc_category", params.docCategory.trim());
  }
  if (params.workLanguage?.trim()) {
    form.append("work_language", params.workLanguage.trim());
  }
  if (params.links && params.links.length > 0) {
    form.append("links", JSON.stringify(params.links));
  }
  const resolvedVision = params.visionMode ?? (params.enrichVision === false ? "none" : "smart");
  form.append("vision_mode", resolvedVision);
  form.append("enrich_vision", resolvedVision === "none" ? "false" : "true");
  if (params.asyncIngest) {
    form.append("async_ingest", "true");
  }
  return api<VisualDocDetail>("/visual-docs", {
    method: "POST",
    body: form,
  });
}

export async function resumeVisualDocIngest(docId: string): Promise<VisualDocDetail> {
  return api<VisualDocDetail>(`/visual-docs/${docId}/resume`, {
    method: "POST",
  });
}

export async function uploadVisualDocCover(docId: string, file: File): Promise<VisualDocDetail> {
  const form = new FormData();
  form.append("file", file);
  return api<VisualDocDetail>(`/visual-docs/${docId}/cover`, {
    method: "POST",
    body: form,
  });
}

export async function resetVisualDocCover(docId: string): Promise<VisualDocDetail> {
  return api<VisualDocDetail>(`/visual-docs/${docId}/cover`, {
    method: "DELETE",
  });
}

export async function uploadVisualDocSupplementaryFiles(
  docId: string,
  params: {
    files: File[];
    docRole?: string;
    title?: string;
  },
): Promise<VisualDocDetail> {
  const form = new FormData();
  for (const file of params.files) {
    form.append("files", file);
  }
  if (params.docRole?.trim()) {
    form.append("doc_role", params.docRole.trim());
  }
  if (params.title?.trim()) {
    form.append("title", params.title.trim());
  }
  return api<VisualDocDetail>(`/visual-docs/${docId}/supplementary-files`, {
    method: "POST",
    body: form,
  });
}

export async function addVisualDocLinks(
  docId: string,
  urls: string[],
  title?: string,
): Promise<VisualDocDetail> {
  return api<VisualDocDetail>(`/visual-docs/${docId}/links`, {
    method: "POST",
    body: JSON.stringify({ urls, title: title?.trim() || undefined }),
  });
}

export async function refreshVisualDocLink(
  docId: string,
  linkId: string,
): Promise<VisualDocDetail> {
  return api<VisualDocDetail>(`/visual-docs/${docId}/links/${linkId}/refresh`, {
    method: "POST",
  });
}

export async function deleteVisualDocLink(
  docId: string,
  linkId: string,
): Promise<VisualDocDetail> {
  return api<VisualDocDetail>(`/visual-docs/${docId}/links/${linkId}`, {
    method: "DELETE",
  });
}

export async function renameVisualDocLink(
  docId: string,
  linkId: string,
  body: { title?: string; filename?: string },
): Promise<VisualDocDetail> {
  return api<VisualDocDetail>(`/visual-docs/${docId}/links/${linkId}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export async function updateVisualDoc(
  docId: string,
  body: { title?: string; filename?: string; doc_category?: string; work_language?: string; compiled_markdown?: string },
): Promise<VisualDocDetail> {
  return api<VisualDocDetail>(`/visual-docs/${docId}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export async function translateVisualDoc(
  docId: string,
  workLanguage?: string,
): Promise<VisualDocDetail> {
  return api<VisualDocDetail>(`/visual-docs/${docId}/translate`, {
    method: "POST",
    body: JSON.stringify(workLanguage ? { work_language: workLanguage } : {}),
  });
}

export async function listVisualDocQas(
  docId: string,
  query?: string,
): Promise<VisualDocQAItem[]> {
  const qs = query && query.trim() ? `?q=${encodeURIComponent(query.trim())}` : "";
  const res = await api<{ items: VisualDocQAItem[] }>(`/visual-docs/${docId}/qa${qs}`);
  return res.items ?? [];
}

export async function searchVisualDocQas(
  docId: string,
  query: string,
  limit = 4,
  minScore = 0.38,
  useSemantic = false,
): Promise<VisualDocQAItem[]> {
  const res = await api<{ items: VisualDocQAItem[] }>(`/visual-docs/${docId}/qa/search`, {
    method: "POST",
    body: JSON.stringify({ query, limit, min_score: minScore, use_semantic: useSemantic }),
  });
  return res.items ?? [];
}

export async function updateVisualDocQa(
  docId: string,
  qaId: string,
  body: { question?: string; answer?: string; is_pinned?: boolean },
): Promise<VisualDocQAItem> {
  return api<VisualDocQAItem>(`/visual-docs/${docId}/qa/${qaId}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export async function deleteVisualDocQa(docId: string, qaId: string): Promise<void> {
  await api<void>(`/visual-docs/${docId}/qa/${qaId}`, { method: "DELETE" });
}

export type ShareVisualDocFamilyResult = {
  mode: "copy" | "move";
  source_doc_id: string;
  recipients: Array<{
    user_id: string;
    username: string;
    doc_id: string;
    slug: string;
  }>;
};

export async function getFamilyGroup(): Promise<FamilyGroupInfo> {
  return api<FamilyGroupInfo>("/family");
}

export async function shareVisualDocWithFamily(
  docId: string,
  params: { targetUserIds: string[]; mode: "copy" | "move" },
): Promise<ShareVisualDocFamilyResult> {
  return api<ShareVisualDocFamilyResult>(`/visual-docs/${docId}/share-family`, {
    method: "POST",
    body: JSON.stringify({
      target_user_ids: params.targetUserIds,
      mode: params.mode,
    }),
  });
}

export async function deleteVisualDoc(docId: string): Promise<void> {
  return api<void>(`/visual-docs/${docId}`, { method: "DELETE" });
}

export async function attachVisualDocToConversation(
  conversationId: string,
  docId: string,
): Promise<Conversation> {
  return api<Conversation>(`/conversations/${conversationId}/visual-docs/${docId}`, {
    method: "POST",
  });
}

export async function detachVisualDocFromConversation(
  conversationId: string,
  docId: string,
): Promise<Conversation> {
  return api<Conversation>(`/conversations/${conversationId}/visual-docs/${docId}`, {
    method: "DELETE",
  });
}

// === Studio Présentations façon NotebookLM ===

export type PresentationRenderMode = "visual_deck" | "hybrid";
export type PresentationDeckFormat = "presenter" | "detailed";
export type PresentationLengthPreset = "short" | "standard" | "long";
export type PresentationSlideType =
  | "cover"
  | "agenda"
  | "kpi"
  | "bullets"
  | "cards"
  | "infographic"
  | "quote"
  | "conclusion";

export type PresentationStylePreset = {
  id: string;
  name: string;
  tagline: string;
  is_dark: boolean;
  colors: {
    bg: string;
    surface: string;
    ink: string;
    muted: string;
    accent: string;
  };
  art_direction: string;
};

export type PresentationFormatOption = {
  id: PresentationDeckFormat;
  name: string;
  description: string;
};

export type PresentationLengthOption = {
  id: PresentationLengthPreset;
  name: string;
  min_slides: number;
  max_slides: number;
  target: number;
};

export type PresentationPresetCatalog = {
  styles: PresentationStylePreset[];
  formats: PresentationFormatOption[];
  lengths: PresentationLengthOption[];
  preferred_image_model: string;
  nano_banana_pro_id: string;
  preferred_text_model: string;
};

export type PresentationSlideBullet = {
  bold: string;
  text: string;
};

export type PresentationSlideKpi = {
  value: string;
  label: string;
};

export type PresentationSlideCard = {
  title: string;
  badge?: string;
  text: string;
};

export type PresentationSlideContent = {
  agenda_items?: string[];
  bullets?: PresentationSlideBullet[];
  kpis?: PresentationSlideKpi[];
  cards?: PresentationSlideCard[];
  quote?: string;
  author?: string;
  takeaway?: string;
  takeaways?: string[];
};

export type PresentationSlideItem = {
  id: string;
  presentation_id: string;
  position: number;
  slide_type: PresentationSlideType;
  title: string;
  subtitle: string;
  category: string;
  content_json: PresentationSlideContent;
  speaker_notes: string;
  image_prompt: string;
  generated_image_id: string | null;
  image_url: string | null;
  image_download_url: string | null;
  image_status: "none" | "pending" | "generating" | "ready" | "error";
  image_error: string;
  updated_at: string;
};

export type PresentationSourceMeta = {
  kind: "text" | "attachment" | "visual_doc" | "saved_video";
  id: string;
  title: string;
  chars?: number;
  mime_type?: string;
  page_count?: number;
  url?: string;
};

export type PresentationSummary = {
  id: string;
  title: string;
  subtitle: string;
  render_mode: PresentationRenderMode;
  deck_format: PresentationDeckFormat;
  length_preset: PresentationLengthPreset;
  style_preset: string;
  language: string;
  text_model: string;
  image_model: string;
  status: "draft_plan" | "generating" | "ready" | "error";
  slides_count: number;
  ready_images_count: number;
  cover_image_url: string | null;
  sources_count: number;
  created_at: string;
  updated_at: string;
};

export type PresentationDetail = PresentationSummary & {
  prompt: string;
  custom_style: string;
  error_message: string;
  visual_bible: {
    palette?: string[];
    typography?: string;
    visual_motif?: string;
    motif?: string;
  };
  sources_meta: PresentationSourceMeta[];
  slides: PresentationSlideItem[];
  pdf_url: string;
  html_url: string;
  html_download_url: string;
};

export type PresentationCreatePayload = {
  title?: string;
  prompt?: string;
  render_mode: PresentationRenderMode;
  deck_format: PresentationDeckFormat;
  length_preset: PresentationLengthPreset;
  style_preset: string;
  custom_style?: string;
  language?: string;
  text_model?: string;
  image_model?: string;
  text_blocks?: { title: string; content: string }[];
  attachment_ids?: string[];
  visual_doc_ids?: string[];
  saved_video_ids?: string[];
};

export type PresentationStreamEvent =
  | { type: "status"; data: { stage?: string; message?: string } }
  | { type: "plan_ready"; data: { presentation: PresentationDetail } }
  | { type: "slide_started"; data: { slide_id: string; position: number; title: string; total: number } }
  | {
      type: "slide_ready";
      data: { slide: PresentationSlideItem; completed: number; total_targets: number; total: number };
    }
  | { type: "slide_error"; data: { slide_id: string; position: number; error: string } }
  | { type: "done"; data: { presentation: PresentationDetail } };

export async function fetchPresentationPresets(): Promise<PresentationPresetCatalog> {
  return api<PresentationPresetCatalog>("/presentations/presets");
}

export async function fetchPresentations(): Promise<PresentationSummary[]> {
  return api<PresentationSummary[]>("/presentations");
}

export async function fetchPresentation(id: string, signal?: AbortSignal): Promise<PresentationDetail> {
  return api<PresentationDetail>(`/presentations/${id}`, { signal });
}

export async function uploadPresentationSource(file: File): Promise<Attachment> {
  const form = new FormData();
  form.append("file", file);
  return api<Attachment>("/presentations/upload-source", {
    method: "POST",
    body: form,
  });
}

export async function createPresentationPlan(
  payload: PresentationCreatePayload,
  signal?: AbortSignal,
): Promise<PresentationDetail> {
  return api<PresentationDetail>("/presentations/plan", {
    method: "POST",
    body: JSON.stringify(payload),
    signal,
  });
}

export async function updatePresentation(
  id: string,
  body: {
    title?: string;
    subtitle?: string;
    render_mode?: PresentationRenderMode;
    style_preset?: string;
    custom_style?: string;
    image_model?: string;
  },
): Promise<PresentationDetail> {
  return api<PresentationDetail>(`/presentations/${id}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export async function deletePresentation(id: string): Promise<void> {
  return api<void>(`/presentations/${id}`, { method: "DELETE" });
}

export async function addPresentationSlide(
  presentationId: string,
  body: {
    slide_type?: PresentationSlideType;
    title: string;
    subtitle?: string;
    category?: string;
    content_json?: PresentationSlideContent;
    speaker_notes?: string;
    image_prompt?: string;
  },
): Promise<PresentationDetail> {
  return api<PresentationDetail>(`/presentations/${presentationId}/slides`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function updatePresentationSlide(
  presentationId: string,
  slideId: string,
  body: {
    slide_type?: PresentationSlideType;
    title?: string;
    subtitle?: string;
    category?: string;
    content_json?: PresentationSlideContent;
    speaker_notes?: string;
    image_prompt?: string;
  },
): Promise<PresentationSlideItem> {
  return api<PresentationSlideItem>(`/presentations/${presentationId}/slides/${slideId}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export async function deletePresentationSlide(
  presentationId: string,
  slideId: string,
): Promise<PresentationDetail> {
  return api<PresentationDetail>(`/presentations/${presentationId}/slides/${slideId}`, {
    method: "DELETE",
  });
}

export async function reorderPresentationSlides(
  presentationId: string,
  slideIds: string[],
): Promise<PresentationDetail> {
  return api<PresentationDetail>(`/presentations/${presentationId}/slides/reorder`, {
    method: "POST",
    body: JSON.stringify({ slide_ids: slideIds }),
  });
}

export async function regeneratePresentationSlide(
  presentationId: string,
  slideId: string,
  body: { image_prompt?: string; image_model?: string },
): Promise<PresentationSlideItem> {
  return api<PresentationSlideItem>(
    `/presentations/${presentationId}/slides/${slideId}/regenerate`,
    {
      method: "POST",
      body: JSON.stringify(body),
    },
  );
}

async function readPresentationSse(
  url: string,
  body: unknown,
  signal: AbortSignal,
  onEvent: (event: PresentationStreamEvent) => void,
): Promise<void> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok) throw await responseError(response);
  if (!response.body) throw new Error("Le serveur ne fournit aucun flux de présentation.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let completed = false;

  function consume(frame: string) {
    let eventName = "message";
    const lines: string[] = [];
    for (const line of frame.split(/\r?\n/)) {
      if (line.startsWith("event:")) eventName = line.slice(6).trim();
      if (line.startsWith("data:")) lines.push(line.slice(5).replace(/^ /, ""));
    }
    if (!lines.length) return;
    const data = JSON.parse(lines.join("\n"));
    if (eventName === "error") {
      throw new Error((data as { message?: string }).message ?? "Échec de la génération de la présentation.");
    }
    if (
      eventName === "status" ||
      eventName === "plan_ready" ||
      eventName === "slide_started" ||
      eventName === "slide_ready" ||
      eventName === "slide_error" ||
      eventName === "done"
    ) {
      if (eventName === "done") completed = true;
      onEvent({ type: eventName, data } as PresentationStreamEvent);
    }
  }

  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      let match: RegExpMatchArray | null;
      while ((match = buffer.match(/\r?\n\r?\n/))) {
        const index = match.index!;
        consume(buffer.slice(0, index));
        buffer = buffer.slice(index + match[0].length);
      }
      if (done) break;
    }
    if (buffer.trim()) consume(buffer);
    if (!completed) {
      throw new Error("Le flux de génération de la présentation a été interrompu.");
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export async function streamPresentationGeneration(
  payload: PresentationCreatePayload,
  signal: AbortSignal,
  onEvent: (event: PresentationStreamEvent) => void,
): Promise<void> {
  return readPresentationSse("/api/presentations/generate-stream", payload, signal, onEvent);
}

export async function streamPresentationRender(
  presentationId: string,
  body: { only_missing?: boolean; image_model?: string },
  signal: AbortSignal,
  onEvent: (event: PresentationStreamEvent) => void,
): Promise<void> {
  return readPresentationSse(
    `/api/presentations/${presentationId}/render-stream`,
    body,
    signal,
    onEvent,
  );
}

export async function fetchAssetText(url: string, signal?: AbortSignal): Promise<string | null> {
  const response = await fetch(url, { credentials: "include", signal });
  if (!response.ok) return null;
  return response.text();
}

export async function enrichModelProfile(
  modelId: string,
  category: "llm" | "image" = "llm",
  force = false,
): Promise<{ model_id: string; category: "llm" | "image"; profile: ModelProfile }> {
  return api<{ model_id: string; category: "llm" | "image"; profile: ModelProfile }>(
    "/models/enrich-profile",
    {
      method: "POST",
      body: JSON.stringify({ model_id: modelId, category, force }),
    },
  );
}


