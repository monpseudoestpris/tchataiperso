"use client";

import { BookOpen, Info, RotateCcw, ShieldCheck, Sparkles, Trophy } from "lucide-react";
import { useMemo, useState } from "react";

import type { FinanceHelpGuideId } from "@/components/finance-help-modal";
import type { ScreenerPreset, ScreenerPresetFamily } from "@/lib/api";

import styles from "./finance-screener-panel.module.css";

const FALLBACK_FAMILIES: ScreenerPresetFamily[] = [
  { id: "value_deep", order: 1, label: "1. Value & Deep Value", short_label: "1. Value & Deep Value", description: "" },
  { id: "quality_compounders", order: 2, label: "2. Quality & Compounders", short_label: "2. Quality & Moat", description: "" },
  { id: "growth_garp", order: 3, label: "3. Croissance & GARP", short_label: "3. Croissance & GARP", description: "" },
  { id: "dividend_cashflow", order: 4, label: "4. Dividendes & Cash-Flow", short_label: "4. Dividendes & FCF", description: "" },
  { id: "quant_momentum", order: 5, label: "5. Quant Hybride & Momentum", short_label: "5. Quant & Momentum", description: "" },
  { id: "clair_technical", order: 6, label: "6. Technique & Intrinsèque cLAIr", short_label: "6. Technique & IV", description: "" },
];

type FinanceScreenerPresetsBarProps = {
  families: ScreenerPresetFamily[];
  presets: ScreenerPreset[];
  activePresetId: string | null;
  presetMode: "strict" | "relaxed";
  onSelectPreset: (preset: ScreenerPreset, mode?: "strict" | "relaxed") => void;
  onChangePresetMode: (mode: "strict" | "relaxed") => void;
  hasAnyActiveFilter: boolean;
  onResetAll: () => void;
  liquidityEnabled: boolean;
  onToggleLiquidity: (enabled: boolean) => void;
  minTurnoverKeur: number;
  onChangeMinTurnoverKeur: (val: number) => void;
  excludeFinancialsReits: boolean;
  onToggleExcludeFinancialsReits: (enabled: boolean) => void;
  excludeUtilities: boolean;
  onToggleExcludeUtilities: (enabled: boolean) => void;
  beneishGuardrail: boolean;
  onToggleBeneishGuardrail: (enabled: boolean) => void;
  adviceFilter: string;
  onChangeAdviceFilter: (val: string) => void;
  categoryFilter: string;
  onChangeCategoryFilter: (val: string) => void;
  onOpenHelp?: (guide: FinanceHelpGuideId) => void;
};

