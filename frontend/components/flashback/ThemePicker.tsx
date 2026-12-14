"use client";

import React, { useEffect, useRef, useState } from "react";
import { Check, Palette, Sparkles } from "lucide-react";
import { getThemeDefinition, THEMES, type ThemeId } from "@/lib/flashback/themes";
import styles from "./ThemePicker.module.css";

export function ThemePicker({
  themeId,
  onSelectTheme,
  compact = false,
}: {
  themeId: ThemeId;
  onSelectTheme: (next: ThemeId) => void;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const activeTheme = getThemeDefinition(themeId);

  useEffect(() => {
    if (!open) {
      return;
    }
    function handleOutsideClick(ev: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(ev.target as Node)) {
        setOpen(false);
      }
    }
    function handleKeyDown(ev: KeyboardEvent) {
      if (ev.code === "Escape") {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutsideClick);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  return (
    <div className={styles.pickerRoot} ref={rootRef}>
      <button
        type="button"
        className={styles.triggerBtn}
        style={compact ? { padding: "0.2rem 0.42rem", gap: "0.3rem" } : undefined}
        onClick={() => setOpen((prev) => !prev)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Changer de thème visuel (actuel : ${activeTheme.name})`}
        title={`Thème : ${activeTheme.name}`}
      >
        <span
          className={styles.swatchMini}
          style={{
            background: `linear-gradient(135deg, ${activeTheme.previewColors[0]} 0%, ${activeTheme.previewColors[1]} 55%, ${activeTheme.previewColors[2]} 100%)`,
          }}
          aria-hidden="true"
        />
        {!compact && <span className={styles.triggerLabel}>{activeTheme.name}</span>}
        <Palette size={14} strokeWidth={1.85} aria-hidden="true" />
      </button>

      {open && (
        <div className={styles.popover} role="menu" aria-label="Sélecteur d'apparence et palettes">
          <div className={styles.popoverHeader}>
            <p className={styles.popoverTitle}>Apparence & Palettes ({THEMES.length})</p>
            <Sparkles size={14} strokeWidth={1.85} aria-hidden="true" />
          </div>
          {THEMES.map((theme) => {
            const isSelected = theme.id === themeId;
            const isAutoTheme = theme.id === "auto";
            return (
              <button
                key={theme.id}
                type="button"
                role="menuitemradio"
                aria-checked={isSelected}
                className={`${styles.optionBtn} ${isSelected ? styles.optionBtnActive : ""}`}
                style={isAutoTheme ? { gridColumn: "1 / -1" } : undefined}
                onClick={() => {
                  onSelectTheme(theme.id);
                  setOpen(false);
                }}
              >
                <span
                  className={styles.swatchOrb}
                  style={{
                    background: `linear-gradient(135deg, ${theme.previewColors[0]} 0%, ${theme.previewColors[1]} 55%, ${theme.previewColors[2]} 100%)`,
                  }}
                  aria-hidden="true"
                />
                <span className={styles.optionCopy}>
                  <span className={styles.optionName}>{theme.name}</span>
                  <span className={styles.optionTagline}>{theme.tagline}</span>
                </span>
                {isSelected && (
                  <Check
                    size={16}
                    strokeWidth={2.2}
                    className={styles.activeMark}
                    aria-hidden="true"
                  />
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
