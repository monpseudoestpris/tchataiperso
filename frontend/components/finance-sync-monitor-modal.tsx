"use client";

import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Info,
  LoaderCircle,
  Pause,
  Play,
  RefreshCw,
  Search,
  Square,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  clearFinanceSyncLogs,
  fetchFinanceSyncLogs,
  stopFinanceSyncNow,
  type FinanceSyncLogEvent,
  type FinanceSyncLogLevel,
  type FinanceSyncLogsResponse,
} from "@/lib/api";

import styles from "./finance-sync-monitor-modal.module.css";

type FinanceSyncMonitorModalProps = {
  open: boolean;
  onClose: () => void;
  onStopped?: () => void;
};

const PHASE_LABELS: Record<string, string> = {
  idle: "En veille",
  daily_sync: "Synchro quotidienne",
  eufund_bulk: "Bulk Fonds .EUFUND",
  screener_rebuild: "Réindexation Screener",
  load_missing: "Tout charger",
  single_source: "Source ciblée",
  upgrade_eodhd: "Upgrade EODHD",
  screener_hydrate: "Hydrate Screener",
  screener_bars: "Cours Screener",
  fundamentals: "Fondamentaux",
  sync: "Synchro",
};

function formatTimeOnly(iso: string | null | undefined): string {
  if (!iso) return "—";
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso.slice(11, 19) || iso;
    return d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  } catch {
    return iso.slice(11, 19) || iso;
  }
}

