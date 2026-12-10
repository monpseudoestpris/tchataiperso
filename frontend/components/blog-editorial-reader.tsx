"use client";

import type { CSSProperties, ReactNode } from "react";
import { useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeKatex from "rehype-katex";
import {
  ArrowUpRight,
  Calendar,
  Check,
  Clock,
  Copy,
  ExternalLink,
  FileText,
  Film,
  Globe2,
  Image as ImageIcon,
  LayoutGrid,
  LoaderCircle,
  Maximize2,
  Palette,
  Pencil,
  Play,
  RefreshCw,
  SlidersHorizontal,
  Trash2,
  TrendingUp,
  X,
} from "lucide-react";
import type { Blog, BlogCard, BlogPost, BlogThemeCategoryDef } from "@/lib/api";
import {
  estimatePostReadingMinutes,
  resolveBlogDesignVars,
  type ResolvedBlogDesign,
} from "@/lib/blog-design";
import { sanitizeSafeVideoEmbedUrl } from "@/lib/url-safety";
import styles from "./blog-editorial.module.css";

type CategoryMeta = {
  id: string;
  label: string;
  tag: string;
};

type BlogEditorialReaderProps = {
  blog: Blog;
  activePost: BlogPost | null;
  design: ResolvedBlogDesign;
  designOpen: boolean;
  busy: "" | "create" | "refresh" | "update" | "delete";
  categoryCatalog: CategoryMeta[];
  themeCategory?: BlogThemeCategoryDef;
  categoryFilter: string;
  viewMode: "cards" | "text";
  copied: boolean;
  copiedCardIdx: number | null;
  activePlayingVideoIdx: number | null;
  editingTitle: boolean;
  titleDraft: string;
  editingSettingsOpen: boolean;
  inlineSettingsSlot?: ReactNode;
  formatBlogDate: (dateStr: string) => string;
  formatMarkdownFromPost: (post: BlogPost) => string;
  onToggleDesignOpen: () => void;
  onToggleEditingSettings: () => void;
  onStartEditTitle: () => void;
  onChangeTitleDraft: (val: string) => void;
  onSaveTitle: () => void;
  onCancelEditTitle: () => void;
  onRefresh: () => void;
  onRequestDeleteBlog: () => void;
  onSelectPost: (postId: string) => void;
  onDeletePost: (postId: string) => void;
  onChangeCategoryFilter: (cat: string) => void;
  onChangeViewMode: (mode: "cards" | "text") => void;
  onCopyPost: (post: BlogPost) => void;
  onCopyCard: (text: string, idx: number) => void;
  onPlayVideoIdx: (idx: number | null) => void;
  onOpenLightbox: (card: BlogCard) => void;
  onOpenVideoModal: (card: BlogCard) => void;
  onOpenImageSearch: (card: BlogCard, idx: number) => void;
  onOpenVideoSearch: (card: BlogCard, idx: number) => void;
};

function layoutClassName(layout: ResolvedBlogDesign["layout"]): string {
  switch (layout) {
    case "editorial":
      return styles.layoutEditorial;
    case "bento":
      return styles.layoutBento;
    case "newsletter":
      return styles.layoutNewsletter;
    case "gallery":
      return styles.layoutGallery;
    default:
      return styles.layoutMagazine;
  }
}

function cardStyleClassName(cardStyle: ResolvedBlogDesign["card_style"]): string {
  switch (cardStyle) {
    case "elevated":
      return styles.cardElevated;
    case "glass":
      return styles.cardGlass;
    case "borderless":
      return styles.cardBorderless;
    default:
      return styles.cardHairline;
  }
}

function cardTintClassName(cardTint: ResolvedBlogDesign["card_tint"]): string {
  if (cardTint === "subtle") return styles.cardTintSubtle;
  if (cardTint === "editorial") return styles.cardTintEditorial;
  return "";
}

export function BlogEditorialReader({
  blog,
  activePost,
  design,
  designOpen,
  busy,
  categoryCatalog,
  themeCategory,
  categoryFilter,
  viewMode,
  copied,
  copiedCardIdx,
  activePlayingVideoIdx,
  editingTitle,
  titleDraft,
  editingSettingsOpen,
  inlineSettingsSlot,
  formatBlogDate,
  formatMarkdownFromPost,
  onToggleDesignOpen,
  onToggleEditingSettings,
  onStartEditTitle,
  onChangeTitleDraft,
  onSaveTitle,
  onCancelEditTitle,
  onRefresh,
  onRequestDeleteBlog,
  onSelectPost,
  onDeletePost,
  onChangeCategoryFilter,
  onChangeViewMode,
  onCopyPost,
  onCopyCard,
  onPlayVideoIdx,
  onOpenLightbox,
  onOpenVideoModal,
  onOpenImageSearch,
  onOpenVideoSearch,
}: BlogEditorialReaderProps) {
  const [confirmDeletePostId, setConfirmDeletePostId] = useState<string | null>(null);

  const designVars = resolveBlogDesignVars(design) as CSSProperties;
  const readingMinutes = estimatePostReadingMinutes(activePost);
  const categoriesPresent = Array.from(
    new Set((activePost?.cards || []).map(c => c.category || "news")),
  );
  const visibleCards = (activePost?.cards || []).filter(c =>
    categoryFilter === "all" ? true : (c.category || "news") === categoryFilter,
  );

  const kickerText =
    design.kicker ||
    (themeCategory ? themeCategory.label : "Édition personnelle");
  const mastheadSubtitle = design.tagline || null;
  const editionDate = activePost ? formatBlogDate(activePost.created_at) : formatBlogDate(blog.updated_at);

  const showFrontPageSplit =
    viewMode === "cards" &&
    categoryFilter === "all" &&
    design.layout !== "newsletter" &&
    visibleCards.length > 0;
  const leadCardIdx = showFrontPageSplit
    ? Math.max(
        0,
        visibleCards.findIndex(c => Boolean(c.image_url)),
      )
    : -1;
  const leadCard = leadCardIdx >= 0 ? visibleCards[leadCardIdx] : null;
  const gridCards = showFrontPageSplit
    ? visibleCards
        .map((card, originalIdx) => ({ card, originalIdx }))
        .filter(item => item.originalIdx !== leadCardIdx)
    : visibleCards.map((card, originalIdx) => ({ card, originalIdx }));

  const renderTitleHeading = () =>
    editingTitle ? (
      <div className="blog-title-edit-row" style={{ marginTop: 10 }}>
        <input
          type="text"
          value={titleDraft}
          onChange={e => onChangeTitleDraft(e.target.value)}
          className="blog-title-input"
          maxLength={180}
          autoFocus
        />
        <button
          type="button"
          className="primary-button small-btn"
          onClick={onSaveTitle}
          disabled={busy === "update"}
        >
          Enregistrer
        </button>
        <button
          type="button"
          className="secondary-button small-btn"
          onClick={onCancelEditTitle}
        >
          Annuler
        </button>
      </div>
    ) : (
      <div className={styles.mastheadTitleRow}>
        <h1 className={styles.mastheadTitle}>{blog.title}</h1>
        <button
          type="button"
          className={styles.cardIconBtn}
          title="Renommer le blog"
          aria-label="Renommer le blog"
          onClick={onStartEditTitle}
        >
          <Pencil size={13} />
        </button>
      </div>
    );

  const renderByline = () => (
    <div className={styles.mastheadByline}>
      {design.author_name && (
        <span className={styles.mastheadBylineItem}>{design.author_name}</span>
      )}
      <span className={styles.mastheadBylineItem}>
        <Calendar size={12} />
        <span>{editionDate}</span>
      </span>
      {design.show_reading_time && activePost && (
        <span className={styles.mastheadBylineItem}>
          <Clock size={12} />
          <span>{readingMinutes} min de lecture</span>
        </span>
      )}
      {activePost?.sources && activePost.sources.length > 0 && (
        <span className={styles.mastheadBylineItem}>
          <Globe2 size={12} />
          <span>{activePost.sources.length} sources</span>
        </span>
      )}
    </div>
  );

  return (
    <div className={styles.readerScrollPane} style={designVars}>
      {/* Sticky Minimal Top Toolbar */}
      <div className={styles.readerTopBar}>
        <div className={styles.readerTopBarLeft}>
          <button
            type="button"
            className={`${styles.topBarBtn} ${designOpen ? styles.topBarBtnActive : ""}`}
            onClick={onToggleDesignOpen}
            aria-expanded={designOpen}
          >
            <Palette size={13} />
            <span>Personnaliser</span>
          </button>

          <button
            type="button"
            className={`${styles.topBarBtn} ${editingSettingsOpen ? styles.topBarBtnActive : ""}`}
            onClick={onToggleEditingSettings}
            aria-expanded={editingSettingsOpen}
          >
            <SlidersHorizontal size={13} />
            <span>Veille & Sources</span>
          </button>
        </div>

        <div className={styles.readerTopBarRight}>
          <button
            type="button"
            className={`${styles.topBarBtn} ${styles.topBarBtnPrimary}`}
            onClick={onRefresh}
            disabled={busy === "refresh"}
          >
            <RefreshCw size={13} className={busy === "refresh" ? "spin" : ""} />
            <span>{busy === "refresh" ? "Actualisation…" : "Nouvelle édition"}</span>
          </button>

          <button
            type="button"
            className={`${styles.topBarBtn} ${styles.topBarBtnDanger}`}
            onClick={onRequestDeleteBlog}
            title="Supprimer ce blog"
            aria-label="Supprimer ce blog"
          >
            <Trash2 size={13} />
          </button>
        </div>
      </div>

      {busy === "refresh" && (
        <div className="blog-live-banner" role="status">
          <LoaderCircle size={16} className="spin" />
          <span>
            Recherche des dernières actualités via SearXNG et rédaction de la nouvelle édition…
          </span>
        </div>
      )}

      <div className={styles.editorialContainer}>
        {editingSettingsOpen && inlineSettingsSlot && (
          <div className={styles.inlineSettingsPanel}>{inlineSettingsSlot}</div>
        )}

        {/* Editions timeline */}
        {blog.posts && blog.posts.length > 1 && (
          <nav className={styles.editionsStrip} aria-label="Historique des éditions">
            {blog.posts.map((post, idx) => {
              const isCurrent = post.id === activePost?.id;
              return (
                <button
                  key={post.id}
                  type="button"
                  className={`${styles.editionPill} ${isCurrent ? styles.editionPillActive : ""}`}
                  onClick={() => {
                    setConfirmDeletePostId(null);
                    onSelectPost(post.id);
                  }}
                >
                  <span>{idx === 0 ? "Dernière édition" : `Édition #${blog.posts!.length - idx}`}</span>
                  <span style={{ opacity: 0.7 }}>{formatBlogDate(post.created_at)}</span>
                </button>
              );
            })}
          </nav>
        )}

        {/* Editorial Masthead (compact & publication-grade) */}
        {design.header_style === "hero" ? (
          <header className={`${styles.masthead} ${styles.mastheadHero}`}>
            {(design.cover_image_url || leadCard?.image_url) && (
              <img
                src={design.cover_image_url || leadCard?.image_url || ""}
                alt={blog.title}
                className={styles.mastheadHeroImg}
              />
            )}
            <div className={styles.mastheadHeroScrim} />
            <div className={styles.mastheadHeroInner}>
              <div className={styles.mastheadKickerRow}>
                <span className={styles.mastheadKickerAccent}>{kickerText}</span>
                <span>{editionDate}</span>
              </div>
              {renderTitleHeading()}
              {mastheadSubtitle && <p className={styles.mastheadTagline}>{mastheadSubtitle}</p>}
              {renderByline()}
            </div>
          </header>
        ) : design.header_style === "split" ? (
          <header className={`${styles.masthead} ${styles.mastheadSplit}`}>
            <div>
              <div className={styles.mastheadKickerRow}>
                <span className={styles.mastheadKickerAccent}>{kickerText}</span>
              </div>
              {renderTitleHeading()}
            </div>
            <div>
              {mastheadSubtitle && <p className={styles.mastheadTagline} style={{ marginTop: 0 }}>{mastheadSubtitle}</p>}
              {renderByline()}
            </div>
            {design.cover_image_url && (
              <div className={styles.coverBannerStandalone} style={{ gridColumn: "1 / -1" }}>
                <img src={design.cover_image_url} alt={blog.title} />
              </div>
            )}
          </header>
        ) : design.header_style === "minimal" ? (
          <header className={`${styles.masthead} ${styles.mastheadMinimal}`}>
            <div className={styles.mastheadAccentRule} />
            <div className={styles.mastheadKickerRow}>
              <span className={styles.mastheadKickerAccent}>{kickerText}</span>
            </div>
            {renderTitleHeading()}
            {mastheadSubtitle && <p className={styles.mastheadTagline}>{mastheadSubtitle}</p>}
            {renderByline()}
            {design.cover_image_url && (
              <div className={styles.coverBannerStandalone}>
                <img src={design.cover_image_url} alt={blog.title} />
              </div>
            )}
          </header>
        ) : (
          <header className={`${styles.masthead} ${styles.mastheadJournal}`}>
            <div className={styles.mastheadKickerRow}>
              <span className={styles.mastheadKickerAccent}>{kickerText}</span>
              <span>{editionDate}</span>
            </div>
            {renderTitleHeading()}
            {mastheadSubtitle && <p className={styles.mastheadTagline}>{mastheadSubtitle}</p>}
            {renderByline()}
            {design.cover_image_url && (
              <div className={styles.coverBannerStandalone}>
                <img src={design.cover_image_url} alt={blog.title} />
              </div>
            )}
          </header>
        )}

        {/* Active Post Content */}
        {activePost ? (
          <>
            {/* Front-Page Split: Lead Story (65%) + Briefing & Signaux clés (35%) immediately above the fold */}
            {showFrontPageSplit && leadCard ? (
              <section className={styles.frontPageGrid} aria-label="À la Une et signaux clés">
                <article className={styles.frontPageHeroCard}>
                  {design.show_images && leadCard.image_url && (
                    <div
                      className={styles.frontPageHeroMedia}
                      onClick={() => onOpenLightbox(leadCard)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={e => {
                        if (e.code === "Enter" || e.code === "Space") {
                          e.preventDefault();
                          onOpenLightbox(leadCard);
                        }
                      }}
                      aria-label={`Agrandir l'image : ${leadCard.title}`}
                    >
                      <img src={leadCard.image_url} alt={leadCard.title} />
                      <div className={styles.cardMediaOverlay}>
                        <Maximize2 size={15} />
                        <span>Agrandir</span>
                      </div>
                    </div>
                  )}
                  <div className={styles.frontPageHeroContent}>
                    <div className={styles.cardMetaRow}>
                      <span className={styles.cardTag}>
                        À la Une ·{" "}
                        {categoryCatalog.find(c => c.id === leadCard.category)?.label ||
                          leadCard.tag ||
                          "Article"}
                      </span>
                      <span className={styles.cardSource}>
                        <Globe2 size={11} />
                        <span>{leadCard.source_name || "Source web"}</span>
                      </span>
                    </div>
                    <h2 className={styles.frontPageHeroTitle}>{leadCard.title}</h2>
                    <p className={styles.frontPageHeroDeck}>{leadCard.text}</p>
                    <div className={styles.cardFooter}>
                      <a
                        href={leadCard.video_url || leadCard.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={styles.cardReadLink}
                      >
                        <span>Lire l&apos;article complet</span>
                        <ArrowUpRight size={14} />
                      </a>
                      <div className={styles.cardToolGroup}>
                        <button
                          type="button"
                          className={styles.cardIconBtn}
                          onClick={() => onOpenImageSearch(leadCard, leadCardIdx)}
                          title="Changer l'image via SearXNG"
                          aria-label="Changer l'image via SearXNG"
                        >
                          <ImageIcon size={13} />
                        </button>
                        <button
                          type="button"
                          className={styles.cardIconBtn}
                          onClick={() =>
                            onCopyCard(
                              `${leadCard.title}\n\n${leadCard.text}\n\nSource (${leadCard.source_name}) : ${leadCard.video_url || leadCard.url}`,
                              leadCardIdx,
                            )
                          }
                          title="Copier cet article"
                          aria-label="Copier cet article"
                        >
                          {copiedCardIdx === leadCardIdx ? <Check size={13} /> : <Copy size={13} />}
                        </button>
                      </div>
                    </div>
                  </div>
                </article>

                <aside className={styles.frontPageBriefingRail} aria-label="Synthèse et signaux de l'édition">
                  <div>
                    <div className={styles.trendsHeader}>
                      <TrendingUp size={13} />
                      <span>L&apos;essentiel de l&apos;édition</span>
                    </div>
                    {activePost.summary && (
                      <p className={styles.briefingSummary}>{activePost.summary}</p>
                    )}
                  </div>

                  {design.show_trends && activePost.trends && activePost.trends.length > 0 && (
                    <ul className={styles.briefingList}>
                      {activePost.trends.map((trend, tIdx) => (
                        <li key={`${activePost.id}-brief-${tIdx}`} className={styles.briefingItem}>
                          <span className={styles.trendNum}>{String(tIdx + 1).padStart(2, "0")}</span>
                          <span>{trend}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </aside>
              </section>
            ) : (
              design.show_trends && activePost.trends && activePost.trends.length > 0 && (
                <section className={styles.trendsBox} aria-label="Grandes tendances clés">
                  <div className={styles.trendsHeader}>
                    <TrendingUp size={13} />
                    <span>Signaux & Tendances de l&apos;édition</span>
                  </div>
                  <ul className={styles.trendsList}>
                    {activePost.trends.map((trend, tIdx) => (
                      <li key={`${activePost.id}-trend-${tIdx}`} className={styles.trendItem}>
                        <span className={styles.trendNum}>{String(tIdx + 1).padStart(2, "0")}</span>
                        <span>{trend}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              )
            )}

            {/* Filters + View Switcher + Post Actions */}
            <div className={styles.articleControlStrip}>
              <div className={styles.filterPills}>
                {categoriesPresent.length > 1 && (
                  <>
                    <button
                      type="button"
                      className={`${styles.filterPill} ${categoryFilter === "all" ? styles.filterPillActive : ""}`}
                      onClick={() => onChangeCategoryFilter("all")}
                    >
                      <span>Tout</span>
                      <span className={styles.filterCount}>{activePost.cards?.length ?? 0}</span>
                    </button>
                    {categoriesPresent.map(cid => {
                      const meta = categoryCatalog.find(c => c.id === cid);
                      const count = (activePost.cards || []).filter(
                        c => (c.category || "news") === cid,
                      ).length;
                      return (
                        <button
                          key={cid}
                          type="button"
                          className={`${styles.filterPill} ${categoryFilter === cid ? styles.filterPillActive : ""}`}
                          onClick={() => onChangeCategoryFilter(cid)}
                        >
                          <span>{meta?.label || cid}</span>
                          <span className={styles.filterCount}>{count}</span>
                        </button>
                      );
                    })}
                  </>
                )}
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                {activePost.cards && activePost.cards.length > 0 && (
                  <div className={styles.viewSwitcher} role="group" aria-label="Mode de lecture">
                    <button
                      type="button"
                      className={`${styles.viewSwitchBtn} ${viewMode === "cards" ? styles.viewSwitchBtnActive : ""}`}
                      onClick={() => onChangeViewMode("cards")}
                    >
                      <LayoutGrid size={12} />
                      <span>Éditorial</span>
                    </button>
                    <button
                      type="button"
                      className={`${styles.viewSwitchBtn} ${viewMode === "text" ? styles.viewSwitchBtnActive : ""}`}
                      onClick={() => onChangeViewMode("text")}
                    >
                      <FileText size={12} />
                      <span>Texte</span>
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  className={styles.topBarBtn}
                  onClick={() => onCopyPost(activePost)}
                  title="Copier l'édition en Markdown"
                >
                  {copied ? <Check size={13} /> : <Copy size={13} />}
                  <span>{copied ? "Copié" : "Markdown"}</span>
                </button>

                {blog.posts && blog.posts.length > 1 && (
                  confirmDeletePostId === activePost.id ? (
                    <span className={styles.inlineConfirmBar}>
                      <span>Supprimer cette édition ?</span>
                      <button
                        type="button"
                        className="blog-quick-cat-btn"
                        onClick={() => {
                          setConfirmDeletePostId(null);
                          onDeletePost(activePost.id);
                        }}
                      >
                        Confirmer
                      </button>
                      <button
                        type="button"
                        className="blog-quick-cat-btn"
                        onClick={() => setConfirmDeletePostId(null)}
                      >
                        Conserver
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      className={styles.cardIconBtn}
                      onClick={() => setConfirmDeletePostId(activePost.id)}
                      title="Supprimer cette édition"
                      aria-label="Supprimer cette édition"
                    >
                      <Trash2 size={13} />
                    </button>
                  )
                )}
              </div>
            </div>

            {/* Cards Grid or Continuous Prose */}
            {viewMode === "cards" && activePost.cards && activePost.cards.length > 0 ? (
              <div className={`${styles.cardsGrid} ${layoutClassName(design.layout)}`}>
                {gridCards.map(({ card, originalIdx: idx }) => {
                  const catMeta = categoryCatalog.find(c => c.id === card.category);
                  const isVideoCard =
                    card.category === "videos" || Boolean(card.video_embed_url || card.video_url);
                  const isQuoteCard = card.category === "quotes";
                  const isStatCard = card.category === "stats";
                  const isPlayingInline = activePlayingVideoIdx === idx;
                  const cardClasses = [
                    styles.card,
                    cardStyleClassName(design.card_style),
                    cardTintClassName(design.card_tint),
                    isStatCard ? styles.cardStatAccent : "",
                  ]
                    .filter(Boolean)
                    .join(" ");

                  return (
                    <article key={`${activePost.id}-card-${idx}-${card.title.slice(0, 24)}`} className={cardClasses}>
                      {design.show_images &&
                        (isVideoCard ? (
                          isPlayingInline ? (
                            (() => {
                              const safeEmbed = sanitizeSafeVideoEmbedUrl(card.video_embed_url, card.video_url);
                              return safeEmbed ? (
                                <div style={{ position: "relative" }}>
                                  <iframe
                                    src={safeEmbed}
                                    title={card.title}
                                    sandbox="allow-scripts allow-same-origin allow-presentation"
                                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                                    allowFullScreen
                                    referrerPolicy="strict-origin-when-cross-origin"
                                    className={styles.cardVideoFrame}
                                  />
                                  <button
                                    type="button"
                                    className={styles.topBarBtn}
                                    style={{ position: "absolute", top: 10, right: 10 }}
                                    onClick={() => onPlayVideoIdx(null)}
                                  >
                                    <X size={12} />
                                    <span>Fermer</span>
                                  </button>
                                </div>
                              ) : null;
                            })()
                          ) : (
                            <div
                              className={styles.cardMediaWrap}
                              onClick={() => onPlayVideoIdx(idx)}
                              role="button"
                              tabIndex={0}
                              onKeyDown={e => {
                                if (e.code === "Enter" || e.code === "Space") {
                                  e.preventDefault();
                                  onPlayVideoIdx(idx);
                                }
                              }}
                              aria-label={`Lire la vidéo : ${card.title}`}
                            >
                              {card.image_url ? (
                                <img
                                  src={card.image_url}
                                  alt={card.title}
                                  className={styles.cardImg}
                                  loading="lazy"
                                />
                              ) : (
                                <div
                                  style={{
                                    width: "100%",
                                    height: "100%",
                                    display: "flex",
                                    alignItems: "center",
                                    justifyContent: "center",
                                    color: "var(--blog-ink-muted)",
                                  }}
                                >
                                  <Film size={32} />
                                </div>
                              )}
                              <div className={styles.cardPlayOverlay}>
                                <span className={styles.cardPlayCircle}>
                                  <Play size={20} fill="currentColor" />
                                </span>
                              </div>
                            </div>
                          )
                        ) : (
                          card.image_url && (
                            <div
                              className={styles.cardMediaWrap}
                              onClick={() => onOpenLightbox(card)}
                              role="button"
                              tabIndex={0}
                              onKeyDown={e => {
                                if (e.code === "Enter" || e.code === "Space") {
                                  e.preventDefault();
                                  onOpenLightbox(card);
                                }
                              }}
                              aria-label={`Agrandir l'image : ${card.title}`}
                            >
                              <img
                                src={card.image_url}
                                alt={card.title}
                                className={styles.cardImg}
                                loading="lazy"
                                onError={e => {
                                  (e.currentTarget.parentElement as HTMLElement)?.classList.add(
                                    "hidden",
                                  );
                                }}
                              />
                              <div className={styles.cardMediaOverlay}>
                                <Maximize2 size={15} />
                                <span>Agrandir</span>
                              </div>
                            </div>
                          )
                        ))}

                      <div className={styles.cardBody}>
                        {(design.show_badges || card.source_name) && (
                          <div className={styles.cardMetaRow}>
                            {design.show_badges && (
                              <span className={styles.cardTag}>
                                {catMeta?.label || card.tag || (isVideoCard ? "Vidéo" : "Article")}
                              </span>
                            )}
                            <span className={styles.cardSource} title={card.source_name}>
                              <Globe2 size={11} />
                              <span>{card.source_name || (isVideoCard ? "YouTube" : "Source web")}</span>
                            </span>
                          </div>
                        )}

                        <h3 className={styles.cardTitle}>{card.title}</h3>
                        <p className={isQuoteCard ? styles.cardQuoteBody : styles.cardText}>
                          {card.text}
                        </p>

                        <div className={styles.cardFooter}>
                          {isVideoCard ? (
                            <a
                              href={card.video_url || card.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className={styles.cardReadLink}
                            >
                              <span>Voir la vidéo</span>
                              <ArrowUpRight size={14} />
                            </a>
                          ) : (
                            <a
                              href={card.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className={styles.cardReadLink}
                            >
                              <span>Lire la source</span>
                              <ArrowUpRight size={14} />
                            </a>
                          )}

                          <div className={styles.cardToolGroup}>
                            {isVideoCard ? (
                              <>
                                <button
                                  type="button"
                                  className={styles.cardIconBtn}
                                  onClick={() => onOpenVideoModal(card)}
                                  title="Lecteur grand format"
                                  aria-label="Lecteur vidéo grand format"
                                >
                                  <Maximize2 size={13} />
                                </button>
                                <button
                                  type="button"
                                  className={styles.cardIconBtn}
                                  onClick={() => onOpenVideoSearch(card, idx)}
                                  title="Changer la vidéo via SearXNG"
                                  aria-label="Changer la vidéo via SearXNG"
                                >
                                  <Film size={13} />
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                className={styles.cardIconBtn}
                                onClick={() => onOpenImageSearch(card, idx)}
                                title="Associer ou changer l'image via SearXNG"
                                aria-label="Changer l'image via SearXNG"
                              >
                                <ImageIcon size={13} />
                              </button>
                            )}
                            <button
                              type="button"
                              className={styles.cardIconBtn}
                              onClick={() =>
                                onCopyCard(
                                  `${card.title}\n\n${card.text}\n\nSource (${card.source_name}) : ${card.video_url || card.url}`,
                                  idx,
                                )
                              }
                              title="Copier cet article"
                              aria-label="Copier cet article"
                            >
                              {copiedCardIdx === idx ? <Check size={13} /> : <Copy size={13} />}
                            </button>
                          </div>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            ) : (
              <div className={`${styles.proseView} markdown`}>
                <ReactMarkdown
                  remarkPlugins={[remarkGfm]}
                  rehypePlugins={[[rehypeKatex, { throwOnError: false }]]}
                  components={{
                    a: ({ href, children }) => (
                      <a href={href} target="_blank" rel="noopener noreferrer">
                        {children}
                        <ExternalLink size={11} style={{ display: "inline", marginLeft: 3 }} />
                      </a>
                    ),
                  }}
                >
                  {formatMarkdownFromPost(activePost)}
                </ReactMarkdown>
              </div>
            )}

            {/* Refined Web Sources Index */}
            {design.show_sources && activePost.sources && activePost.sources.length > 0 && (
              <section className={styles.sourcesSection}>
                <div className={styles.sourcesHeader}>
                  <Globe2 size={13} />
                  <span>Index des sources ({activePost.sources.length})</span>
                </div>
                <div className={styles.sourcesGrid}>
                  {activePost.sources.map((src, sIdx) => {
                    let domain = "web";
                    try {
                      domain = new URL(src.url).hostname.replace(/^www\./, "");
                    } catch {
                      domain = "web";
                    }
                    return (
                      <a
                        key={`${activePost.id}-src-${sIdx}`}
                        href={src.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={styles.sourceItem}
                      >
                        <span className={styles.sourceDomain}>
                          <span>{domain}</span>
                          <ExternalLink size={11} />
                        </span>
                        <h4 className={styles.sourceTitle}>{src.title}</h4>
                      </a>
                    );
                  })}
                </div>
              </section>
            )}
          </>
        ) : (
          <div className="blog-empty-post">
            <p>Aucune édition disponible pour le moment.</p>
            <button
              type="button"
              className="primary-button"
              onClick={onRefresh}
              disabled={busy === "refresh"}
            >
              <RefreshCw size={15} />
              <span>Générer la première édition</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
