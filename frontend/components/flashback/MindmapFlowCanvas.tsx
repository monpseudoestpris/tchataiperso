"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Cpu,
  Download,
  Eye,
  EyeOff,
  GitBranch,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  X,
} from "lucide-react";
import {
  backgroundJobsStore,
  taskKeys,
  useBackgroundTask,
} from "@/lib/flashback/backgroundJobsStore";
import {
  buildMindmapTree,
  computeMindmapLayout,
  stripLatexForPlainDisplay,
  type FlatMindmapData,
} from "@/lib/flashback/mindmapLayout";
import { MathText } from "./RichMarkdownMath";
import mStyles from "./MindmapFlowCanvas.module.css";
import styles from "./StudioShell.module.css";
import { GenerationHistoryPicker, formatHistoryDate } from "./GenerationHistoryPicker";

const DENSITY_OPTIONS: ReadonlyArray<{ level: number; label: string }> = [
  { level: 1, label: "1 • Superficielle" },
  { level: 2, label: "2 • Légère" },
  { level: 3, label: "3 • Équilibrée" },
  { level: 4, label: "4 • Détaillée" },
  { level: 5, label: "5 • Très précise" },
];

const COLOR_LEGEND: ReadonlyArray<{ color: string; label: string }> = [
  { color: "#2563eb", label: "Concepts & notions" },
  { color: "#16a34a", label: "Résultats & exemples" },
  { color: "#d97706", label: "Formules & dates" },
  { color: "#dc2626", label: "Pièges & exceptions" },
  { color: "#6366f1", label: "Méthodes & détails" },
];

