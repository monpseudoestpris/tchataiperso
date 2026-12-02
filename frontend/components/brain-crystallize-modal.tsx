"use client";

import { Brain, Check, ExternalLink, Folder, Sparkles, Tag, X } from "lucide-react";
import { useEffect, useState } from "react";
import { crystallizeChatToBrain, type BrainCrystallizeResult } from "@/lib/brain-api";
import styles from "./brain-studio.module.css";

export interface CrystallizeSource {
  content: string;
  question?: string;
  conversationId?: string;
  conversationTitle?: string;
  messageId?: string;
  modelName?: string;
}

export interface BrainCrystallizeModalProps {
  source: CrystallizeSource | null;
  onClose: () => void;
  onOpenNotes?: () => void;
}

export function BrainCrystallizeModal({ source, onClose, onOpenNotes }: BrainCrystallizeModalProps) {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedNote, setSavedNote] = useState<BrainCrystallizeResult | null>(null);

  const [title, setTitle] = useState("");
  const [folder, setFolder] = useState("Inbox");
  const [tagsText, setTagsText] = useState("");
  const [body, setBody] = useState("");
  const [aiUsed, setAiUsed] = useState(false);

  useEffect(() => {
    if (!source) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [source, onClose]);

  useEffect(() => {
    if (!source) return;
    const controller = new AbortController();
    void Promise.resolve()
      .then(() => {
        if (!controller.signal.aborted) {
          setLoading(true);
          setError(null);
          setSavedNote(null);
        }
        return crystallizeChatToBrain(
          {
            content: source.content,
            question: source.question ?? "",
            conversation_id: source.conversationId ?? "",
            conversation_title: source.conversationTitle ?? "",
            message_id: source.messageId ?? "",
            model_name: source.modelName ?? "",
            save: false,
          },
          controller.signal,
        );
      })
      .then((res) => {
        if (controller.signal.aborted) return;
        setTitle(res.title);
        setFolder(res.folder || "Inbox");
        setTagsText((res.tags ?? []).join(", "));
        setBody(res.body);
        setAiUsed(Boolean(res.ai_used));
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Cristallisation indisponible.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [source]);

  if (!source) return null;

  const handleSave = async () => {
    if (saving || !body.trim()) return;
    setSaving(true);
    setError(null);
    try {
      const parsedTags = tagsText
        .split(",")
        .map((t) => t.trim().replace(/^#+/, "").toLowerCase())
        .filter(Boolean);
      const res = await crystallizeChatToBrain({
        content: body,
        question: source.question ?? "",
        conversation_id: source.conversationId ?? "",
        conversation_title: source.conversationTitle ?? "",
        message_id: source.messageId ?? "",
        model_name: source.modelName ?? "",
        title: title.trim() || "Note cristallisée",
        folder: folder.trim() || "Inbox",
        tags: parsedTags,
        save: true,
      });
      setSavedNote(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible d'enregistrer la note.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={styles.modalBackdrop} onClick={onClose}>
      <div
        className={styles.modalCard}
        style={{ width: "min(680px, 94vw)" }}
        role="dialog"
        aria-modal="true"
        aria-label="Cristalliser en note dans le Deuxième Cerveau"
        onClick={(e) => e.stopPropagation()}
      >
        <div className={styles.modalHeader}>
          <span className={styles.modalTitle}>
            <Brain size={16} className={styles.inboxIcon} aria-hidden="true" />
            <span>Cristalliser dans le Deuxième Cerveau</span>
            {!loading && !savedNote && (
              <span className={styles.relBadge} style={{ marginLeft: 6 }}>
                {aiUsed ? "Gemini 4 Hydrogen" : "Local"}
              </span>
            )}
          </span>
          <button type="button" className={styles.ghostIconBtn} onClick={onClose} aria-label="Fermer">
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        {loading ? (
          <div className={styles.emptyState} style={{ padding: "28px 12px" }}>
            <p className={styles.emptyTitle}>Synthèse en cours (Gemini 4 Hydrogen)…</p>
            <p className={styles.emptyDesc}>
              Nettoyage de la réponse, détection du dossier, des thèmes et conservation de la provenance.
            </p>
          </div>
        ) : savedNote ? (
          <div className={styles.emptyState} style={{ padding: "24px 12px" }}>
            <p className={styles.emptyTitle}>Note enregistrée dans votre Deuxième Cerveau</p>
            <p className={styles.emptyDesc}>
              <strong>{savedNote.title}</strong> ({savedNote.folder}) — provenance conservée et versionnée sous Git.
            </p>
            <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
              <button type="button" className={styles.iconBtn} onClick={onClose}>
                Fermer
              </button>
              <button
                type="button"
                className={`${styles.iconBtn} ${styles.iconBtnPrimary}`}
                onClick={() => {
                  if (onOpenNotes) {
                    onOpenNotes();
                  } else {
                    window.open("/studio/notes", "_blank", "noopener,noreferrer");
                  }
                  onClose();
                }}
              >
                <ExternalLink size={14} aria-hidden="true" />
                <span>Ouvrir le Deuxième Cerveau</span>
              </button>
            </div>
          </div>
        ) : (
          <>
            {error && <div className={styles.modalError}>{error}</div>}

            <div className={styles.triageRow}>
              <input
                type="text"
                className={styles.propInput}
                style={{ flex: 1 }}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Titre de la note"
                aria-label="Titre de la note"
              />
              <span className={styles.folderBadge}>
                <Folder size={13} aria-hidden="true" />
                <input
                  type="text"
                  className={styles.folderInlineInput}
                  value={folder}
                  onChange={(e) => setFolder(e.target.value)}
                  placeholder="Dossier"
                  aria-label="Dossier"
                />
              </span>
            </div>

            <div className={styles.triageRow}>
              <Tag size={13} aria-hidden="true" />
              <input
                type="text"
                className={styles.propInput}
                style={{ flex: 1 }}
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                placeholder="Tags / thèmes séparés par des virgules (ex: histoire, finance)"
                aria-label="Tags et thèmes"
              />
            </div>

            <textarea
              className={styles.captureTextarea}
              style={{ minHeight: 220, fontFamily: "inherit" }}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              aria-label="Contenu Markdown de la note"
            />

            <div className={styles.linkContext} style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <Sparkles size={12} aria-hidden="true" />
              <span>
                Provenance enregistrée dans le frontmatter
                {source.conversationTitle ? ` · ${source.conversationTitle}` : ""}
                {source.modelName ? ` · ${source.modelName}` : ""}
              </span>
            </div>

            <div className={styles.modalFooter}>
              <button type="button" className={styles.iconBtn} onClick={onClose}>
                Annuler
              </button>
              <button
                type="button"
                className={`${styles.iconBtn} ${styles.iconBtnPrimary}`}
                onClick={() => void handleSave()}
                disabled={saving || !body.trim()}
              >
                <Check size={14} aria-hidden="true" />
                <span>{saving ? "Enregistrement…" : "Enregistrer la note"}</span>
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
