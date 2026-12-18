"use client";

import {
  ArrowRight,
  AudioLines,
  Bookmark,
  BookOpen,
  Bot,
  Code2,
  Compass,
  ExternalLink,
  Film,
  FolderKanban,
  Globe,
  GraduationCap,
  ImagePlus,
  LayoutGrid,
  Newspaper,
  Presentation,
  Puzzle,
  Sparkles,
  TrendingUp,
  Users,
  Volume2,
} from "lucide-react";
import {
  studioLabel,
  type ChatToolAction,
  type SlashToolCommandSpec,
  type StudioToolId,
} from "@/lib/chat-studio-dispatcher";
import { buildStandaloneHrefFromToolAction } from "@/lib/studio-standalone-registry";
import styles from "./chat-tool-action-card.module.css";

export function StudioIcon({ studio, size = 17 }: { studio: StudioToolId; size?: number }) {
  switch (studio) {
    case "presentations":
      return <Presentation size={size} />;
    case "pages":
      return <Globe size={size} />;
    case "components":
      return <Puzzle size={size} />;
    case "finance":
      return <TrendingUp size={size} />;
    case "videos":
      return <Film size={size} />;
    case "sound":
      return <Volume2 size={size} />;
    case "images":
      return <ImagePlus size={size} />;
    case "visual_docs":
      return <BookOpen size={size} />;
    case "deep_search":
      return <Compass size={size} />;
    case "learn":
      return <GraduationCap size={size} />;
    case "language":
      return <Globe size={size} />;
    case "code":
      return <Code2 size={size} />;
    case "brain":
    case "notes":
      return <BookOpen size={size} />;
    case "arena":
      return <Users size={size} />;
    case "study":
      return <Sparkles size={size} />;
    case "canvas":
      return <Code2 size={size} />;
    case "blogs":
      return <Newspaper size={size} />;
    case "multi_agent":
      return <Users size={size} />;
    case "hermes":
      return <Bot size={size} />;
    case "topics":
      return <FolderKanban size={size} />;
    case "memories":
      return <Bookmark size={size} />;
    case "skills":
      return <Sparkles size={size} />;
    case "voice_fullscreen":
      return <AudioLines size={size} />;
    case "toolbox":
    default:
      return <LayoutGrid size={size} />;
  }
}

function actionBadgeLabel(action?: string): string | null {
  switch (action) {
    case "created_plan":
      return "Storyboard prêt";
    case "created_draft":
      return "Brouillon créé";
    case "created":
      return "Composant créé";
    case "generated":
      return "Généré";
    case "imported":
      return "Importé";
    case "attached":
      return "Attaché au tchat";
    default:
      return null;
  }
}

export function ChatToolActionCards({
  actions,
  onTriggerAction,
}: {
  actions: ChatToolAction[];
  onTriggerAction: (action: ChatToolAction) => void;
}) {
  if (!actions.length) return null;

  return (
    <div className={styles.cardStack} role="region" aria-label="Outils et Studios liés à ce message">
      {actions.map((item, idx) => {
        const badge = actionBadgeLabel(item.action);
        const standaloneHref = buildStandaloneHrefFromToolAction(item);
        const key = item.id || `${item.studio}-${item.resource_id || idx}`;
        return (
          <div key={key} className={styles.actionCard}>
            <div className={styles.cardMain}>
              <div className={styles.cardLeft}>
                <span className={styles.iconBadge} aria-hidden="true">
                  <StudioIcon studio={item.studio} size={18} />
                </span>
                <div className={styles.textGroup}>
                  <div className={styles.eyebrowRow}>
                    <span className={styles.studioTag}>{studioLabel(item.studio)}</span>
                    {badge && <span className={styles.statusPill}>{badge}</span>}
                  </div>
                  <p className={styles.title} title={item.title}>
                    {item.title}
                  </p>
                  {item.subtitle && (
                    <p className={styles.subtitle} title={item.subtitle}>
                      {item.subtitle}
                    </p>
                  )}
                </div>
              </div>
              <div className={styles.cardActions}>
                <button
                  type="button"
                  className={styles.openButton}
                  onClick={() => onTriggerAction(item)}
                >
                  <span>{item.cta_label || `Ouvrir ${studioLabel(item.studio)}`}</span>
                  <ArrowRight size={14} />
                </button>
                {standaloneHref && (
                  <a
                    href={standaloneHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={styles.newTabButton}
                    title={`Ouvrir ${studioLabel(item.studio)} dans un nouvel onglet`}
                    aria-label={`Ouvrir ${studioLabel(item.studio)} dans un nouvel onglet`}
                  >
                    <ExternalLink size={14} />
                  </a>
                )}
              </div>
            </div>
            {item.media_url && item.media_type === "audio" && (
              <div className={styles.mediaWrap}>
                <audio className={styles.audioPlayer} controls preload="metadata" src={item.media_url} />
              </div>
            )}
            {item.media_url && item.media_type === "image" && (
              <div className={styles.mediaWrap}>
                <button
                  type="button"
                  className={styles.imagePreviewButton}
                  onClick={() => onTriggerAction(item)}
                  title="Ouvrir cette création dans le Studio Image"
                >
                  <img
                    src={item.media_url}
                    alt={item.title}
                    loading="lazy"
                    className={styles.imagePreview}
                  />
                </button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function ChatStudioInlinePill({
  action,
  children,
  onTriggerAction,
}: {
  action: ChatToolAction;
  children: React.ReactNode;
  onTriggerAction: (action: ChatToolAction) => void;
}) {
  return (
    <button
      type="button"
      className={styles.inlinePill}
      title={`Ouvrir dans ${studioLabel(action.studio)}`}
      onClick={() => onTriggerAction(action)}
    >
      <StudioIcon studio={action.studio} size={12} />
      <span>{children}</span>
    </button>
  );
}

export function SlashCommandMenu({
  commands,
  selectedIndex,
  onSelect,
  onHoverIndex,
}: {
  commands: SlashToolCommandSpec[];
  selectedIndex: number;
  onSelect: (spec: SlashToolCommandSpec) => void;
  onHoverIndex: (index: number) => void;
}) {
  if (!commands.length) return null;

  return (
    <div className={styles.slashMenu} role="listbox" aria-label="Commandes rapides des outils et studios">
      <div className={styles.slashHeader}>
        <span className={styles.slashHeaderLeft}>
          <LayoutGrid size={13} />
          <span>Outils &amp; Studios ({commands.length})</span>
        </span>
        <span className={styles.slashHint}>↑↓ naviguer · Entrée choisir · Échap fermer</span>
      </div>
      <div className={styles.slashList}>
        {commands.map((spec, index) => {
          const selected = index === selectedIndex;
          return (
            <button
              key={spec.command}
              type="button"
              role="option"
              aria-selected={selected}
              className={`${styles.slashItem} ${selected ? styles.slashItemSelected : ""}`}
              onMouseDown={(event) => {
                event.preventDefault();
                onSelect(spec);
              }}
              onMouseEnter={() => onHoverIndex(index)}
            >
              <span className={styles.slashItemIcon} aria-hidden="true">
                <StudioIcon studio={spec.studio} size={15} />
              </span>
              <span className={styles.slashCommandBadge}>/{spec.command}</span>
              <span className={styles.slashItemBody}>
                <span className={styles.slashItemLabel}>{spec.label}</span>
                <span className={styles.slashItemDesc}>{spec.description}</span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
