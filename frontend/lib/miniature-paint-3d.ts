/**
 * Moteur 3D procédural & multi-parties (zéro dépendance externe) pour l'Atelier
 * Peinture Figurines :
 * - Formes d'étude (Sphère, Bouclier, Drapé)
 * - Figurines intégrées multi-parties (Chevalier, Soldat, Monstre)
 * - Décodeur binaire pour les modèles Quaternius (.glb / .gltf) servis par l'API locale
 * - Rendu WebGL2/WebGL1 + repli Canvas 2D avec coloration par zone, Hue Shifting
 *   et modes pédagogiques (Lisse, 3 bandes, 5 bandes, Zénithal N&B).
 */

import type { PaintZoneRole } from "./miniature-paint-catalog";
import { hexToRgb, type RgbColor } from "./miniature-paint-color";

export type Miniature3DShape =
  | "sphere"
  | "shield"
  | "drape"
  | "miniature"
  | "knight"
  | "soldier"
  | "monster";

export type Miniature3DRenderMode =
  | "smooth"
  | "bands_3"
  | "bands_5"
  | "zenithal_bw";

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Mesh3D {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint16Array;
  vertexCount: number;
  triangleCount: number;
}

export interface MeshPart3D {
  id: string;
  label: string;
  role: PaintZoneRole;
  mesh: Mesh3D;
}

export interface MultiPartMesh3D {
  id: string;
  parts: MeshPart3D[];
}

export interface LightPreset {
  id: string;
  label: string;
  azimuthDeg: number;
  elevationDeg: number;
  description: string;
}

export const LIGHT_PRESETS: readonly LightPreset[] = [
  {
    id: "zenithal",
    label: "Zénithal 90°",
    azimuthDeg: 25,
    elevationDeg: 82,
    description: "Lumière verticale du dessus : référence classique de sous-couche zénithale.",
  },
  {
    id: "three_quarter",
    label: "3/4 Classique",
    azimuthDeg: -38,
    elevationDeg: 46,
    description: "Éclairage d'exposition idéal pour sculpter les volumes et le visage.",
  },
  {
    id: "side_dramatic",
    label: "Latéral dramatique",
    azimuthDeg: -85,
    elevationDeg: 18,
    description: "Contraste fort gauche/droite avec terminateur très marqué.",
  },
  {
    id: "rim_backlight",
    label: "Contre-jour",
    azimuthDeg: 155,
    elevationDeg: 32,
    description: "Liseré lumineux sur les contours (rim light) et face avant dans l'ombre.",
  },
  {
    id: "osl_low",
    label: "OSL Bas (Torche)",
    azimuthDeg: -22,
    elevationDeg: -32,
    description: "Source venant du sol (lave, feu, rune) : les ombres passent au-dessus.",
  },
];

export interface ShadeRampHex {
  deepShadow: string;
  shadow: string;
  base: string;
  highlight: string;
  maxLight: string;
  ambientBounce: string;
}

export interface Scene3DParams {
  shape: Miniature3DShape;
  renderMode: Miniature3DRenderMode;
  yawRad: number;
  pitchRad: number;
  lightAzimuthDeg: number;
  lightElevationDeg: number;
  ramp: ShadeRampHex;
  specularStrength: number;
  zoom?: number;
}

export interface MultiPartScene3DParams {
  model: MultiPartMesh3D;
  partRamps: Record<string, ShadeRampHex>;
  fallbackRamp: ShadeRampHex;
  renderMode: Miniature3DRenderMode;
  yawRad: number;
  pitchRad: number;
  lightAzimuthDeg: number;
  lightElevationDeg: number;
  specularStrength: number;
  zoom?: number;
}

function normalizeVec3(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z) || 1;
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

export function lightDirectionFromAngles(
  azimuthDeg: number,
  elevationDeg: number,
): Vec3 {
  const az = (azimuthDeg * Math.PI) / 180;
  const el = (elevationDeg * Math.PI) / 180;
  const cosEl = Math.cos(el);
  return normalizeVec3({
    x: Math.sin(az) * cosEl,
    y: Math.sin(el),
    z: Math.cos(az) * cosEl,
  });
}

function lerpRgb(a: RgbColor, b: RgbColor, t: number): RgbColor {
  const k = Math.min(1, Math.max(0, t));
  return {
    r: a.r + (b.r - a.r) * k,
    g: a.g + (b.g - a.g) * k,
    b: a.b + (b.b - a.b) * k,
  };
}

