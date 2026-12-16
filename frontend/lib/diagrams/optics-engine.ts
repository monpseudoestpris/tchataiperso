/**
 * Moteur déterministe d'optique géométrique (SVG pur, 0 dépendance).
 * - Lentille mince convergente / divergente : calcul exact de l'image A'B'
 *   par relation de conjugaison et tracé des 3 rayons remarquables (réels & virtuels).
 * - Dioptre plan (Snell-Descartes) : réfraction exacte ou réflexion totale.
 */

export type OpticsMode = "converging_lens" | "diverging_lens" | "dioptre";

export interface OpticsSpec {
  title?: string;
  mode: OpticsMode;
  // Lentille (en cm ou unités arbitraires)
  focalLength: number; // f' > 0 convergente, < 0 divergente
  objectDistance: number; // OA < 0 (objet réel à gauche)
  objectHeight: number; // AB > 0
  // Dioptre (Snell-Descartes)
  n1: number;
  n2: number;
  incidentAngleDeg: number;
}

export interface OpticsLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  stroke: string;
  strokeWidth: number;
  dashed?: boolean;
  arrow?: "amber" | "indigo" | "emerald" | "rose" | "primary";
}

export interface OpticsText {
  x: number;
  y: number;
  text: string;
  fill: string;
  anchor?: "start" | "middle" | "end";
  bold?: boolean;
  italic?: boolean;
  fontSize?: number;
}

export interface OpticsLayout {
  width: number;
  height: number;
  viewBox: string;
  summary: string;
  lines: OpticsLine[];
  texts: OpticsText[];
  rects: Array<{ x: number; y: number; width: number; height: number; fill: string; opacity: number }>;
  points: Array<{ cx: number; cy: number; r: number; fill: string }>;
}

function cleanStr(raw: unknown, maxLen = 40): string {
  if (raw === null || raw === undefined) return "";
  return String(raw).trim().slice(0, maxLen);
}

function num(raw: unknown, fallback: number): number {
  return typeof raw === "number" && Number.isFinite(raw) ? raw : fallback;
}

export function parseOpticsSpec(source: string): OpticsSpec {
  let raw: unknown;
  try {
    raw = JSON.parse(source.trim());
  } catch {
    throw new Error("JSON invalide pour le bloc clair-optics.");
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Le bloc clair-optics doit contenir un objet JSON.");
  }
  const obj = raw as Record<string, unknown>;
  const rawMode = cleanStr(obj.mode || obj.type || obj.system, 24).toLowerCase();
  let mode: OpticsMode = "converging_lens";
  if (rawMode.includes("dioptre") || rawMode.includes("snell") || rawMode.includes("refract")) {
    mode = "dioptre";
  } else if (rawMode.includes("diverg") || (typeof obj.focalLength === "number" && obj.focalLength < 0)) {
    mode = "diverging_lens";
  }

  let f = num(obj.focalLength ?? obj.f, mode === "diverging_lens" ? -4 : 4);
  if (mode === "converging_lens" && f <= 0) f = Math.abs(f) || 4;
  if (mode === "diverging_lens" && f >= 0) f = -(Math.abs(f) || 4);

  let oa = num(obj.objectDistance ?? obj.oa, -8);
  if (oa >= 0) oa = -(Math.abs(oa) || 8);
  const ab = Math.max(0.4, Math.min(8, num(obj.objectHeight ?? obj.ab, 2)));

  return {
    title: cleanStr(obj.title, 90) || undefined,
    mode,
    focalLength: f,
    objectDistance: oa,
    objectHeight: ab,
    n1: Math.max(1, num(obj.n1, 1.0)),
    n2: Math.max(1, num(obj.n2, 1.5)),
    incidentAngleDeg: Math.max(2, Math.min(85, num(obj.incidentAngleDeg ?? obj.i1, 40))),
  };
}

