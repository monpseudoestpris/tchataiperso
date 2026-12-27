"use client";

import {
  Blend,
  BookOpen,
  Box,
  Check,
  Copy,
  Droplets,
  ExternalLink,
  Layers,
  Lightbulb,
  Palette,
  Sparkles,
  SunMedium,
  X,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  MINIATURE_COLOR_PRESETS,
  MINIATURE_PAINTS,
  type HueShiftAmbianceId,
} from "@/lib/miniature-paint-catalog";
import { normalizeHex } from "@/lib/miniature-paint-color";
import { MINIATURE_PAINT_GUIDES } from "@/lib/miniature-paint-guides";
import { safeGetStorageItem, safeSetStorageItem } from "@/lib/safe-storage";
import { MiniaturePaintEffectsTab } from "./miniature-paint-effects-tab";
import { MiniaturePaintGradientsTab } from "./miniature-paint-gradients-tab";
import { MiniaturePaintHelpModal } from "./miniature-paint-help-modal";
import { MiniaturePaintHueShiftTab } from "./miniature-paint-hueshift-tab";
import { MiniaturePaintMixerTab } from "./miniature-paint-mixer-tab";
import { MiniaturePaintShadesTab } from "./miniature-paint-shades-tab";
import { MiniaturePaintTipsTab } from "./miniature-paint-tips-tab";
import { MiniaturePaintVolumesTab } from "./miniature-paint-volumes-tab";
import { MiniaturePaintWheelTab } from "./miniature-paint-wheel-tab";
import {
  StudioFullscreenButton,
  useModalEscape,
  useStudioFullscreen,
} from "./studio-modal-controls";
import styles from "./miniature-paint-modal.module.css";

export type MiniaturePaintTabId =
  | "wheel"
  | "volumes"
  | "effects"
  | "gradients"
  | "shades"
  | "mixer"
  | "hueshift"
  | "tips";

export interface MiniaturePaintModalProps {
  isOpen: boolean;
  onClose: () => void;
  standalone?: boolean;
  initialTab?: MiniaturePaintTabId | null;
}

const OWNED_STORAGE_KEY = "clair_miniature_owned_paints_v1";
const ACTIVE_HEX_STORAGE_KEY = "clair_miniature_active_hex_v1";

const TABS: ReadonlyArray<{
  id: MiniaturePaintTabId;
  label: string;
  icon: typeof Palette;
}> = [
  { id: "wheel", label: "Roue & Harmonies", icon: Palette },
  { id: "volumes", label: "Volumes 3D", icon: Box },
  { id: "effects", label: "NMM · Métaux", icon: Sparkles },
  { id: "gradients", label: "Dégradés A → B", icon: Blend },
  { id: "shades", label: "Teintes & Mélanges", icon: Layers },
  { id: "mixer", label: "Mélanges & Couvrance", icon: Droplets },
  { id: "hueshift", label: "Décalage de teinte", icon: SunMedium },
  { id: "tips", label: "Astuces de Pro", icon: Lightbulb },
];

function loadInitialOwnedIds(): string[] {
  const raw = safeGetStorageItem(OWNED_STORAGE_KEY);
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        const validIds = new Set(MINIATURE_PAINTS.map((p) => p.id));
        const filtered = parsed.filter(
          (id): id is string => typeof id === "string" && validIds.has(id),
        );
        if (filtered.length > 0) return filtered;
      }
    } catch {
      // Fallback catalogue par défaut
    }
  }
  return MINIATURE_PAINTS.filter((p) => p.defaultOwned).map((p) => p.id);
}

