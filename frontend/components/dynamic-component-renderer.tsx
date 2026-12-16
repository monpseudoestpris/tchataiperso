"use client";

import {
  Award,
  BarChart3,
  BookOpen,
  Bot,
  Brain,
  Check,
  CheckSquare,
  Code2,
  Compass,
  Database,
  ExternalLink,
  FileText,
  GitBranch,
  GraduationCap,
  History,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  LineChart,
  ListChecks,
  LoaderCircle,
  MapPin,
  MessageSquare,
  PenTool,
  PieChart,
  Play,
  Presentation,
  Puzzle,
  Radar,
  RotateCcw,
  Send,
  Share2,
  Sparkles,
  Trash2,
  TrendingUp,
  Upload,
  Volume2,
  Wand2,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { sanitizeComponentOptionLabel } from "@/lib/dynamic-components";
import {
  bridgeComponentRun,
  deleteComponentRun,
  errorMessage,
  executeDynamicComponentApi,
  extractComponentInputFile,
  updateComponentUserState,
  type ComponentIconKey,
  type ComponentInputBrick,
  type ComponentManifest,
  type ComponentRunOutputs,
  type DynamicComponentDetail,
  type DynamicComponentRun,
} from "@/lib/api";
import { MathMarkdown } from "./math-markdown";
import {
  ChecklistBrickWidget,
  ComparisonBrickWidget,
  FlashcardsBrickWidget,
  KanbanBrickWidget,
  MapBrickWidget,
  MindMapBrickWidget,
  TimelineBrickWidget,
  WeightedMixInputWidget,
} from "./dynamic-component-rich-widgets";
import {
  ClozeBrickWidget,
  ExamDrillBrickWidget,
  MultiChartBrickWidget,
  QuizBrickWidget,
  StudySheetBrickWidget,
} from "./dynamic-component-study-charts";
import {
  AccordionBrickWidget,
  DecisionMatrixBrickWidget,
  ProgressBarsBrickWidget,
  RadarChartBrickWidget,
  ScheduleGridBrickWidget,
} from "./dynamic-component-extra-widgets";
import {
  buildComponentThemeStyle,
  ComponentHeroBanner,
  resolveDesignConfig,
} from "./dynamic-component-theme";
import { DynamicComponentArtifactFrame } from "./dynamic-component-artifact-frame";
import { BlankSheetBrickWidget } from "./dynamic-component-blank-sheet";
import styles from "./dynamic-component-renderer.module.css";

export function ComponentIcon({
  icon,
  size = 18,
}: {
  icon: ComponentIconKey | string;
  size?: number;
}) {
  switch (icon) {
    case "sparkles":
      return <Sparkles size={size} />;
    case "radar":
      return <Radar size={size} />;
    case "trending-up":
      return <TrendingUp size={size} />;
    case "compass":
      return <Compass size={size} />;
    case "book-open":
      return <BookOpen size={size} />;
    case "graduation-cap":
      return <GraduationCap size={size} />;
    case "bot":
      return <Bot size={size} />;
    case "code-2":
      return <Code2 size={size} />;
    case "image":
      return <ImageIcon size={size} />;
    case "volume-2":
      return <Volume2 size={size} />;
    case "file-text":
      return <FileText size={size} />;
    case "layout-grid":
      return <LayoutGrid size={size} />;
    case "layers":
      return <Layers size={size} />;
    case "wand-2":
      return <Wand2 size={size} />;
    case "bar-chart-3":
      return <BarChart3 size={size} />;
    case "message-square":
      return <MessageSquare size={size} />;
    case "check-square":
      return <CheckSquare size={size} />;
    case "map-pin":
      return <MapPin size={size} />;
    case "git-branch":
      return <GitBranch size={size} />;
    case "list-checks":
      return <ListChecks size={size} />;
    case "line-chart":
      return <LineChart size={size} />;
    case "pie-chart":
      return <PieChart size={size} />;
    case "pen-tool":
      return <PenTool size={size} />;
    case "award":
      return <Award size={size} />;
    case "brain":
      return <Brain size={size} />;
    default:
      return <Puzzle size={size} />;
  }
}

export interface DynamicComponentRendererProps {
  component: DynamicComponentDetail;
  manifestOverride?: ComponentManifest;
  runs?: DynamicComponentRun[];
  conversationId?: string | null;
  currentModel?: string;
  compactPreview?: boolean;
  onEnsureSavedBeforeExecute?: () => Promise<string | null>;
  onRunRecorded?: (run: DynamicComponentRun, nextState: Record<string, unknown>) => void;
  onRunDeleted?: (runId: string) => void;
  onArtifactUpdated?: (detail: DynamicComponentDetail) => void;
  onBridgeCreated?: (res: {
    target: "chat" | "page" | "presentation";
    conversation_id?: string;
    page_id?: string;
    presentation_id?: string;
  }) => void;
}

export function DynamicComponentRenderer({
  component,
  manifestOverride,
  runs = [],
  conversationId,
  currentModel,
  compactPreview = false,
  onEnsureSavedBeforeExecute,
  onRunRecorded,
  onRunDeleted,
  onArtifactUpdated,
  onBridgeCreated,
}: DynamicComponentRendererProps) {
  const manifest = manifestOverride ?? component.manifest;

  const [formValues, setFormValues] = useState<Record<string, unknown>>(() => {
    const initial: Record<string, unknown> = {};
    for (const ib of manifest.input_bricks) {
      if (ib.type === "boolean") {
        initial[ib.key] = ib.default_value === "true";
      } else if (ib.type === "multiselect") {
        initial[ib.key] = ib.default_value ? [ib.default_value] : [];
      } else {
        initial[ib.key] = ib.default_value || "";
      }
    }
    return initial;
  });

  const [selectedRunId, setSelectedRunId] = useState<string | null>(() => runs[0]?.id ?? null);
  const [localRun, setLocalRun] = useState<DynamicComponentRun | null>(() => runs[0] ?? null);
  const [localState, setLocalState] = useState<Record<string, unknown>>(
    () => component.user_state_json ?? {},
  );
  const [showStatePanel, setShowStatePanel] = useState(false);
  const [showHistoryPanel, setShowHistoryPanel] = useState(false);

  const [running, setRunning] = useState(false);
  const [uploadingKey, setUploadingKey] = useState<string | null>(null);
  const [bridgingTarget, setBridgingTarget] = useState<string | null>(null);
  const [bridgeNotice, setBridgeNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chatInput, setChatInput] = useState("");
  const [tableFilters, setTableFilters] = useState<Record<string, string>>({});
  const [activeRenderMode, setActiveRenderMode] = useState<"native" | "custom_html">(
    () => (component.render_mode === "custom_html" && component.custom_html ? "custom_html" : "native"),
  );

  const iframeRef = useRef<HTMLIFrameElement>(null);
  const chatScrollRef = useRef<HTMLDivElement>(null);
  const pinnedBottomRef = useRef(true);

  const activeRun = useMemo(() => {
    if (localRun && (!selectedRunId || localRun.id === selectedRunId)) {
      return localRun;
    }
    return runs.find((r) => r.id === selectedRunId) ?? localRun ?? runs[0] ?? null;
  }, [localRun, runs, selectedRunId]);

  // Auto-scroll component chat only when pinned to bottom
  const messagesCount = activeRun?.messages.length ?? 0;
  useEffect(() => {
    const el = chatScrollRef.current;
    if (!el || !pinnedBottomRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [messagesCount]);

  // Secure ADR-0006 postMessage bridge for sandboxed custom HTML mode
  useEffect(() => {
    if (activeRenderMode !== "custom_html" || !component.id) return;

    function onMessage(ev: MessageEvent) {
      const iframeWin = iframeRef.current?.contentWindow;
      if (!iframeWin || ev.source !== iframeWin) return;
      const d = ev.data as {
        type?: string;
        requestId?: string;
        inputs?: Record<string, unknown>;
        chatMessage?: string | null;
        brickId?: string;
        statePatch?: Record<string, unknown>;
      } | null;
      if (!d || !d.requestId) return;

      if (d.type === "CLAIR_COMPONENT_CALL" || d.type === "CLAIR_BRICK_CALL") {
        void executeDynamicComponentApi(component.id, {
          inputs: d.inputs ?? {},
          chat_message: d.chatMessage ?? null,
          conversation_id: conversationId ?? undefined,
          model: currentModel,
          legacy_brick_id: d.type === "CLAIR_BRICK_CALL" ? (d.brickId ?? "default") : null,
        })
          .then((res) => {
            if ("run" in res && res.run) {
              setLocalRun(res.run);
              setSelectedRunId(res.run.id);
              setLocalState(res.user_state_json);
              onRunRecorded?.(res.run, res.user_state_json);
            }
            iframeWin.postMessage(
              {
                type: d.type === "CLAIR_BRICK_CALL" ? "CLAIR_BRICK_RESULT" : "CLAIR_COMPONENT_RESULT",
                requestId: d.requestId,
                ok: true,
                result: "run" in res ? res.run : res,
              },
              "*",
            );
          })
          .catch((err) => {
            iframeWin.postMessage(
              {
                type: d.type === "CLAIR_BRICK_CALL" ? "CLAIR_BRICK_RESULT" : "CLAIR_COMPONENT_RESULT",
                requestId: d.requestId,
                ok: false,
                error: errorMessage(err),
              },
              "*",
            );
          });
      } else if (d.type === "CLAIR_COMPONENT_STATE_GET") {
        iframeWin.postMessage(
          {
            type: "CLAIR_COMPONENT_RESULT",
            requestId: d.requestId,
            ok: true,
            result: localState,
          },
          "*",
        );
      } else if (d.type === "CLAIR_COMPONENT_STATE_SET") {
        void updateComponentUserState(component.id, { state_patch: d.statePatch ?? {} })
          .then((res) => {
            setLocalState(res.user_state_json);
            iframeWin.postMessage(
              {
                type: "CLAIR_COMPONENT_RESULT",
                requestId: d.requestId,
                ok: true,
                result: res.user_state_json,
              },
              "*",
            );
          })
          .catch((err) => {
            iframeWin.postMessage(
              {
                type: "CLAIR_COMPONENT_RESULT",
                requestId: d.requestId,
                ok: false,
                error: errorMessage(err),
              },
              "*",
            );
          });
      }
    }

    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [activeRenderMode, component.id, conversationId, currentModel, localState, onRunRecorded]);

  function setFieldValue(key: string, val: unknown) {
    setFormValues((prev) => ({ ...prev, [key]: val }));
  }

  async function handleFileSelect(key: string, e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploadingKey(key);
    setError(null);
    try {
      const res = await extractComponentInputFile(file);
      setFieldValue(key, res.extracted_text);
    } catch (err) {
      setError(`Extraction du fichier impossible : ${errorMessage(err)}`);
    } finally {
      setUploadingKey(null);
    }
  }

  async function handleExecute(e?: FormEvent, explicitChatMessage?: string) {
    if (e) e.preventDefault();
    if (running || (!component.id && !onEnsureSavedBeforeExecute)) return;
    setRunning(true);
    setError(null);
    setBridgeNotice(null);

    try {
      let targetComponentId = component.id;
      if (onEnsureSavedBeforeExecute) {
        const ensuredId = await onEnsureSavedBeforeExecute();
        if (ensuredId) {
          targetComponentId = ensuredId;
        }
      }
      if (!targetComponentId) {
        setError("Enregistrez d'abord le composant avant de lancer l'exécution.");
        return;
      }

      const res = await executeDynamicComponentApi(targetComponentId, {
        inputs: formValues,
        chat_message: explicitChatMessage ?? null,
        run_id: explicitChatMessage && activeRun ? activeRun.id : null,
        conversation_id: conversationId ?? undefined,
        model: currentModel,
      });
      setLocalRun(res.run);
      setSelectedRunId(res.run.id);
      setLocalState(res.user_state_json);
      if (explicitChatMessage) {
        setChatInput("");
      }
      onRunRecorded?.(res.run, res.user_state_json);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setRunning(false);
    }
  }

  async function handleBlankSheetSubmit(
    dataKey: string,
    draftText: string,
    nextRound: number,
  ) {
    if (running || (!component.id && !onEnsureSavedBeforeExecute)) return;
    setRunning(true);
    setError(null);
    setBridgeNotice(null);

    try {
      let targetComponentId = component.id;
      if (onEnsureSavedBeforeExecute) {
        const ensuredId = await onEnsureSavedBeforeExecute();
        if (ensuredId) {
          targetComponentId = ensuredId;
        }
      }
      if (!targetComponentId) {
        setError("Enregistrez d'abord le composant avant de soumettre votre copie.");
        return;
      }

      const res = await executeDynamicComponentApi(targetComponentId, {
        inputs: {
          ...formValues,
          _blank_sheet_text: draftText,
          _blank_sheet_key: dataKey,
          _blank_sheet_round: nextRound,
        },
        chat_message: `[Page Blanche · Tour #${nextRound}] ${draftText.slice(0, 280)}${
          draftText.length > 280 ? "…" : ""
        }`,
        run_id: activeRun ? activeRun.id : null,
        conversation_id: conversationId ?? undefined,
        model: currentModel,
      });
      setLocalRun(res.run);
      setSelectedRunId(res.run.id);
      setLocalState(res.user_state_json);
      onRunRecorded?.(res.run, res.user_state_json);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setRunning(false);
    }
  }

  async function handleResetState() {
    if (!component.id) return;
    try {
      const res = await updateComponentUserState(component.id, { reset: true });
      setLocalState(res.user_state_json);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function handleBridge(target: "chat" | "page" | "presentation") {
    if (!activeRun || bridgingTarget) return;
    setBridgingTarget(target);
    setError(null);
    setBridgeNotice(null);
    try {
      const res = await bridgeComponentRun(component.id, activeRun.id, {
        target,
        conversation_id: conversationId ?? undefined,
      });
      const labels = {
        chat: "Synthèse ajoutée dans la discussion.",
        page: "Brouillon créé dans monClair Pages.",
        presentation: "Storyboard créé dans Studio Présentations.",
      };
      setBridgeNotice(labels[target]);
      onBridgeCreated?.(res);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBridgingTarget(null);
    }
  }

  async function handleDeleteRun(runId: string) {
    try {
      await deleteComponentRun(component.id, runId);
      if (localRun?.id === runId) {
        setLocalRun(null);
      }
      if (selectedRunId === runId) {
        setSelectedRunId(null);
      }
      onRunDeleted?.(runId);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  function renderInputField(ib: ComponentInputBrick) {
    const val = formValues[ib.key];
    if (ib.type === "textarea" || ib.type === "file_text") {
      return (
        <div key={ib.key} className={styles.fieldGroup}>
          <div className={styles.fieldLabel}>
            <span>
              {ib.label}
              {ib.required ? " *" : ""}
            </span>
            {ib.type === "file_text" && (
              <label className={styles.btn} style={{ minHeight: 28, padding: "3px 8px", fontSize: 11.5 }}>
                {uploadingKey === ib.key ? (
                  <LoaderCircle size={13} className={styles.spin} />
                ) : (
                  <Upload size={13} />
                )}
                <span>Importer PDF/DOCX/TXT</span>
                <input
                  type="file"
                  accept=".pdf,.docx,.doc,.txt,.md,.csv,.json"
                  style={{ display: "none" }}
                  onChange={(ev) => void handleFileSelect(ib.key, ev)}
                />
              </label>
            )}
          </div>
          <textarea
            className={styles.textarea}
            placeholder={ib.placeholder}
            value={String(val ?? "")}
            onChange={(ev) => setFieldValue(ib.key, ev.target.value)}
            required={ib.required}
          />
        </div>
      );
    }

    if (ib.type === "select") {
      return (
        <div key={ib.key} className={styles.fieldGroup}>
          <label className={styles.fieldLabel}>{ib.label}</label>
          <select
            className={styles.select}
            value={String(val ?? "")}
            onChange={(ev) => setFieldValue(ib.key, ev.target.value)}
          >
            {ib.options
              .map((o) => sanitizeComponentOptionLabel(o))
              .filter(Boolean)
              .map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
          </select>
        </div>
      );
    }

    if (ib.type === "weighted_mix") {
      return (
        <WeightedMixInputWidget
          key={ib.key}
          label={ib.label}
          required={ib.required}
          options={ib.options}
          value={String(val ?? ib.default_value ?? "")}
          onChange={(formatted) => setFieldValue(ib.key, formatted)}
        />
      );
    }

    if (ib.type === "multiselect") {
      const picked = Array.isArray(val) ? (val as string[]) : [];
      return (
        <div key={ib.key} className={styles.fieldGroup}>
          <span className={styles.fieldLabel}>{ib.label}</span>
          <div className={styles.chipRow}>
            {ib.options
              .map((o) => sanitizeComponentOptionLabel(o))
              .filter(Boolean)
              .map((opt) => {
                const active = picked.includes(opt);
              return (
                <button
                  key={opt}
                  type="button"
                  className={`${styles.chip} ${active ? styles.chipActive : ""}`}
                  onClick={() =>
                    setFieldValue(
                      ib.key,
                      active ? picked.filter((x) => x !== opt) : [...picked, opt],
                    )
                  }
                >
                  {opt}
                </button>
              );
            })}
          </div>
        </div>
      );
    }

    if (ib.type === "boolean" || ib.type === "chat_context") {
      const checked = Boolean(val);
      return (
        <div key={ib.key} className={styles.fieldGroup}>
          <button
            type="button"
            className={`${styles.btn} ${checked ? styles.btnPrimary : ""}`}
            style={{ justifyContent: "space-between" }}
            onClick={() => setFieldValue(ib.key, !checked)}
          >
            <span>{ib.label}</span>
            {checked && <Check size={14} />}
          </button>
        </div>
      );
    }

    if (ib.type === "slider") {
      const min = ib.min_value ?? 1;
      const max = ib.max_value ?? 10;
      const step = ib.step ?? 1;
      const numVal = Number(val ?? min);
      return (
        <div key={ib.key} className={styles.fieldGroup}>
          <div className={styles.fieldLabel}>
            <span>{ib.label}</span>
            <span className={styles.badge}>{numVal}</span>
          </div>
          <input
            type="range"
            min={min}
            max={max}
            step={step}
            value={numVal}
            onChange={(ev) => setFieldValue(ib.key, Number(ev.target.value))}
          />
        </div>
      );
    }

    return (
      <div key={ib.key} className={styles.fieldGroup}>
        <label className={styles.fieldLabel}>
          <span>
            {ib.label}
            {ib.required ? " *" : ""}
          </span>
        </label>
        <input
          type={ib.type === "number" ? "number" : "text"}
          className={styles.input}
          placeholder={ib.placeholder}
          value={String(val ?? "")}
          onChange={(ev) => setFieldValue(ib.key, ev.target.value)}
          required={ib.required}
        />
      </div>
    );
  }

  function resolveBrickData<T>(
    outputs: ComponentRunOutputs,
    dataKey: string | undefined,
    fallbackKey: keyof ComponentRunOutputs,
  ): T | undefined {
    if (dataKey && outputs[dataKey] !== undefined && outputs[dataKey] !== null) {
      return outputs[dataKey] as T;
    }
    return outputs[fallbackKey] as T | undefined;
  }

  function renderOutputsSection(outputs: ComponentRunOutputs) {
    const renderedBricks = manifest.ui_bricks
      .map((ub) => {
          const kpiList =
            ub.kind === "kpi_cards"
              ? resolveBrickData<ComponentRunOutputs["kpis"]>(outputs, ub.data_key, "kpis")
              : undefined;
          if (ub.kind === "kpi_cards" && Array.isArray(kpiList) && kpiList.length > 0) {
            return (
              <section key={ub.id} className={styles.panelCard}>
                <div className={styles.panelHeader}>
                  <div>
                    <h4 className={styles.panelTitle}>{ub.title}</h4>
                    {ub.subtitle && <p className={styles.panelSub}>{ub.subtitle}</p>}
                  </div>
                </div>
                <div className={styles.kpiGrid}>
                  {kpiList.map((k, idx) => (
                    <div key={`${ub.id}-${k.label}-${idx}`} className={styles.kpiCard}>
                      <div className={styles.kpiLabel}>{k.label}</div>
                      <div className={styles.kpiValue}>{k.value}</div>
                      {k.delta && (
                        <div
                          className={`${styles.kpiDelta} ${
                            k.tone === "positive"
                              ? styles.tonePositive
                              : k.tone === "negative"
                                ? styles.toneNegative
                                : ""
                          }`}
                        >
                          {k.delta}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            );
          }

          const gaugeData =
            ub.kind === "gauge"
              ? resolveBrickData<ComponentRunOutputs["gauge"]>(outputs, ub.data_key, "gauge")
              : undefined;
          if (ub.kind === "gauge" && gaugeData) {
            const clamped = Math.max(0, Math.min(100, Number(gaugeData.score) || 0));
            return (
              <section key={ub.id} className={styles.panelCard}>
                <div className={styles.panelHeader}>
                  <div>
                    <h4 className={styles.panelTitle}>{ub.title}</h4>
                    {ub.subtitle && <p className={styles.panelSub}>{ub.subtitle}</p>}
                  </div>
                  {gaugeData.verdict && <span className={styles.badge}>{gaugeData.verdict}</span>}
                </div>
                <div className={styles.gaugeWrap}>
                  <div className={styles.gaugeNumber}>{clamped}/100</div>
                  <div className={styles.gaugeTrack}>
                    <div
                      className={styles.gaugeFill}
                      style={{ transform: `scaleX(${clamped / 100})` }}
                    />
                  </div>
                </div>
                {gaugeData.rationale && (
                  <p className={styles.bentoBody} style={{ marginTop: 8 }}>
                    {gaugeData.rationale}
                  </p>
                )}
              </section>
            );
          }

          const radarData =
            ub.kind === "radar_chart"
              ? resolveBrickData<ComponentRunOutputs["radar_chart"]>(
                  outputs,
                  ub.data_key,
                  "radar_chart",
                )
              : undefined;
          if (ub.kind === "radar_chart" && radarData) {
            return (
              <RadarChartBrickWidget
                key={ub.id}
                title={ub.title}
                subtitle={ub.subtitle}
                data={radarData}
              />
            );
          }

          const progressData =
            ub.kind === "progress_bars"
              ? resolveBrickData<ComponentRunOutputs["progress_bars"]>(
                  outputs,
                  ub.data_key,
                  "progress_bars",
                )
              : undefined;
          if (ub.kind === "progress_bars" && progressData) {
            return (
              <ProgressBarsBrickWidget
                key={ub.id}
                title={ub.title}
                subtitle={ub.subtitle}
                data={progressData}
              />
            );
          }

          const scheduleData =
            ub.kind === "schedule_grid"
              ? resolveBrickData<ComponentRunOutputs["schedule_grid"]>(
                  outputs,
                  ub.data_key,
                  "schedule_grid",
                )
              : undefined;
          if (ub.kind === "schedule_grid" && scheduleData) {
            return (
              <ScheduleGridBrickWidget
                key={ub.id}
                title={ub.title}
                subtitle={ub.subtitle}
                data={scheduleData}
              />
            );
          }

          const matrixData =
            ub.kind === "decision_matrix"
              ? resolveBrickData<ComponentRunOutputs["decision_matrix"]>(
                  outputs,
                  ub.data_key,
                  "decision_matrix",
                )
              : undefined;
          if (ub.kind === "decision_matrix" && matrixData) {
            return (
              <DecisionMatrixBrickWidget
                key={ub.id}
                title={ub.title}
                subtitle={ub.subtitle}
                data={matrixData}
              />
            );
          }

          const accordionData =
            ub.kind === "accordion"
              ? resolveBrickData<ComponentRunOutputs["accordion"]>(
                  outputs,
                  ub.data_key,
                  "accordion",
                )
              : undefined;
          if (ub.kind === "accordion" && Array.isArray(accordionData) && accordionData.length > 0) {
            return (
              <AccordionBrickWidget
                key={ub.id}
                title={ub.title}
                subtitle={ub.subtitle}
                items={accordionData}
              />
            );
          }

          const bentoList =
            ub.kind === "bento_cards"
              ? resolveBrickData<ComponentRunOutputs["cards"]>(outputs, ub.data_key, "cards")
              : undefined;
          if (ub.kind === "bento_cards" && Array.isArray(bentoList) && bentoList.length > 0) {
            return (
              <section key={ub.id} className={styles.panelCard}>
                <div className={styles.panelHeader}>
                  <div>
                    <h4 className={styles.panelTitle}>{ub.title}</h4>
                    {ub.subtitle && <p className={styles.panelSub}>{ub.subtitle}</p>}
                  </div>
                </div>
                <div className={styles.bentoGrid}>
                  {bentoList.map((c, idx) => (
                    <article key={`${ub.id}-${c.title}-${idx}`} className={styles.bentoCard}>
                      <div className={styles.panelHeader} style={{ marginBottom: 2 }}>
                        <h5 className={styles.bentoTitle}>{c.title}</h5>
                        {c.badge && <span className={styles.badge}>{c.badge}</span>}
                      </div>
                      <p className={styles.bentoBody}>{c.body}</p>
                      {c.highlights && c.highlights.length > 0 && (
                        <div className={styles.chipRow}>
                          {c.highlights.map((h) => (
                            <span key={h} className={styles.badge}>
                              {h}
                            </span>
                          ))}
                        </div>
                      )}
                    </article>
                  ))}
                </div>
              </section>
            );
          }

          const tableData =
            ub.kind === "table"
              ? resolveBrickData<ComponentRunOutputs["table"]>(outputs, ub.data_key, "table")
              : undefined;
          if (ub.kind === "table" && tableData && Array.isArray(tableData.columns) && tableData.columns.length > 0) {
            const curFilter = tableFilters[ub.id] ?? "";
            const needle = curFilter.trim().toLowerCase();
            const filteredRows = needle
              ? tableData.rows.filter((row) =>
                  row.some((cell) => String(cell).toLowerCase().includes(needle)),
                )
              : tableData.rows;
            return (
              <section key={ub.id} className={styles.panelCard}>
                <div className={styles.panelHeader}>
                  <div>
                    <h4 className={styles.panelTitle}>{ub.title}</h4>
                    {ub.subtitle && <p className={styles.panelSub}>{ub.subtitle}</p>}
                  </div>
                  <input
                    type="search"
                    className={styles.input}
                    style={{ maxWidth: 210, padding: "5px 9px" }}
                    placeholder="Filtrer les lignes…"
                    value={curFilter}
                    onChange={(ev) =>
                      setTableFilters((prev) => ({ ...prev, [ub.id]: ev.target.value }))
                    }
                  />
                </div>
                <div className={styles.tableWrap}>
                  <table className={styles.dataTable}>
                    <thead>
                      <tr>
                        {tableData.columns.map((col) => (
                          <th key={col}>{col}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {filteredRows.map((row, rIdx) => (
                        <tr key={`${ub.id}-r-${rIdx}`}>
                          {row.map((cell, cIdx) => (
                            <td key={`${ub.id}-c-${rIdx}-${cIdx}`}>{String(cell)}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            );
          }

          const chartData =
            ub.kind === "chart" || ub.kind === "histogram" || ub.kind === "line_chart"
              ? resolveBrickData<ComponentRunOutputs["chart"]>(
                  outputs,
                  ub.data_key,
                  ub.kind === "histogram"
                    ? "histogram"
                    : ub.kind === "line_chart"
                      ? "line_chart"
                      : "chart",
                )
              : undefined;
          if (
            (ub.kind === "chart" || ub.kind === "histogram" || ub.kind === "line_chart") &&
            chartData &&
            ((Array.isArray(chartData.items) && chartData.items.length > 0) ||
              (Array.isArray(chartData.series) && chartData.series.length > 0))
          ) {
            const initialChartMode =
              ub.kind === "line_chart"
                ? "smooth_line"
                : ub.kind === "histogram"
                  ? "histogram"
                  : "hbar";
            return (
              <MultiChartBrickWidget
                key={ub.id}
                title={ub.title}
                subtitle={ub.subtitle}
                data={chartData}
                initialMode={initialChartMode}
              />
            );
          }

          const quizList =
            ub.kind === "quiz"
              ? resolveBrickData<ComponentRunOutputs["quiz"]>(outputs, ub.data_key, "quiz")
              : undefined;
          if (ub.kind === "quiz" && Array.isArray(quizList) && quizList.length > 0) {
            return (
              <QuizBrickWidget
                key={ub.id}
                title={ub.title}
                subtitle={ub.subtitle}
                questions={quizList}
              />
            );
          }

          const clozeList =
            ub.kind === "cloze"
              ? resolveBrickData<ComponentRunOutputs["cloze"]>(outputs, ub.data_key, "cloze")
              : undefined;
          if (ub.kind === "cloze" && Array.isArray(clozeList) && clozeList.length > 0) {
            return (
              <ClozeBrickWidget
                key={ub.id}
                title={ub.title}
                subtitle={ub.subtitle}
                items={clozeList}
              />
            );
          }

          const studySheetData =
            ub.kind === "study_sheet"
              ? resolveBrickData<ComponentRunOutputs["study_sheet"]>(
                  outputs,
                  ub.data_key,
                  "study_sheet",
                )
              : undefined;
          if (ub.kind === "study_sheet" && studySheetData) {
            return (
              <StudySheetBrickWidget
                key={ub.id}
                title={ub.title}
                subtitle={ub.subtitle}
                data={studySheetData}
              />
            );
          }

          const examDrillList =
            ub.kind === "exam_drill"
              ? resolveBrickData<ComponentRunOutputs["exam_drill"]>(
                  outputs,
                  ub.data_key,
                  "exam_drill",
                )
              : undefined;
          if (ub.kind === "exam_drill" && Array.isArray(examDrillList) && examDrillList.length > 0) {
            return (
              <ExamDrillBrickWidget
                key={ub.id}
                title={ub.title}
                subtitle={ub.subtitle}
                items={examDrillList}
              />
            );
          }

          if (ub.kind === "blank_sheet") {
            const bsData = resolveBrickData<ComponentRunOutputs["blank_sheet"]>(
              outputs,
              ub.data_key,
              "blank_sheet",
            );
            const targetKey = ub.data_key || "blank_sheet";
            return (
              <BlankSheetBrickWidget
                key={ub.id}
                title={ub.title}
                subtitle={ub.subtitle}
                data={bsData}
                running={running}
                onSubmitAttempt={(txt, rnd) => handleBlankSheetSubmit(targetKey, txt, rnd)}
              />
            );
          }

          if (ub.kind === "media_gallery" && outputs.media && outputs.media.length > 0) {
            return (
              <section key={ub.id} className={styles.panelCard}>
                <div className={styles.panelHeader}>
                  <div>
                    <h4 className={styles.panelTitle}>{ub.title}</h4>
                    {ub.subtitle && <p className={styles.panelSub}>{ub.subtitle}</p>}
                  </div>
                </div>
                <div className={styles.mediaGrid}>
                  {outputs.media.map((m, mIdx) => (
                    <div key={`${ub.id}-m-${mIdx}`} className={styles.mediaCard}>
                      {m.kind === "image" ? (
                        <img src={m.url} alt={m.caption || ub.title} className={styles.mediaImg} />
                      ) : (
                        <div style={{ padding: 14 }}>
                          <audio controls src={m.url} style={{ width: "100%" }} />
                        </div>
                      )}
                      {m.caption && (
                        <div style={{ padding: "8px 12px", fontSize: 12 }} className={styles.bentoBody}>
                          {m.caption}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            );
          }

          if (ub.kind === "sub_component" && outputs.sub_cards && outputs.sub_cards.length > 0) {
            const matching = outputs.sub_cards.filter(
              (sc) => sc.brick_id === ub.id || !ub.sub_component_id || sc.sub_component_id === ub.sub_component_id,
            );
            if (!matching.length) return null;
            return (
              <section key={ub.id} className={styles.panelCard}>
                <div className={styles.panelHeader}>
                  <div>
                    <h4 className={styles.panelTitle}>{ub.title}</h4>
                    {ub.subtitle && <p className={styles.panelSub}>{ub.subtitle}</p>}
                  </div>
                  <span className={styles.badge}>Sous-composant</span>
                </div>
                <div className={styles.bentoGrid}>
                  {matching.map((sc) => (
                    <div key={sc.brick_id} className={styles.bentoCard}>
                      <div className={styles.panelHeader}>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontWeight: 600 }}>
                          <ComponentIcon icon={sc.icon} size={15} />
                          {sc.name}
                        </span>
                        {sc.outputs.gauge && (
                          <span className={styles.badge}>{sc.outputs.gauge.score}/100</span>
                        )}
                      </div>
                      {sc.outputs.markdown && (
                        <div className={styles.markdownProse}>
                          <MathMarkdown content={sc.outputs.markdown} />
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            );
          }

          const mapData =
            ub.kind === "map"
              ? resolveBrickData<ComponentRunOutputs["map"]>(outputs, ub.data_key, "map")
              : undefined;
          if (ub.kind === "map" && mapData && mapData.points?.length > 0) {
            return <MapBrickWidget key={ub.id} title={ub.title} data={mapData} />;
          }

          const mindMapData =
            ub.kind === "mind_map"
              ? resolveBrickData<ComponentRunOutputs["mind_map"]>(outputs, ub.data_key, "mind_map")
              : undefined;
          if (ub.kind === "mind_map" && mindMapData) {
            return <MindMapBrickWidget key={ub.id} title={ub.title} data={mindMapData} />;
          }

          const checklistData =
            ub.kind === "checklist"
              ? resolveBrickData<ComponentRunOutputs["checklist"]>(outputs, ub.data_key, "checklist")
              : undefined;
          if (ub.kind === "checklist" && Array.isArray(checklistData) && checklistData.length > 0) {
            return <ChecklistBrickWidget key={ub.id} title={ub.title} items={checklistData} />;
          }

          const timelineData =
            ub.kind === "timeline"
              ? resolveBrickData<ComponentRunOutputs["timeline"]>(outputs, ub.data_key, "timeline")
              : undefined;
          if (ub.kind === "timeline" && Array.isArray(timelineData) && timelineData.length > 0) {
            return <TimelineBrickWidget key={ub.id} title={ub.title} steps={timelineData} />;
          }

          const kanbanData =
            ub.kind === "kanban"
              ? resolveBrickData<ComponentRunOutputs["kanban"]>(outputs, ub.data_key, "kanban")
              : undefined;
          if (ub.kind === "kanban" && Array.isArray(kanbanData) && kanbanData.length > 0) {
            return <KanbanBrickWidget key={ub.id} title={ub.title} columns={kanbanData} />;
          }

          const comparisonData =
            ub.kind === "comparison"
              ? resolveBrickData<ComponentRunOutputs["comparison"]>(outputs, ub.data_key, "comparison")
              : undefined;
          if (ub.kind === "comparison" && comparisonData && comparisonData.options?.length > 0) {
            return <ComparisonBrickWidget key={ub.id} title={ub.title} data={comparisonData} />;
          }

          const flashcardsData =
            ub.kind === "flashcards"
              ? resolveBrickData<ComponentRunOutputs["flashcards"]>(outputs, ub.data_key, "flashcards")
              : undefined;
          if (ub.kind === "flashcards" && Array.isArray(flashcardsData) && flashcardsData.length > 0) {
            return <FlashcardsBrickWidget key={ub.id} title={ub.title} cards={flashcardsData} />;
          }

          const markdownData =
            ub.kind === "markdown"
              ? resolveBrickData<string>(outputs, ub.data_key, "markdown")
              : undefined;
          if (ub.kind === "markdown" && markdownData) {
            return (
              <section key={ub.id} className={styles.panelCard}>
                <div className={styles.panelHeader}>
                  <div>
                    <h4 className={styles.panelTitle}>{ub.title}</h4>
                    {ub.subtitle && <p className={styles.panelSub}>{ub.subtitle}</p>}
                  </div>
                </div>
                <div className={styles.markdownProse}>
                  <MathMarkdown content={markdownData} />
                </div>
              </section>
            );
          }

          return null;
        })
      .filter(Boolean);

    const hasExplicitMarkdownBrick = manifest.ui_bricks.some((b) => b.kind === "markdown");
    const showFallbackMarkdown =
      renderedBricks.length === 0 && !hasExplicitMarkdownBrick && Boolean(outputs.markdown);

    return (
      <div className={styles.outputsColumn}>
        {renderedBricks}

        {showFallbackMarkdown && outputs.markdown && (
          <section className={styles.panelCard}>
            <div className={styles.panelHeader}>
              <h4 className={styles.panelTitle}>Synthèse</h4>
            </div>
            <div className={styles.markdownProse}>
              <MathMarkdown content={outputs.markdown} />
            </div>
          </section>
        )}

        {outputs.sources && outputs.sources.length > 0 && (
          <section className={styles.panelCard}>
            <div className={styles.panelHeader}>
              <h4 className={styles.panelTitle}>Sources mobilisées ({outputs.sources.length})</h4>
            </div>
            <div className={styles.chipRow}>
              {outputs.sources.map((s, idx) => {
                const href = s.url && /^https?:\/\//i.test(s.url) ? s.url : null;
                return href ? (
                  <a
                    key={`${href}-${idx}`}
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={styles.btn}
                    style={{ textDecoration: "none", fontSize: 12 }}
                  >
                    <span>{s.title || "Source"}</span>
                    <ExternalLink size={12} />
                  </a>
                ) : (
                  <span key={`src-${idx}`} className={styles.badge}>
                    {s.title || "Référence interne"}
                  </span>
                );
              })}
            </div>
          </section>
        )}
      </div>
    );
  }

  const chatEnabled =
    manifest.chat_config.enabled || manifest.ui_bricks.some((b) => b.kind === "chat");
  const designCfg = resolveDesignConfig(manifest.design_config);
  const themeStyle = buildComponentThemeStyle(designCfg);

  return (
    <div
      className={styles.rendererRoot}
      style={themeStyle}
      data-card-style={designCfg.card_style}
      data-bg-pattern={designCfg.bg_pattern}
    >
      <ComponentHeroBanner
        name={component.name}
        tagline={component.tagline || component.mission}
        design={designCfg}
        fallbackIcon={<ComponentIcon icon={component.icon} size={26} />}
      />

      {/* Barre d'état, mode de rendu, mémoire persistante & ponts de sortie */}
      <div className={styles.topBar}>
        <div className={styles.topBarMeta}>
          <span className={styles.badge}>v{component.version_number || 1}</span>
          <button
            type="button"
            className={`${styles.btn} ${activeRenderMode === "custom_html" ? styles.btnPrimary : ""}`}
            onClick={() =>
              setActiveRenderMode((m) => (m === "native" ? "custom_html" : "native"))
            }
          >
            {activeRenderMode === "native" ? <Sparkles size={14} /> : <Code2 size={14} />}
            <span>
              {activeRenderMode === "native"
                ? component.custom_html
                  ? "Artifact UI sur-mesure"
                  : "Créer en Artifact UI Live"
                : "Voir Briques React natives"}
            </span>
          </button>
          {manifest.state_config.enabled && (
            <button
              type="button"
              className={styles.btn}
              onClick={() => setShowStatePanel((v) => !v)}
            >
              <Database size={14} />
              <span>Mémoire du composant</span>
            </button>
          )}
          {!compactPreview && runs.length > 0 && (
            <button
              type="button"
              className={styles.btn}
              onClick={() => setShowHistoryPanel((v) => !v)}
            >
              <History size={14} />
              <span>Sessions ({runs.length})</span>
            </button>
          )}
        </div>

        {activeRun && !compactPreview && (
          <div className={styles.topBarActions}>
            <button
              type="button"
              className={styles.btn}
              disabled={Boolean(bridgingTarget)}
              onClick={() => void handleBridge("chat")}
              title="Envoyer ce résultat dans le tchat principal"
            >
              {bridgingTarget === "chat" ? (
                <LoaderCircle size={13} className={styles.spin} />
              ) : (
                <Share2 size={13} />
              )}
              <span>Vers Tchat</span>
            </button>
            <button
              type="button"
              className={styles.btn}
              disabled={Boolean(bridgingTarget)}
              onClick={() => void handleBridge("page")}
              title="Créer un brouillon dans monClair Pages"
            >
              {bridgingTarget === "page" ? (
                <LoaderCircle size={13} className={styles.spin} />
              ) : (
                <FileText size={13} />
              )}
              <span>Vers Page</span>
            </button>
            <button
              type="button"
              className={styles.btn}
              disabled={Boolean(bridgingTarget)}
              onClick={() => void handleBridge("presentation")}
              title="Créer un storyboard dans Studio Présentations"
            >
              {bridgingTarget === "presentation" ? (
                <LoaderCircle size={13} className={styles.spin} />
              ) : (
                <Presentation size={13} />
              )}
              <span>Vers Présentation</span>
            </button>
          </div>
        )}
      </div>

      {error && (
        <div className={styles.errorBanner} role="alert">
          {error}
        </div>
      )}
      {bridgeNotice && <div className={styles.noticeBanner}>{bridgeNotice}</div>}

      {showStatePanel && manifest.state_config.enabled && (
        <section className={styles.panelCard}>
          <div className={styles.panelHeader}>
            <div>
              <h4 className={styles.panelTitle}>État persistant du composant</h4>
              {manifest.state_config.description && (
                <p className={styles.panelSub}>{manifest.state_config.description}</p>
              )}
            </div>
            <button type="button" className={styles.btn} onClick={() => void handleResetState()}>
              <RotateCcw size={13} />
              <span>Réinitialiser</span>
            </button>
          </div>
          <pre
            style={{
              margin: 0,
              padding: 10,
              borderRadius: 8,
              background: "var(--bg-canvas)",
              border: "1px solid var(--border-subtle)",
              fontSize: 12,
              overflowX: "auto",
            }}
          >
            {JSON.stringify(localState, null, 2)}
          </pre>
        </section>
      )}

      {showHistoryPanel && runs.length > 0 && (
        <section className={styles.panelCard}>
          <div className={styles.panelHeader}>
            <h4 className={styles.panelTitle}>Historique des sessions</h4>
            <button
              type="button"
              className={styles.btn}
              onClick={() => {
                setSelectedRunId(null);
                setLocalRun(null);
              }}
            >
              <span>Nouvelle session vierge</span>
            </button>
          </div>
          <div className={styles.chipRow}>
            {runs.map((r) => (
              <div key={r.id} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                <button
                  type="button"
                  className={`${styles.chip} ${activeRun?.id === r.id ? styles.chipActive : ""}`}
                  onClick={() => {
                    setSelectedRunId(r.id);
                    setLocalRun(r);
                  }}
                >
                  {r.title}
                </button>
                <button
                  type="button"
                  className={styles.btn}
                  style={{ minHeight: 28, padding: "2px 6px" }}
                  aria-label={`Supprimer la session ${r.title}`}
                  onClick={() => void handleDeleteRun(r.id)}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {activeRenderMode === "custom_html" ? (
        <DynamicComponentArtifactFrame
          componentId={component.id}
          componentName={component.name}
          initialHtml={component.custom_html || ""}
          currentModel={currentModel}
          iframeRef={iframeRef}
          onEnsureSaved={async () => {
            if (!onEnsureSavedBeforeExecute) return null;
            const savedId = await onEnsureSavedBeforeExecute();
            return savedId ? { ...component, id: savedId } : null;
          }}
          onArtifactUpdated={onArtifactUpdated}
        />
      ) : (
        <div
          className={
            manifest.input_bricks.length > 0 && !compactPreview
              ? styles.layoutGrid
              : styles.layoutSingle
          }
        >
          {manifest.input_bricks.length > 0 && (
            <form className={styles.panelCard} onSubmit={(ev) => void handleExecute(ev)}>
              <div className={styles.panelHeader}>
                <div>
                  <h4 className={styles.panelTitle}>Entrées du composant</h4>
                  <p className={styles.panelSub}>
                    Renseignez les paramètres puis lancez l&apos;exécution.
                  </p>
                </div>
              </div>
              <div className={styles.formStack}>
                {manifest.input_bricks.map((ib) => renderInputField(ib))}
                <button
                  type="submit"
                  className={`${styles.btn} ${styles.btnPrimary}`}
                  disabled={running || (!component.id && !onEnsureSavedBeforeExecute)}
                >
                  {running ? (
                    <>
                      <LoaderCircle size={15} className={styles.spin} />
                      <span>Exécution en cours…</span>
                    </>
                  ) : (
                    <>
                      <Play size={15} />
                      <span>Exécuter le composant</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          )}

          <div className={styles.outputsColumn}>
            {!activeRun &&
              manifest.ui_bricks
                .filter((ub) => ub.kind === "blank_sheet")
                .map((ub) => (
                  <BlankSheetBrickWidget
                    key={`pre-${ub.id}`}
                    title={ub.title}
                    subtitle={ub.subtitle}
                    running={running}
                    onSubmitAttempt={(txt, rnd) =>
                      handleBlankSheetSubmit(ub.data_key || "blank_sheet", txt, rnd)
                    }
                  />
                ))}

            {!activeRun &&
              !running &&
              !manifest.ui_bricks.some((ub) => ub.kind === "blank_sheet") && (
                <div className={styles.emptyState}>
                  <strong>Prêt à lancer « {component.name} ».</strong>
                  <p style={{ margin: "6px 0 0" }}>
                    {component.tagline ||
                      component.mission ||
                      "Exécutez le composant à gauche pour générer ses cartes, indicateurs et analyses."}
                  </p>
                  {manifest.input_bricks.length === 0 &&
                    (component.id || onEnsureSavedBeforeExecute) && (
                      <button
                        type="button"
                        className={`${styles.btn} ${styles.btnPrimary}`}
                        style={{ marginTop: 12 }}
                        onClick={() => void handleExecute()}
                      >
                        <Play size={14} />
                        <span>Lancer maintenant</span>
                      </button>
                    )}
                </div>
              )}

            {running && !activeRun && (
              <div className={styles.emptyState}>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                  <LoaderCircle size={16} className={styles.spin} />
                  Collecte des connecteurs monClair et génération structurée en cours…
                </span>
              </div>
            )}

            {activeRun && renderOutputsSection(activeRun.outputs)}

            {chatEnabled && (
              <section className={styles.panelCard}>
                <div className={styles.panelHeader}>
                  <div>
                    <h4 className={styles.panelTitle}>Tchat intégré du composant</h4>
                    <p className={styles.panelSub}>{manifest.chat_config.welcome_message}</p>
                  </div>
                </div>

                {manifest.chat_config.suggested_starters.length > 0 && (
                  <div className={styles.chipRow} style={{ marginBottom: 10 }}>
                    {manifest.chat_config.suggested_starters.map((st) => (
                      <button
                        key={st}
                        type="button"
                        className={styles.chip}
                        disabled={running || !component.id}
                        onClick={() => void handleExecute(undefined, st)}
                      >
                        {st}
                      </button>
                    ))}
                  </div>
                )}

                <div className={styles.chatBox}>
                  {activeRun && activeRun.messages.length > 0 && (
                    <div
                      ref={chatScrollRef}
                      className={styles.chatTranscript}
                      onScroll={(ev) => {
                        const t = ev.currentTarget;
                        pinnedBottomRef.current =
                          t.scrollHeight - t.scrollTop - t.clientHeight < 36;
                      }}
                    >
                      {activeRun.messages.map((m, idx) => (
                        <div
                          key={`msg-${idx}-${m.role}`}
                          className={
                            m.role === "user"
                              ? styles.chatBubbleUser
                              : styles.chatBubbleAssistant
                          }
                        >
                          <MathMarkdown content={m.content} />
                        </div>
                      ))}
                    </div>
                  )}

                  <div className={styles.chatComposer}>
                    <input
                      type="text"
                      className={styles.input}
                      placeholder={manifest.chat_config.placeholder}
                      value={chatInput}
                      disabled={running || !component.id}
                      onChange={(ev) => setChatInput(ev.target.value)}
                      onKeyDown={(ev) => {
                        if (ev.key === "Enter" && !ev.shiftKey && chatInput.trim()) {
                          ev.preventDefault();
                          void handleExecute(undefined, chatInput.trim());
                        }
                      }}
                    />
                    <button
                      type="button"
                      className={`${styles.btn} ${styles.btnPrimary}`}
                      disabled={running || !chatInput.trim() || !component.id}
                      aria-label="Envoyer au composant"
                      onClick={() => void handleExecute(undefined, chatInput.trim())}
                    >
                      {running ? (
                        <LoaderCircle size={15} className={styles.spin} />
                      ) : (
                        <Send size={15} />
                      )}
                    </button>
                  </div>
                </div>
              </section>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
