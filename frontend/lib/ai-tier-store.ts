/** Store client du Mode Premium IA (`IA+`) scopé par studio/composant.
 *
 * Invariants :
 * - Par défaut, chaque studio démarre sur `google/gemini-helium` (`premium: false`).
 * - L'état est conservé uniquement pour la session d'onglet (`sessionStorage` avec repli RAM
 *   compatible CSP `sandbox`) : toute nouvelle session repart sur `Helium` économique.
 * - `installAiTierFetchBridge()` injecte automatiquement `X-Clair-Ai-Tier` et `X-Clair-Ai-Model`
 *   sur tout appel same-origin `/api/*` correspondant à un scope en mode Premium.
 */

export const STANDARD_GOOGLE_MODEL = "google/gemini-3.8-flash";
export const PREMIUM_GOOGLE_MODEL = "google/gemini-4-neon";

export type AiTierScope =
  | "flashback"
  | "finance"
  | "writing"
  | "interior"
  | "presentations"
  | "brain"
  | "books"
  | "doc-reader"
  | "visual-docs"
  | "pages"
  | "blogs"
  | "code"
  | "languages"
  | "chat"
  | "arena"
  | "multi-agent"
  | "global";

export interface GoogleTierModelOption {
  id: string;
  shortLabel: string;
  name: string;
  badge: string;
}

export const GOOGLE_TIER_MODEL_OPTIONS: ReadonlyArray<GoogleTierModelOption> = [
  { id: "google/gemini-3.8-flash", shortLabel: "3.8 Flash", name: "Gemini 3.8 Flash", badge: "Éco · Défaut" },
  { id: "google/gemini-helium", shortLabel: "Helium", name: "Gemini Helium", badge: "Équilibré" },
  { id: "google/gemini-4-neon", shortLabel: "Neon", name: "Gemini 4 Neon", badge: "IA+ Premium" },
  { id: "google/gemini-4-argon", shortLabel: "Argon", name: "Gemini 4 Argon", badge: "Raisonnement" },
  { id: "google/gemini-4-carbon", shortLabel: "Carbon", name: "Gemini 4 Carbon", badge: "Expert" },
  { id: "google/gemini-2.5-pro", shortLabel: "2.5 Pro", name: "Gemini 2.5 Pro", badge: "Analytique" },
  { id: "google/gemini-3.5-flash-lite", shortLabel: "Flash Lite", name: "Gemini 3.5 Flash Lite", badge: "Ultra-éco" },
];

const ALLOWED_MODEL_IDS = new Set(GOOGLE_TIER_MODEL_OPTIONS.map((m) => m.id));

export type AiReasoningEffort = "auto" | "minimal" | "low" | "medium" | "high";

export const AI_REASONING_EFFORT_OPTIONS: ReadonlyArray<{
  value: AiReasoningEffort;
  shortLabel: string;
  label: string;
}> = [
  { value: "auto", shortLabel: "Auto", label: "Auto (défaut du module)" },
  { value: "minimal", shortLabel: "Min", label: "Minimal (ultra-éco)" },
  { value: "low", shortLabel: "Faible", label: "Faible (rapide)" },
  { value: "medium", shortLabel: "Moyen", label: "Moyen (équilibré)" },
  { value: "high", shortLabel: "Élevé", label: "Élevé (profond)" },
];

const ALLOWED_EFFORTS = new Set<AiReasoningEffort>(["auto", "minimal", "low", "medium", "high"]);

export interface AiTierState {
  premium: boolean;
  model: string;
  effort: AiReasoningEffort;
}

const DEFAULT_STATE: AiTierState = Object.freeze({
  premium: false,
  model: STANDARD_GOOGLE_MODEL,
  effort: "auto",
});

const STORAGE_KEY_PREFIX = "clair_ai_tier_v1:";
const _memoryState = new Map<AiTierScope, AiTierState>();
const _listeners = new Set<() => void>();

