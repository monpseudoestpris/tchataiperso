"use client";

import { useState, type FormEvent } from "react";
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Copy,
  LoaderCircle,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  UserPlus,
  WandSparkles,
} from "lucide-react";
import {
  api,
  errorMessage,
  type ComicCharacter,
  type ComicLanguageId,
  type ComicLayoutId,
  type ComicPanel,
  type ComicStoryboardResponse,
  type ComicToneId,
  type GeneratedImage,
  type Nb3ImageSize,
  type Nb3ThinkingLevel,
  type RenderComicPayload,
} from "@/lib/api";
import type { StudioSourceImage } from "./image-studio-upscale-panel";
import styles from "./image-studio-ext.module.css";

export const DEFAULT_COMIC_STYLE_SUMMARY =
  "Illustration de bande dessinée moderne au trait noir précis et expressif, avec des couleurs lumineuses et des ombrages doux.";

export const DEFAULT_COMIC_STYLE_DO: readonly string[] = [
  "Utiliser des contours noirs nets à épaisseur modulée pour dessiner les personnages et les décors",
  "Appliquer une mise en couleur numérique lumineuse avec des dégradés légers et des ombres portées douces",
  "Privilégier des expressions faciales exagérées et expressives dans un registre humoristique",
  "Structurer la composition avec des cadres bien délimités lorsque le format BD s'y prête",
];

export const DEFAULT_COMIC_STYLE_DONT: readonly string[] = [
  "Ne pas reprendre les personnages, le décor hospitalier ni les textes de l'image de référence",
  "Éviter le rendu photoréaliste, les textures picturales brutes ou les palettes sombres et désaturées",
];

const COMIC_LAYOUTS: Array<{
  id: ComicLayoutId;
  label: string;
  hint: string;
  defaultPanels: number;
  defaultRatio: string;
}> = [
  { id: "strip-3", label: "Strip 3 cases", hint: "16:9", defaultPanels: 3, defaultRatio: "16:9" },
  { id: "grid-4", label: "4 cases (2×2)", hint: "1:1", defaultPanels: 4, defaultRatio: "1:1" },
  { id: "page-6", label: "6 cases (2×3)", hint: "3:4", defaultPanels: 6, defaultRatio: "3:4" },
  { id: "single", label: "Case unique", hint: "4:3", defaultPanels: 1, defaultRatio: "4:3" },
];

const COMIC_TONES: Array<{ id: ComicToneId; label: string }> = [
  { id: "humor", label: "Humoristique" },
  { id: "slice_of_life", label: "Tranche de vie" },
  { id: "satire", label: "Satirique" },
  { id: "adventure", label: "Aventure" },
  { id: "educational", label: "Pédagogique" },
];

const COMIC_LANGUAGES: Array<{ id: ComicLanguageId; label: string }> = [
  { id: "fr", label: "Français" },
  { id: "en", label: "Anglais" },
  { id: "es", label: "Espagnol" },
  { id: "de", label: "Allemand" },
  { id: "none", label: "Muet (sans texte)" },
];

const COMIC_SHOTS = [
  "Plan large",
  "Plan moyen",
  "Plan rapproché",
  "Gros plan",
  "Plongée",
  "Contre-plongée",
  "Vue d'ensemble",
];

const COMIC_RATIOS = ["16:9", "1:1", "3:4", "4:3", "2:3", "3:2", "9:16"];

function makeBlankPanels(count: number): ComicPanel[] {
  return Array.from({ length: Math.max(1, Math.min(count, 8)) }, (_, idx) => ({
    shot: idx === 0 ? "Plan large" : idx === count - 1 ? "Gros plan" : "Plan moyen",
    description: "",
    dialogue: "",
    caption: "",
    sfx: "",
  }));
}

function isNanoBanana3(modelId: string): boolean {
  const low = (modelId || "").trim().toLowerCase();
  return low === "google/gemini-nano-banana-3" || low === "gemini-nano-banana-3" || low.startsWith("google/gemini-nano-banana-3-");
}

