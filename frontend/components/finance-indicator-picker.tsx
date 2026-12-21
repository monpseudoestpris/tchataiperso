"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  Pencil,
  Plus,
  Search,
  Settings2,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";

import { FinanceIndicatorHelpButton } from "@/components/finance-info-tip";
import type { IndicatorFillConfig } from "@/lib/chart-zone-fills";
import type { CustomIndicator } from "@/lib/api";
import {
  buildCustomIndicatorHelpDefinition,
  TECHNICAL_INDICATORS_ALIASES,
} from "@/lib/finance-technical-indicators-help";
import {
  formatIndicatorLabel,
  INDICATOR_PARAM_DEFS,
  isConfigurableIndicator,
  type ConfigurableIndicatorKey,
  type IndicatorKey,
  type IndicatorParamsMap,
} from "@/lib/indicator-params";

import styles from "./finance-indicator-picker.module.css";

type CategoryTab = "all" | "overlay" | "oscillator" | "custom" | "active";

type GroupDef = {
  id: string;
  label: string;
  items: IndicatorKey[];
};

const OVERLAY_GROUPS: GroupDef[] = [
  {
    id: "ma_price",
    label: "Moyennes mobiles & Prix",
    items: ["sma20", "sma50", "sma200", "ema20", "ema50", "vwap", "sar", "volume"],
  },
  {
    id: "channels",
    label: "Canaux de volatilité & Régression",
    items: ["boll", "keltner", "donchian", "std_dev_channel", "log_reg_channel"],
  },
  {
    id: "structures_patterns",
    label: "Structures SMC, Figures & Zones d'achat",
    items: ["buy_levels", "smc_luxalgo", "acp_trendoscope", "candlestick_patterns"],
  },
  {
    id: "trend_pro",
    label: "Tendances, S/R & Signaux Pro",
    items: [
      "divergences",
      "ichimoku",
      "supertrend",
      "supertrend_plus",
      "sr_channels",
      "turtle_revelio",
      "weinstein",
      "minervini",
      "pivots",
    ],
  },
];

const OSCILLATOR_GROUPS: GroupDef[] = [
  {
    id: "osc_momentum",
    label: "Momentum & Compressions",
    items: ["rsi", "laguerre_rsi", "macd", "wae", "rex", "isopressure", "ttm_squeeze", "sqzmom_lb", "stoch", "willr", "cci", "roc"],
  },
  {
    id: "osc_quant",
    label: "Volatilité, Force Relative & Flux",
    items: ["mfi", "obv", "mansfield", "atr_ratio", "frog_id", "amihud", "atr", "adx"],
  },
];

