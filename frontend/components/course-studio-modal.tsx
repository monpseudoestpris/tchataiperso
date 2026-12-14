"use client";

import { X } from "lucide-react";
import FlashbackStudioShell from "./flashback/StudioShell";
import { StudioFullscreenButton, useStudioFullscreen } from "./studio-modal-controls";
import styles from "./course-studio-modal.module.css";

export interface CourseStudioModalProps {
  isOpen: boolean;
  standalone?: boolean;
  initialTopic?: string;
  initialCourseText?: string;
  initialEntityId?: string | null;
  conversationId?: string | null;
  sttEnabled?: boolean;
  onClose: () => void;
  onOpenPresentation?: (presentationId: string) => void;
  onSendToChat?: (text: string) => void;
}

export function CourseStudioModal({
  isOpen,
  standalone = false,
  initialTopic,
  initialCourseText,
  initialEntityId = null,
  conversationId = null,
  sttEnabled = true,
  onClose,
  onOpenPresentation,
  onSendToChat,
}: CourseStudioModalProps) {
  const { isFullscreen, toggleFullscreen, backdropFsAttr, modalFsAttr } =
    useStudioFullscreen(true);

  if (!isOpen) {
    return null;
  }

  const windowControls = standalone ? undefined : (
    <>
      <StudioFullscreenButton isFullscreen={isFullscreen} onToggle={toggleFullscreen} size={15} />
      <button
        type="button"
        className={styles.closeBtn}
        onClick={onClose}
        aria-label="Fermer le Studio Cours & Révision"
        title="Fermer le Studio Cours & Révision"
      >
        <X size={16} />
      </button>
    </>
  );

  const content = (
    <div
      className={`${styles.shell} ${standalone ? styles.shellStandalone : ""}`}
      data-studio-modal-fullscreen={modalFsAttr}
      style={{ borderTop: "none" }}
    >
      <FlashbackStudioShell
        standalone={standalone}
        initialTopic={initialTopic}
        initialCourseText={initialCourseText}
        initialEntityId={initialEntityId}
        conversationId={conversationId}
        sttEnabled={sttEnabled}
        windowControls={windowControls}
        onClose={onClose}
        onOpenPresentation={onOpenPresentation}
        onSendToChat={onSendToChat}
      />
    </div>
  );

  if (standalone) {
    return content;
  }

  return (
    <div
      className={styles.backdrop}
      data-studio-backdrop-fullscreen={backdropFsAttr}
      role="dialog"
      aria-modal="true"
      aria-label="Studio Cours & Révision"
    >
      {content}
    </div>
  );
}
