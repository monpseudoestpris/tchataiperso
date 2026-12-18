"use client";

import { ArrowLeft, CheckCircle2, Circle, Eye, EyeOff, Flag, Lightbulb, LoaderCircle, Mic, MicOff, Send, Trash2, Volume2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createJarvisVad, type JarvisVadHandle } from "@/lib/jarvis-vad";
import {
  CEFR_ORDER,
  deleteConversation,
  fetchConversation,
  fetchConversations,
  finishConversation,
  formatLevelRange,
  isLevelInRange,
  sendConversationTurn,
  startConversation,
  type LanguageConversation,
} from "@/lib/language-api";
import { useSpeechPlayer } from "@/lib/language-audio";
import { transcribeAudio } from "@/lib/voice-api";
import type { LanguageContext } from "./language-studio";
import { OFFLINE_DISABLED_REASON, useOfflineMode } from "@/lib/offline-mode";
import styles from "./language-studio.module.css";
import { VoiceRecorderButton } from "./voice-recorder-button";

type Phase = "idle" | "listening" | "transcribing" | "thinking" | "speaking";

const PHASE_LABEL: Record<Phase, string> = {
  idle: "Micro coupé",
  listening: "Je vous écoute…",
  transcribing: "Transcription…",
  thinking: "Réflexion…",
  speaking: "Réponse en cours…",
};

