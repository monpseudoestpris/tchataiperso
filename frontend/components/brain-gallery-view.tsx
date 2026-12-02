"use client";

import { ArchiveRestore, Eye, FileText, Image as ImageIcon, ShieldCheck, Video } from "lucide-react";
import type { BrainNoteSummary } from "@/lib/brain-api";
import { getBrainThemeColor } from "@/lib/brain-theme-colors";
import styles from "./brain-studio.module.css";

export type BrainContextMode = "all" | "travail" | "perso" | "recherche" | "ecriture";

export const BRAIN_CONTEXT_MODES: ReadonlyArray<{ id: BrainContextMode; label: string }> = [
  { id: "all", label: "Tous" },
  { id: "travail", label: "Travail" },
  { id: "perso", label: "Perso" },
  { id: "recherche", label: "Recherche" },
  { id: "ecriture", label: "Écriture" },
];

const CONTEXT_KEYWORDS: Record<Exclude<BrainContextMode, "all">, readonly string[]> = {
  travail: ["travail", "pro", "projet", "projets", "reunion", "réunion", "client", "equipe", "équipe", "roadmap", "business", "finance", "finances", "trading"],
  perso: ["perso", "personnel", "journal", "maison", "sante", "santé", "famille", "voyage", "loisir", "vie", "achat", "facture"],
  recherche: ["recherche", "cours", "etude", "étude", "science", "physique", "maths", "ml", "ia", "pdf", "video", "vidéo", "youtube", "synthese", "synthèse", "sources", "ressources"],
  ecriture: ["ecriture", "écriture", "article", "blog", "essai", "livre", "roman", "scene", "scène", "brouillon", "redaction", "rédaction", "synthese", "synthèse"],
};

export function filterNotesByContextMode(
  notes: BrainNoteSummary[],
  contextMode: BrainContextMode,
): BrainNoteSummary[] {
  if (contextMode === "all") return notes;
  const kws = CONTEXT_KEYWORDS[contextMode];
  return notes.filter((n) => {
    const hay = `${n.folder} ${n.project} ${n.note_type} ${(n.tags ?? []).join(" ")}`.toLowerCase();
    if (contextMode === "recherche" && (n.source_type === "youtube" || n.source_type === "web" || n.cover_url)) {
      return true;
    }
    if (contextMode === "ecriture" && (n.note_type === "scene" || n.note_type === "moc")) {
      return true;
    }
    return kws.some((kw) => hay.includes(kw));
  });
}

export interface BrainContextSwitcherProps {
  value: BrainContextMode;
  onChange: (next: BrainContextMode) => void;
}

export function BrainContextSwitcher({ value, onChange }: BrainContextSwitcherProps) {
  return (
    <div className={styles.docModeSwitch} role="group" aria-label="Mode de contexte global">
      {BRAIN_CONTEXT_MODES.map((m) => (
        <button
          key={m.id}
          type="button"
          className={`${styles.docModeBtn} ${value === m.id ? styles.docModeBtnActive : ""}`}
          onClick={() => onChange(m.id)}
          title={
            m.id === "all"
              ? "Afficher l'ensemble du coffre"
              : `Filtrer le coffre sur le contexte ${m.label}`
          }
        >
          {m.label}
        </button>
      ))}
    </div>
  );
}

export interface BrainGalleryViewProps {
  notes: BrainNoteSummary[];
  onOpenNote: (noteId: string) => void;
}

export function BrainGalleryView({ notes, onOpenNote }: BrainGalleryViewProps) {
  const visible = notes.filter((n) => n.status !== "archive");

  return (
    <main className={styles.paperPane} style={{ overflowY: "auto" }}>
      <div className={styles.galleryWrap}>
        {visible.length === 0 ? (
          <div className={styles.emptyState}>
            <ArchiveRestore size={24} className={styles.inboxIcon} aria-hidden="true" />
            <p className={styles.emptyTitle}>Aucune fiche dans cette galerie</p>
            <p className={styles.emptyDesc}>
              Changez de dossier ou de mode de contexte, ou capturez un cours PDF, une vidéo YouTube ou une note.
            </p>
          </div>
        ) : (
          <div className={styles.galleryGrid}>
            {visible.map((n) => {
              const isVideo = n.source_type === "youtube" || Boolean(n.cover_url?.includes("ytimg.com"));
              const opacity = n.entropy_opacity ?? 1;
              return (
                <button
                  key={n.note_id}
                  type="button"
                  className={styles.galleryCard}
                  style={{ opacity }}
                  onClick={() => onOpenNote(n.note_id)}
                >
                  <div className={styles.galleryThumb}>
                    {n.cover_url ? (
                      <img src={n.cover_url} alt={n.title} className={styles.galleryThumbImg} loading="lazy" />
                    ) : (
                      <div className={styles.galleryThumbFallback}>
                        {isVideo ? (
                          <Video size={24} aria-hidden="true" />
                        ) : n.cover_url ? (
                          <ImageIcon size={24} aria-hidden="true" />
                        ) : (
                          <FileText size={24} aria-hidden="true" />
                        )}
                        <span>{n.folder || "Note"}</span>
                      </div>
                    )}
                    {n.media_status && (
                      <span className={styles.galleryStatusBadge}>{n.media_status}</span>
                    )}
                  </div>

                  <div className={styles.galleryBody}>
                    <span className={styles.galleryTitle}>{n.title}</span>
                    <div className={styles.fluxCardMeta}>
                      <span>{n.folder || "Racine"}</span>
                      <span>· {n.word_count} mots</span>
                      {(n.view_count ?? 0) > 0 && (
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 3 }}>
                          · <Eye size={11} aria-hidden="true" /> {n.view_count}
                        </span>
                      )}
                      {n.archived_at && (
                        <span
                          title={`Archive anti-link-rot sauvegardée (${n.archived_at.slice(0, 10)})`}
                          style={{ display: "inline-flex", alignItems: "center", gap: 3, color: "#16a34a" }}
                        >
                          · <ShieldCheck size={11} aria-hidden="true" /> Archivé
                        </span>
                      )}
                    </div>
                    {(n.tags ?? []).length > 0 && (
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginTop: 2 }}>
                        {(n.tags ?? []).slice(0, 3).map((t) => {
                          const tone = getBrainThemeColor(t);
                          return (
                            <span
                              key={t}
                              className={styles.fluxTagBadge}
                              style={{
                                color: tone,
                                background: `color-mix(in srgb, ${tone} 13%, transparent)`,
                              }}
                            >
                              {t}
                            </span>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </main>
  );
}
