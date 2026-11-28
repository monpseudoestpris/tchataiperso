"use client";

import { useState, useSyncExternalStore, type KeyboardEvent, type MouseEvent } from "react";
import {
  ArrowRightLeft,
  ChevronDown,
  ChevronUp,
  CircleAlert,
  ExternalLink,
  Globe,
  LoaderCircle,
  RefreshCw,
  Target,
  Trophy,
} from "lucide-react";
import { enrichModelProfile, errorMessage, type ModelProfile } from "@/lib/api";
import type { ModelCategory } from "@/lib/model-favorites";
import updateStyles from "./model-modal-updates.module.css";

const liveProfilesByKey = new Map<string, ModelProfile>();
const inFlightKeys = new Set<string>();
const listeners = new Set<() => void>();
let storeSnapshotVersion = 0;

function notifyProfileListeners() {
  storeSnapshotVersion += 1;
  for (const fn of listeners) {
    fn();
  }
}

function makeProfileKey(category: ModelCategory, modelId: string): string {
  return `${category}::${modelId}`;
}

export function getLiveEnrichedProfile(
  category: ModelCategory,
  modelId: string,
): ModelProfile | undefined {
  return liveProfilesByKey.get(makeProfileKey(category, modelId));
}

export async function triggerBackgroundModelEnrichment(
  modelIds: readonly string[],
  category: ModelCategory,
  maxCount = 2,
): Promise<void> {
  const candidates = modelIds
    .filter((id) => !liveProfilesByKey.has(makeProfileKey(category, id)))
    .slice(0, maxCount);
  if (candidates.length === 0) return;

  await Promise.allSettled(
    candidates.map(async (id) => {
      const key = makeProfileKey(category, id);
      if (inFlightKeys.has(key)) return;
      inFlightKeys.add(key);
      try {
        const res = await enrichModelProfile(id, category, false);
        if (res?.profile) {
          liveProfilesByKey.set(key, res.profile);
          notifyProfileListeners();
        }
      } catch {
        // Silent background best-effort
      } finally {
        inFlightKeys.delete(key);
      }
    }),
  );
}

function useLiveProfileVersion(): number {
  return useSyncExternalStore(
    (onStoreChange) => {
      listeners.add(onStoreChange);
      return () => {
        listeners.delete(onStoreChange);
      };
    },
    () => storeSnapshotVersion,
    () => 0,
  );
}

export function buildFallbackFrenchProfile(
  model: {
    id: string;
    name?: string;
    vision?: boolean;
    reasoning?: boolean;
    context_length?: number;
    supports_image_editing?: boolean;
  },
  category: ModelCategory,
): ModelProfile {
  const idLow = model.id.toLowerCase();
  if (category === "image") {
    const isEdit = Boolean(model.supports_image_editing);
    const isFast = /flash|lite|klein|schnell|mini/.test(idLow);
    return {
      summary_fr: isEdit
        ? "Modèle de création et de retouche visuelle avec prise en charge de l'édition et de la typographie."
        : isFast
          ? "Modèle de génération d'image rapide et économique adapté à l'exploration visuelle."
          : "Modèle de génération visuelle haute définition pour illustrations et compositions détaillées.",
      best_for: isEdit
        ? ["Retouche & Inpainting", "Typographie & Affiches"]
        : isFast
          ? ["Prototypage rapide", "Illustrations économiques"]
          : ["Illustration HD", "Concept art & Photo"],
      benchmarks: [],
      competitors: ["Ideogram 4.5", "Nano Banana Pro", "FLUX 3 Image"],
      source: "heuristic",
    };
  }

  const isCoder = /coder|codestral|devstral|swe/.test(idLow);
  const isReason = Boolean(model.reasoning) || /-r1|qwq|\/o1|\/o3|\/o4|thinking/.test(idLow);
  const isFast = /flash|mini|nano|lite|haiku|small/.test(idLow);

  return {
    summary_fr: isCoder
      ? "Modèle spécialisé en programmation, revue de code et génération de tests."
      : isReason
        ? "Modèle orienté raisonnement logique pas-à-pas, mathématiques et résolution de problèmes complexes."
        : isFast
          ? "Modèle réactif et économique adapté au tchat quotidien, au résumé et à la reformulation."
          : "Modèle polyvalent adapté à la rédaction en français, l'analyse et l'assistance technique.",
    best_for: isCoder
      ? ["Code & Refactoring", "Débogage & SQL"]
      : isReason
        ? ["Raisonnement & Maths", "Architecture"]
        : isFast
          ? ["Tchat rapide", "Synthèse & Tri"]
          : ["Polyvalence", "Rédaction & Analyse"],
    benchmarks: [],
    competitors: isReason
      ? ["DeepSeek R1", "OpenAI o4-mini", "Gemini 2.5 Pro"]
      : ["Claude 3.7 Sonnet", "Gemini 2.5 Flash", "GPT-4.1"],
    source: "heuristic",
  };
}

