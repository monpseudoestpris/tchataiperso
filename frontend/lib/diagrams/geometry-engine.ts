/**
 * Moteur déterministe pur TypeScript pour figures de géométrie plane euclidienne (`clair-geometry`).
 * - Échelle strictement orthonormée 1:1 (préserve 100 % les angles droits et la circularité).
 * - Résout séquentiellement les constructions géométriques exactes :
 *   midpoint, project, intersect_lines, rotate, on_circle, translate, circumcenter, centroid.
 * - Calcule les cercles (dont cercle circonscrit à 3 points), droites infinies clippées,
 *   demi-droites, carrés d'angle droit orientés, arcs d'angles saillants et codages d'égalité.
 */

const MAX_POINTS = 40;
const MAX_SEGMENTS = 48;
const MAX_CIRCLES = 12;

export interface Point2D {
  x: number;
  y: number;
}

export type PointConstruct =
  | { op: "midpoint"; of: [string, string] }
  | { op: "project"; point: string; on: [string, string] }
  | { op: "intersect_lines"; line1: [string, string]; line2: [string, string] }
  | { op: "rotate"; point: string; center: string; angleDeg: number }
  | { op: "on_circle"; center: string; radius: number; angleDeg: number }
  | { op: "translate"; point: string; dx: number; dy: number }
  | { op: "translate_vec"; point: string; vector: [string, string] }
  | { op: "circumcenter"; of: [string, string, string] }
  | { op: "centroid"; of: [string, string, string] };

export interface GeometryPointInput {
  id: string;
  label?: string;
  hidden: boolean;
  x?: number;
  y?: number;
  construct?: PointConstruct;
}

export interface GeometrySegmentInput {
  from: string;
  to: string;
  dashed: boolean;
  ticks: 0 | 1 | 2 | 3;
  label?: string;
  vector: boolean;
}

export interface GeometryLineInput {
  through: [string, string];
  dashed: boolean;
  label?: string;
}

export interface GeometryRayInput {
  from: string;
  through: string;
  dashed: boolean;
}

export interface GeometryPolygonInput {
  points: string[];
  fill: boolean;
  dashed: boolean;
}

export type GeometryCircleInput =
  | { kind: "center_radius"; center: string; radius: number; dashed: boolean; label?: string }
  | { kind: "center_through"; center: string; through: string; dashed: boolean; label?: string }
  | { kind: "diameter"; endpoints: [string, string]; dashed: boolean; label?: string }
  | { kind: "circumcircle"; points: [string, string, string]; dashed: boolean; label?: string };

export interface GeometryRightAngleInput {
  points: [string, string, string];
  size: number;
}

export interface GeometryAngleInput {
  points: [string, string, string];
  label?: string;
  arcs: 1 | 2;
  radius: number;
}

export interface GeometrySpec {
  title?: string;
  showGrid: boolean;
  showAxes: boolean;
  points: GeometryPointInput[];
  polygons: GeometryPolygonInput[];
  segments: GeometrySegmentInput[];
  lines: GeometryLineInput[];
  rays: GeometryRayInput[];
  circles: GeometryCircleInput[];
  rightAngles: GeometryRightAngleInput[];
  angles: GeometryAngleInput[];
}

