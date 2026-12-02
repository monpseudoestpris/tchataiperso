"use client";

import { Brain, Check, ExternalLink, Folder, LoaderCircle, Plus, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { SavedVideoDetail } from "@/lib/api";
import {
  fetchBrainNotes,
  fetchBrainTree,
  importSavedVideosToBrain,
  type BrainNoteSummary,
} from "@/lib/brain-api";
import { buildStandaloneStudioHref } from "@/lib/studio-standalone-registry";
import styles from "./video-library-modal.module.css";

export interface VideoSendToBrainBarProps {
  open: boolean;
  video: SavedVideoDetail;
  onClose: () => void;
}

export function VideoSendToBrainBar({ open, video, onClose }: VideoSendToBrainBarProps) {
  const [mode, setMode] = useState<"new" | "existing">("new");
  const [folder, setFolder] = useState("Vidéos");
  const [folders, setFolders] = useState<string[]>([]);
  const [notes, setNotes] = useState<BrainNoteSummary[]>([]);
  const [noteFilter, setNoteFilter] = useState("");
  const [selectedNoteId, setSelectedNoteId] = useState("");
  const [includeTranscript, setIncludeTranscript] = useState(true);
  const [loadingTargets, setLoadingTargets] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedResult, setSavedResult] = useState<{ noteId: string; title: string; addedCount: number } | null>(null);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    Promise.all([
      fetchBrainNotes({ limit: 200 }, controller.signal),
      fetchBrainTree(controller.signal).catch(() => null),
    ])
      .then(([notesRes, treeRes]) => {
        if (controller.signal.aborted) return;
        setNotes(notesRes.notes);
        if (notesRes.notes.length > 0) {
          setSelectedNoteId((prev) =>
            prev && notesRes.notes.some((n) => n.note_id === prev) ? prev : notesRes.notes[0].note_id,
          );
        }
        const treeFolders = (treeRes?.folders ?? []).map((f) => f.path).filter(Boolean);
        setFolders(Array.from(new Set(["Vidéos", "Inbox", ...treeFolders])));
      })
      .catch(() => {
        if (!controller.signal.aborted) setFolders(["Vidéos", "Inbox"]);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingTargets(false);
      });
    return () => controller.abort();
  }, [open]);

  const filteredNotes = useMemo(() => {
    const q = noteFilter.trim().toLowerCase();
    if (!q) return notes;
    return notes.filter(
      (n) => n.title.toLowerCase().includes(q) || n.folder.toLowerCase().includes(q),
    );
  }, [notes, noteFilter]);

  if (!open) return null;

  const effectiveTargetNoteId =
    mode === "existing"
      ? filteredNotes.some((n) => n.note_id === selectedNoteId)
        ? selectedNoteId
        : (filteredNotes[0]?.note_id ?? "")
      : "";

  const handleSend = async () => {
    if (busy) return;
    if (mode === "existing" && !effectiveTargetNoteId) {
      setError("Sélectionnez une note cible ou créez une nouvelle note.");
      return;
    }
    setBusy(true);
    setError(null);
    setSavedResult(null);
    try {
      const res = await importSavedVideosToBrain({
        saved_video_ids: [video.id],
        target_note_id: mode === "existing" ? effectiveTargetNoteId : null,
        folder: folder.trim() || "Vidéos",
        include_transcript: includeTranscript,
      });
      setSavedResult({
        noteId: res.note.note_id,
        title: res.note.title,
        addedCount: res.added_count,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible d'envoyer cette vidéo dans le Deuxième Cerveau.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={styles.brainSendBar} role="region" aria-label="Ajouter cette vidéo au Deuxième Cerveau">
      <div className={styles.brainSendTop}>
        <div className={styles.brainSendTitle}>
          <Brain size={14} aria-hidden="true" />
          <span>Ajouter au Deuxième Cerveau</span>
        </div>

        <div className={styles.brainModeSwitch} role="group" aria-label="Destination dans le Deuxième Cerveau">
          <button
            type="button"
            className={`${styles.brainModeBtn} ${mode === "new" ? styles.brainModeBtnActive : ""}`}
            onClick={() => {
              setMode("new");
              setSavedResult(null);
              setError(null);
            }}
          >
            Nouvelle note
          </button>
          <button
            type="button"
            className={`${styles.brainModeBtn} ${mode === "existing" ? styles.brainModeBtnActive : ""}`}
            onClick={() => {
              setMode("existing");
              setLoadingTargets(notes.length === 0);
              setSavedResult(null);
              setError(null);
            }}
          >
            Note existante ({notes.length})
          </button>
        </div>

        <button
          type="button"
          className={styles.miniBtn}
          onClick={onClose}
          aria-label="Fermer le panneau Deuxième Cerveau"
          style={{ marginLeft: "auto" }}
        >
          <X size={13} aria-hidden="true" />
        </button>
      </div>

      <div className={styles.brainSendControls}>
        {mode === "new" ? (
          <label className={styles.brainFieldLabel}>
            <Folder size={13} aria-hidden="true" />
            <span>Dossier :</span>
            <input
              type="text"
              list="brain-video-folders"
              className={styles.importInput}
              style={{ flex: "0 1 200px", padding: "6px 9px" }}
              value={folder}
              onChange={(e) => setFolder(e.target.value)}
              placeholder="Vidéos"
              disabled={busy}
            />
            <datalist id="brain-video-folders">
              {folders.map((f) => (
                <option key={f} value={f} />
              ))}
            </datalist>
          </label>
        ) : loadingTargets ? (
          <span className={styles.brainSubHint}>
            <LoaderCircle size={13} className="spin" /> Chargement des notes…
          </span>
        ) : notes.length === 0 ? (
          <span className={styles.brainSubHint}>Aucune note existante — basculez sur « Nouvelle note ».</span>
        ) : (
          <>
            <input
              type="search"
              className={styles.importInput}
              style={{ flex: "0 1 180px", padding: "6px 9px" }}
              value={noteFilter}
              onChange={(e) => setNoteFilter(e.target.value)}
              placeholder="Filtrer les notes…"
              aria-label="Filtrer les notes du Deuxième Cerveau"
              disabled={busy}
            />
            <select
              className={styles.importSelect}
              style={{ flex: "1 1 240px", padding: "6px 9px", minWidth: 0 }}
              value={effectiveTargetNoteId}
              onChange={(e) => setSelectedNoteId(e.target.value)}
              aria-label="Choisir la note cible"
              disabled={busy || filteredNotes.length === 0}
            >
              {filteredNotes.length === 0 ? (
                <option value="">Aucune note correspondante</option>
              ) : (
                filteredNotes.map((n) => (
                  <option key={n.note_id} value={n.note_id}>
                    {n.folder ? `[${n.folder}] ` : ""}
                    {n.title}
                  </option>
                ))
              )}
            </select>
          </>
        )}

        <label className={styles.brainCheckLabel}>
          <input
            type="checkbox"
            checked={includeTranscript}
            onChange={(e) => setIncludeTranscript(e.target.checked)}
            disabled={busy}
          />
          <span>Inclure le transcript</span>
        </label>

        <button
          type="button"
          className={styles.brainConfirmBtn}
          onClick={() => void handleSend()}
          disabled={busy || (mode === "existing" && !effectiveTargetNoteId)}
        >
          {busy ? <LoaderCircle size={13} className="spin" /> : <Plus size={13} />}
          <span>{busy ? "Ajout…" : mode === "new" ? "Créer la note" : "Ajouter à cette note"}</span>
        </button>
      </div>

      {error && <div className={styles.brainFeedbackError}>{error}</div>}

      {savedResult && (
        <div className={styles.brainFeedbackOk}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <Check size={14} aria-hidden="true" />
            {savedResult.addedCount > 0 ? (
              <span>
                Vidéo ajoutée dans <strong>« {savedResult.title} »</strong> (résumé + lecteur prêts).
              </span>
            ) : (
              <span>
                Déjà présente dans <strong>« {savedResult.title} »</strong>.
              </span>
            )}
          </span>
          <a
            href={buildStandaloneStudioHref("notes", { id: savedResult.noteId })}
            target="_blank"
            rel="noopener noreferrer"
            className={styles.brainOpenLink}
          >
            <span>Ouvrir dans le 2ᵉ Cerveau</span>
            <ExternalLink size={12} aria-hidden="true" />
          </a>
        </div>
      )}
    </div>
  );
}
