"use client";

import {
  AlertTriangle,
  Bug,
  Calculator,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  LoaderCircle,
  RefreshCw,
  Search,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type FocusEvent, type MouseEvent } from "react";

import {
  fetchFinanceDebugFundamentals,
  formatDebugReportMarkdown,
  type FinanceDebugCategory,
  type FinanceDebugFundamentalsResponse,
  type FinanceDebugHistoryPoint,
  type FinanceDebugMetric,
  type FinanceDebugMetricSource,
} from "@/lib/finance-debug-api";

import { FinanceDebugCalcModal } from "./finance-debug-calc-modal";
import styles from "./finance-debug-panel.module.css";

type StatusFilter = "all" | "ok" | "missing" | "mismatch";

type HoveredCalcState = {
  label: string;
  periodLabel: string;
  formula: string;
  calculation: string;
  operandsPreview: string | null;
  rawText: string | null;
  screenerText: string | null;
  top: number;
  left: number;
};

const SOURCE_LABELS: Record<FinanceDebugMetricSource, string> = {
  dossier: "Dossier",
  screener: "Screener",
  scores: "Scores",
  intrinsic: "Intrinsèque",
  catalog_508: "Cat. 508",
  statement: "État brut",
};

function formatRawNumeric(val: FinanceDebugMetric["raw_value"]): string | null {
  if (val == null || typeof val === "boolean" || typeof val === "string") return null;
  if (!Number.isFinite(val)) return null;
  return String(val);
}

