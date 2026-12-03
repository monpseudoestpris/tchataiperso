"use client";

import { Check, Image as ImageIcon, LoaderCircle, Sparkles, Trash2 } from "lucide-react";
import { useState } from "react";
import {
  errorMessage,
  generateComponentDesignBackground,
  generateDraftDesignBackground,
  type ComponentDesignConfig,
  type DesignBgPattern,
  type DesignCardStyle,
  type DesignHeroStyle,
} from "@/lib/api";
import {
  ComponentCustomLogo,
  DESIGN_FONT_SPECS,
  DESIGN_PATTERN_SPECS,
  DESIGN_PRESET_SPECS,
  resolveDesignConfig,
  THEMATIC_LOGO_PRESETS,
} from "./dynamic-component-theme";
import styles from "./dynamic-components-modal.module.css";

export function DynamicComponentDesignEditor({
  designConfig,
  componentId,
  onChange,
}: {
  designConfig?: ComponentDesignConfig | null;
  componentId?: string | null;
  onChange: (next: ComponentDesignConfig) => void;
}) {
  const dc = resolveDesignConfig(designConfig);
  const [generatingBg, setGeneratingBg] = useState(false);
  const [bgError, setBgError] = useState<string | null>(null);

  function patch(partial: Partial<ComponentDesignConfig>) {
    onChange({ ...dc, ...partial });
  }

  function applyPreset(presetId: (typeof DESIGN_PRESET_SPECS)[number]["id"]) {
    const spec = DESIGN_PRESET_SPECS.find((p) => p.id === presetId);
    if (!spec) return;
    const logoObj = THEMATIC_LOGO_PRESETS.find((l) => l.id === spec.logo_key);
    patch({
      preset_id: spec.id,
      accent_color: spec.accent_color,
      secondary_color: spec.secondary_color,
      font_pairing: spec.font_pairing,
      bg_pattern: spec.bg_pattern,
      card_style: spec.card_style,
      hero_style: dc.background_image_url ? "photo_backdrop" : spec.hero_style,
      custom_logo_svg: dc.custom_logo_svg || logoObj?.svg || "",
    });
  }

  async function handleGenerateBackground() {
    const prompt = dc.background_image_prompt.trim();
    if (!prompt) return;
    setGeneratingBg(true);
    setBgError(null);
    try {
      if (componentId) {
        const updated = await generateComponentDesignBackground(componentId, prompt);
        const nextBg = updated.manifest.design_config?.background_image_url || "";
        if (nextBg) {
          patch({ background_image_url: nextBg, hero_style: "photo_backdrop", hero_enabled: true });
        }
      } else {
        const res = await generateDraftDesignBackground(prompt);
        if (res.background_image_url) {
          patch({
            background_image_url: res.background_image_url,
            hero_style: "photo_backdrop",
            hero_enabled: true,
          });
        }
      }
    } catch (err) {
      setBgError(errorMessage(err));
    } finally {
      setGeneratingBg(false);
    }
  }

  return (
    <div className={styles.legoSection}>
      <div className={styles.legoSectionTitle}>
        <span>Direction Artistique & Identité de la Page</span>
        <span className={styles.pill}>Aperçu live à droite</span>
      </div>

      {/* 1. Presets d'ambiance */}
      <div>
        <label className={styles.fieldLabel}>Ambiance visuelle (presets complets)</label>
        <div className={styles.capToggleGrid}>
          {DESIGN_PRESET_SPECS.map((preset) => {
            const active = dc.preset_id === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                className={`${styles.capToggleBtn} ${active ? styles.capToggleActive : ""}`}
                onClick={() => applyPreset(preset.id)}
              >
                <span className={styles.brickCatalogCardTop}>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
                    <span
                      aria-hidden="true"
                      style={{
                        width: 14,
                        height: 14,
                        borderRadius: "50%",
                        background: preset.accent_color,
                        boxShadow: `0 0 0 2px ${preset.secondary_color}`,
                        flexShrink: 0,
                      }}
                    />
                    <span>{preset.label}</span>
                  </span>
                  {active && <Check size={14} />}
                </span>
                <span className={styles.brickCatalogHint}>{preset.hint}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 2. Logo SVG thématique */}
      <div className={styles.brickItemCard}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
          <span className={styles.fieldLabel} style={{ margin: 0 }}>
            Logo SVG thématique
          </span>
          {dc.custom_logo_svg && (
            <button
              type="button"
              className={styles.btn}
              style={{ minHeight: 28, padding: "3px 8px", fontSize: 11.5 }}
              onClick={() => patch({ custom_logo_svg: "" })}
            >
              <Trash2 size={12} />
              <span>Icône simple</span>
            </button>
          )}
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(112px, 1fr))", gap: 8 }}>
          {THEMATIC_LOGO_PRESETS.map((logo) => {
            const selected = dc.custom_logo_svg.trim() === logo.svg.trim();
            return (
              <button
                key={logo.id}
                type="button"
                className={`${styles.capToggleBtn} ${selected ? styles.capToggleActive : ""}`}
                style={{ alignItems: "center", textAlign: "center", padding: "10px 8px" }}
                onClick={() => patch({ custom_logo_svg: logo.svg })}
              >
                <ComponentCustomLogo svg={logo.svg} size={36} fallback={null} />
                <span style={{ fontSize: 11, fontWeight: 600 }}>{logo.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 3. Couleurs & Polices */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
        <div>
          <label className={styles.fieldLabel}>Couleur principale</label>
          <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <input
              type="color"
              value={/^#[0-9a-fA-F]{6}$/.test(dc.accent_color) ? dc.accent_color : "#15803d"}
              onChange={(ev) => patch({ accent_color: ev.target.value })}
              style={{ width: 38, height: 34, padding: 2, borderRadius: 8, border: "1px solid var(--border-subtle)", cursor: "pointer" }}
              aria-label="Choisir la couleur principale"
            />
            <input
              type="text"
              className={styles.input}
              value={dc.accent_color}
              placeholder="#15803d"
              onChange={(ev) => patch({ accent_color: ev.target.value })}
            />
          </div>
        </div>
        <div>
          <label className={styles.fieldLabel}>Couleur secondaire</label>
          <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <input
              type="color"
              value={/^#[0-9a-fA-F]{6}$/.test(dc.secondary_color) ? dc.secondary_color : "#d97706"}
              onChange={(ev) => patch({ secondary_color: ev.target.value })}
              style={{ width: 38, height: 34, padding: 2, borderRadius: 8, border: "1px solid var(--border-subtle)", cursor: "pointer" }}
              aria-label="Choisir la couleur secondaire"
            />
            <input
              type="text"
              className={styles.input}
              value={dc.secondary_color}
              placeholder="#d97706"
              onChange={(ev) => patch({ secondary_color: ev.target.value })}
            />
          </div>
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
        <div>
          <label className={styles.fieldLabel}>Typographie des titres</label>
          <select
            className={styles.select}
            value={dc.font_pairing}
            onChange={(ev) => patch({ font_pairing: ev.target.value as ComponentDesignConfig["font_pairing"] })}
          >
            {DESIGN_FONT_SPECS.map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className={styles.fieldLabel}>Motif de fond subtil</label>
          <select
            className={styles.select}
            value={dc.bg_pattern}
            onChange={(ev) => patch({ bg_pattern: ev.target.value as DesignBgPattern })}
          >
            {DESIGN_PATTERN_SPECS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
        <div>
          <label className={styles.fieldLabel}>Style des cartes</label>
          <select
            className={styles.select}
            value={dc.card_style}
            onChange={(ev) => patch({ card_style: ev.target.value as DesignCardStyle })}
          >
            <option value="soft_tinted">Teinté doux</option>
            <option value="elevated">Élévation éditoriale</option>
            <option value="bordered">Bordure nette</option>
            <option value="glass">Verre dépoli</option>
          </select>
        </div>
        <div>
          <label className={styles.fieldLabel}>Style de bannière Hero</label>
          <select
            className={styles.select}
            value={dc.hero_style}
            onChange={(ev) => patch({ hero_style: ev.target.value as DesignHeroStyle })}
          >
            <option value="photo_backdrop">Photo de fond IA</option>
            <option value="editorial">Éditorial classique</option>
            <option value="gradient_mesh">Dégradé lumineux</option>
            <option value="minimal">Minimaliste</option>
          </select>
        </div>
      </div>

      {/* 4. Bannière & Image de fond IA */}
      <div className={styles.brickItemCard}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <span className={styles.fieldLabel} style={{ margin: 0 }}>
            Bannière & Image de fond IA (16:9)
          </span>
          <button
            type="button"
            className={`${styles.btn} ${dc.hero_enabled ? styles.btnPrimary : ""}`}
            style={{ minHeight: 28, padding: "3px 9px", fontSize: 11.5 }}
            onClick={() => patch({ hero_enabled: !dc.hero_enabled })}
          >
            {dc.hero_enabled ? "Bannière active" : "Bannière masquée"}
          </button>
        </div>

        <div>
          <label className={styles.fieldLabel}>Badge d&apos;en-tête</label>
          <input
            type="text"
            className={styles.input}
            value={dc.hero_badge}
            placeholder="Ex: Nutrition & Menus · Sur-mesure"
            onChange={(ev) => patch({ hero_badge: ev.target.value })}
          />
        </div>

        <div>
          <label className={styles.fieldLabel}>Description de l&apos;image de fond IA</label>
          <textarea
            className={styles.textarea}
            style={{ minHeight: 68 }}
            value={dc.background_image_prompt}
            placeholder="Ex: Overhead minimal food photography of fresh organic salad greens and herbs on warm stone table, soft morning light, no text…"
            onChange={(ev) => patch({ background_image_prompt: ev.target.value })}
          />
        </div>

        {bgError && (
          <p style={{ margin: 0, fontSize: 12, color: "var(--status-danger)" }} role="alert">
            {bgError}
          </p>
        )}

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <button
            type="button"
            className={`${styles.btn} ${styles.btnPrimary}`}
            disabled={generatingBg || !dc.background_image_prompt.trim()}
            onClick={() => void handleGenerateBackground()}
          >
            {generatingBg ? (
              <LoaderCircle size={14} className={styles.spin} />
            ) : (
              <Sparkles size={14} />
            )}
            <span>
              {dc.background_image_url ? "Régénérer l'image de fond IA" : "Générer l'image de fond IA"}
            </span>
          </button>
          {dc.background_image_url && (
            <button
              type="button"
              className={styles.btn}
              onClick={() => patch({ background_image_url: "", hero_style: "editorial" })}
            >
              <ImageIcon size={13} />
              <span>Retirer l&apos;image</span>
            </button>
          )}
        </div>

        {dc.background_image_url && (
          <div>
            <label className={styles.fieldLabel}>
              Intensité du fond ({Math.round(dc.background_opacity * 100)} %)
            </label>
            <input
              type="range"
              min={10}
              max={50}
              step={2}
              value={Math.round(dc.background_opacity * 100)}
              onChange={(ev) => patch({ background_opacity: Number(ev.target.value) / 100 })}
              style={{ width: "100%" }}
            />
          </div>
        )}
      </div>
    </div>
  );
}
