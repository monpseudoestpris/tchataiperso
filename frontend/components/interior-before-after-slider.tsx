"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { GripVertical, Maximize2, Minimize2, RotateCcw, X, ZoomIn, ZoomOut } from "lucide-react";
import styles from "./interior-studio-modal.module.css";

interface InteriorBeforeAfterSliderProps {
  beforeUrl: string;
  afterUrl: string;
  beforeLabel?: string;
  afterLabel?: string;
}

type DragMode = "slider" | "pan" | null;

export function InteriorBeforeAfterSlider({
  beforeUrl,
  afterUrl,
  beforeLabel = "Avant",
  afterLabel = "Après",
}: InteriorBeforeAfterSliderProps) {
  const [position, setPosition] = useState(50);
  const [fullscreen, setFullscreen] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

  const dragModeRef = useRef<DragMode>(null);
  const panStartRef = useRef<{ clientX: number; clientY: number; origX: number; origY: number } | null>(null);

  const resetZoom = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  const closeFullscreen = useCallback(() => {
    setFullscreen(false);
    resetZoom();
  }, [resetZoom]);

  const adjustZoom = useCallback((delta: number) => {
    setZoom((prev) => {
      const next = Math.max(1, Math.min(3.5, Math.round((prev + delta) * 100) / 100));
      if (next <= 1) {
        setPan({ x: 0, y: 0 });
      }
      return next;
    });
  }, []);

  const updateFromClientX = useCallback((clientX: number, targetEl: HTMLDivElement) => {
    const rect = targetEl.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setPosition(Math.max(2, Math.min(98, Math.round(pct))));
  }, []);

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>, isFs: boolean) => {
      const target = e.target as HTMLElement;
      if (target.closest("button")) return;

      const onDivider = Boolean(target.closest("[data-slider-divider='1']"));
      if (isFs && zoom > 1 && !onDivider) {
        dragModeRef.current = "pan";
        panStartRef.current = {
          clientX: e.clientX,
          clientY: e.clientY,
          origX: pan.x,
          origY: pan.y,
        };
        e.currentTarget.setPointerCapture(e.pointerId);
        return;
      }

      dragModeRef.current = "slider";
      e.currentTarget.setPointerCapture(e.pointerId);
      updateFromClientX(e.clientX, e.currentTarget);
    },
    [pan.x, pan.y, updateFromClientX, zoom],
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (dragModeRef.current === "pan" && panStartRef.current) {
        const dx = e.clientX - panStartRef.current.clientX;
        const dy = e.clientY - panStartRef.current.clientY;
        setPan({ x: panStartRef.current.origX + dx, y: panStartRef.current.origY + dy });
        return;
      }
      if (dragModeRef.current === "slider") {
        updateFromClientX(e.clientX, e.currentTarget);
      }
    },
    [updateFromClientX],
  );

  const handlePointerUp = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    dragModeRef.current = null;
    panStartRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer already released
    }
  }, []);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        setPosition((p) => Math.max(2, p - 4));
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        setPosition((p) => Math.min(98, p + 4));
      } else if (e.key === "Home") {
        e.preventDefault();
        setPosition(5);
      } else if (e.key === "End") {
        e.preventDefault();
        setPosition(95);
      } else if (e.key === "f" || e.key === "F") {
        e.preventDefault();
        if (fullscreen) closeFullscreen();
        else setFullscreen(true);
      }
    },
    [closeFullscreen, fullscreen],
  );

  useEffect(() => {
    if (!fullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        closeFullscreen();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        setPosition((p) => Math.max(2, p - 4));
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        setPosition((p) => Math.min(98, p + 4));
      } else if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        adjustZoom(0.25);
      } else if (e.key === "-") {
        e.preventDefault();
        adjustZoom(-0.25);
      } else if (e.key === "0") {
        e.preventDefault();
        resetZoom();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [adjustZoom, closeFullscreen, fullscreen, resetZoom]);

  const renderStage = (isFs: boolean) => {
    const imgStyle: React.CSSProperties | undefined =
      isFs && zoom > 1
        ? {
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: "center center",
          }
        : undefined;

    return (
      <div
        className={isFs ? styles.sliderFsStage : styles.sliderStage}
        style={isFs && zoom > 1 ? { cursor: "grab" } : undefined}
        onPointerDown={(e) => handlePointerDown(e, isFs)}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onWheel={
          isFs
            ? (e) => {
                e.preventDefault();
                adjustZoom(e.deltaY < 0 ? 0.2 : -0.2);
              }
            : undefined
        }
      >
        <img src={afterUrl} alt={afterLabel} className={styles.sliderImg} style={imgStyle} draggable={false} />
        <div
          className={styles.sliderBeforeClip}
          style={{ clipPath: `inset(0 ${100 - position}% 0 0)` }}
        >
          <img src={beforeUrl} alt={beforeLabel} className={styles.sliderImg} style={imgStyle} draggable={false} />
        </div>

        <span className={`${styles.sliderBadge} ${styles.sliderBadgeLeft}`}>{beforeLabel}</span>
        <span className={`${styles.sliderBadge} ${styles.sliderBadgeRight}`}>{afterLabel}</span>

        {isFs && (
          <div className={styles.sliderZoomHud}>
            <button
              type="button"
              className={styles.sliderZoomBtn}
              onClick={() => adjustZoom(-0.25)}
              disabled={zoom <= 1}
              aria-label="Dézoomer"
              title="Dézoomer (-)"
            >
              <ZoomOut size={15} />
            </button>
            <span className={styles.sliderZoomValue}>{Math.round(zoom * 100)} %</span>
            <button
              type="button"
              className={styles.sliderZoomBtn}
              onClick={() => adjustZoom(0.25)}
              disabled={zoom >= 3.5}
              aria-label="Zoomer"
              title="Zoomer (+ ou molette)"
            >
              <ZoomIn size={15} />
            </button>
            {zoom > 1 && (
              <button
                type="button"
                className={styles.sliderZoomBtn}
                onClick={resetZoom}
                aria-label="Réinitialiser le zoom"
                title="Réinitialiser à 100 % (0)"
              >
                <RotateCcw size={14} />
              </button>
            )}
          </div>
        )}

        <button
          type="button"
          className={styles.sliderFsBtn}
          onClick={() => (isFs ? closeFullscreen() : setFullscreen(true))}
          title={isFs ? "Quitter le plein écran (Échap)" : "Voir en plein écran (F)"}
          aria-label={isFs ? "Quitter le plein écran" : "Voir le comparateur Avant/Après en plein écran"}
        >
          {isFs ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          <span>{isFs ? "Quitter" : "Plein écran"}</span>
        </button>

        <div
          role="slider"
          tabIndex={0}
          data-slider-divider="1"
          aria-label="Comparateur Avant et Après"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={position}
          onKeyDown={handleKeyDown}
          className={styles.sliderDivider}
          style={{ left: `${position}%` }}
        >
          <div className={styles.sliderHandle} data-slider-divider="1">
            <GripVertical size={15} />
          </div>
        </div>
      </div>
    );
  };

  return (
    <>
      {renderStage(false)}
      {fullscreen && typeof document !== "undefined"
        ? createPortal(
            <div
              className={styles.sliderFsOverlay}
              role="dialog"
              aria-modal="true"
              aria-label="Comparateur Avant / Après plein écran"
            >
              <button
                type="button"
                className={styles.sliderFsCloseTop}
                onClick={closeFullscreen}
                aria-label="Fermer le plein écran"
                title="Fermer (Échap)"
              >
                <X size={20} />
              </button>
              {renderStage(true)}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
