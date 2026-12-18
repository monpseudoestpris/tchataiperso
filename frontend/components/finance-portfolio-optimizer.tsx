"use client";

import {
  Activity,
  Copy,
  GitBranch,
  LoaderCircle,
  Play,
  Plus,
  Scale,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";

import { FinanceHelpBanner } from "@/components/finance-help-banner";
import {
  FinanceInteractiveDataTable,
  type FinanceInteractiveCol,
} from "@/components/finance-reorderable-th";
import {
  formatRebalancingCsv,
  optimizePortfolio,
  type BlackLittermanViewInput,
  type OptimizationMethodResult,
  type PortfolioHoldingRow,
  type PortfolioOptimizeResponse,
  type RebalancingLine,
} from "@/lib/finance-portfolio-api";

import styles from "./finance-portfolio-optimizer.module.css";

const METHOD_COLORS: Record<OptimizationMethodResult["id"], string> = {
  current: "#64748b",
  markowitz: "#2563eb",
  black_litterman: "#7c3aed",
  kelly: "#d97706",
  gmv: "#059669",
  risk_parity: "#0891b2",
  hrp: "#e11d48",
};

type FinancePortfolioOptimizerProps = {
  portfolioId: string;
  holdings: PortfolioHoldingRow[];
};

function corrCellBg(val: number): string {
  const clamped = Math.max(-1, Math.min(1, val));
  if (clamped >= 0) {
    const pct = Math.round(clamped * 34);
    return `color-mix(in srgb, var(--danger, #dc2626) ${pct}%, var(--bg-surface))`;
  }
  const pct = Math.round(Math.abs(clamped) * 34);
  return `color-mix(in srgb, var(--success, #16a34a) ${pct}%, var(--bg-surface))`;
}

export function FinancePortfolioOptimizer({
  portfolioId,
  holdings,
}: FinancePortfolioOptimizerProps) {
  const uniqueSymbols = useMemo(
    () => Array.from(new Set(holdings.map(h => h.symbol).filter(Boolean))).sort(),
    [holdings],
  );

  const [lookback, setLookback] = useState<"1y" | "2y" | "3y" | "5y">("3y");
  const [riskFree, setRiskFree] = useState<string>("3.0");
  const [minWeight, setMinWeight] = useState<string>("0");
  const [maxWeight, setMaxWeight] = useState<string>("35");
  const [kellyFraction, setKellyFraction] = useState<string>("0.5");
  const [kellyNormalize, setKellyNormalize] = useState<boolean>(false);
  const [useLedoitWolf, setUseLedoitWolf] = useState<boolean>(true);
  const [hrpLinkage, setHrpLinkage] = useState<"single" | "ward">("single");

  // Convictions Black-Litterman
  const [views, setViews] = useState<BlackLittermanViewInput[]>([]);
  const [viewKind, setViewKind] = useState<"absolute" | "relative">("relative");
  const [viewAsset, setViewAsset] = useState<string>("");
  const [viewCompare, setViewCompare] = useState<string>("");
  const [viewReturn, setViewReturn] = useState<string>("3.0");
  const [viewConf, setViewConf] = useState<string>("65");

  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PortfolioOptimizeResponse | null>(null);
  const [selectedMethodId, setSelectedMethodId] = useState<OptimizationMethodResult["id"]>("hrp");
  const [copiedCsv, setCopiedCsv] = useState<boolean>(false);

  const effectiveViewAsset = viewAsset && uniqueSymbols.includes(viewAsset) ? viewAsset : uniqueSymbols[0] || "";
  const effectiveViewCompare =
    viewCompare && uniqueSymbols.includes(viewCompare) && viewCompare !== effectiveViewAsset
      ? viewCompare
      : uniqueSymbols.find(s => s !== effectiveViewAsset) || "";

  function handleAddView() {
    if (!effectiveViewAsset) return;
    const expVal = parseFloat(viewReturn.replace(",", "."));
    const confVal = parseFloat(viewConf.replace(",", "."));
    if (!Number.isFinite(expVal)) return;
    const clampedConf = Math.max(0.05, Math.min(0.99, (Number.isFinite(confVal) ? confVal : 60) / 100));
    const next: BlackLittermanViewInput = {
      kind: viewKind,
      asset: effectiveViewAsset,
      compare_asset: viewKind === "relative" ? effectiveViewCompare : undefined,
      expected_return_pct: expVal,
      confidence: clampedConf,
    };
    setViews(prev => [...prev, next]);
  }

  async function handleRunOptimization() {
    setLoading(true);
    setError(null);
    setCopiedCsv(false);
    try {
      const res = await optimizePortfolio({
        portfolio_id: portfolioId,
        lookback,
        risk_free_rate_pct: parseFloat(riskFree.replace(",", ".")) || 3.0,
        use_ledoit_wolf: useLedoitWolf,
        min_weight_pct: Math.max(0, parseFloat(minWeight.replace(",", ".")) || 0),
        max_weight_pct: Math.min(100, Math.max(10, parseFloat(maxWeight.replace(",", ".")) || 100)),
        kelly_fraction: Math.min(1, Math.max(0.1, parseFloat(kellyFraction) || 0.5)),
        kelly_normalize: kellyNormalize,
        bl_views: views,
        hrp_linkage: hrpLinkage,
      });
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur lors de l'optimisation du portefeuille.");
    } finally {
      setLoading(false);
    }
  }

  const selectedMethod = useMemo(() => {
    if (!result) return null;
    return result.methods.find(m => m.id === selectedMethodId) || result.methods[1] || result.methods[0] || null;
  }, [result, selectedMethodId]);

  const frontierGeometry = useMemo(() => {
    if (!result) return null;
    const allPts = [
      ...result.efficient_frontier.map(p => ({ x: p.volatility_pct, y: p.return_pct })),
      ...result.methods.map(m => ({ x: m.volatility_pct, y: m.expected_return_pct })),
    ];
    if (allPts.length === 0) return null;
    const minX = Math.max(0, Math.min(...allPts.map(p => p.x)) - 2);
    const maxX = Math.max(...allPts.map(p => p.x)) + 2;
    const minY = Math.min(...allPts.map(p => p.y)) - 2;
    const maxY = Math.max(...allPts.map(p => p.y)) + 2;
    const w = 520;
    const h = 250;
    const padL = 44;
    const padR = 16;
    const padT = 16;
    const padB = 34;
    const sx = (v: number) => padL + ((v - minX) / Math.max(maxX - minX, 0.1)) * (w - padL - padR);
    const sy = (v: number) => h - padB - ((v - minY) / Math.max(maxY - minY, 0.1)) * (h - padT - padB);
    const linePath = result.efficient_frontier
      .map((p, idx) => `${idx === 0 ? "M" : "L"} ${sx(p.volatility_pct).toFixed(1)} ${sy(p.return_pct).toFixed(1)}`)
      .join(" ");
    return { w, h, padL, padR, padT, padB, minX, maxX, minY, maxY, sx, sy, linePath };
  }, [result]);

  async function handleCopyCsv() {
    if (!selectedMethod) return;
    try {
      const csv = formatRebalancingCsv(selectedMethod.label, selectedMethod.rebalancing);
      await navigator.clipboard.writeText(csv);
      setCopiedCsv(true);
    } catch {
      /* ignore clipboard denied */
    }
  }

  return (
    <div className={styles.root}>
      {/* Paramètres & Lancement */}
      <div className={styles.card}>
        <div className={styles.cardHead}>
          <div>
            <h3 className={styles.title}>
              <Scale size={16} />
              Optimisation Quantitative du Portefeuille (6 Méthodes)
            </h3>
            <p className={styles.subtitle}>
              Comparez Markowitz, Black-Litterman, Critère de Kelly, Minimum Variance (GMV), Parité de Risque (ERC) et Hierarchical Risk Parity (HRP).
            </p>
          </div>
          <button
            type="button"
            className={`${styles.btn} ${styles.btnPrimary}`}
            disabled={loading || uniqueSymbols.length < 2}
            onClick={() => void handleRunOptimization()}
          >
            {loading ? <LoaderCircle size={14} className={styles.spin} /> : <Play size={14} />}
            {loading ? "Calcul en cours…" : "Lancer les 6 optimisations"}
          </button>
        </div>

        <FinanceHelpBanner
          storageId="portfolio_optimizer"
          title="Comprendre les 6 méthodes d'optimisation quantitative"
          summary="Quelle méthode choisir entre Markowitz, Black-Litterman, Kelly, GMV, Risk Parity et HRP ?"
          points={[
            {
              label: "HRP (Recommandé)",
              text: "Regroupe les titres corrélés en arbre hiérarchique : la plus robuste hors échantillon pour 8+ lignes.",
              termKey: "hrp_clustering",
            },
            {
              label: "Risk Parity (ERC) & GMV",
              text: "ERC égalise la contribution au risque de chaque titre ; GMV minimise la volatilité totale.",
              termKey: "erc_risk_parity",
            },
            {
              label: "Markowitz & Black-Litterman",
              text: "Markowitz maximise le Sharpe passé (sensible au bruit) ; Black-Litterman y injecte vos vues personnelles.",
              termKey: "black_litterman",
            },
            {
              label: "Critère de Kelly",
              text: "Maximise la croissance géométrique : préférez Quarter (0,25×) ou Half Kelly (0,5×) pour limiter les drawdowns.",
              termKey: "kelly_criterion",
            },
          ]}
        />

        {uniqueSymbols.length < 2 && (
          <div
            style={{
              padding: "9px 12px",
              borderRadius: 8,
              fontSize: "0.82rem",
              marginBottom: 10,
              background: "var(--bg-subtle, var(--muted))",
              border: "1px solid var(--border-subtle, var(--border))",
            }}
          >
            Ajoutez au moins <strong>2 titres distincts</strong> avec historique de cours dans la poche sélectionnée pour
            calculer la matrice de corrélation et lancer les 6 optimisations.
          </div>
        )}

        <div className={styles.paramsGrid}>
          <label className={styles.field}>
            <span className={styles.label}>Historique</span>
            <select
              className={styles.select}
              value={lookback}
              onChange={e => setLookback(e.target.value as "1y" | "2y" | "3y" | "5y")}
            >
              <option value="1y">1 an</option>
              <option value="2y">2 ans</option>
              <option value="3y">3 ans</option>
              <option value="5y">5 ans</option>
            </select>
          </label>

          <label className={styles.field}>
            <span className={styles.label}>Taux sans risque (%)</span>
            <input
              type="text"
              className={`${styles.input} ${styles.inputSmall}`}
              value={riskFree}
              onChange={e => setRiskFree(e.target.value)}
            />
          </label>

          <label className={styles.field}>
            <span className={styles.label}>Poids min. (%)</span>
            <input
              type="text"
              className={`${styles.input} ${styles.inputSmall}`}
              value={minWeight}
              onChange={e => setMinWeight(e.target.value)}
            />
          </label>

          <label className={styles.field}>
            <span className={styles.label}>Poids max. (%)</span>
            <input
              type="text"
              className={`${styles.input} ${styles.inputSmall}`}
              value={maxWeight}
              onChange={e => setMaxWeight(e.target.value)}
            />
          </label>

          <label className={styles.field}>
            <span className={styles.label}>Fraction de Kelly</span>
            <select
              className={styles.select}
              value={kellyFraction}
              onChange={e => setKellyFraction(e.target.value)}
            >
              <option value="0.25">0,25× (Quarter-Kelly)</option>
              <option value="0.5">0,50× (Half-Kelly)</option>
              <option value="0.75">0,75×</option>
              <option value="1.0">1,00× (Full Kelly)</option>
            </select>
          </label>

          <label className={styles.field}>
            <span className={styles.label}>Clustering HRP</span>
            <select
              className={styles.select}
              value={hrpLinkage}
              onChange={e => setHrpLinkage(e.target.value as "single" | "ward")}
            >
              <option value="single">Single (López de Prado)</option>
              <option value="ward">Ward (clusters compacts)</option>
            </select>
          </label>

          <label className={styles.toggle}>
            <input
              type="checkbox"
              checked={useLedoitWolf}
              onChange={e => setUseLedoitWolf(e.target.checked)}
            />
            <span>Shrinkage Ledoit-Wolf</span>
          </label>

          <label className={styles.toggle}>
            <input
              type="checkbox"
              checked={kellyNormalize}
              onChange={e => setKellyNormalize(e.target.checked)}
            />
            <span>Kelly 100 % investi</span>
          </label>
        </div>

        {/* Convictions Black-Litterman */}
        {uniqueSymbols.length >= 2 && (
          <div className={styles.blSection}>
            <div className={styles.subtitle}>
              <strong>Convictions Black-Litterman (optionnel)</strong> : injectez vos vues absolues ou relatives avec un niveau de confiance.
            </div>
            <FinanceHelpBanner
          storageId="portfolio_optimizer"
          title="Comprendre les 6 méthodes d'optimisation quantitative"
          summary="Quelle méthode choisir entre Markowitz, Black-Litterman, Kelly, GMV, Risk Parity et HRP ?"
          points={[
            {
              label: "HRP (Recommandé)",
              text: "Regroupe les titres corrélés en arbre hiérarchique : la plus robuste hors échantillon pour 8+ lignes.",
              termKey: "hrp_clustering",
            },
            {
              label: "Risk Parity (ERC) & GMV",
              text: "ERC égalise la contribution au risque de chaque titre ; GMV minimise la volatilité totale.",
              termKey: "erc_risk_parity",
            },
            {
              label: "Markowitz & Black-Litterman",
              text: "Markowitz maximise le Sharpe passé (sensible au bruit) ; Black-Litterman y injecte vos vues personnelles.",
              termKey: "black_litterman",
            },
            {
              label: "Critère de Kelly",
              text: "Maximise la croissance géométrique : préférez Quarter (0,25×) ou Half Kelly (0,5×) pour limiter les drawdowns.",
              termKey: "kelly_criterion",
            },
          ]}
        />

        {uniqueSymbols.length < 2 && (
          <div
            style={{
              padding: "9px 12px",
              borderRadius: 8,
              fontSize: "0.82rem",
              marginBottom: 10,
              background: "var(--bg-subtle, var(--muted))",
              border: "1px solid var(--border-subtle, var(--border))",
            }}
          >
            Ajoutez au moins <strong>2 titres distincts</strong> avec historique de cours dans la poche sélectionnée pour
            calculer la matrice de corrélation et lancer les 6 optimisations.
          </div>
        )}

        <div className={styles.paramsGrid}>
              <label className={styles.field}>
                <span className={styles.label}>Type de vue</span>
                <select
                  className={styles.select}
                  value={viewKind}
                  onChange={e => setViewKind(e.target.value as "absolute" | "relative")}
                >
                  <option value="relative">Relative (A bat B de +X %)</option>
                  <option value="absolute">Absolue (A fera +X %/an)</option>
                </select>
              </label>

              <label className={styles.field}>
                <span className={styles.label}>Actif A</span>
                <select
                  className={styles.select}
                  value={effectiveViewAsset}
                  onChange={e => setViewAsset(e.target.value)}
                >
                  {uniqueSymbols.map(s => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </label>

              {viewKind === "relative" && (
                <label className={styles.field}>
                  <span className={styles.label}>vs Actif B</span>
                  <select
                    className={styles.select}
                    value={effectiveViewCompare}
                    onChange={e => setViewCompare(e.target.value)}
                  >
                    {uniqueSymbols
                      .filter(s => s !== effectiveViewAsset)
                      .map(s => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                  </select>
                </label>
              )}

              <label className={styles.field}>
                <span className={styles.label}>{viewKind === "relative" ? "Surperf. (%/an)" : "Rdt attendu (%)"}</span>
                <input
                  type="text"
                  className={`${styles.input} ${styles.inputSmall}`}
                  value={viewReturn}
                  onChange={e => setViewReturn(e.target.value)}
                />
              </label>

              <label className={styles.field}>
                <span className={styles.label}>Confiance (%)</span>
                <input
                  type="text"
                  className={`${styles.input} ${styles.inputSmall}`}
                  value={viewConf}
                  onChange={e => setViewConf(e.target.value)}
                />
              </label>

              <button type="button" className={styles.btn} onClick={handleAddView}>
                <Plus size={14} />
                Ajouter la vue
              </button>
            </div>

            {views.length > 0 && (
              <div className={styles.viewsList}>
                {views.map((v, idx) => (
                  <span key={`${v.asset}-${v.compare_asset || "abs"}-${idx}`} className={styles.viewChip}>
                    {v.kind === "relative"
                      ? `${v.asset} > ${v.compare_asset} (${v.expected_return_pct >= 0 ? "+" : ""}${v.expected_return_pct} %)`
                      : `${v.asset} = ${v.expected_return_pct >= 0 ? "+" : ""}${v.expected_return_pct} %`}{" "}
                    · conf. {Math.round(v.confidence * 100)} %
                    <button
                      type="button"
                      className={styles.chipClose}
                      aria-label="Retirer cette conviction"
                      onClick={() => setViews(prev => prev.filter((_, i) => i !== idx))}
                    >
                      <X size={12} />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {error && (
        <div className={styles.errorBox} role="alert">
          {error}
        </div>
      )}

      {result && result.excluded_assets.length > 0 && (
        <div className={styles.warnBox}>
          <strong>Actifs exclus du calcul</strong> ({result.excluded_assets.length}) :{" "}
          {result.excluded_assets.map(e => `${e.symbol} (${e.reason})`).join(" · ")}
        </div>
      )}

      {/* Comparateur des 6 Méthodes + Actuel */}
      {result && (
        <>
          <div className={styles.card}>
            <div className={styles.cardHead}>
              <h3 className={styles.title}>
                <Activity size={16} />
                Comparateur des 6 Méthodes ({result.observations} séances · {result.date_start} → {result.date_end})
              </h3>
              <span className={styles.subtitle}>Cliquez sur une ligne pour voir le plan de rééquilibrage en €</span>
            </div>
            <FinanceInteractiveDataTable<OptimizationMethodResult>
              tableId="portfolio-opt-methods"
              rows={result.methods}
              rowId={m => m.id}
              wrapClassName={styles.tableWrap}
              tableClassName={styles.table}
              rowClassName={m => `${styles.clickableRow} ${selectedMethod?.id === m.id ? styles.selectedRow : ""}`}
              onRowClick={m => setSelectedMethodId(m.id)}
              columns={[
                {
                  id: "label",
                  label: "Méthode",
                  termId: "opt_method",
                  sortValue: m => m.label,
                  renderCell: m => (
                    <span className={styles.legendDot}>
                      <span className={styles.dotSwatch} style={{ background: METHOD_COLORS[m.id] }} />
                      <strong>{m.label}</strong>
                    </span>
                  ),
                },
                {
                  id: "family",
                  label: "Famille",
                  termId: "opt_family",
                  sortValue: m => m.family,
                  renderCell: m => (
                    <span className={styles.familyBadge}>
                      {m.family === "return_risk"
                        ? "Rendement & Risque"
                        : m.family === "risk_only"
                          ? "Risque seul"
                          : "Référence"}
                    </span>
                  ),
                },
                {
                  id: "expected_return_pct",
                  label: "Rdt /an",
                  termId: "expected_return_pct",
                  align: "right",
                  thClassName: styles.numCol,
                  tdClassName: m => `${styles.numCol} ${m.expected_return_pct >= 0 ? styles.posText : styles.negText}`,
                  sortValue: m => m.expected_return_pct,
                  renderCell: m => `${m.expected_return_pct >= 0 ? "+" : ""}${m.expected_return_pct.toFixed(2)} %`,
                },
                {
                  id: "volatility_pct",
                  label: "Volatilité",
                  termId: "volatility_pct",
                  align: "right",
                  thClassName: styles.numCol,
                  tdClassName: styles.numCol,
                  sortValue: m => m.volatility_pct,
                  renderCell: m => `${m.volatility_pct.toFixed(2)} %`,
                },
                {
                  id: "sharpe",
                  label: "Sharpe",
                  termId: "sharpe",
                  align: "right",
                  thClassName: styles.numCol,
                  tdClassName: styles.numCol,
                  sortValue: m => m.sharpe,
                  renderCell: m => <strong>{m.sharpe.toFixed(2)}</strong>,
                },
                {
                  id: "max_drawdown_pct",
                  label: "Max DD",
                  termId: "max_drawdown_pct",
                  align: "right",
                  thClassName: styles.numCol,
                  tdClassName: `${styles.numCol} ${styles.negText}`,
                  sortValue: m => m.max_drawdown_pct,
                  renderCell: m => `${m.max_drawdown_pct.toFixed(1)} %`,
                },
                {
                  id: "dividend_yield_pct",
                  label: "Dividende",
                  termId: "dividend_yield_pct",
                  align: "right",
                  thClassName: styles.numCol,
                  tdClassName: styles.numCol,
                  sortValue: m => m.dividend_yield_pct,
                  renderCell: m => `${m.dividend_yield_pct.toFixed(2)} %`,
                },
                {
                  id: "effective_n",
                  label: "N eff.",
                  termId: "effective_n",
                  align: "right",
                  thClassName: styles.numCol,
                  tdClassName: styles.numCol,
                  sortValue: m => m.effective_n,
                  renderCell: m => m.effective_n.toFixed(1),
                },
                {
                  id: "cash_weight_pct",
                  label: "Cash",
                  termId: "cash_weight_pct",
                  align: "right",
                  thClassName: styles.numCol,
                  tdClassName: styles.numCol,
                  sortValue: m => m.cash_weight_pct,
                  renderCell: m => (m.cash_weight_pct > 0 ? `${m.cash_weight_pct.toFixed(1)} %` : "—"),
                },
              ]}
            />
          </div>

          {/* Frontière Efficiente + Heatmap Corrélation HRP */}
          <div className={styles.vizGrid}>
            {frontierGeometry && (
              <div className={styles.card}>
                <h3 className={styles.title}>Frontière Efficiente (Rendement / Volatilité)</h3>
                <div className={styles.svgWrap}>
                  <svg
                    viewBox={`0 0 ${frontierGeometry.w} ${frontierGeometry.h}`}
                    width="100%"
                    height="240"
                    role="img"
                    aria-label="Graphique de la frontière efficiente de Markowitz"
                  >
                    <line
                      x1={frontierGeometry.padL}
                      y1={frontierGeometry.h - frontierGeometry.padB}
                      x2={frontierGeometry.w - frontierGeometry.padR}
                      y2={frontierGeometry.h - frontierGeometry.padB}
                      stroke="var(--border-strong)"
                      strokeWidth="1"
                    />
                    <line
                      x1={frontierGeometry.padL}
                      y1={frontierGeometry.padT}
                      x2={frontierGeometry.padL}
                      y2={frontierGeometry.h - frontierGeometry.padB}
                      stroke="var(--border-strong)"
                      strokeWidth="1"
                    />
                    <path
                      d={frontierGeometry.linePath}
                      fill="none"
                      stroke="var(--accent-ink)"
                      strokeWidth="2.2"
                    />
                    {result.methods.map(m => {
                      const cx = frontierGeometry.sx(m.volatility_pct);
                      const cy = frontierGeometry.sy(m.expected_return_pct);
                      const active = selectedMethod?.id === m.id;
                      return (
                        <g key={m.id} onClick={() => setSelectedMethodId(m.id)} style={{ cursor: "pointer" }}>
                          <circle
                            cx={cx}
                            cy={cy}
                            r={active ? 7 : 5}
                            fill={METHOD_COLORS[m.id]}
                            stroke="var(--bg-surface)"
                            strokeWidth="2"
                          >
                            <title>
                              {m.label} — Rdt {m.expected_return_pct}% · Vol {m.volatility_pct}% · Sharpe {m.sharpe}
                            </title>
                          </circle>
                        </g>
                      );
                    })}
                    <text
                      x={frontierGeometry.w / 2}
                      y={frontierGeometry.h - 6}
                      textAnchor="middle"
                      fontSize="11"
                      fill="var(--ink-muted)"
                    >
                      Volatilité annualisée ({frontierGeometry.minX.toFixed(0)} % → {frontierGeometry.maxX.toFixed(0)} %)
                    </text>
                    <text
                      x={12}
                      y={frontierGeometry.h / 2}
                      textAnchor="middle"
                      fontSize="11"
                      fill="var(--ink-muted)"
                      transform={`rotate(-90 12 ${frontierGeometry.h / 2})`}
                    >
                      Rendement (%)
                    </text>
                  </svg>
                </div>
                <div className={styles.frontierLegend}>
                  {result.methods.map(m => (
                    <span key={m.id} className={styles.legendDot}>
                      <span className={styles.dotSwatch} style={{ background: METHOD_COLORS[m.id] }} />
                      {m.label}
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div className={styles.card}>
              <h3 className={styles.title}>
                <GitBranch size={15} />
                Matrice de Corrélation Quasi-Diagonalisée (HRP)
              </h3>
              <p className={styles.subtitle}>
                Les actifs fortement corrélés sont regroupés par blocs le long de la diagonale avant bissection récursive.
              </p>
              <div className={styles.tableWrap}>
                <table className={styles.heatmapTable}>
                  <thead>
                    <tr>
                      <th />
                      {result.hrp_correlation.symbols.map(s => (
                        <th key={s}>{s.split(".")[0]}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {result.hrp_correlation.symbols.map((rowSym, rIdx) => (
                      <tr key={rowSym}>
                        <th>{rowSym.split(".")[0]}</th>
                        {result.hrp_correlation.matrix[rIdx].map((val, cIdx) => (
                          <td key={`${rowSym}-${cIdx}`} style={{ background: corrCellBg(val) }}>
                            {val.toFixed(2)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Plan de Rééquilibrage concret en € */}
          {selectedMethod && (
            <div className={styles.card}>
              <div className={styles.cardHead}>
                <div>
                  <h3 className={styles.title}>
                    Plan de Rééquilibrage — {selectedMethod.label}
                  </h3>
                  <p className={styles.subtitle}>{selectedMethod.description}</p>
                </div>
                <button type="button" className={styles.btn} onClick={() => void handleCopyCsv()}>
                  <Copy size={13} />
                  {copiedCsv ? "CSV copié !" : "Copier CSV"}
                </button>
              </div>
              <FinanceInteractiveDataTable<RebalancingLine>
                tableId="portfolio-opt-rebalancing"
                rows={selectedMethod.rebalancing}
                rowId={ln => ln.symbol}
                defaultSortCol="target_weight_pct"
                defaultSortDir="desc"
                wrapClassName={styles.tableWrap}
                tableClassName={styles.table}
                columns={[
                  {
                    id: "symbol",
                    label: "Actif",
                    termId: "col_asset",
                    sortValue: ln => ln.symbol,
                    renderCell: ln => (
                      <>
                        <strong>{ln.symbol}</strong> <span className={styles.subtitle}>{ln.name}</span>
                      </>
                    ),
                  },
                  {
                    id: "current_weight_pct",
                    label: "Poids Actuel",
                    termId: "col_weight_pct",
                    align: "right",
                    thClassName: styles.numCol,
                    tdClassName: styles.numCol,
                    sortValue: ln => ln.current_weight_pct,
                    renderCell: ln => `${ln.current_weight_pct.toFixed(1)} %`,
                  },
                  {
                    id: "target_weight_pct",
                    label: "Poids Cible",
                    termId: "target_weight_pct",
                    align: "right",
                    thClassName: styles.numCol,
                    tdClassName: styles.numCol,
                    sortValue: ln => ln.target_weight_pct,
                    renderCell: ln => <strong>{ln.target_weight_pct.toFixed(1)} %</strong>,
                  },
                  {
                    id: "delta_weight_pct",
                    label: "Écart",
                    termId: "delta_weight_pct",
                    align: "right",
                    thClassName: styles.numCol,
                    tdClassName: ln =>
                      `${styles.numCol} ${
                        ln.delta_weight_pct > 0.2
                          ? styles.posText
                          : ln.delta_weight_pct < -0.2
                            ? styles.negText
                            : ""
                      }`,
                    sortValue: ln => ln.delta_weight_pct,
                    renderCell: ln => `${ln.delta_weight_pct >= 0 ? "+" : ""}${ln.delta_weight_pct.toFixed(1)} %`,
                  },
                  {
                    id: "delta_eur",
                    label: "Action (€)",
                    termId: "delta_eur",
                    align: "right",
                    thClassName: styles.numCol,
                    tdClassName: ln =>
                      `${styles.numCol} ${ln.delta_eur > 10 ? styles.posText : ln.delta_eur < -10 ? styles.negText : ""}`,
                    sortValue: ln => ln.delta_eur,
                    renderCell: ln =>
                      `${ln.delta_eur >= 0 ? "+" : ""}${ln.delta_eur.toLocaleString("fr-FR", { maximumFractionDigits: 0 })} €`,
                  },
                  {
                    id: "risk_contribution_pct",
                    label: "Contrib. Risque",
                    termId: "risk_contribution_pct",
                    align: "right",
                    thClassName: styles.numCol,
                    tdClassName: styles.numCol,
                    sortValue: ln => ln.risk_contribution_pct,
                    renderCell: ln => `${ln.risk_contribution_pct.toFixed(1)} %`,
                  },
                  ...(selectedMethod.id === "black_litterman"
                    ? ([
                        {
                          id: "bl_implied",
                          label: "Π Équilibre",
                          plainTitle: "Rendement d'équilibre implicite (Π)",
                          fallbackHelpSummary:
                            "Rendement annuel implicite du marché déduit par optimisation inverse (CAPM Black-Litterman) avant application de vos vues.",
                          align: "right",
                          thClassName: styles.numCol,
                          tdClassName: styles.numCol,
                          sortValue: ln => selectedMethod.implied_returns_pct?.[ln.symbol] ?? null,
                          renderCell: ln =>
                            selectedMethod.implied_returns_pct?.[ln.symbol] != null
                              ? `${selectedMethod.implied_returns_pct[ln.symbol].toFixed(2)} %`
                              : "—",
                        },
                        {
                          id: "bl_posterior",
                          label: "μ Postérieur",
                          plainTitle: "Rendement postérieur Black-Litterman (μ)",
                          fallbackHelpSummary:
                            "Espérance de rendement combinant l'équilibre de marché (Π) et vos vues personnelles pondérées par leur niveau de confiance.",
                          align: "right",
                          thClassName: styles.numCol,
                          tdClassName: styles.numCol,
                          sortValue: ln => selectedMethod.posterior_returns_pct?.[ln.symbol] ?? null,
                          renderCell: ln => (
                            <strong>
                              {selectedMethod.posterior_returns_pct?.[ln.symbol] != null
                                ? `${selectedMethod.posterior_returns_pct[ln.symbol].toFixed(2)} %`
                                : "—"}
                            </strong>
                          ),
                        },
                      ] satisfies Array<FinanceInteractiveCol<RebalancingLine>>)
                    : []),
                ]}
              />
            </div>
          )}
        </>
      )}
    </div>
  );
}
