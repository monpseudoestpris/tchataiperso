/**
 * Moteur géométrique pur TypeScript pour schémas de Lewis & liaisons de valence (`clair-lewis`).
 * - Gère liaisons simples / doubles / triples, stéréochimie Cram (wedge / dash / dative),
 *   doublets non liants (barres ou points), radicaux, lacunes électroniques (□) et charges formelles.
 * - Calcule un placement 2D VSEPR réaliste si les coordonnées sont omises et place les ornements
 *   sur les secteurs angulaires libres sans chevauchement.
 */

const MAX_ATOMS = 24;
const MAX_BONDS = 36;
const BOND_LEN_PX = 76;

export type BondOrder = 1 | 2 | 3;
export type BondStereo = "plain" | "wedge" | "dash" | "dative";

export interface LewisAtomInput {
  id: string;
  el: string;
  x?: number;
  y?: number;
  lonePairs: number;
  unpaired: number;
  vacancies: number;
  charge: number;
}

export interface LewisBondInput {
  from: string;
  to: string;
  order: BondOrder;
  stereo: BondStereo;
}

export interface LewisSpec {
  title?: string;
  formula?: string;
  overallCharge: number;
  lonePairStyle: "bars" | "dots";
  atoms: LewisAtomInput[];
  bonds: LewisBondInput[];
}

export interface LewisBondGeometry {
  id: string;
  order: BondOrder;
  stereo: BondStereo;
  segments: Array<{ x1: number; y1: number; x2: number; y2: number }>;
  wedgePolygon?: string;
  dashLines?: Array<{ x1: number; y1: number; x2: number; y2: number }>;
  dativeArrow?: { x1: number; y1: number; x2: number; y2: number };
}

export interface LewisLonePairGeometry {
  kind: "bar" | "dots";
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  cx1: number;
  cy1: number;
  cx2: number;
  cy2: number;
  el: string;
}

export interface LewisVacancyGeometry {
  cx: number;
  cy: number;
  angleDeg: number;
}

export interface LewisRadicalGeometry {
  cx: number;
  cy: number;
  el: string;
}

export interface LewisChargeGeometry {
  cx: number;
  cy: number;
  label: string;
  positive: boolean;
}

export interface LewisAtomGeometry {
  id: string;
  el: string;
  x: number;
  y: number;
  lonePairs: LewisLonePairGeometry[];
  vacancies: LewisVacancyGeometry[];
  radicals: LewisRadicalGeometry[];
  formalCharge?: LewisChargeGeometry;
}