export function evaluateSurfaceShade(
  normal: Vec3,
  lightDir: Vec3,
  viewDir: Vec3,
  renderMode: Miniature3DRenderMode,
  ramp: ShadeRampHex,
  specularStrength = 0.22,
): RgbColor {
  const n = normalizeVec3(normal);
  const l = normalizeVec3(lightDir);
  const v = normalizeVec3(viewDir);

  const ndotl = n.x * l.x + n.y * l.y + n.z * l.z;
  let intensity = Math.min(1, Math.max(0, (ndotl + 0.42) / 1.42));

  const h = normalizeVec3({ x: l.x + v.x, y: l.y + v.y, z: l.z + v.z });
  const ndoth = Math.max(0, n.x * h.x + n.y * h.y + n.z * h.z);
  const spec = Math.pow(ndoth, 28) * specularStrength * Math.max(0, ndotl);

  if (renderMode === "bands_3") {
    if (intensity < 0.34) intensity = 0.16;
    else if (intensity < 0.72) intensity = 0.5;
    else intensity = 0.86;
  } else if (renderMode === "bands_5") {
    if (intensity < 0.2) intensity = 0.0;
    else if (intensity < 0.42) intensity = 0.25;
    else if (intensity < 0.64) intensity = 0.5;
    else if (intensity < 0.84) intensity = 0.75;
    else intensity = 1.0;
  }

  if (renderMode === "zenithal_bw") {
    const lum = Math.min(255, Math.max(14, Math.round((intensity + spec * 0.45) * 245)));
    return { r: lum, g: lum, b: lum };
  }

  const c0 = hexToRgb(ramp.deepShadow);
  const c1 = hexToRgb(ramp.shadow);
  const c2 = hexToRgb(ramp.base);
  const c3 = hexToRgb(ramp.highlight);
  const c4 = hexToRgb(ramp.maxLight);
  const bounce = hexToRgb(ramp.ambientBounce);

  let col: RgbColor;
  if (intensity < 0.25) col = lerpRgb(c0, c1, intensity / 0.25);
  else if (intensity < 0.5) col = lerpRgb(c1, c2, (intensity - 0.25) / 0.25);
  else if (intensity < 0.75) col = lerpRgb(c2, c3, (intensity - 0.5) / 0.25);
  else col = lerpRgb(c3, c4, (intensity - 0.75) / 0.25);

  const bounceFactor = Math.max(0, -n.y) * Math.max(0, 1 - intensity * 1.4) * 0.26;
  col = lerpRgb(col, bounce, bounceFactor);

  if (spec > 0.005) {
    col = lerpRgb(col, c4, Math.min(0.65, spec));
  }
  return {
    r: Math.round(col.r),
    g: Math.round(col.g),
    b: Math.round(col.b),
  };
}

class MeshBuilder {
  private pos: number[] = [];
  private norm: number[] = [];
  private idx: number[] = [];

  addVertex(x: number, y: number, z: number, nx: number, ny: number, nz: number): number {
    const n = normalizeVec3({ x: nx, y: ny, z: nz });
    const id = this.pos.length / 3;
    this.pos.push(x, y, z);
    this.norm.push(n.x, n.y, n.z);
    return id;
  }

  addTriangle(a: number, b: number, c: number): void {
    this.idx.push(a, b, c);
  }

  addSphere(
    cx: number,
    cy: number,
    cz: number,
    rx: number,
    ry: number,
    rz: number,
    latSegs = 18,
    lonSegs = 24,
  ): void {
    const start = this.pos.length / 3;
    for (let y = 0; y <= latSegs; y++) {
      const phi = (y / latSegs) * Math.PI;
      const sinP = Math.sin(phi);
      const cosP = Math.cos(phi);
      for (let x = 0; x <= lonSegs; x++) {
        const theta = (x / lonSegs) * Math.PI * 2;
        const dx = sinP * Math.cos(theta);
        const dy = cosP;
        const dz = sinP * Math.sin(theta);
        this.addVertex(
          cx + dx * rx,
          cy + dy * ry,
          cz + dz * rz,
          dx / rx,
          dy / ry,
          dz / rz,
        );
      }
    }
    const stride = lonSegs + 1;
    for (let y = 0; y < latSegs; y++) {
      for (let x = 0; x < lonSegs; x++) {
        const a = start + y * stride + x;
        const b = a + stride;
        const c = b + 1;
        const d = a + 1;
        this.addTriangle(a, b, d);
        this.addTriangle(b, c, d);
      }
    }
  }

  addCylinder(
    cx: number,
    cy: number,
    cz: number,
    rTop: number,
    rBottom: number,
    height: number,
    segs = 22,
    pleatAmp = 0,
    pleatFreq = 0,
  ): void {
    const halfH = height / 2;
    const rings = pleatAmp > 0 ? 16 : 2;
    const start = this.pos.length / 3;
    for (let r = 0; r <= rings; r++) {
      const v = r / rings;
      const y = cy + halfH - v * height;
      const baseRadius = rTop + (rBottom - rTop) * v;
      for (let s = 0; s <= segs; s++) {
        const theta = (s / segs) * Math.PI * 2;
        const pleatWeight = Math.sin(v * Math.PI * 0.85 + 0.15);
        const rad =
          baseRadius +
          (pleatAmp > 0 ? Math.sin(theta * pleatFreq) * pleatAmp * pleatWeight : 0);
        const drDtheta =
          pleatAmp > 0
            ? Math.cos(theta * pleatFreq) * pleatAmp * pleatFreq * pleatWeight
            : 0;
        const cosT = Math.cos(theta);
        const sinT = Math.sin(theta);
        const nx = cosT * rad + sinT * drDtheta;
        const nz = sinT * rad - cosT * drDtheta;
        const slope = (rBottom - rTop) / height;
        this.addVertex(cx + cosT * rad, y, cz + sinT * rad, nx, slope * rad, nz);
      }
    }
    const stride = segs + 1;
    for (let r = 0; r < rings; r++) {
      for (let s = 0; s < segs; s++) {
        const a = start + r * stride + s;
        const b = a + stride;
        const c = b + 1;
        const d = a + 1;
        this.addTriangle(a, b, d);
        this.addTriangle(b, c, d);
      }
    }
    const topCenter = this.addVertex(cx, cy + halfH, cz, 0, 1, 0);
    const botCenter = this.addVertex(cx, cy - halfH, cz, 0, -1, 0);
    for (let s = 0; s < segs; s++) {
      const t0 = start + s;
      const t1 = start + s + 1;
      this.addTriangle(topCenter, t1, t0);
      const b0 = start + rings * stride + s;
      const b1 = start + rings * stride + s + 1;
      this.addTriangle(botCenter, b0, b1);
    }
  }

