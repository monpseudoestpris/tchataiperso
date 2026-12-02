"use client";

import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FileText,
  Film,
  Globe,
  Headphones,
  Image as ImageIcon,
  MoveHorizontal,
  Play,
  ShieldCheck,
  Video,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { BrainAttachedDoc } from "@/lib/brain-api";
import { BrainInsertMenu, type BrainResourceAddActions } from "./brain-insert-menu";
import styles from "./brain-studio.module.css";

export type BrainDocMediaKind = "youtube" | "video" | "audio" | "pdf" | "image" | "web" | "file";

const YT_ID_RE = /^[a-zA-Z0-9_-]{11}$/;

export function extractYoutubeVideoId(urlOrId?: string | null): string | null {
  const raw = (urlOrId ?? "").trim();
  if (!raw) return null;
  if (YT_ID_RE.test(raw)) return raw;
  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.toLowerCase();
    if (host === "youtu.be") {
      const candidate = parsed.pathname.split("/").filter(Boolean)[0] ?? "";
      return YT_ID_RE.test(candidate) ? candidate : null;
    }
    if (host.endsWith("youtube.com") || host.endsWith("youtube-nocookie.com")) {
      const v = parsed.searchParams.get("v");
      if (v && YT_ID_RE.test(v)) return v;
      const parts = parsed.pathname.split("/").filter(Boolean);
      if (parts.length >= 2 && ["embed", "shorts", "live", "v"].includes(parts[0])) {
        return YT_ID_RE.test(parts[1]) ? parts[1] : null;
      }
    }
  } catch {
    // URL non standard
  }
  return null;
}

export function classifyBrainDocMediaKind(doc: BrainAttachedDoc): BrainDocMediaKind {
  if (Boolean(extractYoutubeVideoId(doc.video_id || doc.asset_url)) || doc.mime === "video/youtube") {
    return "youtube";
  }
  const lowerName = doc.filename.toLowerCase();
  if (doc.mime.startsWith("video/") || /\.(mp4|mov|m4v|ogv)$/i.test(lowerName)) {
    return "video";
  }
  if (doc.mime.startsWith("audio/") || /\.(mp3|wav|m4a|ogg|flac)$/i.test(lowerName)) {
    return "audio";
  }
  if (doc.mime === "application/pdf" || lowerName.endsWith(".pdf")) {
    return "pdf";
  }
  if (doc.mime.startsWith("image/") || /\.(png|jpe?g|webp|gif)$/i.test(lowerName)) {
    return "image";
  }
  if (doc.asset_url.startsWith("http://") || doc.asset_url.startsWith("https://")) {
    return "web";
  }
  return "file";
}

export function computeSwipeStep(dx: number, dy: number, minDistancePx = 44, dominanceRatio = 1.2): -1 | 0 | 1 {
  if (Math.abs(dx) < minDistancePx) return 0;
  if (Math.abs(dx) <= Math.abs(dy) * dominanceRatio) return 0;
  return dx < 0 ? 1 : -1;
}

export function stepCarouselIndex(currentIdx: number, count: number, delta: -1 | 1): number {
  if (count <= 0) return 0;
  if (currentIdx < 0 || currentIdx >= count) {
    return delta === 1 ? 0 : count - 1;
  }
  return (currentIdx + delta + count) % count;
}

function renderDocKindIcon(kind: BrainDocMediaKind) {
  switch (kind) {
    case "youtube":
      return <Video size={12} aria-hidden="true" />;
    case "video":
      return <Film size={12} aria-hidden="true" />;
    case "audio":
      return <Headphones size={12} aria-hidden="true" />;
    case "image":
      return <ImageIcon size={12} aria-hidden="true" />;
    case "web":
      return <Globe size={12} aria-hidden="true" />;
    default:
      return <FileText size={12} aria-hidden="true" />;
  }
}

export interface BrainDocInlineStripProps {
  docs: BrainAttachedDoc[];
  attaching?: boolean;
  addActions: BrainResourceAddActions;
  onOpenDocAt: (index: number) => void;
}

