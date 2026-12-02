"use client";

import { FileText, Link2, Plus, Save, StickyNote, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  createBrainCanvas,
  deleteBrainCanvas,
  fetchBrainCanvas,
  fetchBrainCanvases,
  saveBrainCanvas,
  type BrainCanvasDetail,
  type BrainCanvasEdge,
  type BrainCanvasNode,
  type BrainCanvasSummary,
  type BrainNoteSummary,
} from "@/lib/brain-api";
import { BrainInlineDialog, type BrainInlineDialogSpec } from "./brain-inline-dialog";
import styles from "./brain-views.module.css";

export interface BrainCanvasViewProps {
  notes: BrainNoteSummary[];
  onOpenNote: (noteId: string) => void;
}

export function BrainCanvasView({ notes, onOpenNote }: BrainCanvasViewProps) {
  const [canvases, setCanvases] = useState<BrainCanvasSummary[]>([]);
  const [activePath, setActivePath] = useState<string>("");
  const [canvas, setCanvas] = useState<BrainCanvasDetail | null>(null);
  const [nodes, setNodes] = useState<BrainCanvasNode[]>([]);
  const [edges, setEdges] = useState<BrainCanvasEdge[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [connectFromId, setConnectFromId] = useState<string | null>(null);
  const [pickNoteId, setPickNoteId] = useState<string>("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dialogSpec, setDialogSpec] = useState<BrainInlineDialogSpec | null>(null);

  const loadList = useCallback(async () => {
    try {
      const res = await fetchBrainCanvases();
      setCanvases(res.canvases);
      if (!activePath && res.canvases.length > 0) {
        setActivePath(res.canvases[0].rel_path);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur de chargement des canvas.");
    }
  }, [activePath]);

  useEffect(() => {
    const controller = new AbortController();
    void fetchBrainCanvases(controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        setCanvases(res.canvases);
        setActivePath((prev) => prev || res.canvases[0]?.rel_path || "");
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Erreur de chargement des canvas.");
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!activePath) return;
    const controller = new AbortController();
    void fetchBrainCanvas(activePath, controller.signal)
      .then((detail) => {
        if (controller.signal.aborted) return;
        setCanvas(detail);
        setNodes(detail.nodes);
        setEdges(detail.edges);
        setError(null);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Impossible d'ouvrir ce canvas.");
      });
    return () => controller.abort();
  }, [activePath]);

  const handleCreateCanvas = () => {
    setDialogSpec({
      mode: "prompt",
      title: "Nouveau Canvas spatial",
      placeholder: "Ex. : Architecture, Brainstorming…",
      defaultValue: "Brainstorming",
      confirmLabel: "Créer le canvas",
      onConfirm: async (rawTitle) => {
        if (!rawTitle.trim()) return;
        try {
          const created = await createBrainCanvas(rawTitle.trim());
          setActivePath(created.rel_path);
          setCanvas(created);
          setNodes(created.nodes);
          setEdges(created.edges);
          await loadList();
        } catch (err) {
          setError(err instanceof Error ? err.message : "Impossible de créer le canvas.");
        }
      },
    });
  };

  const handleSave = async () => {
    if (!canvas || saving) return;
    setSaving(true);
    try {
      const saved = await saveBrainCanvas({ rel_path: canvas.rel_path, nodes, edges });
      setCanvas(saved);
      await loadList();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur lors de la sauvegarde.");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteCanvas = () => {
    if (!canvas) return;
    const target = canvas;
    setDialogSpec({
      mode: "confirm",
      title: `Supprimer « ${target.title} » ?`,
      description: "Cette action supprime définitivement ce canvas spatial du coffre.",
      confirmLabel: "Supprimer le canvas",
      danger: true,
      onConfirm: async () => {
        await deleteBrainCanvas(target.rel_path);
        setCanvas(null);
        setNodes([]);
        setEdges([]);
        setActivePath("");
        await loadList();
      },
    });
  };

  const addTextCard = () => {
    const id = `n-${Date.now().toString(36)}`;
    const offset = (nodes.length % 6) * 40;
    setNodes((prev) => [
      ...prev,
      { id, type: "text", x: 80 + offset, y: 80 + offset, width: 260, height: 150, text: "Nouvelle carte…" },
    ]);
    setSelectedId(id);
  };

  const addNoteCard = () => {
    const note = notes.find((n) => n.note_id === pickNoteId) ?? notes[0];
    if (!note) return;
    const id = `f-${Date.now().toString(36)}`;
    const offset = (nodes.length % 6) * 40;
    setNodes((prev) => [
      ...prev,
      {
        id,
        type: "file",
        x: 120 + offset,
        y: 120 + offset,
        width: 260,
        height: 120,
        file: note.rel_path,
        note_id: note.note_id,
        title: note.title,
      },
    ]);
    setSelectedId(id);
  };

  const startDrag = (e: React.MouseEvent, nodeId: string) => {
    e.preventDefault();
    const target = nodes.find((n) => n.id === nodeId);
    if (!target) return;
    const startX = e.clientX;
    const startY = e.clientY;
    const origX = target.x;
    const origY = target.y;

    const onMove = (ev: MouseEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      setNodes((prev) =>
        prev.map((n) => (n.id === nodeId ? { ...n, x: Math.max(0, origX + dx), y: Math.max(0, origY + dy) } : n)),
      );
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const handleConnectClick = (nodeId: string) => {
    if (!connectFromId) {
      setConnectFromId(nodeId);
      return;
    }
    const sourceId = connectFromId;
    setConnectFromId(null);
    if (sourceId !== nodeId) {
      setDialogSpec({
        mode: "prompt",
        title: "Relier deux cartes",
        description: "Nom de la relation (facultatif : depends_on, causes, complète…).",
        placeholder: "Laisser vide pour un lien simple",
        defaultValue: "",
        confirmLabel: "Relier",
        onConfirm: (label) => {
          setEdges((prev) => [
            ...prev,
            {
              id: `e-${Date.now().toString(36)}`,
              fromNode: sourceId,
              toNode: nodeId,
              label: label.trim() || undefined,
            },
          ]);
        },
      });
    }
  };

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));

  return (
    <div className={styles.viewRoot}>
      <div className={styles.viewToolbar}>
        <select
          className={styles.toolbarSelect}
          value={activePath}
          onChange={(e) => setActivePath(e.target.value)}
          aria-label="Choisir un canvas"
        >
          <option value="">— Sélectionner un Canvas —</option>
          {canvases.map((c) => (
            <option key={c.rel_path} value={c.rel_path}>
              {c.title} ({c.nodes_count})
            </option>
          ))}
        </select>

        <button type="button" className={`${styles.toolbarBtn} ${styles.toolbarBtnPrimary}`} onClick={() => void handleCreateCanvas()}>
          <Plus size={14} aria-hidden="true" />
          <span>Nouveau Canvas</span>
        </button>

        {canvas && (
          <>
            <button type="button" className={styles.toolbarBtn} onClick={addTextCard}>
              <StickyNote size={14} aria-hidden="true" />
              <span>Carte texte</span>
            </button>
            <select
              className={styles.toolbarSelect}
              value={pickNoteId}
              onChange={(e) => setPickNoteId(e.target.value)}
              aria-label="Note à épingler"
            >
              <option value="">Choisir une note…</option>
              {notes.slice(0, 60).map((n) => (
                <option key={n.note_id} value={n.note_id}>
                  {n.title}
                </option>
              ))}
            </select>
            <button type="button" className={styles.toolbarBtn} onClick={addNoteCard} disabled={notes.length === 0}>
              <FileText size={14} aria-hidden="true" />
              <span>Épingler note</span>
            </button>
            <button
              type="button"
              className={`${styles.toolbarBtn} ${styles.toolbarBtnPrimary}`}
              onClick={() => void handleSave()}
              disabled={saving}
            >
              <Save size={14} aria-hidden="true" />
              <span>{saving ? "Sauvegarde…" : "Sauver .canvas"}</span>
            </button>
            <button type="button" className={styles.toolbarBtn} onClick={() => void handleDeleteCanvas()} aria-label="Supprimer le canvas">
              <Trash2 size={14} aria-hidden="true" />
            </button>
          </>
        )}

        {connectFromId && <span className={styles.toolbarMeta}>Cliquez sur la carte cible pour relier…</span>}
      </div>

      {error && <div className={styles.liveBlockError} style={{ padding: "8px 16px" }}>{error}</div>}

      {!canvas ? (
        <div className={styles.emptyBox}>
          Créez un Canvas spatial au format ouvert <strong>JSON Canvas 1.0</strong> (<code>*.canvas</code>) pour étaler
          vos notes Markdown et idées librement.
        </div>
      ) : (
        <div className={styles.canvasViewport}>
          <div className={styles.canvasStage}>
            <svg className={styles.canvasSvgEdges}>
              {edges.map((edge) => {
                const a = nodeMap.get(edge.fromNode);
                const b = nodeMap.get(edge.toNode);
                if (!a || !b) return null;
                const x1 = a.x + a.width / 2;
                const y1 = a.y + a.height / 2;
                const x2 = b.x + b.width / 2;
                const y2 = b.y + b.height / 2;
                return (
                  <g key={edge.id}>
                    <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="var(--accent, #2563eb)" strokeWidth={2} />
                    {edge.label && (
                      <text
                        x={(x1 + x2) / 2}
                        y={(y1 + y2) / 2 - 6}
                        fill="var(--ink)"
                        fontSize={11}
                        textAnchor="middle"
                      >
                        {edge.label}
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>

            {nodes.map((node) => (
              <div
                key={node.id}
                className={`${styles.canvasCard} ${selectedId === node.id ? styles.canvasCardSelected : ""}`}
                style={{ left: node.x, top: node.y, width: node.width, height: node.height }}
                onClick={() => setSelectedId(node.id)}
              >
                <div className={styles.canvasCardHandle} onMouseDown={(e) => startDrag(e, node.id)}>
                  <span>{node.type === "file" ? "Note liée" : "Carte"}</span>
                  <div style={{ display: "flex", gap: 4 }}>
                    <button
                      type="button"
                      className={styles.kanbanMoveBtn}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleConnectClick(node.id);
                      }}
                      title="Relier à une autre carte"
                    >
                      <Link2 size={11} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className={styles.kanbanMoveBtn}
                      onClick={(e) => {
                        e.stopPropagation();
                        setNodes((prev) => prev.filter((n) => n.id !== node.id));
                        setEdges((prev) => prev.filter((ed) => ed.fromNode !== node.id && ed.toNode !== node.id));
                      }}
                      title="Retirer cette carte"
                    >
                      <Trash2 size={11} aria-hidden="true" />
                    </button>
                  </div>
                </div>
                {node.type === "file" ? (
                  <div className={styles.canvasCardFileBody}>
                    <strong>{node.title || node.file}</strong>
                    {node.note_id && (
                      <button type="button" className={styles.tableLink} onClick={() => onOpenNote(node.note_id!)}>
                        Ouvrir la note →
                      </button>
                    )}
                  </div>
                ) : (
                  <textarea
                    className={styles.canvasCardTextarea}
                    value={node.text ?? ""}
                    onChange={(e) => {
                      const val = e.target.value;
                      setNodes((prev) => prev.map((n) => (n.id === node.id ? { ...n, text: val } : n)));
                    }}
                  />
                )}
              </div>
            ))}
          </div>
        </div>
      )}
      <BrainInlineDialog spec={dialogSpec} onClose={() => setDialogSpec(null)} />
    </div>
  );
}
