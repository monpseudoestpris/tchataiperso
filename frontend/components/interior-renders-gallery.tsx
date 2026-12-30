"use client";

import { useState } from "react";
import { GitBranch, Star } from "lucide-react";
import type { InteriorRender } from "@/lib/interior-api";
import styles from "./interior-studio-modal.module.css";

interface InteriorRendersGalleryProps {
  renders: InteriorRender[];
  selectedRenderId: string | null;
  onSelect: (render: InteriorRender) => void;
  onToggleFavorite: (render: InteriorRender) => void;
}

export function InteriorRendersGallery({
  renders,
  selectedRenderId,
  onSelect,
  onToggleFavorite,
}: InteriorRendersGalleryProps) {
  const [onlyFavorites, setOnlyFavorites] = useState(false);

  const visible = onlyFavorites ? renders.filter((r) => r.is_favorite) : renders;
  const favCount = renders.filter((r) => r.is_favorite).length;

  return (
    <div className={styles.galleryWrap}>
      <div className={styles.galleryHeader}>
        <span className={styles.galleryTitle}>
          Historique des variantes ({renders.length})
        </span>
        <div className={styles.galleryFilterGroup}>
          <button
            type="button"
            className={`${styles.chipBtn} ${!onlyFavorites ? styles.chipBtnActive : ""}`}
            onClick={() => setOnlyFavorites(false)}
          >
            Tous ({renders.length})
          </button>
          <button
            type="button"
            className={`${styles.chipBtn} ${onlyFavorites ? styles.chipBtnActive : ""}`}
            onClick={() => setOnlyFavorites(true)}
          >
            <Star size={12} /> Favoris ({favCount})
          </button>
        </div>
      </div>

      {visible.length === 0 ? (
        <div className={styles.galleryEmpty}>
          {onlyFavorites
            ? "Aucun favori pour l'instant — clique sur l'étoile d'un rendu pour le garder sous la main."
            : "Aucun rendu généré. Discute avec l'Architecte IA ou lance un rendu rapide ci-dessus."}
        </div>
      ) : (
        <div className={styles.galleryStrip}>
          {visible.map((render) => {
            const active = render.id === selectedRenderId;
            return (
              <div
                key={render.id}
                className={`${styles.renderCard} ${active ? styles.renderCardActive : ""}`}
              >
                <button
                  type="button"
                  className={styles.renderThumbBtn}
                  onClick={() => onSelect(render)}
                  title={render.title}
                >
                  <img src={render.url} alt={render.title} className={styles.renderThumbImg} />
                  <span className={styles.renderResPill}>{render.resolution}</span>
                  {render.parent_render_id && (
                    <span className={styles.renderBranchPill} title="Itération d'un rendu précédent">
                      <GitBranch size={10} /> V+
                    </span>
                  )}
                </button>
                <div className={styles.renderCardFooter}>
                  <span className={styles.renderCardTitle} title={render.title}>
                    {render.title}
                  </span>
                  <button
                    type="button"
                    className={`${styles.iconTinyBtn} ${render.is_favorite ? styles.starActive : ""}`}
                    onClick={() => onToggleFavorite(render)}
                    aria-label={render.is_favorite ? "Retirer des favoris" : "Ajouter aux favoris"}
                    title={render.is_favorite ? "Retirer des favoris" : "Ajouter aux favoris"}
                  >
                    <Star size={13} fill={render.is_favorite ? "currentColor" : "none"} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
