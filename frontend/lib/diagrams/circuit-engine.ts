/**
 * Moteur déterministe pur TypeScript pour circuits électriques & électroniques (`clair-circuit`).
 * - Soude les dipôles sur une grille normalisée (norme européenne IEC par défaut, ou ANSI zigzag).
 * - Calcule les points de jonction (•) automatiques aux nœuds de degré >= 3 (y compris jonctions en T).
 * - Positionne sans collision les flèches de courant (i) et de tension (u) ainsi que les étiquettes.
 * - Supporte aussi les monopôles (ground, vcc) et composants multi-bornes (opamp, npn, pnp, portes logiques).
 */

const MAX_NODES = 48;
const MAX_COMPONENTS = 48;
const CELL_PX = 96;

export type CircuitStandard = "iec" | "ansi";

export type DipoleType =
  | "wire"
  | "resistor"
  | "capacitor"
  | "polarized_capacitor"
  | "inductor"
  | "voltage_source"
  | "ac_source"
  | "current_source"
  | "battery"
  | "lamp"
  | "switch"
  | "fuse"
  | "diode"
  | "led"
  | "zener"
  | "voltmeter"
  | "ammeter"
  | "ohmmeter";

export type MonopoleType = "ground" | "vcc";

export type MultiTerminalType =
  | "opamp"
  | "npn"
  | "pnp"
  | "not"
  | "and"
  | "or"
  | "nand"
  | "nor"
  | "xor";

export interface CircuitNodeInput {
  id: string;
  x: number;
  y: number;
  label?: string;
}

export interface ArrowSpec {
  label: string;
  direction: "forward" | "reverse";
}

export interface CircuitDipoleInput {
  kind: "dipole";
  type: DipoleType;
  from: [number, number];
  to: [number, number];
  label?: string;
  state?: "open" | "closed";
  route: "straight" | "hv" | "vh";
  currentArrow?: ArrowSpec;
  voltageArrow?: ArrowSpec;
}

export interface CircuitMonopoleInput {
  kind: "monopole";
  type: MonopoleType;
  at: [number, number];
  label?: string;
}

export interface CircuitBlockInput {
  kind: "block";
  type: MultiTerminalType;
  at: [number, number];
  label?: string;
  terminals: Partial<
    Record<
      "inPlus" | "inMinus" | "in1" | "in2" | "base" | "collector" | "emitter" | "out",
      [number, number]
    >
  >;
}

export type CircuitElementInput =
  | CircuitDipoleInput
  | CircuitMonopoleInput
  | CircuitBlockInput;

export interface CircuitSpec {
  title?: string;
  standard: CircuitStandard;
  nodes: CircuitNodeInput[];
  elements: CircuitElementInput[];
}

export interface Point2D {
  x: number;
  y: number;
}

export interface PlacedDipole {
  id: string;
  type: DipoleType;
  standard: CircuitStandard;
  p1: Point2D;
  p2: Point2D;
  mid: Point2D;
  angleDeg: number;
  halfBody: number;
  wireSegments: Array<{ x1: number; y1: number; x2: number; y2: number }>;
  state: "open" | "closed";
  label?: string;
  labelPos?: Point2D;
  currentArrow?: {
    x: number;
    y: number;
    angleDeg: number;
    label: string;
    labelPos: Point2D;
  };
  voltageArrow?: {
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    label: string;
    labelPos: Point2D;
  };
}

export interface PlacedMonopole {
  id: string;
  type: MonopoleType;
  at: Point2D;
  label?: string;
}

export interface PlacedBlock {
  id: string;
  type: MultiTerminalType;
  at: Point2D;
  label?: string;
  pins: Array<{ name: string; pos: Point2D; target?: Point2D }>;
}

export interface CircuitLayout {
  viewBox: string;
  width: number;
  height: number;
  standard: CircuitStandard;
  dipoles: PlacedDipole[];
  monopoles: PlacedMonopole[];
  blocks: PlacedBlock[];
  extraWires: Array<{ x1: number; y1: number; x2: number; y2: number }>;
  junctions: Point2D[];
  nodeLabels: Array<{ x: number; y: number; text: string }>;
}

