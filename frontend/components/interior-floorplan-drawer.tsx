"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  DoorOpen,
  Download,
  Eraser,
  Grid3X3,
  Loader2,
  Minus,
  MousePointer2,
  Pencil,
  RotateCcw,
  RotateCw,
  Save,
  Sparkles,
  Square,
  Trash2,
  Type,
  Wind,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type { InteriorPlanPoint, InteriorPlanShape } from "@/lib/interior-api";
import styles from "./interior-studio-modal.module.css";

type FloorplanTool = "select" | "wall" | "door" | "window" | "furniture" | "freehand" | "text" | "eraser";
type Point = InteriorPlanPoint;
type PlanShape = InteriorPlanShape;

type DragSession =
  | { mode: "move"; shapeId: string; startPt: Point; original: PlanShape }
  | { mode: "handle-a" | "handle-b" | "handle-br"; shapeId: string; original: PlanShape };

interface InteriorFloorplanDrawerProps {
  open: boolean;
  roomName: string;
  initialShapes?: InteriorPlanShape[];
  offline?: boolean;
  onGenerateAiFloorplan?: () => Promise<InteriorPlanShape[]>;
  onClose: () => void;
  onSaveFloorplan: (file: File, label: string, shapes: InteriorPlanShape[]) => Promise<void>;
}

const CANVAS_W = 1000;
const CANVAS_H = 700;
const GRID_PX = 25; // 1 carreau = 0.5 m => 50 px = 1 m
const PX_PER_METER = 50;

const FURNITURE_PRESETS = [
  "Canapé",
  "Table",
  "Lit",
  "Armoire",
  "Îlot cuisine",
  "Bureau",
  "Douche / Bain",
  "Meuble TV",
];

function snapValue(v: number, enabled: boolean): number {
  if (!enabled) return Math.round(v);
  return Math.round(v / GRID_PX) * GRID_PX;
}

function segmentLengthMeters(a: Point, b: Point): string {
  const px = Math.hypot(b.x - a.x, b.y - a.y);
  const m = px / PX_PER_METER;
  return `${m.toFixed(1).replace(".", ",")} m`;
}