function formatElapsed(startedAt: string | null | undefined, nowMs: number): string {
  if (!startedAt) return "—";
  const startMs = Date.parse(startedAt);
  if (!Number.isFinite(startMs)) return "—";
  const sec = Math.max(0, Math.floor((nowMs - startMs) / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  if (m >= 60) {
    const h = Math.floor(m / 60);
    return `${h}h ${String(m % 60).padStart(2, "0")}m ${String(s).padStart(2, "0")}s`;
  }
  return m > 0 ? `${m}m ${String(s).padStart(2, "0")}s` : `${s}s`;
}

export function FinanceSyncMonitorModal({ open, onClose, onStopped }: FinanceSyncMonitorModalProps) {
  const [data, setData] = useState<FinanceSyncLogsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [levelFilter, setLevelFilter] = useState<"all" | FinanceSyncLogLevel>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [autoScroll, setAutoScroll] = useState(true);
  const [stopping, setStopping] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const logListRef = useRef<HTMLDivElement | null>(null);

  const loadLogs = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await fetchFinanceSyncLogs({ limit: 300 });
      setData(res);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible de lire le journal de synchronisation.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    fetchFinanceSyncLogs({ limit: 300 })
      .then((res) => {
        if (!cancelled) {
          setData(res);
          setError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Impossible de lire le journal de synchronisation.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!open || !autoRefresh) return;
    const id = window.setInterval(() => {
      setNowMs(Date.now());
      void loadLogs(true);
    }, 2000);
    return () => window.clearInterval(id);
  }, [open, autoRefresh, loadLogs]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open, onClose]);

  const filteredEvents = useMemo<FinanceSyncLogEvent[]>(() => {
    const events = data?.events ?? [];
    const q = searchQuery.trim().toLowerCase();
    return events.filter((ev) => {
      if (levelFilter !== "all" && ev.level !== levelFilter) return false;
      if (!q) return true;
      return (
        ev.message.toLowerCase().includes(q) ||
        ev.phase.toLowerCase().includes(q) ||
        (ev.detail ? ev.detail.toLowerCase().includes(q) : false)
      );
    });
  }, [data?.events, levelFilter, searchQuery]);

  useEffect(() => {
    if (!open || !autoScroll || !logListRef.current) return;
    logListRef.current.scrollTop = logListRef.current.scrollHeight;
  }, [open, autoScroll, filteredEvents.length]);

  if (!open) return null;

  const progress = data?.progress;
  const cov = progress?.coverage;
  const counts = data?.counts ?? { total: 0, errors: 0, warnings: 0, successes: 0 };
  const activeTickers = data?.active_ticker_syncs?.filter((t) => t.syncing) ?? [];
  const isRunning = Boolean(progress?.is_running);
  const phaseLabel = PHASE_LABELS[progress?.phase || "idle"] || progress?.phase || "Synchro";

  async function handleStop() {
    if (stopping) return;
    setStopping(true);
    try {
      await stopFinanceSyncNow();
      await loadLogs(true);
      onStopped?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible d'arrêter la synchronisation.");
    } finally {
      setStopping(false);
    }
  }

  async function handleClear() {
    if (clearing) return;
    setClearing(true);
    try {
      await clearFinanceSyncLogs();
      await loadLogs(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible de vider le journal.");
    } finally {
      setClearing(false);
    }
  }

  async function handleCopy() {
    const lines = filteredEvents.map(
      (ev) => `[${formatTimeOnly(ev.ts)}] [${ev.level.toUpperCase()}] [${ev.phase}] ${ev.message}${ev.detail ? ` — ${ev.detail}` : ""}`,
    );
    const text = lines.join("\n") || "Aucun événement dans le journal.";
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      /* ignore clipboard refusal */
    }
  }

  return (
    <div
      className={styles.backdrop}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Moniteur et journal détaillé de synchronisation Finance"
    >
      <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
        <header className={styles.header}>
          <div className={styles.headerLeft}>
            <span className={`${styles.statusBadge} ${isRunning ? styles.statusRunning : styles.statusIdle}`}>
              {isRunning ? <LoaderCircle size={13} className="spin" /> : <Activity size={13} />}
              <span>{isRunning ? phaseLabel : "En veille"}</span>
            </span>
            <div>
              <h3 className={styles.title}>Moniteur &amp; Journal de Synchronisation</h3>
              <p className={styles.subtitle}>
                Suivi temps réel des phases, écritures SQLite, erreurs et synchros unitaires (0 crédit API).
              </p>
            </div>
          </div>
          <div className={styles.headerActions}>
            <button
              type="button"
              className={styles.iconBtn}
              onClick={() => setAutoRefresh((v) => !v)}
              title={autoRefresh ? "Mettre en pause le rafraîchissement auto (2s)" : "Reprendre le rafraîchissement auto"}
            >
              {autoRefresh ? <Pause size={13} /> : <Play size={13} />}
              <span>{autoRefresh ? "Live 2s" : "En pause"}</span>
            </button>
            <button
              type="button"
              className={styles.iconBtn}
              onClick={() => void loadLogs(false)}
              disabled={loading}
              title="Actualiser maintenant"
            >
              <RefreshCw size={13} className={loading ? "spin" : ""} />
            </button>
            <button
              type="button"
              className={styles.closeBtn}
              onClick={onClose}
              aria-label="Fermer le moniteur de synchronisation"
            >
              <X size={16} />
            </button>
          </div>
        </header>

        {error && <div className={styles.errorBanner}>{error}</div>}

        <section className={styles.liveCard}>
          <div className={styles.liveTop}>
            <div className={styles.liveText}>
              <strong className={styles.liveLabel}>
                {isRunning
                  ? progress?.current_label || `${phaseLabel} en cours…`
                  : progress?.last_message || "Aucune synchronisation active pour le moment."}
              </strong>
              <span className={styles.liveMeta}>
                {isRunning ? (
                  <>
                    Étape <strong>{progress?.completed_steps ?? 0}</strong> / <strong>{progress?.total_steps ?? 0}</strong>
                    {" · "}Durée : <strong>{formatElapsed(progress?.started_at, nowMs)}</strong>
                    {" · "}Déclencheur : {progress?.trigger === "auto" ? "Auto 04h00" : "Manuel"}
                  </>
                ) : (
                  <>
                    Dernière fin : <strong>{formatTimeOnly(progress?.last_completed_at)}</strong>
                    {" · "}Dernière MAJ : <strong>{formatTimeOnly(progress?.updated_at)}</strong>
                  </>
                )}
              </span>
            </div>
            <div className={styles.liveRight}>
              <span className={styles.pctBig}>{isRunning ? `${progress?.percent ?? 0}%` : "100%"}</span>
              {isRunning && (
                <button
                  type="button"
                  className={styles.stopBtn}
                  onClick={() => void handleStop()}
                  disabled={stopping}
                >
                  <Square size={11} />
                  <span>{stopping ? "Arrêt…" : "Arrêter"}</span>
                </button>
              )}
            </div>
          </div>
          <div className={styles.progressTrack}>
            <div
              className={`${styles.progressFill} ${isRunning ? styles.progressFillActive : ""}`}
              style={{ width: `${Math.max(isRunning ? 4 : 0, Math.min(100, progress?.percent ?? 0))}%` }}
            />
          </div>
        </section>

        <section className={styles.kpiGrid}>
          <div className={styles.kpiCard}>
            <span className={styles.kpiLabel}>Cours EOD (actions/ETFs)</span>
            <strong className={styles.kpiVal}>
              {cov ? `${Math.round(cov.eod_up_to_date_pct)}%` : "—"}
            </strong>
            <span className={styles.kpiSub}>
              {cov ? `${cov.eod_up_to_date.toLocaleString("fr-FR")} / ${cov.tracked_tickers.toLocaleString("fr-FR")}` : "—"}
            </span>
          </div>
          <div className={styles.kpiCard}>
            <span className={styles.kpiLabel}>Fonds .EUFUND (toutes devises)</span>
            <strong className={styles.kpiVal}>
              {cov && (cov.funds_total ?? 0) > 0 ? `${Math.round(cov.funds_loaded_pct ?? 0)}%` : "—"}
            </strong>
            <span className={styles.kpiSub}>
              {cov && (cov.funds_total ?? 0) > 0
                ? `${(cov.funds_loaded ?? 0).toLocaleString("fr-FR")} / ${(cov.funds_total ?? 0).toLocaleString("fr-FR")}`
                : "Aucun fonds"}
            </span>
          </div>
          <div className={styles.kpiCard}>
            <span className={styles.kpiLabel}>Fondamentaux</span>
            <strong className={styles.kpiVal}>
              {cov ? `${Math.round(cov.fundamentals_up_to_date_pct)}%` : "—"}
            </strong>
            <span className={styles.kpiSub}>
              {cov
                ? `${cov.fundamentals_up_to_date.toLocaleString("fr-FR")} / ${cov.fundamentals_tracked.toLocaleString("fr-FR")}`
                : "—"}
            </span>
          </div>
          <div className={styles.kpiCard}>
            <span className={styles.kpiLabel}>Alertes journal</span>
            <strong className={styles.kpiVal}>
              {counts.errors > 0 ? `${counts.errors} err.` : counts.warnings > 0 ? `${counts.warnings} avert.` : "0 alerte"}
            </strong>
            <span className={styles.kpiSub}>{counts.total} événement(s) en mémoire</span>
          </div>
        </section>

        {activeTickers.length > 0 && (
          <section className={styles.tickerStrip}>
            <span className={styles.tickerStripTitle}>Synchros unitaires actives ({activeTickers.length}) :</span>
            <div className={styles.tickerChips}>
              {activeTickers.map((t) => (
                <span key={t.canonical_symbol} className={styles.tickerChip}>
                  <LoaderCircle size={11} className="spin" />
                  <strong>{t.canonical_symbol}</strong>
                  <span>{t.stage_label || "Synchro…"}</span>
                  <span>{t.progress_pct ?? 0}%</span>
                </span>
              ))}
            </div>
          </section>
        )}

        <section className={styles.toolbar}>
          <div className={styles.filterGroup} role="tablist" aria-label="Filtrer par gravité">
            {(
              [
                ["all", `Tout (${counts.total})`],
                ["error", `Erreurs (${counts.errors})`],
                ["warning", `Avert. (${counts.warnings})`],
                ["success", `Succès (${counts.successes})`],
              ] as const
            ).map(([lvl, label]) => (
              <button
                key={lvl}
                type="button"
                role="tab"
                aria-selected={levelFilter === lvl}
                className={`${styles.filterBtn} ${levelFilter === lvl ? styles.filterBtnActive : ""}`}
                onClick={() => setLevelFilter(lvl)}
              >
                {label}
              </button>
            ))}
          </div>

          <div className={styles.toolbarRight}>
            <div className={styles.searchWrap}>
              <Search size={12} className={styles.searchIcon} />
              <input
                type="text"
                className={styles.searchInput}
                placeholder="Filtrer le journal…"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>
            <label className={styles.autoScrollLabel}>
              <input
                type="checkbox"
                checked={autoScroll}
                onChange={(e) => setAutoScroll(e.target.checked)}
              />
              <span>Suivre</span>
            </label>
            <button type="button" className={styles.iconBtn} onClick={() => void handleCopy()} title="Copier le journal affiché">
              {copied ? <Check size={12} /> : <Copy size={12} />}
              <span>{copied ? "Copié" : "Copier"}</span>
            </button>
            <button
              type="button"
              className={styles.iconBtn}
              onClick={() => void handleClear()}
              disabled={clearing || counts.total === 0}
              title="Vider le journal en mémoire"
            >
              <Trash2 size={12} />
            </button>
          </div>
        </section>

        <div ref={logListRef} className={styles.logList} role="log" aria-live="polite">
          {filteredEvents.length === 0 ? (
            <div className={styles.emptyLog}>
              Aucun événement enregistré pour ce filtre. Les étapes apparaîtront ici dès qu&apos;une synchronisation démarre.
            </div>
          ) : (
            filteredEvents.map((ev) => (
              <div key={ev.id} className={`${styles.logRow} ${styles[`lvl_${ev.level}`]}`}>
                <span className={styles.logTime}>{formatTimeOnly(ev.ts)}</span>
                <span className={styles.logIcon} aria-hidden="true">
                  {ev.level === "error" ? (
                    <XCircle size={13} />
                  ) : ev.level === "warning" ? (
                    <AlertTriangle size={13} />
                  ) : ev.level === "success" ? (
                    <CheckCircle2 size={13} />
                  ) : (
                    <Info size={13} />
                  )}
                </span>
                <span className={styles.logPhase}>{PHASE_LABELS[ev.phase] || ev.phase}</span>
                <span className={styles.logMsg}>
                  {ev.message}
                  {ev.detail && <span className={styles.logDetail}> · {ev.detail}</span>}
                </span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
