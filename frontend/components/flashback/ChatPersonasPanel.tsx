"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowUpRight,
  BookCheck,
  BookOpen,
  Cpu,
  MessageSquare,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import {
  type ChatPersonaType,
  type ChatRoutingTier,
  type VerifiedAnchorBadge,
  chatStreamsStore,
  makeChatChannelKey,
  useChatChannel,
  useRunningChatChannels,
} from "@/lib/flashback/chatStreamsStore";
import { DifficultySlider10 } from "./DifficultySlider10";
import {
  cleanAnchorExcerpt,
  formatAnchorLongLabel,
  formatAnchorShortLabel,
  truncateCourseTitle,
} from "@/lib/flashback/citationFormat";
import { MathText, RichMarkdownMath } from "./RichMarkdownMath";
import { OFFLINE_DISABLED_REASON, useOfflineMode } from "@/lib/offline-mode";
import chatStyles from "./ChatPersonasPanel.module.css";
import styles from "./StudioShell.module.css";

const PERSONAS: ReadonlyArray<{ id: ChatPersonaType; label: string; desc: string }> = [
  { id: "socrates", label: "Socrate", desc: "Avant le cours · Crée le déclic en 4 échanges par énigme" },
  { id: "professor", label: "Le Professeur", desc: "Pendant le cours · Explique clairement avec analogies sur mesure" },
  { id: "feynman", label: "Feynman", desc: "Après le cours · Joue l'élève naïf et traque le jargon" },
  { id: "coach", label: "Le Coach", desc: "Entraînement · Cible tes lacunes avec exercices progressifs" },
];

export interface CourseJumpTarget {
  anchorCode?: string;
  pageNumber?: number | null;
}

export interface ChatPersonasPanelProps {
  themeId: string;
  courseTitlesById?: ReadonlyMap<string, string>;
  onJumpToCourse: (courseId: string, target?: CourseJumpTarget) => void;
  onOpenCourse?: () => void;
  onError: (msg: string) => void;
}

function formatModelDisplay(
  modelId?: string | null,
  tier?: ChatRoutingTier | null,
): { label: string; tierCls: string } | null {
  if (!modelId) {
    return null;
  }
  const low = modelId.toLowerCase();
  let shortName = modelId;
  let inferredTier: ChatRoutingTier | null = tier ?? null;

  if (low.includes("3.8-flash")) {
    shortName = "Gemini 3.8 Flash";
    inferredTier = inferredTier ?? "fast";
  } else if (low.includes("3.5-flash-lite")) {
    shortName = "Gemini 3.5 Flash-Lite";
    inferredTier = inferredTier ?? "fast";
  } else if (low.includes("helium") || low.includes("hydrogen") || low.includes("flash-lite")) {
    shortName = "Gemini Helium";
    inferredTier = inferredTier ?? "fast";
  } else if (low.includes("carbon") || low.includes("pro")) {
    shortName = "Gemini 4 Carbon";
    inferredTier = inferredTier ?? "deep";
  } else if (low.includes("neon") || low.includes("flash")) {
    shortName = "Gemini 4 Neon";
    inferredTier = inferredTier ?? "standard";
  }

  const tierTag =
    inferredTier === "fast"
      ? "Rapide"
      : inferredTier === "deep"
        ? "Expert"
        : inferredTier === "standard"
          ? "Équilibré"
          : null;
  const tierCls =
    (inferredTier === "fast"
      ? chatStyles.modelBadgeFast
      : inferredTier === "deep"
        ? chatStyles.modelBadgeDeep
        : chatStyles.modelBadgeStandard) ?? "";

  return {
    label: tierTag ? `${shortName} · ${tierTag}` : shortName,
    tierCls,
  };
}

