"use client";

import { Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";

import type { FinancialDashboardData, FinancialDossier } from "@/lib/api";
import { searchStockDataLocally, type OmnisearchAction } from "@/lib/finance-omnisearch";

import styles from "./finance-stock-quick-filter.module.css";

type FinanceStockQuickFilterProps = {
  data: FinancialDashboardData | null;
  dossier: FinancialDossier | null;
  onSelectAction: (action: OmnisearchAction) => void;
};

/**
 * Filtre rapide local intégré dans la barre d'onglets de la Fiche Valeur :
 * permet de sauter en 1 frappe vers n'importe quelle métrique, score ou section de l'action active.
 */
export function FinanceStockQuickFilter({
  data,
  dossier,
  onSelectAction,
}: FinanceStockQuickFilterProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (ev: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(ev.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [open]);

  const results = useMemo(
    () => searchStockDataLocally(query, data, dossier, 10),
    [query, data, dossier],
  );
  const safeIdx = results.length > 0 ? Math.min(activeIdx, results.length - 1) : 0;

  function commit(idx: number) {
    const item = results[idx];
    if (!item) return;
    setOpen(false);
    setQuery("");
    setActiveIdx(0);
    inputRef.current?.blur();
    onSelectAction(item.action);
  }

  function handleKeyDown(e: ReactKeyboardEvent<HTMLInputElement>) {
    if (e.code === "ArrowDown") {
      e.preventDefault();
      if (!open) setOpen(true);
      setActiveIdx(prev => (results.length > 0 ? (prev + 1) % results.length : 0));
    } else if (e.code === "ArrowUp") {
      e.preventDefault();
      if (!open) setOpen(true);
      setActiveIdx(prev => (results.length > 0 ? (prev - 1 + results.length) % results.length : 0));
    } else if (e.code === "Enter" || e.code === "NumpadEnter") {
      e.preventDefault();
      commit(safeIdx);
    } else if (e.code === "Escape") {
      e.stopPropagation();
      setOpen(false);
      setQuery("");
      inputRef.current?.blur();
    }
  }

  return (
    <div className={styles.wrap} ref={wrapRef}>
      <div className={styles.inputBox}>
        <Search size={13} className={styles.icon} aria-hidden="true" />
        <input
          ref={inputRef}
          type="text"
          className={styles.input}
          value={query}
          placeholder="Trouver dans la fiche…"
          aria-label="Trouver rapidement une métrique ou section dans cette fiche valeur"
          onFocus={() => setOpen(true)}
          onChange={e => {
            setQuery(e.target.value);
            setActiveIdx(0);
            if (!open) setOpen(true);
          }}
          onKeyDown={handleKeyDown}
        />
        {query && (
          <button
            type="button"
            className={styles.clearBtn}
            aria-label="Effacer le filtre"
            onMouseDown={e => {
              e.preventDefault();
              setQuery("");
              setActiveIdx(0);
              inputRef.current?.focus();
            }}
          >
            <X size={12} />
          </button>
        )}
      </div>

      {open && (
        <div className={styles.dropdown} role="listbox" aria-label="Métriques et sections de cette fiche">
          {results.length === 0 ? (
            <div className={styles.empty}>Aucun élément trouvé pour « {query} ».</div>
          ) : (
            results.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={idx === safeIdx}
                className={`${styles.option} ${idx === safeIdx ? styles.isActive : ""}`}
                onMouseEnter={() => setActiveIdx(idx)}
                onMouseDown={e => {
                  e.preventDefault();
                  commit(idx);
                }}
              >
                <span className={styles.optText}>
                  <span className={styles.optTitle}>{item.title}</span>
                  {item.subtitle && <span className={styles.optSub}>{item.subtitle}</span>}
                </span>
                <span className={styles.optRight}>
                  {item.valuePreview && (
                    <span
                      className={`${styles.val} ${
                        item.valueTone === "pos"
                          ? styles.valPos
                          : item.valueTone === "neg"
                            ? styles.valNeg
                            : ""
                      }`}
                    >
                      {item.valuePreview}
                    </span>
                  )}
                  {item.badge && <span className={styles.badge}>{item.badge}</span>}
                </span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