const DIPOLE_ALIASES: Readonly<Record<string, DipoleType>> = {
  wire: "wire",
  fil: "wire",
  line: "wire",
  resistor: "resistor",
  resistance: "resistor",
  r: "resistor",
  capacitor: "capacitor",
  condensateur: "capacitor",
  c: "capacitor",
  polarized_capacitor: "polarized_capacitor",
  electrolytic: "polarized_capacitor",
  inductor: "inductor",
  bobine: "inductor",
  coil: "inductor",
  l: "inductor",
  voltage_source: "voltage_source",
  source: "voltage_source",
  dc_source: "voltage_source",
  generator: "voltage_source",
  generateur: "voltage_source",
  v: "voltage_source",
  e: "voltage_source",
  ac_source: "ac_source",
  ac: "ac_source",
  current_source: "current_source",
  i_source: "current_source",
  battery: "battery",
  pile: "battery",
  cell: "battery",
  lamp: "lamp",
  lampe: "lamp",
  bulb: "lamp",
  switch: "switch",
  interrupteur: "switch",
  k: "switch",
  fuse: "fuse",
  fusible: "fuse",
  diode: "diode",
  d: "diode",
  led: "led",
  del: "led",
  zener: "zener",
  voltmeter: "voltmeter",
  voltmetre: "voltmeter",
  ammeter: "ammeter",
  amperemetre: "ammeter",
  ohmmeter: "ohmmeter",
  ohmmetre: "ohmmeter",
};

const MONOPOLE_ALIASES: Readonly<Record<string, MonopoleType>> = {
  ground: "ground",
  gnd: "ground",
  masse: "ground",
  earth: "ground",
  vcc: "vcc",
  supply: "vcc",
  alim: "vcc",
};

const BLOCK_ALIASES: Readonly<Record<string, MultiTerminalType>> = {
  opamp: "opamp",
  aop: "opamp",
  npn: "npn",
  pnp: "pnp",
  not: "not",
  inv: "not",
  and: "and",
  et: "and",
  or: "or",
  ou: "or",
  nand: "nand",
  nor: "nor",
  xor: "xor",
};

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function asCoordPair(v: unknown): [number, number] | null {
  if (Array.isArray(v) && v.length >= 2) {
    const x = Number(v[0]);
    const y = Number(v[1]);
    if (Number.isFinite(x) && Number.isFinite(y)) return [x, y];
  }
  if (isObj(v)) {
    const x = Number(v.x ?? v.col);
    const y = Number(v.y ?? v.row);
    if (Number.isFinite(x) && Number.isFinite(y)) return [x, y];
  }
  return null;
}

function parseArrow(
  raw: unknown,
  defaultDir: "forward" | "reverse",
): ArrowSpec | undefined {
  if (typeof raw === "string" && raw.trim()) {
    return { label: raw.trim().slice(0, 32), direction: defaultDir };
  }
  if (isObj(raw)) {
    const label = typeof raw.label === "string" ? raw.label.trim().slice(0, 32) : "";
    if (!label) return undefined;
    const rawDir = String(raw.direction ?? "").toLowerCase();
    const direction =
      rawDir === "reverse" || rawDir === "to_from" || rawDir === "backward"
        ? "reverse"
        : rawDir === "forward" || rawDir === "from_to"
          ? "forward"
          : defaultDir;
    return { label, direction };
  }
  return undefined;
}

function resolvePointRef(
  ref: unknown,
  nodeMap: ReadonlyMap<string, [number, number]>,
): [number, number] | null {
  if (typeof ref === "string") {
    const found = nodeMap.get(ref.trim());
    if (found) return found;
  }
  return asCoordPair(ref);
}

