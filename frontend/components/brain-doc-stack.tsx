"use client";

import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FileText,
  Globe,
  Headphones,
  Image as ImageIcon,
  Plus,
  ShieldCheck,
  Video,
} from "lucide-react";
import { useRef, useState } from "react";
import type { BrainAttachedDoc } from "@/lib/brain-api";
import styles from "./brain-studio.module.css";

export interface BrainDocStackProps {
  docs: BrainAttachedDoc[];
  activeAnchor?: string | null;
  onAttachMore: () => void;
  onChangeDocStatus?: (assetUrl: string, status: "à voir" | "en cours" | "terminé") => void;
  attaching?: boolean;
}

export function BrainDocStack({
  docs,
  activeAnchor = null,
  onAttachMore,
  onChangeDocStatus,
  attaching = false,
}: BrainDocStackProps) {
  // 0..N-1 = mode Carrousel / Swipe (1 doc en grand) ; -1 = Tous empilés façon OneNote
  const [focusIdx, setFocusIdx] = useState<number>(0);
  const [collapsedUrls, setCollapsedUrls] = useState<Record<string, boolean>>({});
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);

  const safeFocusIdx =
    focusIdx === -1 ? -1 : docs.length === 0 ? 0 : Math.min(Math.max(0, focusIdx), docs.length - 1);

  const goPrev = () => {
    if (docs.length < 2) return;
    setFocusIdx((prev) => {
      const cur = prev < 0 || prev >= docs.length ? 0 : prev;
      return (cur - 1 + docs.length) % docs.length;
    });
  };

  const goNext = () => {
    if (docs.length < 2) return;
    setFocusIdx((prev) => {
      const cur = prev < 0 || prev >= docs.length ? 0 : prev;
      return (cur + 1) % docs.length;
    });
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (docs.length < 2 || e.touches.length !== 1) return;
    swipeStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    const start = swipeStartRef.current;
    swipeStartRef.current = null;
    if (!start || docs.length < 2 || e.changedTouches.length === 0) return;
    const dx = e.changedTouches[0].clientX - start.x;
    const dy = e.changedTouches[0].clientY - start.y;
    if (Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      if (dx < 0) goNext();
      else goPrev();
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (docs.length < 2 || e.pointerType === "touch") return;
    const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase() ?? "";
    if (["button", "a", "select", "input", "audio", "iframe"].includes(tag)) return;
    swipeStartRef.current = { x: e.clientX, y: e.clientY };
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "touch") return;
    const start = swipeStartRef.current;
    swipeStartRef.current = null;
    if (!start || docs.length < 2) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (Math.abs(dx) >= 64 && Math.abs(dx) > Math.abs(dy) * 1.35) {
      if (dx < 0) goNext();
      else goPrev();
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

  const toggleCollapse = (url: string) => {
    setCollapsedUrls((prev) => ({ ...prev, [url]: !prev[url] }));
  };

  return (
    <div
      className={styles.docStackRoot}
      tabIndex={docs.length > 1 ? 0 : undefined}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      onKeyDown={(ev) => {
        if (docs.length < 2) return;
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
        {docs.length > 1 && (
          <div className={styles.docSwipeNav} role="group" aria-label="Changer de document par glissement">
            <button
              type="button"
              className={styles.ghostIconBtn}
              style={{ minHeight: 24, padding: "2px 5px" }}
              onClick={goPrev}
              aria-label="Document précédent"
              title="Document précédent (← ou glisser vers la droite)"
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
              aria-label="Document suivant"
              title="Document suivant (→ ou glisser vers la gauche)"
            >
              <ChevronRight size={13} aria-hidden="true" />
            </button>
          </div>
        )}
        {docs.length > 1 && (
          <button
            type="button"
            className={`${styles.docChip} ${safeFocusIdx === -1 ? styles.docChipActive : ""}`}
            onClick={() => setFocusIdx(-1)}
          >
            Tous ({docs.length})
          </button>
        )}
        {docs.map((doc, idx) => {
          const isImg = doc.mime.startsWith("image/");
          const isAudio = doc.mime.startsWith("audio/");
          const isVideo = Boolean(doc.video_id) || doc.mime === "video/youtube";
          const isWebLink = doc.asset_url.startsWith("http://") || doc.asset_url.startsWith("https://");
          return (
            <button
              key={doc.asset_url}
              type="button"
              className={`${styles.docChip} ${safeFocusIdx === idx ? styles.docChipActive : ""}`}
              onClick={() => setFocusIdx(idx)}
              title={doc.filename}
            >
              {isVideo ? (
                <Video size={12} aria-hidden="true" />
              ) : isAudio ? (
                <Headphones size={12} aria-hidden="true" />
              ) : isImg ? (
                <ImageIcon size={12} aria-hidden="true" />
              ) : isWebLink ? (
                <Globe size={12} aria-hidden="true" />
              ) : (
                <FileText size={12} aria-hidden="true" />
              )}
              <span className={styles.docChipLabel}>{doc.filename}</span>
            </button>
          );
        })}
        <button
          type="button"
          className={styles.docChipAdd}
          onClick={onAttachMore}
          disabled={attaching}
          title="Ajouter un autre document à cette note"
        >
          <Plus size={12} aria-hidden="true" />
          <span>{attaching ? "…" : "Ajouter"}</span>
        </button>
      </div>

      <div className={isSingleFull ? styles.docStackSingle : styles.docStackScroll}>
        {visibleDocs.map((doc) => {
          const isCollapsed = Boolean(collapsedUrls[doc.asset_url]);
          const isImg = doc.mime.startsWith("image/");
          const isPdf = doc.mime === "application/pdf" || doc.filename.toLowerCase().endsWith(".pdf");
          const isYoutube = Boolean(doc.video_id);
          const isExternalUrl = doc.asset_url.startsWith("http://") || doc.asset_url.startsWith("https://");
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
                <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                  {localArchiveHref ? (
                    <a
                      href={localArchiveHref}
                      target="_blank"
                      rel="noopener noreferrer"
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
                    className={styles.provenanceLink}
                  >
                    <ExternalLink size={12} aria-hidden="true" />
                    <span>Ouvrir</span>
                  </a>
                </div>
              </div>
              {doc.summary_1l && (
                <div className={styles.docSummaryStrip}>{doc.summary_1l}</div>
              )}

              {!isCollapsed &&
                (isYoutube ? (
                  <iframe
                    key={`${doc.video_id}-${targetSeconds ?? 0}`}
                    src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(doc.video_id!)}${
                      targetSeconds != null && Number.isFinite(targetSeconds) && targetSeconds > 0
                        ? `?start=${targetSeconds}&autoplay=1`
                        : ""
                    }`}
                    title={doc.filename}
                    className={styles.docIframeStacked}
                    style={{ height: isSingleFull ? "420px" : "340px" }}
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                    allowFullScreen
                  />
                ) : doc.mime.startsWith("audio/") ? (
                  <div className={styles.docAudioWrap}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: "0.84rem", fontWeight: 600 }}>
                      <Headphones size={16} aria-hidden="true" />
                      <span>{doc.filename}</span>
                    </div>
                    <audio controls preload="metadata" src={doc.asset_url} style={{ width: "100%" }} />
                  </div>
                ) : isImg ? (
                  <div className={styles.docImageWrap}>
                    <img src={doc.asset_url} alt={doc.filename} className={styles.docImage} />
                  </div>
                ) : isPdf ? (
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
                ) : isExternalUrl ? (
                  <div className={styles.docFallbackRow}>
                    <span className={styles.docCardTitle}>{doc.asset_url}</span>
                    <a
                      href={doc.asset_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={styles.iconBtn}
                    >
                      <ExternalLink size={14} aria-hidden="true" />
                      <span>Ouvrir le lien</span>
                    </a>
                  </div>
                ) : (
                  <div className={styles.docFallbackRow}>
                    <span>{doc.filename}</span>
                    <a href={doc.asset_url} className={styles.iconBtn}>
                      <Download size={14} aria-hidden="true" />
                      <span>Télécharger</span>
                    </a>
                  </div>
                ))}
            </section>
          );
        })}
      </div>

      {docs.length > 1 && safeFocusIdx >= 0 && (
        <div className={styles.docSwipeFooter}>
          <div className={styles.docSwipeDots} role="tablist" aria-label="Pagination des documents">
            {docs.map((d, idx) => (
              <button
                key={d.asset_url}
                type="button"
                role="tab"
                aria-selected={safeFocusIdx === idx}
                aria-label={`Afficher ${d.filename}`}
                title={d.filename}
                className={`${styles.docSwipeDot} ${safeFocusIdx === idx ? styles.docSwipeDotActive : ""}`}
                onClick={() => setFocusIdx(idx)}
              />
            ))}
          </div>
          <span className={styles.countBadge}>Glisser ↔ ou ← / → pour changer de document</span>
        </div>
      )}
    </div>
  );
}
