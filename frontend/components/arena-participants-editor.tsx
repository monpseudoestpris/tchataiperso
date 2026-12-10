"use client";

import { useMemo, useState } from "react";
import { Check, ChevronDown, ChevronRight, Plus, Search, Trash2, Users } from "lucide-react";
import { ModelModal } from "@/components/model-modal";
import type { Model } from "@/lib/api";
import { errorMessage } from "@/lib/api-client";
import type {
  ArenaPostureId,
  ArenaPostureSpec,
  ArenaReasoningEffort,
  ArenaSeatConfig,
} from "@/lib/arena-api";
import {
  EFFORT_OPTIONS,
  groupModelsByProvider,
  pickDefaultModels,
} from "@/lib/arena-models-utils";
import styles from "./arena-studio.module.css";

interface ArenaParticipantsEditorProps {
  seats: ArenaSeatConfig[];
  defaultEffort: ArenaReasoningEffort;
  models: Model[];
  defaultModel: string;
  postures: ArenaPostureSpec[];
  seatColors: string[];
  minSeats: number;
  maxSeats: number;
  disabled?: boolean;
  onSaveSeats: (nextSeats: ArenaSeatConfig[]) => Promise<void>;
  onRefreshModels?: () => Promise<void>;
  onModelModalOpenChange?: (open: boolean) => void;
}