export function BrainDocInlineStrip({
  docs,
  attaching = false,
  addActions,
  onOpenDocAt,
}: BrainDocInlineStripProps) {
  return (
    <div className={styles.docInlineStrip} aria-label="Ressources intégrées à cette note">
      <div className={styles.docStackChipsScroll}>
        {docs.map((doc, idx) => {
          const kind = classifyBrainDocMediaKind(doc);
          const archName = doc.asset_path?.startsWith("assets/")
            ? doc.asset_path.split("/").pop() ?? ""
            : "";
          const archHref =
            doc.archived_at && archName
              ? `/api/brain/assets/${encodeURIComponent(archName)}`
              : null;
          return (
            <span key={doc.asset_url} style={{ display: "inline-flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
              <button
                type="button"
                className={styles.docChip}
                onClick={() => onOpenDocAt(idx)}
                title={`Ouvrir ${doc.filename} côte à côte avec la note`}
              >
                {renderDocKindIcon(kind)}
                <span className={styles.docChipLabel}>{doc.filename}</span>
              </button>
              {archHref && (
                <a
                  href={archHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={styles.docChip}
                  style={{ color: "#16a34a", textDecoration: "none" }}
                  title={`Ouvrir la sauvegarde locale anti-link-rot (${doc.archived_at?.slice(0, 10)})`}
                >
                  <ShieldCheck size={12} aria-hidden="true" />
                  <span>Archive locale</span>
                </a>
              )}
            </span>
          );
        })}
      </div>
      <div className={styles.docStackAddSlot}>
        <BrainInsertMenu variant="chip" label="Ajouter" align="end" attaching={attaching} actions={addActions} />
      </div>
    </div>
  );
}

export interface BrainDocStackProps {
  docs: BrainAttachedDoc[];
  activeAnchor?: string | null;
  addActions: BrainResourceAddActions;
  focusIdx?: number;
  onChangeFocusIdx?: (idx: number) => void;
  onChangeDocStatus?: (assetUrl: string, status: "à voir" | "en cours" | "terminé") => void;
  attaching?: boolean;
}

export function BrainDocStack({
  docs,
  activeAnchor = null,
  addActions,
  focusIdx,
  onChangeFocusIdx,
  onChangeDocStatus,
  attaching = false,
}: BrainDocStackProps) {
  // 0..N-1 = mode Carrousel / Swipe (1 ressource en grand) ; -1 = Tous empilés façon OneNote
  const [internalFocusIdx, setInternalFocusIdx] = useState<number>(0);
  const [collapsedUrls, setCollapsedUrls] = useState<Record<string, boolean>>({});
  const [playingYoutubeUrl, setPlayingYoutubeUrl] = useState<string | null>(null);
  const [dragDx, setDragDx] = useState<number>(0);
  const [isDragging, setIsDragging] = useState<boolean>(false);

  const gestureRef = useRef<{
    x: number;
    y: number;
    axis: "x" | "y" | null;
    pointerId: number | null;
  } | null>(null);
  const suppressClickRef = useRef<boolean>(false);
  const wheelAccumXRef = useRef<number>(0);
  const wheelLastTsRef = useRef<number>(0);
  const wheelLockUntilRef = useRef<number>(0);
  const chipRefs = useRef<Record<number, HTMLButtonElement | null>>({});

  const rawFocusIdx = focusIdx !== undefined ? focusIdx : internalFocusIdx;
  const safeFocusIdx =
    rawFocusIdx === -1 ? -1 : docs.length === 0 ? 0 : Math.min(Math.max(0, rawFocusIdx), docs.length - 1);

  const selectFocus = (nextIdx: number) => {
    setPlayingYoutubeUrl(null);
    setDragDx(0);
    setIsDragging(false);
    if (onChangeFocusIdx) {
      onChangeFocusIdx(nextIdx);
    } else {
      setInternalFocusIdx(nextIdx);
    }
  };

  useEffect(() => {
    if (safeFocusIdx >= 0) {
      chipRefs.current[safeFocusIdx]?.scrollIntoView({
        behavior: "smooth",
        block: "nearest",
        inline: "nearest",
      });
    }
  }, [safeFocusIdx]);

  const goPrev = () => {
    if (docs.length < 2) return;
    selectFocus(stepCarouselIndex(safeFocusIdx, docs.length, -1));
  };

  const goNext = () => {
    if (docs.length < 2) return;
    selectFocus(stepCarouselIndex(safeFocusIdx, docs.length, 1));
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (docs.length < 2 || e.touches.length !== 1) return;
    gestureRef.current = {
      x: e.touches[0].clientX,
      y: e.touches[0].clientY,
      axis: null,
      pointerId: null,
    };
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    const start = gestureRef.current;
    if (!start || docs.length < 2 || e.touches.length !== 1) return;
    const dx = e.touches[0].clientX - start.x;
    const dy = e.touches[0].clientY - start.y;
    if (!start.axis && Math.hypot(dx, dy) >= 8) {
      start.axis = Math.abs(dx) > Math.abs(dy) * 1.15 ? "x" : "y";
    }
    if (start.axis === "x" && safeFocusIdx >= 0) {
      setIsDragging(true);
      setDragDx(Math.max(-140, Math.min(140, dx * 0.55)));
    }
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    const start = gestureRef.current;
    gestureRef.current = null;
    setDragDx(0);
    setIsDragging(false);
    if (!start || docs.length < 2 || e.changedTouches.length === 0) return;
    const dx = e.changedTouches[0].clientX - start.x;
    const dy = e.changedTouches[0].clientY - start.y;
    const step = computeSwipeStep(dx, dy, 42, 1.15);
    if (step !== 0) {
      selectFocus(stepCarouselIndex(safeFocusIdx, docs.length, step));
    }
  };

  const handleTouchCancel = () => {
    gestureRef.current = null;
    setDragDx(0);
    setIsDragging(false);
  };

  const shouldIgnorePointerSwipe = (e: React.PointerEvent<HTMLDivElement>): boolean => {
    const target = e.target as HTMLElement | null;
    if (!target) return false;
    if (target.closest("button, a, select, input, textarea, audio")) return true;
    const videoEl = target.closest("video");
    if (videoEl) {
      const rect = videoEl.getBoundingClientRect();
      // Laisser la barre de lecture native en bas du <video> interactive pour le scrubbing temporel
      if (e.clientY >= rect.bottom - 48) return true;
    }
    return false;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (docs.length < 2 || e.pointerType === "touch" || e.button !== 0) return;
    if (shouldIgnorePointerSwipe(e)) return;
    suppressClickRef.current = false;
    gestureRef.current = {
      x: e.clientX,
      y: e.clientY,
      axis: null,
      pointerId: e.pointerId,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = gestureRef.current;
    if (!start || e.pointerType === "touch" || start.pointerId !== e.pointerId) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (!start.axis && Math.hypot(dx, dy) >= 10) {
      start.axis = Math.abs(dx) > Math.abs(dy) * 1.2 ? "x" : "y";
    }
    if (start.axis === "x") {
      suppressClickRef.current = true;
      if (safeFocusIdx >= 0) {
        setIsDragging(true);
        setDragDx(Math.max(-140, Math.min(140, dx * 0.55)));
      }
    }
  };

  const finishPointerGesture = (clientX?: number, clientY?: number) => {
    const start = gestureRef.current;
    gestureRef.current = null;
    setDragDx(0);
    setIsDragging(false);
    if (start && clientX !== undefined && clientY !== undefined && docs.length >= 2) {
      const dx = clientX - start.x;
      const dy = clientY - start.y;
      const step = computeSwipeStep(dx, dy, 50, 1.2);
      if (step !== 0) {
        selectFocus(stepCarouselIndex(safeFocusIdx, docs.length, step));
      }
    }
    if (suppressClickRef.current && typeof window !== "undefined") {
      window.requestAnimationFrame(() => {
        suppressClickRef.current = false;
      });
    }
  };

  const handleStageWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (docs.length < 2) return;
    if (Math.abs(e.deltaX) < 6 || Math.abs(e.deltaX) <= Math.abs(e.deltaY) * 1.3) return;
    const now = performance.now();
    if (now < wheelLockUntilRef.current) return;
    if (now - wheelLastTsRef.current > 260) {
      wheelAccumXRef.current = 0;
    }
    wheelLastTsRef.current = now;
    wheelAccumXRef.current += e.deltaX;
    if (Math.abs(wheelAccumXRef.current) >= 58) {
      const step: -1 | 1 = wheelAccumXRef.current > 0 ? 1 : -1;
      wheelAccumXRef.current = 0;
      wheelLockUntilRef.current = now + 420;
      selectFocus(stepCarouselIndex(safeFocusIdx, docs.length, step));
    }
  };

  const targetPage = activeAnchor?.startsWith("page=")
    ? Number.parseInt(activeAnchor.slice(5), 10)
    : null;
  const targetSeconds = activeAnchor?.startsWith("t=")
    ? Number.parseInt(activeAnchor.slice(2), 10)
    : null;

  const visibleDocs = safeFocusIdx >= 0 && docs[safeFocusIdx] ? [docs[safeFocusIdx]] : docs;
  const isSingleFull = visibleDocs.length === 1;
  const activeSingleDoc = isSingleFull ? visibleDocs[0] : null;
  const activeSingleKind = activeSingleDoc ? classifyBrainDocMediaKind(activeSingleDoc) : null;
  const hasTimestampSeek = targetSeconds != null && Number.isFinite(targetSeconds) && targetSeconds > 0;
  const activeHasIframe =
    activeSingleDoc !== null &&
    !collapsedUrls[activeSingleDoc.asset_url] &&
    (activeSingleKind === "pdf" ||
      (activeSingleKind === "youtube" && (playingYoutubeUrl === activeSingleDoc.asset_url || hasTimestampSeek)));

  const toggleCollapse = (url: string) => {
    setCollapsedUrls((prev) => ({ ...prev, [url]: !prev[url] }));
  };

  return (
    <div
      className={styles.docStackRoot}
      tabIndex={docs.length > 1 ? 0 : undefined}
      onKeyDown={(ev) => {
        if (docs.length < 2) return;
        const tag = (ev.target as HTMLElement | null)?.tagName?.toLowerCase() ?? "";
        if (["input", "textarea", "select"].includes(tag)) return;
        if (ev.code === "ArrowRight") {
          ev.preventDefault();
          goNext();
        } else if (ev.code === "ArrowLeft") {
          ev.preventDefault();
          goPrev();
        }
      }}
    >
      <div className={styles.docStackStrip}>
        <div className={styles.docStackChipsScroll}>
          {docs.length > 1 && (
            <div className={styles.docSwipeNav} role="group" aria-label="Changer de ressource">
              <button
                type="button"
                className={styles.ghostIconBtn}
                style={{ minHeight: 24, padding: "2px 5px" }}
                onClick={goPrev}
                aria-label="Ressource précédente"
                title="Ressource précédente (← ou glisser vers la droite)"
              >
                <ChevronLeft size={13} aria-hidden="true" />
              </button>
              <span className={styles.countBadge} style={{ padding: "0 2px" }}>
                {safeFocusIdx === -1 ? `Tous (${docs.length})` : `${safeFocusIdx + 1} / ${docs.length}`}
              </span>
              <button
                type="button"
                className={styles.ghostIconBtn}
                style={{ minHeight: 24, padding: "2px 5px" }}
                onClick={goNext}
                aria-label="Ressource suivante"
                title="Ressource suivante (→ ou glisser vers la gauche)"
              >
                <ChevronRight size={13} aria-hidden="true" />
              </button>
            </div>
          )}
          {docs.length > 1 && (
            <button
              type="button"
              className={`${styles.docChip} ${safeFocusIdx === -1 ? styles.docChipActive : ""}`}
              onClick={() => selectFocus(-1)}
            >
              Tous ({docs.length})
            </button>
          )}
          {docs.map((doc, idx) => {
            const kind = classifyBrainDocMediaKind(doc);
            return (
              <button
                key={doc.asset_url}
                ref={(el) => {
                  chipRefs.current[idx] = el;
                }}
                type="button"
                className={`${styles.docChip} ${safeFocusIdx === idx ? styles.docChipActive : ""}`}
                onClick={() => selectFocus(idx)}
                title={doc.filename}
              >
                {renderDocKindIcon(kind)}
                <span className={styles.docChipLabel}>{doc.filename}</span>
              </button>
            );
          })}
        </div>

        <div className={styles.docStackAddSlot}>
          <BrainInsertMenu variant="chip" label="Ajouter" align="end" attaching={attaching} actions={addActions} />
        </div>
      </div>

      <div
        className={styles.docSwipeStage}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchCancel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(e) => {
          if (e.pointerType !== "touch") finishPointerGesture(e.clientX, e.clientY);
        }}
        onPointerCancel={() => finishPointerGesture()}
        onPointerLeave={(e) => {
          if (isDragging && e.pointerType !== "touch") finishPointerGesture(e.clientX, e.clientY);
        }}
        onWheel={handleStageWheel}
      >
        {docs.length > 1 && safeFocusIdx >= 0 && (
          <>
            <button
              type="button"
              className={`${styles.docStageNavBtn} ${styles.docStageNavBtnLeft}`}
              onClick={goPrev}
              aria-label="Ressource précédente"
              title={`Précédent (${((safeFocusIdx - 1 + docs.length) % docs.length) + 1}/${docs.length})`}
            >
              <ChevronLeft size={18} aria-hidden="true" />
            </button>
            <button
              type="button"
              className={`${styles.docStageNavBtn} ${styles.docStageNavBtnRight}`}
              onClick={goNext}
              aria-label="Ressource suivante"
              title={`Suivant (${((safeFocusIdx + 1) % docs.length) + 1}/${docs.length})`}
            >
              <ChevronRight size={18} aria-hidden="true" />
            </button>
            {activeHasIframe && (
              <>
                <div className={styles.docIframeSwipeEdgeLeft} aria-hidden="true" />
                <div className={styles.docIframeSwipeEdgeRight} aria-hidden="true" />
              </>
            )}
          </>
        )}

        <div
          className={`${isSingleFull ? styles.docStackSingle : styles.docStackScroll} ${styles.docSwipeTrack}`}
          style={
            isSingleFull && dragDx !== 0
              ? { transform: `translate3d(${Math.round(dragDx)}px, 0, 0)`, transition: "none" }
              : undefined
          }
        >
          {visibleDocs.map((doc) => {
            const isCollapsed = Boolean(collapsedUrls[doc.asset_url]);
            const kind = classifyBrainDocMediaKind(doc);
            const ytId = extractYoutubeVideoId(doc.video_id || doc.asset_url);
            const isYoutubeIframeOpen =
              kind === "youtube" &&
              Boolean(ytId) &&
              (playingYoutubeUrl === doc.asset_url || hasTimestampSeek || !isSingleFull);
            const archiveAssetName = doc.asset_path?.startsWith("assets/")
              ? doc.asset_path.split("/").pop() ?? ""
              : "";
            const localArchiveHref =
              doc.archived_at && archiveAssetName
                ? `/api/brain/assets/${encodeURIComponent(archiveAssetName)}`
                : null;

            return (
              <section key={doc.asset_url} className={isSingleFull ? styles.docCardFull : styles.docCard}>
                <div className={styles.docViewerHeader} style={{ flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className={styles.docCollapseBtn}
                    onClick={() => toggleCollapse(doc.asset_url)}
                    aria-expanded={!isCollapsed}
                  >
                    {isCollapsed ? (
                      <ChevronRight size={14} aria-hidden="true" />
                    ) : (
                      <ChevronDown size={14} aria-hidden="true" />
                    )}
                    <span className={styles.docCardTitle}>{doc.filename}</span>
                    {doc.page_count ? <span className={styles.countBadge}>{doc.page_count} p.</span> : null}
                  </button>
                  <div style={{ display: "inline-flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                    {kind === "youtube" && isSingleFull && playingYoutubeUrl === doc.asset_url && docs.length > 1 && (
                      <button
                        type="button"
                        className={styles.provenanceLink}
                        onClick={() => setPlayingYoutubeUrl(null)}
                        title="Revenir à l'aperçu glissable pour balayer les ressources à la souris ou au doigt"
                      >
                        <MoveHorizontal size={12} aria-hidden="true" />
                        <span>Aperçu glissable</span>
                      </button>
                    )}
                    {localArchiveHref ? (
                      <a
                        href={localArchiveHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        draggable={false}
                        className={styles.provenanceLink}
                        style={{ color: "#16a34a" }}
                        title={`Ouvrir la copie locale anti-link-rot archivée le ${doc.archived_at!.slice(0, 10)}`}
                      >
                        <ShieldCheck size={12} aria-hidden="true" />
                        <span>Archive locale</span>
                      </a>
                    ) : null}
                    {onChangeDocStatus && (
                      <select
                        className={styles.propSelect}
                        style={{ width: "auto", fontSize: "0.72rem", padding: "2px 6px" }}
                        value={doc.status || "à voir"}
                        aria-label={`Statut de lecture pour ${doc.filename}`}
                        onChange={(e) =>
                          onChangeDocStatus(doc.asset_url, e.target.value as "à voir" | "en cours" | "terminé")
                        }
                      >
                        <option value="à voir">À voir</option>
                        <option value="en cours">En cours</option>
                        <option value="terminé">Terminé</option>
                      </select>
                    )}
                    <a
                      href={doc.asset_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      draggable={false}
                      className={styles.provenanceLink}
                    >
                      <ExternalLink size={12} aria-hidden="true" />
                      <span>Ouvrir</span>
                    </a>
                  </div>
                </div>
                {doc.summary_1l && <div className={styles.docSummaryStrip}>{doc.summary_1l}</div>}

                {!isCollapsed &&
                  (kind === "youtube" && ytId ? (
                    isYoutubeIframeOpen ? (
                      <iframe
                        key={`${ytId}-${targetSeconds ?? 0}`}
                        src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(ytId)}?${
                          hasTimestampSeek ? `start=${targetSeconds}&autoplay=1` : "autoplay=1"
                        }`}
                        title={doc.filename}
                        className={styles.docIframeStacked}
                        style={{ height: isSingleFull ? "100%" : "340px", minHeight: isSingleFull ? "360px" : "340px" }}
                        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                        allowFullScreen
                      />
                    ) : (
                      <div className={styles.docYoutubeStage}>
                        <img
                          src={`https://i.ytimg.com/vi/${encodeURIComponent(ytId)}/hqdefault.jpg`}
                          alt={doc.filename}
                          draggable={false}
                          className={styles.docYoutubePoster}
                          onError={(e) => {
                            e.currentTarget.style.display = "none";
                          }}
                        />
                        <div className={styles.docYoutubeOverlay} />
                        <button
                          type="button"
                          className={styles.docYoutubePlayBtn}
                          onClick={() => {
                            if (!suppressClickRef.current) {
                              setPlayingYoutubeUrl(doc.asset_url);
                            }
                          }}
                          aria-label={`Lire la vidéo ${doc.filename}`}
                        >
                          <Play size={26} fill="currentColor" aria-hidden="true" />
                          <span>Lire la vidéo</span>
                        </button>
                        <div className={styles.docYoutubeBottomBar}>
                          <span className={styles.docYoutubeHint}>
                            {docs.length > 1
                              ? `Vidéo ${safeFocusIdx + 1}/${docs.length} · Glissez gauche/droite pour changer`
                              : "Vidéo YouTube"}
                          </span>
                          <a
                            href={doc.asset_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            draggable={false}
                            className={styles.docYoutubeExtLink}
                          >
                            <span>Regarder sur YouTube</span>
                            <ExternalLink size={12} aria-hidden="true" />
                          </a>
                        </div>
                      </div>
                    )
                  ) : kind === "video" ? (
                    <div className={styles.docVideoWrap}>
                      <video
                        key={`${doc.asset_url}-${targetSeconds ?? 0}`}
                        controls
                        preload="metadata"
                        playsInline
                        src={hasTimestampSeek ? `${doc.asset_url}#t=${targetSeconds}` : doc.asset_url}
                        className={styles.docVideoPlayer}
                      />
                    </div>
                  ) : doc.mime.startsWith("audio/") || kind === "audio" ? (
                    <div className={`${styles.docAudioWrap} ${isSingleFull ? styles.docAudioWrapFull : ""}`}>
                      <div className={styles.docAudioCard}>
                        <div className={styles.docAudioHeader}>
                          <span className={styles.docAudioBadge}>
                            <Headphones size={18} aria-hidden="true" />
                          </span>
                          <div style={{ minWidth: 0 }}>
                            <div className={styles.docAudioTitle}>{doc.filename}</div>
                            <div className={styles.docAudioSub}>
                              {docs.length > 1
                                ? `Piste sonore · Glissez gauche/droite pour passer à la ressource suivante`
                                : "Piste sonore attachée à la note"}
                            </div>
                          </div>
                        </div>
                        <audio controls preload="metadata" src={doc.asset_url} style={{ width: "100%" }} />
                      </div>
                    </div>
                  ) : kind === "image" ? (
                    <div className={styles.docImageWrap}>
                      <img src={doc.asset_url} alt={doc.filename} draggable={false} className={styles.docImage} />
                    </div>
                  ) : kind === "pdf" ? (
                    <iframe
                      key={`${doc.asset_url}-p${targetPage ?? 0}`}
                      src={
                        targetPage != null && Number.isFinite(targetPage) && targetPage > 0
                          ? `${doc.asset_url}#page=${targetPage}`
                          : doc.asset_url
                      }
                      title={doc.filename}
                      className={isSingleFull ? styles.docIframe : styles.docIframeStacked}
                    />
                  ) : kind === "web" ? (
                    <div className={`${styles.docFallbackRow} ${isSingleFull ? styles.docFallbackCardFull : ""}`}>
                      <span className={styles.docCardTitle}>{doc.asset_url}</span>
                      <a
                        href={doc.asset_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        draggable={false}
                        className={styles.iconBtn}
                      >
                        <ExternalLink size={14} aria-hidden="true" />
                        <span>Ouvrir le lien</span>
                      </a>
                    </div>
                  ) : (
                    <div className={`${styles.docFallbackRow} ${isSingleFull ? styles.docFallbackCardFull : ""}`}>
                      <span>{doc.filename}</span>
                      <a href={doc.asset_url} draggable={false} className={styles.iconBtn}>
                        <Download size={14} aria-hidden="true" />
                        <span>Télécharger</span>
                      </a>
                    </div>
                  ))}
              </section>
            );
          })}
        </div>
      </div>

      {docs.length > 1 && safeFocusIdx >= 0 && (
        <div className={styles.docSwipeFooter} onWheel={handleStageWheel}>
          <div className={styles.docSwipeDots} role="tablist" aria-label="Pagination des ressources">
            {docs.map((d, idx) => (
              <button
                key={d.asset_url}
                type="button"
                role="tab"
                aria-selected={safeFocusIdx === idx}
                aria-label={`Afficher ${d.filename}`}
                title={d.filename}
                className={`${styles.docSwipeDot} ${safeFocusIdx === idx ? styles.docSwipeDotActive : ""}`}
                onClick={() => selectFocus(idx)}
              />
            ))}
          </div>
          <span className={styles.countBadge}>Glisser ↔ ou ← / → pour changer de ressource</span>
        </div>
      )}
    </div>
  );
}