/** Barre des 24 Presets Quantitatifs (6 familles), encart Logique & Intérêt, bascule Strict/Assoupli et Hygiène. */
export function FinanceScreenerPresetsBar({
  families,
  presets,
  activePresetId,
  presetMode,
  onSelectPreset,
  onChangePresetMode,
  hasAnyActiveFilter,
  onResetAll,
  liquidityEnabled,
  onToggleLiquidity,
  minTurnoverKeur,
  onChangeMinTurnoverKeur,
  excludeFinancialsReits,
  onToggleExcludeFinancialsReits,
  excludeUtilities,
  onToggleExcludeUtilities,
  beneishGuardrail,
  onToggleBeneishGuardrail,
  adviceFilter,
  onChangeAdviceFilter,
  categoryFilter,
  onChangeCategoryFilter,
  onOpenHelp,
}: FinanceScreenerPresetsBarProps) {
  const effectiveFamilies = families.length > 0 ? families : FALLBACK_FAMILIES;
  const activePreset = useMemo(
    () => presets.find(p => p.id === activePresetId) || null,
    [presets, activePresetId],
  );
  const [selectedFamilyId, setSelectedFamilyId] = useState<string>("value_deep");

  const displayedFamilyId = activePreset?.family || selectedFamilyId;
  const familyPresets = useMemo(
    () => presets.filter(p => (p.family || "clair_technical") === displayedFamilyId),
    [presets, displayedFamilyId],
  );

  return (
    <div className={styles.presetsSection}>
      {/* Ligne 1 : 6 onglets de familles + accès direct aux 3 guides d'aide */}
      <div className={styles.presetFamiliesHeader}>
        <div className={styles.presetFamiliesTabs} role="tablist" aria-label="Familles de presets quantitatifs">
          <span className={styles.presetsLabel}>
            <Sparkles size={12} /> Stratégies :
          </span>
          {effectiveFamilies.map(fam => {
            const isFamActive = displayedFamilyId === fam.id;
            return (
              <button
                key={fam.id}
                type="button"
                role="tab"
                aria-selected={isFamActive}
                className={`${styles.familyTab} ${isFamActive ? styles.familyTabActive : ""}`}
                onClick={() => setSelectedFamilyId(fam.id)}
                title={fam.description || fam.label}
              >
                {fam.short_label || fam.label}
              </button>
            );
          })}
        </div>

        <div className={styles.presetHeaderRight}>
          {onOpenHelp && (
            <div className={styles.helpQuickLinks} role="group" aria-label="Guides de référence">
              <button
                type="button"
                className={styles.helpMiniBtn}
                onClick={() => onOpenHelp("intrinsic")}
                title="Ouvrir le Guide 1/3 : Valeurs intrinsèques & WACC (20 chapitres)"
              >
                <BookOpen size={11} /> VI (20)
              </button>
              <button
                type="button"
                className={styles.helpMiniBtn}
                onClick={() => onOpenHelp("scores")}
                title="Ouvrir le Guide 2/3 : Les 31 Scores Uncle Stock (36 chapitres)"
              >
                <BookOpen size={11} /> 31 Scores
              </button>
              <button
                type="button"
                className={styles.helpMiniBtn}
                onClick={() => onOpenHelp("ratios")}
                title="Ouvrir le Guide 3/3 : Référentiel des 508 Ratios & Calculs"
              >
                <BookOpen size={11} /> 508 Ratios
              </button>
            </div>
          )}
          {hasAnyActiveFilter && (
            <button type="button" className={styles.resetChip} onClick={onResetAll}>
              <RotateCcw size={11} /> Tout réinitialiser
            </button>
          )}
        </div>
      </div>

      {/* Ligne 2 : Puces des presets de la famille active */}
      <div className={styles.presetsChipsRow}>
        {familyPresets.map(p => {
          const isSelected = activePresetId === p.id;
          return (
            <button
              key={p.id}
              type="button"
              className={`${styles.presetChip} ${isSelected ? styles.presetChipActive : ""}`}
              onClick={() => onSelectPreset(p)}
              title={`${p.description}${p.rationale ? ` — ${p.rationale}` : ""}`}
            >
              {p.number != null && <span className={styles.presetNumBadge}>#{p.number}</span>}
              <span>{p.name}</span>
            </button>
          );
        })}
      </div>

      {/* Encart explicatif « Logique & Intérêt » + Bascule Seuils Stricts / Assouplis (Ranking) */}
      {activePreset && (
        <div className={styles.presetRationaleCard}>
          <div className={styles.presetRationaleLeft}>
            <div className={styles.presetRationaleTitleRow}>
              <Info size={14} className={styles.presetInfoIcon} />
              <strong>
                {activePreset.number != null ? `#${activePreset.number} · ` : ""}
                {activePreset.name}
              </strong>
              {activePreset.ranking_weights && activePreset.ranking_weights.length > 0 && (
                <span className={styles.rankInfoPill} title="Trié automatiquement par score de rang centile pondéré (/100)">
                  <Trophy size={11} />
                  Ranking Composite (/100)
                </span>
              )}
            </div>
            <p className={styles.presetCriteriaText}>{activePreset.description}</p>
            {activePreset.rationale && <p className={styles.presetRationaleText}>{activePreset.rationale}</p>}
          </div>

          {activePreset.relaxed_rules && activePreset.relaxed_rules.length > 0 && (
            <div className={styles.presetModeSwitch} role="group" aria-label="Mode des seuils du preset">
              <button
                type="button"
                className={`${styles.tfBtn} ${presetMode === "strict" ? styles.tfBtnActive : ""}`}
                onClick={() => onChangePresetMode("strict")}
                title="Applique les seuils académiques stricts du preset"
              >
                Seuils types (Strict)
              </button>
              <button
                type="button"
                className={`${styles.tfBtn} ${presetMode === "relaxed" ? styles.tfBtnActive : ""}`}
                onClick={() => onChangePresetMode("relaxed")}
                title="Assouplit les seuils (~20 %) pour conserver 25 à 40 titres éligibles classés par le Score de Rang (/100)"
              >
                Seuils assouplis (Ranking)
              </button>
            </div>
          )}
        </div>
      )}

      {/* Ligne 3 : Pré-filtres transversaux d'hygiène + Signaux Uncle Stock Advice / Categories */}
      <div className={styles.hygieneBar}>
        <span className={styles.hygieneTitle}>
          <ShieldCheck size={13} /> Pré-filtres d&apos;hygiène :
        </span>

        <label className={styles.hygieneCheck} title="Écarte les micro-caps illiquides au spread excessif (volume quotidien moyen 3 mois converti en EUR)">
          <input
            type="checkbox"
            checked={liquidityEnabled}
            onChange={e => onToggleLiquidity(e.target.checked)}
          />
          <span>Liquidité 3M ≥</span>
        </label>
        <div className={styles.hygieneInputGroup}>
          <input
            type="number"
            min={0}
            step={25}
            className={styles.hygieneNumInput}
            value={minTurnoverKeur}
            disabled={!liquidityEnabled}
            onChange={e => onChangeMinTurnoverKeur(Math.max(0, Number(e.target.value) || 0))}
            aria-label="Seuil minimal de liquidité quotidienne 3 mois en milliers d'euros"
          />
          <span className={styles.hygieneUnit}>k€/j</span>
        </div>

        <label
          className={styles.hygieneCheck}
          title="Exclut les Banques, Assurances et Foncières (REITs) dont l'endettement est opérationnel"
        >
          <input
            type="checkbox"
            checked={excludeFinancialsReits}
            onChange={e => onToggleExcludeFinancialsReits(e.target.checked)}
          />
          <span>Hors Financières &amp; Foncières</span>
        </label>

        <label
          className={styles.hygieneCheck}
          title="Exclut également les Services aux collectivités (Utilities) — requis par la Formule Magique de Greenblatt"
        >
          <input
            type="checkbox"
            checked={excludeUtilities}
            onChange={e => onToggleExcludeUtilities(e.target.checked)}
          />
          <span>Hors Utilities</span>
        </label>

        <label
          className={styles.hygieneCheck}
          title="Écarte les risques de manipulation comptable (Beneish M-Score > -1,78 ; tolère les valeurs non renseignées)"
        >
          <input
            type="checkbox"
            checked={beneishGuardrail}
            onChange={e => onToggleBeneishGuardrail(e.target.checked)}
          />
          <span>Beneish ≤ −1,78</span>
        </label>

        <div className={styles.hygieneUsFilters}>
          <select
            className={`${styles.hygieneSelect} ${adviceFilter ? styles.selectActive : ""}`}
            value={adviceFilter}
            onChange={e => onChangeAdviceFilter(e.target.value)}
            aria-label="Filtrer par Verdict Uncle Stock Advice"
            title="Filtrer sur la recommandation globale Uncle Stock Advice"
          >
            <option value="">Advice US : Tous</option>
            <option value="Strong Buy">Strong Buy</option>
            <option value="Buy">Buy</option>
            <option value="Hold">Hold</option>
            <option value="Sell">Sell</option>
            <option value="Strong Sell">Strong Sell</option>
          </select>

          <select
            className={`${styles.hygieneSelect} ${categoryFilter ? styles.selectActive : ""}`}
            value={categoryFilter}
            onChange={e => onChangeCategoryFilter(e.target.value)}
            aria-label="Filtrer par Catégorie Uncle Stock"
            title="Filtrer sur les catégories Uncle Stock (Quality, Value, GARP, Dividend, Turnaround…)"
          >
            <option value="">Profil US : Tous</option>
            <option value="Quality">Quality</option>
            <option value="Value">Value</option>
            <option value="GARP">GARP</option>
            <option value="Growth">Growth</option>
            <option value="Dividend">Dividend</option>
            <option value="Turnaround">Turnaround</option>
          </select>
        </div>
      </div>
    </div>
  );
}
