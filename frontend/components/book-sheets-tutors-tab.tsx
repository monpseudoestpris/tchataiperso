"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  BookOpen,
  Cpu,
  Loader2,
  MessageSquare,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
} from "lucide-react";

import { DifficultySlider10 } from "@/components/flashback/DifficultySlider10";
import { RichMarkdownMath } from "@/components/flashback/RichMarkdownMath";
import {
  ensureBookTutorOpener,
  getBookTutorThread,
  resetBookTutorThread,
  streamBookTutorMessage,
  updateBookTutorSettings,
  type BookSheetDetail,
  type BookTutorMessage,
  type BookTutorPersona,
  type BookTutorSocratesProgress,
  type BookTutorThread,
} from "@/lib/books-api";
import {
  BOOK_TUTOR_PERSONAS,
  formatBookTutorModelLabel,
} from "@/lib/books-tutors-helpers";
import { OFFLINE_DISABLED_REASON } from "@/lib/offline-mode";

import styles from "./book-sheets-tutors-tab.module.css";

export interface BookTutorsTabProps {
  sheet: BookSheetDetail;
  offline: boolean;
  onOpenSummary: () => void;
  onThreadUpdated: (persona: BookTutorPersona, thread: BookTutorThread) => void;
}

function computeLocalSocratesProgress(
  messages: readonly BookTutorMessage[],
): BookTutorSocratesProgress {
  const userTurns = messages.filter((m) => m.role === "user").length;
  const assistantTurns = messages.filter((m) => m.role === "assistant").length;
  const currentTurn = Math.min(4, userTurns + 1);
  const stageLabels: Record<number, string> = {
    1: "L'énigme",
    2: "Le déclic",
    3: "L'indice",
    4: "Pont vers le livre",
  };
  return {
    current_turn: currentTurn,
    max_turns: 4,
    stage_label: stageLabels[currentTurn] ?? "Pont vers le livre",
    bridge_ready: userTurns >= 3 && assistantTurns >= 4,
  };
}

