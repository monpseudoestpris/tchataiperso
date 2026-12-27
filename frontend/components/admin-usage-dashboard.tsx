"use client";

import { useEffect, useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Download,
  LoaderCircle,
  RefreshCw,
  RotateCcw,
  Sparkles,
} from "lucide-react";
import { errorMessage } from "@/lib/api";
import {
  buildAdminUsageCsvUrl,
  fetchAdminUsageEvents,
  fetchAdminUsageSummary,
  formatEur,
  formatLatency,
  formatTokens,
  formatUsd,
  sortRows,
  type AdminUsageComponentRow,
  type AdminUsageDayRow,
  type AdminUsageEventsResponse,
  type AdminUsageFilters,
  type AdminUsageModelRow,
  type AdminUsageSummary,
  type EventSortField,
} from "@/lib/admin-usage-api";
import styles from "./admin-usage-dashboard.module.css";

type SubView = "by_day" | "by_component" | "by_model" | "events";
type ChartMetric = "cost_eur" | "calls" | "total_tokens";

const PERIOD_PRESETS: Array<{ label: string; days: number }> = [
  { label: "Aujourd'hui", days: 1 },
  { label: "7 j", days: 7 },
  { label: "30 j", days: 30 },
  { label: "90 j", days: 90 },
];

export function AdminUsageDashboard() {
  const [filters, setFilters] = useState<AdminUsageFilters>({ days: 30 });
  const [searchDraft, setSearchDraft] = useState("");
  const [subView, setSubView] = useState<SubView>("by_component");
  const [chartMetric, setChartMetric] = useState<ChartMetric>("cost_eur");

  const [summary, setSummary] = useState<AdminUsageSummary | null>(null);
  const [eventsData, setEventsData] = useState<AdminUsageEventsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Tris locaux pour les vues agrégées
  const [daySort, setDaySort] = useState<{ key: keyof AdminUsageDayRow; dir: "asc" | "desc" }>({
    key: "day",
    dir: "desc",
  });
  const [compSort, setCompSort] = useState<{ key: keyof AdminUsageComponentRow; dir: "asc" | "desc" }>({
    key: "cost_eur",
    dir: "desc",
  });
  const [modelSort, setModelSort] = useState<{ key: keyof AdminUsageModelRow; dir: "asc" | "desc" }>({
    key: "cost_eur",
    dir: "desc",
  });

  // Tri & pagination serveur pour le journal détaillé
  const [eventSortBy, setEventSortBy] = useState<EventSortField>("created_at");
  const [eventSortDir, setEventSortDir] = useState<"asc" | "desc">("desc");
  const [eventOffset, setEventOffset] = useState(0);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const eventLimit = 50;

  const effectiveFilters = useMemo<AdminUsageFilters>(
    () => ({ ...filters, search: searchDraft.trim() || undefined }),
    [filters, searchDraft],
  );

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      setLoading(true);
      setError("");
    });
    Promise.all([
      fetchAdminUsageSummary(effectiveFilters),
      fetchAdminUsageEvents(effectiveFilters, {
        sort_by: eventSortBy,
        sort_dir: eventSortDir,
        limit: eventLimit,
        offset: eventOffset,
      }),
    ])
      .then(([sumRes, evRes]) => {
        if (!active) return;
        setSummary(sumRes);
        setEventsData(evRes);
      })
      .catch(reason => {
        if (active) setError(errorMessage(reason));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [effectiveFilters, eventSortBy, eventSortDir, eventOffset, refreshNonce]);

  function updateFilter<K extends keyof AdminUsageFilters>(key: K, value: AdminUsageFilters[K]) {
    setEventOffset(0);
    setFilters(prev => ({ ...prev, [key]: value || undefined }));
  }

  function selectPeriodDays(days: number) {
    setEventOffset(0);
    setFilters(prev => ({
      ...prev,
      days,
      date_from: undefined,
      date_to: undefined,
    }));
  }

  function filterSingleDay(day: string) {
    setEventOffset(0);
    setFilters(prev => {
      if (prev.date_from === day && prev.date_to === day) {
        return { ...prev, date_from: undefined, date_to: undefined, days: 30 };
      }
      return { ...prev, date_from: day, date_to: day, days: undefined };
    });
  }

  function resetAllFilters() {
    setSearchDraft("");
    setEventOffset(0);
    setFilters({ days: 30 });
  }

  function toggleEventSort(field: EventSortField) {
    setEventOffset(0);
    if (eventSortBy === field) {
      setEventSortDir(prev => (prev === "desc" ? "asc" : "desc"));
    } else {
      setEventSortBy(field);
      setEventSortDir("desc");
    }
  }

  const sortedDays = useMemo(
    () => sortRows(summary?.by_day ?? [], daySort.key, daySort.dir),
    [summary?.by_day, daySort],
  );
  const sortedComponents = useMemo(
    () => sortRows(summary?.by_component ?? [], compSort.key, compSort.dir),
    [summary?.by_component, compSort],
  );
  const sortedModels = useMemo(
    () => sortRows(summary?.by_model ?? [], modelSort.key, modelSort.dir),
    [summary?.by_model, modelSort],
  );

  const chartDays = useMemo(() => summary?.by_day ?? [], [summary?.by_day]);
  const chartMax = useMemo(() => {
    let m = 0;
    for (const d of chartDays) {
      const v = d[chartMetric];
      if (v > m) m = v;
    }
    return m || 1;
  }, [chartDays, chartMetric]);

  const csvUrl = buildAdminUsageCsvUrl(effectiveFilters);

  function renderSortIcon(active: boolean, dir: "asc" | "desc") {
    if (!active) return <ArrowUpDown size={12} />;
    return dir === "asc" ? <ArrowUp size={12} /> : <ArrowDown size={12} />;
  }

  const totals = summary?.totals;

  return (
    <div className={styles.shell}>
      {/* Barre de filtres */}
      <div className={styles.filterBar}>
        <div className={styles.periodGroup} role="group" aria-label="Période">
          {PERIOD_PRESETS.map(p => {
            const active = !filters.date_from && !filters.date_to && (filters.days ?? 30) === p.days;
            return (
              <button
                key={p.days}
                type="button"
                className={`${styles.periodBtn} ${active ? styles.periodBtnActive : ""}`}
                onClick={() => selectPeriodDays(p.days)}
              >
                {p.label}
              </button>
            );
          })}
        </div>

        <input
          type="date"
          className={styles.dateInput}
          aria-label="Date de début"
          value={filters.date_from ?? summary?.date_from ?? ""}
          onChange={e => updateFilter("date_from", e.target.value)}
        />
        <input
          type="date"
          className={styles.dateInput}
          aria-label="Date de fin"
          value={filters.date_to ?? summary?.date_to ?? ""}
          onChange={e => updateFilter("date_to", e.target.value)}
        />

        <select
          className={styles.selectInput}
          aria-label="Filtrer par composant"
          value={filters.component ?? ""}
          onChange={e => updateFilter("component", e.target.value)}
        >
          <option value="">Tous les composants</option>
          {(summary?.filters.components ?? []).map(c => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>

        <select
          className={styles.selectInput}
          aria-label="Filtrer par modèle"
          value={filters.model ?? ""}
          onChange={e => updateFilter("model", e.target.value)}
        >
          <option value="">Tous les modèles</option>
          {(summary?.filters.models ?? []).map(m => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>

        <select
          className={styles.selectInput}
          aria-label="Filtrer par fournisseur"
          value={filters.provider ?? ""}
          onChange={e => updateFilter("provider", e.target.value)}
        >
          <option value="">Tous les fournisseurs</option>
          {(summary?.filters.providers ?? []).map(p => (
            <option key={p.value} value={p.value}>
              {p.label}
            </option>
          ))}
        </select>

        <select
          className={styles.selectInput}
          aria-label="Filtrer par type"
          value={filters.call_kind ?? ""}
          onChange={e => updateFilter("call_kind", e.target.value)}
        >
          <option value="">Tous les types</option>
          {(summary?.filters.call_kinds ?? []).map(k => (
            <option key={k.value} value={k.value}>
              {k.label}
            </option>
          ))}
        </select>

        <select
          className={styles.selectInput}
          aria-label="Filtrer par palier IA"
          value={filters.ai_tier ?? ""}
          onChange={e => updateFilter("ai_tier", e.target.value)}
        >
          <option value="">Standard + IA+</option>
          <option value="premium">IA+ (Premium) seul</option>
          <option value="standard">Standard seul</option>
        </select>

        {(summary?.filters.users.length ?? 0) > 1 && (
          <select
            className={styles.selectInput}
            aria-label="Filtrer par utilisateur"
            value={filters.user_id ?? ""}
            onChange={e => updateFilter("user_id", e.target.value)}
          >
            <option value="">Tous les utilisateurs</option>
            {(summary?.filters.users ?? []).map(u => (
              <option key={u.id} value={u.id}>
                {u.username}
              </option>
            ))}
          </select>
        )}

        <input
          type="search"
          className={styles.searchInput}
          placeholder="Rechercher modèle, route…"
          value={searchDraft}
          onChange={e => {
            setEventOffset(0);
            setSearchDraft(e.target.value);
          }}
        />

        <button type="button" className={styles.actionBtn} onClick={resetAllFilters} title="Réinitialiser les filtres">
          <RotateCcw size={13} />
          Réinitialiser
        </button>
        <button
          type="button"
          className={styles.actionBtn}
          onClick={() => setRefreshNonce(n => n + 1)}
          disabled={loading}
        >
          {loading ? <LoaderCircle size={13} className="spin" /> : <RefreshCw size={13} />}
          Actualiser
        </button>
        <a className={styles.actionBtn} href={csvUrl} download="clair-ai-usage.csv">
          <Download size={13} />
          CSV
        </a>
      </div>

      {error && (
        <p className="auth-message is-error" role="alert">
          {error}
        </p>
      )}

      {/* 4 cartes KPI */}
      <div className={styles.kpiGrid}>
        <div className={styles.kpiCard} title={totals ? `Équivalent ${formatUsd(totals.cost_usd)}` : ""}>
          <span className={styles.kpiLabel}>Coût estimé (période)</span>
          <span className={styles.kpiValue}>{formatEur(totals?.cost_eur ?? 0)}</span>
          <span className={styles.kpiSub}>
            Aujourd&apos;hui : <strong>{formatEur(totals?.today_cost_eur ?? 0)}</strong> · Mois :{" "}
            <strong>{formatEur(totals?.month_cost_eur ?? 0)}</strong>
          </span>
        </div>

        <div className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Appels IA</span>
          <span className={styles.kpiValue}>{(totals?.calls ?? 0).toLocaleString("fr-FR")}</span>
          <span className={styles.kpiSub}>
            {totals?.today_calls ?? 0} aujourd&apos;hui · {totals?.error_calls ?? 0} erreur(s) · moy.{" "}
            {formatLatency(totals?.avg_latency_ms ?? 0)}
          </span>
        </div>

        <div className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Tokens consommés</span>
          <span className={styles.kpiValue}>{formatTokens(totals?.total_tokens ?? 0)}</span>
          <span className={styles.kpiSub}>
            In {formatTokens(totals?.input_tokens ?? 0)} · Out {formatTokens(totals?.output_tokens ?? 0)}
            {(totals?.thinking_tokens ?? 0) > 0 ? ` · Think ${formatTokens(totals?.thinking_tokens ?? 0)}` : ""}
          </span>
        </div>

        <div className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Escalades IA+ (Premium)</span>
          <span className={styles.kpiValue}>{formatEur(totals?.premium_cost_eur ?? 0)}</span>
          <span className={styles.kpiSub}>
            {(totals?.premium_calls ?? 0).toLocaleString("fr-FR")} appel(s) IA+ · moy./j{" "}
            {formatEur(totals?.avg_daily_cost_eur ?? 0)}
          </span>
        </div>
      </div>

      {/* Encart local EODHD Finance du jour */}
      {summary?.eodhd_today && (
        <div className={styles.eodhdStrip}>
          <span className={styles.eodhdBadge}>
            Finance · API EODHD aujourd&apos;hui (UTC) : {summary.eodhd_today.total_calls.toLocaleString("fr-FR")} crédits
            ({summary.eodhd_today.total_requests.toLocaleString("fr-FR")} requêtes)
          </span>
          <span>
            {summary.eodhd_today.by_endpoint.length > 0
              ? summary.eodhd_today.by_endpoint
                  .slice(0, 4)
                  .map(ep => `${ep.endpoint}: ${ep.calls}`)
                  .join(" · ")
              : "Aucun appel EODHD aujourd'hui"}
          </span>
        </div>
      )}

      {/* Graphique quotidien SVG */}
      <section className={styles.chartCard} aria-label="Évolution quotidienne">
        <div className={styles.chartHeader}>
          <div>
            <div className={styles.chartTitle}>Évolution quotidienne ({summary?.date_from ?? "…"} → {summary?.date_to ?? "…"})</div>
            <div className={styles.chartHint}>Cliquez sur une barre pour filtrer sur cette journée.</div>
          </div>
          <div className={styles.periodGroup}>
            <button
              type="button"
              className={`${styles.periodBtn} ${chartMetric === "cost_eur" ? styles.periodBtnActive : ""}`}
              onClick={() => setChartMetric("cost_eur")}
            >
              Coût (€)
            </button>
            <button
              type="button"
              className={`${styles.periodBtn} ${chartMetric === "calls" ? styles.periodBtnActive : ""}`}
              onClick={() => setChartMetric("calls")}
            >
              Appels
            </button>
            <button
              type="button"
              className={`${styles.periodBtn} ${chartMetric === "total_tokens" ? styles.periodBtnActive : ""}`}
              onClick={() => setChartMetric("total_tokens")}
            >
              Tokens
            </button>
          </div>
        </div>

        {chartDays.length === 0 ? (
          <div className={styles.emptyState}>Aucun appel IA enregistré sur cette période.</div>
        ) : (
          <div className={styles.chartWrap}>
            <svg className={styles.chartSvg} viewBox={`0 0 ${Math.max(480, chartDays.length * 32)} 156`} role="img" aria-label="Graphique quotidien des appels IA">
              {chartDays.map((d, idx) => {
                const slot = Math.max(480, chartDays.length * 32) / chartDays.length;
                const barW = Math.max(8, Math.min(28, slot - 6));
                const x = idx * slot + (slot - barW) / 2;
                const val = d[chartMetric];
                const barH = Math.max(3, Math.round((val / chartMax) * 112));
                const y = 126 - barH;
                const isSelected = filters.date_from === d.day && filters.date_to === d.day;
                const labelStep = chartDays.length > 20 ? 4 : chartDays.length > 10 ? 2 : 1;
                const showLabel = idx % labelStep === 0 || idx === chartDays.length - 1;
                return (
                  <g key={d.day} onClick={() => filterSingleDay(d.day)}>
                    <title>
                      {`${d.day} — ${formatEur(d.cost_eur)} (${formatUsd(d.cost_usd)}) · ${d.calls} appels · ${formatTokens(d.total_tokens)} tokens`}
                    </title>
                    <rect
                      x={x}
                      y={y}
                      width={barW}
                      height={barH}
                      rx={3}
                      className={`${styles.barRect} ${isSelected ? styles.barRectSelected : ""}`}
                    />
                    {showLabel && (
                      <text
                        x={x + barW / 2}
                        y={144}
                        textAnchor="middle"
                        fontSize="10"
                        fill="var(--ink-muted)"
                      >
                        {d.day.slice(5)}
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>
          </div>
        )}
      </section>

      {/* Sous-onglets d'analyse */}
      <div className={styles.subTabs} role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={subView === "by_component"}
          className={`${styles.subTab} ${subView === "by_component" ? styles.subTabActive : ""}`}
          onClick={() => setSubView("by_component")}
        >
          Par composant ({sortedComponents.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subView === "by_model"}
          className={`${styles.subTab} ${subView === "by_model" ? styles.subTabActive : ""}`}
          onClick={() => setSubView("by_model")}
        >
          Par modèle ({sortedModels.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subView === "by_day"}
          className={`${styles.subTab} ${subView === "by_day" ? styles.subTabActive : ""}`}
          onClick={() => setSubView("by_day")}
        >
          Par jour ({sortedDays.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subView === "events"}
          className={`${styles.subTab} ${subView === "events" ? styles.subTabActive : ""}`}
          onClick={() => setSubView("events")}
        >
          Journal détaillé ({eventsData?.total ?? 0})
        </button>
      </div>

      {/* Vue : Par composant */}
      {subView === "by_component" && (
        <div className={styles.tableWrap}>
          {sortedComponents.length === 0 ? (
            <div className={styles.emptyState}>Aucune donnée pour ces filtres.</div>
          ) : (
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>
                    <button
                      type="button"
                      className={styles.sortThBtn}
                      onClick={() =>
                        setCompSort(s => ({ key: "label", dir: s.key === "label" && s.dir === "asc" ? "desc" : "asc" }))
                      }
                    >
                      Composant {renderSortIcon(compSort.key === "label", compSort.dir)}
                    </button>
                  </th>
                  <th className={styles.numCell}>
                    <button
                      type="button"
                      className={styles.sortThBtn}
                      onClick={() =>
                        setCompSort(s => ({ key: "calls", dir: s.key === "calls" && s.dir === "desc" ? "asc" : "desc" }))
                      }
                    >
                      Appels {renderSortIcon(compSort.key === "calls", compSort.dir)}
                    </button>
                  </th>
                  <th className={styles.numCell}>
                    <button
                      type="button"
                      className={styles.sortThBtn}
                      onClick={() =>
                        setCompSort(s => ({
                          key: "total_tokens",
                          dir: s.key === "total_tokens" && s.dir === "desc" ? "asc" : "desc",
                        }))
                      }
                    >
                      Tokens {renderSortIcon(compSort.key === "total_tokens", compSort.dir)}
                    </button>
                  </th>
                  <th className={styles.numCell}>
                    <button
                      type="button"
                      className={styles.sortThBtn}
                      onClick={() =>
                        setCompSort(s => ({
                          key: "cost_eur",
                          dir: s.key === "cost_eur" && s.dir === "desc" ? "asc" : "desc",
                        }))
                      }
                    >
                      Coût estimé {renderSortIcon(compSort.key === "cost_eur", compSort.dir)}
                    </button>
                  </th>
                  <th>Part</th>
                </tr>
              </thead>
              <tbody>
                {sortedComponents.map(row => (
                  <tr
                    key={row.component}
                    className={styles.clickableRow}
                    title="Cliquer pour filtrer sur ce composant"
                    onClick={() => updateFilter("component", filters.component === row.component ? undefined : row.component)}
                  >
                    <td>
                      <strong>{row.label}</strong>{" "}
                      <span className={styles.mono} style={{ color: "var(--ink-muted)" }}>
                        ({row.component})
                      </span>
                    </td>
                    <td className={styles.numCell}>{row.calls.toLocaleString("fr-FR")}</td>
                    <td className={styles.numCell}>{formatTokens(row.total_tokens)}</td>
                    <td className={styles.numCell} title={formatUsd(row.cost_usd)}>
                      <strong>{formatEur(row.cost_eur)}</strong>
                    </td>
                    <td>
                      <div className={styles.shareWrap}>
                        <div className={styles.shareTrack}>
                          <div className={styles.shareFill} style={{ width: `${Math.min(100, row.share_pct)}%` }} />
                        </div>
                        <span>{row.share_pct.toFixed(1).replace(".", ",")} %</span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* Vue : Par modèle */}
      {subView === "by_model" && (
        <div className={styles.tableWrap}>
          {sortedModels.length === 0 ? (
            <div className={styles.emptyState}>Aucune donnée pour ces filtres.</div>
          ) : (
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>
                    <button
                      type="button"
                      className={styles.sortThBtn}
                      onClick={() =>
                        setModelSort(s => ({ key: "model", dir: s.key === "model" && s.dir === "asc" ? "desc" : "asc" }))
                      }
                    >
                      Modèle {renderSortIcon(modelSort.key === "model", modelSort.dir)}
                    </button>
                  </th>
                  <th>Fournisseur</th>
                  <th>Type</th>
                  <th className={styles.numCell}>
                    <button
                      type="button"
                      className={styles.sortThBtn}
                      onClick={() =>
                        setModelSort(s => ({ key: "calls", dir: s.key === "calls" && s.dir === "desc" ? "asc" : "desc" }))
                      }
                    >
                      Appels {renderSortIcon(modelSort.key === "calls", modelSort.dir)}
                    </button>
                  </th>
                  <th className={styles.numCell}>
                    <button
                      type="button"
                      className={styles.sortThBtn}
                      onClick={() =>
                        setModelSort(s => ({
                          key: "total_tokens",
                          dir: s.key === "total_tokens" && s.dir === "desc" ? "asc" : "desc",
                        }))
                      }
                    >
                      Tokens {renderSortIcon(modelSort.key === "total_tokens", modelSort.dir)}
                    </button>
                  </th>
                  <th className={styles.numCell}>
                    <button
                      type="button"
                      className={styles.sortThBtn}
                      onClick={() =>
                        setModelSort(s => ({
                          key: "cost_eur",
                          dir: s.key === "cost_eur" && s.dir === "desc" ? "asc" : "desc",
                        }))
                      }
                    >
                      Coût estimé {renderSortIcon(modelSort.key === "cost_eur", modelSort.dir)}
                    </button>
                  </th>
                  <th>Part</th>
                </tr>
              </thead>
              <tbody>
                {sortedModels.map(row => (
                  <tr
                    key={`${row.model}:${row.provider}:${row.call_kind}`}
                    className={styles.clickableRow}
                    title="Cliquer pour filtrer sur ce modèle"
                    onClick={() => updateFilter("model", filters.model === row.model ? undefined : row.model)}
                  >
                    <td className={styles.mono}><strong>{row.model}</strong></td>
                    <td>{row.provider_label}</td>
                    <td>{row.call_kind_label}</td>
                    <td className={styles.numCell}>{row.calls.toLocaleString("fr-FR")}</td>
                    <td className={styles.numCell}>{formatTokens(row.total_tokens)}</td>
                    <td className={styles.numCell} title={formatUsd(row.cost_usd)}>
                      <strong>{formatEur(row.cost_eur)}</strong>
                    </td>
                    <td>
                      <div className={styles.shareWrap}>
                        <div className={styles.shareTrack}>
                          <div className={styles.shareFill} style={{ width: `${Math.min(100, row.share_pct)}%` }} />
                        </div>
                        <span>{row.share_pct.toFixed(1).replace(".", ",")} %</span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* Vue : Par jour */}
      {subView === "by_day" && (
        <div className={styles.tableWrap}>
          {sortedDays.length === 0 ? (
            <div className={styles.emptyState}>Aucune donnée pour ces filtres.</div>
          ) : (
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>
                    <button
                      type="button"
                      className={styles.sortThBtn}
                      onClick={() =>
                        setDaySort(s => ({ key: "day", dir: s.key === "day" && s.dir === "desc" ? "asc" : "desc" }))
                      }
                    >
                      Jour {renderSortIcon(daySort.key === "day", daySort.dir)}
                    </button>
                  </th>
                  <th className={styles.numCell}>
                    <button
                      type="button"
                      className={styles.sortThBtn}
                      onClick={() =>
                        setDaySort(s => ({ key: "calls", dir: s.key === "calls" && s.dir === "desc" ? "asc" : "desc" }))
                      }
                    >
                      Appels {renderSortIcon(daySort.key === "calls", daySort.dir)}
                    </button>
                  </th>
                  <th className={styles.numCell}>Entrée</th>
                  <th className={styles.numCell}>Sortie</th>
                  <th className={styles.numCell}>Thinking</th>
                  <th className={styles.numCell}>Erreurs</th>
                  <th className={styles.numCell}>
                    <button
                      type="button"
                      className={styles.sortThBtn}
                      onClick={() =>
                        setDaySort(s => ({
                          key: "cost_eur",
                          dir: s.key === "cost_eur" && s.dir === "desc" ? "asc" : "desc",
                        }))
                      }
                    >
                      Coût estimé {renderSortIcon(daySort.key === "cost_eur", daySort.dir)}
                    </button>
                  </th>
                </tr>
              </thead>
              <tbody>
                {sortedDays.map(row => (
                  <tr
                    key={row.day}
                    className={styles.clickableRow}
                    title="Cliquer pour filtrer sur cette journée"
                    onClick={() => filterSingleDay(row.day)}
                  >
                    <td className={styles.mono}><strong>{row.day}</strong></td>
                    <td className={styles.numCell}>{row.calls.toLocaleString("fr-FR")}</td>
                    <td className={styles.numCell}>{formatTokens(row.input_tokens)}</td>
                    <td className={styles.numCell}>{formatTokens(row.output_tokens)}</td>
                    <td className={styles.numCell}>{formatTokens(row.thinking_tokens)}</td>
                    <td className={styles.numCell}>{row.error_calls}</td>
                    <td className={styles.numCell} title={formatUsd(row.cost_usd)}>
                      <strong>{formatEur(row.cost_eur)}</strong>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* Vue : Journal détaillé */}
      {subView === "events" && (
        <div className={styles.tableWrap}>
          {(eventsData?.items.length ?? 0) === 0 ? (
            <div className={styles.emptyState}>Aucun appel enregistré pour ces critères.</div>
          ) : (
            <>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>
                      <button type="button" className={styles.sortThBtn} onClick={() => toggleEventSort("created_at")}>
                        Date / Heure {renderSortIcon(eventSortBy === "created_at", eventSortDir)}
                      </button>
                    </th>
                    <th>
                      <button type="button" className={styles.sortThBtn} onClick={() => toggleEventSort("component")}>
                        Composant {renderSortIcon(eventSortBy === "component", eventSortDir)}
                      </button>
                    </th>
                    <th>
                      <button type="button" className={styles.sortThBtn} onClick={() => toggleEventSort("model")}>
                        Modèle {renderSortIcon(eventSortBy === "model", eventSortDir)}
                      </button>
                    </th>
                    <th>Type</th>
                    <th className={styles.numCell}>
                      <button type="button" className={styles.sortThBtn} onClick={() => toggleEventSort("total_tokens")}>
                        Tokens {renderSortIcon(eventSortBy === "total_tokens", eventSortDir)}
                      </button>
                    </th>
                    <th className={styles.numCell}>
                      <button type="button" className={styles.sortThBtn} onClick={() => toggleEventSort("latency_ms")}>
                        Latence {renderSortIcon(eventSortBy === "latency_ms", eventSortDir)}
                      </button>
                    </th>
                    <th>Statut</th>
                    <th className={styles.numCell}>
                      <button
                        type="button"
                        className={styles.sortThBtn}
                        onClick={() => toggleEventSort("estimated_cost_usd")}
                      >
                        Coût {renderSortIcon(eventSortBy === "estimated_cost_usd", eventSortDir)}
                      </button>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {(eventsData?.items ?? []).map(ev => (
                    <tr key={ev.id}>
                      <td className={styles.mono}>
                        <div>{ev.day}</div>
                        <small style={{ color: "var(--ink-muted)" }}>
                          {ev.created_at ? new Date(ev.created_at).toLocaleTimeString("fr-FR") : ""} · {ev.username}
                        </small>
                      </td>
                      <td>
                        <div><strong>{ev.component_label}</strong></div>
                        {ev.operation && (
                          <small className={styles.mono} style={{ color: "var(--ink-muted)" }}>
                            {ev.operation}
                          </small>
                        )}
                      </td>
                      <td>
                        <div className={styles.mono}>
                          {ev.model}{" "}
                          {ev.ai_tier === "premium" && (
                            <span className={styles.badgePremium}>
                              <Sparkles size={10} /> IA+
                            </span>
                          )}
                        </div>
                        <small style={{ color: "var(--ink-muted)" }}>{ev.provider_label}</small>
                      </td>
                      <td>{ev.call_kind_label}</td>
                      <td className={styles.numCell}>
                        <div>{formatTokens(ev.total_tokens)}</div>
                        <small style={{ color: "var(--ink-muted)" }}>
                          {formatTokens(ev.input_tokens)} / {formatTokens(ev.output_tokens)}
                        </small>
                      </td>
                      <td className={styles.numCell}>{formatLatency(ev.latency_ms)}</td>
                      <td>
                        <span className={ev.status === "error" ? styles.badgeErr : styles.badgeOk}>
                          {ev.status === "error" ? `Err ${ev.http_status ?? ""}` : ev.status === "fallback" ? "Repli" : "OK"}
                        </span>
                      </td>
                      <td className={styles.numCell} title={`${formatUsd(ev.cost_usd)} (${ev.pricing_source})`}>
                        <strong>{formatEur(ev.cost_eur)}</strong>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div className={styles.pagination}>
                <span>
                  Affichage {eventOffset + 1}–{Math.min(eventOffset + eventLimit, eventsData?.total ?? 0)} sur{" "}
                  {(eventsData?.total ?? 0).toLocaleString("fr-FR")} appel(s)
                </span>
                <div style={{ display: "flex", gap: 6 }}>
                  <button
                    type="button"
                    className={styles.actionBtn}
                    disabled={eventOffset === 0}
                    onClick={() => setEventOffset(Math.max(0, eventOffset - eventLimit))}
                  >
                    Précédent
                  </button>
                  <button
                    type="button"
                    className={styles.actionBtn}
                    disabled={eventOffset + eventLimit >= (eventsData?.total ?? 0)}
                    onClick={() => setEventOffset(eventOffset + eventLimit)}
                  >
                    Suivant
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      <p className={styles.footerNote}>
        Coûts estimés en <strong>€ EUR</strong> (taux courant : 1 $ = {(summary?.usd_to_eur ?? 0.92).toFixed(2).replace(".", ",")} €,
        ajustable à chaud dans <code>ai_models.yaml</code> sous <code>currency.usd_to_eur</code> et <code>pricing:</code>).
        Les appels effectués en mode Démo ne sont pas comptabilisés.
      </p>
    </div>
  );
}
