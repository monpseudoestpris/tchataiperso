"use client";

import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Flame,
  Grid2x2,
  LayoutGrid,
  RefreshCw,
  SlidersHorizontal,
  Table2,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import { Fragment, useEffect, useMemo, useState } from "react";

import {
  AGGREGATION_MODES,
  classifyHeatmapTone,
  formatCompactMarketCap,
  formatSignedPct,
  getPerfForHorizon,
  HEATMAP_HORIZONS,
  type HeatmapHorizon,
  type SectorAggregationMode,
} from "@/lib/finance-market-heatmap";
import {
  fetchFinanceSectorHeatmap,
  type SectorHeatmapResponse,
  type SectorHeatmapRow,
} from "@/lib/finance-markets-api";
import {
  loadCachedSectorHeatmap,
  saveCachedSectorHeatmap,
} from "@/lib/finance-markets-offline-cache";

import styles from "./finance-sectors-panel.module.css";

type ViewMode = "matrix" | "tiles";

const CAP_OPTIONS: ReadonlyArray<{ id: string; label: string }> = [
  { id: "all", label: "Toutes caps" },
  { id: "mega", label: "Mega Cap" },
  { id: "large", label: "Large Cap" },
  { id: "mid", label: "Mid Cap" },
  { id: "small", label: "Small Cap" },
];

const LEGEND_ITEMS: ReadonlyArray<{ tone: string; label: string }> = [
  { tone: "strong_neg", label: "Forte baisse" },
  { tone: "neg", label: "Baisse" },
  { tone: "mild_neg", label: "Repli" },
  { tone: "neutral", label: "Neutre" },
  { tone: "mild_pos", label: "Hausse mod." },
  { tone: "pos", label: "Hausse" },
  { tone: "strong_pos", label: "Porteur ++" },
];

type Props = {
  onSelectSymbol: (symbol: string) => void;
  onOpenScreenerSector: (sector: string) => void;
  onOpenDataSync?: () => void;
};

