"use client";

import {
  Calendar,
  ChevronDown,
  ChevronRight,
  Download,
  FileText,
  Folder,
  Globe,
  GraduationCap,
  Inbox,
  Layers,
  LayoutGrid,
  Plus,
  Sparkles,
  Star,
} from "lucide-react";
import { useState } from "react";
import { BRAIN_EXPORT_ZIP_URL, type BrainNoteSummary, type BrainTreeSummary } from "@/lib/brain-api";
import { getBrainThemeColor } from "@/lib/brain-theme-colors";
import styles from "./brain-studio.module.css";

export type BrainMainMode = "flux" | "workspace" | "views" | "review";

export interface BrainThemeGroup {
  slug: string;
  label: string;
  items: BrainNoteSummary[];
}

export interface BrainSidebarProps {
  mainMode: BrainMainMode;
  onSelectMainMode: (mode: BrainMainMode) => void;
  inboxCount: number;
  reviewCount: number;
  activeNoteId: string | null;
  activeFolder: string;
  notes: BrainNoteSummary[];
  favorites: BrainNoteSummary[];
  folderNotes: BrainNoteSummary[];
  themeGroups: BrainThemeGroup[];
  tree: BrainTreeSummary | null;
  onOpenCapture: () => void;
  onCreateNote: () => void;
  onOpenDaily: () => void;
  onSelectFolder: (folder: string) => void;
  onSelectNote: (noteId: string) => void;
  onExportAllHtml: () => void;
  onOpenSynthesis?: () => void;
}

const MODE_NAV_ITEMS: ReadonlyArray<{
  id: BrainMainMode;
  label: string;
  icon: typeof Inbox;
  hint: string;
  tone: string;
}> = [
  { id: "flux", label: "Flux", icon: Inbox, hint: "Boîte de réception et captures récentes à trier", tone: "var(--chroma-amber, #d97706)" },
  { id: "workspace", label: "Espace", icon: FileText, hint: "Feuille blanche, lecture et édition", tone: "var(--chroma-indigo, #4f46e5)" },
  { id: "views", label: "Vues", icon: LayoutGrid, hint: "Connaissances, Tableau, Galerie, Kanban, Graphe, Canvas et Frise", tone: "var(--chroma-emerald, #059669)" },
  { id: "review", label: "Révision", icon: GraduationCap, hint: "Consolidation active et répétition espacée", tone: "var(--chroma-violet, #7c3aed)" },
];

