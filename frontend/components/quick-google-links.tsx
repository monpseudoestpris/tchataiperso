"use client";

import {
  ExternalLink,
  Link2,
  Search,
  Star,
  WifiOff,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  filterExternalLinks,
  GOOGLE_LINK_CATEGORIES,
  GOOGLE_LINKS,
  isSafeExternalHttpUrl,
  type ExternalLinkCategoryFilter,
  type ExternalLinkItem,
} from "@/lib/external-links-catalog";
import { useOfflineMode } from "@/lib/offline-mode";
import { applyCustomOrder, useToolsPreferences } from "@/lib/tools-preferences";
import styles from "./quick-google-links.module.css";

export const OPEN_QUICK_LINKS_EVENT = "clair-open-quick-links";

export function openQuickGoogleLinks(): void {
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(new CustomEvent(OPEN_QUICK_LINKS_EVENT));
  } catch {
    // Non-fatal
  }
}

export interface QuickGoogleLinksButtonProps {
  variant?: "topbar" | "compact" | "icon";
  className?: string;
}

export function QuickGoogleLinksButton({
  variant = "topbar",
  className,
}: QuickGoogleLinksButtonProps) {
  const variantClass =
    variant === "icon"
      ? styles.triggerIcon
      : variant === "compact"
        ? styles.triggerCompact
        : styles.triggerTopbar;

  return (
    <button
      type="button"
      className={`${styles.trigger} ${variantClass}${className ? ` ${className}` : ""}`}
      onClick={openQuickGoogleLinks}
      aria-label="Ouvrir les liens rapides Google (Alt+G)"
      title="Liens rapides Google : NotebookLM, Flow, Flow Music, Docs, Gmail… (Alt+G)"
    >
      <Link2 size={variant === "icon" ? 14 : 14} aria-hidden="true" />
      {variant !== "icon" && <span>Liens</span>}
    </button>
  );
}

function normalizeSearch(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (target.isContentEditable) return true;
  return Boolean(target.closest("[contenteditable='true']"));
}

