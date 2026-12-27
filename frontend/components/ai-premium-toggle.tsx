"use client";

import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Sparkles } from "lucide-react";
import {
  GOOGLE_TIER_MODEL_OPTIONS,
  STANDARD_GOOGLE_MODEL,
  installAiTierFetchBridge,
  readAiTier,
  selectAiGoogleModel,
  shortGoogleModelLabel,
  subscribeAiTier,
  toggleAiPremium,
  type AiTierScope,
  type AiTierState,
} from "@/lib/ai-tier-store";
import styles from "./ai-premium-toggle.module.css";

export function AiTierFetchBridge() {
  useEffect(() => {
    installAiTierFetchBridge();
  }, []);
  return null;
}

interface AiPremiumToggleProps {
  scope: AiTierScope;
  compact?: boolean;
  className?: string;
  onModelChange?: (modelId: string, premium: boolean) => void;
}

export function AiPremiumToggle({
  scope,
  compact = false,
  className,
  onModelChange,
}: AiPremiumToggleProps) {
  const [state, setState] = useState<AiTierState>(() => readAiTier(scope));
  const [menuOpen, setMenuOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    installAiTierFetchBridge();
    const sync = () => setState(readAiTier(scope));
    sync();
    return subscribeAiTier(sync);
  }, [scope]);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (ev: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(ev.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        setMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

  const handleToggle = () => {
    const next = toggleAiPremium(scope);
    setState(next);
    onModelChange?.(next.model, next.premium);
  };

  const handleSelectModel = (modelId: string) => {
    const next = selectAiGoogleModel(scope, modelId);
    setState(next);
    setMenuOpen(false);
    onModelChange?.(next.model, next.premium);
  };

  const activeLabel = state.premium
    ? `IA+ · ${shortGoogleModelLabel(state.model)}`
    : compact
      ? "IA+"
      : "IA+";

  const tooltip = state.premium
    ? `Mode Premium actif (${shortGoogleModelLabel(state.model)}). Cliquer pour revenir sur Gemini Helium (éco).`
    : "Mode économique actif (Gemini Helium). Cliquer pour activer IA+ (Gemini 4 Neon) ou choisir un modèle Google via ▾.";

  return (
    <div
      ref={rootRef}
      className={`${styles.root} ${state.premium ? styles.active : ""} ${compact ? styles.compact : ""} ${className ?? ""}`}
    >
      <button
        type="button"
        className={styles.mainBtn}
        onClick={handleToggle}
        aria-pressed={state.premium}
        title={tooltip}
      >
        <Sparkles size={compact ? 12 : 13} className={styles.icon} aria-hidden="true" />
        <span className={styles.label}>{activeLabel}</span>
      </button>
      <button
        type="button"
        className={styles.chevronBtn}
        onClick={() => setMenuOpen((prev) => !prev)}
        aria-expanded={menuOpen}
        aria-haspopup="menu"
        aria-label="Choisir le modèle Google pour ce module"
        title="Choisir un autre modèle Google pour ce module"
      >
        <ChevronDown size={12} aria-hidden="true" />
      </button>

      {menuOpen && (
        <div className={styles.menu} role="menu" aria-label="Modèles Google">
          <div className={styles.menuHeader}>
            <span>Modèle Google du module</span>
            <span className={styles.menuHint}>Session locale</span>
          </div>
          {GOOGLE_TIER_MODEL_OPTIONS.map((opt) => {
            const isSelected = state.model === opt.id;
            const isEco = opt.id === STANDARD_GOOGLE_MODEL;
            return (
              <button
                key={opt.id}
                type="button"
                role="menuitemradio"
                aria-checked={isSelected}
                className={`${styles.menuItem} ${isSelected ? styles.menuItemSelected : ""}`}
                onClick={() => handleSelectModel(opt.id)}
              >
                <span className={styles.menuItemCheck} aria-hidden="true">
                  {isSelected ? <Check size={13} /> : null}
                </span>
                <span className={styles.menuItemName}>{opt.name}</span>
                <span className={`${styles.menuItemBadge} ${isEco ? styles.badgeEco : ""}`}>
                  {opt.badge}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
