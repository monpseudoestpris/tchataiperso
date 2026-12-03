"use client";

import { Brain, Check, ChevronUp, Cpu, SlidersHorizontal, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Model } from "@/lib/api";
import {
  resolveStartupDefaultModel,
  selectQuickGoogleModels,
  useDefaultModelPreference,
} from "@/lib/model-favorites";
import {
  getReasoningCapabilities,
  type ReasoningEffortLevel,
} from "@/components/reasoning-effort-control";
import styles from "./google-quick-models-bar.module.css";

type EffortChoice = {
  value: ReasoningEffortLevel | null;
  label: string;
  desc: string;
};

const QUICK_EFFORT_CHOICES: readonly EffortChoice[] = [
  { value: null, label: "Auto", desc: "Effort par défaut du modèle" },
  { value: "low", label: "Low", desc: "Réflexion rapide" },
  { value: "medium", label: "Mid", desc: "Équilibre qualité / vitesse" },
  { value: "high", label: "High", desc: "Raisonnement approfondi" },
];

function shortEffortTag(effort: ReasoningEffortLevel | null): string | null {
  if (effort === "low") return "Low";
  if (effort === "medium") return "Mid";
  if (effort === "high") return "High";
  if (effort === "minimal") return "Min";
  if (effort === "none") return "Off";
  return null;
}

export interface GoogleQuickModelsBarProps {
  models: Model[];
  currentModel: string;
  serverDefaultModel?: string;
  reasoningEffort: ReasoningEffortLevel | null;
  inheritedReasoningEffort?: ReasoningEffortLevel | null;
  disabled?: boolean;
  onSelectModel: (modelId: string) => void;
  onChangeReasoningEffort: (nextEffort: ReasoningEffortLevel | null) => void;
  onOpenAllModels?: () => void;
}

