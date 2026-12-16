import { api, responseError } from "./api-client";

export type ComponentInputType =
  | "text"
  | "textarea"
  | "number"
  | "slider"
  | "select"
  | "multiselect"
  | "weighted_mix"
  | "boolean"
  | "file_text"
  | "youtube_url"
  | "ticker"
  | "chat_context";

export const TRAVEL_STYLE_OPTIONS: string[] = [
  "Détente & Plage",
  "Sport & Randonnée",
  "Culture & Patrimoine",
  "Gastronomie & Terroir",
  "Nature & Grands espaces",
  "Aventure & Insolite",
  "Bien-être & Spa",
  "Immersion & Vie locale",
  "City-trip & Architecture",
  "Road-trip & Liberté",
  "Famille & Ludique",
  "Photographie & Paysages",
];

export type ComponentCapabilityId =
  | "web_search"
  | "finance_eod"
  | "visual_docs"
  | "saved_videos"
  | "memories"
  | "topics"
  | "skills"
  | "image_gen"
  | "svg_gen"
  | "audio_gen";

export type ComponentUiBrickKind =
  | "markdown"
  | "kpi_cards"
  | "bento_cards"
  | "checklist"
  | "table"
  | "chart"
  | "histogram"
  | "line_chart"
  | "radar_chart"
  | "progress_bars"
  | "gauge"
  | "map"
  | "mind_map"
  | "timeline"
  | "schedule_grid"
  | "decision_matrix"
  | "accordion"
  | "kanban"
  | "comparison"
  | "quiz"
  | "flashcards"
  | "cloze"
  | "study_sheet"
  | "exam_drill"
  | "blank_sheet"
  | "media_gallery"
  | "chat"
  | "sub_component";

export type ComponentRenderMode = "native" | "custom_html";

export type ComponentCategory =
  | "productivite"
  | "finance"
  | "recherche"
  | "apprentissage"
  | "documents"
  | "medias"
  | "carte_reutilisable";

export type ComponentAccentTone = "accent" | "info" | "emerald" | "amber" | "crimson";

export type ComponentIconKey =
  | "puzzle"
  | "sparkles"
  | "radar"
  | "trending-up"
  | "compass"
  | "book-open"
  | "graduation-cap"
  | "bot"
  | "code-2"
  | "image"
  | "volume-2"
  | "file-text"
  | "layout-grid"
  | "layers"
  | "wand-2"
  | "bar-chart-3"
  | "message-square"
  | "check-square"
  | "map-pin"
  | "git-branch"
  | "list-checks"
  | "line-chart"
  | "pie-chart"
  | "pen-tool"
  | "award"
  | "brain";

export interface ComponentInputBrick {
  key: string;
  label: string;
  type: ComponentInputType;
  required: boolean;
  placeholder: string;
  default_value: string;
  help_text?: string;
  prompt?: string;
  options: string[];
  min_value?: number | null;
  max_value?: number | null;
  step?: number | null;
}

export interface ComponentCapabilityBrick {
  id: ComponentCapabilityId;
  enabled: boolean;
  prompt?: string;
  config: Record<string, unknown>;
}

export interface ComponentUiBrick {
  id: string;
  kind: ComponentUiBrickKind;
  title: string;
  subtitle?: string;
  prompt?: string;
  data_key: string;
  sub_component_id?: string | null;
  input_mapping?: Record<string, string>;
  config?: Record<string, unknown>;
}

export interface PipelineStepSpec {
  id: string;
  title: string;
  prompt: string;
  model: string;
}

export interface ComponentChatConfig {
  enabled: boolean;
  welcome_message: string;
  placeholder: string;
  prompt?: string;
  suggested_starters: string[];
}

export interface ComponentStateConfig {
  enabled: boolean;
  description: string;
  initial_state: Record<string, unknown>;
}

export type DesignPresetId =
  | "auto"
  | "botanical_fresh"
  | "editorial_warm"
  | "ocean_travel"
  | "fintech_slate"
  | "academic_atelier"
  | "creative_studio"
  | "minimal_clean";

export type DesignFontPairing =
  | "editorial_serif"
  | "modern_sans"
  | "geometric_tech"
  | "literary_classic"
  | "mono_precision";

export type DesignBgPattern =
  | "none"
  | "dots"
  | "grid"
  | "botanical_waves"
  | "topography"
  | "diagonal_soft";

export type DesignCardStyle = "elevated" | "bordered" | "soft_tinted" | "glass";
export type DesignHeroStyle = "editorial" | "gradient_mesh" | "photo_backdrop" | "minimal";

