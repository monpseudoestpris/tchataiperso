"use client";

import { useEffect, useMemo } from "react";
import { sanitizeSvgMarkup } from "@/lib/diagrams/svg-diagram-sanitizer";
import styles from "./ChatDiagramBlock.module.css";

export function InlineSvgDiagramView({
  source,
  onSvgReady,
}: {
  source: string;
  onSvgReady?: (svgMarkup: string) => void;
}) {
  const result = useMemo(() => sanitizeSvgMarkup(source), [source]);

  useEffect(() => {
    if (result.ok) {
      onSvgReady?.(result.svg);
    }
  }, [result, onSvgReady]);

  if (!result.ok) {
    throw new Error(result.error);
  }

  return (
    <div
      className={styles.svgFrame}
      dangerouslySetInnerHTML={{ __html: result.svg }}
    />
  );
}