export function MiniaturePaintModal({
  isOpen,
  onClose,
  standalone = false,
  initialTab = null,
}: MiniaturePaintModalProps) {
  const [activeTab, setActiveTab] = useState<MiniaturePaintTabId>(
    initialTab ?? "wheel",
  );
  const [activeHex, setActiveHex] = useState<string>(() =>
    normalizeHex(safeGetStorageItem(ACTIVE_HEX_STORAGE_KEY) ?? "#2855A8"),
  );
  const [ambianceId, setAmbianceId] =
    useState<HueShiftAmbianceId>("warm_zenithal");
  const [volumesThemeId, setVolumesThemeId] = useState<string>("scheme_603010");
  const [ownedPaintIds, setOwnedPaintIds] = useState<string[]>(loadInitialOwnedIds);
  const [copiedHex, setCopiedHex] = useState<boolean>(false);
  const [helpGuideTab, setHelpGuideTab] = useState<MiniaturePaintTabId | null>(null);

  const { isFullscreen, toggleFullscreen, backdropFsAttr, modalFsAttr } =
    useStudioFullscreen(standalone);

  useModalEscape(isOpen && !standalone && helpGuideTab === null, onClose);

  useEffect(() => {
    safeSetStorageItem(ACTIVE_HEX_STORAGE_KEY, activeHex);
  }, [activeHex]);

  useEffect(() => {
    safeSetStorageItem(OWNED_STORAGE_KEY, JSON.stringify(ownedPaintIds));
  }, [ownedPaintIds]);

  const handleChangeHex = useCallback((hex: string) => {
    setActiveHex(normalizeHex(hex));
    setVolumesThemeId((prev) =>
      prev === "active_mono" || prev === "scheme_603010" ? prev : "scheme_603010",
    );
  }, []);

  const handleToggleOwned = useCallback((paintId: string) => {
    setOwnedPaintIds((prev) =>
      prev.includes(paintId)
        ? prev.filter((id) => id !== paintId)
        : [...prev, paintId],
    );
  }, []);

  const handleCopyHex = useCallback(() => {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(activeHex);
    }
    setCopiedHex(true);
    window.setTimeout(() => setCopiedHex(false), 1400);
  }, [activeHex]);

  if (!isOpen) return null;

  const activeGuide = MINIATURE_PAINT_GUIDES[activeTab];

  const content = (
    <div
      className={`${styles.modal} ${standalone ? styles.standaloneModal : ""}`}
      data-fullscreen={modalFsAttr}
      role={standalone ? undefined : "dialog"}
      aria-modal={standalone ? undefined : true}
      aria-label="Atelier Peinture Figurines"
      onClick={(e) => e.stopPropagation()}
    >
      {/* En-tête + Couleur active persistante */}
      <header className={styles.header}>
        <div className={styles.brandGroup}>
          <span className={styles.brandBadge}>
            <Palette size={19} />
          </span>
          <div className={styles.titleBlock}>
            <h2 className={styles.title}>Atelier Peinture Figurines</h2>
            <p className={styles.subtitle}>
              Roue RYB · Modèles 3D · NMM · Dégradés · Kubelka-Munk · Hue Shifting · 100 % hors-ligne
            </p>
          </div>
        </div>

        <div className={styles.headerControls}>
          <div className={styles.activeColorPill} title="Couleur active partagée dans tout l'atelier">
            <label className={styles.colorInputWrap} style={{ background: activeHex }}>
              <input
                type="color"
                className={styles.nativeColorInput}
                value={activeHex}
                aria-label="Choisir la couleur active"
                onChange={(e) => handleChangeHex(e.target.value)}
              />
            </label>
            <span className={styles.activeHexText}>{activeHex}</span>
            <button
              type="button"
              className={styles.copyTinyBtn}
              onClick={handleCopyHex}
              title="Copier le code hexadécimal"
              aria-label="Copier le code hexadécimal"
            >
              {copiedHex ? <Check size={13} /> : <Copy size={13} />}
            </button>
          </div>

          {!standalone && (
            <>
              <StudioFullscreenButton
                isFullscreen={isFullscreen}
                onToggle={toggleFullscreen}
                className={styles.iconBtn}
              />
              <button
                type="button"
                className={styles.iconBtn}
                onClick={onClose}
                title="Fermer (Échap)"
                aria-label="Fermer l'atelier"
              >
                <X size={16} />
              </button>
            </>
          )}
        </div>
      </header>

      {/* Navigation 6 onglets */}
      <nav className={styles.tabStrip} role="tablist" aria-label="Modules de l'atelier">
        {TABS.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={activeTab === t.id}
              className={styles.tabBtn}
              data-active={activeTab === t.id}
              onClick={() => setActiveTab(t.id)}
            >
              <Icon size={15} />
              <span>{t.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Barre rapide de teintes figurines */}
      <div className={styles.presetBar} aria-label="Teintes figurines rapides">
        <span className={styles.presetLabel}>Teintes rapides</span>
        {MINIATURE_COLOR_PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            className={styles.presetChip}
            data-active={activeHex.toUpperCase() === p.hex.toUpperCase()}
            onClick={() => handleChangeHex(p.hex)}
            title={`${p.name} (${p.usage})`}
          >
            <span className={styles.presetDot} style={{ background: p.hex }} />
            <span>{p.name}</span>
          </button>
        ))}
      </div>

      {/* Bandeau d'aide & théorie HTML contextuel au sous-onglet actif */}
      <div className={styles.subtabHelpBar}>
        <div className={styles.subtabHelpText}>
          <BookOpen size={14} style={{ color: "var(--accent-primary)", flexShrink: 0 }} />
          <span>
            <strong>{activeGuide.shortLabel} :</strong> {activeGuide.shortDesc}
          </span>
        </div>
        <div className={styles.subtabHelpActions}>
          <button
            type="button"
            className={`${styles.actionBtn} ${styles.actionBtnPrimary}`}
            onClick={() => setHelpGuideTab(activeTab)}
          >
            <BookOpen size={13} />
            Aide &amp; Théorie (HTML)
          </button>
          <a
            href={activeGuide.src}
            target="_blank"
            rel="noopener noreferrer"
            className={styles.iconBtn}
            title={`Ouvrir le guide HTML « ${activeGuide.shortLabel} » dans un nouvel onglet`}
            aria-label={`Ouvrir le guide HTML ${activeGuide.shortLabel} dans un nouvel onglet`}
          >
            <ExternalLink size={14} />
          </a>
        </div>
      </div>

      {/* Corps actif */}
      <main className={styles.body}>
        {activeTab === "wheel" && (
          <MiniaturePaintWheelTab
            activeHex={activeHex}
            onChangeHex={handleChangeHex}
            onSendToVolumes={(hex) => {
              handleChangeHex(hex);
              setActiveTab("volumes");
            }}
            onSendToHueShift={(hex) => {
              handleChangeHex(hex);
              setActiveTab("hueshift");
            }}
            onSendToMixer={(hex) => {
              handleChangeHex(hex);
              setActiveTab("mixer");
            }}
          />
        )}

        {activeTab === "volumes" && (
          <MiniaturePaintVolumesTab
            activeHex={activeHex}
            ambianceId={ambianceId}
            themeId={volumesThemeId}
            onChangeTheme={setVolumesThemeId}
            onChangeAmbiance={setAmbianceId}
          />
        )}

        {activeTab === "effects" && (
          <MiniaturePaintEffectsTab />
        )}

        {activeTab === "gradients" && (
          <MiniaturePaintGradientsTab
            activeHex={activeHex}
            onUseColor={handleChangeHex}
          />
        )}

        {activeTab === "shades" && (
          <MiniaturePaintShadesTab
            activeHex={activeHex}
            ownedPaintIds={ownedPaintIds}
            onUseColor={handleChangeHex}
            onSendToMixer={(hex) => {
              handleChangeHex(hex);
              setActiveTab("mixer");
            }}
          />
        )}

        {activeTab === "mixer" && (
          <MiniaturePaintMixerTab
            activeHex={activeHex}
            ownedPaintIds={ownedPaintIds}
            onToggleOwned={handleToggleOwned}
            onSetOwnedPreset={setOwnedPaintIds}
            onUseColor={handleChangeHex}
          />
        )}

        {activeTab === "hueshift" && (
          <MiniaturePaintHueShiftTab
            activeHex={activeHex}
            ambianceId={ambianceId}
            onChangeAmbiance={setAmbianceId}
            onUseColor={handleChangeHex}
            onPreviewIn3D={(amb) => {
              setAmbianceId(amb);
              setActiveTab("volumes");
            }}
          />
        )}

        {activeTab === "tips" && (
          <MiniaturePaintTipsTab
            onOpenTab={(tabId) => setActiveTab(tabId)}
          />
        )}
      </main>

      {helpGuideTab && (
        <MiniaturePaintHelpModal
          initialTab={helpGuideTab}
          onClose={() => setHelpGuideTab(null)}
        />
      )}
    </div>
  );

  if (standalone) {
    return <div className={styles.standaloneRoot}>{content}</div>;
  }

  return (
    <div
      className={styles.backdrop}
      data-fullscreen={backdropFsAttr}
      onClick={onClose}
    >
      {content}
    </div>
  );
}
