"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  Flame,
  GraduationCap,
  Lightbulb,
  LoaderCircle,
  RotateCcw,
  Send,
  ShieldAlert,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Trophy,
  X,
} from "lucide-react";
import {
  formatVertexModelShort,
  resetReciteSession,
  sendReciteTurn,
  type CourseDetail,
  type CourseTutorThreadItem,
  type ReciteLevelSpec,
} from "@/lib/courses-api";
import { MathMarkdown } from "@/components/math-markdown";
import { VoiceRecorderButton } from "./voice-recorder-button";
import styles from "./course-studio-modal.module.css";

interface Props {
  course: CourseDetail;
  thread: CourseTutorThreadItem | null;
  difficultyLevels?: ReciteLevelSpec[];
  strictnessLevels?: ReciteLevelSpec[];
  overrideModel: string;
  sttEnabled: boolean;
  onPendingChange?: (pendingCount: number) => void;
  onUpdated: () => Promise<void>;
}

const DEFAULT_DIFFICULTY_LEVELS: ReciteLevelSpec[] = [
  { level: 1, label: "Je démarre sur ce cours", short: "Démarrage" },
  { level: 2, label: "Découverte guidée", short: "Découverte" },
  { level: 3, label: "Premiers repères", short: "Repères" },
  { level: 4, label: "Bases solides", short: "Bases" },
  { level: 5, label: "Niveau intermédiaire", short: "Intermédiaire" },
  { level: 6, label: "Maîtrise du chapitre", short: "Maîtrise" },
  { level: 7, label: "Prêt pour le contrôle", short: "Contrôle / DS" },
  { level: 8, label: "Niveau avancé", short: "Avancé" },
  { level: 9, label: "Niveau expert", short: "Expert" },
  { level: 10, label: "Je suis déjà un pro", short: "Pro" },
];

const DEFAULT_STRICTNESS_LEVELS: ReciteLevelSpec[] = [
  { level: 1, label: "Très cool · réexplique tout", short: "Très cool" },
  { level: 2, label: "Cool & pédagogue", short: "Cool" },
  { level: 3, label: "Bienveillant", short: "Bienveillant" },
  { level: 4, label: "Pédagogue attentif", short: "Attentif" },
  { level: 5, label: "Prof équilibré", short: "Équilibré" },
  { level: 6, label: "Sérieux", short: "Sérieux" },
  { level: 7, label: "Exigeant", short: "Exigeant" },
  { level: 8, label: "Très exigeant", short: "Très exigeant" },
  { level: 9, label: "Sévère", short: "Sévère" },
  { level: 10, label: "Impitoyable (Pro)", short: "Impitoyable" },
];

function levelToneClass(level: number): string {
  if (level <= 3) return styles.reciteLevelSoft;
  if (level <= 6) return styles.reciteLevelMid;
  if (level <= 8) return styles.reciteLevelHigh;
  return styles.reciteLevelPro;
}

function readSavedSettings(messages: CourseTutorThreadItem["messages"] | undefined): { diff: number; strict: number } {
  const msgs = messages || [];
  for (let i = msgs.length - 1; i >= 0; i -= 1) {
    const m = msgs[i];
    if (typeof m.difficulty_level === "number" && typeof m.strictness_level === "number") {
      return { diff: m.difficulty_level, strict: m.strictness_level };
    }
  }
  return { diff: 3, strict: 3 };
}

