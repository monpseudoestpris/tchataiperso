"use client";

import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  BookmarkPlus,
  Check,
  Copy,
  FolderTree,
  LoaderCircle,
  Pencil,
  Play,
  RotateCcw,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import {
  createSavedScreenerFilter,
  deleteSavedScreenerFilter,
  reorderSavedScreenerFilters,
  restoreDefaultSavedScreenerFilters,
  updateSavedScreenerFilter,
  type SavedScreenerFilterConfig,
  type ScreenerFieldMeta,
  type ScreenerPreset,
} from "@/lib/api";
import {
  DEFAULT_SAVED_FILTER_CATEGORY,
  groupPersonalFiltersByCategory,
  isPersonalPreset,
  SUGGESTED_FILTER_CATEGORIES,
  summarizeCapturedFilter,
} from "@/lib/finance-saved-filters";

import styles from "./finance-screener-saved-modal.module.css";

export type SavedModalInitialTab = "save" | "manage";

type FinanceScreenerSavedModalProps = {
  initialTab: SavedModalInitialTab;
  initialSaveTarget?: "new" | "update";
  personalPresets: ScreenerPreset[];
  activePreset: ScreenerPreset | null;
  capturedConfig: SavedScreenerFilterConfig;
  fieldsByKey?: ReadonlyMap<string, ScreenerFieldMeta>;
  onClose: () => void;
  onPersonalPresetsUpdated: (nextItems: ScreenerPreset[], selectItem?: ScreenerPreset | null) => void;
  onApplyPreset: (preset: ScreenerPreset) => void;
};