export function BrainSidebar({
  mainMode,
  onSelectMainMode,
  inboxCount,
  reviewCount,
  activeNoteId,
  activeFolder,
  notes,
  favorites,
  folderNotes,
  themeGroups,
  tree,
  onOpenCapture,
  onCreateNote,
  onOpenDaily,
  onSelectFolder,
  onSelectNote,
  onExportAllHtml,
  onOpenSynthesis,
}: BrainSidebarProps) {
  const [collapsedThemes, setCollapsedThemes] = useState<Record<string, boolean>>({});
  const [navTreeMode, setNavTreeMode] = useState<"folders" | "themes">("folders");

  return (
    <aside className={styles.calmSidebar}>
      {/* Sélecteur des 4 modes cognitifs */}
      <nav className={styles.modeGrid} aria-label="Modes du Deuxième Cerveau">
        {MODE_NAV_ITEMS.map(({ id, label, icon: Icon, hint, tone }) => {
          const active = mainMode === id;
          const badge = id === "flux" && inboxCount > 0 ? inboxCount : id === "review" && reviewCount > 0 ? reviewCount : null;
          return (
            <button
              key={id}
              type="button"
              className={`${styles.modeNavBtn} ${active ? styles.modeNavBtnActive : ""}`}
              style={
                active
                  ? {
                      borderColor: `color-mix(in srgb, ${tone} 32%, var(--border-subtle, var(--line)))`,
                      boxShadow: `inset 0 2px 0 0 ${tone}, 0 2px 8px rgba(15, 23, 42, 0.06)`,
                    }
                  : undefined
              }
              onClick={() => onSelectMainMode(id)}
              title={hint}
            >
              <Icon size={14} style={{ color: tone }} aria-hidden="true" />
              <span>{label}</span>
              {badge !== null && (
                <span
                  className={styles.modeNavBadge}
                  style={{
                    color: tone,
                    background: `color-mix(in srgb, ${tone} 16%, transparent)`,
                  }}
                >
                  {badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div style={{ display: "flex", gap: 6 }}>
        <button
          type="button"
          className={`${styles.iconBtn} ${styles.iconBtnPrimary}`}
          style={{ flex: 1, justifyContent: "center" }}
          onClick={onOpenCapture}
        >
          <Sparkles size={14} aria-hidden="true" />
          <span>Capture Express</span>
        </button>
        <button
          type="button"
          className={styles.iconBtn}
          onClick={onCreateNote}
          title="Nouvelle feuille blanche"
          aria-label="Nouvelle note"
        >
          <Plus size={15} aria-hidden="true" />
        </button>
      </div>

      <button type="button" className={styles.filterItem} onClick={onOpenDaily}>
        <span className={styles.filterItemName}>
          <Calendar size={14} aria-hidden="true" />
          Note du jour
        </span>
      </button>

      <div className={styles.treeScroll} style={{ padding: "2px 0" }}>
        {favorites.length > 0 && (
          <div>
            <p className={styles.sectionLabel}>Favoris</p>
            <div className={styles.filterList}>
              {favorites.map((n) => (
                <button
                  key={n.note_id}
                  type="button"
                  className={`${styles.filterItem} ${activeNoteId === n.note_id && mainMode === "workspace" ? styles.filterItemActive : ""}`}
                  onClick={() => onSelectNote(n.note_id)}
                >
                  <span className={styles.filterItemName}>
                    <Star size={12} aria-hidden="true" />
                    {n.title}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {themeGroups.length > 0 && (
          <div className={styles.docModeSwitch} style={{ width: "100%", justifyContent: "space-between" }} role="tablist" aria-label="Mode d'exploration">
            <button
              type="button"
              role="tab"
              aria-selected={navTreeMode === "folders"}
              className={`${styles.docModeBtn} ${navTreeMode === "folders" ? styles.docModeBtnActive : ""}`}
              style={{ flex: 1 }}
              onClick={() => setNavTreeMode("folders")}
            >
              Dossiers
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={navTreeMode === "themes"}
              className={`${styles.docModeBtn} ${navTreeMode === "themes" ? styles.docModeBtnActive : ""}`}
              style={{ flex: 1 }}
              onClick={() => setNavTreeMode("themes")}
            >
              Thèmes ({themeGroups.length})
            </button>
          </div>
        )}

        {navTreeMode === "themes" && themeGroups.length > 0 && (
          <div>
            <p className={styles.sectionLabel}>Thèmes</p>
            <div className={styles.filterList}>
              {themeGroups.map((grp) => {
                const isCollapsed = Boolean(collapsedThemes[grp.slug]);
                const tone = getBrainThemeColor(grp.slug);
                return (
                  <div key={grp.slug} style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                    <button
                      type="button"
                      className={styles.filterItem}
                      style={{
                        fontWeight: 650,
                        color: tone,
                        background: `color-mix(in srgb, ${tone} 10%, transparent)`,
                      }}
                      onClick={() =>
                        setCollapsedThemes((prev) => ({ ...prev, [grp.slug]: !prev[grp.slug] }))
                      }
                    >
                      <span className={styles.filterItemName}>
                        {isCollapsed ? (
                          <ChevronRight size={13} aria-hidden="true" />
                        ) : (
                          <ChevronDown size={13} aria-hidden="true" />
                        )}
                        <span
                          aria-hidden="true"
                          style={{
                            width: 8,
                            height: 8,
                            borderRadius: 999,
                            background: tone,
                            flexShrink: 0,
                          }}
                        />
                        {grp.label}
                      </span>
                      <span
                        className={styles.countBadge}
                        style={{
                          color: tone,
                          background: `color-mix(in srgb, ${tone} 16%, transparent)`,
                        }}
                      >
                        {grp.items.length}
                      </span>
                    </button>
                    {!isCollapsed &&
                      grp.items.map((n) => (
                        <button
                          key={`${grp.slug}-${n.note_id}`}
                          type="button"
                          className={`${styles.filterItem} ${activeNoteId === n.note_id && mainMode === "workspace" ? styles.filterItemActive : ""}`}
                          style={{ paddingLeft: 26, fontSize: "0.79rem" }}
                          onClick={() => onSelectNote(n.note_id)}
                        >
                          <span className={styles.filterItemName}>
                            <FileText size={12} aria-hidden="true" />
                            {n.title}
                          </span>
                        </button>
                      ))}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {navTreeMode === "folders" && (
          <>
            <div>
              <p className={styles.sectionLabel}>Dossiers</p>
              <div className={styles.filterList}>
                <button
                  type="button"
                  className={`${styles.filterItem} ${activeFolder === "" ? styles.filterItemActive : ""}`}
                  onClick={() => onSelectFolder("")}
                >
                  <span className={styles.filterItemName}>
                    <Folder size={13} aria-hidden="true" />
                    Toutes les notes
                  </span>
                  <span className={styles.countBadge}>{tree?.notes_count ?? notes.length}</span>
                </button>
                {(tree?.folders ?? [])
                  .filter((f) => f.path !== "")
                  .map((f) => (
                    <button
                      key={f.path}
                      type="button"
                      className={`${styles.filterItem} ${activeFolder === f.path ? styles.filterItemActive : ""}`}
                      onClick={() => onSelectFolder(f.path)}
                    >
                      <span className={styles.filterItemName}>
                        <Folder size={13} aria-hidden="true" />
                        {f.path}
                      </span>
                      <span className={styles.countBadge}>{f.count}</span>
                    </button>
                  ))}
              </div>
            </div>

            <div>
              <p className={styles.sectionLabel}>
                <span>{activeFolder || "Pages"}</span>
                <span className={styles.countBadge}>{folderNotes.length}</span>
              </p>
              <div className={styles.filterList}>
                {folderNotes.map((n) => {
                  const rawFade = n.entropy_opacity ?? 1;
                  const fade = Math.max(0.78, rawFade);
                  return (
                    <button
                      key={n.note_id}
                      type="button"
                      className={`${styles.filterItem} ${activeNoteId === n.note_id && mainMode === "workspace" ? styles.filterItemActive : ""}`}
                      style={fade < 0.99 ? { opacity: fade } : undefined}
                      title={
                        rawFade < 0.85
                          ? `${n.title} — note froide non consultée récemment (épinglez en favori pour la figer)`
                          : n.title
                      }
                      onClick={() => onSelectNote(n.note_id)}
                    >
                      <span className={styles.filterItemName}>
                        <FileText size={13} aria-hidden="true" />
                        {n.title}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </>
        )}
      </div>

      <div className={styles.sidebarFooter} style={{ flexWrap: "wrap" }}>
        {onOpenSynthesis && (
          <button
            type="button"
            className={styles.ghostIconBtn}
            onClick={onOpenSynthesis}
            title="Créer un dossier de synthèse multi-sources avec citations ancrées"
          >
            <Layers size={13} aria-hidden="true" />
            <span>Synthèse</span>
          </button>
        )}
        <a href={BRAIN_EXPORT_ZIP_URL} className={styles.ghostIconBtn} title="Exporter toutes vos notes en ZIP">
          <Download size={13} aria-hidden="true" />
          <span>.zip</span>
        </a>
        <button
          type="button"
          className={styles.ghostIconBtn}
          onClick={onExportAllHtml}
          title="Tout reformater en une belle page HTML"
        >
          <Globe size={13} aria-hidden="true" />
          <span>HTML</span>
        </button>
      </div>
    </aside>
  );
}