export interface ComponentDesignConfig {
  preset_id: DesignPresetId;
  accent_color: string;
  secondary_color: string;
  font_pairing: DesignFontPairing;
  bg_pattern: DesignBgPattern;
  card_style: DesignCardStyle;
  hero_enabled: boolean;
  hero_style: DesignHeroStyle;
  hero_badge: string;
  custom_logo_svg: string;
  background_image_url: string;
  background_image_prompt: string;
  background_opacity: number;
}

export interface ComponentManifest {
  schema_version?: number;
  input_bricks: ComponentInputBrick[];
  capability_bricks: ComponentCapabilityBrick[];
  ui_bricks: ComponentUiBrick[];
  pipeline_steps: PipelineStepSpec[];
  chat_config: ComponentChatConfig;
  state_config: ComponentStateConfig;
  design_config?: ComponentDesignConfig;
  legacy_bricks?: Record<string, unknown>[];
}

export interface DynamicComponentSummary {
  id: string;
  slug: string;
  name: string;
  tagline: string;
  description: string;
  category: ComponentCategory | string;
  icon: ComponentIconKey | string;
  accent_tone: ComponentAccentTone | string;
  mission: string;
  model: string;
  creativity: number;
  render_mode: ComponentRenderMode;
  is_pinned: boolean;
  is_reusable_card: boolean;
  is_shared_template: boolean;
  version_number: number;
  inputs_count: number;
  capabilities: ComponentCapabilityId[];
  ui_kinds: ComponentUiBrickKind[];
  chat_enabled: boolean;
  state_enabled: boolean;
  design_config?: ComponentDesignConfig | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface ComponentVersionSnapshot {
  version_number: number;
  saved_at: string;
  name: string;
  tagline: string;
  mission: string;
  system_prompt: string;
  model: string;
  creativity: number;
  render_mode: ComponentRenderMode;
  manifest: ComponentManifest;
  custom_html: string;
}

export interface DynamicComponentDetail extends DynamicComponentSummary {
  system_prompt: string;
  manifest: ComponentManifest;
  custom_html: string;
  canvas_files: { path: string; language: string; content: string }[];
  user_state_json: Record<string, unknown>;
  versions_history: ComponentVersionSnapshot[];
  source_web_page_id?: string | null;
}

export interface StarterComponentTemplate {
  template_id: string;
  name: string;
  slug: string;
  tagline: string;
  description: string;
  category: ComponentCategory;
  icon: ComponentIconKey;
  accent_tone: ComponentAccentTone;
  is_reusable_card: boolean;
  mission: string;
  system_prompt: string;
  model: string;
  creativity: number;
  render_mode: ComponentRenderMode;
  manifest_json: ComponentManifest;
}

export interface SharedComponentTemplate {
  id: string;
  owner_username: string;
  name: string;
  slug: string;
  tagline: string;
  description: string;
  category: ComponentCategory;
  icon: ComponentIconKey;
  accent_tone: ComponentAccentTone;
  is_reusable_card: boolean;
  mission: string;
  manifest: ComponentManifest;
}

export interface KpiCardItem {
  label: string;
  value: string;
  delta?: string;
  tone?: "positive" | "negative" | "neutral";
}

export interface BentoCardItem {
  title: string;
  badge?: string;
  body: string;
  highlights?: string[];
}

export interface TableOutputData {
  columns: string[];
  rows: (string | number | boolean)[][];
}

export interface ChartOutputData {
  label?: string;
  unit?: string;
  items?: { name: string; value: number }[];
  labels?: string[];
  series?: { name: string; values: number[] }[];
}

export interface ClozeBrickItemOutput {
  sentence?: string;
  text_with_blanks: string;
  missing_words: string[];
  hints?: string[];
  options?: string[];
  explanation?: string;
}

export interface StudySheetOutputData {
  definitions?: { term: string; definition: string; example?: string }[];
  formulas?: { name: string; latex: string; meaning?: string }[];
  mnemonics?: { hook: string; explanation: string }[];
  traps?: { mistake: string; correction: string }[];
}

export interface ExamDrillItemOutput {
  question: string;
  difficulty?: string;
  points?: number;
  hint?: string;
  model_answer: string;
  rubric?: string[];
}

export interface BlankSheetCorrectionItem {
  user_quote: string;
  issue: string;
  correction: string;
}

export interface BlankSheetMissingItem {
  concept: string;
  hint_question: string;
}

export interface BlankSheetRoundEntry {
  round: number;
  score: number;
  grade_20?: string;
  verdict?: string;
  user_text?: string;
}

export interface BlankSheetOutputData {
  status?: "awaiting_submission" | "graded";
  prompt_consigne?: string;
  expected_pillars?: string[];
  round?: number;
  user_text?: string;
  score?: number;
  grade_20?: string;
  progress_delta?: string;
  verdict?: string;
  mastered?: string[];
  corrections?: BlankSheetCorrectionItem[];
  missing_concepts?: BlankSheetMissingItem[];
  next_challenge?: string;
  ideal_synthesis?: string;
  rounds_history?: BlankSheetRoundEntry[];
}

export interface GaugeOutputData {
  score: number;
  label?: string;
  verdict?: string;
  rationale?: string;
}

export interface QuizQuestionOutput {
  question: string;
  options: string[];
  answer_index: number;
  explanation?: string;
}

export interface ChecklistItemOutput {
  label: string;
  detail?: string;
  tag?: string;
  checked?: boolean;
}

export interface MapPointOutput {
  name: string;
  lat: number;
  lon: number;
  category?: string;
  value?: string;
  description?: string;
}

export interface MapOutputData {
  title?: string;
  points: MapPointOutput[];
}

export interface MindMapChildNode {
  label: string;
  detail?: string;
}

export interface MindMapBranchNode {
  label: string;
  summary?: string;
  children?: MindMapChildNode[];
}

export interface MindMapOutputData {
  root: string;
  branches: MindMapBranchNode[];
}

export interface TimelineStepOutput {
  date: string;
  title: string;
  description?: string;
  badge?: string;
}

export interface KanbanColumnOutput {
  column: string;
  items: { title: string; badge?: string; detail?: string }[];
}

export interface ComparisonOptionOutput {
  name: string;
  score?: number;
  badge?: string;
  pros?: string[];
  cons?: string[];
}

export interface ComparisonOutputData {
  verdict?: string;
  options: ComparisonOptionOutput[];
}

export interface FlashcardBrickOutput {
  category?: string;
  recto: string;
  verso: string;
}

export interface MediaOutputItem {
  kind: "image" | "audio";
  url: string;
  caption?: string;
}

export interface SubCardOutputItem {
  brick_id: string;
  sub_component_id: string;
  name: string;
  icon: string;
  accent_tone: string;
  outputs: ComponentRunOutputs;
}

export interface RadarChartOutputData {
  max_value?: number;
  axes: string[];
  series: { name: string; values: number[] }[];
}

export interface ProgressBarItemOutput {
  label: string;
  value: number;
  target?: number;
  unit?: string;
  pct: number;
  tone?: "positive" | "warning" | "negative" | "neutral" | string;
  detail?: string;
}

export interface ProgressBarsOutputData {
  summary?: string;
  items: ProgressBarItemOutput[];
}

export interface ScheduleSlotOutput {
  time: string;
  title: string;
  detail?: string;
  badge?: string;
}

export interface ScheduleDayOutput {
  day: string;
  subtitle?: string;
  slots: ScheduleSlotOutput[];
}

export interface ScheduleGridOutputData {
  days: ScheduleDayOutput[];
}

export interface DecisionMatrixItemOutput {
  title: string;
  detail?: string;
  badge?: string;
}

export interface DecisionMatrixQuadrantOutput {
  title: string;
  tone?: "positive" | "warning" | "negative" | "info" | string;
  items: DecisionMatrixItemOutput[];
}

export interface DecisionMatrixOutputData {
  subtitle?: string;
  quadrants: DecisionMatrixQuadrantOutput[];
}

export interface AccordionItemOutput {
  title: string;
  badge?: string;
  summary?: string;
  content?: string;
  bullets?: string[];
}

export interface ComponentRunOutputs {
  summary_title?: string;
  markdown?: string;
  kpis?: KpiCardItem[];
  cards?: BentoCardItem[];
  table?: TableOutputData;
  chart?: ChartOutputData;
  histogram?: ChartOutputData;
  line_chart?: ChartOutputData;
  radar_chart?: RadarChartOutputData;
  progress_bars?: ProgressBarsOutputData;
  gauge?: GaugeOutputData;
  map?: MapOutputData;
  mind_map?: MindMapOutputData;
  checklist?: ChecklistItemOutput[];
  timeline?: TimelineStepOutput[];
  schedule_grid?: ScheduleGridOutputData;
  decision_matrix?: DecisionMatrixOutputData;
  accordion?: AccordionItemOutput[];
  kanban?: KanbanColumnOutput[];
  comparison?: ComparisonOutputData;
  quiz?: QuizQuestionOutput[];
  flashcards?: FlashcardBrickOutput[];
  cloze?: ClozeBrickItemOutput[];
  study_sheet?: StudySheetOutputData;
  exam_drill?: ExamDrillItemOutput[];
  blank_sheet?: BlankSheetOutputData;
  media?: MediaOutputItem[];
  sub_cards?: SubCardOutputItem[];
  assistant_reply?: string;
  sources?: { title?: string; url?: string; snippet?: string }[];
  state_updates?: Record<string, unknown>;
  [extraKey: string]: unknown;
}

export interface DynamicComponentRun {
  id: string;
  component_id: string;
  title: string;
  inputs: Record<string, unknown>;
  outputs: ComponentRunOutputs;
  messages: { role: "user" | "assistant"; content: string }[];
  status: string;
  model_used: string;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface ComponentWizardQuestion {
  id: string;
  question: string;
  options: string[];
  allow_multiple: boolean;
  recommended_option?: string;
}

export interface ComponentWizardDraft {
  name: string;
  slug: string;
  tagline: string;
  description: string;
  category: ComponentCategory | string;
  icon: ComponentIconKey | string;
  accent_tone: ComponentAccentTone | string;
  mission: string;
  system_prompt: string;
  creativity: number;
  is_reusable_card: boolean;
  manifest: ComponentManifest;
}

export interface ComponentWizardInterviewResponse {
  status: "questions" | "ready";
  assistant_message: string;
  questions: ComponentWizardQuestion[];
  draft_component: ComponentWizardDraft;
}

// ---------------------------------------------------------------------------
// Catalogues descriptifs des briques (UI Lego Builder)
// ---------------------------------------------------------------------------

export const COMPONENT_CATEGORIES: { id: ComponentCategory; label: string }[] = [
  { id: "productivite", label: "Productivité & Outils" },
  { id: "finance", label: "Finance & Marchés" },
  { id: "recherche", label: "Recherche & Veille" },
  { id: "documents", label: "Documents & Vidéos" },
  { id: "apprentissage", label: "Apprentissage & Coach" },
  { id: "medias", label: "Création Média" },
  { id: "carte_reutilisable", label: "Cartes Réutilisables" },
];

export const INPUT_BRICK_SPECS: {
  type: ComponentInputType;
  label: string;
  hint: string;
}[] = [
  { type: "text", label: "Texte court", hint: "Mot-clé, titre, question concise" },
  { type: "textarea", label: "Texte long", hint: "Notes, paragraphe, consignes détaillées" },
  { type: "number", label: "Nombre", hint: "Montant, durée, quantité chiffrée" },
  { type: "slider", label: "Curseur gradué", hint: "Intensité, niveau de difficulté, horizon" },
  { type: "select", label: "Liste déroulante", hint: "Choix unique parmi des options" },
  { type: "multiselect", label: "Choix multiples", hint: "Pastilles sélectionnables" },
  { type: "weighted_mix", label: "Mix pondéré % (Jauges 100%)", hint: "Ex: 80% Détente · 20% Sport" },
  { type: "boolean", label: "Interrupteur Oui/Non", hint: "Activer ou désactiver une option" },
  { type: "file_text", label: "Fichier / Document", hint: "PDF, Word .docx/.doc, CSV, Markdown" },
  { type: "youtube_url", label: "Lien YouTube", hint: "Extrait automatiquement la transcription" },
  { type: "ticker", label: "Ticker / Matière 1re", hint: "Ex: AI.PA, AAPL.US, XAUUSD.FOREX" },
  { type: "chat_context", label: "Contexte du tchat actif", hint: "Injecte le fil de la discussion en cours" },
];

export const CAPABILITY_BRICK_SPECS: {
  id: ComponentCapabilityId;
  label: string;
  group: "Recherche & Données" | "Bibliothèques monClair" | "Médias Génératifs";
  description: string;
}[] = [
  {
    id: "web_search",
    label: "Recherche Web (SearXNG)",
    group: "Recherche & Données",
    description: "Collecte en temps réel des sources web vérifiables.",
  },
  {
    id: "finance_eod",
    label: "Marchés Financiers EODHD",
    group: "Recherche & Données",
    description: "Cotations, statistiques, matières premières et watchlists.",
  },
  {
    id: "visual_docs",
    label: "Documents Illustrés",
    group: "Bibliothèques monClair",
    description: "Consulte vos livrets, rapports et manuels compilés.",
  },
  {
    id: "saved_videos",
    label: "Mes Vidéos YouTube",
    group: "Bibliothèques monClair",
    description: "Exploite les transcriptions et résumés de votre vidéothèque.",
  },
  {
    id: "memories",
    label: "Mémoire Personnelle",
    group: "Bibliothèques monClair",
    description: "Personnalise selon vos préférences et faits mémorisés.",
  },
  {
    id: "topics",
    label: "Espaces Thématiques",
    group: "Bibliothèques monClair",
    description: "Relie l'analyse à vos projets et jalons en cours.",
  },
  {
    id: "skills",
    label: "Compétences Métier",
    group: "Bibliothèques monClair",
    description: "Injecte vos prompts experts réutilisables.",
  },
  {
    id: "image_gen",
    label: "Illustration IA (Studio Image)",
    group: "Médias Génératifs",
    description: "Génère un visuel 16:9 Nano Banana Pro / Ideogram.",
  },
  {
    id: "svg_gen",
    label: "Schéma Vectoriel SVG",
    group: "Médias Génératifs",
    description: "Produit un visuel vectoriel SVG net et assaini.",
  },
  {
    id: "audio_gen",
    label: "Audio & Musique (ElevenLabs)",
    group: "Médias Génératifs",
    description: "Génère un bruitage ou jingle musical d'accompagnement.",
  },
];

export const UI_BRICK_SPECS: {
  kind: ComponentUiBrickKind;
  label: string;
  group:
    | "Pédagogie & Révision de Cours"
    | "Histogrammes, Courbes & Cartographie"
    | "Cartes, Listes & Tableaux"
    | "Médias, Tchat & Sous-composants";
  icon: ComponentIconKey;
  defaultDataKey: string;
  hint: string;
}[] = [
  // 1. Pédagogie & Révision de Cours
  { kind: "blank_sheet", label: "La Page Blanche (Correcteur & Allers-Retours)", group: "Pédagogie & Révision de Cours", icon: "pen-tool", defaultDataKey: "blank_sheet", hint: "Écrivez tout ce que vous savez : correction chirurgicale, oublis & relances" },
  { kind: "flashcards", label: "Flashcards 3D Retournables", group: "Pédagogie & Révision de Cours", icon: "graduation-cap", defaultDataKey: "flashcards", hint: "Cartes recto/verso 3D, mélange, raccourcis clavier & suivi acquis" },
  { kind: "quiz", label: "Quizz QCM Noté & Commenté", group: "Pédagogie & Révision de Cours", icon: "check-square", defaultDataKey: "quiz", hint: "Score en direct, progression et justification détaillée" },
  { kind: "cloze", label: "Texte à Trous Interactif (Cloze)", group: "Pédagogie & Révision de Cours", icon: "pen-tool", defaultDataKey: "cloze", hint: "Mots clés à compléter, banque de mots, indices et correction" },
  { kind: "study_sheet", label: "Fiche de Révision Express", group: "Pédagogie & Révision de Cours", icon: "brain", defaultDataKey: "study_sheet", hint: "Définitions, formules LaTeX/KaTeX, mnémotechniques & pièges" },
  { kind: "exam_drill", label: "Annales & Questions à Corrigé Caché", group: "Pédagogie & Révision de Cours", icon: "award", defaultDataKey: "exam_drill", hint: "Brouillon actif, indice, barème détaillé et auto-note /20" },

  // 2. Histogrammes, Courbes & Cartographie
  { kind: "histogram", label: "Histogramme & Distribution", group: "Histogrammes, Courbes & Cartographie", icon: "bar-chart-3", defaultDataKey: "histogram", hint: "Barres verticales graduées, moyenne μ, survol et Donut" },
  { kind: "line_chart", label: "Courbes, Aires & Tendances", group: "Histogrammes, Courbes & Cartographie", icon: "line-chart", defaultDataKey: "line_chart", hint: "Courbes lissées multi-séries, aires dégradées et réticule" },
  { kind: "radar_chart", label: "Graphique Radar Multi-Axes", group: "Histogrammes, Courbes & Cartographie", icon: "radar", defaultDataKey: "radar_chart", hint: "Polygone comparatif multi-critères (profil, compétences, équilibre)" },
  { kind: "progress_bars", label: "Barres de Répartition & Objectifs", group: "Histogrammes, Courbes & Cartographie", icon: "trending-up", defaultDataKey: "progress_bars", hint: "Jauges horizontales avec cible, pourcentage et statut visuel" },
  { kind: "chart", label: "Graphique Comparatif Polyvalent", group: "Histogrammes, Courbes & Cartographie", icon: "pie-chart", defaultDataKey: "chart", hint: "Barres horizontales, histogramme, courbe ou camembert" },
  { kind: "gauge", label: "Jauge / Scorecard /100", group: "Histogrammes, Courbes & Cartographie", icon: "radar", defaultDataKey: "gauge", hint: "Score visuel sur 100 et verdict" },
  { kind: "map", label: "Carte Géographique (OSM / Relief)", group: "Histogrammes, Courbes & Cartographie", icon: "map-pin", defaultDataKey: "map", hint: "Carte WebGL zoomable, itinéraire GPS et fiches étapes" },
  { kind: "mind_map", label: "Mind Map Interactive (Markmap)", group: "Histogrammes, Courbes & Cartographie", icon: "git-branch", defaultDataKey: "mind_map", hint: "Arbre mental organique dépliable avec zoom/pan" },
  { kind: "timeline", label: "Frise Chronologique", group: "Histogrammes, Courbes & Cartographie", icon: "compass", defaultDataKey: "timeline", hint: "Jalons datés et étapes séquentielles" },

  // 3. Cartes, Listes & Tableaux
  { kind: "schedule_grid", label: "Planning & Semainier Structuré", group: "Cartes, Listes & Tableaux", icon: "layout-grid", defaultDataKey: "schedule_grid", hint: "Grille par jours et créneaux (menus, révisions, programmes)" },
  { kind: "decision_matrix", label: "Matrice 2×2 (SWOT / Eisenhower)", group: "Cartes, Listes & Tableaux", icon: "layers", defaultDataKey: "decision_matrix", hint: "4 quadrants stratégiques colorés (Forces, Risques, Impact/Effort)" },
  { kind: "accordion", label: "Accordéon Recettes, FAQ & Étapes", group: "Cartes, Listes & Tableaux", icon: "book-open", defaultDataKey: "accordion", hint: "Sections dépliables avec badges, recherche et puces détaillées" },
  { kind: "checklist", label: "Liste & Checklist Interactive", group: "Cartes, Listes & Tableaux", icon: "list-checks", defaultDataKey: "checklist", hint: "Liste d'actions cochables avec progression" },
  { kind: "kpi_cards", label: "Cartes KPI Chiffrées", group: "Cartes, Listes & Tableaux", icon: "trending-up", defaultDataKey: "kpis", hint: "3 à 6 métriques alignées" },
  { kind: "bento_cards", label: "Cartes Bento Thématiques", group: "Cartes, Listes & Tableaux", icon: "layout-grid", defaultDataKey: "cards", hint: "Blocs synthétiques à puces" },
  { kind: "table", label: "Tableau Triable & Filtrable", group: "Cartes, Listes & Tableaux", icon: "file-text", defaultDataKey: "table", hint: "Matrice structurée recherchable" },
  { kind: "kanban", label: "Tableau Kanban", group: "Cartes, Listes & Tableaux", icon: "layers", defaultDataKey: "kanban", hint: "Colonnes d'avancement (À faire, En cours, Validé)" },
  { kind: "comparison", label: "Comparateur Côte-à-Côte", group: "Cartes, Listes & Tableaux", icon: "sparkles", defaultDataKey: "comparison", hint: "Duel Pour / Contre / Score et verdict" },

  // 4. Médias, Tchat & Sous-composants
  { kind: "media_gallery", label: "Galerie Image / Lecteur Audio", group: "Médias, Tchat & Sous-composants", icon: "image", defaultDataKey: "media", hint: "Affiche les visuels et pistes générés" },
  { kind: "sub_component", label: "Sous-composant Bibliothèque", group: "Médias, Tchat & Sous-composants", icon: "puzzle", defaultDataKey: "sub_cards", hint: "Imbrique une carte réutilisable" },
  { kind: "markdown", label: "Synthèse Éditoriale Markdown", group: "Médias, Tchat & Sous-composants", icon: "book-open", defaultDataKey: "markdown", hint: "Analyse rédigée et formules KaTeX" },
  { kind: "chat", label: "Tchat Multi-tours Intégré", group: "Médias, Tchat & Sous-composants", icon: "message-square", defaultDataKey: "chat", hint: "Dialogue continu avec le composant" },
];

const SERIALIZED_OPT_LABEL_RE =
  /['"](?:label|name|title|text)['"]\s*:\s*['"]([^'"]+)['"]/i;
const SERIALIZED_OPT_WEIGHT_RE =
  /['"](?:default|weight|pct|percent|percentage|value)['"]\s*:\s*(\d{1,3})/i;

/**
 * Nettoie une option potentiellement sérialisée depuis un dict Python/JSON
 * (ex: `"{'label': 'Protéines', 'default': 40}"` -> `"Protéines"`).
 */
export function sanitizeComponentOptionLabel(raw: string): string {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  if (
    s.startsWith("{") ||
    s.includes("'label'") ||
    s.includes('"label"') ||
    s.includes("'name'") ||
    s.includes('"name"')
  ) {
    const m = SERIALIZED_OPT_LABEL_RE.exec(s);
    if (m && m[1].trim()) {
      return m[1].trim();
    }
  }
  return s;
}

export function extractOptionDefaultWeight(raw: string): number | null {
  const s = String(raw ?? "").trim();
  if (!s || (!s.startsWith("{") && !s.includes("'default'") && !s.includes('"default"'))) {
    return null;
  }
  const m = SERIALIZED_OPT_WEIGHT_RE.exec(s);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : null;
}

export function createEmptyManifest(): ComponentManifest {
  return {
    schema_version: 1,
    input_bricks: [
      {
        key: "sujet",
        label: "Sujet ou élément à traiter",
        type: "textarea",
        required: true,
        placeholder: "Décrivez votre demande…",
        default_value: "",
        options: [],
      },
    ],
    capability_bricks: [],
    ui_bricks: [
      {
        id: "cartes_1",
        kind: "bento_cards",
        title: "Points Clés",
        data_key: "cards",
      },
      {
        id: "synthese_1",
        kind: "markdown",
        title: "Synthèse Détaillée",
        data_key: "markdown",
      },
    ],
    pipeline_steps: [],
    chat_config: {
      enabled: false,
      welcome_message: "Posez vos questions de suivi ou affinez l'analyse en direct.",
      placeholder: "Écrivez un message au composant…",
      suggested_starters: [],
    },
    state_config: {
      enabled: false,
      description: "",
      initial_state: {},
    },
  };
}

// ---------------------------------------------------------------------------
// Appels API typés (`/api/components/*`)
// ---------------------------------------------------------------------------

export interface ComponentsLibraryResponse {
  components: DynamicComponentSummary[];
  starter_templates: StarterComponentTemplate[];
  shared_templates: SharedComponentTemplate[];
}

export async function fetchDynamicComponents(): Promise<ComponentsLibraryResponse> {
  return api<ComponentsLibraryResponse>("/components");
}

export async function fetchDynamicComponent(id: string): Promise<DynamicComponentDetail> {
  return api<DynamicComponentDetail>(`/components/${encodeURIComponent(id)}`);
}

export async function createDynamicComponent(
  payload: Partial<DynamicComponentDetail> & { template_id?: string; manifest?: ComponentManifest },
): Promise<DynamicComponentDetail> {
  return api<DynamicComponentDetail>("/components", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function updateDynamicComponent(
  id: string,
  payload: Partial<DynamicComponentDetail> & {
    manifest?: ComponentManifest;
    restore_version?: number;
  },
): Promise<DynamicComponentDetail> {
  return api<DynamicComponentDetail>(`/components/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export async function deleteDynamicComponent(id: string): Promise<void> {
  return api<void>(`/components/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export async function cloneDynamicComponent(idOrTemplateId: string): Promise<DynamicComponentDetail> {
  return api<DynamicComponentDetail>(`/components/${encodeURIComponent(idOrTemplateId)}/clone`, {
    method: "POST",
  });
}

export async function exportDynamicComponentRecipe(id: string): Promise<Record<string, unknown>> {
  return api<Record<string, unknown>>(`/components/${encodeURIComponent(id)}/export`);
}

export async function importDynamicComponentRecipe(
  recipe: Record<string, unknown>,
): Promise<DynamicComponentDetail> {
  return api<DynamicComponentDetail>("/components/import", {
    method: "POST",
    body: JSON.stringify(recipe),
  });
}

export async function interviewComponentWizard(body: {
  prompt?: string;
  messages?: { role: "user" | "assistant"; content: string }[];
  component_id?: string | null;
  current_draft?: Record<string, unknown> | null;
  model?: string;
  force_finalize?: boolean;
}): Promise<ComponentWizardInterviewResponse> {
  return api<ComponentWizardInterviewResponse>("/components/wizard/interview", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function generateComponentCustomUi(
  id: string,
  body: { design_notes?: string; model?: string },
): Promise<DynamicComponentDetail> {
  return api<DynamicComponentDetail>(`/components/${encodeURIComponent(id)}/generate-ui`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function fetchComponentRuns(id: string): Promise<DynamicComponentRun[]> {
  return api<DynamicComponentRun[]>(`/components/${encodeURIComponent(id)}/runs`);
}

export async function executeDynamicComponentApi(
  id: string,
  body: {
    inputs?: Record<string, unknown>;
    chat_message?: string | null;
    run_id?: string | null;
    conversation_id?: string | null;
    model?: string;
    legacy_brick_id?: string | null;
  },
): Promise<{ run: DynamicComponentRun; user_state_json: Record<string, unknown> }> {
  return api<{ run: DynamicComponentRun; user_state_json: Record<string, unknown> }>(
    `/components/${encodeURIComponent(id)}/execute`,
    {
      method: "POST",
      body: JSON.stringify(body),
    },
  );
}

export async function deleteComponentRun(componentId: string, runId: string): Promise<void> {
  return api<void>(
    `/components/${encodeURIComponent(componentId)}/runs/${encodeURIComponent(runId)}`,
    { method: "DELETE" },
  );
}

export async function updateComponentUserState(
  componentId: string,
  body: { state_patch?: Record<string, unknown>; reset?: boolean },
): Promise<{ user_state_json: Record<string, unknown> }> {
  return api<{ user_state_json: Record<string, unknown> }>(
    `/components/${encodeURIComponent(componentId)}/state`,
    {
      method: "PATCH",
      body: JSON.stringify(body),
    },
  );
}

export async function bridgeComponentRun(
  componentId: string,
  runId: string,
  body: { target: "chat" | "page" | "presentation"; conversation_id?: string | null },
): Promise<{
  target: "chat" | "page" | "presentation";
  conversation_id?: string;
  message_id?: string;
  page_id?: string;
  presentation_id?: string;
  title?: string;
}> {
  return api(
    `/components/${encodeURIComponent(componentId)}/runs/${encodeURIComponent(runId)}/bridge`,
    {
      method: "POST",
      body: JSON.stringify(body),
    },
  );
}

export async function extractComponentInputFile(
  file: File,
): Promise<{ filename: string; extracted_text: string }> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch("/api/components/extract-file", {
    method: "POST",
    body: form,
  });
  if (!res.ok) {
    throw await responseError(res);
  }
  return (await res.json()) as { filename: string; extracted_text: string };
}

export async function generateDraftDesignBackground(
  prompt: string,
): Promise<{ background_image_url: string }> {
  return api<{ background_image_url: string }>("/components/design/generate-background", {
    method: "POST",
    body: JSON.stringify({ prompt }),
  });
}

export async function generateComponentDesignBackground(
  componentId: string,
  prompt: string,
): Promise<DynamicComponentDetail> {
  return api<DynamicComponentDetail>(
    `/components/${encodeURIComponent(componentId)}/generate-design-background`,
    {
      method: "POST",
      body: JSON.stringify({ prompt }),
    },
  );
}

export async function streamComponentArtifactUi(
  componentId: string,
  body: {
    design_notes?: string;
    picked_selector?: string;
    picked_html?: string;
    model?: string;
  },
  callbacks: {
    onChunk: (delta: string, accumulated: string) => void;
    onDone: (detail: DynamicComponentDetail) => void;
    onError: (detail: string) => void;
  },
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch(
    `/api/components/${encodeURIComponent(componentId)}/artifact-ui/stream`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    },
  );
  if (!res.ok || !res.body) {
    throw await responseError(res);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let accumulated = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split("\n\n");
    buffer = parts.pop() ?? "";
    for (const rawEvent of parts) {
      for (const line of rawEvent.split("\n")) {
        if (!line.startsWith("data:")) continue;
        const jsonStr = line.slice(5).trim();
        if (!jsonStr) continue;
        try {
          const parsed = JSON.parse(jsonStr) as {
            type?: string;
            delta?: string;
            detail?: string;
            component?: DynamicComponentDetail;
          };
          if (parsed.type === "chunk" && parsed.delta) {
            accumulated += parsed.delta;
            callbacks.onChunk(parsed.delta, accumulated);
          } else if (parsed.type === "done" && parsed.component) {
            callbacks.onDone(parsed.component);
          } else if (parsed.type === "error") {
            callbacks.onError(parsed.detail || "Erreur lors de la génération de l'Artifact UI.");
          }
        } catch {
          // Ignore malformed partial SSE frames
        }
      }
    }
  }
}
