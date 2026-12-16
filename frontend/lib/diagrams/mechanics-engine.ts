/**
 * Moteur déterministe pour schémas de mécanique & bilan des forces
 * (plan incliné, sol horizontal, pendule, ressort, projectile, poulie)
 * et diagrammes de niveaux d'énergie quantiques (SVG pur, 0 dépendance).
 */

export type MechanicsScene =
  | "inclined_plane"
  | "flat"
  | "pendulum"
  | "spring"
  | "projectile"
  | "pulley"
  | "energy_levels";

export interface ForceVectorSpec {
  label: string;
  /** Angle en degrés dans le repère standard (0 = droite, 90 = haut, -90 = bas, 180 = gauche) ou mots-clés. */
  angleDeg?: number;
  direction?: "down" | "up" | "left" | "right" | "normal" | "up_slope" | "down_slope" | "along_string";
  magnitude?: number;
  color?: "rose" | "indigo" | "emerald" | "amber" | "cyan";
  decompose?: boolean;
}

export interface EnergyLevelSpec {
  n: string;
  energy: number;
  label?: string;
}

export interface EnergyTransitionSpec {
  from: string;
  to: string;
  label?: string;
}

export interface MechanicsSpec {
  title?: string;
  scene: MechanicsScene;
  angleDeg: number;
  bodyLabel: string;
  showAxes: boolean;
  forces: ForceVectorSpec[];
  // Pour projectile / poulie / niveaux d'énergie
  v0Label?: string;
  mass2Label?: string;
  levels: EnergyLevelSpec[];
  transitions: EnergyTransitionSpec[];
}

export interface MechLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  stroke: string;
  strokeWidth: number;
  dashed?: boolean;
  arrow?: "rose" | "indigo" | "emerald" | "amber" | "cyan" | "muted";
}

export interface MechPath {
  d: string;
  fill: string;
  fillOpacity?: number;
  stroke: string;
  strokeWidth: number;
  dashed?: boolean;
}

export interface MechText {
  x: number;
  y: number;
  text: string;
  fill: string;
  anchor?: "start" | "middle" | "end";
  bold?: boolean;
  italic?: boolean;
  fontSize?: number;
}

export interface MechCircle {
  cx: number;
  cy: number;
  r: number;
  fill: string;
  stroke: string;
  strokeWidth?: number;
}

export interface MechanicsLayout {
  width: number;
  height: number;
  viewBox: string;
  paths: MechPath[];
  lines: MechLine[];
  circles: MechCircle[];
  texts: MechText[];
}

const COLOR_MAP: Record<string, string> = {
  rose: "var(--chroma-rose, #e11d48)",
  indigo: "var(--chroma-indigo, #4f46e5)",
  emerald: "var(--chroma-emerald, #059669)",
  amber: "var(--chroma-amber, #d97706)",
  cyan: "var(--chroma-cyan, #0891b2)",
  muted: "var(--ink-muted)",
};

function cleanStr(raw: unknown, maxLen = 40): string {
  if (raw === null || raw === undefined) return "";
  return String(raw).trim().slice(0, maxLen);
}

function num(raw: unknown, fallback: number): number {
  return typeof raw === "number" && Number.isFinite(raw) ? raw : fallback;
}

