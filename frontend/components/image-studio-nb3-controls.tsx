"use client";

import { useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Download,
  Eye,
  EyeOff,
  Globe,
  Layers,
  Plus,
  Sparkles,
  X,
} from "lucide-react";
import type {
  GeneratedImage,
  Nb3BackgroundMode,
  Nb3ImageSize,
  Nb3ThinkingLevel,
} from "@/lib/api";
import styles from "./image-studio-ext.module.css";

export function isNanoBanana3ModelId(modelId: string | null | undefined): boolean {
  const low = (modelId || "").trim().toLowerCase();
  return (
    low === "google/gemini-nano-banana-3" ||
    low === "gemini-nano-banana-3" ||
    low.startsWith("google/gemini-nano-banana-3-")
  );
}

type ImageStudioNb3ControlsProps = {
  imageSize: Nb3ImageSize;
  onImageSizeChange: (next: Nb3ImageSize) => void;
  thinkingLevel: Nb3ThinkingLevel;
  onThinkingLevelChange: (next: Nb3ThinkingLevel) => void;
  backgroundMode: Nb3BackgroundMode;
  onBackgroundModeChange: (next: Nb3BackgroundMode) => void;
  groundingSearch: boolean;
  onGroundingSearchChange: (next: boolean) => void;
  hexColors: string[];
  onHexColorsChange: (next: string[]) => void;
  typographyFont: string;
  onTypographyFontChange: (next: string) => void;
  disabled?: boolean;
};