export function ArenaParticipantsEditor({
  seats,
  defaultEffort,
  models,
  defaultModel,
  postures,
  seatColors,
  minSeats,
  maxSeats,
  disabled = false,
  onSaveSeats,
  onRefreshModels,
  onModelModalOpenChange,
}: ArenaParticipantsEditorProps) {
  const [open, setOpen] = useState<boolean>(false);
  const [draftSeats, setDraftSeats] = useState<ArenaSeatConfig[]>(seats);
  const [saving, setSaving] = useState<boolean>(false);
  const [saveMessage, setSaveMessage] = useState<string>("");
  const [saveError, setSaveError] = useState<string>("");
  const [pickerSeatId, setPickerSeatId] = useState<string | null>(null);

  const modelOptions = useMemo<Model[]>(() => {
    const base =
      models.length > 0
        ? models
        : [
            {
              id: defaultModel || "google/gemini-4-neon",
              name: defaultModel || "Google: Gemini 4 Neon",
              vision: false,
            },
          ];
    const known = new Set(base.map((m) => m.id));
    const extras: Model[] = [];
    for (const s of draftSeats) {
      if (s.model && !known.has(s.model)) {
        known.add(s.model);
        extras.push({ id: s.model, name: s.model, vision: false });
      }
    }
    return extras.length > 0 ? [...extras, ...base] : base;
  }, [models, defaultModel, draftSeats]);

  const groupedModels = useMemo(() => groupModelsByProvider(modelOptions), [modelOptions]);

  const handleToggleOpen = () => {
    if (!open) {
      setDraftSeats(seats.map((s) => ({ ...s })));
      setSaveMessage("");
      setSaveError("");
    }
    setOpen((v) => !v);
  };

  const openPickerFor = (seatId: string) => {
    setPickerSeatId(seatId);
    onModelModalOpenChange?.(true);
  };

  const closePicker = () => {
    setPickerSeatId(null);
    onModelModalOpenChange?.(false);
  };

  const addSeat = () => {
    if (draftSeats.length >= maxSeats) return;
    const nextIdx = draftSeats.length;
    const picked = pickDefaultModels(models, defaultModel, nextIdx + 1);
    const usedIds = new Set(draftSeats.map((s) => s.model));
    const candidate = picked.find((id) => !usedIds.has(id)) || picked[nextIdx] || defaultModel;
    setDraftSeats((prev) => [
      ...prev,
      {
        id: `seat_${Date.now()}_${nextIdx + 1}`,
        label: `Intervenant #${nextIdx + 1}`,
        model: candidate,
        posture: "alternative",
        reasoning_effort: "auto",
        color: seatColors[nextIdx % seatColors.length] || "#7c3aed",
      },
    ]);
    setSaveMessage("");
  };

  const removeSeat = (seatId: string) => {
    if (draftSeats.length <= minSeats) return;
    setDraftSeats((prev) => prev.filter((s) => s.id !== seatId));
    setSaveMessage("");
  };

  const updateSeat = (seatId: string, patch: Partial<ArenaSeatConfig>) => {
    setDraftSeats((prev) => prev.map((s) => (s.id === seatId ? { ...s, ...patch } : s)));
    setSaveMessage("");
  };

  const isDirty = useMemo(() => {
    if (draftSeats.length !== seats.length) return true;
    return draftSeats.some((s, idx) => {
      const orig = seats[idx];
      return (
        !orig ||
        s.id !== orig.id ||
        s.label !== orig.label ||
        s.model !== orig.model ||
        s.posture !== orig.posture ||
        s.reasoning_effort !== orig.reasoning_effort
      );
    });
  }, [draftSeats, seats]);

  const handleSave = async () => {
    if (draftSeats.length < minSeats || draftSeats.length > maxSeats) return;
    setSaving(true);
    setSaveError("");
    setSaveMessage("");
    try {
      await onSaveSeats(draftSeats);
      setSaveMessage("Intervenants mis à jour pour les prochains rounds.");
    } catch (err) {
      setSaveError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const activePickerModel =
    pickerSeatId ? draftSeats.find((s) => s.id === pickerSeatId)?.model ?? defaultModel : defaultModel;

  return (
    <section className={styles.participantsEditor}>
      <button
        type="button"
        className={styles.participantsEditorToggle}
        onClick={handleToggleOpen}
        aria-expanded={open}
        disabled={disabled}
      >
        <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
          <Users size={15} />
          <strong>
            Intervenants du débat ({seats.length}/{maxSeats})
          </strong>
          <span className={styles.durationTag}>
            Ajouter, remplacer ou modifier des modèles pour les prochains rounds
          </span>
        </span>
        {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
      </button>

      {open && (
        <div className={styles.participantsEditorBody}>
          <div className={styles.seatsList}>
            {draftSeats.map((seat, idx) => (
              <div key={seat.id} className={styles.seatEditor}>
                <div className={styles.seatEditorHead}>
                  <span className={styles.seatDot} style={{ backgroundColor: seat.color }} />
                  <input
                    type="text"
                    className={styles.input}
                    value={seat.label}
                    onChange={(e) => updateSeat(seat.id, { label: e.target.value })}
                    placeholder={`Modèle #${idx + 1}`}
                    aria-label={`Nom de l'intervenant ${idx + 1}`}
                    style={{ padding: "5px 8px", fontSize: "0.8rem", fontWeight: 600 }}
                  />
                  {draftSeats.length > minSeats && (
                    <button
                      type="button"
                      className={`${styles.btnGhost} ${styles.btnSm}`}
                      onClick={() => removeSeat(seat.id)}
                      aria-label={`Retirer ${seat.label}`}
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>

                <div className={styles.modelSelectRow}>
                  <select
                    className={styles.select}
                    value={seat.model}
                    onChange={(e) => updateSeat(seat.id, { model: e.target.value })}
                    aria-label={`Modèle IA pour ${seat.label}`}
                    style={{ padding: "6px 9px", fontSize: "0.8rem" }}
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
                    onClick={() => openPickerFor(seat.id)}
                    aria-label={`Catalogue des modèles pour ${seat.label}`}
                    title="Ouvrir le catalogue complet des modèles"
                    style={{ height: 32, width: 32 }}
                  >
                    <Search size={14} />
                  </button>
                </div>

                <div className={styles.fieldRow}>
                  <select
                    className={styles.select}
                    value={seat.posture}
                    onChange={(e) => updateSeat(seat.id, { posture: e.target.value as ArenaPostureId })}
                    aria-label={`Posture de ${seat.label}`}
                    style={{ padding: "5px 8px", fontSize: "0.78rem" }}
                  >
                    {postures.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.short_label}
                      </option>
                    ))}
                  </select>

                  <select
                    className={styles.select}
                    value={seat.reasoning_effort}
                    onChange={(e) =>
                      updateSeat(seat.id, { reasoning_effort: e.target.value as ArenaReasoningEffort })
                    }
                    aria-label={`Effort de réflexion de ${seat.label}`}
                    style={{ padding: "5px 8px", fontSize: "0.78rem" }}
                  >
                    {EFFORT_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.value === "auto" ? `Global (${defaultEffort})` : opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            ))}

            {draftSeats.length < maxSeats && (
              <button
                type="button"
                className={styles.addSeatCard}
                onClick={addSeat}
              >
                <Plus size={18} />
                <span>Ajouter un modèle ({draftSeats.length}/{maxSeats})</span>
              </button>
            )}
          </div>

          {saveError && <div className={styles.errorBanner}>{saveError}</div>}
          {saveMessage && <div className={styles.visionHint}>{saveMessage}</div>}

          <div className={styles.interventionActions}>
            <span className={styles.durationTag}>
              Les rounds déjà terminés restent intacts ; les nouveaux intervenants participeront dès le prochain round.
            </span>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              {isDirty && (
                <button
                  type="button"
                  className={`${styles.btnGhost} ${styles.btnSm}`}
                  onClick={() => {
                    setDraftSeats(seats.map((s) => ({ ...s })));
                    setSaveError("");
                  }}
                >
                  Annuler
                </button>
              )}
              <button
                type="button"
                className={`${styles.btnPrimary} ${styles.btnSm}`}
                disabled={!isDirty || saving}
                onClick={() => void handleSave()}
              >
                <Check size={14} /> {saving ? "Enregistrement…" : "Enregistrer les intervenants"}
              </button>
            </div>
          </div>
        </div>
      )}

      {pickerSeatId && (
        <ModelModal
          currentModel={activePickerModel}
          models={modelOptions}
          serverDefaultModel={defaultModel}
          onSelectModel={(modelId) => {
            updateSeat(pickerSeatId, { model: modelId });
            closePicker();
          }}
          onClose={closePicker}
          onRefreshModels={onRefreshModels}
        />
      )}
    </section>
  );
}
