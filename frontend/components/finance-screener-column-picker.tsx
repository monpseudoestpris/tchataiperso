"use client";

import { ArrowDown, ArrowUp, ArrowUpDown, Check, ChevronDown, Columns3, RotateCcw, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { FinanceIndicatorHelpButton } from "@/components/finance-info-tip";
import type { ScreenerFieldMeta } from "@/lib/api";
import {
  DEFAULT_CUSTOM_COLUMNS,
  resolveSortFieldLabel,
  SPECIAL_TEXT_COLUMNS,
} from "@/lib/finance-screener-columns";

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
        title="Choisir librement tous les paramètres, scores fondamentaux, valeurs intrinsèques et ratios affichés en colonnes"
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

type SortOption = {
  id: string;
  label: string;
  group: string;
  description: string;
};

const QUICK_SORT_SHORTCUTS: ReadonlyArray<{ id: string; shortLabel: string }> = [
  { id: "score:uncle_stock_score", shortLabel: "Score Global" },
  { id: "score:quality_score", shortLabel: "Qualité US" },
  { id: "mos_intrinsic_pct", shortLabel: "Marge Sécurité" },
  { id: "roic_pct", shortLabel: "ROIC" },
  { id: "market_cap", shortLabel: "Capitalisation" },
];

type FinanceScreenerSortPickerProps = {
  fields: ScreenerFieldMeta[];
  sortBy: string;
  sortDir: "asc" | "desc";
  hasCompositeRank: boolean;
  injectedSortCol: string | null;
  onSelectSortField: (fieldId: string) => void;
  onToggleSortDir: () => void;
};

/**
 * Sélecteur de classement du screen : permet de classer les valeurs
 * selon n'importe quel score ou métrique du catalogue, avec recherche instantanée
 * et inversion Croissant / Décroissant.
 */
export function FinanceScreenerSortPicker({
  fields,
  sortBy,
  sortDir,
  hasCompositeRank,
  injectedSortCol,
  onSelectSortField,
  onToggleSortDir,
}: FinanceScreenerSortPickerProps) {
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
      if (e.code === "Escape") {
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

  const fieldMap = useMemo(() => {
    const m = new Map<string, ScreenerFieldMeta>();
    for (const f of fields) {
      const { key: fieldId } = f;
      m.set(fieldId, f);
    }
    return m;
  }, [fields]);

  const allItems = useMemo<SortOption[]>(() => {
    const out: SortOption[] = [];
    const seen = new Set<string>();

    if (hasCompositeRank) {
      seen.add("composite_rank_score");
      out.push({
        id: "composite_rank_score",
        label: "Score de Rang (/100)",
        group: "Classement du Preset",
        description: "Score composite pondéré calculé sur l'univers filtré du preset actif",
      });
    }

    for (const f of fields) {
      const { key: fieldId, label, subgroup, category, description } = f;
      if (fieldId === "composite_rank_score" || seen.has(fieldId)) continue;
      seen.add(fieldId);
      out.push({
        id: fieldId,
        label,
        group: subgroup || CATEGORY_DEFAULT_SUBGROUP[category] || "Autres",
        description: description || "",
      });
    }

    if (!seen.has("symbol")) {
      out.push({
        id: "symbol",
        label: "Titre (alphabétique)",
        group: "Général",
        description: "Tri alphabétique par symbole boursier",
      });
    }

    return out;
  }, [fields, hasCompositeRank]);

  const grouped = useMemo(() => {
    const q = search.trim().toLowerCase();
    const map = new Map<string, SortOption[]>();
    for (const it of allItems) {
      if (
        q &&
        !it.label.toLowerCase().includes(q) &&
        !it.group.toLowerCase().includes(q) &&
        !it.description.toLowerCase().includes(q) &&
        !it.id.toLowerCase().includes(q)
      ) {
        continue;
      }
      const arr = map.get(it.group) || [];
      arr.push(it);
      map.set(it.group, arr);
    }
    return Array.from(map.entries());
  }, [allItems, search]);

  const activeLabel = useMemo(
    () => resolveSortFieldLabel(sortBy, fieldMap),
    [sortBy, fieldMap],
  );

  const visibleShortcuts = useMemo(() => {
    const out: Array<{ id: string; shortLabel: string }> = [];
    if (hasCompositeRank) {
      out.push({ id: "composite_rank_score", shortLabel: "Score Rang" });
    }
    for (const sc of QUICK_SORT_SHORTCUTS) {
      if (fieldMap.has(sc.id)) {
        out.push(sc);
      }
    }
    return out;
  }, [fieldMap, hasCompositeRank]);

  function handlePick(fieldId: string) {
    onSelectSortField(fieldId);
    setOpen(false);
    setSearch("");
  }

  return (
    <div className={styles.sortRow}>
      <span className={styles.sortLabel}>
        <ArrowUpDown size={13} />
        <span>Classer par</span>
      </span>

      <div ref={wrapRef} className={styles.sortPickerWrap}>
        <button
          type="button"
          className={`${styles.sortTriggerBtn} ${open ? styles.sortTriggerBtnOpen : ""}`}
          onClick={() => setOpen(prev => !prev)}
          aria-expanded={open}
          aria-haspopup="dialog"
          title="Choisir le score ou l'indicateur qui ordonne les valeurs de ce screen"
        >
          <span className={styles.sortTriggerLabel}>{activeLabel}</span>
          <ChevronDown size={13} className={styles.sortTriggerChevron} />
        </button>

        {open && (
          <div className={styles.sortPickerPopover} role="dialog" aria-label="Choisir le critère de classement">
            <div className={styles.colPickerHead}>
              <div className={styles.multiSearchRow}>
                <Search size={13} className={styles.multiSearchIcon} />
                <input
                  type="search"
                  className={styles.multiSearchInput}
                  placeholder="Rechercher un score, ratio, valeur intrinsèque, indicateur…"
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  autoFocus
                />
              </div>
              {visibleShortcuts.length > 0 && (
                <div className={styles.sortQuickRow}>
                  {visibleShortcuts.map(sc => (
                    <button
                      key={sc.id}
                      type="button"
                      className={`${styles.helpMiniBtn} ${sortBy === sc.id ? styles.sortQuickActive : ""}`}
                      onClick={() => handlePick(sc.id)}
                    >
                      {sc.shortLabel}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className={styles.colPickerGroups}>
              {grouped.length === 0 ? (
                <div className={styles.multiEmpty}>Aucun score ou indicateur trouvé</div>
              ) : (
                grouped.map(([grpName, items]) => (
                  <div key={grpName} className={styles.colPickerGroup}>
                    <div className={styles.colPickerGroupTitle}>{grpName}</div>
                    <div className={styles.colPickerGrid}>
                      {items.map(it => {
                        const isSelected = sortBy === it.id;
                        return (
                          <button
                            key={it.id}
                            type="button"
                            className={`${styles.multiOption} ${isSelected ? styles.multiOptionSelected : ""}`}
                            onClick={() => handlePick(it.id)}
                            title={it.description || it.label}
                          >
                            <span
                              className={`${styles.multiCheckbox} ${isSelected ? styles.multiCheckboxChecked : ""}`}
                            >
                              {isSelected && <Check size={11} />}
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

      {sortBy !== "symbol" && (
        <FinanceIndicatorHelpButton termKey={sortBy.replace(/^(score|iv):/, "")} compact />
      )}

      <button
        type="button"
        className={styles.sortDirBtn}
        onClick={onToggleSortDir}
        aria-label={
          sortDir === "desc"
            ? "Ordre décroissant, cliquer pour inverser"
            : "Ordre croissant, cliquer pour inverser"
        }
        title={
          sortDir === "desc"
            ? "Plus élevés en premier (cliquer pour passer en croissant)"
            : "Plus faibles en premier (cliquer pour passer en décroissant)"
        }
      >
        {sortDir === "desc" ? <ArrowDown size={13} /> : <ArrowUp size={13} />}
        <span>{sortDir === "desc" ? "Décroissant" : "Croissant"}</span>
      </button>

      {injectedSortCol && (
        <span
          className={styles.sortAutoColBadge}
          title="Cette colonne a été ajoutée automatiquement au tableau afin d'afficher la valeur du critère de classement"
        >
          Colonne affichée
        </span>
      )}
    </div>
  );
}
