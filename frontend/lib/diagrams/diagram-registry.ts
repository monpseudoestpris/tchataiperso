export type DiagramKind =
  | "lewis"
  | "molecule"
  | "plot"
  | "circuit"
  | "geometry"
  | "variation"
  | "graph"
  | "geo3d"
  | "mechanics"
  | "optics"
  | "stats"
  | "interval"
  | "mermaid"
  | "svg";

const DIAGRAM_LANG_ENTRIES: ReadonlyArray<readonly [string, DiagramKind]> = [
  ["clair-lewis", "lewis"],
  ["lewis", "lewis"],
  ["clair-molecule", "molecule"],
  ["clair-smiles", "molecule"],
  ["smiles", "molecule"],
  ["clair-plot", "plot"],
  ["clair-math", "plot"],
  ["function-plot", "plot"],
  ["clair-circuit", "circuit"],
  ["circuit", "circuit"],
  ["clair-geometry", "geometry"],
  ["clair-geo", "geometry"],
  ["geometry", "geometry"],
  ["clair-variation", "variation"],
  ["clair-tableau", "variation"],
  ["variation", "variation"],
  ["clair-graph", "graph"],
  ["clair-graphe", "graph"],
  ["clair-geo3d", "geo3d"],
  ["geo3d", "geo3d"],
  ["clair-mechanics", "mechanics"],
  ["clair-forces", "mechanics"],
  ["mechanics", "mechanics"],
  ["clair-optics", "optics"],
  ["clair-optique", "optics"],
  ["optics", "optics"],
  ["clair-stats", "stats"],
  ["clair-stat", "stats"],
  ["clair-interval", "interval"],
  ["clair-intervalles", "interval"],
  ["interval", "interval"],
  ["mermaid", "mermaid"],
  ["clair-mermaid", "mermaid"],
  ["clair-svg", "svg"],
];

const LANG_TO_DIAGRAM_KIND = new Map<string, DiagramKind>(DIAGRAM_LANG_ENTRIES);

/**
 * Langages de blocs clôturés interprétés comme schémas inline (exclus du Canvas Code
 * lorsqu'aucun attribut `path="..."` explicite n'est présent).
 */
export const NON_CANVAS_DIAGRAM_LANGS: ReadonlySet<string> = new Set([
  ...DIAGRAM_LANG_ENTRIES.map(([lang]) => lang),
  "clair-quiz",
  "clair-flashcards",
  "clair-cloze",
  "clair-exercise",
  "query",
  "calc",
]);

export function diagramKindFromLang(rawLang?: string | null): DiagramKind | null {
  if (!rawLang) return null;
  const normalized = rawLang.trim().toLowerCase();
  return LANG_TO_DIAGRAM_KIND.get(normalized) ?? null;
}

export function diagramKindFromClass(className?: string | null): DiagramKind | null {
  if (!className) return null;
  const match = /(?:^|\s)language-([a-z0-9_-]+)(?:\s|$)/i.exec(className);
  if (!match) return null;
  return diagramKindFromLang(match[1]);
}

/**
 * Corrige la confusion fréquente des LLMs entre `clair-graph` (graphe de nœuds/arêtes)
 * et `clair-plot` (courbe représentative de fonction `functions`/`domain`/`points`).
 */
export function resolveEffectiveDiagramKind(kind: DiagramKind, source: string): DiagramKind {
  if (kind !== "graph" && kind !== "plot") {
    return kind;
  }
  const trimmed = source.trim();
  if (!trimmed.startsWith("{")) {
    return kind;
  }
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return kind;
    }
    const hasNodes = Array.isArray(parsed.nodes) && parsed.nodes.length > 0;
    const hasEdges = Array.isArray(parsed.edges) && parsed.edges.length > 0;
    const hasPlotPayload =
      (Array.isArray(parsed.functions) && parsed.functions.length > 0) ||
      (Array.isArray(parsed.curves) && parsed.curves.length > 0) ||
      typeof parsed.expr === "string" ||
      typeof parsed.fn === "string" ||
      Array.isArray(parsed.domain) ||
      Array.isArray(parsed.xDomain) ||
      (Array.isArray(parsed.points) && parsed.points.length > 0);

    if (kind === "graph" && !hasNodes && !hasEdges && hasPlotPayload) {
      return "plot";
    }
    if (kind === "plot" && !hasPlotPayload && hasNodes) {
      return "graph";
    }
  } catch {
    // JSON incomplet pendant le streaming : garder le kind initial
  }
  return kind;
}
