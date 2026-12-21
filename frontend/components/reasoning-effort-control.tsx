"use client";

import { useEffect, useRef, useState } from "react";
import { Brain, Check, ChevronDown } from "lucide-react";
import type { Model, SamplingParameters } from "@/lib/api";
import styles from "./reasoning-effort-control.module.css";

export type ReasoningEffortLevel = "none" | "minimal" | "low" | "medium" | "high";

export type ReasoningCapabilities = {
  supported: boolean;
  paramField: "reasoning_effort" | "reasoning";
  isMandatory: boolean;
};

type EffortOption = {
  value: ReasoningEffortLevel | null;
  label: string;
  shortLabel: string;
  desc: string;
};

const ALL_EFFORT_OPTIONS: EffortOption[] = [
  { value: null, label: "Auto", shortLabel: "Auto", desc: "Effort par défaut du modèle" },
  { value: "none", label: "Désactivé", shortLabel: "Off", desc: "Réponse directe sans réflexion interne" },
  { value: "minimal", label: "Minimal", shortLabel: "Min.", desc: "Réflexion très légère, latence minimale" },
  { value: "low", label: "Faible", shortLabel: "Faible", desc: "Rapide avec vérification basique" },
  { value: "medium", label: "Moyen", shortLabel: "Moyen", desc: "Équilibre qualité / vitesse" },
  { value: "high", label: "Élevé", shortLabel: "Élevé", desc: "Raisonnement approfondi sur sujets complexes" },
];

export function isMandatoryReasoningModel(modelId?: string | null): boolean {
  const low = (modelId ?? "").trim().toLowerCase();
  if (!low) return false;
  return (
    low.includes("gemini-4") ||
    low.includes("gemini-helium") ||
    low.includes("gemini-3") ||
    low.includes("gemini-2.5-pro")
  );
}

export function getReasoningCapabilities(
  modelId?: string | null,
  modelObj?: Model | null,
  supportedParameters?: Iterable<string> | null,
): ReasoningCapabilities {
  const paramSet = new Set<string>(
    supportedParameters ?? modelObj?.supported_parameters ?? [],
  );
  const hasReasoningEffort = paramSet.has("reasoning_effort");
  const hasReasoning = paramSet.has("reasoning");
  const supported = Boolean(modelObj?.reasoning || hasReasoningEffort || hasReasoning);
  const paramField: "reasoning_effort" | "reasoning" =
    hasReasoningEffort || (!hasReasoning && (modelId ?? "").toLowerCase().includes("gemini"))
      ? "reasoning_effort"
      : "reasoning";
  return {
    supported,
    paramField,
    isMandatory: isMandatoryReasoningModel(modelId ?? modelObj?.id),
  };
}

export function readReasoningEffort(
  samplingParams?: SamplingParameters | null,
): ReasoningEffortLevel | null {
  const raw = samplingParams?.reasoning_effort ?? samplingParams?.reasoning;
  if (raw === "none" || raw === "minimal" || raw === "low" || raw === "medium" || raw === "high") {
    return raw;
  }
  return null;
}

export function applyReasoningEffort(
  samplingParams: SamplingParameters | null | undefined,
  nextEffort: ReasoningEffortLevel | null,
  paramField: "reasoning_effort" | "reasoning",
): SamplingParameters | null {
  const next: Record<string, unknown> = { ...(samplingParams || {}) };
  delete next.reasoning;
  delete next.reasoning_effort;
  if (nextEffort !== null) {
    next[paramField] = nextEffort;
  }
  const hasAny = Object.values(next).some(
    v => v !== null && v !== undefined && v !== "",
  );
  return hasAny ? (next as SamplingParameters) : null;
}

export function formatReasoningEffortLabel(
  effort: ReasoningEffortLevel | null,
  short = false,
): string {
  const found = ALL_EFFORT_OPTIONS.find(opt => opt.value === effort);
  if (!found) return "Auto";
  return short ? found.shortLabel : found.label;
}

function getVisibleOptions(isMandatory: boolean): EffortOption[] {
  return isMandatory
    ? ALL_EFFORT_OPTIONS.filter(opt => opt.value !== "none")
    : ALL_EFFORT_OPTIONS;
}

type ReasoningEffortPillsProps = {
  effort: ReasoningEffortLevel | null;
  inheritedEffort?: ReasoningEffortLevel | null;
  isMandatory?: boolean;
  disabled?: boolean;
  variant?: "panel" | "sidebar";
  onChange: (nextEffort: ReasoningEffortLevel | null) => void;
};

