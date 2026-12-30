"use client";

import { DownloadCloud, Layers, LoaderCircle, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import {
  fetchEufundBulkSummary,
  runEufundBulkBackfill,
  type FinanceEufundBulkMode,
  type FinanceEufundBulkSummary,
  type FinanceSyncStateResponse,
} from "@/lib/api";
import { OFFLINE_DISABLED_REASON, useOfflineMode } from "@/lib/offline-mode";

import styles from "./finance-eufund-bulk-card.module.css";

type FinanceEufundBulkCardProps = {
  disabled: boolean;
  refreshKey: number;
  onLaunched: (state: FinanceSyncStateResponse, label: string) => void;
};

/**
 * Carte Sprout « Fonds Européens (.EUFUND) — Backfill Bulk 1A–20A & Sharpe » :
 * charge toute la bourse EUFUND en 100 crédits/date (au lieu de 65 000 crédits en appels individuels)
 * pour trier tous les fonds sur 1A, 3A, 5A, 10A, 20A, CAGR, Volatilité, MaxDD, Sharpe & Sortino.
 */
export function FinanceEufundBulkCard({
  disabled,
  refreshKey,
  onLaunched,
}: FinanceEufundBulkCardProps) {
  const { isOffline } = useOfflineMode();
  const [summary, setSummary] = useState<FinanceEufundBulkSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [launching, setLaunching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedMode, setSelectedMode] = useState<FinanceEufundBulkMode>("monthly_5y_20y");
  const [currencyFilter, setCurrencyFilter] = useState<"EUR" | "ALL">("ALL");

  const loadSummary = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchEufundBulkSummary(currencyFilter);
      setSummary(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible de lire l'inventaire .EUFUND.");
    } finally {
      setLoading(false);
    }
  }, [currencyFilter]);

  useEffect(() => {
    let cancelled = false;
    fetchEufundBulkSummary(currencyFilter)
      .then((res) => {
        if (!cancelled) {
          setSummary(res);
          setError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Impossible de lire l'inventaire .EUFUND.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [refreshKey, currencyFilter]);

  const activeModeMeta = summary?.modes.find(m => m.id === selectedMode) ?? null;

  async function handleLaunch() {
    if (disabled || launching || isOffline) return;
    setLaunching(true);
    setError(null);
    try {
      const res = await runEufundBulkBackfill({
        mode: selectedMode,
        currency_filter: currencyFilter,
        background: true,
      });
      onLaunched(
        res,
        activeModeMeta
          ? `Backfill Bulk .EUFUND lancé (${activeModeMeta.label} · ${currencyFilter === "EUR" ? "EUR" : "Toutes devises"}).`
          : "Backfill Bulk .EUFUND lancé en arrière-plan.",
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Échec du lancement Bulk .EUFUND.");
    } finally {
      setLaunching(false);
    }
  }

  return (
    <section className={styles.card} aria-label="Chargement Bulk Historique Fonds Européens EUFUND">
      <div className={styles.head}>
        <div className={styles.titleRow}>
          <span className={styles.iconBox}>
            <Layers size={17} />
          </span>
          <div>
            <h4 className={styles.title}>Fonds Européens (.EUFUND) · Backfill Bulk 1A–20A &amp; Sharpe</h4>
            <p className={styles.subtitle}>
              Utilise <code>eod-bulk-last-day/EUFUND</code> (<strong>100 crédits/date</strong> pour toute la bourse)
              au lieu de 65 000 appels individuels. Les dates déjà présentes en base sont sautées automatiquement.
            </p>
          </div>
        </div>
        <button
          type="button"
          className={styles.refreshBtn}
          onClick={() => void loadSummary()}
          disabled={loading}
          title="Recalculer l'inventaire local .EUFUND (0 crédit)"
        >
          <RefreshCw size={12} className={loading ? "spin" : ""} />
          <span>Actualiser</span>
        </button>
      </div>

      {error && <div className={styles.errorBox}>{error}</div>}

      {summary && (
        <>
          <div className={styles.statsRow}>
            <span className={styles.statPill}>
              Catalogue EUFUND : <strong>{summary.catalog_total.toLocaleString("fr-FR")}</strong>
              <span>({summary.catalog_eur.toLocaleString("fr-FR")} en EUR)</span>
            </span>
            <span className={styles.statPill}>
              Fonds au Screener : <strong>{summary.screener_funds_with_bars.toLocaleString("fr-FR")}</strong>
            </span>
            <span className={styles.statPill}>
              Dates bulk en base : <strong>{summary.loaded_bulk_dates_count}</strong>
            </span>
          </div>

          <div className={styles.modeGrid} role="radiogroup" aria-label="Profondeur Bulk EUFUND">
            {summary.modes.map(m => {
              const isSelected = m.id === selectedMode;
              return (
                <button
                  key={m.id}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  className={`${styles.modeCard} ${isSelected ? styles.isSelected : ""}`}
                  onClick={() => setSelectedMode(m.id)}
                >
                  <div className={styles.modeHead}>
                    <span className={styles.modeTitle}>{m.label}</span>
                    <span className={styles.modeCost}>
                      {m.estimated_credits > 0
                        ? `~${m.estimated_credits.toLocaleString("fr-FR")} cr.`
                        : "Déjà à jour"}
                    </span>
                  </div>
                  <span className={styles.modeDesc}>{m.description}</span>
                  <span className={styles.modeMeta}>
                    {m.loaded_dates}/{m.total_dates} dates en base · {m.missing_dates} restante(s)
                  </span>
                </button>
              );
            })}
          </div>

          <div className={styles.footer}>
            <div className={styles.currGroup}>
              <span className={styles.currLabel}>Devise à indexer :</span>
              <button
                type="button"
                className={`${styles.currBtn} ${currencyFilter === "ALL" ? styles.isActive : ""}`}
                onClick={() => setCurrencyFilter("ALL")}
              >
                Toutes devises (Recommandé)
              </button>
              <button
                type="button"
                className={`${styles.currBtn} ${currencyFilter === "EUR" ? styles.isActive : ""}`}
                onClick={() => setCurrencyFilter("EUR")}
              >
                EUR uniquement
              </button>
            </div>

            <button
              type="button"
              className={styles.launchBtn}
              disabled={disabled || launching || isOffline || (activeModeMeta?.missing_dates ?? 0) === 0}
              onClick={() => void handleLaunch()}
              title={
                isOffline
                  ? OFFLINE_DISABLED_REASON
                  : "Lancer le Backfill Bulk .EUFUND (respecte la marge quota et le bouton Arrêter)"
              }
            >
              {launching ? <LoaderCircle size={14} className="spin" /> : <DownloadCloud size={14} />}
              <span>
                {launching
                  ? "Lancement…"
                  : activeModeMeta && activeModeMeta.missing_dates === 0
                    ? "Mode déjà complet"
                    : `Lancer (${(activeModeMeta?.estimated_credits ?? 0).toLocaleString("fr-FR")} crédits)`}
              </span>
            </button>
          </div>
        </>
      )}
    </section>
  );
}
