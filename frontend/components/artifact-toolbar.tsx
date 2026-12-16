"use client";

import {
  FileText,
  Monitor,
  MousePointerClick,
  Send,
  Smartphone,
  Tablet,
  X,
} from "lucide-react";
import { useState, type FormEvent, type RefObject } from "react";
import type { ArtifactVersionEntry, PickedArtifactElement } from "@/lib/artifacts";
import styles from "./artifact-inline-card.module.css";

export type ArtifactViewport = "desktop" | "tablet" | "mobile";

export function ArtifactPreviewToolbar({
  versions = [],
  activeVersionNumber,
  onSelectVersion,
  viewport,
  onChangeViewport,
  inspectorActive,
  onToggleInspector,
  pickedElement,
  onClearPickedElement,
  onSubmitElementEdit,
  onSaveToPages,
  savingToPages = false,
  iframeRef,
}: {
  versions?: ArtifactVersionEntry[];
  activeVersionNumber?: number;
  onSelectVersion?: (entry: ArtifactVersionEntry) => void;
  viewport: ArtifactViewport;
  onChangeViewport: (vp: ArtifactViewport) => void;
  inspectorActive: boolean;
  onToggleInspector: (next: boolean) => void;
  pickedElement: PickedArtifactElement | null;
  onClearPickedElement: () => void;
  onSubmitElementEdit?: (instruction: string, element: PickedArtifactElement) => void;
  onSaveToPages?: () => void;
  savingToPages?: boolean;
  iframeRef?: RefObject<HTMLIFrameElement | null>;
}) {
  const [editInstruction, setEditInstruction] = useState("");

  function toggleInspector() {
    const next = !inspectorActive;
    onToggleInspector(next);
    const win = iframeRef?.current?.contentWindow;
    if (win) {
      win.postMessage({ type: "CLAIR_INSPECTOR_TOGGLE", active: next }, "*");
    }
  }

  function handleFormSubmit(ev: FormEvent) {
    ev.preventDefault();
    const clean = editInstruction.trim();
    if (!clean || !pickedElement || !onSubmitElementEdit) return;
    onSubmitElementEdit(clean, pickedElement);
    setEditInstruction("");
    onClearPickedElement();
  }

  return (
    <div>
      <div className={styles.toolbar}>
        <div className={styles.toolbarGroup}>
          {versions.length > 1 && onSelectVersion && (
            <div className={styles.segGroup} role="group" aria-label="Versions de l'Artifact">
              {versions.map((v) => (
                <button
                  key={`${v.messageId}-${v.versionNumber}`}
                  type="button"
                  className={`${styles.segBtn} ${
                    activeVersionNumber === v.versionNumber ? styles.segBtnActive : ""
                  }`}
                  onClick={() => onSelectVersion(v)}
                >
                  v{v.versionNumber}
                </button>
              ))}
            </div>
          )}

          <div className={styles.segGroup} role="group" aria-label="Taille d'écran">
            <button
              type="button"
              className={`${styles.segBtn} ${viewport === "desktop" ? styles.segBtnActive : ""}`}
              onClick={() => onChangeViewport("desktop")}
              title="Vue Bureau (100%)"
              aria-label="Vue Bureau"
            >
              <Monitor size={13} />
            </button>
            <button
              type="button"
              className={`${styles.segBtn} ${viewport === "tablet" ? styles.segBtnActive : ""}`}
              onClick={() => onChangeViewport("tablet")}
              title="Vue Tablette (768px)"
              aria-label="Vue Tablette"
            >
              <Tablet size={13} />
            </button>
            <button
              type="button"
              className={`${styles.segBtn} ${viewport === "mobile" ? styles.segBtnActive : ""}`}
              onClick={() => onChangeViewport("mobile")}
              title="Vue Mobile (390px)"
              aria-label="Vue Mobile"
            >
              <Smartphone size={13} />
            </button>
          </div>

          {onSubmitElementEdit && (
            <button
              type="button"
              className={`${styles.btn} ${inspectorActive ? styles.btnPrimary : ""}`}
              style={{ minHeight: 29, padding: "4px 10px" }}
              onClick={toggleInspector}
              title="Cliquez sur n'importe quel élément de l'aperçu pour ne modifier que lui"
            >
              <MousePointerClick size={13} />
              <span>{inspectorActive ? "Cliquez sur un élément…" : "Cibler un élément"}</span>
            </button>
          )}
        </div>

        {onSaveToPages && (
          <div className={styles.toolbarGroup}>
            <button
              type="button"
              className={styles.btn}
              style={{ minHeight: 29, padding: "4px 10px" }}
              disabled={savingToPages}
              onClick={onSaveToPages}
              title="Enregistrer cet Artifact dans monClair Pages"
            >
              <FileText size={13} />
              <span>{savingToPages ? "Envoi…" : "Vers monClair Pages"}</span>
            </button>
          </div>
        )}
      </div>

      {pickedElement && onSubmitElementEdit && (
        <form className={styles.pickedBar} onSubmit={handleFormSubmit}>
          <span className={styles.versionPill} title={pickedElement.textPreview}>
            Cible : {pickedElement.selector}
          </span>
          <input
            type="text"
            className={styles.pickedInput}
            placeholder="Que modifier sur cet élément ? (ex: mets ce bloc en vert sauge, agrandis la police…)"
            value={editInstruction}
            onChange={(ev) => setEditInstruction(ev.target.value)}
          />
          <button
            type="submit"
            className={`${styles.btn} ${styles.btnPrimary}`}
            disabled={!editInstruction.trim()}
          >
            <Send size={12} />
            <span>Appliquer</span>
          </button>
          <button
            type="button"
            className={styles.btn}
            style={{ padding: "4px 7px" }}
            aria-label="Annuler le ciblage"
            onClick={onClearPickedElement}
          >
            <X size={13} />
          </button>
        </form>
      )}
    </div>
  );
}
