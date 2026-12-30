"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  CloudOff,
  Inbox,
  Loader2,
  MoreHorizontal,
  Palette,
  RefreshCw,
  Share2,
  SlidersHorizontal,
  Trash2,
  UserCircle2,
} from "lucide-react";
import type { WorkspaceSnapshot } from "@/lib/flashback/localFirstStore";
import { getThemeDefinition, THEMES, type ThemeId } from "@/lib/flashback/themes";
import mStyles from "./StudioToolsMenu.module.css";

export interface StudioToolsMenuProps {
  sync: WorkspaceSnapshot["syncStatus"];
  userNativeLang: string;
  trashedCount: number;
  inboxActiveCount: number;
  inboxFailedCount: number;
  themeId: ThemeId;
  courseToolsAvailable?: boolean;
  courseToolsOpen?: boolean;
  audioRecordingActive?: boolean;
  onToggleCourseTools?: () => void;
  onSelectTheme: (next: ThemeId) => void;
  onOpenClairBridges?: () => void;
  onOpenInbox?: () => void;
  onOpenProfile: () => void;
  onOpenTrash: () => void;
}

export function StudioToolsMenu({
  sync,
  userNativeLang,
  trashedCount,
  inboxActiveCount,
  inboxFailedCount,
  themeId,
  courseToolsAvailable = false,
  courseToolsOpen = false,
  audioRecordingActive = false,
  onToggleCourseTools,
  onSelectTheme,
  onOpenClairBridges,
  onOpenInbox,
  onOpenProfile,
  onOpenTrash,
}: StudioToolsMenuProps) {
  const [open, setOpen] = useState(false);
  const [themesExpanded, setThemesExpanded] = useState(false);
  const [popoverPos, setPopoverPos] = useState<{
    top: number;
    right: number;
    host: Element;
  } | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const activeTheme = getThemeDefinition(themeId);

  const updatePopoverPosition = useCallback(() => {
    const btn = triggerRef.current;
    if (!btn || typeof document === "undefined") return;
    const rect = btn.getBoundingClientRect();
    const top = Math.max(8, Math.round(rect.bottom + 6));
    const right = Math.max(8, Math.round(window.innerWidth - rect.right));
    const host = rootRef.current?.closest(".flashbackStudioRoot") ?? document.body;
    setPopoverPos({ top, right, host });
  }, []);

  useEffect(() => {
    if (!open) return;
    function handleOutside(ev: MouseEvent) {
      const target = ev.target as Node;
      if (
        rootRef.current?.contains(target) ||
        popoverRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    }
    function handleKey(ev: KeyboardEvent) {
      if (ev.code === "Escape") {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutside);
    window.addEventListener("keydown", handleKey);
    window.addEventListener("resize", updatePopoverPosition);
    window.addEventListener("scroll", updatePopoverPosition, true);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      window.removeEventListener("keydown", handleKey);
      window.removeEventListener("resize", updatePopoverPosition);
      window.removeEventListener("scroll", updatePopoverPosition, true);
    };
  }, [open, updatePopoverPosition]);

  const hasAttention =
    inboxActiveCount > 0 ||
    inboxFailedCount > 0 ||
    audioRecordingActive ||
    sync.kind === "sync_error";

  const syncLabel =
    sync.kind === "saved"
      ? "Sauvegardé"
      : sync.kind === "saving"
        ? `Enregistrement (${sync.pendingCount})…`
        : sync.kind === "offline_queued"
          ? `Mode hors-ligne (${sync.pendingCount} en attente)`
          : `En local (${sync.pendingCount})`;

  return (
    <div className={mStyles.menuRoot} ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className={mStyles.triggerBtn}
        onClick={() => {
          setOpen((prev) => {
            const next = !prev;
            if (next) {
              updatePopoverPosition();
            }
            return next;
          });
        }}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Outils et réglages du Studio Cours"
        title="Outils, apparence, profil et corbeille"
      >
        <MoreHorizontal size={15} strokeWidth={2} aria-hidden="true" />
        <span>Outils</span>
        {hasAttention && (
          <span
            className={`${mStyles.statusDot} ${
              inboxFailedCount > 0 || sync.kind === "sync_error" ? mStyles.statusDotError : ""
            }`}
            aria-label="Activité ou alerte dans le menu Outils"
          />
        )}
      </button>

      {open &&
        popoverPos &&
        createPortal(
          <div
            ref={popoverRef}
            className={mStyles.popover}
            role="menu"
            aria-label="Outils et réglages"
            style={{
              position: "fixed",
              top: `${popoverPos.top}px`,
              right: `${popoverPos.right}px`,
              zIndex: 120,
            }}
          >
          {courseToolsAvailable && onToggleCourseTools && (
            <>
              <button
                type="button"
                role="menuitem"
                className={mStyles.menuItem}
                onClick={() => {
                  onToggleCourseTools();
                  setOpen(false);
                }}
              >
                <span className={mStyles.menuItemLeft}>
                  <SlidersHorizontal size={15} strokeWidth={1.85} aria-hidden="true" />
                  <span>{courseToolsOpen ? "Masquer les outils du cours" : "Audio, import & fiche mémo"}</span>
                </span>
                {audioRecordingActive && (
                  <span className={`${mStyles.menuItemBadge} ${mStyles.menuItemBadgeActive}`}>REC</span>
                )}
              </button>
              <div className={mStyles.divider} />
            </>
          )}

          <p className={mStyles.sectionLabel}>Préférences</p>
          <button
            type="button"
            role="menuitem"
            className={mStyles.menuItem}
            onClick={() => setThemesExpanded((prev) => !prev)}
            aria-expanded={themesExpanded}
          >
            <span className={mStyles.menuItemLeft}>
              <Palette size={15} strokeWidth={1.85} aria-hidden="true" />
              <span>Thème visuel</span>
            </span>
            <span className={mStyles.menuItemBadge}>{activeTheme.name}</span>
          </button>

          {themesExpanded && (
            <div className={mStyles.themeGrid} role="group" aria-label="Choisir une ambiance">
              {THEMES.map((theme) => {
                const selected = theme.id === themeId;
                return (
                  <button
                    key={theme.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={selected}
                    className={`${mStyles.themeChip} ${selected ? mStyles.themeChipActive : ""}`}
                    onClick={() => {
                      onSelectTheme(theme.id);
                    }}
                  >
                    <span
                      className={mStyles.swatchDot}
                      style={{
                        background: `linear-gradient(135deg, ${theme.previewColors[0]} 0%, ${theme.previewColors[2]} 100%)`,
                      }}
                      aria-hidden="true"
                    />
                    <span className={mStyles.themeChipLabel}>{theme.name}</span>
                    {selected && <Check size={12} strokeWidth={2.4} aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
          )}

          <button
            type="button"
            role="menuitem"
            className={mStyles.menuItem}
            onClick={() => {
              onOpenProfile();
              setOpen(false);
            }}
          >
            <span className={mStyles.menuItemLeft}>
              <UserCircle2 size={15} strokeWidth={1.85} aria-hidden="true" />
              <span>Mon profil d&apos;apprentissage</span>
            </span>
            <span className={mStyles.menuItemBadge}>{userNativeLang.toUpperCase()}</span>
          </button>

          <div className={mStyles.divider} />
          <p className={mStyles.sectionLabel}>Gestion</p>

          {onOpenInbox && (
            <button
              type="button"
              role="menuitem"
              className={mStyles.menuItem}
              onClick={() => {
                onOpenInbox();
                setOpen(false);
              }}
            >
              <span className={mStyles.menuItemLeft}>
                {inboxActiveCount > 0 ? (
                  <Loader2 size={15} strokeWidth={2} aria-hidden="true" />
                ) : (
                  <Inbox size={15} strokeWidth={1.85} aria-hidden="true" />
                )}
                <span>Tâches en cours</span>
              </span>
              {(inboxActiveCount > 0 || inboxFailedCount > 0) && (
                <span
                  className={`${mStyles.menuItemBadge} ${
                    inboxActiveCount > 0 ? mStyles.menuItemBadgeActive : ""
                  }`}
                >
                  {inboxActiveCount > 0 ? inboxActiveCount : `!${inboxFailedCount}`}
                </span>
              )}
            </button>
          )}

          {onOpenClairBridges && (
            <button
              type="button"
              role="menuitem"
              className={mStyles.menuItem}
              onClick={() => {
                onOpenClairBridges();
                setOpen(false);
              }}
            >
              <span className={mStyles.menuItemLeft}>
                <Share2 size={15} strokeWidth={1.85} aria-hidden="true" />
                <span>Ponts, Famille & Sauvegarde</span>
              </span>
            </button>
          )}

          <button
            type="button"
            role="menuitem"
            className={mStyles.menuItem}
            onClick={() => {
              onOpenTrash();
              setOpen(false);
            }}
          >
            <span className={mStyles.menuItemLeft}>
              <Trash2 size={15} strokeWidth={1.85} aria-hidden="true" />
              <span>Corbeille</span>
            </span>
            {trashedCount > 0 && <span className={mStyles.menuItemBadge}>{trashedCount}</span>}
          </button>

          <div className={mStyles.divider} />
          <div className={mStyles.syncFooter} aria-live="polite">
            {sync.kind === "saved" && <CheckCircle2 size={13} strokeWidth={2} aria-hidden="true" />}
            {sync.kind === "saving" && <RefreshCw size={13} strokeWidth={2} aria-hidden="true" />}
            {sync.kind === "offline_queued" && <CloudOff size={13} strokeWidth={2} aria-hidden="true" />}
            {sync.kind === "sync_error" && <AlertTriangle size={13} strokeWidth={2} aria-hidden="true" />}
            <span>{syncLabel}</span>
          </div>
        </div>,
          popoverPos.host,
        )}
    </div>
  );
}
