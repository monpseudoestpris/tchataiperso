"use client";

import { Download, Lock } from "lucide-react";
import { useSyncExternalStore } from "react";
import styles from "./lan-https-switch-button.module.css";

function subscribeNoop(): () => void {
  return () => {};
}

function resolveHttpsSwitchUrl(httpsPort: number): string | null {
  if (typeof window === "undefined") return null;
  if (window.location.protocol === "https:") return null;
  const cleanPort = Number.isFinite(httpsPort) && httpsPort > 0 ? Math.trunc(httpsPort) : 3443;
  const host = window.location.hostname || "localhost";
  const path = `${window.location.pathname || "/"}${window.location.search || ""}`;
  return `https://${host}:${cleanPort}${path}`;
}

export interface LanHttpsSwitchButtonProps {
  httpsPort?: number;
  variant?: "topbar" | "floating";
}

/**
 * Affiche un bouton clair 1-clic vers `https://<host>:3443<path>` (+ téléchargement du certificat CA)
 * dès que l'application est consultée en HTTP (localhost, 127.0.0.1 ou IP LAN).
 * Se masque automatiquement une fois en HTTPS.
 */
export function LanHttpsSwitchButton({
  httpsPort = 3443,
  variant = "topbar",
}: LanHttpsSwitchButtonProps) {
  const cleanPort = Number.isFinite(httpsPort) && httpsPort > 0 ? Math.trunc(httpsPort) : 3443;
  const targetHttpsUrl = useSyncExternalStore(
    subscribeNoop,
    () => resolveHttpsSwitchUrl(cleanPort),
    () => null,
  );

  if (!targetHttpsUrl) return null;

  return (
    <div
      className={variant === "floating" ? styles.floatingWrap : styles.topbarWrap}
      role="region"
      aria-label="Basculer vers la version HTTPS sécurisée"
    >
      <a
        href={targetHttpsUrl}
        className={styles.httpsSwitchLink}
        title={`Ouvrir ${targetHttpsUrl} en HTTPS sécurisé (port ${cleanPort})`}
      >
        <Lock size={13} aria-hidden="true" />
        <span className={styles.labelFull}>HTTPS :{cleanPort}</span>
        <span className={styles.labelCompact}>:{cleanPort}</span>
      </a>
      <a
        href="/api/system/lan-ca.crt"
        download="clair-lan-ca.crt"
        className={styles.caDownloadLink}
        title="Télécharger le certificat public local (clair-lan-ca.crt) pour ne plus avoir d'alerte navigateur"
        aria-label="Télécharger le certificat local clair-lan-ca.crt"
      >
        <Download size={13} aria-hidden="true" />
        <span className={styles.caLabel}>CA</span>
      </a>
    </div>
  );
}
