"use client";

import {
  AlertTriangle,
  Calendar,
  Grid,
  ListChecks,
  MessageSquarePlus,
  PieChart,
  TrendingUp,
} from "lucide-react";
import { useState } from "react";

import { FinanceBacktestCharts } from "@/components/finance-backtest-charts";
import { PortfolioCompositionHistoryTab } from "@/components/finance-backtest-composition";
import {
  type BacktestRunResult,
  type BacktestSweepResult,
  formatRebalanceFreqLabel,
} from "@/lib/finance-backtest-api";

import styles from "./finance-backtest-panel.module.css";
import { OFFLINE_DISABLED_REASON, useOfflineMode } from "@/lib/offline-mode";

interface FinanceBacktestResultsProps {
  dark: boolean;
  strategyName: string;
  result: BacktestRunResult | null;
  sweepResult: BacktestSweepResult | null;
  onOpenStock?: (symbol: string) => void;
  onSendToChat?: () => void;
}

type ResultTab = "overview" | "composition" | "monthly" | "trades" | "sweep";

const MONTH_LABELS = ["Jan", "Fév", "Mar", "Avr", "Mai", "Juin", "Juil", "Aoû", "Sep", "Oct", "Nov", "Déc"];

function fmtSigned(val: number | null | undefined, suffix = "%"): string {
  if (val == null || !Number.isFinite(val)) return "—";
  return `${val >= 0 ? "+" : ""}${val.toFixed(2)}${suffix}`;
}

function monthCellBg(val: number | null | undefined): string {
  if (val == null || !Number.isFinite(val)) return "transparent";
  if (val > 0) {
    const alpha = Math.min(0.32, 0.06 + (Math.abs(val) / 15) * 0.24);
    return `rgba(16, 185, 129, ${alpha.toFixed(2)})`;
  }
  if (val < 0) {
    const alpha = Math.min(0.32, 0.06 + (Math.abs(val) / 15) * 0.24);
    return `rgba(239, 68, 68, ${alpha.toFixed(2)})`;
  }
  return "transparent";
}

