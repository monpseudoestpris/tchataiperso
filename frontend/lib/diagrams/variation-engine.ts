/**
 * Moteur déterministe pour tableaux de signes, tableaux de variations
 * et tableaux d'avancement chimique (rendu SVG pur, 0 dépendance).
 */

export type VariationVerticalPos = "top" | "mid" | "bottom";

export interface VariationItem {
  value?: string;
  pos?: VariationVerticalPos;
  forbidden?: boolean;
  left?: string;
  leftPos?: VariationVerticalPos;
  right?: string;
  rightPos?: VariationVerticalPos;
}

export interface VariationRowSpec {
  label: string;
  type: "sign" | "variation";
  /** Pour type="sign" : tableau alternant intervalle/borne ou signes par intervalle. */
  values?: string[];
  /** Pour type="variation" : un item par borne xValues. */
  items?: VariationItem[];
}

export interface AvancementStateRow {
  label: string;
  x: string;
  values: string[];
}

export interface VariationSpec {
  title?: string;
  mode: "variation" | "avancement";
  // Mode variation / signes
  variable: string;
  xValues: string[];
  rows: VariationRowSpec[];
  // Mode avancement chimique
  equation?: string;
  species?: string[];
  states?: AvancementStateRow[];
}

export interface VariationSvgText {
  x: number;
  y: number;
  text: string;
  anchor?: "start" | "middle" | "end";
  bold?: boolean;
  italic?: boolean;
  tone?: "primary" | "secondary" | "accent" | "positive" | "negative" | "muted";
  fontSize?: number;
}

export interface VariationSvgLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  dashed?: boolean;
  doubleBar?: boolean;
  strokeWidth?: number;
  tone?: "border" | "primary" | "accent";
}

export interface VariationSvgArrow {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  rising: boolean;
}

export interface VariationSvgRect {
  x: number;
  y: number;
  width: number;
  height: number;
  tone: "header" | "stripe" | "zeroBg";
}

export interface VariationLayout {
  width: number;
  height: number;
  viewBox: string;
  rects: VariationSvgRect[];
  lines: VariationSvgLine[];
  arrows: VariationSvgArrow[];
  texts: VariationSvgText[];
}

function cleanText(raw: unknown, maxLen = 40): string {
  if (raw === null || raw === undefined) return "";
  return String(raw).trim().slice(0, maxLen);
}

function normalizePos(raw: unknown, fallback: VariationVerticalPos = "mid"): VariationVerticalPos {
  const s = String(raw ?? "").trim().toLowerCase();
  if (s === "top" || s === "high" || s === "haut") return "top";
  if (s === "bottom" || s === "low" || s === "bas") return "bottom";
  if (s === "mid" || s === "middle" || s === "center" || s === "milieu") return "mid";
  return fallback;
}

