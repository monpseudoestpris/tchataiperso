"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { History, Plus, Scale, Trash2, X } from "lucide-react";
import { ArenaRoundView, type LiveSeatState, type LiveVerdictState } from "@/components/arena-round-view";
import { ArenaSetupPanel } from "@/components/arena-setup-panel";
import { BrainInlineDialog } from "@/components/brain-inline-dialog";
import {
  StudioFullscreenButton,
  useModalEscape,
  useStudioFullscreen,
} from "@/components/studio-modal-controls";
import { OfflineModeToggle } from "@/components/offline-mode-toggle";
import { OFFLINE_DISABLED_REASON, useOfflineMode } from "@/lib/offline-mode";
import type { Model } from "@/lib/api";
import { errorMessage, isAbortError } from "@/lib/api-client";
import {
  continueArenaDebateInChat,
  createArenaDebate,
  createArenaPanel,
  deleteArenaDebate,
  deleteArenaPanel,
  deleteArenaVerdict,
  exportArenaDebateToBrain,
  fetchArenaDebate,
  fetchArenaDebates,
  fetchArenaPanels,
  fetchArenaPresets,
  getDebateVerdicts,
  startArenaRoundsJob,
  startArenaVerdictJob,
  stopArenaJob,
  subscribeArenaEvents,
  updateArenaDebateSeats,
  type ArenaAttachment,
  type ArenaDebateDetail,
  type ArenaDebateSummary,
  type ArenaExecutionMode,
  type ArenaPanel,
  type ArenaPostureSpec,
  type ArenaPresetSpec,
  type ArenaReasoningEffort,
  type ArenaSeatConfig,
} from "@/lib/arena-api";
import styles from "./arena-studio.module.css";

export interface ArenaStudioModalProps {
  isOpen: boolean;
  onClose: () => void;
  models: Model[];
  defaultModel: string;
  embedded?: boolean;
  initialDebateId?: string | null;
  initialPrompt?: string | null;
  onRefreshModels?: () => Promise<void>;
  onOpenConversation?: (conversationId: string) => void;
}

const FALLBACK_POSTURES: ArenaPostureSpec[] = [
  { id: "neutral", label: "Neutre (Modèle pur)", short_label: "Neutre", description: "", instruction: "" },
  { id: "skeptic", label: "Chasseur de failles", short_label: "Sceptique", description: "", instruction: "" },
  { id: "formalist", label: "Formaliste", short_label: "Formaliste", description: "", instruction: "" },
  { id: "pragmatist", label: "Pragmatique", short_label: "Pragmatique", description: "", instruction: "" },
  { id: "alternative", label: "Approche alternative", short_label: "Alternatif", description: "", instruction: "" },
];

const FALLBACK_PRESETS: ArenaPresetSpec[] = [
  {
    id: "algorithm",
    label: "Revue d'Algorithme",
    description: "Confronte preuve de correction, complexité, contre-exemples et performance réelle.",
    default_rounds: 2,
    default_reasoning_effort: "high",
    seat_postures: ["formalist", "skeptic", "pragmatist"],
    seat_labels: ["Formaliste", "Contre-exemples", "Pragmatique"],
  },
  {
    id: "architecture",
    label: "Architecture Système",
    description: "Oppose simplicité opérationnelle, risques et architectures alternatives.",
    default_rounds: 2,
    default_reasoning_effort: "medium",
    seat_postures: ["pragmatist", "skeptic", "alternative"],
    seat_labels: ["Pragmatique", "Red-Team", "Alternative"],
  },
  {
    id: "open",
    label: "Sujet ouvert & Stratégie",
    description: "Débat contradictoire sur une décision complexe ou thèse scientifique.",
    default_rounds: 2,
    default_reasoning_effort: "medium",
    seat_postures: ["neutral", "skeptic", "alternative"],
    seat_labels: ["Analyste", "Sceptique", "Contre-pied"],
  },
];

const FALLBACK_COLORS = ["#4f46e5", "#0891b2", "#d97706", "#dc2626", "#059669", "#7c3aed"];

