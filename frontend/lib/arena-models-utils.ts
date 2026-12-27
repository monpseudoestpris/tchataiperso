/** Utilitaires partagés de regroupement et sélection de modèles pour l'Arène de Réflexion. */

import type { Model } from "./api";
import type { ArenaReasoningEffort } from "./arena-api";

export const EFFORT_OPTIONS: ReadonlyArray<{ value: ArenaReasoningEffort; label: string }> = [
  { value: "auto", label: "Auto" },
  { value: "low", label: "Rapide (Low)" },
  { value: "medium", label: "Équilibrée (Mid)" },
  { value: "high", label: "Profonde (High)" },
  { value: "none", label: "Désactivée" },
];

const REASONING_MODEL_HINTS = [
  "neon",
  "carbon",
  "argon",
  "helium",
  "r1",
  "o1",
  "o3",
  "o4",
  "thinking",
  "reasoner",
  "sonnet",
  "opus",
  "qwq",
];

export interface ProviderModelGroup {
  provider: string;
  items: { id: string; label: string }[];
}

export function extractProviderAndName(model: Model): { provider: string; label: string } {
  const rawName = (model.name || "").trim();
  const colonIdx = rawName.indexOf(":");
  if (colonIdx > 0 && colonIdx < 32) {
    const provider = rawName.slice(0, colonIdx).trim();
    const label = rawName.slice(colonIdx + 1).trim() || rawName;
    if (provider) return { provider, label };
  }
  const slashIdx = model.id.indexOf("/");
  if (slashIdx > 0) {
    const rawProv = model.id.slice(0, slashIdx).trim();
    const provider =
      rawProv === "publishers" && model.id.includes("/google/")
        ? "Google"
        : rawProv.charAt(0).toUpperCase() + rawProv.slice(1);
    const label = rawName || model.id.slice(slashIdx + 1);
    return { provider, label };
  }
  return { provider: "Autres", label: rawName || model.id };
}

export function groupModelsByProvider(models: Model[]): ProviderModelGroup[] {
  const byProvider = new Map<string, { id: string; label: string }[]>();
  for (const model of models) {
    const { provider, label } = extractProviderAndName(model);
    const list = byProvider.get(provider) ?? [];
    list.push({ id: model.id, label });
    byProvider.set(provider, list);
  }
  const collator = new Intl.Collator("fr", { sensitivity: "base", numeric: true });
  return Array.from(byProvider.entries())
    .sort((a, b) => collator.compare(a[0], b[0]))
    .map(([provider, items]) => ({
      provider,
      items: items.sort((a, b) => collator.compare(a.label, b.label)),
    }));
}

export function shortModelLabel(modelId: string, models: Model[]): string {
  const found = models.find((m) => m.id === modelId);
  if (found) {
    return extractProviderAndName(found).label;
  }
  const slashIdx = modelId.lastIndexOf("/");
  return slashIdx >= 0 ? modelId.slice(slashIdx + 1) : modelId;
}

function findPreferredModel(
  models: Model[],
  predicates: Array<(haystack: string) => boolean>
): string | null {
  for (const predicate of predicates) {
    const found = models.find((m) => predicate(`${m.id} ${m.name || ""}`.toLowerCase()));
    if (found) return found.id;
  }
  return null;
}

export function pickDefaultModels(models: Model[], fallback: string, count: number): string[] {
  const ids = models.map((m) => m.id).filter(Boolean);
  if (ids.length === 0) return Array.from({ length: count }, () => fallback || "google/gemini-helium");

  const seat1 = findPreferredModel(models, [
    (h) => h.includes("helium") && (h.includes("google") || h.includes("gemini")),
    (h) => h.includes("helium"),
  ]);
  const seat2 = findPreferredModel(models, [
    (h) => h.includes("claude") && h.includes("sonnet") && h.includes("4.5"),
    (h) => h.includes("claude") && h.includes("sonnet") && h.includes("4.6"),
    (h) => h.includes("claude") && h.includes("sonnet"),
    (h) => h.includes("claude"),
  ]);
  const seat3 = findPreferredModel(models, [
    (h) => h.includes("gpt") && h.includes("4.6") && h.includes("sol"),
    (h) => h.includes("gpt") && h.includes("sol"),
    (h) => h.includes("sol") && h.includes("openai"),
    (h) => h.includes("openai") && h.includes("gpt"),
  ]);

  const reasoningRest = [
    ...ids.filter((id) => REASONING_MODEL_HINTS.some((hint) => id.toLowerCase().includes(hint))),
    ...ids.filter((id) => !REASONING_MODEL_HINTS.some((hint) => id.toLowerCase().includes(hint))),
  ];
  const preferredPool = Array.from(
    new Set([seat1, seat2, seat3, ...reasoningRest].filter((v): v is string => Boolean(v)))
  );
  const picked: string[] = [];
  for (let i = 0; i < count; i += 1) {
    picked.push(preferredPool[i % preferredPool.length] || fallback);
  }
  return picked;
}
