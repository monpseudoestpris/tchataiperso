"use client";

import { useEffect, useMemo, useState } from "react";
import { CalendarDays, ExternalLink, Moon, Sun, X } from "lucide-react";
import {
  fetchEarningsCalendar,
  formatEarningsTimingShort,
  type EarningsCalendarItem,
} from "@/lib/finance-api";
import {
  getUnseenEarningsSymbols,
  normalizeAlertSymbol,
  readDismissedEarningsSymbols,
  writeDismissedEarningsSymbols,
} from "@/lib/earnings-alert-storage";
import styles from "./earnings-today-alert-modal.module.css";

type AlertFilter = "all" | "portfolio" | "watchlist" | "indices";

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

export function EarningsTodayAlertModal({
  userId,
  suppressed = false,
  onOpenSymbol,
  onOpenCalendar,
}: EarningsTodayAlertModalProps) {
  const [open, setOpen] = useState(false);
  const [todayIso, setTodayIso] = useState<string>("");
  const [items, setItems] = useState<EarningsCalendarItem[]>([]);
  const [unseenSet, setUnseenSet] = useState<Set<string>>(() => new Set());
  const [hadPriorDismissal, setHadPriorDismissal] = useState(false);
  const [filter, setFilter] = useState<AlertFilter>("all");

  useEffect(() => {
    if (!userId) return;
    const ctrl = new AbortController();
    const localToday = getLocalTodayIso();

    fetchEarningsCalendar({
      scope: "followed",
      from_date: localToday,
      to_date: localToday,
      status: "all",
      limit: 100,
      signal: ctrl.signal,
    })
      .then(res => {
        if (ctrl.signal.aborted) return;
        const todayItems = (res.items || []).filter(item => item.report_date === localToday);
        if (todayItems.length === 0) return;

        const storage = typeof window !== "undefined" ? window.localStorage : null;
        const dismissed = readDismissedEarningsSymbols(storage, userId, localToday);
        const unseen = getUnseenEarningsSymbols(
          todayItems.map(it => it.symbol),
          dismissed,
        );
        if (unseen.length === 0) return;

        setTodayIso(localToday);
        setItems(todayItems);
        setUnseenSet(new Set(unseen));
        setHadPriorDismissal(dismissed.size > 0);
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
    if (userId && todayIso && items.length > 0 && typeof window !== "undefined") {
      writeDismissedEarningsSymbols(
        window.localStorage,
        userId,
        todayIso,
        items.map(it => it.symbol),
      );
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

  if (!open || suppressed || items.length === 0) {
    return null;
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
              <CalendarDays size={18} />
            </span>
            <div className={styles.titleBlock}>
              <h2 id="earnings-today-alert-title" className={styles.title}>
                Résultats publiés aujourd&apos;hui
              </h2>
              <p className={styles.subtitle}>
                {formatTodayFr(todayIso)} · {items.length} action{items.length > 1 ? "s" : ""} suivie
                {items.length > 1 ? "s" : ""}
              </p>
            </div>
          </div>
          <button
            type="button"
            className={styles.closeBtn}
            onClick={acknowledgeAndClose}
            aria-label="Fermer l'alerte résultats"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </header>

        {activeFilterTabs.length > 2 && (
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
