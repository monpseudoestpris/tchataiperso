"use client";

import { ArrowDownRight, ArrowUpRight, Layers, Pin, PinOff, Search, Wallet } from "lucide-react";
import { useMemo, useState } from "react";

import type {
  BacktestAllocationMode,
  BacktestCompositionPayload,
  BacktestCompositionSnapshot,
  BacktestFieldCatalogItem,
  BacktestMaxPositionsMode,
  BacktestStrategyConfig,
  BacktestWeighting,
} from "@/lib/finance-backtest-api";

import styles from "./finance-backtest-panel.module.css";

function fmtSignedPct(val: number | null | undefined): string {
  if (val == null || !Number.isFinite(val)) return "—";
  return `${val >= 0 ? "+" : ""}${val.toFixed(1)}%`;
}

export function findNearestCompositionSnapshot(
  snapshots: BacktestCompositionSnapshot[],
  targetDate: string | null,
): BacktestCompositionSnapshot | null {
  if (snapshots.length === 0) return null;
  if (!targetDate) return snapshots[snapshots.length - 1];
  let lo = 0;
  let hi = snapshots.length - 1;
  let best = snapshots[hi];
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const cmp = snapshots[mid].date.localeCompare(targetDate);
    if (cmp === 0) return snapshots[mid];
    if (cmp < 0) {
      best = snapshots[mid];
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best || snapshots[0];
}

/** Contrôles unifiés de capacité (Max actions / Toutes éligibles), allocation Cash vs Réparti et tri de priorité. */
export function PortfolioSizingControls({
  strategy,
  allFields,
  onChangeStrategy,
}: {
  strategy: BacktestStrategyConfig;
  allFields: BacktestFieldCatalogItem[];
  onChangeStrategy: (next: BacktestStrategyConfig) => void;
}) {
  const isCapped = strategy.max_positions_mode !== "all_eligible";
  const isRedistribute = strategy.allocation_mode === "redistribute";

  return (
    <div className={styles.sectionBox}>
      <div className={styles.sectionHeader}>
        <h4 className={styles.sectionTitle}>
          <Layers size={14} /> Capacité du Portefeuille, Priorité &amp; Allocation Cash
        </h4>
        <span className={styles.subtitle}>
          {isCapped
            ? `Jusqu'à ${strategy.top_n} action${strategy.top_n > 1 ? "s" : ""} simultanée${strategy.top_n > 1 ? "s" : ""}`
            : "Prend toutes les actions validant les critères"}{" "}
          ·{" "}
          {isRedistribute
            ? `Capital réparti sur les éligibles${strategy.risk.max_position_pct ? ` (max ${strategy.risk.max_position_pct}%/ligne)` : ""}`
            : "Slots fixes 1 / Max (reste en Cash si moins d'éligibles)"}
        </span>
      </div>

      <div className={styles.gridFour}>
        <div className={styles.fieldGroup}>
          <label className={styles.fieldLabel}>Limite d&apos;actions simultanées</label>
          <div className={styles.inlineRow}>
            <select
              className={styles.select}
              style={{ width: isCapped ? "60%" : "100%" }}
              value={strategy.max_positions_mode}
              onChange={e =>
                onChangeStrategy({
                  ...strategy,
                  max_positions_mode: e.target.value as BacktestMaxPositionsMode,
                })
              }
              aria-label="Mode de limite du nombre d'actions"
            >
              <option value="capped">Plafonné (Max N)</option>
              <option value="all_eligible">Toutes les éligibles</option>
            </select>

            {isCapped && (
              <input
                type="number"
                min={1}
                max={200}
                className={styles.input}
                style={{ width: "36%" }}
                value={strategy.top_n}
                onChange={e => {
                  const n = Math.max(1, Math.min(200, Number(e.target.value) || 10));
                  onChangeStrategy({
                    ...strategy,
                    top_n: n,
                    keep_top_n: Math.max(n, strategy.keep_top_n),
                  });
                }}
                aria-label="Nombre maximum d'actions simultanées"
                title="Nombre maximum d'actions détenues simultanément"
              />
            )}
          </div>
        </div>

        <div className={styles.fieldGroup}>
          <label className={styles.fieldLabel}>Si moins d&apos;actions que Max</label>
          <select
            className={styles.select}
            value={strategy.allocation_mode}
            onChange={e => {
              const nextAlloc = e.target.value as BacktestAllocationMode;
              onChangeStrategy({
                ...strategy,
                allocation_mode: nextAlloc,
                risk: {
                  ...strategy.risk,
                  max_position_pct:
                    nextAlloc === "redistribute" && strategy.risk.max_position_pct == null
                      ? 25
                      : strategy.risk.max_position_pct,
                },
              });
            }}
            aria-label="Règle d'allocation quand peu d'actions valident les critères"
          >
            <option value="fixed_slots">Slots fixes (1/Max · reste Cash)</option>
            <option value="redistribute">Répartir sur les éligibles</option>
          </select>
        </div>

        <div className={styles.fieldGroup}>
          <label className={styles.fieldLabel}>Poids max / ligne (%) &amp; Pondération</label>
          <div className={styles.inlineRow}>
            <input
              type="number"
              min={1}
              max={100}
              step={1}
              placeholder={isRedistribute ? "25%" : "Auto"}
              className={styles.input}
              style={{ width: "38%" }}
              value={strategy.risk.max_position_pct ?? ""}
              onChange={e =>
                onChangeStrategy({
                  ...strategy,
                  risk: {
                    ...strategy.risk,
                    max_position_pct: e.target.value === "" ? undefined : Number(e.target.value),
                  },
                })
              }
              aria-label="Poids maximum par action en pourcentage"
              title="Plafond en % du portefeuille sur une seule ligne"
            />
            <select
              className={styles.select}
              style={{ width: "58%" }}
              value={strategy.weighting}
              onChange={e => onChangeStrategy({ ...strategy, weighting: e.target.value as BacktestWeighting })}
              aria-label="Schéma de pondération"
            >
              <option value="equal">Équipondérée (1/N)</option>
              <option value="score_weighted">Par rang de score</option>
              <option value="inv_volatility">Inverse Volatilité</option>
            </select>
          </div>
        </div>

        <div className={styles.fieldGroup}>
          <label className={styles.fieldLabel}>Priorité si trop d&apos;éligibles</label>
          <div className={styles.inlineRow}>
            <select
              className={styles.select}
              style={{ width: "62%" }}
              value={strategy.ranking_field}
              onChange={e => onChangeStrategy({ ...strategy, ranking_field: e.target.value })}
              aria-label="Critère de classement des actions éligibles"
            >
              {allFields.map(f => (
                <option key={f.key} value={f.key}>
                  {f.label}
                </option>
              ))}
            </select>
            <select
              className={styles.select}
              style={{ width: "34%" }}
              value={strategy.ranking_asc ? "asc" : "desc"}
              onChange={e => onChangeStrategy({ ...strategy, ranking_asc: e.target.value === "asc" })}
              aria-label="Sens de tri"
            >
              <option value="desc">Haut ↓</option>
              <option value="asc">Bas ↑</option>
            </select>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Bandeau dynamique affichant la composition exacte du portefeuille à la date survolée ou épinglée. */
export function LivePortfolioCompositionBar({
  composition,
  hoveredDate,
  pinnedDate,
  onTogglePinDate,
  activeInspectSymbol,
  onSelectSymbol,
}: {
  composition?: BacktestCompositionPayload;
  hoveredDate: string | null;
  pinnedDate: string | null;
  onTogglePinDate: (date: string | null) => void;
  activeInspectSymbol?: string;
  onSelectSymbol?: (symbol: string) => void;
}) {
  const effectiveTarget = pinnedDate || hoveredDate;
  const snap = useMemo(
    () => (composition ? findNearestCompositionSnapshot(composition.snapshots, effectiveTarget) : null),
    [composition, effectiveTarget],
  );

  if (!composition || !snap) return null;

  const catalog = composition.catalog;
  const investedPct = Math.max(0, Math.min(100, snap.exposure_pct));

  return (
    <div className={styles.compLiveBox}>
      <div className={styles.compLiveHeader}>
        <div className={styles.inlineRow}>
          <Wallet size={13} />
          <strong>
            Composition au <code>{snap.date}</code>
          </strong>
          {pinnedDate ? (
            <button
              type="button"
              className={styles.quickBtn}
              onClick={() => onTogglePinDate(null)}
              title="Libérer la date épinglée pour suivre à nouveau le curseur"
            >
              <span className={styles.inlineRow}>
                <PinOff size={11} /> Date épinglée · Libérer
              </span>
            </button>
          ) : (
            <span className={styles.subtitle}>(Survolez ou cliquez la courbe pour figer une date)</span>
          )}
        </div>

        <div className={styles.inlineRow}>
          <span className={styles.metaPill}>
            Valeur : <strong>{snap.equity.toLocaleString("fr-FR", { maximumFractionDigits: 0 })} €</strong>
          </span>
          <span className={styles.metaPill}>
            Investi : <strong style={{ color: "#2563eb" }}>{investedPct.toFixed(1)}%</strong> ({snap.items.length}{" "}
            ligne{snap.items.length > 1 ? "s" : ""})
          </span>
          <span className={styles.metaPill}>
            Cash : <strong>{snap.cash_pct.toFixed(1)}%</strong> (
            {snap.cash.toLocaleString("fr-FR", { maximumFractionDigits: 0 })} €)
          </span>
        </div>
      </div>

      {/* Barre de répartition visuelle Investi vs Cash */}
      <div className={styles.compAllocBar} aria-hidden="true">
        <div className={styles.compAllocInvested} style={{ width: `${investedPct}%` }} />
      </div>

      {snap.items.length === 0 ? (
        <div className={styles.subtitle}>
          100 % Cash — Aucune action détenue en portefeuille à cette date.
        </div>
      ) : (
        <div className={styles.compHoldingsRow}>
          {snap.items.map(([catIdx, weightPct, valEur, pnlPct]) => {
            const meta = catalog[catIdx];
            if (!meta) return null;
            const isInspected = activeInspectSymbol === meta.symbol;
            return (
              <button
                key={meta.symbol}
                type="button"
                className={`${styles.compHoldingChip} ${isInspected ? styles.compHoldingChipActive : ""}`}
                onClick={() => onSelectSymbol?.(meta.symbol)}
                title={`${meta.name} — Cliquer pour inspecter son cours et ses critères`}
              >
                <strong>{meta.symbol}</strong>
                <span>{weightPct.toFixed(1)}%</span>
                <span className={styles.subtitle}>
                  ({valEur.toLocaleString("fr-FR", { maximumFractionDigits: 0 })}€)
                </span>
                <span className={pnlPct >= 0 ? styles.posText : styles.negText}>
                  {fmtSignedPct(pnlPct)}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Onglet dédié listant 100 % des mouvements historiques de composition (+Entrées / -Sorties / Poids / Cash). */
export function PortfolioCompositionHistoryTab({
  composition,
  maxConfigured,
  maxPositionsMode,
  onOpenStock,
  onJumpToDate,
}: {
  composition?: BacktestCompositionPayload;
  maxConfigured: number;
  maxPositionsMode: BacktestMaxPositionsMode;
  onOpenStock?: (symbol: string) => void;
  onJumpToDate?: (date: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [movementFilter, setMovementFilter] = useState<"all" | "entries" | "exits">("all");

  const events = useMemo(() => composition?.events ?? [], [composition]);
  const filtered = useMemo(() => {
    const q = query.trim().toUpperCase();
    return [...events].reverse().filter(ev => {
      if (movementFilter === "entries" && ev.added.length === 0) return false;
      if (movementFilter === "exits" && ev.removed.length === 0) return false;
      if (!q) return true;
      return (
        ev.date.includes(q) ||
        ev.added.some(s => s.toUpperCase().includes(q)) ||
        ev.removed.some(s => s.toUpperCase().includes(q)) ||
        ev.holdings.some(h => h.symbol.toUpperCase().includes(q) || h.name.toUpperCase().includes(q))
      );
    });
  }, [events, query, movementFilter]);

  if (!composition || events.length === 0) {
    return (
      <div className={styles.sectionBox}>
        <span className={styles.subtitle}>Aucun changement de composition enregistré sur cette période.</span>
      </div>
    );
  }

  return (
    <div className={styles.fieldGroup} style={{ gap: 10 }}>
      <div className={styles.headerRow}>
        <div className={styles.inlineRow}>
          <span className={styles.metaPill}>
            <strong>{events.length}</strong> états successifs du portefeuille
          </span>
          <span className={styles.metaPill}>
            Capacité :{" "}
            <strong>{maxPositionsMode === "all_eligible" ? "Toutes éligibles" : `Max ${maxConfigured} actions`}</strong>
          </span>
          <span className={styles.metaPill}>
            Titres distincts détenus : <strong>{composition.catalog.length}</strong>
          </span>
        </div>

        <div className={styles.inlineRow}>
          <select
            className={styles.select}
            style={{ width: 175, height: 32 }}
            value={movementFilter}
            onChange={e => setMovementFilter(e.target.value as "all" | "entries" | "exits")}
            aria-label="Filtrer par type de mouvement"
          >
            <option value="all">Tous les mouvements</option>
            <option value="entries">Avec achats (+Entrées)</option>
            <option value="exits">Avec ventes (-Sorties)</option>
          </select>

          <div className={styles.inlineRow} style={{ position: "relative" }}>
            <Search size={13} style={{ color: "var(--ink-muted)" }} />
            <input
              type="text"
              className={styles.input}
              style={{ width: 180, height: 32 }}
              placeholder="Filtrer ticker ou AAAA-MM…"
              value={query}
              onChange={e => setQuery(e.target.value)}
              aria-label="Rechercher un ticker ou une date dans l'historique de composition"
            />
          </div>
        </div>
      </div>

      <div className={styles.tableScroll}>
        <table className={styles.dataTable}>
          <thead>
            <tr>
              <th>Date</th>
              <th>Lignes</th>
              <th>Investi / Cash</th>
              <th>Portefeuille (€)</th>
              <th style={{ textAlign: "left" }}>Mouvements (+Entrées / -Sorties)</th>
              <th style={{ textAlign: "left" }}>Composition détaillée (Poids % · PnL latent)</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map(ev => (
              <tr key={ev.date}>
                <td>
                  {onJumpToDate ? (
                    <button
                      type="button"
                      className={styles.quickBtn}
                      onClick={() => onJumpToDate(ev.date)}
                      title="Épingler cette date sur le graphique"
                    >
                      <span className={styles.inlineRow}>
                        <Pin size={10} /> {ev.date}
                      </span>
                    </button>
                  ) : (
                    <code>{ev.date}</code>
                  )}
                </td>
                <td>
                  <strong>{ev.holdings_count}</strong>
                  {maxPositionsMode === "capped" ? ` / ${maxConfigured}` : ""}
                </td>
                <td>
                  <span style={{ color: "#2563eb", fontWeight: 600 }}>{ev.exposure_pct.toFixed(0)}%</span>
                  <span className={styles.subtitle}> / {ev.cash_pct.toFixed(0)}% Cash</span>
                </td>
                <td>{ev.equity.toLocaleString("fr-FR", { maximumFractionDigits: 0 })} €</td>
                <td style={{ textAlign: "left", whiteSpace: "normal", minWidth: 150 }}>
                  <div className={styles.inlineRow}>
                    {ev.added.map(sym => (
                      <span key={`add-${sym}`} className={styles.compDeltaAdd}>
                        <ArrowUpRight size={11} /> +{sym}
                      </span>
                    ))}
                    {ev.removed.map(sym => (
                      <span key={`rem-${sym}`} className={styles.compDeltaRem}>
                        <ArrowDownRight size={11} /> -{sym}
                      </span>
                    ))}
                    {ev.added.length === 0 && ev.removed.length === 0 && ev.rebalanced && (
                      <span className={styles.subtitle}>Repondération</span>
                    )}
                  </div>
                </td>
                <td style={{ textAlign: "left", whiteSpace: "normal", minWidth: 280 }}>
                  {ev.holdings.length === 0 ? (
                    <span className={styles.subtitle}>100 % Cash ({ev.cash.toLocaleString("fr-FR", { maximumFractionDigits: 0 })} €)</span>
                  ) : (
                    <div className={styles.inlineRow}>
                      {ev.holdings.map(h => (
                        <button
                          key={h.symbol}
                          type="button"
                          className={styles.quickBtn}
                          onClick={() => onOpenStock?.(h.symbol)}
                          title={`${h.name} · ${h.value.toLocaleString("fr-FR", { maximumFractionDigits: 0 })} €`}
                        >
                          <strong>{h.symbol}</strong> {h.weight_pct.toFixed(1)}%{" "}
                          <span className={h.pnl_pct >= 0 ? styles.posText : styles.negText}>
                            ({fmtSignedPct(h.pnl_pct)})
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
