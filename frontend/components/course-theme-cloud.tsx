"use client";

import { useMemo, useState } from "react";
import { GraduationCap, Hash, Search, Sparkles, Tag, X } from "lucide-react";
import type { CourseSummary } from "@/lib/courses-api";
import {
  buildThemeCloudItems,
  type CloudItemKind,
  type ThemeCloudItem,
  type ThemeTone,
} from "@/lib/course-theme-cloud";
import styles from "./course-studio-modal.module.css";

interface CourseThemeCloudProps {
  courses: CourseSummary[];
  allThemes: string[];
  activeTheme: string;
  activeClassLevel: string;
  variant?: "hero" | "compact";
  onSelectTheme: (theme: string) => void;
  onSelectKeyword: (keyword: string) => void;
  onSelectClassLevel: (classLevel: string) => void;
}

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

export function CourseThemeCloud({
  courses,
  allThemes,
  activeTheme,
  activeClassLevel,
  variant = "hero",
  onSelectTheme,
  onSelectKeyword,
  onSelectClassLevel,
}: CourseThemeCloudProps) {
  const [filterText, setFilterText] = useState("");
  const [scope, setScope] = useState<"all" | CloudItemKind>("all");

  const items = useMemo(
    () => buildThemeCloudItems(courses, allThemes, filterText, scope),
    [courses, allThemes, filterText, scope],
  );

  const visibleItems = variant === "compact" ? items.slice(0, 22) : items;

  function handleItemClick(item: ThemeCloudItem) {
    if (item.kind === "theme") {
      onSelectTheme(activeTheme === item.label ? "Tous" : item.label);
    } else if (item.kind === "class_level") {
      onSelectClassLevel(activeClassLevel === item.label ? "" : item.label);
    } else {
      onSelectKeyword(item.label);
    }
  }

  const isCompact = variant === "compact";

  return (
    <div className={isCompact ? styles.cloudBoxCompact : styles.cloudBoxHero}>
      <div className={styles.cloudHeader}>
        <div className={styles.cloudTitleGroup}>
          <Sparkles size={isCompact ? 13 : 15} className={styles.cloudAccentIcon} />
          <span className={isCompact ? styles.cloudTitleCompact : styles.cloudTitleHero}>
            Nuage de thèmes &amp; mots-clés
          </span>
        </div>
        {!isCompact && (
          <div className={styles.cloudScopes} role="tablist" aria-label="Portée du nuage">
            {(
              [
                ["all", "Tout"],
                ["theme", "Thèmes"],
                ["subtheme", "Notions & Tags"],
                ["class_level", "Classes"],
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
      </div>

      <div className={styles.cloudSearchWrap}>
        <Search size={14} className={styles.cloudSearchIcon} aria-hidden="true" />
        <input
          type="text"
          className={styles.cloudSearchInput}
          placeholder={
            isCompact
              ? "Chercher un thème..."
              : "Filtrer un thème, une notion ou un niveau (ex. Histoire, Maths, Crise de 29)..."
          }
          value={filterText}
          onChange={(e) => setFilterText(e.target.value)}
          aria-label="Filtrer le nuage de mots-clés"
        />
        {filterText && (
          <button
            type="button"
            className={styles.cloudClearBtn}
            onClick={() => setFilterText("")}
            aria-label="Effacer le filtre du nuage"
          >
            <X size={13} />
          </button>
        )}
      </div>

      {visibleItems.length === 0 ? (
        <div className={styles.cloudEmpty}>
          <span>Aucun thème ne correspond à « {filterText} ».</span>
          {filterText.trim() && (
            <button
              type="button"
              className={`${styles.btn} ${styles.btnPrimary}`}
              onClick={() => onSelectKeyword(filterText.trim())}
            >
              <Search size={13} /> Lancer la recherche transversale sur « {filterText.trim()} »
            </button>
          )}
        </div>
      ) : (
        <div className={isCompact ? styles.cloudTagsCompact : styles.cloudTagsHero}>
          {visibleItems.map((item) => {
            const isSelected =
              (item.kind === "theme" && activeTheme === item.label) ||
              (item.kind === "class_level" && activeClassLevel === item.label);
            const isDormant = item.count === 0;
            return (
              <button
                key={item.key}
                type="button"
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
                  item.kind === "theme"
                    ? `Filtrer les cours du thème ${item.label} (${item.count})`
                    : item.kind === "class_level"
                      ? `Filtrer la classe ${item.label} (${item.count})`
                      : `Rechercher tous les cours liés à « ${item.label} »`
                }
              >
                {item.kind === "subtheme" ? (
                  <Hash size={11} aria-hidden="true" />
                ) : item.kind === "class_level" ? (
                  <GraduationCap size={11} aria-hidden="true" />
                ) : (
                  <Tag size={11} aria-hidden="true" />
                )}
                <span>{item.label}</span>
                {item.count > 0 && <span className={styles.cloudCount}>{item.count}</span>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
