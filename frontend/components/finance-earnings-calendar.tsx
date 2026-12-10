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
} from "@/lib/finance-api";
import styles from "./finance-earnings-calendar.module.css";

type HorizonKey = "7d" | "30d" | "90d" | "reported_14d";

type FinanceEarningsCalendarPanelProps = {
  isActive: boolean;
  onSelectSymbol: (symbol: string, openTab?: "fundamentals" | "chart_tech") => void;
};

function addDaysIso(days: number): string {
  const dt = new Date();
  dt.setDate(dt.getDate() + days);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, "0");
  const d = String(dt.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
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
  onSelectSymbol,
}: FinanceEarningsCalendarPanelProps) {
  const [scope, setScope] = useState<EarningsCalendarScope>("portfolio");
  const [horizon, setHorizon] = useState<HorizonKey>("30d");
  const [indexCode, setIndexCode] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [data, setData] = useState<EarningsCalendarResponse | null>(null);
  const [loadedQueryKey, setLoadedQueryKey] = useState<string>("");
  const [reloadNonce, setReloadNonce] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [hasAutoFallback, setHasAutoFallback] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearchQuery(searchInput.trim());
    }, 220);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const queryRange = useMemo(() => {
    if (horizon === "reported_14d") {
      return { from_date: addDaysIso(-14), to_date: addDaysIso(0), status: "reported" as const };
    }
    const daysAhead = horizon === "7d" ? 7 : horizon === "90d" ? 90 : 30;
    return { from_date: addDaysIso(0), to_date: addDaysIso(daysAhead), status: "all" as const };
  }, [horizon]);

  const activeQueryKey = `${scope}|${queryRange.from_date}|${queryRange.to_date}|${queryRange.status}|${searchQuery}|${scope === "indices" ? indexCode : ""}|${reloadNonce}`;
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
      limit: 300,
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
  }, [activeQueryKey, hasAutoFallback, indexCode, isActive, queryRange, scope, searchQuery]);

  async function handleSync() {
    setSyncing(true);
    setError(null);
    setNotice(null);
    try {
      const res = await syncEarningsCalendar({ days_back: 14, days_ahead: 90 });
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
      setSyncing(false);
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
              Dates officielles, moment de séance (avant ouverture / après clôture), consensus BPA et surprises — source EODHD (1 crédit pour toute la fenêtre J-14 → J+90).
            </p>
          </div>
          <div className={styles.syncGroup}>
            <span className={styles.syncMeta}>{formatSyncTimestamp(data?.last_synced_at)}</span>
            <button
              type="button"
              className={styles.syncBtn}
              onClick={() => void handleSync()}
              disabled={syncing}
              title="Télécharge toutes les publications mondiales de J-14 à J+90 en 1 seul crédit API EODHD"
            >
              <RefreshCw size={14} className={syncing ? "spin" : undefined} aria-hidden="true" />
              {syncing ? "Synchronisation…" : "Actualiser EODHD (1 crédit)"}
            </button>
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
                  ["7d", "7 jours"],
                  ["30d", "30 jours"],
                  ["90d", "90 jours"],
                  ["reported_14d", "Publiés (14j)"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={`${styles.pill} ${horizon === key ? styles.pillActive : ""}`}
                  onClick={() => setHorizon(key)}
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
      </section>

      {notice && (
        <div className={styles.noticeBanner} role="status">
          <span>{notice}</span>
        </div>
      )}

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
              disabled={syncing}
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
            {horizon !== "90d" && (
              <button type="button" className={styles.pill} onClick={() => setHorizon("90d")}>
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
                            {item.in_watchlist && <span className={styles.tagWatchlist}>Watchlist</span>}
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