export function GlobalQuickLinksHost() {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeCategory, setActiveCategory] = useState<ExternalLinkCategoryFilter>("all");
  const searchRef = useRef<HTMLInputElement>(null);
  const { isOffline } = useOfflineMode();
  const { prefs, favorites, isFavorite, toggleFavorite } = useToolsPreferences();

  useEffect(() => {
    const handleOpen = () => {
      setIsOpen(true);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.key.toLowerCase() === "g") {
        if (isEditableTarget(e.target)) return;
        e.preventDefault();
        setIsOpen((prev) => !prev);
      }
    };
    window.addEventListener(OPEN_QUICK_LINKS_EVENT, handleOpen);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener(OPEN_QUICK_LINKS_EVENT, handleOpen);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const timer = window.setTimeout(() => {
      searchRef.current?.focus();
    }, 20);
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setIsOpen(false);
      }
    };
    window.addEventListener("keydown", handleEscape, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", handleEscape, true);
    };
  }, [isOpen]);

  const safeLinks = useMemo(
    () => GOOGLE_LINKS.filter((item) => isSafeExternalHttpUrl(item.url)),
    [],
  );

  const favoriteLinks = useMemo(() => {
    const favMap = new Map(safeLinks.map((item) => [item.id, item]));
    const ordered: ExternalLinkItem[] = [];
    for (const id of favorites) {
      const found = favMap.get(id);
      if (found) ordered.push(found);
    }
    return ordered;
  }, [safeLinks, favorites]);

  const normalizedQuery = normalizeSearch(query);

  const filteredLinks = useMemo(() => {
    const base = filterExternalLinks(safeLinks, activeCategory);
    const ordered =
      activeCategory === "all"
        ? GOOGLE_LINK_CATEGORIES.flatMap((cat) =>
            applyCustomOrder(
              base.filter((item) => item.category === cat.id),
              prefs.cardOrderByGroup[`links:${cat.id}`],
            ),
          )
        : applyCustomOrder(base, prefs.cardOrderByGroup[`links:${activeCategory}`]);

    if (!normalizedQuery) return ordered;
    return ordered.filter((item) => {
      const haystack = normalizeSearch(
        `${item.title} ${item.domain} ${item.badge} ${item.desc} ${item.keywords.join(" ")}`,
      );
      return haystack.includes(normalizedQuery);
    });
  }, [safeLinks, activeCategory, prefs.cardOrderByGroup, normalizedQuery]);

  if (!isOpen) return null;

  function handleClose() {
    setIsOpen(false);
    setQuery("");
  }

  return (
    <div
      className={styles.backdrop}
      role="dialog"
      aria-modal="true"
      aria-labelledby="quick-google-links-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
    >
      <div className={styles.dialog} onClick={(e) => e.stopPropagation()}>
        <header className={styles.header}>
          <div className={styles.headerLeft}>
            <span className={styles.headerIcon} aria-hidden="true">
              <Link2 size={16} />
            </span>
            <div>
              <h2 id="quick-google-links-title" className={styles.headerTitle}>
                Liens rapides · Google
              </h2>
              <p className={styles.headerSubtitle}>
                Accessible depuis n&apos;importe quel studio via <kbd className={styles.kbd}>Alt+G</kbd>
              </p>
            </div>
          </div>
          <div className={styles.headerRight}>
            {isOffline && (
              <span className={styles.offlineBadge} title="Ces liens pointent vers des services Google en ligne">
                <WifiOff size={11} aria-hidden="true" />
                <span>Connexion requise</span>
              </span>
            )}
            <button
              type="button"
              className={styles.closeBtn}
              onClick={handleClose}
              aria-label="Fermer les liens rapides"
              title="Fermer (Échap)"
            >
              <X size={16} />
            </button>
          </div>
        </header>

        <div className={styles.searchBar}>
          <Search size={15} className={styles.searchIcon} aria-hidden="true" />
          <input
            ref={searchRef}
            type="search"
            className={styles.searchInput}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Rechercher NotebookLM, Flow, Flow Music, Gmail, Docs, Sheets…"
            aria-label="Rechercher un lien Google"
          />
        </div>

        {favoriteLinks.length > 0 && !normalizedQuery && (
          <div className={styles.favoritesStrip}>
            <div className={styles.stripLabel}>
              <Star size={12} fill="currentColor" aria-hidden="true" />
              <span>Vos liens favoris</span>
            </div>
            <div className={styles.favoritesPills}>
              {favoriteLinks.map((item) => (
                <a
                  key={item.id}
                  href={item.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={styles.favPill}
                  onClick={handleClose}
                  title={`Ouvrir ${item.title} (${item.domain})`}
                >
                  <span>{item.title}</span>
                  <ExternalLink size={11} aria-hidden="true" />
                </a>
              ))}
            </div>
          </div>
        )}

        <div className={styles.filterBar} role="tablist" aria-label="Filtrer par catégorie">
          <button
            type="button"
            role="tab"
            aria-selected={activeCategory === "all"}
            className={`${styles.filterBtn} ${activeCategory === "all" ? styles.filterBtnActive : ""}`}
            onClick={() => setActiveCategory("all")}
          >
            Tout ({safeLinks.length})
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
                className={`${styles.filterBtn} ${active ? styles.filterBtnActive : ""}`}
                onClick={() => setActiveCategory(cat.id)}
              >
                {cat.shortLabel} ({count})
              </button>
            );
          })}
        </div>

        <div className={styles.list}>
          {filteredLinks.length === 0 ? (
            <div className={styles.emptyState}>Aucun lien Google ne correspond à « {query} ».</div>
          ) : (
            filteredLinks.map((item) => {
              const fav = isFavorite(item.id);
              return (
                <div key={item.id} className={styles.linkRow}>
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={styles.linkAnchor}
                    onClick={handleClose}
                  >
                    <div className={styles.linkMeta}>
                      <span className={styles.linkTitleRow}>
                        <strong className={styles.linkTitle}>{item.title}</strong>
                        <span className={styles.linkBadge}>{item.badge}</span>
                      </span>
                      <span className={styles.linkDesc}>{item.desc}</span>
                    </div>
                    <span className={styles.linkRight}>
                      <span className={styles.linkDomain}>{item.domain}</span>
                      <ExternalLink size={13} aria-hidden="true" />
                    </span>
                  </a>
                  <button
                    type="button"
                    className={`${styles.starBtn} ${fav ? styles.starBtnActive : ""}`}
                    onClick={() => toggleFavorite(item.id)}
                    aria-pressed={fav}
                    aria-label={fav ? `Retirer ${item.title} des favoris` : `Ajouter ${item.title} aux favoris`}
                    title={fav ? "Retirer des favoris" : "Ajouter aux favoris"}
                  >
                    <Star size={14} fill={fav ? "currentColor" : "none"} aria-hidden="true" />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
