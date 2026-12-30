"use client";

import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Blocks,
  BookOpen,
  Bot,
  Calendar,
  Clapperboard,
  ClipboardList,
  Cloud,
  ExternalLink,
  FileText,
  Film,
  FlaskConical,
  Globe,
  GraduationCap,
  GripVertical,
  HardDrive,
  Headphones,
  Image as ImageIcon,
  Languages,
  Layout,
  Link2,
  Mail,
  MapPin,
  Music,
  Newspaper,
  Palette,
  Play,
  Presentation,
  Sparkles,
  Star,
  StickyNote,
  Table,
  Terminal,
  TrendingUp,
  Users,
  Video,
  Wand2,
  WifiOff,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";
import {
  filterExternalLinks,
  GOOGLE_LINK_CATEGORIES,
  GOOGLE_LINKS,
  isSafeExternalHttpUrl,
  type ExternalLinkCategory,
  type ExternalLinkCategoryFilter,
  type ExternalLinkIconKey,
  type ExternalLinkItem,
} from "@/lib/external-links-catalog";
import { applyCustomOrder, moveIdByDelta, reorderIdList } from "@/lib/tools-preferences";
import styles from "./tools-modal.module.css";

export const LINK_ICON_MAP: Record<ExternalLinkIconKey, LucideIcon> = {
  film: Film,
  music: Music,
  book: BookOpen,
  terminal: Terminal,
  sparkles: Sparkles,
  wand: Wand2,
  palette: Palette,
  layout: Layout,
  blocks: Blocks,
  bot: Bot,
  flask: FlaskConical,
  mail: Mail,
  harddrive: HardDrive,
  filetext: FileText,
  table: Table,
  presentation: Presentation,
  calendar: Calendar,
  sticky: StickyNote,
  video: Video,
  clipboard: ClipboardList,
  clapperboard: Clapperboard,
  users: Users,
  play: Play,
  headphones: Headphones,
  image: ImageIcon,
  map: MapPin,
  languages: Languages,
  trending: TrendingUp,
  newspaper: Newspaper,
  graduation: GraduationCap,
  globe: Globe,
  cloud: Cloud,
};

const CATEGORY_TONE_CLASS: Record<ExternalLinkCategory, string> = {
  ai: styles.toneIndigo,
  workspace: styles.toneInfo,
  services: styles.toneEmerald,
};

export interface ToolsLinksSectionProps {
  toneVar: string;
  isOffline: boolean;
  favoriteSet: ReadonlySet<string>;
  onToggleFavorite: (id: string) => void;
  isReordering: boolean;
  cardOrderByGroup: Readonly<Record<string, string[]>>;
  onReorderCards: (groupKey: string, nextIds: string[]) => void;
  canMoveGroupUp?: boolean;
  canMoveGroupDown?: boolean;
  onMoveGroupUp?: () => void;
  onMoveGroupDown?: () => void;
  onNavigate?: () => void;
}