function isSafeExternalHref(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export function getEffectiveModelProfile(
  model: {
    id: string;
    name?: string;
    vision?: boolean;
    reasoning?: boolean;
    context_length?: number;
    supports_image_editing?: boolean;
    profile?: ModelProfile;
  },
  category: ModelCategory,
): ModelProfile {
  return (
    getLiveEnrichedProfile(category, model.id) ??
    model.profile ??
    buildFallbackFrenchProfile(model, category)
  );
}

export function modelProfileMatchesQuery(
  profile: ModelProfile | undefined,
  lowerQuery: string,
): boolean {
  if (!profile || !lowerQuery) return false;
  if (profile.summary_fr.toLowerCase().includes(lowerQuery)) return true;
  if (profile.best_for.some((u) => u.toLowerCase().includes(lowerQuery))) return true;
  if (profile.competitors.some((c) => c.toLowerCase().includes(lowerQuery))) return true;
  if (
    profile.benchmarks.some(
      (b) =>
        b.benchmark.toLowerCase().includes(lowerQuery) ||
        b.score.toLowerCase().includes(lowerQuery),
    )
  ) {
    return true;
  }
  return false;
}

export type ModelProfileCardSectionProps = {
  model: {
    id: string;
    name?: string;
    vision?: boolean;
    reasoning?: boolean;
    context_length?: number;
    supports_image_editing?: boolean;
    profile?: ModelProfile;
  };
  category: ModelCategory;
  onFilterCompetitor?: (competitorQuery: string) => void;
};

export function ModelProfileCardSection({
  model,
  category,
  onFilterCompetitor,
}: ModelProfileCardSectionProps) {
  useLiveProfileVersion();
  const [expanded, setExpanded] = useState(false);
  const [loadingWeb, setLoadingWeb] = useState(false);
  const [enrichError, setEnrichError] = useState<string | null>(null);

  const profile = getEffectiveModelProfile(model, category);
  const hasBenchmarks = profile.benchmarks.length > 0;
  const isIncomplete = profile.source === "heuristic" || !hasBenchmarks;
  const visibleBenchmarks = expanded ? profile.benchmarks : profile.benchmarks.slice(0, 3);
  const safeSources = (profile.web_sources ?? []).filter((s) => isSafeExternalHref(s.url));

  function stopCardActivation(e: MouseEvent | KeyboardEvent) {
    e.stopPropagation();
  }

  async function handleSearxngEnrich(e: MouseEvent, forceRefresh: boolean) {
    e.stopPropagation();
    if (loadingWeb) return;
    setLoadingWeb(true);
    setEnrichError(null);
    try {
      const res = await enrichModelProfile(model.id, category, forceRefresh);
      if (res?.profile) {
        liveProfilesByKey.set(makeProfileKey(category, model.id), res.profile);
        notifyProfileListeners();
        setExpanded(true);
      }
    } catch (err) {
      setEnrichError(errorMessage(err));
    } finally {
      setLoadingWeb(false);
    }
  }

  return (
    <div
      className={updateStyles.profileBlock}
      onClick={stopCardActivation}
      onKeyDown={stopCardActivation}
    >
      {/* Usages de prédilection */}
      {profile.best_for.length > 0 && (
        <div className={updateStyles.useCaseRow}>
          <span className={updateStyles.rowLabel} title="Usages de prédilection">
            <Target size={11} />
            <span>Idéal pour :</span>
          </span>
          {profile.best_for.slice(0, 3).map((useCase) => (
            <span key={useCase} className={updateStyles.useCasePill} title={useCase}>
              {useCase}
            </span>
          ))}
        </div>
      )}

      {/* Synthèse en français */}
      <p
        className={`${updateStyles.summaryFr} ${expanded ? updateStyles.summaryFrExpanded : ""}`}
        title={profile.summary_fr}
      >
        {profile.summary_fr}
      </p>

      {/* Scores aux tests / benchmarks */}
      {hasBenchmarks && (
        <div className={updateStyles.benchmarksRow}>
          <span className={updateStyles.rowLabel} title="Scores aux tests de référence">
            <Trophy size={11} />
            <span>Tests :</span>
          </span>
          {visibleBenchmarks.map((b) => (
            <span
              key={`${b.benchmark}-${b.score}`}
              className={updateStyles.benchmarkBadge}
              title={`${b.benchmark} : ${b.score}`}
            >
              <span className={updateStyles.benchmarkName}>{b.benchmark}</span>
              <span className={updateStyles.benchmarkScore}>{b.score}</span>
            </span>
          ))}
        </div>
      )}

      {/* Modèles concurrents directs */}
      {profile.competitors.length > 0 && (
        <div className={updateStyles.competitorsRow}>
          <span className={updateStyles.rowLabel} title="Modèles concurrents directs">
            <ArrowRightLeft size={11} />
            <span>Concurrents :</span>
          </span>
          {profile.competitors.slice(0, 3).map((comp) =>
            onFilterCompetitor ? (
              <button
                key={comp}
                type="button"
                className={updateStyles.competitorChip}
                onClick={(e) => {
                  e.stopPropagation();
                  onFilterCompetitor(comp);
                }}
                title={`Rechercher « ${comp} » dans le catalogue`}
              >
                {comp}
              </button>
            ) : (
              <span
                key={comp}
                className={`${updateStyles.competitorChip} ${updateStyles.competitorChipStatic}`}
              >
                {comp}
              </span>
            ),
          )}
        </div>
      )}

      {/* Erreur éventuelle d'enrichissement SearXNG */}
      {enrichError && (
        <div className={updateStyles.inlineError} role="alert">
          <span>
            <CircleAlert size={11} style={{ display: "inline", verticalAlign: "-1px", marginRight: 4 }} />
            {enrichError}
          </span>
          <button
            type="button"
            className={updateStyles.searxngBtn}
            onClick={(e) => void handleSearxngEnrich(e, true)}
          >
            <RefreshCw size={10} />
            <span>Réessayer</span>
          </button>
        </div>
      )}

      {/* Tiroir déplié : Points forts, limites & sources web SearXNG */}
      {expanded && (
        <div className={updateStyles.expandedDrawer}>
          {profile.strengths_fr && profile.strengths_fr.length > 0 && (
            <ul className={updateStyles.strengthsList}>
              {profile.strengths_fr.map((st) => (
                <li key={st}>{st}</li>
              ))}
            </ul>
          )}
          {profile.limitations_fr && (
            <p className={updateStyles.limitationNote}>
              <strong>Point de vigilance :</strong> {profile.limitations_fr}
            </p>
          )}
          {!hasBenchmarks && (
            <p className={updateStyles.limitationNote}>
              Aucun score chiffré standardisé n&apos;est encore enregistré pour cette référence exacte.
            </p>
          )}
          {safeSources.length > 0 && (
            <div className={updateStyles.webSourcesRow}>
              <span className={updateStyles.sourceTag}>Sources SearXNG :</span>
              {safeSources.map((src) => (
                <a
                  key={src.url}
                  href={src.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={updateStyles.webSourceLink}
                  title={src.title}
                  onClick={(e) => e.stopPropagation()}
                >
                  <ExternalLink size={10} />
                  <span>{src.title}</span>
                </a>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Barre d'actions : Compléter via SearXNG / Déplier la fiche */}
      <div className={updateStyles.profileActionsRow}>
        <button
          type="button"
          className={`${updateStyles.searxngBtn} ${isIncomplete ? updateStyles.searxngBtnPrimary : ""}`}
          onClick={(e) => void handleSearxngEnrich(e, profile.source === "searxng")}
          disabled={loadingWeb}
          title="Interroger SearXNG pour rechercher les benchmarks, usages et comparatifs récents en français"
        >
          {loadingWeb ? (
            <>
              <LoaderCircle size={11} className="spin-icon" />
              <span>Recherche SearXNG…</span>
            </>
          ) : (
            <>
              <Globe size={11} />
              <span>
                {profile.source === "searxng"
                  ? "Actualiser via SearXNG"
                  : isIncomplete
                    ? "Compléter scores via SearXNG"
                    : "Vérifier sur SearXNG"}
              </span>
            </>
          )}
        </button>

        {(Boolean(profile.strengths_fr?.length) ||
          Boolean(profile.limitations_fr) ||
          safeSources.length > 0 ||
          profile.benchmarks.length > 3 ||
          profile.summary_fr.length > 120) && (
          <button
            type="button"
            className={updateStyles.detailsToggleBtn}
            onClick={(e) => {
              e.stopPropagation();
              setExpanded((prev) => !prev);
            }}
            aria-expanded={expanded}
          >
            <span>{expanded ? "Réduire" : "Détails"}</span>
            {expanded ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
          </button>
        )}
      </div>
    </div>
  );
}