export function FinanceBacktestResults({
  dark,
  strategyName,
  result,
  sweepResult,
  onOpenStock,
  onSendToChat,
}: FinanceBacktestResultsProps) {
  const [userTab, setUserTab] = useState<ResultTab>("overview");
  const [pinnedDate, setPinnedDate] = useState<string | null>(null);
  const { isOffline } = useOfflineMode();
  const activeTab: ResultTab = userTab === "sweep" && !sweepResult ? "overview" : userTab;

  if (!result && !sweepResult) return null;

  const s = result?.summary;
  const benchLabel = result?.benchmark_label || "Benchmark";

  return (
    <div className={styles.card}>
      <div className={styles.headerRow}>
        <div>
          <h4 className={styles.title}>{strategyName}</h4>
          {result && (
            <p className={styles.subtitle}>
              {result.universe_label} ({result.symbols_count} titre{result.symbols_count > 1 ? "s" : ""}) ·{" "}
              <code>{result.start_date}</code> → <code>{result.end_date}</code> ({result.bars_tested} séances) ·
              Fréquence{" "}
              <strong>
                {formatRebalanceFreqLabel(result.rebalance_freq || result.normalized_config.rebalance_freq)}
              </strong>{" "}
              · Frais {result.fees_bps} bps + Slippage {result.slippage_bps} bps
            </p>
          )}
        </div>

        <div className={styles.inlineRow}>
          <div className={styles.modeTabs} role="tablist" aria-label="Vues des résultats">
            {result && (
              <>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "overview"}
                  className={`${styles.modeTabBtn} ${activeTab === "overview" ? styles.modeTabBtnActive : ""}`}
                  onClick={() => setUserTab("overview")}
                >
                  <TrendingUp size={13} /> Courbes &amp; Critères
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "composition"}
                  className={`${styles.modeTabBtn} ${activeTab === "composition" ? styles.modeTabBtnActive : ""}`}
                  onClick={() => setUserTab("composition")}
                >
                  <PieChart size={13} /> Composition ({result.composition?.events.length ?? 0})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "monthly"}
                  className={`${styles.modeTabBtn} ${activeTab === "monthly" ? styles.modeTabBtnActive : ""}`}
                  onClick={() => setUserTab("monthly")}
                >
                  <Calendar size={13} /> Mensuel ({result.monthly_returns.length}A)
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "trades"}
                  className={`${styles.modeTabBtn} ${activeTab === "trades" ? styles.modeTabBtnActive : ""}`}
                  onClick={() => setUserTab("trades")}
                >
                  <ListChecks size={13} /> Trades ({result.trades.length})
                </button>
              </>
            )}
            {sweepResult && (
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "sweep"}
                className={`${styles.modeTabBtn} ${activeTab === "sweep" ? styles.modeTabBtnActive : ""}`}
                onClick={() => setUserTab("sweep")}
              >
                <Grid size={13} /> Heatmap 2D
              </button>
            )}
          </div>

          {result && onSendToChat && (
            <button
              type="button"
              className={styles.secondaryBtn}
              disabled={isOffline}
              title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
              onClick={onSendToChat}
            >
              <MessageSquarePlus size={13} /> Analyser dans le Tchat
            </button>
          )}
        </div>
      </div>

      {result?.survivorship_notice && (
        <div className={styles.noticeBanner}>
          <span className={styles.inlineRow}>
            <AlertTriangle size={14} />
            {result.survivorship_notice}
          </span>
        </div>
      )}

      {/* Ruban KPIs institutionnels */}
      {result && s && (
        <div className={styles.kpiStrip}>
          <div className={styles.kpiCard}>
            <span className={styles.kpiLabel}>Rendement Total</span>
            <span className={`${styles.kpiValue} ${s.total_return_pct >= 0 ? styles.posText : styles.negText}`}>
              {fmtSigned(s.total_return_pct)}
            </span>
            <span className={styles.kpiSub}>Capital final : {s.final_equity.toLocaleString("fr-FR")} €</span>
          </div>

          <div className={styles.kpiCard}>
            <span className={styles.kpiLabel}>CAGR Annualisé</span>
            <span className={`${styles.kpiValue} ${s.cagr_pct >= 0 ? styles.posText : styles.negText}`}>
              {fmtSigned(s.cagr_pct)}
            </span>
            <span className={styles.kpiSub}>
              {benchLabel} : {fmtSigned(s.benchmark_cagr_pct)}/an
            </span>
          </div>

          <div className={styles.kpiCard}>
            <span className={styles.kpiLabel}>Alpha &amp; Beta</span>
            <span className={`${styles.kpiValue} ${s.alpha_pct >= 0 ? styles.posText : styles.negText}`}>
              {fmtSigned(s.alpha_pct)}
            </span>
            <span className={styles.kpiSub}>Beta : {s.beta.toFixed(2)} · Vol : {s.volatility_pct.toFixed(1)}%</span>
          </div>

          <div className={styles.kpiCard}>
            <span className={styles.kpiLabel}>Ratio de Sharpe</span>
            <span className={styles.kpiValue}>{s.sharpe_ratio.toFixed(2)}</span>
            <span className={styles.kpiSub}>Sortino : {s.sortino_ratio.toFixed(2)}</span>
          </div>

          <div className={styles.kpiCard}>
            <span className={styles.kpiLabel}>Max Drawdown</span>
            <span className={`${styles.kpiValue} ${styles.negText}`}>
              -{s.max_drawdown_pct.toFixed(2)}%
            </span>
            <span className={styles.kpiSub}>Calmar : {s.calmar_ratio.toFixed(2)} · {s.max_drawdown_days} j max</span>
          </div>

          <div className={styles.kpiCard}>
            <span className={styles.kpiLabel}>Win Rate &amp; PF</span>
            <span className={styles.kpiValue}>{s.win_rate_pct.toFixed(1)}%</span>
            <span className={styles.kpiSub}>Profit Factor : {s.profit_factor.toFixed(2)}</span>
          </div>

          <div className={styles.kpiCard}>
            <span className={styles.kpiLabel}>Activité &amp; Frais</span>
            <span className={styles.kpiValue}>{s.total_trades}</span>
            <span className={styles.kpiSub}>Expos. {s.exposure_pct.toFixed(0)}% · Frais {s.total_fees.toFixed(0)}€</span>
          </div>
        </div>
      )}

      {/* Sous-onglet 1 : Pile de courbes synchronisées + Inspecteur live de composition */}
      {result && activeTab === "overview" && (
        <FinanceBacktestCharts
          dark={dark}
          result={result}
          externalPinnedDate={pinnedDate}
          onChangePinnedDate={setPinnedDate}
        />
      )}

      {/* Sous-onglet 1bis : Historique complet de la composition du portefeuille (+Entrées / -Sorties / Cash) */}
      {result && activeTab === "composition" && (
        <PortfolioCompositionHistoryTab
          composition={result.composition}
          maxConfigured={result.normalized_config.top_n}
          maxPositionsMode={result.normalized_config.max_positions_mode || "capped"}
          onOpenStock={onOpenStock}
          onJumpToDate={date => {
            setPinnedDate(date);
            setUserTab("overview");
          }}
        />
      )}

      {/* Sous-onglet 2 : Matrice Mensuelle & Annuelle */}
      {result && activeTab === "monthly" && (
        <div className={styles.tableScroll}>
          <table className={styles.dataTable}>
            <thead>
              <tr>
                <th>Année</th>
                {MONTH_LABELS.map(m => (
                  <th key={m}>{m}</th>
                ))}
                <th>Stratégie</th>
                <th>{benchLabel}</th>
              </tr>
            </thead>
            <tbody>
              {result.monthly_returns.map(row => (
                <tr key={row.year}>
                  <td>
                    <strong>{row.year}</strong>
                  </td>
                  {Array.from({ length: 12 }, (_, idx) => {
                    const mv = row.months[String(idx + 1)];
                    return (
                      <td key={idx} style={{ background: monthCellBg(mv) }}>
                        {mv == null ? "—" : `${mv >= 0 ? "+" : ""}${mv.toFixed(1)}%`}
                      </td>
                    );
                  })}
                  <td className={row.year_return_pct >= 0 ? styles.posText : styles.negText}>
                    <strong>{fmtSigned(row.year_return_pct)}</strong>
                  </td>
                  <td>{fmtSigned(row.benchmark_return_pct)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Sous-onglet 3 : Journal des Trades & Rebalancements */}
      {result && activeTab === "trades" && (
        <div className={styles.fieldGroup} style={{ gap: 12 }}>
          {result.rebalance_log.length > 0 && (
            <div className={styles.sectionBox}>
              <h5 className={styles.sectionTitle}>
                Derniers Rebalancements Point-in-Time ({result.rebalance_log.length})
              </h5>
              <div className={styles.tableScroll}>
                <table className={styles.dataTable}>
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Lignes</th>
                      <th>Exposition</th>
                      <th style={{ textAlign: "left" }}>Sélection Top N</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.rebalance_log.slice(-15).reverse().map(reb => (
                      <tr key={reb.date}>
                        <td>{reb.date}</td>
                        <td>{reb.selected_count}</td>
                        <td>{reb.exposure_pct.toFixed(1)}%</td>
                        <td style={{ textAlign: "left", whiteSpace: "normal" }}>
                          {reb.holdings.map(h => `${h.symbol} (${h.weight_pct.toFixed(0)}%)`).join(" · ") || "100% Cash"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className={styles.tableScroll}>
            <table className={styles.dataTable}>
              <thead>
                <tr>
                  <th>Titre</th>
                  <th>Entrée</th>
                  <th>Sortie</th>
                  <th>Prix Achat</th>
                  <th>Prix Vente</th>
                  <th>Perf.</th>
                  <th>PnL Net</th>
                  <th>Statut</th>
                </tr>
              </thead>
              <tbody>
                {result.trades.length === 0 ? (
                  <tr>
                    <td colSpan={8} style={{ textAlign: "center", padding: 18 }}>
                      <strong>Aucun trade enregistré sur cette période.</strong>
                      <div style={{ marginTop: 6, fontSize: "0.8rem", opacity: 0.8 }}>
                        Pistes : assouplissez une règle d&apos;entrée trop stricte, vérifiez que l&apos;univers choisi possède
                        des cours/fondamentaux chargés dans Données &amp; Sécurité, ou désactivez temporairement le filtre de régime de marché.
                      </div>
                    </td>
                  </tr>
                ) : (
                  result.trades.slice(0, 200).map((tr, idx) => (
                    <tr key={`${tr.symbol}-${tr.entry_date}-${idx}`}>
                      <td>
                        {onOpenStock ? (
                          <button
                            type="button"
                            className={styles.quickBtn}
                            onClick={() => onOpenStock(tr.symbol)}
                          >
                            {tr.symbol}
                          </button>
                        ) : (
                          <strong>{tr.symbol}</strong>
                        )}
                      </td>
                      <td>{tr.entry_date}</td>
                      <td>{tr.exit_date || "En cours"}</td>
                      <td>{tr.entry_price != null ? tr.entry_price.toFixed(2) : "—"}</td>
                      <td>{tr.exit_price != null ? tr.exit_price.toFixed(2) : "—"}</td>
                      <td className={(tr.return_pct ?? 0) >= 0 ? styles.posText : styles.negText}>
                        {fmtSigned(tr.return_pct)}
                      </td>
                      <td className={(tr.pnl ?? 0) >= 0 ? styles.posText : styles.negText}>
                        {tr.pnl != null ? `${tr.pnl >= 0 ? "+" : ""}${tr.pnl.toFixed(2)} €` : "—"}
                      </td>
                      <td>{tr.status === "Closed" ? "Clos" : "Ouvert"}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Sous-onglet 4 : Heatmap 2D (Sweep) */}
      {sweepResult && activeTab === "sweep" && (
        <div className={styles.fieldGroup} style={{ gap: 10 }}>
          {sweepResult.best_cell && (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div className={styles.metaPill}>
                Meilleur couple Sharpe : <strong>{sweepResult.param_x} = {sweepResult.best_cell.x}</strong> ×{" "}
                <strong>{sweepResult.param_y} = {sweepResult.best_cell.y}</strong> → Sharpe{" "}
                <strong>{sweepResult.best_cell.sharpe_ratio.toFixed(2)}</strong> (CAGR{" "}
                {fmtSigned(sweepResult.best_cell.cagr_pct)}, MaxDD -{sweepResult.best_cell.max_drawdown_pct.toFixed(1)}%)
              </div>
              <div
                style={{
                  padding: "8px 12px",
                  borderRadius: 8,
                  fontSize: "0.79rem",
                  background: "color-mix(in srgb, var(--warning, #d97706) 12%, transparent)",
                  border: "1px solid color-mix(in srgb, var(--warning, #d97706) 35%, transparent)",
                }}
              >
                <strong>Garde-fou anti-surapprentissage (Overfitting) :</strong> ne retenez pas un pic isolé entouré de
                cases faibles. Une stratégie robuste forme un <strong>plateau stable</strong> sur plusieurs couples voisins.
              </div>
            </div>
          )}
          <div className={styles.tableScroll}>
            <table className={styles.dataTable}>
              <thead>
                <tr>
                  <th>
                    {sweepResult.param_y} \ {sweepResult.param_x}
                  </th>
                  {sweepResult.values_x.map(vx => (
                    <th key={vx}>{vx}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sweepResult.values_y.map(vy => (
                  <tr key={vy}>
                    <td>
                      <strong>{vy}</strong>
                    </td>
                    {sweepResult.values_x.map(vx => {
                      const cell = sweepResult.cells.find(c => c.x === vx && c.y === vy);
                      if (!cell) return <td key={vx}>—</td>;
                      return (
                        <td key={vx} style={{ background: monthCellBg(cell.sharpe_ratio * 6) }}>
                          <div>
                            <strong>S: {cell.sharpe_ratio.toFixed(2)}</strong>
                          </div>
                          <div className={styles.kpiSub}>{fmtSigned(cell.cagr_pct)}/an</div>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