  addBox(
    cx: number,
    cy: number,
    cz: number,
    sx: number,
    sy: number,
    sz: number,
  ): void {
    const hx = sx / 2;
    const hy = sy / 2;
    const hz = sz / 2;
    const faces: Array<{ n: [number, number, number]; v: [number, number, number][] }> = [
      { n: [0, 0, 1], v: [[-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz]] },
      { n: [0, 0, -1], v: [[hx, -hy, -hz], [-hx, -hy, -hz], [-hx, hy, -hz], [hx, hy, -hz]] },
      { n: [1, 0, 0], v: [[hx, -hy, hz], [hx, -hy, -hz], [hx, hy, -hz], [hx, hy, hz]] },
      { n: [-1, 0, 0], v: [[-hx, -hy, -hz], [-hx, -hy, hz], [-hx, hy, hz], [-hx, hy, -hz]] },
      { n: [0, 1, 0], v: [[-hx, hy, hz], [hx, hy, hz], [hx, hy, -hz], [-hx, hy, -hz]] },
      { n: [0, -1, 0], v: [[-hx, -hy, -hz], [hx, -hy, -hz], [hx, -hy, hz], [-hx, -hy, hz]] },
    ];
    for (const face of faces) {
      const ids = face.v.map(([vx, vy, vz]) =>
        this.addVertex(cx + vx, cy + vy, cz + vz, face.n[0], face.n[1], face.n[2]),
      );
      this.addTriangle(ids[0], ids[1], ids[2]);
      this.addTriangle(ids[0], ids[2], ids[3]);
    }
  }

  addShieldPlate(): void {
    const rows = 20;
    const cols = 18;
    const addSide = (isFront: boolean) => {
      const startIdx = this.pos.length / 3;
      for (let r = 0; r <= rows; r++) {
        const v = r / rows;
        const y = 0.86 - v * 1.72;
        const halfW = v < 0.35 ? 0.72 : 0.72 * Math.cos(((v - 0.35) / 0.65) * (Math.PI / 2));
        for (let c = 0; c <= cols; c++) {
          const u = (c / cols) * 2 - 1;
          const x = u * Math.max(0.015, halfW);
          const curveZ = (1 - u * u) * 0.24 * (1 - v * 0.35) + (1 - Math.abs(v - 0.35)) * 0.08;
          const z = isFront ? curveZ + 0.06 : curveZ - 0.08;
          const nx = u * 0.58;
          const ny = (v - 0.35) * 0.22;
          const nz = isFront ? 1 : -1;
          this.addVertex(x, y, z, isFront ? nx : -nx, isFront ? ny : -ny, nz);
        }
      }
      const stride = cols + 1;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const a = startIdx + r * stride + c;
          const d = a + 1;
          const bIdx = a + stride;
          const cIdx = bIdx + 1;
          if (isFront) {
            this.addTriangle(a, bIdx, d);
            this.addTriangle(bIdx, cIdx, d);
          } else {
            this.addTriangle(a, d, bIdx);
            this.addTriangle(bIdx, d, cIdx);
          }
        }
      }
    };
    addSide(true);
    addSide(false);
  }

  build(): Mesh3D {
    return {
      positions: new Float32Array(this.pos),
      normals: new Float32Array(this.norm),
      indices: new Uint16Array(this.idx),
      vertexCount: this.pos.length / 3,
      triangleCount: this.idx.length / 3,
    };
  }
}

function makePart(
  id: string,
  label: string,
  role: PaintZoneRole,
  draw: (b: MeshBuilder) => void,
): MeshPart3D {
  const b = new MeshBuilder();
  draw(b);
  return { id, label, role, mesh: b.build() };
}

function makePlinthPart(y = -0.89, rTop = 0.62, rBot = 0.68): MeshPart3D {
  return makePart("plinth", "Socle 32 mm", "base_plinth", (b) => {
    b.addCylinder(0, y, 0, rTop, rBot, 0.13, 28);
  });
}