export function parseVariationSpec(source: string): VariationSpec {
  let raw: unknown;
  try {
    raw = JSON.parse(source.trim());
  } catch {
    throw new Error("JSON invalide pour le bloc clair-variation.");
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Le bloc clair-variation doit contenir un objet JSON.");
  }
  const obj = raw as Record<string, unknown>;
  const title = cleanText(obj.title, 90) || undefined;
  const rawMode = cleanText(obj.mode, 20).toLowerCase();
  const isAvancement =
    rawMode === "avancement" ||
    rawMode === "chemistry" ||
    (Array.isArray(obj.species) && Array.isArray(obj.states));

  if (isAvancement) {
    const species = Array.isArray(obj.species)
      ? obj.species.map((s) => cleanText(s, 32)).filter(Boolean).slice(0, 10)
      : [];
    const statesRaw = Array.isArray(obj.states) ? obj.states : [];
    const states: AvancementStateRow[] = statesRaw
      .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === "object"))
      .slice(0, 8)
      .map((s) => ({
        label: cleanText(s.label || s.state, 28) || "État",
        x: cleanText(s.x ?? s.advancement, 16) || "x",
        values: Array.isArray(s.values)
          ? s.values.map((v) => cleanText(v, 28)).slice(0, species.length || 10)
          : [],
      }));
    if (species.length === 0 || states.length === 0) {
      throw new Error("Tableau d'avancement : champs `species` et `states` requis.");
    }
    return {
      title,
      mode: "avancement",
      variable: "x",
      xValues: [],
      rows: [],
      equation: cleanText(obj.equation, 120) || undefined,
      species,
      states,
    };
  }

  const variable = cleanText(obj.variable || obj.var, 16) || "x";
  const xRaw = Array.isArray(obj.xValues)
    ? obj.xValues
    : Array.isArray(obj.x)
      ? obj.x
      : Array.isArray(obj.domain)
        ? obj.domain
        : [];
  const xValues = xRaw.map((v) => cleanText(v, 24)).filter(Boolean).slice(0, 12);
  if (xValues.length < 2) {
    throw new Error("Le tableau de variations nécessite au moins 2 bornes dans `xValues`.");
  }

  const rowsRaw = Array.isArray(obj.rows) ? obj.rows : [];
  const rows: VariationRowSpec[] = [];
  for (const r of rowsRaw.slice(0, 8)) {
    if (!r || typeof r !== "object") continue;
    const rec = r as Record<string, unknown>;
    const label = cleanText(rec.label, 32) || "f(x)";
    const rawType = cleanText(rec.type, 20).toLowerCase();
    const type: "sign" | "variation" =
      rawType === "sign" || rawType === "signe" || rawType === "signs" ? "sign" : "variation";
    if (type === "sign") {
      const vals = Array.isArray(rec.values)
        ? rec.values.map((v) => cleanText(v, 16))
        : [];
      rows.push({ label, type: "sign", values: vals });
    } else {
      const rawItems = Array.isArray(rec.items)
        ? rec.items
        : Array.isArray(rec.values)
          ? rec.values
          : [];
      const items: VariationItem[] = rawItems.slice(0, xValues.length).map((it, idx) => {
        if (typeof it === "string" || typeof it === "number") {
          const s = cleanText(it, 24);
          if (s === "||" || s.toLowerCase() === "vi") {
            return { forbidden: true };
          }
          return { value: s, pos: idx % 2 === 0 ? "bottom" : "top" };
        }
        if (it && typeof it === "object") {
          const objIt = it as Record<string, unknown>;
          const forbidden =
            Boolean(objIt.forbidden) ||
            cleanText(objIt.value, 10) === "||" ||
            Boolean(objIt.left !== undefined && objIt.right !== undefined);
          return {
            value: cleanText(objIt.value, 24) || undefined,
            pos: normalizePos(objIt.pos, "mid"),
            forbidden,
            left: cleanText(objIt.left, 24) || undefined,
            leftPos: normalizePos(objIt.leftPos, "bottom"),
            right: cleanText(objIt.right, 24) || undefined,
            rightPos: normalizePos(objIt.rightPos, "top"),
          };
        }
        return { value: "", pos: "mid" };
      });
      rows.push({ label, type: "variation", items });
    }
  }

  if (rows.length === 0) {
    throw new Error("Le tableau de variations nécessite au moins une ligne dans `rows`.");
  }

  return {
    title,
    mode: "variation",
    variable,
    xValues,
    rows,
  };
}

function posToY(rowTop: number, rowHeight: number, pos: VariationVerticalPos): number {
  if (pos === "top") return rowTop + 22;
  if (pos === "bottom") return rowTop + rowHeight - 16;
  return rowTop + rowHeight / 2 + 4;
}

