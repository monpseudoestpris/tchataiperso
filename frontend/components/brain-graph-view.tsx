"use client";

import { RefreshCw } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  fetchBrainGraph,
  type BrainGraphPayload,
  type BrainRelationType,
  type EpistemicStatus,
} from "@/lib/brain-api";
import styles from "./brain-views.module.css";

export interface BrainGraphViewProps {
  centerNoteId?: string | null;
  onOpenNote: (noteId: string) => void;
}

const STATUS_COLOR: Record<EpistemicStatus, string> = {
  seed: "#22c55e",
  sprout: "#0284c7",
  evergreen: "#15803d",
  archive: "#94a3b8",
};

const EDGE_COLOR: Record<BrainRelationType, string> = {
  references: "#94a3b8",
  depends_on: "#d97706",
  contradicts: "#dc2626",
  precedes: "#0284c7",
  causes: "#7c3aed",
  improves: "#16a34a",
};

export function BrainGraphView({ centerNoteId, onOpenNote }: BrainGraphViewProps) {
  const [focusId, setFocusId] = useState<string>(centerNoteId ?? "");
  const [depth, setDepth] = useState<number>(2);
  const [graph, setGraph] = useState<BrainGraphPayload>({ nodes: [], edges: [] });
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void fetchBrainGraph(
      focusId ? { center_note_id: focusId, depth } : undefined,
      controller.signal,
    )
      .then((data) => {
        if (controller.signal.aborted) return;
        setGraph(data);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [focusId, depth]);

  const positions = useMemo(() => {
    const cx = 480;
    const cy = 290;
    const map = new Map<string, { x: number; y: number }>();
    const total = graph.nodes.length;
    if (total === 0) return map;
    graph.nodes.forEach((node, idx) => {
      if (node.is_center) {
        map.set(node.id, { x: cx, y: cy });
        return;
      }
      const angle = (2 * Math.PI * idx) / Math.max(1, total);
      const radius = total <= 10 ? 180 : 210 + (idx % 3) * 35;
      map.set(node.id, {
        x: cx + Math.cos(angle) * radius,
        y: cy + Math.sin(angle) * radius * 0.72,
      });
    });
    return map;
  }, [graph.nodes]);

  return (
    <div className={styles.viewRoot}>
      <div className={styles.viewToolbar}>
        <label className={styles.inlineLabel}>
          <span>Sous-graphe centré</span>
          <select
            className={styles.toolbarSelect}
            value={focusId}
            onChange={(e) => {
              setLoading(true);
              setFocusId(e.target.value);
            }}
          >
            <option value="">Graphe complet</option>
            {graph.nodes.map((n) => (
              <option key={n.id} value={n.id}>
                {n.title}
              </option>
            ))}
          </select>
        </label>

        {focusId && (
          <label className={styles.inlineLabel}>
            <span>Sauts</span>
            <select
              className={styles.toolbarSelect}
              value={depth}
              onChange={(e) => {
                setLoading(true);
                setDepth(Number(e.target.value));
              }}
            >
              <option value={1}>1 saut</option>
              <option value={2}>2 sauts</option>
              <option value={3}>3 sauts</option>
            </select>
          </label>
        )}

        <button
          type="button"
          className={styles.toolbarBtn}
          onClick={() => {
            setLoading(true);
            setFocusId("");
          }}
        >
          <RefreshCw size={13} aria-hidden="true" />
          <span>Tout afficher</span>
        </button>

        <span className={styles.toolbarMeta}>
          {loading ? "Chargement…" : `${graph.nodes.length} nœuds · ${graph.edges.length} liens typés`}
        </span>
      </div>

      {graph.nodes.length === 0 ? (
        <div className={styles.emptyBox}>
          Aucune note dans le graphe. Créez des notes et reliez-les avec <code>[[Note::depends_on]]</code>.
        </div>
      ) : (
        <div className={styles.graphStage}>
          <svg className={styles.graphSvg} viewBox="0 0 960 580" role="img" aria-label="Graphe de connaissances">
            {graph.edges.map((e, idx) => {
              const p1 = positions.get(e.source);
              const p2 = positions.get(e.target);
              if (!p1 || !p2) return null;
              const stroke = EDGE_COLOR[e.relation_type] ?? "#94a3b8";
              return (
                <g key={`${e.source}-${e.target}-${idx}`}>
                  <line x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y} stroke={stroke} strokeWidth={1.8} strokeOpacity={0.75} />
                  {e.relation_type !== "references" && (
                    <text
                      x={(p1.x + p2.x) / 2}
                      y={(p1.y + p2.y) / 2 - 4}
                      fontSize={10}
                      fill={stroke}
                      textAnchor="middle"
                    >
                      {e.relation_type}
                    </text>
                  )}
                </g>
              );
            })}

            {graph.nodes.map((n) => {
              const pt = positions.get(n.id);
              if (!pt) return null;
              const fill = STATUS_COLOR[n.status] ?? "#2563eb";
              return (
                <g
                  key={n.id}
                  style={{ cursor: "pointer" }}
                  onClick={() => onOpenNote(n.id)}
                >
                  <circle
                    cx={pt.x}
                    cy={pt.y}
                    r={n.is_center ? 14 : 9}
                    fill={fill}
                    stroke="var(--bg)"
                    strokeWidth={2}
                  />
                  <text
                    x={pt.x}
                    y={pt.y + 22}
                    fontSize={11}
                    fill="var(--ink)"
                    textAnchor="middle"
                    fontWeight={n.is_center ? 700 : 500}
                  >
                    {n.title.length > 26 ? `${n.title.slice(0, 25)}…` : n.title}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      )}
    </div>
  );
}