export function ImageStudioNb3Controls({
  imageSize,
  onImageSizeChange,
  thinkingLevel,
  onThinkingLevelChange,
  backgroundMode,
  onBackgroundModeChange,
  groundingSearch,
  onGroundingSearchChange,
  hexColors,
  onHexColorsChange,
  typographyFont,
  onTypographyFontChange,
  disabled = false,
}: ImageStudioNb3ControlsProps) {
  const [hexInput, setHexInput] = useState("#BB800C");

  function handleAddHex() {
    const cleaned = hexInput.trim().toUpperCase();
    if (!/^#[0-9A-F]{6}$/.test(cleaned)) return;
    if (hexColors.includes(cleaned) || hexColors.length >= 6) return;
    onHexColorsChange([...hexColors, cleaned]);
  }

  function handleRemoveHex(code: string) {
    onHexColorsChange(hexColors.filter((c) => c !== code));
  }

  return (
    <div className={styles.card}>
      <div className={styles.cardHeader}>
        <span className={styles.sectionTitle}>
          <Sparkles size={12} style={{ display: "inline", marginRight: 5, verticalAlign: "-1px" }} />
          Nano Banana 3 · Vertex AI (global)
        </span>
        <span className={styles.pillAccent}>1K → 8K</span>
      </div>

      <div className={styles.comicMetaRow}>
        <label className={styles.comicInlineField}>
          <span>Résolution</span>
          <select
            className={styles.selectCompact}
            value={imageSize}
            onChange={(e) => onImageSizeChange(e.target.value as Nb3ImageSize)}
            disabled={disabled}
          >
            <option value="1K">1K (rapide)</option>
            <option value="2K">2K (textes denses)</option>
            <option value="4K">4K (HD)</option>
            <option value="8K">8K (Ultra HD)</option>
          </select>
        </label>

        <label className={styles.comicInlineField}>
          <span>Réflexion (Thinking)</span>
          <select
            className={styles.selectCompact}
            value={thinkingLevel}
            onChange={(e) => onThinkingLevelChange(e.target.value as Nb3ThinkingLevel)}
            disabled={disabled}
          >
            <option value="MINIMAL">Minimal</option>
            <option value="MEDIUM">Medium (défaut)</option>
            <option value="HIGH">High (scènes complexes)</option>
          </select>
        </label>
      </div>

      <div className={styles.comicMetaRow}>
        <label className={styles.comicInlineField}>
          <span>Fond / Canal Alpha</span>
          <select
            className={styles.selectCompact}
            value={backgroundMode}
            onChange={(e) => onBackgroundModeChange(e.target.value as Nb3BackgroundMode)}
            disabled={disabled}
          >
            <option value="AUTO">Auto</option>
            <option value="OPAQUE">Opaque</option>
            <option value="TRANSPARENT">Transparent (PNG RGBA)</option>
          </select>
        </label>

        <label className={styles.comicInlineField}>
          <span>Police typographique</span>
          <input
            type="text"
            className={styles.inputCompact}
            value={typographyFont}
            onChange={(e) => onTypographyFontChange(e.target.value)}
            placeholder="ex. Phudu Black"
            maxLength={80}
            disabled={disabled}
          />
        </label>
      </div>

      <label className={styles.nb3CheckLabel}>
        <input
          type="checkbox"
          checked={groundingSearch}
          onChange={(e) => onGroundingSearchChange(e.target.checked)}
          disabled={disabled}
        />
        <Globe size={12} />
        <span>Ancrage Google Web &amp; Image Search (Grounding)</span>
      </label>

      {/* Codes couleurs Hex exacts */}
      <div className={styles.comicSubBlock}>
        <span className={styles.sectionTitle}>Couleurs Hex exactes (max 6)</span>
        <div className={styles.nb3HexRow}>
          <input
            type="color"
            value={/^#[0-9A-Fa-f]{6}$/.test(hexInput) ? hexInput : "#BB800C"}
            onChange={(e) => setHexInput(e.target.value.toUpperCase())}
            disabled={disabled}
            aria-label="Sélecteur de couleur Hex"
            style={{ width: 32, height: 28, padding: 0, border: "none", background: "transparent", cursor: "pointer" }}
          />
          <input
            type="text"
            className={styles.inputCompact}
            style={{ width: 96 }}
            value={hexInput}
            onChange={(e) => setHexInput(e.target.value.toUpperCase())}
            placeholder="#BB800C"
            maxLength={7}
            disabled={disabled}
          />
          <button
            type="button"
            className={styles.miniBtn}
            onClick={handleAddHex}
            disabled={disabled || hexColors.length >= 6 || !/^#[0-9A-Fa-f]{6}$/.test(hexInput.trim())}
          >
            <Plus size={11} />
            <span>Ajouter</span>
          </button>
        </div>
        {hexColors.length > 0 && (
          <div className={styles.nb3HexRow}>
            {hexColors.map((code) => (
              <span key={code} className={styles.nb3HexChip}>
                <span className={styles.nb3Swatch} style={{ backgroundColor: code }} />
                <span>{code}</span>
                <button
                  type="button"
                  onClick={() => handleRemoveHex(code)}
                  disabled={disabled}
                  aria-label={`Retirer la couleur ${code}`}
                  style={{ border: "none", background: "transparent", color: "inherit", cursor: "pointer", padding: 0 }}
                >
                  <X size={10} />
                </button>
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

type LayerInspectorProps = {
  layers: GeneratedImage[];
  hiddenIds: Record<string, boolean>;
  onToggleVisibility: (id: string) => void;
  onMoveLayer: (index: number, delta: -1 | 1) => void;
  onSelectLayer: (layer: GeneratedImage) => void;
  onClose: () => void;
};

export function ImageStudioLayerInspector({
  layers,
  hiddenIds,
  onToggleVisibility,
  onMoveLayer,
  onSelectLayer,
  onClose,
}: LayerInspectorProps) {
  if (layers.length === 0) return null;
  return (
    <div className={styles.card}>
      <div className={styles.cardHeader}>
        <span className={styles.sectionTitle}>
          <Layers size={12} style={{ display: "inline", marginRight: 5, verticalAlign: "-1px" }} />
          Inspecteur de calques RGBA ({layers.length})
        </span>
        <button type="button" className={styles.miniBtn} onClick={onClose} title="Fermer l'inspecteur de calques">
          <X size={11} />
          <span>Fermer</span>
        </button>
      </div>

      <div className={styles.nb3LayerList}>
        {layers.map((layer, idx) => {
          const isHidden = Boolean(hiddenIds[layer.id]);
          const label = idx === 0 ? "Fond (Calque 0)" : `Calque ${idx}`;
          return (
            <div key={layer.id} className={styles.nb3LayerRow}>
              <img src={layer.url} alt={label} className={styles.nb3LayerThumb} />
              <div className={styles.nb3LayerMeta}>
                <strong title={layer.prompt}>{label}</strong>
                <small>
                  z-index {idx + 1} · {layer.filename}
                </small>
              </div>
              <button
                type="button"
                className={styles.miniBtn}
                onClick={() => onToggleVisibility(layer.id)}
                title={isHidden ? "Afficher ce calque" : "Masquer ce calque"}
                aria-label={isHidden ? `Afficher ${label}` : `Masquer ${label}`}
              >
                {isHidden ? <EyeOff size={11} /> : <Eye size={11} />}
              </button>
              <button
                type="button"
                className={styles.miniBtn}
                onClick={() => onMoveLayer(idx, -1)}
                disabled={idx === 0}
                title="Reculer ce calque (derrière)"
                aria-label={`Reculer ${label}`}
              >
                <ArrowDown size={11} />
              </button>
              <button
                type="button"
                className={styles.miniBtn}
                onClick={() => onMoveLayer(idx, 1)}
                disabled={idx === layers.length - 1}
                title="Avancer ce calque (devant)"
                aria-label={`Avancer ${label}`}
              >
                <ArrowUp size={11} />
              </button>
              <button
                type="button"
                className={styles.miniBtn}
                onClick={() => onSelectLayer(layer)}
                title="Ouvrir ce calque seul"
              >
                <span>Ouvrir</span>
              </button>
              <a
                href={layer.download_url}
                download={layer.filename}
                className={styles.miniBtn}
                title="Télécharger ce calque PNG"
              >
                <Download size={11} />
              </a>
            </div>
          );
        })}
      </div>
    </div>
  );
}
