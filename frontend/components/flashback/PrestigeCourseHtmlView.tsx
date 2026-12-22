"use client";

import React, { Fragment, useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpenCheck,
  Calendar,
  Download,
  ExternalLink,
  ListTree,
  Maximize2,
  Minimize2,
  Minus,
  Play,
  Plus,
  RefreshCw,
} from "lucide-react";
import { ChatDiagramBlock, diagramKindFromClass } from "@/components/diagrams/ChatDiagramBlock";
import { formatAnchorShortLabel } from "@/lib/flashback/citationFormat";
import { getCourseHtmlExportUrl } from "@/lib/flashback/courseDocuments";
import { renderLatexToHtml, splitTextWithMath } from "@/lib/flashback/latexMathPreview";
import { OFFLINE_DISABLED_REASON, useOfflineMode } from "@/lib/offline-mode";
import { RichMarkdownMath } from "./RichMarkdownMath";
import styles from "./PrestigeCourseHtmlView.module.css";

const ALLOWED_TAGS = new Set([
  "article",
  "section",
  "header",
  "nav",
  "footer",
  "aside",
  "div",
  "span",
  "p",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "ul",
  "ol",
  "li",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
  "blockquote",
  "pre",
  "code",
  "strong",
  "em",
  "b",
  "i",
  "u",
  "mark",
  "sup",
  "sub",
  "hr",
  "br",
  "figure",
  "figcaption",
  "details",
  "summary",
  "small",
  "abbr",
  "kbd",
  "dl",
  "dt",
  "dd",
  "a",
  "img",
]);

const VOID_TAGS = new Set(["br", "hr", "img"]);
const FONT_SCALE_STORAGE_KEY = "flash2:courseFontScale";
const FONT_SCALE_MIN = 90;
const FONT_SCALE_MAX = 125;
const FONT_SCALE_STEP = 5;

interface TocEntry {
  id: string;
  num: string;
  title: string;
}

function readStoredFontScale(): number {
  try {
    const raw = window.localStorage.getItem(FONT_SCALE_STORAGE_KEY);
    const parsed = raw ? Number(raw) : NaN;
    if (Number.isFinite(parsed) && parsed >= FONT_SCALE_MIN && parsed <= FONT_SCALE_MAX) {
      return parsed;
    }
  } catch {
    // Repli silencieux si localStorage est indisponible (SSR / CSP)
  }
  return 100;
}

function writeStoredFontScale(value: number): void {
  try {
    window.localStorage.setItem(FONT_SCALE_STORAGE_KEY, String(value));
  } catch {
    // Repli silencieux
  }
}

function renderTextWithMathNodes(text: string, prefix: string): React.ReactNode {
  if (!text) {
    return null;
  }
  if (!text.includes("$") && !text.includes("\\")) {
    return text;
  }
  const segments = splitTextWithMath(text);
  if (segments.length === 0) {
    return text;
  }
  return segments.map((seg, idx) => {
    const nodeKey = `${prefix}-m-${idx}`;
    if (seg.kind === "text") {
      return <Fragment key={nodeKey}>{seg.content}</Fragment>;
    }
    const displayMode = seg.kind === "display_math";
    const rendered = renderLatexToHtml(seg.latex, displayMode);
    if (displayMode) {
      return (
        <span
          key={nodeKey}
          className={styles.mathDisplay}
          dangerouslySetInnerHTML={{ __html: rendered }}
        />
      );
    }
    return <span key={nodeKey} dangerouslySetInnerHTML={{ __html: rendered }} />;
  });
}

/**
 * Normalise les anciennes URLs internes issues de HTML importés depuis flash2/data
 * (/api/ingestion/* -> /api/flashback/ingestion/*, /api/vault/* -> /api/flashback/vault/*).
 */
export function normalizeLegacyFlashbackApiUrl(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith("/api/ingestion/")) {
    return `/api/flashback/ingestion/${trimmed.slice("/api/ingestion/".length)}`;
  }
  if (trimmed.startsWith("/api/vault/")) {
    return `/api/flashback/vault/${trimmed.slice("/api/vault/".length)}`;
  }
  return trimmed;
}