export interface GeometryLayout {
  viewBox: string;
  width: number;
  height: number;
  scale: number;
  gridLines: Array<{ x1: number; y1: number; x2: number; y2: number; isAxis: boolean }>;
  polygons: Array<{ id: string; pointsStr: string; fill: boolean; dashed: boolean }>;
  circles: Array<{ id: string; cx: number; cy: number; r: number; dashed: boolean; label?: string; labelPos?: Point2D }>;
  lines: Array<{ id: string; x1: number; y1: number; x2: number; y2: number; dashed: boolean; label?: string; labelPos?: Point2D }>;
  segments: Array<{
    id: string;
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    dashed: boolean;
    vector: boolean;
    label?: string;
    labelPos?: Point2D;
    tickMarks: Array<{ x1: number; y1: number; x2: number; y2: number }>;
  }>;
  rightAngles: Array<{ id: string; path: string }>;
  angles: Array<{ id: string; paths: string[]; label?: string; labelPos?: Point2D }>;
  points: Array<{ id: string; x: number; y: number; label: string; labelPos: Point2D; hidden: boolean }>;
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function asStrPair(v: unknown): [string, string] | null {
  if (!Array.isArray(v) || v.length < 2) return null;
  const a = String(v[0] ?? "").trim();
  const b = String(v[1] ?? "").trim();
  return a && b ? [a, b] : null;
}

function asStrTriple(v: unknown): [string, string, string] | null {
  if (!Array.isArray(v) || v.length < 3) return null;
  const a = String(v[0] ?? "").trim();
  const b = String(v[1] ?? "").trim();
  const c = String(v[2] ?? "").trim();
  return a && b && c ? [a, b, c] : null;
}

function parseConstruct(raw: Record<string, unknown>): PointConstruct | undefined {
  const op = String(raw.op ?? raw.kind ?? "").trim().toLowerCase();
  if (!op) return undefined;
  if (op === "midpoint" || op === "milieu") {
    const pair = asStrPair(raw.of ?? raw.points ?? raw.segment);
    return pair ? { op: "midpoint", of: pair } : undefined;
  }
  if (op === "project" || op === "foot" || op === "projete") {
    const pt = String(raw.point ?? raw.from ?? "").trim();
    const on = asStrPair(raw.on ?? raw.onto ?? raw.line);
    return pt && on ? { op: "project", point: pt, on } : undefined;
  }
  if (op === "intersect_lines" || op === "intersection") {
    const l1 = asStrPair(raw.line1 ?? raw.l1);
    const l2 = asStrPair(raw.line2 ?? raw.l2);
    return l1 && l2 ? { op: "intersect_lines", line1: l1, line2: l2 } : undefined;
  }
  if (op === "rotate" || op === "rotation") {
    const pt = String(raw.point ?? "").trim();
    const center = String(raw.center ?? raw.around ?? "").trim();
    const angleDeg = Number(raw.angleDeg ?? raw.angle ?? 90);
    return pt && center && Number.isFinite(angleDeg)
      ? { op: "rotate", point: pt, center, angleDeg }
      : undefined;
  }
  if (op === "on_circle" || op === "circle_point") {
    const center = String(raw.center ?? "").trim();
    const radius = Number(raw.radius ?? raw.r ?? 1);
    const angleDeg = Number(raw.angleDeg ?? raw.angle ?? 0);
    return center && Number.isFinite(radius) && radius > 0 && Number.isFinite(angleDeg)
      ? { op: "on_circle", center, radius, angleDeg }
      : undefined;
  }
  if (op === "translate" || op === "translation") {
    const pt = String(raw.point ?? "").trim();
    const vec = asStrPair(raw.vector);
    if (pt && vec) return { op: "translate_vec", point: pt, vector: vec };
    const by = Array.isArray(raw.by) ? raw.by : [raw.dx ?? 0, raw.dy ?? 0];
    const dx = Number(by[0] ?? 0);
    const dy = Number(by[1] ?? 0);
    return pt && Number.isFinite(dx) && Number.isFinite(dy)
      ? { op: "translate", point: pt, dx, dy }
      : undefined;
  }
  if (op === "circumcenter" || op === "circonscrit") {
    const tri = asStrTriple(raw.of ?? raw.points);
    return tri ? { op: "circumcenter", of: tri } : undefined;
  }
  if (op === "centroid" || op === "barycentre" || op === "gravite") {
    const tri = asStrTriple(raw.of ?? raw.points);
    return tri ? { op: "centroid", of: tri } : undefined;
  }
  return undefined;
}

export function parseGeometrySpec(rawSource: string): GeometrySpec {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawSource);
  } catch {
    throw new Error("Bloc clair-geometry invalide (JSON attendu).");
  }
  if (!isObj(parsed)) {
    throw new Error("Le bloc clair-geometry doit être un objet JSON.");
  }

  const points: GeometryPointInput[] = [];
  const rawPts = parsed.points;
  if (Array.isArray(rawPts)) {
    for (const item of rawPts.slice(0, MAX_POINTS)) {
      if (!isObj(item)) continue;
      const id = String(item.id ?? item.name ?? "").trim();
      if (!id) continue;
      const x = typeof item.x === "number" && Number.isFinite(item.x) ? item.x : undefined;
      const y = typeof item.y === "number" && Number.isFinite(item.y) ? item.y : undefined;
      const constructRaw = isObj(item.construct) ? item.construct : item;
      const construct = x !== undefined && y !== undefined ? undefined : parseConstruct(constructRaw);
      if (x === undefined && y === undefined && !construct) continue;
      points.push({
        id,
        label: typeof item.label === "string" && item.label.trim() ? item.label.trim().slice(0, 20) : undefined,
        hidden: Boolean(item.hidden),
        x,
        y,
        construct,
      });
    }
  } else if (isObj(rawPts)) {
    for (const [id, val] of Object.entries(rawPts).slice(0, MAX_POINTS)) {
      const cleanId = id.trim();
      if (!cleanId) continue;
      if (Array.isArray(val) && val.length >= 2) {
        const x = Number(val[0]);
        const y = Number(val[1]);
        if (Number.isFinite(x) && Number.isFinite(y)) {
          points.push({ id: cleanId, hidden: false, x, y });
        }
      } else if (isObj(val)) {
        const x = typeof val.x === "number" && Number.isFinite(val.x) ? val.x : undefined;
        const y = typeof val.y === "number" && Number.isFinite(val.y) ? val.y : undefined;
        const construct = x === undefined || y === undefined ? parseConstruct(isObj(val.construct) ? val.construct : val) : undefined;
        if ((x !== undefined && y !== undefined) || construct) {
          points.push({
            id: cleanId,
            label: typeof val.label === "string" ? val.label.trim().slice(0, 20) : undefined,
            hidden: Boolean(val.hidden),
            x,
            y,
            construct,
          });
        }
      }
    }
  }

  if (points.length < 2) {
    throw new Error("Une figure géométrique nécessite au moins 2 points.");
  }

  const polygons: GeometryPolygonInput[] = [];
  if (Array.isArray(parsed.polygons)) {
    for (const item of parsed.polygons.slice(0, 16)) {
      if (Array.isArray(item)) {
        const pts = item.map((p) => String(p).trim()).filter(Boolean);
        if (pts.length >= 3) polygons.push({ points: pts, fill: true, dashed: false });
      } else if (isObj(item) && Array.isArray(item.points)) {
        const pts = item.points.map((p) => String(p).trim()).filter(Boolean);
        if (pts.length >= 3) {
          polygons.push({
            points: pts,
            fill: item.fill !== false && item.fill !== "none",
            dashed: Boolean(item.dashed),
          });
        }
      }
    }
  }

  const segments: GeometrySegmentInput[] = [];
  if (Array.isArray(parsed.segments)) {
    for (const item of parsed.segments.slice(0, MAX_SEGMENTS)) {
      if (Array.isArray(item)) {
        const pair = asStrPair(item);
        if (pair) {
          segments.push({ from: pair[0], to: pair[1], dashed: false, ticks: 0, vector: false });
        }
      } else if (isObj(item)) {
        const from = String(item.from ?? item.a ?? "").trim();
        const to = String(item.to ?? item.b ?? "").trim();
        if (!from || !to) continue;
        const rawTicks = Number(item.ticks ?? 0);
        const ticks: 0 | 1 | 2 | 3 =
          rawTicks === 3 ? 3 : rawTicks === 2 ? 2 : rawTicks === 1 ? 1 : 0;
        const lbl = typeof item.label === "string"
          ? item.label.trim()
          : typeof item.lengthLabel === "string"
            ? item.lengthLabel.trim()
            : "";
        segments.push({
          from,
          to,
          dashed: Boolean(item.dashed),
          ticks,
          label: lbl ? lbl.slice(0, 32) : undefined,
          vector: Boolean(item.vector),
        });
      }
    }
  }

  const lines: GeometryLineInput[] = [];
  if (Array.isArray(parsed.lines)) {
    for (const item of parsed.lines.slice(0, 16)) {
      const pair = Array.isArray(item)
        ? asStrPair(item)
        : isObj(item)
          ? asStrPair(item.through ?? item.points)
          : null;
      if (!pair) continue;
      lines.push({
        through: pair,
        dashed: isObj(item) ? Boolean(item.dashed) : false,
        label: isObj(item) && typeof item.label === "string" ? item.label.trim().slice(0, 24) : undefined,
      });
    }
  }

  const rays: GeometryRayInput[] = [];
  if (Array.isArray(parsed.rays)) {
    for (const item of parsed.rays.slice(0, 16)) {
      if (Array.isArray(item)) {
        const pair = asStrPair(item);
        if (pair) rays.push({ from: pair[0], through: pair[1], dashed: false });
      } else if (isObj(item)) {
        const from = String(item.from ?? "").trim();
        const through = String(item.through ?? item.to ?? "").trim();
        if (from && through) rays.push({ from, through, dashed: Boolean(item.dashed) });
      }
    }
  }

  const circles: GeometryCircleInput[] = [];
  if (Array.isArray(parsed.circles)) {
    for (const item of parsed.circles.slice(0, MAX_CIRCLES)) {
      if (!isObj(item)) continue;
      const dashed = Boolean(item.dashed);
      const label = typeof item.label === "string" && item.label.trim() ? item.label.trim().slice(0, 24) : undefined;
      const circum = asStrTriple(item.circumcircle);
      if (circum) {
        circles.push({ kind: "circumcircle", points: circum, dashed, label });
        continue;
      }
      const diam = asStrPair(item.diameter);
      if (diam) {
        circles.push({ kind: "diameter", endpoints: diam, dashed, label });
        continue;
      }
      const center = String(item.center ?? "").trim();
      const through = String(item.through ?? "").trim();
      if (center && through) {
        circles.push({ kind: "center_through", center, through, dashed, label });
        continue;
      }
      const radius = Number(item.radius ?? item.r);
      if (center && Number.isFinite(radius) && radius > 0) {
        circles.push({ kind: "center_radius", center, radius, dashed, label });
      }
    }
  }

  const rightAngles: GeometryRightAngleInput[] = [];
  if (Array.isArray(parsed.rightAngles)) {
    for (const item of parsed.rightAngles.slice(0, 24)) {
      const triple = Array.isArray(item)
        ? asStrTriple(item)
        : isObj(item)
          ? asStrTriple(item.points)
          : null;
      if (!triple) continue;
      const size = isObj(item) && typeof item.size === "number" && Number.isFinite(item.size)
        ? Math.max(8, Math.min(22, item.size))
        : 13;
      rightAngles.push({ points: triple, size });
    }
  }

  const angles: GeometryAngleInput[] = [];
  if (Array.isArray(parsed.angles)) {
    for (const item of parsed.angles.slice(0, 24)) {
      if (!isObj(item)) continue;
      const triple = asStrTriple(item.points);
      if (!triple) continue;
      const arcs: 1 | 2 = item.arcs === 2 ? 2 : 1;
      const radius = typeof item.radius === "number" && Number.isFinite(item.radius)
        ? Math.max(14, Math.min(48, item.radius))
        : 24;
      angles.push({
        points: triple,
        label: typeof item.label === "string" && item.label.trim() ? item.label.trim().slice(0, 24) : undefined,
        arcs,
        radius,
      });
    }
  }

  return {
    title: typeof parsed.title === "string" && parsed.title.trim() ? parsed.title.trim().slice(0, 140) : undefined,
    showGrid: Boolean(parsed.showGrid),
    showAxes: Boolean(parsed.showAxes),
    points,
    polygons,
    segments,
    lines,
    rays,
    circles,
    rightAngles,
    angles,
  };
}