/** Construit un modèle 3D intégré découpé en parties colorables séparément. */
export function buildBuiltinMultiPartMesh(shape: Miniature3DShape): MultiPartMesh3D {
  if (shape === "sphere") {
    return {
      id: "sphere",
      parts: [
        makePart("sphere_main", "Sphère d'étude", "primary", (b) => {
          b.addSphere(0, 0.08, 0, 0.82, 0.82, 0.82, 30, 38);
        }),
        makePlinthPart(-0.84, 0.56, 0.62),
      ],
    };
  }

  if (shape === "drape") {
    return {
      id: "drape",
      parts: [
        makePart("drape_cloth", "Drapé / Cape plissée", "primary", (b) => {
          b.addCylinder(0, 0.02, 0, 0.42, 0.78, 1.56, 44, 0.11, 7);
        }),
        makePlinthPart(-0.84, 0.82, 0.88),
      ],
    };
  }

  if (shape === "shield") {
    return {
      id: "shield",
      parts: [
        makePart("shield_body", "Écu principal", "primary", (b) => {
          b.addShieldPlate();
        }),
        makePart("shield_boss", "Bossage métallique", "metal", (b) => {
          b.addSphere(0, 0.14, 0.33, 0.21, 0.21, 0.14, 14, 20);
        }),
      ],
    };
  }

  if (shape === "soldier") {
    return {
      id: "soldier",
      parts: [
        makePart("armor", "Cuirasse & Épaulières", "primary", (b) => {
          b.addCylinder(0, 0.1, 0, 0.3, 0.25, 0.54, 18);
          b.addSphere(-0.37, 0.26, 0, 0.17, 0.15, 0.16, 12, 16);
          b.addSphere(0.37, 0.26, 0, 0.17, 0.15, 0.16, 12, 16);
        }),
        makePart("tunic", "Tunique & Jambes", "secondary", (b) => {
          b.addCylinder(-0.15, -0.44, 0, 0.12, 0.13, 0.54, 14);
          b.addCylinder(0.15, -0.44, 0, 0.12, 0.13, 0.54, 14);
          b.addCylinder(0, -0.18, 0, 0.27, 0.34, 0.28, 18);
        }),
        makePart("helmet", "Casque & Armes", "metal", (b) => {
          b.addSphere(0, 0.58, 0.02, 0.21, 0.22, 0.22, 16, 20);
          b.addCylinder(0, 0.53, 0.02, 0.26, 0.28, 0.06, 20); // Bord casque
          b.addBox(0.49, 0.72, 0.16, 0.06, 0.44, 0.04); // Pointe de lance
        }),
        makePart("leather", "Bottes & Hampe", "leather", (b) => {
          b.addCylinder(-0.15, -0.74, 0.03, 0.13, 0.14, 0.22, 12);
          b.addCylinder(0.15, -0.74, 0.03, 0.13, 0.14, 0.22, 12);
          b.addCylinder(0.49, -0.08, 0.16, 0.035, 0.035, 1.38, 10);
        }),
        makePart("shield_accent", "Bouclier & Plume", "accent", (b) => {
          b.addSphere(-0.48, -0.02, 0.22, 0.3, 0.38, 0.09, 14, 18);
          b.addBox(0, 0.82, -0.02, 0.06, 0.14, 0.28);
        }),
        makePlinthPart(),
      ],
    };
  }

  if (shape === "monster") {
    return {
      id: "monster",
      parts: [
        makePart("skin", "Peau & Musculature", "primary", (b) => {
          b.addSphere(0, 0.14, 0.02, 0.44, 0.42, 0.36, 18, 22); // Torse massif
          b.addSphere(0, 0.56, 0.14, 0.24, 0.22, 0.24, 16, 20); // Tête bestiale
          b.addSphere(-0.48, 0.2, 0.04, 0.2, 0.2, 0.2, 12, 16); // Épaule G
          b.addSphere(0.48, 0.2, 0.04, 0.2, 0.2, 0.2, 12, 16); // Épaule D
          b.addCylinder(-0.56, -0.1, 0.08, 0.14, 0.12, 0.48, 12);
          b.addCylinder(0.56, -0.06, 0.12, 0.14, 0.12, 0.48, 12);
          b.addCylinder(-0.22, -0.52, 0, 0.16, 0.18, 0.56, 14);
          b.addCylinder(0.22, -0.52, 0, 0.16, 0.18, 0.56, 14);
        }),
        makePart("loincloth", "Pagne & Fourrure", "secondary", (b) => {
          b.addCylinder(0, -0.24, 0, 0.36, 0.42, 0.32, 18, 0.04, 6);
        }),
        makePart("horns", "Cornes & Crocs", "accent", (b) => {
          b.addCylinder(-0.18, 0.78, 0.12, 0.02, 0.08, 0.28, 10);
          b.addCylinder(0.18, 0.78, 0.12, 0.02, 0.08, 0.28, 10);
          b.addSphere(-0.1, 0.46, 0.36, 0.04, 0.08, 0.04, 8, 10);
          b.addSphere(0.1, 0.46, 0.36, 0.04, 0.08, 0.04, 8, 10);
        }),
        makePart("club", "Massue en bois", "leather", (b) => {
          b.addCylinder(0.62, 0.32, 0.22, 0.16, 0.06, 0.72, 14);
        }),
        makePart("bracers", "Brassards & Anneaux", "metal", (b) => {
          b.addCylinder(-0.56, -0.22, 0.08, 0.15, 0.15, 0.14, 14);
          b.addCylinder(0.56, -0.18, 0.12, 0.15, 0.15, 0.14, 14);
        }),
        makePlinthPart(-0.88, 0.68, 0.74),
      ],
    };
  }

  // Chevalier en armure ("knight" ou alias historique "miniature")
  return {
    id: shape,
    parts: [
      makePart("armor", "Armure & Casque", "primary", (b) => {
        b.addCylinder(-0.17, -0.52, 0.02, 0.13, 0.15, 0.64, 14);
        b.addCylinder(0.17, -0.52, -0.02, 0.13, 0.15, 0.64, 14);
        b.addCylinder(0, 0.06, 0, 0.32, 0.24, 0.58, 18);
        b.addSphere(-0.42, 0.24, 0.02, 0.21, 0.19, 0.2, 14, 18);
        b.addSphere(0.42, 0.24, 0.02, 0.21, 0.19, 0.2, 14, 18);
        b.addSphere(0, 0.58, 0.03, 0.22, 0.25, 0.23, 16, 20);
        b.addCylinder(0.54, 0.04, 0.14, 0.1, 0.1, 0.4, 12);
      }),
      makePart("cloak", "Cape plissée", "secondary", (b) => {
        b.addCylinder(0, -0.22, -0.24, 0.26, 0.44, 1.02, 22, 0.05, 5);
      }),
      makePart("weapons", "Épée & Bossage", "metal", (b) => {
        b.addBox(0.58, 0.22, 0.26, 0.22, 0.06, 0.07);
        b.addBox(0.58, 0.64, 0.26, 0.07, 0.78, 0.04);
        b.addSphere(-0.56, -0.02, 0.35, 0.1, 0.1, 0.07, 10, 14);
      }),
      makePart("shield_crest", "Bouclier & Cimier", "accent", (b) => {
        b.addBox(0, 0.82, -0.01, 0.07, 0.16, 0.34);
        b.addSphere(-0.56, -0.02, 0.24, 0.34, 0.4, 0.11, 14, 20);
      }),
      makePlinthPart(-0.92, 0.62, 0.68),
    ],
  };
}

