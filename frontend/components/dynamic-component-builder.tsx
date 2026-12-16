"use client";

import {
  Check,
  ChevronDown,
  Code2,
  Eye,
  History,
  LoaderCircle,
  Plus,
  Puzzle,
  Save,
  Sparkles,
  Star,
  Trash2,
  Wand2,
} from "lucide-react";
import { useMemo, useState } from "react";
import {
  ActiveCapabilityBricksConfig,
  ChatBrickCard,
  InputBrickCard,
  UiBrickCard,
} from "./dynamic-component-brick-cards";
import { DynamicComponentDesignEditor } from "./dynamic-component-design-editor";
import { ComponentIcon } from "./dynamic-component-renderer";
import { ModelModal } from "./model-modal";
import { useModelFavorites } from "@/lib/model-favorites";
import {
  CAPABILITY_BRICK_SPECS,
  COMPONENT_CATEGORIES,
  errorMessage,
  INPUT_BRICK_SPECS,
  interviewComponentWizard,
  TRAVEL_STYLE_OPTIONS,
  UI_BRICK_SPECS,
  type ComponentAccentTone,
  type ComponentCapabilityBrick,
  type ComponentCapabilityId,
  type ComponentCategory,
  type ComponentIconKey,
  type ComponentInputBrick,
  type ComponentInputType,
  type ComponentManifest,
  type ComponentUiBrick,
  type ComponentUiBrickKind,
  type ComponentWizardQuestion,
  type DynamicComponentDetail,
  type DynamicComponentSummary,
  type Model,
} from "@/lib/api";
import styles from "./dynamic-components-modal.module.css";

const ICON_CHOICES: { id: ComponentIconKey; label: string }[] = [
  { id: "puzzle", label: "Puzzle" },
  { id: "sparkles", label: "Éclat IA" },
  { id: "radar", label: "Radar" },
  { id: "trending-up", label: "Finance" },
  { id: "compass", label: "Veille" },
  { id: "book-open", label: "Document" },
  { id: "graduation-cap", label: "Coach" },
  { id: "bot", label: "Agent" },
  { id: "layers", label: "Sous-carte" },
  { id: "bar-chart-3", label: "Histogramme" },
  { id: "line-chart", label: "Courbes" },
  { id: "pie-chart", label: "Donut" },
  { id: "brain", label: "Révision" },
  { id: "pen-tool", label: "Texte à trous" },
  { id: "award", label: "Examen" },
  { id: "map-pin", label: "Carte GPS" },
  { id: "git-branch", label: "Mind Map" },
  { id: "list-checks", label: "Checklist" },
];

const ACCENT_CHOICES: { id: ComponentAccentTone; label: string }[] = [
  { id: "accent", label: "Indigo" },
  { id: "info", label: "Océan" },
  { id: "emerald", label: "Émeraude" },
  { id: "amber", label: "Ambre" },
  { id: "crimson", label: "Carmin" },
];

export interface EditableComponentDraft {
  name: string;
  tagline: string;
  description: string;
  category: ComponentCategory | string;
  icon: ComponentIconKey | string;
  accent_tone: ComponentAccentTone | string;
  mission: string;
  system_prompt: string;
  model: string;
  creativity: number;
  render_mode: "native" | "custom_html";
  is_reusable_card: boolean;
  is_shared_template: boolean;
  manifest: ComponentManifest;
}

export interface DynamicComponentBuilderProps {
  draft: EditableComponentDraft;
  savedComponent: DynamicComponentDetail | null;
  initialMode?: "wizard" | "bricks";
  initialWizardPrompt?: string;
  reusableComponents: DynamicComponentSummary[];
  models: Model[];
  currentModel?: string;
  onRefreshModels?: () => Promise<void>;
  saving: boolean;
  generatingUi: boolean;
  onChange: (next: EditableComponentDraft) => void;
  onSave: (overrideDraft?: EditableComponentDraft) => Promise<unknown>;
  onGenerateCustomUi: (designNotes: string) => Promise<void>;
  onRestoreVersion: (versionNumber: number) => Promise<void>;
}

