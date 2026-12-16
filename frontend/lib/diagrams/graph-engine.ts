/**
 * Moteur déterministe pour graphes pondérés (orientés/non orientés),
 * chaînes de Markov et arbres de probabilités pondérés (SVG pur, 0 dépendance).
 */

export interface GraphNodeSpec {
  id: string;
  label: string;
  x?: number;
  y?: number;
  highlight?: boolean;
  sublabel?: string;
}

export interface GraphEdgeSpec {
  from: string;
  to: string;
  weight?: string;
  directed?: boolean;
  highlight?: boolean;
}

export interface GraphSpec {
  title?: string;
  directed: boolean;
  layout: "auto" | "tree" | "circle" | "grid";
  nodes: GraphNodeSpec[];
  edges: GraphEdgeSpec[];
}

export interface GraphLayoutNode {
  id: string;
  label: string;
  sublabel?: string;
  x: number;
  y: number;
  r: number;
  highlight: boolean;
}

export interface GraphLayoutEdge {
  id: string;
  pathD: string;
  labelX: number;
  labelY: number;
  weight?: string;
  directed: boolean;
  highlight: boolean;
}

export interface GraphLayout {
  width: number;
  height: number;
  viewBox: string;
  nodes: GraphLayoutNode[];
  edges: GraphLayoutEdge[];
}

function cleanStr(raw: unknown, maxLen = 40): string {
  if (raw === null || raw === undefined) return "";
  return String(raw).trim().slice(0, maxLen);
}

export function parseGraphSpec(source: string): GraphSpec {
  let raw: unknown;
  try {
    raw = JSON.parse(source.trim());
  } catch {
    throw new Error("JSON invalide pour le bloc clair-graph.");
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Le bloc clair-graph doit contenir un objet JSON.");
  }
  const obj = raw as Record<string, unknown>;
  const title = cleanStr(obj.title, 90) || undefined;
  const directed = obj.directed !== undefined ? Boolean(obj.directed) : true;
  const rawLayout = cleanStr(obj.layout, 16).toLowerCase();
  const layout: GraphSpec["layout"] =
    rawLayout === "tree" || rawLayout === "circle" || rawLayout === "grid" ? rawLayout : "auto";

  const nodesRaw = Array.isArray(obj.nodes) ? obj.nodes : [];
  const nodeMap = new Map<string, GraphNodeSpec>();
  for (const item of nodesRaw.slice(0, 32)) {
    if (typeof item === "string") {
      const id = cleanStr(item, 24);
      if (id && !nodeMap.has(id)) nodeMap.set(id, { id, label: id });
      continue;
    }
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const id = cleanStr(rec.id || rec.label, 24);
    if (!id || nodeMap.has(id)) continue;
    nodeMap.set(id, {
      id,
      label: cleanStr(rec.label || rec.id, 28) || id,
      sublabel: cleanStr(rec.sublabel || rec.prob, 24) || undefined,
      x: typeof rec.x === "number" && Number.isFinite(rec.x) ? rec.x : undefined,
      y: typeof rec.y === "number" && Number.isFinite(rec.y) ? rec.y : undefined,
      highlight: Boolean(rec.highlight),
    });
  }

  const edgesRaw = Array.isArray(obj.edges) ? obj.edges : [];
  const edges: GraphEdgeSpec[] = [];
  for (const item of edgesRaw.slice(0, 64)) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const from = cleanStr(rec.from, 24);
    const to = cleanStr(rec.to, 24);
    if (!from || !to) continue;
    if (!nodeMap.has(from)) nodeMap.set(from, { id: from, label: from });
    if (!nodeMap.has(to)) nodeMap.set(to, { id: to, label: to });
    edges.push({
      from,
      to,
      weight: cleanStr(rec.weight ?? rec.label ?? rec.p, 24) || undefined,
      directed: rec.directed !== undefined ? Boolean(rec.directed) : directed,
      highlight: Boolean(rec.highlight),
    });
  }

  const nodes = Array.from(nodeMap.values());
  if (nodes.length === 0) {
    throw new Error("Le bloc clair-graph nécessite au moins un nœud.");
  }
  return { title, directed, layout, nodes, edges };
}

