"use client";

import {
  Bot,
  Calculator,
  Check,
  ChevronDown,
  Coins,
  Eye,
  FileText,
  LineChart,
  LoaderCircle,
  Sparkles,
  Wand2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

import {
  FinanceInteractiveDataTable,
  type FinanceInteractiveCol,
} from "@/components/finance-reorderable-th";
import {
  ACCOUNT_TYPE_LABELS,
  applyPortfolioSimulation,
  askPortfolioAdvisor,
  computeInstantAllocationPreview,
  fetchPortfolioAdvisorOverview,
  MONTH_LABELS_FR,
  parseFrenchNumber,
  simulatePortfolioAllocation,
  type AdvisorAiResponse,
  type AdvisorAllocationLine,
  type AdvisorCandidate,
  type Model,
  type PortfolioAdvisorOverviewResponse,
  type PortfolioSimulationResult,
} from "@/lib/api";

import styles from "./finance-portfolio-advisor.module.css";

type FinancePortfolioAdvisorProps = {
  portfolioId: string;
  selectedModel?: string;
  selectedModelInfo?: Model;
  onOpenModelModal?: () => void;
  onApplied: () => void | Promise<void>;
  onOpenStock: (target: string, displayName: string, openTab: "fundamentals" | "chart_tech") => void | Promise<void>;
};

function fmtEur(v: number | null | undefined, digits = 0): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return `${v.toLocaleString("fr-FR", { minimumFractionDigits: digits, maximumFractionDigits: digits })} €`;
}

