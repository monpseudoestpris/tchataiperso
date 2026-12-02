"use client";

import { Check, Film, Folder, LoaderCircle, Search, Tv, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { errorMessage, fetchSavedVideos, type SavedVideoSummary } from "@/lib/api";
import { importSavedVideosToBrain, type BrainNoteDetail } from "@/lib/brain-api";
import styles from "./brain-studio.module.css";

export interface BrainSavedVideosModalProps {
  open: boolean;
  targetNoteId: string | null;
  targetNoteTitle?: string;
  defaultFolder?: string;
  onClose: () => void;
  onImported: (note: BrainNoteDetail, addedCount: number) => Promise<void> | void;
}

export function BrainSavedVideosModal({
  open,
  targetNoteId,
  targetNoteTitle = "",
  defaultFolder = "Vidéos",
  onClose,
  onImported,
}: BrainSavedVideosModalProps) {
  const [videos, setVideos] = useState<SavedVideoSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [folder, setFolder] = useState(defaultFolder || "Vidéos");
  const [includeTranscript, setIncludeTranscript] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void Promise.resolve().then(async () => {
      if (cancelled) return;
      setLoading(true);
      setError(null);
      try {
        const list = await fetchSavedVideos();
        if (!cancelled) setVideos(list);
      } catch (err) {
        if (!cancelled) setError(errorMessage(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, busy, onClose]);

  const filteredVideos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return videos;
    return videos.filter(
      (v) =>
        v.title.toLowerCase().includes(q) ||
        v.author.toLowerCase().includes(q) ||
        v.url.toLowerCase().includes(q),
    );
  }, [videos, searchQuery]);

  if (!open) return null;

  const resetAndClose = () => {
    if (busy) return;
    setSelectedIds([]);
    setSearchQuery("");
    setError(null);
    onClose();
  };

  const toggleId = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const toggleAllVisible = () => {
    const visibleIds = filteredVideos.map((v) => v.id);
    const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedIds.includes(id));
    if (allSelected) {
      setSelectedIds((prev) => prev.filter((id) => !visibleIds.includes(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
    }
  };

  const handleConfirm = async () => {
    if (busy || selectedIds.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const res = await importSavedVideosToBrain({
        saved_video_ids: selectedIds,
        target_note_id: targetNoteId,
        folder: folder.trim() || "Vidéos",
        include_transcript: includeTranscript,
      });
      await onImported(res.note, res.added_count);
      setSelectedIds([]);
      setSearchQuery("");
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible d'importer les vidéos sélectionnées.");
    } finally {
      setBusy(false);
    }
  };

  const allVisibleSelected =
    filteredVideos.length > 0 && filteredVideos.every((v) => selectedIds.includes(v.id));

  return (
    <div
      className={styles.modalBackdrop}
      onClick={() => {
        if (!busy && selectedIds.length === 0) resetAndClose();
      }}
    >
      <div
        className={styles.modalCard}
        style={{ maxWidth: 680 }}
        role="dialog"
        aria-modal="true"
        aria-label="Ajouter depuis Mes Vidéos"
        onClick={(e) => e.stopPropagation()}
      >
        <div className={styles.modalHeader}>
          <span className={styles.modalTitle}>
            <Tv size={15} className={styles.inboxIcon} aria-hidden="true" />
            <span>Depuis « Mes Vidéos »</span>
            {videos.length > 0 && <span className={styles.countBadge}>{videos.length}</span>}
          </span>
          <button type="button" className={styles.ghostIconBtn} onClick={resetAndClose} aria-label="Fermer">
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <p className={styles.modalSub}>
          {targetNoteId ? (
            <>
              Cochez une ou plusieurs vidéos enregistrées pour les intégrer instantanément dans{" "}
              <strong>{targetNoteTitle || "cette note"}</strong> (lecteur swipable + résumé + transcript, sans re-téléchargement).
            </>
          ) : (
            <>
              Cochez une ou plusieurs vidéos de « Mes Vidéos » pour créer instantanément une note complète dans votre Deuxième Cerveau.
            </>
          )}
        </p>

        <div className={styles.savedVidToolbar}>
          <div className={styles.savedVidSearchBox}>
            <Search size={14} aria-hidden="true" />
            <input
              type="search"
              className={styles.savedVidSearchInput}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Rechercher par titre ou chaîne…"
              aria-label="Rechercher dans Mes Vidéos"
              autoFocus
            />
          </div>
          {filteredVideos.length > 1 && (
            <button type="button" className={styles.ghostIconBtn} onClick={toggleAllVisible} disabled={busy}>
              <span>{allVisibleSelected ? "Tout décocher" : "Tout cocher"}</span>
            </button>
          )}
        </div>

        <div className={styles.savedVidList} role="listbox" aria-multiselectable="true" aria-label="Vidéos sauvegardées">
          {loading ? (
            <div className={styles.savedVidEmpty}>
              <LoaderCircle size={18} className="spin" aria-hidden="true" />
              <span>Chargement de vos vidéos…</span>
            </div>
          ) : videos.length === 0 ? (
            <div className={styles.savedVidEmpty}>
              <Film size={22} aria-hidden="true" />
              <span>Aucune vidéo dans « Mes Vidéos » pour le moment.</span>
            </div>
          ) : filteredVideos.length === 0 ? (
            <div className={styles.savedVidEmpty}>
              <span>Aucune vidéo ne correspond à « {searchQuery} ».</span>
            </div>
          ) : (
            filteredVideos.map((vid) => {
              const checked = selectedIds.includes(vid.id);
              return (
                <label
                  key={vid.id}
                  className={`${styles.savedVidRow} ${checked ? styles.savedVidRowChecked : ""}`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleId(vid.id)}
                    disabled={busy}
                  />
                  {vid.thumbnail_url ? (
                    <img
                      src={vid.thumbnail_url}
                      alt=""
                      className={styles.savedVidThumb}
                      loading="lazy"
                      onError={(e) => {
                        e.currentTarget.style.display = "none";
                      }}
                    />
                  ) : null}
                  <div className={styles.savedVidInfo}>
                    <div className={styles.savedVidTitle}>{vid.title}</div>
                    <div className={styles.savedVidMeta}>
                      <span>{vid.author || "YouTube"}</span>
                      {vid.duration && <span>· {vid.duration}</span>}
                      {vid.has_summary && <span className={styles.relBadge}>Résumé prêt</span>}
                      {vid.transcript_chars > 0 && (
                        <span>· {vid.transcript_chars.toLocaleString("fr-FR")} car.</span>
                      )}
                    </div>
                  </div>
                </label>
              );
            })
          )}
        </div>

        <div className={styles.savedVidOptionsRow}>
          {!targetNoteId && (
            <label className={styles.autoFileToggle} style={{ gap: 6 }}>
              <Folder size={13} aria-hidden="true" />
              <span>Dossier :</span>
              <input
                type="text"
                className={styles.propInput}
                style={{ width: 150, padding: "4px 8px" }}
                value={folder}
                onChange={(e) => setFolder(e.target.value)}
                placeholder="Vidéos"
                disabled={busy}
              />
            </label>
          )}
          <label className={styles.autoFileToggle}>
            <input
              type="checkbox"
              checked={includeTranscript}
              onChange={(e) => setIncludeTranscript(e.target.checked)}
              disabled={busy}
            />
            <span>Inclure le transcript intégral</span>
          </label>
        </div>

        {error && <div className={styles.modalError}>{error}</div>}

        <div className={styles.modalFooter}>
          <button type="button" className={styles.iconBtn} onClick={resetAndClose} disabled={busy}>
            Annuler
          </button>
          <button
            type="button"
            className={`${styles.iconBtn} ${styles.iconBtnPrimary}`}
            onClick={() => void handleConfirm()}
            disabled={busy || selectedIds.length === 0}
          >
            {busy ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Check size={14} aria-hidden="true" />}
            <span>
              {busy
                ? "Import…"
                : targetNoteId
                  ? `Ajouter à la note (${selectedIds.length})`
                  : `Créer la note (${selectedIds.length})`}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