export function parseMechanicsSpec(source: string): MechanicsSpec {
  let raw: unknown;
  try {
    raw = JSON.parse(source.trim());
  } catch {
    throw new Error("JSON invalide pour le bloc clair-mechanics.");
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Le bloc clair-mechanics doit contenir un objet JSON.");
  }
  const obj = raw as Record<string, unknown>;
  const rawScene = cleanStr(obj.scene || obj.type || obj.mode, 24).toLowerCase();
  const validScenes: MechanicsScene[] = [
    "inclined_plane",
    "flat",
    "pendulum",
    "spring",
    "projectile",
    "pulley",
    "energy_levels",
  ];
  const scene: MechanicsScene = validScenes.includes(rawScene as MechanicsScene)
    ? (rawScene as MechanicsScene)
    : Array.isArray(obj.levels)
      ? "energy_levels"
      : "inclined_plane";

  const angleDeg = Math.max(5, Math.min(75, num(obj.angleDeg ?? obj.angle, scene === "pendulum" ? 25 : 30)));
  const bodyLabel = cleanStr(obj.bodyLabel || obj.massLabel || obj.object, 16) || "m";
  const showAxes = obj.showAxes !== undefined ? Boolean(obj.showAxes) : true;

  const forcesRaw = Array.isArray(obj.forces) ? obj.forces : [];
  const defaultColors: Array<NonNullable<ForceVectorSpec["color"]>> = ["rose", "indigo", "emerald", "amber", "cyan"];
  const forces: ForceVectorSpec[] = forcesRaw
    .filter((f): f is Record<string, unknown> => Boolean(f && typeof f === "object"))
    .slice(0, 8)
    .map((f, idx) => {
      const col = cleanStr(f.color, 16);
      const color = (
        ["rose", "indigo", "emerald", "amber", "cyan"].includes(col)
          ? col
          : defaultColors[idx % defaultColors.length]
      ) as NonNullable<ForceVectorSpec["color"]>;
      return {
        label: cleanStr(f.label || f.name, 20) || "F",
        angleDeg: typeof f.angleDeg === "number" && Number.isFinite(f.angleDeg) ? f.angleDeg : undefined,
        direction: cleanStr(f.direction, 20) as ForceVectorSpec["direction"],
        magnitude: Math.max(0.4, Math.min(2.2, num(f.magnitude, 1))),
        color,
        decompose: Boolean(f.decompose),
      };
    });

  const levelsRaw = Array.isArray(obj.levels) ? obj.levels : [];
  const levels: EnergyLevelSpec[] = levelsRaw
    .filter((l): l is Record<string, unknown> => Boolean(l && typeof l === "object"))
    .slice(0, 10)
    .map((l, idx) => ({
      n: cleanStr(l.n ?? l.id, 12) || String(idx + 1),
      energy: num(l.energy ?? l.E, -13.6 / ((idx + 1) * (idx + 1))),
      label: cleanStr(l.label, 28) || undefined,
    }));

  const transRaw = Array.isArray(obj.transitions) ? obj.transitions : [];
  const transitions: EnergyTransitionSpec[] = transRaw
    .filter((t): t is Record<string, unknown> => Boolean(t && typeof t === "object"))
    .slice(0, 8)
    .map((t) => ({
      from: cleanStr(t.from, 12),
      to: cleanStr(t.to, 12),
      label: cleanStr(t.label, 24) || undefined,
    }))
    .filter((t) => t.from && t.to);

  return {
    title: cleanStr(obj.title, 90) || undefined,
    scene,
    angleDeg,
    bodyLabel,
    showAxes,
    forces,
    v0Label: cleanStr(obj.v0Label, 20) || "v₀",
    mass2Label: cleanStr(obj.mass2Label, 16) || "m₂",
    levels,
    transitions,
  };
}

function resolveForceAngleRad(f: ForceVectorSpec, slopeRad: number): number {
  if (f.angleDeg !== undefined) return (f.angleDeg * Math.PI) / 180;
  switch (f.direction) {
    case "down":
      return -Math.PI / 2;
    case "up":
      return Math.PI / 2;
    case "left":
      return Math.PI;
    case "right":
      return 0;
    case "normal":
      return Math.PI / 2 + slopeRad;
    case "up_slope":
      return slopeRad;
    case "down_slope":
      return slopeRad + Math.PI;
    default: {
      const low = f.label.toLowerCase();
      if (low.startsWith("p") || low.includes("mg")) return -Math.PI / 2;
      if (low.startsWith("r") || low.startsWith("n")) return Math.PI / 2 + slopeRad;
      if (low.startsWith("f")) return slopeRad;
      return 0;
    }
  }
}