export interface LewisLayout {
  viewBox: string;
  width: number;
  height: number;
  atoms: LewisAtomGeometry[];
  bonds: LewisBondGeometry[];
  overallCharge: number;
  bracketBox?: { left: number; right: number; top: number; bottom: number; chargeLabel: string };
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const n = typeof val === "number" ? val : typeof val === "string" && val.trim() ? Number(val) : Number.NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function formatFormalCharge(charge: number): string {
  const abs = Math.abs(charge);
  const sign = charge > 0 ? "+" : "−";
  return abs === 1 ? sign : `${abs}${sign}`;
}

export function parseLewisSpec(rawSource: string): LewisSpec {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawSource);
  } catch {
    throw new Error("Bloc clair-lewis invalide (JSON attendu).");
  }
  if (!isObj(parsed)) {
    throw new Error("Le bloc clair-lewis doit être un objet JSON.");
  }
  const rawAtoms = Array.isArray(parsed.atoms) ? parsed.atoms : [];
  if (!rawAtoms.length) {
    throw new Error("Le schéma de Lewis doit contenir au moins 1 atome.");
  }

  const atoms: LewisAtomInput[] = [];
  const seenIds = new Set<string>();

  for (const item of rawAtoms.slice(0, MAX_ATOMS)) {
    if (!isObj(item)) continue;
    const rawId = String(item.id ?? `A${atoms.length + 1}`).trim().slice(0, 24);
    const el = String(item.el ?? item.element ?? item.symbol ?? "").trim().slice(0, 8);
    if (!rawId || !el || seenIds.has(rawId)) continue;
    seenIds.add(rawId);

    const x = typeof item.x === "number" && Number.isFinite(item.x) ? item.x : undefined;
    const y = typeof item.y === "number" && Number.isFinite(item.y) ? item.y : undefined;
    const vacancies =
      typeof item.vacancy === "boolean"
        ? item.vacancy
          ? 1
          : 0
        : clampInt(item.vacancies ?? item.vacancy, 0, 2, 0);

    atoms.push({
      id: rawId,
      el,
      x,
      y,
      lonePairs: clampInt(item.lonePairs ?? item.lone_pairs ?? item.doublets, 0, 4, 0),
      unpaired: clampInt(item.unpaired ?? item.unpairedElectrons ?? item.radicals, 0, 3, 0),
      vacancies,
      charge: clampInt(item.charge, -4, 4, 0),
    });
  }

  if (!atoms.length) {
    throw new Error("Aucun atome valide dans le schéma de Lewis.");
  }

  const rawBonds = Array.isArray(parsed.bonds) ? parsed.bonds : [];
  const bonds: LewisBondInput[] = [];
  for (const item of rawBonds.slice(0, MAX_BONDS)) {
    if (!isObj(item)) continue;
    const from = String(item.from ?? item.source ?? item.a ?? "").trim();
    const to = String(item.to ?? item.target ?? item.b ?? "").trim();
    if (!from || !to || from === to || !seenIds.has(from) || !seenIds.has(to)) continue;
    const rawOrder = clampInt(item.order ?? item.type, 1, 3, 1);
    const order: BondOrder = rawOrder === 3 ? 3 : rawOrder === 2 ? 2 : 1;
    const rawStereo = String(item.stereo ?? "plain").trim().toLowerCase();
    const stereo: BondStereo =
      rawStereo === "wedge" || rawStereo === "dash" || rawStereo === "dative" ? rawStereo : "plain";
    bonds.push({ from, to, order, stereo });
  }

  const lonePairStyle = parsed.lonePairStyle === "dots" ? "dots" : "bars";
  const overallCharge = clampInt(parsed.overallCharge ?? parsed.charge, -6, 6, 0);

  return {
    title: typeof parsed.title === "string" && parsed.title.trim() ? parsed.title.trim().slice(0, 140) : undefined,
    formula: typeof parsed.formula === "string" && parsed.formula.trim() ? parsed.formula.trim().slice(0, 64) : undefined,
    overallCharge,
    lonePairStyle,
    atoms,
    bonds,
  };
}

