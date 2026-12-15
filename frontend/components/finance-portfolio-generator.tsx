"use client";

import {
  Check,
  ChevronDown,
  ChevronUp,
  Compass,
  Globe2,
  LoaderCircle,
  RotateCcw,
  Sparkles,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { FinancePortfolioGeneratorQualityAndDiv } from "@/components/finance-portfolio-generator-cards";
import { FinancePortfolioGeneratorResults } from "@/components/finance-portfolio-generator-results";
import {
  applyGeneratedPortfolio,
  fetchPortfolioBuilderCatalog,
  generateCustomPortfolio,
  isAbortError,
  parseFrenchNumber,
  previewPortfolioBuilderCount,
  rebalancePercentageMap,
  type BuilderDividendPolicy,
  type PortfolioAccountType,
  type PortfolioBuilderCatalogResponse,
  type PortfolioBuilderGenerateResponse,
  type PortfolioBuilderPreviewCountResponse,
} from "@/lib/api";
import {
  adjustWeightAndRebalance,
  buildRecipeSummaryChips,
  buildZoneWeightsPayload,
  equalizeActiveKeys,
  fillRemainderForKey,
  GEO_PRESETS,
  QUALITY_PRESETS,
  SIMPLE_ZONES,
  sumPositiveWeights,
  type QualityPresetId,
  type QualityThresholds,
  type SimpleZoneId,
} from "@/lib/finance-portfolio-generator-helpers";

import styles from "./finance-portfolio-generator.module.css";

type FinancePortfolioGeneratorProps = {
  onCreatedPocket: (portfolioId: string) => void | Promise<void>;
  onOpenStock: (target: string, displayName: string, openTab: "fundamentals" | "chart_tech") => void | Promise<void>;
};

const SIMPLE_ZONE_IDS: readonly SimpleZoneId[] = ["europe", "north_america", "asia_pacific", "emerging_other"];
const QUICK_LINE_COUNTS = [5, 8, 10, 12, 15, 20] as const;
type TopRecipeId = "balanced" | "quality" | "dividend" | "value" | "pea" | "blank" | "custom";

function fmtEur(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return `${Math.round(v).toLocaleString("fr-FR")} €`;
}

export function FinancePortfolioGenerator({ onCreatedPocket, onOpenStock }: FinancePortfolioGeneratorProps) {
  const [catalog, setCatalog] = useState<PortfolioBuilderCatalogResponse | null>(null);
  const [loadingCatalog, setLoadingCatalog] = useState<boolean>(true);
  const [activeRecipe, setActiveRecipe] = useState<TopRecipeId>("balanced");

  // 1. Cadre & Enveloppe
  const [capitalInput, setCapitalInput] = useState<string>("10000");
  const [targetLines, setTargetLines] = useState<number>(10);
  const [expandExisting, setExpandExisting] = useState<boolean>(false);
  const [peaOnly, setPeaOnly] = useState<boolean>(false);
  const [excludeHeld, setExcludeHeld] = useState<boolean>(false);
  const [maxSinglePct, setMaxSinglePct] = useState<number>(18);
  const [maxPerSector, setMaxPerSector] = useState<number>(0);
  const [showFrameAdv, setShowFrameAdv] = useState<boolean>(false);

  // 2. Géographie (%)
  const [simpleZones, setSimpleZones] = useState<Record<SimpleZoneId, number>>({
    europe: 50,
    north_america: 35,
    asia_pacific: 15,
    emerging_other: 0,
  });
  const [detailedEurope, setDetailedEurope] = useState<boolean>(false);
  const [eurozonePct, setEurozonePct] = useState<number>(35);
  const [europeExEuroPct, setEuropeExEuroPct] = useState<number>(15);

  // 3. Secteurs visés
  const [activeSectors, setActiveSectors] = useState<string[]>([]);
  const [sectorWeights, setSectorWeights] = useState<Record<string, number>>({});

  // 4. Qualité & Scores
  const [qualityPreset, setQualityPreset] = useState<QualityPresetId>("standard");
  const [thresholds, setThresholds] = useState<QualityThresholds>(QUALITY_PRESETS[1].thresholds);
  const [criteriaWeights, setCriteriaWeights] = useState<Record<string, number>>(QUALITY_PRESETS[1].criteriaWeights);
  const [showCriteriaAdv, setShowCriteriaAdv] = useState<boolean>(false);

  // 5. Politique de Dividendes
  const [dividendPolicy, setDividendPolicy] = useState<BuilderDividendPolicy>("any");
  const [targetDivYield, setTargetDivYield] = useState<number>(3.5);
  const [noDividendStrict, setNoDividendStrict] = useState<boolean>(false);
  const [dividendProfile, setDividendProfile] = useState<string>("");
  const [minDivYieldInput, setMinDivYieldInput] = useState<string>("");
  const [minSafetyInput, setMinSafetyInput] = useState<string>("");
  const [maxPayoutFcfInput, setMaxPayoutFcfInput] = useState<string>("");
  const [paymentFreq, setPaymentFreq] = useState<number>(0);
  const [showDivAdv, setShowDivAdv] = useState<boolean>(false);

  // Exclusions manuelles & résultats
  const [excludedSymbols, setExcludedSymbols] = useState<string[]>([]);
  const [previewCount, setPreviewCount] = useState<PortfolioBuilderPreviewCountResponse | null>(null);
  const [loadingCount, setLoadingCount] = useState<boolean>(false);
  const [generated, setGenerated] = useState<PortfolioBuilderGenerateResponse | null>(null);
  const [customAmounts, setCustomAmounts] = useState<Record<string, string>>({});
  const [generating, setGenerating] = useState<boolean>(false);
  const [applying, setApplying] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  // Matérialisation
  const [applyMode, setApplyMode] = useState<"new_pocket" | "existing_pockets">("new_pocket");
  const [newPocketName, setNewPocketName] = useState<string>("Portefeuille Sur Mesure");
  const [newPocketType, setNewPocketType] = useState<PortfolioAccountType>("cto");

  const resultsWrapRef = useRef<HTMLDivElement | null>(null);
  const genSeqRef = useRef(0);

  useEffect(() => {
    let cancelled = false;
    fetchPortfolioBuilderCatalog()
      .then(cat => {
        if (!cancelled) setCatalog(cat);
      })
      .catch(err => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Impossible de charger le catalogue du générateur.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingCatalog(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const filterPayload = useMemo(
    () => ({
      pea_only: peaOnly,
      exclude_held: excludeHeld,
      exclude_symbols: excludedSymbols,
      dividend_policy: dividendPolicy,
      no_dividend_strict: noDividendStrict,
      target_dividend_yield_pct: dividendPolicy === "dividend" ? targetDivYield : null,
      dividend_profile: dividendPolicy === "dividend" ? dividendProfile : "",
      min_dividend_yield_pct: dividendPolicy === "dividend" ? parseFrenchNumber(minDivYieldInput) : null,
      min_safety_score: dividendPolicy === "dividend" ? parseFrenchNumber(minSafetyInput) : null,
      max_fcf_payout_pct: dividendPolicy === "dividend" ? parseFrenchNumber(maxPayoutFcfInput) : null,
      payment_frequency: dividendPolicy === "dividend" && paymentFreq > 0 ? paymentFreq : null,
      min_uncle_score: thresholds.minUncleScore,
      min_ih_score: thresholds.minIhScore,
      min_piotroski_f: thresholds.minPiotroski,
      min_quality_score: thresholds.minQualityScore,
      min_financial_health_score: thresholds.minFinancialHealth,
      min_mos_pct: thresholds.minMosPct,
      max_pe_ttm: thresholds.maxPeTtm,
    }),
    [
      peaOnly,
      excludeHeld,
      excludedSymbols,
      dividendPolicy,
      noDividendStrict,
      targetDivYield,
      dividendProfile,
      minDivYieldInput,
      minSafetyInput,
      maxPayoutFcfInput,
      paymentFreq,
      thresholds,
    ],
  );

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setLoadingCount(true);
      previewPortfolioBuilderCount(filterPayload, { signal: controller.signal })
        .then(res => {
          if (!controller.signal.aborted) setPreviewCount(res);
        })
        .catch(err => {
          if (!isAbortError(err)) {
            // Compteur non bloquant
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoadingCount(false);
        });
    }, 220);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [filterPayload]);

  const effectiveZonePayload = useMemo(
    () =>
      buildZoneWeightsPayload({
        simpleZones,
        detailedEurope,
        eurozonePct,
        europeExEuroPct,
        peaOnly,
      }),
    [simpleZones, detailedEurope, eurozonePct, europeExEuroPct, peaOnly],
  );

  const zoneSum = useMemo(() => sumPositiveWeights(effectiveZonePayload), [effectiveZonePayload]);

  const activeSectorWeights = useMemo(() => {
    if (activeSectors.length === 0) return {};
    const out: Record<string, number> = {};
    for (const s of activeSectors) out[s] = sectorWeights[s] ?? 0;
    return out;
  }, [activeSectors, sectorWeights]);

  const sectorSum = useMemo(() => sumPositiveWeights(activeSectorWeights), [activeSectorWeights]);
  const parsedCapital = useMemo(() => Math.max(200, parseFrenchNumber(capitalInput) ?? 10000), [capitalInput]);

  const recipeChips = useMemo(
    () =>
      buildRecipeSummaryChips({
        capitalEur: parsedCapital,
        targetLines,
        peaOnly,
        activeSectorCount: activeSectors.length,
        thresholds,
        dividendPolicy,
        targetDividendYieldPct: dividendPolicy === "dividend" ? targetDivYield : null,
        noDividendStrict,
      }),
    [parsedCapital, targetLines, peaOnly, activeSectors.length, thresholds, dividendPolicy, targetDivYield, noDividendStrict],
  );

  const applyTopRecipe = useCallback(
    (recipe: TopRecipeId) => {
      setActiveRecipe(recipe);
      setExcludedSymbols([]);
      setDetailedEurope(false);
      const allSecIds = catalog?.sectors.map(s => s.id) ?? [];
      if (recipe === "balanced") {
        setPeaOnly(false);
        setTargetLines(10);
        setSimpleZones({ europe: 50, north_america: 35, asia_pacific: 15, emerging_other: 0 });
        setActiveSectors([]);
        setSectorWeights({});
        setQualityPreset("standard");
        setThresholds(QUALITY_PRESETS[1].thresholds);
        setCriteriaWeights(QUALITY_PRESETS[1].criteriaWeights);
        setDividendPolicy("any");
        setNewPocketName("Portefeuille Équilibré Mondial");
        setNewPocketType("cto");
      } else if (recipe === "quality") {
        setPeaOnly(false);
        setTargetLines(10);
        setSimpleZones({ europe: 45, north_america: 45, asia_pacific: 10, emerging_other: 0 });
        const secs = ["Technology", "Healthcare", "Industrials", "Consumer Defensive"];
        setActiveSectors(secs);
        setSectorWeights(equalizeActiveKeys(allSecIds.length ? allSecIds : secs, secs));
        setQualityPreset("high");
        setThresholds(QUALITY_PRESETS[2].thresholds);
        setCriteriaWeights(QUALITY_PRESETS[2].criteriaWeights);
        setDividendPolicy("any");
        setNewPocketName("Portefeuille Qualité & Compounders");
        setNewPocketType("cto");
      } else if (recipe === "dividend") {
        setPeaOnly(false);
        setTargetLines(12);
        setSimpleZones({ europe: 55, north_america: 35, asia_pacific: 10, emerging_other: 0 });
        const secs = ["Healthcare", "Consumer Defensive", "Energy", "Utilities", "Financial Services", "Industrials"];
        setActiveSectors(secs);
        setSectorWeights(equalizeActiveKeys(allSecIds.length ? allSecIds : secs, secs));
        setQualityPreset("standard");
        setThresholds(QUALITY_PRESETS[1].thresholds);
        setCriteriaWeights({ high_safe_dividend: 3, dividend_growth: 2, uncle_stock_score: 2, fortress_balance: 1 });
        setDividendPolicy("dividend");
        setTargetDivYield(4.0);
        setDividendProfile("high_yield_safe");
        setNewPocketName("Portefeuille Rente Dividendes");
        setNewPocketType("cto");
      } else if (recipe === "value") {
        setPeaOnly(false);
        setTargetLines(10);
        setSimpleZones({ europe: 50, north_america: 35, asia_pacific: 15, emerging_other: 0 });
        setActiveSectors([]);
        setSectorWeights({});
        setQualityPreset("standard");
        setThresholds({
          minUncleScore: 55,
          minIhScore: 5,
          minPiotroski: 6,
          minQualityScore: null,
          minFinancialHealth: 55,
          minMosPct: 10,
          maxPeTtm: 18,
        });
        setCriteriaWeights({ undervalued_mos: 3, low_pe: 3, fcf_machine: 2, uncle_stock_score: 2 });
        setDividendPolicy("any");
        setNewPocketName("Portefeuille Value & Décote VI");
        setNewPocketType("cto");
      } else if (recipe === "pea") {
        setPeaOnly(true);
        setTargetLines(10);
        setSimpleZones({ europe: 100, north_america: 0, asia_pacific: 0, emerging_other: 0 });
        setActiveSectors([]);
        setSectorWeights({});
        setQualityPreset("standard");
        setThresholds(QUALITY_PRESETS[1].thresholds);
        setCriteriaWeights(QUALITY_PRESETS[1].criteriaWeights);
        setDividendPolicy("any");
        setNewPocketName("Portefeuille PEA Europe");
        setNewPocketType("pea");
      } else if (recipe === "blank") {
        setPeaOnly(false);
        setTargetLines(10);
        setSimpleZones({ europe: 0, north_america: 0, asia_pacific: 0, emerging_other: 0 });
        setActiveSectors([]);
        setSectorWeights({});
        setQualityPreset("free");
        setThresholds(QUALITY_PRESETS[0].thresholds);
        setCriteriaWeights(QUALITY_PRESETS[0].criteriaWeights);
        setDividendPolicy("any");
        setDividendProfile("");
        setNewPocketName("Portefeuille Sur Mesure");
      }
    },
    [catalog],
  );

  const toggleSector = useCallback(
    (secId: string) => {
      setActiveRecipe("custom");
      const allIds = catalog?.sectors.map(s => s.id) ?? [];
      setActiveSectors(prev => {
        const next = prev.includes(secId) ? prev.filter(id => id !== secId) : [...prev, secId];
        setSectorWeights(equalizeActiveKeys(allIds.length ? allIds : next, next));
        return next;
      });
    },
    [catalog],
  );

  const runGeneration = useCallback(
    async (overrideExclusions?: string[], scrollAfter = true) => {
      const seq = ++genSeqRef.current;
      setGenerating(true);
      setError(null);
      setInfoMsg(null);
      try {
        const res = await generateCustomPortfolio({
          ...filterPayload,
          exclude_symbols: overrideExclusions ?? excludedSymbols,
          expand_existing: expandExisting,
          total_capital_eur: parsedCapital,
          target_lines: targetLines,
          max_per_sector: maxPerSector,
          max_single_stock_pct: maxSinglePct,
          sector_weights: activeSectorWeights,
          zone_weights: effectiveZonePayload,
          criteria_weights: criteriaWeights,
        });
        if (seq !== genSeqRef.current) return;
        setGenerated(res);
        const nextAmts: Record<string, string> = {};
        for (const ln of res.lines) nextAmts[ln.symbol] = String(Math.round(ln.amount_eur));
        setCustomAmounts(nextAmts);
        if (scrollAfter) {
          window.requestAnimationFrame(() => {
            resultsWrapRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
          });
        }
      } catch (err) {
        if (seq === genSeqRef.current) {
          setError(err instanceof Error ? err.message : "Génération du portefeuille impossible.");
        }
      } finally {
        if (seq === genSeqRef.current) setGenerating(false);
      }
    },
    [
      filterPayload,
      excludedSymbols,
      expandExisting,
      parsedCapital,
      targetLines,
      maxPerSector,
      maxSinglePct,
      activeSectorWeights,
      effectiveZonePayload,
      criteriaWeights,
    ],
  );

  const handleReplaceLine = useCallback(
    (symbol: string) => {
      const nextExcl = excludedSymbols.includes(symbol) ? excludedSymbols : [...excludedSymbols, symbol];
      setExcludedSymbols(nextExcl);
      void runGeneration(nextExcl, false);
    },
    [excludedSymbols, runGeneration],
  );

  const handleRemoveLine = useCallback((symbol: string) => {
    setCustomAmounts(prev => {
      const next = { ...prev };
      delete next[symbol];
      return next;
    });
  }, []);

  const handleMaterialize = useCallback(async () => {
    if (!generated) return;
    const finalLines = generated.lines
      .map(ln => ({
        symbol: ln.symbol,
        amount_eur: parseFrenchNumber(customAmounts[ln.symbol] ?? "") ?? 0,
        pocket_id: ln.suggested_pocket_id || null,
      }))
      .filter(ln => ln.amount_eur > 0);

    if (finalLines.length === 0) {
      setError("Conservez au moins une ligne avec un montant > 0 € avant d'appliquer.");
      return;
    }

    setApplying(true);
    setError(null);
    try {
      const res = await applyGeneratedPortfolio({
        mode: applyMode,
        pocket_name: newPocketName.trim() || "Portefeuille Sur Mesure",
        account_type: peaOnly ? "pea" : newPocketType,
        lines: finalLines,
      });
      setInfoMsg(
        res.created_pocket
          ? `Nouvelle poche « ${res.portfolio_name || newPocketName} » créée avec ${res.applied_count} lignes (${fmtEur(res.total_debited_eur)}).`
          : `${res.applied_count} lignes ajoutées à vos poches existantes (${fmtEur(res.total_debited_eur)}).`,
      );
      await onCreatedPocket(res.portfolio_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible d'appliquer le portefeuille.");
    } finally {
      setApplying(false);
    }
  }, [generated, customAmounts, applyMode, newPocketName, peaOnly, newPocketType, onCreatedPocket]);

  return (
    <div className={styles.root}>
      {/* Barre supérieure : Titre + Profils rapides 1-clic */}
      <div className={styles.topBar}>
        <div className={styles.topTitleWrap}>
          <h2 className={styles.title}>
            <Compass size={17} />
            Générateur de Portefeuilles sur Mesure
          </h2>
          <p className={styles.subtitle}>
            Réglez votre répartition géographique, vos secteurs, vos scores de qualité (Uncle, IH, Piotroski) et votre politique de dividendes.
          </p>
        </div>

        <div className={styles.presetsRow} role="group" aria-label="Profils de départ rapides">
          {(
            [
              { id: "balanced", label: "Équilibré Mondial" },
              { id: "quality", label: "Qualité / Compounders" },
              { id: "dividend", label: "Rente Dividendes" },
              { id: "value", label: "Value / Décote VI" },
              { id: "pea", label: "100 % PEA Europe" },
              { id: "blank", label: "Vierge" },
            ] as const
          ).map(p => (
            <button
              key={p.id}
              type="button"
              className={`${styles.presetChip} ${activeRecipe === p.id ? styles.presetChipActive : ""}`}
              onClick={() => applyTopRecipe(p.id)}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {/* Espace 2 colonnes */}
      <div className={styles.workspace}>
        <div className={styles.configCol}>
          {/* 1. Capital & Enveloppe */}
          <section className={styles.card} aria-label="Cadre et enveloppe">
            <div className={styles.cardHeader}>
              <h3 className={styles.stepTitle}>
                <span className={styles.stepBadge}>1</span>
                Capital, Taille &amp; Enveloppe
              </h3>
              <select
                className={styles.select}
                aria-label="Mode de construction"
                value={expandExisting ? "expand" : "scratch"}
                onChange={e => setExpandExisting(e.target.value === "expand")}
              >
                <option value="scratch">Créer un nouveau portefeuille</option>
                <option value="expand">Compléter mon portefeuille existant</option>
              </select>
            </div>

            <div className={styles.gridRow}>
              <label className={styles.field}>
                <span className={styles.fieldLabel}>Capital à allouer (€)</span>
                <input
                  type="text"
                  inputMode="decimal"
                  className={styles.input}
                  value={capitalInput}
                  onChange={e => setCapitalInput(e.target.value)}
                  placeholder="10 000"
                />
              </label>

              <div className={styles.field}>
                <span className={styles.fieldLabel}>
                  <span>Nombre d&apos;actions</span>
                  <strong>{targetLines} lignes</strong>
                </span>
                <div className={styles.quickNumRow}>
                  {QUICK_LINE_COUNTS.map(n => (
                    <button
                      key={n}
                      type="button"
                      className={`${styles.quickNumBtn} ${targetLines === n ? styles.quickNumBtnActive : ""}`}
                      onClick={() => setTargetLines(n)}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className={styles.togglesRow}>
              <label className={`${styles.togglePill} ${peaOnly ? styles.togglePillActive : ""}`}>
                <input
                  type="checkbox"
                  checked={peaOnly}
                  onChange={e => {
                    const checked = e.target.checked;
                    setPeaOnly(checked);
                    if (checked) {
                      setNewPocketType("pea");
                      setSimpleZones({ europe: 100, north_america: 0, asia_pacific: 0, emerging_other: 0 });
                    }
                    setActiveRecipe("custom");
                  }}
                />
                <span>Éligibles PEA uniquement</span>
              </label>

              <label className={`${styles.togglePill} ${excludeHeld ? styles.togglePillActive : ""}`}>
                <input type="checkbox" checked={excludeHeld} onChange={e => setExcludeHeld(e.target.checked)} />
                <span>Exclure mes titres déjà détenus</span>
              </label>

              <button type="button" className={styles.collapseToggle} onClick={() => setShowFrameAdv(v => !v)}>
                {showFrameAdv ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                Options avancées
              </button>
            </div>

            {showFrameAdv && (
              <div className={styles.gridRow}>
                <label className={styles.field}>
                  <span className={styles.fieldLabel}>Poids max par action (%)</span>
                  <select
                    className={styles.select}
                    value={maxSinglePct}
                    onChange={e => setMaxSinglePct(Number(e.target.value))}
                  >
                    {[10, 12, 15, 18, 25, 35].map(p => (
                      <option key={p} value={p}>
                        {p} % max
                      </option>
                    ))}
                  </select>
                </label>
                <label className={styles.field}>
                  <span className={styles.fieldLabel}>Max d&apos;actions par secteur (0 = libre)</span>
                  <input
                    type="number"
                    min={0}
                    max={15}
                    className={styles.input}
                    value={maxPerSector}
                    onChange={e => setMaxPerSector(Math.max(0, Number(e.target.value) || 0))}
                  />
                </label>
              </div>
            )}
          </section>

          {/* 2. Géographie (%) */}
          <section className={styles.card} aria-label="Répartition géographique">
            <div className={styles.cardHeader}>
              <h3 className={styles.stepTitle}>
                <span className={styles.stepBadge}>2</span>
                <Globe2 size={15} />
                Répartition Géographique (%)
              </h3>
              <div className={styles.rowActions}>
                <span
                  className={`${styles.sumBadge} ${Math.abs(zoneSum - 100) <= 0.5 ? styles.sumBadgeOk : styles.sumBadgeWarn}`}
                >
                  {Math.abs(zoneSum - 100) <= 0.5
                    ? "✓ 100 %"
                    : zoneSum < 100
                      ? `Total ${zoneSum} % · Reste ${Math.round((100 - zoneSum) * 10) / 10} %`
                      : `Total ${zoneSum} % → norm. 100 %`}
                </span>
                {!peaOnly && !detailedEurope && zoneSum > 0 && Math.abs(zoneSum - 100) > 0.5 && (
                  <button
                    type="button"
                    className={`${styles.btn} ${styles.btnCompact}`}
                    onClick={() =>
                      setSimpleZones(prev => rebalancePercentageMap(prev) as Record<SimpleZoneId, number>)
                    }
                  >
                    Équilibrer à 100 %
                  </button>
                )}
              </div>
            </div>

            {!peaOnly && (
              <div className={styles.presetsRow}>
                {GEO_PRESETS.map(gp => (
                  <button
                    key={gp.id}
                    type="button"
                    className={`${styles.btn} ${styles.btnCompact}`}
                    onClick={() => {
                      setDetailedEurope(false);
                      setSimpleZones({ ...gp.weights });
                      setActiveRecipe("custom");
                    }}
                  >
                    {gp.label}
                  </button>
                ))}
              </div>
            )}

            <div className={styles.stackedBar} aria-hidden="true">
              {SIMPLE_ZONES.map(z => {
                const rawVal =
                  z.id === "europe" && detailedEurope ? eurozonePct + europeExEuroPct : simpleZones[z.id];
                const pct = zoneSum > 0 ? (rawVal / Math.max(100, zoneSum)) * 100 : 0;
                if (pct <= 0) return null;
                return (
                  <div
                    key={z.id}
                    className={styles.stackedSeg}
                    style={{ width: `${pct}%`, background: z.colorVar }}
                    title={`${z.label} : ${rawVal} %`}
                  />
                );
              })}
            </div>

            {peaOnly ? (
              <div className={styles.emptyHint}>
                Mode <strong>PEA uniquement</strong> actif : 100 % actions européennes éligibles PEA.
              </div>
            ) : (
              <div className={styles.allocList}>
                {SIMPLE_ZONES.map(z => {
                  const val =
                    z.id === "europe" && detailedEurope ? eurozonePct + europeExEuroPct : simpleZones[z.id];
                  const avail = previewCount?.by_simple_zone?.[z.id];
                  return (
                    <div key={z.id} className={styles.allocRow}>
                      <div className={styles.allocLabel} title={z.hint}>
                        <span className={styles.zoneDot} style={{ background: z.colorVar }} />
                        <span>{z.label}</span>
                        {avail != null && <span className={styles.countBadge}>({avail})</span>}
                      </div>

                      <div className={styles.quickNumRow}>
                        {[0, 25, 50].map(q => (
                          <button
                            key={q}
                            type="button"
                            className={`${styles.quickNumBtn} ${val === q ? styles.quickNumBtnActive : ""}`}
                            onClick={() => {
                              if (z.id === "europe" && detailedEurope) {
                                setEurozonePct(Math.round(q * 0.7));
                                setEuropeExEuroPct(q - Math.round(q * 0.7));
                              } else {
                                setSimpleZones(prev => adjustWeightAndRebalance(prev, SIMPLE_ZONE_IDS, z.id, q));
                              }
                              setActiveRecipe("custom");
                            }}
                          >
                            {q}%
                          </button>
                        ))}
                        {!detailedEurope && zoneSum < 100 && (
                          <button
                            type="button"
                            className={styles.quickNumBtn}
                            title="Compléter le reste pour atteindre 100 %"
                            onClick={() => {
                              setSimpleZones(prev => fillRemainderForKey(prev, z.id));
                              setActiveRecipe("custom");
                            }}
                          >
                            +Reste
                          </button>
                        )}
                      </div>

                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={1}
                        className={styles.slider}
                        aria-label={`Pourcentage ${z.label}`}
                        disabled={z.id === "europe" && detailedEurope}
                        value={Math.min(100, val)}
                        onChange={e => {
                          const nextVal = Number(e.target.value);
                          setSimpleZones(prev => adjustWeightAndRebalance(prev, SIMPLE_ZONE_IDS, z.id, nextVal));
                          setActiveRecipe("custom");
                        }}
                      />

                      <div style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                        <input
                          type="text"
                          inputMode="decimal"
                          className={`${styles.input} ${styles.pctInput}`}
                          aria-label={`Saisie % ${z.label}`}
                          disabled={z.id === "europe" && detailedEurope}
                          value={val}
                          onChange={e => {
                            const parsed = parseFrenchNumber(e.target.value);
                            const nextVal = parsed != null && parsed >= 0 ? Math.min(100, parsed) : 0;
                            setSimpleZones(prev => adjustWeightAndRebalance(prev, SIMPLE_ZONE_IDS, z.id, nextVal));
                            setActiveRecipe("custom");
                          }}
                        />
                        <span className={styles.subtitle}>%</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <button
              type="button"
              className={styles.collapseToggle}
              onClick={() => {
                if (!detailedEurope) {
                  const eu = peaOnly ? 100 : simpleZones.europe;
                  setEurozonePct(Math.round(eu * 0.7));
                  setEuropeExEuroPct(Math.max(0, eu - Math.round(eu * 0.7)));
                } else {
                  setSimpleZones(prev => ({ ...prev, europe: Math.min(100, eurozonePct + europeExEuroPct) }));
                }
                setDetailedEurope(v => !v);
              }}
            >
              {detailedEurope ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              {detailedEurope ? "Revenir au curseur unique Europe" : "Affiner Zone Euro / Europe hors Euro"}
            </button>

            {detailedEurope && (
              <div className={styles.gridRow}>
                <label className={styles.field}>
                  <span className={styles.fieldLabel}>
                    <span>Zone Euro (%)</span>
                    <span className={styles.countBadge}>({previewCount?.by_zone?.eurozone ?? "—"})</span>
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    className={styles.input}
                    value={eurozonePct}
                    onChange={e => {
                      const nextEz = Math.max(0, Math.min(100, Number(e.target.value) || 0));
                      if (peaOnly) {
                        setEurozonePct(nextEz);
                        setEuropeExEuroPct(Math.round((100 - nextEz) * 10) / 10);
                      } else {
                        const reb = adjustWeightAndRebalance(
                          {
                            eurozone: eurozonePct,
                            europe_ex_euro: europeExEuroPct,
                            north_america: simpleZones.north_america,
                            asia_pacific: simpleZones.asia_pacific,
                            emerging_other: simpleZones.emerging_other,
                          },
                          ["eurozone", "europe_ex_euro", "north_america", "asia_pacific", "emerging_other"],
                          "eurozone",
                          nextEz,
                        );
                        setEurozonePct(reb.eurozone);
                        setEuropeExEuroPct(reb.europe_ex_euro);
                        setSimpleZones(prev => ({
                          ...prev,
                          europe: Math.round((reb.eurozone + reb.europe_ex_euro) * 10) / 10,
                          north_america: reb.north_america,
                          asia_pacific: reb.asia_pacific,
                          emerging_other: reb.emerging_other,
                        }));
                      }
                      setActiveRecipe("custom");
                    }}
                  />
                </label>
                <label className={styles.field}>
                  <span className={styles.fieldLabel}>
                    <span>Europe hors Euro (UK, Suisse, Nordiques) (%)</span>
                    <span className={styles.countBadge}>({previewCount?.by_zone?.europe_ex_euro ?? "—"})</span>
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    className={styles.input}
                    value={europeExEuroPct}
                    onChange={e => {
                      const nextEx = Math.max(0, Math.min(100, Number(e.target.value) || 0));
                      if (peaOnly) {
                        setEuropeExEuroPct(nextEx);
                        setEurozonePct(Math.round((100 - nextEx) * 10) / 10);
                      } else {
                        const reb = adjustWeightAndRebalance(
                          {
                            eurozone: eurozonePct,
                            europe_ex_euro: europeExEuroPct,
                            north_america: simpleZones.north_america,
                            asia_pacific: simpleZones.asia_pacific,
                            emerging_other: simpleZones.emerging_other,
                          },
                          ["eurozone", "europe_ex_euro", "north_america", "asia_pacific", "emerging_other"],
                          "europe_ex_euro",
                          nextEx,
                        );
                        setEurozonePct(reb.eurozone);
                        setEuropeExEuroPct(reb.europe_ex_euro);
                        setSimpleZones(prev => ({
                          ...prev,
                          europe: Math.round((reb.eurozone + reb.europe_ex_euro) * 10) / 10,
                          north_america: reb.north_america,
                          asia_pacific: reb.asia_pacific,
                          emerging_other: reb.emerging_other,
                        }));
                      }
                      setActiveRecipe("custom");
                    }}
                  />
                </label>
              </div>
            )}
          </section>

          {/* 3. Secteurs visés */}
          <section className={styles.card} aria-label="Secteurs visés">
            <div className={styles.cardHeader}>
              <h3 className={styles.stepTitle}>
                <span className={styles.stepBadge}>3</span>
                Secteurs Visés
              </h3>
              <div className={styles.rowActions}>
                {activeSectors.length > 0 && (
                  <>
                    <span className={styles.sumBadge}>
                      {activeSectors.length} sélectionnés · {sectorSum} %
                    </span>
                    <button
                      type="button"
                      className={`${styles.btn} ${styles.btnCompact}`}
                      onClick={() =>
                        setSectorWeights(
                          equalizeActiveKeys(catalog?.sectors.map(s => s.id) ?? activeSectors, activeSectors),
                        )
                      }
                    >
                      Équipondérer
                    </button>
                    <button
                      type="button"
                      className={`${styles.btn} ${styles.btnCompact}`}
                      onClick={() => {
                        setActiveSectors([]);
                        setSectorWeights({});
                      }}
                    >
                      Tous (libre)
                    </button>
                  </>
                )}
              </div>
            </div>

            {catalog && (
              <div className={styles.sectorChips} role="group" aria-label="Sélection des secteurs">
                {catalog.sectors.map(sec => {
                  const isOn = activeSectors.includes(sec.id);
                  const avail = previewCount?.by_sector?.[sec.id] ?? sec.available_count;
                  return (
                    <button
                      key={sec.id}
                      type="button"
                      className={`${styles.sectorChip} ${isOn ? styles.sectorChipActive : ""}`}
                      aria-pressed={isOn}
                      onClick={() => toggleSector(sec.id)}
                    >
                      {isOn && <Check size={12} />}
                      <span>{sec.label}</span>
                      <span className={styles.countBadge}>({avail})</span>
                    </button>
                  );
                })}
              </div>
            )}

            {activeSectors.length === 0 ? (
              <div className={styles.emptyHint}>
                Tous secteurs ouverts : cliquez sur un ou plusieurs secteurs ci-dessus pour cibler et ajuster leurs pourcentages.
              </div>
            ) : (
              <div className={styles.allocList}>
                {activeSectors.map(secId => {
                  const meta = catalog?.sectors.find(s => s.id === secId);
                  const val = sectorWeights[secId] ?? 0;
                  return (
                    <div key={secId} className={styles.allocRow}>
                      <div className={styles.allocLabel}>
                        <span>{meta?.label || secId}</span>
                      </div>
                      <span className={styles.countBadge}>Cible</span>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={1}
                        className={styles.slider}
                        aria-label={`Poids secteur ${meta?.label || secId}`}
                        value={Math.min(100, val)}
                        onChange={e => {
                          const nextVal = Number(e.target.value);
                          setSectorWeights(prev => adjustWeightAndRebalance(prev, activeSectors, secId, nextVal));
                          setActiveRecipe("custom");
                        }}
                      />
                      <div style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                        <input
                          type="text"
                          inputMode="decimal"
                          className={`${styles.input} ${styles.pctInput}`}
                          aria-label={`Saisie % ${meta?.label || secId}`}
                          value={val}
                          onChange={e => {
                            const parsed = parseFrenchNumber(e.target.value);
                            const nextVal = parsed != null && parsed >= 0 ? Math.min(100, parsed) : 0;
                            setSectorWeights(prev => adjustWeightAndRebalance(prev, activeSectors, secId, nextVal));
                            setActiveRecipe("custom");
                          }}
                        />
                        <span className={styles.subtitle}>%</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* 4 & 5 : Qualité/Scores & Politique de Dividendes */}
          <FinancePortfolioGeneratorQualityAndDiv
            catalog={catalog}
            qualityPreset={qualityPreset}
            onSelectQualityPreset={(pid, th, crit) => {
              setQualityPreset(pid);
              setThresholds(th);
              setCriteriaWeights(crit);
              setActiveRecipe("custom");
            }}
            thresholds={thresholds}
            onChangeThresholds={updater => {
              setThresholds(updater);
              setActiveRecipe("custom");
            }}
            criteriaWeights={criteriaWeights}
            onChangeCriterionWeight={(cid, w) => {
              setCriteriaWeights(prev => ({ ...prev, [cid]: w }));
              setActiveRecipe("custom");
            }}
            showCriteriaAdv={showCriteriaAdv}
            onToggleCriteriaAdv={() => setShowCriteriaAdv(v => !v)}
            dividendPolicy={dividendPolicy}
            onChangeDividendPolicy={p => {
              setDividendPolicy(p);
              setActiveRecipe("custom");
            }}
            targetDivYield={targetDivYield}
            onChangeTargetDivYield={setTargetDivYield}
            noDividendStrict={noDividendStrict}
            onChangeNoDividendStrict={setNoDividendStrict}
            dividendProfile={dividendProfile}
            onChangeDividendProfile={setDividendProfile}
            minDivYieldInput={minDivYieldInput}
            onChangeMinDivYieldInput={setMinDivYieldInput}
            minSafetyInput={minSafetyInput}
            onChangeMinSafetyInput={setMinSafetyInput}
            maxPayoutFcfInput={maxPayoutFcfInput}
            onChangeMaxPayoutFcfInput={setMaxPayoutFcfInput}
            paymentFreq={paymentFreq}
            onChangePaymentFreq={setPaymentFreq}
            showDivAdv={showDivAdv}
            onToggleDivAdv={() => setShowDivAdv(v => !v)}
          />
        </div>

        {/* Colonne droite sticky : Compteur live + Recette + CTA principal */}
        <aside className={styles.stickyCol} aria-label="Résumé et lancement">
          <div className={styles.card}>
            <div className={styles.liveCountBox}>
              <span className={styles.kpiLabel}>Actions éligibles en base locale</span>
              <div
                className={`${styles.liveCountVal} ${
                  previewCount && previewCount.eligible_count < targetLines ? styles.liveCountWarn : ""
                }`}
              >
                {loadingCount && !previewCount ? (
                  <LoaderCircle size={18} className={styles.spin} />
                ) : (
                  <span>{previewCount ? previewCount.eligible_count.toLocaleString("fr-FR") : "—"}</span>
                )}
                <span className={styles.subtitle}>
                  {previewCount ? `/ ${previewCount.total_universe_count.toLocaleString("fr-FR")} titres` : ""}
                </span>
              </div>
              {previewCount && previewCount.eligible_count < targetLines && (
                <span className={styles.subtitle}>
                  Filtres très sélectifs : élargissement automatique si besoin ou assouplissez un seuil.
                </span>
              )}
            </div>

            <div className={styles.recipeChips}>
              {recipeChips.map(chip => (
                <span key={chip} className={styles.recipeChip}>
                  {chip}
                </span>
              ))}
            </div>

            {excludedSymbols.length > 0 && (
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                <span className={styles.subtitle}>
                  {excludedSymbols.length} titre{excludedSymbols.length > 1 ? "s" : ""} exclu
                  {excludedSymbols.length > 1 ? "s" : ""}
                </span>
                <button
                  type="button"
                  className={`${styles.btn} ${styles.btnCompact}`}
                  onClick={() => setExcludedSymbols([])}
                >
                  <RotateCcw size={12} />
                  Réinitialiser
                </button>
              </div>
            )}

            <button
              type="button"
              className={`${styles.btn} ${styles.btnPrimary} ${styles.btnLarge}`}
              disabled={generating || loadingCatalog}
              onClick={() => void runGeneration(undefined, true)}
            >
              {generating ? <LoaderCircle size={16} className={styles.spin} /> : <Sparkles size={16} />}
              {generating ? "Calcul en cours…" : "Générer le portefeuille"}
            </button>
          </div>
        </aside>
      </div>

      {error && (
        <div className={styles.errorBox} role="alert">
          {error}
        </div>
      )}
      {infoMsg && <div className={styles.infoBox}>{infoMsg}</div>}

      {generated && (
        <div ref={resultsWrapRef}>
          <FinancePortfolioGeneratorResults
            generated={generated}
            customAmounts={customAmounts}
            onChangeAmount={(sym, val) => setCustomAmounts(prev => ({ ...prev, [sym]: val }))}
            onReplaceLine={handleReplaceLine}
            onRemoveLine={handleRemoveLine}
            onRegenerate={() => void runGeneration(undefined, false)}
            onOpenStock={onOpenStock}
            generating={generating}
            applying={applying}
            peaOnly={peaOnly}
            applyMode={applyMode}
            onChangeApplyMode={setApplyMode}
            newPocketName={newPocketName}
            onChangeNewPocketName={setNewPocketName}
            newPocketType={newPocketType}
            onChangeNewPocketType={setNewPocketType}
            onMaterialize={() => void handleMaterialize()}
          />
        </div>
      )}
    </div>
  );
}