export function computeMechanicsLayout(spec: MechanicsSpec): MechanicsLayout {
  const width = 560;
  const height = 340;
  const paths: MechPath[] = [];
  const lines: MechLine[] = [];
  const circles: MechCircle[] = [];
  const texts: MechText[] = [];

  if (spec.scene === "energy_levels") {
    const levels = spec.levels.length > 0
      ? spec.levels
      : [
          { n: "1", energy: -13.6, label: "E₁ = -13,6 eV" },
          { n: "2", energy: -3.4, label: "E₂ = -3,40 eV" },
          { n: "3", energy: -1.51, label: "E₃ = -1,51 eV" },
          { n: "∞", energy: 0, label: "E∞ = 0 eV" },
        ];
    const energies = levels.map((l) => l.energy);
    const minE = Math.min(...energies);
    const maxE = Math.max(...energies);
    const span = Math.max(1e-6, maxE - minE);
    const yForE = (e: number) => 295 - ((e - minE) / span) * 235;
    const xL = 110;
    const xR = 410;

    // Axe vertical E
    lines.push({ x1: 72, y1: 308, x2: 72, y2: 36, stroke: "var(--ink-secondary)", strokeWidth: 1.6, arrow: "muted" });
    texts.push({ x: 64, y: 38, text: "E (eV)", fill: "var(--ink-primary)", anchor: "end", bold: true, fontSize: 12.5 });

    const levelY = new Map<string, number>();
    levels.forEach((lv) => {
      const y = yForE(lv.energy);
      levelY.set(lv.n, y);
      lines.push({
        x1: xL,
        y1: y,
        x2: xR,
        y2: y,
        stroke: lv.energy === 0 ? "var(--ink-muted)" : "var(--ink-primary)",
        strokeWidth: lv.energy === 0 ? 1.5 : 2,
        dashed: lv.energy === 0,
      });
      texts.push({
        x: xL - 10,
        y: y + 4,
        text: `n=${lv.n}`,
        fill: "var(--ink-secondary)",
        anchor: "end",
        fontSize: 12,
      });
      texts.push({
        x: xR + 12,
        y: y + 4,
        text: lv.label || `${lv.energy} eV`,
        fill: "var(--ink-primary)",
        anchor: "start",
        fontSize: 12,
        bold: true,
      });
    });

    spec.transitions.forEach((tr, idx) => {
      const y1 = levelY.get(tr.from);
      const y2 = levelY.get(tr.to);
      if (y1 === undefined || y2 === undefined) return;
      const tx = xL + 60 + idx * 75;
      const isAbsorption = y2 < y1;
      const col = isAbsorption ? "indigo" : "rose";
      lines.push({
        x1: tx,
        y1,
        x2: tx,
        y2,
        stroke: COLOR_MAP[col],
        strokeWidth: 2.2,
        arrow: col,
      });
      if (tr.label) {
        texts.push({
          x: tx + 8,
          y: (y1 + y2) / 2 + 4,
          text: tr.label,
          fill: COLOR_MAP[col],
          anchor: "start",
          bold: true,
          fontSize: 12,
        });
      }
    });

    return { width, height, viewBox: `0 0 ${width} ${height}`, paths, lines, circles, texts };
  }

  let cx = 280;
  let cy = 195;
  let slopeRad = 0;

  if (spec.scene === "inclined_plane") {
    slopeRad = (spec.angleDeg * Math.PI) / 180;
    const baseY = 286;
    const xLeft = 90;
    const xRight = 460;
    const run = xRight - xLeft;
    const rise = Math.min(185, run * Math.tan(slopeRad));
    const actualSlope = Math.atan2(rise, run);
    slopeRad = actualSlope;

    // Triangle plan incliné
    paths.push({
      d: `M ${xLeft} ${baseY} L ${xRight} ${baseY} L ${xRight} ${(baseY - rise).toFixed(1)} Z`,
      fill: "var(--surface-secondary, #cbd5e1)",
      fillOpacity: 0.35,
      stroke: "var(--ink-primary)",
      strokeWidth: 2,
    });
    // Arc angle alpha
    const arcR = 46;
    const ax = xLeft + arcR * Math.cos(actualSlope);
    const ay = baseY - arcR * Math.sin(actualSlope);
    paths.push({
      d: `M ${xLeft + arcR} ${baseY} A ${arcR} ${arcR} 0 0 0 ${ax.toFixed(1)} ${ay.toFixed(1)}`,
      fill: "none",
      stroke: "var(--accent-primary)",
      strokeWidth: 1.6,
    });
    texts.push({
      x: xLeft + 62,
      y: baseY - 12,
      text: `α = ${spec.angleDeg}°`,
      fill: "var(--accent-primary)",
      anchor: "start",
      bold: true,
      fontSize: 12.5,
    });

    // Solide centré sur la pente
    const midX = (xLeft + xRight) / 2;
    const midY = baseY - rise / 2;
    const bw = 54;
    const bh = 36;
    const nx = -Math.sin(actualSlope);
    const ny = -Math.cos(actualSlope);
    const tx = Math.cos(actualSlope);
    const ty = -Math.sin(actualSlope);
    cx = midX + nx * (bh / 2);
    cy = midY + ny * (bh / 2);

    const p1x = midX - tx * (bw / 2);
    const p1y = midY - ty * (bw / 2);
    const p2x = midX + tx * (bw / 2);
    const p2y = midY + ty * (bw / 2);
    const p3x = p2x + nx * bh;
    const p3y = p2y + ny * bh;
    const p4x = p1x + nx * bh;
    const p4y = p1y + ny * bh;

    paths.push({
      d: `M ${p1x.toFixed(1)} ${p1y.toFixed(1)} L ${p2x.toFixed(1)} ${p2y.toFixed(1)} L ${p3x.toFixed(1)} ${p3y.toFixed(1)} L ${p4x.toFixed(1)} ${p4y.toFixed(1)} Z`,
      fill: "var(--chroma-indigo, #6366f1)",
      fillOpacity: 0.14,
      stroke: "var(--ink-primary)",
      strokeWidth: 2,
    });
    texts.push({ x: cx, y: cy + 4, text: spec.bodyLabel, fill: "var(--ink-primary)", bold: true, fontSize: 13 });
  } else if (spec.scene === "flat" || spec.scene === "spring") {
    const groundY = 235;
    lines.push({ x1: 60, y1: groundY, x2: 500, y2: groundY, stroke: "var(--ink-primary)", strokeWidth: 2.2 });
    for (let hx = 70; hx <= 490; hx += 18) {
      lines.push({ x1: hx, y1: groundY, x2: hx - 8, y2: groundY + 10, stroke: "var(--ink-muted)", strokeWidth: 1.1 });
    }
    cx = spec.scene === "spring" ? 310 : 280;
    cy = groundY - 24;
    paths.push({
      d: `M ${cx - 30} ${groundY - 48} L ${cx + 30} ${groundY - 48} L ${cx + 30} ${groundY} L ${cx - 30} ${groundY} Z`,
      fill: "var(--chroma-indigo, #6366f1)",
      fillOpacity: 0.14,
      stroke: "var(--ink-primary)",
      strokeWidth: 2,
    });
    texts.push({ x: cx, y: cy + 4, text: spec.bodyLabel, fill: "var(--ink-primary)", bold: true, fontSize: 13 });

    if (spec.scene === "spring") {
      // Mur + ressort en zigzag
      lines.push({ x1: 90, y1: 140, x2: 90, y2: groundY, stroke: "var(--ink-primary)", strokeWidth: 3 });
      let d = `M 90 ${cy} L 115 ${cy}`;
      const coils = 8;
      const startX = 115;
      const endX = cx - 45;
      const step = (endX - startX) / coils;
      for (let i = 0; i < coils; i++) {
        const xMid1 = startX + i * step + step * 0.25;
        const xMid2 = startX + i * step + step * 0.75;
        d += ` L ${xMid1.toFixed(1)} ${cy - 12} L ${xMid2.toFixed(1)} ${cy + 12}`;
      }
      d += ` L ${endX} ${cy} L ${cx - 30} ${cy}`;
      paths.push({ d, fill: "none", stroke: "var(--ink-secondary)", strokeWidth: 2 });
    }
  } else if (spec.scene === "pendulum") {
    const ox = 280;
    const oy = 52;
    const L = 165;
    const rad = (spec.angleDeg * Math.PI) / 180;
    cx = ox + L * Math.sin(rad);
    cy = oy + L * Math.cos(rad);
    lines.push({ x1: ox - 60, y1: oy, x2: ox + 60, y2: oy, stroke: "var(--ink-primary)", strokeWidth: 3 });
    lines.push({ x1: ox, y1: oy, x2: ox, y2: oy + L + 20, stroke: "var(--ink-muted)", strokeWidth: 1.2, dashed: true });
    lines.push({ x1: ox, y1: oy, x2: cx, y2: cy, stroke: "var(--ink-primary)", strokeWidth: 2 });
    circles.push({ cx, cy, r: 16, fill: "var(--chroma-indigo, #6366f1)", stroke: "var(--ink-primary)", strokeWidth: 2 });
    texts.push({ x: cx, y: cy + 4, text: spec.bodyLabel, fill: "var(--surface-primary, #ffffff)", bold: true, fontSize: 12 });
    texts.push({ x: ox + 16, y: oy + 52, text: `θ = ${spec.angleDeg}°`, fill: "var(--accent-primary)", anchor: "start", bold: true, fontSize: 12 });
  } else if (spec.scene === "projectile") {
    const groundY = 280;
    const ox = 85;
    const rad = (spec.angleDeg * Math.PI) / 180;
    lines.push({ x1: 50, y1: groundY, x2: 510, y2: groundY, stroke: "var(--ink-primary)", strokeWidth: 2 });
    // Parabole
    const range = 360;
    const peak = Math.min(180, 90 + spec.angleDeg * 1.6);
    paths.push({
      d: `M ${ox} ${groundY} Q ${ox + range / 2} ${groundY - 2 * peak} ${ox + range} ${groundY}`,
      fill: "none",
      stroke: "var(--accent-primary)",
      strokeWidth: 2,
      dashed: true,
    });
    // Vecteur v0
    const vLen = 88;
    lines.push({
      x1: ox,
      y1: groundY,
      x2: ox + vLen * Math.cos(rad),
      y2: groundY - vLen * Math.sin(rad),
      stroke: COLOR_MAP.indigo,
      strokeWidth: 2.5,
      arrow: "indigo",
    });
    texts.push({
      x: ox + vLen * Math.cos(rad) + 10,
      y: groundY - vLen * Math.sin(rad) - 4,
      text: spec.v0Label || "v₀",
      fill: COLOR_MAP.indigo,
      anchor: "start",
      bold: true,
      fontSize: 13,
    });
    texts.push({ x: ox + 36, y: groundY - 8, text: `α = ${spec.angleDeg}°`, fill: "var(--ink-secondary)", anchor: "start", fontSize: 11.5 });
    circles.push({ cx: ox, cy: groundY, r: 5, fill: "var(--ink-primary)", stroke: "var(--ink-primary)" });
    cx = ox + range * 0.45;
    cy = groundY - peak * 0.98;
    circles.push({ cx, cy, r: 7, fill: "var(--chroma-indigo, #6366f1)", stroke: "var(--ink-primary)", strokeWidth: 1.5 });
  } else if (spec.scene === "pulley") {
    const px = 280;
    const py = 78;
    const pr = 26;
    lines.push({ x1: px - 50, y1: 30, x2: px + 50, y2: 30, stroke: "var(--ink-primary)", strokeWidth: 3 });
    lines.push({ x1: px, y1: 30, x2: px, y2: py, stroke: "var(--ink-secondary)", strokeWidth: 2 });
    circles.push({ cx: px, cy: py, r: pr, fill: "var(--surface-secondary, #e2e8f0)", stroke: "var(--ink-primary)", strokeWidth: 2 });
    const m1x = px - pr;
    const m1y = 190;
    const m2x = px + pr;
    const m2y = 225;
    lines.push({ x1: m1x, y1: py, x2: m1x, y2: m1y - 18, stroke: "var(--ink-primary)", strokeWidth: 1.8 });
    lines.push({ x1: m2x, y1: py, x2: m2x, y2: m2y - 18, stroke: "var(--ink-primary)", strokeWidth: 1.8 });
    paths.push({
      d: `M ${m1x - 20} ${m1y - 18} L ${m1x + 20} ${m1y - 18} L ${m1x + 20} ${m1y + 18} L ${m1x - 20} ${m1y + 18} Z`,
      fill: "var(--chroma-indigo, #6366f1)",
      fillOpacity: 0.16,
      stroke: "var(--ink-primary)",
      strokeWidth: 2,
    });
    paths.push({
      d: `M ${m2x - 22} ${m2y - 18} L ${m2x + 22} ${m2y - 18} L ${m2x + 22} ${m2y + 18} L ${m2x - 22} ${m2y + 18} Z`,
      fill: "var(--chroma-emerald, #10b981)",
      fillOpacity: 0.16,
      stroke: "var(--ink-primary)",
      strokeWidth: 2,
    });
    texts.push({ x: m1x, y: m1y + 4, text: spec.bodyLabel, fill: "var(--ink-primary)", bold: true, fontSize: 12.5 });
    texts.push({ x: m2x, y: m2y + 4, text: spec.mass2Label || "m₂", fill: "var(--ink-primary)", bold: true, fontSize: 12.5 });
    cx = m1x;
    cy = m1y;
  }

  // Repère (O, x, y) si demandé
  if (spec.showAxes && spec.scene !== "pulley") {
    const axO = { x: 64, y: 78 };
    const len = 36;
    const xAng = slopeRad;
    const yAng = slopeRad + Math.PI / 2;
    lines.push({
      x1: axO.x,
      y1: axO.y,
      x2: axO.x + len * Math.cos(xAng),
      y2: axO.y - len * Math.sin(xAng),
      stroke: "var(--ink-muted)",
      strokeWidth: 1.4,
      arrow: "muted",
    });
    lines.push({
      x1: axO.x,
      y1: axO.y,
      x2: axO.x + len * Math.cos(yAng),
      y2: axO.y - len * Math.sin(yAng),
      stroke: "var(--ink-muted)",
      strokeWidth: 1.4,
      arrow: "muted",
    });
    texts.push({
      x: axO.x + (len + 12) * Math.cos(xAng),
      y: axO.y - (len + 12) * Math.sin(xAng) + 4,
      text: "x",
      fill: "var(--ink-muted)",
      italic: true,
      fontSize: 12,
    });
    texts.push({
      x: axO.x + (len + 12) * Math.cos(yAng),
      y: axO.y - (len + 12) * Math.sin(yAng) + 4,
      text: "y",
      fill: "var(--ink-muted)",
      italic: true,
      fontSize: 12,
    });
  }

  // Vecteurs forces à partir du centre de gravité (cx, cy)
  const baseForceLen = 78;
  circles.push({ cx, cy, r: 3.2, fill: "var(--ink-primary)", stroke: "var(--ink-primary)" });
  for (const f of spec.forces) {
    const ang = resolveForceAngleRad(f, slopeRad);
    const len = baseForceLen * (f.magnitude ?? 1);
    const ex = cx + len * Math.cos(ang);
    const ey = cy - len * Math.sin(ang);
    const colKey = f.color ?? "rose";
    const stroke = COLOR_MAP[colKey];
    lines.push({
      x1: cx,
      y1: cy,
      x2: ex,
      y2: ey,
      stroke,
      strokeWidth: 2.5,
      arrow: colKey,
    });
    const lx = ex + 14 * Math.cos(ang);
    const ly = ey - 14 * Math.sin(ang) + 4;
    texts.push({ x: lx, y: ly, text: f.label, fill: stroke, bold: true, fontSize: 13 });

    if (f.decompose && slopeRad > 0.01) {
      // Décomposition orthogonale selon (x pente, y normale)
      const ux = Math.cos(slopeRad);
      const uy = -Math.sin(slopeRad);
      const nx = -Math.sin(slopeRad);
      const ny = -Math.cos(slopeRad);
      const vx = ex - cx;
      const vy = ey - cy;
      const projT = vx * ux + vy * uy;
      const projN = vx * nx + vy * ny;
      const txEnd = cx + projT * ux;
      const tyEnd = cy + projT * uy;
      const nxEnd = cx + projN * nx;
      const nyEnd = cy + projN * ny;
      lines.push(
        { x1: cx, y1: cy, x2: txEnd, y2: tyEnd, stroke, strokeWidth: 1.5, dashed: true },
        { x1: cx, y1: cy, x2: nxEnd, y2: nyEnd, stroke, strokeWidth: 1.5, dashed: true },
        { x1: ex, y1: ey, x2: txEnd, y2: tyEnd, stroke: "var(--ink-muted)", strokeWidth: 1, dashed: true },
        { x1: ex, y1: ey, x2: nxEnd, y2: nyEnd, stroke: "var(--ink-muted)", strokeWidth: 1, dashed: true },
      );
    }
  }

  return { width, height, viewBox: `0 0 ${width} ${height}`, paths, lines, circles, texts };
}
