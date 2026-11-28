"use client";

import {
  Filter,
  Grid,
  Layers,
  LoaderCircle,
  Play,
  Plus,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import { useState } from "react";

import { PortfolioSizingControls } from "@/components/finance-backtest-composition";
import {
  type BacktestConditionRule,
  type BacktestExecutionSettings,
  type BacktestFieldCatalogItem,
  type BacktestMetadataResponse,
  type BacktestMode,
  type BacktestRebalanceFreq,
  type BacktestRuleOp,
  type BacktestStrategyConfig,
  type BacktestUniverseSelection,
  REBALANCE_FREQ_OPTIONS,
} from "@/lib/finance-backtest-api";

import styles from "./finance-backtest-panel.module.css";

interface FinanceBacktestBuilderProps {
  meta: BacktestMetadataResponse | null;
  universe: BacktestUniverseSelection;
  onChangeUniverse: (next: BacktestUniverseSelection) => void;
  execution: BacktestExecutionSettings;
  onChangeExecution: (next: BacktestExecutionSettings) => void;
  strategy: BacktestStrategyConfig;
  onChangeStrategy: (next: BacktestStrategyConfig) => void;
  running: boolean;
  sweepRunning: boolean;
  onRunBacktest: () => void;
  onCancelRun: () => void;
  onImportScreenerSelection: (kind: "saved" | "preset", id: string) => void;
  onRunSweep: (paramX: string, valuesX: number[], paramY: string, valuesY: number[]) => void;
}

const RULE_OPERATORS: { value: BacktestRuleOp; label: string }[] = [
  { value: "gt", label: ">" },
  { value: "gte", label: "≥" },
  { value: "lt", label: "<" },
  { value: "lte", label: "≤" },
  { value: "between", label: "Entre [a, b]" },
  { value: "crosses_above", label: "Croise à la hausse ↗" },
  { value: "crosses_below", label: "Croise à la baisse ↘" },
  { value: "eq", label: "=" },
];

const SWEEP_PARAMS = [
  { value: "fast_sma", label: "SMA Rapide (règle entrée #1)" },
  { value: "slow_sma", label: "SMA Lente (règle entrée #1)" },
  { value: "entry_threshold", label: "Seuil d'entrée #1" },
  { value: "fundamental_min", label: "Seuil fondamental #1" },
  { value: "top_n", label: "Taille portefeuille (Top N)" },
  { value: "stop_loss_pct", label: "Stop-Loss fixe (%)" },
  { value: "trailing_stop_pct", label: "Trailing Stop (%)" },
  { value: "take_profit_pct", label: "Take-Profit (%)" },
];

function yearsAgoIso(years: number): string {
  const d = new Date();
  d.setFullYear(d.getFullYear() - years);
  return d.toISOString().slice(0, 10);
}

function parseNumberList(raw: string): number[] {
  return raw
    .split(/[,;\s]+/)
    .map(s => Number(s.trim()))
    .filter(n => Number.isFinite(n));
}

function RuleListEditor({
  title,
  rules,
  fields,
  compareFields,
  onChange,
  emptyHint,
}: {
  title: string;
  rules: BacktestConditionRule[];
  fields: BacktestFieldCatalogItem[];
  compareFields: BacktestFieldCatalogItem[];
  onChange: (next: BacktestConditionRule[]) => void;
  emptyHint: string;
}) {
  const addRule = () => {
    const defaultField = fields[0]?.key || "close";
    onChange([...rules, { left: defaultField, op: "gte", value: 10 }]);
  };

  const updateAt = (idx: number, patch: Partial<BacktestConditionRule>) => {
    onChange(rules.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  };

  const removeAt = (idx: number) => {
    onChange(rules.filter((_, i) => i !== idx));
  };

  return (
    <div className={styles.fieldGroup}>
      <div className={styles.sectionHeader}>
        <span className={styles.fieldLabel}>{title}</span>
        <button type="button" className={styles.ghostBtn} onClick={addRule}>
          <Plus size={12} /> Ajouter une condition
        </button>
      </div>
      {rules.length === 0 ? (
        <span className={styles.subtitle}>{emptyHint}</span>
      ) : (
        <div className={styles.ruleList}>
          {rules.map((rule, idx) => {
            const isCompare = Boolean(rule.right_field);
            return (
              <div key={`${rule.left}-${idx}`} className={styles.ruleRow}>
                <select
                  className={styles.select}
                  value={rule.left}
                  onChange={e => updateAt(idx, { left: e.target.value })}
                  aria-label="Indicateur ou ratio gauche"
                >
                  {fields.map(f => (
                    <option key={f.key} value={f.key}>
                      {f.group} · {f.label}
                    </option>
                  ))}
                </select>

                <select
                  className={styles.select}
                  value={rule.op}
                  onChange={e => {
                    const op = e.target.value as BacktestRuleOp;
                    updateAt(idx, {
                      op,
                      value_max: op === "between" ? (rule.value_max ?? (rule.value ?? 10) * 2) : undefined,
                    });
                  }}
                  aria-label="Opérateur"
                >
                  {RULE_OPERATORS.map(o => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>

                <select
                  className={styles.select}
                  value={isCompare ? "field" : "num"}
                  onChange={e => {
                    if (e.target.value === "field") {
                      updateAt(idx, {
                        right_field: compareFields[0]?.key || "sma_50",
                        value: undefined,
                        value_max: undefined,
                      });
                    } else {
                      updateAt(idx, { right_field: undefined, multiplier: undefined, value: 15 });
                    }
                  }}
                  aria-label="Type de cible"
                >
                  <option value="num">Valeur</option>
                  <option value="field">Indicateur</option>
                </select>

                {isCompare ? (
                  <select
                    className={styles.select}
                    value={rule.right_field || ""}
                    onChange={e => updateAt(idx, { right_field: e.target.value })}
                    aria-label="Indicateur comparé"
                  >
                    {compareFields.map(f => (
                      <option key={f.key} value={f.key}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                ) : rule.op === "between" ? (
                  <div className={styles.inlineRow}>
                    <input
                      type="number"
                      step="any"
                      className={styles.input}
                      style={{ width: "46%" }}
                      value={rule.value ?? 0}
                      onChange={e => updateAt(idx, { value: Number(e.target.value) })}
                      aria-label="Borne basse"
                    />
                    <input
                      type="number"
                      step="any"
                      className={styles.input}
                      style={{ width: "46%" }}
                      value={rule.value_max ?? 25}
                      onChange={e => updateAt(idx, { value_max: Number(e.target.value) })}
                      aria-label="Borne haute"
                    />
                  </div>
                ) : (
                  <input
                    type="number"
                    step="any"
                    className={styles.input}
                    value={rule.value ?? 0}
                    onChange={e => updateAt(idx, { value: Number(e.target.value) })}
                    aria-label="Valeur seuil"
                  />
                )}

                <button
                  type="button"
                  className={styles.iconBtn}
                  onClick={() => removeAt(idx)}
                  aria-label="Supprimer cette condition"
                  title="Supprimer"
                >
                  <Trash2 size={13} />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function FinanceBacktestBuilder({
  meta,
  universe,
  onChangeUniverse,
  execution,
  onChangeExecution,
  strategy,
  onChangeStrategy,
  running,
  sweepRunning,
  onRunBacktest,
  onCancelRun,
  onImportScreenerSelection,
  onRunSweep,
}: FinanceBacktestBuilderProps) {
  const [sweepOpen, setSweepOpen] = useState(false);
  const [sweepParamX, setSweepParamX] = useState("fast_sma");
  const [sweepValuesX, setSweepValuesX] = useState("10, 20, 30, 50");
  const [sweepParamY, setSweepParamY] = useState("slow_sma");
  const [sweepValuesY, setSweepValuesY] = useState("100, 150, 200");

  const indicesList = meta?.indices ?? [];
  const majorIndices = indicesList.filter(ix => ix.tier === "major");
  const minorIndices = indicesList.filter(ix => ix.tier !== "major");
  const knownIndexCodes = new Set(indicesList.map(ix => ix.code));
  const isCustomBenchmark =
    execution.benchmark_symbol !== "" && !knownIndexCodes.has(execution.benchmark_symbol);
  const [customBenchMode, setCustomBenchMode] = useState(false);
  const showCustomBenchInput = customBenchMode || isCustomBenchmark;

  const techFields = meta?.technical_indicators ?? [];
  const fundFields = meta?.fundamental_fields ?? [];
  const allFields = [...fundFields, ...techFields];

  const setMode = (mode: BacktestMode) => {
    onChangeStrategy({ ...strategy, mode });
  };

  return (
    <div className={styles.card}>
      {/* Barre Mode + Import 1-clic depuis le Screener */}
      <div className={styles.headerRow}>
        <div className={styles.modeTabs} role="tablist" aria-label="Mode de stratégie">
          <button
            type="button"
            role="tab"
            aria-selected={strategy.mode === "technical"}
            className={`${styles.modeTabBtn} ${strategy.mode === "technical" ? styles.modeTabBtnActive : ""}`}
            onClick={() => setMode("technical")}
          >
            <SlidersHorizontal size={13} /> Technique
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={strategy.mode === "fundamental"}
            className={`${styles.modeTabBtn} ${strategy.mode === "fundamental" ? styles.modeTabBtnActive : ""}`}
            onClick={() => setMode("fundamental")}
          >
            <Filter size={13} /> Fondamental (Point-in-Time)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={strategy.mode === "hybrid"}
            className={`${styles.modeTabBtn} ${strategy.mode === "hybrid" ? styles.modeTabBtnActive : ""}`}
            onClick={() => setMode("hybrid")}
          >
            <Layers size={13} /> Mix (Fondamental + Tech)
          </button>
        </div>

        <div className={styles.inlineRow}>
          {meta && meta.importable_saved_screeners.length > 0 && (
            <select
              className={styles.select}
              style={{ width: 230 }}
              value=""
              onChange={e => {
                if (e.target.value) onImportScreenerSelection("saved", e.target.value);
              }}
              aria-label="Importer un Filtre perso Screener"
            >
              <option value="">Importer un Filtre perso…</option>
              {meta.importable_saved_screeners.map(sf => (
                <option key={sf.id} value={sf.id}>
                  {sf.category} · {sf.name}
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            className={styles.secondaryBtn}
            onClick={() => setSweepOpen(v => !v)}
          >
            <Grid size={13} /> Grille 2D (Sweep)
          </button>
        </div>
      </div>

      {/* Bloc 1 & 2 : Univers + Exécution */}
      <div className={styles.gridTwo}>
        <div className={styles.sectionBox}>
          <h4 className={styles.sectionTitle}>1 · Univers, Période &amp; Fréquence</h4>
          <div className={styles.gridFour}>
            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel}>Source d&apos;univers</label>
              <select
                className={styles.select}
                value={universe.universe_type}
                onChange={e =>
                  onChangeUniverse({
                    ...universe,
                    universe_type: e.target.value as BacktestUniverseSelection["universe_type"],
                  })
                }
              >
                <option value="symbols">Titre(s) / Panier</option>
                <option value="watchlist">Ma Watchlist</option>
                <option value="index">Indice boursier</option>
                <option value="market">Marché / Pays</option>
              </select>
            </div>

            {universe.universe_type === "symbols" && (
              <div className={styles.fieldGroup} style={{ gridColumn: "span 2" }}>
                <label className={styles.fieldLabel}>Ticker(s) (séparés par virgule)</label>
                <input
                  type="text"
                  className={styles.input}
                  placeholder="Ex: AI.PA, MC.PA, MSFT.US"
                  value={universe.symbols_text}
                  onChange={e => onChangeUniverse({ ...universe, symbols_text: e.target.value })}
                />
              </div>
            )}

            {universe.universe_type === "watchlist" && (
              <div className={styles.fieldGroup} style={{ gridColumn: "span 2" }}>
                <label className={styles.fieldLabel}>Watchlist suivie</label>
                <select
                  className={styles.select}
                  value={universe.watchlist_id}
                  onChange={e => onChangeUniverse({ ...universe, watchlist_id: e.target.value })}
                >
                  <option value="">Sélectionner une liste…</option>
                  {(meta?.watchlists || []).map(w => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {universe.universe_type === "index" && (
              <div className={styles.fieldGroup} style={{ gridColumn: "span 2" }}>
                <label className={styles.fieldLabel}>Indice (constituants en base)</label>
                <select
                  className={styles.select}
                  value={universe.index_code}
                  onChange={e => onChangeUniverse({ ...universe, index_code: e.target.value })}
                >
                  <option value="">Choisir un indice…</option>
                  {(meta?.indices || []).map(ix => (
                    <option key={ix.code} value={ix.code}>
                      {ix.flag} {ix.name} ({ix.code})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {universe.universe_type === "market" && (
              <div className={styles.fieldGroup} style={{ gridColumn: "span 2" }}>
                <label className={styles.fieldLabel}>Pays en entrepôt</label>
                <input
                  type="text"
                  className={styles.input}
                  placeholder="Ex: France, USA, Germany"
                  value={universe.country}
                  onChange={e => onChangeUniverse({ ...universe, country: e.target.value })}
                />
              </div>
            )}

            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel}>Indice de référence (Benchmark)</label>
              <select
                className={styles.select}
                value={showCustomBenchInput ? "__CUSTOM__" : execution.benchmark_symbol}
                onChange={e => {
                  const val = e.target.value;
                  if (val === "__CUSTOM__") {
                    setCustomBenchMode(true);
                  } else {
                    setCustomBenchMode(false);
                    onChangeExecution({ ...execution, benchmark_symbol: val });
                  }
                }}
                aria-label="Indice de référence Benchmark"
              >
                <option value="">Auto · Équipondéré univers</option>
                {majorIndices.length > 0 ? (
                  <>
                    <optgroup label="Grands Indices Mondiaux">
                      {majorIndices.map(ix => (
                        <option key={ix.code} value={ix.code}>
                          {ix.flag} {ix.name} {ix.region ? `(${ix.region})` : ""}
                        </option>
                      ))}
                    </optgroup>
                    {minorIndices.length > 0 && (
                      <optgroup label="Indices Secondaires &amp; Nationaux">
                        {minorIndices.map(ix => (
                          <option key={ix.code} value={ix.code}>
                            {ix.flag} {ix.name} {ix.region ? `(${ix.region})` : ""}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </>
                ) : (
                  indicesList.map(ix => (
                    <option key={ix.code} value={ix.code}>
                      {ix.flag} {ix.name}
                    </option>
                  ))
                )}
                <optgroup label="Personnalisé">
                  <option value="__CUSTOM__">Autre ticker (ETF / Action)…</option>
                </optgroup>
              </select>
              {showCustomBenchInput && (
                <input
                  type="text"
                  className={styles.input}
                  style={{ marginTop: 4 }}
                  placeholder="Ex: CW8.PA, SPY.US"
                  value={execution.benchmark_symbol}
                  onChange={e => onChangeExecution({ ...execution, benchmark_symbol: e.target.value })}
                  aria-label="Ticker de benchmark personnalisé"
                />
              )}
            </div>
          </div>

          <div className={styles.inlineRow}>
            <div className={styles.fieldGroup} style={{ flex: 1.2, minWidth: 165 }}>
              <label className={styles.fieldLabel}>Fréquence du backtest</label>
              <select
                className={styles.select}
                value={strategy.rebalance_freq}
                onChange={e =>
                  onChangeStrategy({
                    ...strategy,
                    rebalance_freq: e.target.value as BacktestRebalanceFreq,
                  })
                }
                aria-label="Fréquence de décision du backtest"
              >
                {REBALANCE_FREQ_OPTIONS.map(opt => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <div className={styles.fieldGroup} style={{ flex: 0.9, minWidth: 120 }}>
              <label className={styles.fieldLabel}>Début</label>
              <input
                type="date"
                className={styles.input}
                value={execution.start_date}
                onChange={e => onChangeExecution({ ...execution, start_date: e.target.value })}
              />
            </div>
            <div className={styles.fieldGroup} style={{ flex: 0.9, minWidth: 120 }}>
              <label className={styles.fieldLabel}>Fin</label>
              <input
                type="date"
                className={styles.input}
                value={execution.end_date}
                onChange={e => onChangeExecution({ ...execution, end_date: e.target.value })}
              />
            </div>
            <div className={styles.inlineRow} style={{ paddingTop: 16 }}>
              {[
                { lbl: "3A", yrs: 3 },
                { lbl: "5A", yrs: 5 },
                { lbl: "10A", yrs: 10 },
              ].map(btn => (
                <button
                  key={btn.lbl}
                  type="button"
                  className={styles.quickBtn}
                  onClick={() => onChangeExecution({ ...execution, start_date: yearsAgoIso(btn.yrs) })}
                >
                  {btn.lbl}
                </button>
              ))}
              <button
                type="button"
                className={styles.quickBtn}
                onClick={() => onChangeExecution({ ...execution, start_date: "" })}
              >
                Max
              </button>
            </div>
          </div>
        </div>

        <div className={styles.sectionBox}>
          <h4 className={styles.sectionTitle}>
            <ShieldCheck size={14} /> 2 · Frais, Exécution &amp; Risque
          </h4>
          <div className={styles.gridFour}>
            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel}>Capital initial (€/$)</label>
              <input
                type="number"
                min={100}
                step={1000}
                className={styles.input}
                value={execution.initial_capital}
                onChange={e => onChangeExecution({ ...execution, initial_capital: Number(e.target.value) || 10000 })}
              />
            </div>
            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel}>Frais courtage (bps)</label>
              <input
                type="number"
                min={0}
                step={1}
                className={styles.input}
                value={execution.fees_bps}
                onChange={e => onChangeExecution({ ...execution, fees_bps: Number(e.target.value) || 0 })}
              />
            </div>
            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel}>Slippage (bps)</label>
              <input
                type="number"
                min={0}
                step={1}
                className={styles.input}
                value={execution.slippage_bps}
                onChange={e => onChangeExecution({ ...execution, slippage_bps: Number(e.target.value) || 0 })}
              />
            </div>
            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel}>Exécution ordre</label>
              <select
                className={styles.select}
                value={execution.execution_timing}
                onChange={e =>
                  onChangeExecution({
                    ...execution,
                    execution_timing: e.target.value as BacktestExecutionSettings["execution_timing"],
                  })
                }
              >
                <option value="next_open">Ouverture J+1 (Sans biais)</option>
                <option value="same_close">Clôture J (Théorique)</option>
              </select>
            </div>
          </div>

          <div className={styles.gridFour}>
            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel}>Stop-Loss fixe (%)</label>
              <input
                type="number"
                min={0}
                step={0.5}
                placeholder="Aucun"
                className={styles.input}
                value={strategy.risk.stop_loss_pct ?? ""}
                onChange={e =>
                  onChangeStrategy({
                    ...strategy,
                    risk: {
                      ...strategy.risk,
                      stop_loss_pct: e.target.value === "" ? undefined : Number(e.target.value),
                    },
                  })
                }
              />
            </div>
            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel}>Trailing Stop (%)</label>
              <input
                type="number"
                min={0}
                step={0.5}
                placeholder="Aucun"
                className={styles.input}
                value={strategy.risk.trailing_stop_pct ?? ""}
                onChange={e =>
                  onChangeStrategy({
                    ...strategy,
                    risk: {
                      ...strategy.risk,
                      trailing_stop_pct: e.target.value === "" ? undefined : Number(e.target.value),
                    },
                  })
                }
              />
            </div>
            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel}>Take-Profit (%)</label>
              <input
                type="number"
                min={0}
                step={1}
                placeholder="Aucun"
                className={styles.input}
                value={strategy.risk.take_profit_pct ?? ""}
                onChange={e =>
                  onChangeStrategy({
                    ...strategy,
                    risk: {
                      ...strategy.risk,
                      take_profit_pct: e.target.value === "" ? undefined : Number(e.target.value),
                    },
                  })
                }
              />
            </div>
            <div className={styles.fieldGroup} style={{ justifyContent: "flex-end", paddingBottom: 6 }}>
              <label className={styles.checkboxLabel}>
                <input
                  type="checkbox"
                  checked={execution.use_adjusted_prices}
                  onChange={e => onChangeExecution({ ...execution, use_adjusted_prices: e.target.checked })}
                />
                Total Return (Div. réinv.)
              </label>
            </div>
          </div>
        </div>
      </div>

      {/* Capacité Max actions, Allocation Cash vs Réparti & Priorité de tri (commun aux 3 modes) */}
      <PortfolioSizingControls
        strategy={strategy}
        allFields={allFields}
        onChangeStrategy={onChangeStrategy}
      />

      {/* Bloc 3 : Sélection Fondamentale Point-in-Time (modes fundamental & hybrid) */}
      {(strategy.mode === "fundamental" || strategy.mode === "hybrid") && (
        <div className={styles.sectionBox}>
          <div className={styles.sectionHeader}>
            <h4 className={styles.sectionTitle}>
              <Filter size={14} /> 3 · Sélection Fondamentale Point-in-Time
            </h4>
            <div className={styles.inlineRow}>
              <span className={styles.subtitle}>
                Bilans alignés sur <code>filing_date</code> EODHD (+{execution.quarterly_lag_days}j T / +{execution.annual_lag_days}j A)
              </span>
              {strategy.max_positions_mode !== "all_eligible" && (
                <div className={styles.inlineRow}>
                  <label className={styles.fieldLabel}>Buffer maintien (Keep Top K) :</label>
                  <input
                    type="number"
                    min={strategy.top_n}
                    max={250}
                    className={styles.input}
                    style={{ width: 72, height: 28 }}
                    value={strategy.keep_top_n}
                    onChange={e =>
                      onChangeStrategy({
                        ...strategy,
                        keep_top_n: Math.max(strategy.top_n, Number(e.target.value) || strategy.top_n),
                      })
                    }
                    title="Tolérance de rang pour conserver une ligne existante et réduire le turnover"
                  />
                </div>
              )}
            </div>
          </div>

          <RuleListEditor
            title="Filtres fondamentaux d'éligibilité au rebalancement (ET logique)"
            rules={strategy.fundamental_rules}
            fields={fundFields}
            compareFields={fundFields}
            onChange={next => onChangeStrategy({ ...strategy, fundamental_rules: next })}
            emptyHint="Aucun filtre strict : tout l'univers est classé selon le critère de priorité ci-dessus."
          />
        </div>
      )}

      {/* Bloc 4 : Règles Techniques d'Entrée / Sortie (modes technical & hybrid) */}
      {(strategy.mode === "technical" || strategy.mode === "hybrid") && (
        <div className={styles.sectionBox}>
          <div className={styles.sectionHeader}>
            <h4 className={styles.sectionTitle}>
              <SlidersHorizontal size={14} />{" "}
              {strategy.mode === "hybrid"
                ? "4 · Timing Technique & Protection Continue sur le Panier Fondamental"
                : "3 · Signaux Techniques d'Entrée & de Sortie"}
            </h4>
            {strategy.mode === "hybrid" && (
              <label className={styles.checkboxLabel}>
                <input
                  type="checkbox"
                  checked={strategy.market_regime.enabled}
                  onChange={e =>
                    onChangeStrategy({
                      ...strategy,
                      market_regime: { ...strategy.market_regime, enabled: e.target.checked },
                    })
                  }
                />
                Filtre Régime Marché (Benchmark &gt; SMA 200)
              </label>
            )}
          </div>

          <RuleListEditor
            title={
              strategy.mode === "hybrid"
                ? "Conditions techniques requises pour détenir une ligne du Top N"
                : "Conditions d'achat (Entrée Long)"
            }
            rules={strategy.entry_rules}
            fields={allFields}
            compareFields={techFields}
            onChange={next => onChangeStrategy({ ...strategy, entry_rules: next })}
            emptyHint="Ajoutez au moins un signal d'entrée (ex. IsoPressure 20 croise à la hausse IsoPressure 50)."
          />

          <RuleListEditor
            title="Conditions de vente (Sortie sur signal)"
            rules={strategy.exit_rules}
            fields={allFields}
            compareFields={techFields}
            onChange={next => onChangeStrategy({ ...strategy, exit_rules: next })}
            emptyHint="Aucune sortie sur indicateur (sortie pilotée par le rebalancement ou les stops)."
          />
        </div>
      )}

      {/* Grille d'optimisation 2D dépliable */}
      {sweepOpen && (
        <div className={styles.sectionBox}>
          <div className={styles.sectionHeader}>
            <h4 className={styles.sectionTitle}>
              <Grid size={14} /> Grille de Robustesse 2D (Sweep VectorBT PRO)
            </h4>
            <button type="button" className={styles.iconBtn} onClick={() => setSweepOpen(false)} aria-label="Fermer la grille">
              <X size={13} />
            </button>
          </div>
          <div className={styles.gridFour}>
            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel}>Paramètre Axe X</label>
              <select className={styles.select} value={sweepParamX} onChange={e => setSweepParamX(e.target.value)}>
                {SWEEP_PARAMS.map(p => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel}>Valeurs X (max 10)</label>
              <input
                type="text"
                className={styles.input}
                value={sweepValuesX}
                onChange={e => setSweepValuesX(e.target.value)}
              />
            </div>
            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel}>Paramètre Axe Y</label>
              <select className={styles.select} value={sweepParamY} onChange={e => setSweepParamY(e.target.value)}>
                {SWEEP_PARAMS.map(p => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel}>Valeurs Y (max 10)</label>
              <input
                type="text"
                className={styles.input}
                value={sweepValuesY}
                onChange={e => setSweepValuesY(e.target.value)}
              />
            </div>
          </div>
          <div className={styles.inlineRow}>
            <button
              type="button"
              className={styles.secondaryBtn}
              disabled={sweepRunning || running}
              onClick={() => onRunSweep(sweepParamX, parseNumberList(sweepValuesX), sweepParamY, parseNumberList(sweepValuesY))}
            >
              {sweepRunning ? <LoaderCircle size={13} className="spin" /> : <Grid size={13} />}
              Lancer la Heatmap 2D
            </button>
          </div>
        </div>
      )}

      {/* Pied d'action */}
      <div className={styles.headerRow}>
        <span className={styles.subtitle}>
          0 crédit EODHD consommé · Calcul 100 % local sur <code>finance_warehouse.db</code>
        </span>
        <div className={styles.inlineRow}>
          {(running || sweepRunning) && (
            <button type="button" className={styles.secondaryBtn} onClick={onCancelRun}>
              Annuler
            </button>
          )}
          <button
            type="button"
            className={styles.primaryBtn}
            disabled={running || sweepRunning}
            onClick={onRunBacktest}
          >
            {running ? <LoaderCircle size={15} className="spin" /> : <Play size={15} />}
            {running ? "Simulation VectorBT PRO en cours…" : "Lancer le Backtest"}
          </button>
        </div>
      </div>
    </div>
  );
}
