"use client";

import { useEffect, useMemo, useState } from "react";
import {
  CalendarDays,
  LineChart,
  Moon,
  RefreshCw,
  Search,
  Sun,
} from "lucide-react";
import {
  fetchEarningsCalendar,
  formatEarningsCountdown,
  formatEarningsTimingShort,
  syncEarningsCalendar,
  type EarningsCalendarItem,
  type EarningsCalendarResponse,
  type EarningsCalendarScope,
  type EarningsCalendarStatus,
} from "@/lib/finance-api";
import styles from "./finance-earnings-calendar.module.css";
import { FinanceHelpBanner } from "@/components/finance-help-banner";
import { OFFLINE_DISABLED_REASON, useOfflineMode } from "@/lib/offline-mode";

type HorizonKey = "7d" | "30d" | "90d" | "1y" | "reported_14d" | "reported_1y" | "pm_1y" | "custom";

type FinanceEarningsCalendarPanelProps = {
  isActive: boolean;
  isAdmin?: boolean;
  onSelectSymbol: (symbol: string, openTab?: "fundamentals" | "chart_tech") => void;
};

const EARNINGS_MAX_WINDOW_DAYS = 365;

function addDaysIso(days: number): string {
  const dt = new Date();
  dt.setDate(dt.getDate() + days);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, "0");
  const d = String(dt.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function clampIsoDate(val: string, minIso: string, maxIso: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(val)) return minIso;
  if (val < minIso) return minIso;
  if (val > maxIso) return maxIso;
  return val;
}

function resolvePresetRange(preset: Exclude<HorizonKey, "custom">): { from: string; to: string } {
  if (preset === "reported_14d") return { from: addDaysIso(-14), to: addDaysIso(0) };
  if (preset === "reported_1y") return { from: addDaysIso(-EARNINGS_MAX_WINDOW_DAYS), to: addDaysIso(0) };
  if (preset === "pm_1y") {
    return { from: addDaysIso(-EARNINGS_MAX_WINDOW_DAYS), to: addDaysIso(EARNINGS_MAX_WINDOW_DAYS) };
  }
  const daysAhead =
    preset === "7d" ? 7 : preset === "90d" ? 90 : preset === "1y" ? EARNINGS_MAX_WINDOW_DAYS : 30;
  return { from: addDaysIso(0), to: addDaysIso(daysAhead) };
}

