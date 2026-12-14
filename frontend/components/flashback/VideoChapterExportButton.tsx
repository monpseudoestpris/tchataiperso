"use client";

import React, { useEffect, useRef, useState } from "react";
import { ListVideo, Loader2 } from "lucide-react";
import {
  buildVideoChaptersHtml,
  fetchVideoChapters,
  slugifyFilename,
} from "@/lib/flashback/videoChapterExport";
import styles from "./StudioShell.module.css";

/** Bouton « Exporter (chapitres) » : HTML autonome avec lecteur, chapitres et horodatages cliquables. */
export function VideoChapterExportButton({
  docId,
  videoId,
  title,
}: {
  docId: string;
  videoId: string;
  title: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  async function handleExport() {
    if (busy) {
      return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    setError(null);
    try {
      const data = await fetchVideoChapters(docId, controller.signal);
      const html = buildVideoChaptersHtml({
        videoId,
        title: data.title || title,
        chapters: data.chapters,
        transcript: data.transcript,
      });
      const url = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = slugifyFilename(data.title || title);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
    } catch (err) {
      if (!controller.signal.aborted) {
        setError(err instanceof Error ? err.message : "Export impossible pour le moment. Réessaie.");
      }
    } finally {
      if (abortRef.current === controller) {
        setBusy(false);
      }
    }
  }

  return (
    <span style={{ display: "inline-flex", flexDirection: "column", alignItems: "flex-end", gap: "0.25rem" }}>
      <button
        type="button"
        className={styles.btnGhost}
        style={{ fontSize: "0.78rem", padding: "0.22rem 0.55rem" }}
        onClick={() => void handleExport()}
        disabled={busy}
        aria-busy={busy}
        title="Télécharger une page HTML avec la vidéo, ses chapitres et des horodatages cliquables"
      >
        {busy ? (
          <Loader2 size={12} aria-hidden="true" style={{ animation: "spinSlow 1s linear infinite" }} />
        ) : (
          <ListVideo size={12} aria-hidden="true" />
        )}
        {busy ? "Chapitrage…" : "Exporter (chapitres)"}
      </button>
      {error && (
        <span role="alert" style={{ fontSize: "0.76rem", color: "var(--status-err-ink)" }}>
          {error}
        </span>
      )}
    </span>
  );
}