export function ChatPersonasPanel({
  themeId,
  courseTitlesById,
  onJumpToCourse,
  onOpenCourse,
  onError,
}: ChatPersonasPanelProps) {
  const [persona, setPersona] = useState<ChatPersonaType>("socrates");
  const [difficultyLevel, setDifficultyLevel] = useState<number>(5);
  const [confirmResetSlot, setConfirmResetSlot] = useState<string | null>(null);
  const currentChannelSlot = makeChatChannelKey(themeId, persona);
  const confirmReset = confirmResetSlot === currentChannelSlot;
  const [resetting, setResetting] = useState(false);
  const { isOffline } = useOfflineMode();
  const [activePreview, setActivePreview] = useState<{
    messageId: string;
    anchorCode: string;
  } | null>(null);
  const channel = useChatChannel(themeId, persona);
  const runningChannels = useRunningChatChannels();

  const scrollBoxRef = useRef<HTMLDivElement | null>(null);
  const pinnedBottomRef = useRef(true);

  useEffect(() => {
    void chatStreamsStore.hydrateChannel(themeId, persona);
  }, [themeId, persona]);

  useEffect(() => {
    if (
      !isOffline &&
      channel.hydrated &&
      !channel.hydrating &&
      !channel.opening &&
      !channel.sending &&
      channel.messages.length === 0 &&
      !channel.error
    ) {
      void chatStreamsStore.ensurePersonaOpener(themeId, persona, difficultyLevel, onError);
    }
  }, [
    persona,
    isOffline,
    channel.hydrated,
    channel.hydrating,
    channel.opening,
    channel.sending,
    channel.messages.length,
    channel.error,
    themeId,
    difficultyLevel,
    onError,
  ]);

  async function handleConfirmReset() {
    if (resetting) {
      return;
    }
    setResetting(true);
    try {
      await chatStreamsStore.resetChannel(themeId, persona, onError);
      setActivePreview(null);
      setConfirmResetSlot(null);
    } finally {
      setResetting(false);
    }
  }

  function handleScroll() {
    const el = scrollBoxRef.current;
    if (!el) {
      return;
    }
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    pinnedBottomRef.current = distFromBottom < 48;
  }

  useEffect(() => {
    if (pinnedBottomRef.current && scrollBoxRef.current) {
      scrollBoxRef.current.scrollTop = scrollBoxRef.current.scrollHeight;
    }
  }, [channel.messages, channel.streamingText]);

  function handleSendQuestion(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = channel.draft.trim();
    if (!trimmed || channel.sending) {
      return;
    }
    pinnedBottomRef.current = true;
    void chatStreamsStore.sendQuestion(themeId, persona, trimmed, onError, difficultyLevel);
  }

  function handleQuickReply(replyText: string) {
    if (channel.sending || channel.opening || isOffline) {
      return;
    }
    pinnedBottomRef.current = true;
    void chatStreamsStore.sendQuestion(themeId, persona, replyText, onError, difficultyLevel);
  }

  function toggleAnchorPreview(messageId: string, anchorCode: string) {
    setActivePreview((curr) =>
      curr && curr.messageId === messageId && curr.anchorCode === anchorCode
        ? null
        : { messageId, anchorCode },
    );
  }

  const activePersonaLabel = PERSONAS.find((p) => p.id === persona)?.label ?? persona;

  return (
    <section className={styles.viewerSheet} aria-label="Hub de chats pédagogiques 4 Personas">
      <div className={styles.sectionHeader}>
        <div className={styles.tripleViewTabs} role="tablist" aria-label="Choix du Persona IA">
          {PERSONAS.map((p) => {
            const isGenerating = runningChannels.has(makeChatChannelKey(themeId, p.id));
            return (
              <button
                key={p.id}
                type="button"
                role="tab"
                aria-selected={persona === p.id}
                className={`${styles.tabBtn} ${persona === p.id ? styles.tabBtnActive : ""}`}
                onClick={() => setPersona(p.id)}
                title={isGenerating ? `${p.desc} — Génération en cours` : p.desc}
              >
                <MessageSquare size={14} strokeWidth={1.75} />
                {p.label}
                {isGenerating && (
                  <span
                    className={styles.livePulseDot}
                    aria-label="Génération en cours"
                    title="Réponse en cours de génération"
                  />
                )}
              </button>
            );
          })}
        </div>

        <div style={{ display: "inline-flex", alignItems: "center", gap: "0.6rem", flexWrap: "wrap" }}>
          <DifficultySlider10
            id={`chat-difficulty-${themeId}`}
            value={difficultyLevel}
            onChange={setDifficultyLevel}
            compact
            label="Niveau"
          />

          <label
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "0.45rem",
              fontSize: "0.85rem",
              fontWeight: 600,
            }}
          >
            <input
              type="checkbox"
              checked={Boolean(channel.session?.allow_off_course)}
              onChange={(e) =>
                void chatStreamsStore.toggleOffCourse(themeId, persona, e.target.checked, onError)
              }
            />
            Autoriser compléments hors-cours (badgés)
          </label>

          {(channel.messages.length > 0 || channel.session) &&
            (confirmReset ? (
              <span className={chatStyles.resetConfirmStrip} role="alert">
                <span>Effacer ce fil ?</span>
                <button
                  type="button"
                  className={styles.btnDanger}
                  style={{ padding: "0.18rem 0.5rem", fontSize: "0.76rem" }}
                  disabled={resetting}
                  onClick={() => void handleConfirmReset()}
                >
                  {resetting ? "Effacement..." : "Confirmer"}
                </button>
                <button
                  type="button"
                  className={styles.btnGhost}
                  style={{ padding: "0.18rem 0.45rem", fontSize: "0.76rem" }}
                  disabled={resetting}
                  onClick={() => setConfirmResetSlot(null)}
                >
                  Annuler
                </button>
              </span>
            ) : (
              <button
                type="button"
                className={styles.btnGhost}
                style={{ padding: "0.28rem 0.6rem", fontSize: "0.8rem" }}
                onClick={() => setConfirmResetSlot(currentChannelSlot)}
                title={`Réinitialiser la conversation avec ${activePersonaLabel}`}
              >
                <RotateCcw size={13} strokeWidth={1.85} aria-hidden="true" />
                Réinitialiser le chat
              </button>
            ))}
        </div>
      </div>

      <div className={chatStyles.personaMetaBar}>
        <p style={{ margin: 0, fontSize: "0.88rem", color: "var(--ink-secondary)" }}>
          <ShieldCheck size={15} strokeWidth={1.75} style={{ verticalAlign: "middle" }} />{" "}
          <strong>{activePersonaLabel}</strong> —{" "}
          {PERSONAS.find((p) => p.id === persona)?.desc} · 100 % du cours en mémoire, citations
          vérifiées.
        </p>

        {persona === "socrates" && channel.socratesProgress && (
          <div
            className={chatStyles.socratesProgressPill}
            role="status"
            aria-label={`Étape ${channel.socratesProgress.current_turn} sur ${channel.socratesProgress.max_turns} : ${channel.socratesProgress.stage_label}`}
          >
            <Sparkles size={13} strokeWidth={2} aria-hidden="true" />
            <span>
              Étape {channel.socratesProgress.current_turn}/{channel.socratesProgress.max_turns} ·{" "}
              {channel.socratesProgress.stage_label}
            </span>
            <span className={chatStyles.socratesDots} aria-hidden="true">
              {Array.from({ length: channel.socratesProgress.max_turns }).map((_, idx) => (
                <span
                  key={idx}
                  className={`${chatStyles.socratesDot} ${
                    idx < (channel.socratesProgress?.current_turn ?? 1)
                      ? chatStyles.socratesDotActive
                      : ""
                  }`}
                />
              ))}
            </span>
          </div>
        )}
      </div>

      {channel.error && (
        <div className={styles.bannerError} role="alert">
          <span>{channel.error}</span>
          <button
            type="button"
            className={styles.btnGhost}
            onClick={() => chatStreamsStore.clearError(themeId, persona)}
          >
            Fermer
          </button>
        </div>
      )}

      <div
        ref={scrollBoxRef}
        onScroll={handleScroll}
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: "auto",
          display: "flex",
          flexDirection: "column",
          gap: "0.75rem",
          padding: "0.8rem",
          borderRadius: "var(--radius-md)",
          backgroundColor: "var(--bg-canvas)",
          border: "1px solid var(--border-subtle)",
        }}
      >
        {channel.hydrating && channel.messages.length === 0 && !channel.sending && !channel.opening && (
          <p style={{ margin: "auto", color: "var(--ink-secondary)", textAlign: "center" }}>
            Chargement de la discussion avec <strong>{activePersonaLabel}</strong>...
          </p>
        )}

        {channel.opening && channel.messages.length === 0 && (
          <div className={chatStyles.socratesOpeningNotice} role="status" aria-live="polite">
            <Sparkles size={16} strokeWidth={2} aria-hidden="true" />
            <span>
              {persona === "socrates"
                ? "Socrate prépare une énigme sur mesure pour créer le déclic..."
                : persona === "feynman"
                  ? "Feynman ouvre ton cours et prépare sa première question naïve..."
                  : persona === "coach"
                    ? "Le Coach prépare ton premier mini-défi ciblé..."
                    : "Le Professeur prépare ses pistes d'ouverture sur ton cours..."}
            </span>
          </div>
        )}

        {!channel.hydrating &&
          !channel.opening &&
          channel.messages.length === 0 &&
          !channel.streamingText &&
          !channel.sending && (
            <p style={{ margin: "auto", color: "var(--ink-secondary)", textAlign: "center" }}>
              {persona === "socrates" && isOffline ? (
                <>
                  <strong>Socrate · Le Déclic</strong> prépare son énigme d&apos;ouverture avec
                  l&apos;IA. {OFFLINE_DISABLED_REASON}
                </>
              ) : (
                <>
                  Pose une question à <strong>{activePersonaLabel}</strong> : il connaît
                  l&apos;intégralité des cours de ce thème et cite chaque page ou minutage exact.
                </>
              )}
            </p>
          )}

        {channel.messages.map((m) => {
          const enrichedAnchors: VerifiedAnchorBadge[] = m.verified_anchors.map((anc) => ({
            ...anc,
            course_title:
              anc.course_title || (anc.course_id ? courseTitlesById?.get(anc.course_id) : "") || "",
          }));
          const anchorLookup = new Map<string, VerifiedAnchorBadge>(
            enrichedAnchors.map((anc) => [anc.anchor_code, anc]),
          );
          const distinctCourseTitles = Array.from(
            new Set(enrichedAnchors.map((a) => a.course_title).filter((t): t is string => Boolean(t))),
          );
          const singleCourseTitle =
            distinctCourseTitles.length === 1 ? distinctCourseTitles[0] : null;
          const activeCodeForMsg =
            activePreview?.messageId === m.id ? activePreview.anchorCode : null;
          const selectedAnchor = activeCodeForMsg ? anchorLookup.get(activeCodeForMsg) ?? null : null;

          return (
            <div
              key={m.id}
              style={{
                alignSelf: m.role === "user" ? "flex-end" : "flex-start",
                maxWidth: "86%",
                padding: "0.8rem 1rem",
                borderRadius: "var(--radius-md)",
                backgroundColor:
                  m.role === "user" ? "var(--subj-cobalt-bg)" : "var(--bg-elevated)",
                border: `1px solid ${
                  m.is_absent_from_course
                    ? "var(--status-err-border)"
                    : m.includes_off_course_supplement
                      ? "var(--subj-amber-border)"
                      : "var(--border-subtle)"
                }`,
              }}
            >
              {m.role === "assistant" &&
                (() => {
                  const badge = formatModelDisplay(m.model_id, m.routing_tier);
                  if (!badge) {
                    return null;
                  }
                  return (
                    <div className={chatStyles.modelMetaRow}>
                      <span
                        className={`${chatStyles.modelBadge} ${badge.tierCls}`}
                        title={
                          m.routing_rationale
                            ? `${m.model_id} — ${m.routing_rationale}`
                            : (m.model_id ?? undefined)
                        }
                      >
                        <Cpu size={12} strokeWidth={2} aria-hidden="true" />
                        {badge.label}
                      </span>
                    </div>
                  );
                })()}
              {m.is_absent_from_course && (
                <div
                  style={{
                    color: "var(--status-err-ink)",
                    fontWeight: 700,
                    fontSize: "0.82rem",
                    marginBottom: "0.35rem",
                  }}
                >
                  <AlertCircle size={14} strokeWidth={1.75} style={{ verticalAlign: "middle" }} />{" "}
                  Notion absente du cours (Zéro Hallucination actif)
                </div>
              )}
              {m.includes_off_course_supplement && (
                <div
                  style={{
                    color: "var(--subj-amber-ink)",
                    fontWeight: 700,
                    fontSize: "0.82rem",
                    marginBottom: "0.35rem",
                  }}
                >
                  Contient un complément hors-cours signalé
                </div>
              )}

              <RichMarkdownMath
                markdown={m.content_markdown}
                compact
                anchorLookup={enrichedAnchors.length > 0 ? anchorLookup : undefined}
                activeAnchorCode={activeCodeForMsg}
                onSelectAnchor={
                  enrichedAnchors.length > 0
                    ? (code) => toggleAnchorPreview(m.id, code)
                    : undefined
                }
              />

              {m.role === "assistant" &&
                channel.messages.length === 1 &&
                !channel.sending &&
                !channel.opening &&
                Array.isArray(m.quick_replies) &&
                m.quick_replies.length > 0 && (
                  <div
                    className={chatStyles.quickRepliesRow}
                    role="group"
                    aria-label="Réponses rapides pour lancer le déclic"
                  >
                    {m.quick_replies.map((reply) => {
                      const isNoIdea = /aucune id[eé]e|je ne sais pas/i.test(reply);
                      return (
                        <button
                          key={reply}
                          type="button"
                          disabled={isOffline}
                          title={isOffline ? OFFLINE_DISABLED_REASON : "Cliquer pour répondre"}
                          className={`${chatStyles.quickReplyBtn} ${
                            isNoIdea ? chatStyles.quickReplyMuted : ""
                          }`}
                          onClick={() => handleQuickReply(reply)}
                        >
                          {reply}
                        </button>
                      );
                    })}
                  </div>
                )}

              {enrichedAnchors.length > 0 && (
                <div className={chatStyles.sourcesFooter}>
                  <div className={chatStyles.sourcesHeader}>
                    <BookCheck size={13} strokeWidth={1.9} aria-hidden="true" />
                    <span>
                      {singleCourseTitle
                        ? `Sources · ${truncateCourseTitle(singleCourseTitle, 42)}`
                        : enrichedAnchors.length === 1
                          ? "Source du cours"
                          : "Sources du cours"}
                    </span>
                    <span className={chatStyles.sourcesHint}>
                      (cliquer pour lire l&apos;extrait)
                    </span>
                  </div>

                  <div className={chatStyles.sourcesChips}>
                    {enrichedAnchors.map((anc) => {
                      const shortLabel = formatAnchorShortLabel(anc.anchor_code, anc);
                      const chipLabel =
                        !singleCourseTitle && anc.course_title
                          ? `${truncateCourseTitle(anc.course_title, 20)} · ${shortLabel}`
                          : shortLabel;
                      const isSelected = activeCodeForMsg === anc.anchor_code;
                      const previewSnippet = cleanAnchorExcerpt(anc.excerpt).slice(0, 140);
                      return (
                        <button
                          key={anc.anchor_code}
                          type="button"
                          className={`${chatStyles.sourceChip} ${
                            isSelected ? chatStyles.sourceChipActive : ""
                          }`}
                          aria-pressed={isSelected}
                          title={
                            previewSnippet
                              ? `${formatAnchorLongLabel(anc.anchor_code, anc)} — « ${previewSnippet} »`
                              : formatAnchorLongLabel(anc.anchor_code, anc)
                          }
                          onClick={() => toggleAnchorPreview(m.id, anc.anchor_code)}
                        >
                          {chipLabel}
                        </button>
                      );
                    })}
                  </div>

                  {selectedAnchor && (
                    <div className={chatStyles.sourcePreviewCard} role="region" aria-label="Extrait du cours cité">
                      <div className={chatStyles.sourcePreviewTop}>
                        <span className={chatStyles.sourcePreviewTitle}>
                          <BookOpen size={14} strokeWidth={1.85} aria-hidden="true" />
                          {selectedAnchor.course_title
                            ? `${selectedAnchor.course_title} · ${formatAnchorLongLabel(
                                selectedAnchor.anchor_code,
                                selectedAnchor,
                              )}`
                            : formatAnchorLongLabel(selectedAnchor.anchor_code, selectedAnchor)}
                        </span>
                        <button
                          type="button"
                          className={chatStyles.sourcePreviewClose}
                          aria-label="Fermer l'extrait"
                          onClick={() => setActivePreview(null)}
                        >
                          <X size={14} strokeWidth={2} aria-hidden="true" />
                        </button>
                      </div>

                      <p className={chatStyles.sourcePreviewExcerpt}>
                        <MathText
                          text={
                            cleanAnchorExcerpt(selectedAnchor.excerpt) ||
                            "Extrait disponible dans le cours complet."
                          }
                        />
                      </p>

                      {selectedAnchor.course_id && (
                        <div className={chatStyles.sourcePreviewActions}>
                          <button
                            type="button"
                            className={chatStyles.sourceOpenBtn}
                            onClick={() => {
                              if (selectedAnchor.course_id) {
                                onJumpToCourse(selectedAnchor.course_id, {
                                  anchorCode: selectedAnchor.anchor_code,
                                  pageNumber: selectedAnchor.page_number,
                                });
                              }
                            }}
                          >
                            Ouvrir dans le cours (
                            {formatAnchorShortLabel(selectedAnchor.anchor_code, selectedAnchor)})
                            <ArrowUpRight size={14} strokeWidth={2} aria-hidden="true" />
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}

        {channel.sending && !channel.streamingText && (
          <div
            style={{
              alignSelf: "flex-start",
              padding: "0.65rem 1rem",
              borderRadius: "var(--radius-md)",
              backgroundColor: "var(--bg-elevated)",
              border: "1px solid var(--border-subtle)",
              color: "var(--ink-muted)",
              fontSize: "0.88rem",
              display: "flex",
              flexDirection: "column",
              gap: "0.35rem",
            }}
          >
            {(() => {
              const badge = formatModelDisplay(channel.streamingModelId, channel.streamingTier);
              return badge ? (
                <span className={`${chatStyles.modelBadge} ${badge.tierCls}`}>
                  <Cpu size={12} strokeWidth={2} aria-hidden="true" />
                  {badge.label}
                </span>
              ) : null;
            })()}
            <span>
              {channel.streamingModelId
                ? "Rédaction de la réponse ancrée sur ton cours..."
                : "Analyse de la complexité et lecture du cours en cours..."}
            </span>
          </div>
        )}

        {channel.streamingText && (
          <div
            style={{
              alignSelf: "flex-start",
              maxWidth: "86%",
              padding: "0.8rem 1rem",
              borderRadius: "var(--radius-md)",
              backgroundColor: "var(--bg-elevated)",
              border: "1px solid var(--border-subtle)",
            }}
          >
            {(() => {
              const badge = formatModelDisplay(channel.streamingModelId, channel.streamingTier);
              return badge ? (
                <div className={chatStyles.modelMetaRow}>
                  <span
                    className={`${chatStyles.modelBadge} ${badge.tierCls}`}
                    title={channel.streamingRationale ?? undefined}
                  >
                    <Cpu size={12} strokeWidth={2} aria-hidden="true" />
                    {badge.label}
                  </span>
                </div>
              ) : null;
            })()}
            <RichMarkdownMath markdown={channel.streamingText} compact />
          </div>
        )}

        {persona === "socrates" &&
          channel.socratesProgress?.bridge_ready &&
          !channel.sending &&
          !channel.opening && (
            <div className={chatStyles.socratesBridgeCard} role="region" aria-label="Pont vers le cours">
              <div className={chatStyles.socratesBridgeHeader}>
                <Sparkles size={15} strokeWidth={2} aria-hidden="true" />
                <strong>Le déclic est là ! Prêt à passer à la suite ?</strong>
              </div>
              <div className={chatStyles.socratesBridgeActions}>
                {onOpenCourse && (
                  <button
                    type="button"
                    className={styles.btnPrimary}
                    onClick={onOpenCourse}
                  >
                    <BookOpen size={14} strokeWidth={1.9} aria-hidden="true" />
                    Ouvrir le cours
                  </button>
                )}
                <button
                  type="button"
                  className={styles.btnGhost}
                  onClick={() => setPersona("professor")}
                >
                  <MessageSquare size={14} strokeWidth={1.85} aria-hidden="true" />
                  Continuer avec Le Professeur
                </button>
                <button
                  type="button"
                  className={styles.btnGhost}
                  disabled={resetting || isOffline}
                  onClick={() => void handleConfirmReset()}
                >
                  <RotateCcw size={13} strokeWidth={1.85} aria-hidden="true" />
                  Nouvelle énigme
                </button>
              </div>
            </div>
          )}
      </div>

      <form
        onSubmit={handleSendQuestion}
        style={{
          display: "flex",
          alignItems: "center",
          gap: "0.65rem",
          flexShrink: 0,
          paddingTop: "0.2rem",
          paddingBottom: "0.15rem",
        }}
      >
        <input
          className={styles.textInput}
          style={{ minHeight: "42px" }}
          value={channel.draft}
          disabled={isOffline || channel.opening}
          onChange={(e) => chatStreamsStore.setDraft(themeId, persona, e.target.value)}
          placeholder={
            isOffline
              ? OFFLINE_DISABLED_REASON
              : persona === "socrates"
                ? "Réponds à l'instinct avec tes mots, ou clique une piste ci-dessus..."
                : `Pose ta question à ${activePersonaLabel}...`
          }
        />
        <button
          type="submit"
          className={styles.btnPrimary}
          style={{ minHeight: "42px", flexShrink: 0, whiteSpace: "nowrap", padding: "0 1rem" }}
          disabled={channel.sending || channel.opening || !channel.draft.trim() || isOffline}
          title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
        >
          <Send size={15} strokeWidth={1.75} />
          {channel.sending ? "Génération..." : "Envoyer"}
        </button>
      </form>
    </section>
  );
}
