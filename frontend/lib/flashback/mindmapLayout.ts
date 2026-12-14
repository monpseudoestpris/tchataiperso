export interface FlatMindmapNode {
  id: string;
  label: string;
  parentId: string | null;
  relation?: string | null;
  summary?: string | null;
  anchor_code?: string | null;
  color?: string | null;
}

export interface MindmapVersionSummary {
  version_id: string;
  created_at: string;
  density_level: number;
  node_count: number;
  is_current: boolean;
}

export interface FlatMindmapData {
  theme_id?: string;
  version_id?: string;
  density_level?: number;
  model_used?: string;
  root_id: string;
  nodes: FlatMindmapNode[];
  updated_at?: string;
  versions?: MindmapVersionSummary[];
}

export interface TreeMindmapNode {
  id: string;
  label: string;
  relation: string;
  summary: string;
  anchorCode: string | null;
  color?: string | null;
  children: TreeMindmapNode[];
}

export interface PositionedMindmapNode {
  id: string;
  parentId: string | null;
  parentLabel: string | null;
  label: string;
  emoji: string;
  cleanLabel: string;
  relation: string;
  summary: string;
  anchorCode: string | null;
  color?: string | null;
  depth: number;
  hasChildren: boolean;
  childCount: number;
  isExpanded: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PositionedMindmapEdge {
  id: string;
  sourceId: string;
  targetId: string;
  sourceX: number;
  sourceY: number;
  targetX: number;
  targetY: number;
  midX: number;
  midY: number;
  relation: string;
  depth: number;
  isActive: boolean;
}

export interface ComputedMindmapLayout {
  nodes: PositionedMindmapNode[];
  edges: PositionedMindmapEdge[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number; width: number; height: number };
}

export function extractLeadingEmoji(input: string): { emoji: string; cleanLabel: string } {
  const trimmed = input.replace(/^\*\s*/, "").trim();
  const match = trimmed.match(/^([\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]\uFE0F?)\s*/u);
  if (!match || !match[1]) {
    return { emoji: "◦", cleanLabel: trimmed };
  }
  return {
    emoji: match[1],
    cleanLabel: trimmed.slice(match[0].length).trim() || trimmed,
  };
}

export function stripLatexForPlainDisplay(input: string): string {
  return input
    .replace(/\$\$/g, "")
    .replace(/\$/g, "")
    .replace(/\\(?:overrightarrow|vec|text|mathrm|mathbf|overline)\{([^}]*)\}/g, "$1")
    .replace(/\\frac\{([^}]*)\}\{([^}]*)\}/g, "($1)/($2)")
    .replace(/\\cdot/g, "·")
    .replace(/\\times/g, "×")
    .replace(/\\neq/g, "≠")
    .replace(/\\leq/g, "≤")
    .replace(/\\geq/g, "≥")
    .replace(/\\Leftrightarrow/g, "⇔")
    .replace(/\\Rightarrow/g, "⇒")
    .replace(/\\[a-zA-Z]+/g, "")
    .replace(/[{}]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function buildMindmapTree(flat: FlatMindmapData): TreeMindmapNode | null {
  if (!flat.nodes || flat.nodes.length === 0) {
    return null;
  }
  const map = new Map<string, TreeMindmapNode>();
  for (const n of flat.nodes) {
    map.set(n.id, {
      id: n.id,
      label: n.label,
      relation: (n.relation ?? "").trim(),
      summary: (n.summary ?? "").trim(),
      anchorCode: n.anchor_code ?? null,
      color: n.color,
      children: [],
    });
  }
  let root: TreeMindmapNode | null = map.get(flat.root_id) ?? null;
  for (const n of flat.nodes) {
    const curr = map.get(n.id);
    if (!curr) {
      continue;
    }
    if (!n.parentId) {
      if (!root) {
        root = curr;
      }
      continue;
    }
    const parent = map.get(n.parentId);
    if (parent && parent.id !== curr.id) {
      parent.children.push(curr);
    }
  }
  return root ?? map.get(flat.nodes[0]?.id ?? "") ?? null;
}

export function estimateNodeSize(label: string, depth: number): { width: number; height: number } {
  const { cleanLabel } = extractLeadingEmoji(label);
  const visualText = stripLatexForPlainDisplay(cleanLabel);
  const hasTallMath = /\\(?:frac|dfrac|sum|int|sqrt|binom|matrix|begin)/.test(cleanLabel);
  const hasInlineMath = cleanLabel.includes("$");

  const chromeWidth = 114;
  const charW = depth === 0 ? 9.4 : depth === 1 ? 8.5 : 8.0;
  const minW = depth === 0 ? 225 : depth === 1 ? 195 : 175;
  const maxW = depth === 0 ? 350 : depth === 1 ? 310 : 285;
  const targetChars = depth === 0 ? 25 : 27;
  const effectiveLen = Math.max(
    visualText.length,
    hasInlineMath ? Math.min(visualText.length + 4, targetChars) : 0,
  );
  const ideal = Math.min(effectiveLen, targetChars) * charW + chromeWidth;
  const width = Math.round(Math.max(minW, Math.min(maxW, ideal)));

  const usableW = Math.max(76, width - chromeWidth);
  const charsPerLine = Math.max(10, Math.floor(usableW / charW));
  const lines = Math.max(1, Math.min(4, Math.ceil(Math.max(1, effectiveLen) / charsPerLine)));
  const lineH = depth === 0 ? 23 : 21;
  const padY = depth === 0 ? 32 : 26;
  const mathExtraH = hasTallMath ? 22 : hasInlineMath ? 6 : 0;
  return { width, height: lines * lineH + padY + mathExtraH };
}

export function collectActivePathEdges(
  root: TreeMindmapNode | null,
  activeNodeId: string | null,
): Set<string> {
  const active = new Set<string>();
  if (!root || !activeNodeId) {
    return active;
  }
  if (root.id === activeNodeId) {
    for (const c of root.children) {
      active.add(`${root.id}-${c.id}`);
    }
    return active;
  }
  const walk = (node: TreeMindmapNode, path: string[]): boolean => {
    if (node.id === activeNodeId) {
      for (let i = 0; i < path.length - 1; i += 1) {
        active.add(`${path[i]}-${path[i + 1]}`);
      }
      return true;
    }
    for (const child of node.children) {
      if (walk(child, [...path, child.id])) {
        return true;
      }
    }
    return false;
  };
  walk(root, [root.id]);
  return active;
}

export function computeMindmapLayout(
  root: TreeMindmapNode | null,
  expandedIds: ReadonlySet<string>,
  direction: "LR" | "TB",
  activeNodeId: string | null,
): ComputedMindmapLayout {
  if (!root) {
    return {
      nodes: [],
      edges: [],
      bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 },
    };
  }

  const gapSibling = direction === "LR" ? 32 : 36;
  const gapLevel = direction === "LR" ? 132 : 96;

  const sizeMap = new Map<string, { width: number; height: number }>();
  const spanMap = new Map<string, number>();
  const maxPrimaryByDepth = new Map<number, number>();
  let maxDepth = 0;

  const measure = (node: TreeMindmapNode, depth: number): number => {
    if (depth > maxDepth) {
      maxDepth = depth;
    }
    const size = estimateNodeSize(node.label, depth);
    sizeMap.set(node.id, size);
    const primaryExtent = direction === "LR" ? size.width : size.height;
    maxPrimaryByDepth.set(depth, Math.max(maxPrimaryByDepth.get(depth) ?? 0, primaryExtent));

    const isExp = expandedIds.has(node.id);
    const visibleChildren = isExp ? node.children : [];
    const ownSpan = direction === "LR" ? size.height : size.width;
    if (visibleChildren.length === 0) {
      spanMap.set(node.id, ownSpan);
      return ownSpan;
    }
    let childrenSpan = 0;
    visibleChildren.forEach((child, idx) => {
      if (idx > 0) {
        childrenSpan += gapSibling;
      }
      childrenSpan += measure(child, depth + 1);
    });
    const total = Math.max(ownSpan, childrenSpan);
    spanMap.set(node.id, total);
    return total;
  };

  measure(root, 0);

  // Alignement propre par colonne de profondeur (évite le zigzag horizontal entre branches)
  const depthPrimaryPos = new Map<number, number>();
  let accPrimary = 40;
  for (let d = 0; d <= maxDepth; d += 1) {
    depthPrimaryPos.set(d, accPrimary);
    accPrimary += (maxPrimaryByDepth.get(d) ?? 200) + gapLevel;
  }

  const nodes: PositionedMindmapNode[] = [];
  const edges: PositionedMindmapEdge[] = [];
  const activeEdges = collectActivePathEdges(root, activeNodeId);

  const place = (
    node: TreeMindmapNode,
    depth: number,
    crossStart: number,
    parentGeom: { id: string; label: string; x: number; y: number; width: number; height: number } | null,
  ) => {
    const size = sizeMap.get(node.id) ?? { width: 200, height: 56 };
    const span = spanMap.get(node.id) ?? (direction === "LR" ? size.height : size.width);
    const primaryPos = depthPrimaryPos.get(depth) ?? 40;
    const x = direction === "LR" ? primaryPos : crossStart + (span - size.width) / 2;
    const y = direction === "LR" ? crossStart + (span - size.height) / 2 : primaryPos;

    const { emoji, cleanLabel } = extractLeadingEmoji(node.label);
    const hasChildren = node.children.length > 0;
    const isExpanded = expandedIds.has(node.id);

    nodes.push({
      id: node.id,
      parentId: parentGeom?.id ?? null,
      parentLabel: parentGeom?.label ?? null,
      label: node.label,
      emoji,
      cleanLabel,
      relation: node.relation,
      summary: node.summary,
      anchorCode: node.anchorCode,
      color: node.color,
      depth,
      hasChildren,
      childCount: node.children.length,
      isExpanded,
      x,
      y,
      width: size.width,
      height: size.height,
    });

    if (parentGeom) {
      const edgeId = `${parentGeom.id}-${node.id}`;
      const sourceX =
        direction === "LR" ? parentGeom.x + parentGeom.width : parentGeom.x + parentGeom.width / 2;
      const sourceY =
        direction === "LR" ? parentGeom.y + parentGeom.height / 2 : parentGeom.y + parentGeom.height;
      const targetX = direction === "LR" ? x : x + size.width / 2;
      const targetY = direction === "LR" ? y + size.height / 2 : y;
      edges.push({
        id: edgeId,
        sourceId: parentGeom.id,
        targetId: node.id,
        sourceX,
        sourceY,
        targetX,
        targetY,
        midX: (sourceX + targetX) / 2,
        midY: (sourceY + targetY) / 2,
        relation: node.relation,
        depth,
        isActive: activeEdges.has(edgeId),
      });
    }

    if (hasChildren && isExpanded) {
      let childrenTotal = 0;
      node.children.forEach((child, idx) => {
        if (idx > 0) {
          childrenTotal += gapSibling;
        }
        childrenTotal += spanMap.get(child.id) ?? 64;
      });
      let cursor = crossStart + (span - childrenTotal) / 2;
      const selfGeom = { id: node.id, label: cleanLabel, x, y, width: size.width, height: size.height };
      for (const child of node.children) {
        const cSpan = spanMap.get(child.id) ?? 64;
        place(child, depth + 1, cursor, selfGeom);
        cursor += cSpan + gapSibling;
      }
    }
  };

  place(root, 0, 40, null);

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const n of nodes) {
    minX = Math.min(minX, n.x);
    minY = Math.min(minY, n.y);
    maxX = Math.max(maxX, n.x + n.width);
    maxY = Math.max(maxY, n.y + n.height);
  }
  const pad = 56;
  return {
    nodes,
    edges,
    bounds: {
      minX: minX - pad,
      minY: minY - pad,
      maxX: maxX + pad,
      maxY: maxY + pad,
      width: Math.max(400, maxX - minX + pad * 2),
      height: Math.max(300, maxY - minY + pad * 2),
    },
  };
}
