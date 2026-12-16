"use client";

import {
  Atom,
  BarChart3,
  Box,
  Compass,
  Cpu,
  Download,
  FlaskConical,
  GitBranch,
  LineChart,
  LoaderCircle,
  Maximize2,
  MoveHorizontal,
  MoveUpRight,
  Network,
  Shapes,
  Sparkles,
  Sun,
  Table2,
  X,
} from "lucide-react";
import {
  Component,
  isValidElement,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  diagramKindFromClass,
  diagramKindFromLang,
  resolveEffectiveDiagramKind,
  type DiagramKind,
} from "@/lib/diagrams/diagram-registry";
import styles from "./ChatDiagramBlock.module.css";
import { CircuitDiagramView } from "./CircuitDiagramView";
import { Geo3dDiagramView } from "./Geo3dDiagramView";
import { GeometryDiagramView } from "./GeometryDiagramView";
import { GraphDiagramView } from "./GraphDiagramView";
import { InlineSvgDiagramView } from "./InlineSvgDiagramView";
import { IntervalDiagramView } from "./IntervalDiagramView";
import { LewisDiagramView } from "./LewisDiagramView";
import { MathPlotView } from "./MathPlotView";
import { MechanicsDiagramView } from "./MechanicsDiagramView";
import { MermaidDiagramView } from "./MermaidDiagramView";
import { MoleculeSmilesView, parseMoleculeSpec } from "./MoleculeSmilesView";
import { OpticsDiagramView } from "./OpticsDiagramView";
import { StatsDiagramView } from "./StatsDiagramView";
import { VariationTableView } from "./VariationTableView";

export { diagramKindFromClass, diagramKindFromLang, type DiagramKind };

export function extractDiagramFromPreChildren(
  children: ReactNode,
): { kind: DiagramKind; source: string } | null {
  const child = Array.isArray(children) ? children[0] : children;
  if (!isValidElement(child)) return null;
  const props = child.props as { className?: string; children?: ReactNode };
  const kind = diagramKindFromClass(props.className);
  if (!kind) return null;
  return { kind, source: String(props.children ?? "") };
}

export interface ChatDiagramBlockProps {
  kind: DiagramKind;
  source: string;
  streaming?: boolean;
  compact?: boolean;
  onSendPrompt?: (prompt: string) => void;
}

const KIND_META: Record<DiagramKind, { label: string; Icon: typeof Atom }> = {
  lewis: { label: "Lewis & Valence", Icon: Atom },
  molecule: { label: "Molécule 2D", Icon: FlaskConical },
  plot: { label: "Courbe Math", Icon: LineChart },
  circuit: { label: "Circuit Électrique", Icon: Cpu },
  geometry: { label: "Géométrie Plane", Icon: Compass },
  variation: { label: "Tableau Variations", Icon: Table2 },
  graph: { label: "Graphe Pondéré", Icon: Network },
  geo3d: { label: "Géométrie 3D", Icon: Box },
  mechanics: { label: "Mécanique & Forces", Icon: MoveUpRight },
  optics: { label: "Optique Géométrique", Icon: Sun },
  stats: { label: "Statistiques & Lois", Icon: BarChart3 },
  interval: { label: "Intervalles (ℝ)", Icon: MoveHorizontal },
  mermaid: { label: "Diagramme", Icon: GitBranch },
  svg: { label: "Schéma SVG", Icon: Shapes },
};

function extractTitleAndFormula(
  kind: DiagramKind,
  source: string,
): { title: string; formula?: string } {
  const trimmed = source.trim();
  if (kind === "molecule") {
    try {
      const m = parseMoleculeSpec(trimmed);
      return { title: m.title || "Structure moléculaire", formula: m.formula };
    } catch {
      return { title: "Structure moléculaire" };
    }
  }
  if (
    kind === "lewis" ||
    kind === "plot" ||
    kind === "circuit" ||
    kind === "geometry" ||
    kind === "variation" ||
    kind === "graph" ||
    kind === "geo3d" ||
    kind === "mechanics" ||
    kind === "optics" ||
    kind === "stats" ||
    kind === "interval"
  ) {
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>;
      const title =
        typeof obj.title === "string" && obj.title.trim()
          ? obj.title.trim()
          : KIND_META[kind].label;
      const formula =
        typeof obj.formula === "string" && obj.formula.trim()
          ? obj.formula.trim()
          : undefined;
      return { title, formula };
    } catch {
      return { title: KIND_META[kind].label };
    }
  }
  if (kind === "svg") {
    const titleMatch = /<title>([^<]{1,80})<\/title>/i.exec(trimmed);
    return { title: titleMatch?.[1]?.trim() || "Schéma vectoriel" };
  }
  return { title: "Diagramme structuré" };
}

function serializeSvgElement(svgEl: SVGSVGElement): string {
  const clone = svgEl.cloneNode(true) as SVGSVGElement;
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  const serializer = new XMLSerializer();
  return `<?xml version="1.0" encoding="UTF-8"?>\n${serializer.serializeToString(clone)}`;
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1200);
}