/** Compatibilité descendante : fusionne un modèle intégré en un Mesh3D unique. */
export function buildMiniatureMesh(shape: Miniature3DShape): Mesh3D {
  const mp = buildBuiltinMultiPartMesh(shape);
  let totalV = 0;
  let totalI = 0;
  for (const p of mp.parts) {
    totalV += p.mesh.vertexCount;
    totalI += p.mesh.indices.length;
  }
  const positions = new Float32Array(totalV * 3);
  const normals = new Float32Array(totalV * 3);
  const indices = new Uint16Array(totalI);
  let vOff = 0;
  let iOff = 0;
  for (const p of mp.parts) {
    positions.set(p.mesh.positions, vOff * 3);
    normals.set(p.mesh.normals, vOff * 3);
    for (let k = 0; k < p.mesh.indices.length; k++) {
      indices[iOff + k] = p.mesh.indices[k] + vOff;
    }
    vOff += p.mesh.vertexCount;
    iOff += p.mesh.indices.length;
  }
  return {
    positions,
    normals,
    indices,
    vertexCount: totalV,
    triangleCount: totalI / 3,
  };
}

/** Décode le flux binaire compact renvoyé par `/api/miniature-paint/models/{id}/mesh`. */
export function decodeBinaryMiniatureMesh(
  modelId: string,
  buffer: ArrayBuffer,
): MultiPartMesh3D {
  const view = new DataView(buffer);
  const headerLen = view.getUint32(0, true);
  const headerBytes = new Uint8Array(buffer, 4, headerLen);
  const headerText = new TextDecoder("utf-8").decode(headerBytes).replace(/\0+$/, "").trim();
  const meta = JSON.parse(headerText) as {
    parts: Array<{
      id: string;
      label: string;
      role: PaintZoneRole;
      vertexCount: number;
      indexCount: number;
    }>;
  };

  let offset = 4 + headerLen;
  const parts: MeshPart3D[] = [];
  for (const p of meta.parts) {
    const posLen = p.vertexCount * 3;
    const positions = new Float32Array(buffer, offset, posLen);
    offset += posLen * 4;
    const normals = new Float32Array(buffer, offset, posLen);
    offset += posLen * 4;
    const indices = new Uint16Array(buffer, offset, p.indexCount);
    offset += p.indexCount * 2;
    if ((p.indexCount * 2) % 4 !== 0) {
      offset += 2;
    }
    parts.push({
      id: p.id,
      label: p.label,
      role: p.role,
      mesh: {
        positions,
        normals,
        indices,
        vertexCount: p.vertexCount,
        triangleCount: Math.floor(p.indexCount / 3),
      },
    });
  }

  // Socle de jeu 32 mm ajouté automatiquement sous les modèles Quaternius
  parts.push(makePlinthPart(-0.88, 0.64, 0.7));
  return { id: modelId, parts };
}