export function GoogleQuickModelsBar({
  models,
  currentModel,
  serverDefaultModel,
  reasoningEffort,
  inheritedReasoningEffort = null,
  disabled = false,
  onSelectModel,
  onChangeReasoningEffort,
  onOpenAllModels,
}: GoogleQuickModelsBarProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const { savedDefaultModel } = useDefaultModelPreference();

  const quickModels = useMemo(() => selectQuickGoogleModels(models), [models]);
  const defaultModelId = useMemo(
    () => resolveStartupDefaultModel(models, serverDefaultModel, savedDefaultModel),
    [models, serverDefaultModel, savedDefaultModel],
  );

  const modelById = useMemo(() => {
    const map = new Map<string, Model>();
    for (const m of models) map.set(m.id, m);
    return map;
  }, [models]);

  const activeQuick = useMemo(
    () => quickModels.find((item) => item.id === currentModel) ?? null,
    [quickModels, currentModel],
  );

  const currentModelObj = modelById.get(currentModel) ?? null;
  const activeReasoningCaps = useMemo(
    () => getReasoningCapabilities(currentModel, currentModelObj),
    [currentModel, currentModelObj],
  );

  useEffect(() => {
    if (!open) return;
    function handlePointerDown(ev: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(ev.target as Node)) {
        setOpen(false);
      }
    }
    function handleEscape(ev: KeyboardEvent) {
      if (ev.code === "Escape") {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [open]);

  if (quickModels.length === 0) return null;

  const effectiveEffort = reasoningEffort ?? inheritedReasoningEffort;
  const effortTag = activeReasoningCaps.supported ? shortEffortTag(effectiveEffort) : null;
  const triggerLabel = activeQuick ? activeQuick.shortLabel : "Gemini";

  return (
    <div className={styles.wrap} ref={wrapRef}>
      <button
        type="button"
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        className={`${styles.triggerBtn} ${activeQuick || open ? styles.triggerBtnActive : ""}`}
        onClick={() => setOpen((prev) => !prev)}
        title="Choisir un modèle Google Gemini et le niveau de réflexion (Low / Mid / High)"
      >
        <Cpu size={14} className={styles.triggerIcon} />
        <span className={styles.triggerLabel}>{triggerLabel}</span>
        {effortTag && <span className={styles.effortBadge}>{effortTag}</span>}
        <ChevronUp
          size={13}
          className={`${styles.chevron} ${open ? styles.chevronOpen : ""}`}
        />
      </button>

      {open && (
        <div
          className={styles.popover}
          role="dialog"
          aria-label="Sélection rapide des modèles Google et niveau de réflexion"
        >
          <div className={styles.popoverHeader}>
            <div className={styles.popoverTitleGroup}>
              <Cpu size={14} className={styles.triggerIcon} />
              <span className={styles.popoverTitle}>Modèles Google Gemini</span>
            </div>
            <button
              type="button"
              className={styles.popoverCloseBtn}
              onClick={() => setOpen(false)}
              aria-label="Fermer le sélecteur de modèles Google"
            >
              <X size={14} />
            </button>
          </div>

          <div className={styles.modelsGrid} role="listbox" aria-label="Modèles Google Gemini">
            {quickModels.map((item) => {
              const isActive = item.id === currentModel;
              const isDefault = item.id === defaultModelId;
              const modelObj = modelById.get(item.id) ?? null;
              const caps = getReasoningCapabilities(item.id, modelObj);
              return (
                <button
                  key={item.id}
                  type="button"
                  role="option"
                  aria-selected={isActive}
                  disabled={disabled}
                  className={`${styles.modelCard} ${isActive ? styles.modelCardActive : ""}`}
                  onClick={() => onSelectModel(item.id)}
                  title={item.fullName}
                >
                  <div className={styles.modelCardTop}>
                    <span className={styles.modelCardName}>
                      {isDefault && <span className={styles.defaultDot} title="Modèle par défaut" />}
                      <span>{item.shortLabel}</span>
                    </span>
                    {isActive && <Check size={13} className={styles.checkIcon} />}
                  </div>
                  <div className={styles.modelCardMeta}>
                    <span className={styles.modelTier}>{item.fullName}</span>
                    {caps.supported && (
                      <span className={styles.reasoningPill} title="Supporte le réglage de réflexion">
                        <Brain size={10} />
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          {activeReasoningCaps.supported ? (
            <div className={styles.reasoningSection}>
              <div className={styles.reasoningHeader}>
                <span className={styles.reasoningTitle}>
                  <Brain size={13} className={styles.triggerIcon} />
                  <span>Réflexion</span>
                </span>
                <span className={styles.reasoningHint}>
                  {effortTag ? `Actif · ${effortTag}` : "Auto (modèle)"}
                </span>
              </div>
              <div
                className={styles.effortPills}
                role="group"
                aria-label="Niveau de réflexion (Low, Mid, High)"
              >
                {QUICK_EFFORT_CHOICES.map((opt) => {
                  const isSelected = reasoningEffort === opt.value;
                  return (
                    <button
                      key={opt.value ?? "auto"}
                      type="button"
                      disabled={disabled}
                      aria-pressed={isSelected}
                      className={`${styles.effortBtn} ${isSelected ? styles.effortBtnActive : ""}`}
                      onClick={() => onChangeReasoningEffort(opt.value)}
                      title={opt.desc}
                    >
                      {opt.label}
                    </button>
                  );
                })}
                {!activeReasoningCaps.isMandatory && (
                  <button
                    type="button"
                    disabled={disabled}
                    aria-pressed={reasoningEffort === "none"}
                    className={`${styles.effortBtn} ${reasoningEffort === "none" ? styles.effortBtnActive : ""}`}
                    onClick={() => onChangeReasoningEffort("none")}
                    title="Désactiver la réflexion interne"
                  >
                    Off
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className={styles.reasoningUnsupported}>
              Ce modèle ne propose pas de réglage de réflexion Low / Mid / High.
            </div>
          )}

          {onOpenAllModels && (
            <div className={styles.popoverFooter}>
              <button
                type="button"
                className={styles.allModelsBtn}
                onClick={() => {
                  setOpen(false);
                  onOpenAllModels();
                }}
              >
                <SlidersHorizontal size={12} />
                <span>Voir tous les modèles IA</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
