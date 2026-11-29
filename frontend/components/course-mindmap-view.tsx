"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Download, Maximize2, Minimize2, RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import katex from "katex";
import type { INode, IPureNode } from "markmap-common";
import type { Markmap as MarkmapInstance } from "markmap-view";
import type { MindMapNode } from "@/lib/courses-api";
import styles from "./course-studio-modal.module.css";

interface CourseMindMapViewProps {
  root: MindMapNode;
  modelUsed?: string;
}

const BRANCH_PALETTE = [
  "#2563eb", // Bleu royal
  "#b4532a", // Terre de Sienne
  "#0d9488", // Sarcelle
  "#7c3aed", // Améthyste
  "#15803d", // Émeraude
  "#be123c", // Carmin
  "#d97706", // Ambre
];

function escapeHtml(raw: string): string {
  return (raw || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function renderTextWithLatex(raw: string): string {
  if (!raw) return "";
  // Remplace les segments $$...$$, $...$ et \(...\) par du HTML KaTeX
  const pattern = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$|\\\(([\s\S]+?)\\\)/g;
  let lastIndex = 0;
  let out = "";
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(raw)) !== null) {
    if (match.index > lastIndex) {
      out += escapeHtml(raw.slice(lastIndex, match.index));
    }
    const expr = (match[1] ?? match[2] ?? match[3] ?? "").trim();
    const displayMode = Boolean(match[1]);
    try {
      out += katex.renderToString(expr, { throwOnError: false, displayMode });
    } catch {
      out += escapeHtml(match[0]);
    }
    lastIndex = pattern.lastIndex;
  }
  if (lastIndex < raw.length) {
    out += escapeHtml(raw.slice(lastIndex));
  }
  return out;
}

function measureMaxDepth(node: MindMapNode, depth = 1): number {
  const children = node.children || [];
  if (children.length === 0) return depth;
  return children.reduce((acc, ch) => Math.max(acc, measureMaxDepth(ch, depth + 1)), depth);
}

function toMarkmapNode(node: MindMapNode, maxExpandDepth: number, depth = 1): IPureNode {
  const label = renderTextWithLatex(node.label || "Notion");
  const summary = node.summary ? renderTextWithLatex(node.summary) : "";
  const content =
    depth === 1
      ? `<strong style="font-size:15px">${label}</strong>${summary ? `<div style="font-size:11.5px;opacity:0.75;margin-top:2px">${summary}</div>` : ""}`
      : summary
        ? `<strong>${label}</strong> <span style="opacity:0.74;font-size:12px">— ${summary}</span>`
        : `<strong>${label}</strong>`;

  const children = (node.children || []).map((ch) => toMarkmapNode(ch, maxExpandDepth, depth + 1));
  const shouldFold = depth >= maxExpandDepth && children.length > 0;

  return {
    content,
    children,
    payload: shouldFold ? { fold: 1 } : undefined,
  };
}

export function CourseMindMapView({ root, modelUsed }: CourseMindMapViewProps) {
  const maxAvailableDepth = useMemo(() => Math.max(2, measureMaxDepth(root)), [root]);
  const [expandDepth, setExpandDepth] = useState<number>(maxAvailableDepth);
  const [tallMode, setTallMode] = useState(false);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const mmRef = useRef<MarkmapInstance | null>(null);

  const effectiveExpand = Math.min(expandDepth, maxAvailableDepth);
  const pureTree = useMemo(
    () => toMarkmapNode(root, effectiveExpand, 1),
    [root, effectiveExpand],
  );

  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl) return;

    let cancelled = false;

    void (async () => {
      const { Markmap } = await import("markmap-view");
      if (cancelled || !svgRef.current) return;

      if (!mmRef.current) {
        svgRef.current.innerHTML = "";
        const mm = Markmap.create(
          svgRef.current,
          {
            autoFit: true,
            duration: 240,
            fitRatio: 0.92,
            maxWidth: 290,
            paddingX: 18,
            spacingHorizontal: 68,
            spacingVertical: 12,
            pan: true,
            zoom: true,
            color: (node: INode) => {
              const pathPart = String(node.state?.path ?? "0").split(".")[1];
              const branchIdx = Number.parseInt(pathPart || "0", 10) || 0;
              return BRANCH_PALETTE[branchIdx % BRANCH_PALETTE.length];
            },
            style: (id: string) =>
              `#${id} { color: var(--ink); font-family: "Plus Jakarta Sans", system-ui, sans-serif; } ` +
              `#${id} .markmap-foreign { color: var(--ink); font-size: 13px; line-height: 1.45; } ` +
              `#${id} .markmap-link { stroke-width: 2px; }`,
          },
          pureTree,
        );
        mmRef.current = mm;
      } else {
        await mmRef.current.setData(pureTree);
        await mmRef.current.fit();
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [pureTree]);

  useEffect(() => {
    return () => {
      if (mmRef.current) {
        mmRef.current.destroy();
        mmRef.current = null;
      }
    };
  }, []);

  function handleExportSvg() {
    if (!svgRef.current) return;
    const serialized = new XMLSerializer().serializeToString(svgRef.current);
    const blob = new Blob([serialized], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(root.label || "mindmap").toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 45)}.svg`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const depthLevels = Array.from({ length: maxAvailableDepth }, (_, i) => i + 1);

  return (
    <div className={styles.card}>
      <div className={styles.markmapToolbar}>
        <div>
          <h3 className={styles.cardTitle}>Mind Map interactive (Markmap)</h3>
          <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 2 }}>
            Cliquez sur un nœud pour plier/déplier · Molette pour zoomer · Glissez pour déplacer
            {modelUsed ? ` · ${modelUsed}` : ""}
          </div>
        </div>

        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
          <span className={styles.badge}>Profondeur affichée :</span>
          {depthLevels.map((lvl) => (
            <button
              key={lvl}
              type="button"
              className={`${styles.pill} ${effectiveExpand === lvl ? styles.pillActive : ""}`}
              onClick={() => setExpandDepth(lvl)}
            >
              {lvl === maxAvailableDepth ? `Tout (${lvl})` : `Niv. ${lvl}`}
            </button>
          ))}

          <button
            type="button"
            className={`${styles.btn} ${styles.btnIcon}`}
            aria-label="Zoom avant"
            onClick={() => void mmRef.current?.rescale(1.25)}
          >
            <ZoomIn size={14} />
          </button>
          <button
            type="button"
            className={`${styles.btn} ${styles.btnIcon}`}
            aria-label="Zoom arrière"
            onClick={() => void mmRef.current?.rescale(0.8)}
          >
            <ZoomOut size={14} />
          </button>
          <button
            type="button"
            className={`${styles.btn} ${styles.btnIcon}`}
            aria-label="Recentrer la Mind Map"
            onClick={() => void mmRef.current?.fit()}
          >
            <RotateCcw size={14} />
          </button>
          <button
            type="button"
            className={`${styles.btn} ${styles.btnIcon}`}
            aria-label={tallMode ? "Réduire la hauteur" : "Agrandir la Mind Map"}
            onClick={() => {
              setTallMode((v) => !v);
              setTimeout(() => void mmRef.current?.fit(), 120);
            }}
          >
            {tallMode ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>
          <button type="button" className={styles.btn} onClick={handleExportSvg}>
            <Download size={14} /> SVG
          </button>
        </div>
      </div>

      <div className={`${styles.markmapCanvas} ${tallMode ? styles.markmapCanvasTall : ""}`}>
        <svg ref={svgRef} className={styles.markmapSvg} />
      </div>
    </div>
  );
}