async function exportSvgAsPng(svgMarkup: string, filename: string) {
  const svgBlob = new Blob([svgMarkup], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(svgBlob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Conversion PNG impossible"));
      el.src = url;
    });
    const w = Math.max(640, img.naturalWidth || 800) * 2;
    const h = Math.max(380, img.naturalHeight || 500) * 2;
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--bg-surface").trim() || "white";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const pngBlob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (pngBlob) triggerDownload(pngBlob, filename);
  } finally {
    URL.revokeObjectURL(url);
  }
}

interface ErrorBoundaryState {
  error: string | null;
}

class DiagramErrorBoundary extends Component<
  { source: string; resetVersion: string; children: ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(err: Error): ErrorBoundaryState {
    return { error: err?.message || "Erreur de rendu du schéma." };
  }

  componentDidUpdate(prevProps: { resetVersion: string }) {
    if (prevProps.resetVersion !== this.props.resetVersion && this.state.error) {
      this.setState({ error: null });
    }
  }

  render() {
    if (this.state.error) {
      return (
        <div className={styles.errorBox}>
          <span>Impossible d&apos;afficher ce schéma : {this.state.error}</span>
          <details className={styles.rawDetails}>
            <summary>Voir la source du schéma</summary>
            <pre className={styles.rawPre}>{this.props.source}</pre>
          </details>
        </div>
      );
    }
    return this.props.children;
  }
}