export function FinanceSectorsPanel({
  onSelectSymbol,
  onOpenScreenerSector,
  onOpenDataSync,
}: Props) {
  const [mode, setMode] = useState<SectorAggregationMode>("cap_weighted");
  const [scope, setScope] = useState<string>("all");
  const [cap, setCap] = useState<string>("all");
  const [sortHorizon, setSortHorizon] = useState<HeatmapHorizon>("1m");
  const [sortDir, setSortDir] = useState<"desc" | "asc">("desc");
  const [viewMode, setViewMode] = useState<ViewMode>("matrix");
  const [expandedSector, setExpandedSector] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const [payload, setPayload] = useState<SectorHeatmapResponse | null>(() =>
    loadCachedSectorHeatmap("all", "all", "cap_weighted"),
  );
  const [loading, setLoading] = useState(
    () => !loadCachedSectorHeatmap("all", "all", "cap_weighted"),
  );
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    const cached = loadCachedSectorHeatmap(scope, cap, mode);

    fetchFinanceSectorHeatmap({ mode, scope, cap, sortHorizon }, controller.signal)
      .then((res) => {
        if (!cancelled) {
          if (res.sectors.length > 0) {
            saveCachedSectorHeatmap(res);
            setPayload(res);
          } else if (cached) {
            setPayload(cached);
          } else {
            setPayload(res);
          }
          setError(null);
          setLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (cancelled || controller.signal.aborted) return;
        if (cached) {
          setPayload(cached);
          setError(null);
        } else {
          setError(
            err instanceof Error
              ? err.message
              : "Impossible de charger les tendances sectorielles.",
          );
        }
        setLoading(false);
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [mode, scope, cap, sortHorizon, reloadTick]);

  const sortedSectors = useMemo<SectorHeatmapRow[]>(() => {
    const rows = payload?.sectors ?? [];
    const copy = [...rows];
    copy.sort((a, b) => {
      const av = getPerfForHorizon(a, sortHorizon);
      const bv = getPerfForHorizon(b, sortHorizon);
      if (av === null && bv === null) return b.stock_count - a.stock_count;
      if (av === null) return 1;
      if (bv === null) return -1;
      return sortDir === "desc" ? bv - av : av - bv;
    });
    return copy;
  }, [payload, sortHorizon, sortDir]);

  const selectedSectorRow = useMemo(
    () => sortedSectors.find((s) => s.sector === expandedSector) ?? null,
    [sortedSectors, expandedSector],
  );

  function handleSortColumn(horizon: HeatmapHorizon) {
    if (sortHorizon === horizon) {
      setSortDir((prev) => (prev === "desc" ? "asc" : "desc"));
    } else {
      setSortHorizon(horizon);
      setSortDir("desc");
    }
  }

  function triggerReload() {
    setLoading(true);
    setError(null);
    setReloadTick((t) => t + 1);
  }

  function toggleSector(sectorName: string) {
    setExpandedSector((prev) => (prev === sectorName ? null : sectorName));
  }

  function renderSectorDetail(sec: SectorHeatmapRow) {
    return (
      <div className={styles.detailBox}>
        <div className={styles.detailHeader}>
          <h4 className={styles.detailTitle}>
            {sec.label_fr} · {sec.stock_count} actions · Cap. totale{" "}
            {formatCompactMarketCap(sec.total_market_cap)}
          </h4>
          <button
            type="button"
            className={styles.screenerBtn}
            onClick={() => onOpenScreenerSector(sec.sector)}
          >
            <SlidersHorizontal size={14} aria-hidden="true" />
            <span>Ouvrir dans le Screener</span>
          </button>
        </div>

        <div className={styles.topFlopGrid}>
          <div className={styles.stockListCard}>
            <h5 className={styles.stockListTitle}>
              <TrendingUp size={14} aria-hidden="true" />
              <span>Top 5 ({sortHorizon.toUpperCase()})</span>
            </h5>
            {sec.top_stocks.length === 0 ? (
              <span className={styles.sectorMeta}>Aucune donnée sur cet horizon.</span>
            ) : (
              sec.top_stocks.map((st) => {
                const perf = getPerfForHorizon(st, sortHorizon);
                const tone = classifyHeatmapTone(perf, sortHorizon);
                return (
                  <button
                    key={st.symbol}
                    type="button"
                    className={styles.stockRowBtn}
                    onClick={() => onSelectSymbol(st.symbol)}
                  >
                    <span className={styles.stockIdentity}>
                      <span className={styles.stockSym}>{st.symbol}</span>
                      <span className={styles.stockName}>{st.name}</span>
                    </span>
                    <span className={`${styles.miniHeatBadge} ${styles.heatCell}`} data-tone={tone}>
                      {formatSignedPct(perf)}
                    </span>
                  </button>
                );
              })
            )}
          </div>

          <div className={styles.stockListCard}>
            <h5 className={styles.stockListTitle}>
              <TrendingDown size={14} aria-hidden="true" />
              <span>Flop 5 ({sortHorizon.toUpperCase()})</span>
            </h5>
            {sec.flop_stocks.length === 0 ? (
              <span className={styles.sectorMeta}>Aucune donnée sur cet horizon.</span>
            ) : (
              sec.flop_stocks.map((st) => {
                const perf = getPerfForHorizon(st, sortHorizon);
                const tone = classifyHeatmapTone(perf, sortHorizon);
                return (
                  <button
                    key={st.symbol}
                    type="button"
                    className={styles.stockRowBtn}
                    onClick={() => onSelectSymbol(st.symbol)}
                  >
                    <span className={styles.stockIdentity}>
                      <span className={styles.stockSym}>{st.symbol}</span>
                      <span className={styles.stockName}>{st.name}</span>
                    </span>
                    <span className={`${styles.miniHeatBadge} ${styles.heatCell}`} data-tone={tone}>
                      {formatSignedPct(perf)}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {sec.industries.length > 0 && (
          <div className={styles.industriesWrap}>
            <table className={styles.matrixTable}>
              <thead>
                <tr>
                  <th>Sous-secteur / Industrie</th>
                  <th className={styles.numCol}>Titres</th>
                  {HEATMAP_HORIZONS.map(({ key: horizonId, shortLabel }) => (
                    <th key={horizonId} className={styles.numCol}>
                      {shortLabel}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sec.industries.map((ind) => (
                  <tr key={ind.industry}>
                    <td>
                      <span className={styles.sectorLabel}>{ind.industry}</span>
                    </td>
                    <td className={styles.breadthCell}>{ind.stock_count}</td>
                    {HEATMAP_HORIZONS.map(({ key: horizonId }) => {
                      const val = getPerfForHorizon(ind, horizonId);
                      const tone = classifyHeatmapTone(val, horizonId);
                      return (
                        <td key={horizonId}>
                          <div className={styles.heatCell} data-tone={tone}>
                            {formatSignedPct(val)}
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    );
  }

  return (
    <section className={styles.panel} aria-label="Tendances sectorielles">
      <div className={styles.toolbar}>
        <div className={styles.titleBlock}>
          <h3 className={styles.title}>
            <Flame size={17} aria-hidden="true" />
            <span>Heatmap des Tendances Sectorielles</span>
          </h3>
          <p className={styles.subtitle}>
            {payload
              ? `${payload.total_stocks.toLocaleString("fr-FR")} actions réparties sur ${payload.sector_count} secteurs · 0 crédit EODHD`
              : "Agrégation locale des performances par secteur GICS"}
          </p>
        </div>

        <div className={styles.toolbarGroup}>
          <select
            className={styles.select}
            aria-label="Périmètre géographique ou indice"
            value={scope}
            onChange={(e) => {
              setLoading(true);
              setScope(e.target.value);
            }}
          >
            {(payload?.available_scopes ?? [
              { key: "all", label: "Monde (Tout)", kind: "zone" },
              { key: "US", label: "États-Unis", kind: "zone" },
              { key: "Europe", label: "Europe", kind: "zone" },
              { key: "France", label: "France", kind: "country" },
              { key: "CAC40", label: "CAC 40", kind: "index" },
              { key: "SP500", label: "S&P 500", kind: "index" },
            ]).map(({ key: scopeId, label }) => (
              <option key={scopeId} value={scopeId}>
                {label}
              </option>
            ))}
          </select>

          <select
            className={styles.select}
            aria-label="Taille de capitalisation"
            value={cap}
            onChange={(e) => {
              setLoading(true);
              setCap(e.target.value);
            }}
          >
            {CAP_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>

          <div className={styles.segmented} role="group" aria-label="Mode d'agrégation">
            {AGGREGATION_MODES.map(({ key: modeId, label, description }) => (
              <button
                key={modeId}
                type="button"
                title={description}
                className={`${styles.segBtn} ${mode === modeId ? styles.segBtnActive : ""}`}
                onClick={() => {
                  if (mode !== modeId) {
                    setLoading(true);
                    setMode(modeId);
                  }
                }}
              >
                {label}
              </button>
            ))}
          </div>

          <div className={styles.segmented} role="group" aria-label="Type de vue">
            <button
              type="button"
              className={`${styles.segBtn} ${viewMode === "matrix" ? styles.segBtnActive : ""}`}
              onClick={() => setViewMode("matrix")}
              title="Vue Matrice multi-horizons"
            >
              <Table2 size={14} aria-hidden="true" />
              <span>Matrice</span>
            </button>
            <button
              type="button"
              className={`${styles.segBtn} ${viewMode === "tiles" ? styles.segBtnActive : ""}`}
              onClick={() => setViewMode("tiles")}
              title="Vue Tuiles colorées par horizon"
            >
              <LayoutGrid size={14} aria-hidden="true" />
              <span>Tuiles</span>
            </button>
          </div>

          <button
            type="button"
            className={styles.iconBtn}
            onClick={triggerReload}
            disabled={loading}
            title="Recalculer les tendances sectorielles"
          >
            <RefreshCw size={14} className={loading ? styles.spin : ""} aria-hidden="true" />
            <span>Actualiser</span>
          </button>
        </div>
      </div>

      <div className={styles.legendRow}>
        <div className={styles.legendScale}>
          <span>Échelle (seuils adaptés par horizon) :</span>
          {LEGEND_ITEMS.map((item) => (
            <span key={item.tone} className={styles.legendSwatch} data-tone={item.tone}>
              {item.label}
            </span>
          ))}
        </div>
        {viewMode === "tiles" && (
          <div className={styles.segmented} role="group" aria-label="Horizon des tuiles">
            {HEATMAP_HORIZONS.map(({ key: horizonId, shortLabel }) => (
              <button
                key={horizonId}
                type="button"
                className={`${styles.segBtn} ${sortHorizon === horizonId ? styles.segBtnActive : ""}`}
                onClick={() => setSortHorizon(horizonId)}
              >
                {shortLabel}
              </button>
            ))}
          </div>
        )}
      </div>

      {error && (
        <div className={styles.errorBox} role="alert">
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            <AlertTriangle size={16} aria-hidden="true" />
            {error}
          </span>
          <button type="button" className={styles.iconBtn} onClick={triggerReload}>
            Réessayer
          </button>
        </div>
      )}

      {loading && !payload ? (
        <div className={styles.stateBox}>
          <RefreshCw size={22} className={styles.spin} aria-hidden="true" />
          <span>Calcul des tendances sectorielles en cours…</span>
        </div>
      ) : sortedSectors.length === 0 ? (
        <div className={styles.stateBox}>
          <Grid2x2 size={24} aria-hidden="true" />
          <strong>Aucune donnée sectorielle disponible sur ce périmètre.</strong>
          <span>
            Synchronisez d&apos;abord un marché ou un indice dans l&apos;onglet Synchro pour peupler le Screener.
          </span>
          {onOpenDataSync && (
            <button type="button" className={styles.screenerBtn} onClick={onOpenDataSync}>
              Ouvrir Synchro
            </button>
          )}
        </div>
      ) : viewMode === "matrix" ? (
        <div className={styles.tableWrap}>
          <table className={styles.matrixTable}>
            <thead>
              <tr>
                <th>Secteur (cliquer pour déplier)</th>
                <th className={styles.numCol}>Actions</th>
                {HEATMAP_HORIZONS.map(({ key: horizonId, label, shortLabel }) => {
                  const isSorted = sortHorizon === horizonId;
                  return (
                    <th key={horizonId} className={styles.numCol}>
                      <button
                        type="button"
                        className={styles.sortThBtn}
                        onClick={() => handleSortColumn(horizonId)}
                        title={`Trier par performance ${label}`}
                      >
                        <span>{shortLabel}</span>
                        {isSorted &&
                          (sortDir === "desc" ? (
                            <ArrowDown size={12} aria-hidden="true" />
                          ) : (
                            <ArrowUp size={12} aria-hidden="true" />
                          ))}
                      </button>
                    </th>
                  );
                })}
                <th className={styles.numCol} title="Pourcentage d'actions du secteur en hausse sur 1 mois">
                  % Haussières (1M)
                </th>
              </tr>
            </thead>
            <tbody>
              {sortedSectors.map((sec) => {
                const isExpanded = expandedSector === sec.sector;
                return (
                  <Fragment key={sec.sector}>
                    <tr
                      className={`${styles.sectorRow} ${isExpanded ? styles.sectorRowExpanded : ""}`}
                      onClick={() => toggleSector(sec.sector)}
                    >
                      <td className={styles.sectorNameCell}>
                        <div className={styles.sectorNameInner}>
                          {isExpanded ? (
                            <ChevronDown size={15} aria-hidden="true" />
                          ) : (
                            <ChevronRight size={15} aria-hidden="true" />
                          )}
                          <div>
                            <div className={styles.sectorLabel}>{sec.label_fr}</div>
                            <div className={styles.sectorMeta}>
                              {formatCompactMarketCap(sec.total_market_cap)} cap.
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className={styles.breadthCell}>{sec.stock_count}</td>
                      {HEATMAP_HORIZONS.map(({ key: horizonId }) => {
                        const val = getPerfForHorizon(sec, horizonId);
                        const tone = classifyHeatmapTone(val, horizonId);
                        return (
                          <td key={horizonId}>
                            <div className={styles.heatCell} data-tone={tone}>
                              {formatSignedPct(val)}
                            </div>
                          </td>
                        );
                      })}
                      <td className={styles.breadthCell}>
                        {sec.breadth_1m_pct !== null ? `${sec.breadth_1m_pct.toFixed(0)} %` : "—"}
                      </td>
                    </tr>
                    {isExpanded && (
                      <tr>
                        <td colSpan={HEATMAP_HORIZONS.length + 3}>{renderSectorDetail(sec)}</td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <>
          <div className={styles.tilesGrid}>
            {sortedSectors.map((sec) => {
              const perf = getPerfForHorizon(sec, sortHorizon);
              const tone = classifyHeatmapTone(perf, sortHorizon);
              const isSelected = expandedSector === sec.sector;
              return (
                <button
                  key={sec.sector}
                  type="button"
                  className={`${styles.tileCard} ${styles.heatCell} ${isSelected ? styles.tileCardSelected : ""}`}
                  data-tone={tone}
                  onClick={() => toggleSector(sec.sector)}
                >
                  <div className={styles.tileHeader}>
                    <span className={styles.tileName}>{sec.label_fr}</span>
                    <span className={styles.tileCount}>{sec.stock_count} tit.</span>
                  </div>
                  <div className={styles.tilePerf}>{formatSignedPct(perf)}</div>
                  <div className={styles.tileFooter}>
                    <span>
                      {sec.breadth_1m_pct !== null
                        ? `${sec.breadth_1m_pct.toFixed(0)} % en hausse (1M)`
                        : "—"}
                    </span>
                    <span>{formatCompactMarketCap(sec.total_market_cap)}</span>
                  </div>
                </button>
              );
            })}
          </div>
          {selectedSectorRow && renderSectorDetail(selectedSectorRow)}
        </>
      )}
    </section>
  );
}