export function FinanceDebugPanel({
  symbol,
  isActive,
}: {
  symbol: string;
  isActive: boolean;
}) {
  const [data, setData] = useState<FinanceDebugFundamentalsResponse | null>(null);
  const [loadedSymbol, setLoadedSymbol] = useState<string>("");
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [query, setQuery] = useState("");
  const [selectedCat, setSelectedCat] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [includeCatalog508, setIncludeCatalog508] = useState(false);
  const [collapsedCats, setCollapsedCats] = useState<Record<string, boolean>>({});
  const [copiedMode, setCopiedMode] = useState<"md" | "json" | null>(null);
  const [hoveredCalc, setHoveredCalc] = useState<HoveredCalcState | null>(null);
  const [modalTarget, setModalTarget] = useState<{
    metric: FinanceDebugMetric;
    year: string | null;
  } | null>(null);

  const openCalcTooltip = useCallback(
    (
      event: MouseEvent<HTMLElement> | FocusEvent<HTMLElement>,
      info: Omit<HoveredCalcState, "top" | "left">,
    ) => {
      if (!info.formula && !info.calculation && !info.rawText) return;
      const rect = event.currentTarget.getBoundingClientRect();
      const tooltipWidth = 360;
      const margin = 12;
      const estimatedHeight = 148;
      const showAbove = rect.bottom + estimatedHeight + margin > window.innerHeight && rect.top > estimatedHeight;
      const top = showAbove ? Math.max(margin, rect.top - estimatedHeight - 6) : Math.min(window.innerHeight - estimatedHeight - margin, rect.bottom + 8);
      const rawLeft = rect.left + rect.width / 2 - tooltipWidth / 2;
      const left = Math.max(margin, Math.min(window.innerWidth - tooltipWidth - margin, rawLeft));
      setHoveredCalc({ ...info, top, left });
    },
    [],
  );

  const closeCalcTooltip = useCallback(() => {
    setHoveredCalc(null);
  }, []);

  const loading = refreshing || (isActive && Boolean(symbol) && loadedSymbol !== symbol);

  const triggerLoad = useCallback(
    async (refresh = false) => {
      if (!symbol) return;
      setRefreshing(true);
      setError(null);
      try {
        const res = await fetchFinanceDebugFundamentals(symbol, refresh);
        setData(res);
        setLoadedSymbol(symbol);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Erreur lors du chargement de l'audit fondamentaux.";
        setError(msg);
        setLoadedSymbol(symbol);
      } finally {
        setRefreshing(false);
      }
    },
    [symbol],
  );

  useEffect(() => {
    if (!isActive || !symbol) return;
    const controller = new AbortController();
    fetchFinanceDebugFundamentals(symbol, false, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) {
          setData(res);
          setLoadedSymbol(symbol);
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        const msg = err instanceof Error ? err.message : "Erreur lors du chargement de l'audit fondamentaux.";
        setError(msg);
        setLoadedSymbol(symbol);
      });
    return () => controller.abort();
  }, [isActive, symbol]);

  const visibleCategories: FinanceDebugCategory[] = useMemo(() => {
    if (!data) return [];
    const q = query.trim().toLowerCase();
    return data.categories
      .filter((cat) => includeCatalog508 || cat.id !== "catalog_508")
      .filter((cat) => selectedCat === "all" || cat.id === selectedCat)
      .map((cat) => {
        const filtered = cat.metrics.filter((m) => {
          if (statusFilter !== "all" && m.status !== statusFilter) return false;
          if (!q) return true;
          const hay = `${m.label} ${m.metric_id} ${m.sub_category} ${m.formula} ${m.substitution} ${m.notes}`.toLowerCase();
          return hay.includes(q);
        });
        return { ...cat, metrics: filtered };
      })
      .filter((cat) => cat.metrics.length > 0);
  }, [data, includeCatalog508, selectedCat, statusFilter, query]);

  const totalDisplayed = useMemo(
    () => visibleCategories.reduce((acc, c) => acc + c.metrics.length, 0),
    [visibleCategories],
  );

  const handleCopy = async (mode: "md" | "json") => {
    if (!data) return;
    const text =
      mode === "json"
        ? JSON.stringify(data, null, 2)
        : formatDebugReportMarkdown(data, visibleCategories);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedMode(mode);
      window.setTimeout(() => setCopiedMode(null), 1800);
    } catch {
      setError("Impossible de copier dans le presse-papiers.");
    }
  };

  const toggleAllCategories = (collapse: boolean) => {
    if (!data) return;
    const next: Record<string, boolean> = {};
    for (const c of data.categories) next[c.id] = collapse;
    setCollapsedCats(next);
  };

  if (loading && !data) {
    return (
      <div className={styles.stateBox}>
        <LoaderCircle size={22} className="spin" />
        <div className={styles.stateTitle}>Assemblage de l&apos;audit fondamental pour {symbol}…</div>
        <div>Chargement du dossier, des formules, des substitutions et du snapshot Screener.</div>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className={styles.stateBox}>
        <AlertTriangle size={22} />
        <div className={styles.stateTitle}>Audit indisponible</div>
        <div>{error}</div>
        <button type="button" className={styles.actionBtn} onClick={() => void triggerLoad(false)}>
          <RefreshCw size={14} />
          <span>Réessayer</span>
        </button>
      </div>
    );
  }

  if (!data) {
    return (
      <div className={styles.stateBox}>
        <Bug size={22} />
        <div className={styles.stateTitle}>Aucun titre chargé</div>
        <div>Sélectionnez une valeur boursière pour inspecter toutes ses métriques fondamentales.</div>
      </div>
    );
  }

  const allCollapsed =
    visibleCategories.length > 0 && visibleCategories.every((c) => Boolean(collapsedCats[c.id]));
  const historyYears = (data.history_years && data.history_years.length > 0
    ? data.history_years
    : data.fiscal_years.slice(-5)
  ).slice(-5);

  return (
    <div className={styles.root}>
      <section className={styles.headerCard}>
        <div className={styles.headerTop}>
          <div className={styles.titleRow}>
            <div className={styles.titleIcon}>
              <Bug size={17} />
            </div>
            <div className={styles.titleText}>
              <div className={styles.titleLine}>
                <h3>
                  Audit Fondamentaux — {data.name} ({data.symbol})
                </h3>
              </div>
              <p className={styles.subtitle}>
                Devise : <strong>{data.currency}</strong> · Source :{" "}
                <strong>{data.source_label || data.source_provider || "—"}</strong> · Dernier exercice :{" "}
                <strong>{data.latest_fiscal_year || "—"}</strong> · Snapshot Screener :{" "}
                <strong>{data.screener_snapshot_present ? "Présent" : "Absent"}</strong>
                {data.screener_computed_at ? ` (${data.screener_computed_at.slice(0, 16).replace("T", " ")})` : ""}
              </p>
            </div>
          </div>

          <div className={styles.headerActions}>
            <button
              type="button"
              className={styles.actionBtn}
              onClick={() => toggleAllCategories(!allCollapsed)}
            >
              {allCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
              <span>{allCollapsed ? "Tout déplier" : "Tout replier"}</span>
            </button>
            <button
              type="button"
              className={styles.actionBtn}
              onClick={() => void handleCopy("md")}
            >
              {copiedMode === "md" ? <Check size={14} /> : <Copy size={14} />}
              <span>{copiedMode === "md" ? "Markdown copié" : "Copier MD"}</span>
            </button>
            <button
              type="button"
              className={styles.actionBtn}
              onClick={() => void handleCopy("json")}
            >
              {copiedMode === "json" ? <Check size={14} /> : <Copy size={14} />}
              <span>{copiedMode === "json" ? "JSON copié" : "Copier JSON"}</span>
            </button>
            <button
              type="button"
              className={styles.actionBtn}
              disabled={loading}
              onClick={() => void triggerLoad(true)}
              title="Recalculer l'audit depuis les données à jour"
            >
              <RefreshCw size={14} className={loading ? "spin" : ""} />
              <span>Actualiser</span>
            </button>
          </div>
        </div>

        {error && (
          <div className={styles.notesLine} role="alert">
            <AlertTriangle size={13} style={{ display: "inline", marginRight: 5 }} />
            {error}
          </div>
        )}

        <div className={styles.kpiStrip}>
          <div className={styles.kpiBox}>
            <span className={styles.kpiLabel}>Métriques cœur</span>
            <span className={styles.kpiValue}>{data.summary.total}</span>
          </div>
          <div className={styles.kpiBox}>
            <span className={styles.kpiLabel}>Calculées (OK)</span>
            <span className={`${styles.kpiValue} ${styles.kpiOk}`}>{data.summary.ok}</span>
          </div>
          <div className={styles.kpiBox}>
            <span className={styles.kpiLabel}>Manquantes (null)</span>
            <span className={`${styles.kpiValue} ${styles.kpiWarn}`}>{data.summary.missing}</span>
          </div>
          <div className={styles.kpiBox}>
            <span className={styles.kpiLabel}>Écarts Dossier ↔ Screener</span>
            <span
              className={`${styles.kpiValue} ${data.summary.mismatch > 0 ? styles.kpiDanger : styles.kpiOk}`}
            >
              {data.summary.mismatch}
            </span>
          </div>
          <div className={styles.kpiBox}>
            <span className={styles.kpiLabel}>Catalogue 508</span>
            <span className={styles.kpiValue}>
              {data.summary.catalog_508_computed} / {data.summary.catalog_508_total}
            </span>
          </div>
        </div>
      </section>

      <section className={styles.controlsBar}>
        <div className={styles.controlsRow}>
          <div className={styles.searchWrap}>
            <Search size={14} className={styles.searchIcon} />
            <input
              type="search"
              className={styles.searchInput}
              placeholder="Filtrer par nom, identifiant (ex. roic, pe_ttm, ev_ebit), formule…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>

          <div className={styles.segmented} role="group" aria-label="Filtrer par statut">
            {(
              [
                ["all", "Toutes"],
                ["ok", "Calculées"],
                ["missing", "Manquantes"],
                ["mismatch", `Écarts (${data.summary.mismatch})`],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={`${styles.segBtn} ${statusFilter === id ? styles.segBtnActive : ""}`}
                onClick={() => setStatusFilter(id)}
              >
                {label}
              </button>
            ))}
          </div>

          <label className={styles.toggleLabel}>
            <input
              type="checkbox"
              checked={includeCatalog508}
              onChange={(e) => setIncludeCatalog508(e.target.checked)}
            />
            <span>Inclure Catalogue 508 ({data.summary.catalog_508_total})</span>
          </label>
        </div>

        <div className={styles.catPills}>
          <button
            type="button"
            className={`${styles.catPill} ${selectedCat === "all" ? styles.catPillActive : ""}`}
            onClick={() => setSelectedCat("all")}
          >
            <span>Toutes catégories</span>
            <span className={styles.pillCount}>{totalDisplayed}</span>
          </button>
          {data.categories
            .filter((cat) => includeCatalog508 || cat.id !== "catalog_508")
            .map((cat) => (
              <button
                key={cat.id}
                type="button"
                className={`${styles.catPill} ${selectedCat === cat.id ? styles.catPillActive : ""}`}
                onClick={() => setSelectedCat(cat.id)}
              >
                <span>{cat.label}</span>
                <span className={styles.pillCount}>{cat.counts.total}</span>
              </button>
            ))}
        </div>
      </section>

      {visibleCategories.length === 0 ? (
        <div className={styles.stateBox}>
          <Search size={20} />
          <div className={styles.stateTitle}>Aucune métrique ne correspond aux filtres</div>
          <div>Essayez d&apos;effacer la recherche ou de repasser le statut sur « Toutes ».</div>
        </div>
      ) : (
        visibleCategories.map((cat) => {
          const isCollapsed = Boolean(collapsedCats[cat.id]);
          return (
            <section key={cat.id} className={styles.categoryCard}>
              <button
                type="button"
                className={styles.categoryHeader}
                aria-expanded={!isCollapsed}
                onClick={() =>
                  setCollapsedCats((prev) => ({ ...prev, [cat.id]: !prev[cat.id] }))
                }
              >
                <div className={styles.categoryTitleWrap}>
                  {isCollapsed ? <ChevronRight size={16} /> : <ChevronDown size={16} />}
                  <span className={styles.categoryOrder}>{cat.order}</span>
                  <span className={styles.categoryTitle}>{cat.label}</span>
                </div>
                <div className={styles.categoryMeta}>
                  <span>{cat.metrics.length} affichées</span>
                  <span className={styles.kpiOk}>· {cat.counts.ok} OK</span>
                  {cat.counts.missing > 0 && (
                    <span className={styles.kpiWarn}>· {cat.counts.missing} null</span>
                  )}
                  {cat.counts.mismatch > 0 && (
                    <span className={styles.kpiDanger}>· {cat.counts.mismatch} écart(s)</span>
                  )}
                </div>
              </button>

              {!isCollapsed && (
                <div className={styles.tableWrap}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th style={{ minWidth: 210 }}>Métrique</th>
                        <th style={{ minWidth: 130 }}>Actuel / Scr.</th>
                        {historyYears.map((yr) => (
                          <th key={yr} className={styles.yearHeader}>
                            {yr}
                          </th>
                        ))}
                        <th style={{ width: 96 }}>Calcul</th>
                      </tr>
                    </thead>
                    <tbody>
                      {cat.metrics.map((m) => {
                        const rowKey = `${cat.id}::${m.metric_id}`;
                        const rawStr = formatRawNumeric(m.raw_value);
                        const histByYear = new Map<string, FinanceDebugHistoryPoint>(
                          (m.history_5y ?? []).map((pt) => [pt.year, pt]),
                        );
                        const rowClass =
                          m.status === "mismatch"
                            ? styles.rowMismatch
                            : m.status === "missing"
                              ? styles.rowMissing
                              : "";
                        const currentOperandsPreview =
                          m.steps.length > 0
                            ? m.steps
                                .slice(0, 4)
                                .map((st) => `${st.label} = ${st.value}`)
                                .join(" · ")
                            : null;
                        const currentTooltipInfo = {
                          label: m.label,
                          periodLabel: m.period || "Actuel",
                          formula: m.formula || "",
                          calculation: m.substitution || (m.formatted_value !== "—" ? `Valeur : ${m.formatted_value}` : ""),
                          operandsPreview: currentOperandsPreview,
                          rawText: rawStr ? `raw: ${rawStr}` : null,
                          screenerText: m.screener_formatted
                            ? `Screener (${m.screener_key || "—"}) : ${m.screener_formatted}${
                                m.screener_delta_pct != null
                                  ? ` (${m.screener_delta_pct > 0 ? "+" : ""}${m.screener_delta_pct}%)`
                                  : ""
                              }`
                            : null,
                        };
                        return (
                            <tr key={rowKey} className={rowClass}>
                              <td>
                                <div className={styles.metricName}>{m.label}</div>
                                <div className={styles.metricSubRow}>
                                  <span className={styles.monoKey}>{m.metric_id}</span>
                                  <span className={styles.sourceTag}>
                                    {SOURCE_LABELS[m.source] || m.source}
                                  </span>
                                  {m.sub_category && (
                                    <span className={styles.sourceTag}>{m.sub_category}</span>
                                  )}
                                  {m.period && (
                                    <span className={styles.sourceTag}>{m.period}</span>
                                  )}
                                </div>
                              </td>
                              <td className={styles.valueCell}>
                                <div
                                  className={`${styles.calcTrigger} ${styles.calcTriggerLeft}`}
                                  role="button"
                                  tabIndex={0}
                                  onClick={() => {
                                    closeCalcTooltip();
                                    setModalTarget({ metric: m, year: null });
                                  }}
                                  onKeyDown={(e) => {
                                    const { code } = e;
                                    if (code === "Enter" || code === "Space") {
                                      e.preventDefault();
                                      closeCalcTooltip();
                                      setModalTarget({ metric: m, year: null });
                                    }
                                  }}
                                  onMouseEnter={(e) => openCalcTooltip(e, currentTooltipInfo)}
                                  onMouseLeave={closeCalcTooltip}
                                  onFocus={(e) => openCalcTooltip(e, currentTooltipInfo)}
                                  onBlur={closeCalcTooltip}
                                >
                                  <div className={styles.valueMain}>{m.formatted_value}</div>
                                  {rawStr && rawStr !== m.formatted_value && (
                                    <div className={styles.valueRaw}>raw: {rawStr}</div>
                                  )}
                                </div>
                                {m.screener_formatted && (
                                  <div
                                    className={`${styles.screenerPill} ${
                                      m.status === "mismatch"
                                        ? styles.screenerMismatch
                                        : styles.screenerOk
                                    }`}
                                    title={`Champ screener : ${m.screener_key || ""}`}
                                  >
                                    <span>Scr: {m.screener_formatted}</span>
                                    {m.screener_delta_pct != null && (
                                      <span>
                                        ({m.screener_delta_pct > 0 ? "+" : ""}
                                        {m.screener_delta_pct}%)
                                      </span>
                                    )}
                                  </div>
                                )}
                              </td>
                              {historyYears.map((yr) => {
                                const pt = histByYear.get(yr);
                                const valText = pt?.formatted_value ?? "—";
                                const hasVal = Boolean(pt && pt.raw_value !== null && pt.raw_value !== undefined);
                                const ptRaw = pt ? formatRawNumeric(pt.raw_value) : null;
                                const ptOperandsPreview =
                                  pt?.steps && pt.steps.length > 0
                                    ? pt.steps
                                        .slice(0, 4)
                                        .map((st) => `${st.label} = ${st.value}`)
                                        .join(" · ")
                                    : null;
                                const yrTooltipInfo = {
                                  label: m.label,
                                  periodLabel: `Exercice ${yr}`,
                                  formula: m.formula || "",
                                  calculation: pt?.calculation || (hasVal ? `${yr} : ${valText}` : ""),
                                  operandsPreview: ptOperandsPreview,
                                  rawText: ptRaw && ptRaw !== valText ? `raw: ${ptRaw}` : null,
                                  screenerText: null,
                                };
                                return (
                                  <td
                                    key={yr}
                                    className={`${styles.yearCell} ${!hasVal ? styles.yearCellEmpty : ""}`}
                                  >
                                    {hasVal ? (
                                      <span
                                        className={styles.calcTrigger}
                                        role="button"
                                        tabIndex={0}
                                        onClick={() => {
                                          closeCalcTooltip();
                                          setModalTarget({ metric: m, year: yr });
                                        }}
                                        onKeyDown={(e) => {
                                          const { code } = e;
                                          if (code === "Enter" || code === "Space") {
                                            e.preventDefault();
                                            closeCalcTooltip();
                                            setModalTarget({ metric: m, year: yr });
                                          }
                                        }}
                                        onMouseEnter={(e) => openCalcTooltip(e, yrTooltipInfo)}
                                        onMouseLeave={closeCalcTooltip}
                                        onFocus={(e) => openCalcTooltip(e, yrTooltipInfo)}
                                        onBlur={closeCalcTooltip}
                                      >
                                        {valText}
                                      </span>
                                    ) : (
                                      "—"
                                    )}
                                  </td>
                                );
                              })}
                              <td>
                                <button
                                  type="button"
                                  className={styles.detailBtn}
                                  onClick={() => {
                                    closeCalcTooltip();
                                    setModalTarget({ metric: m, year: null });
                                  }}
                                  title="Ouvrir la modale détaillée : formule, valeurs des opérandes et historique 5 ans"
                                >
                                  <Calculator size={13} />
                                  <span>Calcul</span>
                                </button>
                              </td>
                            </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          );
        })
      )}

      {hoveredCalc && (
        <div
          className={styles.calcTooltip}
          role="tooltip"
          style={{ top: hoveredCalc.top, left: hoveredCalc.left }}
        >
          <div className={styles.calcTooltipHead}>
            <span className={styles.calcTooltipTitle}>{hoveredCalc.label}</span>
            <span className={styles.calcTooltipYear}>{hoveredCalc.periodLabel}</span>
          </div>
          {hoveredCalc.formula && (
            <div className={styles.calcTooltipFormula}>{hoveredCalc.formula}</div>
          )}
          {hoveredCalc.calculation && (
            <div className={styles.calcTooltipCalc}>{hoveredCalc.calculation}</div>
          )}
          {hoveredCalc.operandsPreview && (
            <div className={styles.calcTooltipMeta}>{hoveredCalc.operandsPreview}</div>
          )}
          {(hoveredCalc.rawText || hoveredCalc.screenerText) && (
            <div className={styles.calcTooltipMeta}>
              {[hoveredCalc.rawText, hoveredCalc.screenerText].filter(Boolean).join(" · ")}
            </div>
          )}
          <div className={styles.calcTooltipMeta}>Cliquer pour ouvrir la fiche calcul complète</div>
        </div>
      )}

      {modalTarget && (
        <FinanceDebugCalcModal
          symbol={data.symbol}
          metric={modalTarget.metric}
          initialYear={modalTarget.year}
          onClose={() => setModalTarget(null)}
        />
      )}
    </div>
  );
}
