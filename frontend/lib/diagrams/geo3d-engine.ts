/**
 * Moteur déterministe de géométrie 3D interactive en SVG pur (0 dépendance).
 * Supporte solides usuels (cube, pavé, pyramide, tétraèdre, cylindre, cône, sphère),
 * repère (O; i, j, k), points/segments/vecteurs 3D, sections planes et rotation libre.
 */

export interface Geo3dPointSpec {
  id: string;
  label: string;
  x: number;
  y: number;
  z: number;
}

export interface Geo3dSegmentSpec {
  from: string;
  to: string;
  dashed?: boolean;
  label?: string;
  color?: "primary" | "accent" | "secondary";
}

export interface Geo3dVectorSpec {
  from: string;
  to: string;
  label?: string;
  color?: "accent" | "positive" | "negative";
}

export interface Geo3dFaceSpec {
  points: string[];
  fill?: "indigo" | "emerald" | "amber" | "rose";
  opacity?: number;
}

export interface Geo3dSpec {
  title?: string;
  solid?: "cube" | "box" | "pyramid" | "tetrahedron" | "cylinder" | "cone" | "sphere";
  dimensions?: [number, number, number];
  axes: boolean;
  yawDeg: number;
  pitchDeg: number;
  points: Geo3dPointSpec[];
  segments: Geo3dSegmentSpec[];
  vectors: Geo3dVectorSpec[];
  faces: Geo3dFaceSpec[];
}

export interface ProjectedPoint {
  id: string;
  label: string;
  x: number;
  y: number;
  depth: number;
}

export interface ProjectedFace {
  pointsStr: string;
  depth: number;
  fill: "indigo" | "emerald" | "amber" | "rose";
  opacity: number;
}

export interface ProjectedEdge {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  dashed: boolean;
  label?: string;
  color: "primary" | "accent" | "secondary";
  depth: number;
}

export interface ProjectedVector {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  label?: string;
  color: "accent" | "positive" | "negative";
}

export interface Geo3dLayout {
  width: number;
  height: number;
  viewBox: string;
  axesEdges: Array<{ x1: number; y1: number; x2: number; y2: number; label: string }>;
  faces: ProjectedFace[];
  edges: ProjectedEdge[];
  vectors: ProjectedVector[];
  points: ProjectedPoint[];
  ellipses: Array<{ cx: number; cy: number; rx: number; ry: number; dashed: boolean }>;
}

function cleanStr(raw: unknown, maxLen = 40): string {
  if (raw === null || raw === undefined) return "";
  return String(raw).trim().slice(0, maxLen);
}

function num(raw: unknown, fallback = 0): number {
  return typeof raw === "number" && Number.isFinite(raw) ? raw : fallback;
}