export function parseCircuitSpec(rawSource: string): CircuitSpec {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawSource);
  } catch {
    throw new Error("Bloc clair-circuit invalide (JSON attendu).");
  }
  if (!isObj(parsed)) {
    throw new Error("Le bloc clair-circuit doit être un objet JSON.");
  }

  const standard: CircuitStandard =
    String(parsed.standard ?? "iec").trim().toLowerCase() === "ansi" ? "ansi" : "iec";

  const nodes: CircuitNodeInput[] = [];
  const nodeMap = new Map<string, [number, number]>();

  const rawNodes = parsed.nodes;
  if (Array.isArray(rawNodes)) {
    for (const item of rawNodes.slice(0, MAX_NODES)) {
      if (!isObj(item)) continue;
      const id = String(item.id ?? item.name ?? "").trim();
      const pair = asCoordPair(item);
      if (!id || !pair || nodeMap.has(id)) continue;
      nodeMap.set(id, pair);
      nodes.push({
        id,
        x: pair[0],
        y: pair[1],
        label: typeof item.label === "string" && item.label.trim() ? item.label.trim().slice(0, 20) : undefined,
      });
    }
  } else if (isObj(rawNodes)) {
    for (const [id, val] of Object.entries(rawNodes).slice(0, MAX_NODES)) {
      const cleanId = id.trim();
      const pair = asCoordPair(val);
      if (!cleanId || !pair || nodeMap.has(cleanId)) continue;
      nodeMap.set(cleanId, pair);
      const lbl =
        isObj(val) && typeof val.label === "string" && val.label.trim()
          ? val.label.trim().slice(0, 20)
          : undefined;
      nodes.push({ id: cleanId, x: pair[0], y: pair[1], label: lbl });
    }
  }

  const rawList = Array.isArray(parsed.components)
    ? parsed.components
    : Array.isArray(parsed.elements)
      ? parsed.elements
      : Array.isArray(parsed.branches)
        ? parsed.branches
        : [];

  const elements: CircuitElementInput[] = [];
  for (const item of rawList.slice(0, MAX_COMPONENTS)) {
    if (!isObj(item)) continue;
    const rawType = String(item.type ?? item.kind ?? "wire").trim().toLowerCase();

    const monoType = MONOPOLE_ALIASES[rawType];
    if (monoType) {
      const at = resolvePointRef(item.at ?? item.node ?? item.from, nodeMap);
      if (!at) continue;
      elements.push({
        kind: "monopole",
        type: monoType,
        at,
        label: typeof item.label === "string" ? item.label.trim().slice(0, 24) : undefined,
      });
      continue;
    }

    const blockType = BLOCK_ALIASES[rawType];
    if (blockType) {
      const at = resolvePointRef(item.at ?? item.center ?? item.pos, nodeMap);
      if (!at) continue;
      const terminals: CircuitBlockInput["terminals"] = {};
      for (const termName of [
        "inPlus",
        "inMinus",
        "in1",
        "in2",
        "base",
        "collector",
        "emitter",
        "out",
      ] as const) {
        const pt = resolvePointRef(item[termName], nodeMap);
        if (pt) terminals[termName] = pt;
      }
      elements.push({
        kind: "block",
        type: blockType,
        at,
        label: typeof item.label === "string" ? item.label.trim().slice(0, 32) : undefined,
        terminals,
      });
      continue;
    }

    const dipType = DIPOLE_ALIASES[rawType];
    if (!dipType) continue;
    const from = resolvePointRef(item.from ?? item.a ?? item.start, nodeMap);
    const to = resolvePointRef(item.to ?? item.b ?? item.end, nodeMap);
    if (!from || !to || (from[0] === to[0] && from[1] === to[1])) continue;

    const lblBase = typeof item.label === "string" ? item.label.trim() : "";
    const valBase = typeof item.value === "string" ? item.value.trim() : "";
    const combinedLabel =
      lblBase && valBase ? `${lblBase} = ${valBase}` : lblBase || valBase || undefined;

    const rawRoute = String(item.route ?? "hv").trim().toLowerCase();
    const route: "straight" | "hv" | "vh" =
      rawRoute === "straight" || rawRoute === "vh" ? rawRoute : "hv";

    const state: "open" | "closed" =
      item.state === "closed" || item.closed === true ? "closed" : "open";

    const currentArrow = parseArrow(item.currentArrow ?? item.current ?? item.i, "forward");
    // Convention récepteur par défaut pour la tension : flèche dirigée vers l'entrée (from)
    const voltageArrow = parseArrow(item.voltageArrow ?? item.voltage ?? item.u, "reverse");

    elements.push({
      kind: "dipole",
      type: dipType,
      from,
      to,
      label: combinedLabel?.slice(0, 48),
      state,
      route,
      currentArrow,
      voltageArrow,
    });
  }

  // Supporte le raccourci racine `"ground": "A"` ou `["A", "B"]`
  if (parsed.ground !== undefined) {
    const gList = Array.isArray(parsed.ground) ? parsed.ground : [parsed.ground];
    for (const ref of gList.slice(0, 8)) {
      const pt = resolvePointRef(ref, nodeMap);
      if (pt) elements.push({ kind: "monopole", type: "ground", at: pt });
    }
  }
  if (parsed.vcc !== undefined) {
    const vList = Array.isArray(parsed.vcc) ? parsed.vcc : [parsed.vcc];
    for (const ref of vList.slice(0, 8)) {
      const pt = resolvePointRef(ref, nodeMap);
      if (pt) elements.push({ kind: "monopole", type: "vcc", at: pt });
    }
  }

  if (!elements.length) {
    throw new Error("Aucun composant ou fil valide dans le bloc clair-circuit.");
  }

  return {
    title: typeof parsed.title === "string" && parsed.title.trim() ? parsed.title.trim().slice(0, 140) : undefined,
    standard,
    nodes,
    elements,
  };
}

