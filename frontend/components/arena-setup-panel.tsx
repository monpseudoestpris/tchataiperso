"use client";

import { useMemo, useRef, useState } from "react";
import {
  BookmarkPlus,
  Code2,
  Globe,
  ImagePlus,
  Paperclip,
  Play,
  Plus,
  Scale,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { ModelModal } from "@/components/model-modal";
import type { Model } from "@/lib/api";
import { errorMessage } from "@/lib/api-client";
import {
  ARENA_ACCEPTED_FILE_TYPES,
  ARENA_ACCEPTED_IMAGE_TYPES,
  extractArenaFile,
  isImageAttachment,
  type ArenaAttachment,
  type ArenaExecutionMode,
  type ArenaPanel,
  type ArenaPostureId,
  type ArenaPostureSpec,
  type ArenaPresetSpec,
  type ArenaReasoningEffort,
  type ArenaSeatConfig,
} from "@/lib/arena-api";
import {
  EFFORT_OPTIONS,
  groupModelsByProvider,
  pickDefaultModels,
} from "@/lib/arena-models-utils";
import styles from "./arena-studio.module.css";

interface ArenaSetupPanelProps {
  models: Model[];
  defaultModel: string;
  presets: ArenaPresetSpec[];
  postures: ArenaPostureSpec[];
  seatColors: string[];
  savedPanels: ArenaPanel[];
  minSeats: number;
  maxSeats: number;
  maxRounds: number;
  isSubmitting: boolean;
  initialPrompt?: string | null;
  onRefreshModels?: () => Promise<void>;
  onModelModalOpenChange?: (open: boolean) => void;
  onStartDebate: (payload: {
    topic: string;
    context_code: string;
    attachments: ArenaAttachment[];
    preset_kind: string;
    seats: ArenaSeatConfig[];
    judge_model: string;
    default_reasoning_effort: ArenaReasoningEffort;
    target_rounds: number;
    step_by_step: boolean;
    web_search_enabled: boolean;
    execution_mode: ArenaExecutionMode;
  }) => void;
  onSavePanel: (payload: {
    name: string;
    preset_kind: string;
    seats: ArenaSeatConfig[];
    judge_model: string;
    default_rounds: number;
    default_reasoning_effort: ArenaReasoningEffort;
  }) => Promise<void>;
  onDeletePanel: (panelId: string) => Promise<void>;
}

export function ArenaSetupPanel({
  models,
  defaultModel,
  presets,
  postures,
  seatColors,
  savedPanels,
  minSeats,
  maxSeats,
  maxRounds,
  isSubmitting,
  initialPrompt,
  onRefreshModels,
  onModelModalOpenChange,
  onStartDebate,
  onSavePanel,
  onDeletePanel,
}: ArenaSetupPanelProps) {
  const initialModels = pickDefaultModels(models, defaultModel, 3);
  const [presetKind, setPresetKind] = useState<string>("algorithm");
  const [topic, setTopic] = useState<string>(initialPrompt ?? "");
  const [showCodeBox, setShowCodeBox] = useState<boolean>(false);
  const [contextCode, setContextCode] = useState<string>("");
  const [attachments, setAttachments] = useState<ArenaAttachment[]>([]);
  const [webSearchEnabled, setWebSearchEnabled] = useState<boolean>(false);
  const [targetRounds, setTargetRounds] = useState<number>(2);
  const [stepByStep, setStepByStep] = useState<boolean>(false);
  const [executionMode, setExecutionMode] = useState<ArenaExecutionMode>("sequential");
  const [defaultEffort, setDefaultEffort] = useState<ArenaReasoningEffort>("high");
  const [judgeModel, setJudgeModel] = useState<string>(initialModels[0] || defaultModel);
  const [seats, setSeats] = useState<ArenaSeatConfig[]>(() => [
    {
      id: "seat_1",
      label: "Formaliste",
      model: initialModels[0] || defaultModel,
      posture: "formalist",
      reasoning_effort: "auto",
      color: seatColors[0] || "#4f46e5",
    },
    {
      id: "seat_2",
      label: "Contre-exemples",
      model: initialModels[1] || defaultModel,
      posture: "skeptic",
      reasoning_effort: "auto",
      color: seatColors[1] || "#0891b2",
    },
    {
      id: "seat_3",
      label: "Pragmatique",
      model: initialModels[2] || defaultModel,
      posture: "pragmatist",
      reasoning_effort: "auto",
      color: seatColors[2] || "#d97706",
    },
  ]);

  const [panelNameInput, setPanelNameInput] = useState<string>("");
  const [savingPanel, setSavingPanel] = useState<boolean>(false);
  const [uploadingFile, setUploadingFile] = useState<boolean>(false);
  const [uploadError, setUploadError] = useState<string>("");
  const [modelPickerTarget, setModelPickerTarget] = useState<
    { kind: "seat"; seatId: string } | { kind: "judge" } | null
  >(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);

  const modelOptions = useMemo<Model[]>(
    () =>
      models.length > 0
        ? models
        : [
            {
              id: defaultModel || "google/gemini-4-hydrogen",
              name: defaultModel || "Google: Gemini 4 Hydrogen",
              vision: false,
            },
          ],
    [models, defaultModel]
  );

  const groupedModels = useMemo(() => groupModelsByProvider(modelOptions), [modelOptions]);

  const openModelPicker = (target: { kind: "seat"; seatId: string } | { kind: "judge" }) => {
    setModelPickerTarget(target);
    onModelModalOpenChange?.(true);
  };

  const closeModelPicker = () => {
    setModelPickerTarget(null);
    onModelModalOpenChange?.(false);
  };

  const activePickerModelId =
    modelPickerTarget?.kind === "judge"
      ? judgeModel
      : modelPickerTarget?.kind === "seat"
        ? seats.find((s) => s.id === modelPickerTarget.seatId)?.model ?? defaultModel
        : defaultModel;

  const applyPreset = (preset: ArenaPresetSpec) => {
    setPresetKind(preset.id);
    setTargetRounds(preset.default_rounds);
    setDefaultEffort(preset.default_reasoning_effort);
    const chosen = pickDefaultModels(models, defaultModel, preset.seat_postures.length);
    setSeats(
      preset.seat_postures.map((posture, idx) => ({
        id: `seat_${idx + 1}`,
        label: preset.seat_labels[idx] || `Modèle #${idx + 1}`,
        model: chosen[idx] || defaultModel,
        posture,
        reasoning_effort: "auto",
        color: seatColors[idx % seatColors.length] || "#4f46e5",
      }))
    );
  };

  const applySavedPanel = (panel: ArenaPanel) => {
    setPresetKind(panel.preset_kind || "custom");
    setTargetRounds(panel.default_rounds || 2);
    setDefaultEffort(panel.default_reasoning_effort || "medium");
    if (panel.judge_model) setJudgeModel(panel.judge_model);
    if (panel.seats.length >= minSeats) {
      setSeats(panel.seats.map((s, idx) => ({ ...s, id: s.id || `seat_${idx + 1}` })));
    }
  };

  const addSeat = () => {
    if (seats.length >= maxSeats) return;
    const nextIdx = seats.length;
    const picked = pickDefaultModels(models, defaultModel, nextIdx + 1);
    const usedIds = new Set(seats.map((s) => s.model));
    const candidate = picked.find((id) => !usedIds.has(id)) || picked[nextIdx] || defaultModel;
    setSeats((prev) => [
      ...prev,
      {
        id: `seat_${Date.now()}_${nextIdx + 1}`,
        label: `Modèle #${nextIdx + 1}`,
        model: candidate,
        posture: "alternative",
        reasoning_effort: "auto",
        color: seatColors[nextIdx % seatColors.length] || "#7c3aed",
      },
    ]);
  };

  const removeSeat = (seatId: string) => {
    if (seats.length <= minSeats) return;
    setSeats((prev) => prev.filter((s) => s.id !== seatId));
  };

  const updateSeat = (seatId: string, patch: Partial<ArenaSeatConfig>) => {
    setSeats((prev) => prev.map((s) => (s.id === seatId ? { ...s, ...patch } : s)));
  };

  const uploadFiles = async (files: File[]) => {
    if (files.length === 0) return;
    setUploadError("");
    setUploadingFile(true);
    try {
      const remaining = Math.max(0, 5 - attachments.length);
      const toRead = files.slice(0, remaining);
      const added: ArenaAttachment[] = [];
      for (const file of toRead) {
        try {
          const extracted = await extractArenaFile(file);
          added.push({
            filename: extracted.filename,
            content: extracted.content,
            mime_type: extracted.mime_type,
            ...(extracted.image_data_url ? { image_data_url: extracted.image_data_url } : {}),
          });
        } catch (err) {
          setUploadError(`« ${file.name} » : ${errorMessage(err)}`);
        }
      }
      if (added.length > 0) {
        setAttachments((prev) => [...prev, ...added].slice(0, 5));
      }
    } finally {
      setUploadingFile(false);
    }
  };

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    await uploadFiles(files);
  };

  const handleTopicPaste = (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(event.clipboardData?.items ?? []);
    const pastedImages: File[] = [];
    for (const item of items) {
      if (item.kind === "file" && item.type.startsWith("image/")) {
        const blob = item.getAsFile();
        if (blob) {
          const ext = blob.type === "image/webp" ? "webp" : blob.type === "image/jpeg" ? "jpg" : "png";
          const name = blob.name && blob.name !== "image.png" ? blob.name : `capture-${Date.now()}.${ext}`;
          pastedImages.push(new File([blob], name, { type: blob.type || "image/png" }));
        }
      }
    }
    if (pastedImages.length > 0) {
      if (!event.clipboardData?.getData("text/plain")) {
        event.preventDefault();
      }
      void uploadFiles(pastedImages);
    }
  };

  const hasUndescribedImageAttachments = useMemo(
    () => attachments.some((att) => isImageAttachment(att) && !att.content.trim()),
    [attachments]
  );

  const nonVisionSeatLabels = useMemo(() => {
    if (!hasUndescribedImageAttachments || models.length === 0) return [];
    const byId = new Map(models.map((m) => [m.id, m]));
    const missing: string[] = [];
    for (const seat of seats) {
      const info = byId.get(seat.model);
      if (info && info.vision === false) {
        missing.push(seat.label || seat.model);
      }
    }
    const judgeInfo = byId.get(judgeModel);
    if (judgeInfo && judgeInfo.vision === false) {
      missing.push("Juge");
    }
    return missing;
  }, [hasUndescribedImageAttachments, models, seats, judgeModel]);

  const handleSaveCurrentPanel = async () => {
    const trimmed = panelNameInput.trim();
    if (!trimmed) return;
    setSavingPanel(true);
    try {
      await onSavePanel({
        name: trimmed,
        preset_kind: presetKind,
        seats,
        judge_model: judgeModel,
        default_rounds: targetRounds,
        default_reasoning_effort: defaultEffort,
      });
      setPanelNameInput("");
    } finally {
      setSavingPanel(false);
    }
  };

  const canSubmit = topic.trim().length >= 3 && seats.length >= minSeats && !isSubmitting && !uploadingFile;

  return (
    <div className={styles.setupGrid}>
      {/* Presets 1-clic & Panels favoris */}
      <section className={styles.sectionCard}>
        <div className={styles.sectionHeader}>
          <h3 className={styles.sectionTitle}>
            <Sparkles size={16} /> Presets de confrontation
          </h3>
        </div>
        <div className={styles.presetRow}>
          {presets.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className={`${styles.presetCard} ${presetKind === preset.id ? styles.presetCardActive : ""}`}
              onClick={() => applyPreset(preset)}
            >
              <div className={styles.presetLabel}>{preset.label}</div>
              <div className={styles.presetDesc}>{preset.description}</div>
            </button>
          ))}
        </div>

        {savedPanels.length > 0 && (
          <div className={styles.attachmentsRow}>
            <span className={styles.fieldLabel}>Panels favoris :</span>
            {savedPanels.map((panel) => (
              <span key={panel.id} className={styles.attachmentChip}>
                <button
                  type="button"
                  className={`${styles.btnGhost} ${styles.btnSm}`}
                  onClick={() => applySavedPanel(panel)}
                >
                  {panel.name} ({panel.seats.length})
                </button>
                <button
                  type="button"
                  className={styles.btnGhost}
                  aria-label={`Supprimer le panel ${panel.name}`}
                  onClick={() => void onDeletePanel(panel.id)}
                  style={{ padding: 2 }}
                >
                  <X size={13} />
                </button>
              </span>
            ))}
          </div>
        )}
      </section>

      {/* Sujet, Code & Pièces jointes */}
      <section className={styles.sectionCard}>
        <div className={styles.sectionHeader}>
          <h3 className={styles.sectionTitle}>Sujet, algorithme ou problème à confronter</h3>
          <div className={styles.attachmentsRow}>
            <button
              type="button"
              className={`${styles.btn} ${styles.btnSm}`}
              onClick={() => setShowCodeBox((v) => !v)}
            >
              <Code2 size={14} /> {showCodeBox ? "Masquer le code" : "Ajouter du code / spec"}
            </button>
            <button
              type="button"
              className={`${styles.btn} ${styles.btnSm}`}
              onClick={() => imageInputRef.current?.click()}
              disabled={attachments.length >= 5 || uploadingFile}
              title="Joindre une image (PNG, JPEG, WebP) ou collez directement une capture (Ctrl+V)"
            >
              <ImagePlus size={14} />{" "}
              {uploadingFile ? "OCR / Vision…" : "Image"}
            </button>
            <input
              ref={imageInputRef}
              type="file"
              accept={ARENA_ACCEPTED_IMAGE_TYPES}
              multiple
              hidden
              onChange={(e) => void handleFileChange(e)}
            />
            <button
              type="button"
              className={`${styles.btn} ${styles.btnSm}`}
              onClick={() => fileInputRef.current?.click()}
              disabled={attachments.length >= 5 || uploadingFile}
            >
              <Paperclip size={14} />{" "}
              {uploadingFile ? "Extraction…" : `Joindre PDF / DOC / Texte (${attachments.length}/5)`}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept={ARENA_ACCEPTED_FILE_TYPES}
              multiple
              hidden
              onChange={(e) => void handleFileChange(e)}
            />
          </div>
        </div>

        <textarea
          className={styles.textarea}
          placeholder="Ex. : Quelle structure de données choisir pour un index de séries temporelles local à 100k pts/s ? Vous pouvez aussi coller une image (Ctrl+V)..."
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
          onPaste={handleTopicPaste}
          rows={3}
        />

        {showCodeBox && (
          <textarea
            className={`${styles.textarea} ${styles.codeArea}`}
            placeholder="Collez ici un algorithme, un extrait de code, un schéma ou des contraintes formelles…"
            value={contextCode}
            onChange={(e) => setContextCode(e.target.value)}
            rows={5}
          />
        )}

        {uploadError && <div className={styles.errorBanner}>{uploadError}</div>}

        {attachments.length > 0 && (
          <div className={styles.attachmentsRow}>
            {attachments.map((att, idx) =>
              isImageAttachment(att) ? (
                <span
                  key={`${att.filename}-${idx}`}
                  className={styles.attachmentImageChip}
                  title={att.content ? `Relevé OCR / Vision (${att.content.length} car.) : ${att.content.slice(0, 220)}` : att.filename}
                >
                  <img
                    src={att.image_data_url}
                    alt={att.filename}
                    className={styles.attachmentThumb}
                  />
                  <span>
                    {att.filename}
                    {att.content.trim()
                      ? ` · OCR/Vision (${att.content.length >= 1000 ? `${(att.content.length / 1000).toFixed(1)}k` : att.content.length} car.)`
                      : ""}
                  </span>
                  <button
                    type="button"
                    className={styles.btnGhost}
                    aria-label={`Retirer ${att.filename}`}
                    onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                    style={{ padding: 2 }}
                  >
                    <X size={12} />
                  </button>
                </span>
              ) : (
                <span key={`${att.filename}-${idx}`} className={styles.attachmentChip}>
                  <Paperclip size={12} /> {att.filename} ({Math.ceil(att.content.length / 1000)}k car.)
                  <button
                    type="button"
                    className={styles.btnGhost}
                    aria-label={`Retirer ${att.filename}`}
                    onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                    style={{ padding: 2 }}
                  >
                    <X size={12} />
                  </button>
                </span>
              )
            )}
          </div>
        )}

        {nonVisionSeatLabels.length > 0 && (
          <div className={styles.visionHint}>
            Note : {nonVisionSeatLabels.join(", ")} ne supporte{nonVisionSeatLabels.length > 1 ? "nt" : ""} pas
            la vision directe et s&apos;appuiera{nonVisionSeatLabels.length > 1 ? "ont" : ""} sur le texte et les
            descriptions des autres modèles.
          </div>
        )}
      </section>

      {/* Panel de 2 à 6 modèles */}
      <section className={styles.sectionCard}>
        <div className={styles.sectionHeader}>
          <h3 className={styles.sectionTitle}>
            <Scale size={16} /> Modèles participants ({seats.length}/{maxSeats})
          </h3>
          <div className={styles.attachmentsRow}>
            <input
              type="text"
              className={styles.input}
              placeholder="Nom pour sauver ce panel…"
              value={panelNameInput}
              onChange={(e) => setPanelNameInput(e.target.value)}
              style={{ width: 200, padding: "5px 10px", fontSize: "0.78rem" }}
            />
            <button
              type="button"
              className={`${styles.btn} ${styles.btnSm}`}
              onClick={() => void handleSaveCurrentPanel()}
              disabled={!panelNameInput.trim() || savingPanel}
            >
              <BookmarkPlus size={14} /> Sauver
            </button>
            <button
              type="button"
              className={`${styles.btnPrimary} ${styles.btnSm}`}
              onClick={addSeat}
              disabled={seats.length >= maxSeats}
            >
              <Plus size={14} /> Ajouter un modèle
            </button>
          </div>
        </div>

        <div className={styles.seatsList}>
          {seats.map((seat, idx) => (
            <div key={seat.id} className={styles.seatEditor}>
              <div className={styles.seatEditorHead}>
                <span className={styles.seatDot} style={{ backgroundColor: seat.color }} />
                <input
                  type="text"
                  className={styles.input}
                  value={seat.label}
                  onChange={(e) => updateSeat(seat.id, { label: e.target.value })}
                  placeholder={`Modèle #${idx + 1}`}
                  aria-label={`Nom du siège ${idx + 1}`}
                  style={{ padding: "5px 8px", fontSize: "0.82rem", fontWeight: 600 }}
                />
                {seats.length > minSeats && (
                  <button
                    type="button"
                    className={`${styles.btnGhost} ${styles.btnSm}`}
                    onClick={() => removeSeat(seat.id)}
                    aria-label={`Retirer ${seat.label}`}
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>

              <div className={styles.fieldLabel}>
                <span>Modèle IA</span>
                <div className={styles.modelSelectRow}>
                  <select
                    className={styles.select}
                    value={seat.model}
                    onChange={(e) => updateSeat(seat.id, { model: e.target.value })}
                    aria-label={`Modèle IA pour ${seat.label}`}
                  >
                    {groupedModels.map((group) => (
                      <optgroup key={group.provider} label={group.provider}>
                        {group.items.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.label}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                  <button
                    type="button"
                    className={styles.modelCatalogBtn}
                    onClick={() => openModelPicker({ kind: "seat", seatId: seat.id })}
                    aria-label={`Ouvrir le catalogue complet des modèles pour ${seat.label}`}
                    title="Ouvrir le catalogue complet des modèles (recherche, favoris, prix)"
                  >
                    <Search size={15} />
                  </button>
                </div>
              </div>

              <div className={styles.fieldRow}>
                <label className={styles.fieldLabel}>
                  Posture épistémique
                  <select
                    className={styles.select}
                    value={seat.posture}
                    onChange={(e) => updateSeat(seat.id, { posture: e.target.value as ArenaPostureId })}
                  >
                    {postures.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.short_label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className={styles.fieldLabel}>
                  Réflexion (siège)
                  <select
                    className={styles.select}
                    value={seat.reasoning_effort}
                    onChange={(e) =>
                      updateSeat(seat.id, { reasoning_effort: e.target.value as ArenaReasoningEffort })
                    }
                  >
                    {EFFORT_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.value === "auto" ? `Global (${defaultEffort})` : opt.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </div>
          ))}
          {seats.length < maxSeats && (
            <button
              type="button"
              className={styles.addSeatCard}
              onClick={addSeat}
            >
              <Plus size={20} />
              <span>Ajouter un modèle ({seats.length}/{maxSeats})</span>
            </button>
          )}
        </div>
      </section>

      {/* Paramètres de déroulement & Lancement */}
      <section className={styles.sectionCard}>
        <div className={styles.controlsRow}>
          <div className={styles.fieldLabel}>
            <span>Modèle Juge (Verdict final)</span>
            <div className={styles.modelSelectRow}>
              <select
                className={styles.select}
                value={judgeModel}
                onChange={(e) => setJudgeModel(e.target.value)}
                aria-label="Modèle Juge pour le verdict final"
              >
                {groupedModels.map((group) => (
                  <optgroup key={group.provider} label={group.provider}>
                    {group.items.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.label}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
              <button
                type="button"
                className={styles.modelCatalogBtn}
                onClick={() => openModelPicker({ kind: "judge" })}
                aria-label="Ouvrir le catalogue complet pour le modèle Juge"
                title="Ouvrir le catalogue complet des modèles (recherche, favoris, prix)"
              >
                <Search size={15} />
              </button>
            </div>
          </div>

          <label className={styles.fieldLabel}>
            Effort de réflexion global
            <select
              className={styles.select}
              value={defaultEffort}
              onChange={(e) => setDefaultEffort(e.target.value as ArenaReasoningEffort)}
            >
              {EFFORT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>

          <label className={styles.fieldLabel}>
            Mode de discussion
            <select
              className={styles.select}
              value={executionMode}
              onChange={(e) => setExecutionMode(e.target.value as ArenaExecutionMode)}
            >
              <option value="sequential">Tour par tour (1 → 2 → 3…)</option>
              <option value="parallel">Parallèle (à l&apos;aveugle)</option>
            </select>
          </label>

          <label className={styles.fieldLabel}>
            Rounds initiaux (1 à {maxRounds})
            <input
              type="number"
              min={1}
              max={maxRounds}
              className={styles.input}
              value={targetRounds}
              onChange={(e) =>
                setTargetRounds(Math.max(1, Math.min(maxRounds, Number(e.target.value) || 1)))
              }
            />
          </label>

          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <label className={styles.toggleRow}>
              <input
                type="checkbox"
                checked={stepByStep}
                onChange={(e) => setStepByStep(e.target.checked)}
              />
              Mode Pas à pas (pause après chaque round)
            </label>
            <label className={styles.toggleRow}>
              <input
                type="checkbox"
                checked={webSearchEnabled}
                onChange={(e) => setWebSearchEnabled(e.target.checked)}
              />
              <Globe size={14} /> Recherche Web (SearXNG) au Round 1
            </label>
          </div>
        </div>

        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 4 }}>
          <button
            type="button"
            className={styles.btnPrimary}
            disabled={!canSubmit}
            onClick={() =>
              onStartDebate({
                topic: topic.trim(),
                context_code: contextCode,
                attachments,
                preset_kind: presetKind,
                seats,
                judge_model: judgeModel,
                default_reasoning_effort: defaultEffort,
                target_rounds: targetRounds,
                step_by_step: stepByStep,
                web_search_enabled: webSearchEnabled,
                execution_mode: executionMode,
              })
            }
          >
            <Play size={15} /> Lancer la confrontation ({seats.length} modèles · {targetRounds} round
            {targetRounds > 1 ? "s" : ""})
          </button>
        </div>
      </section>

      {modelPickerTarget && (
        <ModelModal
          currentModel={activePickerModelId}
          models={modelOptions}
          serverDefaultModel={defaultModel}
          onSelectModel={(modelId) => {
            if (modelPickerTarget.kind === "judge") {
              setJudgeModel(modelId);
            } else {
              updateSeat(modelPickerTarget.seatId, { model: modelId });
            }
            closeModelPicker();
          }}
          onClose={closeModelPicker}
          onRefreshModels={onRefreshModels}
        />
      )}
    </div>
  );
}