export function DynamicComponentBuilder({
  draft,
  savedComponent,
  initialMode = "bricks",
  initialWizardPrompt = "",
  reusableComponents,
  models,
  currentModel,
  onRefreshModels,
  saving,
  generatingUi,
  onChange,
  onSave,
  onGenerateCustomUi,
  onRestoreVersion,
}: DynamicComponentBuilderProps) {
  const [mode, setMode] = useState<"wizard" | "bricks">(initialMode);
  const [legoTab, setLegoTab] = useState<
    "mission" | "inputs" | "caps" | "ui" | "design" | "advanced"
  >("mission");

  // Wizard state
  const [wizardPrompt, setWizardPrompt] = useState(initialWizardPrompt);
  const [wizardMessages, setWizardMessages] = useState<
    { role: "user" | "assistant"; content: string }[]
  >([]);
  const [wizardAssistantMsg, setWizardAssistantMsg] = useState("");
  const [wizardQuestions, setWizardQuestions] = useState<ComponentWizardQuestion[]>([]);
  const [wizardAnswers, setWizardAnswers] = useState<Record<string, string[]>>({});
  const [wizardNote, setWizardNote] = useState("");
  const [wizardBusy, setWizardBusy] = useState(false);
  const [wizardError, setWizardError] = useState<string | null>(null);

  const [designNotes, setDesignNotes] = useState("");
  const [brickSearch, setBrickSearch] = useState("");
  const [modelModalOpen, setModelModalOpen] = useState(false);
  const { isFavorite } = useModelFavorites("llm");
  const effectiveModelId = draft.model === "auto" ? (currentModel || models[0]?.id || "") : draft.model;
  const selectedModelObj = useMemo(
    () => models.find((m) => m.id === effectiveModelId) ?? null,
    [effectiveModelId, models],
  );
  const selectedModelPriceTag = useMemo(() => {
    if (!selectedModelObj) return null;
    if (selectedModelObj.prompt_price_1m === 0) return "Gratuit";
    if (selectedModelObj.prompt_price_1m !== undefined) {
      const val = selectedModelObj.prompt_price_1m;
      return val < 0.01 ? "<$0.01/M" : val < 1 ? `$${val.toFixed(2)}/M` : `$${val.toFixed(1)}/M`;
    }
    return null;
  }, [selectedModelObj]);
  const [stateJsonText, setStateJsonText] = useState(() =>
    JSON.stringify(draft.manifest.state_config.initial_state ?? {}, null, 2),
  );

  function patchDraft(partial: Partial<EditableComponentDraft>) {
    onChange({ ...draft, ...partial });
  }

  function patchManifest(partial: Partial<ComponentManifest>) {
    onChange({
      ...draft,
      manifest: { ...draft.manifest, ...partial },
    });
  }

  async function runWizardTurn(forceFinalize: boolean) {
    if (wizardBusy) return;
    const isAnswering = wizardQuestions.length > 0;
    const seedText = wizardPrompt.trim() || draft.mission.trim() || draft.name.trim();
    if (!seedText && !isAnswering) {
      setWizardError("Décrivez brièvement ce que doit faire votre composant.");
      return;
    }

    setWizardBusy(true);
    setWizardError(null);

    let nextHistory = [...wizardMessages];
    if (!isAnswering) {
      nextHistory = [{ role: "user", content: seedText }];
    } else {
      const lines = wizardQuestions
        .map((q) => {
          const picked = wizardAnswers[q.id] ?? [];
          return picked.length > 0 ? `- ${q.question} -> ${picked.join(", ")}` : null;
        })
        .filter(Boolean) as string[];
      if (wizardNote.trim()) {
        lines.push(`- Précisions libres -> ${wizardNote.trim()}`);
      }
      nextHistory = [
        ...nextHistory,
        {
          role: "user",
          content: lines.join("\n") || "Finalise les meilleures briques automatiquement.",
        },
      ];
    }

    try {
      const res = await interviewComponentWizard({
        prompt: seedText,
        messages: nextHistory,
        component_id: savedComponent?.id ?? null,
        current_draft: savedComponent ? (draft as unknown as Record<string, unknown>) : null,
        model: draft.model === "auto" ? currentModel : draft.model,
        force_finalize: forceFinalize,
      });

      setWizardAssistantMsg(res.assistant_message);
      setWizardMessages([
        ...nextHistory,
        { role: "assistant", content: res.assistant_message },
      ]);
      setWizardQuestions(res.questions ?? []);
      const defaultAns: Record<string, string[]> = {};
      for (const q of res.questions ?? []) {
        if (q.recommended_option) {
          defaultAns[q.id] = [q.recommended_option];
        }
      }
      setWizardAnswers(defaultAns);
      setWizardNote("");

      const d = res.draft_component;
      const updatedDraft: EditableComponentDraft = {
        ...draft,
        name: d.name,
        tagline: d.tagline,
        description: d.description,
        category: d.category,
        icon: d.icon,
        accent_tone: d.accent_tone,
        mission: d.mission,
        system_prompt: d.system_prompt,
        creativity: d.creativity,
        is_reusable_card: d.is_reusable_card,
        manifest: d.manifest,
      };
      onChange(updatedDraft);
      setStateJsonText(
        JSON.stringify(d.manifest.state_config.initial_state ?? {}, null, 2),
      );

      if (res.status === "ready") {
        setMode("bricks");
        await onSave(updatedDraft);
      }
    } catch (err) {
      setWizardError(errorMessage(err));
    } finally {
      setWizardBusy(false);
    }
  }

  function toggleWizardChoice(q: ComponentWizardQuestion, opt: string) {
    setWizardAnswers((prev) => {
      const cur = prev[q.id] ?? [];
      if (q.allow_multiple) {
        return {
          ...prev,
          [q.id]: cur.includes(opt) ? cur.filter((x) => x !== opt) : [...cur, opt],
        };
      }
      return { ...prev, [q.id]: [opt] };
    });
  }

  // Lego Input helpers
  function addInputBrick(type: ComponentInputType) {
    const idx = draft.manifest.input_bricks.length + 1;
    const spec = INPUT_BRICK_SPECS.find((s) => s.type === type);
    const next: ComponentInputBrick = {
      key: `entree_${idx}`,
      label: spec ? spec.label : `Entrée ${idx}`,
      type,
      required: type !== "file_text" && type !== "youtube_url" && type !== "chat_context",
      placeholder: spec?.hint ?? "",
      default_value:
        type === "slider"
          ? "5"
          : type === "weighted_mix"
            ? "80% Détente & Plage, 20% Sport & Randonnée"
            : "",
      options:
        type === "weighted_mix"
          ? [...TRAVEL_STYLE_OPTIONS]
          : type === "select" || type === "multiselect"
            ? ["Option 1", "Option 2", "Option 3"]
            : [],
      min_value: type === "slider" ? 1 : null,
      max_value: type === "slider" ? 10 : null,
      step: type === "slider" ? 1 : null,
    };
    patchManifest({ input_bricks: [...draft.manifest.input_bricks, next] });
  }

  function updateInputBrick(index: number, patch: Partial<ComponentInputBrick>) {
    patchManifest({
      input_bricks: draft.manifest.input_bricks.map((b, i) =>
        i === index ? { ...b, ...patch } : b,
      ),
    });
  }

  function removeInputBrick(index: number) {
    patchManifest({
      input_bricks: draft.manifest.input_bricks.filter((_, i) => i !== index),
    });
  }

  // Lego Capability helpers
  function toggleCapability(id: ComponentCapabilityId) {
    const exists = draft.manifest.capability_bricks.find((c) => c.id === id);
    if (exists) {
      patchManifest({
        capability_bricks: draft.manifest.capability_bricks.filter((c) => c.id !== id),
      });
    } else {
      patchManifest({
        capability_bricks: [
          ...draft.manifest.capability_bricks,
          { id, enabled: true, prompt: "", config: {} },
        ],
      });
    }
  }

  function updateCapabilityBrick(
    id: ComponentCapabilityId,
    patch: Partial<ComponentCapabilityBrick>,
  ) {
    patchManifest({
      capability_bricks: draft.manifest.capability_bricks.map((c) =>
        c.id === id ? { ...c, ...patch } : c,
      ),
    });
  }

  // Lego UI Brick helpers
  function addUiBrick(kind: ComponentUiBrickKind) {
    const spec = UI_BRICK_SPECS.find((s) => s.kind === kind);
    const idx = draft.manifest.ui_bricks.length + 1;
    const baseDataKey = spec?.defaultDataKey ?? "markdown";
    const usedKeys = new Set(draft.manifest.ui_bricks.map((b) => b.data_key));
    let dataKey = baseDataKey;
    if (kind !== "chat" && kind !== "sub_component" && kind !== "media_gallery") {
      let suffix = 2;
      while (usedKeys.has(dataKey)) {
        dataKey = `${baseDataKey}_${suffix}`;
        suffix += 1;
      }
    }
    const sameKindCount = draft.manifest.ui_bricks.filter((b) => b.kind === kind).length;
    const baseTitle = spec?.label ?? "Bloc visuel";
    const nextBrick: ComponentUiBrick = {
      id: `${kind}_${idx}`,
      kind,
      title: sameKindCount > 0 ? `${baseTitle} #${sameKindCount + 1}` : baseTitle,
      subtitle: "",
      prompt: "",
      data_key: dataKey,
      sub_component_id:
        kind === "sub_component" ? (reusableComponents[0]?.id ?? null) : null,
      input_mapping: {},
      config: {},
    };
    const nextChat =
      kind === "chat"
        ? { ...draft.manifest.chat_config, enabled: true }
        : draft.manifest.chat_config;
    patchManifest({
      ui_bricks: [...draft.manifest.ui_bricks, nextBrick],
      chat_config: nextChat,
    });
  }

  function updateUiBrick(index: number, patch: Partial<ComponentUiBrick>) {
    patchManifest({
      ui_bricks: draft.manifest.ui_bricks.map((b, i) =>
        i === index ? { ...b, ...patch } : b,
      ),
    });
  }

  function moveUiBrick(index: number, dir: -1 | 1) {
    const target = index + dir;
    if (target < 0 || target >= draft.manifest.ui_bricks.length) return;
    const copy = [...draft.manifest.ui_bricks];
    const [item] = copy.splice(index, 1);
    copy.splice(target, 0, item);
    patchManifest({ ui_bricks: copy });
  }

  function removeUiBrick(index: number) {
    patchManifest({
      ui_bricks: draft.manifest.ui_bricks.filter((_, i) => i !== index),
    });
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      {/* Bascule Mode Wizard <-> Mode Briques Lego + Enregistrer */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          flexWrap: "wrap",
        }}
      >
        <div className={styles.segmented} role="tablist" aria-label="Mode de conception">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "wizard"}
            className={`${styles.segBtn} ${mode === "wizard" ? styles.segBtnActive : ""}`}
            onClick={() => setMode("wizard")}
          >
            <Wand2 size={14} />
            <span>Mode Wizard</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "bricks"}
            className={`${styles.segBtn} ${mode === "bricks" ? styles.segBtnActive : ""}`}
            onClick={() => setMode("bricks")}
          >
            <Puzzle size={14} />
            <span>Briques Lego</span>
          </button>
        </div>

        <button
          type="button"
          className={`${styles.btn} ${styles.btnPrimary}`}
          disabled={saving}
          onClick={() => void onSave()}
        >
          {saving ? (
            <LoaderCircle size={14} className={styles.spin} />
          ) : (
            <Save size={14} />
          )}
          <span>{savedComponent ? "Enregistrer" : "Créer le composant"}</span>
        </button>
      </div>

      {mode === "wizard" ? (
        <div className={styles.legoSection}>
          <h3 className={styles.legoSectionTitle}>
            <span>
              {savedComponent
                ? `Faire évoluer « ${draft.name} » avec l'Architecte`
                : "Concevoir votre composant par entretien guidé"}
            </span>
          </h3>

          {wizardError && (
            <div style={{ color: "#ef4444", fontSize: 12.5 }} role="alert">
              {wizardError}
            </div>
          )}

          {wizardQuestions.length === 0 ? (
            <>
              <div>
                <label className={styles.fieldLabel}>
                  {savedComponent
                    ? "Que souhaitez-vous ajouter ou modifier ?"
                    : "Décrivez ce que doit faire votre composant"}
                </label>
                <textarea
                  className={styles.textarea}
                  placeholder="Ex: Un outil qui prend un ticker ou un rapport PDF, cherche les dernières actus web, affiche des cartes KPI + une jauge /100 et ouvre un tchat d'analyse…"
                  value={wizardPrompt}
                  onChange={(ev) => setWizardPrompt(ev.target.value)}
                />
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button
                  type="button"
                  className={`${styles.btn} ${styles.btnPrimary}`}
                  disabled={wizardBusy}
                  onClick={() => void runWizardTurn(false)}
                >
                  {wizardBusy ? (
                    <LoaderCircle size={14} className={styles.spin} />
                  ) : (
                    <Wand2 size={14} />
                  )}
                  <span>M&apos;interroger (QCM rapide)</span>
                </button>
                <button
                  type="button"
                  className={styles.btn}
                  disabled={wizardBusy}
                  onClick={() => void runWizardTurn(true)}
                >
                  <Sparkles size={14} />
                  <span>Générer directement les briques</span>
                </button>
              </div>
            </>
          ) : (
            <>
              {wizardAssistantMsg && (
                <p style={{ margin: 0, fontSize: 12.5, color: "var(--ink-muted)" }}>
                  {wizardAssistantMsg}
                </p>
              )}
              {wizardQuestions.map((q) => {
                const picked = wizardAnswers[q.id] ?? [];
                return (
                  <div key={q.id} className={styles.brickItemCard}>
                    <div className={styles.fieldLabel}>{q.question}</div>
                    <div className={styles.filterChips}>
                      {q.options.map((opt) => {
                        const active = picked.includes(opt);
                        return (
                          <button
                            key={opt}
                            type="button"
                            className={`${styles.chip} ${active ? styles.chipActive : ""}`}
                            onClick={() => toggleWizardChoice(q, opt)}
                          >
                            {opt}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}

              <div>
                <label className={styles.fieldLabel}>Précisions complémentaires (optionnel)</label>
                <input
                  type="text"
                  className={styles.input}
                  placeholder="Détails sur le ton, les colonnes, les règles métier…"
                  value={wizardNote}
                  onChange={(ev) => setWizardNote(ev.target.value)}
                />
              </div>

              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button
                  type="button"
                  className={`${styles.btn} ${styles.btnPrimary}`}
                  disabled={wizardBusy}
                  onClick={() => void runWizardTurn(true)}
                >
                  {wizardBusy ? (
                    <LoaderCircle size={14} className={styles.spin} />
                  ) : (
                    <Check size={14} />
                  )}
                  <span>Valider & Générer toutes les briques</span>
                </button>
                <button
                  type="button"
                  className={styles.btn}
                  disabled={wizardBusy}
                  onClick={() => setWizardQuestions([])}
                >
                  <span>Modifier l&apos;idée initiale</span>
                </button>
              </div>
            </>
          )}
        </div>
      ) : (
        <>
          {/* Onglets des 6 zones Lego */}
          <div className={styles.filterChips} role="tablist" aria-label="Zones de briques">
            {(
              [
                ["mission", "1. Mission & Prompt"],
                ["inputs", `2. Entrées (${draft.manifest.input_bricks.length})`],
                ["caps", `3. Connecteurs (${draft.manifest.capability_bricks.length})`],
                ["ui", `4. Affichage & Tchat (${draft.manifest.ui_bricks.length})`],
                ["design", "5. Design & Identité"],
                ["advanced", "6. État & Versions"],
              ] as const
            ).map(([tabKey, label]) => (
              <button
                key={tabKey}
                type="button"
                role="tab"
                aria-selected={legoTab === tabKey}
                className={`${styles.chip} ${legoTab === tabKey ? styles.chipActive : ""}`}
                onClick={() => setLegoTab(tabKey)}
              >
                {label}
              </button>
            ))}
          </div>

          {legoTab === "mission" && (
            <div className={styles.legoSection}>
              <div>
                <label className={styles.fieldLabel}>Nom du composant</label>
                <input
                  type="text"
                  className={styles.input}
                  value={draft.name}
                  onChange={(ev) => patchDraft({ name: ev.target.value })}
                />
              </div>

              <div>
                <label className={styles.fieldLabel}>Accroche courte</label>
                <input
                  type="text"
                  className={styles.input}
                  value={draft.tagline}
                  placeholder="Résumé en 1 ligne affiché dans la bibliothèque"
                  onChange={(ev) => patchDraft({ tagline: ev.target.value })}
                />
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
                <div>
                  <label className={styles.fieldLabel}>Catégorie</label>
                  <select
                    className={styles.select}
                    value={draft.category}
                    onChange={(ev) => patchDraft({ category: ev.target.value })}
                  >
                    {COMPONENT_CATEGORIES.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={styles.fieldLabel}>Icône</label>
                  <select
                    className={styles.select}
                    value={draft.icon}
                    onChange={(ev) => patchDraft({ icon: ev.target.value })}
                  >
                    {ICON_CHOICES.map((ic) => (
                      <option key={ic.id} value={ic.id}>
                        {ic.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={styles.fieldLabel}>Couleur</label>
                  <select
                    className={styles.select}
                    value={draft.accent_tone}
                    onChange={(ev) => patchDraft({ accent_tone: ev.target.value })}
                  >
                    {ACCENT_CHOICES.map((ac) => (
                      <option key={ac.id} value={ac.id}>
                        {ac.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className={styles.fieldLabel}>Mission métier</label>
                <textarea
                  className={styles.textarea}
                  value={draft.mission}
                  placeholder="Objectif précis que doit accomplir ce composant…"
                  onChange={(ev) => patchDraft({ mission: ev.target.value })}
                />
              </div>

              <div>
                <label className={styles.fieldLabel}>Prompt système & règles</label>
                <textarea
                  className={styles.textarea}
                  style={{ minHeight: 115 }}
                  value={draft.system_prompt}
                  placeholder="Instructions détaillées, persona, contraintes de rigueur…"
                  onChange={(ev) => patchDraft({ system_prompt: ev.target.value })}
                />
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1.8fr) minmax(110px, 1fr)", gap: 10 }}>
                <div style={{ minWidth: 0 }}>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      marginBottom: 4,
                      gap: 6,
                    }}
                  >
                    <label className={styles.fieldLabel} style={{ margin: 0 }}>
                      Modèle IA
                    </label>
                    {draft.model !== "auto" && (
                      <button
                        type="button"
                        className={styles.chip}
                        style={{ minHeight: 22, padding: "1px 8px", fontSize: 11 }}
                        onClick={() => patchDraft({ model: "auto" })}
                        title="Repasser sur le modèle actif du tchat"
                      >
                        Repasser en Auto
                      </button>
                    )}
                  </div>
                  <div className="model-select-wrap" style={{ width: "100%" }}>
                    <button
                      type="button"
                      className="model-selector-btn"
                      style={{ width: "100%", justifyContent: "space-between" }}
                      onClick={() => setModelModalOpen(true)}
                      title="Choisir le modèle IA (recherche, favoris, fournisseurs, tarifs, contexte, vision)"
                    >
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                        <span className="model-indicator" />
                        {effectiveModelId && isFavorite(effectiveModelId) && (
                          <span className="model-topbar-pill favorite" title="Modèle favori">
                            <Star size={11} fill="currentColor" />
                          </span>
                        )}
                        <span className="model-current-name">
                          {draft.model === "auto"
                            ? `Auto (${selectedModelObj?.name || currentModel || "défaut"})`
                            : selectedModelObj?.name || draft.model}
                        </span>
                      </span>
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 5, flexShrink: 0 }}>
                        {selectedModelObj?.vision && (
                          <span className="model-topbar-pill vision">
                            <Eye size={11} />
                            <span>Vision</span>
                          </span>
                        )}
                        {selectedModelPriceTag && (
                          <span
                            className={`model-topbar-pill price ${
                              selectedModelPriceTag === "Gratuit" ? "is-free" : ""
                            }`}
                          >
                            {selectedModelPriceTag}
                          </span>
                        )}
                        <ChevronDown size={14} className="model-chevron" />
                      </span>
                    </button>
                  </div>
                </div>
                <div>
                  <label className={styles.fieldLabel}>
                    Créativité ({draft.creativity.toFixed(2)})
                  </label>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    style={{ width: "100%", marginTop: 8 }}
                    value={draft.creativity}
                    onChange={(ev) => patchDraft({ creativity: Number(ev.target.value) })}
                  />
                </div>
              </div>
            </div>
          )}

          {legoTab === "inputs" && (
            <div className={styles.legoSection}>
              <div className={styles.legoSectionTitle}>
                <span>Ajouter une brique d&apos;entrée</span>
              </div>
              <div className={styles.filterChips}>
                {INPUT_BRICK_SPECS.map((sp) => (
                  <button
                    key={sp.type}
                    type="button"
                    className={styles.chip}
                    title={sp.hint}
                    onClick={() => addInputBrick(sp.type)}
                  >
                    + {sp.label}
                  </button>
                ))}
              </div>

              {draft.manifest.input_bricks.map((ib, idx) => (
                <InputBrickCard
                  key={`${ib.key}-${idx}`}
                  brick={ib}
                  index={idx}
                  onUpdate={updateInputBrick}
                  onRemove={removeInputBrick}
                />
              ))}
            </div>
          )}

          {legoTab === "caps" && (
            <div className={styles.legoSection}>
              <div className={styles.legoSectionTitle}>
                <span>Connecteurs internes & Briques Médias monClair</span>
              </div>
              <div className={styles.capToggleGrid}>
                {CAPABILITY_BRICK_SPECS.map((cap) => {
                  const active = draft.manifest.capability_bricks.some(
                    (c) => c.id === cap.id && c.enabled,
                  );
                  return (
                    <button
                      key={cap.id}
                      type="button"
                      className={`${styles.capToggleBtn} ${active ? styles.capToggleActive : ""}`}
                      onClick={() => toggleCapability(cap.id)}
                    >
                      <span
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          fontSize: 12.5,
                          fontWeight: 600,
                        }}
                      >
                        <span>{cap.label}</span>
                        {active && <Check size={14} />}
                      </span>
                      <span style={{ fontSize: 11, color: "var(--ink-muted)" }}>
                        {cap.description}
                      </span>
                    </button>
                  );
                })}
              </div>

              <ActiveCapabilityBricksConfig
                capabilityBricks={draft.manifest.capability_bricks}
                onUpdateCapability={updateCapabilityBrick}
                onRemoveCapability={toggleCapability}
              />
            </div>
          )}

          {legoTab === "ui" && (
            <div className={styles.legoSection}>
              <div className={styles.legoSectionTitle}>
                <span>Catalogue de Briques Visuelles & Widgets ({UI_BRICK_SPECS.length})</span>
                <span className={styles.pill}>{draft.manifest.ui_bricks.length} actives</span>
              </div>
              <input
                type="search"
                className={styles.input}
                placeholder="Filtrer une brique (ex: radar, planning, matrice, accordéon, flashcards…)"
                value={brickSearch}
                onChange={(ev) => setBrickSearch(ev.target.value)}
              />
              {(
                [
                  "Pédagogie & Révision de Cours",
                  "Histogrammes, Courbes & Cartographie",
                  "Cartes, Listes & Tableaux",
                  "Médias, Tchat & Sous-composants",
                ] as const
              ).map((groupName) => {
                const q = brickSearch.trim().toLowerCase();
                const groupSpecs = UI_BRICK_SPECS.filter((sp) => {
                  if (sp.group !== groupName) return false;
                  if (!q) return true;
                  return (
                    sp.label.toLowerCase().includes(q) ||
                    sp.hint.toLowerCase().includes(q) ||
                    sp.kind.toLowerCase().includes(q)
                  );
                });
                if (groupSpecs.length === 0) return null;
                return (
                <div key={groupName} className={styles.brickCatalogGroup}>
                  <span className={styles.brickCatalogGroupTitle}>
                    {groupName} ({groupSpecs.length})
                  </span>
                  <div className={styles.capToggleGrid}>
                    {groupSpecs.map((sp) => {
                      const count = draft.manifest.ui_bricks.filter(
                        (b) => b.kind === sp.kind,
                      ).length;
                      return (
                        <button
                          key={sp.kind}
                          type="button"
                          className={`${styles.capToggleBtn} ${count > 0 ? styles.capToggleActive : ""}`}
                          onClick={() => addUiBrick(sp.kind)}
                        >
                          <span className={styles.brickCatalogCardTop}>
                            <span className={styles.brickCatalogCardName}>
                              <span className={styles.brickCatalogIcon}>
                                <ComponentIcon icon={sp.icon} size={14} />
                              </span>
                              <span>{sp.label}</span>
                            </span>
                            <span className={`${styles.pill} ${count > 0 ? styles.pillActive : ""}`}>
                              {count > 0 ? `${count} actif` : "+ Ajouter"}
                            </span>
                          </span>
                          <span className={styles.brickCatalogHint}>{sp.hint}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
                );
              })}

              {draft.manifest.ui_bricks.map((ub, idx) => (
                <UiBrickCard
                  key={ub.id}
                  brick={ub}
                  index={idx}
                  reusableComponents={reusableComponents}
                  savedComponentId={savedComponent?.id}
                  onUpdate={updateUiBrick}
                  onMove={moveUiBrick}
                  onRemove={removeUiBrick}
                />
              ))}

              <ChatBrickCard
                chatConfig={draft.manifest.chat_config}
                onUpdateChatConfig={(patch) =>
                  patchManifest({
                    chat_config: {
                      ...draft.manifest.chat_config,
                      ...patch,
                    },
                  })
                }
              />
            </div>
          )}

          {legoTab === "design" && (
            <DynamicComponentDesignEditor
              designConfig={draft.manifest.design_config}
              componentId={savedComponent?.id}
              onChange={(nextDesign) => patchManifest({ design_config: nextDesign })}
            />
          )}

          {legoTab === "advanced" && (
            <div className={styles.legoSection}>
              <div className={styles.brickItemCard}>
                <button
                  type="button"
                  className={`${styles.btn} ${
                    draft.manifest.state_config.enabled ? styles.btnPrimary : ""
                  }`}
                  style={{ justifyContent: "space-between" }}
                  onClick={() =>
                    patchManifest({
                      state_config: {
                        ...draft.manifest.state_config,
                        enabled: !draft.manifest.state_config.enabled,
                      },
                    })
                  }
                >
                  <span>Brique de Mémoire / État persistant propre au composant</span>
                  {draft.manifest.state_config.enabled && <Check size={14} />}
                </button>
                {draft.manifest.state_config.enabled && (
                  <>
                    <input
                      type="text"
                      className={styles.input}
                      placeholder="Ce que cet état mémorise (ex: score moyen, liste suivie…)"
                      value={draft.manifest.state_config.description}
                      onChange={(ev) =>
                        patchManifest({
                          state_config: {
                            ...draft.manifest.state_config,
                            description: ev.target.value,
                          },
                        })
                      }
                    />
                    <textarea
                      className={styles.textarea}
                      value={stateJsonText}
                      onChange={(ev) => {
                        setStateJsonText(ev.target.value);
                        try {
                          const parsed = JSON.parse(ev.target.value) as Record<string, unknown>;
                          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
                            patchManifest({
                              state_config: {
                                ...draft.manifest.state_config,
                                initial_state: parsed,
                              },
                            });
                          }
                        } catch {
                          // Ignore transient JSON edit error until valid
                        }
                      }}
                    />
                  </>
                )}
              </div>

              <div className={styles.brickItemCard}>
                <button
                  type="button"
                  className={`${styles.btn} ${draft.is_reusable_card ? styles.btnPrimary : ""}`}
                  style={{ justifyContent: "space-between" }}
                  onClick={() => patchDraft({ is_reusable_card: !draft.is_reusable_card })}
                >
                  <span>Déclarer comme Carte réutilisable (Sous-composant)</span>
                  {draft.is_reusable_card && <Check size={14} />}
                </button>
                <button
                  type="button"
                  className={`${styles.btn} ${draft.is_shared_template ? styles.btnPrimary : ""}`}
                  style={{ justifyContent: "space-between" }}
                  onClick={() => patchDraft({ is_shared_template: !draft.is_shared_template })}
                >
                  <span>Partager comme modèle clonable sur l&apos;instance</span>
                  {draft.is_shared_template && <Check size={14} />}
                </button>
              </div>

              {/* Étapes Pipeline IA optionnelles */}
              <div className={styles.brickItemCard}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span className={styles.fieldLabel} style={{ margin: 0 }}>
                    Étapes IA intermédiaires ({draft.manifest.pipeline_steps.length})
                  </span>
                  <button
                    type="button"
                    className={styles.btn}
                    style={{ minHeight: 28, padding: "3px 8px" }}
                    onClick={() =>
                      patchManifest({
                        pipeline_steps: [
                          ...draft.manifest.pipeline_steps,
                          {
                            id: `etape_${draft.manifest.pipeline_steps.length + 1}`,
                            title: `Étape ${draft.manifest.pipeline_steps.length + 1}`,
                            prompt: "Analyse préparatoire structurée…",
                            model: "auto",
                          },
                        ],
                      })
                    }
                  >
                    <Plus size={13} />
                    <span>Étape</span>
                  </button>
                </div>
                {draft.manifest.pipeline_steps.map((st, sIdx) => (
                  <div key={st.id} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <div style={{ display: "flex", gap: 6 }}>
                      <input
                        type="text"
                        className={styles.input}
                        value={st.title}
                        onChange={(ev) =>
                          patchManifest({
                            pipeline_steps: draft.manifest.pipeline_steps.map((x, i) =>
                              i === sIdx ? { ...x, title: ev.target.value } : x,
                            ),
                          })
                        }
                      />
                      <button
                        type="button"
                        className={`${styles.btn} ${styles.btnDanger}`}
                        aria-label={`Supprimer l'étape ${st.title || sIdx + 1}`}
                        title="Supprimer cette étape"
                        onClick={() =>
                          patchManifest({
                            pipeline_steps: draft.manifest.pipeline_steps.filter(
                              (_, i) => i !== sIdx,
                            ),
                          })
                        }
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                    <textarea
                      className={styles.textarea}
                      value={st.prompt}
                      onChange={(ev) =>
                        patchManifest({
                          pipeline_steps: draft.manifest.pipeline_steps.map((x, i) =>
                            i === sIdx ? { ...x, prompt: ev.target.value } : x,
                          ),
                        })
                      }
                    />
                  </div>
                ))}
              </div>

              {/* Génération UI HTML/JS isolée sur-mesure */}
              {savedComponent && (
                <div className={styles.brickItemCard}>
                  <span className={styles.fieldLabel}>
                    Interface visuelle HTML/JS sur-mesure (optionnelle · Sandbox ADR-0006)
                  </span>
                  <input
                    type="text"
                    className={styles.input}
                    placeholder="Instructions visuelles (ex: layout compact sombre en 3 colonnes…)"
                    value={designNotes}
                    onChange={(ev) => setDesignNotes(ev.target.value)}
                  />
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <button
                      type="button"
                      className={styles.btn}
                      disabled={generatingUi}
                      onClick={() => void onGenerateCustomUi(designNotes)}
                    >
                      {generatingUi ? (
                        <LoaderCircle size={14} className={styles.spin} />
                      ) : (
                        <Code2 size={14} />
                      )}
                      <span>Générer une UI HTML/JS dédiée</span>
                    </button>
                    {draft.render_mode === "custom_html" && (
                      <button
                        type="button"
                        className={styles.btn}
                        onClick={() => patchDraft({ render_mode: "native" })}
                      >
                        <span>Revenir au rendu React natif</span>
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Historique des versions */}
              {savedComponent && savedComponent.versions_history.length > 0 && (
                <div className={styles.brickItemCard}>
                  <span className={styles.fieldLabel}>
                    <History size={13} style={{ verticalAlign: "middle", marginRight: 5 }} />
                    Historique des versions ({savedComponent.versions_history.length})
                  </span>
                  <div className={styles.filterChips}>
                    {savedComponent.versions_history.map((ver) => (
                      <button
                        key={ver.version_number}
                        type="button"
                        className={styles.chip}
                        onClick={() => void onRestoreVersion(ver.version_number)}
                      >
                        Restaurer v{ver.version_number}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {modelModalOpen && (
        <ModelModal
          currentModel={effectiveModelId}
          models={models}
          onSelectModel={(id) => {
            patchDraft({ model: id });
            setModelModalOpen(false);
          }}
          onClose={() => setModelModalOpen(false)}
          onRefreshModels={onRefreshModels}
        />
      )}
    </div>
  );
}
