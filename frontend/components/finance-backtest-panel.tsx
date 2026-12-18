"use client";

import {
  AlertTriangle,
  Bookmark,
  Check,
  FlaskConical,
  History,
  LoaderCircle,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { FinanceBacktestBuilder } from "@/components/finance-backtest-builder";
import { FinanceConfirmDeleteButton } from "@/components/finance-confirm-delete-button";
import { FinanceHelpBanner } from "@/components/finance-help-banner";
import { FinanceBacktestResults } from "@/components/finance-backtest-results";
import {
  buildBacktestChatSummaryMarkdown,
  createBacktestStrategy,
  createDefaultStrategyConfig,
  deleteBacktestStrategy,
  fetchBacktestMetadata,
  fetchBacktestRunDetail,
  fetchBacktestRuns,
  importScreenerIntoBacktest,
  mergePresetIntoConfig,
  runFinanceBacktest,
  runFinanceBacktestSweep,
  updateBacktestStrategy,
  type BacktestExecutionSettings,
  type BacktestMetadataResponse,
  type BacktestRunHistoryItem,
  type BacktestRunResult,
  type BacktestStrategyConfig,
  type BacktestStrategyPreset,
  type BacktestSweepResult,
  type BacktestUniverseSelection,
  type SavedBacktestStrategy,
} from "@/lib/finance-backtest-api";
import type { SavedScreenerFilterConfig } from "@/lib/finance-api";

import styles from "./finance-backtest-panel.module.css";

export interface PendingScreenerBacktestImport {
  nonce: number;
  label: string;
  config: SavedScreenerFilterConfig;
}

interface FinanceBacktestPanelProps {
  isActive: boolean;
  dark: boolean;
  activeSymbol?: string | null;
  activeWatchlistId?: string | null;
  pendingScreenerImport?: PendingScreenerBacktestImport | null;
  onOpenStock?: (symbol: string) => void;
  onInsertIntoChat?: (markdown: string) => void;
}

function defaultStartDateFiveYears(): string {
  const d = new Date();
  d.setFullYear(d.getFullYear() - 5);
  return d.toISOString().slice(0, 10);
}

export function FinanceBacktestPanel({
  isActive,
  dark,
  activeSymbol,
  activeWatchlistId,
  pendingScreenerImport,
  onOpenStock,
  onInsertIntoChat,
}: FinanceBacktestPanelProps) {
  const [meta, setMeta] = useState<BacktestMetadataResponse | null>(null);
  const [metaLoading, setMetaLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [importNotice, setImportNotice] = useState<string | null>(null);

  const [strategyName, setStrategyName] = useState("Mix Qualité ROIC + Bouclier SMA 200");
  const [strategyCategory, setStrategyCategory] = useState("Mes stratégies");
  const [activeSavedId, setActiveSavedId] = useState<string | null>(null);
  const [saveFeedback, setSaveFeedback] = useState(false);

  const [universe, setUniverse] = useState<BacktestUniverseSelection>(() => ({
    universe_type: activeSymbol ? "symbols" : activeWatchlistId ? "watchlist" : "symbols",
    symbols_text: activeSymbol || "AI.PA",
    watchlist_id: activeWatchlistId || "",
    index_code: "CAC40",
    country: "France",
  }));

  const [execution, setExecution] = useState<BacktestExecutionSettings>(() => ({
    start_date: defaultStartDateFiveYears(),
    end_date: "",
    benchmark_symbol: "",
    initial_capital: 10000,
    fees_bps: 10,
    slippage_bps: 5,
    execution_timing: "next_open",
    use_adjusted_prices: true,
    convert_to_eur: false,
    annual_lag_days: 90,
    quarterly_lag_days: 45,
  }));

  const [strategy, setStrategy] = useState<BacktestStrategyConfig>(() => createDefaultStrategyConfig());
  const [result, setResult] = useState<BacktestRunResult | null>(null);
  const [sweepResult, setSweepResult] = useState<BacktestSweepResult | null>(null);
  const [recentRuns, setRecentRuns] = useState<BacktestRunHistoryItem[]>([]);

  const [running, setRunning] = useState(false);
  const [sweepRunning, setSweepRunning] = useState(false);
  const runAbortRef = useRef<AbortController | null>(null);
  const handledImportNonceRef = useRef<number>(0);

  const handleRefreshMeta = useCallback(async () => {
    setMetaLoading(true);
    setError(null);
    try {
      const [m, r] = await Promise.all([fetchBacktestMetadata(), fetchBacktestRuns(15)]);
      setMeta(m);
      setRecentRuns(r.items || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible de charger le moteur de backtesting.");
    } finally {
      setMetaLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isActive || meta !== null) return;
    let cancelled = false;
    void Promise.all([fetchBacktestMetadata(), fetchBacktestRuns(15)])
      .then(([m, r]) => {
        if (cancelled) return;
        setMeta(m);
        setRecentRuns(r.items || []);
      })
      .catch(err => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Impossible de charger le moteur de backtesting.");
      })
      .finally(() => {
        if (!cancelled) setMetaLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isActive, meta]);

  // Prise en charge d'un transfert 1-clic « Backtester ce filtre » depuis l'onglet Screener
  useEffect(() => {
    if (!pendingScreenerImport || pendingScreenerImport.nonce === handledImportNonceRef.current) return;
    handledImportNonceRef.current = pendingScreenerImport.nonce;
    const cfgIn = pendingScreenerImport.config;
    let cancelled = false;
    void (async () => {
      try {
        setError(null);
        const imported = await importScreenerIntoBacktest({
          screener_config: cfgIn,
          name: pendingScreenerImport.label,
        });
        if (cancelled) return;
        setStrategy(imported.config);
        setStrategyName(imported.name);
        setActiveSavedId(null);
        if (cfgIn.universe_type === "watchlist" && cfgIn.universe_value) {
          setUniverse(u => ({ ...u, universe_type: "watchlist", watchlist_id: cfgIn.universe_value || "" }));
        } else if (cfgIn.index_codes && cfgIn.index_codes.length > 0) {
          setUniverse(u => ({ ...u, universe_type: "index", index_code: cfgIn.index_codes![0] }));
        } else if (cfgIn.countries && cfgIn.countries.length > 0) {
          setUniverse(u => ({ ...u, universe_type: "market", country: cfgIn.countries![0] }));
        }
        const droppedMsg =
          imported.dropped_fields.length > 0
            ? ` (${imported.dropped_fields.length} critère(s) purement snapshot ignoré(s) : ${imported.dropped_fields.slice(0, 4).join(", ")})`
            : "";
        setImportNotice(
          `Filtre « ${imported.name} » converti en stratégie ${imported.config.mode} (${imported.converted_fundamental_count} règle(s) fond. PIT, ${imported.converted_technical_count} règle(s) tech.)${droppedMsg}.`,
        );
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Échec de la conversion du filtre Screener.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [pendingScreenerImport]);

  const handleApplyPreset = (preset: BacktestStrategyPreset) => {
    setStrategy(mergePresetIntoConfig(preset.config));
    setStrategyName(preset.name);
    setActiveSavedId(null);
    setImportNotice(null);
  };

  const handleLoadSavedStrategy = (saved: SavedBacktestStrategy) => {
    setActiveSavedId(saved.id);
    setStrategyName(saved.name);
    setStrategyCategory(saved.category);
    setStrategy(mergePresetIntoConfig(saved.config));
    if (saved.config.universe) {
      setUniverse(prev => ({ ...prev, ...saved.config.universe }));
    }
    if (saved.config.execution) {
      setExecution(prev => ({ ...prev, ...saved.config.execution }));
    }
    setImportNotice(null);
  };

  const handleImportScreenerSelection = async (kind: "saved" | "preset", id: string) => {
    try {
      setError(null);
      const imported = await importScreenerIntoBacktest(
        kind === "saved" ? { saved_screener_id: id } : { preset_id: id },
      );
      setStrategy(imported.config);
      setStrategyName(imported.name);
      setActiveSavedId(null);
      const droppedMsg =
        imported.dropped_fields.length > 0
          ? ` · Champs snapshot non historiques ignorés : ${imported.dropped_fields.slice(0, 4).join(", ")}`
          : "";
      setImportNotice(
        `« ${imported.name} » importé (${imported.converted_fundamental_count} fond. PIT + ${imported.converted_technical_count} tech.)${droppedMsg}`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible d'importer ce filtre.");
    }
  };

  const handleRunBacktest = async () => {
    runAbortRef.current?.abort();
    const ctrl = new AbortController();
    runAbortRef.current = ctrl;
    setRunning(true);
    setError(null);
    try {
      const res = await runFinanceBacktest(
        {
          strategy_id: activeSavedId,
          strategy_name: strategyName,
          universe,
          execution,
          strategy,
          save_run: true,
        },
        ctrl.signal,
      );
      setResult(res);
      const runs = await fetchBacktestRuns(15);
      setRecentRuns(runs.items || []);
    } catch (err) {
      if ((err as Error)?.name !== "AbortError") {
        setError(err instanceof Error ? err.message : "Échec lors du backtest.");
      }
    } finally {
      setRunning(false);
    }
  };

  const handleRunSweep = async (paramX: string, valuesX: number[], paramY: string, valuesY: number[]) => {
    runAbortRef.current?.abort();
    const ctrl = new AbortController();
    runAbortRef.current = ctrl;
    setSweepRunning(true);
    setError(null);
    try {
      const res = await runFinanceBacktestSweep(
        { universe, execution, strategy, param_x: paramX, values_x: valuesX, param_y: paramY, values_y: valuesY },
        ctrl.signal,
      );
      setSweepResult(res);
    } catch (err) {
      if ((err as Error)?.name !== "AbortError") {
        setError(err instanceof Error ? err.message : "Échec de la grille 2D.");
      }
    } finally {
      setSweepRunning(false);
    }
  };

  const handleSaveStrategy = async () => {
    try {
      setError(null);
      const fullConfig = { ...strategy, universe, execution };
      if (activeSavedId) {
        const updated = await updateBacktestStrategy(activeSavedId, {
          name: strategyName,
          category: strategyCategory,
          config: fullConfig,
        });
        setMeta(prev => (prev ? { ...prev, saved_strategies: updated.items } : prev));
      } else {
        const created = await createBacktestStrategy({
          name: strategyName,
          category: strategyCategory,
          config: fullConfig,
          last_summary: result?.summary ?? null,
        });
        setActiveSavedId(created.item.id);
        setMeta(prev => (prev ? { ...prev, saved_strategies: created.items } : prev));
      }
      setSaveFeedback(true);
      window.setTimeout(() => setSaveFeedback(false), 2000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible de sauvegarder la stratégie.");
    }
  };

  const handleDeleteActiveStrategy = async () => {
    if (!activeSavedId) return;
    try {
      await deleteBacktestStrategy(activeSavedId);
      setMeta(prev =>
        prev ? { ...prev, saved_strategies: prev.saved_strategies.filter(s => s.id !== activeSavedId) } : prev,
      );
      setActiveSavedId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Suppression impossible.");
    }
  };

  const handleOpenSavedRun = async (runId: string) => {
    try {
      setError(null);
      const detail = await fetchBacktestRunDetail(runId);
      setResult(detail);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible de relire cette exécution.");
    }
  };

  return (
    <div className={styles.root}>
      {/* En-tête Studio Backtesting + Moteur VectorBT PRO + Sauvegarde */}
      <div className={styles.card}>
        <div className={styles.headerRow}>
          <div className={styles.titleGroup}>
            <span className={styles.iconBox}>
              <FlaskConical size={18} />
            </span>
            <div>
              <h3 className={styles.title}>Studio de Backtesting · Technique, Fondamental &amp; Mix</h3>
              <p className={styles.subtitle}>
                Simulation sans biais de regard dans le futur (exécution Open J+1, états financiers datés par <code>filing_date</code>)
              </p>
            </div>
          </div>

          <div className={styles.badgesRow}>
            {metaLoading ? (
              <span className={styles.metaPill}>
                <LoaderCircle size={12} className="spin" /> Initialisation moteur…
              </span>
            ) : (
              meta?.engine && (
                <span className={styles.engineBadge} title="Moteur d'exécution actif côté backend">
                  <Sparkles size={12} /> {meta.engine.label}
                </span>
              )
            )}
            <span className={styles.metaPill}>Anti Look-Ahead · PIT</span>
          </div>
        </div>

        <FinanceHelpBanner
          storageId="backtest"
          title="Comprendre le Backtesting PIT"
          summary="Comment lire les résultats sans tomber dans le biais d'anticipation ni le surapprentissage"
          points={[
            {
              label: "Point-in-Time (filing_date)",
              text: "Les chiffres comptables ne sont connus qu'après leur publication officielle (+45j à +90j), jamais le jour de clôture fiscale.",
              termKey: "pit_filing_date",
            },
            {
              label: "Exécution Open J+1",
              text: "Un signal détecté à la clôture du jour t est exécuté à l'ouverture du jour t+1 pour refléter les vrais gaps de marché.",
              termKey: "next_open_execution",
            },
            {
              label: "Sharpe, Sortino, MaxDD",
              text: "Visez un Sharpe > 1,0, un Profit Factor > 1,3 et vérifiez si le Max Drawdown est psychologiquement tenable.",
              termKey: "sharpe_ratio",
            },
          ]}
          warning="Attention au Sweep 2D : choisissez toujours un plateau vert stable de paramètres plutôt qu'une case isolée très brillante (signe d'overfitting)."
        />

        {/* Barre Nom de stratégie + Presets + Mes Stratégies + Historique */}
        <div className={styles.toolbarRow}>
          <input
            type="text"
            className={styles.input}
            style={{ maxWidth: 270 }}
            value={strategyName}
            onChange={e => setStrategyName(e.target.value)}
            placeholder="Nom de la stratégie…"
            aria-label="Nom de la stratégie"
          />

          <button type="button" className={styles.secondaryBtn} onClick={handleSaveStrategy}>
            {saveFeedback ? <Check size={13} /> : <Bookmark size={13} />}
            {saveFeedback ? "Enregistrée" : activeSavedId ? "Mettre à jour" : "Sauvegarder"}
          </button>

          {activeSavedId && (
            <FinanceConfirmDeleteButton
              label="Supprimer cette stratégie personnelle"
              confirmLabel="Supprimer ?"
              onConfirm={handleDeleteActiveStrategy}
            />
          )}

          {meta && meta.saved_strategies.length > 0 && (
            <select
              className={styles.select}
              style={{ width: 215 }}
              value={activeSavedId || ""}
              onChange={e => {
                const found = meta.saved_strategies.find(s => s.id === e.target.value);
                if (found) handleLoadSavedStrategy(found);
              }}
              aria-label="Charger une stratégie sauvegardée"
            >
              <option value="">Mes stratégies ({meta.saved_strategies.length})…</option>
              {meta.saved_strategies.map(s => (
                <option key={s.id} value={s.id}>
                  {s.category} · {s.name}
                </option>
              ))}
            </select>
          )}

          {recentRuns.length > 0 && (
            <select
              className={styles.select}
              style={{ width: 220 }}
              value=""
              onChange={e => {
                if (e.target.value) void handleOpenSavedRun(e.target.value);
              }}
              aria-label="Historique des backtests récents"
            >
              <option value="">
                Historique récent ({recentRuns.length})…
              </option>
              {recentRuns.map(r => (
                <option key={r.id} value={r.id}>
                  {r.strategy_name} · {r.summary.cagr_pct >= 0 ? "+" : ""}
                  {r.summary.cagr_pct?.toFixed(1)}%/an (Sharpe {r.summary.sharpe_ratio?.toFixed(2)})
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {error && (
        <div className={styles.errorBanner} role="alert">
          <span className={styles.inlineRow}>
            <AlertTriangle size={15} /> {error}
          </span>
          <button type="button" className={styles.secondaryBtn} onClick={() => void handleRefreshMeta()}>
            <RefreshCw size={13} /> Réessayer
          </button>
        </div>
      )}

      {importNotice && (
        <div className={styles.noticeBanner}>
          <span>{importNotice}</span>
          <button type="button" className={styles.quickBtn} onClick={() => setImportNotice(null)}>
            OK
          </button>
        </div>
      )}

      {/* Constructeur complet */}
      <FinanceBacktestBuilder
        meta={meta}
        universe={universe}
        onChangeUniverse={setUniverse}
        execution={execution}
        onChangeExecution={setExecution}
        strategy={strategy}
        onChangeStrategy={setStrategy}
        running={running}
        sweepRunning={sweepRunning}
        onRunBacktest={() => void handleRunBacktest()}
        onCancelRun={() => runAbortRef.current?.abort()}
        onImportScreenerSelection={(k, id) => void handleImportScreenerSelection(k, id)}
        onRunSweep={(px, vx, py, vy) => void handleRunSweep(px, vx, py, vy)}
      />

      {/* Résultats ou Galerie de Presets au démarrage (Empty State actionnable) */}
      {result || sweepResult ? (
        <FinanceBacktestResults
          dark={dark}
          strategyName={strategyName}
          result={result}
          sweepResult={sweepResult}
          onOpenStock={onOpenStock}
          onSendToChat={
            onInsertIntoChat && result
              ? () => onInsertIntoChat(buildBacktestChatSummaryMarkdown(strategyName, result))
              : undefined
          }
        />
      ) : (
        meta &&
        meta.presets.length > 0 && (
          <div className={styles.card}>
            <div className={styles.sectionHeader}>
              <h4 className={styles.sectionTitle}>
                <History size={14} /> Modèles de Stratégies Prêts à Backtester (1 clic pour pré-remplir)
              </h4>
            </div>
            <div className={styles.presetGrid}>
              {meta.presets.map(p => (
                <button
                  key={p.id}
                  type="button"
                  className={styles.presetCard}
                  onClick={() => handleApplyPreset(p)}
                >
                  <span className={styles.fieldLabel}>{p.category}</span>
                  <span className={styles.presetCardTitle}>{p.name}</span>
                  <span className={styles.presetCardDesc}>{p.description}</span>
                </button>
              ))}
            </div>
          </div>
        )
      )}
    </div>
  );
}
