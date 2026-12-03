"use client";

import {
  Check,
  Compass,
  FileText,
  FolderPlus,
  LineChart,
  LoaderCircle,
  Sliders,
  Sparkles,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { FinanceInteractiveDataTable } from "@/components/finance-reorderable-th";
import {
  ACCOUNT_TYPE_LABELS,
  applyGeneratedPortfolio,
  fetchPortfolioBuilderCatalog,
  generateCustomPortfolio,
  parseFrenchNumber,
  rebalancePercentageMap,
  type BuilderTemplateMeta,
  type PortfolioAccountType,
  type PortfolioBuilderCatalogResponse,
  type PortfolioBuilderGenerateResponse,
  type PortfolioBuilderLine,
} from "@/lib/api";

import styles from "./finance-portfolio-builder.module.css";

type FinancePortfolioBuilderProps = {
  onCreatedPocket: (portfolioId: string) => void | Promise<void>;
  onOpenStock: (target: string, displayName: string, openTab: "fundamentals" | "chart_tech") => void | Promise<void>;
};

function fmtEur(v: number | null | undefined, digits = 0): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return `${v.toLocaleString("fr-FR", { minimumFractionDigits: digits, maximumFractionDigits: digits })} €`;
}

export function FinancePortfolioBuilder({ onCreatedPocket, onOpenStock }: FinancePortfolioBuilderProps) {
  const [catalog, setCatalog] = useState<PortfolioBuilderCatalogResponse | null>(null);
  const [activeTemplateId, setActiveTemplateId] = useState<string>("balanced_global");

  const [capitalInput, setCapitalInput] = useState<string>("10000");
  const [targetLines, setTargetLines] = useState<number>(10);
  const [maxSinglePct, setMaxSinglePct] = useState<number>(18);
  const [peaOnly, setPeaOnly] = useState<boolean>(false);
  const [excludeHeld, setExcludeHeld] = useState<boolean>(false);

  const [sectorWeights, setSectorWeights] = useState<Record<string, number>>({});
  const [zoneWeights, setZoneWeights] = useState<Record<string, number>>({});
  const [criteriaWeights, setCriteriaWeights] = useState<Record<string, number>>({});

  const [generated, setGenerated] = useState<PortfolioBuilderGenerateResponse | null>(null);
  const [customAmounts, setCustomAmounts] = useState<Record<string, string>>({});
  const [loadingCatalog, setLoadingCatalog] = useState<boolean>(true);
  const [generating, setGenerating] = useState<boolean>(false);
  const [applying, setApplying] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const [applyMode, setApplyMode] = useState<"new_pocket" | "existing_pockets">("new_pocket");
  const [newPocketName, setNewPocketName] = useState<string>("Portefeuille Sur Mesure");
  const [newPocketType, setNewPocketType] = useState<PortfolioAccountType>("cto");

  const genReqRef = useRef(0);

  const runGeneration = useCallback(
    async (opts: {
      capEur: number;
      lines: number;
      maxPct: number;
      pea: boolean;
      excl: boolean;
      sectors: Record<string, number>;
      zones: Record<string, number>;
      criteria: Record<string, number>;
    }) => {
      const rid = ++genReqRef.current;
      setGenerating(true);
      setError(null);
      setInfoMsg(null);
      try {
        const res = await generateCustomPortfolio({
          total_capital_eur: opts.capEur,
          target_lines: opts.lines,
          pea_only: opts.pea,
          exclude_held: opts.excl,
          max_single_stock_pct: opts.maxPct,
          sector_weights: opts.sectors,
          zone_weights: opts.zones,
          criteria_weights: opts.criteria,
        });
        if (rid !== genReqRef.current) return;
        setGenerated(res);
        const nextAmts: Record<string, string> = {};
        for (const ln of res.lines) {
          nextAmts[ln.symbol] = String(Math.round(ln.amount_eur));
        }
        setCustomAmounts(nextAmts);
      } catch (err) {
        if (rid === genReqRef.current) {
          setError(err instanceof Error ? err.message : "Génération du portefeuille impossible.");
        }
      } finally {
        if (rid === genReqRef.current) setGenerating(false);
      }
    },
    [],
  );

  const applyTemplate = useCallback(
    (tpl: BuilderTemplateMeta, catData: PortfolioBuilderCatalogResponse | null, capRaw: string, excl: boolean) => {
      setActiveTemplateId(tpl.id);
      setPeaOnly(tpl.pea_only);
      setTargetLines(tpl.target_lines);
      setNewPocketType(tpl.pea_only ? "pea" : "cto");
      setNewPocketName(tpl.name.slice(0, 52));

      const nextSec: Record<string, number> = {};
      for (const s of catData?.sectors || []) {
        nextSec[s.id] = tpl.sector_weights[s.id] ?? 0;
      }
      const nextZone: Record<string, number> = {};
      for (const z of catData?.zones || []) {
        nextZone[z.id] = tpl.zone_weights[z.id] ?? 0;
      }
      const nextCrit: Record<string, number> = {};
      for (const c of catData?.criteria || []) {
        nextCrit[c.id] = tpl.criteria_weights[c.id] ?? 0;
      }
      setSectorWeights(nextSec);
      setZoneWeights(nextZone);
      setCriteriaWeights(nextCrit);

      const capNum = Math.max(200, parseFrenchNumber(capRaw) ?? 10000);
      void runGeneration({
        capEur: capNum,
        lines: tpl.target_lines,
        maxPct: 18,
        pea: tpl.pea_only,
        excl,
        sectors: nextSec,
        zones: nextZone,
        criteria: nextCrit,
      });
    },
    [runGeneration],
  );

  useEffect(() => {
    let cancelled = false;
    fetchPortfolioBuilderCatalog()
      .then(cat => {
        if (cancelled) return;
        setCatalog(cat);
        const firstTpl = cat.templates[0];
        if (firstTpl) {
          applyTemplate(firstTpl, cat, "10000", false);
        }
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
  }, [applyTemplate]);

  const sectorSum = useMemo(() => {
    let s = 0;
    for (const [, v] of Object.entries(sectorWeights)) if (Number.isFinite(v) && v > 0) s += v;
    return Math.round(s * 10) / 10;
  }, [sectorWeights]);

  const zoneSum = useMemo(() => {
    let s = 0;
    for (const [, v] of Object.entries(zoneWeights)) if (Number.isFinite(v) && v > 0) s += v;
    return Math.round(s * 10) / 10;
  }, [zoneWeights]);

  function handleGenerateClick() {
    const capNum = Math.max(200, parseFrenchNumber(capitalInput) ?? 10000);
    void runGeneration({
      capEur: capNum,
      lines: targetLines,
      maxPct: maxSinglePct,
      pea: peaOnly,
      excl: excludeHeld,
      sectors: sectorWeights,
      zones: zoneWeights,
      criteria: criteriaWeights,
    });
  }

  function handleRemoveLine(symbol: string) {
    setCustomAmounts(prev => {
      const next = { ...prev };
      delete next[symbol];
      return next;
    });
  }

  async function handleMaterializePortfolio() {
    if (!generated) return;
    const finalLines = generated.lines
      .map(ln => ({
        symbol: ln.symbol,
        amount_eur: parseFrenchNumber(customAmounts[ln.symbol] ?? "") ?? 0,
        pocket_id: ln.suggested_pocket_id || null,
      }))
      .filter(ln => ln.amount_eur > 0);

    if (finalLines.length === 0) {
      setError("Conservez au moins une ligne avec un montant > 0 € avant de créer le portefeuille.");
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
          : `${res.applied_count} lignes ajoutées à vos poches (${fmtEur(res.total_debited_eur)}).`,
      );
      await onCreatedPocket(res.portfolio_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Création du portefeuille impossible.");
    } finally {
      setApplying(false);
    }
  }

  return (
    <div className={styles.root}>
      {/* 1. Modèles prêts à l'emploi & Paramètres globaux */}
      <div className={styles.card}>
        <div className={styles.headRow}>
          <div>
            <h3 className={styles.title}>
              <Compass size={16} />
              Générateur de Portefeuille sur Mesure (Domaines %, Zones % &amp; Critères)
            </h3>
            <p className={styles.subtitle}>
              Partez d&apos;un profil ou réglez librement le poids de chaque domaine, de chaque zone géographique et l&apos;importance de chaque critère (PER bas, MOAT, Sous-valorisées, Dividendes…).
            </p>
          </div>
          <button
            type="button"
            className={`${styles.btn} ${styles.btnPrimary}`}
            disabled={generating || loadingCatalog}
            onClick={handleGenerateClick}
          >
            {generating ? <LoaderCircle size={14} className={styles.spin} /> : <Sparkles size={14} />}
            {generating ? "Calcul en cours…" : "Générer le portefeuille"}
          </button>
        </div>

        {catalog && catalog.templates.length > 0 && (
          <div className={styles.templatesRow} role="group" aria-label="Profils de portefeuille préconfigurés">
            {catalog.templates.map(tpl => (
              <button
                key={tpl.id}
                type="button"
                className={`${styles.templateChip} ${activeTemplateId === tpl.id ? styles.templateChipActive : ""}`}
                onClick={() => applyTemplate(tpl, catalog, capitalInput, excludeHeld)}
              >
                <span className={styles.templateName}>{tpl.name}</span>
                <span className={styles.templateSub}>{tpl.description}</span>
              </button>
            ))}
          </div>
        )}

        <div className={styles.paramsBar}>
          <label className={styles.fieldInline}>
            <span>Capital à allouer (€) :</span>
            <input
              type="text"
              inputMode="decimal"
              className={`${styles.input} ${styles.capInput}`}
              value={capitalInput}
              onChange={e => setCapitalInput(e.target.value)}
            />
          </label>

          <label className={styles.fieldInline}>
            <span>Nb d&apos;actions :</span>
            <select
              className={styles.select}
              value={targetLines}
              onChange={e => setTargetLines(Number(e.target.value))}
            >
              {[5, 6, 8, 10, 12, 15, 20, 25, 30].map(n => (
                <option key={n} value={n}>
                  {n} actions
                </option>
              ))}
            </select>
          </label>

          <label className={styles.fieldInline}>
            <span>Poids max / action :</span>
            <select
              className={styles.select}
              value={maxSinglePct}
              onChange={e => setMaxSinglePct(Number(e.target.value))}
            >
              {[12, 15, 18, 25, 35].map(p => (
                <option key={p} value={p}>
                  {p} % max
                </option>
              ))}
            </select>
          </label>

          <label className={styles.btn}>
            <input
              type="checkbox"
              checked={peaOnly}
              onChange={e => {
                setPeaOnly(e.target.checked);
                setActiveTemplateId("custom");
              }}
            />
            <span>Éligibles PEA uniquement</span>
          </label>

          <label className={styles.btn}>
            <input
              type="checkbox"
              checked={excludeHeld}
              onChange={e => {
                setExcludeHeld(e.target.checked);
                setActiveTemplateId("custom");
              }}
            />
            <span>Exclure mes titres déjà détenus</span>
          </label>
        </div>

        {/* 2. Double panneau : % par Domaine | % par Zone + Critères */}
        {catalog && (
          <div className={styles.twoCols}>
            {/* Panneau gauche : Domaines % */}
            <div className={styles.subPanel}>
              <div className={styles.headRow}>
                <strong style={{ fontSize: 12.5 }}>1. Répartition cible par Domaine (%)</strong>
                <div style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
                  <span className={styles.sumBadge}>
                    Somme : {sectorSum} %{Math.abs(sectorSum - 100) > 0.5 && sectorSum > 0 ? " → norm. 100 %" : ""}
                  </span>
                  <button
                    type="button"
                    className={`${styles.btn} ${styles.btnCompact}`}
                    onClick={() => setSectorWeights(prev => rebalancePercentageMap(prev))}
                  >
                    Total = 100 %
                  </button>
                  <button
                    type="button"
                    className={`${styles.btn} ${styles.btnCompact}`}
                    onClick={() => {
                      const z: Record<string, number> = {};
                      for (const s of catalog.sectors) z[s.id] = 0;
                      setSectorWeights(z);
                      setActiveTemplateId("custom");
                    }}
                  >
                    Réinitialiser
                  </button>
                </div>
              </div>

              <div className={styles.allocList}>
                {catalog.sectors.map(sec => {
                  const val = sectorWeights[sec.id] ?? 0;
                  return (
                    <div key={sec.id} className={styles.allocRow}>
                      <div className={styles.allocLabel}>
                        <span>{sec.label}</span>
                        <span className={styles.countBadge}>({sec.available_count})</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={60}
                        step={1}
                        className={styles.slider}
                        aria-label={`Pourcentage ${sec.label}`}
                        value={Math.min(60, val)}
                        onChange={e => {
                          const v = Number(e.target.value);
                          setSectorWeights(prev => ({ ...prev, [sec.id]: v }));
                          setActiveTemplateId("custom");
                        }}
                      />
                      <div style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                        <input
                          type="text"
                          inputMode="decimal"
                          className={`${styles.input} ${styles.pctInput}`}
                          aria-label={`Saisie % ${sec.label}`}
                          value={val}
                          onChange={e => {
                            const parsed = parseFrenchNumber(e.target.value);
                            setSectorWeights(prev => ({
                              ...prev,
                              [sec.id]: parsed != null && parsed >= 0 ? Math.min(100, parsed) : 0,
                            }));
                            setActiveTemplateId("custom");
                          }}
                        />
                        <span className={styles.subtitle}>%</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Panneau droit : Zones géographiques % + Critères évolutifs */}
            <div style={{ display: "flex", flexDirection: "column", gap: 12, minWidth: 0 }}>
              <div className={styles.subPanel}>
                <div className={styles.headRow}>
                  <strong style={{ fontSize: 12.5 }}>2. Répartition par Zone Géographique (%)</strong>
                  <div style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
                    <span className={styles.sumBadge}>
                      Somme : {zoneSum} %{Math.abs(zoneSum - 100) > 0.5 && zoneSum > 0 ? " → norm. 100 %" : ""}
                    </span>
                    <button
                      type="button"
                      className={`${styles.btn} ${styles.btnCompact}`}
                      onClick={() => setZoneWeights(prev => rebalancePercentageMap(prev))}
                    >
                      Total = 100 %
                    </button>
                  </div>
                </div>

                <div className={styles.allocList}>
                  {catalog.zones.map(z => {
                    const val = zoneWeights[z.id] ?? 0;
                    return (
                      <div key={z.id} className={styles.allocRow}>
                        <div className={styles.allocLabel}>
                          <span>{z.label}</span>
                          <span className={styles.countBadge}>({z.available_count})</span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={100}
                          step={5}
                          className={styles.slider}
                          aria-label={`Pourcentage ${z.label}`}
                          value={Math.min(100, val)}
                          onChange={e => {
                            const v = Number(e.target.value);
                            setZoneWeights(prev => ({ ...prev, [z.id]: v }));
                            setActiveTemplateId("custom");
                          }}
                        />
                        <div style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                          <input
                            type="text"
                            inputMode="decimal"
                            className={`${styles.input} ${styles.pctInput}`}
                            aria-label={`Saisie % ${z.label}`}
                            value={val}
                            onChange={e => {
                              const parsed = parseFrenchNumber(e.target.value);
                              setZoneWeights(prev => ({
                                ...prev,
                                [z.id]: parsed != null && parsed >= 0 ? Math.min(100, parsed) : 0,
                              }));
                              setActiveTemplateId("custom");
                            }}
                          />
                          <span className={styles.subtitle}>%</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className={styles.subPanel}>
                <div className={styles.headRow}>
                  <strong style={{ fontSize: 12.5 }}>
                    <Sliders size={13} style={{ marginRight: 5, verticalAlign: "middle" }} />
                    3. Critères Fondamentaux &amp; Qualitatifs (pondérés)
                  </strong>
                  <span className={styles.subtitle}>Off · 1× Utile · 2× Fort · 3× Prioritaire</span>
                </div>

                {catalog.criteria_categories.map(cat => {
                  const catItems = catalog.criteria.filter(c => c.category === cat.id);
                  if (catItems.length === 0) return null;
                  return (
                    <div key={cat.id}>
                      <div className={styles.criteriaCatTitle}>{cat.label}</div>
                      <div className={styles.criteriaList}>
                        {catItems.map(crit => {
                          const w = criteriaWeights[crit.id] ?? 0;
                          return (
                            <div
                              key={crit.id}
                              className={`${styles.criterionRow} ${w > 0 ? styles.criterionRowActive : ""}`}
                            >
                              <div className={styles.criterionInfo}>
                                <span className={styles.criterionTitle}>{crit.label}</span>
                                <span className={styles.subtitle}>{crit.description}</span>
                              </div>
                              <div className={styles.weightGroup} role="group" aria-label={`Poids ${crit.label}`}>
                                {[
                                  { v: 0, lbl: "Off" },
                                  { v: 1, lbl: "1×" },
                                  { v: 2, lbl: "2×" },
                                  { v: 3, lbl: "3×" },
                                ].map(opt => (
                                  <button
                                    key={opt.v}
                                    type="button"
                                    className={`${styles.weightBtn} ${w === opt.v ? styles.weightBtnActive : ""}`}
                                    onClick={() => {
                                      setCriteriaWeights(prev => ({ ...prev, [crit.id]: opt.v }));
                                      setActiveTemplateId("custom");
                                    }}
                                  >
                                    {opt.lbl}
                                  </button>
                                ))}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>

      {error && (
        <div className={styles.errorBox} role="alert">
          {error}
        </div>
      )}
      {infoMsg && <div className={styles.applyBar}>{infoMsg}</div>}

      {/* 3. Portefeuille Généré, Comparaison Cible vs Obtenu & Création 1-clic */}
      {generated && (
        <div className={styles.card}>
          <div className={styles.headRow}>
            <h3 className={styles.title}>
              <Sparkles size={15} />
              Portefeuille Généré ({generated.summary.lines_count} lignes · {generated.summary.distinct_sectors} domaines ·{" "}
              {generated.summary.distinct_zones} zones)
            </h3>
          </div>

          {generated.warnings.map((wMsg, idx) => (
            <div key={idx} className={styles.warnBox}>
              {wMsg}
            </div>
          ))}

          <div className={styles.kpiGrid}>
            <div className={styles.kpiBox}>
              <span className={styles.kpiLabel}>Capital Alloué</span>
              <span className={styles.kpiVal}>{fmtEur(generated.summary.total_capital_eur)}</span>
              <span className={styles.kpiSub}>
                {generated.summary.lines_count} actions sélectionnées
              </span>
            </div>

            <div className={styles.kpiBox}>
              <span className={styles.kpiLabel}>Dividendes Estimés</span>
              <span className={`${styles.kpiVal} ${styles.posText}`}>
                {fmtEur(generated.summary.annual_dividend_eur)}/an
              </span>
              <span className={styles.kpiSub}>
                {fmtEur(generated.summary.monthly_dividend_eur, 1)}/mois · Rdt {generated.summary.dividend_yield_pct.toFixed(2)} %
              </span>
            </div>

            <div className={styles.kpiBox}>
              <span className={styles.kpiLabel}>PER Moyen Harmonique</span>
              <span className={styles.kpiVal}>
                {generated.summary.weighted_pe != null ? `${generated.summary.weighted_pe.toFixed(1)}×` : "—"}
              </span>
              <span className={styles.kpiSub}>Multiple bénéficiaire pondéré</span>
            </div>

            <div className={styles.kpiBox}>
              <span className={styles.kpiLabel}>MOAT &amp; Décote VI Moyenne</span>
              <span className={styles.kpiVal}>
                ROIC {generated.summary.weighted_roic_pct != null ? `${generated.summary.weighted_roic_pct.toFixed(1)} %` : "—"}
              </span>
              <span className={styles.kpiSub}>
                Décote VI :{" "}
                {generated.summary.weighted_mos_pct != null
                  ? `${generated.summary.weighted_mos_pct >= 0 ? "+" : ""}${generated.summary.weighted_mos_pct.toFixed(1)} %`
                  : "—"}
              </span>
            </div>

            <div className={styles.kpiBox}>
              <span className={styles.kpiLabel}>Score Multicritère</span>
              <span className={styles.kpiVal}>{generated.summary.avg_composite_score.toFixed(1)} / 100</span>
              <span className={styles.kpiSub}>Adéquation moyenne aux critères</span>
            </div>
          </div>

          {/* Cible vs Obtenu */}
          <div className={styles.twoCols}>
            <div className={styles.subPanel}>
              <strong style={{ fontSize: 12 }}>Respect des % par Domaine (Cible → Obtenu)</strong>
              {generated.sector_comparison.map(sc => (
                <div key={sc.id} className={styles.compRow}>
                  <div className={styles.compHead}>
                    <span>{sc.label}</span>
                    <span>
                      Cible {sc.target_pct.toFixed(1)} % → <strong>{sc.achieved_pct.toFixed(1)} %</strong>
                    </span>
                  </div>
                  <div className={styles.compTrack}>
                    <div className={styles.compFill} style={{ width: `${Math.min(100, sc.achieved_pct)}%` }} />
                  </div>
                </div>
              ))}
            </div>

            <div className={styles.subPanel}>
              <strong style={{ fontSize: 12 }}>Respect des % par Zone Géographique (Cible → Obtenu)</strong>
              {generated.zone_comparison.map(zc => (
                <div key={zc.id} className={styles.compRow}>
                  <div className={styles.compHead}>
                    <span>{zc.label}</span>
                    <span>
                      Cible {zc.target_pct.toFixed(1)} % → <strong>{zc.achieved_pct.toFixed(1)} %</strong>
                    </span>
                  </div>
                  <div className={styles.compTrack}>
                    <div className={styles.compFill} style={{ width: `${Math.min(100, zc.achieved_pct)}%` }} />
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Tableau des actions générées */}
          <FinanceInteractiveDataTable<PortfolioBuilderLine>
            tableId="portfolio-builder-generated"
            rows={generated.lines.filter(ln => customAmounts[ln.symbol] !== undefined)}
            rowId={ln => ln.symbol}
            defaultSortCol="amount_eur"
            defaultSortDir="desc"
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
                    <div>
                      <strong>{ln.symbol}</strong>{" "}
                      {ln.pea_eligible && <span className={styles.peaBadge}>PEA</span>}
                    </div>
                    <div className={styles.subtitle}>{ln.name}</div>
                  </>
                ),
              },
              {
                id: "sector",
                label: "Domaine",
                termId: "sector_domain",
                sortValue: ln => ln.sector_label,
                renderCell: ln => ln.sector_label,
              },
              {
                id: "zone",
                label: "Zone & Pays",
                termId: "zone_country",
                sortValue: ln => ln.country || ln.zone_label,
                renderCell: ln => (
                  <>
                    <div>{ln.country || ln.zone_label}</div>
                    <div className={styles.subtitle}>{ln.zone_label}</div>
                  </>
                ),
              },
              {
                id: "match_badges",
                label: "Atouts Critères",
                termId: "match_badges",
                sortable: false,
                renderCell: ln => (
                  <div className={styles.badgeWrap}>
                    {ln.match_badges.map(b => (
                      <span key={b} className={styles.miniBadge}>
                        {b}
                      </span>
                    ))}
                  </div>
                ),
              },
              {
                id: "composite_score",
                label: "Score",
                termId: "composite_score",
                align: "right",
                thClassName: styles.numCol,
                tdClassName: styles.numCol,
                sortValue: ln => ln.composite_score,
                renderCell: ln => (
                  <>
                    <strong>{ln.composite_score.toFixed(0)}</strong>/100
                  </>
                ),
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
                id: "roic_pct",
                label: "ROIC",
                termId: "roic_pct",
                align: "right",
                thClassName: styles.numCol,
                tdClassName: styles.numCol,
                sortValue: ln => ln.roic_pct,
                renderCell: ln => (ln.roic_pct != null ? `${ln.roic_pct.toFixed(1)} %` : "—"),
              },
              {
                id: "dividend_yield_pct",
                label: "Rdt Div.",
                termId: "dividend_yield_pct",
                align: "right",
                thClassName: styles.numCol,
                tdClassName: styles.numCol,
                sortValue: ln => ln.dividend_yield_pct,
                renderCell: ln => `${ln.dividend_yield_pct.toFixed(2)} %`,
              },
              {
                id: "weight_pct",
                label: "Poids",
                termId: "col_weight_pct",
                align: "right",
                thClassName: styles.numCol,
                tdClassName: styles.numCol,
                sortValue: ln => ln.weight_pct,
                renderCell: ln => `${ln.weight_pct.toFixed(1)} %`,
              },
              {
                id: "amount_eur",
                label: "Montant (€)",
                termId: "amount_eur",
                align: "right",
                thClassName: styles.numCol,
                tdClassName: styles.numCol,
                sortValue: ln => parseFrenchNumber(customAmounts[ln.symbol] ?? "") ?? 0,
                renderCell: ln => (
                  <input
                    type="text"
                    inputMode="decimal"
                    className={`${styles.input} ${styles.amountInput}`}
                    aria-label={`Montant ${ln.symbol}`}
                    value={customAmounts[ln.symbol] ?? ""}
                    onChange={e => setCustomAmounts(prev => ({ ...prev, [ln.symbol]: e.target.value }))}
                  />
                ),
              },
              {
                id: "estimated_shares",
                label: "Actions est.",
                termId: "col_qty",
                align: "right",
                thClassName: styles.numCol,
                tdClassName: styles.numCol,
                sortValue: ln => {
                  const amtVal = parseFrenchNumber(customAmounts[ln.symbol] ?? "") ?? 0;
                  return ln.price_eur > 0 ? amtVal / ln.price_eur : 0;
                },
                renderCell: ln => {
                  const amtVal = parseFrenchNumber(customAmounts[ln.symbol] ?? "") ?? 0;
                  const estSh = ln.price_eur > 0 ? amtVal / ln.price_eur : 0;
                  return estSh > 0 ? estSh.toFixed(2) : "—";
                },
              },
              {
                id: "dossier",
                label: "Dossier",
                termId: "col_actions",
                sortable: false,
                renderCell: ln => (
                  <div style={{ display: "inline-flex", gap: 4 }}>
                    <button
                      type="button"
                      className={`${styles.btn} ${styles.btnCompact}`}
                      title="Fondamentaux"
                      aria-label={`Fondamentaux de ${ln.symbol}`}
                      onClick={() => void onOpenStock(ln.eod_ticker || ln.symbol, ln.name, "fundamentals")}
                    >
                      <FileText size={12} />
                    </button>
                    <button
                      type="button"
                      className={`${styles.btn} ${styles.btnCompact}`}
                      title="Graphique"
                      aria-label={`Graphique de ${ln.symbol}`}
                      onClick={() => void onOpenStock(ln.eod_ticker || ln.symbol, ln.name, "chart_tech")}
                    >
                      <LineChart size={12} />
                    </button>
                    <button
                      type="button"
                      className={`${styles.btn} ${styles.btnCompact}`}
                      title="Retirer cette ligne"
                      aria-label={`Retirer ${ln.symbol}`}
                      onClick={() => handleRemoveLine(ln.symbol)}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                ),
              },
            ]}
          />

          {/* Barre de création / matérialisation 1-clic */}
          <div className={styles.applyBar}>
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
              <FolderPlus size={16} />
              <select
                className={styles.select}
                value={applyMode}
                onChange={e => setApplyMode(e.target.value as "new_pocket" | "existing_pockets")}
              >
                <option value="new_pocket">Créer une nouvelle poche avec ce portefeuille</option>
                <option value="existing_pockets">Injecter dans mes poches existantes (PEA / CTO auto)</option>
              </select>

              {applyMode === "new_pocket" && (
                <>
                  <input
                    type="text"
                    className={styles.input}
                    style={{ width: 220 }}
                    placeholder="Nom de la nouvelle poche…"
                    value={newPocketName}
                    onChange={e => setNewPocketName(e.target.value)}
                  />
                  <select
                    className={styles.select}
                    value={peaOnly ? "pea" : newPocketType}
                    disabled={peaOnly}
                    onChange={e => setNewPocketType(e.target.value as PortfolioAccountType)}
                  >
                    {(["cto", "pea", "av", "per"] as PortfolioAccountType[]).map(t => (
                      <option key={t} value={t}>
                        {ACCOUNT_TYPE_LABELS[t]}
                      </option>
                    ))}
                  </select>
                </>
              )}
            </div>

            <button
              type="button"
              className={`${styles.btn} ${styles.btnPrimary}`}
              disabled={applying}
              onClick={() => void handleMaterializePortfolio()}
            >
              {applying ? <LoaderCircle size={14} className={styles.spin} /> : <Check size={14} />}
              {applying
                ? "Création…"
                : applyMode === "new_pocket"
                  ? "Créer cette poche de portefeuille"
                  : "Injecter dans mon portefeuille"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
