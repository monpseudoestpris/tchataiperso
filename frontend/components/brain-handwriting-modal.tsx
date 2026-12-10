"use client";

import { Check, Eraser, Grid3X3, PenTool, RotateCcw, Sparkles, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { attachBrainFileToNote, type BrainNoteDetail } from "@/lib/brain-api";
import styles from "./brain-studio.module.css";

type ToolKind = "pen" | "highlighter" | "eraser";
type PaperStyle = "blank" | "ruled" | "grid";

interface Stroke {
  tool: ToolKind;
  color: string;
  size: number;
  points: Array<{ x: number; y: number; pressure: number }>;
}

const PEN_COLORS = [
  { id: "#0f172a", label: "Encre noire" },
  { id: "#2563eb", label: "Bleu" },
  { id: "#dc2626", label: "Rouge" },
  { id: "#15803d", label: "Vert" },
];

export interface BrainHandwritingModalProps {
  open: boolean;
  noteId: string | null;
  onClose: () => void;
  onSaved: (updated: BrainNoteDetail, withOcr: boolean) => Promise<void>;
}

function drawPaper(ctx: CanvasRenderingContext2D, w: number, h: number, paper: PaperStyle) {
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, w, h);
  if (paper === "blank") return;
  ctx.strokeStyle = "#e2e8f0";
  ctx.lineWidth = 1;
  const step = 28;
  ctx.beginPath();
  for (let y = step; y < h; y += step) {
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
  }
  if (paper === "grid") {
    for (let x = step; x < w; x += step) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
    }
  }
  ctx.stroke();
}

function drawStroke(ctx: CanvasRenderingContext2D, stroke: Stroke) {
  if (stroke.points.length === 0) return;
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  if (stroke.tool === "highlighter") {
    ctx.globalAlpha = 0.28;
    ctx.strokeStyle = "#facc15";
    ctx.lineWidth = stroke.size * 4;
  } else if (stroke.tool === "eraser") {
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = stroke.size * 4.5;
  } else {
    ctx.strokeStyle = stroke.color;
    ctx.lineWidth = stroke.size;
  }

  ctx.beginPath();
  const first = stroke.points[0];
  ctx.moveTo(first.x, first.y);
  if (stroke.points.length === 1) {
    ctx.lineTo(first.x + 0.1, first.y + 0.1);
  } else {
    for (let i = 1; i < stroke.points.length; i++) {
      const p = stroke.points[i];
      ctx.lineTo(p.x, p.y);
    }
  }
  ctx.stroke();
  ctx.restore();
}

