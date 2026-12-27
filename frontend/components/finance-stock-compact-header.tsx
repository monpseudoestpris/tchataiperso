"use client";

import {
  ArrowDownRight,
  ArrowUpRight,
  CalendarDays,
  Check,
  ClipboardList,
  LineChart,
  LoaderCircle,
  Plus,
  RefreshCw,
} from "lucide-react";

import type { FinanceWatchlistMeta, FinancialDashboardData } from "@/lib/api";
import {
  formatEarningsCountdown,
  formatEarningsDateShort,
  formatEarningsTimingShort,
} from "@/lib/finance-api";
import { OFFLINE_DISABLED_REASON } from "@/lib/offline-mode";

import styles from "./finance-stock-compact-header.module.css";

type AnalystRecInfo = {
  label: string;
  tone: "buy" | "hold" | "sell" | "neutral";
};

type FinanceStockCompactHeaderProps = {
  data: FinancialDashboardData;
  activeMode: "fundamentals" | "chart_tech" | null;
  onSwitchMode: (mode: "fundamentals" | "chart_tech") => void;
  recInfo: AnalystRecInfo;
  watchlists: FinanceWatchlistMeta[];
  targetListId: string | null;
  isFollowed: boolean;
  followBusy: boolean;
  onChangeTargetList: (listId: string) => void;
  onFollowCurrent: () => void;
  fullReloading: boolean;
  isOffline: boolean;
  onFullReload: () => void;
  onOpenNextEarnings: () => void;
};

/**
 * Bandeau compact partagé entre Fiche Valeur et Graphique (~60 px au lieu de ~150 px) :
 * identité, cours/variation, consensus condensé, prochains résultats, suivi, rechargement
 * et bascule segmentée directe « Fiche Valeur | Graphique ».
 */