function _readSession(scope: AiTierScope): AiTierState | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(`${STORAGE_KEY_PREFIX}${scope}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AiTierState>;
    const model =
      typeof parsed.model === "string" && ALLOWED_MODEL_IDS.has(parsed.model)
        ? parsed.model
        : STANDARD_GOOGLE_MODEL;
    const effort: AiReasoningEffort =
      typeof parsed.effort === "string" && ALLOWED_EFFORTS.has(parsed.effort as AiReasoningEffort)
        ? (parsed.effort as AiReasoningEffort)
        : "auto";
    const premium = Boolean(parsed.premium) && model !== STANDARD_GOOGLE_MODEL;
    return { premium, model: premium ? model : STANDARD_GOOGLE_MODEL, effort };
  } catch {
    return null;
  }
}

function _writeSession(scope: AiTierScope, state: AiTierState): void {
  if (typeof window === "undefined") return;
  try {
    if (!state.premium && state.effort === "auto") {
      window.sessionStorage.removeItem(`${STORAGE_KEY_PREFIX}${scope}`);
    } else {
      window.sessionStorage.setItem(`${STORAGE_KEY_PREFIX}${scope}`, JSON.stringify(state));
    }
  } catch {
    // Ignore storage errors under strict CSP sandbox / private mode
  }
}

function _emit(): void {
  for (const listener of _listeners) {
    try {
      listener();
    } catch {
      // Ignore subscriber errors
    }
  }
}

export function readAiTier(scope: AiTierScope): AiTierState {
  const mem = _memoryState.get(scope);
  if (mem) return mem;
  const fromSession = _readSession(scope);
  if (fromSession) {
    _memoryState.set(scope, fromSession);
    return fromSession;
  }
  return DEFAULT_STATE;
}

export function setAiTier(
  scope: AiTierScope,
  next: { premium: boolean; model?: string; effort?: AiReasoningEffort },
): AiTierState {
  const prev = readAiTier(scope);
  const requestedModel =
    next.model && ALLOWED_MODEL_IDS.has(next.model) ? next.model : PREMIUM_GOOGLE_MODEL;
  const requestedEffort: AiReasoningEffort =
    next.effort && ALLOWED_EFFORTS.has(next.effort) ? next.effort : prev.effort;
  const isPremium = Boolean(next.premium) && requestedModel !== STANDARD_GOOGLE_MODEL;
  const normalized: AiTierState = isPremium
    ? { premium: true, model: requestedModel, effort: requestedEffort }
    : { premium: false, model: STANDARD_GOOGLE_MODEL, effort: requestedEffort };
  _memoryState.set(scope, normalized);
  _writeSession(scope, normalized);
  _emit();
  return normalized;
}

export function selectAiReasoningEffort(scope: AiTierScope, effort: AiReasoningEffort): AiTierState {
  const current = readAiTier(scope);
  const validEffort: AiReasoningEffort = ALLOWED_EFFORTS.has(effort) ? effort : "auto";
  return setAiTier(scope, {
    premium: current.premium,
    model: current.model,
    effort: validEffort,
  });
}

export function shortReasoningEffortLabel(effort: AiReasoningEffort): string {
  const found = AI_REASONING_EFFORT_OPTIONS.find((item) => item.value === effort);
  return found ? found.shortLabel : effort;
}

export function toggleAiPremium(scope: AiTierScope): AiTierState {
  const current = readAiTier(scope);
  if (current.premium) {
    return setAiTier(scope, { premium: false, model: STANDARD_GOOGLE_MODEL });
  }
  return setAiTier(scope, { premium: true, model: PREMIUM_GOOGLE_MODEL });
}

export function selectAiGoogleModel(scope: AiTierScope, modelId: string): AiTierState {
  if (!ALLOWED_MODEL_IDS.has(modelId) || modelId === STANDARD_GOOGLE_MODEL) {
    return setAiTier(scope, { premium: false, model: STANDARD_GOOGLE_MODEL });
  }
  return setAiTier(scope, { premium: true, model: modelId });
}

export function resetAllAiTiers(): void {
  _memoryState.clear();
  if (typeof window !== "undefined") {
    try {
      const keysToRemove: string[] = [];
      for (let i = 0; i < window.sessionStorage.length; i += 1) {
        const k = window.sessionStorage.key(i);
        if (k && k.startsWith(STORAGE_KEY_PREFIX)) keysToRemove.push(k);
      }
      for (const k of keysToRemove) window.sessionStorage.removeItem(k);
    } catch {
      // Ignore storage errors
    }
  }
  _emit();
}

export function subscribeAiTier(listener: () => void): () => void {
  _listeners.add(listener);
  return () => {
    _listeners.delete(listener);
  };
}

export function shortGoogleModelLabel(modelId: string): string {
  const found = GOOGLE_TIER_MODEL_OPTIONS.find((item) => item.id === modelId);
  if (found) return found.shortLabel;
  return modelId.replace(/^google\//i, "");
}

const API_PREFIX_TO_SCOPE: ReadonlyArray<readonly [string, AiTierScope]> = [
  ["/api/flashback/", "flashback"],
  ["/api/courses", "flashback"],
  ["/api/finance/", "finance"],
  ["/api/writing/", "writing"],
  ["/api/interior/", "interior"],
  ["/api/presentations", "presentations"],
  ["/api/brain/", "brain"],
  ["/api/books", "books"],
  ["/api/doc-reader/", "doc-reader"],
  ["/api/visual-documents", "visual-docs"],
  ["/api/pages", "pages"],
  ["/api/blogs", "blogs"],
  ["/api/code", "code"],
  ["/api/languages", "languages"],
  ["/api/arena", "arena"],
  ["/api/multi-agent", "multi-agent"],
  ["/api/conversations", "chat"],
];

export function resolveScopeForApiUrl(urlOrPath: string): AiTierScope | null {
  const raw = (urlOrPath || "").trim();
  if (!raw) return null;
  let path = raw;
  if (raw.startsWith("http://") || raw.startsWith("https://")) {
    try {
      const parsed = new URL(raw);
      if (typeof window !== "undefined" && parsed.origin !== window.location.origin) {
        return null;
      }
      path = parsed.pathname;
    } catch {
      return null;
    }
  }
  const normalized = path.startsWith("/api/") ? path : path.startsWith("/") ? `/api${path}` : `/api/${path}`;
  for (const [prefix, scope] of API_PREFIX_TO_SCOPE) {
    if (normalized.startsWith(prefix)) return scope;
  }
  return null;
}

export function getAiTierHeadersForUrl(urlOrPath: string): Record<string, string> {
  const scope = resolveScopeForApiUrl(urlOrPath);
  const state = scope ? readAiTier(scope) : readAiTier("global");
  const globalState = readAiTier("global");
  const effective = state.premium || state.effort !== "auto" ? state : globalState;
  const headers: Record<string, string> = {};
  if (effective.premium) {
    headers["X-Clair-Ai-Tier"] = "premium";
    headers["X-Clair-Ai-Model"] = effective.model;
  }
  if (effective.effort !== "auto") {
    headers["X-Clair-Ai-Effort"] = effective.effort;
  }
  return headers;
}

let _fetchBridgeInstalled = false;

export function installAiTierFetchBridge(): void {
  if (_fetchBridgeInstalled || typeof window === "undefined" || typeof window.fetch !== "function") {
    return;
  }
  _fetchBridgeInstalled = true;
  const originalFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const urlStr =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const tierHeaders = getAiTierHeadersForUrl(urlStr);
    if (!tierHeaders["X-Clair-Ai-Tier"] && !tierHeaders["X-Clair-Ai-Effort"]) {
      return originalFetch(input, init);
    }
    const mergedHeaders = new Headers(
      init?.headers ?? (typeof input !== "string" && !(input instanceof URL) ? input.headers : undefined),
    );
    if (tierHeaders["X-Clair-Ai-Tier"] && !mergedHeaders.has("X-Clair-Ai-Tier")) {
      mergedHeaders.set("X-Clair-Ai-Tier", tierHeaders["X-Clair-Ai-Tier"]);
    }
    if (tierHeaders["X-Clair-Ai-Model"] && !mergedHeaders.has("X-Clair-Ai-Model")) {
      mergedHeaders.set("X-Clair-Ai-Model", tierHeaders["X-Clair-Ai-Model"]);
    }
    if (tierHeaders["X-Clair-Ai-Effort"] && !mergedHeaders.has("X-Clair-Ai-Effort")) {
      mergedHeaders.set("X-Clair-Ai-Effort", tierHeaders["X-Clair-Ai-Effort"]);
    }
    return originalFetch(input, { ...init, headers: mergedHeaders });
  };
}