type ImageStudioComicPanelProps = {
  selectedModel: string;
  selectedModelLabel: string;
  onOpenModelPicker: () => void;
  sourceImage: StudioSourceImage | null;
  busy: "improve" | "generate" | "delete" | null;
  canGenerateImage: boolean;
  canGenerateStoryboard: boolean;
  improveModel: string;
  onComicCreated: (created: GeneratedImage) => void;
  onError: (message: string) => void;
  onBusyChange: (nextBusy: "improve" | "generate" | null, statusLabel?: string) => void;
};

export function ImageStudioComicPanel({
  selectedModel,
  selectedModelLabel,
  onOpenModelPicker,
  sourceImage,
  busy,
  canGenerateImage,
  canGenerateStoryboard,
  improveModel,
  onComicCreated,
  onError,
  onBusyChange,
}: ImageStudioComicPanelProps) {
  const [idea, setIdea] = useState("");
  const [layout, setLayout] = useState<ComicLayoutId>("grid-4");
  const [aspectRatio, setAspectRatio] = useState("1:1");
  const [tone, setTone] = useState<ComicToneId>("humor");
  const [language, setLanguage] = useState<ComicLanguageId>("fr");

  const [title, setTitle] = useState("");
  const [characters, setCharacters] = useState<ComicCharacter[]>([]);
  const [panels, setPanels] = useState<ComicPanel[]>(() => makeBlankPanels(4));

  const [styleOpen, setStyleOpen] = useState(false);
  const [styleSummary, setStyleSummary] = useState(DEFAULT_COMIC_STYLE_SUMMARY);
  const [styleDoText, setStyleDoText] = useState(() => DEFAULT_COMIC_STYLE_DO.join("\n"));
  const [styleDontText, setStyleDontText] = useState(() => DEFAULT_COMIC_STYLE_DONT.join("\n"));

  const [previewOpen, setPreviewOpen] = useState(false);
  const [customPrompt, setCustomPrompt] = useState("");
  const [lastCompiledPrompt, setLastCompiledPrompt] = useState("");

  // Options Nano Banana 3 quand le modèle actif est NB3
  const [nb3Size, setNb3Size] = useState<Nb3ImageSize>("2K");
  const [nb3Thinking, setNb3Thinking] = useState<Nb3ThinkingLevel>("MEDIUM");
  const [nb3Grounding, setNb3Grounding] = useState(false);

  const isBusy = busy !== null;
  const isNb3 = isNanoBanana3(selectedModel);
  const hasAnyPanelText = panels.some((p) => p.description.trim().length > 0);
  const canRender = canGenerateImage && !isBusy && (hasAnyPanelText || customPrompt.trim().length > 0);

  function parseLines(raw: string): string[] {
    return raw
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
  }

  function handleSelectLayout(nextLayout: ComicLayoutId) {
    setLayout(nextLayout);
    const spec = COMIC_LAYOUTS.find((l) => l.id === nextLayout);
    if (spec) {
      setAspectRatio(spec.defaultRatio);
      if (!hasAnyPanelText) {
        setPanels(makeBlankPanels(spec.defaultPanels));
      }
    }
  }

  function handleResetStyle() {
    setStyleSummary(DEFAULT_COMIC_STYLE_SUMMARY);
    setStyleDoText(DEFAULT_COMIC_STYLE_DO.join("\n"));
    setStyleDontText(DEFAULT_COMIC_STYLE_DONT.join("\n"));
  }

  function handleBlankStoryboard() {
    const spec = COMIC_LAYOUTS.find((l) => l.id === layout);
    setTitle(idea.trim().slice(0, 80) || "Nouvelle planche BD");
    setCharacters([]);
    setPanels(makeBlankPanels(spec?.defaultPanels ?? 4));
    setCustomPrompt("");
  }

  async function handleGenerateStoryboard() {
    if (!canGenerateStoryboard || !idea.trim() || isBusy) return;
    onError("");
    onBusyChange("improve", "Écriture du storyboard BD par l'IA…");
    try {
      const res = await api<ComicStoryboardResponse>("/images/comic/storyboard", {
        method: "POST",
        body: JSON.stringify({
          idea: idea.trim(),
          layout,
          tone,
          language,
          model: improveModel,
          style_summary: styleSummary.trim() || DEFAULT_COMIC_STYLE_SUMMARY,
          style_do: parseLines(styleDoText),
          style_dont: parseLines(styleDontText),
        }),
      });
      setTitle(res.title);
      setAspectRatio(res.aspect_ratio || aspectRatio);
      setCharacters(res.characters ?? []);
      setPanels(res.panels.length > 0 ? res.panels : makeBlankPanels(4));
      setLastCompiledPrompt(res.compiled_prompt || "");
      setCustomPrompt("");
    } catch (err) {
      onError(errorMessage(err));
    } finally {
      onBusyChange(null);
    }
  }

  function updatePanel(index: number, patch: Partial<ComicPanel>) {
    setPanels((prev) => prev.map((p, idx) => (idx === index ? { ...p, ...patch } : p)));
  }

  function movePanel(index: number, delta: -1 | 1) {
    setPanels((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(index, 1);
      copy.splice(target, 0, item);
      return copy;
    });
  }

  function duplicatePanel(index: number) {
    setPanels((prev) => {
      if (prev.length >= 8) return prev;
      const copy = [...prev];
      copy.splice(index + 1, 0, { ...prev[index] });
      return copy;
    });
  }

  function removePanel(index: number) {
    setPanels((prev) => (prev.length <= 1 ? prev : prev.filter((_, idx) => idx !== index)));
  }

  function addPanel() {
    setPanels((prev) =>
      prev.length >= 8
        ? prev
        : [...prev, { shot: "Plan moyen", description: "", dialogue: "", caption: "", sfx: "" }],
    );
  }

  function addCharacter() {
    setCharacters((prev) => (prev.length >= 8 ? prev : [...prev, { name: "", appearance: "" }]));
  }

  function updateCharacter(index: number, patch: Partial<ComicCharacter>) {
    setCharacters((prev) => prev.map((c, idx) => (idx === index ? { ...c, ...patch } : c)));
  }

  function removeCharacter(index: number) {
    setCharacters((prev) => prev.filter((_, idx) => idx !== index));
  }

  async function handleRenderComic(event: FormEvent) {
    event.preventDefault();
    if (!canRender) return;
    onError("");
    onBusyChange("generate", `Génération de la planche BD (${selectedModelLabel})`);
    try {
      const payload: RenderComicPayload = {
        title: title.trim(),
        layout,
        aspect_ratio: aspectRatio,
        language,
        model: selectedModel,
        characters: characters.filter((c) => c.name.trim().length > 0),
        panels: panels.map((p) => ({
          shot: p.shot.trim() || "Plan moyen",
          description: p.description.trim(),
          dialogue: p.dialogue.trim(),
          caption: p.caption.trim(),
          sfx: p.sfx.trim(),
        })),
        style_summary: styleSummary.trim() || DEFAULT_COMIC_STYLE_SUMMARY,
        style_do: parseLines(styleDoText),
        style_dont: parseLines(styleDontText),
        ...(customPrompt.trim() ? { custom_prompt: customPrompt.trim() } : {}),
        ...(sourceImage?.dataUrl ? { reference_image_data: sourceImage.dataUrl } : {}),
        ...(sourceImage?.sourceImageId ? { source_image_id: sourceImage.sourceImageId } : {}),
        ...(isNb3
          ? {
              image_size: nb3Size,
              thinking_level: nb3Thinking,
              grounding_search: nb3Grounding,
            }
          : {}),
      };
      const created = await api<GeneratedImage>("/images/comic/render", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      if (created.compiled_prompt) {
        setLastCompiledPrompt(created.compiled_prompt);
      }
      onComicCreated(created);
    } catch (err) {
      onError(errorMessage(err));
    } finally {
      onBusyChange(null);
    }
  }

  return (
    <form className={styles.panelForm} onSubmit={(e) => void handleRenderComic(e)}>
      {/* 1. Scénario & Format BD */}
      <div className={styles.card}>
        <div className={styles.cardHeader}>
          <span className={styles.sectionTitle}>
            <BookOpen size={12} style={{ display: "inline", marginRight: 5, verticalAlign: "-1px" }} />
            Scénario &amp; Format BD
          </span>
          <span className={styles.pillAccent}>BD moderne</span>
        </div>

        <textarea
          className={styles.textarea}
          rows={2}
          value={idea}
          onChange={(e) => setIdea(e.target.value)}
          placeholder="Idée de BD : ex. Un chat qui explique la bourse à son humain paniqué devant un graphique rouge…"
          disabled={isBusy}
          maxLength={2000}
        />

        <div className={styles.comicLayoutGrid} role="radiogroup" aria-label="Format de planche BD">
          {COMIC_LAYOUTS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="radio"
              aria-checked={layout === item.id}
              className={`${styles.segmentBtn} ${layout === item.id ? styles.segmentBtnSelected : ""}`}
              onClick={() => handleSelectLayout(item.id)}
              disabled={isBusy}
            >
              <strong>{item.label}</strong>
              <small>{item.hint}</small>
            </button>
          ))}
        </div>

        <div className={styles.comicMetaRow}>
          <label className={styles.comicInlineField}>
            <span>Ton</span>
            <select
              className={styles.selectCompact}
              value={tone}
              onChange={(e) => setTone(e.target.value as ComicToneId)}
              disabled={isBusy}
            >
              {COMIC_TONES.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.comicInlineField}>
            <span>Bulles</span>
            <select
              className={styles.selectCompact}
              value={language}
              onChange={(e) => setLanguage(e.target.value as ComicLanguageId)}
              disabled={isBusy}
            >
              {COMIC_LANGUAGES.map((lang) => (
                <option key={lang.id} value={lang.id}>
                  {lang.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className={styles.comicActionRow}>
          <button
            type="button"
            className={styles.comicSecondaryCta}
            onClick={() => void handleGenerateStoryboard()}
            disabled={!canGenerateStoryboard || !idea.trim() || isBusy}
          >
            {busy === "improve" ? <LoaderCircle size={13} className="spin" /> : <WandSparkles size={13} />}
            <span>Générer le storyboard (IA)</span>
          </button>
          <button
            type="button"
            className={styles.miniBtn}
            onClick={handleBlankStoryboard}
            disabled={isBusy}
            title="Initialiser un storyboard vierge à éditer manuellement"
          >
            <RotateCcw size={11} />
            <span>Vierge</span>
          </button>
        </div>
      </div>

      {/* 2. Éditeur de Storyboard */}
      <div className={styles.card}>
        <div className={styles.cardHeader}>
          <span className={styles.sectionTitle}>Storyboard éditable</span>
          <span className={styles.pillNeutral}>
            {panels.length} case{panels.length > 1 ? "s" : ""}
          </span>
        </div>

        <input
          type="text"
          className={styles.inputCompact}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Titre de la BD / planche (optionnel)"
          maxLength={120}
          disabled={isBusy}
        />

        {/* Personnages récurrents */}
        <div className={styles.comicSubBlock}>
          <div className={styles.cardHeader}>
            <span className={styles.sectionTitle}>Personnages récurrents ({characters.length})</span>
            <button
              type="button"
              className={styles.miniBtn}
              onClick={addCharacter}
              disabled={isBusy || characters.length >= 8}
            >
              <UserPlus size={11} />
              <span>Personnage</span>
            </button>
          </div>
          {characters.map((ch, idx) => (
            <div key={idx} className={styles.comicCharRow}>
              <input
                type="text"
                className={styles.inputCompact}
                value={ch.name}
                onChange={(e) => updateCharacter(idx, { name: e.target.value })}
                placeholder="Nom"
                maxLength={60}
                disabled={isBusy}
              />
              <input
                type="text"
                className={styles.inputCompact}
                value={ch.appearance}
                onChange={(e) => updateCharacter(idx, { appearance: e.target.value })}
                placeholder="Apparence constante (tenue, couleurs, coiffure…)"
                maxLength={240}
                disabled={isBusy}
              />
              <button
                type="button"
                className={styles.miniBtn}
                onClick={() => removeCharacter(idx)}
                disabled={isBusy}
                aria-label={`Supprimer le personnage ${idx + 1}`}
              >
                <Trash2 size={11} />
              </button>
            </div>
          ))}
        </div>

        {/* Liste des cases */}
        <div className={styles.comicPanelList}>
          {panels.map((panel, idx) => (
            <div key={idx} className={styles.comicPanelCard}>
              <div className={styles.comicPanelHeader}>
                <span className={styles.comicPanelBadge}>Case {idx + 1}</span>
                <select
                  className={styles.selectCompact}
                  value={panel.shot}
                  onChange={(e) => updatePanel(idx, { shot: e.target.value })}
                  disabled={isBusy}
                  aria-label={`Cadrage de la case ${idx + 1}`}
                >
                  {COMIC_SHOTS.map((shot) => (
                    <option key={shot} value={shot}>
                      {shot}
                    </option>
                  ))}
                </select>
                <div className={styles.comicPanelTools}>
                  <button
                    type="button"
                    className={styles.miniBtn}
                    onClick={() => movePanel(idx, -1)}
                    disabled={isBusy || idx === 0}
                    title="Monter cette case"
                    aria-label={`Monter la case ${idx + 1}`}
                  >
                    <ArrowUp size={11} />
                  </button>
                  <button
                    type="button"
                    className={styles.miniBtn}
                    onClick={() => movePanel(idx, 1)}
                    disabled={isBusy || idx === panels.length - 1}
                    title="Descendre cette case"
                    aria-label={`Descendre la case ${idx + 1}`}
                  >
                    <ArrowDown size={11} />
                  </button>
                  <button
                    type="button"
                    className={styles.miniBtn}
                    onClick={() => duplicatePanel(idx)}
                    disabled={isBusy || panels.length >= 8}
                    title="Dupliquer cette case"
                    aria-label={`Dupliquer la case ${idx + 1}`}
                  >
                    <Copy size={11} />
                  </button>
                  <button
                    type="button"
                    className={styles.miniBtn}
                    onClick={() => removePanel(idx)}
                    disabled={isBusy || panels.length <= 1}
                    title="Supprimer cette case"
                    aria-label={`Supprimer la case ${idx + 1}`}
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
              </div>

              <textarea
                className={styles.textarea}
                rows={2}
                value={panel.description}
                onChange={(e) => updatePanel(idx, { description: e.target.value })}
                placeholder={`Scène, décor & expressions faciales de la case ${idx + 1}…`}
                maxLength={600}
                disabled={isBusy}
              />

              {language !== "none" && (
                <div className={styles.comicPanelTextFields}>
                  <input
                    type="text"
                    className={styles.inputCompact}
                    value={panel.dialogue}
                    onChange={(e) => updatePanel(idx, { dialogue: e.target.value })}
                    placeholder="Bulle de dialogue (ex. Léo : Tout est sous contrôle !)"
                    maxLength={240}
                    disabled={isBusy}
                  />
                  <div className={styles.comicMetaRow}>
                    <input
                      type="text"
                      className={styles.inputCompact}
                      value={panel.caption}
                      onChange={(e) => updatePanel(idx, { caption: e.target.value })}
                      placeholder="Cartouche narratif (optionnel)"
                      maxLength={200}
                      disabled={isBusy}
                    />
                    <input
                      type="text"
                      className={styles.inputCompact}
                      value={panel.sfx}
                      onChange={(e) => updatePanel(idx, { sfx: e.target.value })}
                      placeholder="SFX (ex. BOUM!)"
                      maxLength={40}
                      disabled={isBusy}
                    />
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>

        <button
          type="button"
          className={styles.miniBtn}
          onClick={addPanel}
          disabled={isBusy || panels.length >= 8}
        >
          <Plus size={12} />
          <span>Ajouter une case ({panels.length}/8)</span>
        </button>
      </div>

      {/* 3. Direction artistique BD (Do / Don't) */}
      <div className={styles.card}>
        <button
          type="button"
          className={styles.accordionBtn}
          onClick={() => setStyleOpen((o) => !o)}
          aria-expanded={styleOpen}
        >
          <span className={styles.sectionTitle}>Direction artistique BD (Do / Don&apos;t)</span>
          {styleOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
        </button>

        {styleOpen && (
          <div className={styles.comicStyleFields}>
            <label className={styles.comicFieldLabel}>
              <span>Style général</span>
              <textarea
                className={styles.textarea}
                rows={2}
                value={styleSummary}
                onChange={(e) => setStyleSummary(e.target.value)}
                maxLength={600}
                disabled={isBusy}
              />
            </label>
            <label className={styles.comicFieldLabel}>
              <span>Do (1 directive par ligne)</span>
              <textarea
                className={styles.textarea}
                rows={4}
                value={styleDoText}
                onChange={(e) => setStyleDoText(e.target.value)}
                disabled={isBusy}
              />
            </label>
            <label className={styles.comicFieldLabel}>
              <span>Don&apos;t (1 exclusion par ligne)</span>
              <textarea
                className={styles.textarea}
                rows={2}
                value={styleDontText}
                onChange={(e) => setStyleDontText(e.target.value)}
                disabled={isBusy}
              />
            </label>
            <button type="button" className={styles.miniBtn} onClick={handleResetStyle} disabled={isBusy}>
              <RotateCcw size={11} />
              <span>Réinitialiser le style BD par défaut</span>
            </button>
          </div>
        )}
      </div>

      {/* 4. Modèle, Ratio & Rendu */}
      <div className={styles.card}>
        <div className={styles.cardHeader}>
          <span className={styles.sectionTitle}>Rendu de la planche</span>
          <button type="button" className={styles.miniBtn} onClick={onOpenModelPicker} disabled={isBusy}>
            <span>{selectedModelLabel}</span>
          </button>
        </div>

        <div className={styles.comicRatioRow} role="radiogroup" aria-label="Ratio de la planche BD">
          {COMIC_RATIOS.map((r) => (
            <button
              key={r}
              type="button"
              role="radio"
              aria-checked={aspectRatio === r}
              className={`${styles.ratioChip} ${aspectRatio === r ? styles.ratioChipActive : ""}`}
              onClick={() => setAspectRatio(r)}
              disabled={isBusy}
            >
              {r}
            </button>
          ))}
        </div>

        {isNb3 && (
          <div className={styles.comicNb3Bar}>
            <label className={styles.comicInlineField}>
              <span>Résolution NB3</span>
              <select
                className={styles.selectCompact}
                value={nb3Size}
                onChange={(e) => setNb3Size(e.target.value as Nb3ImageSize)}
                disabled={isBusy}
              >
                <option value="1K">1K</option>
                <option value="2K">2K (recommandé BD)</option>
                <option value="4K">4K</option>
                <option value="8K">8K</option>
              </select>
            </label>
            <label className={styles.comicInlineField}>
              <span>Réflexion</span>
              <select
                className={styles.selectCompact}
                value={nb3Thinking}
                onChange={(e) => setNb3Thinking(e.target.value as Nb3ThinkingLevel)}
                disabled={isBusy}
              >
                <option value="MINIMAL">Minimal</option>
                <option value="MEDIUM">Medium</option>
                <option value="HIGH">High</option>
              </select>
            </label>
            <label className={styles.nb3CheckLabel}>
              <input
                type="checkbox"
                checked={nb3Grounding}
                onChange={(e) => setNb3Grounding(e.target.checked)}
                disabled={isBusy}
              />
              <span>Grounding Search</span>
            </label>
          </div>
        )}

        <button
          type="button"
          className={styles.accordionBtn}
          onClick={() => setPreviewOpen((o) => !o)}
          aria-expanded={previewOpen}
        >
          <span className={styles.sectionTitle}>Surcharge manuelle du prompt final (optionnel)</span>
          {previewOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
        </button>
        {previewOpen && (
          <textarea
            className={styles.textarea}
            rows={4}
            value={customPrompt}
            onChange={(e) => setCustomPrompt(e.target.value)}
            placeholder={
              lastCompiledPrompt ||
              "Laissez vide pour compiler automatiquement le storyboard et les directives Do/Don't."
            }
            maxLength={4000}
            disabled={isBusy}
          />
        )}

        <button type="submit" className={styles.primarySubmit} disabled={!canRender}>
          {busy === "generate" ? <LoaderCircle size={15} className="spin" /> : <Sparkles size={15} />}
          <span>Générer la planche BD</span>
        </button>
      </div>
    </form>
  );
}