function autoPlaceAtoms(spec: LewisSpec): Map<string, { x: number; y: number }> {
  const coords = new Map<string, { x: number; y: number }>();
  const allHaveCoords = spec.atoms.every((a) => a.x !== undefined && a.y !== undefined);
  if (allHaveCoords) {
    // Normalise les distances pour garantir des longueurs de liaison lisibles
    let minBondDist = Number.POSITIVE_INFINITY;
    const byId = new Map(spec.atoms.map((a) => [a.id, a]));
    for (const b of spec.bonds) {
      const a1 = byId.get(b.from);
      const a2 = byId.get(b.to);
      if (a1 && a2 && a1.x !== undefined && a1.y !== undefined && a2.x !== undefined && a2.y !== undefined) {
        const d = Math.hypot(a2.x - a1.x, a2.y - a1.y);
        if (d > 1e-4 && d < minBondDist) minBondDist = d;
      }
    }
    const scale = Number.isFinite(minBondDist) ? BOND_LEN_PX / minBondDist : BOND_LEN_PX;
    for (const a of spec.atoms) {
      coords.set(a.id, { x: (a.x ?? 0) * scale, y: (a.y ?? 0) * scale });
    }
    return coords;
  }

  const adj = new Map<string, string[]>();
  for (const a of spec.atoms) adj.set(a.id, []);
  for (const b of spec.bonds) {
    adj.get(b.from)?.push(b.to);
    adj.get(b.to)?.push(b.from);
  }

  // Choix de la racine : atome de plus haut degré (ou atome central)
  const rootAtom = [...spec.atoms].sort((a, b) => (adj.get(b.id)?.length ?? 0) - (adj.get(a.id)?.length ?? 0))[0]!;
  coords.set(rootAtom.id, { x: 0, y: 0 });

  const rootNeighbors = adj.get(rootAtom.id) ?? [];
  const rootLeafOnly =
    rootNeighbors.length >= 1 &&
    rootNeighbors.every((nid) => (adj.get(nid)?.length ?? 0) === 1);

  if (rootLeafOnly) {
    const k = rootNeighbors.length;
    let angles: number[];
    if (k === 1) {
      angles = [0];
    } else if (k === 2) {
      // Coudée (VSEPR AX2E1 / AX2E2 ex. H2O) vs linéaire (AX2 ex. CO2)
      const bent = rootAtom.lonePairs > 0 || rootAtom.unpaired > 0;
      angles = bent ? [Math.PI * 0.72, Math.PI * 0.28] : [Math.PI, 0];
    } else if (k === 3) {
      // Trigonale plane (120°) ou pyramide projetée
      angles = rootAtom.lonePairs > 0
        ? [Math.PI * 0.8, Math.PI * 0.5, Math.PI * 0.2]
        : [-Math.PI / 2, Math.PI / 6, (5 * Math.PI) / 6];
    } else if (k === 4) {
      angles = [-Math.PI / 2, 0, Math.PI / 2, Math.PI];
    } else {
      angles = rootNeighbors.map((_, idx) => -Math.PI / 2 + (idx * 2 * Math.PI) / k);
    }
    rootNeighbors.forEach((nid, idx) => {
      const ang = angles[idx] ?? 0;
      coords.set(nid, { x: Math.cos(ang) * BOND_LEN_PX, y: Math.sin(ang) * BOND_LEN_PX });
    });
    return coords;
  }

  // Placement général en BFS pour chaînes / arbres / cycles simples
  const queue: Array<{ id: string; inAngle: number | null }> = [{ id: rootAtom.id, inAngle: null }];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const curPos = coords.get(cur.id)!;
    const unplaced = (adj.get(cur.id) ?? []).filter((nid) => !coords.has(nid));
    if (!unplaced.length) continue;

    const count = unplaced.length;
    if (cur.inAngle === null) {
      unplaced.forEach((nid, idx) => {
        const ang = count === 2 ? (idx === 0 ? Math.PI : 0) : -Math.PI / 2 + (idx * 2 * Math.PI) / count;
        coords.set(nid, {
          x: curPos.x + Math.cos(ang) * BOND_LEN_PX,
          y: curPos.y + Math.sin(ang) * BOND_LEN_PX,
        });
        queue.push({ id: nid, inAngle: ang + Math.PI });
      });
    } else {
      const base = cur.inAngle + Math.PI;
      const spread = count === 1 ? 0 : Math.min(Math.PI * 1.35, ((count - 1) * Math.PI) / 2.2);
      unplaced.forEach((nid, idx) => {
        const offset =
          count === 1
            ? ((spec.atoms.findIndex((a) => a.id === cur.id) % 2 === 0 ? 1 : -1) * Math.PI) / 6
            : -spread / 2 + (idx * spread) / (count - 1);
        const ang = base + offset;
        coords.set(nid, {
          x: curPos.x + Math.cos(ang) * BOND_LEN_PX,
          y: curPos.y + Math.sin(ang) * BOND_LEN_PX,
        });
        queue.push({ id: nid, inAngle: ang + Math.PI });
      });
    }
  }

  // Place tout atome isolé restant
  let orphanX = 0;
  for (const a of spec.atoms) {
    if (!coords.has(a.id)) {
      coords.set(a.id, { x: orphanX, y: BOND_LEN_PX * 1.4 });
      orphanX += BOND_LEN_PX;
    }
  }
  return coords;
}