export function CourseRecitePanel({
  course,
  thread,
  difficultyLevels,
  strictnessLevels,
  overrideModel,
  sttEnabled,
  onPendingChange,
  onUpdated,
}: Props) {
  const diffSpecs = difficultyLevels && difficultyLevels.length === 10 ? difficultyLevels : DEFAULT_DIFFICULTY_LEVELS;
  const strictSpecs = strictnessLevels && strictnessLevels.length === 10 ? strictnessLevels : DEFAULT_STRICTNESS_LEVELS;

  const [difficultyLevel, setDifficultyLevel] = useState<number>(() => readSavedSettings(thread?.messages).diff);
  const [strictnessLevel, setStrictnessLevel] = useState<number>(() => readSavedSettings(thread?.messages).strict);
  const [showSettings, setShowSettings] = useState(false);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const messages = useMemo(() => thread?.messages || [], [thread?.messages]);

  const { validatedTopics, currentTopic } = useMemo(() => {
    const validated: string[] = [];
    const seen = new Set<string>();
    let current = "";
    for (const msg of messages) {
      if (msg.role !== "assistant") continue;
      const vt = (msg.validated_topic || "").trim();
      if (vt && !seen.has(vt.toLowerCase())) {
        seen.add(vt.toLowerCase());
        validated.push(vt);
      }
      const ct = (msg.current_topic || "").trim();
      if (ct) current = ct;
    }
    return { validatedTopics: validated, currentTopic: current };
  }, [messages]);

  const activeDiffSpec = diffSpecs[Math.max(0, Math.min(9, difficultyLevel - 1))];
  const activeStrictSpec = strictSpecs[Math.max(0, Math.min(9, strictnessLevel - 1))];

  useEffect(() => {
    onPendingChange?.(pending ? 1 : 0);
  }, [pending, onPendingChange]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length, pending]);

  async function runAction(action: "start" | "answer" | "hint" | "skip", customMessage?: string) {
    if (pending) return;
    const text = (customMessage ?? draft).trim();
    if (action === "answer" && !text) return;

    setError(null);
    setPending(true);
    if (action === "answer" && customMessage === undefined) setDraft("");
    try {
      await sendReciteTurn(course.id, {
        action,
        message: action === "answer" ? text : "",
        difficulty_level: difficultyLevel,
        strictness_level: strictnessLevel,
        override_model: overrideModel,
      });
      await onUpdated();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erreur pendant la récitation.");
      if (action === "answer" && customMessage === undefined) setDraft(text);
    } finally {
      setPending(false);
    }
  }

  async function handleReset() {
    if (pending) return;
    setError(null);
    setPending(true);
    try {
      await resetReciteSession(course.id);
      await onUpdated();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Impossible de réinitialiser la séance.");
    } finally {
      setPending(false);
    }
  }

  const hasStarted = messages.length > 0;

  return (
    <div className={styles.reciteChatShell}>
      {/* Barre de titre compacte du tchat + pilules réglages + progression */}
      <div className={styles.reciteChatHeader}>
        <div className={styles.reciteChatIdentity}>
          <div className={styles.reciteAvatar}>
            <GraduationCap size={17} />
          </div>
          <div style={{ minWidth: 0 }}>
            <div className={styles.reciteChatTitle}>
              Prof Récitation
              {currentTopic && (
                <span className={styles.reciteTopicInline}>· {currentTopic}</span>
              )}
            </div>
            <div className={styles.reciteChatSub}>
              Questions précises &amp; ouvertes · fait répéter jusqu&apos;à validation
            </div>
          </div>
        </div>

        <div className={styles.reciteHeaderRight}>
          {validatedTopics.length > 0 && (
            <span
              className={styles.reciteCounterBadge}
              title={`Notions validées : ${validatedTopics.join(", ")}`}
            >
              <Trophy size={12} /> {validatedTopics.length} validée{validatedTopics.length > 1 ? "s" : ""}
            </span>
          )}

          <button
            type="button"
            className={`${styles.reciteSettingsToggle} ${showSettings ? styles.reciteSettingsToggleActive : ""}`}
            onClick={() => setShowSettings((s) => !s)}
            aria-expanded={showSettings}
          >
            <SlidersHorizontal size={13} />
            <span>Diff {difficultyLevel}/10</span>
            <span>·</span>
            <span>Juge {strictnessLevel}/10</span>
          </button>

          {hasStarted && (
            <button
              type="button"
              className={styles.iconBtn}
              onClick={() => void handleReset()}
              disabled={pending}
              title="Recommencer la récitation à zéro"
              aria-label="Recommencer la récitation à zéro"
            >
              <RotateCcw size={14} />
            </button>
          )}
        </div>
      </div>

      {/* Tiroir réglages pliable (les 2 curseurs 1→10 + presets) */}
      {showSettings && (
        <div className={styles.reciteSettingsDrawer}>
          <div className={styles.reciteDrawerTop}>
            <div className={styles.recitePresets}>
              <button
                type="button"
                className={`${styles.recitePresetBtn} ${difficultyLevel === 2 && strictnessLevel === 2 ? styles.recitePresetBtnActive : ""}`}
                onClick={() => {
                  setDifficultyLevel(2);
                  setStrictnessLevel(2);
                }}
              >
                Je débute (2/2)
              </button>
              <button
                type="button"
                className={`${styles.recitePresetBtn} ${difficultyLevel === 6 && strictnessLevel === 6 ? styles.recitePresetBtnActive : ""}`}
                onClick={() => {
                  setDifficultyLevel(6);
                  setStrictnessLevel(6);
                }}
              >
                Révision DS (6/6)
              </button>
              <button
                type="button"
                className={`${styles.recitePresetBtn} ${difficultyLevel === 10 && strictnessLevel === 10 ? styles.recitePresetBtnActive : ""}`}
                onClick={() => {
                  setDifficultyLevel(10);
                  setStrictnessLevel(10);
                }}
              >
                <Flame size={12} /> Pro Impitoyable (10/10)
              </button>
            </div>
            <button
              type="button"
              className={styles.iconBtn}
              onClick={() => setShowSettings(false)}
              aria-label="Fermer les réglages"
            >
              <X size={14} />
            </button>
          </div>

          <div className={styles.reciteSlidersGrid}>
            <div className={styles.reciteSliderBox}>
              <div className={styles.reciteSliderHead}>
                <label htmlFor="recite-difficulty-slider" className={styles.reciteSliderLabel}>
                  Difficulté demandée
                </label>
                <span className={`${styles.reciteLevelBadge} ${levelToneClass(difficultyLevel)}`}>
                  {difficultyLevel}/10 · {activeDiffSpec.label}
                </span>
              </div>
              <input
                id="recite-difficulty-slider"
                type="range"
                min={1}
                max={10}
                step={1}
                value={difficultyLevel}
                onChange={(e) => setDifficultyLevel(Number(e.target.value))}
                className={styles.reciteRange}
              />
              <div className={styles.reciteScaleEnds}>
                <span>1 · Je démarre sur ce cours</span>
                <span>5 · Intermédiaire</span>
                <span>10 · Je suis déjà un pro</span>
              </div>
            </div>

            <div className={styles.reciteSliderBox}>
              <div className={styles.reciteSliderHead}>
                <label htmlFor="recite-strictness-slider" className={styles.reciteSliderLabel}>
                  Façon de juger tes réponses
                </label>
                <span className={`${styles.reciteLevelBadge} ${levelToneClass(strictnessLevel)}`}>
                  {strictnessLevel}/10 · {activeStrictSpec.label}
                </span>
              </div>
              <input
                id="recite-strictness-slider"
                type="range"
                min={1}
                max={10}
                step={1}
                value={strictnessLevel}
                onChange={(e) => setStrictnessLevel(Number(e.target.value))}
                className={styles.reciteRange}
              />
              <div className={styles.reciteScaleEnds}>
                <span>1 · Cool &amp; réexplique</span>
                <span>5 · Équilibré</span>
                <span>10 · Impitoyable</span>
              </div>
            </div>
          </div>

          {validatedTopics.length > 0 && (
            <div className={styles.reciteValidatedList}>
              {validatedTopics.map((topic) => (
                <span key={topic} className={styles.reciteValidatedPill}>
                  <CheckCircle2 size={11} /> {topic}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {error && (
        <div className={styles.errorBanner} style={{ margin: "8px 16px 0" }}>
          {error}
        </div>
      )}

      {/* Fil de discussion principal */}
      <div className={styles.reciteThread}>
        {!hasStarted ? (
          <div className={styles.reciteWelcomeBubble}>
            <div className={styles.chatMsgAssistant}>
              <div className={styles.reciteMsgHeader}>
                <span className={styles.reciteVerdictPrompt}>
                  <Sparkles size={12} /> Prof Récitation
                </span>
                <span className={styles.reciteMetaMini}>
                  Diff {difficultyLevel}/10 ({activeDiffSpec.short}) · Juge {strictnessLevel}/10 ({activeStrictSpec.short})
                </span>
              </div>
              <p style={{ margin: "0 0 10px", fontSize: 14, lineHeight: 1.55 }}>
                Salut ! Je suis prêt à te faire réciter <strong>« {course.title} »</strong>. Je vais alterner des questions précises et des questions ouvertes (<em>« Que sais-tu sur… »</em>), et je te ferai répéter tant que la notion n&apos;est pas solide.
              </p>
              <div className={styles.reciteStarterRow}>
                <button
                  type="button"
                  className={`${styles.btn} ${styles.btnPrimary} ${styles.btnSm}`}
                  disabled={pending}
                  onClick={() => void runAction("start")}
                >
                  {pending ? <LoaderCircle size={13} className="animate-spin" /> : <Sparkles size={13} />}
                  Fais-moi réciter le cours
                </button>
                <button
                  type="button"
                  className={`${styles.btn} ${styles.btnSm}`}
                  disabled={pending}
                  onClick={() => setShowSettings(true)}
                >
                  <SlidersHorizontal size={13} /> Régler difficulté ({difficultyLevel}/10) &amp; sévérité ({strictnessLevel}/10)
                </button>
              </div>
            </div>
          </div>
        ) : (
          <>
            {messages.map((m, idx) => {
              if (m.role === "user") {
                return (
                  <div key={`${m.created_at || idx}-u`} className={styles.chatMsgUser}>
                    <MathMarkdown content={m.content} />
                  </div>
                );
              }
              const verdict = m.verdict || "prompt";
              const missing = Array.isArray(m.missing_points) ? m.missing_points : [];
              return (
                <div
                  key={`${m.created_at || idx}-a`}
                  className={`${styles.chatMsgAssistant} ${
                    verdict === "ok"
                      ? styles.reciteMsgOk
                      : verdict === "repeat"
                        ? styles.reciteMsgRepeat
                        : ""
                  }`}
                >
                  <div className={styles.reciteMsgHeader}>
                    {verdict === "ok" && (
                      <span className={styles.reciteVerdictOk}>
                        <CheckCircle2 size={12} /> Validé
                        {m.validated_topic ? ` · ${m.validated_topic}` : ""}
                      </span>
                    )}
                    {verdict === "repeat" && (
                      <span className={styles.reciteVerdictRepeat}>
                        <ShieldAlert size={12} /> À répéter
                        {m.current_topic ? ` · ${m.current_topic}` : ""}
                      </span>
                    )}
                    {verdict === "prompt" && (
                      <span className={styles.reciteVerdictPrompt}>
                        <Sparkles size={12} /> Récitation
                        {m.current_topic ? ` · ${m.current_topic}` : ""}
                      </span>
                    )}
                    {typeof m.score_pct === "number" && (
                      <span className={styles.reciteScoreChip}>{m.score_pct}%</span>
                    )}
                    {m.question_style && verdict !== "repeat" && (
                      <span className={styles.reciteScoreChip}>
                        {m.question_style === "open" ? "Question ouverte" : "Question précise"}
                      </span>
                    )}
                    {m.model_used && (
                      <span className={styles.reciteMetaMini}>
                        {formatVertexModelShort(m.model_used)}
                      </span>
                    )}
                  </div>

                  <MathMarkdown content={m.content} />

                  {verdict === "repeat" && missing.length > 0 && (
                    <div className={styles.reciteMissingBox}>
                      <strong>À reprendre :</strong>
                      <ul>
                        {missing.map((pt, pIdx) => (
                          <li key={`${idx}-mp-${pIdx}`}>{pt}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              );
            })}

            {pending && (
              <div className={styles.chatMsgAssistant} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <LoaderCircle size={14} className="animate-spin" />
                <span style={{ fontSize: 13, color: "var(--muted)" }}>
                  Le prof réfléchit…
                </span>
                <span className={styles.modelTagDiscrete}>
                  <Sparkles size={10} /> {formatVertexModelShort(overrideModel || thread?.model_used || course.auto_model_last)}
                </span>
              </div>
            )}
            <div ref={messagesEndRef} />
          </>
        )}
      </div>

      {/* Composer de tchat toujours visible en bas */}
      <div className={styles.reciteChatComposer}>
        {hasStarted && (
          <div className={styles.reciteQuickBar}>
            <button
              type="button"
              className={styles.reciteMiniChip}
              disabled={pending}
              onClick={() => void runAction("hint")}
            >
              <Lightbulb size={12} /> Indice
            </button>
            <button
              type="button"
              className={styles.reciteMiniChip}
              disabled={pending}
              onClick={() => void runAction("skip")}
            >
              <SkipForward size={12} /> Passer
            </button>
            <button
              type="button"
              className={styles.reciteMiniChip}
              onClick={() => setShowSettings((s) => !s)}
            >
              <SlidersHorizontal size={12} /> Diff {difficultyLevel}/10 · Juge {strictnessLevel}/10
            </button>
          </div>
        )}

        <div className={styles.reciteInputRow}>
          <textarea
            className={styles.textarea}
            style={{ minHeight: 46, maxHeight: 160 }}
            rows={1}
            placeholder={
              hasStarted
                ? "Récite ta réponse au prof (ou utilise le micro)..."
                : "Écris « C'est parti » ou demande-moi une partie précise du cours..."
            }
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void runAction("answer");
              }
            }}
          />
          <VoiceRecorderButton
            sttEnabled={sttEnabled}
            disabled={pending}
            onTranscribed={(txt) =>
              setDraft((prev) => (prev ? `${prev} ${txt}` : txt))
            }
            onError={(msg) => setError(msg)}
          />
          <button
            type="button"
            className={`${styles.btn} ${styles.btnPrimary}`}
            disabled={!draft.trim() || pending}
            onClick={() => void runAction("answer")}
          >
            {pending ? <LoaderCircle size={15} className="animate-spin" /> : <Send size={15} />}
          </button>
        </div>
      </div>
    </div>
  );
}