export function FinancePortfolioAdvisor({
  portfolioId,
  selectedModel = "",
  selectedModelInfo,
  onOpenModelModal,
  onApplied,
  onOpenStock,
}: FinancePortfolioAdvisorProps) {
  const [deployPct, setDeployPct] = useState<number>(60);
  const [customBudgetInput, setCustomBudgetInput] = useState<string>("");
  const [peaOnlyFilter, setPeaOnlyFilter] = useState<boolean | null>(null);
  const [maxPerSector, setMaxPerSector] = useState<number>(1);
  const [targetLines, setTargetLines] = useState<number>(5);
  const [excludeOverweightSectors, setExcludeOverweightSectors] = useState<boolean>(true);
  const [sectorFilter, setSectorFilter] = useState<string>("all");

  const [overview, setOverview] = useState<PortfolioAdvisorOverviewResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const [activeScenarioId, setActiveScenarioId] = useState<string>("safe_value_yield");
  const [draftAmounts, setDraftAmounts] = useState<Record<string, string>>({});
  const [draftPockets, setDraftPockets] = useState<Record<string, string>>({});
  const [simResult, setSimResult] = useState<PortfolioSimulationResult | null>(null);
  const [simLoading, setSimLoading] = useState<boolean>(false);
  const [confirmApply, setConfirmApply] = useState<boolean>(false);
  const [applying, setApplying] = useState<boolean>(false);

  // Agent IA Conseiller
  const [focusGoal, setFocusGoal] = useState<string>("balanced");
  const [aiQuestion, setAiQuestion] = useState<string>("");
  const [aiLoading, setAiLoading] = useState<boolean>(false);
  const [aiResponse, setAiResponse] = useState<AdvisorAiResponse | null>(null);
  const [showScenarioDetail, setShowScenarioDetail] = useState<boolean>(true);

  const reqRef = useRef(0);

  const applyAllocationsToDraft = useCallback(
    (allocs: AdvisorAllocationLine[], sim: PortfolioSimulationResult | null) => {
      const nextAmts: Record<string, string> = {};
      const nextPockets: Record<string, string> = {};
      for (const a of allocs) {
        nextAmts[a.symbol] = String(Math.round(a.amount_eur));
        if (a.pocket_id) nextPockets[a.symbol] = a.pocket_id;
      }
      setDraftAmounts(nextAmts);
      setDraftPockets(nextPockets);
      if (sim) setSimResult(sim);
      setConfirmApply(false);
    },
    [],
  );

  useEffect(() => {
    const rid = ++reqRef.current;
    let cancelled = false;
    const customEur = parseFrenchNumber(customBudgetInput);
    const timer = window.setTimeout(() => {
      setLoading(true);
      setError(null);
      fetchPortfolioAdvisorOverview({
        portfolioId,
        deployPct,
        customBudgetEur: customEur && customEur > 0 ? customEur : null,
        peaOnly: peaOnlyFilter,
        maxPerSector,
        targetLines,
        excludeOverweightSectors,
      })
        .then(res => {
          if (cancelled || rid !== reqRef.current) return;
          setOverview(res);
          const firstSc = res.scenarios[0] || null;
          if (firstSc) {
            setActiveScenarioId(firstSc.id);
            applyAllocationsToDraft(firstSc.allocations, firstSc.simulation);
          }
        })
        .catch(err => {
          if (!cancelled && rid === reqRef.current) {
            setError(err instanceof Error ? err.message : "Chargement de l'assistant impossible.");
          }
        })
        .finally(() => {
          if (!cancelled && rid === reqRef.current) setLoading(false);
        });
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    applyAllocationsToDraft,
    customBudgetInput,
    deployPct,
    excludeOverweightSectors,
    maxPerSector,
    peaOnlyFilter,
    portfolioId,
    targetLines,
  ]);

  const candidates = useMemo(() => overview?.candidates || [], [overview]);
  const pockets = useMemo(() => overview?.cash_pockets || [], [overview]);

  const availableSectors = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const c of candidates) {
      const sec = c.sector || "Autre";
      counts[sec] = (counts[sec] || 0) + 1;
    }
    return Object.entries(counts)
      .map(([sector, count]) => ({ sector, count }))
      .sort((a, b) => b.count - a.count || a.sector.localeCompare(b.sector, "fr"));
  }, [candidates]);

  const filteredCandidates = useMemo(() => {
    if (sectorFilter === "all") return candidates;
    return candidates.filter(c => (c.sector || "Autre") === sectorFilter);
  }, [candidates, sectorFilter]);

  const candidatesBySymbol = useMemo(() => {
    const map: Record<string, AdvisorCandidate> = {};
    for (const c of candidates) map[c.symbol] = c;
    return map;
  }, [candidates]);

  const numericAllocMap = useMemo(() => {
    const out: Record<string, number> = {};
    for (const [sym, raw] of Object.entries(draftAmounts)) {
      const n = parseFrenchNumber(raw);
      if (n != null && n > 0) out[sym] = n;
    }
    return out;
  }, [draftAmounts]);

  const instantPreview = useMemo(
    () => computeInstantAllocationPreview(numericAllocMap, candidatesBySymbol),
    [numericAllocMap, candidatesBySymbol],
  );

  const buildCurrentAllocationLines = useCallback((): AdvisorAllocationLine[] => {
    const fallbackPocket = pockets[0]?.id || "";
    const lines: AdvisorAllocationLine[] = [];
    for (const [sym, amt] of Object.entries(numericAllocMap)) {
      const cand = candidatesBySymbol[sym];
      const preferredPocket =
        draftPockets[sym] ||
        (cand?.pea_eligible
          ? pockets.find(p => p.account_type === "pea")?.id
          : pockets.find(p => p.account_type !== "pea")?.id) ||
        fallbackPocket;
      lines.push({ symbol: sym, pocket_id: preferredPocket, amount_eur: amt });
    }
    return lines;
  }, [candidatesBySymbol, draftPockets, numericAllocMap, pockets]);

  async function handleRecalculateSimulation() {
    const lines = buildCurrentAllocationLines();
    setSimLoading(true);
    setError(null);
    try {
      const res = await simulatePortfolioAllocation(portfolioId, lines);
      setSimResult(res);
      setActiveScenarioId("custom");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Simulation impossible.");
    } finally {
      setSimLoading(false);
    }
  }

  async function handleAskAi() {
    setAiLoading(true);
    setError(null);
    const customEur = parseFrenchNumber(customBudgetInput);
    try {
      const res = await askPortfolioAdvisor({
        portfolio_id: portfolioId,
        deploy_pct: deployPct,
        custom_budget_eur: customEur && customEur > 0 ? customEur : null,
        pea_only: peaOnlyFilter,
        max_per_sector: maxPerSector,
        target_lines: targetLines,
        exclude_overweight_sectors: excludeOverweightSectors,
        focus_goal: focusGoal,
        question: aiQuestion.trim(),
        model: selectedModel || null,
      });
      setAiResponse(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "L'Agent IA n'a pas pu répondre.");
    } finally {
      setAiLoading(false);
    }
  }

  async function handleApplyToPortfolio() {
    const lines = buildCurrentAllocationLines();
    if (lines.length === 0) return;
    setApplying(true);
    setError(null);
    try {
      const res = await applyPortfolioSimulation(portfolioId, lines);
      setConfirmApply(false);
      setInfoMsg(
        `${res.applied_count} ligne(s) achetée(s)/renforcée(s) dans votre portefeuille (${fmtEur(res.total_debited_eur)} déployés).`,
      );
      await onApplied();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Application au portefeuille impossible.");
    } finally {
      setApplying(false);
    }
  }

  function handleToggleCandidate(cand: AdvisorCandidate) {
    setDraftAmounts(prev => {
      const next = { ...prev };
      if (next[cand.symbol] && (parseFrenchNumber(next[cand.symbol]) ?? 0) > 0) {
        delete next[cand.symbol];
      } else {
        const defaultAmt = Math.max(250, Math.round((overview?.target_budget_eur || 1500) / 4));
        next[cand.symbol] = String(defaultAmt);
      }
      return next;
    });
    setActiveScenarioId("custom");
  }

  const maxCalAfter = useMemo(() => {
    const cal = simResult?.calendar_comparison || [];
    return Math.max(1, ...cal.map(c => c.after_eur));
  }, [simResult]);

  return (
    <div className={styles.root}>
      {/* 1. Pilotage des Liquidités & Scénarios */}
      <div className={styles.card}>
        <div className={styles.headRow}>
          <div>
            <h3 className={styles.title}>
              <Bot size={16} />
              Agent Dividendes &amp; Simulateur de Placement des Liquidités
            </h3>
            <p className={styles.subtitle}>
              Vérifiez quelles actions valent le coup au prix actuel (PER, Valeur Intrinsèque, Sûreté /100) et simulez ce qu&apos;elles rapporteraient en plaçant une partie de vos liquidités.
            </p>
          </div>
          <label className={styles.btn}>
            <input
              type="checkbox"
              checked={peaOnlyFilter ?? Boolean(overview?.pea_only)}
              onChange={e => setPeaOnlyFilter(e.target.checked)}
            />
            <span>Éligibles PEA uniquement</span>
          </label>
        </div>

        <div className={styles.cashBar}>
          <span>
            Liquidités dispo : <strong>{fmtEur(overview?.total_cash_eur ?? 0)}</strong>
          </span>
          {pockets.map(p => (
            <span key={p.id} className={styles.cashPocketChip}>
              <strong>{p.name}</strong> ({ACCOUNT_TYPE_LABELS[p.account_type] || p.account_type}) : {fmtEur(p.cash_eur)}
            </span>
          ))}
        </div>

        <div className={styles.headRow}>
          <div className={styles.pctBtns}>
            <span className={styles.subtitle} style={{ alignSelf: "center", marginRight: 4 }}>
              Part des liquidités à placer :
            </span>
            {[25, 50, 60, 75, 100].map(p => (
              <button
                key={p}
                type="button"
                className={`${styles.btn} ${!customBudgetInput && deployPct === p ? styles.btnActive : ""}`}
                onClick={() => {
                  setCustomBudgetInput("");
                  setDeployPct(p);
                }}
              >
                {p} %
              </button>
            ))}
            <input
              type="text"
              inputMode="decimal"
              className={`${styles.input} ${styles.budgetInput}`}
              placeholder="Ou € libre…"
              value={customBudgetInput}
              onChange={e => setCustomBudgetInput(e.target.value)}
            />
          </div>

          <span className={styles.subtitle}>
            Budget cible : <strong>{fmtEur(overview?.target_budget_eur)}</strong> · Sélection actuelle :{" "}
            <strong>{fmtEur(instantPreview.totalDeployedEur)}</strong> (+{fmtEur(instantPreview.addedAnnualDivEur)}/an)
          </span>
        </div>

        {/* Règles de diversification sectorielle */}
        <div className={styles.diversifBar}>
          <div className={styles.controlGroup}>
            <label htmlFor="adv-max-sec" className={styles.controlLabel}>
              Diversification par domaine :
            </label>
            <select
              id="adv-max-sec"
              className={styles.select}
              value={maxPerSector}
              onChange={e => setMaxPerSector(Number(e.target.value))}
            >
              <option value={1}>1 action max par domaine (Diversifié)</option>
              <option value={2}>2 actions max par domaine</option>
              <option value={3}>3 actions max par domaine</option>
              <option value={0}>Sans limite par domaine</option>
            </select>
          </div>

          <div className={styles.controlGroup}>
            <label htmlFor="adv-target-lines" className={styles.controlLabel}>
              Nb de lignes cible :
            </label>
            <select
              id="adv-target-lines"
              className={styles.select}
              value={targetLines}
              onChange={e => setTargetLines(Number(e.target.value))}
            >
              <option value={4}>4 actions</option>
              <option value={5}>5 actions</option>
              <option value={6}>6 actions</option>
              <option value={8}>8 actions</option>
              <option value={10}>10 actions</option>
            </select>
          </div>

          <label className={styles.btn}>
            <input
              type="checkbox"
              checked={excludeOverweightSectors}
              onChange={e => setExcludeOverweightSectors(e.target.checked)}
            />
            <span>
              Éviter mes domaines déjà &gt; 25 %
              {overview?.diversification?.overweight_sectors && overview.diversification.overweight_sectors.length > 0
                ? ` (${overview.diversification.overweight_sectors.map(o => `${o.sector} ${o.weight_pct.toFixed(0)} %`).join(", ")})`
                : ""}
            </span>
          </label>
        </div>

        {/* Répartition en direct des domaines sélectionnés */}
        {instantPreview.sectorBreakdown.length > 0 && (
          <div className={styles.sectorStrip}>
            <span className={styles.controlLabel}>
              Domaines de la sélection ({instantPreview.sectorBreakdown.length}) :
            </span>
            {instantPreview.sectorBreakdown.map(sb => {
              const concentrated = instantPreview.sectorBreakdown.length > 1 && sb.sharePct > 40;
              return (
                <span
                  key={sb.sector}
                  className={`${styles.sectorChip} ${concentrated ? styles.sectorChipWarn : ""}`}
                >
                  {sb.sector} · {sb.linesCount} l. · {sb.sharePct.toFixed(0)} % ({fmtEur(sb.amountEur)})
                </span>
              );
            })}
          </div>
        )}

        {overview && overview.scenarios.length > 0 && (
          <>
            <div className={styles.scenariosGrid}>
              {overview.scenarios.map(sc => {
                const active = activeScenarioId === sc.id;
                const avgYield =
                  sc.simulation.deployed_eur > 0
                    ? (sc.simulation.delta_annual_dividend_eur / sc.simulation.deployed_eur) * 100
                    : 0;
                const distinctDomains = new Set(
                  sc.simulation.lines.map(ln => ln.sector || candidatesBySymbol[ln.symbol]?.sector || "Autre"),
                ).size;
                return (
                  <button
                    key={sc.id}
                    type="button"
                    className={`${styles.scenarioCard} ${active ? styles.scenarioCardActive : ""}`}
                    onClick={() => {
                      setActiveScenarioId(sc.id);
                      applyAllocationsToDraft(sc.allocations, sc.simulation);
                    }}
                  >
                    <strong>{sc.title}</strong>
                    <span className={styles.subtitle}>{sc.description}</span>
                    <span className={styles.scenarioMeta}>
                      +{fmtEur(sc.simulation.delta_annual_dividend_eur)}/an (+{fmtEur(sc.simulation.delta_monthly_dividend_eur, 1)}/mois)
                    </span>
                    <span className={styles.scenarioSubMeta}>
                      Budget placé : {fmtEur(sc.simulation.deployed_eur)} · Rdt moyen : {avgYield.toFixed(2)} % ·{" "}
                      {sc.simulation.lines.length} lignes ({distinctDomains} domaine{distinctDomains > 1 ? "s" : ""})
                    </span>
                    <div className={styles.scenarioLines}>
                      {sc.simulation.lines.map(ln => {
                        const secLabel = ln.sector || candidatesBySymbol[ln.symbol]?.sector || "Autre";
                        return (
                          <div key={ln.symbol} className={styles.scenarioLineRow}>
                            <span>
                              <span className={styles.scenarioLineSym}>{ln.symbol}</span>{" "}
                              <span className={styles.sectorMiniTag}>{secLabel}</span>{" "}
                              <span className={styles.subtitle}>({ln.dividend_yield_pct.toFixed(2)} %)</span>
                            </span>
                            <span className={styles.scenarioLineCalc}>
                              {fmtEur(ln.amount_eur)}
                              {ln.estimated_shares != null ? ` · ${ln.estimated_shares.toFixed(1)} act.` : ""}
                            </span>
                            <span className={styles.scenarioLineGain}>+{fmtEur(ln.added_annual_dividend_eur)}/an</span>
                          </div>
                        );
                      })}
                    </div>
                  </button>
                );
              })}
            </div>

            {(() => {
              const selectedSc = overview.scenarios.find(s => s.id === activeScenarioId) || overview.scenarios[0];
              if (!selectedSc) return null;
              const capNote =
                maxPerSector > 0
                  ? `en limitant à ${maxPerSector} action(s) max par domaine`
                  : "sans plafond par domaine";
              const ruleExplain =
                selectedSc.id === "safe_value_yield"
                  ? `Filtre d'abord les actions non piégeuses à « Bon prix » ou « Prix juste », puis classe par priorité « Bon prix » et score (0,6 × Rendement % + Sûreté / 20), ${capNote} sur ${selectedSc.simulation.lines.length} parts égales.`
                  : selectedSc.id === "kings_growth"
                    ? `Filtre les actions à « Bon prix » ou « Prix juste », privilégie les séries ≥ 15 ans consécutifs de hausse de dividende, puis trie par Score de Chowder (Rendement % + TCAM 5A %), ${capNote} sur ${selectedSc.simulation.lines.length} parts égales.`
                    : `Filtre les actions à « Bon prix » ou « Prix juste », privilégie les domaines peu présents dans votre portefeuille et les versements fréquents (≥ 4×/an), ${maxPerSector > 0 ? capNote : "avec 1 action max par domaine"} sur ${selectedSc.simulation.lines.length} parts égales.`;
              return (
                <div className={styles.detailBox}>
                  <div className={styles.headRow}>
                    <strong style={{ fontSize: 12.5 }}>
                      Détail du calcul — {selectedSc.title}
                    </strong>
                    <button
                      type="button"
                      className={styles.btn}
                      onClick={() => setShowScenarioDetail(v => !v)}
                    >
                      {showScenarioDetail ? "Masquer le tableau détaillé" : "Afficher le tableau détaillé"}
                    </button>
                  </div>
                  <p className={styles.formulaNote}>
                    <strong>Méthode :</strong> {ruleExplain} <br />
                    <strong>Formule par ligne :</strong>{" "}
                    <code>Dividende annuel ajouté = Montant investi (€) × Rendement dividende (%)</code> ·{" "}
                    <code>Actions achetées = Montant (€) ÷ Cours converti en €</code>.
                  </p>
                  {showScenarioDetail && (
                    <FinanceInteractiveDataTable<PortfolioSimulationResult["lines"][number]>
                      tableId="advisor-scenario-detail"
                      rows={selectedSc.simulation.lines}
                      rowId={ln => ln.symbol}
                      wrapClassName={styles.tableWrap}
                      tableClassName={styles.table}
                      columns={[
                        {
                          id: "symbol",
                          label: "Action",
                          termId: "col_asset",
                          sortValue: ln => ln.symbol,
                          renderCell: ln => (
                            <>
                              <strong>{ln.symbol}</strong>{" "}
                              <span className={styles.subtitle}>{ln.name}</span>
                            </>
                          ),
                          renderFooter: () => <strong>Total {selectedSc.title}</strong>,
                        },
                        {
                          id: "sector",
                          label: "Domaine",
                          termId: "sector_domain",
                          sortValue: ln => ln.sector || candidatesBySymbol[ln.symbol]?.sector || "Autre",
                          renderCell: ln => (
                            <span className={styles.sectorMiniTag}>
                              {ln.sector || candidatesBySymbol[ln.symbol]?.sector || "Autre"}
                            </span>
                          ),
                        },
                        {
                          id: "pocket",
                          label: "Poche affectée",
                          termId: "col_pocket",
                          sortValue: ln => pockets.find(p => p.id === ln.pocket_id)?.name || "Auto",
                          renderCell: ln => pockets.find(p => p.id === ln.pocket_id)?.name || "Auto",
                        },
                        {
                          id: "verdict",
                          label: "Verdict Prix",
                          termId: "verdict_price",
                          sortValue: ln => candidatesBySymbol[ln.symbol]?.label || "",
                          renderCell: ln => candidatesBySymbol[ln.symbol]?.label || "—",
                        },
                        {
                          id: "amount_eur",
                          label: "Montant placé",
                          termId: "amount_eur",
                          align: "right",
                          thClassName: styles.numCol,
                          tdClassName: styles.numCol,
                          sortValue: ln => ln.amount_eur,
                          renderCell: ln => fmtEur(ln.amount_eur, 2),
                          renderFooter: () => <strong>{fmtEur(selectedSc.simulation.deployed_eur, 2)}</strong>,
                        },
                        {
                          id: "price_eur",
                          label: "Cours (€)",
                          termId: "col_price",
                          align: "right",
                          thClassName: styles.numCol,
                          tdClassName: styles.numCol,
                          sortValue: ln => ln.price_eur,
                          renderCell: ln => (ln.price_eur != null ? fmtEur(ln.price_eur, 2) : "—"),
                        },
                        {
                          id: "estimated_shares",
                          label: "Nb actions",
                          termId: "col_qty",
                          align: "right",
                          thClassName: styles.numCol,
                          tdClassName: styles.numCol,
                          sortValue: ln => ln.estimated_shares,
                          renderCell: ln => (ln.estimated_shares != null ? ln.estimated_shares.toFixed(2) : "—"),
                        },
                        {
                          id: "dividend_yield_pct",
                          label: "Rendement",
                          termId: "dividend_yield_pct",
                          align: "right",
                          thClassName: styles.numCol,
                          tdClassName: styles.numCol,
                          sortValue: ln => ln.dividend_yield_pct,
                          renderCell: ln => `${ln.dividend_yield_pct.toFixed(2)} %`,
                        },
                        {
                          id: "pe_ttm",
                          label: "PER",
                          termId: "pe_ttm",
                          align: "right",
                          thClassName: styles.numCol,
                          tdClassName: styles.numCol,
                          sortValue: ln => ln.pe_ttm,
                          renderCell: ln => (ln.pe_ttm != null ? `${ln.pe_ttm.toFixed(1)}×` : "—"),
                        },
                        {
                          id: "added_annual_dividend_eur",
                          label: "Dividende /an",
                          termId: "annual_dividend_eur",
                          align: "right",
                          thClassName: styles.numCol,
                          tdClassName: styles.numCol,
                          sortValue: ln => ln.added_annual_dividend_eur,
                          renderCell: ln => (
                            <strong className={styles.impactDelta}>
                              +{fmtEur(ln.added_annual_dividend_eur, 2)}
                            </strong>
                          ),
                          renderFooter: () => (
                            <strong className={styles.impactDelta}>
                              +{fmtEur(selectedSc.simulation.delta_annual_dividend_eur, 2)}
                            </strong>
                          ),
                        },
                        {
                          id: "added_monthly_div",
                          label: "Dividende /mois",
                          termId: "monthly_dividend_eur",
                          align: "right",
                          thClassName: styles.numCol,
                          tdClassName: styles.numCol,
                          sortValue: ln => ln.added_annual_dividend_eur / 12,
                          renderCell: ln => `+${fmtEur(ln.added_annual_dividend_eur / 12, 2)}`,
                          renderFooter: () => (
                            <strong className={styles.impactDelta}>
                              +{fmtEur(selectedSc.simulation.delta_monthly_dividend_eur, 2)}
                            </strong>
                          ),
                        },
                      ]}
                    />
                  )}
                </div>
              );
            })()}
          </>
        )}
      </div>

      {error && (
        <div className={styles.errorBox} role="alert">
          {error}
        </div>
      )}
      {infoMsg && <div className={styles.infoBox}>{infoMsg}</div>}

      {/* 2. Panneau Agent IA Conseiller */}
      <div className={styles.card}>
        <div className={styles.headRow}>
          <h3 className={styles.title}>
            <Sparkles size={15} />
            Demander l&apos;audit personnalisé de l&apos;Agent IA
          </h3>
          <div className={styles.pctBtns}>
            {onOpenModelModal && (
              <button
                type="button"
                className="model-selector-btn finance-experts-model-btn"
                onClick={onOpenModelModal}
                title="Choisir le modèle IA dans la modale habituelle"
                aria-label="Choisir le modèle IA pour l'Agent Dividendes"
              >
                <span className="model-indicator" />
                <span className="model-current-name">
                  {selectedModelInfo?.name || selectedModel || "Choisir un modèle IA"}
                </span>
                {selectedModelInfo?.vision && (
                  <span className="model-topbar-pill vision">
                    <Eye size={11} />
                    <span>Vision</span>
                  </span>
                )}
                <ChevronDown size={13} />
              </button>
            )}
            {aiResponse && aiResponse.proposed_allocations.length > 0 && (
              <button
                type="button"
                className={`${styles.btn} ${styles.btnPrimary}`}
                onClick={() => {
                  setActiveScenarioId("ai_proposal");
                  applyAllocationsToDraft(aiResponse.proposed_allocations, aiResponse.simulation);
                }}
              >
                <Wand2 size={14} />
                Charger l&apos;allocation de l&apos;IA dans le simulateur (+{fmtEur(aiResponse.simulation.delta_annual_dividend_eur)}/an)
              </button>
            )}
          </div>
        </div>

        <div className={styles.aiControls}>
          <select
            className={styles.select}
            value={focusGoal}
            onChange={e => setFocusGoal(e.target.value)}
            aria-label="Objectif prioritaire"
          >
            <option value="balanced">Équilibré (Rendement + Bon prix + Diversification)</option>
            <option value="income_now">Revenu immédiat élevé &amp; sûr</option>
            <option value="dividend_growth">Croissance long terme (Kings &amp; Aristocrats)</option>
            <option value="strict_value">Value strict (Uniquement actions décotées)</option>
          </select>

          <input
            type="text"
            className={`${styles.input} ${styles.aiQuestionInput}`}
            placeholder="Question optionnelle (ex. J'hésite entre TotalEnergies, Sanofi et Air Liquide, laquelle est au meilleur prix ?)"
            value={aiQuestion}
            onChange={e => setAiQuestion(e.target.value)}
          />

          <button
            type="button"
            className={`${styles.btn} ${styles.btnPrimary}`}
            disabled={aiLoading || loading}
            onClick={() => void handleAskAi()}
          >
            {aiLoading ? <LoaderCircle size={14} className={styles.spin} /> : <Bot size={14} />}
            {aiLoading ? "Analyse en cours…" : "Analyser mon portefeuille & mes liquidités"}
          </button>
        </div>

        {aiResponse && (
          <div className={styles.aiMarkdown}>
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{aiResponse.markdown}</ReactMarkdown>
          </div>
        )}
      </div>

      {/* 3. Bilan de Simulation Avant → Après */}
      {simResult && (
        <div className={styles.card}>
          <div className={styles.headRow}>
            <h3 className={styles.title}>
              <Calculator size={15} />
              Simulation Portefeuille : Avant → Après Placement
            </h3>
            <div className={styles.pctBtns}>
              <button
                type="button"
                className={styles.btn}
                disabled={simLoading}
                onClick={() => void handleRecalculateSimulation()}
              >
                {simLoading ? <LoaderCircle size={13} className={styles.spin} /> : <Calculator size={13} />}
                Recalculer la simulation exacte
              </button>
              {pockets.length > 0 && instantPreview.totalDeployedEur > 0 && (
                confirmApply ? (
                  <>
                    <button
                      type="button"
                      className={`${styles.btn} ${styles.btnPrimary}`}
                      disabled={applying}
                      onClick={() => void handleApplyToPortfolio()}
                    >
                      <Check size={13} />
                      {applying ? "Application…" : `Confirmer (${fmtEur(instantPreview.totalDeployedEur)})`}
                    </button>
                    <button type="button" className={styles.btn} onClick={() => setConfirmApply(false)}>
                      Annuler
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className={`${styles.btn} ${styles.btnPrimary}`}
                    onClick={() => setConfirmApply(true)}
                  >
                    <Coins size={13} />
                    Appliquer cette simulation au portefeuille
                  </button>
                )
              )}
            </div>
          </div>

          <div className={styles.impactGrid}>
            <div className={styles.impactBox}>
              <span className={styles.impactLabel}>Dividendes Annuels</span>
              <span className={styles.impactVal}>
                {fmtEur(simResult.annual_dividend_before_eur)} → {fmtEur(simResult.annual_dividend_after_eur)}
              </span>
              <span className={styles.impactDelta}>
                +{fmtEur(simResult.delta_annual_dividend_eur)}/an (+{fmtEur(simResult.delta_monthly_dividend_eur, 1)}/mois)
              </span>
            </div>

            <div className={styles.impactBox}>
              <span className={styles.impactLabel}>Liquidités en Réserve</span>
              <span className={styles.impactVal}>
                {fmtEur(simResult.cash_before_eur)} → {fmtEur(simResult.cash_after_eur)}
              </span>
              <span className={styles.subtitle}>
                {simResult.extra_capital_simulated_eur > 0
                  ? `Dont ${fmtEur(simResult.extra_capital_simulated_eur)} d'apport simulé`
                  : `${fmtEur(simResult.deployed_eur)} investis`}
              </span>
            </div>

            <div className={styles.impactBox}>
              <span className={styles.impactLabel}>Rendement &amp; PER Pondéré</span>
              <span className={styles.impactVal}>
                {simResult.yield_before_pct.toFixed(2)} % → {simResult.yield_after_pct.toFixed(2)} %
              </span>
              <span className={styles.subtitle}>
                PER : {simResult.weighted_pe_before != null ? `${simResult.weighted_pe_before.toFixed(1)}×` : "—"} →{" "}
                {simResult.weighted_pe_after != null ? `${simResult.weighted_pe_after.toFixed(1)}×` : "—"}
              </span>
            </div>

            <div className={styles.impactBox}>
              <span className={styles.impactLabel}>Projection Rente (DRIP réinvesti)</span>
              <span className={styles.impactVal}>
                5 ans : {fmtEur(simResult.projections.year_5_with_drip_eur)}/an
              </span>
              <span className={styles.impactDelta}>
                10 ans : {fmtEur(simResult.projections.year_10_with_drip_eur)}/an (TCAM {simResult.projections.assumed_div_cagr_pct} %)
              </span>
            </div>
          </div>

          {simResult.sector_breakdown_after && simResult.sector_breakdown_after.length > 0 && (
            <div className={styles.sectorStrip}>
              <span className={styles.controlLabel}>Exposition globale Avant → Après :</span>
              {simResult.sector_breakdown_after.slice(0, 8).map(s => (
                <span
                  key={s.sector}
                  className={`${styles.sectorChip} ${s.after_pct > 30 ? styles.sectorChipWarn : ""}`}
                >
                  {s.sector} : {s.before_pct.toFixed(1)} % → {s.after_pct.toFixed(1)} %
                </span>
              ))}
            </div>
          )}

          <div className={styles.calBars}>
            {simResult.calendar_comparison.map(c => {
              const baseH = Math.round((c.before_eur / maxCalAfter) * 100);
              const addH = Math.round((c.added_eur / maxCalAfter) * 100);
              return (
                <div key={c.month} className={styles.calCol}>
                  <span className={styles.calAmt}>{c.after_eur > 0 ? `${Math.round(c.after_eur)}€` : ""}</span>
                  <div
                    className={styles.calStack}
                    style={{ height: `${Math.max(4, baseH + addH)}%` }}
                    title={`${MONTH_LABELS_FR[c.month - 1]} : Actuel ${fmtEur(c.before_eur, 1)} + Ajout ${fmtEur(c.added_eur, 1)}`}
                  >
                    {addH > 0 && <div className={styles.calAdded} style={{ height: `${(addH / Math.max(1, baseH + addH)) * 100}%` }} />}
                    <div className={styles.calBase} style={{ height: `${(baseH / Math.max(1, baseH + addH)) * 100}%` }} />
                  </div>
                  <span className={styles.calMonth}>{MONTH_LABELS_FR[c.month - 1]}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 4. Tableau interactif des Actions Candidates & Verdict de Prix */}
      <div className={styles.card}>
        <div className={styles.headRow}>
          <div>
            <h3 className={styles.title}>
              Actions à Dividendes Analysées ({filteredCandidates.length}/{candidates.length}) — Valent-elles le coup au prix actuel ?
            </h3>
            <p className={styles.subtitle}>
              Cochez ou ajustez les montants (€) puis cliquez sur « Recalculer la simulation exacte » pour comparer différents choix.
            </p>
          </div>

          <div className={styles.controlGroup}>
            <label htmlFor="adv-sec-filter" className={styles.controlLabel}>
              Domaine :
            </label>
            <select
              id="adv-sec-filter"
              className={styles.select}
              value={sectorFilter}
              onChange={e => setSectorFilter(e.target.value)}
            >
              <option value="all">Tous les domaines ({candidates.length})</option>
              {availableSectors.map(s => (
                <option key={s.sector} value={s.sector}>
                  {s.sector} ({s.count})
                </option>
              ))}
            </select>
          </div>
        </div>

        <FinanceInteractiveDataTable<AdvisorCandidate>
          tableId="advisor-candidates"
          rows={filteredCandidates}
          rowId={c => c.symbol}
          wrapClassName={styles.tableWrap}
          tableClassName={styles.table}
          rowClassName={c => ((numericAllocMap[c.symbol] || 0) > 0 ? styles.selectedRow : undefined)}
          columns={
            [
              {
                id: "choose",
                label: "Choisir",
                plainTitle: "Sélectionner pour la simulation",
                fallbackHelpSummary:
                  "Cochez cette case pour inclure ou retirer l'action de votre simulation de placement des liquidités.",
                sortValue: c => ((numericAllocMap[c.symbol] || 0) > 0 ? 1 : 0),
                renderCell: c => (
                  <input
                    type="checkbox"
                    checked={(numericAllocMap[c.symbol] || 0) > 0}
                    aria-label={`Sélectionner ${c.symbol}`}
                    onChange={() => handleToggleCandidate(c)}
                  />
                ),
              },
              {
                id: "symbol",
                label: "Action",
                termId: "col_asset",
                sortValue: c => c.symbol,
                renderCell: c => (
                  <>
                    <div>
                      <strong>{c.symbol}</strong>{" "}
                      {c.pea_eligible && <span className={styles.peaBadge}>PEA</span>}{" "}
                      {c.already_held && <span className={styles.peaBadge}>Déjà détenu</span>}
                    </div>
                    <div className={styles.subtitle}>
                      {c.name} · {c.sector}
                    </div>
                  </>
                ),
              },
              {
                id: "verdict",
                label: "Verdict Prix / Valorisation",
                termId: "verdict_price",
                sortValue: c => c.attractiveness_score,
                renderCell: c => {
                  const verdictClass =
                    c.verdict === "bon_prix"
                      ? styles.verdictGood
                      : c.verdict === "prix_juste"
                        ? styles.verdictFair
                        : c.verdict === "trop_chere"
                          ? styles.verdictExpensive
                          : styles.verdictTrap;
                  return (
                    <>
                      <span className={verdictClass} title={c.reason}>
                        {c.label}
                      </span>
                      <div className={styles.subtitle}>
                        {c.reason}
                        {c.verdict === "trop_chere" && c.target_buy_price != null
                          ? ` · Cible ≤ ${c.target_buy_price} ${c.currency}`
                          : ""}
                      </div>
                    </>
                  );
                },
              },
              {
                id: "price",
                label: "Cours",
                termId: "col_price",
                align: "right",
                thClassName: styles.numCol,
                tdClassName: styles.numCol,
                sortValue: c => c.price_eur ?? c.price,
                renderCell: c => (c.price != null ? `${c.price.toFixed(2)} ${c.currency}` : "—"),
              },
              {
                id: "dividend_yield_pct",
                label: "Rdt Div.",
                termId: "dividend_yield_pct",
                align: "right",
                thClassName: styles.numCol,
                tdClassName: styles.numCol,
                sortValue: c => c.dividend_yield_pct,
                renderCell: c => <strong>{c.dividend_yield_pct.toFixed(2)} %</strong>,
              },
              {
                id: "div_safety_score",
                label: "Sûreté",
                termId: "div_safety_score",
                align: "right",
                thClassName: styles.numCol,
                tdClassName: styles.numCol,
                sortValue: c => c.div_safety_score,
                renderCell: c => (c.div_safety_score != null ? `${c.div_safety_score.toFixed(0)}/100` : "—"),
              },
              {
                id: "pe_ttm",
                label: "PER",
                termId: "pe_ttm",
                align: "right",
                thClassName: styles.numCol,
                tdClassName: styles.numCol,
                sortValue: c => c.pe_ttm,
                renderCell: c => (c.pe_ttm != null ? `${c.pe_ttm.toFixed(1)}×` : "—"),
              },
              {
                id: "mos_intrinsic_pct",
                label: "Décote VI",
                termId: "mos_intrinsic_pct",
                align: "right",
                thClassName: styles.numCol,
                tdClassName: styles.numCol,
                sortValue: c => c.mos_intrinsic_pct,
                renderCell: c =>
                  c.mos_intrinsic_pct != null
                    ? `${c.mos_intrinsic_pct >= 0 ? "+" : ""}${c.mos_intrinsic_pct.toFixed(0)} %`
                    : "—",
              },
              {
                id: "pocket",
                label: "Poche cible",
                termId: "col_pocket",
                sortable: false,
                renderCell: c =>
                  pockets.length > 0 ? (
                    <select
                      className={styles.select}
                      value={
                        draftPockets[c.symbol] ||
                        (c.pea_eligible
                          ? pockets.find(p => p.account_type === "pea")?.id
                          : pockets.find(p => p.account_type !== "pea")?.id) ||
                        pockets[0]?.id ||
                        ""
                      }
                      onChange={e => setDraftPockets(prev => ({ ...prev, [c.symbol]: e.target.value }))}
                    >
                      {pockets.map(p => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  ) : (
                    "—"
                  ),
              },
              {
                id: "amount_eur",
                label: "Montant (€)",
                termId: "amount_eur",
                align: "right",
                thClassName: styles.numCol,
                tdClassName: styles.numCol,
                sortValue: c => numericAllocMap[c.symbol] || 0,
                renderCell: c => (
                  <input
                    type="text"
                    inputMode="decimal"
                    className={`${styles.input} ${styles.amountInput}`}
                    placeholder="0"
                    value={draftAmounts[c.symbol] || ""}
                    onChange={e => {
                      setDraftAmounts(prev => ({ ...prev, [c.symbol]: e.target.value }));
                      setActiveScenarioId("custom");
                    }}
                  />
                ),
              },
              {
                id: "est_gain",
                label: "Gain /an",
                termId: "annual_dividend_eur",
                align: "right",
                thClassName: styles.numCol,
                tdClassName: styles.numCol,
                sortValue: c => ((numericAllocMap[c.symbol] || 0) * c.dividend_yield_pct) / 100,
                renderCell: c => {
                  const estGain = ((numericAllocMap[c.symbol] || 0) * c.dividend_yield_pct) / 100;
                  return estGain > 0 ? <strong className={styles.impactDelta}>+{fmtEur(estGain, 0)}</strong> : "—";
                },
              },
              {
                id: "dossier",
                label: "Dossier",
                termId: "col_actions",
                sortable: false,
                renderCell: c => (
                  <div className={styles.pctBtns}>
                    <button
                      type="button"
                      className={styles.btn}
                      title="Fondamentaux"
                      aria-label={`Fondamentaux de ${c.symbol}`}
                      onClick={() => void onOpenStock(c.eod_ticker || c.symbol, c.name, "fundamentals")}
                    >
                      <FileText size={13} />
                    </button>
                    <button
                      type="button"
                      className={styles.btn}
                      title="Graphique"
                      aria-label={`Graphique de ${c.symbol}`}
                      onClick={() => void onOpenStock(c.eod_ticker || c.symbol, c.name, "chart_tech")}
                    >
                      <LineChart size={13} />
                    </button>
                  </div>
                ),
              },
            ] satisfies Array<FinanceInteractiveCol<AdvisorCandidate>>
          }
        />
      </div>
    </div>
  );
}
