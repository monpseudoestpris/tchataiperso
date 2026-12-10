"use client";

import {
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  LoaderCircle,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  SquarePlay,
  Trash2,
  Tv,
  X,
} from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import {
  backfillYoutubeChannelVideos,
  deleteYoutubeChannel,
  errorMessage,
  refreshYoutubeChannels,
  resolveYoutubeChannel,
  subscribeYoutubeChannel,
  updateYoutubeChannel,
  type SavedVideoAction,
  type SavedVideoSummary,
  type YouTubeChannelCandidate,
  type YouTubeChannelSubscription,
} from "@/lib/api";
import { BrainInlineDialog, type BrainInlineDialogSpec } from "./brain-inline-dialog";
import styles from "./video-library-modal.module.css";

type ChannelActionOption = "none" | SavedVideoAction;

const CHANNEL_ACTION_OPTIONS: Array<{ value: ChannelActionOption; label: string }> = [
  { value: "summarize", label: "Résumé structuré" },
  { value: "summarize_and_analyze", label: "Résumer & Analyser" },
  { value: "analyze", label: "Analyse approfondie" },
  { value: "key_points", label: "Points clés & Chapitres" },
  { value: "study", label: "Fiche & Quiz" },
  { value: "translate_fr", label: "Traduire en français" },
  { value: "custom", label: "Consigne personnalisée…" },
  { value: "none", label: "Transcript seul (0 token)" },
];

function formatDateShort(iso?: string): string {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleDateString("fr-FR", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  } catch {
    return "";
  }
}

function sortChannelVideos(items: SavedVideoSummary[]): SavedVideoSummary[] {
  return [...items].sort((a, b) => {
    const da = a.published_at || a.updated_at || "";
    const db = b.published_at || b.updated_at || "";
    return db.localeCompare(da);
  });
}