const VERTEX_SHADER_SRC = `
attribute vec3 aPosition;
attribute vec3 aNormal;
uniform mat4 uMvp;
uniform mat3 uNormalMat;
varying vec3 vNormal;
void main() {
  gl_Position = uMvp * vec4(aPosition, 1.0);
  vNormal = normalize(uNormalMat * aNormal);
}
`;

const FRAGMENT_SHADER_SRC = `
precision mediump float;
varying vec3 vNormal;
uniform vec3 uLightDir;
uniform vec3 uC0;
uniform vec3 uC1;
uniform vec3 uC2;
uniform vec3 uC3;
uniform vec3 uC4;
uniform vec3 uBounce;
uniform int uMode;
uniform float uSpec;

vec3 sampleRamp(float t) {
  if (t < 0.25) return mix(uC0, uC1, t / 0.25);
  if (t < 0.50) return mix(uC1, uC2, (t - 0.25) / 0.25);
  if (t < 0.75) return mix(uC2, uC3, (t - 0.50) / 0.25);
  return mix(uC3, uC4, (t - 0.75) / 0.25);
}

void main() {
  vec3 n = normalize(vNormal);
  vec3 l = normalize(uLightDir);
  vec3 v = vec3(0.0, 0.0, 1.0);

  float ndotl = dot(n, l);
  float intensity = clamp((ndotl + 0.42) / 1.42, 0.0, 1.0);
  vec3 h = normalize(l + v);
  float spec = pow(max(dot(n, h), 0.0), 28.0) * uSpec * max(ndotl, 0.0);

  if (uMode == 1) {
    intensity = intensity < 0.34 ? 0.16 : (intensity < 0.72 ? 0.50 : 0.86);
  } else if (uMode == 2) {
    if (intensity < 0.20) intensity = 0.0;
    else if (intensity < 0.42) intensity = 0.25;
    else if (intensity < 0.64) intensity = 0.50;
    else if (intensity < 0.84) intensity = 0.75;
    else intensity = 1.0;
  }

  if (uMode == 3) {
    float g = clamp(intensity + spec * 0.42, 0.06, 0.98);
    gl_FragColor = vec4(g, g, g, 1.0);
    return;
  }

  vec3 col = sampleRamp(intensity);
  float bounceW = max(-n.y, 0.0) * max(1.0 - intensity * 1.4, 0.0) * 0.26;
  col = mix(col, uBounce, bounceW);
  float fresnel = pow(1.0 - max(dot(n, v), 0.0), 3.0) * 0.12 * max(ndotl + 0.3, 0.0);
  col = mix(col, uC4, clamp(spec + fresnel, 0.0, 0.68));
  gl_FragColor = vec4(col, 1.0);
}
`;

function buildMvpAndNormalMat(
  yaw: number,
  pitch: number,
  aspect: number,
  zoom = 1,
): { mvp: Float32Array; normalMat: Float32Array } {
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);

  const r00 = cy;
  const r01 = 0;
  const r02 = sy;
  const r10 = sp * sy;
  const r11 = cp;
  const r12 = -sp * cy;
  const r20 = -cp * sy;
  const r21 = sp;
  const r22 = cp * cy;

  const normalMat = new Float32Array([r00, r10, r20, r01, r11, r21, r02, r12, r22]);

  const fov = (38 * Math.PI) / 180;
  const f = 1 / Math.tan(fov / 2);
  const near = 0.2;
  const far = 20;
  const nf = 1 / (near - far);
  const tz = -3.65 / Math.min(2.0, Math.max(0.55, zoom));

  const p00 = f / Math.max(aspect, 0.2);
  const p11 = f;
  const p22 = (far + near) * nf;
  const p23 = 2 * far * near * nf;

  const mvp = new Float32Array([
    p00 * r00, p11 * r10, p22 * r20, -r20,
    p00 * r01, p11 * r11, p22 * r21, -r21,
    p00 * r02, p11 * r12, p22 * r22, -r22,
    0, 0, p22 * tz + p23, -tz,
  ]);
  return { mvp, normalMat };
}

function rgbUnit(hex: string): [number, number, number] {
  const { r, g, b } = hexToRgb(hex);
  return [r / 255, g / 255, b / 255];
}

interface UploadedPartBuffers {
  partId: string;
  posBuf: WebGLBuffer;
  normBuf: WebGLBuffer;
  idxBuf: WebGLBuffer;
  indexCount: number;
}