export function BookTutorsTab({
  sheet,
  offline,
  onOpenSummary,
  onThreadUpdated,
}: BookTutorsTabProps) {
  const [persona, setPersona] = useState<BookTutorPersona>("socrates");
  const initialCached = sheet.tutor_chats?.[persona];
  const [messages, setMessages] = useState<BookTutorMessage[]>(() =>
    initialCached?.messages ? [...initialCached.messages] : [],
  );
  const [allowOffBook, setAllowOffBook] = useState<boolean>(
    () => Boolean(initialCached?.allow_off_book ?? false),
  );
  const [difficultyLevel, setDifficultyLevel] = useState<number>(
    () => initialCached?.difficulty_level ?? 5,
  );
  const [socratesProgress, setSocratesProgress] = useState<BookTutorSocratesProgress | null>(
    () =>
      persona === "socrates" && initialCached?.messages
        ? computeLocalSocratesProgress(initialCached.messages)
        : null,
  );
  const [hydrating, setHydrating] = useState(!offline);
  const [opening, setOpening] = useState(false);
  const [sending, setSending] = useState(false);
  const [streamingText, setStreamingText] = useState("");
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetting, setResetting] = useState(false);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const pinnedBottomRef = useRef(true);
  const abortRef = useRef<AbortController | null>(null);

  const activeMeta =
    BOOK_TUTOR_PERSONAS.find((p) => p.id === persona) ?? BOOK_TUTOR_PERSONAS[0];

  const selectPersona = (nextPersona: BookTutorPersona) => {
    if (nextPersona === persona) return;
    abortRef.current?.abort();
    abortRef.current = null;
    setPersona(nextPersona);
    setSending(false);
    setStreamingText("");
    setError(null);
    setConfirmReset(false);
    setOpening(false);
    setHydrating(!offline);

    const cached = sheet.tutor_chats?.[nextPersona];
    if (cached) {
      const cachedMsgs = cached.messages ?? [];
      setMessages(cachedMsgs);
      setAllowOffBook(Boolean(cached.allow_off_book));
      setDifficultyLevel(cached.difficulty_level ?? 5);
      setSocratesProgress(
        nextPersona === "socrates" ? computeLocalSocratesProgress(cachedMsgs) : null,
      );
    } else {
      setMessages([]);
      setAllowOffBook(false);
      setDifficultyLevel(5);
      setSocratesProgress(null);
    }
  };

  // Hydratation serveur + amorce automatique si le fil est vide (en ligne)
  useEffect(() => {
    if (offline) return;
    let cancelled = false;
    const cached = sheet.tutor_chats?.[persona];

    void (async () => {
      try {
        const thread = await getBookTutorThread(sheet.id, persona);
        if (cancelled) return;
        const loadedMsgs = thread.messages ?? [];
        setMessages(loadedMsgs);
        setAllowOffBook(Boolean(thread.allow_off_book));
        setDifficultyLevel(thread.difficulty_level ?? 5);
        setSocratesProgress(thread.socrates_progress ?? null);
        onThreadUpdated(persona, thread);
        setHydrating(false);

        if (loadedMsgs.length === 0) {
          setOpening(true);
          try {
            const openerRes = await ensureBookTutorOpener(
              sheet.id,
              persona,
              thread.difficulty_level ?? 5,
            );
            if (cancelled) return;
            const withOpener = [openerRes.message];
            const nextProgress =
              openerRes.socrates_progress ??
              (persona === "socrates" ? computeLocalSocratesProgress(withOpener) : null);
            setMessages(withOpener);
            setSocratesProgress(nextProgress);
            onThreadUpdated(persona, {
              persona,
              allow_off_book: Boolean(thread.allow_off_book),
              difficulty_level: thread.difficulty_level ?? 5,
              messages: withOpener,
              socrates_progress: nextProgress,
              updated_at: new Date().toISOString(),
            });
          } catch (err) {
            if (!cancelled) {
              setError(
                err instanceof Error ? err.message : "Impossible de préparer l'amorce du tuteur.",
              );
            }
          } finally {
            if (!cancelled) setOpening(false);
          }
        }
      } catch (err) {
        if (!cancelled) {
          setHydrating(false);
          if (!cached) {
            setError(err instanceof Error ? err.message : "Impossible de charger le tuteur.");
          }
        }
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sheet.id, persona, offline]);

  // Annulation propre à l'unmount
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  // Scroll auto vers le bas
  useEffect(() => {
    if (pinnedBottomRef.current && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, streamingText]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    pinnedBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
  };

  const sendQuestion = useCallback(
    async (questionText: string) => {
      const trimmed = questionText.trim();
      if (!trimmed || sending || opening || offline) return;

      const optimisticUser: BookTutorMessage = {
        id: `pending-${Date.now()}`,
        role: "user",
        content_markdown: trimmed,
        quick_replies: [],
        created_at: new Date().toISOString(),
      };

      const prevMessages = messages;
      setMessages([...prevMessages, optimisticUser]);
      setDraft("");
      setError(null);
      setSending(true);
      setStreamingText("");
      pinnedBottomRef.current = true;

      const controller = new AbortController();
      abortRef.current = controller;

      let accText = "";
      try {
        await streamBookTutorMessage(
          sheet.id,
          persona,
          { question: trimmed, difficulty_level: difficultyLevel },
          (ev) => {
            if (ev.event === "delta") {
              accText += ev.data.text;
              setStreamingText(accText);
            } else if (ev.event === "done") {
              const finalMessages = [
                ...prevMessages,
                ev.data.user_message,
                ev.data.assistant_message,
              ];
              setMessages(finalMessages);
              setStreamingText("");
              const nextProg =
                ev.data.socrates_progress ??
                (persona === "socrates" ? computeLocalSocratesProgress(finalMessages) : null);
              setSocratesProgress(nextProg);
              onThreadUpdated(persona, {
                persona,
                allow_off_book: allowOffBook,
                difficulty_level: difficultyLevel,
                messages: finalMessages,
                socrates_progress: nextProg,
                updated_at: new Date().toISOString(),
              });
            } else if (ev.event === "error") {
              setError(ev.data.detail ?? "Erreur lors de la réponse du tuteur.");
            }
          },
          controller.signal,
        );
      } catch (err) {
        if ((err as Error)?.name !== "AbortError") {
          setMessages(prevMessages);
          setStreamingText("");
          setError(err instanceof Error ? err.message : "Erreur de communication avec le tuteur.");
        }
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
        setSending(false);
      }
    },
    [
      messages,
      sending,
      opening,
      offline,
      sheet.id,
      persona,
      difficultyLevel,
      allowOffBook,
      onThreadUpdated,
    ],
  );

  const handleToggleOffBook = async (checked: boolean) => {
    setAllowOffBook(checked);
    if (offline) return;
    try {
      const updated = await updateBookTutorSettings(sheet.id, persona, {
        allow_off_book: checked,
      });
      onThreadUpdated(persona, updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible de mettre à jour ce réglage.");
    }
  };

  const handleDifficultyChange = (next: number) => {
    setDifficultyLevel(next);
    if (offline) return;
    void updateBookTutorSettings(sheet.id, persona, { difficulty_level: next })
      .then((updated) => onThreadUpdated(persona, updated))
      .catch(() => {
        // Non bloquant : la valeur sera de toute façon transmise au prochain tour
      });
  };

  const handleConfirmReset = async () => {
    if (resetting) return;
    setResetting(true);
    setError(null);
    try {
      const updated = await resetBookTutorThread(sheet.id, persona);
      setMessages([]);
      setStreamingText("");
      setSocratesProgress(null);
      setConfirmReset(false);
      onThreadUpdated(persona, updated);

      if (!offline) {
        setOpening(true);
        try {
          const openerRes = await ensureBookTutorOpener(sheet.id, persona, difficultyLevel);
          const withOpener = [openerRes.message];
          const nextProgress =
            openerRes.socrates_progress ??
            (persona === "socrates" ? computeLocalSocratesProgress(withOpener) : null);
          setMessages(withOpener);
          setSocratesProgress(nextProgress);
          onThreadUpdated(persona, {
            persona,
            allow_off_book: allowOffBook,
            difficulty_level: difficultyLevel,
            messages: withOpener,
            socrates_progress: nextProgress,
            updated_at: new Date().toISOString(),
          });
        } finally {
          setOpening(false);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible de réinitialiser le fil.");
    } finally {
      setResetting(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendQuestion(draft);
  };

  const showQuickRepliesOnFirst =
    messages.length === 1 &&
    messages[0]?.role === "assistant" &&
    (messages[0]?.quick_replies?.length ?? 0) > 0;

  return (
    <section className={styles.root} aria-label="Tuteurs IA du livre">
      <div className={styles.topBar}>
        <div className={styles.personaTabs} role="tablist" aria-label="Choix du Tuteur IA">
          {BOOK_TUTOR_PERSONAS.map((p) => (
            <button
              key={p.id}
              type="button"
              role="tab"
              aria-selected={persona === p.id}
              className={`${styles.personaTab} ${persona === p.id ? styles.personaTabActive : ""}`}
              onClick={() => selectPersona(p.id)}
              title={p.desc}
            >
              <MessageSquare size={14} strokeWidth={1.8} />
              {p.label}
            </button>
          ))}
        </div>

        <div className={styles.controlsRow}>
          <DifficultySlider10
            id={`book-tutor-diff-${sheet.id}`}
            value={difficultyLevel}
            onChange={handleDifficultyChange}
            compact
            disabled={offline}
            label="Niveau"
          />

          <label className={styles.toggleLabel}>
            <input
              type="checkbox"
              checked={allowOffBook}
              disabled={offline}
              onChange={(e) => void handleToggleOffBook(e.target.checked)}
            />
            Compléments hors-fiche (badgés)
          </label>

          {messages.length > 0 &&
            (confirmReset ? (
              <span className={styles.resetConfirmStrip} role="alert">
                <span>Effacer ce fil ?</span>
                <button
                  type="button"
                  className={styles.dangerSmallBtn}
                  disabled={resetting}
                  onClick={() => void handleConfirmReset()}
                >
                  {resetting ? "Effacement…" : "Confirmer"}
                </button>
                <button
                  type="button"
                  className={styles.resetBtn}
                  disabled={resetting}
                  onClick={() => setConfirmReset(false)}
                >
                  Annuler
                </button>
              </span>
            ) : (
              <button
                type="button"
                className={styles.resetBtn}
                onClick={() => setConfirmReset(true)}
                title={`Réinitialiser la conversation avec ${activeMeta.label}`}
              >
                <RotateCcw size={13} strokeWidth={1.85} />
                Réinitialiser
              </button>
            ))}
        </div>
      </div>

      <div className={styles.metaBar}>
        <p className={styles.metaText}>
          <ShieldCheck size={15} strokeWidth={1.8} />
          <strong>{activeMeta.label}</strong> — {activeMeta.desc} · Connaissance complète de «{" "}
          {sheet.title} » (fiche, notes et sources).
        </p>

        {persona === "socrates" && socratesProgress && (
          <div
            className={styles.socratesPill}
            role="status"
            aria-label={`Étape ${socratesProgress.current_turn} sur ${socratesProgress.max_turns} : ${socratesProgress.stage_label}`}
          >
            <Sparkles size={13} strokeWidth={2} />
            <span>
              Étape {socratesProgress.current_turn}/{socratesProgress.max_turns} ·{" "}
              {socratesProgress.stage_label}
            </span>
            <span className={styles.socratesDots} aria-hidden="true">
              {Array.from({ length: socratesProgress.max_turns }).map((_, idx) => (
                <span
                  key={idx}
                  className={`${styles.socratesDot} ${
                    idx < socratesProgress.current_turn ? styles.socratesDotActive : ""
                  }`}
                />
              ))}
            </span>
          </div>
        )}
      </div>

      {error && (
        <div className={styles.errorBanner} role="alert">
          <span>
            <AlertCircle size={14} style={{ verticalAlign: "middle", marginRight: 6 }} />
            {error}
          </span>
          <button type="button" className={styles.resetBtn} onClick={() => setError(null)}>
            Fermer
          </button>
        </div>
      )}

      <div ref={scrollRef} className={styles.messagesBox} onScroll={handleScroll}>
        {hydrating && messages.length === 0 && !opening && (
          <div className={styles.statusNotice}>
            <Loader2 size={15} className="animate-spin" />
            <span>Chargement de la discussion avec {activeMeta.label}…</span>
          </div>
        )}

        {opening && messages.length === 0 && (
          <div className={styles.statusNotice} role="status" aria-live="polite">
            <Sparkles size={15} />
            <span>{activeMeta.openingHint}</span>
          </div>
        )}

        {!hydrating && !opening && messages.length === 0 && (
          <div className={styles.statusNotice}>
            <span>
              {offline
                ? "Mode hors-ligne actif : aucune discussion enregistrée avec ce tuteur pour le moment."
                : `Pose ta première question à ${activeMeta.label} sur « ${sheet.title} ».`}
            </span>
          </div>
        )}

        {messages.map((msg, idx) => {
          const isUser = msg.role === "user";
          const modelLabel = !isUser ? formatBookTutorModelLabel(msg.model_id) : null;
          return (
            <div
              key={msg.id}
              className={`${styles.messageRow} ${
                isUser ? styles.messageRowUser : styles.messageRowAssistant
              }`}
            >
              <div
                className={`${styles.bubble} ${
                  isUser ? styles.bubbleUser : styles.bubbleAssistant
                }`}
              >
                {isUser ? (
                  <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{msg.content_markdown}</p>
                ) : (
                  <RichMarkdownMath markdown={msg.content_markdown} compact />
                )}
              </div>

              {!isUser && (
                <div className={styles.bubbleMeta}>
                  {modelLabel && (
                    <span>
                      <Cpu size={11} style={{ verticalAlign: "middle", marginRight: 3 }} />
                      {modelLabel}
                    </span>
                  )}
                  {msg.is_absent_from_book && (
                    <span className={styles.badgeWarning}>Absent de la fiche</span>
                  )}
                  {msg.includes_off_book_supplement && (
                    <span className={styles.badgeInfo}>Inclut un complément hors-fiche</span>
                  )}
                </div>
              )}

              {idx === 0 && showQuickRepliesOnFirst && (
                <div className={styles.quickRepliesRow}>
                  {msg.quick_replies.map((qr) => (
                    <button
                      key={qr}
                      type="button"
                      className={styles.quickReplyBtn}
                      disabled={sending || opening || offline}
                      title={offline ? OFFLINE_DISABLED_REASON : undefined}
                      onClick={() => void sendQuestion(qr)}
                    >
                      {qr}
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })}

        {sending && (
          <div className={`${styles.messageRow} ${styles.messageRowAssistant}`}>
            <div className={`${styles.bubble} ${styles.bubbleAssistant}`}>
              {streamingText ? (
                <RichMarkdownMath markdown={streamingText} compact />
              ) : (
                <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                  <Loader2 size={14} className="animate-spin" />
                  {activeMeta.label} réfléchit…
                </span>
              )}
            </div>
          </div>
        )}

        {persona === "socrates" && socratesProgress?.bridge_ready && !sending && (
          <div className={styles.bridgeCard}>
            <p className={styles.bridgeTitle}>
              <Sparkles size={15} />
              Déclic validé ! Et maintenant ?
            </p>
            <div className={styles.bridgeActions}>
              <button
                type="button"
                className={styles.bridgeBtnPrimary}
                onClick={onOpenSummary}
              >
                <BookOpen size={14} />
                Voir le résumé du livre
              </button>
              <button
                type="button"
                className={styles.bridgeBtnSecondary}
                onClick={() => selectPersona("professor")}
              >
                Continuer avec Le Professeur
              </button>
              <button
                type="button"
                className={styles.bridgeBtnSecondary}
                disabled={offline || resetting}
                onClick={() => void handleConfirmReset()}
              >
                Nouvelle énigme
              </button>
            </div>
          </div>
        )}
      </div>

      <form className={styles.composer} onSubmit={handleSubmit}>
        <textarea
          className={styles.input}
          rows={1}
          value={draft}
          disabled={offline || sending || opening}
          placeholder={
            offline
              ? "Mode hors-ligne : consultation uniquement"
              : `Écris à ${activeMeta.label} à propos de « ${sheet.title} »…`
          }
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void sendQuestion(draft);
            }
          }}
        />
        <button
          type="submit"
          className={styles.sendBtn}
          disabled={offline || sending || opening || !draft.trim()}
          title={offline ? OFFLINE_DISABLED_REASON : "Envoyer"}
        >
          {sending ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
          Envoyer
        </button>
      </form>
    </section>
  );
}
