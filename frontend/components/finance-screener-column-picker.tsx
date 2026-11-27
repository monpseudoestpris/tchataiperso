"use client";

import { Check, Columns3, RotateCcw, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import type { ScreenerFieldMeta } from "@/lib/api";
import { DEFAULT_CUSTOM_COLUMNS, SPECIAL_TEXT_COLUMNS } from "@/lib/finance-screener-columns";

import styles from "./finance-screener-panel.module.css";

type PickerItem = {
  key: string;
  label: string;
  group: string;
  description: string;
};

const CATEGORY_DEFAULT_SUBGROUP: Record<ScreenerFieldMeta["category"], string> = {
  scores: "Scores Fondamentaux",
  valuation: "Multiples & Valorisation",
  quality: "Qualité, Rentabilité & Bilan",
  performance: "Performances & Taille",
  technical: "Indicateurs Techniques & IsoPressure",
};

type FinanceScreenerColumnPickerProps = {
  fields: ScreenerFieldMeta[];
  selectedColumns: string[];
  onChangeColumns: (cols: string[]) => void;
  onActivateCustomView: () => void;
};

/** Sélecteur libre recherchable permettant d'afficher n'importe lequel des ~115 paramètres en colonnes. */
export function FinanceScreenerColumnPicker({
  fields,
  selectedColumns,
  onChangeColumns,
  onActivateCustomView,
}: FinanceScreenerColumnPickerProps) {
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

  const allItems = useMemo<PickerItem[]>(() => {
    const out: PickerItem[] = [];
    const seen = new Set<string>(["price", "change_1d_pct", "change_1y_pct"]);
    for (const sp of SPECIAL_TEXT_COLUMNS) {
      seen.add(sp.key);
      out.push({ key: sp.key, label: sp.label, group: sp.subgroup, description: sp.description });
    }
    for (const f of fields) {
      if (seen.has(f.key)) continue;
      seen.add(f.key);
      out.push({
        key: f.key,
        label: f.label,
        group: f.subgroup || CATEGORY_DEFAULT_SUBGROUP[f.category] || "Autres",
        description: f.description || "",
      });
    }
    return out;
  }, [fields]);

  const grouped = useMemo(() => {
    const q = search.trim().toLowerCase();
    const map = new Map<string, PickerItem[]>();
    for (const it of allItems) {
      if (
        q &&
        !it.label.toLowerCase().includes(q) &&
        !it.group.toLowerCase().includes(q) &&
        !it.description.toLowerCase().includes(q) &&
        !it.key.toLowerCase().includes(q)
      ) {
        continue;
      }
      const arr = map.get(it.group) || [];
      arr.push(it);
      map.set(it.group, arr);
    }
    return Array.from(map.entries());
  }, [allItems, search]);

  const selectedSet = useMemo(() => new Set(selectedColumns), [selectedColumns]);

  function toggleCol(key: string) {
    const next = selectedSet.has(key)
      ? selectedColumns.filter(k => k !== key)
      : [...selectedColumns, key];
    onChangeColumns(next.length > 0 ? next : [...DEFAULT_CUSTOM_COLUMNS]);
    onActivateCustomView();
  }

  function selectAllScores() {
    const scoreKeys = [
      "us_advice",
      "us_categories",
      ...fields.filter(f => f.key.startsWith("score:") || f.category === "scores").map(f => f.key),
    ];
    onChangeColumns(Array.from(new Set(scoreKeys)));
    onActivateCustomView();
  }

  return (
    <div ref={wrapRef} className={styles.colPickerWrap}>
      <button
        type="button"
        className={styles.secondaryBtn}
        onClick={() => setOpen(prev => !prev)}
        aria-expanded={open}
        title="Choisir librement tous les paramètres, scores Uncle Stock, valeurs intrinsèques et ratios affichés en colonnes"
      >
        <Columns3 size={13} />
        <span>Colonnes ({selectedColumns.length})</span>
      </button>

      {open && (
        <div className={styles.colPickerPopover} role="dialog" aria-label="Sélecteur de colonnes du Screener">
          <div className={styles.colPickerHead}>
            <div className={styles.multiSearchRow}>
              <Search size={13} className={styles.multiSearchIcon} />
              <input
                type="search"
                className={styles.multiSearchInput}
                placeholder="Rechercher score, intrinsèque, ratio, indicateur…"
                value={search}
                onChange={e => setSearch(e.target.value)}
                autoFocus
              />
            </div>
            <div className={styles.colPickerQuickRow}>
              <button type="button" className={styles.helpMiniBtn} onClick={selectAllScores}>
                Tous les 31 Scores &amp; VI
              </button>
              <button
                type="button"
                className={styles.helpMiniBtn}
                onClick={() => {
                  onChangeColumns([...DEFAULT_CUSTOM_COLUMNS]);
                  onActivateCustomView();
                }}
              >
                <RotateCcw size={11} /> Par défaut
              </button>
            </div>
          </div>

          <div className={styles.colPickerGroups}>
            {grouped.length === 0 ? (
              <div className={styles.multiEmpty}>Aucun paramètre trouvé</div>
            ) : (
              grouped.map(([grpName, items]) => (
                <div key={grpName} className={styles.colPickerGroup}>
                  <div className={styles.colPickerGroupTitle}>{grpName}</div>
                  <div className={styles.colPickerGrid}>
                    {items.map(it => {
                      const checked = selectedSet.has(it.key);
                      return (
                        <button
                          key={it.key}
                          type="button"
                          className={`${styles.multiOption} ${checked ? styles.multiOptionSelected : ""}`}
                          onClick={() => toggleCol(it.key)}
                          title={it.description || it.label}
                        >
                          <span className={`${styles.multiCheckbox} ${checked ? styles.multiCheckboxChecked : ""}`}>
                            {checked && <Check size={11} />}
                          </span>
                          <span className={styles.multiOptLabel}>{it.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