function computeAvancementLayout(spec: VariationSpec): VariationLayout {
  const species = spec.species ?? [];
  const states = spec.states ?? [];
  const pad = 16;
  const labelColW = 112;
  const xColW = 72;
  const speciesColW = Math.max(92, Math.min(130, Math.floor(420 / Math.max(1, species.length))));
  const tableW = labelColW + xColW + species.length * speciesColW;
  const width = tableW + pad * 2;
  const eqH = spec.equation ? 36 : 0;
  const headH = 38;
  const rowH = 38;
  const tableH = eqH + headH + states.length * rowH;
  const height = tableH + pad * 2;

  const rects: VariationSvgRect[] = [];
  const lines: VariationSvgLine[] = [];
  const texts: VariationSvgText[] = [];

  const x0 = pad;
  const y0 = pad;

  // En-tête équation
  if (spec.equation) {
    rects.push({ x: x0, y: y0, width: tableW, height: eqH, tone: "header" });
    texts.push({
      x: x0 + tableW / 2,
      y: y0 + 23,
      text: spec.equation,
      anchor: "middle",
      bold: true,
      tone: "accent",
      fontSize: 13.5,
    });
    lines.push({ x1: x0, y1: y0 + eqH, x2: x0 + tableW, y2: y0 + eqH, tone: "border" });
  }

  // En-tête colonnes
  const headY = y0 + eqH;
  rects.push({ x: x0, y: headY, width: tableW, height: headH, tone: "stripe" });
  texts.push({ x: x0 + labelColW / 2, y: headY + 23, text: "État", anchor: "middle", bold: true, fontSize: 12.5 });
  texts.push({ x: x0 + labelColW + xColW / 2, y: headY + 23, text: "Avanc.", anchor: "middle", bold: true, fontSize: 12.5 });
  species.forEach((sp, i) => {
    const cx = x0 + labelColW + xColW + i * speciesColW + speciesColW / 2;
    texts.push({ x: cx, y: headY + 23, text: sp, anchor: "middle", bold: true, fontSize: 13 });
  });
  lines.push({ x1: x0, y1: headY + headH, x2: x0 + tableW, y2: headY + headH, tone: "primary", strokeWidth: 1.5 });

  // Lignes d'état
  states.forEach((st, rIdx) => {
    const ry = headY + headH + rIdx * rowH;
    if (rIdx % 2 === 1) {
      rects.push({ x: x0, y: ry, width: tableW, height: rowH, tone: "stripe" });
    }
    texts.push({ x: x0 + 10, y: ry + 23, text: st.label, anchor: "start", bold: true, fontSize: 12 });
    texts.push({
      x: x0 + labelColW + xColW / 2,
      y: ry + 23,
      text: st.x,
      anchor: "middle",
      italic: true,
      tone: "accent",
      fontSize: 12.5,
    });
    species.forEach((_, cIdx) => {
      const cx = x0 + labelColW + xColW + cIdx * speciesColW + speciesColW / 2;
      texts.push({
        x: cx,
        y: ry + 23,
        text: st.values[cIdx] ?? "—",
        anchor: "middle",
        fontSize: 12.5,
      });
    });
    if (rIdx < states.length - 1) {
      lines.push({ x1: x0, y1: ry + rowH, x2: x0 + tableW, y2: ry + rowH, tone: "border" });
    }
  });

  // Lignes verticales
  lines.push({ x1: x0 + labelColW, y1: headY, x2: x0 + labelColW, y2: y0 + tableH, tone: "border" });
  lines.push({ x1: x0 + labelColW + xColW, y1: headY, x2: x0 + labelColW + xColW, y2: y0 + tableH, tone: "primary", strokeWidth: 1.3 });
  for (let i = 1; i < species.length; i++) {
    const vx = x0 + labelColW + xColW + i * speciesColW;
    lines.push({ x1: vx, y1: headY, x2: vx, y2: y0 + tableH, tone: "border", dashed: true });
  }

  // Cadre extérieur
  lines.push(
    { x1: x0, y1: y0, x2: x0 + tableW, y2: y0, tone: "primary", strokeWidth: 1.5 },
    { x1: x0, y1: y0 + tableH, x2: x0 + tableW, y2: y0 + tableH, tone: "primary", strokeWidth: 1.5 },
    { x1: x0, y1: y0, x2: x0, y2: y0 + tableH, tone: "primary", strokeWidth: 1.5 },
    { x1: x0 + tableW, y1: y0, x2: x0 + tableW, y2: y0 + tableH, tone: "primary", strokeWidth: 1.5 },
  );

  return {
    width,
    height,
    viewBox: `0 0 ${width} ${height}`,
    rects,
    lines,
    arrows: [],
    texts,
  };
}