export function ArenaStudioModal({
  isOpen,
  onClose,
  models,
  defaultModel,
  embedded = false,
  initialDebateId = null,
  initialPrompt = null,
  onRefreshModels,
  onOpenConversation,
}: ArenaStudioModalProps) {
  const router = useRouter();
  const { isFullscreen, toggleFullscreen } = useStudioFullscreen(true);
  const { isOffline } = useOfflineMode();
  const [modelModalOpen, setModelModalOpen] = useState<boolean>(false);

  const [presets, setPresets] = useState<ArenaPresetSpec[]>(FALLBACK_PRESETS);
  const [postures, setPostures] = useState<ArenaPostureSpec[]>(FALLBACK_POSTURES);
  const [seatColors, setSeatColors] = useState<string[]>(FALLBACK_COLORS);
  const [minSeats, setMinSeats] = useState<number>(2);
  const [maxSeats, setMaxSeats] = useState<number>(6);
  const [maxRounds, setMaxRounds] = useState<number>(8);

  const [savedPanels, setSavedPanels] = useState<ArenaPanel[]>([]);
  const [debates, setDebates] = useState<ArenaDebateSummary[]>([]);
  const [activeDebate, setActiveDebate] = useState<ArenaDebateDetail | null>(null);
  const [mobileHistoryOpen, setMobileHistoryOpen] = useState<boolean>(false);

  const [isCreating, setIsCreating] = useState<boolean>(false);
  const [streamingRoundNumber, setStreamingRoundNumber] = useState<number | null>(null);
  const [executionMode, setExecutionMode] = useState<ArenaExecutionMode>("sequential");
  const [liveSeats, setLiveSeats] = useState<Record<string, LiveSeatState>>({});
  const [liveStatus, setLiveStatus] = useState<string>("");
  const [liveVerdict, setLiveVerdict] = useState<LiveVerdictState | null>(null);

  const [errorText, setErrorText] = useState<string>("");
  const [exportBusy, setExportBusy] = useState<boolean>(false);
  const [exportBanner, setExportBanner] = useState<{ text: string; openUrl?: string } | null>(null);
  const [pendingDeleteDebateId, setPendingDeleteDebateId] = useState<string | null>(null);

  useModalEscape(isOpen && !embedded, onClose, {
    disabled: streamingRoundNumber !== null || Boolean(liveVerdict?.running) || modelModalOpen,
  });

  const abortRef = useRef<AbortController | null>(null);

  const detachSubscription = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStreamingRoundNumber(null);
    setLiveSeats({});
    setLiveStatus("");
    setLiveVerdict(null);
  }, []);

  const stopActiveJob = useCallback(async () => {
    const targetId = activeDebate?.id;
    detachSubscription();
    if (!targetId) return;
    try {
      await stopArenaJob(targetId);
    } catch (err) {
      setErrorText(errorMessage(err));
    }
  }, [activeDebate?.id, detachSubscription]);

  useEffect(() => {
    return () => {
      // Ne coupe que l'écoute SSE locale : le job serveur continue en arrière-plan !
      abortRef.current?.abort();
    };
  }, []);

  const refreshSidebar = useCallback(async () => {
    try {
      const [debRes, panRes] = await Promise.all([fetchArenaDebates(40), fetchArenaPanels()]);
      setDebates(debRes.debates);
      setSavedPanels(panRes.panels);
    } catch {
      // Non-bloquant
    }
  }, []);

  const attachToDebateStream = useCallback(
    async (debateId: string) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      try {
        await subscribeArenaEvents(
          debateId,
          (ev) => {
            if (ev.type === "idle") {
              setStreamingRoundNumber(null);
              setLiveSeats({});
              setLiveStatus("");
              setLiveVerdict(null);
            } else if (ev.type === "snapshot") {
              setLiveStatus(ev.status_message);
              if (ev.kind === "rounds") {
                setStreamingRoundNumber(ev.round_number ?? 1);
                setLiveSeats(ev.live_seats);
                setLiveVerdict(null);
              } else if (ev.kind === "verdict") {
                setStreamingRoundNumber(null);
                setLiveSeats({});
                setLiveVerdict(ev.live_verdict);
              }
            } else if (ev.type === "status") {
              setLiveStatus(ev.message);
            } else if (ev.type === "web_sources") {
              setActiveDebate((prev) => (prev && prev.id === debateId ? { ...prev, web_sources: ev.sources } : prev));
            } else if (ev.type === "seat_start") {
              setStreamingRoundNumber(ev.round_number);
              setLiveSeats((prev) => ({
                ...prev,
                [ev.seat_id]: {
                  seat_id: ev.seat_id,
                  seat_index: ev.seat_index,
                  seat_label: ev.seat_label,
                  model: ev.model,
                  posture: ev.posture,
                  reasoning_effort: ev.reasoning_effort,
                  thinking: "",
                  content: "",
                  done: false,
                  stance_badge: ev.round_number === 1 && ev.seat_index === 0 ? "initial" : "maintains",
                  duration_ms: 0,
                  error_message: "",
                },
              }));
            } else if (ev.type === "seat_thought") {
              setLiveSeats((prev) => {
                const cur = prev[ev.seat_id];
                if (!cur) return prev;
                return { ...prev, [ev.seat_id]: { ...cur, thinking: cur.thinking + ev.text } };
              });
            } else if (ev.type === "seat_delta") {
              setLiveSeats((prev) => {
                const cur = prev[ev.seat_id];
                if (!cur) return prev;
                return { ...prev, [ev.seat_id]: { ...cur, content: cur.content + ev.text } };
              });
            } else if (ev.type === "seat_done") {
              setLiveSeats((prev) => {
                const cur = prev[ev.seat_id];
                if (!cur) return prev;
                return {
                  ...prev,
                  [ev.seat_id]: {
                    ...cur,
                    done: true,
                    content: ev.content,
                    thinking: ev.thinking,
                    stance_badge: ev.stance_badge,
                    duration_ms: ev.duration_ms,
                    error_message: ev.error_message,
                  },
                };
              });
            } else if (ev.type === "seat_error") {
              setLiveSeats((prev) => {
                const cur = prev[ev.seat_id];
                if (!cur) return prev;
                return {
                  ...prev,
                  [ev.seat_id]: {
                    ...cur,
                    done: true,
                    error_message: ev.error,
                    duration_ms: ev.duration_ms,
                  },
                };
              });
            } else if (ev.type === "round_done") {
              setLiveSeats({});
              setActiveDebate((prev) => {
                if (!prev || prev.id !== debateId) return prev;
                const existingIds = new Set(prev.turns.map((t) => t.id));
                const newTurns = ev.turns.filter((t) => !existingIds.has(t.id));
                return {
                  ...prev,
                  current_round: ev.round_number,
                  web_sources: ev.web_sources,
                  turns: [...prev.turns, ...newTurns],
                };
              });
              void refreshSidebar();
            } else if (ev.type === "verdict_start") {
              setLiveVerdict({ running: true, model: ev.model, thinking: "", content: "" });
            } else if (ev.type === "verdict_thought") {
              setLiveVerdict((prev) => (prev ? { ...prev, thinking: prev.thinking + ev.text } : prev));
            } else if (ev.type === "verdict_delta") {
              setLiveVerdict((prev) => (prev ? { ...prev, content: prev.content + ev.text } : prev));
            } else if (ev.type === "verdict_done") {
              setLiveVerdict(null);
              setActiveDebate((prev) => {
                if (!prev || prev.id !== debateId) return prev;
                const existing = getDebateVerdicts(prev).filter((v) => v.id !== "legacy");
                const nextVerdicts = ev.verdict
                  ? existing.some((v) => v.id === ev.verdict?.id)
                    ? existing
                    : [...existing, ev.verdict]
                  : existing;
                return {
                  ...prev,
                  verdict_model: ev.model,
                  verdict_thinking: ev.thinking,
                  verdict_content: ev.content,
                  verdicts: nextVerdicts,
                  verdict_count: Math.max(nextVerdicts.length, 1),
                  status: "completed",
                  has_verdict: true,
                };
              });
            } else if (ev.type === "job_error" || ev.type === "error") {
              setErrorText(ev.message);
            }
          },
          controller.signal
        );
      } catch (err) {
        if (!isAbortError(err)) {
          setErrorText(errorMessage(err));
        }
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
          setStreamingRoundNumber(null);
          setLiveSeats({});
          setLiveStatus("");
          setLiveVerdict(null);
        }
      }

      // Resynchroniser l'état persisté depuis la DB
      try {
        const fresh = await fetchArenaDebate(debateId);
        setActiveDebate((prev) => (prev && prev.id === debateId ? fresh : prev));
      } catch {
        // Non-bloquant
      }
      await refreshSidebar();
    },
    [refreshSidebar]
  );

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    void (async () => {
      try {
        const [presetRes, debRes, panRes] = await Promise.all([
          fetchArenaPresets(),
          fetchArenaDebates(40),
          fetchArenaPanels(),
        ]);
        if (cancelled) return;
        setPresets(presetRes.presets);
        setPostures(presetRes.postures);
        setSeatColors(presetRes.seat_colors);
        setMinSeats(presetRes.min_seats);
        setMaxSeats(presetRes.max_seats);
        setMaxRounds(presetRes.max_rounds);
        setDebates(debRes.debates);
        setSavedPanels(panRes.panels);

        if (initialDebateId) {
          const detail = await fetchArenaDebate(initialDebateId);
          if (!cancelled) {
            setActiveDebate(detail);
            if (detail.is_running) {
              void attachToDebateStream(detail.id);
            }
          }
        }
      } catch (err) {
        if (!cancelled) setErrorText(errorMessage(err));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isOpen, initialDebateId, attachToDebateStream]);

  const executeBackgroundRounds = useCallback(
    async (
      debateId: string,
      roundsCount: number,
      userDirective: string,
      modeOverride?: ArenaExecutionMode,
      attachments: ArenaAttachment[] = [],
      expectedNextRound = 1
    ) => {
      setErrorText("");
      setExportBanner(null);
      setStreamingRoundNumber(expectedNextRound);
      setLiveSeats({});
      setLiveStatus(`Lancement du Round ${expectedNextRound}…`);
      try {
        await startArenaRoundsJob(debateId, {
          rounds_count: roundsCount,
          user_directive: userDirective,
          attachments,
          execution_mode: modeOverride ?? executionMode,
        });
        await refreshSidebar();
        await attachToDebateStream(debateId);
      } catch (err) {
        setStreamingRoundNumber(null);
        setLiveStatus("");
        setErrorText(errorMessage(err));
      }
    },
    [attachToDebateStream, executionMode, refreshSidebar]
  );

  const handleGenerateVerdict = useCallback(
    async (judgeModel: string, reasoningEffort: ArenaReasoningEffort = "high") => {
      if (!activeDebate) return;
      if (isOffline) {
        setErrorText(OFFLINE_DISABLED_REASON);
        return;
      }
      const resolvedJudge = judgeModel.trim() || activeDebate.judge_model || defaultModel;
      setErrorText("");
      setExportBanner(null);
      setLiveVerdict({
        running: true,
        model: resolvedJudge,
        thinking: "",
        content: "",
      });
      try {
        await startArenaVerdictJob(activeDebate.id, {
          judge_model: resolvedJudge,
          reasoning_effort: reasoningEffort,
        });
        await refreshSidebar();
        await attachToDebateStream(activeDebate.id);
      } catch (err) {
        setLiveVerdict(null);
        setErrorText(errorMessage(err));
      }
    },
    [activeDebate, attachToDebateStream, defaultModel, isOffline, refreshSidebar]
  );

  const handleDeleteVerdict = useCallback(
    async (verdictId: string) => {
      if (!activeDebate) return;
      setErrorText("");
      try {
        const updated = await deleteArenaVerdict(activeDebate.id, verdictId);
        setActiveDebate(updated);
        await refreshSidebar();
      } catch (err) {
        setErrorText(errorMessage(err));
      }
    },
    [activeDebate, refreshSidebar]
  );

  const handleUpdateSeats = useCallback(
    async (nextSeats: ArenaSeatConfig[]) => {
      if (!activeDebate) return;
      setErrorText("");
      const updated = await updateArenaDebateSeats(activeDebate.id, nextSeats);
      setActiveDebate(updated);
      await refreshSidebar();
    },
    [activeDebate, refreshSidebar]
  );

  const handleStartDebate = async (payload: {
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
  }) => {
    if (isOffline) {
      setErrorText(OFFLINE_DISABLED_REASON);
      return;
    }
    setIsCreating(true);
    setErrorText("");
    setExportBanner(null);
    setExecutionMode(payload.execution_mode);
    try {
      const created = await createArenaDebate(payload);
      setActiveDebate(created);
      await refreshSidebar();
      const autoRounds = payload.step_by_step ? 1 : payload.target_rounds;
      void executeBackgroundRounds(created.id, autoRounds, "", payload.execution_mode, [], 1);
    } catch (err) {
      setErrorText(errorMessage(err));
    } finally {
      setIsCreating(false);
    }
  };

  const handleOpenDebate = async (debateId: string) => {
    detachSubscription();
    setErrorText("");
    setExportBanner(null);
    setMobileHistoryOpen(false);
    try {
      const detail = await fetchArenaDebate(debateId);
      setActiveDebate(detail);
      if (detail.is_running) {
        void attachToDebateStream(detail.id);
      }
    } catch (err) {
      setErrorText(errorMessage(err));
    }
  };

  const confirmDeleteDebate = async () => {
    if (!pendingDeleteDebateId) return;
    const id = pendingDeleteDebateId;
    setPendingDeleteDebateId(null);
    try {
      await deleteArenaDebate(id);
      if (activeDebate?.id === id) {
        detachSubscription();
        setActiveDebate(null);
      }
      await refreshSidebar();
    } catch (err) {
      setErrorText(errorMessage(err));
    }
  };

  const handleExportBrain = async () => {
    if (!activeDebate) return;
    setExportBusy(true);
    setErrorText("");
    try {
      const res = await exportArenaDebateToBrain(activeDebate.id);
      setExportBanner({
        text: `Débat archivé dans votre Deuxième Cerveau (${res.rel_path}).`,
        openUrl: res.open_url,
      });
    } catch (err) {
      setErrorText(errorMessage(err));
    } finally {
      setExportBusy(false);
    }
  };

  const handleContinueChat = async (verdictId?: string) => {
    if (!activeDebate) return;
    setExportBusy(true);
    setErrorText("");
    try {
      const res = await continueArenaDebateInChat(activeDebate.id, verdictId);
      if (onOpenConversation) {
        onOpenConversation(res.conversation_id);
        onClose();
      } else {
        router.push(`/?conversation=${encodeURIComponent(res.conversation_id)}`);
      }
    } catch (err) {
      setErrorText(errorMessage(err));
    } finally {
      setExportBusy(false);
    }
  };

  if (!isOpen) return null;

  const content = (
    <div
      className={`${styles.shell} ${
        embedded ? styles.shellEmbedded : isFullscreen ? styles.shellFullscreen : ""
      }`}
    >
      <header className={styles.header}>
        <div className={styles.headerBrand}>
          <span className={styles.brandIcon}>
            <Scale size={18} />
          </span>
          <div style={{ minWidth: 0 }}>
            <h2 className={styles.headerTitle}>Arène de Réflexion</h2>
            <p className={styles.headerSub}>
              Confrontation multi-modèles (2 à {maxSeats}) · Échanges tour par tour (1 → 2 → 3…) · Critiques croisées · Verdict
            </p>
          </div>
        </div>

        <div className={styles.headerActions}>
          <button
            type="button"
            className={`${styles.btn} ${styles.btnSm}`}
            onClick={() => setMobileHistoryOpen((v) => !v)}
          >
            <History size={14} /> Historique ({debates.length})
          </button>
          <button
            type="button"
            className={`${styles.btnPrimary} ${styles.btnSm}`}
            disabled={isOffline}
            title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
            onClick={() => {
              detachSubscription();
              setActiveDebate(null);
              setErrorText("");
              setExportBanner(null);
              setMobileHistoryOpen(false);
            }}
          >
            <Plus size={14} /> Nouveau débat
          </button>
          {!embedded && <OfflineModeToggle variant="compact" />}
          {!embedded && (
            <StudioFullscreenButton isFullscreen={isFullscreen} onToggle={toggleFullscreen} />
          )}
          {!embedded && (
            <button
              type="button"
              className={`${styles.btnGhost} ${styles.btnSm}`}
              onClick={onClose}
              aria-label="Fermer l'Arène de Réflexion"
            >
              <X size={16} />
            </button>
          )}
        </div>
      </header>

      <div className={styles.body} style={{ position: "relative" }}>
        <aside
          className={`${styles.historySidebar} ${
            mobileHistoryOpen ? styles.historySidebarMobileOpen : ""
          }`}
        >
          <div className={styles.historyHeader}>
            <span>Débats enregistrés</span>
            <span>{debates.length}</span>
          </div>
          <div className={styles.historyList}>
            {debates.length === 0 ? (
              <div className={styles.emptyState}>
                Aucun débat enregistré. Lancez votre première confrontation !
              </div>
            ) : (
              debates.map((item) => (
                <div
                  key={item.id}
                  className={`${styles.historyItem} ${
                    activeDebate?.id === item.id ? styles.historyItemActive : ""
                  }`}
                >
                  <button
                    type="button"
                    className={styles.historyItemBody}
                    onClick={() => void handleOpenDebate(item.id)}
                    style={{ background: "transparent", border: "none", padding: 0, textAlign: "left", cursor: "pointer", color: "inherit" }}
                  >
                    <div className={styles.historyItemTitle}>{item.title}</div>
                    <div className={styles.historyItemMeta}>
                      {item.seats.length} modèles · R{item.current_round}
                      {item.is_running
                        ? " · En cours…"
                        : (item.verdict_count ?? 0) > 1
                          ? ` · ${item.verdict_count} verdicts`
                          : item.has_verdict
                            ? " · Verdict"
                            : ""}
                    </div>
                  </button>
                  <button
                    type="button"
                    className={styles.btnGhost}
                    aria-label={`Supprimer ${item.title}`}
                    onClick={() => setPendingDeleteDebateId(item.id)}
                    style={{ padding: 4 }}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))
            )}
          </div>
        </aside>

        <main className={styles.mainPane}>
          {errorText && (
            <div className={styles.errorBanner} role="alert">
              <span>{errorText}</span>
              <button
                type="button"
                className={`${styles.btnGhost} ${styles.btnSm}`}
                onClick={() => setErrorText("")}
                aria-label="Fermer l'alerte"
              >
                <X size={14} />
              </button>
            </div>
          )}

          {activeDebate ? (
            <ArenaRoundView
              debate={activeDebate}
              models={models}
              defaultModel={defaultModel}
              postures={postures}
              seatColors={seatColors}
              minSeats={minSeats}
              maxSeats={maxSeats}
              streamingRoundNumber={streamingRoundNumber}
              liveSeats={liveSeats}
              liveStatus={liveStatus}
              liveVerdict={liveVerdict}
              maxRounds={maxRounds}
              exportBusy={exportBusy}
              exportBanner={exportBanner}
              onRunNextRound={(directive, attachments) =>
                void executeBackgroundRounds(
                  activeDebate.id,
                  1,
                  directive,
                  undefined,
                  attachments,
                  activeDebate.current_round + 1
                )
              }
              onStopStream={() => void stopActiveJob()}
              onGenerateVerdict={(judgeModel, effort) => void handleGenerateVerdict(judgeModel, effort)}
              onDeleteVerdict={(verdictId) => void handleDeleteVerdict(verdictId)}
              onUpdateSeats={handleUpdateSeats}
              onExportBrain={() => void handleExportBrain()}
              onContinueChat={(verdictId) => void handleContinueChat(verdictId)}
              onRefreshModels={onRefreshModels}
              onModelModalOpenChange={setModelModalOpen}
            />
          ) : (
            <ArenaSetupPanel
              models={models}
              defaultModel={defaultModel}
              presets={presets}
              postures={postures}
              seatColors={seatColors}
              savedPanels={savedPanels}
              minSeats={minSeats}
              maxSeats={maxSeats}
              maxRounds={maxRounds}
              isSubmitting={isCreating}
              initialPrompt={initialPrompt}
              onRefreshModels={onRefreshModels}
              onModelModalOpenChange={setModelModalOpen}
              onStartDebate={(payload) => void handleStartDebate(payload)}
              onSavePanel={async (payload) => {
                await createArenaPanel(payload);
                await refreshSidebar();
              }}
              onDeletePanel={async (panelId) => {
                await deleteArenaPanel(panelId);
                await refreshSidebar();
              }}
            />
          )}
        </main>
      </div>

      <BrainInlineDialog
        spec={
          pendingDeleteDebateId
            ? {
                mode: "confirm",
                title: "Supprimer ce débat ?",
                description:
                  "Tous les rounds, chaînes de pensée et le verdict associé seront définitivement supprimés.",
                confirmLabel: "Supprimer",
                cancelLabel: "Annuler",
                danger: true,
                onConfirm: async () => {
                  await confirmDeleteDebate();
                },
              }
            : null
        }
        onClose={() => setPendingDeleteDebateId(null)}
      />
    </div>
  );

  return (
    <div
      className={`${styles.backdrop} ${
        embedded || isFullscreen ? styles.backdropFullscreen : ""
      }`}
      role={embedded ? undefined : "dialog"}
      aria-modal={embedded ? undefined : true}
      aria-label="Arène de Réflexion"
    >
      {content}
    </div>
  );
}