export function VideoChannelsBar({
  channels,
  videos,
  selectedChannelId,
  selectedVideoId,
  defaultModel,
  onSelectChannel,
  onSelectVideo,
  onChannelsUpdated,
  onVideosChanged,
  onError,
}: {
  channels: YouTubeChannelSubscription[];
  videos: SavedVideoSummary[];
  selectedChannelId: string | null;
  selectedVideoId: string | null;
  defaultModel?: string;
  onSelectChannel: (channelId: string | null) => void;
  onSelectVideo: (videoId: string) => void;
  onChannelsUpdated: (channels: YouTubeChannelSubscription[]) => void;
  onVideosChanged: (selectVideoId?: string | null) => Promise<void>;
  onError: (msg: string) => void;
}) {
  const [showAddForm, setShowAddForm] = useState(false);
  const [query, setQuery] = useState("");
  const [resolving, setResolving] = useState(false);
  const [candidates, setCandidates] = useState<YouTubeChannelCandidate[]>([]);
  const [chosenCandidate, setChosenCandidate] = useState<YouTubeChannelCandidate | null>(null);
  const [initialCount, setInitialCount] = useState<number>(1);
  const [defaultAction, setDefaultAction] = useState<ChannelActionOption>("summarize");
  const [customPrompt, setCustomPrompt] = useState("");
  const [excludeShorts, setExcludeShorts] = useState(true);
  const [subscribing, setSubscribing] = useState(false);

  const [refreshingTarget, setRefreshingTarget] = useState<string | null>(null);
  const [backfillCount, setBackfillCount] = useState<number>(5);
  const [backfillAction, setBackfillAction] = useState<"" | ChannelActionOption>("");
  const [backfilling, setBackfilling] = useState(false);
  const [confirmSpec, setConfirmSpec] = useState<BrainInlineDialogSpec | null>(null);
  const [statusMessage, setStatusMessage] = useState("");

  const [editingChannelId, setEditingChannelId] = useState<string | null>(null);
  const [editAction, setEditAction] = useState<ChannelActionOption>("summarize");
  const [editCustomPrompt, setEditCustomPrompt] = useState("");
  const [editExcludeShorts, setEditExcludeShorts] = useState(true);
  const [savingEdit, setSavingEdit] = useState(false);

  const videosByChannel = useMemo(() => {
    const map = new Map<string, SavedVideoSummary[]>();
    for (const vid of videos) {
      if (!vid.channel_id) continue;
      const list = map.get(vid.channel_id);
      if (list) {
        list.push(vid);
      } else {
        map.set(vid.channel_id, [vid]);
      }
    }
    for (const [cid, list] of map.entries()) {
      map.set(cid, sortChannelVideos(list));
    }
    return map;
  }, [videos]);

  async function handleSearchChannel(event: FormEvent) {
    event.preventDefault();
    const clean = query.trim();
    if (!clean || resolving || subscribing) return;
    setResolving(true);
    setStatusMessage("");
    onError("");
    try {
      const res = await resolveYoutubeChannel(clean);
      const found = res.candidates || [];
      setCandidates(found);
      setChosenCandidate(found.length === 1 ? found[0] : null);
    } catch (err) {
      onError(errorMessage(err));
      setCandidates([]);
      setChosenCandidate(null);
    } finally {
      setResolving(false);
    }
  }

  async function handleSubscribe() {
    const target = chosenCandidate || candidates[0];
    if (!target || subscribing) return;
    if (defaultAction === "custom" && !customPrompt.trim()) return;
    setSubscribing(true);
    setStatusMessage("");
    onError("");
    try {
      const res = await subscribeYoutubeChannel({
        channel_id: target.channel_id,
        title: target.title,
        handle: target.handle,
        url: target.url,
        thumbnail_url: target.thumbnail_url,
        initial_import_count: initialCount,
        default_action: defaultAction,
        custom_prompt: customPrompt.trim(),
        exclude_shorts: excludeShorts,
        model: defaultModel || undefined,
      });
      const updatedList = channels.some((c) => c.id === res.channel.id)
        ? channels.map((c) => (c.id === res.channel.id ? res.channel : c))
        : [...channels, res.channel].sort((a, b) => a.title.localeCompare(b.title, "fr"));
      onChannelsUpdated(updatedList);
      onSelectChannel(res.channel.channel_id);
      const firstId = res.imported_videos[0]?.id ?? null;
      await onVideosChanged(firstId);
      setShowAddForm(false);
      setQuery("");
      setCandidates([]);
      setChosenCandidate(null);
      setCustomPrompt("");
      setStatusMessage(
        res.imported_videos.length > 0
          ? `${res.channel.title} suivie · ${res.imported_videos.length} vidéo(s) importée(s)`
          : `${res.channel.title} suivie`,
      );
    } catch (err) {
      onError(errorMessage(err));
    } finally {
      setSubscribing(false);
    }
  }

  async function handleRefresh(channel?: YouTubeChannelSubscription) {
    if (refreshingTarget || backfilling || channels.length === 0) return;
    setRefreshingTarget(channel ? channel.id : "__all__");
    setStatusMessage("");
    onError("");
    try {
      const res = await refreshYoutubeChannels({
        channel_id: channel?.id || null,
        model: defaultModel || undefined,
      });
      onChannelsUpdated(res.channels);
      const firstNewId = res.new_videos[0]?.id ?? undefined;
      await onVideosChanged(firstNewId);
      if (res.new_videos_count > 0) {
        const pendMsg =
          res.pending_transcript_count > 0
            ? ` · ${res.pending_transcript_count} en attente de sous-titres`
            : "";
        setStatusMessage(
          `${res.new_videos_count} nouvelle(s) vidéo(s) · ${res.summarized_count} résumé(s)${pendMsg}`,
        );
      } else if (res.pending_transcript_count > 0) {
        setStatusMessage(
          `${res.pending_transcript_count} vidéo(s) récente(s) encore sans sous-titres`,
        );
      } else {
        setStatusMessage(channel ? `${channel.title} est à jour` : "Toutes vos chaînes sont à jour");
      }
      if (res.errors.length > 0) {
        onError(`Certaines chaînes n'ont pas pu être vérifiées : ${res.errors.map((e) => e.title).join(", ")}`);
      }
    } catch (err) {
      onError(errorMessage(err));
    } finally {
      setRefreshingTarget(null);
    }
  }

  async function handleBackfill(ch: YouTubeChannelSubscription) {
    if (backfilling || refreshingTarget) return;
    const safeCount = Math.max(1, Math.min(20, Math.round(backfillCount || 5)));
    setBackfilling(true);
    setStatusMessage("");
    onError("");
    try {
      const res = await backfillYoutubeChannelVideos(ch.id, {
        count: safeCount,
        action: backfillAction || undefined,
        model: defaultModel || undefined,
      });
      onChannelsUpdated(res.channels);
      const firstId = res.videos[0]?.id ?? undefined;
      await onVideosChanged(firstId);
      setStatusMessage(
        `${res.videos.length} vidéo(s) vérifiée(s) pour ${ch.title} · ${res.imported_count} nouvelle(s), ${res.summarized_count} résumé(s)`,
      );
    } catch (err) {
      onError(errorMessage(err));
    } finally {
      setBackfilling(false);
    }
  }

  function openChannelSettings(ch: YouTubeChannelSubscription) {
    if (editingChannelId === ch.id) {
      setEditingChannelId(null);
      return;
    }
    setEditingChannelId(ch.id);
    setEditAction((ch.default_action || "summarize") as ChannelActionOption);
    setEditCustomPrompt(ch.custom_prompt || "");
    setEditExcludeShorts(ch.exclude_shorts);
    if (selectedChannelId !== ch.channel_id) {
      onSelectChannel(ch.channel_id);
    }
  }

  async function handleSaveChannelEdit(ch: YouTubeChannelSubscription) {
    if (savingEdit) return;
    if (editAction === "custom" && !editCustomPrompt.trim()) return;
    setSavingEdit(true);
    onError("");
    try {
      const updated = await updateYoutubeChannel(ch.id, {
        default_action: editAction,
        custom_prompt: editCustomPrompt.trim(),
        exclude_shorts: editExcludeShorts,
      });
      onChannelsUpdated(channels.map((item) => (item.id === updated.id ? updated : item)));
      setEditingChannelId(null);
      setStatusMessage(`Réglages enregistrés pour ${updated.title}`);
    } catch (err) {
      onError(errorMessage(err));
    } finally {
      setSavingEdit(false);
    }
  }

  function handleUnsubscribe(ch: YouTubeChannelSubscription) {
    if (savingEdit) return;
    setConfirmSpec({
      mode: "confirm",
      title: "Ne plus suivre cette chaîne",
      description: `Ne plus suivre la chaîne « ${ch.title} » ? Vos vidéos déjà sauvegardées resteront conservées.`,
      confirmLabel: "Se désabonner",
      cancelLabel: "Continuer à suivre",
      danger: true,
      onConfirm: async () => {
        setSavingEdit(true);
        onError("");
        try {
          await deleteYoutubeChannel(ch.id);
          const remaining = channels.filter((item) => item.id !== ch.id);
          onChannelsUpdated(remaining);
          if (selectedChannelId === ch.channel_id) {
            onSelectChannel(remaining[0]?.channel_id ?? null);
          }
          setEditingChannelId(null);
          setStatusMessage(`Désabonné de ${ch.title}`);
        } catch (err) {
          onError(errorMessage(err));
        } finally {
          setSavingEdit(false);
        }
      },
    });
  }

  return (
    <div className={styles.channelsPanelFull}>
      <div className={styles.channelsHeader}>
        <span className={styles.channelsHeading}>
          <Tv size={13} />
          <span>Vos abonnements</span>
          <span className={styles.channelsCount}>{channels.length}</span>
        </span>
        <div className={styles.channelsHeaderActions}>
          {channels.length > 0 && (
            <button
              type="button"
              className={styles.channelIconActionBtn}
              onClick={() => void handleRefresh()}
              disabled={Boolean(refreshingTarget) || backfilling}
              title="Actualiser toutes les chaînes suivies"
            >
              <RefreshCw size={12} className={refreshingTarget === "__all__" ? "spin" : ""} />
              <span>{refreshingTarget === "__all__" ? "Check…" : "Tout actualiser"}</span>
            </button>
          )}
          <button
            type="button"
            className={`${styles.channelIconActionBtn} ${showAddForm ? styles.channelIconActionBtnActive : ""}`}
            onClick={() => setShowAddForm((old) => !old)}
            title="Suivre une nouvelle chaîne YouTube"
          >
            {showAddForm ? <X size={12} /> : <Plus size={12} />}
            <span>Suivre</span>
          </button>
        </div>
      </div>

      {statusMessage && <div className={styles.channelStatusNote}>{statusMessage}</div>}

      {showAddForm && (
        <div className={styles.channelSubscribeBox}>
          <form className={styles.channelSearchForm} onSubmit={(e) => void handleSearchChannel(e)}>
            <input
              type="text"
              className={styles.channelInput}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Nom (ex. Julien Flot), @handle ou URL…"
              disabled={resolving || subscribing}
              autoFocus
            />
            <button
              type="submit"
              className={styles.channelFindBtn}
              disabled={resolving || subscribing || !query.trim()}
              title="Rechercher cette chaîne YouTube"
            >
              {resolving ? <LoaderCircle size={12} className="spin" /> : <Search size={12} />}
            </button>
          </form>

          {candidates.length > 0 && (
            <div className={styles.channelCandidatesList}>
              {candidates.map((cand) => {
                const isSelected = (chosenCandidate?.channel_id || candidates[0]?.channel_id) === cand.channel_id;
                return (
                  <button
                    key={cand.channel_id}
                    type="button"
                    className={`${styles.channelCandidateCard} ${isSelected ? styles.channelCandidateSelected : ""}`}
                    onClick={() => setChosenCandidate(cand)}
                  >
                    {cand.thumbnail_url ? (
                      <img src={cand.thumbnail_url} alt="" className={styles.channelAvatar} />
                    ) : (
                      <span className={styles.channelAvatarFallback}>{cand.title.slice(0, 1).toUpperCase()}</span>
                    )}
                    <span className={styles.channelCandidateMeta}>
                      <strong>{cand.title}</strong>
                      <small>
                        {cand.handle || cand.channel_id}
                        {cand.subscribers ? ` · ${cand.subscribers}` : ""}
                      </small>
                    </span>
                    {isSelected && <Check size={13} />}
                  </button>
                );
              })}

              <div className={styles.channelPrefsGrid}>
                <label className={styles.channelPrefField}>
                  <span>Dernières vidéos (0–20)</span>
                  <input
                    type="number"
                    min={0}
                    max={20}
                    className={styles.channelCountInput}
                    value={initialCount}
                    onChange={(e) => {
                      const v = Number.parseInt(e.target.value, 10);
                      setInitialCount(Number.isNaN(v) ? 0 : Math.max(0, Math.min(20, v)));
                    }}
                    disabled={subscribing}
                  />
                </label>

                <label className={styles.channelPrefField}>
                  <span>Action IA auto</span>
                  <select
                    value={defaultAction}
                    onChange={(e) => setDefaultAction(e.target.value as ChannelActionOption)}
                    disabled={subscribing}
                  >
                    {CHANNEL_ACTION_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {defaultAction === "custom" && (
                <input
                  type="text"
                  className={styles.channelInput}
                  value={customPrompt}
                  onChange={(e) => setCustomPrompt(e.target.value)}
                  placeholder="Consigne auto (ex. Extrais les niveaux et actions analysées)…"
                  disabled={subscribing}
                />
              )}

              <label className={styles.channelCheckbox}>
                <input
                  type="checkbox"
                  checked={excludeShorts}
                  onChange={(e) => setExcludeShorts(e.target.checked)}
                  disabled={subscribing}
                />
                <span>Ignorer les Shorts (≤ 90 s)</span>
              </label>

              <button
                type="button"
                className={styles.channelConfirmBtn}
                disabled={subscribing || (defaultAction === "custom" && !customPrompt.trim())}
                onClick={() => void handleSubscribe()}
              >
                {subscribing ? <LoaderCircle size={13} className="spin" /> : <Plus size={13} />}
                <span>
                  {subscribing
                    ? "Abonnement et import…"
                    : `Suivre ${(chosenCandidate || candidates[0]).title}`}
                </span>
              </button>
            </div>
          )}
        </div>
      )}

      {channels.length === 0 ? (
        <div className={styles.emptyState}>
          <Tv size={24} />
          <strong>Aucune chaîne suivie</strong>
          <p>
            Cliquez sur <strong>Suivre</strong> ci-dessus pour ajouter une chaîne (ex. Julien Flot) et
            retrouver ses vidéos et résumés ici.
          </p>
        </div>
      ) : (
        <div className={styles.channelsAccordionList}>
          {channels.map((ch) => {
            const isExpanded = selectedChannelId === ch.channel_id;
            const channelVideos = videosByChannel.get(ch.channel_id) || [];
            const isEditingThis = editingChannelId === ch.id;
            const isRefreshingThis = refreshingTarget === ch.id;

            return (
              <section
                key={ch.id}
                className={`${styles.channelCard} ${isExpanded ? styles.channelCardExpanded : ""}`}
                aria-label={`Chaîne ${ch.title}`}
              >
                <div className={styles.channelCardHeader}>
                  <button
                    type="button"
                    className={styles.channelCardHeaderBtn}
                    aria-expanded={isExpanded}
                    onClick={() => onSelectChannel(isExpanded ? null : ch.channel_id)}
                  >
                    <span className={styles.channelChevron}>
                      {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                    </span>
                    {ch.thumbnail_url ? (
                      <img src={ch.thumbnail_url} alt="" className={styles.channelAvatar} />
                    ) : (
                      <span className={styles.channelAvatarFallback}>
                        {ch.title.slice(0, 1).toUpperCase()}
                      </span>
                    )}
                    <span className={styles.channelCardTitleBlock}>
                      <span className={styles.channelCardTitleRow}>
                        <strong>{ch.title}</strong>
                        {ch.unread_count > 0 && (
                          <span className={styles.unreadPill}>{ch.unread_count}</span>
                        )}
                      </span>
                      <span className={styles.channelHandleLine}>
                        {ch.handle || ch.channel_id} ·{" "}
                        <span className={styles.tabularCount}>
                          {channelVideos.length} vidéo{channelVideos.length > 1 ? "s" : ""}
                        </span>
                      </span>
                    </span>
                  </button>

                  <div className={styles.channelCardMetaRight}>
                    <button
                      type="button"
                      className={styles.channelGearBtn}
                      disabled={Boolean(refreshingTarget) || backfilling}
                      onClick={() => void handleRefresh(ch)}
                      title={`Vérifier les nouveautés de ${ch.title}`}
                      aria-label={`Actualiser ${ch.title}`}
                    >
                      <RefreshCw size={12} className={isRefreshingThis ? "spin" : ""} />
                    </button>
                    <button
                      type="button"
                      className={styles.channelGearBtn}
                      onClick={() => openChannelSettings(ch)}
                      title={`Paramètres de ${ch.title}`}
                      aria-label={`Paramètres de ${ch.title}`}
                    >
                      <SlidersHorizontal size={12} />
                    </button>
                  </div>
                </div>

                {isExpanded && (
                  <div className={styles.channelCardBody}>
                    <div className={styles.channelBackfillBar}>
                      <span className={styles.channelBackfillLabel}>Récupérer les</span>
                      <input
                        type="number"
                        min={1}
                        max={20}
                        className={styles.channelCountInput}
                        value={backfillCount}
                        onChange={(e) => {
                          const v = Number.parseInt(e.target.value, 10);
                          setBackfillCount(Number.isNaN(v) ? 1 : Math.max(1, Math.min(20, v)));
                        }}
                        disabled={backfilling}
                        aria-label="Nombre de dernières vidéos à récupérer"
                      />
                      <span className={styles.channelBackfillLabel}>dernières</span>
                      <select
                        className={styles.channelBackfillSelect}
                        value={backfillAction}
                        onChange={(e) => setBackfillAction(e.target.value as "" | ChannelActionOption)}
                        disabled={backfilling}
                        aria-label="Action IA pour le rattrapage"
                      >
                        <option value="">Action chaîne</option>
                        {CHANNEL_ACTION_OPTIONS.filter((opt) => opt.value !== "custom").map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className={styles.channelBackfillBtn}
                        disabled={backfilling || Boolean(refreshingTarget)}
                        onClick={() => void handleBackfill(ch)}
                        title={`Récupérer les ${backfillCount} dernières vidéos de ${ch.title}`}
                      >
                        {backfilling ? <LoaderCircle size={12} className="spin" /> : <Download size={12} />}
                        <span>{backfilling ? "Import…" : "Récupérer"}</span>
                      </button>
                    </div>

                    {isEditingThis && (
                      <div className={styles.channelEditBox}>
                        <div className={styles.channelEditHeader}>
                          <strong>Réglages · {ch.title}</strong>
                          <button
                            type="button"
                            className={styles.channelGearBtn}
                            onClick={() => setEditingChannelId(null)}
                            aria-label="Fermer les réglages"
                          >
                            <X size={12} />
                          </button>
                        </div>
                        <label className={styles.channelPrefField}>
                          <span>Action IA par défaut</span>
                          <select
                            value={editAction}
                            onChange={(e) => setEditAction(e.target.value as ChannelActionOption)}
                            disabled={savingEdit}
                          >
                            {CHANNEL_ACTION_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </label>
                        {editAction === "custom" && (
                          <input
                            type="text"
                            className={styles.channelInput}
                            value={editCustomPrompt}
                            onChange={(e) => setEditCustomPrompt(e.target.value)}
                            placeholder="Consigne personnalisée…"
                            disabled={savingEdit}
                          />
                        )}
                        <label className={styles.channelCheckbox}>
                          <input
                            type="checkbox"
                            checked={editExcludeShorts}
                            onChange={(e) => setEditExcludeShorts(e.target.checked)}
                            disabled={savingEdit}
                          />
                          <span>Ignorer les Shorts (≤ 90 s)</span>
                        </label>
                        <div className={styles.channelEditActions}>
                          <button
                            type="button"
                            className={styles.channelConfirmBtn}
                            disabled={savingEdit || (editAction === "custom" && !editCustomPrompt.trim())}
                            onClick={() => void handleSaveChannelEdit(ch)}
                          >
                            {savingEdit ? <LoaderCircle size={12} className="spin" /> : <Check size={12} />}
                            <span>Enregistrer</span>
                          </button>
                          <button
                            type="button"
                            className={styles.channelUnsubBtn}
                            disabled={savingEdit}
                            onClick={() => void handleUnsubscribe(ch)}
                            title="Ne plus suivre cette chaîne"
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </div>
                    )}

                    {channelVideos.length === 0 ? (
                      <div className={styles.channelEmptyVideos}>
                        <SquarePlay size={16} />
                        <span>
                          Aucune vidéo enregistrée pour <strong>{ch.handle || ch.title}</strong>. Cliquez
                          sur <strong>Récupérer</strong> ci-dessus (ou décochez <em>Ignorer les Shorts</em>{" "}
                          dans ⚙ si cette chaîne publie uniquement des Shorts).
                        </span>
                      </div>
                    ) : (
                      <ul className={styles.channelCardVideos}>
                        {channelVideos.map((vid) => {
                          const isCurrent = vid.id === selectedVideoId;
                          return (
                            <li key={vid.id}>
                              <button
                                type="button"
                                className={`${styles.channelVideoItem} ${isCurrent ? styles.channelVideoItemActive : ""}`}
                                onClick={() => onSelectVideo(vid.id)}
                                title={vid.title}
                              >
                                <div className={styles.channelVideoTitle}>{vid.title}</div>
                                <div className={styles.videoItemMeta}>
                                  {vid.duration && <span>{vid.duration}</span>}
                                  {vid.duration && <span>·</span>}
                                  <span>{formatDateShort(vid.published_at || vid.updated_at)}</span>
                                </div>
                                <div className={styles.videoItemBadges}>
                                  {vid.is_unread && (
                                    <span className={`${styles.badge} ${styles.badgeUnread}`}>Nouveau</span>
                                  )}
                                  {vid.has_summary ? (
                                    <span className={`${styles.badge} ${styles.badgeSummary}`}>
                                      Résumé prêt
                                    </span>
                                  ) : (
                                    <span className={`${styles.badge} ${styles.badgePending}`}>
                                      Sans résumé
                                    </span>
                                  )}
                                </div>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}
      <BrainInlineDialog spec={confirmSpec} onClose={() => setConfirmSpec(null)} />
    </div>
  );
}
