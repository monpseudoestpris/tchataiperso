"use client";

import React, { useMemo, useState } from "react";
import {
  ArrowDownWideNarrow,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Compass,
  Search,
  Sparkles,
  Tag,
  X,
} from "lucide-react";
import type { ThemeTone } from "@/lib/course-theme-cloud";
import type {
  CourseRecord,
  SubjectRecord,
  ThemeRecord,
} from "@/lib/flashback/localFirstStore";
import {
  buildFlashbackCloudItems,
  type FlashbackCloudItem,
  type FlashbackCloudScope,
  type FlashbackCloudSort,
} from "@/lib/flashback/themeWordCloud";
import styles from "./FlashbackThemeCloud.module.css";

const TONE_CLASS: Record<ThemeTone, string> = {
  stem: styles.toneStem,
  humanities: styles.toneHumanities,
  economics: styles.toneEconomics,
  science: styles.toneScience,
  arts: styles.toneArts,
  neutral: styles.toneNeutral,
};

const TIER_CLASS: Record<1 | 2 | 3 | 4, string> = {
  1: styles.cloudTier1,
  2: styles.cloudTier2,
  3: styles.cloudTier3,
  4: styles.cloudTier4,
};

export interface FlashbackThemeCloudProps {
  subjects: readonly SubjectRecord[];
  themes: readonly ThemeRecord[];
  courses: readonly CourseRecord[];
  activeSubjectId?: string | null;
  selectedThemeId: string | null;
  variant?: "hero" | "compact";
  collapsible?: boolean;
  onSelectTheme: (themeId: string | null) => void;
  onSelectSubject?: (subjectId: string | null) => void;
  onSearchKeyword?: (keyword: string) => void;
  onOpenExplorer?: () => void;
}

