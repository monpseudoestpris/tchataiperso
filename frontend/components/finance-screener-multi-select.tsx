"use client";

import { Check, ChevronDown, Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import styles from "./finance-screener-panel.module.css";

export type MultiSelectOption = {
  value: string;
  label: string;
  count?: number | null;
};

type FinanceScreenerMultiSelectProps = {
  label: string;
  placeholder: string;
  options: MultiSelectOption[];
  selected: string[];
  onChange: (next: string[]) => void;
};

/** Sélecteur multi-valeurs recherchable (OU logique intra-facette : Pays, Bourses, Zones, Indices). */
export function FinanceScreenerMultiSelect({
  label,
  placeholder,
  options,
  selected,
  onChange,
}: FinanceScreenerMultiSelectProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    function onDocMouseDown(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", onDocMouseDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocMouseDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const selectedSet = useMemo(() => new Set(selected), [selected]);

  const filteredOptions = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      opt => opt.label.toLowerCase().includes(q) || opt.value.toLowerCase().includes(q),
    );
  }, [options, search]);

  const summaryText = useMemo(() => {
    if (selected.length === 0) return placeholder;
    const byVal = new Map(options.map(o => [o.value, o.label]));
    if (selected.length === 1) {
      return byVal.get(selected[0]) || selected[0];
    }
    const firstTwo = selected
      .slice(0, 2)
      .map(v => byVal.get(v) || v)
      .join(", ");
    return selected.length > 2 ? `${label} (${selected.length}) : ${firstTwo}…` : `${firstTwo}`;
  }, [label, options, placeholder, selected]);

  function toggleValue(val: string) {
    if (selectedSet.has(val)) {
      onChange(selected.filter(x => x !== val));
    } else {
      onChange([...selected, val]);
    }
  }

  return (
    <div ref={wrapRef} className={styles.multiWrap}>
      <button
        type="button"
        className={`${styles.multiTrigger} ${selected.length > 0 ? styles.selectActive : ""}`}
        onClick={() => setOpen(prev => !prev)}
        aria-expanded={open}
        aria-label={label}
        title={`${label} — sélection multiple combinée en OU logique`}
      >
        <span className={styles.multiTriggerText}>{summaryText}</span>
        {selected.length > 0 && <span className={styles.multiCountBadge}>{selected.length}</span>}
        <ChevronDown size={13} className={styles.multiCaret} />
      </button>

      {open && (
        <div className={styles.multiPopover} role="dialog" aria-label={`Sélection ${label}`}>
          <div className={styles.multiSearchRow}>
            <Search size={13} className={styles.multiSearchIcon} />
            <input
              type="search"
              className={styles.multiSearchInput}
              placeholder={`Rechercher (${label.toLowerCase()})…`}
              value={search}
              onChange={e => setSearch(e.target.value)}
              autoFocus
            />
            {selected.length > 0 && (
              <button
                type="button"
                className={styles.multiClearBtn}
                onClick={() => onChange([])}
                title="Effacer toute la sélection"
              >
                <X size={12} /> Effacer
              </button>
            )}
          </div>

          <div className={styles.multiOptionsList} role="listbox" aria-multiselectable="true">
            {filteredOptions.length === 0 ? (
              <div className={styles.multiEmpty}>Aucun résultat</div>
            ) : (
              filteredOptions.map(opt => {
                const checked = selectedSet.has(opt.value);
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="option"
                    aria-selected={checked}
                    className={`${styles.multiOption} ${checked ? styles.multiOptionSelected : ""}`}
                    onClick={() => toggleValue(opt.value)}
                  >
                    <span className={`${styles.multiCheckbox} ${checked ? styles.multiCheckboxChecked : ""}`}>
                      {checked && <Check size={11} />}
                    </span>
                    <span className={styles.multiOptLabel}>{opt.label}</span>
                    {opt.count != null && <span className={styles.multiOptCount}>{opt.count}</span>}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
