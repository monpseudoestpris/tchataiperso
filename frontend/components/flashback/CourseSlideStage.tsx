"use client";

import React, { useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Maximize2, Minimize2 } from "lucide-react";
import styles from "./CourseSlideStage.module.css";

export interface CourseSlideStageHandle {
  toggleFullscreen: () => void;
}

export interface CourseSlideStageProps {
  slideIndex: number;
  totalSlides: number;
  slideTitle: string;
  slidesMeta: ReadonlyArray<{ slide_number: number; title: string }>;
  onSelectSlide: (nextIndex: number) => void;
  stageHandleRef?: React.Ref<CourseSlideStageHandle>;
  children: React.ReactNode;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  if (target.isContentEditable) {
    return true;
  }
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

export function CourseSlideStage({
  slideIndex,
  totalSlides,
  slideTitle,
  slidesMeta,
  onSelectSlide,
  stageHandleRef,
  children,
}: CourseSlideStageProps) {
  const [isFullscreen, setIsFullscreen] = useState(false);
  const stageRef = useRef<HTMLDivElement | null>(null);

  const goPrev = useCallback(() => {
    if (slideIndex > 0) {
      onSelectSlide(slideIndex - 1);
    }
  }, [slideIndex, onSelectSlide]);

  const goNext = useCallback(() => {
    if (slideIndex < totalSlides - 1) {
      onSelectSlide(slideIndex + 1);
    }
  }, [slideIndex, totalSlides, onSelectSlide]);

  const toggleFullscreen = useCallback(() => {
    if (isFullscreen) {
      if (typeof document !== "undefined" && document.fullscreenElement) {
        void document.exitFullscreen().catch(() => undefined);
      }
      setIsFullscreen(false);
      return;
    }
    setIsFullscreen(true);
    const el = stageRef.current;
    if (el && typeof el.requestFullscreen === "function") {
      void el.requestFullscreen().catch(() => undefined);
    }
  }, [isFullscreen]);

  useImperativeHandle(
    stageHandleRef,
    () => ({ toggleFullscreen }),
    [toggleFullscreen],
  );

  // Synchronise la sortie du plein écran natif (ex. touche Échap du navigateur)
  useEffect(() => {
    function handleFsChange() {
      if (!document.fullscreenElement && isFullscreen) {
        setIsFullscreen(false);
      }
    }
    document.addEventListener("fullscreenchange", handleFsChange);
    return () => document.removeEventListener("fullscreenchange", handleFsChange);
  }, [isFullscreen]);

  // Navigation clavier globale (sans bloquer la saisie dans les champs texte)
  useEffect(() => {
    function handleKeyDown(ev: KeyboardEvent) {
      if (ev.ctrlKey || ev.metaKey || ev.altKey) {
        return;
      }
      if (isEditableElement(ev.target)) {
        return;
      }

      if (ev.key === "ArrowLeft" || ev.key === "PageUp") {
        if (slideIndex > 0) {
          ev.preventDefault();
          goPrev();
        }
        return;
      }

      if (ev.key === "ArrowRight" || ev.key === "PageDown") {
        if (slideIndex < totalSlides - 1) {
          ev.preventDefault();
          goNext();
        }
        return;
      }

      if (ev.key === " " && isFullscreen) {
        ev.preventDefault();
        goNext();
        return;
      }

      if (ev.key === "Home" && slideIndex !== 0) {
        ev.preventDefault();
        onSelectSlide(0);
        return;
      }

      if (ev.key === "End" && totalSlides > 0 && slideIndex !== totalSlides - 1) {
        ev.preventDefault();
        onSelectSlide(totalSlides - 1);
        return;
      }

      if (ev.key === "f" || ev.key === "F") {
        ev.preventDefault();
        toggleFullscreen();
        return;
      }

      if (ev.key === "Escape" && isFullscreen) {
        ev.preventDefault();
        toggleFullscreen();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [goNext, goPrev, isFullscreen, onSelectSlide, slideIndex, toggleFullscreen, totalSlides]);

  const canPrev = slideIndex > 0;
  const canNext = slideIndex < totalSlides - 1;

  return (
    <div
      ref={stageRef}
      className={`${styles.stage} ${isFullscreen ? styles.stageFullscreen : ""}`}
      role="region"
      aria-roledescription="diaporama"
      aria-label={`Diapositive ${slideIndex + 1} sur ${totalSlides} — ${slideTitle}`}
    >
      <div className={styles.slideViewport}>
        {children}

        {/* Flèche gauche transparente sur la diapositive */}
        <button
          type="button"
          className={`${styles.navArrow} ${styles.navArrowLeft}`}
          disabled={!canPrev}
          onClick={goPrev}
          aria-label="Diapositive précédente (Flèche gauche)"
          title="Diapositive précédente (←)"
        >
          <ChevronLeft size={isFullscreen ? 28 : 22} strokeWidth={2.4} aria-hidden="true" />
        </button>

        {/* Flèche droite transparente sur la diapositive */}
        <button
          type="button"
          className={`${styles.navArrow} ${styles.navArrowRight}`}
          disabled={!canNext}
          onClick={goNext}
          aria-label="Diapositive suivante (Flèche droite)"
          title="Diapositive suivante (→)"
        >
          <ChevronRight size={isFullscreen ? 28 : 22} strokeWidth={2.4} aria-hidden="true" />
        </button>

        {/* Bouton plein écran transparent en haut à droite de la diapositive */}
        <button
          type="button"
          className={styles.fullscreenOverlayBtn}
          onClick={toggleFullscreen}
          aria-label={isFullscreen ? "Quitter le plein écran (Échap)" : "Afficher en plein écran (F)"}
          title={isFullscreen ? "Quitter le plein écran (Échap ou F)" : "Plein écran (F)"}
        >
          {isFullscreen ? (
            <>
              <Minimize2 size={16} strokeWidth={2.2} aria-hidden="true" />
              <span className={styles.fullscreenBtnLabel}>Quitter</span>
            </>
          ) : (
            <Maximize2 size={16} strokeWidth={2.2} aria-hidden="true" />
          )}
        </button>
      </div>

      {isFullscreen && (
        <div className={styles.fullscreenHud}>
          <span className={styles.fullscreenCounter}>
            {String(slideIndex + 1).padStart(2, "0")} / {String(totalSlides).padStart(2, "0")}
          </span>
          <div className={styles.fullscreenDots} role="tablist" aria-label="Navigation directe des diapositives">
            {slidesMeta.map((sl, idx) => (
              <button
                key={sl.slide_number}
                type="button"
                role="tab"
                aria-selected={idx === slideIndex}
                className={`${styles.fullscreenDot} ${
                  idx === slideIndex ? styles.fullscreenDotActive : ""
                }`}
                onClick={() => onSelectSlide(idx)}
                title={sl.title}
              >
                {idx + 1}
              </button>
            ))}
          </div>
          <span className={styles.fullscreenHint}>← → Naviguer · F / Échap</span>
        </div>
      )}
    </div>
  );
}
