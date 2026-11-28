"use client";

import {
  BookmarkPlus,
  BookOpen,
  Check,
  FolderTree,
  Globe,
  Info,
  ListFilter,
  Pencil,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Star,
  Trophy,
} from "lucide-react";
import { useMemo, useState } from "react";

import type { FinanceHelpGuideId } from "@/components/finance-help-modal";
import type { ScreenerPreset, ScreenerPresetFamily } from "@/lib/api";
import type { ScreenerScoringMethod } from "@/lib/finance-api";
import {
  DEFAULT_SAVED_FILTER_CATEGORY,
  groupPersonalFiltersByCategory,
  isPersonalPreset,
  PERSONAL_FILTERS_FAMILY_ID,
} from "@/lib/finance-saved-filters";

import styles from "./finance-screener-panel.module.css";

const FALLBACK_FAMILIES: ScreenerPresetFamily[] = [
  { id: "value_deep", order: 1, label: "1. Value & Deep Value", short_label: "1. Value & Deep Value", description: "" },
  { id: "quality_compounders", order: 2, label: "2. Quality & Compounders", short_label: "2. Quality & Moat", description: "" },
  { id: "growth_garp", order: 3, label: "3. Croissance & GARP", short_label: "3. Croissance & GARP", description: "" },
  { id: "dividend_cashflow", order: 4, label: "4. Dividendes & Cash-Flow", short_label: "4. Dividendes & FCF", description: "" },
  { id: "quant_momentum", order: 5, label: "5. Quant Hybride & Momentum", short_label: "5. Quant & Momentum", description: "" },
  { id: "clair_technical", order: 6, label: "6. Technique & Intrinsèque cLAIr", short_label: "6. Technique & IV", description: "" },
  { id: PERSONAL_FILTERS_FAMILY_ID, order: 7, label: "7. Filtres persos", short_label: "Filtres persos", description: "" },
];

const ZONE_SHORT_LABELS: Record<string, string> = {
  europe: "Europe",
  eurozone: "Zone Euro",
  north_america: "Am. Nord",
  asia_pacific: "Asie-Pacifique",
  latin_america: "Am. Latine",
  mea: "MEA",
};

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
  scoringMethod?: ScreenerScoringMethod;
  onChangeScoringMethod?: (val: ScreenerScoringMethod) => void;
  sectorNeutral?: boolean;
  onToggleSectorNeutral?: (enabled: boolean) => void;
  antiValueTrapGate?: boolean;
  onToggleAntiValueTrapGate?: (enabled: boolean) => void;
  onOpenHelp?: (guide: FinanceHelpGuideId) => void;
  activePersonalHasChanges?: boolean;
  savingQuickUpdate?: boolean;
  onOpenSaveModal?: (saveTarget?: "new" | "update") => void;
  onOpenManageModal?: () => void;
  onQuickUpdateActivePersonal?: () => void;
};