function uid(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function makePresetShapes(preset: "rect" | "lshape" | "empty"): PlanShape[] {
  if (preset === "empty") return [];
  if (preset === "rect") {
    const x1 = 225;
    const y1 = 175;
    const x2 = 775;
    const y2 = 525;
    return [
      { id: uid(), kind: "wall", a: { x: x1, y: y1 }, b: { x: x2, y: y1 } },
      { id: uid(), kind: "wall", a: { x: x2, y: y1 }, b: { x: x2, y: y2 } },
      { id: uid(), kind: "wall", a: { x: x2, y: y2 }, b: { x: x1, y: y2 } },
      { id: uid(), kind: "wall", a: { x: x1, y: y2 }, b: { x: x1, y: y1 } },
      { id: uid(), kind: "window", a: { x: 400, y: y1 }, b: { x: 600, y: y1 } },
      { id: uid(), kind: "door", a: { x: 300, y: y2 }, b: { x: 375, y: y2 } },
    ];
  }
  return [
    { id: uid(), kind: "wall", a: { x: 200, y: 150 }, b: { x: 800, y: 150 } },
    { id: uid(), kind: "wall", a: { x: 800, y: 150 }, b: { x: 800, y: 375 } },
    { id: uid(), kind: "wall", a: { x: 800, y: 375 }, b: { x: 525, y: 375 } },
    { id: uid(), kind: "wall", a: { x: 525, y: 375 }, b: { x: 525, y: 550 } },
    { id: uid(), kind: "wall", a: { x: 525, y: 550 }, b: { x: 200, y: 550 } },
    { id: uid(), kind: "wall", a: { x: 200, y: 550 }, b: { x: 200, y: 150 } },
    { id: uid(), kind: "window", a: { x: 350, y: 150 }, b: { x: 550, y: 150 } },
    { id: uid(), kind: "door", a: { x: 275, y: 550 }, b: { x: 350, y: 550 } },
  ];
}

function drawHandle(ctx: CanvasRenderingContext2D, x: number, y: number) {
  ctx.fillStyle = "#FFFFFF";
  ctx.strokeStyle = "#4F46E5";
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(x, y, 7, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
}

function drawPlanOnCanvas(
  ctx: CanvasRenderingContext2D,
  shapes: PlanShape[],
  draft: PlanShape | null,
  selectedId: string | null,
  planTitle: string,
  showGrid: boolean,
) {
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

  if (showGrid) {
    for (let x = 0; x <= CANVAS_W; x += GRID_PX) {
      ctx.strokeStyle = x % PX_PER_METER === 0 ? "#E2E8F0" : "#F1F5F9";
      ctx.lineWidth = x % PX_PER_METER === 0 ? 1.2 : 0.8;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, CANVAS_H);
      ctx.stroke();
    }
    for (let y = 0; y <= CANVAS_H; y += GRID_PX) {
      ctx.strokeStyle = y % PX_PER_METER === 0 ? "#E2E8F0" : "#F1F5F9";
      ctx.lineWidth = y % PX_PER_METER === 0 ? 1.2 : 0.8;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(CANVAS_W, y);
      ctx.stroke();
    }
  }

  const all = draft ? [...shapes, draft] : shapes;
  for (const s of all) {
    const isSel = s.id === selectedId;
    if (s.kind === "wall") {
      ctx.strokeStyle = isSel ? "#4F46E5" : "#1E293B";
      ctx.lineWidth = isSel ? 9.5 : 8;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(s.a.x, s.a.y);
      ctx.lineTo(s.b.x, s.b.y);
      ctx.stroke();

      const dist = Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y);
      if (dist >= 35) {
        const mx = (s.a.x + s.b.x) / 2;
        const my = (s.a.y + s.b.y) / 2;
        const label = segmentLengthMeters(s.a, s.b);
        ctx.font = "600 13px system-ui, sans-serif";
        const tw = ctx.measureText(label).width;
        ctx.fillStyle = "rgba(255,255,255,0.92)";
        ctx.fillRect(mx - tw / 2 - 5, my - 10, tw + 10, 20);
        ctx.fillStyle = isSel ? "#4338CA" : "#334155";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(label, mx, my);
      }
      if (isSel) {
        drawHandle(ctx, s.a.x, s.a.y);
        drawHandle(ctx, s.b.x, s.b.y);
      }
    } else if (s.kind === "window") {
      ctx.strokeStyle = "#FFFFFF";
      ctx.lineWidth = 10;
      ctx.lineCap = "butt";
      ctx.beginPath();
      ctx.moveTo(s.a.x, s.a.y);
      ctx.lineTo(s.b.x, s.b.y);
      ctx.stroke();

      ctx.strokeStyle = isSel ? "#4F46E5" : "#0284C7";
      ctx.lineWidth = isSel ? 5.5 : 4;
      ctx.beginPath();
      ctx.moveTo(s.a.x, s.a.y);
      ctx.lineTo(s.b.x, s.b.y);
      ctx.stroke();
      if (isSel) {
        drawHandle(ctx, s.a.x, s.a.y);
        drawHandle(ctx, s.b.x, s.b.y);
      }
    } else if (s.kind === "door") {
      const r = Math.max(20, Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y));
      const angle = Math.atan2(s.b.y - s.a.y, s.b.x - s.a.x);
      ctx.strokeStyle = "#FFFFFF";
      ctx.lineWidth = 10;
      ctx.beginPath();
      ctx.moveTo(s.a.x, s.a.y);
      ctx.lineTo(s.b.x, s.b.y);
      ctx.stroke();

      ctx.strokeStyle = isSel ? "#4F46E5" : "#D97706";
      ctx.lineWidth = isSel ? 3.5 : 3;
      ctx.beginPath();
      ctx.moveTo(s.a.x, s.a.y);
      ctx.lineTo(s.a.x + Math.cos(angle - Math.PI / 2) * r, s.a.y + Math.sin(angle - Math.PI / 2) * r);
      ctx.stroke();

      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(s.a.x, s.a.y, r, angle - Math.PI / 2, angle);
      ctx.stroke();
      ctx.setLineDash([]);
      if (isSel) {
        drawHandle(ctx, s.a.x, s.a.y);
        drawHandle(ctx, s.b.x, s.b.y);
      }
    } else if (s.kind === "furniture") {
      const rx = Math.min(s.x, s.x + s.w);
      const ry = Math.min(s.y, s.y + s.h);
      const rw = Math.abs(s.w);
      const rh = Math.abs(s.h);
      ctx.fillStyle = isSel ? "rgba(79, 70, 229, 0.22)" : "rgba(99, 102, 241, 0.14)";
      ctx.strokeStyle = isSel ? "#312E81" : "#4F46E5";
      ctx.lineWidth = isSel ? 2.8 : 2;
      ctx.fillRect(rx, ry, rw, rh);
      ctx.strokeRect(rx, ry, rw, rh);
      if (s.label && rw > 24 && rh > 16) {
        ctx.fillStyle = "#1E1B4B";
        ctx.font = "600 13px system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(s.label, rx + rw / 2, ry + rh / 2, Math.max(20, rw - 8));
      }
      if (isSel) {
        drawHandle(ctx, rx + rw, ry + rh);
      }
    } else if (s.kind === "freehand" && s.points.length > 1) {
      ctx.strokeStyle = isSel ? "#4F46E5" : "#475569";
      ctx.lineWidth = isSel ? 3.5 : 2.5;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      ctx.moveTo(s.points[0].x, s.points[0].y);
      for (let i = 1; i < s.points.length; i++) {
        ctx.lineTo(s.points[i].x, s.points[i].y);
      }
      ctx.stroke();
    } else if (s.kind === "text") {
      ctx.fillStyle = isSel ? "#4F46E5" : "#0F172A";
      ctx.font = "600 15px system-ui, sans-serif";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(s.text, s.x, s.y);
      if (isSel) {
        const tw = ctx.measureText(s.text).width;
        ctx.strokeStyle = "#4F46E5";
        ctx.lineWidth = 1.5;
        ctx.setLineDash([3, 3]);
        ctx.strokeRect(s.x - 4, s.y - 12, tw + 8, 24);
        ctx.setLineDash([]);
      }
    }
  }

  ctx.fillStyle = "rgba(248, 250, 252, 0.94)";
  ctx.fillRect(14, CANVAS_H - 42, 340, 28);
  ctx.strokeStyle = "#CBD5E1";
  ctx.lineWidth = 1;
  ctx.strokeRect(14, CANVAS_H - 42, 340, 28);
  ctx.fillStyle = "#0F172A";
  ctx.font = "600 12px system-ui, sans-serif";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(`${planTitle}  ·  Échelle : 2 carreaux = 1 m`, 24, CANVAS_H - 28);
}

