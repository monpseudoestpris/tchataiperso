/**
 * Sanitizer SVG pur TypeScript par liste blanche stricte (fonctionne sous Node ET navigateur).
 * Neutralise `<script>`, `<foreignObject>`, `on*`, `javascript:`/`vbscript:`/`data:`,
 * `@import`, `expression(...)` et URLs externes tout en préservant les schémas vectoriels légitimes.
 */

const MAX_SVG_CHARS = 512_000;
const FORBIDDEN_HEADER_RE = /<!\s*(?:DOCTYPE|ENTITY)\b|<\?\s*xml-stylesheet\b/i;
const INTERNAL_FRAGMENT_RE = /^#[A-Za-z0-9_.:-]+$/;
const DANGEROUS_SCHEME_RE = /(?:javascript|vbscript|data)\s*:/i;
const DANGEROUS_CSS_RE = /@import\b|expression\s*\(|javascript\s*:|vbscript\s*:|-moz-binding\s*:|behavior\s*:/gi;
const CSS_URL_RE = /url\(\s*(['"]?)([\s\S]*?)\1\s*\)/gi;

const CANONICAL_TAG_MAP: Readonly<Record<string, string>> = {
  svg: "svg",
  g: "g",
  defs: "defs",
  symbol: "symbol",
  use: "use",
  path: "path",
  rect: "rect",
  circle: "circle",
  ellipse: "ellipse",
  line: "line",
  polyline: "polyline",
  polygon: "polygon",
  text: "text",
  tspan: "tspan",
  textpath: "textPath",
  lineargradient: "linearGradient",
  radialgradient: "radialGradient",
  stop: "stop",
  clippath: "clipPath",
  mask: "mask",
  pattern: "pattern",
  marker: "marker",
  style: "style",
  title: "title",
  desc: "desc",
  filter: "filter",
  fegaussianblur: "feGaussianBlur",
  feoffset: "feOffset",
  fedropshadow: "feDropShadow",
  femerge: "feMerge",
  femergenode: "feMergeNode",
  feblend: "feBlend",
  fecolormatrix: "feColorMatrix",
  feflood: "feFlood",
  fecomposite: "feComposite",
};

const CANONICAL_ATTR_MAP: Readonly<Record<string, string>> = {
  id: "id",
  class: "class",
  style: "style",
  xmlns: "xmlns",
  viewbox: "viewBox",
  preserveaspectratio: "preserveAspectRatio",
  x: "x",
  y: "y",
  x1: "x1",
  y1: "y1",
  x2: "x2",
  y2: "y2",
  cx: "cx",
  cy: "cy",
  r: "r",
  rx: "rx",
  ry: "ry",
  dx: "dx",
  dy: "dy",
  width: "width",
  height: "height",
  d: "d",
  points: "points",
  fill: "fill",
  "fill-opacity": "fill-opacity",
  "fill-rule": "fill-rule",
  stroke: "stroke",
  "stroke-width": "stroke-width",
  "stroke-opacity": "stroke-opacity",
  "stroke-linecap": "stroke-linecap",
  "stroke-linejoin": "stroke-linejoin",
  "stroke-dasharray": "stroke-dasharray",
  "stroke-dashoffset": "stroke-dashoffset",
  opacity: "opacity",
  transform: "transform",
  "transform-origin": "transform-origin",
  "font-family": "font-family",
  "font-size": "font-size",
  "font-weight": "font-weight",
  "font-style": "font-style",
  "text-anchor": "text-anchor",
  "dominant-baseline": "dominant-baseline",
  "alignment-baseline": "alignment-baseline",
  "letter-spacing": "letter-spacing",
  "marker-start": "marker-start",
  "marker-mid": "marker-mid",
  "marker-end": "marker-end",
  markerwidth: "markerWidth",
  markerheight: "markerHeight",
  markerunits: "markerUnits",
  refx: "refX",
  refy: "refY",
  orient: "orient",
  offset: "offset",
  "stop-color": "stop-color",
  "stop-opacity": "stop-opacity",
  gradientunits: "gradientUnits",
  gradienttransform: "gradientTransform",
  spreadmethod: "spreadMethod",
  patternunits: "patternUnits",
  patterncontentunits: "patternContentUnits",
  clippathunits: "clipPathUnits",
  "clip-path": "clip-path",
  "clip-rule": "clip-rule",
  mask: "mask",
  maskunits: "maskUnits",
  filter: "filter",
  filterunits: "filterUnits",
  stddeviation: "stdDeviation",
  in: "in",
  in2: "in2",
  result: "result",
  mode: "mode",
  type: "type",
  values: "values",
  "flood-color": "flood-color",
  "flood-opacity": "flood-opacity",
  operator: "operator",
  href: "href",
  "xlink:href": "href",
  startoffset: "startOffset",
  role: "role",
  "aria-label": "aria-label",
  "xml:space": "xml:space",
};

interface ParsedNode {
  tag: string;
  attrs: Array<[string, string]>;
  children: Array<ParsedNode | string>;
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeXmlText(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function decodeBasicEntities(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function sanitizeCssValue(rawCss: string): string {
  const noBad = rawCss.replace(DANGEROUS_CSS_RE, "");
  return noBad.replace(CSS_URL_RE, (_m, _q: string, target: string) => {
    const clean = target.trim();
    return INTERNAL_FRAGMENT_RE.test(clean) ? `url(${clean})` : "none";
  });
}

function parseAttributes(rawAttrs: string): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  const attrRe = /([A-Za-z_:][A-Za-z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = attrRe.exec(rawAttrs)) !== null) {
    const rawKey = m[1] ?? "";
    const lowKey = rawKey.toLowerCase();
    if (lowKey.startsWith("on")) continue;
    const canonicalKey = CANONICAL_ATTR_MAP[lowKey];
    if (!canonicalKey) continue;

    const rawVal = decodeBasicEntities(m[2] ?? m[3] ?? m[4] ?? "").trim();
    if (canonicalKey === "href") {
      if (!INTERNAL_FRAGMENT_RE.test(rawVal)) continue;
      out.push([canonicalKey, rawVal]);
      continue;
    }
    if (canonicalKey === "style") {
      const safeCss = sanitizeCssValue(rawVal).trim();
      if (safeCss) out.push([canonicalKey, safeCss]);
      continue;
    }
    if (DANGEROUS_SCHEME_RE.test(rawVal)) continue;
    const safeVal = rawVal.toLowerCase().includes("url(") ? sanitizeCssValue(rawVal) : rawVal;
    out.push([canonicalKey, safeVal]);
  }
  return out;
}

const VOID_DROP_TAGS = new Set(["img", "input", "br", "hr", "meta", "link", "source"]);

function parseAndSanitizeSvgTree(svgSource: string): ParsedNode | null {
  const tokenRe = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([A-Za-z][A-Za-z0-9:_-]*)((?:\s+(?:[^"'<>]|"[^"]*"|'[^']*')*)?)\s*(\/?)>/g;
  const rootWrapper: ParsedNode = { tag: "__root__", attrs: [], children: [] };
  const stack: Array<{ node: ParsedNode; rawTag: string; allowed: boolean }> = [
    { node: rootWrapper, rawTag: "__root__", allowed: true },
  ];

  let lastIndex = 0;
  let droppedDepth = 0;
  let m: RegExpExecArray | null;

  while ((m = tokenRe.exec(svgSource)) !== null) {
    const full = m[0]!;
    if (m.index > lastIndex && droppedDepth === 0) {
      const text = decodeBasicEntities(svgSource.slice(lastIndex, m.index));
      if (text) {
        stack[stack.length - 1]!.node.children.push(text);
      }
    }
    lastIndex = m.index + full.length;

    if (full.startsWith("<!--")) continue;
    if (m[1] !== undefined) {
      if (droppedDepth === 0) {
        stack[stack.length - 1]!.node.children.push(m[1]);
      }
      continue;
    }

    const isClosing = m[2] === "/";
    const rawTag = (m[3] ?? "").trim();
    const localTag = rawTag.includes(":") ? rawTag.split(":").pop() ?? rawTag : rawTag;
    const lowTag = localTag.toLowerCase();
    let attrString = m[4] ?? "";
    let selfClosing = m[5] === "/";
    if (!selfClosing && attrString.trimEnd().endsWith("/")) {
      selfClosing = true;
      attrString = attrString.replace(/\/\s*$/, "");
    }

    if (isClosing) {
      if (droppedDepth > 0) {
        droppedDepth = Math.max(0, droppedDepth - 1);
      } else if (stack.length > 1) {
        const top = stack[stack.length - 1]!;
        if (top.rawTag.toLowerCase() === lowTag) {
          stack.pop();
        }
      }
      continue;
    }

    if (droppedDepth > 0) {
      if (!selfClosing && !VOID_DROP_TAGS.has(lowTag)) droppedDepth += 1;
      continue;
    }

    const canonicalTag = CANONICAL_TAG_MAP[lowTag];
    if (!canonicalTag) {
      if (!selfClosing && !VOID_DROP_TAGS.has(lowTag)) droppedDepth += 1;
      continue;
    }

    const node: ParsedNode = {
      tag: canonicalTag,
      attrs: parseAttributes(attrString),
      children: [],
    };
    stack[stack.length - 1]!.node.children.push(node);
    if (!selfClosing) {
      stack.push({ node, rawTag: lowTag, allowed: true });
    }
  }

  return rootWrapper.children.find((c): c is ParsedNode => typeof c !== "string" && c.tag === "svg") ?? null;
}

function serializeSvgNode(node: ParsedNode): string {
  const attrsStr = node.attrs.map(([k, v]) => ` ${k}="${escapeXmlAttr(v)}"`).join("");
  if (node.children.length === 0) {
    return `<${node.tag}${attrsStr}/>`;
  }
  const inner = node.children
    .map((child) => {
      if (typeof child === "string") {
        const text = node.tag === "style" ? sanitizeCssValue(child) : child;
        return node.tag === "style" ? text.replace(/<\/style/gi, "") : escapeXmlText(text);
      }
      return serializeSvgNode(child);
    })
    .join("");
  return `<${node.tag}${attrsStr}>${inner}</${node.tag}>`;
}

export type SanitizeSvgResult =
  | { ok: true; svg: string; viewBox: string }
  | { ok: false; error: string };

export function sanitizeSvgMarkup(rawInput: string): SanitizeSvgResult {
  const trimmed = (rawInput || "").trim();
  if (!trimmed) {
    return { ok: false, error: "Schéma SVG vide." };
  }
  if (trimmed.length > MAX_SVG_CHARS) {
    return { ok: false, error: "Le schéma SVG dépasse 512 Ko." };
  }
  if (FORBIDDEN_HEADER_RE.test(trimmed)) {
    return { ok: false, error: "Déclarations DTD/XML interdites dans un schéma SVG." };
  }

  const svgMatch = /<svg\b[\s\S]*?<\/svg>/i.exec(trimmed);
  if (!svgMatch) {
    return { ok: false, error: "Document SVG incomplet ou racine <svg> absente." };
  }

  const root = parseAndSanitizeSvgTree(svgMatch[0]);
  if (!root) {
    return { ok: false, error: "Impossible d'analyser la racine <svg>." };
  }

  const attrMap = new Map(root.attrs);
  let viewBox = attrMap.get("viewBox") ?? "";
  if (!viewBox) {
    const wNum = Number.parseFloat(attrMap.get("width") ?? "");
    const hNum = Number.parseFloat(attrMap.get("height") ?? "");
    viewBox =
      Number.isFinite(wNum) && wNum > 0 && Number.isFinite(hNum) && hNum > 0
        ? `0 0 ${Math.round(wNum)} ${Math.round(hNum)}`
        : "0 0 640 360";
    attrMap.set("viewBox", viewBox);
  }
  attrMap.set("xmlns", "http://www.w3.org/2000/svg");
  attrMap.delete("width");
  attrMap.delete("height");
  const existingStyle = attrMap.get("style");
  const responsiveStyle = "max-width:100%;height:auto;display:block;";
  attrMap.set("style", existingStyle ? `${existingStyle};${responsiveStyle}` : responsiveStyle);
  root.attrs = Array.from(attrMap.entries());

  return {
    ok: true,
    svg: serializeSvgNode(root),
    viewBox,
  };
}
