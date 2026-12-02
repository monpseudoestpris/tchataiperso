"use client";

import { ArrowUpRight, Clock, FileText, Link2, Plus, Sparkles, X } from "lucide-react";
import { useEffect, useState } from "react";
import { resurfaceBrainPassage, type BrainSemanticHit } from "@/lib/brain-api";
import { BrainRichText } from "@/lib/brain-rich-text";
import styles from "./brain-studio.module.css";

export interface BrainMarginResurfaceProps {
  noteId: string;
  activeParagraph: string;
  onOpenNote: (noteId: string, anchor?: string) => void;
  onInsertCitation: (wikilink: string) => void;
}

export function BrainMarginResurface({
  noteId,
  activeParagraph,
  onOpenNote,
  onInsertCitation,
}: BrainMarginResurfaceProps) {
  const [hits, setHits] = useState<BrainSemanticHit[]>([]);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    const clean = activeParagraph.trim();
    if (clean.length < 30) return;

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void resurfaceBrainPassage(noteId, clean, 3, controller.signal)
        .then((res) => {
          if (!controller.signal.aborted) {
            setHits(res.hits);
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setHits([]);
          }
        });
    }, 2000);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [noteId, activeParagraph]);

  if (activeParagraph.trim().length < 30 || hits.length === 0) {
    return null;
  }

  return (
    <div className={styles.marginResurfaceWrap}>
      <button
        type="button"
        className={`${styles.marginResurfacePill} ${expanded ? styles.marginResurfacePillActive : ""}`}
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        title="Anciennes notes et passages liés au paragraphe en cours"
      >
        <Sparkles size={12} aria-hidden="true" />
        <span>
          {hits.length} connexion{hits.length > 1 ? "s" : ""}
        </span>
      </button>

      {expanded && (
        <div className={styles.marginResurfaceCard} role="region" aria-label="Passages liés dans vos anciennes notes">
          <div className={styles.marginResurfaceHeader}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
              <Link2 size={12} aria-hidden="true" />
              <span>Échos dans votre coffre</span>
            </span>
            <button
              type="button"
              className={styles.ghostIconBtn}
              style={{ minHeight: 22, padding: "2px 4px" }}
              onClick={() => setExpanded(false)}
              aria-label="Refermer"
            >
              <X size={13} aria-hidden="true" />
            </button>
          </div>

          <div className={styles.noteList}>
            {hits.map((h) => {
              const isVideo = Boolean(h.anchor?.startsWith("t="));
              const isPage = Boolean(h.anchor?.startsWith("page="));
              const citation =
                h.anchor && h.anchor_label
                  ? `[[${h.title}#${h.anchor}|${h.title} (${h.anchor_label})]]`
                  : `[[${h.title}]]`;
              return (
                <div key={`${h.note_id}-${h.chunk_idx ?? 0}`} className={styles.commitCard}>
                  <div className={styles.linkCardHeader}>
                    <button
                      type="button"
                      className={styles.tableLink}
                      style={{ textAlign: "left" }}
                      onClick={() => {
                        onOpenNote(h.note_id, h.anchor);
                        setExpanded(false);
                      }}
                    >
                      <span>{h.title}</span>
                      <ArrowUpRight size={11} style={{ marginLeft: 3, display: "inline" }} aria-hidden="true" />
                    </button>
                    {h.anchor_label && (
                      <span className={styles.relBadge} style={{ display: "inline-flex", alignItems: "center", gap: 3 }}>
                        {isVideo ? (
                          <Clock size={9} aria-hidden="true" />
                        ) : isPage ? (
                          <FileText size={9} aria-hidden="true" />
                        ) : null}
                        {h.anchor_label}
                      </span>
                    )}
                  </div>
                  {h.passage && (
                    <p className={styles.linkContext} style={{ margin: "4px 0" }}>
                      <BrainRichText text={h.passage} />
                    </p>
                  )}
                  <div className={styles.commitMeta}>
                    <span>{h.date || h.folder || "Racine"}</span>
                    <button
                      type="button"
                      className={styles.ghostIconBtn}
                      style={{ minHeight: 22, padding: "2px 6px" }}
                      onClick={() => {
                        onInsertCitation(citation);
                        setExpanded(false);
                      }}
                    >
                      <Plus size={11} aria-hidden="true" />
                      <span>Citer</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
