"use client";

import {
  ArrowRight,
  Lightbulb,
  Search,
  Sparkles,
  Star,
  Wrench,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  PRO_PAINT_TIPS,
  TIP_CATEGORIES,
  filterProPaintTips,
  type TipCategoryId,
  type TipLevel,
  type TipRelatedTabId,
} from "@/lib/miniature-paint-tips";
import { safeGetStorageItem, safeSetStorageItem } from "@/lib/safe-storage";
import styles from "./miniature-paint-modal.module.css";

export interface MiniaturePaintTipsTabProps {
  onOpenTab: (tabId: TipRelatedTabId) => void;
}

const FAVORITES_STORAGE_KEY = "clair_miniature_favorite_tips_v1";

const LEVEL_META: Record<TipLevel, { label: string; className: string }> = {
  essentiel: { label: "Indispensable", className: styles.tipBadgeEssential },
  malin: { label: "Truc malin", className: styles.tipBadgeSmart },
  avance: { label: "Technique pro", className: styles.tipBadgeAdvanced },
};

const TAB_LABELS: Record<TipRelatedTabId, string> = {
  wheel: "Roue & Harmonies",
  volumes: "Volumes 3D",
  effects: "NMM · Métaux",
  gradients: "Dégradés A → B",
  shades: "Teintes & Mélanges",
  mixer: "Mélanges & Couvrance",
  hueshift: "Décalage de teinte",
};

const CATEGORY_LABEL_BY_ID = new Map<TipCategoryId, string>(
  TIP_CATEGORIES.map((c) => [c.id, c.shortLabel]),
);

function loadFavoriteTipIds(): string[] {
  const raw = safeGetStorageItem(FAVORITES_STORAGE_KEY);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      const validIds = new Set(PRO_PAINT_TIPS.map((t) => t.id));
      return parsed.filter(
        (id): id is string => typeof id === "string" && validIds.has(id),
      );
    }
  } catch {
    // Repli silencieux sur liste vide
  }
  return [];
}