function isSafeInternalOrHttpsUrl(raw: string, allowExternalHttps: boolean): boolean {
  const trimmed = raw.trim();
  if (!trimmed) {
    return false;
  }
  if (trimmed.startsWith("#") || trimmed.startsWith("/api/")) {
    return true;
  }
  if (allowExternalHttps) {
    try {
      const parsed = new URL(trimmed);
      return parsed.protocol === "https:";
    } catch {
      return false;
    }
  }
  return false;
}

const VALID_YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/;

interface YoutubeCardMoment {
  seconds: number;
  label: string;
  href: string;
}

function parseYoutubeSecondsFromHref(href: string): number {
  try {
    const parsed = new URL(href);
    const rawT = parsed.searchParams.get("t") || parsed.searchParams.get("start") || "";
    const match = rawT.match(/^(\d{1,6})s?$/i);
    return match ? Number(match[1]) : 0;
  } catch {
    return 0;
  }
}

function CourseYoutubeCard({
  videoId,
  initialStart,
  title,
  author,
  duration,
  pointText,
  summaryText,
  moments,
  watchUrl,
}: {
  videoId: string;
  initialStart: number;
  title: string;
  author: string;
  duration: string;
  pointText: string;
  summaryText: string;
  moments: YoutubeCardMoment[];
  watchUrl: string;
}) {
  const [playing, setPlaying] = useState(false);
  const [startSeconds, setStartSeconds] = useState(initialStart);
  const { isOffline } = useOfflineMode();

  const safeStart = Math.max(0, Math.floor(startSeconds));
  const embedSrc = `https://www.youtube-nocookie.com/embed/${videoId}?start=${safeStart}&autoplay=1&rel=0`;

  return (
    <figure className={styles.youtubeCard}>
      <div className={styles.youtubeCardHeader}>
        <span className={styles.youtubeBadge}>
          <Play size={12} aria-hidden="true" />
          Vidéo YouTube vérifiée (transcript)
        </span>
        {(author || duration) && (
          <span className={styles.youtubeMeta}>
            {[author, duration].filter(Boolean).join(" · ")}
          </span>
        )}
      </div>
      <h4 className={styles.youtubeTitle}>{title}</h4>
      {pointText && (
        <p className={styles.youtubePoint}>
          <strong>Point illustré :</strong> {pointText}
        </p>
      )}
      {summaryText && <p className={styles.youtubeSummary}>{summaryText}</p>}

      {playing && !isOffline ? (
        <div className={styles.youtubePlayerWrap}>
          <iframe
            key={`${videoId}-${safeStart}`}
            src={embedSrc}
            title={title}
            className={styles.youtubeIframe}
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
          />
        </div>
      ) : null}

      {moments.length > 0 && (
        <div className={styles.youtubeMoments}>
          {moments.map((m, idx) => (
            <button
              key={`${m.seconds}-${idx}`}
              type="button"
              className={styles.youtubeMomentBtn}
              disabled={isOffline}
              onClick={() => {
                setStartSeconds(m.seconds);
                setPlaying(true);
              }}
              title={
                isOffline
                  ? OFFLINE_DISABLED_REASON
                  : `Lire à partir de ${m.seconds} s dans le lecteur`
              }
            >
              {m.label}
            </button>
          ))}
        </div>
      )}

      <div className={styles.youtubeActions}>
        <button
          type="button"
          className={styles.youtubePlayBtn}
          disabled={isOffline}
          title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
          onClick={() => setPlaying((prev) => !prev)}
        >
          <Play size={13} aria-hidden="true" />
          <span>
            {isOffline
              ? "Lecteur YouTube hors-ligne (résumé ci-dessus disponible)"
              : playing
                ? "Masquer le lecteur"
                : "Regarder la vidéo ici"}
          </span>
        </button>
        <a
          href={watchUrl}
          target="_blank"
          rel="noopener noreferrer"
          className={styles.youtubeExternalLink}
        >
          <ExternalLink size={13} aria-hidden="true" />
          <span>Ouvrir sur YouTube</span>
        </a>
      </div>
    </figure>
  );
}