export class Miniature3DRenderer {
  private canvas: HTMLCanvasElement;
  private gl: WebGLRenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private uploadedModelId: string | null = null;
  private uploadedParts: UploadedPartBuffers[] = [];
  private builtinCache = new Map<Miniature3DShape, MultiPartMesh3D>();

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.initWebGL();
  }

  private getBuiltin(shape: Miniature3DShape): MultiPartMesh3D {
    let m = this.builtinCache.get(shape);
    if (!m) {
      m = buildBuiltinMultiPartMesh(shape);
      this.builtinCache.set(shape, m);
    }
    return m;
  }

  private initWebGL(): void {
    try {
      const gl =
        this.canvas.getContext("webgl2", { antialias: true, alpha: true }) ??
        this.canvas.getContext("webgl", { antialias: true, alpha: true });
      if (!gl) return;

      const compile = (type: number, src: string): WebGLShader | null => {
        const shader = gl.createShader(type);
        if (!shader) return null;
        gl.shaderSource(shader, src);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
          gl.deleteShader(shader);
          return null;
        }
        return shader;
      };

      const vs = compile(gl.VERTEX_SHADER, VERTEX_SHADER_SRC);
      const fs = compile(gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SRC);
      if (!vs || !fs) return;

      const program = gl.createProgram();
      if (!program) return;
      gl.attachShader(program, vs);
      gl.attachShader(program, fs);
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        gl.deleteProgram(program);
        return;
      }

      this.gl = gl;
      this.program = program;
      gl.enable(gl.DEPTH_TEST);
    } catch {
      this.gl = null;
    }
  }

  private clearUploadedBuffers(): void {
    if (!this.gl) return;
    for (const p of this.uploadedParts) {
      this.gl.deleteBuffer(p.posBuf);
      this.gl.deleteBuffer(p.normBuf);
      this.gl.deleteBuffer(p.idxBuf);
    }
    this.uploadedParts = [];
    this.uploadedModelId = null;
  }

  private ensureModelUploaded(model: MultiPartMesh3D): void {
    const gl = this.gl;
    if (!gl || this.uploadedModelId === model.id) return;
    this.clearUploadedBuffers();

    for (const part of model.parts) {
      const posBuf = gl.createBuffer();
      const normBuf = gl.createBuffer();
      const idxBuf = gl.createBuffer();
      if (!posBuf || !normBuf || !idxBuf) continue;

      gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
      gl.bufferData(gl.ARRAY_BUFFER, part.mesh.positions, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, normBuf);
      gl.bufferData(gl.ARRAY_BUFFER, part.mesh.normals, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, part.mesh.indices, gl.STATIC_DRAW);

      this.uploadedParts.push({
        partId: part.id,
        posBuf,
        normBuf,
        idxBuf,
        indexCount: part.mesh.indices.length,
      });
    }
    this.uploadedModelId = model.id;
  }

  render(params: Scene3DParams): void {
    const model = this.getBuiltin(params.shape);
    this.renderMultiPart({
      model,
      partRamps: {},
      fallbackRamp: params.ramp,
      renderMode: params.renderMode,
      yawRad: params.yawRad,
      pitchRad: params.pitchRad,
      lightAzimuthDeg: params.lightAzimuthDeg,
      lightElevationDeg: params.lightElevationDeg,
      specularStrength: params.specularStrength,
      zoom: params.zoom,
    });
  }

  renderMultiPart(params: MultiPartScene3DParams): void {
    if (this.gl && this.program) {
      this.renderWebGLMultiPart(params);
    } else {
      this.renderCanvas2DMultiPart(params);
    }
  }

  private renderWebGLMultiPart(params: MultiPartScene3DParams): void {
    const gl = this.gl;
    const program = this.program;
    if (!gl || !program) return;

    this.ensureModelUploaded(params.model);

    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(program);

    const aspect = this.canvas.width / Math.max(1, this.canvas.height);
    const { mvp, normalMat } = buildMvpAndNormalMat(
      params.yawRad,
      params.pitchRad,
      aspect,
      params.zoom ?? 1,
    );
    gl.uniformMatrix4fv(gl.getUniformLocation(program, "uMvp"), false, mvp);
    gl.uniformMatrix3fv(gl.getUniformLocation(program, "uNormalMat"), false, normalMat);

    const l = lightDirectionFromAngles(params.lightAzimuthDeg, params.lightElevationDeg);
    gl.uniform3f(gl.getUniformLocation(program, "uLightDir"), l.x, l.y, l.z);

    const modeInt =
      params.renderMode === "bands_3"
        ? 1
        : params.renderMode === "bands_5"
          ? 2
          : params.renderMode === "zenithal_bw"
            ? 3
            : 0;
    gl.uniform1i(gl.getUniformLocation(program, "uMode"), modeInt);

    const posLoc = gl.getAttribLocation(program, "aPosition");
    const normLoc = gl.getAttribLocation(program, "aNormal");
    const uC0 = gl.getUniformLocation(program, "uC0");
    const uC1 = gl.getUniformLocation(program, "uC1");
    const uC2 = gl.getUniformLocation(program, "uC2");
    const uC3 = gl.getUniformLocation(program, "uC3");
    const uC4 = gl.getUniformLocation(program, "uC4");
    const uBounce = gl.getUniformLocation(program, "uBounce");
    const uSpec = gl.getUniformLocation(program, "uSpec");

    for (const partBuf of this.uploadedParts) {
      const partMeta = params.model.parts.find((p) => p.id === partBuf.partId);
      const ramp = params.partRamps[partBuf.partId] ?? params.fallbackRamp;
      const spec =
        partMeta?.role === "metal"
          ? Math.min(0.85, params.specularStrength + 0.35)
          : partMeta?.role === "base_plinth"
            ? 0.08
            : params.specularStrength;

      gl.uniform3fv(uC0, rgbUnit(ramp.deepShadow));
      gl.uniform3fv(uC1, rgbUnit(ramp.shadow));
      gl.uniform3fv(uC2, rgbUnit(ramp.base));
      gl.uniform3fv(uC3, rgbUnit(ramp.highlight));
      gl.uniform3fv(uC4, rgbUnit(ramp.maxLight));
      gl.uniform3fv(uBounce, rgbUnit(ramp.ambientBounce));
      gl.uniform1f(uSpec, spec);

      gl.bindBuffer(gl.ARRAY_BUFFER, partBuf.posBuf);
      gl.enableVertexAttribArray(posLoc);
      gl.vertexAttribPointer(posLoc, 3, gl.FLOAT, false, 0, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, partBuf.normBuf);
      gl.enableVertexAttribArray(normLoc);
      gl.vertexAttribPointer(normLoc, 3, gl.FLOAT, false, 0, 0);

      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, partBuf.idxBuf);
      gl.drawElements(gl.TRIANGLES, partBuf.indexCount, gl.UNSIGNED_SHORT, 0);
    }
  }

  private renderCanvas2DMultiPart(params: MultiPartScene3DParams): void {
    const ctx = this.canvas.getContext("2d");
    if (!ctx) return;
    const w = this.canvas.width;
    const h = this.canvas.height;
    ctx.clearRect(0, 0, w, h);

    const cy = Math.cos(params.yawRad);
    const sy = Math.sin(params.yawRad);
    const cp = Math.cos(params.pitchRad);
    const sp = Math.sin(params.pitchRad);
    const scale = Math.min(w, h) * 0.42 * (params.zoom ?? 1);
    const l = lightDirectionFromAngles(params.lightAzimuthDeg, params.lightElevationDeg);
    const viewDir: Vec3 = { x: 0, y: 0, z: 1 };

    const rot = (x: number, y: number, z: number): Vec3 => ({
      x: cy * x + sy * z,
      y: sp * sy * x + cp * y - sp * cy * z,
      z: -cp * sy * x + sp * y + cp * cy * z,
    });

    const tris: Array<{ z: number; pts: [number, number][]; fill: string }> = [];

    for (const part of params.model.parts) {
      const ramp = params.partRamps[part.id] ?? params.fallbackRamp;
      const mesh = part.mesh;
      // Décimation douce en mode logiciel 2D si maillage très dense
      const step = mesh.indices.length > 18000 ? 6 : 3;
      for (let i = 0; i < mesh.indices.length - 2; i += step) {
        const ia = mesh.indices[i] * 3;
        const ib = mesh.indices[i + 1] * 3;
        const ic = mesh.indices[i + 2] * 3;
        const a = rot(mesh.positions[ia], mesh.positions[ia + 1], mesh.positions[ia + 2]);
        const b = rot(mesh.positions[ib], mesh.positions[ib + 1], mesh.positions[ib + 2]);
        const c = rot(mesh.positions[ic], mesh.positions[ic + 1], mesh.positions[ic + 2]);
        const na = rot(mesh.normals[ia], mesh.normals[ia + 1], mesh.normals[ia + 2]);
        const nb = rot(mesh.normals[ib], mesh.normals[ib + 1], mesh.normals[ib + 2]);
        const nc = rot(mesh.normals[ic], mesh.normals[ic + 1], mesh.normals[ic + 2]);
        const nAvg = {
          x: (na.x + nb.x + nc.x) / 3,
          y: (na.y + nb.y + nc.y) / 3,
          z: (na.z + nb.z + nc.z) / 3,
        };
        if (nAvg.z < -0.25) continue;

        const proj = (p: Vec3): [number, number] => {
          const d = 3.6 - p.z;
          const k = (scale * 3.1) / Math.max(0.5, d);
          return [w / 2 + p.x * k, h / 2 - p.y * k];
        };
        const col = evaluateSurfaceShade(
          nAvg,
          l,
          viewDir,
          params.renderMode,
          ramp,
          params.specularStrength,
        );
        tris.push({
          z: (a.z + b.z + c.z) / 3,
          pts: [proj(a), proj(b), proj(c)],
          fill: `rgb(${col.r},${col.g},${col.b})`,
        });
      }
    }

    tris.sort((t1, t2) => t1.z - t2.z);
    for (const tri of tris) {
      ctx.beginPath();
      ctx.moveTo(tri.pts[0][0], tri.pts[0][1]);
      ctx.lineTo(tri.pts[1][0], tri.pts[1][1]);
      ctx.lineTo(tri.pts[2][0], tri.pts[2][1]);
      ctx.closePath();
      ctx.fillStyle = tri.fill;
      ctx.fill();
    }
  }

  dispose(): void {
    this.clearUploadedBuffers();
    if (this.gl && this.program) {
      this.gl.deleteProgram(this.program);
    }
    this.gl = null;
    this.program = null;
  }
}
