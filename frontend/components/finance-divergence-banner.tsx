"use client";

import { GitCompareArrows, Layers, Settings2, TrendingDown, TrendingUp } from "lucide-react";

import { FinanceIndicatorHelpButton } from "@/components/finance-info-tip";
import type { DivergenceLiveDiagnostic, DivergenceVerdict } from "@/lib/indicators-divergences";

import styles from "./finance-divergence-banner.module.css";

function verdictClass(verdict: DivergenceVerdict): string {
  if (verdict === "strong_bull" || verdict === "bull") return styles.verdictBull;
  if (verdict === "strong_bear" || verdict === "bear") return styles.verdictBear;
  return styles.verdictNeutral;
}

export type FinanceDivergenceLiveBannerProps = {
  symbol?: string;
  diagnostic: DivergenceLiveDiagnostic;
  hiddenEnabled: boolean;
  onToggleHidden: () => void;
  onOpenSettings: () => void;
};

export function FinanceDivergenceLiveBanner({
  symbol,
  diagnostic,
  hiddenEnabled,
  onToggleHidden,
  onOpenSettings,
}: FinanceDivergenceLiveBannerProps) {
  const isBull = diagnostic.verdict === "strong_bull" || diagnostic.verdict === "bull";
  const isBear = diagnostic.verdict === "strong_bear" || diagnostic.verdict === "bear";

  return (
    <div className={styles.banner} role="status" aria-label="Diagnostic live des divergences">
      <div className={styles.left}>
        <span className={styles.title}>
          <GitCompareArrows size={13} aria-hidden="true" />
          <span>Divergences{symbol ? ` · ${symbol}` : ""}</span>
        </span>

        <span className={`${styles.verdictPill} ${verdictClass(diagnostic.verdict)}`}>
          {isBull && <TrendingUp size={12} aria-hidden="true" />}
          {isBear && <TrendingDown size={12} aria-hidden="true" />}
          <span>{diagnostic.verdictLabel}</span>
        </span>

        <span className={styles.summary} title={diagnostic.summaryText}>
          {diagnostic.summaryText}
        </span>

        {diagnostic.latestCluster && diagnostic.latestCluster.oscillatorLabels.length > 0 && (
          <span className={styles.oscTags}>
            {diagnostic.latestCluster.oscillatorLabels.slice(0, 5).map(lbl => (
              <span key={lbl} className={styles.oscTag}>
                {lbl}
              </span>
            ))}
          </span>
        )}
      </div>

      <div className={styles.actions}>
        <span className={styles.countMeta}>
          {diagnostic.totalClusters} figure{diagnostic.totalClusters > 1 ? "s" : ""} · {diagnostic.scannedCount} osc.
        </span>

        <button
          type="button"
          className={`${styles.actionBtn} ${hiddenEnabled ? styles.actionBtnActive : ""}`}
          onClick={onToggleHidden}
          aria-pressed={hiddenEnabled}
          title="Afficher ou masquer les divergences cachées de continuation de tendance (H+ / H-)"
        >
          <Layers size={12} aria-hidden="true" />
          <span>{hiddenEnabled ? "Cachées actives" : "+ Cachées"}</span>
        </button>

        <button
          type="button"
          className={styles.actionBtn}
          onClick={onOpenSettings}
          title="Paramétrer les pivots, la confluence minimale et les oscillateurs scannés"
        >
          <Settings2 size={12} aria-hidden="true" />
          <span>Réglages</span>
        </button>

        <FinanceIndicatorHelpButton termKey="divergences" compact />
      </div>
    </div>
  );
}
