"use client";

import { Clock, FilePlus2, FileText, Search, Sparkles, Table2, X } from "lucide-react";
import { useEffect, useState } from "react";
import {
  askBrainQuick,
  searchBrainSemantic,
  type BrainSemanticHit,
} from "@/lib/brain-api";
import { BrainRichText } from "@/lib/brain-rich-text";
import { OFFLINE_DISABLED_REASON, useOfflineMode } from "@/lib/offline-mode";
import styles from "./brain-studio.module.css";

export interface BrainCommandPaletteProps {
  open: boolean;
  activeFolder: string;
  onClose: () => void;
  onOpenNote: (noteId: string, anchor?: string) => void;
  onCreateNote: (title: string) => Promise<void>;
  onRunTableCommand: (command: string) => Promise<void>;
}

export function BrainCommandPalette({
  open,
  activeFolder,
  onClose,
  onOpenNote,
  onCreateNote,
  onRunTableCommand,
}: BrainCommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<BrainSemanticHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [aiAnswer, setAiAnswer] = useState<{ answer: string; sources: BrainSemanticHit[] } | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const { isOffline } = useOfflineMode();

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setSearching(true);
      void searchBrainSemantic(query.trim(), 8, controller.signal)
        .then((res) => {
          if (!controller.signal.aborted) setHits(res.results);
        })
        .catch(() => {
          if (!controller.signal.aborted) setHits([]);
        })
        .finally(() => {
          if (!controller.signal.aborted) setSearching(false);
        });
    }, 160);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [open, query]);

  if (!open) return null;

  const trimmed = query.trim();
  const looksLikeTableCmd = /(?:ajoute|colonne|trie|trier|sort|add column)/i.test(trimmed);

  const handleAsk = async () => {
    if (!trimmed || aiBusy) return;
    setAiBusy(true);
    try {
      const res = await askBrainQuick(trimmed);
      setAiAnswer({ answer: res.answer, sources: res.sources });
    } finally {
      setAiBusy(false);
    }
  };

  return (
    <div className={styles.modalBackdrop} onClick={onClose}>
      <div
        className={styles.paletteCard}
        role="dialog"
        aria-modal="true"
        aria-label="Barre magique"
        onClick={(e) => e.stopPropagation()}
      >
        <div className={styles.paletteInputRow}>
          <Search size={16} className={styles.inboxIcon} aria-hidden="true" />
          <input
            type="text"
            className={styles.paletteInput}
            placeholder="Chercher par sens, créer une note, commander le tableau ou demander à l'IA…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setAiAnswer(null);
            }}
            autoFocus
          />
          <button type="button" className={styles.ghostIconBtn} onClick={onClose} aria-label="Fermer">
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        <div className={styles.paletteBody}>
          {trimmed && (
            <div className={styles.paletteQuickActions}>
              <button
                type="button"
                className={styles.paletteActionBtn}
                onClick={() => {
                  void onCreateNote(trimmed);
                  onClose();
                }}
              >
                <FilePlus2 size={14} aria-hidden="true" />
                <span>Créer la note « {trimmed.slice(0, 48)} »</span>
              </button>

              <button
                type="button"
                className={styles.paletteActionBtn}
                onClick={() => void handleAsk()}
                disabled={aiBusy || isOffline}
                title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
              >
                <Sparkles size={14} aria-hidden="true" />
                <span>{aiBusy ? "Recherche IA…" : `Demander à l'IA : « ${trimmed.slice(0, 42)} »`}</span>
              </button>

              {looksLikeTableCmd && (
                <button
                  type="button"
                  className={styles.paletteActionBtn}
                  onClick={() => {
                    void onRunTableCommand(trimmed);
                    onClose();
                  }}
                >
                  <Table2 size={14} aria-hidden="true" />
                  <span>Appliquer au Tableau ({activeFolder || "toutes les notes"})</span>
                </button>
              )}
            </div>
          )}

          {aiAnswer && (
            <div className={styles.paletteAnswerBox}>
              <p className={styles.paletteAnswerText}>
                <BrainRichText text={aiAnswer.answer} preserveNewlines />
              </p>
              {aiAnswer.sources.length > 0 && (
                <div className={styles.tagCloud}>
                  {aiAnswer.sources.map((s) => (
                    <button
                      key={`${s.note_id}-${s.chunk_idx ?? 0}`}
                      type="button"
                      className={styles.tagChip}
                      onClick={() => {
                        onOpenNote(s.note_id, s.anchor);
                        onClose();
                      }}
                    >
                      {s.title}
                      {s.anchor_label ? ` · ${s.anchor_label}` : ""}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <p className={styles.sectionLabel} style={{ marginTop: 6 }}>
            <span>{trimmed ? "Passages & notes correspondants" : "Notes récentes"}</span>
            <span className={styles.countBadge}>{searching ? "…" : hits.length}</span>
          </p>

          {hits.length === 0 && !searching ? (
            <p className={styles.wikiEmpty}>Aucune note correspondante.</p>
          ) : (
            <div className={styles.noteList}>
              {hits.map((h) => {
                const isVideoAnchor = Boolean(h.anchor?.startsWith("t="));
                const isPageAnchor = Boolean(h.anchor?.startsWith("page="));
                return (
                  <button
                    key={`${h.note_id}-${h.chunk_idx ?? 0}`}
                    type="button"
                    className={styles.paletteHit}
                    onClick={() => {
                      onOpenNote(h.note_id, h.anchor);
                      onClose();
                    }}
                  >
                    <div className={styles.paletteHitTop}>
                      <span className={styles.noteCardTitle}>{h.title}</span>
                      <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                        {h.anchor_label && (
                          <span
                            className={styles.relBadge}
                            style={{ display: "inline-flex", alignItems: "center", gap: 4, fontVariantNumeric: "tabular-nums" }}
                          >
                            {isVideoAnchor ? (
                              <Clock size={10} aria-hidden="true" />
                            ) : isPageAnchor ? (
                              <FileText size={10} aria-hidden="true" />
                            ) : null}
                            {h.anchor_label}
                          </span>
                        )}
                        <span className={styles.countBadge}>{h.folder || "Racine"}</span>
                      </div>
                    </div>
                    {h.passage && (
                      <span className={styles.noteCardSnippet}>
                        <BrainRichText text={h.passage} />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
