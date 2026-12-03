"use client";

import { useMemo } from "react";
import type { Model } from "@/lib/api";
import {
  resolveStartupDefaultModel,
  selectQuickGoogleModels,
  useDefaultModelPreference,
} from "@/lib/model-favorites";
import styles from "./google-quick-models-bar.module.css";

export function GoogleQuickModelsBar({
  models,
  currentModel,
  serverDefaultModel,
  disabled = false,
  onSelectModel,
}: {
  models: Model[];
  currentModel: string;
  serverDefaultModel?: string;
  disabled?: boolean;
  onSelectModel: (modelId: string) => void;
}) {
  const { savedDefaultModel } = useDefaultModelPreference();
  const quickModels = useMemo(() => selectQuickGoogleModels(models), [models]);
  const defaultModelId = useMemo(
    () => resolveStartupDefaultModel(models, serverDefaultModel, savedDefaultModel),
    [models, serverDefaultModel, savedDefaultModel],
  );

  if (quickModels.length === 0) return null;

  return (
    <div
      className={styles.quickBar}
      role="group"
      aria-label="Accès rapide modèles Google Gemini"
    >
      {quickModels.map((item) => {
        const isActive = item.id === currentModel;
        const isDefault = item.id === defaultModelId;
        return (
          <button
            key={item.id}
            type="button"
            disabled={disabled}
            aria-pressed={isActive}
            className={`${styles.pill} ${isActive ? styles.pillActive : ""}`}
            onClick={() => onSelectModel(item.id)}
            title={`${item.fullName}${isDefault ? " · Modèle par défaut" : ""}`}
          >
            {isDefault && <span className={styles.defaultDot} aria-hidden="true" />}
            <span>{item.shortLabel}</span>
          </button>
        );
      })}
    </div>
  );
}
