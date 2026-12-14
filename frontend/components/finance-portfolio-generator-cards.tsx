"use client";

import { Award, ChevronDown, ChevronUp, Coins, ShieldCheck, Sliders } from "lucide-react";

import type { BuilderDividendPolicy, PortfolioBuilderCatalogResponse } from "@/lib/api";
import { QUALITY_PRESETS, type QualityPresetId, type QualityThresholds } from "@/lib/finance-portfolio-generator-helpers";

import styles from "./finance-portfolio-generator.module.css";

const QUICK_DIV_YIELDS = [2, 3, 4, 5, 6] as const;

type QualityAndDividendsProps = {
  catalog: PortfolioBuilderCatalogResponse | null;
  qualityPreset: QualityPresetId;
  onSelectQualityPreset: (presetId: QualityPresetId, thresholds: QualityThresholds, criteria: Record<string, number>) => void;
  thresholds: QualityThresholds;
  onChangeThresholds: (updater: (prev: QualityThresholds) => QualityThresholds) => void;
  criteriaWeights: Record<string, number>;
  onChangeCriterionWeight: (criterionId: string, weight: number) => void;
  showCriteriaAdv: boolean;
  onToggleCriteriaAdv: () => void;
  dividendPolicy: BuilderDividendPolicy;
  onChangeDividendPolicy: (policy: BuilderDividendPolicy) => void;
  targetDivYield: number;
  onChangeTargetDivYield: (val: number) => void;
  noDividendStrict: boolean;
  onChangeNoDividendStrict: (strict: boolean) => void;
  dividendProfile: string;
  onChangeDividendProfile: (profile: string) => void;
  minDivYieldInput: string;
  onChangeMinDivYieldInput: (v: string) => void;
  minSafetyInput: string;
  onChangeMinSafetyInput: (v: string) => void;
  maxPayoutFcfInput: string;
  onChangeMaxPayoutFcfInput: (v: string) => void;
  paymentFreq: number;
  onChangePaymentFreq: (freq: number) => void;
  showDivAdv: boolean;
  onToggleDivAdv: () => void;
};

