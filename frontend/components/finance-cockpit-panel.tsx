"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ClipboardList,
  ExternalLink,
  LineChart,
  LoaderCircle,
  RefreshCw,
  Search,
} from "lucide-react";

import {
  fetchFinanceAnnualHistory,
  fetchFinanceDossier,
  type AnnualComputedHistoryResponse,
  type FinanceWatchlistMeta,
  type FinancialDossier,
} from "@/lib/api";
import {
  fetchSavedScreenerFilters,
  queryFinanceScreener,
  type ScreenerPreset,
  type ScreenerRow,
} from "@/lib/finance-api";
import {
  buildCockpitRatioBlocks,
  extractCockpitChartDataset,
  matchesMetricSearch,
} from "@/lib/finance-cockpit-views";
import { useOfflineMode } from "@/lib/offline-mode";

import { FinanceCockpitCharts } from "./finance-cockpit-charts";
import { FinanceHelpBanner } from "./finance-help-banner";
import { FinanceMetricsExplorer } from "./finance-metrics-explorer";
import { FinanceNewsOpinionBanner } from "./finance-news-opinion-banner";
import {
  FinanceCockpitTopTable,
  type CockpitSourceTab,
} from "./finance-cockpit-top-table";
import styles from "./finance-cockpit-panel.module.css";

const WB_STORAGE_ID = "clair_cockpit_whiteboard_v1";
const DEFAULT_WB_SYMBOLS = ["AI.PA", "TTE.PA", "MC.PA", "SAN.PA"];

type Props = {
  watchlists: FinanceWatchlistMeta[];
  activeListId: string | null;
  initialSymbol?: string | null;
  onOpenStock: (target: string, displayName: string, openTab: "fundamentals" | "chart_tech") => void | Promise<void>;
};

function readWhiteboardSymbols(fallbackSym?: string | null): string[] {
  try {
    const raw = window.localStorage.getItem(WB_STORAGE_ID);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.map(s => String(s).trim().toUpperCase()).filter(Boolean).slice(0, 30);
      }
    }
  } catch {
    /* ignore storage errors under CSP sandbox */
  }
  const base = [...DEFAULT_WB_SYMBOLS];
  if (fallbackSym && !base.includes(fallbackSym.toUpperCase())) {
    base.unshift(fallbackSym.toUpperCase());
  }
  return base;
}

function writeWhiteboardSymbols(symbols: string[]): void {
  try {
    window.localStorage.setItem(WB_STORAGE_ID, JSON.stringify(symbols.slice(0, 30)));
  } catch {
    /* ignore */
  }
}

function isSafeHttpUrl(url: string): boolean {
  return /^https?:\/\//i.test((url || "").trim());
}

