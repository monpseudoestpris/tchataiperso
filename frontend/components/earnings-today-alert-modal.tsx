"use client";

import { useEffect, useMemo, useState } from "react";
import { CalendarDays, Coins, ExternalLink, Moon, Sun, X } from "lucide-react";
import {
  fetchEarningsCalendar,
  fetchUpcomingDividends,
  formatEarningsDateShort,
  formatEarningsTimingShort,
  type EarningsCalendarItem,
  type UpcomingDividendItem,
} from "@/lib/finance-api";
import {
  buildDividendAlertKey,
  getUnseenEarningsSymbols,
  normalizeAlertSymbol,
  readDismissedEarningsSymbols,
  writeDismissedEarningsSymbols,
} from "@/lib/earnings-alert-storage";
import styles from "./earnings-today-alert-modal.module.css";

type AlertFilter = "all" | "portfolio" | "watchlist" | "indices";
type AlertSection = "earnings" | "dividends";

type EarningsTodayAlertModalProps = {
  userId: string | null;
  suppressed?: boolean;
  onOpenSymbol: (symbol: string) => void;
  onOpenCalendar: () => void;
};

function getLocalTodayIso(): string {
  const dt = new Date();
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, "0");
  const d = String(dt.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function formatTodayFr(isoDate: string): string {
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

function formatDividendEventLabel(item: UpcomingDividendItem): string {
  const dtShort = formatEarningsDateShort(item.event_date);
  if (item.event_type === "payment_date") return `Versement · ${dtShort}`;
  if (item.event_type === "both") return `Détach. & Vers. · ${dtShort}`;
  return `Détachement · ${dtShort}`;
}

function formatDaysUntilFr(days: number): string {
  if (days <= 0) return "Aujourd'hui";
  if (days === 1) return "Demain";
  return `Dans ${days} j`;
}

export function EarningsTodayAlertModal({
  userId,
  suppressed = false,
  onOpenSymbol,
  onOpenCalendar,
}: EarningsTodayAlertModalProps) {
  const [open, setOpen] = useState(false);
  const [todayIso, setTodayIso] = useState<string>("");
  const [items, setItems] = useState<EarningsCalendarItem[]>([]);
  const [dividends, setDividends] = useState<UpcomingDividendItem[]>([]);
  const [unseenSet, setUnseenSet] = useState<Set<string>>(() => new Set());
  const [hadPriorDismissal, setHadPriorDismissal] = useState(false);
  const [section, setSection] = useState<AlertSection>("earnings");
  const [filter, setFilter] = useState<AlertFilter>("all");

  useEffect(() => {
    if (!userId) return;
    const ctrl = new AbortController();
    const localToday = getLocalTodayIso();

    Promise.allSettled([
      fetchEarningsCalendar({
        scope: "followed",
        from_date: localToday,
        to_date: localToday,
        status: "all",
        limit: 100,
        signal: ctrl.signal,
      }),
      fetchUpcomingDividends({
        days_ahead: 30,
        signal: ctrl.signal,
      }),
    ])
      .then(([earnRes, divRes]) => {
        if (ctrl.signal.aborted) return;
        const todayItems =
          earnRes.status === "fulfilled"
            ? (earnRes.value.items || []).filter(item => item.report_date === localToday)
            : [];
        const upcomingDivs =
          divRes.status === "fulfilled" ? divRes.value.items || [] : [];

        if (todayItems.length === 0 && upcomingDivs.length === 0) return;

        const allKeys = [
          ...todayItems.map(it => normalizeAlertSymbol(it.symbol)),
          ...upcomingDivs.map(d => buildDividendAlertKey(d.symbol, d.event_type, d.event_date)),
        ].filter(Boolean);

        const storage = typeof window !== "undefined" ? window.localStorage : null;
        const dismissed = readDismissedEarningsSymbols(storage, userId, localToday);
        const unseen = getUnseenEarningsSymbols(allKeys, dismissed);
        if (unseen.length === 0) return;

        setTodayIso(localToday);
        setItems(todayItems);
        setDividends(upcomingDivs);
        setUnseenSet(new Set(unseen));
        setHadPriorDismissal(dismissed.size > 0);
        setSection(todayItems.length > 0 ? "earnings" : "dividends");
        setFilter("all");
        setOpen(true);
      })
      .catch(() => {
        // Vérification silencieuse au démarrage : ne pas perturber l'utilisateur si hors-ligne ou base vide.
      });

    return () => ctrl.abort();
  }, [userId]);

  const counts = useMemo(() => {
    let portfolio = 0;
    let watchlist = 0;
    let indices = 0;
    for (const item of items) {
      if (item.in_portfolio) portfolio += 1;
      if (item.in_watchlist) watchlist += 1;
      if (item.indices.length > 0) indices += 1;
    }
    return { all: items.length, portfolio, watchlist, indices };
  }, [items]);

  const visibleItems = useMemo(() => {
    if (filter === "portfolio") return items.filter(it => it.in_portfolio);
    if (filter === "watchlist") return items.filter(it => it.in_watchlist);
    if (filter === "indices") return items.filter(it => it.indices.length > 0);
    return items;
  }, [filter, items]);

  function acknowledgeAndClose() {
    if (userId && todayIso && (items.length > 0 || dividends.length > 0) && typeof window !== "undefined") {
      const keys = [
        ...items.map(it => it.symbol),
        ...dividends.map(d => buildDividendAlertKey(d.symbol, d.event_type, d.event_date)),
      ].filter(Boolean);
      writeDismissedEarningsSymbols(window.localStorage, userId, todayIso, keys);
    }
    setOpen(false);
  }

  useEffect(() => {
    if (!open || suppressed) return;
    function onKeyDown(ev: KeyboardEvent) {
      const { key: pressed } = ev;
      if (pressed === "Escape") {
        ev.preventDefault();
        acknowledgeAndClose();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  if (!open || suppressed || (items.length === 0 && dividends.length === 0)) {
    return null;
  }

  const hasBoth = items.length > 0 && dividends.length > 0;
  const activeSection: AlertSection =
    section === "dividends" && dividends.length > 0
      ? "dividends"
      : items.length > 0
        ? "earnings"
        : "dividends";

  const modalTitle = hasBoth
    ? "Résultats du jour & Dividendes du mois"
    : items.length > 0
      ? "Résultats publiés aujourd'hui"
      : "Dividendes du mois (listes de suivi)";

  const subtitleParts: string[] = [formatTodayFr(todayIso)];
  if (items.length > 0) {
    subtitleParts.push(`${items.length} résultat${items.length > 1 ? "s" : ""}`);
  }
  if (dividends.length > 0) {
    subtitleParts.push(`${dividends.length} dividende${dividends.length > 1 ? "s" : ""} sur 30 j`);
  }

  const activeFilterTabs = (
    [
      ["all", "Tous", counts.all],
      ["portfolio", "Portefeuille", counts.portfolio],
      ["watchlist", "Watchlists", counts.watchlist],
      ["indices", "Grands indices", counts.indices],
    ] as const
  ).filter(([tabId, , cnt]) => tabId === "all" || cnt > 0);

  return (
    <div
      className={styles.backdrop}
      role="presentation"
      onClick={ev => {
        if (ev.target === ev.currentTarget) {
          acknowledgeAndClose();
        }
      }}
    >
      <div
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="earnings-today-alert-title"
      >
        <header className={styles.header}>
          <div className={styles.headerLeft}>
            <span className={styles.iconBadge} aria-hidden="true">
              {activeSection === "dividends" ? <Coins size={18} /> : <CalendarDays size={18} />}
            </span>
            <div className={styles.titleBlock}>
              <h2 id="earnings-today-alert-title" className={styles.title}>
                {modalTitle}
              </h2>
              <p className={styles.subtitle}>{subtitleParts.join(" · ")}</p>
            </div>
          </div>
          <button
            type="button"
            className={styles.closeBtn}
            onClick={acknowledgeAndClose}
            aria-label="Fermer l'alerte finance"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </header>

        {hasBoth && (
          <div className={styles.sectionTabs} role="tablist" aria-label="Type d'alertes">
            <button
              type="button"
              role="tab"
              aria-selected={activeSection === "earnings"}
              className={`${styles.sectionTab} ${activeSection === "earnings" ? styles.sectionTabActive : ""}`}
              onClick={() => setSection("earnings")}
            >
              <CalendarDays size={14} aria-hidden="true" />
              <span>Résultats aujourd&apos;hui</span>
              <span className={styles.filterCount}>{items.length}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeSection === "dividends"}
              className={`${styles.sectionTab} ${activeSection === "dividends" ? styles.sectionTabActive : ""}`}
              onClick={() => setSection("dividends")}
            >
              <Coins size={14} aria-hidden="true" />
              <span>Dividendes du mois</span>
              <span className={styles.filterCount}>{dividends.length}</span>
            </button>
          </div>
        )}

        {activeSection === "earnings" && activeFilterTabs.length > 2 && (
          <div className={styles.filterBar} role="tablist" aria-label="Filtrer les résultats du jour">
            {activeFilterTabs.map(([tabId, label, cnt]) => (
              <button
                key={tabId}
                type="button"
                role="tab"
                aria-selected={filter === tabId}
                className={`${styles.filterPill} ${filter === tabId ? styles.filterPillActive : ""}`}
                onClick={() => setFilter(tabId)}
              >
                <span>{label}</span>
                <span className={styles.filterCount}>{cnt}</span>
              </button>
            ))}
          </div>
        )}

        <div className={styles.body}>
          {activeSection === "earnings" ? (
            <ul className={styles.list}>
              {visibleItems.map(item => {
                const timingShort = formatEarningsTimingShort(item.timing_code);
                const isNewSinceLastSeen =
                  hadPriorDismissal && unseenSet.has(normalizeAlertSymbol(item.symbol));
                return (
                  <li
                    key={`${item.eod_code}-${item.report_date}-${item.fiscal_date}`}
                    className={styles.row}
                  >
                    <div className={styles.companyCol}>
                      <div className={styles.companyLine}>
                        <button
                          type="button"
                          className={styles.symbolBtn}
                          onClick={() => {
                            acknowledgeAndClose();
                            onOpenSymbol(item.symbol);
                          }}
                        >
                          {item.symbol}
                        </button>
                        <span className={styles.companyName}>{item.company_name}</span>
                        {isNewSinceLastSeen && <span className={styles.newBadge}>Nouveau</span>}
                      </div>
                      <div className={styles.tagsRow}>
                        {item.in_portfolio && (
                          <span className={styles.tagPortfolio}>
                            Portefeuille{item.portfolio_names[0] ? ` · ${item.portfolio_names[0]}` : ""}
                          </span>
                        )}
                        {item.in_watchlist && (
                          <span
                            className={styles.tagWatchlist}
                            title={item.watchlist_names?.join(", ") || "Watchlist"}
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

                    <div className={styles.metaCol}>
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
                        <span className={styles.timingMuted}>Horaire N/C</span>
                      )}

                      <div className={styles.epsLine}>
                        {item.eps_actual != null ? (
                          <>
                            <span className={styles.epsVal}>
                              BPA {item.eps_actual.toFixed(2)} {item.currency}
                            </span>
                            {item.surprise_pct != null && (
                              <span className={item.surprise_pct >= 0 ? styles.pos : styles.neg}>
                                {item.surprise_pct >= 0 ? "+" : ""}
                                {item.surprise_pct.toFixed(1)}%
                              </span>
                            )}
                          </>
                        ) : item.eps_estimate != null ? (
                          <span className={styles.epsMuted}>
                            Est. {item.eps_estimate.toFixed(2)} {item.currency}
                          </span>
                        ) : (
                          <span className={styles.epsMuted}>BPA N/C</span>
                        )}
                      </div>
                    </div>

                    <div className={styles.actionCol}>
                      <button
                        type="button"
                        className={styles.openBtn}
                        onClick={() => {
                          acknowledgeAndClose();
                          onOpenSymbol(item.symbol);
                        }}
                      >
                        Fiche
                        <ExternalLink size={12} aria-hidden="true" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <ul className={styles.list}>
              {dividends.map(div => {
                const divKey = buildDividendAlertKey(div.symbol, div.event_type, div.event_date);
                const isNewSinceLastSeen = hadPriorDismissal && unseenSet.has(divKey);
                const badgeClass =
                  div.days_until <= 0
                    ? styles.divTodayBadge
                    : div.event_type === "payment_date"
                      ? styles.divPayBadge
                      : styles.divExBadge;
                return (
                  <li
                    key={`${div.eod_ticker}-${div.event_type}-${div.event_date}`}
                    className={styles.row}
                  >
                    <div className={styles.companyCol}>
                      <div className={styles.companyLine}>
                        <button
                          type="button"
                          className={styles.symbolBtn}
                          onClick={() => {
                            acknowledgeAndClose();
                            onOpenSymbol(div.symbol);
                          }}
                        >
                          {div.symbol}
                        </button>
                        <span className={styles.companyName}>{div.company_name}</span>
                        {isNewSinceLastSeen && <span className={styles.newBadge}>Nouveau</span>}
                      </div>
                      <div className={styles.tagsRow}>
                        {div.watchlist_names.length > 0 && (
                          <span
                            className={styles.tagWatchlist}
                            title={div.watchlist_names.join(", ")}
                          >
                            Watchlist · {div.watchlist_names[0]}
                            {div.watchlist_names.length > 1
                              ? ` +${div.watchlist_names.length - 1}`
                              : ""}
                          </span>
                        )}
                        {div.in_portfolio && (
                          <span className={styles.tagPortfolio}>
                            Portefeuille{div.portfolio_names[0] ? ` · ${div.portfolio_names[0]}` : ""}
                          </span>
                        )}
                        {div.event_type === "payment_date" && div.ex_date && (
                          <span className={styles.tagIndex}>
                            Détaché {formatEarningsDateShort(div.ex_date)}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className={styles.metaCol}>
                      <span className={`${styles.timingBadge} ${badgeClass}`}>
                        <Coins size={11} aria-hidden="true" />
                        {formatDaysUntilFr(div.days_until)} · {formatDividendEventLabel(div)}
                      </span>
                      <div className={styles.epsLine}>
                        {div.amount != null ? (
                          <span className={styles.epsVal}>
                            {div.amount.toFixed(2)} {div.currency}
                          </span>
                        ) : (
                          <span className={styles.epsMuted}>Montant N/C</span>
                        )}
                        {div.dividend_yield_pct != null && (
                          <span className={styles.divSubMeta}>
                            ({div.dividend_yield_pct.toFixed(2)}%)
                          </span>
                        )}
                      </div>
                    </div>

                    <div className={styles.actionCol}>
                      <button
                        type="button"
                        className={styles.openBtn}
                        onClick={() => {
                          acknowledgeAndClose();
                          onOpenSymbol(div.symbol);
                        }}
                      >
                        Fiche
                        <ExternalLink size={12} aria-hidden="true" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <footer className={styles.footer}>
          <button
            type="button"
            className={styles.secondaryBtn}
            onClick={() => {
              acknowledgeAndClose();
              onOpenCalendar();
            }}
          >
            <CalendarDays size={14} aria-hidden="true" />
            Voir le calendrier
          </button>
          <button type="button" className={styles.primaryBtn} onClick={acknowledgeAndClose}>
            Compris
          </button>
        </footer>
      </div>
    </div>
  );
}
