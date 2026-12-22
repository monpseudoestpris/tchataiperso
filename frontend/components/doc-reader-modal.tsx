"use client";

import { useEffect } from "react";
import { BookOpen, X } from "lucide-react";

import { DocumentReaderPanel, type ExternalDocumentSource } from "@/components/document-reader-panel";

export interface DocReaderModalProps {
  open: boolean;
  standalone?: boolean;
  initialRoot?: string | null;
  initialPath?: string | null;
  initialExternalDoc?: ExternalDocumentSource | null;
  onClose: () => void;
}

export function DocReaderModal({
  open,
  standalone = false,
  initialRoot = "bourse",
  initialPath = null,
  initialExternalDoc = null,
  onClose,
}: DocReaderModalProps) {
  useEffect(() => {
    if (!open || standalone) return;
    const handleEsc = (event: KeyboardEvent) => {
      if (event.code === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", handleEsc, true);
    return () => window.removeEventListener("keydown", handleEsc, true);
  }, [open, standalone, onClose]);

  if (!open) return null;

  if (standalone) {
    return (
      <div style={{ height: "100%", display: "flex", flexDirection: "column", minHeight: 0 }}>
        <DocumentReaderPanel
          initialRoot={initialRoot || "bourse"}
          initialPath={initialPath}
          initialExternalDoc={initialExternalDoc}
          hideOpenInTab
        />
      </div>
    );
  }

  return (
    <div
      className="finance-submodal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Lecteur de Documents"
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="finance-help-submodal"
        onClick={(e) => e.stopPropagation()}
        style={{ display: "flex", flexDirection: "column", overflow: "hidden" }}
      >
        <div className="finance-help-submodal-head">
          <div className="finance-help-submodal-title">
            <BookOpen size={17} />
            <strong>Lecteur de Documents — PDF, Word, Texte &amp; Bibliothèque Locale</strong>
          </div>
          <div className="finance-help-submodal-actions">
            <button
              type="button"
              className="finance-modal-close-btn"
              onClick={onClose}
              aria-label="Fermer le lecteur"
              title="Fermer (Échap)"
            >
              <X size={18} />
            </button>
          </div>
        </div>
        <div style={{ flex: 1, minHeight: 0 }}>
          <DocumentReaderPanel
            key={initialExternalDoc?.id ?? `${initialRoot || "bourse"}:${initialPath || ""}`}
            initialRoot={initialRoot || "bourse"}
            initialPath={initialPath}
            initialExternalDoc={initialExternalDoc}
            compact
          />
        </div>
      </div>
    </div>
  );
}