export function ChatDiagramBlock({
  kind: rawKind,
  source,
  streaming = false,
  compact = false,
  onSendPrompt,
}: ChatDiagramBlockProps) {
  const kind = resolveEffectiveDiagramKind(rawKind, source);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [renderedSvgString, setRenderedSvgString] = useState<string | null>(null);
  const inlineSvgRef = useRef<SVGSVGElement | null>(null);
  const modalSvgRef = useRef<SVGSVGElement | null>(null);
  const instanceId = useId().replace(/[^a-zA-Z0-9_-]/g, "");

  const isWaitingForFence =
    streaming &&
    (kind === "lewis" ||
      kind === "plot" ||
      kind === "circuit" ||
      kind === "geometry" ||
      kind === "molecule" ||
      kind === "mermaid" ||
      (kind === "svg" && !source.toLowerCase().includes("</svg>")));

  const meta = KIND_META[kind];
  const Icon = meta.Icon;
  const { title, formula } = extractTitleAndFormula(kind, source);

  useEffect(() => {
    if (!lightboxOpen) return;
    function handleEscape(ev: KeyboardEvent) {
      if (ev.code === "Escape") setLightboxOpen(false);
    }
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [lightboxOpen]);

  const resolveCurrentSvgString = useCallback((): string | null => {
    const el = modalSvgRef.current ?? inlineSvgRef.current;
    if (el) return serializeSvgElement(el);
    return renderedSvgString;
  }, [renderedSvgString]);

  const handleDownloadSvg = () => {
    const markup = resolveCurrentSvgString();
    if (!markup) return;
    const slug = title.toLowerCase().replace(/[^a-z0-9]+/gi, "-").slice(0, 40) || "schema";
    triggerDownload(new Blob([markup], { type: "image/svg+xml;charset=utf-8" }), `${slug}.svg`);
  };

  const handleDownloadPng = () => {
    const markup = resolveCurrentSvgString();
    if (!markup) return;
    const slug = title.toLowerCase().replace(/[^a-z0-9]+/gi, "-").slice(0, 40) || "schema";
    void exportSvgAsPng(markup, `${slug}.png`);
  };

  function renderView(targetRef: typeof inlineSvgRef, suffix: string) {
    switch (kind) {
      case "lewis":
        return <LewisDiagramView source={source} svgRef={targetRef} idSuffix={suffix} />;
      case "plot":
        return <MathPlotView source={source} svgRef={targetRef} idSuffix={suffix} />;
      case "circuit":
        return <CircuitDiagramView source={source} svgRef={targetRef} idSuffix={suffix} />;
      case "geometry":
        return <GeometryDiagramView source={source} svgRef={targetRef} idSuffix={suffix} />;
      case "variation":
        return <VariationTableView source={source} svgRef={targetRef} idSuffix={suffix} />;
      case "graph":
        return <GraphDiagramView source={source} svgRef={targetRef} idSuffix={suffix} />;
      case "geo3d":
        return <Geo3dDiagramView source={source} svgRef={targetRef} idSuffix={suffix} />;
      case "mechanics":
        return <MechanicsDiagramView source={source} svgRef={targetRef} idSuffix={suffix} />;
      case "optics":
        return <OpticsDiagramView source={source} svgRef={targetRef} idSuffix={suffix} />;
      case "stats":
        return <StatsDiagramView source={source} svgRef={targetRef} />;
      case "interval":
        return <IntervalDiagramView source={source} svgRef={targetRef} idSuffix={suffix} />;
      case "molecule":
        return <MoleculeSmilesView source={source} streaming={false} svgRef={targetRef} />;
      case "mermaid":
        return (
          <MermaidDiagramView
            source={source}
            streaming={false}
            onSvgReady={setRenderedSvgString}
          />
        );
      case "svg":
        return (
          <InlineSvgDiagramView
            source={source}
            onSvgReady={setRenderedSvgString}
          />
        );
    }
  }

  const canExport =
    !isWaitingForFence &&
    (kind === "lewis" ||
      kind === "plot" ||
      kind === "circuit" ||
      kind === "geometry" ||
      kind === "variation" ||
      kind === "graph" ||
      kind === "geo3d" ||
      kind === "mechanics" ||
      kind === "optics" ||
      kind === "stats" ||
      kind === "interval" ||
      kind === "molecule" ||
      Boolean(renderedSvgString));

  return (
    <>
      <section
        className={`${styles.diagramCard} ${compact ? styles.isCompact : ""}`}
        aria-label={`${meta.label} : ${title}`}
      >
        <header className={styles.header}>
          <div className={styles.identity}>
            <span className={styles.kindBadge}>
              <Icon size={12} aria-hidden="true" />
              <span>{meta.label}</span>
            </span>
            <div className={styles.titleGroup}>
              <span className={styles.titleText} title={title}>
                {title}
              </span>
              {formula && <span className={styles.formulaTag}>{formula}</span>}
            </div>
          </div>

          <div className={styles.actions}>
            {!isWaitingForFence && (
              <>
                <button
                  type="button"
                  className={styles.actionBtn}
                  onClick={() => setLightboxOpen(true)}
                  title="Agrandir le schéma"
                >
                  <Maximize2 size={12} aria-hidden="true" />
                  <span className={styles.actionLabel}>Agrandir</span>
                </button>
                {canExport && (
                  <>
                    <button
                      type="button"
                      className={styles.actionBtn}
                      onClick={handleDownloadSvg}
                      title="Télécharger en vectoriel SVG"
                    >
                      <Download size={12} aria-hidden="true" />
                      <span>SVG</span>
                    </button>
                    <button
                      type="button"
                      className={styles.actionBtn}
                      onClick={handleDownloadPng}
                      title="Télécharger en image PNG"
                    >
                      <Download size={12} aria-hidden="true" />
                      <span>PNG</span>
                    </button>
                  </>
                )}
                {onSendPrompt && (
                  <button
                    type="button"
                    className={`${styles.actionBtn} ${styles.actionBtnAccent}`}
                    onClick={() =>
                      onSendPrompt(
                        `/illustration Planche pédagogique claire, précise et légendée : ${title}${formula ? ` (${formula})` : ""}`,
                      )
                    }
                    title="Générer une planche illustrée 2K via Google Nano Banana 3"
                  >
                    <Sparkles size={12} aria-hidden="true" />
                    <span className={styles.actionLabel}>Nano Banana 3</span>
                  </button>
                )}
              </>
            )}
          </div>
        </header>

        <div className={styles.stage}>
          {isWaitingForFence ? (
            <div className={styles.streamingBox} role="status" aria-live="polite">
              <LoaderCircle size={18} className="spin" />
              <span>Construction du schéma ({meta.label})…</span>
            </div>
          ) : (
            <DiagramErrorBoundary source={source} resetVersion={`${kind}:${source.length}`}>
              {renderView(inlineSvgRef, `${instanceId}-in`)}
            </DiagramErrorBoundary>
          )}
        </div>
      </section>

      {lightboxOpen && !isWaitingForFence && (
        <div
          className={styles.lightboxBackdrop}
          role="dialog"
          aria-modal="true"
          aria-label={`Aperçu plein écran — ${title}`}
          onClick={(ev) => {
            if (ev.target === ev.currentTarget) setLightboxOpen(false);
          }}
        >
          <div className={styles.lightboxDialog}>
            <header className={styles.header}>
              <div className={styles.identity}>
                <span className={styles.kindBadge}>
                  <Icon size={12} aria-hidden="true" />
                  <span>{meta.label}</span>
                </span>
                <span className={styles.titleText}>{title}</span>
              </div>
              <div className={styles.actions}>
                {canExport && (
                  <>
                    <button type="button" className={styles.actionBtn} onClick={handleDownloadSvg}>
                      <Download size={12} aria-hidden="true" />
                      <span>SVG</span>
                    </button>
                    <button type="button" className={styles.actionBtn} onClick={handleDownloadPng}>
                      <Download size={12} aria-hidden="true" />
                      <span>PNG</span>
                    </button>
                  </>
                )}
                <button
                  type="button"
                  className={styles.actionBtn}
                  onClick={() => setLightboxOpen(false)}
                  aria-label="Fermer l'aperçu"
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </div>
            </header>
            <div className={styles.lightboxBody}>
              <DiagramErrorBoundary source={source} resetVersion={`modal:${kind}:${source.length}`}>
                {renderView(modalSvgRef, `${instanceId}-lb`)}
              </DiagramErrorBoundary>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