export function FinancePortfolioGeneratorQualityAndDiv({
  catalog,
  qualityPreset,
  onSelectQualityPreset,
  thresholds,
  onChangeThresholds,
  criteriaWeights,
  onChangeCriterionWeight,
  showCriteriaAdv,
  onToggleCriteriaAdv,
  dividendPolicy,
  onChangeDividendPolicy,
  targetDivYield,
  onChangeTargetDivYield,
  noDividendStrict,
  onChangeNoDividendStrict,
  dividendProfile,
  onChangeDividendProfile,
  minDivYieldInput,
  onChangeMinDivYieldInput,
  minSafetyInput,
  onChangeMinSafetyInput,
  maxPayoutFcfInput,
  onChangeMaxPayoutFcfInput,
  paymentFreq,
  onChangePaymentFreq,
  showDivAdv,
  onToggleDivAdv,
}: QualityAndDividendsProps) {
  return (
    <>
      {/* 4. Qualité, Scores & Valorisation */}
      <section className={styles.card} aria-label="Qualité et scores visés">
        <div className={styles.cardHeader}>
          <h3 className={styles.stepTitle}>
            <span className={styles.stepBadge}>4</span>
            <ShieldCheck size={15} />
            Qualité, Scores &amp; Valorisation
          </h3>
          <span className={styles.subtitle}>Uncle Score · IH Score · Piotroski · Quality · Santé</span>
        </div>

        <div className={styles.qualityPresets} role="group" aria-label="Préréglages qualité">
          {QUALITY_PRESETS.map(qp => (
            <button
              key={qp.id}
              type="button"
              className={`${styles.qualityCard} ${qualityPreset === qp.id ? styles.qualityCardActive : ""}`}
              onClick={() => onSelectQualityPreset(qp.id, { ...qp.thresholds }, { ...qp.criteriaWeights })}
            >
              <span className={styles.qualityCardTitle}>{qp.label}</span>
              <span className={styles.qualityCardSub}>{qp.subtitle}</span>
            </button>
          ))}
        </div>

        <div className={styles.scoresGrid}>
          <div className={styles.scoreBox}>
            <div className={styles.scoreBoxHead}>
              <span>Uncle Score min</span>
              <span className={styles.scoreValTag}>
                {thresholds.minUncleScore != null ? `≥ ${thresholds.minUncleScore}/100` : "Libre"}
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={85}
              step={5}
              className={styles.slider}
              aria-label="Uncle Score minimum"
              value={thresholds.minUncleScore ?? 0}
              onChange={e => {
                const v = Number(e.target.value);
                onChangeThresholds(prev => ({ ...prev, minUncleScore: v > 0 ? v : null }));
              }}
            />
          </div>

          <div className={styles.scoreBox}>
            <div className={styles.scoreBoxHead}>
              <span>IH Score min</span>
              <span className={styles.scoreValTag}>
                {thresholds.minIhScore != null ? `≥ ${thresholds.minIhScore}/9` : "Libre"}
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={8}
              step={1}
              className={styles.slider}
              aria-label="IH Score minimum"
              value={thresholds.minIhScore ?? 0}
              onChange={e => {
                const v = Number(e.target.value);
                onChangeThresholds(prev => ({ ...prev, minIhScore: v > 0 ? v : null }));
              }}
            />
          </div>

          <div className={styles.scoreBox}>
            <div className={styles.scoreBoxHead}>
              <span>Piotroski F-Score</span>
              <span className={styles.scoreValTag}>
                {thresholds.minPiotroski != null ? `≥ ${thresholds.minPiotroski}/9` : "Libre"}
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={8}
              step={1}
              className={styles.slider}
              aria-label="Piotroski F-Score minimum"
              value={thresholds.minPiotroski ?? 0}
              onChange={e => {
                const v = Number(e.target.value);
                onChangeThresholds(prev => ({ ...prev, minPiotroski: v > 0 ? v : null }));
              }}
            />
          </div>

          <div className={styles.scoreBox}>
            <div className={styles.scoreBoxHead}>
              <span>Quality Score min</span>
              <span className={styles.scoreValTag}>
                {thresholds.minQualityScore != null ? `≥ ${thresholds.minQualityScore}/100` : "Libre"}
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={85}
              step={5}
              className={styles.slider}
              aria-label="Quality Score minimum"
              value={thresholds.minQualityScore ?? 0}
              onChange={e => {
                const v = Number(e.target.value);
                onChangeThresholds(prev => ({ ...prev, minQualityScore: v > 0 ? v : null }));
              }}
            />
          </div>

          <div className={styles.scoreBox}>
            <div className={styles.scoreBoxHead}>
              <span>Santé Financière</span>
              <span className={styles.scoreValTag}>
                {thresholds.minFinancialHealth != null ? `≥ ${thresholds.minFinancialHealth}/100` : "Libre"}
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={85}
              step={5}
              className={styles.slider}
              aria-label="Financial Health minimum"
              value={thresholds.minFinancialHealth ?? 0}
              onChange={e => {
                const v = Number(e.target.value);
                onChangeThresholds(prev => ({ ...prev, minFinancialHealth: v > 0 ? v : null }));
              }}
            />
          </div>

          <div className={styles.scoreBox}>
            <div className={styles.scoreBoxHead}>
              <span>PER maximum</span>
              <span className={styles.scoreValTag}>
                {thresholds.maxPeTtm != null ? `≤ ${thresholds.maxPeTtm}×` : "Libre"}
              </span>
            </div>
            <input
              type="range"
              min={10}
              max={55}
              step={5}
              className={styles.slider}
              aria-label="PER maximum"
              value={thresholds.maxPeTtm ?? 55}
              onChange={e => {
                const v = Number(e.target.value);
                onChangeThresholds(prev => ({ ...prev, maxPeTtm: v < 55 ? v : null }));
              }}
            />
          </div>
        </div>

        <button type="button" className={styles.collapseToggle} onClick={onToggleCriteriaAdv}>
          {showCriteriaAdv ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          <Sliders size={13} />
          Pondération fine des critères de classement (MOAT, Décote VI, GARP, Timing…)
        </button>

        {showCriteriaAdv && catalog && (
          <div className={styles.criteriaList}>
            {catalog.criteria.map(crit => {
              const w = criteriaWeights[crit.id] ?? 0;
              return (
                <div key={crit.id} className={styles.criterionRow} title={crit.description}>
                  <span>{crit.label}</span>
                  <div className={styles.weightGroup} role="group" aria-label={`Poids ${crit.label}`}>
                    {[0, 1, 2, 3].map(v => (
                      <button
                        key={v}
                        type="button"
                        className={`${styles.weightBtn} ${w === v ? styles.weightBtnActive : ""}`}
                        onClick={() => onChangeCriterionWeight(crit.id, v)}
                      >
                        {v === 0 ? "Off" : `${v}×`}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 5. Politique de Dividendes */}
      <section className={styles.card} aria-label="Politique de dividendes">
        <div className={styles.cardHeader}>
          <h3 className={styles.stepTitle}>
            <span className={styles.stepBadge}>5</span>
            <Coins size={15} />
            Politique de Dividendes
          </h3>
        </div>

        <div className={styles.segmented} role="radiogroup" aria-label="Politique de dividendes">
          {(
            [
              { id: "any", label: "Peu importe" },
              { id: "dividend", label: "Avec dividendes" },
              { id: "no_dividend", label: "Sans dividende" },
            ] as const
          ).map(opt => (
            <button
              key={opt.id}
              type="button"
              role="radio"
              aria-checked={dividendPolicy === opt.id}
              className={`${styles.segBtn} ${dividendPolicy === opt.id ? styles.segBtnActive : ""}`}
              onClick={() => onChangeDividendPolicy(opt.id)}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {dividendPolicy === "dividend" && (
          <>
            <div className={styles.gridRow}>
              <div className={styles.field}>
                <span className={styles.fieldLabel}>
                  <span>Rendement dividende visé</span>
                  <strong className={styles.scoreValTag}>{targetDivYield.toFixed(1)} %</strong>
                </span>
                <input
                  type="range"
                  min={1}
                  max={8}
                  step={0.5}
                  className={styles.slider}
                  aria-label="Rendement dividende visé"
                  value={targetDivYield}
                  onChange={e => onChangeTargetDivYield(Number(e.target.value))}
                />
                <div className={styles.quickNumRow}>
                  {QUICK_DIV_YIELDS.map(y => (
                    <button
                      key={y}
                      type="button"
                      className={`${styles.quickNumBtn} ${targetDivYield === y ? styles.quickNumBtnActive : ""}`}
                      onClick={() => onChangeTargetDivYield(y)}
                    >
                      {y} %
                    </button>
                  ))}
                </div>
              </div>

              <div className={styles.field}>
                <span className={styles.fieldLabel}>Profil de régularité</span>
                <div className={styles.presetsRow}>
                  {(catalog?.dividend_profiles || []).map(dp => (
                    <button
                      key={dp.id || "all"}
                      type="button"
                      className={`${styles.presetChip} ${dividendProfile === dp.id ? styles.presetChipActive : ""}`}
                      title={dp.description}
                      onClick={() => onChangeDividendProfile(dp.id)}
                    >
                      {dp.id === "aristocrats" || dp.id === "kings" ? <Award size={12} /> : null}
                      {dp.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <button type="button" className={styles.collapseToggle} onClick={onToggleDivAdv}>
              {showDivAdv ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              Filtres dividendes avancés (Rdt min strict, Sûreté V2, Payout FCF, Fréquence)
            </button>

            {showDivAdv && (
              <div className={styles.gridRow}>
                <label className={styles.field}>
                  <span className={styles.fieldLabel}>Rdt min par titre (%)</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    className={styles.input}
                    placeholder="Ex. 2,5"
                    value={minDivYieldInput}
                    onChange={e => onChangeMinDivYieldInput(e.target.value)}
                  />
                </label>
                <label className={styles.field}>
                  <span className={styles.fieldLabel}>Sûreté V2 min (/100)</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    className={styles.input}
                    placeholder="Ex. 65"
                    value={minSafetyInput}
                    onChange={e => onChangeMinSafetyInput(e.target.value)}
                  />
                </label>
                <label className={styles.field}>
                  <span className={styles.fieldLabel}>Payout FCF max (%)</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    className={styles.input}
                    placeholder="Ex. 75"
                    value={maxPayoutFcfInput}
                    onChange={e => onChangeMaxPayoutFcfInput(e.target.value)}
                  />
                </label>
                <label className={styles.field}>
                  <span className={styles.fieldLabel}>Fréquence</span>
                  <select
                    className={styles.select}
                    value={paymentFreq}
                    onChange={e => onChangePaymentFreq(Number(e.target.value))}
                  >
                    <option value={0}>Toutes</option>
                    <option value={12}>Mensuel (12×/an)</option>
                    <option value={4}>Trimestriel (4×/an)</option>
                    <option value={2}>Semestriel (2×/an)</option>
                    <option value={1}>Annuel (1×/an)</option>
                  </select>
                </label>
              </div>
            )}
          </>
        )}

        {dividendPolicy === "no_dividend" && (
          <div className={styles.togglesRow}>
            <span className={styles.subtitle}>
              Privilégie les actions de capitalisation / croissance pure (rendement ≤ 1 % par défaut).
            </span>
            <label className={`${styles.togglePill} ${noDividendStrict ? styles.togglePillActive : ""}`}>
              <input
                type="checkbox"
                checked={noDividendStrict}
                onChange={e => onChangeNoDividendStrict(e.target.checked)}
              />
              <span>Strictement 0 % (aucun coupon)</span>
            </label>
          </div>
        )}
      </section>
    </>
  );
}
