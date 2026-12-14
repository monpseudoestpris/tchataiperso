"use client";

import {
  ArrowUp,
  Bell,
  BookOpen,
  Check,
  Layers,
  LoaderCircle,
  MessageSquareText,
  Plus,
  Rocket,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  TrendingUp,
  Volume2,
  Webhook,
  X,
} from "lucide-react";
import { isValidElement, useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import {
  markdownRehypePlugins,
  markdownRemarkPlugins,
  normalizeMathMarkdown,
} from "@/components/chat-attachment-analysis";
import { ChatInteractiveBlock, interactiveKindFromClass } from "@/components/chat-interactive-block";
import { ChatDiagramBlock, extractDiagramFromPreChildren } from "@/components/diagrams/ChatDiagramBlock";
import {
  ensureVisualDocFromFinanceReport,
  errorMessage,
  fetchQuarterlyReports,
  listVisualDocs,
  type Message,
  type QuarterlyReport,
  type VisualDocSummary,
} from "@/lib/api";
import {
  parseClairStudioHref,
  type ChatToolAction,
} from "@/lib/chat-studio-dispatcher";
import {
  deleteJarvisNote,
  deleteJarvisWebhook,
  dismissJarvisReminder,
  upsertJarvisWebhook,
  type JarvisBackgroundTaskItem,
  type JarvisUserState,
} from "@/lib/jarvis-stream";
import {
  linkifyPageCitations,
  parsePageCitationHref,
  prepareStreamingVisualMarkdown,
} from "@/lib/visual-doc-markdown";
import styles from "./voice-fullscreen-modal.module.css";

function stripThinkBlock(text: string): string {
  if (!text) return "";
  return text.replace(/^<think>[\s\S]*?<\/think>\s*/, "");
}

export type JarvisDrawerTab = "context" | "transcript" | "actions" | "docs";

export interface JarvisHudDrawerProps {
  isOpen: boolean;
  activeTab: JarvisDrawerTab;
  onSelectTab: (tab: JarvisDrawerTab) => void;
  onClose: () => void;
  messages: Message[];
  liveSpokenText: string;
  hudMarkdown: string;
  localError?: string;
  isTurnRunning: boolean;
  activeVisualDocs: VisualDocSummary[];
  jarvisState: JarvisUserState | null;
  onRefreshJarvisState: () => Promise<void>;
  onInspectTaskInHud: (task: JarvisBackgroundTaskItem) => void;
  onOpenFinanceLink?: (symbol?: string, tab?: "screener" | null) => void;
  onTriggerToolAction?: (action: ChatToolAction) => void;
  onAttachVisualDoc: (doc: VisualDocSummary) => Promise<void>;
  onDetachVisualDoc: (docId: string) => Promise<void>;
  onSubmitText: (text: string) => Promise<void>;
  onReplayMessage: (msg: Message) => void;
  onOpenLightbox: (item: { src: string; title: string }) => void;
  onError: (msg: string) => void;
}

export function JarvisHudDrawer({
  isOpen,
  activeTab,
  onSelectTab,
  onClose,
  messages,
  liveSpokenText,
  hudMarkdown,
  localError,
  isTurnRunning,
  activeVisualDocs,
  jarvisState,
  onRefreshJarvisState,
  onInspectTaskInHud,
  onOpenFinanceLink,
  onTriggerToolAction,
  onAttachVisualDoc,
  onDetachVisualDoc,
  onSubmitText,
  onReplayMessage,
  onOpenLightbox,
  onError,
}: JarvisHudDrawerProps) {
  const [draft, setDraft] = useState("");
  const [availableVisualDocs, setAvailableVisualDocs] = useState<VisualDocSummary[]>([]);
  const [availableReports, setAvailableReports] = useState<QuarterlyReport[]>([]);
  const [docsLoaded, setDocsLoaded] = useState(false);
  const [attachingId, setAttachingId] = useState<string | null>(null);

  const [whSlug, setWhSlug] = useState("");
  const [whLabel, setWhLabel] = useState("");
  const [whUrl, setWhUrl] = useState("");
  const [savingWh, setSavingWh] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const pinnedToBottomRef = useRef(true);

  useEffect(() => {
    if (!isOpen || activeTab !== "docs" || docsLoaded) return;
    let cancelled = false;
    void Promise.all([
      listVisualDocs().catch(() => [] as VisualDocSummary[]),
      fetchQuarterlyReports().catch(() => [] as QuarterlyReport[]),
    ]).then(([vdocs, reports]) => {
      if (cancelled) return;
      setAvailableVisualDocs(vdocs);
      setAvailableReports(reports);
      setDocsLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, [isOpen, activeTab, docsLoaded]);

  const loadingDocs = isOpen && activeTab === "docs" && !docsLoaded;

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !pinnedToBottomRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [messages, liveSpokenText, hudMarkdown, activeTab, isOpen]);

  if (!isOpen) return null;

  const attachedIds = new Set(activeVisualDocs.map((d) => d.id));
  const runningTasksCount =
    jarvisState?.tasks.filter((t) => t.status === "running").length ?? 0;
  const dueRemindersCount = jarvisState?.due_reminders.length ?? 0;
  const actionsBadgeCount = runningTasksCount + dueRemindersCount;

  function handleScroll() {
    const el = scrollRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    pinnedToBottomRef.current = distance < 48;
  }

  async function handleFormSubmit(ev: FormEvent) {
    ev.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || isTurnRunning) return;
    setDraft("");
    pinnedToBottomRef.current = true;
    await onSubmitText(trimmed);
  }

  function handleKeyDown(ev: KeyboardEvent<HTMLTextAreaElement>) {
    if (ev.key === "Enter" && !ev.shiftKey) {
      ev.preventDefault();
      void handleFormSubmit(ev as unknown as FormEvent);
    }
  }

  async function handleAttachReport(report: QuarterlyReport) {
    setAttachingId(report.id);
    try {
      const vdoc = await ensureVisualDocFromFinanceReport(report.id);
      await onAttachVisualDoc(vdoc);
    } catch (err) {
      onError(errorMessage(err));
    } finally {
      setAttachingId(null);
    }
  }

  async function handleAddWebhook(ev: FormEvent) {
    ev.preventDefault();
    if (!whSlug.trim() || !whUrl.trim() || savingWh) return;
    setSavingWh(true);
    try {
      await upsertJarvisWebhook({
        slug: whSlug.trim().toLowerCase(),
        label: whLabel.trim() || whSlug.trim(),
        target_url: whUrl.trim(),
        http_method: "POST",
      });
      setWhSlug("");
      setWhLabel("");
      setWhUrl("");
      await onRefreshJarvisState();
    } catch (err) {
      onError(errorMessage(err));
    } finally {
      setSavingWh(false);
    }
  }

  function renderRichMarkdown(raw: string, streaming: boolean) {
    const prepared = prepareStreamingVisualMarkdown(stripThinkBlock(raw), streaming);
    const normalized = normalizeMathMarkdown(prepared);
    const md = activeVisualDocs.length > 0 ? linkifyPageCitations(normalized, activeVisualDocs) : normalized;
    return (
      <ReactMarkdown
        remarkPlugins={markdownRemarkPlugins}
        rehypePlugins={markdownRehypePlugins}
        components={{
          a: ({ href, children }) => {
            const citation = parsePageCitationHref(href);
            if (citation) {
              const doc =
                activeVisualDocs.find((d) => d.slug === citation.slug) ?? activeVisualDocs[0];
              return (
                <button
                  type="button"
                  className={styles.citationPill}
                  onClick={() =>
                    onOpenLightbox({
                      src: `/api/docs/${citation.slug}/page_${citation.page}.webp`,
                      title: `${doc?.title || "Document"} — Page ${citation.page}`,
                    })
                  }
                >
                  {children}
                </button>
              );
            }
            if (href?.startsWith("clair-finance://ticker/")) {
              let rawTicker = "";
              try {
                rawTicker = decodeURIComponent(href.slice("clair-finance://ticker/".length)).trim();
              } catch {
                rawTicker = href.slice("clair-finance://ticker/".length).trim();
              }
              if (/^[A-Za-z0-9._^-]{1,32}$/.test(rawTicker) && onOpenFinanceLink) {
                return (
                  <button
                    type="button"
                    className={styles.financeHudPill}
                    title={`Ouvrir la fiche boursière complète de ${rawTicker}`}
                    onClick={() => onOpenFinanceLink(rawTicker, null)}
                  >
                    <TrendingUp size={11} />
                    <span>{children}</span>
                  </button>
                );
              }
            }
            if (href === "clair-finance://screener" && onOpenFinanceLink) {
              return (
                <button
                  type="button"
                  className={styles.financeHudPill}
                  title="Ouvrir le Screener Boursier complet"
                  onClick={() => onOpenFinanceLink("", "screener")}
                >
                  <SlidersHorizontal size={11} />
                  <span>{children}</span>
                </button>
              );
            }
            const studioAction = parseClairStudioHref(href);
            if (studioAction && onTriggerToolAction) {
              return (
                <button
                  type="button"
                  className={styles.financeHudPill}
                  onClick={() => onTriggerToolAction(studioAction)}
                >
                  <Layers size={11} />
                  <span>{children}</span>
                </button>
              );
            }
            const safeHref =
              typeof href === "string" && /^(https?:\/\/|\/)/i.test(href) ? href : undefined;
            if (!safeHref) return <span>{children}</span>;
            return (
              <a href={safeHref} target="_blank" rel="noopener noreferrer">
                {children}
              </a>
            );
          },
          img: ({ src, alt }) => {
            const strSrc = typeof src === "string" ? src : "";
            if (!strSrc) return null;
            return (
              <img
                src={strSrc}
                alt={alt || "Illustration"}
                onClick={() => onOpenLightbox({ src: strSrc, title: alt || "Schéma" })}
              />
            );
          },
          pre: ({ children }) => {
            const child = Array.isArray(children) ? children[0] : children;
            const props = (isValidElement(child) ? child.props : {}) as { className?: string; children?: ReactNode };
            const interactive = interactiveKindFromClass(props.className);
            if (interactive) {
              return (
                <ChatInteractiveBlock
                  kind={interactive}
                  source={String(props.children ?? "")}
                  streaming={streaming}
                />
              );
            }
            const diagram = extractDiagramFromPreChildren(children);
            if (diagram) {
              return (
                <ChatDiagramBlock
                  kind={diagram.kind}
                  source={diagram.source}
                  streaming={streaming}
                  compact
                />
              );
            }
            return <pre>{children}</pre>;
          },
        }}
      >
        {md}
      </ReactMarkdown>
    );
  }

  return (
    <aside className={styles.drawer} aria-label="Panneau contextuel Jarvis">
      <div className={styles.drawerHeader}>
        <div className={styles.drawerTabs} role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "context"}
            className={`${styles.drawerTab} ${activeTab === "context" ? styles.drawerTabActive : ""}`}
            onClick={() => onSelectTab("context")}
          >
            <Sparkles size={14} />
            <span>HUD</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "transcript"}
            className={`${styles.drawerTab} ${activeTab === "transcript" ? styles.drawerTabActive : ""}`}
            onClick={() => onSelectTab("transcript")}
          >
            <MessageSquareText size={14} />
            <span>Fil ({messages.length})</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "actions"}
            className={`${styles.drawerTab} ${activeTab === "actions" ? styles.drawerTabActive : ""}`}
            onClick={() => onSelectTab("actions")}
          >
            <Rocket size={14} />
            <span>Actions{actionsBadgeCount > 0 ? ` (${actionsBadgeCount})` : ""}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "docs"}
            className={`${styles.drawerTab} ${activeTab === "docs" ? styles.drawerTabActive : ""}`}
            onClick={() => onSelectTab("docs")}
          >
            <BookOpen size={14} />
            <span>Docs ({activeVisualDocs.length})</span>
          </button>
        </div>
        <button
          type="button"
          className={styles.iconBtn}
          onClick={onClose}
          aria-label="Fermer le panneau latéral"
          title="Fermer le panneau"
        >
          <X size={16} />
        </button>
      </div>

      <div className={styles.drawerBody} ref={scrollRef} onScroll={handleScroll}>
        {localError && (
          <div className={styles.errorBanner} role="alert" style={{ marginBottom: 12 }}>
            <span>{localError}</span>
          </div>
        )}
        {activeTab === "context" && (
          <div className={styles.contextView}>
            {hudMarkdown.trim() ? (
              <div className={styles.markdownProse}>{renderRichMarkdown(hudMarkdown, isTurnRunning)}</div>
            ) : activeVisualDocs.length > 0 ? (
              <div className={styles.emptyPanelState}>
                <BookOpen size={22} />
                <strong>{activeVisualDocs.length} document(s) illustré(s) actif(s)</strong>
                <p>
                  Interroge Jarvis à l&apos;oral sur « {activeVisualDocs[0].title} » : les schémas et
                  pages citées s&apos;afficheront ici automatiquement.
                </p>
              </div>
            ) : (
              <div className={styles.emptyPanelState}>
                <Sparkles size={22} />
                <strong>Panneau visuel en veille</strong>
                <p>
                  Demande un filtrage Screener boursier, une comparaison chiffrée, du code ou une
                  recherche web : Jarvis te résume l&apos;essentiel à l&apos;oral et affiche le
                  tableau complet ici.
                </p>
              </div>
            )}
          </div>
        )}

        {activeTab === "transcript" && (
          <div className={styles.transcriptList}>
            {messages.length === 0 && !liveSpokenText ? (
              <div className={styles.emptyPanelState}>
                <MessageSquareText size={22} />
                <strong>Aucun échange pour l&apos;instant</strong>
                <p>Parle directement ou saisis un message ci-dessous pour démarrer.</p>
              </div>
            ) : (
              <>
                {messages.map((msg) =>
                  msg.role === "user" ? (
                    <div key={msg.id} className={styles.msgUser}>
                      {msg.content}
                    </div>
                  ) : (
                    <article key={msg.id} className={styles.msgAssistant}>
                      <div className={styles.msgAssistantMeta}>
                        <span>Jarvis</span>
                        <button
                          type="button"
                          className={styles.replayBtn}
                          onClick={() => onReplayMessage(msg)}
                          title="Réécouter ce message"
                        >
                          <Volume2 size={12} />
                          <span>Réécouter</span>
                        </button>
                      </div>
                      <div className={styles.markdownProse}>
                        {renderRichMarkdown(msg.content, false)}
                      </div>
                    </article>
                  ),
                )}
                {(liveSpokenText || isTurnRunning) && (
                  <article className={`${styles.msgAssistant} ${styles.msgStreaming}`}>
                    <div className={styles.msgAssistantMeta}>
                      <span>{liveSpokenText ? "Jarvis · en direct…" : "Jarvis · réfléchit…"}</span>
                    </div>
                    {liveSpokenText ? (
                      <div className={styles.markdownProse}>
                        {renderRichMarkdown(liveSpokenText, true)}
                      </div>
                    ) : (
                      <div className={styles.mutedHint}>Génération et synthèse vocale en cours…</div>
                    )}
                  </article>
                )}
              </>
            )}
          </div>
        )}

        {activeTab === "actions" && (
          <div className={styles.docsPanel}>
            <div className={styles.docsGroup}>
              <div className={styles.docsGroupLabel}>
                Missions Hermes en arrière-plan ({jarvisState?.tasks.length ?? 0})
              </div>
              {!jarvisState || jarvisState.tasks.length === 0 ? (
                <p className={styles.mutedHint}>
                  Confie à l&apos;oral une recherche longue à Hermes : elle tournera ici sans bloquer la voix.
                </p>
              ) : (
                jarvisState.tasks.map((task) => (
                  <div key={task.id} className={styles.docRowActive}>
                    <div className={styles.docRowInfo}>
                      <strong>{task.title}</strong>
                      <small>
                        {task.status === "running"
                          ? `En cours · ${task.step_title}`
                          : task.status === "completed"
                            ? "Terminée"
                            : `Échec · ${task.error_message}`}
                      </small>
                    </div>
                    {task.status === "running" ? (
                      <LoaderCircle size={15} className="spin" />
                    ) : task.result_markdown ? (
                      <button
                        type="button"
                        className={styles.smallGhostBtn}
                        onClick={() => onInspectTaskInHud(task)}
                      >
                        Voir HUD
                      </button>
                    ) : null}
                  </div>
                ))
              )}
            </div>

            <div className={styles.docsGroup}>
              <div className={styles.docsGroupLabel}>
                <Bell size={12} style={{ display: "inline", marginRight: 5 }} />
                Rappels ({jarvisState?.active_reminders.length ?? 0})
              </div>
              {!jarvisState || jarvisState.active_reminders.length === 0 ? (
                <p className={styles.mutedHint}>
                  Dis par exemple « Rappelle-moi dans 15 minutes de vérifier la clôture US ».
                </p>
              ) : (
                jarvisState.active_reminders.map((rem) => (
                  <div key={rem.id} className={styles.docRowActive}>
                    <div className={styles.docRowInfo}>
                      <strong>{rem.title}</strong>
                      <small>
                        {rem.is_due ? "ÉCHU · " : ""}
                        {new Date(rem.due_at).toLocaleString("fr-FR", {
                          hour: "2-digit",
                          minute: "2-digit",
                          day: "2-digit",
                          month: "2-digit",
                        })}
                      </small>
                    </div>
                    <button
                      type="button"
                      className={styles.smallGhostBtn}
                      onClick={() => {
                        void dismissJarvisReminder(rem.id)
                          .then(() => onRefreshJarvisState())
                          .catch((err: unknown) => onError(errorMessage(err)));
                      }}
                    >
                      Acquitter
                    </button>
                  </div>
                ))
              )}
            </div>

            <div className={styles.docsGroup}>
              <div className={styles.docsGroupLabel}>
                Notes rapides ({jarvisState?.notes.length ?? 0})
              </div>
              {!jarvisState || jarvisState.notes.length === 0 ? (
                <p className={styles.mutedHint}>
                  Dis « Prends en note… » pour épingler instantanément une idée.
                </p>
              ) : (
                jarvisState.notes.map((note) => (
                  <div key={note.id} className={styles.docRowActive}>
                    <div className={styles.docRowInfo}>
                      <strong>{note.title}</strong>
                      <small>{note.content}</small>
                    </div>
                    <button
                      type="button"
                      className={styles.iconBtn}
                      title="Supprimer cette note"
                      aria-label={`Supprimer la note ${note.title}`}
                      onClick={() => {
                        void deleteJarvisNote(note.id)
                          .then(() => onRefreshJarvisState())
                          .catch((err: unknown) => onError(errorMessage(err)));
                      }}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))
              )}
            </div>

            <div className={styles.docsGroup}>
              <div className={styles.docsGroupLabel}>
                <Webhook size={12} style={{ display: "inline", marginRight: 5 }} />
                Webhooks nommés ({jarvisState?.webhooks.length ?? 0})
              </div>
              {jarvisState?.webhooks.map((wh) => (
                <div key={wh.id} className={styles.docRowActive}>
                  <div className={styles.docRowInfo}>
                    <strong>
                      {wh.label} <code>({wh.slug})</code>
                    </strong>
                    <small>{wh.target_url}</small>
                  </div>
                  <button
                    type="button"
                    className={styles.iconBtn}
                    title="Supprimer ce webhook"
                    aria-label={`Supprimer le webhook ${wh.slug}`}
                    onClick={() => {
                      void deleteJarvisWebhook(wh.id)
                        .then(() => onRefreshJarvisState())
                        .catch((err: unknown) => onError(errorMessage(err)));
                    }}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
              <form className={styles.webhookForm} onSubmit={(e) => void handleAddWebhook(e)}>
                <input
                  type="text"
                  className={styles.drawerInput}
                  placeholder="slug (ex. lumiere-bureau)"
                  value={whSlug}
                  onChange={(e) => setWhSlug(e.target.value)}
                />
                <input
                  type="text"
                  className={styles.drawerInput}
                  placeholder="Libellé (optionnel)"
                  value={whLabel}
                  onChange={(e) => setWhLabel(e.target.value)}
                />
                <div className={styles.webhookUrlRow}>
                  <input
                    type="url"
                    className={styles.drawerInput}
                    placeholder="https://..."
                    value={whUrl}
                    onChange={(e) => setWhUrl(e.target.value)}
                  />
                  <button
                    type="submit"
                    className={styles.smallGhostBtn}
                    disabled={!whSlug.trim() || !whUrl.trim() || savingWh}
                    title="Enregistrer le webhook"
                  >
                    <Plus size={14} />
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {activeTab === "docs" && (
          <div className={styles.docsPanel}>
            {activeVisualDocs.length > 0 && (
              <div className={styles.docsGroup}>
                <div className={styles.docsGroupLabel}>Attachés à cette conversation</div>
                {activeVisualDocs.map((doc) => (
                  <div key={doc.id} className={styles.docRowActive}>
                    <div className={styles.docRowInfo}>
                      <strong>{doc.title}</strong>
                      <small>{doc.page_count} pages</small>
                    </div>
                    <button
                      type="button"
                      className={styles.smallGhostBtn}
                      onClick={() => void onDetachVisualDoc(doc.id)}
                    >
                      Détacher
                    </button>
                  </div>
                ))}
              </div>
            )}

            {loadingDocs ? (
              <div className={styles.emptyPanelState}>
                <LoaderCircle size={18} className="spin" />
                <span>Chargement des bibliothèques…</span>
              </div>
            ) : (
              <>
                <div className={styles.docsGroup}>
                  <div className={styles.docsGroupLabel}>
                    Documents Illustrés ({availableVisualDocs.length})
                  </div>
                  {availableVisualDocs.length === 0 ? (
                    <p className={styles.mutedHint}>Aucun document illustré ingéré.</p>
                  ) : (
                    availableVisualDocs.map((doc) => {
                      const attached = attachedIds.has(doc.id);
                      return (
                        <button
                          key={doc.id}
                          type="button"
                          className={styles.docCandidateBtn}
                          disabled={attached}
                          onClick={() => void onAttachVisualDoc(doc)}
                        >
                          <div className={styles.docRowInfo}>
                            <strong>{doc.title}</strong>
                            <small>
                              {doc.page_count} p. · {doc.figure_count} schémas
                            </small>
                          </div>
                          {attached ? <Check size={15} /> : <BookOpen size={15} />}
                        </button>
                      );
                    })
                  )}
                </div>

                <div className={styles.docsGroup}>
                  <div className={styles.docsGroupLabel}>
                    Rapports Financiers ({availableReports.length})
                  </div>
                  {availableReports.length === 0 ? (
                    <p className={styles.mutedHint}>Aucun rapport trimestriel archivé.</p>
                  ) : (
                    availableReports.map((rep) => (
                      <button
                        key={rep.id}
                        type="button"
                        className={styles.docCandidateBtn}
                        disabled={attachingId === rep.id}
                        onClick={() => void handleAttachReport(rep)}
                      >
                        <div className={styles.docRowInfo}>
                          <strong>
                            {rep.company_name || rep.symbol}
                            {rep.period_label ? ` — ${rep.period_label}` : ""}
                          </strong>
                          <small>{rep.title}</small>
                        </div>
                        {attachingId === rep.id ? (
                          <LoaderCircle size={15} className="spin" />
                        ) : (
                          <TrendingUp size={15} />
                        )}
                      </button>
                    ))
                  )}
                </div>
              </>
            )}
          </div>
        )}
      </div>

      <form className={styles.drawerComposer} onSubmit={(e) => void handleFormSubmit(e)}>
        <textarea
          className={styles.drawerInput}
          rows={1}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Saisir une instruction écrite à Jarvis…"
          disabled={isTurnRunning}
        />
        <button
          type="submit"
          className={styles.drawerSendBtn}
          disabled={!draft.trim() || isTurnRunning}
          aria-label="Envoyer à Jarvis"
        >
          <ArrowUp size={16} />
        </button>
      </form>
    </aside>
  );
}
