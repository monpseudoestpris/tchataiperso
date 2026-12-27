"use client";

import { CheckCircle2, DownloadCloud, LoaderCircle, RefreshCw, ShieldAlert, X } from "lucide-react";
import { useMemo, useState } from "react";

import type { FinanceSyncMissingSummary } from "@/lib/api";
import { OFFLINE_DISABLED_REASON, useOfflineMode } from "@/lib/offline-mode";

import styles from "./finance-sync-panel.module.css";

function fmt(n: number): string {
  return n.toLocaleString("fr-FR");
}

type FinanceSyncMissingDrawerProps = {
  summary: FinanceSyncMissingSummary | null;
  loading: boolean;
  error: string | null;
  disabled: boolean;
  launching: boolean;
  onRefresh: () => void;
  onLaunch: (opts: { include_catalogs: boolean; include_bars: boolean; include_fundamentals: boolean }) => void;
  onClose: () => void;
};

export function FinanceSyncMissingDrawer({
  summary,
  loading,
  error,
  disabled,
  launching,
  onRefresh,
  onLaunch,
  onClose,
}: FinanceSyncMissingDrawerProps) {
  const { isOffline } = useOfflineMode();
  const [includeCatalogs, setIncludeCatalogs] = useState(true);
  const [includeBars, setIncludeBars] = useState(true);
  const [includeFundamentals, setIncludeFundamentals] = useState(true);

  const selectedStats = useMemo(() => {
    if (!summary) return { items: 0, calls: 0 };
    const catItems = includeCatalogs ? summary.missing_catalogs_count : 0;
    const barItems = includeBars ? summary.total_missing_bars : 0;
    const fundItems = includeFundamentals ? summary.missing_fundamentals : 0;
    return {
      items: catItems + barItems + fundItems,
      calls: catItems + barItems + fundItems * 11,
    };
  }, [summary, includeCatalogs, includeBars, includeFundamentals]);

  const barsDetailParts = useMemo(() => {
    if (!summary) return [];
    const parts: string[] = [];
    if (summary.missing_watchlist_bars > 0) parts.push(`${fmt(summary.missing_watchlist_bars)} watchlists`);
    if (summary.missing_commodities > 0) parts.push(`${fmt(summary.missing_commodities)} matières prem.`);
    if (summary.missing_index_bars > 0) parts.push(`${fmt(summary.missing_index_bars)} indices`);
    if (summary.missing_stock_bars > 0) {
      const exchTxt = Object.entries(summary.missing_stock_bars_by_exchange)
        .map(([c, n]) => `${c}: ${fmt(n)}`)
        .join(", ");
      parts.push(`${fmt(summary.missing_stock_bars)} actions${exchTxt ? ` (${exchTxt})` : ""}`);
    }
    if (summary.missing_etf_bars > 0) {
      const exchTxt = Object.entries(summary.missing_etf_bars_by_exchange)
        .map(([c, n]) => `${c}: ${fmt(n)}`)
        .join(", ");
      parts.push(`${fmt(summary.missing_etf_bars)} ETFs${exchTxt ? ` (${exchTxt})` : ""}`);
    }
    return parts;
  }, [summary]);

  const canLaunch =
    !disabled &&
    !isOffline &&
    !launching &&
    !loading &&
    Boolean(summary) &&
    (includeCatalogs || includeBars || includeFundamentals) &&
    selectedStats.items > 0;

  return (
    <div className={styles.missingDrawer} role="region" aria-label="Tout charger ce qui manque en une fois">
      <div className={styles.missingHeader}>
        <div className={styles.missingTitleBlock}>
          <DownloadCloud size={15} />
          <strong>Tout charger ce qui manque en une fois</strong>
          {summary && summary.total_missing_items > 0 && (
            <span className={styles.infoBadge}>{fmt(summary.total_missing_items)} élément(s)</span>
          )}
        </div>
        <div className={styles.rowActions}>
          <button
            type="button"
            className={styles.ghostBtn}
            disabled={loading || launching}
            onClick={onRefresh}
            title="Recalculer l'inventaire local (0 crédit API)"
          >
            <RefreshCw size={12} className={loading ? "spin" : ""} />
            <span>Actualiser</span>
          </button>
          <button type="button" className={styles.ghostBtn} onClick={onClose} aria-label="Fermer le tiroir">
            <X size={13} />
          </button>
        </div>
      </div>

      {loading && !summary ? (
        <div className={styles.missingEmpty}>
          <LoaderCircle size={14} className="spin" />
          <span>Calcul de l&apos;inventaire local des données manquantes (0 call)…</span>
        </div>
      ) : error ? (
        <div className="finance-modal-error">⚠️ {error}</div>
      ) : summary && summary.total_missing_items === 0 ? (
        <div className={styles.missingEmpty}>
          <CheckCircle2 size={15} />
          <span>Toutes les données de vos sources configurées sont déjà chargées en base !</span>
        </div>
      ) : summary ? (
        <>
          <div className={styles.missingGrid}>
            <label className={styles.missingOption}>
              <input
                type="checkbox"
                checked={includeCatalogs}
                disabled={launching || summary.missing_catalogs_count === 0}
                onChange={e => setIncludeCatalogs(e.target.checked)}
              />
              <div className={styles.missingOptionBody}>
                <div className={styles.missingOptionTitle}>
                  <span>Catalogues manquants</span>
                  <strong className={styles.codeBadge}>{fmt(summary.missing_catalogs_count)}</strong>
                </div>
                <span className={styles.sourceMeta}>
                  {summary.missing_catalogs.length > 0
                    ? summary.missing_catalogs.join(", ")
                    : "Tous les catalogues configurés sont en base"}
                </span>
              </div>
            </label>

            <label className={styles.missingOption}>
              <input
                type="checkbox"
                checked={includeBars}
                disabled={launching || summary.total_missing_bars === 0}
                onChange={e => setIncludeBars(e.target.checked)}
              />
              <div className={styles.missingOptionBody}>
                <div className={styles.missingOptionTitle}>
                  <span>Cours EOD manquants (sans plafond 80/150)</span>
                  <strong className={styles.codeBadge}>{fmt(summary.total_missing_bars)}</strong>
                </div>
                <span className={styles.sourceMeta}>
                  {barsDetailParts.length > 0
                    ? barsDetailParts.join(" · ")
                    : "Aucun historique EOD manquant sur vos sources actives"}
                </span>
              </div>
            </label>

            <label className={styles.missingOption}>
              <input
                type="checkbox"
                checked={includeFundamentals}
                disabled={launching || summary.missing_fundamentals === 0}
                onChange={e => setIncludeFundamentals(e.target.checked)}
              />
              <div className={styles.missingOptionBody}>
                <div className={styles.missingOptionTitle}>
                  <span>Fondamentaux en attente (sans plafond quotidien)</span>
                  <strong className={styles.codeBadge}>{fmt(summary.missing_fundamentals)}</strong>
                </div>
                <span className={styles.sourceMeta}>
                  {summary.missing_fundamentals > 0
                    ? `${fmt(summary.fundamentals_breakdown.never_loaded)} jamais chargés · ${fmt(
                        summary.fundamentals_breakdown.reported,
                      )} résultats publiés · ${fmt(summary.fundamentals_breakdown.due)} échus`
                    : "Tous les fondamentaux suivis sont à jour"}
                </span>
              </div>
            </label>
          </div>

          <div className={styles.missingFooter}>
            <div className={styles.missingSafetyNote}>
              <ShieldAlert size={13} />
              <span>
                Estimation : <strong>≈ {fmt(selectedStats.calls)}</strong> calls EODHD · la marge de sécurité du quota (
                <strong>{summary.safety_floor_pct} %</strong>) reste active et vous pouvez cliquer sur{" "}
                <strong>Arrêter</strong> à tout moment.
              </span>
            </div>

            <button
              type="button"
              className={styles.primaryBtn}
              disabled={!canLaunch}
              onClick={() =>
                onLaunch({
                  include_catalogs: includeCatalogs,
                  include_bars: includeBars,
                  include_fundamentals: includeFundamentals,
                })
              }
              title={
                isOffline
                  ? OFFLINE_DISABLED_REASON
                  : "Lancer le chargement en arrière-plan de tous les éléments manquants cochés"
              }
            >
              {launching ? <LoaderCircle size={13} className="spin" /> : <DownloadCloud size={13} />}
              <span>
                {launching
                  ? "Lancement…"
                  : `Lancer le chargement complet (${fmt(selectedStats.items)})`}
              </span>
            </button>
          </div>
        </>
      ) : null}
    </div>
  );
}