function addSolidPreset(
  solid: NonNullable<Geo3dSpec["solid"]>,
  dims: [number, number, number],
  points: Map<string, Geo3dPointSpec>,
  segments: Geo3dSegmentSpec[],
  faces: Geo3dFaceSpec[],
) {
  const [a, b, c] = dims;
  const addPt = (id: string, x: number, y: number, z: number) => {
    if (!points.has(id)) points.set(id, { id, label: id, x, y, z });
  };
  const addEdge = (from: string, to: string, dashed = false) => {
    segments.push({ from, to, dashed, color: "primary" });
  };

  if (solid === "cube" || solid === "box") {
    const dx = a;
    const dy = solid === "cube" ? a : b;
    const dz = solid === "cube" ? a : c;
    addPt("A", 0, 0, 0);
    addPt("B", dx, 0, 0);
    addPt("C", dx, dy, 0);
    addPt("D", 0, dy, 0);
    addPt("E", 0, 0, dz);
    addPt("F", dx, 0, dz);
    addPt("G", dx, dy, dz);
    addPt("H", 0, dy, dz);
    const boxEdges: Array<[string, string]> = [
      ["A", "B"], ["B", "C"], ["C", "D"], ["D", "A"],
      ["E", "F"], ["F", "G"], ["G", "H"], ["H", "E"],
      ["A", "E"], ["B", "F"], ["C", "G"], ["D", "H"],
    ];
    boxEdges.forEach(([u, v]) => addEdge(u, v));
    faces.push(
      { points: ["A", "B", "C", "D"], fill: "indigo", opacity: 0.06 },
      { points: ["E", "F", "G", "H"], fill: "indigo", opacity: 0.08 },
    );
  } else if (solid === "pyramid") {
    addPt("A", -a / 2, -b / 2, 0);
    addPt("B", a / 2, -b / 2, 0);
    addPt("C", a / 2, b / 2, 0);
    addPt("D", -a / 2, b / 2, 0);
    addPt("S", 0, 0, c);
    addPt("O", 0, 0, 0);
    [
      ["A", "B"], ["B", "C"], ["C", "D"], ["D", "A"],
      ["S", "A"], ["S", "B"], ["S", "C"], ["S", "D"],
    ].forEach(([u, v]) => addEdge(u, v));
    addEdge("S", "O", true);
    faces.push({ points: ["A", "B", "C", "D"], fill: "indigo", opacity: 0.08 });
  } else if (solid === "tetrahedron") {
    addPt("A", 0, 0, 0);
    addPt("B", a, 0, 0);
    addPt("C", a / 2, (a * Math.sqrt(3)) / 2, 0);
    addPt("S", a / 2, (a * Math.sqrt(3)) / 6, c);
    [
      ["A", "B"], ["B", "C"], ["C", "A"],
      ["S", "A"], ["S", "B"], ["S", "C"],
    ].forEach(([u, v]) => addEdge(u, v));
    faces.push({ points: ["A", "B", "C"], fill: "indigo", opacity: 0.08 });
  } else if (solid === "cylinder" || solid === "cone") {
    const r = a / 2;
    const h = c;
    const steps = 16;
    addPt("O", 0, 0, 0);
    if (solid === "cylinder") {
      addPt("O'", 0, 0, h);
      addEdge("O", "O'", true);
    } else {
      addPt("S", 0, 0, h);
      addEdge("O", "S", true);
    }
    for (let i = 0; i < steps; i++) {
      const ang = (2 * Math.PI * i) / steps;
      const idB = `_b${i}`;
      points.set(idB, { id: idB, label: "", x: r * Math.cos(ang), y: r * Math.sin(ang), z: 0 });
      if (solid === "cylinder") {
        const idT = `_t${i}`;
        points.set(idT, { id: idT, label: "", x: r * Math.cos(ang), y: r * Math.sin(ang), z: h });
      }
    }
    for (let i = 0; i < steps; i++) {
      const nxt = (i + 1) % steps;
      addEdge(`_b${i}`, `_b${nxt}`, i < steps / 2);
      if (solid === "cylinder") {
        addEdge(`_t${i}`, `_t${nxt}`, false);
      }
    }
    if (solid === "cylinder") {
      addEdge("_b0", "_t0", false);
      addEdge(`_b${steps / 2}`, `_t${steps / 2}`, false);
    } else {
      addEdge("_b0", "S", false);
      addEdge(`_b${steps / 2}`, "S", false);
    }
  } else if (solid === "sphere") {
    const r = a / 2;
    addPt("O", 0, 0, 0);
    const steps = 20;
    for (let i = 0; i < steps; i++) {
      const ang = (2 * Math.PI * i) / steps;
      points.set(`_eq${i}`, { id: `_eq${i}`, label: "", x: r * Math.cos(ang), y: r * Math.sin(ang), z: 0 });
      points.set(`_mr${i}`, { id: `_mr${i}`, label: "", x: r * Math.cos(ang), y: 0, z: r * Math.sin(ang) });
    }
    for (let i = 0; i < steps; i++) {
      const nxt = (i + 1) % steps;
      addEdge(`_eq${i}`, `_eq${nxt}`, i < steps / 2);
      addEdge(`_mr${i}`, `_mr${nxt}`, false);
    }
  }
}