function pointNearShape(pt: Point, shape: PlanShape): boolean {
  if (shape.kind === "wall" || shape.kind === "door" || shape.kind === "window") {
    const dx = shape.b.x - shape.a.x;
    const dy = shape.b.y - shape.a.y;
    const lenSq = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((pt.x - shape.a.x) * dx + (pt.y - shape.a.y) * dy) / lenSq));
    const px = shape.a.x + t * dx;
    const py = shape.a.y + t * dy;
    return Math.hypot(pt.x - px, pt.y - py) <= 18;
  }
  if (shape.kind === "furniture") {
    const rx = Math.min(shape.x, shape.x + shape.w);
    const ry = Math.min(shape.y, shape.y + shape.h);
    return pt.x >= rx - 8 && pt.x <= rx + Math.abs(shape.w) + 8 && pt.y >= ry - 8 && pt.y <= ry + Math.abs(shape.h) + 8;
  }
  if (shape.kind === "text") {
    return Math.hypot(pt.x - shape.x, pt.y - shape.y) <= 44;
  }
  if (shape.kind === "freehand") {
    return shape.points.some((p) => Math.hypot(pt.x - p.x, pt.y - p.y) <= 16);
  }
  return false;
}

function hitSelectedHandle(pt: Point, shape: PlanShape): "handle-a" | "handle-b" | "handle-br" | null {
  if (shape.kind === "wall" || shape.kind === "door" || shape.kind === "window") {
    if (Math.hypot(pt.x - shape.a.x, pt.y - shape.a.y) <= 16) return "handle-a";
    if (Math.hypot(pt.x - shape.b.x, pt.y - shape.b.y) <= 16) return "handle-b";
  } else if (shape.kind === "furniture") {
    const brX = Math.max(shape.x, shape.x + shape.w);
    const brY = Math.max(shape.y, shape.y + shape.h);
    if (Math.hypot(pt.x - brX, pt.y - brY) <= 16) return "handle-br";
  }
  return null;
}