export function computeOpticsLayout(spec: OpticsSpec): OpticsLayout {
  const width = 560;
  const height = 320;
  const lines: OpticsLine[] = [];
  const texts: OpticsText[] = [];
  const rects: OpticsLayout["rects"] = [];
  const points: OpticsLayout["points"] = [];

  if (spec.mode === "dioptre") {
    const midY = height / 2;
    const midX = width / 2;
    rects.push({ x: 20, y: midY, width: width - 40, height: height - midY - 20, fill: "var(--chroma-cyan, #0891b2)", opacity: 0.1 });
    lines.push({ x1: 20, y1: midY, x2: width - 20, y2: midY, stroke: "var(--ink-primary)", strokeWidth: 2 });
    lines.push({ x1: midX, y1: 24, x2: midX, y2: height - 24, stroke: "var(--ink-muted)", strokeWidth: 1.3, dashed: true });
    texts.push({ x: 36, y: 46, text: `Milieu 1 : n₁ = ${spec.n1.toFixed(2)}`, fill: "var(--ink-secondary)", anchor: "start", bold: true, fontSize: 12.5 });
    texts.push({ x: 36, y: height - 34, text: `Milieu 2 : n₂ = ${spec.n2.toFixed(2)}`, fill: "var(--chroma-cyan, #0891b2)", anchor: "start", bold: true, fontSize: 12.5 });
    texts.push({ x: midX + 8, y: 38, text: "Normale", fill: "var(--ink-muted)", anchor: "start", italic: true, fontSize: 11.5 });

    const i1Rad = (spec.incidentAngleDeg * Math.PI) / 180;
    const rayLen = 135;
    const ix = midX - rayLen * Math.sin(i1Rad);
    const iy = midY - rayLen * Math.cos(i1Rad);
    lines.push({ x1: ix, y1: iy, x2: midX, y2: midY, stroke: "var(--chroma-amber, #d97706)", strokeWidth: 2.3, arrow: "amber" });
    texts.push({ x: midX - 28, y: midY - 52, text: `i₁ = ${spec.incidentAngleDeg.toFixed(1)}°`, fill: "var(--chroma-amber, #d97706)", anchor: "end", bold: true, fontSize: 12 });

    // Rayon réfléchi (léger)
    const rx = midX + rayLen * Math.sin(i1Rad);
    const ry = midY - rayLen * Math.cos(i1Rad);
    const sinI2 = (spec.n1 / spec.n2) * Math.sin(i1Rad);
    const totalReflection = Math.abs(sinI2) > 1;

    lines.push({
      x1: midX,
      y1: midY,
      x2: rx,
      y2: ry,
      stroke: totalReflection ? "var(--chroma-rose, #e11d48)" : "var(--ink-muted)",
      strokeWidth: totalReflection ? 2.3 : 1.3,
      dashed: !totalReflection,
      arrow: totalReflection ? "rose" : undefined,
    });

    let summary = "";
    if (totalReflection) {
      summary = `Réflexion totale (sin i₂ = ${sinI2.toFixed(2)} > 1)`;
      texts.push({ x: midX + 26, y: midY - 52, text: "Réflexion totale", fill: "var(--chroma-rose, #e11d48)", anchor: "start", bold: true, fontSize: 12 });
    } else {
      const i2Rad = Math.asin(sinI2);
      const i2Deg = (i2Rad * 180) / Math.PI;
      const tx = midX + rayLen * Math.sin(i2Rad);
      const ty = midY + rayLen * Math.cos(i2Rad);
      lines.push({ x1: midX, y1: midY, x2: tx, y2: ty, stroke: "var(--chroma-indigo, #4f46e5)", strokeWidth: 2.3, arrow: "indigo" });
      texts.push({ x: midX + 26, y: midY + 58, text: `i₂ = ${i2Deg.toFixed(1)}°`, fill: "var(--chroma-indigo, #4f46e5)", anchor: "start", bold: true, fontSize: 12 });
      summary = `Snell-Descartes : i₁ = ${spec.incidentAngleDeg.toFixed(1)}° → i₂ = ${i2Deg.toFixed(1)}°`;
    }
    points.push({ cx: midX, cy: midY, r: 3.5, fill: "var(--ink-primary)" });
    return { width, height, viewBox: `0 0 ${width} ${height}`, summary, lines, texts, rects, points };
  }

  // Lentille mince convergente ou divergente
  const f = spec.focalLength;
  const oa = spec.objectDistance;
  const ab = spec.objectHeight;
  const invOaPrime = 1 / f + 1 / oa;
  const hasFiniteImage = Math.abs(invOaPrime) > 1e-4;
  const oaPrime = hasFiniteImage ? 1 / invOaPrime : Infinity;
  const gamma = hasFiniteImage ? oaPrime / oa : Infinity;
  const abPrime = hasFiniteImage ? gamma * ab : 0;

  // Échelle dynamique pour cadrer O, F, F', A et A'
  const absCoords = [Math.abs(f) * 1.4, Math.abs(oa) * 1.2];
  if (hasFiniteImage && Math.abs(oaPrime) < 40) absCoords.push(Math.abs(oaPrime) * 1.15);
  const maxHoriz = Math.max(6, ...absCoords);
  const scaleX = 230 / maxHoriz;
  const maxVert = Math.max(ab * 1.6, hasFiniteImage && Math.abs(abPrime) < 15 ? Math.abs(abPrime) * 1.3 : 3);
  const scaleY = 115 / maxVert;

  const ox = width / 2;
  const oy = height / 2;
  const toX = (u: number) => ox + u * scaleX;
  const toY = (v: number) => oy - v * scaleY;

  // Axe optique
  lines.push({ x1: 24, y1: oy, x2: width - 24, y2: oy, stroke: "var(--ink-muted)", strokeWidth: 1.4 });
  // Symbole lentille
  const lensTop = 40;
  const lensBot = height - 40;
  lines.push({ x1: ox, y1: lensTop, x2: ox, y2: lensBot, stroke: "var(--ink-primary)", strokeWidth: 2.2 });
  if (spec.mode === "converging_lens") {
    lines.push(
      { x1: ox - 7, y1: lensTop + 10, x2: ox, y2: lensTop, stroke: "var(--ink-primary)", strokeWidth: 2 },
      { x1: ox + 7, y1: lensTop + 10, x2: ox, y2: lensTop, stroke: "var(--ink-primary)", strokeWidth: 2 },
      { x1: ox - 7, y1: lensBot - 10, x2: ox, y2: lensBot, stroke: "var(--ink-primary)", strokeWidth: 2 },
      { x1: ox + 7, y1: lensBot - 10, x2: ox, y2: lensBot, stroke: "var(--ink-primary)", strokeWidth: 2 },
    );
  } else {
    lines.push(
      { x1: ox - 7, y1: lensTop, x2: ox, y2: lensTop + 10, stroke: "var(--ink-primary)", strokeWidth: 2 },
      { x1: ox + 7, y1: lensTop, x2: ox, y2: lensTop + 10, stroke: "var(--ink-primary)", strokeWidth: 2 },
      { x1: ox - 7, y1: lensBot, x2: ox, y2: lensBot - 10, stroke: "var(--ink-primary)", strokeWidth: 2 },
      { x1: ox + 7, y1: lensBot, x2: ox, y2: lensBot - 10, stroke: "var(--ink-primary)", strokeWidth: 2 },
    );
  }

  // Points O, F, F'
  const fx = toX(-f);
  const fpx = toX(f);
  points.push(
    { cx: ox, cy: oy, r: 3, fill: "var(--ink-primary)" },
    { cx: fx, cy: oy, r: 3.2, fill: "var(--chroma-rose, #e11d48)" },
    { cx: fpx, cy: oy, r: 3.2, fill: "var(--chroma-rose, #e11d48)" },
  );
  texts.push(
    { x: ox - 10, y: oy + 16, text: "O", fill: "var(--ink-primary)", bold: true, fontSize: 12 },
    { x: fx, y: oy + 18, text: "F", fill: "var(--chroma-rose, #e11d48)", bold: true, fontSize: 12 },
    { x: fpx, y: oy + 18, text: "F'", fill: "var(--chroma-rose, #e11d48)", bold: true, fontSize: 12 },
  );

  // Objet AB
  const ax = toX(oa);
  const by = toY(ab);
  lines.push({ x1: ax, y1: oy, x2: ax, y2: by, stroke: "var(--chroma-indigo, #4f46e5)", strokeWidth: 2.6, arrow: "indigo" });
  texts.push(
    { x: ax, y: oy + 16, text: "A", fill: "var(--chroma-indigo, #4f46e5)", bold: true, fontSize: 12 },
    { x: ax, y: by - 8, text: "B", fill: "var(--chroma-indigo, #4f46e5)", bold: true, fontSize: 12 },
  );

  // Rayons remarquables
  // 1) Parallèle à l'axe -> passe par (ou semble venir de) F'
  lines.push({ x1: ax, y1: by, x2: ox, y2: by, stroke: "var(--chroma-amber, #d97706)", strokeWidth: 1.7 });
  const r1Slope = (oy - by) / (fpx - ox);
  const rightEdgeX = width - 28;
  const r1RightY = by + r1Slope * (rightEdgeX - ox);
  lines.push({ x1: ox, y1: by, x2: rightEdgeX, y2: r1RightY, stroke: "var(--chroma-amber, #d97706)", strokeWidth: 1.7 });

  // 2) Passe par le centre optique O (non dévié)
  const r2Slope = (oy - by) / (ox - ax);
  const r2RightY = oy + r2Slope * (rightEdgeX - ox);
  lines.push({ x1: ax, y1: by, x2: rightEdgeX, y2: r2RightY, stroke: "var(--chroma-amber, #d97706)", strokeWidth: 1.7 });

  // Image A'B'
  let summary = "";
  if (hasFiniteImage && Math.abs(oaPrime) < 40) {
    const apx = toX(oaPrime);
    const bpy = toY(abPrime);
    const isVirtual = oaPrime < 0;
    if (isVirtual) {
      // Prolongements virtuels en pointillés vers B'
      lines.push(
        { x1: ox, y1: by, x2: apx, y2: bpy, stroke: "var(--chroma-amber, #d97706)", strokeWidth: 1.3, dashed: true },
        { x1: ox, y1: oy, x2: apx, y2: bpy, stroke: "var(--chroma-amber, #d97706)", strokeWidth: 1.3, dashed: true },
      );
    }
    lines.push({
      x1: apx,
      y1: oy,
      x2: apx,
      y2: bpy,
      stroke: "var(--chroma-emerald, #059669)",
      strokeWidth: 2.6,
      dashed: isVirtual,
      arrow: "emerald",
    });
    texts.push(
      { x: apx, y: oy + (abPrime >= 0 ? 16 : -8), text: "A'", fill: "var(--chroma-emerald, #059669)", bold: true, fontSize: 12 },
      { x: apx, y: bpy + (abPrime >= 0 ? -8 : 16), text: "B'", fill: "var(--chroma-emerald, #059669)", bold: true, fontSize: 12 },
    );
    summary = `OA' = ${oaPrime.toFixed(2)} · γ = ${gamma.toFixed(2)} (${isVirtual ? "image virtuelle" : "image réelle"})`;
  } else {
    summary = "Objet au foyer F : image rejetée à l'infini";
  }

  return { width, height, viewBox: `0 0 ${width} ${height}`, summary, lines, texts, rects, points };
}