export function MindmapFlowCanvas({
  themeId,
  themeTitle,
  onError,
}: {
  themeId: string;
  themeTitle: string;
  onError: (msg: string) => void;
}) {
  const [mindmap, setMindmap] = useState<FlatMindmapData | null>(null);
  const [densityLevel, setDensityLevel] = useState<number>(3);
  const [loadedThemeId, setLoadedThemeId] = useState<string | null>(null);
  const loading = loadedThemeId !== themeId;
  const mindmapTaskKey = taskKeys.mindmap(themeId);
  const mindmapTask = useBackgroundTask<FlatMindmapData>(mindmapTaskKey);
  const generating = mindmapTask.status === "running";
  const [direction, setDirection] = useState<"LR" | "TB">("LR");
  const [animateFlux, setAnimateFlux] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set(["root"]));
  const [activeNodeId, setActiveNodeId] = useState<string | null>("root");
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [recallMaskLeaves, setRecallMaskLeaves] = useState(false);
  const [revealedLeafIds, setRevealedLeafIds] = useState<Set<string>>(new Set());
  const pendingFitRef = useRef(false);

  // Zoom & Pan state
  const [zoom, setZoom] = useState(0.92);
  const [pan, setPan] = useState({ x: 32, y: 32 });
  const [dragging, setDragging] = useState(false);
  const dragOriginRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);

  const storageKey = `flash2:mindmap-expanded:${themeId}`;

  const hydrateExpandedFromStorage = useCallback(
    (data: FlatMindmapData) => {
      // Par défaut : seule la racine est dépliée -> affiche les piliers principaux en profondeur, prêts à être dépliés
      const defaults = new Set<string>([data.root_id]);
      try {
        const raw = window.localStorage.getItem(storageKey);
        if (raw) {
          const parsed = JSON.parse(raw) as unknown;
          if (Array.isArray(parsed)) {
            const restored = new Set<string>(
              parsed.filter((v): v is string => typeof v === "string"),
            );
            restored.add(data.root_id);
            setExpandedIds(restored);
            setActiveNodeId(data.root_id);
            return;
          }
        }
      } catch {
        // Repli silencieux si localStorage indisponible
      }
      setExpandedIds(defaults);
      setActiveNodeId(data.root_id);
    },
    [storageKey],
  );

  useEffect(() => {
    const ctrl = new AbortController();
    fetch(`/api/flashback/themes/${themeId}/mindmap`, { signal: ctrl.signal })
      .then((r) => (r.ok ? (r.json() as Promise<{ mindmap: FlatMindmapData | null }>) : null))
      .then((data) => {
        if (ctrl.signal.aborted) {
          return;
        }
        if (data?.mindmap) {
          setMindmap(data.mindmap);
          if (data.mindmap.density_level) {
            setDensityLevel(data.mindmap.density_level);
          }
          hydrateExpandedFromStorage(data.mindmap);
        } else {
          setMindmap(null);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (!ctrl.signal.aborted) {
          setLoadedThemeId(themeId);
        }
      });
    return () => ctrl.abort();
  }, [themeId, hydrateExpandedFromStorage]);

  useEffect(() => {
    if (!mindmap) {
      return;
    }
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(Array.from(expandedIds)));
    } catch {
      // Ignore storage quota errors
    }
  }, [expandedIds, mindmap, storageKey]);

  const treeRoot = useMemo(() => (mindmap ? buildMindmapTree(mindmap) : null), [mindmap]);
  const layout = useMemo(
    () => computeMindmapLayout(treeRoot, expandedIds, direction, activeNodeId),
    [treeRoot, expandedIds, direction, activeNodeId],
  );

  const fitToView = useCallback(() => {
    const el = viewportRef.current;
    if (!el || layout.nodes.length === 0) {
      setZoom(0.92);
      setPan({ x: 32, y: 32 });
      return;
    }
    const vw = Math.max(320, el.clientWidth);
    const vh = Math.max(260, el.clientHeight);
    const scaleX = (vw - 48) / Math.max(1, layout.bounds.width);
    const scaleY = (vh - 48) / Math.max(1, layout.bounds.height);
    const nextZoom = Math.max(0.35, Math.min(1.15, Math.min(scaleX, scaleY)));
    const nextX = (vw - layout.bounds.width * nextZoom) / 2 - layout.bounds.minX * nextZoom;
    const nextY = (vh - layout.bounds.height * nextZoom) / 2 - layout.bounds.minY * nextZoom;
    setZoom(nextZoom);
    setPan({ x: nextX, y: nextY });
  }, [layout]);

  useEffect(() => {
    if (mindmap && layout.nodes.length > 0) {
      fitToView();
    }
  }, [mindmap, direction, fullscreen]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (pendingFitRef.current && layout.nodes.length > 0) {
      pendingFitRef.current = false;
      fitToView();
    }
  }, [layout, fitToView]);

  function handleGenerateMindmap() {
    if (generating) {
      return;
    }
    const targetThemeId = themeId;
    const targetDensity = densityLevel;
    void backgroundJobsStore.runTask<FlatMindmapData>(
      mindmapTaskKey,
      async () => {
        const resp = await fetch(`/api/flashback/themes/${targetThemeId}/mindmap`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ density_level: targetDensity }),
        });
        if (!resp.ok) {
          const errBody = (await resp.json().catch(() => ({}))) as { detail?: string };
          throw new Error(errBody.detail || `Génération Mindmap impossible (HTTP ${resp.status}).`);
        }
        const data = (await resp.json()) as { mindmap: FlatMindmapData };
        return data.mindmap;
      },
      {
        onSuccess: (generated) => {
          setMindmap(generated);
          if (generated.density_level) {
            setDensityLevel(generated.density_level);
          }
          setExpandedIds(new Set<string>([generated.root_id]));
          setActiveNodeId(generated.root_id);
        },
        onError,
      },
    );
  }

  function toggleNodeBranch(nodeId: string) {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(nodeId)) {
        next.delete(nodeId);
      } else {
        next.add(nodeId);
      }
      return next;
    });
  }

  function expandAll() {
    if (!mindmap) {
      return;
    }
    pendingFitRef.current = true;
    setExpandedIds(new Set(mindmap.nodes.map((n) => n.id)));
  }

  function collapseToRoot() {
    if (!mindmap) {
      return;
    }
    pendingFitRef.current = true;
    setExpandedIds(new Set([mindmap.root_id]));
  }

  function handleExportPng() {
    if (!mindmap || layout.nodes.length === 0) {
      return;
    }
    const { minX, minY, width, height } = layout.bounds;
    const scale = 2;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return;
    }
    const rootStyle = getComputedStyle(document.documentElement);
    const bgCanvas = rootStyle.getPropertyValue("--bg-canvas").trim() || "#0b1020";
    const bgRoot = rootStyle.getPropertyValue("--bg-elevated").trim() || "#1e293b";
    const bgNode = rootStyle.getPropertyValue("--bg-panel").trim() || "#151a2d";
    const accentColor = rootStyle.getPropertyValue("--accent-primary").trim() || "#f5c451";
    const inkPrimary = rootStyle.getPropertyValue("--ink-primary").trim() || "#f8fafc";

    ctx.scale(scale, scale);
    ctx.fillStyle = bgCanvas;
    ctx.fillRect(0, 0, width, height);
    ctx.translate(-minX, -minY);

    // Arêtes Bézier
    for (const e of layout.edges) {
      ctx.beginPath();
      ctx.moveTo(e.sourceX, e.sourceY);
      if (direction === "LR") {
        const midX = (e.sourceX + e.targetX) / 2;
        ctx.bezierCurveTo(midX, e.sourceY, midX, e.targetY, e.targetX, e.targetY);
      } else {
        const midY = (e.sourceY + e.targetY) / 2;
        ctx.bezierCurveTo(e.sourceX, midY, e.targetX, midY, e.targetX, e.targetY);
      }
      ctx.strokeStyle = e.isActive ? accentColor : "rgba(148, 163, 184, 0.55)";
      ctx.lineWidth = e.isActive ? 2.4 : 1.6;
      ctx.stroke();
    }

    // Nœuds
    ctx.textBaseline = "middle";
    for (const n of layout.nodes) {
      ctx.fillStyle = n.depth === 0 ? bgRoot : bgNode;
      ctx.strokeStyle = n.color || accentColor;
      ctx.lineWidth = n.depth === 0 ? 2.5 : 1.5;
      ctx.beginPath();
      ctx.roundRect(n.x, n.y, n.width, n.height, 16);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = inkPrimary;
      ctx.font = n.depth === 0 ? "bold 14px sans-serif" : "600 12px sans-serif";
      const plain = stripLatexForPlainDisplay(n.cleanLabel);
      const txt = `${n.emoji !== "◦" ? `${n.emoji} ` : ""}${plain}`.slice(0, 48);
      ctx.fillText(txt, n.x + 14, n.y + n.height / 2, n.width - 28);
    }

    const link = document.createElement("a");
    link.href = canvas.toDataURL("image/png");
    link.download = `mindmap-${themeTitle.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.png`;
    link.click();
  }

  function handlePointerDown(ev: React.PointerEvent<HTMLDivElement>) {
    if ((ev.target as HTMLElement).closest("button")) {
      return;
    }
    setDragging(true);
    dragOriginRef.current = { x: ev.clientX, y: ev.clientY, panX: pan.x, panY: pan.y };
  }

  function handlePointerMove(ev: React.PointerEvent<HTMLDivElement>) {
    if (!dragging || !dragOriginRef.current) {
      return;
    }
    const dx = ev.clientX - dragOriginRef.current.x;
    const dy = ev.clientY - dragOriginRef.current.y;
    setPan({ x: dragOriginRef.current.panX + dx, y: dragOriginRef.current.panY + dy });
  }

  function handlePointerUp() {
    setDragging(false);
    dragOriginRef.current = null;
  }

  useEffect(() => {
    if (!fullscreen) {
      return;
    }
    function onKey(ev: KeyboardEvent) {
      if (ev.code === "Escape") {
        setFullscreen(false);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [fullscreen]);

  function handleWheel(ev: React.WheelEvent<HTMLDivElement>) {
    if (!ev.ctrlKey && !ev.metaKey && !fullscreen) {
      return;
    }
    const factor = ev.deltaY < 0 ? 1.08 : 0.92;
    setZoom((z) => Math.max(0.3, Math.min(2.0, Number((z * factor).toFixed(3)))));
  }

  const shellClass = fullscreen ? mStyles.mindmapFullscreen : mStyles.mindmapShell;
  const activeNode = useMemo(
    () => layout.nodes.find((n) => n.id === activeNodeId) ?? null,
    [layout.nodes, activeNodeId],
  );

  async function restoreMindmapVersion(versionId: string) {
    if (!mindmap || versionId === mindmap.version_id) {
      return;
    }
    const resp = await fetch(
      `/api/flashback/themes/${themeId}/mindmap/versions/${encodeURIComponent(versionId)}/restore`,
      { method: "POST" },
    );
    if (!resp.ok) {
      onError("Impossible de rouvrir cette version de la carte mentale. Réessaie dans un instant.");
      return;
    }
    const data = (await resp.json()) as { mindmap: FlatMindmapData };
    pendingFitRef.current = true;
    setMindmap(data.mindmap);
    if (data.mindmap.density_level) {
      setDensityLevel(data.mindmap.density_level);
    }
    hydrateExpandedFromStorage(data.mindmap);
  }

  return (
    <section
      className={fullscreen ? shellClass : `${styles.viewerSheet} ${shellClass}`}
      aria-label="Carte mentale interactive du thème"
    >
      {mindmap?.versions && mindmap.versions.length > 1 && (
        <GenerationHistoryPicker
          title="Cartes mentales générées"
          items={[...mindmap.versions]
            .sort((a, b) => b.created_at.localeCompare(a.created_at))
            .map((v, i, sorted) => ({
            id: v.version_id,
            // Numérotation chronologique stable (ne change pas quand on rouvre une ancienne carte).
            label: `Carte #${sorted.length - i} · densité ${v.density_level}/5`,
            meta: [formatHistoryDate(v.created_at), `${v.node_count} nœuds`].filter(Boolean).join(" · "),
          }))}
          activeId={mindmap.version_id ?? null}
          onSelect={(id) => void restoreMindmapVersion(id)}
        />
      )}
      <div className={mStyles.toolbarRow}>
        <div className={mStyles.densityBar} role="group" aria-label="Densité de la Mindmap">
          {DENSITY_OPTIONS.map((opt) => (
            <button
              key={opt.level}
              type="button"
              disabled={generating}
              className={`${mStyles.densityChip} ${
                densityLevel === opt.level ? mStyles.densityChipActive : ""
              }`}
              onClick={() => setDensityLevel(opt.level)}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className={styles.topbarActions}>
          {mindmap?.model_used && (
            <span className={styles.modeChip}>
              <Cpu size={12} strokeWidth={2} aria-hidden="true" />
              {mindmap.model_used}
            </span>
          )}
          <button
            type="button"
            className={styles.btnPrimary}
            onClick={() => void handleGenerateMindmap()}
            disabled={generating}
          >
            <GitBranch size={15} strokeWidth={1.85} aria-hidden="true" />
            {generating ? "Génération..." : mindmap ? "Régénérer" : "Générer la Mindmap"}
          </button>
          {mindmap && (
            <button
              type="button"
              className={styles.btnSecondary}
              onClick={() => setFullscreen((f) => !f)}
              title={fullscreen ? "Quitter le plein écran" : "Afficher en plein écran"}
            >
              {fullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
              {fullscreen ? "Réduire" : "Plein écran"}
            </button>
          )}
        </div>
      </div>

      {mindmap && (
        <div className={mStyles.legendStrip} aria-label="Légende sémantique des couleurs">
          {COLOR_LEGEND.map((item) => (
            <span key={item.color} className={mStyles.legendItem}>
              <span className={mStyles.legendDot} style={{ backgroundColor: item.color }} aria-hidden="true" />
              {item.label}
            </span>
          ))}
        </div>
      )}

      {loading ? (
        <div className={mStyles.emptyMindmap}>
          <RefreshCw
            size={24}
            style={{ animation: "spinSlow 1s linear infinite" }}
            aria-hidden="true"
          />
          <span>Chargement de la carte mentale...</span>
        </div>
      ) : !mindmap || layout.nodes.length === 0 ? (
        <div className={mStyles.emptyMindmap}>
          <GitBranch size={34} strokeWidth={1.5} aria-hidden="true" />
          <strong>Aucune Mindmap générée pour « {themeTitle} »</strong>
          <p style={{ margin: 0, maxWidth: "56ch", color: "var(--ink-secondary)" }}>
            Choisis un niveau de densité (de <strong>1 • Superficielle</strong> à{" "}
            <strong>5 • Très précise</strong>) pour cartographier visuellement les notions,
            formules et exemples du thème.
          </p>
          <button
            type="button"
            className={styles.btnPrimary}
            onClick={() => void handleGenerateMindmap()}
            disabled={generating}
          >
            <GitBranch size={16} strokeWidth={1.85} aria-hidden="true" />
            {generating ? "Génération en cours..." : "Générer ma Mindmap"}
          </button>
        </div>
      ) : (
        <div
          ref={viewportRef}
          className={`${mStyles.canvasViewport} ${dragging ? mStyles.canvasViewportDragging : ""}`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={handlePointerUp}
          onWheel={handleWheel}
        >
          {/* Inspecteur pédagogique du nœud sélectionné */}
          {inspectorOpen && activeNode && (
            <aside className={mStyles.inspectorCard} aria-label="Détail du concept sélectionné">
              <div className={mStyles.inspectorHeader}>
                <div style={{ minWidth: 0, flex: 1 }}>
                  {activeNode.parentLabel && (
                    <div className={mStyles.inspectorBreadcrumb}>
                      <span>{stripLatexForPlainDisplay(activeNode.parentLabel).slice(0, 34)}</span>
                      {activeNode.relation && (
                        <span className={mStyles.inspectorRelationPill}>{activeNode.relation}</span>
                      )}
                    </div>
                  )}
                  <div className={mStyles.inspectorTitle}>
                    {activeNode.emoji !== "◦" ? `${activeNode.emoji} ` : ""}
                    <MathText text={activeNode.cleanLabel} />
                  </div>
                </div>
                <button
                  type="button"
                  className={styles.btnGhost}
                  style={{ padding: "0.18rem" }}
                  aria-label="Fermer le détail du nœud"
                  onClick={() => setInspectorOpen(false)}
                >
                  <X size={14} strokeWidth={2} />
                </button>
              </div>
              <p className={mStyles.inspectorSummary}>
                {activeNode.summary ? (
                  <MathText text={activeNode.summary} />
                ) : (
                  "Régénère la Mindmap pour obtenir une explication autonome détaillée et les liens sémantiques sur chaque nœud."
                )}
              </p>
              {activeNode.hasChildren && (
                <div style={{ display: "flex", justifyContent: "flex-end" }}>
                  <button
                    type="button"
                    className={styles.btnSecondary}
                    style={{ padding: "0.24rem 0.6rem", fontSize: "0.76rem" }}
                    onClick={() => toggleNodeBranch(activeNode.id)}
                  >
                    {activeNode.isExpanded
                      ? "Replier cette branche"
                      : `Déplier (${activeNode.childCount} sous-notions)`}
                  </button>
                </div>
              )}
            </aside>
          )}

          {/* Contrôles flottants haut-droite */}
          <div className={mStyles.floatingControlsTopRight}>
            <button
              type="button"
              className={recallMaskLeaves ? styles.btnPrimary : styles.btnGhost}
              style={{ padding: "0.28rem 0.55rem", fontSize: "0.78rem" }}
              onClick={() => {
                setRecallMaskLeaves((v) => !v);
                setRevealedLeafIds(new Set());
              }}
              title="Masquer les feuilles pour t'auto-tester sur la carte"
            >
              {recallMaskLeaves ? <Eye size={13} /> : <EyeOff size={13} />}
              {recallMaskLeaves ? "Rappel actif ON" : "Auto-test"}
            </button>
            <button
              type="button"
              className={styles.btnGhost}
              style={{ padding: "0.28rem 0.55rem", fontSize: "0.78rem" }}
              onClick={() => setDirection((d) => (d === "LR" ? "TB" : "LR"))}
            >
              {direction === "LR" ? "Vue Horizontale (LR)" : "Vue Verticale (TB)"}
            </button>
            <button
              type="button"
              className={styles.btnGhost}
              style={{ padding: "0.28rem 0.55rem", fontSize: "0.78rem" }}
              onClick={() => setAnimateFlux((v) => !v)}
            >
              Flux {animateFlux ? "ON" : "OFF"}
            </button>
            <button
              type="button"
              className={styles.btnGhost}
              style={{ padding: "0.28rem 0.55rem", fontSize: "0.78rem" }}
              onClick={expandAll}
            >
              Tout déplier
            </button>
            <button
              type="button"
              className={styles.btnGhost}
              style={{ padding: "0.28rem 0.55rem", fontSize: "0.78rem" }}
              onClick={collapseToRoot}
            >
              Replier
            </button>
            <button
              type="button"
              className={styles.btnSecondary}
              style={{ padding: "0.28rem 0.6rem", fontSize: "0.78rem" }}
              onClick={handleExportPng}
            >
              <Download size={13} strokeWidth={1.9} aria-hidden="true" />
              PNG
            </button>
          </div>

          {/* Contrôles zoom bas-gauche */}
          <div className={mStyles.floatingZoomBottomLeft}>
            <button
              type="button"
              className={styles.btnGhost}
              style={{ padding: "0.25rem" }}
              onClick={() => setZoom((z) => Math.max(0.3, Number((z - 0.12).toFixed(2))))}
              aria-label="Dézoomer"
            >
              <Minus size={14} />
            </button>
            <span className="tabular-nums" style={{ fontSize: "0.76rem", padding: "0 0.25rem" }}>
              {Math.round(zoom * 100)} %
            </span>
            <button
              type="button"
              className={styles.btnGhost}
              style={{ padding: "0.25rem" }}
              onClick={() => setZoom((z) => Math.min(2.0, Number((z + 0.12).toFixed(2))))}
              aria-label="Zoomer"
            >
              <Plus size={14} />
            </button>
            <button
              type="button"
              className={styles.btnGhost}
              style={{ padding: "0.25rem" }}
              onClick={fitToView}
              title="Recentrer la Mindmap"
              aria-label="Recentrer la Mindmap"
            >
              <RotateCcw size={13} />
            </button>
          </div>

          {/* Scène transformée */}
          <div
            className={mStyles.stageTransform}
            style={{
              transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
            }}
          >
            <svg
              className={mStyles.edgesSvg}
              width={layout.bounds.maxX + 200}
              height={layout.bounds.maxY + 200}
            >
              {layout.edges.map((e) => {
                const pathD =
                  direction === "LR"
                    ? `M ${e.sourceX} ${e.sourceY} C ${(e.sourceX + e.targetX) / 2} ${e.sourceY}, ${(e.sourceX + e.targetX) / 2} ${e.targetY}, ${e.targetX} ${e.targetY}`
                    : `M ${e.sourceX} ${e.sourceY} C ${e.sourceX} ${(e.sourceY + e.targetY) / 2}, ${e.targetX} ${(e.sourceY + e.targetY) / 2}, ${e.targetX} ${e.targetY}`;
                const relText = e.relation ? e.relation.slice(0, 22) : "";
                const pillW = Math.max(44, relText.length * 6.4 + 14);
                return (
                  <g key={e.id}>
                    <path
                      d={pathD}
                      className={`${mStyles.edgePath} ${e.isActive ? mStyles.edgePathActive : ""} ${
                        e.isActive && animateFlux ? mStyles.edgePathAnimated : ""
                      }`}
                    />
                    {relText && (
                      <g transform={`translate(${e.midX}, ${e.midY})`}>
                        <rect
                          x={-pillW / 2}
                          y={-10}
                          width={pillW}
                          height={20}
                          rx={10}
                          className={`${mStyles.edgeLabelPill} ${
                            e.isActive ? mStyles.edgeLabelPillActive : ""
                          }`}
                        />
                        <text
                          className={`${mStyles.edgeLabelText} ${
                            e.isActive ? mStyles.edgeLabelTextActive : ""
                          }`}
                        >
                          {relText}
                        </text>
                      </g>
                    )}
                  </g>
                );
              })}
            </svg>

            {layout.nodes.map((node) => {
              const depthCls =
                node.depth === 0
                  ? mStyles.mindNodeRoot
                  : node.depth === 1
                    ? mStyles.mindNodeDepth1
                    : mStyles.mindNodeDepth2;
              const isAct = activeNodeId === node.id;
              const isMaskedLeaf =
                recallMaskLeaves && !node.hasChildren && node.depth > 0 && !revealedLeafIds.has(node.id);
              return (
                <div
                  key={node.id}
                  role="button"
                  tabIndex={0}
                  aria-expanded={node.hasChildren ? node.isExpanded : undefined}
                  className={`${mStyles.mindNode} ${depthCls} ${isAct ? mStyles.mindNodeActive : ""}`}
                  style={{
                    left: `${node.x}px`,
                    top: `${node.y}px`,
                    width: `${node.width}px`,
                    minHeight: `${node.height}px`,
                    borderColor: isAct ? undefined : node.color || undefined,
                  }}
                  onClick={() => {
                    setActiveNodeId(node.id);
                    if (isMaskedLeaf) {
                      setRevealedLeafIds((prev) => new Set(prev).add(node.id));
                      return;
                    }
                    setInspectorOpen(true);
                  }}
                  onDoubleClick={() => {
                    if (node.hasChildren) {
                      toggleNodeBranch(node.id);
                    }
                  }}
                  onKeyDown={(ev) => {
                    if (ev.code === "Enter" || ev.code === "Space") {
                      ev.preventDefault();
                      setActiveNodeId(node.id);
                      if (isMaskedLeaf) {
                        setRevealedLeafIds((prev) => new Set(prev).add(node.id));
                        return;
                      }
                      setInspectorOpen(true);
                    }
                  }}
                  title={isMaskedLeaf ? "Cliquer pour révéler" : stripLatexForPlainDisplay(node.cleanLabel)}
                >
                  <span
                    className={mStyles.nodeEmoji}
                    style={{
                      borderColor: node.color || undefined,
                    }}
                    aria-hidden="true"
                  >
                    {node.emoji}
                  </span>
                  <span className={mStyles.nodeLabel}>
                    {isMaskedLeaf ? (
                      <span className={mStyles.maskedLeafHint}>? · Cliquer pour révéler</span>
                    ) : (
                      <MathText text={node.cleanLabel} />
                    )}
                  </span>
                  {node.hasChildren && (
                    <button
                      type="button"
                      className={mStyles.toggleBranchBtn}
                      onClick={(ev) => {
                        ev.stopPropagation();
                        toggleNodeBranch(node.id);
                      }}
                      aria-label={
                        node.isExpanded
                          ? "Replier la branche"
                          : `Déplier les ${node.childCount} sous-notions`
                      }
                      title={
                        node.isExpanded
                          ? "Replier la branche"
                          : `Déplier (${node.childCount} sous-notions)`
                      }
                    >
                      {node.isExpanded ? "−" : `+${node.childCount}`}
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          {/* Mini-carte */}
          <div className={mStyles.miniMapBox} aria-hidden="true">
            <svg
              viewBox={`${layout.bounds.minX} ${layout.bounds.minY} ${layout.bounds.width} ${layout.bounds.height}`}
              style={{ width: "100%", height: "100%" }}
            >
              {layout.nodes.map((n) => (
                <rect
                  key={`mm-${n.id}`}
                  x={n.x}
                  y={n.y}
                  width={n.width}
                  height={n.height}
                  rx={12}
                  fill={n.id === activeNodeId ? "var(--accent-primary)" : n.color || "var(--border-strong)"}
                  opacity={n.depth === 0 ? 0.95 : 0.65}
                />
              ))}
            </svg>
          </div>
        </div>
      )}
    </section>
  );
}
