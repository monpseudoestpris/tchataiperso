"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Check, RotateCcw, Search, SlidersHorizontal, X } from "lucide-react";

import {
  DEFAULT_WATCHLIST_COLUMNS,
  WATCHLIST_CATEGORY_LABELS,
  WATCHLIST_CATEGORY_ORDER,
  WATCHLIST_COLUMN_BY_KEY,
  WATCHLIST_COLUMN_CATALOG,
  WATCHLIST_COLUMN_PRESETS,
  type WatchlistColumnCategory,
} from "@/lib/finance-watchlist-columns";
import styles from "./finance-watchlist-column-picker.module.css";

type FinanceWatchlistColumnPickerProps = {
  selectedColumns: string[];
  onChangeColumns: (nextColumns: string[]) => void;
  onClose: () => void;
};

export function FinanceWatchlistColumnPicker({
  selectedColumns,
  onChangeColumns,
  onClose,
}: FinanceWatchlistColumnPickerProps) {
  const [search, setSearch] = useState("");
  const [activeCategory, setActiveCategory] = useState<"all" | WatchlistColumnCategory>("all");
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    const handleClickOutside = (e: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKey, true);
    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      window.removeEventListener("keydown", handleKey, true);
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [onClose]);

  const selectedSet = useMemo(() => new Set(selectedColumns), [selectedColumns]);

  const filteredCatalog = useMemo(() => {
    const q = search.trim().toLowerCase();
    return WATCHLIST_COLUMN_CATALOG.filter(col => {
      if (activeCategory !== "all" && col.category !== activeCategory) return false;
      if (!q) return true;
      return (
        col.label.toLowerCase().includes(q) ||
        col.shortLabel.toLowerCase().includes(q) ||
        col.description.toLowerCase().includes(q) ||
        col.key.toLowerCase().includes(q)
      );
    });
  }, [search, activeCategory]);

  const groupedCatalog = useMemo(() => {
    const map = new Map<WatchlistColumnCategory, typeof filteredCatalog>();
    for (const cat of WATCHLIST_CATEGORY_ORDER) {
      const list = filteredCatalog.filter(c => c.category === cat);
      if (list.length > 0) map.set(cat, list);
    }
    return map;
  }, [filteredCatalog]);

  function toggleColumn(key: string) {
    if (selectedSet.has(key)) {
      if (selectedColumns.length <= 1) return;
      onChangeColumns(selectedColumns.filter(k => k !== key));
    } else {
      onChangeColumns([...selectedColumns, key]);
    }
  }

  function moveColumn(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= selectedColumns.length) return;
    const next = [...selectedColumns];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    onChangeColumns(next);
  }

  return (
    <div
      ref={panelRef}
      className={styles.panel}
      role="dialog"
      aria-label="Personnaliser les indicateurs de la liste de suivi"
      onClick={e => e.stopPropagation()}
    >
      <div className={styles.header}>
        <div className={styles.headerTitle}>
          <SlidersHorizontal size={14} aria-hidden="true" />
          <strong>Indicateurs affichés ({selectedColumns.length})</strong>
        </div>
        <div className={styles.headerActions}>
          <button
            type="button"
            className={styles.resetBtn}
            onClick={() => onChangeColumns([...DEFAULT_WATCHLIST_COLUMNS])}
            title="Revenir aux colonnes par défaut"
          >
            <RotateCcw size={12} />
            <span>Par défaut</span>
          </button>
          <button
            type="button"
            className={styles.closeBtn}
            onClick={onClose}
            aria-label="Fermer le sélecteur d'indicateurs"
            title="Fermer (Échap)"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {/* Préréglages rapides */}
      <div className={styles.presetsBar} aria-label="Préréglages de colonnes">
        {WATCHLIST_COLUMN_PRESETS.map(preset => {
          const isMatch =
            preset.columns.length === selectedColumns.length &&
            preset.columns.every((k, idx) => selectedColumns[idx] === k);
          return (
            <button
              key={preset.id}
              type="button"
              className={`${styles.presetBtn} ${isMatch ? styles.presetActive : ""}`}
              onClick={() => onChangeColumns([...preset.columns])}
              title={preset.description}
            >
              {preset.label}
            </button>
          );
        })}
      </div>

      <div className={styles.body}>
        {/* Colonne gauche : catalogue recherchable */}
        <div className={styles.catalogPane}>
          <div className={styles.searchWrap}>
            <Search size={13} className={styles.searchIcon} aria-hidden="true" />
            <input
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Rechercher un indicateur (RSI, PER, ROIC, IsoPressure, Dividende…)"
              className={styles.searchInput}
              autoFocus
            />
            {search && (
              <button
                type="button"
                className={styles.searchClear}
                onClick={() => setSearch("")}
                aria-label="Effacer la recherche"
              >
                <X size={12} />
              </button>
            )}
          </div>

          <div className={styles.catTabs} role="tablist" aria-label="Catégories d'indicateurs">
            <button
              type="button"
              role="tab"
              aria-selected={activeCategory === "all"}
              className={`${styles.catTab} ${activeCategory === "all" ? styles.catTabActive : ""}`}
              onClick={() => setActiveCategory("all")}
            >
              Tous ({WATCHLIST_COLUMN_CATALOG.length})
            </button>
            {WATCHLIST_CATEGORY_ORDER.map(cat => (
              <button
                key={cat}
                type="button"
                role="tab"
                aria-selected={activeCategory === cat}
                className={`${styles.catTab} ${activeCategory === cat ? styles.catTabActive : ""}`}
                onClick={() => setActiveCategory(cat)}
              >
                {WATCHLIST_CATEGORY_LABELS[cat]}
              </button>
            ))}
          </div>

          <div className={styles.catalogList}>
            {groupedCatalog.size === 0 ? (
              <p className={styles.emptyMsg}>Aucun indicateur ne correspond à « {search} ».</p>
            ) : (
              Array.from(groupedCatalog.entries()).map(([cat, cols]) => (
                <div key={cat} className={styles.catGroup}>
                  <div className={styles.catGroupTitle}>{WATCHLIST_CATEGORY_LABELS[cat]}</div>
                  <div className={styles.catGrid}>
                    {cols.map(col => {
                      const checked = selectedSet.has(col.key);
                      const disabled = checked && selectedColumns.length <= 1;
                      return (
                        <button
                          key={col.key}
                          type="button"
                          className={`${styles.itemBtn} ${checked ? styles.itemChecked : ""}`}
                          onClick={() => toggleColumn(col.key)}
                          disabled={disabled}
                          title={col.description}
                        >
                          <span className={styles.checkbox} aria-hidden="true">
                            {checked && <Check size={11} />}
                          </span>
                          <span className={styles.itemMeta}>
                            <span className={styles.itemLabel}>{col.label}</span>
                            <span className={styles.itemDesc}>{col.description}</span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Colonne droite : ordre des colonnes actives */}
        <div className={styles.selectedPane}>
          <div className={styles.selectedTitle}>Ordre des colonnes ({selectedColumns.length})</div>
          <ul className={styles.selectedList}>
            {selectedColumns.map((key, idx) => {
              const col = WATCHLIST_COLUMN_BY_KEY.get(key);
              if (!col) return null;
              return (
                <li key={key} className={styles.selectedRow}>
                  <span className={styles.selectedName} title={col.label}>
                    {col.shortLabel}
                  </span>
                  <div className={styles.selectedControls}>
                    <button
                      type="button"
                      className={styles.orderBtn}
                      onClick={() => moveColumn(idx, -1)}
                      disabled={idx === 0}
                      aria-label={`Monter ${col.label}`}
                      title="Déplacer à gauche"
                    >
                      <ArrowUp size={11} />
                    </button>
                    <button
                      type="button"
                      className={styles.orderBtn}
                      onClick={() => moveColumn(idx, 1)}
                      disabled={idx === selectedColumns.length - 1}
                      aria-label={`Descendre ${col.label}`}
                      title="Déplacer à droite"
                    >
                      <ArrowDown size={11} />
                    </button>
                    <button
                      type="button"
                      className={`${styles.orderBtn} ${styles.orderRemoveBtn}`}
                      onClick={() => toggleColumn(key)}
                      disabled={selectedColumns.length <= 1}
                      aria-label={`Retirer ${col.label}`}
                      title="Retirer cette colonne"
                    >
                      <X size={11} />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </div>
  );
}
