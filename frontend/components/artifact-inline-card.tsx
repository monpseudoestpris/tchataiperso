"use client";

import {
  Check,
  Code2,
  ExternalLink,
  FileText,
  Globe,
  LoaderCircle,
  Puzzle,
  Sparkles,
} from "lucide-react";
import { useState } from "react";
import {
  createDynamicComponent,
  createEmptyManifest,
  createWebPage,
  errorMessage,
  type WebPage,
} from "@/lib/api";
import type { ParsedArtifact } from "@/lib/artifacts";
import styles from "./artifact-inline-card.module.css";

export function ArtifactInlineCard({
  artifact,
  versionNumber = 1,
  conversationId,
  currentModel,
  onOpen,
  onOpenedInPages,
}: {
  artifact: ParsedArtifact;
  versionNumber?: number;
  conversationId?: string | null;
  currentModel?: string;
  onOpen: () => void;
  onOpenedInPages?: (page: WebPage) => void;
}) {
  const [savingTarget, setSavingTarget] = useState<"component" | "page" | null>(null);
  const [savedLabel, setSavedLabel] = useState<string | null>(null);

  const kindLabel =
    artifact.kind === "svg"
      ? "Illustration SVG"
      : artifact.kind === "markdown"
        ? "Document structuré"
        : artifact.kind === "code"
          ? "Code source"
          : "Artifact interactif";

  const Icon =
    artifact.kind === "svg"
      ? Sparkles
      : artifact.kind === "markdown"
        ? FileText
        : artifact.kind === "code"
          ? Code2
          : Globe;

  async function handleSaveToComponents() {
    if (artifact.streaming) return;
    setSavingTarget("component");
    try {
      await createDynamicComponent({
        name: artifact.title,
        tagline: `${kindLabel} créé dans le tchat`,
        mission: artifact.title,
        icon: "sparkles",
        accent_tone: "accent",
        model: currentModel || "auto",
        render_mode: "custom_html",
        custom_html: artifact.content,
        canvas_files: [
          { path: artifact.filePath, language: artifact.language, content: artifact.content },
        ],
        manifest: createEmptyManifest(),
      });
      setSavedLabel("Ajouté aux Composants");
    } catch (err) {
      setSavedLabel(errorMessage(err).slice(0, 48));
    } finally {
      setSavingTarget(null);
    }
  }

  async function handleSaveToPages() {
    if (artifact.streaming) return;
    setSavingTarget("page");
    try {
      const page = await createWebPage({
        prompt: artifact.title,
        title: artifact.title,
        conversation_id: conversationId ?? undefined,
        model: currentModel,
        kind: "page",
        html_content: artifact.content,
        canvas_files: [
          { path: artifact.filePath, language: artifact.language, content: artifact.content },
        ],
      });
      setSavedLabel("Enregistré dans Pages");
      onOpenedInPages?.(page);
    } catch (err) {
      setSavedLabel(errorMessage(err).slice(0, 48));
    } finally {
      setSavingTarget(null);
    }
  }

  return (
    <div className={styles.card} role="region" aria-label={`Artifact ${artifact.title}`}>
      <div className={styles.cardTop}>
        <div className={styles.cardIdentity}>
          <span className={styles.iconBox}>
            {artifact.streaming ? (
              <LoaderCircle size={18} className={styles.spin} />
            ) : (
              <Icon size={18} />
            )}
          </span>
          <div className={styles.titleCol}>
            <span className={styles.title}>{artifact.title}</span>
            <span className={styles.meta}>
              <span className={styles.versionPill}>v{versionNumber}</span>
              <span>
                {artifact.streaming ? `${kindLabel} · Génération en direct…` : kindLabel}
              </span>
            </span>
          </div>
        </div>

        <div className={styles.actions}>
          <button
            type="button"
            className={`${styles.btn} ${styles.btnPrimary}`}
            onClick={onOpen}
          >
            <ExternalLink size={13} />
            <span>Ouvrir l&apos;Artifact</span>
          </button>

          {!artifact.streaming && (artifact.kind === "html" || artifact.kind === "svg") && (
            <>
              <button
                type="button"
                className={styles.btn}
                disabled={savingTarget !== null}
                onClick={() => void handleSaveToComponents()}
                title="Promouvoir en Composant Dynamique réutilisable"
              >
                {savingTarget === "component" ? (
                  <LoaderCircle size={13} className={styles.spin} />
                ) : (
                  <Puzzle size={13} />
                )}
                <span>Composants</span>
              </button>
              <button
                type="button"
                className={styles.btn}
                disabled={savingTarget !== null}
                onClick={() => void handleSaveToPages()}
                title="Envoyer dans monClair Pages"
              >
                {savingTarget === "page" ? (
                  <LoaderCircle size={13} className={styles.spin} />
                ) : (
                  <FileText size={13} />
                )}
                <span>monClair Pages</span>
              </button>
            </>
          )}

          {savedLabel && (
            <span className={styles.versionPill} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
              <Check size={11} />
              {savedLabel}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
