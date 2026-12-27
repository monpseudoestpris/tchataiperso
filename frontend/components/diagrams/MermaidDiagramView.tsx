"use client";

import { useEffect, useId, useState } from "react";
import { sanitizeSvgMarkup } from "@/lib/diagrams/svg-diagram-sanitizer";
import styles from "./ChatDiagramBlock.module.css";

function detectDarkTheme(): boolean {
  if (typeof document === "undefined") return false;
  return document.documentElement.dataset.theme === "dark";
}

export function MermaidDiagramView({
  source,
  streaming = false,
  onSvgReady,
}: {
  source: string;
  streaming?: boolean;
  onSvgReady?: (svgMarkup: string) => void;
}) {
  const reactId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const [result, setResult] = useState<{
    source: string;
    svgMarkup: string | null;
    errorMsg: string | null;
  } | null>(null);

  useEffect(() => {
    if (streaming || !source.trim()) return;
    let cancelled = false;

    void import("mermaid")
      .then(async (mod) => {
        if (cancelled) return;
        const mermaid = mod.default;
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: "strict",
          // sanitizeSvgMarkup supprime <foreignObject> par sécurité XSS : forcer les labels SVG natifs (<text>/<tspan>)
          htmlLabels: false,
          theme: detectDarkTheme() ? "dark" : "neutral",
          fontFamily: "var(--font-sans)",
        });
        const renderId = `clair_mmd_${reactId}_${Date.now()}`;
        const { svg } = await mermaid.render(renderId, source.trim());
        if (cancelled) return;
        const sanitized = sanitizeSvgMarkup(svg);
        if (!sanitized.ok) {
          setResult({ source, svgMarkup: null, errorMsg: sanitized.error });
          return;
        }
        setResult({ source, svgMarkup: sanitized.svg, errorMsg: null });
        onSvgReady?.(sanitized.svg);
      })
      .catch((err) => {
        if (cancelled) return;
        setResult({
          source,
          svgMarkup: null,
          errorMsg: err instanceof Error ? err.message : "Diagramme Mermaid invalide.",
        });
      });

    return () => {
      cancelled = true;
    };
  }, [source, streaming, reactId, onSvgReady]);

  const active = result && result.source === source ? result : null;

  if (active?.errorMsg) {
    throw new Error(active.errorMsg);
  }

  if (!active?.svgMarkup) {
    return (
      <div className={styles.streamingBox}>
        <span>Rendu du diagramme Mermaid…</span>
      </div>
    );
  }

  return (
    <div
      className={styles.svgFrame}
      dangerouslySetInnerHTML={{ __html: active.svgMarkup }}
    />
  );
}
