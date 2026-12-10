"use client";

import { useState } from "react";
import {
  Check,
  Image as ImageIcon,
  LayoutGrid,
  Palette,
  RotateCcw,
  Search,
  Sparkles,
  Type,
  X,
} from "lucide-react";
import {
  applyPresetToDesign,
  BLOG_ACCENTS,
  BLOG_HEADER_STYLES,
  BLOG_LAYOUTS,
  BLOG_PRESETS,
  BLOG_SURFACES,
  BLOG_TYPOGRAPHIES,
  DEFAULT_BLOG_DESIGN,
  isSafeHttpUrl,
  normalizeHexColor,
  resolveAccentHex,
  type ResolvedBlogDesign,
} from "@/lib/blog-design";
import styles from "./blog-editorial.module.css";

type BlogDesignStudioProps = {
  design: ResolvedBlogDesign;
  dirty: boolean;
  saving: boolean;
  onChange: (next: ResolvedBlogDesign) => void;
  onSave: () => void;
  onReset: () => void;
  onClose: () => void;
  onOpenCoverSearch: () => void;
};

type StudioTab = "style" | "layout" | "identity";

const VISIBILITY_TOGGLES: Array<{
  field: "show_trends" | "show_images" | "show_badges" | "show_sources" | "show_reading_time";
  label: string;
}> = [
  { field: "show_trends", label: "Grandes tendances & signaux clés" },
  { field: "show_images", label: "Photographies & visuels des articles" },
  { field: "show_badges", label: "Étiquettes de rubriques" },
  { field: "show_sources", label: "Index des sources web en pied de page" },
  { field: "show_reading_time", label: "Temps de lecture estimé" },
];