export function parseGeo3dSpec(source: string): Geo3dSpec {
  let raw: unknown;
  try {
    raw = JSON.parse(source.trim());
  } catch {
    throw new Error("JSON invalide pour le bloc clair-geo3d.");
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Le bloc clair-geo3d doit contenir un objet JSON.");
  }
  const obj = raw as Record<string, unknown>;
  const title = cleanStr(obj.title, 90) || undefined;
  const rawSolid = cleanStr(obj.solid, 20).toLowerCase();
  const solid = (
    ["cube", "box", "pyramid", "tetrahedron", "cylinder", "cone", "sphere"].includes(rawSolid)
      ? rawSolid
      : undefined
  ) as Geo3dSpec["solid"];

  const rawDims = Array.isArray(obj.dimensions) ? obj.dimensions : [4, 4, 4];
  const dimensions: [number, number, number] = [
    Math.max(0.5, num(rawDims[0], 4)),
    Math.max(0.5, num(rawDims[1], num(rawDims[0], 4))),
    Math.max(0.5, num(rawDims[2], num(rawDims[0], 4))),
  ];

  const pointMap = new Map<string, Geo3dPointSpec>();
  const segments: Geo3dSegmentSpec[] = [];
  const faces: Geo3dFaceSpec[] = [];

  if (solid) {
    addSolidPreset(solid, dimensions, pointMap, segments, faces);
  }

  const ptsRaw = Array.isArray(obj.points) ? obj.points : [];
  for (const item of ptsRaw.slice(0, 48)) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const id = cleanStr(rec.id || rec.label, 20);
    if (!id) continue;
    pointMap.set(id, {
      id,
      label: cleanStr(rec.label ?? rec.id, 20),
      x: num(rec.x, 0),
      y: num(rec.y, 0),
      z: num(rec.z, 0),
    });
  }

  const segsRaw = Array.isArray(obj.segments) ? obj.segments : [];
  for (const item of segsRaw.slice(0, 80)) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const from = cleanStr(rec.from, 20);
    const to = cleanStr(rec.to, 20);
    if (!from || !to) continue;
    const rawCol = cleanStr(rec.color, 16);
    const color: Geo3dSegmentSpec["color"] =
      rawCol === "accent" || rawCol === "secondary" ? rawCol : "primary";
    segments.push({
      from,
      to,
      dashed: rec.dashed !== undefined ? Boolean(rec.dashed) : undefined,
      label: cleanStr(rec.label, 24) || undefined,
      color,
    });
  }

  const vecsRaw = Array.isArray(obj.vectors) ? obj.vectors : [];
  const vectors: Geo3dVectorSpec[] = [];
  for (const item of vecsRaw.slice(0, 20)) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const from = cleanStr(rec.from, 20);
    const to = cleanStr(rec.to, 20);
    if (!from || !to) continue;
    const rawCol = cleanStr(rec.color, 16);
    const color: Geo3dVectorSpec["color"] =
      rawCol === "positive" || rawCol === "negative" ? rawCol : "accent";
    vectors.push({ from, to, label: cleanStr(rec.label, 24) || undefined, color });
  }

  const facesRaw = Array.isArray(obj.faces) ? obj.faces : Array.isArray(obj.sections) ? obj.sections : [];
  for (const item of facesRaw.slice(0, 20)) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const pts = Array.isArray(rec.points) ? rec.points.map((p) => cleanStr(p, 20)).filter(Boolean) : [];
    if (pts.length < 3) continue;
    const rawFill = cleanStr(rec.fill, 16);
    const fill: Geo3dFaceSpec["fill"] =
      rawFill === "emerald" || rawFill === "amber" || rawFill === "rose" ? rawFill : "indigo";
    faces.push({
      points: pts,
      fill,
      opacity: typeof rec.opacity === "number" ? Math.max(0.05, Math.min(0.45, rec.opacity)) : 0.2,
    });
  }

  const points = Array.from(pointMap.values());
  if (points.length === 0) {
    throw new Error("Le bloc clair-geo3d nécessite un `solid` ou au moins un point dans `points`.");
  }

  return {
    title,
    solid,
    dimensions,
    axes: obj.axes !== undefined ? Boolean(obj.axes) : true,
    yawDeg: num(obj.yawDeg, 38),
    pitchDeg: num(obj.pitchDeg, 24),
    points,
    segments,
    vectors,
    faces,
  };
}