function pickFreeAngles(blockedAngles: number[], count: number): number[] {
  if (count <= 0) return [];
  if (blockedAngles.length === 0) {
    if (count === 1) return [-Math.PI / 2];
    if (count === 2) return [-Math.PI / 2, Math.PI / 2];
    if (count === 3) return [-Math.PI / 2, Math.PI / 6, (5 * Math.PI) / 6];
    return [-Math.PI / 2, 0, Math.PI / 2, Math.PI].slice(0, count);
  }

  const normalized = blockedAngles
    .map((a) => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI))
    .sort((a, b) => a - b);

  // Calcule chaque intervalle libre entre liaisons adjacentes
  const gaps: Array<{ start: number; span: number }> = [];
  for (let i = 0; i < normalized.length; i += 1) {
    const start = normalized[i]!;
    const next = i + 1 < normalized.length ? normalized[i + 1]! : normalized[0]! + 2 * Math.PI;
    const span = next - start;
    if (span > 0.25) {
      gaps.push({ start, span });
    }
  }
  gaps.sort((a, b) => b.span - a.span);

  const chosen: number[] = [];
  if (gaps.length === 0) {
    for (let i = 0; i < count; i += 1) chosen.push((i * 2 * Math.PI) / count);
    return chosen;
  }

  // Répartit les ornements proportionnellement aux plus grands secteurs libres
  const allocation = new Array<number>(gaps.length).fill(0);
  for (let i = 0; i < count; i += 1) {
    let bestIdx = 0;
    let bestScore = -1;
    for (let g = 0; g < gaps.length; g += 1) {
      const score = gaps[g]!.span / (allocation[g]! + 1);
      if (score > bestScore) {
        bestScore = score;
        bestIdx = g;
      }
    }
    allocation[bestIdx]! += 1;
  }

  for (let g = 0; g < gaps.length; g += 1) {
    const k = allocation[g]!;
    if (k <= 0) continue;
    const { start, span } = gaps[g]!;
    for (let j = 1; j <= k; j += 1) {
      chosen.push(start + (span * j) / (k + 1));
    }
  }
  return chosen.slice(0, count);
}

