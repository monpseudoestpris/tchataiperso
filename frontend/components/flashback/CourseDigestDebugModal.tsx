"use client";

import React, { useEffect, useState } from "react";
import { Check, Copy, Cpu, RefreshCw, X } from "lucide-react";
import {
  type CourseAiDigestDto,
  regenerateCourseAiDigest,
} from "@/lib/flashback/courseDocuments";
import { AccessibleDialog } from "./AccessibleDialog";
import styles from "./StudioShell.module.css";

interface CourseDigestDebugModalBodyProps {
  courseId: string;
  courseTitle: string;
  initialDigest: CourseAiDigestDto | null | undefined;
  onDigestUpdated: (digest: CourseAiDigestDto) => void;
  onClose: () => void;
  onError: (msg: string) => void;
}

function CourseDigestDebugModalBody({
  courseId,
  courseTitle,
  initialDigest,
  onDigestUpdated,
  onClose,
  onError,
}: CourseDigestDebugModalBodyProps) {
  const initialStamp = `${courseId}:${initialDigest?.updated_at ?? "none"}`;
  const [override, setOverride] = useState<{
    stamp: string;
    value: CourseAiDigestDto;
  } | null>(null);
  const [regenerating, setRegenerating] = useState(false);
  const [copiedStamp, setCopiedStamp] = useState<string | null>(null);

  const digest = override && override.stamp === initialStamp ? override.value : (initialDigest ?? null);
  const activeStamp = `${courseId}:${digest?.updated_at ?? "none"}`;
  const copied = copiedStamp === activeStamp;

  // Revalide le condensé depuis le serveur à l'ouverture pour ne jamais afficher un cache local obsolète
  useEffect(() => {
    let cancelled = false;
    void fetch(`/api/flashback/courses/${encodeURIComponent(courseId)}`)
      .then(async (resp) => {
        if (!resp.ok || cancelled) return;
        const payload = (await resp.json()) as { ai_digest?: CourseAiDigestDto };
        if (cancelled || !payload.ai_digest) return;
        setOverride({ stamp: initialStamp, value: payload.ai_digest });
        onDigestUpdated(payload.ai_digest);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [courseId, initialStamp, onDigestUpdated]);

  async function handleRegenerate() {
    if (regenerating) {
      return;
    }
    setRegenerating(true);
    try {
      const updated = await regenerateCourseAiDigest(courseId);
      setOverride({ stamp: initialStamp, value: updated });
      onDigestUpdated(updated);
    } catch (err) {
      onError(
        err instanceof Error ? err.message : "Impossible de générer le condensé IA.",
      );
    } finally {
      setRegenerating(false);
    }
  }

  async function handleCopy() {
    const text = digest?.markdown ?? "";
    if (!text) {
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      const stampAtCopy = activeStamp;
      setCopiedStamp(stampAtCopy);
      window.setTimeout(() => {
        setCopiedStamp((prev) => (prev === stampAtCopy ? null : prev));
      }, 1800);
    } catch {
      onError("Copie dans le presse-papiers impossible.");
    }
  }

  const updatedLabel = digest?.updated_at
    ? new Date(digest.updated_at).toLocaleString("fr-FR", {
        dateStyle: "short",
        timeStyle: "short",
      })
    : "Jamais généré";

  return (
    <AccessibleDialog labelledBy="digest-debug-title" onClose={onClose}>
      <div
        className={styles.dialogCard}
        style={{ maxWidth: "820px", width: "min(94vw, 820px)", gap: "0.85rem" }}
      >
        <div className={styles.sectionHeader}>
          <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", minWidth: 0 }}>
            <Cpu size={17} strokeWidth={2} aria-hidden="true" />
            <h3 id="digest-debug-title" className={styles.sectionHeading}>
              Debug IA · Condensé haute densité
            </h3>
          </div>
          <button
            type="button"
            className={styles.btnGhost}
            onClick={onClose}
            aria-label="Fermer la vue debug"
            style={{ padding: "0.28rem 0.45rem" }}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <p style={{ margin: 0, fontSize: "0.82rem", color: "var(--ink-secondary)" }}>
          <strong>{courseTitle}</strong> — Contexte canonique envoyé aux agents IA (Flashcards,
          Quiz, Labos, Mindmap, Podcast, Slides, Fiche Mémo & Chats Personas) pour économiser des
          tokens tout en conservant 100 % des notions.
        </p>

        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "0.55rem",
            padding: "0.55rem 0.75rem",
            borderRadius: "var(--radius-sm)",
            border: "1px solid var(--border-subtle)",
            background: "var(--bg-panel)",
          }}
        >
          <div
            className="tabular-nums"
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              gap: "0.45rem 0.85rem",
              fontSize: "0.8rem",
            }}
          >
            <span>
              Brut : <strong>{digest?.raw_tokens ?? 0}</strong> tok
            </span>
            <span>
              Condensé : <strong>{digest?.digest_tokens ?? 0}</strong> tok
            </span>
            <span className={styles.modeChip} style={{ fontSize: "0.74rem" }}>
              Économie : {digest?.has_digest ? `${digest.savings_pct} %` : "—"}
            </span>
            <span style={{ color: "var(--ink-muted)" }}>MàJ : {updatedLabel}</span>
          </div>

          <div style={{ display: "inline-flex", alignItems: "center", gap: "0.45rem" }}>
            <button
              type="button"
              className={styles.btnSecondary}
              disabled={!digest?.has_digest}
              onClick={() => void handleCopy()}
            >
              {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
              {copied ? "Copié" : "Copier"}
            </button>
            <button
              type="button"
              className={styles.btnPrimary}
              disabled={regenerating}
              onClick={() => void handleRegenerate()}
            >
              <RefreshCw
                size={14}
                className={regenerating ? styles.spinIcon : undefined}
                aria-hidden="true"
              />
              {regenerating
                ? "Génération…"
                : digest?.has_digest
                  ? "Régénérer le condensé"
                  : "Générer le condensé"}
            </button>
          </div>
        </div>

        <pre
          style={{
            margin: 0,
            padding: "0.85rem 1rem",
            borderRadius: "var(--radius-md)",
            border: "1px solid var(--border-subtle)",
            background: "var(--bg-canvas)",
            color: "var(--ink-primary)",
            fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
            fontSize: "0.78rem",
            lineHeight: 1.55,
            whiteSpace: "pre-wrap",
            overflowWrap: "anywhere",
            maxHeight: "52dvh",
            overflowY: "auto",
          }}
        >
          {digest?.has_digest
            ? digest.markdown
            : "Aucun condensé IA généré pour ce cours pour le moment (les agents utilisent le cours brut). Clique sur « Générer le condensé » ci-dessus."}
        </pre>
      </div>
    </AccessibleDialog>
  );
}

export function CourseDigestDebugModal({
  open,
  courseId,
  courseTitle,
  initialDigest,
  onDigestUpdated,
  onClose,
  onError,
}: {
  open: boolean;
  courseId: string;
  courseTitle: string;
  initialDigest: CourseAiDigestDto | null | undefined;
  onDigestUpdated: (digest: CourseAiDigestDto) => void;
  onClose: () => void;
  onError: (msg: string) => void;
}) {
  if (!open) {
    return null;
  }

  return (
    <CourseDigestDebugModalBody
      courseId={courseId}
      courseTitle={courseTitle}
      initialDigest={initialDigest}
      onDigestUpdated={onDigestUpdated}
      onClose={onClose}
      onError={onError}
    />
  );
}