function isTreeStructure(nodes: GraphNodeSpec[], edges: GraphEdgeSpec[]): string | null {
  if (nodes.length < 2 || edges.length !== nodes.length - 1) return null;
  const inDeg = new Map<string, number>();
  nodes.forEach((n) => inDeg.set(n.id, 0));
  edges.forEach((e) => inDeg.set(e.to, (inDeg.get(e.to) ?? 0) + 1));
  const roots = nodes.filter((n) => (inDeg.get(n.id) ?? 0) === 0);
  if (roots.length !== 1) return null;
  // Vérifier que chaque autre nœud a inDeg == 1
  if (nodes.some((n) => n.id !== roots[0].id && (inDeg.get(n.id) ?? 0) !== 1)) return null;
  return roots[0].id;
}

export function computeGraphLayout(spec: GraphSpec): GraphLayout {
  const width = 560;
  const height = 340;
  const nodeR = 21;

  const hasExplicitCoords = spec.nodes.every((n) => n.x !== undefined && n.y !== undefined);
  const positions = new Map<string, { x: number; y: number }>();

  const treeRoot =
    spec.layout === "tree" || spec.layout === "auto"
      ? isTreeStructure(spec.nodes, spec.edges)
      : null;

  if (hasExplicitCoords) {
    const xs = spec.nodes.map((n) => n.x as number);
    const ys = spec.nodes.map((n) => n.y as number);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const spanX = Math.max(1e-6, maxX - minX);
    const spanY = Math.max(1e-6, maxY - minY);
    spec.nodes.forEach((n) => {
      const nx = maxX === minX ? width / 2 : 68 + (((n.x as number) - minX) / spanX) * (width - 136);
      const ny = maxY === minY ? height / 2 : 60 + (((n.y as number) - minY) / spanY) * (height - 120);
      positions.set(n.id, { x: nx, y: ny });
    });
  } else if (treeRoot) {
    // Layout arbre hiérarchique gauche -> droite (idéal arbres de probabilités)
    const children = new Map<string, string[]>();
    spec.edges.forEach((e) => {
      const list = children.get(e.from) ?? [];
      list.push(e.to);
      children.set(e.from, list);
    });
    const depth = new Map<string, number>();
    const leavesOrder: string[] = [];
    const dfs = (id: string, d: number, seen: Set<string>) => {
      if (seen.has(id)) return;
      seen.add(id);
      depth.set(id, d);
      const ch = children.get(id) ?? [];
      if (ch.length === 0) {
        leavesOrder.push(id);
      } else {
        ch.forEach((c) => dfs(c, d + 1, seen));
      }
    };
    dfs(treeRoot, 0, new Set());
    const maxDepth = Math.max(1, ...Array.from(depth.values()));
    const leafY = new Map<string, number>();
    const leafCount = Math.max(1, leavesOrder.length);
    leavesOrder.forEach((id, i) => {
      const y = leafCount === 1 ? height / 2 : 46 + (i / (leafCount - 1)) * (height - 92);
      leafY.set(id, y);
    });

    const computeY = (id: string, seen: Set<string>): number => {
      if (leafY.has(id)) return leafY.get(id)!;
      if (seen.has(id)) return height / 2;
      seen.add(id);
      const ch = children.get(id) ?? [];
      if (ch.length === 0) return height / 2;
      const ys = ch.map((c) => computeY(c, seen));
      const avg = ys.reduce((a, b) => a + b, 0) / ys.length;
      leafY.set(id, avg);
      return avg;
    };
    computeY(treeRoot, new Set());

    spec.nodes.forEach((n) => {
      const d = depth.get(n.id) ?? 0;
      const x = 58 + (d / maxDepth) * (width - 140);
      const y = leafY.get(n.id) ?? height / 2;
      positions.set(n.id, { x, y });
    });
  } else {
    // Layout circulaire déterministe (parfait pour Markov & graphes pondérés)
    const cx = width / 2;
    const cy = height / 2;
    const rx = Math.min(200, 100 + spec.nodes.length * 16);
    const ry = Math.min(118, 70 + spec.nodes.length * 10);
    spec.nodes.forEach((n, i) => {
      const angle = -Math.PI / 2 + (2 * Math.PI * i) / spec.nodes.length;
      positions.set(n.id, {
        x: cx + rx * Math.cos(angle),
        y: cy + ry * Math.sin(angle),
      });
    });
  }

  const pairCount = new Map<string, number>();
  spec.edges.forEach((e) => {
    const key = e.from < e.to ? `${e.from}|${e.to}` : `${e.to}|${e.from}`;
    pairCount.set(key, (pairCount.get(key) ?? 0) + 1);
  });

  const layoutEdges: GraphLayoutEdge[] = spec.edges.map((e, idx) => {
    const p1 = positions.get(e.from) ?? { x: 100, y: 100 };
    const p2 = positions.get(e.to) ?? { x: 200, y: 100 };
    const isDirected = e.directed ?? spec.directed;

    if (e.from === e.to) {
      // Boucle sur soi-même (ex. chaîne de Markov)
      const cx = p1.x;
      const cy = p1.y;
      const dirY = cy < height / 2 ? -1 : 1;
      const sx = cx - 10;
      const sy = cy + dirY * (nodeR - 2);
      const ex = cx + 10;
      const ey = cy + dirY * (nodeR - 2);
      const c1x = cx - 34;
      const c1y = cy + dirY * 62;
      const c2x = cx + 34;
      const c2y = cy + dirY * 62;
      return {
        id: `e-${idx}`,
        pathD: `M ${sx.toFixed(1)} ${sy.toFixed(1)} C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${ex.toFixed(1)} ${ey.toFixed(1)}`,
        labelX: cx,
        labelY: cy + dirY * 56,
        weight: e.weight,
        directed: isDirected,
        highlight: Boolean(e.highlight),
      };
    }

    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const dist = Math.max(1e-6, Math.hypot(dx, dy));
    const ux = dx / dist;
    const uy = dy / dist;
    const nx = -uy;
    const ny = ux;

    const key = e.from < e.to ? `${e.from}|${e.to}` : `${e.to}|${e.from}`;
    const isBi = (pairCount.get(key) ?? 1) > 1;
    const curveOffset = isBi ? 28 : 0;

    const sx = p1.x + ux * (nodeR + 2);
    const sy = p1.y + uy * (nodeR + 2);
    const ex = p2.x - ux * (nodeR + (isDirected ? 7 : 2));
    const ey = p2.y - uy * (nodeR + (isDirected ? 7 : 2));

    if (curveOffset === 0) {
      const mx = (sx + ex) / 2 + nx * 13;
      const my = (sy + ey) / 2 + ny * 13;
      return {
        id: `e-${idx}`,
        pathD: `M ${sx.toFixed(1)} ${sy.toFixed(1)} L ${ex.toFixed(1)} ${ey.toFixed(1)}`,
        labelX: mx,
        labelY: my,
        weight: e.weight,
        directed: isDirected,
        highlight: Boolean(e.highlight),
      };
    }

    const qx = (sx + ex) / 2 + nx * curveOffset;
    const qy = (sy + ey) / 2 + ny * curveOffset;
    // Point à t=0.5 sur la quadratique + léger décalage normal
    const lx = 0.25 * sx + 0.5 * qx + 0.25 * ex + nx * 12;
    const ly = 0.25 * sy + 0.5 * qy + 0.25 * ey + ny * 12;
    return {
      id: `e-${idx}`,
      pathD: `M ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${qx.toFixed(1)} ${qy.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`,
      labelX: lx,
      labelY: ly,
      weight: e.weight,
      directed: isDirected,
      highlight: Boolean(e.highlight),
    };
  });

  const layoutNodes: GraphLayoutNode[] = spec.nodes.map((n) => {
    const p = positions.get(n.id) ?? { x: width / 2, y: height / 2 };
    return {
      id: n.id,
      label: n.label,
      sublabel: n.sublabel,
      x: p.x,
      y: p.y,
      r: nodeR,
      highlight: Boolean(n.highlight),
    };
  });

  return {
    width,
    height,
    viewBox: `0 0 ${width} ${height}`,
    nodes: layoutNodes,
    edges: layoutEdges,
  };
}
