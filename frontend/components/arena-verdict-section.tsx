"use client";

import { useMemo, useState } from "react";
import ReactMarkdown from "react-markdown";
import {
  BookOpen,
  Brain,
  ChevronDown,
  ChevronRight,
  Download,
  Gavel,
  LoaderCircle,
  MessageSquarePlus,
  Plus,
  Search,
  Square,
  Trash2,
} from "lucide-react";
import {
  markdownRehypePlugins,
  markdownRemarkPlugins,
  normalizeMathMarkdown,
} from "@/components/chat-attachment-analysis";
import { ChatDiagramBlock, extractDiagramFromPreChildren } from "@/components/diagrams/ChatDiagramBlock";
import { ModelModal } from "@/components/model-modal";
import type { Model } from "@/lib/api";
import {
  getDebateVerdicts,
  getEffortLabel,
  type ArenaDebateDetail,
  type ArenaReasoningEffort,
} from "@/lib/arena-api";
import {
  EFFORT_OPTIONS,
  groupModelsByProvider,
  shortModelLabel,
} from "@/lib/arena-models-utils";
import { safeChatUrlTransform } from "@/lib/url-safety";
import styles from "./arena-studio.module.css";

export interface LiveVerdictState {
  running: boolean;
  model: string;
  thinking: string;
  content: string;
}

interface ArenaVerdictSectionProps {
  debate: ArenaDebateDetail;
  models: Model[];
  defaultModel: string;
  liveVerdict: LiveVerdictState | null;
  isStreaming: boolean;
  exportBusy: boolean;
  onGenerateVerdict: (judgeModel: string, reasoningEffort: ArenaReasoningEffort) => void;
  onDeleteVerdict: (verdictId: string) => void;
  onStopStream: () => void;
  onExportBrain: () => void;
  onContinueChat: (verdictId?: string) => void;
  onDownloadMarkdown: () => void;
  onRefreshModels?: () => Promise<void>;
  onModelModalOpenChange?: (open: boolean) => void;
}

