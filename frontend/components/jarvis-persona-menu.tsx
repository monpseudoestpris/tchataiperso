"use client";

import { Check, ChevronDown } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { JarvisPersonaOption } from "@/lib/jarvis-stream";
import styles from "./voice-fullscreen-modal.module.css";

export interface JarvisPersonaMenuProps {
  personas: JarvisPersonaOption[];
  selectedId: string;
  onSelect: (personaId: string) => void;
}

export function JarvisPersonaMenu({
  personas,
  selectedId,
  onSelect,
}: JarvisPersonaMenuProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onDocClick(ev: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(ev.target as Node)) {
        setOpen(false);
      }
    }
    function onKey(ev: KeyboardEvent) {
      if (ev.key === "Escape") {
        ev.stopPropagation();
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  const current = personas.find((p) => p.id === selectedId) ?? personas[0];
  if (!current) return null;

  return (
    <div className={styles.personaMenuWrap} ref={wrapRef}>
      <button
        type="button"
        className={`${styles.hudPillBtn} ${styles.hudPillAccent}`}
        onClick={() => setOpen((prev) => !prev)}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={`Personnalité de Jarvis : ${current.name} — ${current.tagline}`}
      >
        <span aria-hidden="true">{current.emoji}</span>
        <span>{current.name}</span>
        <ChevronDown size={12} />
      </button>

      {open && (
        <div
          className={styles.personaPopover}
          role="listbox"
          aria-label="Choisir la personnalité de Jarvis"
        >
          <div className={styles.personaPopoverHead}>Personnalité de Jarvis</div>
          <div className={styles.personaList}>
            {personas.map((item) => {
              const active = item.id === current.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="option"
                  aria-selected={active}
                  className={`${styles.personaOption} ${active ? styles.personaOptionActive : ""}`}
                  onClick={() => {
                    onSelect(item.id);
                    setOpen(false);
                  }}
                >
                  <span className={styles.personaEmoji} aria-hidden="true">
                    {item.emoji}
                  </span>
                  <span className={styles.personaMeta}>
                    <strong>
                      {item.name}{" "}
                      <span className={styles.personaVoiceBadge}>
                        · Voix {item.default_google_voice}
                      </span>
                    </strong>
                    <small>{item.tagline}</small>
                  </span>
                  {active && <Check size={14} className={styles.personaCheck} />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