function formatDayHeadingFr(isoDate: string): string {
  const parts = isoDate.slice(0, 10).split("-").map(Number);
  if (parts.length !== 3 || parts.some(n => !Number.isFinite(n))) return isoDate;
  const dt = new Date(parts[0], parts[1] - 1, parts[2]);
  return new Intl.DateTimeFormat("fr-FR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(dt);
}

function formatSyncTimestamp(iso: string | null | undefined): string {
  if (!iso) return "Jamais synchronisé";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return `Synchro : ${new Intl.DateTimeFormat("fr-FR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(dt)}`;
}

export function FinanceEarningsCalendarPanel({
  isActive,
  isAdmin = true,
  onSelectSymbol,
}: FinanceEarningsCalendarPanelProps) {
  const [scope, setScope] = useState<Exclude<EarningsCalendarScope, "followed">>("portfolio");
  const [horizon, setHorizon] = useState<HorizonKey>("30d");
  const [customFrom, setCustomFrom] = useState<string>(() => addDaysIso(0));
  const [customTo, setCustomTo] = useState<string>(() => addDaysIso(30));
  const [statusFilter, setStatusFilter] = useState<EarningsCalendarStatus>("all");
  const [indexCode, setIndexCode] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [data, setData] = useState<EarningsCalendarResponse | null>(null);
  const [loadedQueryKey, setLoadedQueryKey] = useState<string>("");
  const [reloadNonce, setReloadNonce] = useState(0);
  const [syncingMode, setSyncingMode] = useState<"quick" | "year" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [hasAutoFallback, setHasAutoFallback] = useState(false);
  const { isOffline } = useOfflineMode();

  const minDateIso = addDaysIso(-EARNINGS_MAX_WINDOW_DAYS);
  const maxDateIso = addDaysIso(EARNINGS_MAX_WINDOW_DAYS);
  const syncing = syncingMode !== null;

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearchQuery(searchInput.trim());
    }, 220);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const queryRange = useMemo(() => {
    if (horizon === "custom") {
      const from = clampIsoDate(customFrom, minDateIso, maxDateIso);
      const to = clampIsoDate(customTo, from, maxDateIso);
      return { from_date: from, to_date: to, status: statusFilter };
    }
    if (horizon === "reported_14d" || horizon === "reported_1y") {
      const { from, to } = resolvePresetRange(horizon);
      return { from_date: from, to_date: to, status: "reported" as const };
    }
    if (horizon === "pm_1y") {
      const { from, to } = resolvePresetRange("pm_1y");
      return { from_date: from, to_date: to, status: statusFilter };
    }
    const { from, to } = resolvePresetRange(horizon);
    return { from_date: from, to_date: to, status: "all" as const };
  }, [customFrom, customTo, horizon, maxDateIso, minDateIso, statusFilter]);

  const isWideWindow =
    horizon === "1y" || horizon === "reported_1y" || horizon === "pm_1y" || horizon === "custom";
  const isMixedWindow = horizon === "pm_1y" || horizon === "custom";
  const queryLimit = isWideWindow ? 600 : 300;

  function selectPreset(preset: Exclude<HorizonKey, "custom">) {
    const { from, to } = resolvePresetRange(preset);
    setHorizon(preset);
    setCustomFrom(from);
    setCustomTo(to);
  }

  function handleCustomFromChange(nextRaw: string) {
    if (!nextRaw) return;
    const clamped = clampIsoDate(nextRaw, minDateIso, maxDateIso);
    setCustomFrom(clamped);
    if (customTo < clamped) {
      setCustomTo(clamped);
    }
    setHorizon("custom");
  }

  function handleCustomToChange(nextRaw: string) {
    if (!nextRaw) return;
    const clamped = clampIsoDate(nextRaw, minDateIso, maxDateIso);
    setCustomTo(clamped);
    if (customFrom > clamped) {
      setCustomFrom(clamped);
    }
    setHorizon("custom");
  }

  const activeQueryKey = `${scope}|${queryRange.from_date}|${queryRange.to_date}|${queryRange.status}|${searchQuery}|${scope === "indices" ? indexCode : ""}|${queryLimit}|${reloadNonce}`;
  const loading = isActive && loadedQueryKey !== activeQueryKey;

  useEffect(() => {
    if (!isActive) return;
    const ctrl = new AbortController();
    fetchEarningsCalendar({
      scope,
      from_date: queryRange.from_date,
      to_date: queryRange.to_date,
      status: queryRange.status,
      search: searchQuery,
      index_code: scope === "indices" ? indexCode : "",
      limit: queryLimit,
      signal: ctrl.signal,
    })
      .then(res => {
        if (ctrl.signal.aborted) return;
        setData(res);
        setError(null);
        setLoadedQueryKey(activeQueryKey);

        // Si le portefeuille est vide à l'ouverture mais que des résultats existent en Watchlist/Indices, bascule douce une seule fois
        if (
          !hasAutoFallback &&
          scope === "portfolio" &&
          !searchQuery &&
          res.count === 0 &&
          res.total_stored > 0
        ) {
          setHasAutoFallback(true);
          if (res.scope_counts.watchlist > 0) {
            setScope("watchlist");
          } else if (res.scope_counts.indices > 0) {
            setScope("indices");
          } else if (res.scope_counts.all > 0) {
            setScope("all");
          }
        }
      })
      .catch(err => {
        if (ctrl.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Impossible de charger le calendrier des résultats.");
        setLoadedQueryKey(activeQueryKey);
      });
    return () => ctrl.abort();
  }, [activeQueryKey, hasAutoFallback, indexCode, isActive, queryLimit, queryRange, scope, searchQuery]);

  async function handleSync(mode: "quick" | "year" = "quick") {
    setSyncingMode(mode);
    setError(null);
    setNotice(null);
    try {
      const payload =
        mode === "year"
          ? { days_back: EARNINGS_MAX_WINDOW_DAYS, days_ahead: EARNINGS_MAX_WINDOW_DAYS }
          : { days_back: 14, days_ahead: 90 };
      const res = await syncEarningsCalendar(payload);
      if (!res.ok) {
        setError(
          res.reason === "eodhd_unavailable"
            ? "Clé API EODHD non configurée ou mode démo actif."
            : `Synchronisation EODHD impossible (${res.reason || "erreur réseau"}).`,
        );
      } else {
        setNotice(
          `${res.rows_upserted.toLocaleString("fr-FR")} publications synchronisées (${res.from_date} → ${res.to_date}) pour ${res.credits_used} crédit EODHD.`,
        );
        setReloadNonce(n => n + 1);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur lors de la synchronisation EODHD.");
    } finally {
      setSyncingMode(null);
    }
  }

  const groupedByDate = useMemo(() => {
    const groups: Array<{ date: string; daysUntil: number; items: EarningsCalendarItem[] }> = [];
    const byDate = new Map<string, { date: string; daysUntil: number; items: EarningsCalendarItem[] }>();
    for (const item of data?.items || []) {
      let grp = byDate.get(item.report_date);
      if (!grp) {
        grp = { date: item.report_date, daysUntil: item.days_until, items: [] };
        byDate.set(item.report_date, grp);
        groups.push(grp);
      }
      grp.items.push(item);
    }
    return groups;
  }, [data?.items]);

  const counts = data?.scope_counts || { portfolio: 0, watchlist: 0, indices: 0, all: 0 };

  return (
    <div className={styles.container}>
      <section className={styles.headerCard}>
        <div className={styles.headerTop}>
          <div className={styles.titleGroup}>
            <h3 className={styles.title}>
              <CalendarDays size={18} aria-hidden="true" />
              Calendrier des publications de résultats
            </h3>
            <p className={styles.subtitle}>
              Dates officielles, moment de séance (avant ouverture / après clôture), consensus BPA et surprises — filtrable jusqu&apos;à ±1 an ({minDateIso} → {maxDateIso}).
            </p>
          </div>
          <div className={styles.syncGroup}>
            <span className={styles.syncMeta}>{formatSyncTimestamp(data?.last_synced_at)}</span>
            {isAdmin && (
              <>
                <button
                  type="button"
                  className={styles.syncBtn}
                  onClick={() => void handleSync("quick")}
                  disabled={syncing || isOffline}
                  title={isOffline ? OFFLINE_DISABLED_REASON : "Télécharge toutes les publications mondiales de J-14 à J+90 en 1 seul crédit API EODHD"}
                >
                  <RefreshCw size={14} className={syncingMode === "quick" ? "spin" : undefined} aria-hidden="true" />
                  {syncingMode === "quick" ? "Synchronisation…" : "Actualiser (1 crédit)"}
                </button>
                <button
                  type="button"
                  className={styles.syncBtnSecondary}
                  onClick={() => void handleSync("year")}
                  disabled={syncing || isOffline}
                  title={isOffline ? OFFLINE_DISABLED_REASON : "Télécharge toutes les publications mondiales sur ±1 an (J-365 → J+365) en 1 crédit API EODHD"}
                >
                  <RefreshCw size={13} className={syncingMode === "year" ? "spin" : undefined} aria-hidden="true" />
                  {syncingMode === "year" ? "Synchro ±1 an…" : "Synchro ±1 an"}
                </button>
              </>
            )}
          </div>
        </div>

        <div className={styles.controlsRow}>
          <div className={styles.pillGroup} role="tablist" aria-label="Portée du calendrier">
            {(
              [
                ["portfolio", "Mon Portefeuille"],
                ["watchlist", "Mes Watchlists"],
                ["indices", "Indices majeurs"],
                ["all", "Tout le marché"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={scope === key}
                className={`${styles.pill} ${scope === key ? styles.pillActive : ""}`}
                onClick={() => {
                  setHasAutoFallback(true);
                  setScope(key);
                }}
              >
                <span>{label}</span>
                <span className={styles.pillCount}>{counts[key]}</span>
              </button>
            ))}
          </div>

          <div className={styles.filtersRight}>
            {scope === "indices" && (data?.available_indices?.length || 0) > 0 && (
              <select
                className={styles.selectInput}
                aria-label="Filtrer par indice"
                value={indexCode}
                onChange={e => setIndexCode(e.target.value)}
              >
                <option value="">Tous les indices</option>
                {(data?.available_indices || []).map(idx => (
                  <option key={idx.code} value={idx.code}>
                    {idx.flag ? `${idx.flag} ` : ""}
                    {idx.name}
                  </option>
                ))}
              </select>
            )}

            <div className={styles.pillGroup} role="group" aria-label="Fenêtre temporelle">
              {(
                [
                  ["7d", "7j"],
                  ["30d", "30j"],
                  ["90d", "90j"],
                  ["1y", "+1 an"],
                  ["reported_14d", "Publiés (14j)"],
                  ["reported_1y", "Passés (1 an)"],
                  ["pm_1y", "±1 an"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={`${styles.pill} ${horizon === key ? styles.pillActive : ""}`}
                  onClick={() => selectPreset(key)}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className={styles.searchWrap}>
              <Search size={14} className={styles.searchIcon} aria-hidden="true" />
              <input
                type="search"
                className={styles.searchInput}
                placeholder="Filtrer ticker, société…"
                aria-label="Filtrer les publications"
                value={searchInput}
                onChange={e => setSearchInput(e.target.value)}
              />
            </div>
          </div>
        </div>

        <div className={styles.dateRangeRow}>
          <div className={styles.dateInputsGroup}>
            <label className={styles.dateField}>
              <span className={styles.dateLabel}>Du</span>
              <input
                type="date"
                className={styles.dateInput}
                aria-label="Date de début (jusqu'à -1 an)"
                min={minDateIso}
                max={maxDateIso}
                value={queryRange.from_date}
                onChange={e => handleCustomFromChange(e.target.value)}
              />
            </label>
            <label className={styles.dateField}>
              <span className={styles.dateLabel}>Au</span>
              <input
                type="date"
                className={styles.dateInput}
                aria-label="Date de fin (jusqu'à +1 an)"
                min={minDateIso}
                max={maxDateIso}
                value={queryRange.to_date}
                onChange={e => handleCustomToChange(e.target.value)}
              />
            </label>
            {horizon === "custom" && (
              <span className={styles.customBadge}>Plage libre</span>
            )}
          </div>

          {isMixedWindow && (
            <div className={styles.pillGroup} role="group" aria-label="Filtrer par statut de publication">
              {(
                [
                  ["all", "Tous"],
                  ["upcoming", "À venir"],
                  ["reported", "Publiés"],
                ] as const
              ).map(([stKey, stLabel]) => (
                <button
                  key={stKey}
                  type="button"
                  className={`${styles.pill} ${statusFilter === stKey ? styles.pillActive : ""}`}
                  onClick={() => setStatusFilter(stKey)}
                >
                  {stLabel}
                </button>
              ))}
            </div>
          )}
        </div>
      </section>

      {notice && (
        <div className={styles.noticeBanner} role="status">
          <span>{notice}</span>
        </div>
      )}

      <FinanceHelpBanner
        storageId="earnings"
        title="Lire le calendrier des résultats"
        summary="BMO/AMC, Surprise BPA % et pourquoi une bonne publication peut faire baisser le titre"
        points={[
          {
            label: "BMO vs AMC",
            text: "BMO = publication avant l'ouverture de la bourse ; AMC = après la clôture (réaction visible dès l'ouverture suivante).",
            termKey: "earnings_bmo_amc",
          },
          {
            label: "Surprise BPA & Guidance",
            text: "Le marché réagit surtout aux perspectives futures (guidance) : un BPA supérieur aux attentes peut baisser si les prévisions déçoivent.",
          },
        ]}
      />

      {error && (
        <div className={`${styles.noticeBanner} ${styles.errorBanner}`} role="alert">
          <span>{error}</span>
        </div>
      )}

      {loading && !data ? (
        <div className={styles.emptyCard}>
          <p className={styles.emptyTitle}>Chargement du calendrier des résultats…</p>
        </div>
      ) : data && data.total_stored === 0 ? (
        <div className={styles.emptyCard}>
          <CalendarDays size={28} aria-hidden="true" />
          <h4 className={styles.emptyTitle}>Aucune publication synchronisée en base locale</h4>
          <p className={styles.emptyText}>
            Un seul appel EODHD (1 crédit API) télécharge toutes les publications mondiales des 14 derniers jours et des 90 prochains jours, puis alimente instantanément cet onglet, votre Portefeuille, vos Watchlists et chaque fiche titre.
          </p>
          <div className={styles.emptyActions}>
            <button
              type="button"
              className={styles.syncBtn}
              onClick={() => void handleSync()}
              disabled={syncing || isOffline}
              title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
            >
              <RefreshCw size={14} aria-hidden="true" />
              {syncing ? "Synchronisation…" : "Charger le calendrier EODHD (1 crédit)"}
            </button>
          </div>
        </div>
      ) : groupedByDate.length === 0 ? (
        <div className={styles.emptyCard}>
          <h4 className={styles.emptyTitle}>Aucune publication sur cette sélection</h4>
          <p className={styles.emptyText}>
            Essayez d&apos;élargir la fenêtre temporelle (90 jours) ou de changer de portée.
          </p>
          <div className={styles.emptyActions}>
            {horizon !== "pm_1y" && (
              <button type="button" className={styles.pill} onClick={() => selectPreset("pm_1y")}>
                Élargir à ±1 an
              </button>
            )}
            {horizon !== "90d" && (
              <button type="button" className={styles.pill} onClick={() => selectPreset("90d")}>
                Élargir à 90 jours
              </button>
            )}
            {scope !== "watchlist" && counts.watchlist > 0 && (
              <button type="button" className={styles.pill} onClick={() => setScope("watchlist")}>
                Mes Watchlists ({counts.watchlist})
              </button>
            )}
            {scope !== "indices" && counts.indices > 0 && (
              <button type="button" className={styles.pill} onClick={() => setScope("indices")}>
                Indices majeurs ({counts.indices})
              </button>
            )}
            {scope !== "all" && counts.all > 0 && (
              <button type="button" className={styles.pill} onClick={() => setScope("all")}>
                Tout le marché ({counts.all})
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className={styles.dayList}>
          {groupedByDate.map(group => {
            const countdown = formatEarningsCountdown(group.daysUntil);
            const countdownCls =
              group.daysUntil === 0
                ? `${styles.countdownBadge} ${styles.countdownToday}`
                : group.daysUntil > 0 && group.daysUntil <= 3
                  ? `${styles.countdownBadge} ${styles.countdownSoon}`
                  : styles.countdownBadge;
            return (
              <section key={group.date} className={styles.dayGroup}>
                <header className={styles.dayHeader}>
                  <div className={styles.dayTitleWrap}>
                    <span className={styles.dayTitle}>{formatDayHeadingFr(group.date)}</span>
                    {countdown && <span className={countdownCls}>{countdown}</span>}
                  </div>
                  <span className={styles.dayCount}>
                    {group.items.length} publication{group.items.length > 1 ? "s" : ""}
                  </span>
                </header>
                <div className={styles.rowsWrap}>
                  {group.items.map(item => {
                    const timingShort = formatEarningsTimingShort(item.timing_code);
                    return (
                      <div key={`${item.eod_code}-${item.report_date}-${item.fiscal_date}`} className={styles.row}>
                        <div className={styles.companyCol}>
                          <div className={styles.companyTop}>
                            <button
                              type="button"
                              className={styles.symbolBtn}
                              onClick={() => onSelectSymbol(item.symbol, "fundamentals")}
                              title={`Ouvrir la fiche ${item.symbol}`}
                            >
                              {item.symbol}
                            </button>
                            <span className={styles.companyName}>{item.company_name}</span>
                          </div>
                          <div className={styles.metaTags}>
                            {item.exchange && <span>{item.exchange}</span>}
                            {item.sector && <span>· {item.sector}</span>}
                            {item.in_portfolio && (
                              <span className={styles.tagPortfolio}>
                                Portefeuille{item.portfolio_names[0] ? ` · ${item.portfolio_names[0]}` : ""}
                              </span>
                            )}
                            {item.in_watchlist && (
                              <span
                                className={styles.tagWatchlist}
                                title={item.watchlist_names?.length ? item.watchlist_names.join(", ") : "Watchlist"}
                              >
                                Watchlist
                                {item.watchlist_names?.[0] ? ` · ${item.watchlist_names[0]}` : ""}
                                {(item.watchlist_names?.length || 0) > 1
                                  ? ` +${(item.watchlist_names?.length || 1) - 1}`
                                  : ""}
                              </span>
                            )}
                            {item.indices.slice(0, 2).map(ic => (
                              <span key={ic} className={styles.tagIndex}>
                                {ic}
                              </span>
                            ))}
                          </div>
                        </div>

                        <div className={styles.timingCol}>
                          {item.timing_code === "before_market" ? (
                            <span className={`${styles.timingBadge} ${styles.timingBefore}`}>
                              <Sun size={11} aria-hidden="true" />
                              {timingShort}
                            </span>
                          ) : item.timing_code === "after_market" ? (
                            <span className={`${styles.timingBadge} ${styles.timingAfter}`}>
                              <Moon size={11} aria-hidden="true" />
                              {timingShort}
                            </span>
                          ) : (
                            <span className={styles.timingUnknown}>Horaire N/C</span>
                          )}
                          {item.fiscal_date && (
                            <span className={styles.fiscalText}>Clôt. {item.fiscal_date}</span>
                          )}
                        </div>

                        <div className={styles.epsCol}>
                          <span className={styles.epsLabel}>
                            {item.eps_actual != null ? "BPA publié / est." : "BPA estimé"}
                          </span>
                          <span className={styles.epsVal}>
                            {item.eps_actual != null
                              ? `${item.eps_actual.toFixed(2)} ${item.currency}`.trim()
                              : item.eps_estimate != null
                                ? `${item.eps_estimate.toFixed(2)} ${item.currency}`.trim()
                                : "—"}
                            {item.eps_actual != null && item.eps_estimate != null && (
                              <span className={styles.epsLabel}> (est. {item.eps_estimate.toFixed(2)})</span>
                            )}
                          </span>
                          {item.surprise_pct != null && (
                            <span className={item.surprise_pct >= 0 ? styles.pos : styles.neg}>
                              Surprise {item.surprise_pct >= 0 ? "+" : ""}
                              {item.surprise_pct.toFixed(2)}%
                            </span>
                          )}
                        </div>

                        <div className={styles.priceCol}>
                          <span className={styles.epsLabel}>Cours</span>
                          <span className={styles.epsVal}>
                            {item.price != null ? `${item.price.toFixed(2)} ${item.currency}`.trim() : "—"}
                          </span>
                          {item.change_1d_pct != null && (
                            <span className={item.change_1d_pct >= 0 ? styles.pos : styles.neg}>
                              {item.change_1d_pct >= 0 ? "+" : ""}
                              {item.change_1d_pct.toFixed(2)}%
                            </span>
                          )}
                        </div>

                        <div className={styles.actionsCol}>
                          <button
                            type="button"
                            className={styles.actionBtn}
                            onClick={() => onSelectSymbol(item.symbol, "fundamentals")}
                          >
                            Fiche
                          </button>
                          <button
                            type="button"
                            className={styles.actionBtn}
                            onClick={() => onSelectSymbol(item.symbol, "chart_tech")}
                            title="Ouvrir le graphique technique"
                          >
                            <LineChart size={13} aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