export function FlashbackThemeCloud({
  subjects,
  themes,
  courses,
  activeSubjectId = null,
  selectedThemeId,
  variant = "hero",
  collapsible = false,
  onSelectTheme,
  onSelectSubject,
  onSearchKeyword,
  onOpenExplorer,
}: FlashbackThemeCloudProps) {
  const [filterText, setFilterText] = useState("");
  const [scope, setScope] = useState<FlashbackCloudScope>("all");
  const [sort, setSort] = useState<FlashbackCloudSort>("importance");
  const [collapsed, setCollapsed] = useState(false);

  const isCompact = variant === "compact";
  const effectiveScope: FlashbackCloudScope =
    activeSubjectId || isCompact ? "theme" : scope;

  const items = useMemo(
    () =>
      buildFlashbackCloudItems(subjects, themes, courses, {
        activeSubjectId,
        filterText,
        scope: effectiveScope,
        sort,
      }),
    [subjects, themes, courses, activeSubjectId, filterText, effectiveScope, sort],
  );

  const visibleItems = isCompact ? items.slice(0, 32) : items;

  function handleItemClick(item: FlashbackCloudItem) {
    if (item.kind === "subject") {
      onSelectSubject?.(activeSubjectId === item.entityId ? null : item.entityId);
      return;
    }
    onSelectTheme(selectedThemeId === item.entityId ? null : item.entityId);
  }

  return (
    <div
      className={isCompact ? styles.cloudBoxCompact : styles.cloudBoxHero}
      aria-label="Nuage de thèmes et matières"
    >
      <div className={styles.cloudHeader}>
        <div className={styles.cloudTitleGroup}>
          <Sparkles
            size={isCompact ? 13 : 15}
            className={styles.cloudAccentIcon}
            aria-hidden="true"
          />
          <span className={isCompact ? styles.cloudTitleCompact : styles.cloudTitleHero}>
            Nuage de thèmes
          </span>
          <span className={styles.cloudMetaCount}>({items.length})</span>
        </div>

        <div className={styles.cloudToolsRow}>
          {!isCompact && !activeSubjectId && onSelectSubject && (
            <div className={styles.cloudScopes} role="tablist" aria-label="Portée du nuage">
              {(
                [
                  ["all", "Tout"],
                  ["theme", "Thèmes"],
                  ["subject", "Matières"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={scope === id}
                  className={`${styles.cloudScopeBtn} ${scope === id ? styles.cloudScopeBtnActive : ""}`}
                  onClick={() => setScope(id)}
                >
                  {label}
                </button>
              ))}
            </div>
          )}

          {!isCompact && (
            <button
              type="button"
              className={styles.cloudToolBtn}
              onClick={() => setSort((cur) => (cur === "importance" ? "alpha" : "importance"))}
              title="Changer l'ordre du nuage"
            >
              <ArrowDownWideNarrow size={12} aria-hidden="true" />
              {sort === "importance" ? "Fréquence" : "A → Z"}
            </button>
          )}

          {onOpenExplorer && !isCompact && (
            <button
              type="button"
              className={styles.cloudToolBtn}
              onClick={onOpenExplorer}
              title="Ouvrir l'explorateur plein écran (Ctrl+K)"
            >
              <Compass size={12} aria-hidden="true" />
              Explorateur
            </button>
          )}

          {collapsible && !isCompact && (
            <button
              type="button"
              className={styles.cloudToolBtn}
              onClick={() => setCollapsed((c) => !c)}
              aria-expanded={!collapsed}
              aria-label={collapsed ? "Déplier le nuage de thèmes" : "Replier le nuage de thèmes"}
            >
              {collapsed ? (
                <>
                  <ChevronDown size={13} aria-hidden="true" />
                  Déplier
                </>
              ) : (
                <>
                  <ChevronUp size={13} aria-hidden="true" />
                  Replier
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {!collapsed && (
        <>
          <div className={styles.cloudSearchWrap}>
            <Search size={13} className={styles.cloudSearchIcon} aria-hidden="true" />
            <input
              type="text"
              className={styles.cloudSearchInput}
              placeholder={
                isCompact
                  ? "Filtrer un thème…"
                  : "Filtrer un thème ou une matière (ex. Atomes, Maths, Histoire)…"
              }
              value={filterText}
              onChange={(ev) => setFilterText(ev.target.value)}
              aria-label="Filtrer le nuage de mots des thèmes"
            />
            {filterText && (
              <button
                type="button"
                className={styles.cloudClearBtn}
                onClick={() => setFilterText("")}
                aria-label="Effacer le filtre du nuage"
              >
                <X size={13} aria-hidden="true" />
              </button>
            )}
          </div>

          {visibleItems.length === 0 ? (
            <div className={styles.cloudEmpty}>
              <span>
                {filterText.trim()
                  ? `Aucun thème ne correspond à « ${filterText.trim()} ».`
                  : "Aucun thème dans cette vue pour le moment."}
              </span>
              {filterText.trim() && onSearchKeyword && (
                <button
                  type="button"
                  className={styles.cloudFallbackBtn}
                  onClick={() => onSearchKeyword(filterText.trim())}
                >
                  <Search size={12} aria-hidden="true" />
                  Rechercher « {filterText.trim()} » dans les cours
                </button>
              )}
            </div>
          ) : (
            <div
              className={isCompact ? styles.cloudTagsCompact : styles.cloudTagsHero}
              role="group"
              aria-label="Mots-clés des thèmes et matières"
            >
              {!isCompact && selectedThemeId && (
                <button
                  type="button"
                  className={`${styles.cloudTag} ${styles.toneNeutral} ${styles.cloudTier1}`}
                  onClick={() => onSelectTheme(null)}
                  title="Afficher tous les cours"
                >
                  <X size={11} aria-hidden="true" />
                  <span>Tous les cours</span>
                </button>
              )}

              {visibleItems.map((item) => {
                const isSelected =
                  (item.kind === "theme" && selectedThemeId === item.entityId) ||
                  (item.kind === "subject" && activeSubjectId === item.entityId);
                const isDormant = item.courseCount === 0;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={isSelected}
                    className={[
                      styles.cloudTag,
                      TONE_CLASS[item.tone],
                      isCompact ? styles.cloudTier1 : TIER_CLASS[item.tier],
                      isSelected ? styles.cloudTagSelected : "",
                      isDormant ? styles.cloudTagDormant : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    onClick={() => handleItemClick(item)}
                    title={
                      item.kind === "subject"
                        ? `Filtrer la matière ${item.label} (${item.courseCount} cours)`
                        : `${item.subjectName} · Filtrer le thème « ${item.label} » (${item.courseCount} cours)`
                    }
                  >
                    {item.kind === "subject" ? (
                      <BookOpen size={11} aria-hidden="true" />
                    ) : (
                      <Tag size={11} aria-hidden="true" />
                    )}
                    <span className={styles.cloudTagLabel}>{item.label}</span>
                    {item.courseCount > 0 && (
                      <span className={styles.cloudCount}>{item.courseCount}</span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}