export function BlogDesignStudio({
  design,
  dirty,
  saving,
  onChange,
  onSave,
  onReset,
  onClose,
  onOpenCoverSearch,
}: BlogDesignStudioProps) {
  const [tab, setTab] = useState<StudioTab>("style");
  const [coverUrlError, setCoverUrlError] = useState("");

  function patch(partial: Partial<ResolvedBlogDesign>) {
    onChange({ ...design, ...partial });
  }

  const activeAccentHex = resolveAccentHex(design);

  return (
    <aside className={styles.designDrawer} aria-label="Atelier Design du blog">
      <div className={styles.drawerHeader}>
        <div className={styles.drawerTitleGroup}>
          <Palette size={16} />
          <h3 className={styles.drawerTitle}>Atelier Design</h3>
          {dirty && (
            <span
              style={{
                fontSize: 10.5,
                fontWeight: 700,
                padding: "2px 7px",
                borderRadius: 999,
                background: "var(--accent-soft, #f6e7df)",
                color: "var(--accent-primary, #b4532a)",
              }}
            >
              Modifié
            </span>
          )}
        </div>
        <button
          type="button"
          className="icon-button"
          onClick={onClose}
          aria-label="Fermer l'Atelier Design"
        >
          <X size={15} />
        </button>
      </div>

      <div className={styles.drawerTabs} role="tablist" aria-label="Sections de personnalisation">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "style"}
          className={`${styles.drawerTab} ${tab === "style" ? styles.drawerTabActive : ""}`}
          onClick={() => setTab("style")}
        >
          Style
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "layout"}
          className={`${styles.drawerTab} ${tab === "layout" ? styles.drawerTabActive : ""}`}
          onClick={() => setTab("layout")}
        >
          Mise en page
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "identity"}
          className={`${styles.drawerTab} ${tab === "identity" ? styles.drawerTabActive : ""}`}
          onClick={() => setTab("identity")}
        >
          Identité
        </button>
      </div>

      <div className={styles.drawerBody}>
        {tab === "style" && (
          <>
            <section className={styles.drawerSection}>
              <span className={styles.drawerLabel}>Directions artistiques (1 clic)</span>
              <div className={styles.presetGrid}>
                {BLOG_PRESETS.map(preset => {
                  const isActive = design.preset === preset.id;
                  const surfaceObj =
                    BLOG_SURFACES.find(s => s.id === preset.config.surface) ?? BLOG_SURFACES[1];
                  const accentObj =
                    BLOG_ACCENTS.find(a => a.id === preset.config.accent) ?? BLOG_ACCENTS[0];
                  const dotHex = surfaceObj.isDark ? accentObj.hexDark : accentObj.hexLight;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      className={`${styles.presetCard} ${isActive ? styles.presetCardActive : ""}`}
                      onClick={() => onChange(applyPresetToDesign(design, preset.id))}
                    >
                      <div
                        className={styles.presetSwatchBar}
                        style={{ background: surfaceObj.swatchBg }}
                      >
                        <span className={styles.presetSwatchDot} style={{ background: dotHex }} />
                        <span
                          className={styles.presetSwatchDot}
                          style={{ background: surfaceObj.swatchInk, opacity: 0.7 }}
                        />
                      </div>
                      <span className={styles.presetName}>{preset.name}</span>
                      <span className={styles.presetSub}>{preset.subtitle}</span>
                    </button>
                  );
                })}
              </div>
            </section>

            <section className={styles.drawerSection}>
              <span className={styles.drawerLabel}>Papier & Ambiance</span>
              <div className={styles.surfaceGrid}>
                {BLOG_SURFACES.map(s => {
                  const isActive = design.surface === s.id;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      className={`${styles.surfaceBtn} ${isActive ? styles.surfaceBtnActive : ""}`}
                      onClick={() => patch({ surface: s.id, preset: null })}
                      title={s.description}
                    >
                      <span
                        className={styles.surfaceChip}
                        style={{ background: s.swatchBg, color: s.swatchInk }}
                      >
                        Aa
                      </span>
                      <span>{s.label}</span>
                    </button>
                  );
                })}
              </div>
            </section>

            <section className={styles.drawerSection}>
              <span className={styles.drawerLabel}>Couleur d&apos;accent</span>
              <div className={styles.accentGrid}>
                {BLOG_ACCENTS.map(acc => {
                  const isActive = design.accent === acc.id;
                  return (
                    <button
                      key={acc.id}
                      type="button"
                      className={`${styles.accentDotBtn} ${isActive ? styles.accentDotBtnActive : ""}`}
                      onClick={() => patch({ accent: acc.id, custom_accent: null, preset: null })}
                      title={acc.label}
                      aria-label={`Accent ${acc.label}`}
                    >
                      <span
                        className={styles.accentDotFill}
                        style={{ background: acc.hexLight }}
                      />
                    </button>
                  );
                })}
                <label className={styles.customColorWrap} title="Choisir une couleur hex personnalisée">
                  <input
                    type="color"
                    className={styles.customColorInput}
                    value={activeAccentHex}
                    onChange={e => {
                      const hex = normalizeHexColor(e.target.value);
                      if (hex) {
                        patch({ accent: "custom", custom_accent: hex, preset: null });
                      }
                    }}
                    aria-label="Couleur personnalisée"
                  />
                  <span>Perso</span>
                </label>
              </div>
            </section>

            <section className={styles.drawerSection}>
              <span className={styles.drawerLabel}>
                <Type size={11} style={{ display: "inline", verticalAlign: "-1px", marginRight: 4 }} />
                Typographie
              </span>
              <div className={styles.optionStack}>
                {BLOG_TYPOGRAPHIES.map(typo => {
                  const isActive = design.typography === typo.id;
                  return (
                    <button
                      key={typo.id}
                      type="button"
                      className={`${styles.optionCardBtn} ${isActive ? styles.optionCardBtnActive : ""}`}
                      onClick={() => patch({ typography: typo.id, preset: null })}
                    >
                      <div>
                        <div style={{ fontSize: 12.5, fontWeight: 700 }}>{typo.label}</div>
                        <div style={{ fontSize: 11, color: "var(--ink-muted)" }}>{typo.subtitle}</div>
                      </div>
                      <span
                        style={{
                          fontFamily: typo.displayFont,
                          fontSize: 20,
                          fontWeight: 600,
                          lineHeight: 1,
                        }}
                      >
                        {typo.sample}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>

            <section className={styles.drawerSection}>
              <span className={styles.drawerLabel}>Style des cartes</span>
              <div className={styles.segmentedRow}>
                {(
                  [
                    { id: "hairline", label: "Filet fin" },
                    { id: "elevated", label: "Douce" },
                    { id: "glass", label: "Verre" },
                    { id: "borderless", label: "Épurée" },
                  ] as const
                ).map(item => (
                  <button
                    key={item.id}
                    type="button"
                    className={`${styles.segmentedBtn} ${design.card_style === item.id ? styles.segmentedBtnActive : ""}`}
                    onClick={() => patch({ card_style: item.id, preset: null })}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </section>

            <section className={styles.drawerSection}>
              <span className={styles.drawerLabel}>Arrondis</span>
              <div className={styles.segmentedRow}>
                {(
                  [
                    { id: "sharp", label: "Nets" },
                    { id: "soft", label: "Doux" },
                    { id: "rounded", label: "Généreux" },
                  ] as const
                ).map(item => (
                  <button
                    key={item.id}
                    type="button"
                    className={`${styles.segmentedBtn} ${design.radius === item.id ? styles.segmentedBtnActive : ""}`}
                    onClick={() => patch({ radius: item.id, preset: null })}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </section>
          </>
        )}

        {tab === "layout" && (
          <>
            <section className={styles.drawerSection}>
              <span className={styles.drawerLabel}>
                <LayoutGrid size={11} style={{ display: "inline", verticalAlign: "-1px", marginRight: 4 }} />
                Mise en page des articles
              </span>
              <div className={styles.optionStack}>
                {BLOG_LAYOUTS.map(lay => {
                  const isActive = design.layout === lay.id;
                  return (
                    <button
                      key={lay.id}
                      type="button"
                      className={`${styles.optionCardBtn} ${isActive ? styles.optionCardBtnActive : ""}`}
                      onClick={() => patch({ layout: lay.id, preset: null })}
                    >
                      <div>
                        <div style={{ fontSize: 12.5, fontWeight: 700 }}>{lay.label}</div>
                        <div style={{ fontSize: 11, color: "var(--ink-muted)" }}>{lay.description}</div>
                      </div>
                      {isActive && <Check size={14} />}
                    </button>
                  );
                })}
              </div>
            </section>

            <section className={styles.drawerSection}>
              <span className={styles.drawerLabel}>Style d&apos;en-tête (Masthead)</span>
              <div className={styles.optionStack}>
                {BLOG_HEADER_STYLES.map(hs => {
                  const isActive = design.header_style === hs.id;
                  return (
                    <button
                      key={hs.id}
                      type="button"
                      className={`${styles.optionCardBtn} ${isActive ? styles.optionCardBtnActive : ""}`}
                      onClick={() => patch({ header_style: hs.id, preset: null })}
                    >
                      <div>
                        <div style={{ fontSize: 12.5, fontWeight: 700 }}>{hs.label}</div>
                        <div style={{ fontSize: 11, color: "var(--ink-muted)" }}>{hs.description}</div>
                      </div>
                      {isActive && <Check size={14} />}
                    </button>
                  );
                })}
              </div>
            </section>

            <section className={styles.drawerSection}>
              <span className={styles.drawerLabel}>Teinte des cartes</span>
              <div className={styles.segmentedRow}>
                {(
                  [
                    { id: "monochrome", label: "Sobre" },
                    { id: "subtle", label: "Nuancée" },
                    { id: "editorial", label: "Liseré haut" },
                  ] as const
                ).map(item => (
                  <button
                    key={item.id}
                    type="button"
                    className={`${styles.segmentedBtn} ${design.card_tint === item.id ? styles.segmentedBtnActive : ""}`}
                    onClick={() => patch({ card_tint: item.id, preset: null })}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </section>

            <section className={styles.drawerSection}>
              <span className={styles.drawerLabel}>Densité</span>
              <div className={styles.segmentedRow}>
                {(
                  [
                    { id: "airy", label: "Aérée" },
                    { id: "balanced", label: "Équilibrée" },
                    { id: "compact", label: "Dense" },
                  ] as const
                ).map(item => (
                  <button
                    key={item.id}
                    type="button"
                    className={`${styles.segmentedBtn} ${design.density === item.id ? styles.segmentedBtnActive : ""}`}
                    onClick={() => patch({ density: item.id })}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </section>

            <section className={styles.drawerSection}>
              <span className={styles.drawerLabel}>Taille du texte</span>
              <div className={styles.segmentedRow}>
                {(
                  [
                    { id: "sm", label: "Compact" },
                    { id: "md", label: "Standard" },
                    { id: "lg", label: "Confort +" },
                  ] as const
                ).map(item => (
                  <button
                    key={item.id}
                    type="button"
                    className={`${styles.segmentedBtn} ${design.font_scale === item.id ? styles.segmentedBtnActive : ""}`}
                    onClick={() => patch({ font_scale: item.id })}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </section>

            <section className={styles.drawerSection}>
              <span className={styles.drawerLabel}>Largeur de lecture</span>
              <div className={styles.segmentedRow}>
                {(
                  [
                    { id: "narrow", label: "Centrée" },
                    { id: "normal", label: "Large" },
                    { id: "wide", label: "Plein cadre" },
                  ] as const
                ).map(item => (
                  <button
                    key={item.id}
                    type="button"
                    className={`${styles.segmentedBtn} ${design.reading_width === item.id ? styles.segmentedBtnActive : ""}`}
                    onClick={() => patch({ reading_width: item.id })}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </section>
          </>
        )}

        {tab === "identity" && (
          <>
            <section className={styles.drawerSection}>
              <label className={styles.drawerLabel} htmlFor="blog-design-kicker">
                Surtitre / Badge d&apos;édition
              </label>
              <input
                id="blog-design-kicker"
                type="text"
                className={styles.drawerInput}
                maxLength={60}
                placeholder="Ex : Édition du Matin, Revue Hebdo…"
                value={design.kicker ?? ""}
                onChange={e => patch({ kicker: e.target.value || null })}
              />
            </section>

            <section className={styles.drawerSection}>
              <label className={styles.drawerLabel} htmlFor="blog-design-tagline">
                Sous-titre / Ligne éditoriale
              </label>
              <input
                id="blog-design-tagline"
                type="text"
                className={styles.drawerInput}
                maxLength={220}
                placeholder="Ex : Veille sélectionnée, analyses et signaux faibles"
                value={design.tagline ?? ""}
                onChange={e => patch({ tagline: e.target.value || null })}
              />
            </section>

            <section className={styles.drawerSection}>
              <label className={styles.drawerLabel} htmlFor="blog-design-author">
                Signature / Rédaction
              </label>
              <input
                id="blog-design-author"
                type="text"
                className={styles.drawerInput}
                maxLength={80}
                placeholder="Ex : Par Jean-Luc · Veille personnelle"
                value={design.author_name ?? ""}
                onChange={e => patch({ author_name: e.target.value || null })}
              />
            </section>

            <section className={styles.drawerSection}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                <label className={styles.drawerLabel} htmlFor="blog-design-cover">
                  <ImageIcon size={11} style={{ display: "inline", verticalAlign: "-1px", marginRight: 4 }} />
                  Image de couverture
                </label>
                <button
                  type="button"
                  className="blog-quick-cat-btn"
                  onClick={onOpenCoverSearch}
                  style={{ display: "inline-flex", alignItems: "center", gap: 4 }}
                >
                  <Search size={11} />
                  <span>Chercher via SearXNG</span>
                </button>
              </div>
              <input
                id="blog-design-cover"
                type="url"
                className={styles.drawerInput}
                placeholder="https://… (optionnel)"
                value={design.cover_image_url ?? ""}
                onChange={e => {
                  const raw = e.target.value.trim();
                  if (!raw) {
                    setCoverUrlError("");
                    patch({ cover_image_url: null });
                    return;
                  }
                  if (!isSafeHttpUrl(raw)) {
                    setCoverUrlError("L'URL doit commencer par http:// ou https://");
                  } else {
                    setCoverUrlError("");
                    patch({ cover_image_url: raw });
                  }
                }}
              />
              {coverUrlError && (
                <span style={{ fontSize: 11, color: "var(--status-danger-ink, #b91c1c)" }}>
                  {coverUrlError}
                </span>
              )}
              {design.cover_image_url && (
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <div className={styles.segmentedRow} style={{ flex: 1 }}>
                    {(
                      [
                        { id: "compact", label: "Fine" },
                        { id: "medium", label: "Moyenne" },
                        { id: "tall", label: "Haute" },
                      ] as const
                    ).map(item => (
                      <button
                        key={item.id}
                        type="button"
                        className={`${styles.segmentedBtn} ${design.cover_height === item.id ? styles.segmentedBtnActive : ""}`}
                        onClick={() => patch({ cover_height: item.id })}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    className="blog-quick-cat-btn"
                    onClick={() => patch({ cover_image_url: null })}
                    title="Retirer l'image de couverture"
                  >
                    Retirer
                  </button>
                </div>
              )}
            </section>

            <section className={styles.drawerSection}>
              <span className={styles.drawerLabel}>Blocs affichés</span>
              <div>
                {VISIBILITY_TOGGLES.map(item => (
                  <label key={item.field} className={styles.toggleRow}>
                    <span>{item.label}</span>
                    <input
                      type="checkbox"
                      checked={design[item.field]}
                      onChange={e => patch({ [item.field]: e.target.checked })}
                    />
                  </label>
                ))}
              </div>
            </section>
          </>
        )}
      </div>

      <div className={styles.drawerFooter}>
        <button
          type="button"
          className="secondary-button small-btn"
          onClick={() => {
            onChange({ ...DEFAULT_BLOG_DESIGN });
            onReset();
          }}
          disabled={saving}
          title="Revenir au design éditorial par défaut"
          style={{ display: "inline-flex", alignItems: "center", gap: 5 }}
        >
          <RotateCcw size={13} />
          <span>Réinitialiser</span>
        </button>
        <button
          type="button"
          className="primary-button small-btn"
          onClick={onSave}
          disabled={saving || !dirty}
          style={{ display: "inline-flex", alignItems: "center", gap: 5 }}
        >
          <Sparkles size={13} />
          <span>{saving ? "Enregistrement…" : dirty ? "Enregistrer" : "Enregistré"}</span>
        </button>
      </div>
    </aside>
  );
}
