"use client";

import {
  Check,
  LoaderCircle,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Trash2,
  Tv,
  X,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import {
  deleteYoutubeChannel,
  errorMessage,
  refreshYoutubeChannels,
  resolveYoutubeChannel,
  subscribeYoutubeChannel,
  updateYoutubeChannel,
  type SavedVideoAction,
  type YouTubeChannelCandidate,
  type YouTubeChannelSubscription,
} from "@/lib/api";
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

export function VideoChannelsBar({
  channels,
  selectedChannelId,
  defaultModel,
  totalUnread,
  onSelectChannel,
  onChannelsUpdated,
  onVideosChanged,
  onError,
}: {
  channels: YouTubeChannelSubscription[];
  selectedChannelId: string | null;
  defaultModel?: string;
  totalUnread: number;
  onSelectChannel: (channelId: string | null) => void;
  onChannelsUpdated: (channels: YouTubeChannelSubscription[]) => void;
  onVideosChanged: (selectVideoId?: string | null) => Promise<void>;
  onError: (msg: string) => void;
}) {
  const [showAddForm, setShowAddForm] = useState(false);
  const [query, setQuery] = useState("");
  const [resolving, setResolving] = useState(false);
  const [candidates, setCandidates] = useState<YouTubeChannelCandidate[]>([]);
  const [chosenCandidate, setChosenCandidate] = useState<YouTubeChannelCandidate | null>(null);
  const [initialCount, setInitialCount] = useState<0 | 1 | 3>(1);
  const [defaultAction, setDefaultAction] = useState<ChannelActionOption>("summarize");
  const [customPrompt, setCustomPrompt] = useState("");
  const [excludeShorts, setExcludeShorts] = useState(true);
  const [subscribing, setSubscribing] = useState(false);

  const [refreshing, setRefreshing] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");

  const [editingChannelId, setEditingChannelId] = useState<string | null>(null);
  const [editAction, setEditAction] = useState<ChannelActionOption>("summarize");
  const [editCustomPrompt, setEditCustomPrompt] = useState("");
  const [editExcludeShorts, setEditExcludeShorts] = useState(true);
  const [savingEdit, setSavingEdit] = useState(false);

  const activeChannel = selectedChannelId
    ? channels.find((ch) => ch.channel_id === selectedChannelId) || null
    : null;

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

  async function handleRefresh() {
    if (refreshing || channels.length === 0) return;
    setRefreshing(true);
    setStatusMessage("");
    onError("");
    try {
      const res = await refreshYoutubeChannels({
        channel_id: activeChannel?.id || null,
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
        setStatusMessage("Toutes vos chaînes sont à jour");
      }
      if (res.errors.length > 0) {
        onError(`Certaines chaînes n'ont pas pu être vérifiées : ${res.errors.map((e) => e.title).join(", ")}`);
      }
    } catch (err) {
      onError(errorMessage(err));
    } finally {
      setRefreshing(false);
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

  async function handleUnsubscribe(ch: YouTubeChannelSubscription) {
    if (savingEdit) return;
    if (!window.confirm(`Ne plus suivre la chaîne « ${ch.title} » ? (Vos vidéos déjà sauvegardées resteront conservées.)`)) {
      return;
    }
    setSavingEdit(true);
    onError("");
    try {
      await deleteYoutubeChannel(ch.id);
      const remaining = channels.filter((item) => item.id !== ch.id);
      onChannelsUpdated(remaining);
      if (selectedChannelId === ch.channel_id) {
        onSelectChannel(null);
      }
      setEditingChannelId(null);
      setStatusMessage(`Désabonné de ${ch.title}`);
    } catch (err) {
      onError(errorMessage(err));
    } finally {
      setSavingEdit(false);
    }
  }

  const editingChannel = editingChannelId
    ? channels.find((c) => c.id === editingChannelId) || null
    : null;

  return (
    <div className={styles.channelsPanel}>
      <div className={styles.channelsHeader}>
        <span className={styles.channelsHeading}>
          <Tv size={13} />
          <span>Chaînes suivies</span>
          <span className={styles.channelsCount}>{channels.length}</span>
        </span>
        <div className={styles.channelsHeaderActions}>
          {channels.length > 0 && (
            <button
              type="button"
              className={styles.channelIconActionBtn}
              onClick={() => void handleRefresh()}
              disabled={refreshing}
              title={
                activeChannel
                  ? `Vérifier les nouvelles vidéos de ${activeChannel.title}`
                  : "Actualiser toutes les chaînes suivies"
              }
            >
              <RefreshCw size={12} className={refreshing ? "spin" : ""} />
              <span>{refreshing ? "Check…" : "Actualiser"}</span>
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
                      <small>{cand.handle || cand.channel_id}</small>
                    </span>
                    {isSelected && <Check size={13} />}
                  </button>
                );
              })}

              <div className={styles.channelPrefsGrid}>
                <label className={styles.channelPrefField}>
                  <span>Rattrapage initial</span>
                  <select
                    value={initialCount}
                    onChange={(e) => setInitialCount(Number(e.target.value) as 0 | 1 | 3)}
                    disabled={subscribing}
                  >
                    <option value={1}>1 dernière vidéo (recommandé)</option>
                    <option value={3}>3 dernières vidéos</option>
                    <option value={0}>0 (prochaines sorties seulement)</option>
                  </select>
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

      {channels.length > 0 && (
        <div className={styles.channelChipsRow} role="tablist" aria-label="Filtrer par chaîne suivie">
          <button
            type="button"
            className={`${styles.channelChip} ${selectedChannelId === null ? styles.channelChipActive : ""}`}
            onClick={() => onSelectChannel(null)}
          >
            <span>Toutes</span>
            {totalUnread > 0 && <span className={styles.unreadPill}>{totalUnread}</span>}
          </button>
          {channels.map((ch) => {
            const isActive = selectedChannelId === ch.channel_id;
            return (
              <div key={ch.id} className={styles.channelChipGroup}>
                <button
                  type="button"
                  className={`${styles.channelChip} ${isActive ? styles.channelChipActive : ""}`}
                  onClick={() => onSelectChannel(isActive ? null : ch.channel_id)}
                  title={`${ch.title}${ch.last_checked_at ? ` · Vérifiée le ${new Date(ch.last_checked_at).toLocaleString("fr-FR")}` : ""}`}
                >
                  {ch.thumbnail_url ? (
                    <img src={ch.thumbnail_url} alt="" className={styles.channelChipAvatar} />
                  ) : null}
                  <span className={styles.channelChipName}>{ch.title}</span>
                  {ch.unread_count > 0 && <span className={styles.unreadPill}>{ch.unread_count}</span>}
                </button>
                <button
                  type="button"
                  className={styles.channelGearBtn}
                  onClick={() => openChannelSettings(ch)}
                  title={`Paramètres de ${ch.title}`}
                  aria-label={`Paramètres de ${ch.title}`}
                >
                  <SlidersHorizontal size={11} />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {editingChannel && (
        <div className={styles.channelEditBox}>
          <div className={styles.channelEditHeader}>
            <strong>{editingChannel.title}</strong>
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
              onClick={() => void handleSaveChannelEdit(editingChannel)}
            >
              {savingEdit ? <LoaderCircle size={12} className="spin" /> : <Check size={12} />}
              <span>Enregistrer</span>
            </button>
            <button
              type="button"
              className={styles.channelUnsubBtn}
              disabled={savingEdit}
              onClick={() => void handleUnsubscribe(editingChannel)}
              title="Ne plus suivre cette chaîne"
            >
              <Trash2 size={12} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