function halfBodyForDipole(type: DipoleType): number {
  switch (type) {
    case "wire":
      return 0;
    case "capacitor":
    case "polarized_capacitor":
      return 7;
    case "resistor":
    case "fuse":
      return 22;
    case "inductor":
      return 24;
    case "battery":
      return 10;
    case "voltage_source":
    case "ac_source":
    case "current_source":
    case "lamp":
    case "voltmeter":
    case "ammeter":
    case "ohmmeter":
      return 18;
    case "diode":
    case "led":
    case "zener":
      return 14;
    case "switch":
      return 18;
  }
}

function pinOffsetsForBlock(type: MultiTerminalType): Array<{ name: string; dx: number; dy: number }> {
  if (type === "opamp") {
    return [
      { name: "inMinus", dx: -38, dy: -16 },
      { name: "inPlus", dx: -38, dy: 16 },
      { name: "out", dx: 38, dy: 0 },
    ];
  }
  if (type === "npn" || type === "pnp") {
    return [
      { name: "base", dx: -28, dy: 0 },
      { name: "collector", dx: 20, dy: -26 },
      { name: "emitter", dx: 20, dy: 26 },
    ];
  }
  if (type === "not") {
    return [
      { name: "in1", dx: -34, dy: 0 },
      { name: "out", dx: 34, dy: 0 },
    ];
  }
  return [
    { name: "in1", dx: -36, dy: -14 },
    { name: "in2", dx: -36, dy: 14 },
    { name: "out", dx: 36, dy: 0 },
  ];
}

function pointKey(p: Point2D): string {
  return `${Math.round(p.x * 2) / 2},${Math.round(p.y * 2) / 2}`;
}

function pointOnSegmentInterior(pt: Point2D, x1: number, y1: number, x2: number, y2: number): boolean {
  const minX = Math.min(x1, x2) - 0.5;
  const maxX = Math.max(x1, x2) + 0.5;
  const minY = Math.min(y1, y2) - 0.5;
  const maxY = Math.max(y1, y2) + 0.5;
  if (pt.x < minX || pt.x > maxX || pt.y < minY || pt.y > maxY) return false;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1) return false;
  const cross = Math.abs((pt.x - x1) * dy - (pt.y - y1) * dx);
  if (cross / Math.sqrt(len2) > 0.8) return false;
  const d1 = Math.hypot(pt.x - x1, pt.y - y1);
  const d2 = Math.hypot(pt.x - x2, pt.y - y2);
  return d1 > 2 && d2 > 2;
}

