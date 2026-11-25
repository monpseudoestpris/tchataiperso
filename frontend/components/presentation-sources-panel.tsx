"use client";

import { useRef, useState, type DragEvent } from "react";
import {
  BookOpen,
  ChevronRight,
  Cpu,
  FileText,
  Film,
  ImagePlus,
  Library,
  LoaderCircle,
  Plus,
  Sparkles,
  Square,
  Trash2,
  Upload,
  WandSparkles,
} from "lucide-react";
import type {
  Attachment,
  ImageModel,
  Model,
  PresentationDeckFormat,
  PresentationLengthPreset,
  PresentationPresetCatalog,
  PresentationRenderMode,
  SavedVideoSummary,
  VisualDocSummary,
} from "@/lib/api";
import styles from "./presentation-studio-modal.module.css";

export type LocalTextBlock = {
  id: string;
  title: string;
  content: string;
};

export type PresentationSourcesPanelProps = {
  presets: PresentationPresetCatalog | null;
  prompt: string;
  onChangePrompt: (val: string) => void;
  textBlocks: LocalTextBlock[];
  onAddTextBlock: () => void;
  onUpdateTextBlock: (id: string, patch: Partial<LocalTextBlock>) => void;
  onRemoveTextBlock: (id: string) => void;
  uploadedFiles: Attachment[];
  uploadingFiles: boolean;
  onUploadFiles: (files: File[]) => void;
  onRemoveUploadedFile: (id: string) => void;
  availableVisualDocs: VisualDocSummary[];
  selectedVisualDocIds: string[];
  onToggleVisualDoc: (id: string) => void;
  availableVideos: SavedVideoSummary[];
  selectedVideoIds: string[];
  onToggleVideo: (id: string) => void;
  renderMode: PresentationRenderMode;
  onChangeRenderMode: (mode: PresentationRenderMode) => void;
  deckFormat: PresentationDeckFormat;
  onChangeDeckFormat: (fmt: PresentationDeckFormat) => void;
  lengthPreset: PresentationLengthPreset;
  onChangeLengthPreset: (len: PresentationLengthPreset) => void;
  language: string;
  onChangeLanguage: (lang: string) => void;
  stylePreset: string;
  onChangeStylePreset: (styleId: string) => void;
  customStyle: string;
  onChangeCustomStyle: (val: string) => void;
  imageModel: string;
  imageModels: ImageModel[];
  onOpenImageModelPicker: () => void;
  textModel: string;
  textModels: Model[];
  onOpenTextModelPicker: () => void;
  busyState: "idle" | "planning" | "streaming";
  onGeneratePlanOnly: () => void;
  onGenerateFullDeck: () => void;
  onAbortStream: () => void;
  hiddenOnMobile?: boolean;
};

const LANGUAGES = [
  { value: "fr", label: "Français" },
  { value: "en", label: "English" },
  { value: "es", label: "Español" },
  { value: "de", label: "Deutsch" },
  { value: "it", label: "Italiano" },
];

function formatCharCount(chars?: number): string {
  if (!chars || chars <= 0) return "0 car.";
  if (chars >= 1000) return `${(chars / 1000).toFixed(1)}k car.`;
  return `${chars} car.`;
}