/** Barre des Stratégies (6 familles académiques/techniques + « Filtres persos » classés), Logique & Hygiène. */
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
  scoringMethod = "percentile",
  onChangeScoringMethod,
  sectorNeutral = false,
  onToggleSectorNeutral,
  antiValueTrapGate = false,
  onToggleAntiValueTrapGate,
  onOpenHelp,
  activePersonalHasChanges = false,
  savingQuickUpdate = false,
  onOpenSaveModal,
  onOpenManageModal,
  onQuickUpdateActivePersonal,
}: FinanceScreenerPresetsBarProps) {
  const effectiveFamilies = families.length > 0 ? families : FALLBACK_FAMILIES;
  const activePreset = useMemo(
    () => presets.find(p => p.id === activePresetId) || null,
    [presets, activePresetId],
  );
  const groupedPersonal = useMemo(() => groupPersonalFiltersByCategory(presets), [presets]);

  const [selectedFamilyState, setSelectedFamilyState] = useState<{
    familyId: string;
    forPresetId: string | null;
  }>({ familyId: "value_deep", forPresetId: null });
  const [selectedPersonalCategory, setSelectedPersonalCategory] = useState<string>("__all__");

  const displayedFamilyId =
    activePreset && selectedFamilyState.forPresetId !== activePresetId
      ? isPersonalPreset(activePreset)
        ? PERSONAL_FILTERS_FAMILY_ID
        : activePreset.family || "clair_technical"
      : selectedFamilyState.familyId;

  const effectivePersonalCategory =
    selectedPersonalCategory === "__all__" ||
    selectedPersonalCategory === "__pinned__" ||
    groupedPersonal.categories.includes(selectedPersonalCategory)
      ? selectedPersonalCategory
      : "__all__";

  const familyPresets = useMemo(() => {
    if (displayedFamilyId === PERSONAL_FILTERS_FAMILY_ID) {
      if (effectivePersonalCategory === "__pinned__") return groupedPersonal.pinned;
      if (effectivePersonalCategory === "__all__") return groupedPersonal.all;
      return groupedPersonal.all.filter(
        p => (p.category || DEFAULT_SAVED_FILTER_CATEGORY) === effectivePersonalCategory,
      );
    }
    return presets.filter(p => (p.family || "clair_technical") === displayedFamilyId);
  }, [presets, displayedFamilyId, effectivePersonalCategory, groupedPersonal]);

  const activePresetZoneLabel = useMemo(() => {
    const zones = activePreset?.default_market_zones;
    if (!zones || zones.length === 0) return null;
    return zones.map(z => ZONE_SHORT_LABELS[z] || z).join(" + ");
  }, [activePreset]);

  const activeIsPersonal = isPersonalPreset(activePreset);

  return (
    <div className={styles.presetsSection}>
      {/* Ligne 1 : Onglets de familles (incluant « Filtres persos ») + Sélecteur rapide groupé + Sauvegarder + 4 guides */}
      <div className={styles.presetFamiliesHeader}>
        <div className={styles.presetFamiliesTabs} role="tablist" aria-label="Familles de préréglages du screener">
          <span className={styles.presetsLabel}>
            <Sparkles size={12} /> Stratégies :
          </span>
          {effectiveFamilies.map(fam => {
            const isFamActive = displayedFamilyId === fam.id;
            const countSuffix =
              fam.id === PERSONAL_FILTERS_FAMILY_ID ? ` (${groupedPersonal.all.length})` : "";
            return (
              <button
                key={fam.id}
                type="button"
                role="tab"
                aria-selected={isFamActive}
                className={`${styles.familyTab} ${isFamActive ? styles.familyTabActive : ""}`}
                onClick={() => setSelectedFamilyState({ familyId: fam.id, forPresetId: activePresetId })}
                title={fam.description || fam.label}
              >
                {fam.short_label || fam.label}
                {countSuffix}
              </button>
            );
          })}

          {groupedPersonal.all.length > 0 && (
            <div className={styles.autresSelectWrap}>
              <ListFilter size={12} className={styles.autresSelectIcon} aria-hidden="true" />
              <select
                className={`${styles.autresSelect} ${activeIsPersonal ? styles.selectActive : ""}`}
                value={activeIsPersonal && activePreset ? activePreset.id : ""}
                onChange={e => {
                  const chosen = groupedPersonal.all.find(p => p.id === e.target.value);
                  if (chosen) {
                    setSelectedFamilyState({ familyId: PERSONAL_FILTERS_FAMILY_ID, forPresetId: chosen.id });
                    onSelectPreset(chosen);
                  }
                }}
                aria-label="Choisir un filtre dans Filtres persos"
                title="Accès rapide à tous vos Filtres persos classés par catégorie"
              >
                <option value="">Filtres persos ({groupedPersonal.all.length})…</option>
                {groupedPersonal.pinned.length > 0 && (
                  <optgroup label="★ Favoris">
                    {groupedPersonal.pinned.map(p => (
                      <option key={`pin-${p.id}`} value={p.id}>
                        ★ {p.name}
                      </option>
                    ))}
                  </optgroup>
                )}
                {groupedPersonal.groups.map(grp => (
                  <optgroup key={grp.category} label={grp.category}>
                    {grp.items.map(p => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>
          )}

          {onOpenSaveModal && (
            <button
              type="button"
              className={styles.saveFilterChip}
              onClick={() => onOpenSaveModal("new")}
              title="Enregistrer les critères, marchés et colonnes actuels dans vos Filtres persos"
            >
              <BookmarkPlus size={12} />
              <span>Sauvegarder filtre</span>
            </button>
          )}

          {activeIsPersonal && activePersonalHasChanges && onQuickUpdateActivePersonal && (
            <button
              type="button"
              className={styles.saveFilterChipDirty}
              disabled={savingQuickUpdate}
              onClick={onQuickUpdateActivePersonal}
              title="Mettre à jour ce filtre perso avec vos critères actuels"
            >
              <Check size={12} />
              <span>{savingQuickUpdate ? "Enregistrement…" : "Mettre à jour"}</span>
            </button>
          )}
        </div>

        <div className={styles.presetHeaderRight}>
          {onOpenHelp && (
            <div className={styles.helpQuickLinks} role="group" aria-label="Guides de référence">
              <button
                type="button"
                className={styles.helpMiniBtn}
                onClick={() => onOpenHelp("intrinsic")}
                title="Ouvrir le Guide 1/4 : Valeurs intrinsèques & WACC (20 chapitres)"
              >
                <BookOpen size={11} /> VI (20)
              </button>
              <button
                type="button"
                className={styles.helpMiniBtn}
                onClick={() => onOpenHelp("scores")}
                title="Ouvrir le Guide 2/4 : Les 31 Scores Uncle Stock (36 chapitres)"
              >
                <BookOpen size={11} /> 31 Scores
              </button>
              <button
                type="button"
                className={styles.helpMiniBtn}
                onClick={() => onOpenHelp("ratios")}
                title="Ouvrir le Guide 3/4 : Référentiel des 508 Ratios & Calculs"
              >
                <BookOpen size={11} /> 508 Ratios
              </button>
              <button
                type="button"
                className={styles.helpMiniBtn}
                onClick={() => onOpenHelp("quant_algos")}
                title="Ouvrir le Guide 4/4 : Algorithmes & Métriques de Screening Quantitatif (14 chapitres)"
              >
                <BookOpen size={11} /> Algos Quant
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

      {/* Sous-barre de classement par catégorie quand « Filtres persos » est affiché */}
      {displayedFamilyId === PERSONAL_FILTERS_FAMILY_ID && (
        <div className={styles.personalCatBar}>
          <div className={styles.personalCatPills} role="group" aria-label="Catégories de filtres persos">
            <button
              type="button"
              className={`${styles.personalCatPill} ${effectivePersonalCategory === "__all__" ? styles.personalCatPillActive : ""}`}
              onClick={() => setSelectedPersonalCategory("__all__")}
            >
              Toutes ({groupedPersonal.all.length})
            </button>
            {groupedPersonal.pinned.length > 0 && (
              <button
                type="button"
                className={`${styles.personalCatPill} ${effectivePersonalCategory === "__pinned__" ? styles.personalCatPillActive : ""}`}
                onClick={() => setSelectedPersonalCategory("__pinned__")}
              >
                <Star size={11} /> Favoris ({groupedPersonal.pinned.length})
              </button>
            )}
            {groupedPersonal.groups.map(grp => (
              <button
                key={grp.category}
                type="button"
                className={`${styles.personalCatPill} ${effectivePersonalCategory === grp.category ? styles.personalCatPillActive : ""}`}
                onClick={() => setSelectedPersonalCategory(grp.category)}
              >
                {grp.category} ({grp.items.length})
              </button>
            ))}
          </div>

          {onOpenManageModal && (
            <button
              type="button"
              className={styles.helpMiniBtn}
              onClick={onOpenManageModal}
              title="Renommer, classer par catégorie, épingler ou réordonner vos filtres persos"
            >
              <FolderTree size={12} />
              <span>Classer &amp; Gérer</span>
            </button>
          )}
        </div>
      )}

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
              title={`${p.category ? `[${p.category}] ` : ""}${p.description}${p.rationale ? ` — ${p.rationale}` : ""}`}
            >
              {p.is_pinned && <Star size={11} aria-hidden="true" />}
              {p.number != null && <span className={styles.presetNumBadge}>#{p.number}</span>}
              <span>{p.name}</span>
            </button>
          );
        })}
      </div>

      {/* Encart explicatif « Logique & Intérêt » + Bascule Seuils Stricts / Assouplis + Actions Filtre perso */}
      {activePreset && (
        <div className={styles.presetRationaleCard}>
          <div className={styles.presetRationaleLeft}>
            <div className={styles.presetRationaleTitleRow}>
              <Info size={14} className={styles.presetInfoIcon} />
              <strong>
                {activePreset.number != null ? `#${activePreset.number} · ` : ""}
                {activePreset.name}
              </strong>
              {activeIsPersonal && activePreset.category && (
                <span className={styles.rankInfoPill} title="Catégorie de classement dans Filtres persos">
                  <FolderTree size={11} />
                  {activePreset.category}
                </span>
              )}
              {activePreset.ranking_weights && activePreset.ranking_weights.length > 0 && (
                <span className={styles.rankInfoPill} title="Trié automatiquement par score de rang centile pondéré (/100)">
                  <Trophy size={11} />
                  Ranking Composite (/100)
                </span>
              )}
              {activePresetZoneLabel && (
                <span className={styles.rankInfoPill} title="Zones géographiques pré-sélectionnées par ce préréglage (modifiables librement ci-dessus)">
                  <Globe size={11} />
                  {activePresetZoneLabel}
                </span>
              )}
            </div>
            <p className={styles.presetCriteriaText}>{activePreset.description}</p>
            {activePreset.rationale && <p className={styles.presetRationaleText}>{activePreset.rationale}</p>}
          </div>

          <div className={styles.personalCardActions}>
            {activeIsPersonal && onOpenSaveModal && (
              <button
                type="button"
                className={styles.helpMiniBtn}
                onClick={() => onOpenSaveModal("update")}
                title="Renommer, changer de catégorie ou mettre à jour ce filtre perso"
              >
                <Pencil size={11} />
                <span>Modifier / Classer</span>
              </button>
            )}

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

          {onChangeScoringMethod && (
            <select
              className={`${styles.hygieneSelect} ${scoringMethod === "zscore_msci" ? styles.selectActive : ""}`}
              value={scoringMethod}
              onChange={e => onChangeScoringMethod(e.target.value as ScreenerScoringMethod)}
              aria-label="Méthode de standardisation du Score de Rang Composite"
              title="Standardisation statistique du Score de Rang : Centiles (0–100) ou Z-Score winsorisé (±3σ) avec transformation MSCI"
            >
              <option value="percentile">Rang : Centiles</option>
              <option value="zscore_msci">Rang : Z-Score MSCI</option>
            </select>
          )}

          {onToggleSectorNeutral && (
            <label
              className={styles.hygieneCheck}
              title="Neutralisation sectorielle : recalcule les rangs ou Z-scores au sein de chaque secteur (repli univers si < 5 pairs)"
            >
              <input
                type="checkbox"
                checked={sectorNeutral}
                onChange={e => onToggleSectorNeutral(e.target.checked)}
              />
              <span>Neutre Secteur</span>
            </label>
          )}

          {onToggleAntiValueTrapGate && (
            <label
              className={styles.hygieneCheck}
              title="Verrou non linéaire Anti-Value Trap : plafonne le score composite des titres en chute libre (Mom 12-1 < -15 % ou Phase 4 Weinstein)"
            >
              <input
                type="checkbox"
                checked={antiValueTrapGate}
                onChange={e => onToggleAntiValueTrapGate(e.target.checked)}
              />
              <span>Anti-Value Trap</span>
            </label>
          )}
        </div>
      </div>
    </div>
  );
}