function normalizeSearch(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

const ALIASES_BY_INDICATOR: Record<string, string[]> = {};
for (const [alias, targetKey] of Object.entries(TECHNICAL_INDICATORS_ALIASES)) {
  const normAlias = normalizeSearch(alias);
  if (!normAlias) continue;
  (ALIASES_BY_INDICATOR[targetKey] ??= []).push(normAlias);
}

export type FinanceIndicatorPickerProps = {
  overlayKeys: readonly IndicatorKey[];
  oscillatorKeys: readonly IndicatorKey[];
  activeNative: ReadonlySet<IndicatorKey>;
  params: IndicatorParamsMap;
  editingParamKey: ConfigurableIndicatorKey | null;
  onToggleNative: (indId: IndicatorKey) => void;
  onEditNative: (indId: ConfigurableIndicatorKey | null) => void;
  customIndicators: CustomIndicator[];
  activeCustom: ReadonlySet<string>;
  customFills: Record<string, IndicatorFillConfig>;
  editingCustomId: string | null;
  onToggleCustom: (id: string) => void;
  onEditCustomFill: (id: string | null) => void;
  onOpenIndicatorEditor?: (indicator: CustomIndicator | null) => void;
  onDeleteCustomIndicator?: (id: string) => void;
  onClearAll: () => void;
};

export function FinanceIndicatorPicker({
  overlayKeys,
  oscillatorKeys,
  activeNative,
  params,
  editingParamKey,
  onToggleNative,
  onEditNative,
  customIndicators,
  activeCustom,
  customFills,
  editingCustomId,
  onToggleCustom,
  onEditCustomFill,
  onOpenIndicatorEditor,
  onDeleteCustomIndicator,
  onClearAll,
}: FinanceIndicatorPickerProps) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<CategoryTab>("all");
  const [query, setQuery] = useState("");
  const containerRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.code === "Escape") {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    if (typeof window !== "undefined" && window.matchMedia?.("(pointer: fine)").matches) {
      searchInputRef.current?.focus();
    }
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  const orderedNativeIds = useMemo(
    () => [...overlayKeys, ...oscillatorKeys],
    [overlayKeys, oscillatorKeys],
  );
  const activeNativeList = useMemo(
    () => orderedNativeIds.filter(id => activeNative.has(id)),
    [orderedNativeIds, activeNative],
  );
  const activeCustomList = useMemo(
    () => customIndicators.filter(ind => activeCustom.has(ind.id)),
    [customIndicators, activeCustom],
  );
  const totalActive = activeNativeList.length + activeCustomList.length;

  const normQuery = normalizeSearch(query);

  const matchesNative = (indId: IndicatorKey): boolean => {
    if (tab === "active" && !activeNative.has(indId)) return false;
    if (!normQuery) return true;
    const label = formatIndicatorLabel(indId, params);
    const title = isConfigurableIndicator(indId) ? INDICATOR_PARAM_DEFS[indId].title : label;
    const aliases = ALIASES_BY_INDICATOR[indId];
    if (aliases && aliases.some(a => a.includes(normQuery))) return true;
    return (
      normalizeSearch(label).includes(normQuery) ||
      normalizeSearch(title).includes(normQuery) ||
      normalizeSearch(indId).includes(normQuery)
    );
  };

  const matchesCustom = (ind: CustomIndicator): boolean => {
    if (tab === "overlay" && ind.pane !== "overlay") return false;
    if (tab === "oscillator" && ind.pane !== "oscillator") return false;
    if (tab === "active" && !activeCustom.has(ind.id)) return false;
    if (!normQuery) return true;
    return (
      normalizeSearch(ind.name).includes(normQuery) ||
      normalizeSearch(ind.formula).includes(normQuery)
    );
  };

  const visibleGroups = useMemo(() => {
    if (tab === "custom") return [];
    const allowedOverlay = new Set(overlayKeys);
    const allowedOsc = new Set(oscillatorKeys);
    const groups: GroupDef[] = [];

    if (tab === "all" || tab === "overlay" || tab === "active") {
      for (const g of OVERLAY_GROUPS) {
        const items = g.items.filter(id => allowedOverlay.has(id));
        if (items.length > 0) groups.push({ ...g, items });
      }
      const groupedOverlay = new Set(OVERLAY_GROUPS.flatMap(g => g.items));
      const extraOverlay = overlayKeys.filter(id => !groupedOverlay.has(id));
      if (extraOverlay.length > 0) {
        groups.push({ id: "other_overlay", label: "Autres superpositions", items: extraOverlay });
      }
    }

    if (tab === "all" || tab === "oscillator" || tab === "active") {
      for (const g of OSCILLATOR_GROUPS) {
        const items = g.items.filter(id => allowedOsc.has(id));
        if (items.length > 0) groups.push({ ...g, items });
      }
      const groupedOsc = new Set(OSCILLATOR_GROUPS.flatMap(g => g.items));
      const extraOsc = oscillatorKeys.filter(id => !groupedOsc.has(id));
      if (extraOsc.length > 0) {
        groups.push({ id: "other_osc", label: "Autres oscillateurs", items: extraOsc });
      }
    }

    return groups;
  }, [overlayKeys, oscillatorKeys, tab]);

  const filteredGroups = visibleGroups
    .map(g => ({ ...g, items: g.items.filter(matchesNative) }))
    .filter(g => g.items.length > 0);
  const filteredCustom = customIndicators.filter(matchesCustom);
  const hasAnyResults = filteredGroups.length > 0 || filteredCustom.length > 0;

  return (
    <div className={styles.root} ref={containerRef}>
      <div className={styles.bar}>
        <div className={styles.triggerWrap}>
          <button
            type="button"
            className={`${styles.triggerBtn} ${open ? styles.triggerBtnOpen : ""}`}
            onClick={() => setOpen(prev => !prev)}
            aria-expanded={open}
            aria-haspopup="dialog"
          >
            <SlidersHorizontal size={13} />
            <span>Indicateurs</span>
            <span className={styles.countBadge}>{totalActive}</span>
            <ChevronDown
              size={13}
              className={`${styles.chevron} ${open ? styles.chevronOpen : ""}`}
            />
          </button>

          {open && (
            <div className={styles.popover} role="dialog" aria-label="Sélection des indicateurs techniques">
              <div className={styles.searchRow}>
                <Search size={14} className={styles.searchIcon} />
                <input
                  ref={searchInputRef}
                  type="text"
                  className={styles.searchInput}
                  value={query}
                  onChange={e => setQuery(e.target.value)}
                  placeholder="Rechercher (Divergences, Ichimoku, SMC, MFI, RSI…)"
                  aria-label="Rechercher un indicateur"
                />
                {query && (
                  <button
                    type="button"
                    className={styles.searchClearBtn}
                    onClick={() => setQuery("")}
                    aria-label="Effacer la recherche"
                  >
                    <X size={13} />
                  </button>
                )}
              </div>

              <div className={styles.tabs} role="tablist" aria-label="Catégories d'indicateurs">
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "all"}
                  className={`${styles.tabBtn} ${tab === "all" ? styles.tabBtnActive : ""}`}
                  onClick={() => setTab("all")}
                >
                  Tous ({orderedNativeIds.length + customIndicators.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "overlay"}
                  className={`${styles.tabBtn} ${tab === "overlay" ? styles.tabBtnActive : ""}`}
                  onClick={() => setTab("overlay")}
                >
                  Tendance & Canaux
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "oscillator"}
                  className={`${styles.tabBtn} ${tab === "oscillator" ? styles.tabBtnActive : ""}`}
                  onClick={() => setTab("oscillator")}
                >
                  Oscillateurs
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "custom"}
                  className={`${styles.tabBtn} ${tab === "custom" ? styles.tabBtnActive : ""}`}
                  onClick={() => setTab("custom")}
                >
                  Perso ({customIndicators.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "active"}
                  className={`${styles.tabBtn} ${tab === "active" ? styles.tabBtnActive : ""}`}
                  onClick={() => setTab("active")}
                >
                  Actifs ({totalActive})
                </button>
              </div>

              <div className={styles.list}>
                {!hasAnyResults ? (
                  <div className={styles.emptyList}>
                    {tab === "custom" && customIndicators.length === 0
                      ? "Aucun indicateur personnalisé. Cliquez sur « + Perso » ou demandez à Hermes d'en créer un."
                      : tab === "active" && totalActive === 0
                        ? "Aucun indicateur actif. Sélectionnez-en un ou plusieurs dans les autres onglets."
                        : `Aucun indicateur trouvé pour « ${query} ».`}
                  </div>
                ) : (
                  <>
                    {filteredCustom.length > 0 && (
                      <div>
                        <div className={styles.groupHeader}>
                          Indicateurs personnalisés ({filteredCustom.length})
                        </div>
                        {filteredCustom.map(ind => {
                          const isActive = activeCustom.has(ind.id);
                          const customFill = customFills[ind.id];
                          const customHelpDef = buildCustomIndicatorHelpDefinition(ind);

                          return (
                            <div
                              key={ind.id}
                              className={`${styles.row} ${isActive ? styles.rowActive : ""}`}
                            >
                              <button
                                type="button"
                                className={styles.rowToggle}
                                onClick={() => onToggleCustom(ind.id)}
                                aria-pressed={isActive}
                              >
                                <span
                                  className={`${styles.checkbox} ${isActive ? styles.checkboxChecked : ""}`}
                                >
                                  {isActive && <Check size={11} strokeWidth={3} />}
                                </span>
                                <span className={styles.rowText}>
                                  <span className={styles.rowName}>
                                    <span
                                      className={styles.colorDot}
                                      style={{ background: ind.color }}
                                    />
                                    <span>{ind.name}</span>
                                    {customFill?.enabled && (
                                      <span
                                        className={styles.fillDot}
                                        style={{
                                          background: `linear-gradient(135deg, ${customFill.upColor} 50%, ${customFill.downColor} 50%)`,
                                        }}
                                        title="Zone remplie active"
                                      />
                                    )}
                                  </span>
                                  <span className={styles.rowDesc}>
                                    {ind.pane === "overlay" ? "Superposition" : "Oscillateur"} ·{" "}
                                    {ind.formula}
                                  </span>
                                </span>
                              </button>
                              <div className={styles.rowActions}>
                                <FinanceIndicatorHelpButton definition={customHelpDef} compact />
                                <button
                                  type="button"
                                  className={styles.chipActionBtn}
                                  onClick={() => {
                                    onEditNative(null);
                                    onEditCustomFill(editingCustomId === ind.id ? null : ind.id);
                                    setOpen(false);
                                  }}
                                  title="Paramétrer la zone remplie"
                                  aria-label={`Zone remplie ${ind.name}`}
                                >
                                  <Settings2 size={12} />
                                </button>
                                {onOpenIndicatorEditor && (
                                  <button
                                    type="button"
                                    className={styles.chipActionBtn}
                                    onClick={() => {
                                      setOpen(false);
                                      onOpenIndicatorEditor(ind);
                                    }}
                                    title="Modifier cet indicateur"
                                    aria-label={`Modifier ${ind.name}`}
                                  >
                                    <Pencil size={11} />
                                  </button>
                                )}
                                {onDeleteCustomIndicator && (
                                  <button
                                    type="button"
                                    className={`${styles.chipActionBtn} ${styles.chipRemoveBtn}`}
                                    onClick={() => onDeleteCustomIndicator(ind.id)}
                                    title="Supprimer cet indicateur"
                                    aria-label={`Supprimer ${ind.name}`}
                                  >
                                    <Trash2 size={11} />
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {filteredGroups.map(group => (
                      <div key={group.id}>
                        <div className={styles.groupHeader}>{group.label}</div>
                        {group.items.map(indId => {
                          const isActive = activeNative.has(indId);
                          const label = formatIndicatorLabel(indId, params);
                          const configurable = isConfigurableIndicator(indId);
                          const fullTitle = configurable ? INDICATOR_PARAM_DEFS[indId].title : label;
                          const fillEnabled = configurable && params[indId].fill.enabled;

                          return (
                            <div
                              key={indId}
                              className={`${styles.row} ${isActive ? styles.rowActive : ""}`}
                            >
                              <button
                                type="button"
                                className={styles.rowToggle}
                                onClick={() => onToggleNative(indId)}
                                aria-pressed={isActive}
                              >
                                <span
                                  className={`${styles.checkbox} ${isActive ? styles.checkboxChecked : ""}`}
                                >
                                  {isActive && <Check size={11} strokeWidth={3} />}
                                </span>
                                <span className={styles.rowText}>
                                  <span className={styles.rowName}>
                                    <span>{label}</span>
                                    {fillEnabled && (
                                      <span
                                        className={styles.fillDot}
                                        style={{
                                          background: `linear-gradient(135deg, ${params[indId].fill.upColor} 50%, ${params[indId].fill.downColor} 50%)`,
                                        }}
                                        title="Zone remplie active"
                                      />
                                    )}
                                  </span>
                                  {fullTitle !== label && (
                                    <span className={styles.rowDesc}>{fullTitle}</span>
                                  )}
                                </span>
                              </button>
                              <div className={styles.rowActions}>
                                <FinanceIndicatorHelpButton termKey={indId} compact />
                                {configurable && (
                                  <button
                                    type="button"
                                    className={styles.chipActionBtn}
                                    onClick={() => {
                                      onEditCustomFill(null);
                                      onEditNative(editingParamKey === indId ? null : indId);
                                      setOpen(false);
                                    }}
                                    title={`Paramétrer ${fullTitle}`}
                                    aria-label={`Paramétrer ${label}`}
                                  >
                                    <Settings2 size={12} />
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ))}
                  </>
                )}
              </div>

              <div className={styles.footer}>
                <span>
                  {totalActive === 0
                    ? "Aucun actif"
                    : `${totalActive} indicateur${totalActive > 1 ? "s" : ""} actif${totalActive > 1 ? "s" : ""}`}
                </span>
                <div className={styles.footerActions}>
                  {totalActive > 0 && (
                    <button type="button" className={styles.footerBtn} onClick={onClearAll}>
                      Tout désactiver
                    </button>
                  )}
                  <button
                    type="button"
                    className={`${styles.footerBtn} ${styles.footerBtnPrimary}`}
                    onClick={() => setOpen(false)}
                  >
                    Fermer
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        <div className={styles.activeChips}>
          {totalActive === 0 ? (
            <span className={styles.emptyHint}>Aucun indicateur actif</span>
          ) : (
            <>
              {activeNativeList.map(indId => {
                const label = formatIndicatorLabel(indId, params);
                const configurable = isConfigurableIndicator(indId);
                const isEditing = editingParamKey === indId;
                const fillEnabled = configurable && params[indId].fill.enabled;
                return (
                  <span
                    key={indId}
                    className={`${styles.activeChip} ${isEditing ? styles.activeChipEditing : ""}`}
                  >
                    <span className={styles.chipLabel}>
                      <span>{label}</span>
                      {fillEnabled && (
                        <span
                          className={styles.fillDot}
                          style={{
                            background: `linear-gradient(135deg, ${params[indId].fill.upColor} 50%, ${params[indId].fill.downColor} 50%)`,
                          }}
                          title="Zone remplie active"
                        />
                      )}
                    </span>
                    <FinanceIndicatorHelpButton termKey={indId} compact />
                    {configurable && (
                      <button
                        type="button"
                        className={styles.chipActionBtn}
                        onClick={() => {
                          onEditCustomFill(null);
                          onEditNative(editingParamKey === indId ? null : indId);
                        }}
                        title={`Paramétrer ${INDICATOR_PARAM_DEFS[indId].title}`}
                        aria-label={`Paramétrer ${label}`}
                      >
                        <Settings2 size={11} />
                      </button>
                    )}
                    <button
                      type="button"
                      className={`${styles.chipActionBtn} ${styles.chipRemoveBtn}`}
                      onClick={() => {
                        if (editingParamKey === indId) onEditNative(null);
                        onToggleNative(indId);
                      }}
                      title={`Retirer ${label}`}
                      aria-label={`Retirer ${label}`}
                    >
                      <X size={11} />
                    </button>
                  </span>
                );
              })}

              {activeCustomList.map(ind => {
                const isEditing = editingCustomId === ind.id;
                const customFill = customFills[ind.id];
                const customHelpDef = buildCustomIndicatorHelpDefinition(ind);
                return (
                  <span
                    key={ind.id}
                    className={`${styles.activeChip} ${isEditing ? styles.activeChipEditing : ""}`}
                  >
                    <span className={styles.chipLabel}>
                      <span className={styles.colorDot} style={{ background: ind.color }} />
                      <span>{ind.name}</span>
                      {customFill?.enabled && (
                        <span
                          className={styles.fillDot}
                          style={{
                            background: `linear-gradient(135deg, ${customFill.upColor} 50%, ${customFill.downColor} 50%)`,
                          }}
                          title="Zone remplie active"
                        />
                      )}
                    </span>
                    <FinanceIndicatorHelpButton definition={customHelpDef} compact />
                    <button
                      type="button"
                      className={styles.chipActionBtn}
                      onClick={() => {
                        onEditNative(null);
                        onEditCustomFill(editingCustomId === ind.id ? null : ind.id);
                      }}
                      title="Paramétrer la zone remplie"
                      aria-label={`Zone remplie ${ind.name}`}
                    >
                      <Settings2 size={11} />
                    </button>
                    {onOpenIndicatorEditor && (
                      <button
                        type="button"
                        className={styles.chipActionBtn}
                        onClick={() => onOpenIndicatorEditor(ind)}
                        title="Modifier cet indicateur"
                        aria-label={`Modifier ${ind.name}`}
                      >
                        <Pencil size={10} />
                      </button>
                    )}
                    <button
                      type="button"
                      className={`${styles.chipActionBtn} ${styles.chipRemoveBtn}`}
                      onClick={() => {
                        if (editingCustomId === ind.id) onEditCustomFill(null);
                        onToggleCustom(ind.id);
                      }}
                      title={`Retirer ${ind.name}`}
                      aria-label={`Retirer ${ind.name}`}
                    >
                      <X size={11} />
                    </button>
                  </span>
                );
              })}
            </>
          )}
        </div>

        {onOpenIndicatorEditor && (
          <button
            type="button"
            className={styles.addCustomBtn}
            onClick={() => onOpenIndicatorEditor(null)}
            title="Créer un indicateur personnalisé façon TradingView"
          >
            <Plus size={12} />
            <span>Perso</span>
          </button>
        )}
      </div>
    </div>
  );
}
