"use client";

import { Download, Lock } from "lucide-react";
import { useSyncExternalStore } from "react";
import { buildLanHttpsUrl } from "@/lib/jarvis-stream";
import styles from "./lan-https-switch-button.module.css";

function subscribeNoop(): () => void {
  return () => {};
}

export interface LanHttpsSwitchButtonProps {
  httpsPort?: number;
  variant?: "topbar" | "floating";
}

/**
 * Affiche automatiquement dans l'interface de base (topbar et écran de connexion)
 * un bouton 1-clic vers `https://<IP-LAN>:3443` + téléchargement du certificat CA
 * uniquement lorsque l'application est ouverte en HTTP non sécurisé sur le réseau local.
 */
export function LanHttpsSwitchButton({
  httpsPort = 3443,
  variant = "topbar",
}: LanHttpsSwitchButtonProps) {
  const targetHttpsUrl = useSyncExternalStore(
    subscribeNoop,
    () => buildLanHttpsUrl(httpsPort),
    () => null,
  );

  if (!targetHttpsUrl) return null;

  const cleanPort = Number.isFinite(httpsPort) && httpsPort > 0 ? Math.trunc(httpsPort) : 3443;

  return (
    <div
      className={variant === "floating" ? styles.floatingWrap : styles.topbarWrap}
      role="region"
      aria-label="Basculer vers la version HTTPS sécurisée"
    >
      <a
        href={targetHttpsUrl}
        className={styles.httpsSwitchLink}
        title={`Ouvrir ${targetHttpsUrl} pour activer le microphone et le Mode Jarvis sur cet appareil`}
      >
        <Lock size={13} />
        <span className={styles.labelFull}>Passer en HTTPS (:{cleanPort})</span>
        <span className={styles.labelCompact}>HTTPS :{cleanPort}</span>
      </a>
      <a
        href="/api/system/lan-ca.crt"
        download="clair-lan-ca.crt"
        className={styles.caDownloadLink}
        title="Télécharger le certificat public local (clair-lan-ca.crt) pour ne plus avoir d'alerte sur mobile ou navigateur"
        aria-label="Télécharger le certificat local clair-lan-ca.crt"
      >
        <Download size={13} />
        <span className={styles.caLabel}>CA</span>
      </a>
    </div>
  );
}