export function computeVariationLayout(spec: VariationSpec): VariationLayout {
  if (spec.mode === "avancement") {
    return computeAvancementLayout(spec);
  }

  const pad = 16;
  const labelW = 92;
  const n = spec.xValues.length;
  const intervals = n - 1;
  const intervalW = Math.max(96, Math.min(148, Math.floor(460 / Math.max(1, intervals))));
  const edgePad = 36;
  const contentW = edgePad * 2 + intervals * intervalW;
  const tableW = labelW + contentW;
  const width = tableW + pad * 2;

  const headH = 38;
  const rowHeights = spec.rows.map((r) => (r.type === "sign" ? 42 : 96));
  const tableH = headH + rowHeights.reduce((a, b) => a + b, 0);
  const height = tableH + pad * 2;

  const x0 = pad;
  const y0 = pad;
  const colStart = x0 + labelW;
  const xPos = (idx: number) => colStart + edgePad + idx * intervalW;

  const rects: VariationSvgRect[] = [];
  const lines: VariationSvgLine[] = [];
  const arrows: VariationSvgArrow[] = [];
  const texts: VariationSvgText[] = [];

  // En-tête x
  rects.push({ x: x0, y: y0, width: tableW, height: headH, tone: "header" });
  texts.push({
    x: x0 + labelW / 2,
    y: y0 + 24,
    text: spec.variable,
    anchor: "middle",
    bold: true,
    italic: true,
    fontSize: 14,
  });
  spec.xValues.forEach((xv, i) => {
    texts.push({
      x: xPos(i),
      y: y0 + 24,
      text: xv,
      anchor: "middle",
      bold: true,
      fontSize: 13.5,
    });
  });

  // Trait sous l'en-tête et séparateur colonne label
  lines.push({ x1: x0, y1: y0 + headH, x2: x0 + tableW, y2: y0 + headH, tone: "primary", strokeWidth: 1.5 });
  lines.push({ x1: colStart, y1: y0, x2: colStart, y2: y0 + tableH, tone: "primary", strokeWidth: 1.5 });

  let curY = y0 + headH;
  spec.rows.forEach((row, rIdx) => {
    const rh = rowHeights[rIdx];
    const rowMidY = curY + rh / 2 + 5;

    // Label de ligne
    texts.push({
      x: x0 + labelW / 2,
      y: rowMidY,
      text: row.label,
      anchor: "middle",
      bold: true,
      italic: true,
      fontSize: 13.5,
    });

    if (row.type === "sign") {
      const vals = row.values ?? [];
      // Deux conventions acceptées :
      // 1) longueur == 2*intervals - 1 (signe, borne interne, signe, ...)
      // 2) longueur == 2*n - 1 (borne0, signe0, borne1, ..., borneN-1)
      // 3) longueur == intervals (uniquement les signes sur chaque intervalle)
      const isFullWithEdges = vals.length === 2 * n - 1;
      const isAlternating = vals.length === 2 * intervals - 1;

      for (let i = 0; i < intervals; i++) {
        const signToken = isFullWithEdges
          ? vals[2 * i + 1]
          : isAlternating
            ? vals[2 * i]
            : vals[i] ?? "";
        const midX = (xPos(i) + xPos(i + 1)) / 2;
        const tone =
          signToken === "+"
            ? "positive"
            : signToken === "-" || signToken === "−"
              ? "negative"
              : "primary";
        if (signToken) {
          texts.push({
            x: midX,
            y: rowMidY,
            text: signToken === "-" ? "−" : signToken,
            anchor: "middle",
            bold: true,
            tone,
            fontSize: 16,
          });
        }
      }

      // Bornes internes (0 ou ||)
      for (let b = 0; b < n; b++) {
        let marker = "";
        if (isFullWithEdges) {
          marker = vals[2 * b] ?? "";
        } else if (isAlternating && b > 0 && b < n - 1) {
          marker = vals[2 * b - 1] ?? "";
        }
        if (!marker) continue;
        const bx = xPos(b);
        if (marker === "||" || marker.toLowerCase() === "vi") {
          lines.push({ x1: bx - 3, y1: curY + 2, x2: bx - 3, y2: curY + rh - 2, tone: "primary", strokeWidth: 1.5 });
          lines.push({ x1: bx + 3, y1: curY + 2, x2: bx + 3, y2: curY + rh - 2, tone: "primary", strokeWidth: 1.5 });
        } else {
          lines.push({ x1: bx, y1: curY + 2, x2: bx, y2: curY + rh - 2, tone: "border", dashed: true });
          rects.push({ x: bx - 9, y: curY + rh / 2 - 10, width: 18, height: 20, tone: "zeroBg" });
          texts.push({ x: bx, y: rowMidY, text: marker, anchor: "middle", bold: true, fontSize: 13 });
        }
      }
    } else {
      // Ligne variation
      const items = row.items ?? [];
      // Positionne chaque borne
      const anchors: Array<{
        leftX: number;
        leftY: number;
        rightX: number;
        rightY: number;
        forbidden: boolean;
      }> = [];

      for (let i = 0; i < n; i++) {
        const it = items[i] ?? { value: "", pos: "mid" as VariationVerticalPos };
        const bx = xPos(i);
        if (it.forbidden) {
          lines.push({ x1: bx - 3, y1: curY + 3, x2: bx - 3, y2: curY + rh - 3, tone: "primary", strokeWidth: 1.5 });
          lines.push({ x1: bx + 3, y1: curY + 3, x2: bx + 3, y2: curY + rh - 3, tone: "primary", strokeWidth: 1.5 });
          const ly = posToY(curY, rh, it.leftPos ?? "bottom");
          const ry = posToY(curY, rh, it.rightPos ?? "top");
          if (it.left) {
            texts.push({ x: bx - 10, y: ly, text: it.left, anchor: "end", fontSize: 12.5 });
          }
          if (it.right) {
            texts.push({ x: bx + 10, y: ry, text: it.right, anchor: "start", fontSize: 12.5 });
          }
          anchors.push({
            leftX: bx - 22,
            leftY: ly - 4,
            rightX: bx + 22,
            rightY: ry - 4,
            forbidden: true,
          });
        } else {
          const y = posToY(curY, rh, it.pos ?? "mid");
          if (it.value) {
            texts.push({ x: bx, y, text: it.value, anchor: "middle", bold: true, fontSize: 13 });
          }
          anchors.push({
            leftX: bx - 18,
            leftY: y - 4,
            rightX: bx + 18,
            rightY: y - 4,
            forbidden: false,
          });
        }
      }

      // Flèches entre bornes consécutives
      for (let i = 0; i < intervals; i++) {
        const a = anchors[i];
        const b = anchors[i + 1];
        if (!a || !b) continue;
        const x1 = a.rightX;
        const y1 = a.rightY;
        const x2 = b.leftX;
        const y2 = b.leftY;
        if (x2 - x1 < 12) continue;
        arrows.push({ x1, y1, x2, y2, rising: y2 < y1 });
      }
    }

    curY += rh;
    if (rIdx < spec.rows.length - 1) {
      lines.push({ x1: x0, y1: curY, x2: x0 + tableW, y2: curY, tone: "border", strokeWidth: 1.2 });
    }
  });

  // Cadre extérieur
  lines.push(
    { x1: x0, y1: y0, x2: x0 + tableW, y2: y0, tone: "primary", strokeWidth: 1.5 },
    { x1: x0, y1: y0 + tableH, x2: x0 + tableW, y2: y0 + tableH, tone: "primary", strokeWidth: 1.5 },
    { x1: x0, y1: y0, x2: x0, y2: y0 + tableH, tone: "primary", strokeWidth: 1.5 },
    { x1: x0 + tableW, y1: y0, x2: x0 + tableW, y2: y0 + tableH, tone: "primary", strokeWidth: 1.5 },
  );

  return {
    width,
    height,
    viewBox: `0 0 ${width} ${height}`,
    rects,
    lines,
    arrows,
    texts,
  };
}