export function ToolsLinksSection({
  toneVar,
  isOffline,
  favoriteSet,
  onToggleFavorite,
  isReordering,
  cardOrderByGroup,
  onReorderCards,
  canMoveGroupUp = false,
  canMoveGroupDown = false,
  onMoveGroupUp,
  onMoveGroupDown,
  onNavigate,
}: ToolsLinksSectionProps) {
  const [activeCategory, setActiveCategory] = useState<ExternalLinkCategoryFilter>("all");
  const [dragState, setDragState] = useState<{ groupKey: string; fromId: string } | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);

  const safeLinks = GOOGLE_LINKS.filter((item) => isSafeExternalHttpUrl(item.url));
  const visibleLinks = filterExternalLinks(safeLinks, activeCategory);

  const groupedToRender =
    activeCategory === "all"
      ? GOOGLE_LINK_CATEGORIES.map((cat) => {
          const groupKey = `links:${cat.id}`;
          return {
            ...cat,
            groupKey,
            items: applyCustomOrder(
              visibleLinks.filter((item) => item.category === cat.id),
              cardOrderByGroup[groupKey],
            ),
          };
        }).filter((grp) => grp.items.length > 0)
      : GOOGLE_LINK_CATEGORIES.filter((cat) => cat.id === activeCategory).map((cat) => {
          const groupKey = `links:${cat.id}`;
          return {
            ...cat,
            groupKey,
            items: applyCustomOrder(visibleLinks, cardOrderByGroup[groupKey]),
          };
        });

  function renderLinkCard(
    item: ExternalLinkItem,
    groupKey: string,
    index: number,
    orderedIds: string[],
  ) {
    const Icon = LINK_ICON_MAP[item.icon] ?? Link2;
    const iconToneClass = CATEGORY_TONE_CLASS[item.category];
    const fav = favoriteSet.has(item.id);
    const isDropTarget = isReordering && dropTargetId === item.id && dragState?.groupKey === groupKey;

    if (isReordering) {
      return (
        <article
          key={item.id}
          draggable
          onDragStart={(e) => {
            setDragState({ groupKey, fromId: item.id });
            e.dataTransfer.effectAllowed = "move";
            e.dataTransfer.setData("text/plain", item.id);
          }}
          onDragOver={(e) => {
            if (!dragState || dragState.groupKey !== groupKey) return;
            e.preventDefault();
            if (dropTargetId !== item.id) setDropTargetId(item.id);
          }}
          onDragLeave={() => {
            if (dropTargetId === item.id) setDropTargetId(null);
          }}
          onDrop={(e) => {
            e.preventDefault();
            if (dragState && dragState.groupKey === groupKey && dragState.fromId !== item.id) {
              onReorderCards(groupKey, reorderIdList(orderedIds, dragState.fromId, item.id));
            }
            setDragState(null);
            setDropTargetId(null);
          }}
          onDragEnd={() => {
            setDragState(null);
            setDropTargetId(null);
          }}
          className={`${styles.toolCard} ${styles.cardReordering} ${isDropTarget ? styles.cardDropTarget : ""}`}
          style={{ borderTop: `3px solid ${toneVar}` }}
        >
          <div className={styles.linkCardBody}>
            <div className={styles.toolCardHeader}>
              <div className={`${styles.toolIconWrap} ${iconToneClass}`}>
                <Icon size={18} />
              </div>
              <div className={styles.cardHeaderRight}>
                <span className={styles.dragGrip} aria-hidden="true">
                  <GripVertical size={14} />
                </span>
                <button
                  type="button"
                  className={`${styles.starBtn} ${fav ? styles.starBtnActive : ""}`}
                  onClick={() => onToggleFavorite(item.id)}
                  aria-pressed={fav}
                  aria-label={fav ? `Retirer ${item.title} des favoris` : `Ajouter ${item.title} aux favoris`}
                  title={fav ? "Retirer des favoris" : "Ajouter aux favoris"}
                >
                  <Star size={14} fill={fav ? "currentColor" : "none"} aria-hidden="true" />
                </button>
              </div>
            </div>
            <h4 className={styles.toolTitle}>{item.title}</h4>
            <p className={styles.toolDesc}>{item.desc}</p>
          </div>
          <div className={styles.reorderCardFooter}>
            <span className={styles.linkDomain}>{item.domain}</span>
            <div className={styles.reorderMoveBtns}>
              <button
                type="button"
                className={styles.reorderMiniBtn}
                disabled={index === 0}
                onClick={() => onReorderCards(groupKey, moveIdByDelta(orderedIds, item.id, -1))}
                aria-label={`Déplacer ${item.title} vers la gauche`}
                title="Déplacer avant"
              >
                <ArrowLeft size={12} />
              </button>
              <button
                type="button"
                className={styles.reorderMiniBtn}
                disabled={index === orderedIds.length - 1}
                onClick={() => onReorderCards(groupKey, moveIdByDelta(orderedIds, item.id, 1))}
                aria-label={`Déplacer ${item.title} vers la droite`}
                title="Déplacer après"
              >
                <ArrowRight size={12} />
              </button>
            </div>
          </div>
        </article>
      );
    }

    return (
      <article
        key={item.id}
        className={`${styles.toolCard} ${styles.linkCardWrap}`}
        style={{ borderTop: `3px solid ${toneVar}` }}
      >
        <button
          type="button"
          className={`${styles.starBtn} ${styles.starBtnFloating} ${fav ? styles.starBtnActive : ""}`}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onToggleFavorite(item.id);
          }}
          aria-pressed={fav}
          aria-label={fav ? `Retirer ${item.title} des favoris` : `Ajouter ${item.title} aux favoris`}
          title={fav ? "Retirer des favoris" : "Ajouter aux favoris"}
        >
          <Star size={14} fill={fav ? "currentColor" : "none"} aria-hidden="true" />
        </button>
        <a
          href={item.url}
          target="_blank"
          rel="noopener noreferrer"
          className={styles.linkCard}
          onClick={onNavigate}
          title={`Ouvrir ${item.title} (${item.domain}) dans un nouvel onglet`}
        >
          <div className={styles.linkCardBody}>
            <div className={`${styles.toolCardHeader} ${styles.toolCardHeaderWithStar}`}>
              <div className={`${styles.toolIconWrap} ${iconToneClass}`}>
                <Icon size={18} />
              </div>
              <span className={styles.toolTag}>{item.badge}</span>
            </div>
            <h4 className={styles.toolTitle}>{item.title}</h4>
            <p className={styles.toolDesc}>{item.desc}</p>
          </div>
          <div className={styles.linkCardFooter}>
            <span className={styles.linkDomain}>{item.domain}</span>
            <span className={styles.linkOpenPill}>
              <span>Ouvrir</span>
              <ExternalLink size={12} aria-hidden="true" />
            </span>
          </div>
        </a>
      </article>
    );
  }

  return (
    <section className={styles.themeGroupSection} aria-labelledby="tools-links-section-title">
      <div className={styles.themeGroupHeader}>
        <span
          id="tools-links-section-title"
          className={styles.themeGroupBadge}
          style={{ color: toneVar }}
        >
          <span className={styles.themeTabDot} style={{ background: toneVar }} aria-hidden="true" />
          <span>Liens · Écosystème Google</span>
        </span>
        <div className={styles.linksHeaderMeta}>
          {isOffline && (
            <span className={styles.linksOfflineBadge} title="Ces liens pointent vers des services Google en ligne">
              <WifiOff size={11} aria-hidden="true" />
              <span>Connexion requise</span>
            </span>
          )}
          <span className={styles.themeGroupCount}>
            {visibleLinks.length} lien{visibleLinks.length > 1 ? "s" : ""}
          </span>
          {isReordering && (onMoveGroupUp || onMoveGroupDown) && (
            <div className={styles.reorderMoveBtns}>
              <button
                type="button"
                className={styles.reorderMiniBtn}
                disabled={!canMoveGroupUp}
                onClick={onMoveGroupUp}
                aria-label="Monter la section Liens"
                title="Monter cette section"
              >
                <ArrowUp size={12} />
              </button>
              <button
                type="button"
                className={styles.reorderMiniBtn}
                disabled={!canMoveGroupDown}
                onClick={onMoveGroupDown}
                aria-label="Descendre la section Liens"
                title="Descendre cette section"
              >
                <ArrowDown size={12} />
              </button>
            </div>
          )}
        </div>
      </div>

      <div className={styles.linksSubFilterBar} role="tablist" aria-label="Filtrer les liens Google">
        <button
          type="button"
          role="tab"
          aria-selected={activeCategory === "all"}
          className={`${styles.linksSubFilterBtn} ${activeCategory === "all" ? styles.linksSubFilterBtnActive : ""}`}
          onClick={() => setActiveCategory("all")}
        >
          <span>Tout</span>
          <span className={styles.linksSubFilterCount}>{safeLinks.length}</span>
        </button>
        {GOOGLE_LINK_CATEGORIES.map((cat) => {
          const count = safeLinks.filter((item) => item.category === cat.id).length;
          const active = activeCategory === cat.id;
          return (
            <button
              key={cat.id}
              type="button"
              role="tab"
              aria-selected={active}
              className={`${styles.linksSubFilterBtn} ${active ? styles.linksSubFilterBtnActive : ""}`}
              onClick={() => setActiveCategory(cat.id)}
            >
              <span>{cat.shortLabel}</span>
              <span className={styles.linksSubFilterCount}>{count}</span>
            </button>
          );
        })}
      </div>

      <div className={styles.linksSubGroupsStack}>
        {groupedToRender.map((subGroup) => {
          const orderedIds = subGroup.items.map((item) => item.id);
          return (
            <div key={subGroup.id} className={styles.linksSubGroup}>
              {activeCategory === "all" && (
                <h4 className={styles.linksSubGroupTitle}>
                  <span>{subGroup.label}</span>
                  <span className={styles.themeGroupCount}>{subGroup.items.length}</span>
                </h4>
              )}
              <div className={styles.grid}>
                {subGroup.items.map((item, idx) =>
                  renderLinkCard(item, subGroup.groupKey, idx, orderedIds),
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