function translateShape(original: PlanShape, dx: number, dy: number, snap: boolean): PlanShape {
  if (original.kind === "wall" || original.kind === "door" || original.kind === "window") {
    const sdx = snapValue(original.a.x + dx, snap) - original.a.x;
    const sdy = snapValue(original.a.y + dy, snap) - original.a.y;
    return {
      ...original,
      a: { x: original.a.x + sdx, y: original.a.y + sdy },
      b: { x: original.b.x + sdx, y: original.b.y + sdy },
    };
  }
  if (original.kind === "furniture") {
    return {
      ...original,
      x: snapValue(original.x + dx, snap),
      y: snapValue(original.y + dy, snap),
    };
  }
  if (original.kind === "text") {
    return {
      ...original,
      x: snapValue(original.x + dx, snap),
      y: snapValue(original.y + dy, snap),
    };
  }
  if (original.kind === "freehand") {
    return {
      ...original,
      points: original.points.map((p) => ({ x: p.x + dx, y: p.y + dy })),
    };
  }
  return original;
}

export function InteriorFloorplanDrawer({
  open,
  roomName,
  initialShapes,
  offline = false,
  onGenerateAiFloorplan,
  onClose,
  onSaveFloorplan,
}: InteriorFloorplanDrawerProps) {
  const [tool, setTool] = useState<FloorplanTool>("select");
  const [snapGrid, setSnapGrid] = useState(true);
  const [furnitureLabel, setFurnitureLabel] = useState("Canapé");
  const [textInput, setTextInput] = useState("Nord ↑");
  const [planLabel, setPlanLabel] = useState(`Plan 2D — ${roomName}`);
  const [shapes, setShapes] = useState<PlanShape[]>(() =>
    initialShapes && initialShapes.length > 0 ? initialShapes : makePresetShapes("rect"),
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<PlanShape | null>(null);
  const [saving, setSaving] = useState(false);
  const [generatingAi, setGeneratingAi] = useState(false);
  const [zoom, setZoom] = useState(1.15);
  const [error, setError] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const startPtRef = useRef<Point | null>(null);
  const dragSessionRef = useRef<DragSession | null>(null);

  const selectedShape = shapes.find((s) => s.id === selectedId) ?? null;

  useEffect(() => {
    if (!open) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    drawPlanOnCanvas(ctx, shapes, draft, selectedId, planLabel || `Plan 2D — ${roomName}`, true);
  }, [open, shapes, draft, selectedId, planLabel, roomName]);

  useEffect(() => {
    if (!open || !selectedId) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        setShapes((prev) => prev.filter((s) => s.id !== selectedId));
        setSelectedId(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, selectedId]);

  const toCanvasPoint = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>, applySnap: boolean): Point => {
      const rect = e.currentTarget.getBoundingClientRect();
      const rawX = ((e.clientX - rect.left) / rect.width) * CANVAS_W;
      const rawY = ((e.clientY - rect.top) / rect.height) * CANVAS_H;
      return { x: snapValue(rawX, applySnap), y: snapValue(rawY, applySnap) };
    },
    [],
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rawPt = toCanvasPoint(e, false);

    if (tool === "select") {
      // 1. Vérifier d'abord si on attrape une poignée de l'élément déjà sélectionné
      if (selectedShape) {
        const handle = hitSelectedHandle(rawPt, selectedShape);
        if (handle) {
          e.currentTarget.setPointerCapture(e.pointerId);
          dragSessionRef.current = { mode: handle, shapeId: selectedShape.id, original: selectedShape };
          return;
        }
      }
      // 2. Sinon chercher l'élément le plus haut sous le pointeur
      const revIdx = [...shapes].reverse().findIndex((s) => pointNearShape(rawPt, s));
      if (revIdx === -1) {
        setSelectedId(null);
        return;
      }
      const target = shapes[shapes.length - 1 - revIdx];
      setSelectedId(target.id);
      e.currentTarget.setPointerCapture(e.pointerId);
      dragSessionRef.current = { mode: "move", shapeId: target.id, startPt: rawPt, original: target };
      return;
    }

    if (tool === "eraser") {
      setShapes((prev) => {
        const idx = [...prev].reverse().findIndex((s) => pointNearShape(rawPt, s));
        if (idx === -1) return prev;
        const realIdx = prev.length - 1 - idx;
        if (prev[realIdx].id === selectedId) setSelectedId(null);
        return prev.filter((_, i) => i !== realIdx);
      });
      return;
    }

    const pt = toCanvasPoint(e, snapGrid && tool !== "freehand");
    if (tool === "text") {
      const label = textInput.trim();
      if (!label) return;
      const newShape: PlanShape = { id: uid(), kind: "text", x: pt.x, y: pt.y, text: label };
      setShapes((prev) => [...prev, newShape]);
      setSelectedId(newShape.id);
      return;
    }

    e.currentTarget.setPointerCapture(e.pointerId);
    startPtRef.current = pt;
    setSelectedId(null);
    if (tool === "freehand") {
      setDraft({ id: uid(), kind: "freehand", points: [pt] });
    } else if (tool === "furniture") {
      setDraft({ id: uid(), kind: "furniture", x: pt.x, y: pt.y, w: 0, h: 0, label: furnitureLabel || "Meuble" });
    } else {
      setDraft({ id: uid(), kind: tool, a: pt, b: pt });
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragSessionRef.current;
    if (drag) {
      if (drag.mode === "move") {
        const rawPt = toCanvasPoint(e, false);
        const dx = rawPt.x - drag.startPt.x;
        const dy = rawPt.y - drag.startPt.y;
        setShapes((prev) =>
          prev.map((s) => (s.id === drag.shapeId ? translateShape(drag.original, dx, dy, snapGrid) : s)),
        );
      } else {
        const pt = toCanvasPoint(e, snapGrid);
        setShapes((prev) =>
          prev.map((s) => {
            if (s.id !== drag.shapeId) return s;
            if ((s.kind === "wall" || s.kind === "door" || s.kind === "window") && drag.mode === "handle-a") {
              return { ...s, a: pt };
            }
            if ((s.kind === "wall" || s.kind === "door" || s.kind === "window") && drag.mode === "handle-b") {
              return { ...s, b: pt };
            }
            if (s.kind === "furniture" && drag.mode === "handle-br") {
              const rx = Math.min(s.x, s.x + s.w);
              const ry = Math.min(s.y, s.y + s.h);
              return { ...s, x: rx, y: ry, w: Math.max(25, pt.x - rx), h: Math.max(25, pt.y - ry) };
            }
            return s;
          }),
        );
      }
      return;
    }

    if (!startPtRef.current || !draft) return;
    const pt = toCanvasPoint(e, snapGrid && draft.kind !== "freehand");
    if (draft.kind === "freehand") {
      setDraft({ ...draft, points: [...draft.points, pt] });
    } else if (draft.kind === "furniture") {
      setDraft({ ...draft, w: pt.x - draft.x, h: pt.y - draft.y });
    } else if (draft.kind === "wall" || draft.kind === "door" || draft.kind === "window") {
      setDraft({ ...draft, b: pt });
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragSessionRef.current) {
      dragSessionRef.current = null;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      return;
    }

    if (!startPtRef.current || !draft) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    const valid =
      draft.kind === "freehand"
        ? draft.points.length > 2
        : draft.kind === "furniture"
          ? Math.abs(draft.w) >= 15 && Math.abs(draft.h) >= 15
          : draft.kind === "text"
            ? true
            : Math.hypot(draft.b.x - draft.a.x, draft.b.y - draft.a.y) >= 15;
    if (valid) {
      setShapes((prev) => [...prev, draft]);
      setSelectedId(draft.id);
    }
    startPtRef.current = null;
    setDraft(null);
  };

  const handleRotateSelected = () => {
    if (!selectedShape) return;
    setShapes((prev) =>
      prev.map((s) => {
        if (s.id !== selectedShape.id) return s;
        if (s.kind === "furniture") {
          const cx = s.x + s.w / 2;
          const cy = s.y + s.h / 2;
          const nw = Math.abs(s.h);
          const nh = Math.abs(s.w);
          return { ...s, x: snapValue(cx - nw / 2, snapGrid), y: snapValue(cy - nh / 2, snapGrid), w: nw, h: nh };
        }
        if (s.kind === "wall" || s.kind === "door" || s.kind === "window") {
          const cx = (s.a.x + s.b.x) / 2;
          const cy = (s.a.y + s.b.y) / 2;
          const dx = s.b.x - cx;
          const dy = s.b.y - cy;
          return {
            ...s,
            a: { x: snapValue(cx + dy, snapGrid), y: snapValue(cy - dx, snapGrid) },
            b: { x: snapValue(cx - dy, snapGrid), y: snapValue(cy + dx, snapGrid) },
          };
        }
        return s;
      }),
    );
  };

  const exportPngBlob = async (): Promise<Blob> => {
    const canvas = canvasRef.current;
    if (!canvas) throw new Error("Canvas indisponible.");
    const ctx = canvas.getContext("2d");
    if (ctx) {
      // Rendu propre sans poignées de sélection dans le PNG exporté
      drawPlanOnCanvas(ctx, shapes, null, null, planLabel || `Plan 2D — ${roomName}`, true);
    }
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((b) => {
        if (b) resolve(b);
        else reject(new Error("Export PNG impossible."));
      }, "image/png");
    });
    if (ctx) {
      drawPlanOnCanvas(ctx, shapes, draft, selectedId, planLabel || `Plan 2D — ${roomName}`, true);
    }
    return blob;
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      const blob = await exportPngBlob();
      const cleanName = (planLabel || `Plan 2D — ${roomName}`).trim();
      const file = new File([blob], "plan-2d.png", { type: "image/png" });
      await onSaveFloorplan(file, cleanName, shapes);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Enregistrement du plan impossible.");
    } finally {
      setSaving(false);
    }
  };

  const handleGenerateAi = async () => {
    if (!onGenerateAiFloorplan || generatingAi || offline) return;
    setGeneratingAi(true);
    setError(null);
    try {
      const nextShapes = await onGenerateAiFloorplan();
      if (nextShapes.length > 0) {
        setShapes(nextShapes);
        setSelectedId(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Génération IA du plan impossible.");
    } finally {
      setGeneratingAi(false);
    }
  };

  const handleDownload = async () => {
    try {
      const blob = await exportPngBlob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${(planLabel || "plan-2d").replace(/\s+/g, "-").toLowerCase()}.png`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      // ignore
    }
  };

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div className={styles.floorplanBackdrop} role="dialog" aria-modal="true" aria-label="Dessiner le plan de la pièce">
      <div className={styles.floorplanModal}>
        <div className={styles.floorplanHeader}>
          <div className={styles.topBarLeft}>
            <strong>Dessiner le plan 2D</strong>
            <input
              type="text"
              className={styles.textInput}
              style={{ width: 220 }}
              value={planLabel}
              onChange={(e) => setPlanLabel(e.target.value)}
              placeholder="Nom du plan"
              maxLength={120}
            />
          </div>
          <div className={styles.topBarRight}>
            {onGenerateAiFloorplan && (
              <button
                type="button"
                className={`${styles.chipBtn} ${styles.chipBtnActive}`}
                disabled={offline || generatingAi}
                onClick={() => void handleGenerateAi()}
                title="Déduire automatiquement le plan 2D depuis la description et les photos"
              >
                {generatingAi ? <Loader2 size={12} className={styles.spin} /> : <Sparkles size={12} />}
                {generatingAi ? "Calcul du plan..." : "Déduire par IA"}
              </button>
            )}
            <button
              type="button"
              className={styles.chipBtn}
              onClick={() => {
                setShapes(makePresetShapes("rect"));
                setSelectedId(null);
              }}
            >
              Rectangle
            </button>
            <button
              type="button"
              className={styles.chipBtn}
              onClick={() => {
                setShapes(makePresetShapes("lshape"));
                setSelectedId(null);
              }}
            >
              Pièce en L
            </button>
            <button
              type="button"
              className={styles.chipBtn}
              onClick={() => {
                setShapes([]);
                setSelectedId(null);
              }}
            >
              Vierge
            </button>
            <button type="button" className={styles.closeBtn} onClick={onClose} aria-label="Fermer l'éditeur de plan">
              <X size={16} />
            </button>
          </div>
        </div>

        <div className={styles.floorplanToolbar}>
          <button
            type="button"
            className={`${styles.chipBtn} ${tool === "select" ? styles.chipBtnActive : ""}`}
            onClick={() => setTool("select")}
            title="Cliquer-glisser pour déplacer un mur ou un élément, ou tirer ses poignées pour l'ajuster"
          >
            <MousePointer2 size={13} /> Déplacer / Ajuster
          </button>
          <button
            type="button"
            className={`${styles.chipBtn} ${tool === "wall" ? styles.chipBtnActive : ""}`}
            onClick={() => setTool("wall")}
          >
            <Minus size={13} /> Mur (m)
          </button>
          <button
            type="button"
            className={`${styles.chipBtn} ${tool === "door" ? styles.chipBtnActive : ""}`}
            onClick={() => setTool("door")}
          >
            <DoorOpen size={13} /> Porte
          </button>
          <button
            type="button"
            className={`${styles.chipBtn} ${tool === "window" ? styles.chipBtnActive : ""}`}
            onClick={() => setTool("window")}
          >
            <Wind size={13} /> Fenêtre
          </button>
          <button
            type="button"
            className={`${styles.chipBtn} ${tool === "furniture" ? styles.chipBtnActive : ""}`}
            onClick={() => setTool("furniture")}
          >
            <Square size={13} /> Meuble / Zone
          </button>
          <button
            type="button"
            className={`${styles.chipBtn} ${tool === "freehand" ? styles.chipBtnActive : ""}`}
            onClick={() => setTool("freehand")}
          >
            <Pencil size={13} /> Croquis
          </button>
          <button
            type="button"
            className={`${styles.chipBtn} ${tool === "text" ? styles.chipBtnActive : ""}`}
            onClick={() => setTool("text")}
          >
            <Type size={13} /> Texte
          </button>
          <button
            type="button"
            className={`${styles.chipBtn} ${tool === "eraser" ? styles.chipBtnActive : ""}`}
            onClick={() => setTool("eraser")}
          >
            <Eraser size={13} /> Gomme
          </button>

          <span className={styles.toolbarSpacer} />

          <button
            type="button"
            className={`${styles.chipBtn} ${snapGrid ? styles.chipBtnActive : ""}`}
            onClick={() => setSnapGrid((v) => !v)}
            title="Aimantation sur la grille (0,5 m)"
          >
            <Grid3X3 size={13} /> Grille 0,5 m
          </button>
          <button
            type="button"
            className={styles.chipBtn}
            onClick={() => setZoom((z) => Math.max(0.5, Math.round((z - 0.2) * 100) / 100))}
            title="Dézoomer le plan"
            aria-label="Dézoomer le plan"
          >
            <ZoomOut size={13} />
          </button>
          <button
            type="button"
            className={styles.chipBtn}
            onClick={() => setZoom(1)}
            title="Réinitialiser le zoom à 100 %"
          >
            {Math.round(zoom * 100)} %
          </button>
          <button
            type="button"
            className={styles.chipBtn}
            onClick={() => setZoom((z) => Math.min(2.6, Math.round((z + 0.2) * 100) / 100))}
            title="Zoomer sur le plan"
            aria-label="Zoomer sur le plan"
          >
            <ZoomIn size={13} />
          </button>
          <button
            type="button"
            className={styles.chipBtn}
            disabled={shapes.length === 0}
            onClick={() => {
              setShapes((prev) => prev.slice(0, -1));
              setSelectedId(null);
            }}
            title="Annuler le dernier tracé"
          >
            <RotateCcw size={13} /> Annuler
          </button>
        </div>

        {selectedShape && (
          <div className={styles.floorplanSubbar}>
            <span>Élément sélectionné :</span>
            {(selectedShape.kind === "wall" ||
              selectedShape.kind === "door" ||
              selectedShape.kind === "window" ||
              selectedShape.kind === "furniture") && (
              <button type="button" className={styles.chipBtn} onClick={handleRotateSelected}>
                <RotateCw size={12} /> Pivoter 90°
              </button>
            )}
            <button
              type="button"
              className={styles.chipBtn}
              onClick={() => {
                setShapes((prev) => prev.filter((s) => s.id !== selectedShape.id));
                setSelectedId(null);
              }}
            >
              <Trash2 size={12} /> Supprimer (Suppr)
            </button>
            <span className={styles.stageSubtle}>
              Glisse l&apos;élément pour le déplacer ou tire les cercles bleus pour l&apos;ajuster.
            </span>
          </div>
        )}

        {tool === "furniture" && (
          <div className={styles.floorplanSubbar}>
            <span>Étiquette meuble :</span>
            <input
              type="text"
              className={styles.textInput}
              style={{ width: 150 }}
              value={furnitureLabel}
              onChange={(e) => setFurnitureLabel(e.target.value)}
            />
            {FURNITURE_PRESETS.map((p) => (
              <button
                key={p}
                type="button"
                className={`${styles.chipBtn} ${furnitureLabel === p ? styles.chipBtnActive : ""}`}
                onClick={() => setFurnitureLabel(p)}
              >
                {p}
              </button>
            ))}
          </div>
        )}

        {tool === "text" && (
          <div className={styles.floorplanSubbar}>
            <span>Texte à poser (clic sur le plan) :</span>
            <input
              type="text"
              className={styles.textInput}
              style={{ width: 220 }}
              value={textInput}
              onChange={(e) => setTextInput(e.target.value)}
              placeholder="Ex. Mur porteur, Nord ↑, Radiateur..."
            />
          </div>
        )}

        {error && <div className={styles.errorBanner}>{error}</div>}

        <div
          className={styles.floorplanCanvasWrap}
          onWheel={(e) => {
            if (!e.ctrlKey && !e.metaKey) return;
            e.preventDefault();
            const delta = e.deltaY < 0 ? 0.15 : -0.15;
            setZoom((z) => Math.max(0.5, Math.min(2.6, Math.round((z + delta) * 100) / 100)));
          }}
        >
          <canvas
            ref={canvasRef}
            width={CANVAS_W}
            height={CANVAS_H}
            className={styles.floorplanCanvas}
            style={{
              cursor: tool === "select" ? "move" : "crosshair",
              width: `${Math.round(CANVAS_W * zoom)}px`,
              height: `${Math.round(CANVAS_H * zoom)}px`,
            }}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
          />
        </div>

        <div className={styles.floorplanFooter}>
          <span className={styles.stageSubtle}>
            Outil « Déplacer / Ajuster » : bouge murs et meubles · Ctrl + molette ou +/- pour zoomer · 2 carreaux = 1 m
          </span>
          <div className={styles.topBarRight}>
            <button type="button" className={styles.chipBtn} onClick={() => void handleDownload()}>
              <Download size={13} /> Télécharger PNG
            </button>
            <button
              type="button"
              className={styles.renderSubmitBtn}
              disabled={saving}
              onClick={() => void handleSave()}
            >
              <Save size={14} /> {saving ? "Enregistrement..." : "Enregistrer le plan dans la pièce"}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
