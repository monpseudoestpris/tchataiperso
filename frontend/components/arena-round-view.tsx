"use client";

import { useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import {
  Brain,
  ChevronDown,
  ChevronRight,
  Download,
  ExternalLink,
  ImagePlus,
  LayoutGrid,
  List,
  LoaderCircle,
  Maximize2,
  Paperclip,
  Play,
  Square,
  X,
} from "lucide-react";
import { ArenaParticipantsEditor } from "@/components/arena-participants-editor";
import { ArenaVerdictSection, type LiveVerdictState } from "@/components/arena-verdict-section";
import {
  markdownRehypePlugins,
  markdownRemarkPlugins,
  normalizeMathMarkdown,
} from "@/components/chat-attachment-analysis";
import { ChatDiagramBlock, extractDiagramFromPreChildren } from "@/components/diagrams/ChatDiagramBlock";
import type { Model } from "@/lib/api";
import { errorMessage } from "@/lib/api-client";
import {
  ARENA_ACCEPTED_FILE_TYPES,
  ARENA_ACCEPTED_IMAGE_TYPES,
  buildArenaMarkdownExport,
  extractArenaFile,
  getEffortLabel,
  getStanceMeta,
  groupTurnsByRound,
  isImageAttachment,
  type ArenaAttachment,
  type ArenaDebateDetail,
  type ArenaPostureSpec,
  type ArenaReasoningEffort,
  type ArenaSeatConfig,
  type ArenaTurn,
} from "@/lib/arena-api";
import { safeChatUrlTransform, safeExternalHref } from "@/lib/url-safety";
import styles from "./arena-studio.module.css";

export type { LiveVerdictState };

export interface LiveSeatState {
  seat_id: string;
  seat_index: number;
  seat_label: string;
  model: string;
  posture: string;
  reasoning_effort: string;
  thinking: string;
  content: string;
  done: boolean;
  stance_badge: string;
  duration_ms: number;
  error_message: string;
}

interface ArenaRoundViewProps {
  debate: ArenaDebateDetail;
  models: Model[];
  defaultModel: string;
  postures: ArenaPostureSpec[];
  seatColors: string[];
  minSeats: number;
  maxSeats: number;
  streamingRoundNumber: number | null;
  liveSeats: Record<string, LiveSeatState>;
  liveStatus: string;
  liveVerdict: LiveVerdictState | null;
  maxRounds: number;
  exportBusy: boolean;
  exportBanner: { text: string; openUrl?: string } | null;
  onRunNextRound: (directive: string, attachments: ArenaAttachment[]) => void;
  onStopStream: () => void;
  onGenerateVerdict: (judgeModel: string, reasoningEffort: ArenaReasoningEffort) => void;
  onDeleteVerdict: (verdictId: string) => void;
  onUpdateSeats: (seats: ArenaSeatConfig[]) => Promise<void>;
  onExportBrain: () => void;
  onContinueChat: (verdictId?: string) => void;
  onRefreshModels?: () => Promise<void>;
  onModelModalOpenChange?: (open: boolean) => void;
}

function stanceClass(tone: "neutral" | "info" | "warn" | "success"): string {
  switch (tone) {
    case "info":
      return styles.stanceInfo;
    case "warn":
      return styles.stanceWarn;
    case "success":
      return styles.stanceSuccess;
    default:
      return styles.stanceNeutral;
  }
}

function formatDuration(ms: number): string {
  if (!ms || ms <= 0) return "";
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

function ThinkingBlock({
  thinking,
  isStreaming,
  label = "Chaîne de pensée interne",
}: {
  thinking: string;
  isStreaming?: boolean;
  label?: string;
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
          {isStreaming ? `${label} (réflexion en cours…)` : `${label} (${thinking.length} car.)`}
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

export function ArenaRoundView({
  debate,
  models,
  defaultModel,
  postures,
  seatColors,
  minSeats,
  maxSeats,
  streamingRoundNumber,
  liveSeats,
  liveStatus,
  liveVerdict,
  maxRounds,
  exportBusy,
  exportBanner,
  onRunNextRound,
  onStopStream,
  onGenerateVerdict,
  onDeleteVerdict,
  onUpdateSeats,
  onExportBrain,
  onContinueChat,
  onRefreshModels,
  onModelModalOpenChange,
}: ArenaRoundViewProps) {
  const [layoutMode, setLayoutMode] = useState<"grid" | "feed">("feed");
  const [selectedSeatIds, setSelectedSeatIds] = useState<string[]>([]);
  const [directiveInput, setDirectiveInput] = useState<string>("");
  const [directiveAttachments, setDirectiveAttachments] = useState<ArenaAttachment[]>([]);
  const [uploadingDirectiveFile, setUploadingDirectiveFile] = useState<boolean>(false);
  const [directiveUploadError, setDirectiveUploadError] = useState<string>("");
  const directiveFileInputRef = useRef<HTMLInputElement | null>(null);
  const directiveImageInputRef = useRef<HTMLInputElement | null>(null);
  const [zoomedTurn, setZoomedTurn] = useState<{
    title: string;
    subtitle: string;
    thinking: string;
    content: string;
  } | null>(null);
  const [zoomedImage, setZoomedImage] = useState<{ filename: string; dataUrl: string } | null>(null);

  const seatColorMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of debate.seats) {
      map.set(s.id, s.color || "#4f46e5");
    }
    return map;
  }, [debate.seats]);

  const roundGroups = useMemo(() => groupTurnsByRound(debate.turns), [debate.turns]);

  const isStreaming = streamingRoundNumber !== null || Boolean(liveVerdict?.running);

  const toggleSeatFilter = (seatId: string) => {
    setSelectedSeatIds((prev) =>
      prev.includes(seatId) ? prev.filter((id) => id !== seatId) : [...prev, seatId]
    );
  };

  const seatMatchesFilter = (seatId: string) =>
    selectedSeatIds.length === 0 || selectedSeatIds.includes(seatId);

  const gridClassForCount = (count: number): string => {
    if (layoutMode === "feed") return styles.turnFeed;
    if (count === 2) return `${styles.turnGrid} ${styles.turnGridTwo}`;
    if (count === 3) return `${styles.turnGrid} ${styles.turnGridThree}`;
    return styles.turnGrid;
  };

  const handleDownloadMarkdown = () => {
    const md = buildArenaMarkdownExport(debate);
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `arene-${debate.id.slice(0, 8)}.md`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const liveSeatList = useMemo(
    () => Object.values(liveSeats).sort((a, b) => a.seat_index - b.seat_index),
    [liveSeats]
  );

  const debateImages = useMemo(
    () => (debate.attachments ?? []).filter((att) => isImageAttachment(att)),
    [debate.attachments]
  );

  const uploadDirectiveFiles = async (files: File[]) => {
    if (files.length === 0) return;
    setDirectiveUploadError("");
    setUploadingDirectiveFile(true);
    try {
      const remaining = Math.max(0, 5 - directiveAttachments.length);
      const added: ArenaAttachment[] = [];
      for (const file of files.slice(0, remaining)) {
        try {
          const extracted = await extractArenaFile(file);
          added.push({
            filename: extracted.filename,
            content: extracted.content,
            mime_type: extracted.mime_type,
            ...(extracted.image_data_url ? { image_data_url: extracted.image_data_url } : {}),
          });
        } catch (err) {
          setDirectiveUploadError(`« ${file.name} » : ${errorMessage(err)}`);
        }
      }
      if (added.length > 0) {
        setDirectiveAttachments((prev) => [...prev, ...added].slice(0, 5));
      }
    } finally {
      setUploadingDirectiveFile(false);
    }
  };

  const handleDirectiveFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    await uploadDirectiveFiles(files);
  };

  const handleDirectivePaste = (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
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
      void uploadDirectiveFiles(pastedImages);
    }
  };

  const renderTurnCard = (turn: {
    cardId: string;
    orderNumber: number;
    replyingToLabel?: string;
    seat_id: string;
    seat_label: string;
    model: string;
    posture: string;
    reasoning_effort: string;
    thinking: string;
    content: string;
    stance_badge: string;
    duration_ms: number;
    error_message: string;
    isLive?: boolean;
  }) => {
    const stance = getStanceMeta(turn.stance_badge);
    const dotColor = seatColorMap.get(turn.seat_id) || "#4f46e5";
    return (
      <article key={turn.cardId} className={styles.turnCard}>
        <header className={styles.turnCardHead}>
          <div className={styles.turnCardIdentity}>
            <span className={styles.seatDot} style={{ backgroundColor: dotColor }} />
            <div style={{ minWidth: 0 }}>
              <div className={styles.turnSeatName}>
                #{turn.orderNumber} · {turn.seat_label}
              </div>
              <div className={styles.turnModelTag}>
                {turn.replyingToLabel ? `${turn.replyingToLabel} · ` : ""}
                {turn.model} · {turn.posture} · {getEffortLabel(turn.reasoning_effort)}
              </div>
            </div>
          </div>
          <div className={styles.turnCardBadges}>
            {turn.isLive ? (
              <LoaderCircle size={14} className="animate-spin" />
            ) : (
              <>
                <span className={`${styles.stanceBadge} ${stanceClass(stance.tone)}`}>
                  {stance.label}
                </span>
                {turn.duration_ms > 0 && (
                  <span className={styles.durationTag}>{formatDuration(turn.duration_ms)}</span>
                )}
              </>
            )}
            <button
              type="button"
              className={`${styles.btnGhost} ${styles.btnSm}`}
              aria-label={`Agrandir la réponse de ${turn.seat_label}`}
              onClick={() =>
                setZoomedTurn({
                  title: turn.seat_label,
                  subtitle: `${turn.model} · ${turn.posture} · ${stance.label}`,
                  thinking: turn.thinking,
                  content: turn.content,
                })
              }
              style={{ padding: 4 }}
            >
              <Maximize2 size={13} />
            </button>
          </div>
        </header>

        <ThinkingBlock thinking={turn.thinking} isStreaming={turn.isLive && !turn.content} />

        <div className={styles.turnCardBody}>
          {turn.error_message && !turn.content ? (
            <div className={styles.errorBanner}>{turn.error_message}</div>
          ) : turn.content ? (
            <ReactMarkdown
              urlTransform={safeChatUrlTransform}
              remarkPlugins={markdownRemarkPlugins}
              rehypePlugins={markdownRehypePlugins}
              components={{
                pre: ({ children }) => {
                  const diagram = extractDiagramFromPreChildren(children);
                  if (diagram) {
                    return <ChatDiagramBlock kind={diagram.kind} source={diagram.source} streaming={Boolean(turn.isLive)} compact />;
                  }
                  return <pre>{children}</pre>;
                },
              }}
            >
              {normalizeMathMarkdown(turn.content)}
            </ReactMarkdown>
          ) : (
            <span className={styles.durationTag}>
              {turn.isLive ? "En attente des premiers arguments…" : "Aucune réponse."}
            </span>
          )}
        </div>
      </article>
    );
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      {/* En-tête du débat & filtres */}
      <div className={styles.debateToolbar}>
        <div style={{ minWidth: 0, flex: "1 1 320px" }}>
          <h2 className={styles.topicTitle}>{debate.title}</h2>
          <p className={styles.headerSub} style={{ whiteSpace: "normal", marginTop: 4 }}>
            {debate.topic}
          </p>
          {debateImages.length > 0 && (
            <div className={styles.debateImagesRow}>
              {debateImages.map((img, idx) => (
                <button
                  key={`${img.filename}-${idx}`}
                  type="button"
                  className={styles.debateImageThumbBtn}
                  onClick={() =>
                    img.image_data_url &&
                    setZoomedImage({ filename: img.filename, dataUrl: img.image_data_url })
                  }
                  title={`Agrandir ${img.filename}`}
                >
                  <img
                    src={img.image_data_url}
                    alt={img.filename}
                    className={styles.debateImageThumb}
                  />
                  <span>{img.filename}</span>
                </button>
              ))}
            </div>
          )}
          {debate.web_sources.length > 0 && (
            <div className={styles.webSourcesBox}>
              {debate.web_sources.map((src, idx) => {
                const href = safeExternalHref(src.url);
                if (!href) return null;
                return (
                  <a
                    key={`${src.url}-${idx}`}
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={styles.webSourceLink}
                    title={src.title}
                  >
                    <ExternalLink size={11} /> {src.title}
                  </a>
                );
              })}
            </div>
          )}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <button
            type="button"
            className={`${styles.btn} ${styles.btnSm} ${layoutMode === "grid" ? styles.filterPillActive : ""}`}
            onClick={() => setLayoutMode("grid")}
          >
            <LayoutGrid size={13} /> Par Round
          </button>
          <button
            type="button"
            className={`${styles.btn} ${styles.btnSm} ${layoutMode === "feed" ? styles.filterPillActive : ""}`}
            onClick={() => setLayoutMode("feed")}
          >
            <List size={13} /> Fil
          </button>
        </div>
      </div>

      {/* Filtre par modèle (utile à partir de 3–6 modèles) */}
      {debate.seats.length > 2 && (
        <div className={styles.filterRow}>
          <button
            type="button"
            className={`${styles.filterPill} ${selectedSeatIds.length === 0 ? styles.filterPillActive : ""}`}
            onClick={() => setSelectedSeatIds([])}
          >
            Tous ({debate.seats.length})
          </button>
          {debate.seats.map((seat) => {
            const active = selectedSeatIds.includes(seat.id);
            return (
              <button
                key={seat.id}
                type="button"
                className={`${styles.filterPill} ${active ? styles.filterPillActive : ""}`}
                onClick={() => toggleSeatFilter(seat.id)}
              >
                <span className={styles.seatDot} style={{ backgroundColor: seat.color }} />
                {seat.label}
              </button>
            );
          })}
        </div>
      )}

      {exportBanner && (
        <div className={styles.infoBanner}>
          <span>{exportBanner.text}</span>
          {exportBanner.openUrl && (
            <a href={exportBanner.openUrl} className={`${styles.btnPrimary} ${styles.btnSm}`}>
              Ouvrir dans le 2e Cerveau
            </a>
          )}
        </div>
      )}

      {/* Rounds terminés */}
      {roundGroups.map((group) => {
        const visibleTurns = group.turns.filter((t: ArenaTurn) => seatMatchesFilter(t.seat_id));
        return (
          <section key={group.roundNumber} className={styles.roundSection}>
            <div className={styles.roundHeader}>
              <h3 className={styles.roundTitle}>
                Round {group.roundNumber} ·{" "}
                {group.roundNumber === 1
                  ? "Ouverture & premières répliques"
                  : "Suite des échanges & révisions"}
              </h3>
              <span className={styles.durationTag}>
                {visibleTurns.length} / {group.turns.length} modèles affichés
              </span>
            </div>
            {group.userDirective && (
              <div className={styles.directiveCallout}>
                <strong>Intervention utilisateur :</strong> {group.userDirective}
              </div>
            )}
            <div className={gridClassForCount(visibleTurns.length)}>
              {visibleTurns.map((turn: ArenaTurn, idx: number) => {
                const priorNames = group.turns.slice(0, turn.seat_index).map((p) => p.seat_label);
                const replyingToLabel =
                  group.roundNumber === 1 && priorNames.length === 0
                    ? "Ouverture du débat"
                    : priorNames.length > 0
                      ? `↳ Répond à ${priorNames.join(", ")}`
                      : `↳ Répond au Round ${group.roundNumber - 1}`;
                return renderTurnCard({
                  cardId: turn.id,
                  orderNumber: idx + 1,
                  replyingToLabel,
                  seat_id: turn.seat_id,
                  seat_label: turn.seat_label,
                  model: turn.model,
                  posture: turn.posture,
                  reasoning_effort: turn.reasoning_effort,
                  thinking: turn.thinking,
                  content: turn.content,
                  stance_badge: turn.stance_badge,
                  duration_ms: turn.duration_ms,
                  error_message: turn.error_message,
                });
              })}
            </div>
          </section>
        );
      })}

      {/* Round en cours de streaming (chaque modèle apparaît dès qu'il prend la parole : #1 → #2 → #3…) */}
      {streamingRoundNumber !== null && (
        <section className={styles.roundSection}>
          <div className={styles.roundHeader}>
            <h3 className={styles.roundTitle} style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
              <LoaderCircle size={15} className="animate-spin" />
              Round {streamingRoundNumber} en cours · {liveStatus || "Discussion en direct…"}
            </h3>
            <button type="button" className={`${styles.btnDanger} ${styles.btnSm}`} onClick={onStopStream}>
              <Square size={13} /> Interrompre
            </button>
          </div>
          <div className={gridClassForCount(liveSeatList.length || debate.seats.length)}>
            {liveSeatList
              .filter((s) => seatMatchesFilter(s.seat_id))
              .map((seat, idx) => {
                const priorLive = liveSeatList.slice(0, idx).map((p) => p.seat_label);
                const replyingToLabel =
                  streamingRoundNumber === 1 && priorLive.length === 0
                    ? "Ouverture du débat"
                    : priorLive.length > 0
                      ? `↳ Répond à ${priorLive.join(", ")}`
                      : `↳ Répond au Round ${streamingRoundNumber - 1}`;
                return renderTurnCard({
                  cardId: `live-${streamingRoundNumber}-${seat.seat_id}`,
                  orderNumber: idx + 1,
                  replyingToLabel,
                  seat_id: seat.seat_id,
                  seat_label: seat.seat_label,
                  model: seat.model,
                  posture: seat.posture,
                  reasoning_effort: seat.reasoning_effort,
                  thinking: seat.thinking,
                  content: seat.content,
                  stance_badge: seat.stance_badge,
                  duration_ms: seat.duration_ms,
                  error_message: seat.error_message,
                  isLive: !seat.done,
                });
              })}
          </div>
        </section>
      )}

      {/* Verdicts du Juge (multi-verdicts comparables & choix libre du modèle Juge) */}
      <ArenaVerdictSection
        key={`verdicts-${debate.id}`}
        debate={debate}
        models={models}
        defaultModel={defaultModel}
        liveVerdict={liveVerdict}
        isStreaming={isStreaming}
        exportBusy={exportBusy}
        onGenerateVerdict={onGenerateVerdict}
        onDeleteVerdict={onDeleteVerdict}
        onStopStream={onStopStream}
        onExportBrain={onExportBrain}
        onContinueChat={onContinueChat}
        onDownloadMarkdown={handleDownloadMarkdown}
        onRefreshModels={onRefreshModels}
        onModelModalOpenChange={onModelModalOpenChange}
      />

      {/* Gestion dynamique des intervenants (ajouter / remplacer jusqu'à 6 modèles en cours ou après verdict) */}
      {!isStreaming && debate.current_round < maxRounds && (
        <ArenaParticipantsEditor
          key={`seats-${debate.id}-${debate.seats.map((s) => `${s.id}:${s.model}`).join(",")}`}
          seats={debate.seats}
          defaultEffort={debate.default_reasoning_effort}
          models={models}
          defaultModel={defaultModel}
          postures={postures}
          seatColors={seatColors}
          minSeats={minSeats}
          maxSeats={maxSeats}
          disabled={isStreaming}
          onSaveSeats={onUpdateSeats}
          onRefreshModels={onRefreshModels}
          onModelModalOpenChange={onModelModalOpenChange}
        />
      )}

      {/* Barre d'intervention humaine (textes longs + PDF / DOC / DOCX / Texte) & pilotage */}
      {!isStreaming && (
        <div className={styles.interventionBar}>
          <div className={styles.sectionHeader}>
            <span className={styles.fieldLabel} style={{ fontSize: "0.78rem" }}>
              Intervenir avant le prochain round (texte long, code, image ou documents)
            </span>
            <div className={styles.attachmentsRow}>
              <button
                type="button"
                className={`${styles.btn} ${styles.btnSm}`}
                onClick={() => directiveImageInputRef.current?.click()}
                disabled={directiveAttachments.length >= 5 || uploadingDirectiveFile}
                title="Joindre une image (PNG, JPEG, WebP) ou coller (Ctrl+V)"
              >
                <ImagePlus size={13} />{" "}
                {uploadingDirectiveFile ? "OCR / Vision…" : "Image"}
              </button>
              <input
                ref={directiveImageInputRef}
                type="file"
                accept={ARENA_ACCEPTED_IMAGE_TYPES}
                multiple
                hidden
                onChange={(e) => void handleDirectiveFileUpload(e)}
              />
              <button
                type="button"
                className={`${styles.btn} ${styles.btnSm}`}
                onClick={() => directiveFileInputRef.current?.click()}
                disabled={directiveAttachments.length >= 5 || uploadingDirectiveFile}
              >
                <Paperclip size={13} />{" "}
                {uploadingDirectiveFile
                  ? "Extraction…"
                  : `Joindre PDF / DOC / Texte (${directiveAttachments.length}/5)`}
              </button>
              <input
                ref={directiveFileInputRef}
                type="file"
                accept={ARENA_ACCEPTED_FILE_TYPES}
                multiple
                hidden
                onChange={(e) => void handleDirectiveFileUpload(e)}
              />
            </div>
          </div>

          <textarea
            className={styles.textarea}
            style={{ minHeight: 96 }}
            placeholder="Collez un texte long, un extrait de spec/code, une image (Ctrl+V) ou interpellez un modèle précis (ex. « [Formaliste], prouve la borne mémoire sous 16 Mo »)…"
            value={directiveInput}
            onChange={(e) => setDirectiveInput(e.target.value)}
            onPaste={handleDirectivePaste}
            rows={4}
          />

          {directiveUploadError && <div className={styles.errorBanner}>{directiveUploadError}</div>}

          {directiveAttachments.length > 0 && (
            <div className={styles.attachmentsRow}>
              {directiveAttachments.map((att, idx) =>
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
                      onClick={() =>
                        setDirectiveAttachments((prev) => prev.filter((_, i) => i !== idx))
                      }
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
                      onClick={() =>
                        setDirectiveAttachments((prev) => prev.filter((_, i) => i !== idx))
                      }
                      style={{ padding: 2 }}
                    >
                      <X size={12} />
                    </button>
                  </span>
                )
              )}
            </div>
          )}

          <div className={styles.interventionActions}>
            <span className={styles.durationTag}>
              Round {debate.current_round} / {maxRounds} max · {debate.seats.length} modèles
              {directiveInput.length > 0 ? ` · ${directiveInput.length.toLocaleString("fr-FR")} car.` : ""}
            </span>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              {debate.current_round < maxRounds && (
                <button
                  type="button"
                  className={styles.btnPrimary}
                  disabled={uploadingDirectiveFile}
                  onClick={() => {
                    const text = directiveInput.trim();
                    const files = directiveAttachments;
                    setDirectiveInput("");
                    setDirectiveAttachments([]);
                    setDirectiveUploadError("");
                    onRunNextRound(text, files);
                  }}
                >
                  <Play size={14} /> +1 Round (Round {debate.current_round + 1})
                </button>
              )}
              {debate.current_round >= 1 && !debate.has_verdict && (
                <button
                  type="button"
                  className={`${styles.btnGhost} ${styles.btnSm}`}
                  onClick={handleDownloadMarkdown}
                >
                  <Download size={13} /> Exporter MD
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modale Zoom plein écran sur une image jointe */}
      {zoomedImage && (
        <div
          className={styles.zoomOverlay}
          role="dialog"
          aria-modal="true"
          aria-label={`Aperçu image — ${zoomedImage.filename}`}
          onClick={(e) => {
            if (e.target === e.currentTarget) setZoomedImage(null);
          }}
        >
          <div className={styles.zoomModal}>
            <header className={styles.turnCardHead}>
              <div className={styles.turnSeatName}>{zoomedImage.filename}</div>
              <button
                type="button"
                className={`${styles.btnGhost} ${styles.btnSm}`}
                onClick={() => setZoomedImage(null)}
                aria-label="Fermer l'aperçu de l'image"
              >
                <X size={16} />
              </button>
            </header>
            <div className={styles.zoomBody}>
              <img src={zoomedImage.dataUrl} alt={zoomedImage.filename} className={styles.zoomImage} />
            </div>
          </div>
        </div>
      )}

      {/* Modale Zoom plein écran sur une carte */}
      {zoomedTurn && (
        <div
          className={styles.zoomOverlay}
          role="dialog"
          aria-modal="true"
          aria-label={`Lecture détaillée — ${zoomedTurn.title}`}
          onClick={(e) => {
            if (e.target === e.currentTarget) setZoomedTurn(null);
          }}
        >
          <div className={styles.zoomModal}>
            <header className={styles.turnCardHead}>
              <div>
                <div className={styles.turnSeatName}>{zoomedTurn.title}</div>
                <div className={styles.turnModelTag}>{zoomedTurn.subtitle}</div>
              </div>
              <button
                type="button"
                className={`${styles.btnGhost} ${styles.btnSm}`}
                onClick={() => setZoomedTurn(null)}
                aria-label="Fermer l'aperçu agrandi"
              >
                <X size={16} />
              </button>
            </header>
            <ThinkingBlock thinking={zoomedTurn.thinking} />
            <div className={`${styles.zoomBody} ${styles.turnCardBody}`}>
              <ReactMarkdown
                urlTransform={safeChatUrlTransform}
                remarkPlugins={markdownRemarkPlugins}
                rehypePlugins={markdownRehypePlugins}
                components={{
                  pre: ({ children }) => {
                    const diagram = extractDiagramFromPreChildren(children);
                    if (diagram) {
                      return <ChatDiagramBlock kind={diagram.kind} source={diagram.source} />;
                    }
                    return <pre>{children}</pre>;
                  },
                }}
              >
                {normalizeMathMarkdown(zoomedTurn.content)}
              </ReactMarkdown>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