export function BrainHandwritingModal({ open, noteId, onClose, onSaved }: BrainHandwritingModalProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [tool, setTool] = useState<ToolKind>("pen");
  const [color, setColor] = useState("#0f172a");
  const [size, setSize] = useState(2.5);
  const [paper, setPaper] = useState<PaperStyle>("ruled");
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const activeStrokeRef = useRef<Stroke | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const redraw = useCallback(
    (list: Stroke[], current?: Stroke | null) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      drawPaper(ctx, canvas.width, canvas.height, paper);
      for (const s of list) {
        drawStroke(ctx, s);
      }
      if (current) drawStroke(ctx, current);
    },
    [paper],
  );

  useEffect(() => {
    if (!open) return;
    redraw(strokes);
  }, [open, strokes, paper, redraw]);

  useEffect(() => {
    if (!open || busy) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, busy, onClose]);

  if (!open || !noteId) return null;

  const getCoords = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
      pressure: e.pressure || 0.5,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = getCoords(e);
    activeStrokeRef.current = { tool, color, size, points: [pt] };
    redraw(strokes, activeStrokeRef.current);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const curr = activeStrokeRef.current;
    if (!curr) return;
    curr.points.push(getCoords(e));
    redraw(strokes, curr);
  };

  const handlePointerUp = () => {
    const curr = activeStrokeRef.current;
    if (!curr) return;
    activeStrokeRef.current = null;
    setStrokes((prev) => [...prev, curr]);
  };

  const handleSave = async (withOcr: boolean) => {
    const canvas = canvasRef.current;
    if (!canvas || strokes.length === 0 || busy) return;
    setBusy(true);
    setError(null);
    try {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!blob) throw new Error("Impossible d'exporter le dessin.");
      const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
      const file = new File([blob], `manuscrit-${stamp}.png`, { type: "image/png" });
      const res = await attachBrainFileToNote(noteId, file, withOcr);
      setStrokes([]);
      await onSaved(res.note, withOcr);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Échec de l'enregistrement manuscrit.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className={styles.modalBackdrop}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy && strokes.length === 0) onClose();
      }}
    >
      <div
        className={styles.handwritingModal}
        role="dialog"
        aria-modal="true"
        aria-label="Note manuscrite"
        onClick={(e) => e.stopPropagation()}
      >
        <div className={styles.modalHeader}>
          <span className={styles.modalTitle}>
            <PenTool size={15} className={styles.inboxIcon} aria-hidden="true" />
            Note manuscrite (stylet / souris / tactile)
          </span>
          <button type="button" className={styles.ghostIconBtn} onClick={onClose} aria-label="Fermer">
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <div className={styles.hwToolbar}>
          <div className={styles.docModeSwitch}>
            <button
              type="button"
              className={`${styles.docModeBtn} ${tool === "pen" ? styles.docModeBtnActive : ""}`}
              onClick={() => setTool("pen")}
            >
              Stylo
            </button>
            <button
              type="button"
              className={`${styles.docModeBtn} ${tool === "highlighter" ? styles.docModeBtnActive : ""}`}
              onClick={() => setTool("highlighter")}
            >
              Surligneur
            </button>
            <button
              type="button"
              className={`${styles.docModeBtn} ${tool === "eraser" ? styles.docModeBtnActive : ""}`}
              onClick={() => setTool("eraser")}
            >
              <Eraser size={12} aria-hidden="true" />
              Gomme
            </button>
          </div>

          <div className={styles.hwColorRow}>
            {PEN_COLORS.map((c) => (
              <button
                key={c.id}
                type="button"
                className={`${styles.hwColorDot} ${color === c.id && tool === "pen" ? styles.hwColorDotActive : ""}`}
                style={{ backgroundColor: c.id }}
                onClick={() => {
                  setColor(c.id);
                  setTool("pen");
                }}
                aria-label={c.label}
                title={c.label}
              />
            ))}
          </div>

          <select
            className={styles.propSelect}
            value={size}
            onChange={(e) => setSize(Number(e.target.value))}
            aria-label="Épaisseur du trait"
          >
            <option value={1.8}>Fin</option>
            <option value={2.8}>Moyen</option>
            <option value={5}>Épais</option>
          </select>

          <button
            type="button"
            className={styles.ghostIconBtn}
            onClick={() => setPaper((p) => (p === "ruled" ? "grid" : p === "grid" ? "blank" : "ruled"))}
            title="Changer le fond de page (Ligné / Quadrillé / Blanc)"
          >
            <Grid3X3 size={14} aria-hidden="true" />
            <span>{paper === "ruled" ? "Ligné" : paper === "grid" ? "Quadrillé" : "Blanc"}</span>
          </button>

          <div style={{ marginLeft: "auto", display: "flex", gap: 4 }}>
            <button
              type="button"
              className={styles.ghostIconBtn}
              onClick={() => setStrokes((prev) => prev.slice(0, -1))}
              disabled={strokes.length === 0}
              title="Annuler le dernier trait"
            >
              <RotateCcw size={14} aria-hidden="true" />
            </button>
            <button
              type="button"
              className={styles.ghostIconBtn}
              onClick={() => setStrokes([])}
              disabled={strokes.length === 0}
              title="Tout effacer"
            >
              <Trash2 size={14} aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className={styles.hwCanvasWrap}>
          <canvas
            ref={canvasRef}
            width={1100}
            height={560}
            className={styles.hwCanvas}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
          />
        </div>

        {error && <div className={styles.modalError}>{error}</div>}

        <div className={styles.modalFooter}>
          <button type="button" className={styles.iconBtn} onClick={onClose}>
            Annuler
          </button>
          <button
            type="button"
            className={styles.iconBtn}
            onClick={() => void handleSave(false)}
            disabled={busy || strokes.length === 0}
          >
            <Check size={14} aria-hidden="true" />
            <span>Insérer le croquis</span>
          </button>
          <button
            type="button"
            className={`${styles.iconBtn} ${styles.iconBtnPrimary}`}
            onClick={() => void handleSave(true)}
            disabled={busy || strokes.length === 0}
          >
            <Sparkles size={14} aria-hidden="true" />
            <span>{busy ? "Transcription…" : "Insérer + Transcrire (OCR)"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