export function PresentationSourcesPanel({
  presets,
  prompt,
  onChangePrompt,
  textBlocks,
  onAddTextBlock,
  onUpdateTextBlock,
  onRemoveTextBlock,
  uploadedFiles,
  uploadingFiles,
  onUploadFiles,
  onRemoveUploadedFile,
  availableVisualDocs,
  selectedVisualDocIds,
  onToggleVisualDoc,
  availableVideos,
  selectedVideoIds,
  onToggleVideo,
  renderMode,
  onChangeRenderMode,
  deckFormat,
  onChangeDeckFormat,
  lengthPreset,
  onChangeLengthPreset,
  language,
  onChangeLanguage,
  stylePreset,
  onChangeStylePreset,
  customStyle,
  onChangeCustomStyle,
  imageModel,
  imageModels,
  onOpenImageModelPicker,
  textModel,
  textModels,
  onOpenTextModelPicker,
  busyState,
  onGeneratePlanOnly,
  onGenerateFullDeck,
  onAbortStream,
  hiddenOnMobile = false,
}: PresentationSourcesPanelProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [showLibraryPicker, setShowLibraryPicker] = useState(false);

  const isBusy = busyState !== "idle";
  const hasAnySource =
    prompt.trim().length > 0 ||
    textBlocks.some((b) => b.content.trim().length > 0) ||
    uploadedFiles.length > 0 ||
    selectedVisualDocIds.length > 0 ||
    selectedVideoIds.length > 0;

  const totalSourceCount =
    uploadedFiles.length +
    textBlocks.filter((b) => b.content.trim().length > 0).length +
    selectedVisualDocIds.length +
    selectedVideoIds.length;

  const activeImageModelObj = imageModels.find((m) => m.id === imageModel);
  const activeTextModelObj = textModels.find((m) => m.id === textModel);
  const isNanoBananaPro = imageModel === (presets?.nano_banana_pro_id ?? "google/gemini-3-pro-image");

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragActive(false);
    if (isBusy || uploadingFiles) return;
    const files = Array.from(e.dataTransfer.files || []);
    if (files.length > 0) onUploadFiles(files);
  }

  return (
    <aside
      className={`${styles.sourcesPane} ${hiddenOnMobile ? styles.hiddenMobilePane : ""}`}
      aria-label="Sources et configuration de la présentation"
    >
      <div className={styles.paneHeader}>
        <span className={styles.paneTitle}>
          <FileText size={14} />
          <span>Sources & Studio</span>
        </span>
        <span className={styles.numericBadge}>
          {totalSourceCount} source{totalSourceCount > 1 ? "s" : ""}
        </span>
      </div>

      <div
        className={`${styles.sourcesScroll} ${dragActive ? styles.dropZoneActive : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={handleDrop}
      >
        {/* 1. Demande / Consigne */}
        <div className={styles.fieldGroup}>
          <div className={styles.fieldLabelRow}>
            <label htmlFor="pres-prompt-input" className={styles.fieldLabel}>
              <WandSparkles size={14} />
              <span>Demande & angle éditorial</span>
            </label>
          </div>
          <textarea
            id="pres-prompt-input"
            className={styles.textarea}
            rows={3}
            placeholder="Ex. : Crée une présentation exécutive claire pour un comité produit en insistant sur les chiffres clés, l'architecture et la feuille de route..."
            value={prompt}
            disabled={isBusy}
            onChange={(e) => onChangePrompt(e.target.value)}
          />
        </div>

        {/* 2. Sources documentaires (PDF, .doc, .docx, Texte, Bibliothèques) */}
        <div className={styles.fieldGroup}>
          <div className={styles.fieldLabelRow}>
            <span className={styles.fieldLabel}>Documents & notes sources</span>
            <span className={styles.fieldHint}>PDF, .doc, .docx, .md, .txt</span>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".pdf,.doc,.docx,.txt,.md,.csv,.json"
            className="sr-only"
            disabled={isBusy || uploadingFiles}
            onChange={(e) => {
              const list = Array.from(e.target.files || []);
              if (list.length > 0) onUploadFiles(list);
              e.currentTarget.value = "";
            }}
          />

          <div className={styles.sourceActionsRow}>
            <button
              type="button"
              className={styles.sourceActionBtn}
              disabled={isBusy || uploadingFiles}
              onClick={() => fileInputRef.current?.click()}
              title="Importer un PDF, un fichier Word (.doc / .docx) ou un fichier texte"
            >
              {uploadingFiles ? <LoaderCircle size={14} className={styles.spin} /> : <Upload size={14} />}
              <span>Fichier PDF/.doc</span>
            </button>

            <button
              type="button"
              className={styles.sourceActionBtn}
              disabled={isBusy}
              onClick={onAddTextBlock}
              title="Coller un bloc de texte ou des notes brutes"
            >
              <Plus size={14} />
              <span>Coller texte</span>
            </button>

            <button
              type="button"
              className={styles.sourceActionBtn}
              disabled={isBusy}
              onClick={() => setShowLibraryPicker((v) => !v)}
              title="Sélectionner depuis Documents Illustrés ou Mes Vidéos"
            >
              <Library size={14} />
              <span>Bibliothèque</span>
            </button>
          </div>

          {showLibraryPicker && (
            <div className={styles.libraryPickerDrawer}>
              {availableVisualDocs.length === 0 && availableVideos.length === 0 ? (
                <span className={styles.fieldHint}>
                  Aucun Document Illustré ni vidéo sauvegardée disponible dans votre compte.
                </span>
              ) : (
                <>
                  {availableVisualDocs.map((doc) => (
                    <label key={doc.id} className={styles.libraryPickerItem}>
                      <input
                        type="checkbox"
                        checked={selectedVisualDocIds.includes(doc.id)}
                        onChange={() => onToggleVisualDoc(doc.id)}
                      />
                      <BookOpen size={13} />
                      <span className={styles.sourceChipTitle}>{doc.title}</span>
                    </label>
                  ))}
                  {availableVideos.map((vid) => (
                    <label key={vid.id} className={styles.libraryPickerItem}>
                      <input
                        type="checkbox"
                        checked={selectedVideoIds.includes(vid.id)}
                        onChange={() => onToggleVideo(vid.id)}
                      />
                      <Film size={13} />
                      <span className={styles.sourceChipTitle}>{vid.title}</span>
                    </label>
                  ))}
                </>
              )}
            </div>
          )}

          {/* Fichiers importés & éléments de bibliothèque sélectionnés */}
          {(uploadedFiles.length > 0 || selectedVisualDocIds.length > 0 || selectedVideoIds.length > 0) && (
            <div className={styles.sourceItemsList}>
              {uploadedFiles.map((att) => (
                <div key={att.id} className={styles.sourceChip}>
                  <div className={styles.sourceChipLeft}>
                    <FileText size={14} />
                    <span className={styles.sourceChipTitle} title={att.filename}>
                      {att.filename}
                    </span>
                  </div>
                  <span className={styles.sourceChipChars}>{formatCharCount(att.extracted_chars)}</span>
                  <button
                    type="button"
                    className={styles.deckDeleteBtn}
                    disabled={isBusy}
                    onClick={() => onRemoveUploadedFile(att.id)}
                    aria-label={`Retirer ${att.filename}`}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}

              {selectedVisualDocIds.map((docId) => {
                const doc = availableVisualDocs.find((d) => d.id === docId);
                if (!doc) return null;
                return (
                  <div key={doc.id} className={styles.sourceChip}>
                    <div className={styles.sourceChipLeft}>
                      <BookOpen size={14} />
                      <span className={styles.sourceChipTitle}>{doc.title}</span>
                    </div>
                    <span className={styles.sourceChipChars}>{doc.page_count} p.</span>
                    <button
                      type="button"
                      className={styles.deckDeleteBtn}
                      disabled={isBusy}
                      onClick={() => onToggleVisualDoc(doc.id)}
                      aria-label={`Retirer ${doc.title}`}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                );
              })}

              {selectedVideoIds.map((vidId) => {
                const vid = availableVideos.find((v) => v.id === vidId);
                if (!vid) return null;
                return (
                  <div key={vid.id} className={styles.sourceChip}>
                    <div className={styles.sourceChipLeft}>
                      <Film size={14} />
                      <span className={styles.sourceChipTitle}>{vid.title}</span>
                    </div>
                    <button
                      type="button"
                      className={styles.deckDeleteBtn}
                      disabled={isBusy}
                      onClick={() => onToggleVideo(vid.id)}
                      aria-label={`Retirer ${vid.title}`}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {/* Blocs de texte libre */}
          {textBlocks.map((block, idx) => (
            <div key={block.id} className={styles.textBlockCard}>
              <div className={styles.textBlockHeader}>
                <input
                  type="text"
                  className={styles.textBlockTitleInput}
                  value={block.title}
                  placeholder={`Note texte ${idx + 1}`}
                  disabled={isBusy}
                  onChange={(e) => onUpdateTextBlock(block.id, { title: e.target.value })}
                />
                <span className={styles.sourceChipChars}>{formatCharCount(block.content.length)}</span>
                <button
                  type="button"
                  className={styles.deckDeleteBtn}
                  disabled={isBusy}
                  onClick={() => onRemoveTextBlock(block.id)}
                  aria-label="Supprimer ce bloc de texte"
                >
                  <Trash2 size={13} />
                </button>
              </div>
              <textarea
                className={styles.textarea}
                rows={3}
                placeholder="Collez ici vos notes, chiffres, articles ou extraits..."
                value={block.content}
                disabled={isBusy}
                onChange={(e) => onUpdateTextBlock(block.id, { content: e.target.value })}
              />
            </div>
          ))}
        </div>

        {/* 3. Mode de rendu & Format façon NotebookLM */}
        <div className={styles.fieldGroup}>
          <span className={styles.fieldLabel}>Mode de rendu des diapositives</span>
          <div className={styles.segmented} role="radiogroup" aria-label="Mode de rendu">
            <button
              type="button"
              role="radio"
              aria-checked={renderMode === "visual_deck"}
              className={`${styles.segBtn} ${renderMode === "visual_deck" ? styles.segBtnActive : ""}`}
              disabled={isBusy}
              onClick={() => onChangeRenderMode("visual_deck")}
              title="Chaque slide est une planche graphique 16:9 intégrale composée par Nano Banana Pro (façon NotebookLM)"
            >
              Planches Visuelles 16:9
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={renderMode === "hybrid"}
              className={`${styles.segBtn} ${renderMode === "hybrid" ? styles.segBtnActive : ""}`}
              disabled={isBusy}
              onClick={() => onChangeRenderMode("hybrid")}
              title="Mise en page HTML/CSS nette et éditable accompagnée d'illustrations IA"
            >
              Diaporama Hybride
            </button>
          </div>
        </div>

        <div className={styles.fieldGroup}>
          <span className={styles.fieldLabel}>Densité & Format (NotebookLM)</span>
          <div className={styles.segmented} role="radiogroup" aria-label="Format de présentation">
            <button
              type="button"
              role="radio"
              aria-checked={deckFormat === "presenter"}
              className={`${styles.segBtn} ${deckFormat === "presenter" ? styles.segBtnActive : ""}`}
              disabled={isBusy}
              onClick={() => onChangeDeckFormat("presenter")}
            >
              Slides Conférencier
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={deckFormat === "detailed"}
              className={`${styles.segBtn} ${deckFormat === "detailed" ? styles.segBtnActive : ""}`}
              disabled={isBusy}
              onClick={() => onChangeDeckFormat("detailed")}
            >
              Deck Détaillé
            </button>
          </div>
        </div>

        <div className={styles.row2Cols}>
          <div className={styles.fieldGroup}>
            <span className={styles.fieldLabel}>Longueur</span>
            <div className={`${styles.segmented} ${styles.segmented3}`}>
              {(["short", "standard", "long"] as PresentationLengthPreset[]).map((len) => (
                <button
                  key={len}
                  type="button"
                  className={`${styles.segBtn} ${lengthPreset === len ? styles.segBtnActive : ""}`}
                  disabled={isBusy}
                  onClick={() => onChangeLengthPreset(len)}
                >
                  {len === "short" ? "5–7" : len === "standard" ? "8–11" : "12–16"}
                </button>
              ))}
            </div>
          </div>

          <div className={styles.fieldGroup}>
            <label htmlFor="pres-lang-select" className={styles.fieldLabel}>
              Langue
            </label>
            <select
              id="pres-lang-select"
              className={styles.selectInput}
              value={language}
              disabled={isBusy}
              onChange={(e) => onChangeLanguage(e.target.value)}
            >
              {LANGUAGES.map((l) => (
                <option key={l.value} value={l.value}>
                  {l.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* 4. Styles visuels prédéfinis */}
        <div className={styles.fieldGroup}>
          <div className={styles.fieldLabelRow}>
            <span className={styles.fieldLabel}>Style visuel prédéfini</span>
            <span className={styles.fieldHint}>8 directions artistiques</span>
          </div>
          <div className={styles.stylesGrid}>
            {(presets?.styles ?? []).map((st) => {
              const selected = st.id === stylePreset;
              return (
                <button
                  key={st.id}
                  type="button"
                  className={`${styles.styleCard} ${selected ? styles.styleCardActive : ""}`}
                  disabled={isBusy}
                  onClick={() => onChangeStylePreset(st.id)}
                >
                  <div className={styles.styleSwatchRow}>
                    <span className={styles.swatches}>
                      <span className={styles.swatchDot} style={{ backgroundColor: st.colors.bg }} />
                      <span className={styles.swatchDot} style={{ backgroundColor: st.colors.ink }} />
                      <span className={styles.swatchDot} style={{ backgroundColor: st.colors.accent }} />
                    </span>
                  </div>
                  <span className={styles.styleName}>{st.name}</span>
                  <span className={styles.styleTagline}>{st.tagline}</span>
                </button>
              );
            })}
          </div>
          <input
            type="text"
            className={styles.textInput}
            placeholder="Nuance visuelle optionnelle (ex. palette bleu marine & cuivre, illustrations isométriques...)"
            value={customStyle}
            disabled={isBusy}
            onChange={(e) => onChangeCustomStyle(e.target.value)}
          />
        </div>

        {/* 5. Double sélecteur de modèles (Nano Banana Pro par défaut) */}
        <div className={styles.fieldGroup}>
          <span className={styles.fieldLabel}>
            <ImagePlus size={14} />
            <span>Modèle Visuel (Génération des slides)</span>
          </span>
          <button
            type="button"
            className={styles.modelPickerBtn}
            disabled={isBusy}
            onClick={onOpenImageModelPicker}
          >
            <div className={styles.modelPickerMeta}>
              <span className={styles.modelPickerName}>
                {activeImageModelObj?.name ??
                  (isNanoBananaPro ? "Google : Nano Banana Pro (Gemini 3 Pro Image)" : imageModel)}
              </span>
              <span className={styles.modelPickerSub}>
                {isNanoBananaPro
                  ? "Recommandé · Google Cloud (Vertex AI)"
                  : activeImageModelObj?.pricing_text ?? "Cliquer pour changer de modèle image"}
              </span>
            </div>
            <ChevronRight size={15} />
          </button>
        </div>

        <div className={styles.fieldGroup}>
          <span className={styles.fieldLabel}>
            <Cpu size={14} />
            <span>Modèle Architecte (Synthèse & Storyboard)</span>
          </span>
          <button
            type="button"
            className={styles.modelPickerBtn}
            disabled={isBusy}
            onClick={onOpenTextModelPicker}
          >
            <div className={styles.modelPickerMeta}>
              <span className={styles.modelPickerName}>
                {activeTextModelObj?.name ?? (textModel || "Modèle par défaut")}
              </span>
              <span className={styles.modelPickerSub}>Structure le plan et la cohérence des slides</span>
            </div>
            <ChevronRight size={15} />
          </button>
        </div>
      </div>

      {/* Pied de panneau : Plan préalable OU Génération 1 clic */}
      <div className={styles.sourcesFooter}>
        {busyState === "streaming" ? (
          <button type="button" className={styles.dangerBtn} onClick={onAbortStream}>
            <Square size={14} />
            <span>Interrompre la génération en cours</span>
          </button>
        ) : (
          <div className={styles.footerBtnsRow}>
            <button
              type="button"
              className={styles.secondaryBtn}
              disabled={isBusy || uploadingFiles || !hasAnySource}
              onClick={onGeneratePlanOnly}
              title="Générer et pouvoir modifier le plan des diapositives avant de lancer les images"
            >
              {busyState === "planning" ? <LoaderCircle size={14} className={styles.spin} /> : <FileText size={14} />}
              <span>Vérifier le plan</span>
            </button>
            <button
              type="button"
              className={styles.primaryBtn}
              disabled={isBusy || uploadingFiles || !hasAnySource}
              onClick={onGenerateFullDeck}
              title="Générer directement le plan et toutes les diapositives 16:9"
            >
              <Sparkles size={14} />
              <span>Générer le deck</span>
            </button>
          </div>
        )}
      </div>
    </aside>
  );
}