function formatDuration(ms: number): string {
  if (!ms || ms <= 0) return "";
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

function VerdictThinkingBlock({
  thinking,
  isStreaming,
}: {
  thinking: string;
  isStreaming?: boolean;
}) {
  const [open, setOpen] = useState<boolean>(false);
  if (!thinking && !isStreaming) return null;
  return (
    <div className={styles.thinkingBox}>
      <button
        type="button"
        className={styles.thinkingToggle}
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <Brain size={13} />
          {isStreaming
            ? "Délibération interne du Juge (réflexion en cours…)"
            : `Délibération interne du Juge (${thinking.length} car.)`}
        </span>
        {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
      </button>
      {open && (
        <div className={styles.thinkingContent}>
          {thinking || "Réflexion en cours…"}
        </div>
      )}
    </div>
  );
}

export function ArenaVerdictSection({
  debate,
  models,
  defaultModel,
  liveVerdict,
  isStreaming,
  exportBusy,
  onGenerateVerdict,
  onDeleteVerdict,
  onStopStream,
  onExportBrain,
  onContinueChat,
  onDownloadMarkdown,
  onRefreshModels,
  onModelModalOpenChange,
}: ArenaVerdictSectionProps) {
  const verdicts = useMemo(() => getDebateVerdicts(debate), [debate]);
  const [selectedVerdictId, setSelectedVerdictId] = useState<string | null>(null);
  const [judgeModelChoice, setJudgeModelChoice] = useState<string>(
    () => debate.judge_model || defaultModel || models[0]?.id || ""
  );
  const [judgeEffort, setJudgeEffort] = useState<ArenaReasoningEffort>("high");
  const [pickerOpen, setPickerOpen] = useState<boolean>(false);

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
    if (judgeModelChoice && !base.some((m) => m.id === judgeModelChoice)) {
      return [{ id: judgeModelChoice, name: judgeModelChoice, vision: false }, ...base];
    }
    return base;
  }, [models, defaultModel, judgeModelChoice]);

  const groupedModels = useMemo(() => groupModelsByProvider(modelOptions), [modelOptions]);

  const activeVerdict = useMemo(() => {
    if (verdicts.length === 0) return null;
    if (selectedVerdictId) {
      const found = verdicts.find((v) => v.id === selectedVerdictId);
      if (found) return found;
    }
    return verdicts[verdicts.length - 1];
  }, [verdicts, selectedVerdictId]);

  const openPicker = () => {
    setPickerOpen(true);
    onModelModalOpenChange?.(true);
  };

  const closePicker = () => {
    setPickerOpen(false);
    onModelModalOpenChange?.(false);
  };

  const showingLive = Boolean(liveVerdict?.running);
  const displayedContent = showingLive ? liveVerdict?.content || "" : activeVerdict?.content || "";
  const displayedThinking = showingLive ? liveVerdict?.thinking || "" : activeVerdict?.thinking || "";
  const displayedModel = showingLive
    ? liveVerdict?.model || judgeModelChoice
    : activeVerdict?.model || debate.judge_model || defaultModel;

  if (debate.current_round < 1 && !showingLive && verdicts.length === 0) {
    return null;
  }

  return (
    <section className={styles.verdictCard}>
      <header className={styles.verdictHead}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", minWidth: 0 }}>
          <Gavel size={16} />
          <strong>
            {verdicts.length > 1
              ? `Verdicts du Juge (${verdicts.length})`
              : "Verdict final du Juge"}
          </strong>
          {(showingLive || activeVerdict) && (
            <span className={styles.turnModelTag}>
              ({shortModelLabel(displayedModel, modelOptions)}
              {!showingLive && activeVerdict
                ? ` · R${activeVerdict.round_number} · ${getEffortLabel(activeVerdict.reasoning_effort)}${
                    activeVerdict.duration_ms > 0 ? ` · ${formatDuration(activeVerdict.duration_ms)}` : ""
                  }`
                : ""}
              )
            </span>
          )}
          {showingLive && <LoaderCircle size={14} className="animate-spin" />}
        </div>

        <div className={styles.verdictActions}>
          {showingLive ? (
            <button type="button" className={`${styles.btnDanger} ${styles.btnSm}`} onClick={onStopStream}>
              <Square size={13} /> Interrompre
            </button>
          ) : activeVerdict ? (
            <>
              <button
                type="button"
                className={`${styles.btn} ${styles.btnSm}`}
                disabled={exportBusy}
                onClick={onExportBrain}
              >
                <BookOpen size={13} /> 2e Cerveau
              </button>
              <button
                type="button"
                className={`${styles.btn} ${styles.btnSm}`}
                disabled={exportBusy}
                onClick={() => onContinueChat(activeVerdict.id)}
              >
                <MessageSquarePlus size={13} /> Continuer dans le Tchat
              </button>
              <button
                type="button"
                className={`${styles.btn} ${styles.btnSm}`}
                onClick={onDownloadMarkdown}
              >
                <Download size={13} /> Markdown
              </button>
            </>
          ) : null}
        </div>
      </header>

      {/* Sélecteur d'onglets lorsqu'au moins 1 verdict est enregistré */}
      {verdicts.length > 0 && (
        <div className={styles.verdictTabsBar} role="tablist" aria-label="Historique des verdicts">
          {verdicts.map((v) => {
            const isActive = !showingLive && activeVerdict?.id === v.id;
            return (
              <div
                key={v.id}
                className={`${styles.verdictTab} ${isActive ? styles.verdictTabActive : ""}`}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  className={styles.verdictTabBtn}
                  onClick={() => setSelectedVerdictId(v.id)}
                  title={`${v.model} · Round ${v.round_number} · ${getEffortLabel(v.reasoning_effort)}`}
                >
                  <span>#{v.verdict_index}</span>
                  <span>{shortModelLabel(v.model, modelOptions)}</span>
                  <span className={styles.durationTag}>R{v.round_number}</span>
                </button>
                {!isStreaming && (
                  <button
                    type="button"
                    className={styles.verdictTabDelete}
                    aria-label={`Supprimer le verdict #${v.verdict_index} (${v.model})`}
                    title="Supprimer ce verdict"
                    onClick={() => onDeleteVerdict(v.id)}
                  >
                    <Trash2 size={12} />
                  </button>
                )}
              </div>
            );
          })}
          {showingLive && (
            <span className={`${styles.verdictTab} ${styles.verdictTabActive}`}>
              <span className={styles.verdictTabBtn}>
                <LoaderCircle size={12} className="animate-spin" />
                <span>#{verdicts.length + 1} · {shortModelLabel(displayedModel, modelOptions)}</span>
              </span>
            </span>
          )}
        </div>
      )}

      {/* Contenu du verdict sélectionné ou en cours de génération */}
      {(showingLive || activeVerdict) && (
        <>
          <VerdictThinkingBlock
            thinking={displayedThinking}
            isStreaming={showingLive && !displayedContent}
          />
          <div className={styles.turnCardBody}>
            {displayedContent ? (
              <ReactMarkdown
                urlTransform={safeChatUrlTransform}
                remarkPlugins={markdownRemarkPlugins}
                rehypePlugins={markdownRehypePlugins}
                components={{
                  pre: ({ children }) => {
                    const diagram = extractDiagramFromPreChildren(children);
                    if (diagram) {
                      return <ChatDiagramBlock kind={diagram.kind} source={diagram.source} streaming={showingLive} compact />;
                    }
                    return <pre>{children}</pre>;
                  },
                }}
              >
                {normalizeMathMarkdown(displayedContent)}
              </ReactMarkdown>
            ) : (
              <span className={styles.durationTag}>Synthèse d&apos;arbitrage en cours…</span>
            )}
          </div>
        </>
      )}

      {/* Barre pour lancer ou refaire le verdict avec n'importe quel autre modèle */}
      {!isStreaming && debate.current_round >= 1 && (
        <div className={styles.verdictLauncherBar}>
          <div className={styles.verdictLauncherLabel}>
            <Gavel size={14} />
            <span>
              {verdicts.length > 0
                ? "Refaire un verdict avec un autre modèle (conservé dans l'historique)"
                : "Choisir le modèle Juge pour rendre le verdict"}
            </span>
          </div>
          <div className={styles.verdictLauncherControls}>
            <div className={styles.modelSelectRow} style={{ flex: "1 1 240px", minWidth: 200 }}>
              <select
                className={styles.select}
                value={judgeModelChoice}
                onChange={(e) => setJudgeModelChoice(e.target.value)}
                aria-label="Modèle Juge pour ce verdict"
                style={{ padding: "6px 10px", fontSize: "0.81rem" }}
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
                onClick={openPicker}
                aria-label="Ouvrir le catalogue complet des modèles pour le Juge"
                title="Ouvrir le catalogue complet des modèles"
                style={{ height: 33, width: 33 }}
              >
                <Search size={14} />
              </button>
            </div>

            <select
              className={styles.select}
              value={judgeEffort}
              onChange={(e) => setJudgeEffort(e.target.value as ArenaReasoningEffort)}
              aria-label="Effort de réflexion du Juge"
              style={{ width: 165, padding: "6px 10px", fontSize: "0.81rem" }}
            >
              {EFFORT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>

            <button
              type="button"
              className={`${verdicts.length > 0 ? styles.btn : styles.btnPrimary} ${styles.btnSm}`}
              disabled={!judgeModelChoice}
              onClick={() => {
                setSelectedVerdictId(null);
                onGenerateVerdict(judgeModelChoice, judgeEffort);
              }}
            >
              {verdicts.length > 0 ? (
                <>
                  <Plus size={14} /> Nouveau verdict
                </>
              ) : (
                <>
                  <Gavel size={14} /> Générer le Verdict
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {pickerOpen && (
        <ModelModal
          currentModel={judgeModelChoice}
          models={modelOptions}
          serverDefaultModel={defaultModel}
          onSelectModel={(modelId) => {
            setJudgeModelChoice(modelId);
            closePicker();
          }}
          onClose={closePicker}
          onRefreshModels={onRefreshModels}
        />
      )}
    </section>
  );
}