export function FinanceStockCompactHeader({
  data,
  activeMode,
  onSwitchMode,
  recInfo,
  watchlists,
  targetListId,
  isFollowed,
  followBusy,
  onChangeTargetList,
  onFollowCurrent,
  fullReloading,
  isOffline,
  onFullReload,
  onOpenNextEarnings,
}: FinanceStockCompactHeaderProps) {
  const companyTitle = data.long_name || data.short_name || data.symbol;
  const rawTarget = data.financial_stats.analysts.target_mean;
  const hasValidTarget = Boolean(rawTarget && rawTarget !== "N/A" && rawTarget.trim() !== "");
  const upside = data.financial_stats.analysts.upside_potential_pct;
  const ohlcTooltip = [
    `Ouv. ${data.open != null ? data.open.toFixed(2) : "-"}`,
    `Haut ${data.high != null ? data.high.toFixed(2) : "-"}`,
    `Bas ${data.low != null ? data.low.toFixed(2) : "-"}`,
    `Clôt. veille ${data.previous_close != null ? data.previous_close.toFixed(2) : "-"}`,
    data.volume != null ? `Vol. ${data.volume.toLocaleString("fr-FR")}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const recToneClass =
    recInfo.tone === "buy"
      ? styles.recBuy
      : recInfo.tone === "hold"
        ? styles.recHold
        : recInfo.tone === "sell"
          ? styles.recSell
          : "";

  const earningsLabel = data.next_earnings
    ? (() => {
        const cd = formatEarningsCountdown(data.next_earnings.days_until);
        const tm = formatEarningsTimingShort(data.next_earnings.timing_code);
        const parts = [cd, tm].filter(Boolean);
        return `Rés. ${formatEarningsDateShort(data.next_earnings.report_date)}${parts.length ? ` (${parts.join(" · ")})` : ""}`;
      })()
    : null;

  return (
    <div className={styles.bar} aria-label="Bandeau du titre actif">
      <div className={styles.left}>
        <div className={styles.identity}>
          <h3 className={styles.name} title={companyTitle}>
            {companyTitle}
          </h3>
          <span className={styles.symbolBadge} title={data.isin ? `ISIN : ${data.isin}` : "Symbole"}>
            {data.symbol}
          </span>
          {data.exchange && (
            <span className={styles.exchangeBadge} title="Place boursière">
              {data.exchange}
            </span>
          )}
        </div>

        <div className={styles.priceBlock} title={ohlcTooltip}>
          <span className={styles.price}>
            {data.price != null ? data.price.toFixed(2) : "N/A"}{" "}
            <small className={styles.currency}>{data.currency}</small>
          </span>
          {data.change_percent != null && (
            <span
              className={`${styles.changePill} ${data.change_percent >= 0 ? styles.changeUp : styles.changeDown}`}
            >
              {data.change_percent >= 0 ? <ArrowUpRight size={13} /> : <ArrowDownRight size={13} />}
              <span>
                {data.change_percent >= 0 ? "+" : ""}
                {data.change_percent.toFixed(2)}%
              </span>
            </span>
          )}
        </div>

        <span className={styles.ohlcMeta} title={ohlcTooltip}>
          H {data.high != null ? data.high.toFixed(2) : "-"} · B {data.low != null ? data.low.toFixed(2) : "-"}
        </span>
      </div>

      <div className={styles.right}>
        {recInfo.tone !== "neutral" || hasValidTarget ? (
          <span
            className={`${styles.recPill} ${recToneClass}`}
            title={
              hasValidTarget
                ? `Consensus analystes : ${recInfo.label} · Objectif moyen ${rawTarget} ${data.currency}`
                : `Consensus analystes : ${recInfo.label}`
            }
          >
            <span>{recInfo.label}</span>
            {hasValidTarget && <strong>Obj. {rawTarget}</strong>}
            {upside != null && (
              <span>
                ({upside >= 0 ? "+" : ""}
                {upside.toFixed(1)}%)
              </span>
            )}
          </span>
        ) : null}

        {data.next_earnings && earningsLabel && (
          <button
            type="button"
            className={styles.actionBtn}
            onClick={onOpenNextEarnings}
            title={`Prochaine publication : ${data.next_earnings.report_date}${data.next_earnings.timing ? ` (${data.next_earnings.timing})` : ""}`}
          >
            <CalendarDays size={12} aria-hidden="true" />
            <span>{earningsLabel}</span>
          </button>
        )}

        {watchlists.length > 1 && (
          <select
            className={styles.listSelect}
            value={targetListId || ""}
            onChange={e => onChangeTargetList(e.target.value)}
            aria-label="Liste de suivi cible"
            title="Liste dans laquelle ajouter l'action"
          >
            {watchlists.map(wl => (
              <option key={wl.id} value={wl.id}>
                {wl.name}
              </option>
            ))}
          </select>
        )}

        <button
          type="button"
          className={`${styles.actionBtn} ${isFollowed ? styles.isFollowed : ""}`}
          onClick={onFollowCurrent}
          disabled={followBusy}
          title={isFollowed ? "Action déjà suivie dans cette liste" : "Ajouter cette action à la liste de suivi"}
        >
          {followBusy ? <LoaderCircle size={12} className="spin" /> : isFollowed ? <Check size={12} /> : <Plus size={12} />}
          <span>{isFollowed ? "Suivie" : "Suivre"}</span>
        </button>

        <button
          type="button"
          className={styles.actionBtn}
          onClick={onFullReload}
          disabled={fullReloading || isOffline}
          title={isOffline ? OFFLINE_DISABLED_REASON : "Tout recharger pour ce titre"}
          aria-label="Tout recharger pour ce titre"
        >
          <RefreshCw size={12} className={fullReloading ? "spin" : ""} />
          <span>{fullReloading ? "Sync…" : "Recharger"}</span>
        </button>

        <div className={styles.modeToggle} role="tablist" aria-label="Basculer entre Fiche Valeur et Graphique">
          <button
            type="button"
            role="tab"
            aria-selected={activeMode === "fundamentals"}
            className={`${styles.modeBtn} ${activeMode === "fundamentals" ? styles.isActive : ""}`}
            onClick={() => onSwitchMode("fundamentals")}
          >
            <ClipboardList size={12} />
            <span>Fiche</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeMode === "chart_tech"}
            className={`${styles.modeBtn} ${activeMode === "chart_tech" ? styles.isActive : ""}`}
            onClick={() => onSwitchMode("chart_tech")}
          >
            <LineChart size={12} />
            <span>Graphique</span>
          </button>
        </div>
      </div>
    </div>
  );
}
