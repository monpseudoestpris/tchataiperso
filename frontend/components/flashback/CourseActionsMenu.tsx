"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  Brain,
  Columns2,
  FileText,
  FolderSync,
  MessageSquarePlus,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Terminal,
  Trash2,
  Users,
} from "lucide-react";
import mStyles from "./StudioToolsMenu.module.css";

export interface CourseActionsMenuProps {
  courseTitle: string;
  activeTab: "styled_html" | "ocr_markdown" | "original" | "split_view";
  regenerating: boolean;
  reclassifying: boolean;
  onSelectTab: (tab: "styled_html" | "ocr_markdown" | "original" | "split_view") => void;
  onSendToChat?: () => void;
  onExportToBrain?: () => void;
  onShareWithFamily?: () => void;
  onOpenAppendDialog?: () => void;
  onAddAiSections?: () => void;
  onRegenerate?: () => void;
  onAutoClassify?: () => void;
  onOpenDigestDebug: () => void;
  onSoftDelete: () => void;
}

export function CourseActionsMenu({
  courseTitle,
  activeTab,
  regenerating,
  reclassifying,
  onSelectTab,
  onSendToChat,
  onExportToBrain,
  onShareWithFamily,
  onOpenAppendDialog,
  onAddAiSections,
  onRegenerate,
  onAutoClassify,
  onOpenDigestDebug,
  onSoftDelete,
}: CourseActionsMenuProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    function handleOutside(ev: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(ev.target as Node)) {
        setOpen(false);
      }
    }
    function handleKey(ev: KeyboardEvent) {
      if (ev.code === "Escape") {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutside);
    window.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      window.removeEventListener("keydown", handleKey);
    };
  }, [open]);

  return (
    <div className={mStyles.menuRoot} ref={rootRef}>
      <button
        type="button"
        className={mStyles.triggerBtn}
        onClick={() => setOpen((prev) => !prev)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Plus d'actions pour le cours ${courseTitle}`}
        title="Affichage avancé, compléter, partager ou supprimer ce cours"
      >
        <MoreHorizontal size={15} strokeWidth={2} aria-hidden="true" />
      </button>

      {open && (
        <div className={mStyles.popover} role="menu" aria-label="Actions avancées du cours">
          <p className={mStyles.sectionLabel}>Affichage avancé</p>
          <button
            type="button"
            role="menuitemradio"
            aria-checked={activeTab === "ocr_markdown"}
            className={mStyles.menuItem}
            onClick={() => {
              onSelectTab("ocr_markdown");
              setOpen(false);
            }}
          >
            <span className={mStyles.menuItemLeft}>
              <FileText size={14} aria-hidden="true" />
              <span>Éditer le texte (Markdown)</span>
            </span>
            {activeTab === "ocr_markdown" && <span className={mStyles.menuItemBadge}>Actif</span>}
          </button>
          <button
            type="button"
            role="menuitemradio"
            aria-checked={activeTab === "split_view"}
            className={mStyles.menuItem}
            onClick={() => {
              onSelectTab("split_view");
              setOpen(false);
            }}
          >
            <span className={mStyles.menuItemLeft}>
              <Columns2 size={14} aria-hidden="true" />
              <span>Côte-à-côte (Original + Texte)</span>
            </span>
            {activeTab === "split_view" && <span className={mStyles.menuItemBadge}>Actif</span>}
          </button>

          <div className={mStyles.divider} />
          <p className={mStyles.sectionLabel}>Modifier &amp; enrichir</p>

          {onOpenAppendDialog && (
            <button
              type="button"
              role="menuitem"
              className={mStyles.menuItem}
              onClick={() => {
                onOpenAppendDialog();
                setOpen(false);
              }}
            >
              <span className={mStyles.menuItemLeft}>
                <Plus size={14} aria-hidden="true" />
                <span>Compléter ce cours (fichiers, liens)</span>
              </span>
            </button>
          )}

          {onAddAiSections && (
            <button
              type="button"
              role="menuitem"
              className={mStyles.menuItem}
              onClick={() => {
                onAddAiSections();
                setOpen(false);
              }}
            >
              <span className={mStyles.menuItemLeft}>
                <Plus size={14} aria-hidden="true" />
                <span>Ajouter des sections IA</span>
              </span>
            </button>
          )}

          {onRegenerate && (
            <button
              type="button"
              role="menuitem"
              className={mStyles.menuItem}
              disabled={regenerating}
              onClick={() => {
                onRegenerate();
                setOpen(false);
              }}
            >
              <span className={mStyles.menuItemLeft}>
                <RefreshCw size={14} aria-hidden="true" />
                <span>{regenerating ? "Régénération en cours…" : "Régénérer la mise en page"}</span>
              </span>
            </button>
          )}

          {onAutoClassify && (
            <button
              type="button"
              role="menuitem"
              className={mStyles.menuItem}
              disabled={reclassifying}
              onClick={() => {
                onAutoClassify();
                setOpen(false);
              }}
            >
              <span className={mStyles.menuItemLeft}>
                <FolderSync size={14} aria-hidden="true" />
                <span>Reclasser automatiquement</span>
              </span>
            </button>
          )}

          {(onSendToChat || onExportToBrain || onShareWithFamily) && (
            <>
              <div className={mStyles.divider} />
              <p className={mStyles.sectionLabel}>Partager &amp; exporter</p>
            </>
          )}

          {onSendToChat && (
            <button
              type="button"
              role="menuitem"
              className={mStyles.menuItem}
              onClick={() => {
                onSendToChat();
                setOpen(false);
              }}
            >
              <span className={mStyles.menuItemLeft}>
                <MessageSquarePlus size={14} aria-hidden="true" />
                <span>Discuter dans monClair</span>
              </span>
            </button>
          )}

          {onExportToBrain && (
            <button
              type="button"
              role="menuitem"
              className={mStyles.menuItem}
              onClick={() => {
                onExportToBrain();
                setOpen(false);
              }}
            >
              <span className={mStyles.menuItemLeft}>
                <Brain size={14} aria-hidden="true" />
                <span>Exporter vers Brain</span>
              </span>
            </button>
          )}

          {onShareWithFamily && (
            <button
              type="button"
              role="menuitem"
              className={mStyles.menuItem}
              onClick={() => {
                onShareWithFamily();
                setOpen(false);
              }}
            >
              <span className={mStyles.menuItemLeft}>
                <Users size={14} aria-hidden="true" />
                <span>Partager avec la Famille</span>
              </span>
            </button>
          )}

          <div className={mStyles.divider} />
          <button
            type="button"
            role="menuitem"
            className={mStyles.menuItem}
            onClick={() => {
              onOpenDigestDebug();
              setOpen(false);
            }}
          >
            <span className={mStyles.menuItemLeft}>
              <Terminal size={14} aria-hidden="true" />
              <span>Condensé IA (technique)</span>
            </span>
          </button>

          <button
            type="button"
            role="menuitem"
            className={mStyles.menuItem}
            style={{ color: "var(--status-err-ink, #dc2626)" }}
            onClick={() => {
              onSoftDelete();
              setOpen(false);
            }}
          >
            <span className={mStyles.menuItemLeft}>
              <Trash2 size={14} aria-hidden="true" />
              <span>Supprimer ce cours</span>
            </span>
          </button>
        </div>
      )}
    </div>
  );
}