function domNodeToReact(node: Node, nodePath: string): React.ReactNode {
  if (node.nodeType === Node.TEXT_NODE) {
    return renderTextWithMathNodes(node.textContent ?? "", nodePath);
  }
  if (node.nodeType !== Node.ELEMENT_NODE) {
    return null;
  }

  const el = node as Element;
  const tag = el.tagName.toLowerCase();
  if (!ALLOWED_TAGS.has(tag)) {
    return null;
  }

  if (tag === "pre") {
    const codeChild = el.querySelector("code");
    const className = codeChild?.getAttribute("class") ?? "";
    const diagKind = diagramKindFromClass(className);
    const diagSource = (codeChild?.textContent ?? "").trim();
    if (diagKind && diagSource) {
      return <ChatDiagramBlock key={nodePath} kind={diagKind} source={diagSource} />;
    }
  }

  if (tag === "figure" && el.classList.contains("prestige-youtube-card")) {
    const videoId = (el.getAttribute("data-youtube-id") ?? "").trim();
    if (VALID_YOUTUBE_ID_RE.test(videoId)) {
      const initialStart = Math.max(0, Number(el.getAttribute("data-youtube-start") ?? "0") || 0);
      const ytTitle =
        (el.getAttribute("data-youtube-title") ?? "").trim() ||
        (el.querySelector(".prestige-youtube-title")?.textContent ?? "").trim() ||
        "Vidéo explicative YouTube";
      const ytAuthor = (el.getAttribute("data-youtube-author") ?? "").trim();
      const ytDuration = (el.getAttribute("data-youtube-duration") ?? "").trim();
      const summaryText = (el.querySelector(".prestige-youtube-summary")?.textContent ?? "").trim();
      const metaEls = Array.from(el.querySelectorAll(".prestige-youtube-meta"));
      const pointRaw =
        metaEls.find((m) => (m.textContent ?? "").includes("Point illustré"))?.textContent ?? "";
      const pointText = pointRaw.replace(/^Point illustré\s*:\s*/i, "").trim();
      const momentLinks = Array.from(el.querySelectorAll(".prestige-youtube-moments a"));
      const moments: YoutubeCardMoment[] = momentLinks
        .map((a) => {
          const href = a.getAttribute("href") ?? "";
          if (!isSafeInternalOrHttpsUrl(href, true)) return null;
          return {
            seconds: parseYoutubeSecondsFromHref(href),
            label: (a.textContent ?? "").trim(),
            href,
          };
        })
        .filter((m): m is YoutubeCardMoment => m !== null && m.label.length > 0);
      const watchUrl =
        initialStart > 0
          ? `https://www.youtube.com/watch?v=${videoId}&t=${initialStart}s`
          : `https://www.youtube.com/watch?v=${videoId}`;

      return (
        <CourseYoutubeCard
          key={nodePath}
          videoId={videoId}
          initialStart={initialStart}
          title={ytTitle}
          author={ytAuthor}
          duration={ytDuration}
          pointText={pointText}
          summaryText={summaryText}
          moments={moments}
          watchUrl={watchUrl}
        />
      );
    }
  }

  if (tag === "span" && el.classList.contains("anchor-badge")) {
    const anchorCode = el.getAttribute("data-anchor") ?? "";
    const label = anchorCode ? formatAnchorShortLabel(anchorCode) : (el.textContent ?? "");
    return (
      <span key={nodePath} className={styles.anchorChip} title={`Repère ${anchorCode || label}`}>
        {label}
      </span>
    );
  }

  const props: Record<string, unknown> = { key: nodePath };
  const className = el.getAttribute("class");
  if (className) {
    props.className = className;
  }
  const idAttr = el.getAttribute("id");
  if (idAttr) {
    props.id = idAttr;
  }
  const ariaLabel = el.getAttribute("aria-label");
  if (ariaLabel) {
    props["aria-label"] = ariaLabel;
  }
  for (const dataAttr of [
    "data-callout",
    "data-callout-label",
    "data-prestige-v",
    "data-section-id",
    "data-doc-index",
    "data-doc-kind",
    "data-level",
    "data-anchor-code",
    "data-page-number",
  ]) {
    const val = el.getAttribute(dataAttr);
    if (val !== null) {
      props[dataAttr] = val;
    }
  }

  if (tag === "img") {
    const normalizedSrc = normalizeLegacyFlashbackApiUrl(el.getAttribute("src") ?? "");
    if (!isSafeInternalOrHttpsUrl(normalizedSrc, false)) {
      return null;
    }
    props.src = normalizedSrc;
    props.alt = el.getAttribute("alt") ?? "Illustration du cours";
    props.loading = "lazy";
    return React.createElement("img", props);
  }

  if (tag === "a") {
    const normalizedHref = normalizeLegacyFlashbackApiUrl(el.getAttribute("href") ?? "");
    if (!isSafeInternalOrHttpsUrl(normalizedHref, true)) {
      return (
        <span key={nodePath}>
          {Array.from(el.childNodes).map((child, idx) =>
            domNodeToReact(child, `${nodePath}-${idx}`),
          )}
        </span>
      );
    }
    if (normalizedHref.startsWith("#")) {
      props.href = normalizedHref;
      props.onClick = (ev: React.MouseEvent<HTMLAnchorElement>) => {
        ev.preventDefault();
        const targetId = normalizedHref.slice(1);
        const root = ev.currentTarget.closest("[data-prestige-body]");
        if (!root || !targetId) {
          return;
        }
        const target = root.querySelector(`[id="${CSS.escape(targetId)}"]`);
        if (target instanceof HTMLElement) {
          target.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      };
    } else {
      props.href = normalizedHref;
      props.target = "_blank";
      props.rel = "noopener noreferrer";
    }
  }

  if (VOID_TAGS.has(tag)) {
    return React.createElement(tag, props);
  }

  const children = Array.from(el.childNodes).map((child, idx) =>
    domNodeToReact(child, `${nodePath}-${idx}`),
  );
  return React.createElement(tag, props, ...children);
}

export interface PrestigeCourseHtmlViewProps {
  courseId: string;
  title: string;
  styledHtml: string;
  ocrMarkdown: string;
  addedDateLabel?: string;
  addedDateFullLabel?: string;
  regenerating?: boolean;
  onRegenerateCourse?: () => void;
  scrollContainerRef?: React.RefObject<HTMLDivElement | null>;
  compact?: boolean;
}

export function PrestigeCourseHtmlView({
  courseId,
  title,
  styledHtml,
  ocrMarkdown,
  addedDateLabel,
  addedDateFullLabel,
  regenerating = false,
  onRegenerateCourse,
  scrollContainerRef,
  compact = false,
}: PrestigeCourseHtmlViewProps) {
  const [fullscreen, setFullscreen] = useState(false);
  const [fontScale, setFontScale] = useState<number>(() =>
    typeof window === "undefined" ? 100 : readStoredFontScale(),
  );
  const [tocOpen, setTocOpen] = useState(true);
  const [activeSectionId, setActiveSectionId] = useState<string | null>(null);
  const [readProgress, setReadProgress] = useState(0);
  const articleRef = useRef<HTMLDivElement | null>(null);
  const fullscreenRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!fullscreen) {
      return;
    }
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.code === "Escape") {
        setFullscreen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [fullscreen]);

  const isPrestigeDoc =
    styledHtml.includes("prestige-course") && styledHtml.includes("prestige-hero");

  const { parsedNodes, tocEntries } = useMemo(() => {
    if (!isPrestigeDoc || typeof DOMParser === "undefined") {
      return { parsedNodes: null, tocEntries: [] as TocEntry[] };
    }
    const doc = new DOMParser().parseFromString(styledHtml, "text/html");
    const rootArticle =
      doc.body.querySelector("article.prestige-course") ?? doc.body.firstElementChild;
    if (!rootArticle) {
      return { parsedNodes: null, tocEntries: [] as TocEntry[] };
    }
    const sections = Array.from(rootArticle.querySelectorAll("section.prestige-section[id]"));
    const entries: TocEntry[] = sections.map((sec, index) => {
      const id = sec.getAttribute("id") ?? `doc-${index + 1}`;
      const num =
        sec.querySelector(".prestige-section-num")?.textContent?.trim() ??
        String(index + 1).padStart(2, "0");
      const heading = sec.querySelector("h2")?.textContent?.trim() ?? `Partie ${index + 1}`;
      return { id, num, title: heading };
    });
    return {
      parsedNodes: domNodeToReact(rootArticle, "prestige-root"),
      tocEntries: entries,
    };
  }, [isPrestigeDoc, styledHtml]);

  const showSideToc = !compact && tocOpen && tocEntries.length >= 2;

  useEffect(() => {
    if (!showSideToc || typeof IntersectionObserver === "undefined") {
      return;
    }
    const root = articleRef.current;
    if (!root) {
      return;
    }
    const targets = tocEntries
      .map((entry) => root.querySelector(`[id="${CSS.escape(entry.id)}"]`))
      .filter((el): el is HTMLElement => el instanceof HTMLElement);
    if (targets.length === 0) {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((item) => item.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]?.target.id) {
          setActiveSectionId(visible[0].target.id);
        }
      },
      { rootMargin: "-10% 0px -65% 0px", threshold: 0.05 },
    );
    for (const target of targets) {
      observer.observe(target);
    }
    return () => observer.disconnect();
  }, [showSideToc, tocEntries]);

  function adjustFontScale(delta: number) {
    setFontScale((prev) => {
      const next = Math.max(FONT_SCALE_MIN, Math.min(FONT_SCALE_MAX, prev + delta));
      writeStoredFontScale(next);
      return next;
    });
  }

  function jumpToSection(sectionId: string) {
    const root = articleRef.current;
    if (!root) {
      return;
    }
    const target = root.querySelector(`[id="${CSS.escape(sectionId)}"]`);
    if (target instanceof HTMLElement) {
      setActiveSectionId(sectionId);
      target.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  useEffect(() => {
    if (compact) {
      return;
    }
    const scroller = fullscreen ? fullscreenRef.current : scrollContainerRef?.current;
    if (!scroller) {
      return;
    }
    const updateProgress = () => {
      const maxScroll = scroller.scrollHeight - scroller.clientHeight;
      if (maxScroll <= 0) {
        setReadProgress(0);
        return;
      }
      setReadProgress(
        Math.min(100, Math.max(0, Math.round((scroller.scrollTop / maxScroll) * 100))),
      );
    };
    const rafId = window.requestAnimationFrame(updateProgress);
    scroller.addEventListener("scroll", updateProgress, { passive: true });
    return () => {
      window.cancelAnimationFrame(rafId);
      scroller.removeEventListener("scroll", updateProgress);
    };
  }, [compact, fullscreen, scrollContainerRef, styledHtml]);

  const exportUrl = getCourseHtmlExportUrl(courseId);

  return (
    <div
      ref={fullscreen ? fullscreenRef : undefined}
      className={fullscreen ? styles.fullscreenBackdrop : styles.wrapper}
    >
      {!compact && (
        <div className={styles.progressTrack} aria-hidden="true">
          <div className={styles.progressFill} style={{ width: `${readProgress}%` }} />
        </div>
      )}

      {!compact && (
        <div className={styles.toolbar} style={fullscreen ? undefined : { justifyContent: "flex-end" }}>
          {fullscreen && (
            <div className={styles.toolbarLeft}>
              <span className={styles.toolbarTitle}>
                <BookOpenCheck size={15} strokeWidth={1.9} aria-hidden="true" />
                <span>{isPrestigeDoc ? "Manuel éditorial unifié" : title}</span>
              </span>
              {addedDateLabel && (
                <span className={styles.toolbarDate} title={addedDateFullLabel ?? addedDateLabel}>
                  <Calendar size={12} strokeWidth={1.9} aria-hidden="true" />
                  {addedDateLabel}
                </span>
              )}
            </div>
          )}

          <div className={styles.toolbarActions}>
            {fullscreen && onRegenerateCourse && (
              <button
                type="button"
                className={`${styles.actionBtn} ${styles.actionBtnAccent}`}
                onClick={onRegenerateCourse}
                disabled={regenerating}
                title="Fusionner et régénérer tout le cours avec l'IA à partir de tous ses documents et vidéos"
              >
                <RefreshCw
                  size={13}
                  strokeWidth={2}
                  className={regenerating ? styles.spinIcon : undefined}
                  aria-hidden="true"
                />
                {regenerating ? "Régénération…" : "Régénérer le cours"}
              </button>
            )}

            <div className={styles.fontStepper} role="group" aria-label="Taille du texte">
              <button
                type="button"
                className={styles.stepperBtn}
                onClick={() => adjustFontScale(-FONT_SCALE_STEP)}
                disabled={fontScale <= FONT_SCALE_MIN}
                title="Réduire la taille du texte"
                aria-label="Réduire la taille du texte"
              >
                <Minus size={13} aria-hidden="true" />
              </button>
              <span className={styles.stepperVal}>{fontScale}%</span>
              <button
                type="button"
                className={styles.stepperBtn}
                onClick={() => adjustFontScale(FONT_SCALE_STEP)}
                disabled={fontScale >= FONT_SCALE_MAX}
                title="Agrandir la taille du texte"
                aria-label="Agrandir la taille du texte"
              >
                <Plus size={13} aria-hidden="true" />
              </button>
            </div>

            {tocEntries.length >= 2 && (
              <button
                type="button"
                className={`${styles.actionBtn} ${tocOpen ? styles.actionBtnActive : ""}`}
                onClick={() => setTocOpen((v) => !v)}
                aria-pressed={tocOpen}
                title={tocOpen ? "Masquer le sommaire latéral" : "Afficher le sommaire latéral"}
              >
                <ListTree size={14} strokeWidth={1.85} aria-hidden="true" />
                Sommaire
              </button>
            )}

            <button
              type="button"
              className={styles.actionBtn}
              onClick={() => setFullscreen((v) => !v)}
            >
              {fullscreen ? (
                <>
                  <Minimize2 size={14} strokeWidth={1.85} aria-hidden="true" />
                  Quitter
                </>
              ) : (
                <>
                  <Maximize2 size={14} strokeWidth={1.85} aria-hidden="true" />
                  Plein écran
                </>
              )}
            </button>

            <a href={exportUrl} download className={styles.actionBtn}>
              <Download size={14} strokeWidth={1.85} aria-hidden="true" />
              .html
            </a>
          </div>
        </div>
      )}

      <div
        className={`${styles.editorialGrid} ${showSideToc ? styles.editorialGridWithToc : ""}`}
      >
        <div
          ref={articleRef}
          data-prestige-body="true"
          className={`${styles.prestigeBody} ${compact ? styles.prestigeBodyCompact : ""} ${
            showSideToc ? styles.hasSideToc : ""
          }`}
          style={
            !compact
              ? ({ "--course-font-scale": `${fontScale / 100}` } as React.CSSProperties)
              : undefined
          }
        >
          {parsedNodes ?? (
            <RichMarkdownMath markdown={ocrMarkdown} title={title} compact={compact} />
          )}
        </div>

        {showSideToc && (
          <aside className={styles.sideToc} aria-label="Sommaire du cours">
            <div className={styles.sideTocInner}>
              <p className={styles.sideTocTitle}>Sommaire</p>
              <ol className={styles.sideTocList}>
                {tocEntries.map((entry) => {
                  const isActive = (activeSectionId ?? tocEntries[0]?.id) === entry.id;
                  return (
                    <li key={entry.id}>
                      <button
                        type="button"
                        className={`${styles.sideTocBtn} ${isActive ? styles.sideTocBtnActive : ""}`}
                        onClick={() => jumpToSection(entry.id)}
                      >
                        <span className={styles.sideTocNum}>{entry.num}</span>
                        <span className={styles.sideTocText}>{entry.title}</span>
                      </button>
                    </li>
                  );
                })}
              </ol>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