export function LanguageConversationPanel({ ctx }: { ctx: LanguageContext }) {
  const player = useSpeechPlayer();
  const [history, setHistory] = useState<LanguageConversation[] | null>(null);
  const [conv, setConv] = useState<LanguageConversation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState<string | null>(null);
  const [brief, setBrief] = useState("");
  const [typedReply, setTypedReply] = useState("");
  const [phase, setPhase] = useState<Phase>("idle");
  const [handsFree, setHandsFree] = useState(false);
  const [level, setLevel] = useState(0);
  const [showText, setShowText] = useState(true);
  const [showHints, setShowHints] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [cardsCreated, setCardsCreated] = useState<number | null>(null);
  const [showAllLevels, setShowAllLevels] = useState(false);
  const { isOffline } = useOfflineMode();
  const vadRef = useRef<JarvisVadHandle | null>(null);
  const convIdRef = useRef<string | null>(null);
  const chatRef = useRef<HTMLDivElement | null>(null);
  const pinnedRef = useRef(true);
  const profileId = ctx.profile.id;
  const { onProgress } = ctx;
  const stt = ctx.language.variants.find((v) => v.id === ctx.profile.variant)?.stt_language ?? ctx.profile.language;
  const resolvedConvVoice = ctx.hasCustomVoice ? ctx.voice : (conv?.voice ?? ctx.voice);
  const speakOpts = { language: ctx.profile.language, variant: ctx.profile.variant, voice: resolvedConvVoice };

  const loadHistory = useCallback(async () => {
    try {
      setHistory(await fetchConversations(profileId));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [profileId]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const list = await fetchConversations(profileId);
        if (!cancelled) setHistory(list);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [profileId]);

  const stopHandsFree = useCallback(() => {
    vadRef.current?.destroy();
    vadRef.current = null;
    setHandsFree(false);
    setLevel(0);
    setPhase("idle");
  }, []);

  useEffect(() => () => vadRef.current?.destroy(), []);

  useEffect(() => {
    const el = chatRef.current;
    if (el && pinnedRef.current) el.scrollTop = el.scrollHeight;
  }, [conv?.messages?.length]);

  async function speakReply(text: string, voice: string | null) {
    setPhase("speaking");
    vadRef.current?.pause();
    try {
      const effectiveVoice = ctx.hasCustomVoice ? ctx.voice : (voice ?? ctx.voice);
      await player.speakSentences(text, { language: ctx.profile.language, variant: ctx.profile.variant, voice: effectiveVoice });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (vadRef.current) {
        vadRef.current.resume();
        setPhase("listening");
      } else {
        setPhase("idle");
      }
    }
  }

  async function submitText(text: string) {
    const id = convIdRef.current;
    if (!id || !text.trim()) return;
    setPhase("thinking");
    setError(null);
    try {
      const res = await sendConversationTurn(id, text);
      setConv(res.conversation);
      await speakReply(res.reply, res.conversation.voice);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      if (vadRef.current) {
        vadRef.current.resume();
        setPhase("listening");
      } else {
        setPhase("idle");
      }
    }
  }

  async function handleSpeechBlob(blob: Blob, filename: string) {
    vadRef.current?.pause();
    setPhase("transcribing");
    try {
      const result = await transcribeAudio(blob, filename, stt);
      const text = (result.text || "").trim();
      if (!text) {
        vadRef.current?.resume();
        setPhase(vadRef.current ? "listening" : "idle");
        return;
      }
      await submitText(text);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      vadRef.current?.resume();
      setPhase(vadRef.current ? "listening" : "idle");
    }
  }

  async function startHandsFree() {
    setError(null);
    try {
      player.stop();
      const handle = await createJarvisVad({
        onSpeechEnd: (blob, filename) => void handleSpeechBlob(blob, filename),
        onLevel: (lvl) => setLevel(lvl),
        onError: (msg) => setError(msg),
      });
      vadRef.current = handle;
      setHandsFree(true);
      setPhase("listening");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      stopHandsFree();
    }
  }

  async function begin(scenarioId: string, customBrief = "") {
    setStarting(scenarioId);
    setError(null);
    setCardsCreated(null);
    try {
      const created = await startConversation(profileId, { scenario_id: scenarioId, custom_brief: customBrief });
      convIdRef.current = created.id;
      setConv(created);
      const opening = created.messages?.find((m) => m.role === "assistant");
      if (opening) void speakReply(opening.content, created.voice);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setStarting(null);
    }
  }

  async function reopen(id: string) {
    setError(null);
    try {
      const detail = await fetchConversation(id);
      convIdRef.current = detail.id;
      setConv(detail);
      setCardsCreated(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function finish() {
    const id = convIdRef.current;
    if (!id) return;
    stopHandsFree();
    player.stop();
    setFinishing(true);
    setError(null);
    try {
      const res = await finishConversation(id);
      setConv(res.conversation);
      setCardsCreated(res.cards_created);
      onProgress();
      void loadHistory();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setFinishing(false);
    }
  }

  function leave() {
    stopHandsFree();
    player.stop();
    convIdRef.current = null;
    setConv(null);
  }

  const errorBox = error && (
    <div className={styles.error} role="alert">
      {error}
      <button type="button" className={styles.btnGhost} onClick={() => setError(null)}>
        Fermer
      </button>
    </div>
  );

  if (!conv) {
    const userLevel = CEFR_ORDER.indexOf(ctx.profile.level as (typeof CEFR_ORDER)[number]);
    const matchingScenarios = ctx.catalog.scenarios.filter((s) =>
      isLevelInRange(ctx.profile.level, s.min_level, s.max_level),
    );
    const visibleScenarios = showAllLevels ? ctx.catalog.scenarios : matchingScenarios;
    return (
      <>
        <section className={styles.card}>
          <div className={styles.row} style={{ justifyContent: "space-between" }}>
            <div>
              <h2 className={styles.sectionTitle}>Choisissez une situation</h2>
              <p className={styles.muted}>
                Le partenaire joue son rôle en {ctx.language.name_fr} (niveau {ctx.profile.level}).{" "}
                {showAllLevels
                  ? `Tous les niveaux (${ctx.catalog.scenarios.length} situations).`
                  : `${matchingScenarios.length} situations adaptées au niveau ${ctx.profile.level}.`}
              </p>
            </div>
            <button type="button" className={styles.btnGhost} onClick={() => setShowAllLevels((v) => !v)}>
              {showAllLevels
                ? `Niveau ${ctx.profile.level} uniquement`
                : `Voir tous les niveaux (${ctx.catalog.scenarios.length})`}
            </button>
          </div>
          <div className={styles.grid} style={{ marginTop: 12 }}>
            {visibleScenarios.map((s) => {
              const above = CEFR_ORDER.indexOf(s.min_level as (typeof CEFR_ORDER)[number]) > userLevel;
              return (
                <button
                  key={s.id}
                  type="button"
                  className={styles.tile}
                  disabled={starting !== null || isOffline}
                  onClick={() => void begin(s.id)}
                  title={isOffline ? OFFLINE_DISABLED_REASON : s.objectives.join(" · ")}
                >
                  <span className={styles.tileTitle}>
                    {s.emoji} {s.title}
                  </span>
                  <span className={styles.tileMeta}>
                    {starting === s.id
                      ? "Préparation…"
                      : `${formatLevelRange(s.min_level, s.max_level)}${above ? " · ambitieux" : ""}`}
                  </span>
                </button>
              );
            })}
          </div>
          <form
            style={{ marginTop: 14, display: "flex", flexDirection: "column", gap: 8 }}
            onSubmit={(e) => {
              e.preventDefault();
              if (brief.trim()) void begin("custom", brief.trim());
            }}
          >
            <label className={styles.muted} htmlFor="lang-custom-brief">
              Ou décrivez votre propre situation
            </label>
            <textarea
              id="lang-custom-brief"
              className={styles.textarea}
              maxLength={600}
              value={brief}
              disabled={isOffline}
              onChange={(e) => setBrief(e.target.value)}
              placeholder={isOffline ? OFFLINE_DISABLED_REASON : "Ex. : je loue un vélo à Amsterdam et la chaîne saute au bout de 10 minutes."}
            />
            <button
              type="submit"
              className={styles.btnPrimary}
              disabled={starting !== null || !brief.trim() || isOffline}
              title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
              style={{ alignSelf: "flex-start" }}
            >
              {starting === "custom" ? <LoaderCircle size={15} className="spin" /> : null} Lancer la situation
            </button>
          </form>
        </section>
        {errorBox}
        {history && history.length > 0 && (
          <section>
            <h2 className={styles.sectionTitle}>Conversations précédentes</h2>
            <div className={styles.grid} style={{ marginTop: 10 }}>
              {history.map((h) => (
                <div key={h.id} className={styles.tileWithAction}>
                  <button type="button" className={styles.tile} title={h.title || h.scenario_id} onClick={() => void reopen(h.id)}>
                    <span className={styles.tileTitle}>{h.title || h.scenario_id}</span>
                    <span className={styles.tileMeta}>
                      {h.level} · {h.turns} réplique(s) · {h.status === "finished" ? `bilan ${h.report?.score_pct ?? 0} %` : "en cours"}
                    </span>
                  </button>
                  <button
                    type="button"
                    className={styles.tileDeleteBtn}
                    onClick={() => {
                      void deleteConversation(h.id)
                        .then(() => setHistory((prev) => (prev ?? []).filter((item) => item.id !== h.id)))
                        .catch((err) => setError(err instanceof Error ? err.message : String(err)));
                    }}
                    aria-label={`Supprimer ${h.title || h.scenario_id}`}
                    title="Supprimer cette conversation"
                  >
                    <Trash2 size={14} aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}
      </>
    );
  }

  const messages = conv.messages ?? [];
  const active = conv.status === "active";
  const busy = phase === "transcribing" || phase === "thinking";

  return (
    <>
      <div className={styles.row} style={{ justifyContent: "space-between" }}>
        <button type="button" className={styles.btnGhost} onClick={leave}>
          <ArrowLeft size={15} /> Situations
        </button>
        <span className={styles.tileMeta}>
          {conv.title} · {conv.level}
        </span>
        <div className={styles.row}>
          <button type="button" className={styles.iconBtn} onClick={() => setShowText((v) => !v)} aria-label={showText ? "Masquer le texte du partenaire" : "Afficher le texte du partenaire"} title="Entraînement à l'écoute">
            {showText ? <Eye size={16} /> : <EyeOff size={16} />}
          </button>
          <button type="button" className={styles.iconBtn} onClick={() => setShowHints((v) => !v)} aria-label="Afficher les suggestions" aria-pressed={showHints}>
            <Lightbulb size={16} />
          </button>
        </div>
      </div>
      {errorBox}
      <div className={styles.convLayout}>
        <section className={styles.card} style={{ padding: 0 }}>
          <div
            ref={chatRef}
            className={styles.chat}
            style={{ padding: 14 }}
            onScroll={(e) => {
              const el = e.currentTarget;
              pinnedRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
            }}
            aria-live="polite"
          >
            {messages.map((m, i) =>
              m.role === "assistant" ? (
                <div key={`${i}-${m.ts ?? ""}`} className={styles.bubbleBot}>
                  <div className={styles.row} style={{ alignItems: "flex-start", flexWrap: "nowrap" }}>
                    <span lang={ctx.profile.variant} style={{ flex: 1, minWidth: 0 }}>
                      {showText ? m.content : "• • •"}
                    </span>
                    <button
                      type="button"
                      className={styles.iconBtn}
                      style={{ width: 30, height: 30 }}
                      onClick={() => void player.speakSentences(m.content, speakOpts).catch(() => undefined)}
                      aria-label="Réécouter"
                    >
                      <Volume2 size={14} />
                    </button>
                  </div>
                  {showHints && m.hint_fr && <div className={styles.hint}>💡 {m.hint_fr}</div>}
                </div>
              ) : (
                <div key={`${i}-${m.ts ?? ""}`} className={styles.bubbleUser}>
                  <span lang={ctx.profile.variant}>{m.content}</span>
                  {(m.corrections ?? []).map((c, j) => (
                    <div key={j} className={styles.correction}>
                      <span className={styles.strike}>{c.original}</span> → <span className={styles.fixed}>{c.corrected}</span>
                      {c.explanation_fr && <div className={styles.hint}>{c.explanation_fr}</div>}
                    </div>
                  ))}
                </div>
              ),
            )}
            {busy && <div className={styles.bubbleBot}>…</div>}
          </div>
          {active ? (
            <div className={styles.micStage}>
              <button
                type="button"
                className={`${styles.micBtn} ${handsFree ? styles.micBtnLive : ""}`}
                disabled={isOffline && !handsFree}
                title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
                onClick={() => (handsFree ? stopHandsFree() : void startHandsFree())}
                aria-pressed={handsFree}
                aria-label={handsFree ? "Couper le micro mains libres" : "Activer le micro mains libres"}
              >
                {handsFree ? <Mic size={26} /> : <MicOff size={26} />}
              </button>
              <div className={styles.levelMeter} aria-hidden="true">
                <div className={styles.levelFill} style={{ transform: `scaleX(${handsFree ? level : 0})` }} />
              </div>
              <span className={styles.muted} aria-live="polite">
                {handsFree ? PHASE_LABEL[phase] : busy || phase === "speaking" ? PHASE_LABEL[phase] : "Mains libres coupé · ou dictée ponctuelle :"}
              </span>
              {!handsFree && (
                <>
                  <VoiceRecorderButton
                    sttEnabled={ctx.sttEnabled}
                    disabled={busy}
                    language={stt}
                    onTranscribed={(t) => void submitText(t)}
                    onError={setError}
                  />
                  <form
                    className={styles.row}
                    style={{ width: "100%", maxWidth: 520 }}
                    onSubmit={(e) => {
                      e.preventDefault();
                      const clean = typedReply.trim();
                      if (!clean || busy || isOffline) return;
                      setTypedReply("");
                      void submitText(clean);
                    }}
                  >
                    <input
                      className={styles.input}
                      value={typedReply}
                      disabled={busy || isOffline}
                      maxLength={1200}
                      onChange={(e) => setTypedReply(e.target.value)}
                      placeholder={isOffline ? OFFLINE_DISABLED_REASON : `Ou répondez par écrit en ${ctx.language.name_fr}…`}
                      aria-label="Répondre par écrit"
                    />
                    <button
                      type="submit"
                      className={styles.btnPrimary}
                      disabled={busy || !typedReply.trim() || isOffline}
                      aria-label="Envoyer la réponse"
                    >
                      <Send size={15} aria-hidden="true" />
                    </button>
                  </form>
                </>
              )}
              <button
                type="button"
                className={styles.btn}
                onClick={() => void finish()}
                disabled={finishing || busy || isOffline}
                title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
              >
                {finishing ? <LoaderCircle size={15} className="spin" /> : <Flag size={15} />} Terminer et obtenir le bilan
              </button>
            </div>
          ) : null}
        </section>
        <aside className={styles.card}>
          <h3 className={styles.sectionTitle}>Objectifs</h3>
          {conv.objectives.map((o) => (
            <div key={o.text} className={`${styles.objective} ${o.done ? styles.objectiveDone : ""}`}>
              {o.done ? <CheckCircle2 size={16} aria-label="atteint" /> : <Circle size={16} aria-label="à faire" />}
              <span>{o.text}</span>
            </div>
          ))}
          {conv.report && (
            <div style={{ marginTop: 14, display: "flex", flexDirection: "column", gap: 8 }}>
              <h3 className={styles.sectionTitle}>Bilan · {conv.report.score_pct} %</h3>
              <p className={styles.muted}>{conv.report.summary_fr}</p>
              {conv.report.strengths_fr.length > 0 && (
                <ul className={styles.muted} style={{ margin: 0, paddingLeft: 18 }}>
                  {conv.report.strengths_fr.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ul>
              )}
              {conv.report.recurring_errors.map((e) => (
                <div key={e.pattern_fr} className={styles.correction}>
                  <strong>{e.pattern_fr}</strong>
                  {e.example && (
                    <div>
                      <span className={styles.strike}>{e.example}</span> → <span className={styles.fixed}>{e.fix}</span>
                    </div>
                  )}
                </div>
              ))}
              {cardsCreated !== null && (
                <p className={styles.muted}>
                  {cardsCreated} mot(s) ajouté(s) à vos révisions ({conv.report.new_words.map((w) => w.term).join(", ") || "aucun"}).
                </p>
              )}
            </div>
          )}
        </aside>
      </div>
    </>
  );
}