export function computeLewisLayout(spec: LewisSpec): LewisLayout {
  const rawCoords = autoPlaceAtoms(spec);

  // Centre l'ensemble autour de (0, 0) puis translate dans un cadre positif
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const pt of rawCoords.values()) {
    minX = Math.min(minX, pt.x);
    maxX = Math.max(maxX, pt.x);
    minY = Math.min(minY, pt.y);
    maxY = Math.max(maxY, pt.y);
  }

  const pad = 56;
  const shiftX = -minX + pad;
  const shiftY = -minY + pad;
  const pos = new Map<string, { x: number; y: number }>();
  for (const [id, pt] of rawCoords.entries()) {
    pos.set(id, { x: pt.x + shiftX, y: pt.y + shiftY });
  }

  const width = Math.max(190, Math.ceil(maxX - minX + pad * 2));
  const height = Math.max(150, Math.ceil(maxY - minY + pad * 2));

  const incidentAngles = new Map<string, number[]>();
  for (const a of spec.atoms) incidentAngles.set(a.id, []);

  const bonds: LewisBondGeometry[] = spec.bonds.map((b, idx) => {
    const p1 = pos.get(b.from)!;
    const p2 = pos.get(b.to)!;
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const len = Math.max(1, Math.hypot(dx, dy));
    const ux = dx / len;
    const uy = dy / len;
    const nx = -uy;
    const ny = ux;

    incidentAngles.get(b.from)?.push(Math.atan2(dy, dx));
    incidentAngles.get(b.to)?.push(Math.atan2(-dy, -dx));

    const trim = 17;
    const sx1 = p1.x + ux * trim;
    const sy1 = p1.y + uy * trim;
    const sx2 = p2.x - ux * trim;
    const sy2 = p2.y - uy * trim;

    if (b.stereo === "wedge") {
      const tipW = 5.5;
      const pts = [
        `${sx1.toFixed(1)},${sy1.toFixed(1)}`,
        `${(sx2 + nx * tipW).toFixed(1)},${(sy2 + ny * tipW).toFixed(1)}`,
        `${(sx2 - nx * tipW).toFixed(1)},${(sy2 - ny * tipW).toFixed(1)}`,
      ].join(" ");
      return { id: `b-${idx}`, order: 1, stereo: "wedge", segments: [], wedgePolygon: pts };
    }

    if (b.stereo === "dash") {
      const dashLines: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
      const steps = 6;
      for (let s = 1; s <= steps; s += 1) {
        const t = s / (steps + 0.6);
        const cx = sx1 + (sx2 - sx1) * t;
        const cy = sy1 + (sy2 - sy1) * t;
        const halfW = 1.6 + 4.2 * t;
        dashLines.push({
          x1: cx + nx * halfW,
          y1: cy + ny * halfW,
          x2: cx - nx * halfW,
          y2: cy - ny * halfW,
        });
      }
      return { id: `b-${idx}`, order: 1, stereo: "dash", segments: [], dashLines };
    }

    if (b.stereo === "dative") {
      return {
        id: `b-${idx}`,
        order: 1,
        stereo: "dative",
        segments: [],
        dativeArrow: { x1: sx1, y1: sy1, x2: sx2, y2: sy2 },
      };
    }

    const segments: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
    const offsets = b.order === 1 ? [0] : b.order === 2 ? [-3.4, 3.4] : [-5.4, 0, 5.4];
    for (const off of offsets) {
      segments.push({
        x1: sx1 + nx * off,
        y1: sy1 + ny * off,
        x2: sx2 + nx * off,
        y2: sy2 + ny * off,
      });
    }
    return { id: `b-${idx}`, order: b.order, stereo: "plain", segments };
  });

  const atoms: LewisAtomGeometry[] = spec.atoms.map((a) => {
    const center = pos.get(a.id)!;
    const blocked = incidentAngles.get(a.id) ?? [];
    const needChargeBadge = a.charge !== 0 ? 1 : 0;
    const totalOrnaments = a.lonePairs + a.vacancies + a.unpaired + needChargeBadge;
    const angles = pickFreeAngles(blocked, totalOrnaments);

    let cursor = 0;
    const lonePairs: LewisLonePairGeometry[] = [];
    for (let i = 0; i < a.lonePairs; i += 1) {
      const ang = angles[cursor++] ?? 0;
      const dist = 19;
      const cx = center.x + Math.cos(ang) * dist;
      const cy = center.y + Math.sin(ang) * dist;
      const tx = -Math.sin(ang);
      const ty = Math.cos(ang);
      lonePairs.push({
        kind: spec.lonePairStyle === "dots" ? "dots" : "bar",
        x1: cx - tx * 7.5,
        y1: cy - ty * 7.5,
        x2: cx + tx * 7.5,
        y2: cy + ty * 7.5,
        cx1: cx - tx * 3.8,
        cy1: cy - ty * 3.8,
        cx2: cx + tx * 3.8,
        cy2: cy + ty * 3.8,
        el: a.el,
      });
    }

    const vacancies: LewisVacancyGeometry[] = [];
    for (let i = 0; i < a.vacancies; i += 1) {
      const ang = angles[cursor++] ?? 0;
      const dist = 20;
      vacancies.push({
        cx: center.x + Math.cos(ang) * dist,
        cy: center.y + Math.sin(ang) * dist,
        angleDeg: (ang * 180) / Math.PI + 90,
      });
    }

    const radicals: LewisRadicalGeometry[] = [];
    for (let i = 0; i < a.unpaired; i += 1) {
      const ang = angles[cursor++] ?? 0;
      const dist = 18.5;
      radicals.push({
        cx: center.x + Math.cos(ang) * dist,
        cy: center.y + Math.sin(ang) * dist,
        el: a.el,
      });
    }

    let formalCharge: LewisChargeGeometry | undefined;
    if (a.charge !== 0) {
      const ang = angles[cursor++] ?? -Math.PI / 4;
      const dist = 22;
      formalCharge = {
        cx: center.x + Math.cos(ang) * dist,
        cy: center.y + Math.sin(ang) * dist,
        label: formatFormalCharge(a.charge),
        positive: a.charge > 0,
      };
    }

    return {
      id: a.id,
      el: a.el,
      x: center.x,
      y: center.y,
      lonePairs,
      vacancies,
      radicals,
      formalCharge,
    };
  });

  const bracketBox =
    spec.overallCharge !== 0 && atoms.length > 1
      ? {
          left: 16,
          right: width - 28,
          top: 16,
          bottom: height - 16,
          chargeLabel: formatFormalCharge(spec.overallCharge),
        }
      : undefined;

  return {
    viewBox: `0 0 ${width} ${height}`,
    width,
    height,
    atoms,
    bonds,
    overallCharge: spec.overallCharge,
    bracketBox,
  };
}
