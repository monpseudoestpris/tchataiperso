"use client";

import { useEffect } from "react";
import { Wifi, WifiOff } from "lucide-react";
import { useOfflineMode } from "@/lib/offline-mode";
import styles from "./offline-mode-toggle.module.css";

const GOOGLE_FONTS_HREF =
  "https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,500;9..144,600;9..144,700&family=Instrument+Serif:ital@0;1&family=JetBrains+Mono:wght@400;500&family=Lora:ital,wght@0,500;0,600;0,700;1,400&family=Plus+Jakarta+Sans:wght@400;500;600;700&family=Space+Grotesk:wght@500;600;700&display=swap";

export interface OfflineModeToggleProps {
  variant?: "topbar" | "compact" | "icon";
  className?: string;
}

/**
 * Interrupteur global « Mode Hors-Ligne » actionné explicitement par l'utilisateur.
 * Synchronise instantanément le Tchat, tous les Studios ouverts et le backend local.
 */
export function OfflineModeToggle({ variant = "topbar", className = "" }: OfflineModeToggleProps) {
  const { isOffline, isUpdating, toggleOfflineMode } = useOfflineMode();

  const title = isOffline
    ? "Mode Hors-Ligne actif (base locale uniquement, IA désactivée) — cliquer pour repasser en ligne"
    : "Passer toute l'application en Mode Hors-Ligne (lecture/révision locale, IA désactivée)";

  const cls = [
    styles.toggleBtn,
    isOffline ? styles.isOffline : "",
    variant === "compact" ? styles.compact : "",
    variant === "icon" ? styles.iconOnly : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <button
      type="button"
      className={cls}
      onClick={() => void toggleOfflineMode()}
      disabled={isUpdating}
      aria-pressed={isOffline}
      aria-label={isOffline ? "Désactiver le Mode Hors-Ligne" : "Activer le Mode Hors-Ligne"}
      title={title}
      data-offline-toggle="true"
      data-offline-active={isOffline ? "true" : "false"}
    >
      {isOffline ? <WifiOff size={14} aria-hidden="true" /> : <Wifi size={14} aria-hidden="true" />}
      {variant !== "icon" && (
        <>
          <span className={`${styles.dot} ${isOffline ? styles.dotOffline : ""}`} aria-hidden="true" />
          <span className={variant === "topbar" ? styles.hideLabelMobile : ""}>
            {isOffline ? "Hors-Ligne" : "En ligne"}
          </span>
        </>
      )}
    </button>
  );
}

/**
 * Charge les polices Google Fonts de façon 100 % asynchrone et non-bloquante
 * uniquement lorsque l'application n'est PAS en Mode Hors-Ligne.
 */
export function OnlineFontsLoader() {
  const { isOffline } = useOfflineMode();

  useEffect(() => {
    if (typeof document === "undefined") return;
    const linkId = "clair-online-google-fonts";
    const existing = document.getElementById(linkId);
    if (isOffline) {
      if (existing) existing.remove();
      return;
    }
    if (!existing) {
      const link = document.createElement("link");
      link.id = linkId;
      link.rel = "stylesheet";
      link.href = GOOGLE_FONTS_HREF;
      document.head.appendChild(link);
    }
  }, [isOffline]);

  return null;
}
