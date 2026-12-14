export type DiagramKind =
  | "lewis"
  | "molecule"
  | "plot"
  | "circuit"
  | "geometry"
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
