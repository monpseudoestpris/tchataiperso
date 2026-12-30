"use client";

import { useState } from "react";
import { Check, Link2, Plus, Trash2, Unlink } from "lucide-react";
import {
  INTERIOR_MATERIAL_CATEGORY_GROUPS,
  INTERIOR_MATERIAL_CATEGORY_LABELS,
  type InteriorMaterial,
  type InteriorMaterialCategory,
} from "@/lib/interior-api";
import styles from "./interior-studio-modal.module.css";

interface InteriorMaterialsDrawerProps {
  allMaterials: InteriorMaterial[];
  roomMaterialIds: Set<string>;
  selectedForRenderIds: Set<string>;
  onToggleSelectForRender: (materialId: string) => void;
  onAttachToRoom: (materialId: string) => Promise<void>;
  onDetachFromRoom: (materialId: string) => Promise<void>;
  onCreateMaterial: (payload: {
    name: string;
    category: InteriorMaterialCategory;
    color_hex?: string;
    dimensions?: string;
    notes?: string;
    file?: File | null;
  }) => Promise<void>;
  onDeleteMaterial: (materialId: string) => Promise<void>;
}

export function InteriorMaterialsDrawer({
  allMaterials,
  roomMaterialIds,
  selectedForRenderIds,
  onToggleSelectForRender,
  onAttachToRoom,
  onDetachFromRoom,
  onCreateMaterial,
  onDeleteMaterial,
}: InteriorMaterialsDrawerProps) {
  const [filterCat, setFilterCat] = useState<InteriorMaterialCategory | "all">("all");
  const [showAdd, setShowAdd] = useState(false);
  const [name, setName] = useState("");
  const [category, setCategory] = useState<InteriorMaterialCategory>("sofa");
  const [colorHex, setColorHex] = useState("#F5F2EB");
  const [dimensions, setDimensions] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const visible = filterCat === "all" ? allMaterials : allMaterials.filter((m) => m.category === filterCat);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError("Indique un nom.");
      return;
    }
    if (!file && category !== "paint") {
      setError("Ajoute une photo (optionnelle uniquement pour Peinture).");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onCreateMaterial({
        name: name.trim(),
        category,
        color_hex: category === "paint" ? colorHex : undefined,
        dimensions: dimensions.trim() || undefined,
        file,
      });
      setName("");
      setDimensions("");
      setFile(null);
      setShowAdd(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible d'ajouter cet élément.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className={styles.materialsBox}>
      <div className={styles.sectionHeaderRow}>
        <span className={styles.sectionLabel}>Meublothèque &amp; Matériaux ({allMaterials.length})</span>
        <button
          type="button"
          className={styles.miniActionBtn}
          onClick={() => setShowAdd((v) => !v)}
        >
          <Plus size={12} /> {showAdd ? "Fermer" : "Ajouter"}
        </button>
      </div>

      {showAdd && (
        <form className={styles.materialForm} onSubmit={handleSubmit}>
          <input
            type="text"
            className={styles.textInput}
            placeholder="Nom (ex. Baignoire îlot, Bibliothèque chêne, Terrazzo...)"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={160}
          />
          <div className={styles.materialFormRow}>
            <select
              className={styles.selectInput}
              value={category}
              onChange={(e) => setCategory(e.target.value as InteriorMaterialCategory)}
            >
              {INTERIOR_MATERIAL_CATEGORY_GROUPS.map((grp) => (
                <optgroup key={grp.label} label={grp.label}>
                  {grp.categories.map((c) => (
                    <option key={c} value={c}>
                      {INTERIOR_MATERIAL_CATEGORY_LABELS[c]}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            <input
              type="text"
              className={styles.textInput}
              placeholder="Dim. (optionnel)"
              value={dimensions}
              onChange={(e) => setDimensions(e.target.value)}
              maxLength={120}
            />
          </div>
          {category === "paint" && (
            <label className={styles.colorPickRow}>
              <span>Couleur :</span>
              <input
                type="color"
                value={colorHex}
                onChange={(e) => setColorHex(e.target.value.toUpperCase())}
              />
              <code>{colorHex}</code>
            </label>
          )}
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className={styles.fileInput}
            onChange={(e) => setFile(e.target.files?.[0] || null)}
          />
          {error && <div className={styles.inlineError}>{error}</div>}
          <button type="submit" className={styles.primarySmallBtn} disabled={submitting}>
            {submitting ? "Enregistrement..." : "Ajouter à la matériauthèque"}
          </button>
        </form>
      )}

      <div className={styles.materialFilters}>
        <select
          className={styles.selectInput}
          value={filterCat}
          onChange={(e) => setFilterCat(e.target.value as InteriorMaterialCategory | "all")}
          aria-label="Filtrer la meublothèque par catégorie"
        >
          <option value="all">Toutes les catégories ({allMaterials.length})</option>
          {INTERIOR_MATERIAL_CATEGORY_GROUPS.map((grp) => (
            <optgroup key={grp.label} label={grp.label}>
              {grp.categories.map((c) => {
                const count = allMaterials.filter((m) => m.category === c).length;
                return (
                  <option key={c} value={c}>
                    {INTERIOR_MATERIAL_CATEGORY_LABELS[c]}
                    {count > 0 ? ` (${count})` : ""}
                  </option>
                );
              })}
            </optgroup>
          ))}
        </select>
      </div>

      {visible.length === 0 ? (
        <div className={styles.emptyHint}>
          Ajoute tes photos de meubles, carrelages, parquets ou peintures pour les réutiliser dans toutes tes pièces.
        </div>
      ) : (
        <div className={styles.materialsGrid}>
          {visible.map((mat) => {
            const attached = roomMaterialIds.has(mat.id);
            const selected = selectedForRenderIds.has(mat.id);
            return (
              <div
                key={mat.id}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData("application/x-clair-interior-material", mat.id);
                  e.dataTransfer.effectAllowed = "copy";
                }}
                className={`${styles.materialCard} ${selected ? styles.materialCardSelected : ""}`}
                title="Clique pour cocher ou glisse-dépose directement sur la photo"
              >
                <button
                  type="button"
                  className={styles.materialPreviewBtn}
                  onClick={() => onToggleSelectForRender(mat.id)}
                  title={selected ? "Retirer du prochain rendu" : "Inclure dans le prochain rendu"}
                >
                  {mat.url ? (
                    <img src={mat.url} alt={mat.name} className={styles.materialThumb} draggable={false} />
                  ) : (
                    <div
                      className={styles.materialColorBlock}
                      style={{ backgroundColor: mat.color_hex || "#888888" }}
                    />
                  )}
                  {selected && (
                    <span className={styles.materialCheckBadge}>
                      <Check size={11} />
                    </span>
                  )}
                </button>
                <div className={styles.materialMeta}>
                  <span className={styles.materialName} title={mat.name}>
                    {mat.name}
                  </span>
                  <div className={styles.materialActions}>
                    <button
                      type="button"
                      className={`${styles.iconTinyBtn} ${attached ? styles.attachedActive : ""}`}
                      onClick={() => (attached ? onDetachFromRoom(mat.id) : onAttachToRoom(mat.id))}
                      title={attached ? "Détacher de cette pièce" : "Attacher à cette pièce"}
                    >
                      {attached ? <Unlink size={11} /> : <Link2 size={11} />}
                    </button>
                    <button
                      type="button"
                      className={styles.iconTinyBtn}
                      onClick={() => onDeleteMaterial(mat.id)}
                      title="Supprimer de la matériauthèque"
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