export function computeGeo3dLayout(
  spec: Geo3dSpec,
  yawDegOverride?: number,
  pitchDegOverride?: number,
): Geo3dLayout {
  const width = 540;
  const height = 360;
  const yaw = ((yawDegOverride ?? spec.yawDeg) * Math.PI) / 180;
  const pitch = ((pitchDegOverride ?? spec.pitchDeg) * Math.PI) / 180;

  // Centre du nuage de points pour une rotation naturelle
  const xs = spec.points.map((p) => p.x);
  const ys = spec.points.map((p) => p.y);
  const zs = spec.points.map((p) => p.z);
  const cx3 = (Math.min(...xs) + Math.max(...xs)) / 2;
  const cy3 = (Math.min(...ys) + Math.max(...ys)) / 2;
  const cz3 = (Math.min(...zs) + Math.max(...zs)) / 2;

  const span = Math.max(
    1,
    Math.hypot(
      Math.max(...xs) - Math.min(...xs),
      Math.max(...ys) - Math.min(...ys),
      Math.max(...zs) - Math.min(...zs),
    ),
  );
  const scale = 200 / span;

  const projectRaw = (x: number, y: number, z: number) => {
    const rx = x - cx3;
    const ry = y - cy3;
    const rz = z - cz3;
    // Rotation autour de Z (yaw), puis inclinaison pitch
    const x1 = rx * Math.cos(yaw) - ry * Math.sin(yaw);
    const y1 = rx * Math.sin(yaw) + ry * Math.cos(yaw);
    const z1 = rz;

    const screenX = width / 2 + x1 * scale;
    const screenY = height / 2 - (z1 * Math.cos(pitch) - y1 * Math.sin(pitch)) * scale;
    const depth = y1 * Math.cos(pitch) + z1 * Math.sin(pitch);
    return { x: screenX, y: screenY, depth };
  };

  const projMap = new Map<string, ProjectedPoint>();
  for (const pt of spec.points) {
    const p = projectRaw(pt.x, pt.y, pt.z);
    projMap.set(pt.id, { id: pt.id, label: pt.label, x: p.x, y: p.y, depth: p.depth });
  }

  // Profondeur médiane pour marquer en pointillés les arêtes arrière si dashed n'est pas fixé
  const allDepths = Array.from(projMap.values()).map((p) => p.depth);
  const minDepth = Math.min(...allDepths);
  const maxDepth = Math.max(...allDepths);
  const backThreshold = minDepth + (maxDepth - minDepth) * 0.22;

  const edges: ProjectedEdge[] = [];
  for (const seg of spec.segments) {
    const a = projMap.get(seg.from);
    const b = projMap.get(seg.to);
    if (!a || !b) continue;
    const avgDepth = (a.depth + b.depth) / 2;
    const autoDashed =
      seg.dashed !== undefined
        ? seg.dashed
        : (maxDepth - minDepth > 1e-3 && (a.depth <= backThreshold || b.depth <= backThreshold) && avgDepth < (minDepth + maxDepth) * 0.45);
    edges.push({
      x1: a.x,
      y1: a.y,
      x2: b.x,
      y2: b.y,
      dashed: autoDashed,
      label: seg.label,
      color: seg.color ?? "primary",
      depth: avgDepth,
    });
  }
  edges.sort((e1, e2) => e1.depth - e2.depth);

  const faces: ProjectedFace[] = [];
  for (const f of spec.faces) {
    const pts = f.points.map((id) => projMap.get(id)).filter((p): p is ProjectedPoint => Boolean(p));
    if (pts.length < 3) continue;
    const depth = pts.reduce((acc, p) => acc + p.depth, 0) / pts.length;
    faces.push({
      pointsStr: pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" "),
      depth,
      fill: f.fill ?? "indigo",
      opacity: f.opacity ?? 0.2,
    });
  }
  faces.sort((f1, f2) => f1.depth - f2.depth);

  const vectors: ProjectedVector[] = [];
  for (const v of spec.vectors) {
    const a = projMap.get(v.from);
    const b = projMap.get(v.to);
    if (!a || !b) continue;
    vectors.push({
      x1: a.x,
      y1: a.y,
      x2: b.x,
      y2: b.y,
      label: v.label,
      color: v.color ?? "accent",
    });
  }

  const axesEdges: Geo3dLayout["axesEdges"] = [];
  if (spec.axes) {
    const axisLen = Math.max(1.5, span * 0.65);
    const o = projectRaw(0, 0, 0);
    const px = projectRaw(axisLen, 0, 0);
    const py = projectRaw(0, axisLen, 0);
    const pz = projectRaw(0, 0, axisLen);
    axesEdges.push(
      { x1: o.x, y1: o.y, x2: px.x, y2: px.y, label: "x" },
      { x1: o.x, y1: o.y, x2: py.x, y2: py.y, label: "y" },
      { x1: o.x, y1: o.y, x2: pz.x, y2: pz.y, label: "z" },
    );
  }

  const visiblePoints = Array.from(projMap.values()).filter((p) => Boolean(p.label));

  return {
    width,
    height,
    viewBox: `0 0 ${width} ${height}`,
    axesEdges,
    faces,
    edges,
    vectors,
    points: visiblePoints,
    ellipses: [],
  };
}