export function FinanceCockpitPanel({
  watchlists,
  activeListId,
  initialSymbol,
  onOpenStock,
}: Props) {
  const { isOffline } = useOfflineMode();
  const [savedScreeners, setSavedScreeners] = useState<ScreenerPreset[]>([]);
  const [whiteboardSymbols, setWhiteboardSymbols] = useState<string[]>(() =>
    typeof window !== "undefined" ? readWhiteboardSymbols(initialSymbol) : DEFAULT_WB_SYMBOLS,
  );
  const [activeSource, setActiveSource] = useState<CockpitSourceTab>(() => {
    if (activeListId) {
      const found = watchlists.find(w => w.id === activeListId);
      if (found) return { kind: "watchlist", id: found.id, name: found.name };
    }
    return { kind: "whiteboard" };
  });

  const [rows, setRows] = useState<ScreenerRow[]>([]);
  const [rowsLoading, setRowsLoading] = useState(true);
  const [selectedSymbol, setSelectedSymbol] = useState<string>(
    (initialSymbol || "AI.PA").trim().toUpperCase(),
  );
  const [syncedExternalSymbol, setSyncedExternalSymbol] = useState<string>(
    (initialSymbol || "").trim().toUpperCase(),
  );
  const extSym = (initialSymbol || "").trim().toUpperCase();
  if (extSym && extSym !== syncedExternalSymbol) {
    setSyncedExternalSymbol(extSym);
    setSelectedSymbol(extSym);
  }

  const [dossier, setDossier] = useState<FinancialDossier | null>(null);
  const [annualHistory, setAnnualHistory] = useState<AnnualComputedHistoryResponse | null>(null);
  const [annualPrices, setAnnualPrices] = useState<Record<string, number | null>>({});
  const [dossierLoading, setDossierLoading] = useState(false);
  const [fullReloading, setFullReloading] = useState(false);
  const [cockpitSubTab, setCockpitSubTab] = useState<"overview" | "metrics">("overview");
  const [metricQuery, setMetricQuery] = useState("");
  const dossierSeqRef = useRef(0);

  // Charger la liste des screeners sauvegardés une fois
  useEffect(() => {
    let cancelled = false;
    fetchSavedScreenerFilters()
      .then(res => {
        if (!cancelled) setSavedScreeners(res.items || []);
      })
      .catch(() => {
        /* ignore */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Charger les lignes du tableau supérieur selon la source active
  useEffect(() => {
    let cancelled = false;
    const loadRows = async () => {
      try {
        let nextRows: ScreenerRow[] = [];
        if (activeSource.kind === "watchlist") {
          const res = await queryFinanceScreener({
            universe_type: "watchlist",
            universe_value: activeSource.id,
            limit: 80,
          });
          nextRows = res.items || [];
        } else if (activeSource.kind === "screener") {
          const res = await queryFinanceScreener({
            preset_id: activeSource.id,
            apply_preset_rules: true,
            limit: 80,
          });
          nextRows = res.items || [];
        } else {
          const results = await Promise.all(
            whiteboardSymbols.map(async sym => {
              try {
                const res = await queryFinanceScreener({ search: sym, limit: 4 });
                const items = res.items || [];
                return (
                  items.find(it => it.symbol.toUpperCase() === sym.toUpperCase()) ||
                  items[0] ||
                  null
                );
              } catch {
                return null;
              }
            }),
          );
          const seen = new Set<string>();
          for (const r of results) {
            if (r && !seen.has(r.symbol.toUpperCase())) {
              seen.add(r.symbol.toUpperCase());
              nextRows.push(r);
            }
          }
        }
        if (!cancelled) {
          setRows(nextRows);
          if (nextRows.length > 0) {
            setSelectedSymbol(prev =>
              nextRows.some(r => r.symbol.toUpperCase() === prev.toUpperCase())
                ? prev
                : nextRows[0].symbol,
            );
          }
        }
      } catch {
        if (!cancelled) setRows([]);
      } finally {
        if (!cancelled) setRowsLoading(false);
      }
    };
    void loadRows();
    return () => {
      cancelled = true;
    };
  }, [activeSource, whiteboardSymbols]);

  // Charger Dossier + Historique annuel de l'action sélectionnée (anti-race par séquence)
  useEffect(() => {
    const cleanSym = selectedSymbol.trim().toUpperCase();
    if (!cleanSym) return;
    const seq = ++dossierSeqRef.current;
    Promise.all([
      fetchFinanceDossier(cleanSym, false, !isOffline),
      fetchFinanceAnnualHistory(cleanSym, false).catch(() => null),
    ])
      .then(([dos, hist]) => {
        if (dossierSeqRef.current !== seq) return;
        setDossier(dos);
        setAnnualHistory(hist);
        const priceMap: Record<string, number | null> = {};
        for (const row of hist?.rows || []) {
          priceMap[row.fiscal_year] = row.ref_price;
        }
        setAnnualPrices(priceMap);
      })
      .catch(() => {
        if (dossierSeqRef.current !== seq) return;
      })
      .finally(() => {
        if (dossierSeqRef.current === seq) setDossierLoading(false);
      });
  }, [isOffline, selectedSymbol]);

  const handleSelectSource = useCallback((source: CockpitSourceTab) => {
    setRowsLoading(true);
    setActiveSource(source);
  }, []);

  const handleSelectRow = useCallback((row: ScreenerRow) => {
    setDossierLoading(true);
    setSelectedSymbol(row.symbol);
  }, []);

  const handleFullReloadCockpit = useCallback(async () => {
    const cleanSym = selectedSymbol.trim().toUpperCase();
    if (!cleanSym || fullReloading || isOffline) return;
    const seq = ++dossierSeqRef.current;
    setFullReloading(true);
    try {
      const dos = await fetchFinanceDossier(cleanSym, true, false);
      const hist = await fetchFinanceAnnualHistory(cleanSym, true).catch(() => null);
      if (dossierSeqRef.current !== seq) return;
      setDossier(dos);
      setAnnualHistory(hist);
      const priceMap: Record<string, number | null> = {};
      for (const row of hist?.rows || []) {
        priceMap[row.fiscal_year] = row.ref_price;
      }
      setAnnualPrices(priceMap);
    } catch {
      // Conserve l'affichage courant en cas d'erreur réseau
    } finally {
      if (dossierSeqRef.current === seq) setFullReloading(false);
    }
  }, [fullReloading, isOffline, selectedSymbol]);

  const handleAddWhiteboard = useCallback((rawSym: string) => {
    setWhiteboardSymbols(prev => {
      if (prev.includes(rawSym)) return prev;
      const next = [rawSym, ...prev].slice(0, 30);
      writeWhiteboardSymbols(next);
      return next;
    });
    setDossierLoading(true);
    setSelectedSymbol(rawSym);
  }, []);

  const handleRemoveWhiteboard = useCallback((sym: string) => {
    setWhiteboardSymbols(prev => {
      const next = prev.filter(s => s.toUpperCase() !== sym.toUpperCase());
      writeWhiteboardSymbols(next);
      return next;
    });
  }, []);

  const ratioBlocks = useMemo(() => buildCockpitRatioBlocks(dossier), [dossier]);
  const chartDataset = useMemo(
    () => extractCockpitChartDataset(dossier, annualPrices),
    [annualPrices, dossier],
  );

  const filteredValuation = useMemo(
    () => ratioBlocks.valuationVsIncome.filter(it => matchesMetricSearch(it.label, it.id, metricQuery)),
    [metricQuery, ratioBlocks.valuationVsIncome],
  );
  const filteredCashFlow = useMemo(
    () => ratioBlocks.cashFlowAndReturns.filter(it => matchesMetricSearch(it.label, it.id, metricQuery)),
    [metricQuery, ratioBlocks.cashFlowAndReturns],
  );
  const filteredSolvency = useMemo(
    () => ratioBlocks.solvency.filter(it => matchesMetricSearch(it.label, it.id, metricQuery)),
    [metricQuery, ratioBlocks.solvency],
  );
  const filteredLiquidity = useMemo(
    () => ratioBlocks.liquidity.filter(it => matchesMetricSearch(it.label, it.id, metricQuery)),
    [metricQuery, ratioBlocks.liquidity],
  );

  const filteredScores = useMemo(() => {
    const items = dossier?.uncle_stock_scores?.items || [];
    return items.filter(sc => matchesMetricSearch(sc.name, sc.category, metricQuery));
  }, [dossier, metricQuery]);

  const mosPct =
    dossier?.intrinsic_valuation?.summary?.corrected?.margin_of_safety_pct ??
    dossier?.intrinsic_valuation?.summary?.unclestock?.margin_of_safety_pct ??
    null;

  const verdict = useMemo(() => {
    if (mosPct === null) return { label: "Valorisation N/D", cls: styles.verdictFair };
    if (mosPct >= 15) return { label: `Sous-évaluée (+${mosPct.toFixed(1)} %)`, cls: styles.verdictUnder };
    if (mosPct <= -15) return { label: `Surévaluée (${mosPct.toFixed(1)} %)`, cls: styles.verdictOver };
    return { label: `Prix juste (${mosPct >= 0 ? "+" : ""}${mosPct.toFixed(1)} %)`, cls: styles.verdictFair };
  }, [mosPct]);

  const analysts = dossier?.stakeholders?.analysts;
  const usAdvice = dossier?.uncle_stock_scores?.summary?.advice_verified || null;
  const usAdviceCls = useMemo(() => {
    const low = (usAdvice || "").toLowerCase();
    if (low.includes("buy")) return styles.verdictUnder;
    if (low.includes("sell")) return styles.verdictOver;
    return styles.verdictFair;
  }, [usAdvice]);
  const newsItems = dossier?.news?.items || [];

  return (
    <div className={styles.root}>
      <FinanceHelpBanner
        storageId="cockpit"
        title="Comprendre le Cockpit Pro"
        summary="Tableau libre (Whiteboard), codes couleurs vert/rouge et navigation clavier ↑/↓"
        points={[
          {
            label: "Tableau libre (Whiteboard)",
            text: "Liste rapide enregistrée dans votre navigateur (incluse dans l'export .zip) pour comparer jusqu'à 30 titres sans toucher vos Watchlists.",
            termKey: "cockpit_whiteboard",
          },
          {
            label: "Codes couleurs",
            text: "Vert = score élevé (≥ 65/100) ou décote attractive ; Rouge = score faible (≤ 35/100) ou prime/vigilance.",
          },
          {
            label: "0 crédit API",
            text: "100 % alimenté par l'entrepôt local : utilisez ↑/↓ au clavier pour enchaîner instantanément vos valeurs.",
          },
        ]}
      />
      <FinanceCockpitTopTable
        watchlists={watchlists}
        savedScreeners={savedScreeners}
        activeSource={activeSource}
        onSelectSource={handleSelectSource}
        rows={rows}
        loading={rowsLoading}
        selectedSymbol={selectedSymbol}
        onSelectRow={handleSelectRow}
        onAddWhiteboardSymbol={handleAddWhiteboard}
        onRemoveWhiteboardSymbol={handleRemoveWhiteboard}
      />

      <section className={styles.bottomPane} aria-label="Cockpit détaillé de l'action">
        <div className={styles.stockHeaderBar}>
          <div className={styles.stockHeaderLeft}>
            <span className={styles.stockHeaderSym}>{selectedSymbol}</span>
            <h2 className={styles.stockHeaderName}>{dossier?.header?.name || selectedSymbol}</h2>
            {dossier?.header?.sector && (
              <span className={styles.stockHeaderMeta}>
                {dossier.header.sector}
                {dossier.header.industry ? ` · ${dossier.header.industry}` : ""}
              </span>
            )}
            {dossier?.capital_valuation?.price != null && (
              <span className={styles.stockHeaderMeta}>
                · <strong>{dossier.capital_valuation.price.toFixed(2)} {dossier.currency}</strong>
              </span>
            )}
          </div>

          <div className={styles.stockHeaderRight}>
            <div className={styles.sourceTabs} role="tablist" aria-label="Vue Cockpit">
              <button
                type="button"
                role="tab"
                aria-selected={cockpitSubTab === "overview"}
                className={`${styles.sourceTab} ${cockpitSubTab === "overview" ? styles.sourceTabActive : ""}`}
                onClick={() => setCockpitSubTab("overview")}
              >
                Vue d&apos;ensemble
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={cockpitSubTab === "metrics"}
                className={`${styles.sourceTab} ${cockpitSubTab === "metrics" ? styles.sourceTabActive : ""}`}
                onClick={() => setCockpitSubTab("metrics")}
              >
                Métriques
              </button>
            </div>

            <div className={styles.metricSearchWrap}>
              <Search size={13} className={styles.metricSearchIcon} />
              <input
                type="search"
                value={metricQuery}
                onChange={ev => setMetricQuery(ev.target.value)}
                placeholder="Rechercher une métrique… (ROIC, P/E, Piotroski)"
                className={styles.metricSearchInput}
                aria-label="Filtrer les scores et ratios"
              />
            </div>

            <button
              type="button"
              className={styles.openActionBtn}
              onClick={() => void handleFullReloadCockpit()}
              disabled={fullReloading || isOffline}
              title={
                isOffline
                  ? "Indisponible en mode hors-ligne"
                  : "Tout recharger pour ce titre (cours, fondamentaux, valorisations intrinsèques, scores et historique)"
              }
            >
              <RefreshCw size={13} className={fullReloading ? "spin" : ""} />{" "}
              {fullReloading ? "Rechargement…" : "Tout recharger"}
            </button>
            <button
              type="button"
              className={styles.openActionBtn}
              onClick={() =>
                void onOpenStock(selectedSymbol, dossier?.header?.name || selectedSymbol, "fundamentals")
              }
            >
              <ClipboardList size={13} /> Dossier complet
            </button>
            <button
              type="button"
              className={styles.openActionBtn}
              onClick={() =>
                void onOpenStock(selectedSymbol, dossier?.header?.name || selectedSymbol, "chart_tech")
              }
            >
              <LineChart size={13} /> Graphique Pro
            </button>
          </div>
        </div>

        {dossierLoading && !dossier ? (
          <div className={styles.loadingCenter}>
            <LoaderCircle size={20} className="spin" />
            <span>Chargement du cockpit pour {selectedSymbol}…</span>
          </div>
        ) : cockpitSubTab === "metrics" ? (
          <FinanceMetricsExplorer
            symbol={selectedSymbol}
            dossier={dossier}
            annualHistory={annualHistory}
            externalSearchQuery={metricQuery}
          />
        ) : (
          <div className={styles.cockpitGrid}>
            {/* COLONNE 1 : Verdict + Recommandations analystes + 31 Scores Uncle Stock */}
            <div className={styles.colStack}>
              <div className={`${styles.verdictPill} ${verdict.cls}`}>
                <span>{verdict.label}</span>
                {dossier?.header?.ih_score != null && <span>IH {dossier.header.ih_score.toFixed(1)}/9</span>}
              </div>
              {usAdvice && usAdvice !== "Indisponible" && (
                <div
                  className={`${styles.verdictPill} ${usAdviceCls}`}
                  title="Signal synthétique Uncle Stock (basé sur Uncle Stock Score + décote VI + momentum)"
                >
                  <span>Signal Uncle Stock</span>
                  <span>{usAdvice}</span>
                </div>
              )}

              {analysts && (analysts.total > 0 || (analysts.trend_history && analysts.trend_history.length > 0)) && (
                <div className={styles.panelCard}>
                  <h3 className={styles.panelTitle}>
                    Analystes ({analysts.total})
                    {analysts.target_price != null ? ` · Obj. ${analysts.target_price.toFixed(1)}` : ""}
                  </h3>
                  {analysts.trend_history && analysts.trend_history.length > 1 ? (
                    <table className={styles.analystTable}>
                      <thead>
                        <tr>
                          <th>[Analystes]</th>
                          {analysts.trend_history.map(p => (
                            <th key={p.period}>{p.period}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        <tr>
                          <td>1. Strong buy</td>
                          {analysts.trend_history.map(p => (
                            <td key={p.period} className={styles.valGood}>{p.strong_buy}</td>
                          ))}
                        </tr>
                        <tr>
                          <td>2. Buy</td>
                          {analysts.trend_history.map(p => (
                            <td key={p.period} className={styles.valGood}>{p.buy}</td>
                          ))}
                        </tr>
                        <tr>
                          <td>3. Hold</td>
                          {analysts.trend_history.map(p => (
                            <td key={p.period}>{p.hold}</td>
                          ))}
                        </tr>
                        <tr>
                          <td>4. Sell</td>
                          {analysts.trend_history.map(p => (
                            <td key={p.period} className={styles.valBad}>{p.sell}</td>
                          ))}
                        </tr>
                        <tr>
                          <td>5. Strong sell</td>
                          {analysts.trend_history.map(p => (
                            <td key={p.period} className={styles.valBad}>{p.strong_sell}</td>
                          ))}
                        </tr>
                        <tr>
                          <td><strong>Note moy.</strong></td>
                          {analysts.trend_history.map(p => (
                            <td key={p.period}><strong>{p.avg_reco != null ? p.avg_reco.toFixed(2) : "—"}</strong></td>
                          ))}
                        </tr>
                      </tbody>
                    </table>
                  ) : (
                    <div className={styles.kvList}>
                      <div className={styles.kvRow}>
                        <span className={styles.kvLabel}>1. Strong Buy</span>
                        <span className={`${styles.kvVal} ${styles.valGood}`}>{analysts.strong_buy}</span>
                      </div>
                      <div className={styles.kvRow}>
                        <span className={styles.kvLabel}>2. Buy</span>
                        <span className={`${styles.kvVal} ${styles.valGood}`}>{analysts.buy}</span>
                      </div>
                      <div className={styles.kvRow}>
                        <span className={styles.kvLabel}>3. Hold</span>
                        <span className={styles.kvVal}>{analysts.hold}</span>
                      </div>
                      <div className={styles.kvRow}>
                        <span className={styles.kvLabel}>4. Sell</span>
                        <span className={`${styles.kvVal} ${styles.valBad}`}>{analysts.sell}</span>
                      </div>
                      <div className={styles.kvRow}>
                        <span className={styles.kvLabel}>5. Strong Sell</span>
                        <span className={`${styles.kvVal} ${styles.valBad}`}>{analysts.strong_sell}</span>
                      </div>
                      {analysts.rating != null && (
                        <div className={styles.kvRow}>
                          <span className={styles.kvLabel}>Note moyenne</span>
                          <span className={styles.kvVal}>{analysts.rating.toFixed(2)}</span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              <div className={styles.panelCard}>
                <h3 className={styles.panelTitle}>Scores Uncle Stock ({filteredScores.length})</h3>
                <div className={`${styles.kvList} ${styles.scoresScroll}`}>
                  {filteredScores.map(sc => {
                    const norm = sc.verified?.normalized_score;
                    const toneCls =
                      typeof norm === "number"
                        ? norm >= 65
                          ? styles.valGood
                          : norm <= 35
                            ? styles.valBad
                            : styles.valNeutral
                        : styles.valNeutral;
                    return (
                      <div
                        key={sc.id}
                        className={styles.kvRow}
                        title={sc.verified?.summary || sc.name}
                      >
                        <span className={styles.kvLabel}>{sc.name}</span>
                        <span className={`${styles.kvVal} ${toneCls}`}>
                          {sc.verified?.display_value || "—"}
                        </span>
                      </div>
                    );
                  })}
                  {filteredScores.length === 0 && (
                    <span className={styles.kvLabel}>Aucun score correspondant.</span>
                  )}
                </div>
              </div>

              {filteredSolvency.length > 0 && (
                <div className={styles.panelCard}>
                  <h3 className={styles.panelTitle}>Solvabilité (Solvency)</h3>
                  <div className={styles.kvList}>
                    {filteredSolvency.map(it => (
                      <div key={it.id} className={styles.kvRow}>
                        <span className={styles.kvLabel}>{it.label}</span>
                        <span
                          className={`${styles.kvVal} ${
                            it.tone === "good" ? styles.valGood : it.tone === "bad" ? styles.valBad : styles.valNeutral
                          }`}
                        >
                          {it.valueText}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {filteredLiquidity.length > 0 && (
                <div className={styles.panelCard}>
                  <h3 className={styles.panelTitle}>Liquidité (Liquidity)</h3>
                  <div className={styles.kvList}>
                    {filteredLiquidity.map(it => (
                      <div key={it.id} className={styles.kvRow}>
                        <span className={styles.kvLabel}>{it.label}</span>
                        <span
                          className={`${styles.kvVal} ${
                            it.tone === "good" ? styles.valGood : it.tone === "bad" ? styles.valBad : styles.valNeutral
                          }`}
                        >
                          {it.valueText}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* COLONNE 2 : Description + Valeur de marché vs Revenus + Cash-Flow */}
            <div className={styles.colStack}>
              {dossier?.header?.description && (
                <div className={styles.panelCard}>
                  <h3 className={styles.panelTitle}>Profil Société</h3>
                  <p className={styles.descText}>{dossier.header.description}</p>
                </div>
              )}

              <div className={styles.panelCard}>
                <h3 className={styles.panelTitle}>Valeur de marché vs Revenus</h3>
                <div className={styles.kvList}>
                  {filteredValuation.map(it => (
                    <div key={it.id} className={styles.kvRow}>
                      <span className={styles.kvLabel}>{it.label}</span>
                      <span
                        className={`${styles.kvVal} ${
                          it.tone === "good" ? styles.valGood : it.tone === "bad" ? styles.valBad : styles.valNeutral
                        }`}
                      >
                        {it.valueText}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className={styles.panelCard}>
                <h3 className={styles.panelTitle}>Rentabilité &amp; Marges</h3>
                <div className={styles.kvList}>
                  {filteredCashFlow.map(it => (
                    <div key={it.id} className={styles.kvRow}>
                      <span className={styles.kvLabel}>{it.label}</span>
                      <span
                        className={`${styles.kvVal} ${
                          it.tone === "good" ? styles.valGood : it.tone === "bad" ? styles.valBad : styles.valNeutral
                        }`}
                      >
                        {it.valueText}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* COLONNE 3 : 2 Graphiques historiques empilés */}
            <div className={styles.colStack}>
              <FinanceCockpitCharts
                dataset={chartDataset}
                currency={dossier?.reporting_currency || dossier?.currency || "EUR"}
              />
            </div>

            {/* COLONNE 4 : News en direct du titre */}
            <aside className={styles.newsCol} aria-label="Actualités du titre">
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6, flexWrap: "wrap" }}>
                <h3 className={styles.panelTitle} style={{ margin: 0 }}>News ({newsItems.length})</h3>
                <FinanceNewsOpinionBanner opinion={dossier?.news?.opinion} compact />
              </div>
              {newsItems.length === 0 ? (
                <span className={styles.newsMeta}>Aucune actualité récente en cache pour ce titre.</span>
              ) : (
                newsItems.slice(0, 15).map((item, idx) => {
                  const safeUrl = isSafeHttpUrl(item.url) ? item.url : "";
                  return (
                    <article key={`${item.url}-${idx}`} className={styles.newsItem}>
                      {safeUrl ? (
                        <a
                          href={safeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={styles.newsLink}
                        >
                          <span>{item.title}</span>
                          <ExternalLink size={11} style={{ flexShrink: 0, marginTop: 2 }} />
                        </a>
                      ) : (
                        <span className={styles.newsLink}>{item.title}</span>
                      )}
                      {item.snippet && <p className={styles.newsSnippet}>{item.snippet}</p>}
                      <span className={styles.newsMeta}>
                        {item.source}
                        {item.published_at ? ` · ${item.published_at.slice(0, 10)}` : ""}
                      </span>
                    </article>
                  );
                })
              )}
            </aside>
          </div>
        )}
      </section>
    </div>
  );
}
