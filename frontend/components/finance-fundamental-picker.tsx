"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  BarChart3,
  Check,
  ChevronDown,
  Layers,
  LoaderCircle,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";

import {
  createDefaultFundamentalConfig,
  formatFundamentalValue,
  formatMarginOfSafety,
  formatSignedPct,
  FUNDAMENTAL_FAMILY_LABELS,
  FUNDAMENTAL_METRIC_CATALOG,
  FUNDAMENTAL_PRESETS,
  getFundamentalMetricDef,
  type FundamentalDisplayMode,
  type FundamentalFamily,
  type FundamentalOverlayConfig,
  type FundamentalPeriodMode,
  type WindowEvolutionSummary,
} from "@/lib/chart-fundamentals";

import styles from "./finance-fundamental-picker.module.css";

type FamilyTab = "all" | FundamentalFamily | "active";

const FAMILY_ORDER: FundamentalFamily[] = [
  "intrinsic",
  "scores",
  "income",
  "cashflow",
  "balance",
  "ratios",
  "valuation",
  "earnings",
];

function normalizeSearch(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

export type FinanceFundamentalPickerProps = {
  activeConfigs: readonly FundamentalOverlayConfig[];
  onChangeConfigs: (next: FundamentalOverlayConfig[]) => void;
  summariesByMetricId?: Readonly<Record<string, WindowEvolutionSummary>>;
  currency?: string;
  loading?: boolean;
  error?: string | null;
  onRequestStatements?: () => void;
};

export function FinanceFundamentalPicker({
  activeConfigs,
  onChangeConfigs,
  summariesByMetricId = {},
  currency = "",
  loading = false,
  error = null,
  onRequestStatements,
}: FinanceFundamentalPickerProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<FamilyTab>("all");
  const [defaultPeriod, setDefaultPeriod] = useState<FundamentalPeriodMode>("annual");
  const rootRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const activeIds = useMemo(() => new Set(activeConfigs.map(c => c.metricId)), [activeConfigs]);

  useEffect(() => {
    if (!open) return;
    if (typeof window !== "undefined" && window.matchMedia?.("(pointer: fine)")?.matches) {
      searchRef.current?.focus();
    }
    const handlePointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.code === "Escape") {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  const query = normalizeSearch(search);

  const groupedMetrics = useMemo(() => {
    const filtered = FUNDAMENTAL_METRIC_CATALOG.filter(m => {
      if (tab === "active" && !activeIds.has(m.id)) return false;
      if (tab !== "all" && tab !== "active" && m.family !== tab) return false;
      if (!query) return true;
      const hay = normalizeSearch(`${m.label} ${m.shortLabel} ${m["keywords"]}`);
      return hay.includes(query);
    });
    return FAMILY_ORDER.map(fam => ({
      family: fam,
      label: FUNDAMENTAL_FAMILY_LABELS[fam],
      items: filtered.filter(m => m.family === fam),
    })).filter(g => g.items.length > 0);
  }, [tab, query, activeIds]);

  function handleToggleOpen() {
    const next = !open;
    setOpen(next);
    if (next && onRequestStatements) {
      onRequestStatements();
    }
  }

  function toggleMetric(metricId: string) {
    if (activeIds.has(metricId)) {
      onChangeConfigs(activeConfigs.filter(c => c.metricId !== metricId));
      return;
    }
    const created = createDefaultFundamentalConfig(metricId, activeConfigs, defaultPeriod);
    if (!created) return;
    if (onRequestStatements) onRequestStatements();
    onChangeConfigs([...activeConfigs, created]);
  }

  function updateMetric(metricId: string, patch: Partial<FundamentalOverlayConfig>) {
    onChangeConfigs(
      activeConfigs.map(c => (c.metricId === metricId ? { ...c, ...patch } : c)),
    );
  }

  function applyPreset(presetConfigs: readonly FundamentalOverlayConfig[]) {
    if (onRequestStatements) onRequestStatements();
    onChangeConfigs(presetConfigs.map(c => ({ ...c })));
    setOpen(false);
  }

  function applyDefaultPeriod(nextPeriod: FundamentalPeriodMode) {
    setDefaultPeriod(nextPeriod);
    if (activeConfigs.length > 0) {
      onChangeConfigs(
        activeConfigs.map(c => {
          const def = getFundamentalMetricDef(c.metricId);
          if (!def || def.kind === "earnings" || def.kind === "intrinsic" || def.kind === "score") {
            return c;
          }
          return { ...c, period: nextPeriod };
        }),
      );
    }
  }

  return (
    <div ref={rootRef} className={styles.root}>
      <div className={styles.triggerRow}>
        <div className={styles.triggerWrap}>
          <button
            type="button"
            className={`${styles.triggerBtn}${open ? ` ${styles.triggerBtnOpen}` : ""}`}
            aria-expanded={open}
            aria-haspopup="dialog"
            onClick={handleToggleOpen}
            title="Afficher des données fondamentales et leurs évolutions % sur le graphique"
          >
            {loading ? <LoaderCircle size={13} className="spin" /> : <BarChart3 size={13} />}
            <span>Fondamentaux</span>
            {activeConfigs.length > 0 && (
              <span className={styles.countBadge}>{activeConfigs.length}</span>
            )}
            <ChevronDown
              size={13}
              className={`${styles.chevron}${open ? ` ${styles.chevronOpen}` : ""}`}
            />
          </button>

          {open && (
            <div
              role="dialog"
              aria-label="Sélection des données fondamentales sur le graphique"
              className={styles.popover}
            >
              <div className={styles.popoverHeader}>
                <div className={styles.searchRow}>
                  <div className={styles.searchBox}>
                    <Search size={13} className={styles.searchIcon} aria-hidden="true" />
                    <input
                      ref={searchRef}
                      type="text"
                      className={styles.searchInput}
                      value={search}
                      onChange={e => setSearch(e.target.value)}
                      placeholder="Rechercher (CA, FCF, Buffett, Lynch, Piotroski, Altman…)"
                      aria-label="Rechercher une donnée fondamentale"
                    />
                    {search && (
                      <button
                        type="button"
                        className={styles.searchClear}
                        onClick={() => setSearch("")}
                        aria-label="Effacer la recherche"
                      >
                        <X size={12} />
                      </button>
                    )}
                  </div>

                  <div className={styles.periodSeg} role="group" aria-label="Période par défaut">
                    {(
                      [
                        ["annual", "Annuel"],
                        ["quarterly", "Trim."],
                        ["ttm", "TTM"],
                      ] as const
                    ).map(([p, label]) => (
                      <button
                        key={p}
                        type="button"
                        className={`${styles.periodBtn}${defaultPeriod === p ? ` ${styles.periodBtnActive}` : ""}`}
                        onClick={() => applyDefaultPeriod(p)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className={styles.presetRow}>
                  <span className={styles.presetLabel}>
                    <Sparkles size={10} style={{ display: "inline", marginRight: 3 }} />
                    Presets
                  </span>
                  {FUNDAMENTAL_PRESETS.map(preset => (
                    <button
                      key={preset.id}
                      type="button"
                      className={styles.presetBtn}
                      title={preset.description}
                      onClick={() => applyPreset(preset.configs)}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                <div className={styles.tabs} role="tablist" aria-label="Familles fondamentales">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tab === "all"}
                    className={`${styles.tabBtn}${tab === "all" ? ` ${styles.tabBtnActive}` : ""}`}
                    onClick={() => setTab("all")}
                  >
                    Tous
                  </button>
                  {FAMILY_ORDER.map(fam => (
                    <button
                      key={fam}
                      type="button"
                      role="tab"
                      aria-selected={tab === fam}
                      className={`${styles.tabBtn}${tab === fam ? ` ${styles.tabBtnActive}` : ""}`}
                      onClick={() => setTab(fam)}
                    >
                      {fam === "intrinsic"
                        ? "Valo. intr."
                        : fam === "scores"
                          ? "Scores"
                          : fam === "income"
                            ? "Résultat"
                            : fam === "cashflow"
                              ? "Cash-flow"
                              : fam === "balance"
                                ? "Bilan"
                                : fam === "ratios"
                                  ? "Marges"
                                  : fam === "valuation"
                                    ? "Multiples"
                                    : "BPA"}
                    </button>
                  ))}
                  {activeConfigs.length > 0 && (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={tab === "active"}
                      className={`${styles.tabBtn}${tab === "active" ? ` ${styles.tabBtnActive}` : ""}`}
                      onClick={() => setTab("active")}
                    >
                      Actifs ({activeConfigs.length})
                    </button>
                  )}
                </div>
              </div>

              <div className={styles.listBody}>
                {groupedMetrics.length === 0 ? (
                  <div className={styles.emptyMsg}>
                    Aucune donnée fondamentale ne correspond à cette recherche.
                  </div>
                ) : (
                  groupedMetrics.map(group => (
                    <div key={group.family}>
                      <div className={styles.groupTitle}>{group.label}</div>
                      <div className={styles.itemGrid}>
                        {group.items.map(metric => {
                          const isActive = activeIds.has(metric.id);
                          const activeCfg = activeConfigs.find(c => c.metricId === metric.id);
                          return (
                            <button
                              key={metric.id}
                              type="button"
                              aria-pressed={isActive}
                              className={`${styles.itemBtn}${isActive ? ` ${styles.itemBtnActive}` : ""}`}
                              onClick={() => toggleMetric(metric.id)}
                            >
                              <span
                                className={styles.checkBox}
                                style={
                                  isActive
                                    ? { background: activeCfg?.color || "#3b82f6", borderColor: "transparent" }
                                    : undefined
                                }
                              >
                                {isActive && <Check size={11} />}
                              </span>
                              <span className={styles.itemLabel}>{metric.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))
                )}
              </div>

              <div className={styles.popoverFooter}>
                <span>
                  {activeConfigs.length === 0
                    ? "Astuce : passez en 5 ans ou 10 ans pour visualiser la tendance."
                    : `${activeConfigs.length} série${activeConfigs.length > 1 ? "s" : ""} fondamentale${activeConfigs.length > 1 ? "s" : ""} active${activeConfigs.length > 1 ? "s" : ""}`}
                </span>
                {activeConfigs.length > 0 && (
                  <button
                    type="button"
                    className={styles.clearBtn}
                    onClick={() => onChangeConfigs([])}
                  >
                    <Trash2 size={11} />
                    <span>Tout retirer</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {error && activeConfigs.length > 0 && (
          <div role="alert" className={styles.statusNotice}>
            <span>{error}</span>
            {onRequestStatements && (
              <button type="button" className={styles.retryBtn} onClick={onRequestStatements}>
                Réessayer
              </button>
            )}
          </div>
        )}
      </div>

      {activeConfigs.length > 0 && (
        <div className={styles.activeRibbon}>
          {activeConfigs.map(cfg => {
            const def = getFundamentalMetricDef(cfg.metricId);
            if (!def) return null;
            const summary = summariesByMetricId[cfg.metricId];
            const modes: { id: FundamentalDisplayMode; label: string }[] =
              def.kind === "intrinsic"
                ? [
                    { id: "value", label: "Val" },
                    { id: "margin_of_safety", label: "Décote %" },
                    { id: "yoy", label: "% YoY" },
                  ]
                : def.supportsYoy
                  ? [
                      { id: "value", label: "Val" },
                      { id: "yoy", label: "% YoY" },
                      { id: "combined", label: "Comb." },
                    ]
                  : [{ id: "value", label: "Val" }];

            const isAnnualOnly = def.kind === "earnings" || def.kind === "intrinsic" || def.kind === "score";

            return (
              <div key={cfg.metricId} className={styles.chip}>
                <span className={styles.colorDot} style={{ background: cfg.color }} />
                <span className={styles.chipName}>{def.shortLabel}</span>

                {summary && summary.lastValue != null && (
                  <span className={styles.chipSummary}>
                    {formatFundamentalValue(summary.lastValue, def.unit, currency, def.scoreMax)}
                    {summary.latestMarginOfSafetyPct != null && (
                      <>
                        {" · "}
                        <span
                          className={
                            summary.latestMarginOfSafetyPct >= 0 ? styles.chipPos : styles.chipNeg
                          }
                        >
                          {formatMarginOfSafety(summary.latestMarginOfSafetyPct)}
                        </span>
                      </>
                    )}
                    {summary.latestMarginOfSafetyPct == null && summary.latestYoyPct != null && (
                      <>
                        {" · "}
                        <span className={summary.latestYoyPct >= 0 ? styles.chipPos : styles.chipNeg}>
                          YoY {formatSignedPct(summary.latestYoyPct)}
                        </span>
                      </>
                    )}
                    {def.kind !== "score" && summary.cagrPct != null && (
                      <>
                        {" · "}
                        <span className={summary.cagrPct >= 0 ? styles.chipPos : styles.chipNeg}>
                          CAGR {formatSignedPct(summary.cagrPct)}/an
                        </span>
                      </>
                    )}
                  </span>
                )}

                {modes.length > 1 && (
                  <span className={styles.miniSeg} role="group" aria-label={`Mode d'affichage ${def.shortLabel}`}>
                    {modes.map(m => (
                      <button
                        key={m.id}
                        type="button"
                        className={`${styles.miniBtn}${cfg.displayMode === m.id ? ` ${styles.miniBtnActive}` : ""}`}
                        onClick={() => {
                          const nextPatch: Partial<FundamentalOverlayConfig> = { displayMode: m.id };
                          if (m.id === "margin_of_safety") {
                            nextPatch.placement = "pane";
                          } else if (def.kind === "intrinsic" && m.id === "value" && cfg.displayMode === "margin_of_safety") {
                            nextPatch.placement = "overlay";
                          }
                          updateMetric(cfg.metricId, nextPatch);
                        }}
                      >
                        {m.label}
                      </button>
                    ))}
                  </span>
                )}

                {!isAnnualOnly && (
                  <span className={styles.miniSeg} role="group" aria-label={`Période ${def.shortLabel}`}>
                    {(
                      [
                        ["annual", "FY"],
                        ["quarterly", "Q"],
                        ["ttm", "TTM"],
                      ] as const
                    ).map(([p, lbl]) => (
                      <button
                        key={p}
                        type="button"
                        className={`${styles.miniBtn}${cfg.period === p ? ` ${styles.miniBtnActive}` : ""}`}
                        onClick={() => updateMetric(cfg.metricId, { period: p })}
                      >
                        {lbl}
                      </button>
                    ))}
                  </span>
                )}

                {def.kind !== "earnings" && cfg.displayMode !== "margin_of_safety" && (
                  <button
                    type="button"
                    className={`${styles.miniBtn}${cfg.placement === "overlay" ? ` ${styles.miniBtnActive}` : ""}`}
                    style={{ border: "1px solid var(--border-subtle)", borderRadius: 6 }}
                    title={
                      cfg.placement === "overlay"
                        ? def.kind === "intrinsic"
                          ? "Superposé sur le cours (même échelle) — cliquer pour déplacer en panneau dédié"
                          : "Superposé sur le cours (axe gauche) — cliquer pour déplacer en panneau dédié"
                        : "Panneau dédié — cliquer pour superposer sur le cours"
                    }
                    onClick={() =>
                      updateMetric(cfg.metricId, {
                        placement: cfg.placement === "overlay" ? "pane" : "overlay",
                      })
                    }
                  >
                    <Layers size={10} style={{ display: "inline", marginRight: 3 }} />
                    {cfg.placement === "overlay" ? "Sur prix" : "Panneau"}
                  </button>
                )}

                <button
                  type="button"
                  className={styles.removeBtn}
                  onClick={() => toggleMetric(cfg.metricId)}
                  aria-label={`Retirer ${def.label}`}
                  title={`Retirer ${def.label}`}
                >
                  <X size={12} />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