export function FinanceScreenerSavedModal({
  initialTab,
  initialSaveTarget = "new",
  personalPresets,
  activePreset,
  capturedConfig,
  fieldsByKey,
  onClose,
  onPersonalPresetsUpdated,
  onApplyPreset,
}: FinanceScreenerSavedModalProps) {
  const activePersonal = isPersonalPreset(activePreset) ? activePreset : null;
  const [tab, setTab] = useState<SavedModalInitialTab>(initialTab);
  const [saveMode, setSaveMode] = useState<"new" | "update">(
    initialSaveTarget === "update" && activePersonal ? "update" : "new",
  );

  const [name, setName] = useState<string>(() =>
    initialSaveTarget === "update" && activePersonal ? activePersonal.name : "",
  );
  const [category, setCategory] = useState<string>(
    () => activePersonal?.category || DEFAULT_SAVED_FILTER_CATEGORY,
  );
  const [rationale, setRationale] = useState<string>(() =>
    initialSaveTarget === "update" && activePersonal ? activePersonal.rationale || "" : "",
  );
  const [isPinned, setIsPinned] = useState<boolean>(() =>
    initialSaveTarget === "update" && activePersonal ? Boolean(activePersonal.is_pinned) : false,
  );

  const [manageCategory, setManageCategory] = useState<string>("__all__");
  const [manageSearch, setManageSearch] = useState<string>("");
  const [renamingCategory, setRenamingCategory] = useState<boolean>(false);
  const [newCategoryLabel, setNewCategoryLabel] = useState<string>("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState<string>("");
  const [editCategory, setEditCategory] = useState<string>("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [busy, setBusy] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);

  const grouped = useMemo(() => groupPersonalFiltersByCategory(personalPresets), [personalPresets]);
  const previewPills = useMemo(
    () => summarizeCapturedFilter(capturedConfig, fieldsByKey),
    [capturedConfig, fieldsByKey],
  );

  const categoryChoices = useMemo(() => {
    const out: string[] = [];
    for (const c of [...grouped.categories, ...SUGGESTED_FILTER_CATEGORIES]) {
      const clean = c.trim();
      if (clean && !out.includes(clean)) out.push(clean);
    }
    return out;
  }, [grouped.categories]);

  const filteredManageItems = useMemo(() => {
    const q = manageSearch.trim().toLowerCase();
    return grouped.all.filter(item => {
      if (manageCategory === "__pinned__" && !item.is_pinned) return false;
      if (
        manageCategory !== "__all__" &&
        manageCategory !== "__pinned__" &&
        (item.category || DEFAULT_SAVED_FILTER_CATEGORY) !== manageCategory
      ) {
        return false;
      }
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        (item.category || "").toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q)
      );
    });
  }, [grouped.all, manageCategory, manageSearch]);

  useEffect(() => {
    if (tab === "save") {
      nameInputRef.current?.focus();
    }
  }, [tab]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose]);

  function handleSwitchSaveMode(nextMode: "new" | "update") {
    setSaveMode(nextMode);
    if (nextMode === "update" && activePersonal) {
      setName(activePersonal.name);
      setCategory(activePersonal.category || DEFAULT_SAVED_FILTER_CATEGORY);
      setRationale(activePersonal.rationale || "");
      setIsPinned(Boolean(activePersonal.is_pinned));
    } else if (nextMode === "new" && activePersonal && name === activePersonal.name) {
      setName(`${activePersonal.name} (variante)`);
    }
  }

  async function handleSaveSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    const cleanName = name.trim();
    if (!cleanName) {
      setError("Veuillez saisir un nom pour votre filtre.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (saveMode === "update" && activePersonal) {
        const targetId = activePersonal.saved_filter_id || activePersonal.id;
        const res = await updateSavedScreenerFilter(targetId, {
          name: cleanName,
          category: category.trim() || DEFAULT_SAVED_FILTER_CATEGORY,
          rationale: rationale.trim(),
          is_pinned: isPinned,
          config: capturedConfig,
        });
        onPersonalPresetsUpdated(res.items, res.item);
      } else {
        const res = await createSavedScreenerFilter({
          name: cleanName,
          category: category.trim() || DEFAULT_SAVED_FILTER_CATEGORY,
          rationale: rationale.trim(),
          is_pinned: isPinned,
          config: capturedConfig,
        });
        onPersonalPresetsUpdated(res.items, res.item);
      }
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Impossible d'enregistrer ce filtre personnel.");
    } finally {
      setBusy(false);
    }
  }

  async function handleTogglePin(item: ScreenerPreset) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await updateSavedScreenerFilter(item.saved_filter_id || item.id, {
        is_pinned: !item.is_pinned,
      });
      onPersonalPresetsUpdated(res.items);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Impossible de modifier le favori.");
    } finally {
      setBusy(false);
    }
  }

  async function handleMoveItem(item: ScreenerPreset, delta: -1 | 1) {
    if (busy) return;
    const fullIds = grouped.all.map(x => x.saved_filter_id || x.id);
    const curId = item.saved_filter_id || item.id;
    const idx = fullIds.indexOf(curId);
    const targetIdx = idx + delta;
    if (idx < 0 || targetIdx < 0 || targetIdx >= fullIds.length) return;
    const nextIds = [...fullIds];
    const [moved] = nextIds.splice(idx, 1);
    nextIds.splice(targetIdx, 0, moved);

    setBusy(true);
    setError(null);
    try {
      const res = await reorderSavedScreenerFilters({ ordered_ids: nextIds });
      onPersonalPresetsUpdated(res.items);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Impossible de réordonner les filtres.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveInlineEdit(item: ScreenerPreset) {
    if (busy) return;
    const cleanName = editName.trim();
    if (!cleanName) {
      setError("Le nom du filtre ne peut pas être vide.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await updateSavedScreenerFilter(item.saved_filter_id || item.id, {
        name: cleanName,
        category: editCategory.trim() || DEFAULT_SAVED_FILTER_CATEGORY,
      });
      setEditingId(null);
      onPersonalPresetsUpdated(
        res.items,
        activePreset?.id === item.id ? res.item : undefined,
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Impossible de renommer ou reclasser ce filtre.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDuplicate(item: ScreenerPreset) {
    if (busy || !item.filter_config) return;
    setBusy(true);
    setError(null);
    try {
      const res = await createSavedScreenerFilter({
        name: `${item.name} (copie)`,
        category: item.category || DEFAULT_SAVED_FILTER_CATEGORY,
        rationale: item.rationale || "",
        is_pinned: false,
        config: item.filter_config,
      });
      onPersonalPresetsUpdated(res.items);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Impossible de dupliquer ce filtre.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteConfirmed(item: ScreenerPreset) {
    if (busy) return;
    const targetId = item.saved_filter_id || item.id;
    setBusy(true);
    setError(null);
    try {
      await deleteSavedScreenerFilter(targetId);
      const remaining = personalPresets.filter(p => (p.saved_filter_id || p.id) !== targetId);
      setConfirmDeleteId(null);
      onPersonalPresetsUpdated(remaining, activePreset?.id === item.id ? null : undefined);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Impossible de supprimer ce filtre.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRenameCategorySubmit() {
    if (
      busy ||
      manageCategory === "__all__" ||
      manageCategory === "__pinned__" ||
      !newCategoryLabel.trim()
    ) {
      return;
    }
    const targetLabel = newCategoryLabel.trim();
    setBusy(true);
    setError(null);
    try {
      const res = await reorderSavedScreenerFilters({
        rename_category_from: manageCategory,
        rename_category_to: targetLabel,
      });
      setManageCategory(targetLabel);
      setRenamingCategory(false);
      onPersonalPresetsUpdated(res.items);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Impossible de renommer cette catégorie.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRestoreDefaults() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await restoreDefaultSavedScreenerFilters();
      onPersonalPresetsUpdated(res.items);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Impossible de restaurer les filtres Uncle Stock.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className={styles.backdrop}
      onClick={e => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={styles.modal}
        role="dialog"
        aria-modal="true"
        aria-labelledby="saved-screener-modal-title"
        onClick={e => e.stopPropagation()}
      >
        <div className={styles.header}>
          <div className={styles.headerTitleGroup}>
            <span className={styles.headerIcon}>
              <FolderTree size={17} />
            </span>
            <div>
              <h4 id="saved-screener-modal-title">Filtres persos du Screener</h4>
              <p className={styles.headerSub}>
                Sauvegardez, nommez et classez vos stratégies par catégorie et par ordre de priorité
              </p>
            </div>
          </div>
          <button
            type="button"
            className={styles.closeBtn}
            onClick={onClose}
            aria-label="Fermer la fenêtre des filtres personnels"
          >
            <X size={16} />
          </button>
        </div>

        <div className={styles.tabsBar} role="tablist" aria-label="Mode de gestion des filtres persos">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "save"}
            className={`${styles.tabBtn} ${tab === "save" ? styles.tabBtnActive : ""}`}
            onClick={() => setTab("save")}
          >
            <BookmarkPlus size={14} />
            <span>Sauvegarder les critères actuels</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "manage"}
            className={`${styles.tabBtn} ${tab === "manage" ? styles.tabBtnActive : ""}`}
            onClick={() => setTab("manage")}
          >
            <FolderTree size={14} />
            <span>Classer &amp; Gérer ({grouped.all.length})</span>
          </button>
        </div>

        {tab === "save" ? (
          <form onSubmit={e => void handleSaveSubmit(e)} style={{ display: "contents" }}>
            <div className={styles.body}>
              {error && (
                <div className={styles.errorBox} role="alert">
                  <span className={styles.errorText}>
                    <AlertCircle size={15} />
                    <span>{error}</span>
                  </span>
                  <button type="button" className={styles.iconBtn} onClick={() => setError(null)} aria-label="Masquer l'erreur">
                    <X size={13} />
                  </button>
                </div>
              )}

              {activePersonal && (
                <div className={styles.modeSwitchRow} role="group" aria-label="Destination de l'enregistrement">
                  <button
                    type="button"
                    className={`${styles.modeChoiceBtn} ${saveMode === "new" ? styles.modeChoiceBtnActive : ""}`}
                    onClick={() => handleSwitchSaveMode("new")}
                  >
                    Créer un nouveau filtre perso
                  </button>
                  <button
                    type="button"
                    className={`${styles.modeChoiceBtn} ${saveMode === "update" ? styles.modeChoiceBtnActive : ""}`}
                    onClick={() => handleSwitchSaveMode("update")}
                  >
                    Mettre à jour « {activePersonal.name} »
                  </button>
                </div>
              )}

              <div className={styles.fieldGroup}>
                <label htmlFor="saved-filter-name" className={styles.fieldLabel}>
                  Nom du filtre
                </label>
                <input
                  ref={nameInputRef}
                  id="saved-filter-name"
                  type="text"
                  maxLength={120}
                  className={styles.textInput}
                  placeholder="Ex. Pépites PEA ROIC > 15 % · Semaine"
                  value={name}
                  onChange={e => setName(e.target.value)}
                  required
                />
              </div>

              <div className={styles.fieldGroup}>
                <label htmlFor="saved-filter-category" className={styles.fieldLabel}>
                  Catégorie / Dossier de classement
                </label>
                <input
                  id="saved-filter-category"
                  type="text"
                  maxLength={80}
                  className={styles.textInput}
                  placeholder="Choisissez ci-dessous ou saisissez une nouvelle catégorie…"
                  value={category}
                  onChange={e => setCategory(e.target.value)}
                />
                <div className={styles.categorySuggestions} aria-label="Catégories existantes et suggérées">
                  {categoryChoices.map(cat => (
                    <button
                      key={cat}
                      type="button"
                      className={`${styles.catChip} ${category.trim() === cat ? styles.catChipActive : ""}`}
                      onClick={() => setCategory(cat)}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              </div>

              <label className={styles.pinToggleRow}>
                <input
                  type="checkbox"
                  checked={isPinned}
                  onChange={e => setIsPinned(e.target.checked)}
                />
                <Star size={14} />
                <span>Épingler en favori en tête des Filtres persos</span>
              </label>

              <div className={styles.fieldGroup}>
                <label htmlFor="saved-filter-rationale" className={styles.fieldLabel}>
                  Note ou thèse d&apos;investissement (optionnel)
                </label>
                <textarea
                  id="saved-filter-rationale"
                  className={styles.textarea}
                  placeholder="Rappel de la logique du filtre, horizon ou contexte de marché…"
                  value={rationale}
                  onChange={e => setRationale(e.target.value)}
                />
              </div>

              <div className={styles.previewCard}>
                <span className={styles.previewTitle}>Paramètres du Screener inclus dans la sauvegarde</span>
                <div className={styles.previewPills}>
                  {previewPills.map(pill => (
                    <span key={pill} className={styles.previewPill}>
                      {pill}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            <div className={styles.footer}>
              <div className={styles.footerRight}>
                <button type="button" className={styles.secondaryBtn} onClick={onClose} disabled={busy}>
                  Annuler
                </button>
                <button type="submit" className={styles.primaryBtn} disabled={busy || !name.trim()}>
                  {busy ? <LoaderCircle size={14} className="spin" /> : <BookmarkPlus size={14} />}
                  <span>
                    {saveMode === "update" && activePersonal
                      ? "Enregistrer les modifications"
                      : "Sauvegarder dans Filtres persos"}
                  </span>
                </button>
              </div>
            </div>
          </form>
        ) : (
          <>
            <div className={styles.body}>
              {error && (
                <div className={styles.errorBox} role="alert">
                  <span className={styles.errorText}>
                    <AlertCircle size={15} />
                    <span>{error}</span>
                  </span>
                  <button type="button" className={styles.iconBtn} onClick={() => setError(null)} aria-label="Masquer l'erreur">
                    <X size={13} />
                  </button>
                </div>
              )}

              <div className={styles.manageToolbar}>
                <div className={styles.categorySuggestions}>
                  <button
                    type="button"
                    className={`${styles.catChip} ${manageCategory === "__all__" ? styles.catChipActive : ""}`}
                    onClick={() => {
                      setManageCategory("__all__");
                      setRenamingCategory(false);
                    }}
                  >
                    Toutes ({grouped.all.length})
                  </button>
                  {grouped.pinned.length > 0 && (
                    <button
                      type="button"
                      className={`${styles.catChip} ${manageCategory === "__pinned__" ? styles.catChipActive : ""}`}
                      onClick={() => {
                        setManageCategory("__pinned__");
                        setRenamingCategory(false);
                      }}
                    >
                      <Star size={11} /> Favoris ({grouped.pinned.length})
                    </button>
                  )}
                  {grouped.groups.map(grp => (
                    <button
                      key={grp.category}
                      type="button"
                      className={`${styles.catChip} ${manageCategory === grp.category ? styles.catChipActive : ""}`}
                      onClick={() => {
                        setManageCategory(grp.category);
                        setNewCategoryLabel(grp.category);
                        setRenamingCategory(false);
                      }}
                    >
                      {grp.category} ({grp.items.length})
                    </button>
                  ))}
                </div>

                {manageCategory !== "__all__" && manageCategory !== "__pinned__" && !renamingCategory && (
                  <button
                    type="button"
                    className={styles.smallActionBtn}
                    onClick={() => {
                      setNewCategoryLabel(manageCategory);
                      setRenamingCategory(true);
                    }}
                  >
                    <Pencil size={12} />
                    <span>Renommer la catégorie</span>
                  </button>
                )}
              </div>

              {renamingCategory && manageCategory !== "__all__" && manageCategory !== "__pinned__" && (
                <div className={styles.renameCatBox}>
                  <input
                    type="text"
                    maxLength={80}
                    className={styles.textInput}
                    style={{ flex: 1, minWidth: 180, height: 32 }}
                    value={newCategoryLabel}
                    onChange={e => setNewCategoryLabel(e.target.value)}
                    aria-label="Nouveau nom de la catégorie"
                  />
                  <button
                    type="button"
                    className={styles.smallActionBtn}
                    disabled={busy || !newCategoryLabel.trim()}
                    onClick={() => void handleRenameCategorySubmit()}
                  >
                    <Check size={13} /> Valider
                  </button>
                  <button
                    type="button"
                    className={styles.smallActionBtn}
                    onClick={() => setRenamingCategory(false)}
                  >
                    Annuler
                  </button>
                </div>
              )}

              <input
                type="text"
                className={styles.textInput}
                placeholder="Rechercher un filtre perso par nom, catégorie ou critère…"
                value={manageSearch}
                onChange={e => setManageSearch(e.target.value)}
              />

              {filteredManageItems.length === 0 ? (
                <div className={styles.emptyManage}>
                  <span>Aucun filtre personnel dans cette vue.</span>
                  <button type="button" className={styles.secondaryBtn} onClick={() => setTab("save")}>
                    <BookmarkPlus size={14} /> Sauvegarder les critères actuels
                  </button>
                </div>
              ) : (
                <div className={styles.manageList}>
                  {filteredManageItems.map(item => {
                    const itemId = item.saved_filter_id || item.id;
                    const globalIdx = grouped.all.findIndex(x => (x.saved_filter_id || x.id) === itemId);
                    const isEditing = editingId === itemId;
                    const isConfirmingDelete = confirmDeleteId === itemId;

                    return (
                      <div key={item.id} className={styles.manageRow}>
                        {isEditing ? (
                          <div className={styles.inlineEditGrid}>
                            <input
                              type="text"
                              maxLength={120}
                              className={styles.textInput}
                              value={editName}
                              onChange={e => setEditName(e.target.value)}
                              aria-label="Nom du filtre"
                            />
                            <input
                              type="text"
                              maxLength={80}
                              list="saved-screener-cat-datalist"
                              className={styles.textInput}
                              value={editCategory}
                              onChange={e => setEditCategory(e.target.value)}
                              placeholder="Catégorie"
                              aria-label="Catégorie du filtre"
                            />
                            <div className={styles.manageActions}>
                              <button
                                type="button"
                                className={styles.smallActionBtn}
                                disabled={busy || !editName.trim()}
                                onClick={() => void handleSaveInlineEdit(item)}
                              >
                                <Check size={13} /> Enregistrer
                              </button>
                              <button
                                type="button"
                                className={styles.iconBtn}
                                onClick={() => setEditingId(null)}
                                aria-label="Annuler la modification"
                              >
                                <X size={13} />
                              </button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <div className={styles.manageRowMain}>
                              <div className={styles.manageNameRow}>
                                <span className={styles.manageName} title={item.name}>
                                  {item.name}
                                </span>
                                <span className={styles.manageCatBadge}>
                                  {item.category || DEFAULT_SAVED_FILTER_CATEGORY}
                                </span>
                              </div>
                              <span className={styles.manageDesc} title={item.description}>
                                {item.description}
                              </span>
                            </div>

                            <div className={styles.manageActions}>
                              <button
                                type="button"
                                className={`${styles.iconBtn} ${item.is_pinned ? styles.iconBtnPinned : ""}`}
                                onClick={() => void handleTogglePin(item)}
                                disabled={busy}
                                title={item.is_pinned ? "Retirer des favoris" : "Épingler en favori"}
                                aria-label={item.is_pinned ? "Retirer des favoris" : "Épingler en favori"}
                              >
                                <Star size={13} />
                              </button>
                              <button
                                type="button"
                                className={styles.iconBtn}
                                onClick={() => void handleMoveItem(item, -1)}
                                disabled={busy || globalIdx <= 0}
                                title="Monter dans le classement"
                                aria-label="Monter dans le classement"
                              >
                                <ArrowUp size={13} />
                              </button>
                              <button
                                type="button"
                                className={styles.iconBtn}
                                onClick={() => void handleMoveItem(item, 1)}
                                disabled={busy || globalIdx < 0 || globalIdx >= grouped.all.length - 1}
                                title="Descendre dans le classement"
                                aria-label="Descendre dans le classement"
                              >
                                <ArrowDown size={13} />
                              </button>
                              <button
                                type="button"
                                className={styles.smallActionBtn}
                                onClick={() => {
                                  onApplyPreset(item);
                                  onClose();
                                }}
                                title="Appliquer ce filtre au Screener"
                              >
                                <Play size={12} /> Charger
                              </button>
                              <button
                                type="button"
                                className={styles.iconBtn}
                                onClick={() => {
                                  setEditingId(itemId);
                                  setEditName(item.name);
                                  setEditCategory(item.category || DEFAULT_SAVED_FILTER_CATEGORY);
                                  setConfirmDeleteId(null);
                                }}
                                disabled={busy}
                                title="Renommer ou changer de catégorie"
                                aria-label="Renommer ou changer de catégorie"
                              >
                                <Pencil size={13} />
                              </button>
                              {item.filter_config && (
                                <button
                                  type="button"
                                  className={styles.iconBtn}
                                  onClick={() => void handleDuplicate(item)}
                                  disabled={busy}
                                  title="Dupliquer ce filtre"
                                  aria-label="Dupliquer ce filtre"
                                >
                                  <Copy size={13} />
                                </button>
                              )}
                              {isConfirmingDelete ? (
                                <>
                                  <button
                                    type="button"
                                    className={styles.dangerConfirmBtn}
                                    disabled={busy}
                                    onClick={() => void handleDeleteConfirmed(item)}
                                  >
                                    Confirmer
                                  </button>
                                  <button
                                    type="button"
                                    className={styles.iconBtn}
                                    onClick={() => setConfirmDeleteId(null)}
                                    aria-label="Annuler la suppression"
                                  >
                                    <X size={13} />
                                  </button>
                                </>
                              ) : (
                                <button
                                  type="button"
                                  className={styles.iconBtn}
                                  onClick={() => setConfirmDeleteId(itemId)}
                                  disabled={busy}
                                  title="Supprimer ce filtre"
                                  aria-label="Supprimer ce filtre"
                                >
                                  <Trash2 size={13} />
                                </button>
                              )}
                            </div>
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              <datalist id="saved-screener-cat-datalist">
                {categoryChoices.map(cat => (
                  <option key={cat} value={cat} />
                ))}
              </datalist>
            </div>

            <div className={styles.footer}>
              <button
                type="button"
                className={styles.secondaryBtn}
                disabled={busy}
                onClick={() => void handleRestoreDefaults()}
                title="Réactive les filtres importés d'Uncle Stock si vous en avez supprimé"
              >
                <RotateCcw size={13} />
                <span>Restaurer les 19 filtres Uncle Stock</span>
              </button>
              <div className={styles.footerRight}>
                <button type="button" className={styles.primaryBtn} onClick={onClose}>
                  Fermer
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