export function ReasoningEffortPills({
  effort,
  inheritedEffort = null,
  isMandatory = false,
  disabled = false,
  variant = "panel",
  onChange,
}: ReasoningEffortPillsProps) {
  const options = getVisibleOptions(isMandatory);
  const effectiveDisplay = effort ?? inheritedEffort;

  if (variant === "sidebar") {
    return (
      <div className={styles.sidebarBlock}>
        <div className={styles.sidebarHeader}>
          <span className={styles.sidebarHeaderTitle}>
            <Brain size={11} className={styles.titleIcon} />
            <span>Effort réflexion</span>
          </span>
          <span>{formatReasoningEffortLabel(effectiveDisplay, true)}</span>
        </div>
        <div className={styles.sidebarChips} role="group" aria-label="Effort de raisonnement">
          {options.map(opt => {
            const isSelected = effort === opt.value;
            return (
              <button
                key={opt.value ?? "auto"}
                type="button"
                disabled={disabled}
                onClick={() => onChange(opt.value)}
                title={opt.desc}
                aria-pressed={isSelected}
                className={`${styles.sidebarChip} ${isSelected ? styles.sidebarChipActive : ""}`}
              >
                {opt.shortLabel}
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className={styles.section}>
      <div className={styles.header}>
        <span className={styles.titleRow}>
          <Brain size={14} className={styles.titleIcon} />
          <span>Effort de raisonnement</span>
          {effort !== null ? (
            <span className={styles.badge}>{formatReasoningEffortLabel(effort)}</span>
          ) : inheritedEffort !== null ? (
            <span className={styles.badgeMuted}>
              Hérité · {formatReasoningEffortLabel(inheritedEffort)}
            </span>
          ) : (
            <span className={styles.badgeMuted}>Auto (Modèle)</span>
          )}
        </span>
      </div>
      <div className={styles.pills} role="group" aria-label="Effort de raisonnement">
        {options.map(opt => {
          const isSelected = effort === opt.value;
          return (
            <button
              key={opt.value ?? "auto"}
              type="button"
              disabled={disabled}
              onClick={() => onChange(opt.value)}
              title={opt.desc}
              aria-pressed={isSelected}
              className={`${styles.pill} ${isSelected ? styles.pillActive : ""}`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
      <p className={styles.hint}>
        Dose la profondeur de réflexion interne du modèle avant de répondre (plus rapide à faible effort, plus approfondi à effort élevé).
      </p>
    </div>
  );
}

type TopbarReasoningControlProps = {
  effort: ReasoningEffortLevel | null;
  inheritedEffort?: ReasoningEffortLevel | null;
  isMandatory?: boolean;
  disabled?: boolean;
  onChange: (nextEffort: ReasoningEffortLevel | null) => void;
};

export function TopbarReasoningControl({
  effort,
  inheritedEffort = null,
  isMandatory = false,
  disabled = false,
  onChange,
}: TopbarReasoningControlProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      const { code } = event;
      if (code === "Escape") {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const options = getVisibleOptions(isMandatory);
  const effectiveEffort = effort ?? inheritedEffort;
  const isActive = effectiveEffort !== null;
  const label = isActive
    ? `Réflexion · ${formatReasoningEffortLabel(effectiveEffort, true)}`
    : "Réflexion";

  return (
    <div className={styles.topbarWrap} ref={wrapRef}>
      <button
        type="button"
        disabled={disabled}
        className={`${styles.topbarBtn} ${isActive || open ? styles.topbarBtnActive : ""}`}
        onClick={() => setOpen(prev => !prev)}
        aria-haspopup="menu"
        aria-expanded={open}
        title="Régler l'effort de raisonnement du modèle de réflexion pour ce tchat"
      >
        <Brain size={15} />
        <span className={styles.topbarBtnLabel}>{label}</span>
        <ChevronDown size={12} />
      </button>

      {open && (
        <div className={styles.dropdown} role="menu" aria-label="Effort de raisonnement">
          <div className={styles.dropdownTitle}>Effort de raisonnement</div>
          {options.map(opt => {
            const isSelected = effort === opt.value;
            return (
              <button
                key={opt.value ?? "auto"}
                type="button"
                role="menuitemradio"
                aria-checked={isSelected}
                disabled={disabled}
                className={`${styles.dropdownItem} ${isSelected ? styles.dropdownItemActive : ""}`}
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
              >
                <span className={styles.dropdownItemText}>
                  <span className={styles.dropdownItemLabel}>{opt.label}</span>
                  <span className={styles.dropdownItemDesc}>{opt.desc}</span>
                </span>
                {isSelected && <Check size={14} />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