export function MiniaturePaintTipsTab({
  onOpenTab,
}: MiniaturePaintTipsTabProps) {
  const [category, setCategory] = useState<TipCategoryId | "all">("all");
  const [level, setLevel] = useState<TipLevel | "all">("all");
  const [query, setQuery] = useState<string>("");
  const [onlyFavorites, setOnlyFavorites] = useState<boolean>(false);
  const [favoriteIds, setFavoriteIds] = useState<string[]>(loadFavoriteTipIds);

  useEffect(() => {
    safeSetStorageItem(FAVORITES_STORAGE_KEY, JSON.stringify(favoriteIds));
  }, [favoriteIds]);

  const favoriteSet = useMemo(() => new Set(favoriteIds), [favoriteIds]);

  const toggleFavorite = useCallback((tipId: string) => {
    setFavoriteIds((prev) =>
      prev.includes(tipId) ? prev.filter((id) => id !== tipId) : [...prev, tipId],
    );
  }, []);

  const filteredTips = useMemo(
    () =>
      filterProPaintTips(PRO_PAINT_TIPS, {
        category,
        level,
        query,
        onlyFavorites,
        favoriteIds: favoriteSet,
      }),
    [category, level, query, onlyFavorites, favoriteSet],
  );

  const countByCategory = useMemo(() => {
    const counts = new Map<TipCategoryId, number>();
    for (const tip of PRO_PAINT_TIPS) {
      counts.set(tip.category, (counts.get(tip.category) ?? 0) + 1);
    }
    return counts;
  }, []);

  const activeCategoryMeta = useMemo(
    () => (category === "all" ? null : TIP_CATEGORIES.find((c) => c.id === category) ?? null),
    [category],
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {/* Barre de recherche & filtres */}
      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <h3 className={styles.cardTitle}>
            <Lightbulb size={16} />
            Astuces connues de Pro &amp; Secrets d&apos;atelier
          </h3>
          <span className={styles.ratioBadge}>
            {filteredTips.length} / {PRO_PAINT_TIPS.length} astuces
          </span>
        </div>

        <div className={styles.tipsToolbar}>
          <div className={styles.tipsSearchWrap}>
            <Search size={14} className={styles.tipsSearchIcon} />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Rechercher un truc (ex. jaune, yeux, glacis, vernis, décapage, zénithal…)"
              aria-label="Rechercher une astuce de peinture"
              className={styles.tipsSearchInput}
            />
            {query.length > 0 && (
              <button
                type="button"
                className={styles.copyTinyBtn}
                onClick={() => setQuery("")}
                aria-label="Effacer la recherche"
              >
                <X size={13} />
              </button>
            )}
          </div>

          <div className={styles.pillRow} role="group" aria-label="Filtrer par niveau">
            {(
              [
                ["all", "Tous niveaux"],
                ["essentiel", "Indispensables"],
                ["malin", "Trucs malins"],
                ["avance", "Techniques pro"],
              ] as const
            ).map(([lvlId, label]) => (
              <button
                key={lvlId}
                type="button"
                className={styles.pillBtn}
                data-active={level === lvlId}
                onClick={() => setLevel(lvlId)}
              >
                {label}
              </button>
            ))}
            <button
              type="button"
              className={styles.pillBtn}
              data-active={onlyFavorites}
              onClick={() => setOnlyFavorites((v) => !v)}
              title="Afficher uniquement vos astuces épinglées"
            >
              <Star size={12} fill={onlyFavorites ? "currentColor" : "none"} />
              Favoris ({favoriteIds.length})
            </button>
          </div>
        </div>

        {/* Catégories */}
        <div className={styles.pillRow} role="tablist" aria-label="Catégories d'astuces">
          <button
            type="button"
            role="tab"
            aria-selected={category === "all"}
            className={styles.pillBtn}
            data-active={category === "all"}
            onClick={() => setCategory("all")}
          >
            Toutes ({PRO_PAINT_TIPS.length})
          </button>
          {TIP_CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              role="tab"
              aria-selected={category === cat.id}
              className={styles.pillBtn}
              data-active={category === cat.id}
              onClick={() => setCategory(cat.id)}
              title={cat.description}
            >
              {cat.shortLabel} ({countByCategory.get(cat.id) ?? 0})
            </button>
          ))}
        </div>

        {activeCategoryMeta && (
          <p className={styles.cardHint}>
            <strong>{activeCategoryMeta.label} :</strong> {activeCategoryMeta.description}
          </p>
        )}
      </section>

      {/* Grille des astuces */}
      {filteredTips.length === 0 ? (
        <section className={styles.card}>
          <p className={styles.cardHint} style={{ textAlign: "center", padding: "18px 0" }}>
            Aucune astuce ne correspond à ces filtres.{" "}
            <button
              type="button"
              className={styles.actionBtn}
              style={{ marginLeft: 8 }}
              onClick={() => {
                setCategory("all");
                setLevel("all");
                setQuery("");
                setOnlyFavorites(false);
              }}
            >
              Réinitialiser les filtres
            </button>
          </p>
        </section>
      ) : (
        <div className={styles.tipsGrid}>
          {filteredTips.map((tip) => {
            const isFav = favoriteSet.has(tip.id);
            const lvl = LEVEL_META[tip.level];
            return (
              <article key={tip.id} className={styles.tipCard} data-favorite={isFav}>
                <div className={styles.tipCardHead}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                    <span className={`${styles.tipLevelBadge} ${lvl.className}`}>
                      {lvl.label}
                    </span>
                    <span className={styles.deltaBadge}>
                      {CATEGORY_LABEL_BY_ID.get(tip.category) ?? tip.category}
                    </span>
                  </div>
                  <button
                    type="button"
                    className={styles.tipFavBtn}
                    data-active={isFav}
                    onClick={() => toggleFavorite(tip.id)}
                    title={isFav ? "Retirer des favoris" : "Épingler dans mes favoris"}
                    aria-label={isFav ? `Retirer « ${tip.title} » des favoris` : `Épingler « ${tip.title} »`}
                  >
                    <Star size={14} fill={isFav ? "currentColor" : "none"} />
                  </button>
                </div>

                <h4 className={styles.tipCardTitle}>{tip.title}</h4>

                <div className={styles.tipSection}>
                  <span className={styles.tipSectionLabel}>
                    <Sparkles size={12} />
                    Le truc
                  </span>
                  <p className={styles.tipSectionText}>{tip.trick}</p>
                </div>

                <div className={styles.tipSection}>
                  <span className={styles.tipSectionLabel}>Pourquoi ça marche</span>
                  <p className={styles.tipSectionText}>{tip.why}</p>
                </div>

                <div className={styles.tipBenchBox}>
                  <Wrench size={13} style={{ flexShrink: 0, marginTop: 2, color: "var(--accent-primary)" }} />
                  <span>
                    <strong>À l&apos;établi :</strong> {tip.benchTip}
                  </span>
                </div>

                {tip.relatedTab && (
                  <div className={styles.tipCardFoot}>
                    <button
                      type="button"
                      className={styles.actionBtn}
                      onClick={() => onOpenTab(tip.relatedTab!)}
                    >
                      <span>Ouvrir : {TAB_LABELS[tip.relatedTab]}</span>
                      <ArrowRight size={12} />
                    </button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