export function computeCircuitLayout(spec: CircuitSpec): CircuitLayout {
  const rawPts: Point2D[] = [];
  for (const n of spec.nodes) rawPts.push({ x: n.x * CELL_PX, y: n.y * CELL_PX });
  for (const el of spec.elements) {
    if (el.kind === "dipole") {
      rawPts.push({ x: el.from[0] * CELL_PX, y: el.from[1] * CELL_PX });
      rawPts.push({ x: el.to[0] * CELL_PX, y: el.to[1] * CELL_PX });
    } else if (el.kind === "monopole") {
      rawPts.push({ x: el.at[0] * CELL_PX, y: el.at[1] * CELL_PX });
    } else {
      rawPts.push({ x: el.at[0] * CELL_PX, y: el.at[1] * CELL_PX });
      for (const p of Object.values(el.terminals)) {
        if (p) rawPts.push({ x: p[0] * CELL_PX, y: p[1] * CELL_PX });
      }
    }
  }

  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const pt of rawPts) {
    minX = Math.min(minX, pt.x);
    maxX = Math.max(maxX, pt.x);
    minY = Math.min(minY, pt.y);
    maxY = Math.max(maxY, pt.y);
  }
  const pad = 74;
  const shiftX = -minX + pad;
  const shiftY = -minY + pad;
  const toPx = (coord: [number, number]): Point2D => ({
    x: coord[0] * CELL_PX + shiftX,
    y: coord[1] * CELL_PX + shiftY,
  });

  const width = Math.max(260, Math.ceil(maxX - minX + pad * 2));
  const height = Math.max(200, Math.ceil(maxY - minY + pad * 2));

  const dipoles: PlacedDipole[] = [];
  const monopoles: PlacedMonopole[] = [];
  const blocks: PlacedBlock[] = [];
  const extraWires: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
  const allWireSegments: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
  const degreeCounts = new Map<string, { pos: Point2D; count: number }>();

  const bumpDegree = (pt: Point2D) => {
    const id = pointKey(pt);
    const cur = degreeCounts.get(id);
    if (cur) cur.count += 1;
    else degreeCounts.set(id, { pos: pt, count: 1 });
  };

  spec.elements.forEach((el, idx) => {
    if (el.kind === "monopole") {
      const at = toPx(el.at);
      bumpDegree(at);
      monopoles.push({ id: `m-${idx}`, type: el.type, at, label: el.label });
      return;
    }

    if (el.kind === "block") {
      const at = toPx(el.at);
      const pins = pinOffsetsForBlock(el.type).map((off) => {
        const pinPos = { x: at.x + off.dx, y: at.y + off.dy };
        const rawTarget = el.terminals[off.name as keyof typeof el.terminals];
        const target = rawTarget ? toPx(rawTarget) : undefined;
        if (target) {
          bumpDegree(target);
          if (Math.abs(pinPos.x - target.x) > 0.5 && Math.abs(pinPos.y - target.y) > 0.5) {
            const corner = { x: target.x, y: pinPos.y };
            const s1 = { x1: pinPos.x, y1: pinPos.y, x2: corner.x, y2: corner.y };
            const s2 = { x1: corner.x, y1: corner.y, x2: target.x, y2: target.y };
            extraWires.push(s1, s2);
            allWireSegments.push(s1, s2);
          } else {
            const s = { x1: pinPos.x, y1: pinPos.y, x2: target.x, y2: target.y };
            extraWires.push(s);
            allWireSegments.push(s);
          }
        }
        return { name: off.name, pos: pinPos, target };
      });
      blocks.push({ id: `blk-${idx}`, type: el.type, at, label: el.label, pins });
      return;
    }

    const p1 = toPx(el.from);
    const p2 = toPx(el.to);
    bumpDegree(p1);
    bumpDegree(p2);

    const isAxisAligned = Math.abs(p1.x - p2.x) < 0.5 || Math.abs(p1.y - p2.y) < 0.5;
    if (el.type === "wire" && !isAxisAligned && el.route !== "straight") {
      const corner: Point2D = el.route === "vh" ? { x: p1.x, y: p2.y } : { x: p2.x, y: p1.y };
      const s1 = { x1: p1.x, y1: p1.y, x2: corner.x, y2: corner.y };
      const s2 = { x1: corner.x, y1: corner.y, x2: p2.x, y2: p2.y };
      allWireSegments.push(s1, s2);
      dipoles.push({
        id: `d-${idx}`,
        type: "wire",
        standard: spec.standard,
        p1,
        p2,
        mid: corner,
        angleDeg: 0,
        halfBody: 0,
        wireSegments: [s1, s2],
        state: "closed",
        label: el.label,
        labelPos: el.label ? { x: corner.x + 8, y: corner.y - 10 } : undefined,
      });
      return;
    }

    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const len = Math.max(1, Math.hypot(dx, dy));
    const ux = dx / len;
    const uy = dy / len;
    // Normale pointant préférentiellement vers le haut / gauche pour une lecture naturelle
    let nx = -uy;
    let ny = ux;
    if (ny > 0.1 || (Math.abs(ny) <= 0.1 && nx < 0)) {
      nx = -nx;
      ny = -ny;
    }

    const mid = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
    const halfBody = Math.min(halfBodyForDipole(el.type), Math.max(0, len / 2 - 8));
    const wireSegments =
      halfBody > 0
        ? [
            { x1: p1.x, y1: p1.y, x2: mid.x - ux * halfBody, y2: mid.y - uy * halfBody },
            { x1: mid.x + ux * halfBody, y1: mid.y + uy * halfBody, x2: p2.x, y2: p2.y },
          ]
        : [{ x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y }];
    allWireSegments.push(...wireSegments);

    const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
    const labelOffset = el.type === "wire" ? 14 : 24;
    const labelPos = el.label
      ? { x: mid.x + nx * labelOffset, y: mid.y + ny * labelOffset }
      : undefined;

    let currentArrow: PlacedDipole["currentArrow"];
    if (el.currentArrow) {
      const anchorDist = Math.max(12, (len / 2 - halfBody) * 0.52);
      const ax = p1.x + ux * anchorDist;
      const ay = p1.y + uy * anchorDist;
      const dirAngle = el.currentArrow.direction === "reverse" ? angleDeg + 180 : angleDeg;
      currentArrow = {
        x: ax,
        y: ay,
        angleDeg: dirAngle,
        label: el.currentArrow.label,
        labelPos: { x: ax + nx * 16, y: ay + ny * 16 },
      };
    }

    let voltageArrow: PlacedDipole["voltageArrow"];
    if (el.voltageArrow) {
      // Placé du côté opposé (-nx, -ny) à l'étiquette du composant pour zéro collision
      const vOff = 26;
      const spanHalf = Math.min(26, Math.max(16, halfBody + 4));
      const bx = mid.x - nx * vOff;
      const by = mid.y - ny * vOff;
      const sign = el.voltageArrow.direction === "reverse" ? -1 : 1;
      voltageArrow = {
        x1: bx - ux * spanHalf * sign,
        y1: by - uy * spanHalf * sign,
        x2: bx + ux * spanHalf * sign,
        y2: by + uy * spanHalf * sign,
        label: el.voltageArrow.label,
        labelPos: { x: bx - nx * 16, y: by - ny * 16 },
      };
    }

    dipoles.push({
      id: `d-${idx}`,
      type: el.type,
      standard: spec.standard,
      p1,
      p2,
      mid,
      angleDeg,
      halfBody,
      wireSegments,
      state: el.state ?? "open",
      label: el.label,
      labelPos,
      currentArrow,
      voltageArrow,
    });
  });

  // Détecte aussi les jonctions en T (un nœud tombe au milieu d'un fil existant)
  for (const entry of degreeCounts.values()) {
    for (const seg of allWireSegments) {
      if (pointOnSegmentInterior(entry.pos, seg.x1, seg.y1, seg.x2, seg.y2)) {
        entry.count += 2;
        break;
      }
    }
  }

  const junctions: Point2D[] = [];
  for (const entry of degreeCounts.values()) {
    if (entry.count >= 3) junctions.push(entry.pos);
  }

  const nodeLabels = spec.nodes
    .filter((n) => Boolean(n.label))
    .map((n) => {
      const pt = toPx([n.x, n.y]);
      return { x: pt.x - 10, y: pt.y - 10, text: n.label! };
    });

  return {
    viewBox: `0 0 ${width} ${height}`,
    width,
    height,
    standard: spec.standard,
    dipoles,
    monopoles,
    blocks,
    extraWires,
    junctions,
    nodeLabels,
  };
}
