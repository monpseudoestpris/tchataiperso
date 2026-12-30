"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Sparkles } from "lucide-react";
import {
  AI_REASONING_EFFORT_OPTIONS,
  GOOGLE_TIER_MODEL_OPTIONS,
  STANDARD_GOOGLE_MODEL,
  installAiTierFetchBridge,
  readAiTier,
  selectAiGoogleModel,
  selectAiReasoningEffort,
  shortGoogleModelLabel,
  shortReasoningEffortLabel,
  subscribeAiTier,
  toggleAiPremium,
  type AiReasoningEffort,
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

interface MenuCoords {
  top: number;
  left: number;
}

const MENU_WIDTH = 264;
const MENU_EDGE_MARGIN = 12;

export function AiPremiumToggle({
  scope,
  compact = false,
  className,
  onModelChange,
}: AiPremiumToggleProps) {
  const [state, setState] = useState<AiTierState>(() => readAiTier(scope));
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuCoords, setMenuCoords] = useState<MenuCoords | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    installAiTierFetchBridge();
    const sync = () => setState(readAiTier(scope));
    sync();
    return subscribeAiTier(sync);
  }, [scope]);

  const computeMenuPosition = useCallback((): MenuCoords | null => {
    if (!rootRef.current || typeof window === "undefined") return null;
    const rect = rootRef.current.getBoundingClientRect();
    const desiredLeft = rect.right - MENU_WIDTH;
    const maxLeft = Math.max(MENU_EDGE_MARGIN, window.innerWidth - MENU_WIDTH - MENU_EDGE_MARGIN);
    const clampedLeft = Math.min(Math.max(MENU_EDGE_MARGIN, desiredLeft), maxLeft);
    const top = Math.min(rect.bottom + 6, Math.max(MENU_EDGE_MARGIN, window.innerHeight - 280));
    return { top, left: clampedLeft };
  }, []);

  const updateMenuPosition = useCallback(() => {
    const coords = computeMenuPosition();
    if (coords) setMenuCoords(coords);
  }, [computeMenuPosition]);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (ev: MouseEvent) => {
      const target = ev.target as Node;
      if (rootRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return;
      }
      setMenuOpen(false);
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        setMenuOpen(false);
      }
    };
    const onViewportChange = () => updateMenuPosition();

    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onViewportChange);
    window.addEventListener("scroll", onViewportChange, true);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onViewportChange);
      window.removeEventListener("scroll", onViewportChange, true);
    };
  }, [menuOpen, updateMenuPosition]);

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

  const handleSelectEffort = (effort: AiReasoningEffort) => {
    const next = selectAiReasoningEffort(scope, effort);
    setState(next);
  };

  const effortSuffix = state.effort !== "auto" ? ` · ${shortReasoningEffortLabel(state.effort)}` : "";
  const activeLabel = state.premium
    ? `IA+ · ${shortGoogleModelLabel(state.model)}${effortSuffix}`
    : state.effort !== "auto"
      ? `IA+ · ${shortReasoningEffortLabel(state.effort)}`
      : "IA+";

  const tooltip = state.premium
    ? `Mode Premium actif (${shortGoogleModelLabel(state.model)}${effortSuffix}). Cliquer pour revenir sur Gemini 3.8 Flash (éco).`
    : `Mode économique actif (Gemini 3.8 Flash${effortSuffix}). Cliquer pour activer IA+ (Gemini 4 Neon) ou régler modèle & réflexion via ▾.`;

  const menuPortal =
    menuOpen && menuCoords && typeof document !== "undefined"
      ? createPortal(
          <div
            ref={menuRef}
            className={styles.menu}
            style={{ top: `${menuCoords.top}px`, left: `${menuCoords.left}px` }}
            role="menu"
            aria-label="Modèles Google"
          >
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
            <div className={styles.effortSection} role="group" aria-label="Niveau de réflexion">
              <div className={styles.effortHeader}>
                <span>Réflexion (Thinking)</span>
                <span className={styles.effortCurrent}>
                  {shortReasoningEffortLabel(state.effort)}
                </span>
              </div>
              <div className={styles.effortPills}>
                {AI_REASONING_EFFORT_OPTIONS.map((opt) => {
                  const selected = state.effort === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      className={`${styles.effortPill} ${selected ? styles.effortPillSelected : ""}`}
                      aria-pressed={selected}
                      title={opt.label}
                      onClick={() => handleSelectEffort(opt.value)}
                    >
                      {opt.shortLabel}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>,
          document.body,
        )
      : null;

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
        <Sparkles size={compact ? 15 : 16} className={styles.icon} aria-hidden="true" />
        <span className={styles.label}>{activeLabel}</span>
      </button>
      <button
        type="button"
        className={styles.chevronBtn}
        onClick={() => {
          if (menuOpen) {
            setMenuOpen(false);
          } else {
            setMenuCoords(computeMenuPosition());
            setMenuOpen(true);
          }
        }}
        aria-expanded={menuOpen}
        aria-haspopup="menu"
        aria-label="Choisir le modèle Google pour ce module"
        title="Choisir un autre modèle Google pour ce module"
      >
        <ChevronDown size={15} aria-hidden="true" />
      </button>
      {menuPortal}
    </div>
  );
}