function computeCircumcenterWorld(a: Point2D, b: Point2D, c: Point2D): { center: Point2D; radius: number } {
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
  if (Math.abs(d) < 1e-9) {
    throw new Error("Les 3 points du cercle circonscrit sont colinéaires.");
  }
  const a2 = a.x * a.x + a.y * a.y;
  const b2 = b.x * b.x + b.y * b.y;
  const c2 = c.x * c.x + c.y * c.y;
  const ux = (a2 * (b.y - c.y) + b2 * (c.y - a.y) + c2 * (a.y - b.y)) / d;
  const uy = (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / d;
  const center = { x: ux, y: uy };
  return { center, radius: Math.hypot(a.x - ux, a.y - uy) };
}

function resolveWorldPoints(spec: GeometrySpec): Map<string, Point2D> {
  const resolved = new Map<string, Point2D>();
  const getPt = (id: string): Point2D => {
    const p = resolved.get(id);
    if (!p) throw new Error(`Point géométrique introuvable ou non encore défini: "${id}".`);
    return p;
  };

  for (const pt of spec.points) {
    if (pt.x !== undefined && pt.y !== undefined) {
      resolved.set(pt.id, { x: pt.x, y: pt.y });
      continue;
    }
    const c = pt.construct;
    if (!c) continue;
    switch (c.op) {
      case "midpoint": {
        const a = getPt(c.of[0]);
        const b = getPt(c.of[1]);
        resolved.set(pt.id, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
        break;
      }
      case "project": {
        const p = getPt(c.point);
        const a = getPt(c.on[0]);
        const b = getPt(c.on[1]);
        const abx = b.x - a.x;
        const aby = b.y - a.y;
        const len2 = abx * abx + aby * aby;
        if (len2 < 1e-12) throw new Error("Droite de projection dégénérée.");
        const t = ((p.x - a.x) * abx + (p.y - a.y) * aby) / len2;
        resolved.set(pt.id, { x: a.x + t * abx, y: a.y + t * aby });
        break;
      }
      case "intersect_lines": {
        const a = getPt(c.line1[0]);
        const b = getPt(c.line1[1]);
        const p = getPt(c.line2[0]);
        const q = getPt(c.line2[1]);
        const denom = (a.x - b.x) * (p.y - q.y) - (a.y - b.y) * (p.x - q.x);
        if (Math.abs(denom) < 1e-9) {
          throw new Error("Droites parallèles : aucune intersection unique.");
        }
        const det1 = a.x * b.y - a.y * b.x;
        const det2 = p.x * q.y - p.y * q.x;
        const ix = (det1 * (p.x - q.x) - (a.x - b.x) * det2) / denom;
        const iy = (det1 * (p.y - q.y) - (a.y - b.y) * det2) / denom;
        resolved.set(pt.id, { x: ix, y: iy });
        break;
      }
      case "rotate": {
        const p = getPt(c.point);
        const o = getPt(c.center);
        const rad = (c.angleDeg * Math.PI) / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        const dx = p.x - o.x;
        const dy = p.y - o.y;
        resolved.set(pt.id, { x: o.x + dx * cos - dy * sin, y: o.y + dx * sin + dy * cos });
        break;
      }
      case "on_circle": {
        const o = getPt(c.center);
        const rad = (c.angleDeg * Math.PI) / 180;
        resolved.set(pt.id, { x: o.x + c.radius * Math.cos(rad), y: o.y + c.radius * Math.sin(rad) });
        break;
      }
      case "translate": {
        const p = getPt(c.point);
        resolved.set(pt.id, { x: p.x + c.dx, y: p.y + c.dy });
        break;
      }
      case "translate_vec": {
        const p = getPt(c.point);
        const u = getPt(c.vector[0]);
        const v = getPt(c.vector[1]);
        resolved.set(pt.id, { x: p.x + (v.x - u.x), y: p.y + (v.y - u.y) });
        break;
      }
      case "circumcenter": {
        const cc = computeCircumcenterWorld(getPt(c.of[0]), getPt(c.of[1]), getPt(c.of[2]));
        resolved.set(pt.id, cc.center);
        break;
      }
      case "centroid": {
        const a = getPt(c.of[0]);
        const b = getPt(c.of[1]);
        const d = getPt(c.of[2]);
        resolved.set(pt.id, { x: (a.x + b.x + d.x) / 3, y: (a.y + b.y + d.y) / 3 });
        break;
      }
    }
  }
  return resolved;
}

function clipInfiniteLineToBox(
  p1: Point2D,
  p2: Point2D,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  rayOnly: boolean,
): { x1: number; y1: number; x2: number; y2: number } | null {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  if (Math.hypot(dx, dy) < 1e-6) return null;

  let tMin = rayOnly ? 0 : -1e6;
  let tMax = 1e6;

  const updateBounds = (p: number, q: number): boolean => {
    if (Math.abs(p) < 1e-12) return q >= 0;
    const r = q / p;
    if (p < 0) {
      if (r > tMax) return false;
      if (r > tMin) tMin = r;
    } else {
      if (r < tMin) return false;
      if (r < tMax) tMax = r;
    }
    return true;
  };

  if (
    !updateBounds(-dx, p1.x - minX) ||
    !updateBounds(dx, maxX - p1.x) ||
    !updateBounds(-dy, p1.y - minY) ||
    !updateBounds(dy, maxY - p1.y)
  ) {
    return null;
  }

  return {
    x1: p1.x + tMin * dx,
    y1: p1.y + tMin * dy,
    x2: p1.x + tMax * dx,
    y2: p1.y + tMax * dy,
  };
}

export function computeGeometryLayout(spec: GeometrySpec, targetMaxSide = 540): GeometryLayout {
  const worldPts = resolveWorldPoints(spec);
  const getWorld = (id: string): Point2D => {
    const p = worldPts.get(id);
    if (!p) throw new Error(`Point géométrique introuvable: "${id}".`);
    return p;
  };

  // Résout les cercles en coordonnées monde pour inclure leurs bornes dans la vue
  const worldCircles = spec.circles.map((c, idx) => {
    if (c.kind === "circumcircle") {
      const cc = computeCircumcenterWorld(getWorld(c.points[0]), getWorld(c.points[1]), getWorld(c.points[2]));
      return { id: `c-${idx}`, center: cc.center, radius: cc.radius, dashed: c.dashed, label: c.label };
    }
    if (c.kind === "diameter") {
      const a = getWorld(c.endpoints[0]);
      const b = getWorld(c.endpoints[1]);
      return {
        id: `c-${idx}`,
        center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
        radius: Math.hypot(b.x - a.x, b.y - a.y) / 2,
        dashed: c.dashed,
        label: c.label,
      };
    }
    if (c.kind === "center_through") {
      const o = getWorld(c.center);
      const p = getWorld(c.through);
      return {
        id: `c-${idx}`,
        center: o,
        radius: Math.hypot(p.x - o.x, p.y - o.y),
        dashed: c.dashed,
        label: c.label,
      };
    }
    return {
      id: `c-${idx}`,
      center: getWorld(c.center),
      radius: c.radius,
      dashed: c.dashed,
      label: c.label,
    };
  });

  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const pt of worldPts.values()) {
    minX = Math.min(minX, pt.x);
    maxX = Math.max(maxX, pt.x);
    minY = Math.min(minY, pt.y);
    maxY = Math.max(maxY, pt.y);
  }
  for (const c of worldCircles) {
    minX = Math.min(minX, c.center.x - c.radius);
    maxX = Math.max(maxX, c.center.x + c.radius);
    minY = Math.min(minY, c.center.y - c.radius);
    maxY = Math.max(maxY, c.center.y + c.radius);
  }

  let spanX = maxX - minX;
  let spanY = maxY - minY;
  if (spanX < 1e-6) {
    minX -= 2;
    maxX += 2;
    spanX = 4;
  }
  if (spanY < 1e-6) {
    minY -= 2;
    maxY += 2;
    spanY = 4;
  }

  // Échelle UNIQUE 1:1 strictement orthonormée (X et Y utilisent exactement `scale`)
  const pad = 48;
  const usable = targetMaxSide - pad * 2;
  const scale = usable / Math.max(spanX, spanY);
  const width = Math.max(260, Math.round(spanX * scale + pad * 2));
  const height = Math.max(220, Math.round(spanY * scale + pad * 2));

  const toPx = (w: Point2D): Point2D => ({
    x: pad + (w.x - minX) * scale,
    y: pad + (maxY - w.y) * scale,
  });

  const pxMap = new Map<string, Point2D>();
  for (const [id, w] of worldPts.entries()) {
    pxMap.set(id, toPx(w));
  }
  const getPx = (id: string): Point2D => {
    const p = pxMap.get(id);
    if (!p) throw new Error(`Point géométrique introuvable: "${id}".`);
    return p;
  };

  // Grille/axes optionnels
  const gridLines: GeometryLayout["gridLines"] = [];
  if (spec.showGrid || spec.showAxes) {
    const x0 = Math.floor(minX);
    const x1 = Math.ceil(maxX);
    const y0 = Math.floor(minY);
    const y1 = Math.ceil(maxY);
    if (spec.showGrid && x1 - x0 <= 24 && y1 - y0 <= 24) {
      for (let gx = x0; gx <= x1; gx += 1) {
        const px = pad + (gx - minX) * scale;
        gridLines.push({ x1: px, y1: 10, x2: px, y2: height - 10, isAxis: gx === 0 && spec.showAxes });
      }
      for (let gy = y0; gy <= y1; gy += 1) {
        const py = pad + (maxY - gy) * scale;
        gridLines.push({ x1: 10, y1: py, x2: width - 10, y2: py, isAxis: gy === 0 && spec.showAxes });
      }
    } else if (spec.showAxes) {
      if (minX <= 0 && maxX >= 0) {
        const px = pad + (0 - minX) * scale;
        gridLines.push({ x1: px, y1: 10, x2: px, y2: height - 10, isAxis: true });
      }
      if (minY <= 0 && maxY >= 0) {
        const py = pad + (maxY - 0) * scale;
        gridLines.push({ x1: 10, y1: py, x2: width - 10, y2: py, isAxis: true });
      }
    }
  }

  const incidentVectors = new Map<string, Point2D[]>();
  for (const pt of spec.points) incidentVectors.set(pt.id, []);
  const addIncident = (fromId: string, toId: string) => {
    const a = pxMap.get(fromId);
    const b = pxMap.get(toId);
    if (!a || !b) return;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) return;
    incidentVectors.get(fromId)?.push({ x: dx / len, y: dy / len });
    incidentVectors.get(toId)?.push({ x: -dx / len, y: -dy / len });
  };

  // Polygones + arêtes implicites pour le placement des étiquettes de sommets
  const polygons = spec.polygons.map((poly, idx) => {
    const pts = poly.points.map(getPx);
    for (let i = 0; i < poly.points.length; i += 1) {
      addIncident(poly.points[i]!, poly.points[(i + 1) % poly.points.length]!);
    }
    return {
      id: `poly-${idx}`,
      pointsStr: pts.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(" "),
      fill: poly.fill,
      dashed: poly.dashed,
    };
  });

  const segments = spec.segments.map((seg, idx) => {
    const p1 = getPx(seg.from);
    const p2 = getPx(seg.to);
    addIncident(seg.from, seg.to);
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const len = Math.max(1, Math.hypot(dx, dy));
    const ux = dx / len;
    const uy = dy / len;
    let nx = -uy;
    let ny = ux;
    if (ny > 0.2) {
      nx = -nx;
      ny = -ny;
    }

    const mid = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
    const tickMarks: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
    if (seg.ticks > 0) {
      const spacing = 4.5;
      const tickHalf = 5.5;
      for (let t = 0; t < seg.ticks; t += 1) {
        const shift = (t - (seg.ticks - 1) / 2) * spacing;
        const cx = mid.x + ux * shift;
        const cy = mid.y + uy * shift;
        tickMarks.push({
          x1: cx - nx * tickHalf,
          y1: cy - ny * tickHalf,
          x2: cx + nx * tickHalf,
          y2: cy + ny * tickHalf,
        });
      }
    }

    return {
      id: `seg-${idx}`,
      x1: p1.x,
      y1: p1.y,
      x2: p2.x,
      y2: p2.y,
      dashed: seg.dashed,
      vector: seg.vector,
      label: seg.label,
      labelPos: seg.label ? { x: mid.x + nx * 14, y: mid.y + ny * 14 } : undefined,
      tickMarks,
    };
  });

  const lines: GeometryLayout["lines"] = [];
  spec.lines.forEach((line, idx) => {
    const p1 = getPx(line.through[0]);
    const p2 = getPx(line.through[1]);
    const clipped = clipInfiniteLineToBox(p1, p2, 12, width - 12, 12, height - 12, false);
    if (clipped) {
      lines.push({
        id: `ln-${idx}`,
        ...clipped,
        dashed: line.dashed,
        label: line.label,
        labelPos: line.label ? { x: clipped.x2 - 14, y: clipped.y2 - 10 } : undefined,
      });
    }
  });
  spec.rays.forEach((ray, idx) => {
    const p1 = getPx(ray.from);
    const p2 = getPx(ray.through);
    const clipped = clipInfiniteLineToBox(p1, p2, 12, width - 12, 12, height - 12, true);
    if (clipped) {
      lines.push({ id: `ray-${idx}`, ...clipped, dashed: ray.dashed });
    }
  });

  const circles = worldCircles.map((c) => {
    const centerPx = toPx(c.center);
    const rPx = c.radius * scale;
    return {
      id: c.id,
      cx: centerPx.x,
      cy: centerPx.y,
      r: rPx,
      dashed: c.dashed,
      label: c.label,
      labelPos: c.label ? { x: centerPx.x + rPx * 0.72 + 6, y: centerPx.y - rPx * 0.72 - 6 } : undefined,
    };
  });

  const rightAngles = spec.rightAngles.map((ra, idx) => {
    const a = getPx(ra.points[0]);
    const v = getPx(ra.points[1]);
    const b = getPx(ra.points[2]);
    const uLen = Math.max(1e-6, Math.hypot(a.x - v.x, a.y - v.y));
    const wLen = Math.max(1e-6, Math.hypot(b.x - v.x, b.y - v.y));
    const ux = (a.x - v.x) / uLen;
    const uy = (a.y - v.y) / uLen;
    const wx = (b.x - v.x) / wLen;
    const wy = (b.y - v.y) / wLen;
    const s = ra.size;
    const pA = { x: v.x + ux * s, y: v.y + uy * s };
    const pCorner = { x: v.x + (ux + wx) * s, y: v.y + (uy + wy) * s };
    const pB = { x: v.x + wx * s, y: v.y + wy * s };
    return {
      id: `ra-${idx}`,
      path: `M ${pA.x.toFixed(2)} ${pA.y.toFixed(2)} L ${pCorner.x.toFixed(2)} ${pCorner.y.toFixed(2)} L ${pB.x.toFixed(2)} ${pB.y.toFixed(2)}`,
    };
  });

  const angles = spec.angles.map((ang, idx) => {
    const a = getPx(ang.points[0]);
    const v = getPx(ang.points[1]);
    const b = getPx(ang.points[2]);
    const theta1 = Math.atan2(a.y - v.y, a.x - v.x);
    const theta2 = Math.atan2(b.y - v.y, b.x - v.x);
    // Choisit l'angle saillant [-pi, pi]
    let delta = theta2 - theta1;
    while (delta > Math.PI) delta -= 2 * Math.PI;
    while (delta < -Math.PI) delta += 2 * Math.PI;
    const sweepFlag = delta >= 0 ? 1 : 0;

    const paths: string[] = [];
    const radii = ang.arcs === 2 ? [ang.radius - 3.5, ang.radius + 1.5] : [ang.radius];
    for (const r of radii) {
      const sx = v.x + r * Math.cos(theta1);
      const sy = v.y + r * Math.sin(theta1);
      const ex = v.x + r * Math.cos(theta2);
      const ey = v.y + r * Math.sin(theta2);
      paths.push(
        `M ${sx.toFixed(2)} ${sy.toFixed(2)} A ${r.toFixed(2)} ${r.toFixed(2)} 0 0 ${sweepFlag} ${ex.toFixed(2)} ${ey.toFixed(2)}`,
      );
    }

    const midTheta = theta1 + delta / 2;
    const labelDist = ang.radius + 15;
    const labelPos = ang.label
      ? { x: v.x + labelDist * Math.cos(midTheta), y: v.y + labelDist * Math.sin(midTheta) }
      : undefined;

    return { id: `ang-${idx}`, paths, label: ang.label, labelPos };
  });

  const points = spec.points.map((pt) => {
    const pos = getPx(pt.id);
    const vecs = incidentVectors.get(pt.id) ?? [];
    let sx = 0;
    let sy = 0;
    for (const v of vecs) {
      sx += v.x;
      sy += v.y;
    }
    let outX = 0.7;
    let outY = -0.7;
    const sLen = Math.hypot(sx, sy);
    if (sLen > 0.08) {
      outX = -sx / sLen;
      outY = -sy / sLen;
    }
    return {
      id: pt.id,
      x: pos.x,
      y: pos.y,
      label: pt.label ?? pt.id,
      labelPos: { x: pos.x + outX * 16, y: pos.y + outY * 16 },
      hidden: pt.hidden,
    };
  });

  return {
    viewBox: `0 0 ${width} ${height}`,
    width,
    height,
    scale,
    gridLines,
    polygons,
    circles,
    lines,
    segments,
    rightAngles,
    angles,
    points,
  };
}
